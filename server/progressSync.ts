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

const DLNA_EPISODE_CREDITS_THRESHOLD_SEC = 360;
const DLNA_FILM_CREDITS_THRESHOLD_SEC = 900;

export function sanitizeProgressProfileId(raw: unknown): string {
  if (typeof raw === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(raw.trim())) {
    return raw.trim();
  }
  return 'default';
}

export function isDlnaPlaybackAtCreditsServer(
  positionSec: number,
  durationSec: number,
  media?: {
    mediaKind?: string;
    category?: string;
    seriesName?: string;
    seasonNumber?: number;
    episodeNumber?: number;
  } | null
): boolean {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return false;
  if (!Number.isFinite(positionSec) || positionSec <= 0) return false;
  const ratio = positionSec / durationSec;
  const remaining = durationSec - positionSec;
  const isSeries = Boolean(
    media?.seriesName ||
      (media?.seasonNumber && media.seasonNumber > 0) ||
      (media?.episodeNumber && media.episodeNumber > 0) ||
      media?.category === 'series'
  );
  const isFilm = !isSeries && (!media?.mediaKind || media.mediaKind === 'video') && media?.category !== 'music';
  if (isFilm && durationSec >= DLNA_FILM_CREDITS_THRESHOLD_SEC * 2) {
    return (
      (remaining <= DLNA_FILM_CREDITS_THRESHOLD_SEC && ratio >= 0.5) ||
      remaining <= DLNA_EPISODE_CREDITS_THRESHOLD_SEC
    );
  }
  if (durationSec >= DLNA_EPISODE_CREDITS_THRESHOLD_SEC * 2) {
    return remaining <= DLNA_EPISODE_CREDITS_THRESHOLD_SEC;
  }
  if (durationSec >= 300) {
    return (remaining <= DLNA_EPISODE_CREDITS_THRESHOLD_SEC && ratio >= 0.3) || ratio >= 0.92;
  }
  return ratio >= 0.92 || remaining <= 15;
}

export function resolveDlnaPersistedPosition(options: {
  action: 'play' | 'pause' | 'stop' | 'seek' | 'status';
  livePositionSec?: number;
  liveStatus?: 'playing' | 'paused' | 'idle' | 'transitioning';
  clientPositionSec?: number;
  sessionPositionSec?: number;
  maxObservedPosSec?: number;
  durationSec?: number;
}): number {
  const valid = (value: unknown): number | null => {
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? num : null;
  };
  const live = valid(options.livePositionSec);
  const client = valid(options.clientPositionSec);
  const session = valid(options.sessionPositionSec);
  const maxObserved = valid(options.maxObservedPosSec);
  const duration = valid(options.durationSec);

  let chosen = 0;
  if (options.action === 'seek') {
    chosen = client ?? live ?? session ?? 0;
  } else if (options.action === 'stop') {
    // Some TVs report 0 / idle after playback stops; never wipe a real watched position back to 0.
    if (live !== null && live >= 2 && options.liveStatus !== 'idle') {
      chosen = live;
    } else {
      chosen = Math.max(
        live !== null && live >= 2 ? live : 0,
        session !== null ? session : 0,
        client !== null ? client : 0,
        maxObserved !== null ? maxObserved : 0
      );
    }
  } else {
    // For pause/status, prefer the live TV position when meaningful; avoid transient 0s wiping real progress.
    if (live !== null && live >= 2) {
      chosen = live;
    } else if (session !== null && session >= 2) {
      chosen = session;
    } else if (client !== null && client >= 2) {
      chosen = client;
    } else if (options.action === 'pause' && maxObserved !== null && maxObserved >= 2) {
      chosen = maxObserved;
    } else if (live !== null && live > 0) {
      chosen = live;
    } else if (session !== null && session > 0) {
      chosen = session;
    } else if (client !== null && client > 0) {
      chosen = client;
    }
  }

  if (duration !== null && duration > 0) {
    chosen = Math.min(chosen, duration);
  }
  return Math.max(0, Math.floor(chosen));
}

