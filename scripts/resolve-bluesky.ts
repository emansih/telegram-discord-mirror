/**
 * Resolves Bluesky handles (or bsky.app profile URLs) to the DID and prints a
 * ready-to-paste config route.
 *
 *   pnpm run resolve-bluesky ingress.com https://bsky.app/profile/bsky.app
 *
 * Read-only and unauthenticated — it talks to the public AppView, so it needs no
 * credentials and touches nothing. The DID is worth recording in config.json rather
 * than the handle: Bluesky handles are domain names and do change, and the mirror
 * keys its dedup and poll position on whatever `actor` says.
 */
import { AtpAgent, XRPCError } from '@atproto/api';

const DEFAULT_SERVICE = 'https://public.api.bsky.app';

/** Accepts `name`, `@name`, `bsky.app/profile/name`, or a full profile URL. */
function parseActor(input: string): string {
  return input
    .trim()
    .replace(/^@/, '')
    .replace(/^https?:\/\/(?:www\.)?bsky\.app\/profile\//i, '')
    .split(/[/?#]/)[0]!;
}

async function main(): Promise<void> {
  const inputs = process.argv.slice(2);
  if (inputs.length === 0) {
    console.error('Usage: pnpm run resolve-bluesky <handle | bsky.app profile URL> [more...]');
    process.exitCode = 1;
    return;
  }

  const agent = new AtpAgent({ service: process.env.BSKY_SERVICE ?? DEFAULT_SERVICE });
  const routes: Array<Record<string, unknown>> = [];

  for (const input of inputs) {
    const actor = parseActor(input);
    console.log(`\n${actor}`);

    if (!actor) {
      console.log('  Could not read a handle out of that input.');
      continue;
    }

    let profile;
    try {
      const { data } = await agent.getProfile({ actor });
      profile = data;
    } catch (err) {
      const reason =
        err instanceof XRPCError ? `${err.status} ${err.message}` : String(err instanceof Error ? err.message : err);
      console.log(`  Not found — ${reason}`);
      console.log('  Check the spelling. A handle is the full domain, e.g. "ingress.com".');
      continue;
    }

    console.log(`  did     : ${profile.did}`);
    console.log(`  handle  : ${profile.handle}`);
    console.log(`  name    : ${profile.displayName ?? '(none)'}`);
    console.log(`  posts   : ${profile.postsCount ?? 'unknown'}`);

    routes.push({
      source: 'bluesky',
      label: profile.displayName?.trim() || profile.handle,
      // The DID, not the handle — see the note at the top of this file.
      actor: profile.did,
      discordChannelId: 'REPLACE_WITH_DISCORD_CHANNEL_ID',
    });
  }

  if (routes.length > 0) {
    console.log('\nAdd to the "routes" array in config.json:\n');
    console.log(
      routes
        .map((r) => JSON.stringify(r, null, 2).split('\n').map((l) => '    ' + l).join('\n'))
        .join(',\n'),
    );
    console.log(
      '\nReplace discordChannelId with a real id (Discord Developer Mode -> right-click a channel -> Copy Channel ID).',
    );
    console.log('Optional per-route keys: filter, includeReposts, seedCount — see README.');
  }
}

main().catch((err) => {
  console.error('Failed to resolve:', err instanceof Error ? err.message : err);
  // Safe here: no discord.js client exists in this process, so the libuv assertion
  // that makes process.exit dangerous in src/index.ts cannot be tripped.
  process.exit(1);
});
