import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AdminRamStats,
  AdminStorageDirectory,
  AdminStorageDisk,
  HostFolderEntry,
  MediaItem,
} from '../src/types/media.ts';

const execFileAsync = promisify(execFile);

interface DiscoveredVolume {
  id: string;
  mountPoint: string;
  mountLabel: string;
  diskType: string;
  hardwareModel: string | null;
  filesystem: string | null;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
}

interface RamSmbiosInfo {
  installedBytes: number | null;
  ddrType: string | null;
  speedMhz: number | null;
  moduleCount: number | null;
  moduleSizeSummary: string | null;
}

const VOLUME_CACHE_TTL_MS = 120_000;
const RAM_SMBIOS_CACHE_TTL_MS = 5 * 60_000;

let cachedVolumes: DiscoveredVolume[] = [];
let cachedVolumesAt = 0;
let volumesInFlight: Promise<DiscoveredVolume[]> | null = null;

let cachedRamSmbios: RamSmbiosInfo = {
  installedBytes: null,
  ddrType: null,
  speedMhz: null,
  moduleCount: null,
  moduleSizeSummary: null,
};
let cachedRamSmbiosAt = 0;
let ramSmbiosInFlight: Promise<RamSmbiosInfo> | null = null;

function toPercent(part: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const pct = (part / total) * 100;
  return Number(Math.min(100, Math.max(0, pct)).toFixed(1));
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPathWithinPrefix(candidatePath: string, prefixPath: string): boolean {
  const normCandidate = normalizePathForCompare(candidatePath);
  const normPrefix = normalizePathForCompare(prefixPath);
  if (normCandidate === normPrefix) return true;
  const sep = normPrefix.endsWith(path.sep) ? '' : path.sep;
  return normCandidate.startsWith(normPrefix + sep);
}

function classifyWindowsDiskType(input: {
  driveTypeCode?: number;
  busType?: string;
  mediaType?: string;
  model?: string;
}): string {
  if (input.driveTypeCode === 4) return 'Réseau / NAS';
  const bus = (input.busType || '').trim().toLowerCase();
  const media = (input.mediaType || '').trim().toLowerCase();
  const model = (input.model || '').trim().toLowerCase();

  if (bus.includes('nvme') || model.includes('nvme')) return 'NVMe';
  if (bus.includes('usb')) {
    if (media.includes('ssd')) return 'SSD USB';
    if (media.includes('hdd')) return 'HDD USB';
    return 'USB';
  }
  if (media.includes('ssd') || model.includes('ssd') || bus.includes('sata') && model.includes('solid')) {
    return 'SSD';
  }
  if (media.includes('hdd')) return 'HDD';
  if (input.driveTypeCode === 2) return 'Amovible';
  if (bus === 'filebackedvirtual') return 'Disque virtuel';
  return 'Disque local';
}

function classifyLinuxDiskType(input: {
  filesystem?: string;
  tran?: string;
  rota?: boolean | number | string | null;
  name?: string;
  model?: string;
}): string {
  const fsLower = (input.filesystem || '').toLowerCase();
  const tran = (input.tran || '').toLowerCase();
  const name = (input.name || '').toLowerCase();
  const model = (input.model || '').toLowerCase();

  if (fsLower === 'cifs' || fsLower === 'nfs' || fsLower === 'nfs4' || fsLower === 'smbfs' || fsLower === 'fuse.sshfs') {
    return 'Réseau / NAS';
  }
  if (tran === 'nvme' || name.startsWith('nvme') || model.includes('nvme')) return 'NVMe';
  if (tran === 'usb') return 'USB';
  if (input.rota === false || input.rota === 0 || input.rota === '0' || model.includes('ssd')) {
    return 'SSD';
  }
  if (input.rota === true || input.rota === 1 || input.rota === '1') return 'HDD';
  if (fsLower === 'overlay') return 'Système';
  return 'Disque local';
}

function formatMountDisplayLabel(mountPoint: string, volumeName?: string | null): string {
  const cleanName = (volumeName || '').trim();
  if (process.platform === 'win32') {
    const cleanMount = mountPoint.replace(/\\+$/, '') + '\\';
    return cleanName ? `${cleanMount} (${cleanName})` : `${cleanMount} (Disque local)`;
  }
  if (cleanName) return `${mountPoint} (${cleanName})`;
  if (mountPoint === '/') return '/ (Système principal)';
  return mountPoint;
}

function probeStatfs(targetPath: string): { totalBytes: number; freeBytes: number } | null {
  try {
    const stats = fs.statfsSync(targetPath);
    const bsize = Number(stats.bsize) || 0;
    const blocks = Number(stats.blocks) || 0;
    const bavail = Number(stats.bavail) || 0;
    const totalBytes = Math.max(0, blocks * bsize);
    const freeBytes = Math.max(0, Math.min(totalBytes, bavail * bsize));
    if (totalBytes <= 0) return null;
    return { totalBytes, freeBytes };
  } catch {
    return null;
  }
}

async function discoverWindowsVolumes(): Promise<DiscoveredVolume[]> {
  const psScript = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    '$logical = Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -in 2,3,4 -and $_.Size -gt 0 }',
    '$vols = @{}',
    'foreach ($v in (Get-Volume)) { if ($v.DriveLetter) { $vols[$v.DriveLetter.ToString().ToUpper()] = $v } }',
    '$partByLetter = @{}',
    'foreach ($p in (Get-Partition)) { if ($p.DriveLetter) { $partByLetter[$p.DriveLetter.ToString().ToUpper()] = $p } }',
    '$disksByNum = @{}',
    'foreach ($d in (Get-Disk)) { $disksByNum[[int]$d.Number] = $d }',
    '$physById = @{}',
    'foreach ($pd in (Get-PhysicalDisk)) { if ($null -ne $pd.DeviceId) { $physById[[string]$pd.DeviceId] = $pd } }',
    '$out = foreach ($ld in $logical) {',
    '  $dl = $ld.DeviceID',
    "  $letter = ($dl -replace ':.*$','').ToUpper()",
    '  $v = $vols[$letter]',
    '  $part = $partByLetter[$letter]',
    '  $d = if ($part) { $disksByNum[[int]$part.DiskNumber] } else { $null }',
    '  $pd = if ($d) { $physById[[string]$d.Number] } else { $null }',
    '  [PSCustomObject]@{',
    '    mountPoint = "$dl\\"',
    "    volumeName = if ($ld.VolumeName) { [string]$ld.VolumeName } elseif ($v -and $v.FileSystemLabel) { [string]$v.FileSystemLabel } else { '' }",
    '    driveTypeCode = [int]$ld.DriveType',
    "    filesystem = if ($ld.FileSystem) { [string]$ld.FileSystem } elseif ($v -and $v.FileSystem) { [string]$v.FileSystem } else { '' }",
    '    totalBytes = [double]$ld.Size',
    '    freeBytes = [double]$ld.FreeSpace',
    "    model = if ($d -and $d.Model) { [string]$d.Model } elseif ($pd -and $pd.FriendlyName) { [string]$pd.FriendlyName } else { '' }",
    "    busType = if ($d -and $d.BusType) { [string]$d.BusType } elseif ($pd -and $pd.BusType) { [string]$pd.BusType } else { '' }",
    "    mediaType = if ($pd -and $pd.MediaType) { [string]$pd.MediaType } else { '' }",
    '  }',
    '}',
    '@($out) | ConvertTo-Json -Compress',
  ].join('\n');

  const results: DiscoveredVolume[] = [];

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { timeout: 5000, windowsHide: true, maxBuffer: 1024 * 1024 }
    );
    const trimmed = (stdout || '').trim();
    if (trimmed) {
      const parsed = JSON.parse(trimmed) as unknown;
      const items = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : [];
      for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const row = raw as Record<string, unknown>;
        const mountPoint = typeof row.mountPoint === 'string' ? row.mountPoint.trim() : '';
        const totalBytes = Number(row.totalBytes) || 0;
        const freeBytes = Math.max(0, Math.min(totalBytes, Number(row.freeBytes) || 0));
        if (!mountPoint || totalBytes <= 0) continue;

        const volumeName = typeof row.volumeName === 'string' ? row.volumeName.trim() : '';
        const filesystem = typeof row.filesystem === 'string' && row.filesystem.trim() ? row.filesystem.trim() : null;
        const model = typeof row.model === 'string' && row.model.trim() ? row.model.trim() : null;
        const driveTypeCode = Number(row.driveTypeCode) || 3;
        const busType = typeof row.busType === 'string' ? row.busType : '';
        const mediaType = typeof row.mediaType === 'string' ? row.mediaType : '';

        results.push({
          id: `win-${mountPoint.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}`,
          mountPoint,
          mountLabel: formatMountDisplayLabel(mountPoint, volumeName),
          diskType: classifyWindowsDiskType({
            driveTypeCode,
            busType,
            mediaType,
            model: model || undefined,
          }),
          hardwareModel: model,
          filesystem,
          totalBytes,
          freeBytes,
          usedBytes: Math.max(0, totalBytes - freeBytes),
        });
      }
    }
  } catch {
    // Fallback below probes drive letters directly via fs.statfsSync
  }

  if (results.length > 0) {
    return results.sort((a, b) => a.mountPoint.localeCompare(b.mountPoint));
  }

  // Fallback: probe C..Z (then A..B) using Node fs.statfsSync
  const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZAB'.split('');
  for (const letter of letters) {
    const driveRoot = `${letter}:\\`;
    const stat = probeStatfs(driveRoot);
    if (!stat) continue;
    results.push({
      id: `win-${letter.toLowerCase()}`,
      mountPoint: driveRoot,
      mountLabel: formatMountDisplayLabel(driveRoot),
      diskType: 'Disque local',
      hardwareModel: null,
      filesystem: null,
      totalBytes: stat.totalBytes,
      freeBytes: stat.freeBytes,
      usedBytes: Math.max(0, stat.totalBytes - stat.freeBytes),
    });
  }

  return results.sort((a, b) => a.mountPoint.localeCompare(b.mountPoint));
}

