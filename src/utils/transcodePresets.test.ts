import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_VIDEO_CLIENT_QUALITY,
  getVideoQualityPreset,
  resolveInitialMediaQuality,
  resolveInitialTranscodedMediaQuality,
  resolveInitialVideoQuality,
  resolveServerStreamVideoQuality,
} from './transcodePresets.ts';

describe('default playback video quality (1080p 12 Mbps)', () => {
  it('defines 1080p-medium as 1920px at 12 Mbps', () => {
    const preset = getVideoQualityPreset(DEFAULT_VIDEO_CLIENT_QUALITY);
    assert.equal(DEFAULT_VIDEO_CLIENT_QUALITY, '1080p-medium');
    assert.equal(preset.maxWidth, 1920);
    assert.equal(preset.bitrateKbps, 12000);
    assert.equal(preset.ffmpegBitrate, '12M');
  });

  it('defaults video playback quality to 1080p-medium when settings are unset or auto', () => {
    assert.equal(resolveInitialVideoQuality(null), '1080p-medium');
    assert.equal(resolveInitialVideoQuality({}), '1080p-medium');
    assert.equal(
      resolveInitialVideoQuality({ defaultClientQuality: 'auto' }),
      '1080p-medium'
    );
  });

  it('clamps auto default quality when admin maxQuality is below 1080p', () => {
    assert.equal(
      resolveInitialVideoQuality({ maxQuality: '720p', defaultClientQuality: 'auto' }),
      '720p-high'
    );
    assert.equal(
      resolveInitialVideoQuality({
        allowedVideoQualities: ['720p', '480p'],
        defaultClientQuality: 'auto',
      }),
      '720p'
    );
  });

  it('defaults films and series to 1080p-medium while allowing user upgrades and keeping audio original', () => {
    assert.equal(
      resolveInitialMediaQuality({ mediaKind: 'video' }),
      '1080p-medium'
    );
    assert.equal(
      resolveInitialMediaQuality({
        mediaKind: 'video',
        preferredVideoQuality: '4k',
        canChangeTranscode: true,
      }),
      '4k'
    );
    assert.equal(
      resolveInitialMediaQuality({
        mediaKind: 'video',
        preferredVideoQuality: 'original',
        canChangeTranscode: true,
      }),
      'original'
    );
    assert.equal(
      resolveInitialMediaQuality({
        mediaKind: 'video',
        preferredVideoQuality: '1080p-high',
        canChangeTranscode: false,
      }),
      '1080p-medium'
    );
    assert.equal(
      resolveInitialMediaQuality({ mediaKind: 'audio' }),
      'original'
    );
    assert.equal(
      resolveInitialMediaQuality({
        mediaKind: 'audio',
        preferredAudioQuality: 'audio-lossless',
      }),
      'audio-lossless'
    );
  });

  it('prevents saved Original video quality from bypassing the default transcode', () => {
    assert.equal(
      resolveInitialTranscodedMediaQuality({
        mediaKind: 'video',
        preferredVideoQuality: 'original',
      }),
      '1080p-medium'
    );
    assert.equal(
      resolveInitialTranscodedMediaQuality({
        mediaKind: 'video',
        preferredVideoQuality: 'original',
        settings: { allowedVideoQualities: ['720p', '480p'] },
      }),
      '720p'
    );
    assert.equal(
      resolveInitialTranscodedMediaQuality({
        mediaKind: 'audio',
        preferredAudioQuality: 'original',
      }),
      'original'
    );
  });

  it('allows any user-selected quality permitted by the host and clamps disallowed streams on the server', () => {
    const hostLimited = {
      allowedVideoQualities: ['1080p-medium', '1080p', '720p'] as const,
      maxQuality: '1080p' as const,
      defaultClientQuality: '1080p-medium' as const,
    };
    const settings = {
      ...hostLimited,
      allowedVideoQualities: [...hostLimited.allowedVideoQualities],
    };

    // Any choice enabled by the host is honored
    assert.equal(
      resolveServerStreamVideoQuality({ requested: '1080p', settings }),
      '1080p'
    );
    assert.equal(
      resolveServerStreamVideoQuality({ requested: '720p', settings }),
      '720p'
    );
    // Disallowed choices (original, 4k, 1080p-high) are clamped to highest allowed at or below
    assert.equal(
      resolveServerStreamVideoQuality({ requested: 'original', settings }),
      '1080p-medium'
    );
    assert.equal(
      resolveServerStreamVideoQuality({ requested: '4k', settings }),
      '1080p-medium'
    );
    // Account locked by access control cannot override default quality
    assert.equal(
      resolveServerStreamVideoQuality({
        requested: '720p',
        settings,
        canChangeTranscode: false,
      }),
      '1080p-medium'
    );
  });
});
