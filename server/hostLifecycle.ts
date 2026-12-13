import os from 'node:os';
import path from 'node:path';

export function psFromUtf8Base64(value: string): string {
  const b64 = Buffer.from(value, 'utf8').toString('base64');
  return `[System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))`;
}

export interface WindowsInstallScriptOptions {
  installerPath: string;
  appRoot: string;
  serverPid: number;
  readyPath: string;
  port: number;
  execPath: string;
  relaunchArgs: string[];
}

export function buildWindowsHostInstallScript(options: WindowsInstallScriptOptions): string {
  const { installerPath, appRoot, serverPid, readyPath, port, execPath, relaunchArgs } = options;
  const errorLogPath = path.join(os.tmpdir(), 'PlayOn-Host-Update-Error.log');
  const logFilePath = path.join(os.tmpdir(), 'PlayOn-Host-Update-Log.txt');
  const innoLogPath = path.join(os.tmpdir(), 'PlayOn-InnoSetup-Update.log');
  const relaunchArgsJson = JSON.stringify(relaunchArgs);

  return [
    '$ErrorActionPreference = "Continue"',
    `$AppDir = ${psFromUtf8Base64(appRoot)}`,
    `$Installer = ${psFromUtf8Base64(installerPath)}`,
    `$ServerPid = ${serverPid}`,
    `$ListenPort = ${Math.max(1, Math.min(65535, Math.round(port || 3000)))}`,
    `$ReadyFile = ${psFromUtf8Base64(readyPath)}`,
    `$ErrorLog = ${psFromUtf8Base64(errorLogPath)}`,
    `$LogFile = ${psFromUtf8Base64(logFilePath)}`,
    `$InnoLog = ${psFromUtf8Base64(innoLogPath)}`,
    `$NodeExec = ${psFromUtf8Base64(execPath)}`,
    `$NodeArgsJson = ${psFromUtf8Base64(relaunchArgsJson)}`,
    '$HostExe = Join-Path $AppDir "PlayOn-Host-Admin.exe"',
    'try {',
    '  $runningHost = Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue | Select-Object -First 1',
    '  if ($runningHost -and $runningHost.Path -and (Test-Path -LiteralPath $runningHost.Path)) {',
    '    $runningDir = [System.IO.Path]::GetDirectoryName($runningHost.Path)',
    '    if ($runningDir -and -not (Test-Path -LiteralPath $HostExe)) {',
    '      $AppDir = $runningDir',
    '      $HostExe = $runningHost.Path',
    '    }',
    '  }',
    '} catch {}',
    '$DefaultLocalAppDir = Join-Path $env:LOCALAPPDATA "PlayOnHostAdmin"',
    'if (-not (Test-Path -LiteralPath $HostExe) -and (Test-Path -LiteralPath (Join-Path $DefaultLocalAppDir "PlayOn-Host-Admin.exe"))) {',
    '  $AppDir = $DefaultLocalAppDir',
    '  $HostExe = Join-Path $AppDir "PlayOn-Host-Admin.exe"',
    '}',
    '$StartPs1 = Join-Path $AppDir "Start-PlayOn-Server.ps1"',
    'try {',
    '  [System.IO.File]::WriteAllText($ReadyFile, "$PID", [System.Text.Encoding]::ASCII)',
    '} catch {',
    '  $_ | Out-String | Set-Content -LiteralPath $ErrorLog -Encoding UTF8',
    '  exit 1',
    '}',
    'Start-Sleep -Milliseconds 250',
    'try {',
    '  "[$(Get-Date -Format o)] Installation demandee depuis le serveur (PID $ServerPid, AppDir $AppDir)." | Add-Content -LiteralPath $LogFile -Encoding UTF8',
    '  Unblock-File -LiteralPath $Installer -ErrorAction SilentlyContinue',
    '  try {',
    '    Add-Type -TypeDefinition \'using System; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; public class PlayOnWinClose { [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam); public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd); [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam); public static void CloseAll() { EnumWindows((h, l) => { if (!IsWindowVisible(h)) return true; var sb = new StringBuilder(256); if (GetWindowText(h, sb, 256) <= 0) return true; string t = sb.ToString(); if (t.IndexOf("PlayOn", StringComparison.OrdinalIgnoreCase) < 0 && t.IndexOf("localhost:3000", StringComparison.OrdinalIgnoreCase) < 0 && t.IndexOf("127.0.0.1:3000", StringComparison.OrdinalIgnoreCase) < 0) return true; uint pid; GetWindowThreadProcessId(h, out pid); try { string pn = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); if (pn == "msedge" || pn == "chrome" || pn == "brave" || pn == "vivaldi" || pn == "opera" || pn == "firefox" || pn == "msedgewebview2" || pn == "playon-host-admin") PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); } catch {} return true; }, IntPtr.Zero); } }\' -ErrorAction SilentlyContinue',
    '    [PlayOnWinClose]::CloseAll()',
    '  } catch {}',
    '  # Kill PlayOn-Host-Admin FIRST so its watchdog timer cannot respawn the old server version while updating',
    '  Get-Process -Name "PlayOn-Host-Admin","PlayOn-Player" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
    '  try { & taskkill.exe /F /T /IM PlayOn-Host-Admin.exe 2>$null | Out-Null } catch {}',
    '  try { & taskkill.exe /F /T /IM PlayOn-Player.exe 2>$null | Out-Null } catch {}',
    '  Start-Sleep -Milliseconds 300',
    '  if ($ServerPid -gt 0 -and (Get-Process -Id $ServerPid -ErrorAction SilentlyContinue)) {',
    '    Stop-Process -Id $ServerPid -Force -ErrorAction SilentlyContinue',
    '    try { & taskkill.exe /T /F /PID $ServerPid 2>$null | Out-Null } catch {}',
    '  }',
    '  $escapedDir = [regex]::Escape($AppDir)',
    '  $portPattern = "PlayOnHostAdmin|server\\.(mjs|ts)|localhost:$ListenPort|127\\.0\\.0\\.1:$ListenPort"',
    '  $portDeadline = (Get-Date).AddSeconds(12)',
    '  while ((Get-Date) -lt $portDeadline) {',
    '    Get-Process -Name "PlayOn-Host-Admin","PlayOn-Player" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
    '    try {',
    '      Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $PID -and $_.Path -and $_.Path.StartsWith($AppDir, [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue',
    '    } catch {}',
    '    try {',
    '      $related = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {',
    '        $_.Name -match "^(node|tsx|cloudflared|ffmpeg|ffprobe)\\.exe$" -and $_.CommandLine -and ($_.CommandLine -match $escapedDir -or $_.CommandLine -match $portPattern)',
    '      }',
    '      foreach ($proc in $related) { Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue }',
    '    } catch {}',
    '    $listeners = @()',
    '    try { $listeners = @(Get-NetTCPConnection -LocalPort $ListenPort -State Listen -ErrorAction SilentlyContinue) } catch { $listeners = @() }',
    '    foreach ($l in $listeners) {',
    '      if ($l.OwningProcess -gt 0) { Stop-Process -Id $l.OwningProcess -Force -ErrorAction SilentlyContinue }',
    '    }',
    '    $hostAlive = $null -ne (Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue)',
    '    $serverAlive = ($ServerPid -gt 0) -and ($null -ne (Get-Process -Id $ServerPid -ErrorAction SilentlyContinue))',
    '    if ($listeners.Count -eq 0 -and -not $hostAlive -and -not $serverAlive) { break }',
    '    Start-Sleep -Milliseconds 300',
    '  }',
    '  if (-not (Test-Path -LiteralPath $Installer)) { throw "Installateur introuvable : $Installer" }',
    '  $needsElevation = $false',
    '  $remainingListeners = @()',
    '  try { $remainingListeners = @(Get-NetTCPConnection -LocalPort $ListenPort -State Listen -ErrorAction SilentlyContinue) } catch { $remainingListeners = @() }',
    '  if ((Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue) -or $remainingListeners.Count -gt 0) {',
    '    $needsElevation = $true',
    '  }',
    '  try {',
    '    if (Test-Path -LiteralPath $AppDir) {',
    '      $probe = Join-Path $AppDir ".playon-write-check-$PID.tmp"',
    '      [System.IO.File]::WriteAllText($probe, "ok")',
    '      Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue',
    '    }',
    '  } catch { $needsElevation = $true }',
    '  $ArgList = "/SP- /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS /LOG=`"$InnoLog`" /DIR=`"$AppDir`""',
    '  "[$(Get-Date -Format o)] Lancement de l installateur (elevated=$needsElevation)." | Add-Content -LiteralPath $LogFile -Encoding UTF8',
    '  if ($needsElevation) {',
    '    $installerProcess = Start-Process -FilePath $Installer -ArgumentList $ArgList -Verb RunAs -Wait -PassThru',
    '  } else {',
    '    $installerProcess = Start-Process -FilePath $Installer -ArgumentList $ArgList -Wait -PassThru',
    '  }',
    '  "[$(Get-Date -Format o)] Installateur termine avec le code $($installerProcess.ExitCode)." | Add-Content -LiteralPath $LogFile -Encoding UTF8',
    '  if ($installerProcess.ExitCode -ne 0) { throw "Installateur termine avec le code $($installerProcess.ExitCode)." }',
    '  Remove-Item -LiteralPath $Installer -Force -ErrorAction SilentlyContinue',
    '  Remove-Item -LiteralPath (Join-Path $env:TEMP "PlayOn-Host-Remote-Update.request"), (Join-Path $env:TEMP "PlayOn-Host-Remote-Restart.request") -Force -ErrorAction SilentlyContinue',
    '  Start-Sleep -Milliseconds 700',
    '  if ((Test-Path -LiteralPath $HostExe) -and -not (Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue)) {',
    '    "[$(Get-Date -Format o)] Redemarrage de PlayOn Host Admin." | Add-Content -LiteralPath $LogFile -Encoding UTF8',
    '    Start-Process -FilePath $HostExe -ArgumentList "--after-update" -WorkingDirectory $AppDir',
    '  } elseif (Test-Path -LiteralPath $StartPs1) {',
    '    Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$StartPs1`"" -WorkingDirectory $AppDir',
    '  } elseif (Test-Path -LiteralPath $NodeExec) {',
    '    $nodeArgs = ConvertFrom-Json $NodeArgsJson',
    '    Start-Process -FilePath $NodeExec -ArgumentList $nodeArgs -WorkingDirectory $AppDir -WindowStyle Hidden',
    '  }',
    '} catch {',
    '  $_ | Out-String | Set-Content -LiteralPath $ErrorLog -Encoding UTF8',
    '  "[$(Get-Date -Format o)] ERREUR : $_" | Add-Content -LiteralPath $LogFile -Encoding UTF8',
    '  if ((Test-Path -LiteralPath $HostExe) -and -not (Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue)) {',
    '    Start-Process -FilePath $HostExe -ArgumentList "--after-update" -WorkingDirectory $AppDir',
    '  } elseif (Test-Path -LiteralPath $StartPs1) {',
    '    Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$StartPs1`"" -WorkingDirectory $AppDir',
    '  } elseif (Test-Path -LiteralPath $NodeExec) {',
    '    $nodeArgs = ConvertFrom-Json $NodeArgsJson',
    '    Start-Process -FilePath $NodeExec -ArgumentList $nodeArgs -WorkingDirectory $AppDir -WindowStyle Hidden',
    '  }',
    '  exit 1',
    '}',
  ].join('\r\n');
}

