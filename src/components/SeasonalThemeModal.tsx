import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Film,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import type {
  MediaItem,
  SeasonalExclusionsMap,
  SeasonalInclusionsMap,
  SeasonalThemeShelfId,
} from '../types/media';
import { getFastCoverUrl } from '../utils/format';
import {
  doesItemMatchSeasonalThemeAuto,
  extractSeriesBaseName,
  groupCatalogSeriesForDisplay,
  isSeasonalThemeActive,
  isSeriesCatalogEntry,
  normalizeSeriesKey,
  SEASONAL_THEMES_META,
} from '../utils/mediaOrganization';

type MediaFilterMode = 'all' | 'movies' | 'series' | 'in-theme';

interface CatalogThemeEntry {
  key: string;
  representative: MediaItem;
  displayTitle: string;
  isSeries: boolean;
  episodeIds: string[];
  episodeCount: number;
  year?: number;
  matchCandidate: MediaItem;
  searchHaystack: string;
}

interface SeasonalThemeModalProps {
  open: boolean;
  catalog: MediaItem[];
  seasonalExclusions: SeasonalExclusionsMap;
  seasonalInclusions: SeasonalInclusionsMap;
  initialThemeId?: SeasonalThemeShelfId | null;
  targetMedia?: MediaItem | null;
  onClose: () => void;
  onToggleInclusion: (
    themeId: SeasonalThemeShelfId,
    mediaIds: string[],
    included: boolean
  ) => Promise<void> | void;
  onToggleExclusion: (
    themeId: SeasonalThemeShelfId,
    mediaIds: string[],
    excluded: boolean
  ) => Promise<void> | void;
}

