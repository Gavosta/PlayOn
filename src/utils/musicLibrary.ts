import type { MediaItem, MusicRepeatMode } from '../types/media';
import {
  extractDirectoryMediaContext,
  sanitizeMusicGenreLabel,
} from './mediaOrganization';
import { normalizeSearchText } from './search';

export type MusicSortDirection = 'asc' | 'desc';

export function getMusicTrackGenre(
  item: Pick<
    MediaItem,
    | 'genre'
    | 'mediaKind'
    | 'category'
    | 'artistName'
    | 'collectionName'
    | 'sourcePath'
    | 'sourceLabel'
    | 'title'
    | 'seriesName'
    | 'filename'
  >
): string {
  const direct = sanitizeMusicGenreLabel(item.genre, item);
  if (direct) return direct;
  if (item.sourcePath) {
    const dirCtx = extractDirectoryMediaContext({
      sourcePath: item.sourcePath,
      sourceLabel: item.sourceLabel,
      title: item.title,
      seriesName: item.seriesName,
      filename: item.filename,
      mediaKind: 'audio',
    });
    return sanitizeMusicGenreLabel(dirCtx.genre, item);
  }
  return '';
}

export function extractMusicGenres(catalog: MediaItem[]): string[] {
  const unique = new Map<string, string>();
  for (const item of catalog) {
    if (item.mediaKind !== 'audio' || item.category !== 'Musique') continue;
    const resolved = getMusicTrackGenre(item);
    if (!resolved) continue;
    for (const part of resolved.split(/\s*,\s*/)) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const key = normalizeSearchText(cleaned);
      if (key && !unique.has(key)) {
        unique.set(key, cleaned);
      }
    }
  }
  const collator = new Intl.Collator('fr', { sensitivity: 'base' });
  return Array.from(unique.values()).sort(collator.compare);
}

export function buildMusicPlaybackQueue(
  tracks: MediaItem[],
  firstTrackId: string,
  shuffle: boolean,
  random: () => number = Math.random
): MediaItem[] {
  const queue = tracks.filter((item) => item.mediaKind === 'audio' && item.category === 'Musique');
  const firstIndex = queue.findIndex((item) => item.id === firstTrackId);
  if (firstIndex < 0) return [];
  const firstTrack = queue.splice(firstIndex, 1)[0];
  if (shuffle) {
    for (let index = queue.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [queue[index], queue[swapIndex]] = [queue[swapIndex], queue[index]];
    }
  }
  return [firstTrack, ...queue];
}

export function getNextMusicTrack(
  queue: MediaItem[],
  currentTrackId: string,
  repeatMode: MusicRepeatMode
): MediaItem | null {
  if (queue.length < 2) return repeatMode === 'all' ? queue[0] || null : null;
  const index = queue.findIndex((item) => item.id === currentTrackId);
  if (index < 0) return null;
  if (index + 1 < queue.length) return queue[index + 1];
  return repeatMode === 'all' ? queue[0] : null;
}

export function filterMediaLibraryCatalog(catalog: MediaItem[]): MediaItem[] {
  return catalog.filter((item) => item.category !== 'Musique');
}

export function filterAndSortMusicTracks(
  catalog: MediaItem[],
  query: string,
  direction: MusicSortDirection,
  genreFilter = ''
): MediaItem[] {
  const normalizedQuery = normalizeSearchText(query);
  const normalizedGenreFilter = normalizeSearchText(genreFilter);
  const tracks = catalog.filter((item) => {
    if (item.mediaKind !== 'audio' || item.category !== 'Musique') return false;
    const cleanGenre = getMusicTrackGenre(item);
    if (normalizedGenreFilter) {
      const genreParts = cleanGenre
        .split(/\s*,\s*/)
        .map((part) => normalizeSearchText(part))
        .filter(Boolean);
      if (!genreParts.includes(normalizedGenreFilter)) return false;
    }
    if (!normalizedQuery) return true;
    return normalizeSearchText(
      [item.title, item.artistName, item.collectionName, cleanGenre].join(' ')
    ).includes(normalizedQuery);
  });

  const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
  tracks.sort((a, b) => {
    const titleOrder = collator.compare(a.title, b.title);
    const artistOrder = collator.compare(a.artistName || '', b.artistName || '');
    const order = titleOrder || artistOrder;
    return direction === 'asc' ? order : -order;
  });
  return tracks;
}
