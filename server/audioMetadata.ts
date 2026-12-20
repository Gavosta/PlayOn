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
const MAX_OGG_READ_BYTES = 1024 * 1024;
const MAX_MP4_COVR_READ_BYTES = 12 * 1024 * 1024;
const MAX_MP4_TEXT_ATOM_BYTES = 64 * 1024;

const GENERIC_GENRE_PLACEHOLDERS = new Set([
  'musique',
  'musiques',
  'music',
  'audio',
  'other',
  'autre',
  'unknown',
  'inconnu',
  'misc',
  'genre',
]);

function isGenericGenrePlaceholder(value?: string | null): boolean {
  if (!value) return true;
  const norm = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  return !norm || GENERIC_GENRE_PLACEHOLDERS.has(norm);
}

function preferGenreValue(current?: string, candidate?: string): string | undefined {
  if (!candidate) return current;
  if (!current) return candidate;
  if (isGenericGenrePlaceholder(current) && !isGenericGenrePlaceholder(candidate)) {
    return candidate;
  }
  return current;
}

function dedupeAndJoinGenres(values: Array<string | undefined>): string | undefined {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    const cleaned = cleanTagString(val);
    if (!cleaned) continue;
    const key = cleaned
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  if (out.length === 0) return undefined;
  const nonGeneric = out.filter((g) => !isGenericGenrePlaceholder(g));
  return (nonGeneric.length > 0 ? nonGeneric : out).join(', ');
}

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

  // Handle single ID3v2.3 prefix "(7)Hip-Hop Francophone" -> prefer explicit text tail
  const singlePrefixMatch = cleaned.match(/^\((\d{1,3})\)\s*([^()]+)$/);
  if (singlePrefixMatch) {
    const tail = cleanTagString(singlePrefixMatch[2]);
    if (tail) return normalizeHipHopSpelling(tail);
    const code = Number(singlePrefixMatch[1]);
    return ID3V1_GENRES[code] || undefined;
  }

  // Single numeric code "(17)" or "17"
  const codeOnly = cleaned.match(/^\(?(\d{1,3})\)?$/);
  if (codeOnly) {
    const code = Number(codeOnly[1]);
    return ID3V1_GENRES[code] || undefined;
  }

  // Multi-value / concatenated ID3v2.3/v2.4 tokens: "(2), (17)", "(2)(17)", "(2)(17)Rock", "17;1"
  if (/\(\s*(?:\d{1,3}|RX|CR)\s*\)/i.test(cleaned) || /[,;|]/.test(cleaned)) {
    const decodedTokens: string[] = [];
    const chunks = cleaned
      .replace(/\)\s*(?=\()/g, '), ')
      .split(/\s*[,;|]\s*/)
      .map((part) => part.trim())
      .filter(Boolean);

    for (const chunk of chunks) {
      if (/^\(\s*(?:RX|CR)\s*\)$/i.test(chunk)) continue;
      // Check "(code)Text" inside a multi-value chunk
      const prefixChunk = chunk.match(/^\((\d{1,3})\)\s*([^()]+)$/);
      if (prefixChunk) {
        const tail = cleanTagString(prefixChunk[2]);
        if (tail) {
          decodedTokens.push(normalizeHipHopSpelling(tail));
          continue;
        }
        const mapped = ID3V1_GENRES[Number(prefixChunk[1])];
        if (mapped) decodedTokens.push(mapped);
        continue;
      }
      const numChunk = chunk.match(/^\(?(\d{1,3})\)?$/);
      if (numChunk) {
        const mapped = ID3V1_GENRES[Number(numChunk[1])];
        if (mapped) decodedTokens.push(mapped);
        continue;
      }
      // Strip leading (RX)/(CR) refinement tags if attached to text
      const stripped = cleanTagString(chunk.replace(/^(?:\(\s*(?:RX|CR)\s*\)\s*)+/i, ''));
      if (stripped) {
        decodedTokens.push(normalizeHipHopSpelling(stripped));
      }
    }

    const joined = dedupeAndJoinGenres(decodedTokens);
    if (joined) return joined;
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

function isPlausibleId3v2FrameBoundary(head: Buffer): boolean {
  if (head.length < 4) return false;
  if (head[0] === 0 && head[1] === 0 && head[2] === 0 && head[3] === 0) return true;
  const id = head.subarray(0, 4).toString('latin1');
  return /^[A-Za-z0-9 ]{4}$/.test(id) && id.trim().length >= 3;
}

function resolveId3v24FrameSizeFromBuffer(
  body: Buffer,
  offset: number
): number {
  const syncSize = readSynchsafeInt(body, offset + 4);
  const beSize = body.readUInt32BE(offset + 4);
  if (syncSize === beSize) return syncSize;

  const afterHeader = offset + 10;
  const syncValid =
    syncSize >= 0 &&
    afterHeader + syncSize <= body.length &&
    (afterHeader + syncSize === body.length ||
      isPlausibleId3v2FrameBoundary(body.subarray(afterHeader + syncSize, afterHeader + syncSize + 4)));
  if (syncValid) return syncSize;

  const beValid =
    beSize >= 0 &&
    afterHeader + beSize <= body.length &&
    (afterHeader + beSize === body.length ||
      isPlausibleId3v2FrameBoundary(body.subarray(afterHeader + beSize, afterHeader + beSize + 4)));
  if (beValid) return beSize;

  return syncSize;
}

function resolveId3v24FrameSizeFromFd(
  fd: number,
  frameHead: Buffer,
  pos: number,
  tagEnd: number
): number {
  const syncSize = readSynchsafeInt(frameHead, 4);
  const beSize = frameHead.readUInt32BE(4);
  if (syncSize === beSize) return syncSize;

  const afterHeader = pos + 10;
  const probe = Buffer.alloc(4);
  const check = (size: number): boolean => {
    if (size < 0 || afterHeader + size > tagEnd) return false;
    if (afterHeader + size === tagEnd) return true;
    const read = fs.readSync(fd, probe, 0, 4, afterHeader + size);
    return read === 4 && isPlausibleId3v2FrameBoundary(probe);
  };

  if (check(syncSize)) return syncSize;
  if (check(beSize)) return beSize;
  return syncSize;
}

function decodeBufferById3Encoding(raw: Buffer, encoding: number): string {
  if (encoding === 0x00) {
    return raw.toString('latin1');
  }
  if (encoding === 0x01) {
    if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
      return decodeUtf16Be(raw.subarray(2));
    }
    if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
      return raw.subarray(2).toString('utf16le');
    }
    return raw.toString('utf16le');
  }
  if (encoding === 0x02) {
    return decodeUtf16Be(raw);
  }
  if (encoding === 0x03) {
    return raw.toString('utf8');
  }
  return raw.toString('utf8');
}

