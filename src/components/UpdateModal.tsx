import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { UpdateAssetInfo, UpdateStatus } from '../types/media';
import {
  compareSemverClient,
  getInstalledClientAppInfo,
  type PlayOnNativeBridgeInfo,
} from '../utils/clientVersion';
import { isIOSDevice, isMacDesktopDevice } from '../utils/device';

type WindowWithPlayOnNative = Window & {
  PlayOnNative?: PlayOnNativeBridgeInfo;
};

interface UpdateApplyStatusResponse {
  state: 'idle' | 'downloading' | 'installing' | 'up_to_date' | 'manual' | 'error';
  progress: number;
  message: string;
  version: string;
  lastUpdateError?: string;
}

interface UpdateModalProps {
  open: boolean;
  updateStatus: UpdateStatus | null;
  isAdmin?: boolean;
  authToken?: string | null;
  appMode?: 'standard' | 'host' | 'client' | 'tv';
  onClose: () => void;
  onRefreshCheck: () => Promise<void>;
  onOpenDownloads?: () => void;
}

export function UpdateModal({
  open,
  updateStatus,
  isAdmin = false,
  authToken = null,
  appMode = 'standard',
  onClose,
  onRefreshCheck,
  onOpenDownloads,
}: UpdateModalProps) {
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyPhase, setApplyPhase] = useState<
    'idle' | 'downloading' | 'installing' | 'reloading' | 'done' | 'error'
  >('idle');
  const [applyProgress, setApplyProgress] = useState(0);
  const [applyMessage, setApplyMessage] = useState('');
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [guideDevice, setGuideDevice] = useState<
    'windows-host' | 'windows-player' | 'macos' | 'android' | 'ios' | 'firetv' | 'samsung-tv'
  >('windows-player');

  useEffect(() => {
    const onNativeProgress = (event: Event) => {
      const custom = event as CustomEvent<{
        status?: string;
        progress?: number;
        message?: string;
      }>;
      const detail = custom.detail || {};
      const st = detail.status || 'downloading';
      if (typeof detail.progress === 'number') {
        setApplyProgress(Math.max(0, Math.min(100, detail.progress)));
      }
      if (detail.message) {
        setApplyMessage(detail.message);
      }
      if (st === 'error') {
        setApplying(false);
        setApplyPhase('error');
      } else if (st === 'external' || st === 'done' || st === 'installed') {
        setApplying(false);
        setApplyPhase('done');
      } else if (st === 'installing' || st === 'permission') {
        setApplying(true);
        setApplyPhase('installing');
      } else {
        setApplying(true);
        setApplyPhase('downloading');
      }
    };

    window.addEventListener('playon-native-update-progress', onNativeProgress);
    return () => {
      window.removeEventListener('playon-native-update-progress', onNativeProgress);
    };
  }, []);

  const prevOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      prevOpenRef.current = false;
      setApplyPhase('idle');
      setApplyProgress(0);
      setApplyMessage('');
      setApplying(false);
      return;
    }
    if (!prevOpenRef.current) {
      prevOpenRef.current = true;
      onRefreshCheck().catch(() => {});
    }
  }, [open, onRefreshCheck]);

  if (!open) return null;

  const nativeBridge =
    typeof window !== 'undefined' ? (window as WindowWithPlayOnNative).PlayOnNative : undefined;
  const installedClientInfo = getInstalledClientAppInfo({ appMode });
  const isNativeApkBridge = installedClientInfo.isNativeApkBridge;
  const hasNativeUpdateBridge = installedClientInfo.hasNativeUpdateBridge;
  const nativePlatform = installedClientInfo.nativePlatform;
  const installedClientVersion = installedClientInfo.installedClientVersion;
  const nativeAppVersion = installedClientVersion;

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform || '' : '';
  const maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0;
  const isTvDevice = installedClientInfo.isTvClient;
  const isAndroidDevice = /Android/i.test(ua);
  const isIOS = isIOSDevice(ua, platform, maxTouchPoints, nativePlatform);
  const isMacDesktop = isMacDesktopDevice(ua, platform, maxTouchPoints);
  const isHostApp = appMode === 'host';
  const isWindowsDesktop = /Windows/i.test(ua);
  const isLocalHostMachine =
    typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(window.location.hostname);
  const isHostServerTarget =
    isHostApp ||
    (isWindowsDesktop &&
      appMode !== 'client' &&
      !installedClientInfo.isWindowsPlayerClient &&
      (isAdmin || isLocalHostMachine));

  const serverVersion = updateStatus?.currentVersion || '1.1.159';
  const latestVersion = updateStatus?.latestVersion || serverVersion;
  const currentVersion = installedClientVersion || serverVersion;
  const clientAppHasUpdate = Boolean(
    installedClientVersion && compareSemverClient(latestVersion, installedClientVersion) > 0
  );
  const serverHasUpdate = Boolean(updateStatus?.hasUpdate);
  const hasUpdate = installedClientVersion ? clientAppHasUpdate : serverHasUpdate;
  const assets = updateStatus?.assets || [];

  const pickPlatformAsset = (assetList: UpdateAssetInfo[] = assets): UpdateAssetInfo | null => {
    if (assetList.length === 0) return null;
    if (isNativeApkBridge || isAndroidDevice) {
      if (isTvDevice) {
        return (
          assetList.find((a) => /firestick.*\.apk$/i.test(a.name)) ||
          assetList.find((a) => /tv.*\.apk$/i.test(a.name)) ||
          assetList.find((a) => /\.apk$/i.test(a.name)) ||
          null
        );
      }
      return (
        assetList.find((a) => /android-mobile\.apk$/i.test(a.name)) ||
        assetList.find((a) => /\.apk$/i.test(a.name) && !/firestick/i.test(a.name)) ||
        assetList.find((a) => /\.apk$/i.test(a.name)) ||
        null
      );
    }
    if (isMacDesktop) {
      return (
        assetList.find((a) => /macos.*\.dmg$/i.test(a.name)) ||
        assetList.find((a) => /\.dmg$/i.test(a.name)) ||
        null
      );
    }
    if (isHostServerTarget) {
      return (
        assetList.find((a) => /host-admin-setup.*\.exe$/i.test(a.name)) ||
        assetList.find((a) => /host.*\.exe$/i.test(a.name)) ||
        null
      );
    }
    if (isWindowsDesktop) {
      return (
        assetList.find((a) => /player-setup.*\.exe$/i.test(a.name)) ||
        assetList.find((a) => /player.*\.exe$/i.test(a.name)) ||
        null
      );
    }
    return null;
  };

  const buildSafeDownloadHref = (asset: UpdateAssetInfo) =>
    isNativeApkBridge
      ? asset.downloadUrl
      : `/api/updates/download-asset?name=${encodeURIComponent(asset.name)}`;

  const targetAsset = pickPlatformAsset(assets);

  const handleForceCheck = async () => {
    setChecking(true);
    try {
      await onRefreshCheck();
    } finally {
      setChecking(false);
    }
  };

  const readServerHealthBaseline = async (): Promise<{
    version?: string;
    pid?: number;
    startedAt?: number;
  }> => {
    try {
      const res = await fetch(`/api/health?ts=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        return (await res.json()) as { version?: string; pid?: number; startedAt?: number };
      }
    } catch {
      // Ignore baseline probe failure
    }
    return {};
  };

  const waitForServerRestartAndReload = async (
    baseline: { version?: string; pid?: number; startedAt?: number } = {},
    targetVersion = latestVersion
  ) => {
    setApplyPhase('reloading');
    setApplyProgress(100);
    setApplyMessage(
      'Finalisation de l’installation et redémarrage automatique du serveur (vos données sont intactes)...'
    );

    const startedAt = Date.now();
    let sawOffline = false;
    let oldBootStreak = 0;
    const cleanTargetVer = (targetVersion || '').replace(/^v/i, '');
    // Wait briefly so the old process stops cleanly before probing health
    await new Promise((resolve) => setTimeout(resolve, 2500));

    while (Date.now() - startedAt < 140_000) {
      try {
        const res = await fetch(`/api/health?ts=${Date.now()}`, { cache: 'no-store' });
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
          const versionMatched = cleanTargetVer
            ? health.version === cleanTargetVer &&
              (baseline.version !== cleanTargetVer || sawOffline || hasNewBoot)
            : sawOffline || hasNewBoot;

          if (versionMatched && health.uiReady !== false) {
            const uiProbe = await fetch(`/?mode=host&ts=${Date.now()}`, {
              method: 'HEAD',
              cache: 'no-store',
            }).catch(() => null);
            if (uiProbe?.ok) {
              setApplyPhase('done');
              setApplyMessage(
                `Mise à jour v${health.version || cleanTargetVer || latestVersion} installée. Rechargement de PlayOn...`
              );
              await purgeClientCaches();
              setTimeout(() => {
                window.location.reload();
              }, 500);
              return;
            }
          }

          if (
            cleanTargetVer &&
            health.version &&
            health.version !== cleanTargetVer &&
            hasNewBoot
          ) {
            oldBootStreak += 1;
          } else {
            oldBootStreak = 0;
          }

          const rebootedIntoOldVersion =
            Boolean(cleanTargetVer && health.version && health.version !== cleanTargetVer) &&
            ((sawOffline && oldBootStreak >= 3 && elapsed > 30_000) ||
              (oldBootStreak >= 5 && elapsed > 45_000));
          const timedOutOnOldVersion =
            Boolean(cleanTargetVer && health.version && health.version !== cleanTargetVer) &&
            elapsed > 110_000;

          if (rebootedIntoOldVersion || timedOutOnOldVersion) {
            let errorDetail = '';
            try {
              const stHeaders: Record<string, string> = {};
              if (authToken) stHeaders.Authorization = `Bearer ${authToken}`;
              const stRes = await fetch('/api/updates/apply/status', {
                headers: stHeaders,
                cache: 'no-store',
              });
              if (stRes.ok) {
                const stJson = await parseJsonSafe<UpdateApplyStatusResponse>(stRes);
                if (stJson?.lastUpdateError) {
                  errorDetail = ` (${stJson.lastUpdateError})`;
                } else if (stJson?.state === 'error' && stJson.message) {
                  errorDetail = ` (${stJson.message})`;
                }
              }
            } catch {
              // Ignore error detail probe failure
            }

            setApplying(false);
            setApplyPhase('error');
            setApplyProgress(0);
            setApplyMessage(
              `Le serveur hôte répond encore en v${health.version} au lieu de v${cleanTargetVer}${errorDetail}. Téléchargez directement l’installateur ci-dessous ou réessayez.`
            );
            return;
          }
        } else {
          sawOffline = true;
        }
      } catch {
        sawOffline = true;
        oldBootStreak = 0;
      }
      await new Promise((resolve) => setTimeout(resolve, 1300));
    }

    setApplying(false);
    setApplyPhase('done');
    setApplyMessage(
      'Installation terminée. Cliquez sur « Vérifier » ou rechargez la page si nécessaire.'
    );
  };

  const purgeClientCaches = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
      }
    } catch {
      // Ignore
    }
  };

  const applyPwaInAppRefresh = async (): Promise<boolean> => {
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update().catch(() => {});
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            await new Promise((resolve) => setTimeout(resolve, 400));
            await purgeClientCaches();
            window.location.reload();
            return true;
          }
        }
      }
      return false;
    } catch {
      return false;
    }
  };

  const parseJsonSafe = async <T,>(res: Response): Promise<T | null> => {
    try {
      const raw = await res.text();
      if (!raw || !raw.trim()) return null;
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  };

  const isServerReachable = async (): Promise<boolean> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(`/api/health?ts=${Date.now()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };

  const triggerAssetDownload = (asset: UpdateAssetInfo) => {
    const href = buildSafeDownloadHref(asset);
    const link = document.createElement('a');
    link.href = href;
    link.download = asset.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleApplyDirectUpdate = async () => {
    setApplying(true);
    setApplyPhase('downloading');
    setApplyProgress(5);
    setApplyMessage('Vérification de la dernière version disponible sur GitHub...');

    let liveStatus: UpdateStatus | null = updateStatus;
    try {
      const checkCtrl = new AbortController();
      const checkTimer = setTimeout(() => checkCtrl.abort(), 8000);
      try {
        const checkRes = await fetch('/api/updates/check?force=1', {
          cache: 'no-store',
          signal: checkCtrl.signal,
        });
        if (checkRes.ok) {
          const parsedCheck = await parseJsonSafe<UpdateStatus>(checkRes);
          if (parsedCheck) liveStatus = parsedCheck;
        }
      } finally {
        clearTimeout(checkTimer);
      }
      onRefreshCheck().catch(() => {});
    } catch {
      // Continue with existing status if check failed
    }

    const liveLatestVersion = liveStatus?.latestVersion || latestVersion;
    const liveClientHasUpdate = Boolean(
      installedClientVersion && compareSemverClient(liveLatestVersion, installedClientVersion) > 0
    );
    const liveHasUpdate = installedClientVersion
      ? liveClientHasUpdate
      : Boolean(liveStatus?.hasUpdate);
    const liveAssets = liveStatus?.assets || assets;
    const liveTargetAsset = pickPlatformAsset(liveAssets) || targetAsset;

    setApplyProgress(12);
    setApplyMessage(
      `Préparation de la mise à jour v${liveLatestVersion} (vos données restent intactes)...`
    );

    // 1. Direct in-app updater (Android Mobile, Amazon Fire TV, Windows Player, iOS)
    if (isIOS) {
      if (nativeAppVersion && !liveClientHasUpdate && nativeBridge?.installUpdate) {
        setApplying(false);
        setApplyPhase('done');
        setApplyProgress(100);
        setApplyMessage(`PlayOn iOS est déjà à jour (v${nativeAppVersion}).`);
        return;
      }
      if (nativeBridge?.installUpdate) {
        const started = nativeBridge.installUpdate('', liveLatestVersion);
        if (started) {
          setApplyProgress(60);
          setApplyMessage(`Mise à jour OTA iOS v${liveLatestVersion} en cours...`);
          return;
        }
      }
      await purgeClientCaches();
      const swReloaded = await applyPwaInAppRefresh();
      if (!swReloaded) {
        setApplyPhase('reloading');
        setApplyProgress(100);
        setApplyMessage(`Application WebClip iOS v${liveLatestVersion} synchronisée. Rechargement...`);
        setTimeout(() => {
          window.location.reload();
        }, 450);
      }
      return;
    }

    if (hasNativeUpdateBridge && (isNativeApkBridge || installedClientInfo.isWindowsPlayerClient)) {
      if (nativeAppVersion && !liveClientHasUpdate) {
        setApplying(false);
        setApplyPhase('done');
        setApplyProgress(100);
        setApplyMessage(
          `Votre application ${
            installedClientInfo.isWindowsPlayerClient
              ? 'Windows Player'
              : isTvDevice
                ? 'TV'
                : 'Android'
          } est déjà à jour (v${nativeAppVersion}).`
        );
        return;
      }
      if (!liveTargetAsset?.downloadUrl) {
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage(
          `Aucun installeur trouvé pour v${liveLatestVersion}. Vérifiez les mises à jour dans quelques instants.`
        );
        return;
      }
      const started = nativeBridge?.installUpdate?.(liveTargetAsset.downloadUrl, liveLatestVersion);
      if (started) {
        setApplyProgress(15);
        setApplyMessage(
          `Téléchargement et installation directe de PlayOn v${liveLatestVersion} dans l’application...`
        );
        return;
      }
      if (isNativeApkBridge && nativeBridge?.openDownloadUrl) {
        const opened = nativeBridge.openDownloadUrl(liveTargetAsset.downloadUrl);
        if (opened) {
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement de ${liveTargetAsset.name} lancé. Ouvrez le fichier téléchargé pour installer v${liveLatestVersion} (données conservées).`
          );
          return;
        }
      }
      setApplying(false);
      setApplyPhase('error');
      setApplyMessage('Impossible de démarrer la mise à jour directe. Utilisez le lien direct ci-dessous.');
      return;
    }

    // 2. Host Windows / Admin Server direct silent installer via backend
    if (isHostServerTarget) {
      if (!isAdmin) {
        if (liveTargetAsset) {
          triggerAssetDownload(liveTargetAsset);
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement de ${liveTargetAsset.name} lancé (mise à jour sur place de PlayOn Host Admin). Ouvrez-le pour installer v${liveLatestVersion}, ou connectez-vous en Admin pour l’installation silencieuse.`
          );
        } else {
          setApplying(false);
          setApplyPhase('error');
          setApplyMessage(
            'Connectez-vous en tant qu’administrateur Hôte pour lancer l’installation automatique de PlayOn Host Admin.'
          );
        }
        return;
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const healthBaseline = await readServerHealthBaseline();

      let applyRes: Response | null = null;
      let initial: UpdateApplyStatusResponse | null = null;

      for (let attempt = 0; attempt < 2; attempt++) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          const candidateRes = await fetch('/api/updates/apply', {
            method: 'POST',
            headers,
            cache: 'no-store',
            signal: ctrl.signal,
            body: JSON.stringify({
              force: false,
              allowReinstall: false,
              targetVersion: liveLatestVersion,
              targetAssetName: liveTargetAsset?.name,
            }),
          });
          applyRes = candidateRes;
          if (candidateRes.status === 401 || candidateRes.status === 403) {
            break;
          }
          initial = await parseJsonSafe<UpdateApplyStatusResponse>(candidateRes);
          if (initial || (candidateRes.status < 500 && candidateRes.status !== 404)) {
            break;
          }
        } catch {
          applyRes = null;
          initial = null;
        } finally {
          clearTimeout(timer);
        }
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 650));
        }
      }

      if (applyRes && (applyRes.status === 401 || applyRes.status === 403)) {
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage(
          'Connectez-vous en tant qu’administrateur Hôte pour appliquer la mise à jour serveur.'
        );
        return;
      }

      if (!applyRes || !initial) {
        const reachable = await isServerReachable();
        if (reachable && liveTargetAsset?.downloadUrl) {
          triggerAssetDownload(liveTargetAsset);
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement direct de ${liveTargetAsset.name} lancé (serveur connecté). Ouvrez le fichier téléchargé pour installer v${liveLatestVersion} sans perte de données.`
          );
          return;
        }
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage(
          reachable
            ? `Impossible de démarrer l’installation automatique (HTTP ${applyRes?.status || 'invalide'}). Utilisez le lien de téléchargement direct ci-dessous.`
            : 'Le serveur hôte est momentanément injoignable. Vérifiez qu’il est démarré ou utilisez le téléchargement direct ci-dessous.'
        );
        return;
      }

      setApplyProgress(initial.progress || 15);
      setApplyMessage(initial.message || 'Téléchargement en cours...');

      if (initial.state === 'manual') {
        if (liveTargetAsset?.downloadUrl && (isWindowsDesktop || isMacDesktop || isAndroidDevice)) {
          triggerAssetDownload(liveTargetAsset);
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement de ${liveTargetAsset.name} lancé. Ouvrez le fichier téléchargé pour mettre à jour PlayOn v${liveLatestVersion} sans perte de données.`
          );
          return;
        }
        const reloaded = await applyPwaInAppRefresh();
        if (!reloaded) {
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            initial.message || `PlayOn v${currentVersion} est synchronisé.`
          );
        }
        return;
      }

      if (initial.state === 'up_to_date') {
        const reloaded = await applyPwaInAppRefresh();
        if (!reloaded) {
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            initial.message || `PlayOn Host Admin v${currentVersion} est à jour. Aucune donnée modifiée.`
          );
        }
        return;
      }

      if (!applyRes.ok || initial.state === 'error') {
        if (liveTargetAsset?.downloadUrl && applyRes.status >= 500) {
          triggerAssetDownload(liveTargetAsset);
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement direct de ${liveTargetAsset.name} lancé pour installer v${liveLatestVersion}.`
          );
          return;
        }
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage(initial.message || 'Échec du téléchargement de la mise à jour.');
        return;
      }

      // Poll /api/updates/apply/status resiliently until installing or server restarts
      let consecutiveFailures = 0;
      let lastKnownProgress = initial.progress || 15;
      while (true) {
        await new Promise((resolve) => setTimeout(resolve, 850));
        try {
          const pollHeaders: Record<string, string> = {};
          if (authToken) pollHeaders.Authorization = `Bearer ${authToken}`;
          const statusRes = await fetch('/api/updates/apply/status', {
            headers: pollHeaders,
            cache: 'no-store',
          });
          const statusJson = statusRes.ok
            ? await parseJsonSafe<UpdateApplyStatusResponse>(statusRes)
            : null;
          if (!statusRes.ok || !statusJson) {
            consecutiveFailures += 1;
            const stillUp = lastKnownProgress < 85 ? await isServerReachable() : false;
            if (!stillUp && (lastKnownProgress >= 85 || consecutiveFailures >= 4)) {
              await waitForServerRestartAndReload(healthBaseline, liveLatestVersion);
              return;
            }
            if (consecutiveFailures >= 6) {
              setApplying(false);
              setApplyPhase('error');
              setApplyMessage(
                'Suivi de mise à jour interrompu. Utilisez le lien de téléchargement direct ci-dessous.'
              );
              return;
            }
            continue;
          }

          consecutiveFailures = 0;
          lastKnownProgress = statusJson.progress || lastKnownProgress;
          setApplyProgress(statusJson.progress || 50);
          setApplyMessage(statusJson.message || 'Mise à jour en cours...');

          if (statusJson.state === 'installing') {
            await waitForServerRestartAndReload(healthBaseline, statusJson.version || liveLatestVersion);
            return;
          }
          if (statusJson.state === 'error') {
            setApplying(false);
            setApplyPhase('error');
            setApplyMessage(statusJson.message || 'Échec de l’installation de la mise à jour.');
            return;
          }
          if (statusJson.state === 'up_to_date') {
            setApplying(false);
            setApplyPhase('done');
            setApplyProgress(100);
            return;
          }
        } catch {
          consecutiveFailures += 1;
          const stillUp = lastKnownProgress < 85 ? await isServerReachable() : false;
          if (!stillUp && (lastKnownProgress >= 85 || consecutiveFailures >= 3)) {
            await waitForServerRestartAndReload(healthBaseline, liveLatestVersion);
            return;
          }
          if (consecutiveFailures >= 6) {
            setApplying(false);
            setApplyPhase('error');
            setApplyMessage(
              'Le serveur n’a pas répondu pendant le suivi. Utilisez le téléchargement direct ci-dessous.'
            );
            return;
          }
        }
      }
    }

    // 3. Web / PWA, Android browser, macOS & Windows Player Client: same-origin download + instructions
    try {
      if (installedClientInfo.isWindowsPlayerClient && !liveHasUpdate) {
        setApplying(false);
        setApplyPhase('done');
        setApplyProgress(100);
        setApplyMessage(
          `PlayOn Player Windows est déjà à jour (v${installedClientVersion}).`
        );
        return;
      }

      const shouldDownloadBinary = Boolean(
        liveTargetAsset?.downloadUrl &&
          ((isWindowsDesktop && liveHasUpdate) ||
            (isMacDesktop && liveHasUpdate) ||
            (isAndroidDevice && liveHasUpdate))
      );
      if (shouldDownloadBinary && liveTargetAsset) {
        setApplyProgress(85);
        setApplyMessage(
          `Téléchargement de ${liveTargetAsset.name} en cours...`
        );
        const link = document.createElement('a');
        link.href = buildSafeDownloadHref(liveTargetAsset);
        link.download = liveTargetAsset.name;
        document.body.appendChild(link);
        link.click();
        link.remove();

        setApplying(false);
        setApplyPhase('done');
        setApplyProgress(100);
        setApplyMessage(
          `Téléchargement de ${liveTargetAsset.name} lancé. Ouvrez le fichier téléchargé pour mettre à jour PlayOn v${liveLatestVersion} sans créer de doublon ni perdre vos données.`
        );
        return;
      }

      const swReloaded = await applyPwaInAppRefresh();
      if (!swReloaded) {
        setApplying(false);
        setApplyPhase('done');
        setApplyProgress(100);
        setApplyMessage(
          liveHasUpdate
            ? `Nouvelle version v${liveLatestVersion} disponible ci-dessous.`
            : `PlayOn v${currentVersion} est déjà à jour et synchronisé avec vos données existantes.`
        );
      }
    } catch {
      setApplying(false);
      setApplyPhase('error');
      setApplyMessage('Impossible d’appliquer la mise à jour locale.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Mises à jour directes PlayOn"
    >
      <div className="w-full max-w-lg max-h-[92dvh] overflow-y-auto playon-scroll bg-[#11151E] border border-white/10 rounded-2xl my-auto shadow-2xl">
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            {hasUpdate ? (
              <Sparkles className="w-5 h-5 text-[#FB923C]" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-[#22C55E]" />
            )}
            <div>
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                {hasUpdate ? `Mise à jour v${latestVersion} prête` : 'Mises à jour PlayOn'}
              </h2>
              <p className="text-xs text-[#9AA3B2]">
                Mise à jour directe dans l’application, sans ouvrir de navigateur externe
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={applying}
            onClick={onClose}
            aria-label="Fermer"
            className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <p className="text-xs text-[#9AA3B2]">
                {installedClientVersion ? 'Application installée' : 'Version installée'}
              </p>
              <p className="text-base font-mono font-semibold tabular-nums text-[#F4F5F7]">
                v{currentVersion}
              </p>
              {installedClientVersion && installedClientVersion !== serverVersion && (
                <p className="text-[11px] font-mono text-[#9AA3B2] mt-0.5">
                  Serveur hôte : v{serverVersion}
                  {serverHasUpdate ? ` (v${latestVersion} sur PC hôte)` : ''}
                </p>
              )}
            </div>
            <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <p className="text-xs text-[#9AA3B2]">Dernière version</p>
              <p
                className={`text-base font-mono font-semibold tabular-nums ${
                  hasUpdate ? 'text-[#FB923C]' : 'text-[#22C55E]'
                }`}
              >
                v{latestVersion}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#090B10] border border-[#22C55E]/25">
            <ShieldCheck className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
            <p className="text-xs text-[#D1D5DB] leading-relaxed">
              <strong className="text-[#F4F5F7]">Aucune perte de données :</strong> vos films, séries, comptes, réglages et positions de lecture sont conservés automatiquement pendant et après l’installation.
            </p>
          </div>

          {applyPhase !== 'idle' && (
            <div
              className={`p-3.5 rounded-xl border space-y-2 ${
                applyPhase === 'error'
                  ? 'bg-[#EF4444]/10 border-[#EF4444]/35'
                  : 'bg-[#090B10] border-[#FB923C]/35'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#F4F5F7] flex items-center gap-2">
                  {(applying || applyPhase === 'reloading') && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FB923C]" />
                  )}
                  <span>{applyMessage || 'Mise à jour en cours...'}</span>
                </span>
                <span className="font-mono tabular-nums text-[#FDBA74] shrink-0">
                  {applyProgress}%
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    applyPhase === 'error' ? 'bg-[#EF4444]' : 'playon-gradient-bar'
                  }`}
                  style={{ width: `${applyProgress}%` }}
                />
              </div>
              {targetAsset?.downloadUrl && (applyPhase === 'error' || applyPhase === 'installing' || (isNativeApkBridge && applyPhase === 'done')) && (
                <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                  <a
                    href={buildSafeDownloadHref(targetAsset)}
                    download={targetAsset.name}
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#FB923C] hover:underline"
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    <span>Télécharger directement {targetAsset.name}</span>
                  </a>
                </div>
              )}
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-1.5 max-h-40 overflow-y-auto playon-scroll">
            <p className="text-xs font-semibold text-[#F4F5F7]">
              Détails de la mise à jour · {updateStatus?.releaseName || `PlayOn v${latestVersion}`}
            </p>
            <p className="text-xs text-[#9AA3B2] whitespace-pre-line leading-relaxed">
              {updateStatus?.releaseNotes ||
                'Cette mise à jour inclut les dernières améliorations du serveur Hôte et des lecteurs clients tout en conservant vos médias, comptes et historiques.'}
            </p>
          </div>

          <div className="rounded-xl bg-[#090B10] border border-white/[0.06] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowInstallGuide((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-[#FDBA74] hover:bg-white/[0.02] cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5" />
                <span>Comment installer selon votre appareil</span>
              </span>
              {showInstallGuide ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            {showInstallGuide && (
              <div className="px-3.5 pb-3.5 pt-2 border-t border-white/[0.06] space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['windows-player', 'Windows Player'],
                      ['windows-host', 'Windows Hôte'],
                      ['macos', 'Apple Mac'],
                      ['android', 'Android'],
                      ['ios', 'iPhone / iPad'],
                      ['firetv', 'Fire TV / Android TV'],
                      ['samsung-tv', 'Samsung TV'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setGuideDevice(id)}
                      className={`px-2 py-1 rounded-md text-[11px] cursor-pointer ${
                        guideDevice === id
                          ? 'playon-btn-primary'
                          : 'bg-[#11151E] border border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <ol className="text-xs text-[#D1D5DB] space-y-1 list-decimal list-inside leading-relaxed">
                  {guideDevice === 'windows-host' && (
                    <>
                      <li>Téléchargez PlayOn-Host-Admin-Setup.exe (uniquement sur le PC serveur).</li>
                      <li>Exécutez l’installateur (.exe) : Node.js, FFmpeg et vos données existantes sont gérés automatiquement.</li>
                      <li>Connectez-vous en Hôte Admin puis vérifiez vos dossiers et clients dans Admin.</li>
                    </>
                  )}
                  {guideDevice === 'windows-player' && (
                    <>
                      <li>Téléchargez et lancez PlayOn-Player-Setup.exe sur votre PC Windows client.</li>
                      <li>Acceptez SmartScreen si demandé (« Informations complémentaires → Exécuter »).</li>
                      <li>Entrez l’adresse LAN ou HTTPS du serveur et connectez-vous.</li>
                    </>
                  )}
                  {guideDevice === 'macos' && (
                    <>
                      <li>Téléchargez et ouvrez PlayOn-macOS-Player.dmg puis glissez PlayOn Player dans Applications.</li>
                      <li>Au premier lancement, faites clic droit → Ouvrir (ou Réglages Système → Confidentialité et sécurité).</li>
                      <li>Entrez l’adresse LAN ou HTTPS de votre serveur PlayOn et connectez-vous.</li>
                    </>
                  )}
                  {guideDevice === 'android' && (
                    <>
                      <li>Téléchargez PlayOn-Android-Mobile.apk sur votre appareil Android.</li>
                      <li>Ouvrez l’APK et autorisez « Installer des applications inconnues » si demandé.</li>
                      <li>Ouvrez PlayOn, indiquez l’URL du serveur et connectez-vous.</li>
                    </>
                  )}
                  {guideDevice === 'ios' && (
                    <>
                      <li>Option A (Safari obligatoire) : ouvrez votre serveur PlayOn dans Safari → onglet Applications → Apple iPhone &amp; iPad → Profil iOS (.mobileconfig) → Autoriser → Fermer.</li>
                      <li>Ouvrez Réglages → Profil téléchargé en haut (ou Général → VPN et gestion de l’appareil → PlayOn) → Installer → code iPhone/iPad → Installer → OK.</li>
                      <li>Option B (sans Réglages) : dans Safari, appuyez sur Partager → « Sur l’écran d’accueil » → Ajouter.</li>
                    </>
                  )}
                  {guideDevice === 'firetv' && (
                    <>
                      <li>Activez « Applications de sources inconnues » dans Paramètres → Ma Fire TV → Options développeurs.</li>
                      <li>Dans l’app Downloader, entrez l’URL complète de votre serveur suivie de <code className="font-mono text-[#F4F5F7]">/firestick.apk</code> (copiable dans Applications → Guide APK Fire Stick — ne tapez pas uniquement <code className="font-mono text-[#F4F5F7]">PlayOn-FireStick-TV.apk</code> sans <code className="font-mono text-[#F4F5F7]">https://</code> ou <code className="font-mono text-[#F4F5F7]">http://</code>), ou ouvrez <code className="font-mono text-[#F4F5F7]">/?mode=tv</code> dans Silk.</li>
                      <li>Installez et couplez votre écran TV avec le code à 6 chiffres ou votre compte.</li>
                    </>
                  )}
                  {guideDevice === 'samsung-tv' && (
                    <>
                      <li>Ouvrez le navigateur Internet de votre TV Samsung et saisissez l’URL HTTPS TV (/?mode=tv) affichée dans Applications.</li>
                      <li>Ajoutez cette page aux Favoris / écran d’accueil Smart Hub puis couplez la TV avec le code à 6 chiffres.</li>
                      <li>Pour installer une icône Tizen native (.wgt), téléchargez le Pack Tizen dans Applications et utilisez Install-Samsung-TV.ps1.</li>
                    </>
                  )}
                </ol>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              disabled={checking || applying}
              onClick={handleForceCheck}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Vérification...' : 'Vérifier'}</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenDownloads && (
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => {
                    onClose();
                    onOpenDownloads();
                  }}
                  className="px-3.5 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer disabled:opacity-50"
                >
                  Paquets
                </button>
              )}

              <button
                type="button"
                disabled={applying}
                onClick={handleApplyDirectUpdate}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
              >
                {applying ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {applying
                    ? 'Installation en cours...'
                    : hasUpdate
                      ? `Installer v${latestVersion} dans l’app`
                      : 'Vérifier et appliquer M.A.J'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
