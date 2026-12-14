import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  FolderSync,
  Loader2,
  Megaphone,
  Power,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import type {
  PendingServerRestart,
  ScheduledTaskConfig,
  SystemScheduleSettings,
} from '../types/media';

interface SystemRestartPanelProps {
  authToken: string | null;
  isSyncingCatalog?: boolean;
  onSyncCatalog?: () => Promise<{
    addedCount: number;
    removedCount: number;
    updatedCount: number;
    totalMedia: number;
  } | null>;
}

interface ScheduleDraft {
  enabled: boolean;
  hour: number;
  minute: number;
  intervalPreset: string;
  customHours: number;
  customMinutes: number;
}

const INTERVAL_PRESETS: Array<{ value: string; minutes: number; label: string }> = [
  { value: '15', minutes: 15, label: 'Toutes les 15 minutes' },
  { value: '30', minutes: 30, label: 'Toutes les 30 minutes' },
  { value: '60', minutes: 60, label: 'Toutes les 1 heure' },
  { value: '120', minutes: 120, label: 'Toutes les 2 heures' },
  { value: '240', minutes: 240, label: 'Toutes les 4 heures' },
  { value: '360', minutes: 360, label: 'Toutes les 6 heures' },
  { value: '720', minutes: 720, label: 'Toutes les 12 heures' },
  { value: '1440', minutes: 1440, label: 'Chaque jour (24 heures)' },
  { value: '2880', minutes: 2880, label: 'Tous les 2 jours (48 heures)' },
  { value: '10080', minutes: 10080, label: 'Chaque semaine (7 jours)' },
];

const HOURS_OPTIONS = Array.from({ length: 24 }, (_, idx) => idx);
const MINUTES_OPTIONS = Array.from({ length: 60 }, (_, idx) => idx);

function toScheduleDraft(config: ScheduledTaskConfig): ScheduleDraft {
  const safeMinutes = Math.max(1, Math.trunc(config.intervalMinutes || 60));
  const preset = INTERVAL_PRESETS.find((item) => item.minutes === safeMinutes);
  return {
    enabled: Boolean(config.enabled),
    hour: Math.max(0, Math.min(23, Math.trunc(config.hour || 0))),
    minute: Math.max(0, Math.min(59, Math.trunc(config.minute || 0))),
    intervalPreset: preset ? preset.value : 'custom',
    customHours: Math.floor(safeMinutes / 60),
    customMinutes: safeMinutes % 60,
  };
}

function getEffectiveIntervalMinutes(draft: ScheduleDraft): number {
  if (draft.intervalPreset !== 'custom') {
    const parsed = Number(draft.intervalPreset);
    return Number.isFinite(parsed) && parsed >= 1 ? Math.trunc(parsed) : 60;
  }
  const hrs = Math.max(0, Math.min(720, Math.trunc(draft.customHours || 0)));
  const mins = Math.max(0, Math.min(59, Math.trunc(draft.customMinutes || 0)));
  return Math.max(1, hrs * 60 + mins);
}

function formatIntervalLabel(intervalMinutes: number): string {
  const preset = INTERVAL_PRESETS.find((item) => item.minutes === intervalMinutes);
  if (preset) return preset.label;
  const hrs = Math.floor(intervalMinutes / 60);
  const mins = intervalMinutes % 60;
  if (hrs > 0 && mins > 0) return `Toutes les ${hrs} h ${String(mins).padStart(2, '0')} min`;
  if (hrs > 0) return `Toutes les ${hrs} heure${hrs > 1 ? 's' : ''}`;
  return `Toutes les ${mins} minute${mins > 1 ? 's' : ''}`;
}

