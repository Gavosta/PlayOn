import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldPreventZoomKeydown,
  shouldPreventZoomWheel,
  shouldPreventPinchTouch,
} from './zoomLock.ts';

describe('zoomLock helpers', () => {
  it('blocks Ctrl/Cmd zoom keyboard shortcuts while letting plain typing pass', () => {
    assert.equal(shouldPreventZoomKeydown({ ctrlKey: true, key: '+' }), true);
    assert.equal(shouldPreventZoomKeydown({ ctrlKey: true, key: '-' }), true);
    assert.equal(shouldPreventZoomKeydown({ metaKey: true, key: '=' }), true);
    assert.equal(shouldPreventZoomKeydown({ metaKey: true, code: 'NumpadAdd' }), true);
    assert.equal(shouldPreventZoomKeydown({ ctrlKey: true, code: 'Digit0' }), true);
    assert.equal(shouldPreventZoomKeydown({ ctrlKey: false, metaKey: false, key: '+' }), false);
    assert.equal(shouldPreventZoomKeydown({ ctrlKey: true, key: 'k' }), false);
  });

  it('blocks Ctrl/Cmd+wheel and trackpad pinch-zoom wheel events while allowing normal scroll', () => {
    assert.equal(shouldPreventZoomWheel({ ctrlKey: true }), true);
    assert.equal(shouldPreventZoomWheel({ metaKey: true }), true);
    assert.equal(shouldPreventZoomWheel({ ctrlKey: false, metaKey: false }), false);
  });

  it('blocks multi-finger pinch touch events while allowing single-finger touch', () => {
    assert.equal(shouldPreventPinchTouch({ touches: { length: 2 } }), true);
    assert.equal(shouldPreventPinchTouch({ touches: { length: 1 } }), false);
    assert.equal(shouldPreventPinchTouch({}), false);
  });
});