const LINUX_IGNORED_FS = new Set([
  'tmpfs',
  'devtmpfs',
  'proc',
  'sysfs',
  'cgroup',
  'cgroup2',
  'devpts',
  'squashfs',
  'debugfs',
  'tracefs',
  'securityfs',
  'pstore',
  'bpf',
  'hugetlbfs',
  'mqueue',
  'ramfs',
  'autofs',
  'efivarfs',
  'binfmt_misc',
  'configfs',
  'rpc_pipefs',
  'fuse.portal',
  'fusectl',
  'nsfs',
]);

function isIgnoredLinuxSubmount(mountPoint: string, protectedPaths: string[]): boolean {
  if (mountPoint === '/') return false;
  if (protectedPaths.some((p) => isPathWithinPrefix(p, mountPoint))) return false;
  return (
    mountPoint === '/dev' ||
    mountPoint.startsWith('/dev/') ||
    mountPoint === '/proc' ||
    mountPoint.startsWith('/proc/') ||
    mountPoint === '/sys' ||
    mountPoint.startsWith('/sys/') ||
    mountPoint === '/run' ||
    mountPoint.startsWith('/run/') ||
    mountPoint === '/tmp' ||
    mountPoint.startsWith('/tmp/') ||
    mountPoint === '/var/log' ||
    mountPoint.startsWith('/var/log/') ||
    mountPoint.startsWith('/snap/') ||
    mountPoint.startsWith('/etc/')
  );
}

