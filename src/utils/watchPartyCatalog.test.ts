import test from 'node:test';
import assert from 'node:assert/strict';
import type { MediaItem } from '../types/media';
import {
  buildPartyCatalogEntries,
  filterPartyCatalogEntries,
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

test('buildPartyCatalogEntries groups series episodes with proxy cover art and includes films', () => {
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

  const filteredAccent = filterPartyCatalogEntries(entries, 'etoiles');
  assert.equal(filteredAccent.length, 1);
  assert.equal(filteredAccent[0]?.title, 'Les Étoiles');

  const filteredFilm = filterPartyCatalogEntries(entries, 'dune 2021');
  assert.equal(filteredFilm.length, 1);
  assert.equal(filteredFilm[0]?.title, 'Dune');
});

test('validateCustomPartyCode accepts empty or exact 4 digits and rejects partial codes', () => {
  assert.deepEqual(validateCustomPartyCode(''), { ok: true, customCode: undefined });
  assert.deepEqual(validateCustomPartyCode('4821'), { ok: true, customCode: '4821' });
  assert.equal(validateCustomPartyCode('12').ok, false);
  assert.equal(sanitizePartyCustomCodeInput('12a4b9'), '1249');
});
