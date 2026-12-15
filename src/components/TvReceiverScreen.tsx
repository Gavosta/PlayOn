import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  Check,
  Eye,
  Film,
  Layers,
  LayoutGrid,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Shield,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tv,
  VolumeX,
} from 'lucide-react';
import { PlayOnUpdateIcon, PlayOnWordmark } from './PlayOnBrand';
import { isSeriesMediaItem } from './MediaDetailView';
import { SeasonalShelfSection } from './SeasonalShelfBanner';
import type {
  CastSessionState,
  FamilyProfile,
  MediaCategory,
  MediaItem,
  TranscodeQuality,
  TranscodeSettings,
  UpdateStatus,
  UserPlayerPreferences,
  WatchlistEntry,
  WatchProgressEntry,
} from '../types/media';
import {
  formatDuration,
  formatPlayerTime,
  formatSeriesEpisodeLabel,
  getClientDeviceMeta,
  getFastCoverUrl,
  getSavedProgress,
  isMediaInWatchlist,
  isPlaybackAtCredits,
  isSeriesItemWatched,
  isWatchEntryCompleted,
  normalizeSeriesLookupKey,
  saveWatchProgress,
} from '../utils/format';
import { warmCoverUrls } from '../utils/coverPreloader';
import {
  buildLibraryShelves,
  buildMediaCollections,
  createRandomShuffleSeed,
  findCollectionForMedia,
  getShelfShuffleSeed,
  groupCatalogSeriesForDisplay,
  isMovieReleasedWithinLastThreeWeeksCurrentYear,
  seededShuffleArray,
} from '../utils/mediaOrganization';
import {
  compareSemverClient,
  getInstalledClientAppInfo,
} from '../utils/clientVersion';
import { handleTvVerticalKeyDown } from '../utils/tvRemoteNavigation';
import {
  buildTvCompatibleStreamParams,
  isAmazonFireTvApp,
  isAppleWebKitUserAgent,
  isFireTvUserAgent,
  isPrematurePlaybackStop,
  resolveRecoveryPositionSec,
  selectTvStreamTransport,
  type TvClientCaps,
} from '../utils/tvPlaybackStrategy';
import { isMseHlsSupported, mountMseHlsPlayer } from '../utils/hlsPlayer';
import {
  getAllowedVideoQualities,
  getVideoQualityPreset,
  isVideoTranscodeQuality,
  pickFallbackVideoQuality,
  resolveEffectiveVideoQuality,
  resolveInitialMediaQuality,
  resolveInitialVideoQuality,
} from '../utils/transcodePresets';

const TV_DIRECT_CONTAINER_EXTS = [
  '.mp4',
  '.m4v',
  '.mov',
  '.webm',
  '.mp3',
  '.m4a',
  '.m4b',
  '.aac',
  '.wav',
  '.ogg',
  '.flac',
  '.opus',
];

function detectTvCodecCaps(): TvClientCaps {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') {
    return {
      isAppleWebKit: false,
      isAndroidOrFireTv: false,
      isFireTvDevice: false,
      supportsHevc8: false,
      supportsHevc10: false,
      supportsAc3: false,
      supportsEac3: false,
      supportsAv1: false,
      supportsNativeHls: false,
    };
  }
  const ua = navigator.userAgent || '';
  const nativePlatform =
    typeof window !== 'undefined'
      ? (
          window as Window & { PlayOnNative?: { getPlatform?: () => string } }
        ).PlayOnNative?.getPlatform?.() || null
      : null;
  const isAppleWebKit = isAppleWebKitUserAgent(ua, navigator.maxTouchPoints || 0);
  const isFireTvDevice = isAmazonFireTvApp({ userAgent: ua, nativePlatform });
  const isAndroidOrFireTv = isFireTvDevice || /PlayOnAndroid|Android/i.test(ua);
  const v = document.createElement('video');
  const check = (mime: string) => {
    try {
      return v.canPlayType(mime) === 'probably';
    } catch {
      return false;
    }
  };
  return {
    isAppleWebKit,
    isAndroidOrFireTv,
    isFireTvDevice,
    supportsHevc8: isAppleWebKit && (check('video/mp4; codecs="hvc1.1.6.L120.B0"') || check('video/mp4; codecs="hev1.1.6.L120.B0"')),
    supportsHevc10: isAppleWebKit && (check('video/mp4; codecs="hvc1.2.4.L120.B0"') || check('video/mp4; codecs="hev1.2.4.L120.B0"')),
    supportsAc3: isAppleWebKit && (check('audio/mp4; codecs="ac-3"') || check('video/mp4; codecs="ac-3"')),
    supportsEac3: isAppleWebKit && (check('audio/mp4; codecs="ec-3"') || check('video/mp4; codecs="ec-3"')),
    supportsAv1: false,
    // Restrict native <video> HLS strictly to Apple WebKit; Android/Fire TV WebView NuPlayer stalls/stops around 30s on live event playlists
    supportsNativeHls: isAppleWebKit,
  };
}

function isLikelyTvAutoTranscoded(
  item: MediaItem,
  caps: ReturnType<typeof detectTvCodecCaps>
): boolean {
  const fname = (item.filename || '').toLowerCase();
  const hasKnownDirectExt = TV_DIRECT_CONTAINER_EXTS.some((ext) => fname.endsWith(ext));
  if (fname && !hasKnownDirectExt) {
    return true;
  }
  const vc = (item.videoCodec || '').toLowerCase();
  const isTenBit =
    (item.bitDepth !== undefined && item.bitDepth >= 10) ||
    /10-bit|10bit|12-bit|12bit|high 10|main 10|yuv420p10|yuv422|yuv444/.test(vc);
  const isHevc = vc.includes('hevc') || vc.includes('h.265') || vc.includes('h265');

  if (isHevc) {
    if (isTenBit ? !caps.supportsHevc10 : !caps.supportsHevc8) return true;
  } else if (isTenBit) {
    return true;
  } else if (vc.includes('av1') && !caps.supportsAv1) {
    return true;
  } else if (
    vc.includes('theora') ||
    vc.includes('h263') ||
    vc.includes('mjpeg') ||
    vc.includes('mpeg4') ||
    vc.includes('mpeg2') ||
    vc.includes('wmv') ||
    vc.includes('vc1') ||
    vc.includes('xvid') ||
    vc.includes('divx')
  ) {
    return true;
  }

  const primaryChannels = item.audioTracks?.[0]?.channels;
  if (item.mediaKind !== 'audio' && primaryChannels && primaryChannels > 2) {
    return true;
  }

  const ac = (item.audioCodec || '').toLowerCase();
  if (ac.includes('e-ac3') || ac.includes('eac3')) {
    if (!caps.supportsEac3) return true;
  } else if (ac.includes('ac3')) {
    if (!caps.supportsAc3) return true;
  } else if (
    ac.includes('dts') ||
    ac.includes('truehd') ||
    ac.includes('mlp') ||
    ac.includes('wma') ||
    ac.includes('pcm') ||
    ac.includes('mp2') ||
    (item.mediaKind !== 'audio' && ac.includes('alac'))
  ) {
    return true;
  }
  return false;
}

interface TvReceiverScreenProps {
  catalog: MediaItem[];
  progressMap?: Record<string, WatchProgressEntry>;
  watchlist?: WatchlistEntry[];
  updateStatus?: UpdateStatus | null;
  activeAccountId?: string;
  activeProfileId?: string;
  activeProfile?: FamilyProfile | null;
  authToken?: string | null;
  isAdmin?: boolean;
  canChangeTranscode?: boolean;
  playerPreferences?: UserPlayerPreferences | null;
  onUpdatePlayerPreferences?: (patch: Partial<UserPlayerPreferences>) => void;
  disableHistory?: boolean;
  shuffleSeed?: number;
  onReshuffleFeatured?: () => void;
  onOpenUpdates?: () => void;
  onSwitchProfile?: () => void;
  onProgressUpdated?: (entry: WatchProgressEntry) => void;
  onToggleWatched?: (item: MediaItem, isSeriesGroup?: boolean, explicitWatched?: boolean) => void;
  onToggleWatchlist?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  onExitTvMode?: () => void;
  renderAdminView?: () => ReactNode;
}

