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
  let normalizedCoverPath: string | undefined;

  try {
    let effectiveUpdate = update;
    if (update.coverChanged && update.coverPath && ext.toLowerCase() !== '.mkv') {
      const coverExt = path.extname(update.coverPath).toLowerCase();
      const containerFriendlyCoverExts = new Set(['.jpg', '.jpeg', '.png']);
      if (!containerFriendlyCoverExts.has(coverExt) && !options.runFfmpeg && options.ffmpegPath) {
        normalizedCoverPath = path.join(path.dirname(update.filePath), `.playon-cover-${token}.jpg`);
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
        effectiveUpdate = { ...update, coverPath: normalizedCoverPath };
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
    return {
      sourcePath: update.filePath,
      stagedPath,
      backupPath,
      original,
    };
  } catch (error) {
    try {
      fs.unlinkSync(stagedPath);
    } catch {
      // The temporary output may not have been created.
    }
    throw error;
  } finally {
    if (normalizedCoverPath) {
      try {
        if (fs.existsSync(normalizedCoverPath)) fs.unlinkSync(normalizedCoverPath);
      } catch {
        // Ignore temp cover cleanup error.
      }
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
        try {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {
          // Temporary files are cleaned up when possible; source restoration errors are reported above.
        }
      }
    }
  }
}

let writeQueue: Promise<void> = Promise.resolve();

export function updateSourceMediaMetadata(
  updates: SourceMetadataUpdate[],
  options: SourceMetadataOptions
): Promise<void> {
  if (updates.length === 0) return Promise.resolve();
  const queued = writeQueue.then(() => applyBatch(updates, options));
  writeQueue = queued.catch(() => {});
  return queued;
}
