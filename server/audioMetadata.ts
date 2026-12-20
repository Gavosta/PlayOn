import fs from 'fs';
import path from 'path';

export interface EmbeddedAudioTags {
  title?: string;
  artistName?: string;
  albumName?: string;
  genre?: string;
  year?: number;
  durationSec?: number;
  bitrateKbps?: number;
  codec?: string;
  isLosslessAudio?: boolean;
}

export interface EmbeddedAudioCover {
  data: Buffer;
  ext: 'jpg' | 'png' | 'webp' | 'gif';
  mime: string;
}

const AUDIO_FILE_EXTENSIONS = new Set([
  '.mp3',
  '.flac',
  '.m4a',
  '.mp4',
  '.aac',
  '.alac',
  '.ogg',
  '.oga',
  '.opus',
  '.wav',
  '.aif',
  '.aiff',
  '.wma',
  '.mka',
  '.wv',
  '.ape',
]);

// Standard ID3v1 genre table (indices 0..191)
const ID3V1_GENRES: Record<number, string> = {
  0: 'Blues',
  1: 'Classic Rock',
  2: 'Country',
  3: 'Dance',
  4: 'Disco',
  5: 'Funk',
  6: 'Grunge',
  7: 'Hip Hop',
  8: 'Jazz',
  9: 'Metal',
  10: 'New Age',
  11: 'Oldies',
  12: 'Other',
  13: 'Pop',
  14: 'R&B',
  15: 'Rap',
  16: 'Reggae',
  17: 'Rock',
  18: 'Techno',
  19: 'Industrial',
  20: 'Alternative',
  21: 'Ska',
  22: 'Death Metal',
  23: 'Pranks',
  24: 'Soundtrack',
  25: 'Euro-Techno',
  26: 'Ambient',
  27: 'Trip-Hop',
  28: 'Vocal',
  29: 'Jazz+Funk',
  30: 'Fusion',
  31: 'Trance',
  32: 'Classical',
  33: 'Instrumental',
  34: 'Acid',
  35: 'House',
  36: 'Game',
  37: 'Sound Clip',
  38: 'Gospel',
  39: 'Noise',
  40: 'AlternRock',
  41: 'Bass',
  42: 'Soul',
  43: 'Punk',
  44: 'Space',
  45: 'Meditative',
  46: 'Instrumental Pop',
  47: 'Instrumental Rock',
  48: 'Ethnic',
  49: 'Gothic',
  50: 'Darkwave',
  51: 'Techno-Industrial',
  52: 'Electronic',
  53: 'Pop-Folk',
  54: 'Eurodance',
  55: 'Dream',
  56: 'Southern Rock',
  57: 'Comedy',
  58: 'Cult',
  59: 'Gangsta',
  60: 'Top 40',
  61: 'Christian Rap',
  62: 'Pop/Funk',
  63: 'Jungle',
  64: 'Native American',
  65: 'Cabaret',
  66: 'New Wave',
  67: 'Psychedelic',
  68: 'Rave',
  69: 'Showtunes',
  70: 'Trailer',
  71: 'Lo-Fi',
  72: 'Tribal',
  73: 'Acid Punk',
  74: 'Acid Jazz',
  75: 'Polka',
  76: 'Retro',
  77: 'Musical',
  78: 'Rock & Roll',
  79: 'Hard Rock',
  80: 'Folk',
  81: 'Folk-Rock',
  82: 'National Folk',
  83: 'Swing',
  84: 'Fast Fusion',
  85: 'Bebob',
  86: 'Latin',
  87: 'Revival',
  88: 'Celtic',
  89: 'Bluegrass',
  90: 'Avantgarde',
  91: 'Gothic Rock',
  92: 'Progressive Rock',
  93: 'Psychedelic Rock',
  94: 'Symphonic Rock',
  95: 'Slow Rock',
  96: 'Big Band',
  97: 'Chorus',
  98: 'Easy Listening',
  99: 'Acoustic',
  100: 'Humour',
  101: 'Speech',
  102: 'Chanson',
  103: 'Opera',
  104: 'Chamber Music',
  105: 'Sonata',
  106: 'Symphony',
  107: 'Booty Bass',
  108: 'Primus',
  109: 'Porn Groove',
  110: 'Satire',
  111: 'Slow Jam',
  112: 'Club',
  113: 'Tango',
  114: 'Samba',
  115: 'Folklore',
  116: 'Ballad',
  117: 'Power Ballad',
  118: 'Rhythmic Soul',
  119: 'Freestyle',
  120: 'Duet',
  121: 'Punk Rock',
  122: 'Drum Solo',
  123: 'A Cappella',
  124: 'Euro-House',
  125: 'Dance Hall',
  126: 'Goa',
  127: 'Drum & Bass',
  128: 'Club-House',
  129: 'Hardcore',
  130: 'Terror',
  131: 'Indie',
  132: 'BritPop',
  133: 'Negerpunk',
  134: 'Polsk Punk',
  135: 'Beat',
  136: 'Christian Gangsta Rap',
  137: 'Heavy Metal',
  138: 'Black Metal',
  139: 'Crossover',
  140: 'Contemporary Christian',
  141: 'Christian Rock',
  142: 'Merengue',
  143: 'Salsa',
  144: 'Thrash Metal',
  145: 'Anime',
  146: 'JPop',
  147: 'Synthpop',
};

const MAX_HEADER_READ_BYTES = 4 * 1024 * 1024;
const MAX_COVER_READ_BYTES = 16 * 1024 * 1024;
const MAX_OGG_READ_BYTES = 256 * 1024;
const MAX_MP4_ILST_READ_BYTES = 512 * 1024;
const MAX_MP4_COVR_READ_BYTES = 12 * 1024 * 1024;

