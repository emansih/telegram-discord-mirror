import * as tdl from 'tdl';
import { getTdjson } from 'prebuilt-tdlib';
import type { Client } from 'tdl';
import type * as Td from 'tdlib-types';
import { SetupError } from '../errors.js';
import { logger } from '../logger.js';
import type { MirrorMessage, Route } from '../types.js';
import { normalize } from './normalize.js';

/** Thrown when the session exists but is not logged in. */
export class NotAuthorizedError extends SetupError {
  constructor() {
    super('Telegram session is not authorized. Run `pnpm run login` first.');
    this.name = 'NotAuthorizedError';
  }
}

export interface TelegramClientOptions {
  apiId: number;
  apiHash: string;
  databaseDirectory: string;
  filesDirectory: string;
}

let configured = false;

/**
 * Points tdl at the bundled TDLib binary. `prebuilt-tdlib` resolves the right
 * artifact for the current platform at install time, which is why the Docker image
 * must run `pnpm install` itself rather than copying a Windows `node_modules`.
 */
export function configureTdl(): void {
  if (configured) return;
  // 0 = fatal only. TDLib is extremely chatty at the default level.
  tdl.configure({ tdjson: getTdjson(), verbosityLevel: 1 });
  configured = true;
}

export function createTdlClient(opts: TelegramClientOptions): Client {
  configureTdl();
  return tdl.createClient({
    apiId: opts.apiId,
    apiHash: opts.apiHash,
    databaseDirectory: opts.databaseDirectory,
    filesDirectory: opts.filesDirectory,
  });
}

type AuthVerdict = 'ready' | 'needs-login' | 'pending' | 'closed';

function classifyAuthState(state: Td.AuthorizationState): AuthVerdict {
  switch (state._) {
    case 'authorizationStateReady':
      return 'ready';
    case 'authorizationStateWaitPhoneNumber':
    case 'authorizationStateWaitCode':
    case 'authorizationStateWaitPassword':
    case 'authorizationStateWaitEmailAddress':
    case 'authorizationStateWaitEmailCode':
    case 'authorizationStateWaitRegistration':
    case 'authorizationStateWaitOtherDeviceConfirmation':
      return 'needs-login';
    case 'authorizationStateClosed':
    case 'authorizationStateClosing':
    case 'authorizationStateLoggingOut':
      return 'closed';
    default:
      return 'pending';
  }
}

/**
 * Resolves once TDLib reports an authorized session, and rejects with
 * `NotAuthorizedError` the moment it asks for credentials.
 *
 * The bot must never prompt: it may be running detached in a container where
 * nothing is attached to stdin, and a silent hang there is far worse than a loud
 * startup failure.
 */
export async function ensureAuthorized(client: Client, timeoutMs = 60_000): Promise<void> {
  const current = await client.invoke({ _: 'getAuthorizationState' });
  const verdict = classifyAuthState(current);
  if (verdict === 'ready') return;
  if (verdict === 'needs-login') throw new NotAuthorizedError();
  if (verdict === 'closed') throw new Error(`TDLib is shutting down (${current._})`);

  await new Promise<void>((resolve, reject) => {
    const finish = (fn: () => void) => {
      clearTimeout(timer);
      client.off('update', onUpdate);
      fn();
    };
    const onUpdate = (update: Td.Update) => {
      if (update._ !== 'updateAuthorizationState') return;
      switch (classifyAuthState(update.authorization_state)) {
        case 'ready':
          return finish(resolve);
        case 'needs-login':
          return finish(() => reject(new NotAuthorizedError()));
        case 'closed':
          return finish(() => reject(new Error('TDLib closed during startup')));
        default:
          return;
      }
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error('Timed out waiting for Telegram authorization'))),
      timeoutMs,
    );
    client.on('update', onUpdate);
  });
}

/** TDLib surfaces rate limits as `FLOOD_WAIT_<seconds>`. */
function floodWaitSeconds(err: unknown): number | undefined {
  const message = err instanceof Error ? err.message : String(err);
  const match = /FLOOD_WAIT_(\d+)/.exec(message);
  return match?.[1] ? Number(match[1]) : undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Retries an invoke that hit a rate limit, waiting the full duration Telegram
 * asked for. Hammering through a FLOOD_WAIT is what escalates to an account ban,
 * so the wait is always honoured in full.
 */
async function withFloodRetry<T>(label: string, fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const wait = floodWaitSeconds(err);
      if (wait === undefined || attempt >= attempts) throw err;
      logger.warn({ label, seconds: wait }, 'rate limited by Telegram, waiting');
      await sleep((wait + 1) * 1000);
    }
  }
}

