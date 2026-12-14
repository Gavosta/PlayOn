import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Power,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { PlayOnUpdateIcon } from './PlayOnBrand';
import type { UpdateStatus } from '../types/media';
import { compareSemverClient } from '../utils/clientVersion';

interface HostRemoteUpdateCardProps {
  authToken: string | null;
  initialUpdateStatus?: UpdateStatus | null;
  onUpdated?: () => Promise<void> | void;
}

interface ApplyStatusPayload {
  state: 'idle' | 'downloading' | 'installing' | 'up_to_date' | 'manual' | 'error';
  progress: number;
  message: string;
  version: string;
  lastUpdateError?: string;
}

interface HealthBaseline {
  pid?: number;
  startedAt?: number;
  version?: string;
}

export function HostRemoteUpdateCard({
  authToken,
  initialUpdateStatus = null,
  onUpdated,
}: HostRemoteUpdateCardProps) {
  const [status, setStatus] = useState<UpdateStatus | null>(initialUpdateStatus);
  const [checking, setChecking] = useState(false);
  const [phase, setPhase] = useState<
    | 'idle'
    | 'downloading'
    | 'uploading'
    | 'installing'
    | 'reloading'
    | 'done'
    | 'error'
    | 'manual'
  >('idle');
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const didInitCheckRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!initialUpdateStatus) return;
    setStatus((prev) => {
      if (!prev) return initialUpdateStatus;
      return {
        ...initialUpdateStatus,
        hostAppDir: initialUpdateStatus.hostAppDir || prev.hostAppDir,
        hostPlatform: initialUpdateStatus.hostPlatform || prev.hostPlatform,
        canRemoteApply: initialUpdateStatus.canRemoteApply ?? prev.canRemoteApply,
      };
    });
  }, [initialUpdateStatus]);

  const parseJsonText = <T,>(raw: string): T | null => {
    try {
      if (!raw || !raw.trim()) return null;
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  };

  const readHealthBaseline = useCallback(async (): Promise<HealthBaseline> => {
    try {
      const res = await fetch(`/api/health?ts=${Date.now()}`, {
        cache: 'no-store',
        credentials: 'include',
      });
      if (!res.ok) return {};
      const data = (await res.json().catch(() => ({}))) as HealthBaseline;
      return {
        pid: typeof data.pid === 'number' ? data.pid : undefined,
        startedAt: typeof data.startedAt === 'number' ? data.startedAt : undefined,
        version: typeof data.version === 'string' ? data.version : undefined,
      };
    } catch {
      return {};
    }
  }, []);

  const checkUpdates = useCallback(
    async (force = false): Promise<UpdateStatus | null> => {
      setChecking(true);
      try {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch(`/api/updates/check${force ? '?force=1' : ''}`, {
          headers,
          credentials: 'include',
          cache: 'no-store',
        });
        const raw = await res.text();
        const data = parseJsonText<UpdateStatus & { error?: string }>(raw);
        if (res.ok && data && typeof data.currentVersion === 'string') {
          if (mountedRef.current) {
            setStatus(data);
          }
          return data;
        }

        // Fallback to /api/health so the installed Host version is always displayed if reachable
        const healthRes = await fetch(`/api/health?ts=${Date.now()}`, {
          cache: 'no-store',
          credentials: 'include',
        }).catch(() => null);
        const healthJson = healthRes?.ok
          ? ((await healthRes.json().catch(() => null)) as { version?: string; hostOs?: string } | null)
          : null;

        if (mountedRef.current) {
          if (healthJson?.version) {
            setStatus((prev) => ({
              currentVersion: healthJson.version || prev?.currentVersion || '',
              latestVersion: prev?.latestVersion || healthJson.version || '',
              hasUpdate: prev?.hasUpdate || false,
              releaseName: prev?.releaseName || `PlayOn v${healthJson.version}`,
              releaseNotes: prev?.releaseNotes || '',
              publishedAt: prev?.publishedAt || '',
              githubRepo: prev?.githubRepo || 'Gavosta/PlayOn',
              githubReleaseUrl: prev?.githubReleaseUrl || 'https://github.com/Gavosta/PlayOn/releases',
              assets: prev?.assets || [],
              checkedAt: new Date().toISOString(),
              source: prev?.source || 'local',
              hostAppDir: prev?.hostAppDir,
              hostPlatform: prev?.hostPlatform || healthJson.hostOs,
              canRemoteApply: prev?.canRemoteApply,
            }));
          }
          if (force) {
            setPhase('error');
            setProgress(0);
            setMessage(
              data?.error ||
                `Vérification des mises à jour impossible (HTTP ${res.status || 'inconnu'}).`
            );
          }
        }
        return null;
      } catch {
        const healthRes = await fetch(`/api/health?ts=${Date.now()}`, {
          cache: 'no-store',
          credentials: 'include',
        }).catch(() => null);
        const healthJson = healthRes?.ok
          ? ((await healthRes.json().catch(() => null)) as { version?: string; hostOs?: string } | null)
          : null;
        if (mountedRef.current) {
          if (healthJson?.version) {
            setStatus((prev) => ({
              currentVersion: healthJson.version || prev?.currentVersion || '',
              latestVersion: prev?.latestVersion || healthJson.version || '',
              hasUpdate: prev?.hasUpdate || false,
              releaseName: prev?.releaseName || `PlayOn v${healthJson.version}`,
              releaseNotes: prev?.releaseNotes || '',
              publishedAt: prev?.publishedAt || '',
              githubRepo: prev?.githubRepo || 'Gavosta/PlayOn',
              githubReleaseUrl: prev?.githubReleaseUrl || 'https://github.com/Gavosta/PlayOn/releases',
              assets: prev?.assets || [],
              checkedAt: new Date().toISOString(),
              source: prev?.source || 'local',
              hostAppDir: prev?.hostAppDir,
              hostPlatform: prev?.hostPlatform || healthJson.hostOs,
              canRemoteApply: prev?.canRemoteApply,
            }));
          }
          if (force) {
            setPhase('error');
            setProgress(0);
            setMessage('Serveur Host momentanément injoignable lors de la vérification.');
          }
        }
        return null;
      } finally {
        if (mountedRef.current) setChecking(false);
      }
    },
    [authToken]
  );

  useEffect(() => {
    if (didInitCheckRef.current) return;
    didInitCheckRef.current = true;
    void checkUpdates(true);
  }, [checkUpdates]);

  const waitForHostRestart = useCallback(
    async (
      targetVersionLabel: string,
      mode: 'update' | 'restart' = 'update',
      delaySeconds = 0,
      baseline: HealthBaseline = {}
    ) => {
      if (!mountedRef.current) return;
      setPhase('reloading');
      setProgress(100);
      const leadMs = Math.max(0, delaySeconds * 1000);
      setMessage(
        mode === 'restart'
          ? leadMs > 0
            ? `Annonce de ${delaySeconds} secondes diffusée. Redémarrage du serveur Host dans ${delaySeconds} s…`
            : 'Redémarrage du serveur Host en cours… reconnexion automatique...'
          : 'Fermeture de PlayOn et de ses processus, installation dans le profil Windows, puis redémarrage de l’hôte…'
      );

      const verMatch = targetVersionLabel.match(/(\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?)/);
      const cleanTargetVer = verMatch ? verMatch[1] : '';
      const startedAt = Date.now();
      let sawOffline = false;
      let stillSameInstance = false;
      let oldBootStreak = 0;

      if (leadMs > 0) {
        const countdownEnd = startedAt + leadMs;
        while (mountedRef.current && Date.now() < countdownEnd) {
          const remainingSec = Math.max(1, Math.ceil((countdownEnd - Date.now()) / 1000));
          setMessage(
            `Annonce de ${delaySeconds} secondes diffusée. Redémarrage du serveur Host dans ${remainingSec} s…`
          );
          await new Promise((resolve) => setTimeout(resolve, 450));
        }
        if (!mountedRef.current) return;
        setMessage('Redémarrage du serveur Host en cours… reconnexion automatique...');
      }

      await new Promise((resolve) => setTimeout(resolve, 2500));

      const maxWaitMs = mode === 'update' ? 140_000 : 95_000;
      while (mountedRef.current && Date.now() - startedAt < leadMs + maxWaitMs) {
        try {
          const probeCtrl = new AbortController();
          const probeTimer = setTimeout(() => probeCtrl.abort(), 4500);
          try {
            const res = await fetch(`/api/health?ts=${Date.now()}`, {
              cache: 'no-store',
              credentials: 'include',
              signal: probeCtrl.signal,
            });
            if (res.ok) {
              const health = (await res.json()) as {
                version?: string;
                pid?: number;
                startedAt?: number;
                uiReady?: boolean;
              };
              const elapsed = Date.now() - startedAt;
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

              const versionMatched =
                mode === 'restart'
                  ? sawOffline || hasNewBoot || (!hasBaselineIdentity && elapsed > leadMs + 5000)
                  : cleanTargetVer
                    ? health.version === cleanTargetVer &&
                      (baseline.version !== cleanTargetVer || sawOffline || hasNewBoot)
                    : sawOffline || hasNewBoot;

              if (versionMatched && health.uiReady !== false) {
                const uiProbe = await fetch(`/?mode=host&ts=${Date.now()}`, {
                  method: 'HEAD',
                  cache: 'no-store',
                }).catch(() => null);
                if (uiProbe?.ok) {
                  setPhase('done');
                  setMessage(
                    mode === 'restart'
                      ? `Serveur Host redémarré avec succès${health.version ? ` (v${health.version})` : ''}.`
                      : `Mise à jour ${health.version ? `v${health.version}` : targetVersionLabel} appliquée et serveur redémarré.`
                  );
                  await checkUpdates(true);
                  await onUpdated?.();
                  setTimeout(() => {
                    window.location.reload();
                  }, 900);
                  return;
                }
              }

              if (
                mode === 'update' &&
                cleanTargetVer &&
                health.version &&
                health.version !== cleanTargetVer &&
                hasNewBoot
              ) {
                oldBootStreak += 1;
              } else {
                oldBootStreak = 0;
              }

              // Fail early ONLY if a brand-new server process booted repeatedly yet still reports the old version,
              // or after waiting a generous window for Windows Inno Setup (/VERYSILENT) to complete.
              const rebootedIntoOldVersion =
                mode === 'update' &&
                cleanTargetVer &&
                health.version &&
                health.version !== cleanTargetVer &&
                ((sawOffline && oldBootStreak >= 3 && elapsed > 30_000) ||
                  (oldBootStreak >= 5 && elapsed > 45_000));
              const timedOutOnOldVersion =
                mode === 'update' &&
                cleanTargetVer &&
                health.version &&
                health.version !== cleanTargetVer &&
                elapsed > 110_000;

              if (rebootedIntoOldVersion || timedOutOnOldVersion) {
                let errorDetail = '';
                try {
                  const stHeaders: Record<string, string> = {};
                  if (authToken) stHeaders.Authorization = `Bearer ${authToken}`;
                  const stRes = await fetch('/api/updates/apply/status', {
                    headers: stHeaders,
                    credentials: 'include',
                    cache: 'no-store',
                  });
                  if (stRes.ok) {
                    const stJson = (await stRes.json().catch(() => null)) as ApplyStatusPayload | null;
                    if (stJson?.lastUpdateError) {
                      errorDetail = ` (${stJson.lastUpdateError})`;
                    } else if (stJson?.state === 'error' && stJson.message) {
                      errorDetail = ` (${stJson.message})`;
                    }
                  }
                } catch {
                  // Ignore error detail probe failure
                }

                setPhase('error');
                setProgress(0);
                setMessage(
                  `L’hôte répond encore en v${health.version}; la mise à jour v${cleanTargetVer} n’a pas été confirmée${errorDetail}. Vérifiez l’installation sur le PC hôte, puis réessayez.`
                );
                return;
              }
            }
          } finally {
            clearTimeout(probeTimer);
          }
        } catch {
          sawOffline = true;
          stillSameInstance = false;
          oldBootStreak = 0;
        }
        await new Promise((resolve) => setTimeout(resolve, 1400));
      }

      if (mountedRef.current) {
        const isQuickTunnel =
          typeof window !== 'undefined' &&
          window.location.hostname.toLowerCase().endsWith('.trycloudflare.com');
        if (mode === 'restart' && stillSameInstance && !sawOffline) {
          setPhase('error');
          setProgress(0);
          setMessage(
            'Le serveur répond toujours avec la même instance et n’a pas redémarré. Vérifiez les permissions du processus hôte.'
          );
          return;
        }
        setPhase(mode === 'restart' ? 'done' : 'error');
        if (mode === 'update') setProgress(0);
        setMessage(
          isQuickTunnel
            ? 'Opération déclenchée, mais le tunnel HTTPS rapide a peut-être changé d’adresse. Vérifiez PlayOn Host Admin après le redémarrage.'
            : mode === 'restart'
              ? 'Redémarrage envoyé au serveur Host. Rechargez la page si l’interface met quelques secondes à revenir.'
              : 'Impossible de confirmer la mise à jour. Vérifiez que l’installation s’est terminée sur le PC hôte, puis réessayez.'
        );
      }
    },
    [authToken, checkUpdates, onUpdated]
  );

  const handleRestartServer = async () => {
    setPhase('reloading');
    setProgress(40);
    setMessage('Envoi de la commande de redémarrage au serveur Host...');
    const baseline = await readHealthBaseline();

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/host/restart', {
        method: 'POST',
        headers,
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({}),
      });
      const raw = await res.text();
      const payload = parseJsonText<{
        ok?: boolean;
        delaySeconds?: number;
        message?: string;
        error?: string;
      }>(raw);

      if (!res.ok) {
        setPhase('error');
        setProgress(0);
        setMessage(
          payload?.error ||
            payload?.message ||
            (res.status === 404
              ? 'Cette version du serveur Host ne supporte pas encore le redémarrage à distance (HTTP 404). Lancez d’abord la mise à jour.'
              : `Impossible de redémarrer le serveur (HTTP ${res.status}).`)
        );
        return;
      }

      setProgress(100);
      setMessage(payload?.message || 'Redémarrage du serveur Host en cours...');
      await waitForHostRestart(
        status?.currentVersion || '',
        'restart',
        typeof payload?.delaySeconds === 'number' ? payload.delaySeconds : 0,
        baseline
      );
    } catch {
      // Connection dropped immediately while server exited to restart
      await waitForHostRestart(status?.currentVersion || '', 'restart', 0, baseline);
    }
  };

  const handleApplyRemoteRelease = async (allowReinstallCurrent: boolean) => {
    setPhase('downloading');
    setProgress(8);
    setMessage('Vérification de la dernière version disponible sur GitHub...');
    const baseline = await readHealthBaseline();

    const freshStatus = await checkUpdates(true);
    if (!mountedRef.current) return;
    const effectiveStatus = freshStatus || status;
    const effectiveHasUpdate = Boolean(
      effectiveStatus?.hasUpdate ||
        (effectiveStatus?.latestVersion &&
          effectiveStatus?.currentVersion &&
          compareSemverClient(effectiveStatus.latestVersion, effectiveStatus.currentVersion) > 0)
    );

    if (!effectiveHasUpdate && !allowReinstallCurrent) {
      setPhase('done');
      setProgress(100);
      setMessage(
        effectiveStatus?.currentVersion
          ? `Serveur déjà à jour (v${effectiveStatus.currentVersion}). Aucune nouvelle version sur GitHub.`
          : 'Serveur déjà à jour.'
      );
      return;
    }

    const targetVersionToInstall = allowReinstallCurrent
      ? effectiveStatus?.latestVersion || effectiveStatus?.currentVersion
      : effectiveStatus?.latestVersion;

    setProgress(12);
    setMessage(
      allowReinstallCurrent
        ? `Réinstallation de PlayOn Host v${targetVersionToInstall || ''}...`
        : `Préparation de la mise à jour PlayOn Host v${targetVersionToInstall || ''}...`
    );

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      let res: Response | null = null;
      let payload: (ApplyStatusPayload & { error?: string }) | null = null;

      const applyCtrl = new AbortController();
      const applyTimer = setTimeout(() => applyCtrl.abort(), 35_000);
      try {
        res = await fetch('/api/updates/apply', {
          method: 'POST',
          headers,
          credentials: 'include',
          cache: 'no-store',
          signal: applyCtrl.signal,
          body: JSON.stringify({
            force: false,
            allowReinstall: allowReinstallCurrent,
            targetVersion: targetVersionToInstall,
          }),
        });
        const raw = await res.text();
        payload = parseJsonText<ApplyStatusPayload & { error?: string }>(raw);
      } catch {
        const stHeaders: Record<string, string> = {};
        if (authToken) stHeaders.Authorization = `Bearer ${authToken}`;
        const stProbe = await fetch('/api/updates/apply/status', {
          headers: stHeaders,
          credentials: 'include',
          cache: 'no-store',
        }).catch(() => null);
        if (stProbe?.ok) {
          const stJson = parseJsonText<ApplyStatusPayload & { error?: string }>(await stProbe.text());
          if (stJson && (stJson.state === 'downloading' || stJson.state === 'installing')) {
            res = stProbe;
            payload = stJson;
          }
        }
      } finally {
        clearTimeout(applyTimer);
      }

      if (!res) {
        setPhase('error');
        setProgress(0);
        setMessage('Serveur Host momentanément injoignable lors du lancement de la mise à jour.');
        return;
      }

      if (!res.ok) {
        setPhase('error');
        setProgress(0);
        setMessage(
          payload?.error ||
            payload?.message ||
            (res.status === 401 || res.status === 403
              ? 'Session administrateur expirée ou requise. Reconnectez-vous en Admin.'
              : `Impossible de lancer la mise à jour (HTTP ${res.status || 'inconnu'}).`)
        );
        return;
      }

      if (!payload) {
        setPhase('error');
        setProgress(0);
        setMessage(
          `Réponse inattendue du serveur Host (HTTP ${res.status}). Vérifiez que le serveur est bien joignable.`
        );
        return;
      }

      if (payload.state === 'up_to_date') {
        setPhase('done');
        setProgress(100);
        setMessage(payload.message);
        return;
      }

      if (payload.state === 'manual') {
        setPhase('manual');
        setProgress(100);
        setMessage(payload.message);
        return;
      }

      setProgress(payload.progress || 20);
      setMessage(payload.message || 'Téléchargement du paquet Host sur Windows...');

      const pollStart = Date.now();
      let consecutiveErrors = 0;
      let lastKnownProgress = payload.progress || 20;
      while (mountedRef.current && Date.now() - pollStart < 600_000) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const pollCtrl = new AbortController();
        const pollTimer = setTimeout(() => pollCtrl.abort(), 8000);
        try {
          const stHeaders: Record<string, string> = {};
          if (authToken) stHeaders.Authorization = `Bearer ${authToken}`;
          const stRes = await fetch('/api/updates/apply/status', {
            headers: stHeaders,
            credentials: 'include',
            cache: 'no-store',
            signal: pollCtrl.signal,
          });
          if (stRes.status === 401 || stRes.status === 403) {
            setPhase('error');
            setProgress(0);
            setMessage('Session administrateur requise pour suivre la mise à jour.');
            return;
          }
          if (!stRes.ok) {
            consecutiveErrors += 1;
            if ((stRes.status >= 502 && lastKnownProgress >= 85) || consecutiveErrors >= 3) {
              await waitForHostRestart(targetVersionToInstall || '', 'update', 0, baseline);
              return;
            }
            continue;
          }
          const stRaw = await stRes.text();
          const st = parseJsonText<ApplyStatusPayload>(stRaw);
          if (!st) {
            consecutiveErrors += 1;
            if (consecutiveErrors >= 3) {
              await waitForHostRestart(targetVersionToInstall || '', 'update', 0, baseline);
              return;
            }
            continue;
          }
          consecutiveErrors = 0;
          lastKnownProgress = st.progress || lastKnownProgress;
          if (!mountedRef.current) return;
          setProgress(st.progress || 0);
          setMessage(st.message || '');
          if (st.state === 'installing') {
            setPhase('installing');
            await waitForHostRestart(
              st.version || targetVersionToInstall || '',
              'update',
              0,
              baseline
            );
            return;
          }
          if (st.state === 'error') {
            setPhase('error');
            setProgress(0);
            setMessage(
              st.lastUpdateError && !st.message.includes(st.lastUpdateError)
                ? `${st.message} (${st.lastUpdateError})`
                : st.message
            );
            return;
          }
          if (st.state === 'manual') {
            setPhase('manual');
            return;
          }
          if (st.state === 'up_to_date') {
            setPhase('done');
            return;
          }
        } catch {
          consecutiveErrors += 1;
          if (lastKnownProgress >= 85 || consecutiveErrors >= 3) {
            await waitForHostRestart(targetVersionToInstall || '', 'update', 0, baseline);
            return;
          }
        } finally {
          clearTimeout(pollTimer);
        }
      }
    } catch {
      setPhase('error');
      setProgress(0);
      setMessage('Erreur réseau lors du déclenchement de la mise à jour à distance.');
    }
  };

  const handleUploadPackage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.exe') && !lower.endsWith('.zip')) {
      setPhase('error');
      setMessage('Sélectionnez un paquet Windows valide (.exe ou .zip).');
      return;
    }

    setPhase('uploading');
    setProgress(2);
    setMessage(`Envoi de « ${file.name} » vers le serveur Host...`);
    const baseline = await readHealthBaseline();

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/updates/apply-upload?filename=${encodeURIComponent(file.name)}`);
    xhr.withCredentials = true;
    if (authToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
    }
    xhr.setRequestHeader('x-update-filename', file.name);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    xhr.upload.onprogress = (ev) => {
      if (!mountedRef.current || !ev.lengthComputable || ev.total <= 0) return;
      const pct = Math.max(2, Math.min(95, Math.round((ev.loaded / ev.total) * 95)));
      setProgress(pct);
      setMessage(`Transfert du paquet vers Windows Host (${pct}%)...`);
    };

    xhr.onload = () => {
      if (!mountedRef.current) return;
      let parsed: { message?: string; error?: string } = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}') as { message?: string; error?: string };
      } catch {
        // Ignore parse error
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        setPhase('installing');
        setProgress(100);
        setMessage(
          parsed.message ||
            'Paquet reçu. Remplacement silencieux des fichiers et redémarrage du Host...'
        );
        void waitForHostRestart(file.name, 'update', 0, baseline);
      } else {
        setPhase('error');
        setProgress(0);
        setMessage(parsed.error || `Échec de l’envoi du paquet (HTTP ${xhr.status}).`);
      }
    };

    xhr.onerror = () => {
      if (!mountedRef.current) return;
      setPhase('error');
      setProgress(0);
      setMessage('Erreur réseau pendant le transfert du paquet de mise à jour.');
    };

    xhr.send(file);
  };

  const isBusy =
    phase === 'downloading' ||
    phase === 'uploading' ||
    phase === 'installing' ||
    phase === 'reloading';
  const hasUpdate = Boolean(status?.hasUpdate);
  const currentVersionLabel = status?.currentVersion ? `v${status.currentVersion}` : 'v—';
  const latestVersionLabel = status?.latestVersion ? `v${status.latestVersion}` : 'v—';
  const hostAsset = status?.assets?.find(
    (a) => /host-admin-setup.*\.exe$/i.test(a.name) || (/host/i.test(a.name) && /\.exe$/i.test(a.name))
  );
  const hostPlatformLabel =
    status?.hostPlatform === 'win32'
      ? 'Windows'
      : status?.hostPlatform === 'darwin'
        ? 'macOS'
        : status?.hostPlatform === 'linux'
          ? 'Linux'
          : status?.hostPlatform || 'Host';
  const isNonWindowsHost = Boolean(
    status?.hostPlatform && status.hostPlatform !== 'win32' && !status.canRemoteApply
  );
  const latestStatusSuffix = !status
    ? checking
      ? ' · Vérification...'
      : ' · Non vérifié'
    : hasUpdate
      ? ' · Nouvelle version'
      : ' · À jour';

  return (
    <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <span className="p-2 rounded-xl bg-[#FB923C]/15 border border-[#FB923C]/25 shrink-0">
            <PlayOnUpdateIcon className="w-6 h-6" highlighted={hasUpdate} />
          </span>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-[#F4F5F7]">
              Mise à jour à distance &amp; redémarrage Host
            </h2>
            <p className="text-xs text-[#9AA3B2] mt-1">
              Ferme proprement toutes les fenêtres PlayOn, le gestionnaire Host et les processus d’arrière-plan en mode Administrateur, applique les mises à jour silencieusement sans confirmation sur le PC et redémarre le serveur, tout en conservant vos médias, dossiers, comptes et <code className="font-mono">.env</code>.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={checking || isBusy}
          onClick={() => void checkUpdates(true)}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/60 cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          <span>Vérifier</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl bg-[#090B10] border border-white/[0.06] px-3.5 py-2.5">
          <p className="text-[11px] text-[#9AA3B2]">Version installée (Host)</p>
          <p className="text-sm font-semibold font-mono tabular-nums text-[#F4F5F7] mt-0.5">
            {currentVersionLabel}
          </p>
        </div>

        <div className="rounded-xl bg-[#090B10] border border-white/[0.06] px-3.5 py-2.5">
          <p className="text-[11px] text-[#9AA3B2]">Dernière version disponible</p>
          <p
            className={`text-sm font-semibold font-mono tabular-nums mt-0.5 ${
              hasUpdate ? 'text-[#22C55E]' : 'text-[#F4F5F7]'
            }`}
          >
            {latestVersionLabel}
            {latestStatusSuffix}
          </p>
        </div>

        <div className="rounded-xl bg-[#090B10] border border-white/[0.06] px-3.5 py-2.5">
          <p className="text-[11px] text-[#9AA3B2]">
            Dossier cible · {hostPlatformLabel}
          </p>
          <p className="text-xs font-mono text-[#FDBA74] truncate mt-0.5" title={status?.hostAppDir || ''}>
            {status?.hostAppDir || 'Dossier courant du serveur Host'}
          </p>
        </div>
      </div>

      {phase !== 'idle' && (
        <div
          className={`rounded-xl border p-4 space-y-2.5 ${
            phase === 'error'
              ? 'bg-[#EF4444]/10 border-[#EF4444]/30'
              : phase === 'done'
                ? 'bg-[#22C55E]/10 border-[#22C55E]/30'
                : phase === 'manual'
                  ? 'bg-[#FB923C]/10 border-[#FB923C]/30'
                  : 'bg-[#090B10] border-white/[0.08]'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#F4F5F7] min-w-0">
              {isBusy && <Loader2 className="w-4 h-4 text-[#FB923C] animate-spin shrink-0" />}
              {phase === 'done' && (
                <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
              )}
              <span className="break-words">{message}</span>
            </div>
            {isBusy && (
              <span className="text-xs font-mono tabular-nums text-[#FDBA74] shrink-0">
                {progress}%
              </span>
            )}
          </div>
          {isBusy && (
            <div className="w-full h-2 rounded-md bg-[#11151E] overflow-hidden">
              <div
                className="h-full playon-gradient-bar transition-all duration-300"
                style={{ width: `${Math.max(4, Math.min(100, progress))}%` }}
              />
            </div>
          )}
          {phase === 'manual' && (hostAsset || status?.githubReleaseUrl) && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {hostAsset && (
                <a
                  href={`/api/updates/download-asset?name=${encodeURIComponent(hostAsset.name)}`}
                  download={hostAsset.name}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-lg playon-btn-primary text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Télécharger {hostAsset.name}</span>
                </a>
              )}
              {status?.githubReleaseUrl && (
                <a
                  href={status.githubReleaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/60"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#FB923C]" />
                  <span>Ouvrir la release GitHub</span>
                </a>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {isNonWindowsHost && hostAsset ? (
          <a
            href={`/api/updates/download-asset?name=${encodeURIComponent(hostAsset.name)}`}
            download={hostAsset.name}
            className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2.5 rounded-xl playon-btn-primary text-xs font-semibold"
          >
            <span className="p-1 rounded-lg bg-[#090B10] inline-flex items-center justify-center shrink-0">
              <Download className="w-3.5 h-3.5 text-[#FB923C]" />
            </span>
            <span>
              Télécharger l’installateur Windows ({status?.latestVersion ? `v${status.latestVersion}` : hostAsset.name})
            </span>
          </a>
        ) : (
          <>
            <button
              type="button"
              disabled={isBusy || checking}
              onClick={() => void handleApplyRemoteRelease(false)}
              className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2.5 rounded-xl playon-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <span className="p-1 rounded-lg bg-[#090B10] inline-flex items-center justify-center shrink-0">
                <PlayOnUpdateIcon className="w-4 h-4" highlighted={hasUpdate} />
              </span>
              <span>
                {hasUpdate
                  ? `Mettre à jour et redémarrer (v${status?.latestVersion})`
                  : 'Vérifier et mettre à jour'}
              </span>
            </button>
            {!hasUpdate && status?.currentVersion && (
              <button
                type="button"
                disabled={isBusy || checking}
                onClick={() => void handleApplyRemoteRelease(true)}
                className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-xs font-semibold text-[#F4F5F7] hover:border-[#FB923C]/60 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>Réinstaller v{status.currentVersion}</span>
              </button>
            )}
          </>
        )}

        <button
          type="button"
          disabled={isBusy}
          onClick={() => void handleRestartServer()}
          className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-xs font-semibold text-[#F4F5F7] hover:border-[#FB923C]/60 cursor-pointer disabled:opacity-50"
        >
          <Power className="w-4 h-4 text-[#FB923C]" />
          <span>Redémarrer le serveur</span>
        </button>

        <input
          ref={fileInputRef}
          name="host-update-package"
          type="file"
          accept=".exe,.zip"
          onChange={(e) => {
            void handleUploadPackage(e);
          }}
          className="hidden"
        />
        <button
          hidden
          type="button"
          disabled={isBusy}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-xs font-semibold text-[#F4F5F7] hover:border-[#FB923C]/60 cursor-pointer disabled:opacity-50"
        >
          <Upload className="w-4 h-4 text-[#FB923C]" />
          <span>Envoyer un paquet (.exe / .zip)</span>
        </button>
      </div>
    </div>
  );
}
