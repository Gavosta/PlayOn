import assert from 'node:assert/strict';
import test from 'node:test';
import type { MediaItem } from '../types/media';
import {
  buildLibraryShelves,
  extractDirectoryMediaContext,
  getPrimaryShelfGenre,
  getSourceFolderShelfLabel,
  isAutomaticMetadataEnrichmentAllowed,
  isHalloweenHorrorMovie,
  isHalloweenHorrorSeries,
  isHalloweenSeasonActive,
  isHolidayChristmasMovie,
  isHolidayChristmasSeries,
  isHolidaySeasonActive,
  isRemembranceSeasonActive,
  isRemembranceWarTrueStoryMovie,
  isRemembranceWarTrueStorySeries,
  isValentineLoveMovie,
  isValentineLoveSeries,
  isValentineSeasonActive,
  RECENT_SHELF_LIMIT,
} from './mediaOrganization';

test('automatic external metadata enrichment excludes audio but allows video', () => {
  assert.equal(isAutomaticMetadataEnrichmentAllowed({ mediaKind: 'audio' }), false);
  assert.equal(isAutomaticMetadataEnrichmentAllowed({ mediaKind: 'video' }), true);
});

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

test('Host-sourced media groups by configured source folder without creating subfolder shelves', () => {
  const drameActionFilm = mediaItem('host-drame-action', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Enemy',
    year: 2013,
    originType: 'host-folder',
    sourceFolderId: 'folder-films',
    sourceLabel: 'Films',
    sourcePath: 'D:\\Films\\Films Drame & Action\\Enemy (2013)\\Enemy.mp4',
    filename: 'Enemy.mp4',
    genre: 'Sci-Fi & Fantasy',
  });
  const romanceFilm = mediaItem('host-romance', 'Film', '2026-12-09T10:00:00.000Z', {
    title: 'The Vow',
    year: 2012,
    originType: 'host-folder',
    sourceFolderId: 'folder-films',
    sourceLabel: 'Films',
    sourcePath: 'D:\\Films\\Films Romance\\The Vow (2012)\\The Vow.mp4',
    filename: 'The Vow.mp4',
  });
  const qcFilm = mediaItem('host-qc', 'Film', '2026-12-08T10:00:00.000Z', {
    title: 'Bon Cop Bad Cop',
    year: 2006,
    originType: 'host-folder',
    sourceFolderId: 'folder-qc',
    sourceLabel: 'Films Québec',
    sourcePath: 'D:\\Films Québec\\Comédie\\Bon Cop Bad Cop (2006)\\Bon Cop Bad Cop.mp4',
    filename: 'Bon Cop Bad Cop.mp4',
  });
  const docFilm = mediaItem('host-doc', 'Documentaire', '2026-12-07T10:00:00.000Z', {
    title: 'Planète Terre',
    year: 2020,
    originType: 'host-folder',
    sourceFolderId: 'folder-docs',
    sourceLabel: 'Documentaires',
    sourcePath: 'D:\\Documentaires\\Nature\\Planète Terre\\Planète Terre.mkv',
    filename: 'Planète Terre.mkv',
  });
  const secondFilmsSource = mediaItem(
    'host-films-alt',
    'Film',
    '2026-12-06T10:00:00.000Z',
    {
      title: 'The Grand Budapest Hotel',
      originType: 'host-folder',
      sourceFolderId: 'folder-films-alt',
      sourceLabel: 'Films',
      sourcePath: 'E:\\Films\\Biographies\\The Grand Budapest Hotel\\movie.mkv',
      filename: 'movie.mkv',
    }
  );

  assert.equal(getSourceFolderShelfLabel(drameActionFilm), 'Films');
  assert.equal(getSourceFolderShelfLabel(qcFilm), 'Films Québec');
  assert.equal(getSourceFolderShelfLabel(docFilm), 'Documentaires');

  const shelves = buildLibraryShelves(
    [drameActionFilm, romanceFilm, qcFilm, docFilm, secondFilmsSource],
    {},
    Date.UTC(2026, 11, 14)
  );
  const shelfTitles = shelves.map((s) => s.title);

  assert.equal(shelfTitles.filter((title) => title === 'Films').length, 2);
  assert.ok(shelfTitles.includes('Films Québec'));
  assert.ok(shelfTitles.includes('Documentaires'));
  assert.equal(shelfTitles.includes('Films Drame & Action'), false);
  assert.equal(shelfTitles.includes('Films Romance'), false);
  assert.equal(shelfTitles.includes('Comédie'), false);
  assert.equal(shelfTitles.includes('Nature'), false);

  const dramaShelf = shelves.find(
    (s) => s.id === 'source::folder::folder-films' && s.filterKind === 'source'
  );
  assert.ok(dramaShelf);
  assert.deepEqual(
    dramaShelf?.entries.map((e) => e.item.id).sort(),
    ['host-drame-action', 'host-romance']
  );
  const secondFilmsShelf = shelves.find((s) => s.id === 'source::folder::folder-films-alt');
  assert.deepEqual(secondFilmsShelf?.itemIds, ['host-films-alt']);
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
  assert.equal(isHolidayChristmasSeries(holidaySeriesEpisode), true);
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
    ['holiday-folder-film', 'home-alone', 'klaus-anim', 'xmas-series']
  );
  assert.equal(decShelves[0]?.filterKind, 'holiday');
  assert.equal(
    decShelves.some((s) => s.filterKind === 'genre' && s.category === 'Film' && s.title === 'Noël'),
    false
  );

  // Active on January 31
  const jan31Shelves = buildLibraryShelves(catalog, {}, new Date(2027, 0, 31, 23, 0, 0).getTime());
  assert.ok(jan31Shelves.some((s) => s.filterKind === 'holiday'));

  // Active on February 1 -> hidden
  const feb1Shelves = buildLibraryShelves(catalog, {}, new Date(2027, 1, 1, 0, 0, 0).getTime());
  assert.equal(
    feb1Shelves.some((s) => s.filterKind === 'holiday'),
    false
  );
});

