import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import {
  decodeId3Genre,
  estimateAudioBitrateKbps,
  extractEmbeddedAudioCover,
  findSidecarAudioCover,
  parseFlacHeaderBuffer,
  parseId3v1Buffer,
  parseId3v2Buffer,
  readEmbeddedAudioTags,
} from './audioMetadata.ts';

function encodeSynchsafe(value: number): Buffer {
  return Buffer.from([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ]);
}

function buildId3v23TextFrame(id: string, text: string, utf16Le = false): Buffer {
  const payload = utf16Le
    ? Buffer.concat([Buffer.from([0x01, 0xff, 0xfe]), Buffer.from(text, 'utf16le')])
    : Buffer.concat([Buffer.from([0x03]), Buffer.from(text, 'utf8')]);
  const header = Buffer.alloc(10);
  header.write(id, 0, 4, 'latin1');
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

test('parses ID3v2.3 UTF-16LE tags like Windows Explorer MP3 properties', () => {
  const frames = Buffer.concat([
    buildId3v23TextFrame('TIT2', 'Bad Boy', true),
    buildId3v23TextFrame('TPE1', '2BeingBang', true),
    buildId3v23TextFrame('TPE2', '2BeingBang', true),
    buildId3v23TextFrame('TALB', 'Extrait', true),
    buildId3v23TextFrame('TCON', 'Hip Hop Français', true),
    buildId3v23TextFrame('TYER', '2024', true),
  ]);
  const tagHeader = Buffer.concat([
    Buffer.from('ID3', 'latin1'),
    Buffer.from([0x03, 0x00, 0x00]),
    encodeSynchsafe(frames.length),
  ]);

  const parsed = parseId3v2Buffer(Buffer.concat([tagHeader, frames]));
  assert.equal(parsed?.title, 'Bad Boy');
  assert.equal(parsed?.artistName, '2BeingBang');
  assert.equal(parsed?.albumName, 'Extrait');
  assert.equal(parsed?.genre, 'Hip Hop Français');
  assert.equal(parsed?.year, 2024);
});

test('decodes ID3v1 numeric genre codes and keeps explicit text genres', () => {
  assert.equal(decodeId3Genre('(17)'), 'Rock');
  assert.equal(decodeId3Genre('7'), 'Hip Hop');
  assert.equal(decodeId3Genre('(7)Hip-Hop Francophone'), 'Hip Hop Francophone');
  assert.equal(decodeId3Genre('(7)Hip Hop Français'), 'Hip Hop Français');
  assert.equal(decodeId3Genre('Country'), 'Country');
});

test('parses ID3v1 trailer tags as fallback', () => {
  const tag = Buffer.alloc(128, 0);
  tag.write('TAG', 0, 3, 'latin1');
  tag.write('Old Track', 3, 'latin1');
  tag.write('Classic Artist', 33, 'latin1');
  tag.write('Greatest Hits', 63, 'latin1');
  tag.write('1998', 93, 'latin1');
  tag[127] = 17; // Rock

  const parsed = parseId3v1Buffer(tag);
  assert.equal(parsed?.title, 'Old Track');
  assert.equal(parsed?.artistName, 'Classic Artist');
  assert.equal(parsed?.albumName, 'Greatest Hits');
  assert.equal(parsed?.year, 1998);
  assert.equal(parsed?.genre, 'Rock');
});

test('reads FLAC STREAMINFO duration and VORBIS_COMMENT metadata', () => {
  // Build STREAMINFO block (34 bytes): 44100 Hz, 44100 * 185 samples (185s)
  const streamInfo = Buffer.alloc(34, 0);
  const sampleRate = 44100;
  streamInfo[10] = (sampleRate >> 12) & 0xff;
  streamInfo[11] = (sampleRate >> 4) & 0xff;
  streamInfo[12] = ((sampleRate & 0x0f) << 4) | 0x02;
  streamInfo.writeUInt32BE(sampleRate * 185, 14);
  const streamInfoHeader = Buffer.from([0x00, 0x00, 0x00, streamInfo.length]);

  const comments = [
    'TITLE=Fast Car',
    'ARTIST=Luke Combs',
    "ALBUM=Gettin' Old",
    'GENRE=Country',
    'DATE=2023',
  ].map((entry) => {
    const raw = Buffer.from(entry, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUInt32LE(raw.length, 0);
    return Buffer.concat([len, raw]);
  });
  const vendor = Buffer.from('test', 'utf8');
  const vendorLen = Buffer.alloc(4);
  vendorLen.writeUInt32LE(vendor.length, 0);
  const commentCount = Buffer.alloc(4);
  commentCount.writeUInt32LE(comments.length, 0);
  const vorbisPayload = Buffer.concat([vendorLen, vendor, commentCount, ...comments]);
  const vorbisHeader = Buffer.from([
    0x84, // isLast + type 4 (VORBIS_COMMENT)
    (vorbisPayload.length >> 16) & 0xff,
    (vorbisPayload.length >> 8) & 0xff,
    vorbisPayload.length & 0xff,
  ]);

  const flacBuf = Buffer.concat([
    Buffer.from('fLaC', 'latin1'),
    streamInfoHeader,
    streamInfo,
    vorbisHeader,
    vorbisPayload,
  ]);
  const parsed = parseFlacHeaderBuffer(flacBuf);
  assert.equal(parsed?.title, 'Fast Car');
  assert.equal(parsed?.artistName, 'Luke Combs');
  assert.equal(parsed?.albumName, "Gettin' Old");
  assert.equal(parsed?.genre, 'Country');
  assert.equal(parsed?.year, 2023);
  assert.equal(parsed?.durationSec, 185);
});

test('reads embedded audio tags from an MP3 file on disk without ffprobe', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-audio-tags-'));
  try {
    const mp3Path = path.join(tmpDir, 'Bad Boy.mp3');
    const frames = Buffer.concat([
      buildId3v23TextFrame('TIT2', 'Bad Boy', true),
      buildId3v23TextFrame('TPE1', '2BeingBang', true),
      buildId3v23TextFrame('TALB', 'Extrait', true),
      buildId3v23TextFrame('TCON', '(7)Hip Hop Français', true),
    ]);
    const header = Buffer.concat([
      Buffer.from('ID3', 'latin1'),
      Buffer.from([0x03, 0x00, 0x00]),
      encodeSynchsafe(frames.length),
    ]);
    fs.writeFileSync(mp3Path, Buffer.concat([header, frames, Buffer.alloc(1024, 0)]));
    const parsed = readEmbeddedAudioTags(mp3Path);
    assert.equal(parsed?.title, 'Bad Boy');
    assert.equal(parsed?.artistName, '2BeingBang');
    assert.equal(parsed?.albumName, 'Extrait');
    assert.equal(parsed?.genre, 'Hip Hop Français');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('estimates bitrate from file size and duration safely', () => {
  assert.equal(estimateAudioBitrateKbps(7_200_000, 180), 320);
  assert.equal(estimateAudioBitrateKbps(0, 180), undefined);
  assert.equal(estimateAudioBitrateKbps(7_200_000, 0), undefined);
});

test('extracts embedded ID3v2 APIC JPEG cover art and detects sidecar cover.jpg', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-audio-cover-'));
  try {
    const fakeJpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0xff, 0xd9,
    ]);
    const apicPayload = Buffer.concat([
      Buffer.from([0x00]), // ISO-8859-1
      Buffer.from('image/jpeg\0', 'latin1'),
      Buffer.from([0x03]), // Front cover
      Buffer.from('\0', 'latin1'), // Empty description
      fakeJpeg,
    ]);
    const apicHeader = Buffer.alloc(10);
    apicHeader.write('APIC', 0, 4, 'latin1');
    apicHeader.writeUInt32BE(apicPayload.length, 4);
    const frames = Buffer.concat([
      apicHeader,
      apicPayload,
      buildId3v23TextFrame('TIT2', 'Bad Boy', true),
    ]);
    const tagHeader = Buffer.concat([
      Buffer.from('ID3', 'latin1'),
      Buffer.from([0x03, 0x00, 0x00]),
      encodeSynchsafe(frames.length),
    ]);
    const mp3Path = path.join(tmpDir, 'Bad Boy.mp3');
    fs.writeFileSync(mp3Path, Buffer.concat([tagHeader, frames, Buffer.alloc(512, 0)]));

    const cover = extractEmbeddedAudioCover(mp3Path);
    assert.ok(cover);
    assert.equal(cover.ext, 'jpg');
    assert.equal(cover.mime, 'image/jpeg');
    assert.deepEqual(cover.data, fakeJpeg);

    const sidecarPath = path.join(tmpDir, 'cover.jpg');
    fs.writeFileSync(sidecarPath, fakeJpeg);
    assert.equal(findSidecarAudioCover(mp3Path), sidecarPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('continues past zero-size ID3v2 frames to read TCON and preserves Hip Hop verbatim', () => {
  const emptyFrame = Buffer.alloc(10, 0);
  emptyFrame.write('COMM', 0, 4, 'latin1');
  const frames = Buffer.concat([
    buildId3v23TextFrame('TIT2', 'Keep Genre', true),
    emptyFrame,
    buildId3v23TextFrame('TCON', 'Hip Hop', true),
  ]);
  const tagHeader = Buffer.concat([
    Buffer.from('ID3', 'latin1'),
    Buffer.from([0x03, 0x00, 0x00]),
    encodeSynchsafe(frames.length),
  ]);

  const parsed = parseId3v2Buffer(Buffer.concat([tagHeader, frames]));
  assert.equal(parsed?.title, 'Keep Genre');
  assert.equal(parsed?.genre, 'Hip Hop');
});
