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
  const normalizedCategory = (media?.category || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  const isSeries = Boolean(
    media?.seriesName ||
      (media?.seasonNumber && media.seasonNumber > 0) ||
      (media?.episodeNumber && media.episodeNumber > 0) ||
      normalizedCategory === 'series' ||
      normalizedCategory === 'serie'
  );
  const isFilm =
    !isSeries &&
    (!media?.mediaKind || media.mediaKind === 'video') &&
    normalizedCategory !== 'music' &&
    normalizedCategory !== 'musique' &&
    normalizedCategory !== 'podcast';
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

export const DLNA_IDLE_SESSION_TTL_MS = 5 * 60 * 1000;
export const DLNA_UNREACHABLE_SESSION_TTL_MS = 3 * 60 * 1000;
export const DLNA_PAUSED_STALE_TTL_MS = 2 * 60 * 60 * 1000;
export const DLNA_RESTART_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export function shouldOverwriteDlnaSessionPosition(
  liveStatus: 'playing' | 'paused' | 'idle' | 'transitioning',
  livePositionSec: number,
  currentPositionSec: number
): boolean {
  if (!Number.isFinite(livePositionSec) || livePositionSec < 0) return false;
  if (livePositionSec >= 2) return true;
  // Never let a TV reporting idle/0s clobber a known watched position.
  if (liveStatus === 'idle' && currentPositionSec >= 2) return false;
  if (liveStatus === 'playing' || liveStatus === 'paused') return true;
  return false;
}

export function shouldExpireDlnaSession(
  record: {
    status: 'playing' | 'paused' | 'idle' | 'transitioning';
    updatedAt: number;
    idleSince?: number;
    unreachableSince?: number;
  },
  nowMs = Date.now()
): 'idle_timeout' | 'unreachable_timeout' | 'paused_timeout' | 'stale_timeout' | null {
  if (record.unreachableSince && nowMs - record.unreachableSince >= DLNA_UNREACHABLE_SESSION_TTL_MS) {
    return 'unreachable_timeout';
  }
  if (record.status === 'idle') {
    const idleAnchor = record.idleSince || record.updatedAt || nowMs;
    if (nowMs - idleAnchor >= DLNA_IDLE_SESSION_TTL_MS) {
      return 'idle_timeout';
    }
  }
  if (record.status === 'paused' && nowMs - (record.updatedAt || 0) >= DLNA_PAUSED_STALE_TTL_MS) {
    return 'paused_timeout';
  }
  if (nowMs - (record.updatedAt || 0) >= DLNA_RESTART_MAX_AGE_MS) {
    return 'stale_timeout';
  }
  return null;
}

