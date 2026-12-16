import type { Request } from 'express';

export const NATIVE_WEB_ORIGIN = 'https://appassets.androidplatform.net';

export const NATIVE_ALLOWED_HEADERS = [
  'Authorization',
  'Content-Type',
  'Range',
  'Cache-Control',
  'Pragma',
  'X-Requested-With',
  'X-PlayOn-Version',
  'X-PlayOn-Tab-Id',
  'X-Device-Id',
  'X-Device-Name',
  'X-Profile-Id',
  'X-Profile-Pin',
  'X-Avatar-Filename',
  'X-Update-Filename',
  'X-Media-Title',
  'X-Media-Filename',
  'X-Media-Category',
  'X-Media-Visibility',
  'X-Media-Description',
  'X-Media-Series',
  'X-Media-Year',
  'X-Media-Auto-Enrich',
  'X-Media-Target-Directory',
  'X-Cover-Filename',
  'X-Cover-Content-Type',
  'X-Backdrop-Filename',
  'X-Backdrop-Content-Type',
  'X-Trailer-Filename',
] as const;

export interface CorsResponseLike {
  setHeader(name: string, value: string | number | readonly string[]): unknown;
  sendStatus(code: number): unknown;
}

export function applyNativeWebViewCors(
  req: Pick<Request, 'headers' | 'method'>,
  res: CorsResponseLike
): 'non-native' | 'preflight' | 'allowed' {
  if (req.headers.origin !== NATIVE_WEB_ORIGIN) {
    return 'non-native';
  }
  res.setHeader('Access-Control-Allow-Origin', NATIVE_WEB_ORIGIN);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', NATIVE_ALLOWED_HEADERS.join(', '));
  res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Length, Content-Range');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return 'preflight';
  }
  return 'allowed';
}
