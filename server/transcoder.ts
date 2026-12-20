import { execFile, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import {
  decodeId3Genre,
  estimateAudioBitrateKbps,
  isAudioFileExtension,
  readEmbeddedAudioTags,
  type EmbeddedAudioTags,
} from './audioMetadata.ts';

const execFileAsync = promisify(execFile);
import type {
  AudioTrackInfo,
  HardwareAccelEngine,
  TranscodeAudioCodec,
  TranscodeAudioLayout,
  TranscodeBitDepth,
  TranscodeCapabilities,
  TranscodeHardwareMode,
  TranscodeQuality,
  TranscodeSettings,
  TranscodeVideoCodec,
} from '../src/types/media.ts';
import {
  ALL_VIDEO_QUALITY_IDS,
  getVideoQualityPreset,
  isVideoTranscodeQuality,
} from '../src/utils/transcodePresets.ts';
import { sanitizeMusicGenreLabel } from '../src/utils/mediaOrganization.ts';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const MODULE_ROOT = path.resolve(MODULE_DIR, '..');

export const VIDEO_EXTS = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.m4v',
  '.mkv',
  '.avi',
  '.ts',
  '.m2ts',
  '.mts',
  '.wmv',
  '.flv',
  '.ogv',
  '.divx',
  '.vob',
  '.mpg',
  '.mpeg',
  '.3gp',
  '.3g2',
  '.asf',
  '.mxf',
  '.rmvb',
  '.rm',
  '.hevc',
  '.h265',
  '.h264',
  '.264',
  '.265',
]);

export const AUDIO_EXTS = new Set([
  '.mp3',
  '.m4a',
  '.m4b',
  '.mka',
  '.weba',
  '.wav',
  '.ogg',
  '.flac',
  '.aac',
  '.ac3',
  '.eac3',
  '.dts',
  '.alac',
  '.opus',
  '.wma',
  '.aiff',
]);

export const MEDIA_EXTS = new Set([...VIDEO_EXTS, ...AUDIO_EXTS]);

export const DEFAULT_TRANSCODE_SETTINGS: TranscodeSettings = {
  hardwareMode: 'auto',
  preferredVideoCodec: 'auto',
  preferredBitDepth: 'auto',
  preferredAudioCodec: 'auto',
  preferredAudioLayout: 'auto',
  maxQuality: 'original',
  allowedVideoQualities: [...ALL_VIDEO_QUALITY_IDS],
  defaultClientQuality: '1080p-medium',
  enableAutoTranscodeForIncompatible: true,
};

function findBinary(name: string): string | null {
  const exeName = process.platform === 'win32' ? `${name}.exe` : name;
  const envVar = name === 'ffmpeg' ? process.env.FFMPEG_PATH : process.env.FFPROBE_PATH;
  const candidates = [
    envVar || '',
    path.resolve(process.cwd(), 'bin', exeName),
    path.resolve(MODULE_DIR, 'bin', exeName),
    path.resolve(MODULE_ROOT, 'bin', exeName),
    process.env.PLAYON_HOST_APP_DIR
      ? path.resolve(process.env.PLAYON_HOST_APP_DIR, 'bin', exeName)
      : '',
    process.platform === 'win32'
      ? path.join(
          process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
          'PlayOnHostAdmin',
          'bin',
          exeName
        )
      : '',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  const check = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], {
    encoding: 'utf8',
  });
  if (check.status === 0 && check.stdout.trim()) {
    return check.stdout.trim().split(/\r?\n/)[0];
  }
  return null;
}

export function getFfmpegBinaryPath(): string | null {
  return findBinary('ffmpeg');
}

export function getFfprobeBinaryPath(): string | null {
  return findBinary('ffprobe');
}

let cachedCapabilities: TranscodeCapabilities | null = null;

function testEncoderWorks(ffmpegBin: string, encoder: string, extraArgs: string[] = []): boolean {
  try {
    const res = spawnSync(
      ffmpegBin,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=256x256:d=0.1',
        ...extraArgs,
        '-frames:v',
        '1',
        '-c:v',
        encoder,
        '-f',
        'null',
        '-',
      ],
      { timeout: 4000, encoding: 'utf8', windowsHide: true }
    );
    return res.status === 0;
  } catch {
    return false;
  }
}

export function detectTranscodeCapabilities(forceRefresh = false): TranscodeCapabilities {
  if (cachedCapabilities && !forceRefresh) return cachedCapabilities;

  const ffmpegBin = findBinary('ffmpeg');
  const ffprobeBin = findBinary('ffprobe');
  const availableEngines: HardwareAccelEngine[] = [];
  let gpuLabel = 'Aucun GPU matériel détecté (CPU actif)';

  if (ffmpegBin) {
    const encOut = spawnSync(ffmpegBin, ['-hide_banner', '-encoders'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    });
    const encoderText = encOut.stdout || '';

    if (
      encoderText.includes('h264_nvenc') &&
      testEncoderWorks(ffmpegBin, 'h264_nvenc', ['-vf', 'format=yuv420p'])
    ) {
      availableEngines.push('nvenc');
      gpuLabel = 'NVIDIA NVENC (H.264 / H.265 8-bit & 10-bit Hardware)';
    }
    if (
      encoderText.includes('h264_qsv') &&
      testEncoderWorks(ffmpegBin, 'h264_qsv', ['-vf', 'format=nv12'])
    ) {
      availableEngines.push('qsv');
      if (availableEngines.length === 1) gpuLabel = 'Intel Quick Sync Video (QSV)';
    }
    if (
      encoderText.includes('h264_amf') &&
      testEncoderWorks(ffmpegBin, 'h264_amf', ['-vf', 'format=nv12'])
    ) {
      availableEngines.push('amf');
      if (availableEngines.length === 1) gpuLabel = 'AMD Radeon AMF (VCE/VCN)';
    }
    if (
      encoderText.includes('h264_vaapi') &&
      fs.existsSync('/dev/dri/renderD128') &&
      testEncoderWorks(ffmpegBin, 'h264_vaapi', [
        '-vaapi_device',
        '/dev/dri/renderD128',
        '-vf',
        'format=nv12,hwupload',
      ])
    ) {
      availableEngines.push('vaapi');
      if (availableEngines.length === 1) gpuLabel = 'VA-API Hardware GPU';
    }

    availableEngines.push('cpu');
  }

  const activeEngine: HardwareAccelEngine = availableEngines[0] || 'cpu';
  const gpuDetected = availableEngines.some((e) => e !== 'cpu');

  cachedCapabilities = {
    ffmpegInstalled: Boolean(ffmpegBin),
    ffprobeInstalled: Boolean(ffprobeBin),
    activeEngine,
    availableEngines,
    gpuDetected,
    gpuLabel,
    supportedContainers: ['MP4', 'MKV', 'AVI', 'MOV', 'WebM', 'TS/M2TS', 'MP3', 'FLAC'],
    supportedVideoCodecs: [
      'H.265 / HEVC (8-bit & 10-bit)',
      'H.264 / AVC (8-bit & 10-bit)',
      'VP9',
      'AV1',
      'MPEG-4 / XviD / DivX',
    ],
    supportedAudioCodecs: [
      'AAC (2.0 Duo / 5.0 / 5.1)',
      'AC3 Optique S/PDIF (5.0 / 5.1)',
      'E-AC3 (Dolby Digital+)',
      'DTS / DTS-HD / TrueHD',
      'MP3 (MPEG Layer 3)',
      'FLAC / ALAC / WAV (Lossless)',
      'Opus',
    ],
    supportedResolutions: [
      { id: 'original', label: 'Lire en Qualité Originale', detail: 'Qualité source (Direct / Remux 8/10-bit)' },
      { id: '4k', label: 'Convertir en 4K Ultra HD', detail: '3840×2160 · 20 Mbps' },
      { id: '2k', label: 'Convertir en 2K QHD', detail: '2560×1440 · 14 Mbps' },
      { id: '1080p-high', label: 'Convertir en 1080p HD (Haut)', detail: '1920×1080 · 20 Mbps' },
      { id: '1080p-medium', label: 'Convertir en 1080p HD (Moyen)', detail: '1920×1080 · 12 Mbps' },
      { id: '1080p-10m', label: 'Convertir en 1080p HD', detail: '1920×1080 · 10 Mbps' },
      { id: '1080p', label: 'Convertir en 1080p HD', detail: '1920×1080 · 8 Mbps' },
      { id: '720p-high', label: 'Convertir en 720p HD (Haut)', detail: '1280×720 · 4 Mbps' },
      { id: '720p-medium', label: 'Convertir en 720p HD (Moyen)', detail: '1280×720 · 3 Mbps' },
      { id: '720p', label: 'Convertir en 720p HD', detail: '1280×720 · 2 Mbps' },
      { id: '480p', label: 'Convertir en 480p', detail: '854×480 · 1.5 Mbps' },
      { id: '328p', label: 'Convertir en 328p', detail: '584×328 · 0.7 Mbps' },
      { id: 'audio-lossless', label: 'Audio Lossless (FLAC)', detail: 'Compression sans perte 24-bit/16-bit' },
      { id: 'audio-aac', label: 'Audio AAC (320 kbps)', detail: 'Compatibilité universelle (Duo / 5.0 / 5.1)' },
      { id: 'audio-ac3', label: 'Audio Optique AC3 (448/640 kbps)', detail: 'Dolby Digital S/PDIF 5.0 / 5.1' },
    ],
  };

  return cachedCapabilities;
}

