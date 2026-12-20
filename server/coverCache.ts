import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import type { MediaItem } from '../src/types/media.ts';
import { detectImageMagicFormat } from './imageUpload.ts';
import { getFfmpegBinaryPath } from './transcoder.ts';

const execFileAsync = promisify(execFile);

interface CachedCoverEntry {
  buffer: Buffer;
  contentType: string;
  etag: string;
  size: number;
}

const MAX_RAM_ENTRIES = 800;
const MAX_RAM_BYTES = 48 * 1024 * 1024;
const MAX_SINGLE_RAM_ENTRY = 512 * 1024;
const SMALL_ORIGINAL_SKIP_RESIZE_BYTES = 42 * 1024;
const MAX_CONCURRENT_THUMB_JOBS = 4;
const MAX_DISK_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_DISK_CACHE_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const STALE_CACHE_TEMP_AGE_MS = 60 * 60 * 1000;

const ramCoverCache = new Map<string, CachedCoverEntry>();
let ramCacheBytes = 0;
interface PersistentCoverCacheEntry {
  size: number;
  lastUsedAt: number;
}

interface PersistentCoverCacheState {
  bytes: number;
  entries: Map<string, PersistentCoverCacheEntry>;
}

const persistentCoverCaches = new Map<string, PersistentCoverCacheState>();

const inFlightResizes = new Map<string, Promise<string | null>>();
const inFlightExtDownloads = new Map<string, Promise<string | null>>();
const failedExtCache = new Map<string, number>();
const failedThumbCache = new Map<string, number>();
const FAILED_THUMB_TTL_MS = 10 * 60 * 1000;
const FAILED_EXT_TTL_MS = 15 * 60 * 1000;
const MAX_FAILED_EXT_ENTRIES = 500;
const FALLBACK_EXT_COVER_SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 540" width="360" height="540">` +
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0%" stop-color="#1B2232"/>` +
    `<stop offset="55%" stop-color="#121724"/>` +
    `<stop offset="100%" stop-color="#090B10"/>` +
    `</linearGradient></defs>` +
    `<rect width="360" height="540" fill="url(#bg)"/>` +
    `<circle cx="180" cy="270" r="34" fill="rgba(251,146,60,0.12)" stroke="rgba(251,146,60,0.45)" stroke-width="2"/>` +
    `<polygon points="170,254 170,286 198,270" fill="#FB923C"/>` +
    `</svg>`,
  'utf8'
);

let activeThumbJobs = 0;
const thumbWaitQueue: Array<() => void> = [];

let cachedFfmpegBin: string | null = null;
function resolveFfmpegCached(): string | null {
  if (!cachedFfmpegBin) {
    cachedFfmpegBin = getFfmpegBinaryPath();
  }
  return cachedFfmpegBin;
}

function withThumbSlot<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeThumbJobs += 1;
      Promise.resolve()
        .then(task)
        .then(resolve, reject)
        .finally(() => {
          activeThumbJobs = Math.max(0, activeThumbJobs - 1);
          const next = thumbWaitQueue.shift();
          if (next) next();
        });
    };

    if (activeThumbJobs < MAX_CONCURRENT_THUMB_JOBS) {
      run();
    } else {
      thumbWaitQueue.push(run);
    }
  });
}

function snapRequestedWidth(rawWidth: unknown): 360 | 960 | null {
  const num = Number(rawWidth);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (num <= 520) return 360;
  if (num <= 1100) return 960;
  return null;
}

function getMimeFromFilename(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.avif') return 'image/avif';
  if (ext === '.heic' || ext === '.heif') return 'image/heic';
  if (ext === '.bmp') return 'image/bmp';
  if (ext === '.tif' || ext === '.tiff') return 'image/tiff';
  if (ext === '.ico') return 'image/x-icon';
  return 'image/jpeg';
}

function getRamEntry(key: string): CachedCoverEntry | null {
  const hit = ramCoverCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  ramCoverCache.delete(key);
  ramCoverCache.set(key, hit);
  return hit;
}

