export type ExtractedClipboardImage =
  | { kind: 'file'; file: File }
  | { kind: 'url'; url: string }
  | { kind: 'empty'; reason?: 'permission' | 'unsupported' | 'empty' };

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
};

export function extensionForImageMime(mimeType?: string): string {
  const normalized = (mimeType || '').split(';', 1)[0].trim().toLowerCase();
  return EXT_BY_MIME[normalized] || 'png';
}

export function normalizeImageFileForUpload(file: File, fallbackBaseName = 'image'): File {
  const name = (file.name || '').trim();
  const hasExt = /\.[a-z0-9]{2,5}$/i.test(name);
  if (name && hasExt) return file;
  const ext = extensionForImageMime(file.type);
  const safeBase = name ? name.replace(/\.+$/, '') : fallbackBaseName;
  return new File([file], `${safeBase}.${ext}`, {
    type: file.type || `image/${ext === 'jpg' ? 'jpeg' : ext}`,
  });
}

export function extractImageUrlFromHtml(html: string): string | null {
  if (!html) return null;
  const match = html.match(/<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  const rawSrc = match?.[1] || match?.[2] || match?.[3] || '';
  if (!rawSrc) return null;
  return rawSrc.replace(/&amp;/g, '&').trim();
}

export function parseImageUrlCandidate(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('/api/covers/')) {
    return trimmed;
  }

  if (/^data:image\/[a-z0-9.+-]+/i.test(trimmed)) {
    return trimmed;
  }

  if (/<img\b/i.test(trimmed)) {
    const fromHtml = extractImageUrlFromHtml(trimmed);
    if (fromHtml) return parseImageUrlCandidate(fromHtml);
  }

  // Handle text/uri-list comments or multiple lines
  const candidateLine = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => Boolean(line) && !line.startsWith('#'));
  if (!candidateLine) return null;

  try {
    const parsed = new URL(candidateLine);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

export function dataUrlToImageFile(dataUrl: string, fallbackBaseName = 'pasted-image'): File | null {
  const match = dataUrl.match(/^data:(image\/[a-z0-9.+-]+)(?:;[^,]*)?(;base64)?,([\s\S]*)$/i);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const isBase64 = Boolean(match[2]);
  const payload = match[3] || '';

  try {
    let bytes: Uint8Array;
    if (isBase64) {
      const binary = atob(payload.replace(/\s+/g, ''));
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
    } else {
      const decoded = decodeURIComponent(payload);
      bytes = new TextEncoder().encode(decoded);
    }
    if (bytes.length === 0) return null;
    const ext = extensionForImageMime(mimeType);
    const arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    return new File([arrayBuffer], `${fallbackBaseName}.${ext}`, { type: mimeType });
  } catch {
    return null;
  }
}

export function extractImageFromDataTransfer(
  dataTransfer: DataTransfer | null | undefined,
  fallbackBaseName = 'pasted-image'
): ExtractedClipboardImage {
  if (!dataTransfer) return { kind: 'empty', reason: 'empty' };

  const itemList = Array.from(dataTransfer.items || []);
  for (const item of itemList) {
    if (item.kind === 'file' && (!item.type || item.type.startsWith('image/'))) {
      const rawFile = item.getAsFile();
      if (rawFile && (rawFile.type.startsWith('image/') || /\.(jpe?g|jfif|png|webp|gif|avif|bmp|tiff?|svg|ico|heic|heif)$/i.test(rawFile.name))) {
        return { kind: 'file', file: normalizeImageFileForUpload(rawFile, fallbackBaseName) };
      }
    }
  }

  const files = Array.from(dataTransfer.files || []);
  for (const rawFile of files) {
    if (
      rawFile.type.startsWith('image/') ||
      /\.(jpe?g|jfif|png|webp|gif|avif|bmp|tiff?|svg|ico|heic|heif)$/i.test(rawFile.name)
    ) {
      return { kind: 'file', file: normalizeImageFileForUpload(rawFile, fallbackBaseName) };
    }
  }

  const html = dataTransfer.getData('text/html');
  if (html) {
    const htmlUrl = parseImageUrlCandidate(html);
    if (htmlUrl) {
      if (htmlUrl.startsWith('data:image/')) {
        const file = dataUrlToImageFile(htmlUrl, fallbackBaseName);
        if (file) return { kind: 'file', file };
      } else {
        return { kind: 'url', url: htmlUrl };
      }
    }
  }

  const uriList = dataTransfer.getData('text/uri-list') || dataTransfer.getData('text/plain');
  if (uriList) {
    const parsed = parseImageUrlCandidate(uriList);
    if (parsed) {
      if (parsed.startsWith('data:image/')) {
        const file = dataUrlToImageFile(parsed, fallbackBaseName);
        if (file) return { kind: 'file', file };
      } else {
        return { kind: 'url', url: parsed };
      }
    }
  }

  return { kind: 'empty', reason: 'empty' };
}

export async function readImageOrUrlFromNavigatorClipboard(
  fallbackBaseName = 'pasted-image'
): Promise<ExtractedClipboardImage> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return { kind: 'empty', reason: 'unsupported' };
  }

  let sawPermissionError = false;

  if (typeof navigator.clipboard.read === 'function') {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith('image/'));
        if (imageType) {
          const blob = await item.getType(imageType);
          const ext = extensionForImageMime(imageType);
          const file = new File([blob], `${fallbackBaseName}.${ext}`, { type: imageType });
          return { kind: 'file', file };
        }
      }

      for (const item of items) {
        if (item.types.includes('text/html')) {
          const blob = await item.getType('text/html');
          const html = await blob.text();
          const url = parseImageUrlCandidate(html);
          if (url) {
            if (url.startsWith('data:image/')) {
              const file = dataUrlToImageFile(url, fallbackBaseName);
              if (file) return { kind: 'file', file };
            } else {
              return { kind: 'url', url };
            }
          }
        }
        if (item.types.includes('text/plain')) {
          const blob = await item.getType('text/plain');
          const text = await blob.text();
          const url = parseImageUrlCandidate(text);
          if (url) {
            if (url.startsWith('data:image/')) {
              const file = dataUrlToImageFile(url, fallbackBaseName);
              if (file) return { kind: 'file', file };
            } else {
              return { kind: 'url', url };
            }
          }
        }
      }
    } catch (error) {
      if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
        sawPermissionError = true;
      }
    }
  }

  if (typeof navigator.clipboard.readText === 'function') {
    try {
      const text = await navigator.clipboard.readText();
      const url = parseImageUrlCandidate(text);
      if (url) {
        if (url.startsWith('data:image/')) {
          const file = dataUrlToImageFile(url, fallbackBaseName);
          if (file) return { kind: 'file', file };
        } else {
          return { kind: 'url', url };
        }
      }
    } catch (error) {
      if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
        sawPermissionError = true;
      }
    }
  }

  if (sawPermissionError) {
    return { kind: 'empty', reason: 'permission' };
  }
  return { kind: 'empty', reason: 'empty' };
}
