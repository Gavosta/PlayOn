import path from 'node:path';

export interface DetectedImageFormat {
  ext: string;
  mimeType: string;
}

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.pjpeg': 'image/jpeg',
  '.pjp': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const CANONICAL_EXT_BY_EXT: Record<string, string> = {
  '.jpeg': '.jpg',
  '.jfif': '.jpg',
  '.pjpeg': '.jpg',
  '.pjp': '.jpg',
  '.tif': '.tiff',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/pjpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/bmp': '.bmp',
  'image/x-ms-bmp': '.bmp',
  'image/tiff': '.tiff',
  'image/svg+xml': '.svg',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
};

export const ALLOWED_IMAGE_EXTS = new Set(Object.keys(MIME_BY_EXT));

export function detectImageMagicFormat(buffer: Buffer): DetectedImageFormat | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: '.jpg', mimeType: 'image/jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: '.png', mimeType: 'image/png' };
  }

  // GIF: GIF87a / GIF89a
  if (
    buffer.length >= 6 &&
    buffer.subarray(0, 4).toString('ascii') === 'GIF8' &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return { ext: '.gif', mimeType: 'image/gif' };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', mimeType: 'image/webp' };
  }

  // BMP: BM
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return { ext: '.bmp', mimeType: 'image/bmp' };
  }

  // TIFF: II*\0 or MM\0*
  if (
    (buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
    (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a)
  ) {
    return { ext: '.tiff', mimeType: 'image/tiff' };
  }

  // ICO: 00 00 01 00
  if (buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) {
    return { ext: '.ico', mimeType: 'image/x-icon' };
  }

  // ISO BMFF (AVIF / HEIC / HEIF): ....ftyp<brand>
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand === 'avif' || brand === 'avis') {
      return { ext: '.avif', mimeType: 'image/avif' };
    }
    if (
      brand === 'heic' ||
      brand === 'heix' ||
      brand === 'hevc' ||
      brand === 'hevx' ||
      brand === 'mif1' ||
      brand === 'msf1'
    ) {
      return { ext: '.heic', mimeType: 'image/heic' };
    }
  }

  // SVG: XML/UTF-8 text starting with <svg or <?xml ... <svg
  const head = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8').trimStart();
  if (/^(<\?xml[\s\S]{0,250})?<svg[\s>]/i.test(head)) {
    return { ext: '.svg', mimeType: 'image/svg+xml' };
  }

  return null;
}

export function detectImageFormat(
  buffer: Buffer,
  rawFilename?: string,
  contentTypeHint?: string
): DetectedImageFormat | null {
  const fromMagic = detectImageMagicFormat(buffer);
  if (fromMagic) return fromMagic;

  const normalizedMime = (contentTypeHint || '').split(';', 1)[0].trim().toLowerCase();
  if (normalizedMime && normalizedMime !== 'application/octet-stream') {
    const ext = EXT_BY_MIME[normalizedMime];
    if (ext) {
      return { ext, mimeType: MIME_BY_EXT[ext] || normalizedMime };
    }
  }

  const base = rawFilename ? path.basename(rawFilename) : '';
  const rawExt = path.extname(base).toLowerCase();
  if (rawExt && ALLOWED_IMAGE_EXTS.has(rawExt)) {
    const canonicalExt = CANONICAL_EXT_BY_EXT[rawExt] || rawExt;
    return { ext: canonicalExt, mimeType: MIME_BY_EXT[canonicalExt] || 'image/jpeg' };
  }

  return null;
}

export function isCoverEmbeddingRecoverableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '');
  if (!message) return false;
  return (
    message.includes('n’a pas intégré la pochette') ||
    message.includes("n'a pas intégré la pochette") ||
    message.includes('pochette n’a pas pu être retirée') ||
    message.includes("pochette n'a pas pu être retirée") ||
    message.includes('L’intégration de pochette n’est pas prise en charge') ||
    message.includes("L'intégration de pochette n'est pas prise en charge") ||
    message.includes('FFmpeg est requis') ||
    message.includes('FFprobe est requis') ||
    message.includes('FFmpeg n’a pas pu écrire') ||
    message.includes("FFmpeg n'a pas pu écrire") ||
    message.includes('Impossible de télécharger ou de lire la pochette') ||
    message.includes('ne possède pas de fichier source local modifiable') ||
    message.includes('est introuvable ou inaccessible')
  );
}