export interface ProbedMediaInfo {
  durationSec: number;
  width?: number;
  height?: number;
  resolution: string;
  codec: string;
  videoCodec?: string;
  audioCodec?: string;
  rawVideoCodec?: string;
  rawAudioCodec?: string;
  bitDepth?: number;
  audioTracks: AudioTrackInfo[];
  container: string;
  bitrateKbps?: number;
  isLosslessAudio: boolean;
  title?: string;
  artistName?: string;
  albumName?: string;
  genre?: string;
  year?: number;
}

function formatResolutionTag(width?: number, height?: number, isAudioOnly = false): string {
  if (isAudioOnly) return 'Audio HQ';
  if (!width || !height) return 'Source locale';
  const maxDim = Math.max(width, height);
  if (maxDim >= 3800 || height >= 2100) return `${width}×${height} (4K)`;
  if (maxDim >= 2500 || height >= 1400) return `${width}×${height} (2K)`;
  if (maxDim >= 1900 || height >= 1060) return `${width}×${height} (1080p)`;
  if (maxDim >= 1260 || height >= 700) return `${width}×${height} (720p)`;
  return `${width}×${height}`;
}

function normalizeCodecDisplay(raw?: string): string {
  if (!raw) return '';
  const c = raw.toLowerCase();
  if (c === 'hevc' || c === 'h265' || c === 'hvc1' || c === 'hev1') return 'H.265';
  if (c === 'h264' || c === 'avc1' || c === 'avc') return 'H.264';
  if (c === 'aac') return 'AAC';
  if (c === 'mp3' || c === 'mp3float') return 'MP3';
  if (c === 'ac3') return 'AC3';
  if (c === 'eac3') return 'E-AC3';
  if (c === 'dts' || c === 'dca') return 'DTS';
  if (c === 'truehd') return 'TrueHD';
  if (c === 'flac') return 'FLAC';
  if (c === 'alac') return 'ALAC';
  if (c.startsWith('pcm_')) return 'PCM Lossless';
  return c.toUpperCase();
}

function formatChannelsLabel(channels?: number, layout?: string): string {
  const raw = (layout || '').trim();
  if (raw) {
    if (raw === 'stereo' || channels === 2) return '2.0 Duo';
    if (raw === 'mono' || channels === 1) return '1.0 Mono';
    return raw.replace('(side)', '').trim();
  }
  if (channels === 8) return '7.1';
  if (channels === 6) return '5.1';
  if (channels === 5) return '5.0';
  if (channels === 2) return '2.0 Duo';
  if (channels === 1) return '1.0 Mono';
  return channels ? `${channels}ch` : '2.0';
}

export function parseFfprobeOutput(stdout: string, ext: string): ProbedMediaInfo | null {
  try {
    const parsed = JSON.parse(stdout) as {
      format?: {
        duration?: string;
        bit_rate?: string;
        format_name?: string;
        tags?: Record<string, string | undefined>;
      };
      streams?: Array<{
        index?: number;
        codec_type?: string;
        codec_name?: string;
        profile?: string;
        pix_fmt?: string;
        bits_per_raw_sample?: string;
        width?: number;
        height?: number;
        channels?: number;
        channel_layout?: string;
        bit_rate?: string;
        tags?: Record<string, string | undefined>;
        disposition?: { attached_pic?: number; default?: number };
      }>;
    };

    const streams = parsed.streams || [];
    const vStream = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
    const aStreams = streams.filter((s) => s.codec_type === 'audio');
    const aStream = aStreams[0];
    const formatTags = parsed.format?.tags || {};
    const audioTags = aStream?.tags || {};
    const readTag = (...keys: string[]): string | undefined => {
      for (const key of keys) {
        const normalizedKey = key.toLowerCase();
        for (const tags of [formatTags, audioTags]) {
          const tagKey = Object.keys(tags).find((tag) => tag.toLowerCase() === normalizedKey);
          const tagValue = tagKey ? tags[tagKey]?.trim() : '';
          if (tagValue) return tagValue;
        }
      }
      return undefined;
    };
    const metadataDate = readTag(
      'date',
      'year',
      'originaldate',
      'tdrc',
      'tyer',
      '©day',
      'wm/year'
    );
    const metadataYearMatch = metadataDate?.match(/\b(?:19|20)\d{2}\b/);
    const metadataYear = metadataYearMatch ? Number(metadataYearMatch[0]) : undefined;

    const durationSec = Math.max(0, Math.round(Number(parsed.format?.duration || 0)));
    const formatBitrate = parsed.format?.bit_rate
      ? Math.round(Number(parsed.format.bit_rate) / 1000)
      : undefined;
    const streamBitrate = aStream?.bit_rate
      ? Math.round(Number(aStream.bit_rate) / 1000)
      : undefined;
    const bitrateKbps =
      formatBitrate && Number.isFinite(formatBitrate) && formatBitrate > 0
        ? formatBitrate
        : streamBitrate && Number.isFinite(streamBitrate) && streamBitrate > 0
          ? streamBitrate
          : undefined;

    let bitDepth = 8;
    let vName = normalizeCodecDisplay(vStream?.codec_name);
    if (vStream) {
      const pixFmt = (vStream.pix_fmt || '').toLowerCase();
      const vProfile = (vStream.profile || '').toLowerCase();
      const rawBits = Number(vStream.bits_per_raw_sample || 0);
      if (
        rawBits >= 12 ||
        /12le|12be/.test(pixFmt)
      ) {
        bitDepth = 12;
      } else if (
        rawBits >= 10 ||
        /10le|10be|p010|main 10|high 10/.test(`${pixFmt} ${vProfile}`)
      ) {
        bitDepth = 10;
      }
      const isExoticChroma = /yuv422|yuv444|4:2:2|4:4:4/.test(`${pixFmt} ${vProfile}`);
      const chromaSuffix = /422|4:2:2/.test(`${pixFmt} ${vProfile}`)
        ? ' 4:2:2'
        : /444|4:4:4/.test(`${pixFmt} ${vProfile}`)
          ? ' 4:4:4'
          : '';
      if (vName && (bitDepth >= 10 || isExoticChroma)) {
        if (!vName.includes('bit')) {
          vName = `${vName} (${bitDepth}-bit${chromaSuffix})`;
        } else if (chromaSuffix && !vName.includes(chromaSuffix.trim())) {
          vName = `${vName}${chromaSuffix}`;
        }
      } else if (vName && !vName.includes('bit')) {
        vName = `${vName} (8-bit)`;
      }
    }

    const readStreamTag = (
      tags: Record<string, string | undefined> | undefined,
      ...keys: string[]
    ): string => {
      if (!tags) return '';
      const entries = Object.entries(tags);
      for (const key of keys) {
        const lowerKey = key.toLowerCase();
        const found = entries.find(([k]) => k.toLowerCase() === lowerKey);
        const value = found?.[1]?.trim();
        if (value) return value;
      }
      return '';
    };

    const audioTracks: AudioTrackInfo[] = aStreams.map((track, audioIdx) => {
      const codecLabel = normalizeCodecDisplay(track.codec_name) || 'AUDIO';
      const channels = Number(track.channels || 2);
      const layoutLabel = formatChannelsLabel(channels, track.channel_layout);
      const rawLang = readStreamTag(
        track.tags,
        'language',
        'language-ietf',
        'language_ietf',
        'lang'
      );
      const lang = rawLang ? rawLang.toUpperCase() : '';
      const rawTitle = readStreamTag(track.tags, 'title', 'name');
      const rawHandler = readStreamTag(track.tags, 'handler_name');
      const handlerIsGeneric =
        !rawHandler ||
        /^(soundhandler|audiohandler|iso media|gpac|lavf|videohandler|subtitlehandler|stereo|surround|main|aac|ac3|eac3|dts|audio)$/i.test(
          rawHandler.trim()
        ) ||
        rawHandler.toLowerCase().includes('iso media file produced');
      const title = rawTitle || (!handlerIsGeneric ? rawHandler : '');
      const trackBitrate = track.bit_rate ? Math.round(Number(track.bit_rate) / 1000) : undefined;
      const parts = [
        `Piste ${audioIdx + 1}`,
        lang,
        title && title.toLowerCase() !== lang.toLowerCase() ? title : '',
        `${codecLabel} ${layoutLabel}`,
      ].filter(Boolean);
      return {
        audioIndex: audioIdx,
        streamIndex: typeof track.index === 'number' ? track.index : audioIdx + 1,
        codec: codecLabel,
        channels,
        channelLayout: layoutLabel,
        language: lang || undefined,
        title: title || undefined,
        label: parts.join(' · '),
        bitrateKbps: trackBitrate,
        isDefault: track.disposition?.default === 1,
      };
    });

    const aName = normalizeCodecDisplay(aStream?.codec_name);
    const rawAudio = (aStream?.codec_name || '').toLowerCase();
    const isLosslessAudio =
      rawAudio === 'flac' || rawAudio === 'alac' || rawAudio.startsWith('pcm_');

    const isAudioOnly = !vStream;
    const resolution = isAudioOnly
      ? isLosslessAudio
        ? 'Audio Lossless'
        : 'Audio HQ'
      : formatResolutionTag(vStream?.width, vStream?.height, false);

    const codecParts = [vName, aName].filter(Boolean);
    const codec = codecParts.length > 0 ? codecParts.join(' / ') : ext;

    return {
      durationSec,
      width: vStream?.width,
      height: vStream?.height,
      resolution,
      codec,
      videoCodec: vName || undefined,
      audioCodec: aName || undefined,
      rawVideoCodec: vStream?.codec_name?.toLowerCase(),
      rawAudioCodec: rawAudio || undefined,
      bitDepth: vStream ? bitDepth : undefined,
      audioTracks,
      container: ext || 'MEDIA',
      bitrateKbps,
      isLosslessAudio,
      title: readTag('title', 'tit2', '©nam', 'wm/title'),
      artistName: readTag(
        'artist',
        'authors',
        'author',
        'contributing_artists',
        'contributing artists',
        'performer',
        'album_artist',
        'albumartist',
        'tpe1',
        'tpe2',
        '©art',
        'aart',
        'wm/albumartist',
        'wm/author'
      ),
      albumName: readTag('album', 'talb', '©alb', 'album_title', 'wm/albumtitle'),
      genre: decodeId3Genre(
        readTag('genre', 'tcon', 'tco', 'tag:genre', '©gen', 'wm/genre', 'wm/genreid')
      ),
      year:
        metadataYear && metadataYear >= 1900 && metadataYear <= 2100
          ? metadataYear
          : undefined,
    };
  } catch {
    return null;
  }
}

