import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAudioOnlyAacOutputArgs,
  buildAudioOnlyMp3OutputArgs,
  buildVideoOutputAudioArgs,
  parseFfprobeOutput,
  rewriteHlsPlaylistSegments,
} from './transcoder.ts';

test('reads embedded audio tags for the local music library without external lookup', () => {
  const probed = parseFfprobeOutput(
    JSON.stringify({
      format: {
        duration: '180',
        bit_rate: '320000',
        tags: {
          TITLE: 'Track title',
          ARTIST: 'Track artist',
          ALBUM: 'Track album',
          GENRE: 'Jazz',
          DATE: '2024-07-12',
        },
      },
      streams: [{ codec_type: 'audio', codec_name: 'mp3', channels: 2 }],
    }),
    'MP3'
  );

  assert.equal(probed?.title, 'Track title');
  assert.equal(probed?.artistName, 'Track artist');
  assert.equal(probed?.albumName, 'Track album');
  assert.equal(probed?.genre, 'Jazz');
  assert.equal(probed?.year, 2024);
  assert.equal(probed?.bitrateKbps, 320);
});

test('reads ID3/Windows tag aliases, numeric genres, and falls back to audio stream bitrate', () => {
  const probed = parseFfprobeOutput(
    JSON.stringify({
      format: {
        duration: '200',
        tags: {
          TIT2: 'Bad Boy',
          AUTHORS: '2BeingBang',
          TALB: 'Extrait',
          TCON: '(7)Hip Hop Français',
          TYER: '2024',
        },
      },
      streams: [{ codec_type: 'audio', codec_name: 'mp3', channels: 2, bit_rate: '320000' }],
    }),
    'MP3'
  );

  assert.equal(probed?.title, 'Bad Boy');
  assert.equal(probed?.artistName, '2BeingBang');
  assert.equal(probed?.albumName, 'Extrait');
  assert.equal(probed?.genre, 'Hip Hop Français');
  assert.equal(probed?.year, 2024);
  assert.equal(probed?.bitrateKbps, 320);
});

test('streams transcoded AAC audio in flushed MP4 fragments for browser playback', () => {
  const args = buildAudioOnlyAacOutputArgs(1, 'stereo');

  assert.ok(args.includes('0:a:1?'));
  assert.equal(args[args.indexOf('-flush_packets') + 1], '1');
  assert.equal(args[args.indexOf('-frag_duration') + 1], '1000000');
  assert.equal(args[args.indexOf('-min_frag_duration') + 1], '500000');
  assert.equal(args[args.indexOf('-movflags') + 1], 'frag_keyframe+empty_moov+default_base_moof');
  assert.equal(args[args.indexOf('-ac') + 1], '2');
  assert.equal(args[args.indexOf('-f') + 1], 'mp4');
});

test('builds a stereo MP3 fallback stream for clients that reject AAC', () => {
  const args = buildAudioOnlyMp3OutputArgs(0);

  assert.ok(args.includes('0:a:0?'));
  assert.equal(args[args.indexOf('-c:a') + 1], 'libmp3lame');
  assert.equal(args[args.indexOf('-ac') + 1], '2');
  assert.equal(args[args.indexOf('-b:a') + 1], '320k');
  assert.equal(args[args.indexOf('-f') + 1], 'mp3');
});

