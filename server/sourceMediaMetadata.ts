import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ATTACHED_PICTURE_EXTS = new Set(['.flac', '.m4a', '.m4b', '.m4v', '.mp3', '.mp4', '.mov']);

export interface MediaMetadataFields {
  title?: string;
  subtitle?: string;
  description?: string;
  genre?: string;
  year?: number;
  releaseDate?: string;
  seriesName?: string;
  collectionName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  artistName?: string;
  actors?: string[];
  posterUrl?: string;
}

export interface SourceMetadataUpdate {
  filePath: string;
  tags: Record<string, string>;
  coverChanged?: boolean;
  coverPath?: string;
}

const ALL_MEDIA_TAGS = new Set([
  'title',
  'subtitle',
  'comment',
  'genre',
  'date',
  'show',
  'album',
  'season_number',
  'episode_id',
  'artist',
  'cast',
]);

const CONTAINER_SUPPORTED_TAGS: Record<string, Set<string>> = {
  '.mkv': ALL_MEDIA_TAGS,
  '.mka': ALL_MEDIA_TAGS,
  '.webm': ALL_MEDIA_TAGS,
  '.mp3': ALL_MEDIA_TAGS,
  '.flac': ALL_MEDIA_TAGS,
  '.ogg': ALL_MEDIA_TAGS,
  '.opus': ALL_MEDIA_TAGS,
  '.mp4': new Set([
    'title',
    'comment',
    'genre',
    'date',
    'show',
    'album',
    'season_number',
    'episode_id',
    'artist',
  ]),
  '.m4v': new Set([
    'title',
    'comment',
    'genre',
    'date',
    'show',
    'album',
    'season_number',
    'episode_id',
    'artist',
  ]),
  '.m4a': new Set([
    'title',
    'comment',
    'genre',
    'date',
    'show',
    'album',
    'season_number',
    'episode_id',
    'artist',
  ]),
  '.m4b': new Set([
    'title',
    'comment',
    'genre',
    'date',
    'show',
    'album',
    'season_number',
    'episode_id',
    'artist',
  ]),
  '.mov': new Set(['title', 'comment', 'genre', 'date', 'album', 'artist']),
  '.avi': new Set(['title', 'comment', 'genre', 'date', 'artist']),
  '.wmv': new Set(['title', 'comment', 'genre', 'date', 'album', 'artist']),
  '.asf': new Set(['title', 'comment', 'genre', 'date', 'album', 'artist']),
};

export function filterTagsForContainer(
  filePath: string,
  tags: Record<string, string>
): Record<string, string> {
  const ext = path.extname(filePath).toLowerCase();
  const allowed = CONTAINER_SUPPORTED_TAGS[ext];
  if (!allowed) {
    return {};
  }
  const filtered: Record<string, string> = {};
  for (const [key, value] of Object.entries(tags)) {
    if (allowed.has(key.toLowerCase())) {
      filtered[key] = value;
    }
  }
  return filtered;
}

