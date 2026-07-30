import { AppBskyFeedDefs, AtpAgent, XRPCError } from '@atproto/api';
import { SetupError } from '../errors.js';
import { logger } from '../logger.js';
import type {
  BlueskyRoute,
  MirrorMessage,
  MirrorSource,
  WatermarkStore,
} from '../types.js';
import { normalize } from './normalize.js';

/**
 * Watching Bluesky profiles.
 *
 * Bluesky has no push channel comparable to TDLib's update stream, so this polls
 * `app.bsky.feed.getAuthorFeed`. Two consequences shape the whole file:
 *
 *  - **A persisted watermark is mandatory.** The Telegram source can hold
 *    `startedAt` in memory because TDLib replays a cache on connect. A poller has
 *    no such replay: with only an in-memory mark, every restart would re-post
 *    everything published since the process started. The watermark lives in
 *    `source_state` and outlives both restarts and the 7-day dedup retention.
 *  - **No credentials.** `getAuthorFeed` and `getProfile` are public on the AppView,
 *    so the agent never logs in. There is nothing on disk that is a credential,
 *    which is the opposite of the Telegram side's `td.binlog`.
 */

/** Feed items per request in steady state. The lexicon allows 1-100. */
const PAGE_SIZE = 50;

/**
 * Pages walked in one poll before giving up on catching up.
 *
 * After long downtime the gap can exceed any sane number of requests. Rather than
 * replay months of history into a live channel, the catch-up is truncated and the
 * watermark jumps forward — loudly.
 */
const MAX_PAGES = 5;

/** Consecutive-failure backoff ceiling, as a multiple of the poll interval. */
const MAX_BACKOFF_FACTOR = 8;

export interface BlueskySourceOptions {
  agent: AtpAgent;
  routes: BlueskyRoute[];
  state: WatermarkStore;
  pollIntervalMs: number;
}

interface PrimedRoute {
  route: BlueskyRoute;
  /**
   * The resolved DID, used as `sourceId` everywhere downstream.
   *
   * Deliberately not the configured `actor` string: Bluesky handles are domain
   * names and genuinely change, so keying dedup and the watermark on a handle would
   * silently reset both when someone renames. A DID never changes.
   */
  did: string;
}

export class BlueskySource implements MirrorSource {
  readonly kind = 'bluesky' as const;
  readonly #opts: BlueskySourceOptions;
  #primed: PrimedRoute[] = [];
  #handler?: (message: MirrorMessage) => void;
  #timer?: NodeJS.Timeout;
  #failures = 0;
  #stopped = false;
  #polling = false;

  constructor(opts: BlueskySourceOptions) {
    this.#opts = opts;
  }

  /**
   * Resolves every configured actor to a DID.
   *
   * The analogue of `TelegramSource.primeChats`: it proves each profile exists
   * before any polling starts, and follows the same partial-failure policy — warn
   * about the ones that fail, fail hard only if none resolve.
   */
  async prime(): Promise<void> {
    const primed: PrimedRoute[] = [];
    const missing: BlueskyRoute[] = [];

    for (const route of this.#opts.routes) {
      try {
        const { data } = await this.#opts.agent.getProfile({ actor: route.actor });
        primed.push({ route, did: data.did });
        logger.info(
          { actor: route.actor, did: data.did, handle: data.handle, posts: data.postsCount },
          'watching Bluesky profile',
        );
      } catch (err) {
        missing.push(route);
        logger.error(
          { actor: route.actor, label: route.label, err: describe(err) },
          'could not resolve Bluesky profile',
        );
      }
    }

    if (missing.length === this.#opts.routes.length) {
      throw new SetupError(
        `None of the ${this.#opts.routes.length} configured Bluesky profile(s) could be resolved. ` +
          `Check the \`actor\` values in your config — each must be a handle such as "ingress.com" or a DID. ` +
          `\`pnpm run resolve-bluesky <handle>\` prints a ready-to-paste route block.`,
      );
    }
    if (missing.length > 0) {
      logger.warn(
        { profiles: missing.map((r) => r.label) },
        'some Bluesky profiles are unavailable and will be skipped',
      );
    }

    this.#primed = primed;
  }

