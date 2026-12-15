import assert from 'node:assert/strict';
import test from 'node:test';
import type { WatchProgressEntry } from '../src/types/media.ts';
import {
  isStaleProgressUpdate,
  resolveWatchedState,
  shouldBypassStaleProgressCheck,
} from './progressSync.ts';

const completed: WatchProgressEntry = {
  mediaId: 'film',
  positionSec: 1800,
  durationSec: 3600,
  updatedAt: 200,
  clientUpdatedAt: 200,
  deviceId: 'firetv-1',
  watched: true,
};

test('ordinary progress updates preserve a completed marker', () => {
  assert.equal(resolveWatchedState(completed, undefined), true);
});

test('an explicit replay update can clear the completed marker', () => {
  assert.equal(resolveWatchedState(completed, false), false);
});

test('out-of-order progress updates are rejected', () => {
  assert.equal(isStaleProgressUpdate(completed, 199), true);
  assert.equal(isStaleProgressUpdate(completed, 200), true);
  assert.equal(isStaleProgressUpdate(completed, 201), false);
  assert.equal(isStaleProgressUpdate(undefined, 1), false);
});

test('forced toggles and cross-device handoffs bypass stale client timestamp rejection', () => {
  assert.equal(shouldBypassStaleProgressCheck(completed, { force: true }), true);
  assert.equal(
    shouldBypassStaleProgressCheck(completed, { deviceId: 'desktop-1', nowMs: 2000 }),
    true
  );
  assert.equal(
    shouldBypassStaleProgressCheck(completed, { deviceId: 'firetv-1', nowMs: 5000 }),
    false
  );
  assert.equal(
    shouldBypassStaleProgressCheck(completed, { deviceId: 'desktop-1', nowMs: 500 }),
    false
  );
});
