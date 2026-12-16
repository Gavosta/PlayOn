import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Cast,
  Check,
  Copy,
  ExternalLink,
  Film,
  Music,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Square,
  Tv,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  CastSessionState,
  MediaItem,
  NetworkStatus,
  WatchPartyState,
} from '../types/media';
import { formatDuration, formatPlayerTime, formatSeriesEpisodeLabel } from '../utils/format';
import { normalizeSearchText } from '../utils/search';
import { getPlayOnServerOrigin } from '../utils/clientVersion';
import { isSeriesMediaItem } from './MediaDetailView';

export interface CreateWatchPartyOptions {
  userName: string;
  roomName: string;
  mediaId: string;
  customCode?: string;
  autoPlayNextEpisode: boolean;
}

interface CastViewProps {
  catalog: MediaItem[];
  network: NetworkStatus | null;
  authToken?: string | null;
  pairedSession: CastSessionState | null;
  activeCastCode: string;
  watchParty: WatchPartyState | null;
  defaultUserName?: string;
  onJoinSession: (code: string) => Promise<void>;
  onDisconnectSession?: () => void;
  onSendCommand: (
    action: 'load' | 'play' | 'pause' | 'seek' | 'volume' | 'mute' | 'stop',
    payload?: { mediaId?: string; positionSec?: number; volume?: number; muted?: boolean }
  ) => Promise<void>;
  onOpenTvMode: () => void;
  onCreateWatchParty: (options: CreateWatchPartyOptions) => Promise<void>;
  onJoinWatchParty: (roomCode: string, userName: string) => Promise<void>;
  onLeaveWatchParty?: () => void;
  onOpenMedia: (item: MediaItem) => void;
}

type CatalogPickerEntry =
  | {
      kind: 'single';
      key: string;
      title: string;
      subtitle: string;
      item: MediaItem;
      searchText: string;
    }
  | {
      kind: 'series';
      key: string;
      title: string;
      subtitle: string;
      seasons: number[];
      episodes: MediaItem[];
      searchText: string;
    };

interface DlnaDevice {
  id: string;
  name: string;
  model: string;
  host: string;
  protocol?: 'dlna' | 'lg-webos';
  supportsPlaybackControl?: boolean;
}

interface PartyCastTarget {
  deviceId: string;
  roomCode: string;
}

