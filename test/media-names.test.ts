import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extensionOf, looksLikeImage, megabytes, sanitizeFileName } from '../src/media.js';

describe('sanitizeFileName', () => {
  it('leaves an already-safe name alone', () => {
    assert.equal(sanitizeFileName('photo_1.jpg', 'jpg', 'x'), 'photo_1.jpg');
  });

  it('replaces characters that would break attachment:// matching', () => {
    // Discord matches attachment://<name> literally, so a space silently kills the
    // inline preview rather than erroring.
    assert.equal(sanitizeFileName('my holiday pic.jpg', 'jpg', 'x'), 'my_holiday_pic.jpg');
  });

  it('collapses runs of replacements', () => {
    assert.equal(sanitizeFileName('a   b.png', 'png', 'x'), 'a_b.png');
  });

  it('strips leading dots so no hidden or traversal name is produced', () => {
    assert.equal(sanitizeFileName('...evil.jpg', 'jpg', 'x'), 'evil.jpg');
  });

  it('falls back for a name that sanitizes to nothing', () => {
    assert.equal(sanitizeFileName('***', 'jpg', 'post1'), 'post1.jpg');
    assert.equal(sanitizeFileName('..', 'jpg', 'post1'), 'post1.jpg');
    assert.equal(sanitizeFileName('', 'jpg', 'post1'), 'post1.jpg');
  });

  it('sanitizes the fallback stem too', () => {
    // The stem is a record key or message id from upstream — also untrusted.
    assert.equal(sanitizeFileName('***', 'jpg', 'a/b c'), 'a_b_c.jpg');
  });

  it('accepts a numeric fallback stem', () => {
    assert.equal(sanitizeFileName('***', 'ogg', 8388608), '8388608.ogg');
  });

  it('truncates the stem but keeps the extension, so the file still opens', () => {
    const out = sanitizeFileName(`${'a'.repeat(300)}.jpeg`, 'jpg', 'x');
    assert.ok(out.length <= 100);
    assert.ok(out.endsWith('.jpeg'));
  });

  it('never emits a character outside the safe set', () => {
    for (const input of ['üñïçø∂é.jpg', '日本語.png', 'a\\b:c*d?.gif', 'e|f"g<h>.webp']) {
      assert.match(sanitizeFileName(input, 'bin', 'x'), /^[A-Za-z0-9._-]+$/);
    }
  });
});

describe('looksLikeImage', () => {
  it('trusts an image mime type', () => {
    assert.equal(looksLikeImage('whatever', 'image/png'), true);
  });

  it('rejects SVG, which Discord cannot render inline', () => {
    assert.equal(looksLikeImage('a.svg', 'image/svg+xml'), false);
  });

  it('falls back to the extension when no mime type is given', () => {
    assert.equal(looksLikeImage('a.JPG'), true);
    assert.equal(looksLikeImage('a.webp'), true);
    assert.equal(looksLikeImage('a.tgs'), false);
    assert.equal(looksLikeImage('noextension'), false);
  });
});

describe('extensionOf', () => {
  it('lowercases and ignores a leading dot', () => {
    assert.equal(extensionOf('A.JPEG'), 'jpeg');
    assert.equal(extensionOf('.bashrc'), '');
    assert.equal(extensionOf('none'), '');
    assert.equal(extensionOf('a.b.c'), 'c');
  });
});

describe('megabytes', () => {
  it('formats for display in a skip note', () => {
    assert.equal(megabytes(10 * 1024 * 1024), '10.0 MB');
    assert.equal(megabytes(1_572_864), '1.5 MB');
  });
});
