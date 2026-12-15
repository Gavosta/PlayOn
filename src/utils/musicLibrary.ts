import type { MediaItem, MusicRepeatMode } from '../types/media';
import { normalizeSearchText } from './search';

export type MusicSortDirection = 'asc' | 'desc';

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
  direction: MusicSortDirection
): MediaItem[] {
  const normalizedQuery = normalizeSearchText(query);
  const tracks = catalog.filter((item) => {
    if (item.mediaKind !== 'audio' || item.category !== 'Musique') return false;
    if (!normalizedQuery) return true;
    return normalizeSearchText(
      [item.title, item.artistName, item.collectionName, item.genre].join(' ')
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
