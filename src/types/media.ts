export type MediaCategory =
  | 'Film'
  | 'Séries'
  | 'Musique'
  | 'Documentaire'
  | 'Animation'
  | 'Podcast'
  | 'Personnel';

export type MediaKind = 'video' | 'audio';

export type PrivacyVisibility = 'localhost' | 'lan' | 'external';

export type UserRole = 'admin' | 'viewer';

export type VideoTranscodeQuality =
  | 'original'
  | '4k'
  | '2k'
  | '1080p-high'
  | '1080p-medium'
  | '1080p-10m'
  | '1080p'
  | '720p-high'
  | '720p-medium'
  | '720p'
  | '480p'
  | '328p';

export type TranscodeQuality =
  | VideoTranscodeQuality
  | 'audio-lossless'
  | 'audio-aac'
  | 'audio-ac3'
  | 'audio-mp3';

export type MusicRepeatMode = 'off' | 'all' | 'one';

export interface MusicPlaylist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  playableTrackIds?: string[];
  unavailableTrackCount?: number;
  createdAt: number;
  updatedAt: number;
  artworkUrl?: string;
  source?: 'playon' | 'streambridge';
  lastSyncedAt?: number | null;
  pendingSync?: boolean;
}

export type TranscodeVideoCodec = 'auto' | 'h264' | 'h265';
export type TranscodeBitDepth = 'auto' | '8bit' | '10bit';
export type TranscodeAudioCodec = 'auto' | 'aac' | 'ac3' | 'eac3' | 'mp3' | 'lossless' | 'opus';
export type TranscodeAudioLayout = 'auto' | 'stereo' | '5.0' | '5.1' | 'optic';
export type TranscodeHardwareMode = 'auto' | 'gpu' | 'cpu';
export type HardwareAccelEngine = 'nvenc' | 'qsv' | 'amf' | 'vaapi' | 'cpu';

export interface AudioTrackInfo {
  audioIndex: number;
  streamIndex: number;
  codec: string;
  channels: number;
  channelLayout: string;
  language?: string;
  title?: string;
  label: string;
  bitrateKbps?: number;
  isDefault?: boolean;
}

export interface TranscodeCapabilities {
  ffmpegInstalled: boolean;
  ffprobeInstalled: boolean;
  activeEngine: HardwareAccelEngine;
  availableEngines: HardwareAccelEngine[];
  gpuDetected: boolean;
  gpuLabel: string;
  supportedContainers: string[];
  supportedVideoCodecs: string[];
  supportedAudioCodecs: string[];
  supportedResolutions: Array<{
    id: TranscodeQuality;
    label: string;
    detail: string;
  }>;
}

export interface TranscodeSettings {
  hardwareMode: TranscodeHardwareMode;
  preferredVideoCodec: TranscodeVideoCodec;
  preferredBitDepth?: TranscodeBitDepth;
  preferredAudioCodec: TranscodeAudioCodec;
  preferredAudioLayout?: TranscodeAudioLayout;
  maxQuality: 'original' | '4k' | '2k' | '1080p' | '720p' | '480p' | '328p';
  allowedVideoQualities?: VideoTranscodeQuality[];
  defaultClientQuality?: VideoTranscodeQuality | 'auto';
  enableAutoTranscodeForIncompatible: boolean;
}

export interface ClientPermissions {
  canWatchMedia: boolean;
  canAccessMusic: boolean;
  canDownloadOffline: boolean;
  canCastTv: boolean;
  canUseWatchParty: boolean;
  canManageProfiles: boolean;
  canChangeTranscode: boolean;
  canViewHistory: boolean;
  canSeeDiscover: boolean;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  status: 'active' | 'suspended';
  approvalStatus?: 'pending_approval' | 'approved';
  inviteCode?: string;
  inviteCodeId?: string;
  approvedByHost?: boolean;
  adminValidatedByOwner?: boolean;
  parentUserId?: string;
  householdIp?: string;
  householdLocked?: boolean;
  accessDaysLimit?: number | null;
  accessExpiresAt?: string | null;
  allowedCategories?: MediaCategory[] | null;
  allowedMediaIds?: string[] | null;
  permissions?: ClientPermissions | null;
  createdAt: string;
}

