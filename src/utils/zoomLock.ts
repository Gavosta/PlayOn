export interface ZoomKeyLikeEvent {
  ctrlKey?: boolean;
  metaKey?: boolean;
  key?: string;
  code?: string;
  preventDefault: () => void;
}

export interface ZoomWheelLikeEvent {
  ctrlKey?: boolean;
  metaKey?: boolean;
  preventDefault: () => void;
}

export interface ZoomTouchLikeEvent {
  touches?: { length: number } | ArrayLike<unknown>;
  preventDefault: () => void;
}

const ZOOM_KEYS = new Set(['+', '=', '-', '_', '0']);
const ZOOM_CODES = new Set([
  'Equal',
  'Minus',
  'NumpadAdd',
  'NumpadSubtract',
  'Numpad0',
  'Digit0',
]);

export function shouldPreventZoomKeydown(event: Pick<ZoomKeyLikeEvent, 'ctrlKey' | 'metaKey' | 'key' | 'code'>): boolean {
  if (!event.ctrlKey && !event.metaKey) return false;
  if (event.key && ZOOM_KEYS.has(event.key)) return true;
  if (event.code && ZOOM_CODES.has(event.code)) return true;
  return false;
}

export function shouldPreventZoomWheel(event: Pick<ZoomWheelLikeEvent, 'ctrlKey' | 'metaKey'>): boolean {
  return Boolean(event.ctrlKey || event.metaKey);
}

export function shouldPreventPinchTouch(event: Pick<ZoomTouchLikeEvent, 'touches'>): boolean {
  return Boolean(event.touches && event.touches.length > 1);
}

export function installZoomLock(targetWindow: Window | undefined = typeof window !== 'undefined' ? window : undefined): () => void {
  if (!targetWindow || typeof targetWindow.addEventListener !== 'function') {
    return () => {};
  }

  const winWithFlag = targetWindow as Window & { __playonZoomLocked?: boolean };
  if (winWithFlag.__playonZoomLocked) {
    return () => {};
  }
  winWithFlag.__playonZoomLocked = true;

  const onWheel = (event: WheelEvent) => {
    if (shouldPreventZoomWheel(event)) {
      event.preventDefault();
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (shouldPreventZoomKeydown(event)) {
      event.preventDefault();
    }
  };

  const onGesture = (event: Event) => {
    event.preventDefault();
  };

  const onTouch = (event: TouchEvent) => {
    if (shouldPreventPinchTouch(event)) {
      event.preventDefault();
    }
  };

  targetWindow.addEventListener('wheel', onWheel, { passive: false, capture: true });
  targetWindow.addEventListener('keydown', onKeyDown, { capture: true });
  targetWindow.addEventListener('gesturestart', onGesture, { passive: false, capture: true });
  targetWindow.addEventListener('gesturechange', onGesture, { passive: false, capture: true });
  targetWindow.addEventListener('gestureend', onGesture, { passive: false, capture: true });
  targetWindow.addEventListener('touchstart', onTouch, { passive: false, capture: true });
  targetWindow.addEventListener('touchmove', onTouch, { passive: false, capture: true });

  return () => {
    winWithFlag.__playonZoomLocked = false;
    targetWindow.removeEventListener('wheel', onWheel, { capture: true });
    targetWindow.removeEventListener('keydown', onKeyDown, { capture: true });
    targetWindow.removeEventListener('gesturestart', onGesture, { capture: true });
    targetWindow.removeEventListener('gesturechange', onGesture, { capture: true });
    targetWindow.removeEventListener('gestureend', onGesture, { capture: true });
    targetWindow.removeEventListener('touchstart', onTouch, { capture: true });
    targetWindow.removeEventListener('touchmove', onTouch, { capture: true });
  };
}
