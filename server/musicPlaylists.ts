export interface MusicPlaylistOwner {
  ownerUserId?: string | null;
}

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