export function isAudioFileExtension(filePath: string): boolean {
  return AUDIO_FILE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function cleanTagString(value?: string | null): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    // eslint-disable-next-line no-control-regex
    .replace(/\u0000+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || undefined;
}

function parseYear(value?: string | null): number | undefined {
  if (!value) return undefined;
  const match = value.match(/\b(19|20)\d{2}\b/);
  if (!match) return undefined;
  const num = Number(match[0]);
  return Number.isFinite(num) && num >= 1900 && num <= 2100 ? num : undefined;
}

function normalizeHipHopSpelling(value: string): string {
  return value.replace(/\bhip\s*[-–—]\s*hop\b/gi, (match) =>
    match[0] === match[0].toLowerCase() ? 'hip hop' : 'Hip Hop'
  );
}

export function decodeId3Genre(raw?: string | null): string | undefined {
  const cleaned = cleanTagString(raw);
  if (!cleaned) return undefined;

  // Pattern "(17)Rock" or "(7)Hip-Hop Français" -> prefer explicit text if present
  const prefixMatch = cleaned.match(/^\((\d{1,3})\)\s*(.+)$/);
  if (prefixMatch) {
    const tail = cleanTagString(prefixMatch[2]);
    if (tail && !/^\(\d{1,3}\)$/.test(tail)) return normalizeHipHopSpelling(tail);
    const code = Number(prefixMatch[1]);
    return ID3V1_GENRES[code] || tail;
  }

  // Pattern "(17)" or "17" -> map numeric ID3v1 code
  const codeOnly = cleaned.match(/^\(?(\d{1,3})\)?$/);
  if (codeOnly) {
    const code = Number(codeOnly[1]);
    return ID3V1_GENRES[code] || undefined;
  }

  return normalizeHipHopSpelling(cleaned);
}

export function estimateAudioBitrateKbps(
  sizeBytes?: number,
  durationSec?: number
): number | undefined {
  if (!sizeBytes || !durationSec || sizeBytes <= 0 || durationSec <= 0) return undefined;
  const kbps = Math.round((sizeBytes * 8) / durationSec / 1000);
  if (!Number.isFinite(kbps) || kbps < 16 || kbps > 10000) return undefined;
  return kbps;
}

function readSynchsafeInt(buf: Buffer, offset: number): number {
  if (offset + 4 > buf.length) return 0;
  return (
    ((buf[offset] & 0x7f) << 21) |
    ((buf[offset + 1] & 0x7f) << 14) |
    ((buf[offset + 2] & 0x7f) << 7) |
    (buf[offset + 3] & 0x7f)
  );
}

function removeUnsyncBytes(buf: Buffer): Buffer {
  const out: number[] = [];
  for (let i = 0; i < buf.length; i += 1) {
    out.push(buf[i]);
    if (buf[i] === 0xff && i + 1 < buf.length && buf[i + 1] === 0x00) {
      i += 1;
    }
  }
  return Buffer.from(out);
}

function decodeId3TextFrame(payload: Buffer): string | undefined {
  if (payload.length < 2) return undefined;
  const encoding = payload[0];
  const raw = payload.subarray(1);
  let decoded = '';

  if (encoding === 0x00) {
    // ISO-8859-1 / Latin-1 (also handles Windows-1252 printable ASCII/French accents)
    decoded = raw.toString('latin1');
  } else if (encoding === 0x01) {
    // UTF-16 with BOM
    if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
      const body = raw.subarray(2);
      const swapped = Buffer.allocUnsafe(body.length - (body.length % 2));
      for (let i = 0; i + 1 < body.length; i += 2) {
        swapped[i] = body[i + 1];
        swapped[i + 1] = body[i];
      }
      decoded = swapped.toString('utf16le');
    } else if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
      decoded = raw.subarray(2).toString('utf16le');
    } else {
      decoded = raw.toString('utf16le');
    }
  } else if (encoding === 0x02) {
    // UTF-16BE without BOM
    const swapped = Buffer.allocUnsafe(raw.length - (raw.length % 2));
    for (let i = 0; i + 1 < raw.length; i += 2) {
      swapped[i] = raw[i + 1];
      swapped[i + 1] = raw[i];
    }
    decoded = swapped.toString('utf16le');
  } else if (encoding === 0x03) {
    decoded = raw.toString('utf8');
  } else {
    decoded = payload.toString('utf8');
  }

  // ID3v2.4 may separate multiple values with NUL characters
  const parts = decoded
    .split('\u0000')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return undefined;
  return cleanTagString(parts.join(', '));
}

