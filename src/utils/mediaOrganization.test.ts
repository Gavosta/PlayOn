import assert from 'node:assert/strict';
import test from 'node:test';
import type { MediaItem } from '../types/media';
import {
  buildLibraryShelves,
  extractDirectoryMediaContext,
  getPrimaryShelfGenre,
  isHolidayChristmasMovie,
  isHolidaySeasonActive,
  RECENT_SHELF_LIMIT,
} from './mediaOrganization';

function mediaItem(
  id: string,
  category: MediaItem['category'],
  createdAt: string,
  details: Partial<MediaItem> = {}
): MediaItem {
  return {
    id,
    title: id,
    subtitle: '',
    description: '',
    category,
    genre: 'Action',
    mediaKind: 'video',
    year: 2025,
    durationSec: 120,
    resolution: '',
    codec: '',
    sizeBytes: 1,
    filename: `${id}.mp4`,
    posterUrl: '',
    createdAt,
    isSample: false,
    visibility: 'external',
    ...details,
  };
}

test('buildLibraryShelves caps recent films at 70 and keeps series out of film genres', () => {
  const films = Array.from({ length: 80 }, (_, index) =>
    mediaItem(
      `film-${index}`,
      'Film',
      new Date(Date.UTC(2025, 0, index + 1)).toISOString()
    )
  );
  const episodes = [
    mediaItem('series-1', 'Séries', '2025-01-01T00:00:00.000Z', {
      seriesName: 'Example Show',
      seasonNumber: 1,
      episodeNumber: 1,
    }),
    mediaItem('series-2', 'Séries', '2025-01-02T00:00:00.000Z', {
      seriesName: 'Example Show',
      seasonNumber: 1,
      episodeNumber: 2,
    }),
  ];

  const shelves = buildLibraryShelves([...films, ...episodes]);
  const recentFilms = shelves.find((shelf) => shelf.filterKind === 'recent-films');
  const allSeries = shelves.find((shelf) => shelf.filterKind === 'all-series');
  const recentSeries = shelves.find((shelf) => shelf.filterKind === 'recent-series');
  const genreShelves = shelves.filter((shelf) => shelf.filterKind === 'genre');

  assert.equal(RECENT_SHELF_LIMIT, 70);
  assert.equal(recentFilms?.entries.length, 70);
  assert.equal(recentFilms?.entries[0]?.item.id, 'film-79');
  assert.equal(allSeries?.title, 'Séries');
  assert.equal(allSeries?.entries.length, 1);
  assert.equal(recentSeries?.entries.length, 1);
  assert.equal(
    genreShelves.some((shelf) => shelf.entries.some((entry) => entry.item.category === 'Séries')),
    false
  );
});

test('buildLibraryShelves sorts Nouveautés Films and Séries by year descending from current year', () => {
  const refNowMs = Date.UTC(2026, 11, 11);
  const films: MediaItem[] = [
    mediaItem('film-2023-newer', 'Film', '2026-12-10T10:00:00.000Z', { year: 2023 }),
    mediaItem('film-2025', 'Film', '2026-12-08T10:00:00.000Z', { year: 2025 }),
    mediaItem('film-2026-older', 'Film', '2026-12-01T10:00:00.000Z', { year: 2026 }),
    mediaItem('film-2026-newer', 'Film', '2026-12-09T10:00:00.000Z', { year: 2026 }),
    mediaItem('film-2024', 'Film', '2026-12-07T10:00:00.000Z', { year: 2024 }),
  ];

  const series: MediaItem[] = [
    mediaItem('ser-2022', 'Séries', '2026-12-10T12:00:00.000Z', {
      seriesName: 'Our House',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2022,
    }),
    mediaItem('ser-2025', 'Séries', '2026-12-09T12:00:00.000Z', {
      seriesName: 'Yellowjackets',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2025,
    }),
    mediaItem('ser-2026', 'Séries', '2026-12-01T12:00:00.000Z', {
      seriesName: 'Hamish',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2026,
    }),
    mediaItem('ser-2024', 'Séries', '2026-12-08T12:00:00.000Z', {
      seriesName: 'Tulsa King',
      seasonNumber: 2,
      episodeNumber: 1,
      year: 2024,
    }),
  ];

  const shelves = buildLibraryShelves([...films, ...series], {}, refNowMs);
  const recentFilms = shelves.find((s) => s.filterKind === 'recent-films');
  const recentSeries = shelves.find((s) => s.filterKind === 'recent-series');

  assert.deepEqual(
    recentFilms?.entries.map((e) => e.item.id),
    ['film-2026-newer', 'film-2026-older', 'film-2025', 'film-2024', 'film-2023-newer']
  );
  assert.deepEqual(
    recentSeries?.entries.map((e) => e.item.seriesName),
    ['Hamish', 'Yellowjackets', 'Tulsa King', 'Our House']
  );
});

