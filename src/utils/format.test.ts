import assert from 'node:assert/strict';
import test from 'node:test';
import type { MediaItem } from '../types/media';
import { getSeriesEpisodesForItem } from './format';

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
