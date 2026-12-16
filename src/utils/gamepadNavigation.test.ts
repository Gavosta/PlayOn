import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createGamepadRepeatState,
  extractPressedGamepadActions,
  stepGamepadInput,
  type GamepadLike,
} from './gamepadNavigation.ts';

function makeXboxPad(overrides?: {
  pressedButtons?: number[];
  triggerValues?: Record<number, number>;
  axes?: number[];
  connected?: boolean;
}): GamepadLike {
  const buttons = Array.from({ length: 16 }, (_, idx) => {
    const triggerVal = overrides?.triggerValues?.[idx];
    const pressed = Boolean(overrides?.pressedButtons?.includes(idx));
    return {
      pressed,
      value: typeof triggerVal === 'number' ? triggerVal : pressed ? 1 : 0,
    };
  });
  return {
    connected: overrides?.connected ?? true,
    mapping: 'standard',
    buttons,
    axes: overrides?.axes ?? [0, 0, 0, 0],
  };
}

describe('Xbox Gamepad navigation engine', () => {
  it('maps Xbox face buttons, bumpers, triggers, D-pad, and analog stick deadzone', () => {
    const pad = makeXboxPad({
      pressedButtons: [0, 1, 2, 3, 4, 5, 12, 15],
      triggerValues: { 6: 0.85, 7: 0.2 },
      axes: [-0.7, 0.2, 0, 0],
    });

    const actions = extractPressedGamepadActions(pad);
    assert.equal(actions.has('confirm'), true);
    assert.equal(actions.has('back'), true);
    assert.equal(actions.has('playPause'), true);
    assert.equal(actions.has('search'), true);
    assert.equal(actions.has('seekBack'), true);
    assert.equal(actions.has('seekForward'), true);
    assert.equal(actions.has('prevMedia'), true);
    assert.equal(actions.has('nextMedia'), false); // 0.2 below 0.55 threshold
    assert.equal(actions.has('up'), true);
    assert.equal(actions.has('right'), true);
    assert.equal(actions.has('left'), true); // from left stick -0.7
    assert.equal(actions.has('down'), false); // 0.2 within 0.45 deadzone
  });

  it('triggers face buttons once per press and repeats directional actions after hold delay', () => {
    const state = createGamepadRepeatState();
    const holdPad = makeXboxPad({ pressedButtons: [0, 13] }); // A + D-pad Down

    const t0 = stepGamepadInput([holdPad], 1000, state);
    assert.deepEqual(t0, [
      { action: 'confirm', repeat: false },
      { action: 'down', repeat: false },
    ]);

    // Before initialDelayMs (330ms), nothing repeats
    const t1 = stepGamepadInput([holdPad], 1200, state);
    assert.deepEqual(t1, []);

    // After initialDelayMs, 'down' repeats while 'confirm' does NOT repeat
    const t2 = stepGamepadInput([holdPad], 1360, state);
    assert.deepEqual(t2, [{ action: 'down', repeat: true }]);

    const t3 = stepGamepadInput([holdPad], 1500, state);
    assert.deepEqual(t3, [{ action: 'down', repeat: true }]);

    // Releasing resets state so next press emits immediately
    const released = stepGamepadInput([makeXboxPad()], 1550, state);
    assert.deepEqual(released, []);

    const t4 = stepGamepadInput([makeXboxPad({ pressedButtons: [0] })], 1600, state);
    assert.deepEqual(t4, [{ action: 'confirm', repeat: false }]);
  });
});
