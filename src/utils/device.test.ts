import assert from 'node:assert/strict';
import test from 'node:test';
import { getAndroidDeviceName, isIOSDevice, isMacDesktopDevice } from './device';

test('identifies iPadOS desktop Safari as iOS, not macOS', () => {
  const userAgent =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';

  assert.equal(isIOSDevice(userAgent, 'MacIntel', 5), true);
  assert.equal(isMacDesktopDevice(userAgent, 'MacIntel', 5), false);
});

test('keeps desktop Safari classified as macOS', () => {
  const userAgent =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15';

  assert.equal(isIOSDevice(userAgent, 'MacIntel', 0), false);
  assert.equal(isMacDesktopDevice(userAgent, 'MacIntel', 0), true);
});

test('identifies Samsung Galaxy S24 Ultra Android user agents', () => {
  assert.equal(
    getAndroidDeviceName('Mozilla/5.0 (Linux; Android 14; SM-S928B) Chrome/131.0 Mobile Safari/537.36'),
    'Samsung Galaxy S24 Ultra (SM-S928B)'
  );
});
