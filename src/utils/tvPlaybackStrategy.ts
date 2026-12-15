export interface TvClientCaps {
  isAppleWebKit: boolean;
  isAndroidOrFireTv: boolean;
  isFireTvDevice: boolean;
  supportsHevc8: boolean;
  supportsHevc10: boolean;
  supportsAc3: boolean;
  supportsEac3: boolean;
  supportsAv1: boolean;
  supportsNativeHls: boolean;
}

export function isFireTvUserAgent(ua: string): boolean {
  return /PlayOnFireTV|\bAFT[A-Z0-9]*\b|Silk|Fire\s*TV|Fire\s*Stick|FireOS/i.test(ua || '');
}

export function isAmazonFireTvApp(opts?: {
  userAgent?: string;
  nativePlatform?: string | null;
}): boolean {
  const platform = (opts?.nativePlatform || '').trim().toLowerCase();
  if (platform === 'firetv') return true;
  return isFireTvUserAgent(opts?.userAgent || '');
}

export function isAppleWebKitUserAgent(ua: string, maxTouchPoints = 0): boolean {
  const isAppleTouchMac = /Macintosh/i.test(ua) && maxTouchPoints > 1;
  return (
    isAppleTouchMac ||
    /PlayOnIOS|PlayOnMac|iPhone|iPad|iPod/i.test(ua) ||
    (/^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(ua) && !/android/i.test(ua))
  );
}

/**
 * Only Apple WebKit (Safari / iOS / iPadOS / macOS WKWebView) handles live event HLS
 * reliably inside native `<video>`. Android/Fire OS WebView reports "maybe" for .m3u8
 * and stalls or ends prematurely around 20-30s on live event playlists.
 */
export function shouldUseNativeHlsTransport(opts: {
  isAppleWebKit: boolean;
  needsTranscodeStream: boolean;
  fallbackLevel: number;
}): boolean {
  return Boolean(opts.isAppleWebKit && opts.needsTranscodeStream && opts.fallbackLevel === 0);
}

export function isPrematurePlaybackStop(opts: {
  positionSec: number;
  durationSec: number;
  isUserStopping: boolean;
}): boolean {
  if (opts.isUserStopping) return false;
  if (!Number.isFinite(opts.positionSec) || opts.positionSec <= 1) return false;
  if (!Number.isFinite(opts.durationSec) || opts.durationSec <= 30) return false;
  return opts.positionSec < opts.durationSec - 15;
}

export function buildTvCompatibleStreamParams(opts: {
  ticket?: string | null;
  quality: string;
  safeMode: boolean;
  fallbackLevel: 0 | 1 | 2;
  transcodeStartSec: number;
  retryNonce: number;
  caps: Pick<TvClientCaps, 'supportsHevc8' | 'supportsHevc10' | 'supportsAc3' | 'supportsEac3'>;
}): URLSearchParams {
  const params = new URLSearchParams();
  if (opts.ticket) params.set('ticket', opts.ticket);
  if (opts.quality !== 'original') params.set('quality', opts.quality);
  params.set('lite', '1');

  const enforceSafe = opts.safeMode || opts.fallbackLevel >= 1;
  if (enforceSafe) {
    params.set('safe', '1');
    params.set('alayout', 'stereo');
    params.set('bdepth', '8bit');
  } else {
    if (opts.caps.supportsHevc8) params.set('hevc', '1');
    if (opts.caps.supportsHevc10) params.set('hevc10', '1');
    if (opts.caps.supportsAc3) params.set('ac3', '1');
    if (opts.caps.supportsEac3) params.set('eac3', '1');
  }

  if (opts.transcodeStartSec > 0) {
    params.set('t', String(Math.floor(opts.transcodeStartSec)));
  }
  if (opts.retryNonce > 0) {
    params.set('r', String(opts.retryNonce));
  }
  return params;
}