test('isHolidayChristmasMovie matches Quebec/French titles, Fêtes folders, and TMDB descriptions mentioning Noël', () => {
  const quebecPolarExpress = mediaItem('boreal-express', 'Animation', '2026-12-01T10:00:00.000Z', {
    title: 'Le Boréal Express',
    genre: 'Animation',
  });
  const miracle34 = mediaItem('miracle-34', 'Film', '2026-12-01T10:00:00.000Z', {
    title: 'Miracle sur la 34e rue',
    genre: 'Familial',
  });
  const homeAlone2Fr = mediaItem('maman-2', 'Film', '2026-12-01T10:00:00.000Z', {
    title: "Maman, j'ai encore raté l'avion !",
    genre: 'Comédie',
  });
  const princessSwitch = mediaItem('princess-switch', 'Film', '2026-12-01T10:00:00.000Z', {
    title: 'La Princesse de Chicago',
    genre: 'Romance',
  });
  const noelleFilm = mediaItem('noelle', 'Film', '2026-12-01T10:00:00.000Z', {
    title: 'Noëlle',
    genre: 'Comédie',
  });
  const synopsisChristmas = mediaItem('hallmark-tmdb', 'Film', '2026-12-01T10:00:00.000Z', {
    title: 'Un chalet pour deux',
    genre: 'Romance, Téléfilm',
    description: "À l'approche de Noël, Clara retourne dans sa ville natale.",
  });
  const fetesFolderFilm = mediaItem('fetes-folder', 'Film', '2026-12-01T10:00:00.000Z', {
    title: 'Un hiver surprise',
    sourcePath: 'D:\\Cinéma\\Fêtes\\Un hiver surprise.mkv',
    genre: 'Comédie',
  });

  for (const item of [
    quebecPolarExpress,
    miracle34,
    homeAlone2Fr,
    princessSwitch,
    noelleFilm,
    synopsisChristmas,
    fetesFolderFilm,
  ]) {
    assert.equal(isHolidayChristmasMovie(item), true, `Expected ${item.title} to match Temps des Fêtes`);
  }
});

test('isRemembranceSeasonActive returns true strictly from November 1 to November 14 and hides on November 15', () => {
  assert.equal(isRemembranceSeasonActive(new Date(2026, 9, 31, 23, 59, 59).getTime()), false);
  assert.equal(isRemembranceSeasonActive(new Date(2026, 10, 1, 0, 0, 0).getTime()), true);
  assert.equal(isRemembranceSeasonActive(new Date(2026, 10, 11, 11, 11, 0).getTime()), true);
  assert.equal(isRemembranceSeasonActive(new Date(2026, 10, 14, 23, 59, 59).getTime()), true);
  assert.equal(isRemembranceSeasonActive(new Date(2026, 10, 15, 0, 0, 0).getTime()), false);
  assert.equal(isRemembranceSeasonActive(new Date(2026, 11, 14, 12, 0, 0).getTime()), false);
});

test('buildLibraryShelves displays Jour du Souvenir with only true-story war movies from Nov 1 to Nov 14 and hides on Nov 15', () => {
  const trueStoryWarDescFilm = mediaItem('war-desc-film', 'Film', '2026-10-20T10:00:00.000Z', {
    title: 'Mission Courage',
    genre: 'Guerre, Drame',
    description: "Inspiré d'une histoire vraie de soldats canadiens sur le front en 1944.",
    year: 2021,
  });
  const knownTrueWarFilm = mediaItem('hacksaw-ridge', 'Film', '2026-10-19T10:00:00.000Z', {
    title: 'Tu ne tueras point (Hacksaw Ridge)',
    genre: 'Guerre, Histoire',
    year: 2016,
  });
  const folderTrueWarFilm = mediaItem('war-folder-film', 'Film', '2026-10-18T10:00:00.000Z', {
    title: 'Frères de Front',
    genre: 'Guerre',
    sourcePath: 'D:\\Films\\Jour du Souvenir\\Frères de Front (2020).mp4',
    year: 2020,
  });
  const fictionalSciFiWar = mediaItem('star-wars', 'Film', '2026-10-21T10:00:00.000Z', {
    title: 'Star Wars',
    genre: 'Science-Fiction',
    description: 'Une guerre galactique.',
  });
  const fictionalWarFilm = mediaItem('rambo-first-blood', 'Film', '2026-10-21T10:00:00.000Z', {
    title: 'Rambo',
    genre: 'Action, Guerre',
    description: 'Un ancien soldat affronte un shérif.',
  });
  const warSeries = mediaItem('band-of-brothers', 'Séries', '2026-10-22T10:00:00.000Z', {
    title: 'Currahee',
    seriesName: 'Band of Brothers',
    seasonNumber: 1,
    episodeNumber: 1,
    genre: 'Guerre',
    description: 'Based on a true story of Easy Company during World War II.',
  });
  const warSong = mediaItem('war-song', 'Musique', '2026-10-22T10:00:00.000Z', {
    title: 'Hymne du Souvenir',
    mediaKind: 'audio',
    genre: 'Jour du Souvenir',
  });

  assert.equal(isRemembranceWarTrueStoryMovie(trueStoryWarDescFilm), true);
  assert.equal(isRemembranceWarTrueStoryMovie(knownTrueWarFilm), true);
  assert.equal(isRemembranceWarTrueStoryMovie(folderTrueWarFilm), true);
  assert.equal(isRemembranceWarTrueStoryMovie(fictionalSciFiWar), false);
  assert.equal(isRemembranceWarTrueStoryMovie(fictionalWarFilm), false);
  assert.equal(isRemembranceWarTrueStoryMovie(warSeries), false);
  assert.equal(isRemembranceWarTrueStorySeries(warSeries), true);
  assert.equal(isRemembranceWarTrueStoryMovie(warSong), false);

  const catalog = [
    trueStoryWarDescFilm,
    knownTrueWarFilm,
    folderTrueWarFilm,
    fictionalSciFiWar,
    fictionalWarFilm,
    warSeries,
    warSong,
  ];

  // Hidden on Oct 31
  const oct31Shelves = buildLibraryShelves(catalog, {}, new Date(2026, 9, 31, 23, 59, 0).getTime());
  assert.equal(oct31Shelves.some((s) => s.filterKind === 'remembrance'), false);

  // Active on Nov 1 and Nov 14
  const nov1Shelves = buildLibraryShelves(catalog, {}, new Date(2026, 10, 1, 9, 0, 0).getTime());
  const nov1Shelf = nov1Shelves.find((s) => s.filterKind === 'remembrance');
  assert.ok(nov1Shelf);
  assert.equal(nov1Shelf?.title, 'Jour du Souvenir');
  assert.equal(nov1Shelves[0]?.filterKind, 'remembrance');
  assert.deepEqual(
    nov1Shelf?.entries.map((e) => e.item.id).sort(),
    ['band-of-brothers', 'hacksaw-ridge', 'war-desc-film', 'war-folder-film']
  );

  const nov14Shelves = buildLibraryShelves(catalog, {}, new Date(2026, 10, 14, 23, 30, 0).getTime());
  assert.ok(nov14Shelves.some((s) => s.filterKind === 'remembrance'));

  // Hidden starting Nov 15
  const nov15Shelves = buildLibraryShelves(catalog, {}, new Date(2026, 10, 15, 0, 0, 0).getTime());
  assert.equal(nov15Shelves.some((s) => s.filterKind === 'remembrance'), false);
});

