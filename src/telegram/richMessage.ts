import type * as Td from 'tdlib-types';

/**
 * Flattens a TDLib `richMessage` (a tree of `PageBlock`s holding `RichText`) into
 * Discord-ready text.
 *
 * Inline formatting is deliberately NOT converted (same decision as `formatText()`):
 * RichText is flattened to its text. Block *structure* is rendered as Discord
 * markdown, because tables and lists are unreadable without it: bold block headers,
 * list markers, `> ` quotes, fenced preformatted text and fenced tables. Links are
 * kept as `[text](url)` outside code fences (inside a fence markdown does not
 * render, so there a link is just its text).
 *
 * Pure: no Discord or TDLib client imports. Never throws on unknown or future
 * variants; anything unrecognised degrades to its nested text, or to nothing.
 */

/**
 * Cap for the body of any single fenced block. Message content is limited to 2000
 * characters; the publisher's `chunk()` splits a longer fence across messages
 * (closing and reopening it), but a 4000-char table is unreadable anyway, so cap
 * at about two messages' worth.
 */
const FENCE_BODY_LIMIT = 3800;
/** Room reserved for the truncation marker line. */
const MARKER_RESERVE = 30;
/** A table row wider than this is not readable in a code block; use plain rows. */
const WIDE_ROW_LIMIT = 100;
const CAPTION_LIMIT = 200;
const MAX_DEPTH = 24;
const MAX_SPAN = 64;
const SEP = ' | ';

type Align = Td.PageBlockHorizontalAlignment['_'];
const LEFT: Align = 'pageBlockHorizontalAlignmentLeft';

// ---------------------------------------------------------------------------
// Display width
// ---------------------------------------------------------------------------

const WIDE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x115f], // Hangul Jamo
  [0x2e80, 0x303e], // CJK radicals, punctuation
  [0x3041, 0x33ff], // Kana, CJK symbols
  [0x3400, 0x4dbf], // CJK extension A
  [0x4e00, 0x9fff], // CJK unified
  [0xa000, 0xa4cf], // Yi
  [0xac00, 0xd7a3], // Hangul syllables
  [0xf900, 0xfaff], // CJK compatibility
  [0xfe30, 0xfe6f], // CJK compatibility forms
  [0xff00, 0xff60], // Fullwidth forms
  [0xffe0, 0xffe6], // Fullwidth signs
  [0x20000, 0x3fffd], // CJK extensions B+
];

/**
 * Approximate terminal column width: 2 for East Asian Wide/Fullwidth and most
 * emoji, 0 for combining marks and zero-width joiners/selectors, else 1.
 */
export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      cp < 0x20 ||
      cp === 0x200b ||
      cp === 0x200c ||
      cp === 0x200d ||
      cp === 0x0336 ||
      cp === 0xfe0e ||
      cp === 0xfe0f
    ) {
      continue;
    }
    if (/\p{M}/u.test(ch)) continue;
    const wide =
      WIDE_RANGES.some(([lo, hi]) => cp >= lo && cp <= hi) ||
      (cp >= 0x2190 && /\p{Extended_Pictographic}/u.test(ch));
    w += wide ? 2 : 1;
  }
  return w;
}

// ---------------------------------------------------------------------------
// RichText
// ---------------------------------------------------------------------------

/**
 * `plain` drops link markup; used inside code fences, where markdown does not
 * render and `[text](url)` would only add noise (and skew column widths).
 */
export function richTextToString(rt: Td.RichText | undefined, depth = 0, plain = false): string {
  if (!rt || depth > MAX_DEPTH) return '';
  const next = depth + 1;
  switch (rt._) {
    case 'richTextPlain':
      return rt.text;
    case 'richTexts':
      return rt.texts.map((t) => richTextToString(t, next, plain)).join('');
    case 'richTextUrl': {
      const text = richTextToString(rt.text, next, plain);
      if (!rt.url) return text;
      if (!text || text === rt.url) return rt.url;
      return plain ? text : `[${text}](${rt.url})`;
    }
    case 'richTextStrikethrough': {
      // Plain text loses the difference between a corrected value and its
      // replacement ("25 20"), so inside fences overstrike with U+0336, which
      // survives monospace rendering. Outside fences it stays plain text.
      const inner = richTextToString(rt.text, next, plain);
      return plain ? Array.from(inner, (ch) => (/\s/u.test(ch) ? ch : `${ch}̶`)).join('') : inner;
    }
    case 'richTextCustomEmoji':
      return rt.alternative_text;
    case 'richTextMathematicalExpression':
      return rt.expression;
    case 'richTextIcon':
    case 'richTextAnchor':
    case 'richTextButton':
      return '';
    default:
      // Every remaining variant (bold, italic, mention, hashtag, date, reference…,
      // and anything added later) wraps another RichText in `text`.
      if ('text' in rt && rt.text && typeof rt.text === 'object') {
        return richTextToString(rt.text, next, plain);
      }
      return '';
  }
}

