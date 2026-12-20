export type PlaylistSyncSource = 'playon' | 'streambridge';

export interface MusicPlaylistOwner {
  ownerUserId?: string | null;
}

export interface StoredMusicPlaylist extends MusicPlaylistOwner {
  id: string;
  ownerUserId?: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
  artworkUrl?: string;
  source?: PlaylistSyncSource;
  lastSyncedAt?: number | null;
}

export interface MusicPlaylistTombstone extends MusicPlaylistOwner {
  id: string;
  ownerUserId: string;
  deletedAt: number;
  source: PlaylistSyncSource;
}

export interface IncomingStreamBridgeTrackRef {
  id?: string;
  title?: string;
  artist?: string;
  album?: string;
}

export interface IncomingStreamBridgePlaylist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt?: number;
  updatedAt?: number;
  artworkUrl?: string;
  tracks?: IncomingStreamBridgeTrackRef[];
}

export interface IncomingPlaylistDeletion {
  id: string;
  deletedAt?: number;
}

export interface CatalogTrackMatchTarget {
  id: string;
  title: string;
  artistName?: string;
  collectionName?: string;
}

export interface PlaylistSyncSummary {
  importedCount: number;
  updatedFromStreamBridgeCount: number;
  keptFromPlayOnCount: number;
  deletedOnStreamBridgeCount: number;
  deletedOnPlayOnCount: number;
  resolvedTrackMatchesCount: number;
  unresolvedTrackCount: number;
}

export type MergeStreamBridgePlaylistsResult =
  | {
      ok: false;
      status: 409 | 413;
      error: string;
    }
  | {
      ok: true;
      playlists: StoredMusicPlaylist[];
      tombstones: MusicPlaylistTombstone[];
      ownerPlaylists: StoredMusicPlaylist[];
      deletedPlaylistIds: string[];
      summary: PlaylistSyncSummary;
    };

const MAX_SHARED_PLAYLISTS = 500;
const MAX_SHARED_TRACK_COUNT = 100000;
const MAX_TOMBSTONES = 500;
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export function isMusicPlaylistOwnedBy(
  playlist: MusicPlaylistOwner,
  userId: string,
  legacyOwnerUserId?: string
): boolean {
  return (playlist.ownerUserId || legacyOwnerUserId) === userId;
}

export function filterMusicPlaylistsByOwner<T extends MusicPlaylistOwner>(
  playlists: T[],
  userId: string,
  legacyOwnerUserId?: string
): T[] {
  return playlists.filter((playlist) =>
    isMusicPlaylistOwnedBy(playlist, userId, legacyOwnerUserId)
  );
}

export function isPlaylistPendingSync(playlist: Pick<StoredMusicPlaylist, 'updatedAt' | 'lastSyncedAt'>): boolean {
  if (!playlist.lastSyncedAt || !Number.isFinite(playlist.lastSyncedAt)) {
    return true;
  }
  return playlist.updatedAt > playlist.lastSyncedAt;
}

export function normalizeTrackMatchText(value?: string): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function sanitizeSyncTimestamp(rawTs: unknown, fallback: number, now: number): number {
  if (typeof rawTs !== 'number' || !Number.isFinite(rawTs) || rawTs <= 0) {
    return fallback;
  }
  return Math.min(Math.round(rawTs), now + MAX_CLOCK_SKEW_MS);
}

export function prunePlaylistTombstones(
  tombstones: MusicPlaylistTombstone[],
  now: number
): MusicPlaylistTombstone[] {
  const cutoff = now - TOMBSTONE_TTL_MS;
  return [...tombstones]
    .filter((entry) => entry && entry.id && entry.ownerUserId && entry.deletedAt >= cutoff)
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, MAX_TOMBSTONES);
}

export function recordPlaylistTombstone(
  existingTombstones: MusicPlaylistTombstone[],
  id: string,
  ownerUserId: string,
  source: PlaylistSyncSource,
  now: number
): MusicPlaylistTombstone[] {
  const filtered = existingTombstones.filter(
    (entry) => !(entry.id === id && entry.ownerUserId === ownerUserId)
  );
  return prunePlaylistTombstones(
    [{ id, ownerUserId, deletedAt: now, source }, ...filtered],
    now
  );
}

