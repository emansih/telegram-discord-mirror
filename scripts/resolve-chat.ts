/**
 * Resolves Telegram @usernames (or t.me links) to the numeric chat ids config.json
 * needs, and reports whether the account can actually receive updates from them.
 *
 *   pnpm run resolve-chat RGNNTicker @IUENG https://t.me/somechannel
 *
 * Unlike `list-chats`, this works for public chats the account has NOT joined yet —
 * useful for checking an id before subscribing. It also prints a ready-to-paste
 * config route.
 */
import * as tdl from 'tdl';
import { loadTelegramEnv } from '../src/config.js';
import { SetupError } from '../src/errors.js';
import { createTdlClient, ensureAuthorized } from '../src/telegram/client.js';

/** Accepts `name`, `@name`, `t.me/name`, or `https://t.me/name`. */
function parseUsername(input: string): { username: string } | { privateInvite: true } {
  const trimmed = input.trim().replace(/^@/, '');
  const link = /^(?:https?:\/\/)?(?:www\.)?t\.me\/(.+)$/i.exec(trimmed);
  const raw = link?.[1] ?? trimmed;

  // t.me/+hash and t.me/joinchat/hash are private invites, not public usernames.
  if (raw.startsWith('+') || raw.toLowerCase().startsWith('joinchat/')) {
    return { privateInvite: true };
  }
  // Drop any trailing path or query, e.g. t.me/name/123
  return { username: raw.split(/[/?#]/)[0] ?? raw };
}

async function main(): Promise<void> {
  const inputs = process.argv.slice(2);
  if (inputs.length === 0) {
    console.error('Usage: pnpm run resolve-chat <@username | t.me link> [more...]');
    process.exitCode = 1;
    return;
  }

  const env = loadTelegramEnv();
  const client = createTdlClient({
    apiId: env.apiId,
    apiHash: env.apiHash,
    databaseDirectory: env.tdDatabaseDir,
    filesDirectory: env.tdFilesDir,
  });

  await ensureAuthorized(client);

  const routes: Array<{
    label: string;
    telegramChatId: number;
    discordChannelId: string;
    includeOutgoing?: boolean;
  }> = [];

  for (const input of inputs) {
    const parsed = parseUsername(input);

    if ('privateInvite' in parsed) {
      console.log(`\n${input}`);
      console.log('  Private invite link — it has no public username to resolve.');
      console.log('  Join the channel in a Telegram client, then run `pnpm run list-chats`.');
      continue;
    }

    const { username } = parsed;
    console.log(`\n@${username}`);

    let chat;
    try {
      chat = await client.invoke({ _: 'searchPublicChat', username });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.log(`  Not found — ${reason}`);
      console.log('  Check the spelling, or if it is private, join it and use `pnpm run list-chats`.');
      continue;
    }

    console.log(`  chat id : ${chat.id}`);
    console.log(`  title   : ${chat.title}`);

    let canReceive = true;
    // Only worth printing where it changes the outcome: a DM is the case where
    // leaving own messages out mirrors half a conversation.
    let suggestOutgoing = false;
    if (chat.type._ === 'chatTypeSupergroup') {
      const supergroup = await client.invoke({
        _: 'getSupergroup',
        supergroup_id: chat.type.supergroup_id,
      });
      const status = supergroup.status._.replace('chatMemberStatus', '');
      console.log(`  kind    : ${chat.type.is_channel ? 'channel' : 'supergroup'}`);
      console.log(`  joined  : ${status}`);
      // TDLib only delivers updates for chats the account is actually in.
      if (status === 'Left' || status === 'Banned') {
        canReceive = false;
        console.log('  WARNING : not a member — join it in a Telegram client or no posts will mirror.');
      }
    } else if (chat.type._ === 'chatTypePrivate') {
      const user = await client.invoke({ _: 'getUser', user_id: chat.type.user_id });
      const isBot = user.type._ === 'userTypeBot';
      console.log(`  kind    : ${isBot ? 'bot (private chat)' : 'user (private chat)'}`);
      suggestOutgoing = true;
      console.log('  note    : private chats produce no t.me links. Only what the other side');
      console.log('            sends is mirrored unless you set "includeOutgoing": true.');
    } else {
      console.log(`  kind    : ${chat.type._}`);
    }

    if (canReceive) {
      routes.push({
        label: chat.title,
        telegramChatId: chat.id,
        discordChannelId: 'REPLACE_WITH_DISCORD_CHANNEL_ID',
        ...(suggestOutgoing ? { includeOutgoing: false } : {}),
      });
    }
  }

  if (routes.length > 0) {
    console.log('\nAdd to the "routes" array in config.json:\n');
    console.log(
      routes
        .map((r) => JSON.stringify(r, null, 2).split('\n').map((l) => '    ' + l).join('\n'))
        .join(',\n'),
    );
    console.log('\nReplace discordChannelId with a real id (Discord Developer Mode -> right-click a channel -> Copy Channel ID).');
  }

  await client.close();
}

main().catch((err) => {
  if (err instanceof SetupError) {
    console.error(`\n${err.message}\n`);
  } else if (err instanceof tdl.TDLibError) {
    console.error(`\nTelegram error: ${err.message}\n`);
  } else {
    console.error('Failed to resolve:', err instanceof Error ? err.message : err);
  }
  process.exit(1);
});
