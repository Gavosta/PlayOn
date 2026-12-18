import type {
  AudioTrackInfo,
  FavoriteEntry,
  MediaItem,
  UserPlayerPreferences,
  WatchProgressEntry,
  WatchlistEntry,
} from '../types/media';
import { getAndroidDeviceName } from './device';
import { isSeriesCatalogEntry } from './mediaOrganization';

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 Mo';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'Flux local';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatSeriesEpisodeLabel(item: {
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
}): string {
  const parts: string[] = [];
  if (item.seriesName) parts.push(item.seriesName);
  if (item.seasonNumber && item.episodeNumber) {
    parts.push(`Saison ${item.seasonNumber} · Épisode ${item.episodeNumber}`);
  } else if (item.seasonNumber) {
    parts.push(`Saison ${item.seasonNumber}`);
  } else if (item.episodeNumber) {
    parts.push(`Épisode ${item.episodeNumber}`);
  }
  return parts.join(' · ');
}

export function formatSeasonEpisodeOnly(item: {
  seasonNumber?: number;
  episodeNumber?: number;
}): string {
  if (item.seasonNumber && item.episodeNumber) {
    return `Saison ${item.seasonNumber} · Épisode ${item.episodeNumber}`;
  }
  if (item.seasonNumber) {
    return `Saison ${item.seasonNumber}`;
  }
  if (item.episodeNumber) {
    return `Épisode ${item.episodeNumber}`;
  }
  return '';
}

export function formatPlayerSubtitle(item: {
  title?: string;
  subtitle?: string;
  filename?: string;
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  category?: string;
  resolution?: string;
}): string {
  let episodeLabel = formatSeasonEpisodeOnly(item);
  if (!episodeLabel && (item.category === 'Séries' || Boolean(item.seriesName?.trim()))) {
    const fallbackMatch = /\bS(\d{1,3})[\s._-]*E(\d{1,4})\b/i.exec(
      `${item.subtitle || ''} ${item.filename || ''} ${item.title || ''}`
    );
    if (fallbackMatch) {
      episodeLabel = formatSeasonEpisodeOnly({
        seasonNumber: Number(fallbackMatch[1]),
        episodeNumber: Number(fallbackMatch[2]),
      });
    }
  }
  if (episodeLabel) {
    const trimmedSeries = item.seriesName?.trim() || '';
    const trimmedTitle = item.title?.trim() || '';
    if (
      trimmedSeries &&
      trimmedTitle &&
      !trimmedTitle.toLowerCase().includes(trimmedSeries.toLowerCase())
    ) {
      return `${trimmedSeries} · ${episodeLabel}`;
    }
    return episodeLabel;
  }
  return '';
}

export function formatHistoryTimestamp(timestamp: number): string {
  if (!timestamp) return '';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

export function formatDateTimeFr(value: string | number): string {
  const ts = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '—';
  }
}

export function formatWatchHours(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 h';
  const totalSec = Math.floor(seconds);
  if (totalSec < 60) return '< 1 min';
  const totalMin = Math.floor(totalSec / 60);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours === 0) return `${mins} min`;
  if (mins === 0) return `${hours} h`;
  return `${hours} h ${String(mins).padStart(2, '0')} min`;
}

const PROGRESS_KEY_V3_PREFIX = 'playon_watch_progress_v3_';
const WATCHLIST_KEY_PREFIX = 'playon_watchlist_v1_';
const FAVORITES_KEY_PREFIX = 'playon_favorites_v1_';
const PLAYER_PREFS_KEY_PREFIX = 'playon_player_prefs_v1_';
const PROGRESS_KEY_PREFIX = 'playon_watch_progress_v2_';
const LEGACY_PROGRESS_KEY_V2 = 'librestream_watch_progress_v2_';
const LEGACY_PROGRESS_KEY = 'librestream_watch_progress_v1';
const ACTIVE_ACCOUNT_KEY = 'playon_active_account_id';
const ACTIVE_PROFILE_KEY = 'playon_active_profile_id';
const LEGACY_ACTIVE_PROFILE_KEY = 'librestream_active_profile_id';

let activeAccountIdCache: string | null = null;

function normalizeAccountScope(accountId?: string | null): string {
  const cleaned = typeof accountId === 'string' ? accountId.trim() : '';
  return cleaned || 'household';
}

export function getActiveProgressAccountId(): string {
  if (activeAccountIdCache) return activeAccountIdCache;
  try {
    const stored = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
    if (stored && stored.trim()) {
      activeAccountIdCache = stored.trim();
      return activeAccountIdCache;
    }
  } catch {
    // Ignore
  }
  return 'household';
}

export function setActiveProgressAccountId(accountId?: string | null): string {
  const normalized = normalizeAccountScope(accountId);
  activeAccountIdCache = normalized;
  try {
    localStorage.setItem(ACTIVE_ACCOUNT_KEY, normalized);
  } catch {
    // Ignore
  }
  return normalized;
}

function getScopedProgressStorageKey(
  profileId: string,
  accountId = getActiveProgressAccountId()
): string {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  return `${PROGRESS_KEY_V3_PREFIX}${safeAccount}__${safeProfile}`;
}

function getScopedWatchlistStorageKey(
  profileId: string,
  accountId = getActiveProgressAccountId()
): string {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  return `${WATCHLIST_KEY_PREFIX}${safeAccount}__${safeProfile}`;
}

function getScopedFavoritesStorageKey(
  profileId: string,
  accountId = getActiveProgressAccountId()
): string {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  return `${FAVORITES_KEY_PREFIX}${safeAccount}__${safeProfile}`;
}

function getScopedPlayerPrefsStorageKey(
  profileId: string,
  accountId = getActiveProgressAccountId()
): string {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  return `${PLAYER_PREFS_KEY_PREFIX}${safeAccount}__${safeProfile}`;
}

export const EPISODE_CREDITS_THRESHOLD_SEC = 240;
export const FILM_CREDITS_THRESHOLD_SEC = 660;

export type CreditsMediaContext = Pick<
  MediaItem,
  'category' | 'mediaKind' | 'seasonNumber' | 'episodeNumber'
>;

export function isFilmCreditsTarget(
  media?: Partial<CreditsMediaContext> | null
): boolean {
  if (!media) return false;
  if (media.mediaKind === 'audio') return false;
  if (
    media.category === 'Séries' ||
    media.category === 'Musique' ||
    media.category === 'Podcast'
  ) {
    return false;
  }
  if (media.seasonNumber !== undefined || media.episodeNumber !== undefined) {
    return false;
  }
  return (
    media.category === 'Film' ||
    media.category === 'Animation' ||
    media.category === 'Documentaire'
  );
}

