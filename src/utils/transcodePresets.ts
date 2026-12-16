import type {
  TranscodeQuality,
  TranscodeSettings,
  VideoTranscodeQuality,
} from '../types/media.ts';

export interface VideoQualityPreset {
  id: VideoTranscodeQuality;
  title: string;
  shortLabel: string;
  bitrateLabel: string;
  bitrateKbps: number;
  ffmpegBitrate: string;
  ffmpegBufsize: string;
  maxWidth: number;
  tierRank: number;
}

export const VIDEO_QUALITY_PRESETS: VideoQualityPreset[] = [
  {
    id: 'original',
    title: 'Lire en Qualité Originale',
    shortLabel: 'Original',
    bitrateLabel: 'Source (Sans limite)',
    bitrateKbps: 999999,
    ffmpegBitrate: '20M',
    ffmpegBufsize: '40M',
    maxWidth: 9999,
    tierRank: 12,
  },
  {
    id: '4k',
    title: 'Convertir en 4K Ultra HD',
    shortLabel: '4K · 20 Mbps',
    bitrateLabel: '20 Mbps',
    bitrateKbps: 20000,
    ffmpegBitrate: '20M',
    ffmpegBufsize: '40M',
    maxWidth: 3840,
    tierRank: 11,
  },
  {
    id: '2k',
    title: 'Convertir en 2K QHD',
    shortLabel: '2K · 14 Mbps',
    bitrateLabel: '14 Mbps',
    bitrateKbps: 14000,
    ffmpegBitrate: '14M',
    ffmpegBufsize: '28M',
    maxWidth: 2560,
    tierRank: 10,
  },
  {
    id: '1080p-high',
    title: 'Convertir en 1080p HD (Haut)',
    shortLabel: '1080p Haut · 20 Mbps',
    bitrateLabel: '20 Mbps',
    bitrateKbps: 20000,
    ffmpegBitrate: '20M',
    ffmpegBufsize: '40M',
    maxWidth: 1920,
    tierRank: 9,
  },
  {
    id: '1080p-medium',
    title: 'Convertir en 1080p HD (Moyen)',
    shortLabel: '1080p Moyen · 12 Mbps',
    bitrateLabel: '12 Mbps',
    bitrateKbps: 12000,
    ffmpegBitrate: '12M',
    ffmpegBufsize: '24M',
    maxWidth: 1920,
    tierRank: 8,
  },
  {
    id: '1080p-10m',
    title: 'Convertir en 1080p HD',
    shortLabel: '1080p · 10 Mbps',
    bitrateLabel: '10 Mbps',
    bitrateKbps: 10000,
    ffmpegBitrate: '10M',
    ffmpegBufsize: '20M',
    maxWidth: 1920,
    tierRank: 7,
  },
  {
    id: '1080p',
    title: 'Convertir en 1080p HD',
    shortLabel: '1080p · 8 Mbps',
    bitrateLabel: '8 Mbps',
    bitrateKbps: 8000,
    ffmpegBitrate: '8M',
    ffmpegBufsize: '16M',
    maxWidth: 1920,
    tierRank: 6,
  },
  {
    id: '720p-high',
    title: 'Convertir en 720p HD (Haut)',
    shortLabel: '720p Haut · 4 Mbps',
    bitrateLabel: '4 Mbps',
    bitrateKbps: 4000,
    ffmpegBitrate: '4M',
    ffmpegBufsize: '8M',
    maxWidth: 1280,
    tierRank: 5,
  },
  {
    id: '720p-medium',
    title: 'Convertir en 720p HD (Moyen)',
    shortLabel: '720p Moyen · 3 Mbps',
    bitrateLabel: '3 Mbps',
    bitrateKbps: 3000,
    ffmpegBitrate: '3M',
    ffmpegBufsize: '6M',
    maxWidth: 1280,
    tierRank: 4,
  },
  {
    id: '720p',
    title: 'Convertir en 720p HD',
    shortLabel: '720p · 2 Mbps',
    bitrateLabel: '2 Mbps',
    bitrateKbps: 2000,
    ffmpegBitrate: '2M',
    ffmpegBufsize: '4M',
    maxWidth: 1280,
    tierRank: 3,
  },
  {
    id: '480p',
    title: 'Convertir en 480p',
    shortLabel: '480p · 1.5 Mbps',
    bitrateLabel: '1.5 Mbps',
    bitrateKbps: 1500,
    ffmpegBitrate: '1500k',
    ffmpegBufsize: '3000k',
    maxWidth: 854,
    tierRank: 2,
  },
  {
    id: '328p',
    title: 'Convertir en 328p',
    shortLabel: '328p · 0.7 Mbps',
    bitrateLabel: '0.7 Mbps',
    bitrateKbps: 700,
    ffmpegBitrate: '700k',
    ffmpegBufsize: '1400k',
    maxWidth: 584,
    tierRank: 1,
  },
];

