import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AppBskyFeedDefs, AtpAgent } from '@atproto/api';
import { BlueskySource } from '../src/bluesky/client.js';
import type { BlueskyRoute, MirrorMessage, SourceKind, WatermarkStore } from '../src/types.js';
import { feedItems } from './fixtures/ingress-feed.js';

const DID = 'did:plc:agnrn37egagk4zpcl2p6tqp5';

/** In-memory stand-in for the `source_state` table. */
class FakeState implements WatermarkStore {
  readonly marks = new Map<string, number>();
  getWatermark(source: SourceKind, sourceId: string): number | undefined {
    return this.marks.get(`${source}:${sourceId}`);
  }
  setWatermark(source: SourceKind, sourceId: string, ms: number): void {
    this.marks.set(`${source}:${sourceId}`, ms);
  }
}

interface Page {
  feed: AppBskyFeedDefs.FeedViewPost[];
  cursor?: string;
}

/**
 * Minimal AtpAgent stand-in.
 *
 * Only `getProfile` and `getAuthorFeed` are ever called, so the cast is honest —
 * exercising the poll logic against a real network would test Bluesky, not this.
 */
function fakeAgent(pages: Page[]): { agent: AtpAgent; calls: Array<Record<string, unknown>> } {
  const calls: Array<Record<string, unknown>> = [];
  let index = 0;
  const agent = {
    getProfile: async () => ({ data: { did: DID, handle: 'ingress.com', postsCount: 315 } }),
    getAuthorFeed: async (params: Record<string, unknown>) => {
      calls.push(params);
      const page = pages[index++] ?? { feed: [] };
      return { data: { feed: page.feed, cursor: page.cursor } };
    },
  } as unknown as AtpAgent;
  return { agent, calls };
}

/** Synthesizes a post with a controllable indexedAt, based on a real fixture. */
function itemAt(iso: string, rkey: string): AppBskyFeedDefs.FeedViewPost {
  const base = feedItems.find((i) => i.post.embed === undefined) ?? feedItems[0]!;
  return {
    ...base,
    post: {
      ...base.post,
      uri: `at://${DID}/app.bsky.feed.post/${rkey}`,
      indexedAt: iso,
      record: { ...base.post.record, createdAt: iso },
    },
  } as AppBskyFeedDefs.FeedViewPost;
}

function route(overrides: Partial<BlueskyRoute> = {}): BlueskyRoute {
  return {
    source: 'bluesky',
    label: 'Ingress',
    actor: 'ingress.com',
    discordChannelId: '1396429370960253039',
    filter: 'posts_and_author_threads',
    includeReposts: false,
    seedCount: 3,
    ...overrides,
  };
}

/**
 * Runs prime() then exactly one poll, collecting what was emitted.
 *
 * `start()` is not used: it schedules a repeating timer, and the interesting
 * behaviour is one tick of it.
 */
async function pollOnce(
  pages: Page[],
  state: WatermarkStore,
  overrides: Partial<BlueskyRoute> = {},
): Promise<{ emitted: MirrorMessage[]; calls: Array<Record<string, unknown>> }> {
  const { agent, calls } = fakeAgent(pages);
  const source = new BlueskySource({ agent, routes: [route(overrides)], state, pollIntervalMs: 60_000 });
  const emitted: MirrorMessage[] = [];
  source.onMessage((m) => emitted.push(m));
  await source.prime();
  await source.pollAllOnce();
  return { emitted, calls };
}

