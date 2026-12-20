import crypto from 'node:crypto';
import type { PlaylistSyncSummary } from './musicPlaylists';

export interface StreamBridgeKeyEntry {
  tokenHash: string;
  ownerUserId: string;
  createdAt: number;
  lastUsedAt?: number | null;
}

export interface StreamBridgeIntegrationStore {
  keys: StreamBridgeKeyEntry[];
  legacyOwnerUserId?: string;
}

export interface LegacyStreamBridgeIntegrationConfig {
  tokenHash: string;
  ownerUserId: string;
  createdAt: number;
}

export interface StreamBridgeUserSyncState {
  lastPlaylistSyncAt: number | null;
  lastPlaylistSyncSummary?: PlaylistSyncSummary;
}

export interface StreamBridgeSyncState {
  lastPlaylistSyncAt: number | null;
  lastPlaylistSyncSummary?: PlaylistSyncSummary;
  byUser?: Record<string, StreamBridgeUserSyncState>;
}

const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/i;

export function hashStreamBridgeToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateStreamBridgeToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

function normalizeKeyEntry(raw: unknown): StreamBridgeKeyEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Record<string, unknown>;
  if (
    typeof entry.tokenHash !== 'string' ||
    !SHA256_HEX_PATTERN.test(entry.tokenHash) ||
    typeof entry.ownerUserId !== 'string' ||
    !entry.ownerUserId.trim() ||
    typeof entry.createdAt !== 'number' ||
    !Number.isFinite(entry.createdAt)
  ) {
    return null;
  }
  return {
    tokenHash: entry.tokenHash.toLowerCase(),
    ownerUserId: entry.ownerUserId.trim(),
    createdAt: entry.createdAt,
    lastUsedAt:
      typeof entry.lastUsedAt === 'number' && Number.isFinite(entry.lastUsedAt)
        ? entry.lastUsedAt
        : null,
  };
}

/**
 * Reads either the new multi-user store (`{ keys, legacyOwnerUserId }`)
 * or migrates the legacy single-key format (`{ tokenHash, ownerUserId, createdAt }`)
 * transparently without breaking existing StreamBridge connections.
 */
export function normalizeStreamBridgeStore(raw: unknown): StreamBridgeIntegrationStore {
  if (!raw || typeof raw !== 'object') {
    return { keys: [] };
  }
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.keys)) {
    const seenOwners = new Set<string>();
    const keys: StreamBridgeKeyEntry[] = [];
    for (const candidate of obj.keys) {
      const normalized = normalizeKeyEntry(candidate);
      if (!normalized || seenOwners.has(normalized.ownerUserId)) continue;
      seenOwners.add(normalized.ownerUserId);
      keys.push(normalized);
    }
    const legacyOwnerUserId =
      typeof obj.legacyOwnerUserId === 'string' && obj.legacyOwnerUserId.trim()
        ? obj.legacyOwnerUserId.trim()
        : undefined;
    return {
      keys,
      ...(legacyOwnerUserId ? { legacyOwnerUserId } : {}),
    };
  }

  const legacy = normalizeKeyEntry(raw);
  if (legacy) {
    return {
      keys: [legacy],
      legacyOwnerUserId: legacy.ownerUserId,
    };
  }

  return { keys: [] };
}

/**
 * Matches a Bearer token to its unique owning key entry using constant-time
 * SHA-256 comparison across every registered entry.
 */
export function resolveStreamBridgeKeyEntry(
  store: StreamBridgeIntegrationStore,
  token: string
): StreamBridgeKeyEntry | null {
  if (!token || store.keys.length === 0) return null;
  const suppliedHash = crypto.createHash('sha256').update(token).digest();
  let matched: StreamBridgeKeyEntry | null = null;
  for (const entry of store.keys) {
    const expectedHash = Buffer.from(entry.tokenHash, 'hex');
    if (
      suppliedHash.length === expectedHash.length &&
      crypto.timingSafeEqual(suppliedHash, expectedHash)
    ) {
      matched = entry;
    }
  }
  return matched;
}

