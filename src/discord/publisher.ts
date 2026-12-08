import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import type { DownloadedMedia, MirrorMessage, SkippedMedia, SourceKind } from '../types.js';

/**
 * Renders a normalized post into one or more Discord messages.
 *
 * Discord's hard limits drive most of the logic here:
 *  - 4096 characters per embed description
 *  - 6000 characters across all embeds in a message
 *  - 10 embeds and 10 attachments per message
 *  - the combined attachment size must fit the server's upload cap
 */

const EMBED_DESCRIPTION_LIMIT = 4096;
const EMBED_TOTAL_LIMIT = 6000;
const MAX_EMBEDS_PER_MESSAGE = 10;
const MAX_ATTACHMENTS_PER_MESSAGE = 10;
const AUTHOR_NAME_LIMIT = 256;

/**
 * Each source gets its own accent colour, so posts from different upstreams are
 * easy to tell apart in a busy channel. Both are the platform's own brand blue.
 */
const SOURCE_STYLE: Record<SourceKind, { accent: number; name: string }> = {
  telegram: { accent: 0x2aabee, name: 'Telegram' },
  bluesky: { accent: 0x1185fe, name: 'Bluesky' },
};

export interface RenderInput {
  message: MirrorMessage;
  downloaded: DownloadedMedia[];
  skipped: SkippedMedia[];
  maxUploadBytes: number;
}

/** Exposed so a smoke check can assert the accent/name table stays in sync. */
export { SOURCE_STYLE };

export interface OutgoingMessage {
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
}

/** Room kept for the "\n```" appended when a chunk ends inside a code fence. */
const FENCE_CLOSE = '\n```';
const FENCE_LINE = /^ {0,3}```(.*)$/;
const MAX_INFO = 20;

/**
 * Splits text into chunks that fit an embed description, preferring to break at a
 * paragraph or line boundary so sentences are not cut mid-word.
 *
 * Fence-aware: a chunk boundary that lands inside an open ``` fence closes it at
 * the end of the chunk and reopens it (same info string) at the start of the next,
 * so no embed ever renders with a dangling fence. A boundary between fences is
 * preferred when one is reasonably close. Every chunk, markers included, is at
 * most `limit` long.
 */
export function chunk(text: string, limit: number): string[] {
  if (text.length <= limit) return text ? [text] : [];

  const chunks: string[] = [];
  let rest = text;
  let open: string | null = null; // info string of the fence open at the start of `rest`
  while (rest.length > 0) {
    const prefix = open !== null ? `\`\`\`${open}\n` : '';
    if (prefix.length + rest.length <= limit) {
      chunks.push(prefix + rest);
      break;
    }
    const budget = Math.max(1, limit - prefix.length - FENCE_CLOSE.length);
    const window = rest.slice(0, budget + 1);

    // Walk the complete lines of the window, tracking fence state at each break.
    let state: string | null = open;
    let closedPara = -1;
    let closedLine = -1;
    let lastLine = -1;
    let lastLineState: string | null = open;
    let pos = 0;
    for (;;) {
      const nl = window.indexOf('\n', pos);
      if (nl < 0 || nl > budget) break;
      const m = FENCE_LINE.exec(window.slice(pos, nl));
      if (m) state = state === null ? (m[1] ?? '').trim().slice(0, MAX_INFO) : null;
      if (state === null) {
        closedLine = nl;
        if (window[nl + 1] === '\n') closedPara = nl;
      }
      lastLine = nl;
      lastLineState = state;
      pos = nl + 1;
    }

    // Prefer a boundary outside any fence (paragraph first), if in the back half.
    let cut: number;
    let cutState: string | null;
    if (closedPara >= budget * 0.5) {
      cut = closedPara;
      cutState = null;
    } else if (closedLine >= budget * 0.5) {
      cut = closedLine;
      cutState = null;
    } else if (lastLine >= budget * 0.5) {
      cut = lastLine;
      cutState = lastLineState;
    } else {
      const space = window.slice(0, budget).lastIndexOf(' ');
      cut = space >= budget * 0.5 ? space : budget;
      // State after the last complete line before the cut.
      cutState = lastLine >= 0 && lastLine < cut ? lastLineState : open;
    }
    if (cut <= 0) {
      cut = budget;
      cutState = lastLine >= 0 && lastLine < cut ? lastLineState : open;
    }

    const piece = rest.slice(0, cut).trimEnd();
    chunks.push(prefix + piece + (cutState !== null ? FENCE_CLOSE : ''));
    // Inside a fence leading spaces are content (padded table cells); only drop newlines.
    rest = cutState !== null ? rest.slice(cut).replace(/^\n+/, '') : rest.slice(cut).trimStart();
    open = cutState;
  }
  return chunks;
}