function setRamEntry(key: string, buffer: Buffer, contentType: string): CachedCoverEntry | null {
  if (buffer.length === 0 || buffer.length > MAX_SINGLE_RAM_ENTRY) return null;
  const existing = ramCoverCache.get(key);
  if (existing) {
    ramCacheBytes -= existing.size;
    ramCoverCache.delete(key);
  }
  while (
    ramCoverCache.size >= MAX_RAM_ENTRIES ||
    ramCacheBytes + buffer.length > MAX_RAM_BYTES
  ) {
    const oldestKey = ramCoverCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = ramCoverCache.get(oldestKey);
    ramCoverCache.delete(oldestKey);
    if (oldest) ramCacheBytes -= oldest.size;
  }

  const etag = `"${crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 20)}"`;
  const entry: CachedCoverEntry = {
    buffer,
    contentType,
    etag,
    size: buffer.length,
  };
  ramCoverCache.set(key, entry);
  ramCacheBytes += entry.size;
  return entry;
}

function sendCachedBuffer(req: Request, res: Response, entry: CachedCoverEntry): void {
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('ETag', entry.etag);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.headers['if-none-match'] === entry.etag) {
    res.status(304).end();
    return;
  }
  res.setHeader('Content-Type', entry.contentType);
  res.setHeader('Content-Length', String(entry.size));
  res.send(entry.buffer);
}

function getThumbsDir(coversDir: string): string {
  return path.join(coversDir, '.thumbs');
}

function getExtCacheDir(coversDir: string): string {
  return path.join(coversDir, '.ext');
}

function unlinkPersistentCacheFile(
  state: PersistentCoverCacheState,
  filePath: string
): void {
  const entry = state.entries.get(filePath);
  if (!entry) return;
  try {
    fs.unlinkSync(filePath);
    state.bytes -= entry.size;
    state.entries.delete(filePath);
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      state.bytes -= entry.size;
      state.entries.delete(filePath);
      return;
    }
    console.warn(`[PlayOn] Could not evict cached cover ${filePath}:`, error);
  }
}

function prunePersistentCoverCache(
  state: PersistentCoverCacheState,
  keepPath?: string
): void {
  const now = Date.now();
  const entries = [...state.entries.entries()].sort(
    ([, a], [, b]) => a.lastUsedAt - b.lastUsedAt
  );
  for (const [filePath, entry] of entries) {
    if (
      filePath !== keepPath &&
      now - entry.lastUsedAt > MAX_DISK_CACHE_AGE_MS
    ) {
      unlinkPersistentCacheFile(state, filePath);
    }
  }

  for (const [filePath] of entries) {
    if (state.bytes <= MAX_DISK_CACHE_BYTES) break;
    if (filePath !== keepPath) unlinkPersistentCacheFile(state, filePath);
  }
}

function getPersistentCoverCacheState(coversDir: string): PersistentCoverCacheState {
  const cacheRoot = path.resolve(coversDir);
  const existing = persistentCoverCaches.get(cacheRoot);
  if (existing) return existing;

  const state: PersistentCoverCacheState = { bytes: 0, entries: new Map() };
  persistentCoverCaches.set(cacheRoot, state);

  const now = Date.now();
  for (const cacheDir of [getThumbsDir(cacheRoot), getExtCacheDir(cacheRoot)]) {
    if (!fs.existsSync(cacheDir)) continue;
    let names: string[];
    try {
      names = fs.readdirSync(cacheDir);
    } catch {
      continue;
    }
    for (const name of names) {
      const filePath = path.join(cacheDir, name);
      try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile()) continue;
        if (
          name.includes('.tmp') &&
          now - stat.mtimeMs > STALE_CACHE_TEMP_AGE_MS
        ) {
          fs.unlinkSync(filePath);
          continue;
        }
        state.entries.set(filePath, {
          size: stat.size,
          lastUsedAt: stat.mtimeMs,
        });
        state.bytes += stat.size;
      } catch {
        // Ignore cache files that disappear during startup scanning.
      }
    }
  }

  prunePersistentCoverCache(state);
  return state;
}

function touchPersistentCacheFile(coversDir: string, filePath: string): void {
  const state = getPersistentCoverCacheState(coversDir);
  let entry = state.entries.get(filePath);
  if (!entry) {
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) return;
      entry = { size: stat.size, lastUsedAt: Date.now() };
      state.entries.set(filePath, entry);
      state.bytes += entry.size;
    } catch {
      return;
    }
  }
  entry.lastUsedAt = Date.now();
}

