export function compareSemverClient(a: string, b: string): number {
  const pa = String(a || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export interface PlayOnNativeBridgeInfo {
  isSupported?: () => boolean;
  getAppVersion?: () => string;
  getPlatform?: () => string;
  getServerUrl?: () => string;
  playWithExoPlayer?: (url: string, title: string, startPositionMs: number) => boolean;
  pauseExoPlayer?: () => boolean;
  resumeExoPlayer?: () => boolean;
  seekExoPlayer?: (positionMs: number) => boolean;
  stopExoPlayer?: () => boolean;
  openDownloadUrl?: (downloadUrl: string) => boolean;
  installUpdate?: (downloadUrl: string, version: string) => boolean;
  hasNotificationPermission?: () => boolean;
  requestNotificationPermission?: () => boolean;
  openNotificationSettings?: () => boolean;
  showLocalNotification?: (id: string, title: string, body: string, url?: string) => boolean;
}

export type PlayOnNativePlatform = 'android' | 'firetv' | 'windows' | null;

export interface InstalledClientAppInfo {
  installedClientVersion: string | null;
  isNativeApkBridge: boolean;
  hasNativeUpdateBridge: boolean;
  nativePlatform: PlayOnNativePlatform;
  isWindowsPlayerClient: boolean;
  isTvClient: boolean;
}

const PLAYER_VERSION_SESSION_KEY = 'playon_player_client_version';
const PLAYER_BRIDGE_PORT_KEY = 'playon_player_bridge_port';
const PLAYER_BRIDGE_TOKEN_KEY = 'playon_player_bridge_token';

export function getPlayOnServerOrigin(): string {
  if (typeof window === 'undefined') return '';
  try {
    const bridge = (window as Window & { PlayOnNative?: PlayOnNativeBridgeInfo }).PlayOnNative;
    const configuredUrl =
      bridge?.getServerUrl?.() || document.querySelector('base')?.href || window.location.href;
    const parsed = new URL(configuredUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin;
  } catch {
    // Fall back to the current document when native server context is unavailable.
  }
  return window.location.origin;
}

function ensureWindowsPlayerNativeBridge(): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  try {
    const win = window as Window & { PlayOnNative?: PlayOnNativeBridgeInfo };
    if (win.PlayOnNative?.isSupported?.()) return;
    if (!/Windows/i.test(navigator.userAgent || '')) return;

    const pcv = (window.sessionStorage.getItem(PLAYER_VERSION_SESSION_KEY) || '').trim();
    const port = (window.sessionStorage.getItem(PLAYER_BRIDGE_PORT_KEY) || '').trim();
    const token = (window.sessionStorage.getItem(PLAYER_BRIDGE_TOKEN_KEY) || '').trim();
    if (!/^\d+\.\d+\.\d+$/.test(pcv) || !/^\d{2,5}$/.test(port) || !token) return;

    const bridgeBase = `http://127.0.0.1:${port}`;
    win.PlayOnNative = {
      isSupported: () => true,
      getAppVersion: () => pcv,
      getPlatform: () => 'windows',
      installUpdate: (downloadUrl: string, version: string) => {
        if (!downloadUrl) return false;
        const ver = version || pcv;
        fetch(
          `${bridgeBase}/update?token=${encodeURIComponent(token)}&url=${encodeURIComponent(downloadUrl)}&version=${encodeURIComponent(ver)}`,
          { method: 'POST', mode: 'cors', cache: 'no-store' }
        )
          .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            window.dispatchEvent(
              new CustomEvent('playon-native-update-progress', {
                detail: {
                  status: 'downloading',
                  progress: 12,
                  message: `Téléchargement silencieux de PlayOn Player v${ver} en cours...`,
                },
              })
            );
            let misses = 0;
            const pollId = window.setInterval(() => {
              fetch(`${bridgeBase}/status?token=${encodeURIComponent(token)}`, {
                mode: 'cors',
                cache: 'no-store',
              })
                .then((r) => (r.ok ? r.json() : null))
                .then(
                  (st: { status?: string; progress?: number; message?: string } | null) => {
                    if (!st) return;
                    if (st.status === 'error') {
                      window.clearInterval(pollId);
                    }
                    window.dispatchEvent(
                      new CustomEvent('playon-native-update-progress', {
                        detail: {
                          status: st.status || 'downloading',
                          progress: typeof st.progress === 'number' ? st.progress : 50,
                          message: st.message || `Mise à jour v${ver} en cours...`,
                        },
                      })
                    );
                  }
                )
                .catch(() => {
                  misses += 1;
                  if (misses >= 2) {
                    window.clearInterval(pollId);
                    window.dispatchEvent(
                      new CustomEvent('playon-native-update-progress', {
                        detail: {
                          status: 'installing',
                          progress: 95,
                          message: `Installation de PlayOn Player v${ver} et relance automatique...`,
                        },
                      })
                    );
                  }
                });
            }, 650);
          })
          .catch(() => {
            window.dispatchEvent(
              new CustomEvent('playon-native-update-progress', {
                detail: {
                  status: 'error',
                  progress: 0,
                  message:
                    'Lanceur Windows PlayOn Player inaccessible pour cette session. Téléchargez le paquet ci-dessous.',
                },
              })
            );
          });
        return true;
      },
    };
  } catch {
    // Ignore storage/window errors
  }
}