function decodeUtf16Be(body: Buffer): string {
  const len = body.length - (body.length % 2);
  if (len <= 0) return '';
  const swapped = Buffer.allocUnsafe(len);
  for (let i = 0; i + 1 < len; i += 2) {
    swapped[i] = body[i + 1];
    swapped[i + 1] = body[i];
  }
  return swapped.toString('utf16le');
}

function decodeId3TxxxFrame(
  payload: Buffer
): { description: string; value: string } | null {
  if (payload.length < 3) return null;
  const encoding = payload[0];
  const raw = payload.subarray(1);
  let sepIndex = -1;
  let sepLen = 1;

  if (encoding === 0x01 || encoding === 0x02) {
    sepLen = 2;
    for (let i = 0; i + 1 < raw.length; i += 2) {
      if (raw[i] === 0x00 && raw[i + 1] === 0x00) {
        sepIndex = i;
        break;
      }
    }
  } else {
    sepIndex = raw.indexOf(0x00);
  }

  if (sepIndex < 0 || sepIndex + sepLen >= raw.length) return null;
  const desc = cleanTagString(decodeBufferById3Encoding(raw.subarray(0, sepIndex), encoding));
  const valueRaw = decodeBufferById3Encoding(raw.subarray(sepIndex + sepLen), encoding);
  const parts = valueRaw
    .split('\u0000')
    .map((p) => p.trim())
    .filter(Boolean);
  const value = cleanTagString(parts.join(', '));
  if (!desc || !value) return null;
  return { description: desc.toLowerCase(), value };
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
      else if (frameId === 'TCO') {
        tags.genre = preferGenreValue(tags.genre, decodeId3Genre(decodeId3TextFrame(payload)));
      } else if (frameId === 'TYE' && !tags.year) tags.year = parseYear(decodeId3TextFrame(payload));
    } else {
      if (offset + 10 > body.length) break;
      const rawFrameId = body.subarray(offset, offset + 4).toString('latin1');
      if (rawFrameId === '\x00\x00\x00\x00') break;
      if (!/^[A-Za-z0-9 ]{4}$/.test(rawFrameId) || rawFrameId.trim().length < 3) break;
      const frameId = rawFrameId.toUpperCase().trim();
      const rawSize =
        majorVersion === 4
          ? resolveId3v24FrameSizeFromBuffer(body, offset)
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
      else if (frameId === 'TCON') {
        tags.genre = preferGenreValue(tags.genre, decodeId3Genre(decodeId3TextFrame(payload)));
      } else if (frameId === 'TXXX') {
        const txxx = decodeId3TxxxFrame(payload);
        if (txxx) {
          if (
            txxx.description === 'genre' ||
            txxx.description === 'genres' ||
            txxx.description === 'music_genre' ||
            txxx.description === 'music genre'
          ) {
            tags.genre = preferGenreValue(tags.genre, decodeId3Genre(txxx.value));
          } else if (
            !albumArtist &&
            (txxx.description === 'album artist' || txxx.description === 'albumartist')
          ) {
            albumArtist = txxx.value;
          }
        }
      } else if ((frameId === 'TYER' || frameId === 'TDRC') && !tags.year) {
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
  const genres: string[] = [];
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
    else if (
      (key === 'ALBUMARTIST' || key === 'ALBUM ARTIST' || key === 'ALBUM_ARTIST') &&
      !albumArtist
    ) {
      albumArtist = value;
    } else if (key === 'ALBUM' && !tags.albumName) tags.albumName = value;
    else if (key === 'GENRE') {
      const decoded = decodeId3Genre(value);
      if (decoded) genres.push(decoded);
    } else if (
      (key === 'DATE' || key === 'YEAR' || key === 'ORIGINALDATE' || key === 'ORIGINALYEAR') &&
      !tags.year
    ) {
      tags.year = parseYear(value);
    }
  }

  const joinedGenre = dedupeAndJoinGenres(genres);
  if (joinedGenre) tags.genre = joinedGenre;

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

function decodeMp4DataPayload(
  atomType: string,
  dataType: number,
  valueBuf: Buffer
): string | undefined {
  const typeIndicator = dataType & 0x00ffffff;
  if (atomType === 'gnre' && (typeIndicator === 0 || typeIndicator === 1)) {
    if (valueBuf.length >= 2) {
      return ID3V1_GENRES[valueBuf.readUInt16BE(0) - 1];
    }
    if (valueBuf.length === 1) {
      return ID3V1_GENRES[valueBuf[0] - 1];
    }
  }
  if (typeIndicator === 2) {
    return cleanTagString(decodeUtf16Be(valueBuf));
  }
  if (typeIndicator === 1 || typeIndicator === 0) {
    return cleanTagString(valueBuf.toString('utf8'));
  }
  return undefined;
}

function applyMp4AtomValue(
  tags: EmbeddedAudioTags,
  genres: string[],
  state: { albumArtist?: string },
  atomType: string,
  value: string
): void {
  if (atomType === '\xa9nam' && !tags.title) tags.title = value;
  else if (atomType === '\xa9ART' && !tags.artistName) tags.artistName = value;
  else if (atomType === 'aART' && !state.albumArtist) state.albumArtist = value;
  else if (atomType === '\xa9alb' && !tags.albumName) tags.albumName = value;
  else if (atomType === '\xa9gen' || atomType === 'gnre') {
    const decoded = decodeId3Genre(value);
    if (decoded) genres.push(decoded);
  } else if (atomType === '\xa9day' && !tags.year) tags.year = parseYear(value);
}

function parseMp4IlstBuffer(buf: Buffer): EmbeddedAudioTags | null {
  const tags: EmbeddedAudioTags = {};
  const genres: string[] = [];
  const state: { albumArtist?: string } = {};

  let offset = 0;
  while (offset + 8 <= buf.length) {
    const atomSize = buf.readUInt32BE(offset);
    if (atomSize < 8 || offset + atomSize > buf.length) break;
    const atomType = buf.subarray(offset + 4, offset + 8).toString('latin1');

    if (atomType === '----') {
      let mean = '';
      let name = '';
      const values: string[] = [];
      let childOffset = offset + 8;
      while (childOffset + 8 <= offset + atomSize) {
        const childSize = buf.readUInt32BE(childOffset);
        if (childSize < 12 || childOffset + childSize > offset + atomSize) break;
        const childType = buf.subarray(childOffset + 4, childOffset + 8).toString('latin1');
        if (childType === 'mean') {
          mean = cleanTagString(buf.subarray(childOffset + 12, childOffset + childSize).toString('utf8')) || '';
        } else if (childType === 'name') {
          name = cleanTagString(buf.subarray(childOffset + 12, childOffset + childSize).toString('utf8')) || '';
        } else if (childType === 'data' && childSize >= 16) {
          const dataType = buf.readUInt32BE(childOffset + 8);
          const decoded = decodeMp4DataPayload(
            '----',
            dataType,
            buf.subarray(childOffset + 16, childOffset + childSize)
          );
          if (decoded) values.push(decoded);
        }
        childOffset += childSize;
      }
      const normName = name.toLowerCase();
      if (values.length > 0 && (!mean || mean.toLowerCase().includes('itunes'))) {
        if (
          normName === 'genre' ||
          normName === 'genres' ||
          normName === 'music_genre' ||
          normName === 'music genre'
        ) {
          for (const val of values) {
            const decoded = decodeId3Genre(val);
            if (decoded) genres.push(decoded);
          }
        } else if (
          !state.albumArtist &&
          (normName === 'albumartist' || normName === 'album artist' || normName === 'album_artist')
        ) {
          state.albumArtist = values[0];
        }
      }
      offset += atomSize;
      continue;
    }

    let childOffset = offset + 8;
    while (childOffset + 8 <= offset + atomSize) {
      const childSize = buf.readUInt32BE(childOffset);
      if (childSize < 16 || childOffset + childSize > offset + atomSize) break;
      const childType = buf.subarray(childOffset + 4, childOffset + 8).toString('latin1');
      if (childType === 'data') {
        const dataType = buf.readUInt32BE(childOffset + 8);
        const valueBuf = buf.subarray(childOffset + 16, childOffset + childSize);
        const decoded = decodeMp4DataPayload(atomType, dataType, valueBuf);
        if (decoded) {
          applyMp4AtomValue(tags, genres, state, atomType, decoded);
        }
        if (atomType !== '\xa9gen' && atomType !== 'gnre') break;
      }
      childOffset += childSize;
    }

    offset += atomSize;
  }

  const joinedGenre = dedupeAndJoinGenres(genres);
  if (joinedGenre) tags.genre = joinedGenre;
  if (!tags.artistName && state.albumArtist) {
    tags.artistName = state.albumArtist;
  }

  return hasAnyTag(tags) ? tags : null;
}

function readMp4AtomTags(fd: number, fileSize: number): EmbeddedAudioTags | null {
  const header = Buffer.alloc(16);
  const MAX_MP4_ATOM_ITERATIONS = 4096;
  const TARGET_ILST_ATOMS = new Set(['\xa9nam', '\xa9ART', 'aART', '\xa9alb', '\xa9gen', 'gnre', '\xa9day', '----']);

  const readAtomBounds = (
    pos: number,
    end: number
  ): { type: string; contentStart: number; atomEnd: number } | null => {
    if (pos + 8 > end) return null;
    const headRead = fs.readSync(fd, header, 0, 8, pos);
    if (headRead < 8) return null;
    let size = header.readUInt32BE(0);
    const type = header.subarray(4, 8).toString('latin1');
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) return null;
      const extRead = fs.readSync(fd, header, 8, 8, pos + 8);
      if (extRead < 8) return null;
      size = header.readUInt32BE(8) * 0x100000000 + header.readUInt32BE(12);
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (!Number.isFinite(size) || size < headerSize || pos + size > end) return null;
    return { type, contentStart: pos + headerSize, atomEnd: pos + size };
  };

  const findChildAtom = (
    start: number,
    end: number,
    targetType: string
  ): { contentStart: number; atomEnd: number } | null => {
    let pos = start;
    let iterations = 0;
    while (pos + 8 <= end && iterations < MAX_MP4_ATOM_ITERATIONS) {
      iterations += 1;
      const atom = readAtomBounds(pos, end);
      if (!atom) return null;
      if (atom.type === targetType) {
        return { contentStart: atom.contentStart, atomEnd: atom.atomEnd };
      }
      pos = atom.atomEnd;
    }
    return null;
  };

  const moov = findChildAtom(0, fileSize, 'moov');
  if (!moov) return null;
  const udta = findChildAtom(moov.contentStart, moov.atomEnd, 'udta');
  const meta =
    (udta ? findChildAtom(udta.contentStart, udta.atomEnd, 'meta') : null) ||
    findChildAtom(moov.contentStart, moov.atomEnd, 'meta');
  if (!meta) return null;
  // Standard meta atom has a 4-byte version/flags header; fall back without it if needed
  const ilst =
    findChildAtom(meta.contentStart + 4, meta.atomEnd, 'ilst') ||
    findChildAtom(meta.contentStart, meta.atomEnd, 'ilst');
  if (!ilst) return null;

  // Walk ilst child atoms directly on fd so oversized covr atoms never truncate trailing tags
  const tags: EmbeddedAudioTags = {};
  const genres: string[] = [];
  const state: { albumArtist?: string } = {};
  let pos = ilst.contentStart;
  let iterations = 0;

  while (pos + 8 <= ilst.atomEnd && iterations < MAX_MP4_ATOM_ITERATIONS) {
    iterations += 1;
    const itemAtom = readAtomBounds(pos, ilst.atomEnd);
    if (!itemAtom) break;

    if (itemAtom.type === '----') {
      let mean = '';
      let name = '';
      const values: string[] = [];
      let childPos = itemAtom.contentStart;
      let childIter = 0;
      while (childPos + 8 <= itemAtom.atomEnd && childIter < 64) {
        childIter += 1;
        const child = readAtomBounds(childPos, itemAtom.atomEnd);
        if (!child) break;
        const dataLen = child.atomEnd - child.contentStart;
        if (
          (child.type === 'mean' || child.type === 'name') &&
          dataLen >= 4 &&
          dataLen <= 4096
        ) {
          const textBuf = Buffer.alloc(dataLen);
          if (fs.readSync(fd, textBuf, 0, dataLen, child.contentStart) === dataLen) {
            const parsed = cleanTagString(textBuf.subarray(4).toString('utf8')) || '';
            if (child.type === 'mean') mean = parsed;
            else name = parsed;
          }
        } else if (child.type === 'data' && dataLen >= 9 && dataLen <= MAX_MP4_TEXT_ATOM_BYTES) {
          const dataBuf = Buffer.alloc(dataLen);
          if (fs.readSync(fd, dataBuf, 0, dataLen, child.contentStart) === dataLen) {
            const dataType = dataBuf.readUInt32BE(0);
            const decoded = decodeMp4DataPayload('----', dataType, dataBuf.subarray(8));
            if (decoded) values.push(decoded);
          }
        }
        childPos = child.atomEnd;
      }
      const normName = name.toLowerCase();
      if (values.length > 0 && (!mean || mean.toLowerCase().includes('itunes'))) {
        if (
          normName === 'genre' ||
          normName === 'genres' ||
          normName === 'music_genre' ||
          normName === 'music genre'
        ) {
          for (const val of values) {
            const decoded = decodeId3Genre(val);
            if (decoded) genres.push(decoded);
          }
        } else if (
          !state.albumArtist &&
          (normName === 'albumartist' || normName === 'album artist' || normName === 'album_artist')
        ) {
          state.albumArtist = values[0];
        }
      }
    } else if (TARGET_ILST_ATOMS.has(itemAtom.type)) {
      let childPos = itemAtom.contentStart;
      let childIter = 0;
      while (childPos + 8 <= itemAtom.atomEnd && childIter < 64) {
        childIter += 1;
        const child = readAtomBounds(childPos, itemAtom.atomEnd);
        if (!child) break;
        if (child.type === 'data') {
          const dataLen = child.atomEnd - child.contentStart;
          if (dataLen >= 9 && dataLen <= MAX_MP4_TEXT_ATOM_BYTES) {
            const dataBuf = Buffer.alloc(dataLen);
            if (fs.readSync(fd, dataBuf, 0, dataLen, child.contentStart) === dataLen) {
              const dataType = dataBuf.readUInt32BE(0);
              const valueBuf = dataBuf.subarray(8);
              const decoded = decodeMp4DataPayload(itemAtom.type, dataType, valueBuf);
              if (decoded) {
                applyMp4AtomValue(tags, genres, state, itemAtom.type, decoded);
              }
            }
          }
          if (itemAtom.type !== '\xa9gen' && itemAtom.type !== 'gnre') break;
        }
        childPos = child.atomEnd;
      }
    }

    pos = itemAtom.atomEnd;
  }

  const joinedGenre = dedupeAndJoinGenres(genres);
  if (joinedGenre) tags.genre = joinedGenre;
  if (!tags.artistName && state.albumArtist) {
    tags.artistName = state.albumArtist;
  }
  return hasAnyTag(tags) ? tags : null;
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
  const mergedGenre =
    primary?.genre && !isGenericGenrePlaceholder(primary.genre)
      ? primary.genre
      : fallback?.genre && !isGenericGenrePlaceholder(fallback.genre)
        ? fallback.genre
        : primary?.genre || fallback?.genre;
  return {
    title: primary?.title || fallback?.title,
    artistName: primary?.artistName || fallback?.artistName,
    albumName: primary?.albumName || fallback?.albumName,
    genre: mergedGenre,
    year: primary?.year || fallback?.year,
    durationSec,
    bitrateKbps,
    codec: primary?.codec || fallback?.codec,
    isLosslessAudio: primary?.isLosslessAudio ?? fallback?.isLosslessAudio,
  };
}