interface LsblkEntry {
  name?: string;
  mountpoint?: string | null;
  model?: string | null;
  rota?: boolean | number | string | null;
  tran?: string | null;
  fstype?: string | null;
  children?: LsblkEntry[];
}

async function readLinuxLsblkMap(): Promise<Map<string, LsblkEntry>> {
  const byMount = new Map<string, LsblkEntry>();
  try {
    const { stdout } = await execFileAsync(
      'lsblk',
      ['-J', '-b', '-o', 'NAME,MOUNTPOINT,MODEL,ROTA,TRAN,FSTYPE'],
      { timeout: 2500, maxBuffer: 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout || '{}') as { blockdevices?: LsblkEntry[] };
    const walk = (node: LsblkEntry, inherited?: LsblkEntry) => {
      const merged: LsblkEntry = {
        name: node.name || inherited?.name,
        model: node.model?.trim() || inherited?.model?.trim() || null,
        rota: node.rota ?? inherited?.rota ?? null,
        tran: node.tran?.trim() || inherited?.tran?.trim() || null,
        fstype: node.fstype?.trim() || inherited?.fstype?.trim() || null,
        mountpoint: node.mountpoint || null,
      };
      if (merged.mountpoint) {
        byMount.set(merged.mountpoint, merged);
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          walk(child, merged);
        }
      }
    };
    for (const dev of parsed.blockdevices || []) {
      walk(dev);
    }
  } catch {
    // lsblk optional
  }
  return byMount;
}