test('isValentineSeasonActive returns true strictly from February 1 to February 20 and hides on February 21', () => {
  assert.equal(isValentineSeasonActive(new Date(2027, 0, 31, 23, 59, 59).getTime()), false);
  assert.equal(isValentineSeasonActive(new Date(2027, 1, 1, 0, 0, 0).getTime()), true);
  assert.equal(isValentineSeasonActive(new Date(2027, 1, 14, 19, 0, 0).getTime()), true);
  assert.equal(isValentineSeasonActive(new Date(2027, 1, 20, 23, 59, 59).getTime()), true);
  assert.equal(isValentineSeasonActive(new Date(2027, 1, 21, 0, 0, 0).getTime()), false);
  assert.equal(isValentineSeasonActive(new Date(2027, 11, 14, 12, 0, 0).getTime()), false);
});

test('buildLibraryShelves displays Saint-Valentin with only love movies from Feb 1 to Feb 20 and hides on Feb 21', () => {
  const romanceGenreFilm = mediaItem('romance-genre', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Sous les étoiles',
    genre: 'Romance, Drame',
    year: 2024,
  });
  const knownLoveFilm = mediaItem('titanic', 'Film', '2026-12-09T10:00:00.000Z', {
    title: 'Titanic',
    genre: 'Drame',
    year: 1997,
  });
  const descLoveFilm = mediaItem('love-desc', 'Film', '2026-12-08T10:00:00.000Z', {
    title: 'Deux Coeurs',
    genre: 'Comédie',
    description: 'Une belle histoire d’amour et un coup de foudre à Paris.',
    year: 2023,
  });
  const horrorSlasher = mediaItem('my-bloody-valentine', 'Film', '2026-12-11T10:00:00.000Z', {
    title: 'My Bloody Valentine',
    genre: 'Horreur',
  });
  const romanceSeries = mediaItem('bridgerton-ep1', 'Séries', '2026-12-12T10:00:00.000Z', {
    title: 'Diamond of the First Water',
    seriesName: 'Bridgerton',
    seasonNumber: 1,
    episodeNumber: 1,
    genre: 'Romance',
  });
  const loveSong = mediaItem('love-song', 'Musique', '2026-12-12T10:00:00.000Z', {
    title: 'Chanson d’amour',
    mediaKind: 'audio',
    genre: 'Saint-Valentin',
  });

  assert.equal(isValentineLoveMovie(romanceGenreFilm), true);
  assert.equal(isValentineLoveMovie(knownLoveFilm), true);
  assert.equal(isValentineLoveMovie(descLoveFilm), true);
  assert.equal(isValentineLoveMovie(horrorSlasher), false);
  assert.equal(isValentineLoveMovie(romanceSeries), false);
  assert.equal(isValentineLoveSeries(romanceSeries), true);
  assert.equal(isValentineLoveMovie(loveSong), false);

  const catalog = [
    romanceGenreFilm,
    knownLoveFilm,
    descLoveFilm,
    horrorSlasher,
    romanceSeries,
    loveSong,
  ];

  // Hidden on Jan 31
  const jan31Shelves = buildLibraryShelves(catalog, {}, new Date(2027, 0, 31, 23, 59, 0).getTime());
  assert.equal(jan31Shelves.some((s) => s.filterKind === 'valentine'), false);

  // Active on Feb 1 and Feb 20
  const feb1Shelves = buildLibraryShelves(catalog, {}, new Date(2027, 1, 1, 9, 0, 0).getTime());
  const feb1Shelf = feb1Shelves.find((s) => s.filterKind === 'valentine');
  assert.ok(feb1Shelf);
  assert.equal(feb1Shelf?.title, 'Saint-Valentin');
  assert.equal(feb1Shelves[0]?.filterKind, 'valentine');
  assert.deepEqual(
    feb1Shelf?.entries.map((e) => e.item.id).sort(),
    ['bridgerton-ep1', 'love-desc', 'romance-genre', 'titanic']
  );

  const feb20Shelves = buildLibraryShelves(catalog, {}, new Date(2027, 1, 20, 23, 30, 0).getTime());
  assert.ok(feb20Shelves.some((s) => s.filterKind === 'valentine'));

  // Hidden starting Feb 21
  const feb21Shelves = buildLibraryShelves(catalog, {}, new Date(2027, 1, 21, 0, 0, 0).getTime());
  assert.equal(feb21Shelves.some((s) => s.filterKind === 'valentine'), false);
});

