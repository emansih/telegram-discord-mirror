import {
  Client,
  GatewayIntentBits,
  PermissionsBitField,
  type SendableChannels,
} from 'discord.js';
import { SetupError } from '../errors.js';
import { logger } from '../logger.js';
import type { Route } from '../types.js';

/** A resolved, permission-checked destination. */
export interface Destination {
  channelId: string;
  channel: SendableChannels;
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
 * actually post there, so a misconfigured route fails loudly at startup instead
 * of silently dropping messages hours later.
 */
export async function resolveDestinations(
  client: Client<true>,
  routes: Route[],
): Promise<Map<string, Destination>> {
  const destinations = new Map<string, Destination>();
  const problems: string[] = [];

  // Several Telegram channels may share one Discord channel; only check each once.
  const channelIds = [...new Set(routes.map((r) => r.discordChannelId))];

  for (const channelId of channelIds) {
    const labels = routes
      .filter((r) => r.discordChannelId === channelId)
      .map((r) => r.label)
      .join(', ');

    let channel;
    try {
      channel = await client.channels.fetch(channelId);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      problems.push(`${channelId} (${labels}): could not be fetched — ${reason}`);
      continue;
    }

    if (!channel) {
      problems.push(`${channelId} (${labels}): no such channel`);
      continue;
    }
    if (channel.isDMBased() || !channel.isSendable()) {
      problems.push(`${channelId} (${labels}): not a channel this bot can post in`);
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
        problems.push(`${channelId} (${labels}): missing permission(s) — ${missing.join(', ')}`);
        continue;
      }
    }

    destinations.set(channelId, { channelId, channel });
    logger.info({ channelId, routes: labels }, 'discord destination ready');
  }

  if (problems.length > 0) {
    throw new SetupError(
      `Some Discord destinations are unusable:\n${problems.map((p) => `  - ${p}`).join('\n')}\n` +
        'Invite the bot to the server and grant it View Channel, Send Messages, Embed Links and Attach Files.',
    );
  }

  return destinations;
}
