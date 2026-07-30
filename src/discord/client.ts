import {
  Client,
  GatewayIntentBits,
  PermissionsBitField,
  type SendableChannels,
} from 'discord.js';
import { SetupError } from '../errors.js';
import { logger } from '../logger.js';
import type { RouteTarget } from '../types.js';

/** A resolved, permission-checked destination. */
export interface Destination {
  channelId: string;
  channel: SendableChannels;
}

/** A configured channel the bot cannot post to, and why. */
export interface UnusableDestination {
  channelId: string;
  /** Route labels pointing at this channel — what the user loses by skipping it. */
  labels: string[];
  reason: string;
}

export interface DestinationResolution {
  destinations: Map<string, Destination>;
  unusable: UnusableDestination[];
}

/** Paired with display names so a failure message reads like the Discord UI. */
const REQUIRED: ReadonlyArray<readonly [bigint, string]> = [
  [PermissionsBitField.Flags.ViewChannel, 'View Channel'],
  [PermissionsBitField.Flags.SendMessages, 'Send Messages'],
  [PermissionsBitField.Flags.EmbedLinks, 'Embed Links'],
  [PermissionsBitField.Flags.AttachFiles, 'Attach Files'],
];

/**
 * Logs in and waits until the gateway is ready.
 *
 * Only the `Guilds` intent is requested: the bot writes but never reads message
 * content, so none of the privileged intents are needed. That keeps setup simple
 * and avoids Discord's verification requirements.
 */
export async function createDiscordClient(token: string): Promise<Client<true>> {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  client.on('error', (err) => logger.error({ err }, 'Discord client error'));
  client.on('warn', (msg) => logger.warn({ msg }, 'Discord client warning'));

  const ready = new Promise<Client<true>>((resolve, reject) => {
    client.once('clientReady', (c) => resolve(c));
    client.once('error', reject);
  });

  try {
    await client.login(token);
  } catch (err) {
    await client.destroy();
    const reason = err instanceof Error ? err.message : String(err);
    throw new SetupError(
      `Could not log in to Discord: ${reason}\n` +
        'Check DISCORD_TOKEN in .env — copy it from the Bot tab at https://discord.com/developers/applications (it is the bot token, not the application id or client secret).',
    );
  }

  const readyClient = await ready;
  logger.info({ user: readyClient.user.tag }, 'connected to Discord');
  return readyClient;
}

/**
 * Resolves every configured target channel up front and verifies the bot can
 * actually post there.
 *
 * Unusable channels are reported rather than thrown, so one misconfigured route
 * cannot keep the working ones offline. The caller drops the affected routes and
 * warns loudly. Only a total failure — nothing usable at all — is fatal.
 */
export async function resolveDestinations(
  client: Client<true>,
  routes: readonly RouteTarget[],
): Promise<DestinationResolution> {
  const destinations = new Map<string, Destination>();
  const unusable: UnusableDestination[] = [];

  // Several routes may fan into one Discord channel; only check each once.
  const channelIds = [...new Set(routes.map((r) => r.discordChannelId))];

  for (const channelId of channelIds) {
    const labels = routes.filter((r) => r.discordChannelId === channelId).map((r) => r.label);
    const skip = (reason: string) => unusable.push({ channelId, labels, reason });

    let channel;
    try {
      channel = await client.channels.fetch(channelId);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      skip(`could not be fetched — ${reason}`);
      continue;
    }

    if (!channel) {
      skip('no such channel');
      continue;
    }
    if (channel.isDMBased() || !channel.isSendable()) {
      skip('not a channel this bot can post in');
      continue;
    }

    // Threads and forum posts inherit permissions from their parent channel.
    const permissionTarget = channel.isThread() ? channel.parent : channel;
    if (permissionTarget && 'permissionsFor' in permissionTarget) {
      const perms = permissionTarget.permissionsFor(client.user);
      const missing = perms
        ? REQUIRED.filter(([flag]) => !perms.has(flag)).map(([, name]) => name)
        : ['all (bot is not in the server)'];
      if (missing.length > 0) {
        skip(`missing permission(s) — ${missing.join(', ')}`);
        continue;
      }
    }

    destinations.set(channelId, { channelId, channel });
    logger.info({ channelId, routes: labels.join(', ') }, 'discord destination ready');
  }

  if (destinations.size === 0) {
    throw new SetupError(
      `No usable Discord destination among ${channelIds.length} configured channel(s):\n` +
        unusable.map((u) => `  - ${u.channelId} (${u.labels.join(', ')}): ${u.reason}`).join('\n') +
        `\n\n${PERMISSION_HELP}`,
    );
  }

  return { destinations, unusable };
}

/** Shown whenever a destination is rejected — the two causes look identical otherwise. */
export const PERMISSION_HELP =
  'If the bot is not in the server: invite it with View Channel, Send Messages, Embed Links and Attach Files.\n' +
  'If it already is: the channel has an overwrite denying it. A server-wide grant does NOT override a\n' +
  "channel-level deny, so open Edit Channel -> Permissions and add the bot's own role explicitly.\n" +
  'Watch for a name collision — if an older bot left a role behind, Discord suffixes the new one ("MyBot2"),\n' +
  'and overwrites naming the old role will not apply to it.';