async function discoverLinuxVolumes(protectedPaths: string[]): Promise<DiscoveredVolume[]> {
  const lsblkByMount = await readLinuxLsblkMap();
  const results: DiscoveredVolume[] = [];
  const seenMounts = new Set<string>();
  const seenDevices = new Set<string>();

  let dfStdout = '';
  try {
    const res = await execFileAsync('df', ['-kPT'], {
      timeout: 3000,
      maxBuffer: 1024 * 1024,
    });
    dfStdout = res.stdout || '';
  } catch (err) {
    dfStdout = typeof (err as { stdout?: unknown })?.stdout === 'string'
      ? ((err as { stdout: string }).stdout || '')
      : '';
  }

  try {
    const lines = dfStdout.split(/\r?\n/).slice(1);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      // Columns: Filesystem Type 1024-blocks Used Available Capacity Mounted-on
      const match = trimmed.match(/^(\S+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\S+\s+(.+)$/);
      if (!match) continue;
      const [, sourceDevice, fsType, blocksStr, usedStr, availStr, rawMount] = match;
      const mountPoint = rawMount.trim();
      const fsLower = fsType.toLowerCase();

      if (LINUX_IGNORED_FS.has(fsLower)) continue;
      if (isIgnoredLinuxSubmount(mountPoint, protectedPaths)) continue;
      if (seenMounts.has(mountPoint)) continue;

      const blocksKb = Number(blocksStr) || 0;
      const usedKb = Number(usedStr) || 0;
      const availKb = Number(availStr) || 0;
      const totalBytes = blocksKb * 1024;
      const freeBytes = availKb * 1024;
      const usedBytes = Math.min(totalBytes, Math.max(0, usedKb * 1024));
      if (totalBytes <= 0) continue;

      // Avoid showing bind mounts of the exact same physical block device twice
      if (sourceDevice.startsWith('/dev/') && seenDevices.has(sourceDevice)) {
        continue;
      }

      seenMounts.add(mountPoint);
      if (sourceDevice.startsWith('/dev/')) {
        seenDevices.add(sourceDevice);
      }

      const blk = lsblkByMount.get(mountPoint);
      results.push({
        id: `posix-${mountPoint === '/' ? 'root' : mountPoint.replace(/[^a-zA-Z0-9]/g, '_')}`,
        mountPoint,
        mountLabel: formatMountDisplayLabel(mountPoint),
        diskType: classifyLinuxDiskType({
          filesystem: fsType,
          tran: blk?.tran || undefined,
          rota: blk?.rota,
          name: blk?.name || sourceDevice,
          model: blk?.model || undefined,
        }),
        hardwareModel: blk?.model || (sourceDevice.startsWith('/dev/') ? sourceDevice : null),
        filesystem: fsType.toUpperCase(),
        totalBytes,
        freeBytes,
        usedBytes: totalBytes > 0 ? Math.max(0, totalBytes - freeBytes) : usedBytes,
      });
    }
  } catch {
    // Fallback below
  }

  if (results.length === 0) {
    const stat = probeStatfs('/');
    if (stat) {
      results.push({
        id: 'posix-root',
        mountPoint: '/',
        mountLabel: formatMountDisplayLabel('/'),
        diskType: 'Système',
        hardwareModel: null,
        filesystem: null,
        totalBytes: stat.totalBytes,
        freeBytes: stat.freeBytes,
        usedBytes: Math.max(0, stat.totalBytes - stat.freeBytes),
      });
    }
  }

  return results.sort((a, b) => a.mountPoint.localeCompare(b.mountPoint));
}

