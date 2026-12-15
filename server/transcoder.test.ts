import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFfprobeOutput } from './transcoder.ts';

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
