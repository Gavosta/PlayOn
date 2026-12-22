import { useSyncExternalStore } from 'react';
import type { MediaItem } from '../types/media';

export type DlnaNotificationMode = 'card' | 'strip';

export interface ActiveDlnaCastSession {
  deviceId: string;
  deviceName: string;
  protocol: 'dlna' | 'lg-webos';
  mediaId: string;
  title: string;
  subtitle?: string;
  coverUrl?: string;
  status: 'playing' | 'paused' | 'idle' | 'transitioning';
  positionSec: number;
  durationSec: number;
  autoAdvance?: boolean;
  queueMediaIds?: string[];
  connectedAt?: number;
  updatedAt?: number;
  error?: string;
  notice?: string;
  ownerUserId?: string;
  profileId?: string;
  media?: Partial<MediaItem>;
}

export interface DlnaCastStoreState {
  session: ActiveDlnaCastSession | null;
  expanded: boolean;
  notifMode: DlnaNotificationMode;
}

const DLNA_SESSION_STORAGE_KEY = 'playon_active_dlna_session_v1';
const DLNA_AUTO_ADVANCE_PREF_KEY = 'playon_dlna_auto_advance_v1';
const DLNA_LOCAL_IDLE_TTL_MS = 5 * 60 * 1000;
const DLNA_LOCAL_STALE_TTL_MS = 6 * 60 * 60 * 1000;

interface PersistedDlnaStorePayload {
  session: ActiveDlnaCastSession;
  notifMode?: DlnaNotificationMode;
}

function readPersistedState(): DlnaCastStoreState {
  if (typeof window === 'undefined') {
    return { session: null, expanded: false, notifMode: 'card' };
  }
  try {
    const raw = window.localStorage.getItem(DLNA_SESSION_STORAGE_KEY);
    if (!raw) return { session: null, expanded: false, notifMode: 'card' };
    const parsed = JSON.parse(raw) as Partial<PersistedDlnaStorePayload>;
    const session = parsed?.session;
    if (
      !session ||
      typeof session.deviceId !== 'string' ||
      !session.deviceId ||
      typeof session.mediaId !== 'string' ||
      !session.mediaId
    ) {
      return { session: null, expanded: false, notifMode: 'card' };
    }
    const lastUpdatedAt =
      typeof session.updatedAt === 'number' && Number.isFinite(session.updatedAt)
        ? session.updatedAt
        : typeof session.connectedAt === 'number' && Number.isFinite(session.connectedAt)
          ? session.connectedAt
          : 0;
    const ageMs = lastUpdatedAt > 0 ? Date.now() - lastUpdatedAt : Infinity;
    if (
      ageMs >= DLNA_LOCAL_STALE_TTL_MS ||
      (session.status === 'idle' && ageMs >= DLNA_LOCAL_IDLE_TTL_MS)
    ) {
      window.localStorage.removeItem(DLNA_SESSION_STORAGE_KEY);
      return { session: null, expanded: false, notifMode: 'card' };
    }
    const notifMode: DlnaNotificationMode =
      parsed.notifMode === 'strip' ? 'strip' : 'card';
    return {
      session: {
        ...session,
        error: undefined,
        protocol: session.protocol === 'lg-webos' ? 'lg-webos' : 'dlna',
        positionSec:
          typeof session.positionSec === 'number' && Number.isFinite(session.positionSec)
            ? Math.max(0, session.positionSec)
            : 0,
        durationSec:
          typeof session.durationSec === 'number' && Number.isFinite(session.durationSec)
            ? Math.max(0, session.durationSec)
            : 0,
        autoAdvance:
          typeof session.autoAdvance === 'boolean'
            ? session.autoAdvance
            : Boolean(
                session.media?.seriesName ||
                  session.media?.category === 'Séries' ||
                  (Array.isArray(session.queueMediaIds) && session.queueMediaIds.length > 1)
              ),
        queueMediaIds: Array.isArray(session.queueMediaIds)
          ? session.queueMediaIds.filter((id): id is string => typeof id === 'string' && Boolean(id))
          : undefined,
      },
      // Reopen straight to the persistent floating notification card after an accidental close/reload
      expanded: false,
      notifMode,
    };
  } catch {
    return { session: null, expanded: false, notifMode: 'card' };
  }
}

