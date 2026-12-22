import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getWatchPartyPositionAt,
  resolveWatchPartyDriftCorrection,
  shouldApplyWatchPartySeek,
  shouldRestartTranscodedPlaybackForPartySeek,
} from './watchPartySync';

test('projects playing positions using playback rate and elapsed time', () => {
  assert.equal(
    getWatchPartyPositionAt(
      { positionSec: 30, status: 'playing', playbackRate: 1.5 },
      1000,
      5000
    ),
    36
  );
});

test('does not advance paused playback or project backwards in time', () => {
  assert.equal(
    getWatchPartyPositionAt(
      { positionSec: 30, status: 'paused', playbackRate: 1 },
      1000,
      5000
    ),
    30
  );
  assert.equal(
    getWatchPartyPositionAt(
      { positionSec: 30, status: 'playing', playbackRate: 1 },
      5000,
      1000
    ),
    30
  );
});

test('avoids repeated Watch Party seeks for small streaming drift', () => {
  assert.equal(shouldApplyWatchPartySeek(100, 103, 4.5), false);
  assert.equal(shouldApplyWatchPartySeek(100, 105, 4.5), true);
});

test('restarts transcoding only for an initial sync, a room join, or a backward seek', () => {
  assert.equal(
    shouldRestartTranscodedPlaybackForPartySeek({
      localTargetSec: 8,
      hasMediaStarted: false,
      transcodeStartSec: 0,
      joinedRoom: false,
    }),
    true
  );
  assert.equal(
    shouldRestartTranscodedPlaybackForPartySeek({
      localTargetSec: 8,
      hasMediaStarted: true,
      transcodeStartSec: 90,
      joinedRoom: false,
    }),
    false
  );
  assert.equal(
    shouldRestartTranscodedPlaybackForPartySeek({
      localTargetSec: -2,
      hasMediaStarted: true,
      transcodeStartSec: 90,
      joinedRoom: false,
    }),
    true
  );
  assert.equal(
    shouldRestartTranscodedPlaybackForPartySeek({
      localTargetSec: 8,
      hasMediaStarted: true,
      transcodeStartSec: 90,
      joinedRoom: true,
    }),
    true
  );
});

test('uses gentle playbackRate nudges for small Watch Party drift and seeks only on large drift', () => {
  assert.deepEqual(
    resolveWatchPartyDriftCorrection({
      currentPositionSec: 100,
      targetPositionSec: 100.3,
      basePlaybackRate: 1,
      hardSeekThresholdSec: 2.2,
      allowRateAdjust: true,
    }),
    { kind: 'none', targetRate: 1, driftSec: 100.3 - 100 }
  );
  assert.deepEqual(
    resolveWatchPartyDriftCorrection({
      currentPositionSec: 100,
      targetPositionSec: 101.0,
      basePlaybackRate: 1,
      hardSeekThresholdSec: 2.2,
      allowRateAdjust: true,
    }),
    { kind: 'rate', targetRate: 1.03, driftSec: 1 }
  );
  assert.deepEqual(
    resolveWatchPartyDriftCorrection({
      currentPositionSec: 101.5,
      targetPositionSec: 100,
      basePlaybackRate: 1,
      hardSeekThresholdSec: 2.2,
      allowRateAdjust: true,
    }),
    { kind: 'rate', targetRate: 0.95, driftSec: -1.5 }
  );
  assert.deepEqual(
    resolveWatchPartyDriftCorrection({
      currentPositionSec: 100,
      targetPositionSec: 104,
      basePlaybackRate: 1,
      hardSeekThresholdSec: 2.2,
      allowRateAdjust: true,
    }),
    { kind: 'seek', targetRate: 1, driftSec: 4 }
  );
  assert.deepEqual(
    resolveWatchPartyDriftCorrection({
      currentPositionSec: 100,
      targetPositionSec: 101,
      basePlaybackRate: 1,
      hardSeekThresholdSec: 2.2,
      allowRateAdjust: false,
    }),
    { kind: 'none', targetRate: 1, driftSec: 1 }
  );
});
