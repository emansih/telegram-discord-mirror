import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chunk, render, SOURCE_STYLE } from '../src/discord/publisher.js';
import { mergeAlbum } from '../src/mirror/albums.js';
import type { DownloadedMedia, MirrorMessage, SkippedMedia, SourceKind } from '../src/types.js';

function message(overrides: Partial<MirrorMessage> = {}): MirrorMessage {
  return {
    source: 'telegram',
    sourceId: '-1001234567890',
    postId: '8388608',
    ordinal: 8388608,
    date: 1_770_000_000,
    sourceTitle: 'Example Channel',
    text: 'hello',
    media: [],
    link: 'https://t.me/example/1',
    ...overrides,
  };
}

function downloaded(overrides: Partial<DownloadedMedia> = {}): DownloadedMedia {
  return {
    kind: 'photo',
    locator: { via: 'tdlib', fileId: 1 },
    size: 1000,
    fileName: 'photo_1.jpg',
    mimeType: 'image/jpeg',
    isImage: true,
    path: '/tmp/photo_1.jpg',
    ...overrides,
  };
}

const run = (input: Partial<Parameters<typeof render>[0]> & { message: MirrorMessage }) =>
  render({ downloaded: [], skipped: [], maxUploadBytes: 10 * 1024 * 1024, ...input });

describe('render', () => {
  it('produces one embed for a plain text post', () => {
    const out = run({ message: message() });
    assert.equal(out.length, 1);
    assert.equal(out[0]!.embeds.length, 1);
    assert.equal(out[0]!.embeds[0]!.data.description, 'hello');
  });

  it('links the author name to the source post', () => {
    const out = run({ message: message() });
    const author = out[0]!.embeds[0]!.data.author!;
    assert.equal(author.name, 'Example Channel');
    assert.equal(author.url, 'https://t.me/example/1');
  });

  it('carries an avatar when the source supplies one', () => {
    const out = run({
      message: message({ source: 'bluesky', sourceIconUrl: 'https://cdn.example/a.jpg' }),
    });
    assert.equal(out[0]!.embeds[0]!.data.author!.icon_url, 'https://cdn.example/a.jpg');
  });

  it('omits the avatar entirely for Telegram rather than sending undefined', () => {
    const out = run({ message: message() });
    assert.equal(out[0]!.embeds[0]!.data.author!.icon_url, undefined);
  });

  it('never sets a footer', () => {
    // An explicit product decision: the timestamp already renders in that strip.
    for (const source of ['telegram', 'bluesky'] as SourceKind[]) {
      const out = run({ message: message({ source }), downloaded: [downloaded()] });
      for (const payload of out) {
        for (const embed of payload.embeds) assert.equal(embed.data.footer, undefined);
      }
    }
  });

  it('colours the embed per source', () => {
    assert.equal(run({ message: message() })[0]!.embeds[0]!.data.color, SOURCE_STYLE.telegram.accent);
    assert.equal(
      run({ message: message({ source: 'bluesky' }) })[0]!.embeds[0]!.data.color,
      SOURCE_STYLE.bluesky.accent,
    );
  });

  it('names the right platform in skip notes', () => {
    const skipped: SkippedMedia[] = [
      { ...downloaded(), reason: 'big.mp4 — too big' } as unknown as SkippedMedia,
    ];
    const tg = run({ message: message(), skipped });
    assert.match(tg[0]!.embeds[0]!.data.description!, /\[View on Telegram\]/);

    const bsky = run({ message: message({ source: 'bluesky' }), skipped });
    assert.match(bsky[0]!.embeds[0]!.data.description!, /\[View on Bluesky\]/);
  });

  it('names the right platform for unsupported content', () => {
    const out = run({ message: message({ source: 'bluesky', unsupported: 'somethingNew' }) });
    assert.match(out[0]!.embeds[0]!.data.description!, /unsupported Bluesky content: somethingNew/);
  });

  it('renders the first image inside the embed', () => {
    const out = run({ message: message(), downloaded: [downloaded()] });
    assert.equal(out[0]!.embeds[0]!.data.image!.url, 'attachment://photo_1.jpg');
    assert.equal(out[0]!.files.length, 1);
  });

  it('puts images before non-images so the embed preview is never a document', () => {
    const out = run({
      message: message(),
      downloaded: [
        downloaded({ fileName: 'doc.pdf', isImage: false, mimeType: 'application/pdf' }),
        downloaded({ fileName: 'pic.png', isImage: true }),
      ],
    });
    assert.equal(out[0]!.embeds[0]!.data.image!.url, 'attachment://pic.png');
  });

  it('emits one embed even for a media-only post', () => {
    const out = run({ message: message({ text: '' }), downloaded: [downloaded()] });
    assert.equal(out[0]!.embeds.length, 1);
    assert.equal(out[0]!.embeds[0]!.data.description, undefined);
  });

  it('splits a description longer than 4096 characters', () => {
    const out = run({ message: message({ text: 'x'.repeat(5000) }) });
    const total = out.flatMap((p) => p.embeds);
    assert.ok(total.length >= 2);
    for (const embed of total) {
      assert.ok((embed.data.description?.length ?? 0) <= 4096);
    }
  });

  it('keeps each message within the 6000-character total', () => {
    const out = run({ message: message({ text: 'y'.repeat(20_000) }) });
    for (const payload of out) {
      const chars = payload.embeds.reduce((n, e) => n + (e.data.description?.length ?? 0), 0);
      assert.ok(chars <= 6000, `message carried ${chars} chars`);
    }
  });

  it('splits past 10 attachments', () => {
    const out = run({
      message: message(),
      downloaded: Array.from({ length: 14 }, (_, i) => downloaded({ fileName: `p${i}.jpg` })),
    });
    assert.ok(out.length >= 2);
    for (const payload of out) assert.ok(payload.files.length <= 10);
  });

  it('splits when the attachment total would exceed the upload cap', () => {
    // Discord applies the cap to the sum of a message's attachments, not per file.
    const out = run({
      message: message(),
      downloaded: [
        downloaded({ fileName: 'a.jpg', size: 6 * 1024 * 1024 }),
        downloaded({ fileName: 'b.jpg', size: 6 * 1024 * 1024 }),
      ],
      maxUploadBytes: 10 * 1024 * 1024,
    });
    assert.equal(out.length, 2);
  });

  it('truncates an over-long author name to Discord’s limit', () => {
    const out = run({ message: message({ sourceTitle: 'z'.repeat(400) }) });
    assert.equal(out[0]!.embeds[0]!.data.author!.name.length, 256);
  });
});