export const ALL_VIDEO_QUALITY_IDS: VideoTranscodeQuality[] = VIDEO_QUALITY_PRESETS.map(
  (preset) => preset.id
);

const PRESET_MAP = new Map<VideoTranscodeQuality, VideoQualityPreset>(
  VIDEO_QUALITY_PRESETS.map((preset) => [preset.id, preset])
);

export function isVideoTranscodeQuality(value: unknown): value is VideoTranscodeQuality {
  return typeof value === 'string' && PRESET_MAP.has(value as VideoTranscodeQuality);
}

export function getVideoQualityPreset(quality: VideoTranscodeQuality): VideoQualityPreset {
  return PRESET_MAP.get(quality) || VIDEO_QUALITY_PRESETS[0];
}

function getMaxWidthForCeiling(maxQuality?: TranscodeSettings['maxQuality']): number {
  switch (maxQuality) {
    case '4k':
      return 3840;
    case '2k':
      return 2560;
    case '1080p':
      return 1920;
    case '720p':
      return 1280;
    case '480p':
      return 854;
    case '328p':
      return 584;
    default:
      return 9999;
  }
}

export function deriveMaxQualityFromAllowed(
  allowed: VideoTranscodeQuality[]
): TranscodeSettings['maxQuality'] {
  if (allowed.includes('original')) return 'original';
  if (allowed.includes('4k')) return '4k';
  if (allowed.includes('2k')) return '2k';
  if (
    allowed.includes('1080p-high') ||
    allowed.includes('1080p-medium') ||
    allowed.includes('1080p-10m') ||
    allowed.includes('1080p')
  ) {
    return '1080p';
  }
  if (
    allowed.includes('720p-high') ||
    allowed.includes('720p-medium') ||
    allowed.includes('720p')
  ) {
    return '720p';
  }
  if (allowed.includes('480p')) return '480p';
  return '328p';
}

export function getAllowedVideoQualities(
  settings?: Partial<TranscodeSettings> | null
): VideoTranscodeQuality[] {
  const configured = Array.isArray(settings?.allowedVideoQualities)
    ? settings.allowedVideoQualities.filter(isVideoTranscodeQuality)
    : [];
  const baseSet = new Set<VideoTranscodeQuality>(
    configured.length > 0 ? configured : ALL_VIDEO_QUALITY_IDS
  );
  const maxWidth = getMaxWidthForCeiling(settings?.maxQuality);

  const filtered = VIDEO_QUALITY_PRESETS.filter(
    (preset) => baseSet.has(preset.id) && preset.maxWidth <= maxWidth
  ).map((preset) => preset.id);

  if (filtered.length > 0) {
    return filtered;
  }

  // Fallback to the highest preset compatible with maxWidth
  const fallback = VIDEO_QUALITY_PRESETS.find((preset) => preset.maxWidth <= maxWidth);
  return [fallback ? fallback.id : '720p'];
}

export function getSelectableVideoQualities(
  settings?: Partial<TranscodeSettings> | null
): VideoTranscodeQuality[] {
  const allowed = getAllowedVideoQualities(settings);
  const transcoded = allowed.filter((id) => id !== 'original');
  return transcoded.length > 0 ? transcoded : allowed;
}

export const DEFAULT_VIDEO_CLIENT_QUALITY: VideoTranscodeQuality = '1080p-medium';

export function resolveInitialVideoQuality(
  settings?: Partial<TranscodeSettings> | null
): VideoTranscodeQuality {
  const allowed = getAllowedVideoQualities(settings);
  if (
    settings?.defaultClientQuality &&
    settings.defaultClientQuality !== 'auto' &&
    allowed.includes(settings.defaultClientQuality)
  ) {
    return settings.defaultClientQuality;
  }
  const effective = resolveEffectiveVideoQuality(DEFAULT_VIDEO_CLIENT_QUALITY, settings);
  return isVideoTranscodeQuality(effective) ? effective : allowed[0] || '720p';
}

