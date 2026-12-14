import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  compareReleaseSemver,
  extractVersionFromAssetName,
  parseExpandedAssetsHtml,
  parseReleaseTagFromHtml,
  parseReleaseTagFromUrl,
  selectNewerReleasePayload,
  selectWindowsHostInstallerAsset,
} from './githubUpdates.ts';

describe('githubUpdates HTML/redirect fallbacks', () => {
  it('extracts release tags from redirected URLs and HTML canonical tags', () => {
    assert.equal(
      parseReleaseTagFromUrl('https://github.com/Gavosta/PlayOn/releases/tag/v1.1.129'),
      'v1.1.129'
    );
    assert.equal(
      parseReleaseTagFromHtml(
        '<link rel="canonical" href="https://github.com/Gavosta/PlayOn/releases/tag/v1.1.130" />'
      ),
      'v1.1.130'
    );
  });

  it('extracts deduplicated download asset URLs from GitHub expanded_assets HTML', () => {
    const html = `
      <div>
        <a href="/Gavosta/PlayOn/releases/download/v1.1.129/PlayOn-Host-Admin-Setup-1.1.129.exe" rel="nofollow">Host</a>
        <a href="/Gavosta/PlayOn/releases/download/v1.1.129/PlayOn-Host-Admin-Setup-1.1.129.exe" rel="nofollow">Host dup</a>
        <a href="/Gavosta/PlayOn/releases/download/v1.1.129/PlayOn-Player-Setup-1.1.129.exe" rel="nofollow">Player</a>
        <a href="/Gavosta/PlayOn/releases/download/v1.1.129/SHA256SUMS.txt" rel="nofollow">Sums</a>
      </div>
    `;
    const assets = parseExpandedAssetsHtml(html, 'Gavosta/PlayOn');
    assert.equal(assets.length, 3);
    assert.deepEqual(
      assets.map((a) => a.name),
      [
        'PlayOn-Host-Admin-Setup-1.1.129.exe',
        'PlayOn-Player-Setup-1.1.129.exe',
        'SHA256SUMS.txt',
      ]
    );
    assert.equal(
      assets[0].downloadUrl,
      'https://github.com/Gavosta/PlayOn/releases/download/v1.1.129/PlayOn-Host-Admin-Setup-1.1.129.exe'
    );
  });

  it('prefers newer web release over CDN-cached GitHub API release and matches exact host installer version', () => {
    assert.equal(compareReleaseSemver('1.1.156', '1.1.155'), 1);
    assert.equal(compareReleaseSemver('v1.1.155', '1.1.155'), 0);

    const apiCached = { tag_name: 'v1.1.155', assets: [{ name: 'PlayOn-Host-Admin-Setup-1.1.155.exe' }] };
    const webFresh = { tag_name: 'v1.1.156', assets: [{ name: 'PlayOn-Host-Admin-Setup-1.1.156.exe' }] };
    assert.equal(selectNewerReleasePayload(apiCached, webFresh)?.tag_name, 'v1.1.156');

    assert.equal(extractVersionFromAssetName('PlayOn-Host-Admin-Setup-1.1.156.exe'), '1.1.156');
    const selected = selectWindowsHostInstallerAsset(
      [
        {
          name: 'PlayOn-Host-Admin-Setup-1.1.155.exe',
          size: 100,
          downloadUrl: 'https://example.test/1.1.155.exe',
        },
        {
          name: 'PlayOn-Host-Admin-Setup-1.1.156.exe',
          size: 100,
          downloadUrl: 'https://example.test/1.1.156.exe',
        },
      ],
      '1.1.156',
      'PlayOn-Host-Admin-Setup-1.1.155.exe'
    );
    assert.equal(selected?.name, 'PlayOn-Host-Admin-Setup-1.1.156.exe');
  });
});
