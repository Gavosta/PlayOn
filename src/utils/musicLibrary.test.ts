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
  groupMusicByAlbum,
  groupMusicByArtist,
  groupMusicByGenre,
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
  assert.equal(getMusicTrackGenre(fromRealCountryTag), 'country');
  assert.equal(getMusicTrackGenre(fromRealRockFolder), 'Rock');

  const catalog = [fromProvenanceFolder, fromRealCountryTag, fromRealRockFolder];
  assert.deepEqual(extractMusicGenres(catalog), ['country', 'Rock']);
  assert.deepEqual(
    filterAndSortMusicTracks(catalog, '', 'asc', 'country').map((item) => item.id),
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

test('excludes Cellulaire, Plex, and Musique from music genres and normalizes Hip Hop spelling', () => {
  const catalog = [
    track('cell', 'Track 1', {
      sourcePath: 'D:\\Musique\\Cellulaire\\Country\\Luke Combs\\1 2 Many.mp3',
      genre: 'Cellulaire',
      artistName: 'Luke Combs',
      collectionName: 'What You See Is What You Get',
      year: 2019,
      yearVerified: true,
    }),
    track('plex', 'Track 2', {
      sourcePath: 'D:\\Plex\\Hip-Hop\\Bad Boy.mp3',
      genre: 'Plex',
      artistName: '2BeingBang',
      collectionName: 'Extrait',
      year: 2026,
      yearVerified: false,
    }),
    track('hh1', 'Track 3', { genre: 'Hip Hop', artistName: 'Artist A' }),
    track('hh2', 'Track 4', { genre: 'Hip-Hop', artistName: 'Artist B' }),
    track('hhfr', 'Track 5', { genre: 'Hip-Hop Francophone', artistName: 'Artist C' }),
    track('mus', 'Track 6', { genre: 'Musique', artistName: 'Artist D' }),
  ];

  assert.equal(getMusicTrackGenre(catalog[0]), 'Country');
  assert.equal(getMusicTrackGenre(catalog[1]), 'Hip Hop');
  assert.equal(getMusicTrackGenre(catalog[2]), 'Hip Hop');
  assert.equal(getMusicTrackGenre(catalog[3]), 'Hip Hop');
  assert.equal(getMusicTrackGenre(catalog[4]), 'Hip Hop Francophone');
  assert.equal(getMusicTrackGenre(catalog[5]), '');
  assert.deepEqual(extractMusicGenres(catalog), ['Country', 'Hip Hop', 'Hip Hop Francophone']);
  assert.equal(groupMusicByArtist(catalog).length, 6);
  const albums = groupMusicByAlbum(catalog);
  assert.equal(albums.find((album) => album.name === 'Extrait')?.year, undefined);
  assert.equal(albums.find((album) => album.name === 'What You See Is What You Get')?.year, 2019);
  assert.deepEqual(
    groupMusicByGenre(catalog).map((genre) => genre.name),
    ['Country', 'Hip Hop', 'Hip Hop Francophone']
  );

  const countryFolderTrack = track('cf1', 'Alabama', {
    sourceLabel: 'Country',
    sourcePath: 'D:\\Country\\Riley Green\\Alabama.mp3',
    genre: 'Country',
    artistName: 'Riley Green',
  });
  assert.equal(getMusicTrackGenre(countryFolderTrack), 'Country');
});
