import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  Eye,
  Film,
  Layers,
  Music,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Tv,
} from 'lucide-react';
import type { FavoriteEntry, MediaItem, WatchlistEntry, WatchProgressEntry } from '../types/media';
import { FavoriteHeartIcon } from './FavoriteHeartIcon';
import {
  getFastCoverUrl,
  isMediaInFavorites,
  isMediaInWatchlist,
  isWatchEntryCompleted,
} from '../utils/format';
import type { MediaCollectionGroup } from '../utils/mediaOrganization';
import { normalizeSearchText } from '../utils/search';

interface CollectionDetailViewProps {
  collection: MediaCollectionGroup;
  progressMap: Record<string, WatchProgressEntry>;
  watchlist?: WatchlistEntry[];
  favorites?: FavoriteEntry[];
  disableHistory: boolean;
  isAdmin: boolean;
  onBack: () => void;
  onPlay: (item: MediaItem, options?: { trailer?: boolean; startFromBeginning?: boolean }) => void;
  onSelectMedia: (item: MediaItem, seasonNumber?: number) => void;
  onEditMedia?: (item: MediaItem) => void;
  onToggleWatched?: (item: MediaItem, isSeriesGroup?: boolean, explicitWatched?: boolean) => void;
  onToggleWatchlist?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  onToggleFavorite?: (item: MediaItem, isSeriesGroup?: boolean) => void;
}

