import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPackageDetails } from './packages.ts';

describe('Windows Player package', () => {
  it('reuses the existing client window when the launcher is opened again', () => {
    const built = buildPackageDetails({
      target: 'windows',
      serverUrl: 'https://playon.example',
      lanUrl: 'http://localhost:3000',
      externalUrl: '',
      serverName: 'PlayOn',
    });
    const playerSource = built.entries.find((entry) => entry.name.endsWith('/PlayOnPlayer.cs'))
      ?.content;

    assert.ok(playerSource);
    assert.match(playerSource, /^using System\.Collections\.Generic;$/m);
    assert.match(playerSource, /for \(int attempt = 0; attempt < 30; attempt\+\+\)/);
    assert.match(playerSource, /if \(!createdNew\) return/);
    assert.match(playerSource, /playerMutex\.WaitOne\(0\)/);
    assert.match(playerSource, /TryFocusExistingClientWindow\(\) \|\| clientLaunchPending/);
    assert.match(playerSource, /clientLaunchPending = true/);
    assert.match(playerSource, /SetForegroundWindow\(hWnd\)/);
    assert.match(playerSource, /if \(!TryFocusExistingClientWindow\(\)\)/);
    assert.match(playerSource, /GetProp\(hWnd, ClientWindowProperty\) == IntPtr\.Zero/);
    assert.match(playerSource, /SetProp\(hWnd, ClientWindowProperty, new IntPtr\(1\)\)/);
    assert.match(playerSource, /existingWindows\.Contains\(hWnd\)/);
    assert.doesNotMatch(playerSource, /title\.IndexOf\(titleHint/);
  });
});