test('isHalloweenSeasonActive returns true strictly from October 1 to November 1 and hides on November 2', () => {
  assert.equal(isHalloweenSeasonActive(new Date(2026, 8, 30, 23, 59, 59).getTime()), false);
  assert.equal(isHalloweenSeasonActive(new Date(2026, 9, 1, 0, 0, 0).getTime()), true);
  assert.equal(isHalloweenSeasonActive(new Date(2026, 9, 31, 21, 0, 0).getTime()), true);
  assert.equal(isHalloweenSeasonActive(new Date(2026, 10, 1, 23, 59, 59).getTime()), true);
  assert.equal(isHalloweenSeasonActive(new Date(2026, 10, 2, 0, 0, 0).getTime()), false);
  assert.equal(isHalloweenSeasonActive(new Date(2026, 11, 14, 12, 0, 0).getTime()), false);
});

test('buildLibraryShelves displays Halloween with only horror movies from Oct 1 to Nov 1 and hides on Nov 2', () => {
  const horrorGenreFilm = mediaItem('conjuring', 'Film', '2026-09-20T10:00:00.000Z', {
    title: 'Conjuring : Les Dossiers Warren',
    genre: 'Horreur, Épouvante',
    year: 2013,
  });
  const knownHorrorFilm = mediaItem('the-shining', 'Film', '2026-09-19T10:00:00.000Z', {
    title: 'The Shining',
    genre: 'Drame',
    year: 1980,
  });
  const descHorrorFilm = mediaItem('haunted-desc', 'Film', '2026-09-18T10:00:00.000Z', {
    title: 'Les Ombres du Manoir',
    genre: 'Thriller',
    description: 'Une famille emménage dans une maison hantée par un esprit maléfique.',
    year: 2024,
  });
  const comedyFilm = mediaItem('superbad', 'Film', '2026-09-21T10:00:00.000Z', {
    title: 'SuperGrave',
    genre: 'Comédie',
    description: 'Deux amis préparent une fête.',
  });
  const horrorSeries = mediaItem('walking-dead-ep1', 'Séries', '2026-09-22T10:00:00.000Z', {
    title: 'Days Gone Bye',
    seriesName: 'The Walking Dead',
    seasonNumber: 1,
    episodeNumber: 1,
    genre: 'Horreur',
  });
  const halloweenSong = mediaItem('thriller-song', 'Musique', '2026-09-22T10:00:00.000Z', {
    title: 'Thriller',
    mediaKind: 'audio',
    genre: 'Halloween',
  });

  assert.equal(isHalloweenHorrorMovie(horrorGenreFilm), true);
  assert.equal(isHalloweenHorrorMovie(knownHorrorFilm), true);
  assert.equal(isHalloweenHorrorMovie(descHorrorFilm), true);
  assert.equal(isHalloweenHorrorMovie(comedyFilm), false);
  assert.equal(isHalloweenHorrorMovie(horrorSeries), false);
  assert.equal(isHalloweenHorrorSeries(horrorSeries), true);
  assert.equal(isHalloweenHorrorMovie(halloweenSong), false);

  const catalog = [
    horrorGenreFilm,
    knownHorrorFilm,
    descHorrorFilm,
    comedyFilm,
    horrorSeries,
    halloweenSong,
  ];

  // Hidden on Sept 30
  const sept30Shelves = buildLibraryShelves(catalog, {}, new Date(2026, 8, 30, 23, 59, 0).getTime());
  assert.equal(sept30Shelves.some((s) => s.filterKind === 'halloween'), false);

  // Active on Oct 1 and Nov 1
  const oct1Shelves = buildLibraryShelves(catalog, {}, new Date(2026, 9, 1, 9, 0, 0).getTime());
  const oct1Shelf = oct1Shelves.find((s) => s.filterKind === 'halloween');
  assert.ok(oct1Shelf);
  assert.equal(oct1Shelf?.title, 'Halloween');
  assert.equal(oct1Shelves[0]?.filterKind, 'halloween');
  assert.deepEqual(
    oct1Shelf?.entries.map((e) => e.item.id).sort(),
    ['conjuring', 'haunted-desc', 'the-shining', 'walking-dead-ep1']
  );

  const nov1Shelves = buildLibraryShelves(catalog, {}, new Date(2026, 10, 1, 20, 0, 0).getTime());
  assert.ok(nov1Shelves.some((s) => s.filterKind === 'halloween'));

  // Hidden starting Nov 2
  const nov2Shelves = buildLibraryShelves(catalog, {}, new Date(2026, 10, 2, 0, 0, 0).getTime());
  assert.equal(nov2Shelves.some((s) => s.filterKind === 'halloween'), false);
});

