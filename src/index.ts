import type { Client as DiscordClient } from 'discord.js';
import type { Client as TdlClient } from 'tdl';
import { BlueskySource, createBlueskyAgent } from './bluesky/client.js';
import { BlueskyMediaFetcher } from './bluesky/media.js';
import { blueskyRoutes, loadConfig, telegramRoutes } from './config.js';
import { MirrorDb } from './db.js';
import {
  createDiscordClient,
  PERMISSION_HELP,
  resolveDestinations,
  type UnusableDestination,
} from './discord/client.js';
import { SetupError } from './errors.js';
import { logger } from './logger.js';
import { AlbumCollector } from './mirror/albums.js';
import { ChannelQueues } from './mirror/queue.js';
import { Router } from './mirror/router.js';
import { createTdlClient, ensureAuthorized, TelegramSource } from './telegram/client.js';
import { TelegramMediaFetcher } from './telegram/media.js';
import type {
  MediaFetcher,
  MirrorMessage,
  MirrorSource,
  Route,
  SourceKind,
} from './types.js';

/**
 * How long to wait for a graceful shutdown before giving up.
 *
 * The timer is unref'd, so a clean shutdown exits well before it fires; it only
 * exists so a stuck handle cannot leave the container hanging forever.
 */
const SHUTDOWN_TIMEOUT_MS = 15_000;

/**
 * Stands in for a source that is not configured this run.
 *
 * Reaching one means a message was routed to a source whose client was never
 * created, which is a wiring bug rather than bad input — so it throws instead of
 * silently dropping the post.
 */
function unavailableFetcher(kind: SourceKind): MediaFetcher {
  const fail = () => {
    throw new Error(`no ${kind} client was created, but a ${kind} message needed media`);
  };
  return { download: fail, cleanup: fail };
}

async function main(): Promise<void> {
  const config = loadConfig();

  const db = new MirrorDb(config.dbPath);
  const pruned = db.pruneOld();
  if (pruned > 0) logger.debug({ pruned }, 'pruned old dedup rows');

  let discord: DiscordClient<true> | undefined;
  let tdl: TdlClient | undefined;

  try {
    // Discord first: a bad token or an unreachable channel should surface before a
    // Telegram session is opened or a profile is polled.
    discord = await createDiscordClient(config.discordToken);
    const { destinations, unusable } = await resolveDestinations(discord, config.routes);

    // Drop routes whose Discord channel is unusable rather than refusing to start.
    // They are excluded from the watch set entirely, so their sources are never
    // primed and no per-message "dropped" warning is emitted.
    const routes = config.routes.filter((r) => destinations.has(r.discordChannelId));
    if (unusable.length > 0) warnSkippedRoutes(unusable, routes.length);

    const tgRoutes = telegramRoutes(routes);
    const bskyRoutes = blueskyRoutes(routes);

    const sources: MirrorSource[] = [];
    const fetchers: Record<SourceKind, MediaFetcher> = {
      telegram: unavailableFetcher('telegram'),
      bluesky: unavailableFetcher('bluesky'),
    };

    if (tgRoutes.length > 0) {
      if (!config.telegram) throw new SetupError('Telegram routes are configured but credentials are missing.');
      tdl = createTdlClient({
        apiId: config.telegram.apiId,
        apiHash: config.telegram.apiHash,
        databaseDirectory: config.telegram.databaseDir,
        filesDirectory: config.telegram.filesDir,
      });
      await ensureAuthorized(tdl);
      logger.info('Telegram session authorized');

      sources.push(new TelegramSource(tdl, tgRoutes));
      fetchers.telegram = new TelegramMediaFetcher(tdl);
    }

    let bluesky: BlueskySource | undefined;
    if (bskyRoutes.length > 0) {
      const staging = new BlueskyMediaFetcher(config.bluesky.stagingDir);
      await staging.prepare();
      fetchers.bluesky = staging;

      bluesky = new BlueskySource({
        agent: createBlueskyAgent(config.bluesky.service),
        routes: bskyRoutes,
        state: db,
        pollIntervalMs: config.bluesky.pollIntervalMs,
      });
      sources.push(bluesky);
    }

    // Priming proves each source is usable and, for Bluesky, resolves handles to
    // DIDs. It must happen before the router is built, because the DID is the
    // routing key — handles are mutable, DIDs are not.
    for (const source of sources) await source.prime();

    const effectiveRoutes: Route[] = [...tgRoutes, ...(bluesky?.resolvedRoutes() ?? [])];

    const queues = new ChannelQueues();
    const router = new Router({
      db,
      queues,
      routes: effectiveRoutes,
      destinations,
      fetchers,
      maxUploadBytes: config.maxUploadBytes,
      downloadTimeoutMs: config.downloadTimeoutMs,
    });

    const albums = new AlbumCollector(config.albumWindowMs, (message) => router.dispatch(message));

    // One intake path for every source. Claim per post, before album buffering:
    // dedup is about "have I already handled this post", which is exactly per-part.
    // A TDLib reconnect that redelivers an album then cannot re-post it, and an
    // overlapping Bluesky poll cannot re-post a post it already dispatched.
    const intake = (message: MirrorMessage) => {
      if (!db.claim(message.source, message.sourceId, message.postId)) {
        logger.debug(
          { source: message.source, sourceId: message.sourceId, postId: message.postId },
          'already handled; skipping',
        );
        return;
      }
      albums.add(message);
    };
    for (const source of sources) source.onMessage(intake);

    for (const source of sources) source.start();
    logger.info(
      {
        telegram: tgRoutes.length,
        bluesky: bluesky?.resolvedRoutes().length ?? 0,
        skipped: config.routes.length - routes.length,
        maxUploadMB: (config.maxUploadBytes / 1048576).toFixed(0),
      },
      'mirroring live messages',
    );

    installShutdownHandlers(async () => {
      // Post anything still waiting for the rest of its album, then let the queues
      // finish before tearing down the clients they depend on.
      albums.flushAll();
      await queues.drain();
      for (const source of sources) await source.close();
      await discord?.destroy();
      db.close();
    });
  } catch (err) {
    // Release what was already created so the event loop can drain and the process
    // can exit on its own — see the note on process.exit below.
    await tdl?.close().catch(() => {});
    await discord?.destroy().catch(() => {});
    db.close();
    throw err;
  }
}

