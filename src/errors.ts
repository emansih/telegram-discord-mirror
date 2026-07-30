/**
 * A problem the user can fix — a missing token, a bad channel id, an
 * unauthorized session.
 *
 * These are reported as a plain message at startup. A stack trace pointing into
 * `config.js` tells you nothing useful about a mistyped environment variable, and
 * burying the fix inside one makes it easy to miss.
 */
export class SetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SetupError';
  }
}
