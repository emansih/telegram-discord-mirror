import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type * as Td from 'tdlib-types';
import { formatText, normalize } from '../src/telegram/normalize.js';

/**
 * Regression cover for the Telegram side of the generalized seam.
 *
 * The shapes here follow TDLib's real message structures. They exist mainly to
 * prove that widening `MirrorMessage` for Bluesky did not change what Telegram
 * produces.
 */

const CHAT_ID = -1001234567890;
const MESSAGE_ID = 8388608; // a real TDLib id: server id 8 shifted left 20 bits

function file(id: number, size = 1234): Td.file {
  return {
    _: 'file',
    id,
    size,
    expected_size: size,
    local: {} as Td.localFile,
    remote: {} as Td.remoteFile,
  } as Td.file;
}

function message(content: Td.MessageContent, over: Partial<Td.message> = {}): Td.message {
  return {
    _: 'message',
    id: MESSAGE_ID,
    chat_id: CHAT_ID,
    date: 1_770_000_000,
    media_album_id: '0',
    is_outgoing: false,
    content,
    ...over,
  } as Td.message;
}

const text = (s: string): Td.formattedText => ({ _: 'formattedText', text: s, entities: [] });

describe('telegram normalize', () => {
  it('maps identity onto the generic fields', () => {
    const out = normalize(message({ _: 'messageText', text: text('hi') } as Td.MessageContent), 'Chan', 'https://t.me/c/1');
    assert.equal(out.source, 'telegram');
    assert.equal(out.sourceId, String(CHAT_ID));
    assert.equal(out.postId, String(MESSAGE_ID));
    assert.equal(out.ordinal, MESSAGE_ID);
    assert.equal(out.date, 1_770_000_000);
    assert.equal(out.sourceTitle, 'Chan');
    assert.equal(out.link, 'https://t.me/c/1');
    assert.equal(out.text, 'hi');
  });

  it('translates media_album_id "0" into an absent albumId', () => {
    // '0' is TDLib's "not in an album"; the seam expresses that as absence, and the
    // album collector keys off truthiness.
    const out = normalize(message({ _: 'messageText', text: text('x') } as Td.MessageContent), 'Chan', undefined);
    assert.equal(out.albumId, undefined);
    assert.ok(!('albumId' in out) || out.albumId === undefined);
  });

  it('keeps a real album id', () => {
    const out = normalize(
      message({ _: 'messageText', text: text('x') } as Td.MessageContent, { media_album_id: '123456' }),
      'Chan',
      undefined,
    );
    assert.equal(out.albumId, '123456');
  });

  it('omits link entirely when TDLib cannot produce one', () => {
    // Bot DMs have no permalink; the embed author must then carry no url.
    const out = normalize(message({ _: 'messageText', text: text('x') } as Td.MessageContent), 'Bot', undefined);
    assert.equal(out.link, undefined);
  });

  it('flattens a messageRichMessage instead of flagging it unsupported', () => {
    const content = {
      _: 'messageRichMessage',
      message: {
        _: 'richMessage',
        is_rtl: false,
        is_full: true,
        blocks: [{ _: 'pageBlockParagraph', text: { _: 'richTextPlain', text: 'rich body' } }],
      },
    } as unknown as Td.MessageContent;
    const out = normalize(message(content), 'Chan', undefined);
    assert.equal(out.text, 'rich body');
    assert.equal(out.unsupported, undefined);
  });

  it('never sets a source icon', () => {
    const out = normalize(message({ _: 'messageText', text: text('x') } as Td.MessageContent), 'Chan', undefined);
    assert.equal(out.sourceIconUrl, undefined);
  });

  it('extracts the largest photo size and a tdlib locator', () => {
    const content = {
      _: 'messagePhoto',
      caption: text('a caption'),
      photo: {
        _: 'photo',
        sizes: [
          { _: 'photoSize', width: 90, height: 90, photo: file(1) },
          { _: 'photoSize', width: 1280, height: 720, photo: file(2) },
          { _: 'photoSize', width: 320, height: 240, photo: file(3) },
        ],
      },
    } as unknown as Td.MessageContent;

    const out = normalize(message(content), 'Chan', undefined);
    assert.equal(out.text, 'a caption');
    assert.equal(out.media.length, 1);
    assert.deepEqual(out.media[0]!.locator, { via: 'tdlib', fileId: 2 });
    assert.equal(out.media[0]!.isImage, true);
    assert.equal(out.media[0]!.fileName, `photo_${MESSAGE_ID}.jpg`);
  });

  it('sanitizes a hostile document filename', () => {
    const content = {
      _: 'messageDocument',
      caption: text(''),
      document: {
        _: 'document',
        file_name: 'quarterly report (final).pdf',
        mime_type: 'application/pdf',
        document: file(9),
      },
    } as unknown as Td.MessageContent;

    const out = normalize(message(content), 'Chan', undefined);
    assert.equal(out.media[0]!.fileName, 'quarterly_report_final_.pdf');
    assert.equal(out.media[0]!.isImage, false);
  });

  it('uses expected_size when size is still unknown', () => {
    const content = {
      _: 'messageVideo',
      caption: text(''),
      video: {
        _: 'video',
        file_name: 'clip.mp4',
        mime_type: 'video/mp4',
        video: { ...file(4, 0), expected_size: 4096 },
      },
    } as unknown as Td.MessageContent;

    assert.equal(normalize(message(content), 'Chan', undefined).media[0]!.size, 4096);
  });

  it('renders a poll as text, since Discord has no equivalent', () => {
    const content = {
      _: 'messagePoll',
      poll: {
        _: 'poll',
        question: text('Best mod?'),
        options: [{ _: 'pollOption', text: text('Heatsink') }, { _: 'pollOption', text: text('Shield') }],
      },
    } as unknown as Td.MessageContent;

    const out = normalize(message(content), 'Chan', undefined);
    assert.match(out.text, /📊 \*\*Best mod\?\*\*/);
    assert.match(out.text, /• Heatsink/);
    assert.equal(out.unsupported, undefined);
  });

  it('flags an unknown content type instead of dropping the post', () => {
    const out = normalize(message({ _: 'messageGiveaway' } as Td.MessageContent), 'Chan', 'https://t.me/c/1');
    assert.equal(out.unsupported, 'Giveaway');
    assert.equal(out.text, '');
    assert.equal(out.media.length, 0);
    // The permalink is what makes the stub useful.
    assert.equal(out.link, 'https://t.me/c/1');
  });

  it('surfaces a sticker emoji so the post still carries meaning', () => {
    const content = {
      _: 'messageSticker',
      sticker: {
        _: 'sticker',
        emoji: '🎉',
        format: { _: 'stickerFormatTgs' },
        sticker: file(5),
      },
    } as unknown as Td.MessageContent;

    const out = normalize(message(content), 'Chan', undefined);
    assert.equal(out.text, '🎉 (sticker)');
    // .tgs is Lottie JSON, so it must not be advertised as a renderable image.
    assert.equal(out.media[0]!.isImage, false);
    assert.match(out.media[0]!.fileName, /\.tgs$/);
  });
});

describe('formatText', () => {
  it('returns plain text and tolerates undefined', () => {
    // Deliberately a stub: entity -> markdown conversion was declined.
    assert.equal(formatText(text('hello')), 'hello');
    assert.equal(formatText(undefined), '');
  });
});