export interface AuthState {
  hasAdmin: boolean;
  canClaimOwnerAdmin?: boolean;
  clientIp?: string;
  requireAuthForMedia: boolean;
  allowSelfRegistration: boolean;
  requireInviteCode?: boolean;
  serverInstanceId?: string;
  user: PublicUser | null;
  refreshedToken?: string;
}

export interface AdminAnnouncement {
  id: string;
  message: string;
  targetUserIds: string[] | null;
  createdAt: number;
  expiresAt: number | null;
  createdBy: string;
  kind?: 'manual' | 'system-restart';
  restartAt?: number | null;
  countdownSeconds?: number;
}

export interface PendingServerRestart {
  id: string;
  reason: 'manual' | 'scheduled';
  startedAt: number;
  restartAt: number;
  leadSeconds: number;
  message: string;
}

export interface TunnelStatus {
  engine: 'tailscale' | 'cloudflared';
  installed: boolean;
  running: boolean;
  publicUrl: string;
  lastError: string;
  hasToken?: boolean;
  mode?: 'quick' | 'named';
  tailscaleInstalled?: boolean;
  tailscaleFunnelUrl?: string;
}

export interface MediaItem {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  category: MediaCategory;
  genre?: string;
  mediaKind: MediaKind;
  year: number;
  releaseDate?: string;
  yearVerified?: boolean;
  durationSec: number;
  resolution: string;
  codec: string;
  videoCodec?: string;
  audioCodec?: string;
  bitDepth?: number;
  audioTracks?: AudioTrackInfo[];
  container?: string;
  width?: number;
  height?: number;
  bitrateKbps?: number;
  isLosslessAudio?: boolean;
  sizeBytes: number;
  fileMtimeMs?: number;
  filename: string;
  sourcePath?: string;
  sourceFolderId?: string;
  sourceLabel?: string;
  originType?: 'host-folder' | 'upload' | 'url';
  posterUrl: string;
  backdropUrl?: string;
  metadataSource?: string;
  trailerUrl?: string;
  trailerMediaId?: string;
  seriesName?: string;
  collectionName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  artistName?: string;
  actors?: string[];
  createdAt: string;
  isSample: boolean;
  visibility: PrivacyVisibility;
}

export interface HostFolderEntry {
  id: string;
  path: string;
  label: string;
  defaultCategory: MediaCategory;
  visibility: PrivacyVisibility;
  addedAt: string;
  lastScanCount: number;
  existsOnHost: boolean;
}

export interface NetworkStatus {
  localhostUrl: string;
  lanUrls: string[];
  port: number;
  externalUrl: string;
  externalMode: 'none' | 'auto_tunnel' | 'reverse_proxy' | 'wireguard' | 'tailscale';
  tlsEnabled: boolean;
  serverName: string;
  hostOs: 'windows' | 'linux' | 'macos';
  activeStreams: number;
}

export interface PrivacyConfig {
  zeroTelemetry: boolean;
  disableHistory: boolean;
  stripExifMetadata: boolean;
  pinEnabled: boolean;
  hasPinConfigured: boolean;
  allowExternalAccess: boolean;
  requireAuthForMedia: boolean;
  allowSelfRegistration: boolean;
  requireInviteCode: boolean;
  allowOfflineDownloads: boolean;
}

export type SeasonalThemeShelfId =
  | 'seasonal::jour-du-souvenir'
  | 'seasonal::halloween'
  | 'seasonal::saint-valentin'
  | 'seasonal::temps-des-fetes';

export type SeasonalExclusionsMap = Record<string, string[]>;

export type SeasonalInclusionsMap = Record<string, string[]>;

export interface CastSessionState {
  code: string;
  receiversCount: number;
  deviceName?: string;
  deviceType?: string;
  mediaId: string | null;
  status: 'idle' | 'playing' | 'paused';
  positionSec: number;
  volume: number;
  muted: boolean;
  updatedAt: number;
  commandSeq?: number;
}

export interface WatchPartyParticipant {
  id: string;
  name: string;
  joinedAt: number;
}

