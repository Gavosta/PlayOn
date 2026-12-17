import assert from 'node:assert/strict';
import test from 'node:test';
import {
  needsDirectMediaSourceAssign,
  resolveFloatingModeOnMediaSwitch,
  shouldPreserveMiniOnPipLeave,
} from './floatingPlayerTransition';

test('resolveFloatingModeOnMediaSwitch preserves in-app mini window when switching videos', () => {
  assert.deepEqual(
    resolveFloatingModeOnMediaSwitch({
      wasMiniMode: true,
      wasExternalPipActive: false,
      isDomPictureInPictureActive: false,
      isAudioMedia: false,
    }),
    {
      keepMiniMode: true,
      keepExternalPipActive: false,
      shouldExitExternalPip: false,
    }
  );
});

test('resolveFloatingModeOnMediaSwitch preserves OS Picture-in-Picture when switching videos', () => {
  assert.deepEqual(
    resolveFloatingModeOnMediaSwitch({
      wasMiniMode: true,
      wasExternalPipActive: true,
      isDomPictureInPictureActive: true,
      isAudioMedia: false,
    }),
    {
      keepMiniMode: true,
      keepExternalPipActive: true,
      shouldExitExternalPip: false,
    }
  );
});

test('resolveFloatingModeOnMediaSwitch exits video OS PiP cleanly when switching to audio while staying mini', () => {
  assert.deepEqual(
    resolveFloatingModeOnMediaSwitch({
      wasMiniMode: true,
      wasExternalPipActive: true,
      isDomPictureInPictureActive: true,
      isAudioMedia: true,
    }),
    {
      keepMiniMode: true,
      keepExternalPipActive: false,
      shouldExitExternalPip: true,
    }
  );
});

test('resolveFloatingModeOnMediaSwitch keeps fullscreen mode when not floating', () => {
  assert.deepEqual(
    resolveFloatingModeOnMediaSwitch({
      wasMiniMode: false,
      wasExternalPipActive: false,
      isDomPictureInPictureActive: false,
      isAudioMedia: false,
    }),
    {
      keepMiniMode: false,
      keepExternalPipActive: false,
      shouldExitExternalPip: false,
    }
  );
});

test('shouldPreserveMiniOnPipLeave keeps mini mode only within active media switch guard', () => {
  assert.equal(shouldPreserveMiniOnPipLeave(true, 1000, 1500), true);
  assert.equal(shouldPreserveMiniOnPipLeave(true, 1501, 1500), false);
  assert.equal(shouldPreserveMiniOnPipLeave(false, 1000, 1500), false);
});

test('needsDirectMediaSourceAssign detects missing or stale src attribute', () => {
  assert.equal(needsDirectMediaSourceAssign(null, '/api/stream/m2?ticket=t2'), true);
  assert.equal(needsDirectMediaSourceAssign('/api/stream/m1?ticket=t1', '/api/stream/m2?ticket=t2'), true);
  assert.equal(needsDirectMediaSourceAssign('/api/stream/m2?ticket=t2', '/api/stream/m2?ticket=t2'), false);
  assert.equal(needsDirectMediaSourceAssign(null, ''), false);
});