function registerPersistentCacheFile(coversDir: string, filePath: string): void {
  const state = getPersistentCoverCacheState(coversDir);
  try {
    const stat = fs.statSync(filePath);
    const previous = state.entries.get(filePath);
    if (previous) state.bytes -= previous.size;
    state.entries.set(filePath, { size: stat.size, lastUsedAt: Date.now() });
    state.bytes += stat.size;
    prunePersistentCoverCache(state, filePath);
  } catch {
    // A cache entry that could not be stat'ed will be regenerated on demand.
  }
}

function removePersistentCacheFile(coversDir: string, filePath: string): void {
  unlinkPersistentCacheFile(getPersistentCoverCacheState(coversDir), filePath);
}

async function ensureResizedThumb(
  coversDir: string,
  cachePrefix: string,
  sourcePath: string,
  targetWidth: 360 | 960
): Promise<string | null> {
  getPersistentCoverCacheState(coversDir);
  const safeKey = cachePrefix.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const thumbsDir = getThumbsDir(coversDir);
  const thumbFilename = `${safeKey}__w${targetWidth}.jpg`;
  const thumbPath = path.join(thumbsDir, thumbFilename);

  if (fs.existsSync(thumbPath)) {
    try {
      const stat = fs.statSync(thumbPath);
      if (stat.size > 0) {
        touchPersistentCacheFile(coversDir, thumbPath);
        return thumbPath;
      }
    } catch {
      // Regenerate below
    }
  }

  // Skip resizing SVG vector artwork or already-small images for 360px thumbs
  const sourceExt = path.extname(sourcePath).toLowerCase();
  if (sourceExt === '.svg' || sourceExt === '.ico') {
    return null;
  }
  try {
    const srcStat = fs.statSync(sourcePath);
    if (srcStat.size > 0 && srcStat.size <= SMALL_ORIGINAL_SKIP_RESIZE_BYTES && targetWidth === 360) {
      return null;
    }
  } catch {
    return null;
  }

  const ffmpegBin = resolveFfmpegCached();
  if (!ffmpegBin) return null;

  const flightKey = `${safeKey}__w${targetWidth}`;
  const failedUntil = failedThumbCache.get(flightKey);
  if (failedUntil && failedUntil > Date.now()) return null;
  if (failedUntil) failedThumbCache.delete(flightKey);

  const existingFlight = inFlightResizes.get(flightKey);
  if (existingFlight) return existingFlight;

  const job = withThumbSlot(async () => {
    if (fs.existsSync(thumbPath)) return thumbPath;
    fs.mkdirSync(thumbsDir, { recursive: true });
    const tmpPath = `${thumbPath}.${process.pid}.${Date.now()}.tmp.jpg`;
    try {
      await execFileAsync(
        ffmpegBin,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          sourcePath,
          '-vf',
          `scale='min(${targetWidth},iw)':-2:flags=lanczos,format=yuvj420p`,
          '-frames:v',
          '1',
          '-q:v',
          targetWidth === 360 ? '4' : '3',
          '-f',
          'image2',
          tmpPath,
        ],
        { timeout: 20000, windowsHide: true }
      );
      if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 0) {
        fs.renameSync(tmpPath, thumbPath);
        registerPersistentCacheFile(coversDir, thumbPath);
        failedThumbCache.delete(flightKey);
        return thumbPath;
      }
      failedThumbCache.set(flightKey, Date.now() + FAILED_THUMB_TTL_MS);
      return null;
    } catch {
      failedThumbCache.set(flightKey, Date.now() + FAILED_THUMB_TTL_MS);
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      return null;
    }
  }).finally(() => {
    inFlightResizes.delete(flightKey);
  });

  inFlightResizes.set(flightKey, job);
  return job;
}

function isBlockedExternalHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipKind = net.isIP(lower);
  if (ipKind === 4) {
    const parts = lower.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipKind === 6) {
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('::ffff:')) {
      return isBlockedExternalHost(lower.slice('::ffff:'.length));
    }
  }
  return false;
}

function getExtCacheHash(rawUrl: string): string {
  return crypto.createHash('sha1').update(rawUrl).digest('hex').slice(0, 24);
}

function findExistingExtFile(coversDir: string, hash: string): string | null {
  getPersistentCoverCacheState(coversDir);
  const extDir = getExtCacheDir(coversDir);
  for (const ext of ['.jpg', '.webp', '.png', '.gif', '.avif', '.bmp', '.svg', '.tiff', '.ico', '.heic']) {
    const candidate = path.join(extDir, `ext-${hash}${ext}`);
    if (fs.existsSync(candidate)) {
      try {
        if (fs.statSync(candidate).size > 0) {
          touchPersistentCacheFile(coversDir, candidate);
          return candidate;
        }
      } catch {
        // Ignore stat error
      }
    }
  }
  return null;
}

