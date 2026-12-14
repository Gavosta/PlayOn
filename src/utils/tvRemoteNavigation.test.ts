import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeFastVerticalScrollDelta,
  findBestVerticalNavigationTarget,
  type VerticalNavCandidate,
} from './tvRemoteNavigation';

function makeCandidate(
  id: string,
  top: number,
  left: number,
  width = 220,
  height = 200
): VerticalNavCandidate<string> {
  return {
    item: id,
    rect: {
      top,
      bottom: top + height,
      left,
      right: left + width,
      width,
      height,
    },
  };
}

test('findBestVerticalNavigationTarget selects aligned element in the next row on ArrowDown', () => {
  const row1Col1 = makeCandidate('r1c1', 100, 40);
  const row1Col2 = makeCandidate('r1c2', 100, 300);
  const row2Col1 = makeCandidate('r2c1', 340, 40);
  const row2Col2 = makeCandidate('r2c2', 340, 300);
  const row3Col2 = makeCandidate('r3c2', 580, 300);

  const next = findBestVerticalNavigationTarget(
    row1Col2.rect,
    [row1Col1, row1Col2, row2Col1, row2Col2, row3Col2],
    1,
    { isRepeat: false }
  );
  assert.equal(next?.item, 'r2c2');
});

test('findBestVerticalNavigationTarget skips a row when holding ArrowDown (isRepeat)', () => {
  const row1Col1 = makeCandidate('r1c1', 100, 40);
  const row2Col1 = makeCandidate('r2c1', 340, 40);
  const row3Col1 = makeCandidate('r3c1', 580, 40);

  const next = findBestVerticalNavigationTarget(
    row1Col1.rect,
    [row1Col1, row2Col1, row3Col1],
    1,
    { isRepeat: true }
  );
  assert.equal(next?.item, 'r3c1');
});

test('findBestVerticalNavigationTarget navigates cleanly upward on ArrowUp', () => {
  const row1Col1 = makeCandidate('r1c1', 100, 40);
  const row2Col1 = makeCandidate('r2c1', 340, 40);
  const row2Col2 = makeCandidate('r2c2', 340, 300);

  const prev = findBestVerticalNavigationTarget(
    row2Col2.rect,
    [row1Col1, row2Col1, row2Col2],
    -1,
    { isRepeat: false }
  );
  assert.equal(prev?.item, 'r1c1');
});

test('computeFastVerticalScrollDelta advances crisply down toward upper-third framing', () => {
  const target = makeCandidate('r2', 420, 40, 220, 200).rect;
  const delta = computeFastVerticalScrollDelta({
    targetRect: target,
    viewportHeight: 720,
    direction: 1,
    isRepeat: false,
    currentScrollTop: 100,
    maxScrollTop: 3000,
  });
  assert.ok(delta >= 240, `Expected fast downward scroll delta >= 240px, got ${delta}`);
  assert.ok(delta <= target.top - 24, `Expected target to remain on screen, got delta ${delta}`);
});

test('computeFastVerticalScrollDelta uses rapid stride when holding ArrowDown', () => {
  const target = makeCandidate('r3', 560, 40, 220, 200).rect;
  const delta = computeFastVerticalScrollDelta({
    targetRect: target,
    viewportHeight: 720,
    direction: 1,
    isRepeat: true,
    currentScrollTop: 100,
    maxScrollTop: 3000,
  });
  assert.ok(delta >= 440, `Expected rapid repeat scroll delta >= 440px, got ${delta}`);
});