describe('BlueskySource cold start', () => {
  it('seeds exactly seedCount posts out of a large backlog', async () => {
    const feed = Array.from({ length: 10 }, (_, i) =>
      itemAt(`2026-07-${String(20 - i).padStart(2, '0')}T00:00:00.000Z`, `p${i}`),
    );
    const state = new FakeState();
    const { emitted } = await pollOnce([{ feed, cursor: 'more' }], state, { seedCount: 3 });
    assert.equal(emitted.length, 3);
  });

  it('emits oldest-first so Discord order matches Bluesky order', async () => {
    const feed = [
      itemAt('2026-07-20T00:00:00.000Z', 'newest'),
      itemAt('2026-07-19T00:00:00.000Z', 'middle'),
      itemAt('2026-07-18T00:00:00.000Z', 'oldest'),
    ];
    const state = new FakeState();
    const { emitted } = await pollOnce([{ feed }], state, { seedCount: 3 });
    assert.deepEqual(
      emitted.map((m) => m.postId.split('/').pop()),
      ['oldest', 'middle', 'newest'],
    );
  });

  it('records the newest position so the next poll finds nothing', async () => {
    const feed = [itemAt('2026-07-20T00:00:00.000Z', 'a'), itemAt('2026-07-19T00:00:00.000Z', 'b')];
    const state = new FakeState();

    const first = await pollOnce([{ feed }], state, { seedCount: 3 });
    assert.equal(first.emitted.length, 2);
    assert.equal(state.getWatermark('bluesky', DID), Date.parse('2026-07-20T00:00:00.000Z'));

    const second = await pollOnce([{ feed }], state, { seedCount: 3 });
    assert.equal(second.emitted.length, 0, 'a second poll must not re-post the seed');
  });

  it('posts nothing but still records a position when seedCount is 0', async () => {
    const feed = [itemAt('2026-07-20T00:00:00.000Z', 'a')];
    const state = new FakeState();
    const { emitted } = await pollOnce([{ feed }], state, { seedCount: 0 });
    assert.equal(emitted.length, 0);
    assert.equal(state.getWatermark('bluesky', DID), Date.parse('2026-07-20T00:00:00.000Z'));
  });

  it('requests more items than seedCount, since the API counts pre-filter', async () => {
    const state = new FakeState();
    const { calls } = await pollOnce([{ feed: [] }], state, { seedCount: 3 });
    assert.ok((calls[0]!.limit as number) >= 10, `limit was ${calls[0]!.limit}`);
  });

  it('does not page beyond the first request', async () => {
    const feed = Array.from({ length: 10 }, (_, i) => itemAt(`2026-07-0${i % 9 + 1}T00:00:00.000Z`, `p${i}`));
    const state = new FakeState();
    const { calls } = await pollOnce([{ feed, cursor: 'more' }, { feed, cursor: 'more' }], state);
    assert.equal(calls.length, 1, 'a cold start must never walk the backlog');
  });
});

describe('BlueskySource steady state', () => {
  it('emits only posts newer than the watermark', async () => {
    const state = new FakeState();
    state.setWatermark('bluesky', DID, Date.parse('2026-07-19T00:00:00.000Z'));
    const feed = [
      itemAt('2026-07-21T00:00:00.000Z', 'new2'),
      itemAt('2026-07-20T00:00:00.000Z', 'new1'),
      itemAt('2026-07-19T00:00:00.000Z', 'atMark'),
      itemAt('2026-07-18T00:00:00.000Z', 'old'),
    ];
    const { emitted } = await pollOnce([{ feed }], state);
    assert.deepEqual(
      emitted.map((m) => m.postId.split('/').pop()),
      ['new1', 'new2'],
    );
    assert.equal(state.getWatermark('bluesky', DID), Date.parse('2026-07-21T00:00:00.000Z'));
  });

  it('treats a post exactly at the watermark as already handled', async () => {
    const state = new FakeState();
    const mark = Date.parse('2026-07-20T00:00:00.000Z');
    state.setWatermark('bluesky', DID, mark);
    const { emitted } = await pollOnce([{ feed: [itemAt('2026-07-20T00:00:00.000Z', 'same')] }], state);
    assert.equal(emitted.length, 0);
  });

  it('pages until it crosses the watermark', async () => {
    const state = new FakeState();
    state.setWatermark('bluesky', DID, Date.parse('2026-07-10T00:00:00.000Z'));
    const { emitted, calls } = await pollOnce(
      [
        { feed: [itemAt('2026-07-20T00:00:00.000Z', 'a')], cursor: 'p2' },
        { feed: [itemAt('2026-07-15T00:00:00.000Z', 'b')], cursor: 'p3' },
        { feed: [itemAt('2026-07-09T00:00:00.000Z', 'crossed')], cursor: 'p4' },
      ],
      state,
    );
    assert.equal(calls.length, 3);
    assert.deepEqual(
      emitted.map((m) => m.postId.split('/').pop()),
      ['b', 'a'],
    );
  });

  it('stops after the page limit rather than replaying long downtime', async () => {
    const state = new FakeState();
    state.setWatermark('bluesky', DID, Date.parse('2020-01-01T00:00:00.000Z'));
    // Every page stays above the watermark and offers another cursor.
    const pages = Array.from({ length: 20 }, (_, i) => ({
      feed: [itemAt(`2026-07-${String(20 - i).padStart(2, '0')}T00:00:00.000Z`, `p${i}`)],
      cursor: `c${i}`,
    }));
    const { calls } = await pollOnce(pages, state);
    assert.equal(calls.length, 5, 'MAX_PAGES should bound the catch-up');
    // The mark still jumps forward, so the next poll does not retry the same gap.
    assert.equal(state.getWatermark('bluesky', DID), Date.parse('2026-07-20T00:00:00.000Z'));
  });

  it('leaves the watermark untouched when a poll throws', async () => {
    const state = new FakeState();
    state.setWatermark('bluesky', DID, 1000);
    const agent = {
      getProfile: async () => ({ data: { did: DID, handle: 'ingress.com' } }),
      getAuthorFeed: async () => {
        throw new Error('429 rate limited');
      },
    } as unknown as AtpAgent;

    const source = new BlueskySource({ agent, routes: [route()], state, pollIntervalMs: 60_000 });
    await source.prime();
    // A failed poll is swallowed and retried on the next tick, not fatal.
    await source.pollAllOnce();
    assert.equal(state.getWatermark('bluesky', DID), 1000);
  });

  it('passes the configured filter through to the API', async () => {
    const state = new FakeState();
    const { calls } = await pollOnce([{ feed: [] }], state, { filter: 'posts_no_replies' });
    assert.equal(calls[0]!.filter, 'posts_no_replies');
    assert.equal(calls[0]!.includePins, false);
    // Always the resolved DID, never the configured handle.
    assert.equal(calls[0]!.actor, DID);
  });
});