async function discoverMacVolumes(protectedPaths: string[]): Promise<DiscoveredVolume[]> {
  const results: DiscoveredVolume[] = [];
  const seenMounts = new Set<string>();

  let macDfStdout = '';
  try {
    const res = await execFileAsync('df', ['-kP'], {
      timeout: 3000,
      maxBuffer: 1024 * 1024,
    });
    macDfStdout = res.stdout || '';
  } catch (err) {
    macDfStdout = typeof (err as { stdout?: unknown })?.stdout === 'string'
      ? ((err as { stdout: string }).stdout || '')
      : '';
  }

  try {
    const lines = macDfStdout.split(/\r?\n/).slice(1);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const match = trimmed.match(/^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\S+\s+(.+)$/);
      if (!match) continue;
      const [, sourceDevice, blocksStr, , availStr, rawMount] = match;
      const mountPoint = rawMount.trim();
      if (sourceDevice === 'devfs' || sourceDevice.startsWith('map')) continue;
      if (
        mountPoint.startsWith('/System/Volumes/') &&
        !protectedPaths.some((p) => isPathWithinPrefix(p, mountPoint))
      ) {
        continue;
      }
      if (seenMounts.has(mountPoint)) continue;
      seenMounts.add(mountPoint);

      const totalBytes = (Number(blocksStr) || 0) * 1024;
      const freeBytes = (Number(availStr) || 0) * 1024;
      if (totalBytes <= 0) continue;

      const volumeName = mountPoint.startsWith('/Volumes/')
        ? path.basename(mountPoint)
        : undefined;

      results.push({
        id: `mac-${mountPoint === '/' ? 'root' : mountPoint.replace(/[^a-zA-Z0-9]/g, '_')}`,
        mountPoint,
        mountLabel: formatMountDisplayLabel(mountPoint, volumeName),
        diskType: mountPoint.startsWith('/Volumes/') ? 'Externe / Volume' : 'SSD',
        hardwareModel: sourceDevice.startsWith('/dev/') ? sourceDevice : null,
        filesystem: 'APFS',
        totalBytes,
        freeBytes,
        usedBytes: Math.max(0, totalBytes - freeBytes),
      });
    }
  } catch {
    // Fallback below
  }

  if (results.length === 0) {
    const stat = probeStatfs('/');
    if (stat) {
      results.push({
        id: 'mac-root',
        mountPoint: '/',
        mountLabel: formatMountDisplayLabel('/'),
        diskType: 'SSD',
        hardwareModel: null,
        filesystem: 'APFS',
        totalBytes: stat.totalBytes,
        freeBytes: stat.freeBytes,
        usedBytes: Math.max(0, stat.totalBytes - stat.freeBytes),
      });
    }
  }

  return results.sort((a, b) => a.mountPoint.localeCompare(b.mountPoint));
}

async function discoverAllHostVolumes(protectedPaths: string[]): Promise<DiscoveredVolume[]> {
  if (process.platform === 'win32') {
    return discoverWindowsVolumes();
  }
  if (process.platform === 'darwin') {
    return discoverMacVolumes(protectedPaths);
  }
  return discoverLinuxVolumes(protectedPaths);
}

