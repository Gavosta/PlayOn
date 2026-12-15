import assert from 'node:assert/strict';
import test from 'node:test';
import type { MediaItem } from '../types/media';
import {
  buildMusicPlaybackQueue,
  extractMusicGenres,
  filterAndSortMusicTracks,
  filterMediaLibraryCatalog,
  getMusicTrackGenre,
  getNextMusicTrack,
} from './musicLibrary';

function track(id: string, title: string, details: Partial<MediaItem> = {}): MediaItem {
  return {
    id,
    title,
    subtitle: '',
    description: '',
    category: 'Musique',
    mediaKind: 'audio',
    year: 2025,
    durationSec: 180,
    resolution: '',
    codec: '',
    sizeBytes: 1,
    filename: `${id}.mp3`,
    posterUrl: '',
    createdAt: '2025-01-01T00:00:00.000Z',
    isSample: false,
    visibility: 'external',
    ...details,
  };
}

test('music library search matches artist, album and genre and sorts in either direction', () => {
  const catalog = [
    track('two', 'Été', {
      artistName: 'Céline',
      collectionName: 'Soleil',
      genre: 'Pop',
    }),
    track('one', 'Aube', { artistName: 'Alpha' }),
    track('film', 'Aube', { category: 'Film', mediaKind: 'video' }),
  ];

  assert.deepEqual(
    filterAndSortMusicTracks(catalog, '', 'asc').map((item) => item.id),
    ['one', 'two']
  );
  assert.deepEqual(
    filterAndSortMusicTracks(catalog, 'celine', 'desc').map((item) => item.id),
    ['two']
  );
  assert.deepEqual(
    filterAndSortMusicTracks(catalog, 'soleil', 'asc').map((item) => item.id),
    ['two']
  );
  assert.deepEqual(
    filterAndSortMusicTracks(catalog, 'pop', 'asc').map((item) => item.id),
    ['two']
  );
});

test('music genre ignores provenance folders and source labels while preserving real genres like Country and Rock', () => {
  const fromProvenanceFolder = track('prov', 'Chanson Route', {
    sourceLabel: 'StreamBridge',
    sourcePath: 'D:\\Musique\\StreamBridge\\Luke Combs\\Track.mp3',
    artistName: 'Luke Combs',
    genre: 'StreamBridge',
  });
  const fromRealCountryTag = track('country', 'Fast Car', {
    sourceLabel: 'Ma Musique',
    sourcePath: 'D:\\Musique\\USA\\Luke Combs\\Fast Car.mp3',
    artistName: 'Luke Combs',
    genre: 'country',
  });
  const fromRealRockFolder = track('rock', 'Back in Black', {
    sourceLabel: 'Ma Musique',
    sourcePath: 'D:\\Musique\\Rock\\ACDC\\Back in Black.flac',
    artistName: 'AC/DC',
  });

  assert.equal(getMusicTrackGenre(fromProvenanceFolder), '');
  assert.equal(getMusicTrackGenre(fromRealCountryTag), 'Country');
  assert.equal(getMusicTrackGenre(fromRealRockFolder), 'Rock');

  const catalog = [fromProvenanceFolder, fromRealCountryTag, fromRealRockFolder];
  assert.deepEqual(extractMusicGenres(catalog), ['Country', 'Rock']);
  assert.deepEqual(
    filterAndSortMusicTracks(catalog, '', 'asc', 'Country').map((item) => item.id),
    ['country']
  );
});

test('main media library excludes the music category regardless of media kind', () => {
  const catalog = [
    track('music-audio', 'Piste audio'),
    track('music-video', 'Clip', { mediaKind: 'video' }),
    track('film', 'Film', { category: 'Film', mediaKind: 'video' }),
  ];

  assert.deepEqual(
    filterMediaLibraryCatalog(catalog).map((item) => item.id),
    ['film']
  );
});

test('builds a music queue from the selected track and supports deterministic shuffle', () => {
  const catalog = [track('a', 'A'), track('b', 'B'), track('c', 'C')];

  assert.deepEqual(
    buildMusicPlaybackQueue(catalog, 'b', false).map((item) => item.id),
    ['b', 'a', 'c']
  );
  assert.deepEqual(
    buildMusicPlaybackQueue(catalog, 'b', true, () => 0).map((item) => item.id),
    ['b', 'c', 'a']
  );
});

test('advances, stops or wraps a music queue according to repeat mode', () => {
  const queue = [track('a', 'A'), track('b', 'B')];

  assert.equal(getNextMusicTrack(queue, 'a', 'off')?.id, 'b');
  assert.equal(getNextMusicTrack(queue, 'b', 'off'), null);
  assert.equal(getNextMusicTrack(queue, 'b', 'all')?.id, 'a');
  assert.equal(getNextMusicTrack(queue, 'missing', 'all'), null);
});