function buildProbedFromEmbeddedTags(
  tags: EmbeddedAudioTags,
  ext: string,
  sizeBytes?: number
): ProbedMediaInfo {
  const cleanExt = (ext || 'AUDIO').toUpperCase();
  const isLossless =
    Boolean(tags.isLosslessAudio) ||
    cleanExt === 'FLAC' ||
    cleanExt === 'ALAC' ||
    cleanExt === 'WAV' ||
    cleanExt === 'AIFF' ||
    cleanExt === 'AIF';
  const durationSec = tags.durationSec && tags.durationSec > 0 ? tags.durationSec : 0;
  const bitrateKbps =
    tags.bitrateKbps || estimateAudioBitrateKbps(sizeBytes, durationSec);
  return {
    durationSec,
    resolution: isLossless ? 'Audio Lossless' : 'Audio HQ',
    codec: tags.codec || cleanExt,
    audioCodec: tags.codec || cleanExt,
    audioTracks: [],
    container: cleanExt,
    bitrateKbps,
    isLosslessAudio: isLossless,
    title: tags.title,
    artistName: tags.artistName,
    albumName: tags.albumName,
    genre: tags.genre,
    year: tags.year,
  };
}

function enrichProbeWithEmbeddedAudioTags(
  filePath: string,
  probed: ProbedMediaInfo | null,
  ext: string
): ProbedMediaInfo | null {
  if (!isAudioFileExtension(filePath)) return probed;
  const decodedProbedGenre = decodeId3Genre(probed?.genre);
  const probedGenreContext = {
    artistName: probed?.artistName,
    collectionName: probed?.albumName,
  };
  const validProbedGenre = sanitizeMusicGenreLabel(decodedProbedGenre, probedGenreContext);
  const needsFallback =
    !probed ||
    !probed.title ||
    !probed.artistName ||
    !probed.albumName ||
    !validProbedGenre ||
    !probed.year ||
    !probed.durationSec ||
    !probed.bitrateKbps ||
    probed.title.length === 30 ||
    probed.artistName.length === 30 ||
    probed.albumName.length === 30;
  if (!needsFallback) return probed;

  let sizeBytes: number | undefined;
  try {
    sizeBytes = fs.statSync(filePath).size;
  } catch {
    sizeBytes = undefined;
  }

  const embedded = readEmbeddedAudioTags(filePath);
  if (!probed) {
    return embedded ? buildProbedFromEmbeddedTags(embedded, ext, sizeBytes) : null;
  }

  const durationSec =
    probed.durationSec > 0 ? probed.durationSec : embedded?.durationSec || 0;
  const bitrateKbps =
    probed.bitrateKbps ||
    embedded?.bitrateKbps ||
    estimateAudioBitrateKbps(sizeBytes, durationSec);

  const pickFullTag = (primary?: string, fallback?: string): string | undefined => {
    if (!primary) return fallback;
    if (fallback && primary.length === 30 && fallback.length > 30) return fallback;
    return primary;
  };

  const resolvedTitle = pickFullTag(probed.title, embedded?.title);
  const resolvedArtist = pickFullTag(probed.artistName, embedded?.artistName);
  const resolvedAlbum = pickFullTag(probed.albumName, embedded?.albumName);
  const finalGenreContext = {
    artistName: resolvedArtist,
    collectionName: resolvedAlbum,
  };
  const decodedEmbeddedGenre = decodeId3Genre(embedded?.genre);
  const validEmbeddedGenre = sanitizeMusicGenreLabel(decodedEmbeddedGenre, finalGenreContext);
  const finalGenre =
    sanitizeMusicGenreLabel(decodedProbedGenre, finalGenreContext) ||
    validEmbeddedGenre ||
    undefined;

  return {
    ...probed,
    durationSec,
    bitrateKbps,
    title: resolvedTitle,
    artistName: resolvedArtist,
    albumName: resolvedAlbum,
    genre: finalGenre,
    year: probed.year || embedded?.year,
  };
}

export function probeMediaFile(filePath: string): ProbedMediaInfo | null {
  const ffprobeBin = findBinary('ffprobe');
  const ext = path.extname(filePath).toLowerCase().replace('.', '').toUpperCase();
  let parsed: ProbedMediaInfo | null = null;

  if (ffprobeBin) {
    try {
      const res = spawnSync(
        ffprobeBin,
        [
          '-v',
          'quiet',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          filePath,
        ],
        { encoding: 'utf8', timeout: 6000 }
      );
      if (res.status === 0 && res.stdout) {
        parsed = parseFfprobeOutput(res.stdout, ext);
      }
    } catch {
      parsed = null;
    }
  }

  return enrichProbeWithEmbeddedAudioTags(filePath, parsed, ext);
}

const inFlightProbeMap = new Map<string, Promise<ProbedMediaInfo | null>>();
const recentProbeCache = new Map<string, { info: ProbedMediaInfo | null; cachedAt: number }>();
const PROBE_CACHE_TTL_MS = 5 * 60 * 1000;

export async function probeMediaFileAsync(filePath: string): Promise<ProbedMediaInfo | null> {
  const ffprobeBin = findBinary('ffprobe');
  const ext = path.extname(filePath).toLowerCase().replace('.', '').toUpperCase();

  const now = Date.now();
  const cached = recentProbeCache.get(filePath);
  if (cached && now - cached.cachedAt < PROBE_CACHE_TTL_MS) {
    return cached.info;
  }

  const existing = inFlightProbeMap.get(filePath);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    try {
      let parsed: ProbedMediaInfo | null = null;
      if (ffprobeBin) {
        try {
          const { stdout } = await execFileAsync(
            ffprobeBin,
            [
              '-v',
              'quiet',
              '-print_format',
              'json',
              '-show_format',
              '-show_streams',
              filePath,
            ],
            { encoding: 'utf8', timeout: 6000, maxBuffer: 2 * 1024 * 1024 }
          );
          parsed = stdout ? parseFfprobeOutput(stdout, ext) : null;
        } catch {
          parsed = null;
        }
      }
      const enriched = enrichProbeWithEmbeddedAudioTags(filePath, parsed, ext);
      if (recentProbeCache.size > 500) {
        const firstKey = recentProbeCache.keys().next().value;
        if (firstKey) recentProbeCache.delete(firstKey);
      }
      recentProbeCache.set(filePath, { info: enriched, cachedAt: Date.now() });
      return enriched;
    } catch {
      return null;
    } finally {
      inFlightProbeMap.delete(filePath);
    }
  })();

  inFlightProbeMap.set(filePath, promise);
  return promise;
}

export interface ClientStreamCapabilities {
  supportsHevc8?: boolean;
  supportsHevc10?: boolean;
  supportsAc3?: boolean;
  supportsEac3?: boolean;
  supportsAv1?: boolean;
}