test('seasonal classifiers reject ambiguous substring false positives like Casper - A Spirited Beginning', () => {
  const casper = mediaItem('casper-spirited', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Casper - A Spirited Beginning',
    genre: 'Famille, Fantastique',
    filename: 'Casper - A Spirited Beginning (1997).mp4',
    year: 1997,
  });
  const spiritedAway = mediaItem('spirited-away', 'Animation', '2026-12-10T10:00:00.000Z', {
    title: 'Spirited Away',
    genre: 'Animation',
    year: 2001,
  });
  const santaSangre = mediaItem('santa-sangre', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Santa Sangre',
    genre: 'Drame',
    year: 1989,
  });
  const trueSpirited = mediaItem('spirited-2022', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Spirited',
    genre: 'Comédie',
    year: 2022,
  });
  const trueElf = mediaItem('elf-2003', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Elf',
    genre: 'Comédie',
    year: 2003,
  });
  const ghostProtocol = mediaItem('mi-ghost-protocol', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Mission: Impossible - Ghost Protocol',
    genre: 'Action',
    year: 2011,
  });
  const monaLisaSmile = mediaItem('mona-lisa-smile', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Mona Lisa Smile',
    genre: 'Drame',
    year: 2003,
  });
  const pearlHarbor = mediaItem('pearl-harbor', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Pearl Harbor',
    genre: 'Guerre, Drame',
    year: 2001,
  });

  assert.equal(isHolidayChristmasMovie(casper), false);
  assert.equal(isHolidayChristmasMovie(spiritedAway), false);
  assert.equal(isHolidayChristmasMovie(santaSangre), false);
  assert.equal(isHolidayChristmasMovie(trueSpirited), true);
  assert.equal(isHolidayChristmasMovie(trueElf), true);

  assert.equal(isValentineLoveMovie(ghostProtocol), false);
  assert.equal(isHalloweenHorrorMovie(monaLisaSmile), false);
  assert.equal(isHalloweenHorrorMovie(pearlHarbor), false);
});

test('Plex source paths do not create Plex shelves or derived subfolder shelves', () => {
  const plexRootFilm = mediaItem('plex-root-film', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Footloose',
    year: 1984,
    originType: 'host-folder',
    sourceFolderId: 'folder-plex',
    sourceLabel: 'Plex',
    sourcePath: 'D:\\Plex\\Footloose (1984)\\Footloose.mkv',
    filename: 'Footloose.mkv',
    genre: 'Plex',
  });
  const plexSubfolderFilm = mediaItem('plex-subfolder-film', 'Film', '2026-12-09T10:00:00.000Z', {
    title: 'Bon Cop Bad Cop',
    year: 2006,
    originType: 'host-folder',
    sourceFolderId: 'folder-plex',
    sourceLabel: 'Plex',
    sourcePath: 'D:\\Plex\\Films Romance\\Bon Cop Bad Cop (2006)\\Bon Cop Bad Cop.mkv',
    filename: 'Bon Cop Bad Cop.mkv',
  });
  const staleUploadPlex = mediaItem('upload-plex-genre', 'Film', '2026-12-08T10:00:00.000Z', {
    title: 'Miami Vice',
    year: 2006,
    originType: 'upload',
    genre: 'Plex Media',
  });

  assert.equal(getSourceFolderShelfLabel(plexRootFilm), '');
  assert.equal(getSourceFolderShelfLabel(plexSubfolderFilm), '');
  assert.equal(getPrimaryShelfGenre(plexRootFilm), '');
  assert.equal(getPrimaryShelfGenre(staleUploadPlex), '');

  const shelves = buildLibraryShelves(
    [plexRootFilm, plexSubfolderFilm, staleUploadPlex],
    {},
    Date.UTC(2026, 11, 14)
  );
  const shelfTitles = shelves.map((s) => s.title);

  assert.equal(shelfTitles.includes('Plex'), false);
  assert.equal(shelfTitles.includes('Plex Media'), false);
  assert.equal(shelfTitles.includes('Films Romance'), false);
  assert.equal(shelfTitles.includes('Films'), true);

  const filmsShelf = shelves.find((s) => s.id === 'source::folder::folder-plex');
  assert.deepEqual(
    filmsShelf?.entries.map((e) => e.item.id).sort(),
    ['plex-root-film', 'plex-subfolder-film']
  );
});

