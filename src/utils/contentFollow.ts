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
