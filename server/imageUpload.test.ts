import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  detectImageFormat,
  detectImageMagicFormat,
  isCoverEmbeddingRecoverableError,
} from './imageUpload.ts';

describe('server imageUpload helpers', () => {
  it('detects JPEG, PNG, WebP, GIF, AVIF, BMP and SVG by magic bytes even without extension', () => {
    assert.deepEqual(detectImageFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), 'clipboard'), {
      ext: '.jpg',
      mimeType: 'image/jpeg',
    });
    assert.deepEqual(
      detectImageFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ''),
      { ext: '.png', mimeType: 'image/png' }
    );
    assert.deepEqual(
      detectImageFormat(Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1'), 'image'),
      { ext: '.webp', mimeType: 'image/webp' }
    );
    assert.deepEqual(detectImageFormat(Buffer.from('GIF89a\x01\x00', 'latin1'), 'anim'), {
      ext: '.gif',
      mimeType: 'image/gif',
    });
    assert.deepEqual(
      detectImageFormat(Buffer.from('\x00\x00\x00\x1cftypavif\x00\x00\x00\x00', 'latin1'), 'img'),
      { ext: '.avif', mimeType: 'image/avif' }
    );
    assert.deepEqual(detectImageFormat(Buffer.from('BM\x00\x00\x00\x00', 'latin1'), 'paste'), {
      ext: '.bmp',
      mimeType: 'image/bmp',
    });
    assert.deepEqual(detectImageFormat(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), ''), {
      ext: '.svg',
      mimeType: 'image/svg+xml',
    });
  });

  it('prefers real magic bytes over misleading filename extensions', () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.deepEqual(detectImageFormat(pngBytes, 'cover.jpg'), {
      ext: '.png',
      mimeType: 'image/png',
    });
  });

  it('falls back to content-type or allowed filename extensions when needed', () => {
    const genericBuf = Buffer.from('0123456789abcdef');
    assert.deepEqual(detectImageFormat(genericBuf, 'poster.jfif', 'application/octet-stream'), {
      ext: '.jpg',
      mimeType: 'image/jpeg',
    });
    assert.deepEqual(detectImageFormat(genericBuf, 'pasted', 'image/webp; charset=utf-8'), {
      ext: '.webp',
      mimeType: 'image/webp',
    });
    assert.equal(detectImageMagicFormat(Buffer.from('<html>not an image</html>')), null);
    assert.equal(detectImageFormat(Buffer.from('<html>bad</html>'), 'index.html', 'text/html'), null);
  });

  it('recognizes recoverable cover embedding errors', () => {
    assert.equal(
      isCoverEmbeddingRecoverableError(new Error('Le format du fichier n’a pas intégré la pochette.')),
      true
    );
    assert.equal(
      isCoverEmbeddingRecoverableError(
        new Error('L’intégration de pochette n’est pas prise en charge pour les fichiers .avi.')
      ),
      true
    );
    assert.equal(isCoverEmbeddingRecoverableError(new Error('Disk full')), false);
  });
});
