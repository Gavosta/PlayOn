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

function buildMp4Atom(type: string, body: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body.length, 0);
  header.write(type, 4, 4, 'latin1');
  return Buffer.concat([header, body]);
}

function buildMp4DataAtom(typeIndicator: number, value: Buffer): Buffer {
  const meta = Buffer.alloc(8);
  meta.writeUInt32BE(typeIndicator, 0);
  return buildMp4Atom('data', Buffer.concat([meta, value]));
}

function buildId3v24Frame(id: string, payload: Buffer, nonSynchsafe = false): Buffer {
  const header = Buffer.alloc(10);
  header.write(id, 0, 4, 'latin1');
  if (nonSynchsafe) {
    header.writeUInt32BE(payload.length, 4);
  } else {
    encodeSynchsafe(payload.length).copy(header, 4);
  }
  return Buffer.concat([header, payload]);
}

test('decodes multi-value, concatenated, and refinement ID3 genre strings', () => {
  assert.equal(decodeId3Genre('(2), (17)'), 'Country, Rock');
  assert.equal(decodeId3Genre('(2)(17)'), 'Country, Rock');
  assert.equal(decodeId3Genre('17;1'), 'Rock, Classic Rock');
  assert.equal(decodeId3Genre('(RX)(2)Country'), 'Country');
  assert.equal(decodeId3Genre('(12), (2)'), 'Country');
  assert.equal(decodeId3Genre('(RX)(7)Hip-Hop Français'), 'Hip Hop Français');
});

test('reads ID3v2.4 TCON and TXXX GENRE after a non-synchsafe APIC frame and overrides generic placeholders', () => {
  // > 127 bytes so synchsafe and big-endian encodings differ
  const fakeApic = Buffer.concat([
    Buffer.from([0x00]),
    Buffer.from('image/jpeg\0', 'latin1'),
    Buffer.from([0x03]),
    Buffer.from('\0', 'latin1'),
    Buffer.alloc(300, 0xaa),
  ]);
  const tconPayload = Buffer.concat([Buffer.from([0x03]), Buffer.from('Musique', 'utf8')]);
  const txxxPayload = Buffer.concat([
    Buffer.from([0x03]),
    Buffer.from('GENRE\0Country', 'utf8'),
  ]);
  const tit2Payload = Buffer.concat([Buffer.from([0x03]), Buffer.from('Duckman', 'utf8')]);
  const frames = Buffer.concat([
    buildId3v24Frame('APIC', fakeApic, true),
    buildId3v24Frame('TIT2', tit2Payload),
    buildId3v24Frame('TCON', tconPayload),
    buildId3v24Frame('TXXX', txxxPayload),
  ]);
  const tagHeader = Buffer.concat([
    Buffer.from('ID3', 'latin1'),
    Buffer.from([0x04, 0x00, 0x00]),
    encodeSynchsafe(frames.length),
  ]);
  const parsed = parseId3v2Buffer(Buffer.concat([tagHeader, frames]));
  assert.equal(parsed?.title, 'Duckman');
  assert.equal(parsed?.genre, 'Country');
});

