import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowDown,
  ArrowDownCircle,
  ArrowUp,
  ArrowUpCircle,
  ArrowUpDown,
  Check,
  Clock,
  FolderOpen,
  GripHorizontal,
  HardDrive,
  MemoryStick,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { AdminDashboardStats } from '../types/media';
import { formatBytes } from '../utils/format';

interface AdminDashboardPanelProps {
  authToken: string | null;
  isHostAdminOnly?: boolean;
  isRemoteClientOnly?: boolean;
}

type DashboardWidgetId =
  | 'download'
  | 'upload'
  | 'uptime'
  | 'ram'
  | 'storage-disks';

const DEFAULT_WIDGET_ORDER: DashboardWidgetId[] = [
  'download',
  'upload',
  'uptime',
  'ram',
  'storage-disks',
];

const WIDGET_ORDER_STORAGE_KEY = 'playon_admin_dashboard_order_v1';

const WIDGET_COL_SPAN: Record<DashboardWidgetId, string> = {
  download: 'col-span-1 xl:col-span-4',
  upload: 'col-span-1 xl:col-span-4',
  uptime: 'col-span-1 sm:col-span-2 xl:col-span-4',
  ram: 'col-span-1 sm:col-span-2 xl:col-span-12',
  'storage-disks': 'col-span-1 sm:col-span-2 xl:col-span-12',
};

const WIDGET_MIN_HEIGHT: Record<DashboardWidgetId, string> = {
  download: 'min-h-[176px]',
  upload: 'min-h-[176px]',
  uptime: 'min-h-[176px]',
  ram: 'min-h-[224px]',
  'storage-disks': 'min-h-[196px]',
};

const WIDGET_LABELS: Record<DashboardWidgetId, string> = {
  download: 'Débit Download',
  upload: 'Débit Upload',
  uptime: 'Dernier redémarrage',
  ram: 'Utilisation RAM',
  'storage-disks': 'Disques durs du Host',
};

function loadSavedWidgetOrder(): DashboardWidgetId[] {
  try {
    if (typeof window === 'undefined') return DEFAULT_WIDGET_ORDER;
    const raw = window.localStorage.getItem(WIDGET_ORDER_STORAGE_KEY);
    if (!raw) return DEFAULT_WIDGET_ORDER;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_WIDGET_ORDER;
    const validIds = new Set<DashboardWidgetId>(DEFAULT_WIDGET_ORDER);
    const seen = new Set<DashboardWidgetId>();
    const cleaned: DashboardWidgetId[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && validIds.has(item as DashboardWidgetId)) {
        const id = item as DashboardWidgetId;
        if (!seen.has(id)) {
          seen.add(id);
          cleaned.push(id);
        }
      }
    }
    for (const fallbackId of DEFAULT_WIDGET_ORDER) {
      if (!seen.has(fallbackId)) cleaned.push(fallbackId);
    }
    return cleaned;
  } catch {
    return DEFAULT_WIDGET_ORDER;
  }
}

function formatThroughputRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 Ko/s';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} o/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} Ko/s`;
  if (bytesPerSec < 1024 * 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} Mo/s`;
  return `${(bytesPerSec / (1024 * 1024 * 1024)).toFixed(2)} Go/s`;
}

function formatMbps(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0.00 Mbps';
  const mbps = (bytesPerSec * 8) / 1_000_000;
  return `${mbps >= 10 ? mbps.toFixed(1) : mbps.toFixed(2)} Mbps`;
}

function formatUptimeHours(uptimeSeconds: number): string {
  const safeSec = Math.max(0, Math.floor(uptimeSeconds));
  const totalHours = safeSec / 3600;
  const wholeHours = Math.floor(totalHours);
  const mins = Math.floor((safeSec % 3600) / 60);
  if (wholeHours >= 1) {
    return `${wholeHours} h ${String(mins).padStart(2, '0')} min`;
  }
  return `${totalHours.toFixed(2)} h (${mins} min)`;
}

function formatRestartClockHour(startedAt: number): string {
  if (!startedAt) return '—';
  const d = new Date(startedAt);
  const hours = String(d.getHours()).padStart(2, '0');
  const mins = String(d.getMinutes()).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${hours}h${mins} · ${day}/${month}/${d.getFullYear()}`;
}

function formatRamGigabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Go';
  const gb = bytes / 1024 ** 3;
  if (Math.abs(gb - Math.round(gb)) < 0.08) {
    return `${Math.round(gb)} Go`;
  }
  return `${gb.toFixed(1)} Go`;
}

export function AdminDashboardPanel({
  authToken,
  isHostAdminOnly = false,
  isRemoteClientOnly = false,
}: AdminDashboardPanelProps) {
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [widgetOrder, setWidgetOrder] = useState<DashboardWidgetId[]>(loadSavedWidgetOrder);
  const [isReorderMode, setIsReorderMode] = useState(false);
  const [draggingWidgetId, setDraggingWidgetId] = useState<DashboardWidgetId | null>(null);

  const longPressTimerRef = useRef<number | null>(null);
  const pressOriginRef = useRef<{ x: number; y: number; widgetId: DashboardWidgetId } | null>(null);
  const draggingRef = useRef<DashboardWidgetId | null>(null);

  const persistOrder = useCallback((nextOrder: DashboardWidgetId[]) => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(WIDGET_ORDER_STORAGE_KEY, JSON.stringify(nextOrder));
      }
    } catch {
      // Ignore storage error
    }
  }, []);

  const updateWidgetOrder = useCallback(
    (updater: (prev: DashboardWidgetId[]) => DashboardWidgetId[]) => {
      setWidgetOrder((prev) => {
        const next = updater(prev);
        persistOrder(next);
        return next;
      });
    },
    [persistOrder]
  );

  const moveWidgetByOffset = useCallback(
    (widgetId: DashboardWidgetId, delta: -1 | 1) => {
      updateWidgetOrder((prev) => {
        const idx = prev.indexOf(widgetId);
        if (idx === -1) return prev;
        const targetIdx = idx + delta;
        if (targetIdx < 0 || targetIdx >= prev.length) return prev;
        const copy = [...prev];
        const [item] = copy.splice(idx, 1);
        copy.splice(targetIdx, 0, item);
        return copy;
      });
    },
    [updateWidgetOrder]
  );

  const moveWidgetToTarget = useCallback(
    (sourceId: DashboardWidgetId, targetId: DashboardWidgetId) => {
      if (sourceId === targetId) return;
      updateWidgetOrder((prev) => {
        const fromIdx = prev.indexOf(sourceId);
        const toIdx = prev.indexOf(targetId);
        if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return prev;
        const copy = [...prev];
        const [item] = copy.splice(fromIdx, 1);
        copy.splice(toIdx, 0, item);
        return copy;
      });
    },
    [updateWidgetOrder]
  );

  const resetWidgetOrder = useCallback(() => {
    setWidgetOrder(DEFAULT_WIDGET_ORDER);
    persistOrder(DEFAULT_WIDGET_ORDER);
  }, [persistOrder]);

  const isCustomOrder = useMemo(
    () => widgetOrder.some((id, idx) => id !== DEFAULT_WIDGET_ORDER[idx]),
    [widgetOrder]
  );

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pressOriginRef.current = null;
  }, []);

  const activateDragForWidget = useCallback((widgetId: DashboardWidgetId) => {
    cancelLongPress();
    draggingRef.current = widgetId;
    setDraggingWidgetId(widgetId);
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(25);
      } catch {
        // Ignore vibration error
      }
    }
  }, [cancelLongPress]);

  useEffect(() => {
    const handleWindowPointerMove = (ev: PointerEvent) => {
      const activeDragId = draggingRef.current;
      if (!activeDragId) {
        const origin = pressOriginRef.current;
        if (origin) {
          const dx = Math.abs(ev.clientX - origin.x);
          const dy = Math.abs(ev.clientY - origin.y);
          if (dx > 8 || dy > 8) {
            cancelLongPress();
          }
        }
        return;
      }

      if (ev.cancelable) ev.preventDefault();

      // Gentle auto-scroll near viewport edges while dragging
      if (ev.clientY < 72) {
        window.scrollBy({ top: -10, behavior: 'auto' });
      } else if (ev.clientY > window.innerHeight - 72) {
        window.scrollBy({ top: 10, behavior: 'auto' });
      }

      const elements = document.elementsFromPoint(ev.clientX, ev.clientY);
      for (const el of elements) {
        const hostEl = (el as HTMLElement).closest?.('[data-dashboard-widget-id]') as HTMLElement | null;
        if (hostEl) {
          const targetId = hostEl.dataset.dashboardWidgetId as DashboardWidgetId | undefined;
          if (targetId && targetId !== activeDragId) {
            moveWidgetToTarget(activeDragId, targetId);
          }
          break;
        }
      }
    };

    const handleWindowPointerEnd = () => {
      cancelLongPress();
      if (draggingRef.current) {
        draggingRef.current = null;
        setDraggingWidgetId(null);
      }
    };

    window.addEventListener('pointermove', handleWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', handleWindowPointerEnd);
    window.addEventListener('pointercancel', handleWindowPointerEnd);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerEnd);
      window.removeEventListener('pointercancel', handleWindowPointerEnd);
      cancelLongPress();
    };
  }, [cancelLongPress, moveWidgetToTarget]);

  const handleWidgetPointerDown = useCallback(
    (widgetId: DashboardWidgetId, e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, select, textarea')) return;

      cancelLongPress();
      pressOriginRef.current = { x: e.clientX, y: e.clientY, widgetId };
      longPressTimerRef.current = window.setTimeout(() => {
        activateDragForWidget(widgetId);
      }, 340);
    },
    [activateDragForWidget, cancelLongPress]
  );

  const handleHandlePointerDown = useCallback(
    (widgetId: DashboardWidgetId, e: ReactPointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      e.preventDefault();
      activateDragForWidget(widgetId);
    },
    [activateDragForWidget]
  );

  const fetchStats = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/dashboard', { headers });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        setError(errJson.error || 'Impossible de charger les métriques du serveur.');
        return;
      }
      const data = (await res.json()) as AdminDashboardStats;
      setStats(data);
      setError('');
    } catch {
      setError('Erreur réseau lors de la récupération du tableau de bord.');
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void fetchStats();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void fetchStats();
    }, 5_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchStats();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchStats]);

  const environmentLabel = isHostAdminOnly
    ? 'Windows Host'
    : isRemoteClientOnly
      ? 'Windows à distance'
      : 'Application';

  const isInitialLoading = loading && !stats;

  if (error && !stats) {
    return (
      <div className="rounded-2xl bg-[#11151E] border border-[#EF4444]/35 p-6 text-sm text-[#FCA5A5] flex items-center justify-between gap-4">
        <span>{error}</span>
        <button
          type="button"
          onClick={() => void fetchStats()}
          className="px-3.5 py-2 rounded-xl bg-[#171C28] text-xs text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer"
        >
          Réessayer
        </button>
      </div>
    );
  }

  const ram = stats?.ram;
  const ramUsedPct = ram?.usedPercent ?? 0;
  const ramCapacityBytes = ram?.installedBytes ?? ram?.totalBytes ?? 0;
  const ramBarColor =
    ramUsedPct >= 90 ? 'bg-[#EF4444]' : ramUsedPct >= 75 ? 'bg-[#F59E0B]' : 'bg-[#22C55E]';
  const ramAccentColor =
    ramUsedPct >= 90 ? 'text-[#FCA5A5]' : ramUsedPct >= 75 ? 'text-[#FDE047]' : 'text-[#22C55E]';

  const renderWidgetBody = (widgetId: DashboardWidgetId) => {
    if (isInitialLoading) {
      if (widgetId === 'download' || widgetId === 'upload' || widgetId === 'uptime') {
        return (
          <div className="space-y-3 animate-pulse" aria-hidden="true">
            <div className="flex items-center justify-between gap-2">
              <div className="h-4 w-28 rounded-md bg-white/[0.07]" />
              <div className="w-8 h-8 rounded-xl bg-white/[0.07]" />
            </div>
            <div className="space-y-1.5">
              <div className="h-8 w-32 rounded-md bg-white/[0.09]" />
              <div className="h-4 w-24 rounded-md bg-white/[0.06]" />
            </div>
            <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between">
              <div className="h-4 w-24 rounded-md bg-white/[0.06]" />
              <div className="h-4 w-20 rounded-md bg-white/[0.06]" />
            </div>
          </div>
        );
      }

      if (widgetId === 'ram') {
        return (
          <div className="space-y-4 animate-pulse" aria-hidden="true">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-white/[0.07]" />
                <div className="space-y-1.5">
                  <div className="h-4 w-40 rounded-md bg-white/[0.09]" />
                  <div className="h-3.5 w-56 rounded-md bg-white/[0.06]" />
                </div>
              </div>
              <div className="flex flex-col items-end space-y-1.5">
                <div className="h-7 w-20 rounded-md bg-white/[0.09]" />
                <div className="h-4 w-28 rounded-md bg-white/[0.06]" />
              </div>
            </div>
            <div className="w-full h-2.5 rounded-md bg-[#090B10] border border-white/[0.06]" />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 border-t border-white/[0.06]">
              {[1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="rounded-xl bg-[#090B10] border border-white/[0.06] px-3.5 py-2.5 space-y-1.5"
                >
                  <div className="h-3.5 w-20 rounded bg-white/[0.06]" />
                  <div className="h-5 w-24 rounded bg-white/[0.08]" />
                  <div className="h-3.5 w-32 rounded bg-white/[0.05]" />
                </div>
              ))}
            </div>
          </div>
        );
      }

      return (
        <div className="space-y-4 animate-pulse" aria-hidden="true">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-white/[0.07]" />
              <div className="space-y-1.5">
                <div className="h-4 w-56 rounded-md bg-white/[0.09]" />
                <div className="h-3.5 w-72 max-w-[60vw] rounded-md bg-white/[0.06]" />
              </div>
            </div>
            <div className="h-4 w-44 rounded-md bg-white/[0.06]" />
          </div>
          <div className="rounded-xl bg-[#090B10] border border-white/[0.06] h-[88px]" />
        </div>
      );
    }

    switch (widgetId) {
      case 'download':
        return (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#9AA3B2]">Débit Download</span>
              <span className="p-2 rounded-xl bg-[#22C55E]/15 text-[#22C55E]">
                <ArrowDownCircle className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#F4F5F7]">
                {formatThroughputRate(stats?.downloadBytesPerSec || 0)}
              </p>
              <p className="text-xs font-mono tabular-nums text-[#22C55E] mt-0.5">
                {formatMbps(stats?.downloadBytesPerSec || 0)}
              </p>
            </div>
            <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#9AA3B2] font-mono tabular-nums">
              <span>Pic : {formatThroughputRate(stats?.peakDownloadBytesPerSec || 0)}</span>
              <span>Total : {formatBytes(stats?.totalDownloadBytes || 0)}</span>
            </div>
          </div>
        );

      case 'upload':
        return (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#9AA3B2]">Débit Upload</span>
              <span className="p-2 rounded-xl bg-[#38BDF8]/15 text-[#38BDF8]">
                <ArrowUpCircle className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#F4F5F7]">
                {formatThroughputRate(stats?.uploadBytesPerSec || 0)}
              </p>
              <p className="text-xs font-mono tabular-nums text-[#38BDF8] mt-0.5">
                {formatMbps(stats?.uploadBytesPerSec || 0)}
              </p>
            </div>
            <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#9AA3B2] font-mono tabular-nums">
              <span>Pic : {formatThroughputRate(stats?.peakUploadBytesPerSec || 0)}</span>
              <span>Total : {formatBytes(stats?.totalUploadBytes || 0)}</span>
            </div>
          </div>
        );

      case 'uptime':
        return (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#9AA3B2]">Dernier redémarrage (heure)</span>
              <span className="p-2 rounded-xl bg-[#FDE047]/15 text-[#FDE047]">
                <Clock className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#F4F5F7]">
                {formatUptimeHours(stats?.uptimeSeconds || 0)}
              </p>
              <p className="text-xs font-mono tabular-nums text-[#FDE047] mt-0.5">
                Redémarré à {formatRestartClockHour(stats?.startedAt || 0)}
              </p>
            </div>
            <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#9AA3B2] font-mono tabular-nums">
              <span>Actif : {stats?.uptimeHours?.toFixed(2) ?? '0.00'} h</span>
              <button
                type="button"
                onClick={() => void fetchStats()}
                className="inline-flex items-center gap-1 text-[#FB923C] hover:text-[#FDBA74] cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Actualiser</span>
              </button>
            </div>
          </div>
        );

      case 'ram':
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="p-2 rounded-xl bg-[#A855F7]/15 text-[#C084FC]">
                  <MemoryStick className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-[#F4F5F7]">Utilisation de la RAM</h2>
                  <p className="text-[11px] text-[#9AA3B2] font-mono tabular-nums">
                    PlayOn processus : {formatBytes(ram?.processRssBytes || 0)} · Libre :{' '}
                    {formatBytes(ram?.freeBytes || 0)}
                  </p>
                </div>
              </div>

              <div className="text-right">
                <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#F4F5F7]">
                  {ramUsedPct.toFixed(1)} %
                </p>
                <p className={`text-xs font-mono tabular-nums ${ramAccentColor}`}>
                  {formatBytes(ram?.usedBytes || 0)} / {formatBytes(ram?.totalBytes || 0)}
                </p>
              </div>
            </div>

            <div className="w-full h-2.5 rounded-md bg-[#090B10] border border-white/[0.06] overflow-hidden">
              <div
                className={`h-full ${ramBarColor} transition-all duration-300`}
                style={{ width: `${Math.min(100, Math.max(2, ramUsedPct))}%` }}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 border-t border-white/[0.06]">
              <div className="rounded-xl bg-[#090B10] border border-white/[0.06] px-3.5 py-2.5">
                <p className="text-[11px] text-[#9AA3B2]">Grosseur RAM</p>
                <p className="text-sm font-semibold font-mono tabular-nums text-[#F4F5F7] mt-0.5">
                  {formatRamGigabytes(ramCapacityBytes)}
                </p>
                <p className="text-[11px] text-[#9AA3B2] font-mono tabular-nums mt-0.5">
                  {ram?.moduleSizeSummary
                    ? `${ram.moduleSizeSummary}${ram.moduleCount ? ` (${ram.moduleCount} barrette${ram.moduleCount > 1 ? 's' : ''})` : ''}`
                    : `${formatBytes(ram?.totalBytes || 0)} détectés`}
                </p>
              </div>

              <div className="rounded-xl bg-[#090B10] border border-white/[0.06] px-3.5 py-2.5">
                <p className="text-[11px] text-[#9AA3B2]">Type DDR</p>
                <p className="text-sm font-semibold font-mono tabular-nums text-[#F4F5F7] mt-0.5">
                  {ram?.ddrType || 'Non exposé par l’OS'}
                </p>
                <p className="text-[11px] text-[#9AA3B2] mt-0.5">
                  {ram?.ddrType ? 'Détecté via SMBIOS hôte' : 'SMBIOS masqué (conteneur/VM)'}
                </p>
              </div>

              <div className="rounded-xl bg-[#090B10] border border-white/[0.06] px-3.5 py-2.5">
                <p className="text-[11px] text-[#9AA3B2]">Vitesse mémoire</p>
                <p className="text-sm font-semibold font-mono tabular-nums text-[#F4F5F7] mt-0.5">
                  {ram?.speedMhz ? `${ram.speedMhz} MHz (MT/s)` : 'Non exposée par l’OS'}
                </p>
                <p className="text-[11px] text-[#9AA3B2] mt-0.5">
                  {ram?.speedMhz ? 'Fréquence effective configurée' : 'Lecture matérielle indisponible'}
                </p>
              </div>
            </div>
          </div>
        );

      case 'storage-disks': {
        const disks = stats?.storageDisks || [];
        const totalHostBytes = disks.reduce((sum, d) => sum + (d.totalBytes || 0), 0);
        const totalHostUsedBytes = disks.reduce((sum, d) => sum + (d.usedBytes || 0), 0);
        const totalHostFreeBytes = disks.reduce((sum, d) => sum + (d.freeBytes || 0), 0);
        const totalHostUsedPct =
          totalHostBytes > 0 ? Math.min(100, Math.max(0, (totalHostUsedBytes / totalHostBytes) * 100)) : 0;

        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="p-2 rounded-xl bg-[#FB923C]/15 text-[#FB923C] shrink-0">
                  <HardDrive className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-semibold text-[#F4F5F7]">
                    Disques durs de l’appareil Host ({disks.length})
                  </h2>
                  <p className="text-[11px] text-[#9AA3B2]">
                    Aperçu de la capacité totale, utilisée et disponible sur tous les disques du Host.
                  </p>
                </div>
              </div>
              {disks.length > 0 ? (
                <div className="text-left sm:text-right font-mono tabular-nums text-[11px] text-[#D1D5DB]">
                  <span>
                    Total : <strong className="text-[#F4F5F7]">{formatBytes(totalHostBytes)}</strong>
                  </span>
                  <span className="mx-1.5 text-[#9AA3B2]">·</span>
                  <span className="text-[#22C55E]">
                    Libre : <strong>{formatBytes(totalHostFreeBytes)}</strong>
                  </span>
                  <span className="hidden sm:inline text-[#9AA3B2] ml-1.5">
                    ({totalHostUsedPct.toFixed(1)} % utilisé)
                  </span>
                </div>
              ) : (
                <span className="text-[11px] font-mono tabular-nums text-[#9AA3B2]">
                  NVMe / SSD / HDD · Espace utilisé vs restant
                </span>
              )}
            </div>

            {disks.length === 0 ? (
              <div className="rounded-xl bg-[#090B10] border border-white/[0.06] p-5 text-center text-xs text-[#9AA3B2]">
                Aucun disque dur détecté sur l’appareil Host pour le moment.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {disks.map((disk) => {
                  const usedBarColor =
                    disk.usedPercent >= 90
                      ? 'bg-[#EF4444]'
                      : disk.usedPercent >= 78
                        ? 'bg-[#F59E0B]'
                        : 'bg-[#FB923C]';
                  return (
                    <div
                      key={disk.id}
                      className="rounded-xl bg-[#090B10] border border-white/[0.07] p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-[#F4F5F7] truncate">
                              {disk.mountLabel}
                            </p>
                            <span className="px-2 py-0.5 rounded-md bg-[#FB923C]/15 text-[11px] font-mono font-semibold text-[#FDBA74]">
                              {disk.diskType}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#9AA3B2] truncate mt-0.5">
                            {[disk.hardwareModel, disk.filesystem].filter(Boolean).join(' · ') ||
                              'Volume détecté'}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <p className="text-xs font-mono tabular-nums font-semibold text-[#F4F5F7]">
                            {formatBytes(disk.totalBytes)}
                          </p>
                          <p className="text-[11px] text-[#9AA3B2]">Capacité</p>
                        </div>
                      </div>

                      {/* Used vs Remaining comparison */}
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
                          <span className="text-[#FDBA74]">
                            Utilisé : <strong>{formatBytes(disk.usedBytes)}</strong> (
                            {disk.usedPercent.toFixed(1)} %)
                          </span>
                          <span className="text-[#22C55E]">
                            Restant : <strong>{formatBytes(disk.freeBytes)}</strong> (
                            {disk.freePercent.toFixed(1)} %)
                          </span>
                        </div>
                        <div className="w-full h-2.5 rounded-md bg-[#22C55E]/20 border border-white/[0.06] overflow-hidden flex">
                          <div
                            className={`h-full ${usedBarColor} transition-all duration-300`}
                            style={{ width: `${Math.min(100, Math.max(2, disk.usedPercent))}%` }}
                            title={`Utilisé : ${formatBytes(disk.usedBytes)}`}
                          />
                        </div>
                      </div>

                      {/* Detected server directories on this disk */}
                      {disk.directories.length > 0 ? (
                        <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                          <p className="text-[11px] font-medium text-[#9AA3B2]">
                            Répertoires PlayOn sur ce disque ({disk.directories.length}) :
                          </p>
                          <div className="space-y-1.5">
                            {disk.directories.map((dir) => (
                              <div
                                key={dir.path}
                                className="rounded-lg bg-[#11151E] border border-white/[0.06] px-2.5 py-2 flex items-start justify-between gap-2"
                              >
                                <div className="flex items-start gap-2 min-w-0">
                                  <FolderOpen className="w-3.5 h-3.5 text-[#FB923C] shrink-0 mt-0.5" />
                                  <div className="min-w-0">
                                    <p className="text-xs font-medium text-[#F4F5F7] truncate">
                                      {dir.label}
                                      {dir.category ? ` · ${dir.category}` : ''}
                                    </p>
                                    <p className="text-[11px] font-mono text-[#9AA3B2] break-all">
                                      {dir.path}
                                    </p>
                                  </div>
                                </div>
                                <div className="text-right shrink-0 font-mono tabular-nums text-[10px]">
                                  {typeof dir.mediaCount === 'number' && (
                                    <p className="text-[#FDBA74]">{dir.mediaCount} média(s)</p>
                                  )}
                                  <p className={dir.exists ? 'text-[#22C55E]' : 'text-[#FCA5A5]'}>
                                    {dir.exists ? 'Actif' : 'Introuvable'}
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <p className="pt-2 border-t border-white/[0.06] text-[11px] text-[#9AA3B2]">
                          Aucun répertoire média PlayOn configuré sur ce disque.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      }
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar: explicit reorder button for Apps, Windows Host & Windows à distance */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#11151E] border border-white/[0.08] px-4 py-3 min-h-[68px]">
        <div className="min-w-0">
          <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7]">
            Tableau de bord · {environmentLabel}
          </p>
          <p className="text-[11px] text-[#9AA3B2] mt-0.5">
            {isReorderMode || draggingWidgetId
              ? 'Déplacez un bloc avec les flèches ou en glissant la poignée.'
              : 'Maintenez le doigt sur un tableau pour le déplacer, ou cliquez sur Changer l’ordre.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isCustomOrder && (
            <button
              type="button"
              onClick={resetWidgetOrder}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-xl bg-[#171C28] border border-white/[0.08] text-xs font-medium text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Réinitialiser</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsReorderMode((prev) => !prev)}
            className={`inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
              isReorderMode
                ? 'playon-gradient-bg text-[#090B10]'
                : 'bg-[#171C28] border border-white/[0.1] text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74]'
            }`}
          >
            {isReorderMode ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Terminer l’ordre</span>
              </>
            ) : (
              <>
                <ArrowUpDown className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>Changer l’ordre</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Unified Reorderable Grid */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-12 gap-4 ${
          draggingWidgetId ? 'touch-none select-none' : ''
        }`}
      >
        {widgetOrder.map((widgetId, idx) => {
          const isBeingDragged = draggingWidgetId === widgetId;
          const isFirst = idx === 0;
          const isLast = idx === widgetOrder.length - 1;
          return (
            <div
              key={widgetId}
              data-dashboard-widget-id={widgetId}
              onPointerDown={(e) => handleWidgetPointerDown(widgetId, e)}
              className={`${WIDGET_COL_SPAN[widgetId]} ${WIDGET_MIN_HEIGHT[widgetId]} rounded-2xl border p-5 transition-colors duration-150 ${
                isBeingDragged
                  ? 'bg-[#171C28] border-[#FB923C] ring-2 ring-[#FB923C]/60 scale-[1.01] shadow-2xl shadow-[#FB923C]/15 z-20 cursor-grabbing'
                  : isReorderMode
                    ? 'bg-[#11151E] border-[#FB923C]/35 hover:border-[#FB923C]/70'
                    : 'bg-[#11151E] border-white/[0.08] hover:border-white/[0.14]'
              }`}
            >
              {(isReorderMode || isBeingDragged) && (
                <div className="mb-3 pb-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onPointerDown={(e) => handleHandlePointerDown(widgetId, e)}
                    title={`Glisser pour déplacer « ${WIDGET_LABELS[widgetId]} »`}
                    aria-label={`Glisser ${WIDGET_LABELS[widgetId]}`}
                    className="inline-flex items-center gap-2 min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/[0.08] text-xs font-medium text-[#FDBA74] cursor-grab active:cursor-grabbing touch-none"
                  >
                    <GripHorizontal className="w-4 h-4 shrink-0" />
                    <span className="font-mono tabular-nums text-[11px]">#{idx + 1}</span>
                    <span className="truncate max-w-[140px] sm:max-w-none">
                      {WIDGET_LABELS[widgetId]}
                    </span>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isFirst}
                      onClick={() => moveWidgetByOffset(widgetId, -1)}
                      title="Monter / Reculer vers le début"
                      aria-label={`Monter ${WIDGET_LABELS[widgetId]}`}
                      className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] rounded-lg bg-[#090B10] border border-white/[0.08] text-[#F4F5F7] hover:border-[#FB923C]/60 hover:text-[#FB923C] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => moveWidgetByOffset(widgetId, 1)}
                      title="Descendre / Avancer vers la fin"
                      aria-label={`Descendre ${WIDGET_LABELS[widgetId]}`}
                      className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] rounded-lg bg-[#090B10] border border-white/[0.08] text-[#F4F5F7] hover:border-[#FB923C]/60 hover:text-[#FB923C] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {renderWidgetBody(widgetId)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
