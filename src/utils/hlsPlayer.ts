import Hls from 'hls.js';
import { findBufferedGapTarget, shouldDisableHlsWorker } from './tvPlaybackStrategy';

export function isMseHlsSupported(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Hls.isSupported();
  } catch {
    return false;
  }
}

export interface MseHlsController {
  nudge: (allowDecoderKick?: boolean) => void;
}

export interface MseHlsMountOptions {
  videoEl: HTMLVideoElement;
  src: string;
  authToken?: string | null;
  controllerRef?: { current: MseHlsController | null };
  onManifestReady?: () => void;
  onFatalError?: (detail: string) => void;
}

function isConstrainedPlaybackDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  return mem <= 2 || /PlayOnFireTV|\bAFT[A-Z0-9]*\b|Silk|Fire\s*TV|Fire\s*Stick|FireOS/i.test(ua);
}

/**
 * Mounts `hls.js` onto an `<video>` element using MSE (`MediaSource`) with
 * smooth buffering and automatic gap/stall recovery so desktop browsers, tablets,
 * and Fire TV over Wi-Fi absorb transcode jitter without lagging or stopping.
 */
export function mountMseHlsPlayer({
  videoEl,
  src,
  authToken,
  controllerRef,
  onManifestReady,
  onFatalError,
}: MseHlsMountOptions): () => void {
  const lowMemDevice = isConstrainedPlaybackDevice();
  const useWorker = typeof Worker === 'function' && !shouldDisableHlsWorker();
  const buildHlsConfig = (enableWorker: boolean) => ({
    enableWorker,
    startPosition: 0,
    lowLatencyMode: false,
    xhrSetup: (xhr: XMLHttpRequest) => {
      xhr.withCredentials = true;
      if (authToken) {
        xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
      }
    },
    backBufferLength: lowMemDevice ? 12 : 24,
    maxBufferLength: lowMemDevice ? 40 : 60,
    maxMaxBufferLength: lowMemDevice ? 72 : 100,
    maxBufferSize: lowMemDevice ? 48 * 1000 * 1000 : 90 * 1000 * 1000,
    maxBufferHole: 2.0,
    highBufferWatchdogPeriod: 2,
    nudgeOffset: 0.25,
    nudgeMaxRetry: 10,
    fragLoadingTimeOut: 30000,
    manifestLoadingTimeOut: 30000,
    fragLoadingMaxRetry: 10,
    fragLoadingRetryDelay: 900,
    fragLoadingMaxRetryTimeout: 10000,
    manifestLoadingMaxRetry: 8,
    manifestLoadingRetryDelay: 900,
    levelLoadingMaxRetry: 8,
    levelLoadingRetryDelay: 900,
    appendErrorMaxRetry: 5,
    liveDurationInfinity: false,
  });

  let hls: Hls;
  try {
    hls = new Hls(buildHlsConfig(useWorker));
  } catch {
    hls = new Hls(buildHlsConfig(false));
  }

  let destroyed = false;
  let mediaRecoverAttempts = 0;
  let networkRecoverAttempts = 0;
  let healthySegmentsSinceRecovery = 0;
  let hasBufferedFirstSegment = false;
  let startupSoftErrors = 0;
  let lastMediaRecoverAt = 0;
  let lastSoftNudgeAt = 0;
  let networkRetryTimer: number | null = null;
  let startupWatchdogTimer: number | null = window.setTimeout(() => {
    startupWatchdogTimer = null;
    if (destroyed || hasBufferedFirstSegment) return;
    onFatalError?.('hls-startup-timeout');
  }, 28_000);

  const clearStartupWatchdog = () => {
    if (startupWatchdogTimer !== null) {
      window.clearTimeout(startupWatchdogTimer);
      startupWatchdogTimer = null;
    }
  };

  const readBufferedRanges = () => {
    const ranges: Array<{ start: number; end: number }> = [];
    try {
      for (let i = 0; i < videoEl.buffered.length; i++) {
        ranges.push({ start: videoEl.buffered.start(i), end: videoEl.buffered.end(i) });
      }
    } catch {
      // Ignore transient buffered range errors
    }
    return ranges;
  };

  const nudge = (allowDecoderKick = false) => {
    if (destroyed) return;
    const now = Date.now();
    if (now - lastSoftNudgeAt < 2500) return;
    lastSoftNudgeAt = now;
    try {
      const pos = videoEl.currentTime || 0;
      hls.startLoad(pos > 0 ? pos : -1);
      const jumpTarget = findBufferedGapTarget(readBufferedRanges(), pos, {
        allowDecoderKick,
      });
      if (jumpTarget !== null) {
        videoEl.currentTime = jumpTarget;
      }
      if (videoEl.paused) {
        void videoEl.play().catch(() => {});
      }
    } catch {
      // Ignore soft nudge failure
    }
  };

  if (controllerRef) {
    controllerRef.current = { nudge };
  }

  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    if (destroyed) return;
    onManifestReady?.();
  });

  hls.on(Hls.Events.FRAG_BUFFERED, () => {
    if (destroyed) return;
    hasBufferedFirstSegment = true;
    startupSoftErrors = 0;
    clearStartupWatchdog();
    healthySegmentsSinceRecovery += 1;
    // Reset transient error budgets after sustained healthy playback so multi-hour films stay resilient
    if (healthySegmentsSinceRecovery >= 5) {
      mediaRecoverAttempts = 0;
      networkRecoverAttempts = 0;
    }
  });

  hls.on(Hls.Events.ERROR, (_event, data) => {
    if (destroyed) return;

    // Proactively nudge over buffer holes or transient stall errors
    if (!data.fatal) {
      if (
        !hasBufferedFirstSegment &&
        (data.details === Hls.ErrorDetails.BUFFER_ADD_CODEC_ERROR ||
          data.details === Hls.ErrorDetails.FRAG_PARSING_ERROR ||
          data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR ||
          data.details === Hls.ErrorDetails.BUFFER_APPEND_ERROR)
      ) {
        startupSoftErrors += 1;
        if (startupSoftErrors >= 3) {
          clearStartupWatchdog();
          onFatalError?.(data.details || 'hls-startup-decode-error');
          return;
        }
      }
      if (
        data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
        data.details === Hls.ErrorDetails.BUFFER_SEEK_OVER_HOLE ||
        data.details === Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL
      ) {
        nudge();
      }
      return;
    }

    healthySegmentsSinceRecovery = 0;
    const now = Date.now();
    if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoverAttempts < 4) {
      if (now - lastMediaRecoverAt <= 1200) {
        // Respect cooldown instead of prematurely destroying the active HLS session
        return;
      }
      lastMediaRecoverAt = now;
      mediaRecoverAttempts += 1;
      try {
        if (mediaRecoverAttempts === 2) {
          hls.swapAudioCodec();
        }
        hls.recoverMediaError();
        return;
      } catch {
        // Fall through to fatal callback
      }
    }

    if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoverAttempts < 6) {
      networkRecoverAttempts += 1;
      const delayMs = Math.min(4000, 600 * networkRecoverAttempts);
      if (networkRetryTimer !== null) {
        window.clearTimeout(networkRetryTimer);
      }
      networkRetryTimer = window.setTimeout(() => {
        networkRetryTimer = null;
        if (destroyed) return;
        try {
          const pos = videoEl.currentTime || 0;
          hls.startLoad(pos > 0 ? pos : -1);
        } catch {
          onFatalError?.(data.details || data.type || 'hls-network-retry-failed');
        }
      }, delayMs);
      return;
    }

    clearStartupWatchdog();
    onFatalError?.(data.details || data.type || 'hls-fatal-error');
  });

  hls.loadSource(src);
  hls.attachMedia(videoEl);

  return () => {
    destroyed = true;
    clearStartupWatchdog();
    if (networkRetryTimer !== null) {
      window.clearTimeout(networkRetryTimer);
      networkRetryTimer = null;
    }
    if (controllerRef) {
      controllerRef.current = null;
    }
    try {
      hls.destroy();
    } catch {
      // Ignore cleanup errors
    }
  };
}
