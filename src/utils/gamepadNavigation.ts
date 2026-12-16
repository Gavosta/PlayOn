export type XboxGamepadAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'confirm'
  | 'back'
  | 'playPause'
  | 'search'
  | 'seekBack'
  | 'seekForward'
  | 'prevMedia'
  | 'nextMedia';

export interface GamepadButtonLike {
  pressed: boolean;
  value?: number;
}

export interface GamepadLike {
  connected?: boolean;
  mapping?: string;
  buttons: ReadonlyArray<GamepadButtonLike | null | undefined>;
  axes: ReadonlyArray<number>;
}

export interface GamepadRepeatState {
  pressedSinceMs: Partial<Record<XboxGamepadAction, number>>;
  lastEmittedMs: Partial<Record<XboxGamepadAction, number>>;
}

export interface EmittedGamepadAction {
  action: XboxGamepadAction;
  repeat: boolean;
}

const REPEATABLE_ACTIONS = new Set<XboxGamepadAction>([
  'up',
  'down',
  'left',
  'right',
  'seekBack',
  'seekForward',
]);

function isButtonActive(
  buttons: ReadonlyArray<GamepadButtonLike | null | undefined>,
  index: number,
  threshold = 0.5
): boolean {
  const btn = buttons[index];
  if (!btn) return false;
  if (btn.pressed) return true;
  return typeof btn.value === 'number' && btn.value >= threshold;
}

/**
 * Extracts standard Xbox Series X|S / Xbox One / W3C standard Gamepad actions.
 */
export function extractPressedGamepadActions(
  gamepad: GamepadLike | null | undefined,
  deadzone = 0.45
): Set<XboxGamepadAction> {
  const actions = new Set<XboxGamepadAction>();
  if (!gamepad || gamepad.connected === false) {
    return actions;
  }

  const buttons = gamepad.buttons || [];
  const axes = gamepad.axes || [];

  // Face & shoulder buttons (Xbox layout)
  if (isButtonActive(buttons, 0)) actions.add('confirm'); // A
  if (isButtonActive(buttons, 1)) actions.add('back'); // B
  if (isButtonActive(buttons, 2) || isButtonActive(buttons, 9)) {
    actions.add('playPause'); // X or Menu/Start
  }
  if (isButtonActive(buttons, 3) || isButtonActive(buttons, 8)) {
    actions.add('search'); // Y or View/Back
  }
  if (isButtonActive(buttons, 4)) actions.add('seekBack'); // LB
  if (isButtonActive(buttons, 5)) actions.add('seekForward'); // RB
  if (isButtonActive(buttons, 6, 0.55)) actions.add('prevMedia'); // LT
  if (isButtonActive(buttons, 7, 0.55)) actions.add('nextMedia'); // RT

  // D-pad buttons (12=Up, 13=Down, 14=Left, 15=Right)
  if (isButtonActive(buttons, 12)) actions.add('up');
  if (isButtonActive(buttons, 13)) actions.add('down');
  if (isButtonActive(buttons, 14)) actions.add('left');
  if (isButtonActive(buttons, 15)) actions.add('right');

  // Left analog stick (axes[0] = X, axes[1] = Y)
  const axisX = typeof axes[0] === 'number' && Number.isFinite(axes[0]) ? axes[0] : 0;
  const axisY = typeof axes[1] === 'number' && Number.isFinite(axes[1]) ? axes[1] : 0;
  if (axisX <= -deadzone) actions.add('left');
  else if (axisX >= deadzone) actions.add('right');
  if (axisY <= -deadzone) actions.add('up');
  else if (axisY >= deadzone) actions.add('down');

  return actions;
}

export function createGamepadRepeatState(): GamepadRepeatState {
  return {
    pressedSinceMs: {},
    lastEmittedMs: {},
  };
}

/**
 * Advances repeat/debounce timers across all connected gamepads and emits edge/repeat actions.
 */
export function stepGamepadInput(
  gamepads: ReadonlyArray<GamepadLike | null | undefined>,
  nowMs: number,
  state: GamepadRepeatState,
  options?: {
    deadzone?: number;
    initialDelayMs?: number;
    repeatIntervalMs?: number;
  }
): EmittedGamepadAction[] {
  const deadzone = options?.deadzone ?? 0.45;
  const initialDelayMs = options?.initialDelayMs ?? 330;
  const repeatIntervalMs = options?.repeatIntervalMs ?? 125;

  const combined = new Set<XboxGamepadAction>();
  for (const pad of gamepads) {
    if (!pad || pad.connected === false) continue;
    for (const act of extractPressedGamepadActions(pad, deadzone)) {
      combined.add(act);
    }
  }

  // Clear released actions
  for (const key of Object.keys(state.pressedSinceMs) as XboxGamepadAction[]) {
    if (!combined.has(key)) {
      delete state.pressedSinceMs[key];
      delete state.lastEmittedMs[key];
    }
  }

  const emitted: EmittedGamepadAction[] = [];
  for (const action of combined) {
    const firstPressedAt = state.pressedSinceMs[action];
    if (firstPressedAt === undefined) {
      state.pressedSinceMs[action] = nowMs;
      state.lastEmittedMs[action] = nowMs;
      emitted.push({ action, repeat: false });
      continue;
    }

    if (!REPEATABLE_ACTIONS.has(action)) {
      continue;
    }

    const lastEmittedAt = state.lastEmittedMs[action] ?? firstPressedAt;
    if (
      nowMs - firstPressedAt >= initialDelayMs &&
      nowMs - lastEmittedAt >= repeatIntervalMs
    ) {
      state.lastEmittedMs[action] = nowMs;
      emitted.push({ action, repeat: true });
    }
  }

  return emitted;
}
