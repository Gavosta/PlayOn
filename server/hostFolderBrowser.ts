export const HOST_DRIVES_ROOT = 'playon://drives';

export function listWindowsDriveRoots(isDirectory: (root: string) => boolean): Array<{
  name: string;
  path: string;
}> {
  const roots: Array<{ name: string; path: string }> = [];
  for (let letter = 65; letter <= 90; letter += 1) {
    const root = `${String.fromCharCode(letter)}:\\`;
    if (isDirectory(root)) {
      roots.push({ name: root, path: root });
    }
  }
  return roots;
}
