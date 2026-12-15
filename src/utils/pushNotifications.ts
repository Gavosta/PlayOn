import type { LibraryNotification } from '../types/media';
import type { PlayOnNativeBridgeInfo } from './clientVersion';

interface NotificationApiPayload {
  notifications: LibraryNotification[];
  followedKeys: string[];
}

export interface PushRegistrationResult {
  osEnabled: boolean;
  pushSubscribed: boolean;
  status: 'granted' | 'prompted' | 'denied' | 'unsupported';
  actionKind?: 'request-native' | 'open-native-settings' | 'retry-browser';
  actionLabel?: string;
  hint?: string;
}

function getNativeBridge(): PlayOnNativeBridgeInfo | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { PlayOnNative?: PlayOnNativeBridgeInfo }).PlayOnNative;
}

function isRunningInIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

function isIosBrowserOutsideStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/i.test(ua);
  if (!isIos) return false;
  const standaloneMatch = window.matchMedia?.('(display-mode: standalone)')?.matches ?? false;
  const iosStandalone = Boolean((navigator as { standalone?: boolean }).standalone);
  return !standaloneMatch && !iosStandalone;
}

function authHeaders(authToken: string | null, json = false): Record<string, string> {
  return {
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
  };
}

async function readApiError(response: Response, fallback: string): Promise<string> {
  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  return payload?.error || fallback;
}

export async function loadLibraryNotifications(
  authToken: string | null,
  profileId: string
): Promise<NotificationApiPayload> {
  const response = await fetch(`/api/notifications?profileId=${encodeURIComponent(profileId)}`, {
    headers: authHeaders(authToken),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(await readApiError(response, 'Impossible de charger les notifications.'));
  return (await response.json()) as NotificationApiPayload;
}

function decodeApplicationServerKey(encoded: string): ArrayBuffer {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return buffer;
}

async function waitForServiceWorkerReady(timeoutMs = 3500): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (!existing && !navigator.serviceWorker.controller) {
      return null;
    }
    const readyPromise = navigator.serviceWorker.ready;
    const timeoutPromise = new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), timeoutMs);
    });
    return await Promise.race([readyPromise, timeoutPromise]);
  } catch {
    return null;
  }
}