  /** The configured routes with `actor` replaced by the resolved DID. */
  resolvedRoutes(): BlueskyRoute[] {
    return this.#primed.map(({ route, did }) => ({ ...route, actor: did }));
  }

  onMessage(handler: (message: MirrorMessage) => void): void {
    this.#handler = handler;
  }

  /** Begins polling, starting immediately rather than after one interval. */
  start(): void {
    if (this.#primed.length === 0) {
      logger.warn('no usable Bluesky routes; not polling');
      return;
    }
    this.#schedule(0);
  }

  #schedule(delayMs: number): void {
    if (this.#stopped) return;
    // A one-shot timer rather than setInterval, so a slow poll can never overlap
    // itself and the backoff below can vary the delay.
    this.#timer = setTimeout(() => void this.#tick(), delayMs);
  }

  /**
   * Polls every primed route once, returning true if any of them failed.
   *
   * Separate from the timer so one poll is observable on its own — the scheduling
   * and the polling are independently uninteresting, and only together do they
   * need a running clock.
   */
  async pollAllOnce(): Promise<boolean> {
    let failed = false;
    for (const primed of this.#primed) {
      if (this.#stopped) break;
      try {
        await this.#pollRoute(primed);
      } catch (err) {
        failed = true;
        logger.error(
          { actor: primed.route.actor, label: primed.route.label, err: describe(err) },
          'Bluesky poll failed; watermark unchanged, will retry',
        );
      }
    }
    return failed;
  }

  async #tick(): Promise<void> {
    if (this.#stopped || this.#polling) return;
    this.#polling = true;

    let failed = false;
    try {
      failed = await this.pollAllOnce();
    } finally {
      this.#polling = false;
    }

    // A dropped poll is self-healing: the watermark was not advanced, so the next
    // tick re-fetches the same window. Only the delay grows.
    this.#failures = failed ? this.#failures + 1 : 0;
    const factor = Math.min(2 ** this.#failures, MAX_BACKOFF_FACTOR);
    this.#schedule(this.#opts.pollIntervalMs * factor);
  }

  async #pollRoute(primed: PrimedRoute): Promise<void> {
    const { route, did } = primed;
    const watermark = this.#opts.state.getWatermark('bluesky', did);

    const { items, newest } =
      watermark === undefined
        ? await this.#coldStart(primed)
        : await this.#since(primed, watermark);

    // Oldest first, so Discord ordering matches the order things were posted.
    for (const item of items.reverse()) {
      if (this.#stopped) return;
      const message = normalize(item, did);
      if (!message) {
        logger.warn({ uri: item.post.uri }, 'skipping Bluesky item with unreadable record');
        continue;
      }
      this.#handler?.(message);
    }

    // Advanced after dispatch. Dispatch only *enqueues*, so a crash between here and
    // the send leaves a claimed-but-unsent post — exactly the existing Telegram
    // failure mode, and why the dedup claim is a separate layer from the watermark.
    if (newest !== undefined && newest > (watermark ?? 0)) {
      this.#opts.state.setWatermark('bluesky', did, newest);
    }

    if (items.length > 0) {
      logger.debug({ actor: route.label, posts: items.length }, 'Bluesky poll found new posts');
    }
  }

  /**
   * First run against a profile: mirror only the newest `seedCount` posts.
   *
   * Everything older is skipped by fiat — the watermark jumps to the newest item
   * seen, so a 315-post backlog is never walked. `limit` overshoots `seedCount`
   * because the API counts items *before* reposts and unreadable records are
   * filtered out.
   */
  async #coldStart(primed: PrimedRoute): Promise<{ items: FeedItem[]; newest?: number }> {
    const { route } = primed;
    const limit = Math.min(100, Math.max(route.seedCount * 2, 10));
    const page = await this.#fetch(primed, limit, undefined);

    const newest = page.feed.length > 0 ? maxTimestamp(page.feed) : undefined;
    const usable = page.feed.filter((item) => this.#usable(item, route)).slice(0, route.seedCount);

    logger.info(
      { actor: route.label, seeded: usable.length, available: page.feed.length },
      route.seedCount > 0
        ? 'first run: seeding the most recent posts'
        : 'first run: recording position without posting',
    );

    return { items: usable, ...(newest !== undefined ? { newest } : {}) };
  }

  /** Steady state: everything newer than the watermark, oldest-first when returned. */
  async #since(
    primed: PrimedRoute,
    watermark: number,
  ): Promise<{ items: FeedItem[]; newest?: number }> {
    const collected: FeedItem[] = [];
    let newest: number | undefined;
    let cursor: string | undefined;
    let crossed = false;

    for (let page = 0; page < MAX_PAGES && !crossed; page++) {
      const data = await this.#fetch(primed, PAGE_SIZE, cursor);
      if (data.feed.length === 0) break;

      for (const item of data.feed) {
        const ts = timestampOf(item);
        if (ts !== undefined && (newest === undefined || ts > newest)) newest = ts;
        // The feed is ordered newest-first, so the first item at or below the
        // watermark means everything after it has already been handled.
        if (ts !== undefined && ts <= watermark) {
          crossed = true;
          break;
        }
        if (this.#usable(item, primed.route)) collected.push(item);
      }

      cursor = data.cursor;
      if (!cursor) break;
    }

    if (!crossed && cursor) {
      logger.warn(
        { actor: primed.route.label, pages: MAX_PAGES, collected: collected.length },
        'stopped catching up after the page limit; older posts in the gap will be skipped',
      );
    }

    return { items: collected, ...(newest !== undefined ? { newest } : {}) };
  }

  async #fetch(
    primed: PrimedRoute,
    limit: number,
    cursor: string | undefined,
  ): Promise<{ feed: FeedItem[]; cursor?: string }> {
    const { data } = await this.#opts.agent.getAuthorFeed({
      actor: primed.did,
      filter: primed.route.filter,
      limit,
      includePins: false,
      ...(cursor ? { cursor } : {}),
    });
    return { feed: data.feed, ...(data.cursor ? { cursor: data.cursor } : {}) };
  }

  /** Whether an item should be mirrored at all, per that route's settings. */
  #usable(item: FeedItem, route: BlueskyRoute): boolean {
    // `reason` can also be `reasonPin`; `includePins: false` should prevent that,
    // but testing for reposts specifically keeps a pinned post from being dropped
    // by accident if it ever does appear.
    if (!route.includeReposts && AppBskyFeedDefs.isReasonRepost(item.reason)) return false;
    return true;
  }

  async close(): Promise<void> {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    // Nothing to tear down: the agent holds no session and no socket of its own.
  }
}

