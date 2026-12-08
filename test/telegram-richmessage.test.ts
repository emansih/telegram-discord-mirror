import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type * as Td from 'tdlib-types';
import { normalize } from '../src/telegram/normalize.js';
import {
  displayWidth,
  renderTable,
  richMessageToText,
  richTextToString,
} from '../src/telegram/richMessage.js';

/**
 * Synthetic fixtures built from the TDLib 1.8.71 type definitions. They were not
 * captured from real posts: fetching those over TDLib risks AUTH_KEY_DUPLICATED
 * against the production session.
 */

const plain = (text: string): Td.RichText => ({ _: 'richTextPlain', text }) as Td.RichText;
const texts = (...t: Td.RichText[]): Td.RichText => ({ _: 'richTexts', texts: t }) as Td.RichText;
const boldT = (t: Td.RichText): Td.RichText => ({ _: 'richTextBold', text: t }) as Td.RichText;
const url = (t: Td.RichText, u: string): Td.RichText =>
  ({ _: 'richTextUrl', text: t, url: u, is_cached: false }) as Td.RichText;

const L = { _: 'pageBlockHorizontalAlignmentLeft' } as Td.PageBlockHorizontalAlignment;
const R = { _: 'pageBlockHorizontalAlignmentRight' } as Td.PageBlockHorizontalAlignment;
const C = { _: 'pageBlockHorizontalAlignmentCenter' } as Td.PageBlockHorizontalAlignment;

interface CellOpts {
  header?: boolean;
  colspan?: number;
  rowspan?: number;
  align?: Td.PageBlockHorizontalAlignment;
}
function cell(text: string | null, o: CellOpts = {}): Td.pageBlockTableCell {
  return {
    _: 'pageBlockTableCell',
    ...(text === null ? {} : { text: plain(text) }),
    is_header: o.header ?? false,
    colspan: o.colspan ?? 1,
    rowspan: o.rowspan ?? 1,
    align: o.align ?? L,
    valign: { _: 'pageBlockVerticalAlignmentTop' },
  } as Td.pageBlockTableCell;
}
function table(rows: Td.pageBlockTableCell[][], caption?: string): Td.PageBlock {
  return {
    _: 'pageBlockTable',
    ...(caption ? { caption: plain(caption) } : {}),
    cells: rows,
    is_bordered: true,
    is_striped: false,
    is_compact: false,
  } as Td.PageBlock;
}
const para = (t: Td.RichText): Td.PageBlock => ({ _: 'pageBlockParagraph', text: t }) as Td.PageBlock;
const rich = (blocks: Td.PageBlock[], is_full = true): Td.richMessage =>
  ({ _: 'richMessage', blocks, is_rtl: false, is_full }) as Td.richMessage;

describe('richTextToString', () => {
  it('flattens nested richTexts and renders links', () => {
    const rt = texts(plain('See '), boldT(url(plain('docs'), 'https://x.test/a')), plain(' now'));
    assert.equal(richTextToString(rt), 'See [docs](https://x.test/a) now');
  });

  it('uses the bare text or url when they are the same or one is missing', () => {
    assert.equal(richTextToString(url(plain('https://x.test'), 'https://x.test')), 'https://x.test');
    assert.equal(richTextToString(url(plain('label'), '')), 'label');
    assert.equal(richTextToString(url(plain(''), 'https://x.test')), 'https://x.test');
  });

  it('never throws on an unknown variant', () => {
    const odd = { _: 'richTextFromTheFuture', text: plain('kept') } as unknown as Td.RichText;
    assert.equal(richTextToString(odd), 'kept');
    const empty = { _: 'richTextOther' } as unknown as Td.RichText;
    assert.equal(richTextToString(empty), '');
  });
});

