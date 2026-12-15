import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildTvCompatibleStreamParams,
  isAmazonFireTvApp,
  isAppleWebKitUserAgent,
  isFireTvUserAgent,
  isPrematurePlaybackStop,
  shouldUseNativeHlsTransport,
} from './tvPlaybackStrategy.ts';

describe('Fire TV playback strategy', () => {
  it('detects Fire TV APK, AFT hardware models, Fire Stick, and Silk UAs', () => {
    assert.equal(
      isFireTvUserAgent('Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 PlayOnFireTV/1.1.160'),
      true
    );
    assert.equal(isFireTvUserAgent('Mozilla/5.0 (Linux; Android 11; AFTT) Silk/120.0'), true);
    assert.equal(isFireTvUserAgent('Mozilla/5.0 (Linux; Android 11; Fire Stick) AppleWebKit/537.36'), true);
    assert.equal(isFireTvUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0'), false);
    assert.equal(
      isAmazonFireTvApp({
        userAgent: 'Mozilla/5.0 (Linux; Android 11; WebView)',
        nativePlatform: 'firetv',
      }),
      true
    );
    assert.equal(
      isAmazonFireTvApp({
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) PlayOnAndroid/1.1.171',
        nativePlatform: 'android',
      }),
      false
    );
    assert.equal(
      isAmazonFireTvApp({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0',
        nativePlatform: 'windows',
      }),
      false
    );
  });

  it('restricts native <video> HLS transport strictly to Apple WebKit', () => {
    assert.equal(
      shouldUseNativeHlsTransport({
        isAppleWebKit: false,
        needsTranscodeStream: true,
        fallbackLevel: 0,
      }),
      false
    );
    assert.equal(
      shouldUseNativeHlsTransport({
        isAppleWebKit: true,
        needsTranscodeStream: true,
        fallbackLevel: 0,
      }),
      true
    );
    assert.equal(
      isAppleWebKitUserAgent(
        'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 Version/4.0 Chrome/110.0 Mobile Safari/537.36 PlayOnFireTV/1.1.160'
      ),
      false
    );
  });

  it('builds safe=1 H.264 8-bit stereo stream parameters from the start when safeMode is active', () => {
    const qs = buildTvCompatibleStreamParams({
      ticket: 'abc',
      quality: 'original',
      safeMode: true,
      fallbackLevel: 0,
      transcodeStartSec: 42,
      retryNonce: 0,
      caps: {
        supportsHevc8: false,
        supportsHevc10: false,
        supportsAc3: false,
        supportsEac3: false,
      },
    });
    assert.equal(qs.get('safe'), '1');
    assert.equal(qs.get('lite'), '1');
    assert.equal(qs.get('alayout'), 'stereo');
    assert.equal(qs.get('bdepth'), '8bit');
    assert.equal(qs.get('t'), '42');
    assert.equal(qs.get('hevc'), null);
  });

  it('detects premature EOF around 30s on long media unless user is stopping', () => {
    assert.equal(
      isPrematurePlaybackStop({
        positionSec: 30.2,
        durationSec: 5400,
        isUserStopping: false,
      }),
      true
    );
    assert.equal(
      isPrematurePlaybackStop({
        positionSec: 30.2,
        durationSec: 5400,
        isUserStopping: true,
      }),
      false
    );
    assert.equal(
      isPrematurePlaybackStop({
        positionSec: 5392,
        durationSec: 5400,
        isUserStopping: false,
      }),
      false
    );
  });
});
