import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellRing,
  Bookmark,
  Check,
  ChevronRight,
  Copy,
  Eye,
  Film,
  Languages,
  Layers,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tv,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import { FavoriteHeartIcon } from './FavoriteHeartIcon';
import { MediaPosterCard, ProgressiveShelfRow } from './MediaShelvesView';
import { PlayOnUpdateIcon, PlayOnWordmark } from './PlayOnBrand';
import { ProfileAvatar } from './ProfileAvatar';
import { isSeriesMediaItem } from './MediaDetailView';
import { SeasonalShelfSection } from './SeasonalShelfBanner';
import type {
  AudioTrackInfo,
  CastSessionState,
  FamilyProfile,
  FavoriteEntry,
  MediaCategory,
  MediaItem,
  SeasonalExclusionsMap,
  TranscodeQuality,
  TranscodeSettings,
  UpdateStatus,
  UserPlayerPreferences,
  WatchPartyState,
  WatchlistEntry,
  WatchProgressEntry,
} from '../types/media';
import {
  buildAudioTrackMenuOptions,
  buildSeriesWatchLookup,
  buildWatchCollectionLookup,
  formatAudioTrackButtonLabel,
  formatDuration,
  formatPlayerSubtitle,
  formatPlayerTime,
  formatSeasonEpisodeOnly,
  formatSeriesEpisodeLabel,
  getClientDeviceMeta,
  getClientTabSyncId,
  getDefaultAudioTrackIndex,
  getFastCoverUrl,
  getSavedProgress,
  isMediaInCollectionLookup,
  isMediaInWatchlist,
  isPlaybackAtCredits,
  isSeriesItemWatched,
  isSeriesItemWatchedFromLookup,
  isSeriesSeasonWatchedFromLookup,
  isWatchEntryCompleted,
  normalizeAudioLangCode,
  normalizeSeriesLookupKey,
  resolvePreferredAudioTrackIndex,
  saveWatchProgress,
} from '../utils/format';
import { buildContinueWatchingItems } from '../utils/continueWatching';
import { warmCoverUrls } from '../utils/coverPreloader';
import {
  buildLibraryShelves,
  buildMediaCollections,
  createRandomShuffleSeed,
  extractSeriesBaseName,
  findCollectionForMedia,
  getShelfShuffleSeed,
  groupCatalogSeriesForDisplay,
  isMovieReleasedWithinLastThreeWeeksCurrentYear,
  isSeasonalThemeShelfId,
  isSeriesCatalogEntry,
  RECENT_SHELF_LIMIT,
  seededShuffleArray,
  type DisplayMediaGroup,
  type LibraryShelf,
} from '../utils/mediaOrganization';
import {
  compareSemverClient,
  getInstalledClientAppInfo,
} from '../utils/clientVersion';
import { resolveAdjacentMediaItems } from '../utils/playerQueue';
import { getContentFollowKey } from '../utils/contentFollow';
import { handleTvVerticalKeyDown, moveTvFocusDirection } from '../utils/tvRemoteNavigation';
import {
  createGamepadRepeatState,
  stepGamepadInput,
} from '../utils/gamepadNavigation';
import {
  buildPartyCatalogEntries,
  filterPartyCatalogEntries,
  getPartyItemCoverUrl,
  sanitizePartyCustomCodeInput,
  validateCustomPartyCode,
} from '../utils/watchPartyCatalog';
import {
  buildTvCompatibleStreamParams,
  isAmazonFireTvApp,
  isAppleWebKitUserAgent,
  isPrematurePlaybackStop,
  resolveRecoveryPositionSec,
  selectTvStreamTransport,
  type TvClientCaps,
} from '../utils/tvPlaybackStrategy';
import {
  isMseHlsSupported,
  mountMseHlsPlayer,
  type MseHlsController,
} from '../utils/hlsPlayer';
import {
  getSelectableVideoQualities,
  getVideoQualityPreset,
  isVideoTranscodeQuality,
  pickFallbackVideoQuality,
  resolveEffectiveVideoQuality,
  resolveInitialTranscodedMediaQuality,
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

const DARK_TV_POSTER_FALLBACK =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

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

  const primaryAudio = item.audioTracks?.[0];
  const primaryChannels = primaryAudio?.channels;
  if (item.mediaKind !== 'audio' && primaryChannels && primaryChannels > 2) {
    return true;
  }

  const ac = (primaryAudio?.codec || item.audioCodec || '').toLowerCase();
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
  castCatalog?: MediaItem[];
  progressMap?: Record<string, WatchProgressEntry>;
  watchlist?: WatchlistEntry[];
  favorites?: FavoriteEntry[];
  followedContentKeys?: Set<string>;
  updateStatus?: UpdateStatus | null;
  activeAccountId?: string;
  activeProfileId?: string;
  activeProfile?: FamilyProfile | null;
  authToken?: string | null;
  isAdmin?: boolean;
  seasonalExclusions?: SeasonalExclusionsMap;
  onToggleSeasonalExclusion?: (themeId: string, mediaId: string, excluded: boolean) => void;
  canChangeTranscode?: boolean;
  playerPreferences?: UserPlayerPreferences | null;
  onUpdatePlayerPreferences?: (patch: Partial<UserPlayerPreferences>) => void;
  disableHistory?: boolean;
  shuffleSeed?: number;
  onOpenUpdates?: () => void;
  onSwitchProfile?: () => void;
  onProgressUpdated?: (entry: WatchProgressEntry, syncUi?: boolean) => void;
  onPlayingMediaChange?: (mediaId: string | null) => void;
  onToggleWatched?: (item: MediaItem, isSeriesGroup?: boolean, explicitWatched?: boolean) => void;
  onToggleWatchlist?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  onToggleFavorite?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  onToggleFollow?: (item: MediaItem) => void;
  canUseWatchParty?: boolean;
  watchParty?: WatchPartyState | null;
  watchPartyConnection?: 'idle' | 'connected' | 'reconnecting' | 'disconnected';
  defaultWatchPartyUserName?: string;
  onCreateWatchParty?: (options: {
    userName: string;
    roomName: string;
    mediaId: string;
    customCode?: string;
    autoPlayNextEpisode: boolean;
  }) => Promise<void>;
  onJoinWatchParty?: (roomCode: string, userName: string) => Promise<void>;
  onLeaveWatchParty?: () => void;
  onOpenPartyMedia?: (item: MediaItem) => void;
  onExitTvMode?: () => void;
}

