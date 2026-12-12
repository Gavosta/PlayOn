import fs from 'node:fs';
import path from 'node:path';

export function isPathInsideDir(candidatePath: string, rootDir: string): boolean {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedRoot = path.resolve(rootDir);
  if (process.platform === 'win32') {
    const candidate = resolvedCandidate.toLowerCase();
    const root = resolvedRoot.toLowerCase();
    const prefix = root.endsWith(path.sep) ? root : root + path.sep;
    return candidate === root || candidate.startsWith(prefix);
  }
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(prefix);
}

export function isExistingDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(path.resolve(dirPath)).isDirectory();
  } catch {
    return false;
  }
}

export function pruneMissingHostMedia<T extends { sourcePath?: string }>(
  catalog: T[],
  folders: readonly { path: string }[]
): { items: T[]; removedCount: number } {
  const availableFolders = folders.filter((folder) => isExistingDirectory(folder.path));
  let removedCount = 0;
  const items = catalog.filter((item) => {
    if (!item.sourcePath) return true;
    const sourcePath = path.resolve(item.sourcePath);
    if (
      !availableFolders.some((folder) => isPathInsideDir(sourcePath, folder.path)) ||
      !isDefinitelyMissingPath(sourcePath)
    ) {
      return true;
    }
    removedCount += 1;
    return false;
  });
  return { items: removedCount > 0 ? items : catalog, removedCount };
}

function isDefinitelyMissingPath(filePath: string): boolean {
  try {
    fs.statSync(filePath);
    return false;
  } catch (error) {
    const code =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
        ? error.code
        : '';
    return code === 'ENOENT' || code === 'ENOTDIR';
  }
}