async function getCachedHostVolumes(protectedPaths: string[]): Promise<DiscoveredVolume[]> {
  const now = Date.now();
  if (cachedVolumes.length > 0 && now - cachedVolumesAt < VOLUME_CACHE_TTL_MS) {
    return cachedVolumes;
  }

  if (!volumesInFlight) {
    volumesInFlight = discoverAllHostVolumes(protectedPaths)
      .then((vols) => {
        cachedVolumes = vols;
        cachedVolumesAt = Date.now();
        return vols;
      })
      .finally(() => {
        volumesInFlight = null;
      });
  }

  if (cachedVolumes.length > 0) {
    return cachedVolumes;
  }

  return volumesInFlight;
}

function mapSmbiosDdrType(code: number): string | null {
  switch (code) {
    case 20:
      return 'DDR';
    case 21:
      return 'DDR2';
    case 24:
      return 'DDR3';
    case 26:
      return 'DDR4';
    case 34:
    case 35:
      return 'DDR5';
    default:
      return null;
  }
}

async function probeRamSmbios(): Promise<RamSmbiosInfo> {
  if (process.platform !== 'win32') {
    return cachedRamSmbios;
  }
  const psScript = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    '@((Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,Speed,ConfiguredClockSpeed,SMBIOSMemoryType,MemoryType)) | ConvertTo-Json -Compress',
  ].join('\n');
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { timeout: 4000, windowsHide: true, maxBuffer: 512 * 1024 }
    );
    const trimmed = (stdout || '').trim();
    if (!trimmed) return cachedRamSmbios;
    const parsed = JSON.parse(trimmed) as unknown;
    const modules = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? [parsed]
        : [];
    if (modules.length === 0) return cachedRamSmbios;

    let installedBytes = 0;
    let speedMhz: number | null = null;
    let ddrType: string | null = null;
    const capacitiesGb: number[] = [];

    for (const raw of modules) {
      if (!raw || typeof raw !== 'object') continue;
      const m = raw as Record<string, unknown>;
      const cap = Number(m.Capacity) || 0;
      if (cap > 0) {
        installedBytes += cap;
        capacitiesGb.push(Math.round(cap / 1024 ** 3));
      }
      const spd = Number(m.ConfiguredClockSpeed) || Number(m.Speed) || 0;
      if (spd > 0 && (!speedMhz || spd > speedMhz)) {
        speedMhz = spd;
      }
      const smbiosType = Number(m.SMBIOSMemoryType) || Number(m.MemoryType) || 0;
      if (!ddrType && smbiosType > 0) {
        ddrType = mapSmbiosDdrType(smbiosType);
      }
    }

    const allSameSize =
      capacitiesGb.length > 0 && capacitiesGb.every((v) => v === capacitiesGb[0]);
    const moduleSizeSummary =
      capacitiesGb.length === 0
        ? null
        : allSameSize
          ? `${capacitiesGb.length} × ${capacitiesGb[0]} Go`
          : capacitiesGb.map((v) => `${v} Go`).join(' + ');

    return {
      installedBytes: installedBytes > 0 ? installedBytes : null,
      ddrType,
      speedMhz,
      moduleCount: capacitiesGb.length || null,
      moduleSizeSummary,
    };
  } catch {
    return cachedRamSmbios;
  }
}

