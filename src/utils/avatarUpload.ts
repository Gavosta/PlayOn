export const MAX_AVATAR_UPLOAD_BYTES = 15 * 1024 * 1024;

const CANVAS_SKIP_MIME_TYPES = new Set([
  'image/gif',
  'image/svg+xml',
  'image/heic',
  'image/heif',
  'image/avif',
]);

export interface PreparedAvatarUpload {
  blob: Blob;
  filename: string;
  contentType: string;
}

export function validateAvatarImageFile(file: File): string | null {
  if (!file || file.size <= 0) {
    return 'Fichier image vide ou introuvable.';
  }
  if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
    return 'Image trop volumineuse (maximum 15 Mo).';
  }
  const lowerName = (file.name || '').toLowerCase();
  const lowerType = (file.type || '').toLowerCase();
  if (lowerType === 'image/svg+xml' || lowerName.endsWith('.svg')) {
    return 'Les images SVG ne sont pas autorisées pour les avatars. Utilisez JPG, PNG, WebP, GIF ou HEIC.';
  }
  const hasImageMime = lowerType.startsWith('image/');
  const hasImageExt = /\.(jpe?g|jfif|png|webp|gif|avif|heic|heif|bmp|tiff?|ico)$/i.test(lowerName);
  if (!hasImageMime && !hasImageExt) {
    return 'Veuillez choisir une image valide (JPG, PNG, WebP, GIF, HEIC…).';
  }
  return null;
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

export async function prepareAvatarImageForUpload(file: File): Promise<PreparedAvatarUpload> {
  const lowerType = (file.type || '').toLowerCase();
  const shouldAttemptDownscale =
    typeof document !== 'undefined' &&
    typeof URL !== 'undefined' &&
    !CANVAS_SKIP_MIME_TYPES.has(lowerType) &&
    file.size > 400 * 1024;

  if (!shouldAttemptDownscale) {
    return {
      blob: file,
      filename: file.name || 'avatar.jpg',
      contentType: file.type || 'application/octet-stream',
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      return {
        blob: file,
        filename: file.name || 'avatar.jpg',
        contentType: file.type || 'application/octet-stream',
      };
    }

    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));
    if (scale === 1 && file.size <= 1.2 * 1024 * 1024) {
      return {
        blob: file,
        filename: file.name || 'avatar.jpg',
        contentType: file.type || 'application/octet-stream',
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        blob: file,
        filename: file.name || 'avatar.jpg',
        contentType: file.type || 'application/octet-stream',
      };
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const webpBlob = await canvasToBlob(canvas, 'image/webp', 0.88);
    if (webpBlob && webpBlob.size > 0 && webpBlob.size < file.size) {
      const base = (file.name || 'avatar').replace(/\.[^.]+$/, '');
      return {
        blob: webpBlob,
        filename: `${base}.webp`,
        contentType: 'image/webp',
      };
    }
    const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', 0.88);
    if (jpegBlob && jpegBlob.size > 0 && jpegBlob.size < file.size) {
      const base = (file.name || 'avatar').replace(/\.[^.]+$/, '');
      return {
        blob: jpegBlob,
        filename: `${base}.jpg`,
        contentType: 'image/jpeg',
      };
    }
  } catch {
    // Fall back to raw upload so server-side FFmpeg/image detector handles HEIC/AVIF/etc.
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  return {
    blob: file,
    filename: file.name || 'avatar.jpg',
    contentType: file.type || 'application/octet-stream',
  };
}
