import assert from 'node:assert/strict';
import test from 'node:test';
import type { MediaItem } from '../types/media';
import { getSavedProgress, getSeriesEpisodesForItem, saveWatchProgress } from './format';

function mediaItem(id: string, category: MediaItem['category'], seriesName: string): MediaItem {
  return {
    id,
    title: id,
    subtitle: '',
    description: '',
    category,
    mediaKind: 'video',
    year: 2026,
    durationSec: 120,
    resolution: '',
    codec: '',
    sizeBytes: 1,
    filename: `${id}.mkv`,
    posterUrl: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    isSample: false,
    visibility: 'external',
    seriesName,
  };
}

test('series episode lookup does not include films with the same series name', () => {
  const episode = mediaItem('episode', 'Séries', 'Example');
  const film = mediaItem('film', 'Film', 'Example');

  assert.deepEqual(getSeriesEpisodesForItem([episode, film], episode), [episode]);
});

test('completed playback is not resumed from a stale partial position', () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>([
    [
      'playon_watch_progress_v3_test-account__default',
      JSON.stringify({
        movie: {
          mediaId: 'movie',
          positionSec: 1800,
          durationSec: 3600,
          updatedAt: 100,
          watched: true,
        },
      }),
    ],
  ]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
  });

  try {
    assert.equal(getSavedProgress('movie', 'default', 'test-account'), 0);
    const replayProgress = saveWatchProgress(
      'movie',
      10,
      false,
      3600,
      'default',
      undefined,
      'test-account'
    );
    assert.equal(replayProgress?.watched, false);
    assert.equal(getSavedProgress('movie', 'default', 'test-account'), 10);

    const pausedNearEnd = saveWatchProgress(
      'movie',
      3450,
      false,
      3600,
      'default',
      undefined,
      'test-account',
      false
    );
    assert.equal(pausedNearEnd?.watched, false);
    assert.equal(getSavedProgress('movie', 'default', 'test-account'), 3450);
  } finally {
    if (originalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
});

test('monotonic timestamps, unsynced local detection, and server merge preserve exit position', async () => {
  const { getUnsyncedLocalProgressEntries, mergeServerProgressMap } = await import('./format');
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
  });

  try {
    const saved = saveWatchProgress(
      'film-1',
      2450,
      false,
      5400,
      'default',
      undefined,
      'test-account',
      false,
      1_700_000_005_001
    );
    assert.equal(saved?.updatedAt, 1_700_000_005_001);
    assert.equal(saved?.clientUpdatedAt, 1_700_000_005_001);

    // Same-second server entry with older position must be detected as unsynced and preserved on merge
    const staleServerMap = {
      'film-1': {
        mediaId: 'film-1',
        positionSec: 2440,
        durationSec: 5400,
        updatedAt: 1_700_000_005_500,
        clientUpdatedAt: 1_700_000_005_000,
        watched: false,
      },
    };
    const unsynced = getUnsyncedLocalProgressEntries(staleServerMap, 'default', 'test-account');
    assert.equal(unsynced.length, 1);
    assert.equal(unsynced[0]?.positionSec, 2450);

    const merged = mergeServerProgressMap(staleServerMap, 'default', 'test-account');
    assert.equal(merged['film-1']?.positionSec, 2450);
  } finally {
    if (originalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
});

test('pre-indexed series, season, and collection lookups match direct scan helpers', async () => {
  const {
    buildSeriesWatchLookup,
    buildWatchCollectionLookup,
    isMediaInCollectionLookup,
    isMediaInWatchlist,
    isSeriesItemWatched,
    isSeriesItemWatchedFromLookup,
    isSeriesSeasonWatchedFromLookup,
  } = await import('./format');

  const s1e1 = { ...mediaItem('ep1', 'Séries', 'MonShow'), seasonNumber: 1, episodeNumber: 1 };
  const s1e2 = { ...mediaItem('ep2', 'Séries', 'MonShow'), seasonNumber: 1, episodeNumber: 2 };
  const s2e1 = { ...mediaItem('ep3', 'Séries', 'MonShow'), seasonNumber: 2, episodeNumber: 1 };
  const film = mediaItem('film-same', 'Film', 'MonShow');
  const catalog = [s1e1, s1e2, s2e1, film];

  const progressMap = {
    ep1: { mediaId: 'ep1', positionSec: 120, durationSec: 120, updatedAt: 1, watched: true },
    ep2: { mediaId: 'ep2', positionSec: 120, durationSec: 120, updatedAt: 2, watched: true },
    ep3: { mediaId: 'ep3', positionSec: 20, durationSec: 120, updatedAt: 3, watched: false },
  };

  const watchLookup = buildSeriesWatchLookup(catalog, progressMap);
  assert.equal(
    isSeriesItemWatchedFromLookup(watchLookup, s1e1, progressMap),
    isSeriesItemWatched(catalog, s1e1, progressMap)
  );
  assert.equal(isSeriesItemWatchedFromLookup(watchLookup, s1e1, progressMap), false);
  assert.equal(isSeriesSeasonWatchedFromLookup(watchLookup, s1e1, 1, progressMap), true);
  assert.equal(isSeriesSeasonWatchedFromLookup(watchLookup, s2e1, 2, progressMap), false);

  const watchlist = [
    { mediaId: 'ep1', seriesName: 'monshow', addedAt: 10, title: 'MonShow', category: 'Séries' as const },
    { mediaId: 'other-film', addedAt: 11, title: 'Other', category: 'Film' as const },
  ];
  const wlLookup = buildWatchCollectionLookup(watchlist);
  assert.equal(
    isMediaInCollectionLookup(wlLookup, s1e2, true),
    isMediaInWatchlist(watchlist, s1e2, true)
  );
  assert.equal(isMediaInCollectionLookup(wlLookup, s1e2, true), true);
  assert.equal(
    isMediaInCollectionLookup(wlLookup, film, false),
    isMediaInWatchlist(watchlist, film, false)
  );
  assert.equal(isMediaInCollectionLookup(wlLookup, film, false), false);
});

