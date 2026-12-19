import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellRing,
  Bookmark,
  Cast,
  Check,
  Download,
  Eye,
  Film,
  Folder,
  Layers,
  Lock,
  Music,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Tv,
} from 'lucide-react';
import type { FavoriteEntry, MediaItem, WatchlistEntry, WatchProgressEntry } from '../types/media';
import { FavoriteHeartIcon } from './FavoriteHeartIcon';
import {
  formatBytes,
  formatDuration,
  formatPlayerTime,
  formatSeriesEpisodeLabel,
  getFastCoverUrl,
  isMediaInFavorites,
  isMediaInWatchlist,
  isSeriesItemWatched,
  isWatchEntryCompleted,
} from '../utils/format';
import {
  getMediaFolderBreadcrumb,
  isSeriesCatalogEntry,
  type MediaCollectionGroup,
} from '../utils/mediaOrganization';
import { getContentFollowKey } from '../utils/contentFollow';

export function isSeriesMediaItem(item: MediaItem): boolean {
  return isSeriesCatalogEntry(item);
}

interface MediaDetailViewProps {
  media: MediaItem;
  initialSeasonNumber?: number;
  catalog: MediaItem[];
  vaultIdSet: Set<string>;
  downloadingIds: Record<string, number>;
  progressMap: Record<string, WatchProgressEntry>;
  watchlist?: WatchlistEntry[];
  favorites?: FavoriteEntry[];
  disableHistory: boolean;
  allowOfflineDownloads: boolean;
  canCastTv: boolean;
  isAdmin: boolean;
  onBack: () => void;
  onPlay: (item: MediaItem, options?: { trailer?: boolean; startFromBeginning?: boolean }) => void;
  onSelectMedia: (item: MediaItem, seasonNumber?: number) => void;
  onSaveToVault: (item: MediaItem) => void;
  onRemoveFromVault: (mediaId: string) => void;
  onEditMedia: (item: MediaItem) => void;
  collection?: MediaCollectionGroup | null;
  onOpenCollection?: (collectionId: string) => void;
  onOpenCast?: (item?: MediaItem) => void;
  onPrefetchMedia?: (mediaId: string) => void;
  onToggleWatched?: (item: MediaItem, isSeriesGroup?: boolean, explicitWatched?: boolean) => void;
  onToggleSeasonWatched?: (items: MediaItem[], explicitWatched: boolean) => void;
  onToggleWatchlist?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  onToggleFavorite?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  followedContentKeys?: Set<string>;
  onToggleFollow?: (item: MediaItem) => void;
}

