import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Music2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Shuffle,
  Trash2,
  X,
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

interface PlaylistApiResponse {
  playlists?: MusicPlaylist[];
  playlist?: MusicPlaylist;
  lastStreamBridgeSyncAt?: number | null;
  pendingSyncCount?: number;
}

function formatBitrate(bitrateKbps?: number): string {
  if (!bitrateKbps || !Number.isFinite(bitrateKbps)) return '—';
  return bitrateKbps >= 1000
    ? `${(bitrateKbps / 1000).toFixed(1)} Mb/s`
    : `${Math.round(bitrateKbps)} kb/s`;
}

function formatSyncTimestamp(timestamp?: number | null): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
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
  const [lastStreamBridgeSyncAt, setLastStreamBridgeSyncAt] = useState<number | null>(null);
  const [playlistError, setPlaylistError] = useState('');
  const [playlistFeedback, setPlaylistFeedback] = useState('');
  const [isRefreshingPlaylists, setIsRefreshingPlaylists] = useState(false);
  const [isSavingPlaylist, setIsSavingPlaylist] = useState(false);

  // Inline editor state for modifying an existing playlist in PlayOn
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editTrackIds, setEditTrackIds] = useState<string[]>([]);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const availableGenres = useMemo(() => extractMusicGenres(catalog), [catalog]);
  const effectiveGenreFilter = useMemo(
    () => (availableGenres.includes(selectedGenre) ? selectedGenre : ''),
    [availableGenres, selectedGenre]
  );
  const tracks = useMemo(
    () => filterAndSortMusicTracks(catalog, query, sortDirection, effectiveGenreFilter),
    [catalog, query, sortDirection, effectiveGenreFilter]
  );
  const musicTracksById = useMemo(
    () =>
      new Map(
        catalog
          .filter((item) => item.mediaKind === 'audio' && item.category === 'Musique')
          .map((item) => [item.id, item])
      ),
    [catalog]
  );
  const totalTracks = musicTracksById.size;
  const pendingSyncCount = useMemo(
    () => playlists.filter((playlist) => Boolean(playlist.pendingSync)).length,
    [playlists]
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
      return response.json() as Promise<PlaylistApiResponse>;
    },
    [authToken]
  );

  const refreshPlaylists = useCallback(
    async (showFeedback = false) => {
      setIsRefreshingPlaylists(true);
      if (showFeedback) setPlaylistFeedback('');
      try {
        const result = await playlistRequest('/api/music/playlists');
        setPlaylists(result.playlists || []);
        setLastStreamBridgeSyncAt(result.lastStreamBridgeSyncAt ?? null);
        setPlaylistError('');
        if (showFeedback) {
          setPlaylistFeedback('Playlists actualisées depuis le serveur.');
        }
      } catch (error) {
        setPlaylistError(
          error instanceof Error ? error.message : 'Impossible de charger les playlists.'
        );
      } finally {
        setIsRefreshingPlaylists(false);
      }
    },
    [playlistRequest]
  );

  useEffect(() => {
    void refreshPlaylists(false);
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

  const upsertPlaylistInState = (savedPlaylist: MusicPlaylist) => {
    setPlaylists((current) =>
      [savedPlaylist, ...current.filter((entry) => entry.id !== savedPlaylist.id)].sort(
        (a, b) => b.updatedAt - a.updatedAt
      )
    );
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
    setPlaylistFeedback('');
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
        upsertPlaylistInState(result.playlist);
      }
      setPlaylistName('');
      setSelectedTrackIds(new Set());
      setPlaylistFeedback(
        'Playlist créée. Elle sera synchronisée lors de la prochaine synchronisation depuis StreamBridge.'
      );
    } catch (error) {
      setPlaylistError(
        error instanceof Error ? error.message : 'Impossible d’enregistrer la playlist.'
      );
    } finally {
      setIsSavingPlaylist(false);
    }
  };

  const startEditingPlaylist = (playlist: MusicPlaylist) => {
    setEditingPlaylistId(playlist.id);
    setEditName(playlist.name);
    setEditDescription(playlist.description || '');
    setEditTrackIds([...playlist.trackIds]);
    setPlaylistError('');
    setPlaylistFeedback('');
  };

  const cancelEditingPlaylist = () => {
    setEditingPlaylistId(null);
    setEditName('');
    setEditDescription('');
    setEditTrackIds([]);
  };

  const moveEditTrack = (index: number, delta: -1 | 1) => {
    setEditTrackIds((current) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= current.length) return current;
      const copy = [...current];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, item);
      return copy;
    });
  };

  const removeEditTrack = (trackId: string) => {
    setEditTrackIds((current) => current.filter((id) => id !== trackId));
  };

  const addSelectedTracksToEdit = () => {
    if (selectedTrackIds.size === 0) return;
    const orderedSelected = filterAndSortMusicTracks(catalog, '', sortDirection)
      .filter((track) => selectedTrackIds.has(track.id))
      .map((track) => track.id);
    setEditTrackIds((current) => {
      const seen = new Set(current);
      const next = [...current];
      for (const id of orderedSelected) {
        if (!seen.has(id)) {
          seen.add(id);
          next.push(id);
        }
      }
      return next;
    });
    setSelectedTrackIds(new Set());
  };

  const saveEditedPlaylist = async (playlist: MusicPlaylist) => {
    const trimmedName = editName.trim();
    if (!trimmedName) {
      setPlaylistError('Le nom de la playlist ne peut pas être vide.');
      return;
    }
    setIsSavingEdit(true);
    setPlaylistError('');
    setPlaylistFeedback('');
    try {
      const result = await playlistRequest('/api/music/playlists', {
        method: 'PUT',
        body: JSON.stringify({
          playlist: {
            id: playlist.id,
            name: trimmedName,
            description: editDescription.trim(),
            trackIds: editTrackIds,
          },
        }),
      });
      if (result.playlist) {
        upsertPlaylistInState(result.playlist);
      }
      cancelEditingPlaylist();
      setPlaylistFeedback(
        'Modifications enregistrées. Elles seront transmises à StreamBridge lors de la prochaine synchronisation.'
      );
    } catch (error) {
      setPlaylistError(
        error instanceof Error ? error.message : 'Impossible de modifier la playlist.'
      );
    } finally {
      setIsSavingEdit(false);
    }
  };

  const deletePlaylist = async (playlist: MusicPlaylist) => {
    setPlaylistError('');
    setPlaylistFeedback('');
    try {
      await playlistRequest(`/api/music/playlists/${encodeURIComponent(playlist.id)}`, {
        method: 'DELETE',
      });
      setPlaylists((current) => current.filter((entry) => entry.id !== playlist.id));
      if (editingPlaylistId === playlist.id) {
        cancelEditingPlaylist();
      }
      setPlaylistFeedback(
        'Playlist supprimée. La suppression sera répercutée lors de la prochaine synchronisation StreamBridge.'
      );
    } catch (error) {
      setPlaylistError(
        error instanceof Error ? error.message : 'Impossible de supprimer la playlist.'
      );
    }
  };

  const getPlaylistTracks = (playlist: MusicPlaylist) => {
    const playableIds = playlist.playableTrackIds ?? playlist.trackIds;
    return playableIds
      .map((trackId) => musicTracksById.get(trackId))
      .filter((track): track is MediaItem => Boolean(track));
  };

  const lastSyncLabel = formatSyncTimestamp(lastStreamBridgeSyncAt);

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
        <div className="space-y-1">
          <p className="text-sm leading-relaxed text-[#9AA3B2]">
            Les playlists créées dans StreamBridge sont importées automatiquement sur PlayOn lors
            de la synchronisation. Toute modification effectuée ici est renvoyée à StreamBridge à
            la prochaine synchronisation depuis StreamBridge.
          </p>
          {(lastSyncLabel || pendingSyncCount > 0) && (
            <p className="text-xs text-[#D1D5DB]">
              {lastSyncLabel ? `Dernière synchro StreamBridge : ${lastSyncLabel}` : ''}
              {lastSyncLabel && pendingSyncCount > 0 ? ' · ' : ''}
              {pendingSyncCount > 0
                ? `${pendingSyncCount} modification${pendingSyncCount === 1 ? '' : 's'} en attente de synchro`
                : ''}
            </p>
          )}
        </div>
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[#F4F5F7]">Playlists partagées</h2>
          <button
            type="button"
            onClick={() => void refreshPlaylists(true)}
            disabled={isRefreshingPlaylists}
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-white/10 px-3 text-xs text-[#D1D5DB] hover:border-[#FB923C]/50 hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingPlaylists ? 'animate-spin' : ''}`} />
            Actualiser les playlists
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
        {playlistFeedback && !playlistError && (
          <p role="status" className="text-xs text-[#86EFAC]">{playlistFeedback}</p>
        )}
        {playlists.length === 0 ? (
          <p className="py-2 text-xs text-[#9AA3B2]">
            Aucune playlist pour le moment. Sélectionnez des morceaux ci-dessous pour en créer une,
            ou lancez une synchronisation depuis StreamBridge pour importer vos playlists.
          </p>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {playlists.map((playlist) => {
              const playlistTracks = getPlaylistTracks(playlist);
              const unavailableCount =
                playlist.unavailableTrackCount ??
                Math.max(0, playlist.trackIds.length - playlistTracks.length);
              const isEditing = editingPlaylistId === playlist.id;
              const statusLabel = playlist.pendingSync
                ? 'Modifiée · synchro en attente'
                : playlist.source === 'streambridge'
                  ? 'Importée de StreamBridge'
                  : playlist.lastSyncedAt
                    ? 'Synchronisée'
                    : '';

              return (
                <li
                  key={playlist.id}
                  className="py-3 first:pt-1 last:pb-1"
                >
                  {isEditing ? (
                    <div className="space-y-3 rounded-xl border border-[#FB923C]/30 bg-[#090B10] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-[#FDBA74]">
                          Modifier la playlist
                        </p>
                        <button
                          type="button"
                          onClick={cancelEditingPlaylist}
                          aria-label="Annuler la modification"
                          className="rounded-lg p-1 text-[#9AA3B2] hover:bg-white/10 hover:text-white"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={editName}
                          onChange={(event) => setEditName(event.target.value)}
                          maxLength={120}
                          aria-label="Nom de la playlist"
                          placeholder="Nom de la playlist"
                          className="min-h-10 rounded-lg border border-white/10 bg-[#11151E] px-3 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:border-[#FB923C] focus:outline-none"
                        />
                        <input
                          type="text"
                          value={editDescription}
                          onChange={(event) => setEditDescription(event.target.value)}
                          maxLength={500}
                          aria-label="Description de la playlist"
                          placeholder="Description (optionnelle)"
                          className="min-h-10 rounded-lg border border-white/10 bg-[#11151E] px-3 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:border-[#FB923C] focus:outline-none"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-[#9AA3B2]">
                          {editTrackIds.length} morceau{editTrackIds.length === 1 ? '' : 'x'} dans
                          la playlist
                        </p>
                        {selectedTrackIds.size > 0 && (
                          <button
                            type="button"
                            onClick={addSelectedTracksToEdit}
                            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#FB923C]/40 bg-[#FB923C]/10 px-2.5 text-xs font-medium text-[#FDBA74] hover:bg-[#FB923C]/20"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Ajouter la sélection ({selectedTrackIds.size})
                          </button>
                        )}
                      </div>

                      {editTrackIds.length > 0 ? (
                        <ul className="max-h-56 divide-y divide-white/[0.05] overflow-y-auto rounded-lg border border-white/[0.06] bg-[#11151E]">
                          {editTrackIds.map((trackId, index) => {
                            const track = musicTracksById.get(trackId);
                            return (
                              <li
                                key={`${trackId}-${index}`}
                                className="flex items-center justify-between gap-2 px-3 py-2"
                              >
                                <div className="min-w-0">
                                  <p className="truncate text-xs font-medium text-[#F4F5F7]">
                                    {track ? track.title || track.filename : 'Piste StreamBridge'}
                                  </p>
                                  <p className="truncate text-[11px] text-[#9AA3B2]">
                                    {track
                                      ? [track.artistName, track.collectionName]
                                          .filter(Boolean)
                                          .join(' · ') || 'PlayOn'
                                      : 'Indisponible sur PlayOn (conservée pour StreamBridge)'}
                                  </p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => moveEditTrack(index, -1)}
                                    disabled={index === 0}
                                    aria-label="Monter le morceau"
                                    className="flex h-7 w-7 items-center justify-center rounded-md text-[#9AA3B2] hover:bg-white/10 hover:text-white disabled:opacity-30"
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => moveEditTrack(index, 1)}
                                    disabled={index === editTrackIds.length - 1}
                                    aria-label="Descendre le morceau"
                                    className="flex h-7 w-7 items-center justify-center rounded-md text-[#9AA3B2] hover:bg-white/10 hover:text-white disabled:opacity-30"
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => removeEditTrack(trackId)}
                                    aria-label="Retirer le morceau de la playlist"
                                    className="flex h-7 w-7 items-center justify-center rounded-md text-[#9AA3B2] hover:bg-white/10 hover:text-red-300"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="text-xs text-[#9AA3B2]">
                          Aucun morceau. Cochez des titres dans la bibliothèque ci-dessous puis
                          cliquez sur « Ajouter la sélection ».
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={cancelEditingPlaylist}
                          className="min-h-9 rounded-lg border border-white/10 px-3 text-xs text-[#D1D5DB] hover:bg-white/5"
                        >
                          Annuler
                        </button>
                        <button
                          type="button"
                          onClick={() => void saveEditedPlaylist(playlist)}
                          disabled={!editName.trim() || isSavingEdit}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#FB923C] px-3.5 text-xs font-semibold text-[#090B10] hover:bg-[#FDBA74] disabled:opacity-40"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Enregistrer
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#F4F5F7]">
                          {playlist.name}
                        </p>
                        {playlist.description && (
                          <p className="mt-0.5 truncate text-xs text-[#9AA3B2]">
                            {playlist.description}
                          </p>
                        )}
                        <p className="mt-0.5 text-xs text-[#9AA3B2]">
                          {playlistTracks.length} morceau{playlistTracks.length === 1 ? '' : 'x'}
                          {unavailableCount > 0
                            ? ` · ${unavailableCount} indisponible${unavailableCount === 1 ? '' : 's'} sur PlayOn`
                            : ''}
                          {statusLabel ? ` · ${statusLabel}` : ''}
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
                          onClick={() => startEditingPlaylist(playlist)}
                          aria-label={`Modifier la playlist ${playlist.name}`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9AA3B2] hover:bg-white/10 hover:text-white"
                        >
                          <Pencil className="h-4 w-4" />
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
                    </div>
                  )}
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
