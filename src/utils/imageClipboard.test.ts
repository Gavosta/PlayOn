import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  dataUrlToImageFile,
  extensionForImageMime,
  extractImageUrlFromHtml,
  normalizeImageFileForUpload,
  parseImageUrlCandidate,
} from './imageClipboard.ts';

describe('imageClipboard helpers', () => {
  it('maps image MIME types cleanly to extensions', () => {
    assert.equal(extensionForImageMime('image/jpeg'), 'jpg');
    assert.equal(extensionForImageMime('image/png; charset=utf-8'), 'png');
    assert.equal(extensionForImageMime('image/webp'), 'webp');
    assert.equal(extensionForImageMime('image/avif'), 'avif');
    assert.equal(extensionForImageMime('image/svg+xml'), 'svg');
  });

  it('extracts image URLs from text, uri-list, and HTML img tags', () => {
    assert.equal(
      parseImageUrlCandidate('  https://image.tmdb.org/t/p/original/poster.jpg  '),
      'https://image.tmdb.org/t/p/original/poster.jpg'
    );
    assert.equal(
      extractImageUrlFromHtml('<meta charset="utf-8"><img src="https://cdn.example.com/a.png?w=600&amp;q=80" alt="poster">'),
      'https://cdn.example.com/a.png?w=600&q=80'
    );
    assert.equal(
      parseImageUrlCandidate('<img src="https://cdn.example.com/banner.webp">'),
      'https://cdn.example.com/banner.webp'
    );
    assert.equal(parseImageUrlCandidate('# comment\nhttps://example.com/1.png\n'), 'https://example.com/1.png');
    assert.equal(parseImageUrlCandidate('javascript:alert(1)'), null);
  });

  it('converts base64 data:image URLs to real File objects', () => {
    const file = dataUrlToImageFile(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'banner'
    );
    assert.ok(file);
    assert.equal(file.name, 'banner.png');
    assert.equal(file.type, 'image/png');
    assert.ok(file.size > 0);
  });

  it('normalizes clipboard File names missing extensions', () => {
    const raw = new File([new Uint8Array([1, 2, 3])], 'image', { type: 'image/webp' });
    const normalized = normalizeImageFileForUpload(raw, 'cover');
    assert.equal(normalized.name, 'image.webp');
  });
});