function baseEmbed(message: MirrorMessage): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(SOURCE_STYLE[message.source].accent)
    // `date` is Unix seconds by contract; milliseconds would land in year 57000.
    .setTimestamp(new Date(message.date * 1000));
  // A linked author name turns the channel name into a jump-to-post link.
  embed.setAuthor({
    name: message.sourceTitle.slice(0, AUTHOR_NAME_LIMIT),
    ...(message.link ? { url: message.link } : {}),
    ...(message.sourceIconUrl ? { iconURL: message.sourceIconUrl } : {}),
  });
  return embed;
}

/**
 * Builds the Discord messages for one post. Returns an array because a long post,
 * a large album, or a mix of both can exceed what a single message can carry.
 */
export function render(input: RenderInput): OutgoingMessage[] {
  const { message, downloaded, skipped, maxUploadBytes } = input;
  const style = SOURCE_STYLE[message.source];

  const notes: string[] = [];
  if (message.unsupported) {
    notes.push(`_(unsupported ${style.name} content: ${message.unsupported})_`);
  }
  for (const item of skipped) {
    notes.push(`📎 _${item.reason}_`);
  }
  if (skipped.length > 0 && message.link) {
    notes.push(`[View on ${style.name}](${message.link})`);
  }

  const body = [message.text, notes.join('\n')].filter(Boolean).join('\n\n');
  const parts = chunk(body, EMBED_DESCRIPTION_LIMIT);

  // A media-only post still needs one embed to carry the image and attribution.
  if (parts.length === 0) parts.push('');

  const messages: OutgoingMessage[] = [];
  let current: OutgoingMessage = { embeds: [], files: [] };
  let currentChars = 0;
  let currentBytes = 0;

  const flush = () => {
    if (current.embeds.length > 0 || current.files.length > 0) messages.push(current);
    current = { embeds: [], files: [] };
    currentChars = 0;
    currentBytes = 0;
  };

  for (const part of parts) {
    if (
      current.embeds.length >= MAX_EMBEDS_PER_MESSAGE ||
      currentChars + part.length > EMBED_TOTAL_LIMIT
    ) {
      flush();
    }
    const embed = baseEmbed(message);
    if (part) embed.setDescription(part);
    current.embeds.push(embed);
    currentChars += part.length;
  }

  // Images first: the first one is rendered inside the embed, the rest appear as
  // Discord's native attachment grid underneath.
  const ordered = [...downloaded.filter((m) => m.isImage), ...downloaded.filter((m) => !m.isImage)];

  const firstImage = ordered[0];
  if (firstImage?.isImage) {
    const lastEmbed = current.embeds[current.embeds.length - 1];
    lastEmbed?.setImage(`attachment://${firstImage.fileName}`);
  }

  for (const item of ordered) {
    const wouldOverflowCount = current.files.length >= MAX_ATTACHMENTS_PER_MESSAGE;
    // Discord applies the upload cap to the sum of a message's attachments, not
    // to each file, so an album of individually-legal files can still be too big.
    const wouldOverflowBytes = current.files.length > 0 && currentBytes + item.size > maxUploadBytes;
    if (wouldOverflowCount || wouldOverflowBytes) flush();

    current.files.push(new AttachmentBuilder(item.path, { name: item.fileName }));
    currentBytes += item.size;
  }

  flush();
  return messages;
}