export function parseId3v2Buffer(buf: Buffer): EmbeddedAudioTags | null {
  if (buf.length < 10) return null;
  if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return null; // "ID3"

  const majorVersion = buf[3];
  if (majorVersion < 2 || majorVersion > 4) return null;
  const flags = buf[5];
  const unsyncAll = (flags & 0x80) !== 0;
  const hasExtendedHeader = (flags & 0x40) !== 0;
  const tagSize = readSynchsafeInt(buf, 6);
  if (tagSize <= 0) return null;

  let body = buf.subarray(10, Math.min(buf.length, 10 + tagSize));
  if (unsyncAll) {
    body = removeUnsyncBytes(body);
  }

  let offset = 0;
  if (hasExtendedHeader && majorVersion >= 3 && body.length >= 4) {
    const extSize =
      majorVersion === 4 ? readSynchsafeInt(body, 0) : body.readUInt32BE(0);
    offset += majorVersion === 4 ? Math.max(4, extSize) : 4 + Math.max(0, extSize);
  }

  const tags: EmbeddedAudioTags = {};
  let albumArtist: string | undefined;

  while (offset < body.length) {
    if (majorVersion === 2) {
      if (offset + 6 > body.length) break;
      const frameId = body.subarray(offset, offset + 3).toString('latin1');
      if (!/^[A-Z0-9]{3}$/.test(frameId)) break;
      const frameSize =
        (body[offset + 3] << 16) | (body[offset + 4] << 8) | body[offset + 5];
      offset += 6;
      if (frameSize <= 0 || offset + frameSize > body.length) break;
      const payload = body.subarray(offset, offset + frameSize);
      offset += frameSize;

      if (frameId === 'TT2' && !tags.title) tags.title = decodeId3TextFrame(payload);
      else if (frameId === 'TP1' && !tags.artistName) tags.artistName = decodeId3TextFrame(payload);
      else if (frameId === 'TP2' && !albumArtist) albumArtist = decodeId3TextFrame(payload);
      else if (frameId === 'TAL' && !tags.albumName) tags.albumName = decodeId3TextFrame(payload);
      else if (frameId === 'TCO' && !tags.genre) tags.genre = decodeId3Genre(decodeId3TextFrame(payload));
      else if (frameId === 'TYE' && !tags.year) tags.year = parseYear(decodeId3TextFrame(payload));
    } else {
      if (offset + 10 > body.length) break;
      const frameId = body.subarray(offset, offset + 4).toString('latin1');
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
      const rawSize =
        majorVersion === 4
          ? readSynchsafeInt(body, offset + 4)
          : body.readUInt32BE(offset + 4);
      const frameFlags2 = body[offset + 9];
      offset += 10;
      if (rawSize === 0) continue;
      if (rawSize < 0) break;
      if (offset + rawSize > body.length) {
        // Truncated header read (common when huge embedded APIC cover precedes text frames)
        break;
      }
      let payload = body.subarray(offset, offset + rawSize);
      offset += rawSize;

      if (majorVersion === 4) {
        const hasDataLengthIndicator = (frameFlags2 & 0x01) !== 0;
        const frameUnsync = (frameFlags2 & 0x02) !== 0;
        if (hasDataLengthIndicator && payload.length > 4) {
          payload = payload.subarray(4);
        }
        if (frameUnsync) {
          payload = removeUnsyncBytes(payload);
        }
      }

      if (frameId === 'TIT2' && !tags.title) tags.title = decodeId3TextFrame(payload);
      else if (frameId === 'TPE1' && !tags.artistName) tags.artistName = decodeId3TextFrame(payload);
      else if (frameId === 'TPE2' && !albumArtist) albumArtist = decodeId3TextFrame(payload);
      else if (frameId === 'TALB' && !tags.albumName) tags.albumName = decodeId3TextFrame(payload);
      else if (frameId === 'TCON' && !tags.genre) tags.genre = decodeId3Genre(decodeId3TextFrame(payload));
      else if ((frameId === 'TYER' || frameId === 'TDRC') && !tags.year) {
        tags.year = parseYear(decodeId3TextFrame(payload));
      }
    }
  }

  if (!tags.artistName && albumArtist) {
    tags.artistName = albumArtist;
  }

  return hasAnyTag(tags) ? tags : null;
}

export function parseId3v1Buffer(tail: Buffer): EmbeddedAudioTags | null {
  if (tail.length < 128) return null;
  const start = tail.length - 128;
  if (tail.subarray(start, start + 3).toString('latin1') !== 'TAG') return null;

  const title = cleanTagString(tail.subarray(start + 3, start + 33).toString('latin1'));
  const artistName = cleanTagString(tail.subarray(start + 33, start + 63).toString('latin1'));
  const albumName = cleanTagString(tail.subarray(start + 63, start + 93).toString('latin1'));
  const year = parseYear(tail.subarray(start + 93, start + 97).toString('latin1'));
  const genreByte = tail[start + 127];
  const genre = genreByte <= 147 ? ID3V1_GENRES[genreByte] : undefined;

  const tags: EmbeddedAudioTags = { title, artistName, albumName, year, genre };
  return hasAnyTag(tags) ? tags : null;
}

function parseVorbisCommentBlock(buf: Buffer, offset: number): EmbeddedAudioTags | null {
  if (offset + 4 > buf.length) return null;
  const vendorLen = buf.readUInt32LE(offset);
  let pos = offset + 4 + vendorLen;
  if (pos + 4 > buf.length) return null;
  const count = buf.readUInt32LE(pos);
  pos += 4;
  if (count > 5000) return null;

  const tags: EmbeddedAudioTags = {};
  let albumArtist: string | undefined;

  for (let i = 0; i < count && pos + 4 <= buf.length; i += 1) {
    const len = buf.readUInt32LE(pos);
    pos += 4;
    if (pos + len > buf.length) break;
    const entry = buf.subarray(pos, pos + len).toString('utf8');
    pos += len;
    const eqIdx = entry.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = entry.slice(0, eqIdx).trim().toUpperCase();
    const value = cleanTagString(entry.slice(eqIdx + 1));
    if (!value) continue;

    if (key === 'TITLE' && !tags.title) tags.title = value;
    else if ((key === 'ARTIST' || key === 'PERFORMER') && !tags.artistName) tags.artistName = value;
    else if ((key === 'ALBUMARTIST' || key === 'ALBUM ARTIST') && !albumArtist) albumArtist = value;
    else if (key === 'ALBUM' && !tags.albumName) tags.albumName = value;
    else if (key === 'GENRE' && !tags.genre) tags.genre = decodeId3Genre(value);
    else if ((key === 'DATE' || key === 'YEAR' || key === 'ORIGINALDATE') && !tags.year) {
      tags.year = parseYear(value);
    }
  }

  if (!tags.artistName && albumArtist) {
    tags.artistName = albumArtist;
  }

  return hasAnyTag(tags) ? tags : null;
}

export function parseFlacHeaderBuffer(buf: Buffer): EmbeddedAudioTags | null {
  if (buf.length < 4 || buf.subarray(0, 4).toString('latin1') !== 'fLaC') return null;

  let offset = 4;
  let tags: EmbeddedAudioTags = { codec: 'FLAC', isLosslessAudio: true };

  while (offset + 4 <= buf.length) {
    const header = buf[offset];
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const blockLength =
      (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3];
    offset += 4;
    if (offset + blockLength > buf.length) break;

    if (blockType === 0 && blockLength >= 18) {
      // STREAMINFO: sample rate (20 bits) + channels (3 bits) + bps (5 bits) + total samples (36 bits)
      const b10 = buf[offset + 10];
      const b11 = buf[offset + 11];
      const b12 = buf[offset + 12];
      const b13 = buf[offset + 13];
      const sampleRate = (b10 << 12) | (b11 << 4) | (b12 >> 4);
      const totalSamplesHigh = b13 & 0x0f;
      const totalSamplesLow = buf.readUInt32BE(offset + 14);
      const totalSamples = totalSamplesHigh * 0x100000000 + totalSamplesLow;
      if (sampleRate > 0 && totalSamples > 0) {
        tags.durationSec = Math.round(totalSamples / sampleRate);
      }
    } else if (blockType === 4) {
      const commentTags = parseVorbisCommentBlock(buf, offset);
      if (commentTags) {
        tags = mergeEmbeddedTags(tags, commentTags);
      }
    }

    offset += blockLength;
    if (isLast) break;
  }

  return hasAnyTag(tags) ? tags : null;
}

