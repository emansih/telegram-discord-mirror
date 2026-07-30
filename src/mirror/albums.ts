import type { MirrorMessage } from '../types.js';

/**
 * Reassembles posts that a source delivers as several separate events.
 *
 * Telegram delivers an album as independent `updateNewMessage` events sharing a
 * `media_album_id`; they are buffered briefly so the whole group becomes one
 * Discord message instead of a burst of separate posts. Bluesky needs none of
 * this — a Bluesky post carries all of its images in one record, so it arrives
 * with no `albumId` and passes straight through.
 */

/** Discord accepts at most 10 attachments per message, the same cap Telegram uses. */
const MAX_ALBUM_SIZE = 10;

/** Merges the parts of an album into a single post. */
export function mergeAlbum(parts: MirrorMessage[]): MirrorMessage {
  // Telegram delivers parts out of order often enough to matter.
  const ordered = [...parts].sort((a, b) => a.ordinal - b.ordinal);
  const first = ordered[0]!;

  // Only one part of an album carries the caption.
  const captioned = ordered.find((m) => m.text.trim().length > 0);
  const unsupported = ordered.find((m) => m.unsupported)?.unsupported;

  return {
    ...first,
    text: captioned?.text ?? '',
    media: ordered.flatMap((m) => m.media),
    ...(unsupported ? { unsupported } : {}),
  };
}

interface Pending {
  parts: MirrorMessage[];
  timer: NodeJS.Timeout;
}

export class AlbumCollector {
  readonly #windowMs: number;
  readonly #onReady: (message: MirrorMessage) => void;
  readonly #pending = new Map<string, Pending>();

  constructor(windowMs: number, onReady: (message: MirrorMessage) => void) {
    this.#windowMs = windowMs;
    this.#onReady = onReady;
  }

  /**
   * Accepts a post. Standalone messages pass straight through; album parts are
   * held until the group goes quiet for `windowMs` or reaches the 10-item cap.
   */
  add(message: MirrorMessage): void {
    if (!message.albumId) {
      this.#onReady(message);
      return;
    }

    const key = `${message.source}:${message.sourceId}:${message.albumId}`;
    const existing = this.#pending.get(key);

    if (!existing) {
      this.#pending.set(key, {
        parts: [message],
        timer: setTimeout(() => this.#flush(key), this.#windowMs),
      });
      return;
    }

    existing.parts.push(message);

    // A full album cannot grow further, so post it without waiting out the window.
    if (existing.parts.length >= MAX_ALBUM_SIZE) {
      this.#flush(key);
      return;
    }

    // Restart the window: the group is still arriving.
    clearTimeout(existing.timer);
    existing.timer = setTimeout(() => this.#flush(key), this.#windowMs);
  }

  #flush(key: string): void {
    const pending = this.#pending.get(key);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.#pending.delete(key);
    this.#onReady(mergeAlbum(pending.parts));
  }

  /** Emits every buffered album immediately. Called during shutdown. */
  flushAll(): void {
    for (const key of [...this.#pending.keys()]) this.#flush(key);
  }

  get pendingCount(): number {
    return this.#pending.size;
  }
}
