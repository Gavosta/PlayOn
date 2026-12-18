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

/**
 * Returns true when running inside the Amazon Fire TV / Fire Stick app or on a
 * dedicated Fire TV / Fire Stick device (excluding Fire Tablets `KF*`), which must
 * remain in TV mode (`/?mode=tv`) at all times.
 */
export function isLockedFireTvApp(opts?: {
  userAgent?: string;
  nativePlatform?: string | null;
}): boolean {
  const platform = (opts?.nativePlatform || '').trim().toLowerCase();
  if (platform === 'firetv') return true;
  const ua = opts?.userAgent || '';
  return /PlayOnFireTV|\bAFT[A-Z0-9]*\b|Fire\s*TV|Fire\s*Stick/i.test(ua);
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

/**
 * Disables hls.js blob Web Workers on Android / Fire TV / WebView / sandboxed OTA asset
 * origins where blob worker spawning stalls or fails before MSE demuxing starts.
 */
export function shouldDisableHlsWorker(userAgent?: string, hostname?: string): boolean {
  const ua =
    userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  const host =
    hostname ?? (typeof window !== 'undefined' ? window.location.hostname || '' : '');
  if (host === 'appassets.androidplatform.net') return true;
  return /PlayOnAndroid|PlayOnFireTV|;\s*wv\)|\bAndroid\b/i.test(ua);
}

/**
 * Detects touch tablets & mobile browsers including iPadOS (Macintosh + touch points)
 * and Android tablets running Chrome in "Desktop site" mode (Linux x86_64 + coarse pointer / touch points).
 */
export function isTouchTabletOrMobileClient(opts?: {
  userAgent?: string;
  maxTouchPoints?: number;
  coarsePointer?: boolean;
}): boolean {
  const ua = opts?.userAgent || '';
  const touchPoints = opts?.maxTouchPoints ?? 0;
  if (
    /iPhone|iPad|iPod|Android|Mobile|Tablet|Silk|PlayOnFireTV|PlayOnAndroid|\bAFT[A-Z0-9]*\b|FireOS/i.test(
      ua
    )
  ) {
    return true;
  }
  if (opts?.coarsePointer) return true;
  if (touchPoints > 1 && /Macintosh|Linux|X11/i.test(ua)) return true;
  return false;
}

export type TvStreamTransportMode = 'apple-native-hls' | 'mse-hls' | 'direct';

export function getPlaybackStallRecoveryMs(isHlsStream: boolean): number {
  return isHlsStream ? 18_000 : 10_000;
}

export function shouldForceSafeVideoTranscode(opts: {
  safeMode: boolean;
  isNativeAndroidWebView: boolean;
  isVideo: boolean;
  usingNativeExoPlayer?: boolean;
}): boolean {
  if (opts.safeMode) return true;
  if (opts.usingNativeExoPlayer) return false;
  return opts.isNativeAndroidWebView && opts.isVideo;
}

/**
 * Selects the optimal playback transport:
 * - Apple WebKit (iPad / iPhone / Safari) uses native `<video src=".../hls/index.m3u8">`
 *   across quality step-downs unless native HLS itself failed (`appleHlsFailed`).
 * - Fire TV Silk/WebView may prefer progressive direct streams when requested (`preferDirect`).
 * - Non-Apple browsers (PlayOn Android WebView fallback, Android tablets — even in Chrome Desktop Mode —
 *   and Desktop Chrome/Edge/Firefox) use `hls.js` MSE over discrete 2s `.ts` segments when transcoding
 *   H.264/AAC, buffering smoothly and recovering from Wi-Fi hiccups without stopping or restarting from 0.
 * - Falls back cleanly to direct `/api/stream/:id` if MSE is unavailable or fails.
 */
export function selectTvStreamTransport(opts: {
  isAppleWebKit: boolean;
  isAndroidOrFireTv: boolean;
  preferDirect?: boolean;
  isAudio: boolean;
  needsTranscodeStream: boolean;
  fallbackLevel: number;
  supportsMseHls: boolean;
  mseHlsFailed: boolean;
  appleHlsFailed?: boolean;
  forceH264Aac?: boolean;
}): TvStreamTransportMode {
  if (!opts.needsTranscodeStream || opts.isAudio) {
    return 'direct';
  }
  if (opts.preferDirect) {
    return 'direct';
  }
  if (opts.isAppleWebKit && !opts.appleHlsFailed) {
    return 'apple-native-hls';
  }
  if (
    !opts.isAppleWebKit &&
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
  isLiveTranscode?: boolean;
}): boolean {
  if (opts.isUserStopping) return false;
  if (!Number.isFinite(opts.positionSec) || opts.positionSec <= 1) return false;
  if (!Number.isFinite(opts.durationSec) || opts.durationSec <= 0) {
    // Unknown total duration during an active live transcode: stopping early (< 2 min) is likely a broken pipe, not real EOF
    return Boolean(opts.isLiveTranscode && opts.positionSec >= 2);
  }
  if (opts.durationSec <= 30) return false;
  return opts.positionSec < opts.durationSec - 15;
}

