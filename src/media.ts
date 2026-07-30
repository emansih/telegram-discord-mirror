/**
 * Media helpers shared by every source's normalizer.
 *
 * These were private to `telegram/normalize.ts` until Bluesky arrived. They are
 * shared rather than duplicated because the `attachment://` matching rule below is
 * an invariant of the Discord side, and enforcing it in two normalizers is how it
 * quietly stops holding in one of them.
 */

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp']);

const MAX_FILENAME_LENGTH = 100;

/**
 * Produces a filename safe to embed in an `attachment://` URL.
 *
 * The publisher references the first image as `attachment://<name>`, and Discord
 * matches that against the uploaded attachment literally — so a space or a
 * non-ASCII character in a source filename would silently break the inline
 * preview. Restricting to a URL-safe charset avoids the whole class of problem.
 */
export function sanitizeFileName(
  name: string,
  fallbackExt: string,
  fallbackStem: string | number,
): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._-]+/, '');

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    // The fallback stem is itself untrusted (a Bluesky record key), so it goes
    // through the same filter rather than straight into the name.
    const stem = String(fallbackStem).replace(/[^A-Za-z0-9._-]/g, '_') || 'file';
    return `${stem}.${fallbackExt}`;
  }
  if (cleaned.length <= MAX_FILENAME_LENGTH) return cleaned;

  // Truncate the stem rather than the extension, so the file still opens.
  const dot = cleaned.lastIndexOf('.');
  if (dot <= 0) return cleaned.slice(0, MAX_FILENAME_LENGTH);
  const ext = cleaned.slice(dot, dot + 12);
  return cleaned.slice(0, MAX_FILENAME_LENGTH - ext.length) + ext;
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function looksLikeImage(fileName: string, mimeType?: string): boolean {
  if (mimeType?.startsWith('image/')) {
    // Discord cannot render SVG inline, and animated stickers are Lottie JSON.
    return !mimeType.includes('svg');
  }
  return IMAGE_EXTENSIONS.has(extensionOf(fileName));
}

export function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
