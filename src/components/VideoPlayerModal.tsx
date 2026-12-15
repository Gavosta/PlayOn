import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertTriangle,
  Airplay,
  Cast,
  Check,
  Copy,
  Download,
  Film,
  Lock,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Send,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Tv,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AudioTrackInfo,
  MediaItem,
  TranscodeAudioLayout,
  TranscodeBitDepth,
  TranscodeQuality,
  TranscodeSettings,
  NetworkStatus,
  UserPlayerPreferences,
  VideoTranscodeQuality,
  WatchPartyState,
  WatchProgressEntry,
} from '../types/media';
import {
  getAllowedVideoQualities,
  getVideoQualityPreset,
  isVideoTranscodeQuality,
  pickFallbackVideoQuality,
  resolveEffectiveVideoQuality,
  resolveInitialMediaQuality,
  resolveInitialVideoQuality,
} from '../utils/transcodePresets';
import {
  formatPlayerTime,
  getClientDeviceMeta,
  getFastCoverUrl,
  getSavedProgress,
  isPlaybackAtCredits,
  normalizeAudioLangCode,
  normalizeSeriesLookupKey,
  resolvePreferredAudioTrackIndex,
  saveWatchProgress,
} from '../utils/format';
import { createVaultPlaybackUrl, downloadMediaToVault } from '../utils/offlineVault';
import { isIOSDevice } from '../utils/device';
import { getPlayOnServerOrigin } from '../utils/clientVersion';
import {
  getWatchPartyPositionAt,
  shouldApplyWatchPartySeek,
  shouldRestartTranscodedPlaybackForPartySeek,
} from '../utils/watchPartySync';
import type { CreateWatchPartyOptions } from './CastView';
import { isSeriesMediaItem } from './MediaDetailView';
import { resolveAdjacentMediaItems } from '../utils/playerQueue';
import { isAmazonFireTvApp, isPrematurePlaybackStop } from '../utils/tvPlaybackStrategy';

type AirPlayVideoElement = HTMLMediaElement & {
  webkitShowPlaybackTargetPicker?: () => void;
  webkitCurrentPlaybackTargetIsWireless?: boolean;
};

interface DlnaDevice {
  id: string;
  name: string;
  model: string;
  host: string;
}

type MiniCorner = 'nw' | 'ne' | 'sw' | 'se';
interface MiniRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MINI_RECT_STORAGE_KEY = 'playon_mini_player_rect_v1';

function getDefaultMiniRect(): MiniRect {
  if (typeof window === 'undefined') {
    return { x: 16, y: 16, w: 320, h: 180 };
  }
  const vw = window.innerWidth || 390;
  const vh = window.innerHeight || 844;
  const isCompact = vw < 640;
  const w = isCompact ? Math.max(196, Math.min(260, Math.round(vw * 0.54))) : Math.min(380, Math.round(vw * 0.34));
  const h = Math.round((w * 9) / 16);
  return {
    x: Math.max(12, vw - w - 14),
    y: Math.max(56, vh - h - 18),
    w,
    h,
  };
}

function clampMiniRect(rect: MiniRect, aspectRatio = 16 / 9): MiniRect {
  if (typeof window === 'undefined') return rect;
  const vw = Math.max(240, window.innerWidth || 390);
  const vh = Math.max(240, window.innerHeight || 844);
  const marginX = 8;
  const topMargin = 12;
  const bottomMargin = 12;
  const safeAspect = Number.isFinite(aspectRatio) ? Math.max(1.15, Math.min(2.35, aspectRatio)) : 16 / 9;
  const minW = Math.min(176, vw - marginX * 2);
  const maxWByHeight = Math.round((vh - topMargin - bottomMargin) * safeAspect);
  const maxW = Math.max(minW, Math.min(vw - marginX * 2, 720, maxWByHeight));
  const w = Math.max(minW, Math.min(maxW, Math.round(rect.w)));
  const h = Math.max(100, Math.round(w / safeAspect));
  const x = Math.max(marginX, Math.min(vw - w - marginX, Math.round(rect.x)));
  const y = Math.max(topMargin, Math.min(vh - h - bottomMargin, Math.round(rect.y)));
  return { x, y, w, h };
}

const HIDE_CONTROLS_DELAY_MS = 10_000;
const SKIP_SECONDS = 10;

