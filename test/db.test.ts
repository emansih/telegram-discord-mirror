import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { MirrorDb } from '../src/db.js';

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mirror-db-'));
  path = join(dir, 'mirror.db');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('MirrorDb dedup', () => {
  it('claims a post once and refuses the second attempt', () => {
    const db = new MirrorDb(path);
    assert.equal(db.claim('bluesky', 'did:plc:a', 'at://x/1'), true);
    assert.equal(db.claim('bluesky', 'did:plc:a', 'at://x/1'), false);
    db.close();
  });

  it('keeps sources separate even when ids collide', () => {
    const db = new MirrorDb(path);
    assert.equal(db.claim('telegram', '-1001', '42'), true);
    // Same id strings, different source: must not be treated as already seen.
    assert.equal(db.claim('bluesky', '-1001', '42'), true);
    db.close();
  });

  it('remembers claims across a restart', () => {
    const first = new MirrorDb(path);
    assert.equal(first.claim('bluesky', 'did:plc:a', 'at://x/1'), true);
    first.close();

    const second = new MirrorDb(path);
    assert.equal(second.claim('bluesky', 'did:plc:a', 'at://x/1'), false);
    assert.equal(second.has('bluesky', 'did:plc:a', 'at://x/1'), true);
    second.close();
  });

  it('release lets a post be retried', () => {
    const db = new MirrorDb(path);
    db.claim('bluesky', 'did:plc:a', 'at://x/1');
    db.release('bluesky', 'did:plc:a', 'at://x/1');
    assert.equal(db.claim('bluesky', 'did:plc:a', 'at://x/1'), true);
    db.close();
  });

  it('records the Discord message id against the right row', () => {
    const db = new MirrorDb(path);
    db.claim('bluesky', 'did:plc:a', 'at://x/1');
    db.claim('bluesky', 'did:plc:a', 'at://x/2');
    db.recordDiscordMessage('bluesky', 'did:plc:a', 'at://x/1', '999');
    db.close();

    const raw = new DatabaseSync(path);
    const rows = raw
      .prepare('SELECT post_id, discord_message_id FROM seen_posts ORDER BY post_id')
      .all() as Array<{ post_id: string; discord_message_id: string | null }>;
    // node:sqlite returns null-prototype objects, so compare field by field rather
    // than with deepStrictEqual.
    assert.deepEqual(
      rows.map((r) => [r.post_id, r.discord_message_id]),
      [
        ['at://x/1', '999'],
        ['at://x/2', null],
      ],
    );
    raw.close();
  });

  it('prunes dedup rows past the retention window but keeps watermarks', () => {
    const db = new MirrorDb(path);
    db.claim('bluesky', 'did:plc:a', 'at://x/old');
    db.setWatermark('bluesky', 'did:plc:a', 1_700_000_000_000);
    db.close();

    // Backdate the row past the 7-day retention window.
    const raw = new DatabaseSync(path);
    raw.prepare('UPDATE seen_posts SET created_at = ?').run(1_000_000);
    raw.close();

    const reopened = new MirrorDb(path);
    assert.equal(reopened.pruneOld(), 1);
    assert.equal(reopened.has('bluesky', 'did:plc:a', 'at://x/old'), false);
    // The watermark is what stops a poller re-posting after long downtime, so it
    // must outlive the dedup rows.
    assert.equal(reopened.getWatermark('bluesky', 'did:plc:a'), 1_700_000_000_000);
    reopened.close();
  });
});

describe('MirrorDb watermark', () => {
  it('is undefined until set, which is what triggers a cold start', () => {
    const db = new MirrorDb(path);
    assert.equal(db.getWatermark('bluesky', 'did:plc:a'), undefined);
    db.close();
  });

  it('upserts and survives a restart', () => {
    const first = new MirrorDb(path);
    first.setWatermark('bluesky', 'did:plc:a', 1000);
    first.setWatermark('bluesky', 'did:plc:a', 2000);
    assert.equal(first.getWatermark('bluesky', 'did:plc:a'), 2000);
    first.close();

    const second = new MirrorDb(path);
    assert.equal(second.getWatermark('bluesky', 'did:plc:a'), 2000);
    second.close();
  });

  it('keeps a separate mark per source id', () => {
    const db = new MirrorDb(path);
    db.setWatermark('bluesky', 'did:plc:a', 1000);
    db.setWatermark('bluesky', 'did:plc:b', 2000);
    assert.equal(db.getWatermark('bluesky', 'did:plc:a'), 1000);
    assert.equal(db.getWatermark('bluesky', 'did:plc:b'), 2000);
    db.close();
  });
});

describe('legacy seen -> seen_posts migration', () => {
  /** Builds a database in the pre-Bluesky shape. */
  function legacyDb(): void {
    const raw = new DatabaseSync(path);
    raw.exec(`
      CREATE TABLE seen (
        tg_chat_id         INTEGER NOT NULL,
        tg_message_id      INTEGER NOT NULL,
        discord_message_id TEXT,
        created_at         INTEGER NOT NULL,
        PRIMARY KEY (tg_chat_id, tg_message_id)
      );
    `);
    raw
      .prepare('INSERT INTO seen VALUES (?, ?, ?, ?)')
      .run(-1001234567890, 8388608, '555', Math.floor(Date.now() / 1000));
    raw.close();
  }

  it('carries old Telegram rows forward so they are not re-posted', () => {
    legacyDb();
    const db = new MirrorDb(path);
    // The same chat/message the old build had already handled.
    assert.equal(db.claim('telegram', '-1001234567890', '8388608'), false);
    assert.equal(db.has('telegram', '-1001234567890', '8388608'), true);
    db.close();
  });

  it('preserves the recorded Discord message id', () => {
    legacyDb();
    const db = new MirrorDb(path);
    db.close();

    const raw = new DatabaseSync(path);
    const row = raw
      .prepare('SELECT discord_message_id AS id FROM seen_posts WHERE source = ?')
      .get('telegram') as { id: string };
    assert.equal(row.id, '555');
    raw.close();
  });

  it('is idempotent across repeated opens', () => {
    legacyDb();
    new MirrorDb(path).close();
    new MirrorDb(path).close();
    const db = new MirrorDb(path);

    const raw = new DatabaseSync(path);
    const { n } = raw.prepare('SELECT COUNT(*) AS n FROM seen_posts').get() as { n: number };
    assert.equal(Number(n), 1);
    raw.close();
    db.close();
  });

  it('works on a fresh database with no legacy table', () => {
    const db = new MirrorDb(path);
    assert.equal(db.claim('telegram', '-1', '1'), true);
    db.close();
  });
});
