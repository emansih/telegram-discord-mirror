import { AttachmentBuilder, EmbedBuilder, type MessageMentionOptions } from 'discord.js';
import type { DownloadedMedia, MirrorMessage, SkippedMedia, SourceKind } from '../types.js';

/**
 * Renders a normalized post into one or more Discord messages.
 *
 * The post body goes in message `content`, not in an embed: an embed is capped at
 * about 520px wide, which wrapped and wrecked fenced tables, while content uses the
 * full chat width. The embed carries attribution only (linked author name, avatar,
 * accent colour, timestamp) plus the first image, and is attached to the LAST
 * content message so it sits under the text the way a link preview would.
 *
 * Discord's hard limits drive most of the logic here:
 *  - 2000 characters of `content` per message
 *  - 6000 characters across all embeds in a message (the author name counts)
 *  - 10 embeds and 10 attachments per message
 *  - the combined attachment size must fit the server's upload cap
 */

const CONTENT_LIMIT = 2000;
const MAX_ATTACHMENTS_PER_MESSAGE = 10;
const AUTHOR_NAME_LIMIT = 256;

/**
 * Content can ping where embed text never could (`@everyone`, `<@id>`, `<@&id>`),
 * and a mirrored post is untrusted text. Every message therefore carries an empty
 * `parse` list; the router passes it straight through to `send()`.
 */
const noMentions = (): MessageMentionOptions => ({ parse: [], repliedUser: false });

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

/** One Discord `send()` payload. Pass every field through. */
export interface OutgoingMessage {
  /** The post body (at most 2000 chars); absent on embed-only and overflow-file messages. */
  content?: string;
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
  allowedMentions: MessageMentionOptions;
}

/**
 * Fence lines may sit inside a blockquote (`> ```ts`), because the rich-message
 * renderer quotes whole blocks. The quote prefix is captured so a split fence can
 * be closed and reopened with it.
 */
const FENCE_LINE = /^((?:>\s?)*) {0,3}```(.*)$/;
/** Per CommonMark only a bare ``` line closes a fence; "```ts" inside one does not. */
const BARE_FENCE_LINE = /^(?:>\s?)* {0,3}```[^\S\n]*$/;
const FENCE_CLOSE_LINE = /\n(?:>\s?)* {0,3}```[^\S\n]*(?=\n|$)/g;
const MAX_INFO = 20;
/** A `<https://…` wrapper cut off by a hard split. */
const OPEN_URL_SPAN = /<https?:\/\/[^>\s]*$/;

interface Fence {
  /** Quote prefix of the fence lines, e.g. "> " (empty when not quoted). */
  quote: string;
  info: string;
}

const fenceOpener = (f: Fence): string => `${f.quote}\`\`\`${f.info}\n`;
const fenceCloser = (f: Fence): string => `\n${f.quote}\`\`\``;

/**
 * Splits text into chunks that fit a message, preferring to break at a paragraph or
 * line boundary so sentences are not cut mid-word.
 *
 * Fence-aware: a chunk boundary that lands inside an open ``` fence closes it at
 * the end of the chunk and reopens it (same info string) at the start of the next,
 * so no message ever renders with a dangling fence. A fence that would be cut but
 * fits whole in a fresh chunk is moved there instead of being split; otherwise a
 * boundary between fences is preferred when one is reasonably close. Every chunk,
 * markers included, is at most `limit` long.
 */