export function capturePlayerClientVersionFromUrl(): { poV: string; pcv: string } {
  if (typeof window === 'undefined') return { poV: '', pcv: '' };
  try {
    const url = new URL(window.location.href);
    const poV = (url.searchParams.get('_po_v') || '').trim();
    const pcv = (url.searchParams.get('_pcv') || '').trim();
    const pbr = (url.searchParams.get('_pbr') || '').trim();
    const pbt = (url.searchParams.get('_pbt') || '').trim();
    if (/^\d+\.\d+\.\d+$/.test(pcv)) {
      window.sessionStorage.setItem(PLAYER_VERSION_SESSION_KEY, pcv);
    }
    if (/^\d{2,5}$/.test(pbr) && /^[a-f0-9]{16,64}$/i.test(pbt)) {
      window.sessionStorage.setItem(PLAYER_BRIDGE_PORT_KEY, pbr);
      window.sessionStorage.setItem(PLAYER_BRIDGE_TOKEN_KEY, pbt);
    }
    if (
      url.searchParams.has('_po_v') ||
      url.searchParams.has('_pcv') ||
      url.searchParams.has('_pbr') ||
      url.searchParams.has('_pbt')
    ) {
      url.searchParams.delete('_po_v');
      url.searchParams.delete('_pcv');
      url.searchParams.delete('_pbr');
      url.searchParams.delete('_pbt');
      const cleanedSearch = url.searchParams.toString();
      const nextUrl = `${url.pathname}${cleanedSearch ? `?${cleanedSearch}` : ''}${url.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
    ensureWindowsPlayerNativeBridge();
    return { poV, pcv };
  } catch {
    return { poV: '', pcv: '' };
  }
}

export function getInstalledClientAppInfo(opts?: {
  appMode?: 'standard' | 'host' | 'client' | 'tv';
}): InstalledClientAppInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      installedClientVersion: null,
      isNativeApkBridge: false,
      hasNativeUpdateBridge: false,
      nativePlatform: null,
      isWindowsPlayerClient: false,
      isTvClient: false,
    };
  }

  ensureWindowsPlayerNativeBridge();
  const nativeBridge = (window as Window & { PlayOnNative?: PlayOnNativeBridgeInfo }).PlayOnNative;
  const rawPlatform = (nativeBridge?.getPlatform?.() || '').trim().toLowerCase();
  const ua = navigator.userAgent || '';
  const uaApkMatch = /PlayOn(?:Android|FireTV)\/(\d+\.\d+\.\d+)/i.exec(ua);
  const nativeBridgeVer = (nativeBridge?.getAppVersion?.() || '').trim();
  const isTvClient =
    rawPlatform === 'firetv' || opts?.appMode === 'tv' || /PlayOnFireTV|AFT[A-Z0-9]+|Silk/i.test(ua);

  const nativePlatform: PlayOnNativePlatform =
    rawPlatform === 'android' ||
    rawPlatform === 'firetv' ||
    rawPlatform === 'windows'
      ? rawPlatform
      : uaApkMatch
        ? isTvClient
          ? 'firetv'
          : 'android'
        : null;

  const isNativeApkBridge =
    Boolean(nativeBridge?.isSupported?.()) &&
    (nativePlatform === 'android' || nativePlatform === 'firetv');
  const hasNativeUpdateBridge = Boolean(
    nativeBridge?.isSupported?.() && typeof nativeBridge.installUpdate === 'function'
  );

  const mobileApkVersion =
    (/^\d+\.\d+\.\d+$/.test(nativeBridgeVer) && nativePlatform !== 'windows' ? nativeBridgeVer : '') ||
    uaApkMatch?.[1] ||
    '';

  if (mobileApkVersion) {
    return {
      installedClientVersion: mobileApkVersion,
      isNativeApkBridge,
      hasNativeUpdateBridge,
      nativePlatform,
      isWindowsPlayerClient: false,
      isTvClient,
    };
  }

  let storedPcv = '';
  try {
    const fromQuery = new URLSearchParams(window.location.search).get('_pcv') || '';
    const candidate = fromQuery || window.sessionStorage.getItem(PLAYER_VERSION_SESSION_KEY) || '';
    if (/^\d+\.\d+\.\d+$/.test(candidate.trim())) {
      storedPcv = candidate.trim();
    }
  } catch {
    // Ignore storage read errors
  }

  const isHostMode = opts?.appMode === 'host';
  const isWindowsDesktop = /Windows/i.test(ua);
  const isWindowsPlayerClient = Boolean(storedPcv && !isHostMode && isWindowsDesktop);

  return {
    installedClientVersion: isWindowsPlayerClient ? storedPcv : null,
    isNativeApkBridge: false,
    hasNativeUpdateBridge,
    nativePlatform: isWindowsPlayerClient ? 'windows' : nativePlatform,
    isWindowsPlayerClient,
    isTvClient,
  };
}