test('Nouveautés Films keeps explicit/verified 2026 films ahead of unverified mtime=2026 films, preserves Animation/Documentaire movies, and ignores mismatched releaseDate', () => {
  const refNowMs = Date.UTC(2026, 11, 15);
  // 75 older movies whose file mtime defaulted to 2026 without an explicit year or releaseDate
  const unverifiedMtime2026Films = Array.from({ length: 75 }, (_, i) =>
    mediaItem(
      `mtime-2026-${i}`,
      'Film',
      new Date(Date.UTC(2026, 11, 15, 12, i)).toISOString(),
      {
        title: `Classic Film ${i}`,
        filename: `Classic.Film.${i}.mkv`,
        year: 2026,
      }
    )
  );

  // Real 2026 films added slightly earlier than the batch above:
  // 1) Explicit (2026) filename even with a wrongly matched 2021 releaseDate from metadata
  const explicit2026MismatchedMeta = mediaItem('real-2026-explicit', 'Film', '2026-12-10T10:00:00.000Z', {
    title: 'Action Horizon',
    filename: 'Action Horizon (2026).mkv',
    sourcePath: 'D:\\Films\\Action Horizon (2026).mkv',
    year: 2026,
    releaseDate: '2021-05-10',
  });
  // 2) Standalone 2026 Animation feature film
  const animated2026Film = mediaItem('real-2026-anim', 'Animation', '2026-12-11T10:00:00.000Z', {
    title: 'Animated Odyssey',
    filename: 'Animated Odyssey (2026).mkv',
    year: 2026,
    yearVerified: true,
    releaseDate: '2026-06-19',
  });
  // 3) Standalone 2026 Documentaire film
  const doc2026Film = mediaItem('real-2026-doc', 'Documentaire', '2026-12-09T10:00:00.000Z', {
    title: 'Ocean 2026',
    filename: 'Ocean 2026.mkv',
    year: 2026,
    releaseDate: '2026-03-01',
  });
  // 4) Animated series must NOT appear in Nouveautés Films
  const animatedSeries = mediaItem('anim-series-ep1', 'Animation', '2026-12-14T10:00:00.000Z', {
    title: 'Pilot',
    seriesName: 'Animated Show',
    year: 2026,
    yearVerified: true,
  });

  const shelves = buildLibraryShelves(
    [
      ...unverifiedMtime2026Films,
      explicit2026MismatchedMeta,
      animated2026Film,
      doc2026Film,
      animatedSeries,
    ],
    {},
    refNowMs
  );
  const recentFilms = shelves.find((s) => s.filterKind === 'recent-films');
  assert.ok(recentFilms);
  assert.deepEqual(
    recentFilms?.entries.slice(0, 3).map((e) => e.item.id),
    ['real-2026-anim', 'real-2026-explicit', 'real-2026-doc']
  );
  assert.equal(
    recentFilms?.entries.some((e) => e.item.id === 'anim-series-ep1'),
    false
  );

  // Even when a client/TV clock lags in 2025, 2026 films stay at the very top
  const laggedClockShelves = buildLibraryShelves(
    [
      mediaItem('film-2025-existing', 'Film', '2025-12-20T10:00:00.000Z', {
        title: 'Older 2025',
        year: 2025,
        yearVerified: true,
      }),
      animated2026Film,
      explicit2026MismatchedMeta,
    ],
    {},
    Date.UTC(2025, 11, 25)
  );
  const laggedRecent = laggedClockShelves.find((s) => s.filterKind === 'recent-films');
  assert.deepEqual(
    laggedRecent?.entries.map((e) => e.item.id),
    ['real-2026-anim', 'real-2026-explicit', 'film-2025-existing']
  );
});

test('Nouveautés Films prioritizes explicit (2026) in filename or title over stale auto-matched yearVerified', () => {
  const refNowMs = Date.UTC(2026, 11, 20);
  const mismatchedRemake = mediaItem('remake-2026', 'Film', '2026-12-19T12:00:00.000Z', {
    title: 'Classic Remake',
    filename: 'Classic Remake (2026).mkv',
    sourcePath: 'D:\\Nouveaute Films\\Classic Remake (2026).mkv',
    year: 1998,
    yearVerified: true,
    releaseDate: '1998-04-12',
    metadataSource: 'IMDb',
  });
  const older2025 = mediaItem('film-2025', 'Film', '2026-12-18T12:00:00.000Z', {
    title: 'Older Film',
    filename: 'Older Film (2025).mkv',
    year: 2025,
    yearVerified: true,
    releaseDate: '2025-07-01',
    metadataSource: 'IMDb',
  });
  const shelves = buildLibraryShelves([older2025, mismatchedRemake], {}, refNowMs);
  const recentFilms = shelves.find((s) => s.filterKind === 'recent-films');
  assert.ok(recentFilms);
  assert.deepEqual(
    recentFilms.entries.map((e) => e.item.id),
    ['remake-2026', 'film-2025']
  );
});

test('Nouveautés Films retains all current-year films beyond RECENT_SHELF_LIMIT when showing all', () => {
  const refNowMs = Date.UTC(2026, 11, 17);
  const currentYearFilms = Array.from({ length: 115 }, (_, index) =>
    mediaItem(
      `film-2026-${index}`,
      'Film',
      new Date(Date.UTC(2026, 10, 1 + (index % 28), 12, index)).toISOString(),
      {
        title: `Film Actuel ${index}`,
        year: 2026,
        yearVerified: true,
      }
    )
  );
  const olderFilm = mediaItem('film-2025-older', 'Film', '2025-12-01T10:00:00.000Z', {
    title: 'Ancien Film 2025',
    year: 2025,
    yearVerified: true,
  });

  const shelves = buildLibraryShelves([...currentYearFilms, olderFilm], {}, refNowMs);
  const recentFilms = shelves.find((s) => s.filterKind === 'recent-films');

  assert.ok(recentFilms);
  assert.equal(recentFilms.entries.length, 115);
  assert.equal(recentFilms.itemIds?.length, 115);
  assert.equal(
    recentFilms.entries.every((e) => e.item.year === 2026),
    true
  );
});

test('buildLibraryShelves seasonalExclusions hides items only from targeted theme shelf and preserves catalog shelves', () => {
  const holidayNowMs = Date.UTC(2026, 11, 20);
  const christmasFilm1 = mediaItem('xmas-1', 'Film', '2026-12-01T10:00:00.000Z', {
    title: 'Home Alone',
    genre: 'Comédie / Noël',
    year: 1990,
    yearVerified: true,
  });
  const christmasFilm2 = mediaItem('xmas-2', 'Film', '2026-12-02T10:00:00.000Z', {
    title: 'Elf',
    genre: 'Comédie / Noël',
    year: 2003,
    yearVerified: true,
  });

  // 1) Exclude one holiday movie from seasonal::temps-des-fetes: removed from theme, preserved in recent-films & genre shelf
  const partialShelves = buildLibraryShelves(
    [christmasFilm1, christmasFilm2],
    {},
    holidayNowMs,
    { 'seasonal::temps-des-fetes': ['xmas-1'] }
  );
  const holidayShelf = partialShelves.find((s) => s.id === 'seasonal::temps-des-fetes');
  const recentFilms = partialShelves.find((s) => s.filterKind === 'recent-films');
  assert.deepEqual(
    holidayShelf?.entries.map((e) => e.item.id),
    ['xmas-2']
  );
  assert.deepEqual(
    recentFilms?.entries.map((e) => e.item.id).sort(),
    ['xmas-1', 'xmas-2']
  );

  // 2) Exclude all holiday movies: hidden for non-admin, retained empty for admin restore
  const allExcludedNonAdmin = buildLibraryShelves(
    [christmasFilm1, christmasFilm2],
    {},
    holidayNowMs,
    { 'seasonal::temps-des-fetes': ['xmas-1', 'xmas-2'] },
    false
  );
  assert.equal(
    allExcludedNonAdmin.some((s) => s.id === 'seasonal::temps-des-fetes'),
    false
  );

  const allExcludedAdmin = buildLibraryShelves(
    [christmasFilm1, christmasFilm2],
    {},
    holidayNowMs,
    { 'seasonal::temps-des-fetes': ['xmas-1', 'xmas-2'] },
    true
  );
  const adminHolidayShelf = allExcludedAdmin.find((s) => s.id === 'seasonal::temps-des-fetes');
  assert.ok(adminHolidayShelf);
  assert.equal(adminHolidayShelf?.entries.length, 0);
});

