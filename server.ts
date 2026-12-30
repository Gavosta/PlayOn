import 'dotenv/config';
import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import express, { type Request, type Response, type NextFunction } from 'express';
import {
  generateVAPIDKeys,
  sendNotification as sendWebPushNotification,
  setVapidDetails,
  type PushSubscription,
  type VapidKeys,
} from 'web-push';
import { parseByteRangeHeader } from './server/byteRange.ts';
import {
  isDlnaPlaybackAtCreditsServer,
  isStaleProgressUpdate,
  resolveDlnaPersistedPosition,
  resolveWatchedState,
  sanitizeProgressProfileId,
  shouldBypassStaleProgressCheck,
  shouldExpireDlnaSession,
  shouldOverwriteDlnaSessionPosition,
} from './server/progressSync.ts';
import {
  isExistingDirectory,
  isPathInsideDir,
  pruneMissingHostMedia,
} from './server/catalogPruning.ts';
import {
  invalidateLocalCoverCache,
  normalizeExternalImageUrl,
  resolveCoverFilePath,
  scheduleCoverCacheWarmup,
  serveExternalCover,
  serveLocalCover,
  warmSingleCoverThumb,
} from './server/coverCache.ts';
import {
  buildSourceMediaTags,
  buildSyncedSourceFilename,
  cleanupStalePlayonTempFiles,
  resolveUniqueTargetFilePath,
  updateSourceMediaMetadata,
  type SourceMetadataUpdate,
} from './server/sourceMediaMetadata.ts';
import {
  detectImageFormat,
  isCoverEmbeddingRecoverableError,
} from './server/imageUpload.ts';
import { getHostRamStats, getHostStorageDisks } from './server/hostMetrics.ts';
import { HOST_DRIVES_ROOT, listWindowsDriveRoots } from './server/hostFolderBrowser.ts';
import { isAllowedSysNestRequest as isAllowedSysNestRoute } from './server/sysNestPermissions.ts';
import {
  filterMusicPlaylistsByOwner,
  isMusicPlaylistOwnedBy,
  isPlaylistPendingSync,
  mergeStreamBridgePlaylists,
  prunePlaylistTombstones,
  recordPlaylistTombstone,
  type IncomingPlaylistDeletion,
  type IncomingStreamBridgePlaylist,
  type IncomingStreamBridgeTrackRef,
  type MusicPlaylistTombstone,
  type PlaylistSyncSummary,
  type StoredMusicPlaylist,
} from './server/musicPlaylists.ts';
import {
  generateStreamBridgeToken,
  getUserStreamBridgeSyncState,
  hashStreamBridgeToken,
  normalizeStreamBridgeStore,
  resolveStreamBridgeKeyEntry,
  revokeStreamBridgeKeyForUser,
  setUserStreamBridgeSyncState,
  upsertStreamBridgeKey,
  type StreamBridgeIntegrationStore,
  type StreamBridgeKeyEntry,
  type StreamBridgeSyncState,
} from './server/streamBridgeKeys.ts';
import { applyNativeWebViewCors } from './server/nativeCors.ts';
import {
  buildSeriesReleaseNotification,
  getContentFollowKey,
  getFavoriteSeriesKeys,
  shouldRemoveNotificationForWatchedMedia,
} from './src/utils/contentFollow.ts';
import {
  buildCastReceiverHtml,
  buildClientPackage,
  buildReleaseManifest,
  RELEASE_VERSION,
} from './server/packages.ts';
import {
  buildWindowsHostInstallScript,
  buildWindowsHostRestartLines,
  psFromUtf8Base64,
} from './server/hostLifecycle.ts';
import {
  compareReleaseSemver,
  extractVersionFromAssetName,
  fetchGitHubReleaseFromWebFallback,
  selectNewerReleasePayload,
  selectWindowsHostInstallerAsset,
  type GitHubReleasePayload,
} from './server/githubUpdates.ts';
import {
  castToDlnaRenderer,
  configureDlnaCastStorage,
  controlDlnaRenderer,
  discoverDlnaRenderers,
  getDlnaPlaybackStatus,
  getDlnaRendererInfo,
  getPrivateIpv4Interfaces,
  isRemoteClientIp,
  pinDlnaRenderer,
  probeDlnaHostWithDiagnostics,
  resolveAutoDlnaServerUrl,
  startPassiveSsdpListener,
  stopPassiveSsdpListener,
  unpinDlnaRenderer,
} from './server/dlnaCast.ts';
import {
  extractExplicitYearFromText,
  getActiveOpenMetadataSources,
  isTmdbConfigured,
  parseMediaFilename,
  parseMediaFromPath,
  searchMetadataCandidates,
  type MetadataCandidate,
  type MetadataSourcePreference,
} from './server/metadataLookup.ts';
import {
  AUDIO_EXTS,
  DEFAULT_TRANSCODE_SETTINGS,
  MEDIA_EXTS,
  VIDEO_EXTS,
  detectTranscodeCapabilities,
  getFfmpegBinaryPath,
  getFfprobeBinaryPath,
  needsBrowserTranscode,
  probeMediaFile,
  probeMediaFileAsync,
  serveHlsSegment,
  startOrServeHlsPlaylist,
  stopHlsSessionsForMedia,
  streamTranscodedMedia,
  touchHlsSessionsForMedia,
  type ClientStreamCapabilities,
  type ProbedMediaInfo,
} from './server/transcoder.ts';
import {
  decodeId3Genre,
  estimateAudioBitrateKbps,
  extractEmbeddedAudioCover,
  findSidecarAudioCover,
  readEmbeddedAudioTags,
} from './server/audioMetadata.ts';
import {
  DEFAULT_CATALOG_SYNC_SCHEDULE,
  DEFAULT_RESTART_SCHEDULE,
  RESTART_ANNOUNCEMENT_LEAD_MS,
  RESTART_ANNOUNCEMENT_LEAD_SECONDS,
  computeNextScheduledRunIso,
  sanitizeScheduledTaskConfig,
  shouldTriggerScheduledRestartLead,
} from './server/systemSchedules.ts';
import {
  deriveUsernameFromDisplayName,
  findAuthenticatedLoginUser,
} from './server/authLookup.ts';
import {
  deduplicateCatalogItems,
  deduplicateHostFolders,
  isAuxiliaryHostDirectoryName,
  isAuxiliaryHostMediaFilename,
  isAuxiliaryHostRelativePath,
  normalizeHostPathKey,
  resolveCanonicalHostPathKey,
} from './server/hostSyncDedup.ts';
import type {
  AdminDashboardStats,
  AdminHistoryEntry,
  AdminPlayOnUserOverview,
  AuthState,
  BandwidthSample,
  CastSessionState,
  ClientPermissions,
  ClientTarget,
  ConnectedUserSummary,
  DeviceType,
  FamilyProfile,
  HostFolderEntry,
  HostInviteCode,
  LivePlaybackSession,
  MediaCategory,
  MediaItem,
  MediaKind,
  NetworkStatus,
  PendingServerRestart,
  PrivacyConfig,
  PrivacyVisibility,
  PublicUser,
  ScheduledTaskConfig,
  TranscodeAudioCodec,
  TranscodeAudioLayout,
  TranscodeBitDepth,
  TranscodeHardwareMode,
  TranscodeQuality,
  TranscodeSettings,
  TranscodeVideoCodec,
  VideoTranscodeQuality,
  TunnelStatus,
  UpdateAssetInfo,
  UpdateStatus,
  AdminWatchPartyRoom,
  UserDeviceInfo,
  UserRole,
  WatchPartyHistoryEntry,
  WatchPartyParticipant,
  WatchPartyState,
  WatchProgressEntry,
} from './src/types/media.ts';
import {
  ALL_VIDEO_QUALITY_IDS,
  getVideoQualityPreset,
  isVideoTranscodeQuality,
  resolveServerStreamVideoQuality,
} from './src/utils/transcodePresets.ts';
import {
  extractDirectoryMediaContext,
  extractSeriesBaseName,
  formatGenreLabel,
  isAutomaticMetadataEnrichmentAllowed,
  isHostFolderItem,
  isKnownGenreSegment,
  isSeriesForMediaEdit,
  normalizeDirectoryToken,
  normalizeSeriesKey,
  sanitizeMusicGenreLabel,
} from './src/utils/mediaOrganization.ts';

const cliPortArg = (() => {
  const idx = process.argv.indexOf('--port');
  if (idx !== -1 && process.argv[idx + 1]) {
    const parsed = Number(process.argv[idx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
})();
const PORT = cliPortArg ?? Number(process.env.PLAYON_PORT || process.env.PORT || 3000);
const SERVER_MODULE_DIR = (() => {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return '';
  }
})();

const APP_ROOT = (() => {
  const candidates = [
    process.env.PLAYON_HOST_APP_DIR ? path.resolve(process.env.PLAYON_HOST_APP_DIR) : '',
    SERVER_MODULE_DIR,
    process.cwd(),
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      if (
        fs.existsSync(dir) &&
        (fs.existsSync(path.join(dir, 'dist', 'index.html')) ||
          fs.existsSync(path.join(dir, 'package.json')))
      ) {
        return dir;
      }
    } catch {
      // Ignore unreadable candidate
    }
  }
  if (process.env.PLAYON_HOST_APP_DIR && fs.existsSync(process.env.PLAYON_HOST_APP_DIR)) {
    return path.resolve(process.env.PLAYON_HOST_APP_DIR);
  }
  return SERVER_MODULE_DIR || process.cwd();
})();

function resolvePrebuiltDistDir(): string | null {
  const candidates = [
    path.resolve(APP_ROOT, 'dist'),
    ...(SERVER_MODULE_DIR ? [path.resolve(SERVER_MODULE_DIR, 'dist')] : []),
    path.resolve(process.cwd(), 'dist'),
    ...(process.platform === 'win32' && process.env.LOCALAPPDATA
      ? [path.resolve(process.env.LOCALAPPDATA, 'PlayOnHostAdmin', 'dist')]
      : []),
  ];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      if (fs.existsSync(path.join(candidate, 'index.html'))) {
        return candidate;
      }
    } catch {
      // Ignore unreadable candidate
    }
  }
  return null;
}

function sendMissingUiRecoveryPage(res: Response): void {
  res
    .status(503)
    .setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
    .setHeader('Pragma', 'no-cache')
    .setHeader('Expires', '0')
    .setHeader('Content-Type', 'text/html; charset=utf-8')
    .send(`<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PlayOn — Finalisation en cours</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #090b10; color: #f4f5f7; font-family: system-ui, -apple-system, Segoe UI, sans-serif; padding: 24px; }
    .card { max-width: 460px; width: 100%; background: #11151e; border: 1px solid #262c3a; border-radius: 16px; padding: 28px; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,0.5); }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: rgba(251,146,60,0.14); color: #fb923c; font-size: 12px; font-weight: 700; margin-bottom: 14px; }
    h1 { margin: 0 0 10px; font-size: 20px; }
    p { margin: 0 0 20px; color: #9aa3b2; font-size: 14px; line-height: 1.5; }
    button { background: #fb923c; color: #090b10; border: 0; border-radius: 10px; padding: 10px 18px; font-weight: 700; font-size: 14px; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">PlayOn Host Admin</div>
    <h1>Finalisation de la mise à jour…</h1>
    <p>Le serveur a redémarré et termine la préparation de l’interface web. Cette page se rechargera automatiquement dans quelques instants.</p>
    <button type="button" onclick="window.location.reload()">Recharger maintenant</button>
  </div>
  <script>setTimeout(function(){ window.location.reload(); }, 2500);</script>
</body>
</html>`);
}

function getWindowsPowerShellExe(): string {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const fullPath = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(fullPath) ? fullPath : 'powershell.exe';
}

function writePowerShellScript(filePath: string, lines: string[]): void {
  const body = lines.join('\r\n');
  fs.writeFileSync(filePath, `\uFEFF${body}`, 'utf8');
}

function signalWindowsHostManager(fileName = 'PlayOn-Host-Remote-Update.request'): void {
  const signalPath = path.join(os.tmpdir(), fileName);
  fs.writeFileSync(signalPath, `${process.pid}\n${Date.now()}`, 'utf8');
}

function clearWindowsHostManagerSignals(): void {
  for (const name of ['PlayOn-Host-Remote-Update.request', 'PlayOn-Host-Remote-Restart.request']) {
    try {
      const p = path.join(os.tmpdir(), name);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {
      // Ignore cleanup error
    }
  }
}

async function launchWindowsHostUpdateHelper(
  helperPath: string,
  readyPath: string,
  signalFileName = 'PlayOn-Host-Remote-Update.request'
): Promise<void> {
  const errorLogPath = path.join(os.tmpdir(), 'PlayOn-Host-Update-Error.log');
  const logFilePath = path.join(os.tmpdir(), 'PlayOn-Host-Update-Log.txt');
  try {
    if (fs.existsSync(readyPath)) fs.unlinkSync(readyPath);
  } catch {
    // Ignore cleanup error
  }
  try {
    if (fs.existsSync(errorLogPath)) fs.unlinkSync(errorLogPath);
  } catch {
    // Ignore cleanup error
  }
  const bootstrapScript = [
    '$ErrorActionPreference = "Stop"',
    `$Worker = ${psFromUtf8Base64(helperPath)}`,
    `$ReadyFile = ${psFromUtf8Base64(readyPath)}`,
    `$LogFile = ${psFromUtf8Base64(logFilePath)}`,
    `$ErrorLog = ${psFromUtf8Base64(errorLogPath)}`,
    'try {',
    '  if (-not (Test-Path -LiteralPath $Worker)) { throw "Script de mise a jour introuvable." }',
    '  $PowerShell = Join-Path $PSHOME "powershell.exe"',
    '  if (-not (Test-Path -LiteralPath $PowerShell)) { $PowerShell = "powershell.exe" }',
    '  $WorkerCmd = "& \'" + $Worker.Replace("\'", "\'\'") + "\'"',
    '  $WorkerEncoded = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($WorkerCmd))',
    '  $WorkerDir = [System.IO.Path]::GetDirectoryName($Worker)',
    '  $WorkerPid = 0',
    '  $LaunchMode = "start-process"',
    '  try {',
    '    $CmdLine = "`"$PowerShell`" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -EncodedCommand $WorkerEncoded"',
    '    $Startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly -ErrorAction SilentlyContinue',
    '    $CreateArgs = @{ CommandLine = $CmdLine; CurrentDirectory = $WorkerDir }',
    '    if ($Startup) { $CreateArgs["ProcessStartupInformation"] = $Startup }',
    '    $Created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments $CreateArgs -ErrorAction Stop',
    '    if ($Created -and $Created.ReturnValue -eq 0 -and $Created.ProcessId -gt 0) {',
    '      $WorkerPid = [int]$Created.ProcessId',
    '      $LaunchMode = "wmi"',
    '    }',
    '  } catch {',
    '    $WorkerPid = 0',
    '  }',
    '  if ($WorkerPid -le 0) {',
    '    $WorkerProcess = Start-Process -FilePath $PowerShell -ArgumentList @("-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-EncodedCommand", $WorkerEncoded) -WorkingDirectory $WorkerDir -WindowStyle Hidden -PassThru',
    '    if (-not $WorkerProcess) { throw "Impossible de demarrer le script d installation detache." }',
    '    $WorkerPid = [int]$WorkerProcess.Id',
    '  }',
    '  $Deadline = (Get-Date).AddSeconds(15)',
    '  while (-not (Test-Path -LiteralPath $ReadyFile) -and (Get-Date) -lt $Deadline) {',
    '    if ($WorkerPid -gt 0 -and -not (Get-Process -Id $WorkerPid -ErrorAction SilentlyContinue)) {',
    '      throw ("Le script d installation s est arrete avant de demarrer (PID " + $WorkerPid + ").")',
    '    }',
    '    Start-Sleep -Milliseconds 150',
    '  }',
    '  if (-not (Test-Path -LiteralPath $ReadyFile)) { throw "Le script d installation n a pas confirme son demarrage." }',
    '  "[$(Get-Date -Format o)] Script detache lance ($LaunchMode, PID $WorkerPid)." | Add-Content -LiteralPath $LogFile -Encoding UTF8',
    '} catch {',
    '  $_ | Out-String | Set-Content -LiteralPath $ErrorLog -Encoding UTF8',
    '  [Console]::Error.WriteLine($_)',
    '  exit 1',
    '}',
  ].join('\r\n');

  const encodedBootstrap = Buffer.from(bootstrapScript, 'utf16le').toString('base64');
  const psExe = getWindowsPowerShellExe();
  let stderrOutput = '';
  const bootstrap = spawn(
    psExe,
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedBootstrap],
    { detached: true, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }
  );
  bootstrap.stderr?.on('data', (chunk: Buffer) => {
    if (stderrOutput.length < 2000) stderrOutput += chunk.toString('utf8');
  });

  const readFailureDetail = (): string => {
    try {
      if (fs.existsSync(errorLogPath)) {
        const logged = fs.readFileSync(errorLogPath, 'utf8').replace(/^\uFEFF/, '').trim();
        if (logged) return logged.split(/\r?\n/)[0].slice(0, 220);
      }
    } catch {
      // Ignore
    }
    const cleanStderr = stderrOutput.trim();
    if (cleanStderr) return cleanStderr.split(/\r?\n/)[0].slice(0, 220);
    return '';
  };

  await new Promise<void>((resolve, reject) => {
    bootstrap.once('error', reject);
    bootstrap.once('exit', (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        const detail = readFailureDetail();
        reject(
          new Error(
            detail || `Le lanceur de mise à jour s’est arrêté (code ${code ?? signal ?? 'inconnu'}).`
          )
        );
      }
    });
  });

  const confirmDeadline = Date.now() + 1500;
  while (!fs.existsSync(readyPath) && Date.now() < confirmDeadline) {
    await new Promise((r) => setTimeout(r, 100));
  }

  if (!fs.existsSync(readyPath)) {
    const detail = readFailureDetail();
    throw new Error(detail || 'Le script d’installation Windows n’a pas confirmé son démarrage.');
  }
  signalWindowsHostManager(signalFileName);
  try {
    fs.unlinkSync(readyPath);
  } catch {
    // Ignore cleanup error
  }
}

function isDirWritable(dirPath: string): boolean {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

const STORAGE_ROOT = (() => {
  if (process.env.PLAYON_STORAGE_DIR) {
    return path.resolve(process.env.PLAYON_STORAGE_DIR);
  }
  const localStorageDir = path.resolve(APP_ROOT, 'media_storage');
  if (isDirWritable(localStorageDir)) {
    return localStorageDir;
  }
  const fallbackBase =
    process.env.LOCALAPPDATA || path.join(os.homedir(), '.playon');
  return path.resolve(fallbackBase, 'PlayOnHostAdmin', 'media_storage');
})();

const SAMPLES_DIR = path.resolve(STORAGE_ROOT, 'samples');
const UPLOADS_DIR = path.resolve(STORAGE_ROOT, 'uploads');
const COVERS_DIR = path.resolve(STORAGE_ROOT, 'covers');
const AVATARS_DIR = path.resolve(STORAGE_ROOT, 'avatars');
const TRAILERS_DIR = path.resolve(STORAGE_ROOT, 'trailers');
const CATALOG_PATH = path.resolve(STORAGE_ROOT, 'catalog.json');
const SETTINGS_PATH = path.resolve(STORAGE_ROOT, 'settings.json');
const FOLDERS_PATH = path.resolve(STORAGE_ROOT, 'host-folders.json');
const USERS_PATH = path.resolve(STORAGE_ROOT, 'users.json');
const FAMILY_PROFILES_PATH = path.resolve(STORAGE_ROOT, 'family-profiles.json');
const PROGRESS_PATH = path.resolve(STORAGE_ROOT, 'progress.json');
const WATCHLIST_PATH = path.resolve(STORAGE_ROOT, 'watchlist.json');
const FAVORITES_PATH = path.resolve(STORAGE_ROOT, 'favorites.json');
const INVITES_PATH = path.resolve(STORAGE_ROOT, 'host-invites.json');
const DEVICES_PATH = path.resolve(STORAGE_ROOT, 'user-devices.json');
const WATCH_STATS_PATH = path.resolve(STORAGE_ROOT, 'watch-stats.json');
const WATCH_PARTY_HISTORY_PATH = path.resolve(STORAGE_ROOT, 'watch-party-history.json');
const PUSH_VAPID_PATH = path.resolve(STORAGE_ROOT, 'push-vapid.json');
const PUSH_SUBSCRIPTIONS_PATH = path.resolve(STORAGE_ROOT, 'push-subscriptions.json');
const PUSH_FOLLOWS_PATH = path.resolve(STORAGE_ROOT, 'push-follows.json');
const NOTIFICATIONS_PATH = path.resolve(STORAGE_ROOT, 'notifications.json');
const ANNOUNCEMENTS_PATH = path.resolve(STORAGE_ROOT, 'announcements.json');
const STREAMBRIDGE_CONFIG_PATH = path.resolve(STORAGE_ROOT, 'streambridge-integration.json');
const STREAMBRIDGE_PLAYLISTS_PATH = path.resolve(STORAGE_ROOT, 'streambridge-playlists.json');
const STREAMBRIDGE_PLAYLIST_TOMBSTONES_PATH = path.resolve(
  STORAGE_ROOT,
  'streambridge-playlist-tombstones.json'
);
const STREAMBRIDGE_SYNC_STATE_PATH = path.resolve(STORAGE_ROOT, 'streambridge-sync-state.json');
const SYSNEST_CONFIG_PATH = path.resolve(STORAGE_ROOT, 'sysnest-integration.json');
const DIAGNOSTICS_PATH = path.resolve(STORAGE_ROOT, 'diagnostics.json');
const DLNA_ACTIVE_SESSIONS_PATH = path.resolve(STORAGE_ROOT, 'dlna-active-sessions.json');

interface ActiveDlnaSessionRecord {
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
  autoAdvance: boolean;
  queueMediaIds: string[];
  serverUrl?: string;
  userId?: string;
  profileId?: string;
  startedAt: number;
  updatedAt: number;
  hasPlayed?: boolean;
  maxObservedPosSec?: number;
  consecutiveIdleCount?: number;
  idleSince?: number;
  unreachableSince?: number;
  lastProgressSavedAt?: number;
  lastProgressSavedPosSec?: number;
  lastProgressWatchedMediaId?: string;
}

const activeDlnaSessions = new Map<string, ActiveDlnaSessionRecord>();
const advancingDlnaDevices = new Set<string>();
let dlnaWatcherTimer: NodeJS.Timeout | null = null;

function persistActiveDlnaSessions(): void {
  try {
    fs.mkdirSync(path.dirname(DLNA_ACTIVE_SESSIONS_PATH), { recursive: true });
    const records = Array.from(activeDlnaSessions.values());
    if (records.length === 0) {
      if (fs.existsSync(DLNA_ACTIVE_SESSIONS_PATH)) {
        fs.unlinkSync(DLNA_ACTIVE_SESSIONS_PATH);
      }
      return;
    }
    fs.writeFileSync(DLNA_ACTIVE_SESSIONS_PATH, JSON.stringify(records, null, 2), 'utf8');
  } catch {
    // Best-effort persistence
  }
}

function loadActiveDlnaSessions(): void {
  activeDlnaSessions.clear();
  try {
    if (!fs.existsSync(DLNA_ACTIVE_SESSIONS_PATH)) return;
    const raw = JSON.parse(
      fs.readFileSync(DLNA_ACTIVE_SESSIONS_PATH, 'utf8')
    ) as ActiveDlnaSessionRecord[];
    if (!Array.isArray(raw)) return;
    const now = Date.now();
    let prunedCount = 0;
    for (const item of raw) {
      if (
        item &&
        typeof item.deviceId === 'string' &&
        /^[a-f0-9]{24}$/.test(item.deviceId) &&
        typeof item.mediaId === 'string' &&
        item.mediaId
      ) {
        const normalized: ActiveDlnaSessionRecord = {
          ...item,
          protocol: item.protocol === 'lg-webos' ? 'lg-webos' : 'dlna',
          autoAdvance: Boolean(item.autoAdvance),
          queueMediaIds: Array.isArray(item.queueMediaIds)
            ? item.queueMediaIds.filter((id): id is string => typeof id === 'string' && Boolean(id))
            : [],
          positionSec: Number.isFinite(item.positionSec) ? Math.max(0, item.positionSec) : 0,
          durationSec: Number.isFinite(item.durationSec) ? Math.max(0, item.durationSec) : 0,
          consecutiveIdleCount: 0,
        };
        if (shouldExpireDlnaSession(normalized, now)) {
          prunedCount += 1;
          continue;
        }
        activeDlnaSessions.set(item.deviceId, normalized);
        pinDlnaRenderer(item.deviceId);
      }
    }
    if (prunedCount > 0) {
      persistActiveDlnaSessions();
    }
  } catch {
    // Ignore malformed active DLNA sessions file
  }
}

function formatServerEpisodeLabel(item: MediaItem): string {
  const s = item.seasonNumber && item.seasonNumber > 0 ? Math.trunc(item.seasonNumber) : 0;
  const e = item.episodeNumber && item.episodeNumber > 0 ? Math.trunc(item.episodeNumber) : 0;
  if (s && e) return `Saison ${s} · Épisode ${e}`;
  if (e) return `Épisode ${e}`;
  if (s) return `Saison ${s}`;
  return '';
}

function buildDlnaDisplayMeta(mediaItem: MediaItem): {
  title: string;
  subtitle?: string;
  coverUrl?: string;
} {
  const epLabel = formatServerEpisodeLabel(mediaItem);
  const title = mediaItem.seriesName ? mediaItem.seriesName : mediaItem.title;
  const subtitle = mediaItem.seriesName
    ? epLabel
      ? `${epLabel} · ${mediaItem.title}`
      : mediaItem.title
    : mediaItem.durationSec > 0
      ? `${Math.floor(mediaItem.durationSec / 60)} min`
      : undefined;
  const rawCover = mediaItem.posterUrl || mediaItem.backdropUrl || '';
  const coverUrl = rawCover || undefined;
  return { title, subtitle, coverUrl };
}

function buildServerContinuousQueueIds(mediaItem: MediaItem, catalog: MediaItem[]): string[] {
  if (mediaItem.seriesName) {
    const targetKey = mediaItem.seriesName.trim().toLowerCase();
    const episodes = catalog
      .filter(
        (item) =>
          item.mediaKind === 'video' &&
          item.seriesName &&
          item.seriesName.trim().toLowerCase() === targetKey
      )
      .sort((a, b) => {
        const sa = a.seasonNumber || 1;
        const sb = b.seasonNumber || 1;
        if (sa !== sb) return sa - sb;
        const ea = a.episodeNumber || 0;
        const eb = b.episodeNumber || 0;
        if (ea !== eb) return ea - eb;
        return a.title.localeCompare(b.title);
      });
    if (episodes.some((ep) => ep.id === mediaItem.id)) {
      return episodes.map((ep) => ep.id);
    }
  }
  if (mediaItem.collectionName) {
    const colKey = mediaItem.collectionName.trim().toLowerCase();
    const colItems = catalog
      .filter(
        (item) =>
          item.mediaKind === mediaItem.mediaKind &&
          item.collectionName &&
          item.collectionName.trim().toLowerCase() === colKey
      )
      .sort((a, b) => {
        const ya = a.year || 0;
        const yb = b.year || 0;
        if (ya !== yb) return ya - yb;
        return a.title.localeCompare(b.title);
      });
    if (colItems.length >= 2 && colItems.some((item) => item.id === mediaItem.id)) {
      return colItems.map((item) => item.id);
    }
  }
  return [mediaItem.id];
}

function resolveNextDlnaMediaId(
  record: ActiveDlnaSessionRecord,
  catalog: MediaItem[]
): string | null {
  const queue =
    record.queueMediaIds && record.queueMediaIds.length > 0
      ? record.queueMediaIds
      : (() => {
          const current = catalog.find((item) => item.id === record.mediaId);
          return current ? buildServerContinuousQueueIds(current, catalog) : [];
        })();
  const idx = queue.indexOf(record.mediaId);
  if (idx === -1 || idx + 1 >= queue.length) return null;
  for (let i = idx + 1; i < queue.length; i += 1) {
    const candidateId = queue[i];
    if (catalog.some((item) => item.id === candidateId && item.mediaKind === 'video')) {
      return candidateId;
    }
  }
  return null;
}

const DLNA_MIME_BY_EXT: Record<string, string> = {
  '.avi': 'video/x-msvideo',
  '.m4v': 'video/x-m4v',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.mp4': 'video/mp4',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.ts': 'video/mp2t',
  '.webm': 'video/webm',
  '.wmv': 'video/x-ms-wmv',
};

async function castMediaItemToDlnaInternal(options: {
  deviceId: string;
  mediaItem: MediaItem;
  requestedServerUrl?: string;
  requestHostHeader?: string;
  userId?: string;
  profileId?: string;
  positionSec?: number;
  status?: 'playing' | 'paused';
  deviceName?: string;
  subtitle?: string;
  coverUrl?: string;
  autoAdvance?: boolean;
  queueMediaIds?: string[];
}): Promise<{
  record: ActiveDlnaSessionRecord;
  seekApplied: boolean;
  positionSec: number;
}> {
  const serverUrl = resolveAutoDlnaServerUrl({
    requestedServerUrl: options.requestedServerUrl || '',
    deviceId: options.deviceId,
    lanUrls: getLanUrls(PORT),
    requestHostHeader: options.requestHostHeader || '',
    port: PORT,
  });
  const streamUrl = new URL(
    `/api/stream/${encodeURIComponent(options.mediaItem.id)}`,
    serverUrl
  );
  streamUrl.searchParams.set('dlna', '1');
  streamUrl.searchParams.set('direct', '1');
  const streamTicket = options.userId
    ? createMediaStreamTicket(options.mediaItem.id, options.userId)
    : '';
  if (streamTicket) {
    streamUrl.searchParams.set('ticket', streamTicket);
  }
  const rawPosition = Number(options.positionSec);
  const positionSec = Number.isFinite(rawPosition)
    ? Math.max(0, Math.min(rawPosition, options.mediaItem.durationSec || rawPosition))
    : 0;
  const status = options.status === 'paused' ? 'paused' : 'playing';
  const webosPlayerUrl = new URL('/tv-cast-player.html', serverUrl);
  webosPlayerUrl.searchParams.set('mediaId', options.mediaItem.id);
  if (streamTicket) webosPlayerUrl.searchParams.set('ticket', streamTicket);
  webosPlayerUrl.searchParams.set('title', options.mediaItem.title.slice(0, 140));
  if (positionSec > 0) webosPlayerUrl.searchParams.set('pos', String(Math.floor(positionSec)));
  if (status === 'paused') webosPlayerUrl.searchParams.set('status', 'paused');

  const castResult = await castToDlnaRenderer({
    deviceId: options.deviceId,
    mediaUrl: streamUrl.href,
    webosPlayerUrl: webosPlayerUrl.href,
    title: options.mediaItem.title,
    mimeType:
      DLNA_MIME_BY_EXT[path.extname(options.mediaItem.filename).toLowerCase()] || 'video/mp4',
    positionSec,
    status,
  });

  pinDlnaRenderer(options.deviceId);
  const rendererInfo = getDlnaRendererInfo(options.deviceId);
  const meta = buildDlnaDisplayMeta(options.mediaItem);
  const existing = activeDlnaSessions.get(options.deviceId);
  const sameOwnerExisting =
    existing && existing.userId === options.userId ? existing : undefined;
  const catalog = readCatalog();
  const nextQueueIds =
    Array.isArray(options.queueMediaIds) && options.queueMediaIds.length > 0
      ? options.queueMediaIds.filter(
          (id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)
        )
      : sameOwnerExisting?.queueMediaIds &&
          sameOwnerExisting.queueMediaIds.includes(options.mediaItem.id)
        ? sameOwnerExisting.queueMediaIds
        : buildServerContinuousQueueIds(options.mediaItem, catalog);

  const now = Date.now();
  const record: ActiveDlnaSessionRecord = {
    deviceId: options.deviceId,
    deviceName:
      (typeof options.deviceName === 'string' && options.deviceName.trim().slice(0, 80)) ||
      rendererInfo?.name ||
      sameOwnerExisting?.deviceName ||
      'Téléviseur DLNA',
    protocol: rendererInfo?.protocol || sameOwnerExisting?.protocol || 'dlna',
    mediaId: options.mediaItem.id,
    title: meta.title,
    subtitle:
      (typeof options.subtitle === 'string' && options.subtitle.trim().slice(0, 200)) ||
      meta.subtitle,
    coverUrl:
      (typeof options.coverUrl === 'string' && options.coverUrl.trim().slice(0, 500)) ||
      meta.coverUrl,
    status,
    positionSec: castResult.positionSec,
    durationSec: options.mediaItem.durationSec || 0,
    autoAdvance:
      typeof options.autoAdvance === 'boolean'
        ? options.autoAdvance
        : sameOwnerExisting?.autoAdvance ??
          Boolean(
            options.mediaItem.seriesName ||
              options.mediaItem.category === 'Séries' ||
              nextQueueIds.length > 1
          ),
    queueMediaIds: nextQueueIds,
    serverUrl,
    userId: options.userId,
    profileId: sanitizeProgressProfileId(options.profileId || sameOwnerExisting?.profileId),
    startedAt: sameOwnerExisting?.startedAt || now,
    updatedAt: now,
    hasPlayed: status === 'playing',
    maxObservedPosSec: castResult.positionSec,
    consecutiveIdleCount: 0,
    idleSince: undefined,
    unreachableSince: undefined,
    lastProgressSavedAt: 0,
    lastProgressSavedPosSec: -1,
    lastProgressWatchedMediaId: undefined,
  };
  activeDlnaSessions.set(options.deviceId, record);
  persistActiveDlnaSessions();

  return {
    record,
    seekApplied: castResult.seekApplied,
    positionSec: castResult.positionSec,
  };
}

function cleanupStalePlayOnInstallers(): void {
  const tmpDir = os.tmpdir();
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(tmpDir, { withFileTypes: true });
  } catch (error) {
    console.warn('[PlayOn] Could not inspect temporary installer files:', error);
    return;
  }

  const cutoff = Date.now() - 60 * 60 * 1000;
  const installerPattern = /^PlayOn-Host-Admin-Setup-\d+\.\d+\.\d+\.exe(?:\.part)?$/i;
  for (const entry of entries) {
    if (!entry.isFile() || !installerPattern.test(entry.name)) continue;
    const filePath = path.join(tmpDir, entry.name);
    try {
      if (fs.statSync(filePath).mtimeMs < cutoff) fs.unlinkSync(filePath);
    } catch (error) {
      console.warn(`[PlayOn] Could not clean temporary installer ${filePath}:`, error);
    }
  }
}

clearWindowsHostManagerSignals();
cleanupStalePlayOnInstallers();

fs.mkdirSync(SAMPLES_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(COVERS_DIR, { recursive: true });
fs.mkdirSync(AVATARS_DIR, { recursive: true });
fs.mkdirSync(TRAILERS_DIR, { recursive: true });

let catalogRevision = Date.now();
let onCatalogRevisionBump: ((version: number) => void) | null = null;
function bumpCatalogRevision(): number {
  catalogRevision = Math.max(Date.now(), catalogRevision + 1);
  onCatalogRevisionBump?.(catalogRevision);
  return catalogRevision;
}
let lastHostMediaPruneAt = 0;
const HOST_MEDIA_PRUNE_INTERVAL_MS = 120_000;

const SESSION_SIGNING_KEY = (() => {
  const fromEnv =
    process.env.PLAYON_SESSION_SECRET || process.env.LIBRESTREAM_SESSION_SECRET;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  const secretPath = path.resolve(STORAGE_ROOT, '.session-secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretPath, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
})();

const ALLOWED_CATEGORIES: MediaCategory[] = [
  'Film',
  'Séries',
  'Musique',
  'Documentaire',
  'Animation',
  'Podcast',
  'Personnel',
];

function detectHostOs(): 'windows' | 'linux' | 'macos' {
  const hostOs = process.env.PLAYON_HOST_OS || process.env.LIBRESTREAM_HOST_OS;
  if (hostOs === 'windows' || process.platform === 'win32') {
    return 'windows';
  }
  if (process.platform === 'darwin') return 'macos';
  return 'windows';
}

interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  status: 'active' | 'suspended';
  approvalStatus?: 'pending_approval' | 'approved';
  inviteCode?: string;
  inviteCodeId?: string;
  approvedByHost?: boolean;
  accessDaysLimit?: number | null;
  accessExpiresAt?: string | null;
  allowedCategories?: MediaCategory[] | null;
  allowedMediaIds?: string[] | null;
  permissions?: ClientPermissions | null;
  tokenVersion?: number;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

interface StoredSettings {
  serverInstanceId: string;
  serverName: string;
  externalUrl: string;
  externalMode: 'none' | 'auto_tunnel' | 'reverse_proxy' | 'wireguard' | 'tailscale';
  tlsEnabled: boolean;
  tunnelToken?: string;
  transcode: TranscodeSettings;
  privacy: {
    zeroTelemetry: boolean;
    disableHistory: boolean;
    stripExifMetadata: boolean;
    pinEnabled: boolean;
    allowExternalAccess: boolean;
    requireAuthForMedia: boolean;
    allowSelfRegistration: boolean;
    requireInviteCode: boolean;
    allowOfflineDownloads: boolean;
    pinSalt: string;
    pinHash: string;
  };
  systemSchedules: {
    restartSchedule: ScheduledTaskConfig;
    catalogSyncSchedule: ScheduledTaskConfig;
    announceBeforeRestart: boolean;
  };
  seasonalExclusions?: Record<string, string[]>;
  seasonalInclusions?: Record<string, string[]>;
}

const VALID_SEASONAL_THEME_IDS = new Set([
  'seasonal::jour-du-souvenir',
  'seasonal::halloween',
  'seasonal::saint-valentin',
  'seasonal::temps-des-fetes',
]);

function sanitizeSeasonalThemeIdMap(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return out;
  }
  for (const [themeId, ids] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_SEASONAL_THEME_IDS.has(themeId) || !Array.isArray(ids)) continue;
    const cleaned = Array.from(
      new Set(
        ids
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter((id) => /^[a-zA-Z0-9_-]{1,64}$/.test(id))
      )
    );
    if (cleaned.length > 0) {
      out[themeId] = cleaned;
    }
  }
  return out;
}

function sanitizeSeasonalExclusions(raw: unknown): Record<string, string[]> {
  return sanitizeSeasonalThemeIdMap(raw);
}

function sanitizeSeasonalInclusions(raw: unknown): Record<string, string[]> {
  return sanitizeSeasonalThemeIdMap(raw);
}

function extractValidatedMediaIds(body: Record<string, unknown>): string[] | null {
  const candidates: unknown[] = [];
  if (Array.isArray(body.mediaIds)) {
    candidates.push(...body.mediaIds);
  }
  if (typeof body.mediaId === 'string' && body.mediaId.trim()) {
    candidates.push(body.mediaId);
  }
  if (candidates.length === 0 || candidates.length > 500) {
    return null;
  }
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const entry of candidates) {
    if (typeof entry !== 'string') return null;
    const id = entry.trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return null;
    if (!seen.has(id)) {
      seen.add(id);
      cleaned.push(id);
    }
  }
  return cleaned.length > 0 ? cleaned : null;
}

const DEFAULT_SETTINGS: StoredSettings = {
  serverInstanceId: '',
  serverName: 'PlayOn Windows Host',
  externalUrl: '',
  externalMode: 'tailscale',
  tlsEnabled: true,
  tunnelToken: '',
  transcode: { ...DEFAULT_TRANSCODE_SETTINGS },
  privacy: {
    zeroTelemetry: true,
    disableHistory: false,
    stripExifMetadata: true,
    pinEnabled: false,
    allowExternalAccess: true,
    requireAuthForMedia: false,
    allowSelfRegistration: true,
    requireInviteCode: false,
    allowOfflineDownloads: false,
    pinSalt: '',
    pinHash: '',
  },
  systemSchedules: {
    restartSchedule: { ...DEFAULT_RESTART_SCHEDULE },
    catalogSyncSchedule: { ...DEFAULT_CATALOG_SYNC_SCHEDULE },
    announceBeforeRestart: true,
  },
  seasonalExclusions: {},
  seasonalInclusions: {},
};

function safeStatSize(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function buildInitialCatalog(): MediaItem[] {
  return [];
}

function findMatchingHostFolder(
  sourcePath: string | undefined,
  sourceFolderId: string | undefined,
  folders: HostFolderEntry[]
): HostFolderEntry | undefined {
  if (sourcePath) {
    const resolved = path.resolve(sourcePath);
    const byPath = folders
      .filter((f) => isPathInsideDir(resolved, f.path))
      .sort((a, b) => path.resolve(b.path).length - path.resolve(a.path).length)[0];
    if (byPath) return byPath;
  }
  if (sourceFolderId) {
    return folders.find((f) => f.id === sourceFolderId);
  }
  return undefined;
}

function resolveHostFolderClassification(
  item: Pick<
    MediaItem,
    | 'sourcePath'
    | 'sourceFolderId'
    | 'sourceLabel'
    | 'category'
    | 'genre'
    | 'mediaKind'
    | 'title'
    | 'seriesName'
    | 'artistName'
    | 'collectionName'
    | 'filename'
    | 'seasonNumber'
    | 'episodeNumber'
  >,
  folders: HostFolderEntry[]
): { category: MediaCategory; genre: string | undefined } {
  const isAudio = item.mediaKind === 'audio';
  if (!item.sourcePath) {
    const fallbackFolder = findMatchingHostFolder(undefined, item.sourceFolderId, folders);
    const cleanedAudioGenre = isAudio
      ? sanitizeMusicGenreLabel(decodeId3Genre(item.genre), item)
      : undefined;
    return {
      category: fallbackFolder?.defaultCategory || item.category,
      genre: isAudio ? cleanedAudioGenre || undefined : undefined,
    };
  }
  const resolvedFile = path.resolve(item.sourcePath);
  const matchedFolder = findMatchingHostFolder(resolvedFile, item.sourceFolderId, folders);
  if (matchedFolder) {
    const resolvedRoot = path.resolve(matchedFolder.path);
    const parsed = parseMediaFromPath(
      resolvedFile,
      resolvedRoot,
      matchedFolder.defaultCategory,
      item.mediaKind || 'video',
      item.seasonNumber || item.episodeNumber ? 2 : 1
    );
    const dirCtx = extractDirectoryMediaContext({
      sourcePath: resolvedFile,
      rootFolderPath: resolvedRoot,
      sourceLabel: matchedFolder.label || item.sourceLabel,
      title: item.title,
      seriesName: item.seriesName,
      filename: item.filename,
      mediaKind: item.mediaKind,
    });
    if (isAudio) {
      const preservedAudioGenre = sanitizeMusicGenreLabel(decodeId3Genre(item.genre), {
        sourceLabel: matchedFolder.label || item.sourceLabel,
        artistName: item.artistName,
        collectionName: item.collectionName,
      });
      const folderMusicGenre = sanitizeMusicGenreLabel(dirCtx.genre || parsed.detectedGenre, {
        sourceLabel: matchedFolder.label || item.sourceLabel,
        artistName: item.artistName,
        collectionName: item.collectionName,
      });
      return {
        category: parsed.detectedCategory || matchedFolder.defaultCategory,
        genre: preservedAudioGenre || folderMusicGenre || undefined,
      };
    }
    return {
      category: parsed.detectedCategory || matchedFolder.defaultCategory,
      genre: dirCtx.genre || parsed.detectedGenre || undefined,
    };
  }
  const dirCtx = extractDirectoryMediaContext({
    sourcePath: resolvedFile,
    sourceLabel: item.sourceLabel,
    title: item.title,
    seriesName: item.seriesName,
    filename: item.filename,
    mediaKind: item.mediaKind,
  });
  if (isAudio) {
    const preservedAudioGenre = sanitizeMusicGenreLabel(decodeId3Genre(item.genre), item);
    const folderMusicGenre = sanitizeMusicGenreLabel(dirCtx.genre, item);
    return {
      category: dirCtx.categoryFromPath || item.category,
      genre: preservedAudioGenre || folderMusicGenre || undefined,
    };
  }
  return {
    category: dirCtx.categoryFromPath || item.category,
    genre: dirCtx.genre || undefined,
  };
}

let catalogCache: { mtimeMs: number; size: number; items: MediaItem[] } | null = null;

function readCatalog(): MediaItem[] {
  try {
    if (!fs.existsSync(CATALOG_PATH)) {
      fs.writeFileSync(CATALOG_PATH, '[]', 'utf8');
      const emptyStat = fs.statSync(CATALOG_PATH);
      catalogCache = { mtimeMs: emptyStat.mtimeMs, size: emptyStat.size, items: [] };
      return [];
    }
    const stat = fs.statSync(CATALOG_PATH);
    if (catalogCache && catalogCache.mtimeMs === stat.mtimeMs && catalogCache.size === stat.size) {
      return catalogCache.items.map((item) => ({ ...item }));
    }
    const raw = fs.readFileSync(CATALOG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as MediaItem[];
    if (!Array.isArray(parsed)) return [];
    const hostFolders = readHostFolders();
    let modified = false;
    const cleaned = parsed
      .filter((item) => {
        const isLegacyDemo =
          item.isSample === true ||
          (typeof item.posterUrl === 'string' &&
            item.posterUrl.startsWith('/src/assets/images/'));
        if (isLegacyDemo) {
          modified = true;
          return false;
        }
        return true;
      })
      .map((item) => {
        const originType: MediaItem['originType'] =
          item.originType || (item.sourcePath ? 'host-folder' : 'upload');
        const isHost = isHostFolderItem({ ...item, originType });
        const matchedFolder = isHost
          ? findMatchingHostFolder(item.sourcePath, item.sourceFolderId, hostFolders)
          : undefined;
        const sourceFolderId = matchedFolder?.id || item.sourceFolderId;
        const sourceLabel =
          matchedFolder?.label ||
          item.sourceLabel ||
          (item.sourcePath
            ? path.basename(path.dirname(item.sourcePath)) || 'Dossier hôte'
            : 'Import manuel');
        if (sourceFolderId !== item.sourceFolderId || sourceLabel !== item.sourceLabel) {
          modified = true;
        }
        let nextCategory = item.category;
        let nextGenre: string | undefined = item.genre;
        if (isHost) {
          const hostClass = resolveHostFolderClassification(
            { ...item, sourceFolderId, sourceLabel },
            hostFolders
          );
          if (hostClass.category !== item.category || (hostClass.genre || undefined) !== (item.genre || undefined)) {
            modified = true;
          }
          nextCategory = hostClass.category;
          nextGenre = hostClass.genre;
        } else if (item.mediaKind === 'audio' || item.category === 'Musique') {
          const cleaned = sanitizeMusicGenreLabel(decodeId3Genre(item.genre), {
            sourceLabel,
            artistName: item.artistName,
            collectionName: item.collectionName,
          });
          nextGenre =
            cleaned ||
            (item.sourcePath
              ? sanitizeMusicGenreLabel(
                  extractDirectoryMediaContext({
                    sourcePath: item.sourcePath,
                    sourceLabel,
                    title: item.title,
                    seriesName: item.seriesName,
                    filename: item.filename,
                    mediaKind: 'audio',
                  }).genre,
                  {
                    sourceLabel,
                    artistName: item.artistName,
                    collectionName: item.collectionName,
                  }
                )
              : '') ||
            undefined;
          if ((nextGenre || undefined) !== (item.genre || undefined)) {
            modified = true;
          }
        } else {
          nextGenre =
            !item.genre && item.sourcePath
              ? extractDirectoryMediaContext({
                  sourcePath: item.sourcePath,
                  sourceLabel,
                  title: item.title,
                  seriesName: item.seriesName,
                  filename: item.filename,
                  mediaKind: item.mediaKind,
                }).genre
              : item.genre;
        }
        const normalizedPoster = item.posterUrl
          ? normalizeExternalImageUrl(item.posterUrl)
          : item.posterUrl;
        const normalizedBackdrop = item.backdropUrl
          ? normalizeExternalImageUrl(item.backdropUrl)
          : item.backdropUrl;
        if (normalizedPoster !== item.posterUrl || normalizedBackdrop !== item.backdropUrl) {
          modified = true;
        }
        return {
          ...item,
          posterUrl: normalizedPoster,
          backdropUrl: normalizedBackdrop,
          category: nextCategory,
          genre: nextGenre || undefined,
          mediaKind: item.mediaKind || 'video',
          originType,
          sourceFolderId,
          sourceLabel,
        };
      });
    const dedupedCatalog = deduplicateCatalogItems(cleaned, (item) => {
      if (item.sourcePath) {
        return normalizeHostPathKey(item.sourcePath);
      }
      if (
        !item.isSample &&
        item.originType === 'upload' &&
        item.filename &&
        !path.isAbsolute(item.filename)
      ) {
        const candidate = path.resolve(UPLOADS_DIR, item.filename);
        if (isPathInsideDir(candidate, UPLOADS_DIR) && candidate !== path.resolve(UPLOADS_DIR)) {
          return normalizeHostPathKey(candidate);
        }
      }
      return '';
    });
    const finalCatalog = dedupedCatalog.items;
    if (dedupedCatalog.removedCount > 0) {
      modified = true;
    }
    if (modified) {
      fs.writeFileSync(CATALOG_PATH, JSON.stringify(finalCatalog, null, 2), 'utf8');
    }
    const postStat = modified ? fs.statSync(CATALOG_PATH) : stat;
    catalogCache = { mtimeMs: postStat.mtimeMs, size: postStat.size, items: finalCatalog };
    return finalCatalog.map((item) => ({ ...item }));
  } catch {
    return [];
  }
}

interface StoredPushSubscription {
  subscription: PushSubscription;
  ownerUserId: string;
  profileId: string;
  updatedAt: number;
}

interface StoredLibraryNotification {
  id: string;
  title: string;
  body: string;
  mediaId: string;
  mediaName?: string;
  posterUrl?: string;
  createdAt: number;
  readAt: number | null;
}

interface StoredAnnouncement {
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

type StreamBridgePlaylist = StoredMusicPlaylist;

function readJsonStore<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStoreAtomic(filePath: string, value: unknown, options?: { mode?: number }): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(value), {
    encoding: 'utf8',
    ...(options?.mode !== undefined ? { mode: options.mode } : {}),
  });
  fs.renameSync(tmpPath, filePath);
}

interface DiagnosticLogEntry {
  id: string;
  timestamp: number;
  username: string;
  userId: string;
  platform: string;
  appVersion: string;
  kind: 'runtime-error' | 'unhandled-rejection' | 'server-error';
  message: string;
  stack?: string;
  route?: string;
}

const DIAGNOSTIC_QUIET_RETENTION_MS = 24 * 60 * 60 * 1000;
const MAX_DIAGNOSTIC_ENTRIES = 500;
const diagnosticReportAttempts = new Map<string, number[]>();

function readDiagnosticEntries(): DiagnosticLogEntry[] {
  const entries = readJsonStore<DiagnosticLogEntry[]>(DIAGNOSTICS_PATH, []);
  return Array.isArray(entries) ? entries : [];
}

function writeDiagnosticEntries(entries: DiagnosticLogEntry[]): void {
  fs.writeFileSync(
    DIAGNOSTICS_PATH,
    JSON.stringify(entries.slice(-MAX_DIAGNOSTIC_ENTRIES), null, 2),
    'utf8'
  );
}

function sanitizeDiagnosticText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/https?:\/\/[^\s)]+/gi, (url) => url.split(/[?#]/, 1)[0])
    .replace(/(token|password|authorization|secret)(\s*[:=]\s*)[^\s,;]+/gi, '$1$2[redacted]')
    .trim()
    .slice(0, maxLength);
}

function purgeDiagnosticEntriesIfQuiet(now = Date.now()): DiagnosticLogEntry[] {
  const entries = readDiagnosticEntries();
  const lastIncidentAt = entries.reduce((latest, entry) => Math.max(latest, entry.timestamp), 0);
  if (lastIncidentAt > 0 && now - lastIncidentAt >= DIAGNOSTIC_QUIET_RETENTION_MS) {
    writeDiagnosticEntries([]);
    return [];
  }
  return entries;
}

function appendDiagnosticEntry(entry: DiagnosticLogEntry): void {
  const entries = purgeDiagnosticEntriesIfQuiet();
  entries.push(entry);
  writeDiagnosticEntries(entries);
}

function allowDiagnosticReport(userId: string, now = Date.now()): boolean {
  const oneHourAgo = now - 60 * 60 * 1000;
  const recentAttempts = (diagnosticReportAttempts.get(userId) || []).filter(
    (timestamp) => timestamp > oneHourAgo
  );
  if (recentAttempts.length >= 20) {
    diagnosticReportAttempts.set(userId, recentAttempts);
    return false;
  }
  recentAttempts.push(now);
  diagnosticReportAttempts.set(userId, recentAttempts);
  return true;
}

function notificationBucketKey(ownerUserId: string, profileId: string): string {
  return `${ownerUserId}:${profileId}`;
}

let cachedVapidKeys: VapidKeys | null = null;
function getVapidKeys(): VapidKeys {
  if (cachedVapidKeys) return cachedVapidKeys;
  if (fs.existsSync(PUSH_VAPID_PATH)) {
    const stored = readJsonStore<VapidKeys | null>(PUSH_VAPID_PATH, null);
    if (!stored?.publicKey || !stored.privateKey) {
      throw new Error('Les clés VAPID de notification sont invalides.');
    }
    cachedVapidKeys = stored;
  } else {
    cachedVapidKeys = generateVAPIDKeys();
    fs.writeFileSync(PUSH_VAPID_PATH, JSON.stringify(cachedVapidKeys), {
      encoding: 'utf8',
      mode: 0o600,
    });
  }
  setVapidDetails('mailto:notifications@playon.app', cachedVapidKeys.publicKey, cachedVapidKeys.privateKey);
  return cachedVapidKeys;
}

function readNonSeriesFollows(): Record<string, string[]> {
  const raw = readJsonStore<Record<string, string[]>>(PUSH_FOLLOWS_PATH, {});
  const cleaned: Record<string, string[]> = {};
  let changed = false;
  for (const [bucketKey, keys] of Object.entries(raw)) {
    const filtered = Array.isArray(keys) ? keys.filter((key) => !key.startsWith('series:')) : [];
    if (filtered.length !== (Array.isArray(keys) ? keys.length : 0)) changed = true;
    if (filtered.length > 0) cleaned[bucketKey] = filtered;
  }
  if (changed) {
    try {
      fs.writeFileSync(PUSH_FOLLOWS_PATH, JSON.stringify(cleaned), 'utf8');
    } catch {
      // Ignore cleanup write error
    }
  }
  return cleaned;
}

function getComputedFollowedKeysForBucket(bucketKey: string, catalogItems: MediaItem[]): string[] {
  const favoritesStore = readFavoritesStore();
  const nonSeriesFollows = readNonSeriesFollows();
  const catalogById = new Map(catalogItems.map((item) => [item.id, item]));
  const combined = new Set<string>(nonSeriesFollows[bucketKey] || []);
  for (const key of getFavoriteSeriesKeys(favoritesStore[bucketKey] || [], catalogById)) {
    combined.add(key);
  }
  return [...combined].sort();
}

function isServerProgressEntryCompleted(
  entry: WatchProgressEntry | undefined,
  mediaItem?: MediaItem
): boolean {
  if (!entry) return false;
  if (entry.watched === true) return true;
  if (entry.watched === false) return false;
  const dur = mediaItem?.durationSec || entry.durationSec || 0;
  return isDlnaPlaybackAtCreditsServer(entry.positionSec || 0, dur, mediaItem || entry);
}

function pruneWatchedNotificationsForBucket(
  bucketKey: string,
  watchedMediaIds: string[],
  catalogItems?: MediaItem[]
): StoredLibraryNotification[] {
  const notifications = readJsonStore<Record<string, StoredLibraryNotification[]>>(
    NOTIFICATIONS_PATH,
    {}
  );
  const current = notifications[bucketKey] || [];
  if (current.length === 0 || watchedMediaIds.length === 0) return current;
  const catalogById = new Map((catalogItems || readCatalog()).map((item) => [item.id, item]));
  const remaining = current.filter(
    (notification) =>
      !watchedMediaIds.some((mediaId) =>
        shouldRemoveNotificationForWatchedMedia(notification, mediaId, catalogById)
      )
  );
  if (remaining.length !== current.length) {
    notifications[bucketKey] = remaining;
    fs.writeFileSync(NOTIFICATIONS_PATH, JSON.stringify(notifications), 'utf8');
  }
  return remaining;
}

async function dispatchCatalogNotifications(
  newItems: MediaItem[],
  previousItems: MediaItem[] = []
): Promise<void> {
  if (newItems.length === 0) return;
  const nonSeriesFollows = readNonSeriesFollows();
  const favoritesStore = readFavoritesStore();
  const storedSubscriptions = readJsonStore<StoredPushSubscription[]>(PUSH_SUBSCRIPTIONS_PATH, []);
  const notifications = readJsonStore<Record<string, StoredLibraryNotification[]>>(NOTIFICATIONS_PATH, {});
  const deliveryJobs: Array<Promise<void>> = [];
  let notificationsChanged = false;

  const catalogById = new Map<string, MediaItem>();
  const existingSeasonsBySeries = new Map<string, Set<number>>();
  for (const existing of previousItems) {
    catalogById.set(existing.id, existing);
    const key = getContentFollowKey(existing);
    if (key?.startsWith('series:') && typeof existing.seasonNumber === 'number' && existing.seasonNumber > 0) {
      let seasons = existingSeasonsBySeries.get(key);
      if (!seasons) {
        seasons = new Set<number>();
        existingSeasonsBySeries.set(key, seasons);
      }
      seasons.add(Math.trunc(existing.seasonNumber));
    }
  }
  for (const item of newItems) {
    catalogById.set(item.id, item);
  }

  const favoriteSeriesByBucket = new Map<string, Set<string>>();
  for (const [bucketKey, favList] of Object.entries(favoritesStore)) {
    if (!Array.isArray(favList) || favList.length === 0) continue;
    const keys = getFavoriteSeriesKeys(favList, catalogById);
    if (keys.size > 0) favoriteSeriesByBucket.set(bucketKey, keys);
  }

  const notifiedNewSeasonsInBatch = new Set<string>();

  for (const item of newItems) {
    const followKey = getContentFollowKey(item);
    if (!followKey) continue;

    const isSeries = followKey.startsWith('series:');
    const targetBuckets: string[] = [];
    let notifTitle = 'Une suite est disponible';
    let notifBody = item.title;
    let displayMediaName = item.title;
    let notifTag = `playon-${followKey}`;

    if (isSeries) {
      for (const [bucketKey, seriesKeys] of favoriteSeriesByBucket.entries()) {
        if (seriesKeys.has(followKey)) targetBuckets.push(bucketKey);
      }
      if (targetBuckets.length === 0) continue;

      const seasonNum =
        typeof item.seasonNumber === 'number' && Number.isFinite(item.seasonNumber) && item.seasonNumber > 0
          ? Math.trunc(item.seasonNumber)
          : undefined;
      const existingSeasons = existingSeasonsBySeries.get(followKey);
      const isNewSeason =
        seasonNum !== undefined &&
        existingSeasons !== undefined &&
        existingSeasons.size > 0 &&
        !existingSeasons.has(seasonNum);

      if (isNewSeason && seasonNum !== undefined) {
        const batchSeasonKey = `${followKey}:s${seasonNum}`;
        if (notifiedNewSeasonsInBatch.has(batchSeasonKey)) {
          continue;
        }
        notifiedNewSeasonsInBatch.add(batchSeasonKey);
        notifTag = `playon-${followKey}-s${seasonNum}`;
      }

      const content = buildSeriesReleaseNotification(item, isNewSeason);
      notifTitle = content.title;
      notifBody = content.body;
      displayMediaName = content.mediaName;
    } else {
      for (const [bucketKey, followedKeys] of Object.entries(nonSeriesFollows)) {
        if (followedKeys.includes(followKey)) targetBuckets.push(bucketKey);
      }
      if (targetBuckets.length === 0) continue;
    }

    for (const bucketKey of targetBuckets) {
      const [ownerUserId, profileId] = bucketKey.split(':');
      if (!ownerUserId || !profileId) continue;
      const notification: StoredLibraryNotification = {
        id: crypto.randomUUID(),
        title: notifTitle,
        body: notifBody,
        mediaId: item.id,
        mediaName: displayMediaName,
        posterUrl: item.posterUrl || item.backdropUrl || undefined,
        createdAt: Date.now(),
        readAt: null,
      };
      notifications[bucketKey] = [notification, ...(notifications[bucketKey] || [])].slice(0, 100);
      notificationsChanged = true;

      for (const stored of storedSubscriptions) {
        if (stored.ownerUserId !== ownerUserId || stored.profileId !== profileId) continue;
        deliveryJobs.push(
          sendWebPushNotification(
            stored.subscription,
            JSON.stringify({
              id: notification.id,
              title: notification.title,
              body: notification.body,
              url: `/?notifications=1&media=${encodeURIComponent(item.id)}`,
              tag: notifTag,
            })
          )
            .then(() => undefined)
            .catch((error: unknown) => {
              const statusCode =
                error && typeof error === 'object' && 'statusCode' in error
                  ? Number((error as { statusCode?: number }).statusCode)
                  : 0;
              if (statusCode === 404 || statusCode === 410) {
                const index = storedSubscriptions.indexOf(stored);
                if (index >= 0) storedSubscriptions.splice(index, 1);
                fs.writeFileSync(PUSH_SUBSCRIPTIONS_PATH, JSON.stringify(storedSubscriptions), 'utf8');
                return;
              }
              console.error('[Notifications] Push delivery failed:', error);
            })
        );
      }
    }
  }

  if (notificationsChanged) {
    fs.writeFileSync(NOTIFICATIONS_PATH, JSON.stringify(notifications), 'utf8');
  }
  await Promise.all(deliveryJobs);
}

function writeCatalog(
  items: MediaItem[],
  opts?: { skipWarmup?: boolean; warmCoverUrls?: string[]; silentRevision?: boolean }
): void {
  const previousItems = catalogCache
    ? catalogCache.items.map((item) => ({ ...item }))
    : fs.existsSync(CATALOG_PATH)
      ? readCatalog()
      : [];
  const previousIds = new Set(previousItems.map((item) => item.id));
  fs.writeFileSync(CATALOG_PATH, JSON.stringify(items), 'utf8');
  try {
    const stat = fs.statSync(CATALOG_PATH);
    catalogCache = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      items: items.map((item) => ({ ...item })),
    };
  } catch {
    catalogCache = null;
  }
  const newItems = items.filter((item) => !previousIds.has(item.id));
  if (newItems.length > 0) {
    void dispatchCatalogNotifications(newItems, previousItems).catch((error: unknown) => {
      console.error('[Notifications] Unable to create library notifications:', error);
    });
  }
  if (!opts?.silentRevision) bumpCatalogRevision();
  if (opts?.warmCoverUrls && opts.warmCoverUrls.length > 0) {
    const seen = new Set<string>();
    for (const rawUrl of opts.warmCoverUrls) {
      const clean = rawUrl.trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      void warmSingleCoverThumb(COVERS_DIR, clean).catch(() => {});
    }
  } else if (!opts?.skipWarmup) {
    scheduleCoverCacheWarmup(COVERS_DIR, items);
  }
}

function readHostFolders(): HostFolderEntry[] {
  try {
    if (!fs.existsSync(FOLDERS_PATH)) {
      fs.writeFileSync(FOLDERS_PATH, '[]', 'utf8');
      return [];
    }
    const parsed = JSON.parse(fs.readFileSync(FOLDERS_PATH, 'utf8')) as HostFolderEntry[];
    if (!Array.isArray(parsed)) return [];
    let modified = false;
    const filtered = parsed
      .filter((entry) => {
        if (entry.id === 'win-samples' || entry.id === 'win-films-preset') {
          modified = true;
          return false;
        }
        return true;
      })
      .map((entry) => ({
        ...entry,
        existsOnHost: fs.existsSync(entry.path),
      }));
    const dedupedFolders = deduplicateHostFolders(filtered);
    if (dedupedFolders.removedCount > 0) {
      modified = true;
    }
    if (modified) {
      fs.writeFileSync(
        FOLDERS_PATH,
        JSON.stringify(dedupedFolders.folders, null, 2),
        'utf8'
      );
    }
    return dedupedFolders.folders;
  } catch {
    return [];
  }
}

function writeHostFolders(folders: HostFolderEntry[]): void {
  bumpCatalogRevision();
  fs.writeFileSync(FOLDERS_PATH, JSON.stringify(folders, null, 2), 'utf8');
}

let settingsCache: { mtimeMs: number; size: number; data: StoredSettings } | null = null;
let usersCache: { mtimeMs: number; size: number; items: StoredUser[] } | null = null;

function readSettings(): StoredSettings {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) {
      const seeded: StoredSettings = {
        ...structuredClone(DEFAULT_SETTINGS),
        serverInstanceId: `srv-${crypto.randomBytes(6).toString('hex')}`,
      };
      fs.writeFileSync(SETTINGS_PATH, JSON.stringify(seeded, null, 2), 'utf8');
      settingsCache = null;
      return seeded;
    }
    const stat = fs.statSync(SETTINGS_PATH);
    if (settingsCache && settingsCache.mtimeMs === stat.mtimeMs && settingsCache.size === stat.size) {
      return settingsCache.data;
    }
    const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')) as Partial<StoredSettings>;
    const merged: StoredSettings = {
      ...DEFAULT_SETTINGS,
      ...raw,
      serverInstanceId:
        typeof raw.serverInstanceId === 'string' && raw.serverInstanceId.trim()
          ? raw.serverInstanceId.trim()
          : `srv-${crypto.randomBytes(6).toString('hex')}`,
      transcode: {
        ...DEFAULT_TRANSCODE_SETTINGS,
        ...(raw.transcode || {}),
      },
      privacy: {
        ...DEFAULT_SETTINGS.privacy,
        ...(raw.privacy || {}),
      },
      systemSchedules: {
        restartSchedule: {
          ...DEFAULT_RESTART_SCHEDULE,
          ...(raw.systemSchedules?.restartSchedule || {}),
        },
        catalogSyncSchedule: {
          ...DEFAULT_CATALOG_SYNC_SCHEDULE,
          ...(raw.systemSchedules?.catalogSyncSchedule || {}),
        },
        announceBeforeRestart:
          typeof raw.systemSchedules?.announceBeforeRestart === 'boolean'
            ? raw.systemSchedules.announceBeforeRestart
            : true,
      },
      seasonalExclusions: sanitizeSeasonalExclusions(raw.seasonalExclusions),
      seasonalInclusions: sanitizeSeasonalInclusions(raw.seasonalInclusions),
    };
    const shouldMigrateFromCloudflareDefault =
      (!raw.externalMode || raw.externalMode === 'auto_tunnel') &&
      !(typeof raw.tunnelToken === 'string' && raw.tunnelToken.trim()) &&
      (!raw.externalUrl || raw.externalUrl.includes('trycloudflare.com'));
    if (shouldMigrateFromCloudflareDefault) {
      merged.externalMode = 'tailscale';
      merged.tlsEnabled = true;
      if (merged.externalUrl.includes('trycloudflare.com')) {
        merged.externalUrl = '';
      }
    }
    if (!raw.serverInstanceId || shouldMigrateFromCloudflareDefault) {
      fs.writeFileSync(SETTINGS_PATH, JSON.stringify(merged, null, 2), 'utf8');
      const nextStat = fs.statSync(SETTINGS_PATH);
      settingsCache = { mtimeMs: nextStat.mtimeMs, size: nextStat.size, data: merged };
    } else {
      settingsCache = { mtimeMs: stat.mtimeMs, size: stat.size, data: merged };
    }
    return merged;
  } catch {
    return {
      ...structuredClone(DEFAULT_SETTINGS),
      serverInstanceId: `srv-${crypto.randomBytes(6).toString('hex')}`,
    };
  }
}

function writeSettings(settings: StoredSettings): void {
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');
  settingsCache = null;
}

function readUsers(): StoredUser[] {
  try {
    if (!fs.existsSync(USERS_PATH)) {
      fs.writeFileSync(USERS_PATH, '[]', 'utf8');
      usersCache = null;
      return [];
    }
    const stat = fs.statSync(USERS_PATH);
    if (usersCache && usersCache.mtimeMs === stat.mtimeMs && usersCache.size === stat.size) {
      return usersCache.items;
    }
    const parsed = JSON.parse(fs.readFileSync(USERS_PATH, 'utf8')) as StoredUser[];
    const result = Array.isArray(parsed) ? parsed : [];
    usersCache = { mtimeMs: stat.mtimeMs, size: stat.size, items: result };
    return result;
  } catch {
    return [];
  }
}

function writeUsers(users: StoredUser[]): void {
  fs.writeFileSync(USERS_PATH, JSON.stringify(users, null, 2), 'utf8');
  usersCache = null;
}

interface StoredFamilyProfile extends FamilyProfile {
  pinSalt?: string;
  pinHash?: string;
}

function toPublicFamilyProfile(p: StoredFamilyProfile): FamilyProfile {
  return {
    id: p.id,
    ownerUserId: p.ownerUserId,
    name: p.name,
    username: p.username || p.linkedUsername,
    avatarColor: p.avatarColor,
    ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}),
    isKids: p.isKids,
    hasPin: Boolean(p.pinHash),
    linkedUsername: p.linkedUsername,
    createdAt: p.createdAt,
  };
}

function readFamilyProfiles(): StoredFamilyProfile[] {
  try {
    if (!fs.existsSync(FAMILY_PROFILES_PATH)) {
      fs.writeFileSync(FAMILY_PROFILES_PATH, '[]', 'utf8');
      return [];
    }
    const parsed = JSON.parse(fs.readFileSync(FAMILY_PROFILES_PATH, 'utf8')) as StoredFamilyProfile[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFamilyProfiles(profiles: StoredFamilyProfile[]): void {
  fs.writeFileSync(FAMILY_PROFILES_PATH, JSON.stringify(profiles, null, 2), 'utf8');
}

function readProgressStore(): Record<string, Record<string, WatchProgressEntry>> {
  try {
    if (!fs.existsSync(PROGRESS_PATH)) {
      fs.writeFileSync(PROGRESS_PATH, '{}', 'utf8');
      return {};
    }
    const parsed = JSON.parse(fs.readFileSync(PROGRESS_PATH, 'utf8')) as Record<
      string,
      Record<string, WatchProgressEntry>
    >;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeProgressStore(store: Record<string, Record<string, WatchProgressEntry>>): void {
  fs.writeFileSync(PROGRESS_PATH, JSON.stringify(store, null, 2), 'utf8');
}

interface StoredWatchlistEntry {
  mediaId: string;
  seriesName?: string;
  addedAt: number;
  title?: string;
  posterUrl?: string;
  category?: MediaItem['category'];
  mediaKind?: MediaItem['mediaKind'];
}

function readWatchlistStore(): Record<string, StoredWatchlistEntry[]> {
  try {
    if (!fs.existsSync(WATCHLIST_PATH)) {
      fs.writeFileSync(WATCHLIST_PATH, '{}', 'utf8');
      return {};
    }
    const parsed = JSON.parse(fs.readFileSync(WATCHLIST_PATH, 'utf8')) as Record<
      string,
      StoredWatchlistEntry[]
    >;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeWatchlistStore(store: Record<string, StoredWatchlistEntry[]>): void {
  fs.writeFileSync(WATCHLIST_PATH, JSON.stringify(store, null, 2), 'utf8');
}

function readFavoritesStore(): Record<string, StoredWatchlistEntry[]> {
  try {
    if (!fs.existsSync(FAVORITES_PATH)) {
      fs.writeFileSync(FAVORITES_PATH, '{}', 'utf8');
      return {};
    }
    const parsed = JSON.parse(fs.readFileSync(FAVORITES_PATH, 'utf8')) as Record<
      string,
      StoredWatchlistEntry[]
    >;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeFavoritesStore(store: Record<string, StoredWatchlistEntry[]>): void {
  fs.writeFileSync(FAVORITES_PATH, JSON.stringify(store, null, 2), 'utf8');
}

interface StoredUserWatchStats {
  totalWatchSeconds: number;
  updatedAt: number;
}

let watchStatsCache: Record<string, StoredUserWatchStats> | null = null;
let lastWatchStatsFlushMs = 0;
const liveWatchTickMap = new Map<
  string,
  { userId: string; lastTickMs: number; status: 'playing' | 'paused' }
>();

function readWatchStats(): Record<string, StoredUserWatchStats> {
  if (watchStatsCache) return watchStatsCache;
  try {
    if (!fs.existsSync(WATCH_STATS_PATH)) {
      fs.writeFileSync(WATCH_STATS_PATH, '{}', 'utf8');
      watchStatsCache = {};
      return watchStatsCache;
    }
    const parsed = JSON.parse(fs.readFileSync(WATCH_STATS_PATH, 'utf8')) as Record<
      string,
      StoredUserWatchStats
    >;
    watchStatsCache = parsed && typeof parsed === 'object' ? parsed : {};
    return watchStatsCache;
  } catch {
    watchStatsCache = {};
    return watchStatsCache;
  }
}

function writeWatchStats(stats: Record<string, StoredUserWatchStats>): void {
  watchStatsCache = stats;
  lastWatchStatsFlushMs = Date.now();
  fs.writeFileSync(WATCH_STATS_PATH, JSON.stringify(stats, null, 2), 'utf8');
}

function recordWatchTimeTick(
  sessionKey: string,
  userId: string,
  status: 'playing' | 'paused',
  stopping = false
): void {
  const now = Date.now();
  const prev = liveWatchTickMap.get(sessionKey);
  const stats = readWatchStats();
  let mutated = false;

  if (prev && prev.status === 'playing') {
    const elapsedSec = Math.floor((now - prev.lastTickMs) / 1000);
    const deltaSec = elapsedSec > 0 && elapsedSec <= 60 ? elapsedSec : 0;
    if (deltaSec > 0) {
      const current = stats[userId]?.totalWatchSeconds || 0;
      stats[userId] = {
        totalWatchSeconds: current + deltaSec,
        updatedAt: now,
      };
      mutated = true;
    }
  }

  if (stopping) {
    liveWatchTickMap.delete(sessionKey);
  } else {
    liveWatchTickMap.set(sessionKey, { userId, lastTickMs: now, status });
  }

  if (mutated && (stopping || now - lastWatchStatsFlushMs >= 15_000)) {
    writeWatchStats(stats);
  }
}

function enrichProgressEntry(
  entry: WatchProgressEntry,
  mediaItem?: MediaItem
): WatchProgressEntry {
  if (!mediaItem) return entry;
  return {
    ...entry,
    title: mediaItem.title || entry.title,
    posterUrl: mediaItem.posterUrl || entry.posterUrl,
    category: mediaItem.category || entry.category,
    mediaKind: mediaItem.mediaKind || entry.mediaKind,
    seriesName: mediaItem.seriesName ?? entry.seriesName,
    seasonNumber: mediaItem.seasonNumber ?? entry.seasonNumber,
    episodeNumber: mediaItem.episodeNumber ?? entry.episodeNumber,
    artistName: mediaItem.artistName ?? entry.artistName,
  };
}

function readInvites(): HostInviteCode[] {
  try {
    if (!fs.existsSync(INVITES_PATH)) {
      fs.writeFileSync(INVITES_PATH, '[]', 'utf8');
      return [];
    }
    const parsed = JSON.parse(fs.readFileSync(INVITES_PATH, 'utf8')) as HostInviteCode[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeInvites(invites: HostInviteCode[]): void {
  fs.writeFileSync(INVITES_PATH, JSON.stringify(invites, null, 2), 'utf8');
}

function generateUniqueServerInviteCode(existing: HostInviteCode[]): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const existingSet = new Set(existing.map((i) => i.code.toUpperCase()));
  for (let attempt = 0; attempt < 25; attempt++) {
    let part1 = '';
    let part2 = '';
    for (let i = 0; i < 4; i++) {
      part1 += alphabet[crypto.randomInt(0, alphabet.length)];
      part2 += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    const candidate = `LS-${part1}-${part2}`;
    if (!existingSet.has(candidate)) return candidate;
  }
  return `LS-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function isInviteExpired(invite: HostInviteCode): boolean {
  if (!invite.expiresAt) return false;
  const ts = Date.parse(invite.expiresAt);
  return Number.isFinite(ts) && ts <= Date.now();
}

function readDevices(): UserDeviceInfo[] {
  try {
    if (!fs.existsSync(DEVICES_PATH)) {
      fs.writeFileSync(DEVICES_PATH, '[]', 'utf8');
      return [];
    }
    const parsed = JSON.parse(fs.readFileSync(DEVICES_PATH, 'utf8')) as UserDeviceInfo[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeDevices(devices: UserDeviceInfo[]): void {
  fs.writeFileSync(DEVICES_PATH, JSON.stringify(devices, null, 2), 'utf8');
}

function extractClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd)
    ? fwd[0]
    : typeof fwd === 'string'
      ? fwd.split(',')[0]
      : req.ip || req.socket.remoteAddress || '';
  return raw.replace(/^::ffff:/, '').trim().slice(0, 64) || 'local';
}

function parseDeviceFromRequest(
  req: Request,
  userId: string,
  override?: { deviceId?: string; deviceName?: string; deviceType?: DeviceType }
): {
  deviceId: string;
  deviceName: string;
  deviceType: DeviceType;
  browserOrApp: string;
  osName: string;
  ipAddress: string;
} {
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  const clientHintPlatform = String(req.headers['sec-ch-ua-platform'] || '').replace(/^"|"$/g, '');
  const ipAddress = extractClientIp(req);

  let osName = 'Inconnu';
  let defaultType: DeviceType = 'web';
  if (/AFT[A-Z0-9]+|FireTV|Silk/i.test(ua)) {
    osName = 'Fire OS (Amazon Fire TV)';
    defaultType = 'firestick';
  } else if (/Android/i.test(ua) || /^Android$/i.test(clientHintPlatform)) {
    osName = 'Android';
    defaultType = 'android';
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    osName = 'iOS / iPadOS';
    defaultType = 'ios';
  } else if (/Windows/i.test(ua)) {
    osName = 'Windows';
    defaultType = 'windows';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    osName = 'macOS';
    defaultType = 'macos';
  } else if (/Linux/i.test(ua)) {
    osName = 'Linux';
    defaultType = 'linux';
  }

  let browserOrApp = 'Navigateur Web';
  if (/PlayOn|LibreStream/i.test(ua)) browserOrApp = 'Client PlayOn';
  else if (/Edg\//i.test(ua)) browserOrApp = 'Microsoft Edge';
  else if (/Firefox\//i.test(ua)) browserOrApp = 'Firefox';
  else if (/Chrome\//i.test(ua)) browserOrApp = 'Chrome';
  else if (/Safari\//i.test(ua)) browserOrApp = 'Safari';
  else if (/curl|node/i.test(ua)) browserOrApp = 'Client API / CLI';

  const headerDeviceId =
    typeof req.headers['x-device-id'] === 'string' ? req.headers['x-device-id'].trim() : '';
  const rawDeviceId = (override?.deviceId || headerDeviceId || '').trim();
  const deviceId = /^[a-zA-Z0-9_-]{4,64}$/.test(rawDeviceId)
    ? rawDeviceId
    : `ua-${crypto
        .createHash('sha256')
        .update(`${userId}:${osName}:${browserOrApp}:${ipAddress}`)
        .digest('hex')
        .slice(0, 12)}`;

  const validTypes: DeviceType[] = [
    'windows',
    'android',
    'firestick',
    'tv',
    'ios',
    'macos',
    'linux',
    'web',
  ];
  const deviceType =
    override?.deviceType && validTypes.includes(override.deviceType)
      ? override.deviceType
      : defaultType;

  const headerDeviceName =
    typeof req.headers['x-device-name'] === 'string'
      ? req.headers['x-device-name'].replace(/[\r\n<>]/g, '').trim()
      : '';
  const cleanOverrideName =
    typeof override?.deviceName === 'string'
      ? override.deviceName.replace(/[\r\n<>]/g, '').trim()
      : '';
  const deviceName = (cleanOverrideName || headerDeviceName || `${osName} · ${browserOrApp}`).slice(
    0,
    64
  );

  return {
    deviceId,
    deviceName,
    deviceType,
    browserOrApp,
    osName,
    ipAddress,
  };
}

function upsertUserDevice(
  req: Request,
  userId: string,
  extras?: {
    deviceId?: string;
    deviceName?: string;
    deviceType?: DeviceType;
    lastMediaTitle?: string;
  }
): UserDeviceInfo {
  const parsed = parseDeviceFromRequest(req, userId, extras);
  const devices = readDevices();
  const nowIso = new Date().toISOString();
  const idx = devices.findIndex((d) => d.userId === userId && d.id === parsed.deviceId);
  if (idx >= 0) {
    const updated: UserDeviceInfo = {
      ...devices[idx],
      deviceName: parsed.deviceName || devices[idx].deviceName,
      deviceType: parsed.deviceType,
      browserOrApp: parsed.browserOrApp,
      osName: parsed.osName,
      ipAddress: parsed.ipAddress,
      lastSeenAt: nowIso,
      lastMediaTitle: extras?.lastMediaTitle || devices[idx].lastMediaTitle,
      isOnline: true,
    };
    devices[idx] = updated;
    writeDevices(devices);
    return updated;
  }
  const created: UserDeviceInfo = {
    id: parsed.deviceId,
    userId,
    deviceName: parsed.deviceName,
    deviceType: parsed.deviceType,
    browserOrApp: parsed.browserOrApp,
    osName: parsed.osName,
    ipAddress: parsed.ipAddress,
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
    lastMediaTitle: extras?.lastMediaTitle,
    isOnline: true,
  };
  devices.push(created);
  writeDevices(devices);
  return created;
}

const livePlaybackSessions = new Map<string, LivePlaybackSession>();
const recentPlaybackStops = new Map<string, number>();

function clearStopCooldown(userId: string, deviceId?: string): void {
  if (deviceId) {
    recentPlaybackStops.delete(`${userId}:${deviceId}`);
  }
  for (const key of recentPlaybackStops.keys()) {
    if (key.startsWith(`${userId}:`)) {
      recentPlaybackStops.delete(key);
    }
  }
}

function getActiveLivePlaybackSessions(): LivePlaybackSession[] {
  const now = Date.now();
  const active: LivePlaybackSession[] = [];
  for (const [key, session] of livePlaybackSessions.entries()) {
    if (now - session.updatedAt > 60_000) {
      livePlaybackSessions.delete(key);
    } else {
      active.push(session);
    }
  }
  return active;
}

function compareSemver(a: string, b: string): number {
  const cleanA = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const cleanB = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(cleanA.length, cleanB.length, 3);
  for (let i = 0; i < len; i++) {
    const va = cleanA[i] || 0;
    const vb = cleanB[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function isUserAccessExpired(u: { role: UserRole; accessExpiresAt?: string | null }): boolean {
  if (u.role === 'admin' || !u.accessExpiresAt) return false;
  const expMs = Date.parse(u.accessExpiresAt);
  return Number.isFinite(expMs) && expMs <= Date.now();
}

function canUserAccessMediaItem(
  user: PublicUser | null,
  item: MediaItem,
  settings: StoredSettings
): boolean {
  if (user?.role === 'admin') return true;
  if (settings.privacy.requireAuthForMedia && item.visibility === 'localhost') {
    return false;
  }
  if (user) {
    if (
      Array.isArray(user.allowedCategories) &&
      !user.allowedCategories.includes(item.category)
    ) {
      return false;
    }
    if (
      Array.isArray(user.allowedMediaIds) &&
      !user.allowedMediaIds.includes(item.id)
    ) {
      return false;
    }
  }
  return true;
}

const DEFAULT_CLIENT_PERMISSIONS: ClientPermissions = {
  canWatchMedia: true,
  canAccessMusic: false,
  canDownloadOffline: true,
  canCastTv: true,
  canUseWatchParty: true,
  canManageProfiles: true,
  canChangeTranscode: true,
  canViewHistory: true,
  canSeeDiscover: true,
};

function normalizeClientPermissions(
  input?: Partial<ClientPermissions> | null
): ClientPermissions {
  return {
    canWatchMedia: input?.canWatchMedia !== false,
    canAccessMusic: input?.canAccessMusic === true,
    canDownloadOffline: input?.canDownloadOffline !== false,
    canCastTv: input?.canCastTv !== false,
    canUseWatchParty: input?.canUseWatchParty !== false,
    canManageProfiles: input?.canManageProfiles !== false,
    canChangeTranscode: input?.canChangeTranscode !== false,
    canViewHistory: input?.canViewHistory !== false,
    canSeeDiscover: input?.canSeeDiscover !== false,
  };
}

function hasClientPermission(
  user: PublicUser | null,
  perm: keyof ClientPermissions
): boolean {
  if (perm === 'canAccessMusic') {
    return user?.role === 'admin' || user?.permissions?.canAccessMusic === true;
  }
  if (!user || user.role === 'admin') return true;
  if (!user.permissions) return true;
  return user.permissions[perm] !== false;
}

function toPublicUser(u: StoredUser): PublicUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    status: u.status,
    approvalStatus: u.approvalStatus || 'approved',
    inviteCode: u.inviteCode,
    inviteCodeId: u.inviteCodeId,
    approvedByHost: u.approvedByHost,
    accessDaysLimit: u.accessDaysLimit ?? null,
    accessExpiresAt: u.accessExpiresAt ?? null,
    allowedCategories: Array.isArray(u.allowedCategories) ? u.allowedCategories : null,
    allowedMediaIds: Array.isArray(u.allowedMediaIds) ? u.allowedMediaIds : null,
    permissions:
      u.role === 'admin'
        ? { ...DEFAULT_CLIENT_PERMISSIONS }
        : normalizeClientPermissions(u.permissions),
    createdAt: u.createdAt,
  };
}

function hashSecret(secret: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, actualSalt, 64).toString('hex');
  return { salt: actualSalt, hash: derived };
}

function verifySecret(secret: string, salt: string, expectedHash: string): boolean {
  if (!salt || !expectedHash) return false;
  const { hash } = hashSecret(secret, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const USER_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const USER_SESSION_RENEW_AFTER_MS = 1000 * 60 * 60 * 12;
const SESSION_COOKIE_NAME = 'playon_session';

interface TokenClaims {
  sub: string;
  role: UserRole;
  username: string;
  tv?: number;
  iat?: number;
  exp: number;
}

function createUserToken(user: {
  id: string;
  role: UserRole;
  username: string;
  tokenVersion?: number;
}): string {
  const now = Date.now();
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      role: user.role,
      username: user.username,
      tv: user.tokenVersion ?? 0,
      iat: now,
      exp: now + USER_SESSION_TTL_MS,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyUserToken(token: string | undefined): TokenClaims | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as TokenClaims;
    if (typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

// Media-scoped short-lived stream ticket (so <video src> doesn't carry user Bearer token)
function createMediaStreamTicket(mediaId: string, userId: string): string {
  const tokenVersion =
    userId === 'pin-admin'
      ? 0
      : readUsers().find((u) => u.id === userId)?.tokenVersion ?? 0;
  const payload = Buffer.from(
    JSON.stringify({
      mid: mediaId,
      sub: userId,
      tv: tokenVersion,
      exp: Date.now() + 1000 * 60 * 60 * 12,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(`stream:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyMediaStreamTicket(ticket: string | undefined, mediaId: string): PublicUser | null {
  if (!ticket) return null;
  const parts = ticket.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(`stream:${payload}`)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as { mid?: string; sub?: string; tv?: number; exp?: number };
    if (decoded.mid !== mediaId || !decoded.sub || !decoded.exp || decoded.exp <= Date.now()) {
      return null;
    }
    if (decoded.sub === 'pin-admin') {
      return {
        id: 'pin-admin',
        username: 'admin',
        displayName: 'Hôte Administrateur',
        role: 'admin',
        status: 'active',
        createdAt: new Date().toISOString(),
      };
    }
    const users = readUsers();
    const user = users.find(
      (u) =>
        u.id === decoded.sub &&
        u.status === 'active' &&
        !isUserAccessExpired(u) &&
        (decoded.tv ?? 0) === (u.tokenVersion ?? 0)
    );
    if (!user) return null;
    return toPublicUser(user);
  } catch {
    return null;
  }
}

function extractBearerToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const val = auth.slice(7).trim();
    return val || undefined;
  }
  return undefined;
}

function extractSessionCookieToken(req: Request): string | undefined {
  const rawCookie = req.headers.cookie;
  if (!rawCookie || typeof rawCookie !== 'string') return undefined;
  const pairs = rawCookie.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = pair.slice(0, eqIdx).trim();
    if (key !== SESSION_COOKIE_NAME) continue;
    const rawVal = pair.slice(eqIdx + 1).trim();
    if (!rawVal) return undefined;
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return undefined;
}

function extractUserAuthToken(req: Request): string | undefined {
  return extractBearerToken(req) || extractSessionCookieToken(req);
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const xfProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return xfProto === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isHttpsRequest(req);
  const maxAgeSec = Math.floor(USER_SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

function setNoStoreAuthHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.vary('Authorization');
  res.vary('Cookie');
}

function getStreamBridgeStore(): StreamBridgeIntegrationStore {
  const raw = readJsonStore<unknown>(STREAMBRIDGE_CONFIG_PATH, null);
  return normalizeStreamBridgeStore(raw);
}

function saveStreamBridgeStore(store: StreamBridgeIntegrationStore): void {
  writeJsonStoreAtomic(STREAMBRIDGE_CONFIG_PATH, store, { mode: 0o600 });
}

function getStreamBridgeLegacyOwnerId(): string | undefined {
  return getStreamBridgeStore().legacyOwnerUserId;
}

function resolveStreamBridgeAuthenticatedOwner(req: Request): {
  owner: StoredUser;
  caller: PublicUser;
  keyEntry: StreamBridgeKeyEntry;
  legacyOwnerUserId?: string;
} | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const store = getStreamBridgeStore();
  const keyEntry = resolveStreamBridgeKeyEntry(store, token);
  if (!keyEntry) return null;
  const owner = readUsers().find(
    (user) =>
      user.id === keyEntry.ownerUserId &&
      user.status === 'active' &&
      !isUserAccessExpired(user)
  );
  if (!owner) return null;
  const caller = toPublicUser(owner);
  if (
    !hasClientPermission(caller, 'canAccessMusic') ||
    !hasClientPermission(caller, 'canWatchMedia')
  ) {
    return null;
  }
  return {
    owner,
    caller,
    keyEntry,
    legacyOwnerUserId: store.legacyOwnerUserId,
  };
}

function touchStreamBridgeKeyLastUsed(ownerUserId: string, now: number): void {
  const store = getStreamBridgeStore();
  const entry = store.keys.find((item) => item.ownerUserId === ownerUserId);
  if (!entry) return;
  if (entry.lastUsedAt && now - entry.lastUsedAt < 30_000) return;
  const updated: StreamBridgeIntegrationStore = {
    ...store,
    keys: store.keys.map((item) =>
      item.ownerUserId === ownerUserId ? { ...item, lastUsedAt: now } : item
    ),
  };
  saveStreamBridgeStore(updated);
}

interface SysNestIntegrationConfig {
  tokenHash: string;
  ownerUserId: string;
  createdAt: number;
}

function getSysNestIntegrationConfig(): SysNestIntegrationConfig | null {
  const config = readJsonStore<SysNestIntegrationConfig | null>(SYSNEST_CONFIG_PATH, null);
  if (
    !config ||
    typeof config.tokenHash !== 'string' ||
    typeof config.ownerUserId !== 'string' ||
    !Number.isFinite(config.createdAt)
  ) {
    return null;
  }
  const owner = readUsers().find(
    (user) =>
      user.id === config.ownerUserId &&
      user.role === 'admin' &&
      user.status === 'active' &&
      !isUserAccessExpired(user)
  );
  return owner ? config : null;
}

function isSysNestIntegrationRequest(req: Request): boolean {
  const token = extractBearerToken(req);
  const config = getSysNestIntegrationConfig();
  if (!token || !config) return false;
  const suppliedHash = crypto.createHash('sha256').update(token).digest();
  const expectedHash = Buffer.from(config.tokenHash, 'hex');
  return (
    suppliedHash.length === expectedHash.length &&
    crypto.timingSafeEqual(suppliedHash, expectedHash)
  );
}

function isAllowedSysNestRequest(req: Request): boolean {
  return isAllowedSysNestRoute(req.method, req.path);
}

function getAuthenticatedSession(req: Request): {
  user: PublicUser;
  claims: TokenClaims;
  token: string;
  storedUser?: StoredUser;
  viaBearer: boolean;
  viaCookie: boolean;
} | null {
  const bearerToken = extractBearerToken(req);
  const cookieToken = extractSessionCookieToken(req);
  const token = bearerToken || cookieToken;
  if (!token) return null;
  const claims = verifyUserToken(token);
  if (!claims) return null;
  if (claims.sub === 'pin-admin') {
    return {
      user: {
        id: 'pin-admin',
        username: 'admin',
        displayName: 'Hôte Administrateur',
        role: 'admin',
        status: 'active',
        createdAt: new Date().toISOString(),
      },
      claims,
      token,
      viaBearer: Boolean(bearerToken),
      viaCookie: Boolean(cookieToken),
    };
  }
  const users = readUsers();
  const found = users.find(
    (u) =>
      u.id === claims.sub &&
      u.status === 'active' &&
      !isUserAccessExpired(u) &&
      (claims.tv ?? 0) === (u.tokenVersion ?? 0)
  );
  if (!found) return null;
  return {
    user: toPublicUser(found),
    claims,
    token,
    storedUser: found,
    viaBearer: Boolean(bearerToken),
    viaCookie: Boolean(cookieToken),
  };
}

function getAuthenticatedUser(req: Request): PublicUser | null {
  return getAuthenticatedSession(req)?.user ?? null;
}

function verifyPin(pin: string, settings: StoredSettings): boolean {
  const envPin = (process.env.PLAYON_ADMIN_PIN || process.env.LIBRESTREAM_ADMIN_PIN)?.trim();
  if (envPin) {
    const a = Buffer.from(pin);
    const b = Buffer.from(envPin);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return verifySecret(pin, settings.privacy.pinSalt, settings.privacy.pinHash);
}

function hasAnyAdminConfigured(settings: StoredSettings): boolean {
  const users = readUsers();
  return (
    users.some((u) => u.role === 'admin' && u.status === 'active') ||
    Boolean((process.env.PLAYON_ADMIN_PIN || process.env.LIBRESTREAM_ADMIN_PIN)?.trim()) ||
    (settings.privacy.pinEnabled && Boolean(settings.privacy.pinHash))
  );
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (isSysNestIntegrationRequest(req)) {
    if (isAllowedSysNestRequest(req)) {
      next();
      return;
    }
    res.status(403).json({
      error: 'Cette clé est limitée aux opérations approuvées de bibliothèque et à la télémétrie en lecture seule.',
    });
    return;
  }
  const users = readUsers();
  const hasAdminAccount = users.some((u) => u.role === 'admin' && u.status === 'active');
  if (!hasAdminAccount) {
    res.status(401).json({
      error: 'Compte administrateur requis (identifiant et mot de passe).',
    });
    return;
  }
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({
      error: 'Connexion administrateur requise (identifiant et mot de passe).',
    });
    return;
  }
  if (user.role !== 'admin' || user.id === 'pin-admin') {
    res.status(403).json({
      error: 'Accès réservé à un utilisateur Administrateur connecté avec identifiant et mot de passe.',
    });
    return;
  }
  next();
}

function requireMediaViewer(req: Request, res: Response, next: NextFunction): void {
  const settings = readSettings();
  if (!settings.privacy.requireAuthForMedia) {
    next();
    return;
  }
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Connectez-vous ou créez un compte pour accéder aux médias.' });
    return;
  }
  next();
}

function pruneMissingHostMediaIfDue(): void {
  const now = Date.now();
  if (now - lastHostMediaPruneAt < HOST_MEDIA_PRUNE_INTERVAL_MS) return;
  lastHostMediaPruneAt = now;
  const result = pruneMissingHostMedia(readCatalog(), readHostFolders());
  if (result.removedCount > 0) writeCatalog(result.items);
}

function resolveMediaFilePath(item: MediaItem, folders: HostFolderEntry[]): string | null {
  if (item.sourcePath) {
    const resolvedSource = path.resolve(item.sourcePath);
    const inAllowedRoot =
      isPathInsideDir(resolvedSource, UPLOADS_DIR) ||
      folders.some((folder) => isPathInsideDir(resolvedSource, folder.path));
    if (inAllowedRoot && fs.existsSync(resolvedSource)) {
      return resolvedSource;
    }
    return null;
  }

  if (!item.filename || item.filename.includes('\0') || path.isAbsolute(item.filename)) {
    return null;
  }
  const baseDir = item.isSample ? SAMPLES_DIR : UPLOADS_DIR;
  const resolved = path.resolve(baseDir, item.filename);
  if (!isPathInsideDir(resolved, baseDir) || resolved === path.resolve(baseDir)) {
    return null;
  }
  return resolved;
}

async function applySourceMediaEdits(
  changes: Array<{ before: MediaItem; after: MediaItem }>,
  folders: HostFolderEntry[]
): Promise<boolean> {
  const updates: SourceMetadataUpdate[] = [];
  const updatedItemsByPath = new Map<string, MediaItem>();
  for (const { before, after } of changes) {
    const tags = buildSourceMediaTags(before, after);
    const coverChanged = before.posterUrl !== after.posterUrl;
    if (Object.keys(tags).length === 0 && !coverChanged) continue;

    if (after.isSample || after.originType === 'url') {
      throw new Error('Ce média ne possède pas de fichier source local modifiable.');
    }
    const filePath = resolveMediaFilePath(after, folders);
    if (!filePath) {
      throw new Error(`Le fichier source de « ${after.title} » est introuvable ou inaccessible.`);
    }

    let coverPath: string | undefined;
    if (coverChanged && after.posterUrl) {
      const resolvedCover = await resolveCoverFilePath(COVERS_DIR, after.posterUrl);
      if (!resolvedCover) {
        throw new Error('Impossible de télécharger ou de lire la pochette à intégrer au fichier source.');
      }
      coverPath = resolvedCover;
    }
    updates.push({ filePath, tags, coverChanged, coverPath });
    updatedItemsByPath.set(filePath, after);
    stopHlsSessionsForMedia(after.id);
  }

  if (updates.length === 0) return false;
  const ffmpegPath = getFfmpegBinaryPath();
  if (!ffmpegPath) {
    throw new Error('FFmpeg est requis pour enregistrer les modifications dans le fichier source.');
  }
  await updateSourceMediaMetadata(updates, {
    ffmpegPath,
    ffprobePath: getFfprobeBinaryPath(),
  });
  for (const update of updates) {
    const item = updatedItemsByPath.get(update.filePath);
    if (item) {
      try {
        item.sizeBytes = fs.statSync(update.filePath).size;
      } catch {
        // Keep previous size
      }
    }
  }
  return true;
}

interface QueuedSourceMediaEdit {
  before: MediaItem;
  after: MediaItem;
  folders: HostFolderEntry[];
}

const pendingSourceMediaEdits = new Map<string, QueuedSourceMediaEdit>();
let sourceMediaEditTimer: ReturnType<typeof setTimeout> | null = null;
let sourceMediaEditRunning = false;
const SOURCE_EDIT_COALESCE_MS = 750;

function armSourceMediaEditTimer(delayMs = SOURCE_EDIT_COALESCE_MS): void {
  if (sourceMediaEditTimer) clearTimeout(sourceMediaEditTimer);
  sourceMediaEditTimer = setTimeout(() => {
    sourceMediaEditTimer = null;
    void flushPendingSourceMediaEdits();
  }, delayMs);
  sourceMediaEditTimer.unref?.();
}

async function applyQueuedSourceBatchWithFallback(
  batch: QueuedSourceMediaEdit[],
  folders: HostFolderEntry[]
): Promise<boolean> {
  const pairs = batch.map(({ before, after }) => ({ before, after }));
  try {
    return await applySourceMediaEdits(pairs, folders);
  } catch (error) {
    if (isCoverEmbeddingRecoverableError(error)) {
      try {
        return await applySourceMediaEdits(
          pairs.map(({ before, after }) => ({
            before: { ...before, posterUrl: after.posterUrl },
            after,
          })),
          folders
        );
      } catch {
        // Fall through to per-item fallback if multiple items were batched
      }
    }
    if (batch.length <= 1) {
      console.warn('[PlayOn] Background source metadata update skipped:', error);
      return false;
    }
    let anyUpdated = false;
    for (const single of batch) {
      const ok = await applyQueuedSourceBatchWithFallback([single], single.folders || folders);
      if (ok) anyUpdated = true;
    }
    return anyUpdated;
  }
}

async function flushPendingSourceMediaEdits(): Promise<void> {
  if (sourceMediaEditRunning) {
    if (pendingSourceMediaEdits.size > 0) armSourceMediaEditTimer(500);
    return;
  }
  if (pendingSourceMediaEdits.size === 0) return;

  const batch = Array.from(pendingSourceMediaEdits.values());
  pendingSourceMediaEdits.clear();
  sourceMediaEditRunning = true;

  try {
    const folders = readHostFolders();
    const updated = await applyQueuedSourceBatchWithFallback(batch, folders);
    if (updated) {
      const sizeById = new Map<string, number>();
      for (const entry of batch) {
        if (typeof entry.after.sizeBytes === 'number' && entry.after.sizeBytes > 0) {
          sizeById.set(entry.after.id, entry.after.sizeBytes);
        }
      }
      if (sizeById.size > 0) {
        const latestCatalog = readCatalog();
        let catalogChanged = false;
        const nextCatalog = latestCatalog.map((item) => {
          const nextSize = sizeById.get(item.id);
          if (nextSize && item.sizeBytes !== nextSize) {
            catalogChanged = true;
            return { ...item, sizeBytes: nextSize };
          }
          return item;
        });
        if (catalogChanged) {
          writeCatalog(nextCatalog, { skipWarmup: true, silentRevision: true });
        }
      }
    }
  } catch (error) {
    console.warn('[PlayOn] Background source metadata flush failed:', error);
  } finally {
    sourceMediaEditRunning = false;
    if (pendingSourceMediaEdits.size > 0) {
      armSourceMediaEditTimer(300);
    }
  }
}

function scheduleSourceMediaEdits(
  changes: Array<{ before: MediaItem; after: MediaItem }>,
  folders: HostFolderEntry[]
): boolean {
  if (!getFfmpegBinaryPath()) return false;
  let queuedForCall = false;

  for (const { before, after } of changes) {
    if (after.isSample || after.originType === 'url') continue;
    const existing = pendingSourceMediaEdits.get(after.id);
    const baseline = existing ? existing.before : before;
    const tags = buildSourceMediaTags(baseline, after);
    const coverChanged = baseline.posterUrl !== after.posterUrl;

    if (Object.keys(tags).length === 0 && !coverChanged) {
      pendingSourceMediaEdits.delete(after.id);
      continue;
    }

    const filePath = resolveMediaFilePath(after, folders);
    if (!filePath) continue;

    pendingSourceMediaEdits.set(after.id, {
      before: { ...baseline },
      after: { ...after },
      folders,
    });
    queuedForCall = true;
  }

  if (pendingSourceMediaEdits.size > 0) {
    armSourceMediaEditTimer();
  }
  return queuedForCall;
}

function sanitizeEditableFilename(
  rawName: string,
  fallbackExt: string
): { filename?: string; error?: string } {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return { error: 'Le nom du fichier ne peut pas être vide.' };
  }
  if (
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    /[<>:"|?*\x00-\x1f]/.test(trimmed)
  ) {
    return { error: 'Nom de fichier invalide (caractères interdits ou séparateurs de chemin).' };
  }
  const parsedExt = path.extname(trimmed).toLowerCase();
  const finalName = parsedExt ? trimmed : `${trimmed}${fallbackExt}`;
  const finalExt = path.extname(finalName).toLowerCase();
  if (!MEDIA_EXTS.has(finalExt)) {
    return {
      error: `Extension multimédia non prise en charge (${finalExt || 'aucune'}). Conservez ${fallbackExt}.`,
    };
  }
  if (finalName.length > 180) {
    return { error: 'Le nom du fichier dépasse 180 caractères.' };
  }
  return { filename: finalName };
}

function moveFileInPlace(oldPath: string, newPath: string): void {
  const targetDir = path.dirname(newPath);
  fs.mkdirSync(targetDir, { recursive: true });
  try {
    fs.renameSync(oldPath, newPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'EXDEV') throw err;
    const tmpPath = path.resolve(targetDir, `.playon-move-${Date.now()}-${path.basename(newPath)}`);
    try {
      fs.copyFileSync(oldPath, tmpPath);
      fs.renameSync(tmpPath, newPath);
      fs.unlinkSync(oldPath);
    } catch (copyErr) {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup error
        }
      }
      throw copyErr;
    }
  }
}

function syncMediaItemSourceFilenameInPlace(
  item: MediaItem,
  folders: HostFolderEntry[]
): boolean {
  if (item.isSample || item.originType === 'url') return false;
  const existingFilePath = resolveMediaFilePath(item, folders);
  if (!existingFilePath || !fs.existsSync(existingFilePath)) return false;

  const currentBasename = path.basename(existingFilePath);
  const fallbackExt = path.extname(existingFilePath) || path.extname(item.filename) || '.mp4';
  const desiredFilename = buildSyncedSourceFilename(
    {
      title: item.title,
      year: item.year,
      seriesName: item.seriesName,
      seasonNumber: item.seasonNumber,
      episodeNumber: item.episodeNumber,
      mediaKind: item.mediaKind,
    },
    currentBasename,
    fallbackExt
  );

  if (!desiredFilename || desiredFilename === currentBasename) return false;

  const targetDir = path.dirname(existingFilePath);
  const targetPath = resolveUniqueTargetFilePath(targetDir, desiredFilename, existingFilePath);
  const isExactSamePath =
    process.platform === 'win32'
      ? targetPath.toLowerCase() === existingFilePath.toLowerCase()
      : targetPath === existingFilePath;
  const isCaseOnlyRename =
    process.platform === 'win32' &&
    targetPath.toLowerCase() === existingFilePath.toLowerCase() &&
    targetPath !== existingFilePath;

  if (isExactSamePath && !isCaseOnlyRename) return false;

  stopHlsSessionsForMedia(item.id);
  try {
    moveFileInPlace(existingFilePath, targetPath);
  } catch (err) {
    console.warn('[PlayOn] Automatic source file rename skipped:', err);
    return false;
  }

  const matchedFolder = folders
    .filter((f) => isPathInsideDir(targetPath, f.path))
    .sort((a, b) => path.resolve(b.path).length - path.resolve(a.path).length)[0];

  if (matchedFolder) {
    item.filename = path.basename(targetPath);
    item.sourcePath = targetPath;
    item.sourceFolderId = matchedFolder.id;
    item.sourceLabel = matchedFolder.label;
    item.originType = 'host-folder';
  } else if (isPathInsideDir(targetPath, UPLOADS_DIR)) {
    const relFromUploads = path.relative(UPLOADS_DIR, targetPath);
    item.filename = relFromUploads;
    item.sourcePath = relFromUploads.includes(path.sep) ? targetPath : undefined;
    item.sourceFolderId = undefined;
    item.sourceLabel =
      path.dirname(relFromUploads) === '.'
        ? 'Import local'
        : `Import local / ${path.dirname(relFromUploads)}`;
    item.originType = 'upload';
  } else {
    item.filename = path.basename(targetPath);
    item.sourcePath = targetPath;
  }

  try {
    item.sizeBytes = fs.statSync(targetPath).size;
  } catch {
    // Keep previous size
  }
  return true;
}

function cleanupReplacedCoverFile(
  oldUrl: string | undefined,
  catalog: MediaItem[],
  excludeId: string
): void {
  if (!oldUrl || !oldUrl.startsWith('/api/covers/')) return;
  const filename = oldUrl.slice('/api/covers/'.length);
  if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) return;
  const stillReferenced = catalog.some(
    (entry) =>
      entry.id !== excludeId &&
      (entry.posterUrl === oldUrl || entry.backdropUrl === oldUrl)
  );
  if (stillReferenced) return;
  invalidateLocalCoverCache(COVERS_DIR, oldUrl);
  const resolved = path.resolve(COVERS_DIR, filename);
  if (resolved.startsWith(COVERS_DIR + path.sep) && fs.existsSync(resolved)) {
    try {
      fs.unlinkSync(resolved);
    } catch {
      // Ignore unlink error
    }
  }
}

function cleanupReplacedAvatarFile(
  oldUrl: string | undefined,
  profiles: StoredFamilyProfile[],
  excludeKey = ''
): void {
  if (!oldUrl || !oldUrl.startsWith('/api/avatars/')) return;
  const filename = oldUrl.slice('/api/avatars/'.length).split('?')[0];
  if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) return;
  const stillReferenced = profiles.some(
    (entry) =>
      `${entry.ownerUserId}:${entry.id}` !== excludeKey &&
      entry.avatarUrl === oldUrl
  );
  if (stillReferenced) return;
  invalidateLocalCoverCache(AVATARS_DIR, oldUrl);
  const resolved = path.resolve(AVATARS_DIR, filename);
  if (resolved.startsWith(AVATARS_DIR + path.sep) && fs.existsSync(resolved)) {
    try {
      fs.unlinkSync(resolved);
    } catch {
      // Ignore unlink error
    }
  }
}

function findSeriesSiblingIndices(catalog: MediaItem[], target: MediaItem): number[] {
  if (!isSeriesForMediaEdit(target)) return [];
  const targetKey = normalizeSeriesKey(extractSeriesBaseName(target));
  if (!targetKey) return [];
  const indices: number[] = [];
  for (let i = 0; i < catalog.length; i++) {
    const candidate = catalog[i];
    if (!isSeriesForMediaEdit(candidate)) continue;
    const candidateKey = normalizeSeriesKey(extractSeriesBaseName(candidate));
    if (candidateKey && candidateKey === targetKey) {
      indices.push(i);
    }
  }
  return indices;
}

function collectMediaFilesRecursive(rootDir: string, maxDepth = 6): string[] {
  const results: string[] = [];
  const visitedDirs = new Set<string>();

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    const dirKey = resolveCanonicalHostPathKey(dir);
    if (dirKey) {
      if (visitedDirs.has(dirKey)) return;
      visitedDirs.add(dirKey);
    }
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.resolve(dir, entry.name);
      if (entry.isDirectory()) {
        if (!isAuxiliaryHostDirectoryName(entry.name)) {
          walk(fullPath, depth + 1);
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (MEDIA_EXTS.has(ext) && !isAuxiliaryHostMediaFilename(entry.name)) {
          results.push(fullPath);
        }
      }
    }
  };

  walk(rootDir, 0);
  return results;
}

const metadataLookupCooldown = new Map<string, number>();
const METADATA_COOLDOWN_MS = 20 * 60 * 1000;

function isManualMetadataLocked(item: MediaItem): boolean {
  return item.metadataSource === 'Upload local' || item.metadataSource === 'Manuel';
}

function isPlaceholderDescription(desc: string | undefined): boolean {
  if (!desc || !desc.trim()) return true;
  return (
    desc.startsWith('Indexé depuis ') ||
    desc.startsWith('Média hébergé localement')
  );
}

const ALLOWED_METADATA_SOURCES: ReadonlyArray<MetadataSourcePreference> = [
  'auto',
  'tmdb',
  'imdb',
  'itunes',
  'tvmaze',
  'anilist',
  'deezer',
  'wikipedia',
];

function parseMetadataSourcePreference(raw: unknown): MetadataSourcePreference {
  if (typeof raw !== 'string') return 'auto';
  const normalized = raw.trim().toLowerCase() as MetadataSourcePreference;
  return ALLOWED_METADATA_SOURCES.includes(normalized) ? normalized : 'auto';
}

async function applyMetadataCandidateToItem(
  item: MediaItem,
  candidate?: MetadataCandidate,
  opts?: {
    preserveTitle?: boolean;
    forceReplaceImages?: boolean;
    forceReplaceMetadata?: boolean;
    preferredSource?: MetadataSourcePreference;
    batchLookupCache?: Map<string, Promise<MetadataCandidate[]>>;
  }
): Promise<MediaItem> {
  let chosen = candidate;
  let extraReleaseDate: string | undefined;
  const preferredSource = opts?.preferredSource || 'auto';

  if (!chosen) {
    const query = (item.seriesName || item.title).trim();
    const cacheKey = `${query.toLowerCase()}|${item.category}|${item.year || ''}|${item.mediaKind}|${preferredSource}`;
    let lookupPromise = opts?.batchLookupCache?.get(cacheKey);
    if (!lookupPromise) {
      lookupPromise = searchMetadataCandidates({
        query,
        category: item.category,
        year: item.year,
        mediaKind: item.mediaKind,
        source: preferredSource,
      });
      opts?.batchLookupCache?.set(cacheKey, lookupPromise);
    }
    const candidates = await lookupPromise;
    chosen = candidates.find((c) => c.posterUrl) || candidates[0];
    const targetReleaseYear = chosen?.year || item.year;
    extraReleaseDate =
      chosen?.releaseDate ||
      candidates.find((c) => {
        if (!c.releaseDate) return false;
        const m = /^(\d{4})/.exec(c.releaseDate.trim());
        const candRelYear = m ? parseInt(m[1], 10) : undefined;
        return !targetReleaseYear || !candRelYear || candRelYear === targetReleaseYear;
      })?.releaseDate;
  } else {
    extraReleaseDate = chosen.releaseDate;
  }
  if (!chosen) return item;

  const shouldReplacePoster = opts?.forceReplaceImages || !item.posterUrl;
  const shouldReplaceBackdrop = opts?.forceReplaceImages || !item.backdropUrl;

  const cachedPoster = shouldReplacePoster
    ? chosen.posterUrl || item.posterUrl || ''
    : item.posterUrl || '';
  const cachedBackdrop = shouldReplaceBackdrop
    ? chosen.backdropUrl || chosen.posterUrl || item.backdropUrl || ''
    : item.backdropUrl || '';

  const finalPoster = cachedPoster || item.posterUrl || '';
  const finalBackdrop = cachedBackdrop || finalPoster || item.backdropUrl;
  const keepTitle = Boolean(opts?.preserveTitle || item.seasonNumber || item.episodeNumber);
  const canReplaceDescription =
    Boolean(opts?.forceReplaceMetadata) ||
    !keepTitle ||
    isPlaceholderDescription(item.description);

  const nextDescription =
    canReplaceDescription && chosen.description
      ? chosen.description
      : item.description;

  const isHostSource = isHostFolderItem(item);
  const hostClass = isHostSource
    ? resolveHostFolderClassification(item, readHostFolders())
    : null;

  const nextGenre =
    item.mediaKind === 'audio'
      ? sanitizeMusicGenreLabel(decodeId3Genre(item.genre), item) ||
        sanitizeMusicGenreLabel(decodeId3Genre(chosen.genre), item) ||
        sanitizeMusicGenreLabel(decodeId3Genre(hostClass?.genre), item) ||
        undefined
      : hostClass
        ? hostClass.genre
        : opts?.forceReplaceMetadata
          ? chosen.genre || item.genre
          : item.genre || chosen.genre;

  const nextCategory = hostClass
    ? hostClass.category
    : keepTitle
      ? item.category
      : chosen.category || item.category;

  const nextCollectionName = opts?.forceReplaceMetadata
    ? chosen.collectionName || item.collectionName
    : item.collectionName || chosen.collectionName;

  const explicitSourceYear =
    extractExplicitYearFromText(item.filename || '') ||
    extractExplicitYearFromText(item.sourcePath || '') ||
    extractExplicitYearFromText(item.title || '');
  const maxValidSourceYear = new Date().getFullYear() + 2;
  const hasValidExplicitSourceYear =
    Boolean(explicitSourceYear) &&
    item.mediaKind !== 'audio' &&
    !isManualMetadataLocked(item) &&
    explicitSourceYear! >= 1888 &&
    explicitSourceYear! <= maxValidSourceYear;
  const hasLockedYear = Boolean(
    item.yearVerified === true ||
      isManualMetadataLocked(item) ||
      hasValidExplicitSourceYear ||
      (explicitSourceYear && explicitSourceYear === item.year)
  );
  const rawCandidateReleaseDate = extraReleaseDate || chosen.releaseDate;
  const candidateReleaseYear =
    rawCandidateReleaseDate && /^(\d{4})/.test(rawCandidateReleaseDate.trim())
      ? parseInt(rawCandidateReleaseDate.trim().slice(0, 4), 10)
      : undefined;
  const resolvedCandidateYear =
    chosen.year ||
    (candidateReleaseYear && candidateReleaseYear >= 1888 ? candidateReleaseYear : undefined);

  let nextReleaseDate = item.releaseDate;
  let nextYear = item.year || resolvedCandidateYear || new Date().getFullYear();
  let nextYearVerified = item.yearVerified;

  if (opts?.forceReplaceMetadata) {
    nextReleaseDate = rawCandidateReleaseDate || item.releaseDate;
    nextYear = resolvedCandidateYear || item.year || new Date().getFullYear();
    nextYearVerified = Boolean(resolvedCandidateYear || nextReleaseDate || item.yearVerified);
  } else if (hasLockedYear) {
    nextYear = hasValidExplicitSourceYear
      ? explicitSourceYear!
      : item.year || resolvedCandidateYear || new Date().getFullYear();
    nextYearVerified = true;
    if (nextReleaseDate && !nextReleaseDate.trim().startsWith(String(nextYear))) {
      nextReleaseDate = undefined;
    }
    const relMatchesLockedYear =
      Boolean(rawCandidateReleaseDate) &&
      (!candidateReleaseYear || !nextYear || candidateReleaseYear === nextYear);
    if (!nextReleaseDate && relMatchesLockedYear) {
      nextReleaseDate = rawCandidateReleaseDate;
    }
  } else {
    if (resolvedCandidateYear && resolvedCandidateYear >= 1888) {
      nextYear = resolvedCandidateYear;
      nextYearVerified = true;
    }
    const relMatchesNextYear =
      Boolean(rawCandidateReleaseDate) &&
      (!candidateReleaseYear || !nextYear || candidateReleaseYear === nextYear);
    if (!nextReleaseDate && relMatchesNextYear) {
      nextReleaseDate = rawCandidateReleaseDate;
      nextYearVerified = true;
    }
  }

  return {
    ...item,
    title: keepTitle ? item.title : chosen.title || item.title,
    year: nextYear,
    yearVerified: nextYearVerified,
    releaseDate: nextReleaseDate,
    category: nextCategory,
    genre: nextGenre,
    collectionName: nextCollectionName,
    description: nextDescription,
    seriesName:
      nextCategory === 'Séries' ||
      item.seasonNumber !== undefined ||
      item.episodeNumber !== undefined
        ? item.seriesName || chosen.seriesName
        : item.seriesName,
    actors: chosen.actors?.length ? chosen.actors : item.actors,
    posterUrl: finalPoster,
    backdropUrl: finalBackdrop,
    metadataSource: chosen.source,
  };
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(workers);
}

let activeHostSyncCount = 0;
let pendingHostSyncItems = 0;
let hostSyncQueue: Promise<unknown> = Promise.resolve();

function getCatalogItemCanonicalPathKey(
  item: MediaItem,
  folders: HostFolderEntry[]
): string {
  const resolved = resolveMediaFilePath(item, folders);
  if (resolved) {
    return resolveCanonicalHostPathKey(resolved);
  }
  if (item.sourcePath) {
    return resolveCanonicalHostPathKey(item.sourcePath);
  }
  return '';
}

const audioTagProbeStampCache = new Map<string, string>();
const streamBridgeGenreFallbackCache = new Map<string, { stamp: string; genre: string }>();

function applyBackfilledAudioMetadata(
  item: MediaItem,
  probed: ProbedMediaInfo | null | undefined,
  opts: {
    sourceLabel?: string;
    parsedArtistName?: string;
    parsedGenre?: string;
    dirGenre?: string;
    wasPollutedByNonGenrePath?: boolean;
    fileSizeBytes?: number;
    fileChanged?: boolean;
  }
): boolean {
  let updated = false;
  const setIfChanged = <K extends keyof MediaItem>(key: K, nextValue: MediaItem[K]) => {
    if (item[key] !== nextValue) {
      item[key] = nextValue;
      updated = true;
    }
  };

  if (probed) {
    const nextArtist =
      probed.artistName || item.artistName || opts.parsedArtistName;
    if (nextArtist && item.artistName !== nextArtist) {
      setIfChanged('artistName', nextArtist);
    }

    const nextAlbum = probed.albumName || item.collectionName;
    if (nextAlbum && item.collectionName !== nextAlbum) {
      setIfChanged('collectionName', nextAlbum);
    }

    if (probed.title && item.title !== probed.title) {
      setIfChanged('title', probed.title);
    }

    if (probed.durationSec > 0 && (!item.durationSec || opts.fileChanged)) {
      setIfChanged('durationSec', probed.durationSec);
    }

    if (probed.bitrateKbps && (!item.bitrateKbps || opts.fileChanged)) {
      setIfChanged('bitrateKbps', probed.bitrateKbps);
    }

    if (probed.audioCodec && (!item.audioCodec || opts.fileChanged)) {
      setIfChanged('audioCodec', probed.audioCodec);
    }
    if (probed.codec && (!item.codec || opts.fileChanged)) {
      setIfChanged('codec', probed.codec);
    }
    if (probed.container && (!item.container || opts.fileChanged)) {
      setIfChanged('container', probed.container);
    }
    if (
      typeof probed.isLosslessAudio === 'boolean' &&
      (item.isLosslessAudio === undefined || opts.fileChanged)
    ) {
      setIfChanged('isLosslessAudio', probed.isLosslessAudio);
    }
    if (
      probed.resolution &&
      (opts.fileChanged || !item.resolution || item.resolution === 'Audio hôte')
    ) {
      setIfChanged('resolution', probed.resolution);
    }

    if (probed.year && (item.year !== probed.year || !item.yearVerified)) {
      setIfChanged('year', probed.year);
      setIfChanged('yearVerified', true);
    }
  } else if (!item.artistName && opts.parsedArtistName) {
    setIfChanged('artistName', opts.parsedArtistName);
  }

  if (!item.bitrateKbps) {
    const estimated = estimateAudioBitrateKbps(
      opts.fileSizeBytes ?? item.sizeBytes,
      item.durationSec
    );
    if (estimated) {
      setIfChanged('bitrateKbps', estimated);
    }
  }

  const probedAudioGenre = sanitizeMusicGenreLabel(decodeId3Genre(probed?.genre), {
    sourceLabel: opts.sourceLabel ?? item.sourceLabel,
    artistName: probed?.artistName || item.artistName,
    collectionName: probed?.albumName || item.collectionName,
  });
  const cleanedExistingGenre = opts.wasPollutedByNonGenrePath
    ? ''
    : sanitizeMusicGenreLabel(decodeId3Genre(item.genre), {
        sourceLabel: opts.sourceLabel ?? item.sourceLabel,
        artistName: item.artistName,
        collectionName: item.collectionName,
      });
  const nextAudioGenre =
    probedAudioGenre ||
    cleanedExistingGenre ||
    sanitizeMusicGenreLabel(opts.dirGenre || opts.parsedGenre, {
      sourceLabel: opts.sourceLabel ?? item.sourceLabel,
      artistName: item.artistName,
      collectionName: item.collectionName,
    }) ||
    undefined;
  if ((item.genre || undefined) !== nextAudioGenre) {
    setIfChanged('genre', nextAudioGenre);
  }

  const label = opts.sourceLabel || item.sourceLabel || 'Bibliothèque';
  if (item.artistName) {
    const nextSubtitle = item.collectionName
      ? `${item.artistName} · ${item.collectionName}`
      : `${item.artistName} · ${label}`;
    if (
      !item.subtitle ||
      /Fichier source intact$/i.test(item.subtitle) ||
      /Import manuel/i.test(item.subtitle) ||
      updated
    ) {
      if (item.subtitle !== nextSubtitle) {
        setIfChanged('subtitle', nextSubtitle);
      }
    }
  }

  return updated;
}

let audioBackfillInFlight = false;
const audioCoverProbeStampCache = new Map<string, string>();

const AUDIO_BACKFILL_PATCH_KEYS: Array<keyof MediaItem> = [
  'artistName',
  'collectionName',
  'title',
  'durationSec',
  'bitrateKbps',
  'audioCodec',
  'codec',
  'container',
  'isLosslessAudio',
  'resolution',
  'year',
  'yearVerified',
  'genre',
  'subtitle',
  'posterUrl',
];

const GENERIC_ALBUM_COLLECTION_NAMES = new Set([
  'single',
  'singles',
  'compilation',
  'compilations',
  'various',
  'various artists',
  'best of',
  'greatest hits',
  'hits',
  'top',
  'top 40',
  'top 100',
  'playlist',
  'mix',
  'divers',
  'unknown',
  'unknown album',
  'inconnu',
  'album inconnu',
  'album',
  'albums',
  'musique',
  'musiques',
  'music',
  'audio',
  'extrait',
  'demo',
  'nouveautes',
]);

function isGenericAlbumCollectionName(name?: string | null): boolean {
  const norm = normalizeDirectoryToken(String(name || ''));
  return !norm || GENERIC_ALBUM_COLLECTION_NAMES.has(norm);
}

function getAudioAlbumCoverKey(
  item: Pick<MediaItem, 'sourcePath' | 'collectionName' | 'artistName'>
): string {
  if (!item.sourcePath || isGenericAlbumCollectionName(item.collectionName)) return '';
  const dirKey = normalizeHostPathKey(path.dirname(item.sourcePath));
  const artistKey = normalizeDirectoryToken(item.artistName || '');
  const albumKey = normalizeDirectoryToken(item.collectionName || '');
  if (!dirKey || !artistKey || !albumKey) return '';
  return `${dirKey}::${artistKey}::${albumKey}`;
}

async function persistAudioCoverFromFile(
  filePath: string,
  opts?: { allowFolderCover?: boolean }
): Promise<string | null> {
  try {
    let data: Buffer | null = null;
    let ext: 'jpg' | 'png' | 'webp' | 'gif' = 'jpg';

    const embedded = extractEmbeddedAudioCover(filePath);
    if (embedded && embedded.data.length >= 12) {
      data = embedded.data;
      ext = embedded.ext;
    } else {
      const sidecarPath = findSidecarAudioCover(filePath, {
        allowFolderFallback: opts?.allowFolderCover === true,
      });
      if (sidecarPath) {
        const stat = await fs.promises.stat(sidecarPath);
        if (stat.isFile() && stat.size >= 12 && stat.size <= 16 * 1024 * 1024) {
          data = await fs.promises.readFile(sidecarPath);
          const sidecarExt = path.extname(sidecarPath).toLowerCase();
          if (sidecarExt === '.png') ext = 'png';
          else if (sidecarExt === '.webp') ext = 'webp';
          else if (sidecarExt === '.gif') ext = 'gif';
          else ext = 'jpg';
        }
      }
    }

    if (!data || data.length < 12) return null;
    const hash = crypto.createHash('sha1').update(data).digest('hex').slice(0, 20);
    const filename = `audio-${hash}.${ext}`;
    const targetPath = path.join(COVERS_DIR, filename);

    if (!fs.existsSync(targetPath)) {
      await fs.promises.mkdir(COVERS_DIR, { recursive: true });
      const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmpPath, data);
      await fs.promises.rename(tmpPath, targetPath);
    }

    return `/api/covers/${filename}`;
  } catch {
    return null;
  }
}

function flushAudioMetadataBackfillPatches(
  patches: Map<string, Partial<MediaItem>>,
  opts?: { silentRevision?: boolean }
): number {
  if (patches.size === 0) return 0;
  const freshCatalog = readCatalog();
  const replacedCoverUrls = new Set<string>();
  let appliedCount = 0;
  for (const freshItem of freshCatalog) {
    const patch = patches.get(freshItem.id);
    if (!patch || isManualMetadataLocked(freshItem)) continue;
    if (patch.posterUrl && freshItem.posterUrl && patch.posterUrl !== freshItem.posterUrl) {
      replacedCoverUrls.add(freshItem.posterUrl);
    }
    Object.assign(freshItem, patch);
    appliedCount += 1;
  }
  if (appliedCount > 0) {
    for (const oldUrl of replacedCoverUrls) {
      cleanupReplacedCoverFile(oldUrl, freshCatalog, '__cleanup__');
    }
    writeCatalog(freshCatalog, {
      skipWarmup: true,
      silentRevision: opts?.silentRevision ?? true,
    });
  }
  patches.clear();
  return appliedCount;
}

async function backfillMissingAudioMetadataOnStartup(
  shouldStop?: () => boolean
): Promise<void> {
  if (audioBackfillInFlight) return;
  audioBackfillInFlight = true;
  try {
    const folders = readHostFolders();
    const snapshot = readCatalog();
    const siblingAlbumCovers = new Map<string, string>();
    for (const entry of snapshot) {
      if (
        entry.mediaKind === 'audio' &&
        entry.posterUrl &&
        entry.posterUrl.startsWith('/api/covers/audio-') &&
        !isGenericAlbumCollectionName(entry.collectionName)
      ) {
        const key = getAudioAlbumCoverKey(entry);
        if (key && !siblingAlbumCovers.has(key)) {
          siblingAlbumCovers.set(key, entry.posterUrl);
        }
      }
    }

    const pendingPatches = new Map<string, Partial<MediaItem>>();
    let totalUpdatedCount = 0;
    const BATCH_FLUSH_SIZE = 120;

    for (const item of snapshot) {
      if (shouldStop?.()) break;
      if (item.mediaKind !== 'audio' || item.originType === 'url' || item.isSample) continue;
      if (isManualMetadataLocked(item)) continue;

      const filePath = resolveMediaFilePath(item, folders);
      if (!filePath) continue;

      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(filePath);
        if (!stat.isFile()) continue;
      } catch {
        continue;
      }

      const stamp = `${stat.size}:${Math.round(stat.mtimeMs)}`;
      const needsTagProbe = audioTagProbeStampCache.get(item.id) !== stamp;
      const needsCoverProbe = audioCoverProbeStampCache.get(item.id) !== stamp;
      if (!needsTagProbe && !needsCoverProbe) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        continue;
      }

      const beforeSnapshot = { ...item };
      let changed = false;

      if (needsTagProbe) {
        const embeddedTags = readEmbeddedAudioTags(filePath);
        const embeddedGenre = decodeId3Genre(embeddedTags?.genre);
        const hasValidEmbeddedGenre = Boolean(
          sanitizeMusicGenreLabel(embeddedGenre, {
            sourceLabel: item.sourceLabel,
            artistName: embeddedTags?.artistName || item.artistName,
            collectionName: embeddedTags?.albumName || item.collectionName,
          })
        );
        const missingDurationOrCodec = !item.durationSec || !item.bitrateKbps || !item.audioCodec;
        const missingCoreTags =
          !embeddedTags?.title ||
          !embeddedTags?.artistName ||
          !embeddedTags?.albumName ||
          !hasValidEmbeddedGenre ||
          !embeddedTags?.year;
        const probed =
          missingDurationOrCodec || missingCoreTags
            ? await probeMediaFileAsync(filePath)
            : ({
                durationSec: embeddedTags?.durationSec || item.durationSec || 0,
                resolution: item.resolution || 'Audio HQ',
                codec: embeddedTags?.codec || item.codec || path.extname(filePath).replace('.', '').toUpperCase(),
                audioCodec: embeddedTags?.codec || item.audioCodec,
                audioTracks: item.audioTracks || [],
                container: item.container || path.extname(filePath).replace('.', '').toUpperCase(),
                bitrateKbps: embeddedTags?.bitrateKbps || item.bitrateKbps,
                isLosslessAudio: Boolean(embeddedTags?.isLosslessAudio ?? item.isLosslessAudio),
                title: embeddedTags?.title,
                artistName: embeddedTags?.artistName,
                albumName: embeddedTags?.albumName,
                genre: embeddedGenre,
                year: embeddedTags?.year,
              } satisfies ProbedMediaInfo);

        const dirCtx = extractDirectoryMediaContext({
          sourcePath: filePath,
          sourceLabel: item.sourceLabel,
          title: item.title,
          seriesName: item.seriesName,
          filename: item.filename,
          mediaKind: 'audio',
        });
        if (
          applyBackfilledAudioMetadata(item, probed, {
            sourceLabel: item.sourceLabel,
            dirGenre: dirCtx.genre,
            fileSizeBytes: stat.size,
          })
        ) {
          changed = true;
        }
        audioTagProbeStampCache.set(item.id, stamp);
      }

      if (needsCoverProbe) {
        const extractedUrl = await persistAudioCoverFromFile(filePath, {
          allowFolderCover: false,
        });
        const albumKey = getAudioAlbumCoverKey(item);
        if (extractedUrl) {
          if (item.posterUrl !== extractedUrl) {
            item.posterUrl = extractedUrl;
            changed = true;
          }
          if (albumKey) {
            siblingAlbumCovers.set(albumKey, extractedUrl);
          }
        } else if (!item.posterUrl && albumKey && siblingAlbumCovers.has(albumKey)) {
          item.posterUrl = siblingAlbumCovers.get(albumKey) || '';
          if (item.posterUrl) changed = true;
        }
        audioCoverProbeStampCache.set(item.id, stamp);
      }

      if (changed) {
        const patch: Partial<MediaItem> = {};
        for (const key of AUDIO_BACKFILL_PATCH_KEYS) {
          if (item[key] !== beforeSnapshot[key]) {
            (patch as Record<string, unknown>)[key] = item[key];
          }
        }
        if (Object.keys(patch).length > 0) {
          pendingPatches.set(item.id, patch);
          if (pendingPatches.size >= BATCH_FLUSH_SIZE) {
            totalUpdatedCount += flushAudioMetadataBackfillPatches(pendingPatches, {
              silentRevision: true,
            });
          }
        }
      }

      // Yield between probed tracks so /api/health, UI requests, and streams remain instantaneous
      await new Promise<void>((resolve) => setTimeout(resolve, 15));
    }

    if (pendingPatches.size > 0) {
      totalUpdatedCount += flushAudioMetadataBackfillPatches(pendingPatches, {
        silentRevision: true,
      });
    }

    if (totalUpdatedCount > 0) {
      bumpCatalogRevision();
      console.log(`[PlayOn] Synced embedded metadata/artwork for ${totalUpdatedCount} audio track(s).`);
    }
  } catch (err) {
    console.warn('[PlayOn] Audio metadata startup backfill failed:', err);
  } finally {
    audioBackfillInFlight = false;
  }
}

function syncHostFoldersInternal(targetFolderId?: string): Promise<{
  syncedFolders: number;
  addedCount: number;
  removedCount: number;
  updatedCount: number;
  totalCount: number;
  items: MediaItem[];
  folders: HostFolderEntry[];
}> {
  const run = hostSyncQueue.then(() => runSyncHostFoldersInternal(targetFolderId));
  hostSyncQueue = run.catch(() => {});
  return run;
}

async function runSyncHostFoldersInternal(targetFolderId?: string): Promise<{
  syncedFolders: number;
  addedCount: number;
  removedCount: number;
  updatedCount: number;
  totalCount: number;
  items: MediaItem[];
  folders: HostFolderEntry[];
}> {
  activeHostSyncCount += 1;
  try {
  const folders = readHostFolders();
  let catalog = readCatalog();
  const targetFolders = targetFolderId
    ? folders.filter((f) => f.id === targetFolderId)
    : folders;

  const pruned = pruneMissingHostMedia(catalog, targetFolders);
  catalog = pruned.items;
  let removedCount = pruned.removedCount;
  const availableTargetFolders = targetFolders.filter((folder) => isExistingDirectory(folder.path));

  const withoutAuxiliary = catalog.filter((item) => {
    if (
      item.originType !== 'host-folder' ||
      !item.sourcePath ||
      isManualMetadataLocked(item)
    ) {
      return true;
    }
    const matchingFolder = availableTargetFolders
      .filter((folder) => isPathInsideDir(item.sourcePath!, folder.path))
      .sort((a, b) => path.resolve(b.path).length - path.resolve(a.path).length)[0];
    if (!matchingFolder) return true;
    const rel = path.relative(path.resolve(matchingFolder.path), path.resolve(item.sourcePath));
    if (isAuxiliaryHostRelativePath(rel)) {
      removedCount += 1;
      return false;
    }
    return true;
  });
  catalog = withoutAuxiliary;

  const initialDedup = deduplicateCatalogItems(catalog, (item) =>
    getCatalogItemCanonicalPathKey(item, folders)
  );
  if (initialDedup.removedCount > 0) {
    catalog = initialDedup.items;
    removedCount += initialDedup.removedCount;
    for (const dup of initialDedup.removedItems) {
      cleanupReplacedCoverFile(dup.posterUrl, catalog, dup.id);
      cleanupReplacedCoverFile(dup.backdropUrl, catalog, dup.id);
    }
  }

  let updatedCount = 0;
  const existingFolders = availableTargetFolders;

  const catalogByPathKey = new Map<string, MediaItem>();
  for (const c of catalog) {
    const key = getCatalogItemCanonicalPathKey(c, folders);
    if (key && !catalogByPathKey.has(key)) {
      catalogByPathKey.set(key, c);
    }
  }
  const seenCanonicalFilesInRun = new Set<string>();

  const newlyAdded: MediaItem[] = [];
  cleanupStalePlayonTempFiles(
    existingFolders.map((folder) => folder.path),
    { minAgeMs: 5 * 60 * 1000 }
  );
  for (const folder of existingFolders) {
    const resolvedDir = path.resolve(folder.path);
    const files = collectMediaFilesRecursive(resolvedDir, 6);
    const dirMediaCounts = new Map<string, number>();
    for (const fPath of files) {
      const parent = normalizeHostPathKey(path.dirname(fPath));
      dirMediaCounts.set(parent, (dirMediaCounts.get(parent) || 0) + 1);
    }
    let folderTotalPresent = 0;

    for (const fullFilePath of files) {
      if (!isPathInsideDir(fullFilePath, resolvedDir)) continue;
      folderTotalPresent += 1;

      const fileKey = resolveCanonicalHostPathKey(fullFilePath);
      if (fileKey && seenCanonicalFilesInRun.has(fileKey)) continue;
      if (fileKey) seenCanonicalFilesInRun.add(fileKey);

      const siblingCount = dirMediaCounts.get(normalizeHostPathKey(path.dirname(fullFilePath))) || 1;
      const filename = path.basename(fullFilePath);
      const ext = path.extname(filename).toLowerCase();
      const mediaKind: MediaKind = AUDIO_EXTS.has(ext) ? 'audio' : 'video';
      const parsed = parseMediaFromPath(
        fullFilePath,
        resolvedDir,
        folder.defaultCategory,
        mediaKind,
        siblingCount
      );
      const existingMatch = fileKey ? catalogByPathKey.get(fileKey) : undefined;
      if (existingMatch) {
        let itemUpdated = false;
        let existingStat: fs.Stats | null = null;
        let fileChanged = false;
        let reprobedForExisting: ProbedMediaInfo | null | undefined = undefined;
        try {
          const stat = fs.statSync(fullFilePath);
          existingStat = stat;
          fileChanged =
            (typeof existingMatch.sizeBytes === 'number' &&
              existingMatch.sizeBytes > 0 &&
              stat.size !== existingMatch.sizeBytes) ||
            (typeof existingMatch.fileMtimeMs === 'number' &&
              Math.round(stat.mtimeMs) !== existingMatch.fileMtimeMs);
          if (fileChanged) {
            const reprobed = await probeMediaFileAsync(fullFilePath);
            await new Promise<void>((resolve) => setImmediate(resolve));
            reprobedForExisting = reprobed;
            if (reprobed) {
              existingMatch.videoCodec = reprobed.videoCodec;
              existingMatch.audioCodec = reprobed.audioCodec;
              existingMatch.codec = reprobed.codec || existingMatch.codec;
              existingMatch.resolution = reprobed.resolution || existingMatch.resolution;
              existingMatch.durationSec = reprobed.durationSec || existingMatch.durationSec;
              existingMatch.width = reprobed.width;
              existingMatch.height = reprobed.height;
              existingMatch.container = reprobed.container || existingMatch.container;
              existingMatch.bitDepth = reprobed.bitDepth;
              existingMatch.audioTracks = reprobed.audioTracks;
              existingMatch.bitrateKbps = reprobed.bitrateKbps;
              existingMatch.isLosslessAudio = reprobed.isLosslessAudio;
            }
            existingMatch.sizeBytes = stat.size;
            existingMatch.fileMtimeMs = Math.round(stat.mtimeMs);
            itemUpdated = true;
          } else if (existingMatch.fileMtimeMs === undefined) {
            existingMatch.fileMtimeMs = Math.round(stat.mtimeMs);
            itemUpdated = true;
          }
        } catch {
          // Ignore non-fatal stat error on existing entry
        }
        const preferredFolder =
          findMatchingHostFolder(fullFilePath, existingMatch.sourceFolderId, folders) || folder;
        if (
          existingMatch.sourceFolderId !== preferredFolder.id ||
          existingMatch.sourceLabel !== preferredFolder.label ||
          existingMatch.originType !== 'host-folder'
        ) {
          existingMatch.sourceFolderId = preferredFolder.id;
          existingMatch.sourceLabel = preferredFolder.label;
          existingMatch.originType = 'host-folder';
          itemUpdated = true;
        }
        if (existingMatch.mediaKind === 'video') {
          const nextCategory = parsed.detectedCategory || existingMatch.category;
          if (existingMatch.category !== nextCategory) {
            existingMatch.category = nextCategory;
            itemUpdated = true;
          }
          if (
            existingMatch.metadataSource !== 'Manuel' &&
            existingMatch.metadataSource !== 'Upload local'
          ) {
            const isStandaloneNonSeries =
              (nextCategory === 'Film' || nextCategory === 'Documentaire') &&
              parsed.seasonNumber === undefined &&
              parsed.episodeNumber === undefined &&
              existingMatch.seasonNumber === undefined &&
              existingMatch.episodeNumber === undefined;
            const nextSeriesName =
              parsed.seriesName || (isStandaloneNonSeries ? undefined : existingMatch.seriesName);
            const nextSeasonNumber =
              parsed.seasonNumber ??
              (nextCategory === 'Film' ? undefined : existingMatch.seasonNumber);
            const nextEpisodeNumber =
              parsed.episodeNumber ??
              (nextCategory === 'Film' ? undefined : existingMatch.episodeNumber);
            if (existingMatch.seriesName !== nextSeriesName) {
              existingMatch.seriesName = nextSeriesName;
              itemUpdated = true;
            }
            if (existingMatch.seasonNumber !== nextSeasonNumber) {
              existingMatch.seasonNumber = nextSeasonNumber;
              itemUpdated = true;
            }
            if (existingMatch.episodeNumber !== nextEpisodeNumber) {
              existingMatch.episodeNumber = nextEpisodeNumber;
              itemUpdated = true;
            }
          }
        }
        const explicitExistingYear =
          existingMatch.mediaKind === 'audio'
            ? reprobedForExisting?.year || parsed.year
            : parsed.year || reprobedForExisting?.year;
        const hasParsedVideoYear = existingMatch.mediaKind !== 'audio' && Boolean(parsed.year);
        if (explicitExistingYear && !isManualMetadataLocked(existingMatch)) {
          if (
            (hasParsedVideoYear || !existingMatch.yearVerified) &&
            existingMatch.year !== explicitExistingYear
          ) {
            existingMatch.year = explicitExistingYear;
            if (
              existingMatch.releaseDate &&
              !existingMatch.releaseDate.startsWith(String(explicitExistingYear))
            ) {
              existingMatch.releaseDate = undefined;
            }
            existingMatch.yearVerified = true;
            itemUpdated = true;
          } else if (!existingMatch.yearVerified && existingMatch.year === explicitExistingYear) {
            existingMatch.yearVerified = true;
            itemUpdated = true;
          }
        }
        const dirCtx = extractDirectoryMediaContext({
          sourcePath: fullFilePath,
          rootFolderPath: resolvedDir,
          sourceLabel: folder.label,
          title: existingMatch.title,
          seriesName: existingMatch.seriesName,
          filename: existingMatch.filename,
          mediaKind: existingMatch.mediaKind,
        });
        if (existingMatch.mediaKind === 'audio') {
          if (!isManualMetadataLocked(existingMatch)) {
            const stamp = existingStat
              ? `${existingStat.size}:${Math.round(existingStat.mtimeMs)}`
              : '';
            const missingValidAudioGenre = !sanitizeMusicGenreLabel(
              decodeId3Genre(existingMatch.genre),
              {
                sourceLabel: folder.label,
                artistName: existingMatch.artistName,
                collectionName: existingMatch.collectionName,
              }
            );
            const needsAudioProbe =
              fileChanged ||
              missingValidAudioGenre ||
              !stamp ||
              audioTagProbeStampCache.get(existingMatch.id) !== stamp;
            if (needsAudioProbe) {
              if (reprobedForExisting === undefined) {
                reprobedForExisting = await probeMediaFileAsync(fullFilePath);
                await new Promise<void>((resolve) => setImmediate(resolve));
              }
              if (stamp) {
                audioTagProbeStampCache.set(existingMatch.id, stamp);
              }
            }
            if (
              applyBackfilledAudioMetadata(existingMatch, reprobedForExisting, {
                sourceLabel: folder.label,
                parsedArtistName: parsed.artistName,
                parsedGenre: parsed.detectedGenre,
                dirGenre: dirCtx.genre,
                wasPollutedByNonGenrePath: false,
                fileSizeBytes: existingStat?.size,
                fileChanged,
              })
            ) {
              itemUpdated = true;
            }
            if (
              fileChanged ||
              !existingMatch.posterUrl ||
              !stamp ||
              audioCoverProbeStampCache.get(existingMatch.id) !== stamp
            ) {
              const extractedCover = await persistAudioCoverFromFile(fullFilePath, {
                allowFolderCover: false,
              });
              if (extractedCover && existingMatch.posterUrl !== extractedCover) {
                const previousCover = existingMatch.posterUrl;
                existingMatch.posterUrl = extractedCover;
                if (previousCover) {
                  cleanupReplacedCoverFile(previousCover, catalog, existingMatch.id);
                }
                itemUpdated = true;
              }
              if (stamp) {
                audioCoverProbeStampCache.set(existingMatch.id, stamp);
              }
              await new Promise<void>((resolve) => setImmediate(resolve));
            }
          }
        } else {
          const expectedHostGenre = dirCtx.genre || parsed.detectedGenre || undefined;
          if (
            !isManualMetadataLocked(existingMatch) &&
            (existingMatch.genre || undefined) !== expectedHostGenre
          ) {
            existingMatch.genre = expectedHostGenre;
            itemUpdated = true;
          }
        }
        if (itemUpdated) updatedCount += 1;
        continue;
      }
      if (fileKey && catalogByPathKey.has(fileKey)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullFilePath);
      } catch {
        continue;
      }

      const probed = await probeMediaFileAsync(fullFilePath);
      await new Promise<void>((resolve) => setImmediate(resolve));
      const audioMetadata = mediaKind === 'audio' ? probed : null;
      const resolvedArtistName = audioMetadata?.artistName || parsed.artistName;
      const resolvedAlbumName = audioMetadata?.albumName;
      const resolvedDurationSec = probed?.durationSec || 0;
      const resolvedBitrateKbps =
        probed?.bitrateKbps ||
        (mediaKind === 'audio'
          ? estimateAudioBitrateKbps(stat.size, resolvedDurationSec)
          : undefined);
      const initialGenre =
        mediaKind === 'audio'
          ? sanitizeMusicGenreLabel(audioMetadata?.genre, {
              sourceLabel: folder.label,
              artistName: resolvedArtistName,
              collectionName: resolvedAlbumName,
            }) ||
            sanitizeMusicGenreLabel(parsed.detectedGenre, {
              sourceLabel: folder.label,
              artistName: resolvedArtistName,
              collectionName: resolvedAlbumName,
            }) ||
            undefined
          : audioMetadata?.genre || parsed.detectedGenre || undefined;

      const extractedAudioCover =
        mediaKind === 'audio'
          ? await persistAudioCoverFromFile(fullFilePath, { allowFolderCover: false })
          : null;
      const explicitScannedYear =
        mediaKind === 'audio'
          ? probed?.year || parsed.year
          : parsed.year || probed?.year;
      const item: MediaItem = {
        id: `host-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
        title: audioMetadata?.title || parsed.cleanTitle,
        subtitle:
          parsed.seasonNumber && parsed.episodeNumber
            ? `${parsed.seriesName || parsed.cleanTitle} · S${String(parsed.seasonNumber).padStart(2, '0')}E${String(parsed.episodeNumber).padStart(2, '0')}`
            : resolvedArtistName
              ? resolvedAlbumName
                ? `${resolvedArtistName} · ${resolvedAlbumName}`
                : `${resolvedArtistName} · ${folder.label}`
              : `${folder.label} · Fichier source intact`,
        description: `Indexé depuis ${folder.label} (${filename}).`,
        category: parsed.detectedCategory || (mediaKind === 'audio' ? 'Musique' : folder.defaultCategory),
        genre: initialGenre,
        mediaKind,
        seriesName: parsed.seriesName,
        artistName: resolvedArtistName,
        collectionName: resolvedAlbumName,
        seasonNumber: parsed.seasonNumber,
        episodeNumber: parsed.episodeNumber,
        year: explicitScannedYear || new Date(stat.mtimeMs).getFullYear(),
        yearVerified: Boolean(explicitScannedYear),
        durationSec: resolvedDurationSec,
        resolution:
          probed?.resolution || (mediaKind === 'audio' ? 'Audio hôte' : 'Flux hôte'),
        codec: probed?.codec || ext.replace('.', '').toUpperCase(),
        videoCodec: probed?.videoCodec,
        audioCodec: probed?.audioCodec,
        bitDepth: probed?.bitDepth,
        audioTracks: probed?.audioTracks,
        container: probed?.container || ext.replace('.', '').toUpperCase(),
        width: probed?.width,
        height: probed?.height,
        bitrateKbps: resolvedBitrateKbps,
        isLosslessAudio: probed?.isLosslessAudio,
        sizeBytes: stat.size,
        fileMtimeMs: Math.round(stat.mtimeMs),
        filename,
        sourcePath: fullFilePath,
        sourceFolderId: folder.id,
        sourceLabel: folder.label,
        originType: 'host-folder',
        posterUrl: extractedAudioCover || '',
        createdAt: new Date().toISOString(),
        isSample: false,
        visibility: folder.visibility,
      };
      newlyAdded.push(item);
      catalog.unshift(item);
      if (fileKey) {
        catalogByPathKey.set(fileKey, item);
      }
    }

    const folderIdx = folders.findIndex((f) => f.id === folder.id);
    if (folderIdx >= 0) {
      folders[folderIdx] = {
        ...folders[folderIdx],
        lastScanCount: folderTotalPresent,
        existsOnHost: true,
      };
    }
  }

  // Automatically fetch cover & banner for all newly added items + existing items missing artwork,
  // while strictly preserving directory-derived titles and manual admin overrides.
  const nowMs = Date.now();
  const currentYear = new Date(nowMs).getFullYear();
  const newlyAddedIds = new Set(newlyAdded.map((n) => n.id));
  const toEnrich = [
    ...newlyAdded.filter(isAutomaticMetadataEnrichmentAllowed),
    ...catalog.filter((c) => {
      if (newlyAddedIds.has(c.id)) return false;
      if (!isAutomaticMetadataEnrichmentAllowed(c)) return false;
      if (c.originType === 'url' || c.isSample) return false;
      if (isManualMetadataLocked(c)) return false;
      const needsArtwork = !c.posterUrl || !c.backdropUrl;
      const needsGenreMetadata = !isHostFolderItem(c) && !c.genre;
      const needsMetadata =
        isPlaceholderDescription(c.description) || needsGenreMetadata || !c.actors?.length;
      const needsCurrentYearReleaseDate =
        c.category === 'Film' && c.year === currentYear && !c.releaseDate;
      if (!needsArtwork && !needsMetadata && !needsCurrentYearReleaseDate) return false;
      const lastFail = metadataLookupCooldown.get(c.id);
      if (lastFail && nowMs - lastFail < METADATA_COOLDOWN_MS) return false;
      return true;
    }),
  ];

  if (toEnrich.length > 0) {
    pendingHostSyncItems += toEnrich.length;
    const batchLookupCache = new Map<string, Promise<MetadataCandidate[]>>();
    await runWithConcurrency(toEnrich, 4, async (target) => {
      try {
        const enriched = await applyMetadataCandidateToItem(target, undefined, {
          preserveTitle: true,
          batchLookupCache,
        });
        if (!enriched.posterUrl && !enriched.backdropUrl) {
          metadataLookupCooldown.set(target.id, Date.now());
        } else {
          metadataLookupCooldown.delete(target.id);
        }
        const idx = catalog.findIndex((c) => c.id === target.id);
        if (idx >= 0) {
          catalog[idx] = enriched;
        }
        const addedIdx = newlyAdded.findIndex((c) => c.id === target.id);
        if (addedIdx >= 0) {
          newlyAdded[addedIdx] = enriched;
        }
      } catch {
        metadataLookupCooldown.set(target.id, Date.now());
      } finally {
        pendingHostSyncItems = Math.max(0, pendingHostSyncItems - 1);
      }
    });
  }

  const finalDedup = deduplicateCatalogItems(catalog, (item) =>
    getCatalogItemCanonicalPathKey(item, folders)
  );
  if (finalDedup.removedCount > 0) {
    catalog = finalDedup.items;
    removedCount += finalDedup.removedCount;
  }

  if (
    newlyAdded.length > 0 ||
    removedCount > 0 ||
    updatedCount > 0 ||
    toEnrich.length > 0 ||
    existingFolders.length > 0
  ) {
    writeCatalog(catalog);
    writeHostFolders(folders);
  }

  return {
    syncedFolders: existingFolders.length,
    addedCount: newlyAdded.length,
    removedCount,
    updatedCount,
    totalCount: catalog.length,
    items: newlyAdded,
    folders,
  };
  } finally {
    activeHostSyncCount = Math.max(0, activeHostSyncCount - 1);
    if (activeHostSyncCount === 0) {
      pendingHostSyncItems = 0;
    }
  }
}

function getLanUrls(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const preferred: string[] = [];
  const linkLocal: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        const url = `http://${entry.address}:${port}`;
        if (entry.address.startsWith('169.254.')) {
          if (!linkLocal.includes(url)) linkLocal.push(url);
        } else if (!preferred.includes(url)) {
          preferred.push(url);
        }
      }
    }
  }
  return [...preferred, ...linkLocal];
}

function sanitizeSafeExternalUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function getContentTypeForExt(ext: string): string {
  const mimeMap: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.ts': 'video/mp2t',
    '.m2ts': 'video/mp2t',
    '.wmv': 'video/x-ms-wmv',
    '.flv': 'video/x-flv',
    '.ogv': 'video/ogg',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.ac3': 'audio/ac3',
    '.eac3': 'audio/eac3',
    '.dts': 'audio/vnd.dts',
    '.alac': 'audio/mp4',
    '.opus': 'audio/opus',
    '.wma': 'audio/x-ms-wma',
    '.aiff': 'audio/aiff',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
  };
  return mimeMap[ext.toLowerCase()] || 'application/octet-stream';
}

function streamRangeFile(filePath: string, req: Request, res: Response): void {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = getContentTypeForExt(ext);
  const isExplicitDownload = req.query.download === '1';
  const rawUa = String(req.headers['user-agent'] || '');
  const isAppleWebKitClient =
    /iPhone|iPad|iPod/i.test(rawUa) ||
    (/^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(rawUa) && !/android/i.test(rawUa));
  const MAX_WEBKIT_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MB progressive chunks for Apple AVPlayer only

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
  const isDlnaRequest =
    req.query.dlna === '1' ||
    Boolean(req.headers['getcontentfeatures.dlna.org'] || req.headers['transfermode.dlna.org']);
  if (isDlnaRequest) {
    res.setHeader('transferMode.dlna.org', 'Streaming');
    res.setHeader(
      'contentFeatures.dlna.org',
      'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000'
    );
    res.setHeader('realTimeInfo.dlna.org', 'DLNA.ORG_TLAG=*');
  }

  if (req.method === 'HEAD') {
    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    res.end();
    return;
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const range = parseByteRangeHeader(rangeHeader, fileSize);
    if (!range) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const { start } = range;
    let { end } = range;

    const isOpenEndedRange = /^bytes=\d+-$/i.test(rangeHeader.trim());
    if (
      !isExplicitDownload &&
      isAppleWebKitClient &&
      isOpenEndedRange &&
      fileSize > MAX_WEBKIT_CHUNK_BYTES
    ) {
      end = Math.min(start + MAX_WEBKIT_CHUNK_BYTES - 1, fileSize - 1);
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(chunkSize));

    const stream = fs.createReadStream(filePath, { start, end });
    const destroyRangeStream = () => {
      stream.destroy();
    };
    req.on('aborted', destroyRangeStream);
    res.on('close', destroyRangeStream);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  } else {
    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    const stream = fs.createReadStream(filePath);
    const destroyFullStream = () => {
      stream.destroy();
    };
    req.on('aborted', destroyFullStream);
    res.on('close', destroyFullStream);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  }
}

// Automatic External HTTPS Manager (Tailscale Funnel default)
let tunnelProcess: ChildProcess | null = null;
const tunnelState: TunnelStatus = {
  engine: 'tailscale',
  installed: false,
  running: false,
  publicUrl: '',
  lastError: '',
};

function getWritableCloudflaredBinPath(): string {
  const appBinDir = path.resolve(APP_ROOT, 'bin');
  if (isDirWritable(appBinDir)) {
    return path.join(appBinDir, 'cloudflared.exe');
  }
  const fallbackBase =
    process.env.LOCALAPPDATA || path.join(os.homedir(), '.playon');
  const userBinDir = path.resolve(fallbackBase, 'PlayOnHostAdmin', 'bin');
  fs.mkdirSync(userBinDir, { recursive: true });
  return path.join(userBinDir, 'cloudflared.exe');
}

function findCloudflaredBinary(): string | null {
  const candidates = [
    path.resolve(APP_ROOT, 'bin', 'cloudflared.exe'),
    path.resolve(process.cwd(), 'bin', 'cloudflared.exe'),
    path.resolve(
      process.env.LOCALAPPDATA || path.join(os.homedir(), '.playon'),
      'PlayOnHostAdmin',
      'bin',
      'cloudflared.exe'
    ),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const check = spawnSync(
    process.platform === 'win32' ? 'where' : 'which',
    ['cloudflared'],
    { encoding: 'utf8' }
  );
  if (check.status === 0 && check.stdout.trim()) {
    return check.stdout.trim().split(/\r?\n/)[0];
  }
  return null;
}

tunnelState.installed = Boolean(findCloudflaredBinary());

let cloudflaredDownloadPromise: Promise<string | null> | null = null;

function ensureWindowsCloudflaredAsync(): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const existing = findCloudflaredBinary();
  if (existing) return Promise.resolve(existing);
  if (cloudflaredDownloadPromise) return cloudflaredDownloadPromise;

  cloudflaredDownloadPromise = (async () => {
    const targetPath = getWritableCloudflaredBinPath();
    const tmpPath = `${targetPath}.downloading`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90_000);
      const res = await fetch(
        'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe',
        { signal: controller.signal, redirect: 'follow' }
      );
      clearTimeout(timer);
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }
      await pipeline(
        Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream),
        fs.createWriteStream(tmpPath)
      );
      fs.renameSync(tmpPath, targetPath);
      tunnelState.installed = true;
      tunnelState.lastError = '';
      return targetPath;
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      tunnelState.lastError = `Téléchargement cloudflared différé (LAN actif) : ${err instanceof Error ? err.message : String(err)}`;
      return null;
    } finally {
      cloudflaredDownloadPromise = null;
    }
  })();

  return cloudflaredDownloadPromise;
}

const CLOUDFLARE_TOKEN_REGEX = /^[A-Za-z0-9_=-]{20,512}$/;

const execFileAsync = promisify(execFile);
let cachedTailscaleBin: string | null | undefined;
let cachedTailscaleInfo: { installed: boolean; funnelUrl: string } | null = null;
let cachedTailscaleInfoAt = 0;
let tailscaleRefreshInFlight: Promise<void> | null = null;
const TAILSCALE_INFO_CACHE_TTL_MS = 30_000;

function findTailscaleBinary(): string | null {
  if (cachedTailscaleBin !== undefined) return cachedTailscaleBin;
  const localAppData = process.env.LOCALAPPDATA || '';
  const programData = process.env.ProgramData || '';
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Tailscale\\tailscale.exe',
          'C:\\Program Files (x86)\\Tailscale\\tailscale.exe',
          ...(localAppData ? [path.join(localAppData, 'Tailscale', 'tailscale.exe')] : []),
          ...(programData ? [path.join(programData, 'Tailscale', 'tailscale.exe')] : []),
        ]
      : ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      cachedTailscaleBin = candidate;
      return candidate;
    }
  }
  const check = spawnSync(
    process.platform === 'win32' ? 'where' : 'which',
    ['tailscale'],
    { encoding: 'utf8', timeout: 1500 }
  );
  if (check.status === 0 && check.stdout?.trim()) {
    cachedTailscaleBin = check.stdout.trim().split(/\r?\n/)[0];
    return cachedTailscaleBin;
  }
  cachedTailscaleBin = null;
  return null;
}

async function probeTailscaleInfoAsync(): Promise<{ installed: boolean; funnelUrl: string }> {
  const bin = findTailscaleBinary();
  if (!bin) return { installed: false, funnelUrl: '' };
  try {
    const { stdout: statusOut } = await execFileAsync(bin, ['status', '--json'], {
      encoding: 'utf8',
      timeout: 1500,
    });
    if (!statusOut) return { installed: true, funnelUrl: '' };
    const parsed = JSON.parse(statusOut) as {
      BackendState?: string;
      Self?: { DNSName?: string };
    };
    const rawDns = (parsed.Self?.DNSName || '').trim().replace(/\.$/, '');
    if (!rawDns || parsed.BackendState !== 'Running') {
      return { installed: true, funnelUrl: '' };
    }
    try {
      const { stdout: funnelJsonOut } = await execFileAsync(bin, ['funnel', 'status', '--json'], {
        encoding: 'utf8',
        timeout: 1500,
      });
      if (funnelJsonOut?.trim()) {
        const funnelObj = JSON.parse(funnelJsonOut) as {
          AllowFunnel?: Record<string, boolean>;
        };
        const hasFunnelAllow = Object.values(funnelObj.AllowFunnel || {}).some((v) => v === true);
        if (hasFunnelAllow) {
          return { installed: true, funnelUrl: `https://${rawDns}` };
        }
      }
    } catch {
      // Fall back to text status output below
    }
    try {
      const { stdout: fOut, stderr: fErr } = await execFileAsync(bin, ['funnel', 'status'], {
        encoding: 'utf8',
        timeout: 1500,
      });
      const funnelText = `${fOut || ''}\n${fErr || ''}`;
      if (
        /Funnel on/i.test(funnelText) ||
        funnelText.includes(`:${PORT}`) ||
        funnelText.includes(rawDns)
      ) {
        return { installed: true, funnelUrl: `https://${rawDns}` };
      }
    } catch {
      // Ignore funnel status error
    }
    return { installed: true, funnelUrl: '' };
  } catch {
    return { installed: true, funnelUrl: '' };
  }
}

function detectTailscaleInfo(): { installed: boolean; funnelUrl: string } {
  const now = Date.now();
  if (cachedTailscaleInfo && now - cachedTailscaleInfoAt < TAILSCALE_INFO_CACHE_TTL_MS) {
    return cachedTailscaleInfo;
  }

  if (cachedTailscaleInfo) {
    if (!tailscaleRefreshInFlight) {
      tailscaleRefreshInFlight = probeTailscaleInfoAsync()
        .then((info) => {
          cachedTailscaleInfo = info;
          cachedTailscaleInfoAt = Date.now();
        })
        .catch(() => {})
        .finally(() => {
          tailscaleRefreshInFlight = null;
        });
    }
    return cachedTailscaleInfo;
  }

  const bin = findTailscaleBinary();
  if (!bin) {
    cachedTailscaleInfo = { installed: false, funnelUrl: '' };
    cachedTailscaleInfoAt = now;
    return cachedTailscaleInfo;
  }
  try {
    const statusRes = spawnSync(bin, ['status', '--json'], {
      encoding: 'utf8',
      timeout: 1500,
    });
    if (statusRes.status !== 0 || !statusRes.stdout) {
      cachedTailscaleInfo = { installed: true, funnelUrl: '' };
      cachedTailscaleInfoAt = now;
      return cachedTailscaleInfo;
    }
    const parsed = JSON.parse(statusRes.stdout) as {
      BackendState?: string;
      Self?: { DNSName?: string };
    };
    const rawDns = (parsed.Self?.DNSName || '').trim().replace(/\.$/, '');
    if (!rawDns || parsed.BackendState !== 'Running') {
      cachedTailscaleInfo = { installed: true, funnelUrl: '' };
      cachedTailscaleInfoAt = now;
      return cachedTailscaleInfo;
    }
    const funnelJsonRes = spawnSync(bin, ['funnel', 'status', '--json'], {
      encoding: 'utf8',
      timeout: 1500,
    });
    if (funnelJsonRes.status === 0 && funnelJsonRes.stdout?.trim()) {
      try {
        const funnelObj = JSON.parse(funnelJsonRes.stdout) as {
          AllowFunnel?: Record<string, boolean>;
          Web?: Record<string, unknown>;
        };
        const allowMap = funnelObj.AllowFunnel || {};
        const hasFunnelAllow = Object.values(allowMap).some((v) => v === true);
        if (hasFunnelAllow) {
          cachedTailscaleInfo = { installed: true, funnelUrl: `https://${rawDns}` };
          cachedTailscaleInfoAt = now;
          return cachedTailscaleInfo;
        }
      } catch {
        // Fall back to text status output below
      }
    }
    const funnelRes = spawnSync(bin, ['funnel', 'status'], {
      encoding: 'utf8',
      timeout: 1500,
    });
    const funnelText = `${funnelRes.stdout || ''}\n${funnelRes.stderr || ''}`;
    if (
      funnelRes.status === 0 &&
      (/Funnel on/i.test(funnelText) ||
        funnelText.includes(`:${PORT}`) ||
        funnelText.includes(rawDns))
    ) {
      cachedTailscaleInfo = { installed: true, funnelUrl: `https://${rawDns}` };
      cachedTailscaleInfoAt = now;
      return cachedTailscaleInfo;
    }
    cachedTailscaleInfo = { installed: true, funnelUrl: '' };
    cachedTailscaleInfoAt = now;
    return cachedTailscaleInfo;
  } catch {
    cachedTailscaleInfo = { installed: true, funnelUrl: '' };
    cachedTailscaleInfoAt = now;
    return cachedTailscaleInfo;
  }
}

function getEffectiveTunnelToken(explicitToken?: string): string {
  const candidate = (
    explicitToken ||
    readSettings().tunnelToken ||
    process.env.PLAYON_TUNNEL_TOKEN ||
    process.env.LIBRESTREAM_TUNNEL_TOKEN ||
    ''
  ).trim();
  return CLOUDFLARE_TOKEN_REGEX.test(candidate) ? candidate : '';
}

function startAutoTunnel(customToken?: string, customPublicUrl?: string): Promise<TunnelStatus> {
  return new Promise((resolve) => {
    const currentSettings = readSettings();
    const cleanedExplicit = typeof customToken === 'string' ? customToken.trim() : '';
    if (cleanedExplicit && CLOUDFLARE_TOKEN_REGEX.test(cleanedExplicit)) {
      currentSettings.tunnelToken = cleanedExplicit;
      currentSettings.externalMode = 'auto_tunnel';
      currentSettings.tlsEnabled = true;
      if (typeof customPublicUrl === 'string' && customPublicUrl.trim()) {
        const safeUrl = sanitizeSafeExternalUrl(customPublicUrl);
        if (safeUrl) currentSettings.externalUrl = safeUrl;
      }
      writeSettings(currentSettings);
    } else if (typeof customPublicUrl === 'string' && customPublicUrl.trim() && currentSettings.tunnelToken) {
      const safeUrl = sanitizeSafeExternalUrl(customPublicUrl);
      if (safeUrl) {
        currentSettings.externalUrl = safeUrl;
        currentSettings.externalMode = 'auto_tunnel';
        currentSettings.tlsEnabled = true;
        writeSettings(currentSettings);
      }
    }

    const validToken = getEffectiveTunnelToken(cleanedExplicit);
    tunnelState.hasToken = Boolean(validToken);
    tunnelState.mode = validToken ? 'named' : 'quick';

    if (tunnelProcess && tunnelState.running) {
      resolve({ ...tunnelState });
      return;
    }

    const bin = findCloudflaredBinary();
    tunnelState.installed = Boolean(bin);
    if (!bin) {
      tunnelState.running = false;
      if (process.platform === 'win32') {
        tunnelState.lastError =
          'Installation en arrière-plan du tunnel HTTPS (cloudflared)… Le serveur local http://localhost:3000 reste actif.';
        void ensureWindowsCloudflaredAsync().then((downloadedBin) => {
          if (downloadedBin) {
            void startAutoTunnel(customToken, customPublicUrl);
          }
        });
      } else {
        tunnelState.lastError =
          'cloudflared non détecté dans cet environnement. Sur Windows, PlayOn-Host-Admin.exe / Start-PlayOn-Server.bat l’installe et le démarre automatiquement sans Tailscale ni WireGuard.';
      }
      resolve({ ...tunnelState });
      return;
    }

    tunnelState.lastError = '';
    tunnelState.publicUrl = validToken ? readSettings().externalUrl : '';
    const args = validToken
      ? ['tunnel', '--no-autoupdate', 'run', '--token', validToken]
      : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`];

    const proc = spawn(bin, args, { shell: false });
    tunnelProcess = proc;
    tunnelState.running = true;

    let resolved = false;
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve({ ...tunnelState });
      }
    }, 6000);

    const onOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (!validToken) {
        const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(text);
        if (match) {
          const settings = readSettings();
          const hasFixedNonCloudflare =
            (settings.externalMode === 'tailscale' ||
              settings.externalMode === 'reverse_proxy' ||
              settings.externalMode === 'wireguard') &&
            Boolean(settings.externalUrl) &&
            !settings.externalUrl.includes('trycloudflare.com');
          if (hasFixedNonCloudflare || settings.externalMode === 'tailscale') {
            stopAutoTunnel();
            if (!resolved) {
              resolved = true;
              clearTimeout(timeout);
              resolve({ ...tunnelState });
            }
            return;
          }
          tunnelState.publicUrl = match[0];
          settings.externalUrl = match[0];
          settings.externalMode = 'auto_tunnel';
          settings.tlsEnabled = true;
          writeSettings(settings);
          if (!resolved) {
            resolved = true;
            clearTimeout(timeout);
            resolve({ ...tunnelState });
          }
        }
      } else if (/Registered tunnel connection/i.test(text) && !resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({ ...tunnelState });
      }
    };

    proc.stdout?.on('data', onOutput);
    proc.stderr?.on('data', onOutput);
    proc.on('error', (err) => {
      tunnelProcess = null;
      tunnelState.running = false;
      tunnelState.lastError = `Erreur tunnel HTTPS : ${err.message}`;
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({ ...tunnelState });
      }
    });
    proc.on('exit', () => {
      tunnelProcess = null;
      tunnelState.running = false;
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({ ...tunnelState });
      }
    });
  });
}

function stopAutoTunnel(): TunnelStatus {
  if (tunnelProcess) {
    tunnelProcess.kill();
    tunnelProcess = null;
  }
  tunnelState.running = false;
  const hasToken = Boolean(getEffectiveTunnelToken());
  tunnelState.hasToken = hasToken;
  tunnelState.mode = hasToken ? 'named' : 'quick';
  tunnelState.publicUrl = hasToken ? readSettings().externalUrl : '';
  return { ...tunnelState };
}

// Real-time Cast & Firestick TV Pairing
interface CastSessionRecord {
  state: CastSessionState;
  ownerUserId?: string;
  subscribers: Set<Response>;
  disconnectTimer?: NodeJS.Timeout;
  expiryTimer?: NodeJS.Timeout;
}
const castSessions = new Map<string, CastSessionRecord>();
const CAST_RECEIVER_DISCONNECT_RESET_MS = 10_000;
const CAST_SESSION_EXPIRY_MS = 30 * 60_000;

function clearCastSessionTimers(record: CastSessionRecord): void {
  if (record.disconnectTimer) {
    clearTimeout(record.disconnectTimer);
    record.disconnectTimer = undefined;
  }
  if (record.expiryTimer) {
    clearTimeout(record.expiryTimer);
    record.expiryTimer = undefined;
  }
}

function resetCastPlaybackState(record: CastSessionRecord): boolean {
  const hadActiveMedia =
    record.state.mediaId !== null ||
    record.state.status !== 'idle' ||
    record.state.positionSec !== 0;
  record.state.mediaId = null;
  record.state.status = 'idle';
  record.state.positionSec = 0;
  record.ownerUserId = undefined;
  if (hadActiveMedia) {
    record.state.updatedAt = Date.now();
  }
  return hadActiveMedia;
}

function canUserAccessDlnaSession(
  user: PublicUser | null,
  record: ActiveDlnaSessionRecord
): boolean {
  if (record.userId) {
    return Boolean(user && user.id === record.userId);
  }
  const settings = readSettings();
  if (!settings.privacy.requireAuthForMedia && !user) {
    return true;
  }
  return Boolean(user && user.role === 'admin' && user.id !== 'pin-admin');
}

function redactCastSessionForCaller(
  record: CastSessionRecord,
  caller: PublicUser | null
): CastSessionState {
  if (!record.ownerUserId) {
    return record.state;
  }
  if (caller && caller.id === record.ownerUserId) {
    return record.state;
  }
  return {
    ...record.state,
    mediaId: null,
    status: 'idle',
    positionSec: 0,
  };
}

function generatePairingCode(): string {
  for (let i = 0; i < 10; i++) {
    const code = String(crypto.randomInt(100000, 999999));
    if (!castSessions.has(code)) return code;
  }
  return String(crypto.randomInt(100000, 999999));
}

function broadcastCastState(record: CastSessionRecord): void {
  const payload = `data: ${JSON.stringify(record.state)}\n\n`;
  for (const res of record.subscribers) {
    res.write(payload);
  }
}

// Real-time Watch Party (Lecture Simultanee)
interface WatchPartyRecord {
  historyId: string;
  state: WatchPartyState;
  mediaLog: string[];
  participantNames: Set<string>;
  knownParticipants: Map<string, WatchPartyParticipant>;
  participantCleanupTimers: Map<string, NodeJS.Timeout>;
  subscribers: Set<Response>;
  subscriberParticipants: Map<Response, string>;
  cleanupTimer?: NodeJS.Timeout;
}
const watchParties = new Map<string, WatchPartyRecord>();
const WATCH_PARTY_RECONNECT_GRACE_MS = 90_000;

function readWatchPartyHistory(): WatchPartyHistoryEntry[] {
  try {
    if (!fs.existsSync(WATCH_PARTY_HISTORY_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(WATCH_PARTY_HISTORY_PATH, 'utf8'));
    return Array.isArray(parsed) ? (parsed as WatchPartyHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function writeWatchPartyHistory(entries: WatchPartyHistoryEntry[]): void {
  try {
    fs.writeFileSync(
      WATCH_PARTY_HISTORY_PATH,
      JSON.stringify(entries.slice(0, 100), null, 2),
      'utf8'
    );
  } catch {
    // Ignore write failures
  }
}

function formatWatchPartyMediaLabel(item: MediaItem | undefined): string {
  if (!item) return '';
  if (item.seriesName && item.seriesName.trim()) {
    const s = item.seasonNumber ? `S${item.seasonNumber}` : '';
    const e = item.episodeNumber ? `E${String(item.episodeNumber).padStart(2, '0')}` : '';
    const epTag = s || e ? ` · ${s}${e}` : '';
    return `${item.seriesName.trim()}${epTag} — ${item.title}`;
  }
  return item.title;
}

function normalizeWatchPartyCode(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return '';
  if (/^\d{4}$/.test(trimmed)) return `LS-${trimmed}`;
  const match = trimmed.match(/^LS-?(\d{4})$/);
  if (match) return `LS-${match[1]}`;
  return trimmed;
}

function generateRoomCode(): string {
  for (let i = 0; i < 40; i++) {
    const candidate = `LS-${crypto.randomInt(1000, 9999)}`;
    if (!watchParties.has(candidate)) return candidate;
  }
  return `LS-${crypto.randomInt(1000, 9999)}`;
}

function upsertWatchPartyHistory(record: WatchPartyRecord, status: 'active' | 'ended'): void {
  const settings = readSettings();
  if (settings.privacy?.disableHistory) return;
  const endedAt = status === 'ended' ? Date.now() : null;
  const endRef = endedAt ?? Date.now();
  const entry: WatchPartyHistoryEntry = {
    id: record.historyId,
    roomCode: record.state.roomCode,
    roomName: record.state.roomName,
    createdBy: record.state.createdBy,
    startedAt: record.state.createdAt,
    endedAt,
    durationSec: Math.max(0, Math.round((endRef - record.state.createdAt) / 1000)),
    autoPlayNextEpisode: record.state.autoPlayNextEpisode,
    mediaTitles: [...record.mediaLog],
    participants: Array.from(record.participantNames),
    status,
  };
  const current = readWatchPartyHistory().filter((item) => item.id !== entry.id);
  writeWatchPartyHistory([entry, ...current]);
}

function closeWatchPartyRecord(roomCode: string): void {
  const record = watchParties.get(roomCode);
  if (!record) return;
  if (record.cleanupTimer) {
    clearTimeout(record.cleanupTimer);
    record.cleanupTimer = undefined;
  }
  for (const timer of record.participantCleanupTimers.values()) {
    clearTimeout(timer);
  }
  record.participantCleanupTimers.clear();
  upsertWatchPartyHistory(record, 'ended');
  for (const res of record.subscribers) {
    try {
      res.end();
    } catch {
      // Ignore closed stream
    }
  }
  record.subscribers.clear();
  record.subscriberParticipants.clear();
  watchParties.delete(roomCode);
}

function advanceWatchPartyPosition(record: WatchPartyRecord, nowMs = Date.now()): void {
  const prevAnchor =
    typeof record.state.playbackUpdatedAt === 'number' && record.state.playbackUpdatedAt > 0
      ? record.state.playbackUpdatedAt
      : record.state.updatedAt;
  if (record.state.status === 'playing' && prevAnchor > 0 && nowMs > prevAnchor) {
    const rate =
      Number.isFinite(record.state.playbackRate) && record.state.playbackRate > 0
        ? record.state.playbackRate
        : 1;
    const elapsedSec = (nowMs - prevAnchor) / 1000;
    record.state.positionSec = Math.max(0, record.state.positionSec + elapsedSec * rate);
    record.state.playbackUpdatedAt = nowMs;
  } else if (typeof record.state.playbackUpdatedAt !== 'number') {
    record.state.playbackUpdatedAt = prevAnchor || nowMs;
  }
}

function broadcastWatchParty(record: WatchPartyRecord): void {
  const payload = `data: ${JSON.stringify(record.state)}\n\n`;
  for (const res of Array.from(record.subscribers)) {
    try {
      if (res.writableEnded || res.destroyed) {
        record.subscribers.delete(res);
        record.subscriberParticipants.delete(res);
        continue;
      }
      res.write(payload);
    } catch {
      record.subscribers.delete(res);
      record.subscriberParticipants.delete(res);
    }
  }
}

const SERVER_STARTED_AT = Date.now();
const SERVER_STARTED_ISO = new Date(SERVER_STARTED_AT).toISOString();

let activeStreamsCount = 0;

interface PresenceRecord {
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  deviceName: string;
  deviceType: DeviceType;
  lastSeenAt: number;
}
const activeUserPresence = new Map<string, PresenceRecord>();

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  httpServer.requestTimeout = 0;
  httpServer.headersTimeout = 60_000;
  httpServer.keepAliveTimeout = 65_000;
  let shuttingDown = false;
  let viteServer: { close: () => Promise<void> } | null = null;
  let serverUiUsesViteDev = false;
  let releasingServerPromise: Promise<void> | null = null;

  async function releaseServerResourcesForExit(): Promise<void> {
    if (releasingServerPromise) return releasingServerPromise;
    shuttingDown = true;
    releasingServerPromise = (async () => {
      try {
        stopAutoTunnel();
      } catch {
        // Ignore tunnel stop error
      }
      try {
        stopPassiveSsdpListener();
      } catch {
        // Ignore SSDP stop error
      }
      try {
        httpServer.closeAllConnections?.();
      } catch {
        // Ignore connection close error
      }
      await Promise.race([
        new Promise<void>((resolve) => {
          try {
            httpServer.close(() => resolve());
          } catch {
            resolve();
          }
        }),
        new Promise<void>((resolve) => setTimeout(resolve, 1200)),
      ]);
      if (viteServer) {
        const vs = viteServer;
        viteServer = null;
        await Promise.race([
          vs.close().catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 800)),
        ]);
      }
    })();
    return releasingServerPromise;
  }

  // Real-time HTTP/Stream socket bandwidth metering (download = server->client, upload = client->server)
  const trackedSockets = new Map<
    import('node:net').Socket,
    { lastRead: number; lastWritten: number }
  >();
  let pendingUploadDelta = 0;
  let pendingDownloadDelta = 0;
  let totalUploadBytes = 0;
  let totalDownloadBytes = 0;
  let currentUploadBps = 0;
  let currentDownloadBps = 0;
  let peakUploadBytesPerSec = 0;
  let peakDownloadBytesPerSec = 0;
  const bandwidthSamples: BandwidthSample[] = [];

  httpServer.on('connection', (socket) => {
    socket.setKeepAlive(true, 30_000);
    socket.setNoDelay(true);
    trackedSockets.set(socket, {
      lastRead: socket.bytesRead,
      lastWritten: socket.bytesWritten,
    });
    socket.on('close', () => {
      const prev = trackedSockets.get(socket);
      if (prev) {
        pendingUploadDelta += Math.max(0, socket.bytesRead - prev.lastRead);
        pendingDownloadDelta += Math.max(0, socket.bytesWritten - prev.lastWritten);
        trackedSockets.delete(socket);
      }
    });
  });

  const bandwidthTimer = setInterval(() => {
    let ulDelta = pendingUploadDelta;
    let dlDelta = pendingDownloadDelta;
    pendingUploadDelta = 0;
    pendingDownloadDelta = 0;

    for (const [socket, state] of trackedSockets.entries()) {
      const readNow = socket.bytesRead;
      const writtenNow = socket.bytesWritten;
      ulDelta += Math.max(0, readNow - state.lastRead);
      dlDelta += Math.max(0, writtenNow - state.lastWritten);
      state.lastRead = readNow;
      state.lastWritten = writtenNow;
    }

    currentUploadBps = ulDelta;
    currentDownloadBps = dlDelta;
    totalUploadBytes += ulDelta;
    totalDownloadBytes += dlDelta;
    if (ulDelta > peakUploadBytesPerSec) peakUploadBytesPerSec = ulDelta;
    if (dlDelta > peakDownloadBytesPerSec) peakDownloadBytesPerSec = dlDelta;

    bandwidthSamples.push({
      ts: Date.now(),
      downloadBytesPerSec: dlDelta,
      uploadBytesPerSec: ulDelta,
    });
    if (bandwidthSamples.length > 30) {
      bandwidthSamples.shift();
    }
  }, 1000);
  bandwidthTimer.unref();

  const diagnosticsCleanupTimer = setInterval(() => {
    try {
      purgeDiagnosticEntriesIfQuiet();
    } catch (error) {
      console.error('[diagnostics] Purge automatique impossible:', error);
    }
  }, 15 * 60 * 1000);
  diagnosticsCleanupTimer.unref();

  const announcementSseClients = new Set<{ res: Response; userId: string | null }>();
  let pendingRestartState: PendingServerRestart | null = null;
  let pendingRestartTimer: NodeJS.Timeout | null = null;

  function getPublicPendingRestart(): PendingServerRestart | null {
    if (!pendingRestartState) return null;
    if (Date.now() >= pendingRestartState.restartAt + 5000) {
      return null;
    }
    return { ...pendingRestartState };
  }

  function pruneAndReadAnnouncements(): StoredAnnouncement[] {
    const now = Date.now();
    const announcements = readJsonStore<StoredAnnouncement[]>(ANNOUNCEMENTS_PATH, []);
    const active = announcements.filter(
      (announcement) => announcement.expiresAt === null || announcement.expiresAt > now
    );
    if (active.length !== announcements.length) {
      fs.writeFileSync(ANNOUNCEMENTS_PATH, JSON.stringify(active), 'utf8');
    }
    return active;
  }

  function filterAnnouncementsForUserId(
    announcements: StoredAnnouncement[],
    userId: string | null
  ): StoredAnnouncement[] {
    return announcements.filter(
      (announcement) =>
        announcement.targetUserIds === null ||
        Boolean(userId && announcement.targetUserIds.includes(userId))
    );
  }

  function broadcastAnnouncementsUpdate(): void {
    if (announcementSseClients.size === 0) return;
    const active = pruneAndReadAnnouncements();
    const pendingRestart = getPublicPendingRestart();
    for (const client of announcementSseClients) {
      try {
        const payload = JSON.stringify({
          announcements: filterAnnouncementsForUserId(active, client.userId),
          pendingRestart,
        });
        client.res.write(`event: announcements\ndata: ${payload}\n\n`);
      } catch {
        announcementSseClients.delete(client);
      }
    }
  }

  onCatalogRevisionBump = (version: number) => {
    if (announcementSseClients.size === 0) return;
    const payload = JSON.stringify({ version });
    for (const client of announcementSseClients) {
      try {
        client.res.write(`event: catalog-version\ndata: ${payload}\n\n`);
      } catch {
        announcementSseClients.delete(client);
      }
    }
  };

  function broadcastUserSync(
    ownerUserId: string,
    kind: 'progress' | 'watchlist' | 'favorites',
    profileId: string,
    extra?: { mediaId?: string | null; cleared?: boolean; sourceTabId?: string }
  ): void {
    if (announcementSseClients.size === 0) return;
    const payload = JSON.stringify({
      kind,
      profileId,
      ...(extra?.mediaId !== undefined ? { mediaId: extra.mediaId } : {}),
      ...(extra?.cleared !== undefined ? { cleared: extra.cleared } : {}),
      ...(extra?.sourceTabId ? { sourceTabId: extra.sourceTabId } : {}),
      ts: Date.now(),
    });
    for (const client of announcementSseClients) {
      const clientOwnerId = client.userId || 'household';
      if (clientOwnerId !== ownerUserId) continue;
      try {
        client.res.write(`event: user-sync\ndata: ${payload}\n\n`);
      } catch {
        announcementSseClients.delete(client);
      }
    }
  }

  const readDlnaStatusWithTimeout = async (
    deviceId: string,
    timeoutMs: number
  ): Promise<Awaited<ReturnType<typeof getDlnaPlaybackStatus>> | null> => {
    try {
      return await Promise.race([
        getDlnaPlaybackStatus(deviceId),
        new Promise<null>((resolve) => {
          const timer = setTimeout(() => resolve(null), timeoutMs);
          timer.unref?.();
        }),
      ]);
    } catch {
      return null;
    }
  };

  const persistDlnaSessionProgress = (
    record: ActiveDlnaSessionRecord,
    options: {
      positionSec: number;
      durationSec?: number;
      force?: boolean;
      watchedOverride?: boolean;
      user?: PublicUser | null;
      sourceTabId?: string;
      profileIdOverride?: string;
    }
  ): WatchProgressEntry | null => {
    if (record.protocol === 'lg-webos') return null;
    const settings = readSettings();
    if (settings.privacy.disableHistory) return null;
    if (options.user !== undefined && !hasClientPermission(options.user, 'canViewHistory')) {
      return null;
    }
    if (options.user === undefined && record.userId) {
      const owner = readUsers().find((u) => u.id === record.userId);
      if (owner && !hasClientPermission(toPublicUser(owner), 'canViewHistory')) {
        return null;
      }
    }
    const mediaItem = readCatalog().find((m) => m.id === record.mediaId);
    const safeDur = Math.max(
      0,
      Math.floor(
        options.durationSec && options.durationSec > 0
          ? options.durationSec
          : record.durationSec > 0
            ? record.durationSec
            : mediaItem?.durationSec || 0
      )
    );
    if (safeDur <= 0) return null;
    const safePos = Math.max(0, Math.min(Math.floor(options.positionSec), safeDur));
    const reachedCredits = isDlnaPlaybackAtCreditsServer(safePos, safeDur, mediaItem);
    const markWatched =
      typeof options.watchedOverride === 'boolean'
        ? options.watchedOverride
        : reachedCredits && record.lastProgressWatchedMediaId !== record.mediaId
          ? true
          : undefined;
    if (safePos < 2 && markWatched !== true) return null;

    const nowMs = Date.now();
    const lastPos =
      typeof record.lastProgressSavedPosSec === 'number' ? record.lastProgressSavedPosSec : -1;
    const lastAt = typeof record.lastProgressSavedAt === 'number' ? record.lastProgressSavedAt : 0;
    if (
      !options.force &&
      markWatched !== true &&
      (nowMs - lastAt < 15_000 || Math.abs(safePos - lastPos) < 5)
    ) {
      return null;
    }

    const ownerUserId = record.userId || options.user?.id || 'household';
    const profileId = sanitizeProgressProfileId(options.profileIdOverride || record.profileId);
    record.profileId = profileId;
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readProgressStore();
    if (!store[bucketKey]) store[bucketKey] = {};
    const previous = store[bucketKey][record.mediaId];
    const watched = resolveWatchedState(previous, markWatched);
    const clientUpdatedAt = Math.max(nowMs, (previous?.clientUpdatedAt || 0) + 1);
    const baseEntry: WatchProgressEntry = {
      mediaId: record.mediaId,
      positionSec: safePos,
      durationSec: safeDur,
      updatedAt: nowMs,
      clientUpdatedAt,
      deviceId: `dlna:${record.deviceId}`,
      ...(typeof watched === 'boolean' ? { watched } : {}),
    };
    const enriched = enrichProgressEntry(baseEntry, mediaItem);
    store[bucketKey][record.mediaId] = enriched;
    writeProgressStore(store);

    record.lastProgressSavedAt = nowMs;
    record.lastProgressSavedPosSec = safePos;
    if (markWatched === true) {
      record.lastProgressWatchedMediaId = record.mediaId;
    }
    if (isServerProgressEntryCompleted(enriched, mediaItem)) {
      pruneWatchedNotificationsForBucket(bucketKey, [record.mediaId]);
    }
    broadcastUserSync(ownerUserId, 'progress', profileId, {
      mediaId: record.mediaId,
      cleared: false,
      ...(options.sourceTabId ? { sourceTabId: options.sourceTabId } : {}),
    });
    return enriched;
  };

  const expireDlnaSession = (
    deviceId: string,
    record: ActiveDlnaSessionRecord,
    user?: PublicUser | null
  ): void => {
    if (record.protocol !== 'lg-webos') {
      const mediaItem = readCatalog().find((m) => m.id === record.mediaId);
      const effectiveDur = Math.max(0, record.durationSec || mediaItem?.durationSec || 0);
      const finalPos = resolveDlnaPersistedPosition({
        action: 'stop',
        liveStatus: 'idle',
        sessionPositionSec: record.positionSec,
        maxObservedPosSec: record.maxObservedPosSec,
        durationSec: effectiveDur,
      });
      if (finalPos >= 2 && effectiveDur > 0) {
        persistDlnaSessionProgress(record, {
          positionSec: finalPos,
          durationSec: effectiveDur,
          force: true,
          user,
        });
      }
    }
    activeDlnaSessions.delete(deviceId);
    unpinDlnaRenderer(deviceId);
    persistActiveDlnaSessions();
  };

  const pruneExpiredDlnaSessions = (nowMs = Date.now()): number => {
    let removed = 0;
    for (const [deviceId, record] of Array.from(activeDlnaSessions.entries())) {
      if (shouldExpireDlnaSession(record, nowMs)) {
        expireDlnaSession(deviceId, record);
        removed += 1;
      }
    }
    return removed;
  };

  function clearSystemRestartAnnouncements(): void {
    const existing = readJsonStore<StoredAnnouncement[]>(ANNOUNCEMENTS_PATH, []);
    const next = existing.filter(
      (item) => item.kind !== 'system-restart' && !item.id.startsWith('system-restart-')
    );
    if (next.length !== existing.length) {
      fs.writeFileSync(ANNOUNCEMENTS_PATH, JSON.stringify(next), 'utf8');
    }
  }

  function publishSystemRestartAnnouncement(pending: PendingServerRestart): void {
    const existing = readJsonStore<StoredAnnouncement[]>(ANNOUNCEMENTS_PATH, []);
    const now = Date.now();
    const cleaned = existing.filter(
      (item) =>
        item.kind !== 'system-restart' &&
        !item.id.startsWith('system-restart-') &&
        (item.expiresAt === null || item.expiresAt > now)
    );
    const sysAnnouncement: StoredAnnouncement = {
      id: `system-restart-${pending.id}`,
      message: pending.message,
      targetUserIds: null,
      createdAt: pending.startedAt,
      expiresAt: pending.restartAt,
      createdBy: 'Système PlayOn',
      kind: 'system-restart',
      restartAt: pending.restartAt,
      countdownSeconds: pending.leadSeconds,
    };
    cleaned.unshift(sysAnnouncement);
    fs.writeFileSync(ANNOUNCEMENTS_PATH, JSON.stringify(cleaned.slice(0, 100)), 'utf8');
    broadcastAnnouncementsUpdate();
  }

  function cancelPendingHostRestart(): boolean {
    const hadPending = Boolean(pendingRestartState || pendingRestartTimer);
    if (pendingRestartTimer) {
      clearTimeout(pendingRestartTimer);
      pendingRestartTimer = null;
    }
    pendingRestartState = null;
    clearSystemRestartAnnouncements();
    broadcastAnnouncementsUpdate();
    return hadPending;
  }

  function initiateHostRestart(
    reason: 'manual' | 'scheduled',
    options?: { forceImmediate?: boolean }
  ): {
    delayed: boolean;
    delaySeconds: number;
    pendingRestart: PendingServerRestart | null;
  } {
    const currentSettings = readSettings();
    const shouldAnnounce =
      !options?.forceImmediate && currentSettings.systemSchedules.announceBeforeRestart;

    if (!shouldAnnounce) {
      cancelPendingHostRestart();
      const latest = readSettings();
      latest.systemSchedules.restartSchedule = {
        ...latest.systemSchedules.restartSchedule,
        lastRunAt: new Date().toISOString(),
        lastRunStatus:
          reason === 'scheduled'
            ? 'Redémarrage planifié exécuté'
            : 'Redémarrage manuel demandé',
      };
      writeSettings(latest);
      triggerHostRestart();
      return { delayed: false, delaySeconds: 0, pendingRestart: null };
    }

    if (pendingRestartState) {
      return {
        delayed: true,
        delaySeconds: Math.max(
          1,
          Math.ceil((pendingRestartState.restartAt - Date.now()) / 1000)
        ),
        pendingRestart: { ...pendingRestartState },
      };
    }

    const now = Date.now();
    const restartAt = now + RESTART_ANNOUNCEMENT_LEAD_MS;
    const pending: PendingServerRestart = {
      id: crypto.randomUUID(),
      reason,
      startedAt: now,
      restartAt,
      leadSeconds: RESTART_ANNOUNCEMENT_LEAD_SECONDS,
      message:
        'Redémarrage du serveur PlayOn dans 20 secondes. Veuillez patienter quelques instants.',
    };
    pendingRestartState = pending;

    const latest = readSettings();
    latest.systemSchedules.restartSchedule = {
      ...latest.systemSchedules.restartSchedule,
      lastRunStatus:
        reason === 'scheduled'
          ? 'Annonce de 20 s diffusée avant redémarrage planifié...'
          : 'Annonce de 20 s diffusée avant redémarrage manuel...',
    };
    writeSettings(latest);

    publishSystemRestartAnnouncement(pending);

    pendingRestartTimer = setTimeout(() => {
      pendingRestartTimer = null;
      pendingRestartState = null;
      clearSystemRestartAnnouncements();
      broadcastAnnouncementsUpdate();

      const finalSettings = readSettings();
      finalSettings.systemSchedules.restartSchedule = {
        ...finalSettings.systemSchedules.restartSchedule,
        lastRunAt: new Date().toISOString(),
        lastRunStatus:
          reason === 'scheduled'
            ? 'Redémarrage planifié exécuté (annonce 20 s)'
            : 'Redémarrage manuel exécuté (annonce 20 s)',
      };
      writeSettings(finalSettings);
      triggerHostRestart();
    }, RESTART_ANNOUNCEMENT_LEAD_MS);

    return {
      delayed: true,
      delaySeconds: RESTART_ANNOUNCEMENT_LEAD_SECONDS,
      pendingRestart: { ...pending },
    };
  }

  // Purge any leftover system-restart announcements on boot and normalize enabled schedules
  clearSystemRestartAnnouncements();
  {
    const bootNow = Date.now();
    const bootSettings = readSettings();
    let changed = false;
    for (const key of ['restartSchedule', 'catalogSyncSchedule'] as const) {
      const sched = bootSettings.systemSchedules[key];
      if (sched.enabled) {
        const parsedNext = sched.nextRunAt ? Date.parse(sched.nextRunAt) : NaN;
        if (!Number.isFinite(parsedNext) || parsedNext <= bootNow) {
          bootSettings.systemSchedules[key] = {
            ...sched,
            nextRunAt: computeNextScheduledRunIso(sched, bootNow),
          };
          changed = true;
        }
      } else if (sched.nextRunAt !== null) {
        bootSettings.systemSchedules[key] = { ...sched, nextRunAt: null };
        changed = true;
      }
    }
    if (changed) {
      writeSettings(bootSettings);
    }
  }

  let scheduledCatalogSyncInFlight = false;
  let lastScheduleSettingsMtime = -1;
  let cachedScheduleSettings: StoredSettings | null = null;
  const readSettingsForScheduler = (): StoredSettings => {
    try {
      const mtime = fs.statSync(SETTINGS_PATH).mtimeMs;
      if (cachedScheduleSettings && mtime === lastScheduleSettingsMtime) {
        return cachedScheduleSettings;
      }
      cachedScheduleSettings = readSettings();
      lastScheduleSettingsMtime = mtime;
      return cachedScheduleSettings;
    } catch {
      return readSettings();
    }
  };

  const systemScheduleTimer = setInterval(() => {
    const nowMs = Date.now();
    const currentSettings = readSettingsForScheduler();

    const syncSched = currentSettings.systemSchedules.catalogSyncSchedule;
    if (
      syncSched.enabled &&
      syncSched.nextRunAt &&
      !scheduledCatalogSyncInFlight &&
      nowMs >= Date.parse(syncSched.nextRunAt)
    ) {
      scheduledCatalogSyncInFlight = true;
      const latestSyncSettings = readSettings();
      const nextSyncAt = computeNextScheduledRunIso(syncSched, nowMs + 61_000);
      latestSyncSettings.systemSchedules.catalogSyncSchedule = {
        ...latestSyncSettings.systemSchedules.catalogSyncSchedule,
        lastRunAt: new Date(nowMs).toISOString(),
        lastRunStatus: 'Synchronisation planifiée en cours...',
        nextRunAt: nextSyncAt,
      };
      writeSettings(latestSyncSettings);

      void syncHostFoldersInternal()
        .then((result) => {
          const latest = readSettings();
          latest.systemSchedules.catalogSyncSchedule = {
            ...latest.systemSchedules.catalogSyncSchedule,
            lastRunAt: new Date().toISOString(),
            lastRunStatus: `Sync OK : +${result.addedCount} ajouté(s), ${result.updatedCount} mis à jour, -${result.removedCount} retiré(s) (${result.totalCount} média${result.totalCount > 1 ? 's' : ''})`,
          };
          writeSettings(latest);
        })
        .catch((err) => {
          const latest = readSettings();
          latest.systemSchedules.catalogSyncSchedule = {
            ...latest.systemSchedules.catalogSyncSchedule,
            lastRunAt: new Date().toISOString(),
            lastRunStatus: `Erreur sync : ${err instanceof Error ? err.message : 'Échec inattendu'}`,
          };
          writeSettings(latest);
        })
        .finally(() => {
          scheduledCatalogSyncInFlight = false;
        });
    }

    const restartSched = currentSettings.systemSchedules.restartSchedule;
    if (
      shouldTriggerScheduledRestartLead(
        restartSched,
        nowMs,
        currentSettings.systemSchedules.announceBeforeRestart,
        Boolean(pendingRestartState)
      )
    ) {
      const targetAnchorMs = Math.max(
        nowMs,
        Date.parse(restartSched.nextRunAt || '') || nowMs
      );
      const nextRestartAt = computeNextScheduledRunIso(restartSched, targetAnchorMs + 61_000);
      const latest = readSettings();
      latest.systemSchedules.restartSchedule = {
        ...latest.systemSchedules.restartSchedule,
        nextRunAt: nextRestartAt,
      };
      writeSettings(latest);
      initiateHostRestart('scheduled');
    }
  }, 1_000);
  systemScheduleTimer.unref();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Lightweight gzip compression for JSON/HTML/JS/CSS/SVG responses (never touches video/audio streams or ranges)
  app.use((req, res, next) => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (
      req.method === 'HEAD' ||
      req.headers.range ||
      !/\bgzip\b/i.test(acceptEncoding) ||
      req.path.startsWith('/api/stream/') ||
      req.path.startsWith('/api/downloads/') ||
      req.path.startsWith('/api/covers/') ||
      req.path.startsWith('/api/avatars/') ||
      req.path.startsWith('/api/cast/events/') ||
      req.path.startsWith('/api/watch-party/events/') ||
      req.path.startsWith('/api/announcements/stream')
    ) {
      next();
      return;
    }

    const origWrite = res.write.bind(res) as Response['write'];
    const origEnd = res.end.bind(res) as Response['end'];
    let decided = false;
    let gzipStream: zlib.Gzip | null = null;
    let bufferedChunks: Buffer[] = [];
    let bufferedBytes = 0;

    const shouldCompressResponse = () => {
      if (res.headersSent) {
        return false;
      }
      if (res.statusCode < 200 || res.statusCode >= 300 || res.statusCode === 204 || res.statusCode === 206) {
        return false;
      }
      if (res.getHeader('content-encoding') || res.getHeader('content-range')) {
        return false;
      }
      const cType = String(res.getHeader('content-type') || '');
      if (!/^(?:text\/(?!event-stream)|application\/(?:json|javascript|ecmascript|manifest\+json)|image\/svg\+xml)/i.test(cType)) {
        return false;
      }
      return true;
    };

    const flushUncompressedBuffer = () => {
      if (bufferedChunks.length === 0) return;
      for (const queued of bufferedChunks) {
        origWrite(queued);
      }
      bufferedChunks = [];
      bufferedBytes = 0;
    };

    const startGzipStream = () => {
      decided = true;
      res.removeHeader('content-length');
      res.setHeader('Content-Encoding', 'gzip');
      const existingVary = String(res.getHeader('vary') || '');
      if (!/\baccept-encoding\b/i.test(existingVary)) {
        res.setHeader('Vary', existingVary ? `${existingVary}, Accept-Encoding` : 'Accept-Encoding');
      }
      const gz = zlib.createGzip({ level: 5 });
      gzipStream = gz;
      let waitingResDrain = false;
      let waitingGzipDrain = false;
      let emittingGzipDrain = false;

      const onResDrain = () => {
        if (emittingGzipDrain) return;
        if (waitingResDrain) {
          waitingResDrain = false;
          gz.resume();
        }
        if (waitingGzipDrain && !gz.writableNeedDrain && !res.destroyed) {
          waitingGzipDrain = false;
          emittingGzipDrain = true;
          res.emit('drain');
          emittingGzipDrain = false;
        }
      };
      res.on('drain', onResDrain);

      gz.on('drain', () => {
        if (waitingGzipDrain && !waitingResDrain && !res.destroyed) {
          waitingGzipDrain = false;
          emittingGzipDrain = true;
          res.emit('drain');
          emittingGzipDrain = false;
        }
      });

      gz.on('data', (chunk: Buffer) => {
        if (!res.destroyed && !res.writableEnded) {
          if (!origWrite(chunk)) {
            waitingResDrain = true;
            gz.pause();
          }
        }
      });
      gz.on('end', () => {
        res.off('drain', onResDrain);
        if (!res.destroyed && !res.writableEnded) {
          origEnd();
        }
      });
      gz.on('error', () => {
        res.off('drain', onResDrain);
        if (!res.destroyed && !res.writableEnded) {
          origEnd();
        }
      });
      res.once('close', () => {
        res.off('drain', onResDrain);
        gz.destroy();
      });

      (gz as zlib.Gzip & { __trackWrite?: (ok: boolean) => boolean }).__trackWrite = (ok: boolean) => {
        if (!ok) waitingGzipDrain = true;
        return ok;
      };
    };

    const toBuffer = (chunk: unknown, encoding?: BufferEncoding): Buffer => {
      if (Buffer.isBuffer(chunk)) return chunk;
      if (typeof chunk === 'string') return Buffer.from(chunk, encoding || 'utf8');
      if (chunk instanceof Uint8Array) return Buffer.from(chunk);
      return Buffer.alloc(0);
    };

    res.write = ((chunk: unknown, encodingOrCb?: BufferEncoding | ((error: Error | null | undefined) => void), cb?: (error: Error | null | undefined) => void) => {
      const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
      const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
      if (!decided) {
        if (!shouldCompressResponse()) {
          decided = true;
          flushUncompressedBuffer();
          return origWrite(chunk as string, encoding as BufferEncoding, callback);
        }
        const buf = toBuffer(chunk, encoding);
        bufferedChunks.push(buf);
        bufferedBytes += buf.length;
        if (bufferedBytes >= 1024) {
          startGzipStream();
          let ok = true;
          for (const queued of bufferedChunks) {
            ok = gzipStream!.write(queued);
          }
          bufferedChunks = [];
          bufferedBytes = 0;
          const tracked = (gzipStream as zlib.Gzip & { __trackWrite?: (v: boolean) => boolean }).__trackWrite;
          if (callback) callback(null);
          return tracked ? tracked(ok) : ok;
        }
        if (callback) callback(null);
        return true;
      }
      if (gzipStream) {
        const ok = gzipStream.write(toBuffer(chunk, encoding), callback);
        const tracked = (gzipStream as zlib.Gzip & { __trackWrite?: (v: boolean) => boolean }).__trackWrite;
        return tracked ? tracked(ok) : ok;
      }
      return origWrite(chunk as string, encoding as BufferEncoding, callback);
    }) as Response['write'];

    res.end = ((chunk?: unknown, encodingOrCb?: BufferEncoding | (() => void), cb?: () => void) => {
      const chunkIsCb = typeof chunk === 'function';
      const encoding = !chunkIsCb && typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
      const callback = chunkIsCb
        ? (chunk as () => void)
        : typeof encodingOrCb === 'function'
          ? encodingOrCb
          : cb;
      const finalBuf = !chunkIsCb && chunk !== undefined && chunk !== null ? toBuffer(chunk, encoding) : null;

      if (!decided) {
        decided = true;
        const totalSize = bufferedBytes + (finalBuf?.length ?? 0);
        if (!shouldCompressResponse() || totalSize < 1024) {
          flushUncompressedBuffer();
          return finalBuf !== null ? origEnd(finalBuf, callback) : origEnd(callback);
        }
        startGzipStream();
        for (const queued of bufferedChunks) {
          gzipStream!.write(queued);
        }
        bufferedChunks = [];
        bufferedBytes = 0;
        if (callback) gzipStream!.once('end', callback);
        return finalBuf !== null ? gzipStream!.end(finalBuf) : gzipStream!.end();
      }

      if (gzipStream) {
        if (callback) gzipStream.once('end', callback);
        return finalBuf !== null ? gzipStream.end(finalBuf) : gzipStream.end();
      }
      return finalBuf !== null ? origEnd(finalBuf, callback) : origEnd(callback);
    }) as Response['end'];

    next();
  });

  app.use((req, res, next) => {
    if (applyNativeWebViewCors(req, res) === 'preflight') {
      return;
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  // Track authenticated user presence across all API calls
  app.use((req, _res, next) => {
    if (req.path.startsWith('/api/')) {
      const user = getAuthenticatedUser(req);
      if (user && user.id !== 'pin-admin') {
        const parsed = parseDeviceFromRequest(req, user.id);
        activeUserPresence.set(user.id, {
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          role: user.role,
          deviceName: parsed.deviceName,
          deviceType: parsed.deviceType,
          lastSeenAt: Date.now(),
        });
      }
    }
    next();
  });

  app.use((req, res, next) => {
    res.on('finish', () => {
      try {
        if (res.statusCode < 500 || !req.path.startsWith('/api/')) return;
        if (readSettings().privacy.zeroTelemetry) return;
        const user = getAuthenticatedUser(req);
        if (!user || user.id === 'pin-admin' || !allowDiagnosticReport(user.id)) return;
        const device = parseDeviceFromRequest(req, user.id);
        appendDiagnosticEntry({
          id: crypto.randomUUID(),
          timestamp: Date.now(),
          username: sanitizeDiagnosticText(user.username, 48) || 'Utilisateur',
          userId: user.id,
          platform: sanitizeDiagnosticText(device.deviceType, 32) || 'inconnue',
          appVersion: sanitizeDiagnosticText(req.header('x-playon-version'), 32),
          kind: 'server-error',
          message: `Erreur serveur HTTP ${res.statusCode}`,
          route: sanitizeDiagnosticText(
            typeof req.route?.path === 'string' ? `${req.method} ${req.route.path}` : req.method,
            120
          ),
        });
      } catch (error) {
        console.error('[diagnostics] Écriture de l’erreur serveur impossible:', error);
      }
    });
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      ok: true,
      version: RELEASE_VERSION,
      pid: process.pid,
      zeroTelemetry: readSettings().privacy.zeroTelemetry,
      hostOs: detectHostOs(),
      startedAt: SERVER_STARTED_AT,
      startedAtIso: SERVER_STARTED_ISO,
      uiReady: serverUiUsesViteDev || Boolean(resolvePrebuiltDistDir()),
    });
  });

  // --- Authentication & Self-Service User Accounts ---
  app.get('/api/auth/me', (req, res) => {
    setNoStoreAuthHeaders(res);
    const settings = readSettings();
    const users = readUsers();
    const hasAdmin = users.some((u) => u.role === 'admin' && u.status === 'active');
    const session = getAuthenticatedSession(req);
    const user = session?.user ?? null;
    let refreshedToken: string | undefined;

    if (session) {
      const issuedAt = typeof session.claims.iat === 'number' ? session.claims.iat : 0;
      const shouldRenew =
        !issuedAt ||
        Date.now() - issuedAt >= USER_SESSION_RENEW_AFTER_MS ||
        session.claims.exp - Date.now() < USER_SESSION_TTL_MS - USER_SESSION_RENEW_AFTER_MS;

      if (shouldRenew) {
        refreshedToken = createUserToken(
          session.storedUser || {
            id: session.user.id,
            role: session.user.role,
            username: session.user.username,
            tokenVersion: session.claims.tv ?? 0,
          }
        );
        setSessionCookie(req, res, refreshedToken);
      } else {
        if (!session.viaCookie) {
          setSessionCookie(req, res, session.token);
        }
        if (!session.viaBearer) {
          refreshedToken = session.token;
        }
      }
    } else if (extractSessionCookieToken(req)) {
      clearSessionCookie(req, res);
    }

    const payload: AuthState = {
      hasAdmin,
      requireAuthForMedia: settings.privacy.requireAuthForMedia,
      allowSelfRegistration: settings.privacy.allowSelfRegistration,
      requireInviteCode: settings.privacy.requireInviteCode,
      serverInstanceId: settings.serverInstanceId,
      user,
      ...(refreshedToken ? { refreshedToken } : {}),
    };
    res.json(payload);
  });

  app.post('/api/auth/logout', (req, res) => {
    setNoStoreAuthHeaders(res);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/diagnostics', (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!user || user.id === 'pin-admin') {
      res.status(401).json({ error: 'Connexion requise pour transmettre un diagnostic.' });
      return;
    }
    if (readSettings().privacy.zeroTelemetry) {
      res.status(204).end();
      return;
    }
    if (!allowDiagnosticReport(user.id)) {
      res.status(429).json({ error: 'Trop de rapports de diagnostic. Réessayez plus tard.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const kind = body.kind;
    if (kind !== 'runtime-error' && kind !== 'unhandled-rejection') {
      res.status(400).json({ error: 'Type de diagnostic invalide.' });
      return;
    }
    const message = sanitizeDiagnosticText(body.message, 500);
    if (!message) {
      res.status(400).json({ error: 'Le rapport doit contenir un message d’erreur.' });
      return;
    }
    const allowedPlatforms = new Set([
      'android',
      'firetv',
      'ios',
      'windows',
      'macos',
      'linux',
      'web',
      'inconnue',
    ]);
    const suppliedPlatform = sanitizeDiagnosticText(body.platform, 32).toLowerCase();
    const platform = allowedPlatforms.has(suppliedPlatform) ? suppliedPlatform : 'inconnue';

    try {
      appendDiagnosticEntry({
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        username: sanitizeDiagnosticText(user.username, 48) || 'Utilisateur',
        userId: user.id,
        platform,
        appVersion: sanitizeDiagnosticText(body.appVersion, 32),
        kind,
        message,
        stack: sanitizeDiagnosticText(body.stack, 1800) || undefined,
      });
    } catch (error) {
      console.error('[diagnostics] Écriture du rapport impossible:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer le rapport de diagnostic.' });
      return;
    }

    res.status(202).json({ ok: true });
  });

  // One-time Admin bootstrap claim (atomically locks once an admin exists)
  app.post('/api/auth/claim-admin', (req, res) => {
    const users = readUsers();
    if (users.some((u) => u.role === 'admin')) {
      res.status(409).json({ error: 'Un compte administrateur existe déjà sur ce serveur.' });
      return;
    }

    const rawUsername =
      typeof req.body?.username === 'string'
        ? req.body.username.trim().toLowerCase()
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawDisplayName =
      typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 48) : '';
    const username =
      rawUsername ||
      (rawDisplayName.length >= 2
        ? deriveUsernameFromDisplayName(rawDisplayName, users.map((u) => u.username))
        : '');
    const displayName = rawDisplayName || username;

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({
        error: 'Nom affiché ou identifiant invalide (minimum 2 caractères).',
      });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Mot de passe requis (minimum 6 caractères).' });
      return;
    }

    const { salt, hash } = hashSecret(password);
    const adminUser: StoredUser = {
      id: `usr-${crypto.randomUUID()}`,
      username,
      displayName,
      role: 'admin',
      status: 'active',
      approvalStatus: 'approved',
      approvedByHost: true,
      salt,
      passwordHash: hash,
      createdAt: new Date().toISOString(),
    };

    users.push(adminUser);
    writeUsers(users);
    upsertUserDevice(req, adminUser.id);

    // Ensure admin also has a ready-to-stream primary profile so no separate viewer account is required
    const profiles = readFamilyProfiles();
    const hasDefaultForAdmin = profiles.some(
      (p) => p.id === 'default' && (p.ownerUserId === adminUser.id || p.ownerUserId === 'household')
    );
    if (!hasDefaultForAdmin) {
      profiles.unshift({
        id: 'default',
        ownerUserId: adminUser.id,
        name: displayName,
        username,
        linkedUsername: username,
        avatarColor: '#FB923C',
        isKids: false,
        createdAt: new Date().toISOString(),
      });
      writeFamilyProfiles(profiles);
    }

    // Enable auth gate automatically so external visitors sign up / log in
    const settings = readSettings();
    settings.privacy.requireAuthForMedia = true;
    settings.privacy.allowSelfRegistration = true;
    writeSettings(settings);

    const token = createUserToken(adminUser);
    setNoStoreAuthHeaders(res);
    setSessionCookie(req, res, token);
    res.status(201).json({
      user: toPublicUser(adminUser),
      token,
      requireAuthForMedia: true,
    });
  });

  // Self-service Viewer Account Creation (with optional or required Server-Bound Unique Code)
  app.post('/api/users/register', (req, res) => {
    const settings = readSettings();
    const rawInviteCode =
      typeof req.body?.inviteCode === 'string' ? req.body.inviteCode.trim().toUpperCase() : '';

    const invites = readInvites();
    let matchedInviteIndex = -1;
    if (rawInviteCode) {
      matchedInviteIndex = invites.findIndex(
        (inv) =>
          inv.code.toUpperCase() === rawInviteCode &&
          inv.serverInstanceId === settings.serverInstanceId &&
          inv.status === 'pending_use' &&
          !isInviteExpired(inv)
      );
      if (matchedInviteIndex === -1) {
        res.status(400).json({
          error: 'Code unique invalide, expiré ou déjà utilisé sur ce serveur.',
        });
        return;
      }
    } else {
      if (!settings.privacy.allowSelfRegistration) {
        res.status(403).json({
          error: 'Entrez un code unique relié à ce serveur fourni par l’hôte Windows.',
        });
        return;
      }
      if (settings.privacy.requireInviteCode) {
        res.status(403).json({
          error: 'Un code unique généré par l’hôte Windows est requis pour créer votre compte.',
        });
        return;
      }
    }

    const users = readUsers();
    const rawUsername =
      typeof req.body?.username === 'string'
        ? req.body.username.trim().toLowerCase()
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawDisplayName =
      typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 48) : '';

    if (!rawDisplayName && !rawUsername) {
      res.status(400).json({ error: 'Nom affiché requis (2 à 48 caractères).' });
      return;
    }
    if (rawDisplayName && rawDisplayName.length < 2) {
      res.status(400).json({ error: 'Nom affiché trop court (minimum 2 caractères).' });
      return;
    }

    const username =
      rawUsername ||
      deriveUsernameFromDisplayName(
        rawDisplayName,
        users.map((u) => u.username)
      );
    const displayName = rawDisplayName || username;

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({
        error: 'Nom affiché invalide (minimum 2 caractères).',
      });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Mot de passe requis (minimum 6 caractères).' });
      return;
    }

    const rawPin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (rawPin && (rawPin.length < 4 || rawPin.length > 12)) {
      res.status(400).json({ error: 'Le NIP optionnel doit contenir entre 4 et 12 caractères.' });
      return;
    }

    const displayLower = displayName.trim().toLowerCase();
    if (
      users.some(
        (u) =>
          u.username === username ||
          u.displayName.trim().toLowerCase() === displayLower
      )
    ) {
      res.status(409).json({ error: 'Ce nom affiché est déjà utilisé sur ce serveur.' });
      return;
    }

    const matchedInvite = matchedInviteIndex >= 0 ? invites[matchedInviteIndex] : null;
    const nowIso = new Date().toISOString();
    const { salt, hash } = hashSecret(password);
    const inviteDays =
      matchedInvite?.accessDaysLimit && matchedInvite.accessDaysLimit > 0
        ? Math.max(1, Math.min(3650, Math.round(matchedInvite.accessDaysLimit)))
        : null;
    const viewer: StoredUser = {
      id: `usr-${crypto.randomUUID()}`,
      username,
      displayName,
      role: 'viewer',
      status: 'active',
      approvalStatus: 'approved',
      inviteCode: matchedInvite?.code,
      inviteCodeId: matchedInvite?.id,
      approvedByHost: Boolean(matchedInvite),
      accessDaysLimit: inviteDays,
      accessExpiresAt: inviteDays
        ? new Date(Date.now() + inviteDays * 86_400_000).toISOString()
        : null,
      allowedCategories: Array.isArray(matchedInvite?.allowedCategories)
        ? matchedInvite.allowedCategories
        : null,
      salt,
      passwordHash: hash,
      createdAt: nowIso,
    };
    users.push(viewer);
    writeUsers(users);

    // Transfer redeemed unique code to PlayOn Users tab
    if (matchedInvite && matchedInviteIndex >= 0) {
      invites[matchedInviteIndex] = {
        ...matchedInvite,
        status: 'approved',
        redeemedAt: nowIso,
        approvedAt: nowIso,
        userId: viewer.id,
        username: viewer.username,
        displayName: viewer.displayName,
      };
      writeInvites(invites);
    }

    // Seed the user's primary household profile with chosen username & optional NIP
    const profiles = readFamilyProfiles();
    const pinData = rawPin ? hashSecret(rawPin) : null;
    const avatarColor =
      typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
        ? req.body.avatarColor
        : '#E5A93C';
    profiles.push({
      id: 'default',
      ownerUserId: viewer.id,
      name: displayName,
      username,
      avatarColor,
      isKids: false,
      hasPin: Boolean(pinData),
      pinSalt: pinData?.salt,
      pinHash: pinData?.hash,
      linkedUsername: username,
      createdAt: nowIso,
    });
    writeFamilyProfiles(profiles);

    upsertUserDevice(req, viewer.id, {
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined,
      deviceName: typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined,
      deviceType: req.body?.deviceType,
    });

    const token = createUserToken(viewer);
    setNoStoreAuthHeaders(res);
    setSessionCookie(req, res, token);
    res.status(201).json({
      user: toPublicUser(viewer),
      token,
      approvedViaCode: matchedInvite?.code || undefined,
    });
  });

  // User Login (Admin or Viewer — supports Nom affiché or Identifiant)
  app.post('/api/auth/login', (req, res) => {
    const rawIdentifier =
      typeof req.body?.identifier === 'string'
        ? req.body.identifier.trim()
        : typeof req.body?.username === 'string'
          ? req.body.username.trim()
          : typeof req.body?.displayName === 'string'
            ? req.body.displayName.trim()
            : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawIdentifier || !password) {
      res.status(400).json({ error: 'Nom et mot de passe requis.' });
      return;
    }

    const users = readUsers();
    const user = findAuthenticatedLoginUser(users, rawIdentifier, password, verifySecret);
    if (!user) {
      res.status(401).json({ error: 'Nom ou mot de passe incorrect.' });
      return;
    }
    if (user.approvalStatus === 'pending_approval') {
      res.status(403).json({ error: 'Ce compte est en attente d’approbation par l’hôte Windows.' });
      return;
    }
    if (user.status !== 'active') {
      res.status(403).json({ error: 'Ce compte a été suspendu par l’administrateur.' });
      return;
    }
    if (isUserAccessExpired(user)) {
      res.status(403).json({
        error: 'La durée d’accès à ce compte a expiré. Contactez l’administrateur.',
      });
      return;
    }

    upsertUserDevice(req, user.id, {
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined,
      deviceName: typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined,
      deviceType: req.body?.deviceType,
    });

    const token = createUserToken(user);
    setNoStoreAuthHeaders(res);
    setSessionCookie(req, res, token);
    res.json({ user: toPublicUser(user), token });
  });

  // Legacy PIN support (grants admin token if PIN configured)
  app.get('/api/auth/status', (req, res) => {
    setNoStoreAuthHeaders(res);
    const settings = readSettings();
    const adminConfigured = hasAnyAdminConfigured(settings);
    const user = getAuthenticatedUser(req);
    res.json({
      locked: adminConfigured,
      unlocked: !adminConfigured || user?.role === 'admin',
    });
  });

  app.post('/api/auth/verify', (req, res) => {
    setNoStoreAuthHeaders(res);
    const settings = readSettings();
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!pin || pin.length > 32) {
      res.status(400).json({ error: 'Code PIN invalide.' });
      return;
    }
    if (!verifyPin(pin, settings)) {
      res.status(401).json({ error: 'Code PIN incorrect.' });
      return;
    }
    const token = createUserToken({ id: 'pin-admin', role: 'admin', username: 'admin' });
    setSessionCookie(req, res, token);
    res.json({ unlocked: true, token });
  });

  // Admin User Management & Host Approval / Unique Server Codes
  app.get('/api/invites/validate/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const settings = readSettings();
    if (!/^LS-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
      res.json({ valid: false, serverName: settings.serverName });
      return;
    }
    const invites = readInvites();
    const match = invites.find(
      (inv) =>
        inv.code.toUpperCase() === code &&
        inv.serverInstanceId === settings.serverInstanceId &&
        inv.status === 'pending_use' &&
        !isInviteExpired(inv)
    );
    res.json({
      valid: Boolean(match),
      serverName: settings.serverName,
      serverInstanceId: settings.serverInstanceId,
      label: match?.label || undefined,
    });
  });

  app.post('/api/invites/redeem', (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ error: 'Connectez-vous pour valider un code unique.' });
      return;
    }
    const code =
      typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
    const settings = readSettings();
    const invites = readInvites();
    const idx = invites.findIndex(
      (inv) =>
        inv.code.toUpperCase() === code &&
        inv.serverInstanceId === settings.serverInstanceId &&
        inv.status === 'pending_use' &&
        !isInviteExpired(inv)
    );
    if (idx === -1) {
      res.status(400).json({ error: 'Code unique invalide, expiré ou déjà utilisé.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const updatedInvite: HostInviteCode = {
      ...invites[idx],
      status: 'approved',
      redeemedAt: nowIso,
      approvedAt: nowIso,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
    };
    invites[idx] = updatedInvite;
    writeInvites(invites);

    const users = readUsers();
    const uIdx = users.findIndex((u) => u.id === user.id);
    if (uIdx >= 0) {
      const invDays =
        updatedInvite.accessDaysLimit && updatedInvite.accessDaysLimit > 0
          ? Math.max(1, Math.min(3650, Math.round(updatedInvite.accessDaysLimit)))
          : null;
      users[uIdx] = {
        ...users[uIdx],
        approvalStatus: 'approved',
        approvedByHost: true,
        inviteCode: updatedInvite.code,
        inviteCodeId: updatedInvite.id,
        ...(invDays
          ? {
              accessDaysLimit: invDays,
              accessExpiresAt: new Date(Date.now() + invDays * 86_400_000).toISOString(),
            }
          : {}),
        ...(Array.isArray(updatedInvite.allowedCategories)
          ? { allowedCategories: updatedInvite.allowedCategories }
          : {}),
      };
      writeUsers(users);
    }

    res.json({ invite: updatedInvite, user: uIdx >= 0 ? toPublicUser(users[uIdx]) : user });
  });

  app.get('/api/invites', requireAdmin, (_req, res) => {
    const settings = readSettings();
    const invites = readInvites().filter((i) => i.status !== 'revoked');
    const pendingInvites = invites
      .filter((i) => (i.status === 'pending_use' || i.status === 'pending_approval') && !isInviteExpired(i))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const approvedInvites = invites
      .filter((i) => i.status === 'approved')
      .sort((a, b) => Date.parse(b.approvedAt || b.createdAt) - Date.parse(a.approvedAt || a.createdAt));
    const pendingUsers = readUsers()
      .filter((u) => u.approvalStatus === 'pending_approval')
      .map(toPublicUser);

    res.json({
      serverInstanceId: settings.serverInstanceId,
      serverName: settings.serverName,
      pendingInvites,
      approvedInvites,
      pendingUsers,
    });
  });

  app.post('/api/invites', requireAdmin, (req, res) => {
    const settings = readSettings();
    const invites = readInvites();
    const label =
      typeof req.body?.label === 'string'
        ? req.body.label.replace(/[\r\n<>]/g, '').trim().slice(0, 64)
        : '';
    const expiresHours = Number(req.body?.expiresInHours || 0);
    const expiresAt =
      Number.isFinite(expiresHours) && expiresHours > 0 && expiresHours <= 24 * 365
        ? new Date(Date.now() + expiresHours * 3600 * 1000).toISOString()
        : undefined;

    const rawAccessDays = Number(req.body?.accessDaysLimit);
    const accessDaysLimit =
      req.body?.accessDaysLimit === null || req.body?.accessDaysLimit === 0
        ? null
        : Number.isFinite(rawAccessDays) && rawAccessDays > 0
          ? Math.max(1, Math.min(3650, Math.round(rawAccessDays)))
          : null;

    const allowedCategories = Array.isArray(req.body?.allowedCategories)
      ? Array.from(
          new Set(
            (req.body.allowedCategories as unknown[]).filter(
              (cat): cat is MediaCategory =>
                typeof cat === 'string' && ALLOWED_CATEGORIES.includes(cat as MediaCategory)
            )
          )
        )
      : null;

    const invite: HostInviteCode = {
      id: `inv-${crypto.randomUUID().slice(0, 8)}`,
      code: generateUniqueServerInviteCode(invites),
      serverInstanceId: settings.serverInstanceId,
      serverName: settings.serverName,
      label: label || 'Invité foyer',
      status: 'pending_use',
      createdAt: new Date().toISOString(),
      expiresAt,
      accessDaysLimit,
      allowedCategories,
    };
    invites.unshift(invite);
    writeInvites(invites);
    res.status(201).json({ invite });
  });

  app.post('/api/invites/:id/approve', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const invites = readInvites();
    const idx = invites.findIndex((i) => i.id === id);
    if (idx >= 0) {
      const nowIso = new Date().toISOString();
      invites[idx] = {
        ...invites[idx],
        status: 'approved',
        approvedAt: nowIso,
      };
      writeInvites(invites);
      if (invites[idx].userId) {
        const users = readUsers();
        const uIdx = users.findIndex((u) => u.id === invites[idx].userId);
        if (uIdx >= 0) {
          users[uIdx] = {
            ...users[uIdx],
            status: 'active',
            approvalStatus: 'approved',
            approvedByHost: true,
          };
          writeUsers(users);
        }
      }
      res.json({ invite: invites[idx] });
      return;
    }

    // Fallback: approve a pending user directly by user id
    const users = readUsers();
    const uIdx = users.findIndex((u) => u.id === id);
    if (uIdx === -1) {
      res.status(404).json({ error: 'Code ou demande introuvable.' });
      return;
    }
    users[uIdx] = {
      ...users[uIdx],
      status: 'active',
      approvalStatus: 'approved',
      approvedByHost: true,
    };
    writeUsers(users);
    catalogRevision = Date.now();
    res.json({ user: toPublicUser(users[uIdx]) });
  });

  app.delete('/api/invites/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const invites = readInvites();
    const idx = invites.findIndex((i) => i.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Code unique introuvable.' });
      return;
    }
    writeInvites(invites.filter((i) => i.id !== id));
    res.json({ deletedId: id });
  });

  // Live Playback Heartbeat & Stop (for Admin "En train d'écouter" + Device tracking)
  app.post('/api/playback/heartbeat', (req, res) => {
    const user = getAuthenticatedUser(req);
    const settings = readSettings();
    if (settings.privacy.requireAuthForMedia && !user) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }

    const mediaId = typeof req.body?.mediaId === 'string' ? req.body.mediaId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId)) {
      res.status(400).json({ error: 'mediaId invalide.' });
      return;
    }
    const mediaItem = readCatalog().find((m) => m.id === mediaId);
    if (!mediaItem) {
      res.status(404).json({ error: 'Média introuvable.' });
      return;
    }

    const userId = user?.id || 'household';
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : 'default';
    const profiles = readFamilyProfiles();
    const matchedProfile = profiles.find(
      (p) => p.ownerUserId === userId && p.id === profileId
    );
    const profileName =
      matchedProfile?.name ||
      user?.displayName ||
      'Principal';
    const profileUsername = matchedProfile?.username || matchedProfile?.linkedUsername || user?.username;

    const deviceInfo = upsertUserDevice(req, userId, {
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined,
      deviceName: typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined,
      deviceType: req.body?.deviceType,
      lastMediaTitle: mediaItem.title,
    });

    const positionSec = Math.max(0, Math.floor(Number(req.body?.positionSec || 0) || 0));
    const durationSec = Math.max(
      0,
      Math.floor(Number(req.body?.durationSec || mediaItem.durationSec || 0) || 0)
    );
    const status: 'playing' | 'paused' = req.body?.status === 'paused' ? 'paused' : 'playing';
    const sessionKey = `${userId}:${profileId}:${deviceInfo.id}`;
    const stopKey = `${userId}:${deviceInfo.id}`;
    const stoppedAt = recentPlaybackStops.get(stopKey);
    if (stoppedAt && Date.now() - stoppedAt < 3500) {
      res.json({ ok: true, ignoredAfterStop: true });
      return;
    }
    if (stoppedAt) {
      recentPlaybackStops.delete(stopKey);
    }

    const session: LivePlaybackSession = {
      sessionKey,
      userId,
      profileId,
      profileName,
      profileUsername,
      deviceId: deviceInfo.id,
      deviceName: deviceInfo.deviceName,
      deviceType: deviceInfo.deviceType,
      mediaId: mediaItem.id,
      mediaTitle: mediaItem.title,
      mediaKind: mediaItem.mediaKind,
      posterUrl: mediaItem.posterUrl,
      seriesName: mediaItem.seriesName,
      seasonNumber: mediaItem.seasonNumber,
      episodeNumber: mediaItem.episodeNumber,
      artistName: mediaItem.artistName,
      positionSec,
      durationSec,
      status,
      updatedAt: Date.now(),
    };
    livePlaybackSessions.set(sessionKey, session);
    touchHlsSessionsForMedia(mediaItem.id);
    recordWatchTimeTick(sessionKey, userId, status, false);
    res.json({ ok: true, session });
  });

  app.post('/api/playback/stop', (req, res) => {
    const user = getAuthenticatedUser(req);
    const userId = user?.id || 'household';
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : 'default';
    const mediaId =
      typeof req.body?.mediaId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(req.body.mediaId)
        ? req.body.mediaId
        : '';
    const parsed = parseDeviceFromRequest(req, userId, {
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined,
    });
    const sessionKey = `${userId}:${profileId}:${parsed.deviceId}`;
    recordWatchTimeTick(sessionKey, userId, 'paused', true);
    livePlaybackSessions.delete(sessionKey);
    for (const [key, session] of livePlaybackSessions.entries()) {
      if (
        session.userId === userId &&
        (session.deviceId === parsed.deviceId || session.profileId === profileId)
      ) {
        recordWatchTimeTick(key, userId, 'paused', true);
        livePlaybackSessions.delete(key);
      }
    }
    recentPlaybackStops.set(`${userId}:${parsed.deviceId}`, Date.now());
    if (mediaId) {
      const stillWatchedByAnotherUser = Array.from(livePlaybackSessions.values()).some(
        (s) => s.mediaId === mediaId
      );
      if (!stillWatchedByAnotherUser) {
        stopHlsSessionsForMedia(mediaId);
      }
    }
    res.json({ ok: true });
  });

  // Admin: Full PlayOn Users Overview (Invite Code + Household Names + History + Now Playing + Devices)
  app.get('/api/admin/users-overview', requireAdmin, (req, res) => {
    const summaryOnly = req.query.summary === '1' || req.query.summary === 'true';
    const settings = readSettings();
    const users = readUsers().filter((u) => u.approvalStatus !== 'pending_approval');
    const invites = summaryOnly ? [] : readInvites();
    const allProfiles = summaryOnly ? [] : readFamilyProfiles();
    const progressStore = summaryOnly ? {} : readProgressStore();
    const catalogMap = summaryOnly ? new Map() : new Map(readCatalog().map((item) => [item.id, item]));
    const allDevices = summaryOnly ? [] : readDevices();
    const watchStats = summaryOnly ? {} : readWatchStats();
    const activeSessions = getActiveLivePlaybackSessions();
    const nowMs = Date.now();

    const overviews: AdminPlayOnUserOverview[] = users.map((u) => {
      const nowPlaying = activeSessions.filter((s) => s.userId === u.id);
      if (summaryOnly) {
        return {
          user: toPublicUser(u),
          inviteCode: null,
          householdProfiles: [],
          history: [],
          historyCount: 0,
          totalWatchSeconds: 0,
          nowPlaying,
          devices: [],
        };
      }

      const linkedInvite =
        invites.find((inv) => inv.userId === u.id || (u.inviteCodeId && inv.id === u.inviteCodeId)) ||
        null;

      const userProfiles = allProfiles
        .filter((p) => p.ownerUserId === u.id)
        .map(toPublicFamilyProfile);

      const profileLookup = new Map(userProfiles.map((p) => [p.id, p]));
      const history: AdminHistoryEntry[] = [];
      const bucketPrefix = `${u.id}:`;
      let baselineProgressSec = 0;

      for (const [bucketKey, entriesMap] of Object.entries(progressStore)) {
        if (!bucketKey.startsWith(bucketPrefix)) continue;
        const profId = bucketKey.slice(bucketPrefix.length) || 'default';
        const prof = profileLookup.get(profId);
        for (const [mediaId, entry] of Object.entries(entriesMap || {})) {
          if (!entry || entry.positionSec < 1) continue;
          baselineProgressSec += Math.floor(entry.positionSec);
          const enriched = enrichProgressEntry(entry, catalogMap.get(mediaId));
          history.push({
            profileId: profId,
            profileName: prof?.name || u.displayName,
            profileUsername: prof?.username || prof?.linkedUsername || u.username,
            entry: enriched,
          });
        }
      }
      history.sort((a, b) => (b.entry.updatedAt || 0) - (a.entry.updatedAt || 0));

      const trackedWatchSec = watchStats[u.id]?.totalWatchSeconds || 0;
      const totalWatchSeconds = Math.max(trackedWatchSec, baselineProgressSec);

      const devices = allDevices
        .filter((d) => d.userId === u.id)
        .map((d) => ({
          ...d,
          isOnline:
            nowPlaying.some((s) => s.deviceId === d.id) ||
            nowMs - Date.parse(d.lastSeenAt) < 90_000,
        }))
        .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));

      return {
        user: toPublicUser(u),
        inviteCode: linkedInvite,
        householdProfiles: userProfiles,
        history: history.slice(0, 200),
        historyCount: history.length,
        totalWatchSeconds,
        nowPlaying,
        devices,
      };
    });

    res.json({
      serverInstanceId: settings.serverInstanceId,
      serverName: settings.serverName,
      users: overviews,
    });
  });

  async function buildAdminDashboardStats(): Promise<AdminDashboardStats> {
    const nowMs = Date.now();
    const uptimeSeconds = Math.max(0, Math.floor((nowMs - SERVER_STARTED_AT) / 1000));
    const uptimeHours = Number(((nowMs - SERVER_STARTED_AT) / 3_600_000).toFixed(2));
    const users = readUsers().filter(
      (u) => u.status === 'active' && u.approvalStatus !== 'pending_approval'
    );
    const userById = new Map(users.map((u) => [u.id, u]));
    const activeSessions = getActiveLivePlaybackSessions();
    const allDevices = readDevices();

    const connectedMap = new Map<string, ConnectedUserSummary>();

    for (const [uid, pres] of activeUserPresence.entries()) {
      if (nowMs - pres.lastSeenAt > 120_000) {
        activeUserPresence.delete(uid);
        continue;
      }
      if (!userById.has(uid)) continue;
      connectedMap.set(uid, {
        userId: pres.userId,
        username: pres.username,
        displayName: pres.displayName,
        role: pres.role,
        deviceName: pres.deviceName,
        deviceType: pres.deviceType,
        lastSeenAt: pres.lastSeenAt,
        isPlaying: false,
      });
    }

    for (const dev of allDevices) {
      const seenMs = Date.parse(dev.lastSeenAt);
      if (!Number.isFinite(seenMs) || nowMs - seenMs > 120_000) continue;
      const u = userById.get(dev.userId);
      if (!u) continue;
      const existing = connectedMap.get(u.id);
      if (!existing || seenMs > existing.lastSeenAt) {
        connectedMap.set(u.id, {
          userId: u.id,
          username: u.username,
          displayName: u.displayName,
          role: u.role,
          deviceName: dev.deviceName,
          deviceType: dev.deviceType,
          lastSeenAt: seenMs,
          isPlaying: existing?.isPlaying || false,
          currentMediaTitle: existing?.currentMediaTitle,
        });
      }
    }

    for (const session of activeSessions) {
      const u = userById.get(session.userId);
      if (!u) continue;
      connectedMap.set(u.id, {
        userId: u.id,
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        deviceName: session.deviceName,
        deviceType: session.deviceType,
        lastSeenAt: Math.max(session.updatedAt, connectedMap.get(u.id)?.lastSeenAt || 0),
        isPlaying: session.status === 'playing',
        currentMediaTitle: session.mediaTitle,
      });
    }

    const connectedUsers = Array.from(connectedMap.values()).sort(
      (a, b) => b.lastSeenAt - a.lastSeenAt
    );

    const hostFolders = readHostFolders();
    const catalog = readCatalog();
    const [ram, storageDisks] = await Promise.all([
      getHostRamStats(),
      getHostStorageDisks({
        storageRoot: STORAGE_ROOT,
        uploadsDir: UPLOADS_DIR,
        hostFolders,
        catalog,
        resolveMediaFilePath,
      }),
    ]);

    return {
      startedAt: SERVER_STARTED_AT,
      startedAtIso: SERVER_STARTED_ISO,
      uptimeSeconds,
      uptimeHours,
      downloadBytesPerSec: currentDownloadBps,
      uploadBytesPerSec: currentUploadBps,
      peakDownloadBytesPerSec,
      peakUploadBytesPerSec,
      totalDownloadBytes,
      totalUploadBytes,
      connectedUsersCount: connectedUsers.length,
      connectedUsers,
      activeStreams: activeStreamsCount,
      totalRegisteredUsers: users.length,
      samples: bandwidthSamples.slice(-30),
      ram,
      storageDisks,
    };
  }

  app.get('/api/admin/dashboard', requireAdmin, async (_req, res) => {
    res.json(await buildAdminDashboardStats());
  });

  let cachedSysNestUpdateStatus: {
    status: Awaited<ReturnType<typeof fetchLatestUpdateStatus>>;
    fetchedAt: number;
  } | null = null;

  async function getSysNestUpdateStatus(): Promise<Awaited<ReturnType<typeof fetchLatestUpdateStatus>>> {
    const now = Date.now();
    if (cachedSysNestUpdateStatus && now - cachedSysNestUpdateStatus.fetchedAt < 5 * 60 * 1000) {
      return cachedSysNestUpdateStatus.status;
    }
    const status = await fetchLatestUpdateStatus(false);
    cachedSysNestUpdateStatus = { status, fetchedAt: now };
    return status;
  }

  app.get('/api/integrations/sysnest/monitoring', requireAdmin, async (_req, res) => {
    try {
      const [dashboard, update] = await Promise.all([
        buildAdminDashboardStats(),
        getSysNestUpdateStatus(),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        serverName: readSettings().serverName,
        currentVersion: RELEASE_VERSION,
        latestVersion: update.latestVersion,
        hasUpdate: update.hasUpdate,
        updateCheckedAt: update.checkedAt,
        updateSource: update.source,
        releaseUrl: update.githubReleaseUrl,
        startedAt: dashboard.startedAt,
        startedAtIso: dashboard.startedAtIso,
        uptimeSeconds: dashboard.uptimeSeconds,
        downloadBytesPerSec: dashboard.downloadBytesPerSec,
        uploadBytesPerSec: dashboard.uploadBytesPerSec,
        totalDownloadBytes: dashboard.totalDownloadBytes,
        totalUploadBytes: dashboard.totalUploadBytes,
        connectedUsers: dashboard.connectedUsers.map((user) => ({
          displayName: user.displayName,
          deviceName: user.deviceName,
          deviceType: user.deviceType,
          lastSeenAt: user.lastSeenAt,
          isPlaying: user.isPlaying,
          currentMediaTitle: user.currentMediaTitle,
        })),
        activeStreams: dashboard.activeStreams,
        ram: dashboard.ram
          ? {
              totalBytes: dashboard.ram.totalBytes,
              usedBytes: dashboard.ram.usedBytes,
              freeBytes: dashboard.ram.freeBytes,
              usedPercent: dashboard.ram.usedPercent,
            }
          : undefined,
        storageDisks: dashboard.storageDisks?.map((disk) => ({
          id: disk.id,
          mountLabel: disk.mountLabel,
          totalBytes: disk.totalBytes,
          usedBytes: disk.usedBytes,
          freeBytes: disk.freeBytes,
          usedPercent: disk.usedPercent,
        })),
      });
    } catch (error) {
      console.error('[sysnest-monitoring] Impossible de lire les métriques PlayOn:', error);
      res.status(500).json({ error: 'Impossible de lire les métriques du serveur PlayOn.' });
    }
  });

  app.get('/api/admin/diagnostics', requireAdmin, (_req, res) => {
    const entries = purgeDiagnosticEntriesIfQuiet().sort((a, b) => b.timestamp - a.timestamp);
    const lastIncidentAt = entries[0]?.timestamp ?? null;
    const collectionEnabled = !readSettings().privacy.zeroTelemetry;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      entries: entries.slice(0, 200),
      lastIncidentAt,
      clearsAfter: lastIncidentAt ? lastIncidentAt + DIAGNOSTIC_QUIET_RETENTION_MS : null,
      collectionEnabled,
    });
  });

  app.delete('/api/admin/diagnostics', requireAdmin, (_req, res) => {
    try {
      writeDiagnosticEntries([]);
      res.json({ ok: true });
    } catch (error) {
      console.error('[diagnostics] Suppression manuelle impossible:', error);
      res.status(500).json({ error: 'Impossible d’effacer les journaux de diagnostic.' });
    }
  });

  app.get('/api/users', requireAdmin, (_req, res) => {
    const users = readUsers();
    res.json({ users: users.map(toPublicUser) });
  });

  app.patch('/api/users/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const users = readUsers();
    const idx = users.findIndex((u) => u.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    const target = users[idx];
    const body = (req.body || {}) as Record<string, unknown>;

    if (target.role === 'admin' && body.status === 'suspended') {
      res.status(400).json({ error: 'Impossible de suspendre le compte administrateur.' });
      return;
    }

    const updated: StoredUser = { ...target };

    if (body.status === 'active' || body.status === 'suspended') {
      updated.status = body.status;
    }

    if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
      const nextPass = body.newPassword;
      if (nextPass.length < 6 || nextPass.length > 128) {
        res.status(400).json({
          error: 'Le nouveau mot de passe doit contenir entre 6 et 128 caractères.',
        });
        return;
      }
      const { salt, hash } = hashSecret(nextPass);
      updated.salt = salt;
      updated.passwordHash = hash;
      updated.tokenVersion = (updated.tokenVersion ?? 0) + 1;
    }

    if (target.role !== 'admin') {
      if (body.accessDaysLimit === null || body.accessDaysLimit === 0) {
        updated.accessDaysLimit = null;
        updated.accessExpiresAt = null;
      } else if (typeof body.accessDaysLimit === 'number' && Number.isFinite(body.accessDaysLimit)) {
        const days = Math.max(1, Math.min(3650, Math.round(body.accessDaysLimit)));
        updated.accessDaysLimit = days;
        updated.accessExpiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
      } else if (typeof body.adjustDaysDelta === 'number' && Number.isFinite(body.adjustDaysDelta)) {
        const delta = Math.round(body.adjustDaysDelta);
        const nowMs = Date.now();
        const existingExpMs = updated.accessExpiresAt ? Date.parse(updated.accessExpiresAt) : NaN;
        const baseMs =
          Number.isFinite(existingExpMs) && existingExpMs > nowMs ? existingExpMs : nowMs;
        const nextExpMs = baseMs + delta * 86_400_000;
        if (nextExpMs <= nowMs) {
          updated.accessExpiresAt = new Date(nowMs - 1000).toISOString();
          updated.accessDaysLimit = 0;
        } else {
          const clampedExpMs = Math.min(nowMs + 3650 * 86_400_000, nextExpMs);
          updated.accessExpiresAt = new Date(clampedExpMs).toISOString();
          updated.accessDaysLimit = Math.max(1, Math.ceil((clampedExpMs - nowMs) / 86_400_000));
        }
      } else if (body.accessExpiresAt === null) {
        updated.accessDaysLimit = null;
        updated.accessExpiresAt = null;
      } else if (typeof body.accessExpiresAt === 'string' && body.accessExpiresAt.trim()) {
        const parsedMs = Date.parse(body.accessExpiresAt);
        if (!Number.isFinite(parsedMs)) {
          res.status(400).json({ error: 'Date d’expiration invalide.' });
          return;
        }
        updated.accessExpiresAt = new Date(parsedMs).toISOString();
        updated.accessDaysLimit = Math.max(1, Math.ceil((parsedMs - Date.now()) / 86_400_000));
      }

      if (body.allowedCategories === null) {
        updated.allowedCategories = null;
      } else if (Array.isArray(body.allowedCategories)) {
        const validCats = body.allowedCategories.filter(
          (cat): cat is MediaCategory =>
            typeof cat === 'string' && ALLOWED_CATEGORIES.includes(cat as MediaCategory)
        );
        updated.allowedCategories = Array.from(new Set(validCats));
      }

      if (body.allowedMediaIds === null) {
        updated.allowedMediaIds = null;
      } else if (Array.isArray(body.allowedMediaIds)) {
        const validIds = body.allowedMediaIds.filter(
          (mid): mid is string => typeof mid === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(mid)
        );
        updated.allowedMediaIds = Array.from(new Set(validIds));
      }

      if (body.permissions === null) {
        updated.permissions = { ...DEFAULT_CLIENT_PERMISSIONS };
      } else if (body.permissions && typeof body.permissions === 'object') {
        const currentPerms = normalizeClientPermissions(updated.permissions);
        const rawPerms = body.permissions as Partial<Record<keyof ClientPermissions, unknown>>;
        updated.permissions = {
          canWatchMedia:
            typeof rawPerms.canWatchMedia === 'boolean'
              ? rawPerms.canWatchMedia
              : currentPerms.canWatchMedia,
          canAccessMusic:
            typeof rawPerms.canAccessMusic === 'boolean'
              ? rawPerms.canAccessMusic
              : currentPerms.canAccessMusic,
          canDownloadOffline:
            typeof rawPerms.canDownloadOffline === 'boolean'
              ? rawPerms.canDownloadOffline
              : currentPerms.canDownloadOffline,
          canCastTv:
            typeof rawPerms.canCastTv === 'boolean' ? rawPerms.canCastTv : currentPerms.canCastTv,
          canUseWatchParty:
            typeof rawPerms.canUseWatchParty === 'boolean'
              ? rawPerms.canUseWatchParty
              : currentPerms.canUseWatchParty,
          canManageProfiles:
            typeof rawPerms.canManageProfiles === 'boolean'
              ? rawPerms.canManageProfiles
              : currentPerms.canManageProfiles,
          canChangeTranscode:
            typeof rawPerms.canChangeTranscode === 'boolean'
              ? rawPerms.canChangeTranscode
              : currentPerms.canChangeTranscode,
          canViewHistory:
            typeof rawPerms.canViewHistory === 'boolean'
              ? rawPerms.canViewHistory
              : currentPerms.canViewHistory,
          canSeeDiscover:
            typeof rawPerms.canSeeDiscover === 'boolean'
              ? rawPerms.canSeeDiscover
              : currentPerms.canSeeDiscover,
        };
      }
    }

    users[idx] = updated;
    writeUsers(users);
    catalogRevision = Date.now();

    if (
      updated.status === 'suspended' ||
      isUserAccessExpired(updated) ||
      updated.permissions?.canWatchMedia === false
    ) {
      for (const [key, session] of livePlaybackSessions.entries()) {
        if (session.userId === id) livePlaybackSessions.delete(key);
      }
    }

    res.json({ user: toPublicUser(updated) });
  });

  app.delete('/api/users/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const users = readUsers();
    const target = users.find((u) => u.id === id);
    if (!target) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    if (target.role === 'admin') {
      res.status(400).json({ error: 'Impossible de supprimer le compte administrateur principal.' });
      return;
    }
    writeUsers(users.filter((u) => u.id !== id));
    const allProfilesBeforeUserDelete = readFamilyProfiles();
    const removedUserProfiles = allProfilesBeforeUserDelete.filter((p) => p.ownerUserId === id);
    const remainingUserProfiles = allProfilesBeforeUserDelete.filter((p) => p.ownerUserId !== id);
    writeFamilyProfiles(remainingUserProfiles);
    for (const removedProf of removedUserProfiles) {
      cleanupReplacedAvatarFile(removedProf.avatarUrl, remainingUserProfiles);
    }
    writeDevices(readDevices().filter((d) => d.userId !== id));
    const prog = readProgressStore();
    let progChanged = false;
    for (const key of Object.keys(prog)) {
      if (key.startsWith(`${id}:`)) {
        delete prog[key];
        progChanged = true;
      }
    }
    if (progChanged) writeProgressStore(prog);
    const stats = readWatchStats();
    if (stats[id]) {
      delete stats[id];
      writeWatchStats(stats);
    }
    for (const [key, session] of livePlaybackSessions.entries()) {
      if (session.userId === id) {
        livePlaybackSessions.delete(key);
        liveWatchTickMap.delete(key);
      }
    }
    catalogRevision = Date.now();
    res.json({ deletedId: id });
  });

  // Admin: Bulk restrict, suspend, reactivate, or remove clients from the server
  app.post('/api/admin/users/bulk-action', requireAdmin, (req, res) => {
    const rawIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
    const targetIds = Array.from(
      new Set(
        rawIds.filter(
          (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v)
        )
      )
    );
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    const allowedActions = new Set([
      'suspend',
      'activate',
      'block_playback',
      'allow_playback',
      'limit_days',
      'set_categories',
      'delete',
    ]);
    if (targetIds.length === 0 || !allowedActions.has(action)) {
      res.status(400).json({ error: 'Sélection ou action invalide.' });
      return;
    }

    const users = readUsers();
    const targetSet = new Set(
      users.filter((u) => targetIds.includes(u.id) && u.role !== 'admin').map((u) => u.id)
    );
    if (targetSet.size === 0) {
      res.status(400).json({ error: 'Aucun compte client sélectionnable pour cette action.' });
      return;
    }

    let affectedCount = 0;
    if (action === 'delete') {
      const nextUsers = users.filter((u) => !targetSet.has(u.id));
      affectedCount = users.length - nextUsers.length;
      writeUsers(nextUsers);
      const allProfilesBeforeBulkDelete = readFamilyProfiles();
      const removedBulkProfiles = allProfilesBeforeBulkDelete.filter((p) => targetSet.has(p.ownerUserId));
      const remainingBulkProfiles = allProfilesBeforeBulkDelete.filter((p) => !targetSet.has(p.ownerUserId));
      writeFamilyProfiles(remainingBulkProfiles);
      for (const removedProf of removedBulkProfiles) {
        cleanupReplacedAvatarFile(removedProf.avatarUrl, remainingBulkProfiles);
      }
      writeDevices(readDevices().filter((d) => !targetSet.has(d.userId)));

      const prog = readProgressStore();
      let progChanged = false;
      for (const key of Object.keys(prog)) {
        const uid = key.split(':')[0];
        if (targetSet.has(uid)) {
          delete prog[key];
          progChanged = true;
        }
      }
      if (progChanged) writeProgressStore(prog);

      const stats = readWatchStats();
      let statsChanged = false;
      for (const uid of targetSet) {
        if (stats[uid]) {
          delete stats[uid];
          statsChanged = true;
        }
      }
      if (statsChanged) writeWatchStats(stats);

      for (const [key, session] of livePlaybackSessions.entries()) {
        if (targetSet.has(session.userId)) {
          livePlaybackSessions.delete(key);
          liveWatchTickMap.delete(key);
        }
      }
    } else {
      const daysVal = Number(req.body?.days || 0);
      const boundedDays =
        Number.isFinite(daysVal) && daysVal > 0
          ? Math.max(1, Math.min(3650, Math.round(daysVal)))
          : 0;
      const bulkCategories =
        req.body?.allowedCategories === null
          ? null
          : Array.isArray(req.body?.allowedCategories)
            ? Array.from(
                new Set(
                  (req.body.allowedCategories as unknown[]).filter(
                    (cat): cat is MediaCategory =>
                      typeof cat === 'string' && ALLOWED_CATEGORIES.includes(cat as MediaCategory)
                  )
                )
              )
            : null;
      const nextUsers = users.map((u) => {
        if (!targetSet.has(u.id)) return u;
        affectedCount += 1;
        const updated: StoredUser = { ...u };
        if (action === 'suspend') {
          updated.status = 'suspended';
          updated.tokenVersion = (updated.tokenVersion ?? 0) + 1;
        } else if (action === 'activate') {
          updated.status = 'active';
        } else if (action === 'block_playback') {
          const perms = normalizeClientPermissions(updated.permissions);
          updated.permissions = { ...perms, canWatchMedia: false };
        } else if (action === 'allow_playback') {
          const perms = normalizeClientPermissions(updated.permissions);
          updated.permissions = { ...perms, canWatchMedia: true };
        } else if (action === 'limit_days') {
          if (boundedDays === 0) {
            updated.accessDaysLimit = null;
            updated.accessExpiresAt = null;
          } else {
            updated.accessDaysLimit = boundedDays;
            updated.accessExpiresAt = new Date(Date.now() + boundedDays * 86_400_000).toISOString();
          }
        } else if (action === 'set_categories') {
          updated.allowedCategories = bulkCategories;
        }

        if (
          updated.status === 'suspended' ||
          isUserAccessExpired(updated) ||
          updated.permissions?.canWatchMedia === false
        ) {
          for (const [key, session] of livePlaybackSessions.entries()) {
            if (session.userId === updated.id) livePlaybackSessions.delete(key);
          }
        }
        return updated;
      });
      writeUsers(nextUsers);
    }

    catalogRevision = Date.now();
    res.json({ ok: true, action, affectedCount });
  });

  // Admin: Add a family member account directly
  app.post('/api/users/family', requireAdmin, (req, res) => {
    const username =
      typeof req.body?.username === 'string'
        ? req.body.username.trim().toLowerCase()
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim().slice(0, 48)
        : username;
    const isKids = Boolean(req.body?.isKids);
    const avatarColor =
      typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
        ? req.body.avatarColor
        : '#E5A93C';

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({
        error: 'Identifiant invalide (3 à 32 caractères : lettres, chiffres, . _ -).',
      });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Mot de passe requis (minimum 6 caractères).' });
      return;
    }

    const users = readUsers();
    if (users.some((u) => u.username === username)) {
      res.status(409).json({ error: 'Cet identifiant existe déjà.' });
      return;
    }

    const rawDays = Number(req.body?.accessDaysLimit);
    const initialAccessDaysLimit =
      req.body?.accessDaysLimit === null || req.body?.accessDaysLimit === 0
        ? null
        : Number.isFinite(rawDays) && rawDays > 0
          ? Math.max(1, Math.min(3650, Math.round(rawDays)))
          : null;
    const initialAccessExpiresAt = initialAccessDaysLimit
      ? new Date(Date.now() + initialAccessDaysLimit * 86_400_000).toISOString()
      : null;
    const initialAllowedCategories = Array.isArray(req.body?.allowedCategories)
      ? Array.from(
          new Set(
            (req.body.allowedCategories as unknown[]).filter(
              (cat): cat is MediaCategory =>
                typeof cat === 'string' && ALLOWED_CATEGORIES.includes(cat as MediaCategory)
            )
          )
        )
      : null;
    const initialPermissions =
      req.body?.permissions && typeof req.body.permissions === 'object'
        ? normalizeClientPermissions(req.body.permissions as Partial<ClientPermissions>)
        : undefined;

    const { salt, hash } = hashSecret(password);
    const member: StoredUser = {
      id: `usr-${crypto.randomUUID()}`,
      username,
      displayName,
      role: 'viewer',
      status: 'active',
      approvalStatus: 'approved',
      approvedByHost: true,
      accessDaysLimit: initialAccessDaysLimit,
      accessExpiresAt: initialAccessExpiresAt,
      allowedCategories: initialAllowedCategories,
      ...(initialPermissions ? { permissions: initialPermissions } : {}),
      salt,
      passwordHash: hash,
      createdAt: new Date().toISOString(),
    };
    users.push(member);
    writeUsers(users);

    // Seed the member's own primary household profile, plus optionally in caller's Family Space
    const caller = getAuthenticatedUser(req);
    const ownerUserId = caller?.id || 'household';
    const ownHouseholdOnly = Boolean(req.body?.ownHouseholdOnly);
    const rawPin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    const pinData = rawPin && rawPin.length >= 4 && rawPin.length <= 12 ? hashSecret(rawPin) : null;
    const profiles = readFamilyProfiles();
    const nowProfileIso = new Date().toISOString();
    const memberOwnProfile: StoredFamilyProfile = {
      id: 'default',
      ownerUserId: member.id,
      name: displayName,
      username,
      avatarColor,
      isKids,
      hasPin: Boolean(pinData),
      pinSalt: pinData?.salt,
      pinHash: pinData?.hash,
      linkedUsername: username,
      createdAt: nowProfileIso,
    };
    profiles.push(memberOwnProfile);

    let returnedProfile = memberOwnProfile;
    if (!ownHouseholdOnly && ownerUserId !== member.id) {
      const callerProfile: StoredFamilyProfile = {
        id: `prof-${crypto.randomUUID().slice(0, 8)}`,
        ownerUserId,
        name: displayName,
        username,
        avatarColor,
        isKids,
        hasPin: Boolean(pinData),
        pinSalt: pinData?.salt,
        pinHash: pinData?.hash,
        linkedUsername: username,
        createdAt: nowProfileIso,
      };
      profiles.push(callerProfile);
      returnedProfile = callerProfile;
    }
    writeFamilyProfiles(profiles);
    catalogRevision = Date.now();

    res.status(201).json({ user: toPublicUser(member), profile: toPublicFamilyProfile(returnedProfile) });
  });

  // Family Profiles Space (self-service profiles, household members, optional NIP per profile)
  app.get('/api/family/profiles', (req, res) => {
    setNoStoreAuthHeaders(res);
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const all = readFamilyProfiles();
    let mine = all.filter((p) => p.ownerUserId === ownerUserId);

    if (mine.length === 0) {
      const seed: StoredFamilyProfile = {
        id: 'default',
        ownerUserId,
        name: user?.displayName || 'Principal',
        username: user?.username || 'principal',
        avatarColor: '#E5A93C',
        isKids: false,
        hasPin: false,
        linkedUsername: user?.username,
        createdAt: new Date().toISOString(),
      };
      all.push(seed);
      writeFamilyProfiles(all);
      mine = [seed];
    }

    res.json({ profiles: mine.map(toPublicFamilyProfile) });
  });

  app.post('/api/family/profiles', (req, res) => {
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    if (settings.privacy.requireAuthForMedia && !user) {
      res.status(401).json({ error: 'Connexion requise pour créer un profil ou ajouter un membre du foyer.' });
      return;
    }
    if (!hasClientPermission(user, 'canManageProfiles')) {
      res.status(403).json({ error: 'La création de profils foyer est désactivée par l’administrateur.' });
      return;
    }

    const ownerUserId = user?.id || 'household';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 40) : '';
    if (!name) {
      res.status(400).json({ error: 'Prénom ou nom du profil requis.' });
      return;
    }

    const rawUsername =
      typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    if (rawUsername && !/^[a-z0-9_.-]{3,32}$/.test(rawUsername)) {
      res.status(400).json({
        error: 'Nom d’utilisateur invalide (3 à 32 caractères : lettres, chiffres, . _ -).',
      });
      return;
    }

    const rawPin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (rawPin && (rawPin.length < 4 || rawPin.length > 12)) {
      res.status(400).json({
        error: 'Le code NIP optionnel doit contenir entre 4 et 12 caractères.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const createAccount = Boolean(req.body?.createAccount) && Boolean(password);
    if (createAccount) {
      const canCreateUser =
        settings.privacy.allowSelfRegistration || !hasAnyAdminConfigured(settings) || user?.role === 'admin';
      if (!canCreateUser) {
        res.status(403).json({ error: 'La création de compte distant libre est désactivée par l’hôte.' });
        return;
      }
      if (!rawUsername) {
        res.status(400).json({ error: 'Choisissez un nom d’utilisateur pour l’accès distant.' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Mot de passe requis (minimum 6 caractères).' });
        return;
      }
    }

    const avatarColor =
      typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
        ? req.body.avatarColor
        : '#38BDF8';
    const isKids = Boolean(req.body?.isKids);

    const all = readFamilyProfiles();
    const mine = all.filter((p) => p.ownerUserId === ownerUserId);
    if (rawUsername && mine.some((p) => (p.username || p.linkedUsername) === rawUsername)) {
      res.status(409).json({ error: 'Ce nom d’utilisateur existe déjà dans ce foyer.' });
      return;
    }

    let linkedUsername: string | undefined;
    if (createAccount && rawUsername) {
      const users = readUsers();
      if (users.some((u) => u.username === rawUsername)) {
        res.status(409).json({ error: 'Cet identifiant de connexion est déjà utilisé.' });
        return;
      }
      const { salt, hash } = hashSecret(password);
      users.push({
        id: `usr-${crypto.randomUUID()}`,
        username: rawUsername,
        displayName: name,
        role: 'viewer',
        status: 'active',
        salt,
        passwordHash: hash,
        createdAt: new Date().toISOString(),
      });
      writeUsers(users);
      linkedUsername = rawUsername;
    }

    // Ensure owner default exists first
    if (mine.length === 0) {
      all.push({
        id: 'default',
        ownerUserId,
        name: user?.displayName || 'Principal',
        username: user?.username || 'principal',
        avatarColor: '#E5A93C',
        isKids: false,
        hasPin: false,
        linkedUsername: user?.username,
        createdAt: new Date().toISOString(),
      });
    }

    const pinData = rawPin ? hashSecret(rawPin) : null;
    const profile: StoredFamilyProfile = {
      id: `prof-${crypto.randomUUID().slice(0, 8)}`,
      ownerUserId,
      name,
      username: rawUsername || undefined,
      avatarColor,
      isKids,
      hasPin: Boolean(pinData),
      pinSalt: pinData?.salt,
      pinHash: pinData?.hash,
      linkedUsername,
      createdAt: new Date().toISOString(),
    };
    all.push(profile);
    writeFamilyProfiles(all);
    res.status(201).json({ profile: toPublicFamilyProfile(profile) });
  });

  app.post('/api/family/profiles/:id/verify-pin', (req, res) => {
    const id = String(req.params.id || '');
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const all = readFamilyProfiles();
    const profile = all.find((p) => p.ownerUserId === ownerUserId && p.id === id);
    if (!profile) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    if (!profile.pinHash || !profile.pinSalt) {
      res.json({ verified: true, profile: toPublicFamilyProfile(profile) });
      return;
    }
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!pin || !verifySecret(pin, profile.pinSalt, profile.pinHash)) {
      res.status(401).json({ error: 'Code NIP incorrect.' });
      return;
    }
    res.json({ verified: true, profile: toPublicFamilyProfile(profile) });
  });

  app.patch('/api/family/profiles/:id', (req, res) => {
    const id = String(req.params.id || '');
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    if (settings.privacy.requireAuthForMedia && !user) {
      res.status(401).json({ error: 'Connexion requise.' });
      return;
    }

    const bodyKeys = Object.keys((req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>);
    const isAvatarAppearanceOnly =
      bodyKeys.length > 0 &&
      bodyKeys.every((k) => k === 'avatarColor' || k === 'removeAvatar' || k === 'currentPin');

    if (!isAvatarAppearanceOnly && !hasClientPermission(user, 'canManageProfiles')) {
      res.status(403).json({ error: 'La modification de profils foyer est désactivée par l’administrateur.' });
      return;
    }

    const ownerUserId = user?.id || 'household';
    const all = readFamilyProfiles();
    const idx = all.findIndex((p) => p.ownerUserId === ownerUserId && p.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }

    const current = all[idx];
    if (current.pinHash && current.pinSalt && user?.role !== 'admin') {
      const currentPin =
        typeof req.body?.currentPin === 'string'
          ? req.body.currentPin.trim()
          : typeof req.headers['x-profile-pin'] === 'string'
            ? req.headers['x-profile-pin'].trim()
            : '';
      if (!currentPin || !verifySecret(currentPin, current.pinSalt, current.pinHash)) {
        res.status(401).json({ error: 'Entrez le NIP actuel pour modifier ce profil.' });
        return;
      }
    }

    const nextName =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim().slice(0, 40)
        : current.name;

    let nextUsername = current.username;
    if (typeof req.body?.username === 'string') {
      const cleaned = req.body.username.trim().toLowerCase();
      if (cleaned && !/^[a-z0-9_.-]{3,32}$/.test(cleaned)) {
        res.status(400).json({
          error: 'Nom d’utilisateur invalide (3 à 32 caractères : lettres, chiffres, . _ -).',
        });
        return;
      }
      if (
        cleaned &&
        all.some(
          (p) =>
            p.ownerUserId === ownerUserId &&
            p.id !== id &&
            (p.username || p.linkedUsername) === cleaned
        )
      ) {
        res.status(409).json({ error: 'Ce nom d’utilisateur est déjà pris dans le foyer.' });
        return;
      }
      nextUsername = cleaned || undefined;
    }

    const nextColor =
      typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
        ? req.body.avatarColor
        : current.avatarColor;
    const nextKids = typeof req.body?.isKids === 'boolean' ? req.body.isKids : current.isKids;
    const oldAvatarUrl = current.avatarUrl;
    const nextAvatarUrl = req.body?.removeAvatar === true ? undefined : current.avatarUrl;

    let pinSalt = current.pinSalt;
    let pinHash = current.pinHash;
    if (req.body?.removePin === true) {
      pinSalt = undefined;
      pinHash = undefined;
    } else if (typeof req.body?.newPin === 'string' && req.body.newPin.trim()) {
      const trimmed = req.body.newPin.trim();
      if (trimmed.length < 4 || trimmed.length > 12) {
        res.status(400).json({ error: 'Le NIP doit contenir entre 4 et 12 caractères.' });
        return;
      }
      const hashed = hashSecret(trimmed);
      pinSalt = hashed.salt;
      pinHash = hashed.hash;
    }

    all[idx] = {
      ...current,
      name: nextName,
      username: nextUsername,
      avatarColor: nextColor,
      avatarUrl: nextAvatarUrl,
      isKids: nextKids,
      hasPin: Boolean(pinHash),
      pinSalt,
      pinHash,
    };
    writeFamilyProfiles(all);
    if (req.body?.removeAvatar === true && oldAvatarUrl) {
      cleanupReplacedAvatarFile(oldAvatarUrl, all, `${ownerUserId}:${id}`);
    }
    res.json({ profile: toPublicFamilyProfile(all[idx]) });
  });

  app.post(
    '/api/family/profiles/:id/avatar',
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '15mb' }),
    (req, res) => {
      const id = String(req.params.id || '');
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        res.status(400).json({ error: 'Identifiant de profil invalide.' });
        return;
      }
      const settings = readSettings();
      const user = getAuthenticatedUser(req);
      if (settings.privacy.requireAuthForMedia && !user) {
        res.status(401).json({ error: 'Connexion requise pour modifier votre avatar.' });
        return;
      }

      const ownerUserId = user?.id || 'household';
      const all = readFamilyProfiles();
      const idx = all.findIndex((p) => p.ownerUserId === ownerUserId && p.id === id);
      if (idx === -1) {
        res.status(404).json({ error: 'Profil introuvable.' });
        return;
      }

      const current = all[idx];
      if (current.pinHash && current.pinSalt && user?.role !== 'admin') {
        const suppliedPin =
          typeof req.headers['x-profile-pin'] === 'string'
            ? req.headers['x-profile-pin'].trim()
            : '';
        if (!suppliedPin || !verifySecret(suppliedPin, current.pinSalt, current.pinHash)) {
          res.status(401).json({ error: 'Entrez le NIP actuel pour modifier l’avatar de ce profil.' });
          return;
        }
      }

      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Image d’avatar vide.' });
        return;
      }

      let rawName = 'avatar.jpg';
      const rawNameHeader = String(req.headers['x-avatar-filename'] || 'avatar.jpg');
      try {
        rawName = decodeURIComponent(rawNameHeader);
      } catch {
        rawName = rawNameHeader;
      }
      const detected = detectImageFormat(
        body,
        rawName,
        String(req.headers['content-type'] || '')
      );
      if (!detected || detected.ext === '.svg') {
        res.status(400).json({
          error: 'Format image non pris en charge (JPG, PNG, WebP, GIF, AVIF, HEIC, BMP).',
        });
        return;
      }

      const safeAvatarName = `avatar-${id}-${Date.now()}${detected.ext}`;
      const destPath = path.resolve(AVATARS_DIR, safeAvatarName);
      if (!destPath.startsWith(AVATARS_DIR + path.sep)) {
        res.status(400).json({ error: 'Chemin d’avatar invalide.' });
        return;
      }

      fs.writeFileSync(destPath, body);
      const oldAvatarUrl = current.avatarUrl;
      all[idx] = {
        ...current,
        avatarUrl: `/api/avatars/${safeAvatarName}`,
      };
      writeFamilyProfiles(all);
      if (oldAvatarUrl) {
        cleanupReplacedAvatarFile(oldAvatarUrl, all, `${ownerUserId}:${id}`);
      }
      res.json({ profile: toPublicFamilyProfile(all[idx]) });
    }
  );

  app.delete('/api/family/profiles/:id/avatar', (req, res) => {
    const id = String(req.params.id || '');
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    if (settings.privacy.requireAuthForMedia && !user) {
      res.status(401).json({ error: 'Connexion requise.' });
      return;
    }

    const ownerUserId = user?.id || 'household';
    const all = readFamilyProfiles();
    const idx = all.findIndex((p) => p.ownerUserId === ownerUserId && p.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }

    const current = all[idx];
    if (current.pinHash && current.pinSalt && user?.role !== 'admin') {
      const suppliedPin =
        typeof req.body?.currentPin === 'string'
          ? req.body.currentPin.trim()
          : typeof req.headers['x-profile-pin'] === 'string'
            ? req.headers['x-profile-pin'].trim()
            : '';
      if (!suppliedPin || !verifySecret(suppliedPin, current.pinSalt, current.pinHash)) {
        res.status(401).json({ error: 'Entrez le NIP actuel pour retirer l’avatar de ce profil.' });
        return;
      }
    }

    const oldAvatarUrl = current.avatarUrl;
    all[idx] = {
      ...current,
      avatarUrl: undefined,
    };
    writeFamilyProfiles(all);
    if (oldAvatarUrl) {
      cleanupReplacedAvatarFile(oldAvatarUrl, all, `${ownerUserId}:${id}`);
    }
    res.json({ profile: toPublicFamilyProfile(all[idx]) });
  });

  app.delete('/api/family/profiles/:id', (req, res) => {
    const id = String(req.params.id || '');
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canManageProfiles')) {
      res.status(403).json({ error: 'La suppression de profils foyer est désactivée par l’administrateur.' });
      return;
    }
    const ownerUserId = user?.id || 'household';
    const all = readFamilyProfiles();
    const mine = all.filter((p) => p.ownerUserId === ownerUserId);
    if (mine.length <= 1) {
      res.status(400).json({ error: 'Au moins un profil doit rester actif.' });
      return;
    }
    const target = mine.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    if (target.pinHash && target.pinSalt && user?.role !== 'admin') {
      const suppliedPin =
        typeof req.body?.pin === 'string'
          ? req.body.pin.trim()
          : typeof req.headers['x-profile-pin'] === 'string'
            ? req.headers['x-profile-pin'].trim()
            : '';
      if (!suppliedPin || !verifySecret(suppliedPin, target.pinSalt, target.pinHash)) {
        res.status(401).json({ error: 'Code NIP requis pour supprimer ce profil protégé.' });
        return;
      }
    }
    const next = all.filter((p) => !(p.ownerUserId === ownerUserId && p.id === id));
    writeFamilyProfiles(next);
    cleanupReplacedAvatarFile(target.avatarUrl, next);
    res.json({ deletedId: id });
  });

  // Cross-device Watch Progress & Rich Listening History
  app.get('/api/progress', (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canViewHistory')) {
      res.json({ progress: {} });
      return;
    }
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.query.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.query.profileId)
        ? req.query.profileId
        : 'default';
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readProgressStore();
    const rawBucket = store[bucketKey] || {};
    const catalogMap = new Map(readCatalog().map((item) => [item.id, item]));
    const enrichedBucket: Record<string, WatchProgressEntry> = {};
    for (const [mediaId, entry] of Object.entries(rawBucket)) {
      enrichedBucket[mediaId] = enrichProgressEntry(entry, catalogMap.get(mediaId));
    }
    res.json({ progress: enrichedBucket });
  });

  app.post('/api/progress', (req, res) => {
    const settings = readSettings();
    if (settings.privacy.disableHistory) {
      res.json({ saved: false });
      return;
    }
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canViewHistory')) {
      res.json({ saved: false });
      return;
    }
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : 'default';
    const mediaId = typeof req.body?.mediaId === 'string' ? req.body.mediaId.trim() : '';
    const positionSec = Number(req.body?.positionSec || 0);
    const durationSec = Number(req.body?.durationSec || 0);

    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId) || !Number.isFinite(positionSec)) {
      res.status(400).json({ error: 'Paramètres de progression invalides.' });
      return;
    }

    const mediaItem = readCatalog().find((m) => m.id === mediaId);
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readProgressStore();
    if (!store[bucketKey]) store[bucketKey] = {};
    const previous = store[bucketKey][mediaId];
    const requestedClientUpdatedAt = Number(req.body?.clientUpdatedAt);
    const nowMs = Date.now();
    const incomingDeviceId =
      typeof req.body?.deviceId === 'string' && req.body.deviceId.trim()
        ? req.body.deviceId.trim().slice(0, 64)
        : undefined;
    const sourceTabId =
      typeof req.body?.tabId === 'string' && req.body.tabId.trim()
        ? req.body.tabId.trim().slice(0, 64)
        : typeof req.headers['x-playon-tab-id'] === 'string'
          ? req.headers['x-playon-tab-id'].trim().slice(0, 64)
          : undefined;
    const forceUpdate = req.body?.force === true;
    const bypassStale = shouldBypassStaleProgressCheck(previous, {
      force: forceUpdate,
      deviceId: incomingDeviceId,
      nowMs,
    });
    let clientUpdatedAt =
      Number.isFinite(requestedClientUpdatedAt) && requestedClientUpdatedAt > 0
        ? Math.floor(requestedClientUpdatedAt)
        : nowMs;
    if (bypassStale) {
      clientUpdatedAt = Math.max(nowMs, (previous?.clientUpdatedAt || 0) + 1, clientUpdatedAt);
    } else if (isStaleProgressUpdate(previous, clientUpdatedAt)) {
      res.json({ saved: true, entry: previous, stale: true });
      return;
    }

    const watched = resolveWatchedState(previous, req.body?.watched);
    const baseEntry: WatchProgressEntry = {
      mediaId,
      positionSec: Math.max(0, Math.floor(positionSec)),
      durationSec: Math.max(0, Math.floor(Number.isFinite(durationSec) ? durationSec : 0)),
      updatedAt: nowMs,
      clientUpdatedAt,
      ...(incomingDeviceId ? { deviceId: incomingDeviceId } : previous?.deviceId ? { deviceId: previous.deviceId } : {}),
      ...(typeof watched === 'boolean' ? { watched } : {}),
    };
    store[bucketKey][mediaId] = enrichProgressEntry(baseEntry, mediaItem);
    writeProgressStore(store);
    if (isServerProgressEntryCompleted(store[bucketKey][mediaId], mediaItem)) {
      pruneWatchedNotificationsForBucket(bucketKey, [mediaId]);
    }
    broadcastUserSync(ownerUserId, 'progress', profileId, {
      mediaId,
      cleared: false,
      sourceTabId,
    });
    res.json({ saved: true, entry: store[bucketKey][mediaId] });
  });

  app.delete('/api/progress', (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canViewHistory')) {
      res.status(403).json({ error: 'Historique désactivé pour ce compte.' });
      return;
    }
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.query.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.query.profileId)
        ? req.query.profileId
        : 'default';
    const mediaId = typeof req.query.mediaId === 'string' ? req.query.mediaId.trim() : '';
    const sourceTabId =
      typeof req.headers['x-playon-tab-id'] === 'string'
        ? req.headers['x-playon-tab-id'].trim().slice(0, 64)
        : undefined;
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readProgressStore();
    if (store[bucketKey]) {
      if (mediaId) {
        delete store[bucketKey][mediaId];
      } else {
        delete store[bucketKey];
      }
      writeProgressStore(store);
      broadcastUserSync(ownerUserId, 'progress', profileId, {
        mediaId: mediaId || null,
        cleared: true,
        sourceTabId,
      });
    }
    res.json({ cleared: true });
  });

  app.get('/api/watchlist', (req, res) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.query.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.query.profileId)
        ? req.query.profileId
        : 'default';
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readWatchlistStore();
    const rawList = Array.isArray(store[bucketKey]) ? store[bucketKey] : [];
    const catalogList = readCatalog();
    const catalogIds = new Set(catalogList.map((item) => item.id));
    const catalogSeriesKeys = new Set(
      catalogList
        .map((item) => (item.seriesName || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const cleaned = rawList.filter((entry) => {
      const seriesKey = (entry.seriesName || '').trim().toLowerCase();
      if (seriesKey) return catalogSeriesKeys.has(seriesKey) || catalogIds.has(entry.mediaId);
      return catalogIds.has(entry.mediaId);
    });
    if (cleaned.length !== rawList.length) {
      store[bucketKey] = cleaned;
      writeWatchlistStore(store);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ watchlist: cleaned });
  });

  app.post('/api/watchlist', (req, res) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : 'default';
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readWatchlistStore();

    if (Array.isArray(req.body?.items)) {
      const sanitized: StoredWatchlistEntry[] = [];
      for (const rawEntry of req.body.items as Array<Record<string, unknown>>) {
        const mediaId = typeof rawEntry?.mediaId === 'string' ? rawEntry.mediaId.trim() : '';
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId)) continue;
        sanitized.push({
          mediaId,
          seriesName:
            typeof rawEntry?.seriesName === 'string' && rawEntry.seriesName.trim()
              ? rawEntry.seriesName.trim()
              : undefined,
          addedAt:
            typeof rawEntry?.addedAt === 'number' && Number.isFinite(rawEntry.addedAt)
              ? rawEntry.addedAt
              : Date.now(),
          title: typeof rawEntry?.title === 'string' ? rawEntry.title : undefined,
          posterUrl: typeof rawEntry?.posterUrl === 'string' ? rawEntry.posterUrl : undefined,
          category:
            typeof rawEntry?.category === 'string'
              ? (rawEntry.category as MediaItem['category'])
              : undefined,
          mediaKind:
            typeof rawEntry?.mediaKind === 'string'
              ? (rawEntry.mediaKind as MediaItem['mediaKind'])
              : undefined,
        });
      }
      store[bucketKey] = sanitized;
      writeWatchlistStore(store);
      const sourceTabId =
        typeof req.body?.tabId === 'string' && req.body.tabId.trim()
          ? req.body.tabId.trim().slice(0, 64)
          : typeof req.headers['x-playon-tab-id'] === 'string'
            ? req.headers['x-playon-tab-id'].trim().slice(0, 64)
            : undefined;
      broadcastUserSync(ownerUserId, 'watchlist', profileId, { sourceTabId });
      res.json({ saved: true, watchlist: sanitized });
      return;
    }

    const mediaId = typeof req.body?.mediaId === 'string' ? req.body.mediaId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId)) {
      res.status(400).json({ error: 'Identifiant média invalide.' });
      return;
    }
    const isSeriesGroup = Boolean(req.body?.isSeriesGroup);
    const mediaItem = readCatalog().find((m) => m.id === mediaId);
    const seriesName =
      (typeof req.body?.seriesName === 'string' && req.body.seriesName.trim()) ||
      mediaItem?.seriesName ||
      undefined;
    const seriesKey = (isSeriesGroup || mediaItem?.category === 'Séries') && seriesName
      ? seriesName.trim().toLowerCase()
      : '';

    const currentList = Array.isArray(store[bucketKey]) ? [...store[bucketKey]] : [];
    const existingIndex = currentList.findIndex((entry) => {
      const entryKey = (entry.seriesName || '').trim().toLowerCase();
      if (seriesKey) {
        return entryKey ? entryKey === seriesKey : entry.mediaId === mediaId;
      }
      return !entryKey && entry.mediaId === mediaId;
    });

    const explicitInWatchlist =
      typeof req.body?.inWatchlist === 'boolean' ? req.body.inWatchlist : undefined;
    const shouldAdd =
      explicitInWatchlist !== undefined ? explicitInWatchlist : existingIndex === -1;

    let nextList: StoredWatchlistEntry[];
    if (shouldAdd) {
      if (existingIndex >= 0) {
        nextList = currentList;
      } else {
        const entry: StoredWatchlistEntry = {
          mediaId,
          seriesName: seriesKey ? seriesName : undefined,
          addedAt: Date.now(),
          title: seriesKey ? seriesName : mediaItem?.title,
          posterUrl: mediaItem?.posterUrl || mediaItem?.backdropUrl,
          category: mediaItem?.category,
          mediaKind: mediaItem?.mediaKind,
        };
        nextList = [entry, ...currentList];
      }
    } else {
      nextList = currentList.filter((entry) => {
        const entryKey = (entry.seriesName || '').trim().toLowerCase();
        if (seriesKey) {
          return entryKey ? entryKey !== seriesKey : entry.mediaId !== mediaId;
        }
        return !(!entryKey && entry.mediaId === mediaId);
      });
    }

    store[bucketKey] = nextList;
    writeWatchlistStore(store);
    const sourceTabId =
      typeof req.body?.tabId === 'string' && req.body.tabId.trim()
        ? req.body.tabId.trim().slice(0, 64)
        : typeof req.headers['x-playon-tab-id'] === 'string'
          ? req.headers['x-playon-tab-id'].trim().slice(0, 64)
          : undefined;
    broadcastUserSync(ownerUserId, 'watchlist', profileId, { mediaId, sourceTabId });
    res.json({ saved: true, inWatchlist: shouldAdd, watchlist: nextList });
  });

  app.get('/api/favorites', (req, res) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.query.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.query.profileId)
        ? req.query.profileId
        : 'default';
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readFavoritesStore();
    const rawList = Array.isArray(store[bucketKey]) ? store[bucketKey] : [];
    const catalogList = readCatalog();
    const catalogIds = new Set(catalogList.map((item) => item.id));
    const catalogSeriesKeys = new Set<string>();
    for (const item of catalogList) {
      const followKey = getContentFollowKey(item);
      if (followKey?.startsWith('series:')) {
        catalogSeriesKeys.add(followKey);
      }
      const rawSeries = (item.seriesName || '').trim().toLowerCase();
      if (rawSeries) catalogSeriesKeys.add(rawSeries);
    }
    const cleaned = rawList.filter((entry) => {
      const rawSeries = (entry.seriesName || '').trim();
      if (rawSeries) {
        const normalizedKey = getContentFollowKey({
          category: 'Séries',
          title: rawSeries,
          seriesName: undefined,
          collectionName: undefined,
          seasonNumber: undefined,
          episodeNumber: undefined,
        });
        return (
          catalogSeriesKeys.has(rawSeries.toLowerCase()) ||
          Boolean(normalizedKey && catalogSeriesKeys.has(normalizedKey)) ||
          catalogIds.has(entry.mediaId)
        );
      }
      return catalogIds.has(entry.mediaId);
    });
    if (cleaned.length !== rawList.length) {
      store[bucketKey] = cleaned;
      writeFavoritesStore(store);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ favorites: cleaned });
  });

  app.post('/api/favorites', (req, res) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : 'default';
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readFavoritesStore();

    if (Array.isArray(req.body?.items)) {
      const sanitized: StoredWatchlistEntry[] = [];
      for (const rawEntry of req.body.items as Array<Record<string, unknown>>) {
        const mediaId = typeof rawEntry?.mediaId === 'string' ? rawEntry.mediaId.trim() : '';
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId)) continue;
        sanitized.push({
          mediaId,
          seriesName:
            typeof rawEntry?.seriesName === 'string' && rawEntry.seriesName.trim()
              ? rawEntry.seriesName.trim()
              : undefined,
          addedAt:
            typeof rawEntry?.addedAt === 'number' && Number.isFinite(rawEntry.addedAt)
              ? rawEntry.addedAt
              : Date.now(),
          title: typeof rawEntry?.title === 'string' ? rawEntry.title : undefined,
          posterUrl: typeof rawEntry?.posterUrl === 'string' ? rawEntry.posterUrl : undefined,
          category:
            typeof rawEntry?.category === 'string'
              ? (rawEntry.category as MediaItem['category'])
              : undefined,
          mediaKind:
            typeof rawEntry?.mediaKind === 'string'
              ? (rawEntry.mediaKind as MediaItem['mediaKind'])
              : undefined,
        });
      }
      store[bucketKey] = sanitized;
      writeFavoritesStore(store);
      const sourceTabId =
        typeof req.body?.tabId === 'string' && req.body.tabId.trim()
          ? req.body.tabId.trim().slice(0, 64)
          : typeof req.headers['x-playon-tab-id'] === 'string'
            ? req.headers['x-playon-tab-id'].trim().slice(0, 64)
            : undefined;
      broadcastUserSync(ownerUserId, 'favorites', profileId, { sourceTabId });
      res.json({ saved: true, favorites: sanitized });
      return;
    }

    const mediaId = typeof req.body?.mediaId === 'string' ? req.body.mediaId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId)) {
      res.status(400).json({ error: 'Identifiant média invalide.' });
      return;
    }
    const isSeriesGroup = Boolean(req.body?.isSeriesGroup);
    const mediaItem = readCatalog().find((m) => m.id === mediaId);
    const seriesName =
      (typeof req.body?.seriesName === 'string' && req.body.seriesName.trim()) ||
      mediaItem?.seriesName ||
      undefined;
    const isSeriesMedia =
      isSeriesGroup ||
      mediaItem?.category === 'Séries' ||
      mediaItem?.seasonNumber !== undefined ||
      mediaItem?.episodeNumber !== undefined;
    const seriesKey = isSeriesMedia && seriesName
      ? seriesName.trim().toLowerCase()
      : '';

    const currentList = Array.isArray(store[bucketKey]) ? [...store[bucketKey]] : [];
    const existingIndex = currentList.findIndex((entry) => {
      const entryKey = (entry.seriesName || '').trim().toLowerCase();
      if (seriesKey) {
        return entryKey ? entryKey === seriesKey : entry.mediaId === mediaId;
      }
      return !entryKey && entry.mediaId === mediaId;
    });

    const explicitInFavorites =
      typeof req.body?.inFavorites === 'boolean' ? req.body.inFavorites : undefined;
    const shouldAdd =
      explicitInFavorites !== undefined ? explicitInFavorites : existingIndex === -1;

    let nextList: StoredWatchlistEntry[];
    if (shouldAdd) {
      if (existingIndex >= 0) {
        nextList = currentList;
      } else {
        const entry: StoredWatchlistEntry = {
          mediaId,
          seriesName: seriesKey ? seriesName : undefined,
          addedAt: Date.now(),
          title: seriesKey ? seriesName : mediaItem?.title,
          posterUrl: mediaItem?.posterUrl || mediaItem?.backdropUrl,
          category: mediaItem?.category,
          mediaKind: mediaItem?.mediaKind,
        };
        nextList = [entry, ...currentList];
      }
    } else {
      nextList = currentList.filter((entry) => {
        const entryKey = (entry.seriesName || '').trim().toLowerCase();
        if (seriesKey) {
          return entryKey ? entryKey !== seriesKey : entry.mediaId !== mediaId;
        }
        return !(!entryKey && entry.mediaId === mediaId);
      });
    }

    store[bucketKey] = nextList;
    writeFavoritesStore(store);
    const sourceTabId =
      typeof req.body?.tabId === 'string' && req.body.tabId.trim()
        ? req.body.tabId.trim().slice(0, 64)
        : typeof req.headers['x-playon-tab-id'] === 'string'
          ? req.headers['x-playon-tab-id'].trim().slice(0, 64)
          : undefined;
    broadcastUserSync(ownerUserId, 'favorites', profileId, { mediaId, sourceTabId });
    res.json({ saved: true, inFavorites: shouldAdd, favorites: nextList });
  });

  app.get('/api/announcements', (req, res) => {
    const active = pruneAndReadAnnouncements();
    const user = getAuthenticatedUser(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      announcements: filterAnnouncementsForUserId(active, user?.id ?? null),
      pendingRestart: getPublicPendingRestart(),
    });
  });

  app.get('/api/announcements/stream', (req, res) => {
    const user = getAuthenticatedUser(req);
    req.socket?.setTimeout?.(0);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const clientEntry = { res, userId: user?.id ?? null };
    announcementSseClients.add(clientEntry);

    try {
      const active = pruneAndReadAnnouncements();
      const initialPayload = JSON.stringify({
        announcements: filterAnnouncementsForUserId(active, clientEntry.userId),
        pendingRestart: getPublicPendingRestart(),
      });
      res.write(`event: announcements\ndata: ${initialPayload}\n\n`);
      res.write(
        `event: catalog-version\ndata: ${JSON.stringify({ version: catalogRevision })}\n\n`
      );
    } catch {
      announcementSseClients.delete(clientEntry);
      return;
    }

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        announcementSseClients.delete(clientEntry);
      }
    }, 25_000);
    keepAlive.unref();

    req.on('close', () => {
      clearInterval(keepAlive);
      announcementSseClients.delete(clientEntry);
    });
  });

  app.get('/api/admin/announcements', requireAdmin, (_req, res) => {
    const active = pruneAndReadAnnouncements();
    res.json({
      announcements: active,
      users: readUsers()
        .filter((user) => user.status === 'active')
        .map((user) => ({
          id: user.id,
          username: user.username,
          displayName: user.displayName,
        })),
    });
  });

  app.post('/api/admin/announcements', requireAdmin, (req, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const words = message ? message.split(/\s+/u) : [];
    if (!message || words.length > 15 || message.length > 240) {
      res.status(400).json({ error: 'Le message doit contenir de 1 à 15 mots.' });
      return;
    }

    const targetUserIdsRaw = req.body?.targetUserIds;
    let targetUserIds: string[] | null = null;
    if (targetUserIdsRaw !== null) {
      if (
        !Array.isArray(targetUserIdsRaw) ||
        targetUserIdsRaw.length === 0 ||
        targetUserIdsRaw.length > 100 ||
        targetUserIdsRaw.some(
          (id: unknown) => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)
        )
      ) {
        res.status(400).json({ error: 'Choisissez au moins un destinataire valide.' });
        return;
      }
      const activeUserIds = new Set(
        readUsers().filter((user) => user.status === 'active').map((user) => user.id)
      );
      targetUserIds = [...new Set<string>(targetUserIdsRaw)];
      if (targetUserIds.some((id) => !activeUserIds.has(id))) {
        res.status(400).json({ error: 'Un ou plusieurs destinataires ne sont plus actifs.' });
        return;
      }
    }

    const durationSecondsRaw = req.body?.durationSeconds;
    const durationMinutes = req.body?.durationMinutes;
    let resolvedDurationMs: number | null = null;
    if (durationSecondsRaw !== undefined) {
      if (durationSecondsRaw !== null) {
        if (
          !Number.isInteger(durationSecondsRaw) ||
          durationSecondsRaw < 1 ||
          durationSecondsRaw > 2_592_000
        ) {
          res.status(400).json({ error: 'La durée doit être comprise entre 1 seconde et 30 jours.' });
          return;
        }
        resolvedDurationMs = Number(durationSecondsRaw) * 1000;
      }
    } else if (durationMinutes !== null) {
      if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 43200) {
        res.status(400).json({ error: 'La durée doit être comprise entre 1 seconde et 30 jours.' });
        return;
      }
      resolvedDurationMs = Number(durationMinutes) * 60 * 1000;
    }

    const admin = getAuthenticatedUser(req);
    const now = Date.now();
    const announcement: StoredAnnouncement = {
      id: crypto.randomUUID(),
      message,
      targetUserIds,
      createdAt: now,
      expiresAt: resolvedDurationMs === null ? null : now + resolvedDurationMs,
      createdBy: admin?.displayName || 'Administrateur',
      kind: 'manual',
    };
    const announcements = readJsonStore<StoredAnnouncement[]>(ANNOUNCEMENTS_PATH, []);
    announcements.unshift(announcement);
    fs.writeFileSync(ANNOUNCEMENTS_PATH, JSON.stringify(announcements.slice(0, 100)), 'utf8');
    broadcastAnnouncementsUpdate();
    res.status(201).json({ announcement });
  });

  app.delete('/api/admin/announcements/:id', requireAdmin, (req, res) => {
    const announcementId = String(req.params.id || '');
    const announcements = readJsonStore<StoredAnnouncement[]>(ANNOUNCEMENTS_PATH, []);
    const next = announcements.filter((announcement) => announcement.id !== announcementId);
    if (next.length === announcements.length) {
      res.status(404).json({ error: 'Annonce introuvable.' });
      return;
    }
    fs.writeFileSync(ANNOUNCEMENTS_PATH, JSON.stringify(next), 'utf8');
    broadcastAnnouncementsUpdate();
    res.json({ deleted: true });
  });

  app.get('/api/notifications/config', (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ publicKey: getVapidKeys().publicKey });
    } catch (error) {
      console.error('[Notifications] VAPID configuration failed:', error);
      res.status(500).json({ error: 'Impossible de préparer les notifications push sur cet hôte.' });
    }
  });

  const enrichStoredNotifications = (entries: StoredLibraryNotification[]) => {
    const catalogById = new Map(readCatalog().map((entry) => [entry.id, entry]));
    return entries.map((notification) => {
      const matched = catalogById.get(notification.mediaId);
      if (!matched) return notification;
      const isSeries =
        matched.category === 'Séries' ||
        Boolean(matched.seriesName?.trim()) ||
        matched.seasonNumber !== undefined ||
        matched.episodeNumber !== undefined;
      const mediaName = isSeries ? matched.seriesName || matched.title : matched.title;
      return {
        ...notification,
        mediaName: notification.mediaName || mediaName,
        posterUrl: notification.posterUrl || matched.posterUrl || matched.backdropUrl || undefined,
      };
    });
  };

  app.get('/api/notifications', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canWatchMedia')) {
      res.status(403).json({ error: 'Notifications indisponibles pour ce compte.' });
      return;
    }
    const profileId =
      typeof req.query.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.query.profileId)
        ? req.query.profileId
        : 'default';
    const bucketKey = notificationBucketKey(user?.id || 'household', profileId);
    const catalogItems = readCatalog();
    const catalogById = new Map(catalogItems.map((entry) => [entry.id, entry]));
    const progressBucket = readProgressStore()[bucketKey] || {};
    const watchedMediaIds = Object.entries(progressBucket)
      .filter(([mediaId, entry]) =>
        isServerProgressEntryCompleted(entry, catalogById.get(mediaId))
      )
      .map(([mediaId]) => mediaId);
    const activeEntries =
      watchedMediaIds.length > 0
        ? pruneWatchedNotificationsForBucket(bucketKey, watchedMediaIds, catalogItems)
        : readJsonStore<Record<string, StoredLibraryNotification[]>>(NOTIFICATIONS_PATH, {})[
            bucketKey
          ] || [];
    const enrichedNotifications = enrichStoredNotifications(activeEntries);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      notifications: enrichedNotifications,
      followedKeys: getComputedFollowedKeysForBucket(bucketKey, catalogItems),
    });
  });

  app.post('/api/notifications/subscribe', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canWatchMedia')) {
      res.status(403).json({ error: 'Notifications indisponibles pour ce compte.' });
      return;
    }
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : '';
    const subscription = req.body?.subscription as PushSubscription | undefined;
    if (
      !profileId ||
      typeof subscription?.endpoint !== 'string' ||
      !subscription.endpoint.startsWith('https://') ||
      typeof subscription.keys?.p256dh !== 'string' ||
      typeof subscription.keys?.auth !== 'string'
    ) {
      res.status(400).json({ error: 'Abonnement aux notifications invalide.' });
      return;
    }

    try {
      getVapidKeys();
      const ownerUserId = user?.id || 'household';
      const store = readJsonStore<StoredPushSubscription[]>(PUSH_SUBSCRIPTIONS_PATH, []);
      const existing = store.find((entry) => entry.subscription.endpoint === subscription.endpoint);
      const record: StoredPushSubscription = {
        subscription,
        ownerUserId,
        profileId,
        updatedAt: Date.now(),
      };
      if (existing) Object.assign(existing, record);
      else store.push(record);
      fs.writeFileSync(PUSH_SUBSCRIPTIONS_PATH, JSON.stringify(store), 'utf8');
      res.json({ subscribed: true });
    } catch (error) {
      console.error('[Notifications] Could not save push subscription:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer cet appareil pour les notifications.' });
    }
  });

  app.put('/api/notifications/follows', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canWatchMedia')) {
      res.status(403).json({ error: 'Notifications indisponibles pour ce compte.' });
      return;
    }
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : '';
    const followKey = typeof req.body?.followKey === 'string' ? req.body.followKey : '';
    const enabled = req.body?.enabled === true;
    if (!profileId || !/^film:[a-z0-9-]{1,100}$/.test(followKey)) {
      res.status(400).json({
        error: followKey.startsWith('series:')
          ? 'Le suivi des séries est désormais géré directement par les Favoris.'
          : 'Saga invalide pour les notifications.',
      });
      return;
    }

    const bucketKey = notificationBucketKey(user?.id || 'household', profileId);
    const follows = readNonSeriesFollows();
    const bucket = new Set(follows[bucketKey] || []);
    if (enabled) bucket.add(followKey);
    else bucket.delete(followKey);
    follows[bucketKey] = [...bucket].sort();
    fs.writeFileSync(PUSH_FOLLOWS_PATH, JSON.stringify(follows), 'utf8');
    res.json({ followedKeys: getComputedFollowedKeysForBucket(bucketKey, readCatalog()) });
  });

  app.post('/api/notifications/read', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canWatchMedia')) {
      res.status(403).json({ error: 'Notifications indisponibles pour ce compte.' });
      return;
    }
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : '';
    if (!profileId) {
      res.status(400).json({ error: 'Profil de notifications invalide.' });
      return;
    }
    const bucketKey = notificationBucketKey(user?.id || 'household', profileId);
    const notifications = readJsonStore<Record<string, StoredLibraryNotification[]>>(
      NOTIFICATIONS_PATH,
      {}
    );
    const now = Date.now();
    notifications[bucketKey] = (notifications[bucketKey] || []).map((notification) => ({
      ...notification,
      readAt: notification.readAt || now,
    }));
    fs.writeFileSync(NOTIFICATIONS_PATH, JSON.stringify(notifications), 'utf8');
    res.json({ notifications: enrichStoredNotifications(notifications[bucketKey]) });
  });

  app.post('/api/notifications/dismiss', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canWatchMedia')) {
      res.status(403).json({ error: 'Notifications indisponibles pour ce compte.' });
      return;
    }
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : '';
    const notificationId =
      typeof req.body?.notificationId === 'string' ? req.body.notificationId.trim() : '';
    const mediaNameInput =
      typeof req.body?.mediaName === 'string' ? req.body.mediaName.trim().toLowerCase() : '';
    if (!profileId || (!notificationId && !mediaNameInput)) {
      res.status(400).json({ error: 'Paramètres de notification invalides.' });
      return;
    }
    const bucketKey = notificationBucketKey(user?.id || 'household', profileId);
    const notifications = readJsonStore<Record<string, StoredLibraryNotification[]>>(
      NOTIFICATIONS_PATH,
      {}
    );
    const current = enrichStoredNotifications(notifications[bucketKey] || []);
    const targetItem = current.find((n) => n.id === notificationId);
    const targetName =
      mediaNameInput || (targetItem?.mediaName || '').trim().toLowerCase();

    const remaining = current.filter((n) => {
      if (notificationId && n.id === notificationId) return false;
      if (targetName && (n.mediaName || '').trim().toLowerCase() === targetName) return false;
      return true;
    });

    notifications[bucketKey] = remaining;
    fs.writeFileSync(NOTIFICATIONS_PATH, JSON.stringify(notifications), 'utf8');
    res.json({ notifications: remaining });
  });

  // --- Media Catalog & Short-lived Stream Tickets ---
  app.get('/api/catalog/version', (_req, res) => {
    const catalog = readCatalog();
    const folders = readHostFolders();
    setImmediate(() => {
      pruneMissingHostMediaIfDue();
    });
    res.json({
      version: catalogRevision,
      count: catalog.length,
      foldersCount: folders.length,
    });
  });

  app.get('/api/media', requireMediaViewer, (req, res) => {
    setNoStoreAuthHeaders(res);
    const user = getAuthenticatedUser(req);
    const settings = readSettings();
    pruneMissingHostMediaIfDue();
    const catalog = readCatalog();

    const canAccessMusic = hasClientPermission(user, 'canAccessMusic');
    const visible = catalog.filter(
      (item) =>
        canUserAccessMediaItem(user, item, settings) &&
        !(
          !canAccessMusic &&
          (item.mediaKind === 'audio' || item.category === 'Musique')
        )
    );

    res.json({
      items: visible,
      seasonalExclusions: sanitizeSeasonalExclusions(settings.seasonalExclusions),
      seasonalInclusions: sanitizeSeasonalInclusions(settings.seasonalInclusions),
    });
  });

  app.post('/api/admin/seasonal-exclusions', requireAdmin, (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const themeId = typeof body.themeId === 'string' ? body.themeId.trim() : '';
    const mediaIds = extractValidatedMediaIds(body);
    const excluded = body.excluded !== false;
    if (!VALID_SEASONAL_THEME_IDS.has(themeId)) {
      res.status(400).json({ error: 'Dossier thème invalide.' });
      return;
    }
    if (!mediaIds) {
      res.status(400).json({ error: 'Identifiant média invalide.' });
      return;
    }

    const settings = readSettings();
    const nextExclusions = sanitizeSeasonalExclusions(settings.seasonalExclusions);
    const nextInclusions = sanitizeSeasonalInclusions(settings.seasonalInclusions);
    const exclSet = new Set(nextExclusions[themeId] || []);
    const inclSet = new Set(nextInclusions[themeId] || []);
    for (const id of mediaIds) {
      if (excluded) {
        exclSet.add(id);
        inclSet.delete(id);
      } else {
        exclSet.delete(id);
      }
    }
    if (exclSet.size > 0) {
      nextExclusions[themeId] = Array.from(exclSet);
    } else {
      delete nextExclusions[themeId];
    }
    if (inclSet.size > 0) {
      nextInclusions[themeId] = Array.from(inclSet);
    } else {
      delete nextInclusions[themeId];
    }
    settings.seasonalExclusions = nextExclusions;
    settings.seasonalInclusions = nextInclusions;
    writeSettings(settings);
    bumpCatalogRevision();
    res.json({ seasonalExclusions: nextExclusions, seasonalInclusions: nextInclusions });
  });

  app.post('/api/admin/seasonal-inclusions', requireAdmin, (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const themeId = typeof body.themeId === 'string' ? body.themeId.trim() : '';
    const mediaIds = extractValidatedMediaIds(body);
    const included = body.included !== false;
    if (!VALID_SEASONAL_THEME_IDS.has(themeId)) {
      res.status(400).json({ error: 'Dossier thème invalide.' });
      return;
    }
    if (!mediaIds) {
      res.status(400).json({ error: 'Identifiant média invalide.' });
      return;
    }

    const settings = readSettings();
    const nextInclusions = sanitizeSeasonalInclusions(settings.seasonalInclusions);
    const nextExclusions = sanitizeSeasonalExclusions(settings.seasonalExclusions);
    const inclSet = new Set(nextInclusions[themeId] || []);
    const exclSet = new Set(nextExclusions[themeId] || []);
    for (const id of mediaIds) {
      if (included) {
        inclSet.add(id);
        exclSet.delete(id);
      } else {
        inclSet.delete(id);
      }
    }
    if (inclSet.size > 0) {
      nextInclusions[themeId] = Array.from(inclSet);
    } else {
      delete nextInclusions[themeId];
    }
    if (exclSet.size > 0) {
      nextExclusions[themeId] = Array.from(exclSet);
    } else {
      delete nextExclusions[themeId];
    }
    settings.seasonalInclusions = nextInclusions;
    settings.seasonalExclusions = nextExclusions;
    writeSettings(settings);
    bumpCatalogRevision();
    res.json({ seasonalInclusions: nextInclusions, seasonalExclusions: nextExclusions });
  });

  app.post('/api/media/:id/stream-ticket', requireMediaViewer, (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    const mediaItem = readCatalog().find((m) => m.id === id);
    if (!mediaItem) {
      res.status(404).json({ error: 'Média introuvable.' });
      return;
    }
    if (!canUserAccessMediaItem(user, mediaItem, settings)) {
      res.status(403).json({ error: 'Accès à ce média non autorisé pour ce compte.' });
      return;
    }
    if (!hasClientPermission(user, 'canWatchMedia')) {
      res.status(403).json({ error: 'La lecture de médias est désactivée pour votre compte.' });
      return;
    }
    if (
      (mediaItem.category === 'Musique' || mediaItem.mediaKind === 'audio') &&
      !hasClientPermission(user, 'canAccessMusic')
    ) {
      res.status(403).json({ error: 'L’accès à la musique est désactivé pour ce compte.' });
      return;
    }
    if (!user) {
      res.json({ ticket: '' });
      return;
    }
    const devInfo = upsertUserDevice(req, user.id, {
      lastMediaTitle: mediaItem?.title,
    });
    clearStopCooldown(user.id, devInfo.id);
    const ticket = createMediaStreamTicket(id, user.id);
    res.json({ ticket });
  });

  // Upload media (Admin only once configured)
  app.post(
    '/api/media/upload',
    requireAdmin,
    express.raw({
      type: ['video/*', 'audio/*', 'application/octet-stream'],
      limit: '250mb',
    }),
    async (req, res) => {
      try {
        const body = req.body as Buffer;
        if (!Buffer.isBuffer(body) || body.length === 0) {
          res.status(400).json({ error: 'Fichier média vide ou manquant.' });
          return;
        }

        const rawTitle = decodeURIComponent(
          String(req.headers['x-media-title'] || '')
        )
          .replace(/[\r\n<>]/g, '')
          .trim()
          .slice(0, 80);

        const rawFilename = decodeURIComponent(
          String(req.headers['x-media-filename'] || 'media.mp4')
        );
        const ext = path.extname(path.basename(rawFilename)).toLowerCase();
        if (!MEDIA_EXTS.has(ext)) {
          res.status(400).json({
            error:
              'Format non pris en charge. Utilisez MP4, WebM, MOV, M4V, MKV, MP3, M4A, WAV, OGG ou FLAC.',
          });
          return;
        }

        const mediaKind: MediaKind = AUDIO_EXTS.has(ext) ? 'audio' : 'video';

        const rawCategory = decodeURIComponent(
          String(req.headers['x-media-category'] || (mediaKind === 'audio' ? 'Musique' : 'Film'))
        ) as MediaCategory;
        const category = ALLOWED_CATEGORIES.includes(rawCategory)
          ? rawCategory
          : mediaKind === 'audio'
            ? 'Musique'
            : 'Film';

        const rawVisibility = String(
          req.headers['x-media-visibility'] || 'external'
        ) as PrivacyVisibility;
        const visibility: PrivacyVisibility =
          rawVisibility === 'localhost' || rawVisibility === 'lan'
            ? rawVisibility
            : 'external';

        const rawDesc = decodeURIComponent(
          String(req.headers['x-media-description'] || '')
        )
          .replace(/[\r\n<>]/g, ' ')
          .trim()
          .slice(0, 400);

        const rawSeries = decodeURIComponent(String(req.headers['x-media-series'] || ''))
          .replace(/[\r\n<>]/g, '')
          .trim()
          .slice(0, 80);

        const rawYear = Number(req.headers['x-media-year'] || 0);
        const parsed = parseMediaFilename(rawFilename, category, mediaKind);
        const year =
          Number.isFinite(rawYear) && rawYear >= 1900 && rawYear <= 2100
            ? Math.round(rawYear)
            : parsed.year || new Date().getFullYear();

        const id = `media-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
        const safeDiskName = `${id}${ext}`;
        const folders = readHostFolders();
        let targetDirectory = UPLOADS_DIR;
        const requestedTarget = req.headers['x-media-target-directory'];
        if (isSysNestIntegrationRequest(req) && typeof requestedTarget === 'string') {
          try {
            targetDirectory = path.resolve(decodeURIComponent(requestedTarget));
          } catch {
            res.status(400).json({ error: 'Dossier de destination invalide.' });
            return;
          }
        }
        if (
          !isAllowedMediaDirPath(targetDirectory, folders) ||
          !fs.existsSync(targetDirectory) ||
          !fs.statSync(targetDirectory).isDirectory()
        ) {
          res.status(403).json({ error: 'Le dossier cible doit être une bibliothèque PlayOn autorisée.' });
          return;
        }
        const destPath = path.resolve(targetDirectory, safeDiskName);
        if (!isPathInsideDir(destPath, targetDirectory) || destPath === targetDirectory) {
          res.status(400).json({ error: 'Chemin de destination invalide.' });
          return;
        }

        fs.writeFileSync(destPath, body);
        const probed = probeMediaFile(destPath);
        const audioMetadata = mediaKind === 'audio' ? probed : null;

        let newItem: MediaItem = {
          id,
          title: rawTitle || audioMetadata?.title || parsed.cleanTitle || path.basename(rawFilename, ext),
          subtitle: rawSeries
            ? `${rawSeries} · Import manuel`
            : `Import manuel · ${ext.replace('.', '').toUpperCase()}`,
          description:
            rawDesc ||
            'Média hébergé localement sur votre serveur PlayOn.',
          category: parsed.detectedCategory || category,
          genre:
            mediaKind === 'audio'
              ? sanitizeMusicGenreLabel(audioMetadata?.genre)
              : audioMetadata?.genre,
          mediaKind,
          seriesName: rawSeries || parsed.seriesName || undefined,
          artistName: audioMetadata?.artistName || parsed.artistName,
          collectionName: audioMetadata?.albumName,
          seasonNumber: parsed.seasonNumber,
          episodeNumber: parsed.episodeNumber,
          year:
            Number.isFinite(rawYear) && rawYear >= 1900 && rawYear <= 2100
              ? year
              : audioMetadata?.year || year,
          yearVerified: Boolean(
            (Number.isFinite(rawYear) && rawYear >= 1900 && rawYear <= 2100) ||
              parsed.year ||
              audioMetadata?.year
          ),
          durationSec: probed?.durationSec || 0,
          resolution:
            probed?.resolution || (mediaKind === 'audio' ? 'Audio HQ' : 'Source locale'),
          codec: probed?.codec || ext.replace('.', '').toUpperCase(),
          videoCodec: probed?.videoCodec,
          audioCodec: probed?.audioCodec,
          container: probed?.container || ext.replace('.', '').toUpperCase(),
          width: probed?.width,
          height: probed?.height,
          bitrateKbps:
            probed?.bitrateKbps ||
            (mediaKind === 'audio'
              ? estimateAudioBitrateKbps(body.length, probed?.durationSec || 0)
              : undefined),
          isLosslessAudio: probed?.isLosslessAudio,
          sizeBytes: body.length,
          filename: isPathInsideDir(destPath, UPLOADS_DIR)
            ? path.relative(UPLOADS_DIR, destPath)
            : path.basename(destPath),
          sourcePath: targetDirectory === UPLOADS_DIR && path.dirname(destPath) === UPLOADS_DIR
            ? undefined
            : destPath,
          sourceFolderId: folders.find((folder) => isPathInsideDir(destPath, folder.path))?.id,
          sourceLabel: folders.find((folder) => isPathInsideDir(destPath, folder.path))?.label || 'Import manuel',
          originType: folders.some((folder) => isPathInsideDir(destPath, folder.path))
            ? 'host-folder'
            : 'upload',
          posterUrl: '',
          createdAt: new Date().toISOString(),
          isSample: false,
          visibility,
        };

        const uploadedAudioCover =
          mediaKind === 'audio'
            ? await persistAudioCoverFromFile(destPath, { allowFolderCover: false })
            : null;
        if (uploadedAudioCover) {
          newItem.posterUrl = uploadedAudioCover;
        }

        if (
          req.headers['x-media-auto-enrich'] !== '0' &&
          isAutomaticMetadataEnrichmentAllowed(newItem)
        ) {
          try {
            newItem = await applyMetadataCandidateToItem(newItem, undefined, {
              preserveTitle: Boolean(rawTitle),
            });
          } catch {
            // Non-fatal metadata enrichment failure
          }
        }

        const catalog = readCatalog();
        catalog.unshift(newItem);
        writeCatalog(catalog);

        res.status(201).json({ item: newItem });
      } catch (err) {
        console.error('Upload error:', err);
        res.status(500).json({ error: 'Erreur lors de l’enregistrement du média.' });
      }
    }
  );

  // Search TMDB / IMDb / TVMaze / iTunes / Wikipedia metadata candidates (Admin only)
  app.get('/api/metadata/search', requireAdmin, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Terme de recherche requis.' });
      return;
    }
    const rawCat = typeof req.query.category === 'string' ? (req.query.category as MediaCategory) : 'Film';
    const category = ALLOWED_CATEGORIES.includes(rawCat) ? rawCat : 'Film';
    const yearNum = Number(req.query.year);
    const year = Number.isFinite(yearNum) && yearNum >= 1900 && yearNum <= 2100 ? yearNum : undefined;
    const mediaKind: MediaKind = req.query.mediaKind === 'audio' ? 'audio' : 'video';
    const source = parseMetadataSourcePreference(req.query.source);

    const results = await searchMetadataCandidates({ query, category, year, mediaKind, source });
    res.json({
      results,
      tmdbConfigured: isTmdbConfigured(),
      openSources: getActiveOpenMetadataSources(),
    });
  });

  // Batch automatic cover, banner, synopsis, genre, actors & collection enrichment (preserves directory titles & manual overrides)
  app.post('/api/media/auto-enrich', requireAdmin, async (req, res) => {
    metadataLookupCooldown.clear();
    const forceRefresh = req.body?.forceRefresh === true;
    const preferredSource = parseMetadataSourcePreference(req.body?.preferredSource);
    const catalog = readCatalog();
    const currentYear = new Date().getFullYear();

    const targets = catalog.filter((c) => {
      if (!isAutomaticMetadataEnrichmentAllowed(c)) return false;
      if (c.isSample || c.originType === 'url' || isManualMetadataLocked(c)) return false;
      if (forceRefresh) return true;
      return (
        !c.posterUrl ||
        !c.backdropUrl ||
        isPlaceholderDescription(c.description) ||
        (!isHostFolderItem(c) && !c.genre) ||
        !c.actors?.length ||
        (c.category === 'Film' && c.year === currentYear && !c.releaseDate)
      );
    });

    const batchLookupCache = new Map<string, Promise<MetadataCandidate[]>>();
    const oldCoverUrls = new Set<string>();
    let enrichedCount = 0;

    await runWithConcurrency(targets, 4, async (target) => {
      try {
        const updated = await applyMetadataCandidateToItem(target, undefined, {
          preserveTitle: true,
          forceReplaceImages: forceRefresh,
          forceReplaceMetadata: forceRefresh,
          preferredSource,
          batchLookupCache,
        });
        const changed =
          updated.posterUrl !== target.posterUrl ||
          updated.backdropUrl !== target.backdropUrl ||
          updated.description !== target.description ||
          updated.genre !== target.genre ||
          updated.collectionName !== target.collectionName ||
          updated.releaseDate !== target.releaseDate ||
          (updated.actors?.length || 0) !== (target.actors?.length || 0);

        if (changed) {
          enrichedCount += 1;
          if (target.posterUrl && updated.posterUrl !== target.posterUrl) {
            oldCoverUrls.add(target.posterUrl);
          }
          if (target.backdropUrl && updated.backdropUrl !== target.backdropUrl) {
            oldCoverUrls.add(target.backdropUrl);
          }
          const idx = catalog.findIndex((c) => c.id === target.id);
          if (idx >= 0) {
            catalog[idx] = updated;
          }
        } else if (!updated.posterUrl && !updated.backdropUrl) {
          metadataLookupCooldown.set(target.id, Date.now());
        }
      } catch {
        metadataLookupCooldown.set(target.id, Date.now());
      }
    });

    if (enrichedCount > 0) {
      for (const oldUrl of oldCoverUrls) {
        cleanupReplacedCoverFile(oldUrl, catalog, '__cleanup__');
      }
      writeCatalog(catalog);
    }

    const remainingMissingCount = catalog.filter(
      (c) => !c.isSample && (!c.posterUrl || !c.backdropUrl)
    ).length;

    res.json({
      checkedCount: targets.length,
      enrichedCount,
      remainingMissingCount,
      tmdbConfigured: isTmdbConfigured(),
      openSources: getActiveOpenMetadataSources(),
      version: catalogRevision,
    });
  });

  // Apply metadata candidate (or auto-search) to an existing catalog item (Admin only)
  app.post('/api/media/:id/enrich', requireAdmin, async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const catalog = readCatalog();
    const sourceBeforeById = new Map(catalog.map((entry) => [entry.id, entry]));
    const index = catalog.findIndex((entry) => entry.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Média introuvable.' });
      return;
    }

    const current = catalog[index];
    const body = req.body || {};
    const applyToSeries =
      body.applyToSeries === true ||
      req.query.applyToSeries === '1' ||
      req.query.applyToSeries === 'true';

    let candidate = body.candidate as MetadataCandidate | undefined;
    if (!candidate) {
      const q =
        typeof body.query === 'string' && body.query.trim()
          ? body.query.trim()
          : current.seriesName || current.title;
      const results = await searchMetadataCandidates({
        query: q,
        category: ALLOWED_CATEGORIES.includes(body.category) ? body.category : current.category,
        year: typeof body.year === 'number' ? body.year : current.year,
        mediaKind: current.mediaKind,
        source: parseMetadataSourcePreference(body.preferredSource),
      });
      candidate = results.find((r) => r.posterUrl) || results[0];
    }

    if (!candidate) {
      res.status(404).json({ error: 'Aucune fiche TMDB/IMDb/iTunes/TVMaze trouvée pour ce titre.' });
      return;
    }

    const oldUrls = new Set<string>();
    if (current.posterUrl) oldUrls.add(current.posterUrl);
    if (current.backdropUrl) oldUrls.add(current.backdropUrl);

    const siblingIndices =
      applyToSeries && isSeriesForMediaEdit(current)
        ? findSeriesSiblingIndices(catalog, current)
        : [index];

    const updated = await applyMetadataCandidateToItem(current, candidate, {
      preserveTitle: applyToSeries ? true : body.preserveTitle === true,
      forceReplaceImages: true,
      forceReplaceMetadata: true,
    });
    const resolvedSeriesName =
      updated.seriesName ||
      candidate.seriesName ||
      (applyToSeries ? candidate.title : undefined) ||
      current.seriesName;
    if (resolvedSeriesName) {
      updated.seriesName = resolvedSeriesName;
    }

    const hostFoldersForEnrich = readHostFolders();
    const titleOrYearChanged =
      updated.title !== current.title ||
      updated.year !== current.year ||
      (applyToSeries && updated.seriesName !== current.seriesName);
    let fileMovedOnEnrich = false;
    if (titleOrYearChanged) {
      if (syncMediaItemSourceFilenameInPlace(updated, hostFoldersForEnrich)) {
        fileMovedOnEnrich = true;
      }
    }

    catalog[index] = updated;
    const updatedItems: MediaItem[] = [updated];

    for (const idx of siblingIndices) {
      if (idx === index) continue;
      const sibling = catalog[idx];
      if (sibling.posterUrl) oldUrls.add(sibling.posterUrl);
      if (sibling.backdropUrl) oldUrls.add(sibling.backdropUrl);
      const siblingIsHost = isHostFolderItem(sibling);
      const siblingHostClass = siblingIsHost
        ? resolveHostFolderClassification(sibling, hostFoldersForEnrich)
        : null;
      const nextSibling: MediaItem = {
        ...sibling,
        posterUrl: updated.posterUrl || sibling.posterUrl,
        backdropUrl: updated.backdropUrl || sibling.backdropUrl,
        seriesName: resolvedSeriesName || sibling.seriesName,
        category: siblingHostClass ? siblingHostClass.category : sibling.category,
        genre: siblingHostClass ? siblingHostClass.genre : updated.genre || sibling.genre,
        collectionName: updated.collectionName || sibling.collectionName,
        description: updated.description || sibling.description,
        year: !sibling.yearVerified && updated.year ? updated.year : sibling.year || updated.year,
        releaseDate: updated.releaseDate || sibling.releaseDate,
        actors: updated.actors?.length ? updated.actors : sibling.actors,
        metadataSource: updated.metadataSource,
      };
      if (
        nextSibling.seriesName !== sibling.seriesName ||
        nextSibling.year !== sibling.year ||
        nextSibling.title !== sibling.title
      ) {
        if (syncMediaItemSourceFilenameInPlace(nextSibling, hostFoldersForEnrich)) {
          fileMovedOnEnrich = true;
        }
      }
      catalog[idx] = nextSibling;
      updatedItems.push(nextSibling);
    }

    const sourceChanges = updatedItems.map((item) => ({
      before: sourceBeforeById.get(item.id) || item,
      after: item,
    }));
    const sourceQueued = scheduleSourceMediaEdits(sourceChanges, hostFoldersForEnrich);

    for (const oldUrl of oldUrls) {
      cleanupReplacedCoverFile(oldUrl, catalog, '__cleanup__');
    }

    const warmCoverUrls = [updated.posterUrl, updated.backdropUrl].filter(
      (u): u is string => typeof u === 'string' && u.trim().length > 0
    );
    writeCatalog(catalog, { skipWarmup: true, warmCoverUrls });
    res.json({
      item: updated,
      updatedItems,
      moved: fileMovedOnEnrich,
      sourceUpdated: false,
      sourceQueued,
    });
  });

  // List allowed target directories for in-place original file editing (Admin only)
  app.get('/api/admin/file-directories', requireAdmin, (_req, res) => {
    const folders = readHostFolders();
    const directories: Array<{
      path: string;
      label: string;
      kind: 'uploads' | 'host-folder';
      folderId?: string;
    }> = [];
    const seen = new Set<string>();
    const addDir = (
      dirPath: string,
      label: string,
      kind: 'uploads' | 'host-folder',
      folderId?: string
    ) => {
      const resolved = path.resolve(dirPath);
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (seen.has(key)) return;
      seen.add(key);
      directories.push({ path: resolved, label, kind, folderId });
    };

    addDir(UPLOADS_DIR, 'Imports serveur (uploads)', 'uploads');
    try {
      for (const entry of fs.readdirSync(UPLOADS_DIR, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith('.')) {
          addDir(
            path.join(UPLOADS_DIR, entry.name),
            `Imports serveur / ${entry.name}`,
            'uploads'
          );
        }
      }
    } catch {
      // Ignore read errors
    }

    for (const folder of folders) {
      const resolvedRoot = path.resolve(folder.path);
      if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
        continue;
      }
      addDir(resolvedRoot, `${folder.label} (${resolvedRoot})`, 'host-folder', folder.id);
      try {
        const subdirs = fs
          .readdirSync(resolvedRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
          .slice(0, 25);
        for (const sub of subdirs) {
          addDir(
            path.join(resolvedRoot, sub.name),
            `${folder.label} / ${sub.name}`,
            'host-folder',
            folder.id
          );
        }
      } catch {
        // Ignore subdirectory read error
      }
    }

    res.json({
      uploadsDir: UPLOADS_DIR,
      hostFolders: folders,
      directories,
    });
  });

  // Helper checks for Admin directory management (strictly confined to UPLOADS_DIR & registered host folders)
  const isAllowedMediaDirPath = (candidatePath: string, folders: HostFolderEntry[]): boolean =>
    isPathInsideDir(candidatePath, UPLOADS_DIR) ||
    folders.some((f) => isPathInsideDir(candidatePath, f.path));

  const isProtectedMediaRoot = (candidatePath: string, folders: HostFolderEntry[]): boolean => {
    const resolved = path.resolve(candidatePath);
    const roots = [UPLOADS_DIR, ...folders.map((f) => f.path)].map((r) => path.resolve(r));
    if (process.platform === 'win32') {
      const targetLower = resolved.toLowerCase();
      return roots.some((r) => r.toLowerCase() === targetLower);
    }
    return roots.includes(resolved);
  };

  const sanitizeDirectoryName = (raw: string): { name?: string; error?: string } => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { error: 'Le nom du répertoire ne peut pas être vide.' };
    }
    if (
      trimmed === '.' ||
      trimmed === '..' ||
      trimmed.includes('/') ||
      trimmed.includes('\\') ||
      trimmed.includes('\0') ||
      /[<>:"|?*\x00-\x1f]/.test(trimmed)
    ) {
      return { error: 'Nom de répertoire invalide (caractères interdits ou séparateurs).' };
    }
    if (trimmed.length > 120) {
      return { error: 'Le nom du répertoire dépasse 120 caractères.' };
    }
    return { name: trimmed };
  };

  const moveDirectoryInPlace = (oldDir: string, newDir: string): void => {
    fs.mkdirSync(path.dirname(newDir), { recursive: true });
    try {
      fs.renameSync(oldDir, newDir);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EXDEV') throw err;
      fs.cpSync(oldDir, newDir, { recursive: true });
      fs.rmSync(oldDir, { recursive: true, force: false });
    }
  };

  // List subdirectories & media inside allowed media directories (Admin only)
  app.get('/api/admin/directories/list', requireAdmin, (req, res) => {
    const folders = readHostFolders();
    const rawDir = typeof req.query.dir === 'string' && req.query.dir.trim()
      ? req.query.dir.trim()
      : UPLOADS_DIR;
    const currentDir = path.resolve(rawDir);

    if (!isAllowedMediaDirPath(currentDir, folders)) {
      res.status(403).json({
        error: 'Accès limité aux répertoires médias autorisés (Imports serveur et dossiers hôtes).',
      });
      return;
    }
    if (!fs.existsSync(currentDir) || !fs.statSync(currentDir).isDirectory()) {
      res.status(404).json({ error: 'Répertoire introuvable sur le serveur.' });
      return;
    }

    const roots = [
      {
        path: path.resolve(UPLOADS_DIR),
        label: 'Imports serveur (uploads)',
        kind: 'uploads' as const,
      },
      ...folders
        .filter((f) => fs.existsSync(path.resolve(f.path)) && fs.statSync(path.resolve(f.path)).isDirectory())
        .map((f) => ({
          path: path.resolve(f.path),
          label: f.label,
          kind: 'host-folder' as const,
          folderId: f.id,
        })),
    ];

    const catalog = readCatalog();
    const subdirectories: Array<{
      name: string;
      path: string;
      mediaCount: number;
      childFolderCount: number;
    }> = [];

    try {
      const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const d of dirents) {
        if (!d.isDirectory() || d.name.startsWith('.')) continue;
        const subPath = path.resolve(currentDir, d.name);
        let childFolderCount = 0;
        try {
          childFolderCount = fs
            .readdirSync(subPath, { withFileTypes: true })
            .filter((cd) => cd.isDirectory() && !cd.name.startsWith('.')).length;
        } catch {
          childFolderCount = 0;
        }
        const mediaCount = catalog.filter((item) => {
          const itemPath = resolveMediaFilePath(item, folders);
          return Boolean(itemPath && isPathInsideDir(itemPath, subPath));
        }).length;
        subdirectories.push({
          name: d.name,
          path: subPath,
          mediaCount,
          childFolderCount,
        });
      }
      subdirectories.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      // Ignore permission errors
    }

    const mediaItems = catalog.filter((item) => {
      const itemPath = resolveMediaFilePath(item, folders);
      if (!itemPath) return false;
      const itemDir = path.dirname(itemPath);
      return process.platform === 'win32'
        ? itemDir.toLowerCase() === currentDir.toLowerCase()
        : itemDir === currentDir;
    });

    const isRoot = isProtectedMediaRoot(currentDir, folders);
    const parentCandidate = path.dirname(currentDir);
    const parentDir =
      !isRoot && parentCandidate !== currentDir && isAllowedMediaDirPath(parentCandidate, folders)
        ? parentCandidate
        : null;

    res.json({
      currentDir,
      parentDir,
      isRoot,
      roots,
      subdirectories,
      mediaItems,
    });
  });

  // Create a new media subdirectory inside an allowed media root (Admin only)
  app.post('/api/admin/directories', requireAdmin, (req, res) => {
    const folders = readHostFolders();
    const rawParent = typeof req.body?.parentDir === 'string' && req.body.parentDir.trim()
      ? req.body.parentDir.trim()
      : UPLOADS_DIR;
    const rawName = typeof req.body?.name === 'string' ? req.body.name : '';

    const parentDir = path.resolve(rawParent);
    if (!isAllowedMediaDirPath(parentDir, folders)) {
      res.status(403).json({
        error: 'Le dossier parent doit se trouver dans les Imports serveur ou un dossier hôte enregistré.',
      });
      return;
    }
    if (!fs.existsSync(parentDir) || !fs.statSync(parentDir).isDirectory()) {
      res.status(404).json({ error: 'Répertoire parent introuvable.' });
      return;
    }

    const sanitized = sanitizeDirectoryName(rawName);
    if (!sanitized.name) {
      res.status(400).json({ error: sanitized.error || 'Nom de dossier invalide.' });
      return;
    }

    const newDir = path.resolve(parentDir, sanitized.name);
    if (!isPathInsideDir(newDir, parentDir) || newDir === parentDir) {
      res.status(400).json({ error: 'Chemin de répertoire invalide.' });
      return;
    }
    if (fs.existsSync(newDir)) {
      res.status(409).json({ error: `Le répertoire « ${sanitized.name} » existe déjà.` });
      return;
    }

    try {
      fs.mkdirSync(newDir, { recursive: false });
      res.status(201).json({ directory: newDir, name: sanitized.name });
    } catch (err) {
      res.status(500).json({
        error: `Impossible de créer le répertoire : ${
          err instanceof Error ? err.message : 'erreur système'
        }`,
      });
    }
  });

  // Rename or move a media subdirectory and sync all catalog paths (Admin only)
  app.patch('/api/admin/directories', requireAdmin, (req, res) => {
    const folders = readHostFolders();
    const rawSource = typeof req.body?.sourceDir === 'string' ? req.body.sourceDir.trim() : '';
    const rawNewName = typeof req.body?.newName === 'string' ? req.body.newName.trim() : '';
    const rawTargetParent =
      typeof req.body?.targetParentDir === 'string' && req.body.targetParentDir.trim()
        ? req.body.targetParentDir.trim()
        : '';

    if (!rawSource) {
      res.status(400).json({ error: 'Répertoire source requis.' });
      return;
    }

    const sourceDir = path.resolve(rawSource);
    if (!isAllowedMediaDirPath(sourceDir, folders) || isProtectedMediaRoot(sourceDir, folders)) {
      res.status(403).json({
        error: 'Seuls les sous-répertoires des médias peuvent être renommés ou déplacés (pas la racine principale).',
      });
      return;
    }
    if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
      res.status(404).json({ error: 'Répertoire source introuvable.' });
      return;
    }

    const targetName = rawNewName
      ? sanitizeDirectoryName(rawNewName)
      : { name: path.basename(sourceDir) };
    if (!targetName.name) {
      res.status(400).json({ error: targetName.error || 'Nom de répertoire invalide.' });
      return;
    }

    const targetParent = rawTargetParent ? path.resolve(rawTargetParent) : path.dirname(sourceDir);
    if (!isAllowedMediaDirPath(targetParent, folders)) {
      res.status(403).json({
        error: 'Le répertoire de destination doit rester dans un dossier média autorisé.',
      });
      return;
    }
    if (!fs.existsSync(targetParent) || !fs.statSync(targetParent).isDirectory()) {
      res.status(404).json({ error: 'Répertoire de destination introuvable.' });
      return;
    }

    const destDir = path.resolve(targetParent, targetName.name);
    const sameCaseInsensitive =
      process.platform === 'win32' && destDir.toLowerCase() === sourceDir.toLowerCase();
    const exactSame = destDir === sourceDir;

    if (exactSame) {
      res.json({ directory: destDir, updatedCount: 0 });
      return;
    }

    if (!sameCaseInsensitive && isPathInsideDir(destDir, sourceDir)) {
      res.status(400).json({
        error: 'Impossible de déplacer un répertoire à l’intérieur de lui-même.',
      });
      return;
    }

    if (!sameCaseInsensitive && fs.existsSync(destDir)) {
      res.status(409).json({
        error: `Un dossier ou fichier nommé « ${targetName.name} » existe déjà à destination.`,
      });
      return;
    }

    try {
      moveDirectoryInPlace(sourceDir, destDir);
    } catch (err) {
      res.status(500).json({
        error: `Impossible de déplacer/renommer le répertoire : ${
          err instanceof Error ? err.message : 'erreur système'
        }`,
      });
      return;
    }

    const catalog = readCatalog();
    let updatedCount = 0;
    const nextCatalog = catalog.map((item) => {
      let existingAbs: string | null = null;
      if (item.sourcePath && isPathInsideDir(item.sourcePath, sourceDir)) {
        existingAbs = path.resolve(item.sourcePath);
      } else if (!item.isSample && item.originType === 'upload' && item.filename) {
        const candidate = path.resolve(UPLOADS_DIR, item.filename);
        if (isPathInsideDir(candidate, sourceDir)) existingAbs = candidate;
      }
      if (!existingAbs) return item;

      const relFromOld = path.relative(sourceDir, existingAbs);
      const newAbs = path.resolve(destDir, relFromOld);
      const matchedFolder = folders
        .filter((f) => isPathInsideDir(newAbs, f.path))
        .sort((a, b) => path.resolve(b.path).length - path.resolve(a.path).length)[0];

      updatedCount += 1;
      const movedContext = extractDirectoryMediaContext({
        sourcePath: newAbs,
        rootFolderPath: matchedFolder?.path,
        title: item.title,
        seriesName: item.seriesName,
        filename: path.basename(newAbs),
        mediaKind: item.mediaKind,
      });
      if (matchedFolder) {
        const movedHostClass = resolveHostFolderClassification(
          {
            ...item,
            sourcePath: newAbs,
            sourceFolderId: matchedFolder.id,
            sourceLabel: matchedFolder.label,
            filename: path.basename(newAbs),
          },
          folders
        );
        return {
          ...item,
          filename: path.basename(newAbs),
          sourcePath: newAbs,
          sourceFolderId: matchedFolder.id,
          sourceLabel: matchedFolder.label,
          category: movedHostClass.category,
          genre: movedHostClass.genre,
          originType: 'host-folder' as const,
        };
      }
      if (isPathInsideDir(newAbs, UPLOADS_DIR)) {
        const relFromUploads = path.relative(UPLOADS_DIR, newAbs);
        return {
          ...item,
          filename: relFromUploads,
          sourcePath: relFromUploads.includes(path.sep) ? newAbs : undefined,
          sourceFolderId: undefined,
          sourceLabel:
            path.dirname(relFromUploads) === '.'
              ? 'Import local'
              : `Import local / ${path.dirname(relFromUploads)}`,
          genre: movedContext.genre || item.genre,
          originType: 'upload' as const,
        };
      }
      return {
        ...item,
        filename: path.basename(newAbs),
        sourcePath: newAbs,
        genre: movedContext.genre || item.genre,
      };
    });

    if (updatedCount > 0) {
      writeCatalog(nextCatalog);
    }

    res.json({ directory: destDir, updatedCount });
  });

  // Delete a media subdirectory (empty by default, or recursive when deleteContents=true)
  app.delete('/api/admin/directories', requireAdmin, (req, res) => {
    const folders = readHostFolders();
    const rawDir =
      typeof req.body?.dir === 'string' && req.body.dir.trim()
        ? req.body.dir.trim()
        : typeof req.query.dir === 'string' && req.query.dir.trim()
          ? req.query.dir.trim()
          : '';
    const deleteContents = req.body?.deleteContents === true || req.query.deleteContents === '1';
    if (isSysNestIntegrationRequest(req) && deleteContents) {
      res.status(403).json({ error: 'La clé SysNest ne peut supprimer que les dossiers vides. Supprimez les médias séparément.' });
      return;
    }

    if (!rawDir) {
      res.status(400).json({ error: 'Chemin du répertoire requis.' });
      return;
    }

    const targetDir = path.resolve(rawDir);
    if (!isAllowedMediaDirPath(targetDir, folders) || isProtectedMediaRoot(targetDir, folders)) {
      res.status(403).json({
        error: 'Seuls les sous-répertoires créés dans les médias peuvent être supprimés (pas les racines principales).',
      });
      return;
    }
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      res.status(404).json({ error: 'Répertoire introuvable.' });
      return;
    }

    const existingEntries = fs.readdirSync(targetDir);
    if (existingEntries.length > 0 && !deleteContents) {
      res.status(409).json({
        error: 'Ce répertoire n’est pas vide. Confirmez la suppression avec son contenu pour tout effacer.',
        requiresRecursive: true,
        entryCount: existingEntries.length,
      });
      return;
    }

    try {
      if (deleteContents) {
        fs.rmSync(targetDir, { recursive: true, force: false });
      } else {
        fs.rmdirSync(targetDir);
      }
    } catch (err) {
      res.status(500).json({
        error: `Impossible de supprimer le répertoire : ${
          err instanceof Error ? err.message : 'erreur système'
        }`,
      });
      return;
    }

    const catalog = readCatalog();
    const removedItems: MediaItem[] = [];
    const remainingCatalog = catalog.filter((item) => {
      let itemPath: string | null = null;
      if (item.sourcePath) {
        itemPath = path.resolve(item.sourcePath);
      } else if (!item.isSample && item.originType === 'upload' && item.filename) {
        itemPath = path.resolve(UPLOADS_DIR, item.filename);
      }
      if (itemPath && isPathInsideDir(itemPath, targetDir)) {
        removedItems.push(item);
        return false;
      }
      return true;
    });

    if (removedItems.length > 0) {
      for (const removed of removedItems) {
        cleanupReplacedCoverFile(removed.posterUrl, remainingCatalog, removed.id);
        cleanupReplacedCoverFile(removed.backdropUrl, remainingCatalog, removed.id);
      }
      writeCatalog(remainingCatalog);
    }

    res.json({
      deletedDir: targetDir,
      removedMediaCount: removedItems.length,
    });
  });

  // Direct In-Place Original File & Metadata Edit (Admin only, zero copies)
  app.patch('/api/media/:id', requireAdmin, async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }

    const catalog = readCatalog();
    const sourceBeforeById = new Map(catalog.map((entry) => [entry.id, entry]));
    const index = catalog.findIndex((entry) => entry.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Média introuvable.' });
      return;
    }

    const current = catalog[index];
    const folders = readHostFolders();
    if (isSysNestIntegrationRequest(req)) {
      const currentPath = resolveMediaFilePath(current, folders);
      if (!currentPath || !isAllowedMediaDirPath(currentPath, folders)) {
        res.status(403).json({ error: 'SysNest peut modifier uniquement les fichiers des bibliothèques PlayOn autorisées.' });
        return;
      }
    }
    const body = req.body || {};

    const requestedFilename =
      typeof body.filename === 'string' && body.filename.trim() ? body.filename.trim() : undefined;
    const requestedDirectory =
      typeof body.directory === 'string' && body.directory.trim() ? body.directory.trim() : undefined;

    let nextFilename = current.filename;
    let nextSourcePath = current.sourcePath;
    let nextSourceFolderId = current.sourceFolderId;
    let nextSourceLabel = current.sourceLabel;
    let nextOriginType = current.originType;
    let nextSizeBytes = current.sizeBytes;
    let fileMoved = false;

    const existingFilePath = resolveMediaFilePath(current, folders);
    const currentBasename = existingFilePath
      ? path.basename(existingFilePath)
      : path.basename(current.filename);
    const currentDir = existingFilePath ? path.dirname(existingFilePath) : null;

    const wantsFilenameChange =
      requestedFilename !== undefined && requestedFilename !== currentBasename;
    const wantsDirectoryChange =
      requestedDirectory !== undefined &&
      (!currentDir || path.resolve(requestedDirectory) !== path.resolve(currentDir));

    if (wantsFilenameChange || wantsDirectoryChange) {
      if (current.isSample) {
        res.status(400).json({
          error: 'Les médias de démonstration intégrés ne peuvent pas être renommés ou déplacés sur le disque.',
        });
        return;
      }
      if (current.originType === 'url') {
        res.status(400).json({
          error: 'Ce média provient d’une URL externe et ne possède pas de fichier local à déplacer.',
        });
        return;
      }
      if (!existingFilePath || !fs.existsSync(existingFilePath)) {
        res.status(404).json({
          error: 'Le fichier original est introuvable sur le disque du serveur.',
        });
        return;
      }

      const fallbackExt = path.extname(existingFilePath) || path.extname(current.filename) || '.mp4';
      const sanitized = sanitizeEditableFilename(
        requestedFilename ?? currentBasename,
        fallbackExt
      );
      if (!sanitized.filename) {
        res.status(400).json({ error: sanitized.error || 'Nom de fichier invalide.' });
        return;
      }

      const targetDir = requestedDirectory
        ? path.resolve(requestedDirectory)
        : path.dirname(existingFilePath);

      const allowedTarget =
        isPathInsideDir(targetDir, UPLOADS_DIR) ||
        folders.some((f) => isPathInsideDir(targetDir, f.path)) ||
        isPathInsideDir(targetDir, path.dirname(existingFilePath));

      if (!allowedTarget) {
        res.status(400).json({
          error:
            'Le répertoire cible doit se trouver dans un dossier hôte enregistré ou dans le dossier d’import du serveur.',
        });
        return;
      }

      const newFilePath = path.resolve(targetDir, sanitized.filename);
      const isExactSamePath =
        process.platform === 'win32'
          ? newFilePath.toLowerCase() === existingFilePath.toLowerCase()
          : newFilePath === existingFilePath;
      const isCaseOnlyRename =
        process.platform === 'win32' &&
        newFilePath.toLowerCase() === existingFilePath.toLowerCase() &&
        newFilePath !== existingFilePath;

      if (!isExactSamePath || isCaseOnlyRename) {
        if (!isCaseOnlyRename && fs.existsSync(newFilePath)) {
          res.status(409).json({
            error: `Un fichier nommé « ${sanitized.filename} » existe déjà dans ce répertoire.`,
          });
          return;
        }
        try {
          stopHlsSessionsForMedia(current.id);
          moveFileInPlace(existingFilePath, newFilePath);
        } catch (err) {
          res.status(500).json({
            error: `Impossible de modifier l’emplacement du fichier original : ${
              err instanceof Error ? err.message : 'erreur système'
            }`,
          });
          return;
        }
        fileMoved = true;
      }

      const matchedFolder = folders
        .filter((f) => isPathInsideDir(newFilePath, f.path))
        .sort((a, b) => path.resolve(b.path).length - path.resolve(a.path).length)[0];

      if (matchedFolder) {
        nextFilename = path.basename(newFilePath);
        nextSourcePath = newFilePath;
        nextSourceFolderId = matchedFolder.id;
        nextSourceLabel = matchedFolder.label;
        nextOriginType = 'host-folder';
      } else if (isPathInsideDir(newFilePath, UPLOADS_DIR)) {
        const relFromUploads = path.relative(UPLOADS_DIR, newFilePath);
        nextFilename = relFromUploads;
        nextSourcePath = relFromUploads.includes(path.sep) ? newFilePath : undefined;
        nextSourceFolderId = undefined;
        nextSourceLabel =
          path.dirname(relFromUploads) === '.'
            ? 'Import local'
            : `Import local / ${path.dirname(relFromUploads)}`;
        nextOriginType = 'upload';
      } else {
        nextFilename = path.basename(newFilePath);
        nextSourcePath = newFilePath;
      }

      try {
        nextSizeBytes = fs.statSync(newFilePath).size;
      } catch {
        // Keep previous size
      }
    }

    const nextTitle =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 100)
        : current.title;

    const nextSubtitle =
      typeof body.subtitle === 'string'
        ? body.subtitle.trim().slice(0, 140)
        : current.subtitle;

    const nextDescription =
      typeof body.description === 'string'
        ? body.description.trim().slice(0, 800)
        : current.description;

    const isHostSourceAfterEdit = isHostFolderItem({
      ...current,
      originType: nextOriginType,
      sourcePath: nextSourcePath,
      sourceFolderId: nextSourceFolderId,
    });
    const hostEditClass = isHostSourceAfterEdit
      ? resolveHostFolderClassification(
          {
            ...current,
            title: nextTitle,
            filename: nextFilename,
            sourcePath: nextSourcePath,
            sourceFolderId: nextSourceFolderId,
            sourceLabel: nextSourceLabel,
          },
          folders
        )
      : null;

    const nextCategory = hostEditClass
      ? hostEditClass.category
      : ALLOWED_CATEGORIES.includes(body.category)
        ? (body.category as MediaCategory)
        : current.category;

    const parsedYear = Number(body.year);
    const nextYear =
      Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100
        ? Math.round(parsedYear)
        : current.year;

    if (
      body.durationSec !== undefined &&
      (typeof body.durationSec !== 'number' ||
        !Number.isSafeInteger(body.durationSec) ||
        body.durationSec < 0 ||
        body.durationSec > 2_592_000)
    ) {
      res.status(400).json({ error: 'La durée doit être comprise entre 0 et 43 200 minutes.' });
      return;
    }
    const nextDurationSec =
      typeof body.durationSec === 'number' ? body.durationSec : current.durationSec;

    const nextVisibility: PrivacyVisibility =
      body.visibility === 'localhost' || body.visibility === 'lan' || body.visibility === 'external'
        ? body.visibility
        : current.visibility;

    const nextTrailerMediaId =
      typeof body.trailerMediaId === 'string' ? body.trailerMediaId.trim() : current.trailerMediaId;

    let nextTrailerUrl = current.trailerUrl;
    if (nextTrailerMediaId) {
      nextTrailerUrl = `/api/stream/${encodeURIComponent(nextTrailerMediaId)}`;
    } else if (body.trailerMediaId === '') {
      nextTrailerUrl = current.trailerUrl?.startsWith('/api/trailers/')
        ? current.trailerUrl
        : undefined;
    }

    const nextPosterUrl =
      typeof body.posterUrl === 'string' ? body.posterUrl.trim().slice(0, 2048) : current.posterUrl;
    const nextBackdropUrl =
      typeof body.backdropUrl === 'string'
        ? body.backdropUrl.trim().slice(0, 2048) || undefined
        : current.backdropUrl;

    const requestedGenre =
      typeof body.genre === 'string' && current.mediaKind === 'audio'
        ? sanitizeMusicGenreLabel(body.genre.trim().slice(0, 60)) || undefined
        : hostEditClass
          ? hostEditClass.genre
          : typeof body.genre === 'string'
            ? formatGenreLabel(body.genre.trim().slice(0, 60)) || undefined
            : fileMoved && nextSourcePath
              ? extractDirectoryMediaContext({
                  sourcePath: nextSourcePath,
                  title: nextTitle,
                  seriesName: current.seriesName,
                  filename: nextFilename,
                  mediaKind: current.mediaKind,
                }).genre || current.genre
              : current.genre;

    const hasManualYearUpdate =
      Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100;
    const yearChangedByUser = hasManualYearUpdate && nextYear !== current.year;
    const requestedReleaseDate =
      typeof body.releaseDate === 'string'
        ? /^\d{4}-\d{2}-\d{2}/.test(body.releaseDate.trim())
          ? yearChangedByUser && !body.releaseDate.trim().startsWith(String(nextYear))
            ? undefined
            : body.releaseDate.trim().slice(0, 10)
          : body.releaseDate.trim() === ''
            ? undefined
            : current.releaseDate
        : hasManualYearUpdate &&
            current.releaseDate &&
            !current.releaseDate.startsWith(String(nextYear))
          ? undefined
          : current.releaseDate;

    const nextSeriesName =
      typeof body.seriesName === 'string'
        ? body.seriesName.trim().slice(0, 80) || undefined
        : current.seriesName;
    const nextCollectionName =
      typeof body.collectionName === 'string'
        ? body.collectionName.trim().slice(0, 80) || undefined
        : current.collectionName;

    const applyToSeries = body.applyToSeries === true && isSeriesForMediaEdit(current);
    const siblingIndices = applyToSeries ? findSeriesSiblingIndices(catalog, current) : [index];
    const oldCoverUrls = new Set<string>();
    if (nextPosterUrl !== current.posterUrl && current.posterUrl) oldCoverUrls.add(current.posterUrl);
    if (nextBackdropUrl !== current.backdropUrl && current.backdropUrl) {
      oldCoverUrls.add(current.backdropUrl);
    }

    const updated: MediaItem = {
      ...current,
      title:
        applyToSeries &&
        nextSeriesName &&
        current.seriesName &&
        current.title.trim().toLowerCase() === current.seriesName.trim().toLowerCase()
          ? nextSeriesName
          : nextTitle,
      subtitle: nextSubtitle,
      description: nextDescription,
      category: nextCategory,
      genre: requestedGenre,
      year: nextYear,
      yearVerified: hasManualYearUpdate ? true : current.yearVerified,
      durationSec: nextDurationSec,
      releaseDate: requestedReleaseDate,
      visibility: nextVisibility,
      filename: nextFilename,
      sourcePath: nextSourcePath,
      sourceFolderId: nextSourceFolderId,
      sourceLabel: nextSourceLabel,
      originType: nextOriginType,
      sizeBytes: nextSizeBytes,
      posterUrl: nextPosterUrl,
      backdropUrl: nextBackdropUrl,
      seriesName: nextSeriesName,
      collectionName: nextCollectionName,
      seasonNumber:
        typeof body.seasonNumber === 'number' && body.seasonNumber > 0
          ? Math.round(body.seasonNumber)
          : body.seasonNumber === null
            ? undefined
            : current.seasonNumber,
      episodeNumber:
        typeof body.episodeNumber === 'number' && body.episodeNumber > 0
          ? Math.round(body.episodeNumber)
          : body.episodeNumber === null
            ? undefined
            : current.episodeNumber,
      artistName:
        typeof body.artistName === 'string' ? body.artistName.trim().slice(0, 80) || undefined : current.artistName,
      actors: Array.isArray(body.actors)
        ? body.actors
            .map((a: unknown) => (typeof a === 'string' ? a.trim().slice(0, 64) : ''))
            .filter(Boolean)
            .slice(0, 30)
        : typeof body.actors === 'string'
          ? body.actors
              .split(',')
              .map((a: string) => a.trim().slice(0, 64))
              .filter(Boolean)
              .slice(0, 30)
          : current.actors,
      trailerMediaId: nextTrailerMediaId || undefined,
      trailerUrl: nextTrailerUrl,
      metadataSource: 'Manuel',
    };

    const titleYearOrSeriesChanged =
      updated.title !== current.title ||
      updated.year !== current.year ||
      updated.seriesName !== current.seriesName ||
      updated.seasonNumber !== current.seasonNumber ||
      updated.episodeNumber !== current.episodeNumber;

    if (!wantsFilenameChange && titleYearOrSeriesChanged) {
      if (syncMediaItemSourceFilenameInPlace(updated, folders)) {
        fileMoved = true;
      }
    }

    catalog[index] = updated;
    const updatedItems: MediaItem[] = [updated];

    if (applyToSeries) {
      const propagateYear =
        Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100;
      for (const idx of siblingIndices) {
        if (idx === index) continue;
        const sibling = catalog[idx];
        if (nextPosterUrl !== sibling.posterUrl && sibling.posterUrl) {
          oldCoverUrls.add(sibling.posterUrl);
        }
        if (nextBackdropUrl !== sibling.backdropUrl && sibling.backdropUrl) {
          oldCoverUrls.add(sibling.backdropUrl);
        }
        const siblingIsHost = isHostFolderItem(sibling);
        const siblingHostClass = siblingIsHost
          ? resolveHostFolderClassification(sibling, folders)
          : null;
        const nextSiblingYear = propagateYear ? nextYear : sibling.year;
        const updatedSibling: MediaItem = {
          ...sibling,
          title:
            nextSeriesName &&
            sibling.seriesName &&
            sibling.title.trim().toLowerCase() === sibling.seriesName.trim().toLowerCase()
              ? nextSeriesName
              : sibling.title,
          posterUrl: nextPosterUrl,
          backdropUrl: nextBackdropUrl,
          seriesName: nextSeriesName,
          collectionName: nextCollectionName,
          category: siblingHostClass ? siblingHostClass.category : nextCategory,
          genre: siblingHostClass
            ? siblingHostClass.genre
            : typeof body.genre === 'string'
              ? requestedGenre
              : sibling.genre,
          year: nextSiblingYear,
          yearVerified: propagateYear ? true : sibling.yearVerified,
          releaseDate:
            propagateYear &&
            sibling.releaseDate &&
            !sibling.releaseDate.startsWith(String(nextSiblingYear))
              ? undefined
              : sibling.releaseDate,
          description:
            typeof body.description === 'string' ? nextDescription : sibling.description,
          visibility: nextVisibility,
          metadataSource: 'Manuel',
        };
        if (
          updatedSibling.seriesName !== sibling.seriesName ||
          updatedSibling.year !== sibling.year ||
          updatedSibling.title !== sibling.title
        ) {
          if (syncMediaItemSourceFilenameInPlace(updatedSibling, folders)) {
            fileMoved = true;
          }
        }
        catalog[idx] = updatedSibling;
        updatedItems.push(updatedSibling);
      }
    }

    const sourceChanges = updatedItems.map((item) => ({
      before: sourceBeforeById.get(item.id) || item,
      after: item,
    }));

    let sourceUpdated = false;
    let sourceQueued = false;
    const canSyncSingleFileNow =
      !applyToSeries &&
      sourceChanges.length === 1 &&
      !sourceMediaEditRunning &&
      Boolean(getFfmpegBinaryPath()) &&
      !updated.isSample &&
      updated.originType !== 'url' &&
      (updated.sizeBytes || 0) <= 150 * 1024 * 1024;

    if (canSyncSingleFileNow) {
      const existingPending = pendingSourceMediaEdits.get(updated.id);
      pendingSourceMediaEdits.delete(updated.id);
      const baselineBefore = existingPending ? existingPending.before : sourceChanges[0].before;
      const tagsToWrite = buildSourceMediaTags(baselineBefore, updated);
      const coverChanged = baselineBefore.posterUrl !== updated.posterUrl;
      if (Object.keys(tagsToWrite).length > 0 || coverChanged) {
        sourceUpdated = await applyQueuedSourceBatchWithFallback(
          [{ before: baselineBefore, after: updated, folders }],
          folders
        );
      }
    } else {
      sourceQueued = scheduleSourceMediaEdits(sourceChanges, folders);
    }

    for (const oldUrl of oldCoverUrls) {
      cleanupReplacedCoverFile(oldUrl, catalog, '__cleanup__');
    }

    const changedArtworkUrls: string[] = [];
    if (nextPosterUrl && nextPosterUrl !== current.posterUrl) changedArtworkUrls.push(nextPosterUrl);
    if (nextBackdropUrl && nextBackdropUrl !== current.backdropUrl) {
      changedArtworkUrls.push(nextBackdropUrl);
    }
    writeCatalog(catalog, {
      skipWarmup: true,
      warmCoverUrls: changedArtworkUrls.length > 0 ? changedArtworkUrls : undefined,
    });
    const resolvedAfter = resolveMediaFilePath(updated, folders);
    res.json({
      item: updated,
      updatedItems,
      sourceUpdated,
      sourceQueued,
      moved: fileMoved,
      currentDirectory: resolvedAfter ? path.dirname(resolvedAfter) : UPLOADS_DIR,
    });
  });

  // Upload custom Cover Art (Admin only, replaces previous local cover without duplicates)
  app.post(
    '/api/media/:id/cover',
    requireAdmin,
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '15mb' }),
    async (req, res) => {
      const id = String(req.params.id || '');
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }

      const catalog = readCatalog();
      const index = catalog.findIndex((entry) => entry.id === id);
      if (index === -1) {
        res.status(404).json({ error: 'Média introuvable.' });
        return;
      }

      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Image vide.' });
        return;
      }

      const rawName = decodeURIComponent(String(req.headers['x-cover-filename'] || 'cover.jpg'));
      const contentTypeHint = String(
        req.headers['x-cover-content-type'] || req.headers['content-type'] || ''
      );
      const detectedImage = detectImageFormat(body, rawName, contentTypeHint);
      if (!detectedImage) {
        res.status(400).json({
          error:
            'Image non reconnue. Formats pris en charge : JPG, JPEG, PNG, WebP, GIF, AVIF, BMP, TIFF, SVG.',
        });
        return;
      }

      const safeCoverName = `${id}-cover-${Date.now()}${detectedImage.ext}`;
      const destPath = path.resolve(COVERS_DIR, safeCoverName);
      if (!destPath.startsWith(COVERS_DIR + path.sep)) {
        res.status(400).json({ error: 'Chemin invalide.' });
        return;
      }

      const applyToSeries =
        req.query.applyToSeries === '1' || req.query.applyToSeries === 'true';
      const siblingIndices =
        applyToSeries && isSeriesForMediaEdit(catalog[index])
          ? findSeriesSiblingIndices(catalog, catalog[index])
          : [index];
      const nextUrl = `/api/covers/${safeCoverName}`;
      const oldUrls = new Set<string>();
      if (catalog[index].posterUrl) oldUrls.add(catalog[index].posterUrl);

      fs.writeFileSync(destPath, body);
      const sourceChanges = siblingIndices.map((idx) => {
        const before = catalog[idx];
        if (before.posterUrl) oldUrls.add(before.posterUrl);
        return {
          before,
          after: { ...before, posterUrl: nextUrl, metadataSource: 'Upload local' },
        };
      });
      const updatedItems = sourceChanges.map(({ after }) => after);
      for (const { after } of sourceChanges) {
        const idx = catalog.findIndex((entry) => entry.id === after.id);
        if (idx >= 0) catalog[idx] = after;
      }

      const sourceQueued = scheduleSourceMediaEdits(sourceChanges, readHostFolders());

      for (const oldUrl of oldUrls) {
        cleanupReplacedCoverFile(oldUrl, catalog, '__cleanup__');
      }

      writeCatalog(catalog, { skipWarmup: true, warmCoverUrls: [nextUrl] });
      res.json({
        item: catalog[index],
        updatedItems,
        sourceUpdated: false,
        sourceQueued,
      });
    }
  );

  // Upload custom 16:9 Banner / Backdrop (Admin only, replaces previous local banner without duplicates)
  app.post(
    '/api/media/:id/backdrop',
    requireAdmin,
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '15mb' }),
    (req, res) => {
      const id = String(req.params.id || '');
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }

      const catalog = readCatalog();
      const index = catalog.findIndex((entry) => entry.id === id);
      if (index === -1) {
        res.status(404).json({ error: 'Média introuvable.' });
        return;
      }

      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Image bannière vide.' });
        return;
      }

      const rawName = decodeURIComponent(String(req.headers['x-backdrop-filename'] || 'backdrop.jpg'));
      const contentTypeHint = String(
        req.headers['x-backdrop-content-type'] || req.headers['content-type'] || ''
      );
      const detectedImage = detectImageFormat(body, rawName, contentTypeHint);
      if (!detectedImage) {
        res.status(400).json({
          error:
            'Image bannière non reconnue. Formats pris en charge : JPG, JPEG, PNG, WebP, GIF, AVIF, BMP, TIFF, SVG.',
        });
        return;
      }

      const safeBannerName = `${id}-backdrop-${Date.now()}${detectedImage.ext}`;
      const destPath = path.resolve(COVERS_DIR, safeBannerName);
      if (!destPath.startsWith(COVERS_DIR + path.sep)) {
        res.status(400).json({ error: 'Chemin invalide.' });
        return;
      }

      const applyToSeries =
        req.query.applyToSeries === '1' || req.query.applyToSeries === 'true';
      const siblingIndices =
        applyToSeries && isSeriesForMediaEdit(catalog[index])
          ? findSeriesSiblingIndices(catalog, catalog[index])
          : [index];
      const nextUrl = `/api/covers/${safeBannerName}`;
      const oldUrls = new Set<string>();
      if (catalog[index].backdropUrl) oldUrls.add(catalog[index].backdropUrl);

      fs.writeFileSync(destPath, body);
      catalog[index] = {
        ...catalog[index],
        backdropUrl: nextUrl,
        metadataSource: 'Upload local',
      };
      const updatedItems: MediaItem[] = [catalog[index]];

      for (const idx of siblingIndices) {
        if (idx === index) continue;
        if (catalog[idx].backdropUrl) oldUrls.add(catalog[idx].backdropUrl);
        catalog[idx] = {
          ...catalog[idx],
          backdropUrl: nextUrl,
          metadataSource: 'Upload local',
        };
        updatedItems.push(catalog[idx]);
      }

      for (const oldUrl of oldUrls) {
        cleanupReplacedCoverFile(oldUrl, catalog, '__cleanup__');
      }

      writeCatalog(catalog, { skipWarmup: true, warmCoverUrls: [nextUrl] });
      res.json({ item: catalog[index], updatedItems });
    }
  );

  app.get('/api/covers/ext', (req, res) => {
    void serveExternalCover(COVERS_DIR, req, res).catch(() => {
      if (!res.headersSent) res.status(404).end();
    });
  });

  app.get('/api/covers/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (filename.startsWith('audio-')) {
      const user = getAuthenticatedUser(req);
      if (user && !hasClientPermission(user, 'canAccessMusic')) {
        res.status(403).end();
        return;
      }
    }
    void serveLocalCover(COVERS_DIR, filename, req, res).catch(() => {
      if (!res.headersSent) res.status(404).end();
    });
  });

  app.get('/api/avatars/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    void serveLocalCover(AVATARS_DIR, filename, req, res).catch(() => {
      if (!res.headersSent) res.status(404).end();
    });
  });

  // Upload dedicated Trailer video (Admin only)
  app.post(
    '/api/media/:id/trailer',
    requireAdmin,
    express.raw({ type: ['video/*', 'application/octet-stream'], limit: '150mb' }),
    (req, res) => {
      const id = String(req.params.id || '');
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }

      const catalog = readCatalog();
      const index = catalog.findIndex((entry) => entry.id === id);
      if (index === -1) {
        res.status(404).json({ error: 'Média introuvable.' });
        return;
      }

      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Vidéo bande-annonce vide.' });
        return;
      }

      const rawName = decodeURIComponent(String(req.headers['x-trailer-filename'] || 'trailer.mp4'));
      const ext = path.extname(path.basename(rawName)).toLowerCase();
      if (!VIDEO_EXTS.has(ext)) {
        res.status(400).json({ error: 'Formats bande-annonce : MP4, WebM, MOV, M4V.' });
        return;
      }

      const safeTrailerName = `${id}-trailer-${Date.now()}${ext}`;
      const destPath = path.resolve(TRAILERS_DIR, safeTrailerName);
      if (!destPath.startsWith(TRAILERS_DIR + path.sep)) {
        res.status(400).json({ error: 'Chemin invalide.' });
        return;
      }

      fs.writeFileSync(destPath, body);
      catalog[index] = {
        ...catalog[index],
        trailerUrl: `/api/trailers/${safeTrailerName}`,
        trailerMediaId: undefined,
      };
      writeCatalog(catalog);
      res.json({ item: catalog[index] });
    }
  );

  app.get('/api/trailers/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) {
      res.status(400).end();
      return;
    }
    const resolved = path.resolve(TRAILERS_DIR, filename);
    if (!resolved.startsWith(TRAILERS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    streamRangeFile(resolved, req, res);
  });

  // Delete media from catalog and optionally from disk (Admin only)
  app.delete('/api/media/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const catalog = readCatalog();
    const target = catalog.find((item) => item.id === id);
    if (!target) {
      res.status(404).json({ error: 'Média introuvable.' });
      return;
    }
    if (target.isSample) {
      res.status(400).json({ error: 'Les médias de démonstration intégrés restent protégés.' });
      return;
    }

    const deleteFileRequested =
      req.query.deleteFile === '1' || req.body?.deleteFile === true;
    const folders = readHostFolders();
    const filePath = resolveMediaFilePath(target, folders);
    if (isSysNestIntegrationRequest(req)) {
      if (!filePath || !isAllowedMediaDirPath(filePath, folders)) {
        res.status(403).json({ error: 'SysNest peut supprimer uniquement les fichiers des bibliothèques PlayOn autorisées.' });
        return;
      }
      if (!deleteFileRequested) {
        res.status(400).json({ error: 'Confirmez la suppression du fichier associé.' });
        return;
      }
    }
    let fileDeleted = false;

    if (filePath && fs.existsSync(filePath)) {
      const inUploads = isPathInsideDir(filePath, UPLOADS_DIR) && path.resolve(filePath) !== path.resolve(UPLOADS_DIR);
      const inHostFolder = folders.some(
        (f) => isPathInsideDir(filePath, f.path) && path.resolve(filePath) !== path.resolve(f.path)
      );
      if (
        (deleteFileRequested && (inUploads || inHostFolder)) ||
        (!target.sourcePath && target.originType === 'upload' && inUploads)
      ) {
        try {
          fs.unlinkSync(filePath);
          fileDeleted = true;
        } catch (err) {
          res.status(500).json({
            error: `Impossible de supprimer le fichier sur le disque : ${
              err instanceof Error ? err.message : 'erreur système'
            }`,
          });
          return;
        }
      }
    }

    const nextCatalog = catalog.filter((item) => item.id !== id);
    cleanupReplacedCoverFile(target.posterUrl, nextCatalog, id);
    cleanupReplacedCoverFile(target.backdropUrl, nextCatalog, id);
    writeCatalog(nextCatalog);
    res.json({ deletedId: id, fileDeleted });
  });

  // Probe media duration/codecs on demand so player progress bar always knows exact total duration
  app.get('/api/media/:id/probe', (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Invalid media ID' });
      return;
    }

    const settings = readSettings();
    let caller: PublicUser | null = getAuthenticatedUser(req);
    if (!caller) {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      const ticketUser = verifyMediaStreamTicket(ticket, id);
      if (ticketUser) {
        caller = ticketUser;
      } else if (settings.privacy.requireAuthForMedia) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
    }

    const catalog = readCatalog();
    const itemIndex = catalog.findIndex((entry) => entry.id === id);
    const item = itemIndex >= 0 ? catalog[itemIndex] : undefined;
    if (!item) {
      res.status(404).json({ error: 'Media not found' });
      return;
    }
    if (!canUserAccessMediaItem(caller, item, settings)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (
      (item.category === 'Musique' || item.mediaKind === 'audio') &&
      !hasClientPermission(caller, 'canAccessMusic')
    ) {
      res.status(403).json({ error: 'Music access disabled by administrator for this account' });
      return;
    }

    const folders = readHostFolders();
    const filePath = resolveMediaFilePath(item, folders);
    let fileStat: fs.Stats | null = null;
    if (filePath && fs.existsSync(filePath)) {
      try {
        fileStat = fs.statSync(filePath);
      } catch {
        fileStat = null;
      }
    }
    const fileChanged = Boolean(
      fileStat &&
        ((typeof item.sizeBytes === 'number' &&
          item.sizeBytes > 0 &&
          fileStat.size !== item.sizeBytes) ||
          (typeof item.fileMtimeMs === 'number' &&
            Math.round(fileStat.mtimeMs) !== item.fileMtimeMs))
    );
    const missingFileMtimeOnMultiAudio =
      item.mediaKind !== 'audio' &&
      item.fileMtimeMs === undefined &&
      Array.isArray(item.audioTracks) &&
      item.audioTracks.length > 1;
    const missingTrackDefaultMetadata =
      item.mediaKind !== 'audio' &&
      Array.isArray(item.audioTracks) &&
      item.audioTracks.length > 1 &&
      item.audioTracks.every((t) => t.isDefault === undefined);

    if (
      !fileChanged &&
      !missingFileMtimeOnMultiAudio &&
      item.durationSec > 0 &&
      (item.videoCodec || item.audioCodec) &&
      ((Array.isArray(item.audioTracks) && item.audioTracks.length > 0 && !missingTrackDefaultMetadata) ||
        item.mediaKind === 'audio') &&
      (item.bitDepth !== undefined || item.mediaKind === 'audio')
    ) {
      if (fileStat && item.fileMtimeMs === undefined) {
        item.fileMtimeMs = Math.round(fileStat.mtimeMs);
        try {
          catalog[itemIndex] = item;
          writeCatalog(catalog);
        } catch {
          // Ignore non-fatal cache write error
        }
      }
      res.json({
        durationSec: item.durationSec,
        resolution: item.resolution,
        codec: item.codec,
        videoCodec: item.videoCodec,
        audioCodec: item.audioCodec,
        bitDepth: item.bitDepth,
        audioTracks: item.audioTracks,
        width: item.width,
        height: item.height,
      });
      return;
    }

    if (filePath && fileStat) {
      const probed: ProbedMediaInfo | null = probeMediaFile(filePath);
      if (probed) {
        if (fileChanged) {
          item.videoCodec = probed.videoCodec;
          item.audioCodec = probed.audioCodec;
          item.codec = probed.codec || item.codec;
          item.resolution = probed.resolution || item.resolution;
          item.durationSec = probed.durationSec || item.durationSec;
          item.width = probed.width;
          item.height = probed.height;
          item.container = probed.container || item.container;
          item.bitDepth = probed.bitDepth;
          item.audioTracks = probed.audioTracks;
          item.bitrateKbps = probed.bitrateKbps;
          item.isLosslessAudio = probed.isLosslessAudio;
        } else {
          item.videoCodec = probed.videoCodec || item.videoCodec;
          item.audioCodec = probed.audioCodec || item.audioCodec;
          item.codec = probed.codec || item.codec;
          item.resolution = probed.resolution || item.resolution;
          item.durationSec = item.durationSec || probed.durationSec;
          item.width = item.width || probed.width;
          item.height = item.height || probed.height;
          item.container = item.container || probed.container;
          if (probed.bitDepth !== undefined) {
            item.bitDepth = probed.bitDepth;
          }
          if (probed.audioTracks !== undefined) {
            item.audioTracks = probed.audioTracks;
          }
        }
        item.sizeBytes = fileStat.size;
        item.fileMtimeMs = Math.round(fileStat.mtimeMs);
        try {
          catalog[itemIndex] = item;
          writeCatalog(catalog);
        } catch {
          // Ignore non-fatal cache write error
        }
      }
    }

    res.json({
      durationSec: item.durationSec || 0,
      resolution: item.resolution,
      codec: item.codec,
      videoCodec: item.videoCodec,
      audioCodec: item.audioCodec,
      bitDepth: item.bitDepth,
      audioTracks: item.audioTracks,
      width: item.width,
      height: item.height,
    });
  });

  // Transcoding Capabilities & Hardware Engine Settings (CPU / GPU)
  app.get('/api/transcode/capabilities', (_req, res) => {
    const settings = readSettings();
    res.json({
      capabilities: detectTranscodeCapabilities(),
      settings: settings.transcode,
    });
  });

  app.post('/api/transcode/settings', requireAdmin, (req, res) => {
    const settings = readSettings();
    const body = req.body || {};

    if (body.hardwareMode === 'auto' || body.hardwareMode === 'gpu' || body.hardwareMode === 'cpu') {
      settings.transcode.hardwareMode = body.hardwareMode;
    }
    if (
      body.preferredVideoCodec === 'auto' ||
      body.preferredVideoCodec === 'h264' ||
      body.preferredVideoCodec === 'h265'
    ) {
      settings.transcode.preferredVideoCodec = body.preferredVideoCodec;
    }
    if (
      body.preferredAudioCodec === 'auto' ||
      body.preferredAudioCodec === 'aac' ||
      body.preferredAudioCodec === 'ac3' ||
      body.preferredAudioCodec === 'lossless' ||
      body.preferredAudioCodec === 'opus'
    ) {
      settings.transcode.preferredAudioCodec = body.preferredAudioCodec;
    }
    if (
      body.maxQuality === 'original' ||
      body.maxQuality === '4k' ||
      body.maxQuality === '2k' ||
      body.maxQuality === '1080p' ||
      body.maxQuality === '720p' ||
      body.maxQuality === '480p' ||
      body.maxQuality === '328p'
    ) {
      settings.transcode.maxQuality = body.maxQuality;
    }
    if (Array.isArray(body.allowedVideoQualities)) {
      const requestedQualities = new Set(
        body.allowedVideoQualities.filter(
          (quality: unknown): quality is VideoTranscodeQuality =>
            typeof quality === 'string' &&
            ALL_VIDEO_QUALITY_IDS.includes(quality as VideoTranscodeQuality)
        )
      );
      const allowedVideoQualities = ALL_VIDEO_QUALITY_IDS.filter((quality) =>
        requestedQualities.has(quality)
      );
      if (allowedVideoQualities.length > 0) {
        settings.transcode.allowedVideoQualities = allowedVideoQualities;
      }
    }
    if (
      body.defaultClientQuality === 'auto' ||
      (typeof body.defaultClientQuality === 'string' &&
        ALL_VIDEO_QUALITY_IDS.includes(body.defaultClientQuality as VideoTranscodeQuality))
    ) {
      settings.transcode.defaultClientQuality =
        body.defaultClientQuality as TranscodeSettings['defaultClientQuality'];
    }
    if (typeof body.enableAutoTranscodeForIncompatible === 'boolean') {
      settings.transcode.enableAutoTranscodeForIncompatible =
        body.enableAutoTranscodeForIncompatible;
    }

    writeSettings(settings);
    res.json({
      capabilities: detectTranscodeCapabilities(),
      settings: settings.transcode,
    });
  });

  const ALLOWED_STREAM_QUALITIES = new Set<TranscodeQuality>([
    ...ALL_VIDEO_QUALITY_IDS,
    'audio-lossless',
    'audio-aac',
    'audio-ac3',
    'audio-mp3',
  ]);

  const parseStreamTranscodeRequest = (
    req: Request,
    item: MediaItem,
    filePath: string,
    settings: ReturnType<typeof readSettings>,
    caller: PublicUser | null = null
  ) => {
    const rawQuality = typeof req.query.quality === 'string' ? req.query.quality : 'original';
    const parsedRequestedQuality: TranscodeQuality = ALLOWED_STREAM_QUALITIES.has(
      rawQuality as TranscodeQuality
    )
      ? (rawQuality as TranscodeQuality)
      : 'original';

    const isOfflineDownload = req.query.download === '1';
    const forceClientTranscode =
      req.query.transcode === '1' && item.mediaKind !== 'audio' && !isOfflineDownload;
    const canCallerChangeTranscode = caller ? hasClientPermission(caller, 'canChangeTranscode') : true;
    const requestedQuality: TranscodeQuality =
      item.mediaKind !== 'audio' && !isOfflineDownload
        ? resolveServerStreamVideoQuality({
            requested: parsedRequestedQuality,
            settings: settings.transcode,
            canChangeTranscode: canCallerChangeTranscode,
          })
        : parsedRequestedQuality;

    const requestedVideoCodec: TranscodeVideoCodec = settings.transcode.preferredVideoCodec;
    const requestedAudioCodec: TranscodeAudioCodec = settings.transcode.preferredAudioCodec;
    const requestedHw: TranscodeHardwareMode = settings.transcode.hardwareMode;
    const forceSafeCpu = req.query.safe === '1';

    const rawAudioLayout = typeof req.query.alayout === 'string' ? req.query.alayout : '';
    const requestedAudioLayout: TranscodeAudioLayout =
      rawAudioLayout === 'stereo' ||
      rawAudioLayout === '5.0' ||
      rawAudioLayout === '5.1' ||
      rawAudioLayout === 'optic'
        ? rawAudioLayout
        : settings.transcode.preferredAudioLayout || 'auto';

    const rawBitDepth = typeof req.query.bdepth === 'string' ? req.query.bdepth : '';
    const requestedBitDepth: TranscodeBitDepth =
      rawBitDepth === '8bit' || rawBitDepth === '10bit'
        ? rawBitDepth
        : settings.transcode.preferredBitDepth || 'auto';

    const hasExplicitAtrackParam =
      typeof req.query.atrack === 'string' && Number.isFinite(Number(req.query.atrack));
    const defaultTrackIdx =
      item.audioTracks?.find((t) => t.isDefault)?.audioIndex ?? 0;
    const parsedTrack = hasExplicitAtrackParam
      ? Math.max(0, Math.floor(Number(req.query.atrack)))
      : defaultTrackIdx;
    const audioTrackCount = item.audioTracks?.length || 0;
    const matchingRequestedTrack = item.audioTracks?.find((t) => t.audioIndex === parsedTrack);
    const audioTrackIndex = matchingRequestedTrack
      ? matchingRequestedTrack.audioIndex
      : audioTrackCount > 0
        ? Math.min(parsedTrack, audioTrackCount - 1)
        : parsedTrack;
    const needsExplicitTrackMapping =
      audioTrackCount > 1 &&
      (audioTrackIndex !== defaultTrackIdx || hasExplicitAtrackParam);

    const startSec =
      typeof req.query.t === 'string' && Number.isFinite(Number(req.query.t))
        ? Math.max(0, Number(req.query.t))
        : 0;

    const clientCaps: ClientStreamCapabilities = {
      supportsHevc8: req.query.hevc === '1',
      supportsHevc10: req.query.hevc10 === '1',
      supportsAc3: req.query.ac3 === '1',
      supportsEac3: req.query.eac3 === '1',
      supportsAv1: req.query.av1 === '1',
    };

    const selectedAudioTrack =
      item.audioTracks?.find((t) => t.audioIndex === audioTrackIndex) ||
      item.audioTracks?.[audioTrackIndex];
    const sourceAudioChannels = selectedAudioTrack?.channels || undefined;

    const directQualityAllowsSource =
      requestedQuality === 'original' ||
      (isVideoTranscodeQuality(requestedQuality) &&
        typeof item.width === 'number' &&
        typeof item.height === 'number' &&
        Math.max(item.width, item.height) <= getVideoQualityPreset(requestedQuality).maxWidth);
    const isDlnaDirect =
      req.query.dlna === '1' &&
      !isOfflineDownload &&
      !forceClientTranscode &&
      !forceSafeCpu &&
      req.query.quality === undefined &&
      !hasExplicitAtrackParam;
    const forceDirect =
      isOfflineDownload ||
      isDlnaDirect ||
      (!forceClientTranscode &&
        req.query.direct === '1' &&
        directQualityAllowsSource &&
        !needsExplicitTrackMapping &&
        audioTrackIndex === 0 &&
        requestedAudioLayout === 'auto' &&
        requestedBitDepth === 'auto' &&
        !forceSafeCpu);
    const autoTranscodeNeeded =
      !forceDirect &&
      requestedQuality === 'original' &&
      settings.transcode.enableAutoTranscodeForIncompatible &&
      needsBrowserTranscode(
        filePath,
        item.videoCodec,
        selectedAudioTrack?.codec || item.audioCodec,
        clientCaps,
        item.bitDepth,
        sourceAudioChannels
      );

    const shouldTranscode =
      !forceDirect &&
      (forceClientTranscode ||
        forceSafeCpu ||
        requestedQuality !== 'original' ||
        requestedVideoCodec !== 'auto' ||
        requestedAudioCodec !== 'auto' ||
        requestedBitDepth !== 'auto' ||
        requestedAudioLayout !== 'auto' ||
        needsExplicitTrackMapping ||
        audioTrackIndex > 0 ||
        autoTranscodeNeeded);

    const rawUa = String(req.headers['user-agent'] || '');
    const isLightweightClient =
      req.query.lite === '1' ||
      /PlayOnFireTV|\bAFT[A-Z0-9]*\b|Silk|Fire\s*TV|Fire\s*Stick|FireOS/i.test(rawUa);

    const effectiveQuality: TranscodeQuality =
      requestedQuality === 'original' && item.mediaKind === 'audio' && (autoTranscodeNeeded || forceSafeCpu)
        ? 'audio-aac'
        : requestedQuality;

    return {
      forceSafeCpu,
      shouldTranscode,
      startSec,
      transcodeOptions: {
        filePath,
        mediaKind: item.mediaKind,
        quality: effectiveQuality,
        videoCodec: forceSafeCpu ? ('h264' as TranscodeVideoCodec) : requestedVideoCodec,
        bitDepth: forceSafeCpu ? ('8bit' as TranscodeBitDepth) : requestedBitDepth,
        audioCodec: forceSafeCpu ? ('aac' as TranscodeAudioCodec) : requestedAudioCodec,
        audioLayout: forceSafeCpu ? ('stereo' as TranscodeAudioLayout) : requestedAudioLayout,
        audioTrackIndex,
        hardwareMode: forceSafeCpu ? ('cpu' as TranscodeHardwareMode) : requestedHw,
        startSec,
        forceSafeCpu,
        lightweight: isLightweightClient,
        sourceWidth: item.width,
        sourceVideoCodec: item.videoCodec,
        sourceAudioCodec: selectedAudioTrack?.codec || item.audioCodec,
        sourceBitDepth: item.bitDepth,
        sourceAudioChannels,
        clientCaps,
      },
    };
  };

  const resolveAuthorizedStreamTarget = (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).send('Invalid media ID');
      return null;
    }

    const settings = readSettings();
    let caller: PublicUser | null = getAuthenticatedUser(req);
    if (!caller) {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      const ticketUser = verifyMediaStreamTicket(ticket, id);
      if (ticketUser) {
        caller = ticketUser;
      } else if (settings.privacy.requireAuthForMedia) {
        res.status(401).send('Authentication required');
        return null;
      }
    }

    const catalog = readCatalog();
    const itemIndex = catalog.findIndex((entry) => entry.id === id);
    const item = itemIndex >= 0 ? catalog[itemIndex] : undefined;
    if (!item) {
      res.status(404).send('Media not found');
      return null;
    }
    if (!canUserAccessMediaItem(caller, item, settings)) {
      res.status(403).send('Forbidden');
      return null;
    }
    if (!hasClientPermission(caller, 'canWatchMedia')) {
      res.status(403).send('Playback disabled by administrator for this account');
      return null;
    }
    if (
      (item.category === 'Musique' || item.mediaKind === 'audio') &&
      !hasClientPermission(caller, 'canAccessMusic')
    ) {
      res.status(403).send('Music access disabled by administrator for this account');
      return null;
    }

    const folders = readHostFolders();
    const filePath = resolveMediaFilePath(item, folders);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).send('Media file missing');
      return null;
    }

    // Probe unprobed files, missing duration/bitDepth/default flags, or replaced files on-the-fly
    const requestedTrack =
      typeof req.query.atrack === 'string' && Number.isFinite(Number(req.query.atrack))
        ? Math.max(0, Math.floor(Number(req.query.atrack)))
        : 0;
    let streamFileStat: fs.Stats | null = null;
    try {
      streamFileStat = fs.statSync(filePath);
    } catch {
      streamFileStat = null;
    }
    const streamFileChanged = Boolean(
      streamFileStat &&
        ((typeof item.sizeBytes === 'number' &&
          item.sizeBytes > 0 &&
          streamFileStat.size !== item.sizeBytes) ||
          (typeof item.fileMtimeMs === 'number' &&
            Math.round(streamFileStat.mtimeMs) !== item.fileMtimeMs))
    );
    const missingFileMtimeOnMultiAudio =
      item.mediaKind !== 'audio' &&
      item.fileMtimeMs === undefined &&
      Array.isArray(item.audioTracks) &&
      item.audioTracks.length > 1;
    const missingDefaultFlags =
      item.mediaKind !== 'audio' &&
      Array.isArray(item.audioTracks) &&
      item.audioTracks.length > 1 &&
      item.audioTracks.every((t) => t.isDefault === undefined);
    if (
      streamFileChanged ||
      missingFileMtimeOnMultiAudio ||
      (!item.videoCodec && !item.audioCodec) ||
      !item.durationSec ||
      (item.mediaKind !== 'audio' && item.bitDepth === undefined) ||
      (item.mediaKind !== 'audio' &&
        (item.audioTracks === undefined ||
          missingDefaultFlags ||
          (item.audioTracks.length === 0 && requestedTrack > 0)))
    ) {
      const probed = probeMediaFile(filePath);
      if (probed) {
        if (streamFileChanged) {
          item.videoCodec = probed.videoCodec;
          item.audioCodec = probed.audioCodec;
          item.codec = probed.codec || item.codec;
          item.resolution = probed.resolution || item.resolution;
          item.durationSec = probed.durationSec || item.durationSec;
          item.width = probed.width;
          item.height = probed.height;
          item.container = probed.container || item.container;
          item.bitDepth = probed.bitDepth;
          item.audioTracks = probed.audioTracks;
          item.bitrateKbps = probed.bitrateKbps;
          item.isLosslessAudio = probed.isLosslessAudio;
        } else {
          item.videoCodec = probed.videoCodec || item.videoCodec;
          item.audioCodec = probed.audioCodec || item.audioCodec;
          item.codec = probed.codec || item.codec;
          item.resolution = probed.resolution || item.resolution;
          item.durationSec = item.durationSec || probed.durationSec;
          item.width = item.width || probed.width;
          item.height = item.height || probed.height;
          item.container = item.container || probed.container;
          if (probed.bitDepth !== undefined) {
            item.bitDepth = probed.bitDepth;
          }
          if (probed.audioTracks !== undefined) {
            item.audioTracks = probed.audioTracks;
          }
        }
        if (streamFileStat) {
          item.sizeBytes = streamFileStat.size;
          item.fileMtimeMs = Math.round(streamFileStat.mtimeMs);
        }
        try {
          catalog[itemIndex] = item;
          writeCatalog(catalog);
        } catch {
          // Ignore non-fatal cache write error
        }
      }
    }

    return { id, settings, caller, item, filePath };
  };

  // HTTP 206 Range Streaming + Real-Time CPU/GPU Transcoding endpoint
  app.all('/api/stream/:id', (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).end();
      return;
    }
    req.setTimeout?.(0);
    res.setTimeout?.(0);
    const target = resolveAuthorizedStreamTarget(req, res);
    if (!target) return;
    const { settings, caller, item, filePath } = target;

    if (
      req.query.download === '1' &&
      (!settings.privacy.allowOfflineDownloads || !hasClientPermission(caller, 'canDownloadOffline'))
    ) {
      res.status(403).send('Offline download disabled for this account');
      return;
    }

    const parsed = parseStreamTranscodeRequest(req, item, filePath, settings, caller);

    if (req.method === 'HEAD') {
      if (parsed.shouldTranscode) {
        const isAudio =
          item.mediaKind === 'audio' ||
          parsed.transcodeOptions.quality === 'audio-lossless' ||
          parsed.transcodeOptions.quality === 'audio-aac' ||
          parsed.transcodeOptions.quality === 'audio-ac3' ||
          parsed.transcodeOptions.quality === 'audio-mp3';
        let contentType = 'video/mp4';
        if (isAudio) {
          if (parsed.transcodeOptions.quality === 'audio-lossless' || parsed.transcodeOptions.audioCodec === 'lossless') {
            contentType = 'audio/flac';
          } else if (parsed.transcodeOptions.quality === 'audio-ac3' || parsed.transcodeOptions.audioCodec === 'ac3') {
            contentType = 'audio/ac3';
          } else if (parsed.transcodeOptions.quality === 'audio-mp3' || parsed.transcodeOptions.audioCodec === 'mp3') {
            contentType = 'audio/mpeg';
          } else if (parsed.transcodeOptions.audioCodec === 'opus') {
            contentType = 'audio/webm';
          } else {
            contentType = 'audio/mp4';
          }
        }
        res.status(200);
        res.setHeader('Accept-Ranges', 'none');
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'no-store');
        res.end();
        return;
      }
      streamRangeFile(filePath, req, res);
      return;
    }

    activeStreamsCount += 1;
    let decremented = false;
    const release = () => {
      if (!decremented) {
        decremented = true;
        activeStreamsCount = Math.max(0, activeStreamsCount - 1);
      }
    };
    res.on('close', release);
    res.on('finish', release);
    req.on('close', release);
    req.on('aborted', release);

    if (parsed.shouldTranscode) {
      const started = streamTranscodedMedia(parsed.transcodeOptions, req, res, release);
      if (started) return;
      res.status(503).json({
        error: 'FFmpeg est introuvable sur le serveur Hôte; ce média doit être transcodé pour être lu.',
      });
      return;
    }

    streamRangeFile(filePath, req, res);
  });

  // Live HLS Streaming endpoints (Apple Safari / iOS / iPadOS / macOS WebKit)
  app.get('/api/stream/:id/hls/index.m3u8', async (req, res) => {
    req.setTimeout?.(0);
    res.setTimeout?.(0);
    const target = resolveAuthorizedStreamTarget(req, res);
    if (!target) return;
    const { id, settings, caller, item, filePath } = target;
    const parsed = parseStreamTranscodeRequest(req, item, filePath, settings, caller);

    const segParams = new URLSearchParams();
    if (typeof req.query.ticket === 'string' && req.query.ticket) {
      segParams.set('ticket', req.query.ticket);
    }
    await startOrServeHlsPlaylist(id, parsed.transcodeOptions, segParams.toString(), res);
  });

  app.get('/api/stream/:id/hls/:sessionId/:segment', async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).end();
      return;
    }
    const settings = readSettings();
    let caller: PublicUser | null = getAuthenticatedUser(req);
    if (!caller) {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      const ticketUser = verifyMediaStreamTicket(ticket, id);
      if (ticketUser) {
        caller = ticketUser;
      } else if (settings.privacy.requireAuthForMedia) {
        res.status(401).end();
        return;
      }
    }
    await serveHlsSegment(String(req.params.sessionId || ''), String(req.params.segment || ''), res);
  });

  // Host Folder Browser & Windows Folder Manager (Admin only)
  app.get('/api/host/browse', requireAdmin, (req, res) => {
    const requested = typeof req.query.dir === 'string' ? req.query.dir.trim() : '';
    const windowsDrivesRoot =
      process.platform === 'win32' && (!requested || requested === HOST_DRIVES_ROOT);
    const currentDir = windowsDrivesRoot ? '' : path.resolve(requested || path.parse(process.cwd()).root);
    if (windowsDrivesRoot) {
      res.json({
        currentDir: '',
        parentDir: null,
        entries: listWindowsDriveRoots((root) => {
          try {
            return fs.statSync(root).isDirectory();
          } catch {
            return false;
          }
        }),
        hostOs: detectHostOs(),
      });
      return;
    }
    if (!fs.existsSync(currentDir) || !fs.statSync(currentDir).isDirectory()) {
      res.status(400).json({ error: 'Dossier introuvable sur l’hôte.' });
      return;
    }

    const parentPath = path.dirname(currentDir);
    const parentDir =
      process.platform === 'win32' && parentPath === currentDir
        ? HOST_DRIVES_ROOT
        : parentPath !== currentDir
          ? parentPath
          : null;
    const entries: Array<{ name: string; path: string }> = [];
    try {
      const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const d of dirents) {
        if (d.isDirectory() && !d.name.startsWith('.')) {
          entries.push({
            name: d.name,
            path: path.join(currentDir, d.name),
          });
        }
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      // Ignore permission denied directories
    }

    res.json({
      currentDir,
      parentDir,
      entries,
      hostOs: detectHostOs(),
    });
  });

  app.get('/api/host/folders', (_req, res) => {
    res.json({ folders: readHostFolders(), hostOs: detectHostOs() });
  });

  app.post('/api/host/folders', requireAdmin, async (req, res) => {
    const body = req.body || {};
    const rawPath = typeof body.path === 'string' ? body.path.trim() : '';
    if (!rawPath || rawPath.length > 260) {
      res.status(400).json({ error: 'Chemin de dossier Windows/local invalide.' });
      return;
    }

    const label =
      typeof body.label === 'string' && body.label.trim()
        ? body.label.trim().slice(0, 64)
        : path.basename(rawPath) || rawPath;

    const defaultCategory = ALLOWED_CATEGORIES.includes(body.defaultCategory)
      ? (body.defaultCategory as MediaCategory)
      : 'Film';

    const visibility: PrivacyVisibility =
      body.visibility === 'localhost' || body.visibility === 'lan'
        ? body.visibility
        : 'external';

    const folders = readHostFolders();
    const requestedFolderKey = resolveCanonicalHostPathKey(rawPath);
    const existingDuplicateFolder = requestedFolderKey
      ? folders.find((f) => resolveCanonicalHostPathKey(f.path) === requestedFolderKey)
      : undefined;
    if (existingDuplicateFolder) {
      let addedCount = 0;
      let updatedFolder = existingDuplicateFolder;
      if (existingDuplicateFolder.existsOnHost) {
        const syncResult = await syncHostFoldersInternal(existingDuplicateFolder.id);
        addedCount = syncResult.addedCount;
        updatedFolder =
          syncResult.folders.find((f) => f.id === existingDuplicateFolder.id) ||
          existingDuplicateFolder;
      }
      res.status(200).json({ folder: updatedFolder, addedCount });
      return;
    }

    const newFolder: HostFolderEntry = {
      id: `folder-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      path: rawPath,
      label,
      defaultCategory,
      visibility,
      addedAt: new Date().toISOString(),
      lastScanCount: 0,
      existsOnHost: fs.existsSync(rawPath),
    };
    folders.push(newFolder);
    writeHostFolders(folders);

    let addedCount = 0;
    let updatedFolder = newFolder;
    if (newFolder.existsOnHost) {
      const syncResult = await syncHostFoldersInternal(newFolder.id);
      addedCount = syncResult.addedCount;
      updatedFolder = syncResult.folders.find((f) => f.id === newFolder.id) || newFolder;
    }

    res.status(201).json({ folder: updatedFolder, addedCount });
  });

  app.post('/api/host/folders/:id/scan', requireAdmin, async (req, res) => {
    const id = String(req.params.id || '');
    const folders = readHostFolders();
    const idx = folders.findIndex((f) => f.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Dossier non enregistré.' });
      return;
    }

    const folder = folders[idx];
    const resolvedDir = path.resolve(folder.path);
    if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
      res.status(400).json({
        error:
          'Ce chemin n’est pas présent sur la machine d’exécution actuelle. Il reste enregistré dans votre profil Hôte.',
      });
      return;
    }

    const result = await syncHostFoldersInternal(id);
    const updatedFolder = result.folders.find((f) => f.id === id) || folders[idx];

    res.json({
      addedCount: result.addedCount,
      removedCount: result.removedCount,
      updatedCount: result.updatedCount,
      items: result.items,
      folder: updatedFolder,
      version: catalogRevision,
    });
  });

  app.get('/api/host/sync/status', requireAdmin, (_req, res) => {
    res.json({
      running: activeHostSyncCount > 0,
      pendingCount: pendingHostSyncItems,
    });
  });

  // Global Host Sync endpoint (scans all folders recursively, prunes dead paths, enriches IMDb/TVMaze artwork)
  app.post('/api/host/sync', requireAdmin, async (_req, res) => {
    const result = await syncHostFoldersInternal();
    const latest = readSettings();
    latest.systemSchedules.catalogSyncSchedule = {
      ...latest.systemSchedules.catalogSyncSchedule,
      lastRunAt: new Date().toISOString(),
      lastRunStatus: `Sync manuelle : +${result.addedCount} ajouté(s), ${result.updatedCount} mis à jour, -${result.removedCount} retiré(s) (${result.totalCount} média${result.totalCount > 1 ? 's' : ''})`,
    };
    writeSettings(latest);
    res.json({
      syncedFolders: result.syncedFolders,
      addedCount: result.addedCount,
      removedCount: result.removedCount,
      updatedCount: result.updatedCount,
      totalCount: result.totalCount,
      version: catalogRevision,
    });
  });

  app.patch('/api/host/folders/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const folders = readHostFolders();
    const idx = folders.findIndex((f) => f.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Dossier non enregistré.' });
      return;
    }

    const current = folders[idx];
    const body = req.body || {};
    const nextPath =
      typeof body.path === 'string' && body.path.trim()
        ? body.path.trim().slice(0, 260)
        : current.path;
    const nextLabel =
      typeof body.label === 'string' && body.label.trim()
        ? body.label.trim().slice(0, 64)
        : current.label;
    const nextCategory = ALLOWED_CATEGORIES.includes(body.defaultCategory)
      ? (body.defaultCategory as MediaCategory)
      : current.defaultCategory;
    const nextVisibility: PrivacyVisibility =
      body.visibility === 'localhost' || body.visibility === 'lan' || body.visibility === 'external'
        ? body.visibility
        : current.visibility;

    const updatedFolder: HostFolderEntry = {
      ...current,
      path: nextPath,
      label: nextLabel,
      defaultCategory: nextCategory,
      visibility: nextVisibility,
      existsOnHost: fs.existsSync(nextPath),
    };
    folders[idx] = updatedFolder;
    writeHostFolders(folders);

    if (nextLabel !== current.label) {
      const catalog = readCatalog();
      let changed = false;
      const nextCatalog = catalog.map((item) => {
        if (item.sourceFolderId === id) {
          changed = true;
          return { ...item, sourceLabel: nextLabel };
        }
        return item;
      });
      if (changed) writeCatalog(nextCatalog);
    }

    res.json({ folder: updatedFolder });
  });

  app.delete('/api/host/folders/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const folders = readHostFolders();
    writeHostFolders(folders.filter((f) => f.id !== id));
    res.json({ deletedId: id });
  });

  // Automatic External HTTPS Tunnel (cloudflared) & Tailscale Funnel
  app.get('/api/tunnel/status', (_req, res) => {
    const settings = readSettings();
    const tsInfo = detectTailscaleInfo();
    if (
      tsInfo.funnelUrl &&
      !getEffectiveTunnelToken() &&
      settings.externalMode !== 'reverse_proxy' &&
      (!settings.externalUrl ||
        settings.externalUrl.includes('trycloudflare.com') ||
        settings.externalMode === 'tailscale')
    ) {
      if (tunnelProcess && tunnelState.running) {
        stopAutoTunnel();
      }
      if (
        settings.externalUrl !== tsInfo.funnelUrl ||
        settings.externalMode !== 'tailscale' ||
        !settings.tlsEnabled
      ) {
        settings.externalUrl = tsInfo.funnelUrl;
        settings.externalMode = 'tailscale';
        settings.tlsEnabled = true;
        writeSettings(settings);
      }
    }
    tunnelState.installed = tsInfo.installed || Boolean(findCloudflaredBinary());
    const hasToken = Boolean(getEffectiveTunnelToken());
    tunnelState.hasToken = hasToken;
    tunnelState.mode = hasToken || settings.externalMode === 'tailscale' ? 'named' : 'quick';
    if (settings.externalMode === 'tailscale' || !hasToken) {
      tunnelState.engine = 'tailscale';
      const resolvedTailscaleUrl =
        tsInfo.funnelUrl ||
        (settings.externalUrl && !settings.externalUrl.includes('trycloudflare.com')
          ? settings.externalUrl
          : '');
      tunnelState.publicUrl = resolvedTailscaleUrl;
      tunnelState.running = Boolean(resolvedTailscaleUrl);
    } else if (hasToken) {
      tunnelState.engine = 'cloudflared';
      if (!tunnelState.publicUrl) {
        tunnelState.publicUrl = settings.externalUrl;
      }
    }
    res.json({
      ...tunnelState,
      tailscaleInstalled: tsInfo.installed,
      tailscaleFunnelUrl: tsInfo.funnelUrl,
    });
  });

  app.post('/api/tunnel/start', requireAdmin, async (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const publicUrl = typeof req.body?.publicUrl === 'string' ? req.body.publicUrl.trim() : '';
    const clearToken = req.body?.clearToken === true;

    if (clearToken) {
      const settings = readSettings();
      settings.tunnelToken = '';
      writeSettings(settings);
      stopAutoTunnel();
      const status = await startAutoTunnel();
      res.json(status);
      return;
    }

    if (rawToken && !CLOUDFLARE_TOKEN_REGEX.test(rawToken)) {
      res.status(400).json({ error: 'Format de token Cloudflare invalide.' });
      return;
    }

    if (rawToken && tunnelProcess && tunnelState.running) {
      stopAutoTunnel();
    }

    const status = await startAutoTunnel(rawToken || undefined, publicUrl || undefined);
    res.json(status);
  });

  app.post('/api/tunnel/stop', requireAdmin, (_req, res) => {
    const status = stopAutoTunnel();
    res.json(status);
  });

  app.post('/api/tunnel/tailscale-funnel', requireAdmin, (_req, res) => {
    const bin = findTailscaleBinary();
    if (!bin) {
      res.status(400).json({
        error:
          'Tailscale n’est pas encore installé sur ce PC. Téléchargez-le gratuitement sur tailscale.com/download puis connectez-vous.',
      });
      return;
    }

    const statusRes = spawnSync(bin, ['status', '--json'], {
      encoding: 'utf8',
      timeout: 4000,
    });
    if (statusRes.status !== 0 || !statusRes.stdout) {
      res.status(400).json({
        error: 'Tailscale est installé mais pas connecté. Ouvrez Tailscale et connectez-vous d’abord.',
      });
      return;
    }

    let dnsName = '';
    try {
      const parsed = JSON.parse(statusRes.stdout) as {
        BackendState?: string;
        Self?: { DNSName?: string };
      };
      if (parsed.BackendState !== 'Running') {
        res.status(400).json({
          error: 'Tailscale est en pause. Activez la connexion dans l’application Tailscale.',
        });
        return;
      }
      dnsName = (parsed.Self?.DNSName || '').trim().replace(/\.$/, '');
    } catch {
      res.status(500).json({ error: 'Impossible de lire le statut Tailscale.' });
      return;
    }

    if (!dnsName) {
      res.status(400).json({
        error: 'Nom DNS Tailscale (MagicDNS) introuvable. Activez MagicDNS dans la console Tailscale.',
      });
      return;
    }

    const funnelRes = spawnSync(bin, ['funnel', '--bg', String(PORT)], {
      encoding: 'utf8',
      timeout: 8000,
    });
    const combined = `${funnelRes.stdout || ''}\n${funnelRes.stderr || ''}`.trim();
    if (funnelRes.status !== 0) {
      const urlMatch = /https:\/\/login\.tailscale\.com\/[^\s]+/i.exec(combined);
      res.status(400).json({
        error: urlMatch
          ? `Autorisez Funnel une seule fois sur ce lien : ${urlMatch[0]}`
          : combined || 'Impossible d’activer Tailscale Funnel sur le port 3000.',
        consentUrl: urlMatch?.[0] || '',
      });
      return;
    }

    const publicUrl = `https://${dnsName}`;
    if (tunnelProcess && tunnelState.running) {
      stopAutoTunnel();
    }
    const settings = readSettings();
    settings.externalUrl = publicUrl;
    settings.externalMode = 'tailscale';
    settings.tlsEnabled = true;
    writeSettings(settings);

    res.json({
      ok: true,
      publicUrl,
    });
  });

  app.get('/api/admin/integrations/streambridge', requireAdmin, (req, res) => {
    const store = getStreamBridgeStore();
    const admin = getAuthenticatedUser(req);
    const allPlaylists = readJsonStore<StreamBridgePlaylist[]>(
      STREAMBRIDGE_PLAYLISTS_PATH,
      []
    );
    const syncState = readJsonStore<StreamBridgeSyncState>(STREAMBRIDGE_SYNC_STATE_PATH, {
      lastPlaylistSyncAt: null,
    });
    const catalogAudioItems = readCatalog().filter(
      (item) => item.category === 'Musique' && item.mediaKind === 'audio'
    );
    const settings = readSettings();
    const eligibleUsers = readUsers()
      .filter((user) => user.status === 'active' && !isUserAccessExpired(user))
      .map((user) => {
        const publicUser = toPublicUser(user);
        const canAccessMusic =
          hasClientPermission(publicUser, 'canAccessMusic') &&
          hasClientPermission(publicUser, 'canWatchMedia');
        const keyEntry = store.keys.find((entry) => entry.ownerUserId === user.id) || null;
        const userPlaylists = allPlaylists.filter((playlist) =>
          isMusicPlaylistOwnedBy(playlist, user.id, store.legacyOwnerUserId)
        );
        const userSync = getUserStreamBridgeSyncState(syncState, user.id, store.legacyOwnerUserId);
        return {
          id: user.id,
          username: user.username,
          displayName: user.displayName || user.username,
          role: user.role,
          canAccessMusic,
          hasKey: Boolean(keyEntry),
          createdAt: keyEntry?.createdAt || null,
          lastUsedAt: keyEntry?.lastUsedAt || null,
          musicTrackCount: canAccessMusic
            ? catalogAudioItems.filter((item) =>
                canUserAccessMediaItem(publicUser, item, settings)
              ).length
            : 0,
          sharedPlaylistCount: userPlaylists.length,
          pendingPlaylistSyncCount: userPlaylists.filter((playlist) =>
            isPlaylistPendingSync(playlist)
          ).length,
          lastPlaylistSyncAt: userSync.lastPlaylistSyncAt,
          lastPlaylistSyncSummary: userSync.lastPlaylistSyncSummary || null,
        };
      })
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
        if (a.hasKey !== b.hasKey) return a.hasKey ? -1 : 1;
        return a.displayName.localeCompare(b.displayName, 'fr', { sensitivity: 'base' });
      });

    const currentAdminEntry = admin?.id
      ? eligibleUsers.find((entry) => entry.id === admin.id) || null
      : null;
    const legacyFallback = store.keys[0]
      ? eligibleUsers.find((entry) => entry.id === store.keys[0].ownerUserId) || null
      : null;
    const primary = currentAdminEntry || legacyFallback;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: store.keys.length > 0,
      createdAt: primary?.createdAt || null,
      externalUrl: settings.externalUrl,
      musicTrackCount: catalogAudioItems.length,
      sharedPlaylistCount: primary?.sharedPlaylistCount || 0,
      pendingPlaylistSyncCount: primary?.pendingPlaylistSyncCount || 0,
      lastPlaylistSyncAt: primary?.lastPlaylistSyncAt || null,
      lastPlaylistSyncSummary: primary?.lastPlaylistSyncSummary || null,
      users: eligibleUsers,
    });
  });

  app.get('/api/admin/integrations/sysnest', requireAdmin, (_req, res) => {
    const config = getSysNestIntegrationConfig();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: Boolean(config),
      createdAt: config?.createdAt || null,
      allowedLibraryRootCount: readHostFolders().length + 1,
    });
  });

  app.post('/api/admin/integrations/sysnest/key', requireAdmin, (req, res) => {
    const admin = getAuthenticatedUser(req);
    if (!admin || admin.role !== 'admin' || admin.id === 'pin-admin') {
      res.status(403).json({ error: 'Compte administrateur requis pour connecter SysNest.' });
      return;
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const config: SysNestIntegrationConfig = {
      tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
      ownerUserId: admin.id,
      createdAt: Date.now(),
    };
    fs.writeFileSync(SYSNEST_CONFIG_PATH, JSON.stringify(config), {
      encoding: 'utf8',
      mode: 0o600,
    });
    res.status(201).json({ token, createdAt: config.createdAt });
  });

  app.delete('/api/admin/integrations/sysnest/key', requireAdmin, (_req, res) => {
    if (fs.existsSync(SYSNEST_CONFIG_PATH)) {
      fs.unlinkSync(SYSNEST_CONFIG_PATH);
    }
    res.json({ revoked: true });
  });

  app.post('/api/admin/integrations/streambridge/key', requireAdmin, (req, res) => {
    const admin = getAuthenticatedUser(req);
    if (!admin || admin.role !== 'admin' || admin.id === 'pin-admin') {
      res.status(403).json({ error: 'Compte administrateur requis pour connecter StreamBridge.' });
      return;
    }
    const requestedUserId =
      typeof req.body?.userId === 'string' && req.body.userId.trim()
        ? req.body.userId.trim()
        : admin.id;
    const targetUser = readUsers().find(
      (user) =>
        user.id === requestedUserId &&
        user.status === 'active' &&
        !isUserAccessExpired(user)
    );
    if (!targetUser) {
      res.status(404).json({ error: 'Utilisateur introuvable ou inactif.' });
      return;
    }
    const targetPublic = toPublicUser(targetUser);
    if (
      !hasClientPermission(targetPublic, 'canAccessMusic') ||
      !hasClientPermission(targetPublic, 'canWatchMedia')
    ) {
      res.status(403).json({
        error: 'Activez d’abord l’accès à la Musique pour cet utilisateur avant de créer sa clé.',
      });
      return;
    }
    const token = generateStreamBridgeToken();
    const now = Date.now();
    const currentStore = getStreamBridgeStore();
    const nextStore = upsertStreamBridgeKey(
      currentStore,
      targetUser.id,
      hashStreamBridgeToken(token),
      now
    );
    saveStreamBridgeStore(nextStore);
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      token,
      createdAt: now,
      userId: targetUser.id,
      username: targetUser.username,
      displayName: targetUser.displayName || targetUser.username,
    });
  });

  app.delete('/api/admin/integrations/streambridge/key', requireAdmin, (req, res) => {
    const admin = getAuthenticatedUser(req);
    const queryUserId =
      typeof req.query?.userId === 'string' && req.query.userId.trim()
        ? req.query.userId.trim()
        : '';
    const bodyUserId =
      typeof req.body?.userId === 'string' && req.body.userId.trim()
        ? req.body.userId.trim()
        : '';
    const targetUserId = queryUserId || bodyUserId || admin?.id || '';
    const currentStore = getStreamBridgeStore();
    const { store: nextStore, revoked } = revokeStreamBridgeKeyForUser(
      currentStore,
      targetUserId
    );
    if (revoked) {
      saveStreamBridgeStore(nextStore);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ revoked, userId: targetUserId });
  });

  app.get('/api/integrations/streambridge/catalog', (req, res) => {
    const auth = resolveStreamBridgeAuthenticatedOwner(req);
    if (!auth) {
      res.status(401).json({ error: 'Clé StreamBridge invalide, révoquée ou accès musique désactivé.' });
      return;
    }
    touchStreamBridgeKeyLastUsed(auth.owner.id, Date.now());
    const settings = readSettings();
    const hostFolders = readHostFolders();
    const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
    const catalog = readCatalog()
      .filter(
        (item) =>
          item.category === 'Musique' &&
          item.mediaKind === 'audio' &&
          canUserAccessMediaItem(auth.caller, item, settings)
      )
      .map((item) => {
        const directGenre = sanitizeMusicGenreLabel(decodeId3Genre(item.genre), item);
        let embeddedFallbackGenre = '';
        if (!directGenre) {
          const resolvedFile = resolveMediaFilePath(item, hostFolders);
          if (resolvedFile) {
            try {
              const stat = fs.statSync(resolvedFile);
              if (stat.isFile()) {
                const stamp = `${resolvedFile}:${stat.size}:${Math.round(stat.mtimeMs)}`;
                const cached = streamBridgeGenreFallbackCache.get(item.id);
                if (cached && cached.stamp === stamp) {
                  embeddedFallbackGenre = cached.genre;
                } else {
                  const embedded = readEmbeddedAudioTags(resolvedFile);
                  embeddedFallbackGenre = sanitizeMusicGenreLabel(
                    decodeId3Genre(embedded?.genre),
                    {
                      sourceLabel: item.sourceLabel,
                      artistName: embedded?.artistName || item.artistName,
                      collectionName: embedded?.albumName || item.collectionName,
                    }
                  );
                  if (streamBridgeGenreFallbackCache.size > 5000) {
                    streamBridgeGenreFallbackCache.clear();
                  }
                  streamBridgeGenreFallbackCache.set(item.id, {
                    stamp,
                    genre: embeddedFallbackGenre,
                  });
                }
              }
            } catch {
              // Ignore unreadable file during catalog export
            }
          }
        }
        const dirGenre =
          !directGenre && !embeddedFallbackGenre && item.sourcePath
            ? sanitizeMusicGenreLabel(
                extractDirectoryMediaContext({
                  sourcePath: item.sourcePath,
                  sourceLabel: item.sourceLabel,
                  title: item.title,
                  seriesName: item.seriesName,
                  filename: item.filename,
                  mediaKind: 'audio',
                }).genre,
                item
              )
            : '';
        const cleanGenre = directGenre || embeddedFallbackGenre || dirGenre || '';
        return {
          id: item.id,
          title: item.title,
          artist: item.artistName || item.actors?.[0] || '',
          album: item.collectionName || '',
          duration: item.durationSec,
          genre: cleanGenre,
          bitrateKbps: item.bitrateKbps,
          year: item.yearVerified && item.year ? item.year : undefined,
          artworkUrl: item.posterUrl || undefined,
          streamPath: `/api/integrations/streambridge/stream/${encodeURIComponent(item.id)}`,
        };
      })
      .sort((a, b) => collator.compare(a.title, b.title) || collator.compare(a.artist, b.artist));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ serverName: settings.serverName, tracks: catalog });
  });

  app.all('/api/integrations/streambridge/stream/:id', (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).end();
      return;
    }
    const auth = resolveStreamBridgeAuthenticatedOwner(req);
    if (!auth) {
      res.status(401).json({ error: 'Clé StreamBridge invalide, révoquée ou accès musique désactivé.' });
      return;
    }
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(id)) {
      res.status(404).end();
      return;
    }
    const item = readCatalog().find(
      (entry) =>
        entry.id === id &&
        entry.category === 'Musique' &&
        entry.mediaKind === 'audio' &&
        canUserAccessMediaItem(auth.caller, entry, readSettings())
    );
    if (!item) {
      res.status(404).end();
      return;
    }
    const filePath = resolveMediaFilePath(item, readHostFolders());
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }

    activeStreamsCount += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      activeStreamsCount = Math.max(0, activeStreamsCount - 1);
    };
    res.on('close', release);
    res.on('finish', release);
    streamRangeFile(filePath, req, res);
  });

  const parseIncomingStreamBridgeTracks = (
    rawTracks: unknown
  ): IncomingStreamBridgeTrackRef[] | undefined => {
    if (!Array.isArray(rawTracks)) return undefined;
    const refs: IncomingStreamBridgeTrackRef[] = [];
    for (const entry of rawTracks.slice(0, 10000)) {
      if (!entry || typeof entry !== 'object') {
        refs.push({});
        continue;
      }
      const record = entry as Record<string, unknown>;
      refs.push({
        ...(typeof record.id === 'string' && record.id.length <= 180 ? { id: record.id } : {}),
        ...(typeof record.title === 'string' && record.title.length <= 300
          ? { title: record.title }
          : {}),
        ...(typeof record.artist === 'string' && record.artist.length <= 240
          ? { artist: record.artist }
          : {}),
        ...(typeof record.album === 'string' && record.album.length <= 240
          ? { album: record.album }
          : {}),
      });
    }
    return refs;
  };

  const formatUserPlaylistResponse = (
    playlist: StreamBridgePlaylist,
    visibleTrackIds: Set<string>
  ) => {
    const playableTrackIds = playlist.trackIds.filter((id) => visibleTrackIds.has(id));
    const { ownerUserId: _ownerUserId, ...rest } = playlist;
    return {
      ...rest,
      playableTrackIds,
      unavailableTrackCount: Math.max(0, playlist.trackIds.length - playableTrackIds.length),
      pendingSync: isPlaylistPendingSync(playlist),
    };
  };

  const handleStreamBridgePlaylistSync = (req: Request, res: Response): void => {
    const auth = resolveStreamBridgeAuthenticatedOwner(req);
    if (!auth) {
      res.status(401).json({ error: 'Clé StreamBridge invalide, révoquée ou accès musique désactivé.' });
      return;
    }
    const { owner, caller, legacyOwnerUserId } = auth;
    const incomingRaw = req.body?.playlists;
    if (!Array.isArray(incomingRaw) || incomingRaw.length > 500) {
      res.status(400).json({ error: 'La liste de playlists est invalide.' });
      return;
    }

    const incomingPlaylists: IncomingStreamBridgePlaylist[] = [];
    for (const raw of incomingRaw) {
      if (
        !raw ||
        typeof raw.id !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,120}$/.test(raw.id) ||
        typeof raw.name !== 'string' ||
        !raw.name.trim() ||
        raw.name.length > 120 ||
        typeof raw.description !== 'string' ||
        raw.description.length > 500 ||
        !Array.isArray(raw.trackIds) ||
        raw.trackIds.length > 10000 ||
        raw.trackIds.some((id: unknown) => typeof id !== 'string' || id.length > 180)
      ) {
        res.status(400).json({ error: 'Une playlist contient des données invalides.' });
        return;
      }
      incomingPlaylists.push({
        id: raw.id,
        name: raw.name,
        description: raw.description,
        trackIds: raw.trackIds,
        ...(typeof raw.createdAt === 'number' ? { createdAt: raw.createdAt } : {}),
        ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
        ...(typeof raw.artworkUrl === 'string' ? { artworkUrl: raw.artworkUrl } : {}),
        ...(Array.isArray(raw.tracks)
          ? { tracks: parseIncomingStreamBridgeTracks(raw.tracks) }
          : {}),
      });
    }

    const deletedRaw = req.body?.deletedPlaylistIds;
    const incomingDeletedIds: IncomingPlaylistDeletion[] = [];
    if (deletedRaw !== undefined) {
      if (!Array.isArray(deletedRaw) || deletedRaw.length > 500) {
        res.status(400).json({ error: 'La liste des playlists supprimées est invalide.' });
        return;
      }
      for (const entry of deletedRaw) {
        if (typeof entry === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(entry)) {
          incomingDeletedIds.push({ id: entry });
        } else if (
          entry &&
          typeof entry === 'object' &&
          typeof (entry as Record<string, unknown>).id === 'string' &&
          /^[a-zA-Z0-9_-]{1,120}$/.test((entry as Record<string, unknown>).id as string)
        ) {
          const rec = entry as Record<string, unknown>;
          incomingDeletedIds.push({
            id: rec.id as string,
            ...(typeof rec.deletedAt === 'number' ? { deletedAt: rec.deletedAt } : {}),
          });
        } else {
          res.status(400).json({ error: 'Un identifiant de playlist supprimée est invalide.' });
          return;
        }
      }
    }

    const settings = readSettings();
    const catalogTracks = readCatalog()
      .filter(
        (item) =>
          item.category === 'Musique' &&
          item.mediaKind === 'audio' &&
          canUserAccessMediaItem(caller, item, settings)
      )
      .map((item) => ({
        id: item.id,
        title: item.title,
        artistName: item.artistName || item.actors?.[0] || '',
        collectionName: item.collectionName || '',
      }));

    const now = Date.now();
    const existingPlaylists = readJsonStore<StreamBridgePlaylist[]>(
      STREAMBRIDGE_PLAYLISTS_PATH,
      []
    );
    const existingTombstones = readJsonStore<MusicPlaylistTombstone[]>(
      STREAMBRIDGE_PLAYLIST_TOMBSTONES_PATH,
      []
    );

    const merged = mergeStreamBridgePlaylists({
      existingPlaylists,
      existingTombstones,
      incomingPlaylists,
      incomingDeletedIds,
      ownerUserId: owner.id,
      legacyOwnerUserId,
      catalogTracks,
      now,
    });
    if (!merged.ok) {
      res.status(merged.status).json({ error: merged.error });
      return;
    }

    touchStreamBridgeKeyLastUsed(owner.id, now);
    writeJsonStoreAtomic(STREAMBRIDGE_PLAYLISTS_PATH, merged.playlists);
    writeJsonStoreAtomic(STREAMBRIDGE_PLAYLIST_TOMBSTONES_PATH, merged.tombstones);
    const prevSyncState = readJsonStore<StreamBridgeSyncState>(STREAMBRIDGE_SYNC_STATE_PATH, {
      lastPlaylistSyncAt: null,
    });
    writeJsonStoreAtomic(
      STREAMBRIDGE_SYNC_STATE_PATH,
      setUserStreamBridgeSyncState(
        prevSyncState,
        owner.id,
        {
          lastPlaylistSyncAt: now,
          lastPlaylistSyncSummary: merged.summary,
        },
        legacyOwnerUserId
      )
    );

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      playlists: merged.ownerPlaylists.map(({ ownerUserId: _ownerUserId, ...playlist }) => playlist),
      deletedPlaylistIds: merged.deletedPlaylistIds,
      serverTime: now,
      syncedAt: now,
      summary: merged.summary,
    });
  };

  app.get('/api/integrations/streambridge/playlists', (req, res) => {
    const auth = resolveStreamBridgeAuthenticatedOwner(req);
    if (!auth) {
      res.status(401).json({ error: 'Clé StreamBridge invalide, révoquée ou accès musique désactivé.' });
      return;
    }
    const { owner, legacyOwnerUserId } = auth;
    const now = Date.now();
    touchStreamBridgeKeyLastUsed(owner.id, now);
    const current = readJsonStore<StreamBridgePlaylist[]>(STREAMBRIDGE_PLAYLISTS_PATH, []);
    let changed = false;
    const updatedPlaylists = current.map((playlist) => {
      if (
        isMusicPlaylistOwnedBy(playlist, owner.id, legacyOwnerUserId) &&
        isPlaylistPendingSync(playlist)
      ) {
        changed = true;
        return {
          ...playlist,
          ownerUserId: playlist.ownerUserId || owner.id,
          lastSyncedAt: now,
        };
      }
      return playlist;
    });
    if (changed) {
      writeJsonStoreAtomic(STREAMBRIDGE_PLAYLISTS_PATH, updatedPlaylists);
    }

    const tombstones = prunePlaylistTombstones(
      readJsonStore<MusicPlaylistTombstone[]>(STREAMBRIDGE_PLAYLIST_TOMBSTONES_PATH, []),
      now
    );
    const deletedPlaylistIds = tombstones
      .filter((entry) => entry.ownerUserId === owner.id && entry.source === 'playon')
      .map((entry) => entry.id);

    const prevSyncState = readJsonStore<StreamBridgeSyncState>(STREAMBRIDGE_SYNC_STATE_PATH, {
      lastPlaylistSyncAt: null,
    });
    writeJsonStoreAtomic(
      STREAMBRIDGE_SYNC_STATE_PATH,
      setUserStreamBridgeSyncState(
        prevSyncState,
        owner.id,
        { lastPlaylistSyncAt: now },
        legacyOwnerUserId
      )
    );

    const playlists = updatedPlaylists
      .filter((playlist) =>
        isMusicPlaylistOwnedBy(playlist, owner.id, legacyOwnerUserId)
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(({ ownerUserId: _ownerUserId, ...playlist }) => playlist);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      playlists,
      deletedPlaylistIds,
      serverTime: now,
      syncedAt: now,
    });
  });

  app.get('/api/music/playlists', (req, res) => {
    const user = getAuthenticatedUser(req);
    if (
      !user ||
      !hasClientPermission(user, 'canAccessMusic') ||
      !hasClientPermission(user, 'canWatchMedia')
    ) {
      res.status(403).json({ error: 'L’accès à la musique est désactivé pour ce compte.' });
      return;
    }
    const settings = readSettings();
    const visibleTrackIds = new Set(
      readCatalog()
        .filter(
          (item) =>
            item.mediaKind === 'audio' &&
            item.category === 'Musique' &&
            canUserAccessMediaItem(user, item, settings)
        )
        .map((item) => item.id)
    );
    const legacyOwnerId = getStreamBridgeLegacyOwnerId();
    const playlists = filterMusicPlaylistsByOwner(
      readJsonStore<StreamBridgePlaylist[]>(STREAMBRIDGE_PLAYLISTS_PATH, []),
      user.id,
      legacyOwnerId
    )
      .map((playlist) => formatUserPlaylistResponse(playlist, visibleTrackIds))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const syncState = readJsonStore<StreamBridgeSyncState>(STREAMBRIDGE_SYNC_STATE_PATH, {
      lastPlaylistSyncAt: null,
    });
    const userSync = getUserStreamBridgeSyncState(syncState, user.id, legacyOwnerId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      playlists,
      lastStreamBridgeSyncAt: userSync.lastPlaylistSyncAt,
      pendingSyncCount: playlists.filter((playlist) => playlist.pendingSync).length,
    });
  });

  app.put('/api/music/playlists', (req, res) => {
    const user = getAuthenticatedUser(req);
    if (
      !hasClientPermission(user, 'canAccessMusic') ||
      !hasClientPermission(user, 'canWatchMedia')
    ) {
      res.status(403).json({ error: 'L’accès à la musique est désactivé pour ce compte.' });
      return;
    }
    if (!user) {
      res.status(401).json({ error: 'Connectez-vous pour enregistrer une playlist privée.' });
      return;
    }
    const raw = req.body?.playlist;
    if (
      !raw ||
      typeof raw.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,120}$/.test(raw.id) ||
      typeof raw.name !== 'string' ||
      !raw.name.trim() ||
      raw.name.length > 120 ||
      typeof raw.description !== 'string' ||
      raw.description.length > 500 ||
      !Array.isArray(raw.trackIds) ||
      raw.trackIds.length > 10000 ||
      raw.trackIds.some((id: unknown) => typeof id !== 'string' || id.length > 180)
    ) {
      res.status(400).json({ error: 'La playlist contient des données invalides.' });
      return;
    }

    const now = Date.now();
    const current = readJsonStore<StreamBridgePlaylist[]>(STREAMBRIDGE_PLAYLISTS_PATH, []);
    const legacyOwnerId = getStreamBridgeLegacyOwnerId();
    const existingId = current.find((playlist) => playlist.id === raw.id);
    const previous = current.find(
      (playlist) =>
        playlist.id === raw.id &&
        isMusicPlaylistOwnedBy(playlist, user.id, legacyOwnerId)
    );
    if (existingId && !previous) {
      res.status(409).json({ error: 'Cet identifiant de playlist est déjà utilisé.' });
      return;
    }

    const settings = readSettings();
    const visibleTrackIds = new Set(
      readCatalog()
        .filter(
          (item) =>
            item.mediaKind === 'audio' &&
            item.category === 'Musique' &&
            canUserAccessMediaItem(user, item, settings)
        )
        .map((item) => item.id)
    );
    const previousTrackIds = new Set(previous?.trackIds || []);
    const trackIds = [...new Set<string>(raw.trackIds)];
    if (trackIds.some((id) => !visibleTrackIds.has(id) && !previousTrackIds.has(id))) {
      res.status(400).json({ error: 'La playlist contient un morceau indisponible.' });
      return;
    }

    const preservedArtworkUrl =
      typeof raw.artworkUrl === 'string' && raw.artworkUrl.startsWith('https://')
        ? raw.artworkUrl.slice(0, 2048)
        : raw.artworkUrl === undefined && previous?.artworkUrl
          ? previous.artworkUrl
          : undefined;

    const playlist: StreamBridgePlaylist = {
      id: raw.id,
      ownerUserId: user.id,
      name: raw.name.trim(),
      description: raw.description.trim(),
      trackIds,
      createdAt: previous?.createdAt || now,
      updatedAt: now,
      ...(preservedArtworkUrl ? { artworkUrl: preservedArtworkUrl } : {}),
      source: 'playon',
      lastSyncedAt: previous?.lastSyncedAt ?? null,
    };
    const playlists = [
      playlist,
      ...current.filter((entry) => entry !== existingId),
    ].sort((a, b) => b.updatedAt - a.updatedAt);
    const sharedTrackCount = playlists.reduce(
      (total, entry) => total + entry.trackIds.length,
      0
    );
    if (playlists.length > 500 || sharedTrackCount > 100000) {
      res.status(413).json({ error: 'Le volume des playlists partagées dépasse la limite autorisée.' });
      return;
    }
    writeJsonStoreAtomic(STREAMBRIDGE_PLAYLISTS_PATH, playlists);

    // Clear any prior tombstone if user intentionally recreated the same playlist ID
    const tombstones = readJsonStore<MusicPlaylistTombstone[]>(
      STREAMBRIDGE_PLAYLIST_TOMBSTONES_PATH,
      []
    );
    const filteredTombstones = tombstones.filter(
      (entry) => !(entry.id === raw.id && entry.ownerUserId === user.id)
    );
    if (filteredTombstones.length !== tombstones.length) {
      writeJsonStoreAtomic(STREAMBRIDGE_PLAYLIST_TOMBSTONES_PATH, filteredTombstones);
    }

    res.json({ playlist: formatUserPlaylistResponse(playlist, visibleTrackIds) });
  });

  app.delete('/api/music/playlists/:id', (req, res) => {
    const user = getAuthenticatedUser(req);
    if (
      !hasClientPermission(user, 'canAccessMusic') ||
      !hasClientPermission(user, 'canWatchMedia')
    ) {
      res.status(403).json({ error: 'L’accès à la musique est désactivé pour ce compte.' });
      return;
    }
    if (!user) {
      res.status(401).json({ error: 'Connectez-vous pour gérer vos playlists privées.' });
      return;
    }
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant de playlist invalide.' });
      return;
    }
    const current = readJsonStore<StreamBridgePlaylist[]>(STREAMBRIDGE_PLAYLISTS_PATH, []);
    const legacyOwnerId = getStreamBridgeLegacyOwnerId();
    const playlists = current.filter(
      (playlist) =>
        playlist.id !== id ||
        !isMusicPlaylistOwnedBy(playlist, user.id, legacyOwnerId)
    );
    const deleted = playlists.length !== current.length;
    if (deleted) {
      writeJsonStoreAtomic(STREAMBRIDGE_PLAYLISTS_PATH, playlists);
      const tombstones = readJsonStore<MusicPlaylistTombstone[]>(
        STREAMBRIDGE_PLAYLIST_TOMBSTONES_PATH,
        []
      );
      writeJsonStoreAtomic(
        STREAMBRIDGE_PLAYLIST_TOMBSTONES_PATH,
        recordPlaylistTombstone(tombstones, id, user.id, 'playon', Date.now())
      );
    }
    res.json({ deleted });
  });

  app.put('/api/integrations/streambridge/playlists', handleStreamBridgePlaylistSync);
  app.post('/api/integrations/streambridge/playlists/sync', handleStreamBridgePlaylistSync);

  app.delete('/api/integrations/streambridge/playlists/:id', (req, res) => {
    const auth = resolveStreamBridgeAuthenticatedOwner(req);
    if (!auth) {
      res.status(401).json({ error: 'Clé StreamBridge invalide, révoquée ou accès musique désactivé.' });
      return;
    }
    const { owner } = auth;
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant de playlist invalide.' });
      return;
    }
    const now = Date.now();
    touchStreamBridgeKeyLastUsed(owner.id, now);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      deleted: false,
      preserved: true,
      deletedAt: null,
      message:
        'Les playlists sont conservées sur PlayOn. Supprimez la playlist depuis PlayOn si vous souhaitez la retirer définitivement.',
    });
  });

  // Network discovery & external configuration
  app.get('/api/network', (req, res) => {
    setNoStoreAuthHeaders(res);
    const settings = readSettings();
    const tsInfo =
      !getEffectiveTunnelToken() &&
      (settings.externalMode === 'tailscale' ||
        !settings.externalUrl ||
        settings.externalUrl.includes('trycloudflare.com'))
        ? detectTailscaleInfo()
        : { installed: false, funnelUrl: '' };
    if (tsInfo.funnelUrl && settings.externalMode !== 'reverse_proxy') {
      if (
        settings.externalUrl !== tsInfo.funnelUrl ||
        settings.externalMode !== 'tailscale' ||
        !settings.tlsEnabled
      ) {
        settings.externalUrl = tsInfo.funnelUrl;
        settings.externalMode = 'tailscale';
        settings.tlsEnabled = true;
        writeSettings(settings);
      }
      if (tunnelProcess && tunnelState.running) {
        stopAutoTunnel();
      }
    }
    const user = getAuthenticatedUser(req);
    const isAdminUser = user?.role === 'admin';
    const status: NetworkStatus = {
      localhostUrl: `http://localhost:${PORT}`,
      lanUrls: getLanUrls(PORT),
      port: PORT,
      externalUrl: settings.externalUrl,
      externalMode:
        !isAdminUser && settings.externalMode === 'reverse_proxy'
          ? 'none'
          : settings.externalMode,
      tlsEnabled: settings.tlsEnabled,
      serverName: settings.serverName,
      hostOs: detectHostOs(),
      activeStreams: activeStreamsCount,
    };
    res.json(status);
  });

  app.post('/api/network', requireAdmin, (req, res) => {
    const settings = readSettings();
    const body = req.body || {};

    if (typeof body.serverName === 'string' && body.serverName.trim()) {
      settings.serverName = body.serverName.trim().slice(0, 48);
    }
    if (typeof body.externalUrl === 'string') {
      const externalUrl = sanitizeSafeExternalUrl(body.externalUrl);
      if (body.externalUrl.trim() && !externalUrl) {
        res.status(400).json({ error: 'L’adresse externe doit être une URL HTTPS valide.' });
        return;
      }
      settings.externalUrl = externalUrl;
    }
    if (
      body.externalMode === 'none' ||
      body.externalMode === 'auto_tunnel' ||
      body.externalMode === 'reverse_proxy' ||
      body.externalMode === 'wireguard' ||
      body.externalMode === 'tailscale'
    ) {
      settings.externalMode = body.externalMode;
    }
    if (typeof body.tlsEnabled === 'boolean') {
      settings.tlsEnabled = body.tlsEnabled;
    }

    if (
      settings.externalMode === 'tailscale' ||
      settings.externalMode === 'reverse_proxy' ||
      settings.externalMode === 'wireguard' ||
      settings.externalMode === 'none'
    ) {
      if (tunnelProcess && tunnelState.running) {
        stopAutoTunnel();
      }
      if (settings.externalMode === 'tailscale' && settings.externalUrl) {
        tunnelState.publicUrl = settings.externalUrl;
      }
    }

    writeSettings(settings);
    res.json({
      localhostUrl: `http://localhost:${PORT}`,
      lanUrls: getLanUrls(PORT),
      port: PORT,
      externalUrl: settings.externalUrl,
      externalMode: settings.externalMode,
      tlsEnabled: settings.tlsEnabled,
      serverName: settings.serverName,
      hostOs: detectHostOs(),
      activeStreams: activeStreamsCount,
    } satisfies NetworkStatus);
  });

  // Privacy configuration
  app.get('/api/privacy', (_req, res) => {
    const settings = readSettings();
    const payload: PrivacyConfig = {
      zeroTelemetry: settings.privacy.zeroTelemetry,
      disableHistory: settings.privacy.disableHistory,
      stripExifMetadata: settings.privacy.stripExifMetadata,
      pinEnabled: hasAnyAdminConfigured(settings),
      hasPinConfigured: Boolean(
        settings.privacy.pinHash || process.env.PLAYON_ADMIN_PIN || process.env.LIBRESTREAM_ADMIN_PIN
      ),
      allowExternalAccess: settings.privacy.allowExternalAccess,
      requireAuthForMedia: settings.privacy.requireAuthForMedia,
      allowSelfRegistration: settings.privacy.allowSelfRegistration,
      requireInviteCode: Boolean(settings.privacy.requireInviteCode),
      allowOfflineDownloads: Boolean(settings.privacy.allowOfflineDownloads),
    };
    res.json(payload);
  });

  app.post('/api/privacy', requireAdmin, (req, res) => {
    const settings = readSettings();
    const body = req.body || {};

    if (typeof body.zeroTelemetry === 'boolean') {
      settings.privacy.zeroTelemetry = body.zeroTelemetry;
    }
    if (typeof body.disableHistory === 'boolean') {
      settings.privacy.disableHistory = body.disableHistory;
    }
    if (typeof body.stripExifMetadata === 'boolean') {
      settings.privacy.stripExifMetadata = body.stripExifMetadata;
    }
    if (typeof body.allowExternalAccess === 'boolean') {
      settings.privacy.allowExternalAccess = body.allowExternalAccess;
    }
    if (typeof body.requireAuthForMedia === 'boolean') {
      settings.privacy.requireAuthForMedia = body.requireAuthForMedia;
    }
    if (typeof body.allowSelfRegistration === 'boolean') {
      settings.privacy.allowSelfRegistration = body.allowSelfRegistration;
    }
    if (typeof body.requireInviteCode === 'boolean') {
      settings.privacy.requireInviteCode = body.requireInviteCode;
    }
    if (typeof body.allowOfflineDownloads === 'boolean') {
      settings.privacy.allowOfflineDownloads = body.allowOfflineDownloads;
    }

    let issuedToken: string | undefined;
    if (typeof body.newPin === 'string' && body.newPin.trim().length >= 4) {
      const { salt, hash } = hashSecret(body.newPin.trim().slice(0, 32));
      settings.privacy.pinSalt = salt;
      settings.privacy.pinHash = hash;
      settings.privacy.pinEnabled = true;
      issuedToken = createUserToken({ id: 'pin-admin', role: 'admin', username: 'admin' });
    } else if (body.pinEnabled === false) {
      settings.privacy.pinEnabled = false;
    }

    writeSettings(settings);
    const payload: PrivacyConfig = {
      zeroTelemetry: settings.privacy.zeroTelemetry,
      disableHistory: settings.privacy.disableHistory,
      stripExifMetadata: settings.privacy.stripExifMetadata,
      pinEnabled: hasAnyAdminConfigured(settings),
      hasPinConfigured: Boolean(
        settings.privacy.pinHash || process.env.PLAYON_ADMIN_PIN || process.env.LIBRESTREAM_ADMIN_PIN
      ),
      allowExternalAccess: settings.privacy.allowExternalAccess,
      requireAuthForMedia: settings.privacy.requireAuthForMedia,
      allowSelfRegistration: settings.privacy.allowSelfRegistration,
      requireInviteCode: Boolean(settings.privacy.requireInviteCode),
      allowOfflineDownloads: Boolean(settings.privacy.allowOfflineDownloads),
    };
    res.json({ privacy: payload, token: issuedToken });
  });

  // Real-time Cast & Fire TV Stick Pairing
  app.get('/api/cast/dlna/devices', requireMediaViewer, async (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    try {
      const devices = await discoverDlnaRenderers();
      const clientIp = extractClientIp(req);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ devices, isRemoteClient: isRemoteClientIp(clientIp) });
    } catch (error) {
      res.status(503).json({
        error:
          error instanceof Error
            ? error.message
            : 'Impossible de rechercher les téléviseurs du réseau local.',
      });
    }
  });

  app.post('/api/cast/dlna/probe', requireMediaViewer, async (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    const rawHost = typeof req.body?.host === 'string' ? req.body.host : '';
    try {
      const result = await probeDlnaHostWithDiagnostics(rawHost, {
        clientIp: extractClientIp(req),
        hostLanIps: getPrivateIpv4Interfaces(),
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        devices: result.devices,
        ...(result.diagnosticCode ? { diagnosticCode: result.diagnosticCode } : {}),
        ...(result.diagnosticMessage ? { diagnosticMessage: result.diagnosticMessage } : {}),
      });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Adresse IP du téléviseur invalide.',
      });
    }
  });

  app.get('/api/cast/dlna/active', requireMediaViewer, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    pruneExpiredDlnaSessions();
    const sessions = Array.from(activeDlnaSessions.values())
      .filter((record) => canUserAccessDlnaSession(user, record))
      .map((record) => {
        const renderer = getDlnaRendererInfo(record.deviceId);
        return {
          deviceId: record.deviceId,
          deviceName: renderer?.name || record.deviceName,
          protocol: renderer?.protocol || record.protocol,
          mediaId: record.mediaId,
          title: record.title,
          subtitle: record.subtitle,
          coverUrl: record.coverUrl,
          status: record.status,
          positionSec: record.positionSec,
          durationSec: record.durationSec,
          autoAdvance: record.autoAdvance,
          queueMediaIds: record.queueMediaIds,
          ownerUserId: record.userId,
          profileId: sanitizeProgressProfileId(record.profileId),
          connectedAt: record.startedAt,
          updatedAt: record.updatedAt,
        };
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
    res.json({ sessions });
  });

  app.patch('/api/cast/dlna/active/:deviceId', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    const deviceId = typeof req.params?.deviceId === 'string' ? req.params.deviceId : '';
    const record = activeDlnaSessions.get(deviceId);
    if (!/^[a-f0-9]{24}$/.test(deviceId) || !record || !canUserAccessDlnaSession(user, record)) {
      res.status(404).json({ error: 'Session DLNA active introuvable.' });
      return;
    }
    if (typeof req.body?.autoAdvance === 'boolean') {
      record.autoAdvance = req.body.autoAdvance;
    }
    if (Array.isArray(req.body?.queueMediaIds)) {
      record.queueMediaIds = req.body.queueMediaIds.filter(
        (id: unknown): id is string =>
          typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)
      );
    }
    if (typeof req.body?.positionSec === 'number' && Number.isFinite(req.body.positionSec)) {
      record.positionSec = Math.max(0, req.body.positionSec);
      record.maxObservedPosSec = Math.max(record.maxObservedPosSec || 0, record.positionSec);
    }
    if (typeof req.body?.profileId === 'string') {
      record.profileId = sanitizeProgressProfileId(req.body.profileId);
    }
    record.updatedAt = Date.now();
    persistActiveDlnaSessions();
    res.json({ ok: true, session: record });
  });

  app.post('/api/cast/dlna/play', requireMediaViewer, async (req, res) => {
    const user = getAuthenticatedUser(req);
    if (
      !hasClientPermission(user, 'canCastTv') ||
      !hasClientPermission(user, 'canWatchMedia')
    ) {
      res.status(403).json({ error: 'La diffusion ou la lecture est désactivée pour ce compte.' });
      return;
    }
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : '';
    const mediaId = typeof req.body?.mediaId === 'string' ? req.body.mediaId : '';
    if (!/^[a-f0-9]{24}$/.test(deviceId) || !/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId)) {
      res.status(400).json({ error: 'Téléviseur ou média invalide.' });
      return;
    }
    const settings = readSettings();
    const mediaItem = readCatalog().find((item) => item.id === mediaId);
    if (!mediaItem || mediaItem.mediaKind !== 'video') {
      res.status(404).json({ error: 'Film ou épisode introuvable.' });
      return;
    }
    if (!canUserAccessMediaItem(user, mediaItem, settings)) {
      res.status(403).json({ error: 'Accès à ce média non autorisé pour ce compte.' });
      return;
    }

    try {
      const result = await castMediaItemToDlnaInternal({
        deviceId,
        mediaItem,
        requestedServerUrl: typeof req.body?.serverUrl === 'string' ? req.body.serverUrl : '',
        requestHostHeader: typeof req.headers.host === 'string' ? req.headers.host : '',
        userId: user?.id,
        profileId: sanitizeProgressProfileId(req.body?.profileId),
        positionSec: Number(req.body?.positionSec),
        status: req.body?.status === 'paused' ? 'paused' : 'playing',
        deviceName: typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined,
        subtitle: typeof req.body?.subtitle === 'string' ? req.body.subtitle : undefined,
        coverUrl: typeof req.body?.coverUrl === 'string' ? req.body.coverUrl : undefined,
        autoAdvance:
          typeof req.body?.autoAdvance === 'boolean' ? req.body.autoAdvance : undefined,
        queueMediaIds: Array.isArray(req.body?.queueMediaIds) ? req.body.queueMediaIds : undefined,
      });
      res.json({
        ok: true,
        deviceName: result.record.deviceName,
        seekApplied: result.seekApplied,
        positionSec: result.positionSec,
        session: result.record,
      });
    } catch (error) {
      res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : 'Impossible de lancer la lecture sur le téléviseur.',
      });
    }
  });

  app.post('/api/cast/dlna/advance', requireMediaViewer, async (req, res) => {
    const user = getAuthenticatedUser(req);
    if (
      !hasClientPermission(user, 'canCastTv') ||
      !hasClientPermission(user, 'canWatchMedia')
    ) {
      res.status(403).json({ error: 'La diffusion ou la lecture est désactivée pour ce compte.' });
      return;
    }
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : '';
    if (!/^[a-f0-9]{24}$/.test(deviceId)) {
      res.status(400).json({ error: 'Téléviseur invalide.' });
      return;
    }
    const currentRecord = activeDlnaSessions.get(deviceId);
    if (!currentRecord || !canUserAccessDlnaSession(user, currentRecord)) {
      res.status(404).json({ error: 'Aucune session DLNA active sur ce téléviseur.' });
      return;
    }
    const expectedMediaId =
      typeof req.body?.expectedMediaId === 'string' ? req.body.expectedMediaId : '';
    if (expectedMediaId && currentRecord.mediaId !== expectedMediaId) {
      // Another tab or background watcher already advanced
      res.json({ ok: true, alreadyAdvanced: true, session: currentRecord });
      return;
    }
    if (advancingDlnaDevices.has(deviceId)) {
      res.json({ ok: true, alreadyAdvanced: true, session: currentRecord });
      return;
    }

    const catalog = readCatalog();
    const targetMediaId =
      typeof req.body?.targetMediaId === 'string' && req.body.targetMediaId
        ? req.body.targetMediaId
        : resolveNextDlnaMediaId(currentRecord, catalog);
    if (!targetMediaId) {
      res.status(404).json({ error: 'Aucun épisode suivant dans la file d’attente.' });
      return;
    }
    const nextMedia = catalog.find((item) => item.id === targetMediaId && item.mediaKind === 'video');
    if (!nextMedia) {
      res.status(404).json({ error: 'Épisode suivant introuvable.' });
      return;
    }
    const settings = readSettings();
    if (!canUserAccessMediaItem(user, nextMedia, settings)) {
      res.status(403).json({ error: 'Accès à l’épisode suivant non autorisé pour ce compte.' });
      return;
    }

    advancingDlnaDevices.add(deviceId);
    try {
      const requestedProfileId = sanitizeProgressProfileId(
        req.body?.profileId || currentRecord.profileId
      );
      const sourceTabId =
        typeof req.body?.tabId === 'string' && req.body.tabId.trim()
          ? req.body.tabId.trim().slice(0, 64)
          : typeof req.headers['x-playon-tab-id'] === 'string'
            ? req.headers['x-playon-tab-id'].trim().slice(0, 64)
            : undefined;
      let previousProgressEntry: WatchProgressEntry | null = null;
      if (currentRecord.protocol !== 'lg-webos' && currentRecord.mediaId !== nextMedia.id) {
        const previousMedia = catalog.find((item) => item.id === currentRecord.mediaId);
        const previousDuration = Math.max(
          0,
          currentRecord.durationSec || previousMedia?.durationSec || 0
        );
        const rawPrevPos = Number(req.body?.previousPositionSec);
        const hasClientPrevPos = Number.isFinite(rawPrevPos) && rawPrevPos >= 0;
        const markPreviousWatched = req.body?.markPreviousWatched === true;
        const prevPos = markPreviousWatched && previousDuration > 0
          ? previousDuration
          : resolveDlnaPersistedPosition({
              action: 'stop',
              liveStatus: currentRecord.status,
              clientPositionSec: hasClientPrevPos ? rawPrevPos : undefined,
              sessionPositionSec: currentRecord.positionSec,
              maxObservedPosSec: currentRecord.maxObservedPosSec,
              durationSec: previousDuration,
            });
        if (previousDuration > 0 && (prevPos >= 2 || markPreviousWatched)) {
          previousProgressEntry = persistDlnaSessionProgress(currentRecord, {
            positionSec: prevPos,
            durationSec: previousDuration,
            force: true,
            ...(markPreviousWatched ? { watchedOverride: true } : {}),
            user,
            sourceTabId,
            profileIdOverride: requestedProfileId,
          });
        }
      }

      const result = await castMediaItemToDlnaInternal({
        deviceId,
        mediaItem: nextMedia,
        requestedServerUrl:
          (typeof req.body?.serverUrl === 'string' && req.body.serverUrl) ||
          currentRecord.serverUrl ||
          '',
        requestHostHeader: typeof req.headers.host === 'string' ? req.headers.host : '',
        userId: user?.id || currentRecord.userId,
        profileId: requestedProfileId,
        positionSec: Number(req.body?.positionSec) > 0 ? Number(req.body.positionSec) : 0,
        status: 'playing',
        deviceName: currentRecord.deviceName,
        autoAdvance:
          typeof req.body?.autoAdvance === 'boolean'
            ? req.body.autoAdvance
            : currentRecord.autoAdvance,
        queueMediaIds: Array.isArray(req.body?.queueMediaIds)
          ? req.body.queueMediaIds
          : currentRecord.queueMediaIds,
      });
      res.json({
        ok: true,
        alreadyAdvanced: false,
        seekApplied: result.seekApplied,
        positionSec: result.positionSec,
        session: result.record,
        ...(previousProgressEntry ? { previousProgressEntry } : {}),
      });
    } catch (error) {
      res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : 'Impossible de lancer l’épisode suivant sur le téléviseur.',
      });
    } finally {
      advancingDlnaDevices.delete(deviceId);
    }
  });

  app.get('/api/cast/dlna/status/:deviceId', requireMediaViewer, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    const deviceId = typeof req.params?.deviceId === 'string' ? req.params.deviceId : '';
    if (!/^[a-f0-9]{24}$/.test(deviceId)) {
      res.status(400).json({ error: 'Téléviseur invalide.' });
      return;
    }
    const existingRecord = activeDlnaSessions.get(deviceId);
    if (existingRecord && !canUserAccessDlnaSession(user, existingRecord)) {
      res.status(404).json({ error: 'Session DLNA active introuvable.' });
      return;
    }
    if (existingRecord && shouldExpireDlnaSession(existingRecord)) {
      expireDlnaSession(deviceId, existingRecord, user);
      res.status(404).json({ error: 'Session DLNA expirée.' });
      return;
    }
    try {
      const status = await getDlnaPlaybackStatus(deviceId);
      const record = activeDlnaSessions.get(deviceId);
      if (record && !canUserAccessDlnaSession(user, record)) {
        res.status(404).json({ error: 'Session DLNA active introuvable.' });
        return;
      }
      if (record && status.status !== 'transitioning') {
        const now = Date.now();
        const prevStatus = record.status;
        const hadUnreachable = Boolean(record.unreachableSince);
        record.unreachableSince = undefined;
        record.status = status.status;
        if (shouldOverwriteDlnaSessionPosition(status.status, status.positionSec, record.positionSec)) {
          record.positionSec = status.positionSec;
        }
        if (status.positionSec >= 2) {
          record.maxObservedPosSec = Math.max(record.maxObservedPosSec || 0, status.positionSec);
        }
        if (status.durationSec > 0) {
          record.durationSec = status.durationSec;
        }
        if (status.status === 'playing') {
          record.hasPlayed = true;
          record.consecutiveIdleCount = 0;
          record.idleSince = undefined;
        } else if (status.status === 'paused') {
          record.consecutiveIdleCount = 0;
          record.idleSince = undefined;
        } else if (status.status === 'idle') {
          record.idleSince = record.idleSince || now;
        }
        record.updatedAt = now;
        if (record.protocol !== 'lg-webos' && (status.status === 'playing' || status.status === 'paused')) {
          const prevSavedPos =
            typeof record.lastProgressSavedPosSec === 'number' ? record.lastProgressSavedPosSec : -1;
          const posForSave = resolveDlnaPersistedPosition({
            action: status.status === 'paused' ? 'pause' : 'status',
            livePositionSec: status.positionSec,
            liveStatus: status.status,
            sessionPositionSec: record.positionSec,
            maxObservedPosSec: record.maxObservedPosSec,
            durationSec: record.durationSec,
          });
          const forcePauseSave =
            status.status === 'paused' &&
            (prevStatus !== 'paused' || Math.abs(posForSave - prevSavedPos) >= 2);
          const saved = persistDlnaSessionProgress(record, {
            positionSec: posForSave,
            durationSec: record.durationSec,
            force: forcePauseSave,
            user,
          });
          if (saved || prevStatus !== status.status || hadUnreachable) {
            persistActiveDlnaSessions();
          }
        } else if (record.protocol !== 'lg-webos' && status.status === 'idle') {
          const transitionedToIdle = prevStatus === 'playing' || prevStatus === 'paused';
          if (transitionedToIdle) {
            const finalPos = resolveDlnaPersistedPosition({
              action: 'stop',
              livePositionSec: status.positionSec,
              liveStatus: 'idle',
              sessionPositionSec: record.positionSec,
              maxObservedPosSec: record.maxObservedPosSec,
              durationSec: record.durationSec,
            });
            persistDlnaSessionProgress(record, {
              positionSec: finalPos,
              durationSec: record.durationSec,
              force: true,
              user,
            });
          }
          if (shouldExpireDlnaSession(record, now)) {
            expireDlnaSession(deviceId, record, user);
            res.status(404).json({ error: 'Session DLNA terminée.' });
            return;
          }
          if (transitionedToIdle || hadUnreachable) {
            persistActiveDlnaSessions();
          }
        } else if (prevStatus !== status.status || hadUnreachable) {
          persistActiveDlnaSessions();
        }
      }
      res.json({
        ...status,
        ...(record
          ? {
              mediaId: record.mediaId,
              positionSec:
                status.status === 'idle' && status.positionSec < 2 && record.positionSec >= 2
                  ? record.positionSec
                  : status.positionSec,
              autoAdvance: record.autoAdvance,
              queueMediaIds: record.queueMediaIds,
            }
          : {}),
      });
    } catch (error) {
      const record = activeDlnaSessions.get(deviceId);
      if (record && canUserAccessDlnaSession(user, record)) {
        const now = Date.now();
        const firstUnreachable = !record.unreachableSince;
        record.unreachableSince = record.unreachableSince || now;
        if (firstUnreachable && record.protocol !== 'lg-webos') {
          const finalPos = resolveDlnaPersistedPosition({
            action: 'stop',
            liveStatus: 'idle',
            sessionPositionSec: record.positionSec,
            maxObservedPosSec: record.maxObservedPosSec,
            durationSec: record.durationSec,
          });
          if (finalPos >= 2 && record.durationSec > 0) {
            persistDlnaSessionProgress(record, {
              positionSec: finalPos,
              durationSec: record.durationSec,
              force: true,
              user,
            });
          }
          persistActiveDlnaSessions();
        }
        if (shouldExpireDlnaSession(record, now)) {
          expireDlnaSession(deviceId, record, user);
          res.status(404).json({ error: 'Téléviseur déconnecté — session DLNA fermée.' });
          return;
        }
      }
      res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : 'Impossible de lire la position sur le téléviseur.',
      });
    }
  });

  app.post('/api/cast/dlna/sync-progress', requireMediaViewer, async (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : '';
    if (!/^[a-f0-9]{24}$/.test(deviceId)) {
      res.status(400).json({ error: 'Téléviseur invalide.' });
      return;
    }
    const record = activeDlnaSessions.get(deviceId);
    if (!record || !canUserAccessDlnaSession(user, record)) {
      res.status(404).json({ error: 'Session DLNA active introuvable.' });
      return;
    }
    const requestedProfileId =
      typeof req.body?.profileId === 'string'
        ? sanitizeProgressProfileId(req.body.profileId)
        : undefined;
    const rawPosition = Number(req.body?.positionSec);
    const hasClientPos = Number.isFinite(rawPosition) && rawPosition >= 0;
    const sourceTabId =
      typeof req.body?.tabId === 'string' && req.body.tabId.trim()
        ? req.body.tabId.trim().slice(0, 64)
        : typeof req.headers['x-playon-tab-id'] === 'string'
          ? req.headers['x-playon-tab-id'].trim().slice(0, 64)
          : undefined;
    if (requestedProfileId) {
      record.profileId = requestedProfileId;
    }
    if (record.protocol === 'lg-webos') {
      res.json({ ok: true, synced: false });
      return;
    }
    const liveStatus = await readDlnaStatusWithTimeout(deviceId, 2500);
    const now = Date.now();
    if (liveStatus) {
      record.unreachableSince = undefined;
      if (liveStatus.durationSec > 0) {
        record.durationSec = liveStatus.durationSec;
      }
      if (liveStatus.status !== 'transitioning') {
        record.status = liveStatus.status;
        if (shouldOverwriteDlnaSessionPosition(liveStatus.status, liveStatus.positionSec, record.positionSec)) {
          record.positionSec = liveStatus.positionSec;
        }
        if (liveStatus.positionSec >= 2) {
          record.maxObservedPosSec = Math.max(record.maxObservedPosSec || 0, liveStatus.positionSec);
        }
        if (liveStatus.status === 'idle') {
          record.idleSince = record.idleSince || now;
        } else {
          record.idleSince = undefined;
          if (liveStatus.status === 'playing') record.hasPlayed = true;
        }
      }
    } else {
      record.unreachableSince = record.unreachableSince || now;
    }
    const mediaItem = readCatalog().find((m) => m.id === record.mediaId);
    const effectiveDur = Math.max(
      0,
      record.durationSec || liveStatus?.durationSec || mediaItem?.durationSec || 0
    );
    const finalPos = resolveDlnaPersistedPosition({
      action: liveStatus?.status === 'idle' || !liveStatus ? 'stop' : 'pause',
      livePositionSec: liveStatus?.positionSec,
      liveStatus: liveStatus?.status,
      clientPositionSec: hasClientPos ? rawPosition : undefined,
      sessionPositionSec: record.positionSec,
      maxObservedPosSec: record.maxObservedPosSec,
      durationSec: effectiveDur,
    });
    if (finalPos >= 2) {
      record.positionSec = Math.max(record.positionSec, finalPos);
      record.maxObservedPosSec = Math.max(record.maxObservedPosSec || 0, finalPos);
    }
    record.updatedAt = now;
    const progressEntry = persistDlnaSessionProgress(record, {
      positionSec: finalPos,
      durationSec: effectiveDur,
      force: true,
      user,
      sourceTabId,
      profileIdOverride: requestedProfileId,
    });
    if (shouldExpireDlnaSession(record, now)) {
      expireDlnaSession(deviceId, record, user);
    } else {
      persistActiveDlnaSessions();
    }
    res.json({
      ok: true,
      synced: Boolean(progressEntry),
      positionSec: finalPos,
      durationSec: effectiveDur,
      ...(progressEntry ? { progressEntry } : {}),
    });
  });

  app.post('/api/cast/dlna/command', requireMediaViewer, async (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : '';
    const action = req.body?.action;
    const rawPosition = Number(req.body?.positionSec);
    const hasClientPos = Number.isFinite(rawPosition) && rawPosition >= 0;
    const requestedProfileId =
      typeof req.body?.profileId === 'string'
        ? sanitizeProgressProfileId(req.body.profileId)
        : undefined;
    const sourceTabId =
      typeof req.body?.tabId === 'string' && req.body.tabId.trim()
        ? req.body.tabId.trim().slice(0, 64)
        : typeof req.headers['x-playon-tab-id'] === 'string'
          ? req.headers['x-playon-tab-id'].trim().slice(0, 64)
          : undefined;
    if (
      !/^[a-f0-9]{24}$/.test(deviceId) ||
      !['play', 'pause', 'stop', 'seek'].includes(action) ||
      (action === 'seek' && !hasClientPos)
    ) {
      res.status(400).json({ error: 'Commande DLNA invalide.' });
      return;
    }
    const existingRecord = activeDlnaSessions.get(deviceId);
    if (existingRecord && !canUserAccessDlnaSession(user, existingRecord)) {
      res.status(404).json({ error: 'Session DLNA active introuvable.' });
      return;
    }
    if (existingRecord && requestedProfileId) {
      existingRecord.profileId = requestedProfileId;
    }

    // Query live TV position BEFORE Stop because UPnP Stop resets RelTime to 0 on most TVs.
    let preStopStatus: Awaited<ReturnType<typeof getDlnaPlaybackStatus>> | null = null;
    if (action === 'stop' && existingRecord && existingRecord.protocol !== 'lg-webos') {
      preStopStatus = await readDlnaStatusWithTimeout(deviceId, 2500);
      if (preStopStatus) {
        if (preStopStatus.durationSec > 0) {
          existingRecord.durationSec = preStopStatus.durationSec;
        }
        if (preStopStatus.positionSec >= 2) {
          existingRecord.positionSec = preStopStatus.positionSec;
          existingRecord.maxObservedPosSec = Math.max(
            existingRecord.maxObservedPosSec || 0,
            preStopStatus.positionSec
          );
        }
      }
    }

    const persistStopProgress = (): {
      positionSec: number;
      durationSec: number;
      progressEntry: WatchProgressEntry | null;
    } => {
      if (!existingRecord) {
        return {
          positionSec: hasClientPos ? Math.max(0, Math.floor(rawPosition)) : 0,
          durationSec: 0,
          progressEntry: null,
        };
      }
      const mediaItem = readCatalog().find((m) => m.id === existingRecord.mediaId);
      const effectiveDur = Math.max(
        0,
        existingRecord.durationSec || preStopStatus?.durationSec || mediaItem?.durationSec || 0
      );
      const finalPos = resolveDlnaPersistedPosition({
        action: 'stop',
        livePositionSec: preStopStatus?.positionSec,
        liveStatus: preStopStatus?.status,
        clientPositionSec: hasClientPos ? rawPosition : undefined,
        sessionPositionSec: existingRecord.positionSec,
        maxObservedPosSec: existingRecord.maxObservedPosSec,
        durationSec: effectiveDur,
      });
      const progressEntry = persistDlnaSessionProgress(existingRecord, {
        positionSec: finalPos,
        durationSec: effectiveDur,
        force: true,
        user,
        sourceTabId,
        profileIdOverride: requestedProfileId,
      });
      return { positionSec: finalPos, durationSec: effectiveDur, progressEntry };
    };

    try {
      await controlDlnaRenderer({
        deviceId,
        action,
        positionSec: hasClientPos ? rawPosition : undefined,
      });
      if (action === 'stop') {
        const stopSaved = persistStopProgress();
        activeDlnaSessions.delete(deviceId);
        unpinDlnaRenderer(deviceId);
        persistActiveDlnaSessions();
        res.json({
          ok: true,
          positionSec: stopSaved.positionSec,
          durationSec: stopSaved.durationSec,
          ...(stopSaved.progressEntry ? { progressEntry: stopSaved.progressEntry } : {}),
        });
        return;
      }

      const record = activeDlnaSessions.get(deviceId);
      let progressEntry: WatchProgressEntry | null = null;
      let resolvedPosition = hasClientPos ? Math.max(0, Math.floor(rawPosition)) : record?.positionSec || 0;
      let resolvedDuration = record?.durationSec || 0;
      if (record) {
        if (action === 'play') {
          record.status = 'playing';
          record.hasPlayed = true;
          record.consecutiveIdleCount = 0;
        } else if (action === 'pause') {
          record.status = 'paused';
          record.consecutiveIdleCount = 0;
          if (record.protocol !== 'lg-webos') {
            const postPauseStatus = await readDlnaStatusWithTimeout(deviceId, 2000);
            if (postPauseStatus && postPauseStatus.durationSec > 0) {
              record.durationSec = postPauseStatus.durationSec;
            }
            const mediaItem = readCatalog().find((m) => m.id === record.mediaId);
            resolvedDuration = record.durationSec || mediaItem?.durationSec || 0;
            resolvedPosition = resolveDlnaPersistedPosition({
              action: 'pause',
              livePositionSec: postPauseStatus?.positionSec,
              liveStatus: postPauseStatus?.status,
              clientPositionSec: hasClientPos ? rawPosition : undefined,
              sessionPositionSec: record.positionSec,
              maxObservedPosSec: record.maxObservedPosSec,
              durationSec: resolvedDuration,
            });
            record.positionSec = resolvedPosition;
            record.maxObservedPosSec = Math.max(record.maxObservedPosSec || 0, resolvedPosition);
            progressEntry = persistDlnaSessionProgress(record, {
              positionSec: resolvedPosition,
              durationSec: resolvedDuration,
              force: true,
              user,
              sourceTabId,
              profileIdOverride: requestedProfileId,
            });
          }
        } else if (action === 'seek' && hasClientPos) {
          record.positionSec = Math.max(0, rawPosition);
          record.maxObservedPosSec = Math.max(record.maxObservedPosSec || 0, record.positionSec);
          record.consecutiveIdleCount = 0;
          resolvedPosition = Math.floor(record.positionSec);
          resolvedDuration = record.durationSec || 0;
          if (record.protocol !== 'lg-webos') {
            progressEntry = persistDlnaSessionProgress(record, {
              positionSec: resolvedPosition,
              durationSec: resolvedDuration,
              force: true,
              user,
              sourceTabId,
              profileIdOverride: requestedProfileId,
            });
          }
        }
        record.updatedAt = Date.now();
        persistActiveDlnaSessions();
      }
      res.json({
        ok: true,
        positionSec: resolvedPosition,
        durationSec: resolvedDuration,
        ...(progressEntry ? { progressEntry } : {}),
      });
    } catch (error) {
      // Allow explicit Stop to disconnect locally even if the TV was already turned off
      if (action === 'stop' && req.body?.forceDisconnect === true) {
        const stopSaved = persistStopProgress();
        activeDlnaSessions.delete(deviceId);
        unpinDlnaRenderer(deviceId);
        persistActiveDlnaSessions();
        res.json({
          ok: true,
          disconnectedLocally: true,
          positionSec: stopSaved.positionSec,
          durationSec: stopSaved.durationSec,
          ...(stopSaved.progressEntry ? { progressEntry: stopSaved.progressEntry } : {}),
        });
        return;
      }
      res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : 'Impossible de commander le téléviseur.',
      });
    }
  });

  const resolveCastDeviceMeta = (
    req: Request,
    rawName?: unknown,
    rawType?: unknown
  ): { deviceName: string; deviceType: string } => {
    const caller = getAuthenticatedUser(req);
    const parsed = parseDeviceFromRequest(req, caller?.id || 'guest');
    const cleanName =
      typeof rawName === 'string' ? rawName.trim().slice(0, 48) : '';
    const cleanType =
      typeof rawType === 'string'
        ? rawType.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24)
        : '';
    const ua = String(req.headers['user-agent'] || '');
    const defaultName =
      parsed.deviceType === 'firestick'
        ? 'Fire TV Stick'
        : /Android\s?TV|GoogleTV|SHIELD|SmartTV|Tizen|Web0S|WebOS|VIDAA/i.test(ua)
          ? 'Téléviseur'
          : `Écran TV (${parsed.osName !== 'Inconnu' ? parsed.osName : parsed.browserOrApp})`;
    return {
      deviceName: cleanName || defaultName,
      deviceType: cleanType || parsed.deviceType,
    };
  };

  app.get('/api/cast/sessions', requireMediaViewer, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    const sessions = Array.from(castSessions.values())
      .filter((record) => record.state.receiversCount > 0)
      .map((record) => redactCastSessionForCaller(record, caller))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    res.json({ sessions });
  });

  app.post('/api/cast/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    const requestedCode =
      typeof req.body?.code === 'string' && /^\d{6}$/.test(req.body.code.trim())
        ? req.body.code.trim()
        : null;
    const deviceMeta = resolveCastDeviceMeta(req, req.body?.deviceName, req.body?.deviceType);

    if (requestedCode && castSessions.has(requestedCode)) {
      const existing = castSessions.get(requestedCode)!;
      clearCastSessionTimers(existing);
      if (existing.state.receiversCount === 0) {
        const changed = resetCastPlaybackState(existing);
        if (changed) {
          broadcastCastState(existing);
        }
      }
      if (typeof req.body?.deviceName === 'string' && req.body.deviceName.trim()) {
        existing.state.deviceName = deviceMeta.deviceName;
      }
      if (typeof req.body?.deviceType === 'string' && req.body.deviceType.trim()) {
        existing.state.deviceType = deviceMeta.deviceType;
      }
      res.json(existing.state);
      return;
    }

    const code = requestedCode || generatePairingCode();
    const record: CastSessionRecord = {
      state: {
        code,
        receiversCount: 0,
        deviceName: deviceMeta.deviceName,
        deviceType: deviceMeta.deviceType,
        mediaId: null,
        status: 'idle',
        positionSec: 0,
        volume: 1,
        muted: false,
        updatedAt: Date.now(),
        commandSeq: 0,
      },
      subscribers: new Set(),
    };
    castSessions.set(code, record);
    res.status(201).json(record.state);
  });

  app.get('/api/cast/session/:code', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const caller = getAuthenticatedUser(req);
    const code = String(req.params.code || '').trim();
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Code à 6 chiffres requis.' });
      return;
    }
    const record = castSessions.get(code);
    if (!record) {
      res.status(404).json({ error: 'Session TV introuvable.' });
      return;
    }
    res.json(redactCastSessionForCaller(record, caller));
  });

  app.get('/api/cast/events/:code', (req, res) => {
    const code = String(req.params.code || '').trim();
    if (!/^\d{6}$/.test(code)) {
      res.status(400).end();
      return;
    }
    const isReceiver = req.query.role === 'receiver';
    const receiverMeta = isReceiver
      ? resolveCastDeviceMeta(req, req.query.deviceName, req.query.deviceType)
      : null;
    let record = castSessions.get(code);
    if (!record) {
      record = {
        state: {
          code,
          receiversCount: 0,
          deviceName: receiverMeta?.deviceName,
          deviceType: receiverMeta?.deviceType,
          mediaId: null,
          status: 'idle',
          positionSec: 0,
          volume: 1,
          muted: false,
          updatedAt: Date.now(),
          commandSeq: 0,
        },
        subscribers: new Set(),
      };
      castSessions.set(code, record);
    } else if (receiverMeta) {
      record.state.deviceName = receiverMeta.deviceName;
      record.state.deviceType = receiverMeta.deviceType;
    }

    req.socket?.setTimeout?.(0);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    record.subscribers.add(res);
    if (record.expiryTimer) {
      clearTimeout(record.expiryTimer);
      record.expiryTimer = undefined;
    }
    if (isReceiver) {
      if (record.disconnectTimer) {
        clearTimeout(record.disconnectTimer);
        record.disconnectTimer = undefined;
      }
      record.state.receiversCount += 1;
      record.state.updatedAt = Date.now();
      broadcastCastState(record);
    } else {
      res.write(`data: ${JSON.stringify(record.state)}\n\n`);
    }

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      record!.subscribers.delete(res);
      if (isReceiver) {
        record!.state.receiversCount = Math.max(0, record!.state.receiversCount - 1);
        record!.state.updatedAt = Date.now();
        broadcastCastState(record!);
        if (record!.state.receiversCount === 0 && !record!.disconnectTimer) {
          record!.disconnectTimer = setTimeout(() => {
            record!.disconnectTimer = undefined;
            if (record!.state.receiversCount === 0 && resetCastPlaybackState(record!)) {
              broadcastCastState(record!);
            }
          }, CAST_RECEIVER_DISCONNECT_RESET_MS);
          record!.disconnectTimer.unref?.();
        }
      }
      if (record!.subscribers.size === 0 && !record!.expiryTimer) {
        record!.expiryTimer = setTimeout(() => {
          record!.expiryTimer = undefined;
          if (record!.subscribers.size === 0 && castSessions.get(code) === record) {
            clearCastSessionTimers(record!);
            castSessions.delete(code);
          }
        }, CAST_SESSION_EXPIRY_MS);
        record!.expiryTimer.unref?.();
      }
    });
  });

  app.post('/api/cast/command', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    const body = req.body || {};
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Code TV invalide.' });
      return;
    }
    let record = castSessions.get(code);
    if (!record) {
      record = {
        state: {
          code,
          receiversCount: 0,
          mediaId: null,
          status: 'idle',
          positionSec: 0,
          volume: 1,
          muted: false,
          updatedAt: Date.now(),
          commandSeq: 0,
        },
        subscribers: new Set(),
      };
      castSessions.set(code, record);
    }

    const action = String(body.action || '');
    if (action === 'sync') {
      if (typeof body.mediaId === 'string' || body.mediaId === null) {
        record.state.mediaId = body.mediaId;
      }
      if (body.status === 'idle' || body.status === 'playing' || body.status === 'paused') {
        record.state.status = body.status;
      }
      if (typeof body.positionSec === 'number' && Number.isFinite(body.positionSec)) {
        record.state.positionSec = Math.max(0, body.positionSec);
      }
      if (typeof body.volume === 'number' && Number.isFinite(body.volume)) {
        record.state.volume = Math.min(1, Math.max(0, body.volume));
      }
      if (typeof body.muted === 'boolean') {
        record.state.muted = body.muted;
      }
    } else if (action === 'load' && typeof body.mediaId === 'string') {
      record.state.mediaId = body.mediaId;
      record.state.status = 'playing';
      record.state.positionSec =
        typeof body.positionSec === 'number' && Number.isFinite(body.positionSec)
          ? Math.max(0, body.positionSec)
          : 0;
      record.ownerUserId = caller?.id;
      record.state.commandSeq = (record.state.commandSeq ?? 0) + 1;
    } else if (action === 'play') {
      if (!record.state.mediaId) {
        res.json(record.state);
        return;
      }
      record.state.status = 'playing';
      record.state.commandSeq = (record.state.commandSeq ?? 0) + 1;
    } else if (action === 'pause') {
      if (!record.state.mediaId) {
        res.json(record.state);
        return;
      }
      record.state.status = 'paused';
      record.state.commandSeq = (record.state.commandSeq ?? 0) + 1;
    } else if (action === 'seek' && typeof body.positionSec === 'number' && Number.isFinite(body.positionSec)) {
      if (!record.state.mediaId) {
        res.json(record.state);
        return;
      }
      record.state.positionSec = Math.max(0, body.positionSec);
      record.state.commandSeq = (record.state.commandSeq ?? 0) + 1;
    } else if (action === 'volume' && typeof body.volume === 'number' && Number.isFinite(body.volume)) {
      record.state.volume = Math.min(1, Math.max(0, body.volume));
      record.state.commandSeq = (record.state.commandSeq ?? 0) + 1;
    } else if (action === 'mute' && typeof body.muted === 'boolean') {
      record.state.muted = body.muted;
      record.state.commandSeq = (record.state.commandSeq ?? 0) + 1;
    } else if (action === 'stop') {
      record.state.status = 'idle';
      record.state.mediaId = null;
      record.state.positionSec = 0;
      record.ownerUserId = undefined;
      record.state.commandSeq = (record.state.commandSeq ?? 0) + 1;
    } else {
      res.status(400).json({ error: 'Commande Cast non reconnue.' });
      return;
    }

    record.state.updatedAt = Date.now();
    broadcastCastState(record);
    res.json(record.state);
  });

  // Synchronized Multi-User Playback (Watch Party)
  app.post('/api/watch-party/create', (req, res) => {
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canUseWatchParty')) {
      res.status(403).json({ error: 'La lecture simultanée est désactivée pour ce compte.' });
      return;
    }
    const body = req.body || {};
    const userName =
      typeof body.userName === 'string' && body.userName.trim()
        ? body.userName.trim().slice(0, 32)
        : caller?.displayName || caller?.username || 'Hôte';
    const roomName =
      typeof body.roomName === 'string' && body.roomName.trim()
        ? body.roomName.trim().slice(0, 48)
        : `Salon de ${userName}`;
    const customCodeRaw = typeof body.customCode === 'string' ? body.customCode.trim() : '';
    let roomCode = '';
    if (customCodeRaw) {
      const digits = customCodeRaw.replace(/\D/g, '');
      if (digits.length !== 4) {
        res.status(400).json({ error: 'Le code personnalisé doit contenir exactement 4 chiffres.' });
        return;
      }
      roomCode = `LS-${digits}`;
      if (watchParties.has(roomCode)) {
        res.status(409).json({ error: `Le code ${digits} est déjà utilisé par un salon actif.` });
        return;
      }
    } else {
      roomCode = generateRoomCode();
    }

    const mediaId = typeof body.mediaId === 'string' && body.mediaId.trim() ? body.mediaId.trim() : null;
    const autoPlayNextEpisode =
      typeof body.autoPlayNextEpisode === 'boolean' ? body.autoPlayNextEpisode : true;
    const participantId = crypto.randomUUID();
    const now = Date.now();
    const catalog = readCatalog();
    const initialItem = mediaId ? catalog.find((m) => m.id === mediaId) : undefined;
    if (initialItem && (initialItem.mediaKind === 'audio' || initialItem.category === 'Musique')) {
      res.status(400).json({ error: 'La musique n’est pas disponible en Watch Party.' });
      return;
    }
    const initialLabel = formatWatchPartyMediaLabel(initialItem);

    const record: WatchPartyRecord = {
      historyId: crypto.randomUUID(),
      state: {
        roomCode,
        roomName,
        mediaId,
        autoPlayNextEpisode,
        createdBy: userName,
        createdAt: now,
        status: 'paused',
        positionSec: 0,
        playbackRate: 1,
        updatedBy: userName,
        updatedAt: now,
        playbackUpdatedAt: now,
        participants: [{ id: participantId, name: userName, joinedAt: now }],
        messages: [],
      },
      mediaLog: initialLabel ? [initialLabel] : [],
      participantNames: new Set([userName]),
      knownParticipants: new Map([[participantId, { id: participantId, name: userName, joinedAt: now }]]),
      participantCleanupTimers: new Map(),
      subscribers: new Set(),
      subscriberParticipants: new Map(),
    };
    watchParties.set(roomCode, record);
    upsertWatchPartyHistory(record, 'active');
    res.status(201).json({ state: record.state, participantId });
  });

  app.post('/api/watch-party/join', (req, res) => {
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canUseWatchParty')) {
      res.status(403).json({ error: 'La lecture simultanée est désactivée pour ce compte.' });
      return;
    }
    const body = req.body || {};
    const roomCode = normalizeWatchPartyCode(
      typeof body.roomCode === 'string' ? body.roomCode : ''
    );
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).json({ error: 'Salon introuvable. Vérifiez le code à 4 chiffres.' });
      return;
    }
    if (record.cleanupTimer) {
      clearTimeout(record.cleanupTimer);
      record.cleanupTimer = undefined;
    }
    const userName =
      typeof body.userName === 'string' && body.userName.trim()
        ? body.userName.trim().slice(0, 32)
        : caller?.displayName || caller?.username || `Invité-${crypto.randomInt(10, 99)}`;
    const participantId = crypto.randomUUID();

    const now = Date.now();
    advanceWatchPartyPosition(record, now);
    const participant = {
      id: participantId,
      name: userName,
      joinedAt: now,
    };
    record.state.participants.push(participant);
    record.knownParticipants.set(participantId, participant);
    record.participantNames.add(userName);
    record.state.updatedAt = now;
    upsertWatchPartyHistory(record, 'active');
    broadcastWatchParty(record);
    res.json({ state: record.state, participantId });
  });

  app.post('/api/watch-party/leave', (req, res) => {
    const body = req.body || {};
    const roomCode = normalizeWatchPartyCode(
      typeof body.roomCode === 'string' ? body.roomCode : ''
    );
    const participantId = typeof body.participantId === 'string' ? body.participantId : '';
    const record = watchParties.get(roomCode);
    if (!record) {
      res.json({ ok: true });
      return;
    }
    if (participantId) {
      const cleanupTimer = record.participantCleanupTimers.get(participantId);
      if (cleanupTimer) clearTimeout(cleanupTimer);
      record.participantCleanupTimers.delete(participantId);
      record.knownParticipants.delete(participantId);
      record.state.participants = record.state.participants.filter((p) => p.id !== participantId);
    }
    if (record.state.participants.length === 0) {
      closeWatchPartyRecord(roomCode);
    } else {
      const now = Date.now();
      advanceWatchPartyPosition(record, now);
      record.state.updatedAt = now;
      upsertWatchPartyHistory(record, 'active');
      broadcastWatchParty(record);
    }
    res.json({ ok: true });
  });

  app.get('/api/watch-party/events/:roomCode', (req, res) => {
    const roomCode = normalizeWatchPartyCode(String(req.params.roomCode || ''));
    const participantId =
      typeof req.query.participantId === 'string' ? req.query.participantId : '';
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).end();
      return;
    }

    if (record.cleanupTimer) {
      clearTimeout(record.cleanupTimer);
      record.cleanupTimer = undefined;
    }
    if (participantId) {
      const cleanupTimer = record.participantCleanupTimers.get(participantId);
      if (cleanupTimer) clearTimeout(cleanupTimer);
      record.participantCleanupTimers.delete(participantId);
      const knownParticipant = record.knownParticipants.get(participantId);
      if (
        knownParticipant &&
        !record.state.participants.some((participant) => participant.id === participantId)
      ) {
        record.state.participants.push(knownParticipant);
        record.state.updatedAt = Date.now();
        broadcastWatchParty(record);
      }
    }

    req.socket?.setTimeout?.(0);
    req.socket?.setNoDelay?.(true);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    advanceWatchPartyPosition(record, Date.now());
    record.subscribers.add(res);
    if (participantId) record.subscriberParticipants.set(res, participantId);
    res.write(`retry: 1500\ndata: ${JSON.stringify(record.state)}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        if (res.writableEnded || res.destroyed) {
          clearInterval(keepAlive);
          record.subscribers.delete(res);
          record.subscriberParticipants.delete(res);
          return;
        }
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        record.subscribers.delete(res);
        record.subscriberParticipants.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      record.subscribers.delete(res);
      record.subscriberParticipants.delete(res);
      if (participantId) {
        const oldTimer = record.participantCleanupTimers.get(participantId);
        if (oldTimer) clearTimeout(oldTimer);
        const timer = setTimeout(() => {
          record.participantCleanupTimers.delete(participantId);
          const current = watchParties.get(roomCode);
          if (
            !current ||
            Array.from(current.subscriberParticipants.values()).includes(participantId)
          ) {
            return;
          }
          current.state.participants = current.state.participants.filter(
            (participant) => participant.id !== participantId
          );
          current.knownParticipants.delete(participantId);
          current.state.updatedAt = Date.now();
          broadcastWatchParty(current);
          if (current.subscribers.size === 0 && current.state.participants.length === 0) {
            current.cleanupTimer = setTimeout(() => {
              const latest = watchParties.get(roomCode);
              if (latest && latest.subscribers.size === 0 && latest.state.participants.length === 0) {
                closeWatchPartyRecord(roomCode);
              }
            }, 8000);
          }
        }, WATCH_PARTY_RECONNECT_GRACE_MS);
        record.participantCleanupTimers.set(participantId, timer);
      }
      if (record.subscribers.size === 0 && record.state.participants.length === 0) {
        record.cleanupTimer = setTimeout(() => {
          const latest = watchParties.get(roomCode);
          if (latest && latest.subscribers.size === 0 && latest.state.participants.length === 0) {
            closeWatchPartyRecord(roomCode);
          }
        }, 8000);
      }
    });
  });

  app.post('/api/watch-party/sync', (req, res) => {
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canUseWatchParty')) {
      res.status(403).json({ error: 'La lecture simultanée est désactivée pour ce compte.' });
      return;
    }
    const body = req.body || {};
    const roomCode = normalizeWatchPartyCode(
      typeof body.roomCode === 'string' ? body.roomCode : ''
    );
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).json({ error: 'Salon introuvable.' });
      return;
    }

    const now = Date.now();
    let historyDirty = false;
    let playbackChanged = false;
    const hasExplicitPosition =
      typeof body.positionSec === 'number' && Number.isFinite(body.positionSec);
    if (!hasExplicitPosition) {
      advanceWatchPartyPosition(record, now);
    }
    if (typeof body.mediaId === 'string' && body.mediaId.trim()) {
      const nextId = body.mediaId.trim();
      const item = readCatalog().find((m) => m.id === nextId);
      if (item && (item.mediaKind === 'audio' || item.category === 'Musique')) {
        res.status(400).json({ error: 'La musique n’est pas disponible en Watch Party.' });
        return;
      }
      if (record.state.mediaId !== nextId) {
        record.state.mediaId = nextId;
        const label = formatWatchPartyMediaLabel(item);
        if (label && record.mediaLog[record.mediaLog.length - 1] !== label) {
          record.mediaLog.push(label);
        }
        historyDirty = true;
        playbackChanged = true;
      }
    }
    if (typeof body.autoPlayNextEpisode === 'boolean') {
      record.state.autoPlayNextEpisode = body.autoPlayNextEpisode;
      historyDirty = true;
    }
    if (body.status === 'playing' || body.status === 'paused') {
      record.state.status = body.status;
      playbackChanged = true;
    }
    if (hasExplicitPosition) {
      record.state.positionSec = Math.max(0, body.positionSec);
      playbackChanged = true;
    }
    if (typeof body.playbackRate === 'number' && body.playbackRate > 0) {
      record.state.playbackRate = body.playbackRate;
      playbackChanged = true;
    }
    if (typeof body.updatedBy === 'string' && body.updatedBy.trim()) {
      record.state.updatedBy = body.updatedBy.trim().slice(0, 32);
    }
    record.state.updatedAt = now;
    if (playbackChanged) {
      record.state.playbackUpdatedAt = now;
    }
    if (historyDirty) {
      upsertWatchPartyHistory(record, 'active');
    }
    broadcastWatchParty(record);
    res.json(record.state);
  });

  app.post('/api/watch-party/chat', (req, res) => {
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canUseWatchParty')) {
      res.status(403).json({ error: 'La lecture simultanée est désactivée pour ce compte.' });
      return;
    }
    const body = req.body || {};
    const roomCode = normalizeWatchPartyCode(
      typeof body.roomCode === 'string' ? body.roomCode : ''
    );
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).json({ error: 'Salon introuvable.' });
      return;
    }
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 240) : '';
    const author =
      typeof body.author === 'string' && body.author.trim()
        ? body.author.trim().slice(0, 32)
        : 'Spectateur';
    if (!text) {
      res.status(400).json({ error: 'Message vide.' });
      return;
    }
    const now = Date.now();
    advanceWatchPartyPosition(record, now);
    record.state.messages = [
      ...record.state.messages.slice(-24),
      { id: crypto.randomUUID(), author, text, timestamp: now },
    ];
    record.state.updatedAt = now;
    broadcastWatchParty(record);
    res.json(record.state);
  });

  app.get('/api/admin/watch-parties', requireAdmin, (_req, res) => {
    const now = Date.now();
    const catalogMap =
      watchParties.size > 0
        ? new Map(readCatalog().map((item) => [item.id, item]))
        : null;
    const activeRooms: AdminWatchPartyRoom[] = Array.from(watchParties.values()).map((record) => {
      const item =
        record.state.mediaId && catalogMap ? catalogMap.get(record.state.mediaId) : undefined;
      return {
        ...record.state,
        durationSec: Math.max(0, Math.round((now - record.state.createdAt) / 1000)),
        mediaTitle: item ? formatWatchPartyMediaLabel(item) : 'Aucun média sélectionné',
        mediaKind: item?.mediaKind,
        seriesName: item?.seriesName,
        seasonNumber: item?.seasonNumber,
        episodeNumber: item?.episodeNumber,
      };
    });
    const activeIds = new Set(Array.from(watchParties.values()).map((r) => r.historyId));
    const history = readWatchPartyHistory().map((entry) =>
      activeIds.has(entry.id)
        ? {
            ...entry,
            status: 'active' as const,
            durationSec: Math.max(0, Math.round((now - entry.startedAt) / 1000)),
          }
        : entry
    );
    res.json({ activeRooms, history });
  });

  app.delete('/api/admin/watch-parties/:roomCode', requireAdmin, (req, res) => {
    const roomCode = normalizeWatchPartyCode(String(req.params.roomCode || ''));
    if (!watchParties.has(roomCode)) {
      res.status(404).json({ error: 'Salon introuvable ou déjà fermé.' });
      return;
    }
    closeWatchPartyRecord(roomCode);
    res.json({ ok: true });
  });

  // Live Google Cast CAF v3 Receiver hosted directly on the PlayOn server
  app.get('/cast-receiver.html', (_req, res) => {
    const settings = readSettings();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buildCastReceiverHtml(settings.serverName));
  });

  app.get('/tv-cast-player.html', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>PlayOn TV Player</title>
  <style>
    html, body {
      margin: 0;
      width: 100%;
      height: 100%;
      background: #05070B;
      color: #F4F5F7;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      overflow: hidden;
    }
    .wrap {
      position: relative;
      width: 100%;
      height: 100%;
      display: -webkit-flex;
      display: flex;
      -webkit-align-items: center;
      align-items: center;
      -webkit-justify-content: center;
      justify-content: center;
      background: #05070B;
    }
    video {
      width: 100%;
      height: 100%;
      object-fit: contain;
      background: #000;
    }
    .hud {
      position: fixed;
      top: 20px;
      left: 24px;
      padding: 8px 14px;
      border-radius: 12px;
      background: rgba(17, 21, 30, 0.86);
      border: 1px solid rgba(255, 255, 255, 0.12);
      font-size: 16px;
      font-weight: 600;
      transition: opacity 0.4s ease;
      pointer-events: none;
    }
    .status {
      position: fixed;
      bottom: 24px;
      left: 50%;
      -webkit-transform: translateX(-50%);
      transform: translateX(-50%);
      padding: 8px 16px;
      border-radius: 999px;
      background: rgba(17, 21, 30, 0.9);
      font-size: 13px;
      color: #FDBA74;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div id="hud" class="hud">PlayOn</div>
    <video id="player" controls autoplay playsinline></video>
    <div id="status" class="status" style="display:none"></div>
  </div>
  <script>
    (function () {
      function parseQuery(search) {
        var map = {};
        var raw = (search || '').replace(/^\\?/, '');
        if (!raw) return map;
        var pairs = raw.split('&');
        for (var i = 0; i < pairs.length; i++) {
          var part = pairs[i];
          if (!part) continue;
          var eq = part.indexOf('=');
          var key = eq === -1 ? part : part.slice(0, eq);
          var val = eq === -1 ? '' : part.slice(eq + 1);
          try {
            key = decodeURIComponent(key.replace(/\\+/g, ' '));
            val = decodeURIComponent(val.replace(/\\+/g, ' '));
          } catch (e) {}
          map[key] = val;
        }
        return map;
      }

      var params = parseQuery(window.location.search);
      var mediaId = params.mediaId || '';
      var ticket = params.ticket || '';
      var title = params.title || 'Lecture PlayOn';
      var startPos = Math.max(0, Number(params.pos || '0') || 0);
      var paused = params.status === 'paused';
      var hud = document.getElementById('hud');
      var statusEl = document.getElementById('status');
      var video = document.getElementById('player');

      function showStatus(msg) {
        statusEl.style.display = 'block';
        statusEl.textContent = msg;
      }
      function hideStatus() {
        statusEl.style.display = 'none';
      }

      hud.textContent = title;
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId)) {
        showStatus('Média invalide.');
        return;
      }

      var ticketPart = ticket ? 'ticket=' + encodeURIComponent(ticket) + '&' : '';
      var directUrl = '/api/stream/' + encodeURIComponent(mediaId) + '?' + ticketPart + 'hevc=1&ac3=1&eac3=1';
      var hlsUrl = '/api/stream/' + encodeURIComponent(mediaId) + '/hls/index.m3u8?' + ticketPart + 'quality=1080p';
      var usedHlsFallback = false;
      var seekApplied = false;

      function applyStartPosition() {
        if (seekApplied || startPos <= 0) return;
        seekApplied = true;
        try {
          if (typeof video.duration === 'number' && isFinite(video.duration) && startPos < video.duration) {
            video.currentTime = startPos;
          } else {
            video.currentTime = startPos;
          }
        } catch (e) {}
      }

      video.addEventListener('loadedmetadata', applyStartPosition);
      video.addEventListener('canplay', function () {
        applyStartPosition();
        if (!paused) {
          var p = video.play();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        }
        setTimeout(function () { hud.style.opacity = '0'; }, 4000);
      });
      video.addEventListener('error', function () {
        if (!usedHlsFallback) {
          usedHlsFallback = true;
          showStatus('Adaptation du flux pour votre téléviseur…');
          video.src = hlsUrl;
          video.load();
          return;
        }
        showStatus('Impossible de lire ce média dans le navigateur du téléviseur.');
      });
      video.addEventListener('playing', hideStatus);
      window.addEventListener('keydown', function (ev) {
        hud.style.opacity = '1';
        setTimeout(function () { hud.style.opacity = '0'; }, 3500);
        var code = ev.keyCode || ev.which || 0;
        if (ev.key === ' ' || ev.key === 'Enter' || code === 32 || code === 13 || code === 415 || code === 19) {
          if (video.paused) video.play(); else video.pause();
        } else if (ev.key === 'ArrowRight' || code === 39 || code === 417) {
          video.currentTime = Math.min(video.duration || video.currentTime + 15, video.currentTime + 15);
        } else if (ev.key === 'ArrowLeft' || code === 37 || code === 412) {
          video.currentTime = Math.max(0, video.currentTime - 15);
        }
      });

      video.src = directUrl;
      video.load();
      if (paused) video.pause();
    })();
  </script>
</body>
</html>`);
  });

  // GitHub Release Auto-Update Checker & In-App Self-Updater (runs on app open)
  let cachedUpdateCheck: { status: UpdateStatus; fetchedAt: number } | null = null;
  let updateApplyState: {
    state: 'idle' | 'downloading' | 'installing' | 'up_to_date' | 'manual' | 'error';
    progress: number;
    message: string;
    version: string;
    startedAt?: number;
  } = {
    state: 'idle',
    progress: 0,
    message: '',
    version: RELEASE_VERSION,
  };

  async function fetchLatestUpdateStatus(force: boolean): Promise<UpdateStatus> {
    const customRepo = (
      process.env.PLAYON_GITHUB_REPO ||
      process.env.LIBRESTREAM_GITHUB_REPO ||
      ''
    ).trim();
    const githubRepo = customRepo || 'Gavosta/PlayOn';
    const nowMs = Date.now();

    if (
      !force &&
      cachedUpdateCheck &&
      cachedUpdateCheck.status.source === 'github' &&
      nowMs - cachedUpdateCheck.fetchedAt < 5 * 60 * 1000
    ) {
      return cachedUpdateCheck.status;
    }

    const fallbackStatus: UpdateStatus = {
      currentVersion: RELEASE_VERSION,
      latestVersion: RELEASE_VERSION,
      hasUpdate: false,
      releaseName: `PlayOn v${RELEASE_VERSION}`,
      releaseNotes: [
        `Nouveautés PlayOn v${RELEASE_VERSION} :`,
        '• Mini-lecteur flottant sur mobile/tablette (tactile + PiP Android/iOS) et Windows (souris : déplacement & redimensionnement par les coins).',
        '• Lecture originale optimisée, arrêt réel sur pause/stop, barre de progression fluide, jaquettes rapides et synchronisation automatique des réglages lecteur.',
        '• Statut Vu (crochet) automatique au générique et liste « À visionner prochainement » (+) sur les jaquettes.',
        '• Animation d’ouverture corrigée sur mobile, Windows et navigateur, Admin épuré (sans onglets Invitations ni Simultanées, suivi Lecture simultanée · Salon actif conservé), StreamBridge dans Admin → Apps, et mises à jour à distance fiables.',
      ].join('\n'),
      publishedAt: new Date().toISOString(),
      githubRepo,
      githubReleaseUrl: `https://github.com/${githubRepo}/releases`,
      assets: [],
      checkedAt: new Date().toISOString(),
      source: 'local',
      hostAppDir: APP_ROOT,
      hostPlatform: process.platform,
      canRemoteApply: process.platform === 'win32',
    };

    try {
      const fetchLatestRelease = async (repo: string) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          return await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
            signal: controller.signal,
            cache: 'no-store',
            headers: {
              Accept: 'application/vnd.github+json',
              'User-Agent': `PlayOn/${RELEASE_VERSION}`,
            },
          });
        } finally {
          clearTimeout(timer);
        }
      };

      let resolvedRepo = githubRepo;
      let ghApi: GitHubReleasePayload | null = null;

      try {
        let ghRes = await fetchLatestRelease(resolvedRepo);
        if (ghRes.status === 404 && !customRepo) {
          resolvedRepo = 'Gavosta/Librestream';
          ghRes = await fetchLatestRelease(resolvedRepo);
        }
        if (ghRes.ok) {
          ghApi = (await ghRes.json()) as GitHubReleasePayload;
        }
      } catch {
        // Fall through to github.com web fallback
      }

      let gh: GitHubReleasePayload | null = ghApi;
      const shouldCheckWebNoCache =
        !gh ||
        !gh.tag_name ||
        (force && compareReleaseSemver(gh.tag_name, RELEASE_VERSION) <= 0);

      if (shouldCheckWebNoCache) {
        let ghWeb = await fetchGitHubReleaseFromWebFallback(
          resolvedRepo,
          `PlayOn/${RELEASE_VERSION}`
        );
        if ((!ghWeb || !ghWeb.tag_name) && !customRepo && resolvedRepo !== 'Gavosta/Librestream') {
          resolvedRepo = 'Gavosta/Librestream';
          ghWeb = await fetchGitHubReleaseFromWebFallback(
            resolvedRepo,
            `PlayOn/${RELEASE_VERSION}`
          );
        }
        gh = selectNewerReleasePayload(ghApi, ghWeb);
      }

      if (!gh || !gh.tag_name) {
        return !force && cachedUpdateCheck?.status.source === 'github'
          ? cachedUpdateCheck.status
          : fallbackStatus;
      }

      const latestVersion = (gh.tag_name || RELEASE_VERSION).replace(/^v/i, '');
      const hasUpdate = compareSemver(latestVersion, RELEASE_VERSION) > 0;
      const rawAssets: UpdateAssetInfo[] = (gh.assets || [])
        .filter((a) => Boolean(a.name && a.browser_download_url))
        .map((a) => ({
          name: a.name || 'release-asset',
          size: a.size || 0,
          downloadUrl: a.browser_download_url || '',
        }));
      const nonZipAssets = rawAssets.filter((a) => !a.name.toLowerCase().endsWith('.zip'));
      const hasPlayOnBrandAssets = nonZipAssets.some((a) => /^playon/i.test(a.name));
      const filteredAssets = hasPlayOnBrandAssets
        ? nonZipAssets.filter((a) => !/^librestream/i.test(a.name))
        : nonZipAssets;
      const rankAsset = (name: string) => {
        const brandBonus = /^playon/i.test(name) ? 0 : 10;
        if (/host-admin-setup/i.test(name)) return brandBonus + 1;
        if (/player-setup/i.test(name)) return brandBonus + 2;
        if (/android-mobile\.apk$/i.test(name)) return brandBonus + 3;
        if (/firestick-tv\.apk$/i.test(name)) return brandBonus + 4;
        if (/\.exe$/i.test(name)) return brandBonus + 5;
        if (/\.apk$/i.test(name)) return brandBonus + 6;
        return brandBonus + 7;
      };
      const sourceAssets = filteredAssets.length > 0 ? filteredAssets : rawAssets;
      const assets = sourceAssets.sort((a, b) => rankAsset(a.name) - rankAsset(b.name));

      const nextStatus: UpdateStatus = {
        currentVersion: RELEASE_VERSION,
        latestVersion,
        hasUpdate,
        releaseName: gh.name || `PlayOn v${latestVersion}`,
        releaseNotes: gh.body || '',
        publishedAt: gh.published_at || new Date().toISOString(),
        githubRepo,
        githubReleaseUrl: gh.html_url || `https://github.com/${githubRepo}/releases`,
        assets,
        checkedAt: new Date().toISOString(),
        source: 'github',
        hostAppDir: APP_ROOT,
        hostPlatform: process.platform,
        canRemoteApply: process.platform === 'win32',
      };

      cachedUpdateCheck = { status: nextStatus, fetchedAt: nowMs };
      return nextStatus;
    } catch {
      return cachedUpdateCheck?.status.source === 'github'
        ? cachedUpdateCheck.status
        : fallbackStatus;
    }
  }

  app.get('/api/updates/check', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const status = await fetchLatestUpdateStatus(req.query.force === '1');
    res.json(status);
  });

  app.get('/api/updates/download-asset', async (req, res) => {
    const assetName = String(req.query.name || '').trim();
    if (!assetName) {
      res.status(400).json({ error: 'Nom de fichier manquant.' });
      return;
    }
    let status = await fetchLatestUpdateStatus(req.query.force === '1');
    let asset = status.assets.find((a) => a.name === assetName);
    if ((!asset || !asset.downloadUrl) && req.query.force !== '1') {
      status = await fetchLatestUpdateStatus(true);
      asset = status.assets.find((a) => a.name === assetName);
    }
    if (!asset || !asset.downloadUrl) {
      res.status(404).json({ error: 'Fichier de mise à jour introuvable.' });
      return;
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 300_000);
      req.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });
      const dlRes = await fetch(asset.downloadUrl, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { 'User-Agent': `PlayOn/${RELEASE_VERSION}` },
      });
      clearTimeout(timer);
      if (!dlRes.ok || !dlRes.body) {
        res.status(502).json({ error: `Téléchargement GitHub impossible (HTTP ${dlRes.status}).` });
        return;
      }
      const len = dlRes.headers.get('content-length');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${asset.name.replace(/["\r\n]/g, '')}"`);
      if (len) res.setHeader('Content-Length', len);
      await pipeline(Readable.fromWeb(dlRes.body as unknown as import('node:stream/web').ReadableStream), res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          error: `Échec du téléchargement : ${err instanceof Error ? err.message : 'Erreur réseau'}`,
        });
      }
    }
  });

  app.get('/api/updates/apply/status', requireAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let lastUpdateError: string | undefined;
    try {
      const errorLogPath = path.join(os.tmpdir(), 'PlayOn-Host-Update-Error.log');
      if (fs.existsSync(errorLogPath)) {
        const stat = fs.statSync(errorLogPath);
        if (Date.now() - stat.mtimeMs < 15 * 60 * 1000) {
          const text = fs.readFileSync(errorLogPath, 'utf8').replace(/^\uFEFF/, '').trim();
          if (text) {
            lastUpdateError = text.split(/\r?\n/)[0].slice(0, 240);
          }
        }
      }
    } catch {
      // Ignore error log read failure
    }
    res.json(lastUpdateError ? { ...updateApplyState, lastUpdateError } : updateApplyState);
  });

  app.post('/api/updates/apply', requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const isStaleApply =
      Boolean(updateApplyState.startedAt) && Date.now() - (updateApplyState.startedAt || 0) > 5 * 60 * 1000;
    if (
      !isStaleApply &&
      (updateApplyState.state === 'downloading' || updateApplyState.state === 'installing')
    ) {
      res.json(updateApplyState);
      return;
    }

    const allowReinstall = req.body?.allowReinstall === true;
    const requestedTargetVersion =
      typeof req.body?.targetVersion === 'string'
        ? req.body.targetVersion.trim().replace(/^v/i, '')
        : '';
    const requestedAssetName =
      typeof req.body?.targetAssetName === 'string' ? req.body.targetAssetName.trim() : '';

    const canReuseCachedCheck =
      !allowReinstall &&
      Boolean(cachedUpdateCheck) &&
      cachedUpdateCheck!.status.source === 'github' &&
      Date.now() - cachedUpdateCheck!.fetchedAt < 30_000 &&
      compareSemver(cachedUpdateCheck!.status.latestVersion, RELEASE_VERSION) > 0 &&
      (!requestedTargetVersion ||
        compareSemver(cachedUpdateCheck!.status.latestVersion, requestedTargetVersion) >= 0);

    const status = await fetchLatestUpdateStatus(!canReuseCachedCheck);
    const hasNewerVersion = compareSemver(status.latestVersion, RELEASE_VERSION) > 0;

    if (
      requestedTargetVersion &&
      compareSemver(requestedTargetVersion, RELEASE_VERSION) > 0 &&
      compareSemver(status.latestVersion, requestedTargetVersion) < 0
    ) {
      updateApplyState = {
        state: 'error',
        progress: 0,
        message: `La version v${requestedTargetVersion} n’est pas encore disponible sur GitHub (dernière détectée : v${status.latestVersion}). Réessayez dans un instant.`,
        version: requestedTargetVersion,
      };
      res.status(409).json(updateApplyState);
      return;
    }

    if (!hasNewerVersion && !allowReinstall) {
      updateApplyState = {
        state: 'up_to_date',
        progress: 100,
        message: `Serveur déjà à jour (v${RELEASE_VERSION}). Toutes vos données sont intactes.`,
        version: RELEASE_VERSION,
      };
      res.json(updateApplyState);
      return;
    }

    if (process.platform !== 'win32') {
      const platformLabel =
        process.platform === 'darwin'
          ? 'macOS'
          : process.platform === 'linux'
            ? 'Linux'
            : process.platform;
      updateApplyState = {
        state: 'manual',
        progress: 100,
        message: hasNewerVersion
          ? `Serveur actif sous ${platformLabel} (v${RELEASE_VERSION}). L’écrasement automatique (.exe) s’exécute uniquement sur un PC hôte Windows (PlayOn-Host-Admin.exe). Téléchargez l’installateur Windows v${status.latestVersion} ci-dessous.`
          : `Serveur déjà en v${RELEASE_VERSION} sous ${platformLabel}. L’écrasement automatique sur place (.exe) fonctionne uniquement sur un PC hôte Windows (PlayOn-Host-Admin.exe). Vous pouvez télécharger l’installateur Windows v${status.latestVersion} ci-dessous.`,
        version: status.latestVersion,
      };
      res.json(updateApplyState);
      return;
    }

    const hostAsset = selectWindowsHostInstallerAsset(
      status.assets,
      status.latestVersion,
      requestedAssetName
    );
    const assetVersion = hostAsset ? extractVersionFromAssetName(hostAsset.name) : '';
    if (
      !hostAsset ||
      !hostAsset.downloadUrl ||
      (!allowReinstall && assetVersion && compareSemver(assetVersion, RELEASE_VERSION) <= 0)
    ) {
      updateApplyState = {
        state: 'error',
        progress: 0,
        message: `Installateur Windows introuvable pour la version v${status.latestVersion}.`,
        version: status.latestVersion,
      };
      res.status(404).json(updateApplyState);
      return;
    }

    updateApplyState = {
      state: 'downloading',
      progress: 15,
      message: `Téléchargement silencieux de PlayOn Host v${status.latestVersion}...`,
      version: status.latestVersion,
      startedAt: Date.now(),
    };
    res.status(202).json(updateApplyState);

    void (async () => {
      const controller = new AbortController();
      const timeoutTimer = setTimeout(() => controller.abort(), 300_000);
      try {
        const dlRes = await fetch(hostAsset.downloadUrl, {
          signal: controller.signal,
          redirect: 'follow',
          headers: { 'User-Agent': `PlayOn/${RELEASE_VERSION}` },
        });
        if (!dlRes.ok || !dlRes.body) {
          throw new Error(`HTTP ${dlRes.status}`);
        }
        const total = Number(dlRes.headers.get('content-length') || hostAsset.size || 0);
        const installerPath = path.join(os.tmpdir(), `PlayOn-Host-Admin-Setup-${status.latestVersion}.exe`);
        const tmpPath = `${installerPath}.part`;
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);

        const hasher = crypto.createHash('sha256');
        const out = fs.createWriteStream(tmpPath);
        let received = 0;
        const reader = dlRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.length > 0) {
            const buf = Buffer.from(value);
            hasher.update(buf);
            if (!out.write(buf)) {
              await new Promise<void>((resolve) => out.once('drain', resolve));
            }
            received += value.length;
            if (total > 0) {
              const pct = Math.max(15, Math.min(95, Math.round((received / total) * 95)));
              updateApplyState = {
                ...updateApplyState,
                state: 'downloading',
                progress: pct,
                message: `Téléchargement de PlayOn Host v${status.latestVersion} (${pct}%)...`,
              };
            }
          }
        }
        await new Promise<void>((resolve, reject) => {
          out.on('finish', resolve);
          out.on('error', reject);
          out.end();
        });

        const actualSha256 = hasher.digest('hex').toLowerCase();
        const stat = fs.statSync(tmpPath);
        if (stat.size < 500_000) {
          fs.unlinkSync(tmpPath);
          throw new Error(`Installateur incomplet (${stat.size} octets).`);
        }
        const fd = fs.openSync(tmpPath, 'r');
        const magic = Buffer.alloc(2);
        try {
          fs.readSync(fd, magic, 0, 2, 0);
        } finally {
          fs.closeSync(fd);
        }
        if (magic[0] !== 0x4d || magic[1] !== 0x5a) {
          fs.unlinkSync(tmpPath);
          throw new Error('Fichier téléchargé invalide (en-tête PE manquant).');
        }

        const sumsAsset = status.assets.find((a) => /sha256sums\.txt$/i.test(a.name));
        if (sumsAsset?.downloadUrl) {
          try {
            const sumRes = await fetch(sumsAsset.downloadUrl, {
              headers: { 'User-Agent': `PlayOn/${RELEASE_VERSION}` },
            });
            if (sumRes.ok) {
              const sumText = await sumRes.text();
              const escapedName = hostAsset.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const match = new RegExp(`([a-f0-9]{64})\\s+\\*?${escapedName}`, 'i').exec(sumText);
              if (match && match[1].toLowerCase() !== actualSha256) {
                fs.unlinkSync(tmpPath);
                throw new Error('Empreinte SHA-256 invalide pour l’installateur téléchargé.');
              }
            }
          } catch (sumErr) {
            if (sumErr instanceof Error && sumErr.message.includes('SHA-256')) {
              throw sumErr;
            }
          }
        }

        if (fs.existsSync(installerPath)) fs.unlinkSync(installerPath);
        fs.renameSync(tmpPath, installerPath);

        updateApplyState = {
          state: 'installing',
          progress: 100,
          message: `Installation de la mise à jour v${status.latestVersion} en cours dans le profil Windows de PlayOn.`,
          version: status.latestVersion,
        };

        const psHelperPath = path.join(os.tmpdir(), 'PlayOn-Apply-Host-Update.ps1');
        const readyPath = path.join(os.tmpdir(), `PlayOn-Host-Update-Ready-${process.pid}.txt`);
        const psHelperScript = buildWindowsHostInstallScript({
          installerPath,
          appRoot: APP_ROOT,
          serverPid: process.pid,
          readyPath,
          port: PORT,
          execPath: process.execPath,
          relaunchArgs: [...process.execArgv, ...process.argv.slice(1)],
          expectedVersion: status.latestVersion,
        });
        fs.writeFileSync(psHelperPath, `\uFEFF${psHelperScript}`, 'utf8');

        await launchWindowsHostUpdateHelper(psHelperPath, readyPath, 'PlayOn-Host-Remote-Update.request');
        setTimeout(() => {
          void releaseServerResourcesForExit().finally(() => {
            process.exit(0);
          });
        }, 1800);
      } catch (err) {
        updateApplyState = {
          state: 'error',
          progress: 0,
          message: `Échec de la mise à jour automatique : ${err instanceof Error ? err.message : 'Erreur réseau'}`,
          version: status.latestVersion,
        };
      } finally {
        clearTimeout(timeoutTimer);
      }
    })();
  });

  app.post('/api/updates/apply-upload', requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (process.platform !== 'win32') {
      res.status(400).json({
        error: 'L’installation directe de paquets Windows (.exe / .zip) est réservée au serveur Host Windows.',
      });
      return;
    }

    const rawName = String(req.headers['x-update-filename'] || req.query.filename || 'update.exe');
    const cleanName = path.basename(rawName).toLowerCase();
    const ext = cleanName.endsWith('.zip') ? '.zip' : cleanName.endsWith('.exe') ? '.exe' : '';
    if (!ext) {
      res.status(400).json({ error: 'Format non supporté. Envoyez un fichier .exe ou .zip.' });
      return;
    }

    const tmpDir = os.tmpdir();
    const tokenId = crypto.randomUUID();
    const uploadedPath = path.resolve(tmpDir, `PlayOn-Upload-${tokenId}${ext}`);
    if (!uploadedPath.startsWith(tmpDir + path.sep)) {
      res.status(400).json({ error: 'Chemin temporaire invalide.' });
      return;
    }

    const maxBytes = 512 * 1024 * 1024;
    let totalBytes = 0;
    try {
      await new Promise<void>((resolve, reject) => {
        const ws = fs.createWriteStream(uploadedPath);
        let settled = false;
        const fail = (err: Error) => {
          if (settled) return;
          settled = true;
          ws.destroy();
          reject(err);
        };
        req.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > maxBytes) {
            fail(new Error('Fichier trop volumineux (max 512 Mo).'));
            req.destroy();
            return;
          }
          if (!ws.write(chunk)) {
            req.pause();
            ws.once('drain', () => req.resume());
          }
        });
        req.on('end', () => {
          ws.end(() => {
            if (!settled) {
              settled = true;
              resolve();
            }
          });
        });
        req.on('error', (err) => fail(err));
        ws.on('error', (err) => fail(err));
      });

      if (totalBytes < 1024) {
        if (fs.existsSync(uploadedPath)) fs.unlinkSync(uploadedPath);
        res.status(400).json({ error: 'Paquet envoyé vide ou incomplet.' });
        return;
      }

      const magic = Buffer.alloc(2);
      const fd = fs.openSync(uploadedPath, 'r');
      try {
        fs.readSync(fd, magic, 0, 2, 0);
      } finally {
        fs.closeSync(fd);
      }

      if (ext === '.exe' && (magic[0] !== 0x4d || magic[1] !== 0x5a)) {
        fs.unlinkSync(uploadedPath);
        res.status(400).json({ error: 'Installateur .exe invalide (en-tête PE manquant).' });
        return;
      }
      if (ext === '.zip' && (magic[0] !== 0x50 || magic[1] !== 0x4b)) {
        fs.unlinkSync(uploadedPath);
        res.status(400).json({ error: 'Archive .zip invalide.' });
        return;
      }

      updateApplyState = {
        state: 'installing',
        progress: 100,
        message: 'Paquet reçu. Installation silencieuse et redémarrage automatique du serveur Host...',
        version: RELEASE_VERSION,
        startedAt: Date.now(),
      };

      const psHelperPath = path.resolve(tmpDir, `PlayOn-Apply-Upload-${tokenId}.ps1`);
      const escapedExtractDir = path.resolve(tmpDir, `PlayOn-Extract-${tokenId}`);
      const readyPath = path.join(tmpDir, `PlayOn-Host-Update-Ready-${process.pid}.txt`);
      const uploadedVersion = extractVersionFromAssetName(cleanName);
      const psLines =
        ext === '.exe'
          ? buildWindowsHostInstallScript({
              installerPath: uploadedPath,
              appRoot: APP_ROOT,
              serverPid: process.pid,
              readyPath,
              port: PORT,
              execPath: process.execPath,
              relaunchArgs: [...process.execArgv, ...process.argv.slice(1)],
              expectedVersion: uploadedVersion,
            }).split('\r\n')
          : [
              '$ErrorActionPreference = "Continue"',
              `$ReadyFile = ${psFromUtf8Base64(readyPath)}`,
              '[System.IO.File]::WriteAllText($ReadyFile, "$PID", [System.Text.Encoding]::ASCII)',
              `$AppDir = ${psFromUtf8Base64(APP_ROOT)}`,
              `$ZipFile = ${psFromUtf8Base64(uploadedPath)}`,
              `$ExtractDir = ${psFromUtf8Base64(escapedExtractDir)}`,
              '$HostExe = Join-Path $AppDir "PlayOn-Host-Admin.exe"',
              'Start-Sleep -Milliseconds 600',
              'Unblock-File -LiteralPath $ZipFile -ErrorAction SilentlyContinue',
              'Get-Process -Name "PlayOn-Host-Admin","PlayOn-Player" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
              'try { & taskkill.exe /F /IM PlayOn-Host-Admin.exe 2>$null | Out-Null } catch {}',
              'Start-Sleep -Milliseconds 300',
              `if (${process.pid} -ne $PID) { Stop-Process -Id ${process.pid} -Force -ErrorAction SilentlyContinue }`,
              'Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessId -ne $PID -and $_.Name -match "^(node|tsx|cloudflared|ffmpeg|ffprobe)\\.exe$" -and $_.CommandLine -and ($_.CommandLine -match "PlayOnHostAdmin|server\\.(mjs|ts)|localhost:3000|127\\.0\\.0\\.1:3000") } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
              `try { Wait-Process -Id ${process.pid} -Timeout 5 -ErrorAction SilentlyContinue } catch {}`,
              'Start-Sleep -Milliseconds 800',
              'New-Item -ItemType Directory -Force -Path $ExtractDir | Out-Null',
              'Expand-Archive -LiteralPath $ZipFile -DestinationPath $ExtractDir -Force',
              '$TopItems = Get-ChildItem -Path $ExtractDir',
              '$SrcRoot = if ($TopItems.Count -eq 1 -and $TopItems[0].PSIsContainer) { $TopItems[0].FullName } else { $ExtractDir }',
              'Get-ChildItem -Path $SrcRoot -Force | Where-Object { $_.Name -notin @("media_storage", ".env", "logs") } | ForEach-Object {',
              '  Copy-Item -LiteralPath $_.FullName -Destination $AppDir -Recurse -Force',
              '}',
              'Remove-Item -LiteralPath $ExtractDir -Recurse -Force -ErrorAction SilentlyContinue',
              'Remove-Item -LiteralPath $ZipFile -Force -ErrorAction SilentlyContinue',
              'Remove-Item -LiteralPath (Join-Path $env:TEMP "PlayOn-Host-Remote-Update.request"), (Join-Path $env:TEMP "PlayOn-Host-Remote-Restart.request") -Force -ErrorAction SilentlyContinue',
              'if ((Test-Path -LiteralPath $HostExe) -and -not (Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue)) {',
              '  Start-Process -FilePath $HostExe -ArgumentList "--after-update" -WorkingDirectory $AppDir',
              '}',
            ];

      writePowerShellScript(psHelperPath, psLines);
      await launchWindowsHostUpdateHelper(psHelperPath, readyPath, 'PlayOn-Host-Remote-Update.request');

      res.status(202).json({
        ok: true,
        message: 'Paquet reçu. Installation silencieuse et redémarrage automatique du serveur Host...',
      });
      setTimeout(() => {
        void releaseServerResourcesForExit().finally(() => {
          process.exit(0);
        });
      }, 1800);
    } catch (err) {
      try {
        if (fs.existsSync(uploadedPath)) fs.unlinkSync(uploadedPath);
      } catch {
        // Ignore cleanup error
      }
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur lors du traitement du paquet.',
        });
      }
    }
  });

  function triggerHostRestart(): void {
    void (async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));

      const relaunchArgs = [...process.execArgv, ...process.argv.slice(1)];
      if (process.platform === 'win32') {
        const psRestartPath = path.join(os.tmpdir(), 'PlayOn-Restart-Host.ps1');
        const readyPath = path.join(os.tmpdir(), `PlayOn-Host-Restart-Ready-${process.pid}.txt`);
        const psRestartLines = buildWindowsHostRestartLines({
          appRoot: APP_ROOT,
          serverPid: process.pid,
          port: PORT,
          execPath: process.execPath,
          relaunchArgs,
          readyPath,
        });
        try {
          writePowerShellScript(psRestartPath, psRestartLines);
          await launchWindowsHostUpdateHelper(
            psRestartPath,
            readyPath,
            'PlayOn-Host-Remote-Restart.request'
          );
          await new Promise((resolve) => setTimeout(resolve, 1200));
        } catch {
          try {
            const child = spawn(
              getWindowsPowerShellExe(),
              ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', psRestartPath],
              { detached: true, stdio: 'ignore', windowsHide: true }
            );
            child.unref();
          } catch {
            // Fall through to exit
          }
        }
        await releaseServerResourcesForExit();
      } else {
        await releaseServerResourcesForExit();
        try {
          const relaunchScript =
            'const { spawn } = require("node:child_process");' +
            'setTimeout(() => {' +
            '  try {' +
            '    const child = spawn(process.execPath, JSON.parse(process.argv[1]), {' +
            '      cwd: process.argv[2],' +
            '      detached: true,' +
            '      stdio: "ignore",' +
            '      env: process.env,' +
            '    });' +
            '    child.unref();' +
            '  } catch {}' +
            '}, 600);';
          const launcher = spawn(
            process.execPath,
            ['-e', relaunchScript, JSON.stringify(relaunchArgs), APP_ROOT],
            {
              cwd: APP_ROOT,
              detached: true,
              stdio: 'ignore',
              env: process.env,
            }
          );
          launcher.unref();
        } catch {
          // Fall through to exit
        }
      }

      setTimeout(() => {
        process.exit(0);
      }, 100);
    })();
  }

  app.get('/api/admin/system-schedules', requireAdmin, (_req, res) => {
    const settings = readSettings();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      restartSchedule: settings.systemSchedules.restartSchedule,
      catalogSyncSchedule: settings.systemSchedules.catalogSyncSchedule,
      announceBeforeRestart: settings.systemSchedules.announceBeforeRestart,
      pendingRestart: getPublicPendingRestart(),
      serverTimeIso: new Date().toISOString(),
      serverStartedAtIso: SERVER_STARTED_ISO,
    });
  });

  app.put('/api/admin/system-schedules', requireAdmin, (req, res) => {
    const body = req.body || {};
    const settings = readSettings();
    const nowMs = Date.now();

    if (body.restartSchedule !== undefined) {
      settings.systemSchedules.restartSchedule = sanitizeScheduledTaskConfig(
        body.restartSchedule,
        settings.systemSchedules.restartSchedule,
        nowMs,
        true
      );
    }

    if (body.catalogSyncSchedule !== undefined) {
      settings.systemSchedules.catalogSyncSchedule = sanitizeScheduledTaskConfig(
        body.catalogSyncSchedule,
        settings.systemSchedules.catalogSyncSchedule,
        nowMs,
        true
      );
    }

    if (typeof body.announceBeforeRestart === 'boolean') {
      settings.systemSchedules.announceBeforeRestart = body.announceBeforeRestart;
    }

    writeSettings(settings);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      restartSchedule: settings.systemSchedules.restartSchedule,
      catalogSyncSchedule: settings.systemSchedules.catalogSyncSchedule,
      announceBeforeRestart: settings.systemSchedules.announceBeforeRestart,
      pendingRestart: getPublicPendingRestart(),
      serverTimeIso: new Date().toISOString(),
      serverStartedAtIso: SERVER_STARTED_ISO,
    });
  });

  app.post('/api/host/restart', requireAdmin, (req, res) => {
    const forceImmediate = req.body?.skipAnnouncement === true;
    const outcome = initiateHostRestart('manual', { forceImmediate });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      delayed: outcome.delayed,
      delaySeconds: outcome.delaySeconds,
      pendingRestart: outcome.pendingRestart,
      message: outcome.delayed
        ? `Annonce de ${outcome.delaySeconds} secondes diffusée à tous les utilisateurs. Redémarrage du serveur dans ${outcome.delaySeconds} s...`
        : 'Redémarrage du serveur Host et du tunnel HTTPS en cours...',
    });
  });

  app.post('/api/host/restart/cancel', requireAdmin, (_req, res) => {
    const cancelled = cancelPendingHostRestart();
    const latest = readSettings();
    if (cancelled) {
      latest.systemSchedules.restartSchedule = {
        ...latest.systemSchedules.restartSchedule,
        lastRunStatus: 'Redémarrage annulé pendant le compte à rebours',
      };
      writeSettings(latest);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      cancelled,
      pendingRestart: null,
    });
  });

  // Versioned Release Manifest with SHA-256 checksums for every platform
  app.get('/api/releases', (req, res) => {
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    const isAdminUser = user?.role === 'admin' || !hasAnyAdminConfigured(settings);
    const lanUrls = getLanUrls(PORT);
    const lanUrl = lanUrls[0] || `http://localhost:${PORT}`;
    const localhostUrl = `http://localhost:${PORT}`;
    const endpointChoice = String(req.query.endpoint || 'lan');

    let primaryUrl = lanUrl;
    if (endpointChoice === 'localhost') {
      primaryUrl = localhostUrl;
    } else if (endpointChoice === 'external' && settings.externalUrl) {
      primaryUrl = settings.externalUrl;
    } else if (typeof req.query.origin === 'string' && req.query.origin.startsWith('http')) {
      primaryUrl = req.query.origin;
    }

    const releases = buildReleaseManifest({
      serverUrl: primaryUrl,
      lanUrl,
      externalUrl: settings.externalUrl,
      serverName: settings.serverName,
      hostFolders: readHostFolders(),
    }).filter((r) => isAdminUser || r.target !== 'docker-server');

    res.json({
      version: RELEASE_VERSION,
      releases,
    });
  });

  // Downloadable Windows, Android APK, Firestick, Samsung TV & Cast packages
  app.get('/api/downloads/:target', (req, res) => {
    const targetParam = String(req.params.target || '') as ClientTarget;
    const allowedTargets: ClientTarget[] = [
      'windows-server',
      'windows',
      'android-apk',
      'firestick',
      'samsung-tv',
      'google-cast',
      'docker-server',
    ];
    if (!allowedTargets.includes(targetParam)) {
      res.status(404).json({ error: 'Cible client inconnue.' });
      return;
    }
    const settings = readSettings();
    if (targetParam === 'docker-server') {
      const user = getAuthenticatedUser(req);
      if (hasAnyAdminConfigured(settings) && user?.role !== 'admin') {
        res.status(403).json({
          error: 'Configuration Reverse Proxy réservée exclusivement à l’administrateur.',
        });
        return;
      }
    }

    const lanUrls = getLanUrls(PORT);
    const lanUrl = lanUrls[0] || `http://localhost:${PORT}`;
    const localhostUrl = `http://localhost:${PORT}`;
    const endpointChoice = String(req.query.endpoint || 'lan');

    let primaryUrl = lanUrl;
    if (endpointChoice === 'localhost') {
      primaryUrl = localhostUrl;
    } else if (endpointChoice === 'external' && settings.externalUrl) {
      primaryUrl = settings.externalUrl;
    } else if (typeof req.query.origin === 'string' && req.query.origin.startsWith('http')) {
      primaryUrl = req.query.origin;
    }

    const pkg = buildClientPackage({
      target: targetParam,
      serverUrl: primaryUrl,
      lanUrl,
      externalUrl: settings.externalUrl,
      serverName: settings.serverName,
      hostFolders: readHostFolders(),
    });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${pkg.filename}"`);
    res.setHeader('Content-Length', String(pkg.buffer.length));
    res.send(pkg.buffer);
  });

  async function serveDirectApkAsset(
    kind: 'firestick' | 'android',
    req: express.Request,
    res: express.Response
  ) {
    const defaultFilename =
      kind === 'firestick' ? 'PlayOn-FireStick-TV.apk' : 'PlayOn-Android-Mobile.apk';

    const localCandidates =
      kind === 'firestick'
        ? [
            path.resolve(APP_ROOT, 'out-apks', 'firetv-aligned.apk'),
            path.resolve(APP_ROOT, 'out-apks', 'PlayOn-FireStick-TV.apk'),
            path.resolve(APP_ROOT, 'public', 'PlayOn-FireStick-TV.apk'),
            path.resolve(APP_ROOT, 'public', 'firestick.apk'),
          ]
        : [
            path.resolve(APP_ROOT, 'out-apks', 'android-aligned.apk'),
            path.resolve(APP_ROOT, 'out-apks', 'PlayOn-Android-Mobile.apk'),
            path.resolve(APP_ROOT, 'public', 'PlayOn-Android-Mobile.apk'),
            path.resolve(APP_ROOT, 'public', 'android.apk'),
          ];

    for (const candidatePath of localCandidates) {
      try {
        if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
          res.setHeader('Content-Type', 'application/vnd.android.package-archive');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Disposition', `attachment; filename="${defaultFilename}"`);
          res.sendFile(candidatePath);
          return;
        }
      } catch {
        // Ignore unreadable local APK candidate
      }
    }

    const pickAsset = (assetList: UpdateAssetInfo[]) =>
      kind === 'firestick'
        ? assetList.find((a) => /firestick.*\.apk$/i.test(a.name)) ||
          assetList.find((a) => /tv.*\.apk$/i.test(a.name)) ||
          assetList.find((a) => /\.apk$/i.test(a.name)) ||
          null
        : assetList.find((a) => /android-mobile\.apk$/i.test(a.name)) ||
          assetList.find((a) => /\.apk$/i.test(a.name) && !/firestick/i.test(a.name)) ||
          assetList.find((a) => /\.apk$/i.test(a.name)) ||
          null;

    let status = await fetchLatestUpdateStatus(false);
    let asset = pickAsset(status.assets);
    if (!asset) {
      status = await fetchLatestUpdateStatus(true);
      asset = pickAsset(status.assets);
    }

    if (!asset || !asset.downloadUrl) {
      res.redirect(
        302,
        status.githubReleaseUrl || 'https://github.com/Gavosta/PlayOn/releases/latest'
      );
      return;
    }

    try {
      req.setTimeout?.(0);
      res.setTimeout?.(0);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 300_000);
      req.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });
      const dlRes = await fetch(asset.downloadUrl, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { 'User-Agent': `PlayOn/${RELEASE_VERSION}` },
      });
      clearTimeout(timer);
      if (!dlRes.ok || !dlRes.body) {
        res.redirect(302, asset.downloadUrl);
        return;
      }
      const len = dlRes.headers.get('content-length');
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asset.name.replace(/["\r\n]/g, '') || defaultFilename}"`
      );
      if (len) res.setHeader('Content-Length', len);
      await pipeline(
        Readable.fromWeb(dlRes.body as unknown as import('node:stream/web').ReadableStream),
        res
      );
    } catch {
      if (!res.headersSent) {
        res.redirect(302, asset.downloadUrl);
      }
    }
  }

  app.get('/firestick', (_req, res) => {
    res.redirect(302, '/firestick.apk');
  });
  app.get(
    ['/firestick.apk', '/PlayOn-FireStick-TV.apk', '/api/downloads/firestick.apk'],
    (req, res) => {
      void serveDirectApkAsset('firestick', req, res);
    }
  );
  app.get(
    ['/android.apk', '/PlayOn-Android-Mobile.apk', '/api/downloads/android.apk'],
    (req, res) => {
      void serveDirectApkAsset('android', req, res);
    }
  );

  const prebuiltDistDir = resolvePrebuiltDistDir();
  const hasVitePackage =
    fs.existsSync(path.resolve(APP_ROOT, 'node_modules', 'vite', 'package.json')) ||
    (SERVER_MODULE_DIR
      ? fs.existsSync(path.resolve(SERVER_MODULE_DIR, 'node_modules', 'vite', 'package.json'))
      : false) ||
    fs.existsSync(path.resolve(process.cwd(), 'node_modules', 'vite', 'package.json'));
  const shouldUseViteDev =
    process.env.NODE_ENV !== 'production' && (hasVitePackage || !prebuiltDistDir);

  if (shouldUseViteDev) {
    serverUiUsesViteDev = true;
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    viteServer = vite;
    // HMR/WebSocket is disabled in middlewareMode; serve a clean no-WebSocket @vite/client shim
    // so CSS/module transforms still resolve without throwing WebSocket connection errors.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return pathname + "?" + queryToInject + (search ? "&" + search.slice(1) : "") + (hash || "");
}
class ErrorOverlay extends HTMLElement {}
export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`);
    });
    app.use(vite.middlewares);
  } else {
    const createDistStaticMiddleware = (targetDir: string) =>
      express.static(targetDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath).toLowerCase();
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js'.toLowerCase() ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      });

    let activeDistDir = prebuiltDistDir || path.resolve(APP_ROOT, 'dist');
    let activeStaticHandler = createDistStaticMiddleware(activeDistDir);
    const srcAssetsDir = [
      path.resolve(APP_ROOT, 'src', 'assets'),
      ...(SERVER_MODULE_DIR ? [path.resolve(SERVER_MODULE_DIR, 'src', 'assets')] : []),
      path.resolve(process.cwd(), 'src', 'assets'),
    ].find((dir) => fs.existsSync(dir));
    if (srcAssetsDir) {
      app.use('/src/assets', express.static(srcAssetsDir));
    }
    app.use((req, res, next) => {
      const resolved = resolvePrebuiltDistDir();
      if (resolved && resolved !== activeDistDir) {
        activeDistDir = resolved;
        activeStaticHandler = createDistStaticMiddleware(activeDistDir);
      }
      activeStaticHandler(req, res, next);
    });
    app.use(['/assets', '/src'], (req, res) => {
      const lowerPath = req.path.toLowerCase();
      const mime = lowerPath.endsWith('.css')
        ? 'text/css'
        : lowerPath.endsWith('.js') || lowerPath.endsWith('.mjs')
          ? 'application/javascript'
          : 'text/plain';
      res.status(404).setHeader('Cache-Control', 'no-store').type(mime).send('/* Asset not found */');
    });
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Endpoint introuvable.' });
        return;
      }
      const currentDistDir = resolvePrebuiltDistDir() || activeDistDir;
      const indexHtmlPath = path.join(currentDistDir, 'index.html');
      if (!fs.existsSync(indexHtmlPath)) {
        sendMissingUiRecoveryPage(res);
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(indexHtmlPath, (err) => {
        if (err && !res.headersSent) {
          sendMissingUiRecoveryPage(res);
        }
      });
    });
  }

  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 1500);
    forceTimer.unref();

    void releaseServerResourcesForExit().finally(() => {
      clearTimeout(forceTimer);
      console.log(`PlayOn server stopped (${signal})`);
      process.exit(0);
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  const onListening = () => {
    console.log(`PlayOn Windows Host Server active on http://0.0.0.0:${PORT}`);
    const bootSettings = readSettings();
    const hasCloudflareToken = Boolean(getEffectiveTunnelToken());
    if (
      bootSettings.externalMode === 'tailscale' &&
      bootSettings.externalUrl &&
      !bootSettings.externalUrl.includes('trycloudflare.com')
    ) {
      tunnelState.engine = 'tailscale';
      tunnelState.running = true;
      tunnelState.publicUrl = bootSettings.externalUrl;
    }

    // Run Tailscale probes asynchronously so /api/health and / respond immediately after listen
    if (!hasCloudflareToken && bootSettings.externalMode !== 'reverse_proxy') {
      void (async () => {
        try {
          const tsInfo = await probeTailscaleInfoAsync();
          cachedTailscaleInfo = tsInfo;
          cachedTailscaleInfoAt = Date.now();
          const currentSettings = readSettings();
          if (tsInfo.funnelUrl) {
            if (
              currentSettings.externalUrl !== tsInfo.funnelUrl ||
              currentSettings.externalMode !== 'tailscale' ||
              !currentSettings.tlsEnabled
            ) {
              currentSettings.externalUrl = tsInfo.funnelUrl;
              currentSettings.externalMode = 'tailscale';
              currentSettings.tlsEnabled = true;
              writeSettings(currentSettings);
            }
            tunnelState.engine = 'tailscale';
            tunnelState.installed = true;
            tunnelState.running = true;
            tunnelState.publicUrl = tsInfo.funnelUrl;
          } else if (
            currentSettings.externalMode === 'tailscale' &&
            currentSettings.externalUrl &&
            !currentSettings.externalUrl.includes('trycloudflare.com')
          ) {
            tunnelState.engine = 'tailscale';
            tunnelState.installed = tsInfo.installed;
            tunnelState.running = true;
            tunnelState.publicUrl = currentSettings.externalUrl;
          } else if (currentSettings.externalMode === 'tailscale' && tsInfo.installed && !tsInfo.funnelUrl) {
            const tsBin = findTailscaleBinary();
            if (tsBin) {
              try {
                const { stdout: statusOut } = await execFileAsync(tsBin, ['status', '--json'], {
                  encoding: 'utf8',
                  timeout: 2500,
                });
                const parsed = statusOut
                  ? (JSON.parse(statusOut) as { BackendState?: string; Self?: { DNSName?: string } })
                  : null;
                const dns = (parsed?.Self?.DNSName || '').trim().replace(/\.$/, '');
                if (parsed?.BackendState === 'Running' && dns) {
                  await execFileAsync(tsBin, ['funnel', '--bg', String(PORT)], {
                    encoding: 'utf8',
                    timeout: 5000,
                  });
                  const url = `https://${dns}`;
                  currentSettings.externalUrl = url;
                  currentSettings.externalMode = 'tailscale';
                  currentSettings.tlsEnabled = true;
                  writeSettings(currentSettings);
                  tunnelState.engine = 'tailscale';
                  tunnelState.installed = true;
                  tunnelState.running = true;
                  tunnelState.publicUrl = url;
                }
              } catch {
                // Tailscale not ready or consent needed; admin UI remains available
              }
            }
          }
        } catch {
          // Non-fatal startup probe failure
        }
      })();
    }

    const wantsNamedCloudflareOnly =
      hasCloudflareToken && bootSettings.externalMode === 'auto_tunnel';
    if (wantsNamedCloudflareOnly) {
      startAutoTunnel().catch(() => {});
    }
    scheduleCoverCacheWarmup(COVERS_DIR, readCatalog());
    setTimeout(() => {
      cleanupStalePlayonTempFiles(
        [UPLOADS_DIR, ...readHostFolders().map((folder) => folder.path)],
        { minAgeMs: 0 }
      );
    }, 1500).unref?.();
    setTimeout(() => {
      void backfillMissingAudioMetadataOnStartup(() => shuttingDown);
    }, 8000).unref?.();
    configureDlnaCastStorage(path.resolve(STORAGE_ROOT, 'lg-webos-keys.json'));
    loadActiveDlnaSessions();
    if (!dlnaWatcherTimer) {
      dlnaWatcherTimer = setInterval(() => {
        if (shuttingDown || activeDlnaSessions.size === 0) return;
        const nowTick = Date.now();
        pruneExpiredDlnaSessions(nowTick);
        for (const [deviceId, record] of Array.from(activeDlnaSessions.entries())) {
          if (
            record.protocol !== 'dlna' ||
            advancingDlnaDevices.has(deviceId) ||
            nowTick - record.startedAt < 10_000
          ) {
            continue;
          }
          // Skip polling if a client updated very recently and TV is actively playing/paused
          if (nowTick - record.updatedAt < 4500 && record.status !== 'idle' && !record.unreachableSince) {
            continue;
          }
          void (async () => {
            try {
              const status = await getDlnaPlaybackStatus(deviceId);
              const latest = activeDlnaSessions.get(deviceId);
              if (!latest || latest.mediaId !== record.mediaId || advancingDlnaDevices.has(deviceId)) {
                return;
              }
              if (status.status === 'transitioning') return;
              const now = Date.now();
              const prevStatus = latest.status;
              const hadUnreachable = Boolean(latest.unreachableSince);
              latest.unreachableSince = undefined;
              if (shouldOverwriteDlnaSessionPosition(status.status, status.positionSec, latest.positionSec)) {
                latest.positionSec = status.positionSec;
              }
              if (status.positionSec >= 2) {
                latest.maxObservedPosSec = Math.max(latest.maxObservedPosSec || 0, status.positionSec);
              }
              if (status.durationSec > 0) {
                latest.durationSec = status.durationSec;
              }
              latest.status = status.status;
              latest.updatedAt = now;
              if (status.status === 'playing' || status.status === 'paused') {
                latest.idleSince = undefined;
                const prevSavedPos =
                  typeof latest.lastProgressSavedPosSec === 'number'
                    ? latest.lastProgressSavedPosSec
                    : -1;
                const posForSave = resolveDlnaPersistedPosition({
                  action: status.status === 'paused' ? 'pause' : 'status',
                  livePositionSec: status.positionSec,
                  liveStatus: status.status,
                  sessionPositionSec: latest.positionSec,
                  maxObservedPosSec: latest.maxObservedPosSec,
                  durationSec: latest.durationSec,
                });
                const forcePauseSave =
                  status.status === 'paused' &&
                  (prevStatus !== 'paused' || Math.abs(posForSave - prevSavedPos) >= 2);
                const saved = persistDlnaSessionProgress(latest, {
                  positionSec: posForSave,
                  durationSec: latest.durationSec,
                  force: forcePauseSave,
                });
                if (saved || prevStatus !== status.status || hadUnreachable) {
                  persistActiveDlnaSessions();
                }
              }
              if (status.status === 'playing') {
                latest.hasPlayed = true;
                latest.consecutiveIdleCount = 0;
                return;
              }
              if (status.status === 'paused') {
                latest.consecutiveIdleCount = 0;
                return;
              }
              if (status.status === 'idle') {
                const transitionedToIdle = prevStatus === 'playing' || prevStatus === 'paused';
                latest.idleSince = latest.idleSince || now;
                if (transitionedToIdle) {
                  const finalPos = resolveDlnaPersistedPosition({
                    action: 'stop',
                    livePositionSec: status.positionSec,
                    liveStatus: 'idle',
                    sessionPositionSec: latest.positionSec,
                    maxObservedPosSec: latest.maxObservedPosSec,
                    durationSec: latest.durationSec,
                  });
                  persistDlnaSessionProgress(latest, {
                    positionSec: finalPos,
                    durationSec: latest.durationSec,
                    force: true,
                  });
                  persistActiveDlnaSessions();
                } else if (hadUnreachable) {
                  persistActiveDlnaSessions();
                }
                if (shouldExpireDlnaSession(latest, now)) {
                  expireDlnaSession(deviceId, latest);
                  return;
                }
              }
              if (status.status === 'idle' && latest.autoAdvance && latest.hasPlayed) {
                const minPlayedThreshold = Math.min(20, Math.max(5, (latest.durationSec || 60) * 0.15));
                if ((latest.maxObservedPosSec || 0) < minPlayedThreshold) {
                  return;
                }
                latest.consecutiveIdleCount = (latest.consecutiveIdleCount || 0) + 1;
                if (latest.consecutiveIdleCount >= 2) {
                  const catalog = readCatalog();
                  const nextMediaId = resolveNextDlnaMediaId(latest, catalog);
                  if (!nextMediaId) {
                    latest.consecutiveIdleCount = 0;
                    return;
                  }
                  const nextMedia = catalog.find(
                    (item) => item.id === nextMediaId && item.mediaKind === 'video'
                  );
                  if (!nextMedia) return;
                  if (latest.durationSec > 0) {
                    persistDlnaSessionProgress(latest, {
                      positionSec: latest.durationSec,
                      durationSec: latest.durationSec,
                      force: true,
                      watchedOverride: true,
                    });
                  }
                  advancingDlnaDevices.add(deviceId);
                  try {
                    await castMediaItemToDlnaInternal({
                      deviceId,
                      mediaItem: nextMedia,
                      requestedServerUrl: latest.serverUrl || '',
                      userId: latest.userId,
                      profileId: latest.profileId,
                      positionSec: 0,
                      status: 'playing',
                      deviceName: latest.deviceName,
                      autoAdvance: true,
                      queueMediaIds: latest.queueMediaIds,
                    });
                  } catch {
                    // Retry cleanly on next poll without disconnecting the TV
                    latest.consecutiveIdleCount = 0;
                  } finally {
                    advancingDlnaDevices.delete(deviceId);
                  }
                }
              }
            } catch {
              const latest = activeDlnaSessions.get(deviceId);
              if (!latest || latest.mediaId !== record.mediaId) return;
              const now = Date.now();
              const firstUnreachable = !latest.unreachableSince;
              latest.unreachableSince = latest.unreachableSince || now;
              if (firstUnreachable) {
                const finalPos = resolveDlnaPersistedPosition({
                  action: 'stop',
                  liveStatus: 'idle',
                  sessionPositionSec: latest.positionSec,
                  maxObservedPosSec: latest.maxObservedPosSec,
                  durationSec: latest.durationSec,
                });
                if (finalPos >= 2 && latest.durationSec > 0) {
                  persistDlnaSessionProgress(latest, {
                    positionSec: finalPos,
                    durationSec: latest.durationSec,
                    force: true,
                  });
                }
                persistActiveDlnaSessions();
              }
              if (shouldExpireDlnaSession(latest, now)) {
                expireDlnaSession(deviceId, latest);
              }
            }
          })();
        }
      }, 5000);
      dlnaWatcherTimer.unref?.();
    }
    startPassiveSsdpListener();
  };

  const listenHost = process.platform === 'win32' ? undefined : '0.0.0.0';
  const startListening = () => {
    if (listenHost) {
      httpServer.listen(PORT, listenHost, onListening);
    } else {
      httpServer.listen(PORT, onListening);
    }
  };

  let bindRetries = 0;
  const maxBindRetries = 8;
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && bindRetries < maxBindRetries && !shuttingDown) {
      bindRetries += 1;
      console.warn(
        `Port ${PORT} busy (EADDRINUSE), retrying (${bindRetries}/${maxBindRetries})...`
      );
      setTimeout(() => {
        try {
          httpServer.close();
        } catch {
          // Ignore close error before retry
        }
        startListening();
      }, 400);
      return;
    }
    console.error(`PlayOn HTTP server error on port ${PORT}:`, err);
    process.exit(1);
  });

  startListening();
}

startServer().catch((err) => {
  console.error('Failed to start PlayOn server:', err);
  process.exit(1);
});