test('reads M4A ilst tags placed after an oversized covr atom (> 512 KB)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-m4a-tags-'));
  try {
    const hugeCover = Buffer.alloc(600 * 1024, 0x11);
    const covr = buildMp4Atom('covr', buildMp4DataAtom(13, hugeCover));
    const nam = buildMp4Atom('\xa9nam', buildMp4DataAtom(1, Buffer.from('Worst Comes To Worst', 'utf8')));
    const art = buildMp4Atom('\xa9ART', buildMp4DataAtom(1, Buffer.from('Riley Green', 'utf8')));
    const alb = buildMp4Atom('\xa9alb', buildMp4DataAtom(1, Buffer.from("Ain't My Last Rodeo", 'utf8')));
    const gen = buildMp4Atom('\xa9gen', buildMp4DataAtom(1, Buffer.from('Country', 'utf8')));
    const day = buildMp4Atom('\xa9day', buildMp4DataAtom(1, Buffer.from('2023-10-13', 'utf8')));
    const ilst = buildMp4Atom('ilst', Buffer.concat([covr, nam, art, alb, gen, day]));
    const meta = buildMp4Atom('meta', Buffer.concat([Buffer.alloc(4, 0), ilst]));
    const udta = buildMp4Atom('udta', meta);
    const moov = buildMp4Atom('moov', udta);
    const ftyp = buildMp4Atom('ftyp', Buffer.from('M4A \x00\x00\x00\x00M4A mp42', 'latin1'));

    const m4aPath = path.join(tmpDir, 'track.m4a');
    fs.writeFileSync(m4aPath, Buffer.concat([ftyp, moov]));

    const parsed = readEmbeddedAudioTags(m4aPath);
    assert.equal(parsed?.title, 'Worst Comes To Worst');
    assert.equal(parsed?.artistName, 'Riley Green');
    assert.equal(parsed?.albumName, "Ain't My Last Rodeo");
    assert.equal(parsed?.genre, 'Country');
    assert.equal(parsed?.year, 2023);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('reads MP4 UTF-16BE title and 1-byte numeric gnre atom', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-m4a-utf16-'));
  try {
    const titleLe = Buffer.from('Bailando', 'utf16le');
    const titleBe = Buffer.allocUnsafe(titleLe.length);
    for (let i = 0; i + 1 < titleLe.length; i += 2) {
      titleBe[i] = titleLe[i + 1];
      titleBe[i + 1] = titleLe[i];
    }
    const nam = buildMp4Atom('\xa9nam', buildMp4DataAtom(2, titleBe));
    const gnre = buildMp4Atom('gnre', buildMp4DataAtom(0, Buffer.from([18]))); // index 17 = Rock
    const ilst = buildMp4Atom('ilst', Buffer.concat([nam, gnre]));
    const meta = buildMp4Atom('meta', Buffer.concat([Buffer.alloc(4, 0), ilst]));
    const moov = buildMp4Atom('moov', meta);
    const ftyp = buildMp4Atom('ftyp', Buffer.from('M4A \x00\x00\x00\x00M4A mp42', 'latin1'));

    const m4aPath = path.join(tmpDir, 'utf16.m4a');
    fs.writeFileSync(m4aPath, Buffer.concat([ftyp, moov]));

    const parsed = readEmbeddedAudioTags(m4aPath);
    assert.equal(parsed?.title, 'Bailando');
    assert.equal(parsed?.genre, 'Rock');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('reads WAV RIFF LIST/INFO tags and prefers real embedded id3 chunk genre', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-wav-tags-'));
  try {
    const riffSubchunk = (id: string, text: string): Buffer => {
      const payload = Buffer.from(`${text}\0`, 'latin1');
      const pad = payload.length & 1 ? Buffer.from([0]) : Buffer.alloc(0);
      const head = Buffer.alloc(8);
      head.write(id, 0, 4, 'latin1');
      head.writeUInt32LE(payload.length, 4);
      return Buffer.concat([head, payload, pad]);
    };

    const fmtData = Buffer.alloc(16);
    fmtData.writeUInt16LE(1, 0); // PCM
    fmtData.writeUInt16LE(2, 2); // stereo
    fmtData.writeUInt32LE(44100, 4);
    fmtData.writeUInt32LE(176400, 8); // byteRate
    fmtData.writeUInt16LE(4, 12);
    fmtData.writeUInt16LE(16, 14);
    const fmtHead = Buffer.alloc(8);
    fmtHead.write('fmt ', 0, 4, 'latin1');
    fmtHead.writeUInt32LE(fmtData.length, 4);

    const dataBuf = Buffer.alloc(176400 * 10, 0); // 10s
    const dataHead = Buffer.alloc(8);
    dataHead.write('data', 0, 4, 'latin1');
    dataHead.writeUInt32LE(dataBuf.length, 4);

    const infoBody = Buffer.concat([
      Buffer.from('INFO', 'latin1'),
      riffSubchunk('INAM', 'WAV Song'),
      riffSubchunk('IART', 'WAV Artist'),
      riffSubchunk('IPRD', 'WAV Album'),
      riffSubchunk('IGNR', 'Musique'), // generic placeholder
      riffSubchunk('ICRD', '2025'),
    ]);
    const listHead = Buffer.alloc(8);
    listHead.write('LIST', 0, 4, 'latin1');
    listHead.writeUInt32LE(infoBody.length, 4);

    const id3Frames = Buffer.concat([buildId3v23TextFrame('TCON', 'Jazz', true)]);
    const id3Tag = Buffer.concat([
      Buffer.from('ID3', 'latin1'),
      Buffer.from([0x03, 0x00, 0x00]),
      encodeSynchsafe(id3Frames.length),
      id3Frames,
    ]);
    const id3ChunkHead = Buffer.alloc(8);
    id3ChunkHead.write('id3 ', 0, 4, 'latin1');
    id3ChunkHead.writeUInt32LE(id3Tag.length, 4);
    const id3Pad = id3Tag.length & 1 ? Buffer.from([0]) : Buffer.alloc(0);

    const riffBody = Buffer.concat([
      Buffer.from('WAVE', 'latin1'),
      fmtHead,
      fmtData,
      dataHead,
      dataBuf,
      listHead,
      infoBody,
      id3ChunkHead,
      id3Tag,
      id3Pad,
    ]);
    const riffHead = Buffer.alloc(8);
    riffHead.write('RIFF', 0, 4, 'latin1');
    riffHead.writeUInt32LE(riffBody.length, 4);

    const wavPath = path.join(tmpDir, 'song.wav');
    fs.writeFileSync(wavPath, Buffer.concat([riffHead, riffBody]));

    const parsed = readEmbeddedAudioTags(wavPath);
    assert.equal(parsed?.title, 'WAV Song');
    assert.equal(parsed?.artistName, 'WAV Artist');
    assert.equal(parsed?.albumName, 'WAV Album');
    assert.equal(parsed?.genre, 'Jazz');
    assert.equal(parsed?.year, 2025);
    assert.equal(parsed?.durationSec, 10);
    assert.equal(parsed?.isLosslessAudio, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('reads WMA/ASF Content Description, Extended Content Description (WM/Genre), and File Properties duration', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-wma-tags-'));
  try {
    const guid = (hex: string) => Buffer.from(hex, 'hex');
    const makeObj = (hex: string, body: Buffer) => {
      const size = Buffer.alloc(8);
      size.writeUInt32LE(24 + body.length, 0);
      return Buffer.concat([guid(hex), size, body]);
    };

    const filePropsBody = Buffer.alloc(64, 0);
    // playDuration = 123s in 100ns units (123 * 1e7 = 1,230,000,000) + preroll 3s (3000ms) -> 123s
    const playDur = 126 * 1e7;
    filePropsBody.writeUInt32LE(playDur >>> 0, 40);
    filePropsBody.writeUInt32LE(Math.floor(playDur / 0x100000000), 44);
    filePropsBody.writeUInt32LE(3000, 56);
    const fileProps = makeObj('a1dcab8c47a9cf118ee400c00c205365', filePropsBody);

    const titleBuf = Buffer.from('Blue Clear Sky\0', 'utf16le');
    const authorBuf = Buffer.from('George Strait\0', 'utf16le');
    const cdHead = Buffer.alloc(10, 0);
    cdHead.writeUInt16LE(titleBuf.length, 0);
    cdHead.writeUInt16LE(authorBuf.length, 2);
    const contentDesc = makeObj('3326b2758e66cf11a6d900aa0062ce6c', Buffer.concat([cdHead, titleBuf, authorBuf]));

    const makeDesc = (name: string, value: string) => {
      const nBuf = Buffer.from(`${name}\0`, 'utf16le');
      const vBuf = Buffer.from(`${value}\0`, 'utf16le');
      const nLen = Buffer.alloc(2);
      nLen.writeUInt16LE(nBuf.length, 0);
      const tLen = Buffer.alloc(4);
      tLen.writeUInt16LE(0, 0); // Unicode string
      tLen.writeUInt16LE(vBuf.length, 2);
      return Buffer.concat([nLen, nBuf, tLen, vBuf]);
    };
    const countBuf = Buffer.alloc(2);
    countBuf.writeUInt16LE(3, 0);
    const extDesc = makeObj(
      '40a4d0d207e3d21197f000a0c95ea850',
      Buffer.concat([
        countBuf,
        makeDesc('WM/Genre', 'Country'),
        makeDesc('WM/AlbumTitle', 'Blue Clear Sky'),
        makeDesc('WM/Year', '1996'),
      ])
    );

    const children = Buffer.concat([fileProps, contentDesc, extDesc]);
    const headerMeta = Buffer.alloc(14, 0);
    headerMeta.writeUInt32LE(30 + children.length, 0);
    headerMeta.writeUInt32LE(3, 8);
    headerMeta[12] = 0x01;
    headerMeta[13] = 0x02;
    const wmaBuf = Buffer.concat([guid('3026b2758e66cf11a6d900aa0062ce6c'), headerMeta, children]);

    const wmaPath = path.join(tmpDir, 'track.wma');
    fs.writeFileSync(wmaPath, wmaBuf);
    const parsed = readEmbeddedAudioTags(wmaPath);
    assert.equal(parsed?.title, 'Blue Clear Sky');
    assert.equal(parsed?.artistName, 'George Strait');
    assert.equal(parsed?.albumName, 'Blue Clear Sky');
    assert.equal(parsed?.genre, 'Country');
    assert.equal(parsed?.year, 1996);
    assert.equal(parsed?.durationSec, 123);
    assert.equal(parsed?.codec, 'WMA');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('reads AIFF embedded ID3 chunk metadata', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-aiff-tags-'));
  try {
    const id3Frames = Buffer.concat([
      buildId3v23TextFrame('TIT2', 'Lossless Track', true),
      buildId3v23TextFrame('TCON', 'Reggaeton', true),
    ]);
    const id3Tag = Buffer.concat([
      Buffer.from('ID3', 'latin1'),
      Buffer.from([0x03, 0x00, 0x00]),
      encodeSynchsafe(id3Frames.length),
      id3Frames,
    ]);
    const id3Head = Buffer.alloc(8);
    id3Head.write('ID3 ', 0, 4, 'latin1');
    id3Head.writeUInt32BE(id3Tag.length, 4);
    const pad = id3Tag.length & 1 ? Buffer.from([0]) : Buffer.alloc(0);
    const formBody = Buffer.concat([Buffer.from('AIFF', 'latin1'), id3Head, id3Tag, pad]);
    const formHead = Buffer.alloc(8);
    formHead.write('FORM', 0, 4, 'latin1');
    formHead.writeUInt32BE(formBody.length, 4);

    const aiffPath = path.join(tmpDir, 'track.aiff');
    fs.writeFileSync(aiffPath, Buffer.concat([formHead, formBody]));
    const parsed = readEmbeddedAudioTags(aiffPath);
    assert.equal(parsed?.title, 'Lossless Track');
    assert.equal(parsed?.genre, 'Reggaeton');
    assert.equal(parsed?.isLosslessAudio, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('reads APEv2 trailer tags placed before an ID3v1 footer', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-ape-tags-'));
  try {
    const makeItem = (key: string, val: string) => {
      const valBuf = Buffer.from(val, 'utf8');
      const head = Buffer.alloc(8);
      head.writeUInt32LE(valBuf.length, 0);
      head.writeUInt32LE(0, 4); // UTF-8 text
      return Buffer.concat([head, Buffer.from(`${key}\0`, 'latin1'), valBuf]);
    };
    const items = Buffer.concat([
      makeItem('Title', 'APE Track'),
      makeItem('Artist', 'APE Artist'),
      makeItem('Genre', 'Country'),
      makeItem('Year', '2024'),
    ]);
    const footer = Buffer.alloc(32, 0);
    footer.write('APETAGEX', 0, 8, 'latin1');
    footer.writeUInt32LE(2000, 8);
    footer.writeUInt32LE(items.length + 32, 12);
    footer.writeUInt32LE(4, 16);

    const id3v1 = Buffer.alloc(128, 0);
    id3v1.write('TAG', 0, 3, 'latin1');
    id3v1[127] = 12; // Other (should NOT beat APEv2 'Country')

    const mp3Path = path.join(tmpDir, 'ape.mp3');
    fs.writeFileSync(mp3Path, Buffer.concat([Buffer.alloc(1024, 0), items, footer, id3v1]));
    const parsed = readEmbeddedAudioTags(mp3Path);
    assert.equal(parsed?.title, 'APE Track');
    assert.equal(parsed?.artistName, 'APE Artist');
    assert.equal(parsed?.genre, 'Country');
    assert.equal(parsed?.year, 2024);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('reads MP4 freeform ---- com.apple.iTunes GENRE atom and survives lowercase ID3v2 frames', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playon-mp4-freeform-'));
  try {
    const mean = buildMp4Atom('mean', Buffer.concat([Buffer.alloc(4, 0), Buffer.from('com.apple.iTunes', 'utf8')]));
    const name = buildMp4Atom('name', Buffer.concat([Buffer.alloc(4, 0), Buffer.from('GENRE', 'utf8')]));
    const data = buildMp4DataAtom(1, Buffer.from('Country', 'utf8'));
    const freeform = buildMp4Atom('----', Buffer.concat([mean, name, data]));
    const ilst = buildMp4Atom('ilst', freeform);
    const meta = buildMp4Atom('meta', Buffer.concat([Buffer.alloc(4, 0), ilst]));
    const moov = buildMp4Atom('moov', meta);
    const ftyp = buildMp4Atom('ftyp', Buffer.from('M4A \x00\x00\x00\x00M4A mp42', 'latin1'));
    const m4aPath = path.join(tmpDir, 'freeform.m4a');
    fs.writeFileSync(m4aPath, Buffer.concat([ftyp, moov]));
    assert.equal(readEmbeddedAudioTags(m4aPath)?.genre, 'Country');

    const frames = Buffer.concat([
      buildId3v23TextFrame('comm', 'ignored', false),
      buildId3v23TextFrame('tcon', 'Rock', true),
    ]);
    const tagHeader = Buffer.concat([
      Buffer.from('ID3', 'latin1'),
      Buffer.from([0x03, 0x00, 0x00]),
      encodeSynchsafe(frames.length),
    ]);
    assert.equal(parseId3v2Buffer(Buffer.concat([tagHeader, frames]))?.genre, 'Rock');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
