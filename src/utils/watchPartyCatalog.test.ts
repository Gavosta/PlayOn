import test from 'node:test';
import assert from 'node:assert/strict';
import type { MediaItem } from '../types/media';
import {
  buildPartyCatalogEntries,
  extractSeriesFolderName,
  filterPartyCatalogEntries,
  getPartyItemCoverUrl,
  isWatchPartyEligibleMedia,
  sanitizePartyCustomCodeInput,
  validateCustomPartyCode,
} from './watchPartyCatalog';

function makeItem(overrides: Partial<MediaItem>): MediaItem {
  return {
    id: 'id-1',
    title: 'Sample',
    subtitle: '',
    description: '',
    category: 'Film',
    mediaKind: 'video',
    year: 2024,
    durationSec: 5400,
    resolution: '1080p',
    codec: 'h264',
    videoCodec: 'h264',
    audioCodec: 'aac',
    container: 'mp4',
    sizeBytes: 1000,
    filename: 'sample.mp4',
    posterUrl: '',
    backdropUrl: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    isSample: false,
    visibility: 'lan',
    ...overrides,
  };
}

test('isWatchPartyEligibleMedia excludes all audio and Musique items', () => {
  assert.equal(isWatchPartyEligibleMedia(makeItem({ mediaKind: 'audio' })), false);
  assert.equal(isWatchPartyEligibleMedia(makeItem({ mediaKind: 'video', category: 'Musique' })), false);
  assert.equal(isWatchPartyEligibleMedia(makeItem({ mediaKind: 'video', category: 'Film' })), true);
  assert.equal(isWatchPartyEligibleMedia(makeItem({ mediaKind: 'video', category: 'Séries' })), true);
});

test('buildPartyCatalogEntries groups series episodes with proxy cover art and excludes music', () => {
  const catalog: MediaItem[] = [
    makeItem({
      id: 'ep-2',
      title: 'Chapitre 2',
      category: 'Séries',
      seriesName: 'Les Étoiles',
      seasonNumber: 1,
      episodeNumber: 2,
      posterUrl: 'https://image.tmdb.org/t/p/w500/stars.jpg',
    }),
    makeItem({
      id: 'ep-1',
      title: 'Chapitre 1',
      category: 'Séries',
      seriesName: 'Les Étoiles',
      seasonNumber: 1,
      episodeNumber: 1,
    }),
    makeItem({
      id: 'film-1',
      title: 'Dune',
      category: 'Film',
      year: 2021,
      posterUrl: 'https://image.tmdb.org/t/p/w500/dune.jpg',
    }),
    makeItem({
      id: 'audio-1',
      title: 'Track 1',
      category: 'Musique',
      mediaKind: 'audio',
    }),
    makeItem({
      id: 'music-video-1',
      title: 'Concert Live',
      category: 'Musique',
      mediaKind: 'video',
    }),
  ];

  const entries = buildPartyCatalogEntries(catalog);
  assert.equal(entries.length, 2);

  const dune = entries.find((e) => e.title === 'Dune');
  assert.ok(dune && dune.kind === 'single');
  assert.ok(dune.coverUrl.includes('/api/covers/ext'));

  const series = entries.find((e) => e.title === 'Les Étoiles');
  assert.ok(series && series.kind === 'series');
  assert.equal(series.episodes.map((e) => e.id).join(','), 'ep-1,ep-2');
  assert.ok(series.coverUrl.includes('/api/covers/ext'));
  assert.ok(
    getPartyItemCoverUrl(series.episodes[1]!, series.coverUrl).includes('/api/covers/ext')
  );

  const filteredAccent = filterPartyCatalogEntries(entries, 'etoiles');
  assert.equal(filteredAccent.length, 1);
  assert.equal(filteredAccent[0]?.title, 'Les Étoiles');

  const filteredFilm = filterPartyCatalogEntries(entries, 'dune 2021');
  assert.equal(filteredFilm.length, 1);
  assert.equal(filteredFilm[0]?.title, 'Dune');
});

test('series grouping and search use top-level series folder rather than subfolders or episode details', () => {
  const epS1 = makeItem({
    id: 'andor-s1e1',
    title: 'Kassa Pilote Secret',
    description: 'Description episode cachee',
    category: 'Séries',
    seasonNumber: 1,
    episodeNumber: 1,
    sourcePath: 'D:/Series/Andor/Saison 1/Sous-dossier Alpha/ep01.mkv',
    posterUrl: 'https://image.tmdb.org/t/p/w500/andor-s1.jpg',
  });
  const epS2 = makeItem({
    id: 'andor-s2e1',
    title: 'Episode Retour',
    category: 'Séries',
    seasonNumber: 2,
    episodeNumber: 1,
    sourcePath: 'D:/Series/Andor/Season 2/ep01.mkv',
    backdropUrl: 'https://image.tmdb.org/t/p/w780/andor-s2.jpg',
  });

  assert.equal(extractSeriesFolderName(epS1), 'Andor');
  assert.equal(extractSeriesFolderName(epS2), 'Andor');

  const entries = buildPartyCatalogEntries([epS2, epS1]);
  assert.equal(entries.length, 1);
  const series = entries[0];
  assert.ok(series && series.kind === 'series');
  assert.equal(series.title, 'Andor');
  assert.deepEqual(series.seasons, [1, 2]);
  assert.equal(series.episodes.map((e) => e.id).join(','), 'andor-s1e1,andor-s2e1');
  assert.ok(series.coverUrl.includes('/api/covers/ext'));
  assert.ok(getPartyItemCoverUrl(epS2, series.coverUrl).includes('/api/covers/ext'));

  assert.equal(filterPartyCatalogEntries(entries, 'Andor').length, 1);
  assert.equal(filterPartyCatalogEntries(entries, 'Sous-dossier Alpha').length, 0);
  assert.equal(filterPartyCatalogEntries(entries, 'Kassa Pilote').length, 0);
  assert.equal(filterPartyCatalogEntries(entries, 'Description episode cachee').length, 0);
});

test('validateCustomPartyCode accepts empty or exact 4 digits and rejects partial codes', () => {
  assert.deepEqual(validateCustomPartyCode(''), { ok: true, customCode: undefined });
  assert.deepEqual(validateCustomPartyCode('4821'), { ok: true, customCode: '4821' });
  assert.equal(validateCustomPartyCode('12').ok, false);
  assert.equal(sanitizePartyCustomCodeInput('12a4b9'), '1249');
});

