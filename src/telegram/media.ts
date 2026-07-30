import type { Client } from 'tdl';
import { logger } from '../logger.js';
import type { MirrorMedia } from '../types.js';

/**
 * Downloading Telegram media to a local path Discord can upload from.
 *
 * TDLib manages its own files directory, so downloads are read straight from
 * there and handed to discord.js as a path — no intermediate staging copy.
 */

export interface DownloadedMedia extends MirrorMedia {
  /** Absolute path to the downloaded file. */
  path: string;
}

export interface SkippedMedia extends MirrorMedia {
  /** Why the file was not uploaded, phrased for display in the embed. */
  reason: string;
}

export type MediaResult =
  | { ok: true; file: DownloadedMedia }
  | { ok: false; file: SkippedMedia };

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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
      file_id: item.fileId,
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
      await deleteLocalCopy(client, item.fileId);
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
    logger.warn({ fileId: item.fileId, fileName: item.fileName, err: reason }, 'media download failed');
    // Stop a timed-out transfer from continuing to consume bandwidth.
    await cancelDownload(client, item.fileId);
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