export interface WatchPartyMessage {
  id: string;
  author: string;
  text: string;
  timestamp: number;
}

export interface WatchPartyState {
  roomCode: string;
  roomName: string;
  mediaId: string | null;
  autoPlayNextEpisode: boolean;
  createdBy: string;
  createdAt: number;
  status: 'playing' | 'paused';
  positionSec: number;
  playbackRate: number;
  updatedBy: string;
  updatedAt: number;
  playbackUpdatedAt?: number;
  participants: WatchPartyParticipant[];
  messages: WatchPartyMessage[];
}

export interface WatchPartyHistoryEntry {
  id: string;
  roomCode: string;
  roomName: string;
  createdBy: string;
  startedAt: number;
  endedAt: number | null;
  durationSec: number;
  autoPlayNextEpisode: boolean;
  mediaTitles: string[];
  participants: string[];
  status: 'active' | 'ended';
}

export interface AdminWatchPartyRoom extends WatchPartyState {
  durationSec: number;
  mediaTitle: string;
  mediaKind?: MediaKind;
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
}

export interface AdminWatchPartyOverview {
  activeRooms: AdminWatchPartyRoom[];
  history: WatchPartyHistoryEntry[];
}

export type ClientTarget =
  | 'windows-server'
  | 'windows'
  | 'android-apk'
  | 'firestick'
  | 'samsung-tv'
  | 'google-cast'
  | 'docker-server';

export interface ReleaseArtifactInfo {
  target: ClientTarget;
  version: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
  minRequirements: string;
  installFormat: string;
  compatibilityNotes: string[];
}

export interface FamilyProfile {
  id: string;
  ownerUserId: string;
  name: string;
  username?: string;
  avatarColor: string;
  avatarUrl?: string;
  isKids: boolean;
  hasPin?: boolean;
  linkedUsername?: string;
  linkedUserId?: string;
  createdByUserId?: string;
  householdIp?: string;
  allowedCategories?: MediaCategory[] | null;
  createdAt: string;
}

export interface WatchProgressEntry {
  mediaId: string;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
  clientUpdatedAt?: number;
  deviceId?: string;
  watched?: boolean;
  title?: string;
  posterUrl?: string;
  category?: MediaCategory;
  mediaKind?: MediaKind;
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  artistName?: string;
}

export interface WatchlistEntry {
  mediaId: string;
  seriesName?: string;
  addedAt: number;
  title?: string;
  posterUrl?: string;
  category?: MediaCategory;
  mediaKind?: MediaKind;
}

export interface FavoriteEntry {
  mediaId: string;
  seriesName?: string;
  addedAt: number;
  title?: string;
  posterUrl?: string;
  category?: MediaCategory;
  mediaKind?: MediaKind;
}

export interface LibraryNotification {
  id: string;
  title: string;
  body: string;
  mediaId: string;
  mediaName?: string;
  posterUrl?: string;
  createdAt: number;
  readAt: number | null;
}

export interface UserPlayerPreferences {
  videoQuality?: VideoTranscodeQuality;
  audioQuality?: 'original' | 'audio-lossless' | 'audio-aac' | 'audio-ac3' | 'audio-mp3';
  audioLayout?: TranscodeAudioLayout;
  bitDepthMode?: TranscodeBitDepth;
  preferredAudioLanguage?: string;
  audioTrackByMediaId?: Record<string, number>;
  audioTrackBySeries?: Record<string, number>;
  volume?: number;
  muted?: boolean;
  playbackRate?: number;
  updatedAt: number;
}

export interface UpdateAssetInfo {
  name: string;
  size: number;
  downloadUrl: string;
}

export interface UpdateStatus {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  githubRepo: string;
  githubReleaseUrl: string;
  assets: UpdateAssetInfo[];
  checkedAt: string;
  source: 'github' | 'local';
  hostAppDir?: string;
  hostPlatform?: string;
  canRemoteApply?: boolean;
}

export type InviteStatus = 'pending_use' | 'pending_approval' | 'approved' | 'revoked';

