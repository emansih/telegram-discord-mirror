/**
 * Prints the chats the logged-in account can see, so you can copy the numeric ids
 * into config.json.
 *
 * Channels are listed first because those are what the mirror consumes. If a
 * channel you want is missing, the account has not joined it — join it in a
 * Telegram client and re-run this.
 */
import * as tdl from 'tdl';
import { loadTelegramEnv } from '../src/config.js';
import { SetupError } from '../src/errors.js';
import { createTdlClient, ensureAuthorized } from '../src/telegram/client.js';

interface Row {
  id: number;
  title: string;
  kind: string;
  isChannel: boolean;
}

async function main(): Promise<void> {
  const env = loadTelegramEnv();

  const client = createTdlClient({
    apiId: env.apiId,
    apiHash: env.apiHash,
    databaseDirectory: env.tdDatabaseDir,
    filesDirectory: env.tdFilesDir,
  });

  await ensureAuthorized(client);

  // TDLib only reports chats it has loaded into memory.
  try {
    await client.invoke({ _: 'loadChats', chat_list: { _: 'chatListMain' }, limit: 1000 });
  } catch (err) {
    // 404 means everything is already loaded.
    if (!(err instanceof tdl.TDLibError && err.code === 404)) throw err;
  }

  const { chat_ids: chatIds } = await client.invoke({
    _: 'getChats',
    chat_list: { _: 'chatListMain' },
    limit: 1000,
  });

  const rows: Row[] = [];
  for (const id of chatIds) {
    try {
      const chat = await client.invoke({ _: 'getChat', chat_id: id });
      const type = chat.type;
      let kind = 'chat';
      let isChannel = false;
      if (type._ === 'chatTypeSupergroup') {
        isChannel = type.is_channel;
        kind = type.is_channel ? 'channel' : 'supergroup';
      } else if (type._ === 'chatTypeBasicGroup') {
        kind = 'group';
      } else if (type._ === 'chatTypePrivate') {
        kind = 'private';
      } else if (type._ === 'chatTypeSecret') {
        kind = 'secret';
      }
      rows.push({ id, title: chat.title || '(untitled)', kind, isChannel });
    } catch {
      // A chat that cannot be fetched is not one we could mirror anyway.
    }
  }

  rows.sort((a, b) => Number(b.isChannel) - Number(a.isChannel) || a.title.localeCompare(b.title));

  const channels = rows.filter((r) => r.isChannel);
  const idWidth = Math.max(...rows.map((r) => String(r.id).length), 2);

  console.log(`\nFound ${rows.length} chats (${channels.length} channels).\n`);
  console.log(`${'ID'.padEnd(idWidth)}  ${'TYPE'.padEnd(10)}  TITLE`);
  console.log(`${'-'.repeat(idWidth)}  ${'-'.repeat(10)}  ${'-'.repeat(40)}`);
  for (const row of rows) {
    console.log(`${String(row.id).padEnd(idWidth)}  ${row.kind.padEnd(10)}  ${row.title}`);
  }

  if (channels.length > 0) {
    console.log('\nExample config.json entry:\n');
    const example = channels[0]!;
    console.log(
      JSON.stringify(
        {
          maxUploadBytes: 10485760,
          albumWindowMs: 1500,
          routes: [
            {
              label: example.title,
              telegramChatId: example.id,
              discordChannelId: '000000000000000000',
            },
          ],
        },
        null,
        2,
      ),
    );
    console.log('\nReplace discordChannelId with a real channel id (Discord Developer Mode -> right-click a channel -> Copy Channel ID).');
  } else {
    console.log('\nNo channels found. Join the channels you want to mirror in a Telegram client, then re-run this.');
  }

  await client.close();
}

main().catch((err) => {
  if (err instanceof SetupError) {
    console.error(`\n${err.message}\n`);
  } else {
    console.error('Failed to list chats:', err instanceof Error ? err.message : err);
  }
  process.exit(1);
});
