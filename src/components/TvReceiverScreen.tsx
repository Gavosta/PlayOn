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
import type {
  CastSessionState,
  FamilyProfile,
  MediaCategory,
  MediaItem,
  TranscodeQuality,
  UpdateStatus,
  WatchlistEntry,
  WatchProgressEntry,
} from '../types/media';
import {
  formatDuration,
  formatPlayerTime,
  formatSeriesEpisodeLabel,
  getClientDeviceMeta,
  getFastCoverUrl,
  isMediaInWatchlist,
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

function detectTvCodecCaps() {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') {
    return { supportsHevc8: false, supportsHevc10: false, supportsAc3: false, supportsEac3: false, supportsAv1: false };
  }
  const ua = navigator.userAgent || '';
  const isAppleWebKit =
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
  return {
    supportsHevc8: isAppleWebKit && (check('video/mp4; codecs="hvc1.1.6.L120.B0"') || check('video/mp4; codecs="hev1.1.6.L120.B0"')),
    supportsHevc10: isAppleWebKit && (check('video/mp4; codecs="hvc1.2.4.L120.B0"') || check('video/mp4; codecs="hev1.2.4.L120.B0"')),
    supportsAc3: isAppleWebKit && (check('audio/mp4; codecs="ac-3"') || check('video/mp4; codecs="ac-3"')),
    supportsEac3: isAppleWebKit && (check('audio/mp4; codecs="ec-3"') || check('video/mp4; codecs="ec-3"')),
    supportsAv1: false,
  };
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
  disableHistory?: boolean;
  shuffleSeed?: number;
  onReshuffleFeatured?: () => void;
  onOpenUpdates?: () => void;
  onSwitchProfile?: () => void;
  onProgressUpdated?: (entry: WatchProgressEntry) => void;
  onToggleWatched?: (item: MediaItem, isSeriesGroup?: boolean, explicitWatched?: boolean) => void;
  onToggleWatchlist?: (item: MediaItem, isSeriesGroup?: boolean) => void;
  onExitTvMode: () => void;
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
  const [tvAdminOpen, setTvAdminOpen] = useState(false);
  const [tvViewMode, setTvViewMode] = useState<'library' | 'categories'>('library');
  const [tvSelectedCategory, setTvSelectedCategory] = useState<'Toutes' | MediaCategory>('Toutes');
  const [expandedRecentShelfIds, setExpandedRecentShelfIds] = useState<Record<string, boolean>>({});
  const [session, setSession] = useState<CastSessionState | null>(null);
  const [localMedia, setLocalMedia] = useState<MediaItem | null>(null);
  const [tvDetail, setTvDetail] = useState<{ item: MediaItem; seasonNumber?: number } | null>(null);
  const [streamTicket, setStreamTicket] = useState<string | null>(null);
  const [ticketLoading, setTicketLoading] = useState(false);
  const [quality, setQuality] = useState<TranscodeQuality>('original');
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
  const activeTvShuffleSeed = externalShuffleSeed ?? localTvShuffleSeed;

  const tvCodecCaps = useMemo(() => detectTvCodecCaps(), []);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastTvSyncRef = useRef<number>(0);
  const lastTvUpdatedAtRef = useRef<number>(0);
  const flushedTvMediaIdRef = useRef<string>('');
  const isTvStoppingRef = useRef<boolean>(false);
  const lastTvPlaybackByMediaRef = useRef<
    Record<string, { media: MediaItem; posSec: number; durSec: number; ended: boolean }>
  >({});
  const isLiveTranscodeRef = useRef(false);
  const pointerScrubbingRef = useRef(false);

  const knownDuration =
    localMedia && localMedia.durationSec > 0 ? localMedia.durationSec : probedDurationSec;

  const getActualCurrentTime = useCallback(() => {
    const el = videoRef.current;
    const raw = el && Number.isFinite(el.currentTime) ? el.currentTime : 0;
    const offset = isLiveTranscodeRef.current ? transcodeStartSec : 0;
    const total = offset + raw;
    const maxDur = duration > 0 ? duration : knownDuration;
    return maxDur > 0 ? Math.min(total, maxDur) : total;
  }, [duration, knownDuration, transcodeStartSec]);

  const getEffectiveDuration = useCallback(() => {
    const el = videoRef.current;
    const nativeDur = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    if (isLiveTranscodeRef.current) {
      if (knownDuration > 0) return knownDuration;
      if (nativeDur > 0) return transcodeStartSec + nativeDur;
      return duration > 0 ? duration : 0;
    }
    if (nativeDur > 0) return nativeDur;
    if (knownDuration > 0) return knownDuration;
    return duration > 0 ? duration : 0;
  }, [duration, knownDuration, transcodeStartSec]);

  const attemptTvPlayback = async (el: HTMLVideoElement) => {
    try {
      await el.play();
      setNeedsPlaybackGesture(false);
      setAutoplayMutedNotice(false);
    } catch (error) {
      const errorName =
        error && typeof error === 'object' && 'name' in error
          ? String((error as { name?: string }).name || '')
          : '';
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
  };

  useEffect(() => {
    setFallbackLevel(0);
    setPlaybackError('');
    setAutoplayMutedNotice(false);
    setNeedsPlaybackGesture(false);
    setStreamTicket(null);
    setTicketLoading(Boolean(localMedia && authToken));
    setQuality('original');
    setQualityOpen(false);
    setTranscodeStartSec(0);
    setCurrentTime(0);
    setProbedDurationSec(0);
    setScrubTime(null);
    isTvStoppingRef.current = false;
    flushedTvMediaIdRef.current = '';
    isLiveTranscodeRef.current = false;
    setDuration(localMedia?.durationSec && localMedia.durationSec > 0 ? localMedia.durationSec : 0);

    if (!localMedia) {
      setTicketLoading(false);
      return;
    }
    lastTvPlaybackByMediaRef.current[localMedia.id] = {
      media: localMedia,
      posSec: 0,
      durSec: localMedia.durationSec > 0 ? localMedia.durationSec : 0,
      ended: false,
    };

    let active = true;
    const device = getClientDeviceMeta();
    const authHeaders: Record<string, string> = {};
    if (authToken) authHeaders.Authorization = `Bearer ${authToken}`;

    const run = async () => {
      let ticket: string | null = null;
      if (authToken) {
        try {
          const ticketRes = await fetch(`/api/media/${encodeURIComponent(localMedia.id)}/stream-ticket`, {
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

      if (localMedia.durationSec <= 0) {
        const qs = ticket ? `?ticket=${encodeURIComponent(ticket)}` : '';
        const probeRes = await fetch(
          `/api/media/${encodeURIComponent(localMedia.id)}/probe${qs}`,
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
  }, [localMedia?.id, localMedia?.durationSec, authToken]);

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
      const pausedBeforeEnd = force && !ended && safeDur > 0 && posSec < safeDur;
      const watchedOverride = ended ? true : pausedBeforeEnd ? false : undefined;
      const now = Date.now();
      const clientUpdatedAt = Math.max(now, lastTvUpdatedAtRef.current + 1);
      lastTvUpdatedAtRef.current = clientUpdatedAt;
      const entry = saveWatchProgress(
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
      if (entry) onProgressUpdated?.(entry);
      if (force || ended || now - lastTvSyncRef.current >= 4000) {
        lastTvSyncRef.current = now;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        fetch('/api/progress', {
          method: 'POST',
          headers,
          credentials: 'include',
          keepalive: force || ended,
          body: JSON.stringify({
            profileId: activeProfileId,
            mediaId: mediaItem.id,
            positionSec: Math.floor(posSec),
            durationSec: Math.floor(safeDur),
            clientUpdatedAt: entry?.updatedAt || clientUpdatedAt,
            ...(typeof watchedOverride === 'boolean'
              ? { watched: watchedOverride }
              : entry?.watched === true
                ? { watched: true }
                : {}),
          }),
        }).catch(() => {});
      }
    },
    [activeAccountId, activeProfileId, authToken, disableHistory, onProgressUpdated]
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

    const init = async () => {
      try {
        const res = await fetch('/api/cast/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const created = (await res.json()) as CastSessionState;
        if (!active) return;
        setSession(created);

        source = new EventSource(`/api/cast/events/${created.code}?role=receiver`);
        source.onopen = () => {
          if (active) setConnected(true);
        };
        source.onmessage = (evt) => {
          try {
            const next = JSON.parse(evt.data) as CastSessionState;
            setSession(next);
            if (next.mediaId) {
              const found = catalog.find((item) => item.id === next.mediaId) || null;
              setLocalMedia(found);
            } else if (next.status === 'idle') {
              setLocalMedia(null);
            }
          } catch {
            // Ignore malformed event
          }
        };
        source.onerror = () => {
          if (active) setConnected(false);
        };
      } catch {
        if (active) setConnected(false);
      }
    };

    init();
    return () => {
      active = false;
      source?.close();
    };
  }, [catalog]);

  const handleSeekTv = useCallback(
    (targetSec: number) => {
      const el = videoRef.current;
      if (!el || !localMedia) return;
      const maxDur = getEffectiveDuration();
      const clamped = Math.max(0, maxDur > 0 ? Math.min(targetSec, maxDur) : targetSec);
      setCurrentTime(clamped);
      syncTvProgress(localMedia, clamped, maxDur, true);

      if (!isLiveTranscodeRef.current) {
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
        el.currentTime = localTarget;
      } else {
        setTranscodeStartSec(Math.floor(clamped));
      }
    },
    [getEffectiveDuration, localMedia, syncTvProgress, transcodeStartSec]
  );

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !session || !localMedia) return;
    el.volume = session.volume;
    el.muted = session.muted;

    if (Math.abs(getActualCurrentTime() - session.positionSec) > 2.5) {
      handleSeekTv(session.positionSec);
    }

    if (session.status === 'playing' && el.paused) {
      el.play().then(
        () => setNeedsPlaybackGesture(false),
        () => setNeedsPlaybackGesture(true)
      );
    } else if (session.status === 'paused' && !el.paused) {
      el.pause();
      setNeedsPlaybackGesture(false);
    }
  }, [session, localMedia, getActualCurrentTime, handleSeekTv]);

  useEffect(() => {
    const onTvToggle = () => {
      const el = videoRef.current;
      if (!el) return;
      if (el.paused) el.play().catch(() => {});
      else el.pause();
    };
    window.addEventListener('playon-tv-toggle', onTvToggle);
    window.addEventListener('librestream-tv-toggle', onTvToggle);
    return () => {
      window.removeEventListener('playon-tv-toggle', onTvToggle);
      window.removeEventListener('librestream-tv-toggle', onTvToggle);
    };
  }, []);

  const handleStopTvPlayback = useCallback(() => {
    if (!localMedia) return;
    isTvStoppingRef.current = true;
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
    return {
      totalEligible: eligible.length,
      items: seededShuffleArray(eligible, activeTvShuffleSeed).slice(0, 30),
    };
  }, [catalog, activeTvShuffleSeed]);

  const tvNonSeriesItems = useMemo(
    () =>
      catalog
        .filter((item) => !isSeriesMediaItem(item))
        .sort((a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title, 'fr')),
    [catalog]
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

  const tvRecentShelves = useMemo(
    () =>
      buildLibraryShelves(catalog, progressMap).filter(
        (shelf) =>
          shelf.filterKind === 'recent-films' ||
          shelf.filterKind === 'recent-series' ||
          shelf.filterKind === 'recent-seasons'
      ),
    [catalog, progressMap]
  );

  useEffect(() => {
    const urls: string[] = [];
    for (const shelf of tvRecentShelves) {
      for (const entry of shelf.entries.slice(0, 12)) {
        const u = getFastCoverUrl(entry.item.backdropUrl || entry.item.posterUrl, 'thumb');
        if (u) urls.push(u);
      }
    }
    for (const item of tvNonSeriesItems) {
      const u = getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb');
      if (u) urls.push(u);
    }
    for (const grp of tvSeriesGroups) {
      const u = getFastCoverUrl(grp.item.backdropUrl || grp.item.posterUrl, 'thumb');
      if (u) urls.push(u);
    }
    if (urls.length > 0) {
      warmCoverUrls(urls, 36);
    }
  }, [tvRecentShelves, tvNonSeriesItems, tvSeriesGroups]);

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
        const items = catalog
          .filter((item) => item.category === def.category && !isSeriesMediaItem(item))
          .sort((a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title, 'fr'))
          .map((item) => ({
            item,
            isGroupedSeries: false,
            episodeCount: 1,
            seasonCount: 0,
          }));
        return {
          category: def.category,
          label: def.label,
          groups: items,
        };
      })
      .filter((bucket) => bucket.groups.length > 0);
  }, [catalog, tvSeriesGroups]);

  if (localMedia) {
    // Always preserve Original quality (never force downgrade to 720p/1080p); fallback enables CPU H.264 8-bit + AAC stereo
    const activeQuality: TranscodeQuality = quality;

    const params = new URLSearchParams();
    if (streamTicket) params.set('ticket', streamTicket);
    if (activeQuality !== 'original') params.set('quality', activeQuality);
    if (fallbackLevel >= 1) {
      params.set('safe', '1');
      params.set('alayout', 'stereo');
      params.set('bdepth', '8bit');
    } else {
      if (tvCodecCaps.supportsHevc8) params.set('hevc', '1');
      if (tvCodecCaps.supportsHevc10) params.set('hevc10', '1');
      if (tvCodecCaps.supportsAc3) params.set('ac3', '1');
      if (tvCodecCaps.supportsEac3) params.set('eac3', '1');
    }
    if (transcodeStartSec > 0) params.set('t', String(Math.floor(transcodeStartSec)));
    const qs = params.toString();
    const streamSrc = ticketLoading
      ? ''
      : qs
        ? `/api/stream/${encodeURIComponent(localMedia.id)}?${qs}`
        : `/api/stream/${encodeURIComponent(localMedia.id)}`;

    const qualityOptions: Array<{ id: TranscodeQuality; label: string }> =
      localMedia.mediaKind === 'audio'
        ? [
            { id: 'original', label: 'Original' },
            { id: 'audio-lossless', label: 'Lossless (FLAC)' },
            { id: 'audio-aac', label: 'AAC 320 kbps' },
            { id: 'audio-ac3', label: 'AC3 448 kbps' },
          ]
        : [
            { id: 'original', label: 'Original' },
            { id: '4k', label: '4K (2160p)' },
            { id: '2k', label: '2K (1440p)' },
            { id: '1080p', label: '1080p' },
            { id: '720p', label: '720p' },
          ];

    const displayedTime = scrubTime !== null ? scrubTime : currentTime;
    const sliderMax = Number.isFinite(duration) && duration > 0 ? duration : Math.max(displayedTime, 1);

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
                qualityOpen || activeQuality !== 'original'
                  ? 'playon-btn-primary'
                  : 'bg-[#171C28] border border-white/10 text-[#F4F5F7]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{activeQuality === 'original' ? 'Original' : activeQuality.toUpperCase()}</span>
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
          <video
            key={localMedia.id}
            ref={videoRef}
            src={streamSrc || undefined}
            poster={!isPlaying ? localMedia.backdropUrl || localMedia.posterUrl || undefined : undefined}
            autoPlay
            playsInline
            preload="auto"
            disablePictureInPicture
            controlsList="nodownload noplaybackrate"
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
                el.muted = false;
                el.volume = 1;
                void attemptTvPlayback(el);
              } else {
                el.pause();
              }
            }}
            onLoadedMetadata={() => {
              const el = videoRef.current;
              if (!el) return;
              el.muted = false;
              el.volume = 1;
              setAutoplayMutedNotice(false);
              setPlaybackError('');
              const nativeDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
              const isLive =
                fallbackLevel >= 1 ||
                activeQuality !== 'original' ||
                !Number.isFinite(el.duration) ||
                el.duration <= 0;
              isLiveTranscodeRef.current = isLive;
              const resolvedDur = isLive
                ? knownDuration > 0
                  ? knownDuration
                  : nativeDur > 0
                    ? transcodeStartSec + nativeDur
                    : 0
                : nativeDur > 0
                  ? nativeDur
                  : knownDuration;
              setDuration(resolvedDur);
              void attemptTvPlayback(el);
            }}
            onDurationChange={() => {
              const el = videoRef.current;
              if (!el) return;
              const nativeDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
              const isLive =
                fallbackLevel >= 1 ||
                activeQuality !== 'original' ||
                !Number.isFinite(el.duration) ||
                el.duration <= 0;
              isLiveTranscodeRef.current = isLive;
              const resolvedDur = isLive
                ? knownDuration > 0
                  ? knownDuration
                  : nativeDur > 0
                    ? transcodeStartSec + nativeDur
                    : 0
                : nativeDur > 0
                  ? nativeDur
                  : knownDuration;
              setDuration(resolvedDur);
            }}
            onPlay={() => setIsPlaying(true)}
            onPlaying={() => setIsPlaying(true)}
            onError={() => {
              if (!streamSrc) return;
              if (fallbackLevel === 0) {
                setTranscodeStartSec(Math.floor(getActualCurrentTime()));
                setFallbackLevel(1);
              } else if (fallbackLevel === 1) {
                setTranscodeStartSec(Math.floor(getActualCurrentTime()));
                setFallbackLevel(2);
              } else {
                setPlaybackError('Flux vidéo incompatible sur cet appareil TV.');
              }
            }}
            onTimeUpdate={() => {
              const el = videoRef.current;
              if (!el || isTvStoppingRef.current) return;
              const pos = getActualCurrentTime();
              const dur = getEffectiveDuration();
              if (!pointerScrubbingRef.current) setCurrentTime(pos);
              if (dur > 0 && dur !== duration) setDuration(dur);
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
                fallbackLevel === 0 &&
                !el.paused &&
                el.currentTime >= 4.0 &&
                el.videoWidth === 0
              ) {
                setTranscodeStartSec(Math.floor(pos));
                setFallbackLevel(1);
              }
            }}
            onPause={() => {
              setIsPlaying(false);
              if (isTvStoppingRef.current || flushedTvMediaIdRef.current === localMedia.id) return;
              const el = videoRef.current;
              if (el && (el.currentTime > 0 || el.ended)) {
                syncTvProgress(
                  localMedia,
                  getActualCurrentTime(),
                  getEffectiveDuration(),
                  true,
                  Boolean(el.ended)
                );
              }
            }}
            onEnded={() => {
              setIsPlaying(false);
              const dur = getEffectiveDuration() || Math.max(1, getActualCurrentTime());
              flushedTvMediaIdRef.current = localMedia.id;
              syncTvProgress(localMedia, dur, dur, true, true);
            }}
            className="w-full flex-1 min-h-0 max-h-[calc(100dvh-14.5rem)] object-contain rounded-xl bg-black"
          />

          {qualityOpen && (
            <div className="w-full max-w-4xl p-3 rounded-2xl bg-[#11151E] border border-white/10 flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#9AA3B2] mr-2">Qualité :</span>
              {qualityOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    const pos = getActualCurrentTime();
                    setTranscodeStartSec(opt.id === 'original' ? 0 : Math.floor(pos));
                    setQuality(opt.id);
                    setQualityOpen(false);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                    activeQuality === opt.id
                      ? 'playon-btn-primary'
                      : 'bg-[#090B10] border border-white/10 text-[#D1D5DB]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {/* Synchronized TV Progress & Transport Bar (No speed selector, no mini-player) */}
          <div className="w-full max-w-5xl bg-[#090B10]/90 border border-white/10 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono tabular-nums text-[#D1D5DB] min-w-[3.5rem]">
                {formatPlayerTime(displayedTime)}
              </span>
              <input
                type="range"
                min={0}
                max={sliderMax}
                step={0.5}
                value={Math.min(displayedTime, sliderMax)}
                onPointerDown={() => {
                  pointerScrubbingRef.current = true;
                  setScrubTime(currentTime);
                }}
                onChange={(e) => {
                  const val = Number(e.target.value);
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
                className="w-full accent-[#FB923C] cursor-pointer h-1.5"
              />
              <span className="text-xs font-mono tabular-nums text-[#D1D5DB] min-w-[3.5rem] text-right">
                {duration > 0 ? formatPlayerTime(duration) : '--:--'}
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
                  if (el.paused) el.play().catch(() => {});
                  else el.pause();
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
                {!detailIsSeries && (
                  <button
                    type="button"
                    onClick={() => setLocalMedia(tvDetail.item)}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl playon-btn-primary text-sm font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Lire maintenant</span>
                  </button>
                )}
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
                            referrerPolicy="no-referrer"
                            loading="lazy"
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
                        onClick={() => setLocalMedia(ep)}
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
            <p className="text-sm text-[#9AA3B2]">
              Interface 10 pieds pour Amazon Fire TV Stick, Android TV et Récepteur Cast
            </p>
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
                        : `v${updateStatus?.currentVersion || '1.1.134'}`}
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

            <button
              type="button"
              onClick={onExitTvMode}
              className="px-5 py-3 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
            >
              Quitter le mode TV
            </button>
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
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                        {bucket.groups.map((grp) => {
                          const item = grp.item;
                          const itemWatched = grp.isGroupedSeries
                            ? isSeriesItemWatched(catalog, item, progressMap)
                            : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                          const cardTitle = grp.isGroupedSeries ? item.seriesName || item.title : item.title;
                          return (
                            <div
                              key={`tv-c-${bucket.category}-${item.id}`}
                              className="group relative bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden transition-transform duration-150 hover:-translate-y-0.5 hover:border-[#FB923C]/50"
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
                                className="block w-full text-left focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                              >
                                <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                  {item.backdropUrl || item.posterUrl ? (
                                    <img
                                      src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                      alt={cardTitle}
                                      loading="lazy"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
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
                                    className={`absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center backdrop-blur-md border transition-all focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                      inWl
                                        ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md'
                                        : 'bg-[#090B10]/80 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C]'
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
                                  className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                    itemWatched
                                      ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                      : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                  }`}
                                >
                                  {itemWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                </button>
                              ) : (
                                <span
                                  className={`pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 ${
                                    itemWatched
                                      ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                      : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                  }`}
                                >
                                  {itemWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))}
              </div>
            ) : (
              <div className="space-y-10">
                {tvWatchlistItems.length > 0 && (
                  <section className="space-y-4">
                    <h2 className="text-xl font-semibold flex items-center gap-2.5">
                      <Bookmark className="w-5 h-5 text-[#FB923C]" />
                      <span>À visionner prochainement</span>
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                      {tvWatchlistItems.map((entry) => {
                        const item = entry.item;
                        const wlTitle = entry.isGroupedSeries
                          ? item.seriesName || item.title
                          : item.title;
                        const wlWatched = entry.isGroupedSeries
                          ? isSeriesItemWatched(catalog, item, progressMap)
                          : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                        return (
                          <div
                            key={entry.key}
                            className="group relative bg-[#11151E] border border-[#FB923C]/30 rounded-2xl overflow-hidden transition-transform duration-150 hover:-translate-y-0.5 hover:border-[#FB923C]"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setTvDetail({
                                  item,
                                  seasonNumber: entry.isGroupedSeries ? item.seasonNumber || 1 : undefined,
                                })
                              }
                              className="block w-full text-left focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                {item.backdropUrl || item.posterUrl ? (
                                  <img
                                    src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                    alt={wlTitle}
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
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
                                className="absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center bg-[#FB923C] border border-[#FDE047]/60 text-[#090B10] shadow-md focus-visible:ring-2 focus-visible:ring-white focus:outline-none cursor-pointer"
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
                                className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                  wlWatched
                                    ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                    : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                }`}
                              >
                                {wlWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                <section className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-xl font-semibold flex items-center gap-2">
                      <Sparkles className="w-5 h-5 text-[#FB923C]" />
                      <span>Films à l’affiche</span>
                    </h2>
                    {tvFeatured.totalEligible > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          onReshuffleFeatured
                            ? onReshuffleFeatured()
                            : setLocalTvShuffleSeed(createRandomShuffleSeed())
                        }
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                      >
                        <Shuffle className="w-4 h-4 text-[#FB923C]" />
                        <span>Mélanger</span>
                      </button>
                    )}
                  </div>

                  {tvFeatured.items.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                      {tvFeatured.items.map((item) => {
                        const featWatched = isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                        return (
                          <div
                            key={`tv-feat-${item.id}`}
                            className="group relative bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden transition-transform duration-150 hover:-translate-y-0.5 hover:border-[#FB923C]/50"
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
                              className="block w-full text-left focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                {item.backdropUrl || item.posterUrl ? (
                                  <img
                                    src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                    alt={item.title}
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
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
                                  className={`absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center backdrop-blur-md border transition-all focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                    inWl
                                      ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md'
                                      : 'bg-[#090B10]/80 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C]'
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
                                className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                  featWatched
                                    ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                    : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                }`}
                              >
                                {featWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                              </button>
                            ) : (
                              <span
                                className={`pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 ${
                                  featWatched
                                    ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                    : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                }`}
                              >
                                {featWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-[#11151E] border border-white/10 px-6 py-5 text-sm text-[#9AA3B2]">
                      Aucun film sorti en {new Date().getFullYear()} sur les 3 dernières semaines pour le moment.
                    </div>
                  )}
                </section>

                {/* Nouveautés Films, Nouveautés Séries (year desc from current year) & Nouvelles saisons ajoutées */}
                {tvRecentShelves.map((shelf) => {
                  const isExpanded = Boolean(expandedRecentShelfIds[shelf.id]);
                  const visibleEntries = isExpanded ? shelf.entries : shelf.entries.slice(0, 12);
                  const isSeasonShelf = shelf.filterKind === 'recent-seasons';
                  const isSeriesShelf = shelf.filterKind === 'recent-series' || isSeasonShelf;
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
                        {shelf.entries.length > 12 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRecentShelfIds((prev) => ({
                                ...prev,
                                [shelf.id]: !prev[shelf.id],
                              }))
                            }
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-semibold text-[#FDBA74] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                          >
                            <span>
                              {isExpanded ? 'Réduire' : 'Tout voir'}
                            </span>
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                        {visibleEntries.map((entry) => {
                          const item = entry.item;
                          const sTitle = isSeriesShelf ? item.seriesName || item.title : item.title;
                          const targetSeason = entry.seasonNumber ?? (isSeriesShelf ? item.seasonNumber || 1 : undefined);
                          const cardWatched = isSeasonShelf && entry.seasonNumber
                            ? (() => {
                                const sKey = normalizeSeriesLookupKey(item.seriesName || item.title);
                                const seasonEps = catalog.filter((ep) => {
                                  const epKey = normalizeSeriesLookupKey(ep.seriesName || ep.title);
                                  const sameSeries = sKey ? epKey === sKey : ep.id === item.id;
                                  const epSeason =
                                    ep.seasonNumber && ep.seasonNumber > 0
                                      ? Math.trunc(ep.seasonNumber)
                                      : 1;
                                  return sameSeries && epSeason === entry.seasonNumber;
                                });
                                const list = seasonEps.length > 0 ? seasonEps : [item];
                                return list.every((ep) =>
                                  isWatchEntryCompleted(progressMap[ep.id], ep.durationSec)
                                );
                              })()
                            : isSeriesShelf
                              ? isSeriesItemWatched(catalog, item, progressMap)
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
                              className="group relative bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden transition-transform duration-150 hover:-translate-y-0.5 hover:border-[#FB923C]/50"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setTvDetail({
                                    item,
                                    seasonNumber: targetSeason,
                                  })
                                }
                                className="block w-full text-left focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                              >
                                <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                  {item.backdropUrl || item.posterUrl ? (
                                    <img
                                      src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                      alt={sTitle}
                                      loading="lazy"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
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
                                    className={`absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center backdrop-blur-md border transition-all focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                      inWl
                                        ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md'
                                        : 'bg-[#090B10]/80 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C]'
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
                                  className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                    cardWatched
                                      ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                      : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                  }`}
                                >
                                  {cardWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                </button>
                              ) : (
                                <span
                                  className={`pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 ${
                                    cardWatched
                                      ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                      : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                  }`}
                                >
                                  {cardWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}

                {/* Unified Non-Series Library (all non-series categories grouped in 1 section) */}
                {tvNonSeriesItems.length > 0 && (
                  <section className="space-y-4">
                    <h2 className="text-xl font-semibold flex items-baseline gap-2.5">
                      <span>Films &amp; Médias</span>
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                      {tvNonSeriesItems.map((item) => {
                        const libWatched = isWatchEntryCompleted(progressMap[item.id], item.durationSec);
                        return (
                          <div
                            key={`tv-lib-${item.id}`}
                            className="group relative bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden transition-transform duration-150 hover:-translate-y-0.5 hover:border-white/20"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setTvDetail({
                                  item,
                                  seasonNumber: undefined,
                                })
                              }
                              className="block w-full text-left focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                {item.backdropUrl || item.posterUrl ? (
                                  <img
                                    src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                    alt={item.title}
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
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
                                  className={`absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center backdrop-blur-md border transition-all focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                    inWl
                                      ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md'
                                      : 'bg-[#090B10]/80 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C]'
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
                                className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                  libWatched
                                    ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                    : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                }`}
                              >
                                {libWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                              </button>
                            ) : (
                              <span
                                className={`pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 ${
                                  libWatched
                                    ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                    : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                }`}
                              >
                                {libWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Standalone Series Section */}
                {tvSeriesGroups.length > 0 && (
                  <section className="space-y-4">
                    <h2 className="text-xl font-semibold flex items-baseline gap-2.5">
                      <Tv className="w-5 h-5 text-[#FB923C] self-center" />
                      <span>Séries</span>
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-5">
                      {tvSeriesGroups.map((grp) => {
                        const item = grp.item;
                        const sWatched = isSeriesItemWatched(catalog, item, progressMap);
                        const sTitle = item.seriesName || item.title;
                        return (
                          <div
                            key={`tv-series-${item.id}`}
                            className="group relative bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden transition-transform duration-150 hover:-translate-y-0.5 hover:border-[#FB923C]/50"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setTvDetail({
                                  item,
                                  seasonNumber: item.seasonNumber || 1,
                                })
                              }
                              className="block w-full text-left focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                            >
                              <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                                {item.backdropUrl || item.posterUrl ? (
                                  <img
                                    src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                                    alt={sTitle}
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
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
                                  className={`absolute top-2 left-2 z-20 w-8 h-8 rounded-lg inline-flex items-center justify-center backdrop-blur-md border transition-all focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                    inWl
                                      ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md'
                                      : 'bg-[#090B10]/80 border-white/25 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C]'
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
                                className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                                  sWatched
                                    ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                    : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                }`}
                              >
                                {sWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                              </button>
                            ) : (
                              <span
                                className={`pointer-events-none absolute top-2 right-2 z-20 w-8 h-8 rounded-full inline-flex items-center justify-center border-2 ${
                                  sWatched
                                    ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_14px_rgba(34,197,94,0.85)]'
                                    : 'bg-[#EF4444] border-white text-white shadow-[0_3px_14px_rgba(239,68,68,0.85)]'
                                }`}
                              >
                                {sWatched ? <Check className="w-4 h-4 stroke-[3.25]" /> : <Eye className="w-4 h-4 stroke-[2.5]" />}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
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
