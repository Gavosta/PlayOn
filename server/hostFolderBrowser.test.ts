import assert from 'node:assert/strict';
import test from 'node:test';
import { listWindowsDriveRoots } from './hostFolderBrowser.ts';

test('lists every available Windows drive root in order', () => {
  const roots = listWindowsDriveRoots((root) => root === 'C:\\' || root === 'D:\\' || root === 'Z:\\');

  assert.deepEqual(roots, [
    { name: 'C:\\', path: 'C:\\' },
    { name: 'D:\\', path: 'D:\\' },
    { name: 'Z:\\', path: 'Z:\\' },
  ]);
});
