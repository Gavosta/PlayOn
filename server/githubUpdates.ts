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
