import { memo, useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Disc3,
  ListMusic,
  Mic2,
  Music2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Shuffle,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { MediaItem, MusicPlaylist, MusicRepeatMode } from '../types/media';
import { getFastCoverUrl } from '../utils/format';
import {
  buildMusicPlaybackQueue,
  getMusicTrackGenre,
  type MusicAlbumGroup,
  type MusicArtistGroup,
  type MusicBrowseTab,
  type MusicGenreGroup,
  type MusicSortDirection,
} from '../utils/musicLibrary';
import { normalizeSearchText } from '../utils/search';

const INITIAL_TRACK_LIMIT = 80;
const TRACK_LIMIT_STEP = 80;
const INITIAL_GRID_LIMIT = 60;
const GRID_LIMIT_STEP = 60;
const FR_COLLATOR = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
const FR_GENRE_COLLATOR = new Intl.Collator('fr', { sensitivity: 'base' });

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

function formatTrackDuration(durationSec?: number): string {
  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) return '—';
  const total = Math.round(durationSec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}:${String(remMins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatTotalDuration(durationSec: number): string {
  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) return '';
  const totalMins = Math.round(durationSec / 60);
  if (totalMins < 1) return '< 1 min';
  if (totalMins < 60) return `${totalMins} min`;
  const hrs = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  return remMins > 0 ? `${hrs} h ${remMins} min` : `${hrs} h`;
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

function PlaylistArtwork({
  covers,
  sizeClass,
}: {
  covers: string[];
  sizeClass: string;
}) {
  if (covers.length >= 4) {
    return (
      <div
        className={`grid shrink-0 grid-cols-2 grid-rows-2 overflow-hidden rounded-lg bg-[#0D1017] ${sizeClass}`}
      >
        {covers.slice(0, 4).map((src, idx) => (
          <img
            key={`${src}-${idx}`}
            src={src}
            alt=""
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
            onError={(event) => {
              event.currentTarget.style.visibility = 'hidden';
            }}
            className="h-full w-full object-cover"
          />
        ))}
      </div>
    );
  }
  if (covers.length > 0) {
    return (
      <div
        className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#0D1017] text-[#FB923C] ${sizeClass}`}
      >
        <ListMusic className="h-1/2 w-1/2 opacity-70" />
        <img
          src={covers[0]}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          onError={(event) => {
            event.currentTarget.style.display = 'none';
          }}
          className="absolute inset-0 h-full w-full object-cover"
        />
      </div>
    );
  }
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-lg bg-[#171C28] text-[#FB923C]/85 ${sizeClass}`}
    >
      <ListMusic className="h-1/2 w-1/2" />
    </div>
  );
}

interface MusicTrackRowProps {
  track: MediaItem;
  coverUrl: string;
  trackGenre: string;
  isChecked: boolean;
  onToggleSelect: (trackId: string) => void;
  onPlayTrack: (trackId: string) => void;
}

const MusicTrackRow = memo(function MusicTrackRow({
  track,
  coverUrl,
  trackGenre,
  isChecked,
  onToggleSelect,
  onPlayTrack,
}: MusicTrackRowProps) {
  const mobileMeta = [
    track.artistName,
    track.collectionName,
    trackGenre,
    track.durationSec ? formatTrackDuration(track.durationSec) : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <li
      className={`group grid grid-cols-[32px_42px_minmax(0,1fr)_42px] items-center gap-3 px-3 py-2.5 transition-colors [contain-intrinsic-size:auto_60px] [content-visibility:auto] hover:bg-white/[0.03] md:grid-cols-[36px_44px_minmax(0,2fr)_minmax(0,1.25fr)_minmax(0,1.25fr)_minmax(0,1fr)_78px_56px_44px] md:px-4 ${
        isChecked ? 'bg-[#FB923C]/[0.06]' : ''
      }`}
    >
      <button
        type="button"
        onClick={() => onToggleSelect(track.id)}
        aria-label={`${isChecked ? 'Retirer' : 'Ajouter'} ${track.title} ${
          isChecked ? 'de' : 'à'
        } la sélection`}
        aria-pressed={isChecked}
        className={`flex h-6 w-6 items-center justify-center rounded-md border transition-colors ${
          isChecked
            ? 'border-[#FB923C] bg-[#FB923C]/20 text-[#FDBA74]'
            : 'border-white/15 text-transparent hover:border-white/35 group-hover:text-white/25'
        }`}
      >
        <Check className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        onClick={() => onPlayTrack(track.id)}
        aria-label={`Lire ${track.title}`}
        className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#090B10] text-[#FB923C]/85"
      >
        <Music2 className="h-4.5 w-4.5" />
        {coverUrl && (
          <img
            src={coverUrl}
            alt=""
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
            onError={(event) => {
              event.currentTarget.style.display = 'none';
            }}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
      </button>

      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-[#F4F5F7]">
          {track.title || track.filename}
        </p>
        {mobileMeta && (
          <p className="mt-0.5 truncate text-xs text-[#9AA3B2] md:hidden">{mobileMeta}</p>
        )}
      </div>

      <span className="hidden truncate text-sm text-[#D1D5DB] md:block">
        {track.artistName || '—'}
      </span>
      <span className="hidden truncate text-sm text-[#9AA3B2] md:block">
        {track.collectionName || '—'}
      </span>
      <span className="hidden truncate text-sm text-[#9AA3B2] md:block">
        {trackGenre || '—'}
      </span>
      <span className="hidden text-right font-mono text-xs text-[#9AA3B2] tabular-nums md:block">
        {formatBitrate(track.bitrateKbps)}
      </span>
      <span className="hidden text-right font-mono text-xs text-[#9AA3B2] tabular-nums md:block">
        {formatTrackDuration(track.durationSec)}
      </span>

      <button
        type="button"
        onClick={() => onPlayTrack(track.id)}
        aria-label={`Lire ${track.title}`}
        className="flex h-9 w-9 items-center justify-center justify-self-end rounded-full bg-[#FB923C]/12 text-[#FDBA74] transition-colors hover:bg-[#FB923C] hover:text-[#090B10]"
      >
        <Play className="h-4 w-4 fill-current" />
      </button>
    </li>
  );
});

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
  const [isPending, startTransition] = useTransition();
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('');
  const [sortDirection, setSortDirection] = useState<MusicSortDirection>('asc');
  const [browseTab, setBrowseTab] = useState<MusicBrowseTab>('tracks');
  const [selectedArtistKey, setSelectedArtistKey] = useState<string | null>(null);
  const [selectedAlbumKey, setSelectedAlbumKey] = useState<string | null>(null);
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [selectedTrackIds, setSelectedTrackIds] = useState<Set<string>>(new Set());
  const [visibleTrackLimit, setVisibleTrackLimit] = useState(INITIAL_TRACK_LIMIT);
  const [visibleGridLimit, setVisibleGridLimit] = useState(INITIAL_GRID_LIMIT);
  const trackSentinelRef = useRef<HTMLDivElement | null>(null);
  const gridSentinelRef = useRef<HTMLDivElement | null>(null);

  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [lastStreamBridgeSyncAt, setLastStreamBridgeSyncAt] = useState<number | null>(null);
  const [playlistError, setPlaylistError] = useState('');
  const [playlistFeedback, setPlaylistFeedback] = useState('');
  const [isRefreshingPlaylists, setIsRefreshingPlaylists] = useState(false);

  // Create playlist state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [playlistName, setPlaylistName] = useState('');
  const [isSavingPlaylist, setIsSavingPlaylist] = useState(false);
  const [addToPlaylistTargetId, setAddToPlaylistTargetId] = useState('');

  // Inline editor state for modifying an existing playlist
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editTrackIds, setEditTrackIds] = useState<string[]>([]);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [confirmDeletePlaylistId, setConfirmDeletePlaylistId] = useState<string | null>(null);

  const allMusicTracks = useMemo(
    () => catalog.filter((item) => item.mediaKind === 'audio' && item.category === 'Musique'),
    [catalog]
  );

  // Precompute genre, normalized search text, thumb cover URL, and sorted order ONCE per catalog update.
  const trackIndex = useMemo(() => {
    const byId = new Map<string, MediaItem>();
    const genreById = new Map<string, string>();
    const genrePartsById = new Map<string, string[]>();
    const searchById = new Map<string, string>();
    const coverById = new Map<string, string>();
    const uniqueGenres = new Map<string, string>();

    for (const item of allMusicTracks) {
      byId.set(item.id, item);
      const genre = getMusicTrackGenre(item);
      genreById.set(item.id, genre);

      if (genre) {
        const parts: string[] = [];
        for (const rawPart of genre.split(/\s*,\s*/)) {
          const cleaned = rawPart.trim();
          if (!cleaned) continue;
          const key = normalizeSearchText(cleaned);
          if (!key) continue;
          parts.push(key);
          if (!uniqueGenres.has(key)) {
            uniqueGenres.set(key, cleaned);
          }
        }
        genrePartsById.set(item.id, parts);
      } else {
        genrePartsById.set(item.id, []);
      }

      searchById.set(
        item.id,
        normalizeSearchText(
          [item.title, item.artistName, item.collectionName, genre].join(' ')
        )
      );
      coverById.set(item.id, getFastCoverUrl(item.posterUrl, 'thumb'));
    }

    const sortedAscTracks = [...allMusicTracks].sort((a, b) => {
      const titleOrder = FR_COLLATOR.compare(a.title, b.title);
      return titleOrder || FR_COLLATOR.compare(a.artistName || '', b.artistName || '');
    });

    const availableGenres = Array.from(uniqueGenres.values()).sort(FR_GENRE_COLLATOR.compare);

    return {
      byId,
      genreById,
      genrePartsById,
      searchById,
      coverById,
      availableGenres,
      sortedAscTracks,
    };
  }, [allMusicTracks]);

  const musicTracksById = trackIndex.byId;
  const availableGenres = trackIndex.availableGenres;
  const totalTracks = allMusicTracks.length;

  const effectiveGenreFilter = useMemo(
    () => (availableGenres.includes(selectedGenre) ? selectedGenre : ''),
    [availableGenres, selectedGenre]
  );

  const activePlaylist = useMemo(
    () =>
      activePlaylistId
        ? playlists.find((playlist) => playlist.id === activePlaylistId) || null
        : null,
    [activePlaylistId, playlists]
  );

  const getPlaylistTracks = useCallback(
    (playlist: MusicPlaylist): MediaItem[] => {
      const playableIds = playlist.playableTrackIds ?? playlist.trackIds;
      return playableIds
        .map((trackId) => musicTracksById.get(trackId))
        .filter((track): track is MediaItem => Boolean(track));
    },
    [musicTracksById]
  );

  const getPlaylistCovers = useCallback(
    (playlist: MusicPlaylist): string[] => {
      const unique = new Set<string>();
      for (const track of getPlaylistTracks(playlist)) {
        const cover = trackIndex.coverById.get(track.id) || '';
        if (cover && !unique.has(cover)) {
          unique.add(cover);
          if (unique.size >= 4) break;
        }
      }
      return Array.from(unique);
    },
    [getPlaylistTracks, trackIndex.coverById]
  );

  const sortedSourceTracks = useMemo(() => {
    if (activePlaylist) {
      const playlistTracks = getPlaylistTracks(activePlaylist);
      const sorted = [...playlistTracks].sort((a, b) => {
        const titleOrder = FR_COLLATOR.compare(a.title, b.title);
        return titleOrder || FR_COLLATOR.compare(a.artistName || '', b.artistName || '');
      });
      return sortDirection === 'asc' ? sorted : sorted.reverse();
    }
    return sortDirection === 'asc'
      ? trackIndex.sortedAscTracks
      : [...trackIndex.sortedAscTracks].reverse();
  }, [activePlaylist, getPlaylistTracks, sortDirection, trackIndex.sortedAscTracks]);

  const queryFilteredTracks = useMemo(() => {
    const normalizedQuery = normalizeSearchText(query);
    if (!normalizedQuery) return sortedSourceTracks;
    return sortedSourceTracks.filter((item) =>
      (trackIndex.searchById.get(item.id) || '').includes(normalizedQuery)
    );
  }, [query, sortedSourceTracks, trackIndex.searchById]);

  const baseFilteredTracks = useMemo(() => {
    const normalizedGenreFilter = normalizeSearchText(effectiveGenreFilter);
    if (!normalizedGenreFilter) return queryFilteredTracks;
    return queryFilteredTracks.filter((item) =>
      (trackIndex.genrePartsById.get(item.id) || []).includes(normalizedGenreFilter)
    );
  }, [effectiveGenreFilter, queryFilteredTracks, trackIndex.genrePartsById]);

  const artistGroups = useMemo<MusicArtistGroup[]>(() => {
    const map = new Map<
      string,
      { name: string; albums: Set<string>; covers: Set<string>; tracks: MediaItem[] }
    >();
    for (const item of baseFilteredTracks) {
      const name = (item.artistName || '').trim() || 'Artiste inconnu';
      const key = normalizeSearchText(name) || 'artiste-inconnu';
      let entry = map.get(key);
      if (!entry) {
        entry = { name, albums: new Set(), covers: new Set(), tracks: [] };
        map.set(key, entry);
      }
      entry.tracks.push(item);
      const album = (item.collectionName || '').trim();
      if (album) entry.albums.add(normalizeSearchText(album));
      if (entry.covers.size < 4) {
        const cover = trackIndex.coverById.get(item.id);
        if (cover) entry.covers.add(cover);
      }
    }
    return Array.from(map.entries())
      .map(([key, entry]) => ({
        key,
        name: entry.name,
        trackCount: entry.tracks.length,
        albumCount: entry.albums.size,
        coverUrls: Array.from(entry.covers),
        tracks: entry.tracks,
      }))
      .sort((a, b) => FR_COLLATOR.compare(a.name, b.name));
  }, [baseFilteredTracks, trackIndex.coverById]);

  const albumGroups = useMemo<MusicAlbumGroup[]>(() => {
    const map = new Map<
      string,
      { name: string; artistName: string; year?: number; coverUrl: string; tracks: MediaItem[] }
    >();
    for (const item of baseFilteredTracks) {
      const name = (item.collectionName || '').trim() || 'Album inconnu';
      const artistName = (item.artistName || '').trim();
      const key = `${normalizeSearchText(name)}::${normalizeSearchText(artistName)}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          name,
          artistName,
          year: item.yearVerified && item.year ? item.year : undefined,
          coverUrl: trackIndex.coverById.get(item.id) || '',
          tracks: [],
        };
        map.set(key, entry);
      }
      entry.tracks.push(item);
      if (!entry.coverUrl) {
        const cover = trackIndex.coverById.get(item.id);
        if (cover) entry.coverUrl = cover;
      }
      if (!entry.year && item.yearVerified && item.year) entry.year = item.year;
    }
    return Array.from(map.entries())
      .map(([key, entry]) => ({
        key,
        name: entry.name,
        artistName: entry.artistName,
        year: entry.year,
        trackCount: entry.tracks.length,
        coverUrl: entry.coverUrl,
        tracks: entry.tracks,
      }))
      .sort(
        (a, b) =>
          FR_COLLATOR.compare(a.name, b.name) || FR_COLLATOR.compare(a.artistName, b.artistName)
      );
  }, [baseFilteredTracks, trackIndex.coverById]);

  const genreGroups = useMemo<MusicGenreGroup[]>(() => {
    const map = new Map<string, { name: string; covers: Set<string>; tracks: MediaItem[] }>();
    for (const item of queryFilteredTracks) {
      const resolved = trackIndex.genreById.get(item.id) || '';
      if (!resolved) continue;
      for (const rawPart of resolved.split(/\s*,\s*/)) {
        const cleaned = rawPart.trim();
        if (!cleaned) continue;
        const key = normalizeSearchText(cleaned);
        if (!key) continue;
        let entry = map.get(key);
        if (!entry) {
          entry = { name: cleaned, covers: new Set(), tracks: [] };
          map.set(key, entry);
        }
        entry.tracks.push(item);
        if (entry.covers.size < 4) {
          const cover = trackIndex.coverById.get(item.id);
          if (cover) entry.covers.add(cover);
        }
      }
    }
    return Array.from(map.entries())
      .map(([key, entry]) => ({
        key,
        name: entry.name,
        trackCount: entry.tracks.length,
        coverUrls: Array.from(entry.covers),
        tracks: entry.tracks,
      }))
      .sort((a, b) => FR_COLLATOR.compare(a.name, b.name));
  }, [queryFilteredTracks, trackIndex.coverById, trackIndex.genreById]);

  const selectedArtistGroup = useMemo(
    () =>
      selectedArtistKey
        ? artistGroups.find((group) => group.key === selectedArtistKey) || null
        : null,
    [artistGroups, selectedArtistKey]
  );
  const selectedAlbumGroup = useMemo(
    () =>
      selectedAlbumKey
        ? albumGroups.find((group) => group.key === selectedAlbumKey) || null
        : null,
    [albumGroups, selectedAlbumKey]
  );

  const tracks = useMemo(() => {
    if (selectedAlbumGroup) return selectedAlbumGroup.tracks;
    if (selectedArtistGroup) return selectedArtistGroup.tracks;
    return baseFilteredTracks;
  }, [baseFilteredTracks, selectedAlbumGroup, selectedArtistGroup]);

  const visibleTracks = useMemo(
    () => tracks.slice(0, visibleTrackLimit),
    [tracks, visibleTrackLimit]
  );
  const remainingTracksCount = Math.max(0, tracks.length - visibleTracks.length);

  const showGridMode =
    !selectedArtistGroup &&
    !selectedAlbumGroup &&
    (browseTab === 'artists' || browseTab === 'albums' || browseTab === 'genres');

  const visibleArtists = useMemo(
    () => artistGroups.slice(0, visibleGridLimit),
    [artistGroups, visibleGridLimit]
  );
  const visibleAlbums = useMemo(
    () => albumGroups.slice(0, visibleGridLimit),
    [albumGroups, visibleGridLimit]
  );
  const visibleGenres = useMemo(
    () => genreGroups.slice(0, visibleGridLimit),
    [genreGroups, visibleGridLimit]
  );
  const activeGridTotalCount =
    browseTab === 'artists'
      ? artistGroups.length
      : browseTab === 'albums'
        ? albumGroups.length
        : genreGroups.length;
  const remainingGridCount = Math.max(0, activeGridTotalCount - visibleGridLimit);

  // Reset progressive render window whenever view/filter changes
  useEffect(() => {
    setVisibleTrackLimit(INITIAL_TRACK_LIMIT);
    setVisibleGridLimit(INITIAL_GRID_LIMIT);
  }, [browseTab, query, effectiveGenreFilter, activePlaylistId, selectedArtistKey, selectedAlbumKey]);

  // Progressive infinite scroll for tracklist
  useEffect(() => {
    if (showGridMode || remainingTracksCount <= 0) return;
    const sentinel = trackSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleTrackLimit((prev) => prev + TRACK_LIMIT_STEP);
        }
      },
      { rootMargin: '320px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [showGridMode, remainingTracksCount]);

  // Progressive infinite scroll for artist/album/genre grids
  useEffect(() => {
    if (!showGridMode || remainingGridCount <= 0) return;
    const sentinel = gridSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleGridLimit((prev) => prev + GRID_LIMIT_STEP);
        }
      },
      { rootMargin: '320px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [showGridMode, remainingGridCount]);

  const visibleTotalDurationSec = useMemo(
    () => tracks.reduce((sum, track) => sum + (Number(track.durationSec) || 0), 0),
    [tracks]
  );

  const pendingSyncCount = useMemo(
    () => playlists.filter((playlist) => Boolean(playlist.pendingSync)).length,
    [playlists]
  );

  const allVisibleSelected = useMemo(
    () => tracks.length > 0 && tracks.every((track) => selectedTrackIds.has(track.id)),
    [tracks, selectedTrackIds]
  );

  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const shuffleRef = useRef(shuffle);
  shuffleRef.current = shuffle;
  const repeatModeRef = useRef(repeatMode);
  repeatModeRef.current = repeatMode;
  const onPlayRef = useRef(onPlay);
  onPlayRef.current = onPlay;

  const handleToggleTrackSelect = useCallback((trackId: string) => {
    setSelectedTrackIds((current) => {
      const next = new Set(current);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  }, []);

  const handlePlayTrackById = useCallback((trackId: string) => {
    const queue = buildMusicPlaybackQueue(tracksRef.current, trackId, shuffleRef.current);
    const firstTrack = queue[0];
    if (firstTrack) onPlayRef.current(firstTrack, queue, shuffleRef.current, repeatModeRef.current);
  }, []);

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
          setPlaylistFeedback('Playlists actualisées.');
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
    const playbackQueue = buildMusicPlaybackQueue(queue, firstTrackId, shuffle);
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

  const getOrderedSelectedTrackIds = () => {
    const ordered =
      sortDirection === 'asc'
        ? trackIndex.sortedAscTracks
        : [...trackIndex.sortedAscTracks].reverse();
    return ordered.filter((track) => selectedTrackIds.has(track.id)).map((track) => track.id);
  };

  const createPlaylist = async () => {
    const name = playlistName.trim();
    if (!name || selectedTrackIds.size === 0) return;
    const trackIds = getOrderedSelectedTrackIds();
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
        setActivePlaylistId(result.playlist.id);
      }
      setPlaylistName('');
      setShowCreateForm(false);
      setSelectedTrackIds(new Set());
      setPlaylistFeedback(
        'Playlist créée · sera synchronisée avec StreamBridge.'
      );
    } catch (error) {
      setPlaylistError(
        error instanceof Error ? error.message : 'Impossible d’enregistrer la playlist.'
      );
    } finally {
      setIsSavingPlaylist(false);
    }
  };

  const addSelectedToExistingPlaylist = async (targetId: string) => {
    if (!targetId || selectedTrackIds.size === 0) return;
    const target = playlists.find((entry) => entry.id === targetId);
    if (!target) return;
    const orderedSelected = getOrderedSelectedTrackIds();
    const mergedIds = Array.from(new Set([...target.trackIds, ...orderedSelected]));
    setIsSavingPlaylist(true);
    setPlaylistError('');
    setPlaylistFeedback('');
    try {
      const result = await playlistRequest('/api/music/playlists', {
        method: 'PUT',
        body: JSON.stringify({
          playlist: {
            id: target.id,
            name: target.name,
            description: target.description || '',
            trackIds: mergedIds,
          },
        }),
      });
      if (result.playlist) {
        upsertPlaylistInState(result.playlist);
      }
      setSelectedTrackIds(new Set());
      setAddToPlaylistTargetId('');
      setPlaylistFeedback(`Morceaux ajoutés à « ${target.name} ».`);
    } catch (error) {
      setPlaylistError(
        error instanceof Error ? error.message : 'Impossible de mettre à jour la playlist.'
      );
    } finally {
      setIsSavingPlaylist(false);
    }
  };

  const startEditingPlaylist = (playlist: MusicPlaylist) => {
    setActivePlaylistId(playlist.id);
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
    const orderedSelected = getOrderedSelectedTrackIds();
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
        'Modifications enregistrées · en attente de synchro StreamBridge.'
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
      if (editingPlaylistId === playlist.id) cancelEditingPlaylist();
      if (activePlaylistId === playlist.id) setActivePlaylistId(null);
      setConfirmDeletePlaylistId(null);
      setPlaylistFeedback('Playlist supprimée.');
    } catch (error) {
      setPlaylistError(
        error instanceof Error ? error.message : 'Impossible de supprimer la playlist.'
      );
    }
  };

  const toggleSelectAllVisible = () => {
    setSelectedTrackIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        for (const track of tracks) next.delete(track.id);
      } else {
        for (const track of tracks) next.add(track.id);
      }
      return next;
    });
  };

  const resetFilters = () => {
    setSearchInput('');
    startTransition(() => {
      setQuery('');
      setSelectedGenre('');
    });
  };

  const lastSyncLabel = formatSyncTimestamp(lastStreamBridgeSyncAt);
  const editingPlaylist = editingPlaylistId
    ? playlists.find((entry) => entry.id === editingPlaylistId) || null
    : null;
  const activePlaylistTracks = activePlaylist ? getPlaylistTracks(activePlaylist) : [];
  const activePlaylistUnavailableCount = activePlaylist
    ? activePlaylist.unavailableTrackCount ??
      Math.max(0, activePlaylist.trackIds.length - activePlaylistTracks.length)
    : 0;
  const activePlaylistDurationLabel = formatTotalDuration(
    activePlaylist
      ? activePlaylistTracks.reduce((sum, track) => sum + (Number(track.durationSec) || 0), 0)
      : visibleTotalDurationSec
  );

  return (
    <section className="mx-auto w-full max-w-[1380px] space-y-5">
      {/* Top Library Header */}
      <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F4F5F7] sm:text-3xl">
            Musique
          </h1>
          <p className="mt-1 text-sm text-[#9AA3B2] tabular-nums">
            {totalTracks} morceau{totalTracks === 1 ? '' : 'x'}
            <span aria-hidden="true"> · </span>
            {playlists.length} playlist{playlists.length === 1 ? '' : 's'}
            {availableGenres.length > 0 && (
              <>
                <span aria-hidden="true"> · </span>
                {availableGenres.length} genre{availableGenres.length === 1 ? '' : 's'}
              </>
            )}
            {lastSyncLabel && (
              <>
                <span aria-hidden="true"> · </span>
                <span>Synchro {lastSyncLabel}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => startPlayback(tracks, tracks[0]?.id || '')}
            disabled={tracks.length === 0}
            className="playon-btn-primary inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-xl px-4 text-sm disabled:cursor-not-allowed disabled:opacity-40 shrink-0"
          >
            <Play className="h-4 w-4 fill-current" />
            Tout lire
          </button>
          <button
            type="button"
            onClick={() => onShuffleChange(!shuffle)}
            aria-pressed={shuffle}
            className={`inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-xl border px-3.5 text-sm font-medium transition-colors shrink-0 ${
              shuffle
                ? 'border-[#FB923C]/50 bg-[#FB923C]/12 text-[#FDBA74]'
                : 'border-white/10 bg-[#11151E] text-[#D1D5DB] hover:border-white/20 hover:text-white'
            }`}
          >
            <Shuffle className="h-4 w-4" />
            Aléatoire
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
            className={`inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-xl border px-3.5 text-sm font-medium transition-colors shrink-0 ${
              repeatMode !== 'off'
                ? 'border-[#FB923C]/50 bg-[#FB923C]/12 text-[#FDBA74]'
                : 'border-white/10 bg-[#11151E] text-[#D1D5DB] hover:border-white/20 hover:text-white'
            }`}
          >
            <Repeat className="h-4 w-4" />
            {repeatMode === 'off' ? 'Répéter' : repeatMode === 'all' ? 'Tout' : '1 titre'}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={onConfigureStreamBridge}
              className="inline-flex min-h-10 items-center whitespace-nowrap rounded-xl border border-white/10 bg-[#11151E] px-3.5 text-sm font-medium text-[#D1D5DB] transition-colors hover:border-[#FB923C]/40 hover:text-[#FDBA74] shrink-0"
            >
              StreamBridge
            </button>
          )}
        </div>
      </header>

      {/* Dedicated Search & Filter Bar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9AA3B2]" />
          <input
            id="music-library-search"
            name="music-library-search"
            type="search"
            value={searchInput}
            onChange={(event) => {
              const nextValue = event.target.value;
              setSearchInput(nextValue);
              startTransition(() => {
                setQuery(nextValue);
              });
            }}
            placeholder={
              activePlaylist
                ? `Rechercher dans « ${activePlaylist.name} »…`
                : 'Rechercher un titre, un artiste, un album ou un genre…'
            }
            aria-label="Rechercher dans la musique"
            className="min-h-11 w-full rounded-xl border border-white/10 bg-[#11151E] pl-10 pr-10 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] transition-colors focus:border-[#FB923C] focus:outline-none"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                startTransition(() => {
                  setQuery('');
                });
              }}
              aria-label="Effacer la recherche"
              className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[#9AA3B2] hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {availableGenres.length > 0 && (
            <select
              id="music-genre-filter"
              name="music-genre-filter"
              value={effectiveGenreFilter}
              onChange={(event) => {
                const nextGenre = event.target.value;
                startTransition(() => {
                  setSelectedGenre(nextGenre);
                });
              }}
              aria-label="Filtrer par genre musical"
              className="min-h-11 min-w-0 flex-1 cursor-pointer rounded-xl border border-white/10 bg-[#11151E] px-3.5 text-sm text-[#D1D5DB] focus:border-[#FB923C] focus:outline-none sm:flex-none sm:min-w-[175px]"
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
              startTransition(() => {
                setSortDirection((direction) => (direction === 'asc' ? 'desc' : 'asc'));
              })
            }
            aria-label={
              sortDirection === 'asc'
                ? 'Tri alphabétique croissant, cliquer pour décroissant'
                : 'Tri alphabétique décroissant, cliquer pour croissant'
            }
            className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/10 bg-[#11151E] px-3.5 text-sm font-medium text-[#D1D5DB] transition-colors hover:border-[#FB923C]/50 hover:text-white shrink-0"
          >
            {sortDirection === 'asc' ? (
              <ArrowDown className="h-4 w-4" />
            ) : (
              <ArrowUp className="h-4 w-4" />
            )}
            {sortDirection === 'asc' ? 'A–Z' : 'Z–A'}
          </button>
        </div>
      </div>

      {/* Plex-style Organization Tabs */}
      <nav
        aria-label="Affichage de la bibliothèque musicale"
        className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.08] pb-3"
      >
        {(
          [
            { id: 'tracks', label: 'Morceaux', count: baseFilteredTracks.length, Icon: Music2 },
            { id: 'artists', label: 'Artistes', count: artistGroups.length, Icon: Mic2 },
            { id: 'albums', label: 'Albums', count: albumGroups.length, Icon: Disc3 },
            { id: 'genres', label: 'Genres', count: genreGroups.length, Icon: Tag },
          ] as const
        ).map(({ id, label, count, Icon }) => {
          const isActive = browseTab === id && !selectedArtistGroup && !selectedAlbumGroup;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                startTransition(() => {
                  setBrowseTab(id);
                  setSelectedArtistKey(null);
                  setSelectedAlbumKey(null);
                  if (id === 'genres') {
                    setSelectedGenre('');
                  }
                });
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-[#FB923C]/15 text-[#FDBA74]'
                  : 'text-[#9AA3B2] hover:bg-white/[0.05] hover:text-[#F4F5F7]'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
              <span className="font-mono text-xs opacity-70 tabular-nums">{count}</span>
            </button>
          );
        })}

        {(selectedArtistGroup || selectedAlbumGroup) && (
          <button
            type="button"
            onClick={() => {
              startTransition(() => {
                setSelectedArtistKey(null);
                setSelectedAlbumKey(null);
              });
            }}
            className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-xs font-medium text-[#D1D5DB] hover:border-[#FB923C]/40 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {selectedAlbumGroup ? 'Albums' : 'Artistes'}
          </button>
        )}
      </nav>

      {/* Inline Feedback Messages */}
      {playlistError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-400/25 bg-red-500/10 px-4 py-2.5 text-sm text-red-200"
        >
          <span>{playlistError}</span>
          <button
            type="button"
            onClick={() => setPlaylistError('')}
            aria-label="Fermer le message d’erreur"
            className="rounded-lg p-1 hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {playlistFeedback && !playlistError && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#FB923C]/25 bg-[#FB923C]/10 px-4 py-2.5 text-xs font-medium text-[#FDBA74]"
        >
          <span>{playlistFeedback}</span>
          <button
            type="button"
            onClick={() => setPlaylistFeedback('')}
            aria-label="Fermer la notification"
            className="rounded-lg p-1 hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Two-Column Library Workspace */}
      <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start">
        {/* Left Sidebar: Playlists */}
        <aside
          aria-label="Playlists"
          className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
              Playlists
            </h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void refreshPlaylists(true)}
                disabled={isRefreshingPlaylists}
                title="Actualiser les playlists"
                aria-label="Actualiser les playlists"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9AA3B2] transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40"
              >
                <RefreshCw
                  className={`h-4 w-4 ${isRefreshingPlaylists ? 'animate-spin' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={() => setShowCreateForm((prev) => !prev)}
                title="Nouvelle playlist"
                aria-label="Créer une playlist"
                aria-expanded={showCreateForm}
                className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
                  showCreateForm
                    ? 'bg-[#FB923C]/15 text-[#FDBA74]'
                    : 'text-[#9AA3B2] hover:bg-white/10 hover:text-white'
                }`}
              >
                {showCreateForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {showCreateForm && (
            <div className="mb-3 space-y-2 border-b border-white/[0.08] pb-3.5">
              <input
                id="music-playlist-name"
                name="music-playlist-name"
                value={playlistName}
                onChange={(event) => setPlaylistName(event.target.value)}
                maxLength={120}
                placeholder="Nom de la playlist"
                aria-label="Nom de la nouvelle playlist"
                className="min-h-10 w-full rounded-xl border border-white/10 bg-[#090B10] px-3 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:border-[#FB923C] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void createPlaylist()}
                disabled={!playlistName.trim() || selectedTrackIds.size === 0 || isSavingPlaylist}
                className="playon-btn-primary inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl px-4 text-xs disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                {selectedTrackIds.size > 0
                  ? `Créer (${selectedTrackIds.size} titre${selectedTrackIds.size === 1 ? '' : 's'})`
                  : 'Sélectionnez des titres'}
              </button>
            </div>
          )}

          {/* Library Root Navigation Item */}
          <nav className="space-y-1">
            <button
              type="button"
              onClick={() => {
                startTransition(() => {
                  setActivePlaylistId(null);
                });
                cancelEditingPlaylist();
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors ${
                activePlaylistId === null
                  ? 'bg-[#FB923C]/12 text-[#F4F5F7]'
                  : 'text-[#D1D5DB] hover:bg-white/[0.04]'
              }`}
            >
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                  activePlaylistId === null
                    ? 'bg-[#FB923C]/20 text-[#FDBA74]'
                    : 'bg-[#171C28] text-[#9AA3B2]'
                }`}
              >
                <Music2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">Tous les morceaux</p>
                <p className="truncate text-xs text-[#9AA3B2] tabular-nums">
                  {totalTracks} titre{totalTracks === 1 ? '' : 's'}
                </p>
              </div>
            </button>

            {playlists.length > 0 && (
              <div className="my-2 border-t border-white/[0.06]" aria-hidden="true" />
            )}

            <ul className="space-y-1">
              {playlists.map((playlist) => {
                const playlistTracks = getPlaylistTracks(playlist);
                const covers = getPlaylistCovers(playlist);
                const isSelected = activePlaylistId === playlist.id;
                const unavailableCount =
                  playlist.unavailableTrackCount ??
                  Math.max(0, playlist.trackIds.length - playlistTracks.length);

                return (
                  <li key={playlist.id} className="group relative">
                    <div
                      className={`flex items-center gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                        isSelected
                          ? 'bg-[#FB923C]/12 text-[#F4F5F7]'
                          : 'text-[#D1D5DB] hover:bg-white/[0.04]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          startTransition(() => {
                            setActivePlaylistId(playlist.id);
                          });
                          if (editingPlaylistId && editingPlaylistId !== playlist.id) {
                            cancelEditingPlaylist();
                          }
                        }}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <PlaylistArtwork covers={covers} sizeClass="h-10 w-10" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[#F4F5F7]">
                            {playlist.name}
                          </p>
                          <p className="truncate text-xs text-[#9AA3B2] tabular-nums">
                            {playlistTracks.length} titre{playlistTracks.length === 1 ? '' : 's'}
                            {unavailableCount > 0 ? ` · +${unavailableCount} ext.` : ''}
                            {playlist.pendingSync
                              ? ' · En attente'
                              : playlist.source === 'streambridge'
                                ? ' · StreamBridge'
                                : ''}
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => startPlayback(playlistTracks, playlistTracks[0]?.id || '')}
                        disabled={playlistTracks.length === 0}
                        aria-label={`Lire la playlist ${playlist.name}`}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#9AA3B2] opacity-80 transition-colors hover:bg-[#FB923C]/20 hover:text-[#FDBA74] disabled:opacity-25 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </nav>

          {playlists.length === 0 && !showCreateForm && (
            <p className="mt-3 border-t border-white/[0.06] pt-3 text-xs leading-relaxed text-[#9AA3B2]">
              Vos playlists créées ici ou importées lors d’une synchronisation StreamBridge
              apparaîtront dans cette liste.
            </p>
          )}

          {pendingSyncCount > 0 && (
            <p className="mt-3 border-t border-white/[0.06] pt-3 text-xs text-[#FDBA74] tabular-nums">
              {pendingSyncCount} modification{pendingSyncCount === 1 ? '' : 's'} à renvoyer vers
              StreamBridge
            </p>
          )}
        </aside>

        {/* Right Main Content Column */}
        <div
          className={`min-w-0 space-y-4 transition-opacity duration-150 ${
            isPending ? 'opacity-75' : 'opacity-100'
          }`}
        >
          {/* Selected Playlist Header */}
          {activePlaylist && !editingPlaylist && (
            <div className="flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-[#11151E] p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-4">
                <PlaylistArtwork
                  covers={getPlaylistCovers(activePlaylist)}
                  sizeClass="h-16 w-16 sm:h-20 sm:w-20"
                />
                <div className="min-w-0">
                  <h2 className="truncate font-display text-xl font-bold text-[#F4F5F7] sm:text-2xl">
                    {activePlaylist.name}
                  </h2>
                  {activePlaylist.description && (
                    <p className="mt-0.5 line-clamp-2 text-sm text-[#CBD5E1]">
                      {activePlaylist.description}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-[#9AA3B2] tabular-nums">
                    {activePlaylistTracks.length} morceau
                    {activePlaylistTracks.length === 1 ? '' : 'x'}
                    {activePlaylistDurationLabel ? ` · ${activePlaylistDurationLabel}` : ''}
                    {activePlaylistUnavailableCount > 0
                      ? ` · ${activePlaylistUnavailableCount} indisponible${
                          activePlaylistUnavailableCount === 1 ? '' : 's'
                        } sur PlayOn`
                      : ''}
                    {activePlaylist.pendingSync
                      ? ' · Modifiée (synchro en attente)'
                      : activePlaylist.source === 'streambridge'
                        ? ' · Importée de StreamBridge'
                        : activePlaylist.lastSyncedAt
                          ? ' · Synchronisée'
                          : ''}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    startPlayback(activePlaylistTracks, activePlaylistTracks[0]?.id || '')
                  }
                  disabled={activePlaylistTracks.length === 0}
                  className="playon-btn-primary inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-xl px-4 text-sm disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Play className="h-4 w-4 fill-current" />
                  Lire
                </button>
                <button
                  type="button"
                  onClick={() => startEditingPlaylist(activePlaylist)}
                  className="inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-xl border border-white/10 px-3.5 text-sm font-medium text-[#D1D5DB] transition-colors hover:border-[#FB923C]/40 hover:text-white"
                >
                  <Pencil className="h-4 w-4" />
                  Modifier
                </button>
                {confirmDeletePlaylistId === activePlaylist.id ? (
                  <div className="inline-flex items-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/10 px-2 py-1">
                    <span className="text-xs font-medium text-red-200 px-1">Supprimer ?</span>
                    <button
                      type="button"
                      onClick={() => void deletePlaylist(activePlaylist)}
                      className="rounded-lg bg-red-500/80 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-500"
                    >
                      Confirmer
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePlaylistId(null)}
                      className="rounded-lg border border-white/10 px-2.5 py-1.5 text-xs font-medium text-[#D1D5DB] hover:bg-white/10 hover:text-white"
                    >
                      Annuler
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeletePlaylistId(activePlaylist.id)}
                    aria-label={`Supprimer la playlist ${activePlaylist.name}`}
                    className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-[#9AA3B2] transition-colors hover:border-red-400/30 hover:bg-red-500/10 hover:text-red-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Playlist Inline Editor Panel */}
          {editingPlaylist && (
            <div className="space-y-4 rounded-2xl border border-[#FB923C]/30 bg-[#11151E] p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-semibold text-[#F4F5F7]">
                  Modifier « {editingPlaylist.name} »
                </h2>
                <button
                  type="button"
                  onClick={cancelEditingPlaylist}
                  aria-label="Fermer l’éditeur"
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9AA3B2] hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  id="music-edit-playlist-name"
                  name="music-edit-playlist-name"
                  type="text"
                  value={editName}
                  onChange={(event) => setEditName(event.target.value)}
                  maxLength={120}
                  aria-label="Nom de la playlist"
                  placeholder="Nom de la playlist"
                  className="min-h-10 rounded-xl border border-white/10 bg-[#090B10] px-3.5 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:border-[#FB923C] focus:outline-none"
                />
                <input
                  id="music-edit-playlist-description"
                  name="music-edit-playlist-description"
                  type="text"
                  value={editDescription}
                  onChange={(event) => setEditDescription(event.target.value)}
                  maxLength={500}
                  aria-label="Description de la playlist"
                  placeholder="Description (optionnelle)"
                  className="min-h-10 rounded-xl border border-white/10 bg-[#090B10] px-3.5 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:border-[#FB923C] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[#9AA3B2] tabular-nums">
                  {editTrackIds.length} morceau{editTrackIds.length === 1 ? '' : 'x'} dans la
                  playlist
                </p>
                {selectedTrackIds.size > 0 && (
                  <button
                    type="button"
                    onClick={addSelectedTracksToEdit}
                    className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#FB923C]/40 bg-[#FB923C]/12 px-3 text-xs font-medium text-[#FDBA74] hover:bg-[#FB923C]/20"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Ajouter la sélection ({selectedTrackIds.size})
                  </button>
                )}
              </div>

              {editTrackIds.length > 0 ? (
                <ul className="max-h-72 divide-y divide-white/[0.06] overflow-y-auto border-y border-white/[0.08]">
                  {editTrackIds.map((trackId, index) => {
                    const track = musicTracksById.get(trackId);
                    return (
                      <li
                        key={`${trackId}-${index}`}
                        className="flex items-center justify-between gap-3 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="w-5 shrink-0 text-right font-mono text-xs text-[#6B7280] tabular-nums">
                            {index + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-[#F4F5F7]">
                              {track ? track.title || track.filename : 'Piste StreamBridge'}
                            </p>
                            <p className="truncate text-xs text-[#9AA3B2]">
                              {track
                                ? [track.artistName, track.collectionName]
                                    .filter(Boolean)
                                    .join(' · ') || 'PlayOn'
                                : 'Indisponible sur PlayOn · conservée pour StreamBridge'}
                            </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => moveEditTrack(index, -1)}
                            disabled={index === 0}
                            aria-label="Monter le morceau"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9AA3B2] hover:bg-white/10 hover:text-white disabled:opacity-25"
                          >
                            <ArrowUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveEditTrack(index, 1)}
                            disabled={index === editTrackIds.length - 1}
                            aria-label="Descendre le morceau"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9AA3B2] hover:bg-white/10 hover:text-white disabled:opacity-25"
                          >
                            <ArrowDown className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeEditTrack(trackId)}
                            aria-label="Retirer le morceau"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9AA3B2] hover:bg-white/10 hover:text-red-300"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="py-3 text-xs text-[#9AA3B2]">
                  Aucun morceau dans cette playlist. Cochez des titres dans la liste ci-dessous
                  puis cliquez sur « Ajouter la sélection ».
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelEditingPlaylist}
                  className="min-h-10 rounded-xl border border-white/10 px-4 text-sm text-[#D1D5DB] hover:bg-white/5"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={() => void saveEditedPlaylist(editingPlaylist)}
                  disabled={!editName.trim() || isSavingEdit}
                  className="playon-btn-primary inline-flex min-h-10 items-center gap-2 rounded-xl px-4 text-sm disabled:opacity-40"
                >
                  <Check className="h-4 w-4" />
                  Enregistrer
                </button>
              </div>
            </div>
          )}

          {/* Contextual Selection Action Bar */}
          {selectedTrackIds.size > 0 && !editingPlaylist && (
            <div className="flex flex-col gap-3 rounded-2xl border border-[#FB923C]/30 bg-[#171C28] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <p className="text-sm font-medium text-[#F4F5F7] tabular-nums">
                  {selectedTrackIds.size} morceau{selectedTrackIds.size === 1 ? '' : 'x'}{' '}
                  sélectionné{selectedTrackIds.size === 1 ? '' : 's'}
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedTrackIds(new Set())}
                  className="text-xs text-[#9AA3B2] underline-offset-4 hover:text-white hover:underline"
                >
                  Effacer
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {playlists.length > 0 && (
                  <select
                    id="music-add-to-playlist"
                    name="music-add-to-playlist"
                    value={addToPlaylistTargetId}
                    onChange={(event) => {
                      const nextId = event.target.value;
                      setAddToPlaylistTargetId(nextId);
                      if (nextId) void addSelectedToExistingPlaylist(nextId);
                    }}
                    disabled={isSavingPlaylist}
                    aria-label="Ajouter la sélection à une playlist existante"
                    className="min-h-9 cursor-pointer rounded-lg border border-white/15 bg-[#090B10] px-3 text-xs text-[#F4F5F7] focus:border-[#FB923C] focus:outline-none disabled:opacity-40"
                  >
                    <option value="">Ajouter à une playlist…</option>
                    {playlists.map((playlist) => (
                      <option key={playlist.id} value={playlist.id}>
                        {playlist.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setShowCreateForm(true)}
                  className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#FB923C] px-3.5 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#FDBA74]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Nouvelle playlist
                </button>
              </div>
            </div>
          )}

          {/* Active Artist / Album Drill-Down Banner */}
          {(selectedArtistGroup || selectedAlbumGroup) && !editingPlaylist && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#11151E] p-4">
              <div className="flex min-w-0 items-center gap-4">
                <PlaylistArtwork
                  covers={
                    selectedAlbumGroup
                      ? selectedAlbumGroup.coverUrl
                        ? [selectedAlbumGroup.coverUrl]
                        : []
                      : selectedArtistGroup?.coverUrls || []
                  }
                  sizeClass="h-16 w-16"
                />
                <div className="min-w-0">
                  <h2 className="truncate font-display text-xl font-bold text-[#F4F5F7]">
                    {selectedAlbumGroup ? selectedAlbumGroup.name : selectedArtistGroup?.name}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#9AA3B2] tabular-nums">
                    {[
                      selectedAlbumGroup?.artistName,
                      selectedAlbumGroup?.year ? String(selectedAlbumGroup.year) : '',
                      `${tracks.length} morceau${tracks.length === 1 ? '' : 'x'}`,
                      selectedArtistGroup && selectedArtistGroup.albumCount > 0
                        ? `${selectedArtistGroup.albumCount} album${selectedArtistGroup.albumCount === 1 ? '' : 's'}`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => startPlayback(tracks, tracks[0]?.id || '')}
                disabled={tracks.length === 0}
                className="playon-btn-primary inline-flex min-h-10 items-center gap-2 rounded-xl px-4 text-sm disabled:opacity-40"
              >
                <Play className="h-4 w-4 fill-current" />
                Tout lire
              </button>
            </div>
          )}

          {/* Plex-style Artists / Albums / Genres Grid */}
          {showGridMode ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5">
              {browseTab === 'artists' &&
                (artistGroups.length > 0 ? (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
                    {visibleArtists.map((artist) => (
                      <button
                        key={artist.key}
                        type="button"
                        onClick={() => {
                          startTransition(() => {
                            setSelectedArtistKey(artist.key);
                            setSelectedAlbumKey(null);
                          });
                        }}
                        className="group flex flex-col gap-2.5 rounded-xl border border-white/[0.06] bg-[#0D1017]/60 p-3 text-left transition-colors [contain-intrinsic-size:auto_240px] [content-visibility:auto] hover:border-[#FB923C]/40 hover:bg-[#171C28]"
                      >
                        <div className="aspect-square w-full overflow-hidden rounded-lg">
                          <PlaylistArtwork covers={artist.coverUrls} sizeClass="h-full w-full" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[#F4F5F7] group-hover:text-[#FDBA74]">
                            {artist.name}
                          </p>
                          <p className="truncate text-xs text-[#9AA3B2] tabular-nums">
                            {artist.trackCount} titre{artist.trackCount === 1 ? '' : 's'}
                            {artist.albumCount > 0
                              ? ` · ${artist.albumCount} album${artist.albumCount === 1 ? '' : 's'}`
                              : ''}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="py-12 text-center text-sm text-[#9AA3B2]">Aucun artiste trouvé.</p>
                ))}

              {browseTab === 'albums' &&
                (albumGroups.length > 0 ? (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
                    {visibleAlbums.map((album) => {
                      const cover = album.coverUrl;
                      return (
                        <button
                          key={album.key}
                          type="button"
                          onClick={() => {
                            startTransition(() => {
                              setSelectedAlbumKey(album.key);
                              setSelectedArtistKey(null);
                            });
                          }}
                          className="group flex flex-col gap-2.5 rounded-xl border border-white/[0.06] bg-[#0D1017]/60 p-3 text-left transition-colors [contain-intrinsic-size:auto_240px] [content-visibility:auto] hover:border-[#FB923C]/40 hover:bg-[#171C28]"
                        >
                          <div className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-[#171C28] text-[#FB923C]/80">
                            <Disc3 className="h-10 w-10" />
                            {cover && (
                              <img
                                src={cover}
                                alt=""
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                decoding="async"
                                onError={(event) => {
                                  event.currentTarget.style.display = 'none';
                                }}
                                className="absolute inset-0 h-full w-full object-cover"
                              />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[#F4F5F7] group-hover:text-[#FDBA74]">
                              {album.name}
                            </p>
                            <p className="truncate text-xs text-[#9AA3B2] tabular-nums">
                              {[
                                album.artistName,
                                album.year ? String(album.year) : '',
                                `${album.trackCount} titre${album.trackCount === 1 ? '' : 's'}`,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="py-12 text-center text-sm text-[#9AA3B2]">Aucun album trouvé.</p>
                ))}

              {browseTab === 'genres' &&
                (genreGroups.length > 0 ? (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
                    {visibleGenres.map((genre) => (
                      <button
                        key={genre.key}
                        type="button"
                        onClick={() => {
                          startTransition(() => {
                            setSelectedGenre(genre.name);
                            setBrowseTab('tracks');
                            setSelectedArtistKey(null);
                            setSelectedAlbumKey(null);
                          });
                        }}
                        className="group flex flex-col gap-2.5 rounded-xl border border-white/[0.06] bg-[#0D1017]/60 p-3 text-left transition-colors [contain-intrinsic-size:auto_240px] [content-visibility:auto] hover:border-[#FB923C]/40 hover:bg-[#171C28]"
                      >
                        <div className="aspect-square w-full overflow-hidden rounded-lg">
                          <PlaylistArtwork covers={genre.coverUrls} sizeClass="h-full w-full" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[#F4F5F7] group-hover:text-[#FDBA74]">
                            {genre.name}
                          </p>
                          <p className="truncate text-xs text-[#9AA3B2] tabular-nums">
                            {genre.trackCount} titre{genre.trackCount === 1 ? '' : 's'}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="py-12 text-center text-sm text-[#9AA3B2]">
                    Aucun genre musical détecté.
                  </p>
                ))}

              {remainingGridCount > 0 && (
                <div ref={gridSentinelRef} className="mt-5 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setVisibleGridLimit((prev) => prev + GRID_LIMIT_STEP)}
                    className="inline-flex min-h-10 items-center rounded-xl border border-white/10 bg-[#0D1017] px-4 text-xs font-medium text-[#D1D5DB] transition-colors hover:border-[#FB923C]/40 hover:text-white"
                  >
                    Afficher plus ({remainingGridCount} restant
                    {remainingGridCount === 1 ? '' : 's'})
                  </button>
                </div>
              )}
            </div>
          ) : (
          /* Tracklist Container */
          <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#11151E]">
            {/* Tracklist Column Header */}
            <div className="hidden grid-cols-[36px_44px_minmax(0,2fr)_minmax(0,1.25fr)_minmax(0,1.25fr)_minmax(0,1fr)_78px_56px_44px] items-center gap-3 border-b border-white/[0.08] px-4 py-2.5 text-xs font-medium text-[#9AA3B2] md:grid">
              <button
                type="button"
                onClick={toggleSelectAllVisible}
                disabled={tracks.length === 0}
                aria-label={
                  allVisibleSelected
                    ? 'Tout désélectionner'
                    : 'Sélectionner tous les morceaux affichés'
                }
                className={`flex h-6 w-6 items-center justify-center rounded-md border transition-colors ${
                  allVisibleSelected
                    ? 'border-[#FB923C] bg-[#FB923C]/20 text-[#FDBA74]'
                    : 'border-white/15 text-transparent hover:border-white/30'
                }`}
              >
                <Check className="h-3.5 w-3.5" />
              </button>
              <span className="sr-only">Pochette</span>
              <span>Titre</span>
              <span>Artiste</span>
              <span>Album</span>
              <span>Genre</span>
              <span className="text-right">Débit</span>
              <span className="text-right">Durée</span>
              <span className="sr-only">Lire</span>
            </div>

            {tracks.length > 0 ? (
              <>
                <ul className="divide-y divide-white/[0.05]">
                  {visibleTracks.map((track) => (
                    <MusicTrackRow
                      key={track.id}
                      track={track}
                      coverUrl={trackIndex.coverById.get(track.id) || ''}
                      trackGenre={trackIndex.genreById.get(track.id) || ''}
                      isChecked={selectedTrackIds.has(track.id)}
                      onToggleSelect={handleToggleTrackSelect}
                      onPlayTrack={handlePlayTrackById}
                    />
                  ))}
                </ul>
                {remainingTracksCount > 0 && (
                  <div
                    ref={trackSentinelRef}
                    className="flex justify-center border-t border-white/[0.06] px-4 py-3.5"
                  >
                    <button
                      type="button"
                      onClick={() => setVisibleTrackLimit((prev) => prev + TRACK_LIMIT_STEP)}
                      className="inline-flex min-h-9 items-center rounded-xl border border-white/10 bg-[#0D1017] px-4 text-xs font-medium text-[#D1D5DB] transition-colors hover:border-[#FB923C]/40 hover:text-white"
                    >
                      Afficher plus ({remainingTracksCount} morceau
                      {remainingTracksCount === 1 ? '' : 'x'} restant
                      {remainingTracksCount === 1 ? '' : 's'})
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#171C28] text-[#9AA3B2]">
                  <Music2 className="h-6 w-6" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium text-[#F4F5F7]">
                    {totalTracks === 0
                      ? 'Bibliothèque musicale vide'
                      : activePlaylist && !query && !effectiveGenreFilter
                        ? 'Aucun morceau lisible dans cette playlist'
                        : 'Aucun résultat'}
                  </p>
                  <p className="text-xs text-[#9AA3B2]">
                    {totalTracks === 0
                      ? 'Ajoutez un dossier de musique sur votre serveur hôte pour commencer.'
                      : activePlaylist && !query && !effectiveGenreFilter
                        ? 'Les pistes de cette playlist ne sont pas encore disponibles sur PlayOn.'
                        : 'Essayez un autre titre, artiste, album ou genre.'}
                  </p>
                </div>
                {(query || effectiveGenreFilter) && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex min-h-9 items-center rounded-lg border border-white/15 px-3.5 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74]"
                  >
                    Réinitialiser les filtres
                  </button>
                )}
              </div>
            )}
          </div>
          )}
        </div>
      </div>
    </section>
  );
}
