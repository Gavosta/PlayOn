import Hls from 'hls.js';

export function isMseHlsSupported(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Hls.isSupported();
  } catch {
    return false;
  }
}

export interface MseHlsController {
  nudge: () => void;
}

export interface MseHlsMountOptions {
  videoEl: HTMLVideoElement;
  src: string;
  controllerRef?: { current: MseHlsController | null };
  onManifestReady?: () => void;
  onFatalError?: (detail: string) => void;
}

/**
 * Mounts `hls.js` onto an `<video>` element using MSE (`MediaSource`) with
 * deep forward buffering and automatic gap/stall recovery so tablet & TV
 * browsers over Wi-Fi absorb transcode jitter without lagging or stopping.
 */
export function mountMseHlsPlayer({
  videoEl,
  src,
  controllerRef,
  onManifestReady,
  onFatalError,
}: MseHlsMountOptions): () => void {
  const hls = new Hls({
    enableWorker: true,
    startPosition: 0,
    lowLatencyMode: false,
    backBufferLength: 30,
    maxBufferLength: 45,
    maxMaxBufferLength: 90,
    maxBufferHole: 1.5,
    highBufferWatchdogPeriod: 2,
    nudgeOffset: 0.2,
    nudgeMaxRetry: 8,
    fragLoadingTimeOut: 20000,
    manifestLoadingTimeOut: 25000,
    fragLoadingMaxRetry: 8,
    fragLoadingRetryDelay: 800,
    manifestLoadingMaxRetry: 8,
    manifestLoadingRetryDelay: 800,
    levelLoadingMaxRetry: 8,
    levelLoadingRetryDelay: 800,
    liveDurationInfinity: false,
  });

  let destroyed = false;
  let mediaRecoverAttempts = 0;
  let networkRecoverAttempts = 0;
  let lastMediaRecoverAt = 0;
  let lastSoftNudgeAt = 0;

  const nudge = () => {
    if (destroyed) return;
    const now = Date.now();
    if (now - lastSoftNudgeAt < 2500) return;
    lastSoftNudgeAt = now;
    try {
      hls.startLoad();
      const pos = videoEl.currentTime || 0;
      for (let i = 0; i < videoEl.buffered.length; i++) {
        const bStart = videoEl.buffered.start(i);
        const bEnd = videoEl.buffered.end(i);
        // Jump slightly over tiny PTS/DTS gap if buffered range starts just ahead of currentTime
        if (bStart > pos && bStart - pos <= 1.6 && bEnd > bStart + 0.3) {
          videoEl.currentTime = bStart + 0.05;
          break;
        }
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

  hls.on(Hls.Events.ERROR, (_event, data) => {
    if (destroyed) return;

    // Proactively nudge over buffer holes or transient stall errors on tablet browsers
    if (!data.fatal) {
      if (
        data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
        data.details === Hls.ErrorDetails.BUFFER_SEEK_OVER_HOLE ||
        data.details === Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL
      ) {
        nudge();
      }
      return;
    }

    const now = Date.now();
    if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoverAttempts < 3) {
      if (now - lastMediaRecoverAt > 1200) {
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
    }

    if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoverAttempts < 4) {
      networkRecoverAttempts += 1;
      try {
        hls.startLoad();
        return;
      } catch {
        // Fall through to fatal callback
      }
    }

    onFatalError?.(data.details || data.type || 'hls-fatal-error');
  });

  hls.loadSource(src);
  hls.attachMedia(videoEl);

  return () => {
    destroyed = true;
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