test('getFastCoverUrl proxies external Amazon and TMDB artwork through /api/covers/ext', async () => {
  const { getFastCoverUrl } = await import('./format');

  const amazonThumb = getFastCoverUrl(
    'https://m.media-amazon.com/images/M/MV5BZDIyNjBlMzUt._V1_.jpg',
    'thumb'
  );
  assert.equal(
    amazonThumb,
    '/api/covers/ext?url=https%3A%2F%2Fm.media-amazon.com%2Fimages%2FM%2FMV5BZDIyNjBlMzUt._V1_.jpg&w=360'
  );

  const tmdbHero = getFastCoverUrl('https://image.tmdb.org/t/p/original/poster.jpg', 'hero');
  assert.equal(
    tmdbHero,
    '/api/covers/ext?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Fw780%2Fposter.jpg&w=960'
  );

  const alreadyProxied = getFastCoverUrl(
    '/api/covers/ext?url=https%3A%2F%2Fimg.example.com%2Fa.jpg&variant=thumb',
    'hero'
  );
  assert.equal(
    alreadyProxied,
    '/api/covers/ext?url=https%3A%2F%2Fimg.example.com%2Fa.jpg&variant=thumb&w=960'
  );

  const protocolRelative = getFastCoverUrl(
    '//m.media-amazon.com/images/M/MV5BNzM0Y2QwOTUtMDg3NS00MDU4LTllNmItYzEwNmVmZGZkMTljXkEyXkFqcGc@._V1_.jpg',
    'thumb'
  );
  assert.equal(
    protocolRelative,
    '/api/covers/ext?url=https%3A%2F%2Fm.media-amazon.com%2Fimages%2FM%2FMV5BNzM0Y2QwOTUtMDg3NS00MDU4LTllNmItYzEwNmVmZGZkMTljXkEyXkFqcGc%40._V1_.jpg&w=360'
  );

  const proxiedProtocolRelative = getFastCoverUrl(
    '/api/covers/ext?url=%2F%2Fm.media-amazon.com%2Fimages%2FM%2Ftest._V1_.jpg',
    'hero'
  );
  assert.equal(
    proxiedProtocolRelative,
    '/api/covers/ext?url=https%3A%2F%2Fm.media-amazon.com%2Fimages%2FM%2Ftest._V1_.jpg&w=960'
  );

  assert.equal(
    getFastCoverUrl('/https://cdn.example.com/poster.jpg', 'thumb'),
    '/api/covers/ext?url=https%3A%2F%2Fcdn.example.com%2Fposter.jpg&w=360'
  );
  assert.equal(
    getFastCoverUrl('https:/cdn.example.com/poster.jpg', 'thumb'),
    '/api/covers/ext?url=https%3A%2F%2Fcdn.example.com%2Fposter.jpg&w=360'
  );
  assert.equal(
    getFastCoverUrl('m.media-amazon.com/images/poster.jpg', 'thumb'),
    '/api/covers/ext?url=https%3A%2F%2Fm.media-amazon.com%2Fimages%2Fposter.jpg&w=360'
  );
  assert.equal(getFastCoverUrl('/api/covers/local-cover.jpg', 'thumb'), '/api/covers/local-cover.jpg?w=360');
  assert.equal(getFastCoverUrl('data:image/png;base64,AAAA', 'thumb'), 'data:image/png;base64,AAAA');
});

test('normalizeExternalImageUrl and isSafeLocalCoverFallback guard against direct third-party cover loads', async () => {
  const { isSafeLocalCoverFallback, normalizeExternalImageUrl } = await import('./format');

  assert.equal(
    normalizeExternalImageUrl('//m.media-amazon.com/images/a.jpg'),
    'https://m.media-amazon.com/images/a.jpg'
  );
  assert.equal(
    normalizeExternalImageUrl('/https://m.media-amazon.com/images/a.jpg'),
    'https://m.media-amazon.com/images/a.jpg'
  );
  assert.equal(
    normalizeExternalImageUrl('https:/m.media-amazon.com/images/a.jpg'),
    'https://m.media-amazon.com/images/a.jpg'
  );
  assert.equal(
    normalizeExternalImageUrl('m.media-amazon.com/images/a.jpg'),
    'https://m.media-amazon.com/images/a.jpg'
  );
  assert.equal(normalizeExternalImageUrl('/api/covers/item.jpg'), '/api/covers/item.jpg');

  assert.equal(isSafeLocalCoverFallback('/api/covers/item.jpg'), true);
  assert.equal(isSafeLocalCoverFallback('data:image/png;base64,AAAA'), true);
  assert.equal(isSafeLocalCoverFallback('blob:https://playon.local/123'), true);
  assert.equal(isSafeLocalCoverFallback('/pwa-192.png'), true);
  assert.equal(isSafeLocalCoverFallback('/api/covers/ext?url=https://example.com/a.jpg'), false);
  assert.equal(isSafeLocalCoverFallback('//m.media-amazon.com/images/a.jpg'), false);
  assert.equal(isSafeLocalCoverFallback('https://m.media-amazon.com/images/a.jpg'), false);
});

