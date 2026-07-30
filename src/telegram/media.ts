import type { Client } from 'tdl';
import { logger } from '../logger.js';
import { megabytes } from '../media.js';
import type {
  DownloadedMedia,
  MediaFetcher,
  MediaResult,
  MirrorMedia,
} from '../types.js';

/**
 * Downloading Telegram media to a local path Discord can upload from.
 *
 * TDLib manages its own files directory, so downloads are read straight from
 * there and handed to discord.js as a path — no intermediate staging copy.
 */

/**
 * Reads the TDLib file id off a locator.
 *
 * A non-tdlib locator here means a Bluesky message was routed to the Telegram
 * fetcher, which is a wiring bug rather than bad input — hence a throw.
 */
function tdlibFileId(item: MirrorMedia): number {
  if (item.locator.via !== 'tdlib') {
    throw new Error(`Telegram fetcher received a '${item.locator.via}' locator`);
  }
  return item.locator.fileId;
}

/**
 * Downloads one file, bounded by `timeoutMs`.
 *
 * `synchronous: true` makes TDLib resolve the request only once the download has
 * finished, which turns an `updateFile` progress state machine into a plain
 * await. The timeout guards against a stalled transfer wedging a channel's queue
 * forever — on expiry the download is cancelled and the caller falls back to
 * posting a link.
 */
export async function downloadMedia(
  client: Client,
  item: MirrorMedia,
  maxUploadBytes: number,
  timeoutMs: number,
): Promise<MediaResult> {
  const fileId = tdlibFileId(item);

  if (item.size > maxUploadBytes) {
    return {
      ok: false,
      file: {
        ...item,
        reason: `${item.fileName} — ${megabytes(item.size)}, over the ${megabytes(maxUploadBytes)} upload limit`,
      },
    };
  }

  let timer: NodeJS.Timeout | undefined;
  try {
    const download = client.invoke({
      _: 'downloadFile',
      file_id: fileId,
      priority: 1,
      offset: 0,
      limit: 0,
      synchronous: true,
    });

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('download timed out')), timeoutMs);
    });

    const file = await Promise.race([download, timeout]);

    if (!file.local.is_downloading_completed || !file.local.path) {
      return {
        ok: false,
        file: { ...item, reason: `${item.fileName} — download did not complete` },
      };
    }

    // TDLib only learns the true size once the transfer starts, so a file that
    // reported 0 bytes up front is re-checked here.
    if (file.size > maxUploadBytes) {
      await deleteLocalCopy(client, fileId);
      return {
        ok: false,
        file: {
          ...item,
          reason: `${item.fileName} — ${megabytes(file.size)}, over the ${megabytes(maxUploadBytes)} upload limit`,
        },
      };
    }

    return { ok: true, file: { ...item, size: file.size, path: file.local.path } };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    logger.warn({ fileId, fileName: item.fileName, err: reason }, 'media download failed');
    // Stop a timed-out transfer from continuing to consume bandwidth.
    await cancelDownload(client, fileId);
    return { ok: false, file: { ...item, reason: `${item.fileName} — could not be downloaded` } };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function cancelDownload(client: Client, fileId: number): Promise<void> {
  try {
    await client.invoke({ _: 'cancelDownloadFile', file_id: fileId, only_if_pending: false });
  } catch {
    // Nothing actionable — the download may already have settled.
  }
}

/**
 * Frees the local copy through TDLib rather than unlinking the path directly, so
 * TDLib's own bookkeeping stays consistent. Called once the Discord upload has
 * resolved.
 */
export async function deleteLocalCopy(client: Client, fileId: number): Promise<void> {
  try {
    await client.invoke({ _: 'deleteFile', file_id: fileId });
  } catch (err) {
    logger.debug({ fileId, err }, 'could not delete local file copy');
  }
}

/** Adapts the functions above to the source-agnostic interface the router uses. */
export class TelegramMediaFetcher implements MediaFetcher {
  readonly #client: Client;

  constructor(client: Client) {
    this.#client = client;
  }

  download(item: MirrorMedia, maxUploadBytes: number, timeoutMs: number): Promise<MediaResult> {
    return downloadMedia(this.#client, item, maxUploadBytes, timeoutMs);
  }

  cleanup(item: DownloadedMedia): Promise<void> {
    return deleteLocalCopy(this.#client, tdlibFileId(item));
  }
}
