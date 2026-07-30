import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AlbumCollector } from '../src/mirror/albums.js';
import type { MirrorMessage } from '../src/types.js';

const WINDOW = 40;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function part(overrides: Partial<MirrorMessage> = {}): MirrorMessage {
  return {
    source: 'telegram',
    sourceId: '-1001',
    postId: '1',
    ordinal: 1,
    date: 1_770_000_000,
    sourceTitle: 'Example',
    text: '',
    media: [],
    ...overrides,
  };
}

describe('AlbumCollector', () => {
  it('passes a standalone post straight through, synchronously', () => {
    const seen: MirrorMessage[] = [];
    const collector = new AlbumCollector(WINDOW, (m) => seen.push(m));
    collector.add(part());
    // No albumId means nothing to wait for; buffering it would add latency to every
    // single-image post.
    assert.equal(seen.length, 1);
    assert.equal(collector.pendingCount, 0);
  });

  it('treats a Bluesky post as standalone', () => {
    const seen: MirrorMessage[] = [];
    const collector = new AlbumCollector(WINDOW, (m) => seen.push(m));
    collector.add(part({ source: 'bluesky', sourceId: 'did:plc:a', postId: 'at://x/1' }));
    assert.equal(seen.length, 1);
  });

  it('buffers album parts and emits one merged post', async () => {
    const seen: MirrorMessage[] = [];
    const collector = new AlbumCollector(WINDOW, (m) => seen.push(m));
    collector.add(part({ postId: '1', ordinal: 1, albumId: '7' }));
    collector.add(part({ postId: '2', ordinal: 2, albumId: '7' }));
    assert.equal(seen.length, 0, 'must not emit before the window closes');
    assert.equal(collector.pendingCount, 1);

    await sleep(WINDOW * 3);
    assert.equal(seen.length, 1);
    assert.equal(collector.pendingCount, 0);
  });

  it('restarts the window while parts are still arriving', async () => {
    const seen: MirrorMessage[] = [];
    const collector = new AlbumCollector(WINDOW, (m) => seen.push(m));
    collector.add(part({ postId: '1', ordinal: 1, albumId: '7' }));
    await sleep(WINDOW * 0.6);
    collector.add(part({ postId: '2', ordinal: 2, albumId: '7' }));
    await sleep(WINDOW * 0.6);
    assert.equal(seen.length, 0, 'the second part should have reset the timer');

    await sleep(WINDOW * 2);
    assert.equal(seen.length, 1);
  });

  it('emits immediately at the 10-part cap without waiting', () => {
    const seen: MirrorMessage[] = [];
    const collector = new AlbumCollector(10_000, (m) => seen.push(m));
    for (let i = 1; i <= 10; i++) {
      collector.add(part({ postId: String(i), ordinal: i, albumId: '7' }));
    }
    // A full album cannot grow further, so waiting out a 10s window is pure delay.
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.media.length, 0);
  });

  it('keeps separate albums apart', async () => {
    const seen: MirrorMessage[] = [];
    const collector = new AlbumCollector(WINDOW, (m) => seen.push(m));
    collector.add(part({ postId: '1', ordinal: 1, albumId: '7' }));
    collector.add(part({ postId: '2', ordinal: 2, albumId: '8' }));
    assert.equal(collector.pendingCount, 2);
    await sleep(WINDOW * 3);
    assert.equal(seen.length, 2);
  });

  it('keeps identical album ids from different chats apart', async () => {
    const seen: MirrorMessage[] = [];
    const collector = new AlbumCollector(WINDOW, (m) => seen.push(m));
    collector.add(part({ sourceId: '-1001', postId: '1', albumId: '7' }));
    collector.add(part({ sourceId: '-1002', postId: '2', albumId: '7' }));
    assert.equal(collector.pendingCount, 2);
    await sleep(WINDOW * 3);
    assert.equal(seen.length, 2);
  });

  it('flushAll emits buffered albums right away, for shutdown', () => {
    const seen: MirrorMessage[] = [];
    const collector = new AlbumCollector(10_000, (m) => seen.push(m));
    collector.add(part({ postId: '1', ordinal: 1, albumId: '7' }));
    collector.add(part({ postId: '2', ordinal: 2, albumId: '8' }));
    collector.flushAll();
    assert.equal(seen.length, 2);
    assert.equal(collector.pendingCount, 0);
  });
});
