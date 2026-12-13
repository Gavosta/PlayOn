import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  parseExpandedAssetsHtml,
  parseReleaseTagFromHtml,
  parseReleaseTagFromUrl,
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
});
