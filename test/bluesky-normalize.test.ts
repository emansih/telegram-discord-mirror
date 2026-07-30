import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppBskyFeedDefs } from '@atproto/api';
import { applyLinkFacets, normalize, postLink } from '../src/bluesky/normalize.js';
import { capturedFrom, feedItems } from './fixtures/ingress-feed.js';

const DID = 'did:plc:agnrn37egagk4zpcl2p6tqp5';

describe('bluesky normalize (against real captured feed items)', () => {
  it('has fixtures covering every embed type the survey found', () => {
    const types = new Set(feedItems.map((i) => i.post.embed?.$type ?? '(none)'));
    for (const expected of [
      '(none)',
      'app.bsky.embed.images#view',
      'app.bsky.embed.external#view',
      'app.bsky.embed.record#view',
      'app.bsky.embed.recordWithMedia#view',
      'app.bsky.embed.video#view',
    ]) {
      assert.ok(types.has(expected), `fixtures should include ${expected} (from ${capturedFrom})`);
    }
  });

  it('normalizes every fixture item without throwing', () => {
    for (const item of feedItems) {
      const message = normalize(item, DID);
      assert.ok(message, `normalize returned undefined for ${item.post.uri}`);
    }
  });

  it('produces seconds-precision timestamps, never milliseconds', () => {
    // The publisher does `new Date(date * 1000)`. A millisecond value here would
    // render the embed timestamp roughly 55,000 years in the future.
    const now = Date.now() / 1000;
    for (const item of feedItems) {
      const message = normalize(item, DID)!;
      assert.ok(
        message.date > 1_000_000_000 && message.date < now + 86_400,
        `${item.post.uri} produced an implausible date ${message.date}`,
      );
    }
  });

  it('uses the watched DID as sourceId and the AT-URI as postId', () => {
    for (const item of feedItems) {
      const message = normalize(item, DID)!;
      assert.equal(message.source, 'bluesky');
      assert.equal(message.sourceId, DID);
      const expected = AppBskyFeedDefs.isReasonRepost(item.reason)
        ? `repost:${item.reason.by.did}:${item.post.uri}`
        : item.post.uri;
      assert.equal(message.postId, expected);
    }
  });

  it('never sets albumId, so posts bypass the album collector', () => {
    for (const item of feedItems) {
      assert.equal(normalize(item, DID)!.albumId, undefined);
    }
  });

  it('builds bsky.app permalinks from the AT-URI record key', () => {
    for (const item of feedItems) {
      const message = normalize(item, DID)!;
      const rkey = item.post.uri.split('/').pop();
      assert.ok(message.link?.startsWith('https://bsky.app/profile/'));
      assert.ok(message.link?.endsWith(`/post/${rkey}`), `bad link ${message.link}`);
    }
  });

  it('produces attachment filenames safe for attachment:// matching', () => {
    for (const item of feedItems) {
      for (const media of normalize(item, DID)!.media) {
        assert.match(media.fileName, /^[A-Za-z0-9._-]+$/, `unsafe filename ${media.fileName}`);
        assert.ok(media.fileName.includes('.'), `no extension on ${media.fileName}`);
      }
    }
  });

  it('leaves image size unknown so the fetcher resolves it from Content-Length', () => {
    // record.embed.images[].image.size describes the ORIGINAL blob; the CDN serves a
    // smaller re-encode, so trusting it would skip files that actually fit.
    for (const item of feedItems) {
      for (const media of normalize(item, DID)!.media) {
        assert.equal(media.size, 0);
        assert.equal(media.locator.via, 'url');
      }
    }
  });

  it('extracts every image from an images embed', () => {
    const item = feedItems.find((i) => i.post.embed?.$type === 'app.bsky.embed.images#view')!;
    const expected = (item.post.embed as { images: unknown[] }).images.length;
    const message = normalize(item, DID)!;
    assert.equal(message.media.length, expected);
    assert.ok(message.media.every((m) => m.isImage));
  });

  it('renders a video embed as thumbnail plus a watch link, not as unsupported', () => {
    const item = feedItems.find((i) => i.post.embed?.$type === 'app.bsky.embed.video#view')!;
    const message = normalize(item, DID)!;
    // `playlist` is an HLS manifest Discord cannot host, but nothing is lost.
    assert.equal(message.unsupported, undefined);
    assert.match(message.text, /Watch video on Bluesky/);
    assert.ok(message.media.length <= 1);
    for (const m of message.media) assert.match(m.fileName, /_thumb\.jpg$/);
  });

  it('renders an external link card as a titled link', () => {
    const item = feedItems.find((i) => i.post.embed?.$type === 'app.bsky.embed.external#view')!;
    const message = normalize(item, DID)!;
    const uri = (item.post.embed as { external: { uri: string } }).external.uri;
    assert.match(message.text, /🔗 \[/);
    assert.ok(message.text.includes(uri), 'the card URL should appear in the body');
  });

  it('renders a quote post as a blockquote naming the quoted author', () => {
    const item = feedItems.find((i) => i.post.embed?.$type === 'app.bsky.embed.record#view')!;
    const message = normalize(item, DID)!;
    assert.match(message.text, /^> \*\*.+\*\* \(@.+\)$/m);
  });

  it('renders recordWithMedia as both the media and the quote', () => {
    const item = feedItems.find((i) => i.post.embed?.$type === 'app.bsky.embed.recordWithMedia#view')!;
    const message = normalize(item, DID)!;
    assert.match(message.text, /^> /m, 'should carry a quote block');
    assert.equal(message.unsupported, undefined);
  });

  it('flags an unknown embed type instead of dropping the post', () => {
    const base = feedItems.find((i) => i.post.embed === undefined)!;
    const item = {
      ...base,
      post: { ...base.post, embed: { $type: 'app.bsky.embed.somethingNew#view' } },
    } as AppBskyFeedDefs.FeedViewPost;
    const message = normalize(item, DID)!;
    assert.equal(message.unsupported, 'somethingNew');
  });

  it('returns undefined for an item whose record is not a valid post', () => {
    const base = feedItems[0]!;
    const item = {
      ...base,
      post: { ...base.post, record: { $type: 'app.bsky.feed.like', subject: {} } },
    } as unknown as AppBskyFeedDefs.FeedViewPost;
    assert.equal(normalize(item, DID), undefined);
  });

  it('marks a repost and keeps the original author as the embed author', () => {
    const base = feedItems.find((i) => i.post.embed === undefined)!;
    const item = {
      ...base,
      reason: {
        $type: 'app.bsky.feed.defs#reasonRepost',
        by: { did: 'did:plc:booster', handle: 'booster.test', displayName: 'Booster' },
        indexedAt: '2026-07-30T00:00:00.000Z',
      },
    } as unknown as AppBskyFeedDefs.FeedViewPost;
    const message = normalize(item, DID)!;
    assert.match(message.text, /🔁 _Reposted by Booster_/);
    assert.equal(message.sourceTitle, 'Ingress');
    assert.equal(message.postId, `repost:did:plc:booster:${base.post.uri}`);
  });
});

describe('postLink', () => {
  it('falls back to the DID when the handle is unresolved', () => {
    const uri = 'at://did:plc:abc/app.bsky.feed.post/3kxyz';
    assert.equal(
      postLink(uri, { handle: 'handle.invalid', did: 'did:plc:abc' }),
      'https://bsky.app/profile/did:plc:abc/post/3kxyz',
    );
  });

  it('returns undefined for a malformed URI rather than a broken link', () => {
    assert.equal(postLink('not-a-uri', { handle: 'a.test', did: 'did:plc:abc' }), undefined);
  });
});

describe('applyLinkFacets', () => {
  it('expands a truncated link to its full URL', () => {
    // This is the case the lexicon warns about: the text is shortened for display
    // and only the facet carries the complete URL.
    const text = 'see example.com/a-very-lo...';
    const facets = [
      {
        index: { byteStart: 4, byteEnd: 28 },
        features: [
          { $type: 'app.bsky.richtext.facet#link', uri: 'https://example.com/a-very-long-path?x=1' },
        ],
      },
    ] as never;
    assert.equal(
      applyLinkFacets(text, facets),
      'see [example.com/a-very-lo...](https://example.com/a-very-long-path?x=1)',
    );
  });

  it('leaves the text alone when it already equals the URI', () => {
    const text = 'go https://example.com/';
    const facets = [
      {
        index: { byteStart: 3, byteEnd: 23 },
        features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://example.com/' }],
      },
    ] as never;
    assert.equal(applyLinkFacets(text, facets), text);
  });

  it('uses byte offsets, so emoji before a link do not corrupt the output', () => {
    // '🎉' is 4 bytes in UTF-8 but 2 UTF-16 code units. Slicing the JS string with
    // these byte offsets would cut in the wrong place and mangle the text.
    const text = '🎉 site.example';
    const bytes = Buffer.from(text, 'utf8');
    const start = bytes.indexOf(Buffer.from('site.example', 'utf8'));
    const facets = [
      {
        index: { byteStart: start, byteEnd: start + 12 },
        features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://site.example/full' }],
      },
    ] as never;
    assert.equal(applyLinkFacets(text, facets), '🎉 [site.example](https://site.example/full)');
  });

  it('ignores mention and tag facets', () => {
    const text = 'hi @alice.test #tag';
    const facets = [
      {
        index: { byteStart: 3, byteEnd: 14 },
        features: [{ $type: 'app.bsky.richtext.facet#mention', did: 'did:plc:alice' }],
      },
      {
        index: { byteStart: 15, byteEnd: 19 },
        features: [{ $type: 'app.bsky.richtext.facet#tag', tag: 'tag' }],
      },
    ] as never;
    assert.equal(applyLinkFacets(text, facets), text);
  });

  it('escapes brackets in display text so the markdown link cannot break', () => {
    const text = '[click]';
    const facets = [
      {
        index: { byteStart: 0, byteEnd: 7 },
        features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://e.test/' }],
      },
    ] as never;
    assert.equal(applyLinkFacets(text, facets), '[\\[click\\]](https://e.test/)');
  });

  it('survives out-of-range and overlapping facet offsets', () => {
    const text = 'abc';
    const facets = [
      {
        index: { byteStart: 0, byteEnd: 999 },
        features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://e.test/' }],
      },
      {
        index: { byteStart: 1, byteEnd: 2 },
        features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://other.test/' }],
      },
    ] as never;
    assert.equal(applyLinkFacets(text, facets), '[abc](https://e.test/)');
  });

  it('returns the text unchanged when there are no facets', () => {
    assert.equal(applyLinkFacets('plain', undefined), 'plain');
    assert.equal(applyLinkFacets('plain', [] as never), 'plain');
  });

  it('expands the real truncated links in the captured fixtures', () => {
    // The survey found 42 such facets across 168 posts, so this is load-bearing.
    let expanded = 0;
    for (const item of feedItems) {
      const record = item.post.record as { text?: string; facets?: unknown[] };
      if (!record.facets?.length || !record.text) continue;
      const out = applyLinkFacets(record.text, record.facets as never);
      if (out !== record.text) expanded++;
    }
    assert.ok(expanded > 0, 'fixtures should contain at least one shortened link');
  });
});