export function upsertStreamBridgeKey(
  store: StreamBridgeIntegrationStore,
  ownerUserId: string,
  tokenHash: string,
  now: number
): StreamBridgeIntegrationStore {
  const nextEntry: StreamBridgeKeyEntry = {
    tokenHash: tokenHash.toLowerCase(),
    ownerUserId,
    createdAt: now,
    lastUsedAt: null,
  };
  const keys = [
    ...store.keys.filter((entry) => entry.ownerUserId !== ownerUserId),
    nextEntry,
  ].sort((a, b) => a.createdAt - b.createdAt);
  return {
    keys,
    ...(store.legacyOwnerUserId ? { legacyOwnerUserId: store.legacyOwnerUserId } : {}),
  };
}

export function revokeStreamBridgeKeyForUser(
  store: StreamBridgeIntegrationStore,
  ownerUserId: string
): { store: StreamBridgeIntegrationStore; revoked: boolean } {
  const keys = store.keys.filter((entry) => entry.ownerUserId !== ownerUserId);
  return {
    store: {
      keys,
      ...(store.legacyOwnerUserId ? { legacyOwnerUserId: store.legacyOwnerUserId } : {}),
    },
    revoked: keys.length !== store.keys.length,
  };
}

export function getUserStreamBridgeSyncState(
  syncState: StreamBridgeSyncState,
  userId: string,
  legacyOwnerUserId?: string
): StreamBridgeUserSyncState {
  const scoped = syncState.byUser?.[userId];
  if (scoped) {
    return {
      lastPlaylistSyncAt:
        typeof scoped.lastPlaylistSyncAt === 'number' && Number.isFinite(scoped.lastPlaylistSyncAt)
          ? scoped.lastPlaylistSyncAt
          : null,
      ...(scoped.lastPlaylistSyncSummary
        ? { lastPlaylistSyncSummary: scoped.lastPlaylistSyncSummary }
        : {}),
    };
  }
  if (legacyOwnerUserId && userId === legacyOwnerUserId) {
    return {
      lastPlaylistSyncAt:
        typeof syncState.lastPlaylistSyncAt === 'number' &&
        Number.isFinite(syncState.lastPlaylistSyncAt)
          ? syncState.lastPlaylistSyncAt
          : null,
      ...(syncState.lastPlaylistSyncSummary
        ? { lastPlaylistSyncSummary: syncState.lastPlaylistSyncSummary }
        : {}),
    };
  }
  return { lastPlaylistSyncAt: null };
}

export function setUserStreamBridgeSyncState(
  syncState: StreamBridgeSyncState,
  userId: string,
  update: {
    lastPlaylistSyncAt: number;
    lastPlaylistSyncSummary?: PlaylistSyncSummary;
  },
  legacyOwnerUserId?: string
): StreamBridgeSyncState {
  const prevUser = getUserStreamBridgeSyncState(syncState, userId, legacyOwnerUserId);
  const nextUser: StreamBridgeUserSyncState = {
    lastPlaylistSyncAt: update.lastPlaylistSyncAt,
    ...(update.lastPlaylistSyncSummary !== undefined
      ? { lastPlaylistSyncSummary: update.lastPlaylistSyncSummary }
      : prevUser.lastPlaylistSyncSummary
        ? { lastPlaylistSyncSummary: prevUser.lastPlaylistSyncSummary }
        : {}),
  };
  const nextByUser: Record<string, StreamBridgeUserSyncState> = {
    ...(syncState.byUser || {}),
    [userId]: nextUser,
  };
  const isLegacyOwner = Boolean(legacyOwnerUserId && userId === legacyOwnerUserId);
  return {
    lastPlaylistSyncAt: isLegacyOwner ? nextUser.lastPlaylistSyncAt : syncState.lastPlaylistSyncAt,
    ...(isLegacyOwner && nextUser.lastPlaylistSyncSummary
      ? { lastPlaylistSyncSummary: nextUser.lastPlaylistSyncSummary }
      : syncState.lastPlaylistSyncSummary
        ? { lastPlaylistSyncSummary: syncState.lastPlaylistSyncSummary }
        : {}),
    byUser: nextByUser,
  };
}
