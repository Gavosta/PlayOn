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

test('DLNA marks series watched at 6 minutes remaining and films at 15 minutes remaining', async () => {
  const { isDlnaPlaybackAtCredits, isPlaybackAtCredits } = await import('./format');

  const episodeCtx = {
    category: 'Séries' as const,
    mediaKind: 'video' as const,
    seasonNumber: 1,
    episodeNumber: 1,
  };
  const filmCtx = { category: 'Film' as const, mediaKind: 'video' as const };
  const docCtx = { category: 'Documentaire' as const, mediaKind: 'video' as const };

  // 22-minute series episode (1320s): false at 7 min left, true at 6 min left
  assert.equal(isDlnaPlaybackAtCredits(900, 1320, episodeCtx), false);
  assert.equal(isDlnaPlaybackAtCredits(959, 1320, episodeCtx), false);
  assert.equal(isDlnaPlaybackAtCredits(960, 1320, episodeCtx), true);

  // 45-minute series episode (2700s): false at 6m01s left, true at 6m00s left
  assert.equal(isDlnaPlaybackAtCredits(2339, 2700, episodeCtx), false);
  assert.equal(isDlnaPlaybackAtCredits(2340, 2700, episodeCtx), true);

  // 1h40 film (6000s): false at 15m01s left, true at 15m00s left
  assert.equal(isDlnaPlaybackAtCredits(5099, 6000, filmCtx), false);
  assert.equal(isDlnaPlaybackAtCredits(5100, 6000, filmCtx), true);

  // Standalone 50-minute documentary film (3000s): true at 15m00s left
  assert.equal(isDlnaPlaybackAtCredits(2099, 3000, docCtx), false);
  assert.equal(isDlnaPlaybackAtCredits(2100, 3000, docCtx), true);

  // Short 30-minute film (1800s): ratio 0.5 at 15m00s left -> true
  assert.equal(isDlnaPlaybackAtCredits(899, 1800, filmCtx), false);
  assert.equal(isDlnaPlaybackAtCredits(900, 1800, filmCtx), true);

  // Ultra-short clip (270s): does not falsely mark watched at 30s
  assert.equal(isDlnaPlaybackAtCredits(30, 270, episodeCtx), false);
  assert.equal(isDlnaPlaybackAtCredits(255, 270, episodeCtx), true);

  // Non-DLNA thresholds remain unchanged (4 min series / 11 min film)
  assert.equal(isPlaybackAtCredits(2340, 2700, episodeCtx), false);
  assert.equal(isPlaybackAtCredits(5100, 6000, filmCtx), false);
});