function persistState(nextState: DlnaCastStoreState): void {
  if (typeof window === 'undefined') return;
  try {
    if (!nextState.session) {
      window.localStorage.removeItem(DLNA_SESSION_STORAGE_KEY);
      return;
    }
    // Keep persisted payload lightweight (strip transient errors and oversized fields)
    const cleanSession: ActiveDlnaCastSession = {
      ...nextState.session,
      error: undefined,
      notice: undefined,
      updatedAt: Date.now(),
    };
    const payload: PersistedDlnaStorePayload = {
      session: cleanSession,
      notifMode: nextState.notifMode,
    };
    window.localStorage.setItem(DLNA_SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function getDlnaAutoAdvancePref(defaultValue = true): boolean {
  if (typeof window === 'undefined') return defaultValue;
  try {
    const raw = window.localStorage.getItem(DLNA_AUTO_ADVANCE_PREF_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch {
    // Ignore storage failures
  }
  return defaultValue;
}

export function setDlnaAutoAdvancePref(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DLNA_AUTO_ADVANCE_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage failures
  }
}

let state: DlnaCastStoreState = readPersistedState();

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getDlnaCastState(): DlnaCastStoreState {
  return state;
}

export function subscribeDlnaCastState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function startDlnaCastSession(session: ActiveDlnaCastSession): void {
  const now = Date.now();
  const nextSession: ActiveDlnaCastSession = {
    ...session,
    autoAdvance:
      typeof session.autoAdvance === 'boolean'
        ? session.autoAdvance
        : Boolean(
            session.media?.seriesName ||
              session.media?.category === 'Séries' ||
              (Array.isArray(session.queueMediaIds) && session.queueMediaIds.length > 1)
          ),
    queueMediaIds: Array.isArray(session.queueMediaIds) ? session.queueMediaIds : undefined,
    connectedAt: session.connectedAt || now,
    updatedAt: now,
  };
  state = {
    session: nextSession,
    expanded: true,
    notifMode: 'card',
  };
  persistState(state);
  emit();
}

export function hydrateDlnaCastSessionFromServer(
  serverSession: ActiveDlnaCastSession,
  currentAccountId?: string | null
): void {
  if (
    serverSession.ownerUserId &&
    currentAccountId &&
    serverSession.ownerUserId !== currentAccountId
  ) {
    return;
  }
  const normalizedOwner = serverSession.ownerUserId || currentAccountId || undefined;
  const current = state.session;
  if (current) {
    if (
      current.ownerUserId &&
      currentAccountId &&
      current.ownerUserId !== currentAccountId
    ) {
      state = {
        session: {
          ...serverSession,
          ownerUserId: normalizedOwner,
          error: undefined,
          connectedAt: serverSession.connectedAt || Date.now(),
          updatedAt: serverSession.updatedAt || Date.now(),
        },
        expanded: false,
        notifMode: 'card',
      };
      persistState(state);
      emit();
      return;
    }
    // Keep user's UI open state; update media/queue/status if server advanced while app was closed
    const serverUpdatedAt = serverSession.updatedAt || 0;
    const localUpdatedAt = current.updatedAt || 0;
    if (
      current.deviceId === serverSession.deviceId &&
      (current.mediaId !== serverSession.mediaId || serverUpdatedAt > localUpdatedAt)
    ) {
      state = {
        ...state,
        session: {
          ...current,
          ...serverSession,
          ownerUserId: normalizedOwner || current.ownerUserId,
          error: undefined,
          connectedAt: current.connectedAt || serverSession.connectedAt || Date.now(),
          updatedAt: serverUpdatedAt || Date.now(),
        },
      };
      persistState(state);
      emit();
    }
    return;
  }

  state = {
    session: {
      ...serverSession,
      ownerUserId: normalizedOwner,
      error: undefined,
      connectedAt: serverSession.connectedAt || Date.now(),
      updatedAt: serverSession.updatedAt || Date.now(),
    },
    expanded: false,
    notifMode: 'card',
  };
  persistState(state);
  emit();
}

export function updateDlnaCastSession(
  updater: (prev: ActiveDlnaCastSession) => ActiveDlnaCastSession | null
): void {
  if (!state.session) return;
  const next = updater(state.session);
  if (!next) {
    state = { session: null, expanded: false, notifMode: 'card' };
  } else {
    state = {
      ...state,
      session: {
        ...next,
        updatedAt: next.updatedAt || Date.now(),
      },
    };
  }
  persistState(state);
  emit();
}

export function clearDlnaCastSession(): void {
  if (!state.session && !state.expanded) return;
  state = {
    session: null,
    expanded: false,
    notifMode: 'card',
  };
  persistState(state);
  emit();
}

export function syncDlnaCastOwner(accountId?: string | null): void {
  const current = state.session;
  if (!current) return;
  if (!accountId) {
    if (current.ownerUserId) {
      clearDlnaCastSession();
    }
    return;
  }
  if (current.ownerUserId && current.ownerUserId !== accountId) {
    clearDlnaCastSession();
  }
}

export function setDlnaPlayerExpanded(expanded: boolean): void {
  if (!state.session) {
    if (!state.expanded) return;
    state = { session: null, expanded: false, notifMode: 'card' };
    persistState(state);
    emit();
    return;
  }
  const nextNotifMode: DlnaNotificationMode = expanded ? state.notifMode : 'card';
  if (state.expanded === expanded && state.notifMode === nextNotifMode) return;
  state = { ...state, expanded, notifMode: nextNotifMode };
  persistState(state);
  emit();
}

export function setDlnaNotifMode(notifMode: DlnaNotificationMode): void {
  if (!state.session) return;
  if (state.notifMode === notifMode && !state.expanded) return;
  state = { ...state, expanded: false, notifMode };
  persistState(state);
  emit();
}

export function useDlnaCastStore(): DlnaCastStoreState {
  return useSyncExternalStore(subscribeDlnaCastState, getDlnaCastState, getDlnaCastState);
}
