import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Music2, Play, Search } from 'lucide-react';
import type { MediaItem } from '../types/media';
import { getFastCoverUrl } from '../utils/format';
import {
  filterAndSortMusicTracks,
  type MusicSortDirection,
} from '../utils/musicLibrary';

interface MusicLibraryViewProps {
  catalog: MediaItem[];
  onPlay: (item: MediaItem) => void;
  isAdmin: boolean;
  onConfigureStreamBridge: () => void;
}

function formatBitrate(bitrateKbps?: number): string {
  if (!bitrateKbps || !Number.isFinite(bitrateKbps)) return '—';
  return bitrateKbps >= 1000
    ? `${(bitrateKbps / 1000).toFixed(1)} Mb/s`
    : `${Math.round(bitrateKbps)} kb/s`;
}

export function MusicLibraryView({
  catalog,
  onPlay,
  isAdmin,
  onConfigureStreamBridge,
}: MusicLibraryViewProps) {
  const [query, setQuery] = useState('');
  const [sortDirection, setSortDirection] = useState<MusicSortDirection>('asc');
  const tracks = useMemo(
    () => filterAndSortMusicTracks(catalog, query, sortDirection),
    [catalog, query, sortDirection]
  );
  const totalTracks = useMemo(
    () =>
      catalog.filter((item) => item.mediaKind === 'audio' && item.category === 'Musique')
        .length,
    [catalog]
  );

  return (
    <section className="mx-auto w-full max-w-7xl space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Music2 className="h-6 w-6 text-[#FB923C]" />
            <h1 className="text-2xl font-bold text-[#F4F5F7]">Musique</h1>
          </div>
          <p className="mt-1 text-sm text-[#9AA3B2]">
            {totalTracks} morceau{totalTracks === 1 ? '' : 'x'} dans la bibliothèque
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="relative min-w-0 sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Rechercher titre, artiste, album…"
              aria-label="Rechercher dans la musique"
              className="min-h-10 w-full rounded-xl border border-white/10 bg-[#11151E] pl-9 pr-3 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:border-[#FB923C] focus:outline-none"
            />
          </label>
          <button
            type="button"
            onClick={() =>
              setSortDirection((direction) => (direction === 'asc' ? 'desc' : 'asc'))
            }
            aria-label={
              sortDirection === 'asc'
                ? 'Tri alphabétique croissant, cliquer pour décroissant'
                : 'Tri alphabétique décroissant, cliquer pour croissant'
            }
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#11151E] px-3 text-sm text-[#D1D5DB] hover:border-[#FB923C]/50 hover:text-white"
          >
            {sortDirection === 'asc' ? (
              <ArrowDown className="h-4 w-4" />
            ) : (
              <ArrowUp className="h-4 w-4" />
            )}
            {sortDirection === 'asc' ? 'A → Z' : 'Z → A'}
          </button>
        </div>
      </header>

      <aside className="flex flex-col gap-3 rounded-2xl border border-[#FB923C]/20 bg-[#11151E] p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm leading-relaxed text-[#9AA3B2]">
          StreamBridge peut lire les morceaux de cette bibliothèque et synchroniser les playlists
          sans copier les fichiers audio.
        </p>
        {isAdmin && (
          <button
            type="button"
            onClick={onConfigureStreamBridge}
            className="shrink-0 rounded-lg border border-[#FB923C]/40 px-3 py-2 text-xs font-medium text-[#FDBA74] hover:bg-[#FB923C]/10"
          >
            Configurer StreamBridge
          </button>
        )}
      </aside>

      <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#11151E]">
        <div className="hidden grid-cols-[64px_minmax(12rem,2fr)_minmax(8rem,1.2fr)_minmax(8rem,1.2fr)_minmax(7rem,1fr)_minmax(5rem,0.7fr)_72px] items-center gap-3 border-b border-white/[0.08] px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-[#6B7280] md:grid">
          <span>Cover art</span>
          <span>Titre</span>
          <span>Artiste</span>
          <span>Album</span>
          <span>Genre</span>
          <span>Débit</span>
          <span className="sr-only">Lecture</span>
        </div>

        {tracks.length > 0 ? (
          <ul className="divide-y divide-white/[0.06]">
            {tracks.map((track) => {
              const coverUrl = getFastCoverUrl(track.posterUrl, 'thumb');
              return (
                <li
                  key={track.id}
                  className="grid grid-cols-[48px_minmax(0,1fr)_40px] items-center gap-3 px-3 py-3 sm:px-4 md:grid-cols-[64px_minmax(12rem,2fr)_minmax(8rem,1.2fr)_minmax(8rem,1.2fr)_minmax(7rem,1fr)_minmax(5rem,0.7fr)_72px]"
                >
                  <div className="relative flex h-12 w-12 items-center justify-center overflow-hidden rounded-lg bg-[#090B10] text-[#FB923C] md:h-14 md:w-14">
                    <Music2 className="h-6 w-6" />
                    {coverUrl && (
                      <img
                        src={coverUrl}
                        alt=""
                        loading="lazy"
                        onError={(event) => {
                          event.currentTarget.style.display = 'none';
                        }}
                        className="absolute h-12 w-12 rounded-lg object-cover md:h-14 md:w-14"
                      />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#F4F5F7]">
                      {track.title || track.filename}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-[#9AA3B2] md:hidden">
                      {[track.artistName, track.collectionName, track.genre, formatBitrate(track.bitrateKbps)]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <span className="hidden truncate text-sm text-[#D1D5DB] md:block">
                    {track.artistName || '—'}
                  </span>
                  <span className="hidden truncate text-sm text-[#9AA3B2] md:block">
                    {track.collectionName || '—'}
                  </span>
                  <span className="hidden truncate text-sm text-[#9AA3B2] md:block">
                    {track.genre || '—'}
                  </span>
                  <span className="hidden whitespace-nowrap font-mono text-xs text-[#9AA3B2] md:block">
                    {formatBitrate(track.bitrateKbps)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onPlay(track)}
                    aria-label={`Lire ${track.title}`}
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FB923C]/15 text-[#FDBA74] hover:bg-[#FB923C] hover:text-[#090B10] md:ml-auto"
                  >
                    <Play className="h-4 w-4 fill-current" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-5 py-12 text-center text-sm text-[#9AA3B2]">
            {totalTracks === 0
              ? 'Aucun morceau dans la bibliothèque Musique pour le moment.'
              : 'Aucun morceau ne correspond à cette recherche.'}
          </p>
        )}
      </div>
    </section>
  );
}
