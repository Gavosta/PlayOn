import type { WatchProgressEntry } from '../src/types/media.ts';

export function resolveWatchedState(
  previous: WatchProgressEntry | undefined,
  requested: unknown
): boolean | undefined {
  return typeof requested === 'boolean' ? requested : previous?.watched;
}

export function isStaleProgressUpdate(
  previous: WatchProgressEntry | undefined,
  clientUpdatedAt: number
): boolean {
  return (
    Number.isFinite(clientUpdatedAt) &&
    clientUpdatedAt > 0 &&
    Number.isFinite(previous?.clientUpdatedAt) &&
    clientUpdatedAt <= (previous?.clientUpdatedAt || 0)
  );
}

export function shouldBypassStaleProgressCheck(
  previous: WatchProgressEntry | undefined,
  options: {
    force?: boolean;
    deviceId?: string;
    nowMs?: number;
  }
): boolean {
  if (options.force) return true;
  if (
    previous?.deviceId &&
    options.deviceId &&
    previous.deviceId !== options.deviceId &&
    (options.nowMs ?? Date.now()) - (previous.updatedAt || 0) >= 1500
  ) {
    return true;
  }
  return false;
}