test('seasonal theme folders include matching grouped series (1 card per series, all episodes in itemIds, series-wide exclusion)', () => {
  const holidayEp1 = mediaItem('dash-s01e01', 'Séries', '2026-12-01T10:00:00.000Z', {
    title: 'Dash',
    seriesName: 'Dash & Lily',
    seasonNumber: 1,
    episodeNumber: 1,
    genre: 'Comédie, Romance',
    description: 'Une romance de Noël à New York.',
    year: 2020,
  });
  const holidayEp2 = mediaItem('dash-s01e02', 'Séries', '2026-12-01T10:05:00.000Z', {
    title: 'Lily',
    seriesName: 'Dash & Lily',
    seasonNumber: 1,
    episodeNumber: 2,
    genre: 'Comédie, Romance',
    year: 2020,
  });
  // Sitcom with a single Christmas episode title must NOT enter Temps des Fêtes
  const friendsEp1 = mediaItem('friends-s01e01', 'Séries', '2026-12-01T08:00:00.000Z', {
    title: 'Pilot',
    seriesName: 'Friends',
    seasonNumber: 1,
    episodeNumber: 1,
    genre: 'Comédie',
    description: 'Six amis vivent à Manhattan.',
  });
  const friendsXmasEp = mediaItem('friends-s07e10', 'Séries', '2026-12-01T08:05:00.000Z', {
    title: 'The One with the Holiday Armadillo',
    seriesName: 'Friends',
    seasonNumber: 7,
    episodeNumber: 10,
    genre: 'Comédie',
  });
  const horrorEp1 = mediaItem('haunting-s01e01', 'Séries', '2026-09-20T10:00:00.000Z', {
    title: 'Steven Sees a Ghost',
    seriesName: 'The Haunting of Hill House',
    seasonNumber: 1,
    episodeNumber: 1,
    genre: 'Drame',
  });
  const horrorEp2 = mediaItem('haunting-s01e02', 'Séries', '2026-09-20T10:05:00.000Z', {
    title: 'Open Casket',
    seriesName: 'The Haunting of Hill House',
    seasonNumber: 1,
    episodeNumber: 2,
    genre: 'Horreur',
  });
  const warEp1 = mediaItem('pacific-s01e01', 'Séries', '2026-10-20T10:00:00.000Z', {
    title: 'Guadalcanal',
    seriesName: 'The Pacific',
    seasonNumber: 1,
    episodeNumber: 1,
    genre: 'Guerre',
  });
  const warEp2 = mediaItem('pacific-s01e02', 'Séries', '2026-10-20T10:05:00.000Z', {
    title: 'Basilone',
    seriesName: 'The Pacific',
    seasonNumber: 1,
    episodeNumber: 2,
    genre: 'Guerre',
  });
  const loveEp1 = mediaItem('heartstopper-s01e01', 'Séries', '2026-12-05T10:00:00.000Z', {
    title: 'Meet',
    seriesName: 'Heartstopper',
    seasonNumber: 1,
    episodeNumber: 1,
    genre: 'Drame',
  });
  const loveEp2 = mediaItem('heartstopper-s02e01', 'Séries', '2026-12-05T10:05:00.000Z', {
    title: 'Out',
    seriesName: 'Heartstopper',
    seasonNumber: 2,
    episodeNumber: 1,
    genre: 'Drame',
  });

  const catalog = [
    holidayEp1,
    holidayEp2,
    friendsEp1,
    friendsXmasEp,
    horrorEp1,
    horrorEp2,
    warEp1,
    warEp2,
    loveEp1,
    loveEp2,
  ];

  assert.equal(isHolidayChristmasSeries(holidayEp1), true);
  assert.equal(isHalloweenHorrorSeries(horrorEp2), true);
  assert.equal(isRemembranceWarTrueStorySeries(warEp1), true);
  assert.equal(isValentineLoveSeries(loveEp1), true);
  assert.equal(isHolidayChristmasMovie(holidayEp1), false);

  // Temps des Fêtes: Dash & Lily grouped as 1 card with both episode IDs, Friends excluded
  const holidayShelves = buildLibraryShelves(catalog, {}, new Date(2026, 11, 20, 12, 0, 0).getTime());
  const holidayShelf = holidayShelves.find((s) => s.id === 'seasonal::temps-des-fetes');
  assert.ok(holidayShelf);
  assert.equal(holidayShelf?.entries.length, 1);
  assert.equal(holidayShelf?.entries[0]?.seriesGroup?.isGroupedSeries, true);
  assert.equal(holidayShelf?.entries[0]?.seriesGroup?.episodeCount, 2);
  assert.deepEqual([...(holidayShelf?.itemIds || [])].sort(), ['dash-s01e01', 'dash-s01e02']);

  // Excluding episode 1 hides the entire series even when progress shifts representative to episode 2
  const holidayExcludedShelves = buildLibraryShelves(
    catalog,
    { 'dash-s01e02': { positionSec: 300, updatedAt: Date.now() } },
    new Date(2026, 11, 20, 12, 0, 0).getTime(),
    { 'seasonal::temps-des-fetes': ['dash-s01e01'] }
  );
  assert.equal(
    holidayExcludedShelves.some((s) => s.id === 'seasonal::temps-des-fetes'),
    false
  );

  // Halloween: The Haunting of Hill House grouped as 1 card
  const halloweenShelves = buildLibraryShelves(catalog, {}, new Date(2026, 9, 25, 12, 0, 0).getTime());
  const halloweenShelf = halloweenShelves.find((s) => s.id === 'seasonal::halloween');
  assert.equal(halloweenShelf?.entries.length, 1);
  assert.equal(halloweenShelf?.entries[0]?.seriesGroup?.episodeCount, 2);
  assert.deepEqual([...(halloweenShelf?.itemIds || [])].sort(), ['haunting-s01e01', 'haunting-s01e02']);

  // Jour du Souvenir: The Pacific grouped as 1 card
  const remembranceShelves = buildLibraryShelves(catalog, {}, new Date(2026, 10, 10, 12, 0, 0).getTime());
  const remembranceShelf = remembranceShelves.find((s) => s.id === 'seasonal::jour-du-souvenir');
  assert.equal(remembranceShelf?.entries.length, 1);
  assert.deepEqual([...(remembranceShelf?.itemIds || [])].sort(), ['pacific-s01e01', 'pacific-s01e02']);

  // Saint-Valentin: Heartstopper (2 seasons) and Dash & Lily (romance) grouped cleanly
  const valentineShelves = buildLibraryShelves(catalog, {}, new Date(2027, 1, 14, 12, 0, 0).getTime());
  const valentineShelf = valentineShelves.find((s) => s.id === 'seasonal::saint-valentin');
  assert.ok(valentineShelf);
  const heartstopperEntry = valentineShelf?.entries.find(
    (e) => e.item.seriesName === 'Heartstopper'
  );
  assert.ok(heartstopperEntry);
  assert.equal(heartstopperEntry?.seriesGroup?.seasonCount, 2);
  assert.equal(heartstopperEntry?.seriesGroup?.episodeCount, 2);
});

