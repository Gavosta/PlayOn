export interface FloatingMediaSwitchStateInput {
  wasMiniMode: boolean;
  wasExternalPipActive: boolean;
  isDomPictureInPictureActive: boolean;
  isAudioMedia: boolean;
}

export interface FloatingMediaSwitchResult {
  keepMiniMode: boolean;
  keepExternalPipActive: boolean;
  shouldExitExternalPip: boolean;
}

/**
 * Resolves whether floating window / Picture-in-Picture state should stay active
 * when switching from the current playing media to a newly selected item.
 */
export function resolveFloatingModeOnMediaSwitch(
  input: FloatingMediaSwitchStateInput
): FloatingMediaSwitchResult {
  const hasFloatingSession = Boolean(
    input.wasMiniMode || input.wasExternalPipActive || input.isDomPictureInPictureActive
  );
  if (!hasFloatingSession) {
    return {
      keepMiniMode: false,
      keepExternalPipActive: false,
      shouldExitExternalPip: false,
    };
  }

  if (input.isAudioMedia) {
    return {
      keepMiniMode: true,
      keepExternalPipActive: false,
      shouldExitExternalPip: Boolean(
        input.wasExternalPipActive || input.isDomPictureInPictureActive
      ),
    };
  }

  const hasExternalPip = Boolean(
    input.isDomPictureInPictureActive || input.wasExternalPipActive
  );
  return {
    keepMiniMode: true,
    keepExternalPipActive: hasExternalPip,
    shouldExitExternalPip: false,
  };
}

/**
 * Keeps the in-app floating mini-player open if a browser momentarily leaves OS PiP
 * while swapping the media source inside a short transition window.
 */
export function shouldPreserveMiniOnPipLeave(
  wasMiniMode: boolean,
  nowMs: number,
  preserveMiniUntilMs: number
): boolean {
  return Boolean(wasMiniMode && nowMs <= preserveMiniUntilMs);
}

export function needsDirectMediaSourceAssign(
  currentSrcAttr: string | null | undefined,
  nextStreamUrl: string
): boolean {
  if (!nextStreamUrl) return false;
  return (currentSrcAttr || '') !== nextStreamUrl;
}