test('re-encodes and resamples secondary audio tracks and HLS TS audio instead of copying raw packets', () => {
  const baseOpts = {
    filePath: '/media/movie.mp4',
    mediaKind: 'video' as const,
    quality: 'original' as const,
    videoCodec: 'auto' as const,
    audioCodec: 'auto' as const,
    audioLayout: 'auto' as const,
    hardwareMode: 'cpu' as const,
    sourceAudioCodec: 'aac',
    sourceAudioChannels: 2,
    audioTrackIndex: 0,
  };

  const mp4PrimaryArgs = buildVideoOutputAudioArgs(baseOpts, false, true, false);
  assert.deepEqual(mp4PrimaryArgs, ['-c:a', 'copy']);

  const secondaryTrackArgs = buildVideoOutputAudioArgs(
    { ...baseOpts, audioTrackIndex: 1 },
    false,
    true,
    false
  );
  assert.equal(secondaryTrackArgs[secondaryTrackArgs.indexOf('-c:a') + 1], 'aac');
  assert.equal(secondaryTrackArgs[secondaryTrackArgs.indexOf('-ac') + 1], '2');
  assert.ok(secondaryTrackArgs.includes('aresample=async=1:first_pts=0'));

  const hlsPrimaryArgs = buildVideoOutputAudioArgs(baseOpts, false, true, true);
  assert.equal(hlsPrimaryArgs[hlsPrimaryArgs.indexOf('-c:a') + 1], 'aac');
  assert.equal(hlsPrimaryArgs[hlsPrimaryArgs.indexOf('-ac') + 1], '2');
  assert.ok(hlsPrimaryArgs.includes('aresample=async=1:first_pts=0'));
});

test('rewrites HLS segment URLs with tickets even when Windows ffmpeg emits CRLF playlists', () => {
  const crlfPlaylist = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXTINF:2.000000,',
    'seg_00000.ts',
    '#EXTINF:2.000000,',
    'seg_00001.ts',
    '',
  ].join('\r\n');

  const rewritten = rewriteHlsPlaylistSegments(
    crlfPlaylist,
    'movie-123',
    'abcdef1234567890',
    'ticket=tok-xyz'
  );

  assert.ok(
    rewritten.includes('/api/stream/movie-123/hls/abcdef1234567890/seg_00000.ts?ticket=tok-xyz'),
    'First segment must include stream path and ticket'
  );
  assert.ok(
    rewritten.includes('/api/stream/movie-123/hls/abcdef1234567890/seg_00001.ts?ticket=tok-xyz'),
    'Second segment must include stream path and ticket'
  );
  assert.doesNotMatch(rewritten, /^seg_0000\d\.ts\r?$/m);
});

test('parseFfprobeOutput records disposition.default on audio tracks', () => {
  const probed = parseFfprobeOutput(
    JSON.stringify({
      format: { duration: '6000' },
      streams: [
        { index: 0, codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080 },
        {
          index: 1,
          codec_type: 'audio',
          codec_name: 'eac3',
          channels: 6,
          tags: { language: 'eng', title: 'VO' },
          disposition: { default: 0 },
        },
        {
          index: 2,
          codec_type: 'audio',
          codec_name: 'eac3',
          channels: 6,
          tags: { language: 'fra', title: 'VF' },
          disposition: { default: 1 },
        },
      ],
    }),
    'MKV'
  );

  assert.equal(probed?.audioTracks.length, 2);
  assert.equal(probed?.audioTracks[0]?.isDefault, false);
  assert.equal(probed?.audioTracks[1]?.isDefault, true);
  assert.equal(probed?.audioTracks[1]?.language, 'FRA');
});

test('parseFfprobeOutput reads uppercase tags, language-ietf, and non-generic handler_name', () => {
  const probed = parseFfprobeOutput(
    JSON.stringify({
      format: { duration: '2400' },
      streams: [
        { index: 0, codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080 },
        {
          index: 1,
          codec_type: 'audio',
          codec_name: 'aac',
          channels: 2,
          tags: { 'LANGUAGE-IETF': 'en-US', handler_name: 'English' },
          disposition: { default: 0 },
        },
        {
          index: 2,
          codec_type: 'audio',
          codec_name: 'aac',
          channels: 2,
          tags: { LANGUAGE: 'fra', handler_name: 'SoundHandler', TITLE: 'VFF' },
          disposition: { default: 1 },
        },
      ],
    }),
    'MP4'
  );

  assert.equal(probed?.audioTracks.length, 2);
  assert.equal(probed?.audioTracks[0]?.language, 'EN-US');
  assert.equal(probed?.audioTracks[0]?.title, 'English');
  assert.equal(probed?.audioTracks[1]?.language, 'FRA');
  assert.equal(probed?.audioTracks[1]?.title, 'VFF');
});
