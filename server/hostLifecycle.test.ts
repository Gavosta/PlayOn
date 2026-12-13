import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildWindowsHostInstallScript,
  buildWindowsHostRestartLines,
} from './hostLifecycle.ts';

describe('server hostLifecycle scripts', () => {
  it('install script avoids Stop preference traps around taskkill and includes port-wait and Node fallback', () => {
    const script = buildWindowsHostInstallScript({
      installerPath: 'C:\\Temp\\PlayOn-Host-Admin-Setup-1.1.126.exe',
      appRoot: 'C:\\Users\\Demo\\AppData\\Local\\PlayOnHostAdmin',
      serverPid: 4242,
      readyPath: 'C:\\Temp\\ready.txt',
      port: 3000,
      execPath: 'C:\\Program Files\\nodejs\\node.exe',
      relaunchArgs: ['C:\\app\\server.mjs'],
    });

    assert.ok(script.startsWith('$ErrorActionPreference = "Continue"'));
    assert.ok(!script.startsWith('$ErrorActionPreference = "Stop"'));
    assert.ok(script.includes('Get-NetTCPConnection -LocalPort $ListenPort -State Listen'));
    assert.ok(script.includes('/LOG='));
    assert.ok(script.includes('-Verb RunAs'));
    assert.ok(script.includes('$NodeExec'));
  });

  it('restart script waits for port release and falls back to Node if Host exe/ps1 are absent', () => {
    const lines = buildWindowsHostRestartLines({
      appRoot: 'C:\\PlayOn',
      serverPid: 9876,
      port: 3000,
      execPath: 'C:\\nodejs\\node.exe',
      relaunchArgs: ['server.ts'],
    });
    const text = lines.join('\n');

    assert.ok(text.includes('$ErrorActionPreference = "Continue"'));
    assert.ok(text.includes('Get-NetTCPConnection -LocalPort $ListenPort -State Listen'));
    assert.ok(text.includes('Start-Process -FilePath $NodeExec'));
  });
});
