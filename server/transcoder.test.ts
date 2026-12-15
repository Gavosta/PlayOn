import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAudioOnlyAacOutputArgs,
  buildAudioOnlyMp3OutputArgs,
  parseFfprobeOutput,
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