function parseWavTagsFromFd(fd: number, fileSize: number): EmbeddedAudioTags | null {
  const chunkHead = Buffer.alloc(8);
  let pos = 12;
  let iterations = 0;
  let byteRate = 0;
  let dataSize = 0;
  let tags: EmbeddedAudioTags = { codec: 'WAV', isLosslessAudio: true };

  while (pos + 8 <= fileSize && iterations < 512) {
    iterations += 1;
    if (fs.readSync(fd, chunkHead, 0, 8, pos) < 8) break;
    const chunkId = chunkHead.subarray(0, 4).toString('latin1');
    const chunkSize = chunkHead.readUInt32LE(4);
    const contentStart = pos + 8;
    const contentEnd = Math.min(fileSize, contentStart + chunkSize);

    if (chunkId === 'fmt ' && chunkSize >= 16) {
      const fmtBuf = Buffer.alloc(16);
      if (fs.readSync(fd, fmtBuf, 0, 16, contentStart) === 16) {
        const audioFormat = fmtBuf.readUInt16LE(0);
        byteRate = fmtBuf.readUInt32LE(8);
        if (audioFormat !== 1 && audioFormat !== 3 && audioFormat !== 0xfffe) {
          tags.isLosslessAudio = false;
        }
      }
    } else if (chunkId === 'data') {
      dataSize = chunkSize;
    } else if (chunkId === 'LIST' && chunkSize >= 4 && chunkSize <= MAX_HEADER_READ_BYTES) {
      const formBuf = Buffer.alloc(4);
      if (fs.readSync(fd, formBuf, 0, 4, contentStart) === 4 && formBuf.toString('latin1') === 'INFO') {
        const infoLen = Math.min(chunkSize - 4, 256 * 1024);
        const infoBuf = Buffer.alloc(infoLen);
        if (fs.readSync(fd, infoBuf, 0, infoLen, contentStart + 4) === infoLen) {
          let subPos = 0;
          const infoTags: EmbeddedAudioTags = {};
          while (subPos + 8 <= infoBuf.length) {
            const subId = infoBuf.subarray(subPos, subPos + 4).toString('latin1');
            const subSize = infoBuf.readUInt32LE(subPos + 4);
            subPos += 8;
            if (subPos + subSize > infoBuf.length) break;
            const rawVal = cleanTagString(infoBuf.subarray(subPos, subPos + subSize).toString('latin1'));
            if (rawVal) {
              if (subId === 'INAM' && !infoTags.title) infoTags.title = rawVal;
              else if (subId === 'IART' && !infoTags.artistName) infoTags.artistName = rawVal;
              else if (subId === 'IPRD' && !infoTags.albumName) infoTags.albumName = rawVal;
              else if (subId === 'IGNR') {
                infoTags.genre = preferGenreValue(infoTags.genre, decodeId3Genre(rawVal));
              } else if (subId === 'ICRD' && !infoTags.year) infoTags.year = parseYear(rawVal);
            }
            subPos += subSize + (subSize & 1);
          }
          tags = mergeEmbeddedTags(tags, infoTags);
        }
      }
    } else if (
      (chunkId === 'id3 ' || chunkId === 'ID3 ') &&
      chunkSize >= 10 &&
      chunkSize <= MAX_COVER_READ_BYTES
    ) {
      const id3Buf = Buffer.alloc(chunkSize);
      if (fs.readSync(fd, id3Buf, 0, chunkSize, contentStart) === chunkSize) {
        const parsedId3 = parseId3v2Buffer(id3Buf);
        if (parsedId3) {
          // Prefer rich embedded ID3v2 tags over basic LIST/INFO tags
          tags = mergeEmbeddedTags(parsedId3, tags);
        }
      }
    }

    const paddedSize = chunkSize + (chunkSize & 1);
    const nextPos = contentStart + paddedSize;
    if (nextPos <= pos || contentEnd > fileSize) break;
    pos = nextPos;
  }

  if (!tags.durationSec && byteRate > 0 && dataSize > 0) {
    tags.durationSec = Math.round(dataSize / byteRate);
  }

  return hasAnyTag(tags) ? tags : null;
}