test('buildLibraryShelves builds recent-seasons for single-episode seasons with zero duplicate cover art', () => {
  const refNowMs = Date.UTC(2026, 11, 11);
  const episodes: MediaItem[] = [
    // Show A: Season 1 and Season 2 share the exact same cover art URL -> keep only newest Season 2
    mediaItem('a-s1e1', 'Séries', '2026-12-01T00:00:00.000Z', {
      seriesName: 'Alpha Show',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2024,
      posterUrl: 'https://img.example.com/alpha.jpg',
    }),
    mediaItem('a-s2e1', 'Séries', '2026-12-10T00:00:00.000Z', {
      seriesName: 'Alpha Show',
      seasonNumber: 2,
      episodeNumber: 1,
      year: 2026,
      posterUrl: '/api/covers/ext?url=https%3A%2F%2Fimg.example.com%2Falpha.jpg&variant=thumb',
    }),
    // Show A Season 3 has a distinct season-specific poster -> allowed alongside Season 2
    mediaItem('a-s3e1', 'Séries', '2026-12-11T00:00:00.000Z', {
      seriesName: 'Alpha Show',
      seasonNumber: 3,
      episodeNumber: 1,
      year: 2026,
      posterUrl: 'https://img.example.com/alpha-s3.jpg',
    }),
    // Show B: Season 1 with 2 episodes
    mediaItem('b-s1e1', 'Séries', '2026-12-05T00:00:00.000Z', {
      seriesName: 'Beta Show',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2025,
      posterUrl: 'https://img.example.com/beta.jpg',
    }),
    mediaItem('b-s1e2', 'Séries', '2026-12-06T00:00:00.000Z', {
      seriesName: 'Beta Show',
      seasonNumber: 1,
      episodeNumber: 2,
      year: 2025,
      posterUrl: 'https://img.example.com/beta.jpg',
    }),
  ];

  const shelves = buildLibraryShelves(episodes, {}, refNowMs);
  const recentSeasons = shelves.find((s) => s.filterKind === 'recent-seasons');

  assert.ok(recentSeasons);
  assert.equal(recentSeasons?.title, 'Nouvelles saisons ajoutées');
  assert.deepEqual(
    recentSeasons?.entries.map((e) => `${e.item.seriesName}:S${e.seasonNumber}:${e.seasonEpisodeCount}`),
    ['Alpha Show:S3:1', 'Alpha Show:S2:1', 'Beta Show:S1:2']
  );
});

test('buildLibraryShelves recent-seasons requires episode 1, ignores later episode bumps, and inherits series cover art', () => {
  const refNowMs = Date.UTC(2026, 11, 11);
  const episodes: MediaItem[] = [
    // Show A Season 1 has the series cover art
    mediaItem('a-s1e1', 'Séries', '2026-12-01T00:00:00.000Z', {
      seriesName: 'Series One',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2024,
      posterUrl: 'https://img.example.com/series-one-poster.jpg',
      backdropUrl: 'https://img.example.com/series-one-backdrop.jpg',
    }),
    // Show A Season 2 Episode 1 added on Dec 2 WITHOUT its own poster -> inherits series cover art
    mediaItem('a-s2e1', 'Séries', '2026-12-02T00:00:00.000Z', {
      seriesName: 'Series One',
      seasonNumber: 2,
      episodeNumber: 1,
      year: 2026,
      posterUrl: '',
      backdropUrl: '',
    }),
    // Show A Season 2 Episode 2 added MUCH LATER (Dec 10) -> must NOT bump Season 2 above Show B
    mediaItem('a-s2e2', 'Séries', '2026-12-10T00:00:00.000Z', {
      seriesName: 'Series One',
      seasonNumber: 2,
      episodeNumber: 2,
      year: 2026,
      posterUrl: '',
    }),
    // Show B Season 1 Episode 1 added Dec 5 -> should rank ahead of Show A Season 2 (Dec 2)
    mediaItem('b-s1e1', 'Séries', '2026-12-05T00:00:00.000Z', {
      seriesName: 'Series Two',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2026,
      posterUrl: 'https://img.example.com/series-two-poster.jpg',
    }),
    // Show C Season 3 ONLY has Episode 2 (no Episode 1) -> must NOT appear in recent-seasons
    mediaItem('c-s3e2', 'Séries', '2026-12-11T00:00:00.000Z', {
      seriesName: 'No Ep One Show',
      seasonNumber: 3,
      episodeNumber: 2,
      year: 2026,
      posterUrl: 'https://img.example.com/no-ep-one.jpg',
    }),
  ];

  const shelves = buildLibraryShelves(episodes, {}, refNowMs);
  const recentSeasons = shelves.find((s) => s.filterKind === 'recent-seasons');

  assert.ok(recentSeasons);
  assert.deepEqual(
    recentSeasons?.entries.map((e) => `${e.item.seriesName}:S${e.seasonNumber}:${e.seasonEpisodeCount}`),
    ['Series Two:S1:1', 'Series One:S2:2']
  );
  const seriesOneS2 = recentSeasons?.entries.find((e) => e.item.seriesName === 'Series One');
  assert.equal(seriesOneS2?.item.posterUrl, 'https://img.example.com/series-one-poster.jpg');
  assert.equal(seriesOneS2?.item.backdropUrl, 'https://img.example.com/series-one-backdrop.jpg');
  assert.equal(seriesOneS2?.addedAtMs, Date.parse('2026-12-02T00:00:00.000Z'));
});