export function hasPlaylistContentChanged(
  existing: Pick<StoredMusicPlaylist, 'name' | 'description' | 'trackIds' | 'artworkUrl'>,
  incoming: Pick<StoredMusicPlaylist, 'name' | 'description' | 'trackIds' | 'artworkUrl'>
): boolean {
  if (existing.name !== incoming.name) return true;
  if (existing.description !== incoming.description) return true;
  if ((existing.artworkUrl || '') !== (incoming.artworkUrl || '')) return true;
  if (existing.trackIds.length !== incoming.trackIds.length) return true;
  for (let i = 0; i < existing.trackIds.length; i += 1) {
    if (existing.trackIds[i] !== incoming.trackIds[i]) return true;
  }
  return false;
}

export function resolveStreamBridgeTrackIds(
  rawTrackIds: string[],
  rawTracks: IncomingStreamBridgeTrackRef[] | undefined,
  catalogTracks: CatalogTrackMatchTarget[]
): {
  trackIds: string[];
  resolvedTrackMatchesCount: number;
  unresolvedTrackCount: number;
} {
  const idSet = new Set(catalogTracks.map((track) => track.id));
  const byTitleAndArtist = new Map<string, CatalogTrackMatchTarget[]>();
  const byTitle = new Map<string, CatalogTrackMatchTarget[]>();

  for (const track of catalogTracks) {
    const titleKey = normalizeTrackMatchText(track.title);
    if (!titleKey) continue;
    const titleList = byTitle.get(titleKey) || [];
    titleList.push(track);
    byTitle.set(titleKey, titleList);

    const artistKey = normalizeTrackMatchText(track.artistName);
    if (artistKey) {
      const compositeKey = `${titleKey}::${artistKey}`;
      const list = byTitleAndArtist.get(compositeKey) || [];
      list.push(track);
      byTitleAndArtist.set(compositeKey, list);
    }
  }

  const refById = new Map<string, IncomingStreamBridgeTrackRef>();
  if (Array.isArray(rawTracks)) {
    for (const ref of rawTracks) {
      if (ref && typeof ref.id === 'string' && ref.id) {
        refById.set(ref.id, ref);
      }
    }
  }

  const seen = new Set<string>();
  const resolved: string[] = [];
  let resolvedTrackMatchesCount = 0;
  let unresolvedTrackCount = 0;

  for (let i = 0; i < rawTrackIds.length; i += 1) {
    const rawId = rawTrackIds[i];
    let targetId = rawId;

    if (!idSet.has(rawId)) {
      const meta = refById.get(rawId) || rawTracks?.[i];
      const titleKey = normalizeTrackMatchText(meta?.title);
      const artistKey = normalizeTrackMatchText(meta?.artist);
      const albumKey = normalizeTrackMatchText(meta?.album);

      let matched: CatalogTrackMatchTarget | undefined;
      if (titleKey && artistKey) {
        const candidates = byTitleAndArtist.get(`${titleKey}::${artistKey}`) || [];
        if (candidates.length === 1) {
          matched = candidates[0];
        } else if (candidates.length > 1 && albumKey) {
          matched = candidates.find(
            (candidate) => normalizeTrackMatchText(candidate.collectionName) === albumKey
          );
        }
      }
      if (!matched && titleKey) {
        const candidates = byTitle.get(titleKey) || [];
        if (candidates.length === 1 && !artistKey) {
          matched = candidates[0];
        } else if (candidates.length > 1 && albumKey) {
          const byAlbum = candidates.filter(
            (candidate) => normalizeTrackMatchText(candidate.collectionName) === albumKey
          );
          if (byAlbum.length === 1) matched = byAlbum[0];
        }
      }

      if (matched) {
        targetId = matched.id;
        resolvedTrackMatchesCount += 1;
      } else {
        unresolvedTrackCount += 1;
      }
    }

    if (!seen.has(targetId)) {
      seen.add(targetId);
      resolved.push(targetId);
    }
  }

  return {
    trackIds: resolved,
    resolvedTrackMatchesCount,
    unresolvedTrackCount,
  };
}