const MODAL_PAGE_SIZE = 60;

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function SeasonalThemeModal({
  open,
  catalog,
  seasonalExclusions,
  seasonalInclusions,
  initialThemeId,
  targetMedia,
  onClose,
  onToggleInclusion,
  onToggleExclusion,
}: SeasonalThemeModalProps) {
  const [selectedThemeId, setSelectedThemeId] = useState<SeasonalThemeShelfId>(
    initialThemeId || 'seasonal::temps-des-fetes'
  );
  const [browseAllMode, setBrowseAllMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<MediaFilterMode>('all');
  const [visibleLimit, setVisibleLimit] = useState(MODAL_PAGE_SIZE);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialThemeId) {
      setSelectedThemeId(initialThemeId);
    } else {
      const firstActive = SEASONAL_THEMES_META.find((t) => isSeasonalThemeActive(t.id));
      setSelectedThemeId(firstActive?.id || 'seasonal::temps-des-fetes');
    }
    setBrowseAllMode(!targetMedia);
    setSearchQuery('');
    setFilterMode('all');
    setVisibleLimit(MODAL_PAGE_SIZE);
  }, [open, initialThemeId, targetMedia]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const videoEntries = useMemo<CatalogThemeEntry[]>(() => {
    const videos = catalog.filter(
      (item) => item.mediaKind !== 'audio' && item.category !== 'Musique'
    );
    const seriesItems = videos.filter((item) => isSeriesCatalogEntry(item));
    const movieItems = videos.filter((item) => !isSeriesCatalogEntry(item));

    const episodeMap = new Map<string, MediaItem[]>();
    for (const ep of seriesItems) {
      const sKey = normalizeSeriesKey(ep.seriesName || extractSeriesBaseName(ep)) || ep.id;
      const list = episodeMap.get(sKey) || [];
      list.push(ep);
      episodeMap.set(sKey, list);
    }

    const groupedSeries = groupCatalogSeriesForDisplay(seriesItems);
    const entries: CatalogThemeEntry[] = [];

    for (const item of movieItems) {
      const title = item.title || item.filename || 'Sans titre';
      entries.push({
        key: `movie:${item.id}`,
        representative: item,
        displayTitle: title,
        isSeries: false,
        episodeIds: [item.id],
        episodeCount: 1,
        year: item.year,
        matchCandidate: item,
        searchHaystack: normalizeSearch(
          `${title} ${item.subtitle || ''} ${item.genre || ''} ${item.year || ''} ${item.description || ''}`
        ),
      });
    }

    for (const group of groupedSeries) {
      const sKey =
        normalizeSeriesKey(group.item.seriesName || extractSeriesBaseName(group.item)) ||
        group.item.id;
      const episodes = episodeMap.get(sKey) || [group.item];
      const seriesTitle =
        group.item.seriesName || extractSeriesBaseName(group.item) || group.item.title;
      const mergedGenres = Array.from(
        new Set(episodes.map((ep) => (ep.genre || '').trim()).filter(Boolean))
      ).join(', ');
      const seriesDescription =
        episodes.find(
          (ep) =>
            ep.description &&
            ep.description.trim() &&
            !ep.description.includes('vidéo importée')
        )?.description || group.item.description;
      const matchCandidate: MediaItem = {
        ...group.item,
        title: seriesTitle,
        seriesName: seriesTitle,
        subtitle: '',
        filename: '',
        genre: mergedGenres || group.item.genre,
        description: seriesDescription,
      };
      entries.push({
        key: `series:${sKey}`,
        representative: group.item,
        displayTitle: seriesTitle,
        isSeries: true,
        episodeIds: episodes.map((ep) => ep.id),
        episodeCount: episodes.length,
        year: group.item.year,
        matchCandidate,
        searchHaystack: normalizeSearch(
          `${seriesTitle} ${mergedGenres} ${group.item.year || ''} ${seriesDescription || ''}`
        ),
      });
    }

    entries.sort((a, b) => a.displayTitle.localeCompare(b.displayTitle, 'fr'));
    return entries;
  }, [catalog]);

  const targetEntry = useMemo<CatalogThemeEntry | null>(() => {
    if (!targetMedia) return null;
    if (isSeriesCatalogEntry(targetMedia)) {
      const targetKey =
        normalizeSeriesKey(targetMedia.seriesName || extractSeriesBaseName(targetMedia)) ||
        targetMedia.id;
      return (
        videoEntries.find((entry) => entry.key === `series:${targetKey}`) || {
          key: `series:${targetKey}`,
          representative: targetMedia,
          displayTitle:
            targetMedia.seriesName || extractSeriesBaseName(targetMedia) || targetMedia.title,
          isSeries: true,
          episodeIds: [targetMedia.id],
          episodeCount: 1,
          year: targetMedia.year,
          matchCandidate: targetMedia,
          searchHaystack: '',
        }
      );
    }
    return (
      videoEntries.find((entry) => entry.key === `movie:${targetMedia.id}`) || {
        key: `movie:${targetMedia.id}`,
        representative: targetMedia,
        displayTitle: targetMedia.title,
        isSeries: false,
        episodeIds: [targetMedia.id],
        episodeCount: 1,
        year: targetMedia.year,
        matchCandidate: targetMedia,
        searchHaystack: '',
      }
    );
  }, [targetMedia, videoEntries]);

  const getEntryThemeStatus = (themeId: SeasonalThemeShelfId, entry: CatalogThemeEntry) => {
    const inclSet = new Set(seasonalInclusions[themeId] || []);
    const exclSet = new Set(seasonalExclusions[themeId] || []);
    const isExcluded = entry.episodeIds.some((id) => exclSet.has(id));
    const isManualIncluded = entry.episodeIds.some((id) => inclSet.has(id));
    const isAutoMatched = doesItemMatchSeasonalThemeAuto(
      themeId,
      entry.matchCandidate,
      entry.isSeries
    );
    const isInTheme = !isExcluded && (isManualIncluded || isAutoMatched);
    return { isExcluded, isManualIncluded, isAutoMatched, isInTheme };
  };

  const themeCounts = useMemo(() => {
    const counts: Record<string, { total: number; manual: number }> = {};
    for (const theme of SEASONAL_THEMES_META) {
      let total = 0;
      let manual = 0;
      const inclSet = new Set(seasonalInclusions[theme.id] || []);
      const exclSet = new Set(seasonalExclusions[theme.id] || []);
      for (const entry of videoEntries) {
        const isExcluded = entry.episodeIds.some((id) => exclSet.has(id));
        const isManualIncluded = entry.episodeIds.some((id) => inclSet.has(id));
        const isAutoMatched = doesItemMatchSeasonalThemeAuto(
          theme.id,
          entry.matchCandidate,
          entry.isSeries
        );
        if (!isExcluded && (isManualIncluded || isAutoMatched)) {
          total += 1;
        }
        if (!isExcluded && isManualIncluded) {
          manual += 1;
        }
      }
      counts[theme.id] = { total, manual };
    }
    return counts;
  }, [seasonalExclusions, seasonalInclusions, videoEntries]);

  const filteredThemeEntries = useMemo(() => {
    const tokens = normalizeSearch(searchQuery).split(/\s+/).filter(Boolean);
    const inclSet = new Set(seasonalInclusions[selectedThemeId] || []);
    const exclSet = new Set(seasonalExclusions[selectedThemeId] || []);

    return videoEntries
      .filter((entry) => {
        if (filterMode === 'movies' && entry.isSeries) return false;
        if (filterMode === 'series' && !entry.isSeries) return false;
        if (filterMode === 'in-theme') {
          const isExcluded = entry.episodeIds.some((id) => exclSet.has(id));
          const isManualIncluded = entry.episodeIds.some((id) => inclSet.has(id));
          const isAutoMatched = doesItemMatchSeasonalThemeAuto(
            selectedThemeId,
            entry.matchCandidate,
            entry.isSeries
          );
          if (isExcluded || (!isManualIncluded && !isAutoMatched)) return false;
        }
        if (tokens.length > 0 && !tokens.every((tok) => entry.searchHaystack.includes(tok))) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aIn =
          !a.episodeIds.some((id) => exclSet.has(id)) &&
          (a.episodeIds.some((id) => inclSet.has(id)) ||
            doesItemMatchSeasonalThemeAuto(selectedThemeId, a.matchCandidate, a.isSeries));
        const bIn =
          !b.episodeIds.some((id) => exclSet.has(id)) &&
          (b.episodeIds.some((id) => inclSet.has(id)) ||
            doesItemMatchSeasonalThemeAuto(selectedThemeId, b.matchCandidate, b.isSeries));
        if (aIn !== bIn) return aIn ? -1 : 1;
        return a.displayTitle.localeCompare(b.displayTitle, 'fr');
      });
  }, [
    filterMode,
    searchQuery,
    seasonalExclusions,
    seasonalInclusions,
    selectedThemeId,
    videoEntries,
  ]);

  if (!open) return null;

  const activeThemeMeta =
    SEASONAL_THEMES_META.find((t) => t.id === selectedThemeId) || SEASONAL_THEMES_META[0];
  const isItemPickerMode = Boolean(targetEntry && !browseAllMode);

  const handleToggleEntry = async (
    themeId: SeasonalThemeShelfId,
    entry: CatalogThemeEntry
  ) => {
    const status = getEntryThemeStatus(themeId, entry);
    const key = `${themeId}::${entry.key}`;
    setBusyKey(key);
    try {
      if (status.isExcluded) {
        // Restore & include so the title stays guaranteed in the theme
        await onToggleExclusion(themeId, entry.episodeIds, false);
        if (!status.isAutoMatched) {
          await onToggleInclusion(themeId, entry.episodeIds, true);
        }
      } else if (status.isManualIncluded) {
        await onToggleInclusion(themeId, entry.episodeIds, false);
        if (status.isAutoMatched) {
          await onToggleExclusion(themeId, entry.episodeIds, true);
        }
      } else if (status.isAutoMatched) {
        await onToggleExclusion(themeId, entry.episodeIds, true);
      } else {
        await onToggleInclusion(themeId, entry.episodeIds, true);
      }
    } finally {
      setBusyKey((prev) => (prev === key ? null : prev));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Ajouter au thème"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-white/12 bg-[#0D1119] text-[#F4F5F7] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#FB923C] shrink-0" />
              <h2 className="text-base sm:text-lg font-bold tracking-tight">
                {isItemPickerMode ? 'Ajouter au thème' : 'Dossiers thèmes saisonniers'}
              </h2>
            </div>
            <p className="text-xs text-[#9AA3B2]">
              Synchronisé sur le serveur pour les thèmes actifs et futurs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-9 h-9 rounded-xl border border-white/10 bg-[#171C28] flex items-center justify-center text-[#9AA3B2] hover:text-white hover:border-white/25 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {isItemPickerMode && targetEntry ? (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {/* Target media preview */}
            <div className="flex items-center gap-3.5 rounded-xl border border-white/[0.08] bg-[#11151E] p-3">
              <div className="w-12 h-[72px] rounded-lg overflow-hidden bg-[#171C28] border border-white/10 shrink-0">
                {targetEntry.representative.posterUrl || targetEntry.representative.backdropUrl ? (
                  <img
                    src={getFastCoverUrl(
                      targetEntry.representative.posterUrl ||
                        targetEntry.representative.backdropUrl,
                      'thumb'
                    )}
                    alt={targetEntry.displayTitle}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    {targetEntry.isSeries ? (
                      <Tv className="w-5 h-5 text-[#FB923C]" />
                    ) : (
                      <Film className="w-5 h-5 text-[#FB923C]" />
                    )}
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm sm:text-base font-semibold text-[#F4F5F7] truncate">
                  {targetEntry.displayTitle}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#9AA3B2]">
                  <span>
                    {targetEntry.isSeries
                      ? `Série · ${targetEntry.episodeCount} ép.`
                      : 'Film'}
                  </span>
                  {targetEntry.year ? <span>· {targetEntry.year}</span> : null}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[#D1D5DB]">
                Sélectionnez le ou les thèmes désirés :
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {SEASONAL_THEMES_META.map((theme) => {
                  const activeNow = isSeasonalThemeActive(theme.id);
                  const status = getEntryThemeStatus(theme.id, targetEntry);
                  const busy = busyKey === `${theme.id}::${targetEntry.key}`;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleEntry(theme.id, targetEntry)}
                      className={`group flex items-center gap-3 rounded-xl border p-2.5 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                        status.isInTheme
                          ? 'border-[#FB923C]/70 bg-[#FB923C]/[0.12]'
                          : 'border-white/10 bg-[#11151E] hover:border-white/25'
                      }`}
                    >
                      <div className="relative w-14 h-12 rounded-lg overflow-hidden bg-[#171C28] shrink-0 border border-white/10">
                        <img
                          src={theme.imageSrc}
                          alt={theme.label}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-sm font-semibold text-[#F4F5F7] truncate">
                          {theme.label}
                        </p>
                        <p className="text-[11px] text-[#9AA3B2] flex items-center gap-1">
                          <Calendar className="w-3 h-3 shrink-0" />
                          <span className="truncate">{theme.periodLabel}</span>
                        </p>
                        <p className="text-[11px]">
                          {status.isExcluded ? (
                            <span className="text-[#F87171]">Retiré manuellement</span>
                          ) : status.isManualIncluded ? (
                            <span className="text-[#FDBA74]">Ajouté (synchronisé)</span>
                          ) : status.isAutoMatched ? (
                            <span className="text-[#86EFAC]">Détecté automatiquement</span>
                          ) : activeNow ? (
                            <span className="text-[#9AA3B2]">Actif maintenant</span>
                          ) : (
                            <span className="text-[#9AA3B2]">Thème futur</span>
                          )}
                        </p>
                      </div>
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                          status.isInTheme
                            ? 'bg-[#FB923C] text-[#090B10]'
                            : status.isExcluded
                              ? 'bg-[#171C28] border border-white/15 text-[#FDBA74]'
                              : 'bg-[#171C28] border border-white/15 text-[#F4F5F7] group-hover:border-[#FB923C]/60'
                        }`}
                      >
                        {status.isInTheme ? (
                          <Check className="w-4 h-4 stroke-[2.75]" />
                        ) : status.isExcluded ? (
                          <RotateCcw className="w-3.5 h-3.5" />
                        ) : (
                          <Plus className="w-4 h-4" />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => setBrowseAllMode(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#FDBA74] hover:text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ajouter d’autres films ou séries au thème</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
              >
                Terminé
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Theme selector */}
            <div className="border-b border-white/[0.08] p-3.5 sm:px-5 space-y-3 bg-[#0A0E16]">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {SEASONAL_THEMES_META.map((theme) => {
                  const selected = theme.id === selectedThemeId;
                  const activeNow = isSeasonalThemeActive(theme.id);
                  const countInfo = themeCounts[theme.id] || { total: 0, manual: 0 };
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() => {
                        setSelectedThemeId(theme.id);
                        setVisibleLimit(MODAL_PAGE_SIZE);
                      }}
                      className={`relative rounded-xl border overflow-hidden text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#FB923C] ring-1 ring-[#FB923C]/60'
                          : 'border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="relative h-14 w-full bg-[#171C28]">
                        <img
                          src={theme.imageSrc}
                          alt={theme.label}
                          className="w-full h-full object-cover opacity-55"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#090B10] via-[#090B10]/55 to-transparent" />
                        <span
                          className={`absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${
                            activeNow
                              ? 'bg-[#22C55E]/90 text-[#090B10]'
                              : 'bg-[#090B10]/85 text-[#D1D5DB] border border-white/15'
                          }`}
                        >
                          {activeNow ? 'Actif' : 'Futur'}
                        </span>
                      </div>
                      <div className="p-2 bg-[#11151E] space-y-0.5">
                        <p className="text-xs font-semibold text-[#F4F5F7] truncate">
                          {theme.label}
                        </p>
                        <p className="text-[10px] text-[#9AA3B2] tabular-nums">
                          {theme.periodLabel} · {countInfo.total} titre{countInfo.total > 1 ? 's' : ''}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Search & filter controls */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-[#FB923C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setVisibleLimit(MODAL_PAGE_SIZE);
                    }}
                    placeholder={`Rechercher un film ou une série pour ${activeThemeMeta.label}…`}
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs sm:text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]/75"
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto playon-no-scrollbar">
                  {(
                    [
                      ['all', 'Tous'],
                      ['movies', 'Films'],
                      ['series', 'Séries'],
                      ['in-theme', 'Dans ce thème'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setFilterMode(mode);
                        setVisibleLimit(MODAL_PAGE_SIZE);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                        filterMode === mode
                          ? 'playon-btn-primary'
                          : 'bg-[#171C28] border border-white/10 text-[#9AA3B2] hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Catalog list */}
            <div className="flex-1 overflow-y-auto p-3.5 sm:px-5 space-y-2">
              {filteredThemeEntries.length === 0 ? (
                <div className="py-10 text-center text-xs sm:text-sm text-[#9AA3B2]">
                  Aucun film ou série trouvé pour ce filtre.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {filteredThemeEntries.slice(0, visibleLimit).map((entry) => {
                      const status = getEntryThemeStatus(selectedThemeId, entry);
                      const busy = busyKey === `${selectedThemeId}::${entry.key}`;
                      return (
                        <div
                          key={entry.key}
                          className={`flex items-center gap-2.5 rounded-xl border p-2 transition-colors ${
                            status.isInTheme
                              ? 'border-[#FB923C]/45 bg-[#FB923C]/[0.08]'
                              : 'border-white/[0.08] bg-[#11151E]'
                          }`}
                        >
                          <div className="w-10 h-[60px] rounded-lg overflow-hidden bg-[#171C28] border border-white/10 shrink-0">
                            {entry.representative.posterUrl ||
                            entry.representative.backdropUrl ? (
                              <img
                                src={getFastCoverUrl(
                                  entry.representative.posterUrl ||
                                    entry.representative.backdropUrl,
                                  'thumb'
                                )}
                                alt={entry.displayTitle}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center">
                                {entry.isSeries ? (
                                  <Tv className="w-4 h-4 text-[#FB923C]" />
                                ) : (
                                  <Film className="w-4 h-4 text-[#FB923C]" />
                                )}
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate">
                              {entry.displayTitle}
                            </p>
                            <p className="text-[11px] text-[#9AA3B2] truncate">
                              {entry.isSeries
                                ? `Série · ${entry.episodeCount} ép.`
                                : 'Film'}
                              {entry.year ? ` · ${entry.year}` : ''}
                            </p>
                            <p className="text-[10px]">
                              {status.isExcluded ? (
                                <span className="text-[#F87171]">Retiré du thème</span>
                              ) : status.isManualIncluded ? (
                                <span className="text-[#FDBA74]">Ajouté manuellement</span>
                              ) : status.isAutoMatched ? (
                                <span className="text-[#86EFAC]">Auto-détecté</span>
                              ) : (
                                <span className="text-[#6B7280]">Non inclus</span>
                              )}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleEntry(selectedThemeId, entry)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium shrink-0 cursor-pointer transition-colors disabled:opacity-60 ${
                              status.isInTheme
                                ? 'bg-[#FB923C]/20 border border-[#FB923C]/60 text-[#FDBA74] hover:bg-[#EF4444]/20 hover:border-[#EF4444]/60 hover:text-[#FCA5A5]'
                                : status.isExcluded
                                  ? 'bg-[#171C28] border border-white/15 text-[#86EFAC] hover:border-[#22C55E]'
                                  : 'bg-[#171C28] border border-white/15 text-[#F4F5F7] hover:border-[#FB923C]/70 hover:text-[#FDBA74]'
                            }`}
                          >
                            {status.isInTheme ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                <span>Ajouté</span>
                              </>
                            ) : status.isExcluded ? (
                              <>
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Réintégrer</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" />
                                <span>Ajouter</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {filteredThemeEntries.length > visibleLimit && (
                    <div className="flex justify-center pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setVisibleLimit((prev) =>
                            Math.min(filteredThemeEntries.length, prev + MODAL_PAGE_SIZE)
                          )
                        }
                        className="px-4 py-2 rounded-xl bg-[#11151E] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C]/50 cursor-pointer"
                      >
                        Afficher plus ({filteredThemeEntries.length - visibleLimit} restants)
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] px-4 py-3 sm:px-5 bg-[#0A0E16]">
              <span className="text-xs text-[#9AA3B2] tabular-nums">
                {activeThemeMeta.label} :{' '}
                <strong className="text-[#F4F5F7]">
                  {themeCounts[selectedThemeId]?.total || 0}
                </strong>{' '}
                titre{(themeCounts[selectedThemeId]?.total || 0) > 1 ? 's' : ''}
                {themeCounts[selectedThemeId]?.manual
                  ? ` (${themeCounts[selectedThemeId].manual} ajouté${themeCounts[selectedThemeId].manual > 1 ? 's' : ''} manuellement)`
                  : ''}
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