test('buildLibraryShelves Nouveautés Séries keeps 2024 series sorted strictly descending by year even with unverified 2026 file mtime year', () => {
  const refNowMs = Date.UTC(2026, 11, 11);
  const episodes: MediaItem[] = [
    // 2024 series whose file was copied in 2026 (unverified year: 2026, but releaseDate: 2024-03-10)
    mediaItem('old-2024-ep1', 'Séries', '2026-12-10T10:00:00.000Z', {
      seriesName: 'Show From 2024',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2026,
      releaseDate: '2024-03-10',
    }),
    // Another episode of same 2024 series missing releaseDate and defaulting to 2026
    mediaItem('old-2024-ep2', 'Séries', '2026-12-11T10:00:00.000Z', {
      seriesName: 'Show From 2024',
      seasonNumber: 1,
      episodeNumber: 2,
      year: 2026,
    }),
    mediaItem('show-2025', 'Séries', '2026-12-01T10:00:00.000Z', {
      seriesName: 'Show From 2025',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2025,
      releaseDate: '2025-05-01',
    }),
    mediaItem('show-2026', 'Séries', '2026-11-20T10:00:00.000Z', {
      seriesName: 'Show From 2026',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2026,
      releaseDate: '2026-02-15',
    }),
  ];

  const shelves = buildLibraryShelves(episodes, {}, refNowMs);
  const recentSeries = shelves.find((s) => s.filterKind === 'recent-series');

  assert.ok(recentSeries);
  assert.deepEqual(
    recentSeries?.entries.map((e) => `${e.item.seriesName}:${e.item.year}`),
    ['Show From 2026:2026', 'Show From 2025:2025', 'Show From 2024:2024']
  );
});

test('Host-sourced films strictly follow their Host source directory and never spawn external genre shelves', () => {
  const terminator = mediaItem('host-terminator', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Terminator',
    year: 1984,
    originType: 'host-folder',
    sourceFolderId: 'folder-films',
    sourceLabel: 'Films',
    sourcePath: 'D:\\Films\\Science-Fiction\\Terminator (1984)\\Terminator.mp4',
    filename: 'Terminator.mp4',
    // Polluted genre from an external metadata lookup
    genre: 'Sci-Fi & Fantasy',
  });
  const rootFilm = mediaItem('host-root-film', 'Film', '2026-12-09T10:00:00.000Z', {
    title: 'Avatar',
    year: 2009,
    originType: 'host-folder',
    sourceFolderId: 'folder-films',
    sourceLabel: 'Films',
    sourcePath: 'D:\\Films\\Avatar (2009)\\Avatar.mp4',
    filename: 'Avatar.mp4',
    genre: 'Sci-Fi & Fantasy',
  });

  assert.equal(getPrimaryShelfGenre(terminator), 'Science-Fiction');
  assert.equal(getPrimaryShelfGenre(rootFilm), '');

  const shelves = buildLibraryShelves([terminator, rootFilm], {}, Date.UTC(2026, 11, 14));
  const shelfTitles = shelves.map((s) => s.title);

  assert.ok(shelfTitles.includes('Science-Fiction'));
  assert.ok(!shelfTitles.includes('Sci-Fi & Fantasy'));
});

test('extractDirectoryMediaContext recovers compound genre folder under category path when scoped to genre root', () => {
  const ctx = extractDirectoryMediaContext({
    sourcePath: 'D:\\Films\\Horreur & Suspense\\Companion (2025)\\Companion.mkv',
    rootFolderPath: 'D:\\Films\\Horreur & Suspense',
    title: 'Companion',
    filename: 'Companion.mkv',
  });
  assert.equal(ctx.categoryFromPath, 'Film');
  assert.equal(ctx.genre, 'Horreur & Suspense');
});

