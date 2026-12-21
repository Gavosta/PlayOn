import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterMusicPlaylistsByOwner,
  isMusicPlaylistOwnedBy,
  isPlaylistPendingSync,
  mergeStreamBridgePlaylists,
  recordPlaylistTombstone,
  resolveStreamBridgeTrackIds,
} from './musicPlaylists';

test('filters playlists to the authenticated user', () => {
  const playlists = [
    { id: 'one', ownerUserId: 'user-one' },
    { id: 'two', ownerUserId: 'user-two' },
    { id: 'legacy', ownerUserId: undefined },
  ];

  assert.deepEqual(
    filterMusicPlaylistsByOwner(playlists, 'user-one').map((playlist) => playlist.id),
    ['one']
  );
  assert.deepEqual(filterMusicPlaylistsByOwner(playlists, 'user-two').map((playlist) => playlist.id), [
    'two',
  ]);
});

test('only assigns legacy playlists to the configured StreamBridge owner', () => {
  const legacyPlaylist = { id: 'legacy', ownerUserId: undefined };

  assert.equal(isMusicPlaylistOwnedBy(legacyPlaylist, 'streambridge-owner', 'streambridge-owner'), true);
  assert.equal(isMusicPlaylistOwnedBy(legacyPlaylist, 'other-user', 'streambridge-owner'), false);
  assert.equal(isMusicPlaylistOwnedBy(legacyPlaylist, 'other-user'), false);
});

test('imports new StreamBridge playlists and matches tracks by metadata when IDs differ', () => {
  const result = resolveStreamBridgeTrackIds(
    ['direct-1', 'sb-uuid-2', 'sb-only-3'],
    [
      { id: 'direct-1', title: 'Direct' },
      { id: 'sb-uuid-2', title: 'Fast Car', artist: 'Luke Combs' },
      { id: 'sb-only-3', title: 'Local Only', artist: 'Unknown' },
    ],
    [
      { id: 'direct-1', title: 'Direct Track', artistName: 'Artist' },
      { id: 'playon-2', title: 'Fast Car', artistName: 'Luke Combs', collectionName: "Gettin' Old" },
    ]
  );

  assert.deepEqual(result.trackIds, ['direct-1', 'playon-2', 'sb-only-3']);
  assert.equal(result.resolvedTrackMatchesCount, 1);
  assert.equal(result.unresolvedTrackCount, 1);
});

test('keeps newer PlayOn edits when StreamBridge syncs an older snapshot', () => {
  const now = 5_000;
  const merged = mergeStreamBridgePlaylists({
    existingPlaylists: [
      {
        id: 'pl-1',
        ownerUserId: 'admin-1',
        name: 'Road Trip (PlayOn)',
        description: 'Modifiée sur PlayOn',
        trackIds: ['t1', 't2'],
        createdAt: 1_000,
        updatedAt: 4_000,
        source: 'playon',
        lastSyncedAt: 2_000,
      },
    ],
    existingTombstones: [],
    incomingPlaylists: [
      {
        id: 'pl-1',
        name: 'Road Trip (Old StreamBridge)',
        description: 'Ancienne version',
        trackIds: ['t1'],
        updatedAt: 3_000,
      },
      {
        id: 'pl-2',
        name: 'New from StreamBridge',
        description: '',
        trackIds: ['t2'],
        updatedAt: 4_500,
      },
    ],
    ownerUserId: 'admin-1',
    catalogTracks: [
      { id: 't1', title: 'Song 1' },
      { id: 't2', title: 'Song 2' },
    ],
    now,
  });

  assert.equal(merged.ok, true);
  if (!merged.ok) return;
  assert.equal(merged.summary.keptFromPlayOnCount, 1);
  assert.equal(merged.summary.importedCount, 1);
  const pl1 = merged.ownerPlaylists.find((entry) => entry.id === 'pl-1');
  const pl2 = merged.ownerPlaylists.find((entry) => entry.id === 'pl-2');
  assert.equal(pl1?.name, 'Road Trip (PlayOn)');
  assert.deepEqual(pl1?.trackIds, ['t1', 't2']);
  assert.equal(pl1?.lastSyncedAt, now);
  assert.equal(pl2?.source, 'streambridge');
  assert.equal(isPlaylistPendingSync(pl1!), false);
});

test('does not resurrect playlists deleted in PlayOn and preserves unsynced PlayOn edits from legacy clients', () => {
  const now = 10_000;
  const tombstones = recordPlaylistTombstone([], 'pl-deleted', 'admin-1', 'playon', 8_000);
  const merged = mergeStreamBridgePlaylists({
    existingPlaylists: [
      {
        id: 'pl-edit',
        ownerUserId: 'admin-1',
        name: 'Edited In PlayOn',
        description: '',
        trackIds: ['t1', 't2'],
        createdAt: 1_000,
        updatedAt: 9_000,
        source: 'playon',
        lastSyncedAt: 5_000,
      },
    ],
    existingTombstones: tombstones,
    incomingPlaylists: [
      {
        id: 'pl-deleted',
        name: 'Old Deleted',
        description: '',
        trackIds: ['t1'],
      },
      {
        id: 'pl-edit',
        name: 'Stale Legacy Copy',
        description: '',
        trackIds: ['t1'],
      },
    ],
    ownerUserId: 'admin-1',
    catalogTracks: [
      { id: 't1', title: 'Track 1' },
      { id: 't2', title: 'Track 2' },
    ],
    now,
  });

  assert.equal(merged.ok, true);
  if (!merged.ok) return;
  assert.equal(merged.ownerPlaylists.some((entry) => entry.id === 'pl-deleted'), false);
  assert.deepEqual(merged.deletedPlaylistIds, ['pl-deleted']);
  assert.equal(merged.summary.deletedOnPlayOnCount, 1);
  assert.equal(merged.summary.keptFromPlayOnCount, 1);
  assert.equal(
    merged.ownerPlaylists.find((entry) => entry.id === 'pl-edit')?.name,
    'Edited In PlayOn'
  );
});

