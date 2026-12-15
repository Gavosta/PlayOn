import Hls from 'hls.js';

export function isMseHlsSupported(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Hls.isSupported();
  } catch {
    return false;
  }
}

export interface MseHlsMountOptions {
  videoEl: HTMLVideoElement;
  src: string;
  onManifestReady?: () => void;
  onFatalError?: (detail: string) => void;
}

/**
 * Mounts `hls.js` onto an `<video>` element using MSE (`MediaSource`) with
 * `startPosition: 0` so `#EXT-X-PLAYLIST-TYPE:EVENT` streams always play from
 * segment 0 (matching server `t=` seek offset) and recover segment hiccups
 * without re-requesting the stream from byte 0.
 */
export function mountMseHlsPlayer({
  videoEl,
  src,
  onManifestReady,
  onFatalError,
}: MseHlsMountOptions): () => void {
  const hls = new Hls({
    enableWorker: true,
    startPosition: 0,
    lowLatencyMode: false,
    backBufferLength: 30,
    maxBufferLength: 24,
    maxMaxBufferLength: 45,
    maxBufferHole: 0.8,
    fragLoadingMaxRetry: 6,
    fragLoadingRetryDelay: 700,
    manifestLoadingMaxRetry: 6,
    manifestLoadingRetryDelay: 700,
    levelLoadingMaxRetry: 6,
    levelLoadingRetryDelay: 700,
    liveDurationInfinity: false,
  });

  let destroyed = false;
  let mediaRecoverAttempts = 0;
  let networkRecoverAttempts = 0;
  let lastMediaRecoverAt = 0;

  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    if (destroyed) return;
    onManifestReady?.();
  });

  hls.on(Hls.Events.ERROR, (_event, data) => {
    if (destroyed || !data.fatal) return;

    const now = Date.now();
    if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoverAttempts < 2) {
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

    if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoverAttempts < 2) {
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
    try {
      hls.destroy();
    } catch {
      // Ignore cleanup errors
    }
  };
}