export function MediaDetailView({
  media,
  initialSeasonNumber,
  catalog,
  vaultIdSet,
  downloadingIds,
  progressMap,
  watchlist = [],
  favorites = [],
  disableHistory,
  allowOfflineDownloads,
  canCastTv,
  isAdmin,
  onBack,
  onPlay,
  onSelectMedia,
  onSaveToVault,
  onRemoveFromVault,
  onEditMedia,
  collection,
  onOpenCollection,
  onOpenCast,
  onPrefetchMedia,
  onToggleWatched,
  onToggleSeasonWatched,
  onToggleWatchlist,
  onToggleFavorite,
  followedContentKeys = new Set(),
  onToggleFollow,
}: MediaDetailViewProps) {
  const isSeries = isSeriesMediaItem(media);

  const seriesEpisodes = useMemo(() => {
    if (!isSeries) return [];
    const stripTitle = (raw: string) =>
      raw
        .replace(/\bS\d{1,2}\s*[·.\-]?\s*E\d{1,3}\b.*$/i, '')
        .replace(/\b(?:Saison|Season)\s*\d{1,2}\b.*$/i, '')
        .replace(/\b(?:[ÉE]pisode|Episode)\s*\d{1,3}\b.*$/i, '')
        .replace(/[\s·.\-–—]+$/g, '')
        .trim()
        .toLowerCase();
    const normalizedSeries = (media.seriesName || '').trim().toLowerCase() || stripTitle(media.title || '');
    const matched = catalog.filter((item) => {
      if (!isSeriesMediaItem(item)) return false;
      if (normalizedSeries) {
        const candSeries = (item.seriesName || '').trim().toLowerCase() || stripTitle(item.title || '');
        return candSeries === normalizedSeries;
      }
      return item.id === media.id;
    });
    const list = matched.length > 0 ? matched : [media];
    return [...list].sort((a, b) => {
      const sa = a.seasonNumber || 1;
      const sb = b.seasonNumber || 1;
      if (sa !== sb) return sa - sb;
      const ea = a.episodeNumber || 0;
      const eb = b.episodeNumber || 0;
      if (ea !== eb) return ea - eb;
      return a.title.localeCompare(b.title);
    });
  }, [catalog, isSeries, media]);

  const availableSeasons = useMemo(() => {
    if (!isSeries) return [];
    const set = new Set<number>();
    for (const ep of seriesEpisodes) {
      set.add(ep.seasonNumber || 1);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [isSeries, seriesEpisodes]);

  const resolvedDefaultSeason =
    initialSeasonNumber ?? media.seasonNumber ?? availableSeasons[0] ?? 1;

  const [selectedSeason, setSelectedSeason] = useState<number>(resolvedDefaultSeason);

  useEffect(() => {
    setSelectedSeason(initialSeasonNumber ?? media.seasonNumber ?? availableSeasons[0] ?? 1);
  }, [media.id, initialSeasonNumber, media.seasonNumber, availableSeasons]);

  const seasonEpisodes = useMemo(() => {
    if (!isSeries) return [];
    return seriesEpisodes.filter((ep) => (ep.seasonNumber || 1) === selectedSeason);
  }, [isSeries, selectedSeason, seriesEpisodes]);

  // Primary episode for the Series hero CTA: current media if in this season, else latest with progress, else first of season
  const primaryEpisode = useMemo(() => {
    if (!isSeries) return media;
    if ((media.seasonNumber || 1) === selectedSeason && seasonEpisodes.some((e) => e.id === media.id)) {
      return media;
    }
    if (!disableHistory) {
      const inProgress = seasonEpisodes
        .filter((e) => (progressMap[e.id]?.positionSec || 0) > 2)
        .sort(
          (a, b) =>
            (progressMap[b.id]?.updatedAt || 0) - (progressMap[a.id]?.updatedAt || 0)
        );
      if (inProgress.length > 0) return inProgress[0];
    }
    return seasonEpisodes[0] || media;
  }, [disableHistory, isSeries, media, progressMap, seasonEpisodes, selectedSeason]);

  const primaryItem = isSeries ? primaryEpisode : media;

  useEffect(() => {
    if (onPrefetchMedia && primaryItem?.id) {
      onPrefetchMedia(primaryItem.id);
    }
  }, [onPrefetchMedia, primaryItem?.id]);

  const savedSec = disableHistory ? 0 : progressMap[primaryItem.id]?.positionSec || 0;
  const primaryDuration =
    primaryItem.durationSec || (disableHistory ? 0 : progressMap[primaryItem.id]?.durationSec || 0);
  const progressPct =
    primaryDuration > 0 && savedSec > 0
      ? Math.min(100, Math.max(2, Math.round((savedSec / primaryDuration) * 100)))
      : 0;
  const isPrimaryWatched = isWatchEntryCompleted(progressMap[primaryItem.id], primaryDuration);
  const isHeroWatched = isSeries
    ? isSeriesItemWatched(catalog, media, progressMap)
    : isPrimaryWatched;
  const isInWatchlist = isMediaInWatchlist(watchlist, media, isSeries);
  const isInFavorites = isMediaInFavorites(favorites, media, isSeries);
  const contentFollowKey = getContentFollowKey(media);
  const isFollowing = Boolean(contentFollowKey && followedContentKeys.has(contentFollowKey));
  const hasResume = savedSec > 2 && !isPrimaryWatched;

  const inVault = vaultIdSet.has(primaryItem.id);
  const dlProgress = downloadingIds[primaryItem.id];
  const heroImage = media.backdropUrl || media.posterUrl || primaryItem.backdropUrl || primaryItem.posterUrl;
  const posterImage = media.posterUrl || media.backdropUrl;
  const displayTitle = isSeries ? media.seriesName || media.title : media.title;

  const folderBreadcrumb = isAdmin ? getMediaFolderBreadcrumb(primaryItem) : '';

  const relatedItems = useMemo(() => {
    if (isSeries) return [];
    return catalog
      .filter((item) => item.id !== media.id && !isSeriesMediaItem(item) && item.category === media.category)
      .slice(0, 8);
  }, [catalog, isSeries, media.category, media.id]);

  return (
    <div className="space-y-8">
      {/* Top Return Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#11151E] border border-white/10 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Retour au catalogue</span>
        </button>

      </div>

      {/* Hero Detail Card */}
      <section className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-[#11151E]">
        <div className="relative min-h-[260px] sm:min-h-[300px]">
          {heroImage ? (
            <img
              src={getFastCoverUrl(heroImage, 'hero')}
              alt={displayTitle}
              decoding="async"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-35"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-[#1B2232] via-[#11151E] to-[#090B10]" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#090B10] via-[#090B10]/80 to-[#090B10]/45" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#090B10]/95 via-[#090B10]/70 to-transparent" />

          <div className="relative z-10 p-4 sm:p-6 flex flex-col md:flex-row gap-5 md:gap-6 items-start">
            {/* Poster */}
            <div className="group/card relative w-28 sm:w-36 md:w-40 aspect-[2/3] rounded-xl overflow-hidden bg-[#151923] border border-white/10 shadow-2xl shrink-0">
              {posterImage ? (
                <img
                  src={getFastCoverUrl(posterImage, 'hero')}
                  alt={displayTitle}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                  {media.mediaKind === 'audio' ? (
                    <Music className="w-10 h-10 text-[#FB923C]" />
                  ) : (
                    <Film className="w-10 h-10 text-[#FB923C]" />
                  )}
                </div>
              )}

              {onToggleWatchlist && (
                <button
                  type="button"
                  onClick={() => onToggleWatchlist(media, isSeries)}
                  aria-label={
                    isInWatchlist
                      ? `Retirer ${displayTitle} de À visionner prochainement`
                      : `Ajouter ${displayTitle} à visionner prochainement`
                  }
                  title={
                    isInWatchlist
                      ? 'Dans À visionner prochainement (cliquer pour retirer)'
                      : 'Ajouter à visionner prochainement'
                  }
                  className={`absolute top-2 left-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                    isInWatchlist
                      ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md'
                      : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C]'
                  }`}
                >
                  {isInWatchlist ? (
                    <Bookmark className="w-3.5 h-3.5 fill-current" />
                  ) : (
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                  )}
                </button>
              )}

              {onToggleWatched && (
                <button
                  type="button"
                  onClick={() => onToggleWatched(media, isSeries)}
                  aria-label={
                    isHeroWatched
                      ? `Vu : marquer ${displayTitle} comme non vu`
                      : `Non vu : marquer ${displayTitle} comme vu`
                  }
                  title={
                    isHeroWatched
                      ? 'Vu · cliquer pour marquer non vu'
                      : 'Non vu · cliquer pour marquer comme vu'
                  }
                  className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-all active:scale-95 cursor-pointer ${
                    isHeroWatched
                      ? 'opacity-100 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)] hover:brightness-110'
                      : 'opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 bg-[#090B10]/85 border-white/80 text-white hover:bg-[#22C55E] hover:border-white'
                  }`}
                >
                  {isHeroWatched ? (
                    <Check className="w-4 h-4 stroke-[3.25]" />
                  ) : (
                    <Eye className="w-4 h-4 stroke-[2.5]" />
                  )}
                </button>
              )}

              {onToggleFavorite && (
                <button
                  type="button"
                  onClick={() => onToggleFavorite(media, isSeries)}
                  aria-label={
                    isInFavorites
                      ? `Retirer ${displayTitle} des Favoris`
                      : `Ajouter ${displayTitle} aux Favoris`
                  }
                  title={
                    isInFavorites ? 'Dans vos Favoris (cliquer pour retirer)' : 'Ajouter aux Favoris'
                  }
                  className={`absolute bottom-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                    isInFavorites
                      ? 'bg-[#FB7185] border-[#FECDD3] text-white shadow-md'
                      : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB7185] hover:text-[#FB7185]'
                  }`}
                >
                  <FavoriteHeartIcon active={isInFavorites} className="w-4 h-4" />
                </button>
              )}

              {onToggleFollow && contentFollowKey && (
                <button
                  type="button"
                  onClick={() => onToggleFollow(media)}
                  aria-label={
                    isFollowing
                      ? `Ne plus suivre ${displayTitle}`
                      : `Suivre ${displayTitle} et recevoir les nouveautés`
                  }
                  title={
                    isFollowing ? 'Notifications activées' : 'Suivre et recevoir les nouveautés'
                  }
                  className={`absolute bottom-2 left-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                    isFollowing
                      ? 'bg-[#FB923C] border-[#FDBA74] text-[#090B10] shadow-md'
                      : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FDBA74]'
                  }`}
                >
                  {isFollowing ? (
                    <BellRing className="w-3.5 h-3.5" />
                  ) : (
                    <Bell className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>

            {/* Metadata & Actions */}
            <div className="flex-1 min-w-0 space-y-4">
              <div className="space-y-1.5">
                <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#F4F5F7] text-balance leading-tight">
                  {displayTitle}
                </h1>

                {!isSeries && media.subtitle && (
                  <p className="text-sm text-[#D1D5DB]/85">{media.subtitle}</p>
                )}

                {isSeries && (
                  <p className="text-sm font-medium text-[#FDBA74]">
                    {formatSeriesEpisodeLabel({
                      seasonNumber: selectedSeason,
                      episodeNumber: primaryItem.episodeNumber,
                    }) || `Saison ${selectedSeason}`}
                    {primaryItem.title && primaryItem.title !== displayTitle
                      ? ` — ${primaryItem.title}`
                      : ''}
                  </p>
                )}
              </div>

              {media.description && (
                <p className="text-sm text-[#D1D5DB] leading-relaxed max-w-2xl">
                  {media.description}
                </p>
              )}

              {media.actors && media.actors.length > 0 && (
                <p className="text-xs sm:text-sm text-[#9AA3B2] max-w-2xl">
                  <span className="text-[#F4F5F7] font-medium">Distribution : </span>
                  {media.actors.join(', ')}
                </p>
              )}

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-[#9AA3B2] tabular-nums">
                  <span>{formatBytes(primaryItem.sizeBytes)}</span>
                  {folderBreadcrumb && (
                    <span className="inline-flex items-center gap-1 text-[#D1D5DB]">
                      <Folder className="w-3.5 h-3.5 text-[#FB923C]" />
                      {folderBreadcrumb}
                    </span>
                  )}
                  {primaryItem.sourceLabel && (
                    <span className="text-[#9AA3B2]">· {primaryItem.sourceLabel}</span>
                  )}
                </div>
              )}

              {/* Saved Progress Bar */}
              {hasResume && (
                <div className="max-w-md space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-[#9AA3B2] tabular-nums">
                    <span>Reprise enregistrée à {formatPlayerTime(savedSec)}</span>
                    {primaryDuration > 0 && <span>{progressPct}%</span>}
                  </div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full playon-gradient-bar"
                      style={{ width: `${progressPct || 12}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Primary & Secondary Action Buttons */}
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onPlay(primaryItem, {
                      trailer: false,
                      startFromBeginning: isPrimaryWatched,
                    })
                  }
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl playon-btn-primary text-xs sm:text-sm cursor-pointer min-h-[44px]"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>
                    {hasResume
                      ? isSeries
                        ? `Reprendre S${selectedSeason}·E${primaryItem.episodeNumber || 1} (${formatPlayerTime(savedSec)})`
                        : `Reprendre à ${formatPlayerTime(savedSec)}`
                      : isSeries
                        ? `Lire Saison ${selectedSeason}${primaryItem.episodeNumber ? ` · Ép. ${primaryItem.episodeNumber}` : ''}`
                        : isPrimaryWatched
                          ? 'Lire à nouveau'
                          : 'Lire maintenant'}
                  </span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => onEditMedia(primaryItem)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-[#FB923C]/45 text-xs sm:text-sm font-medium text-[#FDBA74] hover:bg-[#FB923C]/10 hover:border-[#FB923C]/70 transition-colors cursor-pointer min-h-[44px]"
                  >
                    <Pencil className="w-4 h-4" />
                    <span>Modifier</span>
                  </button>
                )}

                {hasResume && (
                  <button
                    type="button"
                    onClick={() => onPlay(primaryItem, { startFromBeginning: true })}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 transition-colors cursor-pointer min-h-[44px]"
                  >
                    <RotateCcw className="w-4 h-4 text-[#FB923C]" />
                    <span>Recommencer</span>
                  </button>
                )}

                {onToggleWatchlist && (
                  <button
                    type="button"
                    onClick={() => onToggleWatchlist(media, isSeries)}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-medium transition-colors cursor-pointer min-h-[44px] ${
                      isInWatchlist
                        ? 'bg-[#FB923C]/15 border-[#FB923C]/55 text-[#FDBA74] hover:bg-[#FB923C]/25'
                        : 'bg-[#171C28] border-white/15 text-[#F4F5F7] hover:border-[#FB923C]/50'
                    }`}
                  >
                    {isInWatchlist ? (
                      <>
                        <Bookmark className="w-4 h-4 text-[#FB923C] fill-current" />
                        <span>À visionner prochainement</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4 text-[#FB923C]" />
                        <span>À visionner</span>
                      </>
                    )}
                  </button>
                )}

                {onToggleFavorite && (
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(media, isSeries)}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-medium transition-colors cursor-pointer min-h-[44px] ${
                      isInFavorites
                        ? 'bg-[#FB7185]/15 border-[#FB7185]/55 text-[#FDA4AF] hover:bg-[#FB7185]/25'
                        : 'bg-[#171C28] border-white/15 text-[#F4F5F7] hover:border-[#FB7185]/50'
                    }`}
                  >
                    <FavoriteHeartIcon active={isInFavorites} className="w-4 h-4 text-[#FB7185]" />
                    <span>{isInFavorites ? 'Favori' : 'Ajouter aux favoris'}</span>
                  </button>
                )}

                {onToggleWatched && (
                  <button
                    type="button"
                    onClick={() => onToggleWatched(media, isSeries)}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-medium transition-colors cursor-pointer min-h-[44px] ${
                      isHeroWatched
                        ? 'bg-[#22C55E]/15 border-[#22C55E]/50 text-[#22C55E] hover:bg-[#22C55E]/25'
                        : 'bg-[#171C28] border-white/15 text-[#F4F5F7] hover:border-[#22C55E]/55'
                    }`}
                  >
                    <Check className="w-4 h-4" />
                    <span>{isHeroWatched ? 'Vu (retirer)' : 'Marquer comme vu'}</span>
                  </button>
                )}

                {primaryItem.trailerUrl && (
                  <button
                    type="button"
                    onClick={() => onPlay(primaryItem, { trailer: true })}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 transition-colors cursor-pointer min-h-[44px]"
                  >
                    <Film className="w-4 h-4 text-[#FB923C]" />
                    <span>Bande-annonce</span>
                  </button>
                )}

                {collection && onOpenCollection && (
                  <button
                    type="button"
                    onClick={() => onOpenCollection(collection.id)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-[#FB923C]/40 text-xs sm:text-sm font-medium text-[#FDBA74] hover:border-[#FB923C] transition-colors cursor-pointer min-h-[44px]"
                  >
                    <Layers className="w-4 h-4 text-[#FB923C]" />
                    <span>
                      Saga · {collection.title} ({collection.movies.length})
                    </span>
                  </button>
                )}

                {canCastTv && onOpenCast && (
                  <button
                    type="button"
                    onClick={() => onOpenCast(primaryItem)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 transition-colors cursor-pointer min-h-[44px]"
                  >
                    <Cast className="w-4 h-4 text-[#FB923C]" />
                    <span>Diffuser sur TV</span>
                  </button>
                )}

                {!isSeries && (inVault || allowOfflineDownloads) && (
                  inVault ? (
                    <button
                      type="button"
                      onClick={() => onRemoveFromVault(primaryItem.id)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-[#22C55E]/40 text-xs sm:text-sm font-medium text-[#22C55E] hover:text-[#EF4444] transition-colors cursor-pointer min-h-[44px]"
                    >
                      <Lock className="w-4 h-4" />
                      <span>Dans le coffre App</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={dlProgress !== undefined}
                      onClick={() => onSaveToVault(primaryItem)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 transition-colors cursor-pointer disabled:opacity-50 min-h-[44px]"
                    >
                      <Download className="w-4 h-4 text-[#FB923C]" />
                      <span>
                        {dlProgress !== undefined ? `Téléchargement ${dlProgress}%` : 'Télécharger (App)'}
                      </span>
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* All Available Saga / Collection Movies */}
      {!isSeries && collection && collection.movies.length > 1 && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-2.5">
            <div className="flex items-center gap-2.5">
              <Layers className="w-5 h-5 text-[#FB923C]" />
              <h2 className="text-lg sm:text-xl font-bold text-[#F4F5F7]">
                Tous les films {collection.title} disponibles
              </h2>
              <span className="text-xs font-mono tabular-nums text-[#FDBA74]">
                {collection.movies.length}
              </span>
            </div>

            {onOpenCollection && (
              <button
                type="button"
                onClick={() => onOpenCollection(collection.id)}
                className="text-xs font-medium text-[#9AA3B2] hover:text-[#FB923C] transition-colors cursor-pointer"
              >
                Vue complète de la saga →
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3">
            {collection.movies.map((sagaMovie, idx) => {
              const cover = sagaMovie.posterUrl || sagaMovie.backdropUrl;
              const isCurrent = sagaMovie.id === media.id;
              const sagaWatched = isWatchEntryCompleted(
                progressMap[sagaMovie.id],
                sagaMovie.durationSec
              );
              const sagaWatchlist = isMediaInWatchlist(watchlist, sagaMovie, false);
              const sagaFavorite = isMediaInFavorites(favorites, sagaMovie, false);

              return (
                <div key={`saga-movie-${sagaMovie.id}`} className="group/card relative space-y-2">
                  <div
                    className={`relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border transition-colors ${
                      isCurrent
                        ? 'border-[#FB923C] ring-2 ring-[#FB923C]/40'
                        : 'border-white/[0.08] group-hover/card:border-[#FB923C]/55'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectMedia(sagaMovie, sagaMovie.seasonNumber)}
                      aria-label={`Ouvrir ${sagaMovie.title}`}
                      className="block w-full h-full cursor-pointer focus-visible:outline-none"
                    >
                      {cover ? (
                        <img
                          src={getFastCoverUrl(cover, 'thumb')}
                          alt={sagaMovie.title}
                          width={360}
                          height={540}
                          loading={idx < 6 ? 'eager' : 'lazy'}
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                          <Film className="w-8 h-8 text-[#FB923C]" />
                        </div>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlay(sagaMovie, { trailer: false });
                      }}
                      aria-label={`Lire ${sagaMovie.title}`}
                      title={`Lire ${sagaMovie.title}`}
                      className="absolute bottom-2 left-2 z-10 w-8 h-8 rounded-full playon-btn-primary flex items-center justify-center shadow-lg opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    </button>

                    {isCurrent && (
                      <span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 z-10 px-1.5 py-0.5 rounded bg-[#090B10]/85 border border-[#FB923C]/60 text-[10px] font-semibold text-[#FDBA74] group-hover/card:opacity-0 transition-opacity">
                        Sélectionné
                      </span>
                    )}

                    {onToggleWatchlist && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatchlist(sagaMovie, false);
                        }}
                        aria-label={
                          sagaWatchlist
                            ? `Retirer ${sagaMovie.title} de À visionner prochainement`
                            : `Ajouter ${sagaMovie.title} à visionner prochainement`
                        }
                        className={`absolute top-2 left-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                          sagaWatchlist
                            ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md'
                            : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C]'
                        }`}
                      >
                        {sagaWatchlist ? (
                          <Bookmark className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Plus className="w-4 h-4 stroke-[2.5]" />
                        )}
                      </button>
                    )}

                    {onToggleWatched && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatched(sagaMovie, false);
                        }}
                        aria-label={
                          sagaWatched
                            ? `Vu : marquer ${sagaMovie.title} comme non vu`
                            : `Non vu : marquer ${sagaMovie.title} comme vu`
                        }
                        title={
                          sagaWatched
                            ? 'Vu · cliquer pour marquer non vu'
                            : 'Non vu · cliquer pour marquer comme vu'
                        }
                        className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-all active:scale-95 cursor-pointer ${
                          sagaWatched
                            ? 'opacity-100 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)] hover:brightness-110'
                            : 'opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 bg-[#090B10]/85 border-white/80 text-white hover:bg-[#22C55E] hover:border-white'
                        }`}
                      >
                        {sagaWatched ? (
                          <Check className="w-4 h-4 stroke-[3.25]" />
                        ) : (
                          <Eye className="w-4 h-4 stroke-[2.5]" />
                        )}
                      </button>
                    )}

                    {onToggleFavorite && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(sagaMovie, false);
                        }}
                        aria-label={
                          sagaFavorite
                            ? `Retirer ${sagaMovie.title} des Favoris`
                            : `Ajouter ${sagaMovie.title} aux Favoris`
                        }
                        title={
                          sagaFavorite
                            ? 'Dans vos Favoris (cliquer pour retirer)'
                            : 'Ajouter aux Favoris'
                        }
                        className={`absolute bottom-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                          sagaFavorite
                            ? 'bg-[#FB7185] border-[#FECDD3] text-white shadow-md'
                            : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB7185] hover:text-[#FB7185]'
                        }`}
                      >
                        <FavoriteHeartIcon active={sagaFavorite} className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectMedia(sagaMovie, sagaMovie.seasonNumber)}
                    className="w-full text-left px-0.5 cursor-pointer focus-visible:outline-none"
                  >
                    <p
                      className={`text-xs font-semibold truncate ${
                        isCurrent
                          ? 'text-[#FDBA74]'
                          : 'text-[#F4F5F7] group-hover/card:text-[#FB923C]'
                      }`}
                    >
                      {sagaMovie.title}
                    </p>
                    <p className="text-[11px] text-[#9AA3B2] tabular-nums">{sagaMovie.year}</p>
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Series Seasons & Episodes Section */}
      {isSeries && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Tv className="w-5 h-5 text-[#FB923C]" />
              <h2 className="text-lg sm:text-xl font-bold text-[#F4F5F7]">
                Saisons &amp; Épisodes
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {availableSeasons.map((seasonNum) => {
                const active = seasonNum === selectedSeason;
                return (
                  <button
                    key={seasonNum}
                    type="button"
                    onClick={() => setSelectedSeason(seasonNum)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer min-h-[40px] ${
                      active
                        ? 'playon-btn-primary'
                        : 'bg-[#11151E] border border-white/[0.08] text-[#9AA3B2] hover:text-[#F4F5F7]'
                    }`}
                  >
                    Saison {seasonNum}
                  </button>
                );
              })}
              {onToggleSeasonWatched && seasonEpisodes.length > 0 && (() => {
                const isSelectedSeasonWatched =
                  !disableHistory &&
                  seasonEpisodes.every((ep) =>
                    isWatchEntryCompleted(
                      progressMap[ep.id],
                      ep.durationSec || (disableHistory ? 0 : progressMap[ep.id]?.durationSec || 0)
                    )
                  );
                return (
                  <button
                    type="button"
                    onClick={() => onToggleSeasonWatched(seasonEpisodes, !isSelectedSeasonWatched)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer min-h-[40px] ${
                      isSelectedSeasonWatched
                        ? 'bg-[#22C55E]/15 border-[#22C55E]/50 text-[#22C55E] hover:bg-[#22C55E]/25'
                        : 'bg-[#171C28] border-white/15 text-[#F4F5F7] hover:border-[#22C55E]/55'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {isSelectedSeasonWatched
                        ? `Saison ${selectedSeason} vue (retirer)`
                        : `Marquer la saison ${selectedSeason} vue`}
                    </span>
                  </button>
                );
              })()}
            </div>
          </div>

          <div className="space-y-3">
            {seasonEpisodes.map((ep, idx) => {
              const epSaved = disableHistory ? 0 : progressMap[ep.id]?.positionSec || 0;
              const epDuration =
                ep.durationSec || (disableHistory ? 0 : progressMap[ep.id]?.durationSec || 0);
              const epPct =
                epDuration > 0 && epSaved > 0
                  ? Math.min(100, Math.max(3, Math.round((epSaved / epDuration) * 100)))
                  : 0;
              const epWatched = isWatchEntryCompleted(progressMap[ep.id], epDuration);
              const isCurrent = ep.id === media.id;
              const epInVault = vaultIdSet.has(ep.id);
              const epDl = downloadingIds[ep.id];
              const thumb = ep.backdropUrl || ep.posterUrl || media.backdropUrl || media.posterUrl;

              return (
                <div
                  key={ep.id}
                  className={`group rounded-2xl bg-[#11151E] border transition-colors p-3 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-4 ${
                    isCurrent
                      ? 'border-[#FB923C]/55 bg-[#151A26]'
                      : 'border-white/[0.08] hover:border-white/20'
                  }`}
                >
                  <div className="relative w-full sm:w-32 md:w-36 aspect-video rounded-xl overflow-hidden bg-[#171C28] shrink-0 group/thumb">
                    <button
                      type="button"
                      onClick={() => onPlay(ep, { trailer: false })}
                      className="block w-full h-full cursor-pointer"
                      aria-label={`Lire ${ep.title}`}
                    >
                      {thumb ? (
                        <img
                          src={getFastCoverUrl(thumb, 'thumb')}
                          alt={ep.title}
                          width={320}
                          height={180}
                          loading={idx < 6 ? 'eager' : 'lazy'}
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                          <Play className="w-7 h-7 text-[#FB923C]" />
                        </div>
                      )}
                      <div className="pointer-events-none absolute inset-0 bg-black/40 opacity-0 group-hover/thumb:opacity-100 transition-opacity flex items-center justify-center">
                        <span className="w-9 h-9 rounded-full playon-btn-primary flex items-center justify-center shadow-lg">
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </span>
                      </div>
                      {epPct > 0 && !epWatched && (
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/20">
                          <div className="h-full playon-gradient-bar" style={{ width: `${epPct}%` }} />
                        </div>
                      )}
                    </button>

                    {onToggleWatched && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatched(ep, false);
                        }}
                        aria-label={
                          epWatched
                            ? `Vu : marquer ${ep.title} comme non vu`
                            : `Non vu : marquer ${ep.title} comme vu`
                        }
                        title={
                          epWatched
                            ? 'Vu · cliquer pour marquer non vu'
                            : 'Non vu · cliquer pour marquer comme vu'
                        }
                        className={`absolute top-2 right-2 z-20 w-7 h-7 rounded-full inline-flex items-center justify-center border-2 transition-all active:scale-95 cursor-pointer ${
                          epWatched
                            ? 'opacity-100 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)] hover:brightness-110'
                            : 'opacity-0 group-hover/thumb:opacity-100 focus-visible:opacity-100 bg-[#090B10]/85 border-white/80 text-white hover:bg-[#22C55E] hover:border-white'
                        }`}
                      >
                        {epWatched ? (
                          <Check className="w-3.5 h-3.5 stroke-[3.25]" />
                        ) : (
                          <Eye className="w-3.5 h-3.5 stroke-[2.5]" />
                        )}
                      </button>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-[#090B10] border border-white/10 text-[11px] font-mono text-[#FDBA74] tabular-nums">
                        {ep.episodeNumber ? `Épisode ${ep.episodeNumber}` : `Saison ${selectedSeason}`}
                      </span>
                      {epWatched && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#22C55E]">
                          <Check className="w-3.5 h-3.5" />
                          <span>Vu</span>
                        </span>
                      )}
                      {epDuration > 0 && (
                        <span className="text-[11px] font-mono text-[#9AA3B2] tabular-nums">
                          {formatDuration(epDuration)}
                        </span>
                      )}
                      {ep.resolution && (
                        <span className="text-[11px] font-mono text-[#9AA3B2]">
                          · {ep.resolution}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onPlay(ep, { trailer: false })}
                      className="text-left text-sm sm:text-base font-semibold text-[#F4F5F7] hover:text-[#FB923C] transition-colors cursor-pointer block truncate w-full"
                    >
                      {ep.title}
                    </button>

                    {ep.description && (
                      <p className="text-xs text-[#9AA3B2] line-clamp-2 leading-relaxed">
                        {ep.description}
                      </p>
                    )}

                    {epSaved > 2 && !epWatched && (
                      <p className="text-[11px] font-mono text-[#FDBA74] tabular-nums">
                        Reprise à {formatPlayerTime(epSaved)}
                      </p>
                    )}
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onPlay(ep, {
                          trailer: false,
                          startFromBeginning: epWatched,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>{epSaved > 2 && !epWatched ? 'Reprendre' : 'Lire'}</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      {onToggleWatched && (
                        <button
                          type="button"
                          onClick={() => onToggleWatched(ep, false)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                            epWatched
                              ? 'bg-[#22C55E]/15 border-[#22C55E]/40 text-[#22C55E] hover:bg-[#22C55E]/25'
                              : 'bg-[#090B10] border-white/10 text-[#D1D5DB] hover:border-[#22C55E]'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                          <span>{epWatched ? 'Vu' : 'Marquer vu'}</span>
                        </button>
                      )}

                      {epInVault ? (
                        <button
                          type="button"
                          onClick={() => onRemoveFromVault(ep.id)}
                          title="Retirer du coffre hors-ligne"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#090B10] text-[11px] text-[#22C55E] hover:text-[#EF4444] cursor-pointer"
                        >
                          <Lock className="w-3 h-3" />
                          <span>Hors-ligne</span>
                        </button>
                      ) : allowOfflineDownloads ? (
                        <button
                          type="button"
                          disabled={epDl !== undefined}
                          onClick={() => onSaveToVault(ep)}
                          title="Télécharger pour lecture hors-ligne"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/10 text-[11px] text-[#D1D5DB] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" />
                          <span>{epDl !== undefined ? `${epDl}%` : 'Coffre'}</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Related Movies / Media */}
      {!isSeries && relatedItems.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-bold text-[#F4F5F7]">
            À découvrir dans {media.category}
          </h2>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3">
            {relatedItems.map((item, idx) => {
              const cover = item.posterUrl || item.backdropUrl;
              const relWatched = isWatchEntryCompleted(progressMap[item.id], item.durationSec);
              const relWatchlist = isMediaInWatchlist(watchlist, item, false);
              const relFavorite = isMediaInFavorites(favorites, item, false);
              return (
                <div key={item.id} className="group/card relative space-y-2">
                  <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/55 transition-colors">
                    <button
                      type="button"
                      onClick={() => onSelectMedia(item, item.seasonNumber)}
                      aria-label={`Ouvrir ${item.title}`}
                      className="block w-full h-full cursor-pointer focus-visible:outline-none"
                    >
                      {cover ? (
                        <img
                          src={getFastCoverUrl(cover, 'thumb')}
                          alt={item.title}
                          width={360}
                          height={540}
                          loading={idx < 6 ? 'eager' : 'lazy'}
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                          <Film className="w-8 h-8 text-[#FB923C]" />
                        </div>
                      )}
                    </button>

                    {onToggleWatchlist && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatchlist(item, false);
                        }}
                        aria-label={
                          relWatchlist
                            ? `Retirer ${item.title} de À visionner prochainement`
                            : `Ajouter ${item.title} à visionner prochainement`
                        }
                        className={`absolute top-2 left-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                          relWatchlist
                            ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md'
                            : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C]'
                        }`}
                      >
                        {relWatchlist ? (
                          <Bookmark className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Plus className="w-4 h-4 stroke-[2.5]" />
                        )}
                      </button>
                    )}

                    {onToggleWatched && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatched(item, false);
                        }}
                        aria-label={
                          relWatched
                            ? `Vu : marquer ${item.title} comme non vu`
                            : `Non vu : marquer ${item.title} comme vu`
                        }
                        title={
                          relWatched
                            ? 'Vu · cliquer pour marquer non vu'
                            : 'Non vu · cliquer pour marquer comme vu'
                        }
                        className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-all active:scale-95 cursor-pointer ${
                          relWatched
                            ? 'opacity-100 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)] hover:brightness-110'
                            : 'opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 bg-[#090B10]/85 border-white/80 text-white hover:bg-[#22C55E] hover:border-white'
                        }`}
                      >
                        {relWatched ? (
                          <Check className="w-4 h-4 stroke-[3.25]" />
                        ) : (
                          <Eye className="w-4 h-4 stroke-[2.5]" />
                        )}
                      </button>
                    )}

                    {onToggleFavorite && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(item, false);
                        }}
                        aria-label={
                          relFavorite
                            ? `Retirer ${item.title} des Favoris`
                            : `Ajouter ${item.title} aux Favoris`
                        }
                        title={
                          relFavorite
                            ? 'Dans vos Favoris (cliquer pour retirer)'
                            : 'Ajouter aux Favoris'
                        }
                        className={`absolute bottom-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                          relFavorite
                            ? 'bg-[#FB7185] border-[#FECDD3] text-white shadow-md'
                            : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB7185] hover:text-[#FB7185]'
                        }`}
                      >
                        <FavoriteHeartIcon active={relFavorite} className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectMedia(item, item.seasonNumber)}
                    className="w-full text-left px-0.5 cursor-pointer focus-visible:outline-none"
                  >
                    <p className="text-xs font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C]">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-[#9AA3B2] tabular-nums">{item.year}</p>
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