export interface HostInviteCode {
  id: string;
  code: string;
  serverInstanceId: string;
  serverName: string;
  label: string;
  status: InviteStatus;
  createdAt: string;
  expiresAt?: string;
  redeemedAt?: string;
  approvedAt?: string;
  userId?: string;
  username?: string;
  displayName?: string;
  accessDaysLimit?: number | null;
  allowedCategories?: MediaCategory[] | null;
}

export type DeviceType =
  | 'windows'
  | 'android'
  | 'firestick'
  | 'xbox'
  | 'tv'
  | 'ios'
  | 'macos'
  | 'linux'
  | 'web';

export interface UserDeviceInfo {
  id: string;
  userId: string;
  deviceName: string;
  deviceType: DeviceType;
  browserOrApp: string;
  osName: string;
  ipAddress: string;
  firstSeenAt: string;
  lastSeenAt: string;
  lastMediaTitle?: string;
  isOnline: boolean;
}

export interface LivePlaybackSession {
  sessionKey: string;
  userId: string;
  profileId: string;
  profileName: string;
  profileUsername?: string;
  deviceId: string;
  deviceName: string;
  deviceType: DeviceType;
  mediaId: string;
  mediaTitle: string;
  mediaKind: MediaKind;
  posterUrl?: string;
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  artistName?: string;
  positionSec: number;
  durationSec: number;
  status: 'playing' | 'paused';
  updatedAt: number;
}

export interface AdminHistoryEntry {
  profileId: string;
  profileName: string;
  profileUsername?: string;
  entry: WatchProgressEntry;
}

export interface AdminPlayOnUserOverview {
  user: PublicUser;
  inviteCode?: HostInviteCode | null;
  householdProfiles: FamilyProfile[];
  history: AdminHistoryEntry[];
  historyCount?: number;
  totalWatchSeconds: number;
  nowPlaying: LivePlaybackSession[];
  devices: UserDeviceInfo[];
}

export interface BandwidthSample {
  ts: number;
  downloadBytesPerSec: number;
  uploadBytesPerSec: number;
}

export interface ConnectedUserSummary {
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  deviceName: string;
  deviceType: DeviceType;
  lastSeenAt: number;
  isPlaying: boolean;
  currentMediaTitle?: string;
}

export interface AdminRamStats {
  totalBytes: number;
  installedBytes: number | null;
  usedBytes: number;
  freeBytes: number;
  usedPercent: number;
  processRssBytes: number;
  ddrType: string | null;
  speedMhz: number | null;
  moduleCount: number | null;
  moduleSizeSummary: string | null;
}

export interface AdminStorageDirectory {
  path: string;
  label: string;
  role: 'server-storage' | 'host-folder' | 'media-source';
  category?: MediaCategory;
  mediaCount?: number;
  exists: boolean;
}

export interface AdminStorageDisk {
  id: string;
  mountLabel: string;
  diskType: string;
  hardwareModel: string | null;
  filesystem: string | null;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usedPercent: number;
  freePercent: number;
  directories: AdminStorageDirectory[];
}

export interface AdminDashboardStats {
  startedAt: number;
  startedAtIso: string;
  uptimeSeconds: number;
  uptimeHours: number;
  downloadBytesPerSec: number;
  uploadBytesPerSec: number;
  peakDownloadBytesPerSec: number;
  peakUploadBytesPerSec: number;
  totalDownloadBytes: number;
  totalUploadBytes: number;
  connectedUsersCount: number;
  connectedUsers: ConnectedUserSummary[];
  activeStreams: number;
  totalRegisteredUsers: number;
  samples: BandwidthSample[];
  ram?: AdminRamStats;
  storageDisks?: AdminStorageDisk[];
}

export interface ScheduledTaskConfig {
  enabled: boolean;
  hour: number;
  minute: number;
  intervalMinutes: number;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  nextRunAt: string | null;
}

export interface SystemScheduleSettings {
  restartSchedule: ScheduledTaskConfig;
  catalogSyncSchedule: ScheduledTaskConfig;
  announceBeforeRestart: boolean;
  pendingRestart?: PendingServerRestart | null;
  serverTimeIso?: string;
  serverStartedAtIso?: string;
}

