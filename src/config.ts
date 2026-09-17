import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import 'dotenv/config';
import { z } from 'zod';
import { SetupError } from './errors.js';
import type { BlueskyRoute, Route, TelegramRoute } from './types.js';

/** Discord snowflakes are 17-20 digit numeric strings. */
const snowflake = z
  .string()
  .regex(/^\d{17,20}$/, 'must be a Discord channel id (17-20 digits, enable Developer Mode to copy it)');

const telegramRouteSchema = z.object({
  source: z.literal('telegram'),
  label: z.string().min(1),
  // Channel chat ids are large negatives, e.g. -1001234567890.
  telegramChatId: z.number().int(),
  discordChannelId: snowflake,
  /**
   * Mirror the account's own messages in this chat too. Defaults off so existing
   * channel routes are unchanged; mainly useful on a DM route, where without it
   * only the other side's half of the conversation reaches Discord.
   */
  includeOutgoing: z.boolean().default(false),
});

/**
 * Accepts what the user will actually paste.
 *
 * A profile URL is the thing at hand when you are looking at an account, so
 * `https://bsky.app/profile/ingress.com` is trimmed down to the handle rather than
 * rejected. Both handles and DIDs are valid actors.
 */
const actor = z
  .string()
  .min(1)
  .transform((raw) => raw.trim().replace(/^@/, '').replace(/^https?:\/\/bsky\.app\/profile\//i, ''))
  .refine((v) => v.length > 0 && !v.includes('/'), {
    message: 'must be a handle like "ingress.com", a DID, or a bsky.app profile URL',
  });

const blueskyRouteSchema = z.object({
  source: z.literal('bluesky'),
  label: z.string().min(1),
  actor,
  discordChannelId: snowflake,
  /**
   * `posts_and_author_threads` covers original posts plus the account's own
   * threads, and excludes replies to other people. See app.bsky.feed.getAuthorFeed.
   */
  filter: z
    .enum(['posts_and_author_threads', 'posts_no_replies', 'posts_with_replies'])
    .default('posts_and_author_threads'),
  includeReposts: z.boolean().default(false),
  /**
   * Posts to mirror the first time this profile is seen. Bounded well below the
   * API page limit — this is a "so you can tell it works" seed, not a backfill.
   */
  seedCount: z.number().int().min(0).max(25).default(3),
});

/**
 * Routes written before Bluesky existed have no `source` field. Defaulting it to
 * 'telegram' keeps every existing config.json working untouched.
 */
const routeSchema = z.preprocess(
  (raw) =>
    raw !== null && typeof raw === 'object' && !('source' in raw)
      ? { ...raw, source: 'telegram' }
      : raw,
  z.discriminatedUnion('source', [telegramRouteSchema, blueskyRouteSchema]),
);

const fileSchema = z.object({
  /**
   * Discord's per-message attachment ceiling. 10 MiB on the free tier; raise to
   * 52428800 at Boost level 2 or 104857600 at level 3.
   */
  maxUploadBytes: z.number().int().positive().default(10 * 1024 * 1024),
  /** How long to wait for the remaining parts of a media group before posting. */
  albumWindowMs: z.number().int().min(200).max(15_000).default(1500),
  routes: z.array(routeSchema).min(1, 'at least one route is required'),
});

/** Reports a missing variable as missing rather than as a coercion failure. */
const required = (hint: string) =>
  z.string({ error: `is not set — ${hint}` }).min(1, `is empty — ${hint}`);

const envSchema = z.object({
  /**
   * Telegram credentials are optional here and checked in `loadConfig` only when a
   * Telegram route exists, so a Bluesky-only deployment does not have to invent
   * them. `loadTelegramEnv` still demands them.
   */
  TG_API_ID: z
    .string()
    .regex(/^\d+$/, 'must be the numeric api_id from https://my.telegram.org')
    .transform(Number)
    .optional(),
  TG_API_HASH: z.string().min(1).optional(),
  DISCORD_TOKEN: required('create a bot at https://discord.com/developers/applications'),
  TD_DATABASE_DIR: z.string().min(1).default('./td-data'),
  DB_PATH: z.string().min(1).default('./data/mirror.db'),
  /** Abandon a media download that stalls this long, and post a link instead. */
  DOWNLOAD_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  /** The public AppView. Reads are unauthenticated, so no credentials accompany it. */
  BSKY_SERVICE: z.string().url().default('https://public.api.bsky.app'),
  /**
   * Floor of 15s to stay a good citizen; the documented limits are generous, and
   * the profiles being mirrored post far less often than this.
   */
  BSKY_POLL_INTERVAL_MS: z.coerce.number().int().min(15_000).default(60_000),
  /** Where Bluesky media is staged between download and upload. */
  MEDIA_TMP_DIR: z.string().min(1).default('./tmp'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

export interface Config {
  discordToken: string;
  /** Absent when no Telegram route is configured. */
  telegram?: {
    apiId: number;
    apiHash: string;
    databaseDir: string;
    /** Where TDLib stores downloaded media. Kept under the session dir so one volume covers both. */
    filesDir: string;
  };
  bluesky: {
    service: string;
    pollIntervalMs: number;
    stagingDir: string;
  };
  dbPath: string;
  downloadTimeoutMs: number;
  maxUploadBytes: number;
  albumWindowMs: number;
  routes: Route[];
}

function formatIssues(prefix: string, error: z.ZodError): string {
  const lines = error.issues.map((i) => {
    const path = i.path.length ? i.path.join('.') : '(root)';
    return `  - ${path}: ${i.message}`;
  });
  return `${prefix}\n${lines.join('\n')}`;
}

/** The identity a route watches, used for the duplicate check. */
function sourceKeyOf(route: Route): string {
  return route.source === 'telegram'
    ? `telegram:${route.telegramChatId}`
    : `bluesky:${route.actor.toLowerCase()}`;
}

/**
 * Loads and validates configuration, throwing a readable error rather than
 * letting a missing value surface as a confusing runtime failure later.
 */
export function loadConfig(): Config {
  const env = envSchema.safeParse(process.env);
  if (!env.success) {
    throw new SetupError(
      formatIssues('Invalid environment. Copy .env.example to .env and fill it in:', env.error),
    );
  }

  const configPath = resolve(process.env.CONFIG_PATH ?? './config.json');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new SetupError(
      `Could not read routing config at ${configPath}. Copy config.example.json to config.json and edit it.\n  ${reason}`,
    );
  }

  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new SetupError(formatIssues(`Invalid config at ${configPath}:`, parsed.error));
  }
  const routes: Route[] = parsed.data.routes;

  // A duplicated source would post the same message twice; a duplicated target is
  // legitimate (several sources fanning into one Discord channel).
  const seen = new Set<string>();
  for (const route of routes) {
    const key = sourceKeyOf(route);
    if (seen.has(key)) {
      const which = route.source === 'telegram' ? route.telegramChatId : route.actor;
      throw new SetupError(
        `Duplicate ${route.source} source ${which} in ${configPath}. Each source may appear only once.`,
      );
    }
    seen.add(key);
  }

  const needsTelegram = routes.some((r) => r.source === 'telegram');
  const { TG_API_ID: apiId, TG_API_HASH: apiHash } = env.data;
  if (needsTelegram && (apiId === undefined || !apiHash)) {
    const missing = [
      apiId === undefined ? 'TG_API_ID' : undefined,
      !apiHash ? 'TG_API_HASH' : undefined,
    ].filter(Boolean);
    throw new SetupError(
      `${missing.join(' and ')} must be set because ${configPath} contains at least one Telegram route.\n` +
        `  Get both from https://my.telegram.org, or remove the Telegram routes to run Bluesky-only.`,
    );
  }

  return {
    discordToken: env.data.DISCORD_TOKEN,
    ...(needsTelegram && apiId !== undefined && apiHash
      ? {
          telegram: {
            apiId,
            apiHash,
            databaseDir: resolve(env.data.TD_DATABASE_DIR),
            filesDir: resolve(env.data.TD_DATABASE_DIR, 'files'),
          },
        }
      : {}),
    bluesky: {
      service: env.data.BSKY_SERVICE,
      pollIntervalMs: env.data.BSKY_POLL_INTERVAL_MS,
      stagingDir: resolve(env.data.MEDIA_TMP_DIR),
    },
    dbPath: resolve(env.data.DB_PATH),
    downloadTimeoutMs: env.data.DOWNLOAD_TIMEOUT_MS,
    maxUploadBytes: parsed.data.maxUploadBytes,
    albumWindowMs: parsed.data.albumWindowMs,
    routes,
  };
}

/** Narrowing helpers, so callers do not repeat the discriminant check. */
export const telegramRoutes = (routes: Route[]): TelegramRoute[] =>
  routes.filter((r): r is TelegramRoute => r.source === 'telegram');

export const blueskyRoutes = (routes: Route[]): BlueskyRoute[] =>
  routes.filter((r): r is BlueskyRoute => r.source === 'bluesky');

/** Subset needed by the login/list-chats helper scripts, which have no config.json. */
export function loadTelegramEnv(): {
  apiId: number;
  apiHash: string;
  tdDatabaseDir: string;
  tdFilesDir: string;
} {
  const env = envSchema
    .pick({ TG_API_ID: true, TG_API_HASH: true, TD_DATABASE_DIR: true })
    .safeParse(process.env);
  if (!env.success) {
    throw new SetupError(
      formatIssues('Invalid environment. Copy .env.example to .env and fill it in:', env.error),
    );
  }
  const { TG_API_ID: apiId, TG_API_HASH: apiHash } = env.data;
  if (apiId === undefined || !apiHash) {
    throw new SetupError(
      'TG_API_ID and TG_API_HASH must both be set for the Telegram helper scripts. Get them from https://my.telegram.org.',
    );
  }
  return {
    apiId,
    apiHash,
    tdDatabaseDir: resolve(env.data.TD_DATABASE_DIR),
    tdFilesDir: resolve(env.data.TD_DATABASE_DIR, 'files'),
  };
}
