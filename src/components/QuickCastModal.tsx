import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Cast,
  Check,
  ExternalLink,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Square,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CastSeekBar } from './CastSeekBar';
import type {
  CastSessionState,
  MediaItem,
  NetworkStatus,
  WatchProgressEntry,
} from '../types/media';
import { formatPlayerTime, isWatchEntryCompleted } from '../utils/format';
import { getPlayOnServerOrigin, resolveAutoLocalServerUrl } from '../utils/clientVersion';

export interface DiscoveredDlnaDevice {
  id: string;
  name: string;
  model: string;
  host: string;
  protocol?: 'dlna' | 'lg-webos';
  supportsPlaybackControl?: boolean;
}

interface QuickCastModalProps {
  open: boolean;
  onClose: () => void;
  authToken?: string | null;
  pairedSession: CastSessionState | null;
  activeCastCode: string;
  catalog: MediaItem[];
  network: NetworkStatus | null;
  activeMedia?: MediaItem | null;
  initialPositionSec?: number;
  progressMap?: Record<string, WatchProgressEntry>;
  onJoinSession: (code: string) => Promise<void>;
  onDisconnectSession?: () => void;
  onSendCommand?: (
    action: 'load' | 'play' | 'pause' | 'seek' | 'volume' | 'mute' | 'stop',
    payload?: { mediaId?: string; positionSec?: number; volume?: number; muted?: boolean }
  ) => Promise<void>;
  onCastToCode?: (code: string, media: MediaItem, positionSec?: number) => Promise<void>;
  onOpenCastView?: () => void;
}