export function mergeStreamBridgePlaylists(params: {
  existingPlaylists: StoredMusicPlaylist[];
  existingTombstones: MusicPlaylistTombstone[];
  incomingPlaylists: IncomingStreamBridgePlaylist[];
  incomingDeletedIds?: IncomingPlaylistDeletion[];
  ownerUserId: string;
  legacyOwnerUserId?: string;
  catalogTracks: CatalogTrackMatchTarget[];
  now: number;
}): MergeStreamBridgePlaylistsResult {
  const {
    existingPlaylists,
    existingTombstones,
    incomingPlaylists,
    incomingDeletedIds = [],
    ownerUserId,
    legacyOwnerUserId,
    catalogTracks,
    now,
  } = params;

  const summary: PlaylistSyncSummary = {
    importedCount: 0,
    updatedFromStreamBridgeCount: 0,
    keptFromPlayOnCount: 0,
    deletedOnStreamBridgeCount: 0,
    deletedOnPlayOnCount: 0,
    resolvedTrackMatchesCount: 0,
    unresolvedTrackCount: 0,
  };

  const playlistMap = new Map<string, StoredMusicPlaylist>();
  for (const playlist of existingPlaylists) {
    const resolvedOwner = playlist.ownerUserId || legacyOwnerUserId || undefined;
    playlistMap.set(playlist.id, {
      ...playlist,
      ...(resolvedOwner ? { ownerUserId: resolvedOwner } : {}),
    });
  }

  const tombstoneMap = new Map<string, MusicPlaylistTombstone>();
  for (const entry of prunePlaylistTombstones(existingTombstones, now)) {
    tombstoneMap.set(`${entry.ownerUserId}::${entry.id}`, entry);
  }

  // 1) Process explicit deletions reported by StreamBridge
  for (const deletion of incomingDeletedIds) {
    const existing = playlistMap.get(deletion.id);
    if (existing && !isMusicPlaylistOwnedBy(existing, ownerUserId, legacyOwnerUserId)) {
      return {
        ok: false,
        status: 409,
        error: 'Une playlist privée utilise déjà cet identifiant.',
      };
    }
    const deletedAt = sanitizeSyncTimestamp(deletion.deletedAt, now, now);
    if (existing) {
      if (existing.updatedAt > deletedAt) {
        // Modified in PlayOn after StreamBridge deleted it — keep the PlayOn version
        summary.keptFromPlayOnCount += 1;
        continue;
      }
      playlistMap.delete(deletion.id);
      summary.deletedOnStreamBridgeCount += 1;
    }
    tombstoneMap.set(`${ownerUserId}::${deletion.id}`, {
      id: deletion.id,
      ownerUserId,
      deletedAt,
      source: 'streambridge',
    });
  }

  // 2) Merge incoming playlists from StreamBridge using last-write-wins & tombstones
  for (const raw of incomingPlaylists) {
    const previous = playlistMap.get(raw.id);
    if (previous && !isMusicPlaylistOwnedBy(previous, ownerUserId, legacyOwnerUserId)) {
      return {
        ok: false,
        status: 409,
        error: 'Une playlist privée utilise déjà cet identifiant.',
      };
    }

    const resolvedTracks = resolveStreamBridgeTrackIds(
      raw.trackIds,
      raw.tracks,
      catalogTracks
    );
    summary.resolvedTrackMatchesCount += resolvedTracks.resolvedTrackMatchesCount;
    summary.unresolvedTrackCount += resolvedTracks.unresolvedTrackCount;

    const normalizedName = raw.name.trim();
    const normalizedDescription = raw.description.trim();
    const normalizedArtworkUrl =
      typeof raw.artworkUrl === 'string' && raw.artworkUrl.startsWith('https://')
        ? raw.artworkUrl.slice(0, 2048)
        : undefined;

    const hasExplicitUpdatedAt =
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0;
    const incomingUpdatedAt = hasExplicitUpdatedAt
      ? sanitizeSyncTimestamp(raw.updatedAt, now, now)
      : now;
    const incomingCreatedAt =
      typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) && raw.createdAt > 0
        ? Math.min(sanitizeSyncTimestamp(raw.createdAt, incomingUpdatedAt, now), incomingUpdatedAt)
        : previous?.createdAt || incomingUpdatedAt;

    const tombstoneKey = `${ownerUserId}::${raw.id}`;
    const tombstone = tombstoneMap.get(tombstoneKey);
    if (tombstone) {
      // Do not let an older StreamBridge snapshot resurrect a playlist deleted on PlayOn
      if (!hasExplicitUpdatedAt || tombstone.deletedAt >= incomingUpdatedAt) {
        if (!previous) {
          summary.deletedOnPlayOnCount += 1;
        }
        continue;
      }
      // StreamBridge explicitly recreated/updated it after the deletion tombstone
      tombstoneMap.delete(tombstoneKey);
    }

    const candidateContent = {
      name: normalizedName,
      description: normalizedDescription,
      trackIds: resolvedTracks.trackIds,
      artworkUrl: normalizedArtworkUrl,
    };

    if (!previous) {
      playlistMap.set(raw.id, {
        id: raw.id,
        ownerUserId,
        name: normalizedName,
        description: normalizedDescription,
        trackIds: resolvedTracks.trackIds,
        createdAt: incomingCreatedAt,
        updatedAt: incomingUpdatedAt,
        ...(normalizedArtworkUrl ? { artworkUrl: normalizedArtworkUrl } : {}),
        source: 'streambridge',
        lastSyncedAt: now,
      });
      summary.importedCount += 1;
      continue;
    }

    const contentChanged = hasPlaylistContentChanged(previous, candidateContent);
    if (!contentChanged) {
      playlistMap.set(raw.id, {
        ...previous,
        lastSyncedAt: now,
      });
      continue;
    }

    if (hasExplicitUpdatedAt) {
      if (previous.updatedAt > incomingUpdatedAt) {
        // PlayOn version is newer — keep it and push back to StreamBridge
        playlistMap.set(raw.id, {
          ...previous,
          lastSyncedAt: now,
        });
        summary.keptFromPlayOnCount += 1;
        continue;
      }
    } else if (previous.source === 'playon' && isPlaylistPendingSync(previous)) {
      // Legacy StreamBridge client without timestamps must not overwrite unsynced PlayOn edits
      playlistMap.set(raw.id, {
        ...previous,
        lastSyncedAt: now,
      });
      summary.keptFromPlayOnCount += 1;
      continue;
    }

    playlistMap.set(raw.id, {
      id: raw.id,
      ownerUserId,
      name: normalizedName,
      description: normalizedDescription,
      trackIds: resolvedTracks.trackIds,
      createdAt: previous.createdAt || incomingCreatedAt,
      updatedAt: hasExplicitUpdatedAt ? incomingUpdatedAt : now,
      ...(normalizedArtworkUrl ? { artworkUrl: normalizedArtworkUrl } : {}),
      source: 'streambridge',
      lastSyncedAt: now,
    });
    summary.updatedFromStreamBridgeCount += 1;
  }

  // 3) Mark owner playlists waiting to sync as synced since they are returned to StreamBridge now
  for (const [id, playlist] of playlistMap.entries()) {
    if (isMusicPlaylistOwnedBy(playlist, ownerUserId, legacyOwnerUserId)) {
      if (isPlaylistPendingSync(playlist)) {
        playlistMap.set(id, {
          ...playlist,
          lastSyncedAt: now,
        });
      }
    }
  }

  const allPlaylists = [...playlistMap.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  const totalTrackCount = allPlaylists.reduce(
    (total, entry) => total + entry.trackIds.length,
    0
  );
  if (allPlaylists.length > MAX_SHARED_PLAYLISTS || totalTrackCount > MAX_SHARED_TRACK_COUNT) {
    return {
      ok: false,
      status: 413,
      error: 'Le volume des playlists partagées dépasse la limite autorisée.',
    };
  }

  const prunedTombstones = prunePlaylistTombstones([...tombstoneMap.values()], now);
  const ownerPlaylists = allPlaylists.filter((playlist) =>
    isMusicPlaylistOwnedBy(playlist, ownerUserId, legacyOwnerUserId)
  );
  const deletedPlaylistIds = prunedTombstones
    .filter((entry) => entry.ownerUserId === ownerUserId)
    .map((entry) => entry.id);

  return {
    ok: true,
    playlists: allPlaylists,
    tombstones: prunedTombstones,
    ownerPlaylists,
    deletedPlaylistIds,
    summary,
  };
}