export function TvReceiverScreen({
  catalog,
  progressMap = {},
  watchlist = [],
  updateStatus,
  activeAccountId,
  activeProfileId = 'default',
  activeProfile = null,
  authToken = null,
  isAdmin = false,
  canChangeTranscode = true,
  playerPreferences = null,
  onUpdatePlayerPreferences,
  disableHistory = false,
  shuffleSeed: externalShuffleSeed,
  onReshuffleFeatured,
  onOpenUpdates,
  onSwitchProfile,
  onProgressUpdated,
  onToggleWatched,
  onToggleWatchlist,
  onExitTvMode,
  renderAdminView,
}: TvReceiverScreenProps) {
  const TV_GRID_PAGE_SIZE = 6;
  const [tvAdminOpen, setTvAdminOpen] = useState(false);
  const [tvViewMode, setTvViewMode] = useState<'library' | 'categories'>('library');
  const [tvSelectedCategory, setTvSelectedCategory] = useState<'Toutes' | MediaCategory>('Toutes');
  const [sectionVisibleLimits, setSectionVisibleLimits] = useState<Record<string, number>>({});
  const getSectionLimit = (key: string) => sectionVisibleLimits[key] ?? TV_GRID_PAGE_SIZE;
  const expandSectionLimit = (key: string, nextLimit: number) =>
    setSectionVisibleLimits((prev) => ({ ...prev, [key]: nextLimit }));
  const [session, setSession] = useState<CastSessionState | null>(null);
  const [localMedia, setLocalMedia] = useState<MediaItem | null>(null);
  const [tvDetail, setTvDetail] = useState<{ item: MediaItem; seasonNumber?: number } | null>(null);
  const [streamTicket, setStreamTicket] = useState<string | null>(null);
  const [ticketLoading, setTicketLoading] = useState(false);
  const [transcodeSettings, setTranscodeSettings] = useState<TranscodeSettings | null>(null);
  const [quality, setQuality] = useState<TranscodeQuality>(() =>
    resolveInitialMediaQuality({
      mediaKind: 'video',
      preferredVideoQuality: playerPreferences?.videoQuality,
      preferredAudioQuality: playerPreferences?.audioQuality,
      settings: null,
      canChangeTranscode,
    })
  );
  const userChangedQualityRef = useRef(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [transcodeStartSec, setTranscodeStartSec] = useState(0);
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);
  const [playbackError, setPlaybackError] = useState('');
  const [connected, setConnected] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [autoplayMutedNotice, setAutoplayMutedNotice] = useState(false);
  const [needsPlaybackGesture, setNeedsPlaybackGesture] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [probedDurationSec, setProbedDurationSec] = useState(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [localTvShuffleSeed, setLocalTvShuffleSeed] = useState<number>(() =>
    createRandomShuffleSeed()
  );
  useEffect(() => {
    setLocalTvShuffleSeed(createRandomShuffleSeed());
  }, [activeAccountId, activeProfileId]);
  const activeTvShuffleSeed = externalShuffleSeed ?? localTvShuffleSeed;

  useEffect(() => {
    let active = true;
    const loadSettings = () => {
      fetch('/api/transcode/capabilities')
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { settings?: TranscodeSettings } | null) => {
          if (active && data?.settings) {
            setTranscodeSettings(data.settings);
          }
        })
        .catch(() => {});
    };
    loadSettings();
    const onUpdated = (ev: Event) => {
      const custom = ev as CustomEvent<TranscodeSettings>;
      if (custom.detail) {
        setTranscodeSettings(custom.detail);
      } else {
        loadSettings();
      }
    };
    window.addEventListener('playon:transcode-settings-updated', onUpdated);
    return () => {
      active = false;
      window.removeEventListener('playon:transcode-settings-updated', onUpdated);
    };
  }, [localMedia?.id]);

  const tvCodecCaps = useMemo(() => detectTvCodecCaps(), []);
  const supportsMseHls = useMemo(() => isMseHlsSupported(), []);
  const [safeMode, setSafeMode] = useState<boolean>(() => tvCodecCaps.isFireTvDevice);
  const [mseHlsFailed, setMseHlsFailed] = useState(false);
  const [streamRetryCount, setStreamRetryCount] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const tvRangeInputRef = useRef<HTMLInputElement | null>(null);
  const tvProgressFillRef = useRef<HTMLDivElement | null>(null);
  const tvCurrentTimeTextRef = useRef<HTMLSpanElement | null>(null);
  const tvDurationTextRef = useRef<HTMLSpanElement | null>(null);
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const authTokenRef = useRef(authToken);
  authTokenRef.current = authToken;
  const onProgressUpdatedRef = useRef(onProgressUpdated);
  onProgressUpdatedRef.current = onProgressUpdated;
  const progressMapRef = useRef(progressMap);
  progressMapRef.current = progressMap;
  const localMediaRef = useRef(localMedia);
  localMediaRef.current = localMedia;
  const localMediaIdRef = useRef<string | null>(localMedia?.id ?? null);
  localMediaIdRef.current = localMedia?.id ?? null;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const transcodeStartSecRef = useRef(transcodeStartSec);
  transcodeStartSecRef.current = transcodeStartSec;
  const scrubTimeRef = useRef<number | null>(scrubTime);
  scrubTimeRef.current = scrubTime;
  const playbackOriginRef = useRef<'local' | 'cast' | null>(null);
  const lastAppliedCastUpdatedAtRef = useRef<number>(0);
  const pendingStartPosRef = useRef<number | null>(null);
  const pendingNativeSeekRef = useRef<number | null>(null);
  const hasMediaStartedRef = useRef<boolean>(false);
  const userPausedRef = useRef<boolean>(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const lastStableResetPosRef = useRef<number>(0);
  const lastTvSyncRef = useRef<number>(0);
  const lastLocalProgressCommitRef = useRef<number>(0);
  const lastUiSyncMsRef = useRef<number>(0);
  const lastTvUpdatedAtRef = useRef<number>(0);
  const flushedTvMediaIdRef = useRef<string>('');
  const tvCreditsMarkedMediaRef = useRef<string>('');
  const isTvStoppingRef = useRef<boolean>(false);
  const seekLockUntilRef = useRef<number>(0);
  const internalReloadingRef = useRef<boolean>(false);
  const needsTranscodeStreamRef = useRef<boolean>(false);
  const lastTvPlaybackByMediaRef = useRef<
    Record<string, { media: MediaItem; posSec: number; durSec: number; ended: boolean }>
  >({});
  const isLiveTranscodeRef = useRef(false);
  const pointerScrubbingRef = useRef(false);

  const knownDuration =
    localMedia && localMedia.durationSec > 0 ? localMedia.durationSec : probedDurationSec;

  const getTvElementTranscodeOffset = useCallback((el: HTMLVideoElement | null) => {
    if (el) {
      const attr = el.getAttribute('data-transcode-start');
      if (attr !== null) {
        const parsed = Number(attr);
        if (Number.isFinite(parsed) && parsed >= 0) return parsed;
      }
    }
    return isLiveTranscodeRef.current ? transcodeStartSecRef.current : 0;
  }, []);

  const getActualCurrentTime = useCallback(() => {
    const el = videoRef.current;
    const raw = el && Number.isFinite(el.currentTime) ? el.currentTime : 0;
    const offset = getTvElementTranscodeOffset(el);
    const total = offset + raw;
    const maxDur = durationRef.current > 0 ? durationRef.current : knownDuration;
    return maxDur > 0 ? Math.min(total, maxDur) : total;
  }, [getTvElementTranscodeOffset, knownDuration]);

  const getEffectiveDuration = useCallback(() => {
    const el = videoRef.current;
    const nativeDur = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    const offset = getTvElementTranscodeOffset(el);
    if (isLiveTranscodeRef.current || offset > 0) {
      if (knownDuration > 0) return knownDuration;
      if (durationRef.current > 0) return durationRef.current;
      if (nativeDur > 0) return offset + nativeDur;
      return 0;
    }
    if (nativeDur > 0) return nativeDur;
    if (knownDuration > 0) return knownDuration;
    return durationRef.current > 0 ? durationRef.current : 0;
  }, [getTvElementTranscodeOffset, knownDuration]);

  const startLocalTvPlayback = useCallback(
    (item: MediaItem, startFromBeginning = false) => {
      playbackOriginRef.current = 'local';
      let resumeSec = 0;
      if (!startFromBeginning && !disableHistory) {
        const entry = progressMapRef.current[item.id];
        const saved =
          entry && entry.positionSec > 2
            ? entry.positionSec
            : getSavedProgress(item.id, activeProfileId, activeAccountId);
        const completed = isWatchEntryCompleted(entry, item.durationSec);
        if (saved > 2 && !completed && (item.durationSec <= 0 || saved < item.durationSec - 10)) {
          resumeSec = saved;
        }
      }
      pendingStartPosRef.current = resumeSec;
      setLocalMedia(item);
    },
    [activeAccountId, activeProfileId, disableHistory]
  );

  const attemptTvPlayback = useCallback(async (el: HTMLVideoElement) => {
    if (userPausedRef.current || isTvStoppingRef.current) return;
    try {
      await el.play();
      setNeedsPlaybackGesture(false);
      setAutoplayMutedNotice(false);
    } catch (error) {
      const errorName =
        error && typeof error === 'object' && 'name' in error
          ? String((error as { name?: string }).name || '')
          : '';
      if (errorName === 'AbortError') return;
      if (errorName !== 'NotAllowedError' || el.muted) {
        setNeedsPlaybackGesture(errorName === 'NotAllowedError');
        return;
      }

      el.muted = true;
      el.volume = 1;
      try {
        await el.play();
        setAutoplayMutedNotice(true);
        setNeedsPlaybackGesture(false);
      } catch (mutedError) {
        setAutoplayMutedNotice(false);
        const mutedErrorName =
          mutedError && typeof mutedError === 'object' && 'name' in mutedError
            ? String((mutedError as { name?: string }).name || '')
            : '';
        setNeedsPlaybackGesture(mutedErrorName === 'NotAllowedError');
      }
    }
  }, []);

  useEffect(() => {
    const activeMedia = localMediaRef.current;
    const activeTok = authTokenRef.current;
    setSafeMode(tvCodecCaps.isFireTvDevice);
    setMseHlsFailed(false);
    setFallbackLevel(0);
    setStreamRetryCount(0);
    setRetryNonce(0);
    lastStableResetPosRef.current = 0;
    setPlaybackError('');
    setAutoplayMutedNotice(false);
    setNeedsPlaybackGesture(false);
    const initialVideoQuality = resolveInitialMediaQuality({
      mediaKind: activeMedia?.mediaKind,
      preferredVideoQuality: playerPreferences?.videoQuality,
      preferredAudioQuality: playerPreferences?.audioQuality,
      settings: transcodeSettings,
      canChangeTranscode,
    });
    userChangedQualityRef.current = false;
    setStreamTicket(null);
    setTicketLoading(Boolean(activeMedia && activeTok));
    setQuality(initialVideoQuality);
    setQualityOpen(false);
    setScrubTime(null);
    isTvStoppingRef.current = false;
    internalReloadingRef.current = false;
    seekLockUntilRef.current = 0;
    lastUiSyncMsRef.current = 0;
    flushedTvMediaIdRef.current = '';
    hasMediaStartedRef.current = false;
    userPausedRef.current = false;
    pendingNativeSeekRef.current = null;

    if (!activeMedia) {
      pendingStartPosRef.current = null;
      setTranscodeStartSec(0);
      setCurrentTime(0);
      setProbedDurationSec(0);
      setDuration(0);
      isLiveTranscodeRef.current = false;
      setTicketLoading(false);
      return;
    }

    const initialStart = Math.max(0, pendingStartPosRef.current ?? 0);
    pendingStartPosRef.current = null;
    const autoTranscoded =
      tvCodecCaps.isFireTvDevice ||
      initialVideoQuality !== 'original' ||
      isLikelyTvAutoTranscoded(activeMedia, tvCodecCaps);
    isLiveTranscodeRef.current = autoTranscoded;

    if (initialStart > 2) {
      if (autoTranscoded) {
        setTranscodeStartSec(Math.floor(initialStart));
        pendingNativeSeekRef.current = null;
      } else {
        setTranscodeStartSec(0);
        pendingNativeSeekRef.current = initialStart;
      }
      setCurrentTime(initialStart);
    } else {
      setTranscodeStartSec(0);
      setCurrentTime(0);
    }

    setProbedDurationSec(0);
    setDuration(activeMedia.durationSec > 0 ? activeMedia.durationSec : 0);

    lastTvPlaybackByMediaRef.current[activeMedia.id] = {
      media: activeMedia,
      posSec: initialStart,
      durSec: activeMedia.durationSec > 0 ? activeMedia.durationSec : 0,
      ended: false,
    };

    let active = true;
    const device = getClientDeviceMeta();
    const authHeaders: Record<string, string> = {};
    if (activeTok) authHeaders.Authorization = `Bearer ${activeTok}`;

    const run = async () => {
      let ticket: string | null = null;
      if (activeTok) {
        try {
          const ticketRes = await fetch(`/api/media/${encodeURIComponent(activeMedia.id)}/stream-ticket`, {
            method: 'POST',
            headers: {
              ...authHeaders,
              'x-device-id': device.deviceId,
              'x-device-name': device.deviceName,
            },
          }).catch(() => null);
          if (ticketRes && ticketRes.ok) {
            const data = (await ticketRes.json()) as { ticket?: string };
            if (active && data.ticket) {
              ticket = data.ticket;
              setStreamTicket(data.ticket);
            }
          }
        } finally {
          if (active) setTicketLoading(false);
        }
      }

      if (activeMedia.durationSec <= 0) {
        const qs = ticket ? `?ticket=${encodeURIComponent(ticket)}` : '';
        const probeRes = await fetch(
          `/api/media/${encodeURIComponent(activeMedia.id)}/probe${qs}`,
          { headers: authHeaders }
        ).catch(() => null);
        if (probeRes && probeRes.ok) {
          const pData = (await probeRes.json()) as { durationSec?: number };
          if (active && pData.durationSec && pData.durationSec > 0) {
            setProbedDurationSec(pData.durationSec);
            setDuration((prev) => (prev > 0 ? prev : pData.durationSec || 0));
          }
        }
      }
    };

    run().catch(() => {
      if (active) setTicketLoading(false);
    });

    return () => {
      active = false;
    };
  }, [localMedia?.id, tvCodecCaps]);

  useEffect(() => {
    if (!localMedia) return;
    if (!userChangedQualityRef.current && fallbackLevel === 0) {
      const target = resolveInitialMediaQuality({
        mediaKind: localMedia.mediaKind,
        preferredVideoQuality: playerPreferences?.videoQuality,
        preferredAudioQuality: playerPreferences?.audioQuality,
        settings: transcodeSettings,
        canChangeTranscode,
      });
      if (quality !== target) {
        const currentPos = resolveRecoveryPositionSec({
          livePosSec: tvTimeHelpersRef.current.getActualCurrentTime(),
          lastKnownPosSec: lastTvPlaybackByMediaRef.current[localMedia.id]?.posSec,
          durationSec: tvTimeHelpersRef.current.getEffectiveDuration(),
          transcodeStartSec: transcodeStartSecRef.current,
        });
        if (currentPos > 2 && hasMediaStartedRef.current) {
          setTranscodeStartSec(Math.floor(currentPos));
        }
        setQuality(target);
      }
    } else if (localMedia.mediaKind !== 'audio' && transcodeSettings && fallbackLevel === 0) {
      const allowed = getAllowedVideoQualities(transcodeSettings);
      if (isVideoTranscodeQuality(quality) && !allowed.includes(quality)) {
        setQuality(resolveInitialVideoQuality(transcodeSettings));
      }
    }
  }, [localMedia?.id, localMedia?.mediaKind, playerPreferences, transcodeSettings, canChangeTranscode, fallbackLevel]);

  const syncTvProgress = useCallback(
    (mediaItem: MediaItem, posSec: number, durSec: number, force = false, ended = false) => {
      if (disableHistory || !Number.isFinite(posSec) || posSec < 1) return;
      const safeDur = Number.isFinite(durSec) && durSec > 0 ? durSec : mediaItem.durationSec || 0;
      lastTvPlaybackByMediaRef.current[mediaItem.id] = {
        media: mediaItem,
        posSec: Math.max(0, posSec),
        durSec: safeDur,
        ended,
      };
      const reachedCredits = isPlaybackAtCredits(posSec, safeDur);
      const justReachedCredits =
        (ended || reachedCredits) && tvCreditsMarkedMediaRef.current !== mediaItem.id;
      if (justReachedCredits) {
        tvCreditsMarkedMediaRef.current = mediaItem.id;
      } else if (!ended && !reachedCredits && tvCreditsMarkedMediaRef.current === mediaItem.id) {
        tvCreditsMarkedMediaRef.current = '';
      }
      const pausedBeforeEnd = force && !ended && !reachedCredits && safeDur > 0 && posSec < safeDur;
      const watchedOverride = ended || reachedCredits ? true : pausedBeforeEnd ? false : undefined;
      const now = Date.now();
      const shouldCommitLocal =
        force || ended || justReachedCredits || now - lastLocalProgressCommitRef.current >= 3500;
      let entry: WatchProgressEntry | null = null;
      let clientUpdatedAt = lastTvUpdatedAtRef.current;
      if (shouldCommitLocal) {
        lastLocalProgressCommitRef.current = now;
        clientUpdatedAt = Math.max(now, lastTvUpdatedAtRef.current + 1);
        lastTvUpdatedAtRef.current = clientUpdatedAt;
        entry = saveWatchProgress(
          mediaItem.id,
          posSec,
          false,
          safeDur,
          activeProfileId,
          mediaItem,
          activeAccountId,
          watchedOverride,
          clientUpdatedAt
        );
        if (entry) onProgressUpdatedRef.current?.(entry);
      }
      if (force || ended || justReachedCredits || now - lastTvSyncRef.current >= 4000) {
        lastTvSyncRef.current = now;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        fetch('/api/progress', {
          method: 'POST',
          headers,
          credentials: 'include',
          keepalive: force || ended || justReachedCredits,
          body: JSON.stringify({
            profileId: activeProfileId,
            mediaId: mediaItem.id,
            positionSec: Math.floor(posSec),
            durationSec: Math.floor(safeDur),
            clientUpdatedAt: entry?.updatedAt || clientUpdatedAt || now,
            ...(typeof watchedOverride === 'boolean'
              ? { watched: watchedOverride }
              : entry?.watched === true
                ? { watched: true }
                : {}),
          }),
        }).catch(() => {});
      }
    },
    [activeAccountId, activeProfileId, authToken, disableHistory]
  );

  const tvTimeHelpersRef = useRef({
    getActualCurrentTime,
    getEffectiveDuration,
    syncTvProgress,
  });
  tvTimeHelpersRef.current = {
    getActualCurrentTime,
    getEffectiveDuration,
    syncTvProgress,
  };

  useEffect(() => {
    if (!localMedia) return;
    const capturedMedia = localMedia;
    const flushWhileMounted = (markFlushed: boolean) => {
      if (flushedTvMediaIdRef.current === capturedMedia.id) return;
      const el = videoRef.current;
      const recorded = lastTvPlaybackByMediaRef.current[capturedMedia.id];
      const pos =
        el && (el.currentTime > 0 || el.ended)
          ? tvTimeHelpersRef.current.getActualCurrentTime()
          : recorded?.posSec ?? 0;
      const dur = tvTimeHelpersRef.current.getEffectiveDuration() || recorded?.durSec || 0;
      const ended = Boolean(el?.ended ?? recorded?.ended);
      if (pos >= 1) {
        tvTimeHelpersRef.current.syncTvProgress(capturedMedia, pos, dur, true, ended);
      }
      if (markFlushed) {
        flushedTvMediaIdRef.current = capturedMedia.id;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushWhileMounted(false);
    };
    const onPageLeave = () => {
      flushWhileMounted(true);
    };
    window.addEventListener('pagehide', onPageLeave);
    window.addEventListener('beforeunload', onPageLeave);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageLeave);
      window.removeEventListener('beforeunload', onPageLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      if (flushedTvMediaIdRef.current === capturedMedia.id) return;
      flushedTvMediaIdRef.current = capturedMedia.id;
      const recorded = lastTvPlaybackByMediaRef.current[capturedMedia.id];
      if (recorded && recorded.posSec >= 1) {
        tvTimeHelpersRef.current.syncTvProgress(
          capturedMedia,
          recorded.posSec,
          recorded.durSec,
          true,
          recorded.ended
        );
      }
    };
  }, [localMedia?.id]);

  useEffect(() => {
    if (!localMedia) return;
    const sendBeat = () => {
      const el = videoRef.current;
      const device = getClientDeviceMeta();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      fetch('/api/playback/heartbeat', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          mediaId: localMedia.id,
          profileId: activeProfileId,
          positionSec: Math.floor(tvTimeHelpersRef.current.getActualCurrentTime()),
          durationSec: Math.floor(tvTimeHelpersRef.current.getEffectiveDuration()),
          status: el?.paused ? 'paused' : 'playing',
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          deviceType: 'tv',
        }),
      }).catch(() => {});
    };
    sendBeat();
    const timer = window.setInterval(sendBeat, 10000);
    return () => {
      window.clearInterval(timer);
      const device = getClientDeviceMeta();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      fetch('/api/playback/stop', {
        method: 'POST',
        headers,
        credentials: 'include',
        keepalive: true,
        body: JSON.stringify({ mediaId: localMedia.id, profileId: activeProfileId, deviceId: device.deviceId }),
      }).catch(() => {});
    };
  }, [localMedia?.id, activeProfileId, authToken]);

  useEffect(() => {
    let active = true;
    let source: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let activeCode: string | null = null;

    const connectSse = (code: string) => {
      if (!active) return;
      source?.close();
      source = new EventSource(`/api/cast/events/${code}?role=receiver`);
      source.onopen = () => {
        if (active) setConnected(true);
      };
      source.onmessage = (evt) => {
        try {
          const next = JSON.parse(evt.data) as CastSessionState;
          setSession(next);
          if (next.mediaId) {
            const found = catalogRef.current.find((item) => item.id === next.mediaId) || null;
            if (found) {
              playbackOriginRef.current = 'cast';
              if (localMediaIdRef.current !== found.id) {
                pendingStartPosRef.current = next.positionSec > 0 ? next.positionSec : 0;
                setLocalMedia(found);
              }
            }
          } else if (next.status === 'idle' && playbackOriginRef.current === 'cast') {
            playbackOriginRef.current = null;
            setLocalMedia(null);
          }
        } catch {
          // Ignore malformed event
        }
      };
      source.onerror = () => {
        if (!active) return;
        setConnected(false);
        source?.close();
        source = null;
        if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
        reconnectTimer = window.setTimeout(() => {
          if (active && activeCode) connectSse(activeCode);
        }, 4000);
      };
    };

    const init = async () => {
      try {
        const res = await fetch('/api/cast/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const created = (await res.json()) as CastSessionState;
        if (!active) return;
        activeCode = created.code;
        setSession(created);
        connectSse(created.code);
      } catch {
        if (active) setConnected(false);
      }
    };

    init();
    return () => {
      active = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      source?.close();
    };
  }, []);

  const handleSeekTv = useCallback(
    (targetSec: number) => {
      const el = videoRef.current;
      if (!el || !localMedia) return;
      const maxDur = getEffectiveDuration();
      const clamped = Math.max(0, maxDur > 0 ? Math.min(targetSec, maxDur) : targetSec);
      const currentOffset = getTvElementTranscodeOffset(el);

      if (tvCurrentTimeTextRef.current) {
        tvCurrentTimeTextRef.current.textContent = formatPlayerTime(clamped);
      }
      if (tvRangeInputRef.current) {
        const sliderLimit = maxDur > 0 ? maxDur : Math.max(clamped, 1);
        tvRangeInputRef.current.max = String(sliderLimit);
        tvRangeInputRef.current.value = String(Math.min(clamped, sliderLimit));
      }
      if (tvProgressFillRef.current) {
        const sliderLimit = maxDur > 0 ? maxDur : Math.max(clamped, 1);
        tvProgressFillRef.current.style.width = `${
          sliderLimit > 0 ? Math.max(0, Math.min(100, (clamped / sliderLimit) * 100)) : 0
        }%`;
      }
      setCurrentTime(clamped);
      lastTvPlaybackByMediaRef.current[localMedia.id] = {
        media: localMedia,
        posSec: clamped,
        durSec: maxDur,
        ended: false,
      };
      syncTvProgress(localMedia, clamped, maxDur, true);

      if (!isLiveTranscodeRef.current && currentOffset === 0) {
        seekLockUntilRef.current = Date.now() + 850;
        el.currentTime = clamped;
        return;
      }

      const localTarget = clamped - currentOffset;
      let insideSeekable = false;
      if (localTarget >= 0) {
        try {
          for (let i = 0; i < el.seekable.length; i++) {
            if (localTarget >= el.seekable.start(i) && localTarget <= el.seekable.end(i)) {
              insideSeekable = true;
              break;
            }
          }
        } catch {
          insideSeekable = false;
        }
      }

      if (insideSeekable) {
        seekLockUntilRef.current = Date.now() + 850;
        el.currentTime = localTarget;
      } else {
        seekLockUntilRef.current = Date.now() + 1800;
        internalReloadingRef.current = true;
        setTranscodeStartSec(Math.floor(clamped));
      }
    },
    [getEffectiveDuration, getTvElementTranscodeOffset, localMedia, syncTvProgress]
  );

  const tvSeekHelperRef = useRef(handleSeekTv);
  tvSeekHelperRef.current = handleSeekTv;

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !session || !localMedia) return;
    // Never let an idle/unrelated Cast session overwrite or seek locally started Fire TV playback
    if (
      playbackOriginRef.current !== 'cast' ||
      session.mediaId !== localMedia.id ||
      session.status === 'idle'
    ) {
      return;
    }
    if (lastAppliedCastUpdatedAtRef.current === session.updatedAt) {
      return;
    }
    lastAppliedCastUpdatedAtRef.current = session.updatedAt;

    el.volume = session.volume;
    el.muted = session.muted;

    if (Math.abs(tvTimeHelpersRef.current.getActualCurrentTime() - session.positionSec) > 2.5) {
      tvSeekHelperRef.current(session.positionSec);
    }

    if (session.status === 'playing' && el.paused) {
      userPausedRef.current = false;
      el.play().then(
        () => setNeedsPlaybackGesture(false),
        () => setNeedsPlaybackGesture(true)
      );
    } else if (session.status === 'paused' && !el.paused) {
      userPausedRef.current = true;
      el.pause();
      setNeedsPlaybackGesture(false);
    }
  }, [session, localMedia?.id]);

  useEffect(() => {
    const onTvToggle = () => {
      const el = videoRef.current;
      if (!el) return;
      if (el.paused) {
        userPausedRef.current = false;
        void attemptTvPlayback(el);
      } else {
        userPausedRef.current = true;
        el.pause();
      }
    };
    const onTvSeek = (ev: Event) => {
      const delta = Number((ev as CustomEvent<number>).detail || 0);
      if (!Number.isFinite(delta) || delta === 0 || !localMediaRef.current) return;
      tvSeekHelperRef.current(tvTimeHelpersRef.current.getActualCurrentTime() + delta);
    };
    window.addEventListener('playon-tv-toggle', onTvToggle);
    window.addEventListener('librestream-tv-toggle', onTvToggle);
    window.addEventListener('playon-tv-seek', onTvSeek);
    return () => {
      window.removeEventListener('playon-tv-toggle', onTvToggle);
      window.removeEventListener('librestream-tv-toggle', onTvToggle);
      window.removeEventListener('playon-tv-seek', onTvSeek);
    };
  }, [attemptTvPlayback]);

  // Sync native Fire TV APK playback active flag (for lifecycle & PiP)
  useEffect(() => {
    const nativeBridge = (
      window as Window & {
        PlayOnNative?: { setVideoPlaybackActive?: (active: boolean, aspectRatio: number) => void };
      }
    ).PlayOnNative;
    if (!nativeBridge?.setVideoPlaybackActive) return;
    const el = videoRef.current;
    const aspect =
      el && el.videoWidth > 0 && el.videoHeight > 0
        ? el.videoWidth / el.videoHeight
        : 16 / 9;
    const activeVideo = Boolean(localMedia && localMedia.mediaKind !== 'audio' && isPlaying);
    try {
      nativeBridge.setVideoPlaybackActive(activeVideo, aspect);
    } catch {
      // Ignore native bridge error
    }
    return () => {
      try {
        nativeBridge.setVideoPlaybackActive?.(false, 16 / 9);
      } catch {
        // Ignore
      }
    };
  }, [localMedia?.id, localMedia?.mediaKind, isPlaying]);

  const handleStopTvPlayback = useCallback(() => {
    if (!localMedia) return;
    isTvStoppingRef.current = true;
    playbackOriginRef.current = null;
    const el = videoRef.current;
    const recorded = lastTvPlaybackByMediaRef.current[localMedia.id];
    const pos =
      el && (el.currentTime > 0 || el.ended)
        ? getActualCurrentTime()
        : recorded?.posSec ?? getActualCurrentTime();
    const dur = getEffectiveDuration() || recorded?.durSec || 0;
    const ended = Boolean(el?.ended ?? recorded?.ended);
    flushedTvMediaIdRef.current = localMedia.id;
    if (pos >= 1 || ended) {
      syncTvProgress(localMedia, pos, dur, true, ended);
    }
    const stopped = localMedia;
    setLocalMedia(null);
    setTvDetail({
      item: stopped,
      seasonNumber: isSeriesMediaItem(stopped) ? stopped.seasonNumber || 1 : undefined,
    });
  }, [getActualCurrentTime, getEffectiveDuration, localMedia, syncTvProgress]);

  // Fire TV / Android TV remote & keyboard playback shortcuts
  useEffect(() => {
    if (!localMedia) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isSlider =
        activeTag === 'INPUT' && (document.activeElement as HTMLInputElement).type === 'range';
      if (e.key === 'MediaPlayPause') {
        e.preventDefault();
        const el = videoRef.current;
        if (!el) return;
        if (el.paused) {
          userPausedRef.current = false;
          void attemptTvPlayback(el);
        } else {
          userPausedRef.current = true;
          el.pause();
        }
      } else if (e.key === 'MediaPlay') {
        e.preventDefault();
        const el = videoRef.current;
        if (el && el.paused) {
          userPausedRef.current = false;
          void attemptTvPlayback(el);
        }
      } else if (e.key === 'MediaPause') {
        e.preventDefault();
        const el = videoRef.current;
        if (el && !el.paused) {
          userPausedRef.current = true;
          el.pause();
        }
      } else if (e.key === 'MediaFastForward') {
        e.preventDefault();
        tvSeekHelperRef.current(tvTimeHelpersRef.current.getActualCurrentTime() + 15);
      } else if (e.key === 'MediaRewind') {
        e.preventDefault();
        tvSeekHelperRef.current(tvTimeHelpersRef.current.getActualCurrentTime() - 15);
      } else if (e.key === 'MediaStop') {
        e.preventDefault();
        handleStopTvPlayback();
      } else if (e.key === 'ArrowLeft' && !isSlider && activeTag !== 'BUTTON') {
        e.preventDefault();
        tvSeekHelperRef.current(tvTimeHelpersRef.current.getActualCurrentTime() - 10);
      } else if (e.key === 'ArrowRight' && !isSlider && activeTag !== 'BUTTON') {
        e.preventDefault();
        tvSeekHelperRef.current(tvTimeHelpersRef.current.getActualCurrentTime() + 10);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attemptTvPlayback, handleStopTvPlayback, localMedia?.id]);

  // Smooth rAF sync for TV progress bar without spamming React state updates
  useEffect(() => {
    if (!localMedia || !isPlaying) return;
    let rafId = 0;
    let lastReactSyncMs = 0;
    const tick = (nowMs: number) => {
      const el = videoRef.current;
      if (
        el &&
        !pointerScrubbingRef.current &&
        scrubTimeRef.current === null &&
        !internalReloadingRef.current &&
        Date.now() >= seekLockUntilRef.current
      ) {
        const pos = getActualCurrentTime();
        const dur = getEffectiveDuration();
        const maxSlider = dur > 0 ? dur : Math.max(pos, 1);
        const pct = maxSlider > 0 ? Math.max(0, Math.min(100, (pos / maxSlider) * 100)) : 0;

        if (tvCurrentTimeTextRef.current) {
          tvCurrentTimeTextRef.current.textContent = formatPlayerTime(pos);
        }
        if (tvDurationTextRef.current && dur > 0) {
          tvDurationTextRef.current.textContent = formatPlayerTime(dur);
        }
        if (tvRangeInputRef.current) {
          tvRangeInputRef.current.max = String(maxSlider);
          tvRangeInputRef.current.value = String(Math.min(pos, maxSlider));
        }
        if (tvProgressFillRef.current) {
          tvProgressFillRef.current.style.width = `${pct}%`;
        }
        if (nowMs - lastReactSyncMs >= 900) {
          lastReactSyncMs = nowMs;
          lastUiSyncMsRef.current = Date.now();
          setCurrentTime(pos);
          if (dur > 0 && Math.abs(dur - durationRef.current) >= 1) {
            setDuration(dur);
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [localMedia?.id, isPlaying, getActualCurrentTime, getEffectiveDuration]);

  // Fast Fire TV / Android TV D-pad vertical scrolling across catalog, detail & admin screens
  useEffect(() => {
    if (localMedia) return;
    const onTvBrowseKeyDown = (e: KeyboardEvent) => {
      handleTvVerticalKeyDown(e);
    };
    window.addEventListener('keydown', onTvBrowseKeyDown);
    return () => window.removeEventListener('keydown', onTvBrowseKeyDown);
  }, [localMedia]);

  // Stall recovery watchdog on Fire TV: rescue stuck/frozen streams while preserving current timestamp
  useEffect(() => {
    if (!localMedia || ticketLoading || playbackError) return;
    let lastTime = -1;
    let stalledTicks = 0;
    const timer = window.setInterval(() => {
      const el = videoRef.current;
      if (
        !el ||
        userPausedRef.current ||
        isTvStoppingRef.current ||
        internalReloadingRef.current ||
        Date.now() < seekLockUntilRef.current ||
        el.ended
      ) {
        stalledTicks = 0;
        return;
      }
      if (el.paused) {
        if (hasMediaStartedRef.current && el.readyState >= 2 && !needsPlaybackGesture) {
          void attemptTvPlayback(el);
          return;
        }
        if (needsPlaybackGesture) {
          stalledTicks = 0;
          return;
        }
      }
      const delta = lastTime >= 0 ? el.currentTime - lastTime : 0;
      lastTime = el.currentTime;
      if (!el.paused && delta >= 0.25) {
        stalledTicks = 0;
        if (Math.abs(el.currentTime - lastStableResetPosRef.current) >= 15) {
          lastStableResetPosRef.current = el.currentTime;
          setStreamRetryCount((c) => (c > 0 ? 0 : c));
        }
        return;
      }
      if (hasMediaStartedRef.current) {
        stalledTicks += 1;
        if (stalledTicks >= 7) {
          stalledTicks = 0;
          const pos = Math.floor(
            resolveRecoveryPositionSec({
              livePosSec: tvTimeHelpersRef.current.getActualCurrentTime(),
              lastKnownPosSec: lastTvPlaybackByMediaRef.current[localMedia.id]?.posSec,
              durationSec: tvTimeHelpersRef.current.getEffectiveDuration(),
              transcodeStartSec: transcodeStartSecRef.current,
            })
          );
          if (!safeMode) {
            internalReloadingRef.current = true;
            setSafeMode(true);
            setFallbackLevel(1);
            setTranscodeStartSec(pos);
            setRetryNonce((n) => n + 1);
          } else if (streamRetryCount < 5) {
            internalReloadingRef.current = true;
            setStreamRetryCount((c) => c + 1);
            if (streamRetryCount >= 2 && fallbackLevel < 2) {
              setFallbackLevel(2);
            }
            setTranscodeStartSec(pos);
            setRetryNonce((n) => n + 1);
          } else if (fallbackLevel < 2) {
            internalReloadingRef.current = true;
            setFallbackLevel(2);
            setStreamRetryCount(0);
            setTranscodeStartSec(pos);
            setRetryNonce((n) => n + 1);
          }
        }
      } else if (!hasMediaStartedRef.current && el.readyState === 0) {
        stalledTicks += 1;
        if (stalledTicks >= 10) {
          stalledTicks = 0;
          const pos = Math.floor(
            resolveRecoveryPositionSec({
              livePosSec: tvTimeHelpersRef.current.getActualCurrentTime(),
              lastKnownPosSec: lastTvPlaybackByMediaRef.current[localMedia.id]?.posSec,
              durationSec: tvTimeHelpersRef.current.getEffectiveDuration(),
              transcodeStartSec: transcodeStartSecRef.current,
            })
          );
          if (!safeMode) {
            internalReloadingRef.current = true;
            setSafeMode(true);
            setFallbackLevel(1);
            setTranscodeStartSec(pos);
            setRetryNonce((n) => n + 1);
          } else if (fallbackLevel < 2) {
            internalReloadingRef.current = true;
            setFallbackLevel(2);
            setTranscodeStartSec(pos);
            setRetryNonce((n) => n + 1);
          } else if (streamRetryCount < 3) {
            internalReloadingRef.current = true;
            setStreamRetryCount((c) => c + 1);
            setTranscodeStartSec(pos);
            setRetryNonce((n) => n + 1);
          }
        }
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [
    attemptTvPlayback,
    fallbackLevel,
    localMedia?.id,
    needsPlaybackGesture,
    playbackError,
    safeMode,
    streamRetryCount,
    ticketLoading,
  ]);

  const closeTvOverlayRef = useRef<() => boolean>(() => false);
  closeTvOverlayRef.current = () => {
    if (localMedia) {
      handleStopTvPlayback();
      return true;
    }
    if (tvDetail) {
      setTvDetail(null);
      return true;
    }
    if (tvAdminOpen) {
      setTvAdminOpen(false);
      return true;
    }
    return false;
  };

  useEffect(() => {
    const win = window as unknown as { __playonCloseActivePlayer?: () => boolean };
    win.__playonCloseActivePlayer = () => closeTvOverlayRef.current();
    return () => {
      delete win.__playonCloseActivePlayer;
    };
  }, []);

  const tvDetailSeasons = useMemo(() => {
    if (!tvDetail || !isSeriesMediaItem(tvDetail.item)) return [];
    const sName = (tvDetail.item.seriesName || '').trim().toLowerCase();
    const eps = catalog.filter(
      (c) =>
        isSeriesMediaItem(c) &&
        (sName ? (c.seriesName || '').trim().toLowerCase() === sName : c.id === tvDetail.item.id)
    );
    const seasons = Array.from(new Set((eps.length > 0 ? eps : [tvDetail.item]).map((e) => e.seasonNumber || 1)));
    return seasons.sort((a, b) => a - b);
  }, [catalog, tvDetail]);

  const tvDetailSeasonEpisodes = useMemo(() => {
    if (!tvDetail || !isSeriesMediaItem(tvDetail.item)) return [];
    const targetSeason = tvDetail.seasonNumber ?? tvDetail.item.seasonNumber ?? 1;
    const sName = (tvDetail.item.seriesName || '').trim().toLowerCase();
    const eps = catalog.filter(
      (c) =>
        isSeriesMediaItem(c) &&
        (c.seasonNumber || 1) === targetSeason &&
        (sName ? (c.seriesName || '').trim().toLowerCase() === sName : c.id === tvDetail.item.id)
    );
    return (eps.length > 0 ? eps : [tvDetail.item]).sort(
      (a, b) => (a.episodeNumber || 0) - (b.episodeNumber || 0) || a.title.localeCompare(b.title)
    );
  }, [catalog, tvDetail]);

  const tvCollections = useMemo(() => buildMediaCollections(catalog), [catalog]);

  const tvDetailCollection = useMemo(() => {
    if (!tvDetail || isSeriesMediaItem(tvDetail.item)) return null;
    return findCollectionForMedia(tvCollections, tvDetail.item);
  }, [tvCollections, tvDetail]);

  const tvWatchlistItems = useMemo(() => {
    if (!Array.isArray(watchlist) || watchlist.length === 0) return [];
    const byId = new Map(catalog.map((m) => [m.id, m]));
    const out: Array<{
      key: string;
      item: MediaItem;
      isGroupedSeries: boolean;
      seasonCount: number;
      episodeCount: number;
    }> = [];
    const seenKeys = new Set<string>();

    for (const entry of watchlist) {
      const seriesKey = normalizeSeriesLookupKey(entry.seriesName);
      if (seriesKey) {
        if (seenKeys.has(`series:${seriesKey}`)) continue;
        const episodes = catalog.filter(
          (m) =>
            isSeriesMediaItem(m) &&
            normalizeSeriesLookupKey(m.seriesName) === seriesKey
        );
        if (episodes.length === 0) continue;
        seenKeys.add(`series:${seriesKey}`);
        const grouped = groupCatalogSeriesForDisplay(episodes, progressMap)[0];
        if (!grouped) continue;
        out.push({
          key: `tv-wl-series-${seriesKey}`,
          item: grouped.item,
          isGroupedSeries: true,
          seasonCount: grouped.seasonCount || 1,
          episodeCount: grouped.episodeCount || episodes.length,
        });
      } else {
        if (seenKeys.has(`media:${entry.mediaId}`)) continue;
        const matched = byId.get(entry.mediaId);
        if (!matched) continue;
        seenKeys.add(`media:${entry.mediaId}`);
        out.push({
          key: `tv-wl-media-${matched.id}`,
          item: matched,
          isGroupedSeries: false,
          seasonCount: 0,
          episodeCount: 1,
        });
      }
    }
    return out;
  }, [catalog, progressMap, watchlist]);

  const tvFeatured = useMemo(() => {
    const eligible = catalog.filter((item) =>
      isMovieReleasedWithinLastThreeWeeksCurrentYear(item)
    );
    const shuffledEligible = seededShuffleArray(eligible, activeTvShuffleSeed);
    let combined = shuffledEligible;
    if (shuffledEligible.length < 24) {
      const seenIds = new Set(shuffledEligible.map((item) => item.id));
      const fallbackFilms = seededShuffleArray(
        catalog.filter(
          (item) =>
            !isSeriesMediaItem(item) &&
            item.category === 'Film' &&
            !seenIds.has(item.id)
        ),
        getShelfShuffleSeed(activeTvShuffleSeed, 'tv::featured-fallback')
      );
      combined = [...shuffledEligible, ...fallbackFilms];
    }
    return {
      totalEligible: combined.length,
      items: combined.slice(0, 48),
    };
  }, [catalog, activeTvShuffleSeed]);

  const tvNonSeriesItems = useMemo(
    () =>
      seededShuffleArray(
        catalog.filter((item) => !isSeriesMediaItem(item)),
        getShelfShuffleSeed(activeTvShuffleSeed, 'tv::non-series')
      ),
    [activeTvShuffleSeed, catalog]
  );

  const tvSeriesGroups = useMemo(() => {
    const seriesOnly = catalog.filter((item) => isSeriesMediaItem(item));
    const canonical = groupCatalogSeriesForDisplay(seriesOnly).sort((a, b) =>
      (a.item.seriesName || a.item.title).localeCompare(
        b.item.seriesName || b.item.title,
        'fr',
        { sensitivity: 'base' }
      )
    );
    return seededShuffleArray(
      canonical,
      getShelfShuffleSeed(activeTvShuffleSeed, 'category::series')
    );
  }, [catalog, activeTvShuffleSeed]);

  const { tvSeriesWatchedMap, tvSeasonWatchedMap } = useMemo(() => {
    const seriesStats = new Map<string, { total: number; watched: number }>();
    const seasonStats = new Map<string, { total: number; watched: number }>();
    for (const item of catalog) {
      if (!isSeriesMediaItem(item)) continue;
      const sKey = normalizeSeriesLookupKey(item.seriesName || item.title) || `id:${item.id}`;
      const isWatched = isWatchEntryCompleted(progressMap[item.id], item.durationSec);
      const prevS = seriesStats.get(sKey) || { total: 0, watched: 0 };
      prevS.total += 1;
      if (isWatched) prevS.watched += 1;
      seriesStats.set(sKey, prevS);

      const sNum = item.seasonNumber && item.seasonNumber > 0 ? Math.trunc(item.seasonNumber) : 1;
      const seaKey = `${sKey}::${sNum}`;
      const prevSea = seasonStats.get(seaKey) || { total: 0, watched: 0 };
      prevSea.total += 1;
      if (isWatched) prevSea.watched += 1;
      seasonStats.set(seaKey, prevSea);
    }
    const seriesOut = new Map<string, boolean>();
    seriesStats.forEach((v, k) => seriesOut.set(k, v.total > 0 && v.watched === v.total));
    const seasonOut = new Map<string, boolean>();
    seasonStats.forEach((v, k) => seasonOut.set(k, v.total > 0 && v.watched === v.total));
    return { tvSeriesWatchedMap: seriesOut, tvSeasonWatchedMap: seasonOut };
  }, [catalog, progressMap]);

  const isSeriesCardWatchedFast = useCallback(
    (item: MediaItem) => {
      const sKey = normalizeSeriesLookupKey(item.seriesName || item.title) || `id:${item.id}`;
      return tvSeriesWatchedMap.get(sKey) ?? false;
    },
    [tvSeriesWatchedMap]
  );

  const isSeasonCardWatchedFast = useCallback(
    (item: MediaItem, seasonNumber: number) => {
      const sKey = normalizeSeriesLookupKey(item.seriesName || item.title) || `id:${item.id}`;
      return tvSeasonWatchedMap.get(`${sKey}::${seasonNumber}`) ?? false;
    },
    [tvSeasonWatchedMap]
  );

  const tvRecentShelves = useMemo(
    () =>
      buildLibraryShelves(catalog, progressMap)
        .filter(
          (shelf) =>
            shelf.filterKind === 'remembrance' ||
            shelf.filterKind === 'valentine' ||
            shelf.filterKind === 'halloween' ||
            shelf.filterKind === 'holiday' ||
            shelf.filterKind === 'recent-films' ||
            shelf.filterKind === 'recent-series' ||
            shelf.filterKind === 'recent-seasons'
        )
        .map((shelf) =>
          shelf.filterKind === 'holiday' ||
          shelf.filterKind === 'remembrance' ||
          shelf.filterKind === 'valentine' ||
          shelf.filterKind === 'halloween'
            ? {
                ...shelf,
                entries: seededShuffleArray(
                  shelf.entries,
                  getShelfShuffleSeed(activeTvShuffleSeed, shelf.id)
                ),
              }
            : shelf
        ),
    [activeTvShuffleSeed, catalog, progressMap]
  );

  useEffect(() => {
    // Pause background cover warming while playing and cap queue to visible 6-card slices
    if (localMedia) return;
    const urls: string[] = [];
    for (const shelf of tvRecentShelves) {
      for (const entry of shelf.entries.slice(0, 6)) {
        const u = getFastCoverUrl(entry.item.backdropUrl || entry.item.posterUrl, 'thumb');
        if (u) urls.push(u);
      }
    }
    for (const item of tvNonSeriesItems.slice(0, 6)) {
      const u = getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb');
      if (u) urls.push(u);
    }
    for (const grp of tvSeriesGroups.slice(0, 6)) {
      const u = getFastCoverUrl(grp.item.backdropUrl || grp.item.posterUrl, 'thumb');
      if (u) urls.push(u);
    }
    if (urls.length > 0) {
      warmCoverUrls(urls, 18);
    }
  }, [localMedia, tvRecentShelves, tvNonSeriesItems, tvSeriesGroups]);

  const tvCategoryBuckets = useMemo(() => {
    const defs: Array<{ category: MediaCategory; label: string }> = [
      { category: 'Film', label: 'Films' },
      { category: 'Séries', label: 'Séries' },
      { category: 'Documentaire', label: 'Documentaires' },
      { category: 'Animation', label: 'Animation' },
      { category: 'Musique', label: 'Musique & Audio' },
      { category: 'Podcast', label: 'Podcasts' },
      { category: 'Personnel', label: 'Vidéos personnelles' },
    ];
    return defs
      .map((def) => {
        if (def.category === 'Séries') {
          return {
            category: def.category,
            label: def.label,
            groups: tvSeriesGroups,
          };
        }
        const items = seededShuffleArray(
          catalog
            .filter((item) => item.category === def.category && !isSeriesMediaItem(item))
            .map((item) => ({
              item,
              isGroupedSeries: false,
              episodeCount: 1,
              seasonCount: 0,
            })),
          getShelfShuffleSeed(activeTvShuffleSeed, `tv-cat::${def.category}`)
        );
        return {
          category: def.category,
          label: def.label,
          groups: items,
        };
      })
      .filter((bucket) => bucket.groups.length > 0);
  }, [activeTvShuffleSeed, catalog, tvSeriesGroups]);

  const tvStreamPlan = useMemo(() => {
    if (!localMedia) {
      return null;
    }
    const rawTvQuality: TranscodeQuality =
      fallbackLevel >= 2 &&
      (quality === 'original' || !userChangedQualityRef.current) &&
      localMedia.mediaKind !== 'audio'
        ? pickFallbackVideoQuality(2, transcodeSettings)
        : quality;
    const activeQuality: TranscodeQuality =
      localMedia.mediaKind !== 'audio' && transcodeSettings
        ? resolveEffectiveVideoQuality(rawTvQuality, transcodeSettings)
        : rawTvQuality;

    const params = buildTvCompatibleStreamParams({
      ticket: streamTicket,
      quality: activeQuality,
      safeMode,
      fallbackLevel,
      transcodeStartSec,
      retryNonce,
      caps: tvCodecCaps,
    });

    const needsTranscodeStream =
      safeMode ||
      fallbackLevel >= 1 ||
      activeQuality !== 'original' ||
      isLikelyTvAutoTranscoded(localMedia, tvCodecCaps);
    const activeTvStreamStartSec =
      needsTranscodeStream && transcodeStartSec > 0 ? Math.floor(transcodeStartSec) : 0;
    const transportMode = selectTvStreamTransport({
      isAppleWebKit: tvCodecCaps.isAppleWebKit,
      isAndroidOrFireTv: tvCodecCaps.isAndroidOrFireTv,
      isAudio: localMedia.mediaKind === 'audio',
      needsTranscodeStream,
      fallbackLevel,
      supportsMseHls,
      mseHlsFailed,
      forceH264Aac: safeMode || tvCodecCaps.isFireTvDevice || !tvCodecCaps.supportsHevc8,
    });
    const useHlsTransport = transportMode === 'apple-native-hls' || transportMode === 'mse-hls';
    const useMseHls = transportMode === 'mse-hls';

    const qs = params.toString();
    const streamPath = useHlsTransport
      ? `/api/stream/${encodeURIComponent(localMedia.id)}/hls/index.m3u8`
      : `/api/stream/${encodeURIComponent(localMedia.id)}`;
    const streamSrc = ticketLoading ? '' : qs ? `${streamPath}?${qs}` : streamPath;
    const videoKey = `${localMedia.id}-${transportMode}-${safeMode ? 'safe' : 'auto'}-f${fallbackLevel}-q${activeQuality}-s${Math.floor(transcodeStartSec)}-r${retryNonce}`;

    return {
      activeQuality,
      needsTranscodeStream,
      activeTvStreamStartSec,
      transportMode,
      useHlsTransport,
      useMseHls,
      streamSrc,
      videoKey,
    };
  }, [
    fallbackLevel,
    localMedia,
    mseHlsFailed,
    quality,
    retryNonce,
    safeMode,
    streamTicket,
    supportsMseHls,
    ticketLoading,
    transcodeSettings,
    transcodeStartSec,
    tvCodecCaps,
  ]);

  useEffect(() => {
    if (!localMedia || !tvStreamPlan?.useMseHls || !tvStreamPlan.streamSrc || playbackError) {
      return;
    }
    const videoEl = videoRef.current;
    if (!videoEl) return;
    return mountMseHlsPlayer({
      videoEl,
      src: tvStreamPlan.streamSrc,
      onManifestReady: () => {
        if (!userPausedRef.current && !isTvStoppingRef.current) {
          void attemptTvPlayback(videoEl);
        }
      },
      onFatalError: () => {
        if (isTvStoppingRef.current) return;
        const resumeAt = Math.floor(
          resolveRecoveryPositionSec({
            livePosSec: tvTimeHelpersRef.current.getActualCurrentTime(),
            lastKnownPosSec: lastTvPlaybackByMediaRef.current[localMedia.id]?.posSec,
            durationSec: tvTimeHelpersRef.current.getEffectiveDuration(),
            transcodeStartSec: transcodeStartSecRef.current,
          })
        );
        internalReloadingRef.current = true;
        setMseHlsFailed(true);
        setTranscodeStartSec(resumeAt);
        setRetryNonce((n) => n + 1);
      },
    });
  }, [
    attemptTvPlayback,
    localMedia?.id,
    playbackError,
    tvStreamPlan?.streamSrc,
    tvStreamPlan?.useMseHls,
    tvStreamPlan?.videoKey,
  ]);

  if (localMedia && tvStreamPlan) {
    const {
      activeQuality,
      needsTranscodeStream,
      activeTvStreamStartSec,
      useMseHls,
      streamSrc,
      videoKey,
    } = tvStreamPlan;
    needsTranscodeStreamRef.current = needsTranscodeStream;

    const allowedTvVideoQualities = getAllowedVideoQualities(transcodeSettings);
    const qualityOptions: Array<{ id: TranscodeQuality; label: string }> =
      localMedia.mediaKind === 'audio'
        ? [
            { id: 'original', label: 'Original' },
            { id: 'audio-lossless', label: 'Lossless (FLAC)' },
            { id: 'audio-aac', label: 'AAC 320 kbps' },
            { id: 'audio-ac3', label: 'AC3 448 kbps' },
          ]
        : allowedTvVideoQualities.map((id) => ({
            id,
            label: getVideoQualityPreset(id).shortLabel,
          }));

    const displayedTime = scrubTime !== null ? scrubTime : currentTime;
    const effectiveDurForUi =
      Number.isFinite(duration) && duration > 0
        ? duration
        : knownDuration > 0
          ? knownDuration
          : 0;
    const sliderMax = effectiveDurForUi > 0 ? effectiveDurForUi : Math.max(displayedTime, 1);
    const tvProgressPct =
      sliderMax > 0 ? Math.max(0, Math.min(100, (displayedTime / sliderMax) * 100)) : 0;

    return (
      <div className="h-[100dvh] bg-black text-[#F4F5F7] flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-[max(1.5rem,4vw)] py-3 sm:py-4 bg-[#090B10]/90 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={handleStopTvPlayback}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#171C28] text-sm font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Fiche</span>
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold truncate">{localMedia.title}</h1>
              <p className="text-xs text-[#9AA3B2] truncate">
                {localMedia.category} · {localMedia.resolution}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setQualityOpen((v) => !v)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-medium cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                qualityOpen || activeQuality !== 'original' || safeMode
                  ? 'playon-btn-primary'
                  : 'bg-[#171C28] border border-white/10 text-[#F4F5F7]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>
                {activeQuality === 'original'
                  ? 'Original'
                  : isVideoTranscodeQuality(activeQuality)
                    ? getVideoQualityPreset(activeQuality).shortLabel
                    : activeQuality.toUpperCase()}
                {safeMode ? ' · Compatible' : ''}
              </span>
            </button>

            {session && (
              <div className="text-right">
                <p className="text-xs text-[#9AA3B2]">Code TV</p>
                <p className="text-lg font-mono tabular-nums playon-text-gradient">
                  {session.code}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center bg-black px-[max(1rem,4vw)] py-3 gap-3">
          {autoplayMutedNotice && !playbackError && (
            <button
              type="button"
              onClick={() => {
                const el = videoRef.current;
                if (el) {
                  el.muted = false;
                  el.volume = 1;
                }
                setAutoplayMutedNotice(false);
              }}
              className="absolute top-6 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 px-4 py-2 rounded-xl playon-btn-primary text-xs font-semibold shadow-2xl cursor-pointer"
            >
              <VolumeX className="w-4 h-4" />
              <span>Son coupé — Appuyez pour activer l’audio</span>
            </button>
          )}
          {needsPlaybackGesture && !playbackError && (
            <button
              type="button"
              onClick={() => {
                const el = videoRef.current;
                if (!el) return;
                userPausedRef.current = false;
                el.play().then(
                  () => setNeedsPlaybackGesture(false),
                  () => {
                    setPlaybackError(
                      'Le navigateur du téléviseur bloque la lecture. Essayez le Mode TV PlayOn ou un appareil compatible DLNA.'
                    );
                    setNeedsPlaybackGesture(false);
                  }
                );
              }}
              className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 text-center cursor-pointer"
            >
              <span className="rounded-xl playon-btn-primary px-6 py-4 text-base font-semibold shadow-2xl">
                Appuyez sur OK pour démarrer le film sur le téléviseur
              </span>
            </button>
          )}
          <div className="relative w-full flex-1 min-h-0 flex items-center justify-center">
          <video
            key={videoKey}
            ref={videoRef}
            src={useMseHls ? undefined : streamSrc || undefined}
            data-transcode-start={activeTvStreamStartSec}
            poster={
              !isPlaying
                ? getFastCoverUrl(localMedia.backdropUrl || localMedia.posterUrl, 'hero') || undefined
                : undefined
            }
            autoPlay
            playsInline
            preload="auto"
            disablePictureInPicture
            controlsList="nodownload noplaybackrate"
            onLoadedData={() => {
              internalReloadingRef.current = false;
              seekLockUntilRef.current = 0;
              hasMediaStartedRef.current = true;
            }}
            onCanPlay={() => {
              internalReloadingRef.current = false;
              seekLockUntilRef.current = 0;
              hasMediaStartedRef.current = true;
            }}
            onLoadedMetadata={() => {
              internalReloadingRef.current = false;
              const el = videoRef.current;
              if (!el) return;
              if (!autoplayMutedNotice) {
                el.muted = false;
                el.volume = 1;
              }
              setPlaybackError('');
              const offset = getTvElementTranscodeOffset(el);
              const nativeDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
              const isLive =
                needsTranscodeStream ||
                offset > 0 ||
                !Number.isFinite(el.duration) ||
                el.duration <= 0;
              isLiveTranscodeRef.current = isLive;
              if (!isLive && pendingNativeSeekRef.current !== null && pendingNativeSeekRef.current > 2) {
                const seekTarget =
                  nativeDur > 0
                    ? Math.min(pendingNativeSeekRef.current, Math.max(0, nativeDur - 2))
                    : pendingNativeSeekRef.current;
                pendingNativeSeekRef.current = null;
                if (seekTarget > 2) {
                  seekLockUntilRef.current = Date.now() + 850;
                  el.currentTime = seekTarget;
                  setCurrentTime(seekTarget);
                }
              }
              const resolvedDur = isLive
                ? knownDuration > 0
                  ? knownDuration
                  : nativeDur > 0
                    ? Math.max(durationRef.current, offset + nativeDur)
                    : durationRef.current
                : nativeDur > 0
                  ? nativeDur
                  : knownDuration;
              if (resolvedDur > 0 && Math.abs(resolvedDur - durationRef.current) >= 1) {
                setDuration(resolvedDur);
              }
              if (el.paused && !userPausedRef.current) {
                void attemptTvPlayback(el);
              }
            }}
            onDurationChange={() => {
              const el = videoRef.current;
              if (!el) return;
              const offset = getTvElementTranscodeOffset(el);
              const nativeDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
              const isLive =
                needsTranscodeStream ||
                offset > 0 ||
                !Number.isFinite(el.duration) ||
                el.duration <= 0;
              isLiveTranscodeRef.current = isLive;
              const resolvedDur = isLive
                ? knownDuration > 0
                  ? knownDuration
                  : nativeDur > 0
                    ? Math.max(durationRef.current, offset + nativeDur)
                    : durationRef.current
                : nativeDur > 0
                  ? nativeDur
                  : knownDuration;
              if (resolvedDur > 0 && Math.abs(resolvedDur - durationRef.current) >= 1) {
                setDuration(resolvedDur);
              }
            }}
            onSeeked={() => {
              seekLockUntilRef.current = 0;
              const pos = getActualCurrentTime();
              const dur = getEffectiveDuration();
              const maxSlider = dur > 0 ? dur : Math.max(pos, 1);
              if (tvCurrentTimeTextRef.current) {
                tvCurrentTimeTextRef.current.textContent = formatPlayerTime(pos);
              }
              if (tvRangeInputRef.current) {
                tvRangeInputRef.current.max = String(maxSlider);
                tvRangeInputRef.current.value = String(Math.min(pos, maxSlider));
              }
              if (tvProgressFillRef.current) {
                tvProgressFillRef.current.style.width = `${
                  maxSlider > 0 ? Math.max(0, Math.min(100, (pos / maxSlider) * 100)) : 0
                }%`;
              }
              setCurrentTime(pos);
            }}
            onPlay={() => {
              userPausedRef.current = false;
              setIsPlaying(true);
            }}
            onPlaying={() => {
              internalReloadingRef.current = false;
              seekLockUntilRef.current = 0;
              hasMediaStartedRef.current = true;
              userPausedRef.current = false;
              setIsPlaying(true);
            }}
            onError={() => {
              if (!streamSrc || isTvStoppingRef.current || internalReloadingRef.current) return;
              const resumeAt = Math.floor(
                resolveRecoveryPositionSec({
                  livePosSec: getActualCurrentTime(),
                  lastKnownPosSec: lastTvPlaybackByMediaRef.current[localMedia.id]?.posSec,
                  durationSec: getEffectiveDuration(),
                  transcodeStartSec,
                })
              );
              if (!safeMode) {
                internalReloadingRef.current = true;
                setSafeMode(true);
                setFallbackLevel(1);
                setTranscodeStartSec(resumeAt);
                setRetryNonce((n) => n + 1);
              } else if (streamRetryCount < 5) {
                internalReloadingRef.current = true;
                setStreamRetryCount((c) => c + 1);
                if (streamRetryCount >= 2 && fallbackLevel < 2) {
                  setFallbackLevel(2);
                }
                setTranscodeStartSec(resumeAt);
                setRetryNonce((n) => n + 1);
              } else if (fallbackLevel < 2) {
                internalReloadingRef.current = true;
                setFallbackLevel(2);
                setStreamRetryCount(0);
                setTranscodeStartSec(resumeAt);
                setRetryNonce((n) => n + 1);
              } else {
                setPlaybackError('Flux vidéo incompatible sur cet appareil TV.');
              }
            }}
            onTimeUpdate={() => {
              const el = videoRef.current;
              if (!el || isTvStoppingRef.current || internalReloadingRef.current) return;
              if (el.currentTime > 0.2) {
                hasMediaStartedRef.current = true;
              }
              if (Date.now() < seekLockUntilRef.current) return;
              const pos = getActualCurrentTime();
              const dur = getEffectiveDuration();
              if (!pointerScrubbingRef.current && scrubTimeRef.current === null) {
                const now = Date.now();
                if (el.paused || now - lastUiSyncMsRef.current >= 900) {
                  lastUiSyncMsRef.current = now;
                  setCurrentTime(pos);
                }
              }
              if (dur > 0 && Math.abs(dur - durationRef.current) >= 1) setDuration(dur);
              if (el.currentTime > 0 || el.ended) {
                lastTvPlaybackByMediaRef.current[localMedia.id] = {
                  media: localMedia,
                  posSec: pos,
                  durSec: dur,
                  ended: Boolean(el.ended),
                };
              }
              syncTvProgress(localMedia, pos, dur, false, Boolean(el.ended));
              if (
                localMedia.mediaKind !== 'audio' &&
                !safeMode &&
                fallbackLevel === 0 &&
                !el.paused &&
                el.readyState >= 2 &&
                el.currentTime >= 4.5 &&
                el.videoWidth === 0
              ) {
                internalReloadingRef.current = true;
                setSafeMode(true);
                setTranscodeStartSec(Math.floor(pos));
                setRetryNonce((n) => n + 1);
                setFallbackLevel(1);
              }
            }}
            onPause={() => {
              if (internalReloadingRef.current) {
                setIsPlaying(false);
                return;
              }
              setIsPlaying(false);
              if (isTvStoppingRef.current || flushedTvMediaIdRef.current === localMedia.id) return;
              const el = videoRef.current;
              if (el && (el.currentTime > 0 || el.ended)) {
                const pos = getActualCurrentTime();
                const dur = getEffectiveDuration();
                setCurrentTime(pos);
                syncTvProgress(localMedia, pos, dur, true, Boolean(el.ended));
              }
            }}
            onEnded={() => {
              const el = videoRef.current;
              const dur = getEffectiveDuration();
              const pos = resolveRecoveryPositionSec({
                livePosSec: getActualCurrentTime(),
                lastKnownPosSec: lastTvPlaybackByMediaRef.current[localMedia.id]?.posSec,
                durationSec: dur,
                transcodeStartSec,
              });
              // Guard against premature stream EOF on Fire TV WebView: resume from exact spot instead of resetting to 0
              if (
                isPrematurePlaybackStop({
                  positionSec: pos,
                  durationSec: dur,
                  isUserStopping: isTvStoppingRef.current,
                }) &&
                (!safeMode || streamRetryCount < 5 || fallbackLevel < 2)
              ) {
                internalReloadingRef.current = true;
                if (!safeMode) {
                  setSafeMode(true);
                  setFallbackLevel(1);
                } else if (streamRetryCount < 5) {
                  setStreamRetryCount((c) => c + 1);
                  if (streamRetryCount >= 2 && fallbackLevel < 2) {
                    setFallbackLevel(2);
                  }
                } else if (fallbackLevel < 2) {
                  setFallbackLevel(2);
                  setStreamRetryCount(0);
                }
                setTranscodeStartSec(Math.floor(pos));
                setRetryNonce((n) => n + 1);
                return;
              }
              setIsPlaying(false);
              const finalDur = dur || Math.max(1, pos);
              flushedTvMediaIdRef.current = localMedia.id;
              syncTvProgress(localMedia, finalDur, finalDur, true, true);
              if (el) el.currentTime = el.duration || el.currentTime;
            }}
            className="w-full h-full max-h-[calc(100dvh-14.5rem)] object-contain rounded-xl bg-black pointer-events-none"
          />
          <div
            aria-hidden="true"
            onContextMenu={(e) => e.preventDefault()}
            onClick={() => {
              const el = videoRef.current;
              if (!el) return;
              if (autoplayMutedNotice) {
                el.muted = false;
                el.volume = 1;
                setAutoplayMutedNotice(false);
                if (!el.paused) return;
              }
              if (el.paused) {
                userPausedRef.current = false;
                el.muted = false;
                el.volume = 1;
                void attemptTvPlayback(el);
              } else {
                userPausedRef.current = true;
                el.pause();
              }
            }}
            className="absolute inset-0 z-[5] rounded-xl"
          />
          </div>

          {qualityOpen && (
            <div className="w-full max-w-4xl p-3 rounded-2xl bg-[#11151E] border border-white/10 flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#9AA3B2] mr-2">Qualité :</span>
              {qualityOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={!canChangeTranscode}
                  onClick={() => {
                    if (!canChangeTranscode) {
                      setQualityOpen(false);
                      return;
                    }
                    if (
                      localMedia.mediaKind !== 'audio' &&
                      isVideoTranscodeQuality(opt.id) &&
                      !allowedTvVideoQualities.includes(opt.id)
                    ) {
                      setQualityOpen(false);
                      return;
                    }
                    const pos = getActualCurrentTime();
                    internalReloadingRef.current = true;
                    userChangedQualityRef.current = true;
                    setFallbackLevel(0);
                    setStreamRetryCount(0);
                    setRetryNonce((n) => n + 1);
                    const stayTranscoded =
                      safeMode ||
                      opt.id !== 'original' ||
                      isLikelyTvAutoTranscoded(localMedia, tvCodecCaps);
                    if (!stayTranscoded) {
                      pendingNativeSeekRef.current = pos;
                      setTranscodeStartSec(0);
                    } else {
                      pendingNativeSeekRef.current = null;
                      setTranscodeStartSec(Math.floor(pos));
                    }
                    setQuality(opt.id);
                    setQualityOpen(false);
                    if (localMedia.mediaKind === 'audio') {
                      if (
                        opt.id === 'original' ||
                        opt.id === 'audio-lossless' ||
                        opt.id === 'audio-aac' ||
                        opt.id === 'audio-ac3'
                      ) {
                        onUpdatePlayerPreferences?.({ audioQuality: opt.id });
                      }
                    } else if (isVideoTranscodeQuality(opt.id)) {
                      onUpdatePlayerPreferences?.({ videoQuality: opt.id });
                    }
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                    !canChangeTranscode ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    activeQuality === opt.id
                      ? 'playon-btn-primary'
                      : 'bg-[#090B10] border border-white/10 text-[#D1D5DB]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              {localMedia.mediaKind !== 'audio' && (
                <button
                  type="button"
                  onClick={() => {
                    const pos = getActualCurrentTime();
                    const nextSafe = !safeMode;
                    internalReloadingRef.current = true;
                    setSafeMode(nextSafe);
                    setFallbackLevel(0);
                    setStreamRetryCount(0);
                    setRetryNonce((n) => n + 1);
                    const willTranscode =
                      nextSafe ||
                      activeQuality !== 'original' ||
                      isLikelyTvAutoTranscoded(localMedia, tvCodecCaps);
                    if (!willTranscode) {
                      pendingNativeSeekRef.current = pos;
                      setTranscodeStartSec(0);
                    } else {
                      pendingNativeSeekRef.current = null;
                      setTranscodeStartSec(Math.floor(pos));
                    }
                  }}
                  className={`ml-auto px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                    safeMode
                      ? 'playon-btn-primary'
                      : 'bg-[#090B10] border border-white/10 text-[#D1D5DB]'
                  }`}
                >
                  {safeMode ? 'Mode compatible H.264/AAC : Activé' : 'Mode compatible H.264/AAC : Désactivé'}
                </button>
              )}
            </div>
          )}

          {/* Synchronized TV Progress & Transport Bar (No speed selector, no mini-player) */}
          <div className="w-full max-w-5xl bg-[#090B10]/90 border border-white/10 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-3">
              <span
                ref={tvCurrentTimeTextRef}
                className="text-xs font-mono tabular-nums text-[#D1D5DB] min-w-[3.5rem]"
              >
                {formatPlayerTime(displayedTime)}
              </span>
              <div className="relative flex-1 flex items-center h-6">
                <div className="pointer-events-none absolute inset-x-0 h-1.5 rounded-full bg-white/20 overflow-hidden">
                  <div
                    ref={tvProgressFillRef}
                    className="h-full playon-gradient-bar rounded-full"
                    style={{ width: `${tvProgressPct}%` }}
                  />
                </div>
                <input
                  ref={tvRangeInputRef}
                  name="tv-seek-position"
                  type="range"
                  min={0}
                  max={sliderMax}
                  step={0.5}
                  value={Math.min(displayedTime, sliderMax)}
                  onPointerDown={() => {
                    pointerScrubbingRef.current = true;
                    setScrubTime(getActualCurrentTime());
                  }}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (tvCurrentTimeTextRef.current) {
                      tvCurrentTimeTextRef.current.textContent = formatPlayerTime(val);
                    }
                    if (tvProgressFillRef.current) {
                      tvProgressFillRef.current.style.width = `${
                        sliderMax > 0 ? Math.max(0, Math.min(100, (val / sliderMax) * 100)) : 0
                      }%`;
                    }
                    if (pointerScrubbingRef.current) setScrubTime(val);
                    else handleSeekTv(val);
                  }}
                  onPointerUp={(e) => {
                    if (pointerScrubbingRef.current) {
                      pointerScrubbingRef.current = false;
                      const val = Number((e.target as HTMLInputElement).value);
                      setScrubTime(null);
                      handleSeekTv(val);
                    }
                  }}
                  aria-label="Position de lecture TV"
                  className="relative z-10 w-full accent-[#FB923C] bg-transparent cursor-pointer h-6"
                />
              </div>
              <span
                ref={tvDurationTextRef}
                className="text-xs font-mono tabular-nums text-[#D1D5DB] min-w-[3.5rem] text-right"
              >
                {effectiveDurForUi > 0 ? formatPlayerTime(effectiveDurForUi) : '--:--'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => handleSeekTv(getActualCurrentTime() - 10)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>-10s</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const el = videoRef.current;
                  if (!el) return;
                  if (el.paused) {
                    userPausedRef.current = false;
                    void attemptTvPlayback(el);
                  } else {
                    userPausedRef.current = true;
                    el.pause();
                  }
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl playon-btn-primary text-xs font-semibold focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                <span>{isPlaying ? 'Pause' : 'Lecture'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleSeekTv(getActualCurrentTime() + 10)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <span>+10s</span>
                <RotateCw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleStopTvPlayback}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#171C28] hover:bg-[#EF4444]/85 text-xs font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop</span>
              </button>
            </div>
          </div>

          {playbackError && (
            <div className="mx-auto max-w-md p-4 rounded-2xl bg-[#11151E]/95 border border-[#EF4444]/40 text-center space-y-2">
              <AlertTriangle className="w-6 h-6 text-[#EF4444] mx-auto" />
              <p className="text-xs text-[#F4F5F7]">{playbackError}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // TV Movie / Series Season Detail View (shown after pressing Stop in TV mode)
  if (tvDetail) {
    const detailIsSeries = isSeriesMediaItem(tvDetail.item);
    const currentSeason = tvDetail.seasonNumber ?? tvDetail.item.seasonNumber ?? 1;
    const title = detailIsSeries ? tvDetail.item.seriesName || tvDetail.item.title : tvDetail.item.title;

    return (
      <div className="min-h-[100dvh] bg-[#090B10] text-[#F4F5F7] px-[max(1.25rem,2.5vw)] py-[max(1.25rem,2.5vh)] pt-[max(1.5rem,env(safe-area-inset-top))]">
        <div className="w-full max-w-none space-y-8">
          <button
            type="button"
            onClick={() => setTvDetail(null)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Catalogue TV</span>
          </button>

          <div className="rounded-2xl bg-[#11151E] border border-white/10 p-6 md:p-8 flex flex-col md:flex-row gap-6 items-start">
            {(tvDetail.item.posterUrl || tvDetail.item.backdropUrl) && (() => {
              const detailWatched = detailIsSeries
                ? isSeriesItemWatched(catalog, tvDetail.item, progressMap)
                : isWatchEntryCompleted(progressMap[tvDetail.item.id], tvDetail.item.durationSec);
              return (
                <div className="relative w-36 sm:w-44 aspect-[2/3] rounded-xl overflow-hidden border border-white/10 shrink-0">
                  <img
                    src={getFastCoverUrl(tvDetail.item.posterUrl || tvDetail.item.backdropUrl, 'hero')}
                    alt={title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  {onToggleWatched ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleWatched(tvDetail.item, detailIsSeries);
                      }}
                      aria-label={
                        detailWatched
                          ? `Vu : marquer ${title} comme non vu`
                          : `Non vu : marquer ${title} comme vu`
                      }
                      title={detailWatched ? 'Vu · cliquer pour marquer non vu' : 'Non vu · cliquer pour marquer comme vu'}
                      className={`absolute top-2 right-2 z-20 w-9 h-9 rounded-full inline-flex items-center justify-center border-2 transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                        detailWatched
                          ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                          : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                      }`}
                    >
                      {detailWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                    </button>
                  ) : (
                    <span
                      className={`pointer-events-none absolute top-2 right-2 z-20 w-9 h-9 rounded-full inline-flex items-center justify-center border-2 ${
                        detailWatched
                          ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                          : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                      }`}
                    >
                      {detailWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                    </span>
                  )}
                </div>
              );
            })()}
            <div className="space-y-3 flex-1 min-w-0">
              <p className="text-xs font-mono text-[#FDBA74] uppercase">
                {tvDetail.item.category} · {tvDetail.item.year} · {tvDetail.item.resolution}
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold text-[#F4F5F7]">{title}</h1>
              {tvDetail.item.description && (
                <p className="text-sm text-[#D1D5DB] leading-relaxed">{tvDetail.item.description}</p>
              )}
              <div className="pt-2 flex flex-wrap items-center gap-3">
                {!detailIsSeries && (() => {
                  const entry = progressMap[tvDetail.item.id];
                  const savedSec =
                    entry && entry.positionSec > 10
                      ? entry.positionSec
                      : getSavedProgress(tvDetail.item.id, activeProfileId, activeAccountId);
                  const canResume =
                    savedSec > 10 &&
                    !isWatchEntryCompleted(entry, tvDetail.item.durationSec) &&
                    (tvDetail.item.durationSec <= 0 || savedSec < tvDetail.item.durationSec - 10);
                  return canResume ? (
                    <>
                      <button
                        type="button"
                        autoFocus
                        onClick={() => startLocalTvPlayback(tvDetail.item, false)}
                        className="inline-flex items-center gap-2 px-6 py-3 rounded-xl playon-btn-primary text-sm font-semibold cursor-pointer focus:ring-2 focus:ring-[#FB923C] focus:outline-none"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        <span>Reprendre ({formatPlayerTime(savedSec)})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startLocalTvPlayback(tvDetail.item, true)}
                        className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#171C28] border border-white/15 text-sm font-semibold text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer focus:ring-2 focus:ring-[#FB923C] focus:outline-none"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>Depuis le début</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      autoFocus
                      onClick={() => startLocalTvPlayback(tvDetail.item, false)}
                      className="inline-flex items-center gap-2 px-6 py-3 rounded-xl playon-btn-primary text-sm font-semibold cursor-pointer focus:ring-2 focus:ring-[#FB923C] focus:outline-none"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>Lire maintenant</span>
                    </button>
                  );
                })()}
                {onToggleWatchlist && (() => {
                  const inWl = isMediaInWatchlist(watchlist, tvDetail.item, detailIsSeries);
                  return (
                    <button
                      type="button"
                      onClick={() => onToggleWatchlist(tvDetail.item, detailIsSeries)}
                      className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl border text-sm font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                        inWl
                          ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10]'
                          : 'bg-[#171C28] border-white/15 text-[#F4F5F7] hover:border-[#FB923C]'
                      }`}
                    >
                      {inWl ? (
                        <Bookmark className="w-4 h-4 fill-current" />
                      ) : (
                        <Plus className="w-4 h-4 stroke-[2.5]" />
                      )}
                      <span>{inWl ? 'À visionner prochainement' : '+ À visionner'}</span>
                    </button>
                  );
                })()}
              </div>
            </div>
          </div>

          {!detailIsSeries && tvDetailCollection && tvDetailCollection.movies.length > 1 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <Layers className="w-5 h-5 text-[#FB923C]" />
                <h2 className="text-xl font-bold text-[#F4F5F7]">
                  Tous les films {tvDetailCollection.title} disponibles ({tvDetailCollection.movies.length})
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {tvDetailCollection.movies.map((sagaMovie) => {
                  const isCurrent = sagaMovie.id === tvDetail.item.id;
                  const sagaWatched = isWatchEntryCompleted(progressMap[sagaMovie.id], sagaMovie.durationSec);
                  return (
                    <div
                      key={`tv-saga-${sagaMovie.id}`}
                      className={`relative p-3.5 rounded-2xl bg-[#11151E] border transition-colors flex items-center gap-4 ${
                        isCurrent
                          ? 'border-[#FB923C] ring-1 ring-[#FB923C]/50'
                          : 'border-white/10 hover:border-[#FB923C]/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setTvDetail({
                            item: sagaMovie,
                            seasonNumber: undefined,
                          })
                        }
                        className="flex items-center gap-4 flex-1 min-w-0 text-left cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none rounded-lg"
                      >
                        {sagaMovie.posterUrl || sagaMovie.backdropUrl ? (
                          <img
                            src={getFastCoverUrl(sagaMovie.posterUrl || sagaMovie.backdropUrl, 'thumb')}
                            alt={sagaMovie.title}
                            width={64}
                            height={96}
                            referrerPolicy="no-referrer"
                            loading="eager"
                            decoding="async"
                            className="w-16 aspect-[2/3] rounded-lg object-cover shrink-0 border border-white/10"
                          />
                        ) : (
                          <div className="w-16 aspect-[2/3] rounded-lg bg-[#171C28] flex items-center justify-center shrink-0">
                            <Film className="w-6 h-6 text-[#FB923C]" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-sm font-semibold text-[#F4F5F7] truncate">
                            {sagaMovie.title}
                          </p>
                          <p className="text-xs text-[#9AA3B2] tabular-nums">
                            {[
                              sagaMovie.year ? String(sagaMovie.year) : '',
                              sagaMovie.resolution,
                              formatDuration(sagaMovie.durationSec),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          {isCurrent && (
                            <span className="inline-block text-[11px] font-semibold text-[#FDBA74]">
                              Sélectionné
                            </span>
                          )}
                        </div>
                      </button>
                      {onToggleWatched ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleWatched(sagaMovie, false);
                          }}
                          aria-label={
                            sagaWatched
                              ? `Vu : marquer ${sagaMovie.title} comme non vu`
                              : `Non vu : marquer ${sagaMovie.title} comme vu`
                          }
                          className={`w-8 h-8 rounded-full inline-flex items-center justify-center border-2 shrink-0 transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                            sagaWatched
                              ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                              : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                          }`}
                        >
                          {sagaWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                        </button>
                      ) : (
                        <span
                          className={`pointer-events-none w-8 h-8 rounded-full inline-flex items-center justify-center border-2 shrink-0 ${
                            sagaWatched
                              ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                              : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                          }`}
                        >
                          {sagaWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {detailIsSeries && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {tvDetailSeasons.map((sNum) => (
                  <button
                    key={sNum}
                    type="button"
                    onClick={() => setTvDetail({ item: tvDetail.item, seasonNumber: sNum })}
                    className={`px-4 py-2 rounded-xl text-sm font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                      sNum === currentSeason
                        ? 'playon-btn-primary'
                        : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                    }`}
                  >
                    Saison {sNum}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {tvDetailSeasonEpisodes.map((ep) => {
                  const epWatched = isWatchEntryCompleted(progressMap[ep.id], ep.durationSec);
                  return (
                    <div
                      key={ep.id}
                      className="p-4 rounded-2xl bg-[#11151E] border border-white/10 hover:border-[#FB923C] flex items-center justify-between gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => startLocalTvPlayback(ep, false)}
                        className="flex items-center justify-between gap-4 flex-1 min-w-0 text-left focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none rounded-lg cursor-pointer"
                      >
                        <div className="min-w-0 space-y-1">
                          <p className="text-xs font-mono text-[#FDBA74]">
                            {formatSeriesEpisodeLabel(ep) || `Saison ${currentSeason}`}
                          </p>
                          <p className="text-sm font-semibold text-[#F4F5F7] truncate">{ep.title}</p>
                          <p className="text-xs text-[#9AA3B2] tabular-nums">
                            {formatDuration(ep.durationSec)}
                          </p>
                        </div>
                        <span className="w-10 h-10 rounded-full playon-btn-primary flex items-center justify-center shrink-0">
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </span>
                      </button>
                      {onToggleWatched ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleWatched(ep, false);
                          }}
                          aria-label={
                            epWatched
                              ? `Vu : marquer ${ep.title} comme non vu`
                              : `Non vu : marquer ${ep.title} comme vu`
                          }
                          className={`w-8 h-8 rounded-full inline-flex items-center justify-center border-2 shrink-0 transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                            epWatched
                              ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                              : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                          }`}
                        >
                          {epWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                        </button>
                      ) : (
                        <span
                          className={`pointer-events-none w-8 h-8 rounded-full inline-flex items-center justify-center border-2 shrink-0 ${
                            epWatched
                              ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                              : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                          }`}
                        >
                          {epWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#090B10] text-[#F4F5F7] px-[max(1.25rem,2.5vw)] py-[max(1.25rem,2.5vh)] pt-[max(1.5rem,env(safe-area-inset-top))]">
      <div className="w-full max-w-none space-y-8 lg:space-y-10">
        {/* 10-foot Fire TV / Android TV Header */}
        <header className="flex flex-wrap items-center justify-between gap-6 pb-6 border-b border-white/10">
          <div className="space-y-2">
            <PlayOnWordmark size="lg" suffix="TV" />
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="px-5 py-3 rounded-2xl bg-[#11151E] border border-white/10">
              <div className="flex items-center gap-2 text-xs text-[#9AA3B2]">
                <Tv className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>
                  {connected
                    ? 'Récepteur prêt · Code d’appairage'
                    : 'Connexion au serveur local...'}
                </span>
              </div>
              <p className="text-2xl font-mono font-semibold tabular-nums tracking-widest playon-text-gradient mt-1">
                {session ? `${session.code.slice(0, 3)} ${session.code.slice(3)}` : '------'}
              </p>
            </div>

            {onOpenUpdates && (() => {
              const tvClientVer = getInstalledClientAppInfo({ appMode: 'tv' }).installedClientVersion;
              const tvHasUpdate = tvClientVer
                ? Boolean(
                    updateStatus?.latestVersion &&
                      compareSemverClient(updateStatus.latestVersion, tvClientVer) > 0
                  )
                : Boolean(updateStatus?.hasUpdate);
              return (
                <button
                  type="button"
                  onClick={onOpenUpdates}
                  className={`inline-flex items-center gap-2 px-4 py-3 rounded-xl border text-sm font-medium focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                    tvHasUpdate
                      ? 'bg-[#FB923C]/20 border-[#FB923C] text-[#FDBA74] shadow-[0_0_20px_-4px_rgba(251,146,60,0.65)]'
                      : 'bg-[#171C28] border-white/10 text-[#F4F5F7]'
                  }`}
                >
                  <PlayOnUpdateIcon className="w-5 h-5" highlighted={tvHasUpdate} />
                  <span>
                    {tvHasUpdate
                      ? `MÀJ v${updateStatus?.latestVersion || ''}`
                      : tvClientVer
                        ? `v${tvClientVer}`
                        : `v${updateStatus?.currentVersion || '1.1.175'}`}
                  </span>
                </button>
              );
            })()}

            {renderAdminView && (
              <button
                type="button"
                onClick={() => setTvAdminOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <Shield className="w-4 h-4 text-[#FB923C]" />
                <span>Admin</span>
              </button>
            )}

            {onSwitchProfile && (
              <button
                type="button"
                onClick={onSwitchProfile}
                title="Changer de profil utilisateur"
                className="inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <span
                  className="w-7 h-7 rounded-full text-[#090B10] text-xs font-bold flex items-center justify-center shrink-0"
                  style={{ backgroundColor: activeProfile?.avatarColor || '#FB923C' }}
                >
                  {(
                    activeProfile?.username ||
                    activeProfile?.linkedUsername ||
                    activeProfile?.name ||
                    'P'
                  )
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
                <span className="max-w-[120px] truncate">
                  {activeProfile?.username ||
                    activeProfile?.linkedUsername ||
                    activeProfile?.name ||
                    'Profil'}
                </span>
              </button>
            )}

            {onExitTvMode && (
              <button
                type="button"
                onClick={onExitTvMode}
                className="px-5 py-3 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                Quitter le mode TV
              </button>
            )}
          </div>
        </header>

        {tvAdminOpen && renderAdminView ? (
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => setTvAdminOpen(false)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Retour au catalogue TV</span>
              </button>
              <span className="text-xs font-mono text-[#FDBA74]">Onglet Admin · TV</span>
            </div>
            {renderAdminView()}
          </div>
        ) : (
        <>

        {/* D-Pad Navigable Organized Media Catalog */}
        {catalog.length === 0 ? (
          <section className="space-y-4">
            <div className="rounded-2xl bg-[#11151E] border border-white/10 p-10 text-center text-sm text-[#9AA3B2]">
              Aucun média disponible pour le moment.
            </div>
          </section>
        ) : (
          <div className="space-y-10">
            {/* TV View Mode Switcher: Bibliothèque vs Catégories */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setTvViewMode('library')}
                className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                  tvViewMode === 'library'
                    ? 'playon-btn-primary'
                    : 'bg-[#171C28] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/50'
                }`}
              >
                <Film className="w-4 h-4" />
                <span>Bibliothèque</span>
              </button>

              <button
                type="button"
                onClick={() => setTvViewMode('categories')}
                className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                  tvViewMode === 'categories'
                    ? 'playon-btn-primary'
                    : 'bg-[#171C28] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/50'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
                <span>Catégories</span>
              </button>
            </div>

            {tvViewMode === 'categories' ? (
              <div className="space-y-8">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTvSelectedCategory('Toutes')}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                      tvSelectedCategory === 'Toutes'
                        ? 'playon-btn-primary'
                        : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                    }`}
                  >
                    Toutes ({tvCategoryBuckets.length})
                  </button>
                  {tvCategoryBuckets.map((bucket) => (
                    <button
                      key={`tv-cat-btn-${bucket.category}`}
                      type="button"
                      onClick={() => setTvSelectedCategory(bucket.category)}
                      className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                        tvSelectedCategory === bucket.category
                          ? 'playon-btn-primary'
                          : 'bg-[#11151E] border border-white/10 text-[#D1D5DB]'
                      }`}
                    >
                      {bucket.label} ({bucket.groups.length})
                    </button>
                  ))}
                </div>

                {tvCategoryBuckets
                  .filter(
                    (b) => tvSelectedCategory === 'Toutes' || b.category === tvSelectedCategory
                  )
                  .map((bucket) => (
                    <section key={`tv-cat-sec-${bucket.category}`} className="space-y-4">
                      <h2 className="text-xl font-semibold flex items-baseline gap-2.5">
                        <span>{bucket.label}</span>
                        <span className="text-xs font-mono text-[#FDBA74] tabular-nums">
                          {bucket.groups.length}
                        </span>
                      </h2>
                      {(() => {
                        const catKey = `cat:${bucket.category}`;
                        const catLimit = getSectionLimit(catKey);
                        const visibleGroups = bucket.groups.slice(0, catLimit);
                        const hasMore = bucket.groups.length > visibleGroups.length;
                        return (
                          <>
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                              {visibleGroups.map((grp) => {
                                const item = grp.item;
                                const itemWatched = grp.isGroupedSeries
                                  ? isSeriesCardWatchedFast(item)
                                  : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                                const cardTitle = grp.isGroupedSeries ? item.seriesName || item.title : item.title;
                                return (
                                  <div
                                    key={`tv-c-${bucket.category}-${item.id}`}
                                    className="playon-tv-card relative bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden"
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setTvDetail({
                                          item,
                                          seasonNumber: isSeriesMediaItem(item)
                                            ? item.seasonNumber || 1
                                            : undefined,
                                        })
                                      }
                                      className="block w-full text-left focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                                    >
                                      <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                        {item.backdropUrl || item.posterUrl ? (
                                          <img
                                            src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                            alt={cardTitle}
                                            width={480}
                                            height={270}
                                            loading="eager"
                                            decoding="async"
                                            referrerPolicy="no-referrer"
                                            className="w-full h-full object-cover"
                                          />
                                        ) : (
                                          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                                            <Play className="w-10 h-10 text-[#FB923C]" />
                                          </div>
                                        )}
                                      </div>
                                      <div className="p-4 space-y-1">
                                        <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                                          {cardTitle}
                                        </h3>
                                        <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                                          {grp.isGroupedSeries
                                            ? `Séries · ${grp.seasonCount || 1} saison(s) · ${grp.episodeCount} ép.`
                                            : [
                                                item.category,
                                                item.year ? String(item.year) : '',
                                                item.resolution,
                                                formatDuration(item.durationSec),
                                              ]
                                                .filter(Boolean)
                                                .join(' · ')}
                                        </p>
                                      </div>
                                    </button>
                                    {onToggleWatchlist && (() => {
                                      const inWl = isMediaInWatchlist(watchlist, item, grp.isGroupedSeries);
                                      return (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onToggleWatchlist(item, grp.isGroupedSeries);
                                          }}
                                          aria-label={
                                            inWl
                                              ? `Retirer ${cardTitle} de À visionner prochainement`
                                              : `Ajouter ${cardTitle} à visionner prochainement`
                                          }
                                          className={`absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center border focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                            inWl
                                              ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10]'
                                              : 'bg-[#090B10]/90 border-white/25 text-[#F4F5F7]'
                                          }`}
                                        >
                                          {inWl ? <Bookmark className="w-4 h-4 fill-current" /> : <Plus className="w-4 h-4 stroke-[2.5]" />}
                                        </button>
                                      );
                                    })()}
                                    {onToggleWatched ? (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onToggleWatched(item, grp.isGroupedSeries);
                                        }}
                                        aria-label={
                                          itemWatched
                                            ? `Vu : marquer ${cardTitle} comme non vu`
                                            : `Non vu : marquer ${cardTitle} comme vu`
                                        }
                                        className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                          itemWatched
                                            ? 'bg-[#22C55E] border-white text-white'
                                            : 'bg-[#EF4444] border-white text-white'
                                        }`}
                                      >
                                        {itemWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                      </button>
                                    ) : (
                                      <span
                                        className={`pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 ${
                                          itemWatched
                                            ? 'bg-[#22C55E] border-white text-white'
                                            : 'bg-[#EF4444] border-white text-white'
                                        }`}
                                      >
                                        {itemWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                            {(hasMore || catLimit > TV_GRID_PAGE_SIZE) && (
                              <div className="flex flex-wrap items-center gap-3 pt-2">
                                {hasMore && (
                                  <button
                                    type="button"
                                    onClick={() => expandSectionLimit(catKey, catLimit + TV_GRID_PAGE_SIZE)}
                                    className="px-5 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs font-semibold text-[#FDBA74] focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                                  >
                                    Afficher +{Math.min(TV_GRID_PAGE_SIZE, bucket.groups.length - visibleGroups.length)} ({bucket.groups.length - visibleGroups.length} restants)
                                  </button>
                                )}
                                {catLimit > TV_GRID_PAGE_SIZE && (
                                  <button
                                    type="button"
                                    onClick={() => expandSectionLimit(catKey, TV_GRID_PAGE_SIZE)}
                                    className="px-4 py-2.5 rounded-xl bg-[#11151E] border border-white/10 text-xs font-medium text-[#9AA3B2] focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                                  >
                                    Réduire (6)
                                  </button>
                                )}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </section>
                  ))}
              </div>
            ) : (
              <div className="space-y-10">
                {tvWatchlistItems.length > 0 && (() => {
                  const watchlistLimit = getSectionLimit('watchlist');
                  const visibleWatchlist = tvWatchlistItems.slice(0, watchlistLimit);
                  const hasMoreWatchlist = tvWatchlistItems.length > visibleWatchlist.length;
                  return (
                  <section className="space-y-4">
                    <h2 className="text-xl font-semibold flex items-center gap-2.5">
                      <Bookmark className="w-5 h-5 text-[#FB923C]" />
                      <span>À visionner prochainement</span>
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                      {visibleWatchlist.map((entry) => {
                        const item = entry.item;
                        const wlTitle = entry.isGroupedSeries
                          ? item.seriesName || item.title
                          : item.title;
                        const wlWatched = entry.isGroupedSeries
                          ? isSeriesCardWatchedFast(item)
                          : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                        return (
                          <div
                            key={entry.key}
                            className="playon-tv-card relative bg-[#11151E] border border-[#FB923C]/30 rounded-2xl overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setTvDetail({
                                  item,
                                  seasonNumber: entry.isGroupedSeries ? item.seasonNumber || 1 : undefined,
                                })
                              }
                              className="block w-full text-left focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                {item.backdropUrl || item.posterUrl ? (
                                  <img
                                    src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                    alt={wlTitle}
                                    width={480}
                                    height={270}
                                    loading="eager"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                                    <Play className="w-10 h-10 text-[#FB923C]" />
                                  </div>
                                )}
                              </div>
                              <div className="p-4 space-y-1">
                                <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                                  {wlTitle}
                                </h3>
                                <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                                  {entry.isGroupedSeries
                                    ? `Séries · ${entry.seasonCount} saison(s) · ${entry.episodeCount} ép.`
                                    : [
                                        item.category,
                                        item.year ? String(item.year) : '',
                                        item.resolution,
                                        formatDuration(item.durationSec),
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                </p>
                              </div>
                            </button>
                            {onToggleWatchlist && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleWatchlist(item, entry.isGroupedSeries);
                                }}
                                aria-label={`Retirer ${wlTitle} de À visionner prochainement`}
                                className="absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center bg-[#FB923C] border border-[#FDE047]/60 text-[#090B10] focus:ring-2 focus:ring-white focus:outline-none cursor-pointer"
                              >
                                <Bookmark className="w-4 h-4 fill-current" />
                              </button>
                            )}
                            {onToggleWatched && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleWatched(item, entry.isGroupedSeries);
                                }}
                                aria-label={
                                  wlWatched
                                    ? `Vu : marquer ${wlTitle} comme non vu`
                                    : `Non vu : marquer ${wlTitle} comme vu`
                                }
                                className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                  wlWatched
                                    ? 'bg-[#22C55E] border-white text-white'
                                    : 'bg-[#EF4444] border-white text-white'
                                }`}
                              >
                                {wlWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {(hasMoreWatchlist || watchlistLimit > TV_GRID_PAGE_SIZE) && (
                      <div className="flex flex-wrap items-center gap-3 pt-2">
                        {hasMoreWatchlist && (
                          <button
                            type="button"
                            onClick={() => expandSectionLimit('watchlist', watchlistLimit + TV_GRID_PAGE_SIZE)}
                            className="px-5 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs font-semibold text-[#FDBA74] focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                          >
                            Afficher +{Math.min(TV_GRID_PAGE_SIZE, tvWatchlistItems.length - visibleWatchlist.length)} ({tvWatchlistItems.length - visibleWatchlist.length} restants)
                          </button>
                        )}
                        {watchlistLimit > TV_GRID_PAGE_SIZE && (
                          <button
                            type="button"
                            onClick={() => expandSectionLimit('watchlist', TV_GRID_PAGE_SIZE)}
                            className="px-4 py-2.5 rounded-xl bg-[#11151E] border border-white/10 text-xs font-medium text-[#9AA3B2] focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                          >
                            Réduire (6)
                          </button>
                        )}
                      </div>
                    )}
                  </section>
                  );
                })()}

                <section className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-xl font-semibold flex items-center gap-2">
                      <Sparkles className="w-5 h-5 text-[#FB923C]" />
                      <span>Films à l’affiche</span>
                    </h2>
                    {tvFeatured.totalEligible > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          expandSectionLimit('featured', TV_GRID_PAGE_SIZE);
                          if (onReshuffleFeatured) onReshuffleFeatured();
                          else setLocalTvShuffleSeed(createRandomShuffleSeed());
                        }}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                      >
                        <Shuffle className="w-4 h-4 text-[#FB923C]" />
                        <span>Mélanger</span>
                      </button>
                    )}
                  </div>

                  {tvFeatured.items.length > 0 ? (() => {
                    const featuredLimit = getSectionLimit('featured');
                    const visibleFeatured = tvFeatured.items.slice(0, featuredLimit);
                    const hasMoreFeatured = tvFeatured.items.length > visibleFeatured.length;
                    return (
                    <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                      {visibleFeatured.map((item) => {
                        const featWatched = isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                        return (
                          <div
                            key={`tv-feat-${item.id}`}
                            className="playon-tv-card relative bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setTvDetail({
                                  item,
                                  seasonNumber: isSeriesMediaItem(item)
                                    ? item.seasonNumber || 1
                                    : undefined,
                                })
                              }
                              className="block w-full text-left focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                {item.backdropUrl || item.posterUrl ? (
                                  <img
                                    src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                    alt={item.title}
                                    width={480}
                                    height={270}
                                    loading="eager"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                                    <Play className="w-10 h-10 text-[#FB923C]" />
                                  </div>
                                )}
                              </div>
                              <div className="p-4 space-y-1">
                                <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                                  {item.title}
                                </h3>
                                <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                                  {[
                                    item.category,
                                    item.year ? String(item.year) : '',
                                    item.resolution,
                                    formatDuration(item.durationSec),
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              </div>
                            </button>
                            {onToggleWatchlist && (() => {
                              const isSeriesItem = isSeriesMediaItem(item);
                              const inWl = isMediaInWatchlist(watchlist, item, isSeriesItem);
                              return (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleWatchlist(item, isSeriesItem);
                                  }}
                                  aria-label={
                                    inWl
                                      ? `Retirer ${item.title} de À visionner prochainement`
                                      : `Ajouter ${item.title} à visionner prochainement`
                                  }
                                  className={`absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center border focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                    inWl
                                      ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10]'
                                      : 'bg-[#090B10]/90 border-white/25 text-[#F4F5F7]'
                                  }`}
                                >
                                  {inWl ? <Bookmark className="w-4 h-4 fill-current" /> : <Plus className="w-4 h-4 stroke-[2.5]" />}
                                </button>
                              );
                            })()}
                            {onToggleWatched ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleWatched(item, isSeriesMediaItem(item));
                                }}
                                aria-label={
                                  featWatched
                                    ? `Vu : marquer ${item.title} comme non vu`
                                    : `Non vu : marquer ${item.title} comme vu`
                                }
                                className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                  featWatched
                                    ? 'bg-[#22C55E] border-white text-white'
                                    : 'bg-[#EF4444] border-white text-white'
                                }`}
                              >
                                {featWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                              </button>
                            ) : (
                              <span
                                className={`pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 ${
                                  featWatched
                                    ? 'bg-[#22C55E] border-white text-white'
                                    : 'bg-[#EF4444] border-white text-white'
                                }`}
                              >
                                {featWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {(hasMoreFeatured || featuredLimit > TV_GRID_PAGE_SIZE) && (
                      <div className="flex flex-wrap items-center gap-3 pt-2">
                        {hasMoreFeatured && (
                          <button
                            type="button"
                            onClick={() => expandSectionLimit('featured', featuredLimit + TV_GRID_PAGE_SIZE)}
                            className="px-5 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs font-semibold text-[#FDBA74] focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                          >
                            Afficher +{Math.min(TV_GRID_PAGE_SIZE, tvFeatured.items.length - visibleFeatured.length)} ({tvFeatured.items.length - visibleFeatured.length} restants)
                          </button>
                        )}
                        {featuredLimit > TV_GRID_PAGE_SIZE && (
                          <button
                            type="button"
                            onClick={() => expandSectionLimit('featured', TV_GRID_PAGE_SIZE)}
                            className="px-4 py-2.5 rounded-xl bg-[#11151E] border border-white/10 text-xs font-medium text-[#9AA3B2] focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                          >
                            Réduire (6)
                          </button>
                        )}
                      </div>
                    )}
                    </>
                    );
                  })() : (
                    <div className="rounded-2xl bg-[#11151E] border border-white/10 px-6 py-5 text-sm text-[#9AA3B2]">
                      Aucun film sorti en {new Date().getFullYear()} sur les 3 dernières semaines pour le moment.
                    </div>
                  )}
                </section>

                {/* Jour du Souvenir (Nov 1 – Nov 14), Halloween (Oct 1 – Nov 1), Saint-Valentin (Feb 1 – Feb 20), Temps des Fêtes (Dec 1 – Jan 31), Nouveautés Films, Nouveautés Séries & Nouvelles saisons ajoutées */}
                {tvRecentShelves.map((shelf) => {
                  const recentKey = `recent:${shelf.id}`;
                  const recentLimit = getSectionLimit(recentKey);
                  const visibleEntries = shelf.entries.slice(0, recentLimit);
                  const hasMoreRecent = shelf.entries.length > visibleEntries.length;
                  const canCollapseRecent = recentLimit > TV_GRID_PAGE_SIZE;
                  const isHolidayShelf = shelf.filterKind === 'holiday';
                  const isRemembranceShelf = shelf.filterKind === 'remembrance';
                  const isValentineShelf = shelf.filterKind === 'valentine';
                  const isHalloweenShelf = shelf.filterKind === 'halloween';
                  const isSeasonalShelf =
                    isHolidayShelf || isRemembranceShelf || isValentineShelf || isHalloweenShelf;
                  const isSeasonShelf = shelf.filterKind === 'recent-seasons';
                  const isSeriesShelf = shelf.filterKind === 'recent-series' || isSeasonShelf;
                  const tvGridContent = (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                        {visibleEntries.map((entry) => {
                          const item = entry.item;
                          const sTitle = isSeriesShelf ? item.seriesName || item.title : item.title;
                          const targetSeason = entry.seasonNumber ?? (isSeriesShelf ? item.seasonNumber || 1 : undefined);
                          const cardWatched = isSeasonShelf && entry.seasonNumber
                            ? isSeasonCardWatchedFast(item, entry.seasonNumber)
                            : isSeriesShelf
                              ? isSeriesCardWatchedFast(item)
                              : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                          const subtitleParts = isSeasonShelf && entry.seasonNumber
                            ? [
                                item.year ? String(item.year) : '',
                                `Saison ${entry.seasonNumber}`,
                                `${entry.seasonEpisodeCount || 1} ép.`,
                              ].filter(Boolean)
                            : entry.seriesGroup?.isGroupedSeries
                              ? [
                                  item.year ? String(item.year) : '',
                                  entry.seriesGroup.seasonCount > 1
                                    ? `${entry.seriesGroup.seasonCount} saisons`
                                    : `${entry.seriesGroup.episodeCount} ép.`,
                                ].filter(Boolean)
                              : [
                                  item.year ? String(item.year) : '',
                                  item.resolution,
                                  formatDuration(item.durationSec),
                                ].filter(Boolean);

                          return (
                            <div
                              key={`tv-rec-${shelf.id}-${entry.key}`}
                              className="playon-tv-card relative bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setTvDetail({
                                    item,
                                    seasonNumber: targetSeason,
                                  })
                                }
                                className="block w-full text-left focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                              >
                                <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                  {item.backdropUrl || item.posterUrl ? (
                                    <img
                                      src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                      alt={sTitle}
                                      width={480}
                                      height={270}
                                      loading="eager"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                                      <Play className="w-10 h-10 text-[#FB923C]" />
                                    </div>
                                  )}
                                </div>
                                <div className="p-4 space-y-1">
                                  <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                                    {sTitle}
                                  </h3>
                                  <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                                    {subtitleParts.join(' · ')}
                                  </p>
                                </div>
                              </button>
                              {onToggleWatchlist && (() => {
                                const inWl = isMediaInWatchlist(watchlist, item, isSeriesShelf);
                                return (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onToggleWatchlist(item, isSeriesShelf);
                                    }}
                                    aria-label={
                                      inWl
                                        ? `Retirer ${sTitle} de À visionner prochainement`
                                        : `Ajouter ${sTitle} à visionner prochainement`
                                    }
                                    className={`absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center border focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                      inWl
                                        ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10]'
                                        : 'bg-[#090B10]/90 border-white/25 text-[#F4F5F7]'
                                    }`}
                                  >
                                    {inWl ? <Bookmark className="w-4 h-4 fill-current" /> : <Plus className="w-4 h-4 stroke-[2.5]" />}
                                  </button>
                                );
                              })()}
                              {onToggleWatched ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleWatched(item, isSeriesShelf);
                                  }}
                                  aria-label={
                                    cardWatched
                                      ? `Vu : marquer ${sTitle} comme non vu`
                                      : `Non vu : marquer ${sTitle} comme vu`
                                  }
                                  className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                    cardWatched
                                      ? 'bg-[#22C55E] border-white text-white'
                                      : 'bg-[#EF4444] border-white text-white'
                                  }`}
                                >
                                  {cardWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                </button>
                              ) : (
                                <span
                                  className={`pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 ${
                                    cardWatched
                                      ? 'bg-[#22C55E] border-white text-white'
                                      : 'bg-[#EF4444] border-white text-white'
                                  }`}
                                >
                                  {cardWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                </span>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  );

                  if (isSeasonalShelf) {
                    const seasonalKind = isRemembranceShelf
                      ? 'remembrance'
                      : isValentineShelf
                        ? 'valentine'
                        : isHalloweenShelf
                          ? 'halloween'
                          : 'holiday';
                    return (
                      <SeasonalShelfSection
                        key={`tv-recent-${shelf.id}`}
                        kind={seasonalKind}
                        title={shelf.title}
                        variant="tv"
                        actionLabel={
                          hasMoreRecent
                            ? `Afficher +${Math.min(TV_GRID_PAGE_SIZE, shelf.entries.length - visibleEntries.length)}`
                            : 'Réduire (6)'
                        }
                        onAction={
                          hasMoreRecent
                            ? () => expandSectionLimit(recentKey, recentLimit + TV_GRID_PAGE_SIZE)
                            : canCollapseRecent
                              ? () => expandSectionLimit(recentKey, TV_GRID_PAGE_SIZE)
                              : undefined
                        }
                      >
                        {tvGridContent}
                      </SeasonalShelfSection>
                    );
                  }

                  return (
                    <section
                      key={`tv-recent-${shelf.id}`}
                      className="rounded-3xl border border-[#FB923C]/15 bg-gradient-to-br from-[#1B1720] via-[#11151E] to-[#0C1018] p-4 sm:p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Sparkles className="w-5 h-5 shrink-0 text-[#FDBA74]" />
                          <h2 className="text-xl font-bold text-[#F4F5F7] truncate">{shelf.title}</h2>
                          <span className="shrink-0 rounded-full border border-[#FB923C]/30 bg-[#FB923C]/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.16em] text-[#FDBA74]">
                            Récent
                          </span>
                        </div>
                        {(hasMoreRecent || canCollapseRecent) && (
                          <div className="flex flex-wrap items-center gap-2">
                            {hasMoreRecent && (
                              <button
                                type="button"
                                onClick={() => expandSectionLimit(recentKey, recentLimit + TV_GRID_PAGE_SIZE)}
                                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-semibold text-[#FDBA74] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                              >
                                <span>
                                  Afficher +{Math.min(TV_GRID_PAGE_SIZE, shelf.entries.length - visibleEntries.length)} ({shelf.entries.length - visibleEntries.length} restants)
                                </span>
                              </button>
                            )}
                            {canCollapseRecent && (
                              <button
                                type="button"
                                onClick={() => expandSectionLimit(recentKey, TV_GRID_PAGE_SIZE)}
                                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#11151E] border border-white/10 text-xs font-medium text-[#9AA3B2] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                              >
                                <span>Réduire (6)</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      {tvGridContent}
                    </section>
                  );
                })}

                {/* Unified Non-Series Library (all non-series categories grouped in 1 section) */}
                {tvNonSeriesItems.length > 0 && (() => {
                  const nonSeriesLimit = getSectionLimit('non-series');
                  const visibleMovies = tvNonSeriesItems.slice(0, nonSeriesLimit);
                  const hasMoreMovies = tvNonSeriesItems.length > visibleMovies.length;
                  return (
                    <section className="space-y-4">
                      <h2 className="text-xl font-semibold flex items-baseline gap-2.5">
                        <span>Films &amp; Médias</span>
                        <span className="text-xs font-mono text-[#FDBA74] tabular-nums">
                          {tvNonSeriesItems.length}
                        </span>
                      </h2>
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                        {visibleMovies.map((item) => {
                          const libWatched = isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                          return (
                            <div
                              key={`tv-lib-${item.id}`}
                              className="playon-tv-card relative bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setTvDetail({
                                    item,
                                    seasonNumber: undefined,
                                  })
                                }
                                className="block w-full text-left focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                              >
                                <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                  {item.backdropUrl || item.posterUrl ? (
                                    <img
                                      src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                      alt={item.title}
                                      width={480}
                                      height={270}
                                      loading="eager"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                                      <Play className="w-10 h-10 text-[#FB923C]" />
                                    </div>
                                  )}
                                </div>
                                <div className="p-4 space-y-1">
                                  <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                                    {item.title}
                                  </h3>
                                  <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                                    {[
                                      isAdmin ? item.sourceLabel || '' : '',
                                      item.category,
                                      item.year ? String(item.year) : '',
                                      item.resolution,
                                      formatDuration(item.durationSec),
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                </div>
                              </button>
                              {onToggleWatchlist && (() => {
                                const inWl = isMediaInWatchlist(watchlist, item, false);
                                return (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onToggleWatchlist(item, false);
                                    }}
                                    aria-label={
                                      inWl
                                        ? `Retirer ${item.title} de À visionner prochainement`
                                        : `Ajouter ${item.title} à visionner prochainement`
                                    }
                                    className={`absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center border focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                      inWl
                                        ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10]'
                                        : 'bg-[#090B10]/90 border-white/25 text-[#F4F5F7]'
                                    }`}
                                  >
                                    {inWl ? <Bookmark className="w-4 h-4 fill-current" /> : <Plus className="w-4 h-4 stroke-[2.5]" />}
                                  </button>
                                );
                              })()}
                              {onToggleWatched ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleWatched(item, false);
                                  }}
                                  aria-label={
                                    libWatched
                                      ? `Vu : marquer ${item.title} comme non vu`
                                      : `Non vu : marquer ${item.title} comme vu`
                                  }
                                  className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                    libWatched
                                      ? 'bg-[#22C55E] border-white text-white'
                                      : 'bg-[#EF4444] border-white text-white'
                                  }`}
                                >
                                  {libWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                </button>
                              ) : (
                                <span
                                  className={`pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 ${
                                    libWatched
                                      ? 'bg-[#22C55E] border-white text-white'
                                      : 'bg-[#EF4444] border-white text-white'
                                  }`}
                                >
                                  {libWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      {(hasMoreMovies || nonSeriesLimit > TV_GRID_PAGE_SIZE) && (
                        <div className="flex flex-wrap items-center gap-3 pt-2">
                          {hasMoreMovies && (
                            <button
                              type="button"
                              onClick={() => expandSectionLimit('non-series', nonSeriesLimit + TV_GRID_PAGE_SIZE)}
                              className="px-5 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs font-semibold text-[#FDBA74] focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              Afficher +{Math.min(TV_GRID_PAGE_SIZE, tvNonSeriesItems.length - visibleMovies.length)} ({tvNonSeriesItems.length - visibleMovies.length} restants)
                            </button>
                          )}
                          {nonSeriesLimit > TV_GRID_PAGE_SIZE && (
                            <button
                              type="button"
                              onClick={() => expandSectionLimit('non-series', TV_GRID_PAGE_SIZE)}
                              className="px-4 py-2.5 rounded-xl bg-[#11151E] border border-white/10 text-xs font-medium text-[#9AA3B2] focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              Réduire (6)
                            </button>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })()}

                {/* Standalone Series Section */}
                {tvSeriesGroups.length > 0 && (() => {
                  const seriesLimit = getSectionLimit('series');
                  const visibleSeries = tvSeriesGroups.slice(0, seriesLimit);
                  const hasMoreSeries = tvSeriesGroups.length > visibleSeries.length;
                  return (
                    <section className="space-y-4">
                      <h2 className="text-xl font-semibold flex items-baseline gap-2.5">
                        <Tv className="w-5 h-5 text-[#FB923C] self-center" />
                        <span>Séries</span>
                        <span className="text-xs font-mono text-[#FDBA74] tabular-nums">
                          {tvSeriesGroups.length}
                        </span>
                      </h2>
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                        {visibleSeries.map((grp) => {
                          const item = grp.item;
                          const sWatched = isSeriesCardWatchedFast(item);
                          const sTitle = item.seriesName || item.title;
                          return (
                            <div
                              key={`tv-series-${item.id}`}
                              className="playon-tv-card relative bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setTvDetail({
                                    item,
                                    seasonNumber: item.seasonNumber || 1,
                                  })
                                }
                                className="block w-full text-left focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                              >
                                <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                  {item.backdropUrl || item.posterUrl ? (
                                    <img
                                      src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                      alt={sTitle}
                                      width={480}
                                      height={270}
                                      loading="eager"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                                      <Tv className="w-10 h-10 text-[#FB923C]" />
                                    </div>
                                  )}
                                </div>
                                <div className="p-4 space-y-1">
                                  <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                                    {sTitle}
                                  </h3>
                                  <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                                    {[
                                      'Séries',
                                      `${grp.seasonCount || 1} saison(s)`,
                                      `${grp.episodeCount} ép.`,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                </div>
                              </button>
                              {onToggleWatchlist && (() => {
                                const inWl = isMediaInWatchlist(watchlist, item, true);
                                return (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onToggleWatchlist(item, true);
                                    }}
                                    aria-label={
                                      inWl
                                        ? `Retirer ${sTitle} de À visionner prochainement`
                                        : `Ajouter ${sTitle} à visionner prochainement`
                                    }
                                    className={`absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center border focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                      inWl
                                        ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10]'
                                        : 'bg-[#090B10]/90 border-white/25 text-[#F4F5F7]'
                                    }`}
                                  >
                                    {inWl ? <Bookmark className="w-4 h-4 fill-current" /> : <Plus className="w-4 h-4 stroke-[2.5]" />}
                                  </button>
                                );
                              })()}
                              {onToggleWatched ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleWatched(item, true);
                                  }}
                                  aria-label={
                                    sWatched
                                      ? `Vu : marquer la série ${sTitle} comme non vue`
                                      : `Non vu : marquer la série ${sTitle} comme vue`
                                  }
                                  className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                    sWatched
                                      ? 'bg-[#22C55E] border-white text-white'
                                      : 'bg-[#EF4444] border-white text-white'
                                  }`}
                                >
                                  {sWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                </button>
                              ) : (
                                <span
                                  className={`pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 ${
                                    sWatched
                                      ? 'bg-[#22C55E] border-white text-white'
                                      : 'bg-[#EF4444] border-white text-white'
                                  }`}
                                >
                                  {sWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      {(hasMoreSeries || seriesLimit > TV_GRID_PAGE_SIZE) && (
                        <div className="flex flex-wrap items-center gap-3 pt-2">
                          {hasMoreSeries && (
                            <button
                              type="button"
                              onClick={() => expandSectionLimit('series', seriesLimit + TV_GRID_PAGE_SIZE)}
                              className="px-5 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs font-semibold text-[#FDBA74] focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              Afficher +{Math.min(TV_GRID_PAGE_SIZE, tvSeriesGroups.length - visibleSeries.length)} ({tvSeriesGroups.length - visibleSeries.length} restants)
                            </button>
                          )}
                          {seriesLimit > TV_GRID_PAGE_SIZE && (
                            <button
                              type="button"
                              onClick={() => expandSectionLimit('series', TV_GRID_PAGE_SIZE)}
                              className="px-4 py-2.5 rounded-xl bg-[#11151E] border border-white/10 text-xs font-medium text-[#9AA3B2] focus:ring-2 focus:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              Réduire (6)
                            </button>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })()}
              </div>
            )}
          </div>
        )}
        </>
        )}
      </div>
    </div>
  );
}
