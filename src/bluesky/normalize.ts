import {
  AppBskyEmbedExternal,
  AppBskyEmbedGallery,
  AppBskyEmbedImages,
  AppBskyEmbedRecord,
  AppBskyEmbedRecordWithMedia,
  AppBskyEmbedVideo,
  AppBskyFeedDefs,
  AppBskyFeedPost,
  AppBskyRichtextFacet,
  AtUri,
} from '@atproto/api';
import { looksLikeImage, sanitizeFileName } from '../media.js';
import type { MirrorMedia, MirrorMessage } from '../types.js';

/**
 * Converts a Bluesky feed item into the library-agnostic `MirrorMessage` the
 * Discord side consumes.
 *
 * Everything here reads the *view* types (`app.bsky.embed.images#view` and
 * friends) rather than the raw record. The AppView has already resolved blobs into
 * fetchable CDN URLs on the view, so no blob or PDS lookup is ever needed.
 */

/**
 * The embed union as it appears on a `PostView`.
 *
 * Passing `unknown` into the SDK's `isView` guards does *not* work: their
 * `$TypedObject` return type collapses to bare `{ $type }` when the input has no
 * known `$type`, so every field access fails. Narrowing has to start from the real
 * union. `recordWithMedia`'s inner `media` union is a subset of this one, so the
 * same type serves the recursive call.
 */
type EmbedView = NonNullable<AppBskyFeedDefs.PostView['embed']>;

/** The only fields of a post record this mirror actually reads. */
interface PostRecordFields {
  text: string;
  createdAt: string;
  facets?: AppBskyRichtextFacet.Main[];
}

/**
 * Reads the fields needed off a `PostView.record`.
 *
 * Two SDK approaches were tried and rejected:
 *
 *  - `isRecord` alone only sniffs `$type`, and because `PostView.record` is typed
 *    `{ [k: string]: unknown }` the narrowed result still has every field `unknown`.
 *  - `asPredicate(validateRecord)` narrows properly but runs full lexicon
 *    validation, which rejects any record whose blob refs are plain JSON rather
 *    than `BlobRef` instances, and — more importantly — would make the mirror drop
 *    an entire post over an unrelated field it does not even read. That directly
 *    contradicts the rule that a post is never silently dropped.
 *
 * So: use the guard as a cheap `$type` gate, then require only `text` and
 * `createdAt`. Anything else upstream adds or changes is ignored rather than fatal.
 */
function readPostRecord(value: unknown): PostRecordFields | undefined {
  if (!AppBskyFeedPost.isRecord(value)) return undefined;
  const record = value as { text?: unknown; createdAt?: unknown; facets?: unknown };
  if (typeof record.text !== 'string' || typeof record.createdAt !== 'string') return undefined;
  return {
    text: record.text,
    createdAt: record.createdAt,
    ...(Array.isArray(record.facets)
      ? { facets: record.facets as AppBskyRichtextFacet.Main[] }
      : {}),
  };
}

/** How much of a quoted post's text to inline before cutting it off. */
const QUOTE_TEXT_LIMIT = 300;

/** Truncated for display; the full string stays available via the permalink. */
function clip(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1).trimEnd()}…`;
}

function displayName(author: { displayName?: string; handle: string }): string {
  return author.displayName?.trim() || author.handle;
}

/**
 * Builds the bsky.app permalink for a post.
 *
 * Unlike Telegram — where ids are bit-shifted and a link must come from
 * `getMessageLink` — this is pure string composition. `handle.invalid` means the
 * handle failed to resolve, in which case bsky.app still accepts the DID.
 */
export function postLink(uri: string, author: { handle: string; did: string }): string | undefined {
  let rkey: string;
  try {
    rkey = new AtUri(uri).rkey;
  } catch {
    return undefined;
  }
  if (!rkey) return undefined;
  const actor = author.handle && author.handle !== 'handle.invalid' ? author.handle : author.did;
  return `https://bsky.app/profile/${actor}/post/${rkey}`;
}

/** Escapes the two characters that would break a `[text](url)` link. */
function escapeLinkText(text: string): string {
  return text.replace(/[[\]]/g, '\\$&');
}

