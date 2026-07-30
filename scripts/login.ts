/**
 * One-off interactive Telegram login.
 *
 * Prompts for phone number, the code Telegram sends, and the 2FA password if the
 * account has one, then writes an authorized session into TD_DATABASE_DIR. That
 * directory IS the session — back it up, never commit it, and mount it as a
 * volume in Docker or every container restart will land back here.
 *
 * Run this against the dedicated second account, not your main one.
 */
import { loadTelegramEnv } from '../src/config.js';
import { createTdlClient } from '../src/telegram/client.js';

async function main(): Promise<void> {
  const env = loadTelegramEnv();

  const client = createTdlClient({
    apiId: env.apiId,
    apiHash: env.apiHash,
    databaseDirectory: env.tdDatabaseDir,
    filesDirectory: env.tdFilesDir,
  });

  console.log(`Session directory: ${env.tdDatabaseDir}\n`);

  // tdl's default handlers read the phone number, code and password from stdin.
  await client.login();

  const me = await client.invoke({ _: 'getMe' });
  const name = [me.first_name, me.last_name].filter(Boolean).join(' ');
  console.log(`\nLogged in as ${name}${me.usernames?.editable_username ? ` (@${me.usernames.editable_username})` : ''}`);
  console.log('\nNext: run `pnpm run list-chats` to get the ids of the channels you follow.');

  await client.close();
}

main().catch((err) => {
  console.error('\nLogin failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