describe('chunk (fence-aware)', () => {
  const FENCE = /^ {0,3}```/;
  const fenceLines = (s: string): number => s.split('\n').filter((l) => FENCE.test(l)).length;
  /** Everything except fence marker lines, whitespace-normalised (prose may re-wrap at a space). */
  const content = (s: string): string =>
    s
      .split('\n')
      .filter((l) => !FENCE.test(l))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  const tableFence = (rows: number): string =>
    ['```', ...Array.from({ length: rows }, (_, i) => `row ${String(i).padStart(4)} | some value here`), '```'].join('\n');

  it('never splits a fence, wherever the table starts after the prose', () => {
    for (const proseLen of [0, 50, 300, 1000, 2000, 3000, 3900, 4090, 4200]) {
      const prose = ('word '.repeat(Math.ceil(proseLen / 5))).slice(0, proseLen).trimEnd();
      const text = `${prose}\n\n${tableFence(150)}\n\ntail text`;
      const chunks = chunk(text, 4096);
      for (const c of chunks) {
        assert.ok(c.length <= 4096, `prose ${proseLen}: chunk of ${c.length}`);
        assert.equal(fenceLines(c) % 2, 0, `prose ${proseLen}: odd fences in chunk`);
      }
      // No content lost or reordered (markers aside).
      assert.equal(content(chunks.join('\n')), content(text), `prose ${proseLen}`);
    }
  });

  it('handles a long body with several fences', () => {
    const parts = Array.from({ length: 6 }, (_, i) => `para ${i} ${'text '.repeat(150)}\n\n${tableFence(40 + i * 10)}`);
    const text = parts.join('\n\n');
    const chunks = chunk(text, 4096);
    assert.ok(chunks.length > 1);
    for (const c of chunks) {
      assert.ok(c.length <= 4096);
      assert.equal(fenceLines(c) % 2, 0);
    }
    assert.equal(content(chunks.join('\n')), content(text));
  });

  it('reopens a split fence with the same info string', () => {
    const body = Array.from({ length: 400 }, (_, i) => `let v${i} = ${i};`).join('\n');
    const chunks = chunk(`\`\`\`ts\n${body}\n\`\`\``, 1000);
    assert.ok(chunks.length > 1);
    for (const c of chunks) {
      assert.ok(c.startsWith('```ts\n'), c.slice(0, 20));
      assert.ok(c.endsWith('\n```'));
      assert.ok(c.length <= 1000);
    }
  });

  it('prefers a break between fences when one is close', () => {
    const text = `${tableFence(120)}\n\n${'x '.repeat(900)}`;
    const chunks = chunk(text, 4096);
    assert.equal(chunks[0], tableFence(120));
  });

  it('keeps leading padding inside a split fence', () => {
    const rows = Array.from({ length: 300 }, (_, i) => `  ${i} | padded`);
    const chunks = chunk(`\`\`\`\n${rows.join('\n')}\n\`\`\``, 500);
    assert.ok(chunks.slice(1).every((c) => /^```\n {2}\d/.test(c)));
  });

  it('is unchanged for text without fences', () => {
    const text = `${'a '.repeat(3000)}`.trim();
    const chunks = chunk(text, 4096);
    assert.ok(chunks.every((c) => c.length <= 4096 && !c.includes('```')));
    assert.equal(chunks.join(' '), text);
  });

  it('renders a long rich-message body as balanced embeds', () => {
    const text = `${'intro '.repeat(100)}\n\n${tableFence(220)}`;
    const out = run({ message: message({ text }) });
    for (const m of out) {
      for (const e of m.embeds) {
        const d = e.data.description ?? '';
        assert.ok(d.length <= 4096);
        assert.equal(fenceLines(d) % 2, 0);
      }
    }
  });
});

