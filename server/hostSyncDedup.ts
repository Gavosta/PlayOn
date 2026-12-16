import fs from 'node:fs';
import path from 'node:path';
import type { HostFolderEntry, MediaItem } from '../src/types/media.ts';

const SKIPPED_HOST_DIRS = new Set([
  '$recycle.bin',
  'system volume information',
  'node_modules',
  'windows',
  'program files',
  'program files (x86)',
  '@eadir',
  '#recycle',
  '.trash',
  '.trashes',
  'lost+found',
  '__macosx',
  'sample',
  'samples',
  'trailer',
  'trailers',
  'extra',
  'extras',
  'bonus',
  'featurette',
  'featurettes',
  'deleted scenes',
  'behind the scenes',
  'interviews',
  'subs',
  'subtitles',
]);

export function normalizeHostPathKey(
  rawPath: string,
  platform: NodeJS.Platform = process.platform
): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return '';
  const resolved = path.resolve(trimmed);
  if (platform === 'win32') {
    const lower = resolved.toLowerCase();
    // Strip trailing backslash except drive root (e.g. "d:\")
    if (lower.length > 3 && (lower.endsWith('\\') || lower.endsWith('/'))) {
      return lower.slice(0, -1);
    }
    return lower;
  }
  if (resolved.length > 1 && resolved.endsWith('/')) {
    return resolved.slice(0, -1);
  }
  return resolved;
}

export function resolveCanonicalHostPathKey(
  rawPath: string,
  platform: NodeJS.Platform = process.platform
): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return '';
  const resolved = path.resolve(trimmed);
  try {
    const real =
      typeof fs.realpathSync.native === 'function'
        ? fs.realpathSync.native(resolved)
        : fs.realpathSync(resolved);
    return normalizeHostPathKey(real, platform);
  } catch {
    return normalizeHostPathKey(resolved, platform);
  }
}

export function isAuxiliaryHostDirectoryName(dirName: string): boolean {
  const clean = dirName.trim().toLowerCase();
  if (!clean) return false;
  if (clean.startsWith('.')) return true;
  return SKIPPED_HOST_DIRS.has(clean);
}

export function isAuxiliaryHostMediaFilename(filename: string): boolean {
  const base = path.basename(filename).trim();
  if (!base) return false;
  const lowerBase = base.toLowerCase();
  if (lowerBase.startsWith('._') || lowerBase === '.ds_store' || lowerBase === 'thumbs.db') {
    return true;
  }
  const ext = path.extname(lowerBase);
  const stem = (ext ? lowerBase.slice(0, -ext.length) : lowerBase).trim();
  if (!stem) return true;
  if (/^(?:sample|trailer|teaser|preview)(?:[-_.\s]*\d+)?$/i.test(stem)) {
    return true;
  }
  if (/^sample[-_.]/i.test(stem)) {
    return true;
  }
  if (/[-_.\s](?:sample|trailer)$/i.test(stem)) {
    return true;
  }
  return false;
}

export function isAuxiliaryHostRelativePath(relPath: string): boolean {
  const clean = relPath.trim();
  if (!clean || clean === '.') return false;
  const segments = clean.split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0) return false;
  const filename = segments[segments.length - 1];
  if (isAuxiliaryHostMediaFilename(filename)) return true;
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (isAuxiliaryHostDirectoryName(segments[i])) {
      return true;
    }
  }
  return false;
}

function isPlaceholderCatalogDescription(desc: string | undefined): boolean {
  if (!desc || !desc.trim()) return true;
  return (
    desc.startsWith('Indexé depuis ') ||
    desc.startsWith('Média hébergé localement')
  );
}

export function scoreCatalogItemRichness(
  item: Pick<
    MediaItem,
    | 'metadataSource'
    | 'posterUrl'
    | 'backdropUrl'
    | 'description'
    | 'releaseDate'
    | 'actors'
    | 'durationSec'
    | 'sourcePath'
    | 'yearVerified'
    | 'genre'
  >
): number {
  let score = 0;
  if (item.metadataSource === 'Manuel' || item.metadataSource === 'Upload local') {
    score += 1000;
  } else if (item.metadataSource) {
    score += 40;
  }
  if (typeof item.posterUrl === 'string' && item.posterUrl.trim()) {
    score += 250;
  }
  if (typeof item.backdropUrl === 'string' && item.backdropUrl.trim()) {
    score += 120;
  }
  if (!isPlaceholderCatalogDescription(item.description)) {
    score += 50;
  }
  if (typeof item.releaseDate === 'string' && item.releaseDate.trim()) {
    score += 25;
  }
  if (Array.isArray(item.actors) && item.actors.length > 0) {
    score += 15;
  }
  if (item.yearVerified) {
    score += 10;
  }
  if (typeof item.genre === 'string' && item.genre.trim()) {
    score += 8;
  }
  if (typeof item.durationSec === 'number' && item.durationSec > 0) {
    score += 5;
  }
  if (typeof item.sourcePath === 'string' && item.sourcePath.trim()) {
    score += 2;
  }
  return score;
}

export function deduplicateCatalogItems<T extends MediaItem>(
  catalog: T[],
  getPathKey: (item: T) => string
): { items: T[]; removedCount: number; removedItems: T[] } {
  if (catalog.length <= 1) {
    return { items: catalog, removedCount: 0, removedItems: [] };
  }

  const kept: T[] = [];
  const byIdIndex = new Map<string, number>();
  const byPathKeyIndex = new Map<string, number>();
  const removedItems: T[] = [];

  for (const item of catalog) {
    const existingByIdIdx = byIdIndex.get(item.id);
    if (existingByIdIdx !== undefined) {
      const existing = kept[existingByIdIdx];
      if (scoreCatalogItemRichness(item) > scoreCatalogItemRichness(existing)) {
        removedItems.push(existing);
        kept[existingByIdIdx] = item;
      } else {
        removedItems.push(item);
      }
      continue;
    }

    const pathKey = getPathKey(item);
    if (pathKey) {
      const existingByPathIdx = byPathKeyIndex.get(pathKey);
      if (existingByPathIdx !== undefined) {
        const existing = kept[existingByPathIdx];
        if (scoreCatalogItemRichness(item) > scoreCatalogItemRichness(existing)) {
          removedItems.push(existing);
          byIdIndex.delete(existing.id);
          kept[existingByPathIdx] = item;
          byIdIndex.set(item.id, existingByPathIdx);
        } else {
          removedItems.push(item);
        }
        continue;
      }
    }

    const nextIdx = kept.length;
    kept.push(item);
    byIdIndex.set(item.id, nextIdx);
    if (pathKey) {
      byPathKeyIndex.set(pathKey, nextIdx);
    }
  }

  return {
    items: removedItems.length > 0 ? kept : catalog,
    removedCount: removedItems.length,
    removedItems,
  };
}

export function deduplicateHostFolders(
  folders: HostFolderEntry[],
  platform: NodeJS.Platform = process.platform
): { folders: HostFolderEntry[]; removedCount: number } {
  if (folders.length <= 1) {
    return { folders, removedCount: 0 };
  }
  const seen = new Set<string>();
  const unique: HostFolderEntry[] = [];
  let removedCount = 0;

  for (const folder of folders) {
    const key = resolveCanonicalHostPathKey(folder.path, platform);
    if (key && seen.has(key)) {
      removedCount += 1;
      continue;
    }
    if (key) seen.add(key);
    unique.push(folder);
  }

  return { folders: removedCount > 0 ? unique : folders, removedCount };
}