export function TvReceiverScreen({
  catalog,
  castCatalog,
  progressMap = {},
  watchlist = [],
  favorites = [],
  followedContentKeys,
  updateStatus,
  activeAccountId,
  activeProfileId = 'default',
  activeProfile = null,
  authToken = null,
  isAdmin = false,
  seasonalExclusions = {},
  onToggleSeasonalExclusion,
  canChangeTranscode = true,
  playerPreferences = null,
  onUpdatePlayerPreferences,
  disableHistory = false,
  shuffleSeed: externalShuffleSeed,
  onOpenUpdates,
  onSwitchProfile,
  onProgressUpdated,
  onPlayingMediaChange,
  onToggleWatched,
  onToggleWatchlist,
  onToggleFavorite,
  onToggleFollow,
  canUseWatchParty = false,
  watchParty = null,
  watchPartyConnection = 'idle',
  defaultWatchPartyUserName = 'Hôte',
  onCreateWatchParty,
  onJoinWatchParty,
  onLeaveWatchParty,
  onOpenPartyMedia,
  onExitTvMode,
}: TvReceiverScreenProps) {
  const TV_CATEGORY_PAGE_SIZE = 24;
  const [tvViewMode, setTvViewMode] = useState<'library' | 'categories'>('library');
  const [tvSelectedCategory, setTvSelectedCategory] = useState<'Toutes' | MediaCategory>('Toutes');
  const [tvSelectedShelf, setTvSelectedShelf] = useState<LibraryShelf | null>(null);
  const [tvExpandedExcludedShelfId, setTvExpandedExcludedShelfId] = useState<string | null>(null);
  const [categoryVisibleLimits, setCategoryVisibleLimits] = useState<Record<string, number>>({});
  const getCategoryLimit = (key: string) => categoryVisibleLimits[key] ?? TV_CATEGORY_PAGE_SIZE;
  const expandCategoryLimit = (key: string, nextLimit: number) =>
    setCategoryVisibleLimits((prev) => ({ ...prev, [key]: nextLimit }));
  const [session, setSession] = useState<CastSessionState | null>(null);
  const [localMedia, setLocalMedia] = useState<MediaItem | null>(null);
  const [tvDetail, setTvDetail] = useState<{ item: MediaItem; seasonNumber?: number } | null>(null);
  const [watchPartyPanelOpen, setWatchPartyPanelOpen] = useState(false);
  const partyAccountName = (defaultWatchPartyUserName || '').trim() || 'Hôte';
  const [partyCustomCode, setPartyCustomCode] = useState('');
  const [partyMediaSearch, setPartyMediaSearch] = useState('');
  const [partySelectedKey, setPartySelectedKey] = useState('');
  const [partySeason, setPartySeason] = useState<number | null>(null);
  const [partyEpisodeId, setPartyEpisodeId] = useState('');
  const [partyRoomCode, setPartyRoomCode] = useState('');
  const [partyError, setPartyError] = useState('');
  const [partyBusy, setPartyBusy] = useState(false);
  const [partyCodeCopied, setPartyCodeCopied] = useState(false);
  const partyCatalogEntries = useMemo(
    () => buildPartyCatalogEntries(catalog),
    [catalog]
  );
  const filteredPartyEntries = useMemo(
    () => filterPartyCatalogEntries(partyCatalogEntries, partyMediaSearch),
    [partyCatalogEntries, partyMediaSearch]
  );
  useEffect(() => {
    if (partySelectedKey && !partyCatalogEntries.some((entry) => entry.key === partySelectedKey)) {
      setPartySelectedKey('');
      setPartySeason(null);
      setPartyEpisodeId('');
    }
  }, [partyCatalogEntries, partySelectedKey]);
  const selectedPartyEntry = useMemo(
    () => partyCatalogEntries.find((entry) => entry.key === partySelectedKey) || null,
    [partyCatalogEntries, partySelectedKey]
  );
  const selectedPartySeasonEpisodes = useMemo(() => {
    if (!selectedPartyEntry || selectedPartyEntry.kind !== 'series' || partySeason === null) return [];
    return selectedPartyEntry.episodes.filter(
      (ep) => (ep.seasonNumber || 1) === partySeason
    );
  }, [selectedPartyEntry, partySeason]);
  const resolvedPartyMedia = useMemo<MediaItem | null>(() => {
    if (!selectedPartyEntry) return null;
    if (selectedPartyEntry.kind === 'single') return selectedPartyEntry.item;
    if (partySeason === null) return null;
    return (
      selectedPartySeasonEpisodes.find((ep) => ep.id === partyEpisodeId) ||
      selectedPartySeasonEpisodes[0] ||
      null
    );
  }, [selectedPartyEntry, partySeason, selectedPartySeasonEpisodes, partyEpisodeId]);
  const [streamTicket, setStreamTicket] = useState<string | null>(null);
  const [ticketLoading, setTicketLoading] = useState(false);
  const [transcodeSettings, setTranscodeSettings] = useState<TranscodeSettings | null>(null);
  const [quality, setQuality] = useState<TranscodeQuality>(() =>
    resolveInitialTranscodedMediaQuality({
      mediaKind: 'video',
      preferredVideoQuality: playerPreferences?.videoQuality,
      preferredAudioQuality: playerPreferences?.audioQuality,
      settings: null,
      canChangeTranscode,
    })
  );
  const userChangedQualityRef = useRef(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const tvAudioMenuRef = useRef<HTMLDivElement | null>(null);
  const [probedAudioTracks, setProbedAudioTracks] = useState<AudioTrackInfo[]>([]);
  const [audioTrackIndex, setAudioTrackIndex] = useState(0);
  const userChangedAudioRef = useRef(false);
  const [tvFillWidth, setTvFillWidth] = useState<boolean>(() => {
    try {
      return localStorage.getItem('playon_tv_video_fit') === 'cover';
    } catch {
      return false;
    }
  });
  const [tvControlsVisible, setTvControlsVisible] = useState(true);
  const tvControlsTimerRef = useRef<number | null>(null);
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
  const [hasVideoPicture, setHasVideoPicture] = useState(false);
  const hasVideoPictureRef = useRef(false);
  const [streamRetryCount, setStreamRetryCount] = useState(0);
  const tvHlsControllerRef = useRef<MseHlsController | null>(null);
  const tvHlsFatalRetriesRef = useRef(0);
  const isUsingMseHlsRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const tvRangeInputRef = useRef<HTMLInputElement | null>(null);
  const tvProgressFillRef = useRef<HTMLDivElement | null>(null);
  const tvCurrentTimeTextRef = useRef<HTMLSpanElement | null>(null);
  const tvDurationTextRef = useRef<HTMLSpanElement | null>(null);
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const castCatalogRef = useRef(castCatalog && castCatalog.length > 0 ? castCatalog : catalog);
  castCatalogRef.current = castCatalog && castCatalog.length > 0 ? castCatalog : catalog;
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
  const lastAppliedCastSeqRef = useRef<number>(-1);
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

  useEffect(() => {
    onPlayingMediaChange?.(localMedia?.id ?? null);
  }, [localMedia?.id, onPlayingMediaChange]);

  useEffect(() => {
    return () => {
      onPlayingMediaChange?.(null);
    };
  }, [onPlayingMediaChange]);

  const { previousMedia: previousPlaylistItem, nextMedia: nextPlaylistItem } = useMemo(
    () =>
      localMedia
        ? resolveAdjacentMediaItems(localMedia, catalog)
        : { previousMedia: null, nextMedia: null },
    [catalog, localMedia]
  );

  const attemptTvPlayback = useCallback(async (el: HTMLVideoElement) => {
    if (userPausedRef.current || isTvStoppingRef.current) return;
    if (isUsingMseHlsRef.current && (el.error || (!el.currentSrc && !el.srcObject))) {
      setPlaybackError('');
      setRetryNonce((n) => n + 1);
      return;
    }
    try {
      if (isUsingMseHlsRef.current) {
        tvHlsControllerRef.current?.nudge();
      }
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
        if (isUsingMseHlsRef.current && errorName !== 'NotAllowedError') {
          tvHlsControllerRef.current?.nudge();
        }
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
    hasVideoPictureRef.current = false;
    setHasVideoPicture(false);
    tvHlsFatalRetriesRef.current = 0;
    setFallbackLevel(0);
    setStreamRetryCount(0);
    setRetryNonce(0);
    lastStableResetPosRef.current = 0;
    setPlaybackError('');
    setAutoplayMutedNotice(false);
    setNeedsPlaybackGesture(false);
    const initialVideoQuality = resolveInitialTranscodedMediaQuality({
      mediaKind: activeMedia?.mediaKind,
      preferredVideoQuality: playerPreferences?.videoQuality,
      preferredAudioQuality: playerPreferences?.audioQuality,
      settings: transcodeSettings,
      canChangeTranscode,
    });
    const initialAudioTracks = activeMedia?.audioTracks || [];
    const initialTrackIdx = resolvePreferredAudioTrackIndex(
      activeMedia,
      initialAudioTracks,
      playerPreferences
    );
    userChangedQualityRef.current = false;
    userChangedAudioRef.current = false;
    setStreamTicket(null);
    setTicketLoading(Boolean(activeMedia && activeTok));
    setQuality(initialVideoQuality);
    setQualityOpen(false);
    setAudioMenuOpen(false);
    setAudioTrackIndex(initialTrackIdx);
    setProbedAudioTracks([]);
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
    const defaultInitialTrackIdx = getDefaultAudioTrackIndex(initialAudioTracks);
    const needsInitialTrackIsolation =
      activeMedia.mediaKind !== 'audio' &&
      initialAudioTracks.length > 1 &&
      (initialTrackIdx > 0 ||
        initialTrackIdx !== defaultInitialTrackIdx ||
        !tvCodecCaps.isAppleWebKit);
    const autoTranscoded =
      tvCodecCaps.isFireTvDevice ||
      initialVideoQuality !== 'original' ||
      needsInitialTrackIsolation ||
      initialTrackIdx > 0 ||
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
            credentials: 'include',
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

      const missingDefaultFlags =
        activeMedia.mediaKind !== 'audio' &&
        Array.isArray(activeMedia.audioTracks) &&
        activeMedia.audioTracks.length > 1 &&
        activeMedia.audioTracks.every((t) => t.isDefault === undefined);
      const needsProbe =
        activeMedia.durationSec <= 0 ||
        missingDefaultFlags ||
        ((!Array.isArray(activeMedia.audioTracks) || activeMedia.audioTracks.length === 0) &&
          activeMedia.mediaKind !== 'audio');
      if (needsProbe) {
        const qs = ticket ? `?ticket=${encodeURIComponent(ticket)}` : '';
        const probeRes = await fetch(
          `/api/media/${encodeURIComponent(activeMedia.id)}/probe${qs}`,
          { headers: authHeaders }
        ).catch(() => null);
        if (probeRes && probeRes.ok) {
          const pData = (await probeRes.json()) as {
            durationSec?: number;
            audioTracks?: AudioTrackInfo[];
          };
          if (active && pData.durationSec && pData.durationSec > 0) {
            setProbedDurationSec(pData.durationSec);
            setDuration((prev) => (prev > 0 ? prev : pData.durationSec || 0));
          }
          if (active && Array.isArray(pData.audioTracks)) {
            setProbedAudioTracks(pData.audioTracks);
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
      const target = resolveInitialTranscodedMediaQuality({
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
      const selectable = getSelectableVideoQualities(transcodeSettings);
      if (isVideoTranscodeQuality(quality) && !selectable.includes(quality)) {
        setQuality(
          resolveInitialTranscodedMediaQuality({
            mediaKind: localMedia.mediaKind,
            preferredVideoQuality: playerPreferences?.videoQuality,
            preferredAudioQuality: playerPreferences?.audioQuality,
            settings: transcodeSettings,
            canChangeTranscode,
          })
        );
      }
    }
    if (!userChangedAudioRef.current) {
      const availableTracks = localMedia.audioTracks?.length
        ? localMedia.audioTracks
        : probedAudioTracks;
      if (availableTracks.length > 1) {
        const preferredIdx = resolvePreferredAudioTrackIndex(
          localMedia,
          availableTracks,
          playerPreferences
        );
        if (preferredIdx !== audioTrackIndex) {
          const currentPos = resolveRecoveryPositionSec({
            livePosSec: tvTimeHelpersRef.current.getActualCurrentTime(),
            lastKnownPosSec: lastTvPlaybackByMediaRef.current[localMedia.id]?.posSec,
            durationSec: tvTimeHelpersRef.current.getEffectiveDuration(),
            transcodeStartSec: transcodeStartSecRef.current,
          });
          if (currentPos > 2 && hasMediaStartedRef.current) {
            setTranscodeStartSec(Math.floor(currentPos));
          }
          setAudioTrackIndex(preferredIdx);
        }
      }
    }
  }, [
    localMedia?.id,
    localMedia?.mediaKind,
    localMedia?.audioTracks,
    probedAudioTracks,
    playerPreferences,
    transcodeSettings,
    canChangeTranscode,
    fallbackLevel,
  ]);

  const syncTvProgress = useCallback(
    (mediaItem: MediaItem, posSec: number, durSec: number, force = false, ended = false) => {
      if (disableHistory || !Number.isFinite(posSec) || (posSec < 1 && !ended)) return;
      const safeDur = Number.isFinite(durSec) && durSec > 0 ? durSec : mediaItem.durationSec || 0;
      lastTvPlaybackByMediaRef.current[mediaItem.id] = {
        media: mediaItem,
        posSec: Math.max(0, posSec),
        durSec: safeDur,
        ended,
      };
      const reachedCredits = isPlaybackAtCredits(posSec, safeDur, mediaItem);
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
        if (entry) {
          onProgressUpdatedRef.current?.(entry, Boolean(force || ended || justReachedCredits));
        }
      }
      if (force || ended || justReachedCredits || now - lastTvSyncRef.current >= 4000) {
        lastTvSyncRef.current = now;
        const device = getClientDeviceMeta();
        const tabId = getClientTabSyncId();
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'x-playon-tab-id': tabId,
        };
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
            deviceId: device.deviceId,
            tabId,
            force: Boolean(force || ended || justReachedCredits),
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
    let retryInitTimer: number | null = null;
    let activeCode: string | null = null;

    const readSavedCastCode = (): string | null => {
      try {
        const stored = (window.sessionStorage.getItem('playon_tv_cast_code') || '').trim();
        return /^\d{6}$/.test(stored) ? stored : null;
      } catch {
        return null;
      }
    };

    const saveCastCode = (code: string) => {
      try {
        window.sessionStorage.setItem('playon_tv_cast_code', code);
      } catch {
        // Ignore storage limits
      }
    };

    const tvDeviceMeta = getClientDeviceMeta();
    const tvDeviceName = tvCodecCaps.isFireTvDevice
      ? 'Fire TV Stick'
      : tvDeviceMeta.deviceName || 'Écran TV PlayOn';
    const tvDeviceType = tvCodecCaps.isFireTvDevice ? 'firetv' : 'tv';

    const connectSse = (code: string) => {
      if (!active) return;
      source?.close();
      const params = new URLSearchParams({
        role: 'receiver',
        deviceName: tvDeviceName,
        deviceType: tvDeviceType,
      });
      source = new EventSource(`/api/cast/events/${encodeURIComponent(code)}?${params.toString()}`);
      source.onopen = () => {
        if (active) setConnected(true);
      };
      source.onmessage = (evt) => {
        try {
          const next = JSON.parse(evt.data) as CastSessionState;
          if (!next || !/^\d{6}$/.test(next.code || '')) return;
          setSession(next);
          if (typeof next.commandSeq === 'number') {
            if (next.commandSeq <= 0 || next.commandSeq === lastAppliedCastSeqRef.current) {
              return;
            }
            if (next.status === 'idle' && !next.mediaId) {
              lastAppliedCastSeqRef.current = next.commandSeq;
              playbackOriginRef.current = null;
              setLocalMedia(null);
              return;
            }
            if (next.mediaId) {
              const lookupPool =
                castCatalogRef.current.length > 0 ? castCatalogRef.current : catalogRef.current;
              const found = lookupPool.find((item) => item.id === next.mediaId) || null;
              if (found && localMediaIdRef.current !== found.id) {
                playbackOriginRef.current = 'cast';
                pendingStartPosRef.current = next.positionSec > 0 ? next.positionSec : 0;
                setLocalMedia(found);
              }
            }
            return;
          }
          if (next.mediaId) {
            const lookupPool =
              castCatalogRef.current.length > 0 ? castCatalogRef.current : catalogRef.current;
            const found = lookupPool.find((item) => item.id === next.mediaId) || null;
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
        }, 3000);
      };
    };

    const init = async () => {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        const tok = authTokenRef.current;
        if (tok) headers.Authorization = `Bearer ${tok}`;
        const savedCode = readSavedCastCode();
        const res = await fetch('/api/cast/session', {
          method: 'POST',
          headers,
          credentials: 'include',
          cache: 'no-store',
          body: JSON.stringify({
            ...(savedCode ? { code: savedCode } : {}),
            deviceName: tvDeviceName,
            deviceType: tvDeviceType,
          }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const created = (await res.json()) as CastSessionState;
        if (!active) return;
        if (!created || !/^\d{6}$/.test(created.code || '')) {
          throw new Error('Code TV invalide');
        }
        activeCode = created.code;
        saveCastCode(created.code);
        lastAppliedCastSeqRef.current = created.commandSeq ?? 0;
        setSession(created);
        connectSse(created.code);
      } catch {
        if (!active) return;
        setConnected(false);
        if (retryInitTimer !== null) window.clearTimeout(retryInitTimer);
        retryInitTimer = window.setTimeout(() => {
          if (active && !activeCode) {
            void init();
          }
        }, 3000);
      }
    };

    void init();
    return () => {
      active = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (retryInitTimer !== null) window.clearTimeout(retryInitTimer);
      source?.close();
    };
  }, [authToken]);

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
    const hasCommandSeq = typeof session.commandSeq === 'number';
    if (hasCommandSeq) {
      if (
        (session.commandSeq ?? 0) <= 0 ||
        session.commandSeq === lastAppliedCastSeqRef.current ||
        session.mediaId !== localMedia.id ||
        session.status === 'idle'
      ) {
        return;
      }
      lastAppliedCastSeqRef.current = session.commandSeq!;
    } else {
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
    }

    el.volume = session.volume;
    el.muted = session.muted;

    if (Math.abs(tvTimeHelpersRef.current.getActualCurrentTime() - session.positionSec) > 2.5) {
      tvSeekHelperRef.current(session.positionSec);
    }

    const hasMediaSrc = Boolean(el.currentSrc || el.getAttribute('src'));
    if (session.status === 'playing' && el.paused && hasMediaSrc) {
      userPausedRef.current = false;
      void attemptTvPlayback(el);
    } else if (session.status === 'paused' && !el.paused) {
      userPausedRef.current = true;
      el.pause();
      setNeedsPlaybackGesture(false);
    }
  }, [attemptTvPlayback, session, localMedia?.id]);

  // Sync active TV playback status & timestamp back to the paired Cast remote controller
  useEffect(() => {
    const code = session?.code;
    if (!code || !/^\d{6}$/.test(code)) return;

    const pushState = () => {
      const activeMedia = localMediaRef.current;
      const el = videoRef.current;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const tok = authTokenRef.current;
      if (tok) headers.Authorization = `Bearer ${tok}`;
      const status: 'idle' | 'playing' | 'paused' = !activeMedia
        ? 'idle'
        : el && !el.paused
          ? 'playing'
          : 'paused';
      const positionSec = activeMedia
        ? Math.floor(tvTimeHelpersRef.current.getActualCurrentTime())
        : 0;
      fetch('/api/cast/command', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          code,
          action: 'sync',
          mediaId: activeMedia ? activeMedia.id : null,
          status,
          positionSec,
          volume: el ? el.volume : 1,
          muted: el ? el.muted : false,
        }),
      }).catch(() => {});
    };

    pushState();
    if (!localMedia) return;
    const timer = window.setInterval(pushState, 3000);
    return () => window.clearInterval(timer);
  }, [session?.code, localMedia?.id, isPlaying]);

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

  const switchTvMedia = useCallback(
    (target: MediaItem) => {
      const current = localMediaRef.current;
      if (current && current.id !== target.id) {
        const el = videoRef.current;
        const recorded = lastTvPlaybackByMediaRef.current[current.id];
        const pos =
          el && (el.currentTime > 0 || el.ended)
            ? getActualCurrentTime()
            : recorded?.posSec ?? 0;
        const dur = getEffectiveDuration() || recorded?.durSec || 0;
        const ended = Boolean(el?.ended ?? recorded?.ended);
        flushedTvMediaIdRef.current = current.id;
        if (pos >= 1 || ended) {
          syncTvProgress(current, pos, dur, true, ended);
        }
      }
      startLocalTvPlayback(target, false);
    },
    [getActualCurrentTime, getEffectiveDuration, startLocalTvPlayback, syncTvProgress]
  );

  const handlePreviousTvMedia = useCallback(() => {
    if (previousPlaylistItem) {
      switchTvMedia(previousPlaylistItem);
      return;
    }
    handleSeekTv(0);
  }, [handleSeekTv, previousPlaylistItem, switchTvMedia]);

  const handleNextTvMedia = useCallback(() => {
    if (!nextPlaylistItem) return;
    switchTvMedia(nextPlaylistItem);
  }, [nextPlaylistItem, switchTvMedia]);

  const tvTrackNavRef = useRef({
    previous: handlePreviousTvMedia,
    next: handleNextTvMedia,
  });
  tvTrackNavRef.current = {
    previous: handlePreviousTvMedia,
    next: handleNextTvMedia,
  };

  const revealTvControls = useCallback(() => {
    setTvControlsVisible(true);
    if (tvControlsTimerRef.current !== null) {
      window.clearTimeout(tvControlsTimerRef.current);
      tvControlsTimerRef.current = null;
    }
    tvControlsTimerRef.current = window.setTimeout(() => {
      tvControlsTimerRef.current = null;
      setTvControlsVisible(false);
    }, 4000);
  }, []);

  useEffect(() => {
    if (!localMedia) {
      if (tvControlsTimerRef.current !== null) {
        window.clearTimeout(tvControlsTimerRef.current);
        tvControlsTimerRef.current = null;
      }
      return;
    }
    if (
      !isPlaying ||
      qualityOpen ||
      audioMenuOpen ||
      Boolean(playbackError) ||
      needsPlaybackGesture ||
      autoplayMutedNotice
    ) {
      if (tvControlsTimerRef.current !== null) {
        window.clearTimeout(tvControlsTimerRef.current);
        tvControlsTimerRef.current = null;
      }
      setTvControlsVisible(true);
      return;
    }
    revealTvControls();
    return () => {
      if (tvControlsTimerRef.current !== null) {
        window.clearTimeout(tvControlsTimerRef.current);
        tvControlsTimerRef.current = null;
      }
    };
  }, [
    audioMenuOpen,
    autoplayMutedNotice,
    isPlaying,
    localMedia?.id,
    needsPlaybackGesture,
    playbackError,
    qualityOpen,
    revealTvControls,
  ]);

  useEffect(() => {
    if (!audioMenuOpen) return;
    const onPointerDown = (e: PointerEvent | MouseEvent) => {
      const container = tvAudioMenuRef.current;
      if (container && e.target instanceof Node && !container.contains(e.target)) {
        setAudioMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [audioMenuOpen]);

  // Fire TV / Android TV remote & keyboard playback shortcuts
  useEffect(() => {
    if (!localMedia) return;
    const onKeyDown = (e: KeyboardEvent) => {
      revealTvControls();
      if (e.key === 'Escape' && audioMenuOpen) {
        e.preventDefault();
        setAudioMenuOpen(false);
        return;
      }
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
      } else if (e.key === 'MediaTrackPrevious') {
        e.preventDefault();
        tvTrackNavRef.current.previous();
      } else if (e.key === 'MediaTrackNext') {
        e.preventDefault();
        tvTrackNavRef.current.next();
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
  }, [attemptTvPlayback, audioMenuOpen, handleStopTvPlayback, localMedia?.id, revealTvControls]);

  // Smooth rAF sync for TV progress bar directly via DOM refs (zero periodic React re-renders during playback)
  useEffect(() => {
    if (!localMedia || !isPlaying) return;
    let rafId = 0;
    let lastDomSyncMs = 0;
    const tick = (nowMs: number) => {
      if (nowMs - lastDomSyncMs >= 200) {
        lastDomSyncMs = nowMs;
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
          if (dur > 0 && durationRef.current === 0) {
            setDuration(dur);
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [localMedia?.id, isPlaying, getActualCurrentTime, getEffectiveDuration]);

  // Fast Fire TV / Android TV / Xbox D-pad 4-way scrolling & focus across catalog, detail & admin screens
  useEffect(() => {
    if (localMedia) return;
    const onTvBrowseKeyDown = (e: KeyboardEvent) => {
      if (handleTvVerticalKeyDown(e)) return;
      if (
        !e.defaultPrevented &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      ) {
        const moved = moveTvFocusDirection(e.key === 'ArrowRight' ? 'right' : 'left', {
          isRepeat: e.repeat,
        });
        if (moved) {
          e.preventDefault();
        }
      }
    };
    window.addEventListener('keydown', onTvBrowseKeyDown);
    return () => window.removeEventListener('keydown', onTvBrowseKeyDown);
  }, [localMedia]);

  // Xbox Series S/X & W3C Gamepad controller support across navigation and video playback
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }
    const repeatState = createGamepadRepeatState();
    let rafId = 0;

    const tick = (nowMs: number) => {
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
      const hasConnectedPad = pads.some((pad) => Boolean(pad && pad.connected));
      if (hasConnectedPad || Object.keys(repeatState.pressedSinceMs).length > 0) {
        const events = stepGamepadInput(pads, nowMs, repeatState);
        for (const { action, repeat } of events) {
          const activeMedia = localMediaRef.current;
          if (activeMedia) {
            revealTvControls();
            const videoEl = videoRef.current;
            const activeEl =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
            const isSlider =
              activeEl?.tagName === 'INPUT' &&
              (activeEl as HTMLInputElement).type === 'range';

            if (action === 'playPause') {
              if (videoEl) {
                if (videoEl.paused) {
                  userPausedRef.current = false;
                  void attemptTvPlayback(videoEl);
                } else {
                  userPausedRef.current = true;
                  videoEl.pause();
                }
              }
            } else if (action === 'back') {
              handleStopTvPlayback();
            } else if (action === 'seekBack') {
              tvSeekHelperRef.current(tvTimeHelpersRef.current.getActualCurrentTime() - 15);
            } else if (action === 'seekForward') {
              tvSeekHelperRef.current(tvTimeHelpersRef.current.getActualCurrentTime() + 15);
            } else if (action === 'prevMedia') {
              tvTrackNavRef.current.previous();
            } else if (action === 'nextMedia') {
              tvTrackNavRef.current.next();
            } else if (action === 'confirm') {
              if (
                activeEl &&
                activeEl !== document.body &&
                activeEl.tagName !== 'VIDEO' &&
                !isSlider
              ) {
                activeEl.click();
              } else if (videoEl) {
                if (videoEl.paused) {
                  userPausedRef.current = false;
                  void attemptTvPlayback(videoEl);
                } else {
                  userPausedRef.current = true;
                  videoEl.pause();
                }
              }
            } else if (action === 'left' || action === 'right') {
              if (activeEl && activeEl !== document.body && activeEl.tagName !== 'VIDEO') {
                const moved = moveTvFocusDirection(action, { isRepeat: repeat });
                if (!moved && !isSlider) {
                  tvSeekHelperRef.current(
                    tvTimeHelpersRef.current.getActualCurrentTime() + (action === 'right' ? 10 : -10)
                  );
                }
              } else {
                tvSeekHelperRef.current(
                  tvTimeHelpersRef.current.getActualCurrentTime() + (action === 'right' ? 10 : -10)
                );
              }
            } else if (action === 'up' || action === 'down') {
              moveTvFocusDirection(action, { isRepeat: repeat });
            }
            continue;
          }

          // Catalog / Detail / Modal navigation
          if (action === 'up' || action === 'down' || action === 'left' || action === 'right') {
            moveTvFocusDirection(action, { isRepeat: repeat });
          } else if (action === 'confirm' || action === 'playPause') {
            const activeEl =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
            if (activeEl && activeEl !== document.body) {
              activeEl.click();
            } else {
              const firstFocus = document.querySelector<HTMLElement>(
                '.playon-tv-card button, button:not([disabled]), a[href]'
              );
              firstFocus?.focus({ preventScroll: true });
              firstFocus?.click();
            }
          } else if (action === 'back') {
            if (!closeTvOverlayRef.current()) {
              const activeEl =
                document.activeElement instanceof HTMLElement ? document.activeElement : null;
              activeEl?.blur();
            }
          } else if (action === 'search') {
            const searchInput = document.querySelector<HTMLInputElement>(
              'input[aria-label="Rechercher un film ou une série"]'
            );
            if (searchInput) {
              searchInput.scrollIntoView({ behavior: 'auto', block: 'center' });
              searchInput.focus();
            }
          } else if (action === 'seekBack') {
            setTvViewMode('library');
          } else if (action === 'seekForward') {
            setTvViewMode('categories');
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [attemptTvPlayback, handleStopTvPlayback, revealTvControls]);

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
          tvHlsFatalRetriesRef.current = 0;
          setStreamRetryCount((c) => (c > 0 ? 0 : c));
        }
        return;
      }
      if (hasMediaStartedRef.current) {
        stalledTicks += 1;
        if (stalledTicks === 3 || stalledTicks === 6) {
          if (tvHlsControllerRef.current) {
            tvHlsControllerRef.current.nudge();
          } else if (el.paused) {
            void attemptTvPlayback(el);
          }
        }
        const stallTickThreshold = isUsingMseHlsRef.current ? 13 : 8;
        if (stalledTicks >= stallTickThreshold) {
          stalledTicks = 0;
          const pos = Math.floor(
            resolveRecoveryPositionSec({
              livePosSec: tvTimeHelpersRef.current.getActualCurrentTime(),
              lastKnownPosSec: lastTvPlaybackByMediaRef.current[localMedia.id]?.posSec,
              durationSec: tvTimeHelpersRef.current.getEffectiveDuration(),
              transcodeStartSec: transcodeStartSecRef.current,
            })
          );
          if (isUsingMseHlsRef.current) {
            setMseHlsFailed(true);
          }
          if (!safeMode) {
            internalReloadingRef.current = true;
            setSafeMode(true);
            setFallbackLevel(1);
            setTranscodeStartSec(pos);
            setRetryNonce((n) => n + 1);
          } else if (streamRetryCount < 10) {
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
          if (isUsingMseHlsRef.current) {
            setMseHlsFailed(true);
          }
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
    if (tvSelectedShelf) {
      setTvSelectedShelf(null);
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

  const handleTvSelectCard = useCallback(
    (item: MediaItem, seasonNumber?: number) => {
      if (seasonNumber || isSeriesMediaItem(item)) {
        setTvDetail({
          item,
          seasonNumber: seasonNumber ?? item.seasonNumber ?? 1,
        });
        return;
      }
      startLocalTvPlayback(item, false);
    },
    [startLocalTvPlayback]
  );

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

  const seriesWatchLookup = useMemo(
    () => buildSeriesWatchLookup(catalog, progressMap),
    [catalog, progressMap]
  );
  const watchlistLookup = useMemo(() => buildWatchCollectionLookup(watchlist), [watchlist]);
  const favoritesLookup = useMemo(() => buildWatchCollectionLookup(favorites), [favorites]);

  const tvContinueWatchingItems = useMemo(
    () => buildContinueWatchingItems(catalog, progressMap, disableHistory),
    [catalog, disableHistory, progressMap]
  );

  const { catalogById, seriesEpisodesByKey } = useMemo(() => {
    const byId = new Map<string, MediaItem>();
    const episodesByKey = new Map<string, MediaItem[]>();
    for (const m of catalog) {
      byId.set(m.id, m);
      if (isSeriesCatalogEntry(m)) {
        const sKey = normalizeSeriesLookupKey(m.seriesName);
        if (sKey) {
          let list = episodesByKey.get(sKey);
          if (!list) {
            list = [];
            episodesByKey.set(sKey, list);
          }
          list.push(m);
        }
      }
    }
    return { catalogById: byId, seriesEpisodesByKey: episodesByKey };
  }, [catalog]);

  const { tvWatchlistItems, tvFavoriteItems } = useMemo(() => {
    const buildList = (entries: WatchlistEntry[], keyPrefix: string) => {
      if (!Array.isArray(entries) || entries.length === 0) return [];
      const out: Array<{
        key: string;
        item: MediaItem;
        seriesGroup?: DisplayMediaGroup;
        isWatched: boolean;
      }> = [];
      const seenKeys = new Set<string>();

      for (const entry of entries) {
        const seriesKey = normalizeSeriesLookupKey(entry.seriesName);
        if (seriesKey) {
          if (seenKeys.has(`series:${seriesKey}`)) continue;
          const episodes = seriesEpisodesByKey.get(seriesKey);
          if (!episodes || episodes.length === 0) continue;
          seenKeys.add(`series:${seriesKey}`);
          const grouped = groupCatalogSeriesForDisplay(episodes, progressMap)[0];
          if (!grouped) continue;
          out.push({
            key: `${keyPrefix}-series-${seriesKey}`,
            item: grouped.item,
            seriesGroup: grouped,
            isWatched: isSeriesItemWatchedFromLookup(seriesWatchLookup, grouped.item, progressMap),
          });
        } else {
          if (seenKeys.has(`media:${entry.mediaId}`)) continue;
          const matched = catalogById.get(entry.mediaId);
          if (!matched) continue;
          seenKeys.add(`media:${entry.mediaId}`);
          out.push({
            key: `${keyPrefix}-media-${matched.id}`,
            item: matched,
            isWatched: isWatchEntryCompleted(progressMap[matched.id], matched.durationSec),
          });
        }
      }
      return out;
    };

    return {
      tvWatchlistItems: buildList(watchlist, 'tv-wl'),
      tvFavoriteItems: buildList(favorites, 'tv-fav'),
    };
  }, [catalogById, favorites, progressMap, seriesEpisodesByKey, seriesWatchLookup, watchlist]);

  const tvSeriesGroups = useMemo(() => {
    const seriesOnly = catalog.filter((item) => isSeriesMediaItem(item));
    const canonical = groupCatalogSeriesForDisplay(seriesOnly, progressMap).sort((a, b) =>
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
  }, [catalog, progressMap, activeTvShuffleSeed]);

  const tvRawLibraryShelves = useMemo(
    () => buildLibraryShelves(catalog, progressMap, undefined, seasonalExclusions, isAdmin),
    [catalog, isAdmin, progressMap, seasonalExclusions]
  );

  const tvLibraryShelves = useMemo(
    () =>
      tvRawLibraryShelves.map((shelf) =>
        shelf.filterKind === 'source' ||
        shelf.filterKind === 'genre' ||
        shelf.filterKind === 'all-series' ||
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
    [activeTvShuffleSeed, tvRawLibraryShelves]
  );

  const tvSeasonalShelves = useMemo(
    () =>
      tvLibraryShelves.filter(
        (shelf) =>
          shelf.filterKind === 'holiday' ||
          shelf.filterKind === 'remembrance' ||
          shelf.filterKind === 'valentine' ||
          shelf.filterKind === 'halloween'
      ),
    [tvLibraryShelves]
  );

  const tvRegularLibraryShelves = useMemo(
    () =>
      tvLibraryShelves.filter(
        (shelf) =>
          shelf.filterKind !== 'holiday' &&
          shelf.filterKind !== 'remembrance' &&
          shelf.filterKind !== 'valentine' &&
          shelf.filterKind !== 'halloween'
      ),
    [tvLibraryShelves]
  );

  const INITIAL_TV_SHELVES = 5;
  const [visibleTvShelfCount, setVisibleTvShelfCount] = useState(INITIAL_TV_SHELVES);
  const tvShelfLoadSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (tvRegularLibraryShelves.length === 0) {
      setVisibleTvShelfCount(INITIAL_TV_SHELVES);
      return;
    }
    setVisibleTvShelfCount((prev) =>
      Math.max(INITIAL_TV_SHELVES, Math.min(prev, tvRegularLibraryShelves.length))
    );
  }, [tvRegularLibraryShelves.length]);

  useEffect(() => {
    if (visibleTvShelfCount >= tvRegularLibraryShelves.length) return;
    const node = tvShelfLoadSentinelRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisibleTvShelfCount(tvRegularLibraryShelves.length);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          startTransition(() => {
            setVisibleTvShelfCount((prev) =>
              Math.min(tvRegularLibraryShelves.length, prev + 4)
            );
          });
        }
      },
      { rootMargin: '360px 0px', threshold: 0 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [tvRegularLibraryShelves.length, visibleTvShelfCount]);

  const visibleTvLibraryShelves = useMemo(
    () => tvRegularLibraryShelves.slice(0, visibleTvShelfCount),
    [tvRegularLibraryShelves, visibleTvShelfCount]
  );

  const activeTvSelectedShelf = useMemo(
    () =>
      tvSelectedShelf
        ? tvLibraryShelves.find((shelf) => shelf.id === tvSelectedShelf.id) || tvSelectedShelf
        : null,
    [tvLibraryShelves, tvSelectedShelf]
  );

  useEffect(() => {
    // Pause background cover warming while playing and warm initial portrait covers
    if (localMedia) return;
    const urls: string[] = [];
    for (const shelf of tvLibraryShelves.slice(0, 4)) {
      for (const entry of shelf.entries.slice(0, 6)) {
        const u = getFastCoverUrl(entry.item.posterUrl || entry.item.backdropUrl, 'thumb');
        if (u) urls.push(u);
      }
    }
    if (urls.length > 0) {
      warmCoverUrls(urls, 20);
    }
  }, [localMedia, tvLibraryShelves]);

  const tvCategoryBuckets = useMemo(() => {
    const defs: Array<{ category: MediaCategory; label: string }> = [
      { category: 'Film', label: 'Films' },
      { category: 'Séries', label: 'Séries' },
      { category: 'Documentaire', label: 'Documentaires' },
      { category: 'Animation', label: 'Animation' },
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
      canChangeTranscode &&
      (quality === 'original' || !userChangedQualityRef.current) &&
      localMedia.mediaKind !== 'audio'
        ? pickFallbackVideoQuality(2, transcodeSettings)
        : quality;
    const activeQuality: TranscodeQuality =
      localMedia.mediaKind !== 'audio' && transcodeSettings
        ? resolveEffectiveVideoQuality(rawTvQuality, transcodeSettings)
        : rawTvQuality;

    const activeTvTracksForStream = localMedia.audioTracks?.length
      ? localMedia.audioTracks
      : probedAudioTracks;
    const defaultTvTrackIdx = getDefaultAudioTrackIndex(activeTvTracksForStream);
    const needsExplicitTvTrackIsolation =
      localMedia.mediaKind !== 'audio' &&
      activeTvTracksForStream.length > 1 &&
      (audioTrackIndex > 0 ||
        audioTrackIndex !== defaultTvTrackIdx ||
        !tvCodecCaps.isAppleWebKit);

    const params = buildTvCompatibleStreamParams({
      ticket: streamTicket,
      quality: activeQuality,
      safeMode,
      fallbackLevel,
      transcodeStartSec,
      retryNonce,
      audioTrackIndex,
      forceAudioTrackParam: needsExplicitTvTrackIsolation,
      caps: tvCodecCaps,
    });

    const needsTranscodeStream =
      safeMode ||
      fallbackLevel >= 1 ||
      activeQuality !== 'original' ||
      needsExplicitTvTrackIsolation ||
      audioTrackIndex > 0 ||
      isLikelyTvAutoTranscoded(
        {
          ...localMedia,
          audioTracks: activeTvTracksForStream,
        },
        tvCodecCaps
      );
    const activeTvStreamStartSec =
      needsTranscodeStream && transcodeStartSec > 0 ? Math.floor(transcodeStartSec) : 0;
    const transportMode = selectTvStreamTransport({
      isAppleWebKit: tvCodecCaps.isAppleWebKit,
      isAndroidOrFireTv: tvCodecCaps.isAndroidOrFireTv,
      preferDirect: tvCodecCaps.isFireTvDevice,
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
    const videoKey = `${localMedia.id}-${transportMode}-${safeMode ? 'safe' : 'auto'}-f${fallbackLevel}-q${activeQuality}-a${audioTrackIndex}-s${Math.floor(transcodeStartSec)}-r${retryNonce}`;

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
    audioTrackIndex,
    canChangeTranscode,
    fallbackLevel,
    localMedia,
    mseHlsFailed,
    probedAudioTracks,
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

  const handleTvAudioTrackChange = useCallback(
    (nextTrackIdx: number) => {
      if (!localMedia) return;
      const pos = tvTimeHelpersRef.current.getActualCurrentTime();
      internalReloadingRef.current = true;
      userChangedAudioRef.current = true;
      setFallbackLevel(0);
      setStreamRetryCount(0);
      setRetryNonce((n) => n + 1);
      setMseHlsFailed(false);
      setAudioTrackIndex(nextTrackIdx);
      setAudioMenuOpen(false);
      revealTvControls();

      const tracks = localMedia.audioTracks?.length
        ? localMedia.audioTracks
        : probedAudioTracks;
      const defaultIdx = getDefaultAudioTrackIndex(tracks);
      const needsTrackIsolation =
        localMedia.mediaKind !== 'audio' &&
        tracks.length > 1 &&
        (nextTrackIdx > 0 ||
          nextTrackIdx !== defaultIdx ||
          !tvCodecCaps.isAppleWebKit);
      const stayTranscoded =
        safeMode ||
        quality !== 'original' ||
        needsTrackIsolation ||
        nextTrackIdx > 0 ||
        isLikelyTvAutoTranscoded(
          {
            ...localMedia,
            audioTracks: tracks,
          },
          tvCodecCaps
        );
      if (!stayTranscoded) {
        pendingNativeSeekRef.current = pos;
        setTranscodeStartSec(0);
      } else {
        pendingNativeSeekRef.current = null;
        setTranscodeStartSec(Math.floor(pos));
      }

      const prefsPatch: Partial<UserPlayerPreferences> = {
        audioTrackByMediaId: { [localMedia.id]: nextTrackIdx },
      };
      const seriesKey = normalizeSeriesLookupKey(localMedia.seriesName);
      if (seriesKey) {
        prefsPatch.audioTrackBySeries = { [seriesKey]: nextTrackIdx };
      }
      const selectedTrack = tracks.find((t) => t.audioIndex === nextTrackIdx);
      const langCode = selectedTrack
        ? normalizeAudioLangCode(selectedTrack.language, selectedTrack.title || selectedTrack.label)
        : undefined;
      if (langCode) {
        prefsPatch.preferredAudioLanguage = langCode;
      }
      onUpdatePlayerPreferences?.(prefsPatch);
    },
    [
      localMedia,
      onUpdatePlayerPreferences,
      probedAudioTracks,
      quality,
      revealTvControls,
      safeMode,
      tvCodecCaps,
    ]
  );

  useEffect(() => {
    if (!localMedia || !tvStreamPlan?.useMseHls || !tvStreamPlan.streamSrc || playbackError) {
      return;
    }
    const videoEl = videoRef.current;
    if (!videoEl) return;
    return mountMseHlsPlayer({
      videoEl,
      src: tvStreamPlan.streamSrc,
      controllerRef: tvHlsControllerRef,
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
        tvHlsFatalRetriesRef.current += 1;
        if (!safeMode && tvHlsFatalRetriesRef.current === 1) {
          setSafeMode(true);
          setFallbackLevel((f) => (f < 1 ? 1 : f));
        } else if (!hasMediaStartedRef.current || tvHlsFatalRetriesRef.current >= 2) {
          setMseHlsFailed(true);
          setSafeMode(true);
          setFallbackLevel((f) => (f < 1 ? 1 : f));
        }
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
    isUsingMseHlsRef.current = useMseHls;

    const selectableTvVideoQualities = getSelectableVideoQualities(transcodeSettings);
    const qualityOptions: Array<{ id: TranscodeQuality; label: string }> =
      localMedia.mediaKind === 'audio'
        ? [
            { id: 'original', label: 'Original' },
            { id: 'audio-lossless', label: 'Lossless (FLAC)' },
            { id: 'audio-aac', label: 'AAC 320 kbps' },
            { id: 'audio-ac3', label: 'AC3 448 kbps' },
            { id: 'audio-mp3', label: 'MP3 320 kbps' },
          ]
        : selectableTvVideoQualities.map((id) => ({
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

    const availableTvAudioTracks = localMedia.audioTracks?.length
      ? localMedia.audioTracks
      : probedAudioTracks;
    const showTvAudioSelector =
      localMedia.mediaKind !== 'audio'
        ? availableTvAudioTracks.length >= 1
        : availableTvAudioTracks.length > 1;
    const defaultTvAudioTrackIdx = getDefaultAudioTrackIndex(availableTvAudioTracks);
    const activeTvAudioTrack =
      availableTvAudioTracks.find((t) => t.audioIndex === audioTrackIndex) ||
      availableTvAudioTracks[0];
    const activeTvAudioLabel = formatAudioTrackButtonLabel(
      activeTvAudioTrack,
      availableTvAudioTracks
    );
    const tvAudioMenuOptions = buildAudioTrackMenuOptions(availableTvAudioTracks);

    const showOverlayControls =
      tvControlsVisible ||
      !isPlaying ||
      qualityOpen ||
      audioMenuOpen ||
      Boolean(playbackError) ||
      needsPlaybackGesture ||
      autoplayMutedNotice;

    return (
      <div
        onMouseMove={revealTvControls}
        onTouchStart={revealTvControls}
        className="fixed inset-0 z-50 h-[100dvh] w-full bg-black text-[#F4F5F7] overflow-hidden select-none"
      >
        {/* Full-bleed edge-to-edge video canvas */}
        <div className="absolute inset-0 w-full h-full flex items-center justify-center bg-black">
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
              className="absolute top-20 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 px-4 py-2 rounded-xl playon-btn-primary text-xs font-semibold shadow-2xl cursor-pointer"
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
          <div className="relative w-full h-full flex items-center justify-center">
          <video
            key={videoKey}
            ref={videoRef}
            src={useMseHls ? undefined : streamSrc || undefined}
            data-transcode-start={activeTvStreamStartSec}
            poster={
              !hasVideoPicture
                ? getFastCoverUrl(localMedia.backdropUrl || localMedia.posterUrl, 'hero') || DARK_TV_POSTER_FALLBACK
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
              const el = videoRef.current;
              if (el && el.videoWidth > 0 && !hasVideoPictureRef.current) {
                hasVideoPictureRef.current = true;
                setHasVideoPicture(true);
              }
            }}
            onCanPlay={() => {
              internalReloadingRef.current = false;
              seekLockUntilRef.current = 0;
              hasMediaStartedRef.current = true;
              const el = videoRef.current;
              if (el && el.videoWidth > 0 && !hasVideoPictureRef.current) {
                hasVideoPictureRef.current = true;
                setHasVideoPicture(true);
              }
            }}
            onLoadedMetadata={() => {
              internalReloadingRef.current = false;
              const el = videoRef.current;
              if (!el) return;
              if (!autoplayMutedNotice) {
                el.muted = false;
                el.volume = 1;
              }
              const nativeAudioTracks = (
                el as HTMLMediaElement & {
                  audioTracks?: ArrayLike<{ enabled: boolean }>;
                }
              ).audioTracks;
              if (nativeAudioTracks && nativeAudioTracks.length > 1) {
                const targetNativeIdx =
                  audioTrackIndex >= 0 && audioTrackIndex < nativeAudioTracks.length
                    ? audioTrackIndex
                    : 0;
                for (let i = 0; i < nativeAudioTracks.length; i += 1) {
                  try {
                    nativeAudioTracks[i].enabled = i === targetNativeIdx;
                  } catch {
                    // Ignore read-only native audioTracks
                  }
                }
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
              const el = videoRef.current;
              if (hasMediaStartedRef.current || (el && el.readyState >= 2)) {
                setIsPlaying(true);
              }
            }}
            onPlaying={() => {
              internalReloadingRef.current = false;
              seekLockUntilRef.current = 0;
              hasMediaStartedRef.current = true;
              const el = videoRef.current;
              if (el && el.videoWidth > 0 && !hasVideoPictureRef.current) {
                hasVideoPictureRef.current = true;
                setHasVideoPicture(true);
              }
              userPausedRef.current = false;
              setIsPlaying(true);
            }}
            onError={(e) => {
              const err = e.currentTarget.error;
              if (err && err.code === MediaError.MEDIA_ERR_ABORTED) return;
              if (!streamSrc || isTvStoppingRef.current || internalReloadingRef.current) return;
              if (useMseHls && (!err || err.code !== MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)) {
                return;
              }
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
              } else if (streamRetryCount < 10) {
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
                if (el.videoWidth > 0 && !hasVideoPictureRef.current) {
                  hasVideoPictureRef.current = true;
                  setHasVideoPicture(true);
                }
                if (!isPlaying && !userPausedRef.current && el.readyState >= 2) {
                  setIsPlaying(true);
                }
              }
              if (Date.now() < seekLockUntilRef.current) return;
              const pos = getActualCurrentTime();
              const dur = getEffectiveDuration();
              if (!pointerScrubbingRef.current && scrubTimeRef.current === null && el.paused) {
                setCurrentTime(pos);
              }
              if (dur > 0 && durationRef.current === 0) setDuration(dur);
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
              const premature = isPrematurePlaybackStop({
                positionSec: pos,
                durationSec: dur,
                isUserStopping: isTvStoppingRef.current,
                isLiveTranscode: isLiveTranscodeRef.current,
              });
              // Guard against premature stream EOF on Fire TV WebView: resume from exact spot instead of resetting to 0
              if (premature && (!safeMode || streamRetryCount < 10 || fallbackLevel < 2)) {
                internalReloadingRef.current = true;
                if (!safeMode) {
                  setSafeMode(true);
                  setFallbackLevel(1);
                } else if (streamRetryCount < 10) {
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
              if (premature) {
                setIsPlaying(false);
                syncTvProgress(localMedia, pos, dur, true, false);
                setPlaybackError(
                  'Le flux s’est interrompu prématurément sur cet appareil TV. Appuyez sur Réessayer pour reprendre.'
                );
                return;
              }
              setIsPlaying(false);
              const finalDur = dur || Math.max(1, pos);
              flushedTvMediaIdRef.current = localMedia.id;
              syncTvProgress(localMedia, finalDur, finalDur, true, true);
              if (el) el.currentTime = el.duration || el.currentTime;
            }}
            className={`w-full h-full ${tvFillWidth ? 'object-cover' : 'object-contain'} bg-black pointer-events-none`}
          />
          <div
            aria-hidden="true"
            onContextMenu={(e) => e.preventDefault()}
            onClick={() => {
              revealTvControls();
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
            className="absolute inset-0 z-[5]"
          />
          </div>
        </div>

        {/* Floating overlay header */}
        <div
          className={`absolute top-0 inset-x-0 z-30 flex flex-wrap items-center justify-between gap-4 px-[max(1.5rem,4vw)] pt-[max(0.75rem,env(safe-area-inset-top))] pb-6 bg-gradient-to-b from-black/85 via-black/45 to-transparent transition-opacity duration-300 ${
            showOverlayControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={handleStopTvPlayback}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#171C28]/90 backdrop-blur-md text-sm font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Fiche</span>
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold truncate">{localMedia.title}</h1>
              {(() => {
                const tvPlayerSubtitle = formatPlayerSubtitle(localMedia);
                return tvPlayerSubtitle ? (
                  <p className="text-xs text-[#9AA3B2] truncate">{tvPlayerSubtitle}</p>
                ) : null;
              })()}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {localMedia.mediaKind !== 'audio' && (
              <button
                type="button"
                onClick={() => {
                  revealTvControls();
                  setTvFillWidth((prev) => {
                    const next = !prev;
                    try {
                      localStorage.setItem('playon_tv_video_fit', next ? 'cover' : 'contain');
                    } catch {
                      // Ignore storage failure
                    }
                    return next;
                  });
                }}
                title={tvFillWidth ? 'Revenir au format original' : 'Remplir toute la largeur'}
                className={`inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-medium cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none backdrop-blur-md ${
                  tvFillWidth
                    ? 'playon-btn-primary'
                    : 'bg-[#171C28]/90 border border-white/10 text-[#F4F5F7]'
                }`}
              >
                {tvFillWidth ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
                <span>{tvFillWidth ? 'Format original' : 'Pleine largeur'}</span>
              </button>
            )}

            {showTvAudioSelector && (
              <div ref={tvAudioMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    revealTvControls();
                    setQualityOpen(false);
                    setAudioMenuOpen((v) => !v);
                  }}
                  aria-haspopup="menu"
                  aria-expanded={audioMenuOpen}
                  title="Piste audio"
                  className={`inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-medium cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none backdrop-blur-md ${
                    audioMenuOpen || audioTrackIndex !== defaultTvAudioTrackIdx
                      ? 'playon-btn-primary'
                      : 'bg-[#171C28]/90 border border-white/10 text-[#F4F5F7]'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" />
                  <span>{activeTvAudioLabel}</span>
                </button>

                {audioMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Sélection de la piste audio"
                    className="absolute right-0 top-full mt-2 w-64 max-h-72 overflow-y-auto rounded-2xl bg-[#11151E]/95 backdrop-blur-xl border border-white/15 shadow-2xl p-2 z-40 space-y-1"
                  >
                    <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#9AA3B2]">
                      Piste audio
                    </p>
                    {tvAudioMenuOptions.map((opt) => {
                      const active =
                        opt.available &&
                        typeof opt.audioIndex === 'number' &&
                        audioTrackIndex === opt.audioIndex;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          disabled={!opt.available}
                          aria-disabled={!opt.available}
                          onClick={() => {
                            if (!opt.available || typeof opt.audioIndex !== 'number') return;
                            handleTvAudioTrackChange(opt.audioIndex);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left text-xs focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none transition-colors ${
                            !opt.available
                              ? 'opacity-45 cursor-not-allowed text-[#9AA3B2]'
                              : active
                                ? 'cursor-pointer playon-btn-primary font-semibold'
                                : 'cursor-pointer text-[#F4F5F7] hover:bg-white/10'
                          }`}
                        >
                          <span className="min-w-0">
                            <span className={`block truncate ${!opt.available ? 'line-through' : ''}`}>
                              {opt.primary}
                            </span>
                            {opt.detail && (
                              <span className="block text-[10px] opacity-75 truncate">
                                {opt.detail}
                              </span>
                            )}
                          </span>
                          {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                revealTvControls();
                setAudioMenuOpen(false);
                setQualityOpen((v) => !v);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-medium cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none backdrop-blur-md ${
                qualityOpen || activeQuality !== 'original' || safeMode
                  ? 'playon-btn-primary'
                  : 'bg-[#171C28]/90 border border-white/10 text-[#F4F5F7]'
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
          </div>
        </div>

        {/* Floating overlay bottom transport & quality/error area */}
        <div
          className={`absolute bottom-0 inset-x-0 z-30 flex flex-col items-center gap-3 px-[max(1rem,4vw)] pb-[max(1rem,env(safe-area-inset-bottom))] pt-10 bg-gradient-to-t from-black/90 via-black/55 to-transparent transition-opacity duration-300 ${
            showOverlayControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {qualityOpen && (
            <div className="w-full max-w-4xl p-3 rounded-2xl bg-[#11151E]/95 backdrop-blur-md border border-white/10 flex flex-wrap items-center gap-2">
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
                      !selectableTvVideoQualities.includes(opt.id)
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
                      audioTrackIndex > 0 ||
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
                        opt.id === 'audio-ac3' ||
                        opt.id === 'audio-mp3'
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
                      audioTrackIndex > 0 ||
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
                onClick={handlePreviousTvMedia}
                aria-label={
                  previousPlaylistItem
                    ? `Précédent : ${previousPlaylistItem.title}`
                    : 'Revenir au début'
                }
                title={previousPlaylistItem ? previousPlaylistItem.title : 'Revenir au début'}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <SkipBack className="w-4 h-4" />
                <span>Reculer</span>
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
                onClick={handleNextTvMedia}
                disabled={!nextPlaylistItem}
                aria-label={
                  nextPlaylistItem
                    ? `Suivant : ${nextPlaylistItem.title}`
                    : 'Aucun média suivant'
                }
                title={nextPlaylistItem ? nextPlaylistItem.title : 'Aucun média suivant'}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span>Suivant</span>
                <SkipForward className="w-4 h-4" />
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
            <div className="mx-auto max-w-md p-4 rounded-2xl bg-[#11151E]/95 border border-[#EF4444]/40 text-center space-y-3">
              <AlertTriangle className="w-6 h-6 text-[#EF4444] mx-auto" />
              <p className="text-xs text-[#F4F5F7]">{playbackError}</p>
              <button
                type="button"
                onClick={() => {
                  const resumeAt = Math.floor(
                    resolveRecoveryPositionSec({
                      livePosSec: getActualCurrentTime(),
                      lastKnownPosSec: lastTvPlaybackByMediaRef.current[localMedia.id]?.posSec,
                      durationSec: getEffectiveDuration(),
                      transcodeStartSec,
                    })
                  );
                  userPausedRef.current = false;
                  setStreamRetryCount(0);
                  tvHlsFatalRetriesRef.current = 0;
                  setTranscodeStartSec(resumeAt);
                  setRetryNonce((n) => n + 1);
                  setPlaybackError('');
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl playon-btn-primary text-xs font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Réessayer</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // TV Movie / Series Season Detail View (shown after pressing Stop in TV mode)
  if (tvDetail) {
    const detailIsSeries = isSeriesMediaItem(tvDetail.item);
    const contentFollowKey = detailIsSeries ? getContentFollowKey(tvDetail.item) : null;
    const isFollowing = Boolean(
      contentFollowKey && followedContentKeys?.has(contentFollowKey)
    );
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
              {tvDetail.item.mediaKind === 'audio' && (
                <p className="text-xs font-mono text-[#FDBA74] uppercase">
                  {tvDetail.item.category} · {tvDetail.item.year} · {tvDetail.item.resolution}
                </p>
              )}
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
                  const inWl = isMediaInCollectionLookup(watchlistLookup, tvDetail.item, detailIsSeries) ||
                    isMediaInWatchlist(watchlist, tvDetail.item, detailIsSeries);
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
                {onToggleFavorite && (() => {
                  const inFav = isMediaInCollectionLookup(favoritesLookup, tvDetail.item, detailIsSeries);
                  return (
                    <button
                      type="button"
                      onClick={() => onToggleFavorite(tvDetail.item, detailIsSeries)}
                      className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl border text-sm font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                        inFav
                          ? 'bg-[#FB7185] border-[#FECDD3] text-white'
                          : 'bg-[#171C28] border-white/15 text-[#F4F5F7] hover:border-[#FB7185]'
                      }`}
                    >
                      <FavoriteHeartIcon active={inFav} className="w-4 h-4" />
                      <span>{inFav ? 'Dans vos Favoris' : 'Favoris'}</span>
                    </button>
                  );
                })()}
                {detailIsSeries && onToggleFollow && contentFollowKey && (
                  <button
                    type="button"
                    onClick={() => onToggleFollow(tvDetail.item)}
                    aria-label={
                      isFollowing
                        ? `Ne plus suivre ${title}`
                        : `Suivre ${title} et recevoir les nouveautés`
                    }
                    title={
                      isFollowing
                        ? 'Notifications activées pour cette série'
                        : 'Suivre cette série et recevoir ses nouveautés'
                    }
                    className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl border text-sm font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                      isFollowing
                        ? 'bg-[#FB923C] border-[#FDBA74] text-[#090B10]'
                        : 'bg-[#171C28] border-white/15 text-[#F4F5F7] hover:border-[#FB923C]'
                    }`}
                  >
                    {isFollowing ? (
                      <BellRing className="w-4 h-4" />
                    ) : (
                      <Bell className="w-4 h-4" />
                    )}
                    <span>{isFollowing ? 'Série suivie' : 'Suivre la série'}</span>
                  </button>
                )}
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
            {canUseWatchParty && (
              <button
                type="button"
                onClick={() => {
                  setPartyError('');
                  setWatchPartyPanelOpen(true);
                }}
                aria-label={watchParty ? 'Ouvrir le Watch Party actif' : 'Ouvrir Watch Party'}
                className={`inline-flex items-center gap-2 px-4 py-3 rounded-xl border text-sm font-medium focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                  watchParty
                    ? 'bg-[#22C55E]/15 border-[#22C55E]/45 text-[#86EFAC]'
                    : 'bg-[#171C28] border-white/10 text-[#F4F5F7] hover:border-[#FB923C]/55'
                }`}
              >
                <Users className="w-4 h-4" />
                <span>{watchParty ? 'Watch Party actif' : 'Watch Party'}</span>
              </button>
            )}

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
                        : `v${updateStatus?.currentVersion || '1.1.225'}`}
                  </span>
                </button>
              );
            })()}

            {onSwitchProfile && (
              <button
                type="button"
                data-tv-no-square-outline="true"
                onClick={onSwitchProfile}
                title="Changer de profil utilisateur"
                className="inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 focus:outline-none focus-visible:outline-none focus:border-white/30 focus-visible:border-white/30 cursor-pointer"
              >
                <ProfileAvatar
                  name={activeProfile?.name}
                  username={activeProfile?.username || activeProfile?.linkedUsername}
                  avatarColor={activeProfile?.avatarColor}
                  avatarUrl={activeProfile?.avatarUrl}
                  className="w-7 h-7 text-xs"
                />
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

        {watchPartyPanelOpen && canUseWatchParty && (
          <div
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !partyBusy) {
                setWatchPartyPanelOpen(false);
              }
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="tv-watch-party-title"
              className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-2xl border border-white/10 bg-[#11151E] p-5 sm:p-7 shadow-2xl space-y-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-[#FDBA74]">
                    <Users className="w-5 h-5" />
                    <h2 id="tv-watch-party-title" className="text-xl font-bold text-[#F4F5F7]">
                      Watch Party
                    </h2>
                  </div>
                  <p className="mt-1 text-sm text-[#9AA3B2]">
                    Regardez un film ou une série en synchronisation avec vos invités.
                  </p>
                  <p className="mt-1 text-xs text-[#9AA3B2]">
                    Compte : <span className="font-medium text-[#F4F5F7]">{partyAccountName}</span>
                  </p>
                </div>
                <button
                  type="button"
                  autoFocus
                  disabled={partyBusy}
                  onClick={() => setWatchPartyPanelOpen(false)}
                  aria-label="Fermer Watch Party"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg p-2 text-[#9AA3B2] hover:bg-white/5 hover:text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] disabled:opacity-50"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {watchParty ? (
                <div className="space-y-4 rounded-xl border border-[#22C55E]/30 bg-[#090B10] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#F4F5F7]">
                        {watchParty.roomName || 'Salon actif'}
                      </p>
                      <p className="mt-1 text-xs text-[#9AA3B2]">
                        {watchPartyConnection === 'connected'
                          ? 'Connecté'
                          : watchPartyConnection === 'reconnecting'
                            ? 'Reconnexion…'
                            : watchPartyConnection === 'disconnected'
                              ? 'Déconnecté'
                              : 'Salon prêt'}
                        {' · '}
                        {watchParty.participants.length} participant
                        {watchParty.participants.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(watchParty.roomCode.replace(/^LS-/, ''))
                          .then(() => setPartyCodeCopied(true))
                          .catch(() => setPartyCodeCopied(false));
                      }}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/10 bg-[#171C28] px-3 py-2 font-mono text-sm tabular-nums text-[#FDBA74] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C]"
                    >
                      <span>Code : {watchParty.roomCode.replace(/^LS-/, '')}</span>
                      {partyCodeCopied ? (
                        <Check className="h-4 w-4 text-[#22C55E]" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  <p className="text-xs text-[#D1D5DB]">
                    {watchParty.participants.map((participant) => participant.name).join(' · ')}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {watchParty.mediaId && onOpenPartyMedia && (() => {
                      const partyMedia = catalog.find((item) => item.id === watchParty.mediaId);
                      return partyMedia ? (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenPartyMedia(partyMedia);
                            setWatchPartyPanelOpen(false);
                          }}
                          className="min-h-[44px] rounded-xl playon-btn-primary px-4 py-2.5 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-[#FB923C]"
                        >
                          Ouvrir le lecteur synchronisé
                        </button>
                      ) : null;
                    })()}
                    {onLeaveWatchParty && (
                      <button
                        type="button"
                        disabled={partyBusy}
                        onClick={() => {
                          onLeaveWatchParty();
                          setPartyError('');
                        }}
                        className="min-h-[44px] rounded-xl border border-white/10 bg-[#171C28] px-4 py-2.5 text-sm text-[#EF4444] hover:border-[#EF4444]/50 focus-visible:ring-2 focus-visible:ring-[#FB923C]"
                      >
                        Quitter le salon
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid gap-4 md:grid-cols-[1.45fr_1fr]">
                  <form
                    className="space-y-3 rounded-xl border border-white/[0.08] bg-[#090B10] p-4"
                    onSubmit={async (event) => {
                      event.preventDefault();
                      if (!resolvedPartyMedia || !onCreateWatchParty || partyBusy) {
                        setPartyError('Aucun film ou épisode vidéo disponible.');
                        return;
                      }
                      const codeCheck = validateCustomPartyCode(partyCustomCode);
                      if (!codeCheck.ok) {
                        setPartyError(codeCheck.error);
                        return;
                      }
                      setPartyBusy(true);
                      setPartyError('');
                      try {
                        await onCreateWatchParty({
                          userName: partyAccountName,
                          roomName: `Salon de ${partyAccountName}`,
                          mediaId: resolvedPartyMedia.id,
                          customCode: codeCheck.customCode,
                          autoPlayNextEpisode: true,
                        });
                        onOpenPartyMedia?.(resolvedPartyMedia);
                        setWatchPartyPanelOpen(false);
                      } catch (error) {
                        setPartyError(
                          error instanceof Error ? error.message : 'Impossible de créer le salon.'
                        );
                      } finally {
                        setPartyBusy(false);
                      }
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#F4F5F7]">Créer un salon</h3>
                      <span className="text-xs text-[#9AA3B2]">Salon de {partyAccountName}</span>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-xs text-[#9AA3B2]">
                        Code à 4 chiffres (optionnel)
                      </span>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={partyCustomCode}
                        onChange={(event) => {
                          setPartyCustomCode(sanitizePartyCustomCodeInput(event.target.value));
                          if (partyError) setPartyError('');
                        }}
                        placeholder="Auto ou ex. 4821"
                        aria-label="Code personnalisé à 4 chiffres"
                        className="min-h-[44px] w-full rounded-lg border border-white/10 bg-[#11151E] px-3 py-2 font-mono text-sm tabular-nums tracking-wider text-[#F4F5F7] placeholder:font-sans placeholder:tracking-normal placeholder:text-[#6B7280] outline-none focus:border-[#FB923C]"
                      />
                    </label>

                    <div className="space-y-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9AA3B2]" />
                        <input
                          type="text"
                          value={partyMediaSearch}
                          onChange={(event) => setPartyMediaSearch(event.target.value)}
                          placeholder="Rechercher un film ou une série…"
                          aria-label="Rechercher un film ou une série"
                          className="min-h-[44px] w-full rounded-lg border border-white/10 bg-[#11151E] py-2 pl-9 pr-10 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] outline-none focus:border-[#FB923C]"
                        />
                        {partyMediaSearch && (
                          <button
                            type="button"
                            onClick={() => setPartyMediaSearch('')}
                            aria-label="Effacer la recherche"
                            className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-[#9AA3B2] hover:bg-white/5 hover:text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C]"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>

                      <div
                        className="max-h-56 space-y-1.5 overflow-y-auto pr-1"
                        role="listbox"
                        aria-label="Films et séries disponibles"
                      >
                        {filteredPartyEntries.length === 0 ? (
                          <p className="rounded-lg border border-white/10 bg-[#11151E] px-3 py-4 text-center text-xs text-[#9AA3B2]">
                            Aucun film ou série ne correspond à « {partyMediaSearch} ».
                          </p>
                        ) : (
                          filteredPartyEntries.map((entry) => {
                            const isSelected = entry.key === partySelectedKey;
                            return (
                              <button
                                key={entry.key}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                onClick={() => {
                                  setPartyError('');
                                  setPartySelectedKey(entry.key);
                                  if (entry.kind === 'series') {
                                    if (entry.seasons.length === 1) {
                                      const onlySeason = entry.seasons[0] ?? 1;
                                      setPartySeason(onlySeason);
                                      const firstEp =
                                        entry.episodes.find(
                                          (ep) => (ep.seasonNumber || 1) === onlySeason
                                        ) || entry.episodes[0];
                                      setPartyEpisodeId(firstEp?.id || '');
                                    } else {
                                      setPartySeason(null);
                                      setPartyEpisodeId('');
                                    }
                                  } else {
                                    setPartySeason(null);
                                    setPartyEpisodeId(entry.item.id);
                                  }
                                }}
                                className={`flex min-h-[60px] w-full items-center gap-3 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                                  isSelected
                                    ? 'border-[#FB923C] bg-[#FB923C]/12'
                                    : 'border-white/[0.08] bg-[#11151E] hover:border-white/20'
                                }`}
                              >
                                <div className="relative flex aspect-[2/3] w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-gradient-to-br from-[#1B2232] to-[#0D1119] text-[#9AA3B2]">
                                  {entry.kind === 'series' ? (
                                    <Tv className="h-4 w-4" />
                                  ) : (
                                    <Film className="h-4 w-4" />
                                  )}
                                  {entry.coverUrl && (
                                    <img
                                      src={entry.coverUrl}
                                      alt=""
                                      loading="lazy"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      className="absolute inset-0 h-full w-full object-cover"
                                      onError={(event) => {
                                        event.currentTarget.style.display = 'none';
                                      }}
                                    />
                                  )}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-medium text-[#F4F5F7]">
                                    {entry.title}
                                  </p>
                                  <p className="truncate text-xs text-[#9AA3B2]">
                                    {entry.subtitle}
                                  </p>
                                </div>
                                {isSelected && (
                                  <Check className="h-4 w-4 shrink-0 text-[#FDBA74]" />
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {selectedPartyEntry?.kind === 'series' && (
                      <div className="space-y-3 rounded-xl border border-[#FB923C]/30 bg-[#11151E]/80 p-3">
                        <div className="space-y-1.5">
                          <span className="block text-xs font-medium text-[#D1D5DB]">
                            1. Choisir la saison
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedPartyEntry.seasons.map((seasonNum) => {
                              const activeSeason = partySeason === seasonNum;
                              return (
                                <button
                                  key={seasonNum}
                                  type="button"
                                  onClick={() => {
                                    setPartyError('');
                                    setPartySeason(seasonNum);
                                    const firstEp =
                                      selectedPartyEntry.episodes.find(
                                        (ep) => (ep.seasonNumber || 1) === seasonNum
                                      ) || selectedPartyEntry.episodes[0];
                                    setPartyEpisodeId(firstEp?.id || '');
                                  }}
                                  className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:ring-2 focus-visible:ring-[#FB923C] ${
                                    activeSeason
                                      ? 'playon-btn-primary'
                                      : 'border border-white/15 bg-[#090B10] text-[#D1D5DB] hover:border-[#FB923C]/60'
                                  }`}
                                >
                                  Saison {seasonNum}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {partySeason !== null && (
                          <div className="space-y-1.5">
                            <span className="block text-xs font-medium text-[#D1D5DB]">
                              2. Choisir l’épisode (Saison {partySeason})
                            </span>
                            <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                              {selectedPartySeasonEpisodes.map((ep) => {
                                const activeEp = resolvedPartyMedia?.id === ep.id;
                                const epCover = getPartyItemCoverUrl(
                                  ep,
                                  selectedPartyEntry.coverUrl
                                );
                                return (
                                  <button
                                    key={ep.id}
                                    type="button"
                                    onClick={() => setPartyEpisodeId(ep.id)}
                                    className={`flex min-h-[48px] w-full items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                                      activeEp
                                        ? 'border-[#FB923C] bg-[#FB923C]/12'
                                        : 'border-white/[0.08] bg-[#090B10] hover:border-white/20'
                                    }`}
                                  >
                                    <div className="relative flex aspect-[2/3] w-8 shrink-0 items-center justify-center overflow-hidden rounded bg-[#171C28] text-[#9AA3B2]">
                                      <Tv className="h-3.5 w-3.5" />
                                      {epCover && (
                                        <img
                                          src={epCover}
                                          alt=""
                                          loading="lazy"
                                          decoding="async"
                                          referrerPolicy="no-referrer"
                                          className="absolute inset-0 h-full w-full object-cover"
                                          onError={(event) => {
                                            event.currentTarget.style.display = 'none';
                                          }}
                                        />
                                      )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-xs font-medium text-[#F4F5F7]">
                                        {ep.episodeNumber
                                          ? `Ép. ${String(ep.episodeNumber).padStart(2, '0')} · `
                                          : ''}
                                        {ep.title}
                                      </p>
                                      {ep.durationSec > 0 && (
                                        <p className="text-[11px] text-[#9AA3B2]">
                                          {formatDuration(ep.durationSec)}
                                        </p>
                                      )}
                                    </div>
                                    {activeEp && (
                                      <Check className="h-4 w-4 shrink-0 text-[#FDBA74]" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={partyBusy || !onCreateWatchParty || !resolvedPartyMedia}
                      className="min-h-[44px] w-full rounded-lg playon-btn-primary px-3 py-2.5 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-[#FB923C] disabled:opacity-50"
                    >
                      {partyBusy ? 'Création…' : 'Créer et regarder'}
                    </button>
                  </form>

                  <form
                    className="flex flex-col justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#090B10] p-4"
                    onSubmit={async (event) => {
                      event.preventDefault();
                      if (!partyRoomCode.trim() || !onJoinWatchParty || partyBusy) {
                        setPartyError('Saisissez le code du salon.');
                        return;
                      }
                      setPartyBusy(true);
                      setPartyError('');
                      try {
                        await onJoinWatchParty(
                          partyRoomCode.trim().toUpperCase(),
                          partyAccountName
                        );
                        setWatchPartyPanelOpen(false);
                      } catch (error) {
                        setPartyError(
                          error instanceof Error ? error.message : 'Impossible de rejoindre le salon.'
                        );
                      } finally {
                        setPartyBusy(false);
                      }
                    }}
                  >
                    <div className="space-y-3">
                      <h3 className="text-sm font-semibold text-[#F4F5F7]">Rejoindre un salon</h3>
                      <label className="block space-y-1">
                        <span className="text-xs text-[#9AA3B2]">Code du salon</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={partyRoomCode}
                          maxLength={7}
                          onChange={(event) => setPartyRoomCode(event.target.value.toUpperCase())}
                          placeholder="Code à 4 chiffres"
                          aria-label="Code Watch Party"
                          className="min-h-[44px] w-full rounded-lg border border-white/10 bg-[#11151E] px-3 py-2 font-mono text-sm tabular-nums text-[#F4F5F7] outline-none focus:border-[#FB923C]"
                        />
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={partyBusy || !onJoinWatchParty}
                      className="min-h-[44px] w-full rounded-lg border border-white/15 bg-[#171C28] px-3 py-2.5 text-sm font-semibold text-[#F4F5F7] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] disabled:opacity-50"
                    >
                      {partyBusy ? 'Connexion…' : 'Rejoindre'}
                    </button>
                  </form>
                </div>
              )}

              {partyError && (
                <p role="alert" className="rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-2 text-sm text-[#FCA5A5]">
                  {partyError}
                </p>
              )}
            </section>
          </div>
        )}

        {/* D-Pad Navigable Organized Media Catalog */}
        {catalog.length === 0 ? (
          <section className="space-y-4">
            <div className="rounded-2xl bg-[#11151E] border border-white/10 p-10 text-center text-sm text-[#9AA3B2]">
              Aucun média disponible pour le moment.
            </div>
          </section>
        ) : (
          <div className="space-y-8 sm:space-y-10">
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
                      <h2 className="text-[17px] sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-baseline gap-2.5">
                        <span>{bucket.label}</span>
                        <span className="text-xs font-mono text-[#FDBA74] tabular-nums">
                          {bucket.groups.length}
                        </span>
                      </h2>
                      {(() => {
                        const catKey = `cat:${bucket.category}`;
                        const catLimit = getCategoryLimit(catKey);
                        const visibleGroups = bucket.groups.slice(0, catLimit);
                        const hasMore = bucket.groups.length > visibleGroups.length;
                        return (
                          <>
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[1800px]:grid-cols-8 gap-4 sm:gap-5">
                              {visibleGroups.map((grp, idx) => {
                                const item = grp.item;
                                const isWatched = grp.isGroupedSeries
                                  ? isSeriesItemWatchedFromLookup(seriesWatchLookup, item, progressMap)
                                  : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                                return (
                                  <MediaPosterCard
                                    key={`tv-c-${bucket.category}-${item.id}`}
                                    item={item}
                                    fluidWidth
                                    inVault={false}
                                    savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                                    durationSec={progressMap[item.id]?.durationSec || 0}
                                    isWatched={isWatched}
                                    inWatchlist={isMediaInCollectionLookup(
                                      watchlistLookup,
                                      item,
                                      grp.isGroupedSeries
                                    )}
                                    isFavorite={isMediaInCollectionLookup(
                                      favoritesLookup,
                                      item,
                                      grp.isGroupedSeries
                                    )}
                                    priority={idx < 8}
                                    seriesGroup={grp.isGroupedSeries ? grp : undefined}
                                    actionAsSeriesGroup={grp.isGroupedSeries}
                                    tvNavigation
                                    onSelectItem={handleTvSelectCard}
                                    onToggleWatchedItem={onToggleWatched}
                                    onToggleWatchlistItem={onToggleWatchlist}
                                    onToggleFavoriteItem={onToggleFavorite}
                                  />
                                );
                              })}
                            </div>
                            {(hasMore || catLimit > TV_CATEGORY_PAGE_SIZE) && (
                              <div className="flex flex-wrap items-center gap-3 pt-2">
                                {hasMore && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      expandCategoryLimit(catKey, catLimit + TV_CATEGORY_PAGE_SIZE)
                                    }
                                    className="px-5 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs font-semibold text-[#FDBA74] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                                  >
                                    Afficher +{Math.min(TV_CATEGORY_PAGE_SIZE, bucket.groups.length - visibleGroups.length)} ({bucket.groups.length - visibleGroups.length} restants)
                                  </button>
                                )}
                                {catLimit > TV_CATEGORY_PAGE_SIZE && (
                                  <button
                                    type="button"
                                    onClick={() => expandCategoryLimit(catKey, TV_CATEGORY_PAGE_SIZE)}
                                    className="px-4 py-2.5 rounded-xl bg-[#11151E] border border-white/10 text-xs font-medium text-[#9AA3B2] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                                  >
                                    Réduire ({TV_CATEGORY_PAGE_SIZE})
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
            ) : activeTvSelectedShelf ? (
              (() => {
                const canManageActiveTheme = Boolean(
                  isAdmin &&
                    onToggleSeasonalExclusion &&
                    isSeasonalThemeShelfId(activeTvSelectedShelf.id)
                );
                const activeShelfExcludedItems = canManageActiveTheme
                  ? (seasonalExclusions[activeTvSelectedShelf.id] || [])
                      .map((id) => catalogById.get(id))
                      .filter((m): m is MediaItem => Boolean(m))
                  : [];
                const isActiveExcludedOpen =
                  tvExpandedExcludedShelfId === activeTvSelectedShelf.id;
                return (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setTvSelectedShelf(null)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Retour à la bibliothèque</span>
                  </button>
                  <div className="flex items-center flex-wrap gap-3">
                    {canManageActiveTheme && activeShelfExcludedItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setTvExpandedExcludedShelfId((prev) =>
                            prev === activeTvSelectedShelf.id ? null : activeTvSelectedShelf.id
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#171C28] px-3 py-2 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Retirés du thème ({activeShelfExcludedItems.length})</span>
                      </button>
                    )}
                    <div className="flex items-baseline gap-2.5">
                      <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F4F5F7]">
                        {activeTvSelectedShelf.title}
                      </h2>
                      <span className="text-xs font-mono text-[#FDBA74] tabular-nums">
                        {activeTvSelectedShelf.entries.length}
                      </span>
                    </div>
                  </div>
                </div>

                {canManageActiveTheme &&
                  isActiveExcludedOpen &&
                  activeShelfExcludedItems.length > 0 && (
                    <div className="rounded-xl border border-white/15 bg-[#121622] p-3.5 space-y-2">
                      <p className="text-xs text-[#9AA3B2]">
                        Masqués uniquement dans ce dossier thème (les fichiers sources restent intacts).
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {activeShelfExcludedItems.map((exItem) => {
                          const exLabel = isSeriesCatalogEntry(exItem)
                            ? exItem.seriesName || extractSeriesBaseName(exItem) || exItem.title
                            : exItem.title;
                          return (
                            <button
                              key={`tv-restore-full-${activeTvSelectedShelf.id}-${exItem.id}`}
                              type="button"
                              onClick={() =>
                                onToggleSeasonalExclusion?.(
                                  activeTvSelectedShelf.id,
                                  exItem.id,
                                  false
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#1B2130] px-3 py-1.5 text-xs text-[#F4F5F7] hover:border-[#22C55E] hover:text-[#86EFAC] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                              <span>{exLabel}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[1800px]:grid-cols-8 gap-4 sm:gap-5">
                  {activeTvSelectedShelf.entries.map((entry, idx) => {
                    const { item, seriesGroup, seasonNumber, seasonEpisodeCount } = entry;
                    const isSeasonEntry = Boolean(seasonNumber && seasonNumber > 0);
                    const isGroupedSeries = Boolean(seriesGroup?.isGroupedSeries);
                    const isSeriesAction = isGroupedSeries || isSeasonEntry;
                    const isWatched = isSeasonEntry
                      ? isSeriesSeasonWatchedFromLookup(
                          seriesWatchLookup,
                          item,
                          seasonNumber!,
                          progressMap
                        )
                      : isGroupedSeries
                        ? isSeriesItemWatchedFromLookup(seriesWatchLookup, item, progressMap)
                        : isWatchEntryCompleted(progressMap[item.id], item.durationSec);

                    return (
                      <MediaPosterCard
                        key={`tv-shelf-full-${activeTvSelectedShelf.id}-${entry.key}`}
                        item={item}
                        fluidWidth
                        inVault={false}
                        savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                        durationSec={progressMap[item.id]?.durationSec || 0}
                        isWatched={isWatched}
                        inWatchlist={isMediaInCollectionLookup(
                          watchlistLookup,
                          item,
                          isSeriesAction
                        )}
                        isFavorite={isMediaInCollectionLookup(
                          favoritesLookup,
                          item,
                          isSeriesAction
                        )}
                        priority={idx < 8}
                        seriesGroup={seriesGroup}
                        actionAsSeriesGroup={isSeriesAction}
                        seasonSpotlight={
                          isSeasonEntry
                            ? {
                                seasonNumber: seasonNumber!,
                                episodeCount: seasonEpisodeCount || 1,
                              }
                            : undefined
                        }
                        tvNavigation
                        onSelectItem={handleTvSelectCard}
                        onToggleWatchedItem={onToggleWatched}
                        onToggleWatchlistItem={onToggleWatchlist}
                        onToggleFavoriteItem={onToggleFavorite}
                        onExcludeFromTheme={
                          canManageActiveTheme
                            ? (targetItem) =>
                                onToggleSeasonalExclusion?.(
                                  activeTvSelectedShelf.id,
                                  targetItem.id,
                                  true
                                )
                            : undefined
                        }
                      />
                    );
                  })}
                </div>
              </div>
                );
              })()
            ) : (
              <div className="space-y-7 sm:space-y-10">
                {/* Continuer à écouter */}
                {tvContinueWatchingItems.length > 0 && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[17px] sm:text-xl font-bold tracking-tight text-[#F4F5F7] truncate">
                        Continuer à écouter
                        {activeProfile?.username || activeProfile?.linkedUsername || activeProfile?.name
                          ? ` · ${activeProfile?.username || activeProfile?.linkedUsername || activeProfile?.name}`
                          : ''}
                      </h2>
                    </div>

                    <ProgressiveShelfRow
                      items={tvContinueWatchingItems.slice(0, 140)}
                      label="Continuer à écouter"
                      getPreloadUrl={({ item }) =>
                        getFastCoverUrl(item.posterUrl || item.backdropUrl, 'thumb')
                      }
                      renderItem={({ item, isUpNextEpisode, progressPercent }, idx) => {
                        const pct = progressPercent;
                        const coverSrc = item.posterUrl || item.backdropUrl;
                        const episodeLabel = formatSeasonEpisodeOnly(item);
                        const displayName = item.seriesName?.trim() || item.title;
                        const subtitleLabel = isUpNextEpisode
                          ? episodeLabel
                            ? `${episodeLabel} · À suivre`
                            : 'À suivre'
                          : episodeLabel;

                        return (
                          <div
                            key={`tv-continue-${item.id}`}
                            className="group/card relative w-[calc((100%-1rem)/2)] sm:w-48 md:w-56 shrink-0 snap-start space-y-1.5"
                          >
                            <div className="relative aspect-[2/3] w-full rounded-md sm:rounded-xl overflow-hidden bg-[#151923] border border-white/[0.06] group-hover/card:border-[#FB923C]/55 transition-colors shadow-md">
                              <button
                                type="button"
                                onClick={() => startLocalTvPlayback(item, false)}
                                aria-label={
                                  isUpNextEpisode
                                    ? `Regarder ${displayName}${episodeLabel ? ` (${episodeLabel})` : ''}`
                                    : `Reprendre ${displayName}`
                                }
                                className="block w-full h-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FB923C]"
                              >
                                {coverSrc ? (
                                  <img
                                    src={getFastCoverUrl(coverSrc, 'thumb')}
                                    alt={item.title}
                                    width={360}
                                    height={540}
                                    referrerPolicy="no-referrer"
                                    loading={idx < 5 ? 'eager' : 'lazy'}
                                    decoding="async"
                                    className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                                  />
                                ) : (
                                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                                    {item.mediaKind === 'audio' ? (
                                      <Music className="w-8 h-8 text-[#FB923C]" />
                                    ) : (
                                      <Film className="w-8 h-8 text-[#FB923C]" />
                                    )}
                                    <span className="text-[11px] text-[#9AA3B2] text-center line-clamp-2">
                                      {item.title}
                                    </span>
                                  </div>
                                )}

                                <div className="pointer-events-none hidden sm:flex absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 transition-opacity items-center justify-center">
                                  <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center">
                                    <Play className="w-5 h-5 fill-current ml-0.5" />
                                  </span>
                                </div>

                                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/60">
                                  <div className="h-full w-full bg-white/20">
                                    <div className="h-full playon-gradient-bar" style={{ width: `${pct}%` }} />
                                  </div>
                                </div>
                              </button>
                            </div>

                            <div className="w-full text-left px-0.5 space-y-0.5">
                              <p className="text-[13px] sm:text-sm font-medium sm:font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors leading-tight">
                                {displayName}
                              </p>
                              {subtitleLabel && (
                                <p className="text-[11px] sm:text-xs text-[#9AA3B2] tabular-nums truncate leading-tight">
                                  {subtitleLabel}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      }}
                    />
                  </section>
                )}

                {/* Favoris */}
                {tvFavoriteItems.length > 0 && (
                  <section className="space-y-3 rounded-2xl border border-[#FB7185]/20 bg-gradient-to-br from-[#1C141D] via-[#11151E] to-[#0C1018] p-3.5 sm:p-5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#FB7185]/35 bg-[#FB7185]/15 text-[#FB7185]">
                        <FavoriteHeartIcon active={true} className="w-4 h-4" />
                      </span>
                      <h2 className="text-[17px] sm:text-xl font-bold tracking-tight text-[#F4F5F7] truncate">
                        Favoris
                        {activeProfile?.username || activeProfile?.linkedUsername || activeProfile?.name
                          ? ` · ${activeProfile?.username || activeProfile?.linkedUsername || activeProfile?.name}`
                          : ''}
                      </h2>
                    </div>

                    <ProgressiveShelfRow
                      items={tvFavoriteItems}
                      label="Favoris"
                      getPreloadUrl={({ item }) =>
                        getFastCoverUrl(item.posterUrl || item.backdropUrl, 'thumb')
                      }
                      renderItem={({ key, item, seriesGroup, isWatched }, idx) => (
                        <MediaPosterCard
                          key={key}
                          item={item}
                          inVault={false}
                          savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                          durationSec={progressMap[item.id]?.durationSec || 0}
                          isWatched={isWatched}
                          inWatchlist={isMediaInCollectionLookup(
                            watchlistLookup,
                            item,
                            Boolean(seriesGroup?.isGroupedSeries)
                          )}
                          isFavorite={true}
                          priority={idx < 5}
                          seriesGroup={seriesGroup}
                          actionAsSeriesGroup={Boolean(seriesGroup?.isGroupedSeries)}
                          tvNavigation
                          onSelectItem={handleTvSelectCard}
                          onToggleWatchedItem={onToggleWatched}
                          onToggleWatchlistItem={onToggleWatchlist}
                          onToggleFavoriteItem={onToggleFavorite}
                        />
                      )}
                    />
                  </section>
                )}

                {/* À visionner prochainement */}
                {tvWatchlistItems.length > 0 && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[17px] sm:text-xl font-bold tracking-tight text-[#F4F5F7] truncate">
                        À visionner prochainement
                        {activeProfile?.username || activeProfile?.linkedUsername || activeProfile?.name
                          ? ` · ${activeProfile?.username || activeProfile?.linkedUsername || activeProfile?.name}`
                          : ''}
                      </h2>
                    </div>

                    <ProgressiveShelfRow
                      items={tvWatchlistItems}
                      label="À visionner prochainement"
                      getPreloadUrl={({ item }) =>
                        getFastCoverUrl(item.posterUrl || item.backdropUrl, 'thumb')
                      }
                      renderItem={({ key, item, seriesGroup, isWatched }, idx) => (
                        <MediaPosterCard
                          key={key}
                          item={item}
                          inVault={false}
                          savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                          durationSec={progressMap[item.id]?.durationSec || 0}
                          isWatched={isWatched}
                          inWatchlist={true}
                          isFavorite={isMediaInCollectionLookup(
                            favoritesLookup,
                            item,
                            Boolean(seriesGroup?.isGroupedSeries)
                          )}
                          priority={idx < 5}
                          seriesGroup={seriesGroup}
                          actionAsSeriesGroup={Boolean(seriesGroup?.isGroupedSeries)}
                          tvNavigation
                          onSelectItem={handleTvSelectCard}
                          onToggleWatchedItem={onToggleWatched}
                          onToggleWatchlistItem={onToggleWatchlist}
                          onToggleFavoriteItem={onToggleFavorite}
                        />
                      )}
                    />
                  </section>
                )}

                {/* Dossier thème saisonnier au-dessus de Films à l'affiche */}
                {tvSeasonalShelves.map((shelf) => {
                  const seasonalKind =
                    shelf.filterKind === 'remembrance'
                      ? 'remembrance'
                      : shelf.filterKind === 'valentine'
                        ? 'valentine'
                        : shelf.filterKind === 'halloween'
                          ? 'halloween'
                          : 'holiday';
                  const canManageTheme = Boolean(
                    isAdmin && onToggleSeasonalExclusion && isSeasonalThemeShelfId(shelf.id)
                  );
                  const excludedItems = canManageTheme
                    ? (seasonalExclusions[shelf.id] || [])
                        .map((id) => catalogById.get(id))
                        .filter((m): m is MediaItem => Boolean(m))
                    : [];
                  const isExcludedOpen = tvExpandedExcludedShelfId === shelf.id;
                  const adminSlot =
                    canManageTheme && excludedItems.length > 0 ? (
                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={() =>
                            setTvExpandedExcludedShelfId((prev) =>
                              prev === shelf.id ? null : shelf.id
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#090B10]/80 px-2.5 py-1 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Retirés du thème ({excludedItems.length})</span>
                        </button>
                        {isExcludedOpen && (
                          <div className="rounded-xl border border-white/15 bg-[#090B10]/90 p-2.5 space-y-2">
                            <p className="text-[11px] text-[#9AA3B2]">
                              Masqués uniquement dans ce dossier thème (les fichiers sources restent intacts).
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {excludedItems.map((exItem) => {
                                const exLabel = isSeriesCatalogEntry(exItem)
                                  ? exItem.seriesName || extractSeriesBaseName(exItem) || exItem.title
                                  : exItem.title;
                                return (
                                  <button
                                    key={`tv-restore-${shelf.id}-${exItem.id}`}
                                    type="button"
                                    onClick={() =>
                                      onToggleSeasonalExclusion?.(shelf.id, exItem.id, false)
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#151A26] px-2.5 py-1 text-xs text-[#F4F5F7] hover:border-[#22C55E] hover:text-[#86EFAC] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                                    title={`Remettre ${exLabel} dans ${shelf.title}`}
                                  >
                                    <RotateCcw className="w-3 h-3 shrink-0" />
                                    <span className="truncate max-w-[180px]">{exLabel}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : undefined;
                  return (
                    <SeasonalShelfSection
                      key={`tv-shelf-${shelf.id}`}
                      kind={seasonalKind}
                      title={shelf.title}
                      variant="tv"
                      adminSlot={adminSlot}
                      actionLabel="Tout voir"
                      onAction={() => setTvSelectedShelf(shelf)}
                    >
                      {shelf.entries.length === 0 ? (
                        <p className="py-3 text-xs text-[#9AA3B2]">
                          Tous les titres de ce dossier thème ont été masqués par un administrateur.
                        </p>
                      ) : (
                      <ProgressiveShelfRow
                        items={shelf.entries.slice(0, 160)}
                        label={shelf.title}
                        getPreloadUrl={(entry) =>
                          getFastCoverUrl(entry.item.posterUrl || entry.item.backdropUrl, 'thumb')
                        }
                        renderItem={(entry, idx) => {
                          const { item, seriesGroup } = entry;
                          const isGroupedSeries = Boolean(seriesGroup?.isGroupedSeries);
                          const isWatched = isGroupedSeries
                            ? isSeriesItemWatchedFromLookup(seriesWatchLookup, item, progressMap)
                            : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                          return (
                            <MediaPosterCard
                              key={`tv-shelf-${shelf.id}-${entry.key}`}
                              item={item}
                              inVault={false}
                              savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                              durationSec={progressMap[item.id]?.durationSec || 0}
                              isWatched={isWatched}
                              inWatchlist={isMediaInCollectionLookup(
                                watchlistLookup,
                                item,
                                isGroupedSeries
                              )}
                              isFavorite={isMediaInCollectionLookup(
                                favoritesLookup,
                                item,
                                isGroupedSeries
                              )}
                              priority={idx < 5}
                              featured
                              seriesGroup={seriesGroup}
                              actionAsSeriesGroup={isGroupedSeries}
                              tvNavigation
                              onSelectItem={handleTvSelectCard}
                              onToggleWatchedItem={onToggleWatched}
                              onToggleWatchlistItem={onToggleWatchlist}
                              onToggleFavoriteItem={onToggleFavorite}
                              onExcludeFromTheme={
                                canManageTheme
                                  ? (targetItem) =>
                                      onToggleSeasonalExclusion?.(shelf.id, targetItem.id, true)
                                  : undefined
                              }
                            />
                          );
                        }}
                      />
                      )}
                    </SeasonalShelfSection>
                  );
                })}

                {/* Bibliothèque complète : dossiers de sources sans sous-dossiers, identique au mode standard */}
                {visibleTvLibraryShelves.map((shelf, shelfIdx) => {
                  const isFeaturedShelf =
                    shelf.filterKind === 'recent-films' ||
                    shelf.filterKind === 'recent-series' ||
                    shelf.filterKind === 'recent-seasons';

                  return (
                    <section
                      key={`tv-shelf-${shelf.id}`}
                      className={
                        isFeaturedShelf
                          ? 'playon-shelf-section relative space-y-4 overflow-hidden rounded-3xl border border-[#FB923C]/30 bg-gradient-to-br from-[#FB923C]/[0.16] via-[#261810]/85 to-[#0C1018] p-3.5 shadow-lg shadow-black/25 sm:space-y-5 sm:p-5'
                          : 'playon-shelf-section space-y-3'
                      }
                    >
                      {isFeaturedShelf && (
                        <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-[#FB923C]/20 blur-3xl" />
                      )}
                      <button
                        type="button"
                        onClick={() => setTvSelectedShelf(shelf)}
                        className="relative w-full text-left rounded-xl group/header focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none block cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0">
                            <span className="flex items-center gap-2">
                              {isFeaturedShelf && (
                                <Sparkles className="h-4 w-4 shrink-0 text-[#FDBA74]" />
                              )}
                              <span
                                className={`truncate font-bold tracking-tight text-[#F4F5F7] group-hover/header:text-[#FB923C] transition-colors ${
                                  isFeaturedShelf ? 'text-lg sm:text-2xl' : 'text-[17px] sm:text-xl'
                                }`}
                              >
                                {shelf.title}
                              </span>
                              {isFeaturedShelf && (
                                <span className="shrink-0 rounded-full border border-[#FB923C]/30 bg-[#FB923C]/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.16em] text-[#FDBA74]">
                                  Récent
                                </span>
                              )}
                            </span>
                          </span>
                          <span className="inline-flex items-center gap-1 shrink-0 text-xs font-medium text-[#9AA3B2] group-hover/header:text-[#FB923C] transition-colors">
                            {isFeaturedShelf && <span>Tout afficher</span>}
                            <ChevronRight className="w-5 h-5 text-[#F4F5F7] group-hover/header:text-[#FB923C] transition-colors shrink-0" />
                          </span>
                        </div>
                      </button>

                      <div className="relative">
                        <ProgressiveShelfRow
                          items={
                            shelf.filterKind === 'recent-films'
                              ? shelf.entries
                              : shelf.entries.slice(0, isFeaturedShelf ? RECENT_SHELF_LIMIT : 140)
                          }
                          label={shelf.title}
                          getPreloadUrl={(entry) =>
                            getFastCoverUrl(entry.item.posterUrl || entry.item.backdropUrl, 'thumb')
                          }
                          renderItem={(entry, idx) => {
                            const { item, seriesGroup, seasonNumber, seasonEpisodeCount } = entry;
                            const isSeasonEntry = Boolean(seasonNumber && seasonNumber > 0);
                            const isGroupedSeries = Boolean(seriesGroup?.isGroupedSeries);
                            const isSeriesAction = isGroupedSeries || isSeasonEntry;
                            const isWatched = isSeasonEntry
                              ? isSeriesSeasonWatchedFromLookup(
                                  seriesWatchLookup,
                                  item,
                                  seasonNumber!,
                                  progressMap
                                )
                              : isGroupedSeries
                                ? isSeriesItemWatchedFromLookup(seriesWatchLookup, item, progressMap)
                                : isWatchEntryCompleted(progressMap[item.id], item.durationSec);

                            return (
                              <MediaPosterCard
                                key={`tv-shelf-${shelf.id}-${entry.key}`}
                                item={item}
                                inVault={false}
                                savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                                durationSec={progressMap[item.id]?.durationSec || 0}
                                isWatched={isWatched}
                                inWatchlist={isMediaInCollectionLookup(
                                  watchlistLookup,
                                  item,
                                  isSeriesAction
                                )}
                                isFavorite={isMediaInCollectionLookup(
                                  favoritesLookup,
                                  item,
                                  isSeriesAction
                                )}
                                priority={shelfIdx === 0 && idx < 5}
                                featured={isFeaturedShelf}
                                seriesGroup={seriesGroup}
                                actionAsSeriesGroup={isSeriesAction}
                                seasonSpotlight={
                                  isSeasonEntry
                                    ? {
                                        seasonNumber: seasonNumber!,
                                        episodeCount: seasonEpisodeCount || 1,
                                      }
                                    : undefined
                                }
                                tvNavigation
                                onSelectItem={handleTvSelectCard}
                                onToggleWatchedItem={onToggleWatched}
                                onToggleWatchlistItem={onToggleWatchlist}
                                onToggleFavoriteItem={onToggleFavorite}
                              />
                            );
                          }}
                        />
                      </div>
                    </section>
                  );
                })}

                {visibleTvShelfCount < tvRegularLibraryShelves.length && (
                  <div ref={tvShelfLoadSentinelRef} aria-hidden="true" className="h-4 w-full" />
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