export function resolveInitialMediaQuality(opts: {
  mediaKind?: 'video' | 'audio' | null;
  preferredVideoQuality?: VideoTranscodeQuality;
  preferredAudioQuality?: TranscodeQuality;
  settings?: Partial<TranscodeSettings> | null;
  canChangeTranscode?: boolean;
}): TranscodeQuality {
  if (opts.mediaKind === 'audio') {
    return opts.preferredAudioQuality || 'original';
  }
  if (opts.canChangeTranscode !== false && opts.preferredVideoQuality) {
    return resolveEffectiveVideoQuality(opts.preferredVideoQuality, opts.settings);
  }
  return resolveInitialVideoQuality(opts.settings);
}

export function resolveInitialTranscodedMediaQuality(opts: {
  mediaKind?: 'video' | 'audio' | null;
  preferredVideoQuality?: VideoTranscodeQuality;
  preferredAudioQuality?: TranscodeQuality;
  settings?: Partial<TranscodeSettings> | null;
  canChangeTranscode?: boolean;
}): TranscodeQuality {
  const quality = resolveInitialMediaQuality(opts);
  if (opts.mediaKind === 'audio' || quality !== 'original') {
    return quality;
  }

  const serverDefault = resolveInitialVideoQuality(opts.settings);
  if (serverDefault !== 'original') {
    return serverDefault;
  }

  const allowedTranscodedQualities = getAllowedVideoQualities(opts.settings).filter(
    (id): id is Exclude<VideoTranscodeQuality, 'original'> => id !== 'original'
  );
  if (allowedTranscodedQualities.includes('1080p-medium')) {
    return DEFAULT_VIDEO_CLIENT_QUALITY;
  }
  return (
    allowedTranscodedQualities.find(
      (id) => getVideoQualityPreset(id).maxWidth <= getVideoQualityPreset(DEFAULT_VIDEO_CLIENT_QUALITY).maxWidth
    ) ||
    allowedTranscodedQualities[0] ||
    DEFAULT_VIDEO_CLIENT_QUALITY
  );
}

export function resolveEffectiveVideoQuality(
  requested: TranscodeQuality,
  settings?: Partial<TranscodeSettings> | null
): TranscodeQuality {
  if (
    requested === 'audio-lossless' ||
    requested === 'audio-aac' ||
    requested === 'audio-ac3' ||
    requested === 'audio-mp3'
  ) {
    return requested;
  }

  const allowed = getAllowedVideoQualities(settings);
  if (allowed.includes(requested)) {
    return requested;
  }

  const reqPreset = getVideoQualityPreset(requested);
  // Find highest allowed quality whose tier is <= requested tier
  const atOrBelow = allowed.find((id) => getVideoQualityPreset(id).tierRank <= reqPreset.tierRank);
  if (atOrBelow) {
    return atOrBelow;
  }
  // Otherwise return the lowest allowed quality
  return allowed[allowed.length - 1] || '720p';
}

export function resolveServerStreamVideoQuality(opts: {
  requested: TranscodeQuality;
  settings?: Partial<TranscodeSettings> | null;
  canChangeTranscode?: boolean;
}): TranscodeQuality {
  if (
    opts.requested === 'audio-lossless' ||
    opts.requested === 'audio-aac' ||
    opts.requested === 'audio-ac3' ||
    opts.requested === 'audio-mp3'
  ) {
    return opts.requested;
  }
  if (opts.canChangeTranscode === false) {
    return resolveInitialVideoQuality(opts.settings);
  }
  return resolveEffectiveVideoQuality(opts.requested, opts.settings);
}

export function pickFallbackVideoQuality(
  step: 1 | 2,
  settings?: Partial<TranscodeSettings> | null
): VideoTranscodeQuality {
  const allowed = getAllowedVideoQualities(settings);
  const candidates: VideoTranscodeQuality[] =
    step === 1
      ? ['1080p', '720p-high', '720p-medium', '720p', '480p', '328p']
      : ['720p', '720p-medium', '720p-high', '480p', '328p'];
  for (const id of candidates) {
    if (allowed.includes(id)) return id;
  }
  return allowed[allowed.length - 1] || '720p';
}
