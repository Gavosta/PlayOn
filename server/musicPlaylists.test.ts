import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterMusicPlaylistsByOwner,
  isMusicPlaylistOwnedBy,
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