describe('richMessageToText', () => {
  it('renders a paragraph', () => {
    assert.equal(richMessageToText(rich([para(plain('hello'))])), 'hello');
  });

  it('renders a header-row table with alignment', () => {
    const out = richMessageToText(
      rich([
        table(
          [
            [cell('Name', { header: true }), cell('Qty', { header: true, align: R }), cell('Mid', { header: true, align: C })],
            [cell('apple'), cell('3', { align: R }), cell('x', { align: C })],
            [cell('kiwi'), cell('12', { align: R }), cell('yyy', { align: C })],
          ],
          'Fruit',
        ),
      ]),
    );
    assert.equal(
      out,
      ['**Fruit**', '```', 'Name  | Qty | Mid', '------|-----|----', 'apple |   3 |  x', 'kiwi  |  12 | yyy', '```'].join('\n'),
    );
  });

  it('handles colspan, rowspan and null cells', () => {
    const out = richMessageToText(
      rich([
        table([
          [cell('A', { header: true, colspan: 2 }), cell('B', { header: true })],
          [cell('x', { rowspan: 2 }), cell('y'), cell(null)],
          [cell('z'), cell('w')],
        ]),
      ]),
    );
    assert.equal(out, ['```', 'A     | B', '--|---|--', 'x | y |', '  | z | w', '```'].join('\n'));
  });

  it('survives absurd spans', () => {
    const out = richMessageToText(rich([table([[cell('a', { colspan: 1e9, rowspan: 1e9 })]])]));
    assert.equal(out, '```\na\n```'); // span clamped to 64 columns; trailing padding trimmed
  });

  it('neutralises ``` inside a cell', () => {
    const out = richMessageToText(rich([table([[cell('a ``` b'), cell('c')]])]));
    const lines = out.split('\n');
    assert.equal(lines[0], '```');
    assert.equal(lines[lines.length - 1], '```');
    assert.equal(lines.filter((l) => l.includes('```')).length, 2);
  });

  it('truncates an oversized table inside the fence', () => {
    const rows = Array.from({ length: 600 }, (_, i) => [cell(`row ${i}`), cell('value value value')]);
    const out = richMessageToText(rich([table(rows)]));
    assert.ok(out.length <= 4000, `length ${out.length}`);
    assert.ok(out.endsWith('```'));
    assert.match(out, /…\(\d+ more rows\)\n```$/);
  });

  it('falls back to unfenced pipe rows when a row is too wide', () => {
    const wide = 'w'.repeat(70);
    const out = richMessageToText(rich([table([[cell(wide), cell(wide)], [cell('a'), cell('b')]])]));
    assert.ok(!out.includes('```'));
    assert.equal(out, `${wide} | ${wide}\na | b`);
  });

  it('renders lists, quotes and preformatted text', () => {
    const list = {
      _: 'pageBlockList',
      items: [
        { _: 'pageBlockListItem', label: '1.', blocks: [para(plain('one'))], has_checkbox: false, is_checked: false, value: 1, type: '1' },
        { _: 'pageBlockListItem', label: '', blocks: [para(plain('todo'))], has_checkbox: true, is_checked: false, value: 0, type: '' },
        { _: 'pageBlockListItem', label: '', blocks: [para(plain('done'))], has_checkbox: true, is_checked: true, value: 0, type: '' },
        { _: 'pageBlockListItem', label: '', blocks: [para(plain('dot'))], has_checkbox: false, is_checked: false, value: 0, type: '' },
      ],
    } as Td.PageBlock;
    const quote = { _: 'pageBlockBlockQuote', blocks: [para(plain('wise')), para(plain('words'))], credit: plain('Sage') } as Td.PageBlock;
    const pre = { _: 'pageBlockPreformatted', text: plain('let x = 1;\n'), language: 'ts' } as Td.PageBlock;
    const header = { _: 'pageBlockHeader', header: plain('Title') } as Td.PageBlock;
    const out = richMessageToText(rich([header, list, quote, pre]));
    assert.equal(
      out,
      ['**Title**', '', '1. one\n[ ] todo\n[x] done\n• dot', '', '> wise\n>\n> words\n> — Sage', '', '```ts\nlet x = 1;\n```'].join('\n'),
    );
  });

  it('caps an oversized preformatted block under the embed limit', () => {
    const big = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join('\n');
    const out = richMessageToText(rich([{ _: 'pageBlockPreformatted', text: plain(big), language: '' } as Td.PageBlock]));
    assert.ok(out.length <= 4000);
    assert.match(out, /…\(\d+ more lines\)\n```$/);
  });

  it('skips an unknown block type without throwing', () => {
    const odd = { _: 'pageBlockFromTheFuture' } as unknown as Td.PageBlock;
    assert.equal(richMessageToText(rich([odd, para(plain('after'))])), 'after');
  });
});

describe('telegram normalize: messageRichMessage', () => {
  const wrap = (msg: Td.richMessage): Td.message =>
    ({
      _: 'message',
      id: 8388608,
      chat_id: -1001234567890,
      date: 1_770_000_000,
      media_album_id: '0',
      is_outgoing: false,
      content: { _: 'messageRichMessage', message: msg },
    }) as Td.message;

  it('produces text and no unsupported marker', () => {
    const out = normalize(wrap(rich([para(plain('hi'))])), 'Chan', undefined);
    assert.equal(out.text, 'hi');
    assert.equal(out.unsupported, undefined);
    assert.deepEqual(out.media, []);
  });

  it('falls back to unsupported when nothing renders', () => {
    const out = normalize(wrap(rich([{ _: 'pageBlockUnsupported' } as Td.PageBlock])), 'Chan', undefined);
    assert.equal(out.unsupported, 'RichMessage');
    assert.equal(out.text, '');
  });

  it('marks a truncated message (is_full false)', () => {
    const out = normalize(wrap(rich([para(plain('part'))], false)), 'Chan', undefined);
    assert.equal(out.text, 'part\n…');
  });

  it('does not mark a full message that contains a table', () => {
    const out = normalize(wrap(rich([table([[cell('a'), cell('b')]])], true)), 'Chan', undefined);
    assert.equal(out.text, '```\na | b\n```');
  });
});

const fenceCount = (s: string): number => s.split('\n').filter((l) => /^\s*(?:>\s?)*```/.test(l)).length;
const maxFenceBody = (s: string): number => {
  let max = 0;
  let cur = 0;
  let inside = false;
  for (const line of s.split('\n')) {
    if (/^\s*(?:>\s?)*```/.test(line)) {
      if (inside) max = Math.max(max, cur);
      inside = !inside;
      cur = 0;
    } else if (inside) cur += line.length + 1;
  }
  return max;
};
const bigPre = (n: number): Td.PageBlock =>
  ({
    _: 'pageBlockPreformatted',
    text: plain(Array.from({ length: n }, (_, i) => `line number ${i}`).join('\n')),
    language: '',
  }) as Td.PageBlock;
const bigTable = (n: number): Td.PageBlock =>
  table(Array.from({ length: n }, (_, i) => [cell(`row ${i}`), cell('value value value')]));

describe('display width', () => {
  it('counts CJK and emoji as 2, combining marks and joiners as 0', () => {
    assert.equal(displayWidth('abc'), 3);
    assert.equal(displayWidth('漢字'), 4);
    assert.equal(displayWidth('ｱ'), 1);
    assert.equal(displayWidth('ＡＢ'), 4);
    assert.equal(displayWidth('한글'), 4);
    assert.equal(displayWidth('🔸'), 2);
    assert.equal(displayWidth('é'), 1);
    assert.equal(displayWidth('2̶'), 1);
    assert.equal(displayWidth('👍️'), 2);
    assert.equal(displayWidth('a‍b'), 2);
  });

  it('pads CJK and emoji cells so columns line up', () => {
    const out = richMessageToText(rich([table([[cell('漢字'), cell('x')], [cell('ab'), cell('y')], [cell('🔸z'), cell('w')]])]));
    const rows = out.split('\n').slice(1, -1);
    const firstCols = rows.map((r) => displayWidth(r.split(' | ')[0] ?? ''));
    assert.deepEqual(firstCols, [4, 4, 4]);
  });
});

describe('strikethrough inside tables', () => {
  it('overstrikes with U+0336 and keeps columns aligned', () => {
    const strike = { _: 'richTextStrikethrough', text: plain('25') } as Td.RichText;
    const struck: Td.pageBlockTableCell = { ...cell('x'), text: texts(strike, plain(' 20')) };
    const out = richMessageToText(rich([table([[cell('a'), struck], [cell('bbb'), cell('c')]])]));
    assert.ok(out.includes('2̶5̶ 20'));
    const rows = out.split('\n').slice(1, -1);
    assert.equal(displayWidth(rows[0]?.split(' | ')[0] ?? ''), displayWidth(rows[1]?.split(' | ')[0] ?? ''));
  });

  it('stays plain text outside fences', () => {
    const strike = { _: 'richTextStrikethrough', text: plain('25') } as Td.RichText;
    assert.equal(richMessageToText(rich([para(texts(strike, plain(' 20')))])), '25 20');
  });
});

describe('fence caps in containers', () => {
  const quoteOf = (blocks: Td.PageBlock[]): Td.PageBlock =>
    ({ _: 'pageBlockBlockQuote', blocks }) as Td.PageBlock;

  it('caps a fence inside a blockquote after prefixing', () => {
    const out = richMessageToText(rich([quoteOf([bigPre(2000)])]));
    assert.equal(fenceCount(out) % 2, 0);
    assert.ok(maxFenceBody(out) <= 3800, `fence body ${maxFenceBody(out)}`);
    assert.ok(out.length < 4096);
    assert.match(out, /more lines\)/);
  });

  it('caps a fence inside an embedded post', () => {
    const post = { _: 'pageBlockEmbeddedPost', url: '', author: 'Bob', date: 0, blocks: [bigTable(900)] } as Td.PageBlock;
    const out = richMessageToText(rich([post]));
    assert.ok(maxFenceBody(out) <= 3800);
    assert.equal(fenceCount(out) % 2, 0);
    assert.ok(out.startsWith('> **Bob**'));
  });

  it('caps a fence inside details', () => {
    const d = { _: 'pageBlockDetails', header: plain('More'), blocks: [bigTable(900)], is_open: false } as Td.PageBlock;
    const out = richMessageToText(rich([d]));
    assert.ok(out.startsWith('**More**\n```'));
    assert.ok(out.length < 4096);
  });

  it('truncation never leaves a lone surrogate', () => {
    const line = '😀'.repeat(3000);
    const out = richMessageToText(rich([{ _: 'pageBlockPreformatted', text: plain(line), language: '' } as Td.PageBlock]));
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(out));
    assert.ok(out.length < 4096);
  });
});

describe('structure inside containers', () => {
  it('puts a table in a list item below its marker, flush left', () => {
    const list = {
      _: 'pageBlockList',
      items: [
        {
          _: 'pageBlockListItem',
          label: '1.',
          blocks: [para(plain('intro')), table([[cell('a'), cell('b')]])],
          has_checkbox: false,
          is_checked: false,
          value: 1,
          type: '1',
        },
      ],
    } as Td.PageBlock;
    const out = richMessageToText(rich([list]));
    assert.equal(out, '1. intro\n```\na | b\n```');
  });

  it('renders details, collage and cover blocks', () => {
    const photoNoFile = { _: 'pageBlockPhoto', url: '', has_spoiler: false } as Td.PageBlock;
    const blocks = [
      { _: 'pageBlockDetails', header: plain('Spoiler'), blocks: [para(plain('inside'))], is_open: false },
      { _: 'pageBlockCollage', blocks: [photoNoFile, photoNoFile], caption: { _: 'pageBlockCaption', text: plain('pics') } },
      { _: 'pageBlockCover', cover: photoNoFile },
    ] as Td.PageBlock[];
    assert.equal(richMessageToText(rich(blocks)), '**Spoiler**\ninside\n\n[photo]\n[photo]\npics\n\n[photo]');
  });

  it('drops the placeholder for extracted media but keeps the caption', () => {
    const p = { _: 'pageBlockPhoto', url: '', has_spoiler: false, caption: { _: 'pageBlockCaption', text: plain('cap') } } as Td.PageBlock;
    assert.equal(richMessageToText(rich([p]), new Set([p])), 'cap');
    assert.equal(richMessageToText(rich([p])), '[photo] cap');
  });
});

describe('table edge cases', () => {
  it('adds no header rule when the header row is empty', () => {
    const out = richMessageToText(rich([table([[cell('', { header: true }), cell(null, { header: true })], [cell('a'), cell('b')]])]));
    assert.equal(out, '```\na | b\n```');
  });

  it('clamps a rowspan past the last row without inventing rows', () => {
    const out = richMessageToText(rich([table([[cell('a', { rowspan: 5 }), cell('b')], [cell('c')]])]));
    assert.equal(out, '```\na | b\n  | c\n```');
  });

  it('shrinks a colspan that would run into a rowspan column', () => {
    const out = richMessageToText(
      rich([table([[cell('a'), cell('b', { rowspan: 2 })], [cell('c', { colspan: 2 }), cell('d')]])]),
    );
    // Row 2: column 1 is held by "b", so "c" spans only column 0 and "d" lands in column 2.
    assert.equal(out, '```\na | b |\nc |   | d\n```');
  });

  it('spreads a wide colspan label across its columns', () => {
    const out = richMessageToText(
      rich([table([[cell('a long spanning title', { colspan: 2 })], [cell('x'), cell('y')]])]),
    );
    const rows = out.split('\n').slice(1, -1);
    assert.equal(rows[0], 'a long spanning title');
    // Shortfall of 16 split over two columns: 9 + 3 + 9 = 21 wide, the last column trimmed.
    assert.equal(rows[1], `x${' '.repeat(8)} | y`);
  });

  it('neutralises, escapes and caps the wide-row fallback', () => {
    const wide = 'w'.repeat(70);
    const rows = [
      [cell('# not a heading ```x```'), cell(wide), cell(wide)],
      [cell('1. not a list'), cell('b'), cell('c')],
      [cell('> not a quote'), cell('b'), cell('c')],
      [cell('- not a bullet'), cell('b'), cell('c')],
      ...Array.from({ length: 300 }, (_, i) => [cell(`r${i}`), cell(wide), cell('z')]),
    ];
    const out = richMessageToText(rich([table(rows)]));
    const lines = out.split('\n');
    assert.ok(!out.includes('```'));
    assert.ok(lines[0]?.startsWith('\\# not a heading'));
    assert.ok(lines[1]?.startsWith('1\\. not a list'));
    assert.ok(lines[2]?.startsWith('\\> not a quote'));
    assert.ok(lines[3]?.startsWith('\\- not a bullet'));
    assert.ok(out.length <= 3800);
    assert.match(out, /…\(\d+ more rows\)$/);
  });

  it('caps and neutralises the caption', () => {
    const long = 'c'.repeat(500) + ' ``` end';
    const out = richMessageToText(rich([table([[cell('a')]], long)]));
    const first = out.split('\n')[0] ?? '';
    assert.ok(first.length <= 210);
    assert.ok(first.endsWith('…**'));
    assert.ok(!first.includes('```'));
  });

  it('keeps link markup in the unfenced fallback but not inside fences', () => {
    const linked: Td.pageBlockTableCell = { ...cell('x'), text: url(plain('site'), 'https://x.test') };
    assert.equal(richMessageToText(rich([table([[linked, cell('b')]])])), '```\nsite | b\n```');
    const wide = 'w'.repeat(120);
    assert.equal(richMessageToText(rich([table([[linked, cell(wide)]])])), `[site](https://x.test) | ${wide}`);
  });

  it('exports renderTable for direct use', () => {
    const t = table([[cell('a')]]) as Td.pageBlockTable;
    assert.equal(renderTable(t), '```\na\n```');
  });
});
