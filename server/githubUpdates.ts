import type { UpdateAssetInfo } from '../src/types/media.ts';

export interface GitHubReleaseAssetPayload {
  name?: string;
  size?: number;
  browser_download_url?: string;
}

export interface GitHubReleasePayload {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: GitHubReleaseAssetPayload[];
}

export function parseReleaseTagFromUrl(url: string): string {
  const match = /\/releases\/tag\/(v?\d+\.\d+\.\d+[^\s/?#]*)/i.exec(url || '');
  return match ? match[1] : '';
}

export function parseReleaseTagFromHtml(html: string): string {
  if (!html) return '';
  const canonicalMatch =
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i.exec(html) ||
    /\/releases\/tag\/(v?\d+\.\d+\.\d+[^\s"'<>?#]*)/i.exec(html);
  if (!canonicalMatch) return '';
  if (canonicalMatch[1].startsWith('http')) {
    return parseReleaseTagFromUrl(canonicalMatch[1]);
  }
  return canonicalMatch[1];
}

export function parseExpandedAssetsHtml(html: string, repo: string): UpdateAssetInfo[] {
  if (!html || !repo) return [];
  const escapedRepo = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hrefRegex = new RegExp(
    `href=["'](/${escapedRepo}/releases/download/[^"'?#\\s]+)["']`,
    'gi'
  );
  const seen = new Set<string>();
  const assets: UpdateAssetInfo[] = [];
  let match: RegExpExecArray | null;
  while ((match = hrefRegex.exec(html)) !== null) {
    const relPath = match[1];
    const fullUrl = `https://github.com${relPath}`;
    if (seen.has(fullUrl)) continue;
    seen.add(fullUrl);
    const segments = relPath.split('/');
    const rawName = segments[segments.length - 1] || 'release-asset';
    let name = rawName;
    try {
      name = decodeURIComponent(rawName);
    } catch {
      // Keep raw filename
    }
    assets.push({
      name,
      size: 0,
      downloadUrl: fullUrl,
    });
  }
  return assets;
}

export function compareReleaseSemver(a: string, b: string): number {
  const cleanA = String(a || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const cleanB = String(b || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(cleanA.length, cleanB.length, 3);
  for (let i = 0; i < len; i++) {
    const va = cleanA[i] || 0;
    const vb = cleanB[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function selectNewerReleasePayload(
  primary: GitHubReleasePayload | null,
  secondary: GitHubReleasePayload | null
): GitHubReleasePayload | null {
  if (!primary?.tag_name) return secondary?.tag_name ? secondary : null;
  if (!secondary?.tag_name) return primary;
  const cmp = compareReleaseSemver(secondary.tag_name, primary.tag_name);
  if (cmp > 0) return secondary;
  if (cmp < 0) return primary;
  const primaryAssets = Array.isArray(primary.assets) ? primary.assets.length : 0;
  const secondaryAssets = Array.isArray(secondary.assets) ? secondary.assets.length : 0;
  return secondaryAssets > primaryAssets ? secondary : primary;
}

export function extractVersionFromAssetName(name: string): string {
  const match = /(\d+\.\d+\.\d+)/.exec(String(name || ''));
  return match ? match[1] : '';
}

export function selectWindowsHostInstallerAsset(
  assets: UpdateAssetInfo[],
  expectedVersion: string,
  requestedAssetName = ''
): UpdateAssetInfo | null {
  const cleanVer = String(expectedVersion || '').trim().replace(/^v/i, '');
  const cleanRequested = String(requestedAssetName || '').trim();
  const hostExeAssets = assets.filter(
    (a) =>
      Boolean(a.downloadUrl) &&
      (/host-admin-setup.*\.exe$/i.test(a.name) || (/host/i.test(a.name) && /\.exe$/i.test(a.name)))
  );
  if (hostExeAssets.length === 0) return null;

  if (cleanRequested) {
    const exactRequested = hostExeAssets.find((a) => a.name === cleanRequested);
    if (exactRequested) {
      const assetVer = extractVersionFromAssetName(exactRequested.name);
      if (!cleanVer || !assetVer || assetVer === cleanVer) {
        return exactRequested;
      }
    }
  }

  if (cleanVer) {
    const exactVersionAsset = hostExeAssets.find(
      (a) => a.name.toLowerCase() === `playon-host-admin-setup-${cleanVer}.exe`.toLowerCase()
    );
    if (exactVersionAsset) return exactVersionAsset;

    const matchingVerAsset = hostExeAssets.find(
      (a) => extractVersionFromAssetName(a.name) === cleanVer
    );
    if (matchingVerAsset) return matchingVerAsset;
  }

  return hostExeAssets[0];
}

export async function fetchGitHubReleaseFromWebFallback(
  repo: string,
  userAgent: string
): Promise<GitHubReleasePayload | null> {
  const latestController = new AbortController();
  const latestTimer = setTimeout(() => latestController.abort(), 8000);
  let tagName = '';
  let releaseUrl = `https://github.com/${repo}/releases`;

  try {
    const latestRes = await fetch(`https://github.com/${repo}/releases/latest`, {
      signal: latestController.signal,
      redirect: 'follow',
      cache: 'no-store',
      headers: {
        'User-Agent': userAgent,
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!latestRes.ok) return null;
    tagName = parseReleaseTagFromUrl(latestRes.url);
    if (!tagName) {
      const html = await latestRes.text();
      tagName = parseReleaseTagFromHtml(html);
    }
    if (!tagName) return null;
    releaseUrl = `https://github.com/${repo}/releases/tag/${tagName}`;
  } catch {
    return null;
  } finally {
    clearTimeout(latestTimer);
  }

  const assetsController = new AbortController();
  const assetsTimer = setTimeout(() => assetsController.abort(), 8000);
  try {
    const assetsRes = await fetch(
      `https://github.com/${repo}/releases/expanded_assets/${encodeURIComponent(tagName)}`,
      {
        signal: assetsController.signal,
        redirect: 'follow',
        cache: 'no-store',
        headers: {
          'User-Agent': userAgent,
          Accept: 'text/html,application/xhtml+xml',
        },
      }
    );
    const html = assetsRes.ok ? await assetsRes.text() : '';
    const parsedAssets = parseExpandedAssetsHtml(html, repo);
    return {
      tag_name: tagName,
      name: `PlayOn ${tagName.startsWith('v') ? tagName : `v${tagName}`}`,
      body: '',
      published_at: new Date().toISOString(),
      html_url: releaseUrl,
      assets: parsedAssets.map((asset) => ({
        name: asset.name,
        size: asset.size,
        browser_download_url: asset.downloadUrl,
      })),
    };
  } catch {
    return {
      tag_name: tagName,
      name: `PlayOn ${tagName.startsWith('v') ? tagName : `v${tagName}`}`,
      body: '',
      published_at: new Date().toISOString(),
      html_url: releaseUrl,
      assets: [],
    };
  } finally {
    clearTimeout(assetsTimer);
  }
}
