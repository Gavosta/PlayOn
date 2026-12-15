import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Shuffle,
  Trash2,
} from 'lucide-react';
import type { MediaItem, MusicPlaylist, MusicRepeatMode } from '../types/media';
import { getFastCoverUrl } from '../utils/format';
import {
  buildMusicPlaybackQueue,
  extractMusicGenres,
  filterAndSortMusicTracks,
  getMusicTrackGenre,
  type MusicSortDirection,
} from '../utils/musicLibrary';

interface MusicLibraryViewProps {
  catalog: MediaItem[];
  authToken: string | null;
  shuffle: boolean;
  onShuffleChange: (enabled: boolean) => void;
  repeatMode: MusicRepeatMode;
  onRepeatModeChange: (mode: MusicRepeatMode) => void;
  onPlay: (
    item: MediaItem,
    queue: MediaItem[],
    shuffle: boolean,
    repeatMode: MusicRepeatMode
  ) => void;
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
  authToken,
  shuffle,
  onShuffleChange,
  repeatMode,
  onRepeatModeChange,
  onPlay,
  isAdmin,
  onConfigureStreamBridge,
}: MusicLibraryViewProps) {
  const [query, setQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('');
  const [sortDirection, setSortDirection] = useState<MusicSortDirection>('asc');
  const [selectedTrackIds, setSelectedTrackIds] = useState<Set<string>>(new Set());
  const [playlistName, setPlaylistName] = useState('');
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [playlistError, setPlaylistError] = useState('');
  const [isSavingPlaylist, setIsSavingPlaylist] = useState(false);
  const availableGenres = useMemo(() => extractMusicGenres(catalog), [catalog]);
  const effectiveGenreFilter = useMemo(
    () => (availableGenres.includes(selectedGenre) ? selectedGenre : ''),
    [availableGenres, selectedGenre]
  );
  const tracks = useMemo(
    () => filterAndSortMusicTracks(catalog, query, sortDirection, effectiveGenreFilter),
    [catalog, query, sortDirection, effectiveGenreFilter]
  );
  const totalTracks = useMemo(
    () =>
      catalog.filter((item) => item.mediaKind === 'audio' && item.category === 'Musique')
        .length,
    [catalog]
  );

  const playlistRequest = useCallback(
    async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (authToken) headers.set('Authorization', `Bearer ${authToken}`);
      if (init?.body) headers.set('Content-Type', 'application/json');
      const response = await fetch(url, {
        ...init,
        headers,
        credentials: 'same-origin',
      });
      if (!response.ok) {
        const result = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(result?.error || 'Impossible de synchroniser les playlists.');
      }
      return response.json() as Promise<{ playlists?: MusicPlaylist[]; playlist?: MusicPlaylist }>;
    },
    [authToken]
  );

  const refreshPlaylists = useCallback(async () => {
    try {
      const result = await playlistRequest('/api/music/playlists');
      setPlaylists(result.playlists || []);
      setPlaylistError('');
    } catch (error) {
      setPlaylistError(
        error instanceof Error ? error.message : 'Impossible de charger les playlists.'
      );
    }
  }, [playlistRequest]);

  useEffect(() => {
    void refreshPlaylists();
  }, [refreshPlaylists]);

  const startPlayback = (queue: MediaItem[], firstTrackId: string) => {
    const playbackQueue = buildMusicPlaybackQueue(
      queue,
      firstTrackId,
      shuffle
    );
    const firstTrack = playbackQueue[0];
    if (firstTrack) onPlay(firstTrack, playbackQueue, shuffle, repeatMode);
  };

  const createPlaylist = async () => {
    const name = playlistName.trim();
    if (!name || selectedTrackIds.size === 0) return;
    const trackIds = filterAndSortMusicTracks(catalog, '', sortDirection)
      .filter((track) => selectedTrackIds.has(track.id))
      .map((track) => track.id);
    if (trackIds.length === 0) return;
    setIsSavingPlaylist(true);
    setPlaylistError('');
    try {
      const generatedId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/-/g, '')
          : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
      const result = await playlistRequest('/api/music/playlists', {
        method: 'PUT',
        body: JSON.stringify({
          playlist: {
            id: `playlist_${generatedId}`,
            name,
            description: '',
            trackIds,
          },
        }),
      });
      if (result.playlist) {
        const savedPlaylist = result.playlist;
        setPlaylists((current) => [savedPlaylist, ...current]);
      }
      setPlaylistName('');
      setSelectedTrackIds(new Set());
    } catch (error) {
      setPlaylistError(
        error instanceof Error ? error.message : 'Impossible d’enregistrer la playlist.'
      );
    } finally {
      setIsSavingPlaylist(false);
    }
  };

  const deletePlaylist = async (playlist: MusicPlaylist) => {
    setPlaylistError('');
    try {
      await playlistRequest(`/api/music/playlists/${encodeURIComponent(playlist.id)}`, {
        method: 'DELETE',
      });
      setPlaylists((current) => current.filter((entry) => entry.id !== playlist.id));
    } catch (error) {
      setPlaylistError(
        error instanceof Error ? error.message : 'Impossible de supprimer la playlist.'
      );
    }
  };

  const getPlaylistTracks = (playlist: MusicPlaylist) => {
    const byId = new Map(
      catalog
        .filter((item) => item.mediaKind === 'audio' && item.category === 'Musique')
        .map((item) => [item.id, item])
    );
    return playlist.trackIds
      .map((trackId) => byId.get(trackId))
      .filter((track): track is MediaItem => Boolean(track));
  };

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
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <label className="relative min-w-0 sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
            <input
              id="music-library-search"
              name="music-library-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Rechercher titre, artiste, album, genre…"
              aria-label="Rechercher dans la musique"
              className="min-h-10 w-full rounded-xl border border-white/10 bg-[#11151E] pl-9 pr-3 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:border-[#FB923C] focus:outline-none"
            />
          </label>
          {availableGenres.length > 0 && (
            <select
              id="music-genre-filter"
              name="music-genre-filter"
              value={effectiveGenreFilter}
              onChange={(event) => setSelectedGenre(event.target.value)}
              aria-label="Filtrer par genre musical"
              className="min-h-10 rounded-xl border border-white/10 bg-[#11151E] px-3 text-sm text-[#D1D5DB] focus:border-[#FB923C] focus:outline-none cursor-pointer"
            >
              <option value="">Tous les genres ({availableGenres.length})</option>
              {availableGenres.map((genreName) => (
                <option key={genreName} value={genreName}>
                  {genreName}
                </option>
              ))}
            </select>
          )}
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
          <button
            type="button"
            onClick={() => onShuffleChange(!shuffle)}
            aria-pressed={shuffle}
            className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border px-3 text-sm ${
              shuffle
                ? 'border-[#FB923C]/60 bg-[#FB923C]/10 text-[#FDBA74]'
                : 'border-white/10 bg-[#11151E] text-[#D1D5DB]'
            }`}
          >
            <Shuffle className="h-4 w-4" />
            Aléatoire {shuffle ? 'activé' : 'désactivé'}
          </button>
          <button
            type="button"
            onClick={() =>
              onRepeatModeChange(
                repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off'
              )
            }
            aria-label={`Répétition : ${
              repeatMode === 'off'
                ? 'désactivée'
                : repeatMode === 'all'
                  ? 'toute la file'
                  : 'un morceau'
            }`}
            className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border px-3 text-sm ${
              repeatMode !== 'off'
                ? 'border-[#FB923C]/60 bg-[#FB923C]/10 text-[#FDBA74]'
                : 'border-white/10 bg-[#11151E] text-[#D1D5DB]'
            }`}
          >
            <Repeat className="h-4 w-4" />
            {repeatMode === 'off' ? 'Répéter : non' : repeatMode === 'all' ? 'Répéter tout' : 'Répéter 1'}
          </button>
        </div>
      </header>

      <aside className="flex flex-col gap-3 rounded-2xl border border-[#FB923C]/20 bg-[#11151E] p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm leading-relaxed text-[#9AA3B2]">
          Les playlists sont partagées avec StreamBridge : les changements faits dans l’un sont
          disponibles dans l’autre, sans copier les fichiers audio.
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

      <section className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#11151E] p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[#F4F5F7]">Playlists partagées</h2>
          <button
            type="button"
            onClick={() => void refreshPlaylists()}
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-white/10 px-3 text-xs text-[#D1D5DB] hover:border-[#FB923C]/50 hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Synchroniser StreamBridge
          </button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="music-playlist-name"
            name="music-playlist-name"
            value={playlistName}
            onChange={(event) => setPlaylistName(event.target.value)}
            maxLength={120}
            placeholder="Nom de la nouvelle playlist"
            aria-label="Nom de la nouvelle playlist"
            className="min-h-10 min-w-0 flex-1 rounded-xl border border-white/10 bg-[#090B10] px-3 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:border-[#FB923C] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void createPlaylist()}
            disabled={!playlistName.trim() || selectedTrackIds.size === 0 || isSavingPlaylist}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#FB923C] px-4 text-sm font-semibold text-[#090B10] hover:bg-[#FDBA74] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="h-4 w-4" />
            Créer avec {selectedTrackIds.size} morceau{selectedTrackIds.size === 1 ? '' : 'x'}
          </button>
        </div>
        {playlistError && (
          <p role="alert" className="text-sm text-red-300">{playlistError}</p>
        )}
        {playlists.length > 0 && (
          <ul className="divide-y divide-white/[0.06]">
            {playlists.map((playlist) => {
              const playlistTracks = getPlaylistTracks(playlist);
              return (
                <li
                  key={playlist.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#F4F5F7]">
                      {playlist.name}
                    </p>
                    <p className="text-xs text-[#9AA3B2]">
                      {playlistTracks.length} morceau{playlistTracks.length === 1 ? '' : 'x'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => startPlayback(playlistTracks, playlistTracks[0]?.id || '')}
                      disabled={playlistTracks.length === 0}
                      className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-[#FB923C]/15 px-3 text-sm text-[#FDBA74] hover:bg-[#FB923C]/25 disabled:opacity-40"
                    >
                      <Play className="h-4 w-4 fill-current" />
                      Lire
                    </button>
                    <button
                      type="button"
                      onClick={() => void deletePlaylist(playlist)}
                      aria-label={`Supprimer la playlist ${playlist.name}`}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9AA3B2] hover:bg-white/10 hover:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#11151E]">
        {tracks.length > 0 ? (
          <table className="w-full min-w-[860px] table-fixed border-collapse">
            <colgroup>
              <col className="w-12" />
              <col className="w-16" />
              <col className="w-[22%]" />
              <col className="w-[16%]" />
              <col className="w-[20%]" />
              <col className="w-[15%]" />
              <col className="w-[12%]" />
              <col className="w-16" />
            </colgroup>
            <thead>
              <tr className="border-b border-white/[0.08] text-left text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                <th scope="col" className="px-3 py-3">
                  <span className="sr-only">Sélection</span>
                </th>
                <th scope="col" className="px-2 py-3">Cover art</th>
                <th scope="col" className="px-3 py-3">Titre</th>
                <th scope="col" className="px-3 py-3">Artiste</th>
                <th scope="col" className="px-3 py-3">Album</th>
                <th scope="col" className="px-3 py-3">Genre</th>
                <th scope="col" className="px-3 py-3">Débit</th>
                <th scope="col" className="px-2 py-3">
                  <span className="sr-only">Lecture</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {tracks.map((track) => {
                const coverUrl = getFastCoverUrl(track.posterUrl, 'thumb');
                const trackGenre = getMusicTrackGenre(track);
                return (
                  <tr key={track.id} className="hover:bg-white/[0.025]">
                    <td className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedTrackIds((current) => {
                            const next = new Set(current);
                            if (next.has(track.id)) next.delete(track.id);
                            else next.add(track.id);
                            return next;
                          })
                        }
                        aria-label={`${selectedTrackIds.has(track.id) ? 'Retirer' : 'Ajouter'} ${track.title} ${
                          selectedTrackIds.has(track.id) ? 'de' : 'à'
                        } la sélection`}
                        aria-pressed={selectedTrackIds.has(track.id)}
                        className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                          selectedTrackIds.has(track.id)
                            ? 'bg-[#FB923C]/20 text-[#FDBA74]'
                            : 'text-[#6B7280] hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {selectedTrackIds.has(track.id) ? (
                          <Check className="h-4 w-4" />
                        ) : (
                          <Plus className="h-4 w-4" />
                        )}
                      </button>
                    </td>
                    <td className="px-2 py-3">
                      <div className="relative flex h-12 w-12 items-center justify-center overflow-hidden rounded-lg bg-[#090B10] text-[#FB923C]">
                        <Music2 className="h-6 w-6" />
                        {coverUrl && (
                          <img
                            src={coverUrl}
                            alt=""
                            loading="lazy"
                            onError={(event) => {
                              event.currentTarget.style.display = 'none';
                            }}
                            className="absolute h-full w-full rounded-lg object-cover"
                          />
                        )}
                      </div>
                    </td>
                    <th scope="row" className="px-3 py-3 text-left">
                      <p className="truncate text-sm font-semibold text-[#F4F5F7]">
                        {track.title || track.filename}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-[#9AA3B2] md:hidden">
                        {[track.artistName, track.collectionName, trackGenre, formatBitrate(track.bitrateKbps)]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </th>
                    <td className="truncate px-3 py-3 text-sm text-[#D1D5DB]">
                      {track.artistName || '—'}
                    </td>
                    <td className="truncate px-3 py-3 text-sm text-[#9AA3B2]">
                      {track.collectionName || '—'}
                    </td>
                    <td className="truncate px-3 py-3 text-sm text-[#9AA3B2]">
                      {trackGenre || '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-[#9AA3B2]">
                      {formatBitrate(track.bitrateKbps)}
                    </td>
                    <td className="px-2 py-3">
                      <button
                        type="button"
                        onClick={() => startPlayback(tracks, track.id)}
                        aria-label={`Lire ${track.title}`}
                        className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FB923C]/15 text-[#FDBA74] hover:bg-[#FB923C] hover:text-[#090B10]"
                      >
                        <Play className="h-4 w-4 fill-current" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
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
