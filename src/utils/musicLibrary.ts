import type { MediaItem } from '../types/media';
import { normalizeSearchText } from './search';

export type MusicSortDirection = 'asc' | 'desc';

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