export interface WindowsRestartScriptOptions {
  appRoot: string;
  serverPid: number;
  port: number;
  execPath: string;
  relaunchArgs: string[];
  readyPath?: string;
}

export function buildWindowsHostRestartLines(options: WindowsRestartScriptOptions): string[] {
  const { appRoot, serverPid, port, execPath, relaunchArgs, readyPath } = options;
  const relaunchArgsJson = JSON.stringify(relaunchArgs);

  return [
    '$ErrorActionPreference = "Continue"',
    `$AppDir = ${psFromUtf8Base64(appRoot)}`,
    `$ServerPid = ${serverPid}`,
    `$ListenPort = ${Math.max(1, Math.min(65535, Math.round(port || 3000)))}`,
    `$NodeExec = ${psFromUtf8Base64(execPath)}`,
    `$NodeArgsJson = ${psFromUtf8Base64(relaunchArgsJson)}`,
    ...(readyPath ? [`$ReadyFile = ${psFromUtf8Base64(readyPath)}`] : []),
    '$HostExe = Join-Path $AppDir "PlayOn-Host-Admin.exe"',
    'try {',
    '  $runningHost = Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue | Select-Object -First 1',
    '  if ($runningHost -and $runningHost.Path -and (Test-Path -LiteralPath $runningHost.Path)) {',
    '    $runningDir = [System.IO.Path]::GetDirectoryName($runningHost.Path)',
    '    if ($runningDir -and -not (Test-Path -LiteralPath $HostExe)) {',
    '      $AppDir = $runningDir',
    '      $HostExe = $runningHost.Path',
    '    }',
    '  }',
    '} catch {}',
    '$StartPs1 = Join-Path $AppDir "Start-PlayOn-Server.ps1"',
    ...(readyPath
      ? ['try { [System.IO.File]::WriteAllText($ReadyFile, "$PID", [System.Text.Encoding]::ASCII) } catch {}']
      : []),
    'Start-Sleep -Milliseconds 250',
    'Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
    'try { & taskkill.exe /F /T /IM PlayOn-Host-Admin.exe 2>$null | Out-Null } catch {}',
    'Start-Sleep -Milliseconds 300',
    'if ($ServerPid -gt 0 -and (Get-Process -Id $ServerPid -ErrorAction SilentlyContinue)) {',
    '  Stop-Process -Id $ServerPid -Force -ErrorAction SilentlyContinue',
    '  try { & taskkill.exe /T /F /PID $ServerPid 2>$null | Out-Null } catch {}',
    '}',
    '$escapedDir = [regex]::Escape($AppDir)',
    '$portPattern = "PlayOnHostAdmin|server\\.(mjs|ts)|localhost:$ListenPort|127\\.0\\.0\\.1:$ListenPort"',
    '$deadline = (Get-Date).AddSeconds(12)',
    'while ((Get-Date) -lt $deadline) {',
    '  Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
    '  try {',
    '    Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $PID -and $_.Path -and $_.Path.StartsWith($AppDir, [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue',
    '  } catch {}',
    '  try {',
    '    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "^(node|tsx|cloudflared|ffmpeg|ffprobe)\\.exe$" -and $_.CommandLine -and ($_.CommandLine -match $escapedDir -or $_.CommandLine -match $portPattern) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
    '  } catch {}',
    '  $listeners = @()',
    '  try { $listeners = @(Get-NetTCPConnection -LocalPort $ListenPort -State Listen -ErrorAction SilentlyContinue) } catch { $listeners = @() }',
    '  foreach ($l in $listeners) {',
    '    if ($l.OwningProcess -gt 0) { Stop-Process -Id $l.OwningProcess -Force -ErrorAction SilentlyContinue }',
    '  }',
    '  $adminStillAlive = $null -ne (Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue)',
    '  $serverStillAlive = ($ServerPid -gt 0) -and ($null -ne (Get-Process -Id $ServerPid -ErrorAction SilentlyContinue))',
    '  if ($listeners.Count -eq 0 -and -not $adminStillAlive -and -not $serverStillAlive) { break }',
    '  Start-Sleep -Milliseconds 250',
    '}',
    'Start-Sleep -Milliseconds 400',
    'Remove-Item -LiteralPath (Join-Path $env:TEMP "PlayOn-Host-Remote-Update.request"), (Join-Path $env:TEMP "PlayOn-Host-Remote-Restart.request") -Force -ErrorAction SilentlyContinue',
    'if (Test-Path -LiteralPath $HostExe) {',
    '  Start-Process -FilePath $HostExe -ArgumentList "--minimized" -WorkingDirectory $AppDir',
    '} elseif (Test-Path -LiteralPath $StartPs1) {',
    '  Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$StartPs1`"" -WorkingDirectory $AppDir',
    '} elseif (Test-Path -LiteralPath $NodeExec) {',
    '  $nodeArgs = ConvertFrom-Json $NodeArgsJson',
    '  Start-Process -FilePath $NodeExec -ArgumentList $nodeArgs -WorkingDirectory $AppDir -WindowStyle Hidden',
    '}',
  ];
}
