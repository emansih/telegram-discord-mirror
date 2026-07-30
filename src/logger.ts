import { createRequire } from 'node:module';
import pino from 'pino';

const require = createRequire(import.meta.url);

const level = process.env.LOG_LEVEL ?? 'info';

/**
 * Pretty output locally, plain JSON in production so Docker log collectors can
 * parse it.
 *
 * pino-pretty is loaded as an in-process stream rather than via `transport`,
 * which would run it on a worker thread. A worker being torn down by
 * `process.exit()` trips a libuv assertion on Windows and crashes the process
 * while it is already reporting a fatal error — exactly when the message matters
 * most.
 *
 * It is a devDependency, so a production image built with `--omit=dev` falls
 * through to plain JSON on stdout.
 */
function prettyStream(): NodeJS.WritableStream | undefined {
  if (process.env.NODE_ENV === 'production') return undefined;
  try {
    const mod = require('pino-pretty');
    const factory = (mod.default ?? mod) as (opts: unknown) => NodeJS.WritableStream;
    return factory({ colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' });
  } catch {
    return undefined;
  }
}

const stream = prettyStream();

export const logger = stream ? pino({ level }, stream) : pino({ level });

export type Logger = pino.Logger;