const ASF_HEADER_GUID_HEX = '3026b2758e66cf11a6d900aa0062ce6c';
const ASF_FILE_PROPS_GUID_HEX = 'a1dcab8c47a9cf118ee400c00c205365';
const ASF_CONTENT_DESC_GUID_HEX = '3326b2758e66cf11a6d900aa0062ce6c';
const ASF_EXT_CONTENT_DESC_GUID_HEX = '40a4d0d207e3d21197f000a0c95ea850';

function readUint64LE(buf: Buffer, offset: number): number {
  const lo = buf.readUInt32LE(offset);
  const hi = buf.readUInt32LE(offset + 4);
  return hi * 0x100000000 + lo;
}

function parseAsfTagsFromFd(fd: number, fileSize: number): EmbeddedAudioTags | null {
  const headerPrefix = Buffer.alloc(30);
  if (fs.readSync(fd, headerPrefix, 0, 30, 0) < 30) return null;
  if (headerPrefix.subarray(0, 16).toString('hex') !== ASF_HEADER_GUID_HEX) return null;

  const headerSize = readUint64LE(headerPrefix, 16);
  const headerObjCount = headerPrefix.readUInt32LE(24);
  if (!Number.isFinite(headerSize) || headerSize < 30 || headerObjCount > 256) return null;

  const headerEnd = Math.min(fileSize, headerSize);
  let pos = 30;
  const objHead = Buffer.alloc(24);
  const tags: EmbeddedAudioTags = { codec: 'WMA' };
  const genres: string[] = [];
  let albumArtist: string | undefined;

  for (let i = 0; i < headerObjCount && pos + 24 <= headerEnd; i += 1) {
    if (fs.readSync(fd, objHead, 0, 24, pos) < 24) break;
    const guid = objHead.subarray(0, 16).toString('hex');
    const objSize = readUint64LE(objHead, 16);
    if (!Number.isFinite(objSize) || objSize < 24 || pos + objSize > headerEnd) break;
    const contentStart = pos + 24;
    const contentLen = objSize - 24;

    if (guid === ASF_FILE_PROPS_GUID_HEX && contentLen >= 64) {
      const buf = Buffer.alloc(64);
      if (fs.readSync(fd, buf, 0, 64, contentStart) === 64) {
        const playDuration100ns = readUint64LE(buf, 40);
        const prerollMs = readUint64LE(buf, 56);
        const durationSec = Math.round(playDuration100ns / 1e7 - prerollMs / 1000);
        if (Number.isFinite(durationSec) && durationSec > 0) {
          tags.durationSec = durationSec;
        }
      }
    } else if (guid === ASF_CONTENT_DESC_GUID_HEX && contentLen >= 10 && contentLen <= 256 * 1024) {
      const buf = Buffer.alloc(contentLen);
      if (fs.readSync(fd, buf, 0, contentLen, contentStart) === contentLen) {
        const titleLen = buf.readUInt16LE(0);
        const authorLen = buf.readUInt16LE(2);
        let p = 10;
        if (p + titleLen <= buf.length) {
          const title = cleanTagString(buf.subarray(p, p + titleLen).toString('utf16le'));
          if (title && !tags.title) tags.title = title;
        }
        p += titleLen;
        if (p + authorLen <= buf.length) {
          const author = cleanTagString(buf.subarray(p, p + authorLen).toString('utf16le'));
          if (author && !tags.artistName) tags.artistName = author;
        }
      }
    } else if (
      guid === ASF_EXT_CONTENT_DESC_GUID_HEX &&
      contentLen >= 2 &&
      contentLen <= MAX_HEADER_READ_BYTES
    ) {
      const buf = Buffer.alloc(contentLen);
      if (fs.readSync(fd, buf, 0, contentLen, contentStart) === contentLen) {
        const count = buf.readUInt16LE(0);
        let p = 2;
        for (let d = 0; d < count && p + 2 <= buf.length; d += 1) {
          const nameLen = buf.readUInt16LE(p);
          p += 2;
          if (p + nameLen + 4 > buf.length) break;
          const name = (cleanTagString(buf.subarray(p, p + nameLen).toString('utf16le')) || '').toLowerCase();
          p += nameLen;
          const valType = buf.readUInt16LE(p);
          const valLen = buf.readUInt16LE(p + 2);
          p += 4;
          if (p + valLen > buf.length) break;
          const valBuf = buf.subarray(p, p + valLen);
          p += valLen;

          let strVal: string | undefined;
          if (valType === 0) {
            strVal = cleanTagString(valBuf.toString('utf16le'));
          } else if (valType === 3 && valLen >= 4) {
            strVal = String(valBuf.readUInt32LE(0));
          } else if (valType === 5 && valLen >= 2) {
            strVal = String(valBuf.readUInt16LE(0));
          }
          if (!strVal) continue;

          if ((name === 'wm/genre' || name === 'wm/genreid' || name === 'genre')) {
            const decoded = decodeId3Genre(strVal);
            if (decoded) genres.push(decoded);
          } else if (name === 'wm/albumtitle' && !tags.albumName) {
            tags.albumName = strVal;
          } else if (name === 'wm/albumartist' && !albumArtist) {
            albumArtist = strVal;
          } else if ((name === 'wm/year' || name === 'wm/originalreleaseyear') && !tags.year) {
            tags.year = parseYear(strVal);
          } else if (name === 'title' && !tags.title) {
            tags.title = strVal;
          } else if (name === 'author' && !tags.artistName) {
            tags.artistName = strVal;
          }
        }
      }
    }

    pos += objSize;
  }

  const joinedGenre = dedupeAndJoinGenres(genres);
  if (joinedGenre) tags.genre = joinedGenre;
  if (!tags.artistName && albumArtist) tags.artistName = albumArtist;
  return hasAnyTag(tags) ? tags : null;
}

