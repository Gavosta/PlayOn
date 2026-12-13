import assert from 'node:assert/strict';
import test from 'node:test';
import { getContentFollowKey } from './contentFollow';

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