// ---------------------------------------------------------------------------
// Fences and caps
// ---------------------------------------------------------------------------

/** A literal ``` in user text would close our fence early. */
function neutraliseFence(s: string): string {
  return s.replace(/`{3,}/g, (m) => m.split('').join('​'));
}

/** Cell text becomes the start of a line in the unfenced fallback; stop markdown block syntax. */
function escapeLeading(s: string): string {
  return s.replace(/^(\s*)(\d+)([.)])/, '$1$2\\$3').replace(/^(\s*)([#>*+-])/, '$1\\$2');
}

/**
 * Prefix of at most `max` UTF-16 units (the publisher's limits are `.length`
 * based), never ending on half of a surrogate pair.
 */
function head(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/**
 * Keeps whole lines while the running total stays within `limit`, appending a
 * marker line saying how many were dropped. Always keeps at least one line (cut
 * to fit if need be).
 */
function capLines(lines: string[], limit: number, noun: string): string[] {
  let total = 0;
  let kept = 0;
  for (const line of lines) {
    const add = line.length + 1;
    if (kept > 0 && total + add > limit - MARKER_RESERVE) break;
    total += add;
    kept++;
  }
  if (kept >= lines.length && total <= limit) return lines;
  const out = lines.slice(0, kept);
  const first = out[0];
  if (first !== undefined && first.length > limit - MARKER_RESERVE) {
    out[0] = `${head(first, limit - MARKER_RESERVE - 1)}…`;
  }
  const dropped = lines.length - kept;
  if (dropped > 0) out.push(`…(${dropped} more ${noun})`);
  return out;
}

function fence(lines: string[], language = '', noun = 'lines'): string {
  const lang = language.replace(/[^\w+#.-]/g, '');
  const body = capLines(lines.map(neutraliseFence), FENCE_BODY_LIMIT, noun).join('\n');
  return `\`\`\`${lang}\n${body}\n\`\`\``;
}

/**
 * Re-applies the fence body cap to already-assembled text. Needed after a
 * container (a quote) prefixes every line: the prefix lengthens fenced lines past
 * the cap `fence()` enforced on the bare content.
 */
function capFencedRegions(text: string): string {
  const out: string[] = [];
  let inFence = false;
  let used = 0;
  let skipped = 0;
  for (const line of text.split('\n')) {
    const prefix = /^(?:>\s?)*/.exec(line)?.[0] ?? '';
    const bare = line.slice(prefix.length);
    const isFenceLine = /^\s{0,3}```/.test(bare);
    if (!inFence) {
      if (isFenceLine) {
        inFence = true;
        used = 0;
        skipped = 0;
      }
      out.push(line);
      continue;
    }
    if (isFenceLine && /^\s{0,3}```\s*$/.test(bare)) {
      if (skipped > 0) out.push(`${prefix}…(${skipped} more lines)`);
      inFence = false;
      out.push(line);
      continue;
    }
    if (used + line.length + 1 > FENCE_BODY_LIMIT - MARKER_RESERVE && used > 0) {
      skipped++;
      continue;
    }
    used += line.length + 1;
    out.push(line);
  }
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

interface Seg {
  label: string;
  align: Align;
  span: number;
}
type Slot = Seg | 'covered' | undefined;

interface Grid {
  slots: Slot[][];
  cols: number;
  /** True only when every real cell of row 0 is a header cell. */
  headerRow: boolean;
}

function clampSpan(n: number): number {
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), MAX_SPAN) : 1;
}

function cellLabel(cell: Td.pageBlockTableCell, plain: boolean): string {
  return neutraliseFence(richTextToString(cell.text, 0, plain).replace(/\s+/g, ' ').trim());
}

