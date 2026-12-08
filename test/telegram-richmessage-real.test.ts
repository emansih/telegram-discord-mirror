import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type * as Td from 'tdlib-types';
import { render } from '../src/discord/publisher.js';
import { normalize } from '../src/telegram/normalize.js';
import { displayWidth } from '../src/telegram/richMessage.js';
import type { DownloadedMedia, MirrorMessage } from '../src/types.js';
import { IUENG_7485, RGNN_9174 } from './fixtures/rich-messages.js';

/** Real captured `messageRichMessage` contents (see fixtures/rich-messages.ts). */

type Fixture = typeof RGNN_9174;

function toMessage(f: Fixture): Td.message {
  return {
    _: 'message',
    id: f.id,
    chat_id: f.chatId,
    date: f.date,
    media_album_id: '0',
    is_outgoing: false,
    content: f.content,
  } as Td.message;
}

/** Stands in for the fetcher: the extracted photo as if it had been downloaded. */
function asDownloaded(message: MirrorMessage): DownloadedMedia {
  const m = message.media[0]!;
  return { ...m, path: `/tmp/${m.fileName}` };
}

const norm = (f: Fixture): MirrorMessage => normalize(toMessage(f), 'Chan', 'https://t.me/c/1/2');

/** Lines inside the first fenced block. */
function fencedLines(text: string): string[] {
  const lines = text.split('\n');
  const start = lines.indexOf('```');
  const end = lines.indexOf('```', start + 1);
  assert.ok(start >= 0 && end > start, 'expected a closed fence');
  return lines.slice(start + 1, end);
}

const fences = (s: string): number => s.split('\n').filter((l) => /^```/.test(l)).length;

describe('real post: RGNNticker/9174', () => {
  const out = norm(RGNN_9174);

  it('flattens to text, with no unsupported marker', () => {
    assert.equal(out.unsupported, undefined);
    assert.ok(out.text.includes('Cygnus Global Deploy is almost here'));
    assert.ok(out.text.includes('Earn Cygnus Reso Points by performing following actions:'));
  });

  it('renders the points table as an aligned fenced block with a header rule', () => {
    const rows = fencedLines(out.text);
    assert.equal(fences(out.text), 2);
    assert.equal(rows.length, 9); // header + rule + 7 rows
    assert.match(rows[1] ?? '', /^-+-\|-+$/);
    assert.ok((rows[0] ?? '').includes('Points'));
    assert.ok((rows[2] ?? '').includes("Destroying opponent's resonator (even Machina"));
    assert.ok((rows[8] ?? '').includes('4+ distinct reso owners'));
    const firstCol = rows.filter((_, i) => i !== 1).map((r) => displayWidth(r.split(' | ')[0] ?? ''));
    assert.equal(new Set(firstCol).size, 1);
  });

  it('keeps the closing paragraph with its link and hashtags', () => {
    assert.ok(out.text.includes('[Read the full rules here...](https://www.ingress.com/news/2026-cygnus-globaldeploy)'));
    assert.ok(out.text.includes('#CygnusGlobalDeploy #DeployBlue #ResistanceUnited'));
    assert.ok(out.text.trimEnd().endsWith('#TogetherWeStand'));
  });

  it('extracts the header photo as the largest size and drops the placeholder', () => {
    assert.equal(out.media.length, 1);
    assert.deepEqual(out.media[0]?.locator, { via: 'tdlib', fileId: 4002 });
    assert.equal(out.media[0]?.isImage, true);
    assert.equal(out.media[0]?.fileName, `photo_${RGNN_9174.id}.jpg`);
    assert.ok(!out.text.includes('[photo]'));
  });

  it('renders as one message: content with a balanced table, plus embed and image', () => {
    const messages = render({ message: out, downloaded: [asDownloaded(out)], skipped: [], maxUploadBytes: 10_000_000 });
    assert.equal(messages.length, 1);
    const m = messages[0]!;
    assert.ok((m.content ?? '').length <= 2000);
    assert.equal(fences(m.content ?? ''), 2);
    assert.equal(m.embeds.length, 1);
    assert.equal(m.embeds[0]?.data.description, undefined);
    assert.equal(m.embeds[0]?.data.image?.url, `attachment://photo_${RGNN_9174.id}.jpg`);
    assert.equal(m.files.length, 1);
    assert.deepEqual(m.allowedMentions.parse, []);
    // The link in the body is wrapped so Discord does not unfurl a second preview.
    assert.ok((m.content ?? '').includes('(<https://www.ingress.com/news/2026-cygnus-globaldeploy>)'));
  });
});

describe('real post: IUENG/7485', () => {
  const out = norm(IUENG_7485);

  it('flattens to text, with no unsupported marker', () => {
    assert.equal(out.unsupported, undefined);
    assert.ok(out.text.startsWith('Cygnus Shard Storms Result - Day 3/3\n\n```'));
  });

  it('keeps every row in order with a header rule', () => {
    const rows = fencedLines(out.text);
    assert.equal(rows.length, 9);
    assert.match(rows[1] ?? '', /^-+-\|-+-\|-+$/);
    const order = ['Shard Site', 'Perth', 'Putrajaya', 'Innsbruck', 'Málaga', 'Concepción', 'North Vancouver', 'TOTAL'];
    const data = rows.filter((_, i) => i !== 1);
    order.forEach((name, i) => assert.ok((data[i] ?? '').includes(name), `${name} at row ${i}`));
  });

  it('aligns every row even with emoji cells', () => {
    const data = fencedLines(out.text).filter((_, i) => i !== 1);
    // The last column is trimmed, but the first two are padded to a common width.
    for (const col of [0, 1]) {
      const widths = data.map((r) => displayWidth(r.split(' | ')[col] ?? ''));
      assert.equal(new Set(widths).size, 1, `column ${col} widths ${widths.join(',')}`);
    }
  });

  it('shows corrected scores as overstruck old values', () => {
    const rows = fencedLines(out.text);
    const chile = rows.find((r) => r.includes('Concepción')) ?? '';
    const total = rows.find((r) => r.includes('TOTAL')) ?? '';
    assert.ok(chile.includes('2̶5̶ 20'));
    assert.ok(total.includes('1̶7̶0̶ 165'));
  });

  it('keeps the trailing paragraphs, link and mention', () => {
    assert.ok(out.text.includes('closes the gap in the Season score!'));
    assert.ok(out.text.includes('Source: https://ingress.com/news/2026-cygnus-results'));
    assert.ok(out.text.trimEnd().endsWith('@IUENG'));
  });

  it('extracts the header photo', () => {
    assert.equal(out.media.length, 1);
    assert.deepEqual(out.media[0]?.locator, { via: 'tdlib', fileId: 4610 });
    assert.ok(!out.text.includes('[photo]'));
  });

  it('renders as one message: content with a balanced table, plus embed and image', () => {
    const messages = render({ message: out, downloaded: [asDownloaded(out)], skipped: [], maxUploadBytes: 10_000_000 });
    assert.equal(messages.length, 1);
    const m = messages[0]!;
    assert.ok((m.content ?? '').length <= 2000);
    assert.equal(fences(m.content ?? ''), 2);
    assert.equal(m.embeds[0]?.data.description, undefined);
    assert.equal(m.files.length, 1);
    assert.ok((m.content ?? '').includes('Source: <https://ingress.com/news/2026-cygnus-results>'));
  });
});
