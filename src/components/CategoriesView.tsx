import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Film,
  LayoutGrid,
  Music,
  Play,
  Tv,
} from 'lucide-react';
import type {
  FavoriteEntry,
  MediaCategory,
  MediaItem,
  WatchlistEntry,
  WatchProgressEntry,
} from '../types/media';
import {
  buildSeriesWatchLookup,
  buildWatchCollectionLookup,
  isMediaInCollectionLookup,
  isSeriesItemWatchedFromLookup,
  isWatchEntryCompleted,
} from '../utils/format';
import {
  createRandomShuffleSeed,
  getMediaGenre,
  getShelfShuffleSeed,
  groupCatalogSeriesForDisplay,
  seededShuffleArray,
  type DisplayMediaGroup,
} from '../utils/mediaOrganization';
import { MediaPosterCard } from './MediaShelvesView';
import { isSeriesMediaItem } from './MediaDetailView';

interface CategoriesViewProps {
  catalog: MediaItem[];
  vaultIdSet: Set<string>;
  disableHistory: boolean;
  progressMap: Record<string, WatchProgressEntry>;
  watchlist?: WatchlistEntry[];
  favorites?: FavoriteEntry[];
  shuffleSeed?: number;
  onPlay: (item: MediaItem, trailer?: boolean) => void;
  onOpenDetail: (item: MediaItem, seasonNumber?: number) => void;
  onToggleWatched?: (item: MediaItem, isSeriesGroup?: boolean, explicitWatched?: boolean) => void;
  onToggleWatchlist?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  onToggleFavorite?: (item: MediaItem, isSeriesGroup?: boolean) => void;
}

const ORDERED_CATEGORIES: Array<{
  category: MediaCategory;
  label: string;
}> = [
  { category: 'Film', label: 'Films' },
  { category: 'Séries', label: 'Séries' },
  { category: 'Documentaire', label: 'Documentaires' },
  { category: 'Animation', label: 'Animation' },
  { category: 'Musique', label: 'Musique & Audio' },
  { category: 'Podcast', label: 'Podcasts' },
  { category: 'Personnel', label: 'Vidéos personnelles' },
];

