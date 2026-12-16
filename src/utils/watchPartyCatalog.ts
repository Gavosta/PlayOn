import type { MediaItem } from '../types/media';
import { formatDuration, getFastCoverUrl, normalizeSeriesLookupKey } from './format';
import {
  detectCategoryFromDirSegment,
  extractSeriesBaseName,
  isKnownGenreSegment,
  isSeriesCatalogEntry,
  normalizeDirectoryToken,
} from './mediaOrganization';
import { normalizeSearchText } from './search';

const GENERIC_WATCH_PARTY_ROOTS = new Set([
  'playon',
  'librestream',
  'media',
  'medias',
  'uploads',
  'data',
  'users',
  'user',
  'home',
  'mnt',
  'volumes',
  'volume',
  'downloads',
  'download',
  'telechargements',
  'public',
  'desktop',
  'documents',
  'video',
  'videos',
  'share',
  'shared',
  'partage',
  'storage',
  'disk',
  'drive',
  'library',
  'bibliotheque',
  'nas',
  'plex',
  'plex media',
  'plex media server',
]);

const SUBFOLDER_WRAPPER_REGEX =
  /^(?:season|saison|series|s|disc|disque|cd|part|partie|volume|vol)\s*\d+$|^(?:extras?|bonus|featurettes?|samples?|subs?|subtitles?|sous[-_\s]?titres?|video_ts|bdmv|stream|audio|tracks?|trailers?|bande[-_\s]?annonce|2160p|1080p|720p|480p|4k|uhd|hdr|vf|vostfr|multi)$/i;

const YEAR_ONLY_SEGMENT_REGEX = /^(?:19\d{2}|20[0-3]\d)$/;

export function isWatchPartyEligibleMedia(
  item: Pick<MediaItem, 'mediaKind' | 'category'>
): boolean {
  return item.mediaKind !== 'audio' && item.category !== 'Musique';
}

export function extractSeriesFolderName(
  item: Pick<MediaItem, 'sourcePath' | 'sourceLabel' | 'title' | 'seriesName'>
): string {
  const rawPath = (item.sourcePath || '').replace(/\\/g, '/').trim();
  if (!rawPath) return '';
  const parts = rawPath.split('/').map((seg) => seg.trim()).filter(Boolean);
  if (parts.length <= 1) return '';
  // Drop filename and Windows drive root (e.g. C:)
  const dirSegments = parts
    .slice(0, -1)
    .filter((seg, idx) => !(idx === 0 && /^[a-zA-Z]:$/.test(seg)));
  if (dirSegments.length === 0) return '';

  const cleanSegments = dirSegments.filter(
    (seg) => !SUBFOLDER_WRAPPER_REGEX.test(seg) && !YEAR_ONLY_SEGMENT_REGEX.test(seg)
  );
  if (cleanSegments.length === 0) return '';

  let categoryIdx = -1;
  for (let i = 0; i < cleanSegments.length; i += 1) {
    if (detectCategoryFromDirSegment(cleanSegments[i])) {
      categoryIdx = i;
    }
  }

  let candidates =
    categoryIdx >= 0
      ? cleanSegments.slice(categoryIdx + 1)
      : cleanSegments.filter(
          (seg) => !GENERIC_WATCH_PARTY_ROOTS.has(normalizeDirectoryToken(seg))
        );

  const normSourceLabel = item.sourceLabel ? normalizeDirectoryToken(item.sourceLabel) : '';
  if (
    categoryIdx < 0 &&
    candidates.length > 1 &&
    normSourceLabel &&
    normalizeDirectoryToken(candidates[0]) === normSourceLabel &&
    !isKnownGenreSegment(candidates[0])
  ) {
    candidates = candidates.slice(1);
  }

  if (candidates.length > 1 && isKnownGenreSegment(candidates[0])) {
    candidates = candidates.slice(1);
  }

  const topFolder = candidates[0]?.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || '';
  return topFolder;
}

export function getPartyItemCoverUrl(
  item: Pick<MediaItem, 'posterUrl' | 'backdropUrl'>,
  fallbackCoverUrl = ''
): string {
  const rawCover = item.posterUrl || item.backdropUrl || '';
  return rawCover ? getFastCoverUrl(rawCover, 'thumb') : fallbackCoverUrl;
}

export type PartyCatalogEntry =
  | {
      kind: 'single';
      key: string;
      title: string;
      subtitle: string;
      coverUrl: string;
      item: MediaItem;
      searchText: string;
    }
  | {
      kind: 'series';
      key: string;
      title: string;
      subtitle: string;
      coverUrl: string;
      seasons: number[];
      episodes: MediaItem[];
      searchText: string;
    };

export function sanitizePartyCustomCodeInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, 4);
}

export function validateCustomPartyCode(
  rawCode: string
): { ok: true; customCode?: string } | { ok: false; error: string } {
  const trimmed = rawCode.trim();
  if (!trimmed) {
    return { ok: true, customCode: undefined };
  }
  if (!/^\d{4}$/.test(trimmed)) {
    return {
      ok: false,
      error: 'Le code personnalisé doit contenir exactement 4 chiffres.',
    };
  }
  return { ok: true, customCode: trimmed };
}

export function buildPartyCatalogEntries(catalog: MediaItem[]): PartyCatalogEntry[] {
  const seriesMap = new Map<string, MediaItem[]>();
  const singles: PartyCatalogEntry[] = [];

  for (const item of catalog) {
    if (!isWatchPartyEligibleMedia(item)) continue;
    const isSeries = isSeriesCatalogEntry(item) || Boolean(item.seriesName?.trim());
    if (isSeries) {
      const folderName = extractSeriesFolderName(item);
      const seriesLabel =
        (item.seriesName || '').trim() || folderName || extractSeriesBaseName(item) || item.title;
      const seriesKey = normalizeSeriesLookupKey(seriesLabel || item.id) || item.id;
      const existing = seriesMap.get(seriesKey) || [];
      existing.push(item);
      seriesMap.set(seriesKey, existing);
    } else {
      const coverUrl = getPartyItemCoverUrl(item);
      const durationLabel = item.durationSec > 0 ? ` · ${formatDuration(item.durationSec)}` : '';
      const yearLabel = item.year ? ` · ${item.year}` : '';
      singles.push({
        kind: 'single',
        key: `item:${item.id}`,
        title: item.title,
        subtitle: `${item.category}${yearLabel}${durationLabel}`,
        coverUrl,
        item,
        searchText: normalizeSearchText(
          `${item.title} film ${item.category} ${item.genre || ''} ${item.year || ''} ${item.description || ''}`
        ),
      });
    }
  }

  const seriesEntries: PartyCatalogEntry[] = Array.from(seriesMap.entries()).map(
    ([seriesKey, eps]) => {
      const sortedEps = [...eps].sort((a, b) => {
        const sa = a.seasonNumber || 1;
        const sb = b.seasonNumber || 1;
        if (sa !== sb) return sa - sb;
        const ea = a.episodeNumber || 0;
        const eb = b.episodeNumber || 0;
        if (ea !== eb) return ea - eb;
        return a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' });
      });
      const seasons = Array.from(new Set(sortedEps.map((ep) => ep.seasonNumber || 1))).sort(
        (a, b) => a - b
      );
      const folderNames = Array.from(
        new Set(sortedEps.map((ep) => extractSeriesFolderName(ep)).filter(Boolean))
      );
      const seriesTitle = (
        sortedEps.find((ep) => ep.seriesName?.trim())?.seriesName ||
        folderNames[0] ||
        extractSeriesBaseName(sortedEps[0]) ||
        sortedEps[0]?.title ||
        'Série'
      ).trim();
      const rep = sortedEps.find((ep) => ep.posterUrl || ep.backdropUrl) || sortedEps[0];
      const coverUrl = rep ? getPartyItemCoverUrl(rep) : '';
      const categories = Array.from(new Set(sortedEps.map((e) => e.category).filter(Boolean)));
      const genres = Array.from(new Set(sortedEps.map((e) => e.genre || '').filter(Boolean)));
      const years = Array.from(
        new Set(sortedEps.map((e) => (e.year ? String(e.year) : '')).filter(Boolean))
      );
      return {
        kind: 'series',
        key: `series:${seriesKey}`,
        title: seriesTitle,
        subtitle: `Série · ${seasons.length} saison${seasons.length > 1 ? 's' : ''} · ${sortedEps.length} ép.`,
        coverUrl,
        seasons,
        episodes: sortedEps,
        searchText: normalizeSearchText(
          `${seriesTitle} ${folderNames.join(' ')} serie series ${categories.join(' ')} ${genres.join(' ')} ${years.join(' ')}`
        ),
      };
    }
  );

  return [...seriesEntries, ...singles].sort((a, b) =>
    a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' })
  );
}

export function filterPartyCatalogEntries(
  entries: PartyCatalogEntry[],
  query: string
): PartyCatalogEntry[] {
  const normalized = normalizeSearchText(query);
  if (!normalized) return entries;
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return entries;
  return entries.filter((entry) => tokens.every((token) => entry.searchText.includes(token)));
}

