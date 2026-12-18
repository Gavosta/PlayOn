import { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  Square,
  Tv,
} from 'lucide-react';
import { CastSeekBar } from './CastSeekBar';
import { formatPlayerTime } from '../utils/format';
import {
  clearDlnaCastSession,
  setDlnaPlayerExpanded,
  updateDlnaCastSession,
  useDlnaCastStore,
} from '../utils/dlnaCastStore';

interface DlnaPlayerOverlayProps {
  authToken?: string | null;
}

export function DlnaPlayerOverlay({ authToken = null }: DlnaPlayerOverlayProps) {
  const { session, expanded } = useDlnaCastStore();
  const [commandBusy, setCommandBusy] = useState(false);

  const authHeaders = useCallback(
    (json = false): Record<string, string> => ({
      ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }),
    [authToken]
  );

  // Single global polling loop for the active DLNA session (never collides with CastView/QuickCastModal)
  useEffect(() => {
    if (!session || session.protocol === 'lg-webos') return;
    let active = true;
    const deviceId = session.deviceId;
    const poll = async () => {
      try {
        const res = await fetch(
          `/api/cast/dlna/status/${encodeURIComponent(deviceId)}`,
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
        updateDlnaCastSession((prev) => {
          if (prev.deviceId !== deviceId) return prev;
          return {
            ...prev,
            status:
              data.status && data.status !== 'transitioning'
                ? data.status
                : prev.status,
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
        // Ignore transient polling error; explicit user actions surface real errors
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [authHeaders, session?.deviceId, session?.protocol]);

  // Escape minimizes the popup instead of stopping playback on the TV
  useEffect(() => {
    if (!session || !expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setDlnaPlayerExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [expanded, session]);

  const sendCommand = useCallback(
    async (action: 'play' | 'pause' | 'stop' | 'seek', positionSec?: number) => {
      if (!session) return;
      setCommandBusy(true);
      updateDlnaCastSession((prev) => ({ ...prev, error: undefined }));
      try {
        const response = await fetch('/api/cast/dlna/command', {
          method: 'POST',
          headers: authHeaders(true),
          credentials: 'include',
          body: JSON.stringify({
            deviceId: session.deviceId,
            action,
            ...(typeof positionSec === 'number'
              ? { positionSec: Math.max(0, positionSec) }
              : {}),
          }),
        });
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) {
          throw new Error(data.error || 'La commande envoyée au téléviseur a échoué.');
        }
        if (action === 'stop') {
          clearDlnaCastSession();
          return;
        }
        updateDlnaCastSession((prev) => ({
          ...prev,
          status:
            action === 'pause'
              ? 'paused'
              : action === 'play'
                ? 'playing'
                : prev.status,
          positionSec:
            typeof positionSec === 'number' ? Math.max(0, positionSec) : prev.positionSec,
          notice: undefined,
        }));
      } catch (err) {
        updateDlnaCastSession((prev) => ({
          ...prev,
          error:
            err instanceof Error && err.message
              ? err.message
              : 'La commande envoyée au téléviseur a échoué.',
        }));
      } finally {
        setCommandBusy(false);
      }
    },
    [authHeaders, session]
  );

  if (!session) return null;

  const isPlaying = session.status === 'playing';
  const statusLabel = isPlaying
    ? 'Lecture'
    : session.status === 'paused'
      ? 'En pause'
      : 'Prêt';
  const progressPct =
    session.durationSec > 0
      ? Math.max(0, Math.min(100, (session.positionSec / session.durationSec) * 100))
      : 0;

  if (!expanded) {
    return (
      <div
        role="region"
        aria-label="Lecteur TV réduit"
        className="fixed bottom-[calc(3.75rem+env(safe-area-inset-bottom))] md:bottom-5 left-3 right-3 md:left-auto md:right-5 md:w-[390px] z-[90] rounded-2xl bg-[#11151E]/95 backdrop-blur-xl border border-[#FB923C]/35 shadow-2xl overflow-hidden"
      >
        {session.protocol !== 'lg-webos' && session.durationSec > 0 && (
          <div className="h-[3px] w-full bg-white/10">
            <div
              className="h-full bg-gradient-to-r from-[#FACC15] via-[#FB923C] to-[#F472B6] transition-[width] duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
        <div className="px-3 py-2.5 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setDlnaPlayerExpanded(true)}
            className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
            aria-label="Ouvrir le lecteur TV"
          >
            <div className="relative aspect-[2/3] w-9 shrink-0 rounded-lg bg-[#090B10] border border-white/10 overflow-hidden flex items-center justify-center text-[#FB923C]">
              <Tv className="w-4 h-4" />
              {session.coverUrl && (
                <img
                  src={session.coverUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#F4F5F7] truncate">
                {session.title}
              </p>
              <p className="text-[11px] text-[#9AA3B2] truncate">
                <span className="text-[#FDBA74]">{session.deviceName}</span>
                {session.protocol !== 'lg-webos' && session.durationSec > 0 && (
                  <span className="font-mono tabular-nums">
                    {' · '}
                    {formatPlayerTime(session.positionSec)} / {formatPlayerTime(session.durationSec)}
                  </span>
                )}
              </p>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={commandBusy}
              onClick={() => void sendCommand(isPlaying ? 'pause' : 'play')}
              aria-label={isPlaying ? 'Mettre en pause sur le téléviseur' : 'Lire sur le téléviseur'}
              className="w-9 h-9 rounded-xl playon-btn-primary flex items-center justify-center cursor-pointer disabled:opacity-60"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              type="button"
              disabled={commandBusy}
              onClick={() => void sendCommand('stop')}
              aria-label="Arrêter la diffusion sur le téléviseur"
              className="w-9 h-9 rounded-xl bg-[#171C28] border border-white/10 text-[#EF4444] hover:bg-white/10 flex items-center justify-center cursor-pointer disabled:opacity-60"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setDlnaPlayerExpanded(true)}
              aria-label="Agrandir le lecteur TV"
              title="Ouvrir le lecteur"
              className="w-8 h-9 rounded-xl text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/5 flex items-center justify-center cursor-pointer"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setDlnaPlayerExpanded(false);
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dlna-player-title"
        className="w-full sm:max-w-md max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#11151E] border border-white/10 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] sm:pb-0"
      >
        {/* Top bar */}
        <div className="px-5 pt-4 pb-3 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FB923C]/15 border border-[#FB923C]/35 flex items-center justify-center shrink-0">
              <Tv className="w-4 h-4 text-[#FB923C]" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#FDBA74] truncate">
                {session.protocol === 'lg-webos' ? 'LG webOS' : 'DLNA'} · {session.deviceName}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-[#9AA3B2]">
                {statusLabel}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDlnaPlayerExpanded(false)}
            aria-label="Réduire le lecteur pour parcourir la bibliothèque"
            title="Réduire"
            className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer shrink-0"
          >
            <ChevronDown className="w-4 h-4" />
            <span>Réduire</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 overflow-y-auto playon-scroll">
          <div className="flex items-center gap-4">
            <div className="relative aspect-[2/3] w-20 sm:w-24 shrink-0 rounded-xl bg-gradient-to-br from-[#1B2232] to-[#090B10] border border-white/10 overflow-hidden flex items-center justify-center text-[#FB923C] shadow-lg">
              <Tv className="w-7 h-7" />
              {session.coverUrl && (
                <img
                  src={session.coverUrl}
                  alt=""
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <h2
                id="dlna-player-title"
                className="text-base sm:text-lg font-semibold text-[#F4F5F7] leading-snug line-clamp-2"
              >
                {session.title}
              </h2>
              {session.subtitle && (
                <p className="text-xs text-[#9AA3B2] line-clamp-2">
                  {session.subtitle}
                </p>
              )}
            </div>
          </div>

          {session.protocol !== 'lg-webos' && session.durationSec > 0 ? (
            <CastSeekBar
              positionSec={session.positionSec ?? 0}
              durationSec={session.durationSec}
              ariaLabel="Barre de lecture DLNA sur le téléviseur"
              onSeek={(nextPos) => {
                void sendCommand('seek', nextPos);
              }}
            />
          ) : session.protocol === 'lg-webos' ? (
            <p className="text-xs text-[#9AA3B2] px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.06]">
              Sur LG webOS, utilisez la télécommande du téléviseur pour avancer ou reculer dans la lecture.
            </p>
          ) : (
            <p className="text-xs text-[#9AA3B2] px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.06]">
              Synchronisation de la barre de lecture avec le téléviseur…
            </p>
          )}

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={commandBusy}
              onClick={() => void sendCommand(isPlaying ? 'pause' : 'play')}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-2xl playon-btn-primary text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-4 h-4" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  <span>Lecture</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={commandBusy}
              onClick={() => void sendCommand('stop')}
              className="inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-2xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#EF4444] hover:bg-white/10 cursor-pointer disabled:opacity-60"
            >
              <Square className="w-4 h-4" />
              <span>Arrêter</span>
            </button>
          </div>

          {session.error && (
            <p
              role="alert"
              className="px-3.5 py-2.5 rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 text-xs text-[#FCA5A5]"
            >
              {session.error}
            </p>
          )}
          {session.notice && !session.error && (
            <p
              role="status"
              className="px-3.5 py-2.5 rounded-xl bg-[#FB923C]/12 border border-[#FB923C]/30 text-xs text-[#FDBA74]"
            >
              {session.notice}
            </p>
          )}

          <button
            type="button"
            onClick={() => setDlnaPlayerExpanded(false)}
            className="w-full py-2.5 rounded-xl text-xs font-medium text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            Réduire et parcourir la bibliothèque
          </button>
        </div>
      </div>
    </div>
  );
}