export function parseOggTagsBuffer(buf: Buffer): EmbeddedAudioTags | null {
  if (buf.length < 28 || buf.subarray(0, 4).toString('latin1') !== 'OggS') return null;
  const vorbisIdx = buf.indexOf(Buffer.from([0x03, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73])); // "\x03vorbis"
  if (vorbisIdx >= 0 && vorbisIdx + 7 < buf.length) {
    const parsed = parseVorbisCommentBlock(buf, vorbisIdx + 7);
    if (parsed) return { ...parsed, codec: 'VORBIS' };
  }
  const opusIdx = buf.indexOf(Buffer.from('OpusTags', 'latin1'));
  if (opusIdx >= 0 && opusIdx + 8 < buf.length) {
    const parsed = parseVorbisCommentBlock(buf, opusIdx + 8);
    if (parsed) return { ...parsed, codec: 'OPUS' };
  }
  return null;
}

function parseMp4IlstBuffer(buf: Buffer): EmbeddedAudioTags | null {
  const tags: EmbeddedAudioTags = {};
  let albumArtist: string | undefined;

  let offset = 0;
  while (offset + 8 <= buf.length) {
    const atomSize = buf.readUInt32BE(offset);
    if (atomSize < 8 || offset + atomSize > buf.length) break;
    const atomType = buf.subarray(offset + 4, offset + 8).toString('latin1');

    // Look for child "data" atom inside ilst item atom
    let childOffset = offset + 8;
    while (childOffset + 8 <= offset + atomSize) {
      const childSize = buf.readUInt32BE(childOffset);
      if (childSize < 16 || childOffset + childSize > offset + atomSize) break;
      const childType = buf.subarray(childOffset + 4, childOffset + 8).toString('latin1');
      if (childType === 'data') {
        const dataType = buf.readUInt32BE(childOffset + 8);
        const valueBuf = buf.subarray(childOffset + 16, childOffset + childSize);
        if (dataType === 1 || dataType === 0) {
          if (atomType === 'gnre' && valueBuf.length >= 2 && !tags.genre) {
            const genreIdx = valueBuf.readUInt16BE(0) - 1;
            tags.genre = ID3V1_GENRES[genreIdx];
          } else {
            const text = cleanTagString(valueBuf.toString('utf8'));
            if (text) {
              if (atomType === '\xa9nam' && !tags.title) tags.title = text;
              else if (atomType === '\xa9ART' && !tags.artistName) tags.artistName = text;
              else if (atomType === 'aART' && !albumArtist) albumArtist = text;
              else if (atomType === '\xa9alb' && !tags.albumName) tags.albumName = text;
              else if (atomType === '\xa9gen' && !tags.genre) tags.genre = decodeId3Genre(text);
              else if (atomType === '\xa9day' && !tags.year) tags.year = parseYear(text);
            }
          }
        }
        break;
      }
      childOffset += childSize;
    }

    offset += atomSize;
  }

  if (!tags.artistName && albumArtist) {
    tags.artistName = albumArtist;
  }

  return hasAnyTag(tags) ? tags : null;
}

