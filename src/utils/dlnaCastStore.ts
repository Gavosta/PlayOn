import { useSyncExternalStore } from 'react';
import type { MediaItem } from '../types/media';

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
  error?: string;
  notice?: string;
  media?: Partial<MediaItem>;
}

export interface DlnaCastStoreState {
  session: ActiveDlnaCastSession | null;
  expanded: boolean;
}

let state: DlnaCastStoreState = {
  session: null,
  expanded: false,
};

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
  state = {
    session,
    expanded: true,
  };
  emit();
}

export function updateDlnaCastSession(
  updater: (prev: ActiveDlnaCastSession) => ActiveDlnaCastSession | null
): void {
  if (!state.session) return;
  const next = updater(state.session);
  if (!next) {
    state = { session: null, expanded: false };
  } else {
    state = { ...state, session: next };
  }
  emit();
}

export function clearDlnaCastSession(): void {
  if (!state.session && !state.expanded) return;
  state = {
    session: null,
    expanded: false,
  };
  emit();
}

export function setDlnaPlayerExpanded(expanded: boolean): void {
  if (!state.session) {
    if (!state.expanded) return;
    state = { session: null, expanded: false };
    emit();
    return;
  }
  if (state.expanded === expanded) return;
  state = { ...state, expanded };
  emit();
}

export function useDlnaCastStore(): DlnaCastStoreState {
  return useSyncExternalStore(subscribeDlnaCastState, getDlnaCastState, getDlnaCastState);
}
