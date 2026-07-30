import { createWriteStream } from 'node:fs';
import { mkdir, readdir, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { logger } from '../logger.js';
import { megabytes } from '../media.js';
import type {
  DownloadedMedia,
  MediaFetcher,
  MediaResult,
  MirrorMedia,
} from '../types.js';

/**
 * Fetching Bluesky media to a local path Discord can upload from.
 *
 * Unlike TDLib — which owns a files directory and hands back paths — Bluesky media
 * is a plain HTTPS CDN URL, so bytes are streamed into a staging directory and
 * unlinked as soon as the Discord upload resolves.
 *
 * The CDN could be embedded directly as an embed image URL instead of being
 * re-uploaded, which would be less code. It is downloaded on purpose: a mirror
 * whose images vanish when the upstream post is deleted is not a mirror, and only
 * one image per embed can be referenced by URL anyway.
 */

/** Counter for unique staging names; the same file may be retried by the queue. */
let sequence = 0;

export class BlueskyMediaFetcher implements MediaFetcher {
  readonly #dir: string;

  constructor(stagingDir: string) {
    this.#dir = resolve(stagingDir);
  }

  /**
   * Creates the staging directory and clears anything left by a previous run.
   *
   * Files are normally unlinked right after upload, so leftovers mean the process
   * died mid-delivery. Nothing else writes here, which makes the sweep safe.
   */
  async prepare(): Promise<void> {
    await mkdir(this.#dir, { recursive: true });
    let orphans: string[];
    try {
      orphans = await readdir(this.#dir);
    } catch {
      return;
    }
    let removed = 0;
    for (const name of orphans) {
      try {
        await unlink(join(this.#dir, name));
        removed++;
      } catch {
        // A directory, or a file held open elsewhere. Not worth failing startup.
      }
    }
    if (removed > 0) logger.debug({ removed, dir: this.#dir }, 'cleared staged media orphans');
  }

  async download(
    item: MirrorMedia,
    maxUploadBytes: number,
    timeoutMs: number,
  ): Promise<MediaResult> {
    if (item.locator.via !== 'url') {
      throw new Error(`Bluesky fetcher received a '${item.locator.via}' locator`);
    }
    const url = item.locator.url;

    // Unlike TDLib, the CDN never tells us a size up front, so `item.size` is 0 and
    // the real check happens against Content-Length / the streamed byte count.
    if (item.size > 0 && item.size > maxUploadBytes) {
      return { ok: false, file: { ...item, reason: overLimit(item.fileName, item.size, maxUploadBytes) } };
    }

    const path = join(this.#dir, `${Date.now().toString(36)}_${sequence++}_${item.fileName}`);

    try {
      // AbortSignal rather than a raced promise: this actually closes the socket, so
      // a stalled transfer stops consuming bandwidth instead of running on unwatched.
      const response = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: 'image/*,*/*' },
      });

      if (!response.ok) {
        return {
          ok: false,
          file: { ...item, reason: `${item.fileName} — upstream returned ${response.status}` },
        };
      }
      if (!response.body) {
        return { ok: false, file: { ...item, reason: `${item.fileName} — empty response` } };
      }

      const declared = Number(response.headers.get('content-length') ?? Number.NaN);
      if (Number.isFinite(declared) && declared > maxUploadBytes) {
        // Never opened the file, so there is nothing to clean up.
        return {
          ok: false,
          file: { ...item, reason: overLimit(item.fileName, declared, maxUploadBytes) },
        };
      }

      const written = await this.#stream(response.body, path, maxUploadBytes);
      if (written === undefined) {
        await this.#remove(path);
        return {
          ok: false,
          file: { ...item, reason: `${item.fileName} — over the ${megabytes(maxUploadBytes)} upload limit` },
        };
      }

      return { ok: true, file: { ...item, size: written, path } };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      logger.warn({ url, fileName: item.fileName, err: reason }, 'media download failed');
      await this.#remove(path);
      return { ok: false, file: { ...item, reason: `${item.fileName} — could not be downloaded` } };
    }
  }

  /**
   * Streams to disk, aborting past the cap.
   *
   * Returns the byte count, or undefined if the cap was exceeded. A Content-Length
   * check alone is not enough — the header is advisory and may be absent, and this
   * is the same "re-check the real size" step the TDLib path does after transfer.
   */
  async #stream(
    body: ReadableStream<Uint8Array>,
    path: string,
    maxUploadBytes: number,
  ): Promise<number | undefined> {
    let total = 0;
    let exceeded = false;

    const counted = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxUploadBytes) {
          exceeded = true;
          controller.error(new Error('over upload limit'));
          return;
        }
        controller.enqueue(chunk);
      },
    });

    try {
      await pipeline(Readable.fromWeb(body.pipeThrough(counted)), createWriteStream(path));
    } catch (err) {
      if (exceeded) return undefined;
      throw err;
    }
    return total;
  }

  async cleanup(item: DownloadedMedia): Promise<void> {
    await this.#remove(item.path);
  }

  async #remove(path: string): Promise<void> {
    try {
      await unlink(path);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      // Nothing to reclaim if the file was never created.
      if (code !== 'ENOENT') logger.debug({ path, err }, 'could not delete staged media');
    }
  }
}

function overLimit(fileName: string, size: number, max: number): string {
  return `${fileName} — ${megabytes(size)}, over the ${megabytes(max)} upload limit`;
}
