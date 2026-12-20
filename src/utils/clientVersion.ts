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

function isPrivateLanIpv4Hostname(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  return (
    a === 192 && b === 168 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 169 && b === 254)
  );
}

function scoreLocalServerCandidate(
  candidateOrigin: string,
  preferredOrigin: string,
  targetHost?: string
): number {
  try {
    const parsed = new URL(candidateOrigin);
    if (parsed.protocol !== 'http:') return -Infinity;
    const host = parsed.hostname;
    if (!isPrivateLanIpv4Hostname(host)) return -Infinity;
    const [a, b, c] = host.split('.').map(Number);
    let score = 0;

    if (a === 169 && b === 254) {
      score -= 500;
    } else if (a === 192 && b === 168) {
      score += 100;
    } else if (a === 10) {
      score += 80;
    } else if (a === 172 && b >= 16 && b <= 31) {
      score += 60;
    }

    if (targetHost) {
      const targetParts = targetHost.trim().split('.');
      if (targetParts.length === 4 && targetParts.every((p) => /^\d{1,3}$/.test(p))) {
        const [ta, tb, tc] = targetParts.map(Number);
        if (a === ta && b === tb && c === tc) score += 1000;
        else if (a === ta && b === tb) score += 200;
      }
    }

    if (preferredOrigin && parsed.origin === preferredOrigin) {
      score += 25;
    }

    return score;
  } catch {
    return -Infinity;
  }
}

export function resolveAutoLocalServerUrl(
  lanUrls?: string[] | null,
  currentOrigin?: string,
  targetHost?: string
): string {
  const originToCheck =
    typeof currentOrigin === 'string'
      ? currentOrigin
      : typeof window !== 'undefined'
        ? getPlayOnServerOrigin()
        : '';

  let normalizedCurrentOrigin = '';
  if (originToCheck) {
    try {
      normalizedCurrentOrigin = new URL(originToCheck).origin;
    } catch {
      normalizedCurrentOrigin = '';
    }
  }

  const rawCandidates = [
    ...(normalizedCurrentOrigin ? [normalizedCurrentOrigin] : []),
    ...(Array.isArray(lanUrls) ? lanUrls : []),
  ];

  const uniqueOrigins: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawCandidates) {
    if (!raw || typeof raw !== 'string') continue;
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol !== 'http:') continue;
      if (!isPrivateLanIpv4Hostname(parsed.hostname)) continue;
      if (!seen.has(parsed.origin)) {
        seen.add(parsed.origin);
        uniqueOrigins.push(parsed.origin);
      }
    } catch {
      // Ignore malformed candidate URL
    }
  }

  if (uniqueOrigins.length === 0) return '';

  let bestOrigin = uniqueOrigins[0];
  let bestScore = scoreLocalServerCandidate(bestOrigin, normalizedCurrentOrigin, targetHost);
  for (let i = 1; i < uniqueOrigins.length; i += 1) {
    const candidate = uniqueOrigins[i];
    const score = scoreLocalServerCandidate(candidate, normalizedCurrentOrigin, targetHost);
    if (score > bestScore) {
      bestScore = score;
      bestOrigin = candidate;
    }
  }
  return bestOrigin;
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

/**
 * Shows the floating DLNA player window only inside the native Android mobile APK.
 * Hidden in web browsers, Windows desktop, and Amazon Fire TV / Fire Stick clients.
 */
export function shouldShowDlnaPlayerOverlay(opts?: {
  appMode?: 'standard' | 'host' | 'client' | 'tv';
}): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (opts?.appMode === 'tv') return false;
  const info = getInstalledClientAppInfo({ appMode: opts?.appMode });
  if (info.isTvClient) return false;
  const ua = navigator.userAgent || '';
  if (
    info.nativePlatform === 'firetv' ||
    /PlayOnFireTV|\bAFT[A-Z0-9]*\b|Silk|Fire\s*TV|Fire\s*Stick|FireOS/i.test(ua)
  ) {
    return false;
  }
  return info.isNativeApkBridge && info.nativePlatform === 'android';
}