test('isHolidaySeasonActive shows strictly from Dec 1 to Jan 31 every year and hides starting Feb 1', () => {
  assert.equal(isHolidaySeasonActive(new Date(2026, 10, 30, 23, 59, 59).getTime()), false);
  assert.equal(isHolidaySeasonActive(new Date(2026, 11, 1, 0, 0, 0).getTime()), true);
  assert.equal(isHolidaySeasonActive(new Date(2026, 11, 14, 15, 0, 0).getTime()), true);
  assert.equal(isHolidaySeasonActive(new Date(2026, 11, 25, 12, 0, 0).getTime()), true);
  assert.equal(isHolidaySeasonActive(new Date(2026, 11, 31, 23, 59, 59).getTime()), true);
  assert.equal(isHolidaySeasonActive(new Date(2027, 0, 1, 0, 0, 0).getTime()), true);
  assert.equal(isHolidaySeasonActive(new Date(2027, 0, 31, 23, 59, 59).getTime()), true);
  assert.equal(isHolidaySeasonActive(new Date(2027, 1, 1, 0, 0, 0).getTime()), false);
  assert.equal(isHolidaySeasonActive(new Date(2027, 6, 15, 12, 0, 0).getTime()), false);
});

test('buildLibraryShelves displays Temps des Fêtes with only Christmas movies from Dec 1 to Jan 31 and hides on Feb 1', () => {
  const holidayFolderFilm = mediaItem('holiday-folder-film', 'Film', '2026-12-05T10:00:00.000Z', {
    title: 'Un Hiver Magique',
    originType: 'host-folder',
    sourceFolderId: 'folder-films',
    sourceLabel: 'Films',
    sourcePath: 'D:\\Films\\Noël\\Un Hiver Magique (2024)\\Un Hiver Magique.mp4',
    genre: 'Noël',
    year: 2024,
  });
  const holidayTitleFilm = mediaItem('home-alone', 'Film', '2026-12-03T10:00:00.000Z', {
    title: 'Home Alone',
    genre: 'Comédie',
    year: 1990,
  });
  const holidayAnimatedFilm = mediaItem('klaus-anim', 'Animation', '2026-12-02T10:00:00.000Z', {
    title: 'Klaus',
    genre: 'Animation',
    year: 2019,
  });
  const nonHolidayFilm = mediaItem('terminator-action', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Terminator',
    genre: 'Science-Fiction',
    year: 1984,
  });
  const holidaySeriesEpisode = mediaItem('xmas-series', 'Séries', '2026-12-11T10:00:00.000Z', {
    title: 'Christmas Special',
    seriesName: 'Holiday Show',
    seasonNumber: 1,
    episodeNumber: 1,
    genre: 'Noël',
  });
  const holidayMusic = mediaItem('xmas-song', 'Musique', '2026-12-11T10:00:00.000Z', {
    title: 'All I Want For Christmas',
    mediaKind: 'audio',
    genre: 'Noël',
  });

  assert.equal(isHolidayChristmasMovie(holidayFolderFilm), true);
  assert.equal(isHolidayChristmasMovie(holidayTitleFilm), true);
  assert.equal(isHolidayChristmasMovie(holidayAnimatedFilm), true);
  assert.equal(isHolidayChristmasMovie(nonHolidayFilm), false);
  assert.equal(isHolidayChristmasMovie(holidaySeriesEpisode), false);
  assert.equal(isHolidayChristmasMovie(holidayMusic), false);

  const catalog = [
    holidayFolderFilm,
    holidayTitleFilm,
    holidayAnimatedFilm,
    nonHolidayFilm,
    holidaySeriesEpisode,
    holidayMusic,
  ];

  // Active on December 14
  const decShelves = buildLibraryShelves(catalog, {}, new Date(2026, 11, 14, 15, 0, 0).getTime());
  const decHolidayShelf = decShelves.find((s) => s.filterKind === 'holiday');
  assert.ok(decHolidayShelf);
  assert.equal(decHolidayShelf?.title, 'Temps des Fêtes');
  assert.deepEqual(
    decHolidayShelf?.entries.map((e) => e.item.id).sort(),
    ['holiday-folder-film', 'home-alone', 'klaus-anim']
  );
  assert.equal(decShelves[0]?.filterKind, 'holiday');
  assert.equal(
    decShelves.some((s) => s.filterKind === 'genre' && s.category === 'Film' && s.title === 'Noël'),
    false
  );

  // Active on January 31
  const jan31Shelves = buildLibraryShelves(catalog, {}, new Date(2027, 0, 31, 23, 0, 0).getTime());
  assert.ok(jan31Shelves.some((s) => s.filterKind === 'holiday'));

  // Hidden on February 1
  const feb1Shelves = buildLibraryShelves(catalog, {}, new Date(2027, 1, 1, 0, 0, 0).getTime());
  assert.equal(
    feb1Shelves.some((s) => s.filterKind === 'holiday'),
    false
  );
});