export function QuickCastModal({
  open,
  onClose,
  authToken = null,
  pairedSession,
  activeCastCode,
  catalog,
  network,
  activeMedia = null,
  initialPositionSec = 0,
  progressMap,
  onJoinSession,
  onDisconnectSession,
  onSendCommand,
  onCastToCode,
  onOpenCastView,
}: QuickCastModalProps) {
  const [playonScreens, setPlayonScreens] = useState<CastSessionState[]>([]);
  const [dlnaDevices, setDlnaDevices] = useState<DiscoveredDlnaDevice[]>([]);
  const [loadingScreens, setLoadingScreens] = useState(false);
  const [loadingDlna, setLoadingDlna] = useState(false);
  const [probingIp, setProbingIp] = useState(false);
  const [manualTvIp, setManualTvIp] = useState('');
  const [manualCode, setManualCode] = useState(activeCastCode || '');
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeDlnaCast, setActiveDlnaCast] = useState<{
    deviceId: string;
    deviceName: string;
    protocol: 'dlna' | 'lg-webos';
    mediaId: string;
    title: string;
    status: 'playing' | 'paused' | 'idle' | 'transitioning';
    positionSec: number;
    durationSec: number;
  } | null>(null);

  const resolveStartPositionSec = useCallback(
    (media: MediaItem | null | undefined): number => {
      if (initialPositionSec > 2) return Math.floor(initialPositionSec);
      if (!media || !progressMap) return 0;
      const entry = progressMap[media.id];
      if (!entry || isWatchEntryCompleted(entry, media.durationSec)) return 0;
      return entry.positionSec > 2 ? Math.floor(entry.positionSec) : 0;
    },
    [initialPositionSec, progressMap]
  );

  const authHeaders = useCallback(
    (json = false): Record<string, string> => ({
      ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }),
    [authToken]
  );

  useEffect(() => {
    if (!open || !activeDlnaCast || activeDlnaCast.protocol === 'lg-webos') return;
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch(
          `/api/cast/dlna/status/${encodeURIComponent(activeDlnaCast.deviceId)}`,
          {
            headers: authHeaders(),
            credentials: 'include',
            cache: 'no-store',
          }
        );
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          status?: 'playing' | 'paused' | 'idle' | 'transitioning';
          positionSec?: number;
          durationSec?: number;
        };
        if (!active) return;
        setActiveDlnaCast((prev) => {
          if (!prev || prev.deviceId !== activeDlnaCast.deviceId) return prev;
          return {
            ...prev,
            status: data.status || prev.status,
            positionSec:
              typeof data.positionSec === 'number' && data.positionSec >= 0
                ? data.positionSec
                : prev.positionSec,
            durationSec:
              typeof data.durationSec === 'number' && data.durationSec > 0
                ? data.durationSec
                : prev.durationSec,
          };
        });
      } catch {
        // Ignore transient poll error
      }
    };
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [activeDlnaCast?.deviceId, activeDlnaCast?.protocol, authHeaders, open]);

  useEffect(() => {
    if (activeCastCode && !manualCode) {
      setManualCode(activeCastCode);
    }
  }, [activeCastCode, manualCode]);

  const discoverAll = useCallback(async () => {
    setError('');
    setNotice('');
    setLoadingScreens(true);
    setLoadingDlna(true);

    const fetchPlayOnScreens = fetch('/api/cast/sessions', {
      headers: authHeaders(),
      credentials: 'include',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) return [];
        const data = (await res.json().catch(() => ({}))) as {
          sessions?: CastSessionState[];
        };
        return Array.isArray(data.sessions) ? data.sessions : [];
      })
      .catch(() => [] as CastSessionState[])
      .then((sessions) => {
        setPlayonScreens(sessions);
      })
      .finally(() => setLoadingScreens(false));

    const fetchDlnaDevices = fetch('/api/cast/dlna/devices', {
      headers: authHeaders(),
      credentials: 'include',
      cache: 'no-store',
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          devices?: DiscoveredDlnaDevice[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Recherche DLNA indisponible.');
        }
        return Array.isArray(data.devices) ? data.devices : [];
      })
      .then((devices) => {
        setDlnaDevices(devices);
      })
      .catch((err) => {
        setDlnaDevices([]);
        if (err instanceof Error && err.message) {
          setNotice(err.message);
        }
      })
      .finally(() => setLoadingDlna(false));

    await Promise.all([fetchPlayOnScreens, fetchDlnaDevices]);
  }, [authHeaders]);

  useEffect(() => {
    if (!open) return;
    void discoverAll();
  }, [discoverAll, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, open]);

  if (!open) return null;

  const isScanning = loadingScreens || loadingDlna;
  const activePairedMedia = pairedSession?.mediaId
    ? catalog.find((item) => item.id === pairedSession.mediaId) || null
    : null;

  const handleSelectPlayOnScreen = async (code: string) => {
    setError('');
    setNotice('');
    setBusyKey(`playon:${code}`);
    try {
      await onJoinSession(code);
      setManualCode(code);
      if (activeMedia && onCastToCode) {
        await onCastToCode(code, activeMedia, resolveStartPositionSec(activeMedia));
        setNotice(`Lecture envoyée sur l’écran (${code}).`);
      } else {
        setNotice(`Écran jumelé avec le code ${code}.`);
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Impossible de jumeler cet écran.');
    } finally {
      setBusyKey('');
    }
  };

  const handleCastToDlna = async (device: DiscoveredDlnaDevice) => {
    if (!activeMedia) {
      onClose();
      onOpenCastView?.();
      return;
    }
    if (activeMedia.mediaKind !== 'video') {
      setError('La projection DLNA directe prend uniquement en charge les vidéos.');
      return;
    }
    const autoServerUrl = resolveAutoLocalServerUrl(
      network?.lanUrls,
      getPlayOnServerOrigin(),
      device.host
    );
    const startPositionSec = resolveStartPositionSec(activeMedia);
    setError('');
    setNotice(
      device.protocol === 'lg-webos'
        ? `Connexion à ${device.name}… Acceptez l’invite sur votre TV LG si demandée.`
        : ''
    );
    setBusyKey(`dlna:${device.id}`);
    try {
      const response = await fetch('/api/cast/dlna/play', {
        method: 'POST',
        headers: authHeaders(true),
        credentials: 'include',
        body: JSON.stringify({
          deviceId: device.id,
          mediaId: activeMedia.id,
          ...(autoServerUrl ? { serverUrl: autoServerUrl } : {}),
          positionSec: startPositionSec,
          status: 'playing',
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        seekApplied?: boolean;
        positionSec?: number;
      };
      if (!response.ok) {
        throw new Error(data.error || 'Le téléviseur n’a pas démarré la lecture.');
      }
      setActiveDlnaCast({
        deviceId: device.id,
        deviceName: device.name,
        protocol: device.protocol || 'dlna',
        mediaId: activeMedia.id,
        title: activeMedia.title,
        status: 'playing',
        positionSec: typeof data.positionSec === 'number' ? data.positionSec : startPositionSec,
        durationSec: activeMedia.durationSec || 0,
      });
      if (startPositionSec > 0 && data.seekApplied === false) {
        setNotice(
          `Lecture lancée sur ${device.name}. Utilisez la barre de lecture ci-dessous pour avancer à ${formatPlayerTime(startPositionSec)}.`
        );
      } else {
        setNotice(`Lecture envoyée sur ${device.name}.`);
      }
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : 'Échec de l’envoi vers le téléviseur.'
      );
    } finally {
      setBusyKey('');
    }
  };

  const handleDlnaCommand = async (
    action: 'play' | 'pause' | 'stop' | 'seek',
    positionSec?: number
  ) => {
    if (!activeDlnaCast) return;
    setError('');
    try {
      const response = await fetch('/api/cast/dlna/command', {
        method: 'POST',
        headers: authHeaders(true),
        credentials: 'include',
        body: JSON.stringify({
          deviceId: activeDlnaCast.deviceId,
          action,
          ...(typeof positionSec === 'number' ? { positionSec: Math.max(0, positionSec) } : {}),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(data.error || 'Commande TV refusée.');
      }
      if (action === 'stop') {
        setActiveDlnaCast(null);
      } else {
        setActiveDlnaCast((prev) =>
          prev
            ? {
                ...prev,
                status: action === 'pause' ? 'paused' : action === 'play' ? 'playing' : prev.status,
                positionSec:
                  typeof positionSec === 'number' ? Math.max(0, positionSec) : prev.positionSec,
              }
            : null
        );
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Commande TV refusée.');
    }
  };

  const handleProbeTvIp = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = manualTvIp.trim();
    if (!cleaned) {
      setError('Saisissez l’adresse IP locale du téléviseur (ex. 192.168.1.45).');
      return;
    }
    setError('');
    setNotice('');
    setProbingIp(true);
    try {
      const response = await fetch('/api/cast/dlna/probe', {
        method: 'POST',
        headers: authHeaders(true),
        credentials: 'include',
        body: JSON.stringify({ host: cleaned }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        devices?: DiscoveredDlnaDevice[];
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error || 'Aucun téléviseur trouvé à cette adresse.');
      }
      const found = Array.isArray(data.devices) ? data.devices : [];
      if (found.length === 0) {
        setNotice(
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
      setManualTvIp('');
      setNotice(`${found.map((d) => d.name).join(', ')} détecté sur ${cleaned}.`);
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : 'Impossible de joindre cette adresse IP.'
      );
    } finally {
      setProbingIp(false);
    }
  };

  const handleManualPair = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Saisissez le code à 6 chiffres affiché sur l’écran TV.');
      return;
    }
    setManualCode(cleaned);
    await handleSelectPlayOnScreen(cleaned);
  };

  const handleRemoteAction = async (
    action: 'load' | 'play' | 'pause' | 'seek' | 'volume' | 'mute' | 'stop',
    payload?: { mediaId?: string; positionSec?: number; volume?: number; muted?: boolean }
  ) => {
    if (!onSendCommand) return;
    setError('');
    try {
      await onSendCommand(action, payload);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Commande TV refusée.');
    }
  };

  const chromeCastAvailable =
    typeof window !== 'undefined' &&
    Boolean(
      (
        window as unknown as {
          chrome?: { cast?: { requestSession?: (ok: () => void, err: () => void) => void } };
        }
      ).chrome?.cast?.requestSession
    );

  const handleChromecast = () => {
    const reqSession = (
      window as unknown as {
        chrome?: { cast?: { requestSession?: (ok: () => void, err: () => void) => void } };
      }
    ).chrome?.cast?.requestSession;
    if (!reqSession) return;
    reqSession(
      () => setNotice('Chromecast connecté sur le réseau local.'),
      () => setNotice('Aucun Chromecast sélectionné.')
    );
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-cast-title"
        className="w-full max-w-lg max-h-[88dvh] flex flex-col rounded-2xl bg-[#11151E] border border-white/10 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FB923C]/15 border border-[#FB923C]/35 flex items-center justify-center shrink-0">
              <Cast className="w-4 h-4 text-[#FB923C]" />
            </div>
            <div className="min-w-0">
              <h2 id="quick-cast-title" className="text-base font-semibold text-[#F4F5F7] truncate">
                Diffuser sur un écran
              </h2>
              <p className="text-xs text-[#9AA3B2] truncate">
                {activeMedia
                  ? `Média prêt : ${activeMedia.title}`
                  : 'Sélectionnez une TV ou un écran PlayOn détecté'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void discoverAll()}
              disabled={isScanning}
              aria-label="Actualiser la recherche des écrans"
              title="Actualiser"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-[#171C28] border border-white/10 text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isScanning ? 'animate-spin text-[#FB923C]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-[#171C28] border border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto playon-scroll">
          {error && (
            <p
              role="alert"
              className="px-3.5 py-2.5 rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 text-xs text-[#FCA5A5]"
            >
              {error}
            </p>
          )}
          {notice && !error && (
            <p
              role="status"
              className="px-3.5 py-2.5 rounded-xl bg-[#FB923C]/12 border border-[#FB923C]/30 text-xs text-[#FDBA74]"
            >
              {notice}
            </p>
          )}

          {/* Active paired controller bar */}
          {pairedSession && (
            <div className="p-3.5 rounded-xl bg-[#090B10] border border-[#22C55E]/35 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#22C55E]">
                    Jumelé · Code <span className="font-mono tabular-nums">{pairedSession.code}</span>
                  </p>
                  <p className="text-xs text-[#9AA3B2] truncate">
                    {activePairedMedia
                      ? activePairedMedia.title
                      : pairedSession.receiversCount > 0
                        ? `${pairedSession.deviceName || 'Écran TV'} prêt`
                        : 'En attente de l’écran récepteur'}
                  </p>
                </div>
                {onDisconnectSession && (
                  <button
                    type="button"
                    onClick={onDisconnectSession}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Déconnecter
                  </button>
                )}
              </div>

              {activePairedMedia && activePairedMedia.durationSec > 0 && onSendCommand && (
                <CastSeekBar
                  positionSec={pairedSession.positionSec ?? 0}
                  durationSec={activePairedMedia.durationSec}
                  ariaLabel="Barre de lecture sur l’écran TV"
                  onSeek={(nextPos) => void handleRemoteAction('seek', { positionSec: nextPos })}
                />
              )}
              {(!activePairedMedia || activePairedMedia.durationSec <= 0) &&
                pairedSession.positionSec > 0 && (
                  <p className="text-[11px] font-mono tabular-nums text-[#9AA3B2]">
                    Position TV : {formatPlayerTime(pairedSession.positionSec)}
                  </p>
                )}

              <div className="flex flex-wrap items-center gap-1.5">
                {activeMedia && onCastToCode && pairedSession.mediaId !== activeMedia.id && (
                  <button
                    type="button"
                    onClick={() => void handleSelectPlayOnScreen(pairedSession.code)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer min-h-[38px]"
                  >
                    <Cast className="w-3.5 h-3.5" />
                    <span>Envoyer ce média</span>
                  </button>
                )}
                {onSendCommand && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        void handleRemoteAction(
                          pairedSession.status === 'playing' ? 'pause' : 'play'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer min-h-[38px]"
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
                        void handleRemoteAction('mute', { muted: !pairedSession.muted })
                      }
                      aria-label={pairedSession.muted ? 'Rétablir le son' : 'Couper le son'}
                      className="inline-flex items-center justify-center px-2.5 py-2 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] hover:bg-white/10 cursor-pointer min-h-[38px]"
                    >
                      {pairedSession.muted ? (
                        <VolumeX className="w-3.5 h-3.5" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemoteAction('stop')}
                      aria-label="Arrêter sur TV"
                      className="inline-flex items-center justify-center px-2.5 py-2 rounded-lg bg-[#171C28] text-xs text-[#EF4444] hover:bg-white/10 cursor-pointer min-h-[38px]"
                    >
                      <Square className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Active DLNA cast controller bar */}
          {activeDlnaCast && (
            <div className="p-3.5 rounded-xl bg-[#090B10] border border-[#FB923C]/40 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#FDBA74] truncate">
                    Diffusion {activeDlnaCast.protocol === 'lg-webos' ? 'LG webOS' : 'DLNA'} · {activeDlnaCast.deviceName}
                  </p>
                  <p className="text-xs text-[#9AA3B2] truncate">{activeDlnaCast.title}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDlnaCommand('stop')}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#EF4444] hover:bg-white/10 cursor-pointer"
                >
                  Arrêter
                </button>
              </div>
              {activeDlnaCast.protocol !== 'lg-webos' && activeDlnaCast.durationSec > 0 && (
                <CastSeekBar
                  positionSec={activeDlnaCast.positionSec ?? 0}
                  durationSec={activeDlnaCast.durationSec}
                  ariaLabel="Barre de lecture DLNA sur le téléviseur"
                  onSeek={(nextPos) => void handleDlnaCommand('seek', nextPos)}
                />
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    void handleDlnaCommand(
                      activeDlnaCast.status === 'playing' ? 'pause' : 'play'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer min-h-[38px]"
                >
                  {activeDlnaCast.status === 'playing' ? (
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
              </div>
            </div>
          )}

          {/* Section 1: PlayOn TV Receivers */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                Écrans PlayOn détectés (Fire TV / Mode TV)
              </p>
              {loadingScreens && (
                <span className="text-[11px] text-[#9AA3B2]">Recherche…</span>
              )}
            </div>

            {playonScreens.length > 0 ? (
              <div className="space-y-2">
                {playonScreens.map((screen) => {
                  const isCurrent = pairedSession?.code === screen.code;
                  const isBusy = busyKey === `playon:${screen.code}`;
                  return (
                    <div
                      key={screen.code}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border transition-colors ${
                        isCurrent
                          ? 'bg-[#22C55E]/10 border-[#22C55E]/40'
                          : 'bg-[#090B10] border-white/[0.08]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Tv className="w-4 h-4 text-[#FB923C] shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#F4F5F7] truncate">
                            {screen.deviceName || 'Écran TV PlayOn'}
                          </p>
                          <p className="text-xs font-mono tabular-nums text-[#9AA3B2]">
                            Code {screen.code}
                            {screen.status === 'playing' ? ' · En lecture' : ''}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleSelectPlayOnScreen(screen.code)}
                        className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                          isCurrent && !activeMedia
                            ? 'bg-[#22C55E]/20 text-[#86EFAC] border border-[#22C55E]/40'
                            : 'playon-btn-primary'
                        }`}
                      >
                        {isBusy ? (
                          'Connexion…'
                        ) : activeMedia ? (
                          'Diffuser ici'
                        ) : isCurrent ? (
                          <span className="inline-flex items-center gap-1">
                            <Check className="w-3.5 h-3.5" />
                            Jumelé
                          </span>
                        ) : (
                          'Jumeler'
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              !loadingScreens && (
                <p className="px-3.5 py-3 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs text-[#9AA3B2]">
                  Aucun écran en Mode TV ouvert sur PlayOn pour l’instant. Ouvrez PlayOn sur votre TV ou Fire TV Stick pour qu’il apparaisse ici automatiquement.
                </p>
              )
            )}
          </div>

          {/* Section 2: DLNA / LG webOS Network TVs */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                Téléviseurs réseau (DLNA · LG webOS · Wi-Fi)
              </p>
              {loadingDlna && (
                <span className="text-[11px] text-[#9AA3B2]">Scan réseau…</span>
              )}
            </div>

            {dlnaDevices.length > 0 ? (
              <div className="space-y-2">
                {dlnaDevices.map((device) => {
                  const isBusy = busyKey === `dlna:${device.id}`;
                  return (
                    <div
                      key={device.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/[0.08]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Monitor className="w-4 h-4 text-[#FB923C] shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#F4F5F7] truncate">
                            {device.name}
                          </p>
                          <p className="text-xs text-[#9AA3B2] truncate">
                            {device.protocol === 'lg-webos' ? 'LG webOS · ' : 'DLNA · '}
                            {device.model ? `${device.model} · ` : ''}
                            {device.host}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleCastToDlna(device)}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {isBusy
                          ? 'Envoi…'
                          : activeMedia
                            ? 'Envoyer sur TV'
                            : 'Choisir un film'}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              !loadingDlna && (
                <p className="px-3.5 py-3 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs text-[#9AA3B2]">
                  Aucun téléviseur détecté automatiquement. Vérifiez qu’il est allumé sur le même Wi-Fi et que « LG Connect Apps » ou le partage multimédia DLNA est activé.
                </p>
              )
            )}

            <form onSubmit={handleProbeTvIp} className="flex items-center gap-2">
              <input
                type="text"
                inputMode="decimal"
                value={manualTvIp}
                onChange={(e) => setManualTvIp(e.target.value)}
                placeholder="TV introuvable ? Saisir son IP (ex. 192.168.1.45)"
                aria-label="Adresse IP locale du téléviseur"
                className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-[#090B10] border border-white/10 font-mono text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
              <button
                type="submit"
                disabled={probingIp || Boolean(busyKey)}
                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#171C28] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {probingIp ? 'Test…' : 'Ajouter IP'}
              </button>
            </form>

            {chromeCastAvailable && (
              <button
                type="button"
                onClick={handleChromecast}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer"
              >
                <Cast className="w-4 h-4 text-[#FB923C]" />
                <span>Rechercher un appareil Chromecast</span>
              </button>
            )}
          </div>

          {/* Section 3: Manual 6-digit pairing fallback */}
          <form onSubmit={handleManualPair} className="pt-2 border-t border-white/[0.08] space-y-2">
            <label
              htmlFor="quick-cast-code"
              className="block text-xs font-medium text-[#9AA3B2]"
            >
              Ou jumeler avec un code à 6 chiffres
            </label>
            <div className="flex items-center gap-2">
              <input
                id="quick-cast-code"
                type="text"
                inputMode="numeric"
                maxLength={12}
                value={manualCode}
                onChange={(e) => {
                  setManualCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                  if (error) setError('');
                }}
                placeholder="Ex. 482910"
                className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/15 font-mono tabular-nums text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
              <button
                type="submit"
                disabled={Boolean(busyKey)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#171C28] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
              >
                {busyKey.startsWith('playon:') ? 'Connexion…' : 'Jumeler'}
              </button>
            </div>
          </form>

          {onOpenCastView && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCastView();
              }}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 cursor-pointer"
            >
              <span>Ouvrir la page Diffusion TV &amp; Watch Party</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
