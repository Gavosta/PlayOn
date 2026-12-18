import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildTvCompatibleStreamParams,
  findBufferedGapTarget,
  getPlaybackStallRecoveryMs,
  isAmazonFireTvApp,
  isAppleWebKitUserAgent,
  isFireTvUserAgent,
  isLockedFireTvApp,
  isPrematurePlaybackStop,
  isTouchTabletOrMobileClient,
  resolveRecoveryPositionSec,
  selectTvStreamTransport,
  shouldAutoResumeUnexpectedPause,
  shouldClearStallTimer,
  shouldDisableHlsWorker,
  shouldForceSafeVideoTranscode,
  shouldPermanentlyDisableMseHls,
  shouldUseNativeHlsTransport,
} from './tvPlaybackStrategy.ts';

describe('Fire TV playback strategy', () => {
  it('recovers direct playback stalls sooner than HLS stalls', () => {
    assert.equal(getPlaybackStallRecoveryMs(false), 10_000);
    assert.equal(getPlaybackStallRecoveryMs(true), 18_000);
  });

  it('forces safe transcoding for native Android WebView fallback while letting ExoPlayer use fast direct/GPU playback first', () => {
    assert.equal(
      shouldForceSafeVideoTranscode({
        safeMode: false,
        isNativeAndroidWebView: true,
        isVideo: true,
      }),
      true
    );
    assert.equal(
      shouldForceSafeVideoTranscode({
        safeMode: false,
        isNativeAndroidWebView: true,
        isVideo: true,
        usingNativeExoPlayer: true,
      }),
      false
    );
    assert.equal(
      shouldForceSafeVideoTranscode({
        safeMode: true,
        isNativeAndroidWebView: true,
        isVideo: true,
        usingNativeExoPlayer: true,
      }),
      true
    );
    assert.equal(
      shouldForceSafeVideoTranscode({
        safeMode: false,
        isNativeAndroidWebView: true,
        isVideo: false,
      }),
      false
    );
  });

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

  it('locks Amazon TV and Fire Stick apps in TV mode at all times without locking tablets or desktop', () => {
    assert.equal(
      isLockedFireTvApp({
        userAgent: 'Mozilla/5.0 (Linux; Android 11; WebView)',
        nativePlatform: 'firetv',
      }),
      true
    );
    assert.equal(
      isLockedFireTvApp({
        userAgent: 'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 PlayOnFireTV/1.1.173',
      }),
      true
    );
    assert.equal(
      isLockedFireTvApp({
        userAgent: 'Mozilla/5.0 (Linux; Android 11; AFTT) AppleWebKit/537.36 Silk/120.0',
      }),
      true
    );
    assert.equal(
      isLockedFireTvApp({
        userAgent: 'Mozilla/5.0 (Linux; Android 11; Fire Stick) AppleWebKit/537.36',
      }),
      true
    );
    // Fire Tablet Silk browser (KFTRWI), Android mobile app, and desktop remain unlocked
    assert.equal(
      isLockedFireTvApp({
        userAgent: 'Mozilla/5.0 (Linux; Android 11; KFTRWI) AppleWebKit/537.36 Silk/120.0 Safari/537.36',
      }),
      false
    );
    assert.equal(
      isLockedFireTvApp({
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) PlayOnAndroid/1.1.173',
        nativePlatform: 'android',
      }),
      false
    );
    assert.equal(
      isLockedFireTvApp({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0',
        nativePlatform: 'windows',
      }),
      false
    );
  });

  it('detects tablet browsers including iPadOS and Chrome Desktop Mode on Android tablets', () => {
    assert.equal(
      isTouchTabletOrMobileClient({
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        maxTouchPoints: 5,
        coarsePointer: true,
      }),
      true
    );
    assert.equal(
      isTouchTabletOrMobileClient({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
        maxTouchPoints: 5,
      }),
      true
    );
    assert.equal(
      isTouchTabletOrMobileClient({
        userAgent: 'Mozilla/5.0 (Linux; Android 11; KFTRWI) AppleWebKit/537.36 Silk/120.0 Safari/537.36',
      }),
      true
    );
    assert.equal(
      isTouchTabletOrMobileClient({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        maxTouchPoints: 0,
        coarsePointer: false,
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

  it('uses direct playback for Fire TV when requested and keeps MSE HLS available for other clients', () => {
    assert.equal(
      selectTvStreamTransport({
        isAppleWebKit: false,
        isAndroidOrFireTv: true,
        preferDirect: true,
        isAudio: false,
        needsTranscodeStream: true,
        fallbackLevel: 0,
        supportsMseHls: true,
        mseHlsFailed: false,
        forceH264Aac: true,
      }),
      'direct'
    );
    // PlayOnAndroid WebView fallback uses MSE HLS (with worker disabled) instead of chunked empty_moov MP4
    assert.equal(
      selectTvStreamTransport({
        isAppleWebKit: false,
        isAndroidOrFireTv: true,
        preferDirect: false,
        isAudio: false,
        needsTranscodeStream: true,
        fallbackLevel: 1,
        supportsMseHls: true,
        mseHlsFailed: false,
        forceH264Aac: true,
      }),
      'mse-hls'
    );
    assert.equal(
      selectTvStreamTransport({
        isAppleWebKit: false,
        isAndroidOrFireTv: true,
        isAudio: false,
        needsTranscodeStream: true,
        fallbackLevel: 0,
        supportsMseHls: true,
        mseHlsFailed: false,
        forceH264Aac: true,
      }),
      'mse-hls'
    );
    // Android tablet running Chrome "Desktop site" mode (isAndroidOrFireTv === false) still gets MSE HLS
    assert.equal(
      selectTvStreamTransport({
        isAppleWebKit: false,
        isAndroidOrFireTv: false,
        isAudio: false,
        needsTranscodeStream: true,
        fallbackLevel: 0,
        supportsMseHls: true,
        mseHlsFailed: false,
        forceH264Aac: true,
      }),
      'mse-hls'
    );
    // Keep MSE HLS when stepping down resolution at fallbackLevel 2 if MSE itself has not failed
    assert.equal(
      selectTvStreamTransport({
        isAppleWebKit: false,
        isAndroidOrFireTv: true,
        isAudio: false,
        needsTranscodeStream: true,
        fallbackLevel: 2,
        supportsMseHls: true,
        mseHlsFailed: false,
        forceH264Aac: true,
      }),
      'mse-hls'
    );
    // Fall back to direct stream if MSE HLS failed or is unsupported
    assert.equal(
      selectTvStreamTransport({
        isAppleWebKit: false,
        isAndroidOrFireTv: true,
        isAudio: false,
        needsTranscodeStream: true,
        fallbackLevel: 0,
        supportsMseHls: true,
        mseHlsFailed: true,
        forceH264Aac: true,
      }),
      'direct'
    );
    assert.equal(
      selectTvStreamTransport({
        isAppleWebKit: false,
        isAndroidOrFireTv: true,
        isAudio: false,
        needsTranscodeStream: true,
        fallbackLevel: 0,
        supportsMseHls: false,
        mseHlsFailed: false,
        forceH264Aac: true,
      }),
      'direct'
    );
    // Audio and direct play use direct transport
    assert.equal(
      selectTvStreamTransport({
        isAppleWebKit: false,
        isAndroidOrFireTv: true,
        isAudio: true,
        needsTranscodeStream: true,
        fallbackLevel: 0,
        supportsMseHls: true,
        mseHlsFailed: false,
      }),
      'direct'
    );
    // Apple WebKit (iPad Safari) stays on native HLS across fallbackLevel step-downs unless appleHlsFailed is true
    assert.equal(
      selectTvStreamTransport({
        isAppleWebKit: true,
        isAndroidOrFireTv: false,
        isAudio: false,
        needsTranscodeStream: true,
        fallbackLevel: 1,
        supportsMseHls: true,
        mseHlsFailed: false,
        appleHlsFailed: false,
      }),
      'apple-native-hls'
    );
    assert.equal(
      selectTvStreamTransport({
        isAppleWebKit: true,
        isAndroidOrFireTv: false,
        isAudio: false,
        needsTranscodeStream: true,
        fallbackLevel: 1,
        supportsMseHls: true,
        mseHlsFailed: false,
        appleHlsFailed: true,
      }),
      'direct'
    );
  });

  it('preserves playback timestamp when Fire TV <video> resets currentTime to 0 around 10s', () => {
    assert.equal(
      resolveRecoveryPositionSec({
        livePosSec: 0,
        lastKnownPosSec: 10.4,
        durationSec: 5400,
        transcodeStartSec: 0,
      }),
      10.4
    );
    assert.equal(
      resolveRecoveryPositionSec({
        livePosSec: 120,
        lastKnownPosSec: 130.6,
        durationSec: 5400,
        transcodeStartSec: 120,
      }),
      130.6
    );
    assert.equal(
      resolveRecoveryPositionSec({
        livePosSec: 5405,
        lastKnownPosSec: 5399,
        durationSec: 5400,
        transcodeStartSec: 0,
      }),
      5399
    );
    assert.equal(
      resolveRecoveryPositionSec({
        livePosSec: Number.NaN,
        lastKnownPosSec: undefined,
        durationSec: 0,
      }),
      0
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

    const qsFrenchTrack = buildTvCompatibleStreamParams({
      ticket: 'abc',
      quality: 'original',
      safeMode: false,
      fallbackLevel: 0,
      transcodeStartSec: 0,
      retryNonce: 0,
      audioTrackIndex: 1,
      caps: {
        supportsHevc8: false,
        supportsHevc10: false,
        supportsAc3: false,
        supportsEac3: false,
      },
    });
    assert.equal(qsFrenchTrack.get('atrack'), '1');

    const qsForcedZeroTrack = buildTvCompatibleStreamParams({
      ticket: 'abc',
      quality: 'original',
      safeMode: false,
      fallbackLevel: 0,
      transcodeStartSec: 0,
      retryNonce: 0,
      audioTrackIndex: 0,
      forceAudioTrackParam: true,
      caps: {
        supportsHevc8: false,
        supportsHevc10: false,
        supportsAc3: false,
        supportsEac3: false,
      },
    });
    assert.equal(qsForcedZeroTrack.get('atrack'), '0');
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
    assert.equal(
      isPrematurePlaybackStop({
        positionSec: 42,
        durationSec: 0,
        isUserStopping: false,
        isLiveTranscode: true,
      }),
      true
    );
  });

  it('disables hls.js blob workers on Android WebView, Fire TV, and OTA asset hostnames', () => {
    assert.equal(shouldDisableHlsWorker('Mozilla/5.0 (Linux; Android 14) PlayOnAndroid/1.1.205', 'playon.local'), true);
    assert.equal(shouldDisableHlsWorker('Mozilla/5.0 (X11; Linux x86_64)', 'appassets.androidplatform.net'), true);
    assert.equal(shouldDisableHlsWorker('Mozilla/5.0 (Linux; Android 9; AFTMM) PlayOnFireTV/1.1.205', '192.168.1.10'), true);
    assert.equal(
      shouldDisableHlsWorker(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        'playon.example'
      ),
      false
    );
  });

  it('does not clear stall timer unless playback time actually advances', () => {
    assert.equal(
      shouldClearStallTimer({ currentTimeSec: 120.0, lastAdvancingTimeSec: 120.0 }),
      false
    );
    assert.equal(
      shouldClearStallTimer({ currentTimeSec: 120.02, lastAdvancingTimeSec: 120.0 }),
      false
    );
    assert.equal(
      shouldClearStallTimer({ currentTimeSec: 120.2, lastAdvancingTimeSec: 120.0 }),
      true
    );
    assert.equal(
      shouldClearStallTimer({ currentTimeSec: Number.NaN, lastAdvancingTimeSec: 10 }),
      false
    );
  });

  it('finds buffer gaps up to 4.5s and kicks frozen decoders inside buffered ranges', () => {
    const gapTarget = findBufferedGapTarget([{ start: 0, end: 10 }, { start: 13.4, end: 40 }], 10.0);
    assert.ok(gapTarget !== null && Math.abs(gapTarget - 13.45) < 1e-6);
    assert.equal(
      findBufferedGapTarget([{ start: 0, end: 10 }, { start: 20, end: 40 }], 10.0),
      null
    );
    assert.equal(
      findBufferedGapTarget([{ start: 0, end: 60 }], 25.0, { allowDecoderKick: false }),
      null
    );
    assert.equal(
      findBufferedGapTarget([{ start: 0, end: 60 }], 25.0, { allowDecoderKick: true }),
      25.15
    );
  });

  it('keeps MSE HLS active on a single transient mid-playback stall', () => {
    assert.equal(
      shouldPermanentlyDisableMseHls({
        fromDecoderError: false,
        hasMediaStarted: true,
        hlsRescueCount: 0,
      }),
      false
    );
    assert.equal(
      shouldPermanentlyDisableMseHls({
        fromDecoderError: false,
        hasMediaStarted: true,
        hlsRescueCount: 1,
      }),
      false
    );
    assert.equal(
      shouldPermanentlyDisableMseHls({
        fromDecoderError: false,
        hasMediaStarted: true,
        hlsRescueCount: 2,
      }),
      true
    );
    assert.equal(
      shouldPermanentlyDisableMseHls({
        fromDecoderError: false,
        hasMediaStarted: false,
        hlsRescueCount: 0,
      }),
      true
    );
    assert.equal(
      shouldPermanentlyDisableMseHls({
        fromDecoderError: true,
        hasMediaStarted: true,
        hlsRescueCount: 0,
      }),
      true
    );
  });

  it('auto-resumes unexpected visible pauses without fighting user pauses or hidden tabs', () => {
    assert.equal(
      shouldAutoResumeUnexpectedPause({
        isUserPaused: false,
        isInternalReloading: false,
        isClosedOrUnmounted: false,
        isEnded: false,
        hasMediaStarted: true,
        watchPartyPlaying: true,
        isDocumentVisible: true,
        retryCount: 0,
      }),
      true
    );
    assert.equal(
      shouldAutoResumeUnexpectedPause({
        isUserPaused: true,
        isInternalReloading: false,
        isClosedOrUnmounted: false,
        isEnded: false,
        hasMediaStarted: true,
        watchPartyPlaying: true,
        isDocumentVisible: true,
        retryCount: 0,
      }),
      false
    );
    assert.equal(
      shouldAutoResumeUnexpectedPause({
        isUserPaused: false,
        isInternalReloading: false,
        isClosedOrUnmounted: false,
        isEnded: false,
        hasMediaStarted: true,
        watchPartyPlaying: true,
        isDocumentVisible: false,
        retryCount: 0,
      }),
      false
    );
    assert.equal(
      shouldAutoResumeUnexpectedPause({
        isUserPaused: false,
        isInternalReloading: false,
        isClosedOrUnmounted: false,
        isEnded: false,
        hasMediaStarted: true,
        watchPartyPlaying: true,
        isDocumentVisible: true,
        retryCount: 3,
      }),
      false
    );
  });
});
