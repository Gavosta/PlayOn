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