/**
 * Announces routes that were dropped at startup.
 *
 * The process no longer refuses to start over one bad channel, so this is the only
 * signal that part of the mirror is silently missing. It is deliberately a banner
 * on stderr as well as a structured log line: a single `warn` among healthy startup
 * output is far too easy to scroll past.
 */
function warnSkippedRoutes(unusable: UnusableDestination[], activeCount: number): void {
  const skipped = unusable.flatMap((u) => u.labels);
  const rule = '='.repeat(72);

  const lines = [
    '',
    rule,
    `  WARNING: ${skipped.length} route(s) SKIPPED — these channels will NOT be mirrored`,
    rule,
  ];
  for (const item of unusable) {
    lines.push(`  #${item.channelId}`);
    lines.push(`    routes : ${item.labels.join(', ')}`);
    lines.push(`    reason : ${item.reason}`);
  }
  lines.push('', ...PERMISSION_HELP.split('\n').map((l) => `  ${l}`));
  lines.push('', `  Continuing with ${activeCount} working route(s).`, rule, '');
  console.warn(lines.join('\n'));

  logger.warn(
    { skippedRoutes: skipped, activeRoutes: activeCount, details: unusable },
    'some routes are not being mirrored',
  );
}

function installShutdownHandlers(cleanup: () => Promise<void>): void {
  let shuttingDown = false;

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');

    // Unref'd: it will not keep the process alive, and only fires if cleanup wedges.
    const watchdog = setTimeout(() => {
      console.error('Shutdown timed out; forcing exit.');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    watchdog.unref();

    try {
      await cleanup();
      logger.info('shutdown complete');
      process.exitCode = 0;
    } catch (err) {
      logger.error({ err }, 'error during shutdown');
      process.exitCode = 1;
    } finally {
      clearTimeout(watchdog);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  // console.error rather than the logger: this is the last thing the process does,
  // and it must not depend on a log stream still being open.
  if (err instanceof SetupError) {
    // A user-fixable problem: print the fix, not a stack trace into config.js.
    console.error(`\n${err.message}\n`);
  } else {
    console.error('\nFatal error during startup:');
    console.error(err instanceof Error ? (err.stack ?? err.message) : err);
    console.error('');
  }

  // Deliberately NOT process.exit(): discord.js can still hold a closing libuv
  // async handle, and forcing exit at that moment trips an assertion inside libuv
  // that crashes the process while it is reporting the real error. Setting the
  // code and letting the loop drain exits cleanly with the right status.
  process.exitCode = 1;
});
