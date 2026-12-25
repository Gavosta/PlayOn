import type { MediaItem } from '../types/media';

function normalizeFollowLabel(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

export function getContentFollowKey(
  item: Pick<
    MediaItem,
    'category' | 'title' | 'seriesName' | 'collectionName' | 'seasonNumber' | 'episodeNumber'
  >
): string | null {
  const isSeries =
    item.category === 'Séries' ||
    item.seasonNumber !== undefined ||
    item.episodeNumber !== undefined;
  const seriesTitle = item.title
    .replace(/\bS\d{1,2}\s*[·.\-]?\s*E\d{1,3}\b.*$/i, '')
    .replace(/\b(?:Saison|Season)\s*\d{1,2}\b.*$/i, '')
    .replace(/\b(?:[ÉE]pisode|Episode)\s*\d{1,3}\b.*$/i, '')
    .replace(/[\s·.\-–—]+$/g, '')
    .trim();
  const label = isSeries ? item.seriesName?.trim() || seriesTitle : item.collectionName;
  const normalized = label ? normalizeFollowLabel(label) : '';
  if (!normalized) return null;
  return `${isSeries ? 'series' : 'film'}:${normalized}`;
}

export interface SeriesFavoriteLike {
  mediaId: string;
  seriesName?: string;
  title?: string;
  category?: MediaItem['category'];
}

export type SeriesCatalogEntryLike = Pick<
  MediaItem,
  'id' | 'category' | 'title' | 'seriesName' | 'collectionName' | 'seasonNumber' | 'episodeNumber'
>;

export function getSeriesKeyFromFavorite(
  entry: SeriesFavoriteLike,
  catalogById: ReadonlyMap<string, SeriesCatalogEntryLike>
): string | null {
  if (entry.seriesName?.trim()) {
    return getContentFollowKey({
      category: 'Séries',
      title: entry.seriesName.trim(),
      seriesName: entry.seriesName.trim(),
      collectionName: undefined,
      seasonNumber: undefined,
      episodeNumber: undefined,
    });
  }
  const matched = catalogById.get(entry.mediaId);
  if (matched) {
    const key = getContentFollowKey(matched);
    if (key?.startsWith('series:')) return key;
  }
  if (entry.category === 'Séries' && entry.title?.trim()) {
    return getContentFollowKey({
      category: 'Séries',
      title: entry.title.trim(),
      seriesName: entry.title.trim(),
      collectionName: undefined,
      seasonNumber: undefined,
      episodeNumber: undefined,
    });
  }
  return null;
}

export function getFavoriteSeriesKeys(
  favorites: readonly SeriesFavoriteLike[],
  catalogById: ReadonlyMap<string, SeriesCatalogEntryLike>
): Set<string> {
  const keys = new Set<string>();
  for (const entry of favorites) {
    const key = getSeriesKeyFromFavorite(entry, catalogById);
    if (key) keys.add(key);
  }
  return keys;
}

export function hasAnySeriesFavorite(
  favorites: readonly SeriesFavoriteLike[],
  catalogById?: ReadonlyMap<string, SeriesCatalogEntryLike>
): boolean {
  for (const entry of favorites) {
    if (entry.seriesName?.trim() || entry.category === 'Séries') return true;
    const matched = catalogById?.get(entry.mediaId);
    if (matched) {
      const key = getContentFollowKey(matched);
      if (key?.startsWith('series:')) return true;
    }
  }
  return false;
}

export function buildSeriesReleaseNotification(
  item: Pick<MediaItem, 'title' | 'seriesName' | 'seasonNumber' | 'episodeNumber'>,
  isNewSeason: boolean
): { title: string; body: string; mediaName: string } {
  const displayMediaName = item.seriesName?.trim() || item.title;
  const seasonNum =
    typeof item.seasonNumber === 'number' && Number.isFinite(item.seasonNumber) && item.seasonNumber > 0
      ? Math.trunc(item.seasonNumber)
      : undefined;
  const episodeNum =
    typeof item.episodeNumber === 'number' && Number.isFinite(item.episodeNumber) && item.episodeNumber > 0
      ? Math.trunc(item.episodeNumber)
      : undefined;

  if (isNewSeason && seasonNum !== undefined) {
    return {
      title: 'Nouvelle saison disponible',
      body: `${displayMediaName} · Saison ${seasonNum}`,
      mediaName: displayMediaName,
    };
  }
  if (seasonNum !== undefined && episodeNum !== undefined) {
    return {
      title: 'Nouvel épisode disponible',
      body: `${displayMediaName} · S${seasonNum}E${String(episodeNum).padStart(2, '0')}`,
      mediaName: displayMediaName,
    };
  }
  if (episodeNum !== undefined) {
    return {
      title: 'Nouvel épisode disponible',
      body: `${displayMediaName} · Épisode ${episodeNum}`,
      mediaName: displayMediaName,
    };
  }
  return {
    title: 'Nouvel épisode disponible',
    body: displayMediaName,
    mediaName: displayMediaName,
  };
}

export interface LibraryNotificationLike {
  id: string;
  title: string;
  mediaId: string;
  mediaName?: string;
}

export function shouldRemoveNotificationForWatchedMedia(
  notification: LibraryNotificationLike,
  watchedMediaId: string,
  catalogById: ReadonlyMap<string, SeriesCatalogEntryLike>
): boolean {
  if (notification.mediaId === watchedMediaId) return true;
  if (notification.title === 'Nouvelle saison disponible') {
    const notifItem = catalogById.get(notification.mediaId);
    const watchedItem = catalogById.get(watchedMediaId);
    if (
      notifItem &&
      watchedItem &&
      typeof notifItem.seasonNumber === 'number' &&
      typeof watchedItem.seasonNumber === 'number' &&
      Math.trunc(notifItem.seasonNumber) === Math.trunc(watchedItem.seasonNumber)
    ) {
      const notifKey = getContentFollowKey(notifItem);
      const watchedKey = getContentFollowKey(watchedItem);
      if (notifKey && notifKey.startsWith('series:') && notifKey === watchedKey) {
        return true;
      }
    }
  }
  return false;
}