export function CastView({
  catalog,
  network,
  authToken = null,
  pairedSession,
  activeCastCode,
  watchParty,
  defaultUserName = 'Hôte',
  onJoinSession,
  onDisconnectSession,
  onSendCommand,
  onOpenTvMode,
  onCreateWatchParty,
  onJoinWatchParty,
  onLeaveWatchParty,
  onOpenMedia,
}: CastViewProps) {
  const [codeInput, setCodeInput] = useState(activeCastCode || '');
  const [castMediaSearch, setCastMediaSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [chromecastMsg, setChromecastMsg] = useState('');
  const [dlnaDevices, setDlnaDevices] = useState<DlnaDevice[]>([]);
  const [playonScreens, setPlayonScreens] = useState<CastSessionState[]>([]);
  const [screensLoading, setScreensLoading] = useState(false);
  const [selectedDlnaId, setSelectedDlnaId] = useState('');
  const [selectedMediaId, setSelectedMediaId] = useState('');
  const [selectedServerUrl, setSelectedServerUrl] = useState('');
  const [dlnaLoading, setDlnaLoading] = useState(false);
  const [dlnaBusy, setDlnaBusy] = useState(false);
  const [manualTvIp, setManualTvIp] = useState('');
  const [probingTvIp, setProbingTvIp] = useState(false);
  const [dlnaError, setDlnaError] = useState('');
  const [dlnaMessage, setDlnaMessage] = useState('');
  const [partyCastTarget, setPartyCastTarget] = useState<PartyCastTarget | null>(null);
  const previousPartyMediaIdRef = useRef<string | null>(null);
  const lastPartyCastStateRef = useRef<{
    mediaId: string;
    status: 'playing' | 'paused';
    positionSec: number;
    updatedAt: number;
  } | null>(null);

  const [partyUser, setPartyUser] = useState(defaultUserName || 'Hôte');
  const [roomName, setRoomName] = useState('');
  const [customPin, setCustomPin] = useState('');
  const [mediaSearch, setMediaSearch] = useState('');
  const [selectedEntryKey, setSelectedEntryKey] = useState<string>('');
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');
  const [autoPlayNextEpisode, setAutoPlayNextEpisode] = useState<boolean>(true);
  const [creatingParty, setCreatingParty] = useState(false);
  const [partyCodeInput, setPartyCodeInput] = useState('');
  const [partyError, setPartyError] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  const tvUrl = `${network?.lanUrls[0] || getPlayOnServerOrigin()}/?mode=tv`;

  // Group server catalog into individual media + grouped series for clean selection
  const catalogEntries = useMemo<CatalogPickerEntry[]>(() => {
    const seriesMap = new Map<string, MediaItem[]>();
    const singles: CatalogPickerEntry[] = [];

    for (const item of catalog) {
      if (isSeriesMediaItem(item)) {
        const seriesKey = (item.seriesName || item.title || item.id).trim().toLowerCase();
        const existing = seriesMap.get(seriesKey) || [];
        existing.push(item);
        seriesMap.set(seriesKey, existing);
      } else {
        singles.push({
          kind: 'single',
          key: `item:${item.id}`,
          title: item.title,
          subtitle: `${item.category}${item.year ? ` · ${item.year}` : ''}${item.durationSec > 0 ? ` · ${formatDuration(item.durationSec)}` : ''}`,
          item,
          searchText: `${item.title} ${item.category} ${item.artistName || ''} ${item.year || ''} ${item.description || ''}`.toLowerCase(),
        });
      }
    }

    const seriesEntries: CatalogPickerEntry[] = Array.from(seriesMap.entries()).map(
      ([seriesKey, eps]) => {
        const sortedEps = [...eps].sort((a, b) => {
          const sa = a.seasonNumber || 1;
          const sb = b.seasonNumber || 1;
          if (sa !== sb) return sa - sb;
          const ea = a.episodeNumber || 0;
          const eb = b.episodeNumber || 0;
          if (ea !== eb) return ea - eb;
          return a.title.localeCompare(b.title);
        });
        const seasons = Array.from(
          new Set(sortedEps.map((ep) => ep.seasonNumber || 1))
        ).sort((a, b) => a - b);
        const seriesTitle = (sortedEps[0]?.seriesName || sortedEps[0]?.title || 'Série').trim();
        return {
          kind: 'series',
          key: `series:${seriesKey}`,
          title: seriesTitle,
          subtitle: `Série · ${seasons.length} saison${seasons.length > 1 ? 's' : ''} · ${sortedEps.length} épisode${sortedEps.length > 1 ? 's' : ''}`,
          seasons,
          episodes: sortedEps,
          searchText: `${seriesTitle} séries ${sortedEps
            .map((e) => `${e.title} ${e.description || ''}`)
            .join(' ')}`.toLowerCase(),
        };
      }
    );

    return [...seriesEntries, ...singles].sort((a, b) => a.title.localeCompare(b.title));
  }, [catalog]);

  const filteredEntries = useMemo(() => {
    const q = mediaSearch.trim().toLowerCase();
    if (!q) return catalogEntries;
    return catalogEntries.filter((entry) => entry.searchText.includes(q));
  }, [catalogEntries, mediaSearch]);

  // Keep a valid default selection whenever catalog loads
  useEffect(() => {
    if (catalogEntries.length === 0) return;
    if (!selectedEntryKey || !catalogEntries.some((e) => e.key === selectedEntryKey)) {
      const first = catalogEntries[0];
      setSelectedEntryKey(first.key);
      if (first.kind === 'series') {
        const firstSeason = first.seasons[0] ?? 1;
        setSelectedSeason(firstSeason);
        const firstEp =
          first.episodes.find((ep) => (ep.seasonNumber || 1) === firstSeason) || first.episodes[0];
        setSelectedEpisodeId(firstEp?.id || '');
      } else {
        setSelectedEpisodeId(first.item.id);
      }
    }
  }, [catalogEntries, selectedEntryKey]);

  const selectedEntry = useMemo(
    () => catalogEntries.find((e) => e.key === selectedEntryKey) || null,
    [catalogEntries, selectedEntryKey]
  );

  const selectedSeriesSeasonEpisodes = useMemo(() => {
    if (!selectedEntry || selectedEntry.kind !== 'series') return [];
    return selectedEntry.episodes.filter((ep) => (ep.seasonNumber || 1) === selectedSeason);
  }, [selectedEntry, selectedSeason]);

  const resolvedMedia = useMemo<MediaItem | null>(() => {
    if (!selectedEntry) return null;
    if (selectedEntry.kind === 'single') return selectedEntry.item;
    return (
      selectedSeriesSeasonEpisodes.find((ep) => ep.id === selectedEpisodeId) ||
      selectedSeriesSeasonEpisodes[0] ||
      selectedEntry.episodes[0] ||
      null
    );
  }, [selectedEntry, selectedSeriesSeasonEpisodes, selectedEpisodeId]);

  const handleSelectEntry = (entry: CatalogPickerEntry) => {
    setSelectedEntryKey(entry.key);
    if (entry.kind === 'series') {
      const firstSeason = entry.seasons[0] ?? 1;
      setSelectedSeason(firstSeason);
      const firstEp =
        entry.episodes.find((ep) => (ep.seasonNumber || 1) === firstSeason) || entry.episodes[0];
      setSelectedEpisodeId(firstEp?.id || '');
    } else {
      setSelectedEpisodeId(entry.item.id);
    }
  };

  const handleSelectSeason = (seasonNum: number) => {
    setSelectedSeason(seasonNum);
    if (selectedEntry?.kind === 'series') {
      const firstEp =
        selectedEntry.episodes.find((ep) => (ep.seasonNumber || 1) === seasonNum) ||
        selectedEntry.episodes[0];
      setSelectedEpisodeId(firstEp?.id || '');
    }
  };

  useEffect(() => {
    if (activeCastCode && !codeInput) {
      setCodeInput(activeCastCode);
    }
  }, [activeCastCode, codeInput]);

  const handleConnect = async () => {
    const cleaned = codeInput.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Saisissez le code à 6 chiffres affiché sur l’écran TV.');
      return;
    }
    setCodeInput(cleaned);
    setBusy(true);
    setError('');
    try {
      await onJoinSession(cleaned);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Aucune session active trouvée pour ce code.'
      );
    } finally {
      setBusy(false);
    }
  };

  const runCastCommand = async (
    action: 'load' | 'play' | 'pause' | 'seek' | 'volume' | 'mute' | 'stop',
    payload?: { mediaId?: string; positionSec?: number; volume?: number; muted?: boolean }
  ) => {
    setError('');
    try {
      await onSendCommand(action, payload);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Échec de la commande TV.');
    }
  };

  const handleGoogleCastDiscovery = () => {
    const win = window as unknown as {
      chrome?: { cast?: { requestSession?: (ok: () => void, err: () => void) => void } };
    };
    if (win.chrome?.cast?.requestSession) {
      win.chrome.cast.requestSession(
        () => setChromecastMsg('Chromecast connecté sur le réseau local.'),
        () => setChromecastMsg('Aucun Chromecast détecté par le navigateur.')
      );
      return;
    }
    setChromecastMsg(
      'Pour Chromecast matériel, ouvrez cette page dans Chrome sur votre réseau local, ou utilisez le Récepteur universel pour Fire TV Stick et Android TV.'
    );
  };

  const handleStartWatchParty = async () => {
    setPartyError('');
    const targetMedia = resolvedMedia || catalog[0] || null;
    if (!targetMedia) {
      setPartyError('Aucun média disponible sur le serveur.');
      return;
    }
    const cleanPin = customPin.replace(/\D/g, '');
    if (customPin.trim() && cleanPin.length !== 4) {
      setPartyError('Le code personnalisé doit contenir exactement 4 chiffres.');
      return;
    }
    setCreatingParty(true);
    try {
      const cleanUser = partyUser.trim() || 'Hôte';
      await onCreateWatchParty({
        userName: cleanUser,
        roomName: roomName.trim() || `Salon de ${cleanUser}`,
        mediaId: targetMedia.id,
        customCode: cleanPin.length === 4 ? cleanPin : undefined,
        autoPlayNextEpisode,
      });
      onOpenMedia(targetMedia);
    } catch (err) {
      setPartyError(
        err instanceof Error ? err.message : 'Impossible de créer le salon simultané.'
      );
    } finally {
      setCreatingParty(false);
    }
  };

  const handleJoinPartyForm = async (e: FormEvent) => {
    e.preventDefault();
    setPartyError('');
    const rawCode = partyCodeInput.trim().toUpperCase();
    if (!rawCode) {
      setPartyError('Entrez le code à 4 chiffres du salon.');
      return;
    }
    try {
      await onJoinWatchParty(rawCode, partyUser.trim() || 'Invité');
    } catch (err) {
      setPartyError(err instanceof Error ? err.message : 'Salon introuvable.');
    }
  };

  const activeMedia = pairedSession?.mediaId
    ? catalog.find((item) => item.id === pairedSession.mediaId) || null
    : null;

  const currentPartyMedia = watchParty?.mediaId
    ? catalog.find((item) => item.id === watchParty.mediaId) || null
    : null;
  const videoCatalog = useMemo(
    () => catalog.filter((item) => item.mediaKind === 'video'),
    [catalog]
  );
  const selectedMedia = videoCatalog.find((item) => item.id === selectedMediaId) || null;
  const lanServerUrls = useMemo(
    () => network?.lanUrls?.filter((url) => /^http:\/\/.+/i.test(url)) || [],
    [network?.lanUrls]
  );

  useEffect(() => {
    if (!selectedServerUrl || !lanServerUrls.includes(selectedServerUrl)) {
      setSelectedServerUrl(lanServerUrls[0] || '');
    }
  }, [lanServerUrls, selectedServerUrl]);

  useEffect(() => {
    const partyMediaId = watchParty?.mediaId || null;
    if (partyMediaId && partyMediaId !== previousPartyMediaIdRef.current) {
      setSelectedMediaId(partyMediaId);
    }
    previousPartyMediaIdRef.current = partyMediaId;
  }, [watchParty?.mediaId]);

  useEffect(() => {
    if (!videoCatalog.some((item) => item.id === selectedMediaId)) {
      setSelectedMediaId(videoCatalog[0]?.id || '');
    }
  }, [selectedMediaId, videoCatalog]);

  const authHeaders = useCallback(
    (json = false): Record<string, string> => ({
      ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }),
    [authToken]
  );

  const discoverPlayOnScreens = useCallback(async () => {
    setScreensLoading(true);
    try {
      const response = await fetch('/api/cast/sessions', {
        headers: authHeaders(),
        credentials: 'include',
        cache: 'no-store',
      });
      if (!response.ok) return;
      const data = (await response.json().catch(() => ({}))) as {
        sessions?: CastSessionState[];
      };
      setPlayonScreens(Array.isArray(data.sessions) ? data.sessions : []);
    } catch {
      // Ignore transient discovery failure
    } finally {
      setScreensLoading(false);
    }
  }, [authHeaders]);

  const discoverDlnaDevices = useCallback(async () => {
    setDlnaLoading(true);
    setDlnaError('');
    setDlnaMessage('');
    try {
      const response = await fetch('/api/cast/dlna/devices', {
        headers: authHeaders(),
        credentials: 'include',
        cache: 'no-store',
      });
      const data = (await response.json().catch(() => ({}))) as {
        devices?: DlnaDevice[];
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || 'La recherche des téléviseurs a échoué.');
      const devices = Array.isArray(data.devices) ? data.devices : [];
      setDlnaDevices(devices);
      setSelectedDlnaId((current) =>
        devices.some((device) => device.id === current) ? current : devices[0]?.id || ''
      );
      if (devices.length === 0) {
        setDlnaMessage(
          'Aucun téléviseur détecté. Vérifiez que PlayOn et le téléviseur sont sur le même Wi-Fi et que « LG Connect Apps » ou le partage DLNA est activé.'
        );
      } else {
        setDlnaMessage(`${devices.length} téléviseur(s) compatible(s) détecté(s).`);
      }
    } catch (err) {
      setDlnaError(
        err instanceof Error ? err.message : 'Impossible de rechercher les téléviseurs du réseau.'
      );
    } finally {
      setDlnaLoading(false);
    }
  }, [authHeaders]);

  const probeTvByIp = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const cleaned = manualTvIp.trim();
      if (!cleaned) {
        setDlnaError('Saisissez l’adresse IP locale du téléviseur (ex. 192.168.1.45).');
        return;
      }
      setProbingTvIp(true);
      setDlnaError('');
      setDlnaMessage('');
      try {
        const response = await fetch('/api/cast/dlna/probe', {
          method: 'POST',
          headers: authHeaders(true),
          credentials: 'include',
          body: JSON.stringify({ host: cleaned }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          devices?: DlnaDevice[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error || 'Aucun téléviseur détecté à cette IP.');
        const found = Array.isArray(data.devices) ? data.devices : [];
        if (found.length === 0) {
          setDlnaMessage(
            `Aucun service DLNA ou LG webOS actif sur ${cleaned}. Vérifiez que le téléviseur est allumé et que « LG Connect Apps » est activé.`
          );
          return;
        }
        setDlnaDevices((prev) => {
          const merged = [...prev];
          for (const dev of found) {
            const idx = merged.findIndex((item) => item.id === dev.id || item.host === dev.host);
            if (idx >= 0) merged[idx] = dev;
            else merged.push(dev);
          }
          return merged;
        });
        setSelectedDlnaId(found[0].id);
        setManualTvIp('');
        setDlnaMessage(`${found.map((d) => d.name).join(', ')} ajouté (${cleaned}).`);
      } catch (err) {
        setDlnaError(
          err instanceof Error ? err.message : 'Impossible de contacter cette adresse IP.'
        );
      } finally {
        setProbingTvIp(false);
      }
    },
    [authHeaders, manualTvIp]
  );

  useEffect(() => {
    void discoverPlayOnScreens();
    void discoverDlnaDevices();
  }, [discoverDlnaDevices, discoverPlayOnScreens]);

  const sendDlnaCommand = useCallback(
    async (
      deviceId: string,
      action: 'play' | 'pause' | 'stop' | 'seek',
      positionSec?: number
    ) => {
      const response = await fetch('/api/cast/dlna/command', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ deviceId, action, positionSec }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || 'La commande envoyée au téléviseur a échoué.');
    },
    [authHeaders]
  );

  const castMediaToDlna = useCallback(
    async (media: MediaItem, deviceId: string) => {
      if (!selectedServerUrl) {
        throw new Error('Choisissez une adresse LAN du serveur PlayOn avant de diffuser.');
      }
      const party = watchParty?.mediaId === media.id ? watchParty : null;
      const response = await fetch('/api/cast/dlna/play', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          deviceId,
          mediaId: media.id,
          serverUrl: selectedServerUrl,
          positionSec: party?.positionSec || 0,
          status: party?.status || 'playing',
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || 'Le téléviseur n’a pas lancé la lecture.');

      if (party) {
        setPartyCastTarget({ deviceId, roomCode: party.roomCode });
        lastPartyCastStateRef.current = {
          mediaId: party.mediaId || media.id,
          status: party.status,
          positionSec: party.positionSec,
          updatedAt: party.updatedAt,
        };
        setDlnaMessage(
          `Lecture du salon « ${party.roomName} » envoyée à ${dlnaDevices.find((device) => device.id === deviceId)?.name || 'votre téléviseur'}.`
        );
      } else {
        setPartyCastTarget(null);
        lastPartyCastStateRef.current = null;
        setDlnaMessage(
          `Lecture envoyée à ${dlnaDevices.find((device) => device.id === deviceId)?.name || 'votre téléviseur'}.`
        );
      }
      setDlnaError('');
    },
    [authHeaders, dlnaDevices, selectedServerUrl, watchParty]
  );

  useEffect(() => {
    const target = partyCastTarget;
    if (!target || !watchParty || target.roomCode !== watchParty.roomCode) return;
    const previous = lastPartyCastStateRef.current;
    if (!previous) return;

    if (watchParty.mediaId && watchParty.mediaId !== previous.mediaId) {
      const nextMedia = videoCatalog.find((item) => item.id === watchParty.mediaId);
      if (!nextMedia) return;
      lastPartyCastStateRef.current = {
        mediaId: watchParty.mediaId,
        status: watchParty.status,
        positionSec: watchParty.positionSec,
        updatedAt: watchParty.updatedAt,
      };
      void castMediaToDlna(nextMedia, target.deviceId).catch((err) => {
        setDlnaError(
          err instanceof Error ? err.message : 'Impossible de synchroniser le film sur le téléviseur.'
        );
      });
      return;
    }

    if (watchParty.status !== previous.status) {
      lastPartyCastStateRef.current = {
        ...previous,
        status: watchParty.status,
        positionSec: watchParty.positionSec,
        updatedAt: watchParty.updatedAt,
      };
      void sendDlnaCommand(
        target.deviceId,
        watchParty.status === 'playing' ? 'play' : 'pause'
      ).catch((err) => {
        setDlnaError(err instanceof Error ? err.message : 'La télécommande DLNA a échoué.');
      });
      return;
    }

    const elapsedSec = Math.max(0, (watchParty.updatedAt - previous.updatedAt) / 1000);
    const expectedPositionSec =
      previous.positionSec +
      (previous.status === 'playing' ? elapsedSec * watchParty.playbackRate : 0);
    if (Math.abs(watchParty.positionSec - expectedPositionSec) > 4) {
      lastPartyCastStateRef.current = {
        ...previous,
        positionSec: watchParty.positionSec,
        updatedAt: watchParty.updatedAt,
      };
      void sendDlnaCommand(target.deviceId, 'seek', watchParty.positionSec).catch((err) => {
        setDlnaError(err instanceof Error ? err.message : 'La synchronisation du film a échoué.');
      });
      return;
    }

    lastPartyCastStateRef.current = {
      ...previous,
      positionSec: watchParty.positionSec,
      updatedAt: watchParty.updatedAt,
    };
  }, [castMediaToDlna, partyCastTarget, sendDlnaCommand, videoCatalog, watchParty]);

  return (
    <div className="space-y-6">
      <section className="space-y-1 max-w-2xl">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F4F5F7]">
          Diffusion TV &amp; Lecture Simultanée
        </h1>
        <p className="text-xs sm:text-sm text-[#9AA3B2]">
          Diffusez sur Fire TV Stick, Android TV ou Chromecast, ou lancez un salon synchronisé à plusieurs.
        </p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Left: Pair & Remote Control */}
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-6">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Télécommande &amp; Jumelage Récepteur TV
            </h2>
            <p className="text-xs text-[#9AA3B2]">
              Sélectionnez un écran détecté ou ouvrez <code className="font-mono text-[#F4F5F7]">{tvUrl}</code> sur votre Fire TV Stick / téléviseur.
            </p>
          </div>

          <div className="space-y-2.5 p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#D1D5DB]">
                Écrans PlayOn détectés ({playonScreens.length})
              </span>
              <button
                type="button"
                onClick={() => void discoverPlayOnScreens()}
                disabled={screensLoading}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${screensLoading ? 'animate-spin text-[#FB923C]' : ''}`} />
                <span>Actualiser</span>
              </button>
            </div>
            {playonScreens.length > 0 ? (
              <div className="space-y-2">
                {playonScreens.map((screen) => {
                  const isPaired = pairedSession?.code === screen.code;
                  return (
                    <div
                      key={screen.code}
                      className={`flex items-center justify-between gap-3 px-3 py-2 rounded-xl border ${
                        isPaired
                          ? 'bg-[#22C55E]/10 border-[#22C55E]/40'
                          : 'bg-[#11151E] border-white/[0.08]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Tv className="w-4 h-4 text-[#FB923C] shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-medium text-[#F4F5F7] truncate">
                            {screen.deviceName || 'Écran TV PlayOn'}
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-[#9AA3B2]">
                            Code {screen.code}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy || isPaired}
                        onClick={() => {
                          setCodeInput(screen.code);
                          setBusy(true);
                          setError('');
                          void onJoinSession(screen.code)
                            .catch((err) => {
                              setError(
                                err instanceof Error && err.message
                                  ? err.message
                                  : 'Aucune session active trouvée pour ce code.'
                              );
                            })
                            .finally(() => setBusy(false));
                        }}
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium shrink-0 cursor-pointer disabled:opacity-60 ${
                          isPaired
                            ? 'bg-[#22C55E]/20 text-[#86EFAC] border border-[#22C55E]/35'
                            : 'playon-btn-primary'
                        }`}
                      >
                        {isPaired ? 'Connecté' : 'Jumeler'}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-[#9AA3B2]">
                {screensLoading
                  ? 'Recherche des écrans PlayOn en cours…'
                  : 'Aucun écran en Mode TV ouvert actuellement.'}
              </p>
            )}
          </div>

          <form
            className="flex flex-wrap items-center gap-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void handleConnect();
            }}
          >
            <input
              name="tv-pair-code"
              type="text"
              inputMode="numeric"
              maxLength={12}
              value={codeInput}
              onChange={(e) => {
                setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (error) setError('');
              }}
              placeholder="Code à 6 chiffres"
              aria-label="Code d'appairage TV à 6 chiffres"
              className="flex-1 min-w-[160px] px-4 py-2.5 rounded-xl bg-[#090B10] border border-white/15 font-mono tabular-nums text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C] min-h-[44px]"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2.5 rounded-xl playon-btn-primary text-xs sm:text-sm whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 min-h-[44px]"
            >
              {busy ? 'Connexion...' : 'Connecter l’écran'}
            </button>
          </form>

          {error && <p role="alert" className="text-xs text-[#EF4444]">{error}</p>}

          {pairedSession ? (
            <div className="pt-4 border-t border-white/[0.08] space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs text-[#9AA3B2]">Session active</p>
                  <p className="text-base font-mono font-semibold tabular-nums text-[#F4F5F7]">
                    Code {pairedSession.code} · {pairedSession.receiversCount} écran(s) connecté(s)
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-medium text-[#22C55E]">
                    {pairedSession.receiversCount > 0 ? 'Connecté en direct' : 'En attente d’écran'}
                  </span>
                  {onDisconnectSession && (
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        onDisconnectSession();
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#9AA3B2] hover:text-[#F4F5F7] hover:border-white/25 cursor-pointer"
                    >
                      Déconnecter
                    </button>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium text-[#F4F5F7] truncate">
                    {activeMedia
                      ? activeMedia.seriesName
                        ? `${activeMedia.seriesName} · ${activeMedia.title}`
                        : activeMedia.title
                      : 'Aucun média en cours sur la TV'}
                  </p>
                  <span className="text-xs font-mono tabular-nums text-[#9AA3B2] shrink-0">
                    {pairedSession.status === 'playing'
                      ? `Lecture${pairedSession.positionSec > 0 ? ` · ${formatPlayerTime(pairedSession.positionSec)}` : ''}`
                      : pairedSession.status === 'paused'
                        ? `En pause${pairedSession.positionSec > 0 ? ` · ${formatPlayerTime(pairedSession.positionSec)}` : ''}`
                        : 'Inactif'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void runCastCommand(pairedSession.status === 'playing' ? 'pause' : 'play')
                    }
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer min-h-[40px]"
                  >
                    {pairedSession.status === 'playing' ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Lecture</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runCastCommand('seek', {
                        positionSec: Math.max(0, pairedSession.positionSec - 5),
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#171C28] text-xs text-[#F4F5F7] hover:bg-white/10 cursor-pointer min-h-[40px]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>-5s</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runCastCommand('seek', {
                        positionSec: pairedSession.positionSec + 5,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] hover:bg-white/10 transition-colors cursor-pointer min-h-[40px]"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>+5s</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runCastCommand('mute', { muted: !pairedSession.muted })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] hover:bg-white/10 transition-colors cursor-pointer min-h-[40px]"
                  >
                    {pairedSession.muted ? (
                      <VolumeX className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    <span>{pairedSession.muted ? 'Son coupé' : 'Muet'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void runCastCommand('stop')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs text-[#EF4444] hover:bg-white/10 transition-colors cursor-pointer min-h-[40px]"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Arrêter</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[#9AA3B2]">
                    Envoyer immédiatement un média sur la TV :
                  </p>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9AA3B2]" />
                  <input
                    type="text"
                    value={castMediaSearch}
                    onChange={(e) => setCastMediaSearch(e.target.value)}
                    placeholder="Filtrer un film, une série ou une piste…"
                    aria-label="Filtrer les médias à envoyer sur la TV"
                    className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#090B10] py-2 pl-9 pr-9 text-xs sm:text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:border-[#FB923C] focus:outline-none"
                  />
                  {castMediaSearch && (
                    <button
                      type="button"
                      onClick={() => setCastMediaSearch('')}
                      aria-label="Effacer le filtre"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="max-h-64 overflow-y-auto playon-scroll divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl">
                  {(() => {
                    const tokens = normalizeSearchText(castMediaSearch).split(/\s+/).filter(Boolean);
                    const filteredCastCatalog =
                      tokens.length === 0
                        ? catalog
                        : catalog.filter((item) => {
                            const hay = normalizeSearchText(
                              `${item.title} ${item.seriesName || ''} ${item.category} ${item.artistName || ''}`
                            );
                            return tokens.every((tok) => hay.includes(tok));
                          });
                    if (filteredCastCatalog.length === 0) {
                      return (
                        <p className="px-3.5 py-4 text-center text-xs text-[#9AA3B2]">
                          Aucun média trouvé.
                        </p>
                      );
                    }
                    return filteredCastCatalog.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[#090B10]/70 hover:bg-[#171C28] transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#F4F5F7] truncate">
                            {item.seriesName ? `${item.seriesName} · ${item.title}` : item.title}
                          </p>
                          <p className="text-xs text-[#9AA3B2] truncate">
                            {item.category} · {formatDuration(item.durationSec)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void runCastCommand('load', { mediaId: item.id })}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Lancer sur TV
                        </button>
                      </div>
                    ));
                  })()}
                </div>
              </div>
            </div>
          ) : (
            <div className="pt-4 border-t border-white/[0.08] text-xs text-[#9AA3B2]">
              Aucune TV jumelée pour le moment. Ouvrez le Récepteur TV pour obtenir un code.
            </div>
          )}
        </div>

        {/* Right: Watch Party + Fire TV Stick + Google Cast */}
        <div className="space-y-6">
          {/* Watch Together Card */}
          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <Users className="w-5 h-5 text-[#FB923C]" />
                  <h2 className="text-lg font-semibold text-[#F4F5F7]">
                    Lecture simultanée à plusieurs (Watch Party)
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-[#9AA3B2] leading-relaxed">
                  Créez un salon avec nom et code à 4 chiffres, recherchez un film ou une série et regardez ensemble en temps réel.
                </p>
              </div>
            </div>

            {watchParty && (
              <div className="p-4 rounded-xl bg-[#090B10] border border-[#22C55E]/35 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#F4F5F7] truncate">
                      {watchParty.roomName || 'Salon actif'}
                    </p>
                    <p className="text-xs text-[#9AA3B2] truncate">
                      {currentPartyMedia
                        ? `${currentPartyMedia.seriesName ? `${currentPartyMedia.seriesName} · ` : ''}${formatSeriesEpisodeLabel(currentPartyMedia) ? `${formatSeriesEpisodeLabel(currentPartyMedia)} — ` : ''}${currentPartyMedia.title}`
                        : 'Lecture synchronisée active'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(watchParty.roomCode.replace(/^LS-/, '')).catch(() => {});
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 1600);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 font-mono tabular-nums text-xs text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
                  >
                    <span>Code : {watchParty.roomCode.replace(/^LS-/, '')}</span>
                    {copiedCode ? (
                      <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9AA3B2]">
                  <span>
                    Participants ({watchParty.participants.length}) :{' '}
                    <strong className="text-[#F4F5F7]">
                      {watchParty.participants.map((p) => p.name).join(', ')}
                    </strong>
                  </span>
                  <span>
                    Enchaîner épisodes :{' '}
                    <strong className={watchParty.autoPlayNextEpisode ? 'text-[#22C55E]' : 'text-[#F4F5F7]'}>
                      {watchParty.autoPlayNextEpisode ? 'Oui' : 'Non'}
                    </strong>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {currentPartyMedia && (
                    <button
                      type="button"
                      onClick={() => onOpenMedia(currentPartyMedia)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Ouvrir le lecteur du salon</span>
                    </button>
                  )}
                  {onLeaveWatchParty && (
                    <button
                      type="button"
                      onClick={onLeaveWatchParty}
                      className="px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#EF4444] hover:bg-white/10 cursor-pointer"
                    >
                      Quitter le salon
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Salon Identity + 4-digit PIN */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="wp-room-name" className="block text-xs text-[#9AA3B2]">
                  Nom du salon
                </label>
                <input
                  id="wp-room-name"
                  type="text"
                  maxLength={48}
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="Ex. Soirée Ciné"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wp-user-name" className="block text-xs text-[#9AA3B2]">
                  Votre pseudo
                </label>
                <input
                  id="wp-user-name"
                  type="text"
                  maxLength={32}
                  value={partyUser}
                  onChange={(e) => setPartyUser(e.target.value)}
                  placeholder="Votre pseudo"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wp-custom-pin" className="block text-xs text-[#9AA3B2]">
                  Code à 4 chiffres
                </label>
                <input
                  id="wp-custom-pin"
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={customPin}
                  onChange={(e) => setCustomPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="Auto (ex. 4821)"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 font-mono tabular-nums text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
            </div>

            {/* Server-wide Media Search & Picker */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="wp-media-search" className="text-xs font-medium text-[#F4F5F7]">
                  Choisir un film, une série ou une musique sur le serveur
                </label>
                <span className="text-[11px] font-mono tabular-nums text-[#9AA3B2]">
                  {filteredEntries.length} résultat{filteredEntries.length > 1 ? 's' : ''}
                </span>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-[#9AA3B2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="wp-media-search"
                  type="search"
                  value={mediaSearch}
                  onChange={(e) => setMediaSearch(e.target.value)}
                  placeholder="Rechercher parmi tout le serveur (titre, série, année)..."
                  className="w-full pl-9 pr-8 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                {mediaSearch && (
                  <button
                    type="button"
                    onClick={() => setMediaSearch('')}
                    aria-label="Effacer la recherche"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="max-h-52 overflow-y-auto playon-scroll border border-white/[0.08] rounded-xl divide-y divide-white/[0.06] bg-[#090B10]/80">
                {filteredEntries.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-[#9AA3B2]">
                    Aucun média ne correspond à « {mediaSearch} ».
                  </p>
                ) : (
                  filteredEntries.map((entry) => {
                    const active = selectedEntry?.key === entry.key;
                    const Icon =
                      entry.kind === 'series'
                        ? Tv
                        : entry.item.mediaKind === 'audio'
                          ? Music
                          : Film;
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => handleSelectEntry(entry)}
                        className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                          active ? 'bg-[#FB923C]/15' : 'hover:bg-[#171C28]/80'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              active ? 'text-[#FB923C]' : 'text-[#9AA3B2]'
                            }`}
                          />
                          <div className="min-w-0">
                            <p
                              className={`text-xs font-medium truncate ${
                                active ? 'text-[#FDBA74]' : 'text-[#F4F5F7]'
                              }`}
                            >
                              {entry.title}
                            </p>
                            <p className="text-[11px] text-[#9AA3B2] truncate">{entry.subtitle}</p>
                          </div>
                        </div>
                        {active && <Check className="w-4 h-4 text-[#FB923C] shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Cascading Season -> Episode selector when a Series is chosen */}
            {selectedEntry?.kind === 'series' && (
              <div className="p-3.5 rounded-xl bg-[#090B10] border border-[#FB923C]/30 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="wp-season-select" className="block text-xs text-[#9AA3B2]">
                      Saison
                    </label>
                    <select
                      id="wp-season-select"
                      value={selectedSeason}
                      onChange={(e) => handleSelectSeason(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/15 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    >
                      {selectedEntry.seasons.map((seasonNum) => (
                        <option key={seasonNum} value={seasonNum}>
                          Saison {seasonNum}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="wp-episode-select" className="block text-xs text-[#9AA3B2]">
                      Épisode
                    </label>
                    <select
                      id="wp-episode-select"
                      value={resolvedMedia?.id || ''}
                      onChange={(e) => setSelectedEpisodeId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/15 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    >
                      {selectedSeriesSeasonEpisodes.map((ep) => (
                        <option key={ep.id} value={ep.id}>
                          {ep.episodeNumber
                            ? `Ép. ${String(ep.episodeNumber).padStart(2, '0')} · `
                            : ''}
                          {ep.title}
                          {ep.durationSec > 0 ? ` (${formatDuration(ep.durationSec)})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Oui / Non button for automatic episode chaining */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <span className="text-xs text-[#D1D5DB]">
                Enchaîner les épisodes automatiquement dans le salon :
              </span>
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#11151E] border border-white/10">
                <button
                  type="button"
                  onClick={() => setAutoPlayNextEpisode(true)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    autoPlayNextEpisode
                      ? 'playon-btn-primary'
                      : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                  }`}
                >
                  Oui
                </button>
                <button
                  type="button"
                  onClick={() => setAutoPlayNextEpisode(false)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    !autoPlayNextEpisode
                      ? 'playon-btn-primary'
                      : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                  }`}
                >
                  Non
                </button>
              </div>
            </div>

            {/* Create & Join Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <button
                type="button"
                disabled={creatingParty || catalog.length === 0}
                onClick={handleStartWatchParty}
                className="px-4 py-2.5 rounded-xl playon-btn-primary text-xs sm:text-sm cursor-pointer disabled:opacity-50 min-h-[44px]"
              >
                {creatingParty ? 'Création...' : 'Créer le salon simultané'}
              </button>

              <form onSubmit={handleJoinPartyForm} className="flex items-center gap-2">
                <input
                  name="watch-party-join-code"
                  type="text"
                  maxLength={7}
                  value={partyCodeInput}
                  onChange={(e) => setPartyCodeInput(e.target.value.toUpperCase())}
                  placeholder="Code (ex. 4821)"
                  className="w-32 px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/15 text-xs font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C] min-h-[44px]"
                />
                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer min-h-[44px]"
                >
                  Rejoindre
                </button>
              </form>
            </div>
            {partyError && <p className="text-xs text-[#EF4444]">{partyError}</p>}
          </div>

          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Tv className="w-5 h-5 text-[#FB923C]" />
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Écran Récepteur Fire TV Stick &amp; Android TV
              </h2>
            </div>
            <p className="text-sm text-[#9AA3B2] leading-relaxed">
              Affiche une interface plein écran pilotable à la télécommande (D-pad) et génère un code d’appairage temps réel.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onOpenTvMode}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl playon-btn-primary text-sm cursor-pointer"
              >
                <Tv className="w-4 h-4" />
                <span>Passer cet écran en Mode TV</span>
              </button>
              <a
                href="/?mode=tv"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:bg-white/10"
              >
                <span>Nouvel onglet</span>
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>
          </div>

          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Cast className="w-5 h-5 text-[#FB923C]" />
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Google Cast &amp; Chromecast LAN
              </h2>
            </div>
            <p className="text-sm text-[#9AA3B2] leading-relaxed">
              Flux servis avec HTTP Byte-Range (206) sans transcodage cloud tiers.
            </p>
            <button
              type="button"
              onClick={handleGoogleCastDiscovery}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:bg-white/10 cursor-pointer"
            >
              <Cast className="w-4 h-4 text-[#FB923C]" />
              <span>Rechercher un appareil Chromecast</span>
            </button>
            {chromecastMsg && <p className="text-xs text-[#FDBA74]">{chromecastMsg}</p>}
          </div>

          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Tv className="w-5 h-5 text-[#FB923C]" />
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Téléviseurs réseau (Samsung / LG webOS / Hisense)
              </h2>
            </div>
            <p className="text-sm text-[#9AA3B2] leading-relaxed">
              Repérez les téléviseurs compatibles DLNA ou LG webOS sur le même réseau Wi-Fi. Sur
              DLNA, le film du salon actif suit les pauses et sauts du Watch Party; sur LG webOS,
              acceptez la demande sur l’écran TV lors de la première connexion.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void discoverDlnaDevices()}
                disabled={dlnaLoading}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:bg-white/10 cursor-pointer disabled:opacity-50"
              >
                <Search className={`w-4 h-4 text-[#FB923C] ${dlnaLoading ? 'animate-pulse' : ''}`} />
                <span>{dlnaLoading ? 'Recherche sur le réseau…' : 'Rechercher des téléviseurs'}</span>
              </button>
              <form onSubmit={probeTvByIp} className="flex flex-1 min-w-[240px] items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  value={manualTvIp}
                  onChange={(e) => setManualTvIp(e.target.value)}
                  placeholder="Ajouter par IP (ex. 192.168.1.45)"
                  aria-label="Adresse IP locale du téléviseur"
                  className="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 font-mono text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                <button
                  type="submit"
                  disabled={probingTvIp}
                  className="px-3.5 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  {probingTvIp ? 'Test…' : 'Ajouter'}
                </button>
              </form>
            </div>
            {dlnaDevices.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs text-[#9AA3B2]">
                  Téléviseur
                  <select
                    name="cast-dlna-device"
                    value={selectedDlnaId}
                    onChange={(event) => setSelectedDlnaId(event.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7]"
                  >
                    {dlnaDevices.map((device) => (
                      <option key={device.id} value={device.id}>
                        {device.name}
                        {device.protocol === 'lg-webos' ? ' [LG webOS]' : ' [DLNA]'}
                        {device.model ? ` — ${device.model}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-xs text-[#9AA3B2]">
                  Adresse locale du serveur
                  <select
                    name="cast-dlna-server-url"
                    value={selectedServerUrl}
                    onChange={(event) => setSelectedServerUrl(event.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7]"
                  >
                    {lanServerUrls.length === 0 && (
                      <option value="" disabled>Adresse LAN introuvable</option>
                    )}
                    {lanServerUrls.map((url) => (
                      <option key={url} value={url}>{url}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-xs text-[#9AA3B2] sm:col-span-2">
                  Film à projeter
                  <select
                    name="cast-dlna-media"
                    value={selectedMediaId}
                    onChange={(event) => setSelectedMediaId(event.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7]"
                  >
                    {videoCatalog.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.seriesName ? `${item.seriesName} — ` : ''}{item.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={
                    dlnaBusy ||
                    !selectedDlnaId ||
                    !selectedMedia ||
                    !selectedServerUrl ||
                    lanServerUrls.length === 0
                  }
                  onClick={() => {
                    if (!selectedMedia || !selectedDlnaId) return;
                    setDlnaBusy(true);
                    setDlnaError('');
                    void castMediaToDlna(selectedMedia, selectedDlnaId)
                      .catch((err) => {
                        setDlnaError(
                          err instanceof Error
                            ? err.message
                            : 'Impossible de lancer le film sur le téléviseur.'
                        );
                      })
                      .finally(() => setDlnaBusy(false));
                  }}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl playon-btn-primary text-sm cursor-pointer disabled:opacity-50 sm:col-span-2"
                >
                  <Play className="w-4 h-4" />
                  <span>
                    {dlnaBusy
                      ? 'Connexion au téléviseur…'
                      : watchParty?.mediaId === selectedMediaId
                        ? 'Projeter le film du Watch Party'
                        : 'Lancer le film sur le téléviseur'}
                  </span>
                </button>
              </div>
            )}
            {(dlnaError || dlnaMessage) && (
              <p className={`text-xs ${dlnaError ? 'text-[#EF4444]' : 'text-[#FDBA74]'}`}>
                {dlnaError || dlnaMessage}
              </p>
            )}
            {lanServerUrls.length === 0 && (
              <p className="text-xs text-[#EF4444]">
                PlayOn ne détecte pas d’adresse HTTP locale. La diffusion vers un téléviseur exige
                que l’hôte soit accessible sur le même réseau.
              </p>
            )}
            <p className="text-[11px] text-[#7C8798]">
              Le téléviseur et l’hôte PlayOn doivent être sur le même réseau local. Sur LG webOS,
              activez « LG Connect Apps » dans Paramètres &gt; Général &gt; Appareils &gt; Appareils externes
              si la TV n’apparaît pas. Certains modèles Hisense/VIDAA n’exposent pas de récepteur
              DLNA; dans ce cas, ouvrez le Mode TV PlayOn dans le navigateur intégré du téléviseur.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
