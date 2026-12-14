import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { normalizeExternalImageUrl, resolveCoverFilePath } from './coverCache.ts';

describe('server coverCache helpers', () => {
  it('normalizes protocol-relative and malformed external cover URLs to https://', () => {
    assert.equal(
      normalizeExternalImageUrl('//m.media-amazon.com/images/M/test._V1_.jpg'),
      'https://m.media-amazon.com/images/M/test._V1_.jpg'
    );
    assert.equal(
      normalizeExternalImageUrl('/https://m.media-amazon.com/images/M/test._V1_.jpg'),
      'https://m.media-amazon.com/images/M/test._V1_.jpg'
    );
    assert.equal(
      normalizeExternalImageUrl('https:/m.media-amazon.com/images/M/test._V1_.jpg'),
      'https://m.media-amazon.com/images/M/test._V1_.jpg'
    );
    assert.equal(
      normalizeExternalImageUrl('http:/cdn.example.com/poster.png'),
      'http://cdn.example.com/poster.png'
    );
  });

  it('rejects private/loopback external URLs and safely resolves local covers', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-covers-test-'));
    try {
      const localCover = path.join(tmpDir, 'poster-1.jpg');
      fs.writeFileSync(localCover, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

      assert.equal(await resolveCoverFilePath(tmpDir, 'http://127.0.0.1/secret.jpg'), null);
      assert.equal(await resolveCoverFilePath(tmpDir, '//localhost/secret.jpg'), null);
      assert.equal(await resolveCoverFilePath(tmpDir, '/api/covers/../secret.jpg'), null);
      assert.equal(await resolveCoverFilePath(tmpDir, '/api/covers/poster-1.jpg?w=360'), localCover);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
