import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import 'dotenv/config';
import { z } from 'zod';
import { SetupError } from './errors.js';
import type { Route } from './types.js';

/** Discord snowflakes are 17-20 digit numeric strings. */
const snowflake = z
  .string()
  .regex(/^\d{17,20}$/, 'must be a Discord channel id (17-20 digits, enable Developer Mode to copy it)');

const routeSchema = z.object({
  label: z.string().min(1),
  // Channel chat ids are large negatives, e.g. -1001234567890.
  telegramChatId: z.number().int(),
  discordChannelId: snowflake,
});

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
  TG_API_ID: required('get one from https://my.telegram.org')
    .regex(/^\d+$/, 'must be the numeric api_id from https://my.telegram.org')
    .transform(Number),
  TG_API_HASH: required('get one from https://my.telegram.org'),
  DISCORD_TOKEN: required('create a bot at https://discord.com/developers/applications'),
  TD_DATABASE_DIR: z.string().min(1).default('./td-data'),
  DB_PATH: z.string().min(1).default('./data/mirror.db'),
  /** Abandon a media download that stalls this long, and post a link instead. */
  DOWNLOAD_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
});

export interface Config {
  apiId: number;
  apiHash: string;
  discordToken: string;
  tdDatabaseDir: string;
  /** Where TDLib stores downloaded media. Kept under the session dir so one volume covers both. */
  tdFilesDir: string;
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

  // A duplicated source would post the same message twice; a duplicated target is
  // legitimate (several Telegram channels fanning into one Discord channel).
  const seen = new Set<number>();
  for (const route of parsed.data.routes) {
    if (seen.has(route.telegramChatId)) {
      throw new SetupError(
        `Duplicate telegramChatId ${route.telegramChatId} in ${configPath}. Each Telegram channel may appear only once.`,
      );
    }
    seen.add(route.telegramChatId);
  }

  return {
    apiId: env.data.TG_API_ID,
    apiHash: env.data.TG_API_HASH,
    discordToken: env.data.DISCORD_TOKEN,
    tdDatabaseDir: resolve(env.data.TD_DATABASE_DIR),
    tdFilesDir: resolve(env.data.TD_DATABASE_DIR, 'files'),
    dbPath: resolve(env.data.DB_PATH),
    downloadTimeoutMs: env.data.DOWNLOAD_TIMEOUT_MS,
    maxUploadBytes: parsed.data.maxUploadBytes,
    albumWindowMs: parsed.data.albumWindowMs,
    routes: parsed.data.routes,
  };
}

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
  return {
    apiId: env.data.TG_API_ID,
    apiHash: env.data.TG_API_HASH,
    tdDatabaseDir: resolve(env.data.TD_DATABASE_DIR),
    tdFilesDir: resolve(env.data.TD_DATABASE_DIR, 'files'),
  };
}
