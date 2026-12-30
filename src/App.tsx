import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
} from 'react';
import {
  ArrowLeft,
  Bookmark,
  Cast,
  Check,
  Clock3,
  Download,
  Film,
  Folder,
  Home,
  Lock,
  LogOut,
  Music2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Smartphone,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { AnnouncementBanner } from './components/AnnouncementBanner';
import type { CreateWatchPartyOptions } from './components/CastView';
import { DlnaPlayerOverlay } from './components/DlnaPlayerOverlay';
import { PlayOnUpdateIcon, PlayOnWelcomeSplash, PlayOnWordmark } from './components/PlayOnBrand';
import { ProfileAvatar } from './components/ProfileAvatar';
import { PWAInstallButton } from './components/PWAInstallButton';
import type {
  AuthState,
  CastSessionState,
  ClientPermissions,
  FamilyProfile,
  FavoriteEntry,
  LibraryNotification,
  MediaCategory,
  MediaItem,
  MusicRepeatMode,
  NetworkStatus,
  PrivacyConfig,
  PublicUser,
  SeasonalExclusionsMap,
  SeasonalInclusionsMap,
  SeasonalThemeShelfId,
  UpdateStatus,
  UserPlayerPreferences,
  WatchlistEntry,
  WatchPartyState,
  WatchProgressEntry,
} from './types/media';
import { getPlayOnServerOrigin } from './utils/clientVersion';
import { buildMusicPlaybackQueue } from './utils/musicLibrary';
import { handleTvVerticalKeyDown, moveTvFocusDirection } from './utils/tvRemoteNavigation';
import {
  createGamepadRepeatState,
  stepGamepadInput,
} from './utils/gamepadNavigation';

import {
  buildSeriesWatchLookup,
  buildWatchCollectionLookup,
  clearAllWatchProgress,
  formatSeriesEpisodeLabel,
  getActiveProgressAccountId,
  getActiveProfileId,
  getClientDeviceMeta,
  getClientTabSyncId,
  getFastCoverUrl,
  getFavorites,
  getPlayerPreferences,
  getProgressMap,
  getSeriesEpisodesForItem,
  getUnsyncedLocalProgressEntries,
  getWatchlist,
  isMediaInCollectionLookup,
  isMediaInFavorites,
  isMediaInWatchlist,
  isSeriesItemWatched,
  isSeriesItemWatchedFromLookup,
  isSeriesSeasonWatchedFromLookup,
  isWatchEntryCompleted,
  mergeServerProgressMap,
  type MergeServerProgressOptions,
  removeWatchedFromWatchlist,
  removeWatchProgress,
  resetPlayerPreferencesLocal,
  saveFavorites,
  savePlayerPreferences,
  saveWatchlist,
  saveWatchProgress,
  setActiveProfileId as storeActiveProfileId,
  setActiveProgressAccountId,
} from './utils/format';
import {
  hasAnySeriesFavorite,
  shouldRemoveNotificationForWatchedMedia,
} from './utils/contentFollow';
import {
  dismissLibraryNotification,
  dispatchLocalNotificationsIfNeeded,
  ensurePushSubscription,
  getNotificationPermissionSnapshot,
  loadLibraryNotifications,
  markLibraryNotificationsRead,
  triggerNotificationPermissionAction,
  type PushRegistrationResult,
} from './utils/pushNotifications';
import {
  clearVaultMedia,
  downloadMediaToVault,
  listVaultMedia,
  removeVaultMedia,
  type VaultEntryMeta,
} from './utils/offlineVault';
import {
  buildMediaCollections,
  createRandomShuffleSeed,
  extractSeriesBaseName,
  findCollectionForMedia,
  getMediaFolderBreadcrumb,
  getPrimaryShelfGenre,
  getShelfShuffleSeed,
  doesItemMatchSeasonalThemeAuto,
  groupCatalogSeriesForDisplay,
  isSeasonalThemeShelfId,
  isSeriesCatalogEntry,
  SEASONAL_THEMES_META,
  isMovieReleasedWithinLastThreeWeeksCurrentYear,
  normalizeSeriesKey,
  seededShuffleArray,
  type LibraryShelf,
} from './utils/mediaOrganization';
import {
  compareSemverClient,
  getInstalledClientAppInfo,
  shouldShowDlnaPlayerOverlay,
} from './utils/clientVersion';
import {
  clearDlnaCastSession,
  syncDlnaCastOwner,
} from './utils/dlnaCastStore';
import { isLockedFireTvApp } from './utils/tvPlaybackStrategy';
import { filterMediaLibraryCatalog } from './utils/musicLibrary';

const LazyAuthGatePanel = lazy(async () => {
  const module = await import('./components/AuthGatePanel');
  return { default: module.AuthGatePanel };
});
const LazyCastView = lazy(async () => {
  const module = await import('./components/CastView');
  return { default: module.CastView };
});
const LazyCollectionDetailView = lazy(async () => {
  const module = await import('./components/CollectionDetailView');
  return { default: module.CollectionDetailView };
});
const LazyDownloadsView = lazy(async () => {
  const module = await import('./components/DownloadsView');
  return { default: module.DownloadsView };
});
const LazyEditMediaModal = lazy(async () => {
  const module = await import('./components/EditMediaModal');
  return { default: module.EditMediaModal };
});
const LazyFamilySpaceModal = lazy(async () => {
  const module = await import('./components/FamilySpaceModal');
  return { default: module.FamilySpaceModal };
});
const LazyMediaDetailView = lazy(async () => {
  const module = await import('./components/MediaDetailView');
  return { default: module.MediaDetailView };
});
const LazyMediaPosterCard = lazy(async () => {
  const module = await import('./components/MediaShelvesView');
  return { default: module.MediaPosterCard };
});
const LazyMediaShelvesView = lazy(async () => {
  const module = await import('./components/MediaShelvesView');
  return { default: module.MediaShelvesView };
});
const LazyMusicLibraryView = lazy(async () => {
  const module = await import('./components/MusicLibraryView');
  return { default: module.MusicLibraryView };
});
const LazySeasonalThemeModal = lazy(async () => {
  const module = await import('./components/SeasonalThemeModal');
  return { default: module.SeasonalThemeModal };
});
const LazyTvReceiverScreen = lazy(async () => {
  const module = await import('./components/TvReceiverScreen');
  return { default: module.TvReceiverScreen };
});
const LazyUpdateModal = lazy(async () => {
  const module = await import('./components/UpdateModal');
  return { default: module.UpdateModal };
});
const LazyUploadModal = lazy(async () => {
  const module = await import('./components/UploadModal');
  return { default: module.UploadModal };
});
const LazyVideoPlayerModal = lazy(async () => {
  const module = await import('./components/VideoPlayerModal');
  return { default: module.VideoPlayerModal };
});
const LazyNetworkPrivacyView = lazy(async () => {
  const module = await import('./components/NetworkPrivacyView');
  return { default: module.NetworkPrivacyView };
});
const LazyQuickCastModal = lazy(async () => {
  const module = await import('./components/QuickCastModal');
  return { default: module.QuickCastModal };
});

function AppChunkFallback({ label = 'Chargement…' }: { label?: string }) {
  return (
    <div
      role="status"
      className="min-h-[35vh] flex items-center justify-center gap-3 text-sm text-[#9AA3B2]"
    >
      <span
        aria-hidden="true"
        className="h-5 w-5 rounded-full border-2 border-white/15 border-t-[#FB923C] animate-spin"
      />
      {label}
    </div>
  );
}

function DeferredAuthGatePanel(props: ComponentProps<typeof LazyAuthGatePanel>) {
  return (
    <Suspense fallback={<AppChunkFallback label="Chargement de la connexion…" />}>
      <LazyAuthGatePanel {...props} />
    </Suspense>
  );
}

function DeferredNetworkPrivacyView(props: ComponentProps<typeof LazyNetworkPrivacyView>) {
  return (
    <Suspense fallback={<AppChunkFallback label="Chargement de l’administration…" />}>
      <LazyNetworkPrivacyView {...props} />
    </Suspense>
  );
}

declare const __PLAYON_APP_VERSION__: string | undefined;

type AppTab = 'home' | 'music' | 'discover' | 'cast' | 'network';
type FilterTab = 'Tous' | 'Films & Médias' | 'Favoris' | 'Hors-ligne (App)' | MediaCategory;
type AppLaunchMode = 'standard' | 'host' | 'client' | 'tv';

const FR_SORT_COLLATOR = new Intl.Collator('fr', { sensitivity: 'base' });

export default function App() {
  const initialParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const pathname =
    typeof window !== 'undefined' ? window.location.pathname.toLowerCase().replace(/\/+$/, '') : '';
  const rawMode = initialParams?.get('mode');
  const nativePlatformBridge =
    typeof window !== 'undefined'
      ? (
          window as Window & { PlayOnNative?: { getPlatform?: () => string } }
        ).PlayOnNative?.getPlatform?.() || null
      : null;
  const isFireTvLockedApp = isLockedFireTvApp({
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    nativePlatform: nativePlatformBridge,
  });
  const initialMode: AppLaunchMode = isFireTvLockedApp
    ? 'tv'
    : rawMode === 'tv'
      ? 'tv'
      : rawMode === 'host' || pathname === '/admin' || pathname === '/host'
        ? 'host'
        : rawMode === 'client'
          ? 'client'
          : 'standard';
  const initialPartyCode = initialParams?.get('party')?.trim().toUpperCase() || '';
  const initialInviteCode =
    initialParams?.get('invite')?.trim().toUpperCase() ||
    initialParams?.get('code')?.trim().toUpperCase() ||
    '';

  const [appMode, setAppMode] = useState<AppLaunchMode>(initialMode);
  const [activeTab, setActiveTab] = useState<AppTab>(
    initialMode === 'host' ? 'network' : 'home'
  );

  useEffect(() => {
    if (!isFireTvLockedApp) return;
    if (appMode !== 'tv') {
      setAppMode('tv');
    }
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('mode') !== 'tv') {
        params.set('mode', 'tv');
        const nextQs = params.toString();
        window.history.replaceState(
          {},
          '',
          `${window.location.pathname}${nextQs ? `?${nextQs}` : ''}${window.location.hash || ''}`
        );
      }
    } catch {
      // Ignore history errors
    }
  }, [appMode, isFireTvLockedApp]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isFireTvUa = /PlayOnFireTV|\bAFT[A-Z0-9]*\b|Fire TV|\bSilk\b/i.test(ua);
    const shouldEnableTvPerf = appMode === 'tv' || isFireTvUa;
    document.documentElement.classList.toggle('playon-tv-perf', shouldEnableTvPerf);
    return () => {
      if (!isFireTvUa) {
        document.documentElement.classList.remove('playon-tv-perf');
      }
    };
  }, [appMode]);

  useEffect(() => {
    if (appMode === 'tv') return;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isFireTvUa = /PlayOnFireTV|\bAFT[A-Z0-9]*\b|Fire TV|\bSilk\b/i.test(ua);
    if (!isFireTvUa) return;
    const onRemoteKeyDown = (e: KeyboardEvent) => {
      if (playingMediaIdRef.current) return;
      handleTvVerticalKeyDown(e);
    };
    window.addEventListener('keydown', onRemoteKeyDown);
    return () => window.removeEventListener('keydown', onRemoteKeyDown);
  }, [appMode]);

  useEffect(() => {
    if (appMode === 'tv') return;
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
          if (action === 'up' || action === 'down' || action === 'left' || action === 'right') {
            moveTvFocusDirection(action, { isRepeat: repeat });
          } else if (action === 'confirm' || action === 'playPause') {
            const activeEl =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
            if (activeEl && activeEl !== document.body) {
              activeEl.click();
            } else {
              const firstBtn = document.querySelector<HTMLElement>(
                'button:not([disabled]), a[href]'
              );
              firstBtn?.focus({ preventScroll: true });
              firstBtn?.click();
            }
          } else if (action === 'back') {
            const closeBtn = document.querySelector<HTMLElement>(
              '[role="dialog"] button[aria-label="Fermer"], [aria-modal="true"] button[aria-label="Fermer"]'
            );
            if (closeBtn) {
              closeBtn.click();
            } else {
              const activeEl =
                document.activeElement instanceof HTMLElement ? document.activeElement : null;
              activeEl?.blur();
            }
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [appMode]);

  const [authChecked, setAuthChecked] = useState(false);
  const [authState, setAuthState] = useState<AuthState>({
    hasAdmin: false,
    requireAuthForMedia: false,
    allowSelfRegistration: true,
    requireInviteCode: false,
    user: null,
  });
  const [authToken, setAuthToken] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem('playon_auth_token') : null;
    } catch {
      return null;
    }
  });
  const [accessClockMs, setAccessClockMs] = useState(() => Date.now());
  const persistAuthToken = (tok: string | null) => {
    setAuthToken(tok);
    try {
      if (typeof window !== 'undefined') {
        if (tok) window.localStorage.setItem('playon_auth_token', tok);
        else window.localStorage.removeItem('playon_auth_token');
      }
    } catch {
      // Ignore storage error
    }
  };
  const clearAuthQueryParamsFromUrl = () => {
    try {
      if (typeof window === 'undefined' || !window.location.search) return;
      const params = new URLSearchParams(window.location.search);
      if (!params.has('invite') && !params.has('code')) return;
      params.delete('invite');
      params.delete('code');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`;
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // Ignore history error
    }
  };
  const [authModalOpen, setAuthModalOpen] = useState(
    Boolean(initialInviteCode) && !authToken
  );
  const [isLocked, setIsLocked] = useState(false);

  const [catalog, setCatalog] = useState<MediaItem[]>([]);
  const [seasonalExclusions, setSeasonalExclusions] = useState<SeasonalExclusionsMap>({});
  const [seasonalInclusions, setSeasonalInclusions] = useState<SeasonalInclusionsMap>({});
  const [seasonalThemeModal, setSeasonalThemeModal] = useState<{
    open: boolean;
    themeId?: SeasonalThemeShelfId | null;
    targetMedia?: MediaItem | null;
  }>({ open: false });
  const [expandedAdminExcludedShelf, setExpandedAdminExcludedShelf] = useState(false);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  const [network, setNetwork] = useState<NetworkStatus | null>(null);
  const [privacy, setPrivacy] = useState<PrivacyConfig | null>(null);

  useEffect(() => {
    if (!authToken) return;

    type DiagnosticKind = 'runtime-error' | 'unhandled-rejection';
    const sentAtByFingerprint = new Map<string, number>();
    const appVersion =
      typeof __PLAYON_APP_VERSION__ === 'string' ? __PLAYON_APP_VERSION__.trim() : '';
    const userAgent = navigator.userAgent.toLowerCase();
    const platform = userAgent.includes('aft') || userAgent.includes('fire tv')
      ? 'firetv'
      : userAgent.includes('android')
        ? 'android'
        : /iphone|ipad|ipod/.test(userAgent)
          ? 'ios'
          : userAgent.includes('windows')
            ? 'windows'
            : userAgent.includes('macintosh')
              ? 'macos'
              : userAgent.includes('linux')
                ? 'linux'
                : 'web';

    const sendDiagnostic = (kind: DiagnosticKind, message: string, stack = '') => {
      const now = Date.now();
      const fingerprint = `${kind}:${message}`;
      if (now - (sentAtByFingerprint.get(fingerprint) || 0) < 60_000) return;
      sentAtByFingerprint.set(fingerprint, now);
      for (const [key, timestamp] of sentAtByFingerprint) {
        if (now - timestamp > 60 * 60 * 1000) sentAtByFingerprint.delete(key);
      }

      void (async () => {
        try {
          const privacyResponse = await fetch('/api/privacy', { cache: 'no-store' });
          if (!privacyResponse.ok) return;
          const privacyConfig = (await privacyResponse.json()) as { zeroTelemetry?: boolean };
          if (privacyConfig.zeroTelemetry !== false) return;
          await fetch('/api/diagnostics', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${authToken}`,
              'Content-Type': 'application/json',
              'X-PlayOn-Version': appVersion,
            },
            body: JSON.stringify({ kind, message, stack, platform, appVersion }),
          });
        } catch {
          // Do not surface diagnostic-report failures to the user.
        }
      })();
    };

    const handleRuntimeError = (event: Event) => {
      if (!(event instanceof ErrorEvent) || !event.message) return;
      const stack = event.error instanceof Error ? event.error.stack || '' : '';
      sendDiagnostic('runtime-error', event.message, stack);
    };
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const message = reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Unhandled promise rejection';
      const stack = reason instanceof Error ? reason.stack || '' : '';
      sendDiagnostic('unhandled-rejection', message, stack);
    };

    window.addEventListener('error', handleRuntimeError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    return () => {
      window.removeEventListener('error', handleRuntimeError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, [authToken]);

  const homeSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [selectedCategory, setSelectedCategory] = useState<FilterTab>('Tous');
  const [selectedShelf, setSelectedShelf] = useState<LibraryShelf | null>(null);
  const [selectedYear, setSelectedYear] = useState<string>('Toutes');
  const [selectedActor, setSelectedActor] = useState<string>('Tous');
  const [selectedProvenance, setSelectedProvenance] = useState<string>('Toutes');
  const FILTERED_GRID_PAGE_SIZE = 84;
  const [filteredVisibleLimit, setFilteredVisibleLimit] = useState(FILTERED_GRID_PAGE_SIZE);
  const filteredLoadMoreRef = useRef<HTMLDivElement | null>(null);
  const [isSyncingCatalog, setIsSyncingCatalog] = useState(false);
  const [launchShuffleSeed, setLaunchShuffleSeed] = useState<number>(() =>
    createRandomShuffleSeed()
  );
  const [libraryShuffleSeed, setLibraryShuffleSeed] = useState<number>(() =>
    createRandomShuffleSeed()
  );
  const reseedShuffleSeeds = useCallback(() => {
    setLaunchShuffleSeed(createRandomShuffleSeed());
    setLibraryShuffleSeed(createRandomShuffleSeed());
  }, []);
  const catalogRevisionRef = useRef<number>(0);

  const focusHomeSearch = () => {
    setActiveTab('home');
    setDetailContext(null);
    setActiveCollectionId(null);
    setSelectedCategory('Tous');
    setSelectedShelf(null);
    window.setTimeout(() => {
      homeSearchInputRef.current?.focus();
      homeSearchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 40);
  };

  const [serverSwitcherOpen, setServerSwitcherOpen] = useState(false);
  const [remoteServerInput, setRemoteServerInput] = useState(
    typeof window !== 'undefined' ? getPlayOnServerOrigin() : ''
  );

  const [playingMedia, setPlayingMedia] = useState<MediaItem | null>(null);
  const [musicPlaybackQueue, setMusicPlaybackQueue] = useState<MediaItem[]>([]);
  const [musicShuffleEnabled, setMusicShuffleEnabled] = useState(false);
  const [musicRepeatMode, setMusicRepeatMode] = useState<MusicRepeatMode>('off');
  const [playingTicket, setPlayingTicket] = useState<string | null>(null);
  const [playingTicketLoading, setPlayingTicketLoading] = useState(false);
  const [playTrailerInitial, setPlayTrailerInitial] = useState(false);
  const [playStartFromBeginning, setPlayStartFromBeginning] = useState(false);
  const [detailContext, setDetailContext] = useState<{
    mediaId: string;
    seasonNumber?: number;
  } | null>(null);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [permissionNotice, setPermissionNotice] = useState('');
  const [libraryNotifications, setLibraryNotifications] = useState<LibraryNotification[]>([]);
  const [notificationError, setNotificationError] = useState('');
  const [notificationPromptState, setNotificationPromptState] = useState<PushRegistrationResult | null>(null);
  const [editingMedia, setEditingMedia] = useState<MediaItem | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);

  const [vaultEntries, setVaultEntries] = useState<VaultEntryMeta[]>([]);
  const [downloadingIds, setDownloadingIds] = useState<Record<string, number>>({});
  const [isClearingVault, setIsClearingVault] = useState(false);

  const [activeCastCode, setActiveCastCode] = useState('');
  const [pairedSession, setPairedSession] = useState<CastSessionState | null>(null);
  const [quickCastOpen, setQuickCastOpen] = useState(false);
  const [quickCastMedia, setQuickCastMedia] = useState<MediaItem | null>(null);
  const castSourceRef = useRef<EventSource | null>(null);

  const [watchParty, setWatchParty] = useState<WatchPartyState | null>(null);
  const [watchPartyConnection, setWatchPartyConnection] = useState<
    'idle' | 'connected' | 'reconnecting' | 'disconnected'
  >('idle');
  const [partyUserName, setPartyUserName] = useState('Spectateur');
  const partySourceRef = useRef<EventSource | null>(null);
  const partyParticipantIdRef = useRef<string>('');
  const catalogRef = useRef<MediaItem[]>([]);
  catalogRef.current = catalog;
  const playingMediaIdRef = useRef<string | null>(null);
  playingMediaIdRef.current = playingMedia?.id || null;
  const playingTicketReqSeqRef = useRef(0);
  const tvPlayingMediaIdRef = useRef<string | null>(null);
  const previousAppModeRef = useRef<AppLaunchMode>(appMode);

  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);

  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [familyModalTab, setFamilyModalTab] = useState<'profiles' | 'history'>('profiles');
  const [splashOpen, setSplashOpen] = useState(true);
  const initialAccountScope = (() => {
    try {
      const tok =
        typeof window !== 'undefined' ? window.localStorage.getItem('playon_auth_token') : null;
      return tok ? getActiveProgressAccountId() : 'household';
    } catch {
      return 'household';
    }
  })();
  const [familyProfiles, setFamilyProfiles] = useState<FamilyProfile[]>([]);
  const [activeProfileId, setActiveProfileIdState] = useState<string>(() =>
    getActiveProfileId(initialAccountScope)
  );
  const playerPreferencesAccountId = authState.user?.id || 'household';
  const [playerPreferences, setPlayerPreferences] = useState<UserPlayerPreferences | null>(() =>
    getPlayerPreferences(getActiveProfileId(initialAccountScope), initialAccountScope)
  );
  useEffect(() => {
    setPlayerPreferences(getPlayerPreferences(activeProfileId, playerPreferencesAccountId));
  }, [activeProfileId, playerPreferencesAccountId]);
  const [progressMap, setProgressMap] = useState<Record<string, WatchProgressEntry>>(() =>
    getProgressMap(getActiveProfileId(initialAccountScope), initialAccountScope)
  );
  const progressMapRef = useRef(progressMap);
  progressMapRef.current = progressMap;
  const lastProgressFocusRefreshRef = useRef<number>(0);
  const lastCatalogVersionCheckRef = useRef<number>(0);
  const inFlightProgressRef = useRef<Promise<void> | null>(null);
  const inFlightVersionCheckRef = useRef<Promise<void> | null>(null);
  const inFlightCatalogRefreshRef = useRef<Promise<MediaItem[]> | null>(null);
  const inFlightInitialLoadRef = useRef<Promise<{ profilesCount: number }> | null>(null);
  const initialLoadSettledRef = useRef<boolean>(false);
  const pendingSseCatalogVerRef = useRef<number>(0);
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>(() =>
    getWatchlist(getActiveProfileId(initialAccountScope), initialAccountScope)
  );
  const [favorites, setFavorites] = useState<FavoriteEntry[]>(() =>
    getFavorites(getActiveProfileId(initialAccountScope), initialAccountScope)
  );

  const watchlistRef = useRef(watchlist);
  watchlistRef.current = watchlist;
  const favoritesRef = useRef(favorites);
  favoritesRef.current = favorites;
  const activeProfileIdRef = useRef(activeProfileId);
  activeProfileIdRef.current = activeProfileId;
  const authTokenRef = useRef(authToken);
  authTokenRef.current = authToken;
  const authUserIdRef = useRef(authState.user?.id);
  authUserIdRef.current = authState.user?.id;
  const libraryNotificationsRef = useRef(libraryNotifications);
  libraryNotificationsRef.current = libraryNotifications;

  const openFamilyModal = useCallback((tab: 'profiles' | 'history' = 'profiles') => {
    setFamilyModalTab(tab);
    setFamilyModalOpen(true);
  }, []);

  const refreshVault = async () => {
    try {
      const items = await listVaultMedia();
      setVaultEntries(items);
    } catch {
      // Ignore
    }
  };

  const refreshUpdates = useCallback(async (force = false) => {
    try {
      const res = await fetch(`/api/updates/check${force ? '?force=1' : ''}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        setUpdateStatus((await res.json()) as UpdateStatus);
      }
    } catch {
      // Ignore offline
    }
  }, []);

  const refreshFamilyProfiles = async (
    tokenOverride?: string | null,
    accountIdOverride?: string
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const resolvedAccount = accountIdOverride ?? authState.user?.id;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    try {
      const res = await fetch('/api/family/profiles', { headers });
      if (res.ok) {
        const data = (await res.json()) as { profiles: FamilyProfile[] };
        const list = data.profiles || [];
        setFamilyProfiles(list);
        if (list.length > 0 && !list.some((p) => p.id === activeProfileId)) {
          const fallback = list[0].id;
          storeActiveProfileId(fallback, resolvedAccount);
          setActiveProfileIdState(fallback);
        }
      }
    } catch {
      // Ignore
    }
  };

  const syncUnsyncedLocalProgress = async (
    serverMap: Record<string, WatchProgressEntry>,
    profileId = activeProfileId,
    accountId = authState.user?.id,
    tokenOverride?: string | null,
    skipHistory = Boolean(privacy?.disableHistory)
  ) => {
    if (skipHistory) return;
    const unsynced = getUnsyncedLocalProgressEntries(serverMap, profileId, accountId);
    if (unsynced.length === 0) return;
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const tabId = getClientTabSyncId();
    const deviceId = getClientDeviceMeta().deviceId;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-playon-tab-id': tabId,
    };
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    await Promise.all(
      unsynced.map((entry) =>
        fetch('/api/progress', {
          method: 'POST',
          headers,
          credentials: 'include',
          keepalive: true,
          body: JSON.stringify({
            profileId: profileId || 'default',
            mediaId: entry.mediaId,
            positionSec: Math.floor(entry.positionSec || 0),
            durationSec: Math.floor(entry.durationSec || 0),
            clientUpdatedAt: entry.clientUpdatedAt || entry.updatedAt || Date.now(),
            deviceId,
            tabId,
            ...(typeof entry.watched === 'boolean' ? { watched: entry.watched } : {}),
          }),
        }).catch(() => {})
      )
    );
  };

  const refreshProgress = async (
    profileId = activeProfileId,
    tokenOverride?: string | null,
    accountIdOverride?: string,
    mergeOptions?: MergeServerProgressOptions
  ) => {
    if (inFlightProgressRef.current && !mergeOptions?.authoritative) {
      return inFlightProgressRef.current;
    }
    const run = (async () => {
      lastProgressFocusRefreshRef.current = Date.now();
      const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
      const resolvedAccount = accountIdOverride ?? authState.user?.id;
      const headers: Record<string, string> = {};
      if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
      const skipIds = new Set<string>(mergeOptions?.skipMediaIds || []);
      if (playingMediaIdRef.current) skipIds.add(playingMediaIdRef.current);
      if (tvPlayingMediaIdRef.current) skipIds.add(tvPlayingMediaIdRef.current);
      try {
        const res = await fetch(
          `/api/progress?profileId=${encodeURIComponent(profileId || 'default')}`,
          { headers, credentials: 'include', cache: 'no-store' }
        );
        if (res.ok) {
          const data = (await res.json()) as { progress: Record<string, WatchProgressEntry> };
          const serverMap = data.progress || {};
          const merged = mergeServerProgressMap(serverMap, profileId, resolvedAccount, undefined, {
            ...mergeOptions,
            skipMediaIds: skipIds.size > 0 ? skipIds : undefined,
          });
          startTransition(() => {
            setProgressMap(merged);
          });
          if (!mergeOptions?.authoritative) {
            void syncUnsyncedLocalProgress(serverMap, profileId, resolvedAccount, activeTok);
          }
          return;
        }
      } catch {
        // Fallback local
      }
      startTransition(() => {
        setProgressMap(getProgressMap(profileId, resolvedAccount));
      });
    })().finally(() => {
      if (inFlightProgressRef.current === run) {
        inFlightProgressRef.current = null;
      }
    });
    inFlightProgressRef.current = run;
    return run;
  };

  const refreshWatchlist = async (
    profileId = activeProfileId,
    tokenOverride?: string | null,
    accountIdOverride?: string
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const resolvedAccount = accountIdOverride ?? authState.user?.id;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    try {
      const res = await fetch(
        `/api/watchlist?profileId=${encodeURIComponent(profileId || 'default')}`,
        { headers, cache: 'no-store' }
      );
      if (res.ok) {
        const data = (await res.json()) as { watchlist?: WatchlistEntry[] };
        const serverList = Array.isArray(data.watchlist) ? data.watchlist : [];
        saveWatchlist(serverList, profileId, resolvedAccount);
        setWatchlist(serverList);
        return;
      }
    } catch {
      // Fallback local
    }
    setWatchlist(getWatchlist(profileId, resolvedAccount));
  };

  const refreshFavorites = async (
    profileId = activeProfileId,
    tokenOverride?: string | null,
    accountIdOverride?: string
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const resolvedAccount = accountIdOverride ?? authState.user?.id;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    try {
      const res = await fetch(
        `/api/favorites?profileId=${encodeURIComponent(profileId || 'default')}`,
        { headers, cache: 'no-store' }
      );
      if (res.ok) {
        const data = (await res.json()) as { favorites?: FavoriteEntry[] };
        const serverList = Array.isArray(data.favorites) ? data.favorites : [];
        saveFavorites(serverList, profileId, resolvedAccount);
        setFavorites(serverList);
        return;
      }
    } catch {
      // Fallback local
    }
    setFavorites(getFavorites(profileId, resolvedAccount));
  };

  const handleSelectProfile = async (profile: FamilyProfile) => {
    const resolvedAccount = authState.user?.id;
    storeActiveProfileId(profile.id, resolvedAccount);
    setActiveProfileIdState(profile.id);
    reseedShuffleSeeds();
    setPartyUserName(profile.name);
    await Promise.all([
      refreshProgress(profile.id, undefined, resolvedAccount),
      refreshWatchlist(profile.id, undefined, resolvedAccount),
      refreshFavorites(profile.id, undefined, resolvedAccount),
    ]);
  };

  const handleClearWatchProgress = useCallback(async (mediaId: string) => {
    const profileId = activeProfileIdRef.current;
    const accountId = authUserIdRef.current;
    const token = authTokenRef.current;
    removeWatchProgress(mediaId, profileId, accountId);
    setProgressMap((prev) => {
      const next = { ...prev };
      delete next[mediaId];
      return next;
    });
    const headers: Record<string, string> = {
      'x-playon-tab-id': getClientTabSyncId(),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    await fetch(
      `/api/progress?profileId=${encodeURIComponent(profileId)}&mediaId=${encodeURIComponent(mediaId)}`,
      { method: 'DELETE', headers, credentials: 'include' }
    ).catch(() => {});
  }, []);

  const handleClearAllWatchProgress = async () => {
    clearAllWatchProgress(activeProfileId, authState.user?.id);
    setProgressMap({});
    const headers: Record<string, string> = {
      'x-playon-tab-id': getClientTabSyncId(),
    };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    await fetch(
      `/api/progress?profileId=${encodeURIComponent(activeProfileId)}`,
      { method: 'DELETE', headers, credentials: 'include' }
    ).catch(() => {});
  };

  const refreshCatalog = async (tokenOverride?: string | null) => {
    if (tokenOverride === undefined && inFlightInitialLoadRef.current) {
      await inFlightInitialLoadRef.current.catch(() => {});
      return catalogRef.current;
    }
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    if (authState.requireAuthForMedia && !activeTok && !authState.user) {
      setCatalog([]);
      setSeasonalExclusions({});
      setSeasonalInclusions({});
      return [];
    }
    if (inFlightCatalogRefreshRef.current) {
      return inFlightCatalogRefreshRef.current;
    }
    const run = (async () => {
      const headers: Record<string, string> = {};
      if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
      lastCatalogVersionCheckRef.current = Date.now();
      const [mediaRes, verRes] = await Promise.all([
        fetch('/api/media', { headers }),
        fetch('/api/catalog/version').catch(() => null),
      ]);
      if (verRes && verRes.ok) {
        const verJson = (await verRes.json()) as { version?: number; revision?: number };
        const nextVer = verJson.version ?? verJson.revision;
        if (typeof nextVer === 'number') {
          catalogRevisionRef.current = nextVer;
        }
      }
      if (mediaRes.ok) {
        const mediaJson = (await mediaRes.json()) as {
          items: MediaItem[];
          seasonalExclusions?: SeasonalExclusionsMap;
          seasonalInclusions?: SeasonalInclusionsMap;
        };
        setCatalog(mediaJson.items || []);
        if (mediaJson.seasonalExclusions && typeof mediaJson.seasonalExclusions === 'object') {
          setSeasonalExclusions(mediaJson.seasonalExclusions);
        }
        if (mediaJson.seasonalInclusions && typeof mediaJson.seasonalInclusions === 'object') {
          setSeasonalInclusions(mediaJson.seasonalInclusions);
        }
        setCatalogError('');
        return mediaJson.items || [];
      }
      if (mediaRes.status === 401) {
        setCatalog([]);
        setSeasonalExclusions({});
        setSeasonalInclusions({});
      }
      return [];
    })().finally(() => {
      inFlightCatalogRefreshRef.current = null;
    });
    inFlightCatalogRefreshRef.current = run;
    return run;
  };

  const refreshNotifications = useCallback(
    async (tokenOverride?: string | null, profileIdOverride?: string) => {
      const activeTok = tokenOverride !== undefined ? tokenOverride : authTokenRef.current;
      const activeProf = profileIdOverride || activeProfileIdRef.current;
      if (authState.requireAuthForMedia && !authState.user && !activeTok) {
        setLibraryNotifications([]);
        setNotificationError('');
        setNotificationPromptState(null);
        return;
      }
      try {
        const payload = await loadLibraryNotifications(activeTok, activeProf);
        const nextNotifications = payload.notifications || [];
        const catalogById = new Map(catalogRef.current.map((entry) => [entry.id, entry]));
        const hasSeriesAlerts =
          hasAnySeriesFavorite(favoritesRef.current, catalogById) ||
          (payload.followedKeys || []).length > 0;
        void dispatchLocalNotificationsIfNeeded(activeProf, nextNotifications);
        startTransition(() => {
          setLibraryNotifications(nextNotifications);
          setNotificationError('');
          if (hasSeriesAlerts) {
            const snap = getNotificationPermissionSnapshot();
            setNotificationPromptState(!snap.osEnabled && snap.hint ? snap : null);
          } else {
            setNotificationPromptState(null);
          }
        });
      } catch (error: unknown) {
        startTransition(() => {
          setNotificationError(
            error instanceof Error ? error.message : 'Impossible de charger les notifications.'
          );
        });
      }
    },
    [authState.requireAuthForMedia, authState.user]
  );

  const handleSyncCatalog = async (): Promise<{
    addedCount: number;
    removedCount: number;
    updatedCount: number;
    totalMedia: number;
  } | null> => {
    setIsSyncingCatalog(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/host/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        addedCount?: number;
        removedCount?: number;
        updatedCount?: number;
        totalCount?: number;
        totalMedia?: number;
        version?: number;
        revision?: number;
      };
      const nextVer = data.version ?? data.revision;
      if (typeof nextVer === 'number') {
        catalogRevisionRef.current = nextVer;
      }
      const items = await refreshCatalog();
      void refreshNotifications();
      return {
        addedCount: data.addedCount || 0,
        removedCount: data.removedCount || 0,
        updatedCount: data.updatedCount || 0,
        totalMedia: data.totalCount ?? data.totalMedia ?? items.length,
      };
    } catch {
      return null;
    } finally {
      setIsSyncingCatalog(false);
    }
  };

  const loadInitialData = async (tokenOverride?: string | null) => {
    if (tokenOverride === undefined && inFlightInitialLoadRef.current) {
      return inFlightInitialLoadRef.current;
    }
    const runInitialLoad = (async () => {
    setLoadingCatalog(true);
    setCatalogError('');
    const now = Date.now();
    lastCatalogVersionCheckRef.current = now;
    lastProgressFocusRefreshRef.current = now;
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;

    try {
      const [meRes, netRes, privRes, authRes, verRes] = await Promise.all([
        fetch('/api/auth/me', { headers, credentials: 'include', cache: 'no-store' }),
        fetch('/api/network', { headers, credentials: 'include', cache: 'no-store' }),
        fetch('/api/privacy', { credentials: 'include', cache: 'no-store' }),
        fetch('/api/auth/status', { headers, credentials: 'include', cache: 'no-store' }),
        fetch('/api/catalog/version', { credentials: 'include', cache: 'no-store' }).catch(() => null),
      ]);

      const [verJson, meJson, netJson, privJson, authJson] = await Promise.all([
        verRes && verRes.ok
          ? (verRes.json().catch(() => null) as Promise<{ version?: number; revision?: number } | null>)
          : Promise.resolve(null),
        meRes.ok ? (meRes.json().catch(() => null) as Promise<AuthState | null>) : Promise.resolve(null),
        netRes.ok
          ? (netRes.json().catch(() => null) as Promise<NetworkStatus | null>)
          : Promise.resolve(null),
        privRes.ok
          ? (privRes.json().catch(() => null) as Promise<PrivacyConfig | null>)
          : Promise.resolve(null),
        authRes.ok
          ? (authRes.json().catch(() => null) as Promise<{ locked: boolean; unlocked: boolean } | null>)
          : Promise.resolve(null),
      ]);

      if (verJson) {
        const nextVer = verJson.version ?? verJson.revision;
        if (typeof nextVer === 'number') {
          catalogRevisionRef.current = nextVer;
        }
      }

      let resolvedAuth: AuthState | null = null;
      let effectiveTok = activeTok;
      if (meJson) {
        resolvedAuth = meJson;
        if (meJson.user) {
          if (meJson.refreshedToken) {
            effectiveTok = meJson.refreshedToken;
          }
        } else if (activeTok) {
          effectiveTok = null;
        }
      }

      const resolvedAccountId = resolvedAuth?.user?.id || 'household';
      const loadedPrivacy = privJson;
      const isBlockedForUserData = Boolean(resolvedAuth?.requireAuthForMedia && !resolvedAuth?.user);
      const currentProf = getActiveProfileId(resolvedAccountId);

      // Commit the entire initial session metadata batch in a single synchronous render
      if (meJson) {
        setAuthState(meJson);
        if (meJson.user) {
          setPartyUserName(meJson.user.displayName);
          setAuthModalOpen(false);
          clearAuthQueryParamsFromUrl();
          if (meJson.refreshedToken) {
            persistAuthToken(meJson.refreshedToken);
          }
        } else if (activeTok) {
          persistAuthToken(null);
        }
      }
      setAuthChecked(true);
      setActiveProgressAccountId(resolvedAuth?.user?.id || null);
      if (netJson) setNetwork(netJson);
      if (loadedPrivacy) setPrivacy(loadedPrivacy);
      if (authJson) setIsLocked(authJson.locked && !authJson.unlocked);

      if (isBlockedForUserData) {
        setCatalog([]);
        setSeasonalExclusions({});
        setSeasonalInclusions({});
        setFamilyProfiles([]);
        setActiveProfileIdState('default');
        setProgressMap({});
        setWatchlist([]);
        setFavorites([]);
        setLoadingCatalog(false);
        return { profilesCount: 0 };
      }

      setActiveProfileIdState(currentProf);

      const effectiveHeaders: Record<string, string> = {};
      if (effectiveTok) effectiveHeaders.Authorization = `Bearer ${effectiveTok}`;

      const reqNow = Date.now();
      lastProgressFocusRefreshRef.current = reqNow;
      lastCatalogVersionCheckRef.current = reqNow;
      const [mediaRes, famRes, progRes, wlRes, favRes] = await Promise.all([
        fetch('/api/media', { headers: effectiveHeaders, cache: 'no-store' }),
        fetch('/api/family/profiles', { headers: effectiveHeaders, cache: 'no-store' }),
        fetch(`/api/progress?profileId=${encodeURIComponent(currentProf)}`, {
          headers: effectiveHeaders,
          credentials: 'include',
          cache: 'no-store',
        }),
        fetch(`/api/watchlist?profileId=${encodeURIComponent(currentProf)}`, {
          headers: effectiveHeaders,
          cache: 'no-store',
        }),
        fetch(`/api/favorites?profileId=${encodeURIComponent(currentProf)}`, {
          headers: effectiveHeaders,
          cache: 'no-store',
        }),
      ]);

      const [mediaJson, famJson] = await Promise.all([
        mediaRes.ok
          ? (mediaRes.json().catch(() => null) as Promise<{
              items: MediaItem[];
              seasonalExclusions?: SeasonalExclusionsMap;
              seasonalInclusions?: SeasonalInclusionsMap;
            } | null>)
          : Promise.resolve(null),
        famRes.ok
          ? (famRes.json().catch(() => null) as Promise<{ profiles: FamilyProfile[] } | null>)
          : Promise.resolve(null),
      ]);

      const loadedItems: MediaItem[] = mediaJson?.items || [];
      const profilesList: FamilyProfile[] = famJson?.profiles || [];
      const loadedProfilesCount = profilesList.length;
      const resolvedProfileId = famJson
        ? profilesList.some((p) => p.id === currentProf)
          ? currentProf
          : profilesList[0]?.id || 'default'
        : currentProf;

      let activeProgRes: Response | null = progRes;
      let activeWlRes: Response | null = wlRes;
      let activeFavRes: Response | null = favRes;

      if (resolvedProfileId !== currentProf) {
        storeActiveProfileId(resolvedProfileId, resolvedAccountId);
        [activeProgRes, activeWlRes, activeFavRes] = await Promise.all([
          fetch(`/api/progress?profileId=${encodeURIComponent(resolvedProfileId)}`, {
            headers: effectiveHeaders,
            credentials: 'include',
            cache: 'no-store',
          }).catch(() => null),
          fetch(`/api/watchlist?profileId=${encodeURIComponent(resolvedProfileId)}`, {
            headers: effectiveHeaders,
            cache: 'no-store',
          }).catch(() => null),
          fetch(`/api/favorites?profileId=${encodeURIComponent(resolvedProfileId)}`, {
            headers: effectiveHeaders,
            cache: 'no-store',
          }).catch(() => null),
        ]);
      }

      const [progJson, wlJson, favJson] = await Promise.all([
        activeProgRes && activeProgRes.ok
          ? (activeProgRes
              .json()
              .catch(() => null) as Promise<{ progress: Record<string, WatchProgressEntry> } | null>)
          : Promise.resolve(null),
        activeWlRes && activeWlRes.ok
          ? (activeWlRes
              .json()
              .catch(() => null) as Promise<{ watchlist?: WatchlistEntry[] } | null>)
          : Promise.resolve(null),
        activeFavRes && activeFavRes.ok
          ? (activeFavRes
              .json()
              .catch(() => null) as Promise<{ favorites?: FavoriteEntry[] } | null>)
          : Promise.resolve(null),
      ]);

      const nextProgressMap = progJson
        ? mergeServerProgressMap(progJson.progress || {}, resolvedProfileId, resolvedAccountId)
        : getProgressMap(resolvedProfileId, resolvedAccountId);
      const nextWatchlist = wlJson
        ? Array.isArray(wlJson.watchlist)
          ? wlJson.watchlist
          : []
        : getWatchlist(resolvedProfileId, resolvedAccountId);
      if (wlJson) {
        saveWatchlist(nextWatchlist, resolvedProfileId, resolvedAccountId);
      }
      const nextFavorites = favJson
        ? Array.isArray(favJson.favorites)
          ? favJson.favorites
          : []
        : getFavorites(resolvedProfileId, resolvedAccountId);
      if (favJson) {
        saveFavorites(nextFavorites, resolvedProfileId, resolvedAccountId);
      }

      // Commit catalog, profile, progress, watchlist, favorites, and loading state in ONE batch
      if (mediaRes.ok) {
        setCatalog(loadedItems);
        setSeasonalExclusions(mediaJson?.seasonalExclusions || {});
        setSeasonalInclusions(mediaJson?.seasonalInclusions || {});
      } else if (mediaRes.status === 401) {
        setCatalog([]);
        setSeasonalExclusions({});
        setSeasonalInclusions({});
      } else {
        setCatalogError('Impossible de charger la bibliothèque locale.');
      }
      if (famJson) {
        setFamilyProfiles(profilesList);
      }
      if (resolvedProfileId !== currentProf) {
        setActiveProfileIdState(resolvedProfileId);
      }
      setProgressMap(nextProgressMap);
      setWatchlist(nextWatchlist);
      setFavorites(nextFavorites);
      setLoadingCatalog(false);

      if (progJson) {
        void syncUnsyncedLocalProgress(
          progJson.progress || {},
          resolvedProfileId,
          resolvedAccountId,
          effectiveTok,
          Boolean(loadedPrivacy?.disableHistory)
        );
      }

      if (initialPartyCode && loadedItems.length > 0) {
        try {
          const autoJoinName =
            meJson?.user?.displayName ||
            meJson?.user?.username ||
            'Invité';
          await joinWatchParty(initialPartyCode, autoJoinName, loadedItems);
        } catch {
          // Ignore invalid invite code
        }
      }
      if (verJson) {
        const nextVer = verJson.version ?? verJson.revision;
        if (typeof nextVer === 'number') {
          catalogRevisionRef.current = Math.max(catalogRevisionRef.current, nextVer);
        }
      }
      initialLoadSettledRef.current = true;
      const pendingVer = pendingSseCatalogVerRef.current;
      if (pendingVer > catalogRevisionRef.current && pendingVer > 0) {
        pendingSseCatalogVerRef.current = 0;
        window.setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('playon-catalog-version', {
              detail: { version: pendingVer },
            })
          );
        }, 0);
      }
      return { profilesCount: loadedProfilesCount };
    } catch {
      const offlineList = await listVaultMedia().catch(() => []);
      if (offlineList.length > 0) {
        setCatalog(offlineList.map((e) => e.media));
      } else {
        setCatalogError('Serveur local indisponible.');
      }
      return { profilesCount: 0 };
    } finally {
      initialLoadSettledRef.current = true;
      setLoadingCatalog(false);
    }
    })();
    inFlightInitialLoadRef.current = runInitialLoad;
    return runInitialLoad.finally(() => {
      if (inFlightInitialLoadRef.current === runInitialLoad) {
        inFlightInitialLoadRef.current = null;
      }
    });
  };

  useEffect(() => {
    refreshVault();
    loadInitialData();
    return () => {
      castSourceRef.current?.close();
      partySourceRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (loadingCatalog || typeof window === 'undefined') return;
    if (appMode === 'tv' || appMode === 'client') return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;

    const preloadChunks = () => {
      if (catalogRef.current.length > 0) {
        void import('./components/MediaDetailView');
      }
    };

    const winWithIdle = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof winWithIdle.requestIdleCallback === 'function') {
      const idleId = winWithIdle.requestIdleCallback(preloadChunks, { timeout: 2200 });
      return () => winWithIdle.cancelIdleCallback?.(idleId);
    }
    const timer = window.setTimeout(preloadChunks, 1200);
    return () => window.clearTimeout(timer);
  }, [loadingCatalog, appMode]);

  useEffect(() => {
    if (!authChecked) return;
    if (authState.requireAuthForMedia && !authState.user) {
      setLibraryNotifications([]);
      setNotificationError('');
      setNotificationPromptState(null);
      return;
    }
    let active = true;
    loadLibraryNotifications(authToken, activeProfileId)
      .then((payload) => {
        if (!active) return;
        const nextNotifications = payload.notifications || [];
        const hasSeriesAlerts =
          hasAnySeriesFavorite(favoritesRef.current) ||
          (payload.followedKeys || []).length > 0;
        void dispatchLocalNotificationsIfNeeded(activeProfileId, nextNotifications);
        startTransition(() => {
          setLibraryNotifications(nextNotifications);
          setNotificationError('');
          if (hasSeriesAlerts) {
            const snap = getNotificationPermissionSnapshot();
            setNotificationPromptState(!snap.osEnabled && snap.hint ? snap : null);
          } else {
            setNotificationPromptState(null);
          }
        });
      })
      .catch((error: unknown) => {
        if (!active) return;
        startTransition(() => {
          setNotificationError(
            error instanceof Error ? error.message : 'Impossible de charger les notifications.'
          );
        });
      });
    return () => {
      active = false;
    };
  }, [authChecked, authState.requireAuthForMedia, authState.user, authToken, activeProfileId]);

  useEffect(() => {
    const syncNativeOrBrowserPermission = () => {
      const snap = getNotificationPermissionSnapshot();
      setNotificationPromptState((prev) => {
        if (snap.osEnabled || !snap.hint) return null;
        return prev ? snap : prev;
      });
    };
    window.addEventListener('playon-native-notification-permission', syncNativeOrBrowserPermission);
    window.addEventListener('focus', syncNativeOrBrowserPermission);
    return () => {
      window.removeEventListener('playon-native-notification-permission', syncNativeOrBrowserPermission);
      window.removeEventListener('focus', syncNativeOrBrowserPermission);
    };
  }, []);

  useEffect(() => {
    const applyNewCatalogVersion = async (nextVer: number) => {
      if (nextVer <= catalogRevisionRef.current) return;
      if (inFlightInitialLoadRef.current || !initialLoadSettledRef.current) {
        pendingSseCatalogVerRef.current = Math.max(pendingSseCatalogVerRef.current, nextVer);
        return;
      }
      catalogRevisionRef.current = nextVer;
      if (authToken) {
        const meRes = await fetch('/api/auth/me', {
          headers: { Authorization: `Bearer ${authToken}` },
          cache: 'no-store',
        }).catch(() => null);
        if (meRes && meRes.ok) {
          const meJson = (await meRes.json()) as AuthState;
          setAuthState(meJson);
          if (meJson.user && meJson.refreshedToken) {
            persistAuthToken(meJson.refreshedToken);
          }
          if (!meJson.user) {
            persistAuthToken(null);
            setPlayingMedia(null);
            setPlayingTicket(null);
            setPlayingTicketLoading(false);
            if (meJson.requireAuthForMedia) {
              setCatalog([]);
              return;
            }
          }
        }
      }
      await refreshCatalog();
      void refreshNotifications();
    };

    const checkCatalogVersion = async (minAgeMs = 0) => {
      if (inFlightInitialLoadRef.current || !initialLoadSettledRef.current) return;
      if (minAgeMs > 0 && Date.now() - lastCatalogVersionCheckRef.current < minAgeMs) {
        return;
      }
      if (inFlightVersionCheckRef.current) {
        return inFlightVersionCheckRef.current;
      }
      const run = (async () => {
        try {
          lastCatalogVersionCheckRef.current = Date.now();
          const headers: Record<string, string> = {};
          if (authToken) headers.Authorization = `Bearer ${authToken}`;
          const res = await fetch('/api/catalog/version', { headers, cache: 'no-store' });
          if (!res.ok) return;
          const data = (await res.json()) as { version?: number; revision?: number };
          const nextVer = data.version ?? data.revision;
          if (typeof nextVer === 'number' && nextVer > catalogRevisionRef.current) {
            await applyNewCatalogVersion(nextVer);
          }
        } catch {
          // Ignore offline polling error
        }
      })().finally(() => {
        inFlightVersionCheckRef.current = null;
      });
      inFlightVersionCheckRef.current = run;
      return run;
    };

    const onSseCatalogVersion = (event: Event) => {
      const nextVer = (event as CustomEvent<{ version?: number }>).detail?.version;
      if (typeof nextVer === 'number' && nextVer > catalogRevisionRef.current) {
        if (inFlightInitialLoadRef.current || !initialLoadSettledRef.current) {
          pendingSseCatalogVerRef.current = Math.max(pendingSseCatalogVerRef.current, nextVer);
          return;
        }
        void applyNewCatalogVersion(nextVer);
      }
    };

    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const sseConnected = Boolean(
        (window as Window & { __playonSseConnected?: boolean }).__playonSseConnected
      );
      if (sseConnected) return;
      void checkCatalogVersion(15_000);
    }, 60_000);
    const syncUserStateIfIdle = () => {
      if (playingMediaIdRef.current || tvPlayingMediaIdRef.current) return;
      if (authState.requireAuthForMedia && !authState.user) return;
      const now = Date.now();
      if (now - lastProgressFocusRefreshRef.current < 4000) return;
      lastProgressFocusRefreshRef.current = now;
      refreshProgress(activeProfileId, authToken, authState.user?.id, {
        authoritative: true,
      }).catch(() => {});
      refreshWatchlist(activeProfileId, authToken, authState.user?.id).catch(() => {});
      refreshFavorites(activeProfileId, authToken, authState.user?.id).catch(() => {});
      void refreshNotifications(authToken, activeProfileId);
    };
    const onSseUserSync = (event: Event) => {
      if (authState.requireAuthForMedia && !authState.user) return;
      const detail = (
        event as CustomEvent<{
          kind?: 'progress' | 'watchlist' | 'favorites';
          profileId?: string;
          mediaId?: string | null;
          cleared?: boolean;
          sourceTabId?: string;
        }>
      ).detail;
      if (!detail?.kind) return;
      if (detail.sourceTabId && detail.sourceTabId === getClientTabSyncId()) return;
      if (detail.profileId && detail.profileId !== activeProfileIdRef.current) return;
      if (detail.kind === 'progress') {
        void refreshProgress(activeProfileIdRef.current, authToken, authState.user?.id, {
          authoritative: true,
          clearedMediaIds: detail.cleared && detail.mediaId ? [detail.mediaId] : undefined,
          clearAll: Boolean(detail.cleared && !detail.mediaId),
        });
      } else if (detail.kind === 'watchlist') {
        void refreshWatchlist(activeProfileIdRef.current, authToken, authState.user?.id);
      } else if (detail.kind === 'favorites') {
        void refreshFavorites(activeProfileIdRef.current, authToken, authState.user?.id);
      }
    };
    const onFocus = () => {
      const sseConnected = Boolean(
        (window as Window & { __playonSseConnected?: boolean }).__playonSseConnected
      );
      checkCatalogVersion(sseConnected ? 60_000 : 30_000).catch(() => {});
      syncUserStateIfIdle();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        const sseConnected = Boolean(
          (window as Window & { __playonSseConnected?: boolean }).__playonSseConnected
        );
        checkCatalogVersion(sseConnected ? 60_000 : 30_000).catch(() => {});
        syncUserStateIfIdle();
      }
    };
    window.addEventListener('playon-catalog-version', onSseCatalogVersion);
    window.addEventListener('playon-user-sync', onSseUserSync);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('playon-catalog-version', onSseCatalogVersion);
      window.removeEventListener('playon-user-sync', onSseUserSync);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [authToken, activeProfileId, authState.requireAuthForMedia, authState.user]);

  useEffect(() => {
    if (previousAppModeRef.current === appMode) return;
    previousAppModeRef.current = appMode;
    if (authState.requireAuthForMedia && !authState.user) return;
    void refreshProgress(activeProfileId, authToken, authState.user?.id, {
      authoritative: true,
    });
    void refreshWatchlist(activeProfileId, authToken, authState.user?.id);
    void refreshFavorites(activeProfileId, authToken, authState.user?.id);
  }, [appMode, activeProfileId, authToken, authState.requireAuthForMedia, authState.user]);

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        focusHomeSearch();
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  useEffect(() => {
    let lastHiddenAt = 0;
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        reseedShuffleSeeds();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAt = Date.now();
      } else if (document.visibilityState === 'visible' && lastHiddenAt > 0) {
        if (Date.now() - lastHiddenAt >= 15_000) {
          reseedShuffleSeeds();
        }
        lastHiddenAt = 0;
      }
    };
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reseedShuffleSeeds]);

  const isHostAdminOnly = appMode === 'host';
  const isRemoteClientOnly = appMode === 'client';
  const isAdmin = Boolean(
    authState.user && authState.user.role === 'admin' && authState.user.id !== 'pin-admin'
  );
  const accessExpiresAt = authState.user?.accessExpiresAt;
  const accessExpirationMs = accessExpiresAt ? Date.parse(accessExpiresAt) : NaN;
  const accessDaysRemaining = Number.isFinite(accessExpirationMs)
    ? Math.max(0, Math.ceil((accessExpirationMs - accessClockMs) / 86_400_000))
    : null;
  const isBlockedByAuthGate = authState.requireAuthForMedia && !authState.user;

  useEffect(() => {
    if (!authState.user || isAdmin || !Number.isFinite(accessExpirationMs)) return;
    const timer = window.setInterval(() => setAccessClockMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [accessExpirationMs, authState.user, isAdmin]);

  const clientPermissions = useMemo<ClientPermissions>(() => {
    const u = authState.user;
    if (!u || isAdmin) {
      return {
        canWatchMedia: true,
        canAccessMusic: Boolean(u && u.role === 'admin'),
        canDownloadOffline: true,
        canCastTv: true,
        canUseWatchParty: true,
        canManageProfiles: true,
        canChangeTranscode: true,
        canViewHistory: true,
        canSeeDiscover: true,
      };
    }
    const p = u.permissions;
    return {
      canWatchMedia: p?.canWatchMedia !== false,
      canAccessMusic: u.role === 'admin' || p?.canAccessMusic === true,
      canDownloadOffline: p?.canDownloadOffline !== false,
      canCastTv: p?.canCastTv !== false,
      canUseWatchParty: p?.canUseWatchParty !== false,
      canManageProfiles: p?.canManageProfiles !== false,
      canChangeTranscode: p?.canChangeTranscode !== false,
      canViewHistory: p?.canViewHistory !== false,
      canSeeDiscover: p?.canSeeDiscover !== false,
    };
  }, [authState.user, isAdmin]);

  const effectiveAllowOffline =
    Boolean(privacy?.allowOfflineDownloads) && clientPermissions.canDownloadOffline;
  const effectiveDisableHistory =
    Boolean(privacy?.disableHistory) || !clientPermissions.canViewHistory;
  const effectiveDisableHistoryRef = useRef(effectiveDisableHistory);
  effectiveDisableHistoryRef.current = effectiveDisableHistory;
  const canWatchMediaRef = useRef(clientPermissions.canWatchMedia);
  canWatchMediaRef.current = clientPermissions.canWatchMedia;

  useEffect(() => {
    if (activeTab === 'discover' && !clientPermissions.canSeeDiscover) {
      setActiveTab('home');
    } else if (activeTab === 'music' && !clientPermissions.canAccessMusic) {
      setActiveTab('home');
    } else if (activeTab === 'cast' && !clientPermissions.canCastTv) {
      setActiveTab('home');
    }
  }, [
    activeTab,
    clientPermissions.canAccessMusic,
    clientPermissions.canSeeDiscover,
    clientPermissions.canCastTv,
  ]);

  const vaultIdSet = useMemo(
    () => new Set(vaultEntries.map((entry) => entry.mediaId)),
    [vaultEntries]
  );

  const fetchStreamTicket = useCallback(async (mediaId: string): Promise<string | null> => {
    const token = authTokenRef.current;
    if (!token) return null;
    try {
      const device = getClientDeviceMeta();
      const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/stream-ticket`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${token}`,
          'x-device-id': device.deviceId,
          'x-device-name': device.deviceName,
        },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { ticket?: string };
      return data.ticket || null;
    } catch {
      return null;
    }
  }, []);

  const openMediaPlayer = useCallback(async (
    item: MediaItem,
    trailerOrOpts: boolean | { trailer?: boolean; startFromBeginning?: boolean } = false
  ) => {
    if (!canWatchMediaRef.current) {
      setPermissionNotice(
        'La lecture média est désactivée pour votre compte par l’administrateur.'
      );
      return;
    }
    const opts =
      typeof trailerOrOpts === 'boolean' ? { trailer: trailerOrOpts } : trailerOrOpts;
    const hasToken = Boolean(authTokenRef.current);
    const reqSeq = ++playingTicketReqSeqRef.current;
    playingMediaIdRef.current = item.id;
    setPermissionNotice('');
    setPlayTrailerInitial(Boolean(opts.trailer));
    setPlayStartFromBeginning(Boolean(opts.startFromBeginning));
    setPlayingMedia(item);
    setPlayingTicket(null);
    setPlayingTicketLoading(hasToken);
    const ticket = await fetchStreamTicket(item.id);
    if (playingTicketReqSeqRef.current !== reqSeq || playingMediaIdRef.current !== item.id) {
      return;
    }
    setPlayingTicket(ticket);
    setPlayingTicketLoading(false);
  }, [fetchStreamTicket]);

  const handlePlayMusic = useCallback(
    (
      item: MediaItem,
      queue: MediaItem[],
      _shuffle: boolean,
      repeatMode: MusicRepeatMode
    ) => {
      setMusicPlaybackQueue(queue);
      setMusicShuffleEnabled(_shuffle);
      setMusicRepeatMode(repeatMode);
      void openMediaPlayer(item, false);
    },
    [openMediaPlayer]
  );

  const handleMusicShuffleChange = (enabled: boolean) => {
    setMusicShuffleEnabled(enabled);
    if (!playingMedia || playingMedia.mediaKind !== 'audio') return;
    setMusicPlaybackQueue((queue) =>
      buildMusicPlaybackQueue(queue, playingMedia.id, enabled)
    );
  };

  const openMediaDetail = useCallback((item: MediaItem, seasonNumber?: number) => {
    startTransition(() => {
      setActiveCollectionId(null);
      setDetailContext({
        mediaId: item.id,
        seasonNumber:
          seasonNumber ?? (isSeriesCatalogEntry(item) ? item.seasonNumber || 1 : undefined),
      });
      setActiveTab((prev) => (prev !== 'home' ? 'home' : prev));
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleStopPlayer = (stoppedMedia: MediaItem) => {
    if (watchParty) {
      leaveWatchParty();
    }
    setPlayingMedia(null);
    setPlayingTicket(null);
    setPlayingTicketLoading(false);
    setPlayTrailerInitial(false);
    setPlayStartFromBeginning(false);
    setMusicPlaybackQueue([]);
    setActiveCollectionId(null);
    if (stoppedMedia.mediaKind === 'audio' && stoppedMedia.category === 'Musique') {
      setDetailContext(null);
      if (activeTab !== 'music') setActiveTab('music');
    } else {
      setDetailContext({
        mediaId: stoppedMedia.id,
        seasonNumber: isSeriesCatalogEntry(stoppedMedia) ? stoppedMedia.seasonNumber || 1 : undefined,
      });
      if (activeTab !== 'home') {
        setActiveTab('home');
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (!effectiveDisableHistory) {
      window.setTimeout(() => {
        void refreshProgress();
      }, 450);
    }
  };

  const handleSaveToVault = async (item: MediaItem) => {
    setDownloadingIds((prev) => ({ ...prev, [item.id]: 0 }));
    try {
      const ticket = await fetchStreamTicket(item.id);
      await downloadMediaToVault(
        item,
        (pct) => setDownloadingIds((prev) => ({ ...prev, [item.id]: pct })),
        { authToken, streamTicket: ticket }
      );
      await refreshVault();
    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : 'Impossible de télécharger ce média dans le coffre hors ligne.'
      );
    } finally {
      setDownloadingIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const handleRemoveFromVault = async (mediaId: string) => {
    await removeVaultMedia(mediaId);
    await refreshVault();
  };

  const handleClearVault = async () => {
    if (vaultEntries.length === 0 || isClearingVault) return;
    if (Object.keys(downloadingIds).length > 0) {
      window.alert('Attends la fin des téléchargements en cours avant de vider le coffre.');
      return;
    }
    if (
      !window.confirm(
        `Supprimer les ${vaultEntries.length} copies hors ligne de cet appareil ? Les fichiers source sur le serveur ne seront pas touchés.`
      )
    ) {
      return;
    }

    setIsClearingVault(true);
    try {
      await clearVaultMedia();
      setVaultEntries([]);
    } catch (error) {
      window.alert(
        error instanceof Error
          ? `Impossible de vider le coffre hors ligne : ${error.message}`
          : 'Impossible de vider le coffre hors ligne.'
      );
    } finally {
      setIsClearingVault(false);
    }
  };

  const handleAuthenticated = async (user: PublicUser, token: string) => {
    const wasBlocked = authState.requireAuthForMedia && !authState.user;
    reseedShuffleSeeds();
    persistAuthToken(token);
    setActiveProgressAccountId(user.id);
    syncDlnaCastOwner(user.id);
    const nextProf = getActiveProfileId(user.id);
    setActiveProfileIdState(nextProf);
    setProgressMap(getProgressMap(nextProf, user.id));
    setWatchlist(getWatchlist(nextProf, user.id));
    setFavorites(getFavorites(nextProf, user.id));
    setAuthModalOpen(false);
    clearAuthQueryParamsFromUrl();
    setPartyUserName(user.displayName);
    await loadInitialData(token);
    if (wasBlocked) {
      setSplashOpen(true);
    }
  };

  const handleLogout = async () => {
    if (watchParty) {
      leaveWatchParty();
    }
    disconnectCastSession();
    clearDlnaCastSession();
    await fetch('/api/auth/logout', { method: 'POST', cache: 'no-store' }).catch(() => {});
    persistAuthToken(null);
    setActiveProgressAccountId(null);
    setActiveProfileIdState('default');
    setProgressMap({});
    setWatchlist([]);
    setFavorites([]);
    setFamilyProfiles([]);
    setPlayingMedia(null);
    setPlayingTicket(null);
    setPlayingTicketLoading(false);
    await loadInitialData(null);
  };

  const disconnectCastSession = () => {
    castSourceRef.current?.close();
    castSourceRef.current = null;
    setActiveCastCode('');
    setPairedSession(null);
  };

  const joinCastSession = async (rawCode: string) => {
    const code = rawCode.replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) {
      throw new Error('Code à 6 chiffres requis.');
    }
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/cast/session/${encodeURIComponent(code)}`, {
      headers,
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Session TV introuvable.');
    }
    const state = (await res.json()) as CastSessionState;
    setActiveCastCode(code);
    setPairedSession(state);

    castSourceRef.current?.close();
    const src = new EventSource(`/api/cast/events/${encodeURIComponent(code)}`);
    src.onmessage = (evt) => {
      try {
        const next = JSON.parse(evt.data) as CastSessionState;
        if (next && /^\d{6}$/.test(next.code || '')) {
          setPairedSession(next);
        }
      } catch {
        // Ignore
      }
    };
    castSourceRef.current = src;
  };

  const sendCastCommandToCode = async (
    rawCode: string,
    action: 'load' | 'play' | 'pause' | 'seek' | 'volume' | 'mute' | 'stop',
    payload?: { mediaId?: string; positionSec?: number; volume?: number; muted?: boolean }
  ) => {
    const code = rawCode.replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) {
      throw new Error('Aucune TV jumelée. Entrez le code à 6 chiffres.');
    }
    if (code !== activeCastCode) {
      await joinCastSession(code);
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/cast/command', {
      method: 'POST',
      headers,
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({ code, action, ...payload }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Échec de la commande Cast.');
    }
    const updated = (await res.json()) as CastSessionState;
    setPairedSession(updated);
  };

  const subscribeWatchParty = (
    roomCode: string,
    pid: string,
    itemsSource: MediaItem[] = catalogRef.current
  ) => {
    partySourceRef.current?.close();
    partyParticipantIdRef.current = pid;
    setWatchPartyConnection('reconnecting');
    const src = new EventSource(
      `/api/watch-party/events/${encodeURIComponent(roomCode)}?participantId=${encodeURIComponent(pid)}`
    );
    src.onopen = () => setWatchPartyConnection('connected');
    src.onerror = () => {
      setWatchPartyConnection(
        src.readyState === EventSource.CLOSED ? 'disconnected' : 'reconnecting'
      );
    };
    src.onmessage = (evt) => {
      try {
        const nextState = JSON.parse(evt.data) as WatchPartyState;
        setWatchParty(nextState);
        if (nextState.mediaId) {
          const list = catalogRef.current.length > 0 ? catalogRef.current : itemsSource;
          const target = list.find((m) => m.id === nextState.mediaId);
          if (target && playingMediaIdRef.current && playingMediaIdRef.current !== target.id) {
            playingMediaIdRef.current = target.id;
            fetchStreamTicket(target.id)
              .then((ticket) => {
                if (ticket !== null) setPlayingTicket(ticket);
              })
              .catch(() => {});
            setPlayStartFromBeginning(true);
            setPlayingMedia(target);
          }
        }
      } catch {
        // Ignore
      }
    };
    partySourceRef.current = src;
  };

  const createWatchParty = async (options: CreateWatchPartyOptions) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/watch-party/create', {
      method: 'POST',
      headers,
      body: JSON.stringify(options),
    });
    const data = (await res.json().catch(() => ({}))) as {
      state?: WatchPartyState;
      participantId?: string;
      error?: string;
    };
    if (!res.ok || !data.state || !data.participantId) {
      throw new Error(data.error || 'Impossible de créer le salon.');
    }
    setPartyUserName(options.userName);
    setWatchParty(data.state);
    setWatchPartyConnection('reconnecting');
    subscribeWatchParty(data.state.roomCode, data.participantId);
  };

  const joinWatchParty = async (
    roomCode: string,
    userName: string,
    itemsSource: MediaItem[] = catalogRef.current
  ) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/watch-party/join', {
      method: 'POST',
      headers,
      body: JSON.stringify({ roomCode, userName }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      state?: WatchPartyState;
      participantId?: string;
      error?: string;
    };
    if (!res.ok || !data.state || !data.participantId) {
      throw new Error(data.error || 'Salon introuvable.');
    }
    setPartyUserName(userName);
    setWatchParty(data.state);
    setWatchPartyConnection('reconnecting');
    subscribeWatchParty(data.state.roomCode, data.participantId, itemsSource);
    const joinedMediaId = data.state.mediaId;
    if (joinedMediaId) {
      const list = itemsSource.length > 0 ? itemsSource : catalogRef.current;
      const target = list.find((m) => m.id === joinedMediaId);
      if (target) await openMediaPlayer(target, false);
    }
  };

  const syncWatchParty = async (patch: {
    mediaId?: string;
    autoPlayNextEpisode?: boolean;
    status?: 'playing' | 'paused';
    positionSec?: number;
  }) => {
    if (!watchParty) return;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const response = await fetch('/api/watch-party/sync', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        roomCode: watchParty.roomCode,
        updatedBy: partyUserName,
        ...patch,
      }),
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Impossible de synchroniser le salon.');
    }
  };

  const sendPartyChat = async (text: string) => {
    if (!watchParty) return;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    await fetch('/api/watch-party/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        roomCode: watchParty.roomCode,
        author: partyUserName,
        text,
      }),
    });
  };

  const leaveWatchParty = () => {
    const activeCode = watchParty?.roomCode;
    const pid = partyParticipantIdRef.current;
    partySourceRef.current?.close();
    partySourceRef.current = null;
    partyParticipantIdRef.current = '';
    setWatchParty(null);
    setWatchPartyConnection('idle');
    if (activeCode) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      fetch('/api/watch-party/leave', {
        method: 'POST',
        headers,
        keepalive: true,
        body: JSON.stringify({ roomCode: activeCode, participantId: pid }),
      }).catch(() => {});
    }
  };

  const handleDeleteMedia = async (item: MediaItem) => {
    if (item.isSample) return;
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/media/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        headers,
      });
      if (res.status === 401) {
        setIsLocked(true);
        setAuthModalOpen(true);
        return;
      }
      if (res.ok) {
        setCatalog((prev) => prev.filter((entry) => entry.id !== item.id));
      }
    } catch {
      // Ignore
    }
  };

  const handleToggleSeasonalExclusion = useCallback(
    async (themeId: string, mediaIdOrIds: string | string[], excluded: boolean) => {
      const mediaIds = Array.from(
        new Set(
          (Array.isArray(mediaIdOrIds) ? mediaIdOrIds : [mediaIdOrIds])
            .map((id) => id.trim())
            .filter(Boolean)
        )
      );
      if (!isAdmin || !isSeasonalThemeShelfId(themeId) || mediaIds.length === 0) return;
      let previousExclusions: SeasonalExclusionsMap = {};
      let previousInclusions: SeasonalInclusionsMap = {};
      setSeasonalExclusions((prev) => {
        previousExclusions = prev;
        const next = { ...prev };
        const set = new Set(next[themeId] || []);
        for (const id of mediaIds) {
          if (excluded) {
            set.add(id);
          } else {
            set.delete(id);
          }
        }
        if (set.size > 0) {
          next[themeId] = Array.from(set);
        } else {
          delete next[themeId];
        }
        return next;
      });
      if (excluded) {
        setSeasonalInclusions((prev) => {
          previousInclusions = prev;
          const next = { ...prev };
          const set = new Set(next[themeId] || []);
          for (const id of mediaIds) {
            set.delete(id);
          }
          if (set.size > 0) {
            next[themeId] = Array.from(set);
          } else {
            delete next[themeId];
          }
          return next;
        });
      }
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch('/api/admin/seasonal-exclusions', {
          method: 'POST',
          headers,
          body: JSON.stringify({ themeId, mediaIds, excluded }),
        });
        if (res.status === 401) {
          setSeasonalExclusions(previousExclusions);
          if (excluded) setSeasonalInclusions(previousInclusions);
          setIsLocked(true);
          setAuthModalOpen(true);
          return;
        }
        if (!res.ok) {
          setSeasonalExclusions(previousExclusions);
          if (excluded) setSeasonalInclusions(previousInclusions);
          return;
        }
        const data = (await res.json().catch(() => null)) as {
          seasonalExclusions?: SeasonalExclusionsMap;
          seasonalInclusions?: SeasonalInclusionsMap;
        } | null;
        if (data?.seasonalExclusions && typeof data.seasonalExclusions === 'object') {
          setSeasonalExclusions(data.seasonalExclusions);
        }
        if (data?.seasonalInclusions && typeof data.seasonalInclusions === 'object') {
          setSeasonalInclusions(data.seasonalInclusions);
        }
      } catch {
        setSeasonalExclusions(previousExclusions);
        if (excluded) setSeasonalInclusions(previousInclusions);
      }
    },
    [authToken, isAdmin]
  );

  const handleToggleSeasonalInclusion = useCallback(
    async (themeId: string, mediaIdOrIds: string | string[], included: boolean) => {
      const mediaIds = Array.from(
        new Set(
          (Array.isArray(mediaIdOrIds) ? mediaIdOrIds : [mediaIdOrIds])
            .map((id) => id.trim())
            .filter(Boolean)
        )
      );
      if (!isAdmin || !isSeasonalThemeShelfId(themeId) || mediaIds.length === 0) return;
      let previousInclusions: SeasonalInclusionsMap = {};
      let previousExclusions: SeasonalExclusionsMap = {};
      setSeasonalInclusions((prev) => {
        previousInclusions = prev;
        const next = { ...prev };
        const set = new Set(next[themeId] || []);
        for (const id of mediaIds) {
          if (included) {
            set.add(id);
          } else {
            set.delete(id);
          }
        }
        if (set.size > 0) {
          next[themeId] = Array.from(set);
        } else {
          delete next[themeId];
        }
        return next;
      });
      if (included) {
        setSeasonalExclusions((prev) => {
          previousExclusions = prev;
          const next = { ...prev };
          const set = new Set(next[themeId] || []);
          for (const id of mediaIds) {
            set.delete(id);
          }
          if (set.size > 0) {
            next[themeId] = Array.from(set);
          } else {
            delete next[themeId];
          }
          return next;
        });
      }
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch('/api/admin/seasonal-inclusions', {
          method: 'POST',
          headers,
          body: JSON.stringify({ themeId, mediaIds, included }),
        });
        if (res.status === 401) {
          setSeasonalInclusions(previousInclusions);
          if (included) setSeasonalExclusions(previousExclusions);
          setIsLocked(true);
          setAuthModalOpen(true);
          return;
        }
        if (!res.ok) {
          setSeasonalInclusions(previousInclusions);
          if (included) setSeasonalExclusions(previousExclusions);
          return;
        }
        const data = (await res.json().catch(() => null)) as {
          seasonalInclusions?: SeasonalInclusionsMap;
          seasonalExclusions?: SeasonalExclusionsMap;
        } | null;
        if (data?.seasonalInclusions && typeof data.seasonalInclusions === 'object') {
          setSeasonalInclusions(data.seasonalInclusions);
        }
        if (data?.seasonalExclusions && typeof data.seasonalExclusions === 'object') {
          setSeasonalExclusions(data.seasonalExclusions);
        }
      } catch {
        setSeasonalInclusions(previousInclusions);
        if (included) setSeasonalExclusions(previousExclusions);
      }
    },
    [authToken, isAdmin]
  );

  const handleUnlockWithPin = async (pin: string): Promise<boolean> => {
    try {
      const res = await fetch('/api/auth/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { unlocked: boolean; token?: string };
      if (data.unlocked && data.token) {
        persistAuthToken(data.token);
        setIsLocked(false);
        await loadInitialData(data.token);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const handleSaveNetwork = async (patch: Partial<NetworkStatus>) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/network', {
      method: 'POST',
      headers,
      body: JSON.stringify(patch),
    });
    if (res.status === 401) {
      setIsLocked(true);
      throw new Error('Unauthorized');
    }
    if (!res.ok) throw new Error('Save failed');
    setNetwork((await res.json()) as NetworkStatus);
  };

  const handleSavePrivacy = async (patch: Partial<PrivacyConfig> & { newPin?: string }) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/privacy', {
      method: 'POST',
      headers,
      body: JSON.stringify(patch),
    });
    if (res.status === 401) {
      setIsLocked(true);
      throw new Error('Unauthorized');
    }
    if (!res.ok) throw new Error('Privacy save failed');
    const data = (await res.json()) as { privacy: PrivacyConfig; token?: string };
    setPrivacy(data.privacy);
    setAuthState((prev) => ({
      ...prev,
      requireAuthForMedia: data.privacy.requireAuthForMedia,
      allowSelfRegistration: data.privacy.allowSelfRegistration,
      requireInviteCode: data.privacy.requireInviteCode,
    }));
    if (data.token) {
      persistAuthToken(data.token);
      setIsLocked(false);
    }
  };

  const handleConnectRemoteServer = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = remoteServerInput.trim().replace(/\/$/, '');
    if (!cleaned.startsWith('http://') && !cleaned.startsWith('https://')) return;
    window.location.href = `${cleaned}/?mode=client`;
  };

  const getProvenanceLabel = (item: MediaItem) =>
    item.sourceLabel ||
    (item.originType === 'upload' ? 'Import manuel' : 'Dossier hôte');

  const getMediaActors = (item: MediaItem): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    const pushActor = (raw: string) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(cleaned);
    };
    if (Array.isArray(item.actors)) {
      for (const actor of item.actors) {
        pushActor(actor);
      }
    }
    if (out.length === 0 && item.description && item.description.includes('Avec')) {
      const match = /(?:^|·\s*)Avec\s+([^·.\n]+)/i.exec(item.description);
      if (match?.[1]) {
        for (const actor of match[1].split(',')) {
          pushActor(actor);
        }
      }
    }
    return out;
  };

  const libraryCatalog = useMemo(
    () => filterMediaLibraryCatalog(catalog),
    [catalog]
  );

  const allSearchableMedia = useMemo(() => {
    if (vaultEntries.length === 0) return libraryCatalog;
    const seen = new Set<string>();
    const merged: MediaItem[] = [];
    for (const item of libraryCatalog) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
    for (const entry of vaultEntries) {
      if (entry.media.category === 'Musique') continue;
      if (!seen.has(entry.media.id)) {
        seen.add(entry.media.id);
        merged.push(entry.media);
      }
    }
    return merged;
  }, [libraryCatalog, vaultEntries]);

  const yearOptions = useMemo(() => {
    const years = new Set<number>();
    for (const item of allSearchableMedia) {
      if (Number.isFinite(item.year) && item.year > 1900) {
        years.add(item.year);
      }
    }
    return Array.from(years)
      .sort((a, b) => b - a)
      .map(String);
  }, [allSearchableMedia]);

  const actorOptions = useMemo(() => {
    const actorsMap = new Map<string, string>();
    for (const item of allSearchableMedia) {
      const hasActors = Array.isArray(item.actors) && item.actors.length > 0;
      const hasDescAvec = Boolean(item.description && item.description.includes('Avec'));
      if (!hasActors && !hasDescAvec) continue;
      for (const actor of getMediaActors(item)) {
        const key = actor.toLowerCase();
        if (!actorsMap.has(key)) actorsMap.set(key, actor);
      }
    }
    return Array.from(actorsMap.values()).sort(FR_SORT_COLLATOR.compare);
  }, [allSearchableMedia]);

  const isSeriesLibraryView =
    selectedCategory === 'Séries' ||
    selectedShelf?.category === 'Séries' ||
    selectedShelf?.filterKind === 'recent-series' ||
    selectedShelf?.filterKind === 'recent-seasons';

  const isFilteredViewActive =
    Boolean(deferredSearchQuery.trim()) ||
    Boolean(selectedShelf) ||
    selectedCategory !== 'Tous' ||
    selectedYear !== 'Toutes' ||
    selectedActor !== 'Tous' ||
    (isAdmin && !isSeriesLibraryView && selectedProvenance !== 'Toutes');

  const provenanceOptions = useMemo(() => {
    if (!isAdmin || !isFilteredViewActive) return [];
    const counts = new Map<string, number>();
    for (const item of allSearchableMedia) {
      const label = getProvenanceLabel(item);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => FR_SORT_COLLATOR.compare(a[0], b[0]));
  }, [allSearchableMedia, isAdmin, isFilteredViewActive]);

  const watchlistLookup = useMemo(() => buildWatchCollectionLookup(watchlist), [watchlist]);
  const favoritesLookup = useMemo(() => buildWatchCollectionLookup(favorites), [favorites]);
  const seriesWatchLookup = useMemo(
    () => (isFilteredViewActive ? buildSeriesWatchLookup(catalog, progressMap) : null),
    [catalog, isFilteredViewActive, progressMap]
  );

  const hasSearchQuery = Boolean(deferredSearchQuery.trim());

  const indexedSearchableMedia = useMemo(() => {
    if (!hasSearchQuery) return [];
    const normalize = (value?: string | number | null) =>
      String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    return allSearchableMedia.map((item) => {
      const actors = getMediaActors(item);
      const actorsLower = actors.map((actor) => actor.toLowerCase());
      const isSeries = isSeriesCatalogEntry(item);
      const provenanceLabel = isAdmin ? getProvenanceLabel(item) : '';
      const haystack = normalize(
        [
          item.title,
          item.subtitle,
          item.description,
          item.category,
          ...(isAdmin
            ? [
                getMediaFolderBreadcrumb(item),
                item.sourcePath,
                item.sourceLabel,
                provenanceLabel,
              ]
            : []),
          item.mediaKind,
          item.year,
          item.codec,
          item.resolution,
          item.filename,
          item.seriesName,
          item.artistName,
          ...actors,
          formatSeriesEpisodeLabel(item),
        ].join(' ')
      );
      return {
        item,
        isSeries,
        actorsLower,
        provenanceLabel,
        haystack,
      };
    });
  }, [allSearchableMedia, hasSearchQuery, isAdmin]);

  const selectedShelfExcludedIdSet = useMemo(() => {
    if (!selectedShelf || !isSeasonalThemeShelfId(selectedShelf.id)) return null;
    const ids = seasonalExclusions[selectedShelf.id];
    return ids && ids.length > 0 ? new Set(ids) : null;
  }, [seasonalExclusions, selectedShelf]);

  const selectedShelfExcludedSeriesKeys = useMemo(() => {
    if (!selectedShelfExcludedIdSet || selectedShelfExcludedIdSet.size === 0) return null;
    const keys = new Set<string>();
    for (const item of catalog) {
      if (!selectedShelfExcludedIdSet.has(item.id)) continue;
      if (!isSeriesCatalogEntry(item)) continue;
      const sKey = normalizeSeriesKey(item.seriesName || extractSeriesBaseName(item));
      if (sKey) keys.add(sKey);
    }
    return keys.size > 0 ? keys : null;
  }, [catalog, selectedShelfExcludedIdSet]);

  const selectedShelfIncludedIdSet = useMemo(() => {
    if (!selectedShelf || !isSeasonalThemeShelfId(selectedShelf.id)) return null;
    const ids = seasonalInclusions[selectedShelf.id];
    return ids && ids.length > 0 ? new Set(ids) : null;
  }, [seasonalInclusions, selectedShelf]);

  const selectedShelfItemIdSet = useMemo(() => {
    if (!selectedShelf?.itemIds) return null;
    const mergedIds = new Set<string>(selectedShelf.itemIds);
    if (selectedShelfIncludedIdSet) {
      for (const id of selectedShelfIncludedIdSet) {
        mergedIds.add(id);
      }
    }
    if (!selectedShelfExcludedIdSet || selectedShelfExcludedIdSet.size === 0) {
      return mergedIds;
    }
    const seriesKeyById = selectedShelfExcludedSeriesKeys
      ? new Map<string, string>(
          catalog
            .filter((item) => isSeriesCatalogEntry(item))
            .map((item) => [
              item.id,
              normalizeSeriesKey(item.seriesName || extractSeriesBaseName(item)),
            ])
        )
      : null;
    return new Set(
      Array.from(mergedIds).filter((id) => {
        if (selectedShelfExcludedIdSet.has(id)) return false;
        if (selectedShelfExcludedSeriesKeys && seriesKeyById) {
          const sKey = seriesKeyById.get(id);
          if (sKey && selectedShelfExcludedSeriesKeys.has(sKey)) return false;
        }
        return true;
      })
    );
  }, [
    catalog,
    selectedShelf,
    selectedShelfExcludedIdSet,
    selectedShelfExcludedSeriesKeys,
    selectedShelfIncludedIdSet,
  ]);

  const filteredCatalog = useMemo(() => {
    if (!isFilteredViewActive) return [];

    const tokens = hasSearchQuery
      ? deferredSearchQuery
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim()
          .split(/\s+/)
          .filter(Boolean)
      : [];
    const selectedActorLower = selectedActor !== 'Tous' ? selectedActor.toLowerCase() : '';
    const checkProvenance = isAdmin && !isSeriesLibraryView && selectedProvenance !== 'Toutes';

    const matchesFilters = (
      item: MediaItem,
      isSeries: boolean,
      actorsLower: string[] | null,
      provenanceLabel: string | null
    ) => {
      const catOk =
        selectedCategory === 'Tous' ||
        (selectedCategory === 'Favoris'
          ? isMediaInCollectionLookup(favoritesLookup, item, isSeries)
          : selectedCategory === 'Hors-ligne (App)'
            ? vaultIdSet.has(item.id)
            : selectedCategory === 'Films & Médias'
              ? !isSeries
              : selectedCategory === 'Séries'
                ? isSeries
                : !isSeries && item.category === selectedCategory);
      if (!catOk) return false;

      if (selectedShelf) {
        if (selectedShelfItemIdSet) {
          if (!selectedShelfItemIdSet.has(item.id)) return false;
        } else {
          const itemCat = isSeries ? 'Séries' : item.category || 'Film';
          if (itemCat !== selectedShelf.category) return false;
          if (getPrimaryShelfGenre(item) !== selectedShelf.genre) return false;
        }
      }
      if (selectedYear !== 'Toutes') {
        const effectiveFilterYear =
          item.year && item.year > 1900
            ? String(item.year)
            : /^\d{4}/.test(item.releaseDate?.trim() || '')
              ? item.releaseDate!.trim().slice(0, 4)
              : '';
        if (effectiveFilterYear !== selectedYear) {
          return false;
        }
      }
      if (selectedActorLower) {
        const list = actorsLower ?? getMediaActors(item).map((a) => a.toLowerCase());
        if (!list.includes(selectedActorLower)) return false;
      }
      if (checkProvenance) {
        const prov = provenanceLabel ?? getProvenanceLabel(item);
        if (prov !== selectedProvenance) return false;
      }
      return true;
    };

    const results: MediaItem[] = [];
    if (tokens.length > 0) {
      for (const entry of indexedSearchableMedia) {
        if (!matchesFilters(entry.item, entry.isSeries, entry.actorsLower, entry.provenanceLabel)) {
          continue;
        }
        if (!tokens.every((token) => entry.haystack.includes(token))) {
          continue;
        }
        results.push(entry.item);
      }
    } else {
      for (const item of allSearchableMedia) {
        const isSeries = isSeriesCatalogEntry(item);
        if (!matchesFilters(item, isSeries, null, null)) {
          continue;
        }
        results.push(item);
      }
    }
    return results;
  }, [
    allSearchableMedia,
    deferredSearchQuery,
    favoritesLookup,
    hasSearchQuery,
    indexedSearchableMedia,
    isAdmin,
    isFilteredViewActive,
    isSeriesLibraryView,
    selectedActor,
    selectedCategory,
    selectedProvenance,
    selectedShelf,
    selectedShelfItemIdSet,
    selectedYear,
    vaultIdSet,
  ]);

  const filteredDisplayGroups = useMemo(() => {
    if (!isFilteredViewActive || filteredCatalog.length === 0) return [];
    if (selectedShelf?.filterKind === 'recent-seasons' && !deferredSearchQuery.trim()) {
      const visibleIds = new Set(filteredCatalog.map((item) => item.id));
      const seasonGroups: Array<{
        item: MediaItem;
        isGroupedSeries: boolean;
        episodeCount: number;
        seasonCount: number;
        seasonNumber?: number;
      }> = [];
      for (const entry of selectedShelf.entries) {
        const sKey = normalizeSeriesKey(
          entry.item.seriesName || extractSeriesBaseName(entry.item)
        );
        const sNum = entry.seasonNumber || entry.item.seasonNumber || 1;
        const matchingVisible = filteredCatalog.some((ep) => {
          if (!visibleIds.has(ep.id)) return false;
          const epKey = normalizeSeriesKey(ep.seriesName || extractSeriesBaseName(ep));
          const epSeason =
            typeof ep.seasonNumber === 'number' && ep.seasonNumber > 0
              ? Math.trunc(ep.seasonNumber)
              : 1;
          return (sKey ? epKey === sKey : ep.id === entry.item.id) && epSeason === sNum;
        });
        if (!matchingVisible) continue;
        seasonGroups.push({
          item: entry.item,
          isGroupedSeries: true,
          episodeCount: entry.seasonEpisodeCount || 1,
          seasonCount: 1,
          seasonNumber: entry.seasonNumber,
        });
      }
      return seasonGroups;
    }

    const grouped = groupCatalogSeriesForDisplay(filteredCatalog, progressMap);
    if (selectedShelf && !deferredSearchQuery.trim()) {
      const orderById = new Map<string, number>();
      const orderBySeries = new Map<string, number>();
      const shelfYearBySeries = new Map<string, number>();
      selectedShelf.entries.forEach((entry, idx) => {
        orderById.set(entry.item.id, idx);
        const sKey = normalizeSeriesKey(
          entry.item.seriesName || extractSeriesBaseName(entry.item)
        );
        if (sKey && !orderBySeries.has(sKey)) {
          orderBySeries.set(sKey, idx);
          if (entry.item.year) shelfYearBySeries.set(sKey, entry.item.year);
        }
      });
      const ordered = [...grouped]
        .map((group) => {
          if (selectedShelf.filterKind !== 'recent-series' || !group.isGroupedSeries) {
            return group;
          }
          const sKey = normalizeSeriesKey(
            group.item.seriesName || extractSeriesBaseName(group.item)
          );
          const shelfYear = sKey ? shelfYearBySeries.get(sKey) : undefined;
          if (shelfYear && group.item.year !== shelfYear) {
            return { ...group, item: { ...group.item, year: shelfYear } };
          }
          return group;
        })
        .sort((a, b) => {
          const sKeyA = normalizeSeriesKey(
            a.item.seriesName || extractSeriesBaseName(a.item)
          );
          const sKeyB = normalizeSeriesKey(
            b.item.seriesName || extractSeriesBaseName(b.item)
          );
          const idxA =
            orderById.get(a.item.id) ??
            (sKeyA ? orderBySeries.get(sKeyA) : undefined) ??
            Number.MAX_SAFE_INTEGER;
          const idxB =
            orderById.get(b.item.id) ??
            (sKeyB ? orderBySeries.get(sKeyB) : undefined) ??
            Number.MAX_SAFE_INTEGER;
          if (idxA !== idxB) return idxA - idxB;
          return Date.parse(b.item.createdAt || '') - Date.parse(a.item.createdAt || '');
        });
      if (
        selectedShelf.filterKind === 'source' ||
        selectedShelf.filterKind === 'genre' ||
        selectedShelf.filterKind === 'all-series' ||
        selectedShelf.filterKind === 'holiday' ||
        selectedShelf.filterKind === 'remembrance' ||
        selectedShelf.filterKind === 'valentine' ||
        selectedShelf.filterKind === 'halloween'
      ) {
        return seededShuffleArray(
          ordered,
          getShelfShuffleSeed(libraryShuffleSeed, selectedShelf.id)
        );
      }
      return ordered;
    }
    if (!deferredSearchQuery.trim()) {
      return seededShuffleArray(
        grouped,
        getShelfShuffleSeed(
          libraryShuffleSeed,
          `category::${selectedCategory}::${selectedYear}::${selectedActor}`
        )
      );
    }
    return grouped;
  }, [
    deferredSearchQuery,
    filteredCatalog,
    isFilteredViewActive,
    libraryShuffleSeed,
    progressMap,
    selectedActor,
    selectedCategory,
    selectedShelf,
    selectedYear,
  ]);

  useEffect(() => {
    if (selectedShelf?.filterKind === 'recent-films') {
      setFilteredVisibleLimit(Math.max(FILTERED_GRID_PAGE_SIZE, filteredDisplayGroups.length));
      return;
    }
    setFilteredVisibleLimit(FILTERED_GRID_PAGE_SIZE);
  }, [
    deferredSearchQuery,
    filteredDisplayGroups.length,
    selectedCategory,
    selectedShelf,
    selectedYear,
    selectedActor,
    selectedProvenance,
  ]);

  useEffect(() => {
    if (!isFilteredViewActive || filteredDisplayGroups.length <= filteredVisibleLimit) return;
    const node = filteredLoadMoreRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          startTransition(() => {
            setFilteredVisibleLimit((prev) =>
              Math.min(filteredDisplayGroups.length, prev + FILTERED_GRID_PAGE_SIZE)
            );
          });
        }
      },
      { rootMargin: '320px 0px', threshold: 0 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [filteredDisplayGroups.length, filteredVisibleLimit, isFilteredViewActive]);

  const activeDetailMedia = useMemo(() => {
    if (!detailContext) return null;
    return (
      catalog.find((item) => item.id === detailContext.mediaId) ||
      vaultEntries.find((entry) => entry.mediaId === detailContext.mediaId)?.media ||
      null
    );
  }, [catalog, vaultEntries, detailContext]);
  const activeDetailAssignedThemeCount = useMemo(() => {
    if (!activeDetailMedia || activeDetailMedia.mediaKind === 'audio') return 0;
    const isSeries = isSeriesCatalogEntry(activeDetailMedia);
    const targetIds = isSeries
      ? (() => {
          const targetKey = normalizeSeriesKey(
            activeDetailMedia.seriesName || extractSeriesBaseName(activeDetailMedia)
          );
          const eps = catalog.filter(
            (ep) =>
              isSeriesCatalogEntry(ep) &&
              normalizeSeriesKey(ep.seriesName || extractSeriesBaseName(ep)) === targetKey
          );
          return eps.length > 0 ? eps.map((ep) => ep.id) : [activeDetailMedia.id];
        })()
      : [activeDetailMedia.id];
    let count = 0;
    for (const theme of SEASONAL_THEMES_META) {
      const excl = new Set(seasonalExclusions[theme.id] || []);
      const incl = new Set(seasonalInclusions[theme.id] || []);
      if (targetIds.some((id) => excl.has(id))) continue;
      if (
        targetIds.some((id) => incl.has(id)) ||
        doesItemMatchSeasonalThemeAuto(theme.id, activeDetailMedia, isSeries)
      ) {
        count += 1;
      }
    }
    return count;
  }, [activeDetailMedia, catalog, seasonalExclusions, seasonalInclusions]);
  const needsMediaCollections = Boolean(
    activeCollectionId ||
      (activeDetailMedia && !isSeriesCatalogEntry(activeDetailMedia))
  );
  const mediaCollections = useMemo(
    () => (needsMediaCollections ? buildMediaCollections(catalog, progressMap) : []),
    [catalog, needsMediaCollections, progressMap]
  );

  const featuredItem = catalog[0] || null;
  const activeDetailCollection = useMemo(() => {
    if (!activeDetailMedia || isSeriesCatalogEntry(activeDetailMedia)) return null;
    return findCollectionForMedia(mediaCollections, activeDetailMedia);
  }, [activeDetailMedia, mediaCollections]);
  const activeCollection = useMemo(() => {
    if (!activeCollectionId) return null;
    return mediaCollections.find((c) => c.id === activeCollectionId) || null;
  }, [activeCollectionId, mediaCollections]);
  const installedClientInfo = getInstalledClientAppInfo({ appMode });
  const installedClientVersion = installedClientInfo.installedClientVersion;
  const hasAvailableUpdate = useMemo(() => {
    if (!updateStatus) return false;
    if (installedClientVersion) {
      return Boolean(
        updateStatus.latestVersion &&
          compareSemverClient(updateStatus.latestVersion, installedClientVersion) > 0
      );
    }
    return Boolean(updateStatus.hasUpdate);
  }, [updateStatus, installedClientVersion]);

  const activeProfile =
    familyProfiles.find((p) => p.id === activeProfileId) || familyProfiles[0] || null;
  const resolvedWatchPartyUserName =
    (
      authState.user?.displayName ||
      authState.user?.username ||
      activeProfile?.name ||
      activeProfile?.username ||
      ''
    ).trim() || 'Hôte';
  const activeProfileLabel =
    activeProfile?.username ||
    activeProfile?.linkedUsername ||
    activeProfile?.name ||
    authState.user?.displayName ||
    'Profil';
  const needsHostSetup = isHostAdminOnly && !loadingCatalog && !authState.hasAdmin;
  const splashSubtitle =
    appMode === 'tv'
      ? 'Interface TV · Fire TV & Android TV'
      : needsHostSetup
        ? 'Initialisation Hôte Windows'
        : isHostAdminOnly
          ? 'Serveur Hôte Windows'
          : 'Serveur créé par MB';

  const renderAppShell = () => {
  if (appMode === 'tv') {
    return (
      <>
        {isBlockedByAuthGate ? (
          <div className="min-h-[100dvh] bg-[#090B10] text-[#F4F5F7] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 flex items-center justify-center">
            <div className="w-full max-w-md space-y-4">
              <DeferredAuthGatePanel
                hasAdmin={authState.hasAdmin}
                allowSelfRegistration={authState.allowSelfRegistration}
                requireInviteCode={authState.requireInviteCode}
                initialInviteCode={initialInviteCode}
                serverName={network?.serverName || 'PlayOn'}
                onAuthenticated={handleAuthenticated}
              />
            </div>
          </div>
        ) : (
          <Suspense fallback={<AppChunkFallback label="Chargement de l’interface TV…" />}>
            <LazyTvReceiverScreen
              catalog={libraryCatalog}
              castCatalog={catalog}
              progressMap={progressMap}
              watchlist={watchlist}
              favorites={favorites}
              canUseWatchParty={clientPermissions.canUseWatchParty}
              watchParty={watchParty}
              watchPartyConnection={watchPartyConnection}
              defaultWatchPartyUserName={resolvedWatchPartyUserName}
              updateStatus={updateStatus}
              activeAccountId={authState.user?.id}
              activeProfileId={activeProfileId}
              activeProfile={activeProfile}
              authToken={authToken}
              isAdmin={isAdmin}
              seasonalExclusions={seasonalExclusions}
              seasonalInclusions={seasonalInclusions}
              onToggleSeasonalExclusion={handleToggleSeasonalExclusion}
              canChangeTranscode={clientPermissions.canChangeTranscode}
              playerPreferences={playerPreferences}
              onUpdatePlayerPreferences={(patch) => {
                setPlayerPreferences(
                  savePlayerPreferences(patch, activeProfileId, playerPreferencesAccountId)
                );
              }}
              disableHistory={Boolean(privacy?.disableHistory)}
              shuffleSeed={launchShuffleSeed}
              onOpenUpdates={() => setUpdateModalOpen(true)}
              onSwitchProfile={() => setSplashOpen(true)}
              onProgressUpdated={handlePlayerProgressUpdated}
              onPlayingMediaChange={(mediaId) => {
                tvPlayingMediaIdRef.current = mediaId;
              }}
              onToggleWatched={handleToggleWatched}
              onToggleSeasonWatched={handleToggleSeasonWatched}
              onToggleWatchlist={handleToggleWatchlist}
              onToggleFavorite={handleToggleFavorite}
              onCreateWatchParty={createWatchParty}
              onJoinWatchParty={joinWatchParty}
              onLeaveWatchParty={leaveWatchParty}
              onOpenPartyMedia={(item) => openMediaPlayer(item, false)}
              onExitTvMode={
                isFireTvLockedApp
                  ? undefined
                  : () => {
                      tvPlayingMediaIdRef.current = null;
                      setAppMode('standard');
                      if (window.location.search.includes('mode=tv')) {
                        window.history.replaceState({}, '', '/');
                      }
                    }
              }
            />
          </Suspense>
        )}
        {updateModalOpen && (
          <Suspense fallback={null}>
            <LazyUpdateModal
              open={updateModalOpen}
              updateStatus={updateStatus}
              isAdmin={isAdmin}
              authToken={authToken}
              appMode={appMode}
              onClose={() => setUpdateModalOpen(false)}
              onRefreshCheck={() => refreshUpdates(true)}
            />
          </Suspense>
        )}
      </>
    );
  }

  // Dedicated Mode 1: Host Server Admin Console (?mode=host -> PlayOn-Host-Admin.exe)
  if (isHostAdminOnly) {
    // Mandatory Admin Account creation on first host launch
    if (!loadingCatalog && !authState.hasAdmin) {
      return (
        <div className="min-h-[100dvh] overflow-x-clip bg-[#090B10] text-[#F4F5F7] flex flex-col pb-[env(safe-area-inset-bottom)]">
          <header className="bg-[#090B10]/90 border-b border-white/[0.07] pt-[env(safe-area-inset-top)]">
            <div className="w-full max-w-none pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-4">
              <PlayOnWordmark size="sm" suffix="CONFIGURATION HÔTE" />
              <span className="text-xs font-mono text-[#FDBA74]">Étape obligatoire</span>
            </div>
          </header>
          <main className="flex-1 flex items-center justify-center pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] py-8">
            <div className="w-full max-w-md">
              <DeferredAuthGatePanel
                hasAdmin={false}
                allowSelfRegistration={false}
                forceClaimOnly={true}
                serverName={network?.serverName || 'PlayOn Windows Host'}
                onAuthenticated={handleAuthenticated}
              />
            </div>
          </main>
        </div>
      );
    }

    return (
      <div className="min-h-[100dvh] overflow-x-clip bg-[#090B10] text-[#F4F5F7] flex flex-col pb-[env(safe-area-inset-bottom)]">
        <header className="sticky top-0 z-30 bg-[#090B10]/90 backdrop-blur-xl border-b border-white/[0.07] pt-[env(safe-area-inset-top)]">
          <div className="w-full max-w-none pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
            <PlayOnWordmark size="sm" suffix="HOST ADMIN" />

            <div className="flex items-center gap-1.5 sm:gap-3">
              <span className="hidden sm:inline text-xs font-mono tabular-nums text-[#9AA3B2]">
                Flux actifs : {network?.activeStreams ?? 0}
              </span>
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                aria-label="Mises à jour PlayOn"
                title={
                  updateStatus?.hasUpdate
                    ? `Nouvelle mise à jour disponible : v${updateStatus.latestVersion}`
                    : updateStatus
                      ? `PlayOn v${updateStatus.currentVersion || '1.1.101'} à jour`
                      : 'Cliquer pour vérifier les mises à jour PlayOn'
                }
                className={`relative min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  updateStatus?.hasUpdate
                    ? 'bg-[#FB923C]/15 border border-[#FB923C]/45 shadow-[0_0_18px_-3px_rgba(251,146,60,0.6)]'
                    : 'hover:bg-white/[0.06]'
                }`}
              >
                <PlayOnUpdateIcon
                  className="w-5 h-5"
                  highlighted={Boolean(updateStatus?.hasUpdate)}
                />
                {updateStatus?.hasUpdate && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full playon-gradient-bg" />
                )}
              </button>
              {isAdmin && (
                <a
                  hidden
                  href="/api/downloads/windows-server"
                  download
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74] transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Pack Host (.exe)</span>
                </a>
              )}
              {isAdmin && (
                <button
                  hidden
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Importer média</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setAppMode('standard');
                  setActiveTab('home');
                  window.history.replaceState({}, '', '/');
                }}
                className="px-3 py-2 rounded-xl bg-[#11151E] border border-white/10 text-xs text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Vue Complète
              </button>
              <button
                type="button"
                onClick={() => openFamilyModal('profiles')}
                aria-label={activeProfileLabel}
                title={`Espace Famille · ${activeProfile?.name || 'Profil'}`}
                className="w-9 h-9 rounded-full shrink-0 cursor-pointer ring-2 ring-white/15 hover:ring-[#FB923C] transition-all overflow-hidden"
              >
                <ProfileAvatar
                  name={activeProfile?.name || authState.user?.displayName}
                  username={activeProfile?.username || activeProfile?.linkedUsername}
                  avatarColor={activeProfile?.avatarColor}
                  avatarUrl={activeProfile?.avatarUrl}
                  className="w-full h-full text-xs"
                />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0 w-full max-w-none pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 py-5 sm:py-8 space-y-8 sm:space-y-10">
          <DeferredNetworkPrivacyView
            authState={authState}
            authChecked={authChecked}
            catalog={catalog}
            network={network}
            privacy={privacy}
            updateStatus={updateStatus}
            authToken={authToken}
            isLocked={isLocked}
            isHostAdminOnly={true}
            isRemoteClientOnly={false}
            isSyncingCatalog={isSyncingCatalog}
            onSyncCatalog={handleSyncCatalog}
            onAuthenticated={handleAuthenticated}
            onUnlockWithPin={handleUnlockWithPin}
            onSaveNetwork={handleSaveNetwork}
            onSavePrivacy={handleSavePrivacy}
            onMediaIndexed={async () => {
              await refreshCatalog();
              void refreshNotifications();
            }}
            onMediaUpdated={(updated) => {
              const list = Array.isArray(updated) ? updated : [updated];
              if (list.length === 0) return;
              const byId = new Map(list.map((entry) => [entry.id, entry]));
              setCatalog((prev) => prev.map((item) => byId.get(item.id) || item));
            }}
            onMediaDeleted={(deletedId) => {
              setCatalog((prev) => prev.filter((item) => item.id !== deletedId));
            }}
            onTunnelUpdated={async () => {
                  await loadInitialData();
                }}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            onLogout={handleLogout}
          />
        </main>

        {editingMedia && (
          <Suspense fallback={null}>
            <LazyEditMediaModal
              media={editingMedia}
              catalog={catalog}
              authToken={authToken}
              onClose={() => setEditingMedia(null)}
              onSaved={(updated) => {
                setCatalog((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
                setEditingMedia(updated);
              }}
            />
          </Suspense>
        )}
        {uploadOpen && (
          <Suspense fallback={null}>
            <LazyUploadModal
              open={uploadOpen}
              authToken={authToken}
              onClose={() => setUploadOpen(false)}
              onUploaded={(item) => setCatalog((prev) => [item, ...prev])}
            />
          </Suspense>
        )}
        {authModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="relative w-full max-w-md">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                aria-label="Fermer"
                className="absolute right-4 top-12 p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
              <DeferredAuthGatePanel
                hasAdmin={authState.hasAdmin}
                allowSelfRegistration={authState.allowSelfRegistration}
                requireInviteCode={authState.requireInviteCode}
                initialInviteCode={initialInviteCode}
                serverName={network?.serverName || 'PlayOn'}
                onAuthenticated={handleAuthenticated}
              />
            </div>
          </div>
        )}
        {familyModalOpen && (
          <Suspense fallback={null}>
            <LazyFamilySpaceModal
              open={familyModalOpen}
              initialTab={familyModalTab}
              authState={authState}
              authToken={authToken}
              profiles={familyProfiles}
              activeProfileId={activeProfileId}
              catalog={catalog}
              progressMap={progressMap}
              disableHistory={Boolean(privacy?.disableHistory)}
              onClose={() => setFamilyModalOpen(false)}
              onSelectProfile={handleSelectProfile}
              onProfilesChanged={() => refreshFamilyProfiles()}
              onOpenAuthModal={() => setAuthModalOpen(true)}
              onLogout={handleLogout}
              onPlayMedia={(item) => openMediaPlayer(item, false)}
              onToggleWatched={handleToggleWatched}
              onClearProgress={handleClearWatchProgress}
              onClearAllProgress={handleClearAllWatchProgress}
            />
          </Suspense>
        )}
        {updateModalOpen && (
          <Suspense fallback={null}>
            <LazyUpdateModal
              open={updateModalOpen}
              updateStatus={updateStatus}
              isAdmin={isAdmin}
              authToken={authToken}
              appMode={appMode}
              onClose={() => setUpdateModalOpen(false)}
              onRefreshCheck={() => refreshUpdates(true)}
            />
          </Suspense>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] overflow-x-clip bg-[#090B10] text-[#F4F5F7] flex flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
      {/* Top Bar: Modern 3-Zone PlayOn Cinema Header */}
      <header className="sticky top-0 z-30 bg-[#090B10]/90 backdrop-blur-xl border-b border-white/[0.06] pt-[env(safe-area-inset-top)]">
        <div className="w-full max-w-none pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 h-12 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-4 md:gap-6 lg:gap-8 min-w-0">
            <button
              type="button"
              onClick={() => {
                startTransition(() => {
                  setDetailContext(null);
                  setActiveCollectionId(null);
                  setSelectedShelf(null);
                  setSelectedCategory('Tous');
                  setActiveTab('home');
                });
              }}
              className="whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="PlayOn Accueil"
            >
              <PlayOnWordmark />
            </button>

            <nav
              aria-label="Navigation principale"
              className="hidden md:flex items-center gap-5 lg:gap-6 text-sm font-medium"
            >
              {(
                [
                  ['home', 'Bibliothèque'],
                  ...(clientPermissions.canAccessMusic ? ([['music', 'Musique']] as Array<[AppTab, string]>) : []),
                  ...(clientPermissions.canCastTv ? ([['cast', 'Diffusion TV']] as Array<[AppTab, string]>) : []),
                  ...(clientPermissions.canSeeDiscover ? ([['discover', 'Apps']] as Array<[AppTab, string]>) : []),
                  ['network', 'Admin'],
                ] as Array<[AppTab, string]>
              ).map(([tab, label]) => {
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      startTransition(() => {
                        if (tab === 'home') {
                          setDetailContext(null);
                          setActiveCollectionId(null);
                          setSelectedShelf(null);
                          setSelectedCategory('Tous');
                        }
                        setActiveTab(tab);
                      });
                    }}
                    className={`relative py-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'text-[#F4F5F7] font-semibold'
                        : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                    }`}
                  >
                    <span>{label}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 -bottom-[1px] h-[2px] rounded-full playon-gradient-bar"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right Action Cluster */}
          <div className="flex items-center gap-0.5 sm:gap-2 shrink-0">
            {clientPermissions.canCastTv && (
              <button
                type="button"
                onClick={() => {
                  window.dispatchEvent(new CustomEvent('playon-pause-local-playback'));
                  setQuickCastMedia(activeDetailMedia || null);
                  setQuickCastOpen(true);
                }}
                aria-label="Diffuser sur une TV ou un autre écran"
                title={
                  pairedSession?.receiversCount
                    ? `Jumelé à ${pairedSession.deviceName || 'TV'} (${pairedSession.code})`
                    : 'Diffuser sur une TV ou détecter un écran'
                }
                className={`relative min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  pairedSession?.receiversCount
                    ? 'bg-[#FB923C]/15 border border-[#FB923C]/45 text-[#FDBA74]'
                    : 'text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/[0.06]'
                }`}
              >
                <Cast className="w-[18px] h-[18px]" />
                {Boolean(pairedSession?.receiversCount) && (
                  <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#22C55E]" />
                )}
              </button>
            )}
            <PWAInstallButton compact />

            {(effectiveAllowOffline || (clientPermissions.canDownloadOffline && vaultEntries.length > 0)) && (
              <button
                type="button"
                onClick={() => {
                  startTransition(() => {
                    setSelectedCategory('Hors-ligne (App)');
                    setActiveTab('home');
                  });
                }}
                aria-label="Coffre hors-ligne"
                title={`Coffre hors-ligne (${vaultEntries.length})`}
                className="relative min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] flex items-center justify-center rounded-xl text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <Bookmark className="w-[18px] h-[18px]" />
                {vaultEntries.length > 0 && (
                  <span className="absolute top-2 right-2 w-2 h-2 rounded-full playon-gradient-bg" />
                )}
              </button>
            )}

            {vaultEntries.length > 0 && (
              <button
                type="button"
                onClick={handleClearVault}
                disabled={isClearingVault || Object.keys(downloadingIds).length > 0}
                aria-label="Supprimer toutes les copies hors ligne de cet appareil"
                title="Vider les téléchargements hors ligne de cet appareil, sans supprimer les fichiers source"
                className="min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] flex items-center justify-center rounded-xl text-[#9AA3B2] hover:text-[#EF4444] hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-[18px] h-[18px]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setUpdateModalOpen(true)}
              aria-label="Mises à jour PlayOn"
              title={
                hasAvailableUpdate
                  ? `Nouvelle mise à jour disponible : v${updateStatus?.latestVersion || ''}`
                  : !updateStatus
                    ? 'Cliquer pour vérifier les mises à jour PlayOn'
                    : installedClientVersion
                      ? `PlayOn v${installedClientVersion} à jour`
                      : `PlayOn v${updateStatus.currentVersion || '1.1.101'} à jour`
              }
              className={`relative min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                hasAvailableUpdate
                  ? 'bg-[#FB923C]/15 border border-[#FB923C]/45 shadow-[0_0_18px_-3px_rgba(251,146,60,0.6)]'
                  : 'hover:bg-white/[0.06]'
              }`}
            >
              <PlayOnUpdateIcon
                className="w-5 h-5"
                highlighted={hasAvailableUpdate}
              />
              {hasAvailableUpdate && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full playon-gradient-bg" />
              )}
            </button>

            <button
              type="button"
              onClick={() => openFamilyModal('profiles')}
              aria-label={activeProfileLabel}
              title={`Espace Famille · ${activeProfile?.name || 'Profil'}`}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full shrink-0 cursor-pointer ring-2 ring-white/15 hover:ring-[#FB923C] transition-all ml-1 overflow-hidden"
            >
              <ProfileAvatar
                name={activeProfile?.name || authState.user?.displayName}
                username={activeProfile?.username || activeProfile?.linkedUsername}
                avatarColor={activeProfile?.avatarColor}
                avatarUrl={activeProfile?.avatarUrl}
                className="w-full h-full text-xs"
              />
            </button>
          </div>
        </div>
        {authState.user && !isAdmin && accessDaysRemaining !== null && (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center justify-center gap-2 border-t px-3 py-1.5 text-[11px] sm:text-xs ${
              accessDaysRemaining === 0
                ? 'border-red-400/20 bg-red-500/10 text-red-300'
                : accessDaysRemaining <= 3
                  ? 'border-orange-400/20 bg-orange-500/10 text-orange-200'
                  : 'border-white/[0.04] bg-white/[0.025] text-[#C5CBD5]'
            }`}
          >
            <Clock3 className="h-3.5 w-3.5 shrink-0" />
            <span>
              {accessDaysRemaining === 0
                ? 'Accès au streaming expiré'
                : `Accès au streaming · ${accessDaysRemaining} jour${accessDaysRemaining > 1 ? 's' : ''} restant${accessDaysRemaining > 1 ? 's' : ''}`}
            </span>
          </div>
        )}
      </header>

      <main className="flex-1 min-w-0 w-full max-w-none pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 py-4 sm:py-6 md:py-8 space-y-6 sm:space-y-8">
        {permissionNotice && (
          <div className="rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#FCA5A5]">
            <span>{permissionNotice}</span>
            <button
              type="button"
              onClick={() => setPermissionNotice('')}
              aria-label="Fermer"
              className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {isBlockedByAuthGate &&
        (activeTab === 'home' ||
          activeTab === 'music' ||
          activeTab === 'discover' ||
          activeTab === 'cast') ? (
          <DeferredAuthGatePanel
            hasAdmin={authState.hasAdmin}
            allowSelfRegistration={authState.allowSelfRegistration}
            requireInviteCode={authState.requireInviteCode}
            initialInviteCode={initialInviteCode}
            serverName={network?.serverName || 'PlayOn'}
            onAuthenticated={handleAuthenticated}
          />
        ) : (
          <>
            {activeTab === 'home' && activeCollection ? (
              <Suspense fallback={<AppChunkFallback label="Chargement de la collection…" />}>
                <LazyCollectionDetailView
                  collection={activeCollection}
                  progressMap={progressMap}
                  watchlist={watchlist}
                  favorites={favorites}
                  disableHistory={effectiveDisableHistory}
                  isAdmin={isAdmin}
                  onBack={() => setActiveCollectionId(null)}
                  onPlay={(item, opts) => openMediaPlayer(item, opts)}
                  onSelectMedia={(item, seasonNum) => openMediaDetail(item, seasonNum)}
                  onEditMedia={(item) => setEditingMedia(item)}
                  onToggleWatched={handleToggleWatched}
                  onToggleWatchlist={handleToggleWatchlist}
                  onToggleFavorite={handleToggleFavorite}
                />
              </Suspense>
            ) : activeTab === 'home' && activeDetailMedia ? (
              <Suspense fallback={<AppChunkFallback label="Chargement du contenu…" />}>
                <LazyMediaDetailView
                  media={activeDetailMedia}
                  initialSeasonNumber={detailContext?.seasonNumber}
                  catalog={catalog}
                  vaultIdSet={vaultIdSet}
                  downloadingIds={downloadingIds}
                  progressMap={progressMap}
                  watchlist={watchlist}
                  favorites={favorites}
                  disableHistory={effectiveDisableHistory}
                  allowOfflineDownloads={effectiveAllowOffline}
                  canCastTv={clientPermissions.canCastTv}
                  isAdmin={isAdmin}
                  collection={activeDetailCollection}
                  onOpenCollection={(colId) => {
                    setDetailContext(null);
                    setActiveCollectionId(colId);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  onBack={() => setDetailContext(null)}
                  onPlay={(item, opts) => openMediaPlayer(item, opts)}
                  onSelectMedia={(item, seasonNum) => openMediaDetail(item, seasonNum)}
                  onSaveToVault={handleSaveToVault}
                  onRemoveFromVault={handleRemoveFromVault}
                  onEditMedia={(item) => setEditingMedia(item)}
                  onOpenSeasonalThemeModal={
                    isAdmin
                      ? (item) =>
                          setSeasonalThemeModal({
                            open: true,
                            targetMedia: item,
                            themeId: null,
                          })
                      : undefined
                  }
                  assignedThemeCount={activeDetailAssignedThemeCount}
                  onToggleWatched={handleToggleWatched}
                  onToggleSeasonWatched={handleToggleSeasonWatched}
                  onToggleWatchlist={handleToggleWatchlist}
                  onToggleFavorite={handleToggleFavorite}
                  onOpenCast={
                    clientPermissions.canCastTv
                      ? (item) => {
                          window.dispatchEvent(new CustomEvent('playon-pause-local-playback'));
                          setQuickCastMedia(item || activeDetailMedia || null);
                          setQuickCastOpen(true);
                        }
                      : undefined
                  }
                />
              </Suspense>
            ) : activeTab === 'home' ? (
              <>
                {!authState.hasAdmin && !isRemoteClientOnly && (
                  <div className="rounded-2xl bg-[#11151E] border border-[#FB923C]/35 px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-[#F4F5F7]">
                        Activez votre compte Hôte pour ouvrir l’inscription à vos utilisateurs
                      </p>
                      <p className="text-xs text-[#9AA3B2]">
                        Une fois activé, vos clients Windows (.exe) et Mobile (.apk) se connectent avec leur compte personnel.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAuthModalOpen(true)}
                      className="px-4 py-2 rounded-xl playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Configurer l’accès compte
                    </button>
                  </div>
                )}

                {loadingCatalog ? (
                  <div className="space-y-6">
                    <div className="aspect-[16/10] sm:aspect-[21/9] max-h-[400px] w-full rounded-2xl bg-[#11151E] animate-pulse" />
                    {[1, 2].map((row) => (
                      <div key={row} className="space-y-3">
                        <div className="h-5 w-52 bg-[#171C28] rounded animate-pulse" />
                        <div className="flex gap-3.5 overflow-hidden">
                          {[1, 2, 3, 4, 5].map((card) => (
                            <div
                              key={card}
                              className="w-36 aspect-[2/3] rounded-xl bg-[#11151E] animate-pulse shrink-0"
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : catalogError ? (
                  <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-8 text-center space-y-3">
                    <p className="text-sm text-[#EF4444]">{catalogError}</p>
                    <button
                      type="button"
                      onClick={() => loadInitialData()}
                      className="px-4 py-2 rounded-xl bg-[#171C28] hover:bg-white/[0.1] text-xs font-medium text-[#F4F5F7] transition-colors cursor-pointer"
                    >
                      Réessayer
                    </button>
                  </div>
                ) : (
                  <div className="space-y-6 sm:space-y-7">
                    {/* Top Library Search Bar (All Media) + Unified Year / Actor Selectors (No category dropdown/tabs in Bibliotheque) */}
                    <section className="space-y-3 border-b border-white/[0.07] pb-3.5">
                      <div className="rounded-2xl bg-[#11151E] border border-white/[0.09] p-3 sm:p-3.5">
                        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
                          <div className="relative flex-1 min-w-0">
                            <Search className="w-4 h-4 text-[#FB923C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              ref={homeSearchInputRef}
                              name="library-search"
                              type="search"
                              value={searchQuery}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setSearchQuery(nextVal);
                                startTransition(() => {
                                  setDetailContext(null);
                                  if (!searchQuery.trim() && nextVal.trim() && selectedCategory === 'Hors-ligne (App)') {
                                    setSelectedCategory('Tous');
                                  }
                                });
                              }}
                              placeholder={
                                isAdmin
                                  ? 'Rechercher dans tous les médias (titre, film, série, acteur, année, dossier...)'
                                  : 'Rechercher dans tous les médias (titre, film, série, acteur, année...)'
                              }
                              aria-label="Rechercher dans tout le répertoire média"
                              className="w-full pl-10 pr-16 py-2.5 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs sm:text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]/75 transition-colors min-h-[42px]"
                            />
                            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                              {deferredSearchQuery.trim() && (
                                <span className="text-[11px] font-mono tabular-nums text-[#FDBA74]">
                                  {filteredDisplayGroups.length}
                                </span>
                              )}
                              {searchQuery && (
                                <button
                                  type="button"
                                  onClick={() => setSearchQuery('')}
                                  aria-label="Effacer la recherche"
                                  className="p-1 rounded-md text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 md:flex md:items-center gap-2 shrink-0">
                            <select
                              name="filter-year"
                              aria-label="Filtrer par année"
                              value={selectedYear}
                              onChange={(e) => {
                                const nextYear = e.target.value;
                                startTransition(() => {
                                  setDetailContext(null);
                                  setSelectedYear(nextYear);
                                });
                              }}
                              className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]/75 cursor-pointer min-h-[42px]"
                            >
                              <option value="Toutes">Année : Toutes</option>
                              {yearOptions.map((yr) => (
                                <option key={yr} value={yr}>
                                  {yr}
                                </option>
                              ))}
                            </select>

                            <select
                              name="filter-actor"
                              aria-label="Filtrer par acteur"
                              value={selectedActor}
                              onChange={(e) => {
                                const nextActor = e.target.value;
                                startTransition(() => {
                                  setDetailContext(null);
                                  setSelectedActor(nextActor);
                                });
                              }}
                              className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]/75 cursor-pointer min-h-[42px] md:max-w-[180px]"
                            >
                              <option value="Tous">
                                {actorOptions.length > 0 ? 'Acteur : Tous' : 'Acteur : Aucun indexé'}
                              </option>
                              {actorOptions.map((actor) => (
                                <option key={actor} value={actor}>
                                  {actor}
                                </option>
                              ))}
                            </select>

                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() =>
                                  setSeasonalThemeModal({
                                    open: true,
                                    themeId:
                                      selectedShelf && isSeasonalThemeShelfId(selectedShelf.id)
                                        ? selectedShelf.id
                                        : null,
                                    targetMedia: null,
                                  })
                                }
                                title="Gérer les dossiers thèmes saisonniers (actifs et futurs)"
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#090B10] border border-[#FB923C]/40 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] hover:bg-[#FB923C]/10 transition-colors cursor-pointer min-h-[42px] col-span-2 md:col-span-1 whitespace-nowrap"
                              >
                                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                                <span>Thèmes</span>
                              </button>
                            )}

                            {(Boolean(searchQuery.trim()) ||
                              Boolean(selectedShelf) ||
                              selectedCategory !== 'Tous' ||
                              selectedYear !== 'Toutes' ||
                              selectedActor !== 'Tous' ||
                              (isAdmin && !isSeriesLibraryView && selectedProvenance !== 'Toutes')) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery('');
                                  startTransition(() => {
                                    setSelectedCategory('Tous');
                                    setSelectedShelf(null);
                                    setSelectedYear('Toutes');
                                    setSelectedActor('Tous');
                                    setSelectedProvenance('Toutes');
                                  });
                                }}
                                title="Réinitialiser les filtres"
                                className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#FDBA74] hover:border-[#FB923C]/50 whitespace-nowrap shrink-0 cursor-pointer min-h-[42px]"
                              >
                                <ArrowLeft className="w-3.5 h-3.5" />
                                <span>Tout voir</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </section>

                    {isFilteredViewActive ? (
                      <>
                        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.07] pb-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery('');
                                  setSelectedCategory('Tous');
                                  setSelectedShelf(null);
                                  setSelectedYear('Toutes');
                                  setSelectedActor('Tous');
                                  setSelectedProvenance('Toutes');
                                }}
                                aria-label="Retour à l'accueil"
                                className="sm:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#11151E] border border-white/10 text-[#FDBA74] cursor-pointer"
                              >
                                <ArrowLeft className="w-4 h-4" />
                              </button>
                              <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-[#F4F5F7]">
                                {selectedShelf
                                  ? selectedShelf.title
                                  : selectedCategory !== 'Tous'
                                    ? selectedCategory
                                    : searchQuery.trim()
                                      ? 'Résultats de recherche'
                                      : 'Bibliothèque filtrée'}
                              </h2>
                            </div>
                          </div>

                          {isAdmin &&
                            selectedShelf &&
                            isSeasonalThemeShelfId(selectedShelf.id) && (
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSeasonalThemeModal({
                                        open: true,
                                        themeId: selectedShelf.id as SeasonalThemeShelfId,
                                        targetMedia: null,
                                      })
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#FB923C]/45 bg-[#11151E] px-2.5 py-1.5 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] hover:bg-[#FB923C]/15 cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                    <span>Ajouter au thème</span>
                                  </button>
                                  {(seasonalExclusions[selectedShelf.id]?.length || 0) > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => setExpandedAdminExcludedShelf((prev) => !prev)}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#11151E] px-2.5 py-1.5 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      <span>
                                        Retirés du thème ({seasonalExclusions[selectedShelf.id]?.length || 0})
                                      </span>
                                    </button>
                                  )}
                                </div>
                                {expandedAdminExcludedShelf &&
                                  (seasonalExclusions[selectedShelf.id]?.length || 0) > 0 && (
                                  <div className="rounded-xl border border-white/15 bg-[#11151E] p-3 space-y-2">
                                    <p className="text-xs text-[#9AA3B2]">
                                      Masqués uniquement dans ce dossier thème (les fichiers sources restent intacts).
                                    </p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {(seasonalExclusions[selectedShelf.id] || [])
                                        .map((id) => catalog.find((m) => m.id === id))
                                        .filter((m): m is MediaItem => Boolean(m))
                                        .map((exItem) => {
                                          const exLabel = isSeriesCatalogEntry(exItem)
                                            ? exItem.seriesName ||
                                              extractSeriesBaseName(exItem) ||
                                              exItem.title
                                            : exItem.title;
                                          return (
                                            <button
                                              key={`shelf-restore-${selectedShelf.id}-${exItem.id}`}
                                              type="button"
                                              onClick={() =>
                                                void handleToggleSeasonalExclusion(
                                                  selectedShelf.id,
                                                  exItem.id,
                                                  false
                                                )
                                              }
                                              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#171C28] px-2.5 py-1 text-xs text-[#F4F5F7] hover:border-[#22C55E] hover:text-[#86EFAC] cursor-pointer"
                                              title={`Remettre ${exLabel} dans ${selectedShelf.title}`}
                                            >
                                              <RotateCcw className="w-3 h-3 shrink-0" />
                                              <span>{exLabel}</span>
                                            </button>
                                          );
                                        })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                          {isAdmin && !isSeriesLibraryView && provenanceOptions.length > 1 && (
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="flex items-center gap-1.5 overflow-x-auto playon-no-scrollbar">
                                <span className="text-xs text-[#9AA3B2] shrink-0 flex items-center gap-1">
                                  <Folder className="w-3.5 h-3.5 text-[#FB923C]" />
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setSelectedProvenance('Toutes')}
                                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                    selectedProvenance === 'Toutes'
                                      ? 'playon-btn-primary'
                                      : 'bg-[#11151E] border border-white/[0.08] text-[#9AA3B2] hover:text-[#F4F5F7]'
                                  }`}
                                >
                                  Tous dossiers
                                </button>
                                {provenanceOptions.map(([provLabel]) => (
                                  <button
                                    key={provLabel}
                                    type="button"
                                    onClick={() => setSelectedProvenance(provLabel)}
                                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                      selectedProvenance === provLabel
                                        ? 'playon-btn-primary'
                                        : 'bg-[#11151E] border border-white/[0.08] text-[#9AA3B2] hover:text-[#F4F5F7]'
                                    }`}
                                  >
                                    {provLabel}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </section>

                        {filteredDisplayGroups.length === 0 ? (
                          <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-10 text-center space-y-3">
                            <Film className="w-8 h-8 text-[#FB923C] mx-auto" />
                            <p className="text-base font-semibold text-[#F4F5F7]">
                              {selectedCategory === 'Hors-ligne (App)'
                                ? 'Aucun média téléchargé dans le coffre hors-ligne'
                                : selectedCategory === 'Favoris'
                                  ? 'Aucun média dans votre dossier Favoris'
                                  : 'Aucun média trouvé pour cette recherche'}
                            </p>
                            <p className="text-xs text-[#9AA3B2]">
                              {selectedCategory === 'Hors-ligne (App)'
                                ? 'Cliquez sur « Coffre App » pour enregistrer un média localement.'
                                : selectedCategory === 'Favoris'
                                  ? 'Survolez une pochette et cliquez sur l’icône cœur pour l’ajouter aux Favoris.'
                                  : 'Essayez un autre mot-clé (film, série, documentaire) ou réinitialisez le filtre.'}
                            </p>
                          </div>
                        ) : (
                          <>
                            <Suspense fallback={<AppChunkFallback label="Chargement du catalogue…" />}>
                              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[1800px]:grid-cols-8 gap-4 sm:gap-5">
                                {filteredDisplayGroups.slice(0, filteredVisibleLimit).map((group, idx) => {
                                  const item = group.item;
                                  const isGroupedSeries = group.isGroupedSeries;
                                  const groupSeasonNumber =
                                    'seasonNumber' in group && typeof group.seasonNumber === 'number'
                                      ? group.seasonNumber
                                      : undefined;
                                  const matchedSeasonEntry =
                                    selectedShelf?.filterKind === 'recent-seasons'
                                      ? selectedShelf.entries.find(
                                          (e) =>
                                            (e.item.id === item.id ||
                                              normalizeSeriesKey(
                                                e.item.seriesName || extractSeriesBaseName(e.item)
                                              ) ===
                                                normalizeSeriesKey(
                                                  item.seriesName || extractSeriesBaseName(item)
                                                )) &&
                                            (!groupSeasonNumber || e.seasonNumber === groupSeasonNumber)
                                        )
                                      : undefined;
                                  const cardItem = matchedSeasonEntry?.item || item;
                                  const inVault = vaultIdSet.has(item.id);
                                  const dlProgress = downloadingIds[item.id];
                                  const isSeasonSpotlight = Boolean(matchedSeasonEntry?.seasonNumber);
                                  const isSeriesAction = isGroupedSeries || isSeasonSpotlight;
                                  const isWatched =
                                    isSeasonSpotlight && seriesWatchLookup
                                      ? isSeriesSeasonWatchedFromLookup(
                                          seriesWatchLookup,
                                          cardItem,
                                          matchedSeasonEntry!.seasonNumber!,
                                          progressMap
                                        )
                                      : isGroupedSeries && seriesWatchLookup
                                        ? isSeriesItemWatchedFromLookup(seriesWatchLookup, item, progressMap)
                                        : isWatchEntryCompleted(progressMap[item.id], item.durationSec);

                                  return (
                                    <div
                                      key={`lib-filtered-${isGroupedSeries ? `series-${item.seriesName || item.id}-${groupSeasonNumber || 'all'}` : item.id}`}
                                      className="flex flex-col space-y-1.5"
                                    >
                                      <LazyMediaPosterCard
                                        item={cardItem}
                                        fluidWidth
                                        inVault={inVault}
                                        savedSec={
                                          effectiveDisableHistory ? 0 : progressMap[item.id]?.positionSec || 0
                                        }
                                        durationSec={progressMap[item.id]?.durationSec || 0}
                                        isWatched={isWatched}
                                        inWatchlist={isMediaInCollectionLookup(watchlistLookup, item, isSeriesAction)}
                                        isFavorite={isMediaInCollectionLookup(favoritesLookup, item, isSeriesAction)}
                                        priority={idx < 8}
                                        seriesGroup={isGroupedSeries ? group : undefined}
                                        actionAsSeriesGroup={isSeriesAction}
                                        seasonSpotlight={
                                          matchedSeasonEntry?.seasonNumber
                                            ? {
                                                seasonNumber: matchedSeasonEntry.seasonNumber,
                                                episodeCount:
                                                  matchedSeasonEntry.seasonEpisodeCount ||
                                                  group.episodeCount ||
                                                  1,
                                              }
                                            : undefined
                                        }
                                        onSelectItem={openMediaDetail}
                                        onToggleWatchedItem={handleToggleWatched}
                                        onToggleWatchlistItem={handleToggleWatchlist}
                                        onToggleFavoriteItem={handleToggleFavorite}
                                        onExcludeFromTheme={
                                          isAdmin &&
                                          selectedShelf &&
                                          isSeasonalThemeShelfId(selectedShelf.id)
                                            ? (targetItem) =>
                                                void handleToggleSeasonalExclusion(
                                                  selectedShelf.id,
                                                  targetItem.id,
                                                  true
                                                )
                                            : undefined
                                        }
                                      />

                                      {!isGroupedSeries && (isAdmin || inVault || effectiveAllowOffline) && (
                                        <div className="flex items-center gap-1.5 px-0.5">
                                          {inVault ? (
                                            <button
                                              type="button"
                                              onClick={() => handleRemoveFromVault(item.id)}
                                              title="Supprimer du coffre hors-ligne"
                                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#171C28] text-[10px] text-[#22C55E] hover:text-[#EF4444] cursor-pointer"
                                            >
                                              <Lock className="w-2.5 h-2.5" />
                                              <span>Hors-ligne</span>
                                            </button>
                                          ) : effectiveAllowOffline ? (
                                            <button
                                              type="button"
                                              disabled={dlProgress !== undefined}
                                              onClick={() => handleSaveToVault(item)}
                                              title="Télécharger chiffré dans l'app"
                                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#171C28] text-[10px] text-[#9AA3B2] hover:text-[#FB923C] cursor-pointer disabled:opacity-50"
                                            >
                                              <Download className="w-2.5 h-2.5" />
                                              <span>
                                                {dlProgress !== undefined ? `${dlProgress}%` : 'Coffre'}
                                              </span>
                                            </button>
                                          ) : null}

                                          {isAdmin && (
                                            <button
                                              type="button"
                                              onClick={() => setEditingMedia(item)}
                                              aria-label={`Modifier ${item.title}`}
                                              title="Modifier titre, cover art, bannière"
                                              className="p-1 rounded-md text-[#9AA3B2] hover:text-[#FB923C] cursor-pointer"
                                            >
                                              <Pencil className="w-3 h-3" />
                                            </button>
                                          )}

                                          {isAdmin && !item.isSample && (
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteMedia(item)}
                                              aria-label={`Retirer ${item.title}`}
                                              className="p-1 rounded-md text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                                            >
                                              <Trash2 className="w-3 h-3" />
                                            </button>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </Suspense>

                            {filteredDisplayGroups.length > filteredVisibleLimit && (
                              <div ref={filteredLoadMoreRef} className="flex justify-center pt-4">
                                <button
                                  type="button"
                                  onClick={() =>
                                    startTransition(() => {
                                      setFilteredVisibleLimit((prev) =>
                                        Math.min(filteredDisplayGroups.length, prev + FILTERED_GRID_PAGE_SIZE)
                                      );
                                    })
                                  }
                                  className="px-4 py-2 rounded-xl bg-[#11151E] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C]/50 cursor-pointer"
                                >
                                  Afficher plus ({filteredDisplayGroups.length - filteredVisibleLimit} restants)
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </>
                    ) : (
                      <Suspense fallback={<AppChunkFallback label="Chargement de la bibliothèque…" />}>
                        <LazyMediaShelvesView
                          catalog={libraryCatalog}
                          serverName={network?.serverName || 'PLAYON-HOST'}
                          vaultIdSet={vaultIdSet}
                          disableHistory={effectiveDisableHistory}
                          progressMap={progressMap}
                          watchlist={watchlist}
                          favorites={favorites}
                          notifications={libraryNotifications}
                          notificationError={notificationError}
                          notificationBanner={notificationPromptState}
                          onMarkNotificationsRead={handleMarkNotificationsRead}
                          onDismissNotification={handleDismissNotification}
                          onNotificationAction={handleNotificationPermissionAction}
                          onDismissNotificationBanner={handleDismissNotificationBanner}
                          onOpenNotification={handleOpenNotificationFromShelf}
                          onToggleWatched={handleToggleWatched}
                          onToggleWatchlist={handleToggleWatchlist}
                          onToggleFavorite={handleToggleFavorite}
                          activeProfileName={activeProfile?.name}
                          isAdmin={isAdmin}
                          seasonalExclusions={seasonalExclusions}
                          seasonalInclusions={seasonalInclusions}
                          onToggleSeasonalExclusion={handleToggleSeasonalExclusion}
                          onOpenSeasonalThemeModal={
                            isAdmin
                              ? (themeId) =>
                                  setSeasonalThemeModal({
                                    open: true,
                                    themeId: themeId || null,
                                    targetMedia: null,
                                  })
                              : undefined
                          }
                          shuffleSeed={libraryShuffleSeed}
                          onReshuffleFeatured={handleReshuffleFeatured}
                          onPlay={handlePlayFromShelf}
                          onOpenDetail={openMediaDetail}
                          onOpenFavoritesFolder={handleOpenFavoritesFolder}
                          onOpenShelf={handleOpenShelf}
                          onOpenCategory={handleOpenCategory}
                          onOpenCast={clientPermissions.canCastTv ? handleOpenCastTab : undefined}
                          onClearProgress={handleClearWatchProgress}
                          onOpenHistory={effectiveDisableHistory ? undefined : handleOpenHistoryFromShelf}
                        />
                      </Suspense>
                    )}
                  </div>
                )}
              </>
            ) : null}

            {activeTab === 'discover' && (
              <Suspense fallback={<AppChunkFallback label="Chargement des téléchargements…" />}>
                <LazyDownloadsView network={network} isAdmin={isAdmin} authToken={authToken} />
              </Suspense>
            )}

            {activeTab === 'music' && clientPermissions.canAccessMusic && (
              <Suspense fallback={<AppChunkFallback label="Chargement de la musique…" />}>
                <LazyMusicLibraryView
                  catalog={catalog}
                  authToken={authToken}
                  shuffle={musicShuffleEnabled}
                  onShuffleChange={setMusicShuffleEnabled}
                  repeatMode={musicRepeatMode}
                  onRepeatModeChange={setMusicRepeatMode}
                  onPlay={handlePlayMusic}
                  isAdmin={isAdmin}
                  onConfigureStreamBridge={handleOpenStreamBridgeSettings}
                />
              </Suspense>
            )}

            {activeTab === 'cast' && (
              <Suspense fallback={<AppChunkFallback label="Chargement de la diffusion…" />}>
                <LazyCastView
                  catalog={catalog}
                  network={network}
                  authToken={authToken}
                  activeProfileId={activeProfileId}
                  progressMap={effectiveDisableHistory ? undefined : progressMap}
                  pairedSession={pairedSession}
                  activeCastCode={activeCastCode}
                  watchParty={watchParty}
                  defaultUserName={resolvedWatchPartyUserName}
                  onJoinSession={joinCastSession}
                  onDisconnectSession={disconnectCastSession}
                  onSendCommand={(action, payload) =>
                    sendCastCommandToCode(activeCastCode, action, payload)
                  }
                  onCreateWatchParty={createWatchParty}
                  onJoinWatchParty={joinWatchParty}
                  onLeaveWatchParty={leaveWatchParty}
                  onOpenMedia={(item) => openMediaPlayer(item, false)}
                />
              </Suspense>
            )}
          </>
        )}

        {activeTab === 'network' && (
          <DeferredNetworkPrivacyView
            authState={authState}
            authChecked={authChecked}
            catalog={catalog}
            network={network}
            privacy={privacy}
            updateStatus={updateStatus}
            authToken={authToken}
            isLocked={isLocked}
            isHostAdminOnly={isHostAdminOnly}
            isRemoteClientOnly={isRemoteClientOnly}
            isSyncingCatalog={isSyncingCatalog}
            onSyncCatalog={handleSyncCatalog}
            onAuthenticated={handleAuthenticated}
            onUnlockWithPin={handleUnlockWithPin}
            onSaveNetwork={handleSaveNetwork}
            onSavePrivacy={handleSavePrivacy}
            onMediaIndexed={async () => {
              await refreshCatalog();
              void refreshNotifications();
            }}
            onMediaUpdated={(updated) => {
              const list = Array.isArray(updated) ? updated : [updated];
              if (list.length === 0) return;
              const byId = new Map(list.map((entry) => [entry.id, entry]));
              setCatalog((prev) => prev.map((item) => byId.get(item.id) || item));
            }}
            onMediaDeleted={(deletedId) => {
              setCatalog((prev) => prev.filter((item) => item.id !== deletedId));
            }}
            onTunnelUpdated={async () => {
                  await loadInitialData();
                }}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            onLogout={handleLogout}
          />
        )}
      </main>

      {/* Bottom Tab Bar on Mobile (Compact thumb-zone navigation) */}
      <nav
        aria-label="Navigation mobile inférieure"
        className="md:hidden fixed inset-x-0 bottom-0 z-30 bg-[#090B10]/95 backdrop-blur-xl border-t border-white/[0.08] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] min-h-[52px] pt-0.5 pb-[max(0.25rem,env(safe-area-inset-bottom))] flex items-center justify-around"
      >
        {(
          [
            ['home', 'Bibliothèque', Home],
            ...(clientPermissions.canAccessMusic
              ? ([['music', 'Musique', Music2]] as Array<[AppTab, string, typeof Home]>)
              : []),
            ...(clientPermissions.canCastTv
              ? ([['cast', 'TV', Tv]] as Array<[AppTab, string, typeof Home]>)
              : []),
            ...(clientPermissions.canSeeDiscover
              ? ([['discover', 'Apps', Smartphone]] as Array<[AppTab, string, typeof Home]>)
              : []),
            ['network', 'Admin', Shield],
          ] as Array<[AppTab, string, typeof Home]>
        ).map(([tab, label, Icon]) => {
          const active = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => {
                startTransition(() => {
                  if (tab === 'home') {
                    setDetailContext(null);
                    setActiveCollectionId(null);
                    setSelectedShelf(null);
                    setSelectedCategory('Tous');
                  }
                  setActiveTab(tab);
                });
              }}
              className={`relative flex flex-col items-center justify-center flex-1 min-h-[44px] px-1 transition-colors cursor-pointer ${
                active ? 'text-[#FB923C]' : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 w-7 h-[2px] rounded-full playon-gradient-bar"
                />
              )}
              <Icon className="w-[19px] h-[19px]" />
              <span className="text-[10px] font-medium tracking-tight mt-0.5 truncate max-w-full">
                {label}
              </span>
            </button>
          );
        })}
      </nav>

      {serverSwitcherOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Serveur distant"
        >
          <form
            onSubmit={handleConnectRemoteServer}
            className="w-full max-w-md max-h-[92dvh] overflow-y-auto bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#F4F5F7]">
                Connexion au serveur distant
              </h3>
              <button
                type="button"
                onClick={() => setServerSwitcherOpen(false)}
                className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#9AA3B2]">
              Entrez l’adresse LAN (<code className="font-mono">http://192.168.x.x:3000</code>) ou l’URL HTTPS du serveur Hôte Windows.
            </p>
            <input
              name="remote-server-url"
              type="url"
              required
              value={remoteServerInput}
              onChange={(e) => setRemoteServerInput(e.target.value)}
              placeholder="https://mon-serveur.trycloudflare.com"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/15 focus:outline-none focus:border-[#FB923C] text-sm font-mono text-[#F4F5F7]"
            />
            {authState.user && (
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.06] text-xs">
                <span className="text-[#9AA3B2] truncate">
                  Connecté : <strong className="text-[#F4F5F7]">{authState.user.displayName}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setServerSwitcherOpen(false);
                    handleLogout();
                  }}
                  className="inline-flex items-center gap-1 text-[#EF4444] hover:underline cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Déconnexion</span>
                </button>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setServerSwitcherOpen(false)}
                className="px-4 py-2 rounded-lg text-xs text-[#9AA3B2] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
              >
                Connecter
              </button>
            </div>
          </form>
        </div>
      )}

      {authModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Connexion ou création de compte"
        >
          <div className="relative w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl">
            <button
              type="button"
              onClick={() => setAuthModalOpen(false)}
              aria-label="Fermer"
              className="absolute right-4 top-12 p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <DeferredAuthGatePanel
              hasAdmin={authState.hasAdmin}
              allowSelfRegistration={authState.allowSelfRegistration}
              requireInviteCode={authState.requireInviteCode}
              initialInviteCode={initialInviteCode}
              serverName={network?.serverName || 'PlayOn'}
              onAuthenticated={handleAuthenticated}
            />
          </div>
        </div>
      )}

      {editingMedia && (
        <Suspense fallback={null}>
          <LazyEditMediaModal
            media={editingMedia}
            catalog={catalog}
            authToken={authToken}
            onClose={() => setEditingMedia(null)}
            onSaved={(updated) => {
              setCatalog((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
              setEditingMedia(updated);
            }}
          />
        </Suspense>
      )}

      {uploadOpen && (
        <Suspense fallback={null}>
          <LazyUploadModal
            open={uploadOpen}
            authToken={authToken}
            onClose={() => setUploadOpen(false)}
            onUploaded={(item) => setCatalog((prev) => [item, ...prev])}
          />
        </Suspense>
      )}

      {familyModalOpen && (
        <Suspense fallback={null}>
          <LazyFamilySpaceModal
            open={familyModalOpen}
            initialTab={familyModalTab}
            authState={authState}
            authToken={authToken}
            profiles={familyProfiles}
            activeProfileId={activeProfileId}
            catalog={catalog}
            progressMap={progressMap}
            disableHistory={effectiveDisableHistory}
            canManageProfiles={clientPermissions.canManageProfiles}
            onClose={() => setFamilyModalOpen(false)}
            onSelectProfile={handleSelectProfile}
            onProfilesChanged={() => refreshFamilyProfiles()}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            onLogout={handleLogout}
            onPlayMedia={(item) => openMediaPlayer(item, false)}
            onToggleWatched={handleToggleWatched}
            onClearProgress={handleClearWatchProgress}
            onClearAllProgress={handleClearAllWatchProgress}
          />
        </Suspense>
      )}

      {updateModalOpen && (
        <Suspense fallback={null}>
          <LazyUpdateModal
            open={updateModalOpen}
            updateStatus={updateStatus}
            isAdmin={isAdmin}
            authToken={authToken}
            appMode={appMode}
            onClose={() => setUpdateModalOpen(false)}
            onRefreshCheck={() => refreshUpdates(true)}
          />
        </Suspense>
      )}

      {quickCastOpen && clientPermissions.canCastTv && (
        <Suspense fallback={null}>
          <LazyQuickCastModal
            open={quickCastOpen}
            onClose={() => {
              setQuickCastOpen(false);
              setQuickCastMedia(null);
            }}
            authToken={authToken}
            pairedSession={pairedSession}
            activeCastCode={activeCastCode}
            catalog={catalog}
            network={network}
            activeMedia={quickCastMedia}
            activeProfileId={activeProfileId}
            progressMap={effectiveDisableHistory ? undefined : progressMap}
            onJoinSession={joinCastSession}
            onDisconnectSession={disconnectCastSession}
            onSendCommand={(action, payload) =>
              sendCastCommandToCode(activeCastCode, action, payload)
            }
            onCastToCode={(code, media, positionSec) =>
              sendCastCommandToCode(code, 'load', {
                mediaId: media.id,
                ...(positionSec && positionSec > 0 ? { positionSec } : {}),
              })
            }
            onOpenCastView={() => {
              startTransition(() => {
                setActiveTab('cast');
              });
            }}
          />
        </Suspense>
      )}

      {clientPermissions.canCastTv && shouldShowDlnaPlayerOverlay({ appMode }) && (
        <DlnaPlayerOverlay
          authToken={authToken}
          catalog={catalog}
          activeProfileId={activeProfileId}
          accountId={authState.user?.id}
          disableHistory={effectiveDisableHistory}
          onProgressUpdated={handlePlayerProgressUpdated}
          onRefreshProgress={(profileId) => {
            void refreshProgress(
              profileId || activeProfileIdRef.current,
              authTokenRef.current,
              authUserIdRef.current,
              { authoritative: true }
            );
          }}
        />
      )}
    </div>
  );
  };

  const syncWatchlistItems = useCallback(async (nextItems: WatchlistEntry[]) => {
    const profileId = activeProfileIdRef.current;
    const accountId = authUserIdRef.current;
    const token = authTokenRef.current;
    const tabId = getClientTabSyncId();
    saveWatchlist(nextItems, profileId, accountId);
    setWatchlist(nextItems);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-playon-tab-id': tabId,
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    await fetch('/api/watchlist', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        profileId,
        items: nextItems,
        tabId,
      }),
    }).catch(() => {});
  }, []);

  const pruneCompletedFromWatchlist = useCallback((
    mediaId: string,
    nextProgressMap: Record<string, WatchProgressEntry>
  ) => {
    const currentCatalog = catalogRef.current;
    const currentWatchlist = watchlistRef.current;
    const mediaItem = currentCatalog.find((m) => m.id === mediaId);
    const pruned = removeWatchedFromWatchlist(
      currentWatchlist,
      mediaId,
      mediaItem,
      nextProgressMap,
      currentCatalog
    );
    if (pruned.length !== currentWatchlist.length) {
      void syncWatchlistItems(pruned);
    }
  }, [syncWatchlistItems]);

  const handlePlayerProgressUpdated = useCallback(
    (entry: WatchProgressEntry, syncUi = true, forceApply = false) => {
      const prevMap = progressMapRef.current;
      const existing = prevMap[entry.mediaId];
      if (!forceApply && existing && (existing.updatedAt || 0) > (entry.updatedAt || 0)) {
        return;
      }
      const prevCompleted = existing
        ? existing.watched === true ||
          isWatchEntryCompleted(existing, existing.durationSec)
        : false;
      const nextCompleted =
        entry.watched === true ||
        isWatchEntryCompleted(entry, entry.durationSec);
      const completedChanged = prevCompleted !== nextCompleted;
      const hadPosition = Boolean(existing && existing.positionSec >= 2);
      const hasPosition = entry.positionSec >= 2;
      const nextMap = { ...prevMap, [entry.mediaId]: entry };
      progressMapRef.current = nextMap;

      if (forceApply || syncUi || completedChanged || hadPosition !== hasPosition) {
        startTransition(() => {
          setProgressMap((prev) => {
            const cur = prev[entry.mediaId];
            if (!forceApply && cur && (cur.updatedAt || 0) > (entry.updatedAt || 0)) {
              return prev;
            }
            return { ...prev, [entry.mediaId]: entry };
          });
        });
      }

      const mediaItem = catalogRef.current.find((m) => m.id === entry.mediaId);
      if (
        entry.watched ||
        isWatchEntryCompleted(entry, mediaItem?.durationSec || entry.durationSec, mediaItem)
      ) {
        pruneCompletedFromWatchlist(entry.mediaId, nextMap);
        const currentNotifs = libraryNotificationsRef.current;
        if (currentNotifs.length > 0) {
          const catalogById = new Map(catalogRef.current.map((item) => [item.id, item]));
          const remaining = currentNotifs.filter(
            (notif) => !shouldRemoveNotificationForWatchedMedia(notif, entry.mediaId, catalogById)
          );
          if (remaining.length !== currentNotifs.length) {
            setLibraryNotifications(remaining);
          }
        }
      }
    },
    [pruneCompletedFromWatchlist]
  );

  const handleToggleWatchlist = useCallback(async (item: MediaItem, isSeriesGroup = false) => {
    const currentWatchlist = watchlistRef.current;
    const profileId = activeProfileIdRef.current;
    const accountId = authUserIdRef.current;
    const token = authTokenRef.current;
    const tabId = getClientTabSyncId();
    const currentlyInWatchlist = isMediaInWatchlist(currentWatchlist, item, isSeriesGroup);
    const seriesKey = (item.seriesName || '').trim().toLowerCase();
    const useSeriesKey = Boolean((isSeriesGroup || item.category === 'Séries') && seriesKey);

    let nextList: WatchlistEntry[];
    if (currentlyInWatchlist) {
      nextList = currentWatchlist.filter((entry) => {
        const entryKey = (entry.seriesName || '').trim().toLowerCase();
        if (useSeriesKey) {
          return entryKey ? entryKey !== seriesKey : entry.mediaId !== item.id;
        }
        return !(!entryKey && entry.mediaId === item.id);
      });
    } else {
      const entry: WatchlistEntry = {
        mediaId: item.id,
        seriesName: useSeriesKey ? item.seriesName : undefined,
        addedAt: Date.now(),
        title: useSeriesKey ? item.seriesName || item.title : item.title,
        posterUrl: item.posterUrl || item.backdropUrl,
        category: item.category,
        mediaKind: item.mediaKind,
      };
      nextList = [entry, ...currentWatchlist];
    }

    saveWatchlist(nextList, profileId, accountId);
    setWatchlist(nextList);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-playon-tab-id': tabId,
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    try {
      const res = await fetch('/api/watchlist', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          profileId,
          mediaId: item.id,
          isSeriesGroup: useSeriesKey,
          seriesName: useSeriesKey ? item.seriesName : undefined,
          inWatchlist: !currentlyInWatchlist,
          tabId,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { watchlist?: WatchlistEntry[] };
        if (Array.isArray(data.watchlist)) {
          saveWatchlist(data.watchlist, profileId, accountId);
          setWatchlist(data.watchlist);
        }
      }
    } catch {
      // Local optimistic copy remains saved
    }
  }, []);

  const handleToggleFavorite = useCallback(async (item: MediaItem, isSeriesGroup = false) => {
    const currentFavorites = favoritesRef.current;
    const profileId = activeProfileIdRef.current;
    const accountId = authUserIdRef.current;
    const token = authTokenRef.current;
    const tabId = getClientTabSyncId();
    const currentlyInFavorites = isMediaInFavorites(currentFavorites, item, isSeriesGroup);
    const seriesKey = (item.seriesName || '').trim().toLowerCase();
    const useSeriesKey = Boolean((isSeriesGroup || isSeriesCatalogEntry(item)) && seriesKey);

    let nextList: FavoriteEntry[];
    if (currentlyInFavorites) {
      nextList = currentFavorites.filter((entry) => {
        const entryKey = (entry.seriesName || '').trim().toLowerCase();
        if (useSeriesKey) {
          return entryKey ? entryKey !== seriesKey : entry.mediaId !== item.id;
        }
        return !(!entryKey && entry.mediaId === item.id);
      });
    } else {
      const entry: FavoriteEntry = {
        mediaId: item.id,
        seriesName: useSeriesKey ? item.seriesName : undefined,
        addedAt: Date.now(),
        title: useSeriesKey ? item.seriesName || item.title : item.title,
        posterUrl: item.posterUrl || item.backdropUrl,
        category: item.category,
        mediaKind: item.mediaKind,
      };
      nextList = [entry, ...currentFavorites];
    }

    saveFavorites(nextList, profileId, accountId);
    setFavorites(nextList);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-playon-tab-id': tabId,
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    try {
      const res = await fetch('/api/favorites', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          profileId,
          mediaId: item.id,
          isSeriesGroup: useSeriesKey,
          seriesName: useSeriesKey ? item.seriesName : undefined,
          inFavorites: !currentlyInFavorites,
          tabId,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { favorites?: FavoriteEntry[] };
        if (Array.isArray(data.favorites)) {
          saveFavorites(data.favorites, profileId, accountId);
          setFavorites(data.favorites);
        }
      }
    } catch {
      // Local optimistic copy remains saved
    }

    const isSeriesTarget = Boolean(isSeriesGroup || isSeriesCatalogEntry(item));
    if (isSeriesTarget) {
      if (!currentlyInFavorites) {
        try {
          const pushResult = await ensurePushSubscription(token, profileId);
          setNotificationPromptState(!pushResult.osEnabled && pushResult.hint ? pushResult : null);
        } catch {
          // Keep favorites saved even if OS notification prompt fails
        }
      } else {
        const catalogById = new Map(catalogRef.current.map((entry) => [entry.id, entry]));
        if (!hasAnySeriesFavorite(nextList, catalogById)) {
          setNotificationPromptState(null);
        }
      }
    }
  }, []);

  const applyWatchedBatch = useCallback(async (
    targets: MediaItem[],
    watched: boolean,
    watchlistItemId?: string
  ) => {
    if (targets.length === 0) return;
    const currentProgress = progressMapRef.current;
    const profileId = activeProfileIdRef.current;
    const accountId = authUserIdRef.current;
    const token = authTokenRef.current;
    const tabId = getClientTabSyncId();
    const deviceId = getClientDeviceMeta().deviceId;
    const updates: Record<string, WatchProgressEntry> = {};

    for (const target of targets) {
      const entry = saveWatchProgress(
        target.id,
        watched ? target.durationSec : 0,
        false,
        target.durationSec,
        profileId,
        target,
        accountId,
        watched
      );
      if (entry) updates[target.id] = entry;
    }
    const nextProgressMap = { ...currentProgress, ...updates };
    setProgressMap(nextProgressMap);

    if (watched && watchlistItemId) {
      pruneCompletedFromWatchlist(watchlistItemId, nextProgressMap);
    }
    if (watched && libraryNotificationsRef.current.length > 0) {
      const catalogById = new Map(catalogRef.current.map((item) => [item.id, item]));
      const watchedIds = targets.map((t) => t.id);
      const remaining = libraryNotificationsRef.current.filter(
        (notif) =>
          !watchedIds.some((id) =>
            shouldRemoveNotificationForWatchedMedia(notif, id, catalogById)
          )
      );
      if (remaining.length !== libraryNotificationsRef.current.length) {
        setLibraryNotifications(remaining);
      }
    }

    if (effectiveDisableHistoryRef.current) return;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-playon-tab-id': tabId,
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const responses = await Promise.all(
      targets.map((target) =>
        fetch('/api/progress', {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify({
            profileId,
            mediaId: target.id,
            positionSec: watched ? target.durationSec : 0,
            durationSec: target.durationSec,
            watched,
            force: true,
            clientUpdatedAt: updates[target.id]?.clientUpdatedAt || updates[target.id]?.updatedAt || Date.now(),
            deviceId,
            tabId,
          }),
        })
      )
    );
    if (responses.some((response) => !response.ok)) {
      setPermissionNotice('Impossible de synchroniser le statut vu avec le serveur.');
      return;
    }
    const serverEntries = await Promise.all(
      responses.map((response) =>
        response
          .json()
          .then((data: { entry?: WatchProgressEntry }) => data?.entry || null)
          .catch(() => null)
      )
    );
    const syncedUpdates: Record<string, WatchProgressEntry> = {};
    for (const serverEntry of serverEntries) {
      if (serverEntry?.mediaId) {
        syncedUpdates[serverEntry.mediaId] = serverEntry;
      }
    }
    if (Object.keys(syncedUpdates).length > 0) {
      const merged = mergeServerProgressMap(syncedUpdates, profileId, accountId, undefined, {
        authoritative: true,
      });
      setProgressMap(merged);
    }
  }, [pruneCompletedFromWatchlist]);

  const handleToggleWatched = useCallback(async (
    item: MediaItem,
    isSeriesGroup = false,
    explicitWatched?: boolean
  ) => {
    const currentCatalog = catalogRef.current;
    const currentProgress = progressMapRef.current;
    const targets = isSeriesGroup ? getSeriesEpisodesForItem(currentCatalog, item) : [item];
    const currentlyWatched = isSeriesGroup
      ? isSeriesItemWatched(currentCatalog, item, currentProgress)
      : isWatchEntryCompleted(currentProgress[item.id], item.durationSec);
    const watched = explicitWatched ?? !currentlyWatched;
    await applyWatchedBatch(targets, watched, item.id);
  }, [applyWatchedBatch]);

  const handleToggleSeasonWatched = useCallback(async (
    seasonEpisodes: MediaItem[],
    explicitWatched: boolean
  ) => {
    if (seasonEpisodes.length === 0) return;
    await applyWatchedBatch(seasonEpisodes, explicitWatched, seasonEpisodes[0].id);
  }, [applyWatchedBatch]);

  const handleNotificationPermissionAction = useCallback(async () => {
    try {
      const result = await triggerNotificationPermissionAction(authTokenRef.current, activeProfileIdRef.current);
      setNotificationPromptState(!result.osEnabled && result.hint ? result : null);
    } catch {
      // Keep existing prompt state
    }
  }, []);

  const handleMarkNotificationsRead = useCallback(async () => {
    try {
      const notifications = await markLibraryNotificationsRead(authTokenRef.current, activeProfileIdRef.current);
      setLibraryNotifications(notifications);
      setNotificationError('');
    } catch (error) {
      setNotificationError(
        error instanceof Error ? error.message : 'Impossible de marquer les notifications comme lues.'
      );
    }
  }, []);

  const handleDismissNotification = useCallback(async (notificationId: string, mediaName?: string) => {
    const normalizedTarget = (mediaName || '').trim().toLowerCase();
    const previous = libraryNotificationsRef.current;
    setLibraryNotifications((prev) =>
      prev.filter((item) => {
        if (item.id === notificationId) return false;
        if (normalizedTarget && (item.mediaName || '').trim().toLowerCase() === normalizedTarget) {
          return false;
        }
        return true;
      })
    );
    try {
      const notifications = await dismissLibraryNotification(
        authTokenRef.current,
        activeProfileIdRef.current,
        notificationId,
        mediaName
      );
      setLibraryNotifications(notifications);
      setNotificationError('');
    } catch (error) {
      setLibraryNotifications(previous);
      setNotificationError(
        error instanceof Error ? error.message : 'Impossible de retirer la notification.'
      );
    }
  }, []);

  const handleDismissNotificationBanner = useCallback(() => {
    setNotificationPromptState(null);
  }, []);

  const handleOpenNotificationFromShelf = useCallback((mediaId: string) => {
    const item = catalogRef.current.find((entry) => entry.id === mediaId);
    if (item) openMediaDetail(item);
  }, [openMediaDetail]);

  const handleReshuffleFeatured = useCallback(() => {
    reseedShuffleSeeds();
  }, [reseedShuffleSeeds]);

  const handlePlayFromShelf = useCallback((item: MediaItem, trailer?: boolean) => {
    void openMediaPlayer(item, Boolean(trailer));
  }, [openMediaPlayer]);

  const handleOpenFavoritesFolder = useCallback(() => {
    startTransition(() => {
      setDetailContext(null);
      setActiveCollectionId(null);
      setSelectedShelf(null);
      setSelectedCategory('Favoris');
      setActiveTab('home');
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenShelf = useCallback((shelf: LibraryShelf) => {
    startTransition(() => {
      setDetailContext(null);
      setActiveCollectionId(null);
      setSelectedCategory('Tous');
      if (
        shelf.category === 'Séries' ||
        shelf.filterKind === 'recent-films' ||
        shelf.filterKind === 'recent-series' ||
        shelf.filterKind === 'recent-seasons' ||
        isSeasonalThemeShelfId(shelf.id)
      ) {
        setSelectedProvenance('Toutes');
      }
      if (shelf.filterKind === 'recent-films') {
        setSelectedYear('Toutes');
        setSelectedActor('Tous');
      }
      setSelectedShelf(shelf);
      setActiveTab('home');
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenCategory = useCallback((cat: MediaCategory) => {
    startTransition(() => {
      setDetailContext(null);
      setActiveCollectionId(null);
      setSelectedShelf(null);
      setSelectedCategory(cat);
      if (cat === 'Séries') setSelectedProvenance('Toutes');
      setActiveTab('home');
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenCastTab = useCallback(() => {
    startTransition(() => {
      setActiveTab('cast');
    });
  }, []);

  const handleOpenStreamBridgeSettings = useCallback(() => {
    try {
      window.sessionStorage.setItem('playon_admin_host_tab', 'apps');
    } catch {
      // The Admin tab remains available if session storage is disabled.
    }
    setActiveTab('network');
  }, []);

  const handleOpenHistoryFromShelf = useCallback(() => {
    openFamilyModal('history');
  }, [openFamilyModal]);

  const handleSplashComplete = useCallback(() => {
    setSplashOpen(false);
  }, []);

  const handleOpenManageProfilesFromSplash = useCallback(() => {
    openFamilyModal('profiles');
  }, [openFamilyModal]);

  return (
    <>
      <AnnouncementBanner authToken={authToken} />
      <PlayOnWelcomeSplash
        open={splashOpen}
        ready={!loadingCatalog}
        subtitle={splashSubtitle}
        profiles={familyProfiles}
        activeProfileId={activeProfileId}
        authToken={authToken}
        showProfilePicker={!needsHostSetup && !isBlockedByAuthGate}
        canManageProfiles={clientPermissions.canManageProfiles && appMode !== 'tv'}
        onSelectProfile={handleSelectProfile}
        onComplete={handleSplashComplete}
        onOpenManageProfiles={handleOpenManageProfilesFromSplash}
      />
      {renderAppShell()}
      {playingMedia && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black">
              <AppChunkFallback label="Chargement du lecteur…" />
            </div>
          }
        >
          <LazyVideoPlayerModal
            media={playingMedia}
            catalog={catalog}
            musicQueue={musicPlaybackQueue}
            musicShuffleEnabled={musicShuffleEnabled}
            musicRepeatMode={musicRepeatMode}
            onMusicShuffleChange={handleMusicShuffleChange}
            onMusicRepeatModeChange={setMusicRepeatMode}
            network={network}
            watchPartyConnection={watchPartyConnection}
            initialTrailerMode={playTrailerInitial}
            startFromBeginning={playStartFromBeginning}
            disableHistory={effectiveDisableHistory}
            isDownloadedOffline={vaultIdSet.has(playingMedia.id)}
            allowOfflineDownloads={effectiveAllowOffline}
            canCastTv={clientPermissions.canCastTv}
            canUseWatchParty={clientPermissions.canUseWatchParty}
            authToken={authToken}
            streamTicket={playingTicket}
            ticketLoading={playingTicketLoading}
            activeAccountId={authState.user?.id}
            activeProfileId={activeProfileId}
            playerPreferences={playerPreferences}
            onUpdatePlayerPreferences={(patch) => {
              setPlayerPreferences(
                savePlayerPreferences(patch, activeProfileId, playerPreferencesAccountId)
              );
            }}
            onResetPlayerPreferences={() => {
              resetPlayerPreferencesLocal(activeProfileId, playerPreferencesAccountId);
              setPlayerPreferences(null);
            }}
            onProgressUpdated={handlePlayerProgressUpdated}
            watchParty={watchParty}
            watchPartyUserName={
              partyUserName && partyUserName !== 'Spectateur'
                ? partyUserName
                : resolvedWatchPartyUserName
            }
            onClose={() => {
              if (watchParty) {
                leaveWatchParty();
              }
              setPlayingMedia(null);
              setPlayingTicket(null);
              setPlayingTicketLoading(false);
              setPlayTrailerInitial(false);
              setPlayStartFromBeginning(false);
              setMusicPlaybackQueue([]);
              if (!effectiveDisableHistory) {
                window.setTimeout(() => {
                  void refreshProgress();
                }, 450);
              }
            }}
            onStop={handleStopPlayer}
            onSwitchMedia={(next) => openMediaPlayer(next, { startFromBeginning: true })}
            onCastToCode={(code, media, positionSec) =>
              sendCastCommandToCode(code, 'load', {
                mediaId: media.id,
                ...(typeof positionSec === 'number' && positionSec > 0 ? { positionSec } : {}),
              })
            }
            activeCastCode={activeCastCode}
            pairedSession={pairedSession}
            onJoinCastSession={joinCastSession}
            onDisconnectCastSession={disconnectCastSession}
            onSendCastCommand={(action, payload) =>
              sendCastCommandToCode(activeCastCode, action, payload)
            }
            onVaultChanged={refreshVault}
            onCreateWatchParty={createWatchParty}
            onJoinWatchParty={joinWatchParty}
            onSyncWatchParty={syncWatchParty}
            onSendPartyChat={sendPartyChat}
            onLeaveWatchParty={leaveWatchParty}
          />
        </Suspense>
      )}
      {isAdmin && seasonalThemeModal.open && (
        <Suspense fallback={null}>
          <LazySeasonalThemeModal
            open={seasonalThemeModal.open}
            catalog={catalog}
            seasonalExclusions={seasonalExclusions}
            seasonalInclusions={seasonalInclusions}
            initialThemeId={seasonalThemeModal.themeId}
            targetMedia={seasonalThemeModal.targetMedia}
            onClose={() => setSeasonalThemeModal({ open: false })}
            onToggleInclusion={handleToggleSeasonalInclusion}
            onToggleExclusion={handleToggleSeasonalExclusion}
          />
        </Suspense>
      )}
    </>
  );
}