type FeedItem = AppBskyFeedDefs.FeedViewPost;

/**
 * The item's position in the feed, as epoch milliseconds.
 *
 * `indexedAt` rather than `createdAt`: the former is server-assigned and matches
 * the order the feed is paged in, while the latter is client-supplied and can be
 * backdated. For a repost, the reason's own `indexedAt` is what the feed sorts by.
 */
function timestampOf(item: FeedItem): number | undefined {
  const raw = AppBskyFeedDefs.isReasonRepost(item.reason)
    ? item.reason.indexedAt
    : item.post.indexedAt;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : undefined;
}

function maxTimestamp(items: FeedItem[]): number | undefined {
  let max: number | undefined;
  for (const item of items) {
    const ts = timestampOf(item);
    if (ts !== undefined && (max === undefined || ts > max)) max = ts;
  }
  return max;
}

/** XRPC errors carry a status worth logging — 429 in particular. */
function describe(err: unknown): string {
  if (err instanceof XRPCError) {
    return `${err.status} ${err.error ?? ''} ${err.message}`.trim();
  }
  return err instanceof Error ? err.message : String(err);
}

/** Creates the unauthenticated agent used for all reads. */
export function createBlueskyAgent(service: string): AtpAgent {
  return new AtpAgent({ service });
}
