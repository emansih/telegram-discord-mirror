import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chunk, render, SOURCE_STYLE, suppressLinkPreviews } from '../src/discord/publisher.js';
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
  it('puts the body in content and keeps the embed to attribution only', () => {
    const out = run({ message: message() });
    assert.equal(out.length, 1);
    assert.equal(out[0]!.content, 'hello');
    assert.equal(out[0]!.embeds.length, 1);
    assert.equal(out[0]!.embeds[0]!.data.description, undefined);
    assert.ok(out[0]!.embeds[0]!.data.timestamp);
  });

  it('sends no pings: @everyone, @here, user and role mentions are inert', () => {
    const text = '@everyone @here <@123> <@&123> <@!123>';
    const out = run({ message: message({ text, source: 'bluesky' }) });
    for (const m of out) {
      assert.deepEqual(m.allowedMentions.parse, []);
      assert.equal(m.allowedMentions.repliedUser, false);
    }
    assert.equal(out[0]!.content, text);
  });

  it('carries allowedMentions on every message of a split post', () => {
    const out = run({
      message: message({ text: 'x'.repeat(5000) }),
      downloaded: Array.from({ length: 12 }, (_, i) => downloaded({ fileName: `p${i}.jpg` })),
    });
    assert.ok(out.length >= 4);
    for (const m of out) assert.deepEqual(m.allowedMentions.parse, []);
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
    assert.match(tg[0]!.content!, /\[View on Telegram\]/);

    const bsky = run({ message: message({ source: 'bluesky' }), skipped });
    assert.match(bsky[0]!.content!, /\[View on Bluesky\]/);
  });

  it('names the right platform for unsupported content', () => {
    const out = run({ message: message({ source: 'bluesky', unsupported: 'somethingNew' }) });
    assert.match(out[0]!.content!, /unsupported Bluesky content: somethingNew/);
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

  it('emits just the embed message for a media-only post', () => {
    const out = run({ message: message({ text: '' }), downloaded: [downloaded()] });
    assert.equal(out.length, 1);
    assert.equal(out[0]!.content, undefined);
    assert.equal(out[0]!.embeds.length, 1);
    assert.equal(out[0]!.embeds[0]!.data.description, undefined);
    assert.equal(out[0]!.embeds[0]!.data.image!.url, 'attachment://photo_1.jpg');
    assert.equal(out[0]!.files.length, 1);
  });

  it('emits an attribution-only embed for a post with no text and no media', () => {
    const out = run({ message: message({ text: '' }) });
    assert.equal(out.length, 1);
    assert.equal(out[0]!.content, undefined);
    assert.equal(out[0]!.embeds.length, 1);
  });

  it('splits content at 2000 characters, with only the last message carrying the embed', () => {
    const text = Array.from({ length: 4500 / 50 }, (_, i) => `line ${String(i).padStart(3, '0')} ${'w'.repeat(40)}`).join('\n');
    const out = run({ message: message({ text }), downloaded: [downloaded()] });
    assert.equal(out.length, 3);
    out.forEach((m, i) => {
      assert.ok((m.content ?? '').length <= 2000);
      assert.equal(m.embeds.length, i === out.length - 1 ? 1 : 0);
    });
    assert.equal(out[2]!.files.length, 1);
    assert.equal(out[0]!.files.length, 0);
    assert.equal(out.map((m) => m.content).join('\n'), text);
  });

  it('hard-splits an unbroken 5000-character run', () => {
    const out = run({ message: message({ text: 'x'.repeat(5000) }) });
    assert.ok(out.length >= 3);
    for (const m of out) assert.ok((m.content ?? '').length <= 2000);
  });

  it('never emits whitespace-only content (Discord rejects it with 50006)', () => {
    for (const text of [' ', '   \n  ', '\n\n', '  ', '\t']) {
      for (const downloadedFiles of [[], [downloaded()]]) {
        const out = run({ message: message({ text, source: 'bluesky' }), downloaded: downloadedFiles });
        assert.equal(out.length, 1, JSON.stringify(text));
        assert.equal(out[0]!.content, undefined, JSON.stringify(text));
        assert.equal(out[0]!.embeds.length, 1);
      }
    }
    // Every message of a normal post has real content or none at all.
    for (const m of run({ message: message({ text: `${'a'.repeat(1990)}\n\n   \n\nb` }) })) {
      assert.ok(m.content === undefined || m.content.trim() !== '');
    }
  });

  it('trims leading and trailing whitespace from the body', () => {
    const out = run({ message: message({ text: '  \n hello \n ' }) });
    assert.equal(out[0]!.content, 'hello');
  });

  it('gives each message its own allowedMentions object', () => {
    const out = run({ message: message({ text: 'x'.repeat(5000) }) });
    assert.ok(out.length >= 2);
    assert.notEqual(out[0]!.allowedMentions, out[1]!.allowedMentions);
  });

  it('never sets a description on any embed', () => {
    const out = run({ message: message({ text: 'y'.repeat(20_000) }) });
    for (const m of out) for (const e of m.embeds) assert.equal(e.data.description, undefined);
  });

  it('falls back to the platform name when the source title is empty', () => {
    const out = run({ message: message({ sourceTitle: '' }) });
    assert.equal(out[0]!.embeds[0]!.data.author!.name, 'Telegram');
  });

  it('splits past 10 attachments, keeping files with the embed that references them', () => {
    const out = run({
      message: message(),
      downloaded: Array.from({ length: 14 }, (_, i) => downloaded({ fileName: `p${i}.jpg` })),
    });
    assert.ok(out.length >= 2);
    for (const payload of out) assert.ok(payload.files.length <= 10);
    assert.equal(out[0]!.embeds[0]!.data.image!.url, 'attachment://p0.jpg');
    assert.equal(out[0]!.files[0]!.name, 'p0.jpg');
    assert.equal(out[0]!.content, 'hello');
    assert.equal(out[1]!.embeds.length, 0);
    assert.equal(out[1]!.content, undefined);
  });

  it('puts overflow attachments after the embed message, never before', () => {
    const out = run({
      message: message({ text: 'x'.repeat(2600) }),
      downloaded: Array.from({ length: 12 }, (_, i) => downloaded({ fileName: `p${i}.jpg` })),
    });
    const embedAt = out.findIndex((m) => m.embeds.length > 0);
    assert.equal(embedAt, out.findLastIndex((m) => m.content !== undefined));
    assert.ok(out.slice(0, embedAt).every((m) => m.files.length === 0));
    assert.ok(out.slice(embedAt + 1).every((m) => m.embeds.length === 0 && m.content === undefined));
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

  it('keeps a 256-character title within every limit', () => {
    // The author name is the only embed text now; it must fit the 6000 embed total
    // and each content chunk must still fit 2000.
    const text = `${'a'.repeat(1900)}\n\n${'b'.repeat(1800)}\n\n${'c'.repeat(1500)}`;
    const out = run({ message: message({ sourceTitle: 'z'.repeat(256), text }) });
    assert.ok(out.length >= 3);
    for (const m of out) {
      const total = m.embeds.reduce(
        (sum, e) => sum + (e.data.description?.length ?? 0) + (e.data.author?.name.length ?? 0),
        0,
      );
      assert.ok(total <= 6000, `message carries ${total} embed chars`);
      assert.ok((m.content ?? '').length <= 2000);
    }
    assert.equal(out[out.length - 1]!.embeds[0]!.data.author!.name.length, 256);
  });
});

describe('suppressLinkPreviews', () => {
  const s = suppressLinkPreviews;

  it('wraps bare URLs', () => {
    assert.equal(s('see https://x.com/a now'), 'see <https://x.com/a> now');
    assert.equal(s('http://x.test'), '<http://x.test>');
  });

  it('keeps trailing punctuation outside the wrapper', () => {
    assert.equal(s('see https://x.com/a.'), 'see <https://x.com/a>.');
    assert.equal(s('https://x.com/a, then https://y.com/b!'), '<https://x.com/a>, then <https://y.com/b>!');
    assert.equal(s('(see https://x.com/a)'), '(see <https://x.com/a>)');
    assert.equal(s('**https://x.com/a**'), '**<https://x.com/a>**');
  });

  it('keeps a balanced closing paren that belongs to the URL', () => {
    assert.equal(s('https://en.wikipedia.org/wiki/Foo_(bar)'), '<https://en.wikipedia.org/wiki/Foo_(bar)>');
    assert.equal(s('(https://en.wikipedia.org/wiki/Foo_(bar))'), '(<https://en.wikipedia.org/wiki/Foo_(bar)>)');
  });

  it('wraps the destination of markdown links', () => {
    assert.equal(s('[docs](https://x.com/a)'), '[docs](<https://x.com/a>)');
    assert.equal(s('[w](https://en.wikipedia.org/wiki/Foo_(bar)) ok'), '[w](<https://en.wikipedia.org/wiki/Foo_(bar)>) ok');
    assert.equal(s('[https://x.com](https://x.com) and https://y.com'), '[https://x.com](<https://x.com>) and <https://y.com>');
  });

  it('leaves already-wrapped URLs and non-http destinations alone', () => {
    assert.equal(s('<https://x.com/a> and [t](<https://x.com/b>)'), '<https://x.com/a> and [t](<https://x.com/b>)');
    assert.equal(s('[mail](mailto:a@b.c)'), '[mail](mailto:a@b.c)');
    assert.equal(s('no links here'), 'no links here');
  });

  it('skips fenced and inline code', () => {
    const text = 'a https://x.com/1\n```\nhttps://x.com/2\n[t](https://x.com/3)\n```\nb `https://x.com/4` c https://x.com/5';
    assert.equal(
      s(text),
      'a <https://x.com/1>\n```\nhttps://x.com/2\n[t](https://x.com/3)\n```\nb `https://x.com/4` c <https://x.com/5>',
    );
  });

  it('skips an unterminated fence to the end', () => {
    assert.equal(s('https://x.com/1\n```\nhttps://x.com/2'), '<https://x.com/1>\n```\nhttps://x.com/2');
  });

  it('is applied before chunking, so lengths are final', () => {
    // 40 URLs of 49 chars each: 1960 raw, 2040 wrapped, which must not fit one message.
    const url = `https://example.com/${'p'.repeat(29)}`;
    const text = Array.from({ length: 40 }, () => url).join(' ');
    assert.ok(text.length <= 2000);
    const out = run({ message: message({ text }) });
    assert.ok(out.length >= 2);
    for (const m of out) assert.ok((m.content ?? '').length <= 2000);
  });

  it('is idempotent', () => {
    const samples = [
      'see https://x.com/a. and (https://en.wikipedia.org/wiki/Foo_(bar))',
      '[docs](https://x.com/a) <https://y.com> [t](<https://z.com>)',
      'a\n```\nhttps://code.test\n```\nb `https://inline.test` c https://d.test',
      '> ```\n> https://quoted.test\n> ```\nhttps://after.test',
    ];
    for (const x of samples) assert.equal(s(s(x)), s(x), x);
  });

  it('leaves angle brackets that are not URLs alone', () => {
    for (const x of ['a < b > c', '<b>bold</b>', '<>', 'x<y', '<@123> <#456> <:emoji:789>']) {
      assert.equal(s(x), x);
    }
    assert.equal(s('<b>see</b> https://x.com'), '<b>see</b> <https://x.com>');
  });

  it('only a bare ``` line ends a code block', () => {
    const text = 'https://a.com\n```\nhttps://b.com\n```ts\nhttps://c.com\n```\nhttps://d.com';
    assert.equal(
      s(text),
      '<https://a.com>\n```\nhttps://b.com\n```ts\nhttps://c.com\n```\n<https://d.com>',
    );
  });

  it('wraps links in notes too', () => {
    const skipped = [{ ...downloaded(), reason: 'big — too big' } as unknown as SkippedMedia];
    const out = run({ message: message(), skipped });
    assert.match(out[0]!.content!, /\[View on Telegram\]\(<https:\/\/t\.me\/example\/1>\)/);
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

  it('renders a long rich-message body as balanced content messages', () => {
    const text = `${'intro '.repeat(100)}\n\n${tableFence(220)}`;
    const out = run({ message: message({ text }) });
    assert.ok(out.length >= 3);
    for (const m of out) {
      const c = m.content ?? '';
      assert.ok(c.length <= 2000, `content of ${c.length}`);
      assert.equal(fenceLines(c) % 2, 0);
    }
  });

  it('holds every chunk to 2000 including fence markers, wherever the fence starts', () => {
    for (const proseLen of [0, 100, 600, 1000, 1500, 1900, 1990, 2100]) {
      const prose = 'word '.repeat(Math.ceil(proseLen / 5)).slice(0, proseLen).trimEnd();
      const text = `${prose}\n\n${tableFence(150)}\n\ntail text`;
      const chunks = chunk(text, 2000);
      for (const c of chunks) {
        assert.ok(c.length <= 2000, `prose ${proseLen}: chunk of ${c.length}`);
        assert.equal(fenceLines(c) % 2, 0, `prose ${proseLen}: odd fences`);
      }
      assert.equal(content(chunks.join('\n')), content(text), `prose ${proseLen}`);
    }
  });

  it('starts a fresh message with a table that fits whole rather than splitting it', () => {
    // 600 chars of prose leaves too little room for a 1400-char table, but the table
    // fits in a message of its own, so it must start the next one intact.
    const table = tableFence(50); // ~1400 chars
    assert.ok(table.length > 1200 && table.length < 1900);
    const chunks = chunk(`${'word '.repeat(160).trimEnd()}\n\n${table}`, 2000);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[1], table);
  });

  it('closes and reopens a quoted fence with its quote prefix', () => {
    const rows = Array.from({ length: 120 }, (_, i) => `> row ${String(i).padStart(4)} | some value here`);
    const text = ['> ```', ...rows, '> ```'].join('\n');
    const chunks = chunk(text, 2000);
    assert.ok(chunks.length >= 2);
    const quotedFence = /^(?:>\s?)* {0,3}```/;
    for (const c of chunks) {
      assert.ok(c.length <= 2000, `chunk of ${c.length}`);
      assert.equal(c.split('\n').filter((l) => quotedFence.test(l)).length % 2, 0);
      assert.ok(c.startsWith('> ```'), c.slice(0, 12));
      assert.ok(c.endsWith('\n> ```'));
    }
    const strip = (s: string): string =>
      s
        .split('\n')
        .filter((l) => !quotedFence.test(l))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    assert.equal(strip(chunks.join('\n')), strip(text));
  });

  it('reopens a fence inside a nested quote with the full prefix', () => {
    const rows = Array.from({ length: 150 }, (_, i) => `> > line ${i} ${'z'.repeat(20)}`);
    const chunks = chunk(['> > ```ts', ...rows, '> > ```'].join('\n'), 1000);
    assert.ok(chunks.length >= 3);
    for (const c of chunks) {
      assert.ok(c.length <= 1000);
      assert.ok(c.startsWith('> > ```ts\n'));
      assert.ok(c.endsWith('\n> > ```'));
    }
  });

  it('does not treat a fence line with an info string as closing', () => {
    const inner = Array.from({ length: 120 }, (_, i) => `let v${i} = ${i};`);
    // "```ts" inside an open fence is content, so the fence is still open at the cut.
    const text = ['```', 'before', '```ts', ...inner, '```'].join('\n');
    const chunks = chunk(text, 600);
    assert.ok(chunks.length >= 3);
    for (const c of chunks.slice(1)) assert.ok(c.startsWith('```\n'), c.slice(0, 10));
    for (const c of chunks) assert.ok(c.length <= 600);
  });

  it('does not cut inside a wrapped URL', () => {
    const url = `<https://example.com/${'p'.repeat(60)}>`;
    const text = `${'x'.repeat(1990)}${url}`;
    const chunks = chunk(text, 2000);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0], 'x'.repeat(1990));
    assert.equal(chunks[1], url);
  });

  it('still hard-cuts a wrapped URL that is longer than the window', () => {
    const chunks = chunk(`<https://example.com/${'p'.repeat(5000)}>`, 2000);
    assert.ok(chunks.length >= 3);
    for (const c of chunks) assert.ok(c.length <= 2000);
  });

  it('still splits a table too big for any single message', () => {
    const chunks = chunk(`intro\n\n${tableFence(200)}`, 2000);
    assert.ok(chunks.length >= 3);
    for (const c of chunks.slice(1)) assert.match(c, /^```\n/);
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