const DIRECT_CONTAINER_EXTS = new Set([
  '.mp4',
  '.m4v',
  '.mov',
  '.webm',
  '.mp3',
  '.m4a',
  '.m4b',
  '.aac',
  '.wav',
  '.ogg',
  '.flac',
  '.opus',
]);

export function needsBrowserTranscode(
  filePath: string,
  videoCodec?: string,
  audioCodec?: string,
  clientCaps?: ClientStreamCapabilities,
  bitDepth?: number,
  sourceAudioChannels?: number
): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (!DIRECT_CONTAINER_EXTS.has(ext)) {
    return true;
  }

  const ac = (audioCodec || '').toLowerCase();
  if (ac) {
    if (ac.includes('e-ac3') || ac.includes('eac3')) {
      if (!clientCaps?.supportsEac3) return true;
    } else if (ac.includes('ac3')) {
      if (!clientCaps?.supportsAc3) return true;
    } else if (
      ac.includes('dts') ||
      ac.includes('truehd') ||
      ac.includes('mlp') ||
      ac.includes('wma') ||
      ac.includes('pcm') ||
      ac.includes('mp2') ||
      (AUDIO_EXTS.has(ext) ? false : ac.includes('alac'))
    ) {
      return true;
    } else if (!AUDIO_EXTS.has(ext) && sourceAudioChannels && sourceAudioChannels > 2) {
      // Multi-channel (5.1/7.1) AAC/Opus/Vorbis in MP4/WebM often plays silently or loses dialogue on Chromium/Android/FireTV WebViews
      return true;
    }
  } else if (!AUDIO_EXTS.has(ext) && sourceAudioChannels && sourceAudioChannels > 2) {
    return true;
  }

  const vc = (videoCodec || '').toLowerCase();
  const isTenBit =
    (bitDepth && bitDepth >= 10) ||
    /10-bit|10bit|12-bit|12bit|high 10|main 10|yuv420p10|yuv422|yuv444|4:2:2|4:4:4/.test(vc);
  const isHevc = vc.includes('hevc') || vc.includes('h.265') || vc.includes('h265');

  if (isHevc) {
    if (isTenBit) {
      return !clientCaps?.supportsHevc10;
    }
    return !clientCaps?.supportsHevc8;
  }

  if (vc.includes('av1')) {
    return !clientCaps?.supportsAv1;
  }

  if (isTenBit) {
    return true;
  }

  if (
    vc.includes('theora') ||
    vc.includes('h263') ||
    vc.includes('mjpeg') ||
    vc.includes('mpeg4') ||
    vc.includes('mpeg2') ||
    vc.includes('mpeg1') ||
    vc.includes('msmpeg') ||
    vc.includes('wmv') ||
    vc.includes('vc1') ||
    vc.includes('vp6') ||
    vc.includes('xvid') ||
    vc.includes('divx')
  ) {
    return true;
  }
  return false;
}

export interface TranscodeStreamOptions {
  filePath: string;
  mediaKind: 'video' | 'audio';
  quality: TranscodeQuality;
  videoCodec: TranscodeVideoCodec;
  bitDepth?: TranscodeBitDepth;
  audioCodec: TranscodeAudioCodec;
  audioLayout?: TranscodeAudioLayout;
  audioTrackIndex?: number;
  hardwareMode: TranscodeHardwareMode;
  startSec?: number;
  forceSafeCpu?: boolean;
  lightweight?: boolean;
  sourceWidth?: number;
  sourceVideoCodec?: string;
  sourceAudioCodec?: string;
  sourceBitDepth?: number;
  sourceAudioChannels?: number;
  clientCaps?: ClientStreamCapabilities;
}

export function buildAudioOnlyAacOutputArgs(
  audioTrackIndex: number,
  audioLayout?: TranscodeAudioLayout
): string[] {
  const channels = audioLayout === '5.0' ? 5 : audioLayout === '5.1' ? 6 : 2;
  return [
    '-vn',
    '-map',
    `0:a:${audioTrackIndex}?`,
    '-c:a',
    'aac',
    '-ac',
    String(channels),
    '-ar',
    '48000',
    '-b:a',
    channels >= 5 ? '512k' : '320k',
    '-avoid_negative_ts',
    'make_zero',
    '-flush_packets',
    '1',
    '-f',
    'mp4',
    '-frag_duration',
    '1000000',
    '-min_frag_duration',
    '500000',
    '-movflags',
    'frag_keyframe+empty_moov+default_base_moof',
  ];
}

export function buildAudioOnlyMp3OutputArgs(audioTrackIndex: number): string[] {
  return [
    '-vn',
    '-map',
    `0:a:${audioTrackIndex}?`,
    '-c:a',
    'libmp3lame',
    '-ac',
    '2',
    '-ar',
    '48000',
    '-b:a',
    '320k',
    '-f',
    'mp3',
  ];
}

function getScaleFilter(
  quality: TranscodeQuality,
  lightweight = false,
  sourceWidth?: number
): {
  filter?: string;
  videoBitrate: string;
  bufsize: string;
} {
  if (quality === 'original' || !isVideoTranscodeQuality(quality)) {
    if (lightweight) {
      const cap1080 = !sourceWidth || sourceWidth > 1920;
      return {
        filter: cap1080
          ? "scale='trunc(min(1920,iw)/2)*2':-2:flags=fast_bilinear,setsar=1"
          : undefined,
        videoBitrate: '4500k',
        bufsize: '7000k',
      };
    }
    return { videoBitrate: '7500k', bufsize: '12M' };
  }
  const preset = getVideoQualityPreset(quality);
  const scaleFlags = lightweight ? ':flags=fast_bilinear' : '';
  return {
    filter: `scale='trunc(min(${preset.maxWidth},iw)/2)*2':-2${scaleFlags},setsar=1`,
    videoBitrate: preset.ffmpegBitrate,
    bufsize: lightweight ? `${Math.max(1000, Math.round(preset.bitrateKbps * 1.5))}k` : preset.ffmpegBufsize,
  };
}

function resolveTargetVideoSettings(opts: TranscodeStreamOptions): {
  canCopyVideo: boolean;
  targetCodec: TranscodeVideoCodec;
  wantTenBit: boolean;
} {
  const srcExt = path.extname(opts.filePath || '').toLowerCase();
  const isRemuxableContainer =
    srcExt === '.mp4' || srcExt === '.m4v' || srcExt === '.mov' || srcExt === '.mkv';
  const srcVc = (opts.sourceVideoCodec || '').toLowerCase();
  const srcIsH264 = srcVc.includes('h264') || srcVc.includes('avc') || srcVc.includes('h.264');
  const srcIsHevc = srcVc.includes('hevc') || srcVc.includes('h265') || srcVc.includes('h.265');
  const srcBitDepth = opts.sourceBitDepth || 8;
  const requestedBitDepth = opts.bitDepth || 'auto';

  const wantHevc =
    !opts.forceSafeCpu &&
    (opts.videoCodec === 'h265' ||
      (opts.videoCodec === 'auto' &&
        requestedBitDepth === '10bit') ||
      (opts.videoCodec === 'auto' &&
        srcIsHevc &&
        (srcBitDepth >= 10 ? Boolean(opts.clientCaps?.supportsHevc10) : Boolean(opts.clientCaps?.supportsHevc8))));

  const targetCodec: TranscodeVideoCodec = wantHevc ? 'h265' : 'h264';
  const wantTenBit =
    !opts.forceSafeCpu &&
    targetCodec === 'h265' &&
    (requestedBitDepth === '10bit' || (requestedBitDepth === 'auto' && srcBitDepth >= 10));

  const bitDepthMatchesSource =
    requestedBitDepth === 'auto' ||
    (requestedBitDepth === '8bit' && srcBitDepth === 8) ||
    (requestedBitDepth === '10bit' && srcBitDepth >= 10);

  const hasSeekOffset = Boolean(opts.startSec && opts.startSec > 0);
  const isExoticProfile = /422|444|4:2:2|4:4:4|high 10|yuv420p10/.test(srcVc);
  const exceedsLightCopyCap = Boolean(opts.lightweight && opts.sourceWidth && opts.sourceWidth > 1920);

  const canCopyH264 =
    isRemuxableContainer &&
    srcIsH264 &&
    srcBitDepth === 8 &&
    !isExoticProfile &&
    !exceedsLightCopyCap &&
    !hasSeekOffset &&
    !opts.forceSafeCpu &&
    opts.quality === 'original' &&
    (opts.videoCodec === 'auto' || opts.videoCodec === 'h264') &&
    requestedBitDepth !== '10bit';

  const canCopyHevc =
    isRemuxableContainer &&
    srcIsHevc &&
    !isExoticProfile &&
    !exceedsLightCopyCap &&
    !hasSeekOffset &&
    !opts.forceSafeCpu &&
    opts.quality === 'original' &&
    bitDepthMatchesSource &&
    (srcBitDepth >= 10
      ? Boolean(opts.clientCaps?.supportsHevc10)
      : Boolean(opts.clientCaps?.supportsHevc8));

  return {
    canCopyVideo: canCopyH264 || canCopyHevc,
    targetCodec,
    wantTenBit,
  };
}