/**
 * Expands link facets back to their full URLs.
 *
 * Bluesky stores a *shortened* URL in the post text and the complete one in the
 * facet — the lexicon says so explicitly — so using `record.text` verbatim would
 * mirror visibly truncated, unusable links. Only link facets are applied: mentions
 * and hashtags already read correctly as plain text, and text *formatting* is
 * deliberately not converted, matching `formatText()` on the Telegram side.
 *
 * Facet offsets count bytes of the UTF-8 encoding, not UTF-16 code units, so this
 * works on a Buffer. Slicing the JS string directly would corrupt any post
 * containing an emoji or non-Latin text before a link.
 */
export function applyLinkFacets(
  text: string,
  facets: AppBskyRichtextFacet.Main[] | undefined,
): string {
  if (!facets?.length) return text;

  const bytes = Buffer.from(text, 'utf8');
  const links: Array<{ start: number; end: number; uri: string }> = [];

  for (const facet of facets) {
    const link = facet.features.find((f) => AppBskyRichtextFacet.isLink(f));
    if (!link) continue;
    const start = Math.max(0, Math.min(facet.index.byteStart, bytes.length));
    const end = Math.max(start, Math.min(facet.index.byteEnd, bytes.length));
    if (end > start) links.push({ start, end, uri: link.uri });
  }

  if (links.length === 0) return text;
  links.sort((a, b) => a.start - b.start);

  let out = '';
  let cursor = 0;
  for (const link of links) {
    // Overlapping facets are malformed; keep the first and ignore the rest.
    if (link.start < cursor) continue;
    out += bytes.subarray(cursor, link.start).toString('utf8');
    const shown = bytes.subarray(link.start, link.end).toString('utf8');
    out += shown === link.uri ? shown : `[${escapeLinkText(shown)}](${link.uri})`;
    cursor = link.end;
  }
  return out + bytes.subarray(cursor).toString('utf8');
}

/**
 * Names a CDN image.
 *
 * The AppView's `feed_fullsize` / `feed_thumbnail` endpoints serve JPEG and the URL
 * carries no extension, so one is added — Discord matches `attachment://<name>`
 * literally and needs an image extension to render the inline preview.
 */
function cdnImage(url: string, stem: string, index: number, kind: 'image' | 'thumb'): MirrorMedia {
  const suffix = kind === 'thumb' ? '_thumb' : `_${index}`;
  const fileName = sanitizeFileName(`${stem}${suffix}.jpg`, 'jpg', `bsky_${index}`);
  return {
    kind: 'photo',
    locator: { via: 'url', url },
    // The CDN re-encodes, so the blob size on the record does not describe this
    // file. Left unknown and resolved from Content-Length during the fetch.
    size: 0,
    fileName,
    mimeType: 'image/jpeg',
    isImage: looksLikeImage(fileName, 'image/jpeg'),
  };
}

interface Extracted {
  media: MirrorMedia[];
  /** Lines appended below the post text: link cards, quote blocks, video notice. */
  notes: string[];
  unsupported?: string;
}

const empty = (): Extracted => ({ media: [], notes: [] });

/** Renders a quoted post as a Discord blockquote. */
function quoteBlock(view: AppBskyEmbedRecord.View): string[] {
  const record = view.record;

  if (AppBskyEmbedRecord.isViewNotFound(record)) return ['> _(quoted post was deleted)_'];
  if (AppBskyEmbedRecord.isViewBlocked(record)) return ['> _(quoted post is blocked)_'];
  if (AppBskyEmbedRecord.isViewDetached(record)) return ['> _(quote was detached by its author)_'];

  if (AppBskyEmbedRecord.isViewRecord(record)) {
    const link = postLink(record.uri, record.author);
    const heading = `> **${displayName(record.author)}** (@${record.author.handle})`;
    const lines = [heading];
    const quoted = readPostRecord(record.value);
    if (quoted) {
      const body = clip(applyLinkFacets(quoted.text, quoted.facets), QUOTE_TEXT_LIMIT);
      if (body) lines.push(`> ${body}`);
    }
    if (link) lines.push(`> ${link}`);
    return lines;
  }

  // Feed generators, lists, starter packs and labellers can all be quoted.
  return ['> _(quoted a non-post record)_'];
}