export function SagaPosterArt({
  collection,
  size = 'card',
}: {
  collection: MediaCollectionGroup;
  size?: 'card' | 'hero';
}) {
  const moviePosters = collection.movies
    .map((m) => m.posterUrl || m.backdropUrl)
    .filter(Boolean);
  const uniquePosters = Array.from(new Set(moviePosters));

  // If 4+ distinct movie posters exist and there isn't a custom dedicated collection cover,
  // or when size === 'card' and multiple movies exist, render a crisp 2x2 collage on cards
  // while hero shows the primary lead poster cleanly (matching the Plex screenshot).
  if (size === 'card' && uniquePosters.length >= 2) {
    const tiles = [
      uniquePosters[0],
      uniquePosters[1],
      uniquePosters[2] || uniquePosters[1],
      uniquePosters[3] || uniquePosters[0],
    ];
    return (
      <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-[1.5px] bg-[#090B10]">
        {tiles.map((src, idx) => (
          <img
            key={`${collection.id}-tile-${idx}`}
            src={getFastCoverUrl(src, 'thumb')}
            alt={collection.title}
            width={180}
            height={270}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ))}
      </div>
    );
  }

  const primaryPoster = collection.posterUrl || uniquePosters[0] || '';
  if (primaryPoster) {
    return (
      <img
        src={getFastCoverUrl(primaryPoster, size === 'hero' ? 'hero' : 'thumb')}
        alt={collection.title}
        decoding="async"
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover"
      />
    );
  }

  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-4 bg-gradient-to-br from-[#1B2232] via-[#11151E] to-[#090B10]">
      <Layers className="w-10 h-10 text-[#FB923C]" />
      <span className="text-xs font-semibold text-[#D1D5DB] text-center line-clamp-2">
        {collection.title}
      </span>
    </div>
  );
}

function matchesCollectionSearch(
  values: Array<string | number | undefined>,
  normalizedQuery: string
): boolean {
  return (
    !normalizedQuery ||
    values.some((value) => normalizeSearchText(value).includes(normalizedQuery))
  );
}

export function CollectionDetailView({
  collection,
  progressMap,
  watchlist = [],
  favorites = [],
  disableHistory,
  isAdmin,
  onBack,
  onPlay,
  onSelectMedia,
  onEditMedia,
  onToggleWatched,
  onToggleWatchlist,
  onToggleFavorite,
}: CollectionDetailViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const normalizedQuery = normalizeSearchText(searchQuery);
  const visibleMovies = useMemo(
    () =>
      collection.movies.filter((item) =>
        matchesCollectionSearch([item.title, item.year], normalizedQuery)
      ),
    [collection.movies, normalizedQuery]
  );
  const visibleAlbums = useMemo(
    () =>
      collection.albums.filter((album) =>
        matchesCollectionSearch(
          [album.title, album.artistName, album.subtitle, album.year],
          normalizedQuery
        )
      ),
    [collection.albums, normalizedQuery]
  );
  const visibleSeriesGroups = useMemo(
    () =>
      collection.seriesGroups.filter((group) =>
        matchesCollectionSearch(
          [group.seriesName, group.representative.title, group.representative.year],
          normalizedQuery
        )
      ),
    [collection.seriesGroups, normalizedQuery]
  );
  const leadMovie = collection.movies[0] || collection.seriesGroups[0]?.representative;

  // Determine the next unwatched or in-progress film to play cleanly on primary CTA
  const nextPlayableMovie = (() => {
    if (!disableHistory) {
      const inProgress = collection.movies
        .filter((m) => {
          const entry = progressMap[m.id];
          const dur = m.durationSec || entry?.durationSec || 0;
          return (
            entry &&
            (entry.positionSec || 0) > 2 &&
            !isWatchEntryCompleted(entry, dur)
          );
        })
        .sort(
          (a, b) =>
            (progressMap[b.id]?.updatedAt || 0) - (progressMap[a.id]?.updatedAt || 0)
        );
      if (inProgress.length > 0) return inProgress[0];

      const nextUnwatched = collection.movies.find(
        (m) => !isWatchEntryCompleted(progressMap[m.id], m.durationSec)
      );
      if (nextUnwatched) return nextUnwatched;
    }
    return collection.movies[0] || leadMovie;
  })();

  const handlePlayRandom = () => {
    const pool =
      collection.movies.length > 0
        ? collection.movies
        : collection.seriesGroups.map((s) => s.representative);
    if (pool.length === 0) return;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    onPlay(picked, { trailer: false, startFromBeginning: false });
  };

  const allMoviesWatched =
    collection.movies.length > 0 && collection.watchedMovieCount === collection.movies.length;

  const handleToggleAllMoviesWatched = () => {
    if (!onToggleWatched) return;
    const targetState = !allMoviesWatched;
    for (const mv of collection.movies) {
      const currentlyWatched = isWatchEntryCompleted(progressMap[mv.id], mv.durationSec);
      if (currentlyWatched !== targetState) {
        onToggleWatched(mv, false, targetState);
      }
    }
  };

  const heroBackdrop = collection.backdropUrl || collection.posterUrl;

  return (
    <div className="space-y-8">
      {/* Top Return Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#11151E] border border-white/10 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74] transition-colors cursor-pointer min-h-[42px]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Retour aux Sagas &amp; Suites</span>
        </button>

        <span className="text-xs font-mono tabular-nums text-[#9AA3B2]">
          {collection.movies.length} film{collection.movies.length > 1 ? 's' : ''}
          {collection.seriesGroups.length > 0
            ? ` · ${collection.seriesGroups.length} série${collection.seriesGroups.length > 1 ? 's' : ''}`
            : ''}
          {collection.albums.length > 0
            ? ` · ${collection.albums.length} album${collection.albums.length > 1 ? 's' : ''}`
            : ''}
        </span>
      </div>

      <label className="relative block">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#FB923C]" />
        <input
          name="collection-search"
          type="search"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder={`Rechercher dans ${collection.title}…`}
          aria-label={`Rechercher dans ${collection.title}`}
          className="min-h-[42px] w-full rounded-xl border border-white/[0.09] bg-[#11151E] py-2.5 pl-10 pr-4 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:border-[#FB923C]/75 focus:outline-none"
        />
      </label>

      {normalizedQuery &&
        visibleMovies.length + visibleAlbums.length + visibleSeriesGroups.length === 0 && (
          <p className="rounded-xl border border-white/[0.08] bg-[#11151E] p-5 text-center text-sm text-[#9AA3B2]">
            Aucun média de cette collection ne correspond à « {searchQuery.trim()} ».
          </p>
        )}

      {/* Plex-style Atmospheric Hero Banner */}
      <section className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-[#11151E]">
        <div className="relative min-h-[240px] sm:min-h-[280px]">
          {heroBackdrop ? (
            <img
              src={getFastCoverUrl(heroBackdrop, 'hero')}
              alt={collection.title}
              decoding="async"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-35 scale-105 blur-[2px]"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-[#1B2232] via-[#11151E] to-[#090B10]" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#090B10] via-[#090B10]/78 to-[#090B10]/35" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#090B10]/95 via-[#090B10]/70 to-transparent" />

          <div className="relative z-10 p-4 sm:p-6 flex flex-col md:flex-row gap-5 md:gap-6 items-start">
            {/* Tall 2:3 Collection Poster */}
            <div className="group/card relative w-28 sm:w-36 md:w-40 aspect-[2/3] rounded-xl overflow-hidden bg-[#151923] border border-white/15 shadow-2xl shrink-0">
              <SagaPosterArt collection={collection} size="hero" />
              {collection.movies.length > 0 && (onToggleWatched ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleAllMoviesWatched();
                  }}
                  aria-label={
                    allMoviesWatched
                      ? `Vu : marquer toute la saga ${collection.title} comme non vue`
                      : `Non vu : marquer toute la saga ${collection.title} comme vue`
                  }
                  title={
                    allMoviesWatched
                      ? 'Saga vue · cliquer pour marquer non vue'
                      : 'Non vue · cliquer pour marquer toute la saga comme vue'
                  }
                  className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-all active:scale-95 cursor-pointer ${
                    allMoviesWatched
                      ? 'opacity-100 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)] hover:brightness-110'
                      : 'opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 bg-[#090B10]/85 border-white/80 text-white hover:bg-[#22C55E] hover:border-white'
                  }`}
                >
                  {allMoviesWatched ? (
                    <Check className="w-4 h-4 stroke-[3.25]" />
                  ) : (
                    <Eye className="w-4 h-4 stroke-[2.5]" />
                  )}
                </button>
              ) : allMoviesWatched ? (
                <span className="pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]">
                  <Check className="w-4 h-4 stroke-[3.25]" />
                </span>
              ) : null)}
            </div>

            {/* Header Metadata & Compact Action Toolbar */}
            <div className="flex-1 min-w-0 space-y-4 pt-1">
              <div className="space-y-1.5">
                <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#F4F5F7] text-balance leading-tight">
                  {collection.title}
                </h1>

                <p className="text-xs sm:text-sm text-[#D1D5DB]/90 tabular-nums flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {collection.yearRangeLabel && (
                    <>
                      <span className="font-semibold text-[#F4F5F7]">{collection.yearRangeLabel}</span>
                      <span className="text-[#6B7280]">·</span>
                    </>
                  )}
                  <span>
                    {collection.watchedMovieCount} / {collection.movies.length} vus
                  </span>
                </p>
              </div>

              {/* Action Row matching Plex Screenshot */}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {nextPlayableMovie && (
                  <button
                    type="button"
                    onClick={() =>
                      onPlay(nextPlayableMovie, {
                        trailer: false,
                        startFromBeginning: isWatchEntryCompleted(
                          progressMap[nextPlayableMovie.id],
                          nextPlayableMovie.durationSec
                        ),
                      })
                    }
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#F5C518] via-[#FB923C] to-[#F97316] text-[#090B10] font-bold text-xs sm:text-sm shadow-lg hover:brightness-105 active:scale-[0.98] transition-all cursor-pointer min-h-[42px]"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Lire</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handlePlayRandom}
                  title="Lecture aléatoire dans la saga"
                  aria-label="Lecture aléatoire dans la saga"
                  className="inline-flex items-center justify-center w-11 h-[42px] rounded-xl bg-[#171C28]/90 border border-white/15 text-[#F4F5F7] hover:border-[#FB923C]/60 hover:text-[#FDBA74] transition-colors cursor-pointer"
                >
                  <Shuffle className="w-4 h-4" />
                </button>

                {isAdmin && leadMovie && onEditMedia && (
                  <button
                    type="button"
                    onClick={() => onEditMedia(leadMovie)}
                    title="Modifier la collection ou le film principal"
                    aria-label="Modifier la collection"
                    className="inline-flex items-center justify-center w-11 h-[42px] rounded-xl bg-[#171C28]/90 border border-white/15 text-[#F4F5F7] hover:border-[#FB923C]/60 hover:text-[#FDBA74] transition-colors cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                )}

                {onToggleWatched && collection.movies.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleAllMoviesWatched}
                    title={
                      allMoviesWatched
                        ? 'Tout marquer comme non vu'
                        : 'Marquer toute la saga comme vue'
                    }
                    className={`inline-flex items-center gap-1.5 px-3.5 h-[42px] rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      allMoviesWatched
                        ? 'bg-[#22C55E]/15 border-[#22C55E]/50 text-[#22C55E] hover:bg-[#22C55E]/25'
                        : 'bg-[#171C28]/90 border-white/15 text-[#D1D5DB] hover:border-[#22C55E]/55'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{allMoviesWatched ? 'Saga vue' : 'Tout marquer vu'}</span>
                  </button>
                )}
              </div>

              {collection.description ? (
                <p className="text-xs sm:text-sm text-[#D1D5DB] leading-relaxed max-w-2xl line-clamp-4">
                  {collection.description}
                </p>
              ) : (
                <p className="text-xs sm:text-sm text-[#9AA3B2] leading-relaxed max-w-2xl">
                  Tous les volets et suites de la saga {collection.title} classés par ordre chronologique, tout en conservant chaque fichier individuel dans son dossier et sa catégorie d’origine.
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Section 1: Films Grid (7 columns on wide desktop matching screenshot) */}
      <section className={`space-y-4 ${visibleMovies.length === 0 ? 'hidden' : ''}`}>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-base sm:text-lg font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2 tabular-nums">
            <span>
              {visibleMovies.length} Film{visibleMovies.length > 1 ? 's' : ''}
            </span>
          </h2>
          <span className="text-xs text-[#9AA3B2]">Ordre chronologique</span>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-3">
          {visibleMovies.map((item, idx) => {
            const coverSrc = item.posterUrl || item.backdropUrl;
            const entry = progressMap[item.id];
            const dur = item.durationSec || entry?.durationSec || 0;
            const savedSec = disableHistory ? 0 : entry?.positionSec || 0;
            const pct =
              dur > 0 && savedSec > 0
                ? Math.min(100, Math.max(4, Math.round((savedSec / dur) * 100)))
                : 0;
            const isWatched = isWatchEntryCompleted(entry, item.durationSec);
            const inWatchlist = isMediaInWatchlist(watchlist, item, false);
            const isFavorite = isMediaInFavorites(favorites, item, false);

            return (
              <article key={item.id} className="group/card relative flex flex-col space-y-2">
                <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/60 transition-colors shadow-md">
                  <button
                    type="button"
                    onClick={() => onSelectMedia(item)}
                    aria-label={`Ouvrir ${item.title}`}
                    className="block w-full h-full text-left cursor-pointer focus-visible:outline-none"
                  >
                    {coverSrc ? (
                      <img
                        src={getFastCoverUrl(coverSrc, 'thumb')}
                        alt={item.title}
                        width={360}
                        height={540}
                        loading={idx < 8 ? 'eager' : 'lazy'}
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                        <Film className="w-7 h-7 text-[#FB923C]" />
                        <span className="text-[11px] text-[#9AA3B2] text-center line-clamp-2">
                          {item.title}
                        </span>
                      </div>
                    )}

                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                      <span className="w-10 h-10 rounded-full playon-btn-primary flex items-center justify-center shadow-lg">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </span>
                    </div>

                    {pct > 0 && !isWatched && (
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
                        <div className="h-full playon-gradient-bar" style={{ width: `${pct}%` }} />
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
                          ? `Retirer ${item.title} de À visionner`
                          : `Ajouter ${item.title} à visionner`
                      }
                      className={`absolute top-2 left-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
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
                        onToggleWatched(item, false);
                      }}
                      aria-label={
                        isWatched
                          ? `Vu : marquer ${item.title} comme non vu`
                          : `Non vu : marquer ${item.title} comme vu`
                      }
                      title={
                        isWatched
                          ? 'Vu · cliquer pour marquer non vu'
                          : 'Non vu · cliquer pour marquer comme vu'
                      }
                      className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-all active:scale-95 cursor-pointer ${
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
                  )}

                  {onToggleFavorite && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(item, false);
                      }}
                      aria-label={
                        isFavorite
                          ? `Retirer ${item.title} des Favoris`
                          : `Ajouter ${item.title} aux Favoris`
                      }
                      title={
                        isFavorite ? 'Dans vos Favoris (cliquer pour retirer)' : 'Ajouter aux Favoris'
                      }
                      className={`absolute bottom-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                        isFavorite
                          ? 'bg-[#FB7185] border-[#FECDD3] text-white shadow-md'
                          : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB7185] hover:text-[#FB7185]'
                      }`}
                    >
                      <FavoriteHeartIcon active={isFavorite} className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onSelectMedia(item)}
                  className="w-full text-left px-0.5 cursor-pointer focus-visible:outline-none"
                >
                  <p className="text-xs font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors">
                    {item.title}
                  </p>
                  <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">
                    {item.year || item.category}
                  </p>
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {/* Section 2: Albums / Bandes originales matching screenshot */}
      {visibleAlbums.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
              <Music className="w-4 h-4 text-[#FB923C]" />
              <span>Albums dans {collection.title}</span>
            </h2>
            <span className="text-xs font-mono tabular-nums text-[#9AA3B2]">
              {visibleAlbums.length}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3.5 sm:gap-4">
            {visibleAlbums.map((album, idx) => {
              const coverSrc = album.posterUrl || album.backdropUrl;
              const albumWatched = isWatchEntryCompleted(progressMap[album.id], album.durationSec);
              return (
                <article key={album.id} className="group/card flex flex-col space-y-2">
                  <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/60 transition-colors shadow-md">
                    <button
                      type="button"
                      onClick={() => onSelectMedia(album)}
                      aria-label={`Écouter ${album.title}`}
                      className="block w-full h-full text-left cursor-pointer focus-visible:outline-none"
                    >
                      {coverSrc ? (
                        <img
                          src={getFastCoverUrl(coverSrc, 'thumb')}
                          alt={album.title}
                          width={320}
                          height={320}
                          loading={idx < 8 ? 'eager' : 'lazy'}
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                          <Music className="w-8 h-8 text-[#FB923C]" />
                        </div>
                      )}
                      <div className="pointer-events-none absolute inset-0 bg-black/45 opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                        <span className="w-9 h-9 rounded-full playon-btn-primary flex items-center justify-center">
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </span>
                      </div>
                    </button>

                    {onToggleWatched && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatched(album, false);
                        }}
                        aria-label={
                          albumWatched
                            ? `Vu : marquer ${album.title} comme non vu`
                            : `Non vu : marquer ${album.title} comme vu`
                        }
                        title={
                          albumWatched
                            ? 'Vu · cliquer pour marquer non vu'
                            : 'Non vu · cliquer pour marquer comme vu'
                        }
                        className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-all active:scale-95 cursor-pointer ${
                          albumWatched
                            ? 'opacity-100 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)] hover:brightness-110'
                            : 'opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 bg-[#090B10]/85 border-white/80 text-white hover:bg-[#22C55E] hover:border-white'
                        }`}
                      >
                        {albumWatched ? (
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
                          onToggleFavorite(album, false);
                        }}
                        aria-label={
                          isMediaInFavorites(favorites, album, false)
                            ? `Retirer ${album.title} des Favoris`
                            : `Ajouter ${album.title} aux Favoris`
                        }
                        title={
                          isMediaInFavorites(favorites, album, false)
                            ? 'Dans vos Favoris (cliquer pour retirer)'
                            : 'Ajouter aux Favoris'
                        }
                        className={`absolute bottom-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                          isMediaInFavorites(favorites, album, false)
                            ? 'bg-[#FB7185] border-[#FECDD3] text-white shadow-md'
                            : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB7185] hover:text-[#FB7185]'
                        }`}
                      >
                        <FavoriteHeartIcon
                          active={isMediaInFavorites(favorites, album, false)}
                          className="w-4 h-4"
                        />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectMedia(album)}
                    className="w-full text-left px-0.5 cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C]">
                      {album.artistName || album.subtitle || album.title}
                    </p>
                    <p className="text-[11px] text-[#9AA3B2] truncate">{album.title}</p>
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Section 3: TV Shows matching screenshot (with top-right unwatched badge & season count) */}
      {visibleSeriesGroups.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
              <Tv className="w-4 h-4 text-[#FB923C]" />
              <span>Séries TV dans {collection.title}</span>
            </h2>
            <span className="text-xs font-mono tabular-nums text-[#9AA3B2]">
              {visibleSeriesGroups.length}
            </span>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8 gap-3">
            {visibleSeriesGroups.map((sg, idx) => {
              const rep = sg.representative;
              const coverSrc = rep.posterUrl || rep.backdropUrl;
              const seriesWatched = sg.unwatchedCount === 0;
              const seriesFavorite = isMediaInFavorites(favorites, rep, true);
              return (
                <article key={sg.seriesKey} className="group/card flex flex-col space-y-2">
                  <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/60 transition-colors shadow-md">
                    <button
                      type="button"
                      onClick={() => onSelectMedia(rep, rep.seasonNumber || 1)}
                      aria-label={`Ouvrir la série ${sg.seriesName}`}
                      className="block w-full h-full text-left cursor-pointer focus-visible:outline-none"
                    >
                      {coverSrc ? (
                        <img
                          src={getFastCoverUrl(coverSrc, 'thumb')}
                          alt={sg.seriesName}
                          width={360}
                          height={540}
                          loading={idx < 8 ? 'eager' : 'lazy'}
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                          <Tv className="w-7 h-7 text-[#FB923C]" />
                          <span className="text-[11px] text-[#9AA3B2] text-center line-clamp-2">
                            {sg.seriesName}
                          </span>
                        </div>
                      )}

                      {sg.unwatchedCount > 0 && (
                        <span className="pointer-events-none absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-[#F5C518] text-[#090B10] text-[10px] font-bold tabular-nums shadow">
                          {sg.unwatchedCount}
                        </span>
                      )}
                    </button>

                    {onToggleWatched ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatched(rep, true);
                        }}
                        aria-label={
                          seriesWatched
                            ? `Vu : marquer la série ${sg.seriesName} comme non vue`
                            : `Non vu : marquer la série ${sg.seriesName} comme vue`
                        }
                        title={
                          seriesWatched
                            ? 'Série vue · cliquer pour marquer non vue'
                            : 'Non vue · cliquer pour marquer toute la série comme vue'
                        }
                        className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-all active:scale-95 cursor-pointer ${
                          seriesWatched
                            ? 'opacity-100 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)] hover:brightness-110'
                            : 'opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 bg-[#090B10]/85 border-white/80 text-white hover:bg-[#22C55E] hover:border-white'
                        }`}
                      >
                        {seriesWatched ? (
                          <Check className="w-4 h-4 stroke-[3.25]" />
                        ) : (
                          <Eye className="w-4 h-4 stroke-[2.5]" />
                        )}
                      </button>
                    ) : seriesWatched ? (
                      <span className="pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]">
                        <Check className="w-4 h-4 stroke-[3.25]" />
                      </span>
                    ) : null}

                    {onToggleFavorite && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(rep, true);
                        }}
                        aria-label={
                          seriesFavorite
                            ? `Retirer ${sg.seriesName} des Favoris`
                            : `Ajouter ${sg.seriesName} aux Favoris`
                        }
                        title={
                          seriesFavorite
                            ? 'Dans vos Favoris (cliquer pour retirer)'
                            : 'Ajouter aux Favoris'
                        }
                        className={`absolute bottom-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 cursor-pointer ${
                          seriesFavorite
                            ? 'bg-[#FB7185] border-[#FECDD3] text-white shadow-md'
                            : 'bg-[#090B10]/85 border-white/25 text-[#F4F5F7] hover:border-[#FB7185] hover:text-[#FB7185]'
                        }`}
                      >
                        <FavoriteHeartIcon active={seriesFavorite} className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectMedia(rep, rep.seasonNumber || 1)}
                    className="w-full text-left px-0.5 cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C]">
                      {sg.seriesName}
                    </p>
                    <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">
                      {sg.seasonCount > 1 ? `${sg.seasonCount} saisons` : '1 saison'}
                    </p>
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