export function buildTvCompatibleStreamParams(opts: {
  ticket?: string | null;
  quality: string;
  safeMode: boolean;
  fallbackLevel: 0 | 1 | 2;
  transcodeStartSec: number;
  retryNonce: number;
  audioTrackIndex?: number;
  forceAudioTrackParam?: boolean;
  caps: Pick<TvClientCaps, 'supportsHevc8' | 'supportsHevc10' | 'supportsAc3' | 'supportsEac3'>;
}): URLSearchParams {
  const params = new URLSearchParams();
  if (opts.ticket) params.set('ticket', opts.ticket);
  if (opts.quality !== 'original') params.set('quality', opts.quality);
  if (
    typeof opts.audioTrackIndex === 'number' &&
    (opts.audioTrackIndex > 0 || (opts.forceAudioTrackParam && opts.audioTrackIndex >= 0))
  ) {
    params.set('atrack', String(Math.floor(opts.audioTrackIndex)));
  }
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

/**
 * Only clear an active stall timer when playback time genuinely advances.
 * Keeping readyState >= 3 as a reset condition suppresses the watchdog when a
 * browser decoder freezes mid-stream with buffered frames still present.
 */
export function shouldClearStallTimer(opts: {
  currentTimeSec: number;
  lastAdvancingTimeSec: number;
  advanceThresholdSec?: number;
}): boolean {
  if (!Number.isFinite(opts.currentTimeSec) || !Number.isFinite(opts.lastAdvancingTimeSec)) {
    return false;
  }
  const threshold = opts.advanceThresholdSec ?? 0.04;
  return opts.currentTimeSec > opts.lastAdvancingTimeSec + threshold;
}

/**
 * Finds a tiny forward seek target to skip a PTS/DTS buffer gap (<= maxGapSec)
 * or gently unstick a frozen decoder sitting inside a buffered range.
 */
export function findBufferedGapTarget(
  ranges: ReadonlyArray<{ start: number; end: number }>,
  currentTimeSec: number,
  opts?: { allowDecoderKick?: boolean; maxGapSec?: number }
): number | null {
  const pos = Number.isFinite(currentTimeSec) && currentTimeSec > 0 ? currentTimeSec : 0;
  const maxGapSec = opts?.maxGapSec ?? 4.5;

  for (const range of ranges) {
    if (!Number.isFinite(range.start) || !Number.isFinite(range.end)) continue;
    if (range.start > pos && range.start - pos <= maxGapSec && range.end > range.start + 0.2) {
      return range.start + 0.05;
    }
  }

  if (opts?.allowDecoderKick) {
    for (const range of ranges) {
      if (!Number.isFinite(range.start) || !Number.isFinite(range.end)) continue;
      if (pos >= range.start && pos < range.end - 0.5) {
        return Math.min(range.end - 0.25, pos + 0.15);
      }
    }
  }

  return null;
}

/**
 * Avoids permanently downgrading active MSE HLS playback to fragile progressive
 * fMP4 streaming on a single transient mid-playback stall.
 */
export function shouldPermanentlyDisableMseHls(opts: {
  fromDecoderError: boolean;
  hasMediaStarted: boolean;
  hlsRescueCount: number;
}): boolean {
  if (opts.fromDecoderError) return true;
  if (!opts.hasMediaStarted) return true;
  return opts.hlsRescueCount >= 2;
}

/**
 * Determines whether a paused `<video>` element should be auto-resumed because
 * the pause did not originate from user intent, Watch Party, or EOF.
 */
export function shouldAutoResumeUnexpectedPause(opts: {
  isUserPaused: boolean;
  isInternalReloading: boolean;
  isClosedOrUnmounted: boolean;
  isEnded: boolean;
  hasMediaStarted: boolean;
  watchPartyPlaying: boolean;
  isDocumentVisible: boolean;
  retryCount: number;
  maxRetries?: number;
}): boolean {
  if (opts.isUserPaused || opts.isInternalReloading || opts.isClosedOrUnmounted || opts.isEnded) {
    return false;
  }
  if (!opts.hasMediaStarted || !opts.watchPartyPlaying || !opts.isDocumentVisible) {
    return false;
  }
  const maxRetries = opts.maxRetries ?? 3;
  return opts.retryCount < maxRetries;
}