function readMp4AtomTags(fd: number, fileSize: number): EmbeddedAudioTags | null {
  const header = Buffer.alloc(16);

  const MAX_MP4_ATOM_ITERATIONS = 4096;

  const findChildAtom = (
    start: number,
    end: number,
    targetType: string
  ): { contentStart: number; atomEnd: number } | null => {
    let pos = start;
    let iterations = 0;
    while (pos + 8 <= end && iterations < MAX_MP4_ATOM_ITERATIONS) {
      iterations += 1;
      const headRead = fs.readSync(fd, header, 0, 8, pos);
      if (headRead < 8) return null;
      let size = header.readUInt32BE(0);
      const type = header.subarray(4, 8).toString('latin1');
      let headerSize = 8;
      if (size === 1) {
        if (pos + 16 > end) return null;
        const extRead = fs.readSync(fd, header, 8, 8, pos + 8);
        if (extRead < 8) return null;
        const hi = header.readUInt32BE(8);
        const lo = header.readUInt32BE(12);
        size = hi * 0x100000000 + lo;
        headerSize = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (!Number.isFinite(size) || size < headerSize || pos + size > end) return null;
      if (type === targetType) {
        return { contentStart: pos + headerSize, atomEnd: pos + size };
      }
      pos += size;
    }
    return null;
  };

  const moov = findChildAtom(0, fileSize, 'moov');
  if (!moov) return null;
  const udta = findChildAtom(moov.contentStart, moov.atomEnd, 'udta');
  if (!udta) return null;
  const meta = findChildAtom(udta.contentStart, udta.atomEnd, 'meta');
  if (!meta) return null;
  // meta atom starts with a 4-byte version/flags header
  const ilst = findChildAtom(meta.contentStart + 4, meta.atomEnd, 'ilst');
  if (!ilst) return null;

  const ilstSize = Math.min(ilst.atomEnd - ilst.contentStart, MAX_MP4_ILST_READ_BYTES);
  if (ilstSize <= 0) return null;
  const ilstBuf = Buffer.alloc(ilstSize);
  fs.readSync(fd, ilstBuf, 0, ilstSize, ilst.contentStart);
  return parseMp4IlstBuffer(ilstBuf);
}

function hasAnyTag(tags: EmbeddedAudioTags | null | undefined): boolean {
  if (!tags) return false;
  return Boolean(
    tags.title ||
      tags.artistName ||
      tags.albumName ||
      tags.genre ||
      tags.year ||
      (typeof tags.durationSec === 'number' && tags.durationSec > 0) ||
      (typeof tags.bitrateKbps === 'number' && tags.bitrateKbps > 0)
  );
}

export function mergeEmbeddedTags(
  primary: EmbeddedAudioTags | null | undefined,
  fallback: EmbeddedAudioTags | null | undefined
): EmbeddedAudioTags {
  const durationSec =
    primary?.durationSec && primary.durationSec > 0
      ? primary.durationSec
      : fallback?.durationSec && fallback.durationSec > 0
        ? fallback.durationSec
        : undefined;
  const bitrateKbps =
    primary?.bitrateKbps && primary.bitrateKbps > 0
      ? primary.bitrateKbps
      : fallback?.bitrateKbps && fallback.bitrateKbps > 0
        ? fallback.bitrateKbps
        : undefined;
  return {
    title: primary?.title || fallback?.title,
    artistName: primary?.artistName || fallback?.artistName,
    albumName: primary?.albumName || fallback?.albumName,
    genre: primary?.genre || fallback?.genre,
    year: primary?.year || fallback?.year,
    durationSec,
    bitrateKbps,
    codec: primary?.codec || fallback?.codec,
    isLosslessAudio: primary?.isLosslessAudio ?? fallback?.isLosslessAudio,
  };
}

export function readEmbeddedAudioTags(filePath: string): EmbeddedAudioTags | null {
  if (!isAudioFileExtension(filePath)) return null;
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 16) return null;

    fd = fs.openSync(filePath, 'r');
    const magic = Buffer.alloc(12);
    const magicBytes = fs.readSync(fd, magic, 0, Math.min(12, stat.size), 0);
    if (magicBytes < 4) return null;

    const ext = path.extname(filePath).toLowerCase();
    let result: EmbeddedAudioTags = {};

    // ID3v2 header (MP3, WAV, etc.) — seek past large APIC frames so trailing text frames are still read
    if (magic[0] === 0x49 && magic[1] === 0x44 && magic[2] === 0x33 && magicBytes >= 10) {
      const id3Size = readSynchsafeInt(magic, 6);
      const readLen = Math.min(stat.size, 10 + id3Size, MAX_HEADER_READ_BYTES);
      if (readLen > 10) {
        const buf = Buffer.alloc(readLen);
        fs.readSync(fd, buf, 0, readLen, 0);
        result = mergeEmbeddedTags(result, parseId3v2Buffer(buf));
      }
      if (
        !result.title ||
        !result.artistName ||
        !result.albumName ||
        !result.genre ||
        !result.year
      ) {
        result = mergeEmbeddedTags(result, readId3v2TagsFromFd(fd, stat.size));
      }
    }

    // FLAC header
    if (magic.subarray(0, 4).toString('latin1') === 'fLaC') {
      const readLen = Math.min(stat.size, MAX_HEADER_READ_BYTES);
      const buf = Buffer.alloc(readLen);
      fs.readSync(fd, buf, 0, readLen, 0);
      result = mergeEmbeddedTags(result, parseFlacHeaderBuffer(buf));
    }

    // OGG Vorbis / Opus
    if (magic.subarray(0, 4).toString('latin1') === 'OggS') {
      const readLen = Math.min(stat.size, MAX_OGG_READ_BYTES);
      const buf = Buffer.alloc(readLen);
      fs.readSync(fd, buf, 0, readLen, 0);
      result = mergeEmbeddedTags(result, parseOggTagsBuffer(buf));
    }

    // MP4 / M4A / ALAC container
    if (
      magicBytes >= 8 &&
      (magic.subarray(4, 8).toString('latin1') === 'ftyp' ||
        ext === '.m4a' ||
        ext === '.mp4' ||
        ext === '.alac')
    ) {
      result = mergeEmbeddedTags(result, readMp4AtomTags(fd, stat.size));
    }

    // ID3v1 / ID3v1.1 trailer fallback (very common on older MP3s)
    if (
      stat.size >= 128 &&
      (!result.title || !result.artistName || !result.albumName || !result.genre || !result.year)
    ) {
      const tail = Buffer.alloc(128);
      fs.readSync(fd, tail, 0, 128, stat.size - 128);
      result = mergeEmbeddedTags(result, parseId3v1Buffer(tail));
    }

    if (!result.bitrateKbps && result.durationSec && result.durationSec > 0) {
      result.bitrateKbps = estimateAudioBitrateKbps(stat.size, result.durationSec);
    }

    return hasAnyTag(result) ? result : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
}