function parseAiffTagsFromFd(fd: number, fileSize: number): EmbeddedAudioTags | null {
  const chunkHead = Buffer.alloc(8);
  let pos = 12;
  let iterations = 0;
  let tags: EmbeddedAudioTags = { codec: 'AIFF', isLosslessAudio: true };

  while (pos + 8 <= fileSize && iterations < 512) {
    iterations += 1;
    if (fs.readSync(fd, chunkHead, 0, 8, pos) < 8) break;
    const chunkId = chunkHead.subarray(0, 4).toString('latin1');
    const chunkSize = chunkHead.readUInt32BE(4);
    const contentStart = pos + 8;
    const contentEnd = Math.min(fileSize, contentStart + chunkSize);

    if (
      (chunkId === 'ID3 ' || chunkId === 'id3 ') &&
      chunkSize >= 10 &&
      chunkSize <= MAX_COVER_READ_BYTES
    ) {
      const id3Buf = Buffer.alloc(chunkSize);
      if (fs.readSync(fd, id3Buf, 0, chunkSize, contentStart) === chunkSize) {
        const parsedId3 = parseId3v2Buffer(id3Buf);
        if (parsedId3) tags = mergeEmbeddedTags(parsedId3, tags);
      }
    } else if (chunkId === 'NAME' && chunkSize > 0 && chunkSize <= 4096 && !tags.title) {
      const buf = Buffer.alloc(chunkSize);
      if (fs.readSync(fd, buf, 0, chunkSize, contentStart) === chunkSize) {
        tags.title = cleanTagString(buf.toString('latin1'));
      }
    } else if (chunkId === 'AUTH' && chunkSize > 0 && chunkSize <= 4096 && !tags.artistName) {
      const buf = Buffer.alloc(chunkSize);
      if (fs.readSync(fd, buf, 0, chunkSize, contentStart) === chunkSize) {
        tags.artistName = cleanTagString(buf.toString('latin1'));
      }
    }

    const paddedSize = chunkSize + (chunkSize & 1);
    const nextPos = contentStart + paddedSize;
    if (nextPos <= pos || contentEnd > fileSize) break;
    pos = nextPos;
  }

  return hasAnyTag(tags) ? tags : null;
}

