import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MirrorDb } from '../src/db.js';
import type { Destination } from '../src/discord/client.js';
import { ChannelQueues } from '../src/mirror/queue.js';
import { Router } from '../src/mirror/router.js';
import type { MediaFetcher, MirrorMedia, MirrorMessage } from '../src/types.js';

/**
 * Drives the real `Router.dispatch` -> `#deliver` -> `render` path against a stub
 * channel, to prove every `send()` carries what render() produced: content, embeds,
 * files, and above all `allowedMentions` (content can ping where embed text could not).
 */

const CHANNEL = 'C1';
const CHAT = '-1001234567890';

interface Sent {
  content?: string;
  embeds: unknown[];
  files: unknown[];
  allowedMentions?: { parse?: string[]; repliedUser?: boolean };
}

function harness() {
  const sent: Sent[] = [];
  const recorded: string[] = [];
  const channel = {
    async send(payload: Sent) {
      sent.push(payload);
      return { id: `m${sent.length}` };
    },
  };
  const fetcher: MediaFetcher = {
    async download(item: MirrorMedia) {
      return { ok: true, file: { ...item, path: `/tmp/${item.fileName}` } };
    },
    async cleanup() {},
  };
  const db = {
    recordDiscordMessage(_s: string, _c: string, _p: string, id: string) {
      recorded.push(id);
    },
  };
  const queues = new ChannelQueues();
  const destination = { channelId: CHANNEL, channel } as unknown as Destination;
  const router = new Router({
    db: db as unknown as MirrorDb,
    queues,
    routes: [
      {
        source: 'telegram',
        label: 'test',
        discordChannelId: CHANNEL,
        telegramChatId: Number(CHAT),
        includeOutgoing: false,
      },
    ],
    destinations: new Map([[CHANNEL, destination]]),
    fetchers: { telegram: fetcher, bluesky: fetcher },
    maxUploadBytes: 10 * 1024 * 1024,
    downloadTimeoutMs: 1000,
  });
  return { router, queues, sent, recorded };
}

const photo: MirrorMedia = {
  kind: 'photo',
  locator: { via: 'tdlib', fileId: 1 },
  size: 100,
  fileName: 'photo_1.jpg',
  mimeType: 'image/jpeg',
  isImage: true,
};

function post(over: Partial<MirrorMessage> = {}): MirrorMessage {
  return {
    source: 'telegram',
    sourceId: CHAT,
    postId: '1',
    ordinal: 1,
    date: 1_770_000_000,
    sourceTitle: 'Chan',
    text: 'hello',
    media: [],
    link: 'https://t.me/c/1/1',
    ...over,
  };
}

describe('router delivery', () => {
  it('passes content, files, embeds and allowedMentions to send() for a single-message post', async () => {
    const { router, queues, sent, recorded } = harness();
    router.dispatch(post({ text: '@everyone @here <@123> <@&123> hi', media: [photo] }));
    await queues.drain();

    assert.equal(sent.length, 1);
    const payload = sent[0]!;
    assert.equal(payload.content, '@everyone @here <@123> <@&123> hi');
    assert.equal(payload.embeds.length, 1);
    assert.equal(payload.files.length, 1);
    assert.deepEqual(payload.allowedMentions?.parse, []);
    assert.equal(payload.allowedMentions?.repliedUser, false);
    assert.deepEqual(recorded, ['m1']);
  });

  it('passes allowedMentions on every send() of a split post, embed only on the last', async () => {
    const { router, queues, sent, recorded } = harness();
    const text = Array.from({ length: 90 }, (_, i) => `@everyone line ${i} ${'w'.repeat(40)}`).join('\n');
    router.dispatch(post({ text, media: [photo] }));
    await queues.drain();

    assert.ok(sent.length >= 3, `sent ${sent.length}`);
    sent.forEach((payload, i) => {
      assert.deepEqual(payload.allowedMentions?.parse, [], `message ${i}`);
      assert.ok((payload.content ?? '').length <= 2000);
      assert.equal(payload.embeds.length, i === sent.length - 1 ? 1 : 0);
      assert.equal(payload.files.length, i === sent.length - 1 ? 1 : 0);
    });
    assert.equal(sent.map((p) => p.content).join('\n'), text);
    // The post is recorded against its first Discord message.
    assert.deepEqual(recorded, ['m1']);
  });

  it('sends a media-only post as just the embed and file, with no content key', async () => {
    const { router, queues, sent } = harness();
    router.dispatch(post({ text: '   ', media: [photo] }));
    await queues.drain();

    assert.equal(sent.length, 1);
    assert.ok(!('content' in sent[0]!));
    assert.equal(sent[0]!.embeds.length, 1);
    assert.equal(sent[0]!.files.length, 1);
    assert.deepEqual(sent[0]!.allowedMentions?.parse, []);
  });
});