export function normalizeExternalImageUrl(rawUrl: string): string {
  let raw = (rawUrl || '').trim();
  if (!raw) return '';
  if (raw.startsWith('/https://') || raw.startsWith('/http://')) {
    raw = raw.slice(1);
  }
  if (raw.startsWith('//')) {
    raw = `https:${raw}`;
  } else if (/^https:\/(?!\/)/i.test(raw)) {
    raw = raw.replace(/^https:\//i, 'https://');
  } else if (/^http:\/(?!\/)/i.test(raw)) {
    raw = raw.replace(/^http:\//i, 'http://');
  }
  return raw;
}

async function ensureExternalCoverCached(coversDir: string, rawUrl: string): Promise<string | null> {
  const normalizedUrl = normalizeExternalImageUrl(rawUrl);
  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (isBlockedExternalHost(parsed.hostname)) return null;

  const hash = getExtCacheHash(normalizedUrl);
  const existing = findExistingExtFile(coversDir, hash);
  if (existing) return existing;

  const failedUntil = failedExtCache.get(hash);
  if (failedUntil && failedUntil > Date.now()) {
    return null;
  }
  if (failedUntil) {
    failedExtCache.delete(hash);
  }

  const inflight = inFlightExtDownloads.get(hash);
  if (inflight) return inflight;

  const markFailed = () => {
    if (failedExtCache.size >= MAX_FAILED_EXT_ENTRIES) {
      const oldest = failedExtCache.keys().next().value;
      if (oldest) failedExtCache.delete(oldest);
    }
    failedExtCache.set(hash, Date.now() + FAILED_EXT_TTL_MS);
  };

  const job = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const fetchImage = async (targetUrl: string) =>
        fetch(targetUrl, {
          signal: controller.signal,
          redirect: 'follow',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 PlayOn/1.1',
            Accept: 'image/*',
          },
        });

      let res = await fetchImage(parsed.toString());
      if (
        !res.ok &&
        /^https?:\/\/m\.media-amazon\.com\/images\/M\/.+\._V1_[^/]*\.(jpg|jpeg|png)$/i.test(
          parsed.toString()
        )
      ) {
        const canonicalAmazonUrl = parsed
          .toString()
          .replace(/\._V1_[^/]*\.(jpg|jpeg|png)$/i, '._V1_.$1');
        if (canonicalAmazonUrl !== parsed.toString()) {
          res = await fetchImage(canonicalAmazonUrl);
        }
      }
      if (!res.ok) {
        markFailed();
        return null;
      }
      if (res.url) {
        try {
          const finalUrl = new URL(res.url);
          if (isBlockedExternalHost(finalUrl.hostname)) {
            markFailed();
            return null;
          }
        } catch {
          markFailed();
          return null;
        }
      }
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0 || buf.length > 15 * 1024 * 1024) {
        markFailed();
        return null;
      }

      const magic = detectImageMagicFormat(buf);
      if (!ctype.startsWith('image/') && !magic) {
        markFailed();
        return null;
      }

      const ext = magic
        ? magic.ext
        : ctype.includes('png')
          ? '.png'
          : ctype.includes('webp')
            ? '.webp'
            : ctype.includes('gif')
              ? '.gif'
              : ctype.includes('avif')
                ? '.avif'
                : ctype.includes('bmp')
                  ? '.bmp'
                  : ctype.includes('svg')
                    ? '.svg'
                    : '.jpg';
      const extDir = getExtCacheDir(coversDir);
      fs.mkdirSync(extDir, { recursive: true });
      const destPath = path.join(extDir, `ext-${hash}${ext}`);
      const tmpPath = `${destPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, buf);
      fs.renameSync(tmpPath, destPath);
      registerPersistentCacheFile(coversDir, destPath);
      failedExtCache.delete(hash);
      return destPath;
    } catch {
      markFailed();
      return null;
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    inFlightExtDownloads.delete(hash);
  });

  inFlightExtDownloads.set(hash, job);
  return job;
}

export async function resolveCoverFilePath(
  coversDir: string,
  rawUrl: string
): Promise<string | null> {
  const normalized = normalizeExternalImageUrl(rawUrl);
  if (/^https?:\/\//i.test(normalized)) {
    return ensureExternalCoverCached(coversDir, normalized);
  }
  if (!rawUrl.startsWith('/api/covers/')) return null;

  const filename = rawUrl.slice('/api/covers/'.length).split(/[?#]/, 1)[0];
  if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) return null;
  const resolved = path.resolve(coversDir, filename);
  if (!resolved.startsWith(`${path.resolve(coversDir)}${path.sep}`)) return null;
  return fs.existsSync(resolved) && fs.statSync(resolved).isFile() ? resolved : null;
}

export async function serveLocalCover(
  coversDir: string,
  filename: string,
  req: Request,
  res: Response
): Promise<void> {
  if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) {
    res.status(400).end();
    return;
  }
  const resolved = path.resolve(coversDir, filename);
  if (!resolved.startsWith(path.resolve(coversDir) + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).end();
    return;
  }

  const width = snapRequestedWidth(req.query.w);
  const ramKey = width ? `local:${filename}:w${width}` : `local:${filename}:orig`;
  const ramHit = getRamEntry(ramKey);
  if (ramHit) {
    sendCachedBuffer(req, res, ramHit);
    return;
  }

  let fileToServe = resolved;
  if (width) {
    const thumbPath = await ensureResizedThumb(coversDir, filename, resolved, width);
    if (thumbPath && fs.existsSync(thumbPath)) {
      fileToServe = thumbPath;
    }
  }

  try {
    const stat = fs.statSync(fileToServe);
    const contentType = getMimeFromFilename(fileToServe);
    if (stat.size > 0 && stat.size <= MAX_SINGLE_RAM_ENTRY) {
      const buf = fs.readFileSync(fileToServe);
      const entry = setRamEntry(ramKey, buf, contentType);
      if (entry) {
        sendCachedBuffer(req, res, entry);
        return;
      }
    }
    const fellBackToUnresizedLargeFile = Boolean(width) && fileToServe === resolved && stat.size > MAX_SINGLE_RAM_ENTRY;
    res.setHeader(
      'Cache-Control',
      fellBackToUnresizedLargeFile ? 'public, max-age=300' : 'public, max-age=31536000, immutable'
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(fileToServe);
  } catch {
    res.status(404).end();
  }
}

export async function serveExternalCover(
  coversDir: string,
  req: Request,
  res: Response
): Promise<void> {
  const rawUrl = normalizeExternalImageUrl(String(req.query.url || '').trim());
  if (!rawUrl) {
    res.status(400).end();
    return;
  }

  const width = snapRequestedWidth(req.query.w);
  const hash = getExtCacheHash(rawUrl);
  const ramKey = width ? `ext:${hash}:w${width}` : `ext:${hash}:orig`;
  const ramHit = getRamEntry(ramKey);
  if (ramHit) {
    sendCachedBuffer(req, res, ramHit);
    return;
  }

  const origPath = await ensureExternalCoverCached(coversDir, rawUrl);
  if (!origPath || !fs.existsSync(origPath)) {
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=900');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-PlayOn-Cover-Fallback', '1');
    res.send(FALLBACK_EXT_COVER_SVG);
    return;
  }

  let fileToServe = origPath;
  if (width) {
    const thumbPath = await ensureResizedThumb(coversDir, `ext-${hash}`, origPath, width);
    if (thumbPath && fs.existsSync(thumbPath)) {
      fileToServe = thumbPath;
    }
  }

  try {
    const stat = fs.statSync(fileToServe);
    const contentType = getMimeFromFilename(fileToServe);
    if (stat.size > 0 && stat.size <= MAX_SINGLE_RAM_ENTRY) {
      const buf = fs.readFileSync(fileToServe);
      const entry = setRamEntry(ramKey, buf, contentType);
      if (entry) {
        sendCachedBuffer(req, res, entry);
        return;
      }
    }
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(fileToServe);
  } catch {
    res.status(404).end();
  }
}

export function invalidateLocalCoverCache(coversDir: string, coverUrl?: string): void {
  if (!coverUrl || !coverUrl.startsWith('/api/covers/')) return;
  const filename = coverUrl.slice('/api/covers/'.length).split('?')[0];
  if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) return;

  for (const suffix of ['orig', 'w360', 'w960']) {
    const key = `local:${filename}:${suffix}`;
    const existing = ramCoverCache.get(key);
    if (existing) {
      ramCacheBytes -= existing.size;
      ramCoverCache.delete(key);
    }
  }

  const thumbsDir = getThumbsDir(coversDir);
  for (const w of [360, 960]) {
    const thumbPath = path.join(thumbsDir, `${filename}__w${w}.jpg`);
    if (fs.existsSync(thumbPath)) {
      removePersistentCacheFile(coversDir, thumbPath);
    }
  }
}

export async function warmSingleCoverThumb(coversDir: string, coverUrl?: string): Promise<void> {
  const raw = (coverUrl || '').trim();
  if (!raw) return;
  if (raw.startsWith('/api/covers/') && !raw.startsWith('/api/covers/ext')) {
    const filename = raw.slice('/api/covers/'.length).split('?')[0];
    if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) return;
    const resolved = path.resolve(coversDir, filename);
    if (!resolved.startsWith(path.resolve(coversDir) + path.sep) || !fs.existsSync(resolved)) return;
    const thumbPath = await ensureResizedThumb(coversDir, filename, resolved, 360);
    const target = thumbPath && fs.existsSync(thumbPath) ? thumbPath : resolved;
    try {
      const stat = fs.statSync(target);
      if (stat.size > 0 && stat.size <= MAX_SINGLE_RAM_ENTRY) {
        setRamEntry(`local:${filename}:w360`, fs.readFileSync(target), getMimeFromFilename(target));
      }
    } catch {
      // Ignore
    }
    return;
  }

  const normalizedExt = normalizeExternalImageUrl(raw);
  if (/^https?:\/\//i.test(normalizedExt)) {
    const origPath = await ensureExternalCoverCached(coversDir, normalizedExt);
    if (!origPath) return;
    const hash = getExtCacheHash(normalizedExt);
    const thumbPath = await ensureResizedThumb(coversDir, `ext-${hash}`, origPath, 360);
    const target = thumbPath && fs.existsSync(thumbPath) ? thumbPath : origPath;
    try {
      const stat = fs.statSync(target);
      if (stat.size > 0 && stat.size <= MAX_SINGLE_RAM_ENTRY) {
        setRamEntry(`ext:${hash}:w360`, fs.readFileSync(target), getMimeFromFilename(target));
      }
    } catch {
      // Ignore
    }
  }
}

let warmupTimer: ReturnType<typeof setTimeout> | null = null;
let warmupRunning = false;
let warmupQueuedCatalog: MediaItem[] | null = null;

async function runWarmupPass(coversDir: string, items: MediaItem[]): Promise<void> {
  // Prioritize most recently added unique covers (deduplicate by URL so series episodes share 1 cover job)
  const ordered = [...items].sort(
    (a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0)
  );
  const uniqueUrls: string[] = [];
  const seen = new Set<string>();

  for (const item of ordered) {
    const cover = (item.posterUrl || item.backdropUrl || '').trim();
    if (!cover || seen.has(cover)) continue;
    seen.add(cover);
    uniqueUrls.push(cover);
  }

  const maxWarm = Math.min(uniqueUrls.length, 600);
  let cursor = 0;

  const worker = async () => {
    while (cursor < maxWarm) {
      const idx = cursor++;
      const url = uniqueUrls[idx];
      await warmSingleCoverThumb(coversDir, url).catch(() => {});
      // Yield gently to keep HTTP/streaming responsive
      await new Promise((r) => setTimeout(r, 15));
    }
  };

  await Promise.all([worker(), worker()]);
}

export function scheduleCoverCacheWarmup(coversDir: string, items: MediaItem[]): void {
  warmupQueuedCatalog = items;
  if (warmupTimer) clearTimeout(warmupTimer);
  warmupTimer = setTimeout(() => {
    warmupTimer = null;
    if (warmupRunning || !warmupQueuedCatalog) return;
    const snapshot = warmupQueuedCatalog;
    warmupQueuedCatalog = null;
    warmupRunning = true;
    void runWarmupPass(coversDir, snapshot)
      .catch(() => {})
      .finally(() => {
        warmupRunning = false;
        if (warmupQueuedCatalog) {
          const next = warmupQueuedCatalog;
          warmupQueuedCatalog = null;
          scheduleCoverCacheWarmup(coversDir, next);
        }
      });
  }, 1200);
  warmupTimer.unref?.();
}
