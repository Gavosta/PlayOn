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
    /iPhone|iPad|iPod/i.test(ua) ||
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

export type TvStreamTransportMode = 'apple-native-hls' | 'mse-hls' | 'direct';

/**
 * Selects the optimal playback transport:
 * - Apple WebKit uses native `<video src=".../hls/index.m3u8">`.
 * - Amazon Fire TV / Fire Stick / Android WebView (non-Apple) uses `hls.js` MSE over
 *   discrete 2s `.ts` segments when transcoding H.264/AAC, avoiding Fire OS WebView's
 *   progressive `empty_moov` MP4 10-second reconnect/restart-from-0 bug and NuPlayer's
 *   native HLS stall bug.
 * - Falls back cleanly to direct `/api/stream/:id` if MSE is unavailable or fails.
 */
export function selectTvStreamTransport(opts: {
  isAppleWebKit: boolean;
  isAndroidOrFireTv: boolean;
  isAudio: boolean;
  needsTranscodeStream: boolean;
  fallbackLevel: number;
  supportsMseHls: boolean;
  mseHlsFailed: boolean;
  forceH264Aac?: boolean;
}): TvStreamTransportMode {
  if (!opts.needsTranscodeStream || opts.isAudio) {
    return 'direct';
  }
  if (opts.isAppleWebKit && opts.fallbackLevel === 0) {
    return 'apple-native-hls';
  }
  if (
    !opts.isAppleWebKit &&
    opts.isAndroidOrFireTv &&
    opts.supportsMseHls &&
    !opts.mseHlsFailed &&
    opts.forceH264Aac !== false
  ) {
    return 'mse-hls';
  }
  return 'direct';
}

/**
 * Preserves exact playback position when `<video>` resets `currentTime` to 0 upon
 * firing `error` or premature `ended` (common around ~10s on Fire OS WebView / Silk).
 */
export function resolveRecoveryPositionSec(opts: {
  livePosSec: number;
  lastKnownPosSec?: number;
  durationSec?: number;
  transcodeStartSec?: number;
}): number {
  const safeLive = Number.isFinite(opts.livePosSec) && opts.livePosSec > 0 ? opts.livePosSec : 0;
  const safeLast =
    typeof opts.lastKnownPosSec === 'number' &&
    Number.isFinite(opts.lastKnownPosSec) &&
    opts.lastKnownPosSec > 0
      ? opts.lastKnownPosSec
      : 0;
  const safeStart =
    typeof opts.transcodeStartSec === 'number' &&
    Number.isFinite(opts.transcodeStartSec) &&
    opts.transcodeStartSec > 0
      ? opts.transcodeStartSec
      : 0;

  // If live position is stuck near the stream start offset (native `currentTime` reset to 0),
  // prefer the last actively observed playback position; otherwise keep whichever is furthest along.
  const recovered =
    safeLive <= safeStart + 1.5 ? Math.max(safeLive, safeLast) : Math.max(safeLive, safeLast);

  const dur =
    typeof opts.durationSec === 'number' && Number.isFinite(opts.durationSec) && opts.durationSec > 0
      ? opts.durationSec
      : 0;
  if (dur > 5) {
    return Math.max(0, Math.min(recovered, Math.max(0, dur - 1)));
  }
  return Math.max(0, recovered);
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