export class TelegramSource {
  readonly client: Client;
  readonly #titles = new Map<number, string>();
  readonly #watched: Set<number>;
  #startedAt = 0;
  #handler?: (message: MirrorMessage) => void;
  #stopped = false;

  constructor(client: Client, routes: Route[]) {
    this.client = client;
    this.#watched = new Set(routes.map((r) => r.telegramChatId));
    for (const route of routes) this.#titles.set(route.telegramChatId, route.label);
  }

  /**
   * Loads the chats the account is subscribed to.
   *
   * TDLib only emits updates for chats it has loaded into memory, so skipping this
   * produces the confusing failure where the client connects fine and reports no
   * errors but no message ever arrives.
   */
  async primeChats(routes: Route[]): Promise<void> {
    try {
      await this.client.invoke({ _: 'loadChats', chat_list: { _: 'chatListMain' }, limit: 500 });
    } catch (err) {
      // 404 simply means every chat is already loaded.
      if (!(err instanceof tdl.TDLibError && err.code === 404)) {
        logger.warn({ err }, 'loadChats failed; continuing with per-route lookups');
      }
    }

    const missing: Route[] = [];
    for (const route of routes) {
      try {
        const chat = await withFloodRetry('getChat', () =>
          this.client.invoke({ _: 'getChat', chat_id: route.telegramChatId }),
        );
        this.#titles.set(route.telegramChatId, chat.title || route.label);
        logger.info({ chatId: route.telegramChatId, title: chat.title }, 'watching channel');
      } catch (err) {
        missing.push(route);
        logger.error(
          { chatId: route.telegramChatId, label: route.label, err },
          'could not load Telegram chat',
        );
      }
    }

    if (missing.length === routes.length) {
      throw new SetupError(
        `None of the ${routes.length} configured channels could be loaded. The logged-in account must be a member of every channel it mirrors — join them in a Telegram client, then re-run \`pnpm run list-chats\` to confirm the ids.`,
      );
    }
    if (missing.length > 0) {
      logger.warn(
        { channels: missing.map((r) => r.label) },
        'some channels are unavailable and will be skipped — has the account joined them?',
      );
    }
  }

  onMessage(handler: (message: MirrorMessage) => void): void {
    this.#handler = handler;
  }

  chatTitle(chatId: number): string {
    return this.#titles.get(chatId) ?? String(chatId);
  }

  /**
   * Begins consuming updates. `startedAt` is captured before subscribing because
   * TDLib replays cached messages on connect — dropping anything older is what
   * makes the mirror live-only.
   */
  start(): void {
    this.#startedAt = Math.floor(Date.now() / 1000);

    this.client.on('error', (err) => {
      const wait = floodWaitSeconds(err);
      if (wait !== undefined) {
        logger.warn({ seconds: wait }, 'Telegram rate limit hit');
        return;
      }
      // Never exit on a TDLib error; it reconnects on its own.
      logger.error({ err }, 'TDLib error');
    });

    this.client.on('update', (update) => {
      try {
        this.#onUpdate(update);
      } catch (err) {
        logger.error({ err }, 'failed to handle Telegram update');
      }
    });
  }

  #onUpdate(update: Td.Update): void {
    if (this.#stopped) return;

    // Keep titles fresh if a channel is renamed while running.
    if (update._ === 'updateChatTitle' && this.#watched.has(update.chat_id)) {
      this.#titles.set(update.chat_id, update.title);
      return;
    }

    if (update._ !== 'updateNewMessage') return;

    const message = update.message;
    if (!this.#watched.has(message.chat_id)) return;
    if (message.is_outgoing) return;
    if (message.date < this.#startedAt) return;

    void this.#emit(message);
  }

  async #emit(message: Td.message): Promise<void> {
    const link = await this.#messageLink(message.chat_id, message.id);
    const normalized = normalize(message, this.chatTitle(message.chat_id), link);
    this.#handler?.(normalized);
  }

  /**
   * TDLib message ids are the server id shifted left by 20 bits, so a t.me link
   * cannot be built by string concatenation. `getMessageLink` is an offline call
   * that does the conversion correctly for both public and private channels.
   */
  async #messageLink(chatId: number, messageId: number): Promise<string | undefined> {
    try {
      const link = await this.client.invoke({
        _: 'getMessageLink',
        chat_id: chatId,
        message_id: messageId,
      });
      return link.link;
    } catch {
      // Not every chat can produce a link; the post is still mirrored without one.
      return undefined;
    }
  }

  async close(): Promise<void> {
    this.#stopped = true;
    await this.client.close();
  }
}