/** Reads the media half of an embed. `stem` names the files. */
function extractMedia(
  embed: EmbedView | undefined,
  stem: string,
  link: string | undefined,
): Extracted {
  if (embed === undefined) return empty();

  if (AppBskyEmbedImages.isView(embed)) {
    return {
      media: embed.images.map((img, i) => cdnImage(img.fullsize, stem, i, 'image')),
      notes: [],
    };
  }

  if (AppBskyEmbedGallery.isView(embed)) {
    // Gallery allows up to 20 items — more than Discord's 10-attachment cap. The
    // publisher already splits the overflow across additional messages.
    const images = embed.items.filter((item) => AppBskyEmbedGallery.isViewImage(item));
    return {
      media: images.map((img, i) => cdnImage(img.fullsize, stem, i, 'image')),
      notes: [],
    };
  }

  if (AppBskyEmbedVideo.isView(embed)) {
    // `playlist` is an HLS .m3u8 manifest, not a file Discord can host, so the
    // video itself cannot be re-uploaded. The thumbnail plus a link is the honest
    // rendering — not `unsupported`, since nothing about the post is lost.
    const notes = [link ? `[▶ Watch video on Bluesky](${link})` : '_(video — view on Bluesky)_'];
    return {
      media: embed.thumbnail ? [cdnImage(embed.thumbnail, stem, 0, 'thumb')] : [],
      notes,
    };
  }

  if (AppBskyEmbedExternal.isView(embed)) {
    const card = embed.external;
    const title = card.title.trim() || card.uri;
    return {
      media: card.thumb ? [cdnImage(card.thumb, stem, 0, 'thumb')] : [],
      notes: [`🔗 [${escapeLinkText(clip(title, 200))}](${card.uri})`],
    };
  }

  if (AppBskyEmbedRecord.isView(embed)) {
    return { media: [], notes: quoteBlock(embed) };
  }

  if (AppBskyEmbedRecordWithMedia.isView(embed)) {
    const inner = extractMedia(embed.media, stem, link);
    return {
      media: inner.media,
      notes: [...inner.notes, ...quoteBlock(embed.record)],
      ...(inner.unsupported ? { unsupported: inner.unsupported } : {}),
    };
  }

  // Anything the AppView adds later still gets posted as a stub with a permalink
  // rather than vanishing.
  const type = embed.$type.replace(/^app\.bsky\.embed\./, '').replace(/#view$/, '');
  return { media: [], notes: [], unsupported: type || 'unknown' };
}

/**
 * Normalizes one feed item.
 *
 * `sourceId` is the *watched account's* DID, not the post author's — it is what the
 * router maps to a Discord channel, and for a repost the author differs.
 *
 * Returns undefined when the item does not carry a readable post record, which the
 * caller logs. `PostView.record` is typed as a loose bag, so this is a real branch
 * rather than defensive padding.
 */
export function normalize(
  item: AppBskyFeedDefs.FeedViewPost,
  sourceId: string,
): MirrorMessage | undefined {
  const post = item.post;
  const record = readPostRecord(post.record);
  if (!record) return undefined;

  const link = postLink(post.uri, post.author);
  const stem = (() => {
    try {
      return new AtUri(post.uri).rkey || 'post';
    } catch {
      return 'post';
    }
  })();

  const extracted = extractMedia(post.embed, stem, link);
  const notes = [...extracted.notes];

  // A repost keeps the original author as the embed author and says who boosted it,
  // matching how bsky.app itself presents one.
  const repostedBy = AppBskyFeedDefs.isReasonRepost(item.reason) ? item.reason.by : undefined;
  if (repostedBy) notes.unshift(`🔁 _Reposted by ${displayName(repostedBy)}_`);

  const body = [applyLinkFacets(record.text, record.facets), notes.join('\n')]
    .filter(Boolean)
    .join('\n\n');

  // Unix seconds. `createdAt` is what a reader means by "when was this posted";
  // `indexedAt` drives the poll watermark instead.
  const createdMs = Date.parse(record.createdAt);
  const indexedMs = Date.parse(post.indexedAt);
  const dateMs = Number.isFinite(createdMs) ? createdMs : indexedMs;

  return {
    source: 'bluesky',
    sourceId,
    // The AT-URI is globally unique. A repost is keyed separately so boosting an
    // already-mirrored post is not mistaken for a duplicate of it.
    postId: repostedBy ? `repost:${repostedBy.did}:${post.uri}` : post.uri,
    ordinal: Number.isFinite(indexedMs) ? indexedMs : 0,
    date: Math.floor((Number.isFinite(dateMs) ? dateMs : Date.now()) / 1000),
    sourceTitle: displayName(post.author),
    ...(post.author.avatar ? { sourceIconUrl: post.author.avatar } : {}),
    text: body,
    media: extracted.media,
    ...(link ? { link } : {}),
    ...(extracted.unsupported ? { unsupported: extracted.unsupported } : {}),
  };
}
