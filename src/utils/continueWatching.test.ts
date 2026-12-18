import assert from 'node:assert/strict';
import test from 'node:test';
import type { MediaItem, WatchProgressEntry } from '../types/media.ts';
import { buildContinueWatchingItems } from './continueWatching.ts';

function makeEpisode(
  id: string,
  seriesName: string,
  seasonNumber: number,
  episodeNumber: number,
  posterUrl = ''
): MediaItem {
  return {
    id,
    title: `Épisode ${episodeNumber}`,
    subtitle: `${seriesName} S${seasonNumber}E${episodeNumber}`,
    description: '',
    category: 'Séries',
    mediaKind: 'video',
    year: 2024,
    durationSec: 2700,
    resolution: '1080p',
    codec: 'h264',
    sizeBytes: 1_000_000,
    filename: `${seriesName}-S0${seasonNumber}E0${episodeNumber}.mp4`,
    posterUrl,
    seriesName,
    seasonNumber,
    episodeNumber,
    createdAt: '2026-01-01T00:00:00.000Z',
    isSample: false,
    visibility: 'lan',
  };
}

function makeMovie(id: string, title: string): MediaItem {
  return {
    id,
    title,
    subtitle: title,
    description: '',
    category: 'Film',
    mediaKind: 'video',
    year: 2024,
    durationSec: 6000,
    resolution: '1080p',
    codec: 'h264',
    sizeBytes: 2_000_000,
    filename: `${id}.mp4`,
    posterUrl: `/covers/${id}.jpg`,
    createdAt: '2026-01-01T00:00:00.000Z',
    isSample: false,
    visibility: 'lan',
  };
}

function makeProgress(
  mediaId: string,
  positionSec: number,
  durationSec: number,
  updatedAt: number,
  watched?: boolean
): WatchProgressEntry {
  return {
    mediaId,
    positionSec,
    durationSec,
    updatedAt,
    ...(watched !== undefined ? { watched } : {}),
  };
}

test('keeps series in Continue Watching on next episode when current episode is finished and season is incomplete', () => {
  const catalog = [
    makeEpisode('ep1', 'Severance', 1, 1, '/covers/sev.jpg'),
    makeEpisode('ep2', 'Severance', 1, 2, ''),
    makeEpisode('ep3', 'Severance', 1, 3, ''),
  ];
  const progressMap: Record<string, WatchProgressEntry> = {
    // Watched into the last 4 minutes (auto-completed)
    ep1: makeProgress('ep1', 2500, 2700, 10_000, true),
  };

  const items = buildContinueWatchingItems(catalog, progressMap);
  assert.equal(items.length, 1);
  assert.equal(items[0].item.id, 'ep2');
  assert.equal(items[0].isUpNextEpisode, true);
  assert.equal(items[0].progressPercent, 0);
  assert.equal(items[0].updatedAt, 10_000);
  assert.equal(items[0].item.posterUrl, '/covers/sev.jpg');
});

test('keeps partially watched episode prioritized over Up Next until that episode finishes', () => {
  const catalog = [
    makeEpisode('ep1', 'Dark', 1, 1, '/covers/dark.jpg'),
    makeEpisode('ep2', 'Dark', 1, 2, '/covers/dark.jpg'),
    makeEpisode('ep3', 'Dark', 1, 3, '/covers/dark.jpg'),
  ];
  const progressMap: Record<string, WatchProgressEntry> = {
    ep1: makeProgress('ep1', 2700, 2700, 10_000, true),
    ep2: makeProgress('ep2', 900, 2700, 20_000, false),
  };

  const items = buildContinueWatchingItems(catalog, progressMap);
  assert.equal(items.length, 1);
  assert.equal(items[0].item.id, 'ep2');
  assert.equal(items[0].isUpNextEpisode, false);
  assert.equal(items[0].progressPercent, 33);
});

test('keeps series visible if earlier episode in the same season was skipped when finale finishes', () => {
  const catalog = [
    makeEpisode('ep1', 'Andor', 1, 1),
    makeEpisode('ep2', 'Andor', 1, 2),
    makeEpisode('ep3', 'Andor', 1, 3),
  ];
  const progressMap: Record<string, WatchProgressEntry> = {
    ep1: makeProgress('ep1', 2700, 2700, 10_000, true),
    ep3: makeProgress('ep3', 2700, 2700, 30_000, true),
  };

  const items = buildContinueWatchingItems(catalog, progressMap);
  assert.equal(items.length, 1);
  assert.equal(items[0].item.id, 'ep2');
  assert.equal(items[0].isUpNextEpisode, true);
});

test('advances to next season when current season finishes and removes series once all episodes are finished', () => {
  const catalog = [
    makeEpisode('s1e1', 'Silo', 1, 1),
    makeEpisode('s1e2', 'Silo', 1, 2),
    makeEpisode('s2e1', 'Silo', 2, 1),
  ];

  const afterS1 = buildContinueWatchingItems(catalog, {
    s1e1: makeProgress('s1e1', 2700, 2700, 1_000, true),
    s1e2: makeProgress('s1e2', 2700, 2700, 2_000, true),
  });
  assert.equal(afterS1.length, 1);
  assert.equal(afterS1[0].item.id, 's2e1');
  assert.equal(afterS1[0].isUpNextEpisode, true);

  const allDone = buildContinueWatchingItems(catalog, {
    s1e1: makeProgress('s1e1', 2700, 2700, 1_000, true),
    s1e2: makeProgress('s1e2', 2700, 2700, 2_000, true),
    s2e1: makeProgress('s2e1', 2700, 2700, 3_000, true),
  });
  assert.equal(allDone.length, 0);
});

test('handles standalone movies normally alongside unfinished series', () => {
  const catalog = [
    makeMovie('m1', 'Inception'),
    makeMovie('m2', 'Interstellar'),
    makeEpisode('ep1', 'Fallout', 1, 1),
    makeEpisode('ep2', 'Fallout', 1, 2),
  ];
  const items = buildContinueWatchingItems(catalog, {
    m1: makeProgress('m1', 1500, 6000, 15_000),
    m2: makeProgress('m2', 5900, 6000, 25_000, true),
    ep1: makeProgress('ep1', 2600, 2700, 30_000, true),
  });

  assert.deepEqual(
    items.map((x) => x.item.id),
    ['ep2', 'm1']
  );
});
