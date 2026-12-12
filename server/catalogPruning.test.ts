import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pruneMissingHostMedia } from './catalogPruning';

test('prunes deleted media only from accessible registered folders', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-catalog-prune-'));
  try {
    const library = path.join(tempDir, 'library');
    const outsidePath = path.join(tempDir, 'upload.mkv');
    fs.mkdirSync(library);
    const existingPath = path.join(library, 'still-here.mkv');
    fs.writeFileSync(existingPath, 'media');

    const catalog = [
      { id: 'existing', sourcePath: existingPath },
      { id: 'deleted', sourcePath: path.join(library, 'deleted.mkv') },
      { id: 'outside', sourcePath: outsidePath },
    ];
    const result = pruneMissingHostMedia(catalog, [{ path: library }]);

    assert.deepEqual(result.items.map((item) => item.id), ['existing', 'outside']);
    assert.equal(result.removedCount, 1);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('preserves catalog entries when their registered folder is unavailable', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-catalog-prune-'));
  try {
    const unavailableFolder = path.join(tempDir, 'offline', 'library');
    const catalog = [
      { id: 'offline-folder-media', sourcePath: path.join(unavailableFolder, 'movie.mkv') },
    ];
    const result = pruneMissingHostMedia(catalog, [{ path: unavailableFolder }]);

    assert.equal(result.items, catalog);
    assert.equal(result.removedCount, 0);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
