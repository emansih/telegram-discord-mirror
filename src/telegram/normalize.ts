import type * as Td from 'tdlib-types';
import type { MirrorMedia, MirrorMessage } from '../types.js';

/**
 * Converts a TDLib message into the library-agnostic `MirrorMessage` the Discord
 * side consumes.
 */

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp']);

/**
 * Telegram carries formatting as a separate `entities` array alongside the plain
 * text. Entity -> Discord-markdown conversion was out of scope, so the plain
 * string is used verbatim. This is the single place to add that conversion later:
 * walk `ft.entities` and wrap the corresponding UTF-16 ranges of `ft.text`.
 */
export function formatText(ft: Td.formattedText | undefined): string {
  return ft?.text ?? '';
}

const MAX_FILENAME_LENGTH = 100;

/**
 * Produces a filename safe to embed in an `attachment://` URL.
 *
 * The publisher references the first image as `attachment://<name>`, and Discord
 * matches that against the uploaded attachment literally — so a space or a
 * non-ASCII character in a Telegram filename would silently break the inline
 * preview. Restricting to a URL-safe charset avoids the whole class of problem.
 */
function sanitizeFileName(name: string, fallbackExt: string, messageId: number): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._-]+/, '');

  if (!cleaned || cleaned === '.' || cleaned === '..') return `${messageId}.${fallbackExt}`;
  if (cleaned.length <= MAX_FILENAME_LENGTH) return cleaned;

  // Truncate the stem rather than the extension, so the file still opens.
  const dot = cleaned.lastIndexOf('.');
  if (dot <= 0) return cleaned.slice(0, MAX_FILENAME_LENGTH);
  const ext = cleaned.slice(dot, dot + 12);
  return cleaned.slice(0, MAX_FILENAME_LENGTH - ext.length) + ext;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function looksLikeImage(fileName: string, mimeType?: string): boolean {
  if (mimeType?.startsWith('image/')) {
    // Discord cannot render SVG inline, and animated stickers are Lottie JSON.
    return !mimeType.includes('svg');
  }
  return IMAGE_EXTENSIONS.has(extensionOf(fileName));
}

function media(
  kind: MirrorMedia['kind'],
  file: Td.file,
  fileName: string,
  mimeType: string | undefined,
): MirrorMedia {
  return {
    kind,
    fileId: file.id,
    // `size` is 0 when TDLib does not know it yet; `expected_size` is the estimate.
    size: file.size || file.expected_size || 0,
    fileName,
    ...(mimeType ? { mimeType } : {}),
    isImage: looksLikeImage(fileName, mimeType),
  };
}

/** Telegram sends several rescaled copies; pick the highest-resolution one. */
function largestPhotoSize(photo: Td.photo): Td.photoSize | undefined {
  let best: Td.photoSize | undefined;
  for (const size of photo.sizes) {
    if (!best || size.width * size.height > best.width * best.height) best = size;
  }
  return best;
}

function stickerExtension(format: Td.StickerFormat): string {
  switch (format._) {
    case 'stickerFormatWebm':
      return 'webm';
    case 'stickerFormatTgs':
      return 'tgs';
    default:
      return 'webp';
  }
}

interface Extracted {
  text: string;
  media: MirrorMedia[];
  unsupported?: string;
}

function extract(content: Td.MessageContent, messageId: number): Extracted {
  switch (content._) {
    case 'messageText':
      return { text: formatText(content.text), media: [] };

    case 'messagePhoto': {
      const size = largestPhotoSize(content.photo);
      return {
        text: formatText(content.caption),
        media: size
          ? [media('photo', size.photo, `photo_${messageId}.jpg`, 'image/jpeg')]
          : [],
      };
    }

    case 'messageVideo':
      return {
        text: formatText(content.caption),
        media: [
          media(
            'video',
            content.video.video,
            sanitizeFileName(content.video.file_name, 'mp4', messageId),
            content.video.mime_type,
          ),
        ],
      };

    case 'messageAnimation':
      return {
        text: formatText(content.caption),
        media: [
          media(
            'animation',
            content.animation.animation,
            sanitizeFileName(content.animation.file_name, 'gif', messageId),
            content.animation.mime_type,
          ),
        ],
      };

    case 'messageDocument':
      return {
        text: formatText(content.caption),
        media: [
          media(
            'document',
            content.document.document,
            sanitizeFileName(content.document.file_name, 'bin', messageId),
            content.document.mime_type,
          ),
        ],
      };

    case 'messageAudio':
      return {
        text: formatText(content.caption),
        media: [
          media(
            'audio',
            content.audio.audio,
            sanitizeFileName(content.audio.file_name, 'mp3', messageId),
            content.audio.mime_type,
          ),
        ],
      };

    case 'messageVoiceNote':
      return {
        text: formatText(content.caption),
        media: [
          media(
            'voice',
            content.voice_note.voice,
            `voice_${messageId}.ogg`,
            content.voice_note.mime_type,
          ),
        ],
      };

    case 'messageVideoNote':
      return {
        text: '',
        media: [media('video_note', content.video_note.video, `video_note_${messageId}.mp4`, 'video/mp4')],
      };

    case 'messageSticker': {
      const ext = stickerExtension(content.sticker.format);
      const emoji = content.sticker.emoji;
      return {
        // .tgs is Lottie JSON, which Discord cannot render — surface the emoji so
        // the post still carries meaning.
        text: emoji ? `${emoji} (sticker)` : '(sticker)',
        media: [
          media(
            'sticker',
            content.sticker.sticker,
            `sticker_${messageId}.${ext}`,
            ext === 'webp' ? 'image/webp' : undefined,
          ),
        ],
      };
    }

    case 'messagePoll': {
      const question = formatText(content.poll.question);
      const options = content.poll.options
        .map((o) => `• ${formatText(o.text)}`)
        .join('\n');
      const description = formatText(content.description);
      const body = [`📊 **${question}**`, options, description].filter(Boolean).join('\n');
      return { text: body, media: [] };
    }

    default:
      // Every other content type (locations, invoices, service messages, giveaways,
      // …) still gets posted as a stub with a permalink rather than vanishing.
      return {
        text: '',
        media: [],
        unsupported: content._.replace(/^message/, ''),
      };
  }
}

export function normalize(
  message: Td.message,
  sourceTitle: string,
  link: string | undefined,
): MirrorMessage {
  const { text, media: attachments, unsupported } = extract(message.content, message.id);
  return {
    tgChatId: message.chat_id,
    tgMessageId: message.id,
    albumId: message.media_album_id,
    date: message.date,
    sourceTitle,
    text,
    media: attachments,
    ...(link ? { link } : {}),
    ...(unsupported ? { unsupported } : {}),
  };
}