export async function getHostRamStats(): Promise<AdminRamStats> {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const processRssBytes = process.memoryUsage().rss;

  const now = Date.now();
  if (now - cachedRamSmbiosAt >= RAM_SMBIOS_CACHE_TTL_MS && !ramSmbiosInFlight) {
    ramSmbiosInFlight = probeRamSmbios()
      .then((info) => {
        cachedRamSmbios = info;
        cachedRamSmbiosAt = Date.now();
        return info;
      })
      .finally(() => {
        ramSmbiosInFlight = null;
      });
  }

  // Wait briefly on initial load on Windows if not yet populated
  if (process.platform === 'win32' && cachedRamSmbiosAt === 0 && ramSmbiosInFlight) {
    await Promise.race([
      ramSmbiosInFlight,
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  }

  return {
    totalBytes,
    installedBytes: cachedRamSmbios.installedBytes ?? totalBytes,
    freeBytes,
    usedBytes,
    usedPercent: toPercent(usedBytes, totalBytes),
    processRssBytes,
    ddrType: cachedRamSmbios.ddrType,
    speedMhz: cachedRamSmbios.speedMhz,
    moduleCount: cachedRamSmbios.moduleCount,
    moduleSizeSummary: cachedRamSmbios.moduleSizeSummary,
  };
}

export interface HostStorageContext {
  storageRoot: string;
  uploadsDir: string;
  hostFolders: HostFolderEntry[];
  catalog: MediaItem[];
  resolveMediaFilePath: (item: MediaItem, folders: HostFolderEntry[]) => string | null;
}

export async function getHostStorageDisks(
  ctx: HostStorageContext
): Promise<AdminStorageDisk[]> {
  const trackedDirs: AdminStorageDirectory[] = [];
  const resolvedMediaPaths = ctx.catalog.map((item) => {
    if (item.sourcePath) {
      return path.resolve(item.sourcePath);
    }
    if (item.filename && !item.filename.includes('\0') && !path.isAbsolute(item.filename)) {
      return path.resolve(ctx.uploadsDir, item.filename);
    }
    return null;
  });

  // Main PlayOn server storage root
  const storageMediaCount = resolvedMediaPaths.filter(
    (p) => p && isPathWithinPrefix(p, ctx.storageRoot)
  ).length;
  trackedDirs.push({
    path: path.resolve(ctx.storageRoot),
    label: 'Stockage principal PlayOn',
    role: 'server-storage',
    mediaCount: storageMediaCount,
    exists: fs.existsSync(ctx.storageRoot),
  });

  // Registered host folders
  for (const folder of ctx.hostFolders) {
    const resolvedFolder = path.resolve(folder.path);
    const folderMediaCount = resolvedMediaPaths.filter(
      (p) => p && isPathWithinPrefix(p, resolvedFolder)
    ).length;
    trackedDirs.push({
      path: resolvedFolder,
      label: folder.label || path.basename(resolvedFolder) || resolvedFolder,
      role: 'host-folder',
      category: folder.defaultCategory,
      mediaCount: folderMediaCount,
      exists: fs.existsSync(resolvedFolder),
    });
  }

  const protectedPaths = trackedDirs.map((d) => d.path);
  const volumes = await getCachedHostVolumes(protectedPaths);

  const diskBuckets = volumes.map((vol) => {
    const liveStat = probeStatfs(vol.mountPoint);
    const totalBytes = liveStat ? liveStat.totalBytes : vol.totalBytes;
    const freeBytes = liveStat ? liveStat.freeBytes : vol.freeBytes;
    const usedBytes = Math.max(0, totalBytes - freeBytes);

    return {
      volume: vol,
      disk: {
        id: vol.id,
        mountLabel: vol.mountLabel,
        diskType: vol.diskType,
        hardwareModel: vol.hardwareModel,
        filesystem: vol.filesystem,
        totalBytes,
        usedBytes,
        freeBytes,
        usedPercent: toPercent(usedBytes, totalBytes),
        freePercent: toPercent(freeBytes, totalBytes),
        directories: [] as AdminStorageDirectory[],
      } satisfies AdminStorageDisk,
    };
  });

  // Attach each PlayOn directory to the disk with the longest matching mount prefix
  for (const dir of trackedDirs) {
    let bestBucket: (typeof diskBuckets)[number] | null = null;
    let bestPrefixLen = -1;

    for (const bucket of diskBuckets) {
      if (isPathWithinPrefix(dir.path, bucket.volume.mountPoint)) {
        const prefixLen = normalizePathForCompare(bucket.volume.mountPoint).length;
        if (prefixLen > bestPrefixLen) {
          bestPrefixLen = prefixLen;
          bestBucket = bucket;
        }
      }
    }

    if (bestBucket) {
      bestBucket.disk.directories.push(dir);
    }
  }

  return diskBuckets.map((b) => b.disk);
}