test('buildLibraryShelves seasonalInclusions syncs manually added movies and series into active and future themes', () => {
  const customMovie = mediaItem('movie-action-custom', 'Film', '2026-12-01T12:00:00Z', {
    title: 'Die Hard',
    genre: 'Action',
    description: 'Un policier affronte des ravisseurs dans un gratte-ciel.',
  });
  const customSeriesEp1 = mediaItem('custom-s01e01', 'Séries', '2026-12-01T12:00:00Z', {
    title: 'Custom Show - S01E01',
    seriesName: 'Custom Show',
    seasonNumber: 1,
    episodeNumber: 1,
    genre: 'Drame',
    description: 'Episode pilote.',
  });
  const customSeriesEp2 = mediaItem('custom-s01e02', 'Séries', '2026-12-01T12:05:00Z', {
    title: 'Custom Show - S01E02',
    seriesName: 'Custom Show',
    seasonNumber: 1,
    episodeNumber: 2,
    genre: 'Drame',
    description: 'Deuxième épisode.',
  });
  const catalog = [customMovie, customSeriesEp1, customSeriesEp2];
  const inclusions = {
    'seasonal::temps-des-fetes': ['movie-action-custom', 'custom-s01e01'],
    'seasonal::halloween': ['movie-action-custom', 'custom-s01e01', 'custom-s01e02'],
    'seasonal::saint-valentin': ['custom-s01e01'],
  };

  // Active Holiday season (Dec 20, 2026): movie and grouped series appear in Temps des Fêtes
  const decShelves = buildLibraryShelves(
    catalog,
    {},
    new Date(2026, 11, 20, 12, 0, 0).getTime(),
    {},
    false,
    inclusions
  );
  const holidayShelf = decShelves.find((s) => s.id === 'seasonal::temps-des-fetes');
  assert.ok(holidayShelf);
  assert.equal(holidayShelf?.entries.length, 2);
  assert.ok(holidayShelf?.itemIds?.includes('movie-action-custom'));
  assert.ok(holidayShelf?.itemIds?.includes('custom-s01e01'));
  assert.ok(holidayShelf?.itemIds?.includes('custom-s01e02'));
  assert.equal(
    decShelves.some((s) => s.id === 'seasonal::halloween'),
    false,
    'future theme stays hidden until its calendar period'
  );

  // Future Halloween season (Oct 15, 2027): synced inclusions appear automatically
  const octShelves = buildLibraryShelves(
    catalog,
    {},
    new Date(2027, 9, 15, 12, 0, 0).getTime(),
    {},
    false,
    inclusions
  );
  const halloweenShelf = octShelves.find((s) => s.id === 'seasonal::halloween');
  assert.ok(halloweenShelf);
  assert.equal(halloweenShelf?.entries.length, 2);

  // Exclusion takes precedence over inclusion if both somehow present
  const excludedDecShelves = buildLibraryShelves(
    catalog,
    {},
    new Date(2026, 11, 20, 12, 0, 0).getTime(),
    { 'seasonal::temps-des-fetes': ['movie-action-custom'] },
    false,
    inclusions
  );
  const filteredHolidayShelf = excludedDecShelves.find(
    (s) => s.id === 'seasonal::temps-des-fetes'
  );
  assert.equal(filteredHolidayShelf?.entries.length, 1);
  assert.equal(filteredHolidayShelf?.itemIds?.includes('movie-action-custom'), false);
});
