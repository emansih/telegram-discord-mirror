import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Persistent state for the mirror.
 *
 * One table does two jobs:
 *  - dedup, so a TDLib reconnect that redelivers an update cannot double-post;
 *  - the Telegram -> Discord message id map.
 *
 * The id map is not strictly needed for live-only mirroring, but recording it now
 * is what makes adding edit/delete mirroring later a small change instead of a
 * redesign.
 *
 * Uses `node:sqlite`, built into Node, so there is no native module to compile in
 * the Docker image. It is still flagged experimental, hence the `--no-warnings`
 * flag in the `start` script; the surface used here is four methods wide.
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS seen (
  tg_chat_id         INTEGER NOT NULL,
  tg_message_id      INTEGER NOT NULL,
  discord_message_id TEXT,
  created_at         INTEGER NOT NULL,
  PRIMARY KEY (tg_chat_id, tg_message_id)
);
CREATE INDEX IF NOT EXISTS seen_created_at ON seen (created_at);
`;

const RETENTION_SECONDS = 7 * 24 * 60 * 60;

export class MirrorDb {
  readonly #db: DatabaseSync;
  readonly #markSeen;
  readonly #hasSeen;
  readonly #setDiscordId;
  readonly #prune;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    // WAL keeps the single writer from blocking on fsync for every post.
    this.#db.exec('PRAGMA journal_mode = WAL;');
    this.#db.exec(SCHEMA);

    this.#markSeen = this.#db.prepare(
      'INSERT OR IGNORE INTO seen (tg_chat_id, tg_message_id, created_at) VALUES (?, ?, ?)',
    );
    this.#hasSeen = this.#db.prepare(
      'SELECT 1 AS hit FROM seen WHERE tg_chat_id = ? AND tg_message_id = ?',
    );
    this.#setDiscordId = this.#db.prepare(
      'UPDATE seen SET discord_message_id = ? WHERE tg_chat_id = ? AND tg_message_id = ?',
    );
    this.#prune = this.#db.prepare('DELETE FROM seen WHERE created_at < ?');
  }

  /**
   * Atomically claims a message. Returns true if this process is the first to see
   * it, false if it was already handled. Doing the check and the insert in one
   * statement avoids a check-then-act race between concurrent album flushes.
   */
  claim(chatId: number, messageId: number): boolean {
    const now = Math.floor(Date.now() / 1000);
    const result = this.#markSeen.run(chatId, messageId, now);
    // node:sqlite may report `changes` as a bigint depending on the value.
    return Number(result.changes) > 0;
  }

  has(chatId: number, messageId: number): boolean {
    return this.#hasSeen.get(chatId, messageId) !== undefined;
  }

  /** Releases a claim so a transient failure can be retried on the next delivery. */
  release(chatId: number, messageId: number): void {
    this.#db.prepare('DELETE FROM seen WHERE tg_chat_id = ? AND tg_message_id = ?').run(chatId, messageId);
  }

  recordDiscordMessage(chatId: number, messageId: number, discordMessageId: string): void {
    this.#setDiscordId.run(discordMessageId, chatId, messageId);
  }

  /** Drops rows older than the retention window so the file cannot grow forever. */
  pruneOld(): number {
    const cutoff = Math.floor(Date.now() / 1000) - RETENTION_SECONDS;
    return Number(this.#prune.run(cutoff).changes);
  }

  close(): void {
    this.#db.close();
  }
}