async function trySubscribeWebPush(authToken: string | null, profileId: string): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return false;
  }

  try {
    const configResponse = await fetch('/api/notifications/config', { cache: 'no-store' });
    if (!configResponse.ok) return false;
    const { publicKey } = (await configResponse.json()) as { publicKey?: string };
    if (!publicKey) return false;

    const registration = await waitForServiceWorkerReady();
    if (!registration || !('pushManager' in registration)) return false;

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeApplicationServerKey(publicKey),
      });
    }

    const response = await fetch('/api/notifications/subscribe', {
      method: 'POST',
      headers: authHeaders(authToken, true),
      body: JSON.stringify({ profileId, subscription: subscription.toJSON() }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function getNotificationPermissionSnapshot(): PushRegistrationResult {
  const nativeBridge = getNativeBridge();
  if (nativeBridge && typeof nativeBridge.hasNotificationPermission === 'function') {
    const granted = Boolean(nativeBridge.hasNotificationPermission());
    if (granted) {
      return {
        osEnabled: true,
        pushSubscribed: false,
        status: 'granted',
      };
    }
    const canRequest = typeof nativeBridge.requestNotificationPermission === 'function';
    const canOpenSettings = typeof nativeBridge.openNotificationSettings === 'function';
    return {
      osEnabled: false,
      pushSubscribed: false,
      status: 'denied',
      actionKind: canRequest ? 'request-native' : canOpenSettings ? 'open-native-settings' : undefined,
      actionLabel: canRequest ? 'Activer les notifications' : canOpenSettings ? 'Ouvrir les réglages' : undefined,
      hint: 'Suivi enregistré dans PlayOn. Active les notifications système pour recevoir les alertes sur cet appareil.',
    };
  }

  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { osEnabled: false, pushSubscribed: false, status: 'unsupported' };
  }

  if (isIosBrowserOutsideStandalone()) {
    return {
      osEnabled: false,
      pushSubscribed: false,
      status: 'unsupported',
      hint: "Suivi actif dans PlayOn. Sur iPhone/iPad, ajoute PlayOn à l'écran d'accueil (Partager → Sur l'écran d'accueil) pour recevoir les notifications push.",
    };
  }

  if (!('Notification' in window)) {
    return { osEnabled: false, pushSubscribed: false, status: 'unsupported' };
  }

  if (Notification.permission === 'granted') {
    return {
      osEnabled: true,
      pushSubscribed: false,
      status: 'granted',
    };
  }

  if (Notification.permission === 'denied') {
    const inIframe = isRunningInIframe();
    return {
      osEnabled: false,
      pushSubscribed: false,
      status: 'denied',
      actionKind: inIframe ? undefined : 'retry-browser',
      actionLabel: inIframe ? undefined : 'Vérifier à nouveau',
      hint: inIframe
        ? "Suivi actif dans PlayOn. Ouvre PlayOn dans un onglet navigateur ou l'application installée pour recevoir les notifications système."
        : "Suivi actif dans PlayOn. Pour afficher aussi les notifications système, autorise les notifications pour ce site dans les réglages du navigateur.",
    };
  }

  if (!window.isSecureContext) {
    return {
      osEnabled: false,
      pushSubscribed: false,
      status: 'unsupported',
    };
  }

  return {
    osEnabled: false,
    pushSubscribed: false,
    status: 'prompted',
    actionKind: 'retry-browser',
    actionLabel: 'Activer les alertes',
    hint: 'Suivi actif dans PlayOn. Autorise les alertes du navigateur pour être averti dès la sortie d’un nouvel épisode.',
  };
}

export async function ensurePushSubscription(
  authToken: string | null,
  profileId: string,
  options?: { allowOpenNativeSettings?: boolean }
): Promise<PushRegistrationResult> {
  const nativeBridge = getNativeBridge();

  // 1. Native Android APK bridge
  if (nativeBridge && typeof nativeBridge.hasNotificationPermission === 'function') {
    if (nativeBridge.hasNotificationPermission()) {
      return {
        osEnabled: true,
        pushSubscribed: false,
        status: 'granted',
      };
    }

    if (typeof nativeBridge.requestNotificationPermission === 'function') {
      const immediate = Boolean(nativeBridge.requestNotificationPermission());
      if (immediate || nativeBridge.hasNotificationPermission()) {
        return {
          osEnabled: true,
          pushSubscribed: false,
          status: 'granted',
        };
      }
      return {
        osEnabled: false,
        pushSubscribed: false,
        status: 'prompted',
        actionKind: typeof nativeBridge.openNotificationSettings === 'function' ? 'open-native-settings' : 'request-native',
        actionLabel: typeof nativeBridge.openNotificationSettings === 'function' ? 'Réglages notifications' : 'Activer les notifications',
        hint: 'Suivi enregistré dans PlayOn. Accepte la demande de permission ou active les notifications dans les réglages de l’application.',
      };
    }

    if (options?.allowOpenNativeSettings && typeof nativeBridge.openNotificationSettings === 'function') {
      nativeBridge.openNotificationSettings();
    }
    return getNotificationPermissionSnapshot();
  }

  // 2. Native bridge without notification methods (e.g., Fire TV Stick)
  if (nativeBridge?.isSupported?.()) {
    return {
      osEnabled: false,
      pushSubscribed: false,
      status: 'unsupported',
    };
  }

  // 3. Browser / Windows PlayOn Player (Edge/Chrome --app) / Mobile PWA
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return getNotificationPermissionSnapshot();
  }

  if (isIosBrowserOutsideStandalone()) {
    return getNotificationPermissionSnapshot();
  }

  if (!window.isSecureContext) {
    // Plain HTTP LAN mode (e.g., http://192.168.x.x:3000): in-app notifications work silently
    return {
      osEnabled: false,
      pushSubscribed: false,
      status: 'unsupported',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = Notification.permission;
    }
  }

  if (permission === 'granted') {
    const pushSubscribed = await trySubscribeWebPush(authToken, profileId);
    return {
      osEnabled: true,
      pushSubscribed,
      status: 'granted',
    };
  }

  return getNotificationPermissionSnapshot();
}

export async function triggerNotificationPermissionAction(
  authToken: string | null,
  profileId: string
): Promise<PushRegistrationResult> {
  const nativeBridge = getNativeBridge();
  if (nativeBridge && typeof nativeBridge.hasNotificationPermission === 'function') {
    if (nativeBridge.hasNotificationPermission()) {
      return { osEnabled: true, pushSubscribed: false, status: 'granted' };
    }
    if (typeof nativeBridge.requestNotificationPermission === 'function') {
      nativeBridge.requestNotificationPermission();
      return getNotificationPermissionSnapshot();
    }
    if (typeof nativeBridge.openNotificationSettings === 'function') {
      nativeBridge.openNotificationSettings();
    }
    return getNotificationPermissionSnapshot();
  }

  return ensurePushSubscription(authToken, profileId, { allowOpenNativeSettings: true });
}

export async function dispatchLocalNotificationsIfNeeded(
  profileId: string,
  notifications: LibraryNotification[]
): Promise<void> {
  if (typeof window === 'undefined' || !profileId || notifications.length === 0) return;

  const initKey = `playon_notif_seeded_${profileId}`;
  const seenKey = `playon_notif_seen_ids_${profileId}`;

  let seenIds: string[] = [];
  try {
    const raw = window.localStorage.getItem(seenKey);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        seenIds = parsed.filter((id): id is string => typeof id === 'string');
      }
    }
  } catch {
    seenIds = [];
  }
  const seenSet = new Set(seenIds);

  if (!window.localStorage.getItem(initKey)) {
    for (const item of notifications.slice(0, 100)) {
      seenSet.add(item.id);
    }
    try {
      window.localStorage.setItem(initKey, '1');
      window.localStorage.setItem(seenKey, JSON.stringify([...seenSet].slice(-120)));
    } catch {
      // Ignore storage errors
    }
    return;
  }

  const freshUnread = notifications.filter((item) => !item.readAt && !seenSet.has(item.id));
  if (freshUnread.length === 0) return;

  for (const item of freshUnread) {
    seenSet.add(item.id);
  }
  try {
    window.localStorage.setItem(seenKey, JSON.stringify([...seenSet].slice(-120)));
  } catch {
    // Ignore storage errors
  }

  const nativeBridge = getNativeBridge();
  if (nativeBridge?.showLocalNotification && nativeBridge.hasNotificationPermission?.()) {
    for (const item of freshUnread.slice(0, 3)) {
      try {
        nativeBridge.showLocalNotification(
          item.id,
          item.title || 'PlayOn',
          item.body || 'Un nouveau contenu suivi est disponible.',
          `/?notifications=1&media=${encodeURIComponent(item.mediaId)}`
        );
      } catch {
        // Ignore bridge failure
      }
    }
    return;
  }

  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  // Avoid duplicate OS toast when an active Web Push subscription handles background delivery
  let hasActivePush = false;
  if (window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window) {
    try {
      const reg = await waitForServiceWorkerReady(1000);
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      hasActivePush = Boolean(sub);
    } catch {
      hasActivePush = false;
    }
  }
  if (hasActivePush) return;

  for (const item of freshUnread.slice(0, 3)) {
    try {
      new Notification(item.title || 'PlayOn', {
        body: item.body || 'Un nouveau contenu suivi est disponible.',
        icon: '/pwa-192x192.png',
        tag: `playon-${item.id}`,
      });
    } catch {
      // Ignore browser Notification constructor errors
    }
  }
}

