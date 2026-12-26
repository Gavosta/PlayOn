import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSeriesReleaseNotification,
  getContentFollowKey,
  getFavoriteSeriesKeys,
  hasAnySeriesFavorite,
  shouldRemoveNotificationForWatchedMedia,
  type SeriesCatalogEntryLike,
} from './contentFollow';

test('series follow keys fall back to episode titles when series metadata is absent', () => {
  assert.equal(
    getContentFollowKey({
      category: 'Documentaire',
      title: 'The Institute S2E01 - Pilot',
      seasonNumber: 2,
      episodeNumber: 1,
      seriesName: ' ',
      collectionName: undefined,
    }),
    'series:the-institute'
  );
});

test('series follow keys use the show title when no episode details are available', () => {
  assert.equal(
    getContentFollowKey({
      category: 'Séries',
      title: 'The Institute',
      seriesName: undefined,
      seasonNumber: undefined,
      episodeNumber: undefined,
      collectionName: undefined,
    }),
    'series:the-institute'
  );
});

test('favorite series keys match explicit series names and catalog episode fallbacks', () => {
  const catalogById = new Map<string, SeriesCatalogEntryLike>([
    [
      'ep-1',
      {
        id: 'ep-1',
        category: 'Séries',
        title: 'Severance S1E01',
        seriesName: 'Severance',
        collectionName: undefined,
        seasonNumber: 1,
        episodeNumber: 1,
      },
    ],
    [
      'movie-1',
      {
        id: 'movie-1',
        category: 'Film',
        title: 'Dune',
        seriesName: undefined,
        collectionName: 'Dune',
        seasonNumber: undefined,
        episodeNumber: undefined,
      },
    ],
  ]);

  const keys = getFavoriteSeriesKeys(
    [
      { mediaId: 'ep-1' },
      { mediaId: 's-2', seriesName: 'Silo', category: 'Séries' },
      { mediaId: 'missing-ep', title: 'Fallout S1E01 - The End', category: 'Séries' },
      { mediaId: 'movie-1', title: 'Dune', category: 'Film' },
    ],
    catalogById
  );

  assert.deepEqual([...keys].sort(), ['series:fallout', 'series:severance', 'series:silo']);
  assert.equal(hasAnySeriesFavorite([{ mediaId: 'movie-1', category: 'Film' }], catalogById), false);
  assert.equal(hasAnySeriesFavorite([{ mediaId: 'ep-1' }], catalogById), true);
});

test('builds distinct notification messages for new seasons and new episodes', () => {
  assert.deepEqual(
    buildSeriesReleaseNotification(
      {
        title: 'Severance S2E01',
        seriesName: 'Severance',
        seasonNumber: 2,
        episodeNumber: 1,
      },
      true
    ),
    {
      title: 'Nouvelle saison disponible',
      body: 'Severance · Saison 2',
      mediaName: 'Severance',
    }
  );

  assert.deepEqual(
    buildSeriesReleaseNotification(
      {
        title: 'Severance S2E02',
        seriesName: 'Severance',
        seasonNumber: 2,
        episodeNumber: 2,
      },
      false
    ),
    {
      title: 'Nouvel épisode disponible',
      body: 'Severance · S2E02',
      mediaName: 'Severance',
    }
  );
});

test('removes notifications when a movie, episode, or episode from a notified new season is watched', () => {
  const catalogById = new Map<string, SeriesCatalogEntryLike>([
    [
      'movie-2',
      {
        id: 'movie-2',
        category: 'Film',
        title: 'Dune: Part Two',
        seriesName: undefined,
        collectionName: 'Dune',
        seasonNumber: undefined,
        episodeNumber: undefined,
      },
    ],
    [
      's2e1',
      {
        id: 's2e1',
        category: 'Séries',
        title: 'Severance S2E01',
        seriesName: 'Severance',
        collectionName: undefined,
        seasonNumber: 2,
        episodeNumber: 1,
      },
    ],
    [
      's2e2',
      {
        id: 's2e2',
        category: 'Séries',
        title: 'Severance S2E02',
        seriesName: 'Severance',
        collectionName: undefined,
        seasonNumber: 2,
        episodeNumber: 2,
      },
    ],
    [
      's3e1',
      {
        id: 's3e1',
        category: 'Séries',
        title: 'Severance S3E01',
        seriesName: 'Severance',
        collectionName: undefined,
        seasonNumber: 3,
        episodeNumber: 1,
      },
    ],
  ]);

  assert.equal(
    shouldRemoveNotificationForWatchedMedia(
      { id: 'n1', title: 'Une suite est disponible', mediaId: 'movie-2' },
      'movie-2',
      catalogById
    ),
    true
  );
  assert.equal(
    shouldRemoveNotificationForWatchedMedia(
      { id: 'n2', title: 'Nouvel épisode disponible', mediaId: 's2e1' },
      's2e2',
      catalogById
    ),
    false
  );
  assert.equal(
    shouldRemoveNotificationForWatchedMedia(
      { id: 'n3', title: 'Nouvelle saison disponible', mediaId: 's2e1' },
      's2e2',
      catalogById
    ),
    true
  );
  assert.equal(
    shouldRemoveNotificationForWatchedMedia(
      { id: 'n3', title: 'Nouvelle saison disponible', mediaId: 's2e1' },
      's3e1',
      catalogById
    ),
    false
  );
});