function formatDateTimeFr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('fr-FR', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

function formatTimeHHMM(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}h${String(minute).padStart(2, '0')}`;
}

export function SystemRestartPanel({
  authToken,
  isSyncingCatalog = false,
  onSyncCatalog,
}: SystemRestartPanelProps) {
  const [schedules, setSchedules] = useState<SystemScheduleSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [restartDraft, setRestartDraft] = useState<ScheduleDraft>(() =>
    toScheduleDraft({
      enabled: false,
      hour: 3,
      minute: 0,
      intervalMinutes: 1440,
      lastRunAt: null,
      lastRunStatus: null,
      nextRunAt: null,
    })
  );
  const [syncDraft, setSyncDraft] = useState<ScheduleDraft>(() =>
    toScheduleDraft({
      enabled: false,
      hour: 4,
      minute: 0,
      intervalMinutes: 360,
      lastRunAt: null,
      lastRunStatus: null,
      nextRunAt: null,
    })
  );

  const [syncScheduleEditorOpen, setSyncScheduleEditorOpen] = useState(false);

  const [confirmRestartOpen, setConfirmRestartOpen] = useState(false);
  const [restartBusy, setRestartBusy] = useState(false);
  const [restartPhaseMsg, setRestartPhaseMsg] = useState('');
  const [restartPhaseKind, setRestartPhaseKind] = useState<'idle' | 'pending' | 'done' | 'error'>(
    'idle'
  );
  const [savingRestartSchedule, setSavingRestartSchedule] = useState(false);
  const [restartSaveMsg, setRestartSaveMsg] = useState('');
  const [restartSaveError, setRestartSaveError] = useState('');

  const [localSyncing, setLocalSyncing] = useState(false);
  const [syncActionMsg, setSyncActionMsg] = useState('');
  const [syncActionError, setSyncActionError] = useState('');
  const [savingSyncSchedule, setSavingSyncSchedule] = useState(false);
  const [syncSaveMsg, setSyncSaveMsg] = useState('');
  const [syncSaveError, setSyncSaveError] = useState('');

  const [announceBeforeRestart, setAnnounceBeforeRestart] = useState(true);
  const [savingAnnounceToggle, setSavingAnnounceToggle] = useState(false);
  const [pendingRestart, setPendingRestart] = useState<PendingServerRestart | null>(null);
  const [countdownNowMs, setCountdownNowMs] = useState<number>(() => Date.now());
  const [cancellingRestart, setCancellingRestart] = useState(false);

  const mountedRef = useRef(true);
  const pendingRestartRef = useRef<PendingServerRestart | null>(null);

  useEffect(() => {
    pendingRestartRef.current = pendingRestart;
  }, [pendingRestart]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchSchedules = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/system-schedules', {
        headers,
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => ({}))) as
        | (SystemScheduleSettings & { error?: string })
        | { error?: string };
      if (!res.ok || !('restartSchedule' in data)) {
        if (mountedRef.current) {
          setLoadError(data.error || 'Impossible de charger les planifications système.');
        }
        return;
      }
      if (!mountedRef.current) return;
      setSchedules(data);
      setRestartDraft(toScheduleDraft(data.restartSchedule));
      setSyncDraft(toScheduleDraft(data.catalogSyncSchedule));
      setAnnounceBeforeRestart(
        typeof data.announceBeforeRestart === 'boolean' ? data.announceBeforeRestart : true
      );
      setPendingRestart(data.pendingRestart ?? null);
      if (data.catalogSyncSchedule.enabled) {
        setSyncScheduleEditorOpen(true);
      }
    } catch {
      if (mountedRef.current) {
        setLoadError('Erreur réseau lors du chargement des paramètres de redémarrage.');
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [authToken]);

  useEffect(() => {
    void fetchSchedules();
  }, [fetchSchedules]);

  // Keep live countdown ticking smoothly while a 20s restart announcement is active
  useEffect(() => {
    if (!pendingRestart) return;
    setCountdownNowMs(Date.now());
    const tickId = window.setInterval(() => {
      setCountdownNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(tickId);
  }, [pendingRestart]);

  // Listen to announcement SSE stream so scheduled restarts also show live countdown here
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.EventSource === 'undefined') return;
    let es: EventSource | null = null;
    try {
      es = new window.EventSource('/api/announcements/stream', { withCredentials: true });
      es.addEventListener('announcements', (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent<string>).data) as {
            pendingRestart?: PendingServerRestart | null;
          };
          if (mountedRef.current && 'pendingRestart' in parsed) {
            setPendingRestart(parsed.pendingRestart ?? null);
          }
        } catch {
          // Ignore malformed SSE event
        }
      });
    } catch {
      // Ignore SSE connection error
    }
    return () => {
      es?.close();
    };
  }, []);

  const waitForServerBackOnline = useCallback(
    async (
      leadDelaySeconds = 0,
      targetPendingId?: string,
      baseline: { pid?: number; startedAt?: number } = {}
    ) => {
      const startedAt = Date.now();
      const leadMs = Math.max(0, leadDelaySeconds * 1000);
      let sawOffline = false;
      let stillSameInstance = false;

      if (leadMs > 0) {
        while (mountedRef.current && Date.now() - startedAt < leadMs + 500) {
          const currentPending = pendingRestartRef.current;
          // If the user cancelled the restart during the 20s countdown, stop waiting
          if (targetPendingId && !currentPending) {
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
        if (!mountedRef.current) return;
        setPendingRestart(null);
        setRestartPhaseMsg('Redémarrage du serveur en cours… reconnexion...');
      }

      await new Promise((resolve) => setTimeout(resolve, 2000));

      while (mountedRef.current && Date.now() - startedAt < leadMs + 95_000) {
        try {
          const ctrl = new AbortController();
          const timer = window.setTimeout(() => ctrl.abort(), 4000);
          try {
            const res = await fetch(`/api/health?ts=${Date.now()}`, {
              cache: 'no-store',
              signal: ctrl.signal,
            });
            if (res.ok) {
              const health = (await res.json().catch(() => ({}))) as {
                version?: string;
                pid?: number;
                startedAt?: number;
              };
              const elapsedSinceRestart = Date.now() - (startedAt + leadMs);
              const hasNewBoot = Boolean(
                (baseline.startedAt &&
                  typeof health.startedAt === 'number' &&
                  health.startedAt !== baseline.startedAt) ||
                  (baseline.pid && typeof health.pid === 'number' && health.pid !== baseline.pid)
              );
              const hasBaselineIdentity = Boolean(baseline.startedAt || baseline.pid);
              stillSameInstance =
                hasBaselineIdentity &&
                !hasNewBoot &&
                (!baseline.startedAt || health.startedAt === baseline.startedAt) &&
                (!baseline.pid || health.pid === baseline.pid);

              if (sawOffline || hasNewBoot || (!hasBaselineIdentity && elapsedSinceRestart > 4500)) {
                if (!mountedRef.current) return;
                setRestartBusy(false);
                setPendingRestart(null);
                setRestartPhaseKind('done');
                setRestartPhaseMsg(
                  `Serveur redémarré avec succès${health.version ? ` (v${health.version})` : ''}.`
                );
                await fetchSchedules();
                return;
              }
            }
          } finally {
            window.clearTimeout(timer);
          }
        } catch {
          sawOffline = true;
          stillSameInstance = false;
        }
        await new Promise((resolve) => setTimeout(resolve, 1400));
      }

      if (mountedRef.current) {
        setRestartBusy(false);
        setPendingRestart(null);
        if (stillSameInstance && !sawOffline) {
          setRestartPhaseKind('error');
          setRestartPhaseMsg(
            'Le serveur répond toujours avec la même instance et n’a pas redémarré. Vérifiez les permissions du processus hôte.'
          );
          return;
        }
        setRestartPhaseKind('done');
        setRestartPhaseMsg(
          'Commande de redémarrage envoyée. Rechargez la page si le serveur met encore quelques secondes à répondre.'
        );
      }
    },
    [fetchSchedules]
  );

  const handleToggleAnnounceBeforeRestart = async (nextValue: boolean) => {
    const previous = announceBeforeRestart;
    setAnnounceBeforeRestart(nextValue);
    setSavingAnnounceToggle(true);
    setRestartSaveError('');
    setRestartSaveMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/system-schedules', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ announceBeforeRestart: nextValue }),
      });
      const data = (await res.json().catch(() => ({}))) as
        | (SystemScheduleSettings & { error?: string })
        | { error?: string };
      if (!res.ok || !('restartSchedule' in data)) {
        setAnnounceBeforeRestart(previous);
        setRestartSaveError(data.error || 'Impossible de modifier l’option d’annonce avant redémarrage.');
        return;
      }
      setSchedules(data);
      setAnnounceBeforeRestart(Boolean(data.announceBeforeRestart));
      setRestartSaveMsg(
        data.announceBeforeRestart
          ? 'Annonce de 20 secondes activée avant chaque redémarrage.'
          : 'Annonce de 20 secondes avant redémarrage désactivée.'
      );
    } catch {
      setAnnounceBeforeRestart(previous);
      setRestartSaveError('Erreur réseau lors de la mise à jour de l’annonce.');
    } finally {
      setSavingAnnounceToggle(false);
    }
  };

  const handleCancelPendingRestart = async () => {
    setCancellingRestart(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/host/restart/cancel', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      if (res.ok) {
        setPendingRestart(null);
        setRestartBusy(false);
        setRestartPhaseKind('done');
        setRestartPhaseMsg('Redémarrage annulé pendant l’annonce de 20 secondes.');
        await fetchSchedules();
      }
    } catch {
      setRestartPhaseKind('error');
      setRestartPhaseMsg('Impossible d’annuler le redémarrage.');
    } finally {
      setCancellingRestart(false);
    }
  };

  const handleRestartNow = async () => {
    setConfirmRestartOpen(false);
    setRestartBusy(true);
    setRestartPhaseKind('pending');
    setRestartPhaseMsg(
      announceBeforeRestart
        ? 'Diffusion de l’annonce de 20 secondes aux utilisateurs...'
        : 'Envoi de la commande de redémarrage au serveur...'
    );

    let baseline: { pid?: number; startedAt?: number } = {};
    try {
      const hRes = await fetch(`/api/health?ts=${Date.now()}`, { cache: 'no-store' });
      if (hRes.ok) {
        const hJson = (await hRes.json().catch(() => ({}))) as {
          pid?: number;
          startedAt?: number;
        };
        baseline = {
          pid: typeof hJson.pid === 'number' ? hJson.pid : undefined,
          startedAt: typeof hJson.startedAt === 'number' ? hJson.startedAt : undefined,
        };
      }
    } catch {
      // Ignore baseline probe failure
    }

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/host/restart', {
        method: 'POST',
        headers,
        cache: 'no-store',
        body: JSON.stringify({}),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        delayed?: boolean;
        delaySeconds?: number;
        pendingRestart?: PendingServerRestart | null;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setRestartBusy(false);
        setRestartPhaseKind('error');
        setRestartPhaseMsg(payload.error || `Impossible de redémarrer le serveur (HTTP ${res.status}).`);
        return;
      }
      if (payload.pendingRestart) {
        setPendingRestart(payload.pendingRestart);
      }
      setRestartPhaseMsg(payload.message || 'Redémarrage du serveur en cours… reconnexion...');
      await waitForServerBackOnline(
        typeof payload.delaySeconds === 'number' ? payload.delaySeconds : 0,
        payload.pendingRestart?.id,
        baseline
      );
    } catch {
      // Connection dropped immediately as server exited to restart
      await waitForServerBackOnline(0, undefined, baseline);
    }
  };

  const handleSaveRestartSchedule = async (e: FormEvent) => {
    e.preventDefault();
    setSavingRestartSchedule(true);
    setRestartSaveMsg('');
    setRestartSaveError('');

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const intervalMinutes = getEffectiveIntervalMinutes(restartDraft);
      const res = await fetch('/api/admin/system-schedules', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          announceBeforeRestart,
          restartSchedule: {
            enabled: restartDraft.enabled,
            hour: restartDraft.hour,
            minute: restartDraft.minute,
            intervalMinutes: intervalMinutes,
          },
        }),
      });
      const data = (await res.json().catch(() => ({}))) as
        | (SystemScheduleSettings & { error?: string })
        | { error?: string };
      if (!res.ok || !('restartSchedule' in data)) {
        setRestartSaveError(data.error || 'Impossible d’enregistrer la planification de redémarrage.');
        return;
      }
      setSchedules(data);
      setRestartDraft(toScheduleDraft(data.restartSchedule));
      setRestartSaveMsg(
        data.restartSchedule.enabled
          ? `Redémarrage planifié à ${formatTimeHHMM(data.restartSchedule.hour, data.restartSchedule.minute)} (${formatIntervalLabel(data.restartSchedule.intervalMinutes)}).`
          : 'Redémarrage automatique désactivé.'
      );
    } catch {
      setRestartSaveError('Erreur réseau lors de l’enregistrement.');
    } finally {
      setSavingRestartSchedule(false);
    }
  };

  const handleSyncNow = async () => {
    setLocalSyncing(true);
    setSyncActionMsg('');
    setSyncActionError('');
    try {
      if (onSyncCatalog) {
        const res = await onSyncCatalog();
        if (!res) {
          setSyncActionError('La synchronisation avec la source a échoué.');
          return;
        }
        setSyncActionMsg(
          `Catalogue synchronisé : +${res.addedCount} ajouté(s), ${res.updatedCount} mis à jour, -${res.removedCount} retiré(s) · ${res.totalMedia} média(s).`
        );
      } else {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch('/api/host/sync', {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        });
        const data = (await res.json().catch(() => ({}))) as {
          addedCount?: number;
          updatedCount?: number;
          removedCount?: number;
          totalCount?: number;
          error?: string;
        };
        if (!res.ok) {
          setSyncActionError(data.error || 'La synchronisation avec la source a échoué.');
          return;
        }
        setSyncActionMsg(
          `Catalogue synchronisé : +${data.addedCount || 0} ajouté(s), ${data.updatedCount || 0} mis à jour, -${data.removedCount || 0} retiré(s) · ${data.totalCount || 0} média(s).`
        );
      }
      await fetchSchedules();
    } catch {
      setSyncActionError('Erreur réseau pendant la synchronisation avec la source.');
    } finally {
      setLocalSyncing(false);
    }
  };

  const handleSaveCatalogSyncSchedule = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSyncSchedule(true);
    setSyncSaveMsg('');
    setSyncSaveError('');

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const intervalMinutes = getEffectiveIntervalMinutes(syncDraft);
      const res = await fetch('/api/admin/system-schedules', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          catalogSyncSchedule: {
            enabled: syncDraft.enabled,
            hour: syncDraft.hour,
            minute: syncDraft.minute,
            intervalMinutes,
          },
        }),
      });
      const data = (await res.json().catch(() => ({}))) as
        | (SystemScheduleSettings & { error?: string })
        | { error?: string };
      if (!res.ok || !('catalogSyncSchedule' in data)) {
        setSyncSaveError(
          data.error || 'Impossible d’appliquer la planification de synchronisation.'
        );
        return;
      }
      setSchedules(data);
      setSyncDraft(toScheduleDraft(data.catalogSyncSchedule));
      setSyncSaveMsg(
        data.catalogSyncSchedule.enabled
          ? `Synchronisation source planifiée à ${formatTimeHHMM(data.catalogSyncSchedule.hour, data.catalogSyncSchedule.minute)} (${formatIntervalLabel(data.catalogSyncSchedule.intervalMinutes)}).`
          : 'Synchronisation automatique du catalogue désactivée.'
      );
    } catch {
      setSyncSaveError('Erreur réseau lors de l’application de la planification.');
    } finally {
      setSavingSyncSchedule(false);
    }
  };

  const syncingNow = localSyncing || isSyncingCatalog;

  return (
    <section className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-[#11151E] border border-white/[0.08] p-5">
        <div className="flex items-start gap-3">
          <span className="p-2.5 rounded-xl bg-[#FB923C]/15 text-[#FB923C] shrink-0">
            <RotateCcw className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-[#F4F5F7]">
              Restart Système &amp; Planification
            </h2>
            <p className="text-xs text-[#9AA3B2] mt-1">
              Redémarrez le serveur à la demande ou planifiez son redémarrage et la synchronisation
              du catalogue avec la source selon vos heures, minutes et intervalles.
            </p>
            {schedules?.serverStartedAtIso && (
              <p className="text-[11px] text-[#9AA3B2] mt-1.5 font-mono tabular-nums">
                Démarrage actuel : {formatDateTimeFr(schedules.serverStartedAtIso)}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void fetchSchedules()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[#171C28] border border-white/[0.1] text-xs text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer disabled:opacity-50 self-start sm:self-center shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Actualiser</span>
        </button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]"
        >
          {loadError}
        </div>
      )}

      {pendingRestart && (() => {
        const remainingMs = Math.max(0, pendingRestart.restartAt - countdownNowMs);
        const remainingSec = Math.max(0, Math.ceil(remainingMs / 1000));
        const pct = Math.max(
          0,
          Math.min(100, (remainingMs / (Math.max(1, pendingRestart.leadSeconds) * 1000)) * 100)
        );
        return (
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-[#EF4444]/45 bg-[#190F12] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="p-2 rounded-xl bg-[#EF4444]/20 text-[#FCA5A5] animate-pulse shrink-0">
                  <Megaphone className="w-5 h-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-white">
                    Annonce diffusée · Redémarrage dans{' '}
                    <span className="font-mono tabular-nums text-[#FCA5A5]">
                      {remainingSec} s
                    </span>
                  </p>
                  <p className="text-xs text-[#D1D5DB] mt-0.5">
                    Tous les utilisateurs connectés reçoivent actuellement l’alerte de redémarrage.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleCancelPendingRestart()}
                disabled={cancellingRestart}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#171C28] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#EF4444]/60 cursor-pointer disabled:opacity-50"
              >
                <XCircle className="w-3.5 h-3.5 text-[#FCA5A5]" />
                <span>{cancellingRestart ? 'Annulation...' : 'Annuler le redémarrage'}</span>
              </button>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-gradient-to-r from-[#FB923C] to-[#EF4444] transition-[width] duration-200 ease-linear"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })()}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Card 1: Server Restart + Schedule */}
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <span className="p-2.5 rounded-xl bg-[#EF4444]/15 text-[#FCA5A5] shrink-0">
                <Power className="w-5 h-5" />
              </span>
              <div>
                <h3 className="text-base font-semibold text-[#F4F5F7]">Redémarrage du serveur</h3>
                <p className="text-xs text-[#9AA3B2] mt-0.5">
                  Relance immédiate du processus PlayOn ou redémarrage automatique périodique.
                </p>
              </div>
            </div>
          </div>

          {/* 20-second announcement activation toggle */}
          <label className="flex items-center justify-between gap-3 rounded-xl bg-[#090B10] border border-[#FB923C]/25 p-3.5 cursor-pointer">
            <div className="flex items-start gap-2.5 min-w-0">
              <Megaphone className="w-4 h-4 text-[#FB923C] mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-[#F4F5F7]">
                  Annonce de 20 secondes avant chaque redémarrage
                </p>
                <p className="text-[11px] text-[#9AA3B2] mt-0.5">
                  Affiche automatiquement un compte à rebours de 20 s à tous les clients avant chaque
                  redémarrage manuel ou planifié.
                </p>
              </div>
            </div>
            <input
              name="restart-announce-before"
              type="checkbox"
              checked={announceBeforeRestart}
              disabled={savingAnnounceToggle || loading}
              onChange={(e) => void handleToggleAnnounceBeforeRestart(e.target.checked)}
              className="accent-[#FB923C] w-4 h-4 shrink-0"
            />
          </label>

          {/* Immediate restart controls */}
          <div className="rounded-xl bg-[#090B10] border border-white/[0.06] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-[#F4F5F7]">Redémarrage manuel</p>
                <p className="text-[11px] text-[#9AA3B2]">
                  Interrompt momentanément les flux actifs puis reconnecte l’interface automatiquement.
                </p>
              </div>
              {!confirmRestartOpen ? (
                <button
                  type="button"
                  onClick={() => setConfirmRestartOpen(true)}
                  disabled={restartBusy}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/40 text-xs font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/25 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {restartBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Power className="w-3.5 h-3.5" />
                  )}
                  <span>{restartBusy ? 'Redémarrage...' : 'Redémarrer le serveur'}</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleRestartNow()}
                    disabled={restartBusy}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EF4444] text-white text-xs font-semibold hover:brightness-110 cursor-pointer disabled:opacity-50"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Confirmer</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRestartOpen(false)}
                    disabled={restartBusy}
                    className="px-3 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Annuler
                  </button>
                </div>
              )}
            </div>

            {restartPhaseMsg && (
              <div
                role={restartPhaseKind === 'error' ? 'alert' : 'status'}
                className={`rounded-lg px-3 py-2 text-xs flex items-center gap-2 ${
                  restartPhaseKind === 'error'
                    ? 'bg-[#EF4444]/15 border border-[#EF4444]/30 text-[#FCA5A5]'
                    : restartPhaseKind === 'done'
                      ? 'bg-[#22C55E]/15 border border-[#22C55E]/30 text-[#86EFAC]'
                      : 'bg-[#FB923C]/15 border border-[#FB923C]/30 text-[#FDBA74]'
                }`}
              >
                {restartPhaseKind === 'pending' && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                {restartPhaseKind === 'done' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                <span>{restartPhaseMsg}</span>
              </div>
            )}
          </div>

          {/* Scheduled restart form */}
          <form onSubmit={handleSaveRestartSchedule} className="space-y-4 pt-2 border-t border-white/[0.06]">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-[#F4F5F7]">
                  Planifier le redémarrage automatique
                </p>
                <p className="text-xs text-[#9AA3B2]">
                  Choisissez l’heure, les minutes et l’intervalle de répétition.
                </p>
              </div>
              <input
                name="restart-schedule-enabled"
                type="checkbox"
                checked={restartDraft.enabled}
                onChange={(e) =>
                  setRestartDraft((prev) => ({ ...prev, enabled: e.target.checked }))
                }
                className="accent-[#FB923C] w-4 h-4 shrink-0"
              />
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="restart-hour" className="block text-xs text-[#9AA3B2]">
                  Heures
                </label>
                <select
                  id="restart-hour"
                  value={restartDraft.hour}
                  onChange={(e) =>
                    setRestartDraft((prev) => ({ ...prev, hour: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                >
                  {HOURS_OPTIONS.map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')} h
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="restart-minute" className="block text-xs text-[#9AA3B2]">
                  Minutes
                </label>
                <select
                  id="restart-minute"
                  value={restartDraft.minute}
                  onChange={(e) =>
                    setRestartDraft((prev) => ({ ...prev, minute: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                >
                  {MINUTES_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      {String(m).padStart(2, '0')} min
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1 col-span-2 sm:col-span-1">
                <label htmlFor="restart-interval" className="block text-xs text-[#9AA3B2]">
                  Intervalle
                </label>
                <select
                  id="restart-interval"
                  value={restartDraft.intervalPreset}
                  onChange={(e) =>
                    setRestartDraft((prev) => ({ ...prev, intervalPreset: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                >
                  {INTERVAL_PRESETS.map((preset) => (
                    <option key={preset.value} value={preset.value}>
                      {preset.label}
                    </option>
                  ))}
                  <option value="custom">Personnalisé (h / min)</option>
                </select>
              </div>
            </div>

            {restartDraft.intervalPreset === 'custom' && (
              <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#090B10] border border-white/[0.06] p-3">
                <div className="space-y-1">
                  <label htmlFor="restart-custom-hours" className="block text-xs text-[#9AA3B2]">
                    Intervalle (heures)
                  </label>
                  <input
                    id="restart-custom-hours"
                    type="number"
                    min={0}
                    max={720}
                    value={restartDraft.customHours}
                    onChange={(e) =>
                      setRestartDraft((prev) => ({
                        ...prev,
                        customHours: Math.max(0, Math.min(720, Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="restart-custom-minutes" className="block text-xs text-[#9AA3B2]">
                    Intervalle (minutes)
                  </label>
                  <input
                    id="restart-custom-minutes"
                    type="number"
                    min={0}
                    max={59}
                    value={restartDraft.customMinutes}
                    onChange={(e) =>
                      setRestartDraft((prev) => ({
                        ...prev,
                        customMinutes: Math.max(0, Math.min(59, Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                </div>
              </div>
            )}

            <div className="rounded-xl bg-[#090B10] border border-white/[0.06] p-3 space-y-1 text-xs text-[#9AA3B2]">
              <div className="flex items-center justify-between gap-2">
                <span>Prochain redémarrage prévu :</span>
                <span className="font-mono tabular-nums text-[#F4F5F7]">
                  {schedules?.restartSchedule.enabled
                    ? formatDateTimeFr(schedules.restartSchedule.nextRunAt)
                    : 'Désactivé'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Dernier redémarrage :</span>
                <span className="font-mono tabular-nums text-[#D1D5DB]">
                  {formatDateTimeFr(schedules?.restartSchedule.lastRunAt)}
                </span>
              </div>
              {schedules?.restartSchedule.lastRunStatus && (
                <p className="text-[11px] text-[#9AA3B2] pt-0.5">
                  {schedules.restartSchedule.lastRunStatus}
                </p>
              )}
            </div>

            {restartSaveError && (
              <p role="alert" className="text-xs text-[#FCA5A5]">
                {restartSaveError}
              </p>
            )}
            {restartSaveMsg && (
              <p role="status" className="text-xs text-[#86EFAC]">
                {restartSaveMsg}
              </p>
            )}

            <button
              type="submit"
              disabled={savingRestartSchedule}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
            >
              {savingRestartSchedule ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Clock className="w-3.5 h-3.5" />
              )}
              <span>
                {savingRestartSchedule
                  ? 'Enregistrement...'
                  : 'Appliquer le redémarrage planifié'}
              </span>
            </button>
          </form>
        </div>

        {/* Card 2: Catalog Synchronization with Source */}
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
          <div className="flex items-start gap-3">
            <span className="p-2.5 rounded-xl bg-[#FB923C]/15 text-[#FB923C] shrink-0">
              <FolderSync className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-base font-semibold text-[#F4F5F7]">
                Synchronisation catalogue avec la source
              </h3>
              <p className="text-xs text-[#9AA3B2] mt-0.5">
                Détecte les nouveaux médias ajoutés sur vos dossiers sources, met à jour les
                jaquettes et retire les fichiers supprimés.
              </p>
            </div>
          </div>

          {/* Immediate Sync + Button to choose Hour / Minute / Interval */}
          <div className="rounded-xl bg-[#090B10] border border-white/[0.06] p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleSyncNow()}
                disabled={syncingNow}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                <span>
                  {syncingNow ? 'Synchronisation...' : 'Synchroniser maintenant'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSyncScheduleEditorOpen((open) => !open)}
                aria-expanded={syncScheduleEditorOpen}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/60 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>
                  {syncScheduleEditorOpen
                    ? 'Masquer heure, minute et intervalle'
                    : 'Choisir heure, minute et intervalle'}
                </span>
              </button>
            </div>

            {syncActionError && (
              <p role="alert" className="text-xs text-[#FCA5A5]">
                {syncActionError}
              </p>
            )}
            {syncActionMsg && (
              <p role="status" className="text-xs text-[#86EFAC]">
                {syncActionMsg}
              </p>
            )}
          </div>

          {/* Current sync status summary */}
          <div className="rounded-xl bg-[#090B10] border border-white/[0.06] p-3 space-y-1 text-xs text-[#9AA3B2]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>Planification source :</span>
              </span>
              <span className="font-mono tabular-nums text-[#F4F5F7]">
                {schedules?.catalogSyncSchedule.enabled
                  ? `${formatTimeHHMM(schedules.catalogSyncSchedule.hour, schedules.catalogSyncSchedule.minute)} · ${formatIntervalLabel(schedules.catalogSyncSchedule.intervalMinutes)}`
                  : 'Désactivée'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Prochaine synchronisation :</span>
              <span className="font-mono tabular-nums text-[#F4F5F7]">
                {schedules?.catalogSyncSchedule.enabled
                  ? formatDateTimeFr(schedules.catalogSyncSchedule.nextRunAt)
                  : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Dernière synchronisation :</span>
              <span className="font-mono tabular-nums text-[#D1D5DB]">
                {formatDateTimeFr(schedules?.catalogSyncSchedule.lastRunAt)}
              </span>
            </div>
            {schedules?.catalogSyncSchedule.lastRunStatus && (
              <p className="text-[11px] text-[#9AA3B2] pt-0.5">
                {schedules.catalogSyncSchedule.lastRunStatus}
              </p>
            )}
          </div>

          {/* Expandable / active Hour, Minute, Interval form */}
          {syncScheduleEditorOpen && (
            <form
              onSubmit={handleSaveCatalogSyncSchedule}
              className="space-y-4 pt-3 border-t border-white/[0.06]"
            >
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-[#F4F5F7]">
                    Activer la synchronisation automatique avec la source
                  </p>
                  <p className="text-xs text-[#9AA3B2]">
                    Définissez l’heure, les minutes et l’intervalle pour appliquer la
                    synchronisation.
                  </p>
                </div>
                <input
                  name="catalog-sync-schedule-enabled"
                  type="checkbox"
                  checked={syncDraft.enabled}
                  onChange={(e) =>
                    setSyncDraft((prev) => ({ ...prev, enabled: e.target.checked }))
                  }
                  className="accent-[#FB923C] w-4 h-4 shrink-0"
                />
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label htmlFor="sync-hour" className="block text-xs text-[#9AA3B2]">
                    Heures
                  </label>
                  <select
                    id="sync-hour"
                    value={syncDraft.hour}
                    onChange={(e) =>
                      setSyncDraft((prev) => ({ ...prev, hour: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  >
                    {HOURS_OPTIONS.map((h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')} h
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="sync-minute" className="block text-xs text-[#9AA3B2]">
                    Minutes
                  </label>
                  <select
                    id="sync-minute"
                    value={syncDraft.minute}
                    onChange={(e) =>
                      setSyncDraft((prev) => ({ ...prev, minute: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  >
                    {MINUTES_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {String(m).padStart(2, '0')} min
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1 col-span-2 sm:col-span-1">
                  <label htmlFor="sync-interval" className="block text-xs text-[#9AA3B2]">
                    Intervalle
                  </label>
                  <select
                    id="sync-interval"
                    value={syncDraft.intervalPreset}
                    onChange={(e) =>
                      setSyncDraft((prev) => ({ ...prev, intervalPreset: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  >
                    {INTERVAL_PRESETS.map((preset) => (
                      <option key={preset.value} value={preset.value}>
                        {preset.label}
                      </option>
                    ))}
                    <option value="custom">Personnalisé (h / min)</option>
                  </select>
                </div>
              </div>

              {syncDraft.intervalPreset === 'custom' && (
                <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#090B10] border border-white/[0.06] p-3">
                  <div className="space-y-1">
                    <label htmlFor="sync-custom-hours" className="block text-xs text-[#9AA3B2]">
                      Intervalle (heures)
                    </label>
                    <input
                      id="sync-custom-hours"
                      type="number"
                      min={0}
                      max={720}
                      value={syncDraft.customHours}
                      onChange={(e) =>
                        setSyncDraft((prev) => ({
                          ...prev,
                          customHours: Math.max(0, Math.min(720, Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="sync-custom-minutes" className="block text-xs text-[#9AA3B2]">
                      Intervalle (minutes)
                    </label>
                    <input
                      id="sync-custom-minutes"
                      type="number"
                      min={0}
                      max={59}
                      value={syncDraft.customMinutes}
                      onChange={(e) =>
                        setSyncDraft((prev) => ({
                          ...prev,
                          customMinutes: Math.max(0, Math.min(59, Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                </div>
              )}

              {syncSaveError && (
                <p role="alert" className="text-xs text-[#FCA5A5]">
                  {syncSaveError}
                </p>
              )}
              {syncSaveMsg && (
                <p role="status" className="text-xs text-[#86EFAC]">
                  {syncSaveMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={savingSyncSchedule}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
              >
                {savingSyncSchedule ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FolderSync className="w-3.5 h-3.5" />
                )}
                <span>
                  {savingSyncSchedule
                    ? 'Application...'
                    : 'Appliquer la synchronisation planifiée'}
                </span>
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