export function CategoriesView({
  catalog,
  vaultIdSet,
  disableHistory,
  progressMap,
  watchlist = [],
  favorites = [],
  shuffleSeed,
  onOpenDetail,
  onToggleWatched,
  onToggleWatchlist,
  onToggleFavorite,
}: CategoriesViewProps) {
  const [localShuffleSeed] = useState<number>(() => createRandomShuffleSeed());
  const effectiveShuffleSeed = shuffleSeed ?? localShuffleSeed;
  const [selectedCategory, setSelectedCategory] = useState<'Toutes' | MediaCategory>('Toutes');
  const [selectedSourceGenre, setSelectedSourceGenre] = useState('Toutes');
  const CATEGORIES_PAGE_SIZE = 36;
  const [visibleLimit, setVisibleLimit] = useState(CATEGORIES_PAGE_SIZE);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const categoryBuckets = useMemo(() => {
    const out: Array<{
      category: MediaCategory;
      label: string;
      groups: DisplayMediaGroup[];
      rawCount: number;
    }> = [];
    const seenCategories = new Set<string>();

    for (const entry of ORDERED_CATEGORIES) {
      seenCategories.add(entry.category);
      const items = catalog.filter((item) => {
        if (entry.category === 'Séries') {
          return isSeriesMediaItem(item);
        }
        return item.category === entry.category && !isSeriesMediaItem(item);
      });
      if (items.length === 0) continue;

      if (entry.category === 'Séries') {
        const canonical = groupCatalogSeriesForDisplay(items, progressMap).sort((a, b) =>
          (a.item.seriesName || a.item.title).localeCompare(
            b.item.seriesName || b.item.title,
            'fr',
            { sensitivity: 'base' }
          )
        );
        const shuffled = seededShuffleArray(
          canonical,
          getShelfShuffleSeed(effectiveShuffleSeed, 'category::series')
        );
        out.push({
          category: entry.category,
          label: entry.label,
          groups: shuffled,
          rawCount: shuffled.length,
        });
      } else {
        const sorted = [...items]
          .sort(
            (a, b) =>
              (b.year || 0) - (a.year || 0) ||
              a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' })
          )
          .map((item): DisplayMediaGroup => ({
            item,
            isGroupedSeries: false,
            episodeCount: 1,
            seasonCount: 0,
          }));
        out.push({
          category: entry.category,
          label: entry.label,
          groups: sorted,
          rawCount: sorted.length,
        });
      }
    }

    // Include any extra dynamic categories found in catalog
    const extraCategories = Array.from(
      new Set(
        catalog
          .filter((item) => !isSeriesMediaItem(item) && !seenCategories.has(item.category))
          .map((item) => item.category)
      )
    );
    for (const extraCat of extraCategories) {
      const items = catalog
        .filter((item) => item.category === extraCat && !isSeriesMediaItem(item))
        .sort(
          (a, b) =>
            (b.year || 0) - (a.year || 0) ||
            a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' })
        )
        .map((item): DisplayMediaGroup => ({
          item,
          isGroupedSeries: false,
          episodeCount: 1,
          seasonCount: 0,
        }));
      if (items.length > 0) {
        out.push({
          category: extraCat,
          label: extraCat,
          groups: items,
          rawCount: items.length,
        });
      }
    }

    return out;
  }, [catalog, effectiveShuffleSeed, progressMap]);

  const filteredGroups = useMemo(() => {
    if (selectedCategory !== 'Toutes') {
      const matched = categoryBuckets.find((b) => b.category === selectedCategory);
      if (!matched) return [];
      if (selectedSourceGenre === 'Toutes') return matched.groups;
      return matched.groups.filter((group) => getMediaGenre(group.item) === selectedSourceGenre);
    }
    return [];
  }, [categoryBuckets, selectedCategory, selectedSourceGenre]);

  const sourceGenres = useMemo(() => {
    if (selectedCategory === 'Toutes') return [];
    const matched = categoryBuckets.find((b) => b.category === selectedCategory);
    if (!matched) return [];
    const genres = Array.from(
      new Set(
        matched.groups
          .map((group) => getMediaGenre(group.item))
          .filter((genre): genre is string => Boolean(genre))
      )
    );
    return genres.sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
  }, [categoryBuckets, selectedCategory]);

  const seriesWatchLookup = useMemo(
    () => buildSeriesWatchLookup(catalog, progressMap),
    [catalog, progressMap]
  );
  const watchlistLookup = useMemo(() => buildWatchCollectionLookup(watchlist), [watchlist]);
  const favoritesLookup = useMemo(() => buildWatchCollectionLookup(favorites), [favorites]);

  const selectCategory = (category: 'Toutes' | MediaCategory) => {
    setSelectedCategory(category);
    setSelectedSourceGenre('Toutes');
    setVisibleLimit(CATEGORIES_PAGE_SIZE);
  };

  useEffect(() => {
    setVisibleLimit(CATEGORIES_PAGE_SIZE);
  }, [selectedCategory, selectedSourceGenre]);

  useEffect(() => {
    if (selectedCategory === 'Toutes') return;
    if (visibleLimit >= filteredGroups.length) return;
    const target = loadMoreRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleLimit((prev) =>
            Math.min(filteredGroups.length, prev + CATEGORIES_PAGE_SIZE)
          );
        }
      },
      { rootMargin: '320px 0px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [selectedCategory, visibleLimit, filteredGroups.length]);

  const renderGroupCard = (
    group: DisplayMediaGroup,
    idx: number,
    keyPrefix: string,
    isPriority = idx < 8
  ) => {
    const { item, isGroupedSeries } = group;
    const isWatched = isGroupedSeries
      ? isSeriesItemWatchedFromLookup(seriesWatchLookup, item, progressMap)
      : isWatchEntryCompleted(progressMap[item.id], item.durationSec);

    return (
      <MediaPosterCard
        key={`${keyPrefix}-${group.item.id}`}
        item={item}
        fluidWidth
        inVault={vaultIdSet.has(item.id)}
        savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
        durationSec={progressMap[item.id]?.durationSec || 0}
        isWatched={isWatched}
        inWatchlist={isMediaInCollectionLookup(watchlistLookup, item, isGroupedSeries)}
        isFavorite={isMediaInCollectionLookup(favoritesLookup, item, isGroupedSeries)}
        priority={isPriority}
        seriesGroup={isGroupedSeries ? group : undefined}
        actionAsSeriesGroup={isGroupedSeries}
        onSelectItem={onOpenDetail}
        onToggleWatchedItem={onToggleWatched}
        onToggleWatchlistItem={onToggleWatchlist}
        onToggleFavoriteItem={onToggleFavorite}
      />
    );
  };

  if (catalog.length === 0) {
    return (
      <section className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-8 sm:p-12 text-center space-y-3">
        <LayoutGrid className="w-10 h-10 text-[#FB923C] mx-auto" />
        <h2 className="text-xl font-bold text-[#F4F5F7]">Aucune catégorie disponible</h2>
        <p className="text-xs sm:text-sm text-[#9AA3B2] max-w-md mx-auto">
          Les films, séries et médias apparaîtront ici dès que le serveur aura indexé le catalogue.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header + Category Filter Bar */}
      <section className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <LayoutGrid className="w-5 h-5 text-[#FB923C]" />
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F4F5F7]">
                Catégories
              </h1>
              <p className="text-xs text-[#9AA3B2]">
                Toutes vos catégories de médias regroupées
              </p>
            </div>
          </div>

          {selectedCategory !== 'Toutes' && (
            <button
              type="button"
              onClick={() => selectCategory('Toutes')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C]/60 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Toutes les catégories</span>
            </button>
          )}
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto playon-no-scrollbar -mx-1 px-1">
          <button
            type="button"
            onClick={() => selectCategory('Toutes')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors min-h-[38px] ${
              selectedCategory === 'Toutes'
                ? 'playon-btn-primary'
                : 'bg-[#090B10] border border-white/[0.08] text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            Toutes
          </button>

          {categoryBuckets.map((bucket) => {
            const active = selectedCategory === bucket.category;
            return (
              <button
                key={bucket.category}
                type="button"
                onClick={() => selectCategory(bucket.category)}
                className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors min-h-[38px] flex items-center gap-1.5 ${
                  active
                    ? 'playon-btn-primary font-semibold'
                    : 'bg-[#090B10] border border-white/[0.08] text-[#D1D5DB] hover:border-[#FB923C]/50 hover:text-[#FDBA74]'
                }`}
              >
                <span>{bucket.label}</span>
              </button>
            );
          })}
        </div>

        {sourceGenres.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto playon-no-scrollbar -mx-1 px-1">
            <button
              type="button"
              onClick={() => setSelectedSourceGenre('Toutes')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                selectedSourceGenre === 'Toutes'
                  ? 'bg-[#FB923C]/20 text-[#FDBA74] border border-[#FB923C]/40'
                  : 'bg-[#090B10] border border-white/[0.08] text-[#9AA3B2]'
              }`}
            >
              Tous les dossiers
            </button>
            {sourceGenres.map((genre) => (
              <button
                key={genre}
                type="button"
                onClick={() => setSelectedSourceGenre(genre)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedSourceGenre === genre
                    ? 'bg-[#FB923C]/20 text-[#FDBA74] border border-[#FB923C]/40'
                    : 'bg-[#090B10] border border-white/[0.08] text-[#9AA3B2] hover:text-[#FDBA74]'
                }`}
              >
                {genre}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Filtered View: Selected Category */}
      {selectedCategory !== 'Toutes' ? (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between gap-3 border-b border-white/[0.07] pb-2.5">
            <h2 className="text-lg sm:text-xl font-bold text-[#F4F5F7]">
              {ORDERED_CATEGORIES.find((c) => c.category === selectedCategory)?.label ||
                selectedCategory}
            </h2>
          </div>

          {filteredGroups.length === 0 ? (
            <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-8 text-center text-sm text-[#9AA3B2]">
              Aucun média dans cette catégorie.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[1800px]:grid-cols-8 gap-4 sm:gap-5">
                {filteredGroups
                  .slice(0, visibleLimit)
                  .map((group, idx) =>
                    renderGroupCard(group, idx, `filtered-${selectedCategory}`, idx < 8)
                  )}
              </div>
              {filteredGroups.length > visibleLimit && (
                <div ref={loadMoreRef} className="flex justify-center pt-4">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleLimit((prev) =>
                        Math.min(filteredGroups.length, prev + CATEGORIES_PAGE_SIZE)
                      )
                    }
                    className="px-5 py-2.5 rounded-xl bg-[#11151E] border border-white/15 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C]/60 cursor-pointer"
                  >
                    Afficher plus ({filteredGroups.length - visibleLimit} restants)
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      ) : (
        /* Default View: All Categories */
        <div className="space-y-10">
          {categoryBuckets.map((bucket, bucketIdx) => (
            <section key={`cat-section-${bucket.category}`} className="space-y-4">
              <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] pb-2.5">
                <button
                  type="button"
                  onClick={() => selectCategory(bucket.category)}
                  className="flex items-baseline gap-2.5 text-left group cursor-pointer"
                >
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] group-hover:text-[#FB923C] transition-colors flex items-center gap-2">
                    {bucket.category === 'Séries' ? (
                      <Tv className="w-4 h-4 text-[#FB923C]" />
                    ) : bucket.category === 'Musique' ? (
                      <Music className="w-4 h-4 text-[#FB923C]" />
                    ) : (
                      <Film className="w-4 h-4 text-[#FB923C]" />
                    )}
                    <span>{bucket.label}</span>
                  </h2>
                </button>

                {bucket.groups.length > 12 && (
                  <button
                    type="button"
                    onClick={() => selectCategory(bucket.category)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] hover:text-[#FB923C] transition-colors cursor-pointer"
                  >
                    <span>Tout voir</span>
                    <Play className="w-3 h-3 fill-current" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[1800px]:grid-cols-8 gap-4 sm:gap-5">
                {bucket.groups
                  .slice(0, 16)
                  .map((group, idx) =>
                    renderGroupCard(
                      group,
                      idx,
                      `cat-${bucket.category}`,
                      bucketIdx === 0 && idx < 6
                    )
                  )}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