function selectVideoEncoderArgs(
  targetCodec: TranscodeVideoCodec,
  wantTenBit: boolean,
  hardwareMode: TranscodeHardwareMode,
  caps: TranscodeCapabilities,
  videoBitrate: string,
  scaleFilter?: string,
  _forceEvenScale = false,
  bufsize = '12M',
  lightweight = false
): { args: string[]; engineUsed: HardwareAccelEngine } {
  const wantHevc = targetCodec === 'h265';
  const allowGpu = hardwareMode !== 'cpu' && caps.gpuDetected && !(wantHevc && wantTenBit);
  const preferredGpu = caps.availableEngines.find((e) => e !== 'cpu');
  const effectiveScale =
    scaleFilter || (_forceEvenScale ? "scale='trunc(iw/2)*2':'trunc(ih/2)*2':flags=fast_bilinear,setsar=1" : undefined);
  const targetPixFmt =
    wantHevc && wantTenBit
      ? 'yuv420p10le'
      : allowGpu && (preferredGpu === 'qsv' || preferredGpu === 'amf')
        ? 'nv12'
        : 'yuv420p';

  const vfArgs: string[] = [];
  if (allowGpu && preferredGpu === 'vaapi') {
    const chain = effectiveScale ? `${effectiveScale},format=nv12,hwupload` : 'format=nv12,hwupload';
    vfArgs.push('-vaapi_device', '/dev/dri/renderD128', '-vf', chain);
  } else if (effectiveScale) {
    vfArgs.push('-vf', `${effectiveScale},format=${targetPixFmt}`);
  } else {
    vfArgs.push('-pix_fmt', targetPixFmt);
  }

  if (allowGpu && preferredGpu) {
    if (preferredGpu === 'nvenc') {
      return {
        engineUsed: 'nvenc',
        args: [
          ...vfArgs,
          '-c:v',
          wantHevc ? 'hevc_nvenc' : 'h264_nvenc',
          '-preset',
          'p4',
          '-g',
          '48',
          ...(wantHevc ? ['-tag:v', 'hvc1'] : ['-profile:v', 'high', '-level', '4.1']),
          '-b:v',
          videoBitrate,
          '-maxrate',
          videoBitrate,
          '-bufsize',
          bufsize,
        ],
      };
    }
    if (preferredGpu === 'qsv') {
      return {
        engineUsed: 'qsv',
        args: [
          ...vfArgs,
          '-c:v',
          wantHevc ? 'hevc_qsv' : 'h264_qsv',
          '-g',
          '48',
          ...(wantHevc ? ['-tag:v', 'hvc1'] : ['-profile:v', 'high', '-level', '4.1']),
          '-b:v',
          videoBitrate,
          '-maxrate',
          videoBitrate,
          '-bufsize',
          bufsize,
        ],
      };
    }
    if (preferredGpu === 'amf') {
      return {
        engineUsed: 'amf',
        args: [
          ...vfArgs,
          '-c:v',
          wantHevc ? 'hevc_amf' : 'h264_amf',
          '-g',
          '48',
          ...(wantHevc ? ['-tag:v', 'hvc1'] : ['-profile:v', 'high', '-level', '4.1']),
          '-b:v',
          videoBitrate,
          '-maxrate',
          videoBitrate,
          '-bufsize',
          bufsize,
        ],
      };
    }
    if (preferredGpu === 'vaapi') {
      return {
        engineUsed: 'vaapi',
        args: [
          ...vfArgs,
          '-c:v',
          wantHevc ? 'hevc_vaapi' : 'h264_vaapi',
          '-g',
          '48',
          ...(wantHevc ? ['-tag:v', 'hvc1'] : []),
          '-b:v',
          videoBitrate,
          '-maxrate',
          videoBitrate,
          '-bufsize',
          bufsize,
        ],
      };
    }
  }

  if (wantHevc) {
    return {
      engineUsed: 'cpu',
      args: [
        ...vfArgs,
        '-c:v',
        'libx265',
        '-profile:v',
        wantTenBit ? 'main10' : 'main',
        '-preset',
        'veryfast',
        '-g',
        '48',
        '-keyint_min',
        '48',
        '-sc_threshold',
        '0',
        '-crf',
        '23',
        '-maxrate',
        videoBitrate,
        '-bufsize',
        bufsize,
        '-tag:v',
        'hvc1',
      ],
    };
  }

  const useUniversalMainProfile = _forceEvenScale || lightweight;
  return {
    engineUsed: 'cpu',
    args: [
      ...vfArgs,
      '-c:v',
      'libx264',
      '-profile:v',
      useUniversalMainProfile ? 'main' : 'high',
      '-level',
      useUniversalMainProfile ? '4.0' : '4.1',
      '-preset',
      lightweight ? 'superfast' : 'veryfast',
      '-tune',
      'zerolatency',
      '-bf',
      '0',
      '-rc-lookahead',
      '0',
      '-g',
      '24',
      '-keyint_min',
      '24',
      '-sc_threshold',
      '0',
      '-crf',
      lightweight ? '24' : '22',
      '-maxrate',
      videoBitrate,
      '-bufsize',
      bufsize,
    ],
  };
}

export function buildVideoOutputAudioArgs(
  opts: TranscodeStreamOptions,
  forceSafe: boolean,
  videoWillBeCopied = false,
  isHlsTsOutput = false
): string[] {
  const syncFilter = ['-af', 'aresample=async=1:first_pts=0'];
  const stereoBitrate = opts.lightweight ? '128k' : '160k';
  if (forceSafe) {
    return [...syncFilter, '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', stereoBitrate];
  }

  const srcExt = path.extname(opts.filePath || '').toLowerCase();
  const isMp4FamilyContainer = srcExt === '.mp4' || srcExt === '.m4v' || srcExt === '.mov';
  const hasSeekOffset = Boolean(opts.startSec && opts.startSec > 0);
  const isPrimaryAudioTrack = (opts.audioTrackIndex ?? 0) === 0;
  const layout = opts.audioLayout || 'auto';
  const srcAc = (opts.sourceAudioCodec || '').toLowerCase();
  const srcCh = opts.sourceAudioChannels || 2;
  const knownChannelCount = typeof opts.sourceAudioChannels === 'number' && opts.sourceAudioChannels > 0;
  const targetCodec = opts.audioCodec;

  const isTargetAc3 = targetCodec === 'ac3' || layout === 'optic';
  const isTargetEac3 = targetCodec === 'eac3';
  const isTargetLossless = targetCodec === 'lossless';
  const isTargetOpus = targetCodec === 'opus';
  const isTargetMp3 = targetCodec === 'mp3';

  // Fast copy only for fragmented MP4 at t=0 on track 0 when video is copied and 2.0 AAC sits cleanly inside an MP4 container.
  // Never stream-copy secondary tracks (atrack > 0) or into MPEG-TS HLS, where PTS offsets / HE-AAC / missing ADTS cause silent audio.
  if (
    !isHlsTsOutput &&
    isPrimaryAudioTrack &&
    videoWillBeCopied &&
    !hasSeekOffset &&
    isMp4FamilyContainer &&
    targetCodec === 'auto' &&
    (layout === 'auto' || layout === 'stereo') &&
    knownChannelCount &&
    srcCh <= 2 &&
    srcAc === 'aac'
  ) {
    return ['-c:a', 'copy'];
  }

  if (
    !isHlsTsOutput &&
    isPrimaryAudioTrack &&
    videoWillBeCopied &&
    !hasSeekOffset &&
    layout === 'optic' &&
    (srcAc === 'ac3' || srcAc === 'eac3') &&
    knownChannelCount &&
    srcCh <= 6
  ) {
    return ['-c:a', 'copy'];
  }

  if (isTargetAc3) {
    const channels = layout === 'stereo' ? 2 : layout === '5.0' ? 5 : layout === '5.1' || layout === 'optic' ? 6 : Math.min(Math.max(srcCh, 2), 6);
    const bitrate = channels >= 5 ? '640k' : '320k';
    return [...syncFilter, '-c:a', 'ac3', '-ac', String(channels), '-ar', '48000', '-b:a', bitrate];
  }

  if (isTargetEac3) {
    const channels = layout === 'stereo' ? 2 : layout === '5.0' ? 5 : 6;
    return [...syncFilter, '-c:a', 'eac3', '-ac', String(channels), '-ar', '48000', '-b:a', channels >= 5 ? '768k' : '320k'];
  }

  if (isTargetLossless) {
    return ['-c:a', 'flac', '-strict', '-2'];
  }

  if (isTargetOpus) {
    const channels = layout === '5.0' ? 5 : layout === '5.1' ? 6 : 2;
    return [...syncFilter, '-c:a', 'libopus', '-ac', String(channels), '-ar', '48000', '-b:a', channels > 2 ? '320k' : '192k'];
  }

  if (isTargetMp3) {
    return [...syncFilter, '-c:a', 'libmp3lame', '-ac', '2', '-ar', '48000', '-b:a', '320k'];
  }

  if (layout === '5.0') {
    return [...syncFilter, '-c:a', 'aac', '-ac', '5', '-ar', '48000', '-b:a', '512k'];
  }
  if (layout === '5.1') {
    return [...syncFilter, '-c:a', 'aac', '-ac', '6', '-ar', '48000', '-b:a', '640k'];
  }

  // Default universal AAC 2.0 Duo stereo
  return [...syncFilter, '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', stereoBitrate];
}