describe('BlueskySource reposts', () => {
  const repost = (iso: string, rkey: string): AppBskyFeedDefs.FeedViewPost =>
    ({
      ...itemAt(iso, rkey),
      reason: {
        $type: 'app.bsky.feed.defs#reasonRepost',
        by: { did: 'did:plc:booster', handle: 'booster.test', displayName: 'Booster' },
        indexedAt: iso,
      },
    }) as unknown as AppBskyFeedDefs.FeedViewPost;

  it('drops reposts by default', async () => {
    const state = new FakeState();
    state.setWatermark('bluesky', DID, Date.parse('2026-07-01T00:00:00.000Z'));
    const feed = [repost('2026-07-20T00:00:00.000Z', 'r1'), itemAt('2026-07-19T00:00:00.000Z', 'own')];
    const { emitted } = await pollOnce([{ feed }], state);
    assert.deepEqual(
      emitted.map((m) => m.postId.split('/').pop()),
      ['own'],
    );
  });

  it('includes them when includeReposts is set', async () => {
    const state = new FakeState();
    state.setWatermark('bluesky', DID, Date.parse('2026-07-01T00:00:00.000Z'));
    const feed = [repost('2026-07-20T00:00:00.000Z', 'r1')];
    const { emitted } = await pollOnce([{ feed }], state, { includeReposts: true });
    assert.equal(emitted.length, 1);
    assert.match(emitted[0]!.text, /Reposted by Booster/);
  });

  it('advances the watermark past a dropped repost', async () => {
    // Otherwise the same repost is re-examined on every single poll, forever.
    const state = new FakeState();
    state.setWatermark('bluesky', DID, Date.parse('2026-07-01T00:00:00.000Z'));
    await pollOnce([{ feed: [repost('2026-07-20T00:00:00.000Z', 'r1')] }], state);
    assert.equal(state.getWatermark('bluesky', DID), Date.parse('2026-07-20T00:00:00.000Z'));
  });
});

describe('BlueskySource prime', () => {
  it('exposes routes keyed by resolved DID, not by handle', async () => {
    const { agent } = fakeAgent([]);
    const source = new BlueskySource({
      agent,
      routes: [route({ actor: 'ingress.com' })],
      state: new FakeState(),
      pollIntervalMs: 60_000,
    });
    await source.prime();
    // Handles are mutable domain names; the DID is what dedup and the watermark key on.
    assert.deepEqual(source.resolvedRoutes().map((r) => r.actor), [DID]);
  });

  it('throws a SetupError when no profile resolves', async () => {
    const agent = {
      getProfile: async () => {
        throw new Error('Profile not found');
      },
    } as unknown as AtpAgent;
    const source = new BlueskySource({
      agent,
      routes: [route()],
      state: new FakeState(),
      pollIntervalMs: 60_000,
    });
    await assert.rejects(() => source.prime(), /None of the 1 configured Bluesky profile/);
  });

  it('keeps the working profiles when only some resolve', async () => {
    let call = 0;
    const agent = {
      getProfile: async () => {
        if (call++ === 0) throw new Error('nope');
        return { data: { did: DID, handle: 'ingress.com' } };
      },
    } as unknown as AtpAgent;
    const source = new BlueskySource({
      agent,
      routes: [route({ actor: 'broken.test', label: 'Broken' }), route()],
      state: new FakeState(),
      pollIntervalMs: 60_000,
    });
    await source.prime();
    assert.equal(source.resolvedRoutes().length, 1);
  });
});
