import type { WatchPartyState } from '../types/media';

type PlaybackSnapshot = Pick<WatchPartyState, 'positionSec' | 'status' | 'playbackRate'>;

export function shouldApplyWatchPartySeek(
  currentPositionSec: number,
  targetPositionSec: number,
  thresholdSec: number
): boolean {
  return Math.abs(currentPositionSec - targetPositionSec) > thresholdSec;
}

export function shouldRestartTranscodedPlaybackForPartySeek(options: {
  localTargetSec: number;
  hasMediaStarted: boolean;
  transcodeStartSec: number;
  joinedRoom: boolean;
}): boolean {
  return (
    options.localTargetSec < 0 ||
    options.joinedRoom ||
    (!options.hasMediaStarted && options.transcodeStartSec <= 0)
  );
}

export function getWatchPartyPositionAt(
  snapshot: PlaybackSnapshot,
  receivedAtMs: number,
  nowMs = Date.now()
): number {
  const elapsedSec = Math.max(0, (nowMs - receivedAtMs) / 1000);
  const rate = Number.isFinite(snapshot.playbackRate) && snapshot.playbackRate > 0
    ? snapshot.playbackRate
    : 1;
  return Math.max(
    0,
    snapshot.positionSec + (snapshot.status === 'playing' ? elapsedSec * rate : 0)
  );
}

export interface WatchPartyDriftCorrection {
  kind: 'none' | 'rate' | 'seek';
  targetRate: number;
  driftSec: number;
}

export function resolveWatchPartyDriftCorrection(options: {
  currentPositionSec: number;
  targetPositionSec: number;
  basePlaybackRate: number;
  softThresholdSec?: number;
  hardSeekThresholdSec: number;
  allowRateAdjust: boolean;
}): WatchPartyDriftCorrection {
  const baseRate =
    Number.isFinite(options.basePlaybackRate) && options.basePlaybackRate > 0
      ? options.basePlaybackRate
      : 1;
  const softThreshold =
    typeof options.softThresholdSec === 'number' && options.softThresholdSec > 0
      ? options.softThresholdSec
      : 0.5;
  const driftSec = options.targetPositionSec - options.currentPositionSec;
  const absDrift = Math.abs(driftSec);

  if (absDrift > options.hardSeekThresholdSec) {
    return { kind: 'seek', targetRate: baseRate, driftSec };
  }
  if (options.allowRateAdjust && absDrift > softThreshold) {
    const nudge = absDrift >= 1.2 ? 0.05 : 0.03;
    const factor = driftSec > 0 ? 1 + nudge : 1 - nudge;
    return {
      kind: 'rate',
      targetRate: Number((baseRate * factor).toFixed(3)),
      driftSec,
    };
  }
  return { kind: 'none', targetRate: baseRate, driftSec };
}

