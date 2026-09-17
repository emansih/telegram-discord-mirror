import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, it } from 'node:test';
import type { Client } from 'tdl';
import type * as Td from 'tdlib-types';
import { TelegramSource } from '../src/telegram/client.js';
import type { MirrorMessage, TelegramRoute } from '../src/types.js';

/**
 * Cover for the `includeOutgoing` route flag.
 *
 * The filter lives in the update handler rather than in `normalize()`, so this
 * drives a fake TDLib client instead of calling a pure function.
 */

const DM_CHAT_ID = 8995965730; // a bot DM: plain positive, unlike a channel

/** Enough of `tdl.Client` for the subscribe/emit path; nothing here ever sends. */
function fakeClient() {
  const handlers = new Map<string, ((arg: unknown) => void)[]>();
  return {
    on(event: string, fn: (arg: unknown) => void) {
      handlers.set(event, [...(handlers.get(event) ?? []), fn]);
    },
    // Private chats cannot produce a t.me link, which is the case being modelled.
    invoke: async () => {
      throw new Error('available only for messages in supergroups and channel chats');
    },
    close: async () => {},
    emit(event: string, arg: unknown) {
      for (const fn of handlers.get(event) ?? []) fn(arg);
    },
  };
}

function route(over: Partial<TelegramRoute> = {}): TelegramRoute {
  return {
    source: 'telegram',
    label: 'resvicbot',
    telegramChatId: DM_CHAT_ID,
    discordChannelId: '112233445566778899',
    includeOutgoing: false,
    ...over,
  };
}

function message(isOutgoing: boolean): Td.message {
  return {
    _: 'message',
    id: 8388608,
    chat_id: DM_CHAT_ID,
    // Comfortably after `startedAt`, which `start()` captures as "now" in seconds.
    date: Math.floor(Date.now() / 1000) + 5,
    media_album_id: '0',
    is_outgoing: isOutgoing,
    content: {
      _: 'messageText',
      text: { _: 'formattedText', text: 'hi', entities: [] },
    },
  } as unknown as Td.message;
}

/** Runs one update through a source and returns whatever it emitted. */
async function mirrored(r: TelegramRoute, isOutgoing: boolean): Promise<MirrorMessage[]> {
  const client = fakeClient();
  const source = new TelegramSource(client as unknown as Client, [r]);
  const seen: MirrorMessage[] = [];
  source.onMessage((m) => seen.push(m));
  source.start();
  client.emit('update', { _: 'updateNewMessage', message: message(isOutgoing) });
  // The emit path awaits getMessageLink before handing over.
  await delay(0);
  return seen;
}

describe('telegram outgoing messages', () => {
  it('drops the account\'s own messages by default', async () => {
    assert.deepEqual(await mirrored(route(), true), []);
  });

  it('mirrors incoming messages either way', async () => {
    assert.equal((await mirrored(route(), false)).length, 1);
    assert.equal((await mirrored(route({ includeOutgoing: true }), false)).length, 1);
  });

  it('mirrors own messages when the route opts in', async () => {
    const [out] = await mirrored(route({ includeOutgoing: true }), true);
    assert.ok(out);
    // Own messages carry the plain chat title, exactly as the other side's do.
    assert.equal(out.sourceTitle, 'resvicbot');
    assert.equal(out.text, 'hi');
    assert.equal(out.link, undefined);
  });

  it('only opts in the chats whose route asked', async () => {
    const other = route({ telegramChatId: -1001234567890, label: 'Chan', includeOutgoing: true });
    const client = fakeClient();
    const source = new TelegramSource(client as unknown as Client, [route(), other]);
    const seen: MirrorMessage[] = [];
    source.onMessage((m) => seen.push(m));
    source.start();
    client.emit('update', { _: 'updateNewMessage', message: message(true) });
    await delay(0);
    assert.deepEqual(seen, []);
  });
});