export async function setContentFollow(
  authToken: string | null,
  profileId: string,
  followKey: string,
  enabled: boolean
): Promise<string[]> {
  const response = await fetch('/api/notifications/follows', {
    method: 'PUT',
    headers: authHeaders(authToken, true),
    body: JSON.stringify({ profileId, followKey, enabled }),
  });
  if (!response.ok) throw new Error(await readApiError(response, 'Impossible de modifier le suivi.'));
  const payload = (await response.json()) as { followedKeys: string[] };
  return payload.followedKeys;
}

export async function markLibraryNotificationsRead(
  authToken: string | null,
  profileId: string
): Promise<LibraryNotification[]> {
  const response = await fetch('/api/notifications/read', {
    method: 'POST',
    headers: authHeaders(authToken, true),
    body: JSON.stringify({ profileId }),
  });
  if (!response.ok) throw new Error(await readApiError(response, 'Impossible de marquer les notifications comme lues.'));
  const payload = (await response.json()) as { notifications: LibraryNotification[] };
  return payload.notifications;
}

export async function dismissLibraryNotification(
  authToken: string | null,
  profileId: string,
  notificationId: string,
  mediaName?: string
): Promise<LibraryNotification[]> {
  const response = await fetch('/api/notifications/dismiss', {
    method: 'POST',
    headers: authHeaders(authToken, true),
    body: JSON.stringify({ profileId, notificationId, mediaName }),
  });
  if (!response.ok) throw new Error(await readApiError(response, 'Impossible de retirer la notification.'));
  const payload = (await response.json()) as { notifications: LibraryNotification[] };
  return payload.notifications;
}
