import assert from 'node:assert/strict';
import test from 'node:test';
import type { WatchProgressEntry } from '../src/types/media.ts';
import {
  DLNA_IDLE_SESSION_TTL_MS,
  DLNA_PAUSED_STALE_TTL_MS,
  DLNA_RESTART_MAX_AGE_MS,
  DLNA_UNREACHABLE_SESSION_TTL_MS,
  isDlnaPlaybackAtCreditsServer,
  isStaleProgressUpdate,
  resolveDlnaPersistedPosition,
  resolveWatchedState,
  sanitizeProgressProfileId,
  shouldBypassStaleProgressCheck,
  shouldExpireDlnaSession,
  shouldOverwriteDlnaSessionPosition,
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
  // French catalog categories: Séries uses 360s threshold even without seriesName; Musique/Podcast are not films
  assert.equal(
    isDlnaPlaybackAtCreditsServer(1900, 2700, { mediaKind: 'video', category: 'Séries' }),
    false
  );
  assert.equal(
    isDlnaPlaybackAtCreditsServer(2350, 2700, { mediaKind: 'video', category: 'Séries' }),
    true
  );
  assert.equal(
    isDlnaPlaybackAtCreditsServer(1900, 2700, { mediaKind: 'video', category: 'Film' }),
    true
  );
  assert.equal(
    isDlnaPlaybackAtCreditsServer(1500, 2400, { category: 'Musique' }),
    false
  );
  assert.equal(
    isDlnaPlaybackAtCreditsServer(1500, 2400, { category: 'Podcast' }),
    false
  );
});

test('shouldOverwriteDlnaSessionPosition prevents idle 0s from wiping watched progress', () => {
  assert.equal(shouldOverwriteDlnaSessionPosition('idle', 0, 1200), false);
  assert.equal(shouldOverwriteDlnaSessionPosition('idle', 500, 480), true);
  assert.equal(shouldOverwriteDlnaSessionPosition('playing', 0, 1200), true);
  assert.equal(shouldOverwriteDlnaSessionPosition('paused', 0, 1200), true);
  assert.equal(shouldOverwriteDlnaSessionPosition('idle', -1, 1200), false);
});

test('shouldExpireDlnaSession expires idle, unreachable, paused, and stale sessions', () => {
  const now = 1_000_000_000;
  assert.equal(
    shouldExpireDlnaSession({ status: 'playing', updatedAt: now - 10_000 }, now),
    null
  );
  assert.equal(
    shouldExpireDlnaSession(
      { status: 'idle', updatedAt: now - 10_000, idleSince: now - DLNA_IDLE_SESSION_TTL_MS - 1 },
      now
    ),
    'idle_timeout'
  );
  assert.equal(
    shouldExpireDlnaSession(
      { status: 'playing', updatedAt: now - 10_000, unreachableSince: now - DLNA_UNREACHABLE_SESSION_TTL_MS - 1 },
      now
    ),
    'unreachable_timeout'
  );
  assert.equal(
    shouldExpireDlnaSession(
      { status: 'paused', updatedAt: now - DLNA_PAUSED_STALE_TTL_MS - 1 },
      now
    ),
    'paused_timeout'
  );
  assert.equal(
    shouldExpireDlnaSession(
      { status: 'playing', updatedAt: now - DLNA_RESTART_MAX_AGE_MS - 1 },
      now
    ),
    'stale_timeout'
  );
});