describe('mergeAlbum', () => {
  const part = (ordinal: number, over: Partial<MirrorMessage> = {}) =>
    message({ ordinal, postId: String(ordinal), albumId: '99', media: [], ...over });

  it('orders parts by ordinal, not arrival order', () => {
    const merged = mergeAlbum([
      part(30, { media: [{ ...downloaded(), fileName: 'c.jpg' }] }),
      part(10, { media: [{ ...downloaded(), fileName: 'a.jpg' }] }),
      part(20, { media: [{ ...downloaded(), fileName: 'b.jpg' }] }),
    ]);
    assert.deepEqual(merged.media.map((m) => m.fileName), ['a.jpg', 'b.jpg', 'c.jpg']);
  });

  it('takes the caption from whichever part carries it', () => {
    const merged = mergeAlbum([part(10, { text: '' }), part(20, { text: 'the caption' })]);
    assert.equal(merged.text, 'the caption');
  });

  it('identifies the album by the first part', () => {
    const merged = mergeAlbum([part(20), part(10)]);
    assert.equal(merged.postId, '10');
  });

  it('propagates an unsupported note from any part', () => {
    const merged = mergeAlbum([part(10), part(20, { unsupported: 'Giveaway' })]);
    assert.equal(merged.unsupported, 'Giveaway');
  });

  it('renders a merged album as one message with all its images', () => {
    const merged = mergeAlbum([part(10), part(20)]);
    const out = run({
      message: merged,
      downloaded: [downloaded({ fileName: 'a.jpg' }), downloaded({ fileName: 'b.jpg' })],
    });
    assert.equal(out.length, 1);
    assert.equal(out[0]!.files.length, 2);
    assert.equal(out[0]!.embeds[0]!.data.image!.url, 'attachment://a.jpg');
  });
});