function buildGrid(block: Td.pageBlockTable, plain: boolean): Grid {
  const total = block.cells.length;
  const slots: Slot[][] = [];
  // occupied[r] = columns taken in row r by a rowspan from an earlier row.
  const occupied: Set<number>[] = Array.from({ length: total }, () => new Set<number>());
  let cols = 0;
  let headerRow = false;

  block.cells.forEach((row, r) => {
    const rowSlots: Slot[] = [];
    slots[r] = rowSlots;
    const taken = occupied[r] ?? new Set<number>();
    let col = 0;
    let headerCells = 0;
    for (const cell of row) {
      while (taken.has(col)) col++;
      // A colspan may not run into a column a rowspan already holds.
      const want = clampSpan(cell.colspan);
      let span = 1;
      while (span < want && !taken.has(col + span)) span++;
      // A rowspan past the last row is clamped rather than inventing rows.
      const rowspan = Math.min(clampSpan(cell.rowspan), total - r);
      rowSlots[col] = { label: cellLabel(cell, plain), align: cell.align?._ ?? LEFT, span };
      for (let c = 1; c < span; c++) rowSlots[col + c] = 'covered';
      for (let rr = 1; rr < rowspan; rr++) {
        const set = occupied[r + rr];
        for (let c = 0; c < span; c++) set?.add(col + c);
      }
      if (cell.is_header) headerCells++;
      col += span;
    }
    cols = Math.max(cols, col);
    if (r === 0) headerRow = row.length > 0 && headerCells === row.length;
  });
  return { slots, cols, headerRow };
}

function pad(s: string, width: number, align: Align): string {
  const gap = Math.max(0, width - displayWidth(s));
  switch (align) {
    case 'pageBlockHorizontalAlignmentRight':
      return ' '.repeat(gap) + s;
    case 'pageBlockHorizontalAlignmentCenter': {
      const left = Math.floor(gap / 2);
      return ' '.repeat(left) + s + ' '.repeat(gap - left);
    }
    default:
      return s + ' '.repeat(gap);
  }
}

function tableCaption(block: Td.pageBlockTable): string {
  const text = neutraliseFence(richTextToString(block.caption, 0, true).replace(/\s+/g, ' ').trim());
  if (!text) return '';
  const cut = head(text, CAPTION_LIMIT);
  return `**${(cut === text ? text : `${cut}…`).replace(/\*\*/g, '*')}**`;
}

