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
      expectedVersion: '1.1.126',
    });

    assert.ok(script.startsWith('$ErrorActionPreference = "Continue"'));
    assert.ok(!script.startsWith('$ErrorActionPreference = "Stop"'));
    assert.ok(script.includes('Get-NetTCPConnection -LocalPort $ListenPort -State Listen'));
    assert.ok(script.includes('/LOG='));
    assert.ok(script.includes('-Verb RunAs'));
    assert.ok(script.includes('$NodeExec'));
    assert.ok(!script.includes('CloseMainWindow'));
    assert.ok(!script.includes('PlayOnWinClose'));
    assert.ok(!/\b(msedge|chrome|brave|firefox)\b/i.test(script));
    assert.ok(script.includes('PlayOn-Host-Remote-Update.request'));
    assert.ok(script.includes('PlayOn-Host-Remote-Restart.request'));
    assert.ok(script.includes(".TrimEnd('\\')"));
    assert.ok(script.includes('dist\\index.html'));
    assert.ok(script.includes('$ExpectedVersion'));
    assert.ok(script.includes('Mise a jour incomplete'));
    assert.ok(script.indexOf('PlayOn-Host-Admin') < script.indexOf('$ServerPid -gt 0'));
    assert.ok(!/taskkill\.exe\s+[^\r\n]*\/T\b/i.test(script));
    assert.ok(script.includes('$_.ProcessId -ne $PID'));
    assert.ok(script.includes('$l.OwningProcess -ne $PID'));
    assert.ok(script.includes('PlayOn-SelfUpdate-LastAttempt.txt'));
    const catchIdx = script.indexOf('} catch {');
    assert.ok(catchIdx > 0);
    assert.ok(script.slice(catchIdx).includes('PlayOn-Host-Remote-Update.request'));
    assert.ok(script.slice(catchIdx).includes('PlayOn-Host-Remote-Restart.request'));
  });

  it('restart script waits for port release, supports readyPath, and falls back to Node if Host exe/ps1 are absent', () => {
    const lines = buildWindowsHostRestartLines({
      appRoot: 'C:\\PlayOn',
      serverPid: 9876,
      port: 3000,
      execPath: 'C:\\nodejs\\node.exe',
      relaunchArgs: ['server.ts'],
      readyPath: 'C:\\Temp\\restart-ready.txt',
    });
    const text = lines.join('\n');

    assert.ok(text.includes('$ErrorActionPreference = "Continue"'));
    assert.ok(text.includes('$ReadyFile'));
    assert.ok(text.includes('Get-NetTCPConnection -LocalPort $ListenPort -State Listen'));
    assert.ok(text.includes('Start-Process -FilePath $NodeExec'));
    assert.ok(text.includes('PlayOn-Host-Remote-Update.request'));
    assert.ok(text.includes('PlayOn-Host-Remote-Restart.request'));
    assert.ok(!/taskkill\.exe\s+[^\r\n]*\/T\b/i.test(text));
    assert.ok(text.includes('$_.ProcessId -ne $PID'));
    assert.ok(text.includes('$l.OwningProcess -ne $PID'));
  });
});

