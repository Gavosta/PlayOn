import type { MediaItem, WatchProgressEntry } from '../types/media.ts';
import { isWatchEntryCompleted, normalizeSeriesLookupKey } from './format.ts';
import { extractSeriesBaseName, isSeriesCatalogEntry } from './mediaOrganization.ts';

export interface ContinueWatchingItem {
  item: MediaItem;
  entry?: WatchProgressEntry;
  updatedAt: number;
  isUpNextEpisode: boolean;
  progressPercent: number;
}

function getSeasonNumber(item: MediaItem): number {
  return item.seasonNumber && item.seasonNumber > 0 ? Math.trunc(item.seasonNumber) : 1;
}

function compareEpisodes(a: MediaItem, b: MediaItem): number {
  const sa = getSeasonNumber(a);
  const sb = getSeasonNumber(b);
  if (sa !== sb) return sa - sb;
  const ea = a.episodeNumber || 0;
  const eb = b.episodeNumber || 0;
  if (ea !== eb) return ea - eb;
  return a.title.localeCompare(b.title, 'fr', { numeric: true, sensitivity: 'base' });
}

function isEpisodeCompleted(
  item: MediaItem,
  progressMap: Record<string, WatchProgressEntry>
): boolean {
  const entry = progressMap[item.id];
  const dur = item.durationSec || entry?.durationSec || 0;
  return isWatchEntryCompleted(entry, dur, item);
}

function hasWatchActivity(entry?: WatchProgressEntry): boolean {
  if (!entry) return false;
  return (entry.positionSec || 0) >= 2 || entry.watched === true;
}

function withSeriesArtworkFallback(
  episode: MediaItem,
  allEpisodes: MediaItem[],
  fallbackSeriesName: string
): MediaItem {
  const posterUrl =
    episode.posterUrl || allEpisodes.find((candidate) => candidate.posterUrl)?.posterUrl || '';
  const backdropUrl =
    episode.backdropUrl ||
    allEpisodes.find((candidate) => candidate.backdropUrl)?.backdropUrl ||
    '';
  const seriesName = (episode.seriesName || '').trim() || fallbackSeriesName;
  if (
    posterUrl === episode.posterUrl &&
    backdropUrl === (episode.backdropUrl || '') &&
    seriesName === (episode.seriesName || '')
  ) {
    return episode;
  }
  return {
    ...episode,
    seriesName: seriesName || episode.seriesName,
    posterUrl,
    backdropUrl,
  };
}