export function streamTranscodedMedia(
  opts: TranscodeStreamOptions,
  req: Request,
  res: Response,
  onDone?: () => void
): boolean {
  const ffmpegBin = findBinary('ffmpeg');
  if (!ffmpegBin) {
    return false;
  }
  req.setTimeout?.(0);
  res.setTimeout?.(0);
  req.socket?.setTimeout?.(0);
  req.socket?.setNoDelay?.(true);

  const caps = detectTranscodeCapabilities();
  const isAudioStream =
    opts.mediaKind === 'audio' ||
    opts.quality === 'audio-lossless' ||
    opts.quality === 'audio-aac' ||
    opts.quality === 'audio-ac3' ||
    opts.quality === 'audio-mp3';
  const audioIdx = Math.max(0, Math.floor(opts.audioTrackIndex ?? 0));

  const buildInputArgs = (noAccurateSeek = false, relaxedProbe = false) => {
    const args: string[] = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-threads',
      '0',
      '-analyzeduration',
      '10M',
      '-probesize',
      '10M',
      '-fflags',
      '+genpts+discardcorrupt',
    ];
    if (opts.startSec && opts.startSec > 0) {
      if (noAccurateSeek) {
        args.push('-noaccurate_seek');
      }
      args.push('-ss', String(opts.startSec));
    }
    args.push('-i', opts.filePath, '-sn', '-dn');
    return args;
  };

  if (isAudioStream) {
    let audioArgs: string[];
    let contentType = 'audio/mp4';

    if (!opts.forceSafeCpu && (opts.quality === 'audio-lossless' || opts.audioCodec === 'lossless')) {
      audioArgs = ['-vn', '-map', `0:a:${audioIdx}?`, '-c:a', 'flac', '-compression_level', '5', '-f', 'flac'];
      contentType = 'audio/flac';
    } else if (!opts.forceSafeCpu && (opts.quality === 'audio-ac3' || opts.audioCodec === 'ac3' || opts.audioLayout === 'optic')) {
      const ch = opts.audioLayout === '5.0' ? 5 : opts.audioLayout === '5.1' || opts.audioLayout === 'optic' ? Math.min(Math.max(opts.sourceAudioChannels || 2, 2), 6) : 2;
      audioArgs = ['-vn', '-map', `0:a:${audioIdx}?`, '-c:a', 'ac3', '-ac', String(ch), '-ar', '48000', '-b:a', ch >= 5 ? '448k' : '320k', '-f', 'ac3'];
      contentType = 'audio/ac3';
    } else if (opts.quality === 'audio-mp3' || (!opts.forceSafeCpu && opts.audioCodec === 'mp3')) {
      audioArgs = buildAudioOnlyMp3OutputArgs(audioIdx);
      contentType = 'audio/mpeg';
    } else if (!opts.forceSafeCpu && opts.audioCodec === 'opus') {
      audioArgs = ['-vn', '-map', `0:a:${audioIdx}?`, '-c:a', 'libopus', '-ar', '48000', '-b:a', '192k', '-f', 'webm'];
      contentType = 'audio/webm';
    } else {
      audioArgs = buildAudioOnlyAacOutputArgs(audioIdx, opts.audioLayout);
      contentType = 'audio/mp4';
    }

    const proc = spawn(ffmpegBin, [...buildInputArgs(), ...audioArgs, 'pipe:1'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let headersSent = false;
    let closed = false;
    let doneCalled = false;
    const finishOnce = () => {
      if (doneCalled) return;
      doneCalled = true;
      onDone?.();
    };
    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        proc.stdout?.destroy();
        proc.stderr?.destroy();
        if (!proc.killed) proc.kill('SIGKILL');
      } catch {
        // Ignore
      }
      finishOnce();
    };

    let stderrText = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderrText.length < 2000) stderrText += chunk.toString('utf8');
    });

    let audioStdoutPaused = false;
    proc.stdout.on('data', (chunk: Buffer) => {
      if (closed || res.destroyed || res.writableEnded) return;
      if (!headersSent) {
        headersSent = true;
        res.status(200);
        res.setHeader('Accept-Ranges', 'none');
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-PlayOn-Transcode', opts.forceSafeCpu ? 'audio-safe-cpu' : 'audio-cpu');
      }
      if (!res.write(chunk) && !audioStdoutPaused) {
        audioStdoutPaused = true;
        proc.stdout.pause();
        res.once('drain', () => {
          audioStdoutPaused = false;
          if (!closed) proc.stdout.resume();
        });
      }
    });

    req.on('aborted', cleanup);
    res.on('close', cleanup);
    proc.on('exit', (code) => {
      if (!headersSent && !closed && !res.headersSent) {
        res.status(500).json({
          error: stderrText.trim() || `Échec transcodage audio (code ${code ?? -1}).`,
        });
      } else if (!res.writableEnded) {
        if (code !== 0) {
          console.error(
            `[PlayOn] FFmpeg audio stream ended after sending data (code ${code ?? -1}):`,
            stderrText.trim() || 'no stderr output'
          );
        }
        res.end();
      }
      finishOnce();
    });
    return true;
  }

  let currentProc: ReturnType<typeof spawn> | null = null;
  let closed = false;
  let doneCalled = false;
  const finishOnce = () => {
    if (doneCalled) return;
    doneCalled = true;
    onDone?.();
  };
  const cleanup = () => {
    if (closed) return;
    closed = true;
    try {
      currentProc?.stdout?.destroy();
      currentProc?.stderr?.destroy();
      if (currentProc && !currentProc.killed) currentProc.kill('SIGKILL');
    } catch {
      // Ignore
    }
    finishOnce();
  };
  req.on('aborted', cleanup);
  res.on('close', cleanup);

  const launchVideoTranscode = (forceSafeCpuFallback: boolean) => {
    if (closed) return;
    const resolution = resolveTargetVideoSettings(opts);
    const useVideoCopy = !forceSafeCpuFallback && resolution.canCopyVideo;

    let videoArgs: string[];
    let engineUsed: HardwareAccelEngine = 'cpu';
    let codecTag = resolution.targetCodec;

    if (useVideoCopy) {
      const srcIsHevc =
        (opts.sourceVideoCodec || '').toLowerCase().includes('hevc') ||
        (opts.sourceVideoCodec || '').toLowerCase().includes('h265') ||
        (opts.sourceVideoCodec || '').toLowerCase().includes('h.265');
      codecTag = srcIsHevc ? 'h265' : 'h264';
      videoArgs = srcIsHevc ? ['-c:v', 'copy', '-tag:v', 'hvc1'] : ['-c:v', 'copy'];
    } else {
      const targetVideoCodec: TranscodeVideoCodec = forceSafeCpuFallback
        ? 'h264'
        : resolution.targetCodec;
      const wantTenBit = forceSafeCpuFallback ? false : resolution.wantTenBit;
      const targetHwMode: TranscodeHardwareMode = forceSafeCpuFallback ? 'cpu' : opts.hardwareMode;
      const { filter, videoBitrate, bufsize } = getScaleFilter(
        opts.quality,
        Boolean(opts.lightweight),
        opts.sourceWidth
      );
      const selected = selectVideoEncoderArgs(
        targetVideoCodec,
        wantTenBit,
        targetHwMode,
        caps,
        videoBitrate,
        filter,
        forceSafeCpuFallback,
        bufsize,
        Boolean(opts.lightweight)
      );
      videoArgs = selected.args;
      engineUsed = selected.engineUsed;
      codecTag = targetVideoCodec;
    }

    const audioArgs = buildVideoOutputAudioArgs(opts, forceSafeCpuFallback, useVideoCopy);

    const outputArgs = [
      '-map',
      '0:V:0?',
      '-map',
      `0:a:${audioIdx}?`,
      '-disposition:a:0',
      'default',
      ...videoArgs,
      ...audioArgs,
      '-avoid_negative_ts',
      'make_zero',
      '-max_muxing_queue_size',
      '1024',
      '-flush_packets',
      '1',
      '-f',
      'mp4',
      '-frag_duration',
      '1000000',
      '-min_frag_duration',
      '500000',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      'pipe:1',
    ];

    const proc = spawn(
      ffmpegBin,
      [...buildInputArgs(useVideoCopy, forceSafeCpuFallback), ...outputArgs],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      }
    );
    currentProc = proc;

    const alreadyCpuSafe =
      forceSafeCpuFallback ||
      (!useVideoCopy && engineUsed === 'cpu' && codecTag !== 'h265' && opts.audioCodec !== 'ac3' && opts.audioLayout !== 'optic');

    let headersSent = false;
    let switchedToCpuFallback = false;
    let stderrText = '';
    const preflightChunks: Buffer[] = [];
    let preflightBytes = 0;
    let preflightHasMdat = false;
    const MDAT_SIG = Buffer.from('mdat');

    let videoStdoutPaused = false;
    const flushHeadersAndWrite = (chunksToSend: Buffer[]) => {
      if (closed || switchedToCpuFallback || res.destroyed || res.writableEnded) return;
      if (!headersSent) {
        headersSent = true;
        res.status(200);
        res.setHeader('Accept-Ranges', 'none');
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader(
          'X-PlayOn-Transcode',
          `${useVideoCopy ? 'copy' : engineUsed}-${codecTag}-${opts.quality}${opts.lightweight ? '-lite' : ''}`
        );
        res.flushHeaders?.();
      }
      for (const buf of chunksToSend) {
        if (closed || switchedToCpuFallback || res.destroyed || res.writableEnded) break;
        if (!res.write(buf) && !videoStdoutPaused) {
          videoStdoutPaused = true;
          proc.stdout?.pause();
          res.once('drain', () => {
            videoStdoutPaused = false;
            if (!closed && !switchedToCpuFallback && !res.destroyed && !res.writableEnded) {
              proc.stdout?.resume();
            }
          });
        }
      }
    };

    const preflightFallbackTimer = !alreadyCpuSafe
      ? setTimeout(() => {
          if (closed || headersSent || switchedToCpuFallback) return;
          if (preflightHasMdat && preflightBytes >= 16384) {
            const buffered = preflightChunks.splice(0, preflightChunks.length);
            flushHeadersAndWrite(buffered);
            return;
          }
          // GPU / stream-copy failed to produce actual video media frames in time -> switch cleanly to CPU H.264/AAC
          switchedToCpuFallback = true;
          try {
            if (!proc.killed) proc.kill('SIGKILL');
          } catch {
            // Ignore
          }
          launchVideoTranscode(true);
        }, 5000)
      : null;

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (stderrText.length < 2500) stderrText += chunk.toString('utf8');
    });

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (closed || switchedToCpuFallback) return;
      if (headersSent) {
        flushHeadersAndWrite([chunk]);
        return;
      }
      if (!alreadyCpuSafe) {
        preflightChunks.push(chunk);
        preflightBytes += chunk.length;
        if (!preflightHasMdat && chunk.includes(MDAT_SIG)) {
          preflightHasMdat = true;
        }
        if ((preflightHasMdat && preflightBytes >= 24576) || preflightBytes >= 65536) {
          if (preflightFallbackTimer) clearTimeout(preflightFallbackTimer);
          const buffered = preflightChunks.splice(0, preflightChunks.length);
          flushHeadersAndWrite(buffered);
        }
        return;
      }
      flushHeadersAndWrite([chunk]);
    });

    proc.on('exit', (code) => {
      if (preflightFallbackTimer) clearTimeout(preflightFallbackTimer);
      if (switchedToCpuFallback) return;
      if (closed) {
        finishOnce();
        return;
      }
      if (!headersSent && !alreadyCpuSafe) {
        switchedToCpuFallback = true;
        launchVideoTranscode(true);
        return;
      }
      if (!headersSent && preflightChunks.length > 0 && preflightHasMdat && code === 0) {
        flushHeadersAndWrite(preflightChunks.splice(0, preflightChunks.length));
      }
      if (!headersSent && !res.headersSent) {
        res.status(500).json({
          error: stderrText.trim() || `Échec transcodage vidéo (code ${code ?? -1}).`,
        });
      } else if (!res.writableEnded) {
        if (code !== 0) {
          console.error(
            `[PlayOn] FFmpeg video stream ended after sending data (code ${code ?? -1}):`,
            stderrText.trim() || 'no stderr output'
          );
        }
        res.end();
      }
      finishOnce();
    });

    proc.on('error', () => {
      if (preflightFallbackTimer) clearTimeout(preflightFallbackTimer);
      if (switchedToCpuFallback) return;
      if (!closed && !headersSent && !forceSafeCpuFallback) {
        switchedToCpuFallback = true;
        launchVideoTranscode(true);
      } else if (!res.writableEnded) {
        if (!res.headersSent) res.status(500).json({ error: 'FFmpeg execution error.' });
        else res.end();
        finishOnce();
      }
    });
  };

  launchVideoTranscode(Boolean(opts.forceSafeCpu));
  return true;
}