function sanitizeFilenameSegment(raw: string): string {
  return raw
    .replace(/\s*:\s*/g, ' - ')
    .replace(/[<>"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
}

export interface SyncedSourceFilenameInput {
  title: string;
  year?: number;
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  mediaKind?: 'video' | 'audio';
}

export function buildSyncedSourceFilename(
  fields: SyncedSourceFilenameInput,
  currentBasename: string,
  fallbackExt = '.mp4'
): string {
  const rawExt = path.extname(currentBasename) || fallbackExt;
  const ext = rawExt.startsWith('.') ? rawExt : `.${rawExt}`;
  const currentStem = path.basename(currentBasename, path.extname(currentBasename));

  const validYear =
    typeof fields.year === 'number' &&
    Number.isFinite(fields.year) &&
    fields.year >= 1900 &&
    fields.year <= 2100
      ? Math.round(fields.year)
      : undefined;

  const stripTrailingYear = (value: string) =>
    value
      .replace(/\s*\(\s*(?:19\d{2}|20\d{2})\s*\)\s*$/g, '')
      .replace(/[. ]+$/g, '')
      .trim();

  const rawTitle = sanitizeFilenameSegment(fields.title || '');
  const safeTitle = stripTrailingYear(rawTitle) || stripTrailingYear(sanitizeFilenameSegment(currentStem)) || 'Media';
  const safeSeries = fields.seriesName
    ? stripTrailingYear(sanitizeFilenameSegment(fields.seriesName))
    : '';

  let stem = '';
  const hasEpisodeNumbers =
    (typeof fields.seasonNumber === 'number' && fields.seasonNumber > 0) ||
    (typeof fields.episodeNumber === 'number' && fields.episodeNumber > 0);

  if (hasEpisodeNumbers) {
    const s = String(
      typeof fields.seasonNumber === 'number' && fields.seasonNumber > 0
        ? Math.round(fields.seasonNumber)
        : 1
    ).padStart(2, '0');
    const e = String(
      typeof fields.episodeNumber === 'number' && fields.episodeNumber > 0
        ? Math.round(fields.episodeNumber)
        : 1
    ).padStart(2, '0');
    const epCode = `S${s}E${e}`;
    const hasDistinctEpTitle =
      Boolean(safeTitle) &&
      safeTitle.toLowerCase() !== epCode.toLowerCase() &&
      (!safeSeries || safeTitle.toLowerCase() !== safeSeries.toLowerCase());
    if (safeSeries) {
      stem = hasDistinctEpTitle ? `${safeSeries} - ${epCode} - ${safeTitle}` : `${safeSeries} - ${epCode}`;
    } else {
      stem = hasDistinctEpTitle ? `${epCode} - ${safeTitle}` : epCode;
    }
    if (validYear) stem = `${stem} (${validYear})`;
  } else if (fields.mediaKind === 'audio') {
    const trackPrefixMatch = /^(\d{1,3})\s*[-–.]\s*/.exec(currentStem.trim());
    const trackPrefix =
      trackPrefixMatch && !/^\d{1,3}\s*[-–.]/.test(safeTitle) ? `${trackPrefixMatch[1]} - ` : '';
    stem = `${trackPrefix}${safeTitle}${validYear ? ` (${validYear})` : ''}`;
  } else {
    stem = `${safeTitle}${validYear ? ` (${validYear})` : ''}`;
  }

  const maxStemLen = Math.max(16, 175 - ext.length);
  if (stem.length > maxStemLen) {
    if (validYear) {
      const yearSuffix = ` (${validYear})`;
      const baseLimit = Math.max(8, maxStemLen - yearSuffix.length);
      stem = `${stem.slice(0, baseLimit).replace(/[. -]+$/g, '').trim()}${yearSuffix}`;
    } else {
      stem = stem.slice(0, maxStemLen).replace(/[. -]+$/g, '').trim();
    }
  }

  return `${stem || 'Media'}${ext}`;
}

export function resolveUniqueTargetFilePath(
  targetDir: string,
  desiredFilename: string,
  currentFilePath: string
): string {
  const resolvedDir = path.resolve(targetDir);
  const resolvedCurrent = path.resolve(currentFilePath);
  const directCandidate = path.resolve(resolvedDir, desiredFilename);
  const isSameFile =
    process.platform === 'win32'
      ? directCandidate.toLowerCase() === resolvedCurrent.toLowerCase()
      : directCandidate === resolvedCurrent;
  if (isSameFile || !fs.existsSync(directCandidate)) {
    return directCandidate;
  }

  const ext = path.extname(desiredFilename);
  const stem = path.basename(desiredFilename, ext);
  for (let n = 2; n <= 99; n += 1) {
    const numberedName = `${stem} (${n})${ext}`;
    const candidate = path.resolve(resolvedDir, numberedName);
    const matchesCurrent =
      process.platform === 'win32'
        ? candidate.toLowerCase() === resolvedCurrent.toLowerCase()
        : candidate === resolvedCurrent;
    if (matchesCurrent || !fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return directCandidate;
}

export function buildSourceMediaTags(
  before: MediaMetadataFields,
  after: MediaMetadataFields
): Record<string, string> {
  const tags: Record<string, string> = {};
  const addIfChanged = (key: string, previous: unknown, next: unknown) => {
    const previousValue = previous == null ? '' : String(previous);
    const nextValue = next == null ? '' : String(next);
    if (previousValue !== nextValue) tags[key] = nextValue;
  };

  addIfChanged('title', before.title, after.title);
  addIfChanged('subtitle', before.subtitle, after.subtitle);
  addIfChanged('comment', before.description, after.description);
  addIfChanged('genre', before.genre, after.genre);
  addIfChanged(
    'date',
    before.releaseDate || before.year,
    after.releaseDate || after.year
  );
  addIfChanged('show', before.seriesName, after.seriesName);
  addIfChanged(
    'album',
    before.collectionName || before.seriesName,
    after.collectionName || after.seriesName
  );
  addIfChanged('season_number', before.seasonNumber, after.seasonNumber);
  addIfChanged('episode_id', before.episodeNumber, after.episodeNumber);
  addIfChanged('artist', before.artistName, after.artistName);
  addIfChanged('cast', before.actors?.join(' / '), after.actors?.join(' / '));
  return tags;
}

interface SourceMetadataOptions {
  ffmpegPath: string;
  ffprobePath?: string | null;
  runFfmpeg?: (args: string[]) => Promise<void>;
  probe?: (filePath: string) => Promise<Array<Record<string, unknown>>>;
  verifyOutput?: (update: SourceMetadataUpdate, outputPath: string) => Promise<void>;
}

interface ProbedOutput {
  tags: Record<string, unknown>;
  streams: Array<Record<string, unknown>>;
}

export function validateSourceMetadataOutput(
  update: SourceMetadataUpdate,
  output: ProbedOutput
): void {
  const tags = new Map<string, unknown>();
  const formatTags = output.tags;
  for (const [key, value] of Object.entries(formatTags)) tags.set(key.toLowerCase(), value);
  for (const stream of output.streams) {
    const streamTags = stream.tags;
    if (!streamTags || typeof streamTags !== 'object') continue;
    for (const [key, value] of Object.entries(streamTags)) {
      if (!tags.has(key.toLowerCase())) tags.set(key.toLowerCase(), value);
    }
  }

  for (const [key, expected] of Object.entries(update.tags)) {
    const actual = tags.get(key.toLowerCase());
    const doesNotMatch =
      expected === ''
        ? actual != null && String(actual).trim() !== ''
        : String(actual ?? '') !== expected;
    if (doesNotMatch) {
      throw new Error(`Le format du fichier n’a pas enregistré la métadonnée « ${key} ».`);
    }
  }

  if (!update.coverChanged) return;
  const ext = path.extname(update.filePath).toLowerCase();
  const hasEmbeddedCover =
    ext === '.mkv'
      ? output.streams.some((stream) => {
          if (stream.codec_type !== 'attachment') return false;
          const streamTags = stream.tags;
          return (
            typeof streamTags === 'object' &&
            streamTags !== null &&
            'mimetype' in streamTags &&
            String(streamTags.mimetype).toLowerCase().startsWith('image/')
          );
        })
      : output.streams.some(
          (stream) => stream.codec_type === 'video' && isAttachedPicture(stream)
        );
  if (Boolean(update.coverPath) !== hasEmbeddedCover) {
    throw new Error(
      update.coverPath
        ? 'Le format du fichier n’a pas intégré la pochette.'
        : 'La pochette n’a pas pu être retirée du fichier source.'
    );
  }
}

function getImageMimeType(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.avif':
      return 'image/avif';
    case '.bmp':
      return 'image/bmp';
    case '.svg':
      return 'image/svg+xml';
    case '.tif':
    case '.tiff':
      return 'image/tiff';
    default:
      return 'image/jpeg';
  }
}

async function runFfmpeg(ffmpegPath: string, args: string[]): Promise<void> {
  try {
    await execFileAsync(ffmpegPath, args, {
      windowsHide: true,
      timeout: 30 * 60 * 1000,
      maxBuffer: 8 * 1024 * 1024,
    });
  } catch (error) {
    const details =
      error && typeof error === 'object' && 'stderr' in error && typeof error.stderr === 'string'
        ? error.stderr.trim().slice(-1200)
        : '';
    throw new Error(
      `FFmpeg n’a pas pu écrire les métadonnées dans le fichier source.${details ? ` ${details}` : ''}`
    );
  }
}

async function probeStreams(
  ffprobePath: string,
  filePath: string
): Promise<Array<Record<string, unknown>>> {
  try {
    const { stdout } = await execFileAsync(
      ffprobePath,
      ['-v', 'error', '-show_streams', '-of', 'json', filePath],
      { windowsHide: true, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }
    );
    const parsed: unknown = JSON.parse(stdout);
    if (
      parsed &&
      typeof parsed === 'object' &&
      'streams' in parsed &&
      Array.isArray(parsed.streams)
    ) {
      return parsed.streams.filter(
        (stream): stream is Record<string, unknown> =>
          Boolean(stream) && typeof stream === 'object'
      );
    }
  } catch {
    throw new Error('Impossible de lire les flux du fichier pour remplacer sa pochette.');
  }
  throw new Error('FFprobe n’a pas retourné les flux du fichier source.');
}

async function verifyOutputWithFfprobe(
  ffprobePath: string,
  update: SourceMetadataUpdate,
  outputPath: string
): Promise<void> {
  let output: ProbedOutput;
  try {
    const { stdout } = await execFileAsync(
      ffprobePath,
      ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', outputPath],
      { windowsHide: true, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }
    );
    const parsed: unknown = JSON.parse(stdout);
    if (!parsed || typeof parsed !== 'object') throw new Error('invalid probe result');
    const format =
      'format' in parsed && parsed.format && typeof parsed.format === 'object'
        ? parsed.format
        : {};
    const formatTags =
      'tags' in format && format.tags && typeof format.tags === 'object' ? format.tags : {};
    const streams =
      'streams' in parsed && Array.isArray(parsed.streams)
        ? parsed.streams.filter(
            (stream): stream is Record<string, unknown> =>
              Boolean(stream) && typeof stream === 'object'
          )
        : [];
    output = {
      tags: formatTags as Record<string, unknown>,
      streams,
    };
  } catch {
    throw new Error('Impossible de valider le fichier source modifié avec FFprobe.');
  }
  validateSourceMetadataOutput(update, output);
}

function isAttachedPicture(stream: Record<string, unknown>): boolean {
  const disposition = stream.disposition;
  return (
    typeof disposition === 'object' &&
    disposition !== null &&
    'attached_pic' in disposition &&
    disposition.attached_pic === 1
  );
}

async function buildFfmpegArgs(
  update: SourceMetadataUpdate,
  outputPath: string,
  options: SourceMetadataOptions
): Promise<string[]> {
  const ext = path.extname(update.filePath).toLowerCase();
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', update.filePath];
  let coverStreamIndex: number | undefined;
  const excludedStreamIndexes: number[] = [];
  let coverInputPath: string | undefined;

  if (update.coverChanged) {
    if (update.coverPath && !fs.existsSync(update.coverPath)) {
      throw new Error('Le fichier de pochette à intégrer est introuvable.');
    }
    if (!options.ffprobePath) {
      throw new Error('FFprobe est requis pour modifier la pochette dans le fichier source.');
    }

    const streams = options.ffprobePath
      ? await (options.probe || ((filePath) => probeStreams(options.ffprobePath!, filePath)))(
          update.filePath
        )
      : [];
    const attachedPictures = streams.filter(isAttachedPicture);
    for (const stream of attachedPictures) {
      if (typeof stream.index === 'number') excludedStreamIndexes.push(stream.index);
    }

    if (ext === '.mkv') {
      const tags = streams.filter((stream) => stream.codec_type === 'attachment');
      const imageAttachments = tags.filter((stream) => {
        const streamTags = stream.tags;
        if (!streamTags || typeof streamTags !== 'object') return false;
        const mime = 'mimetype' in streamTags ? String(streamTags.mimetype) : '';
        return mime.toLowerCase().startsWith('image/');
      });
      for (const stream of imageAttachments) {
        if (typeof stream.index === 'number' && !excludedStreamIndexes.includes(stream.index)) {
          excludedStreamIndexes.push(stream.index);
        }
      }

      if (update.coverPath) {
        args.push('-attach', update.coverPath);
        const retainedAttachments = tags.length - imageAttachments.length;
        args.push(
          `-metadata:s:t:${retainedAttachments}`,
          `mimetype=${getImageMimeType(update.coverPath)}`,
          `-metadata:s:t:${retainedAttachments}`,
          `filename=${path.basename(update.coverPath)}`
        );
      }
    } else {
      if (update.coverPath && !ATTACHED_PICTURE_EXTS.has(ext)) {
        throw new Error(
          `L’intégration de pochette n’est pas prise en charge pour les fichiers ${ext || 'sans extension'}.`
        );
      }
      if (update.coverPath) {
        const videoStreamCount = streams.filter(
          (stream) => stream.codec_type === 'video' && !isAttachedPicture(stream)
        ).length;
        coverStreamIndex = videoStreamCount;
        coverInputPath = update.coverPath;
      }
    }
  }

  if (coverInputPath) args.push('-i', coverInputPath);
  args.push('-map', '0');
  for (const streamIndex of excludedStreamIndexes) args.push('-map', `-0:${streamIndex}`);
  if (coverInputPath) args.push('-map', '1:v:0');
  args.push('-map_metadata', '0', '-c', 'copy');

  if (update.coverChanged && update.coverPath && ext !== '.mkv') {
    const streamIndex = coverStreamIndex ?? 0;
    args.push(
      `-disposition:v:${streamIndex}`,
      'attached_pic',
      `-metadata:s:v:${streamIndex}`,
      'title=Cover (front)',
      `-metadata:s:v:${streamIndex}`,
      'comment=Cover (front)'
    );
  }

  for (const [key, value] of Object.entries(update.tags)) {
    args.push('-metadata', `${key}=${value}`);
  }
  args.push(outputPath);
  return args;
}

const activeTempPaths = new Set<string>();

const STALE_PLAYON_TEMP_FILE_RE =
  /^\.playon-(?:cover-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[^.]+)?$/i;

function normalizeTempTrackingPath(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function unlinkWithRetry(filePath: string): Promise<void> {
  const delaysMs = [0, 150, 350, 700, 1200];
  for (let i = 0; i < delaysMs.length; i += 1) {
    if (delaysMs[i] > 0) {
      await new Promise((resolve) => setTimeout(resolve, delaysMs[i]));
    }
    try {
      if (!fs.existsSync(filePath)) return;
      fs.unlinkSync(filePath);
      return;
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      const retryable = code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
      if (!retryable || i === delaysMs.length - 1) {
        return;
      }
    }
  }
}

export function cleanupStalePlayonTempFiles(
  rootDirs: string[],
  options?: { minAgeMs?: number; maxDepth?: number }
): number {
  const minAgeMs = options?.minAgeMs ?? 5 * 60 * 1000;
  const maxDepth = options?.maxDepth ?? 6;
  const nowMs = Date.now();
  const visitedDirs = new Set<string>();
  let removedCount = 0;

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    let dirKey = '';
    try {
      dirKey = fs.realpathSync.native?.(dir) || fs.realpathSync(dir);
    } catch {
      dirKey = path.resolve(dir);
    }
    const normalizedDirKey =
      process.platform === 'win32' ? dirKey.toLowerCase() : dirKey;
    if (visitedDirs.has(normalizedDirKey)) return;
    visitedDirs.add(normalizedDirKey);

    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.')) {
          walk(fullPath, depth + 1);
        }
        continue;
      }
      if (!entry.isFile() || !STALE_PLAYON_TEMP_FILE_RE.test(entry.name)) {
        continue;
      }
      if (activeTempPaths.has(normalizeTempTrackingPath(fullPath))) {
        continue;
      }
      try {
        const stat = fs.statSync(fullPath);
        if (minAgeMs > 0 && nowMs - stat.mtimeMs < minAgeMs) {
          continue;
        }
        fs.unlinkSync(fullPath);
        removedCount += 1;
      } catch {
        // Skip locked or inaccessible temp files; next sweep will retry.
      }
    }
  };

  for (const rootDir of rootDirs) {
    if (!rootDir) continue;
    try {
      if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) continue;
      walk(path.resolve(rootDir), 0);
    } catch {
      // Ignore unreachable roots
    }
  }

  return removedCount;
}

