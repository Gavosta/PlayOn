import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import type { HostFolderEntry, MediaItem } from '../src/types/media.ts';
import {
  deduplicateCatalogItems,
  deduplicateHostFolders,
  isAuxiliaryHostDirectoryName,
  isAuxiliaryHostMediaFilename,
  isAuxiliaryHostRelativePath,
  normalizeHostPathKey,
} from './hostSyncDedup.ts';

function makeMovie(overrides: Partial<MediaItem>): MediaItem {
  return {
    id: 'm1',
    title: 'Victorian Psycho',
    subtitle: 'Films · Fichier source intact',
    description: 'Indexé depuis Films (Victorian Psycho (2026).mkv).',
    category: 'Film',
    mediaKind: 'video',
    year: 2026,
    durationSec: 0,
    resolution: 'Flux hôte',
    codec: 'MKV',
    sizeBytes: 1024,
    filename: 'Victorian Psycho (2026).mkv',
    posterUrl: '',
    createdAt: '2026-12-16T10:00:00.000Z',
    isSample: false,
    visibility: 'external',
    ...overrides,
  };
}

test('normalizeHostPathKey treats Windows drive and folder casing variants identically', () => {
  const upper = normalizeHostPathKey('D:\\Films\\Victorian Psycho (2026).mkv', 'win32');
  const lower = normalizeHostPathKey('d:\\films\\victorian psycho (2026).mkv', 'win32');
  assert.equal(upper, lower);

  const dirWithSlash = normalizeHostPathKey('D:\\Films\\', 'win32');
  const dirWithoutSlash = normalizeHostPathKey('d:\\films', 'win32');
  assert.equal(dirWithSlash, dirWithoutSlash);
});

test('skips sample, trailer, extras, and macOS sidecar files without blocking real titles', () => {
  assert.equal(isAuxiliaryHostDirectoryName('Sample'), true);
  assert.equal(isAuxiliaryHostDirectoryName('Trailers'), true);
  assert.equal(isAuxiliaryHostDirectoryName('Extras'), true);
  assert.equal(isAuxiliaryHostDirectoryName('@eaDir'), true);
  assert.equal(isAuxiliaryHostDirectoryName('Victorian Psycho (2026)'), false);

  assert.equal(isAuxiliaryHostMediaFilename('sample.mkv'), true);
  assert.equal(isAuxiliaryHostMediaFilename('Victorian.Psycho.2026-sample.mkv'), true);
  assert.equal(isAuxiliaryHostMediaFilename('sample-victorian.psycho.mkv'), true);
  assert.equal(isAuxiliaryHostMediaFilename('Victorian.Psycho.2026.trailer.mp4'), true);
  assert.equal(isAuxiliaryHostMediaFilename('._Victorian.Psycho.2026.mkv'), true);

  assert.equal(isAuxiliaryHostMediaFilename('Victorian Psycho (2026).mkv'), false);
  assert.equal(isAuxiliaryHostMediaFilename('The Trailer Park (2015).mkv'), false);
  assert.equal(isAuxiliaryHostMediaFilename('Sample Title (2020).mkv'), false);

  assert.equal(
    isAuxiliaryHostRelativePath(path.join('Victorian Psycho (2026)', 'Sample', 'clip.mkv')),
    true
  );
  assert.equal(
    isAuxiliaryHostRelativePath(path.join('Victorian Psycho (2026)', 'Victorian Psycho (2026).mkv')),
    false
  );
});

test('deduplicateCatalogItems removes unenriched duplicate and preserves entry with cover art', () => {
  const blankFirst = makeMovie({
    id: 'host-blank',
    sourcePath: 'D:\\Films\\Victorian Psycho (2026).mkv',
    posterUrl: '',
  });
  const enrichedSecond = makeMovie({
    id: 'host-enriched',
    sourcePath: 'd:\\films\\victorian psycho (2026).mkv',
    posterUrl: 'https://image.tmdb.org/t/p/w500/victorian.jpg',
    backdropUrl: 'https://image.tmdb.org/t/p/w1280/victorian-bg.jpg',
    description: 'Synopsis complet du film.',
    metadataSource: 'IMDb',
  });
  const anotherMovie = makeMovie({
    id: 'host-other',
    title: 'Autre Film',
    sourcePath: 'D:\\Films\\Autre Film (2025).mkv',
  });

  const result = deduplicateCatalogItems(
    [blankFirst, enrichedSecond, anotherMovie],
    (item) => normalizeHostPathKey(item.sourcePath || '', 'win32')
  );

  assert.equal(result.removedCount, 1);
  assert.deepEqual(
    result.items.map((item) => item.id),
    ['host-enriched', 'host-other']
  );
  assert.deepEqual(
    result.removedItems.map((item) => item.id),
    ['host-blank']
  );
});

test('deduplicateHostFolders removes duplicate folder entries while preserving nested category folders', () => {
  const folders: HostFolderEntry[] = [
    {
      id: 'f1',
      path: 'D:\\Films',
      label: 'Films',
      defaultCategory: 'Film',
      visibility: 'external',
      addedAt: '2026-12-01T00:00:00.000Z',
      lastScanCount: 1,
      existsOnHost: true,
    },
    {
      id: 'f2',
      path: 'd:\\films\\',
      label: 'Films bis',
      defaultCategory: 'Film',
      visibility: 'external',
      addedAt: '2026-12-02T00:00:00.000Z',
      lastScanCount: 1,
      existsOnHost: true,
    },
    {
      id: 'f3',
      path: 'D:\\Films\\Animation',
      label: 'Animation',
      defaultCategory: 'Animation',
      visibility: 'external',
      addedAt: '2026-12-03T00:00:00.000Z',
      lastScanCount: 1,
      existsOnHost: true,
    },
  ];

  const result = deduplicateHostFolders(folders, 'win32');
  assert.equal(result.removedCount, 1);
  assert.deepEqual(
    result.folders.map((f) => f.id),
    ['f1', 'f3']
  );
});
