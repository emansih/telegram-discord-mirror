import type * as Td from 'tdlib-types';
import { looksLikeImage, sanitizeFileName } from '../media.js';
import type { MirrorMedia, MirrorMessage } from '../types.js';
import { collectMediaBlocks, richMessageToText } from './richMessage.js';

/**
 * Converts a TDLib message into the library-agnostic `MirrorMessage` the Discord
 * side consumes.
 */

/**
 * Telegram carries formatting as a separate `entities` array alongside the plain
 * text. Entity -> Discord-markdown conversion was out of scope, so the plain
 * string is used verbatim. This is the single place to add that conversion later:
 * walk `ft.entities` and wrap the corresponding UTF-16 ranges of `ft.text`.
 */
export function formatText(ft: Td.formattedText | undefined): string {
  return ft?.text ?? '';
}

function media(
  kind: MirrorMedia['kind'],
  file: Td.file,
  fileName: string,
  mimeType: string | undefined,
): MirrorMedia {
  return {
    kind,
    locator: { via: 'tdlib', fileId: file.id },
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

/**
 * Turns the photo/video/animation blocks of a rich message (top level, and inside
 * collage, slideshow or cover blocks) into attachments. A block with no file (e.g.
 * a null photo) is left out of `extracted` so it keeps its text placeholder.
 * Attachment count is not capped here: `render()` splits across messages at 10.
 */
function richMessageMedia(
  message: Td.richMessage,
  messageId: number,
): { attachments: MirrorMedia[]; extracted: Set<Td.PageBlock> } {
  const attachments: MirrorMedia[] = [];
  const extracted = new Set<Td.PageBlock>();
  const used = new Set<string>();
  // attachment://<name> must be unique within a message.
  const unique = (name: string): string => {
    let candidate = name;
    for (let n = 2; used.has(candidate); n++) candidate = `${n}_${name}`;
    used.add(candidate);
    return candidate;
  };

  for (const block of collectMediaBlocks(message.blocks ?? [])) {
    switch (block._) {
      case 'pageBlockPhoto': {
        const size = block.photo ? largestPhotoSize(block.photo) : undefined;
        if (!size) break;
        attachments.push(
          media('photo', size.photo, unique(`photo_${messageId}.jpg`), 'image/jpeg'),
        );
        extracted.add(block);
        break;
      }
      case 'pageBlockVideo': {
        if (!block.video) break;
        attachments.push(
          media(
            'video',
            block.video.video,
            unique(sanitizeFileName(block.video.file_name, 'mp4', messageId)),
            block.video.mime_type,
          ),
        );
        extracted.add(block);
        break;
      }
      case 'pageBlockAnimation': {
        if (!block.animation) break;
        attachments.push(
          media(
            'animation',
            block.animation.animation,
            unique(sanitizeFileName(block.animation.file_name, 'gif', messageId)),
            block.animation.mime_type,
          ),
        );
        extracted.add(block);
        break;
      }
    }
  }
  return { attachments, extracted };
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

    case 'messageRichMessage': {
      // Telegram's rich/community editor: a PageBlock tree rather than formattedText.
      // `is_full === false` means TDLib sent a truncated copy (getFullRichMessage is
      // not called); mark it so the cut is visible.
      const { attachments, extracted } = richMessageMedia(content.message, messageId);
      const body = richMessageToText(content.message, extracted);
      if (!body && attachments.length === 0) {
        return { text: '', media: [], unsupported: 'RichMessage' };
      }
      const text = body && !content.message.is_full ? `${body}\n…` : body;
      return { text, media: attachments };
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
    source: 'telegram',
    sourceId: String(message.chat_id),
    postId: String(message.id),
    // TDLib uses the string '0' for "not part of an album"; the seam uses absence.
    ...(message.media_album_id !== '0' ? { albumId: message.media_album_id } : {}),
    ordinal: message.id,
    date: message.date,
    sourceTitle,
    text,
    media: attachments,
    ...(link ? { link } : {}),
    ...(unsupported ? { unsupported } : {}),
  };
}