function readApev2TagsFromFd(fd: number, fileSize: number): EmbeddedAudioTags | null {
  const tryReadFooterAt = (footerPos: number): EmbeddedAudioTags | null => {
    if (footerPos < 0 || footerPos + 32 > fileSize) return null;
    const footer = Buffer.alloc(32);
    if (fs.readSync(fd, footer, 0, 32, footerPos) < 32) return null;
    if (footer.subarray(0, 8).toString('latin1') !== 'APETAGEX') return null;

    const tagSize = footer.readUInt32LE(12); // includes footer, excludes header
    const itemCount = footer.readUInt32LE(16);
    if (tagSize < 32 || tagSize > MAX_HEADER_READ_BYTES || itemCount === 0 || itemCount > 1000) {
      return null;
    }
    const itemsSize = tagSize - 32;
    const itemsStart = footerPos - itemsSize;
    if (itemsStart < 0 || itemsSize <= 0) return null;

    const buf = Buffer.alloc(itemsSize);
    if (fs.readSync(fd, buf, 0, itemsSize, itemsStart) !== itemsSize) return null;

    const tags: EmbeddedAudioTags = {};
    const genres: string[] = [];
    let albumArtist: string | undefined;
    let p = 0;

    for (let i = 0; i < itemCount && p + 8 <= buf.length; i += 1) {
      const valueLen = buf.readUInt32LE(p);
      const flags = buf.readUInt32LE(p + 4);
      p += 8;
      const keyEnd = buf.indexOf(0x00, p);
      if (keyEnd < 0) break;
      const key = buf.subarray(p, keyEnd).toString('latin1').trim().toLowerCase();
      p = keyEnd + 1;
      if (p + valueLen > buf.length) break;
      const valBuf = buf.subarray(p, p + valueLen);
      p += valueLen;

      // Item type bits 1..2: 0 = UTF-8 text
      const itemType = (flags >> 1) & 0x03;
      if (itemType !== 0) continue;
      const parts = valBuf
        .toString('utf8')
        .split('\u0000')
        .map((part) => part.trim())
        .filter(Boolean);
      if (parts.length === 0) continue;
      const value = cleanTagString(parts.join(', '));
      if (!value) continue;

      if (key === 'title' && !tags.title) tags.title = value;
      else if (key === 'artist' && !tags.artistName) tags.artistName = value;
      else if ((key === 'album artist' || key === 'albumartist') && !albumArtist) albumArtist = value;
      else if (key === 'album' && !tags.albumName) tags.albumName = value;
      else if (key === 'genre') {
        for (const part of parts) {
          const decoded = decodeId3Genre(part);
          if (decoded) genres.push(decoded);
        }
      } else if ((key === 'year' || key === 'date') && !tags.year) tags.year = parseYear(value);
    }

    const joinedGenre = dedupeAndJoinGenres(genres);
    if (joinedGenre) tags.genre = joinedGenre;
    if (!tags.artistName && albumArtist) tags.artistName = albumArtist;
    return hasAnyTag(tags) ? tags : null;
  };

  // APEv2 may appear right before EOF or right before a trailing 128-byte ID3v1 block
  return tryReadFooterAt(fileSize - 32) || tryReadFooterAt(fileSize - 128 - 32);
}

