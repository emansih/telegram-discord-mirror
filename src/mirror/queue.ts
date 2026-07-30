import { logger } from '../logger.js';

/**
 * Serial task queues, one per Discord channel.
 *
 * discord.js handles HTTP rate limiting internally, but firing sends concurrently
 * lets them land out of order. Serialising per channel keeps Discord's ordering
 * matching Telegram's, while a slow media download in one channel still cannot
 * block another.
 */

const MAX_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 1000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ChannelQueues {
  readonly #chains = new Map<string, Promise<void>>();
  #draining = false;

  /**
   * Appends a task to the given channel's chain. Failures are retried with
   * exponential backoff and then dropped — one bad message must never take the
   * process down or stall every later post.
   */
  enqueue(key: string, label: string, task: () => Promise<void>): void {
    if (this.#draining) {
      logger.warn({ key, label }, 'shutting down; dropping queued message');
      return;
    }

    const previous = this.#chains.get(key) ?? Promise.resolve();
    const next = previous
      .then(() => this.#runWithRetry(label, task))
      .catch((err) => {
        logger.error({ key, label, err }, 'queued task failed after retries');
      })
      .finally(() => {
        // Let the map shrink once this channel goes idle.
        if (this.#chains.get(key) === next) this.#chains.delete(key);
      });

    this.#chains.set(key, next);
  }

  async #runWithRetry(label: string, task: () => Promise<void>): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await task();
        return;
      } catch (err) {
        if (attempt >= MAX_ATTEMPTS) throw err;
        const delay = BASE_BACKOFF_MS * 2 ** (attempt - 1);
        logger.warn({ label, attempt, delay, err }, 'send failed, retrying');
        await sleep(delay);
      }
    }
  }

  /** Waits for all in-flight work to settle and refuses new tasks. */
  async drain(): Promise<void> {
    this.#draining = true;
    // Chains can grow while we await, so keep settling until none are left.
    while (this.#chains.size > 0) {
      await Promise.allSettled([...this.#chains.values()]);
    }
  }

  get activeChannels(): number {
    return this.#chains.size;
  }
}
