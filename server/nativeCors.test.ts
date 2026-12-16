import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NATIVE_ALLOWED_HEADERS,
  NATIVE_WEB_ORIGIN,
  applyNativeWebViewCors,
} from './nativeCors.ts';

function createMockResponse() {
  const headers: Record<string, string> = {};
  let sentStatus: number | null = null;
  return {
    headers,
    get status() {
      return sentStatus;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
      return this;
    },
    sendStatus(code: number) {
      sentStatus = code;
      return this;
    },
  };
}

test('allows Android OTA WebView preflight with device, tab, and auth headers', () => {
  const res = createMockResponse();
  const outcome = applyNativeWebViewCors(
    {
      method: 'OPTIONS',
      headers: {
        origin: NATIVE_WEB_ORIGIN,
      },
    },
    res
  );

  assert.equal(outcome, 'preflight');
  assert.equal(res.status, 204);
  assert.equal(res.headers['access-control-allow-origin'], NATIVE_WEB_ORIGIN);
  assert.equal(res.headers['access-control-allow-credentials'], 'true');

  const allowed = (res.headers['access-control-allow-headers'] || '')
    .split(',')
    .map((h) => h.trim().toLowerCase());
  for (const required of [
    'authorization',
    'x-device-id',
    'x-device-name',
    'x-playon-tab-id',
    'x-profile-id',
    'x-profile-pin',
    'range',
  ]) {
    assert.ok(allowed.includes(required), `Missing ${required} in ${NATIVE_ALLOWED_HEADERS.join(', ')}`);
  }
});

test('ignores requests from unrelated browser origins', () => {
  const res = createMockResponse();
  const outcome = applyNativeWebViewCors(
    {
      method: 'OPTIONS',
      headers: {
        origin: 'https://evil.example',
      },
    },
    res
  );

  assert.equal(outcome, 'non-native');
  assert.equal(res.status, null);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});