export function chunk(text: string, limit: number): string[] {
  if (text.length <= limit) return text ? [text] : [];

  const chunks: string[] = [];
  let rest = text;
  let open: Fence | null = null; // the fence open at the start of `rest`
  while (rest.length > 0) {
    const prefix = open !== null ? fenceOpener(open) : '';
    if (prefix.length + rest.length <= limit) {
      chunks.push(prefix + rest);
      break;
    }
    // Reserve room for the closing marker of whichever fence the cut ends inside,
    // including its quote prefix: the widest one that can occur in this window.
    let widestQuote = open?.quote.length ?? 0;
    for (const m of rest.slice(0, limit).matchAll(/^((?:>\s?)*) {0,3}```/gm)) {
      widestQuote = Math.max(widestQuote, (m[1] ?? '').length);
    }
    const budget = Math.max(1, limit - prefix.length - (4 + widestQuote));
    const window = rest.slice(0, budget + 1);

    // Walk the complete lines of the window, tracking fence state at each break.
    let state: Fence | null = open;
    let closedPara = -1;
    let closedLine = -1;
    let lastLine = -1;
    let lastLineState: Fence | null = open;
    let openedAt = -1; // start of a fence opened inside this window and still open
    let pos = 0;
    for (;;) {
      const nl = window.indexOf('\n', pos);
      if (nl < 0 || nl > budget) break;
      const line = window.slice(pos, nl);
      if (state === null) {
        const m = FENCE_LINE.exec(line);
        if (m) {
          state = { quote: m[1] ?? '', info: (m[2] ?? '').trim().slice(0, MAX_INFO) };
          openedAt = pos;
        }
      } else if (BARE_FENCE_LINE.test(line)) {
        state = null;
        openedAt = -1;
      }
      if (state === null) {
        closedLine = nl;
        if (window[nl + 1] === '\n') closedPara = nl;
      }
      lastLine = nl;
      lastLineState = state;
      pos = nl + 1;
    }

    // A fence that starts in this window but does not end in it: if it fits whole in
    // a fresh chunk, start that chunk with it rather than splitting it.
    let wholeFenceAt = -1;
    if (lastLineState !== null && openedAt > 0) {
      const afterOpen = rest.indexOf('\n', openedAt);
      FENCE_CLOSE_LINE.lastIndex = Math.max(0, afterOpen);
      const close = FENCE_CLOSE_LINE.exec(rest);
      const end = close ? close.index + close[0].length : rest.length;
      if (end - openedAt <= limit) wholeFenceAt = openedAt;
    }

    // Prefer a boundary outside any fence (paragraph first), if in the back half.
    let cut: number;
    let cutState: Fence | null;
    // A hard cut must not land inside a `<https://…>` wrapper (it would unwrap the
    // URL and bring the preview back); back up to before it unless it fills the window.
    const avoidUrlSpan = (at: number): number => {
      const head = rest.slice(0, at);
      const lt = head.lastIndexOf('<');
      if (lt <= 0) return at;
      const tail = head.slice(lt);
      // An unfinished wrapper: no closing `>` or whitespace yet, and either a full
      // scheme or a prefix of one ("<htt").
      const open =
        !/[>\s]/.test(tail) &&
        (OPEN_URL_SPAN.test(tail) || '<https://'.startsWith(tail) || '<http://'.startsWith(tail));
      return open ? lt : at;
    };
    if (wholeFenceAt > 0) {
      cut = wholeFenceAt;
      cutState = null;
    } else if (closedPara >= budget * 0.5) {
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
      cut = space >= budget * 0.5 ? space : avoidUrlSpan(budget);
      // State after the last complete line before the cut.
      cutState = lastLine >= 0 && lastLine < cut ? lastLineState : open;
    }
    if (cut <= 0) {
      cut = avoidUrlSpan(budget);
      cutState = lastLine >= 0 && lastLine < cut ? lastLineState : open;
    }

    const piece = rest.slice(0, cut).trimEnd();
    chunks.push(prefix + piece + (cutState !== null ? fenceCloser(cutState) : ''));
    // Inside a fence leading spaces are content (padded table cells); only drop newlines.
    rest = cutState !== null ? rest.slice(cut).replace(/^\n+/, '') : rest.slice(cut).trimStart();
    open = cutState;
  }
  return chunks;
}

// ---------------------------------------------------------------------------
// Link previews
// ---------------------------------------------------------------------------

/** Code (fenced blocks, inline spans) is captured so it is passed through untouched. */
const CODE_RE = /(^(?:>\s?)* {0,3}```[\s\S]*?(?:^(?:>\s?)* {0,3}```[^\S\n]*$|(?![\s\S]))|`[^`\n]+`)/m;
const LINK_RE =
  /(<https?:\/\/[^>\s]*>)|(\[[^\]\n]*\]\()(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(\))|(https?:\/\/[^\s<>]+)/g;

/** Splits trailing sentence punctuation (and an unbalanced `)`) off a bare URL. */
function trimUrl(url: string): [string, string] {
  let end = url.length;
  while (end > 0) {
    const ch = url.charAt(end - 1);
    if (/[.,;:!?'"*_~\]}]/.test(ch)) {
      end--;
    } else if (ch === ')') {
      const body = url.slice(0, end);
      const opens = body.split('(').length - 1;
      const closes = body.split(')').length - 1;
      if (closes <= opens) break;
      end--;
    } else {
      break;
    }
  }
  const head = url.slice(0, end);
  return /^https?:\/\/$/.test(head) ? [url, ''] : [head, url.slice(end)];
}

/**
 * Wraps bare http(s) URLs as `<url>` and markdown links `[t](url)` as `[t](<url>)`.
 * Discord unfurls URLs in message content into its own preview embeds, which would
 * stack under ours; `<…>` suppresses that without `SuppressEmbeds` (which would hide
 * our attribution embed too). Skips fenced and inline code and anything already wrapped.
 */
export function suppressLinkPreviews(text: string): string {
  return text
    .split(CODE_RE)
    .map((segment, i) => {
      if (i % 2 === 1) return segment; // captured code
      return segment.replace(
        LINK_RE,
        (whole, wrapped?: string, open?: string, dest?: string, close?: string, bare?: string) => {
          if (wrapped) return whole;
          if (open !== undefined && dest !== undefined && close !== undefined) {
            return /^https?:\/\//.test(dest) ? `${open}<${dest}>${close}` : whole;
          }
          if (bare) {
            const [url, tail] = trimUrl(bare);
            return `<${url}>${tail}`;
          }
          return whole;
        },
      );
    })
    .join('');
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/**
 * The author name baseEmbed sets; shared with render() so the budget cannot drift
 * from it. Never empty: an embed with no content is rejected by Discord.
 */
function authorName(message: MirrorMessage): string {
  return message.sourceTitle.slice(0, AUTHOR_NAME_LIMIT) || SOURCE_STYLE[message.source].name;
}

function baseEmbed(message: MirrorMessage): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(SOURCE_STYLE[message.source].accent)
    // `date` is Unix seconds by contract; milliseconds would land in year 57000.
    .setTimestamp(new Date(message.date * 1000));
  // A linked author name turns the channel name into a jump-to-post link.
  embed.setAuthor({
    name: authorName(message),
    ...(message.link ? { url: message.link } : {}),
    ...(message.sourceIconUrl ? { iconURL: message.sourceIconUrl } : {}),
  });
  return embed;
}

/**
 * Builds the Discord messages for one post: one per 2000-char slice of the body, in
 * order, the last of which also carries the attribution embed and the first files.
 * Overflow attachments follow in extra messages with no content and no embed.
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

  // Wrap links before chunking so the 2000 limit sees the final lengths.
  // Trimmed: source text is not (Bluesky), and Discord rejects whitespace-only
  // content (50006), which would abort the whole post.
  const body = suppressLinkPreviews(
    [message.text, notes.join('\n')].filter((s) => s.trim() !== '').join('\n\n'),
  ).trim();
  const parts = chunk(body, CONTENT_LIMIT).filter((p) => p.trim() !== '');

  const messages: OutgoingMessage[] = [];
  const mk = (content?: string): OutgoingMessage => ({
    ...(content && content.trim() !== '' ? { content } : {}),
    embeds: [],
    files: [],
    allowedMentions: noMentions(),
  });
  for (const part of parts.slice(0, -1)) messages.push(mk(part));

  // The embed rides on the last content message (or stands alone for a media-only post).
  let current = mk(parts[parts.length - 1]);
  const embed = baseEmbed(message);
  // The author name is the embed's only text and counts toward Discord's 6000-char
  // embed total; it is capped at 256 and there is one embed per message, so the
  // old per-embed budgeting is no longer needed.
  current.embeds.push(embed);
  let currentBytes = 0;

  const flush = () => {
    messages.push(current);
    current = mk();
    currentBytes = 0;
  };

  // Images first: the first one is rendered inside the embed, the rest appear as
  // Discord's native attachment grid underneath.
  const ordered = [...downloaded.filter((m) => m.isImage), ...downloaded.filter((m) => !m.isImage)];

  const firstImage = ordered[0];
  if (firstImage?.isImage) embed.setImage(`attachment://${firstImage.fileName}`);

  for (const item of ordered) {
    const wouldOverflowCount = current.files.length >= MAX_ATTACHMENTS_PER_MESSAGE;
    // Discord applies the upload cap to the sum of a message's attachments, not
    // to each file, so an album of individually-legal files can still be too big.
    const wouldOverflowBytes = current.files.length > 0 && currentBytes + item.size > maxUploadBytes;
    if (wouldOverflowCount || wouldOverflowBytes) flush();

    current.files.push(new AttachmentBuilder(item.path, { name: item.fileName }));
    currentBytes += item.size;
  }

  messages.push(current);
  return messages;
}