async function writeOneUpdate(
  update: SourceMetadataUpdate,
  options: SourceMetadataOptions
): Promise<{ sourcePath: string; stagedPath: string; backupPath: string; original: fs.Stats }> {
  let original: fs.Stats;
  try {
    original = fs.statSync(update.filePath);
  } catch {
    throw new Error(`Le fichier source est introuvable : ${update.filePath}`);
  }
  if (!original.isFile()) {
    throw new Error(`Le fichier source est introuvable : ${update.filePath}`);
  }
  if (!options.ffprobePath && !options.verifyOutput) {
    throw new Error('FFprobe est requis pour valider les métadonnées du fichier source.');
  }
  const ext = path.extname(update.filePath);
  const token = crypto.randomUUID();
  const stagedPath = path.join(path.dirname(update.filePath), `.playon-${token}${ext}`);
  const backupPath = path.join(path.dirname(update.filePath), `.playon-backup-${token}${ext}`);
  activeTempPaths.add(normalizeTempTrackingPath(stagedPath));
  activeTempPaths.add(normalizeTempTrackingPath(backupPath));
  let normalizedCoverPath: string | undefined;
  let handoffToBatch = false;

  try {
    const containerTags = options.runFfmpeg
      ? update.tags
      : filterTagsForContainer(update.filePath, update.tags);
    let effectiveUpdate: SourceMetadataUpdate = {
      ...update,
      tags: containerTags,
    };
    if (update.coverChanged && update.coverPath && ext.toLowerCase() !== '.mkv') {
      const coverExt = path.extname(update.coverPath).toLowerCase();
      const containerFriendlyCoverExts = new Set(['.jpg', '.jpeg', '.png']);
      if (!containerFriendlyCoverExts.has(coverExt) && !options.runFfmpeg && options.ffmpegPath) {
        normalizedCoverPath = path.join(path.dirname(update.filePath), `.playon-cover-${token}.jpg`);
        activeTempPaths.add(normalizeTempTrackingPath(normalizedCoverPath));
        await runFfmpeg(options.ffmpegPath, [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-i',
          update.coverPath,
          '-frames:v',
          '1',
          '-q:v',
          '2',
          '-f',
          'image2',
          normalizedCoverPath,
        ]);
        effectiveUpdate = { ...effectiveUpdate, coverPath: normalizedCoverPath };
      }
    }

    const args = await buildFfmpegArgs(effectiveUpdate, stagedPath, options);
    await (options.runFfmpeg || ((ffmpegArgs) => runFfmpeg(options.ffmpegPath, ffmpegArgs)))(args);
    let stagedSize = 0;
    try {
      stagedSize = fs.statSync(stagedPath).size;
    } catch {
      stagedSize = 0;
    }
    if (stagedSize === 0) {
      throw new Error('FFmpeg n’a pas créé de fichier source modifié valide.');
    }
    if (options.verifyOutput) {
      await options.verifyOutput(effectiveUpdate, stagedPath);
    } else {
      await verifyOutputWithFfprobe(options.ffprobePath!, effectiveUpdate, stagedPath);
    }
    handoffToBatch = true;
    return {
      sourcePath: update.filePath,
      stagedPath,
      backupPath,
      original,
    };
  } catch (error) {
    await unlinkWithRetry(stagedPath);
    throw error;
  } finally {
    if (!handoffToBatch) {
      activeTempPaths.delete(normalizeTempTrackingPath(stagedPath));
      activeTempPaths.delete(normalizeTempTrackingPath(backupPath));
    }
    if (normalizedCoverPath) {
      await unlinkWithRetry(normalizedCoverPath);
      activeTempPaths.delete(normalizeTempTrackingPath(normalizedCoverPath));
    }
  }
}