export function isPlaybackAtCredits(
  positionSec: number,
  durationSec: number,
  media?: Partial<CreditsMediaContext> | null
): boolean {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return false;
  if (!Number.isFinite(positionSec) || positionSec <= 0) return false;
  const ratio = positionSec / durationSec;
  const remaining = durationSec - positionSec;
  if (isFilmCreditsTarget(media) && durationSec >= 1320) {
    return (
      (remaining <= FILM_CREDITS_THRESHOLD_SEC && ratio >= 0.5) ||
      remaining <= EPISODE_CREDITS_THRESHOLD_SEC
    );
  }
  if (durationSec >= 480) {
    return remaining <= EPISODE_CREDITS_THRESHOLD_SEC;
  }
  if (durationSec >= 300) {
    return (remaining <= EPISODE_CREDITS_THRESHOLD_SEC && ratio >= 0.3) || ratio >= 0.92;
  }
  return ratio >= 0.92 || remaining <= 15;
}

export const DLNA_EPISODE_CREDITS_THRESHOLD_SEC = 360;
export const DLNA_FILM_CREDITS_THRESHOLD_SEC = 900;

export function isDlnaPlaybackAtCredits(
  positionSec: number,
  durationSec: number,
  media?: Partial<CreditsMediaContext> | null
): boolean {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return false;
  if (!Number.isFinite(positionSec) || positionSec <= 0) return false;
  const ratio = positionSec / durationSec;
  const remaining = durationSec - positionSec;
  if (isFilmCreditsTarget(media) && durationSec >= DLNA_FILM_CREDITS_THRESHOLD_SEC * 2) {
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

export function isWatchEntryCompleted(
  entry?: WatchProgressEntry | null,
  fallbackDurationSec = 0,
  media?: Partial<CreditsMediaContext> | null
): boolean {
  if (!entry) return false;
  if (entry.watched === true) return true;
  if (entry.watched === false) return false;
  const dur = fallbackDurationSec > 0 ? fallbackDurationSec : entry.durationSec || 0;
  return isPlaybackAtCredits(entry.positionSec || 0, dur, media || entry);
}

const seriesLookupKeyCache = new Map<string, string>();
const MAX_SERIES_KEY_CACHE = 2000;

export function normalizeSeriesLookupKey(seriesName?: string | null): string {
  const raw = String(seriesName || '');
  if (!raw) return '';
  const cached = seriesLookupKeyCache.get(raw);
  if (cached !== undefined) return cached;
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  if (seriesLookupKeyCache.size >= MAX_SERIES_KEY_CACHE) {
    const firstKey = seriesLookupKeyCache.keys().next().value;
    if (firstKey !== undefined) seriesLookupKeyCache.delete(firstKey);
  }
  seriesLookupKeyCache.set(raw, normalized);
  return normalized;
}

export function getSeriesEpisodesForItem(catalog: MediaItem[], item: MediaItem): MediaItem[] {
  const targetKey = normalizeSeriesLookupKey(item.seriesName);
  if (!targetKey) return [item];
  const matched = catalog.filter(
    (candidate) =>
      isSeriesCatalogEntry(candidate) &&
      normalizeSeriesLookupKey(candidate.seriesName) === targetKey
  );
  return matched.length > 0 ? matched : [item];
}

export function isSeriesItemWatched(
  catalog: MediaItem[],
  item: MediaItem,
  progressMap: Record<string, WatchProgressEntry>
): boolean {
  const episodes = getSeriesEpisodesForItem(catalog, item);
  return (
    episodes.length > 0 &&
    episodes.every((ep) => isWatchEntryCompleted(progressMap[ep.id], ep.durationSec))
  );
}

export interface SeriesWatchLookup {
  seriesWatchedByKey: Map<string, boolean>;
  seasonWatchedByKey: Map<string, boolean>;
}

export function buildSeriesWatchLookup(
  catalog: MediaItem[],
  progressMap: Record<string, WatchProgressEntry>
): SeriesWatchLookup {
  const seriesWatchedByKey = new Map<string, boolean>();
  const seasonWatchedByKey = new Map<string, boolean>();

  for (const item of catalog) {
    const completed = isWatchEntryCompleted(progressMap[item.id], item.durationSec);
    if (isSeriesCatalogEntry(item)) {
      const seriesKey = normalizeSeriesLookupKey(item.seriesName);
      if (seriesKey) {
        const prev = seriesWatchedByKey.get(seriesKey);
        seriesWatchedByKey.set(seriesKey, prev === undefined ? completed : prev && completed);
      }
      const seasonSeriesKey = normalizeSeriesLookupKey(item.seriesName || item.title);
      if (seasonSeriesKey) {
        const sNum = item.seasonNumber && item.seasonNumber > 0 ? Math.trunc(item.seasonNumber) : 1;
        const seasonBucketKey = `${seasonSeriesKey}::s${sNum}`;
        const prevSeason = seasonWatchedByKey.get(seasonBucketKey);
        seasonWatchedByKey.set(
          seasonBucketKey,
          prevSeason === undefined ? completed : prevSeason && completed
        );
      }
    }
  }

  return { seriesWatchedByKey, seasonWatchedByKey };
}

export function isSeriesItemWatchedFromLookup(
  lookup: SeriesWatchLookup,
  item: MediaItem,
  progressMap: Record<string, WatchProgressEntry>
): boolean {
  const targetKey = normalizeSeriesLookupKey(item.seriesName);
  if (!targetKey) {
    return isWatchEntryCompleted(progressMap[item.id], item.durationSec);
  }
  const matched = lookup.seriesWatchedByKey.get(targetKey);
  return matched !== undefined
    ? matched
    : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
}

export function isSeriesSeasonWatchedFromLookup(
  lookup: SeriesWatchLookup,
  item: MediaItem,
  seasonNumber: number,
  progressMap: Record<string, WatchProgressEntry>
): boolean {
  const sKey = normalizeSeriesLookupKey(item.seriesName || item.title);
  if (!sKey) {
    return isWatchEntryCompleted(progressMap[item.id], item.durationSec);
  }
  const matched = lookup.seasonWatchedByKey.get(`${sKey}::s${seasonNumber}`);
  return matched !== undefined
    ? matched
    : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
}

export interface WatchCollectionLookup {
  standaloneMediaIds: Set<string>;
  seriesKeys: Set<string>;
}

export function buildWatchCollectionLookup(entries: WatchlistEntry[]): WatchCollectionLookup {
  const standaloneMediaIds = new Set<string>();
  const seriesKeys = new Set<string>();
  if (!Array.isArray(entries) || entries.length === 0) {
    return { standaloneMediaIds, seriesKeys };
  }
  for (const entry of entries) {
    const entryKey = normalizeSeriesLookupKey(entry.seriesName);
    if (entryKey) {
      seriesKeys.add(entryKey);
    } else if (entry.mediaId) {
      standaloneMediaIds.add(entry.mediaId);
    }
  }
  return { standaloneMediaIds, seriesKeys };
}

export function isMediaInCollectionLookup(
  lookup: WatchCollectionLookup,
  item: MediaItem,
  isSeriesGroup = false
): boolean {
  if (lookup.seriesKeys.size === 0 && lookup.standaloneMediaIds.size === 0) return false;
  if (isSeriesGroup || item.category === 'Séries') {
    const seriesKey = normalizeSeriesLookupKey(item.seriesName);
    if (seriesKey && lookup.seriesKeys.has(seriesKey)) return true;
  }
  return lookup.standaloneMediaIds.has(item.id);
}

export function isMediaInWatchlist(
  watchlist: WatchlistEntry[],
  item: MediaItem,
  isSeriesGroup = false
): boolean {
  if (!Array.isArray(watchlist) || watchlist.length === 0) return false;
  const seriesKey = normalizeSeriesLookupKey(item.seriesName);
  if ((isSeriesGroup || item.category === 'Séries') && seriesKey) {
    return watchlist.some((entry) => {
      const entryKey = normalizeSeriesLookupKey(entry.seriesName);
      if (entryKey && entryKey === seriesKey) return true;
      return !entryKey && entry.mediaId === item.id;
    });
  }
  return watchlist.some((entry) => {
    const entryKey = normalizeSeriesLookupKey(entry.seriesName);
    return !entryKey && entry.mediaId === item.id;
  });
}

export function isMediaInFavorites(
  favorites: FavoriteEntry[],
  item: MediaItem,
  isSeriesGroup = false
): boolean {
  return isMediaInWatchlist(favorites, item, isSeriesGroup);
}

export function removeWatchedFromWatchlist(
  watchlist: WatchlistEntry[],
  mediaId: string,
  mediaItem: MediaItem | undefined,
  progressMap: Record<string, WatchProgressEntry>,
  catalog: MediaItem[]
): WatchlistEntry[] {
  if (!Array.isArray(watchlist) || watchlist.length === 0) return watchlist;
  const targetSeriesKey = normalizeSeriesLookupKey(mediaItem?.seriesName);
  const seriesFullyWatched = (() => {
    if (!targetSeriesKey) return false;
    const episodes = catalog.filter(
      (c) =>
        isSeriesCatalogEntry(c) &&
        normalizeSeriesLookupKey(c.seriesName) === targetSeriesKey
    );
    if (episodes.length === 0) return false;
    return episodes.every((ep) => isWatchEntryCompleted(progressMap[ep.id], ep.durationSec));
  })();

  return watchlist.filter((entry) => {
    const entrySeriesKey = normalizeSeriesLookupKey(entry.seriesName);
    if (entry.mediaId === mediaId && !entrySeriesKey) return false;
    if (entrySeriesKey && targetSeriesKey && entrySeriesKey === targetSeriesKey) {
      if (seriesFullyWatched) return false;
    }
    if (entry.mediaId === mediaId && (!entrySeriesKey || seriesFullyWatched)) return false;
    return true;
  });
}

export function getActiveProfileId(accountId = getActiveProgressAccountId()): string {
  const safeAccount = normalizeAccountScope(accountId);
  try {
    const scoped = localStorage.getItem(`${ACTIVE_PROFILE_KEY}_${safeAccount}`);
    if (scoped && scoped.trim()) return scoped.trim();
    if (safeAccount === 'household') {
      return (
        localStorage.getItem(ACTIVE_PROFILE_KEY) ||
        localStorage.getItem(LEGACY_ACTIVE_PROFILE_KEY) ||
        'default'
      );
    }
    return 'default';
  } catch {
    return 'default';
  }
}

export function setActiveProfileId(
  profileId: string,
  accountId = getActiveProgressAccountId()
): void {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    localStorage.setItem(`${ACTIVE_PROFILE_KEY}_${safeAccount}`, safeProfile);
    if (safeAccount === 'household') {
      localStorage.setItem(ACTIVE_PROFILE_KEY, safeProfile);
    }
  } catch {
    // Ignore
  }
}

const progressMapMemoryCache = new Map<string, Record<string, WatchProgressEntry>>();
let progressStorageListenerAttached = false;
let cachedProgressStorageRef: unknown = null;

function ensureProgressStorageListener(): void {
  const currentStorage = typeof localStorage !== 'undefined' ? localStorage : null;
  if (currentStorage !== cachedProgressStorageRef) {
    progressMapMemoryCache.clear();
    cachedProgressStorageRef = currentStorage;
  }
  if (progressStorageListenerAttached || typeof window === 'undefined') return;
  progressStorageListenerAttached = true;
  window.addEventListener('storage', (event) => {
    if (!event.key) {
      progressMapMemoryCache.clear();
      return;
    }
    if (event.key.startsWith(PROGRESS_KEY_V3_PREFIX)) {
      progressMapMemoryCache.delete(event.key);
    }
  });
}

export function getProgressMap(
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): Record<string, WatchProgressEntry> {
  ensureProgressStorageListener();
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  const cacheKey = getScopedProgressStorageKey(safeProfile, safeAccount);
  const cached = progressMapMemoryCache.get(cacheKey);
  if (cached) {
    return { ...cached };
  }
  try {
    const scopedRaw = localStorage.getItem(cacheKey);
    if (scopedRaw) {
      const parsed = JSON.parse(scopedRaw) as Record<string, WatchProgressEntry>;
      progressMapMemoryCache.set(cacheKey, parsed);
      return { ...parsed };
    }
    if (safeAccount === 'household') {
      const raw =
        localStorage.getItem(`${PROGRESS_KEY_PREFIX}${safeProfile}`) ||
        localStorage.getItem(`${LEGACY_PROGRESS_KEY_V2}${safeProfile}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, WatchProgressEntry>;
        progressMapMemoryCache.set(cacheKey, parsed);
        return { ...parsed };
      }
      if (safeProfile === 'default') {
        const legacy = localStorage.getItem(LEGACY_PROGRESS_KEY);
        if (legacy) {
          const legacyMap = JSON.parse(legacy) as Record<string, number>;
          const converted: Record<string, WatchProgressEntry> = {};
          for (const [mediaId, pos] of Object.entries(legacyMap)) {
            if (typeof pos === 'number' && pos > 0) {
              converted[mediaId] = {
                mediaId,
                positionSec: pos,
                durationSec: 0,
                updatedAt: Date.now(),
              };
            }
          }
          progressMapMemoryCache.set(cacheKey, converted);
          return { ...converted };
        }
      }
    }
    progressMapMemoryCache.set(cacheKey, {});
    return {};
  } catch {
    return {};
  }
}

export function getUnsyncedLocalProgressEntries(
  serverMap: Record<string, WatchProgressEntry>,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId(),
  validMediaIds?: Set<string>
): WatchProgressEntry[] {
  const localMap = getProgressMap(profileId, accountId);
  const out: WatchProgressEntry[] = [];
  for (const [mediaId, entry] of Object.entries(localMap)) {
    if (!entry || (entry.positionSec < 1 && typeof entry.watched !== 'boolean')) continue;
    if (validMediaIds && !validMediaIds.has(mediaId)) continue;
    const serverEntry = serverMap?.[mediaId];
    if (!serverEntry) {
      out.push(entry);
      continue;
    }
    const localClientTs = entry.clientUpdatedAt || 0;
    const serverClientTs = serverEntry.clientUpdatedAt || 0;
    if (localClientTs > 0 && serverClientTs > 0) {
      if (
        localClientTs > serverClientTs &&
        (entry.positionSec !== serverEntry.positionSec || entry.watched !== serverEntry.watched)
      ) {
        out.push(entry);
      }
      continue;
    }
    const localUpdated = entry.updatedAt || 0;
    const serverUpdated = serverEntry.updatedAt || 0;
    if (
      localUpdated > serverUpdated + 1000 ||
      (localUpdated > serverUpdated &&
        (Math.abs((entry.positionSec || 0) - (serverEntry.positionSec || 0)) >= 2 ||
          entry.watched !== serverEntry.watched))
    ) {
      out.push(entry);
    }
  }
  return out;
}

const PLAYON_TAB_SYNC_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export function getClientTabSyncId(): string {
  return PLAYON_TAB_SYNC_ID;
}

export interface MergeServerProgressOptions {
  authoritative?: boolean;
  clearedMediaIds?: string[];
  clearAll?: boolean;
  skipMediaIds?: Set<string>;
}

export function mergeServerProgressMap(
  serverMap: Record<string, WatchProgressEntry>,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId(),
  validMediaIds?: Set<string>,
  options?: MergeServerProgressOptions
): Record<string, WatchProgressEntry> {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  const localMap = getProgressMap(safeProfile, safeAccount);
  const clearedSet =
    options?.clearedMediaIds && options.clearedMediaIds.length > 0
      ? new Set(options.clearedMediaIds)
      : null;
  const merged: Record<string, WatchProgressEntry> = {};
  for (const [mediaId, entry] of Object.entries(localMap)) {
    if (validMediaIds && !validMediaIds.has(mediaId)) continue;
    const isActivelyPlaying = Boolean(options?.skipMediaIds?.has(mediaId));
    if (!isActivelyPlaying) {
      if (options?.clearAll && !serverMap?.[mediaId]) continue;
      if (clearedSet?.has(mediaId) && !serverMap?.[mediaId]) continue;
    }
    merged[mediaId] = entry;
  }
  for (const [mediaId, entry] of Object.entries(serverMap || {})) {
    if (validMediaIds && !validMediaIds.has(mediaId)) continue;
    const existing = merged[mediaId];
    if (!existing) {
      merged[mediaId] = entry;
      continue;
    }
    if (options?.skipMediaIds?.has(mediaId)) {
      continue;
    }
    if (options?.authoritative) {
      if (
        (entry.clientUpdatedAt || 0) !== (existing.clientUpdatedAt || 0) ||
        (entry.updatedAt || 0) >= (existing.updatedAt || 0) ||
        entry.watched !== existing.watched ||
        entry.positionSec !== existing.positionSec
      ) {
        merged[mediaId] = entry;
      }
      continue;
    }
    const localClientTs = existing.clientUpdatedAt || 0;
    const serverClientTs = entry.clientUpdatedAt || 0;
    if (
      localClientTs > 0 &&
      serverClientTs > 0 &&
      serverClientTs < localClientTs &&
      Math.abs((entry.updatedAt || 0) - (existing.updatedAt || 0)) < 5000
    ) {
      continue;
    }
    if ((entry.updatedAt || 0) >= (existing.updatedAt || 0)) {
      merged[mediaId] = entry;
    }
  }
  const cacheKey = getScopedProgressStorageKey(safeProfile, safeAccount);
  progressMapMemoryCache.set(cacheKey, { ...merged });
  try {
    localStorage.setItem(cacheKey, JSON.stringify(merged));
  } catch {
    // Ignore
  }
  return merged;
}

export function pruneProgressMapToValidMedia(
  currentMap: Record<string, WatchProgressEntry>,
  validMediaIds: Set<string>,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): { nextMap: Record<string, WatchProgressEntry>; changed: boolean } {
  let changed = false;
  const nextMap: Record<string, WatchProgressEntry> = {};
  for (const [mediaId, entry] of Object.entries(currentMap)) {
    if (validMediaIds.has(mediaId)) {
      nextMap[mediaId] = entry;
    } else {
      changed = true;
    }
  }
  if (changed) {
    const safeAccount = normalizeAccountScope(accountId);
    const safeProfile = (profileId || 'default').trim() || 'default';
    const cacheKey = getScopedProgressStorageKey(safeProfile, safeAccount);
    progressMapMemoryCache.set(cacheKey, { ...nextMap });
    try {
      localStorage.setItem(cacheKey, JSON.stringify(nextMap));
    } catch {
      // Ignore
    }
  }
  return { nextMap, changed };
}

export function getSavedProgress(
  mediaId: string,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): number {
  const map = getProgressMap(profileId, accountId);
  const entry = map[mediaId];
  if (isWatchEntryCompleted(entry, entry?.durationSec)) return 0;
  return entry?.positionSec || 0;
}

export function saveWatchProgress(
  mediaId: string,
  seconds: number,
  disabled: boolean,
  durationSec = 0,
  profileId = getActiveProfileId(),
  mediaSnapshot?: Partial<MediaItem>,
  accountId = getActiveProgressAccountId(),
  watchedOverride?: boolean,
  updatedAtOverride?: number
): WatchProgressEntry | null {
  if (disabled && watchedOverride === undefined) return null;
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  const safePos = Math.max(0, Math.floor(seconds));
  const safeDur = Math.max(0, Math.floor(durationSec || 0));
  const resolvedUpdatedAt =
    typeof updatedAtOverride === 'number' && Number.isFinite(updatedAtOverride) && updatedAtOverride > 0
      ? Math.floor(updatedAtOverride)
      : Date.now();
  let reachedCredits = isPlaybackAtCredits(safePos, safeDur, mediaSnapshot);

  try {
    const map = getProgressMap(safeProfile, safeAccount);
    const prev = map[mediaId];
    reachedCredits = isPlaybackAtCredits(safePos, safeDur, mediaSnapshot || prev);
    const resolvedWatched =
      typeof watchedOverride === 'boolean'
        ? watchedOverride
        : reachedCredits
          ? true
          : prev?.watched === true && safePos < prev.positionSec - 15
            ? false
          : prev?.watched;
    const entry: WatchProgressEntry = {
      ...prev,
      mediaId,
      positionSec: safePos,
      durationSec: safeDur || prev?.durationSec || 0,
      updatedAt: resolvedUpdatedAt,
      clientUpdatedAt: resolvedUpdatedAt,
      ...(typeof resolvedWatched === 'boolean' ? { watched: resolvedWatched } : {}),
      ...(mediaSnapshot
        ? {
            title: mediaSnapshot.title,
            posterUrl: mediaSnapshot.posterUrl,
            category: mediaSnapshot.category,
            mediaKind: mediaSnapshot.mediaKind,
            seriesName: mediaSnapshot.seriesName,
            seasonNumber: mediaSnapshot.seasonNumber,
            episodeNumber: mediaSnapshot.episodeNumber,
            artistName: mediaSnapshot.artistName,
          }
        : {}),
    };
    const cacheKey = getScopedProgressStorageKey(safeProfile, safeAccount);
    map[mediaId] = entry;
    progressMapMemoryCache.set(cacheKey, { ...map });
    localStorage.setItem(cacheKey, JSON.stringify(map));
    return map[mediaId];
  } catch {
    // Ignore storage quota errors
  }
  return {
    mediaId,
    positionSec: safePos,
    durationSec: safeDur,
    updatedAt: resolvedUpdatedAt,
    clientUpdatedAt: resolvedUpdatedAt,
    ...(typeof watchedOverride === 'boolean'
      ? { watched: watchedOverride }
      : reachedCredits
        ? { watched: true }
        : {}),
  };
}

export function removeWatchProgress(
  mediaId: string,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): void {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  const cacheKey = getScopedProgressStorageKey(safeProfile, safeAccount);
  try {
    const map = getProgressMap(safeProfile, safeAccount);
    delete map[mediaId];
    progressMapMemoryCache.set(cacheKey, { ...map });
    localStorage.setItem(cacheKey, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export function clearAllWatchProgress(
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): void {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  const cacheKey = getScopedProgressStorageKey(safeProfile, safeAccount);
  progressMapMemoryCache.delete(cacheKey);
  try {
    localStorage.removeItem(cacheKey);
    if (safeAccount === 'household') {
      localStorage.removeItem(`${PROGRESS_KEY_PREFIX}${safeProfile}`);
      if (safeProfile === 'default') {
        localStorage.removeItem(LEGACY_PROGRESS_KEY);
      }
    }
  } catch {
    // Ignore
  }
}

export function getWatchlist(
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): WatchlistEntry[] {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    const raw = localStorage.getItem(getScopedWatchlistStorageKey(safeProfile, safeAccount));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as WatchlistEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveWatchlist(
  items: WatchlistEntry[],
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): void {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    localStorage.setItem(getScopedWatchlistStorageKey(safeProfile, safeAccount), JSON.stringify(items));
  } catch {
    // Ignore
  }
}

export function getFavorites(
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): FavoriteEntry[] {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    const raw = localStorage.getItem(getScopedFavoritesStorageKey(safeProfile, safeAccount));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as FavoriteEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFavorites(
  items: FavoriteEntry[],
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): void {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    localStorage.setItem(getScopedFavoritesStorageKey(safeProfile, safeAccount), JSON.stringify(items));
  } catch {
    // Ignore
  }
}

const CLIENT_DEVICE_ID_KEY = 'playon_client_device_id';
const LEGACY_CLIENT_DEVICE_ID_KEY = 'librestream_client_device_id';

export function getClientDeviceId(): string {
  try {
    const existing =
      localStorage.getItem(CLIENT_DEVICE_ID_KEY) ||
      localStorage.getItem(LEGACY_CLIENT_DEVICE_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) {
      return existing;
    }
    const generated = `dev-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    localStorage.setItem(CLIENT_DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return 'dev-web-client';
  }
}

export function getClientDeviceMeta(): {
  deviceId: string;
  deviceName: string;
  deviceType: 'windows' | 'android' | 'firestick' | 'xbox' | 'tv' | 'ios' | 'macos' | 'linux' | 'web';
} {
  const deviceId = getClientDeviceId();
  if (typeof navigator === 'undefined') {
    return { deviceId, deviceName: 'Client PlayOn', deviceType: 'web' };
  }
  const ua = navigator.userAgent || '';
  const userAgentData = (
    navigator as Navigator & { userAgentData?: { platform?: string } }
  ).userAgentData;
  const search = typeof window !== 'undefined' ? window.location.search : '';
  if (/PlayOnXbox/i.test(ua)) {
    return { deviceId, deviceName: 'PlayOn Xbox Series S / X', deviceType: 'xbox' };
  }
  if (/\bXbox\b/i.test(ua)) {
    return { deviceId, deviceName: 'Xbox Series S / X · Edge', deviceType: 'xbox' };
  }
  if (/PlayOnFireTV/i.test(ua)) {
    return { deviceId, deviceName: 'PlayOn Fire TV / Android TV', deviceType: 'firestick' };
  }
  if (/PlayOnAndroid/i.test(ua)) {
    return { deviceId, deviceName: 'PlayOn Android Mobile', deviceType: 'android' };
  }
  if (search.includes('mode=tv')) {
    return { deviceId, deviceName: 'TV / Récepteur Cast', deviceType: 'tv' };
  }
  if (/AFT[A-Z0-9]+|FireTV|Silk/i.test(ua)) {
    return { deviceId, deviceName: 'Amazon Fire TV Stick', deviceType: 'firestick' };
  }
  if (/Android/i.test(ua) || /^Android$/i.test(userAgentData?.platform || '')) {
    return { deviceId, deviceName: getAndroidDeviceName(ua), deviceType: 'android' };
  }
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return { deviceId, deviceName: 'iPhone / iPad Safari', deviceType: 'ios' };
  }
  if (/Windows/i.test(ua)) {
    let hasPlayerSession = false;
    try {
      hasPlayerSession = Boolean(
        typeof window !== 'undefined' && window.sessionStorage.getItem('playon_player_client_version')
      );
    } catch {
      hasPlayerSession = false;
    }
    if (hasPlayerSession) {
      return { deviceId, deviceName: 'PlayOn Player Windows', deviceType: 'windows' };
    }
    const browser = /Edg\//.test(ua)
      ? 'Edge'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : 'App Windows';
    return { deviceId, deviceName: `Windows · ${browser}`, deviceType: 'windows' };
  }
  if (/Macintosh|Mac OS X/i.test(ua)) {
    return { deviceId, deviceName: 'macOS · Navigateur', deviceType: 'macos' };
  }
  if (/Linux/i.test(ua)) {
    return { deviceId, deviceName: 'Linux · Navigateur', deviceType: 'linux' };
  }
  return { deviceId, deviceName: 'Navigateur Web', deviceType: 'web' };
}

export function normalizeExternalImageUrl(url?: string | null): string {
  let raw = (url || '').trim();
  if (!raw) return '';
  if (raw.startsWith('/https://') || raw.startsWith('/http://')) {
    raw = raw.slice(1);
  }
  if (raw.startsWith('//')) {
    raw = `https:${raw}`;
  } else if (/^https:\/(?!\/)/i.test(raw)) {
    raw = raw.replace(/^https:\//i, 'https://');
  } else if (/^http:\/(?!\/)/i.test(raw)) {
    raw = raw.replace(/^http:\//i, 'http://');
  } else if (
    !/^https?:\/\//i.test(raw) &&
    !/^(data:|blob:|\/)/i.test(raw) &&
    /^[a-z0-9.-]+\.[a-z]{2,}(?:\/|\?|#|$)/i.test(raw)
  ) {
    raw = `https://${raw}`;
  }
  return raw;
}

export function isSafeLocalCoverFallback(url?: string | null): boolean {
  const raw = (url || '').trim();
  if (!raw) return false;
  if (raw.startsWith('data:image/') || raw.startsWith('blob:')) return true;
  if (raw.startsWith('/api/covers/') && !raw.startsWith('/api/covers/ext')) return true;
  if (raw.startsWith('/api/avatars/')) return true;
  if (raw.startsWith('/src/assets/') || raw.startsWith('/pwa-') || raw.startsWith('/playon-')) {
    return true;
  }
  return false;
}

function optimizeExternalCoverVariant(externalUrl: string, variant: 'thumb' | 'hero'): string {
  let optimized = externalUrl;
  if (/^https?:\/\/image\.tmdb\.org\/t\/p\/original\//i.test(optimized)) {
    optimized = optimized.replace(
      '/t/p/original/',
      variant === 'hero' ? '/t/p/w780/' : '/t/p/w342/'
    );
  } else if (/^https?:\/\/is\d+-ssl\.mzstatic\.com\/.+\/600x900bb\./i.test(optimized) && variant === 'thumb') {
    optimized = optimized.replace('/600x900bb.', '/300x450bb.');
  }
  return optimized;
}

export function getFastCoverUrl(
  url?: string | null,
  variant: 'thumb' | 'hero' = 'thumb'
): string {
  const raw = (url || '').trim();
  if (!raw) return '';
  if (raw.startsWith('data:') || raw.startsWith('blob:')) return raw;
  const targetWidth = variant === 'hero' ? 960 : 360;
  if (raw.startsWith('/api/covers/ext?')) {
    try {
      const parsed = new URL(raw, 'http://localhost');
      const innerRaw = parsed.searchParams.get('url');
      if (innerRaw) {
        const normalizedInner = optimizeExternalCoverVariant(
          normalizeExternalImageUrl(innerRaw),
          variant
        );
        parsed.searchParams.set('url', normalizedInner);
      }
      parsed.searchParams.set('w', String(targetWidth));
      return `${parsed.pathname}${parsed.search}`;
    } catch {
      return raw;
    }
  }
  if (raw.startsWith('/api/covers/') || raw.startsWith('/api/avatars/')) {
    const base = raw.split('?')[0];
    return `${base}?w=${targetWidth}`;
  }
  const normalized = normalizeExternalImageUrl(raw);
  const optimized = optimizeExternalCoverVariant(normalized, variant);
  if (/^https?:\/\//i.test(optimized)) {
    return `/api/covers/ext?url=${encodeURIComponent(optimized)}&w=${targetWidth}`;
  }
  return optimized;
}

function capTrackRecord(record?: Record<string, number>): Record<string, number> | undefined {
  if (!record || typeof record !== 'object') return undefined;
  const entries = Object.entries(record).filter(
    ([k, v]) => Boolean(k) && typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 64
  );
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries.slice(-120));
}

export function getPlayerPreferences(
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): UserPlayerPreferences | null {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    const raw = localStorage.getItem(getScopedPlayerPrefsStorageKey(safeProfile, safeAccount));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserPlayerPreferences;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savePlayerPreferences(
  patch: Partial<UserPlayerPreferences>,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): UserPlayerPreferences {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  const existing = getPlayerPreferences(safeProfile, safeAccount);
  const next: UserPlayerPreferences = {
    ...(existing || {}),
    ...patch,
    audioTrackByMediaId: capTrackRecord({
      ...(existing?.audioTrackByMediaId || {}),
      ...(patch.audioTrackByMediaId || {}),
    }),
    audioTrackBySeries: capTrackRecord({
      ...(existing?.audioTrackBySeries || {}),
      ...(patch.audioTrackBySeries || {}),
    }),
    updatedAt: typeof patch.updatedAt === 'number' && patch.updatedAt > 0 ? patch.updatedAt : Date.now(),
  };
  try {
    localStorage.setItem(getScopedPlayerPrefsStorageKey(safeProfile, safeAccount), JSON.stringify(next));
  } catch {
    // Ignore storage error
  }
  return next;
}

export function resetPlayerPreferencesLocal(
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): void {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    localStorage.removeItem(getScopedPlayerPrefsStorageKey(safeProfile, safeAccount));
  } catch {
    // Ignore
  }
}

export function mergeServerPlayerPreferences(
  serverPrefs: UserPlayerPreferences | null | undefined,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): { merged: UserPlayerPreferences | null; localIsNewer: boolean } {
  const localPrefs = getPlayerPreferences(profileId, accountId);
  if (!serverPrefs && !localPrefs) {
    return { merged: null, localIsNewer: false };
  }
  if (!serverPrefs && localPrefs) {
    return { merged: localPrefs, localIsNewer: true };
  }
  if (serverPrefs && !localPrefs) {
    savePlayerPreferences(serverPrefs, profileId, accountId);
    return { merged: serverPrefs, localIsNewer: false };
  }
  const srv = serverPrefs!;
  const loc = localPrefs!;
  if ((loc.updatedAt || 0) > (srv.updatedAt || 0) + 1000) {
    return { merged: loc, localIsNewer: true };
  }
  const merged: UserPlayerPreferences = {
    ...loc,
    ...srv,
    audioTrackByMediaId: capTrackRecord({
      ...(loc.audioTrackByMediaId || {}),
      ...(srv.audioTrackByMediaId || {}),
    }),
    audioTrackBySeries: capTrackRecord({
      ...(loc.audioTrackBySeries || {}),
      ...(srv.audioTrackBySeries || {}),
    }),
    updatedAt: Math.max(srv.updatedAt || 0, loc.updatedAt || 0),
  };
  savePlayerPreferences(merged, profileId, accountId);
  return { merged, localIsNewer: false };
}

const AUDIO_LANG_DISPLAY_NAMES: Record<string, string> = {
  fr: 'Français',
  en: 'Anglais',
  es: 'Espagnol',
  de: 'Allemand',
  it: 'Italien',
  ja: 'Japonais',
  pt: 'Portugais',
  ko: 'Coréen',
  ru: 'Russe',
  ar: 'Arabe',
  zh: 'Chinois',
  hi: 'Hindi',
  nl: 'Néerlandais',
  pl: 'Polonais',
  tr: 'Turc',
  sv: 'Suédois',
  no: 'Norvégien',
  da: 'Danois',
  fi: 'Finnois',
  el: 'Grec',
  he: 'Hébreu',
  th: 'Thaï',
  vi: 'Vietnamien',
};

function matchAllExplicitAudioLangCodes(rawText: string): Set<string> {
  const raw = rawText.toLowerCase().replace(/_/g, '-');
  const codes = new Set<string>();
  if (!raw.trim()) return codes;
  if (/\b(fre|fra|fr|french|français|francais|vf|vff|vfq|truefrench|vfi)\b/.test(raw)) codes.add('fr');
  if (/\b(eng|en|english|anglais)\b/.test(raw)) codes.add('en');
  if (/\b(spa|es|spanish|espagnol|castellano)\b/.test(raw)) codes.add('es');
  if (/\b(ger|deu|de|german|allemand)\b/.test(raw)) codes.add('de');
  if (/\b(ita|it|italian|italien)\b/.test(raw)) codes.add('it');
  if (/\b(jpn|ja|japanese|japonais)\b/.test(raw)) codes.add('ja');
  if (/\b(por|pt|portuguese|portugais)\b/.test(raw)) codes.add('pt');
  if (/\b(kor|ko|korean|coréen|coreen)\b/.test(raw)) codes.add('ko');
  if (/\b(rus|ru|russian|russe)\b/.test(raw)) codes.add('ru');
  if (/\b(ara|ar|arabic|arabe)\b/.test(raw)) codes.add('ar');
  if (/\b(chi|zho|zh|chinese|chinois|mandarin|cantonese)\b/.test(raw)) codes.add('zh');
  if (/\b(hin|hi|hindi)\b/.test(raw)) codes.add('hi');
  if (/\b(dut|nld|nl|dutch|néerlandais|neerlandais)\b/.test(raw)) codes.add('nl');
  if (/\b(pol|pl|polish|polonais)\b/.test(raw)) codes.add('pl');
  if (/\b(tur|tr|turkish|turc)\b/.test(raw)) codes.add('tr');
  if (/\b(swe|sv|swedish|suédois|suedois)\b/.test(raw)) codes.add('sv');
  if (/\b(nor|nb|nn|no|norwegian|norvégien|norvegien)\b/.test(raw)) codes.add('no');
  if (/\b(dan|da|danish|danois)\b/.test(raw)) codes.add('da');
  if (/\b(fin|fi|finnish|finnois)\b/.test(raw)) codes.add('fi');
  if (/\b(gre|ell|el|greek|grec)\b/.test(raw)) codes.add('el');
  if (/\b(heb|he|hebrew|hébreu|hebreu)\b/.test(raw)) codes.add('he');
  if (/\b(tha|th|thai|thaï)\b/.test(raw)) codes.add('th');
  if (/\b(vie|vi|vietnamese|vietnamien)\b/.test(raw)) codes.add('vi');
  return codes;
}

function matchExplicitAudioLangCode(rawText: string): string | undefined {
  const codes = matchAllExplicitAudioLangCodes(rawText);
  return codes.values().next().value;
}

function matchUnambiguousAudioTitleLangCode(label?: string): string | undefined {
  if (!label) return undefined;
  const cleaned = label.trim().toLowerCase();
  if (!cleaned) return undefined;
  if (/\b(sub|subs|subtitle|subtitles|sous-titre|sous-titres|forced|forcé|sdh|commentary|commentaire)\b/.test(cleaned)) {
    return undefined;
  }
  const codes = matchAllExplicitAudioLangCodes(cleaned);
  return codes.size === 1 ? codes.values().next().value : undefined;
}

export function normalizeAudioLangCode(lang?: string, label?: string): string | undefined {
  const fromLang = lang ? matchExplicitAudioLangCode(lang) : undefined;
  const unambiguousFromLabel = matchUnambiguousAudioTitleLangCode(label);

  // Release MKVs frequently leave a stale container `language` tag (e.g. `eng`)
  // while the human-written stream title explicitly specifies the actual language (e.g. `VFF` / `Français`).
  if (unambiguousFromLabel && fromLang && unambiguousFromLabel !== fromLang) {
    return unambiguousFromLabel;
  }
  if (fromLang) return fromLang;

  const cleanedLang = (lang || '').trim().toLowerCase();
  if (
    cleanedLang &&
    cleanedLang !== 'und' &&
    cleanedLang !== 'unk' &&
    cleanedLang !== 'unknown' &&
    cleanedLang !== 'mul' &&
    cleanedLang !== 'mis' &&
    cleanedLang !== 'zxx'
  ) {
    if (unambiguousFromLabel) return unambiguousFromLabel;
    return cleanedLang.slice(0, 8);
  }

  if (label) {
    const fromLabel = matchExplicitAudioLangCode(label);
    if (fromLabel) return fromLabel;
  }
  return undefined;
}

export function getAudioLanguageDisplayName(
  lang?: string,
  label?: string
): string | undefined {
  const code = normalizeAudioLangCode(lang, label);
  if (!code) return undefined;
  if (AUDIO_LANG_DISPLAY_NAMES[code]) {
    return AUDIO_LANG_DISPLAY_NAMES[code];
  }
  return code.toUpperCase();
}

export function getDefaultAudioTrackIndex(tracks: AudioTrackInfo[] = []): number {
  if (!Array.isArray(tracks) || tracks.length === 0) return 0;
  const defaultTrack = tracks.find(
    (t) => t.isDefault && (t.channels === undefined || t.channels > 0)
  );
  if (defaultTrack) return defaultTrack.audioIndex;
  const firstPlayable = tracks.find((t) => t.channels === undefined || t.channels > 0);
  return firstPlayable ? firstPlayable.audioIndex : tracks[0].audioIndex;
}

export function formatAudioTrackButtonLabel(
  track: AudioTrackInfo | undefined,
  allTracks: AudioTrackInfo[] = []
): string {
  if (!track) return 'Audio';
  const langName = getAudioLanguageDisplayName(track.language, track.title || track.label);
  const title = (track.title || '').trim();
  const sameLangCount = langName
    ? allTracks.filter(
        (t) => getAudioLanguageDisplayName(t.language, t.title || t.label) === langName
      ).length
    : 0;

  if (langName) {
    if (
      sameLangCount > 1 &&
      title &&
      title.toLowerCase() !== langName.toLowerCase() &&
      title.toLowerCase() !== (track.language || '').trim().toLowerCase()
    ) {
      return `${langName} (${title})`;
    }
    return langName;
  }
  if (title) return title;
  return `Piste ${track.audioIndex + 1}`;
}

export function formatAudioTrackOptionText(
  track: AudioTrackInfo,
  allTracks: AudioTrackInfo[] = []
): { primary: string; detail?: string } {
  const langName = getAudioLanguageDisplayName(track.language, track.title || track.label);
  const title = (track.title || '').trim();
  const sameLangCount = langName
    ? allTracks.filter(
        (t) => getAudioLanguageDisplayName(t.language, t.title || t.label) === langName
      ).length
    : 0;

  const titleIsDistinctFromLang = Boolean(
    title &&
      (!langName || title.toLowerCase() !== langName.toLowerCase()) &&
      title.toLowerCase() !== (track.language || '').trim().toLowerCase()
  );

  let primary: string;
  if (langName) {
    primary =
      sameLangCount > 1 && titleIsDistinctFromLang ? `${langName} · ${title}` : langName;
  } else if (title) {
    primary = title;
  } else {
    primary = `Piste ${track.audioIndex + 1}`;
  }

  const codecInfo = [track.codec, track.channelLayout].filter(Boolean).join(' ');
  const detailParts = [
    langName && sameLangCount <= 1 && titleIsDistinctFromLang ? title : '',
    codecInfo,
  ].filter(Boolean);

  return {
    primary,
    detail: detailParts.length > 0 ? detailParts.join(' · ') : undefined,
  };
}

export interface AudioTrackMenuOption {
  key: string;
  audioIndex?: number;
  track?: AudioTrackInfo;
  langCode?: string;
  primary: string;
  detail?: string;
  available: boolean;
}

const CORE_MENU_LANGUAGES: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'fr', label: 'Français' },
  { code: 'en', label: 'Anglais' },
];

export function buildAudioTrackMenuOptions(
  tracks: AudioTrackInfo[] = []
): AudioTrackMenuOption[] {
  const options: AudioTrackMenuOption[] = [];
  const availableLangCodes = new Set<string>();

  for (const track of tracks) {
    const playable = track.channels === undefined || track.channels > 0;
    const langCode = normalizeAudioLangCode(track.language, track.title || track.label);
    const { primary, detail } = formatAudioTrackOptionText(track, tracks);
    if (playable && langCode) {
      availableLangCodes.add(langCode);
    }
    options.push({
      key: `track-${track.audioIndex}`,
      audioIndex: track.audioIndex,
      track,
      langCode,
      primary,
      detail: playable ? detail : 'Non disponible (métadonnées)',
      available: playable,
    });
  }

  for (const coreLang of CORE_MENU_LANGUAGES) {
    if (!availableLangCodes.has(coreLang.code)) {
      options.push({
        key: `missing-${coreLang.code}`,
        langCode: coreLang.code,
        primary: coreLang.label,
        detail: 'Non disponible (métadonnées)',
        available: false,
      });
    }
  }

  return options;
}

export function resolvePreferredAudioTrackIndex(
  media: MediaItem | null | undefined,
  tracks: AudioTrackInfo[],
  prefs: UserPlayerPreferences | null | undefined
): number {
  if (!media || !Array.isArray(tracks) || tracks.length === 0) return 0;
  const isPlayable = (t: AudioTrackInfo | undefined): t is AudioTrackInfo =>
    Boolean(t && (t.channels === undefined || t.channels > 0));
  const hasIndex = (idx?: number) =>
    typeof idx === 'number' && tracks.some((t) => t.audioIndex === idx && isPlayable(t));

  if (prefs) {
    const byMedia = prefs.audioTrackByMediaId?.[media.id];
    if (hasIndex(byMedia)) return byMedia!;

    if (prefs.preferredAudioLanguage) {
      const targetLang = normalizeAudioLangCode(
        prefs.preferredAudioLanguage,
        prefs.preferredAudioLanguage
      );
      if (targetLang) {
        const matched = tracks.find(
          (t) =>
            isPlayable(t) &&
            normalizeAudioLangCode(t.language, t.title || t.label) === targetLang
        );
        if (matched) return matched.audioIndex;
      }
    }

    const seriesKey = normalizeSeriesLookupKey(media.seriesName);
    if (seriesKey) {
      const bySeries = prefs.audioTrackBySeries?.[seriesKey];
      if (hasIndex(bySeries)) return bySeries!;
    }
  }

  return getDefaultAudioTrackIndex(tracks);
}

export function resolveNativeAudioTrackIndex(
  tracks: AudioTrackInfo[],
  selectedAudioIndex: number,
  nativeAudioTracks: ArrayLike<{ language?: string; label?: string }>
): number {
  const count = nativeAudioTracks.length;
  if (count <= 1) return 0;
  const fallbackIdx =
    selectedAudioIndex >= 0 && selectedAudioIndex < count ? selectedAudioIndex : 0;
  const selectedTrack = tracks.find((t) => t.audioIndex === selectedAudioIndex);
  const targetLang = selectedTrack
    ? normalizeAudioLangCode(selectedTrack.language, selectedTrack.title || selectedTrack.label)
    : undefined;
  if (!targetLang) return fallbackIdx;

  const matches: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const nt = nativeAudioTracks[i];
    const ntLang = normalizeAudioLangCode(nt?.language, nt?.label);
    if (ntLang && ntLang === targetLang) {
      matches.push(i);
    }
  }
  if (matches.length === 1) {
    return matches[0];
  }
  if (matches.length > 1 && matches.includes(fallbackIdx)) {
    return fallbackIdx;
  }
  return matches[0] ?? fallbackIdx;
}


