import type { Client as TdlClient } from 'tdl';
import type { MirrorDb } from '../db.js';
import type { Destination } from '../discord/client.js';
import { render } from '../discord/publisher.js';
import { logger } from '../logger.js';
import { deleteLocalCopy, downloadMedia, type DownloadedMedia, type SkippedMedia } from '../telegram/media.js';
import type { MirrorMessage, Route } from '../types.js';
import type { ChannelQueues } from './queue.js';

export interface RouterOptions {
  tdl: TdlClient;
  db: MirrorDb;
  queues: ChannelQueues;
  routes: Route[];
  destinations: Map<string, Destination>;
  maxUploadBytes: number;
  downloadTimeoutMs: number;
}

/**
 * Routes a normalized Telegram post to its Discord channel and runs the delivery
 * pipeline: download media, render, send, record, clean up.
 */
export class Router {
  readonly #opts: RouterOptions;
  /** Telegram chat id -> Discord channel id. */
  readonly #targets = new Map<number, string>();

  constructor(opts: RouterOptions) {
    this.#opts = opts;
    for (const route of opts.routes) {
      this.#targets.set(route.telegramChatId, route.discordChannelId);
    }
  }

  /**
   * Queues a post for delivery. Returns immediately — the work runs on the target
   * channel's serial queue so Discord ordering matches Telegram ordering.
   */
  dispatch(message: MirrorMessage): void {
    const channelId = this.#targets.get(message.tgChatId);
    if (!channelId) return;

    const destination = this.#opts.destinations.get(channelId);
    if (!destination) {
      logger.warn({ channelId, chatId: message.tgChatId }, 'no usable Discord destination; dropping');
      return;
    }

    const label = `${message.sourceTitle}#${message.tgMessageId}`;
    this.#opts.queues.enqueue(channelId, label, () => this.#deliver(message, destination));
  }

  async #deliver(message: MirrorMessage, destination: Destination): Promise<void> {
    const downloaded: DownloadedMedia[] = [];
    const skipped: SkippedMedia[] = [];

    for (const item of message.media) {
      const result = await downloadMedia(
        this.#opts.tdl,
        item,
        this.#opts.maxUploadBytes,
        this.#opts.downloadTimeoutMs,
      );
      if (result.ok) downloaded.push(result.file);
      else skipped.push(result.file);
    }

    try {
      const outgoing = render({
        message,
        downloaded,
        skipped,
        maxUploadBytes: this.#opts.maxUploadBytes,
      });

      let firstSentId: string | undefined;
      for (const payload of outgoing) {
        const sent = await destination.channel.send({
          embeds: payload.embeds,
          files: payload.files,
        });
        firstSentId ??= sent.id;
      }

      if (firstSentId) {
        this.#opts.db.recordDiscordMessage(message.tgChatId, message.tgMessageId, firstSentId);
      }

      logger.info(
        {
          channel: message.sourceTitle,
          tgMessageId: message.tgMessageId,
          parts: outgoing.length,
          attached: downloaded.length,
          skipped: skipped.length,
        },
        'mirrored message',
      );
    } finally {
      // Reclaim disk whether or not the send succeeded. Done through TDLib so its
      // own file bookkeeping stays consistent.
      for (const item of downloaded) {
        await deleteLocalCopy(this.#opts.tdl, item.fileId);
      }
    }
  }
}