export function readEmbeddedAudioTags(filePath: string): EmbeddedAudioTags | null {
  if (!isAudioFileExtension(filePath)) return null;
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 16) return null;

    fd = fs.openSync(filePath, 'r');
    const magic = Buffer.alloc(16);
    const magicBytes = fs.readSync(fd, magic, 0, Math.min(16, stat.size), 0);
    if (magicBytes < 4) return null;

    const ext = path.extname(filePath).toLowerCase();
    let result: EmbeddedAudioTags = {};

    // ID3v2 header (MP3, WAV, etc.) — seek past large APIC frames so trailing text frames are still read
    if (magic[0] === 0x49 && magic[1] === 0x44 && magic[2] === 0x33 && magicBytes >= 10) {
      const id3Flags = magic[5];
      const unsyncAll = (id3Flags & 0x80) !== 0;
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
        isGenericGenrePlaceholder(result.genre) ||
        !result.year
      ) {
        if (unsyncAll && 10 + id3Size > MAX_HEADER_READ_BYTES && 10 + id3Size <= MAX_COVER_READ_BYTES) {
          const fullLen = Math.min(stat.size, 10 + id3Size);
          const fullBuf = Buffer.alloc(fullLen);
          fs.readSync(fd, fullBuf, 0, fullLen, 0);
          result = mergeEmbeddedTags(result, parseId3v2Buffer(fullBuf));
        } else {
          result = mergeEmbeddedTags(result, readId3v2TagsFromFd(fd, stat.size));
        }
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

    // WAV RIFF/WAVE (LIST/INFO and embedded id3/ID3 chunks)
    if (
      magicBytes >= 12 &&
      magic.subarray(0, 4).toString('latin1') === 'RIFF' &&
      magic.subarray(8, 12).toString('latin1') === 'WAVE'
    ) {
      result = mergeEmbeddedTags(result, parseWavTagsFromFd(fd, stat.size));
    }

    // AIFF / AIFC (embedded ID3 chunk and NAME/AUTH)
    if (
      magicBytes >= 12 &&
      magic.subarray(0, 4).toString('latin1') === 'FORM' &&
      (magic.subarray(8, 12).toString('latin1') === 'AIFF' ||
        magic.subarray(8, 12).toString('latin1') === 'AIFC')
    ) {
      result = mergeEmbeddedTags(result, parseAiffTagsFromFd(fd, stat.size));
    }

    // WMA / ASF (Windows Explorer native WM/Genre, Content Description, Extended Content Description)
    if (magicBytes >= 16 && magic.subarray(0, 16).toString('hex') === ASF_HEADER_GUID_HEX) {
      result = mergeEmbeddedTags(result, parseAsfTagsFromFd(fd, stat.size));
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

    // APEv2 trailer fallback (MP3, APE, WV, MKA — very common with MP3Tag / foobar2000)
    if (
      stat.size >= 32 &&
      (!result.title ||
        !result.artistName ||
        !result.albumName ||
        !result.genre ||
        isGenericGenrePlaceholder(result.genre) ||
        !result.year)
    ) {
      result = mergeEmbeddedTags(result, readApev2TagsFromFd(fd, stat.size));
    }

    // ID3v1 / ID3v1.1 trailer fallback (very common on older MP3s)
    if (
      stat.size >= 128 &&
      (!result.title ||
        !result.artistName ||
        !result.albumName ||
        !result.genre ||
        isGenericGenrePlaceholder(result.genre) ||
        !result.year)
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
  const textFrameIds = new Set([
    'TT2',
    'TP1',
    'TP2',
    'TAL',
    'TCO',
    'TYE',
    'TIT2',
    'TPE1',
    'TPE2',
    'TALB',
    'TCON',
    'TXXX',
    'TYER',
    'TDRC',
  ]);
  let iterations = 0;

  while (pos < tagEnd && iterations < 512) {
    iterations += 1;
    const headLen = majorVersion === 2 ? 6 : 10;
    if (pos + headLen > tagEnd) break;
    if (fs.readSync(fd, frameHead, 0, headLen, pos) < headLen) break;
    const rawFrameId =
      majorVersion === 2
        ? frameHead.subarray(0, 3).toString('latin1')
        : frameHead.subarray(0, 4).toString('latin1');
    if (majorVersion === 2) {
      if (!/^[A-Z0-9]{3}$/.test(rawFrameId)) break;
    } else {
      if (rawFrameId === '\x00\x00\x00\x00') break;
      if (!/^[A-Za-z0-9 ]{4}$/.test(rawFrameId) || rawFrameId.trim().length < 3) break;
    }
    const frameId = majorVersion === 2 ? rawFrameId : rawFrameId.toUpperCase().trim();
    const rawSize =
      majorVersion === 2
        ? (frameHead[3] << 16) | (frameHead[4] << 8) | frameHead[5]
        : majorVersion === 4
          ? resolveId3v24FrameSizeFromFd(fd, frameHead, pos, tagEnd)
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
        else if (frameId === 'TCON' || frameId === 'TCO') {
          tags.genre = preferGenreValue(tags.genre, decodeId3Genre(decodeId3TextFrame(payload)));
        } else if (frameId === 'TXXX') {
          const txxx = decodeId3TxxxFrame(payload);
          if (txxx) {
            if (
              txxx.description === 'genre' ||
              txxx.description === 'genres' ||
              txxx.description === 'music_genre' ||
              txxx.description === 'music genre'
            ) {
              tags.genre = preferGenreValue(tags.genre, decodeId3Genre(txxx.value));
            } else if (
              !albumArtist &&
              (txxx.description === 'album artist' || txxx.description === 'albumartist')
            ) {
              albumArtist = txxx.value;
            }
          }
        } else if ((frameId === 'TYER' || frameId === 'TDRC' || frameId === 'TYE') && !tags.year) {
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
          ? resolveId3v24FrameSizeFromBuffer(body, offset)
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