function detectImageFormatFromBytes(
  data: Buffer
): { ext: 'jpg' | 'png' | 'webp' | 'gif'; mime: string } | null {
  if (!data || data.length < 12) return null;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47 &&
    data[4] === 0x0d &&
    data[5] === 0x0a &&
    data[6] === 0x1a &&
    data[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (
    data.subarray(0, 4).toString('latin1') === 'RIFF' &&
    data.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  const gifHead = data.subarray(0, 6).toString('latin1');
  if (gifHead === 'GIF87a' || gifHead === 'GIF89a') {
    return { ext: 'gif', mime: 'image/gif' };
  }
  return null;
}

function findTerminatedOffset(buf: Buffer, start: number, encoding: number): number {
  if (encoding === 1 || encoding === 2) {
    for (let i = start; i + 1 < buf.length; i += 2) {
      if (buf[i] === 0x00 && buf[i + 1] === 0x00) {
        return i + 2;
      }
    }
    return -1;
  }
  const idx = buf.indexOf(0x00, start);
  return idx >= 0 ? idx + 1 : -1;
}

function parseId3ApicPayload(payload: Buffer): { pictureType: number; cover: EmbeddedAudioCover } | null {
  if (payload.length < 16) return null;
  const encoding = payload[0];
  const mimeEnd = payload.indexOf(0x00, 1);
  if (mimeEnd < 0 || mimeEnd + 2 >= payload.length) return null;
  const pictureType = payload[mimeEnd + 1];
  const descEnd = findTerminatedOffset(payload, mimeEnd + 2, encoding);
  if (descEnd < 0 || descEnd >= payload.length) return null;
  const data = payload.subarray(descEnd);
  if (data.length < 12 || data.length > MAX_COVER_READ_BYTES) return null;
  const format = detectImageFormatFromBytes(data);
  if (!format) return null;
  return { pictureType, cover: { data: Buffer.from(data), ext: format.ext, mime: format.mime } };
}

function parseId3PicPayload(payload: Buffer): { pictureType: number; cover: EmbeddedAudioCover } | null {
  if (payload.length < 16) return null;
  const encoding = payload[0];
  const pictureType = payload[4];
  const descEnd = findTerminatedOffset(payload, 5, encoding);
  if (descEnd < 0 || descEnd >= payload.length) return null;
  const data = payload.subarray(descEnd);
  if (data.length < 12 || data.length > MAX_COVER_READ_BYTES) return null;
  const format = detectImageFormatFromBytes(data);
  if (!format) return null;
  return { pictureType, cover: { data: Buffer.from(data), ext: format.ext, mime: format.mime } };
}

function parseFlacPicturePayload(
  payload: Buffer
): { pictureType: number; cover: EmbeddedAudioCover } | null {
  if (payload.length < 32) return null;
  let pos = 0;
  const pictureType = payload.readUInt32BE(pos);
  pos += 4;
  const mimeLen = payload.readUInt32BE(pos);
  pos += 4;
  if (pos + mimeLen + 4 > payload.length) return null;
  pos += mimeLen;
  const descLen = payload.readUInt32BE(pos);
  pos += 4;
  if (pos + descLen + 20 > payload.length) return null;
  pos += descLen + 16; // skip width, height, depth, colors
  const dataLen = payload.readUInt32BE(pos);
  pos += 4;
  if (dataLen < 12 || dataLen > MAX_COVER_READ_BYTES || pos + dataLen > payload.length) return null;
  const data = payload.subarray(pos, pos + dataLen);
  const format = detectImageFormatFromBytes(data);
  if (!format) return null;
  return { pictureType, cover: { data: Buffer.from(data), ext: format.ext, mime: format.mime } };
}

function readId3v2TagsFromFd(fd: number, fileSize: number): EmbeddedAudioTags | null {
  const header = Buffer.alloc(10);
  if (fs.readSync(fd, header, 0, 10, 0) < 10) return null;
  if (header[0] !== 0x49 || header[1] !== 0x44 || header[2] !== 0x33) return null;
  const majorVersion = header[3];
  if (majorVersion < 2 || majorVersion > 4) return null;
  const flags = header[5];
  if ((flags & 0x80) !== 0) return null; // unsyncAll handled by buffer path
  const hasExtendedHeader = (flags & 0x40) !== 0;
  const tagSize = readSynchsafeInt(header, 6);
  const tagEnd = Math.min(fileSize, 10 + tagSize);
  let pos = 10;

  if (hasExtendedHeader && majorVersion >= 3 && pos + 4 <= tagEnd) {
    const extBuf = Buffer.alloc(4);
    if (fs.readSync(fd, extBuf, 0, 4, pos) < 4) return null;
    const extSize = majorVersion === 4 ? readSynchsafeInt(extBuf, 0) : extBuf.readUInt32BE(0);
    pos += majorVersion === 4 ? Math.max(4, extSize) : 4 + Math.max(0, extSize);
  }

  const tags: EmbeddedAudioTags = {};
  let albumArtist: string | undefined;
  const frameHead = Buffer.alloc(10);
  const textFrameIds = new Set(['TT2', 'TP1', 'TP2', 'TAL', 'TCO', 'TYE', 'TIT2', 'TPE1', 'TPE2', 'TALB', 'TCON', 'TYER', 'TDRC']);
  let iterations = 0;

  while (pos < tagEnd && iterations < 512) {
    iterations += 1;
    const headLen = majorVersion === 2 ? 6 : 10;
    if (pos + headLen > tagEnd) break;
    if (fs.readSync(fd, frameHead, 0, headLen, pos) < headLen) break;
    const frameId =
      majorVersion === 2
        ? frameHead.subarray(0, 3).toString('latin1')
        : frameHead.subarray(0, 4).toString('latin1');
    if (majorVersion === 2 ? !/^[A-Z0-9]{3}$/.test(frameId) : !/^[A-Z0-9]{4}$/.test(frameId)) {
      break;
    }
    const rawSize =
      majorVersion === 2
        ? (frameHead[3] << 16) | (frameHead[4] << 8) | frameHead[5]
        : majorVersion === 4
          ? readSynchsafeInt(frameHead, 4)
          : frameHead.readUInt32BE(4);
    const frameFlags2 = majorVersion === 4 ? frameHead[9] : 0;
    pos += headLen;
    if (rawSize === 0) continue;
    if (rawSize < 0 || pos + rawSize > tagEnd) break;

    if (textFrameIds.has(frameId) && rawSize <= 64 * 1024) {
      let payload: Buffer = Buffer.alloc(rawSize);
      if (fs.readSync(fd, payload, 0, rawSize, pos) === rawSize) {
        if (majorVersion === 4) {
          if ((frameFlags2 & 0x01) !== 0 && payload.length > 4) payload = payload.subarray(4);
          if ((frameFlags2 & 0x02) !== 0) payload = removeUnsyncBytes(payload);
        }
        if ((frameId === 'TIT2' || frameId === 'TT2') && !tags.title) tags.title = decodeId3TextFrame(payload);
        else if ((frameId === 'TPE1' || frameId === 'TP1') && !tags.artistName) tags.artistName = decodeId3TextFrame(payload);
        else if ((frameId === 'TPE2' || frameId === 'TP2') && !albumArtist) albumArtist = decodeId3TextFrame(payload);
        else if ((frameId === 'TALB' || frameId === 'TAL') && !tags.albumName) tags.albumName = decodeId3TextFrame(payload);
        else if ((frameId === 'TCON' || frameId === 'TCO') && !tags.genre) tags.genre = decodeId3Genre(decodeId3TextFrame(payload));
        else if ((frameId === 'TYER' || frameId === 'TDRC' || frameId === 'TYE') && !tags.year) {
          tags.year = parseYear(decodeId3TextFrame(payload));
        }
      }
    }

    pos += rawSize;
  }

  if (!tags.artistName && albumArtist) tags.artistName = albumArtist;
  return hasAnyTag(tags) ? tags : null;
}

export function parseId3v2CoverFromBuffer(buf: Buffer): EmbeddedAudioCover | null {
  if (buf.length < 10) return null;
  if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return null;
  const majorVersion = buf[3];
  if (majorVersion < 2 || majorVersion > 4) return null;
  const flags = buf[5];
  const unsyncAll = (flags & 0x80) !== 0;
  const hasExtendedHeader = (flags & 0x40) !== 0;
  const tagSize = readSynchsafeInt(buf, 6);
  if (tagSize <= 0) return null;

  let body = buf.subarray(10, Math.min(buf.length, 10 + tagSize));
  if (unsyncAll) body = removeUnsyncBytes(body);

  let offset = 0;
  if (hasExtendedHeader && majorVersion >= 3 && body.length >= 4) {
    const extSize = majorVersion === 4 ? readSynchsafeInt(body, 0) : body.readUInt32BE(0);
    offset += majorVersion === 4 ? Math.max(4, extSize) : 4 + Math.max(0, extSize);
  }

  let fallbackCover: EmbeddedAudioCover | null = null;
  while (offset < body.length) {
    const headLen = majorVersion === 2 ? 6 : 10;
    if (offset + headLen > body.length) break;
    const frameId =
      majorVersion === 2
        ? body.subarray(offset, offset + 3).toString('latin1')
        : body.subarray(offset, offset + 4).toString('latin1');
    if (majorVersion === 2 ? !/^[A-Z0-9]{3}$/.test(frameId) : !/^[A-Z0-9]{4}$/.test(frameId)) {
      break;
    }
    const rawSize =
      majorVersion === 2
        ? (body[offset + 3] << 16) | (body[offset + 4] << 8) | body[offset + 5]
        : majorVersion === 4
          ? readSynchsafeInt(body, offset + 4)
          : body.readUInt32BE(offset + 4);
    const frameFlags2 = majorVersion === 4 ? body[offset + 9] : 0;
    offset += headLen;
    if (rawSize <= 0 || offset + rawSize > body.length) break;
    let payload = body.subarray(offset, offset + rawSize);
    offset += rawSize;

    if (majorVersion === 2 && frameId === 'PIC') {
      const parsed = parseId3PicPayload(payload);
      if (parsed) {
        if (parsed.pictureType === 3) return parsed.cover;
        if (!fallbackCover) fallbackCover = parsed.cover;
      }
    } else if (majorVersion >= 3 && frameId === 'APIC') {
      if (majorVersion === 4) {
        if ((frameFlags2 & 0x01) !== 0 && payload.length > 4) payload = payload.subarray(4);
        if ((frameFlags2 & 0x02) !== 0) payload = removeUnsyncBytes(payload);
      }
      const parsed = parseId3ApicPayload(payload);
      if (parsed) {
        if (parsed.pictureType === 3) return parsed.cover;
        if (!fallbackCover) fallbackCover = parsed.cover;
      }
    }
  }
  return fallbackCover;
}

function readFlacCoverFromFd(fd: number, fileSize: number): EmbeddedAudioCover | null {
  let offset = 4;
  const header = Buffer.alloc(4);
  let fallbackCover: EmbeddedAudioCover | null = null;
  let iterations = 0;

  while (offset + 4 <= fileSize && iterations < 128) {
    iterations += 1;
    if (fs.readSync(fd, header, 0, 4, offset) < 4) break;
    const isLast = (header[0] & 0x80) !== 0;
    const blockType = header[0] & 0x7f;
    const blockLength = (header[1] << 16) | (header[2] << 8) | header[3];
    offset += 4;
    if (offset + blockLength > fileSize) break;

    if (blockType === 6 && blockLength >= 32 && blockLength <= MAX_COVER_READ_BYTES) {
      const payload = Buffer.alloc(blockLength);
      if (fs.readSync(fd, payload, 0, blockLength, offset) === blockLength) {
        const parsed = parseFlacPicturePayload(payload);
        if (parsed) {
          if (parsed.pictureType === 3) return parsed.cover;
          if (!fallbackCover) fallbackCover = parsed.cover;
        }
      }
    }

    offset += blockLength;
    if (isLast) break;
  }
  return fallbackCover;
}

function readOggCoverFromBuffer(buf: Buffer): EmbeddedAudioCover | null {
  const marker = Buffer.from('METADATA_BLOCK_PICTURE=', 'latin1');
  let searchFrom = 0;
  let fallbackCover: EmbeddedAudioCover | null = null;

  while (searchFrom < buf.length) {
    const idx = buf.indexOf(marker, searchFrom);
    if (idx < 0 || idx < 4) break;
    const commentLen = buf.readUInt32LE(idx - 4);
    const valueStart = idx + marker.length;
    const valueLen = commentLen - marker.length;
    if (valueLen > 16 && valueLen <= MAX_COVER_READ_BYTES * 2 && valueStart + valueLen <= buf.length) {
      const b64 = buf.subarray(valueStart, valueStart + valueLen).toString('latin1').trim();
      if (/^[A-Za-z0-9+/=\r\n]+$/.test(b64)) {
        const raw = Buffer.from(b64, 'base64');
        const parsed = parseFlacPicturePayload(raw);
        if (parsed) {
          if (parsed.pictureType === 3) return parsed.cover;
          if (!fallbackCover) fallbackCover = parsed.cover;
        }
      }
    }
    searchFrom = idx + marker.length;
  }
  return fallbackCover;
}

function readMp4CoverFromFd(fd: number, fileSize: number): EmbeddedAudioCover | null {
  const header = Buffer.alloc(16);
  const MAX_MP4_ATOM_ITERATIONS = 4096;

  const findChildAtom = (
    start: number,
    end: number,
    targetType: string
  ): { contentStart: number; atomEnd: number } | null => {
    let pos = start;
    let iterations = 0;
    while (pos + 8 <= end && iterations < MAX_MP4_ATOM_ITERATIONS) {
      iterations += 1;
      if (fs.readSync(fd, header, 0, 8, pos) < 8) return null;
      let size = header.readUInt32BE(0);
      const type = header.subarray(4, 8).toString('latin1');
      let headerSize = 8;
      if (size === 1) {
        if (pos + 16 > end) return null;
        if (fs.readSync(fd, header, 8, 8, pos + 8) < 8) return null;
        size = header.readUInt32BE(8) * 0x100000000 + header.readUInt32BE(12);
        headerSize = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (!Number.isFinite(size) || size < headerSize || pos + size > end) return null;
      if (type === targetType) {
        return { contentStart: pos + headerSize, atomEnd: pos + size };
      }
      pos += size;
    }
    return null;
  };

  const moov = findChildAtom(0, fileSize, 'moov');
  if (!moov) return null;
  const udta = findChildAtom(moov.contentStart, moov.atomEnd, 'udta');
  if (!udta) return null;
  const meta = findChildAtom(udta.contentStart, udta.atomEnd, 'meta');
  if (!meta) return null;
  const ilst = findChildAtom(meta.contentStart + 4, meta.atomEnd, 'ilst');
  if (!ilst) return null;
  const covr = findChildAtom(ilst.contentStart, ilst.atomEnd, 'covr');
  if (!covr) return null;
  const dataAtom = findChildAtom(covr.contentStart, covr.atomEnd, 'data');
  if (!dataAtom) return null;

  const dataLen = dataAtom.atomEnd - (dataAtom.contentStart + 8);
  if (dataLen < 12 || dataLen > MAX_MP4_COVR_READ_BYTES) return null;
  const dataBuf = Buffer.alloc(dataLen);
  if (fs.readSync(fd, dataBuf, 0, dataLen, dataAtom.contentStart + 8) !== dataLen) return null;
  const format = detectImageFormatFromBytes(dataBuf);
  if (!format) return null;
  return { data: dataBuf, ext: format.ext, mime: format.mime };
}

export function extractEmbeddedAudioCover(filePath: string): EmbeddedAudioCover | null {
  if (!isAudioFileExtension(filePath)) return null;
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 32) return null;
    fd = fs.openSync(filePath, 'r');
    const magic = Buffer.alloc(12);
    const magicBytes = fs.readSync(fd, magic, 0, Math.min(12, stat.size), 0);
    if (magicBytes < 4) return null;
    const ext = path.extname(filePath).toLowerCase();

    if (magic[0] === 0x49 && magic[1] === 0x44 && magic[2] === 0x33 && magicBytes >= 10) {
      const id3Size = readSynchsafeInt(magic, 6);
      const readLen = Math.min(stat.size, 10 + id3Size, MAX_COVER_READ_BYTES);
      if (readLen > 10) {
        const buf = Buffer.alloc(readLen);
        fs.readSync(fd, buf, 0, readLen, 0);
        return parseId3v2CoverFromBuffer(buf);
      }
      return null;
    }

    if (magic.subarray(0, 4).toString('latin1') === 'fLaC') {
      return readFlacCoverFromFd(fd, stat.size);
    }

    if (magic.subarray(0, 4).toString('latin1') === 'OggS') {
      const readLen = Math.min(stat.size, 2 * 1024 * 1024);
      const buf = Buffer.alloc(readLen);
      fs.readSync(fd, buf, 0, readLen, 0);
      return readOggCoverFromBuffer(buf);
    }

    if (
      magicBytes >= 8 &&
      (magic.subarray(4, 8).toString('latin1') === 'ftyp' ||
        ext === '.m4a' ||
        ext === '.mp4' ||
        ext === '.alac')
    ) {
      return readMp4CoverFromFd(fd, stat.size);
    }

    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
}

const SIDECAR_COVER_BASENAMES = new Set([
  'cover',
  'folder',
  'album',
  'front',
  'artwork',
  'albumart',
  'albumartsmall',
]);
const SIDECAR_COVER_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export function findSidecarAudioCover(
  filePath: string,
  options?: { allowFolderFallback?: boolean }
): string | null {
  const allowFolderFallback = options?.allowFolderFallback !== false;
  try {
    const dir = path.dirname(filePath);
    const trackStem = path.basename(filePath, path.extname(filePath)).toLowerCase();
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    let folderCandidate: string | null = null;

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!SIDECAR_COVER_EXTS.has(ext)) continue;
      const stem = path.basename(entry.name, ext).toLowerCase();
      const fullPath = path.join(dir, entry.name);
      if (stem === trackStem) {
        return fullPath;
      }
      if (allowFolderFallback && !folderCandidate && SIDECAR_COVER_BASENAMES.has(stem)) {
        folderCandidate = fullPath;
      }
    }
    if (!allowFolderFallback) return null;
    if (folderCandidate) return folderCandidate;

    const dirName = path.basename(dir);
    if (/^(?:disc|disk|cd)\s*\d+$/i.test(dirName)) {
      const parentDir = path.dirname(dir);
      if (parentDir && parentDir !== dir) {
        const parentEntries = fs.readdirSync(parentDir, { withFileTypes: true });
        for (const entry of parentEntries) {
          if (!entry.isFile()) continue;
          const ext = path.extname(entry.name).toLowerCase();
          if (!SIDECAR_COVER_EXTS.has(ext)) continue;
          const stem = path.basename(entry.name, ext).toLowerCase();
          if (SIDECAR_COVER_BASENAMES.has(stem)) {
            return path.join(parentDir, entry.name);
          }
        }
      }
    }

    return null;
  } catch {
    return null;
  }
}