// Live On-Demand HLS Session Manager (ideal for Safari / iOS / iPadOS / macOS WKWebView)
interface HlsSession {
  id: string;
  mediaId: string;
  dir: string;
  playlistPath: string;
  proc: ReturnType<typeof spawn> | null;
  lastAccessAt: number;
  exited: boolean;
  errorMsg?: string;
}

const activeHlsSessions = new Map<string, HlsSession>();

const HLS_SESSION_IDLE_TTL_MS = 15 * 60_000;
const HLS_ORPHAN_MAX_AGE_MS = 30 * 60_000;

function cleanupStaleHlsTempDirs(): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(os.tmpdir(), { withFileTypes: true });
  } catch (error) {
    console.warn('[PlayOn] Could not inspect temporary HLS directories:', error);
    return;
  }

  const now = Date.now();
  const activeDirs = new Set(
    [...activeHlsSessions.values()].map((session) => path.resolve(session.dir))
  );
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^playon-hls-[a-f0-9]{16}-/i.test(entry.name)) continue;
    const dir = path.join(os.tmpdir(), entry.name);
    try {
      if (
        !activeDirs.has(path.resolve(dir)) &&
        now - fs.statSync(dir).mtimeMs > HLS_ORPHAN_MAX_AGE_MS
      ) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch (error) {
      console.warn(`[PlayOn] Could not clean stale HLS directory ${dir}:`, error);
    }
  }
}

cleanupStaleHlsTempDirs();
setInterval(cleanupStaleHlsTempDirs, 5 * 60_000).unref();

setInterval(() => {
  const now = Date.now();
  for (const [id, sess] of activeHlsSessions.entries()) {
    if (now - sess.lastAccessAt > HLS_SESSION_IDLE_TTL_MS) {
      cleanupHlsSession(id);
    }
  }
}, 30_000).unref();

function cleanupHlsSession(sessionId: string): void {
  const sess = activeHlsSessions.get(sessionId);
  if (!sess) return;
  activeHlsSessions.delete(sessionId);
  try {
    if (sess.proc && !sess.proc.killed) {
      sess.proc.kill('SIGKILL');
    }
  } catch {
    // Ignore
  }
  try {
    fs.rmSync(sess.dir, { recursive: true, force: true });
  } catch {
    // Ignore
  }
}

export function touchHlsSessionsForMedia(mediaId: string): void {
  if (!mediaId) return;
  const now = Date.now();
  for (const sess of activeHlsSessions.values()) {
    if (sess.mediaId === mediaId) {
      sess.lastAccessAt = now;
    }
  }
}

export function stopHlsSessionsForMedia(mediaId: string): void {
  if (!mediaId) return;
  for (const [id, sess] of activeHlsSessions.entries()) {
    if (sess.mediaId === mediaId) {
      cleanupHlsSession(id);
    }
  }
}

export function rewriteHlsPlaylistSegments(
  rawPlaylist: string,
  mediaId: string,
  sessionKey: string,
  queryParamsForSegments = ''
): string {
  const suffix = queryParamsForSegments ? `?${queryParamsForSegments}` : '';
  return rawPlaylist.replace(/^(seg_\d+\.ts)\r?$/gm, (_line, segmentName: string) => {
    return `/api/stream/${encodeURIComponent(mediaId)}/hls/${encodeURIComponent(sessionKey)}/${segmentName}${suffix}`;
  });
}

