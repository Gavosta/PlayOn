import { memo, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Film,
  Lock,
  Music,
  BellRing,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  FavoriteEntry,
  MediaCategory,
  LibraryNotification,
  MediaItem,
  SeasonalExclusionsMap,
  WatchlistEntry,
  WatchProgressEntry,
} from '../types/media';
import { FavoriteHeartIcon } from './FavoriteHeartIcon';
import { NotificationCometBorder } from './NotificationCometBorder';
import { SeasonalShelfSection } from './SeasonalShelfBanner';
import {
  isCoverDecoded,
  markCoverDecoded,
  warmImmediateCoverUrls,
} from '../utils/coverPreloader';
import {
  buildSeriesWatchLookup,
  buildWatchCollectionLookup,
  formatDuration,
  formatSeasonEpisodeOnly,
  formatSeriesEpisodeLabel,
  getFastCoverUrl,
  isMediaInCollectionLookup,
  isSafeLocalCoverFallback,
  isSeriesItemWatchedFromLookup,
  isSeriesSeasonWatchedFromLookup,
  isWatchEntryCompleted,
  normalizeSeriesLookupKey,
} from '../utils/format';
import {
  buildLibraryShelves,
  extractSeriesBaseName,
  getShelfShuffleSeed,
  groupCatalogSeriesForDisplay,
  isSeasonalThemeShelfId,
  isSeriesCatalogEntry,
  RECENT_SHELF_LIMIT,
  seededShuffleArray,
  type DisplayMediaGroup,
  type LibraryShelf,
  type MediaCollectionGroup,
} from '../utils/mediaOrganization';
import { buildContinueWatchingItems } from '../utils/continueWatching';
import { getContentFollowKey } from '../utils/contentFollow';
import type { PushRegistrationResult } from '../utils/pushNotifications';

interface MediaShelvesViewProps {
  catalog: MediaItem[];
  serverName: string;
  vaultIdSet: Set<string>;
  disableHistory: boolean;
  progressMap: Record<string, WatchProgressEntry>;
  watchlist?: WatchlistEntry[];
  favorites?: FavoriteEntry[];
  activeProfileName?: string;
  isAdmin?: boolean;
  seasonalExclusions?: SeasonalExclusionsMap;
  onToggleSeasonalExclusion?: (themeId: string, mediaId: string, excluded: boolean) => void;
  shuffleSeed?: number;
  onReshuffleFeatured?: () => void;
  collections?: MediaCollectionGroup[];
  onPlay: (item: MediaItem, trailer?: boolean) => void;
  onOpenDetail?: (item: MediaItem, seasonNumber?: number) => void;
  onOpenCollection?: (collectionId: string) => void;
  onOpenSagasCategory?: () => void;
  onOpenFeaturedMovies?: () => void;
  onOpenFeaturedSeries?: () => void;
  onOpenShelf?: (shelf: LibraryShelf) => void;
  onOpenFavoritesFolder?: () => void;
  onOpenCategory: (category: MediaCategory) => void;
  onOpenProvenance?: (provenanceLabel: string) => void;
  onOpenCast?: () => void;
  onClearProgress?: (mediaId: string) => void;
  onOpenHistory?: () => void;
  onToggleWatched?: (item: MediaItem, isSeriesGroup?: boolean, explicitWatched?: boolean) => void;
  onToggleWatchlist?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  onToggleFavorite?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  followedContentKeys?: Set<string>;
  notifications?: LibraryNotification[];
  notificationError?: string;
  notificationBanner?: PushRegistrationResult | null;
  onToggleFollow?: (item: MediaItem) => void;
  onMarkNotificationsRead?: () => void;
  onDismissNotification?: (notificationId: string, mediaName?: string) => void;
  onOpenNotification?: (mediaId: string) => void;
  onNotificationAction?: () => void;
  onDismissNotificationBanner?: () => void;
}

const MAX_SHELF_CARDS = 140;
const MAX_SEASONAL_SHELF_CARDS = 160;

function isFeaturedRecentShelf(filterKind?: LibraryShelf['filterKind']): boolean {
  return (
    filterKind === 'recent-films' ||
    filterKind === 'recent-series' ||
    filterKind === 'recent-seasons'
  );
}

function getNotificationMediaTitle(
  notification: LibraryNotification,
  matchedMedia?: MediaItem
): string {
  if (matchedMedia) {
    const isSeries =
      matchedMedia.category === 'Séries' ||
      Boolean(matchedMedia.seriesName?.trim()) ||
      matchedMedia.seasonNumber !== undefined ||
      matchedMedia.episodeNumber !== undefined;
    return ((isSeries ? matchedMedia.seriesName : undefined) || matchedMedia.title).trim();
  }
  if (notification.mediaName?.trim()) {
    return notification.mediaName.trim();
  }
  const cleanedBody = (notification.body || '')
    .replace(/\s*·\s*(saison|season|épisode|episode)\s*\d+/gi, '')
    .trim();
  if (cleanedBody) {
    const parts = cleanedBody
      .split(/\s*·\s*/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length > 0) return parts[0];
  }
  return notification.title || 'Nouveauté';
}

const cardViewportCallbacks = new WeakMap<Element, () => void>();
let sharedCardViewportObserver: IntersectionObserver | null = null;

function observeCardNearViewport(node: Element, onEnter: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    onEnter();
    return () => {};
  }
  if (!sharedCardViewportObserver) {
    sharedCardViewportObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const cb = cardViewportCallbacks.get(entry.target);
          cardViewportCallbacks.delete(entry.target);
          sharedCardViewportObserver?.unobserve(entry.target);
          cb?.();
        }
      },
      { rootMargin: '160px 80px', threshold: 0 }
    );
  }
  cardViewportCallbacks.set(node, onEnter);
  sharedCardViewportObserver.observe(node);
  return () => {
    cardViewportCallbacks.delete(node);
    sharedCardViewportObserver?.unobserve(node);
  };
}

const INITIAL_SHELF_ROW_CARDS = 14;
const SHELF_ROW_STEP = 14;

