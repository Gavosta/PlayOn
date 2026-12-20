import type { MediaItem } from '../types/media.ts';
import { isSeriesCatalogEntry } from './mediaOrganization.ts';

export interface AdjacentMediaItems {
  previousMedia: MediaItem | null;
  nextMedia: MediaItem | null;
}

export function resolveAdjacentMediaItems(
  media: MediaItem | null,
  catalog: MediaItem[]
): AdjacentMediaItems {
  if (!media || catalog.length === 0) {
    return { previousMedia: null, nextMedia: null };
  }

  // 1. Series episodes: stay strictly within the same series, ordered by season/episode/title
  if (isSeriesCatalogEntry(media)) {
    const normalizedSeries = (media.seriesName || '').trim().toLowerCase();
    if (normalizedSeries) {
      const episodes = catalog
        .filter(
          (item) =>
            isSeriesCatalogEntry(item) &&
            (item.seriesName || '').trim().toLowerCase() === normalizedSeries
        )
        .sort((a, b) => {
          const sa = a.seasonNumber || 1;
          const sb = b.seasonNumber || 1;
          if (sa !== sb) return sa - sb;
          const ea = a.episodeNumber || 0;
          const eb = b.episodeNumber || 0;
          if (ea !== eb) return ea - eb;
          return a.title.localeCompare(b.title);
        });
      const idx = episodes.findIndex((ep) => ep.id === media.id);
      if (idx !== -1) {
        return {
          previousMedia: idx > 0 ? episodes[idx - 1] || null : null,
          nextMedia: idx + 1 < episodes.length ? episodes[idx + 1] || null : null,
        };
      }
    }
  }

  // 2. Movie collections / sagas
  const normalizedCollection = (media.collectionName || '').trim().toLowerCase();
  if (normalizedCollection) {
    const collectionItems = catalog
      .filter(
        (item) =>
          item.mediaKind === media.mediaKind &&
          (item.collectionName || '').trim().toLowerCase() === normalizedCollection
      )
      .sort((a, b) => {
        const ya = a.year || 0;
        const yb = b.year || 0;
        if (ya !== yb) return ya - yb;
        return a.title.localeCompare(b.title);
      });
    if (collectionItems.length >= 2) {
      const idx = collectionItems.findIndex((item) => item.id === media.id);
      if (idx !== -1) {
        return {
          previousMedia: idx > 0 ? collectionItems[idx - 1] || null : null,
          nextMedia: idx + 1 < collectionItems.length ? collectionItems[idx + 1] || null : null,
        };
      }
    }
  }

  // 3. Audio / Music / Podcasts: same artist first (if >= 2), otherwise same category
  if (media.mediaKind === 'audio') {
    const normalizedArtist = (media.artistName || '').trim().toLowerCase();
    const byArtist = normalizedArtist
      ? catalog.filter(
          (item) =>
            item.mediaKind === 'audio' &&
            (item.artistName || '').trim().toLowerCase() === normalizedArtist
        )
      : [];
    const tracks = (
      byArtist.length >= 2
        ? byArtist
        : catalog.filter(
            (item) => item.mediaKind === 'audio' && item.category === media.category
          )
    )
      .slice()
      .sort((a, b) => a.title.localeCompare(b.title, 'fr', { numeric: true, sensitivity: 'base' }));

    const idx = tracks.findIndex((item) => item.id === media.id);
    if (idx !== -1) {
      return {
        previousMedia: idx > 0 ? tracks[idx - 1] || null : null,
        nextMedia: idx + 1 < tracks.length ? tracks[idx + 1] || null : null,
      };
    }
  }

  // 4. Other non-series videos in the same category
  const categoryItems = catalog.filter(
    (item) =>
      item.mediaKind === media.mediaKind &&
      item.category === media.category &&
      !isSeriesCatalogEntry(item)
  );
  const idx = categoryItems.findIndex((item) => item.id === media.id);
  if (idx !== -1) {
    return {
      previousMedia: idx > 0 ? categoryItems[idx - 1] || null : null,
      nextMedia: idx + 1 < categoryItems.length ? categoryItems[idx + 1] || null : null,
    };
  }

  return { previousMedia: null, nextMedia: null };
}

export function buildContinuousEpisodeQueue(
  media: MediaItem | null | undefined,
  catalog: MediaItem[]
): MediaItem[] {
  if (!media) return [];
  if (catalog.length === 0) return [media];

  if (isSeriesCatalogEntry(media)) {
    const normalizedSeries = (media.seriesName || '').trim().toLowerCase();
    if (normalizedSeries) {
      const episodes = catalog
        .filter(
          (item) =>
            item.mediaKind === 'video' &&
            isSeriesCatalogEntry(item) &&
            (item.seriesName || '').trim().toLowerCase() === normalizedSeries
        )
        .sort((a, b) => {
          const sa = a.seasonNumber || 1;
          const sb = b.seasonNumber || 1;
          if (sa !== sb) return sa - sb;
          const ea = a.episodeNumber || 0;
          const eb = b.episodeNumber || 0;
          if (ea !== eb) return ea - eb;
          return a.title.localeCompare(b.title);
        });
      if (episodes.some((ep) => ep.id === media.id)) {
        return episodes;
      }
      if (episodes.length > 0) {
        return [media, ...episodes];
      }
    }
  }

  const normalizedCollection = (media.collectionName || '').trim().toLowerCase();
  if (normalizedCollection) {
    const collectionItems = catalog
      .filter(
        (item) =>
          item.mediaKind === media.mediaKind &&
          (item.collectionName || '').trim().toLowerCase() === normalizedCollection
      )
      .sort((a, b) => {
        const ya = a.year || 0;
        const yb = b.year || 0;
        if (ya !== yb) return ya - yb;
        return a.title.localeCompare(b.title);
      });
    if (collectionItems.length >= 2 && collectionItems.some((item) => item.id === media.id)) {
      return collectionItems;
    }
  }

  return [media];
}

