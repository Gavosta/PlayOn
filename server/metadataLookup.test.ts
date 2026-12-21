import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { extractExplicitYearFromText, parseMediaFromPath } from './metadataLookup';

test('classifies a year-labelled movie under a series library as a film', () => {
  const root = path.resolve('/media/Series');
  const file = path.join(
    root,
    'Masters of the Universe (2026)',
    'Masters of the Universe (2026).mkv'
  );

  const parsed = parseMediaFromPath(file, root, 'Séries');

  assert.equal(parsed.detectedCategory, 'Film');
  assert.equal(parsed.seriesName, undefined);
  assert.equal(parsed.seasonNumber, undefined);
  assert.equal(parsed.episodeNumber, undefined);
});

test('keeps episodes in a season folder classified as series', () => {
  const root = path.resolve('/media/Series');
  const file = path.join(root, 'Banshee', 'Season 1', 'Banshee S01E01.mkv');

  const parsed = parseMediaFromPath(file, root, 'Séries');

  assert.equal(parsed.detectedCategory, 'Séries');
  assert.equal(parsed.seriesName, 'Banshee');
  assert.equal(parsed.seasonNumber, 1);
  assert.equal(parsed.episodeNumber, 1);
});

test('extracts release year from standalone 2026 subfolder without treating 2026 as movie title', () => {
  const root = path.resolve('/media/Films');
  const file = path.join(root, '2026', 'Nouveau Film.mkv');

  const parsed = parseMediaFromPath(file, root, 'Film');

  assert.equal(parsed.cleanTitle, 'Nouveau Film');
  assert.equal(parsed.year, 2026);
  assert.equal(parsed.detectedCategory, 'Film');
  assert.equal(parsed.detectedGenre, undefined);
});

test('extracts bracketed and underscore-delimited release years from filenames', () => {
  const root = path.resolve('/media/Films');
  const bracketed = parseMediaFromPath(
    path.join(root, 'Nouveau Film [2026] [1080p].mkv'),
    root,
    'Film'
  );
  assert.equal(bracketed.cleanTitle, 'Nouveau Film');
  assert.equal(bracketed.year, 2026);

  assert.equal(extractExplicitYearFromText('Nouveau Film [2026] [1080p].mkv'), 2026);
  assert.equal(extractExplicitYearFromText('Nouveau_Film_2026_1080p.mkv'), 2026);
});

