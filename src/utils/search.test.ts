import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSearchText } from './search';

test('normalizes accents and whitespace for French search queries', () => {
  assert.equal(normalizeSearchText('  Épisode spécial  '), 'episode special');
});

test('normalizes numeric values for searchable metadata', () => {
  assert.equal(normalizeSearchText(2025), '2025');
});
