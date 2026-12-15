import type { MediaItem } from '../types/media';
import { formatDuration, getFastCoverUrl, normalizeSeriesLookupKey } from './format';
import { isSeriesCatalogEntry } from './mediaOrganization';
import { normalizeSearchText } from './search';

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
    if (item.mediaKind === 'audio') continue;
    const isSeries = isSeriesCatalogEntry(item) || Boolean(item.seriesName?.trim());
    if (isSeries) {
      const seriesKey =
        normalizeSeriesLookupKey(item.seriesName || item.title || item.id) || item.id;
      const existing = seriesMap.get(seriesKey) || [];
      existing.push(item);
      seriesMap.set(seriesKey, existing);
    } else {
      const rawCover = item.posterUrl || item.backdropUrl || '';
      const coverUrl = rawCover ? getFastCoverUrl(rawCover, 'thumb') : '';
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
          `${item.title} film ${item.category} ${item.genre || ''} ${item.artistName || ''} ${item.year || ''} ${item.description || ''}`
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
      const seriesTitle = (sortedEps[0]?.seriesName || sortedEps[0]?.title || 'Série').trim();
      const rep = sortedEps.find((ep) => ep.posterUrl || ep.backdropUrl) || sortedEps[0];
      const rawCover = rep?.posterUrl || rep?.backdropUrl || '';
      const coverUrl = rawCover ? getFastCoverUrl(rawCover, 'thumb') : '';
      return {
        kind: 'series',
        key: `series:${seriesKey}`,
        title: seriesTitle,
        subtitle: `Série · ${seasons.length} saison${seasons.length > 1 ? 's' : ''} · ${sortedEps.length} ép.`,
        coverUrl,
        seasons,
        episodes: sortedEps,
        searchText: normalizeSearchText(
          `${seriesTitle} serie series ${sortedEps
            .map((e) => `${e.title} ${e.category} ${e.genre || ''} ${e.description || ''}`)
            .join(' ')}`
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
