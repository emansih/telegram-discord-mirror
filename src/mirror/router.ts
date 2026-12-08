import type { MirrorDb } from '../db.js';
import type { Destination } from '../discord/client.js';
import { render } from '../discord/publisher.js';
import { logger } from '../logger.js';
import type {
  DownloadedMedia,
  MediaFetcher,
  MirrorMessage,
  Route,
  SkippedMedia,
  SourceKind,
} from '../types.js';
import type { ChannelQueues } from './queue.js';

export interface RouterOptions {
  db: MirrorDb;
  queues: ChannelQueues;
  routes: Route[];
  destinations: Map<string, Destination>;
  /** One fetcher per source — each knows how to resolve its own media locators. */
  fetchers: Record<SourceKind, MediaFetcher>;
  maxUploadBytes: number;
  downloadTimeoutMs: number;
}

/** The `#targets` key. Two sources could in principle share a source id string. */
function targetKey(source: SourceKind, sourceId: string): string {
  return `${source}:${sourceId}`;
}

/**
 * Routes a normalized post to its Discord channel and runs the delivery pipeline:
 * download media, render, send, record, clean up.
 */
export class Router {
  readonly #opts: RouterOptions;
  /** `source:sourceId` -> Discord channel id. */
  readonly #targets = new Map<string, string>();

  constructor(opts: RouterOptions) {
    this.#opts = opts;
    for (const route of opts.routes) {
      const sourceId =
        route.source === 'telegram' ? String(route.telegramChatId) : route.actor;
      this.#targets.set(targetKey(route.source, sourceId), route.discordChannelId);
    }
  }

  /**
   * Queues a post for delivery. Returns immediately — the work runs on the target
   * channel's serial queue so Discord ordering matches source ordering.
   */
  dispatch(message: MirrorMessage): void {
    const channelId = this.#targets.get(targetKey(message.source, message.sourceId));
    if (!channelId) return;

    const destination = this.#opts.destinations.get(channelId);
    if (!destination) {
      logger.warn(
        { channelId, source: message.source, sourceId: message.sourceId },
        'no usable Discord destination; dropping',
      );
      return;
    }

    const label = `${message.sourceTitle}#${message.postId}`;
    this.#opts.queues.enqueue(channelId, label, () => this.#deliver(message, destination));
  }

  async #deliver(message: MirrorMessage, destination: Destination): Promise<void> {
    const fetcher = this.#opts.fetchers[message.source];
    const downloaded: DownloadedMedia[] = [];
    const skipped: SkippedMedia[] = [];

    for (const item of message.media) {
      const result = await fetcher.download(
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
          ...(payload.content ? { content: payload.content } : {}),
          embeds: payload.embeds,
          files: payload.files,
          allowedMentions: payload.allowedMentions,
        });
        firstSentId ??= sent.id;
      }

      if (firstSentId) {
        this.#opts.db.recordDiscordMessage(
          message.source,
          message.sourceId,
          message.postId,
          firstSentId,
        );
      }

      logger.info(
        {
          source: message.source,
          channel: message.sourceTitle,
          postId: message.postId,
          parts: outgoing.length,
          attached: downloaded.length,
          skipped: skipped.length,
        },
        'mirrored message',
      );
    } finally {
      // Reclaim disk whether or not the send succeeded. Delegated to the source's
      // fetcher so TDLib's own file bookkeeping stays consistent.
      for (const item of downloaded) {
        await fetcher.cleanup(item);
      }
    }
  }
}
