/**
 * The seam between the sources and the sink.
 *
 * `telegram/` and `bluesky/` produce `MirrorMessage` values; `discord/` consumes
 * them. Nothing under `discord/` or `mirror/` imports a source library's types, so
 * adding or swapping a source only touches that source's own directory.
 */

/** Which upstream a post came from. */
export type SourceKind = 'telegram' | 'bluesky';

/**
 * Where an attachment's bytes come from.
 *
 * The two sources fetch media in fundamentally different ways — TDLib downloads by
 * file id into its own managed directory, Bluesky serves plain HTTPS CDN URLs — so
 * the locator is a union and each source supplies a matching `MediaFetcher`.
 */
export type MediaLocator =
  | { via: 'tdlib'; fileId: number }
  | { via: 'url'; url: string };

/** A single downloadable attachment on a post. */
export interface MirrorMedia {
  kind:
    | 'photo'
    | 'video'
    | 'animation'
    | 'document'
    | 'audio'
    | 'voice'
    | 'video_note'
    | 'sticker';
  locator: MediaLocator;
  /** Size in bytes. 0 when the source does not know it up front. */
  size: number;
  /** Filename to present in Discord. Always non-empty and extension-bearing. */
  fileName: string;
  mimeType?: string;
  /** True when Discord can render this inline in an embed (jpg/png/gif/webp). */
  isImage: boolean;
}

/** A normalized post from any source, ready to be rendered into Discord. */
export interface MirrorMessage {
  source: SourceKind;
  /**
   * Stable id of the account or channel this came from.
   * Telegram: the chat id as a string. Bluesky: the author's DID.
   */
  sourceId: string;
  /**
   * Stable id of this post within its source, used as the dedup key.
   * Telegram: the TDLib message id as a string — note that is the server id shifted
   * left by 20 bits, NOT the number in a t.me link. Bluesky: the AT-URI.
   */
  postId: string;
  /**
   * Groups the parts of one logical post that arrive as separate events. Absent
   * when the post stands alone, which is always the case for Bluesky — a Bluesky
   * post carries all of its images in a single record.
   */
  albumId?: string;
  /**
   * Monotonically increasing within a source. Used *only* to order album parts,
   * which arrive out of sequence often enough to matter.
   */
  ordinal: number;
  /** Unix **seconds**. Milliseconds here would render the embed timestamp in year 57000. */
  date: number;
  /** Channel or account name, shown as the embed author. */
  sourceTitle: string;
  /** Avatar shown beside the embed author. Telegram leaves this unset. */
  sourceIconUrl?: string;
  /** Message body or media caption. May be empty. */
  text: string;
  media: MirrorMedia[];
  /** Permalink back to the original post, when one can be produced. */
  link?: string;
  /**
   * Set when the content type has no faithful Discord representation. Rendered
   * as a short italic note so posts are never silently dropped.
   */
  unsupported?: string;
}

export interface DownloadedMedia extends MirrorMedia {
  /** Absolute path to the downloaded file. */
  path: string;
}

export interface SkippedMedia extends MirrorMedia {
  /** Why the file was not uploaded, phrased for display in the embed. */
  reason: string;
}

export type MediaResult =
  | { ok: true; file: DownloadedMedia }
  | { ok: false; file: SkippedMedia };

/**
 * Fetches a post's attachments to local paths Discord can upload from.
 *
 * `render()` builds attachments from filesystem paths, never buffers or URLs, so
 * every implementation must materialize bytes on disk.
 */
export interface MediaFetcher {
  download(item: MirrorMedia, maxUploadBytes: number, timeoutMs: number): Promise<MediaResult>;
  /** Reclaims the local copy once the Discord upload has resolved. */
  cleanup(item: DownloadedMedia): Promise<void>;
}

/**
 * The high-water mark a polling source uses to know where it left off.
 *
 * Narrower than `MirrorDb` on purpose: the Bluesky source needs exactly these two
 * operations, and keeping the dependency this small makes cold-start behaviour
 * testable without a database.
 */
export interface WatermarkStore {
  getWatermark(source: SourceKind, sourceId: string): number | undefined;
  setWatermark(source: SourceKind, sourceId: string, ms: number): void;
}

/**
 * An upstream the mirror watches.
 *
 * `prime()` runs before `start()` and must prove the source is usable — for
 * Telegram that means loading the chat list (without it TDLib delivers no updates
 * at all), for Bluesky that means resolving each handle to a DID.
 */
export interface MirrorSource {
  readonly kind: SourceKind;
  prime(): Promise<void>;
  onMessage(handler: (message: MirrorMessage) => void): void;
  start(): void;
  close(): Promise<void>;
}

interface RouteBase {
  label: string;
  discordChannelId: string;
}

export interface TelegramRoute extends RouteBase {
  source: 'telegram';
  /** Channels are -100-prefixed negatives; bot/user DMs are plain positives. */
  telegramChatId: number;
  /**
   * Also mirror messages the logged-in account itself sent to this chat. Off by
   * default — a channel mirror wants what other people post. Turning it on is what
   * makes a DM route read as a two-sided conversation rather than half of one.
   */
  includeOutgoing: boolean;
}

/** Which slice of an author's feed to mirror. See app.bsky.feed.getAuthorFeed. */
export type BlueskyFilter =
  | 'posts_and_author_threads'
  | 'posts_no_replies'
  | 'posts_with_replies';

export interface BlueskyRoute extends RouteBase {
  source: 'bluesky';
  /** Handle or DID, e.g. "ingress.com" or "did:plc:...". */
  actor: string;
  filter: BlueskyFilter;
  includeReposts: boolean;
  /**
   * How many recent posts to mirror on a cold start, newest-first. Everything
   * older is marked seen silently. 0 means mirror nothing that already exists.
   */
  seedCount: number;
}

export type Route = TelegramRoute | BlueskyRoute;

/** All the Discord layer needs to know about a route. */
export type RouteTarget = Pick<Route, 'label' | 'discordChannelId'>;