function ShelfRowScroller({
  children,
  label,
  itemCount,
  preloadUrls,
  onNeedMore,
}: {
  children: React.ReactNode;
  label: string;
  itemCount: number;
  preloadUrls?: string[];
  onNeedMore?: () => void;
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const warmedRowRef = useRef(false);
  const latestPreloadUrlsRef = useRef(preloadUrls);
  latestPreloadUrlsRef.current = preloadUrls;
  const preloadSig = preloadUrls?.length ? `${preloadUrls.length}:${preloadUrls[0]}` : '';

  const warmRow = () => {
    const urls = latestPreloadUrlsRef.current;
    if (warmedRowRef.current || !urls?.length) return;
    warmedRowRef.current = true;
    const upcoming = urls.slice(4, 10);
    if (upcoming.length > 0) {
      warmImmediateCoverUrls(upcoming);
    }
  };

  useEffect(() => {
    warmedRowRef.current = false;
  }, [preloadSig]);

  useEffect(() => {
    if (!onNeedMore) return;
    const el = scrollerRef.current;
    if (!el) return;

    const fillAvailableWidth = () => {
      if (el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 240) {
        onNeedMore();
      }
    };

    fillAvailableWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fillAvailableWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [onNeedMore, itemCount]);

  const handleHorizontalScroll = () => {
    warmRow();
    if (!onNeedMore) return;
    const el = scrollerRef.current;
    if (!el) return;
    if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 420) {
      onNeedMore();
    }
  };

  const scrollShelf = (direction: -1 | 1) => {
    warmRow();
    if (direction === 1) {
      onNeedMore?.();
    }
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(280, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  return (
    <div className="relative group/shelf">
      <button
        type="button"
        onClick={() => scrollShelf(-1)}
        aria-label={`Défiler ${label} vers la gauche`}
        className="hidden md:flex items-center justify-center w-9 h-9 rounded-full bg-[#090B10]/90 border border-white/15 text-[#F4F5F7] hover:border-[#FB923C]/60 hover:text-[#FDE047] absolute -left-3 top-[38%] -translate-y-1/2 z-10 opacity-0 group-hover/shelf:opacity-100 transition-opacity shadow-lg cursor-pointer backdrop-blur-md"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>

      <div
        ref={scrollerRef}
        onScroll={handleHorizontalScroll}
        className="flex items-stretch gap-2.5 sm:gap-3.5 md:gap-4 overflow-x-auto pb-1 snap-x snap-mandatory playon-no-scrollbar"
      >
        {children}
      </div>

      <button
        type="button"
        onClick={() => scrollShelf(1)}
        aria-label={`Défiler ${label} vers la droite`}
        className="hidden md:flex items-center justify-center w-9 h-9 rounded-full bg-[#090B10]/90 border border-white/15 text-[#F4F5F7] hover:border-[#FB923C]/60 hover:text-[#FDE047] absolute -right-3 top-[38%] -translate-y-1/2 z-10 opacity-0 group-hover/shelf:opacity-100 transition-opacity shadow-lg cursor-pointer backdrop-blur-md"
      >
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
}

export function ProgressiveShelfRow<T>({
  items,
  label,
  getPreloadUrl,
  renderItem,
}: {
  items: T[];
  label: string;
  getPreloadUrl?: (item: T) => string;
  renderItem: (item: T, index: number) => React.ReactNode;
}) {
  const [visibleLimit, setVisibleLimit] = useState(() =>
    Math.min(items.length, INITIAL_SHELF_ROW_CARDS)
  );

  useEffect(() => {
    setVisibleLimit((prev) => {
      if (items.length === 0) return INITIAL_SHELF_ROW_CARDS;
      return Math.min(items.length, Math.max(INITIAL_SHELF_ROW_CARDS, prev));
    });
  }, [items.length]);

  const revealMore = useCallback(() => {
    setVisibleLimit((prev) => {
      if (prev >= items.length) return prev;
      return Math.min(items.length, prev + SHELF_ROW_STEP);
    });
  }, [items.length]);

  const visibleItems = useMemo(() => items.slice(0, visibleLimit), [items, visibleLimit]);
  const preloadUrls = useMemo(() => {
    if (!getPreloadUrl) return undefined;
    return items
      .slice(0, Math.min(items.length, visibleLimit + SHELF_ROW_STEP))
      .map(getPreloadUrl)
      .filter(Boolean);
  }, [getPreloadUrl, items, visibleLimit]);

  return (
    <ShelfRowScroller
      label={label}
      itemCount={visibleItems.length}
      preloadUrls={preloadUrls}
      onNeedMore={visibleLimit < items.length ? revealMore : undefined}
    >
      {visibleItems.map((entry, idx) => renderItem(entry, idx))}
    </ShelfRowScroller>
  );
}

export const MediaPosterCard = memo(function MediaPosterCard({
  item,
  inVault,
  savedSec,
  durationSec = 0,
  isWatched = false,
  inWatchlist = false,
  isFavorite = false,
  priority = false,
  featured = false,
  seriesGroup,
  seasonSpotlight,
  fluidWidth = false,
  tvNavigation = false,
  actionAsSeriesGroup,
  onClick,
  onSelectItem,
  onToggleWatched,
  onToggleWatchedItem,
  onToggleWatchlist,
  onToggleWatchlistItem,
  onToggleFavorite,
  onToggleFavoriteItem,
  isFollowing = false,
  onToggleFollow,
  onToggleFollowItem,
  onExcludeFromTheme,
}: {
  item: MediaItem;
  inVault: boolean;
  savedSec: number;
  durationSec?: number;
  isWatched?: boolean;
  inWatchlist?: boolean;
  isFavorite?: boolean;
  priority?: boolean;
  featured?: boolean;
  seriesGroup?: Pick<DisplayMediaGroup, 'isGroupedSeries' | 'episodeCount' | 'seasonCount'>;
  seasonSpotlight?: { seasonNumber: number; episodeCount: number };
  fluidWidth?: boolean;
  tvNavigation?: boolean;
  actionAsSeriesGroup?: boolean;
  onClick?: () => void;
  onSelectItem?: (item: MediaItem, seasonNumber?: number) => void;
  onToggleWatched?: () => void;
  onToggleWatchedItem?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  onToggleWatchlist?: () => void;
  onToggleWatchlistItem?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  onToggleFavorite?: () => void;
  onToggleFavoriteItem?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  isFollowing?: boolean;
  onToggleFollow?: () => void;
  onToggleFollowItem?: (item: MediaItem) => void;
  onExcludeFromTheme?: (item: MediaItem) => void;
}) {
  const isGroupedSeries = Boolean(seriesGroup?.isGroupedSeries);
  const isSeasonSpotlight = Boolean(seasonSpotlight);
  const effectiveSeriesAction = actionAsSeriesGroup ?? (isGroupedSeries || isSeasonSpotlight);
  const hasWatchlistAction = !tvNavigation && Boolean(onToggleWatchlist || onToggleWatchlistItem);
  const hasWatchedAction = !tvNavigation && Boolean(onToggleWatched || onToggleWatchedItem);
  const hasFavoriteAction = !tvNavigation && Boolean(onToggleFavorite || onToggleFavoriteItem);
  const hasFollowAction = !tvNavigation && Boolean(onToggleFollow || onToggleFollowItem);
  const hasExcludeFromThemeAction = Boolean(onExcludeFromTheme);
  const effectiveDur = item.durationSec || durationSec || 0;
  const episodeLabel = isGroupedSeries || isSeasonSpotlight ? '' : formatSeriesEpisodeLabel(item);
  const rawCoverUrl = item.posterUrl || item.backdropUrl || '';
  const coverSrc = getFastCoverUrl(rawCoverUrl, 'thumb');

  const cardRef = useRef<HTMLDivElement | null>(null);
  const [nearViewport, setNearViewport] = useState(
    () => Boolean(priority) || isCoverDecoded(coverSrc)
  );
  const [coverLoaded, setCoverLoaded] = useState(() => isCoverDecoded(coverSrc));
  const [coverFailed, setCoverFailed] = useState(false);

  useEffect(() => {
    setCoverLoaded(isCoverDecoded(coverSrc));
    setCoverFailed(false);
    if (priority || isCoverDecoded(coverSrc)) {
      setNearViewport(true);
    }
  }, [coverSrc, priority]);

  useEffect(() => {
    if (nearViewport || !coverSrc) return;
    const node = cardRef.current;
    if (!node) {
      setNearViewport(true);
      return;
    }
    return observeCardNearViewport(node, () => setNearViewport(true));
  }, [coverSrc, nearViewport]);

  const handleOpen = () => {
    if (onSelectItem) {
      onSelectItem(item, seasonSpotlight?.seasonNumber);
      return;
    }
    onClick?.();
  };

  const displayTitle =
    isGroupedSeries || isSeasonSpotlight ? item.seriesName || item.title : item.title;
  const isTvSeriesItem =
    item.category === 'Séries' ||
    Boolean(item.seriesName?.trim()) ||
    item.seasonNumber !== undefined ||
    item.episodeNumber !== undefined;
  const selectActionLabel = tvNavigation
    ? isTvSeriesItem
      ? `Choisir ${displayTitle}`
      : `Lire ${displayTitle}`
    : `Ouvrir ${displayTitle}`;

  const metadataLine =
    isSeasonSpotlight && seasonSpotlight
      ? [
          item.year ? String(item.year) : '',
          `Saison ${seasonSpotlight.seasonNumber}`,
          `${seasonSpotlight.episodeCount} ép.`,
        ]
          .filter(Boolean)
          .join(' · ')
      : isGroupedSeries
        ? [
            item.year ? String(item.year) : '',
            seriesGroup && seriesGroup.seasonCount > 1
              ? `${seriesGroup.seasonCount} saisons`
              : seriesGroup && seriesGroup.episodeCount > 0
                ? `${seriesGroup.episodeCount} ép.`
                : 'Série',
          ]
            .filter(Boolean)
            .join(' · ')
        : episodeLabel || (item.year ? String(item.year) : item.category);

  return (
    <div
      ref={cardRef}
      className={`group/card relative space-y-1.5 ${
        fluidWidth
          ? 'w-full'
          : featured
            ? 'w-[calc((100%-0.75rem)/2)] sm:w-48 md:w-56 shrink-0 snap-start'
            : tvNavigation
              ? 'w-[calc((100%-1rem)/2)] sm:w-48 md:w-56 shrink-0 snap-start'
          : 'w-[calc((100%-1.25rem)/3)] sm:w-36 md:w-44 shrink-0 snap-start'
      }`}
    >
      <div className={`relative aspect-[2/3] w-full rounded-md sm:rounded-xl overflow-hidden bg-[#151923] border transition-all duration-300 shadow-lg ${
        featured
          ? 'border-[#FB923C]/25 shadow-[#FB923C]/10 group-hover/card:-translate-y-1 group-hover/card:border-[#FDBA74]/75 group-hover/card:shadow-xl group-hover/card:shadow-[#FB923C]/20'
          : 'border-white/[0.06] group-hover/card:border-[#FB923C]/60'
      }`}>
        <button
          type="button"
          onClick={handleOpen}
          aria-label={selectActionLabel}
          className="block w-full h-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FB923C]"
        >
          {coverSrc && !coverFailed ? (
            priority || nearViewport ? (
              <img
                src={coverSrc}
                alt={displayTitle}
                width={360}
                height={540}
                referrerPolicy="no-referrer"
                loading={priority ? 'eager' : 'lazy'}
                fetchPriority={priority ? 'high' : undefined}
                decoding="async"
                onLoad={(e) => {
                  markCoverDecoded(coverSrc);
                  if (e.currentTarget.currentSrc) {
                    markCoverDecoded(e.currentTarget.currentSrc);
                  }
                  setCoverLoaded(true);
                }}
                onError={(e) => {
                  if (
                    isSafeLocalCoverFallback(rawCoverUrl) &&
                    e.currentTarget.src.includes('/api/covers/ext?')
                  ) {
                    e.currentTarget.src = rawCoverUrl;
                    return;
                  }
                  setCoverFailed(true);
                  setCoverLoaded(true);
                }}
                className={`w-full h-full object-cover group-hover/card:scale-105 transition-[transform,opacity] duration-150 ${
                  coverLoaded ? 'opacity-100' : 'opacity-0'
                }`}
              />
            ) : (
              <span aria-hidden="true" className="block w-full h-full bg-[#151923]" />
            )
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-gradient-to-br from-[#1B2232] via-[#121724] to-[#090B10]">
              {item.mediaKind === 'audio' ? (
                <Music className="w-8 h-8 text-[#FB923C]" />
              ) : (
                <Film className="w-8 h-8 text-[#FB923C]" />
              )}
              <span className="text-[11px] text-[#9AA3B2] text-center line-clamp-2 font-medium">
                {displayTitle}
              </span>
            </div>
          )}

          <div className="pointer-events-none hidden sm:flex absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 transition-opacity items-center justify-center">
            <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center shadow-xl">
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </span>
          </div>

          {!isGroupedSeries && !isSeasonSpotlight && !isWatched && effectiveDur > 0 && savedSec > 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/60">
              <div className="h-full w-full bg-white/20">
                <div
                  className="h-full playon-gradient-bar"
                  style={{
                    width: `${Math.min(100, Math.max(4, Math.round((savedSec / effectiveDur) * 100)))}%`,
                  }}
                />
              </div>
            </div>
          )}
        </button>

        {/* Top-left corner: À visionner prochainement (visible uniquement au survol du cover) */}
        {hasWatchlistAction && (
          <button
            type="button"
            data-tv-card-action="true"
            onClick={(e) => {
              e.stopPropagation();
              if (onToggleWatchlistItem) {
                onToggleWatchlistItem(item, effectiveSeriesAction);
              } else {
                onToggleWatchlist?.();
              }
            }}
            aria-label={
              inWatchlist
                ? `Retirer ${displayTitle} de À visionner prochainement`
                : `Ajouter ${displayTitle} à visionner prochainement`
            }
            title={
              inWatchlist
                ? 'Dans À visionner prochainement (cliquer pour retirer)'
                : 'Ajouter à visionner prochainement'
            }
            className={`absolute top-1.5 left-1.5 z-10 w-7 h-7 rounded-md flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
              inWatchlist
                ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md'
                : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C]'
            }`}
          >
            {inWatchlist ? (
              <Bookmark className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Plus className="w-4 h-4 stroke-[2.5]" />
            )}
          </button>
        )}

        {/* Admin uniquement : retirer ce film de l'affichage du dossier thème sans supprimer le fichier source */}
        {hasExcludeFromThemeAction && (
          <button
            type="button"
            data-tv-card-action="true"
            onClick={(e) => {
              e.stopPropagation();
              onExcludeFromTheme?.(item);
            }}
            aria-label={`Retirer ${displayTitle} du dossier thème`}
            title="Retirer du dossier thème (conserve le fichier source)"
            className={`absolute top-1.5 ${
              hasWatchlistAction ? 'left-10' : 'left-1.5'
            } z-20 w-7 h-7 rounded-md flex items-center justify-center backdrop-blur-md border transition-all opacity-90 sm:opacity-0 sm:group-hover/card:opacity-100 group-focus-within/card:opacity-100 focus-visible:opacity-100 bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#EF4444] hover:bg-[#EF4444]/90 hover:text-white cursor-pointer`}
          >
            <X className="w-4 h-4 stroke-[2.5]" />
          </button>
        )}

        {/* Top-right corner: Vert visible si Vu, sinon caché jusqu'au survol du cover */}
        {hasWatchedAction ? (
          <button
            type="button"
            data-tv-card-action="true"
            onClick={(e) => {
              e.stopPropagation();
              if (onToggleWatchedItem) {
                onToggleWatchedItem(item, effectiveSeriesAction);
              } else {
                onToggleWatched?.();
              }
            }}
            aria-label={
              isWatched
                ? `Vu : marquer ${displayTitle} comme non vu`
                : `Non vu : marquer ${displayTitle} comme vu`
            }
            title={
              isWatched
                ? 'Vu · cliquer pour marquer non vu'
                : 'Non vu · cliquer pour marquer comme vu'
            }
            className={`absolute top-1.5 right-1.5 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-all active:scale-95 cursor-pointer ${
              isWatched
                ? 'opacity-100 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)] hover:brightness-110'
                : 'opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 bg-[#090B10]/85 border-white/80 text-white hover:bg-[#22C55E] hover:border-white'
            }`}
          >
            {isWatched ? (
              <Check className="w-4 h-4 stroke-[3.25]" />
            ) : (
              <Eye className="w-4 h-4 stroke-[2.5]" />
            )}
          </button>
        ) : isWatched ? (
          <div
            className="pointer-events-none absolute top-1.5 right-1.5 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]"
            title="Vu"
          >
            <Check className="w-4 h-4 stroke-[3.25]" />
          </div>
        ) : null}

        {hasFollowAction && getContentFollowKey(item) && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              if (onToggleFollowItem) {
                onToggleFollowItem(item);
              } else {
                onToggleFollow?.();
              }
            }}
            aria-label={
              isFollowing
                ? `Ne plus suivre ${displayTitle}`
                : `Suivre ${displayTitle} et recevoir les nouveautés`
            }
            title={isFollowing ? 'Notifications activées' : 'Suivre et recevoir les nouveautés'}
            className={`absolute bottom-2 left-1.5 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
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

        {hasFavoriteAction && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              if (onToggleFavoriteItem) {
                onToggleFavoriteItem(item, effectiveSeriesAction);
              } else {
                onToggleFavorite?.();
              }
            }}
            aria-label={
              isFavorite
                ? `Retirer ${displayTitle} des Favoris`
                : `Ajouter ${displayTitle} aux Favoris`
            }
            title={isFavorite ? 'Dans vos Favoris (cliquer pour retirer)' : 'Ajouter aux Favoris'}
            className={`absolute bottom-2 right-1.5 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
              isFavorite
                ? 'bg-[#FB7185] border-[#FECDD3] text-white shadow-md'
                : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB7185] hover:text-[#FB7185]'
            }`}
          >
            <FavoriteHeartIcon active={isFavorite} className="w-4 h-4" />
          </button>
        )}

        {inVault && (
          <div
            className={`pointer-events-none absolute bottom-2 z-10 w-5 h-5 rounded-full flex items-center justify-center backdrop-blur-sm border bg-[#22C55E]/90 border-[#22C55E] text-[#090B10] opacity-0 group-hover/card:opacity-100 transition-opacity ${
              hasFavoriteAction ? 'right-10' : 'right-1.5'
            }`}
            title="Disponible hors-ligne"
          >
            <Lock className="w-3 h-3" />
          </div>
        )}
      </div>

      {tvNavigation ? (
        <div className="w-full px-0.5 space-y-0.5">
          <p className="text-[13px] sm:text-sm font-medium sm:font-semibold text-[#F4F5F7] truncate leading-tight">
            {displayTitle}
          </p>
          {metadataLine && (
            <p className="text-[11px] sm:text-xs text-[#9AA3B2] tabular-nums truncate leading-tight">
              {metadataLine}
            </p>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={handleOpen}
          className="w-full text-left px-0.5 space-y-0.5 cursor-pointer focus-visible:outline-none"
        >
          <p className="text-[13px] sm:text-sm font-medium sm:font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors leading-tight">
            {displayTitle}
          </p>
          {metadataLine && (
            <p className="text-[11px] sm:text-xs text-[#9AA3B2] tabular-nums truncate leading-tight">
              {metadataLine}
            </p>
          )}
        </button>
      )}
    </div>
  );
});

export const MediaShelvesView = memo(function MediaShelvesView({
  catalog,
  vaultIdSet,
  disableHistory,
  progressMap,
  watchlist = [],
  favorites = [],
  activeProfileName,
  isAdmin = false,
  seasonalExclusions = {},
  onToggleSeasonalExclusion,
  shuffleSeed = 1,
  onPlay,
  onOpenDetail,
  onOpenShelf,
  onOpenFavoritesFolder,
  onOpenCategory,
  onToggleWatched,
  onToggleWatchlist,
  onToggleFavorite,
  followedContentKeys = new Set(),
  notifications = [],
  notificationError = '',
  notificationBanner = null,
  onToggleFollow,
  onMarkNotificationsRead,
  onDismissNotification,
  onOpenNotification,
  onNotificationAction,
  onDismissNotificationBanner,
}: MediaShelvesViewProps) {
  const [expandedExcludedShelfId, setExpandedExcludedShelfId] = useState<string | null>(null);
  const seriesWatchLookup = useMemo(
    () => buildSeriesWatchLookup(catalog, progressMap),
    [catalog, progressMap]
  );
  const watchlistLookup = useMemo(() => buildWatchCollectionLookup(watchlist), [watchlist]);
  const favoritesLookup = useMemo(() => buildWatchCollectionLookup(favorites), [favorites]);

  const handleSelectCardItem = useCallback(
    (item: MediaItem, seasonNumber?: number) => {
      if (onOpenDetail) {
        onOpenDetail(item, seasonNumber);
      } else {
        onPlay(item);
      }
    },
    [onOpenDetail, onPlay]
  );

  const continueWatchingItems = useMemo(
    () => buildContinueWatchingItems(catalog, progressMap, disableHistory),
    [catalog, disableHistory, progressMap]
  );

  const { catalogById, seriesEpisodesByKey } = useMemo(() => {
    const byId = new Map<string, MediaItem>();
    const episodesByKey = new Map<string, MediaItem[]>();
    for (const m of catalog) {
      byId.set(m.id, m);
      if (isSeriesCatalogEntry(m)) {
        const sKey = normalizeSeriesLookupKey(m.seriesName);
        if (sKey) {
          let list = episodesByKey.get(sKey);
          if (!list) {
            list = [];
            episodesByKey.set(sKey, list);
          }
          list.push(m);
        }
      }
    }
    return { catalogById: byId, seriesEpisodesByKey: episodesByKey };
  }, [catalog]);

  const resolveShelfEntries = useMemo(() => {
    const buildList = (entries: WatchlistEntry[], keyPrefix: string) => {
      if (!Array.isArray(entries) || entries.length === 0) return [];
      const out: Array<{
        key: string;
        item: MediaItem;
        seriesGroup?: DisplayMediaGroup;
        isWatched: boolean;
      }> = [];
      const seenKeys = new Set<string>();

      for (const entry of entries) {
        const seriesKey = normalizeSeriesLookupKey(entry.seriesName);
        if (seriesKey) {
          if (seenKeys.has(`series:${seriesKey}`)) continue;
          const episodes = seriesEpisodesByKey.get(seriesKey);
          if (!episodes || episodes.length === 0) continue;
          seenKeys.add(`series:${seriesKey}`);
          const grouped = groupCatalogSeriesForDisplay(episodes, progressMap)[0];
          if (!grouped) continue;
          out.push({
            key: `${keyPrefix}-series-${seriesKey}`,
            item: grouped.item,
            seriesGroup: grouped,
            isWatched: isSeriesItemWatchedFromLookup(seriesWatchLookup, grouped.item, progressMap),
          });
        } else {
          if (seenKeys.has(`media:${entry.mediaId}`)) continue;
          const matched = catalogById.get(entry.mediaId);
          if (!matched) continue;
          seenKeys.add(`media:${entry.mediaId}`);
          out.push({
            key: `${keyPrefix}-media-${matched.id}`,
            item: matched,
            isWatched: isWatchEntryCompleted(progressMap[matched.id], matched.durationSec),
          });
        }
      }
      return out;
    };
    return {
      watchlistItems: buildList(watchlist, 'wl'),
      favoriteItems: buildList(favorites, 'fav'),
    };
  }, [catalogById, favorites, progressMap, seriesEpisodesByKey, seriesWatchLookup, watchlist]);

  const watchlistShelfItems = resolveShelfEntries.watchlistItems;
  const favoriteShelfItems = resolveShelfEntries.favoriteItems;

  const libraryShelves = useMemo(
    () => buildLibraryShelves(catalog, progressMap, undefined, seasonalExclusions, isAdmin),
    [catalog, isAdmin, progressMap, seasonalExclusions]
  );
  const shuffledLibraryShelves = useMemo(
    () =>
      libraryShelves.map((shelf) =>
        shelf.filterKind === 'source' ||
        shelf.filterKind === 'genre' ||
        shelf.filterKind === 'all-series' ||
        shelf.filterKind === 'holiday' ||
        shelf.filterKind === 'remembrance' ||
        shelf.filterKind === 'valentine' ||
        shelf.filterKind === 'halloween'
          ? {
              ...shelf,
              entries: seededShuffleArray(
                shelf.entries,
                getShelfShuffleSeed(shuffleSeed, shelf.id)
              ),
            }
          : shelf
      ),
    [libraryShelves, shuffleSeed]
  );

  const INITIAL_VISIBLE_SHELVES = 4;
  const [visibleShelfCount, setVisibleShelfCount] = useState(INITIAL_VISIBLE_SHELVES);
  const shelfLoadSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (shuffledLibraryShelves.length === 0) {
      setVisibleShelfCount(INITIAL_VISIBLE_SHELVES);
      return;
    }
    setVisibleShelfCount((prev) =>
      Math.max(INITIAL_VISIBLE_SHELVES, Math.min(prev, shuffledLibraryShelves.length))
    );
  }, [shuffledLibraryShelves.length]);

  useEffect(() => {
    if (visibleShelfCount >= shuffledLibraryShelves.length) return;
    const node = shelfLoadSentinelRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisibleShelfCount(shuffledLibraryShelves.length);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          startTransition(() => {
            setVisibleShelfCount((prev) => Math.min(shuffledLibraryShelves.length, prev + 4));
          });
        }
      },
      { rootMargin: '360px 0px', threshold: 0 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [shuffledLibraryShelves.length, visibleShelfCount]);

  const visibleLibraryShelves = useMemo(
    () => shuffledLibraryShelves.slice(0, visibleShelfCount),
    [shuffledLibraryShelves, visibleShelfCount]
  );

  const hasUnreadNotifications = notifications.some((notification) => !notification.readAt);
  const unreadNotificationsCount = notifications.filter(
    (notification) => !notification.readAt
  ).length;
  const notificationCards = useMemo(() => {
    const deduped: Array<{
      notification: LibraryNotification;
      displayName: string;
      coverUrl?: string;
    }> = [];
    const seenNames = new Set<string>();
    for (const notification of notifications) {
      const matchedMedia = catalogById.get(notification.mediaId);
      const displayName = getNotificationMediaTitle(notification, matchedMedia);
      const key = displayName.toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      const coverUrl =
        matchedMedia?.posterUrl || matchedMedia?.backdropUrl || notification.posterUrl;
      deduped.push({ notification, displayName, coverUrl });
      if (deduped.length >= 6) break;
    }
    return deduped;
  }, [catalogById, notifications]);

  return (
    <div className="space-y-7 sm:space-y-10">
      {catalog.length === 0 && (
        <section className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-8 sm:p-12 text-center space-y-3">
          <Film className="w-10 h-10 text-[#FB923C] mx-auto" />
          <h2 className="text-xl font-bold text-[#F4F5F7]">
            Aucun média indexé sur votre serveur
          </h2>
          <p className="text-xs sm:text-sm text-[#9AA3B2] max-w-lg mx-auto">
            Ouvrez l’onglet Admin pour sélectionner vos dossiers locaux ou importer des films, séries et documentaires, puis cliquez sur « Synchroniser tout le catalogue ».
          </p>
        </section>
      )}

      {catalog.length > 0 && (
        <section
          aria-label="Notifications"
          className={`relative rounded-[26px] p-4 sm:p-6 transition-all ${
            hasUnreadNotifications
              ? 'playon-notif-comet-card'
              : 'border border-[#ff7a1a]/20 bg-gradient-to-b from-[#0e0e0f] to-[#070707]'
          }`}
        >
          <NotificationCometBorder active={hasUnreadNotifications} radius={25} />

          <div className="relative z-10 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-5">
              <div className="flex min-w-0 flex-1 items-center gap-3.5 sm:gap-5">
                <span
                  aria-hidden="true"
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${
                    hasUnreadNotifications
                      ? 'border-[#ff7a1a]/35 bg-[#ff7a1a]/[0.14] text-[#ff7a1a]'
                      : 'border-[#ff7a1a]/25 bg-[#ff7a1a]/[0.1] text-[#FDBA74]'
                  }`}
                >
                  <Bell className="h-6 w-6 stroke-[1.75]" />
                </span>

                <div
                  aria-hidden="true"
                  className="hidden sm:block w-px self-stretch bg-gradient-to-b from-transparent via-[#ff7a1a]/70 to-transparent"
                />

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    <h2 className="truncate text-lg sm:text-xl font-bold tracking-tight text-white">
                      Notifications
                    </h2>
                    {hasUnreadNotifications && (
                      <span className="text-xs font-mono tabular-nums font-semibold text-[#ff7a1a]">
                        · {unreadNotificationsCount}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs sm:text-sm text-[#bdbdc2]">
                    Vous recevrez des notifications sur les nouveaux contenus publiés.
                  </p>
                  {notificationCards.length === 0 && !notificationError && (
                    <p className="mt-1 text-xs text-[#9a9a9f]">
                      Touchez la cloche sur une série ou un film pour être averti dès qu’une vidéo est ajoutée.
                    </p>
                  )}
                </div>
              </div>

              {hasUnreadNotifications && onMarkNotificationsRead && (
                <button
                  type="button"
                  onClick={onMarkNotificationsRead}
                  className="shrink-0 rounded-xl border border-[#ff7a1a]/35 bg-[#ff7a1a]/10 px-3 py-2 text-xs font-semibold text-[#FDBA74] hover:bg-[#ff7a1a]/20 hover:text-white transition-colors cursor-pointer"
                >
                  Tout marquer lu
                </button>
              )}
            </div>

            {notificationError && (
              <p className="rounded-lg bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                {notificationError}
              </p>
            )}

            {!notificationError && notificationBanner?.hint && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#FB923C]/20 bg-[#FB923C]/[0.08] px-3 py-2.5 text-xs text-[#FDE68A]">
                <span className="min-w-0 flex-1 leading-relaxed">{notificationBanner.hint}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {notificationBanner.actionLabel && onNotificationAction && (
                    <button
                      type="button"
                      onClick={onNotificationAction}
                      className="rounded-lg bg-[#FB923C] px-2.5 py-1 text-[11px] font-bold text-[#090B10] hover:bg-[#FDBA74] transition-colors cursor-pointer"
                    >
                      {notificationBanner.actionLabel}
                    </button>
                  )}
                  {onDismissNotificationBanner && (
                    <button
                      type="button"
                      onClick={onDismissNotificationBanner}
                      className="rounded-lg border border-white/10 px-2 py-1 text-[11px] font-semibold text-[#D1D5DB] hover:text-white cursor-pointer"
                    >
                      OK
                    </button>
                  )}
                </div>
              </div>
            )}

            {notificationCards.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {notificationCards.map(({ notification, displayName, coverUrl }) => (
                  <div
                    key={notification.id}
                    className={`group/notif inline-flex max-w-[235px] sm:max-w-[260px] items-center gap-1 rounded-xl border p-1.5 transition-colors ${
                      notification.readAt
                        ? 'border-white/[0.08] bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.06]'
                        : 'border-[#ff7a1a]/35 bg-[#ff7a1a]/[0.08] hover:border-[#ff7a1a]/70 hover:bg-[#ff7a1a]/[0.14]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenNotification?.(notification.mediaId)}
                      className="flex min-w-0 items-center gap-2.5 text-left cursor-pointer focus-visible:outline-none"
                    >
                      <div className="h-11 w-8 shrink-0 overflow-hidden rounded-md border border-white/10 bg-[#151923]">
                        {coverUrl ? (
                          <img
                            src={getFastCoverUrl(coverUrl, 'thumb')}
                            alt={displayName}
                            width={32}
                            height={44}
                            referrerPolicy="no-referrer"
                            loading="eager"
                            decoding="async"
                            className="h-full w-full object-cover transition-transform duration-200 group-hover/notif:scale-105"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                            <Film className="h-3.5 w-3.5 text-[#ff7a1a]" />
                          </div>
                        )}
                      </div>
                      <span className="min-w-0 pr-1 line-clamp-2 text-xs sm:text-[13px] font-semibold leading-tight text-white group-hover/notif:text-[#FDBA74] transition-colors">
                        {displayName}
                      </span>
                    </button>

                    {onDismissNotification && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDismissNotification(notification.id, displayName);
                        }}
                        aria-label={`Retirer ${displayName} des notifications`}
                        title="Retirer des notifications"
                        className="ml-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[#9AA3B2] hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Continuer à écouter */}
      {continueWatchingItems.length > 0 && (
        <section className="space-y-3">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[17px] sm:text-xl font-bold tracking-tight text-[#F4F5F7] truncate">
                Continuer à écouter{activeProfileName ? ` · ${activeProfileName}` : ''}
              </h2>
            </div>
          </div>

          <ProgressiveShelfRow
            items={continueWatchingItems.slice(0, MAX_SHELF_CARDS)}
            label="Continuer à écouter"
            getPreloadUrl={({ item }) =>
              getFastCoverUrl(item.posterUrl || item.backdropUrl, 'thumb')
            }
            renderItem={({ item, isUpNextEpisode, progressPercent }, idx) => {
              const pct = progressPercent;
              const coverSrc = item.posterUrl || item.backdropUrl;
              const episodeLabel = formatSeasonEpisodeOnly(item);
              const displayName = item.seriesName?.trim() || item.title;
              const subtitleLabel = isUpNextEpisode
                ? episodeLabel
                  ? `${episodeLabel} · À suivre`
                  : 'À suivre'
                : episodeLabel;
              const inWatchlist = isMediaInCollectionLookup(watchlistLookup, item, false);
              const isFav = isMediaInCollectionLookup(favoritesLookup, item, false);

              return (
                <div
                  key={`continue-${item.id}`}
                  className="group/card relative w-[calc((100%-1.25rem)/3)] sm:w-36 md:w-44 shrink-0 snap-start space-y-1.5"
                >
                  <div className="relative aspect-[2/3] w-full rounded-md sm:rounded-xl overflow-hidden bg-[#151923] border border-white/[0.06] group-hover/card:border-[#FB923C]/55 transition-colors shadow-md">
                    <button
                      type="button"
                      onClick={() => onPlay(item)}
                      aria-label={
                        isUpNextEpisode
                          ? `Regarder ${displayName}${episodeLabel ? ` (${episodeLabel})` : ''}`
                          : `Reprendre ${displayName}`
                      }
                      className="block w-full h-full text-left cursor-pointer focus-visible:outline-none"
                    >
                      {coverSrc ? (
                        <img
                          src={getFastCoverUrl(coverSrc, 'thumb')}
                          alt={item.title}
                          width={360}
                          height={540}
                          referrerPolicy="no-referrer"
                          loading={idx < 5 ? 'eager' : 'lazy'}
                          decoding="async"
                          className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                          {item.mediaKind === 'audio' ? (
                            <Music className="w-8 h-8 text-[#FB923C]" />
                          ) : (
                            <Film className="w-8 h-8 text-[#FB923C]" />
                          )}
                          <span className="text-[11px] text-[#9AA3B2] text-center line-clamp-2">
                            {item.title}
                          </span>
                        </div>
                      )}

                      <div className="pointer-events-none hidden sm:flex absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity items-center justify-center">
                        <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center">
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        </span>
                      </div>

                      {!isUpNextEpisode && pct > 0 && (
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/60">
                          <div className="h-full w-full bg-white/20">
                            <div className="h-full playon-gradient-bar" style={{ width: `${pct}%` }} />
                          </div>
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
                          inWatchlist
                            ? `Retirer ${item.title} de À visionner prochainement`
                            : `Ajouter ${item.title} à visionner prochainement`
                        }
                        className={`absolute top-1.5 left-1.5 z-10 w-7 h-7 rounded-md flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                          inWatchlist
                            ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md'
                            : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C]'
                        }`}
                      >
                        {inWatchlist ? (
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
                          onToggleWatched(item, false, true);
                        }}
                        aria-label={`Non vu : marquer ${item.title} comme vu`}
                        title="Non vu · cliquer pour marquer comme vu"
                        className="inline-flex absolute top-1.5 right-1.5 z-20 w-8 h-8 rounded-full items-center justify-center bg-[#090B10]/85 border-2 border-white/80 text-white hover:bg-[#22C55E] hover:border-white transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 active:scale-95 cursor-pointer"
                      >
                        <Eye className="w-4 h-4 stroke-[2.5]" />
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
                          isFav
                            ? `Retirer ${item.title} des Favoris`
                            : `Ajouter ${item.title} aux Favoris`
                        }
                        title={
                          isFav
                            ? 'Dans vos Favoris (cliquer pour retirer)'
                            : 'Ajouter aux Favoris'
                        }
                        className={`absolute bottom-2 right-1.5 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                          isFav
                            ? 'bg-[#FB7185] border-[#FECDD3] text-white shadow-md'
                            : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB7185] hover:text-[#FB7185]'
                        }`}
                      >
                        <FavoriteHeartIcon
                          active={isFav}
                          className="w-4 h-4"
                        />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onPlay(item)}
                    className="w-full text-left px-0.5 space-y-0.5 cursor-pointer focus-visible:outline-none"
                  >
                    <p className="text-[13px] sm:text-sm font-medium sm:font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors leading-tight">
                      {displayName}
                    </p>
                    {subtitleLabel && (
                      <p className="text-[11px] sm:text-xs text-[#9AA3B2] tabular-nums truncate leading-tight">
                        {subtitleLabel}
                      </p>
                    )}
                  </button>
                </div>
              );
            }}
          />
        </section>
      )}

      {/* Dossier Favoris */}
      {catalog.length > 0 && (
        <section className="space-y-3 rounded-2xl border border-[#FB7185]/20 bg-gradient-to-br from-[#1C141D] via-[#11151E] to-[#0C1018] p-3.5 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            {onOpenFavoritesFolder && favoriteShelfItems.length > 0 ? (
              <button
                type="button"
                onClick={onOpenFavoritesFolder}
                className="flex items-center gap-2.5 text-left group/header cursor-pointer focus-visible:outline-none min-w-0 flex-1"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#FB7185]/35 bg-[#FB7185]/15 text-[#FB7185]">
                  <FavoriteHeartIcon active={favoriteShelfItems.length > 0} className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[17px] sm:text-xl font-bold tracking-tight text-[#F4F5F7] group-hover/header:text-[#FB7185] transition-colors">
                    Favoris{activeProfileName ? ` · ${activeProfileName}` : ''}
                  </span>
                </span>
              </button>
            ) : (
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#FB7185]/35 bg-[#FB7185]/15 text-[#FB7185]">
                  <FavoriteHeartIcon active={favoriteShelfItems.length > 0} className="w-4 h-4" />
                </span>
                <h2 className="text-[17px] sm:text-xl font-bold tracking-tight text-[#F4F5F7] truncate">
                  Favoris{activeProfileName ? ` · ${activeProfileName}` : ''}
                </h2>
              </div>
            )}
            <div className="flex items-center gap-2 shrink-0">
              {onOpenFavoritesFolder && favoriteShelfItems.length > 0 && (
                <button
                  type="button"
                  onClick={onOpenFavoritesFolder}
                  aria-label="Ouvrir le dossier Favoris"
                  className="text-[#F4F5F7] hover:text-[#FB7185] transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>

          {favoriteShelfItems.length > 0 ? (
            <ProgressiveShelfRow
              items={favoriteShelfItems}
              label="Favoris"
              getPreloadUrl={({ item }) =>
                getFastCoverUrl(item.posterUrl || item.backdropUrl, 'thumb')
              }
              renderItem={({ key, item, seriesGroup, isWatched }, idx) => (
                <MediaPosterCard
                  key={key}
                  item={item}
                  inVault={vaultIdSet.has(item.id)}
                  savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                  durationSec={progressMap[item.id]?.durationSec || 0}
                  isWatched={isWatched}
                  inWatchlist={isMediaInCollectionLookup(watchlistLookup, item, Boolean(seriesGroup?.isGroupedSeries))}
                  isFavorite={true}
                  priority={idx < 5}
                  seriesGroup={seriesGroup}
                  actionAsSeriesGroup={Boolean(seriesGroup?.isGroupedSeries)}
                  isFollowing={Boolean(getContentFollowKey(item) && followedContentKeys.has(getContentFollowKey(item)!))}
                  onToggleFollowItem={onToggleFollow}
                  onSelectItem={handleSelectCardItem}
                  onToggleWatchedItem={onToggleWatched}
                  onToggleWatchlistItem={onToggleWatchlist}
                  onToggleFavoriteItem={onToggleFavorite}
                />
              )}
            />
          ) : (
            <p className="text-xs text-[#9AA3B2]">
              Glissez la souris sur une jaquette et cliquez sur l’icône cœur pour ajouter des films ou séries dans vos Favoris.
            </p>
          )}
        </section>
      )}

      {/* À visionner prochainement */}
      {watchlistShelfItems.length > 0 && (
        <section className="space-y-3">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[17px] sm:text-xl font-bold tracking-tight text-[#F4F5F7] truncate">
                À visionner prochainement{activeProfileName ? ` · ${activeProfileName}` : ''}
              </h2>
            </div>
          </div>

          <ProgressiveShelfRow
            items={watchlistShelfItems}
            label="À visionner prochainement"
            getPreloadUrl={({ item }) =>
              getFastCoverUrl(item.posterUrl || item.backdropUrl, 'thumb')
            }
            renderItem={({ key, item, seriesGroup, isWatched }, idx) => (
              <MediaPosterCard
                key={key}
                item={item}
                inVault={vaultIdSet.has(item.id)}
                savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                durationSec={progressMap[item.id]?.durationSec || 0}
                isWatched={isWatched}
                inWatchlist={true}
                isFavorite={isMediaInCollectionLookup(favoritesLookup, item, Boolean(seriesGroup?.isGroupedSeries))}
                priority={idx < 5}
                seriesGroup={seriesGroup}
                actionAsSeriesGroup={Boolean(seriesGroup?.isGroupedSeries)}
                isFollowing={Boolean(getContentFollowKey(item) && followedContentKeys.has(getContentFollowKey(item)!))}
                onToggleFollowItem={onToggleFollow}
                onSelectItem={handleSelectCardItem}
                onToggleWatchedItem={onToggleWatched}
                onToggleWatchlistItem={onToggleWatchlist}
                onToggleFavoriteItem={onToggleFavorite}
              />
            )}
          />
        </section>
      )}

      {/* Featured latest additions followed by the regular genre shelves */}
      {visibleLibraryShelves.map((shelf, shelfIdx) => {
        const isFeaturedShelf = isFeaturedRecentShelf(shelf.filterKind);
        const isHolidayShelf = shelf.filterKind === 'holiday';
        const isRemembranceShelf = shelf.filterKind === 'remembrance';
        const isValentineShelf = shelf.filterKind === 'valentine';
        const isHalloweenShelf = shelf.filterKind === 'halloween';

        if (isHolidayShelf || isRemembranceShelf || isValentineShelf || isHalloweenShelf) {
          const seasonalKind = isRemembranceShelf
            ? 'remembrance'
            : isValentineShelf
              ? 'valentine'
              : isHalloweenShelf
                ? 'halloween'
                : 'holiday';
          const canManageTheme = Boolean(
            isAdmin && onToggleSeasonalExclusion && isSeasonalThemeShelfId(shelf.id)
          );
          const excludedItems = canManageTheme
            ? (seasonalExclusions[shelf.id] || [])
                .map((id) => catalogById.get(id))
                .filter((m): m is MediaItem => Boolean(m))
            : [];
          const isExcludedOpen = expandedExcludedShelfId === shelf.id;
          const adminSlot =
            canManageTheme && excludedItems.length > 0 ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedExcludedShelfId((prev) => (prev === shelf.id ? null : shelf.id))
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#090B10]/80 px-2.5 py-1 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    Retirés du thème ({excludedItems.length})
                  </span>
                </button>
                {isExcludedOpen && (
                  <div className="rounded-xl border border-white/15 bg-[#090B10]/90 p-2.5 space-y-2">
                    <p className="text-[11px] text-[#9AA3B2]">
                      Masqués uniquement dans ce dossier thème (les fichiers sources restent intacts).
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {excludedItems.map((exItem) => {
                        const exLabel = isSeriesCatalogEntry(exItem)
                          ? exItem.seriesName || extractSeriesBaseName(exItem) || exItem.title
                          : exItem.title;
                        return (
                          <button
                            key={`restore-${shelf.id}-${exItem.id}`}
                            type="button"
                            onClick={() => onToggleSeasonalExclusion?.(shelf.id, exItem.id, false)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#151A26] px-2.5 py-1 text-xs text-[#F4F5F7] hover:border-[#22C55E] hover:text-[#86EFAC] cursor-pointer"
                            title={`Remettre ${exLabel} dans ${shelf.title}`}
                          >
                            <RotateCcw className="w-3 h-3 shrink-0" />
                            <span className="truncate max-w-[180px]">{exLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : undefined;
          return (
            <SeasonalShelfSection
              key={shelf.id}
              kind={seasonalKind}
              title={shelf.title}
              variant="web"
              adminSlot={adminSlot}
              onAction={() => (onOpenShelf ? onOpenShelf(shelf) : onOpenCategory(shelf.category))}
            >
              {shelf.entries.length === 0 ? (
                <p className="py-3 text-xs text-[#9AA3B2]">
                  Tous les titres de ce dossier thème ont été masqués par un administrateur.
                </p>
              ) : (
              <ProgressiveShelfRow
                items={shelf.entries.slice(0, MAX_SEASONAL_SHELF_CARDS)}
                label={shelf.title}
                getPreloadUrl={(entry) =>
                  getFastCoverUrl(entry.item.posterUrl || entry.item.backdropUrl, 'thumb')
                }
                renderItem={(entry, idx) => {
                  const { item, seriesGroup } = entry;
                  const isGroupedSeries = Boolean(seriesGroup?.isGroupedSeries);
                  const isWatched = isGroupedSeries
                    ? isSeriesItemWatchedFromLookup(seriesWatchLookup, item, progressMap)
                    : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                  return (
                    <MediaPosterCard
                      key={`${shelf.id}-${entry.key}`}
                      item={item}
                      inVault={vaultIdSet.has(item.id)}
                      savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                      durationSec={progressMap[item.id]?.durationSec || 0}
                      isWatched={isWatched}
                      inWatchlist={isMediaInCollectionLookup(watchlistLookup, item, isGroupedSeries)}
                      isFavorite={isMediaInCollectionLookup(favoritesLookup, item, isGroupedSeries)}
                      priority={shelfIdx === 0 && idx < 5}
                      featured
                      seriesGroup={seriesGroup}
                      actionAsSeriesGroup={isGroupedSeries}
                      isFollowing={Boolean(
                        getContentFollowKey(item) && followedContentKeys.has(getContentFollowKey(item)!)
                      )}
                      onToggleFollowItem={onToggleFollow}
                      onSelectItem={handleSelectCardItem}
                      onToggleWatchedItem={onToggleWatched}
                      onToggleWatchlistItem={onToggleWatchlist}
                      onToggleFavoriteItem={onToggleFavorite}
                      onExcludeFromTheme={
                        canManageTheme
                          ? (targetItem) => onToggleSeasonalExclusion?.(shelf.id, targetItem.id, true)
                          : undefined
                      }
                    />
                  );
                }}
              />
              )}
            </SeasonalShelfSection>
          );
        }

        return (
        <section
          key={shelf.id}
          className={
            isFeaturedShelf
              ? 'playon-shelf-section relative space-y-4 overflow-hidden rounded-3xl border border-[#FB923C]/30 bg-gradient-to-br from-[#FB923C]/[0.16] via-[#261810]/85 to-[#0C1018] p-3.5 shadow-lg shadow-black/25 sm:space-y-5 sm:p-5'
              : 'playon-shelf-section space-y-3'
          }
        >
          {isFeaturedShelf && (
            <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-[#FB923C]/20 blur-3xl" />
          )}
          <button
            type="button"
            onClick={() => (onOpenShelf ? onOpenShelf(shelf) : onOpenCategory(shelf.category))}
            className="relative w-full text-left group/header cursor-pointer focus-visible:outline-none block"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  {isFeaturedShelf && (
                    <Sparkles className="h-4 w-4 shrink-0 text-[#FDBA74]" />
                  )}
                  <span className={`truncate font-bold tracking-tight text-[#F4F5F7] transition-colors group-hover/header:text-[#FB923C] ${
                    isFeaturedShelf
                      ? 'text-lg sm:text-2xl'
                      : 'text-[17px] sm:text-xl'
                  }`}>
                    {shelf.title}
                  </span>
                  {isFeaturedShelf && (
                    <span className="shrink-0 rounded-full border border-[#FB923C]/30 bg-[#FB923C]/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.16em] text-[#FDBA74]">
                      Récent
                    </span>
                  )}
                </span>
              </span>
              <span className="inline-flex items-center gap-1 shrink-0 text-xs font-medium text-[#9AA3B2] group-hover/header:text-[#FB923C] transition-colors">
                {isFeaturedShelf && <span className="hidden sm:inline">Tout afficher</span>}
                <ChevronRight className="w-5 h-5 text-[#F4F5F7] group-hover/header:text-[#FB923C] transition-colors shrink-0" />
              </span>
            </div>
          </button>

          <div className="relative">
          <ProgressiveShelfRow
            items={
              shelf.filterKind === 'recent-films'
                ? shelf.entries
                : shelf.entries.slice(
                    0,
                    isFeaturedShelf ? RECENT_SHELF_LIMIT : MAX_SHELF_CARDS
                  )
            }
            label={shelf.title}
            getPreloadUrl={(entry) =>
              getFastCoverUrl(entry.item.posterUrl || entry.item.backdropUrl, 'thumb')
            }
            renderItem={(entry, idx) => {
              const { item, seriesGroup, seasonNumber, seasonEpisodeCount } = entry;
              const isSeasonEntry = Boolean(seasonNumber && seasonNumber > 0);
              const isGroupedSeries = Boolean(seriesGroup?.isGroupedSeries);
              const isSeriesAction = isGroupedSeries || isSeasonEntry;
              const isWatched = isSeasonEntry
                ? isSeriesSeasonWatchedFromLookup(seriesWatchLookup, item, seasonNumber!, progressMap)
                : isGroupedSeries
                  ? isSeriesItemWatchedFromLookup(seriesWatchLookup, item, progressMap)
                  : isWatchEntryCompleted(progressMap[item.id], item.durationSec);

              return (
                <MediaPosterCard
                  key={`${shelf.id}-${entry.key}`}
                  item={item}
                  inVault={vaultIdSet.has(item.id)}
                  savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                  durationSec={progressMap[item.id]?.durationSec || 0}
                  isWatched={isWatched}
                  inWatchlist={isMediaInCollectionLookup(watchlistLookup, item, isSeriesAction)}
                  isFavorite={isMediaInCollectionLookup(favoritesLookup, item, isSeriesAction)}
                  priority={shelfIdx === 0 && idx < 5}
                  featured={isFeaturedShelf}
                  seriesGroup={seriesGroup}
                  actionAsSeriesGroup={isSeriesAction}
                  seasonSpotlight={
                    isSeasonEntry
                      ? {
                          seasonNumber: seasonNumber!,
                          episodeCount: seasonEpisodeCount || 1,
                        }
                      : undefined
                  }
                  isFollowing={Boolean(getContentFollowKey(item) && followedContentKeys.has(getContentFollowKey(item)!))}
                  onToggleFollowItem={onToggleFollow}
                  onSelectItem={handleSelectCardItem}
                  onToggleWatchedItem={onToggleWatched}
                  onToggleWatchlistItem={onToggleWatchlist}
                  onToggleFavoriteItem={onToggleFavorite}
                />
              );
            }}
          />
          </div>
        </section>
        );
      })}

      {visibleShelfCount < shuffledLibraryShelves.length && (
        <div ref={shelfLoadSentinelRef} aria-hidden="true" className="h-4 w-full" />
      )}
    </div>
  );
});