export function buildContinueWatchingItems(
  catalog: MediaItem[],
  progressMap: Record<string, WatchProgressEntry>,
  disableHistory = false
): ContinueWatchingItem[] {
  if (disableHistory || !Array.isArray(catalog) || catalog.length === 0) {
    return [];
  }

  const results: ContinueWatchingItem[] = [];
  const seriesBuckets = new Map<string, { displaySeriesName: string; episodes: MediaItem[] }>();

  for (const item of catalog) {
    if (!isSeriesCatalogEntry(item)) {
      const entry = progressMap[item.id];
      if (!entry || entry.positionSec < 2) continue;
      const dur = item.durationSec || entry.durationSec || 0;
      if (isWatchEntryCompleted(entry, dur, item)) continue;
      const progressPercent =
        dur > 0 ? Math.min(99, Math.max(4, Math.round((entry.positionSec / dur) * 100))) : 15;
      results.push({
        item,
        entry,
        updatedAt: entry.updatedAt || 0,
        isUpNextEpisode: false,
        progressPercent,
      });
      continue;
    }

    const baseName = extractSeriesBaseName(item);
    const seriesKey = normalizeSeriesLookupKey(item.seriesName || baseName);
    if (!seriesKey) {
      const entry = progressMap[item.id];
      if (!entry || entry.positionSec < 2) continue;
      const dur = item.durationSec || entry.durationSec || 0;
      if (isWatchEntryCompleted(entry, dur, item)) continue;
      const progressPercent =
        dur > 0 ? Math.min(99, Math.max(4, Math.round((entry.positionSec / dur) * 100))) : 15;
      results.push({
        item,
        entry,
        updatedAt: entry.updatedAt || 0,
        isUpNextEpisode: false,
        progressPercent,
      });
      continue;
    }

    let bucket = seriesBuckets.get(seriesKey);
    if (!bucket) {
      bucket = {
        displaySeriesName: (item.seriesName || baseName || '').trim(),
        episodes: [],
      };
      seriesBuckets.set(seriesKey, bucket);
    } else if (!bucket.displaySeriesName && item.seriesName?.trim()) {
      bucket.displaySeriesName = item.seriesName.trim();
    }
    bucket.episodes.push(item);
  }

  for (const bucket of seriesBuckets.values()) {
    const sortedEpisodes = [...bucket.episodes].sort(compareEpisodes);
    const activeEntries = sortedEpisodes
      .map((episode, index) => ({
        episode,
        index,
        entry: progressMap[episode.id],
      }))
      .filter((item): item is { episode: MediaItem; index: number; entry: WatchProgressEntry } =>
        hasWatchActivity(item.entry)
      );

    if (activeEntries.length === 0) continue;

    activeEntries.sort((a, b) => (b.entry.updatedAt || 0) - (a.entry.updatedAt || 0));
    const latest = activeEntries[0];

    // If the most recently active episode is still in progress (not watched/completed), resume it directly.
    if (
      latest.entry.positionSec >= 2 &&
      !isEpisodeCompleted(latest.episode, progressMap)
    ) {
      const dur = latest.episode.durationSec || latest.entry.durationSec || 0;
      const progressPercent =
        dur > 0
          ? Math.min(99, Math.max(4, Math.round((latest.entry.positionSec / dur) * 100)))
          : 15;
      results.push({
        item: withSeriesArtworkFallback(latest.episode, sortedEpisodes, bucket.displaySeriesName),
        entry: latest.entry,
        updatedAt: latest.entry.updatedAt || 0,
        isUpNextEpisode: false,
        progressPercent,
      });
      continue;
    }

    // Latest episode was finished: keep the series visible in Continue Watching
    // while there are unfinished episodes in the season (or subsequent seasons).
    const latestSeason = getSeasonNumber(latest.episode);
    const sameSeasonAfter = sortedEpisodes
      .slice(latest.index + 1)
      .find(
        (ep) =>
          getSeasonNumber(ep) === latestSeason && !isEpisodeCompleted(ep, progressMap)
      );
    const sameSeasonAny =
      sameSeasonAfter ||
      sortedEpisodes.find(
        (ep) =>
          getSeasonNumber(ep) === latestSeason && !isEpisodeCompleted(ep, progressMap)
      );
    const nextSeasonAfter =
      sameSeasonAny ||
      sortedEpisodes
        .slice(latest.index + 1)
        .find((ep) => !isEpisodeCompleted(ep, progressMap));

    const fallbackInProgress = !nextSeasonAfter
      ? activeEntries.find(
          (candidate) =>
            candidate.entry.positionSec >= 2 &&
            !isEpisodeCompleted(candidate.episode, progressMap)
        )
      : undefined;

    if (fallbackInProgress) {
      const dur =
        fallbackInProgress.episode.durationSec || fallbackInProgress.entry.durationSec || 0;
      const progressPercent =
        dur > 0
          ? Math.min(
              99,
              Math.max(4, Math.round((fallbackInProgress.entry.positionSec / dur) * 100))
            )
          : 15;
      results.push({
        item: withSeriesArtworkFallback(
          fallbackInProgress.episode,
          sortedEpisodes,
          bucket.displaySeriesName
        ),
        entry: fallbackInProgress.entry,
        updatedAt: latest.entry.updatedAt || fallbackInProgress.entry.updatedAt || 0,
        isUpNextEpisode: false,
        progressPercent,
      });
      continue;
    }

    if (!nextSeasonAfter) {
      // Every episode in the active season and following seasons is finished.
      continue;
    }

    const nextSeasonNum = getSeasonNumber(nextSeasonAfter);
    const seasonEpisodes = sortedEpisodes.filter((ep) => getSeasonNumber(ep) === nextSeasonNum);
    const completedInSeason = seasonEpisodes.filter((ep) =>
      isEpisodeCompleted(ep, progressMap)
    ).length;
    const nextEntry = progressMap[nextSeasonAfter.id];
    const progressPercent =
      seasonEpisodes.length > 0 && completedInSeason > 0
        ? Math.min(96, Math.max(6, Math.round((completedInSeason / seasonEpisodes.length) * 100)))
        : 4;

    results.push({
      item: withSeriesArtworkFallback(nextSeasonAfter, sortedEpisodes, bucket.displaySeriesName),
      entry: nextEntry,
      updatedAt: latest.entry.updatedAt || 0,
      isUpNextEpisode: true,
      progressPercent,
    });
  }

  return results.sort((a, b) => b.updatedAt - a.updatedAt);
}
