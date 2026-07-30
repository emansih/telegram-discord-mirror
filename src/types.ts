/**
 * The seam between the two halves of the bot.
 *
 * `telegram/` produces `MirrorMessage` values; `discord/` consumes them. Nothing
 * under `discord/` imports TDLib types, so swapping the Telegram client for a
 * different MTProto library would only touch `telegram/`.
 */

/** A single downloadable attachment on a Telegram post. */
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
  /** TDLib file id, passed to `downloadFile`. */
  fileId: number;
  /** Size in bytes. 0 when TDLib does not know it up front. */
  size: number;
  /** Filename to present in Discord. Always non-empty and extension-bearing. */
  fileName: string;
  mimeType?: string;
  /** True when Discord can render this inline in an embed (jpg/png/gif/webp). */
  isImage: boolean;
}

/** A normalized Telegram post, ready to be rendered into Discord. */
export interface MirrorMessage {
  tgChatId: number;
  /**
   * TDLib message id. Note this is the server id shifted left by 20 bits — it is
   * NOT the number that appears in a t.me link. Use `link` for that.
   */
  tgMessageId: number;
  /** `media_album_id` as a string; '0' when the post is not part of an album. */
  albumId: string;
  /** Unix seconds, from Telegram. */
  date: number;
  /** Channel title, shown as the embed author. */
  sourceTitle: string;
  /** Message body or media caption. May be empty. */
  text: string;
  media: MirrorMedia[];
  /** t.me permalink, when TDLib can produce one. */
  link?: string;
  /**
   * Set when the content type has no faithful Discord representation. Rendered
   * as a short italic note so posts are never silently dropped.
   */
  unsupported?: string;
}

export interface Route {
  label: string;
  telegramChatId: number;
  discordChannelId: string;
}
