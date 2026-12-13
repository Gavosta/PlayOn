import assert from 'node:assert/strict';
import test from 'node:test';
import type { MediaItem } from '../types/media.ts';
import { resolveAdjacentMediaItems } from './playerQueue.ts';

function makeItem(overrides: Partial<MediaItem>): MediaItem {
  return {
    id: 'm1',
    title: 'Sample',
    subtitle: '',
    description: '',
    category: 'Film',
    mediaKind: 'video',
    year: 2024,
    durationSec: 1200,
    resolution: '1080p',
    codec: 'h264',
    sizeBytes: 1000,
    filename: 'sample.mp4',
    posterUrl: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    isSample: false,
    visibility: 'external',
    ...overrides,
  };
}

test('resolveAdjacentMediaItems navigates series episodes in season/episode order', () => {
  const ep2 = makeItem({
    id: 'ep2',
    title: 'Episode 2',
    category: 'Séries',
    seriesName: 'Show A',
    seasonNumber: 1,
    episodeNumber: 2,
  });
  const ep1 = makeItem({
    id: 'ep1',
    title: 'Episode 1',
    category: 'Séries',
    seriesName: 'Show A',
    seasonNumber: 1,
    episodeNumber: 1,
  });
  const ep3 = makeItem({
    id: 'ep3',
    title: 'Episode 3',
    category: 'Séries',
    seriesName: 'Show A',
    seasonNumber: 2,
    episodeNumber: 1,
  });
  const other = makeItem({
    id: 'other',
    title: 'Other Show',
    category: 'Séries',
    seriesName: 'Show B',
    seasonNumber: 1,
    episodeNumber: 1,
  });

  const catalog = [ep3, other, ep2, ep1];
  const fromEp2 = resolveAdjacentMediaItems(ep2, catalog);
  assert.equal(fromEp2.previousMedia?.id, 'ep1');
  assert.equal(fromEp2.nextMedia?.id, 'ep3');

  const fromEp1 = resolveAdjacentMediaItems(ep1, catalog);
  assert.equal(fromEp1.previousMedia, null);
  assert.equal(fromEp1.nextMedia?.id, 'ep2');
});

test('resolveAdjacentMediaItems navigates collection films and category films', () => {
  const film1 = makeItem({ id: 'f1', title: 'Saga I', year: 2020, collectionName: 'Saga' });
  const film2 = makeItem({ id: 'f2', title: 'Saga II', year: 2022, collectionName: 'Saga' });
  const standalone = makeItem({ id: 'f3', title: 'Other Film', year: 2023 });

  const fromF1 = resolveAdjacentMediaItems(film1, [film2, film1, standalone]);
  assert.equal(fromF1.previousMedia, null);
  assert.equal(fromF1.nextMedia?.id, 'f2');
});