test('episodes are marked watched at 4 minutes remaining and films at 11 minutes remaining', async () => {
  const { isPlaybackAtCredits, isWatchEntryCompleted } = await import('./format');

  const episodeCtx = { category: 'Séries' as const, mediaKind: 'video' as const, seasonNumber: 1, episodeNumber: 1 };
  const filmCtx = { category: 'Film' as const, mediaKind: 'video' as const };
  const docCtx = { category: 'Documentaire' as const, mediaKind: 'video' as const };

  // 22-minute episode (1320s): false at 11 min and 5 min remaining, true at 4 min remaining
  assert.equal(isPlaybackAtCredits(660, 1320, episodeCtx), false);
  assert.equal(isPlaybackAtCredits(1020, 1320, episodeCtx), false);
  assert.equal(isPlaybackAtCredits(1080, 1320, episodeCtx), true);

  // 45-minute episode (2700s): false at 11 min and 5 min remaining, true at 4 min remaining
  assert.equal(isPlaybackAtCredits(2040, 2700, episodeCtx), false);
  assert.equal(isPlaybackAtCredits(2400, 2700, episodeCtx), false);
  assert.equal(isPlaybackAtCredits(2460, 2700, episodeCtx), true);

  // 1h40 film (6000s): false at 12 min remaining, true at 11 min remaining and 4 min remaining
  assert.equal(isPlaybackAtCredits(5280, 6000, filmCtx), false);
  assert.equal(isPlaybackAtCredits(5340, 6000, filmCtx), true);
  assert.equal(isPlaybackAtCredits(5760, 6000, filmCtx), true);

  // Standalone 50-minute documentary film (3000s): true at 11 min remaining
  assert.equal(isPlaybackAtCredits(2339, 3000, docCtx), false);
  assert.equal(isPlaybackAtCredits(2340, 3000, docCtx), true);

  // Default fallback without media metadata preserves 4-minute threshold
  assert.equal(isPlaybackAtCredits(5700, 6000), false);
  assert.equal(isPlaybackAtCredits(5760, 6000), true);

  // 6-minute short episode (360s): true at 4 min remaining (120s = 33%)
  assert.equal(isPlaybackAtCredits(60, 360, episodeCtx), false);
  assert.equal(isPlaybackAtCredits(120, 360, episodeCtx), true);

  // 4m30s short clip (270s): does not falsely mark watched at 30s
  assert.equal(isPlaybackAtCredits(30, 270), false);
  assert.equal(isPlaybackAtCredits(255, 270), true);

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
    const epAt11MinLeft = saveWatchProgress(
      'ep-45m-early',
      2040,
      false,
      2700,
      'default',
      episodeCtx,
      'test-4min'
    );
    assert.equal(epAt11MinLeft?.watched, undefined);
    assert.equal(isWatchEntryCompleted(epAt11MinLeft, 2700, episodeCtx), false);
    assert.equal(getSavedProgress('ep-45m-early', 'default', 'test-4min'), 2040);

    const epAt4MinLeft = saveWatchProgress(
      'ep-45m',
      2460,
      false,
      2700,
      'default',
      episodeCtx,
      'test-4min'
    );
    assert.equal(epAt4MinLeft?.watched, true);
    assert.equal(isWatchEntryCompleted(epAt4MinLeft, 2700, episodeCtx), true);
    assert.equal(getSavedProgress('ep-45m', 'default', 'test-4min'), 0);

    const filmAt11MinLeft = saveWatchProgress(
      'film-100m',
      5340,
      false,
      6000,
      'default',
      filmCtx,
      'test-4min'
    );
    assert.equal(filmAt11MinLeft?.watched, true);
    assert.equal(isWatchEntryCompleted(filmAt11MinLeft, 6000, filmCtx), true);
    assert.equal(getSavedProgress('film-100m', 'default', 'test-4min'), 0);
  } finally {
    if (originalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
});

test('audio track label and menu builders normalize French/English metadata tracks cleanly', async () => {
  const {
    buildAudioTrackMenuOptions,
    formatAudioTrackButtonLabel,
    normalizeAudioLangCode,
  } = await import('./format');

  assert.equal(normalizeAudioLangCode('fre', undefined), 'fr');
  assert.equal(normalizeAudioLangCode('eng', undefined), 'en');
  assert.equal(normalizeAudioLangCode('und', 'TrueFrench VFF 5.1'), 'fr');

  const dualTracks = [
    { streamIndex: 1, audioIndex: 0, language: 'fre', title: 'Français VFF', codec: 'ac3', channelLayout: '5.1', channels: 6, label: 'Français' },
    { streamIndex: 2, audioIndex: 1, language: 'eng', title: 'English DTS-HD', codec: 'dts', channelLayout: '5.1', channels: 6, label: 'Anglais' },
  ];
  assert.equal(formatAudioTrackButtonLabel(dualTracks[0], dualTracks), 'Français');
  assert.equal(formatAudioTrackButtonLabel(dualTracks[1], dualTracks), 'Anglais');

  const dualOptions = buildAudioTrackMenuOptions(dualTracks);
  assert.equal(dualOptions.length, 2);
  assert.equal(dualOptions[0].primary, 'Français');
  assert.equal(dualOptions[0].available, true);
  assert.equal(dualOptions[1].primary, 'Anglais');
  assert.equal(dualOptions[1].available, true);

  const frenchOnly = [dualTracks[0]];
  const singleOptions = buildAudioTrackMenuOptions(frenchOnly);
  assert.equal(singleOptions.length, 2);
  assert.equal(singleOptions[0].available, true);
  assert.equal(singleOptions[1].primary, 'Anglais');
  assert.equal(singleOptions[1].available, false);
});

test('formatSeasonEpisodeOnly renders only season and episode without series title', async () => {
  const { formatSeasonEpisodeOnly } = await import('./format');
  assert.equal(
    formatSeasonEpisodeOnly({ seasonNumber: 1, episodeNumber: 4 }),
    'Saison 1 · Épisode 4'
  );
  assert.equal(formatSeasonEpisodeOnly({ seasonNumber: 2 }), 'Saison 2');
  assert.equal(formatSeasonEpisodeOnly({ episodeNumber: 7 }), 'Épisode 7');
  assert.equal(formatSeasonEpisodeOnly({}), '');
});

test('formatPlayerSubtitle renders season and episode for series and omits category/resolution for films', async () => {
  const { formatPlayerSubtitle } = await import('./format');
  assert.equal(
    formatPlayerSubtitle({
      title: 'The Last Kingdom',
      seriesName: 'The Last Kingdom',
      seasonNumber: 2,
      episodeNumber: 5,
      category: 'Séries',
      resolution: '1920x960 (1080p)',
    }),
    'Saison 2 · Épisode 5'
  );
  assert.equal(
    formatPlayerSubtitle({
      title: 'Pilot',
      seriesName: 'Breaking Bad',
      seasonNumber: 1,
      episodeNumber: 1,
      category: 'Séries',
      resolution: '1920x1080 (1080p)',
    }),
    'Breaking Bad · Saison 1 · Épisode 1'
  );
  assert.equal(
    formatPlayerSubtitle({
      title: 'Dark',
      seriesName: 'Dark',
      subtitle: 'Dark · S03E08',
      category: 'Séries',
      resolution: '1920x1080 (1080p)',
    }),
    'Saison 3 · Épisode 8'
  );
  assert.equal(
    formatPlayerSubtitle({
      title: 'Inception',
      category: 'Film',
      resolution: '1920x1080 (1080p)',
    }),
    ''
  );
});

test('audio track resolution honors container default and does not mislabel untagged VO as Anglais', async () => {
  const {
    buildAudioTrackMenuOptions,
    formatAudioTrackButtonLabel,
    normalizeAudioLangCode,
    resolvePreferredAudioTrackIndex,
  } = await import('./format');

  assert.equal(normalizeAudioLangCode('und', 'VO'), undefined);
  assert.equal(normalizeAudioLangCode(undefined, 'Piste 1 · VO · E-AC3 5.1'), undefined);
  assert.equal(normalizeAudioLangCode('ENG', 'VO'), 'en');
  assert.equal(normalizeAudioLangCode('FRA', 'VF'), 'fr');

  const dualTracksWithFrenchDefault = [
    {
      audioIndex: 0,
      streamIndex: 1,
      codec: 'E-AC3',
      channels: 6,
      channelLayout: '5.1',
      language: 'ENG',
      title: 'VO',
      label: 'Piste 1 · ENG · VO · E-AC3 5.1',
      isDefault: false,
    },
    {
      audioIndex: 1,
      streamIndex: 2,
      codec: 'E-AC3',
      channels: 6,
      channelLayout: '5.1',
      language: 'FRA',
      title: 'VF',
      label: 'Piste 2 · FRA · VF · E-AC3 5.1',
      isDefault: true,
    },
  ];
  const sampleMovie = { ...mediaItem('film-multi', 'Film', 'Film Multi'), seriesName: undefined };

  assert.equal(
    resolvePreferredAudioTrackIndex(sampleMovie, dualTracksWithFrenchDefault, null),
    1
  );
  assert.equal(
    resolvePreferredAudioTrackIndex(sampleMovie, dualTracksWithFrenchDefault, {
      preferredAudioLanguage: 'en',
      updatedAt: 1,
    }),
    0
  );
  assert.equal(
    formatAudioTrackButtonLabel(dualTracksWithFrenchDefault[1], dualTracksWithFrenchDefault),
    'Français'
  );

  const frenchOnlyMenu = buildAudioTrackMenuOptions([dualTracksWithFrenchDefault[1]]);
  assert.equal(frenchOnlyMenu.length, 2);
  assert.equal(frenchOnlyMenu[0].primary, 'Français');
  assert.equal(frenchOnlyMenu[0].available, true);
  assert.equal(frenchOnlyMenu[1].primary, 'Anglais');
  assert.equal(frenchOnlyMenu[1].available, false);

  const untaggedVoTrack = [
    {
      audioIndex: 0,
      streamIndex: 1,
      codec: 'E-AC3',
      channels: 6,
      channelLayout: '5.1',
      title: 'VO',
      label: 'Piste 1 · VO · E-AC3 5.1',
    },
  ];
  assert.equal(formatAudioTrackButtonLabel(untaggedVoTrack[0], untaggedVoTrack), 'VO');
  const untaggedMenu = buildAudioTrackMenuOptions(untaggedVoTrack);
  assert.equal(untaggedMenu.find((o) => o.key === 'missing-fr')?.available, false);
  assert.equal(untaggedMenu.find((o) => o.key === 'missing-en')?.available, false);
});

test('audio track language resolution handles conflicting tags, swapped series track orders, and native track matching', async () => {
  const {
    formatAudioTrackButtonLabel,
    normalizeAudioLangCode,
    resolveNativeAudioTrackIndex,
    resolvePreferredAudioTrackIndex,
  } = await import('./format');

  // Stale container tag `ENG` with explicit French title must resolve to French
  assert.equal(normalizeAudioLangCode('ENG', 'Français VFF'), 'fr');
  assert.equal(normalizeAudioLangCode('ENG', 'VF'), 'fr');
  assert.equal(normalizeAudioLangCode('FRA', 'English'), 'en');
  assert.equal(normalizeAudioLangCode('en_US', 'Audio'), 'en');
  // Subtitles/commentary wording must not override explicit language tag
  assert.equal(normalizeAudioLangCode('ENG', 'VO (French subs)'), 'en');

  const swappedEpisodeTracks = [
    {
      audioIndex: 0,
      streamIndex: 1,
      codec: 'AAC',
      channels: 2,
      channelLayout: '2.0 Duo',
      language: 'ENG',
      title: 'English',
      label: 'Piste 1 · ENG · English · AAC 2.0 Duo',
      isDefault: false,
    },
    {
      audioIndex: 1,
      streamIndex: 2,
      codec: 'AAC',
      channels: 2,
      channelLayout: '2.0 Duo',
      language: 'FRA',
      title: 'Français',
      label: 'Piste 2 · FRA · Français · AAC 2.0 Duo',
      isDefault: true,
    },
  ];
  const ep2 = {
    ...mediaItem('ep-2', 'Séries', 'Épisode 2'),
    seriesName: 'Test Show',
  };
  // Previous episode had EN at index 1; ep2 has EN at index 0 -> must pick index 0 (EN), not 1 (FR)
  assert.equal(
    resolvePreferredAudioTrackIndex(ep2, swappedEpisodeTracks, {
      preferredAudioLanguage: 'en',
      audioTrackBySeries: { 'test show': 1 },
      updatedAt: 1,
    }),
    0
  );
  // Mis-tagged French track displays Français instead of Anglais
  const misTaggedTracks = [
    {
      audioIndex: 0,
      streamIndex: 1,
      codec: 'AC3',
      channels: 6,
      channelLayout: '5.1',
      language: 'ENG',
      title: 'VFF',
      label: 'Piste 1 · ENG · VFF · AC3 5.1',
      isDefault: true,
    },
  ];
  assert.equal(formatAudioTrackButtonLabel(misTaggedTracks[0], misTaggedTracks), 'Français');

  // Native <video>.audioTracks in reversed order must match by language code
  assert.equal(
    resolveNativeAudioTrackIndex(swappedEpisodeTracks, 0, [
      { language: 'fr-CA', label: 'Français' },
      { language: 'en-US', label: 'English' },
    ]),
    1
  );
});
