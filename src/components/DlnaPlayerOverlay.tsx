import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  ChevronDown,
  ChevronUp,
  ListVideo,
  Minimize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Square,
  Tv,
  X,
} from 'lucide-react';
import { CastSeekBar } from './CastSeekBar';
import type { MediaItem, WatchProgressEntry } from '../types/media';
import {
  formatPlayerTime,
  formatSeriesEpisodeLabel,
  getClientDeviceMeta,
  getClientTabSyncId,
  getFastCoverUrl,
  isDlnaPlaybackAtCredits,
  saveWatchProgress,
} from '../utils/format';
import {
  clearDlnaCastSession,
  hydrateDlnaCastSessionFromServer,
  setDlnaNotifMode,
  setDlnaPlayerExpanded,
  updateDlnaCastSession,
  useDlnaCastStore,
  type ActiveDlnaCastSession,
} from '../utils/dlnaCastStore';
import { buildContinuousEpisodeQueue } from '../utils/playerQueue';
import { getPlayOnServerOrigin } from '../utils/clientVersion';

interface PlayOnNativeDlnaBridge {
  updateDlnaNotification?: (jsonPayload: string) => boolean;
  clearDlnaNotification?: () => boolean;
  getActiveDlnaState?: () => string;
  hasNotificationPermission?: () => boolean;
  requestNotificationPermission?: () => boolean;
}

function getNativeDlnaBridge(): PlayOnNativeDlnaBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as Window & { PlayOnNative?: PlayOnNativeDlnaBridge }).PlayOnNative;
  return bridge && typeof bridge.updateDlnaNotification === 'function' ? bridge : null;
}

interface DlnaPlayerOverlayProps {
  authToken?: string | null;
  catalog?: MediaItem[];
  activeProfileId?: string;
  accountId?: string;
  disableHistory?: boolean;
  onProgressUpdated?: (entry: WatchProgressEntry, syncUi?: boolean, forceApply?: boolean) => void;
  onRefreshProgress?: (profileId?: string) => void;
}

function buildEpisodeSubtitle(item: MediaItem): string | undefined {
  const epLabel = formatSeriesEpisodeLabel(item);
  if (item.seriesName) {
    return epLabel ? `${item.seriesName} · ${epLabel} · ${item.title}` : `${item.seriesName} · ${item.title}`;
  }
  return item.durationSec > 0 ? formatPlayerTime(item.durationSec) : undefined;
}

function buildItemCover(item: MediaItem | undefined | null, fallback?: string): string | undefined {
  const raw = item?.posterUrl || item?.backdropUrl || fallback || '';
  if (!raw) return undefined;
  return getFastCoverUrl(raw, 'thumb');
}

function postSwDlnaNotification(
  type: 'DLNA_NOTIFICATION_UPDATE' | 'DLNA_NOTIFICATION_CLEAR',
  payload?: Record<string, unknown>
): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.ready
    .then((registration) => {
      const target =
        registration.active || registration.waiting || navigator.serviceWorker.controller;
      target?.postMessage(payload ? { type, payload } : { type });
    })
    .catch(() => {});
}

