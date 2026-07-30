import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SourceKind } from './types.js';

/**
 * Persistent state for the mirror.
 *
 * `seen_posts` does two jobs:
 *  - dedup, so a redelivered update or an overlapping poll cannot double-post;
 *  - the source -> Discord message id map.
 *
 * The id map is not strictly needed for live-only mirroring, but recording it now
 * is what makes adding edit/delete mirroring later a small change instead of a
 * redesign.
 *
 * `source_state` holds each source's high-water mark. Telegram does not need one —
 * TDLib replays a cache and the in-memory `startedAt` filter handles it — but a
 * polling source does: without a persisted watermark every restart would re-post
 * everything newer than process start.
 *
 * Uses `node:sqlite`, built into Node, so there is no native module to compile in
 * the Docker image. It is still flagged experimental, hence the `--no-warnings`
 * flag in the `start` script.
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS seen_posts (
  source             TEXT NOT NULL,
  source_id          TEXT NOT NULL,
  post_id            TEXT NOT NULL,
  discord_message_id TEXT,
  created_at         INTEGER NOT NULL,
  PRIMARY KEY (source, source_id, post_id)
);
CREATE INDEX IF NOT EXISTS seen_posts_created_at ON seen_posts (created_at);

CREATE TABLE IF NOT EXISTS source_state (
  source       TEXT NOT NULL,
  source_id    TEXT NOT NULL,
  watermark_ms INTEGER NOT NULL,
  PRIMARY KEY (source, source_id)
);

-- Legacy: the Telegram-only dedup table, superseded by seen_posts. Kept so the
-- migration below always has a source table and so a downgrade still finds its
-- rows. Safe to drop once no rollback to a pre-Bluesky build is expected.
CREATE TABLE IF NOT EXISTS seen (
  tg_chat_id         INTEGER NOT NULL,
  tg_message_id      INTEGER NOT NULL,
  discord_message_id TEXT,
  created_at         INTEGER NOT NULL,
  PRIMARY KEY (tg_chat_id, tg_message_id)
);
`;

/**
 * Copies pre-Bluesky Telegram rows into the generic table.
 *
 * There is no migration runner in this repo, so this idempotent statement *is* the
 * migration. Without it, a restart in the minutes after upgrading could re-post a
 * Telegram message that had already been handled — `startedAt` only filters
 * messages older than process start, not ones that arrive either side of it.
 */
const MIGRATE_LEGACY_SEEN = `
INSERT OR IGNORE INTO seen_posts (source, source_id, post_id, discord_message_id, created_at)
SELECT 'telegram', CAST(tg_chat_id AS TEXT), CAST(tg_message_id AS TEXT), discord_message_id, created_at
FROM seen
`;

const RETENTION_SECONDS = 7 * 24 * 60 * 60;

export class MirrorDb {
  readonly #db: DatabaseSync;
  readonly #markSeen;
  readonly #hasSeen;
  readonly #forgetSeen;
  readonly #setDiscordId;
  readonly #prune;
  readonly #getWatermark;
  readonly #setWatermark;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    // WAL keeps the single writer from blocking on fsync for every post.
    this.#db.exec('PRAGMA journal_mode = WAL;');
    this.#db.exec(SCHEMA);
    this.#db.exec(MIGRATE_LEGACY_SEEN);

    this.#markSeen = this.#db.prepare(
      'INSERT OR IGNORE INTO seen_posts (source, source_id, post_id, created_at) VALUES (?, ?, ?, ?)',
    );
    this.#hasSeen = this.#db.prepare(
      'SELECT 1 AS hit FROM seen_posts WHERE source = ? AND source_id = ? AND post_id = ?',
    );
    this.#forgetSeen = this.#db.prepare(
      'DELETE FROM seen_posts WHERE source = ? AND source_id = ? AND post_id = ?',
    );
    this.#setDiscordId = this.#db.prepare(
      'UPDATE seen_posts SET discord_message_id = ? WHERE source = ? AND source_id = ? AND post_id = ?',
    );
    this.#prune = this.#db.prepare('DELETE FROM seen_posts WHERE created_at < ?');
    this.#getWatermark = this.#db.prepare(
      'SELECT watermark_ms AS ms FROM source_state WHERE source = ? AND source_id = ?',
    );
    this.#setWatermark = this.#db.prepare(
      `INSERT INTO source_state (source, source_id, watermark_ms) VALUES (?, ?, ?)
       ON CONFLICT (source, source_id) DO UPDATE SET watermark_ms = excluded.watermark_ms`,
    );
  }

  /**
   * Atomically claims a post. Returns true if this process is the first to see it,
   * false if it was already handled. Doing the check and the insert in one
   * statement avoids a check-then-act race between concurrent album flushes.
   */
  claim(source: SourceKind, sourceId: string, postId: string): boolean {
    const now = Math.floor(Date.now() / 1000);
    const result = this.#markSeen.run(source, sourceId, postId, now);
    // node:sqlite may report `changes` as a bigint depending on the value.
    return Number(result.changes) > 0;
  }

  has(source: SourceKind, sourceId: string, postId: string): boolean {
    return this.#hasSeen.get(source, sourceId, postId) !== undefined;
  }

  /** Releases a claim so a transient failure can be retried on the next delivery. */
  release(source: SourceKind, sourceId: string, postId: string): void {
    this.#forgetSeen.run(source, sourceId, postId);
  }

  recordDiscordMessage(
    source: SourceKind,
    sourceId: string,
    postId: string,
    discordMessageId: string,
  ): void {
    this.#setDiscordId.run(discordMessageId, source, sourceId, postId);
  }

  /**
   * The newest post already processed for a source, as epoch milliseconds.
   *
   * Milliseconds rather than the upstream ISO string: Bluesky's `indexedAt` carries
   * a variable number of fractional digits, so ISO strings do not compare
   * lexicographically and a naive string `>` would silently mis-order.
   */
  getWatermark(source: SourceKind, sourceId: string): number | undefined {
    const row = this.#getWatermark.get(source, sourceId) as { ms: number } | undefined;
    return row === undefined ? undefined : Number(row.ms);
  }

  setWatermark(source: SourceKind, sourceId: string, ms: number): void {
    this.#setWatermark.run(source, sourceId, ms);
  }

  /**
   * Drops dedup rows older than the retention window so the file cannot grow
   * forever. Deliberately leaves `source_state` alone: the watermark is what keeps
   * a polling source safe across downtime longer than this window.
   */
  pruneOld(): number {
    const cutoff = Math.floor(Date.now() / 1000) - RETENTION_SECONDS;
    return Number(this.#prune.run(cutoff).changes);
  }

  close(): void {
    this.#db.close();
  }
}
