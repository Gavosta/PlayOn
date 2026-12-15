import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Megaphone, X } from 'lucide-react';
import type { AdminAnnouncement } from '../types/media';

interface AnnouncementBannerProps {
  authToken: string | null;
}

export function AnnouncementBanner({ authToken }: AnnouncementBannerProps) {
  const [announcements, setAnnouncements] = useState<AdminAnnouncement[]>([]);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const authTokenRef = useRef(authToken);
  authTokenRef.current = authToken;

  useEffect(() => {
    let active = true;
    let sseConnected = false;
    const setGlobalSseState = (connected: boolean) => {
      sseConnected = connected;
      if (typeof window !== 'undefined') {
        (window as Window & { __playonSseConnected?: boolean }).__playonSseConnected = connected;
      }
    };

    const applyPayload = (data: {
      announcements?: AdminAnnouncement[];
      pendingRestart?: unknown;
    }) => {
      if (!active) return;
      if (Array.isArray(data.announcements)) {
        setAnnouncements(data.announcements);
        setNowMs(Date.now());
      }
      if (typeof window !== 'undefined' && ('pendingRestart' in data || Array.isArray(data.announcements))) {
        window.dispatchEvent(
          new CustomEvent('playon-announcements-payload', {
            detail: data,
          })
        );
      }
    };

    const load = async () => {
      try {
        const tok = authTokenRef.current;
        const headers = tok ? { Authorization: `Bearer ${tok}` } : undefined;
        const response = await fetch('/api/announcements', {
          headers,
          cache: 'no-store',
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as {
          announcements?: AdminAnnouncement[];
          pendingRestart?: unknown;
        };
        applyPayload(data);
      } catch {
        // Ignore transient network errors during background polling
      }
    };

    let eventSource: EventSource | null = null;
    if (typeof window !== 'undefined' && typeof window.EventSource !== 'undefined') {
      try {
        eventSource = new window.EventSource('/api/announcements/stream', {
          withCredentials: true,
        });
        eventSource.onopen = () => {
          setGlobalSseState(true);
        };
        eventSource.addEventListener('announcements', (event) => {
          setGlobalSseState(true);
          try {
            const parsed = JSON.parse((event as MessageEvent<string>).data) as {
              announcements?: AdminAnnouncement[];
              pendingRestart?: unknown;
            };
            applyPayload(parsed);
          } catch {
            // Ignore malformed SSE payload
          }
        });
        eventSource.addEventListener('catalog-version', (event) => {
          setGlobalSseState(true);
          try {
            const parsed = JSON.parse((event as MessageEvent<string>).data) as {
              version?: number;
            };
            if (typeof parsed.version === 'number') {
              (window as Window & { __playonSseCatalogVersion?: number }).__playonSseCatalogVersion =
                parsed.version;
              window.dispatchEvent(
                new CustomEvent('playon-catalog-version', {
                  detail: { version: parsed.version },
                })
              );
            }
          } catch {
            // Ignore malformed SSE payload
          }
        });
        eventSource.addEventListener('user-sync', (event) => {
          setGlobalSseState(true);
          try {
            const parsed = JSON.parse((event as MessageEvent<string>).data) as {
              kind?: 'progress' | 'watchlist' | 'favorites';
              profileId?: string;
              mediaId?: string | null;
              cleared?: boolean;
              sourceTabId?: string;
              ts?: number;
            };
            if (parsed.kind) {
              window.dispatchEvent(
                new CustomEvent('playon-user-sync', {
                  detail: parsed,
                })
              );
            }
          } catch {
            // Ignore malformed SSE payload
          }
        });
        eventSource.onerror = () => {
          setGlobalSseState(false);
        };
      } catch {
        setGlobalSseState(false);
        void load();
      }
    } else {
      void load();
    }

    const intervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (!sseConnected) {
        void load();
      }
    }, 15_000);

    return () => {
      active = false;
      setGlobalSseState(false);
      window.clearInterval(intervalId);
      eventSource?.close();
    };
  }, []);

  useEffect(() => {
    const hasTimed = announcements.some(
      (item) => item.expiresAt !== null || item.kind === 'system-restart'
    );
    if (!hasTimed) return;
    const tickMs = announcements.some((item) => item.kind === 'system-restart') ? 250 : 1_000;
    const tickId = window.setInterval(() => setNowMs(Date.now()), tickMs);
    return () => window.clearInterval(tickId);
  }, [announcements]);

  const visibleAnnouncements = announcements.filter(
    (announcement) =>
      !dismissedIds.has(announcement.id) &&
      (announcement.expiresAt === null || announcement.expiresAt > nowMs)
  );
  if (visibleAnnouncements.length === 0) return null;

  return (
    <aside
      aria-label="Annonces PlayOn"
      className="fixed left-[max(0.75rem,env(safe-area-inset-left))] top-[max(0.75rem,env(safe-area-inset-top))] z-[100000] flex w-[min(27rem,calc(100vw-1.5rem))] flex-col gap-2"
    >
      {visibleAnnouncements.slice(0, 3).map((announcement) => {
        const isSystemRestart =
          announcement.kind === 'system-restart' ||
          announcement.id.startsWith('system-restart-');
        const targetEndMs = announcement.restartAt ?? announcement.expiresAt ?? nowMs;
        const totalLeadSec = Math.max(1, announcement.countdownSeconds ?? 20);
        const remainingMs = Math.max(0, targetEndMs - nowMs);
        const remainingSec = Math.max(0, Math.ceil(remainingMs / 1000));
        const progressPct = isSystemRestart
          ? Math.max(0, Math.min(100, (remainingMs / (totalLeadSec * 1000)) * 100))
          : 0;

        if (isSystemRestart) {
          return (
            <div
              key={announcement.id}
              role="alert"
              aria-live="assertive"
              className="overflow-hidden rounded-xl border border-[#EF4444]/65 bg-[#120D10]/95 text-white shadow-[0_14px_44px_rgba(0,0,0,0.75)] backdrop-blur-md"
            >
              <div className="flex items-start gap-3 px-4 py-3.5">
                <div className="mt-0.5 shrink-0 rounded-lg bg-[#EF4444] p-1.5 text-white animate-pulse">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#FCA5A5]">
                      Redémarrage serveur
                    </span>
                    <span className="rounded-md bg-[#EF4444]/25 border border-[#EF4444]/50 px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-[#FECACA]">
                      {remainingSec} s
                    </span>
                  </div>
                  <p className="break-words text-sm font-semibold leading-snug text-white">
                    {remainingSec > 0
                      ? `Redémarrage du serveur dans ${remainingSec} seconde${remainingSec > 1 ? 's' : ''}. Veuillez patienter.`
                      : 'Redémarrage du serveur en cours...'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDismissedIds((current) => new Set([...current, announcement.id]))
                  }
                  aria-label="Masquer cette annonce"
                  className="-mr-1 -mt-1 shrink-0 rounded-lg p-1.5 text-white/75 transition hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="h-1 w-full bg-white/10">
                <div
                  className="h-full bg-gradient-to-r from-[#FB923C] to-[#EF4444] transition-[width] duration-200 ease-linear"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          );
        }

        return (
          <div
            key={announcement.id}
            className="flex items-start gap-3 rounded-xl border border-[#FB923C]/55 bg-[#101010]/95 px-4 py-3.5 text-white shadow-[0_12px_42px_rgba(0,0,0,0.65)] backdrop-blur-md"
          >
            <div className="mt-0.5 shrink-0 rounded-lg bg-[#FB923C] p-1.5 text-[#090B10]">
              <Megaphone className="h-4 w-4" />
            </div>
            <p className="min-w-0 flex-1 break-words text-sm font-semibold leading-relaxed tracking-[0.01em]">
              {announcement.message}
            </p>
            <button
              type="button"
              onClick={() =>
                setDismissedIds((current) => new Set([...current, announcement.id]))
              }
              aria-label="Masquer cette annonce"
              className="-mr-1 -mt-1 shrink-0 rounded-lg p-1.5 text-white/75 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </aside>
  );
}