export function renderTable(block: Td.pageBlockTable): string {
  const title = tableCaption(block);
  const headLine = title ? `${title}\n` : '';
  const grid = buildGrid(block, true);
  const { cols } = grid;

  // Rows with any visible text, remembering their original index.
  const rows = grid.slots
    .map((slots, index) => ({ slots, index }))
    .filter((r) => r.slots.some((s) => typeof s === 'object' && s.label !== ''));
  if (rows.length === 0 || cols === 0) return title;

  // Column widths: single-column cells first, then widen for spanning cells.
  const widths = Array.from({ length: cols }, () => 1);
  for (const { slots } of rows) {
    slots.forEach((s, c) => {
      if (typeof s === 'object' && s.span === 1) widths[c] = Math.max(widths[c] ?? 1, displayWidth(s.label));
    });
  }
  for (const { slots } of rows) {
    slots.forEach((s, c) => {
      if (typeof s !== 'object' || s.span === 1) return;
      const covered = widths.slice(c, c + s.span);
      const have = covered.reduce((a, b) => a + b, 0) + SEP.length * (s.span - 1);
      const extra = displayWidth(s.label) - have;
      if (extra <= 0) return;
      // Spread the shortfall across the spanned columns; the remainder goes last.
      const each = Math.floor(extra / s.span);
      const rest = extra - each * s.span;
      for (let k = 0; k < s.span; k++) {
        widths[c + k] = (widths[c + k] ?? 1) + each + (k === s.span - 1 ? rest : 0);
      }
    });
  }

  const lines = rows.map(({ slots }) => {
    const parts: string[] = [];
    for (let c = 0; c < cols; ) {
      const s = slots[c];
      if (typeof s === 'object') {
        const w = widths.slice(c, c + s.span).reduce((a, b) => a + b, 0) + SEP.length * (s.span - 1);
        parts.push(pad(s.label, w, s.align));
        c += s.span;
      } else {
        parts.push(' '.repeat(widths[c] ?? 1));
        c++;
      }
    }
    return parts.join(SEP).trimEnd();
  });

  // Wide rows: a code block would scroll sideways. Fall back to plain pipe rows,
  // rebuilt with link markup (we are no longer inside a fence).
  if (lines.some((l) => displayWidth(l) > WIDE_ROW_LIMIT)) {
    const rich = buildGrid(block, false);
    const plainLines = rich.slots
      .filter((slots) => slots.some((s) => typeof s === 'object' && s.label !== ''))
      .map((slots) => {
        const cells: string[] = [];
        for (let c = 0; c < rich.cols; ) {
          const s = slots[c];
          if (typeof s === 'object') {
            cells.push(s.label);
            c += s.span;
          } else {
            cells.push('');
            c++;
          }
        }
        return escapeLeading(cells.join(SEP).replace(/(\s*\|\s*)+$/, '').trimEnd());
      });
    return headLine + capLines(plainLines, FENCE_BODY_LIMIT, 'rows').join('\n');
  }

  if (grid.headerRow && rows[0]?.index === 0) {
    lines.splice(1, 0, widths.map((w) => '-'.repeat(w)).join('-|-'));
  }
  return headLine + fence(lines, '', 'rows');
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

function captionText(c: Td.pageBlockCaption | undefined): string {
  if (!c) return '';
  const text = richTextToString(c.text).trim();
  const credit = richTextToString(c.credit).trim();
  return [text, credit].filter(Boolean).join(' — ');
}

const bold = (s: string): string => (s.trim() ? `**${s.trim()}**` : '');

function quote(s: string): string {
  return capFencedRegions(
    s
      .split('\n')
      .map((l) => (l ? `> ${l}` : '>'))
      .join('\n'),
  );
}

function renderList(block: Td.pageBlockList, depth: number): string {
  return block.items
    .map((item) => {
      const marker = item.has_checkbox ? (item.is_checked ? '[x]' : '[ ]') : item.label || '•';
      const body = renderBlocks(item.blocks, depth + 1, '\n');
      if (!body) return marker;
      const [first = '', ...rest] = body.split('\n');
      // A fence must start its own line, and indenting would corrupt it: a body
      // containing one keeps its remaining lines flush left, and a body that opens
      // with one goes below the marker.
      if (body.includes('```')) {
        return first.startsWith('```') ? `${marker}\n${body}` : `${marker} ${first}\n${rest.join('\n')}`;
      }
      const indent = ' '.repeat(Math.min(marker.length + 1, 4));
      return [`${marker} ${first}`, ...rest.map((l) => (l ? indent + l : l))].join('\n');
    })
    .join('\n');
}

/**
 * Blocks whose media the caller extracted as attachments during the current
 * `richMessageToText` call. Module state is safe: rendering is fully synchronous.
 */
let extractedBlocks: ReadonlySet<Td.PageBlock> = new Set();

function mediaPlaceholder(
  block: Td.PageBlock,
  label: string,
  cap: Td.pageBlockCaption | undefined,
): string {
  const c = captionText(cap);
  // An extracted block is shown as a real attachment: keep only its caption.
  if (extractedBlocks.has(block)) return c;
  return c ? `[${label}] ${c}` : `[${label}]`;
}

function renderBlock(block: Td.PageBlock, depth: number): string {
  if (depth > MAX_DEPTH) return '';
  const rt = (t: Td.RichText | undefined): string => richTextToString(t).trim();
  switch (block._) {
    case 'pageBlockTitle':
      return bold(rt(block.title));
    case 'pageBlockHeader':
      return bold(rt(block.header));
    case 'pageBlockSubheader':
      return bold(rt(block.subheader));
    case 'pageBlockKicker':
      return bold(rt(block.kicker));
    case 'pageBlockSectionHeading':
      return bold(rt(block.text));
    case 'pageBlockSubtitle':
      return rt(block.subtitle);
    case 'pageBlockAuthorDate':
      return rt(block.author);
    case 'pageBlockParagraph':
    case 'pageBlockThinking':
      return rt(block.text);
    case 'pageBlockFooter':
      return rt(block.footer);
    case 'pageBlockPreformatted': {
      const body = richTextToString(block.text, 0, true).replace(/\s+$/, '');
      return body ? fence(body.split('\n'), block.language) : '';
    }
    case 'pageBlockMathematicalExpression':
      return block.expression;
    case 'pageBlockDivider':
      return '—';
    case 'pageBlockList':
      return renderList(block, depth);
    case 'pageBlockBlockQuote':
    case 'pageBlockExpandableBlockQuote': {
      const body = renderBlocks(block.blocks, depth + 1);
      const credit = rt(block.credit);
      const all = [body, credit ? `— ${credit}` : ''].filter(Boolean).join('\n');
      return all ? quote(all) : '';
    }
    case 'pageBlockPullQuote': {
      const credit = rt(block.credit);
      const all = [rt(block.text), credit ? `— ${credit}` : ''].filter(Boolean).join('\n');
      return all ? quote(all) : '';
    }
    case 'pageBlockPhoto':
      return mediaPlaceholder(block, 'photo', block.caption);
    case 'pageBlockVideo':
      return mediaPlaceholder(block, 'video', block.caption);
    case 'pageBlockAnimation':
      return mediaPlaceholder(block, 'animation', block.caption);
    case 'pageBlockAudio':
      return mediaPlaceholder(block, 'audio', block.caption);
    case 'pageBlockDocument':
      return mediaPlaceholder(block, 'document', block.caption);
    case 'pageBlockVoiceNote':
      return mediaPlaceholder(block, 'voice note', block.caption);
    case 'pageBlockMap':
      return mediaPlaceholder(block, 'map', block.caption);
    case 'pageBlockCover':
      return renderBlock(block.cover, depth + 1);
    case 'pageBlockEmbedded':
      return [block.url, captionText(block.caption)].filter(Boolean).join('\n');
    case 'pageBlockEmbeddedPost': {
      const body = renderBlocks(block.blocks, depth + 1);
      const all = [block.author ? `**${block.author}**` : '', body, captionText(block.caption)]
        .filter(Boolean)
        .join('\n');
      return all ? quote(all) : '';
    }
    case 'pageBlockCollage':
    case 'pageBlockSlideshow': {
      const body = renderBlocks(block.blocks, depth + 1, '\n');
      return [body, captionText(block.caption)].filter(Boolean).join('\n');
    }
    case 'pageBlockChatLink':
      return block.username ? `${block.title} (https://t.me/${block.username})` : block.title;
    case 'pageBlockRelatedArticles':
      return bold(rt(block.header));
    case 'pageBlockTable':
      return renderTable(block);
    case 'pageBlockDetails': {
      const body = renderBlocks(block.blocks, depth + 1);
      return [bold(rt(block.header)), body].filter(Boolean).join('\n');
    }
    case 'pageBlockAnchor':
    case 'pageBlockButtonRow':
    case 'pageBlockUnsupported':
      return '';
    default:
      // A block type this build of the types does not know about.
      return '';
  }
}

function renderBlocks(blocks: readonly Td.PageBlock[], depth: number, sep = '\n\n'): string {
  const out: string[] = [];
  for (const block of blocks) {
    const s = renderBlock(block, depth);
    if (s) out.push(s);
  }
  return out.join(sep);
}

/**
 * Top-level and nested (collage, slideshow, cover) photo, video and animation
 * blocks, in document order. Callers decide which they can turn into attachments.
 */
export function collectMediaBlocks(
  blocks: readonly Td.PageBlock[],
  depth = 0,
): Array<Td.pageBlockPhoto | Td.pageBlockVideo | Td.pageBlockAnimation> {
  const out: Array<Td.pageBlockPhoto | Td.pageBlockVideo | Td.pageBlockAnimation> = [];
  if (depth > MAX_DEPTH) return out;
  for (const block of blocks) {
    switch (block._) {
      case 'pageBlockPhoto':
      case 'pageBlockVideo':
      case 'pageBlockAnimation':
        out.push(block);
        break;
      case 'pageBlockCollage':
      case 'pageBlockSlideshow':
        out.push(...collectMediaBlocks(block.blocks, depth + 1));
        break;
      case 'pageBlockCover':
        out.push(...collectMediaBlocks([block.cover], depth + 1));
        break;
      default:
        break;
    }
  }
  return out;
}

/**
 * Flattens a rich message to Discord-ready text; `''` if nothing renders.
 * `extracted` lists media blocks the caller turned into attachments; those drop
 * their `[photo]`-style placeholder and keep only their caption.
 */
export function richMessageToText(
  msg: Td.richMessage,
  extracted: ReadonlySet<Td.PageBlock> = new Set(),
): string {
  const previous = extractedBlocks;
  extractedBlocks = extracted;
  try {
    return renderBlocks(msg.blocks ?? [], 0).trim();
  } finally {
    extractedBlocks = previous;
  }
}