async function applyBatch(
  updates: SourceMetadataUpdate[],
  options: SourceMetadataOptions
): Promise<void> {
  const uniquePaths = new Set<string>();
  for (const update of updates) {
    const resolvedPath = path.resolve(update.filePath);
    const key = process.platform === 'win32' ? resolvedPath.toLowerCase() : resolvedPath;
    if (uniquePaths.has(key)) {
      throw new Error('Un même fichier source apparaît plusieurs fois dans cette sauvegarde.');
    }
    uniquePaths.add(key);
  }

  const staged: Array<Awaited<ReturnType<typeof writeOneUpdate>> | undefined> = new Array(
    updates.length
  );
  const movedToBackup: Array<Awaited<ReturnType<typeof writeOneUpdate>>> = [];
  const installed: Array<Awaited<ReturnType<typeof writeOneUpdate>>> = [];
  let preserveBackups = false;
  try {
    const workerCount = Math.min(2, updates.length);
    let cursor = 0;
    let firstError: unknown = null;
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < updates.length && !firstError) {
          const idx = cursor++;
          try {
            staged[idx] = await writeOneUpdate(updates[idx], options);
          } catch (err) {
            firstError = err;
            return;
          }
        }
      })
    );
    if (firstError) throw firstError;

    for (const entry of staged) {
      if (!entry) continue;
      const current = fs.statSync(entry.sourcePath);
      if (current.size !== entry.original.size || current.mtimeMs !== entry.original.mtimeMs) {
        throw new Error(`Le fichier source a changé pendant sa sauvegarde : ${entry.sourcePath}`);
      }
      fs.renameSync(entry.sourcePath, entry.backupPath);
      movedToBackup.push(entry);
      fs.renameSync(entry.stagedPath, entry.sourcePath);
      installed.push(entry);
    }
  } catch (error) {
    const rollbackErrors: string[] = [];
    for (const entry of [...movedToBackup].reverse()) {
      try {
        if (installed.includes(entry) && fs.existsSync(entry.sourcePath)) {
          fs.unlinkSync(entry.sourcePath);
        }
        if (fs.existsSync(entry.backupPath)) fs.renameSync(entry.backupPath, entry.sourcePath);
      } catch (rollbackError) {
        rollbackErrors.push(
          rollbackError instanceof Error ? rollbackError.message : String(rollbackError)
        );
      }
    }
    const reason = error instanceof Error ? error.message : String(error);
    preserveBackups = rollbackErrors.length > 0;
    throw new Error(
      rollbackErrors.length
        ? `${reason} La restauration du fichier original a également échoué : ${rollbackErrors.join('; ')}. Les sauvegardes restent dans leur dossier d’origine.`
        : reason
    );
  } finally {
    for (const entry of staged) {
      if (!entry) continue;
      const cleanupPaths = preserveBackups
        ? [entry.stagedPath]
        : [entry.stagedPath, entry.backupPath];
      for (const filePath of cleanupPaths) {
        await unlinkWithRetry(filePath);
      }
      activeTempPaths.delete(normalizeTempTrackingPath(entry.stagedPath));
      activeTempPaths.delete(normalizeTempTrackingPath(entry.backupPath));
    }
  }
}

let writeQueue: Promise<void> = Promise.resolve();

export function updateSourceMediaMetadata(
  updates: SourceMetadataUpdate[],
  options: SourceMetadataOptions
): Promise<void> {
  const effectiveUpdates = options.runFfmpeg
    ? updates
    : updates.filter(
        (u) =>
          u.coverChanged ||
          Object.keys(filterTagsForContainer(u.filePath, u.tags)).length > 0
      );
  if (effectiveUpdates.length === 0) return Promise.resolve();
  const queued = writeQueue.then(() => applyBatch(effectiveUpdates, options));
  writeQueue = queued.catch(() => {});
  return queued;
}