test('applies newer StreamBridge edits and refuses conflicting IDs owned by another user', () => {
  const now = 10_000;
  const updated = mergeStreamBridgePlaylists({
    existingPlaylists: [
      {
        id: 'pl-1',
        ownerUserId: 'admin-1',
        name: 'Old Name',
        description: '',
        trackIds: ['t1'],
        createdAt: 1_000,
        updatedAt: 2_000,
        source: 'streambridge',
        lastSyncedAt: 2_000,
      },
    ],
    existingTombstones: [],
    incomingPlaylists: [
      {
        id: 'pl-1',
        name: 'New StreamBridge Name',
        description: 'Updated',
        trackIds: ['t1', 't2'],
        updatedAt: 6_000,
      },
    ],
    ownerUserId: 'admin-1',
    catalogTracks: [
      { id: 't1', title: 'Track 1' },
      { id: 't2', title: 'Track 2' },
    ],
    now,
  });

  assert.equal(updated.ok, true);
  if (!updated.ok) return;
  assert.equal(updated.summary.updatedFromStreamBridgeCount, 1);
  assert.equal(updated.ownerPlaylists[0]?.name, 'New StreamBridge Name');

  const conflict = mergeStreamBridgePlaylists({
    existingPlaylists: [
      {
        id: 'private-other',
        ownerUserId: 'other-user',
        name: 'Private',
        description: '',
        trackIds: [],
        createdAt: 1_000,
        updatedAt: 2_000,
      },
    ],
    existingTombstones: [],
    incomingPlaylists: [
      {
        id: 'private-other',
        name: 'Collision',
        description: '',
        trackIds: [],
      },
    ],
    ownerUserId: 'admin-1',
    catalogTracks: [],
    now,
  });

  assert.equal(conflict.ok, false);
  if (conflict.ok) return;
  assert.equal(conflict.status, 409);
});

test('keeps legacy ownerless playlists strictly isolated from other users during StreamBridge sync', () => {
  const now = 20_000;
  const merged = mergeStreamBridgePlaylists({
    existingPlaylists: [
      {
        id: 'legacy-admin-pl',
        name: 'Legacy Admin Playlist',
        description: '',
        trackIds: ['t1'],
        createdAt: 1_000,
        updatedAt: 2_000,
      },
    ],
    existingTombstones: [],
    incomingPlaylists: [
      {
        id: 'alice-pl',
        name: 'Alice Playlist',
        description: '',
        trackIds: ['t2'],
        updatedAt: 15_000,
      },
    ],
    ownerUserId: 'alice',
    legacyOwnerUserId: 'admin-1',
    catalogTracks: [
      { id: 't1', title: 'Track 1' },
      { id: 't2', title: 'Track 2' },
    ],
    now,
  });

  assert.equal(merged.ok, true);
  if (!merged.ok) return;
  assert.deepEqual(
    merged.ownerPlaylists.map((playlist) => playlist.id),
    ['alice-pl']
  );
  assert.equal(
    merged.playlists.find((playlist) => playlist.id === 'legacy-admin-pl')?.ownerUserId,
    'admin-1'
  );
  assert.equal(
    merged.playlists.find((playlist) => playlist.id === 'alice-pl')?.ownerUserId,
    'alice'
  );
});

test('never deletes PlayOn server playlists when StreamBridge sends deletedPlaylistIds or has legacy streambridge tombstones', () => {
  const now = 30_000;
  const legacySbTombstone = recordPlaylistTombstone([], 'pl-server', 'alice', 'streambridge', 20_000);
  const merged = mergeStreamBridgePlaylists({
    existingPlaylists: [
      {
        id: 'pl-server',
        ownerUserId: 'alice',
        name: 'Ma Playlist Serveur',
        description: 'Créée sur PlayOn',
        trackIds: ['t1', 't2'],
        createdAt: 1_000,
        updatedAt: 10_000,
        source: 'playon',
        lastSyncedAt: 10_000,
      },
    ],
    existingTombstones: legacySbTombstone,
    incomingPlaylists: [],
    incomingDeletedIds: [{ id: 'pl-server', deletedAt: 25_000 }],
    ownerUserId: 'alice',
    catalogTracks: [
      { id: 't1', title: 'Track 1' },
      { id: 't2', title: 'Track 2' },
    ],
    now,
  });

  assert.equal(merged.ok, true);
  if (!merged.ok) return;
  assert.deepEqual(
    merged.ownerPlaylists.map((playlist) => playlist.id),
    ['pl-server']
  );
  assert.deepEqual(merged.deletedPlaylistIds, []);
  assert.equal(merged.summary.deletedOnStreamBridgeCount, 0);
  assert.equal(merged.summary.keptFromPlayOnCount, 1);
  assert.equal(merged.tombstones.length, 0);
});

