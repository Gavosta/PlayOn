import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateStreamBridgeToken,
  getUserStreamBridgeSyncState,
  hashStreamBridgeToken,
  normalizeStreamBridgeStore,
  resolveStreamBridgeKeyEntry,
  revokeStreamBridgeKeyForUser,
  setUserStreamBridgeSyncState,
  upsertStreamBridgeKey,
  type StreamBridgeSyncState,
} from './streamBridgeKeys';

test('migrates legacy single-key config without losing the existing owner mapping', () => {
  const legacyToken = generateStreamBridgeToken();
  const legacyHash = hashStreamBridgeToken(legacyToken);
  const store = normalizeStreamBridgeStore({
    tokenHash: legacyHash,
    ownerUserId: 'admin-1',
    createdAt: 1_000,
  });

  assert.equal(store.keys.length, 1);
  assert.equal(store.legacyOwnerUserId, 'admin-1');
  assert.equal(resolveStreamBridgeKeyEntry(store, legacyToken)?.ownerUserId, 'admin-1');
  assert.equal(resolveStreamBridgeKeyEntry(store, 'wrong-token'), null);
});

test('supports multiple independent user keys and revokes/rotates only the targeted user', () => {
  const adminToken = generateStreamBridgeToken();
  const aliceToken = generateStreamBridgeToken();
  const aliceRotatedToken = generateStreamBridgeToken();

  let store = normalizeStreamBridgeStore({ keys: [] });
  store = upsertStreamBridgeKey(store, 'admin-1', hashStreamBridgeToken(adminToken), 1_000);
  store = upsertStreamBridgeKey(store, 'alice', hashStreamBridgeToken(aliceToken), 2_000);

  assert.equal(resolveStreamBridgeKeyEntry(store, adminToken)?.ownerUserId, 'admin-1');
  assert.equal(resolveStreamBridgeKeyEntry(store, aliceToken)?.ownerUserId, 'alice');

  // Rotate Alice's key only
  store = upsertStreamBridgeKey(store, 'alice', hashStreamBridgeToken(aliceRotatedToken), 3_000);
  assert.equal(resolveStreamBridgeKeyEntry(store, adminToken)?.ownerUserId, 'admin-1');
  assert.equal(resolveStreamBridgeKeyEntry(store, aliceToken), null);
  assert.equal(resolveStreamBridgeKeyEntry(store, aliceRotatedToken)?.ownerUserId, 'alice');

  // Revoke Alice's key without affecting admin
  const revoked = revokeStreamBridgeKeyForUser(store, 'alice');
  assert.equal(revoked.revoked, true);
  assert.equal(resolveStreamBridgeKeyEntry(revoked.store, aliceRotatedToken), null);
  assert.equal(resolveStreamBridgeKeyEntry(revoked.store, adminToken)?.ownerUserId, 'admin-1');
});

test('tracks playlist sync timestamps separately per user while preserving legacy fallback', () => {
  let state: StreamBridgeSyncState = { lastPlaylistSyncAt: 1_000 };
  assert.equal(getUserStreamBridgeSyncState(state, 'admin-1', 'admin-1').lastPlaylistSyncAt, 1_000);
  assert.equal(getUserStreamBridgeSyncState(state, 'alice', 'admin-1').lastPlaylistSyncAt, null);

  state = setUserStreamBridgeSyncState(state, 'alice', { lastPlaylistSyncAt: 2_500 }, 'admin-1');
  assert.equal(getUserStreamBridgeSyncState(state, 'alice', 'admin-1').lastPlaylistSyncAt, 2_500);
  assert.equal(getUserStreamBridgeSyncState(state, 'admin-1', 'admin-1').lastPlaylistSyncAt, 1_000);

  state = setUserStreamBridgeSyncState(state, 'bob', { lastPlaylistSyncAt: 3_000 }, 'admin-1');
  assert.equal(getUserStreamBridgeSyncState(state, 'alice', 'admin-1').lastPlaylistSyncAt, 2_500);
  assert.equal(getUserStreamBridgeSyncState(state, 'bob', 'admin-1').lastPlaylistSyncAt, 3_000);
});