export async function startOrServeHlsPlaylist(
  mediaId: string,
  opts: TranscodeStreamOptions,
  queryParamsForSegments: string,
  res: Response,
  allowCpuFallbackRetry = true
): Promise<void> {
  const ffmpegBin = findBinary('ffmpeg');
  if (!ffmpegBin) {
    res.status(503).json({ error: 'FFmpeg introuvable sur le serveur Hôte.' });
    return;
  }

  // Terminate any prior HLS session for this media+settings to avoid runaway ffmpeg processes
  const sessionKey = crypto
    .createHash('sha1')
    .update(
      `${mediaId}|${opts.quality}|${opts.videoCodec}|${opts.bitDepth || 'auto'}|${opts.audioCodec}|${opts.audioLayout || 'auto'}|${opts.audioTrackIndex || 0}|${opts.startSec || 0}|${opts.forceSafeCpu ? 1 : 0}|${opts.lightweight ? 1 : 0}`
    )
    .digest('hex')
    .slice(0, 16);

  for (const [id, existing] of activeHlsSessions.entries()) {
    if (existing.mediaId === mediaId && id !== sessionKey) {
      cleanupHlsSession(id);
    }
  }

  let sess = activeHlsSessions.get(sessionKey);
  let exitedWithoutEndlist = false;
  if (sess && sess.exited) {
    if (!fs.existsSync(sess.playlistPath)) {
      exitedWithoutEndlist = true;
    } else {
      try {
        const existingM3u8 = fs.readFileSync(sess.playlistPath, 'utf8');
        if (!existingM3u8.includes('#EXT-X-ENDLIST')) {
          exitedWithoutEndlist = true;
        }
      } catch {
        exitedWithoutEndlist = true;
      }
    }
  }
  if (!sess || exitedWithoutEndlist) {
    if (sess) cleanupHlsSession(sessionKey);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `playon-hls-${sessionKey}-`));
    const playlistPath = path.join(dir, 'index.m3u8');
    const segmentPattern = path.join(dir, 'seg_%05d.ts');

    const caps = detectTranscodeCapabilities();
    const srcExt = path.extname(opts.filePath || '').toLowerCase();
    const isHlsCopyContainer = srcExt === '.mp4' || srcExt === '.m4v' || srcExt === '.mov' || srcExt === '.mkv';
    const srcVc = (opts.sourceVideoCodec || '').toLowerCase();
    const srcIsH264 = srcVc.includes('h264') || srcVc.includes('avc') || srcVc.includes('h.264');
    const isSubsampled420 = !/422|444|4:2:2|4:4:4|high 10|yuv420p10/.test(srcVc);
    const canCopyForTs =
      isHlsCopyContainer &&
      !opts.forceSafeCpu &&
      !(opts.startSec && opts.startSec > 0) &&
      srcIsH264 &&
      (opts.sourceBitDepth || 8) === 8 &&
      isSubsampled420 &&
      opts.quality === 'original' &&
      (opts.videoCodec === 'auto' || opts.videoCodec === 'h264');

    let videoArgs: string[];
    if (opts.mediaKind === 'audio') {
      videoArgs = ['-vn'];
    } else if (canCopyForTs) {
      videoArgs = ['-c:v', 'copy', '-bsf:v', 'h264_mp4toannexb,dump_extra'];
    } else {
      const { filter, videoBitrate, bufsize } = getScaleFilter(
        opts.quality,
        Boolean(opts.lightweight),
        opts.sourceWidth
      );
      videoArgs = selectVideoEncoderArgs(
        'h264',
        false,
        opts.forceSafeCpu ? 'cpu' : opts.hardwareMode,
        caps,
        videoBitrate,
        filter,
        true,
        bufsize,
        Boolean(opts.lightweight)
      ).args.filter((a) => a !== 'hvc1');
    }

    const audioIdx = Math.max(0, Math.floor(opts.audioTrackIndex ?? 0));
    const audioArgs = buildVideoOutputAudioArgs(
      {
        ...opts,
        audioCodec: opts.audioCodec === 'lossless' || opts.audioCodec === 'opus' ? 'aac' : opts.audioCodec,
      },
      Boolean(opts.forceSafeCpu),
      canCopyForTs,
      true
    );

    const inputArgs: string[] = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-analyzeduration',
      '10M',
      '-probesize',
      '10M',
      '-fflags',
      '+genpts+discardcorrupt',
    ];
    if (opts.startSec && opts.startSec > 0) {
      if (canCopyForTs) {
        inputArgs.push('-noaccurate_seek');
      }
      inputArgs.push('-ss', String(opts.startSec));
    }
    inputArgs.push('-i', opts.filePath, '-sn', '-dn');

    const mapArgs =
      opts.mediaKind === 'audio'
        ? ['-map', `0:a:${audioIdx}?`, '-disposition:a:0', 'default']
        : ['-map', '0:V:0?', '-map', `0:a:${audioIdx}?`, '-disposition:a:0', 'default'];
    const keyframeArgs =
      opts.mediaKind !== 'audio' && !canCopyForTs
        ? ['-force_key_frames', 'expr:gte(t,n_forced*2)']
        : [];
    const hlsArgs = [
      ...mapArgs,
      ...videoArgs,
      ...keyframeArgs,
      ...audioArgs,
      '-avoid_negative_ts',
      'make_zero',
      '-max_muxing_queue_size',
      '1024',
      '-f',
      'hls',
      '-hls_time',
      '2',
      '-hls_list_size',
      '0',
      '-hls_playlist_type',
      'event',
      '-hls_flags',
      'independent_segments+temp_file',
      '-hls_segment_filename',
      segmentPattern,
      playlistPath,
    ];

    const proc = spawn(ffmpegBin, [...inputArgs, ...hlsArgs], {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    sess = {
      id: sessionKey,
      mediaId,
      dir,
      playlistPath,
      proc,
      lastAccessAt: Date.now(),
      exited: false,
    };
    activeHlsSessions.set(sessionKey, sess);

    let stderrBuf = '';
    proc.stderr?.on('data', (c: Buffer) => {
      if (stderrBuf.length < 1500) stderrBuf += c.toString('utf8');
    });
    proc.on('exit', () => {
      if (sess) {
        sess.exited = true;
        if (stderrBuf.trim()) sess.errorMsg = stderrBuf.trim();
      }
    });
  }

  sess.lastAccessAt = Date.now();
  let clientClosed = false;
  const onReqClose = () => {
    clientClosed = true;
  };
  res.req?.on('close', onReqClose);
  res.on('close', onReqClose);

  try {
  const deadline =
    Date.now() + (allowCpuFallbackRetry && !opts.forceSafeCpu ? 6500 : 20000);
  let rawPlaylist = '';
  while (Date.now() < deadline && !clientClosed) {
    if (fs.existsSync(sess.playlistPath)) {
      const content = fs.readFileSync(sess.playlistPath, 'utf8');
      if (content.includes('#EXTINF:')) {
        rawPlaylist = content;
        break;
      }
    }
    if (sess.exited && !fs.existsSync(sess.playlistPath)) {
      if (allowCpuFallbackRetry && !opts.forceSafeCpu) {
        cleanupHlsSession(sessionKey);
        await startOrServeHlsPlaylist(
          mediaId,
          {
            ...opts,
            videoCodec: 'h264',
            bitDepth: '8bit',
            audioCodec: 'aac',
            audioLayout: 'stereo',
            hardwareMode: 'cpu',
            forceSafeCpu: true,
          },
          queryParamsForSegments,
          res,
          false
        );
        return;
      }
      res.status(500).json({ error: sess.errorMsg || 'Échec génération flux HLS.' });
      return;
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  if (!rawPlaylist) {
    if (allowCpuFallbackRetry && !opts.forceSafeCpu) {
      cleanupHlsSession(sessionKey);
      await startOrServeHlsPlaylist(
        mediaId,
        {
          ...opts,
          videoCodec: 'h264',
          bitDepth: '8bit',
          audioCodec: 'aac',
          audioLayout: 'stereo',
          hardwareMode: 'cpu',
          forceSafeCpu: true,
        },
        queryParamsForSegments,
        res,
        false
      );
      return;
    }
    res.status(504).json({ error: sess.errorMsg || 'Délai dépassé lors du démarrage HLS.' });
    return;
  }

  if (clientClosed) {
    return;
  }
  const rewritten = rewriteHlsPlaylistSegments(
    rawPlaylist,
    mediaId,
    sessionKey,
    queryParamsForSegments
  );

  res.status(200);
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
  res.setHeader('Cache-Control', 'no-store');
  res.send(rewritten);
  } finally {
    res.req?.off('close', onReqClose);
    res.off('close', onReqClose);
  }
}

export async function serveHlsSegment(
  sessionId: string,
  segmentName: string,
  res: Response
): Promise<void> {
  if (!/^[a-f0-9]{8,32}$/.test(sessionId) || !/^seg_\d{5}\.ts$/.test(segmentName)) {
    res.status(400).end();
    return;
  }
  const sess = activeHlsSessions.get(sessionId);
  if (!sess) {
    res.status(404).end();
    return;
  }
  sess.lastAccessAt = Date.now();
  const segPath = path.join(sess.dir, segmentName);
  let clientClosed = false;
  const onSegAbort = () => {
    clientClosed = true;
  };
  res.req?.on('close', onSegAbort);
  res.on('close', onSegAbort);
  const segDeadline = Date.now() + 24000;
  while (!fs.existsSync(segPath) && !sess.exited && !clientClosed && Date.now() < segDeadline) {
    await new Promise((r) => setTimeout(r, 90));
  }
  res.req?.off('close', onSegAbort);
  res.off('close', onSegAbort);
  if (clientClosed) {
    return;
  }
  if (!fs.existsSync(segPath)) {
    res.status(404).end();
    return;
  }
  res.setTimeout?.(0);
  res.status(200);
  res.setHeader('Content-Type', 'video/mp2t');
  res.setHeader('Cache-Control', 'no-store');
  const stream = fs.createReadStream(segPath);
  const destroySeg = () => {
    stream.destroy();
  };
  res.req?.on('close', destroySeg);
  res.on('close', destroySeg);
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
  });
  stream.pipe(res);
}