export function DlnaPlayerOverlay({
  authToken = null,
  catalog = [],
  activeProfileId = 'default',
  accountId,
  disableHistory = false,
  onProgressUpdated,
  onRefreshProgress,
}: DlnaPlayerOverlayProps) {
  const { session, expanded, notifMode } = useDlnaCastStore();
  const [commandBusy, setCommandBusy] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [forceStopVisible, setForceStopVisible] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    () => {
      const nativeBridge = getNativeDlnaBridge();
      if (nativeBridge && typeof nativeBridge.hasNotificationPermission === 'function') {
        try {
          return nativeBridge.hasNotificationPermission() ? 'granted' : 'default';
        } catch {
          return 'default';
        }
      }
      if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
      return Notification.permission;
    }
  );

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const authTokenRef = useRef(authToken);
  authTokenRef.current = authToken;
  const onProgressUpdatedRef = useRef(onProgressUpdated);
  onProgressUpdatedRef.current = onProgressUpdated;
  const onRefreshProgressRef = useRef(onRefreshProgress);
  onRefreshProgressRef.current = onRefreshProgress;

  const markedWatchedKeyRef = useRef('');
  const lastSavedKeyRef = useRef('');
  const lastSavedAtRef = useRef(0);
  const lastSavedPosRef = useRef(-1);
  const lastObservedStatusRef = useRef<string>('');
  const playbackTrackerRef = useRef<{
    sessionKey: string;
    hasPlayed: boolean;
    maxPosSec: number;
    idleCount: number;
    advancing: boolean;
    startedAt: number;
  }>({
    sessionKey: '',
    hasPlayed: false,
    maxPosSec: 0,
    idleCount: 0,
    advancing: false,
    startedAt: 0,
  });

  const authHeaders = useCallback(
    (json = false): Record<string, string> => ({
      ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }),
    [authToken]
  );

  const currentMedia = useMemo(() => {
    if (!session) return null;
    const found = catalog.find((item) => item.id === session.mediaId);
    if (found) return found;
    return session.media && session.media.id === session.mediaId
      ? (session.media as MediaItem)
      : null;
  }, [catalog, session]);

  const queueItems = useMemo(() => {
    if (!session) return [];
    const byId = new Map(catalog.map((item) => [item.id, item]));
    if (Array.isArray(session.queueMediaIds) && session.queueMediaIds.length > 0) {
      const resolved = session.queueMediaIds
        .map((id) => byId.get(id))
        .filter((item): item is MediaItem => Boolean(item && item.mediaKind === 'video'));
      if (resolved.length > 0) {
        if (currentMedia && !resolved.some((item) => item.id === currentMedia.id)) {
          return [currentMedia, ...resolved];
        }
        return resolved;
      }
    }
    if (currentMedia) {
      return buildContinuousEpisodeQueue(currentMedia, catalog);
    }
    return [];
  }, [catalog, currentMedia, session]);

  const currentQueueIndex = useMemo(() => {
    if (!session) return -1;
    return queueItems.findIndex((item) => item.id === session.mediaId);
  }, [queueItems, session]);

  const previousQueueItem =
    currentQueueIndex > 0 ? queueItems[currentQueueIndex - 1] || null : null;
  const nextQueueItem =
    currentQueueIndex >= 0 && currentQueueIndex + 1 < queueItems.length
      ? queueItems[currentQueueIndex + 1] || null
      : null;

  const autoAdvanceEnabled =
    typeof session?.autoAdvance === 'boolean' ? session.autoAdvance : queueItems.length > 1;

  const nextQueueItemRef = useRef(nextQueueItem);
  nextQueueItemRef.current = nextQueueItem;
  const previousQueueItemRef = useRef(previousQueueItem);
  previousQueueItemRef.current = previousQueueItem;

  // Hydrate active DLNA session from native Android service & server on mount / reconnect
  useEffect(() => {
    const nativeBridge = getNativeDlnaBridge();
    if (nativeBridge && typeof nativeBridge.getActiveDlnaState === 'function') {
      try {
        const rawNative = nativeBridge.getActiveDlnaState();
        if (rawNative) {
          const parsedNative = JSON.parse(rawNative) as ActiveDlnaCastSession;
          if (parsedNative && parsedNative.deviceId && parsedNative.mediaId) {
            hydrateDlnaCastSessionFromServer(
              {
                ...parsedNative,
                protocol: parsedNative.protocol === 'lg-webos' ? 'lg-webos' : 'dlna',
              },
              accountId
            );
          }
        }
      } catch {
        // Ignore malformed persisted native state
      }
    }

    let active = true;
    const syncActiveFromServer = async () => {
      try {
        const res = await fetch('/api/cast/dlna/active', {
          headers: authHeaders(),
          credentials: 'include',
          cache: 'no-store',
        });
        if (!res.ok || !active) return;
        const data = (await res.json()) as { sessions?: ActiveDlnaCastSession[] };
        const serverSession = data.sessions?.[0];
        if (serverSession && serverSession.deviceId && serverSession.mediaId) {
          hydrateDlnaCastSessionFromServer(serverSession, accountId);
        } else if (Array.isArray(data.sessions) && data.sessions.length === 0) {
          // Server confirms no active session belongs to this user — clear stale/other-user state
          const hadProfileId = sessionRef.current?.profileId || activeProfileId;
          const hadSession = Boolean(sessionRef.current);
          clearDlnaCastSession();
          postSwDlnaNotification('DLNA_NOTIFICATION_CLEAR');
          getNativeDlnaBridge()?.clearDlnaNotification?.();
          if (hadSession && !disableHistory) {
            onRefreshProgressRef.current?.(hadProfileId);
          }
        }
      } catch {
        // Ignore transient errors; localStorage / native service copy remains active
      }
    };
    void syncActiveFromServer();
    const onVisibilitySync = () => {
      if (document.visibilityState === 'visible') {
        void syncActiveFromServer();
      }
    };
    const onFocusSync = () => {
      void syncActiveFromServer();
    };
    document.addEventListener('visibilitychange', onVisibilitySync);
    window.addEventListener('focus', onFocusSync);

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('dlna') === '1' && sessionRef.current) {
        setDlnaNotifMode('card');
      }
    }
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilitySync);
      window.removeEventListener('focus', onFocusSync);
    };
  }, [accountId, activeProfileId, authHeaders, disableHistory]);

  // Warn user if they try to close the app/tab accidentally while connected to the TV
  // and flush the latest DLNA playback position (local + server live TV query) on hide/switch/close.
  useEffect(() => {
    if (!session) return;
    let lastServerSyncTriggerAt = 0;
    const flushOnHide = () => {
      const current = sessionRef.current;
      if (!current || current.protocol === 'lg-webos' || disableHistory) return;
      const mediaItem =
        catalogRef.current.find((m) => m.id === current.mediaId) || current.media;
      const safeDur = Math.max(
        0,
        Math.floor(current.durationSec || mediaItem?.durationSec || 0)
      );
      const trackerMax =
        playbackTrackerRef.current.sessionKey === `${current.deviceId}:${current.mediaId}`
          ? playbackTrackerRef.current.maxPosSec
          : 0;
      const rawPos =
        current.positionSec >= 2
          ? current.positionSec
          : current.status === 'idle'
            ? trackerMax
            : current.positionSec;
      const safePos = Math.max(0, Math.floor(rawPos || 0));
      const resolvedProfileId = current.profileId || activeProfileId || 'default';
      const tabId = getClientTabSyncId();
      const now = Date.now();

      // Ask the server to read the live TV RelTime right now and save authoritative progress.
      if (now - lastServerSyncTriggerAt >= 2000) {
        lastServerSyncTriggerAt = now;
        fetch('/api/cast/dlna/sync-progress', {
          method: 'POST',
          headers: {
            ...authHeaders(true),
            'x-playon-tab-id': tabId,
          },
          credentials: 'include',
          keepalive: true,
          body: JSON.stringify({
            deviceId: current.deviceId,
            profileId: resolvedProfileId,
            tabId,
            ...(safePos >= 2 ? { positionSec: safePos } : {}),
          }),
        })
          .then((res) => (res.ok ? res.json() : null))
          .then((payload: { progressEntry?: WatchProgressEntry } | null) => {
            if (!payload?.progressEntry) return;
            const srv = payload.progressEntry;
            const updatedLocal = saveWatchProgress(
              srv.mediaId,
              srv.positionSec,
              false,
              srv.durationSec || safeDur,
              resolvedProfileId,
              mediaItem,
              accountId,
              srv.watched,
              srv.updatedAt
            );
            if (updatedLocal) {
              onProgressUpdatedRef.current?.(
                {
                  ...updatedLocal,
                  ...(srv.clientUpdatedAt ? { clientUpdatedAt: srv.clientUpdatedAt } : {}),
                },
                true,
                true
              );
            }
          })
          .catch(() => {});
      }

      if (safeDur <= 0 || safePos < 2) return;
      const sessionKey = `${current.deviceId}:${current.mediaId}`;
      if (
        lastSavedKeyRef.current === sessionKey &&
        Math.abs(safePos - lastSavedPosRef.current) < 2
      ) {
        return;
      }
      const entry = saveWatchProgress(
        current.mediaId,
        safePos,
        false,
        safeDur,
        resolvedProfileId,
        mediaItem,
        accountId
      );
      if (!entry) return;
      lastSavedKeyRef.current = sessionKey;
      lastSavedAtRef.current = now;
      lastSavedPosRef.current = safePos;
      onProgressUpdatedRef.current?.(entry, true);
      const deviceId = getClientDeviceMeta().deviceId;
      fetch('/api/progress', {
        method: 'POST',
        headers: {
          ...authHeaders(true),
          'x-playon-tab-id': tabId,
        },
        credentials: 'include',
        keepalive: true,
        body: JSON.stringify({
          profileId: resolvedProfileId,
          mediaId: current.mediaId,
          positionSec: safePos,
          durationSec: safeDur,
          clientUpdatedAt: entry.clientUpdatedAt || entry.updatedAt || now,
          deviceId,
          tabId,
          force: true,
          ...(typeof entry.watched === 'boolean' ? { watched: entry.watched } : {}),
        }),
      }).catch(() => {});
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushOnHide();
      }
    };
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      flushOnHide();
      event.preventDefault();
      event.returnValue =
        'Une lecture DLNA est active sur votre téléviseur. Appuyez sur Arrêter pour fermer complètement.';
      return event.returnValue;
    };
    const handlePageHide = () => {
      flushOnHide();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [accountId, activeProfileId, authHeaders, disableHistory, session?.deviceId]);

  const syncDlnaProgress = useCallback(
    (
      posSec: number,
      durSec: number,
      forceSync: boolean,
      watchedOverride?: boolean
    ) => {
      if (disableHistory) return;
      const current = sessionRef.current;
      if (!current || !current.mediaId) return;
      const safePos = Math.max(0, Math.floor(posSec));
      const mediaItem =
        catalogRef.current.find((m) => m.id === current.mediaId) || current.media;
      const safeDur = Math.max(
        0,
        Math.floor(durSec > 0 ? durSec : current.durationSec || mediaItem?.durationSec || 0)
      );
      if (safeDur <= 0) return;
      if (safePos < 2 && watchedOverride !== true) return;

      const sessionKey = `${current.deviceId}:${current.mediaId}`;
      if (lastSavedKeyRef.current !== sessionKey) {
        lastSavedKeyRef.current = sessionKey;
        lastSavedAtRef.current = 0;
        lastSavedPosRef.current = -1;
      }

      const now = Date.now();
      if (
        !forceSync &&
        (now - lastSavedAtRef.current < 15000 ||
          Math.abs(safePos - lastSavedPosRef.current) < 5)
      ) {
        return;
      }
      lastSavedAtRef.current = now;
      lastSavedPosRef.current = safePos;

      const entry = saveWatchProgress(
        current.mediaId,
        safePos,
        false,
        safeDur,
        current.profileId || activeProfileId || 'default',
        mediaItem,
        accountId,
        watchedOverride
      );
      if (!entry) return;
      onProgressUpdatedRef.current?.(entry, true);

      const tabId = getClientTabSyncId();
      const deviceId = getClientDeviceMeta().deviceId;
      fetch('/api/progress', {
        method: 'POST',
        headers: {
          ...authHeaders(true),
          'x-playon-tab-id': tabId,
        },
        credentials: 'include',
        keepalive: true,
        body: JSON.stringify({
          profileId: current.profileId || activeProfileId || 'default',
          mediaId: current.mediaId,
          positionSec: safePos,
          durationSec: safeDur,
          clientUpdatedAt: entry.clientUpdatedAt || entry.updatedAt || now,
          deviceId,
          tabId,
          ...(typeof entry.watched === 'boolean' ? { watched: entry.watched } : {}),
          ...(forceSync || watchedOverride === true ? { force: true } : {}),
        }),
      }).catch(() => {});
    },
    [accountId, activeProfileId, authHeaders, disableHistory]
  );

  const playTargetMedia = useCallback(
    async (targetMedia: MediaItem, options?: { autoTriggered?: boolean }) => {
      const current = sessionRef.current;
      if (!current) return;
      const tracker = playbackTrackerRef.current;
      if (tracker.advancing) return;
      tracker.advancing = true;
      setCommandBusy(true);
      setForceStopVisible(false);
      updateDlnaCastSession((prev) => ({
        ...prev,
        error: undefined,
        notice: options?.autoTriggered
          ? `Lancement automatique : ${targetMedia.title}…`
          : `Lancement de ${targetMedia.title}…`,
      }));

      try {
        const resolvedProfileId = current.profileId || activeProfileId || 'default';
        const tabId = getClientTabSyncId();
        const prevSessionKey = `${current.deviceId}:${current.mediaId}`;
        const prevTrackerMax =
          tracker.sessionKey === prevSessionKey ? tracker.maxPosSec : 0;
        const previousPositionSec = Math.max(current.positionSec || 0, prevTrackerMax);
        const nextQueueIds =
          queueItems.length > 0 && queueItems.some((item) => item.id === targetMedia.id)
            ? queueItems.map((item) => item.id)
            : buildContinuousEpisodeQueue(targetMedia, catalogRef.current).map((item) => item.id);

        const response = await fetch('/api/cast/dlna/advance', {
          method: 'POST',
          headers: {
            ...authHeaders(true),
            'x-playon-tab-id': tabId,
          },
          credentials: 'include',
          body: JSON.stringify({
            deviceId: current.deviceId,
            ...(options?.autoTriggered ? { expectedMediaId: current.mediaId } : {}),
            targetMediaId: targetMedia.id,
            positionSec: 0,
            profileId: resolvedProfileId,
            tabId,
            previousPositionSec,
            ...(options?.autoTriggered ? { markPreviousWatched: true } : {}),
            autoAdvance: Boolean(current.autoAdvance),
            queueMediaIds: nextQueueIds,
          }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          alreadyAdvanced?: boolean;
          session?: ActiveDlnaCastSession;
          positionSec?: number;
          previousProgressEntry?: WatchProgressEntry;
        };
        if (!response.ok) {
          throw new Error(data.error || 'Impossible de lancer l’épisode sur le téléviseur.');
        }

        if (data.previousProgressEntry && !disableHistory) {
          const srv = data.previousProgressEntry;
          const prevMediaItem =
            catalogRef.current.find((m) => m.id === srv.mediaId) || current.media;
          const savedPrev = saveWatchProgress(
            srv.mediaId,
            srv.positionSec,
            false,
            srv.durationSec || prevMediaItem?.durationSec || 0,
            resolvedProfileId,
            prevMediaItem,
            accountId,
            srv.watched,
            srv.updatedAt
          );
          if (savedPrev) {
            onProgressUpdatedRef.current?.(
              {
                ...savedPrev,
                ...(srv.clientUpdatedAt ? { clientUpdatedAt: srv.clientUpdatedAt } : {}),
              },
              true,
              true
            );
          }
        }

        const resolvedMedia =
          catalogRef.current.find((m) => m.id === (data.session?.mediaId || targetMedia.id)) ||
          targetMedia;
        const nextCover = buildItemCover(resolvedMedia, data.session?.coverUrl);
        const nextSubtitle = buildEpisodeSubtitle(resolvedMedia) || data.session?.subtitle;
        const nextTitle = resolvedMedia.seriesName ? resolvedMedia.seriesName : resolvedMedia.title;
        const nextKey = `${current.deviceId}:${resolvedMedia.id}`;
        playbackTrackerRef.current = {
          sessionKey: nextKey,
          hasPlayed: true,
          maxPosSec: 0,
          idleCount: 0,
          advancing: false,
          startedAt: Date.now(),
        };
        markedWatchedKeyRef.current = '';
        lastSavedKeyRef.current = '';
        lastSavedAtRef.current = 0;
        lastSavedPosRef.current = -1;
        lastObservedStatusRef.current = 'playing';

        updateDlnaCastSession((prev) => ({
          ...prev,
          mediaId: resolvedMedia.id,
          title: nextTitle,
          subtitle: nextSubtitle,
          coverUrl: nextCover,
          status: 'playing',
          positionSec: typeof data.positionSec === 'number' ? data.positionSec : 0,
          durationSec: resolvedMedia.durationSec || data.session?.durationSec || 0,
          queueMediaIds: nextQueueIds,
          media: resolvedMedia,
          error: undefined,
          notice: options?.autoTriggered
            ? `Épisode suivant lancé : ${resolvedMedia.title}`
            : undefined,
          updatedAt: Date.now(),
        }));
        if (!disableHistory) {
          onRefreshProgressRef.current?.(resolvedProfileId);
        }
      } catch (err) {
        updateDlnaCastSession((prev) => ({
          ...prev,
          error:
            err instanceof Error && err.message
              ? err.message
              : 'Impossible de lancer l’épisode suivant.',
          notice: undefined,
        }));
      } finally {
        playbackTrackerRef.current.advancing = false;
        setCommandBusy(false);
      }
    },
    [accountId, activeProfileId, authHeaders, disableHistory, queueItems]
  );

  const removeQueueItem = useCallback(
    (mediaIdToRemove: string) => {
      const current = sessionRef.current;
      if (!current || mediaIdToRemove === current.mediaId) return;
      const nextQueueIds = queueItems
        .map((item) => item.id)
        .filter((id) => id !== mediaIdToRemove);
      updateDlnaCastSession((prev) => ({
        ...prev,
        queueMediaIds: nextQueueIds,
      }));
      void fetch(`/api/cast/dlna/active/${encodeURIComponent(current.deviceId)}`, {
        method: 'PATCH',
        headers: authHeaders(true),
        credentials: 'include',
        body: JSON.stringify({ queueMediaIds: nextQueueIds }),
      }).catch(() => {});
    },
    [authHeaders, queueItems]
  );

  const resetSeriesQueue = useCallback(() => {
    const current = sessionRef.current;
    if (!current || !currentMedia) return;
    const rebuilt = buildContinuousEpisodeQueue(currentMedia, catalogRef.current).map(
      (item) => item.id
    );
    updateDlnaCastSession((prev) => ({
      ...prev,
      queueMediaIds: rebuilt,
      notice: 'File d’attente réinitialisée avec tous les épisodes.',
    }));
    void fetch(`/api/cast/dlna/active/${encodeURIComponent(current.deviceId)}`, {
      method: 'PATCH',
      headers: authHeaders(true),
      credentials: 'include',
      body: JSON.stringify({ queueMediaIds: rebuilt }),
    }).catch(() => {});
  }, [authHeaders, currentMedia]);

  const sendCommand = useCallback(
    async (
      action: 'play' | 'pause' | 'stop' | 'seek',
      positionSec?: number,
      forceDisconnect = false
    ) => {
      const current = sessionRef.current;
      if (!current) return;
      const resolvedProfileId = current.profileId || activeProfileId || 'default';
      const tabId = getClientTabSyncId();
      const requestedPos =
        typeof positionSec === 'number'
          ? Math.max(0, positionSec)
          : action === 'pause' || action === 'stop'
            ? Math.max(0, current.positionSec || 0)
            : undefined;
      setCommandBusy(true);
      updateDlnaCastSession((prev) => ({ ...prev, error: undefined }));
      try {
        const response = await fetch('/api/cast/dlna/command', {
          method: 'POST',
          headers: {
            ...authHeaders(true),
            'x-playon-tab-id': tabId,
          },
          credentials: 'include',
          keepalive: action === 'pause' || action === 'stop',
          body: JSON.stringify({
            deviceId: current.deviceId,
            action,
            profileId: resolvedProfileId,
            tabId,
            ...(forceDisconnect ? { forceDisconnect: true } : {}),
            ...(typeof requestedPos === 'number' ? { positionSec: requestedPos } : {}),
          }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          positionSec?: number;
          durationSec?: number;
          progressEntry?: WatchProgressEntry;
        };
        if (!response.ok) {
          throw new Error(data.error || 'La commande envoyée au téléviseur a échoué.');
        }

        const effectivePos =
          typeof data.positionSec === 'number' && Number.isFinite(data.positionSec) && data.positionSec >= 0
            ? data.positionSec
            : typeof positionSec === 'number'
              ? Math.max(0, positionSec)
              : current.positionSec;
        const mediaItem =
          catalogRef.current.find((m) => m.id === current.mediaId) || current.media;
        const effectiveDur =
          typeof data.durationSec === 'number' && data.durationSec > 0
            ? data.durationSec
            : current.durationSec || mediaItem?.durationSec || 0;
        const sessionKey = `${current.deviceId}:${current.mediaId}`;
        const reachedDlnaCredits = isDlnaPlaybackAtCredits(
          effectivePos,
          effectiveDur,
          mediaItem
        );

        const applyServerProgressLocally = () => {
          if (disableHistory) return;
          if (data.progressEntry) {
            const localEntry = saveWatchProgress(
              data.progressEntry.mediaId,
              data.progressEntry.positionSec,
              false,
              data.progressEntry.durationSec || effectiveDur,
              resolvedProfileId,
              mediaItem,
              accountId,
              data.progressEntry.watched,
              data.progressEntry.updatedAt
            );
            lastSavedKeyRef.current = sessionKey;
            lastSavedAtRef.current = Date.now();
            lastSavedPosRef.current = Math.floor(data.progressEntry.positionSec);
            if (data.progressEntry.watched) {
              markedWatchedKeyRef.current = sessionKey;
            }
            if (localEntry) {
              onProgressUpdatedRef.current?.(
                {
                  ...localEntry,
                  ...(data.progressEntry.clientUpdatedAt
                    ? { clientUpdatedAt: data.progressEntry.clientUpdatedAt }
                    : {}),
                },
                true,
                true
              );
            }
            return;
          }
          if (current.protocol !== 'lg-webos' && effectivePos >= 2 && effectiveDur > 0) {
            const markWatched =
              reachedDlnaCredits && markedWatchedKeyRef.current !== sessionKey;
            if (markWatched) markedWatchedKeyRef.current = sessionKey;
            syncDlnaProgress(
              effectivePos,
              effectiveDur,
              true,
              markWatched ? true : undefined
            );
          }
        };

        if (action === 'stop') {
          applyServerProgressLocally();
          lastObservedStatusRef.current = '';
          setForceStopVisible(false);
          setQueueOpen(false);
          postSwDlnaNotification('DLNA_NOTIFICATION_CLEAR');
          getNativeDlnaBridge()?.clearDlnaNotification?.();
          clearDlnaCastSession();
          if (!disableHistory) {
            onRefreshProgressRef.current?.(resolvedProfileId);
          }
          return;
        }
        setForceStopVisible(false);
        if (action === 'pause' || action === 'seek') {
          applyServerProgressLocally();
        }
        if (action === 'pause' || action === 'play') {
          lastObservedStatusRef.current = action === 'pause' ? 'paused' : 'playing';
          playbackTrackerRef.current.idleCount = 0;
          if (action === 'play') playbackTrackerRef.current.hasPlayed = true;
        }
        updateDlnaCastSession((prev) => ({
          ...prev,
          status:
            action === 'pause'
              ? 'paused'
              : action === 'play'
                ? 'playing'
                : prev.status,
          positionSec: effectivePos,
          durationSec: effectiveDur,
          profileId: resolvedProfileId,
          notice:
            reachedDlnaCredits && current.protocol !== 'lg-webos'
              ? 'Marqué comme vu'
              : undefined,
        }));
      } catch (err) {
        if (action === 'stop') {
          setForceStopVisible(true);
        }
        updateDlnaCastSession((prev) => ({
          ...prev,
          error:
            err instanceof Error && err.message
              ? err.message
              : 'La commande envoyée au téléviseur a échoué.',
        }));
      } finally {
        setCommandBusy(false);
      }
    },
    [accountId, activeProfileId, authHeaders, disableHistory, syncDlnaProgress]
  );

  // Single global polling loop for the active DLNA session + continuous auto-advance
  useEffect(() => {
    if (!session || session.protocol === 'lg-webos') return;
    let active = true;
    const deviceId = session.deviceId;
    const mediaId = session.mediaId;
    const sessionKey = `${deviceId}:${mediaId}`;

    if (playbackTrackerRef.current.sessionKey !== sessionKey) {
      playbackTrackerRef.current = {
        sessionKey,
        hasPlayed: session.status === 'playing',
        maxPosSec: session.positionSec || 0,
        idleCount: 0,
        advancing: false,
        startedAt: Date.now(),
      };
    }

    const poll = async () => {
      try {
        const res = await fetch(
          `/api/cast/dlna/status/${encodeURIComponent(deviceId)}`,
          {
            headers: authHeaders(),
            credentials: 'include',
            cache: 'no-store',
          }
        );
        if (res.status === 404 && active) {
          const endedProfileId = sessionRef.current?.profileId || activeProfileId;
          lastObservedStatusRef.current = '';
          postSwDlnaNotification('DLNA_NOTIFICATION_CLEAR');
          getNativeDlnaBridge()?.clearDlnaNotification?.();
          clearDlnaCastSession();
          if (!disableHistory) {
            onRefreshProgressRef.current?.(endedProfileId);
          }
          return;
        }
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          status?: 'playing' | 'paused' | 'idle' | 'transitioning';
          positionSec?: number;
          durationSec?: number;
          mediaId?: string;
          autoAdvance?: boolean;
          queueMediaIds?: string[];
        };
        if (!active) return;

        // Server background watcher advanced to a new episode while client was suspended
        if (data.mediaId && data.mediaId !== mediaId) {
          const resolvedProfileId = sessionRef.current?.profileId || activeProfileId;
          const nextMedia = catalogRef.current.find((item) => item.id === data.mediaId);
          markedWatchedKeyRef.current = '';
          lastSavedKeyRef.current = '';
          lastSavedAtRef.current = 0;
          lastSavedPosRef.current = -1;
          lastObservedStatusRef.current =
            data.status && data.status !== 'transitioning' ? data.status : 'playing';
          if (nextMedia) {
            updateDlnaCastSession((prev) => ({
              ...prev,
              mediaId: nextMedia.id,
              title: nextMedia.seriesName ? nextMedia.seriesName : nextMedia.title,
              subtitle: buildEpisodeSubtitle(nextMedia),
              coverUrl: buildItemCover(nextMedia, prev.coverUrl),
              status: data.status && data.status !== 'transitioning' ? data.status : 'playing',
              positionSec:
                typeof data.positionSec === 'number' && data.positionSec >= 0
                  ? data.positionSec
                  : 0,
              durationSec:
                typeof data.durationSec === 'number' && data.durationSec > 0
                  ? data.durationSec
                  : nextMedia.durationSec || 0,
              autoAdvance:
                typeof data.autoAdvance === 'boolean' ? data.autoAdvance : prev.autoAdvance,
              queueMediaIds: Array.isArray(data.queueMediaIds)
                ? data.queueMediaIds
                : prev.queueMediaIds,
              media: nextMedia,
              notice: `Épisode suivant en cours : ${nextMedia.title}`,
            }));
          }
          if (!disableHistory) {
            onRefreshProgressRef.current?.(resolvedProfileId);
          }
          return;
        }

        const latest = sessionRef.current;
        if (!latest || latest.deviceId !== deviceId || latest.mediaId !== mediaId) return;

        const nextStatus =
          data.status && data.status !== 'transitioning' ? data.status : latest.status;
        const rawNextPos =
          typeof data.positionSec === 'number' && data.positionSec >= 0
            ? data.positionSec
            : latest.positionSec;
        const nextPos =
          nextStatus === 'idle' && rawNextPos < 2 && latest.positionSec >= 2
            ? latest.positionSec
            : rawNextPos;
        const mediaItem =
          catalogRef.current.find((m) => m.id === mediaId) || latest.media;
        const nextDur =
          typeof data.durationSec === 'number' && data.durationSec > 0
            ? data.durationSec
            : latest.durationSec > 0
              ? latest.durationSec
              : mediaItem?.durationSec || 0;

        const tracker = playbackTrackerRef.current;
        if (nextStatus === 'playing') {
          tracker.hasPlayed = true;
          tracker.idleCount = 0;
        } else if (nextStatus === 'paused') {
          tracker.idleCount = 0;
        }
        if (nextPos > tracker.maxPosSec) {
          tracker.maxPosSec = nextPos;
        }

        const reachedDlnaCredits = isDlnaPlaybackAtCredits(nextPos, nextDur, mediaItem);
        const shouldMarkWatched =
          reachedDlnaCredits && markedWatchedKeyRef.current !== sessionKey;

        updateDlnaCastSession((prev) => {
          if (prev.deviceId !== deviceId || prev.mediaId !== mediaId) return prev;
          return {
            ...prev,
            status: nextStatus,
            positionSec: nextPos,
            durationSec: nextDur,
            ...(shouldMarkWatched ? { notice: 'Marqué comme vu' } : {}),
          };
        });

        const prevObservedStatus = lastObservedStatusRef.current;
        lastObservedStatusRef.current = nextStatus;

        if (shouldMarkWatched) {
          markedWatchedKeyRef.current = sessionKey;
          syncDlnaProgress(nextPos, nextDur, true, true);
        } else if (nextStatus === 'playing') {
          syncDlnaProgress(nextPos, nextDur, false);
        } else if (nextStatus === 'paused') {
          const pausedPosChanged =
            lastSavedKeyRef.current !== sessionKey ||
            Math.abs(Math.floor(nextPos) - lastSavedPosRef.current) >= 2;
          if (prevObservedStatus !== 'paused' || pausedPosChanged) {
            syncDlnaProgress(nextPos, nextDur, true);
          }
        } else if (
          nextStatus === 'idle' &&
          (prevObservedStatus === 'playing' || prevObservedStatus === 'paused')
        ) {
          const bestPos = Math.max(nextPos, tracker.maxPosSec);
          if (bestPos >= 2) {
            syncDlnaProgress(bestPos, nextDur, true);
          }
        }

        // Continuous auto-advance to the next queued episode when TV finishes playback
        if (
          latest.autoAdvance &&
          nextStatus === 'idle' &&
          tracker.hasPlayed &&
          !tracker.advancing &&
          Date.now() - tracker.startedAt > 10_000 &&
          nextQueueItemRef.current
        ) {
          const minPlayedThreshold = Math.min(20, Math.max(5, (nextDur || 60) * 0.15));
          if (tracker.maxPosSec >= minPlayedThreshold) {
            tracker.idleCount += 1;
            if (tracker.idleCount >= 2) {
              tracker.idleCount = 0;
              if (markedWatchedKeyRef.current !== sessionKey && nextDur > 0) {
                markedWatchedKeyRef.current = sessionKey;
                syncDlnaProgress(nextDur, nextDur, true, true);
              }
              void playTargetMedia(nextQueueItemRef.current, { autoTriggered: true });
            }
          }
        }
      } catch {
        // Never disconnect the TV on a transient polling glitch
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    const onVisiblePoll = () => {
      if (document.visibilityState === 'visible') {
        void poll();
      }
    };
    document.addEventListener('visibilitychange', onVisiblePoll);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisiblePoll);
    };
  }, [
    activeProfileId,
    authHeaders,
    disableHistory,
    playTargetMedia,
    session?.deviceId,
    session?.mediaId,
    session?.protocol,
    syncDlnaProgress,
  ]);

  // Listen for Service Worker & Android native notification action buttons
  useEffect(() => {
    const handleIncomingAction = (payload: {
      action?: string;
      deviceId?: string;
      autoAdvance?: boolean;
    }) => {
      const current = sessionRef.current;
      if (!current || (payload.deviceId && payload.deviceId !== current.deviceId)) return;
      if (payload.action === 'stop') {
        void sendCommand('stop', undefined, true);
      } else if (payload.action === 'play' || payload.action === 'pause') {
        void sendCommand(payload.action);
      } else if (payload.action === 'next' && nextQueueItemRef.current) {
        void playTargetMedia(nextQueueItemRef.current);
      } else if (payload.action === 'open') {
        setDlnaNotifMode('card');
      }
    };

    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; action?: string; deviceId?: string; autoAdvance?: boolean }
        | undefined;
      if (!data || data.type !== 'DLNA_NOTIFICATION_ACTION') return;
      handleIncomingAction(data);
    };

    const onNativeEvent = (event: Event) => {
      const detail = (
        event as CustomEvent<{ action?: string; deviceId?: string; autoAdvance?: boolean }>
      ).detail;
      if (!detail) return;
      handleIncomingAction(detail);
    };

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    window.addEventListener('playon-native-dlna-action', onNativeEvent);
    return () => {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
      window.removeEventListener('playon-native-dlna-action', onNativeEvent);
    };
  }, [playTargetMedia, sendCommand]);

  // Sync Media Session API (OS notification shade / lock screen / media keys)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!session) {
      try {
        ms.playbackState = 'none';
        ms.setActionHandler('play', null);
        ms.setActionHandler('pause', null);
        ms.setActionHandler('stop', null);
        ms.setActionHandler('seekto', null);
        ms.setActionHandler('seekbackward', null);
        ms.setActionHandler('seekforward', null);
        ms.setActionHandler('previoustrack', null);
        ms.setActionHandler('nexttrack', null);
      } catch {
        // Ignore unsupported actions
      }
      return;
    }

    try {
      if (typeof MediaMetadata !== 'undefined') {
        const cover = session.coverUrl || buildItemCover(currentMedia);
        ms.metadata = new MediaMetadata({
          title: session.title,
          artist: session.subtitle || session.deviceName,
          album: `PlayOn · ${session.deviceName}`,
          artwork: cover
            ? [{ src: cover, sizes: '360x540', type: 'image/jpeg' }]
            : undefined,
        });
      }
      ms.playbackState =
        session.status === 'playing'
          ? 'playing'
          : session.status === 'paused'
            ? 'paused'
            : 'none';
      if (
        typeof ms.setPositionState === 'function' &&
        session.durationSec > 0 &&
        session.positionSec >= 0
      ) {
        ms.setPositionState({
          duration: Math.max(session.durationSec, session.positionSec),
          position: Math.min(session.positionSec, session.durationSec),
          playbackRate: session.status === 'playing' ? 1 : 0,
        });
      }
      ms.setActionHandler('play', () => void sendCommand('play'));
      ms.setActionHandler('pause', () => void sendCommand('pause'));
      ms.setActionHandler('stop', () => void sendCommand('stop'));
      ms.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          void sendCommand('seek', details.seekTime);
        }
      });
      ms.setActionHandler('seekbackward', (details) => {
        const current = sessionRef.current;
        if (!current) return;
        void sendCommand('seek', Math.max(0, current.positionSec - (details.seekOffset ?? 10)));
      });
      ms.setActionHandler('seekforward', (details) => {
        const current = sessionRef.current;
        if (!current) return;
        const maxDur = current.durationSec || current.positionSec + 30;
        void sendCommand('seek', Math.min(maxDur, current.positionSec + (details.seekOffset ?? 10)));
      });
      ms.setActionHandler(
        'previoustrack',
        previousQueueItem ? () => void playTargetMedia(previousQueueItem) : null
      );
      ms.setActionHandler(
        'nexttrack',
        nextQueueItem ? () => void playTargetMedia(nextQueueItem) : null
      );
    } catch {
      // Ignore unsupported mediaSession APIs
    }
  }, [
    currentMedia,
    nextQueueItem,
    playTargetMedia,
    previousQueueItem,
    sendCommand,
    session?.coverUrl,
    session?.deviceId,
    session?.deviceName,
    session?.durationSec,
    session?.mediaId,
    session?.positionSec,
    session?.status,
    session?.subtitle,
    session?.title,
  ]);

  // Keep persistent Android foreground notification & OS/Service Worker notification synchronized
  useEffect(() => {
    const nativeBridge = getNativeDlnaBridge();
    if (!session) {
      postSwDlnaNotification('DLNA_NOTIFICATION_CLEAR');
      nativeBridge?.clearDlnaNotification?.();
      return;
    }

    const coverUrl = session.coverUrl || buildItemCover(currentMedia);
    const hasNext = Boolean(nextQueueItem);

    // Sync directly to Android native Foreground Service (survives swiping/closing the app!)
    if (nativeBridge?.updateDlnaNotification) {
      const payload = {
        deviceId: session.deviceId,
        deviceName: session.deviceName,
        protocol: session.protocol,
        mediaId: session.mediaId,
        title: session.title,
        subtitle: session.subtitle || '',
        coverUrl: coverUrl || '',
        status: session.status,
        positionSec: Math.max(0, Math.floor(session.positionSec || 0)),
        durationSec: Math.max(0, Math.floor(session.durationSec || 0)),
        autoAdvance: Boolean(session.autoAdvance),
        queueMediaIds: queueItems.map((item) => item.id),
        hasNext,
        serverUrl: getPlayOnServerOrigin(),
        authToken: authTokenRef.current || '',
      };
      try {
        nativeBridge.updateDlnaNotification(JSON.stringify(payload));
      } catch {
        // Ignore bridge serialization errors
      }
    }

    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const timeText =
      session.durationSec > 0
        ? `${formatPlayerTime(session.positionSec)} / ${formatPlayerTime(session.durationSec)}`
        : '';
    const bodyParts = [
      session.subtitle || '',
      timeText,
      session.deviceName ? `TV : ${session.deviceName}` : '',
    ].filter(Boolean);

    postSwDlnaNotification('DLNA_NOTIFICATION_UPDATE', {
      deviceId: session.deviceId,
      mediaId: session.mediaId,
      title: session.title,
      body: bodyParts.join(' · '),
      coverUrl,
      status: session.status,
      hasNext,
      authToken: authTokenRef.current || '',
    });
  }, [
    currentMedia,
    nextQueueItem,
    notifPermission,
    queueItems,
    session?.autoAdvance,
    session?.coverUrl,
    session?.deviceId,
    session?.deviceName,
    session?.durationSec,
    session?.mediaId,
    session?.protocol,
    session?.status,
    session?.subtitle,
    session?.title,
    // Refresh timestamp every ~6s in native Android / Service Worker notification
    session ? Math.floor(session.positionSec / 6) : -1,
  ]);

  // Escape minimizes to the persistent notification card — NEVER stops playback or disconnects the TV
  useEffect(() => {
    if (!session || !expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setDlnaPlayerExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [expanded, session]);

  // Measure the mobile bottom nav bar so the DLNA player docks flush with zero gap
  useEffect(() => {
    if (!session || typeof window === 'undefined') return;
    const root = document.documentElement;
    const updateBottomNavHeight = () => {
      const nav = document.querySelector<HTMLElement>(
        'nav[aria-label="Navigation mobile inférieure"]'
      );
      if (!nav) {
        root.style.setProperty('--playon-bottom-nav-h', '0px');
        return;
      }
      const height = Math.floor(nav.getBoundingClientRect().height);
      root.style.setProperty('--playon-bottom-nav-h', `${Math.max(0, height)}px`);
    };

    updateBottomNavHeight();
    const nav = document.querySelector<HTMLElement>(
      'nav[aria-label="Navigation mobile inférieure"]'
    );
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && nav
        ? new ResizeObserver(updateBottomNavHeight)
        : null;
    if (resizeObserver && nav) {
      resizeObserver.observe(nav);
    }
    window.addEventListener('resize', updateBottomNavHeight);
    window.addEventListener('orientationchange', updateBottomNavHeight);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updateBottomNavHeight);
      window.removeEventListener('orientationchange', updateBottomNavHeight);
      root.style.removeProperty('--playon-bottom-nav-h');
    };
  }, [Boolean(session)]);

  const handleRequestNotificationPermission = useCallback(async () => {
    const nativeBridge = getNativeDlnaBridge();
    if (nativeBridge && typeof nativeBridge.requestNotificationPermission === 'function') {
      try {
        const granted = nativeBridge.requestNotificationPermission();
        setNotifPermission(granted ? 'granted' : 'default');
        window.setTimeout(() => {
          if (nativeBridge.hasNotificationPermission?.()) {
            setNotifPermission('granted');
          }
        }, 1500);
        return;
      } catch {
        // Fallback to browser Notification API
      }
    }
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
    } catch {
      // Ignore denied/blocked permission requests
    }
  }, []);

  if (!session) return null;

  const isPlaying = session.status === 'playing';
  const statusLabel = isPlaying
    ? 'Lecture'
    : session.status === 'paused'
      ? 'En pause'
      : 'Connecté';
  const progressPct =
    session.durationSec > 0
      ? Math.max(0, Math.min(100, (session.positionSec / session.durationSec) * 100))
      : 0;
  const coverUrl = session.coverUrl || buildItemCover(currentMedia);
  const upcomingCount =
    currentQueueIndex >= 0 ? Math.max(0, queueItems.length - currentQueueIndex - 1) : 0;
  const canQueueSeries = queueItems.length > 1;

  const renderQueueDrawer = () => {
    if (!queueOpen || !canQueueSeries) return null;
    return (
      <div className="rounded-2xl bg-[#0B0F17] border border-white/[0.08] overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#F4F5F7] truncate">
              File d’attente ({queueItems.length})
            </p>
            <p className="text-[11px] text-[#9AA3B2] truncate">
              {autoAdvanceEnabled
                ? 'Lecture continue activée'
                : 'Enchaînement désactivé pour cette session'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={resetSeriesQueue}
              className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/10 text-[10px] font-medium text-[#CBD5E1] cursor-pointer"
            >
              Tout remettre
            </button>
            <button
              type="button"
              onClick={() => setQueueOpen(false)}
              aria-label="Fermer la file d’attente"
              className="w-7 h-7 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="max-h-52 overflow-y-auto divide-y divide-white/[0.05] playon-scroll">
          {queueItems.map((item, idx) => {
            const isCurrent = item.id === session.mediaId;
            const epLabel = formatSeriesEpisodeLabel(item);
            return (
              <div
                key={item.id}
                className={`flex items-center gap-2.5 px-3 py-2 transition-colors ${
                  isCurrent ? 'bg-[#FB923C]/12' : 'hover:bg-white/[0.04]'
                }`}
              >
                <button
                  type="button"
                  disabled={commandBusy || isCurrent}
                  onClick={() => void playTargetMedia(item)}
                  className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer disabled:cursor-default"
                >
                  <span
                    className={`w-5 text-[11px] font-mono tabular-nums text-center shrink-0 ${
                      isCurrent ? 'text-[#FB923C] font-semibold' : 'text-[#6B7280]'
                    }`}
                  >
                    {isCurrent ? '▶' : idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-xs truncate ${
                        isCurrent ? 'font-semibold text-[#FDBA74]' : 'font-medium text-[#E5E7EB]'
                      }`}
                    >
                      {epLabel ? `${epLabel} · ${item.title}` : item.title}
                    </p>
                    <p className="text-[10px] font-mono tabular-nums text-[#9AA3B2]">
                      {isCurrent
                        ? 'En lecture sur le téléviseur'
                        : item.durationSec > 0
                          ? formatPlayerTime(item.durationSec)
                          : 'Vidéo'}
                    </p>
                  </div>
                </button>
                {!isCurrent && (
                  <button
                    type="button"
                    onClick={() => removeQueueItem(item.id)}
                    title="Retirer de la file"
                    aria-label={`Retirer ${item.title} de la file`}
                    className="w-7 h-7 rounded-lg text-[#6B7280] hover:text-[#EF4444] hover:bg-white/[0.06] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderPlayerContent = (isFloatingCard: boolean) => (
    <div className={isFloatingCard ? 'p-4 space-y-3.5' : 'p-5 space-y-5 overflow-y-auto playon-scroll'}>
      {/* Poster + Title + Subtitle — faithful to PlayOn DLNA screenshot */}
      <div className="flex items-center gap-4">
        <div
          className={`relative aspect-[2/3] ${
            isFloatingCard ? 'w-16 sm:w-20' : 'w-20 sm:w-24'
          } shrink-0 rounded-xl bg-gradient-to-br from-[#1B2232] to-[#090B10] border border-white/10 overflow-hidden flex items-center justify-center text-[#FB923C] shadow-lg`}
        >
          <Tv className="w-6 h-6" />
          {coverUrl && (
            <img
              src={coverUrl}
              alt=""
              decoding="async"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
              className="absolute inset-0 w-full h-full object-cover"
            />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <h2
            id={isFloatingCard ? 'dlna-notif-title' : 'dlna-player-title'}
            className={`${
              isFloatingCard ? 'text-base' : 'text-base sm:text-lg'
            } font-bold text-[#F4F5F7] leading-snug line-clamp-2`}
          >
            {session.title}
          </h2>
          {session.subtitle && (
            <p className="text-xs text-[#9AA3B2] leading-relaxed line-clamp-2">
              {session.subtitle}
            </p>
          )}
        </div>
      </div>

      {/* Seek bar */}
      {session.protocol !== 'lg-webos' && session.durationSec > 0 ? (
        <CastSeekBar
          positionSec={session.positionSec ?? 0}
          durationSec={session.durationSec}
          ariaLabel="Barre de lecture DLNA sur le téléviseur"
          onSeek={(nextPos) => {
            void sendCommand('seek', nextPos);
          }}
        />
      ) : session.protocol === 'lg-webos' ? (
        <p className="text-xs text-[#9AA3B2] px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.06]">
          Sur LG webOS, utilisez la télécommande du téléviseur pour avancer ou reculer dans la lecture.
        </p>
      ) : (
        <p className="text-xs text-[#9AA3B2] px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.06]">
          Synchronisation de la barre de lecture avec le téléviseur…
        </p>
      )}

      {/* Primary Pause / Lecture + Arrêter row — faithful to screenshot */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={commandBusy}
          onClick={() => void sendCommand(isPlaying ? 'pause' : 'play')}
          className="flex-1 inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-2xl playon-btn-primary text-sm font-semibold cursor-pointer disabled:opacity-60"
        >
          {isPlaying ? (
            <>
              <Pause className="w-4 h-4" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-4 h-4" />
              <span>Lecture</span>
            </>
          )}
        </button>
        <button
          type="button"
          disabled={commandBusy}
          onClick={() => void sendCommand('stop')}
          className="inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-2xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#EF4444] hover:bg-white/10 cursor-pointer disabled:opacity-60 shrink-0"
        >
          <Square className="w-4 h-4" />
          <span>Arrêter</span>
        </button>
      </div>

      {/* Episode Queue Controls (continuous playback is enabled by default for series) */}
      {canQueueSeries && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={commandBusy || !previousQueueItem}
            onClick={() => previousQueueItem && void playTargetMedia(previousQueueItem)}
            aria-label="Épisode précédent"
            title="Épisode précédent"
            className="w-10 min-h-[38px] rounded-xl bg-[#171C28] border border-white/10 text-[#E5E7EB] hover:bg-white/10 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer shrink-0"
          >
            <SkipBack className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setQueueOpen((prev) => !prev)}
            aria-expanded={queueOpen}
            title="Voir la file d’attente"
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
              queueOpen
                ? 'bg-white/12 border-[#FB923C]/50 text-[#F4F5F7]'
                : 'bg-[#171C28] border-white/10 text-[#CBD5E1] hover:bg-white/10'
            }`}
          >
            <ListVideo className="w-3.5 h-3.5" />
            <span>
              File d’attente{' '}
              <span className="tabular-nums text-[#FDBA74]">
                ({upcomingCount > 0 ? `+${upcomingCount}` : queueItems.length})
              </span>
            </span>
          </button>

          <button
            type="button"
            disabled={commandBusy || !nextQueueItem}
            onClick={() => nextQueueItem && void playTargetMedia(nextQueueItem)}
            aria-label="Épisode suivant"
            title={nextQueueItem ? `Suivant : ${nextQueueItem.title}` : 'Aucun épisode suivant'}
            className="w-10 min-h-[38px] rounded-xl bg-[#171C28] border border-white/10 text-[#E5E7EB] hover:bg-white/10 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer shrink-0"
          >
            <SkipForward className="w-4 h-4" />
          </button>
        </div>
      )}

      {renderQueueDrawer()}

      {/* Optional one-tap enable OS persistent notification */}
      {notifPermission === 'default' && (
        <button
          type="button"
          onClick={() => void handleRequestNotificationPermission()}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-[#0D1017] border border-[#FB923C]/25 text-[11px] font-medium text-[#FDBA74] hover:bg-[#FB923C]/10 transition-colors cursor-pointer"
        >
          <Bell className="w-3.5 h-3.5 shrink-0" />
          <span>Afficher aussi dans la barre de notifications de l’appareil</span>
        </button>
      )}

      {session.error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 text-xs text-[#FCA5A5] space-y-2"
        >
          <p>{session.error}</p>
          {forceStopVisible && (
            <button
              type="button"
              onClick={() => void sendCommand('stop', undefined, true)}
              className="px-3 py-1.5 rounded-lg bg-[#EF4444]/25 hover:bg-[#EF4444]/35 border border-[#EF4444]/40 text-[11px] font-semibold text-white cursor-pointer"
            >
              Forcer la déconnexion de la TV
            </button>
          )}
        </div>
      )}
      {session.notice && !session.error && (
        <p
          role="status"
          className="px-3.5 py-2 rounded-xl bg-[#FB923C]/12 border border-[#FB923C]/30 text-xs text-[#FDBA74]"
        >
          {session.notice}
        </p>
      )}

      {!isFloatingCard && (
        <button
          type="button"
          onClick={() => setDlnaPlayerExpanded(false)}
          className="w-full py-2.5 rounded-xl text-xs font-medium text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.04] transition-colors cursor-pointer"
        >
          Garder la notification flottante ouverte
        </button>
      )}
    </div>
  );

  // Ultra-compact strip mode (still connected to TV, 1 tap to reopen full notification card)
  if (!expanded && notifMode === 'strip') {
    return (
      <div
        role="region"
        aria-label="Lecteur TV réduit"
        className="fixed bottom-[var(--playon-bottom-nav-h,max(52px,calc(47px+env(safe-area-inset-bottom))))] md:bottom-5 left-0 right-0 md:left-auto md:right-5 md:w-[410px] z-[90] rounded-t-2xl rounded-b-none md:rounded-2xl bg-[#11151E]/98 backdrop-blur-xl border-t border-x-0 border-b-0 md:border border-[#FB923C]/35 shadow-2xl overflow-hidden"
      >
        {session.protocol !== 'lg-webos' && session.durationSec > 0 && (
          <div className="h-[3px] w-full bg-white/10">
            <div
              className="h-full bg-gradient-to-r from-[#FACC15] via-[#FB923C] to-[#F472B6] transition-[width] duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
        <div className="px-3 py-2.5 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setDlnaNotifMode('card')}
            className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
            aria-label="Ouvrir la notification DLNA"
          >
            <div className="relative aspect-[2/3] w-9 shrink-0 rounded-lg bg-[#090B10] border border-white/10 overflow-hidden flex items-center justify-center text-[#FB923C]">
              <Tv className="w-4 h-4" />
              {coverUrl && (
                <img
                  src={coverUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#F4F5F7] truncate">{session.title}</p>
              <p className="text-[11px] text-[#9AA3B2] truncate">
                <span className="text-[#FDBA74]">{session.deviceName}</span>
                {session.protocol !== 'lg-webos' && session.durationSec > 0 && (
                  <span className="font-mono tabular-nums">
                    {' · '}
                    {formatPlayerTime(session.positionSec)} / {formatPlayerTime(session.durationSec)}
                  </span>
                )}
              </p>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={commandBusy}
              onClick={() => void sendCommand(isPlaying ? 'pause' : 'play')}
              aria-label={isPlaying ? 'Mettre en pause sur le téléviseur' : 'Lire sur le téléviseur'}
              className="w-9 h-9 rounded-xl playon-btn-primary flex items-center justify-center cursor-pointer disabled:opacity-60"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            {nextQueueItem && (
              <button
                type="button"
                disabled={commandBusy}
                onClick={() => void playTargetMedia(nextQueueItem)}
                aria-label="Épisode suivant"
                title={`Suivant : ${nextQueueItem.title}`}
                className="w-9 h-9 rounded-xl bg-[#171C28] border border-white/10 text-[#FDBA74] hover:bg-white/10 flex items-center justify-center cursor-pointer disabled:opacity-60"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              disabled={commandBusy}
              onClick={() => void sendCommand('stop')}
              aria-label="Arrêter la diffusion sur le téléviseur"
              className="w-9 h-9 rounded-xl bg-[#171C28] border border-white/10 text-[#EF4444] hover:bg-white/10 flex items-center justify-center cursor-pointer disabled:opacity-60"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setDlnaNotifMode('card')}
              aria-label="Afficher la fenêtre notification complète"
              title="Afficher la fenêtre complète"
              className="w-8 h-9 rounded-xl text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/5 flex items-center justify-center cursor-pointer"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Persistent Floating Notification Window (exact visual match to the attached photo + queue controls)
  if (!expanded) {
    return (
      <div
        role="region"
        aria-labelledby="dlna-notif-title"
        className="fixed bottom-[var(--playon-bottom-nav-h,max(52px,calc(47px+env(safe-area-inset-bottom))))] md:bottom-5 left-0 right-0 md:left-auto md:right-5 md:w-[410px] z-[90] rounded-t-3xl rounded-b-none md:rounded-3xl bg-[#11151E]/98 backdrop-blur-xl border-t border-x-0 border-b-0 md:border border-[#FB923C]/35 shadow-2xl overflow-hidden max-h-[82dvh] flex flex-col"
      >
        <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDlnaPlayerExpanded(true)}
            className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
            <span className="text-[11px] font-medium text-[#FDBA74] truncate">
              {session.protocol === 'lg-webos' ? 'LG webOS' : 'DLNA'} · {session.deviceName}
            </span>
            <span className="text-[11px] font-mono tabular-nums text-[#9AA3B2] shrink-0">
              · {statusLabel}
            </span>
          </button>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setDlnaNotifMode('strip')}
              aria-label="Réduire en barre compacte"
              title="Réduire"
              className="w-7 h-7 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 flex items-center justify-center cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="overflow-y-auto playon-scroll">{renderPlayerContent(true)}</div>
      </div>
    );
  }

  // Expanded Modal View (clicking backdrop or Escape keeps notification floating & TV connected)
  return (
    <div
      className="fixed inset-0 z-[130] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setDlnaPlayerExpanded(false);
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dlna-player-title"
        className="w-full sm:max-w-md max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#11151E] border border-white/10 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] sm:pb-0"
      >
        <div className="px-5 pt-4 pb-3 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FB923C]/15 border border-[#FB923C]/35 flex items-center justify-center shrink-0">
              <Tv className="w-4 h-4 text-[#FB923C]" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#FDBA74] truncate flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                <span className="truncate">
                  {session.protocol === 'lg-webos' ? 'LG webOS' : 'DLNA'} · {session.deviceName}
                </span>
              </p>
              <p className="text-[11px] font-mono tabular-nums text-[#9AA3B2]">
                {statusLabel} · Reste connecté jusqu’à Arrêter
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDlnaPlayerExpanded(false)}
            aria-label="Réduire en notification flottante"
            title="Réduire"
            className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer shrink-0"
          >
            <ChevronDown className="w-4 h-4" />
            <span>Réduire</span>
          </button>
        </div>

        {renderPlayerContent(false)}
      </div>
    </div>
  );
}
