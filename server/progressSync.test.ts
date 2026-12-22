import assert from 'node:assert/strict';
import test from 'node:test';
import type { WatchProgressEntry } from '../src/types/media.ts';
import {
  isDlnaPlaybackAtCreditsServer,
  isStaleProgressUpdate,
  resolveDlnaPersistedPosition,
  resolveWatchedState,
  sanitizeProgressProfileId,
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

test('sanitizeProgressProfileId accepts safe IDs and falls back to default', () => {
  assert.equal(sanitizeProgressProfileId('profile_1-abc'), 'profile_1-abc');
  assert.equal(sanitizeProgressProfileId('  kids  '), 'kids');
  assert.equal(sanitizeProgressProfileId('bad/id'), 'default');
  assert.equal(sanitizeProgressProfileId(undefined), 'default');
});

test('resolveDlnaPersistedPosition preserves progress on stop and prefers live TV position on pause', () => {
  // TV reports 0/idle after stop — keep the known watched progress
  assert.equal(
    resolveDlnaPersistedPosition({
      action: 'stop',
      livePositionSec: 0,
      liveStatus: 'idle',
      sessionPositionSec: 640,
      clientPositionSec: 635,
      maxObservedPosSec: 645,
      durationSec: 3600,
    }),
    645
  );
  // Active TV pause reports exact live position even if client was behind
  assert.equal(
    resolveDlnaPersistedPosition({
      action: 'pause',
      livePositionSec: 712,
      liveStatus: 'paused',
      sessionPositionSec: 700,
      clientPositionSec: 698,
      durationSec: 3600,
    }),
    712
  );
  // Pause with unreachable TV falls back to session/client position
  assert.equal(
    resolveDlnaPersistedPosition({
      action: 'pause',
      livePositionSec: undefined,
      sessionPositionSec: 500,
      clientPositionSec: 495,
      durationSec: 3600,
    }),
    500
  );
  // Clamps to duration
  assert.equal(
    resolveDlnaPersistedPosition({
      action: 'stop',
      livePositionSec: 4000,
      liveStatus: 'playing',
      durationSec: 3600,
    }),
    3600
  );
});

test('isDlnaPlaybackAtCreditsServer matches film and episode thresholds', () => {
  assert.equal(
    isDlnaPlaybackAtCreditsServer(960, 1320, { seriesName: 'Show', mediaKind: 'video' }),
    true
  );
  assert.equal(
    isDlnaPlaybackAtCreditsServer(900, 1320, { seriesName: 'Show', mediaKind: 'video' }),
    false
  );
  assert.equal(
    isDlnaPlaybackAtCreditsServer(5100, 6000, { mediaKind: 'video', category: 'movies' }),
    true
  );
  assert.equal(
    isDlnaPlaybackAtCreditsServer(5000, 6000, { mediaKind: 'video', category: 'movies' }),
    false
  );
});