const DIRECT_CONTAINER_EXTS = [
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

interface ClientCodecCaps {
  supportsHevc8: boolean;
  supportsHevc10: boolean;
  supportsAc3: boolean;
  supportsEac3: boolean;
  supportsAv1: boolean;
  isAppleWebKit: boolean;
  isAndroidOrFireTv: boolean;
  isFireTvDevice: boolean;
}

function detectClientCodecCaps(): ClientCodecCaps {
  if (typeof document === 'undefined') {
    return {
      supportsHevc8: false,
      supportsHevc10: false,
      supportsAc3: false,
      supportsEac3: false,
      supportsAv1: false,
      isAppleWebKit: false,
      isAndroidOrFireTv: false,
      isFireTvDevice: false,
    };
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const nativePlatform =
    typeof window !== 'undefined'
      ? (
          window as Window & { PlayOnNative?: { getPlatform?: () => string } }
        ).PlayOnNative?.getPlatform?.() || null
      : null;
  const isNativeWebView =
    /PlayOnAndroid|PlayOnFireTV|PlayOnIOS|PlayOnMac/i.test(ua);
  const isFireTvDevice = isAmazonFireTvApp({ userAgent: ua, nativePlatform });
  const isAndroidOrFireTv =
    isFireTvDevice || /PlayOnAndroid|Android/i.test(ua);
  const isAppleTouchMac =
    /Macintosh/i.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1;
  const isAppleWebKit =
    isAppleTouchMac ||
    /PlayOnIOS|PlayOnMac|iPhone|iPad|iPod/i.test(ua) ||
    (/^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(ua) && !/android/i.test(ua));

  const v = document.createElement('video');
  const check = (mime: string) => {
    try {
      return v.canPlayType(mime) === 'probably';
    } catch {
      return false;
    }
  };
  const rawHevc8 =
    check('video/mp4; codecs="hvc1.1.6.L120.B0"') ||
    check('video/mp4; codecs="hev1.1.6.L120.B0"');
  const rawHevc10 =
    check('video/mp4; codecs="hvc1.2.4.L120.B0"') ||
    check('video/mp4; codecs="hev1.2.4.L120.B0"');
  const rawAc3 = check('audio/mp4; codecs="ac-3"') || check('video/mp4; codecs="ac-3"');
  const rawEac3 = check('audio/mp4; codecs="ec-3"') || check('video/mp4; codecs="ec-3"');

  // Chromium, Edge WebView2, Android WebView & Fire TV frequently claim 'probably' for HEVC/AC3/EAC3/AV1
  // yet output black frames or silent audio; restrict native HEVC/AC3/EAC3 flags strictly to Apple WebKit.
  return {
    supportsHevc8: isAppleWebKit && rawHevc8,
    supportsHevc10: isAppleWebKit && rawHevc10,
    supportsAc3: isAppleWebKit && rawAc3,
    supportsEac3: isAppleWebKit && rawEac3,
    supportsAv1: !isNativeWebView && !isAppleWebKit && check('video/mp4; codecs="av01.0.04M.08"'),
    isAppleWebKit,
    isAndroidOrFireTv,
    isFireTvDevice,
  };
}

function getDecodedVideoFrameCount(videoEl: HTMLVideoElement | null): number | undefined {
  if (!videoEl) return undefined;
  const legacyFrames = (videoEl as HTMLVideoElement & { webkitDecodedFrameCount?: number })
    .webkitDecodedFrameCount;
  if (typeof legacyFrames === 'number') return legacyFrames;
  const qualityStats = videoEl.getVideoPlaybackQuality?.();
  if (qualityStats && typeof qualityStats.totalVideoFrames === 'number') {
    return qualityStats.totalVideoFrames;
  }
  return undefined;
}

function isLikelyAutoTranscoded(item: MediaItem, caps?: ClientCodecCaps): boolean {
  const fname = (item.filename || '').toLowerCase();
  const hasKnownDirectExt = DIRECT_CONTAINER_EXTS.some((ext) => fname.endsWith(ext));
  if (fname && !hasKnownDirectExt) {
    return true;
  }
  const vc = (item.videoCodec || '').toLowerCase();
  const isTenBit =
    (item.bitDepth !== undefined && item.bitDepth >= 10) ||
    /10-bit|10bit|12-bit|12bit|high 10|main 10|yuv420p10|yuv422|yuv444/.test(vc);
  const isHevc = vc.includes('hevc') || vc.includes('h.265') || vc.includes('h265');

  if (isHevc) {
    if (isTenBit ? !caps?.supportsHevc10 : !caps?.supportsHevc8) return true;
  } else if (isTenBit) {
    return true;
  } else if (vc.includes('av1') && !caps?.supportsAv1) {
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
    if (!caps?.supportsEac3) return true;
  } else if (ac.includes('ac3')) {
    if (!caps?.supportsAc3) return true;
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

interface VideoPlayerModalProps {
  media: MediaItem | null;
  catalog?: MediaItem[];
  network: NetworkStatus | null;
  watchPartyConnection?: 'idle' | 'connected' | 'reconnecting' | 'disconnected';
  initialTrailerMode?: boolean;
  startFromBeginning?: boolean;
  disableHistory: boolean;
  isDownloadedOffline: boolean;
  allowOfflineDownloads?: boolean;
  canCastTv?: boolean;
  canUseWatchParty?: boolean;
  canChangeTranscode?: boolean;
  authToken: string | null;
  streamTicket: string | null;
  ticketLoading?: boolean;
  activeAccountId?: string;
  activeProfileId?: string;
  playerPreferences?: UserPlayerPreferences | null;
  onUpdatePlayerPreferences?: (
    patch: Partial<UserPlayerPreferences>,
    immediate?: boolean
  ) => void;
  onResetPlayerPreferences?: () => void;
  onProgressUpdated?: (entry: WatchProgressEntry) => void;
  watchParty: WatchPartyState | null;
  watchPartyUserName: string;
  onClose: () => void;
  onStop?: (media: MediaItem) => void;
  onSwitchMedia?: (next: MediaItem) => void;
  onCastToCode: (code: string, media: MediaItem) => Promise<void>;
  activeCastCode: string;
  onVaultChanged: () => Promise<void>;
  onCreateWatchParty: (options: CreateWatchPartyOptions) => Promise<void>;
  onJoinWatchParty: (roomCode: string, userName: string) => Promise<void>;
  onSyncWatchParty: (patch: {
    mediaId?: string;
    autoPlayNextEpisode?: boolean;
    status?: 'playing' | 'paused';
    positionSec?: number;
  }) => Promise<void>;
  onSendPartyChat: (text: string) => Promise<void>;
  onLeaveWatchParty: () => void;
}

export function VideoPlayerModal({
  media,
  catalog = [],
  network,
  watchPartyConnection = 'idle',
  initialTrailerMode = false,
  startFromBeginning = false,
  disableHistory,
  isDownloadedOffline,
  allowOfflineDownloads = false,
  canCastTv = true,
  canUseWatchParty = true,
  canChangeTranscode = true,
  authToken,
  streamTicket,
  ticketLoading = false,
  activeAccountId,
  activeProfileId = 'default',
  playerPreferences = null,
  onUpdatePlayerPreferences,
  onResetPlayerPreferences,
  onProgressUpdated,
  watchParty,
  watchPartyUserName,
  onClose,
  onStop,
  onSwitchMedia,
  onCastToCode,
  activeCastCode,
  onVaultChanged,
  onCreateWatchParty,
  onJoinWatchParty,
  onSyncWatchParty,
  onSendPartyChat,
  onLeaveWatchParty,
}: VideoPlayerModalProps) {
  const mediaElRef = useRef<HTMLMediaElement | null>(null);
  const isIOSClient =
    typeof navigator !== 'undefined' &&
    isIOSDevice(navigator.userAgent || '', navigator.platform || '', navigator.maxTouchPoints);
  const isNativeWebView =
    typeof navigator !== 'undefined' &&
    /PlayOnAndroid|PlayOnFireTV|PlayOnIOS|PlayOnMac/i.test(navigator.userAgent || '');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const isApplyingRemoteSync = useRef(false);
  const lastServerSyncRef = useRef<number>(0);
  const silentAudioCheckedRef = useRef(false);
  const zeroFrameCheckedRef = useRef(false);

  const hasAppliedInitialResumeRef = useRef(false);
  const pendingNativeSeekRef = useRef<number | null>(null);
  const isLiveTranscodeRef = useRef(false);
  const pointerScrubbingRef = useRef(false);
  const seekLockUntilRef = useRef(0);
  const targetSeekTimeRef = useRef<number | null>(null);
  const userPausedRef = useRef(false);
  const recentLocalPauseUntilRef = useRef(0);
  const playAttemptTokenRef = useRef(0);
  const internalReloadingRef = useRef(false);
  const isClosedOrUnmountedRef = useRef(false);
  const hasExitedAndFlushedRef = useRef(false);
  const flushedMediaIdRef = useRef('');
  const lastClientUpdatedAtRef = useRef(0);
  const lastKnownPlaybackByMediaRef = useRef<
    Record<string, { media: MediaItem; posSec: number; durSec: number; ended: boolean }>
  >({});
  const controlsWereHiddenOnTouchRef = useRef(false);
  const hasMediaStartedRef = useRef(false);
  const airPlayTargetActiveRef = useRef(false);
  const bufferingStartedAtRef = useRef<number | null>(null);
  const stallTimestampsRef = useRef<number[]>([]);
  const lastMonitorTimeRef = useRef<number>(-1);
  const lastAdvancingTimeRef = useRef<number>(0);
  const freezeWatchRef = useRef<{ lastTime: number; lastFrames: number; stuckTicks: number }>({
    lastTime: 0,
    lastFrames: -1,
    stuckTicks: 0,
  });
  const historyPushedRef = useRef(false);
  const closingViaUiRef = useRef(false);
  const initialTicketSnapshotRef = useRef<{ mediaId: string; ticket: string | null }>({
    mediaId: '',
    ticket: null,
  });
  const prematureEofRetriesRef = useRef(0);

  const clientCaps = useMemo(() => detectClientCodecCaps(), []);
  const isFireTvApp = clientCaps.isFireTvDevice;

  const [isPlaying, setIsPlaying] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const controlsVisibleRef = useRef(true);
  controlsVisibleRef.current = controlsVisible;
  const [isMiniMode, setIsMiniMode] = useState(false);
  const [isExternalPipActive, setIsExternalPipActive] = useState(false);
  const [isOsPipActive, setIsOsPipActive] = useState(false);
  const isMiniModeRef = useRef(false);
  isMiniModeRef.current = isMiniMode;
  const isOsPipActiveRef = useRef(false);
  isOsPipActiveRef.current = isOsPipActive;
  const wasMiniBeforeOsPipRef = useRef(false);
  const [miniControlsVisible, setMiniControlsVisible] = useState(true);
  const miniHideTimerRef = useRef<number | null>(null);
  const miniStageRef = useRef<HTMLDivElement | null>(null);
  const miniPointerRafRef = useRef<number | null>(null);
  const pendingMiniPointerRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const [miniRect, setMiniRect] = useState<MiniRect>(() => {
    try {
      const saved = localStorage.getItem(MINI_RECT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<MiniRect>;
        if (
          typeof parsed.x === 'number' &&
          typeof parsed.y === 'number' &&
          typeof parsed.w === 'number' &&
          typeof parsed.h === 'number'
        ) {
          return clampMiniRect({ x: parsed.x, y: parsed.y, w: parsed.w, h: parsed.h });
        }
      }
    } catch {
      // Ignore storage read error
    }
    return getDefaultMiniRect();
  });

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('playon-os-pip-active', isOsPipActive);
    return () => {
      document.documentElement.classList.remove('playon-os-pip-active');
    };
  }, [isOsPipActive]);

  useEffect(() => {
    const videoEl =
      mediaElRef.current instanceof HTMLVideoElement ? mediaElRef.current : null;

    const restorePlayerFromPictureInPicture = () => {
      setIsExternalPipActive(false);
      setIsMiniMode(false);
      revealControlsRef.current();
    };
    const handleLeavePictureInPicture = restorePlayerFromPictureInPicture;
    const handleWebkitPresentationModeChange = () => {
      if (!videoEl) return;
      const presentationVideo = videoEl as HTMLVideoElement & {
        webkitPresentationMode?: string;
      };
      const active = presentationVideo.webkitPresentationMode === 'picture-in-picture';
      setIsExternalPipActive(active);
      if (active) {
        setIsMiniMode(true);
      } else {
        setIsMiniMode(false);
        revealControlsRef.current();
      }
    };
    const handleNativePipChanged = (event: Event) => {
      const active = Boolean((event as CustomEvent<{ active?: boolean }>).detail?.active);
      if (active) {
        if (!isOsPipActiveRef.current) {
          wasMiniBeforeOsPipRef.current = isMiniModeRef.current;
        }
        document.documentElement.classList.add('playon-os-pip-active');
        setDrawerTab('none');
        setIsExternalPipActive(false);
        setIsOsPipActive(true);
      } else {
        document.documentElement.classList.remove('playon-os-pip-active');
        setIsOsPipActive(false);
        setIsExternalPipActive(false);
        const shouldStayMini = wasMiniBeforeOsPipRef.current;
        setIsMiniMode(shouldStayMini);
        if (!shouldStayMini) {
          revealControlsRef.current();
        }
      }
    };
    const handleNativePipDismissed = () => {
      document.documentElement.classList.remove('playon-os-pip-active');
      setIsOsPipActive(false);
      setIsExternalPipActive(false);
      const el = mediaElRef.current;
      if (el && !el.paused) {
        userPausedRef.current = true;
        try {
          el.pause();
        } catch {
          // Ignore pause error
        }
        setIsPlaying(false);
      }
    };
    const handleVisibilityChange = () => {
      if (!document.hidden || !videoEl || videoEl.paused) return;
      // On iOS Safari / WKWebView, entering native video-only PiP when switching apps
      const webkitVideo = videoEl as HTMLVideoElement & {
        webkitPresentationMode?: string;
        webkitSupportsPresentationMode?: (mode: string) => boolean;
        webkitSetPresentationMode?: (mode: 'inline' | 'picture-in-picture' | 'fullscreen') => void;
      };
      if (
        typeof webkitVideo.webkitSetPresentationMode === 'function' &&
        webkitVideo.webkitPresentationMode !== 'picture-in-picture' &&
        (!webkitVideo.webkitSupportsPresentationMode ||
          webkitVideo.webkitSupportsPresentationMode('picture-in-picture'))
      ) {
        try {
          webkitVideo.webkitSetPresentationMode('picture-in-picture');
        } catch {
          // Ignore if iOS declines automatic PiP transition
        }
        return;
      }
      if (
        isMiniModeRef.current &&
        !isNativeWebView &&
        document.pictureInPictureEnabled &&
        document.pictureInPictureElement !== videoEl &&
        typeof videoEl.requestPictureInPicture === 'function'
      ) {
        void videoEl
          .requestPictureInPicture()
          .then(() => {
            setIsExternalPipActive(true);
            setIsMiniMode(true);
          })
          .catch(() => {});
      }
    };

    if (videoEl) {
      videoEl.addEventListener('leavepictureinpicture', handleLeavePictureInPicture);
      videoEl.addEventListener('webkitpresentationmodechanged', handleWebkitPresentationModeChange);
    }
    window.addEventListener('playon-native-pip-changed', handleNativePipChanged);
    window.addEventListener('playon-native-pip-dismissed', handleNativePipDismissed);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      if (videoEl) {
        videoEl.removeEventListener('leavepictureinpicture', handleLeavePictureInPicture);
        videoEl.removeEventListener(
          'webkitpresentationmodechanged',
          handleWebkitPresentationModeChange
        );
      }
      window.removeEventListener('playon-native-pip-changed', handleNativePipChanged);
      window.removeEventListener('playon-native-pip-dismissed', handleNativePipDismissed);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isNativeWebView, media?.id]);

  useEffect(() => {
    const nativeBridge = (
      window as Window & {
        PlayOnNative?: { setVideoPlaybackActive?: (active: boolean, aspectRatio: number) => void };
      }
    ).PlayOnNative;
    if (!nativeBridge?.setVideoPlaybackActive) return;

    const videoEl = mediaElRef.current instanceof HTMLVideoElement ? mediaElRef.current : null;
    const aspect =
      videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0
        ? videoEl.videoWidth / videoEl.videoHeight
        : 16 / 9;
    const activeVideo = Boolean(media && media.mediaKind !== 'audio' && isPlaying);
    try {
      nativeBridge.setVideoPlaybackActive(activeVideo, aspect);
    } catch {
      // Ignore native bridge error
    }
    return () => {
      try {
        nativeBridge.setVideoPlaybackActive?.(false, 16 / 9);
      } catch {
        // Ignore native bridge error
      }
    };
  }, [media?.id, media?.mediaKind, isPlaying, isMiniMode]);
  const latestMiniRectRef = useRef<MiniRect>(miniRect);
  const miniInteractionRef = useRef<
    | {
        mode: 'move';
        pointerId: number;
        startX: number;
        startY: number;
        startRect: MiniRect;
        moved: boolean;
      }
    | {
        mode: 'resize';
        corner: MiniCorner;
        pointerId: number;
        startX: number;
        startY: number;
        startRect: MiniRect;
        aspectRatio: number;
      }
    | null
  >(null);
  if (!miniInteractionRef.current) latestMiniRectRef.current = miniRect;

  const scrubBarRef = useRef<HTMLDivElement | null>(null);
  const mainProgressFillRef = useRef<HTMLDivElement | null>(null);
  const mainBufferedFillRef = useRef<HTMLDivElement | null>(null);
  const mainProgressThumbRef = useRef<HTMLDivElement | null>(null);
  const mainCurrentTimeTextRef = useRef<HTMLSpanElement | null>(null);
  const miniProgressFillRef = useRef<HTMLDivElement | null>(null);
  const miniBufferedFillRef = useRef<HTMLDivElement | null>(null);
  const miniCurrentTimeTextRef = useRef<HTMLSpanElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [duration, setDuration] = useState(0);
  const durationRef = useRef(0);
  durationRef.current = duration;
  const lastUiSyncMsRef = useRef(0);
  const lastPersistMsRef = useRef(0);
  const [probedDurationSec, setProbedDurationSec] = useState(0);
  const [probedAudioTracks, setProbedAudioTracks] = useState<AudioTrackInfo[]>([]);
  const [probedBitDepth, setProbedBitDepth] = useState<number | undefined>(undefined);
  const [probedVideoCodec, setProbedVideoCodec] = useState<string | undefined>(undefined);
  const [probedAudioCodec, setProbedAudioCodec] = useState<string | undefined>(undefined);
  const [volume, setVolume] = useState(() =>
    typeof playerPreferences?.volume === 'number' ? Math.max(0, Math.min(1, playerPreferences.volume)) : 1
  );
  const [muted, setMuted] = useState(() => Boolean(playerPreferences?.muted));
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [streamNotice, setStreamNotice] = useState('');

  const [trailerMode, setTrailerMode] = useState(initialTrailerMode);
  const [trailerTicket, setTrailerTicket] = useState<string | null>(null);
  const [offlineBlobUrl, setOfflineBlobUrl] = useState<string | null>(null);
  const [offlineDownloading, setOfflineDownloading] = useState<number | null>(null);
  const [offlineMessage, setOfflineMessage] = useState('');

  const [drawerTab, setDrawerTab] = useState<'none' | 'cast' | 'party' | 'quality'>('none');
  const [pairCodeInput, setPairCodeInput] = useState(activeCastCode || '');
  const [castFeedback, setCastFeedback] = useState('');
  const [castBusy, setCastBusy] = useState(false);
  const [airPlayFeedback, setAirPlayFeedback] = useState('');
  const [dlnaDevices, setDlnaDevices] = useState<DlnaDevice[]>([]);
  const [selectedDlnaId, setSelectedDlnaId] = useState('');
  const [selectedDlnaServerUrl, setSelectedDlnaServerUrl] = useState('');
  const [dlnaFeedback, setDlnaFeedback] = useState('');
  const [dlnaPlaybackActive, setDlnaPlaybackActive] = useState(false);
  const [dlnaBusy, setDlnaBusy] = useState(false);
  const [dlnaSearching, setDlnaSearching] = useState(false);
  const [dlnaPartyTarget, setDlnaPartyTarget] = useState<{
    deviceId: string;
    roomCode: string;
    serverUrl: string;
  } | null>(null);
  const lastDlnaPartyStateRef = useRef<{
    mediaId: string | null;
    status: 'playing' | 'paused';
    positionSec: number;
    playbackRate: number;
    updatedAt: number;
    receivedAt: number;
  } | null>(null);
  const onSyncWatchPartyRef = useRef(onSyncWatchParty);
  onSyncWatchPartyRef.current = onSyncWatchParty;
  const partyStateRef = useRef(watchParty);
  partyStateRef.current = watchParty;
  const partyStateReceivedAtRef = useRef(Date.now());
  const previousPartyRoomCodeRef = useRef<string | null>(null);

  const [quality, setQuality] = useState<TranscodeQuality>(() =>
    media
      ? resolveInitialMediaQuality({
          mediaKind: media.mediaKind,
          preferredVideoQuality: playerPreferences?.videoQuality,
          preferredAudioQuality: playerPreferences?.audioQuality,
          settings: null,
          canChangeTranscode,
        })
      : '1080p-medium'
  );
  const [transcodeSettings, setTranscodeSettings] = useState<TranscodeSettings | null>(null);
  const userChangedQualityRef = useRef(false);
  const userChangedAudioRef = useRef(false);
  const [audioTrackIndex, setAudioTrackIndex] = useState(0);
  const [audioLayout, setAudioLayout] = useState<TranscodeAudioLayout>(() =>
    clientCaps.isFireTvDevice ? 'stereo' : 'auto'
  );
  const [bitDepthMode, setBitDepthMode] = useState<TranscodeBitDepth>(() =>
    clientCaps.isFireTvDevice ? '8bit' : 'auto'
  );
  const [safeMode, setSafeMode] = useState(() => clientCaps.isFireTvDevice);
  const [retryNonce, setRetryNonce] = useState(0);
  const [transcodeStartSec, setTranscodeStartSec] = useState(0);
  const [isBuffering, setIsBuffering] = useState(false);
  const isBufferingRef = useRef(false);
  isBufferingRef.current = isBuffering;
  const [showBufferingIndicator, setShowBufferingIndicator] = useState(false);
  const [fallbackStep, setFallbackStep] = useState(0);
  const [playbackError, setPlaybackError] = useState('');
  const [autoplayMutedNotice, setAutoplayMutedNotice] = useState(false);
  const [needsPlaybackGesture, setNeedsPlaybackGesture] = useState(false);

  useEffect(() => {
    if (!isBuffering) {
      const timer = window.setTimeout(() => setShowBufferingIndicator(false), 200);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      const el = mediaElRef.current;
      if (
        el &&
        !el.paused &&
        !el.ended &&
        el.readyState >= 3 &&
        hasMediaStartedRef.current
      ) {
        setIsBuffering(false);
        setShowBufferingIndicator(false);
        return;
      }
      setShowBufferingIndicator(true);
    }, hasMediaStartedRef.current ? 1200 : 750);
    return () => window.clearTimeout(timer);
  }, [isBuffering]);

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
  }, [media?.id]);

  const isTouchOrStandalone =
    typeof window !== 'undefined' &&
    (Boolean(window.matchMedia?.('(pointer: coarse)')?.matches) ||
      Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches));

  const fallbackRef = useRef({
    fallbackStep: 0,
    quality: 'original' as TranscodeQuality,
    safeMode: false,
    isAutoTranscoded: false,
    offlineBlobUrl: null as string | null,
    trailerMode: false,
    mediaKind: 'video' as MediaItem['mediaKind'],
  });
  fallbackRef.current = {
    fallbackStep,
    quality,
    safeMode,
    isAutoTranscoded: Boolean(media && isLikelyAutoTranscoded(media, clientCaps)),
    offlineBlobUrl,
    trailerMode,
    mediaKind: media?.mediaKind || 'video',
  };

  const [partyNameInput, setPartyNameInput] = useState(watchPartyUserName || 'Spectateur');
  const [partyRoomNameInput, setPartyRoomNameInput] = useState('');
  const [partyCustomPinInput, setPartyCustomPinInput] = useState('');
  const [partyAutoNextInput, setPartyAutoNextInput] = useState(true);
  const [partyCodeInput, setPartyCodeInput] = useState('');
  const [partyError, setPartyError] = useState('');
  const [partyCopied, setPartyCopied] = useState(false);
  const [chatText, setChatText] = useState('');

  const { previousMedia: previousPlaylistItem, nextMedia: nextPlaylistItem } = useMemo(
    () => resolveAdjacentMediaItems(media, catalog),
    [catalog, media]
  );

  const nextSeriesEpisode =
    media && isSeriesMediaItem(media) ? nextPlaylistItem : null;

  const knownDuration =
    media && media.durationSec > 0 ? media.durationSec : probedDurationSec;

  const getElementTranscodeOffset = useCallback(
    (el: HTMLMediaElement | null) => {
      if (el) {
        const attr = el.getAttribute('data-transcode-start');
        if (attr !== null) {
          const parsed = Number(attr);
          if (Number.isFinite(parsed) && parsed >= 0) return parsed;
        }
      }
      return isLiveTranscodeRef.current ? transcodeStartSec : 0;
    },
    [transcodeStartSec]
  );

  const getActualCurrentTime = useCallback(() => {
    const el = mediaElRef.current;
    const raw = el && Number.isFinite(el.currentTime) ? el.currentTime : 0;
    const offset = getElementTranscodeOffset(el);
    const total = offset + raw;
    const maxDur = durationRef.current > 0 ? durationRef.current : knownDuration;
    return maxDur > 0 ? Math.min(total, maxDur) : total;
  }, [getElementTranscodeOffset, knownDuration]);

  const getEffectiveDuration = useCallback(() => {
    const el = mediaElRef.current;
    const nativeDur = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    const offset = getElementTranscodeOffset(el);
    if (isLiveTranscodeRef.current) {
      if (knownDuration > 0) return knownDuration;
      if (durationRef.current > 0) return durationRef.current;
      if (nativeDur > 0) return offset + nativeDur;
      return 0;
    }
    if (nativeDur > 0) return nativeDur;
    if (knownDuration > 0) return knownDuration;
    return durationRef.current > 0 ? durationRef.current : 0;
  }, [getElementTranscodeOffset, knownDuration]);

  const syncMediaSessionPosition = useCallback((positionOverride?: number) => {
    if (!media || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const el = mediaElRef.current;
    const totalDuration = getEffectiveDuration();
    if (!el || !Number.isFinite(totalDuration) || totalDuration <= 0) return;
    const position = positionOverride ?? getActualCurrentTime();
    if (!Number.isFinite(position)) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: totalDuration,
        playbackRate: el.playbackRate,
        position: Math.max(0, Math.min(position, totalDuration)),
      });
    } catch {
      // Ignore unsupported or temporarily invalid position state
    }
  }, [getActualCurrentTime, getEffectiveDuration, media]);

  const lanServerUrls = useMemo(
    () => network?.lanUrls?.filter((url) => /^http:\/\/.+/i.test(url)) || [],
    [network?.lanUrls]
  );

  useEffect(() => {
    if (!selectedDlnaServerUrl || !lanServerUrls.includes(selectedDlnaServerUrl)) {
      setSelectedDlnaServerUrl(lanServerUrls[0] || '');
    }
  }, [lanServerUrls, selectedDlnaServerUrl]);

  useEffect(() => {
    partyStateReceivedAtRef.current = Date.now();
  }, [watchParty?.updatedAt]);

  useEffect(() => {
    if (
      !media ||
      !watchParty ||
      watchParty.status !== 'playing' ||
      watchParty.createdBy !== watchPartyUserName ||
      trailerMode ||
      offlineBlobUrl
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      const state = partyStateRef.current;
      if (!state || state.status !== 'playing') return;
      const el = mediaElRef.current;
      const useLocalClock = Boolean(el && !el.paused && !playbackError);
      const positionSec = useLocalClock
        ? getActualCurrentTime()
        : getWatchPartyPositionAt(state, partyStateReceivedAtRef.current);
      onSyncWatchPartyRef.current({
        status: 'playing',
        positionSec: Math.max(0, positionSec),
      }).catch(() => {});
    }, 4000);

    return () => window.clearInterval(timer);
  }, [
    media?.id,
    watchParty?.roomCode,
    watchParty?.status,
    watchParty?.createdBy,
    watchPartyUserName,
    trailerMode,
    offlineBlobUrl,
    playbackError,
    getActualCurrentTime,
  ]);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(() => {
    clearHideTimer();
    if (!isPlaying || drawerTab !== 'none') return;
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, HIDE_CONTROLS_DELAY_MS);
  }, [clearHideTimer, isPlaying, drawerTab]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (!pointerScrubbingRef.current && Date.now() >= seekLockUntilRef.current && !internalReloadingRef.current) {
      const pos = getActualCurrentTime();
      setCurrentTime((prev) => (Math.abs(prev - pos) >= 0.4 ? pos : prev));
    }
    scheduleAutoHide();
  }, [getActualCurrentTime, scheduleAutoHide]);

  // Keep controls visible while paused or drawer open; auto-hide 10s after playback starts
  useEffect(() => {
    if (!media) return;
    if (!isPlaying || drawerTab !== 'none') {
      clearHideTimer();
      setControlsVisible(true);
      return;
    }
    scheduleAutoHide();
    return () => clearHideTimer();
  }, [media?.id, isPlaying, drawerTab, clearHideTimer, scheduleAutoHide]);

  const revealControlsRef = useRef(revealControls);
  revealControlsRef.current = revealControls;

  // Track fullscreen changes (never auto-request fullscreen without explicit user click; user toggles via Fullscreen button or F)
  useEffect(() => {
    if (!media) return;
    const onFsChange = () => {
      setIsNativeFullscreen(Boolean(document.fullscreenElement));
    };
    const onNativeFsExit = () => {
      setIsNativeFullscreen(false);
      revealControlsRef.current();
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('playon-native-fullscreen-exit', onNativeFsExit);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('playon-native-fullscreen-exit', onNativeFsExit);
      if (isNativeWebView) {
        const nativeBridge = (
          window as Window & { PlayOnNative?: { setFullscreen?: (enabled: boolean) => void } }
        ).PlayOnNative;
        try {
          nativeBridge?.setFullscreen?.(false);
        } catch {
          // Ignore native bridge error
        }
      }
    };
  }, [media?.id, isNativeWebView]);

  // Keep floating mini-player inside viewport on resize / rotation (skip while in OS PiP so restoring keeps exact size)
  useEffect(() => {
    if (!isMiniMode || isOsPipActive) return;
    const onResize = () => {
      const videoEl = mediaElRef.current instanceof HTMLVideoElement ? mediaElRef.current : null;
      const aspect =
        videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0
          ? videoEl.videoWidth / videoEl.videoHeight
          : 16 / 9;
      setMiniRect((prev) => clampMiniRect(prev, aspect));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isMiniMode, isOsPipActive]);

  useEffect(() => {
    if (!isMiniMode || isOsPipActive) {
      if (miniHideTimerRef.current !== null) {
        window.clearTimeout(miniHideTimerRef.current);
        miniHideTimerRef.current = null;
      }
      return;
    }
    if (!isPlaying) {
      setMiniControlsVisible(true);
      if (miniHideTimerRef.current !== null) {
        window.clearTimeout(miniHideTimerRef.current);
        miniHideTimerRef.current = null;
      }
      return;
    }
    if (miniControlsVisible) {
      if (miniHideTimerRef.current !== null) {
        window.clearTimeout(miniHideTimerRef.current);
      }
      miniHideTimerRef.current = window.setTimeout(() => {
        setMiniControlsVisible(false);
      }, 3600);
    }
    return () => {
      if (miniHideTimerRef.current !== null) {
        window.clearTimeout(miniHideTimerRef.current);
        miniHideTimerRef.current = null;
      }
    };
  }, [isMiniMode, isOsPipActive, isPlaying, miniControlsVisible]);

  // Probe duration, bitDepth & multi-audio tracks on demand
  useEffect(() => {
    if (!media || trailerMode || ticketLoading) return;
    const alreadyComplete =
      media.durationSec > 0 &&
      (media.audioTracks !== undefined || media.mediaKind === 'audio') &&
      (media.bitDepth !== undefined || media.mediaKind === 'audio');
    if (alreadyComplete) return;
    let active = true;
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const qs = streamTicket ? `?ticket=${encodeURIComponent(streamTicket)}` : '';
    fetch(`/api/media/${encodeURIComponent(media.id)}/probe${qs}`, { headers })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            durationSec?: number;
            bitDepth?: number;
            videoCodec?: string;
            audioCodec?: string;
            audioTracks?: AudioTrackInfo[];
          } | null
        ) => {
          if (!active || !data) return;
          if (data.durationSec && data.durationSec > 0) {
            setProbedDurationSec(data.durationSec);
            setDuration((prev) => (prev > 0 ? prev : data.durationSec || 0));
          }
          if (Array.isArray(data.audioTracks)) {
            setProbedAudioTracks(data.audioTracks);
          }
          if (typeof data.bitDepth === 'number') {
            setProbedBitDepth(data.bitDepth);
          }
          if (data.videoCodec) {
            setProbedVideoCodec(data.videoCodec);
          }
          if (data.audioCodec) {
            setProbedAudioCodec(data.audioCodec);
          }
        }
      )
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [media?.id, media?.durationSec, media?.audioTracks, media?.bitDepth, media?.mediaKind, trailerMode, ticketLoading, authToken, streamTicket]);

  const creditsMarkedMediaRef = useRef<string>('');

  const recordLastKnownPlayback = useCallback(
    (targetMedia: MediaItem | null | undefined, posSec: number, durSec: number, ended = false) => {
      if (!targetMedia || !Number.isFinite(posSec) || posSec < 0) return;
      const existing = lastKnownPlaybackByMediaRef.current[targetMedia.id];
      const resolvedDur =
        Number.isFinite(durSec) && durSec > 0
          ? durSec
          : existing?.durSec || (targetMedia.durationSec > 0 ? targetMedia.durationSec : 0);
      lastKnownPlaybackByMediaRef.current[targetMedia.id] = {
        media: targetMedia,
        posSec: Math.max(0, posSec),
        durSec: Math.max(0, resolvedDur),
        ended: Boolean(ended),
      };
    },
    []
  );

  const persistProgressForMedia = useCallback(
    (
      targetMedia: MediaItem | null | undefined,
      posSec: number,
      durSec: number,
      forceServer = false,
      watchedOverride?: boolean
    ) => {
      if (!targetMedia || trailerMode || disableHistory) return;
      const safePos = Number.isFinite(posSec) ? Math.max(0, posSec) : 0;
      const fallbackDur =
        targetMedia.id === media?.id && knownDuration > 0
          ? knownDuration
          : targetMedia.durationSec > 0
            ? targetMedia.durationSec
            : 0;
      const safeDur =
        Number.isFinite(durSec) && durSec > 0 ? durSec : fallbackDur;
      const reachedCredits = isPlaybackAtCredits(safePos, safeDur);
      const justReachedCredits =
        (reachedCredits || watchedOverride === true) && creditsMarkedMediaRef.current !== targetMedia.id;
      if (justReachedCredits) {
        creditsMarkedMediaRef.current = targetMedia.id;
      } else if (!reachedCredits && watchedOverride !== true && creditsMarkedMediaRef.current === targetMedia.id) {
        creditsMarkedMediaRef.current = '';
      }

      const now = Date.now();
      const clientUpdatedAt = Math.max(now, lastClientUpdatedAtRef.current + 1);
      lastClientUpdatedAtRef.current = clientUpdatedAt;

      const entry = saveWatchProgress(
        targetMedia.id,
        safePos,
        disableHistory,
        safeDur,
        activeProfileId,
        targetMedia,
        activeAccountId,
        watchedOverride ?? (reachedCredits ? true : undefined),
        clientUpdatedAt
      );
      if (entry) {
        onProgressUpdated?.(entry);
      }
      const shouldForce = forceServer || justReachedCredits;
      if (shouldForce || now - lastServerSyncRef.current >= 3000) {
        lastServerSyncRef.current = now;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        fetch('/api/progress', {
          method: 'POST',
          headers,
          credentials: 'include',
          keepalive: shouldForce,
          body: JSON.stringify({
            profileId: activeProfileId,
            mediaId: targetMedia.id,
            positionSec: Math.floor(safePos),
            durationSec: Math.floor(safeDur),
            clientUpdatedAt: entry?.updatedAt || clientUpdatedAt,
            ...(typeof watchedOverride === 'boolean'
              ? { watched: watchedOverride }
              : reachedCredits
                ? { watched: true }
                : entry?.watched === false
                  ? { watched: false }
                : {}),
          }),
        }).catch(() => {});
      }
    },
    [media?.id, trailerMode, disableHistory, knownDuration, activeAccountId, activeProfileId, authToken, onProgressUpdated]
  );

  const persistProgress = useCallback(
    (posSec: number, durSec: number, forceServer = false, watchedOverride?: boolean) => {
      persistProgressForMedia(media, posSec, durSec, forceServer, watchedOverride);
    },
    [media, persistProgressForMedia]
  );

  const persistPausedProgressForMedia = useCallback(
    (targetMedia: MediaItem | null | undefined, posSec: number, durSec: number, ended = false) => {
      if (!targetMedia || posSec < 1) return;
      const fallbackDur =
        targetMedia.id === media?.id && knownDuration > 0
          ? knownDuration
          : targetMedia.durationSec > 0
            ? targetMedia.durationSec
            : 0;
      const effectiveDur = durSec > 0 ? durSec : fallbackDur;
      const reachedCredits = isPlaybackAtCredits(posSec, effectiveDur);
      const pausedBeforeEnd = !ended && !reachedCredits && effectiveDur > 0 && posSec < effectiveDur;
      persistProgressForMedia(
        targetMedia,
        posSec,
        effectiveDur,
        true,
        ended || reachedCredits ? true : pausedBeforeEnd ? false : undefined
      );
    },
    [knownDuration, media?.id, persistProgressForMedia]
  );

  const persistPausedProgress = useCallback(
    (posSec: number, durSec: number, ended = false) => {
      persistPausedProgressForMedia(media, posSec, durSec, ended);
    },
    [media, persistPausedProgressForMedia]
  );

  const sendPlaybackHeartbeat = useCallback(
    (status: 'playing' | 'paused', posSec?: number, durSec?: number) => {
      if (!media || trailerMode || isClosedOrUnmountedRef.current) return;
      const device = getClientDeviceMeta();
      const resolvedPos = posSec ?? getActualCurrentTime();
      const resolvedDur = durSec ?? getEffectiveDuration();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      fetch('/api/playback/heartbeat', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          mediaId: media.id,
          profileId: activeProfileId,
          positionSec: Math.floor(Number.isFinite(resolvedPos) ? resolvedPos : 0),
          durationSec: Math.floor(Number.isFinite(resolvedDur) ? resolvedDur : 0),
          status,
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          deviceType: device.deviceType,
        }),
      }).catch(() => {});
    },
    [media, trailerMode, activeProfileId, authToken, getActualCurrentTime, getEffectiveDuration]
  );

  const sendPlaybackStop = useCallback((mediaIdOverride?: string) => {
    const device = getClientDeviceMeta();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    fetch('/api/playback/stop', {
      method: 'POST',
      headers,
      credentials: 'include',
      keepalive: true,
      body: JSON.stringify({
        mediaId: mediaIdOverride ?? media?.id,
        profileId: activeProfileId,
        deviceId: device.deviceId,
      }),
    }).catch(() => {});
  }, [media?.id, activeProfileId, authToken]);

  useEffect(() => {
    if (!media || trailerMode || isClosedOrUnmountedRef.current) return;
    sendPlaybackHeartbeat(isPlaying ? 'playing' : 'paused');
    const timer = window.setInterval(() => {
      sendPlaybackHeartbeat(isPlaying ? 'playing' : 'paused');
    }, 10000);
    return () => {
      window.clearInterval(timer);
    };
  }, [media?.id, trailerMode, isPlaying, sendPlaybackHeartbeat]);

  const resolveLiveExitSnapshot = useCallback(
    (targetMedia: MediaItem) => {
      const el = mediaElRef.current;
      const recorded = lastKnownPlaybackByMediaRef.current[targetMedia.id];
      const fallbackDur =
        getEffectiveDuration() ||
        recorded?.durSec ||
        (targetMedia.durationSec > 0 ? targetMedia.durationSec : 0);
      if (
        seekLockUntilRef.current > Date.now() &&
        targetSeekTimeRef.current !== null &&
        Number.isFinite(targetSeekTimeRef.current)
      ) {
        return {
          posSec: Math.max(0, targetSeekTimeRef.current),
          durSec: fallbackDur,
          ended: Boolean(el?.ended ?? recorded?.ended),
        };
      }
      if (
        el &&
        el.getAttribute('src') &&
        !internalReloadingRef.current &&
        (hasMediaStartedRef.current || el.currentTime > 0 || el.ended)
      ) {
        return {
          posSec: Math.max(0, getActualCurrentTime()),
          durSec: fallbackDur,
          ended: Boolean(el.ended),
        };
      }
      return {
        posSec: recorded?.posSec ?? 0,
        durSec: fallbackDur,
        ended: Boolean(recorded?.ended),
      };
    },
    [getActualCurrentTime, getEffectiveDuration]
  );

  const lifecycleSyncRef = useRef({
    media,
    persistPausedProgressForMedia,
    recordLastKnownPlayback,
    resolveLiveExitSnapshot,
    sendPlaybackStop,
  });
  lifecycleSyncRef.current = {
    media,
    persistPausedProgressForMedia,
    recordLastKnownPlayback,
    resolveLiveExitSnapshot,
    sendPlaybackStop,
  };

  useEffect(() => {
    if (!media) return;
    const capturedMedia = media;

    const flushWhileMounted = (markLeave: boolean) => {
      const {
        media: activeMedia,
        persistPausedProgressForMedia: persistForMedia,
        recordLastKnownPlayback: recordSnapshot,
        resolveLiveExitSnapshot: resolveSnapshot,
        sendPlaybackStop: sendStop,
      } = lifecycleSyncRef.current;
      if (flushedMediaIdRef.current === capturedMedia.id) {
        return;
      }
      const snapshot =
        activeMedia?.id === capturedMedia.id
          ? resolveSnapshot(capturedMedia)
          : lastKnownPlaybackByMediaRef.current[capturedMedia.id];
      if (snapshot) {
        recordSnapshot(capturedMedia, snapshot.posSec, snapshot.durSec, snapshot.ended);
        persistForMedia(capturedMedia, snapshot.posSec, snapshot.durSec, snapshot.ended);
      }
      if (markLeave) {
        isClosedOrUnmountedRef.current = true;
        hasExitedAndFlushedRef.current = true;
        flushedMediaIdRef.current = capturedMedia.id;
        sendStop(capturedMedia.id);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushWhileMounted(false);
      }
    };
    const handlePageLeave = () => {
      flushWhileMounted(true);
    };

    window.addEventListener('pagehide', handlePageLeave);
    window.addEventListener('beforeunload', handlePageLeave);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', handlePageLeave);
      window.removeEventListener('beforeunload', handlePageLeave);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (flushedMediaIdRef.current === capturedMedia.id) {
        return;
      }
      flushedMediaIdRef.current = capturedMedia.id;
      const recorded = lastKnownPlaybackByMediaRef.current[capturedMedia.id];
      if (recorded) {
        lifecycleSyncRef.current.persistPausedProgressForMedia(
          capturedMedia,
          recorded.posSec,
          recorded.durSec,
          recorded.ended
        );
      }
      lifecycleSyncRef.current.sendPlaybackStop(capturedMedia.id);
    };
  }, [media?.id]);

  const teardownMediaElement = useCallback(() => {
    playAttemptTokenRef.current += 1;
    userPausedRef.current = true;
    const el = mediaElRef.current;
    if (el) {
      try {
        el.pause();
        el.removeAttribute('src');
        el.srcObject = null;
        el.load();
      } catch {
        // Ignore teardown error
      }
    }
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'none';
      } catch {
        // Ignore
      }
    }
    setIsPlaying(false);
    setIsBuffering(false);
  }, []);

  const stopAndSaveBeforeExit = useCallback((keepFullscreen = false) => {
    isClosedOrUnmountedRef.current = true;
    hasExitedAndFlushedRef.current = true;
    if (media && flushedMediaIdRef.current !== media.id) {
      flushedMediaIdRef.current = media.id;
      const { posSec, durSec, ended } = resolveLiveExitSnapshot(media);
      recordLastKnownPlayback(media, posSec, durSec, ended);
      persistPausedProgressForMedia(media, posSec, durSec, ended);
    }
    teardownMediaElement();
    sendPlaybackStop(media?.id);
    clearHideTimer();
    if (!keepFullscreen) {
      if (isNativeWebView) {
        const nativeBridge = (
          window as Window & { PlayOnNative?: { setFullscreen?: (enabled: boolean) => void } }
        ).PlayOnNative;
        try {
          nativeBridge?.setFullscreen?.(false);
        } catch {
          // Ignore native bridge error
        }
        setIsNativeFullscreen(false);
      }
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    }
  }, [
    clearHideTimer,
    isNativeWebView,
    media,
    persistPausedProgressForMedia,
    recordLastKnownPlayback,
    resolveLiveExitSnapshot,
    sendPlaybackStop,
    teardownMediaElement,
  ]);

  // Guaranteed media teardown on unmount or when media prop clears externally (e.g. Back button fallback)
  useEffect(() => {
    if (!media) {
      teardownMediaElement();
      setIsExternalPipActive(false);
      setIsMiniMode(false);
      return;
    }
    isClosedOrUnmountedRef.current = false;
    hasExitedAndFlushedRef.current = false;
    return () => {
      isClosedOrUnmountedRef.current = true;
      hasExitedAndFlushedRef.current = true;
      teardownMediaElement();
    };
  }, [media?.id, teardownMediaElement]);

  const handleClosePlayer = useCallback(
    (fromPopState = false) => {
      setIsExternalPipActive(false);
      setIsMiniMode(false);
      try {
        stopAndSaveBeforeExit();
      } catch {
        // Never block closing the UI overlay
      }
      const hadHistoryEntry = !fromPopState && historyPushedRef.current;
      historyPushedRef.current = false;
      onClose();
      if (hadHistoryEntry) {
        closingViaUiRef.current = true;
        window.setTimeout(() => {
          try {
            if (window.history.state && 'playonPlayer' in window.history.state) {
              window.history.back();
            } else {
              closingViaUiRef.current = false;
            }
          } catch {
            closingViaUiRef.current = false;
          }
        }, 0);
      }
    },
    [onClose, stopAndSaveBeforeExit]
  );

  const handleStopPlayer = useCallback(() => {
    if (!media) return;
    setIsExternalPipActive(false);
    setIsMiniMode(false);
    try {
      stopAndSaveBeforeExit();
    } catch {
      // Never block stopping the player
    }
    const hadHistoryEntry = historyPushedRef.current;
    historyPushedRef.current = false;
    if (onStop) {
      onStop(media);
    } else {
      onClose();
    }
    if (hadHistoryEntry) {
      closingViaUiRef.current = true;
      window.setTimeout(() => {
        try {
          if (window.history.state && 'playonPlayer' in window.history.state) {
            window.history.back();
          } else {
            closingViaUiRef.current = false;
          }
        } catch {
          closingViaUiRef.current = false;
        }
      }, 0);
    }
  }, [media, onClose, onStop, stopAndSaveBeforeExit]);

  // Always detach ONLY the player into the in-app floating mini-window so users can freely navigate PlayOn on mobile & desktop.
  // Leaving the mobile app automatically enters video-only OS Picture-in-Picture via MainActivity / iOS WKWebView.
  const enterMiniMode = useCallback(() => {
    if (!media) return;

    const videoEl = mediaElRef.current instanceof HTMLVideoElement ? mediaElRef.current : null;
    clearHideTimer();
    document.documentElement.classList.remove('playon-os-pip-active');
    setIsOsPipActive(false);
    setIsExternalPipActive(false);
    setDrawerTab('none');
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    if (isNativeWebView) {
      const nativeBridge = (
        window as Window & { PlayOnNative?: { setFullscreen?: (enabled: boolean) => void } }
      ).PlayOnNative;
      try {
        nativeBridge?.setFullscreen?.(false);
      } catch {
        // Ignore
      }
      setIsNativeFullscreen(false);
    }
    if (historyPushedRef.current) {
      historyPushedRef.current = false;
      closingViaUiRef.current = true;
      try {
        window.history.back();
      } catch {
        closingViaUiRef.current = false;
      }
    }
    const aspect =
      videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0
        ? videoEl.videoWidth / videoEl.videoHeight
        : 16 / 9;
    setMiniRect((prev) => clampMiniRect(prev, aspect));
    setMiniControlsVisible(true);
    isMiniModeRef.current = true;
    setIsMiniMode(true);
  }, [clearHideTimer, isNativeWebView, media]);

  // Explicit OS Picture-in-Picture (for watching strictly the video over other mobile/desktop apps)
  const enterSystemPip = useCallback(async () => {
    if (!media) return;
    const videoEl = mediaElRef.current instanceof HTMLVideoElement ? mediaElRef.current : null;
    if (!videoEl) return;

    const aspect =
      videoEl.videoWidth > 0 && videoEl.videoHeight > 0
        ? videoEl.videoWidth / videoEl.videoHeight
        : 16 / 9;

    const nativeBridge = (
      window as Window & {
        PlayOnNative?: { enterPictureInPicture?: (aspectRatio: number) => boolean };
      }
    ).PlayOnNative;

    if (isNativeWebView && typeof nativeBridge?.enterPictureInPicture === 'function') {
      wasMiniBeforeOsPipRef.current = isMiniModeRef.current;
      document.documentElement.classList.add('playon-os-pip-active');
      setDrawerTab('none');
      setIsExternalPipActive(false);
      setIsOsPipActive(true);
      // Wait two animation frames so WebView paints ONLY the edge-to-edge video before Android shrinks into OS PiP
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          try {
            const ok = nativeBridge.enterPictureInPicture?.(aspect);
            if (!ok) {
              document.documentElement.classList.remove('playon-os-pip-active');
              setIsOsPipActive(false);
              setStreamNotice('Le Picture-in-Picture système n’est pas disponible sur cet appareil.');
            }
          } catch {
            document.documentElement.classList.remove('playon-os-pip-active');
            setIsOsPipActive(false);
            setStreamNotice('Impossible d’ouvrir la fenêtre Picture-in-Picture système.');
          }
        });
      });
      return;
    }

    let pipRequestFailed = false;
    if (document.pictureInPictureEnabled && typeof videoEl.requestPictureInPicture === 'function') {
      try {
        await videoEl.requestPictureInPicture();
        setIsExternalPipActive(true);
        setIsMiniMode(true);
        return;
      } catch {
        pipRequestFailed = true;
      }
    }

    const webkitVideo = videoEl as HTMLVideoElement & {
      webkitSetPresentationMode?: (
        mode: 'inline' | 'picture-in-picture' | 'fullscreen'
      ) => void;
    };
    if (typeof webkitVideo.webkitSetPresentationMode === 'function') {
      try {
        webkitVideo.webkitSetPresentationMode('picture-in-picture');
        setIsExternalPipActive(true);
        setIsMiniMode(true);
        return;
      } catch {
        setStreamNotice('Impossible d’ouvrir la fenêtre Picture-in-Picture système.');
        return;
      }
    }
    setStreamNotice(
      pipRequestFailed
        ? 'Impossible d’ouvrir la fenêtre Picture-in-Picture système.'
        : 'Le Picture-in-Picture système n’est pas disponible sur cet appareil.'
    );
  }, [isNativeWebView, media]);

  const enterFloatingMode = useCallback(() => {
    enterMiniMode();
    void enterSystemPip();
  }, [enterMiniMode, enterSystemPip]);

  const exitMiniMode = useCallback(() => {
    const videoEl = mediaElRef.current instanceof HTMLVideoElement ? mediaElRef.current : null;
    if (videoEl && document.pictureInPictureElement === videoEl) {
      void document.exitPictureInPicture().catch(() => {});
    }
    const webkitVideo = videoEl as (HTMLVideoElement & {
      webkitPresentationMode?: string;
      webkitSetPresentationMode?: (
        mode: 'inline' | 'picture-in-picture' | 'fullscreen'
      ) => void;
    }) | null;
    if (webkitVideo?.webkitPresentationMode === 'picture-in-picture') {
      webkitVideo.webkitSetPresentationMode?.('inline');
    }
    document.documentElement.classList.remove('playon-os-pip-active');
    setIsOsPipActive(false);
    setIsExternalPipActive(false);
    setIsMiniMode(false);
    revealControls();
  }, [revealControls]);

  const resolveInitialQualityForMedia = useCallback(
    (
      item: MediaItem | null | undefined,
      prefs: UserPlayerPreferences | null | undefined,
      settings: TranscodeSettings | null | undefined,
      canChange: boolean
    ): TranscodeQuality => {
      if (!item) return '1080p-medium';
      return resolveInitialMediaQuality({
        mediaKind: item.mediaKind,
        preferredVideoQuality: prefs?.videoQuality,
        preferredAudioQuality: prefs?.audioQuality,
        settings,
        canChangeTranscode: canChange,
      });
    },
    []
  );

  // Reset player state when opening a new media
  useEffect(() => {
    const initialVideoQuality = resolveInitialQualityForMedia(
      media,
      playerPreferences,
      transcodeSettings,
      canChangeTranscode
    );
    const startInFireTvCompatibleMode = Boolean(
      media && media.mediaKind !== 'audio' && clientCaps.isFireTvDevice
    );
    const initialAudioLayout: TranscodeAudioLayout =
      canChangeTranscode && playerPreferences?.audioLayout
        ? playerPreferences.audioLayout
        : startInFireTvCompatibleMode
          ? 'stereo'
          : 'auto';
    const initialBitDepth: TranscodeBitDepth =
      canChangeTranscode && playerPreferences?.bitDepthMode
        ? playerPreferences.bitDepthMode
        : startInFireTvCompatibleMode
          ? '8bit'
          : 'auto';
    const initialTracks = media?.audioTracks || [];
    const initialTrackIdx = resolvePreferredAudioTrackIndex(
      media,
      initialTracks,
      playerPreferences
    );
    const initialVol =
      typeof playerPreferences?.volume === 'number'
        ? Math.max(0, Math.min(1, playerPreferences.volume))
        : 1;
    const initialMuted =
      typeof playerPreferences?.muted === 'boolean' ? playerPreferences.muted : false;

    userChangedQualityRef.current = false;
    userChangedAudioRef.current = false;
    prematureEofRetriesRef.current = 0;
    setTrailerMode(initialTrailerMode);
    setTrailerTicket(null);
    setQuality(initialVideoQuality);
    setAudioTrackIndex(initialTrackIdx);
    setAudioLayout(initialAudioLayout);
    setBitDepthMode(initialBitDepth);
    setVolume(initialVol);
    setMuted(initialMuted);
    setSafeMode(startInFireTvCompatibleMode);
    setRetryNonce(0);
    setIsBuffering(false);
    setIsPlaying(false);
    setStreamNotice('');
    setFallbackStep(0);
    setPlaybackError('');
    setAutoplayMutedNotice(false);
    setNeedsPlaybackGesture(false);
    setDrawerTab('none');
    setControlsVisible(true);
    setIsExternalPipActive(false);
    setIsMiniMode(false);
    setProbedDurationSec(0);
    setProbedAudioTracks([]);
    setProbedBitDepth(undefined);
    setProbedVideoCodec(undefined);
    setProbedAudioCodec(undefined);
    setBufferedEnd(0);
    setScrubTime(null);
    playAttemptTokenRef.current += 1;
    userPausedRef.current = false;
    recentLocalPauseUntilRef.current = 0;
    internalReloadingRef.current = false;
    isClosedOrUnmountedRef.current = false;
    hasExitedAndFlushedRef.current = false;
    flushedMediaIdRef.current = '';
    hasMediaStartedRef.current = false;
    bufferingStartedAtRef.current = null;
    stallTimestampsRef.current = [];
    lastMonitorTimeRef.current = -1;
    lastAdvancingTimeRef.current = 0;
    freezeWatchRef.current = { lastTime: 0, lastFrames: -1, stuckTicks: 0 };
    seekLockUntilRef.current = 0;
    targetSeekTimeRef.current = null;
    pointerScrubbingRef.current = false;
    silentAudioCheckedRef.current = false;
    zeroFrameCheckedRef.current = false;
    pendingNativeSeekRef.current = null;

    if (!media) {
      initialTicketSnapshotRef.current = { mediaId: '', ticket: null };
      setCurrentTime(0);
      setDuration(0);
      setTranscodeStartSec(0);
      hasAppliedInitialResumeRef.current = false;
      isLiveTranscodeRef.current = false;
      return;
    }

    initialTicketSnapshotRef.current = {
      mediaId: media.id,
      ticket: streamTicket || null,
    };

    const initialDur = media.durationSec > 0 ? media.durationSec : 0;
    setDuration(initialDur);

    const saved =
      !disableHistory && !initialTrailerMode && !startFromBeginning && !watchParty
        ? getSavedProgress(media.id, activeProfileId, activeAccountId)
        : 0;
    const validResume = saved > 2 && (initialDur <= 0 || saved < initialDur - 2);
    lastKnownPlaybackByMediaRef.current[media.id] = {
      media,
      posSec: validResume ? saved : 0,
      durSec: initialDur,
      ended: false,
    };
    const needsLiveTranscode =
      startInFireTvCompatibleMode ||
      initialVideoQuality !== 'original' ||
      initialTrackIdx > 0 ||
      initialAudioLayout !== 'auto' ||
      initialBitDepth !== 'auto' ||
      isLikelyAutoTranscoded(media, clientCaps);

    if (validResume && needsLiveTranscode) {
      isLiveTranscodeRef.current = true;
      hasAppliedInitialResumeRef.current = true;
      setTranscodeStartSec(Math.floor(saved));
      setCurrentTime(saved);
    } else {
      isLiveTranscodeRef.current = startInFireTvCompatibleMode || initialVideoQuality !== 'original';
      hasAppliedInitialResumeRef.current = false;
      setTranscodeStartSec(0);
      setCurrentTime(0);
    }
  }, [initialTrailerMode, startFromBeginning, media?.id, disableHistory, activeAccountId, activeProfileId, clientCaps]);

  // Sync updated playerPreferences or admin transcodeSettings asynchronously if user hasn't manually overridden
  useEffect(() => {
    if (!media) return;
    if (!userChangedQualityRef.current) {
      const target = resolveInitialQualityForMedia(
        media,
        playerPreferences,
        transcodeSettings,
        canChangeTranscode
      );
      setQuality((prev) => (prev === target ? prev : target));
    } else if (media.mediaKind !== 'audio' && transcodeSettings) {
      const allowed = getAllowedVideoQualities(transcodeSettings);
      if (isVideoTranscodeQuality(quality) && !allowed.includes(quality)) {
        setQuality(resolveInitialVideoQuality(transcodeSettings));
      }
    }
    if (!userChangedAudioRef.current) {
      const fireTvCompat = media.mediaKind !== 'audio' && clientCaps.isFireTvDevice;
      const targetLayout: TranscodeAudioLayout =
        canChangeTranscode && playerPreferences?.audioLayout
          ? playerPreferences.audioLayout
          : fireTvCompat
            ? 'stereo'
            : 'auto';
      const targetBitDepth: TranscodeBitDepth =
        canChangeTranscode && playerPreferences?.bitDepthMode
          ? playerPreferences.bitDepthMode
          : fireTvCompat
            ? '8bit'
            : 'auto';
      setAudioLayout((prev) => (prev === targetLayout ? prev : targetLayout));
      setBitDepthMode((prev) => (prev === targetBitDepth ? prev : targetBitDepth));

      const availableTracks = media.audioTracks?.length ? media.audioTracks : probedAudioTracks;
      if (availableTracks.length > 1 && playerPreferences) {
        const preferredIdx = resolvePreferredAudioTrackIndex(
          media,
          availableTracks,
          playerPreferences
        );
        if (preferredIdx !== audioTrackIndex) {
          setAudioTrackIndex(preferredIdx);
        }
      }
    }
  }, [
    media?.id,
    media?.mediaKind,
    probedAudioTracks,
    playerPreferences,
    transcodeSettings,
    canChangeTranscode,
    resolveInitialQualityForMedia,
  ]);

  // Adopt non-null streamTicket if initial snapshot captured null before ticket arrived
  useEffect(() => {
    if (!media || !streamTicket) return;
    if (
      initialTicketSnapshotRef.current.mediaId === media.id &&
      !initialTicketSnapshotRef.current.ticket
    ) {
      initialTicketSnapshotRef.current.ticket = streamTicket;
    }
  }, [media?.id, streamTicket]);

  useEffect(() => {
    let active = true;
    setTrailerTicket(null);
    if (!media || !trailerMode || !authToken || !media.trailerUrl?.startsWith('/api/stream/')) {
      return;
    }
    const targetId = media.trailerUrl.slice('/api/stream/'.length).split('?')[0];
    if (!targetId) return;

    fetch(`/api/media/${encodeURIComponent(targetId)}/stream-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ticket?: string } | null) => {
        if (active && data?.ticket) {
          setTrailerTicket(data.ticket);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [media?.id, media?.trailerUrl, trailerMode, authToken]);

  useEffect(() => {
    setPairCodeInput(activeCastCode || '');
  }, [activeCastCode]);

  // If saved in encrypted IndexedDB vault, decrypt to memory-only blob URL
  useEffect(() => {
    let revoked = false;
    let createdUrl: string | null = null;
    setOfflineBlobUrl(null);

    if (!media || !isDownloadedOffline || trailerMode) return;
    createVaultPlaybackUrl(media.id)
      .then((url) => {
        if (revoked) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setOfflineBlobUrl(url);
      })
      .catch(() => {});

    return () => {
      revoked = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [media?.id, isDownloadedOffline, trailerMode]);

  const emitPartySync = useCallback(
    (patch: {
      mediaId?: string;
      autoPlayNextEpisode?: boolean;
      status?: 'playing' | 'paused';
      positionSec?: number;
    }) => {
      if (!watchParty || isApplyingRemoteSync.current || trailerMode) return;
      onSyncWatchParty(patch).catch(() => {});
    },
    [watchParty, trailerMode, onSyncWatchParty]
  );

  const handleSeek = useCallback(
    (val: number) => {
      const el = mediaElRef.current;
      if (!el) return;
      const maxDur = getEffectiveDuration();
      const clamped = Math.max(0, maxDur > 0 ? Math.min(val, maxDur) : val);
      const currentActual = getActualCurrentTime();

      targetSeekTimeRef.current = clamped;
      revealControls();
      setCurrentTime(clamped);
      recordLastKnownPlayback(media, clamped, maxDur, false);
      syncMediaSessionPosition(clamped);
      persistProgress(clamped, maxDur, true);
      emitPartySync({ positionSec: clamped });

      if (!isLiveTranscodeRef.current) {
        seekLockUntilRef.current = Date.now() + 850;
        el.currentTime = clamped;
        return;
      }

      const localTarget = clamped - transcodeStartSec;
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
      } else if (Math.abs(clamped - currentActual) >= 0.5 || localTarget < 0) {
        seekLockUntilRef.current = Date.now() + 1500;
        internalReloadingRef.current = true;
        setIsBuffering(true);
        setTranscodeStartSec(Math.floor(clamped));
      }
    },
    [
      emitPartySync,
      getActualCurrentTime,
      getEffectiveDuration,
      media,
      persistProgress,
      recordLastKnownPlayback,
      revealControls,
      syncMediaSessionPosition,
      transcodeStartSec,
    ]
  );

  // Apply incoming Watch Party synchronization
  useEffect(() => {
    const el = mediaElRef.current;
    if (!el || !watchParty || trailerMode) return;
    const joinedRoom = previousPartyRoomCodeRef.current !== watchParty.roomCode;
    previousPartyRoomCodeRef.current = watchParty.roomCode;
    isApplyingRemoteSync.current = true;

    const targetPositionSec = getWatchPartyPositionAt(
      watchParty,
      partyStateReceivedAtRef.current
    );
    const currentActual = getActualCurrentTime();
    const seekThresholdSec =
      clientCaps.isAppleWebKit && isLiveTranscodeRef.current ? 4.5 : 1.8;
    if (shouldApplyWatchPartySeek(currentActual, targetPositionSec, seekThresholdSec)) {
      if (el.readyState < HTMLMediaElement.HAVE_METADATA) {
        pendingNativeSeekRef.current = targetPositionSec;
        setCurrentTime(targetPositionSec);
      } else if (!isLiveTranscodeRef.current) {
        seekLockUntilRef.current = Date.now() + 850;
        el.currentTime = targetPositionSec;
        setCurrentTime(targetPositionSec);
      } else {
        const localTarget = targetPositionSec - transcodeStartSec;
        let targetIsSeekable = false;
        try {
          for (let i = 0; i < el.seekable.length; i++) {
            if (localTarget >= el.seekable.start(i) && localTarget <= el.seekable.end(i)) {
              targetIsSeekable = true;
              break;
            }
          }
        } catch {
          targetIsSeekable = false;
        }
        if (targetIsSeekable) {
          seekLockUntilRef.current = Date.now() + 850;
          el.currentTime = localTarget;
          setCurrentTime(targetPositionSec);
        } else if (
          shouldRestartTranscodedPlaybackForPartySeek({
            localTargetSec: localTarget,
            hasMediaStarted: hasMediaStartedRef.current,
            transcodeStartSec,
            joinedRoom,
          })
        ) {
          seekLockUntilRef.current = Date.now() + 1500;
          internalReloadingRef.current = true;
          setTranscodeStartSec(Math.floor(targetPositionSec));
          setCurrentTime(targetPositionSec);
        }
      }
    }
    if (watchParty.status === 'playing' && el.paused) {
      const roomPlaybackTakesPriority =
        joinedRoom || watchParty.updatedBy !== watchPartyUserName;
      if (roomPlaybackTakesPriority) {
        userPausedRef.current = false;
        recentLocalPauseUntilRef.current = 0;
      }
      if (
        (roomPlaybackTakesPriority || Date.now() >= recentLocalPauseUntilRef.current) &&
        !isClosedOrUnmountedRef.current
      ) {
        userPausedRef.current = false;
        el.play().catch(() => {});
      }
    } else if (watchParty.status === 'paused' && !el.paused) {
      playAttemptTokenRef.current += 1;
      userPausedRef.current = true;
      el.pause();
      setIsPlaying(false);
      setIsBuffering(false);
    }

    const t = setTimeout(() => {
      isApplyingRemoteSync.current = false;
    }, 300);
    return () => clearTimeout(t);
  }, [
    watchParty,
    trailerMode,
    getActualCurrentTime,
    transcodeStartSec,
    watchPartyUserName,
    clientCaps.isAppleWebKit,
  ]);

  const attemptPlay = useCallback((el: HTMLMediaElement | null) => {
    if (!el) return;
    if (userPausedRef.current || isClosedOrUnmountedRef.current) return;
    if (!el.getAttribute('src')) return;
    setNeedsPlaybackGesture(false);
    const attemptToken = ++playAttemptTokenRef.current;
    const desiredMuted = mutedRef.current;
    const desiredVol = desiredMuted ? 0 : (volumeRef.current > 0 ? volumeRef.current : 1);
    el.muted = desiredMuted;
    el.volume = desiredVol;
    if (el.networkState === HTMLMediaElement.NETWORK_EMPTY) {
      el.load();
    }
    const isCurrentAttempt = () =>
      attemptToken === playAttemptTokenRef.current &&
      !userPausedRef.current &&
      !isClosedOrUnmountedRef.current;
    const finishPlayback = (startedMuted: boolean) => {
      if (!isCurrentAttempt()) {
        try {
          el.pause();
        } catch {
          // Ignore
        }
        setIsBuffering(false);
        setIsPlaying(false);
        return;
      }
      if (startedMuted) {
        el.muted = true;
        el.volume = 0;
        mutedRef.current = true;
        setMuted(true);
        setAutoplayMutedNotice(true);
      } else {
        el.muted = mutedRef.current;
        el.volume = mutedRef.current ? 0 : (volumeRef.current > 0 ? volumeRef.current : 1);
        setAutoplayMutedNotice(false);
      }
      setNeedsPlaybackGesture(false);
      setIsBuffering(false);
      setIsPlaying(true);
    };
    const getErrorName = (error: unknown) =>
      error && typeof error === 'object' && 'name' in error
        ? String((error as { name?: string }).name || '')
        : '';

    void (async () => {
      try {
        await el.play();
        finishPlayback(false);
      } catch (error) {
        if (!isCurrentAttempt()) {
          setIsBuffering(false);
          setIsPlaying(false);
          return;
        }
        if (getErrorName(error) === 'AbortError') return;
        if (getErrorName(error) === 'NotAllowedError' && !desiredMuted) {
          el.muted = true;
          el.volume = 0;
          mutedRef.current = true;
          try {
            await el.play();
            finishPlayback(true);
          } catch (mutedError) {
            if (isCurrentAttempt()) {
              el.muted = desiredMuted;
              el.volume = desiredVol;
              mutedRef.current = desiredMuted;
              setNeedsPlaybackGesture(getErrorName(mutedError) === 'NotAllowedError');
              setIsBuffering(false);
              setIsPlaying(false);
            }
          }
          return;
        }
        setNeedsPlaybackGesture(getErrorName(error) === 'NotAllowedError');
        setIsBuffering(false);
        setIsPlaying(false);
      }
    })();
  }, []);

  const togglePlay = useCallback(() => {
    const el = mediaElRef.current;
    if (!el) return;
    if (!isMiniModeRef.current) {
      revealControls();
    } else {
      setMiniControlsVisible(true);
    }
    const pos = getActualCurrentTime();
    if (el.paused) {
      userPausedRef.current = false;
      recentLocalPauseUntilRef.current = 0;
      if (el.error || el.networkState === HTMLMediaElement.NETWORK_EMPTY) {
        el.load();
      }
      attemptPlay(el);
      sendPlaybackHeartbeat('playing', pos);
      emitPartySync({ status: 'playing', positionSec: pos });
    } else {
      playAttemptTokenRef.current += 1;
      userPausedRef.current = true;
      recentLocalPauseUntilRef.current = Date.now() + 2500;
      el.pause();
      setIsPlaying(false);
      setIsBuffering(false);
      sendPlaybackHeartbeat('paused', pos);
      emitPartySync({ status: 'paused', positionSec: pos });
    }
  }, [attemptPlay, emitPartySync, getActualCurrentTime, revealControls, sendPlaybackHeartbeat]);

  const handleSkipBy = useCallback(
    (deltaSec: number) => {
      const base =
        targetSeekTimeRef.current !== null && Date.now() < seekLockUntilRef.current
          ? targetSeekTimeRef.current
          : getActualCurrentTime();
      handleSeek(base + deltaSec);
    },
    [getActualCurrentTime, handleSeek]
  );

  const handleFullscreen = useCallback(async () => {
    const target = containerRef.current;
    if (!target) return;
    revealControls();

    // On native PlayOn APK WebView, toggle system bars via native bridge while keeping PlayOn UI & exit button visible
    if (isNativeWebView) {
      const nextFs = !isNativeFullscreen;
      const nativeBridge = (
        window as Window & { PlayOnNative?: { setFullscreen?: (enabled: boolean) => void } }
      ).PlayOnNative;
      try {
        nativeBridge?.setFullscreen?.(nextFs);
      } catch {
        // Ignore native bridge error
      }
      setIsNativeFullscreen(nextFs);
      return;
    }

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (isNativeFullscreen) {
        setIsNativeFullscreen(false);
      } else if (target.requestFullscreen) {
        await target.requestFullscreen();
      } else {
        setIsNativeFullscreen(true);
      }
    } catch {
      // The fixed PlayOn player already fills the viewport without native video controls.
      setIsNativeFullscreen(true);
    }
  }, [isNativeFullscreen, isNativeWebView, revealControls]);

  // Coordinate browser History Back & Android native Back with active fullscreen VideoPlayerModal
  useEffect(() => {
    if (!media) return;
    const win = window as Window & {
      __playonCloseActivePlayer?: () => boolean;
      __playonIsMiniPlayerActive?: () => boolean;
    };
    win.__playonIsMiniPlayerActive = () => isMiniModeRef.current;
    win.__playonCloseActivePlayer = () => {
      if (isMiniModeRef.current) return false;
      handleClosePlayer(false);
      return true;
    };

    if (!isMiniMode && !historyPushedRef.current) {
      try {
        window.history.pushState({ playonPlayer: media.id }, '');
        historyPushedRef.current = true;
      } catch {
        historyPushedRef.current = false;
      }
    }

    const onPopState = () => {
      if (closingViaUiRef.current) {
        closingViaUiRef.current = false;
        return;
      }
      if (isMiniModeRef.current) return;
      if (historyPushedRef.current) {
        historyPushedRef.current = false;
        handleClosePlayer(true);
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      if (win.__playonCloseActivePlayer) {
        delete win.__playonCloseActivePlayer;
      }
      if (win.__playonIsMiniPlayerActive) {
        delete win.__playonIsMiniPlayerActive;
      }
    };
  }, [media?.id, isMiniMode, handleClosePlayer]);

  const handlePreviousMedia = useCallback(() => {
    revealControls();
    if (!trailerMode && previousPlaylistItem && onSwitchMedia) {
      try {
        stopAndSaveBeforeExit(true);
      } catch {
        // Never block media switch
      }
      if (watchParty) {
        onSyncWatchParty({
          mediaId: previousPlaylistItem.id,
          status: 'playing',
          positionSec: 0,
        }).catch(() => {});
      }
      onSwitchMedia(previousPlaylistItem);
      return;
    }
    handleSeek(0);
  }, [
    handleSeek,
    onSwitchMedia,
    onSyncWatchParty,
    previousPlaylistItem,
    revealControls,
    stopAndSaveBeforeExit,
    trailerMode,
    watchParty,
  ]);

  const handleNextMedia = useCallback(() => {
    revealControls();
    if (trailerMode || !nextPlaylistItem || !onSwitchMedia) return;
    try {
      stopAndSaveBeforeExit(true);
    } catch {
      // Never block media switch
    }
    if (watchParty) {
      onSyncWatchParty({
        mediaId: nextPlaylistItem.id,
        status: 'playing',
        positionSec: 0,
      }).catch(() => {});
    }
    onSwitchMedia(nextPlaylistItem);
  }, [
    nextPlaylistItem,
    onSwitchMedia,
    onSyncWatchParty,
    revealControls,
    stopAndSaveBeforeExit,
    trailerMode,
    watchParty,
  ]);

  // Sync OS / Hardware MediaSession keys (Android notification, Windows media keys, headphones)
  useEffect(() => {
    if (!media || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      if (typeof MediaMetadata !== 'undefined') {
        ms.metadata = new MediaMetadata({
          title: media.title,
          artist: media.artistName || media.seriesName || media.category || 'PlayOn',
          artwork: media.posterUrl
            ? [{ src: getFastCoverUrl(media.posterUrl, 'thumb'), sizes: '360x540', type: 'image/jpeg' }]
            : undefined,
        });
      }
      ms.setActionHandler('play', () => {
        userPausedRef.current = false;
        attemptPlay(mediaElRef.current);
      });
      ms.setActionHandler('pause', () => {
        userPausedRef.current = true;
        mediaElRef.current?.pause();
        setIsPlaying(false);
      });
      ms.setActionHandler('stop', () => {
        handleStopPlayer();
      });
      ms.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') handleSeek(details.seekTime);
      });
      ms.setActionHandler('seekbackward', (details) => {
        handleSeek(getActualCurrentTime() - (details.seekOffset ?? 10));
      });
      ms.setActionHandler('seekforward', (details) => {
        handleSeek(getActualCurrentTime() + (details.seekOffset ?? 10));
      });
      ms.setActionHandler(
        'previoustrack',
        previousPlaylistItem ? () => handlePreviousMedia() : null
      );
      ms.setActionHandler(
        'nexttrack',
        nextPlaylistItem ? () => handleNextMedia() : null
      );
    } catch {
      // Ignore unsupported mediaSession actions
    }
    return () => {
      try {
        ms.setActionHandler('play', null);
        ms.setActionHandler('pause', null);
        ms.setActionHandler('stop', null);
        ms.setActionHandler('seekto', null);
        ms.setActionHandler('seekbackward', null);
        ms.setActionHandler('seekforward', null);
        ms.setActionHandler('previoustrack', null);
        ms.setActionHandler('nexttrack', null);
      } catch {
        // Ignore
      }
    };
  }, [
    media?.id,
    media?.title,
    media?.artistName,
    media?.seriesName,
    media?.category,
    media?.posterUrl,
    attemptPlay,
    getActualCurrentTime,
    handleNextMedia,
    handlePreviousMedia,
    handleSeek,
    handleStopPlayer,
    nextPlaylistItem,
    previousPlaylistItem,
  ]);

  useEffect(() => {
    if (!media || isMiniMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape') {
        handleClosePlayer();
      } else if (isTyping) {
        return;
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSkipBy(-SKIP_SECONDS);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSkipBy(SKIP_SECONDS);
      } else if (!isFireTvApp && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [media, isMiniMode, isFireTvApp, handleClosePlayer, togglePlay, handleSkipBy, handleFullscreen]);

  const triggerQualityFallback = useCallback(
    (kind: 'video' | 'audio', reasonLabel?: string) => {
      const snap = fallbackRef.current;
      if (snap.offlineBlobUrl || snap.trailerMode) {
        setIsBuffering(false);
        setPlaybackError('Impossible de lire ce flux local.');
        return;
      }
      internalReloadingRef.current = true;
      userPausedRef.current = false;
      setIsBuffering(true);
      if (reasonLabel) {
        setStreamNotice(reasonLabel);
        window.setTimeout(() => setStreamNotice(''), 4000);
      }
      if (kind === 'audio') {
        if (snap.fallbackStep < 1) {
          const resumeAt = getActualCurrentTime();
          setFallbackStep(1);
          setSafeMode(true);
          setTranscodeStartSec(Math.floor(resumeAt));
          setRetryNonce((n) => n + 1);
          setQuality('audio-aac');
          setPlaybackError('');
        } else {
          internalReloadingRef.current = false;
          setIsBuffering(false);
          setPlaybackError('Impossible de lire ce flux audio.');
        }
        return;
      }
      // Preserve the user's chosen resolution ('original' stays 'original') while activating universal CPU H.264 8-bit + AAC stereo
      const resumeAt = getActualCurrentTime();
      if (snap.fallbackStep === 0 && !snap.safeMode) {
        setFallbackStep(1);
        setSafeMode(true);
        setAudioLayout('stereo');
        setBitDepthMode('8bit');
        setTranscodeStartSec(Math.floor(resumeAt));
        setRetryNonce((n) => n + 1);
        setPlaybackError('');
      } else if (snap.fallbackStep < 2) {
        setFallbackStep(2);
        setSafeMode(true);
        setAudioLayout('stereo');
        setBitDepthMode('8bit');
        setTranscodeStartSec(Math.floor(resumeAt));
        setRetryNonce((n) => n + 1);
        setPlaybackError('');
      } else {
        internalReloadingRef.current = false;
        setIsBuffering(false);
        setPlaybackError(
          'Le lecteur n’a pas pu décoder ce flux vidéo/audio. Vérifiez que FFmpeg est bien présent sur le serveur Hôte.'
        );
      }
    },
    [getActualCurrentTime]
  );

  const stableTicketForStream =
    media && initialTicketSnapshotRef.current.mediaId === media.id
      ? initialTicketSnapshotRef.current.ticket || streamTicket || null
      : streamTicket;

  const rawStreamQuality: TranscodeQuality =
    fallbackStep >= 2 && quality === 'original' && media?.mediaKind !== 'audio'
      ? pickFallbackVideoQuality(2, transcodeSettings)
      : quality;
  const effectiveStreamQuality: TranscodeQuality =
    media?.mediaKind !== 'audio' && transcodeSettings
      ? resolveEffectiveVideoQuality(rawStreamQuality, transcodeSettings)
      : rawStreamQuality;

  const streamParams = new URLSearchParams();
  if (stableTicketForStream) streamParams.set('ticket', stableTicketForStream);
  if (effectiveStreamQuality !== 'original') streamParams.set('quality', effectiveStreamQuality);
  if (audioTrackIndex > 0) streamParams.set('atrack', String(audioTrackIndex));
  if (audioLayout !== 'auto') streamParams.set('alayout', audioLayout);
  if (bitDepthMode !== 'auto') streamParams.set('bdepth', bitDepthMode);
  if (safeMode) streamParams.set('safe', '1');
  if (clientCaps.isFireTvDevice || safeMode || fallbackStep >= 1) {
    streamParams.set('lite', '1');
  }
  if (transcodeStartSec > 0) {
    streamParams.set('t', String(Math.floor(transcodeStartSec)));
  }
  if (retryNonce > 0) {
    streamParams.set('r', String(retryNonce));
  }
  if (clientCaps.supportsHevc8) streamParams.set('hevc', '1');
  if (clientCaps.supportsHevc10) streamParams.set('hevc10', '1');
  if (clientCaps.supportsAc3) streamParams.set('ac3', '1');
  if (clientCaps.supportsEac3) streamParams.set('eac3', '1');
  if (clientCaps.supportsAv1) streamParams.set('av1', '1');

  const isLiveTranscodeRequested =
    Boolean(media) &&
    !offlineBlobUrl &&
    !trailerMode &&
    (safeMode ||
      quality !== 'original' ||
      audioTrackIndex > 0 ||
      audioLayout !== 'auto' ||
      bitDepthMode !== 'auto' ||
      (media
        ? isLikelyAutoTranscoded(
            {
              ...media,
              videoCodec: media.videoCodec || (!hasMediaStartedRef.current ? probedVideoCodec : undefined),
              audioCodec: media.audioCodec || (!hasMediaStartedRef.current ? probedAudioCodec : undefined),
              bitDepth: media.bitDepth ?? (!hasMediaStartedRef.current ? probedBitDepth : undefined),
            },
            clientCaps
          )
        : false));

  const streamQuery = streamParams.toString();
  const useAppleHlsTransport = Boolean(clientCaps.isAppleWebKit && isLiveTranscodeRequested);
  const activeStreamStartSec =
    transcodeStartSec > 0 && isLiveTranscodeRequested ? Math.floor(transcodeStartSec) : 0;
  const baseStreamPath =
    useAppleHlsTransport
      ? `/api/stream/${encodeURIComponent(media?.id || '')}/hls/index.m3u8`
      : `/api/stream/${encodeURIComponent(media?.id || '')}`;
  const baseStreamUrl = streamQuery ? `${baseStreamPath}?${streamQuery}` : baseStreamPath;

  const resolvedTrailerUrl =
    media?.trailerUrl && media.trailerUrl.startsWith('/api/stream/') && trailerTicket
      ? `${media.trailerUrl.split('?')[0]}?ticket=${encodeURIComponent(trailerTicket)}`
      : media?.trailerUrl;

  const streamUrl = !media
    ? ''
    : ticketLoading && !offlineBlobUrl
      ? ''
      : trailerMode && resolvedTrailerUrl
        ? resolvedTrailerUrl
        : offlineBlobUrl || baseStreamUrl;
  const mediaElementKey = `${media?.id || 'none'}-${trailerMode ? 'trailer' : 'main'}-${
    useAppleHlsTransport ? 'hls' : 'direct'
  }-r${retryNonce}${safeMode ? '-safe' : ''}`;

  useEffect(() => {
    hasMediaStartedRef.current = false;
    airPlayTargetActiveRef.current = false;
    bufferingStartedAtRef.current = null;
    stallTimestampsRef.current = [];
    lastMonitorTimeRef.current = -1;
    lastAdvancingTimeRef.current = 0;
    freezeWatchRef.current = { lastTime: 0, lastFrames: -1, stuckTicks: 0 };
    const clearReloadGuard = window.setTimeout(() => {
      internalReloadingRef.current = false;
    }, 3500);
    return () => window.clearTimeout(clearReloadGuard);
  }, [mediaElementKey, streamUrl]);

  useEffect(() => {
    const video = mediaElRef.current as AirPlayVideoElement | null;
    if (!video) return;

    const syncAirPlayTarget = () => {
      const isWireless = Boolean(video.webkitCurrentPlaybackTargetIsWireless);
      airPlayTargetActiveRef.current = isWireless;
      if (isWireless) {
        hasMediaStartedRef.current = true;
        bufferingStartedAtRef.current = null;
        setIsBuffering(false);
        setPlaybackError('');
        setIsPlaying(true);
      }
    };

    syncAirPlayTarget();
    video.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', syncAirPlayTarget);
    return () =>
      video.removeEventListener('webkitcurrentplaybacktargetiswirelesschanged', syncAirPlayTarget);
  }, [mediaElementKey, streamUrl]);

  // Smooth DOM-ref progress & buffered track sync (zero 20Hz React re-renders so Fire TV Stick never stutters)
  useEffect(() => {
    if (!media || !isPlaying) return;
    let rafId = 0;
    let lastReactSyncMs = 0;
    let lastPositionStateMs = 0;

    const readBufferedEnd = (el: HTMLMediaElement) => {
      try {
        const len = el.buffered.length;
        if (len <= 0) return 0;
        const offset = getElementTranscodeOffset(el);
        const localPos = el.currentTime || 0;
        for (let i = 0; i < len; i++) {
          if (localPos >= el.buffered.start(i) - 0.5 && localPos <= el.buffered.end(i) + 0.5) {
            return offset + el.buffered.end(i);
          }
        }
        return offset + el.buffered.end(len - 1);
      } catch {
        return 0;
      }
    };

    const tick = (nowMs: number) => {
      const el = mediaElRef.current;
      if (
        el &&
        !pointerScrubbingRef.current &&
        !internalReloadingRef.current &&
        Date.now() >= seekLockUntilRef.current
      ) {
        const rawTime = Number.isFinite(el.currentTime) ? el.currentTime : 0;
        if (
          !el.paused &&
          el.readyState >= 2 &&
          (rawTime > lastAdvancingTimeRef.current + 0.04 || el.readyState >= 3)
        ) {
          lastAdvancingTimeRef.current = rawTime;
          hasMediaStartedRef.current = true;
          bufferingStartedAtRef.current = null;
          if (isBufferingRef.current) {
            isBufferingRef.current = false;
            setIsBuffering(false);
          }
        }

        const pos = getActualCurrentTime();
        const totalDuration = getEffectiveDuration();
        if (
          !isClosedOrUnmountedRef.current &&
          !hasExitedAndFlushedRef.current &&
          el.getAttribute('src') &&
          (hasMediaStartedRef.current || rawTime > 0)
        ) {
          recordLastKnownPlayback(media, pos, totalDuration, Boolean(el.ended));
        }

        if (controlsVisibleRef.current || isMiniModeRef.current) {
          const bufEnd = readBufferedEnd(el);
          if (totalDuration > 0) {
            const frac = Math.max(0, Math.min(1, pos / totalDuration));
            const progress = `${frac * 100}%`;
            const bufFrac =
              bufEnd > 0 ? Math.max(frac, Math.min(1, bufEnd / totalDuration)) : 0;
            const bufWidth = `${bufFrac * 100}%`;
            if (mainProgressFillRef.current) {
              mainProgressFillRef.current.style.width = progress;
            }
            if (mainProgressThumbRef.current) {
              mainProgressThumbRef.current.style.left = progress;
            }
            if (mainBufferedFillRef.current) {
              mainBufferedFillRef.current.style.width = bufWidth;
            }
            if (miniProgressFillRef.current) {
              miniProgressFillRef.current.style.width = progress;
            }
            if (miniBufferedFillRef.current) {
              miniBufferedFillRef.current.style.width = bufWidth;
            }
          }
          const formatted = formatPlayerTime(pos);
          if (mainCurrentTimeTextRef.current) {
            mainCurrentTimeTextRef.current.textContent = formatted;
          }
          if (miniCurrentTimeTextRef.current) {
            miniCurrentTimeTextRef.current.textContent = formatted;
          }
          if (scrubBarRef.current) {
            scrubBarRef.current.setAttribute('aria-valuenow', String(Math.round(pos)));
          }
          if (nowMs - lastReactSyncMs >= 1000) {
            lastReactSyncMs = nowMs;
            lastUiSyncMsRef.current = Date.now();
            setCurrentTime(pos);
            setBufferedEnd(bufEnd);
          }
        }

        if (nowMs - lastPositionStateMs >= 1000) {
          lastPositionStateMs = nowMs;
          syncMediaSessionPosition();
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    media?.id,
    isPlaying,
    getActualCurrentTime,
    getEffectiveDuration,
    getElementTranscodeOffset,
    recordLastKnownPlayback,
    syncMediaSessionPosition,
  ]);

  // Playback health watchdog: detect unplayable source or stalled video with missing picture/frames/audio
  useEffect(() => {
    if (!media || !streamUrl || trailerMode || offlineBlobUrl || playbackError || ticketLoading) return;
    const isVideo = media.mediaKind !== 'audio';
    const isHlsStream = streamUrl.includes('/hls/index.m3u8');
    const skipFrameChecks = clientCaps.isAppleWebKit || clientCaps.isAndroidOrFireTv || isHlsStream;
    const waitMs = skipFrameChecks ? 8500 : 4500;
    const checkTimer = window.setTimeout(() => {
      const el = mediaElRef.current;
      if (!el || userPausedRef.current || isClosedOrUnmountedRef.current || internalReloadingRef.current) return;
      if ((el.error || el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) && fallbackStep < 2) {
        triggerQualityFallback(isVideo ? 'video' : 'audio', 'Passage automatique en flux compatible');
        return;
      }
      if (isVideo && (el.readyState >= 2 || el.currentTime >= 2.0)) {
        const videoEl = el instanceof HTMLVideoElement ? el : null;
        const missingPicture = videoEl ? videoEl.videoWidth === 0 : false;
        const vFrames = getDecodedVideoFrameCount(videoEl);
        // Apple WebKit / AVPlayer HLS and Android/FireTV MediaCodec WebViews frequently report 0 decoded frames while playing
        const blackFrames =
          !skipFrameChecks &&
          !el.paused &&
          el.currentTime >= 3.0 &&
          typeof vFrames === 'number' &&
          vFrames === 0;
        if ((missingPicture || blackFrames) && !safeMode && fallbackStep < 2) {
          triggerQualityFallback('video', 'Flux compatible H.264/AAC (qualité originale conservée)');
        }
      }
    }, waitMs);

    return () => window.clearTimeout(checkTimer);
  }, [media?.id, media?.mediaKind, quality, safeMode, transcodeStartSec, fallbackStep, trailerMode, offlineBlobUrl, playbackError, ticketLoading, streamUrl, clientCaps.isAppleWebKit, clientCaps.isAndroidOrFireTv, triggerQualityFallback]);

  // Continuous mid-playback stall & frozen-frame (black screen) rescue
  useEffect(() => {
    if (!media || !streamUrl || trailerMode || offlineBlobUrl || playbackError || ticketLoading) return;
    if (fallbackStep >= 2) return;
    const isVideo = media.mediaKind !== 'audio';
    const isHlsStream = streamUrl.includes('/hls/index.m3u8');
    const skipFrameChecks = clientCaps.isAppleWebKit || clientCaps.isAndroidOrFireTv || isHlsStream;

    const monitorTimer = window.setInterval(() => {
      const el = mediaElRef.current;
      if (airPlayTargetActiveRef.current) {
        bufferingStartedAtRef.current = null;
        return;
      }
      if (!el || userPausedRef.current || isClosedOrUnmountedRef.current || internalReloadingRef.current || el.ended) {
        bufferingStartedAtRef.current = null;
        return;
      }
      const now = Date.now();

      // 1. Detect prolonged mid-stream buffering only when playback has genuinely stopped advancing
      const timeDeltaSinceTick =
        lastMonitorTimeRef.current >= 0 ? el.currentTime - lastMonitorTimeRef.current : 0;
      lastMonitorTimeRef.current = el.currentTime;

      if (timeDeltaSinceTick >= 0.25 && !el.paused) {
        // Playback is actively advancing — never leave buffering banner stuck or trigger false stall fallback
        bufferingStartedAtRef.current = null;
        if (el.currentTime >= 15) {
          prematureEofRetriesRef.current = 0;
        }
        if (isBufferingRef.current) {
          isBufferingRef.current = false;
          setIsBuffering(false);
        }
      } else {
        const isCurrentlyStalled =
          !el.paused && el.readyState < 3 && el.networkState !== HTMLMediaElement.NETWORK_IDLE;
        if (isCurrentlyStalled && hasMediaStartedRef.current) {
          if (bufferingStartedAtRef.current === null) {
            bufferingStartedAtRef.current = now;
            stallTimestampsRef.current = [
              ...stallTimestampsRef.current.filter((t) => now - t < 45_000),
              now,
            ];
          }
          if (
            now - bufferingStartedAtRef.current >= 22_000 ||
            stallTimestampsRef.current.length >= 10
          ) {
            bufferingStartedAtRef.current = null;
            stallTimestampsRef.current = [];
            triggerQualityFallback(
              isVideo ? 'video' : 'audio',
              'Passage automatique en lecture fluide sans coupures'
            );
            return;
          }
        } else {
          bufferingStartedAtRef.current = null;
        }
      }

      // 2. Detect black / frozen video frames while time continues advancing mid-film (skip frame-counter checks on WebKit/Android/HLS)
      if (isVideo && !el.paused && el.readyState >= 2) {
        const videoEl = el instanceof HTMLVideoElement ? el : null;
        const vFrames = getDecodedVideoFrameCount(videoEl);
        const missingVideoDims = videoEl ? videoEl.videoWidth === 0 && el.currentTime > 2.5 : false;
        const timeAdvanced = el.currentTime - freezeWatchRef.current.lastTime;
        const framesFrozen =
          !skipFrameChecks &&
          typeof vFrames === 'number' &&
          freezeWatchRef.current.lastFrames > 0 &&
          timeAdvanced >= 2.2 &&
          vFrames === freezeWatchRef.current.lastFrames;

        if (missingVideoDims || framesFrozen) {
          freezeWatchRef.current.stuckTicks += 1;
          if (freezeWatchRef.current.stuckTicks >= 2) {
            freezeWatchRef.current.stuckTicks = 0;
            triggerQualityFallback('video', 'Correction automatique écran noir détecté');
            return;
          }
        } else {
          freezeWatchRef.current.stuckTicks = 0;
        }
        freezeWatchRef.current.lastTime = el.currentTime;
        if (typeof vFrames === 'number') {
          freezeWatchRef.current.lastFrames = vFrames;
        }
      }
    }, 2000);

    return () => window.clearInterval(monitorTimer);
  }, [media?.id, media?.mediaKind, streamUrl, trailerMode, offlineBlobUrl, playbackError, ticketLoading, fallbackStep, clientCaps.isAppleWebKit, clientCaps.isAndroidOrFireTv, triggerQualityFallback]);

  // Startup stall watchdog: never trap the user on an endless black screen if the stream fails to start
  useEffect(() => {
    if (!media || !streamUrl || ticketLoading || playbackError || trailerMode || offlineBlobUrl) {
      return;
    }
    const isVideo = media.mediaKind !== 'audio';
    const startupTimeoutMs =
      isLiveTranscodeRequested || isLiveTranscodeRef.current || safeMode || clientCaps.isAppleWebKit
        ? 24_000
        : 12_000;
    const stallTimer = window.setTimeout(() => {
      const el = mediaElRef.current;
      if (
        airPlayTargetActiveRef.current ||
        Boolean((el as AirPlayVideoElement | null)?.webkitCurrentPlaybackTargetIsWireless)
      ) {
        hasMediaStartedRef.current = true;
        setIsBuffering(false);
        setPlaybackError('');
        return;
      }
      if (!el || userPausedRef.current) return;
      const videoEl = el instanceof HTMLVideoElement ? el : null;
      const hasPicture = !isVideo || (videoEl ? videoEl.videoWidth > 0 : false);
      if (hasMediaStartedRef.current && hasPicture && (el.currentTime > 0.1 || el.readyState >= 2)) {
        return;
      }
      if (el.readyState >= 2 && el.currentTime > 0.25 && hasPicture) {
        hasMediaStartedRef.current = true;
        setIsBuffering(false);
        return;
      }
      internalReloadingRef.current = false;
      if (fallbackStep < 2) {
        triggerQualityFallback(isVideo ? 'video' : 'audio', 'Démarrage optimisé en mode compatible');
      } else {
        setIsBuffering(false);
        setPlaybackError(
          'La vidéo met trop de temps à démarrer sur cet appareil. Appuyez sur Fermer pour revenir au catalogue.'
        );
      }
    }, startupTimeoutMs);
    return () => window.clearTimeout(stallTimer);
  }, [
    media?.id,
    media?.mediaKind,
    mediaElementKey,
    streamUrl,
    ticketLoading,
    playbackError,
    trailerMode,
    offlineBlobUrl,
    fallbackStep,
    safeMode,
    isLiveTranscodeRequested,
    clientCaps.isAppleWebKit,
    triggerQualityFallback,
  ]);

  useEffect(() => {
    if (!media || !streamUrl || ticketLoading || playbackError) return;
    const el = mediaElRef.current;
    if (!el) return;
    if (!userPausedRef.current && !isClosedOrUnmountedRef.current && (!watchParty || watchParty.status === 'playing')) {
      attemptPlay(el);
    }
  }, [media?.id, streamUrl, ticketLoading, playbackError, attemptPlay, watchParty?.status]);

  const handlePlaybackEnded = useCallback(() => {
    const pos = getActualCurrentTime();
    const dur = getEffectiveDuration();
    if (
      !trailerMode &&
      !offlineBlobUrl &&
      !isClosedOrUnmountedRef.current &&
      isPrematurePlaybackStop({
        positionSec: pos,
        durationSec: dur,
        isUserStopping: userPausedRef.current,
      }) &&
      (fallbackStep < 2 || prematureEofRetriesRef.current < 4)
    ) {
      prematureEofRetriesRef.current += 1;
      internalReloadingRef.current = true;
      setIsBuffering(true);
      if (!safeMode) {
        setSafeMode(true);
        setAudioLayout('stereo');
        setBitDepthMode('8bit');
        setFallbackStep(1);
      } else if (fallbackStep < 2 && prematureEofRetriesRef.current >= 2) {
        setFallbackStep(2);
      }
      setTranscodeStartSec(Math.floor(pos));
      setRetryNonce((n) => n + 1);
      return;
    }
    if (!trailerMode) {
      const finalDur = dur > 0 ? dur : Math.max(1, pos);
      recordLastKnownPlayback(media, finalDur, finalDur, true);
      persistProgress(finalDur, finalDur, true, true);
      if (media) flushedMediaIdRef.current = media.id;
    }
    if (!trailerMode && watchParty && watchParty.autoPlayNextEpisode && nextSeriesEpisode) {
      isClosedOrUnmountedRef.current = true;
      hasExitedAndFlushedRef.current = true;
      teardownMediaElement();
      sendPlaybackStop(media?.id);
      onSyncWatchParty({
        mediaId: nextSeriesEpisode.id,
        status: 'playing',
        positionSec: 0,
      }).catch(() => {});
      onSwitchMedia?.(nextSeriesEpisode);
    }
  }, [
    fallbackStep,
    getActualCurrentTime,
    getEffectiveDuration,
    media,
    nextSeriesEpisode,
    offlineBlobUrl,
    onSwitchMedia,
    onSyncWatchParty,
    persistProgress,
    recordLastKnownPlayback,
    safeMode,
    sendPlaybackStop,
    teardownMediaElement,
    trailerMode,
    watchParty,
  ]);

  const getMiniAspectRatio = useCallback(() => {
    const videoEl = mediaElRef.current instanceof HTMLVideoElement ? mediaElRef.current : null;
    return videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0
      ? Math.max(1.15, Math.min(2.35, videoEl.videoWidth / videoEl.videoHeight))
      : 16 / 9;
  }, []);

  const applyMiniPointerDelta = useCallback(
    (clientX: number, clientY: number) => {
      const interaction = miniInteractionRef.current;
      if (!interaction) return;
      if (interaction.mode === 'move') {
        const dx = clientX - interaction.startX;
        const dy = clientY - interaction.startY;
        if (!interaction.moved && Math.hypot(dx, dy) < 6) {
          return;
        }
        interaction.moved = true;
        const next = clampMiniRect(
          {
            ...interaction.startRect,
            x: interaction.startRect.x + dx,
            y: interaction.startRect.y + dy,
          },
          getMiniAspectRatio()
        );
        latestMiniRectRef.current = next;
        if (miniStageRef.current) {
          miniStageRef.current.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
        }
        return;
      }

      const { corner, startX, startY, startRect, aspectRatio } = interaction;
      const dx = clientX - startX;
      const dy = clientY - startY;
      const dxSigned = corner === 'se' || corner === 'ne' ? dx : -dx;
      const dySigned = corner === 'se' || corner === 'sw' ? dy : -dy;
      const deltaW =
        Math.abs(dxSigned) >= Math.abs(dySigned * aspectRatio)
          ? dxSigned
          : dySigned * aspectRatio;

      const rawW = startRect.w + deltaW;
      const vw = typeof window !== 'undefined' ? window.innerWidth || 390 : 390;
      const vh = typeof window !== 'undefined' ? window.innerHeight || 844 : 844;
      const minW = Math.min(176, vw - 16);
      const maxWByHeight = Math.round((vh - 24) * aspectRatio);
      const maxW = Math.max(minW, Math.min(vw - 16, 720, maxWByHeight));
      const targetW = Math.max(minW, Math.min(maxW, Math.round(rawW)));
      const targetH = Math.max(100, Math.round(targetW / aspectRatio));

      const anchorRight = startRect.x + startRect.w;
      const anchorBottom = startRect.y + startRect.h;

      const rawX = corner === 'nw' || corner === 'sw' ? anchorRight - targetW : startRect.x;
      const rawY = corner === 'nw' || corner === 'ne' ? anchorBottom - targetH : startRect.y;

      const next = clampMiniRect(
        {
          x: rawX,
          y: rawY,
          w: targetW,
          h: targetH,
        },
        aspectRatio
      );
      latestMiniRectRef.current = next;
      if (miniStageRef.current) {
        miniStageRef.current.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
        miniStageRef.current.style.width = `${next.w}px`;
        miniStageRef.current.style.height = `${next.h}px`;
      }
    },
    [getMiniAspectRatio]
  );

  const finishMiniInteraction = useCallback(() => {
    const interaction = miniInteractionRef.current;
    if (!interaction) return;
    miniInteractionRef.current = null;
    if (interaction.mode === 'move' && !interaction.moved) {
      setMiniControlsVisible((v) => !v);
    } else {
      setMiniRect(latestMiniRectRef.current);
      try {
        localStorage.setItem(MINI_RECT_STORAGE_KEY, JSON.stringify(latestMiniRectRef.current));
      } catch {
        // Ignore
      }
    }
  }, []);

  useEffect(() => {
    const onWindowPointerMove = (e: PointerEvent) => {
      const interaction = miniInteractionRef.current;
      if (!interaction || interaction.pointerId !== e.pointerId) return;
      pendingMiniPointerRef.current = {
        pointerId: e.pointerId,
        clientX: e.clientX,
        clientY: e.clientY,
      };
      if (miniPointerRafRef.current === null) {
        miniPointerRafRef.current = window.requestAnimationFrame(() => {
          miniPointerRafRef.current = null;
          const pending = pendingMiniPointerRef.current;
          pendingMiniPointerRef.current = null;
          if (pending) applyMiniPointerDelta(pending.clientX, pending.clientY);
        });
      }
    };
    const onWindowPointerUp = (e: PointerEvent) => {
      const interaction = miniInteractionRef.current;
      if (!interaction || interaction.pointerId !== e.pointerId) return;
      if (miniPointerRafRef.current !== null) {
        window.cancelAnimationFrame(miniPointerRafRef.current);
        miniPointerRafRef.current = null;
      }
      pendingMiniPointerRef.current = null;
      if (e.type === 'pointerup') applyMiniPointerDelta(e.clientX, e.clientY);
      finishMiniInteraction();
    };
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
      if (miniPointerRafRef.current !== null) {
        window.cancelAnimationFrame(miniPointerRafRef.current);
        miniPointerRafRef.current = null;
      }
      pendingMiniPointerRef.current = null;
    };
  }, [applyMiniPointerDelta, finishMiniInteraction]);

  if (!media) return null;

  const syncDurationFromElement = (el: HTMLMediaElement) => {
    const nativeDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    const offset = getElementTranscodeOffset(el);
    const isLive =
      !offlineBlobUrl &&
      !trailerMode &&
      (isLiveTranscodeRequested ||
        quality !== 'original' ||
        audioTrackIndex > 0 ||
        audioLayout !== 'auto' ||
        bitDepthMode !== 'auto' ||
        safeMode ||
        offset > 0 ||
        !Number.isFinite(el.duration) ||
        el.duration <= 0 ||
        (transcodeStartSec > 0 &&
          knownDuration > 0 &&
          nativeDur > 0 &&
          nativeDur < knownDuration - 2 &&
          Math.abs(transcodeStartSec + nativeDur - knownDuration) <= 8));

    isLiveTranscodeRef.current = isLive;

    const resolvedDuration = isLive
      ? knownDuration > 0
        ? knownDuration
        : nativeDur > 0
          ? Math.max(durationRef.current, offset + nativeDur)
          : durationRef.current
      : nativeDur > 0
        ? nativeDur
        : knownDuration;

    if (resolvedDuration > 0 && Math.abs(resolvedDuration - durationRef.current) >= 0.5) {
      setDuration(resolvedDuration);
    }
    return { isLive, resolvedDuration };
  };

  const handleLoadedMetadata = () => {
    internalReloadingRef.current = false;
    lastAdvancingTimeRef.current = 0;
    const el = mediaElRef.current;
    if (!el) return;
    el.muted = mutedRef.current;
    el.volume = mutedRef.current ? 0 : (volumeRef.current > 0 ? volumeRef.current : 1);
    setPlaybackError('');

    const { isLive, resolvedDuration } = syncDurationFromElement(el);

    if (pendingNativeSeekRef.current !== null) {
      const target = pendingNativeSeekRef.current;
      pendingNativeSeekRef.current = null;
      hasAppliedInitialResumeRef.current = true;
      recordLastKnownPlayback(media, target, resolvedDuration, false);
      if (!isLive) {
        seekLockUntilRef.current = Date.now() + 850;
        el.currentTime = target;
        lastAdvancingTimeRef.current = target;
        setCurrentTime(target);
      } else {
        seekLockUntilRef.current = Date.now() + 1800;
        internalReloadingRef.current = true;
        setIsBuffering(true);
        setTranscodeStartSec(Math.floor(target));
        setCurrentTime(target);
        return;
      }
    } else if (!hasAppliedInitialResumeRef.current) {
      hasAppliedInitialResumeRef.current = true;
      if (!disableHistory && !trailerMode && !startFromBeginning && !watchParty) {
        const saved = getSavedProgress(media.id, activeProfileId, activeAccountId);
        if (saved > 2 && (resolvedDuration <= 0 || saved < resolvedDuration - 2)) {
          recordLastKnownPlayback(media, saved, resolvedDuration, false);
          if (!isLive) {
            el.currentTime = saved;
            lastAdvancingTimeRef.current = saved;
            setCurrentTime(saved);
          } else if (transcodeStartSec === 0 && saved > 4) {
            internalReloadingRef.current = true;
            setIsBuffering(true);
            setTranscodeStartSec(Math.floor(saved));
            setCurrentTime(saved);
            return;
          }
        }
      }
    }

    if (!userPausedRef.current && !isClosedOrUnmountedRef.current && (!watchParty || watchParty.status === 'playing')) {
      attemptPlay(el);
    } else {
      setIsBuffering(false);
    }
  };

  const handleDurationChange = () => {
    const el = mediaElRef.current;
    if (el) syncDurationFromElement(el);
  };

  const handleTimeUpdate = () => {
    const el = mediaElRef.current;
    if (!el || isClosedOrUnmountedRef.current || hasExitedAndFlushedRef.current || internalReloadingRef.current) {
      return;
    }
    const rawTime = Number.isFinite(el.currentTime) ? el.currentTime : 0;
    if (!el.paused && el.readyState >= 2 && (rawTime > lastAdvancingTimeRef.current + 0.04 || el.readyState >= 3)) {
      lastAdvancingTimeRef.current = rawTime;
      hasMediaStartedRef.current = true;
      bufferingStartedAtRef.current = null;
      if (isBufferingRef.current) {
        isBufferingRef.current = false;
        setIsBuffering(false);
      }
    }
    const actualPos = getActualCurrentTime();
    const effectiveDur = getEffectiveDuration();
    if (effectiveDur > 0 && Math.abs(effectiveDur - durationRef.current) >= 1) {
      setDuration(effectiveDur);
    }
    if (
      el.getAttribute('src') &&
      (hasMediaStartedRef.current || rawTime > 0 || el.ended) &&
      Date.now() >= seekLockUntilRef.current
    ) {
      recordLastKnownPlayback(media, actualPos, effectiveDur, Boolean(el.ended));
    }
    if (!pointerScrubbingRef.current && Date.now() >= seekLockUntilRef.current) {
      const now = Date.now();
      if (el.paused || ((controlsVisibleRef.current || isMiniModeRef.current) && now - lastUiSyncMsRef.current >= 950)) {
        lastUiSyncMsRef.current = now;
        setCurrentTime(actualPos);
      }
      syncMediaSessionPosition();
    }
    if (!trailerMode && actualPos >= 1) {
      const now = Date.now();
      if (now - lastPersistMsRef.current >= 1500) {
        lastPersistMsRef.current = now;
        persistProgress(actualPos, effectiveDur, false);
      }
    }
    const isHlsStream = Boolean(streamUrl && streamUrl.includes('/hls/index.m3u8'));
    const skipFrameChecks = clientCaps.isAppleWebKit || clientCaps.isAndroidOrFireTv || isHlsStream;
    const audioDecoded = (el as HTMLVideoElement & { webkitAudioDecodedByteCount?: number })
      .webkitAudioDecodedByteCount;
    const videoEl = el instanceof HTMLVideoElement ? el : null;
    const videoDecodedFrames = getDecodedVideoFrameCount(videoEl);
    if (
      !skipFrameChecks &&
      !zeroFrameCheckedRef.current &&
      media.mediaKind !== 'audio' &&
      !trailerMode &&
      !offlineBlobUrl &&
      !safeMode &&
      fallbackStep === 0 &&
      !el.paused &&
      el.readyState >= 2 &&
      el.currentTime >= 4.0 &&
      el.currentTime <= 10 &&
      typeof videoDecodedFrames === 'number' &&
      videoDecodedFrames === 0
    ) {
      zeroFrameCheckedRef.current = true;
      triggerQualityFallback('video');
      return;
    }
    if (
      !skipFrameChecks &&
      !silentAudioCheckedRef.current &&
      media.mediaKind !== 'audio' &&
      Boolean(media.audioCodec || probedAudioCodec) &&
      !trailerMode &&
      !offlineBlobUrl &&
      !safeMode &&
      fallbackStep === 0 &&
      !el.paused &&
      el.readyState >= 2 &&
      !el.muted &&
      el.volume > 0 &&
      videoEl &&
      videoEl.videoWidth > 0 &&
      el.currentTime >= 8.0 &&
      el.currentTime <= 14 &&
      typeof audioDecoded === 'number' &&
      audioDecoded === 0
    ) {
      silentAudioCheckedRef.current = true;
      triggerQualityFallback('video');
    }
  };

  const handleQualityChange = (nextQuality: TranscodeQuality) => {
    if (!canChangeTranscode) {
      setStreamNotice('Changement de qualité verrouillé par l’administrateur.');
      window.setTimeout(() => setStreamNotice(''), 3500);
      return;
    }
    if (
      media.mediaKind !== 'audio' &&
      isVideoTranscodeQuality(nextQuality) &&
      !allowedVideoQualities.includes(nextQuality)
    ) {
      setStreamNotice('Cette qualité n’est pas autorisée dans les réglages de transcodage du Hôte.');
      window.setTimeout(() => setStreamNotice(''), 3500);
      return;
    }
    if (nextQuality === quality && !safeMode) return;
    internalReloadingRef.current = true;
    userChangedQualityRef.current = true;
    const pos = getActualCurrentTime();
    revealControls();
    setPlaybackError('');
    setIsBuffering(true);
    setSafeMode(false);
    setFallbackStep(nextQuality === 'original' ? 0 : 1);

    if (
      nextQuality === 'original' &&
      audioTrackIndex === 0 &&
      audioLayout === 'auto' &&
      bitDepthMode === 'auto' &&
      !isLikelyAutoTranscoded(media, clientCaps)
    ) {
      pendingNativeSeekRef.current = pos;
      setTranscodeStartSec(0);
      setQuality('original');
    } else {
      pendingNativeSeekRef.current = null;
      setTranscodeStartSec(Math.floor(pos));
      setQuality(nextQuality);
    }
    setCurrentTime(pos);

    if (media.mediaKind === 'audio') {
      if (
        nextQuality === 'original' ||
        nextQuality === 'audio-lossless' ||
        nextQuality === 'audio-aac' ||
        nextQuality === 'audio-ac3'
      ) {
        onUpdatePlayerPreferences?.({ audioQuality: nextQuality }, true);
      }
    } else if (isVideoTranscodeQuality(nextQuality)) {
      onUpdatePlayerPreferences?.({ videoQuality: nextQuality as VideoTranscodeQuality }, true);
    }
  };

  const handleAudioConfigChange = (next: {
    trackIndex?: number;
    layout?: TranscodeAudioLayout;
    bitDepth?: TranscodeBitDepth;
  }) => {
    const wantsTranscodeChange = next.layout !== undefined || next.bitDepth !== undefined;
    if (wantsTranscodeChange && !canChangeTranscode && next.trackIndex === undefined) {
      setStreamNotice('Réglages audio/encodage verrouillés par l’administrateur.');
      window.setTimeout(() => setStreamNotice(''), 3500);
      return;
    }

    internalReloadingRef.current = true;
    userChangedAudioRef.current = true;
    const pos = getActualCurrentTime();
    revealControls();
    setPlaybackError('');
    setIsBuffering(true);
    setSafeMode(false);
    setFallbackStep(0);

    const prefsPatch: Partial<UserPlayerPreferences> = {};
    if (typeof next.trackIndex === 'number') {
      setAudioTrackIndex(next.trackIndex);
      prefsPatch.audioTrackByMediaId = { [media.id]: next.trackIndex };
      const seriesKey = normalizeSeriesLookupKey(media.seriesName);
      if (seriesKey) {
        prefsPatch.audioTrackBySeries = { [seriesKey]: next.trackIndex };
      }
      const tracks = media.audioTracks?.length ? media.audioTracks : probedAudioTracks;
      const selectedTrack = tracks.find((t) => t.audioIndex === next.trackIndex);
      const langCode = selectedTrack
        ? normalizeAudioLangCode(selectedTrack.language, selectedTrack.label)
        : undefined;
      if (langCode) {
        prefsPatch.preferredAudioLanguage = langCode;
      }
    }
    if (next.layout !== undefined && canChangeTranscode) {
      setAudioLayout(next.layout);
      prefsPatch.audioLayout = next.layout;
    }
    if (next.bitDepth !== undefined && canChangeTranscode) {
      setBitDepthMode(next.bitDepth);
      prefsPatch.bitDepthMode = next.bitDepth;
    }
    if (Object.keys(prefsPatch).length > 0) {
      onUpdatePlayerPreferences?.(prefsPatch, true);
    }
    pendingNativeSeekRef.current = null;
    setTranscodeStartSec(Math.floor(pos));
    setCurrentTime(pos);
  };

  const handleVolumeChange = (val: number) => {
    const el = mediaElRef.current;
    if (!el) return;
    const clamped = Math.max(0, Math.min(1, val));
    el.volume = clamped;
    el.muted = clamped === 0;
    volumeRef.current = clamped;
    mutedRef.current = clamped === 0;
    setVolume(clamped);
    setMuted(clamped === 0);
    setAutoplayMutedNotice(false);
    onUpdatePlayerPreferences?.({ volume: clamped, muted: clamped === 0 }, false);
    revealControls();
  };

  const toggleMute = () => {
    const el = mediaElRef.current;
    if (!el) return;
    const nextMuted = !el.muted;
    const targetVol = volumeRef.current > 0 ? volumeRef.current : 1;
    el.muted = nextMuted;
    el.volume = nextMuted ? 0 : targetVol;
    mutedRef.current = nextMuted;
    if (!nextMuted && volumeRef.current === 0) {
      volumeRef.current = 1;
      setVolume(1);
    }
    setMuted(nextMuted);
    setAutoplayMutedNotice(false);
    onUpdatePlayerPreferences?.({ muted: nextMuted }, true);
    revealControls();
  };

  const handleSaveOffline = async () => {
    setOfflineDownloading(0);
    setOfflineMessage('');
    revealControls();
    try {
      await downloadMediaToVault(media, (pct) => setOfflineDownloading(pct), {
        authToken,
        streamTicket,
      });
      await onVaultChanged();
      setOfflineMessage('Chiffré dans le coffre PlayOn (lisible uniquement dans cette application).');
    } catch (err) {
      setOfflineMessage(
        err instanceof Error ? err.message : 'Erreur lors du chiffrement hors-ligne.'
      );
    } finally {
      setOfflineDownloading(null);
    }
  };

  const submitCastPairing = async () => {
    const cleaned = pairCodeInput.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setCastFeedback('Entrez un code TV à 6 chiffres valide.');
      return;
    }
    setCastBusy(true);
    setCastFeedback('');
    try {
      await onCastToCode(cleaned, media);
      userPausedRef.current = true;
      mediaElRef.current?.pause();
      setCastFeedback(`Flux envoyé vers l'écran TV (${cleaned}).`);
    } catch {
      setCastFeedback('Impossible de joindre la session TV. Vérifiez le code.');
    } finally {
      setCastBusy(false);
    }
  };

  const openAirPlayPicker = () => {
    const video = mediaElRef.current as AirPlayVideoElement | null;
    if (typeof video?.webkitShowPlaybackTargetPicker !== 'function') {
      setAirPlayFeedback('AirPlay est disponible dans Safari sur iPhone/iPad avec un média vidéo ouvert.');
      return;
    }
    try {
      video.webkitShowPlaybackTargetPicker();
      setAirPlayFeedback('Choisissez votre téléviseur Samsung dans le menu AirPlay.');
    } catch {
      setAirPlayFeedback('Impossible d’ouvrir AirPlay. Vérifiez que le téléviseur est allumé et sur le même Wi-Fi.');
    }
  };

  const searchDlnaTvs = async () => {
    setDlnaSearching(true);
    setDlnaFeedback('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const response = await fetch('/api/cast/dlna/devices', {
        headers,
        cache: 'no-store',
      });
      const data = (await response.json().catch(() => ({}))) as {
        devices?: DlnaDevice[];
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || 'La recherche du téléviseur a échoué.');
      const devices = Array.isArray(data.devices) ? data.devices : [];
      setDlnaDevices(devices);
      setSelectedDlnaId((current) =>
        devices.some((device) => device.id === current) ? current : devices[0]?.id || ''
      );
      setDlnaFeedback(
        devices.length
          ? `${devices.length} téléviseur(s) compatible(s) détecté(s).`
          : 'Aucun téléviseur DLNA trouvé. Vérifiez que le téléviseur et le serveur PlayOn sont sur le même Wi-Fi.'
      );
    } catch (error) {
      setDlnaFeedback(
        error instanceof Error ? error.message : 'Impossible de rechercher le téléviseur.'
      );
    } finally {
      setDlnaSearching(false);
    }
  };

  const castCurrentMediaToDlna = async () => {
    if (!media || !selectedDlnaId || !selectedDlnaServerUrl) {
      setDlnaFeedback('Choisissez un téléviseur et une adresse LAN du serveur PlayOn.');
      return;
    }
    setDlnaBusy(true);
    setDlnaFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const party = watchParty?.mediaId === media.id ? watchParty : null;
      const response = await fetch('/api/cast/dlna/play', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          deviceId: selectedDlnaId,
          mediaId: media.id,
          serverUrl: selectedDlnaServerUrl,
          positionSec: party?.positionSec ?? getActualCurrentTime(),
          status: party?.status || 'playing',
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || 'Le téléviseur n’a pas lancé la lecture.');

      setDlnaPlaybackActive(true);
      setIsBuffering(false);
      if (party) {
        setDlnaPartyTarget({
          deviceId: selectedDlnaId,
          roomCode: party.roomCode,
          serverUrl: selectedDlnaServerUrl,
        });
        lastDlnaPartyStateRef.current = {
          mediaId: party.mediaId,
          status: party.status,
          positionSec: party.positionSec,
          playbackRate: party.playbackRate,
          updatedAt: party.updatedAt,
          receivedAt: Date.now(),
        };
      } else {
        setDlnaPartyTarget(null);
        lastDlnaPartyStateRef.current = null;
      }
      setDlnaFeedback(
        `Lecture envoyée à ${dlnaDevices.find((device) => device.id === selectedDlnaId)?.name || 'votre Samsung TV'} depuis le serveur PlayOn.`
      );
    } catch (error) {
      setDlnaFeedback(
        error instanceof Error ? error.message : 'Impossible de lancer la lecture sur le téléviseur.'
      );
    } finally {
      setDlnaBusy(false);
    }
  };

  useEffect(() => {
    const target = dlnaPartyTarget;
    if (!target || !watchParty || target.roomCode !== watchParty.roomCode) return;
    const previous = lastDlnaPartyStateRef.current;
    if (!previous || previous.updatedAt === watchParty.updatedAt) return;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    const sendCommand = (action: 'play' | 'pause' | 'seek', positionSec?: number) =>
      fetch('/api/cast/dlna/command', {
        method: 'POST',
        headers,
        body: JSON.stringify({ deviceId: target.deviceId, action, positionSec }),
      }).then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) throw new Error(data.error || 'La synchronisation du téléviseur a échoué.');
      });

    let task: Promise<void>;
    if (watchParty.mediaId && watchParty.mediaId !== previous.mediaId) {
      const nextMedia = catalog.find((item) => item.id === watchParty.mediaId);
      if (!nextMedia) return;
      task = fetch('/api/cast/dlna/play', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          deviceId: target.deviceId,
          mediaId: nextMedia.id,
          serverUrl: target.serverUrl,
          positionSec: watchParty.positionSec,
          status: watchParty.status,
        }),
      }).then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) throw new Error(data.error || 'Le changement de média sur le téléviseur a échoué.');
      });
    } else if (watchParty.status !== previous.status) {
      task = sendCommand(watchParty.status === 'playing' ? 'play' : 'pause');
    } else {
      const expectedPositionSec = getWatchPartyPositionAt(
        previous,
        previous.receivedAt
      );
      task =
        Math.abs(watchParty.positionSec - expectedPositionSec) > 3
          ? sendCommand('seek', watchParty.positionSec)
          : Promise.resolve();
    }

    lastDlnaPartyStateRef.current = {
      mediaId: watchParty.mediaId,
      status: watchParty.status,
      positionSec: watchParty.positionSec,
      playbackRate: watchParty.playbackRate,
      updatedAt: watchParty.updatedAt,
      receivedAt: Date.now(),
    };
    task.catch((error: unknown) => {
      setDlnaFeedback(
        error instanceof Error ? error.message : 'La synchronisation du téléviseur a échoué.'
      );
    });
  }, [authToken, catalog, dlnaPartyTarget, watchParty]);

  const handleCreateParty = async () => {
    if (!media) return;
    setPartyError('');
    const cleanPin = partyCustomPinInput.replace(/\D/g, '');
    if (partyCustomPinInput.trim() && cleanPin.length !== 4) {
      setPartyError('Le code personnalisé doit contenir exactement 4 chiffres.');
      return;
    }
    try {
      const cleanUser = partyNameInput.trim() || 'Hôte';
      await onCreateWatchParty({
        userName: cleanUser,
        roomName: partyRoomNameInput.trim() || `Salon de ${cleanUser}`,
        mediaId: media.id,
        customCode: cleanPin.length === 4 ? cleanPin : undefined,
        autoPlayNextEpisode: partyAutoNextInput,
      });
    } catch (err) {
      setPartyError(
        err instanceof Error ? err.message : 'Impossible de créer le salon simultané.'
      );
    }
  };

  const handleJoinParty = async (e: FormEvent) => {
    e.preventDefault();
    setPartyError('');
    try {
      await onJoinWatchParty(partyCodeInput.trim().toUpperCase(), partyNameInput.trim() || 'Invité');
    } catch (err) {
      setPartyError(err instanceof Error ? err.message : 'Salon introuvable. Vérifiez le code à 4 chiffres.');
    }
  };

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    await onSendPartyChat(chatText.trim());
    setChatText('');
  };

  const copyPartyLink = () => {
    if (!watchParty) return;
    const url = `${getPlayOnServerOrigin()}/?party=${watchParty.roomCode}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setPartyCopied(true);
    setTimeout(() => setPartyCopied(false), 1800);
  };

  const handleSurfaceClick = () => {
    if (controlsWereHiddenOnTouchRef.current) {
      controlsWereHiddenOnTouchRef.current = false;
      revealControls();
      return;
    }
    if (!controlsVisible) {
      revealControls();
      return;
    }
    togglePlay();
  };

  const overlayVisibilityClass = controlsVisible
    ? 'opacity-100 pointer-events-auto'
    : 'opacity-0 pointer-events-none';

  const allowedVideoQualities = getAllowedVideoQualities(transcodeSettings);
  const qualityOptions: Array<{ id: TranscodeQuality; label: string }> =
    media.mediaKind === 'audio'
      ? [
          { id: 'original', label: 'Original' },
          { id: 'audio-lossless', label: 'Lossless (FLAC)' },
          { id: 'audio-aac', label: 'AAC 320 kbps' },
          { id: 'audio-ac3', label: 'AC3 448 kbps' },
        ]
      : allowedVideoQualities.map((id) => {
          const preset = getVideoQualityPreset(id);
          return {
            id,
            label:
              id === 'original'
                ? 'Lire en Qualité Originale'
                : `${preset.title} · ${preset.bitrateLabel}`,
          };
        });

  const activeQualityBadge =
    quality === 'original'
      ? 'Qualité'
      : isVideoTranscodeQuality(quality)
        ? getVideoQualityPreset(quality).shortLabel
        : quality.replace('audio-', '').toUpperCase();

  const displayedTime = scrubTime !== null ? scrubTime : currentTime;
  const knownDurationSafe = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const effectiveSliderMax = knownDurationSafe > 0 ? knownDurationSafe : 0;
  const progressFraction =
    effectiveSliderMax > 0
      ? Math.max(0, Math.min(1, displayedTime / effectiveSliderMax))
      : 0;
  const bufferedFraction =
    effectiveSliderMax > 0 && bufferedEnd > 0
      ? Math.max(progressFraction, Math.min(1, bufferedEnd / effectiveSliderMax))
      : 0;

  const computeScrubTimeFromClientX = (clientX: number): number => {
    const bar = scrubBarRef.current;
    if (!bar || effectiveSliderMax <= 0) return 0;
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * effectiveSliderMax;
  };

  const handleScrubPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (effectiveSliderMax <= 0) return;
    e.stopPropagation();
    pointerScrubbingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    const val = computeScrubTimeFromClientX(e.clientX);
    setScrubTime(val);
    revealControls();
  };

  const handleScrubPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointerScrubbingRef.current) return;
    e.stopPropagation();
    const val = computeScrubTimeFromClientX(e.clientX);
    setScrubTime(val);
  };

  const handleScrubPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointerScrubbingRef.current) return;
    e.stopPropagation();
    pointerScrubbingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    const finalVal = computeScrubTimeFromClientX(e.clientX);
    seekLockUntilRef.current = Date.now() + (isLiveTranscodeRef.current ? 1500 : 850);
    setScrubTime(null);
    handleSeek(finalVal);
  };

  // Floating Mini-Player Drag (center) & 4-Corner Resize handlers
  const handleMiniCenterPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    miniInteractionRef.current = {
      mode: 'move',
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...latestMiniRectRef.current },
      moved: false,
    };
  };

  const handleMiniCornerPointerDown = (
    corner: MiniCorner,
    e: ReactPointerEvent<HTMLDivElement>
  ) => {
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    setMiniControlsVisible(true);
    miniInteractionRef.current = {
      mode: 'resize',
      corner,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...latestMiniRectRef.current },
      aspectRatio: getMiniAspectRatio(),
    };
  };

  const mediaTitle = trailerMode ? `Bande-annonce · ${media.title}` : media.title;
  const isInAppFloating = isMiniMode && !isOsPipActive;
  const canUseSystemPip =
    media.mediaKind !== 'audio' &&
    typeof window !== 'undefined' &&
    (Boolean(
      (
        window as Window & {
          PlayOnNative?: { enterPictureInPicture?: (aspectRatio: number) => boolean };
        }
      ).PlayOnNative?.enterPictureInPicture
    ) ||
      Boolean(typeof document !== 'undefined' && document.pictureInPictureEnabled) ||
      Boolean(
        mediaElRef.current instanceof HTMLVideoElement &&
          typeof (
            mediaElRef.current as HTMLVideoElement & {
              webkitSetPresentationMode?: unknown;
            }
          ).webkitSetPresentationMode === 'function'
      ));

  return (
    <div
      ref={containerRef}
      data-playon-pip-root="true"
      onMouseMove={!isInAppFloating && !isOsPipActive ? revealControls : undefined}
      onTouchStart={
        !isInAppFloating && !isOsPipActive
          ? () => {
              controlsWereHiddenOnTouchRef.current = !controlsVisible;
              revealControls();
            }
          : undefined
      }
      className={
        isOsPipActive
          ? 'fixed inset-0 z-[99999] w-screen h-[100dvh] bg-black overflow-hidden select-none'
          : isInAppFloating
            ? 'fixed inset-0 z-50 pointer-events-none select-none'
            : `fixed inset-0 z-50 w-full h-[100dvh] bg-black overflow-hidden select-none ${
                controlsVisible ? 'cursor-default' : 'cursor-none'
              }`
      }
      role={isInAppFloating || isOsPipActive ? undefined : 'dialog'}
      aria-modal={isInAppFloating || isOsPipActive ? undefined : true}
      aria-label={isInAppFloating ? `Mini-lecteur : ${media.title}` : `Lecteur plein écran : ${media.title}`}
    >
      {/* Unified Video / Audio Stage (never remounted when toggling mini-window or OS PiP mode) */}
      <div
        ref={miniStageRef}
        data-playon-pip-stage="true"
        style={
          isInAppFloating
            ? {
                left: '0px',
                top: '0px',
                width: `${miniRect.w}px`,
                height: `${miniRect.h}px`,
                transform: `translate3d(${miniRect.x}px, ${miniRect.y}px, 0)`,
                willChange: 'transform',
                ...(isExternalPipActive
                  ? { opacity: 0, pointerEvents: 'none' as const }
                  : {}),
              }
            : undefined
        }
        className={
          isInAppFloating
            ? 'fixed pointer-events-auto rounded-2xl overflow-hidden bg-[#090B10] border border-white/25 shadow-[0_20px_56px_rgba(0,0,0,0.88)] flex items-center justify-center'
            : 'relative w-full h-full flex items-center justify-center bg-black'
        }
      >
        {media.mediaKind === 'audio' && !trailerMode ? (
          <div
            onClick={!isInAppFloating && !isOsPipActive ? handleSurfaceClick : undefined}
            className={`relative w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#171C28] via-[#090B10] to-black ${
              isInAppFloating ? 'gap-2 p-3' : 'gap-5 p-6'
            }`}
          >
            {media.posterUrl ? (
              <img
                src={getFastCoverUrl(media.posterUrl, isInAppFloating ? 'thumb' : 'hero')}
                alt={media.title}
                referrerPolicy="no-referrer"
                className={
                  isInAppFloating
                    ? 'w-14 h-14 rounded-lg object-cover border border-white/15 shadow-lg'
                    : 'w-48 h-48 sm:w-56 sm:h-56 rounded-xl object-cover border border-white/10 shadow-2xl'
                }
              />
            ) : (
              <div
                className={
                  isInAppFloating
                    ? 'w-12 h-12 rounded-xl bg-[#11151E] border border-white/10 flex items-center justify-center'
                    : 'w-40 h-40 rounded-2xl bg-[#11151E] border border-white/10 flex items-center justify-center shadow-2xl'
                }
              >
                <Music className={isInAppFloating ? 'w-6 h-6 text-[#FB923C]' : 'w-14 h-14 text-[#FB923C]'} />
              </div>
            )}
            {!isInAppFloating && !isOsPipActive && (
              <div className="text-center space-y-1 max-w-lg">
                <p className="text-xl font-semibold text-[#F4F5F7]">{media.title}</p>
                <p className="text-sm text-[#9AA3B2]">
                  {media.artistName || media.subtitle}
                </p>
              </div>
            )}
            <audio
              key={mediaElementKey}
              ref={(node) => {
                mediaElRef.current = node;
              }}
              src={streamUrl || undefined}
              data-transcode-start={activeStreamStartSec}
              autoPlay
              muted={muted}
              preload="auto"
              controlsList="nodownload noplaybackrate"
              onContextMenu={(e) => e.preventDefault()}
              className="sr-only"
              onLoadStart={() => {
                lastAdvancingTimeRef.current = 0;
                if (!hasMediaStartedRef.current) setIsBuffering(true);
              }}
              onLoadedData={() => {
                internalReloadingRef.current = false;
                seekLockUntilRef.current = 0;
                hasMediaStartedRef.current = true;
                setIsBuffering(false);
              }}
              onCanPlay={() => {
                internalReloadingRef.current = false;
                seekLockUntilRef.current = 0;
                hasMediaStartedRef.current = true;
                setIsBuffering(false);
                const el = mediaElRef.current;
                if (
                  el &&
                  el.paused &&
                  !userPausedRef.current &&
                  !isClosedOrUnmountedRef.current &&
                  (!watchParty || watchParty.status === 'playing')
                ) {
                  attemptPlay(el);
                }
              }}
              onProgress={() => {
                const el = mediaElRef.current;
                if (!el) return;
                try {
                  if (el.buffered.length > 0) {
                    const offset = getElementTranscodeOffset(el);
                    const bEnd = offset + el.buffered.end(el.buffered.length - 1);
                    const dur = getEffectiveDuration();
                    if (dur > 0) {
                      const pct = `${Math.max(0, Math.min(1, bEnd / dur)) * 100}%`;
                      if (mainBufferedFillRef.current) mainBufferedFillRef.current.style.width = pct;
                      if (miniBufferedFillRef.current) miniBufferedFillRef.current.style.width = pct;
                    }
                    if (!isPlaying) setBufferedEnd(bEnd);
                  }
                } catch {
                  // Ignore
                }
              }}
              onSeeking={() => {
                lastAdvancingTimeRef.current = mediaElRef.current?.currentTime || 0;
                setIsBuffering(true);
              }}
              onSeeked={() => {
                seekLockUntilRef.current = 0;
                targetSeekTimeRef.current = null;
                lastAdvancingTimeRef.current = mediaElRef.current?.currentTime || 0;
                setIsBuffering(false);
                setCurrentTime(getActualCurrentTime());
              }}
              onStalled={(e) => {
                if (!userPausedRef.current && !internalReloadingRef.current && e.currentTarget.readyState < 2) {
                  setIsBuffering(true);
                }
              }}
              onWaiting={(e) => {
                const el = e.currentTarget;
                if (
                  !userPausedRef.current &&
                  !el.paused &&
                  el.readyState < 3 &&
                  (el.readyState < 2 || Math.abs((el.currentTime || 0) - lastAdvancingTimeRef.current) < 0.08)
                ) {
                  setIsBuffering(true);
                }
              }}
              onPlaying={() => {
                internalReloadingRef.current = false;
                hasMediaStartedRef.current = true;
                const el = mediaElRef.current;
                if (el) {
                  if (userPausedRef.current || isClosedOrUnmountedRef.current) {
                    try {
                      el.pause();
                    } catch {
                      // Ignore
                    }
                    setIsPlaying(false);
                    setIsBuffering(false);
                    return;
                  }
                  el.muted = mutedRef.current;
                  el.volume = mutedRef.current ? 0 : (volumeRef.current > 0 ? volumeRef.current : 1);
                }
                if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
                  try {
                    navigator.mediaSession.playbackState = 'playing';
                  } catch {
                    // Ignore
                  }
                }
                setPlaybackError('');
                setIsBuffering(false);
                setIsPlaying(true);
              }}
              onPlay={() => {
                const el = mediaElRef.current;
                if (userPausedRef.current || isClosedOrUnmountedRef.current) {
                  try {
                    el?.pause();
                  } catch {
                    // Ignore
                  }
                  setIsPlaying(false);
                  return;
                }
                setIsPlaying(true);
              }}
              onPause={() => {
                const el = mediaElRef.current;
                if (
                  isClosedOrUnmountedRef.current ||
                  hasExitedAndFlushedRef.current ||
                  internalReloadingRef.current
                ) {
                  setIsPlaying(false);
                  setIsBuffering(false);
                  return;
                }
                if (el && !el.ended) {
                  clearHideTimer();
                }
                if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
                  try {
                    navigator.mediaSession.playbackState = 'paused';
                  } catch {
                    // Ignore
                  }
                }
                setIsPlaying(false);
                setIsBuffering(false);
                if (el && el.getAttribute('src') && (hasMediaStartedRef.current || el.currentTime > 0 || el.ended)) {
                  const actualPos = getActualCurrentTime();
                  const effectiveDur = getEffectiveDuration();
                  setCurrentTime(actualPos);
                  recordLastKnownPlayback(media, actualPos, effectiveDur, Boolean(el.ended));
                  persistPausedProgress(actualPos, effectiveDur, Boolean(el.ended));
                }
              }}
              onError={() => {
                if (streamUrl && !isClosedOrUnmountedRef.current) triggerQualityFallback('audio');
              }}
              onLoadedMetadata={handleLoadedMetadata}
              onDurationChange={handleDurationChange}
              onTimeUpdate={handleTimeUpdate}
              onEnded={handlePlaybackEnded}
            />
          </div>
        ) : (
          <video
            key={mediaElementKey}
            ref={(node) => {
              mediaElRef.current = node;
            }}
            src={streamUrl || undefined}
            data-transcode-start={activeStreamStartSec}
            poster={!isPlaying && !hasMediaStartedRef.current ? getFastCoverUrl(media.backdropUrl || media.posterUrl, 'hero') || undefined : undefined}
            className="w-full h-full object-contain bg-black"
            autoPlay
            muted={muted}
            preload="auto"
            playsInline
            x-webkit-airplay={clientCaps.isAppleWebKit ? 'allow' : undefined}
            disableRemotePlayback={!clientCaps.isAppleWebKit}
            disablePictureInPicture={isNativeWebView && !clientCaps.isAppleWebKit}
            controlsList="nodownload noplaybackrate"
            onContextMenu={(e) => e.preventDefault()}
            onClick={!isInAppFloating && !isOsPipActive ? handleSurfaceClick : undefined}
            onLoadStart={() => {
              lastAdvancingTimeRef.current = 0;
              if (!hasMediaStartedRef.current) setIsBuffering(true);
            }}
            onLoadedData={() => {
              internalReloadingRef.current = false;
              seekLockUntilRef.current = 0;
              hasMediaStartedRef.current = true;
              setIsBuffering(false);
            }}
            onCanPlay={() => {
              internalReloadingRef.current = false;
              seekLockUntilRef.current = 0;
              hasMediaStartedRef.current = true;
              setIsBuffering(false);
              const el = mediaElRef.current;
              if (
                el &&
                el.paused &&
                !userPausedRef.current &&
                !isClosedOrUnmountedRef.current &&
                (!watchParty || watchParty.status === 'playing')
              ) {
                attemptPlay(el);
              }
            }}
            onProgress={() => {
              const el = mediaElRef.current;
              if (!el) return;
              try {
                if (el.buffered.length > 0) {
                  const offset = getElementTranscodeOffset(el);
                  const bEnd = offset + el.buffered.end(el.buffered.length - 1);
                  const dur = getEffectiveDuration();
                  if (dur > 0) {
                    const pct = `${Math.max(0, Math.min(1, bEnd / dur)) * 100}%`;
                    if (mainBufferedFillRef.current) mainBufferedFillRef.current.style.width = pct;
                    if (miniBufferedFillRef.current) miniBufferedFillRef.current.style.width = pct;
                  }
                  if (!isPlaying) setBufferedEnd(bEnd);
                }
              } catch {
                // Ignore
              }
            }}
            onSeeking={() => {
              lastAdvancingTimeRef.current = mediaElRef.current?.currentTime || 0;
              setIsBuffering(true);
            }}
            onSeeked={() => {
              seekLockUntilRef.current = 0;
              targetSeekTimeRef.current = null;
              lastAdvancingTimeRef.current = mediaElRef.current?.currentTime || 0;
              setIsBuffering(false);
              const actualPos = getActualCurrentTime();
              setCurrentTime(actualPos);
              if (!internalReloadingRef.current && !isClosedOrUnmountedRef.current) {
                recordLastKnownPlayback(media, actualPos, getEffectiveDuration(), Boolean(mediaElRef.current?.ended));
              }
            }}
            onStalled={(e) => {
              if (!userPausedRef.current && !internalReloadingRef.current && e.currentTarget.readyState < 2) {
                setIsBuffering(true);
              }
            }}
            onWaiting={(e) => {
              const el = e.currentTarget;
              if (
                !userPausedRef.current &&
                !el.paused &&
                el.readyState < 3 &&
                (el.readyState < 2 || Math.abs((el.currentTime || 0) - lastAdvancingTimeRef.current) < 0.08)
              ) {
                setIsBuffering(true);
              }
            }}
            onPlaying={() => {
              internalReloadingRef.current = false;
              hasMediaStartedRef.current = true;
              const el = mediaElRef.current;
              if (el) {
                if (userPausedRef.current || isClosedOrUnmountedRef.current) {
                  try {
                    el.pause();
                  } catch {
                    // Ignore
                  }
                  setIsPlaying(false);
                  setIsBuffering(false);
                  return;
                }
                el.muted = mutedRef.current;
                el.volume = mutedRef.current ? 0 : (volumeRef.current > 0 ? volumeRef.current : 1);
              }
              if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
                try {
                  navigator.mediaSession.playbackState = 'playing';
                } catch {
                  // Ignore
                }
              }
              setPlaybackError('');
              setIsBuffering(false);
              setIsPlaying(true);
            }}
            onPlay={() => {
              const el = mediaElRef.current;
              if (userPausedRef.current || isClosedOrUnmountedRef.current) {
                try {
                  el?.pause();
                } catch {
                  // Ignore
                }
                setIsPlaying(false);
                return;
              }
              setIsPlaying(true);
            }}
            onPause={() => {
              const el = mediaElRef.current;
              if (
                isClosedOrUnmountedRef.current ||
                hasExitedAndFlushedRef.current ||
                internalReloadingRef.current
              ) {
                setIsPlaying(false);
                setIsBuffering(false);
                return;
              }
              if (el && !el.ended) {
                clearHideTimer();
              }
              if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
                try {
                  navigator.mediaSession.playbackState = 'paused';
                } catch {
                  // Ignore
                }
              }
              setIsPlaying(false);
              setIsBuffering(false);
              if (el && el.getAttribute('src') && (hasMediaStartedRef.current || el.currentTime > 0 || el.ended)) {
                const actualPos = getActualCurrentTime();
                const effectiveDur = getEffectiveDuration();
                setCurrentTime(actualPos);
                recordLastKnownPlayback(media, actualPos, effectiveDur, Boolean(el.ended));
                persistPausedProgress(actualPos, effectiveDur, Boolean(el.ended));
              }
            }}
            onError={(e) => {
              const err = e.currentTarget.error;
              if (err && err.code === MediaError.MEDIA_ERR_ABORTED) return;
              if (internalReloadingRef.current) return;
              if (streamUrl && !isClosedOrUnmountedRef.current) triggerQualityFallback('video');
            }}
            onLoadedMetadata={handleLoadedMetadata}
            onDurationChange={handleDurationChange}
            onTimeUpdate={handleTimeUpdate}
            onEnded={handlePlaybackEnded}
          />
        )}

        {!isOsPipActive && (
          <div data-playon-pip-hide="true" className="contents">
        {isMiniMode ? (
          <>
            {/* Full Center Move / Tap Gesture Surface (finger on mobile/tablet OR mouse on Windows) */}
            <div
              onPointerDown={handleMiniCenterPointerDown}
              style={{ touchAction: 'none' }}
              className="absolute inset-0 z-10 cursor-grab active:cursor-grabbing"
              aria-label="Maintenir au milieu pour déplacer, appuyer pour afficher les contrôles"
            />

            {/* Mini HUD: Top bar inset clear of corners + bottom progress & play/pause clear of bottom corners */}
            <div
              className={`pointer-events-none absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-200 ${
                miniControlsVisible || !isPlaying || Boolean(playbackError)
                  ? 'opacity-100'
                  : 'opacity-0'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 pl-6 pr-9 pt-2 pb-4 bg-gradient-to-b from-black/85 via-black/45 to-transparent">
                <p className="text-[11px] font-medium text-[#F4F5F7] truncate drop-shadow">
                  {mediaTitle}
                </p>
                <div className="pointer-events-auto flex items-center gap-1 shrink-0 relative z-30">
                  {canUseSystemPip && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void enterSystemPip();
                      }}
                      title="Garder la vidéo dans une fenêtre flottante hors de PlayOn"
                      aria-label="Continuer la vidéo dans une fenêtre flottante hors de PlayOn"
                      className="w-7 h-7 rounded-full bg-black/75 border border-white/20 text-[#F4F5F7] hover:bg-[#FB923C] hover:text-[#090B10] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <PictureInPicture2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      exitMiniMode();
                    }}
                    title="Agrandir le lecteur"
                    aria-label="Agrandir le lecteur"
                    className="w-7 h-7 rounded-full bg-black/75 border border-white/20 text-[#F4F5F7] hover:bg-[#FB923C] hover:text-[#090B10] flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="pl-7 pr-7 pb-2 pt-4 bg-gradient-to-t from-black/90 via-black/50 to-transparent space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePlay();
                    }}
                    aria-label={isPlaying ? 'Pause' : 'Lecture'}
                    className="pointer-events-auto relative z-30 w-8 h-8 rounded-full playon-btn-primary flex items-center justify-center shadow-lg hover:scale-105 transition-transform cursor-pointer shrink-0"
                  >
                    {isPlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>
                  {effectiveSliderMax > 0 && (
                    <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums text-[#D1D5DB]">
                      <span ref={miniCurrentTimeTextRef}>{formatPlayerTime(displayedTime)}</span>
                      <span>/</span>
                      <span>{formatPlayerTime(effectiveSliderMax)}</span>
                    </div>
                  )}
                </div>
                <div className="relative h-1.5 rounded-full bg-white/25 overflow-hidden">
                  <div
                    ref={miniBufferedFillRef}
                    className="absolute inset-y-0 left-0 bg-white/35 rounded-full"
                    style={{ width: `${bufferedFraction * 100}%` }}
                  />
                  <div
                    ref={miniProgressFillRef}
                    className="absolute inset-y-0 left-0 playon-gradient-bar rounded-full"
                    style={{ width: `${progressFraction * 100}%` }}
                  />
                </div>
              </div>
            </div>

            {showBufferingIndicator && !playbackError && (
              <div className="pointer-events-none absolute top-10 left-1/2 -translate-x-1/2 z-30 px-2.5 py-1 rounded-md bg-black/80 border border-white/15 text-[10px] text-[#F4F5F7] whitespace-nowrap">
                Chargement...
              </div>
            )}

            {/* 4 Corner Resize Handles (z-40 & completely unobstructed from buttons) */}
            <div
              onPointerDown={(e) => handleMiniCornerPointerDown('nw', e)}
              style={{ touchAction: 'none' }}
              title="Maintenir pour redimensionner"
              aria-label="Redimensionner depuis le coin haut gauche"
              className="absolute top-0 left-0 z-40 w-8 h-8 cursor-nwse-resize flex items-start justify-start p-1.5"
            >
              <span className="w-3 h-3 border-t-2 border-l-2 border-[#FB923C]/90 rounded-tl-sm" />
            </div>
            <div
              onPointerDown={(e) => handleMiniCornerPointerDown('ne', e)}
              style={{ touchAction: 'none' }}
              title="Maintenir pour redimensionner"
              aria-label="Redimensionner depuis le coin haut droit"
              className="absolute top-0 right-0 z-40 w-8 h-8 cursor-nesw-resize flex items-start justify-end p-1.5"
            >
              <span className="w-3 h-3 border-t-2 border-r-2 border-[#FB923C]/90 rounded-tr-sm" />
            </div>
            <div
              onPointerDown={(e) => handleMiniCornerPointerDown('sw', e)}
              style={{ touchAction: 'none' }}
              title="Maintenir pour redimensionner"
              aria-label="Redimensionner depuis le coin bas gauche"
              className="absolute bottom-0 left-0 z-40 w-8 h-8 cursor-nesw-resize flex items-end justify-start p-1.5"
            >
              <span className="w-3 h-3 border-b-2 border-l-2 border-[#FB923C]/90 rounded-bl-sm" />
            </div>
            <div
              onPointerDown={(e) => handleMiniCornerPointerDown('se', e)}
              style={{ touchAction: 'none' }}
              title="Maintenir pour redimensionner"
              aria-label="Redimensionner depuis le coin bas droit"
              className="absolute bottom-0 right-0 z-40 w-8 h-8 cursor-nwse-resize flex items-end justify-end p-1.5"
            >
              <span className="w-3 h-3 border-b-2 border-r-2 border-[#FB923C]/90 rounded-br-sm" />
            </div>
          </>
        ) : (
          <>
            {(ticketLoading || showBufferingIndicator) && !playbackError && (
              <div className="pointer-events-none absolute top-24 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-lg bg-black/80 border border-white/15 text-xs text-[#F4F5F7] whitespace-nowrap shadow-lg">
                {ticketLoading ? 'Ouverture du flux...' : 'Chargement du flux progressif...'}
              </div>
            )}

            {streamNotice && !playbackError && (
              <div className="pointer-events-none absolute top-36 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-lg bg-[#11151E]/95 border border-[#FB923C]/45 text-xs text-[#FDBA74] whitespace-nowrap shadow-lg">
                {streamNotice}
              </div>
            )}

            {autoplayMutedNotice && !playbackError && (
              <button
                type="button"
                onClick={toggleMute}
                className="absolute top-48 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 px-4 py-2 rounded-xl playon-btn-primary text-xs font-semibold shadow-2xl cursor-pointer"
              >
                <VolumeX className="w-4 h-4" />
                <span>Lecture démarrée sans son — activer l’audio</span>
              </button>
            )}

            {needsPlaybackGesture && !playbackError && (
              <div className="pointer-events-none absolute top-56 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-lg bg-black/85 border border-white/20 text-xs text-[#F4F5F7] shadow-lg">
                Appuyez sur Lecture pour autoriser le démarrage du média.
              </div>
            )}

        {playbackError && !dlnaPlaybackActive && (
          <div className="absolute inset-0 m-auto max-w-md h-fit p-6 mx-4 sm:mx-auto rounded-2xl bg-[#11151E]/95 border border-[#EF4444]/40 text-center space-y-3 z-[60] shadow-2xl">
            <AlertTriangle className="w-8 h-8 text-[#EF4444] mx-auto" />
            <p className="text-sm font-semibold text-[#F4F5F7]">Lecture impossible</p>
            <p className="text-xs text-[#9AA3B2] leading-relaxed">{playbackError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  userPausedRef.current = false;
                  setFallbackStep(1);
                  setSafeMode(true);
                  setAudioLayout('stereo');
                  setBitDepthMode('8bit');
                  setTranscodeStartSec(Math.floor(getActualCurrentTime()));
                  setQuality(media.mediaKind === 'audio' ? 'audio-aac' : quality);
                  setRetryNonce((n) => n + 1);
                  setPlaybackError('');
                }}
                className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
              >
                {media.mediaKind === 'audio'
                  ? 'Passer en AAC compatible'
                  : 'Mode compatible H.264/AAC (Original)'}
              </button>
              <button
                type="button"
                onClick={() => {
                  userPausedRef.current = false;
                  setRetryNonce((n) => n + 1);
                  setPlaybackError('');
                }}
                className="px-4 py-2 rounded-xl bg-[#171C28] border border-white/15 text-xs text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
              >
                Réessayer
              </button>
              <button
                type="button"
                onClick={() => handleClosePlayer(false)}
                className="px-4 py-2 rounded-xl bg-[#EF4444]/20 border border-[#EF4444]/50 text-xs text-[#F4F5F7] cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        )}
        {dlnaPlaybackActive && (
          <div className="absolute top-24 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-xl bg-[#11151E]/95 border border-[#22C55E]/40 text-xs text-[#F4F5F7] shadow-xl">
            Le serveur PlayOn envoie le film directement au téléviseur. L’iPhone/iPad n’a pas besoin de décoder la vidéo.
          </div>
        )}

        {/* Center Play indicator when paused */}
        {!isFireTvApp && !isPlaying && !playbackError && !ticketLoading && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label="Lire le média"
            className="absolute inset-0 m-auto w-20 h-20 rounded-full playon-btn-primary flex items-center justify-center shadow-2xl hover:scale-105 transition-transform duration-150 cursor-pointer z-10"
          >
            <Play className="w-9 h-9 fill-current ml-1" />
          </button>
        )}

        {/* Top Floating Overlay */}
        <div
          className={`absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/90 via-black/55 to-transparent pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-10 transition-opacity duration-500 ${overlayVisibilityClass}`}
        >
          <div className="w-full max-w-none flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <div className="flex-1 min-w-[120px]">
              <h2 className="text-sm sm:text-lg font-semibold text-[#F4F5F7] truncate">
                {trailerMode ? `Bande-annonce · ${media.title}` : media.title}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
              {media.trailerUrl && (
                <button
                  type="button"
                  onClick={() => {
                    revealControls();
                    setTrailerMode((v) => !v);
                  }}
                  className={`px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    trailerMode
                      ? 'playon-btn-primary'
                      : 'bg-black/60 text-[#F4F5F7] border border-white/15 hover:bg-white/15'
                  }`}
                >
                  {trailerMode ? 'Voir le média complet' : 'Bande-annonce'}
                </button>
              )}

              {allowOfflineDownloads && (
                <button
                  type="button"
                  disabled={offlineDownloading !== null}
                  onClick={handleSaveOffline}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-black/60 border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isDownloadedOffline ? (
                    <Lock className="w-3.5 h-3.5 text-[#22C55E]" />
                  ) : (
                    <Download className="w-3.5 h-3.5 text-[#FB923C]" />
                  )}
                  <span>
                    {offlineDownloading !== null
                      ? `Chiffrement ${offlineDownloading}%`
                      : isDownloadedOffline
                        ? 'Dans le coffre App'
                        : 'Télécharger (App)'}
                  </span>
                </button>
              )}

              {canUseWatchParty && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab((t) => (t === 'party' ? 'none' : 'party'));
                    setControlsVisible(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'party' || watchParty
                      ? 'playon-btn-primary'
                      : 'bg-black/60 text-[#F4F5F7] border border-white/15 hover:bg-white/15'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {watchParty
                      ? `Simultané (${watchParty.participants.length})`
                      : 'Lecture simultanée'}
                  </span>
                </button>
              )}

              {!offlineBlobUrl && !trailerMode && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab((t) => (t === 'quality' ? 'none' : 'quality'));
                    setControlsVisible(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'quality' || quality !== 'original'
                      ? 'playon-btn-primary'
                      : 'bg-black/60 text-[#F4F5F7] border border-white/15 hover:bg-white/15'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{activeQualityBadge}</span>
                </button>
              )}

              {canCastTv && !isFireTvApp && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab((t) => (t === 'cast' ? 'none' : 'cast'));
                    setControlsVisible(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'cast'
                      ? 'playon-btn-primary'
                      : 'bg-black/60 text-[#F4F5F7] border border-white/15 hover:bg-white/15'
                  }`}
                >
                  <Cast className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Cast / TV</span>
                </button>
              )}

            </div>
          </div>
        </div>

        {/* Bottom Floating Overlay: Drawers + Timeline + Transport Bar */}
        <div
          className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 pt-12 sm:pt-14 pb-[max(0.85rem,env(safe-area-inset-bottom))] transition-opacity duration-500 ${overlayVisibilityClass}`}
        >
          <div className="w-full max-w-none space-y-3">
            {/* Watch Party Drawer */}
            {canUseWatchParty && drawerTab === 'party' && (
              <div className="p-4 rounded-2xl bg-[#11151E]/95 backdrop-blur-xl border border-white/10 space-y-4">
                {!watchParty ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                    <div className="space-y-2.5">
                      <p className="text-sm font-semibold text-[#F4F5F7]">
                        Créer une session de lecture simultanée
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          name="player-party-room-name"
                          type="text"
                          maxLength={48}
                          value={partyRoomNameInput}
                          onChange={(e) => setPartyRoomNameInput(e.target.value)}
                          placeholder="Nom du salon"
                          className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs text-[#F4F5F7]"
                        />
                        <input
                          name="player-party-user-name"
                          type="text"
                          maxLength={32}
                          value={partyNameInput}
                          onChange={(e) => setPartyNameInput(e.target.value)}
                          placeholder="Votre pseudo"
                          className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs text-[#F4F5F7]"
                        />
                        <input
                          name="player-party-pin"
                          type="text"
                          inputMode="numeric"
                          maxLength={4}
                          value={partyCustomPinInput}
                          onChange={(e) =>
                            setPartyCustomPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))
                          }
                          placeholder="Code 4 chiffres"
                          className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 font-mono tabular-nums text-xs text-[#F4F5F7]"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-1.5 text-xs text-[#9AA3B2]">
                          <span>Enchaîner épisodes :</span>
                          <button
                            type="button"
                            onClick={() => setPartyAutoNextInput(true)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                              partyAutoNextInput
                                ? 'playon-btn-primary'
                                : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                            }`}
                          >
                            Oui
                          </button>
                          <button
                            type="button"
                            onClick={() => setPartyAutoNextInput(false)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                              !partyAutoNextInput
                                ? 'playon-btn-primary'
                                : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                            }`}
                          >
                            Non
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={handleCreateParty}
                          className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
                        >
                          Créer un salon
                        </button>
                      </div>
                    </div>

                    <form onSubmit={handleJoinParty} className="space-y-2">
                      <p className="text-sm font-semibold text-[#F4F5F7]">
                        Rejoindre un salon existant
                      </p>
                      <div className="flex items-center gap-2">
                        <input
                          name="player-party-join-code"
                          type="text"
                          maxLength={7}
                          value={partyCodeInput}
                          onChange={(e) => setPartyCodeInput(e.target.value.toUpperCase())}
                          placeholder="Code 4 chiffres (ex. 4821)"
                          className="flex-1 px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs font-mono tabular-nums text-[#F4F5F7]"
                        />
                        <button
                          type="submit"
                          className="px-4 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
                        >
                          Rejoindre
                        </button>
                      </div>
                      {partyError && <p className="text-xs text-[#EF4444]">{partyError}</p>}
                    </form>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <p className="text-sm font-semibold text-[#F4F5F7]">
                          {watchParty.roomName || 'Salon simultané'}{' '}
                          <span className="font-mono tabular-nums text-[#FB923C]">
                            (Code {watchParty.roomCode.replace(/^LS-/, '')})
                          </span>{' '}
                          · {watchParty.participants.map((p) => p.name).join(', ')}
                        </p>
                        <p className="text-xs text-[#9AA3B2]">
                          Dernière synchro par {watchParty.updatedBy} · Toute pause/avance s’applique à tous les participants.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#090B10] border border-white/10 text-[11px]">
                          <span className="text-[#9AA3B2] mr-1">Enchaîner :</span>
                          <button
                            type="button"
                            onClick={() =>
                              onSyncWatchParty({ autoPlayNextEpisode: true }).catch(() => {})
                            }
                            className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                              watchParty.autoPlayNextEpisode
                                ? 'playon-btn-primary'
                                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                            }`}
                          >
                            Oui
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onSyncWatchParty({ autoPlayNextEpisode: false }).catch(() => {})
                            }
                            className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                              !watchParty.autoPlayNextEpisode
                                ? 'playon-btn-primary'
                                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                            }`}
                          >
                            Non
                          </button>
                        </div>
                        {nextSeriesEpisode && (
                          <button
                            type="button"
                            onClick={() => {
                              onSyncWatchParty({
                                mediaId: nextSeriesEpisode.id,
                                status: 'playing',
                                positionSec: 0,
                              }).catch(() => {});
                              onSwitchMedia?.(nextSeriesEpisode);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-[#090B10] border border-[#FB923C]/40 text-xs text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
                          >
                            Épisode suivant
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={copyPartyLink}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] cursor-pointer"
                        >
                          {partyCopied ? (
                            <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{partyCopied ? 'Lien copié' : 'Copier lien d’invitation'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={onLeaveWatchParty}
                          className="px-3 py-1.5 rounded-xl bg-[#090B10] text-xs text-[#EF4444] cursor-pointer"
                        >
                          Quitter
                        </button>
                      </div>
                    </div>

                    <div className="bg-[#090B10] border border-white/[0.06] rounded-xl p-3 space-y-2">
                      <div className="max-h-24 overflow-y-auto space-y-1 text-xs playon-scroll">
                        {watchParty.messages.length === 0 ? (
                          <p className="text-[#6B7280]">
                            Discussion éphémère en mémoire uniquement (aucun message sauvegardé sur disque).
                          </p>
                        ) : (
                          watchParty.messages.map((m) => (
                            <p key={m.id} className="text-[#D1D5DB]">
                              <span className="font-semibold text-[#FB923C]">{m.author} :</span>{' '}
                              {m.text}
                            </p>
                          ))
                        )}
                      </div>
                      <form onSubmit={handleSendChat} className="flex items-center gap-2">
                        <input
                          name="player-party-chat-message"
                          type="text"
                          value={chatText}
                          onChange={(e) => setChatText(e.target.value)}
                          placeholder="Message aux spectateurs..."
                          className="flex-1 px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7]"
                        />
                        <button
                          type="submit"
                          aria-label="Envoyer"
                          className="p-2 rounded-lg playon-btn-primary cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Quality, Bit-Depth & Audio / Duo / 5.0 / Optic Selection Drawer */}
            {!offlineBlobUrl && !trailerMode && drawerTab === 'quality' && (
              <div className="p-3 sm:p-4 rounded-2xl bg-[#11151E]/95 backdrop-blur-xl border border-white/10 space-y-3 sm:space-y-3.5 max-h-[55dvh] overflow-y-auto playon-scroll">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#F4F5F7]">
                    Qualité, Son &amp; Pistes · Source : {media.resolution}
                    {(media.bitDepth || probedBitDepth) ? ` · ${media.bitDepth || probedBitDepth}-bit` : ''}
                  </p>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-[#FB923C]">
                      {qualityOptions.find((o) => o.id === quality)?.label || quality}
                    </span>
                    {onResetPlayerPreferences && (
                      <button
                        type="button"
                        onClick={() => {
                          userChangedQualityRef.current = false;
                          userChangedAudioRef.current = false;
                          onResetPlayerPreferences();
                          setStreamNotice('Préférences lecteur réinitialisées.');
                          window.setTimeout(() => setStreamNotice(''), 2500);
                        }}
                        className="px-2 py-1 rounded-lg bg-[#090B10] border border-white/10 text-[11px] text-[#9AA3B2] hover:text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer"
                      >
                        Réinitialiser
                      </button>
                    )}
                  </div>
                </div>

                {!canChangeTranscode && (
                  <p className="text-[11px] text-[#FDBA74]">
                    Changement de qualité et transcodage verrouillés par l’administrateur.
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  {qualityOptions.map((opt) => {
                    const active = quality === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!canChangeTranscode}
                        onClick={() => handleQualityChange(opt.id)}
                        className={`px-3 py-2 rounded-xl text-xs font-medium transition-colors min-h-[38px] ${
                          !canChangeTranscode ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                        } ${
                          active
                            ? 'playon-btn-primary'
                            : 'bg-[#090B10] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/50 hover:text-[#F4F5F7]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {(media.audioTracks?.length || probedAudioTracks.length) > 1 && (
                  <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                    <p className="text-[11px] font-medium text-[#9AA3B2]">
                      Piste audio / Duo (VF · VO · Multi-pistes)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(media.audioTracks?.length ? media.audioTracks : probedAudioTracks).map((track) => {
                        const active = audioTrackIndex === track.audioIndex;
                        return (
                          <button
                            key={track.audioIndex}
                            type="button"
                            onClick={() => handleAudioConfigChange({ trackIndex: track.audioIndex })}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              active
                                ? 'playon-btn-primary'
                                : 'bg-[#090B10] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/50'
                            }`}
                          >
                            {track.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/[0.06]">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-[#9AA3B2]">
                      Sortie Son (Duo · 5.0 · 5.1 · Optique)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: 'auto', label: 'Auto' },
                          { id: 'stereo', label: 'Duo 2.0' },
                          { id: '5.0', label: '5.0' },
                          { id: '5.1', label: '5.1' },
                          { id: 'optic', label: 'Optique AC3' },
                        ] as Array<{ id: TranscodeAudioLayout; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={!canChangeTranscode}
                          onClick={() => handleAudioConfigChange({ layout: opt.id })}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                            !canChangeTranscode ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                          } ${
                            audioLayout === opt.id
                              ? 'playon-btn-primary'
                              : 'bg-[#090B10] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {media.mediaKind !== 'audio' && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium text-[#9AA3B2]">
                        Profondeur vidéo (8-bit / 10-bit)
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            { id: 'auto', label: 'Auto' },
                            { id: '8bit', label: '8-bit (Compat. max)' },
                            { id: '10bit', label: '10-bit (HEVC Main10)' },
                          ] as Array<{ id: TranscodeBitDepth; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={!canChangeTranscode}
                            onClick={() => handleAudioConfigChange({ bitDepth: opt.id })}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                              !canChangeTranscode ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                            } ${
                              bitDepthMode === opt.id
                                ? 'playon-btn-primary'
                                : 'bg-[#090B10] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Cast / Fire TV Drawer */}
            {canCastTv && !isFireTvApp && drawerTab === 'cast' && (
              <div className="p-4 rounded-2xl bg-[#11151E]/95 backdrop-blur-xl border border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-medium text-[#F4F5F7]">
                    <Tv className="w-4 h-4 text-[#FB923C]" />
                    <span>Diffusion TV</span>
                  </div>
                  <p className="text-xs text-[#9AA3B2]">
                    Google Cast et Fire TV : saisissez le code affiché sur l’écran TV. iPhone/iPad : utilisez AirPlay avec un téléviseur Samsung compatible.
                  </p>
                  {castFeedback && <p className="text-xs text-[#FDBA74] pt-1">{castFeedback}</p>}
                  {airPlayFeedback && <p className="text-xs text-[#FDBA74] pt-1">{airPlayFeedback}</p>}
                  {watchParty && (
                    <p
                      className={`text-xs pt-1 ${
                        watchPartyConnection === 'connected'
                          ? 'text-[#22C55E]'
                          : watchPartyConnection === 'disconnected'
                            ? 'text-[#EF4444]'
                            : 'text-[#FDBA74]'
                      }`}
                    >
                      Salon {watchPartyConnection === 'connected'
                        ? 'connecté'
                        : watchPartyConnection === 'disconnected'
                          ? 'déconnecté'
                          : 'en reconnexion'}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {isIOSClient && media.mediaKind !== 'audio' && !offlineBlobUrl && !trailerMode && (
                    <button
                      type="button"
                      onClick={openAirPlayPicker}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#171C28] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer"
                    >
                      <Airplay className="w-4 h-4 text-[#FB923C]" />
                      <span>AirPlay / Samsung</span>
                    </button>
                  )}
                  {isIOSClient && media.mediaKind !== 'audio' && !offlineBlobUrl && !trailerMode && (
                    <button
                      type="button"
                      disabled={dlnaSearching}
                      onClick={() => void searchDlnaTvs()}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#171C28] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer disabled:opacity-50"
                    >
                      <Tv className="w-4 h-4 text-[#FB923C]" />
                      <span>
                        {dlnaSearching ? 'Recherche…' : 'Chercher Samsung par Wi‑Fi'}
                      </span>
                    </button>
                  )}
                  <input
                    name="player-tv-pair-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={pairCodeInput}
                    onChange={(e) => setPairCodeInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="Code 6 chiffres"
                    className="w-36 px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-sm font-mono tabular-nums text-[#F4F5F7]"
                  />
                  <button
                    type="button"
                    disabled={castBusy}
                    onClick={submitCastPairing}
                    className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                  >
                    {castBusy ? 'Connexion...' : 'Envoyer sur TV'}
                  </button>
                </div>
                {isIOSClient && media.mediaKind !== 'audio' && dlnaDevices.length > 0 && (
                  <div className="w-full flex flex-wrap items-center gap-2">
                    <select
                      name="player-dlna-device"
                      value={selectedDlnaId}
                      onChange={(event) => setSelectedDlnaId(event.target.value)}
                      aria-label="Téléviseur Samsung"
                      className="min-w-[180px] flex-1 px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs text-[#F4F5F7]"
                    >
                      {dlnaDevices.map((device) => (
                        <option key={device.id} value={device.id}>
                          {device.name}{device.model ? ` — ${device.model}` : ''}
                        </option>
                      ))}
                    </select>
                    {lanServerUrls.length > 1 && (
                      <select
                        name="player-dlna-server-url"
                        value={selectedDlnaServerUrl}
                        onChange={(event) => setSelectedDlnaServerUrl(event.target.value)}
                        aria-label="Adresse LAN du serveur PlayOn"
                        className="min-w-[180px] flex-1 px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs text-[#F4F5F7]"
                      >
                        {lanServerUrls.map((url) => (
                          <option key={url} value={url}>{url}</option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      disabled={dlnaBusy || !selectedDlnaServerUrl}
                      onClick={() => void castCurrentMediaToDlna()}
                      className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                    >
                      {dlnaBusy ? 'Connexion au téléviseur…' : 'Lire directement sur Samsung'}
                    </button>
                  </div>
                )}
                {dlnaFeedback && <p className="w-full text-xs text-[#FDBA74]">{dlnaFeedback}</p>}
                {isIOSClient && dlnaDevices.length > 0 && !selectedDlnaServerUrl && (
                  <p className="w-full text-xs text-[#EF4444]">
                    Adresse LAN du serveur introuvable. L’iPhone et le serveur PlayOn doivent être sur le même Wi‑Fi.
                  </p>
                )}
              </div>
            )}

            {offlineMessage && (
              <p className="text-xs text-[#22C55E] flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                <span>{offlineMessage}</span>
              </p>
            )}

            {/* Synchronized Smooth Progress Bar with Buffered Track & Touch Scrubbing */}
            <div className="flex items-center gap-3">
              <span
                ref={mainCurrentTimeTextRef}
                className="text-xs font-mono tabular-nums text-[#D1D5DB] min-w-[3.5rem]"
              >
                {formatPlayerTime(displayedTime)}
              </span>
              <div
                ref={scrubBarRef}
                role="slider"
                tabIndex={0}
                aria-label="Position de lecture"
                aria-valuemin={0}
                aria-valuemax={Math.round(effectiveSliderMax)}
                aria-valuenow={Math.round(displayedTime)}
                onPointerDown={handleScrubPointerDown}
                onPointerMove={handleScrubPointerMove}
                onPointerUp={handleScrubPointerUp}
                onPointerCancel={handleScrubPointerUp}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    handleSkipBy(-SKIP_SECONDS);
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    handleSkipBy(SKIP_SECONDS);
                  }
                }}
                style={{ touchAction: 'none' }}
                className="relative flex-1 h-10 flex items-center cursor-pointer group/scrub select-none focus:outline-none"
              >
                <div className="relative w-full h-1.5 group-hover/scrub:h-2 rounded-full bg-white/20 overflow-hidden">
                  <div
                    ref={mainBufferedFillRef}
                    className="absolute inset-y-0 left-0 bg-white/35 rounded-full"
                    style={{ width: `${bufferedFraction * 100}%` }}
                  />
                  <div
                    ref={mainProgressFillRef}
                    className="absolute inset-y-0 left-0 playon-gradient-bar rounded-full"
                    style={{ width: `${progressFraction * 100}%` }}
                  />
                </div>
                {effectiveSliderMax > 0 && (
                  <div
                    ref={mainProgressThumbRef}
                    className={`pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-[#FB923C] border-2 border-white shadow-md ${
                      scrubTime !== null
                        ? 'w-4 h-4 scale-125'
                        : 'w-3.5 h-3.5 scale-100 group-hover/scrub:scale-125'
                    }`}
                    style={{ left: `${progressFraction * 100}%` }}
                  />
                )}
                {scrubTime !== null && effectiveSliderMax > 0 && (
                  <div
                    className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-[#090B10]/95 border border-white/20 text-[11px] font-mono tabular-nums text-[#F4F5F7] shadow-lg whitespace-nowrap"
                    style={{ left: `${progressFraction * 100}%` }}
                  >
                    {formatPlayerTime(scrubTime)}
                  </div>
                )}
              </div>
              <span className="text-xs font-mono tabular-nums text-[#D1D5DB] min-w-[3.5rem] text-right">
                {effectiveSliderMax > 0 ? formatPlayerTime(effectiveSliderMax) : '--:--'}
              </span>
            </div>

            {/* Bottom Transport Bar: Volume · (-10s · Play/Pause · +10s · Stop) · Fullscreen */}
            <div
              className={`flex flex-wrap items-center gap-2 sm:gap-4 ${
                isFireTvApp ? 'justify-center' : 'justify-between'
              }`}
            >
              {/* Left: Volume */}
              {!isFireTvApp && (
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={muted ? 'Activer le son' : 'Couper le son'}
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/15 cursor-pointer"
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                  <input
                    name="player-volume"
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    aria-label="Volume"
                    className="w-16 sm:w-20 accent-[#FB923C] cursor-pointer h-1"
                  />
                </div>
              )}

              {/* Center: Revenir, Reculer (-10s), Pause/Play, Avancer (+10s), Suivant, Stop */}
              <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2.5">
                <button
                  type="button"
                  onClick={handlePreviousMedia}
                  aria-label={
                    !trailerMode && previousPlaylistItem
                      ? `Revenir : ${previousPlaylistItem.title}`
                      : 'Revenir au début'
                  }
                  title={
                    !trailerMode && previousPlaylistItem
                      ? `Revenir : ${previousPlaylistItem.title}`
                      : 'Revenir au début'
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[40px] rounded-full bg-white/10 hover:bg-white/20 text-[#F4F5F7] text-xs font-medium transition-colors cursor-pointer"
                >
                  <SkipBack className="w-4 h-4" />
                  <span className="hidden sm:inline">Revenir</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSkipBy(-SKIP_SECONDS)}
                  aria-label={`Reculer de ${SKIP_SECONDS} secondes`}
                  title={`Reculer (${SKIP_SECONDS}s)`}
                  className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-2 min-h-[40px] rounded-full bg-white/10 hover:bg-white/20 text-[#F4F5F7] text-xs font-medium transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>-{SKIP_SECONDS}s</span>
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Lecture'}
                  title={isPlaying ? 'Pause' : 'Lecture'}
                  className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center shadow-lg hover:scale-105 cursor-pointer"
                >
                  {isPlaying ? (
                    <Pause className="w-5 h-5 fill-current" />
                  ) : (
                    <Play className="w-5 h-5 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleSkipBy(SKIP_SECONDS)}
                  aria-label={`Avancer de ${SKIP_SECONDS} secondes`}
                  title={`Avancer (${SKIP_SECONDS}s)`}
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[40px] rounded-full bg-white/10 hover:bg-white/20 text-[#F4F5F7] text-xs font-medium transition-colors cursor-pointer"
                >
                  <span>+{SKIP_SECONDS}s</span>
                  <RotateCw className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={handleNextMedia}
                  disabled={trailerMode || !nextPlaylistItem || !onSwitchMedia}
                  aria-label={
                    !trailerMode && nextPlaylistItem
                      ? `Suivant : ${nextPlaylistItem.title}`
                      : 'Aucun média suivant'
                  }
                  title={
                    !trailerMode && nextPlaylistItem
                      ? `Suivant : ${nextPlaylistItem.title}`
                      : 'Aucun média suivant'
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[40px] rounded-full bg-white/10 hover:bg-white/20 text-[#F4F5F7] text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:hover:bg-white/10 disabled:cursor-not-allowed"
                >
                  <span className="hidden sm:inline">Suivant</span>
                  <SkipForward className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={handleStopPlayer}
                  aria-label="Stop"
                  title="Arrêter et revenir à la fiche"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-full bg-white/10 hover:bg-[#EF4444]/85 text-[#F4F5F7] text-xs font-medium transition-colors cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </button>
              </div>

              {/* Right: Mini-window + Fullscreen */}
              {!isFireTvApp && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={enterFloatingMode}
                    title="Ouvrir la vidéo dans une fenêtre flottante hors de PlayOn"
                    aria-label="Ouvrir la vidéo dans une fenêtre flottante hors de PlayOn"
                    className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#D1D5DB] hover:text-[#FB923C] hover:bg-white/15 cursor-pointer"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleFullscreen}
                    title={isNativeFullscreen ? 'Quitter le plein écran' : 'Plein écran'}
                    aria-label={isNativeFullscreen ? 'Quitter le plein écran' : 'Plein écran'}
                    className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/15 cursor-pointer"
                  >
                    {isNativeFullscreen ? (
                      <Minimize2 className="w-4 h-4" />
                    ) : (
                      <Maximize2 className="w-4 h-4" />
                    )}
                  </button>
                </div>
              )}
            </div>

            {disableHistory && (
              <div className="flex items-center gap-1.5 text-xs text-[#9AA3B2]">
                <Film className="w-3.5 h-3.5 text-[#22C55E]" />
                <span>Mode éphémère actif : aucune progression de lecture enregistrée.</span>
              </div>
            )}
          </div>
        </div>
          </>
        )}
          </div>
        )}
      </div>
    </div>
  );
}
