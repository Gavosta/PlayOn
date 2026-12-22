import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { buildPackageDetails } from './packages.ts';

describe('Windows Player package', () => {
  it('hosts the shared PlayOn client UI in an embedded WebView2 window', () => {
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
    assert.match(playerSource, /class NativePlayerForm/);
    assert.match(playerSource, /class NativeMediaPlayerForm : Form/);
    assert.match(playerSource, /class SharedClientForm : Form/);
    assert.match(playerSource, /new WebView2\(\)/);
    assert.match(playerSource, /await webView\.EnsureCoreWebView2Async\(\)/);
    assert.match(playerSource, /webView\.Source = new Uri\(clientUrl\)/);
    assert.ok(playerSource.includes('est installé.\\r\\n\\r\\n" + ex.Message'));
    assert.match(playerSource, /new SharedClientForm\(clientUrl\)/);
    assert.match(playerSource, /MaxJsonLength = 50 \* 1024 \* 1024/);
    assert.match(playerSource, /\/api\/media/);
    assert.match(playerSource, /\/api\/family\/profiles/);
    assert.match(playerSource, /class NativeFamilyProfile/);
    assert.match(playerSource, /Qui regarde \?/);
    assert.match(playerSource, /Gérer les profils/);
    assert.match(playerSource, /Changer de profil/);
    assert.match(playerSource, /\/api\/stream\//);
    assert.match(playerSource, /System\.Web\.Script\.Serialization/);
    assert.match(playerSource, /NativeLogin\(/);
    assert.match(playerSource, /request\.Headers\[HttpRequestHeader\.Authorization\] = "Bearer " \+ authToken/);
    assert.match(playerSource, /authToken = ReadJsonString\(data, "token"\)/);
    assert.match(playerSource, /string serverError = ReadJsonString\(data, "error"\)/);
    assert.match(playerSource, /login\.AcceptButton = loginButton/);
    assert.match(playerSource, /WpfMediaElement/);
    assert.match(playerSource, /new ElementHost\(\)/);
    assert.match(playerSource, /LaunchNativeMediaPlayer\(streamUrl, item\.title\)/);
    assert.doesNotMatch(playerSource, /VideoLAN\\\\VLC|wmplayer\.exe|Process\.Start\(new ProcessStartInfo\(player/);
    assert.doesNotMatch(playerSource, /Microsoft\\\\Edge\\\\Application|msedge\.exe|--app=/);
    const buildScript = built.entries.find((entry) => entry.name.endsWith('/Build-Player-Exe.bat'))
      ?.content;
    assert.ok(buildScript);
    assert.match(buildScript, /WindowsFormsIntegration\.dll/);
    assert.match(buildScript, /PresentationFramework\.dll/);
    assert.match(buildScript, /System\.Xaml\.dll/);
    assert.match(buildScript, /Microsoft\.Web\.WebView2\.Core\.dll/);
    assert.match(buildScript, /Microsoft\.Web\.WebView2\.WinForms\.dll/);
    assert.match(buildScript, /set WPFREF=%%D/);
    assert.match(buildScript, /\/reference:"%WPFREF%\\PresentationFramework\.dll"/);
    assert.match(buildScript, /Where-Object \{ \$_.Name -match '\^v\\d\+/);
    const releaseWorkflow = fs.readFileSync(
      new URL('../.github/workflows/release.yml', import.meta.url),
      'utf8'
    );
    assert.match(releaseWorkflow, /\$referenceAssemblyRoot = Join-Path/);
    assert.match(releaseWorkflow, /Where-Object \{ \$_.Name -match '\^v\\d\+/);
    assert.match(releaseWorkflow, /@playerReferenceArgs PlayOnPlayer\.cs/);
    assert.match(releaseWorkflow, /Microsoft\.Web\.WebView2\/\$webView2Version/);
    assert.match(releaseWorkflow, /MicrosoftEdgeWebView2Setup\.exe/);
    assert.match(releaseWorkflow, /runtimes\\\$architecture\\native\\WebView2Loader\.dll/);
    for (const reference of [
      'WindowsFormsIntegration.dll',
      'PresentationCore.dll',
      'PresentationFramework.dll',
      'WindowsBase.dll',
      'System.Xaml.dll',
      'Microsoft.Web.WebView2.Core.dll',
      'Microsoft.Web.WebView2.WinForms.dll',
      'WebView2Loader.dll',
    ]) {
      assert.ok(releaseWorkflow.includes(reference));
    }
    assert.doesNotMatch(playerSource, /(^|[^a-zA-Z0-9_])\$@?"/m);
    assert.doesNotMatch(playerSource, /\?\./);
    assert.doesNotMatch(playerSource, /\bout\s+var\b/);
    assert.doesNotMatch(playerSource, /\bnameof\s*\(/);
    assert.match(playerSource, /class TrayFriendlyForm : Form/);
    assert.match(playerSource, /ConsumeMinimizeToTrayFlag\(\)/);
    assert.match(playerSource, /if \(mainForm\.ConsumeMinimizeToTrayFlag\(\)\)/);
    assert.match(playerSource, /mainForm\.Hide\(\);\s*\n\s*if \(mainForm\.ShowInTaskbar\) mainForm\.ShowInTaskbar = false;/);
    assert.match(playerSource, /QuitCompletely\(\)/);
    assert.match(playerSource, /releases\/expanded_assets/);
    const clientIss = built.entries.find((entry) => entry.name.endsWith('/PlayOn-Client-Setup.iss'))
      ?.content;
    const installClientPs1 = built.entries.find((entry) =>
      entry.name.endsWith('/Install-Windows-Client.ps1')
    )?.content;
    assert.ok(clientIss);
    assert.ok(installClientPs1);
    assert.match(clientIss, /UsePreviousTasks=yes/);
    assert.match(clientIss, /Name: "desktopicon"/);
    assert.match(clientIss, /Name: "startmenuicon"/);
    assert.match(clientIss, /Name: "\{autodesktop\}\\PlayOn Player"; .*Tasks: desktopicon/);
    assert.match(clientIss, /Name: "\{group\}\\PlayOn Player"; .*Tasks: startmenuicon/);
    assert.match(installClientPs1, /Read-Host "Creer un raccourci PlayOn Player sur le Bureau/);
    assert.match(installClientPs1, /Read-Host "Creer un raccourci PlayOn Player dans le menu Demarrer/);
  });
});

describe('Windows Host Admin package', () => {
  it('generates strict C# 5 Host Admin code with clean error capture, signal cleanup, and GitHub web fallback', () => {
    const built = buildPackageDetails({
      target: 'windows-server',
      serverUrl: 'https://playon.example',
      lanUrl: 'http://localhost:3000',
      externalUrl: '',
      serverName: 'PlayOn',
    });
    const hostSource = built.entries.find((entry) => entry.name.endsWith('/PlayOnHostAdmin.cs'))
      ?.content;
    const issSource = built.entries.find((entry) => entry.name.endsWith('/PlayOn-Host-Setup.iss'))
      ?.content;
    const preUpdateSource = built.entries.find((entry) => entry.name.endsWith('/PreUpdate-PlayOn-Host.ps1'))
      ?.content;
    const startPs1 = built.entries.find((entry) => entry.name.endsWith('/Start-PlayOn-Server.ps1'))
      ?.content;

    assert.ok(hostSource);
    assert.ok(issSource);
    assert.ok(preUpdateSource);
    assert.ok(startPs1);
    assert.match(hostSource, /static void OpenAdminBrowser\(string targetUrl\)[\s\S]*Process\.Start\(new ProcessStartInfo\(targetUrl\) \{ UseShellExecute = true \}\)/);
    assert.doesNotMatch(hostSource, /Installez PlayOn Player pour ouvrir l'application native/);
    assert.match(hostSource, /Ouvrir l'interface Web PlayOn/);

    // Strict C# 5 guards (.NET Framework v4.0.30319 csc.exe)
    assert.doesNotMatch(hostSource, /(^|[^a-zA-Z0-9_])\$@?"/m);
    assert.doesNotMatch(hostSource, /\?\./);
    assert.doesNotMatch(hostSource, /\bout\s+var\b/);
    assert.doesNotMatch(hostSource, /\bnameof\s*\(/);

    // Real Node.js crash error preservation (never mask with trailing "Node.js vX.Y.Z")
    assert.match(hostSource, /static void CaptureServerErrorLine/);
    assert.match(hostSource, /IsNoisyNodeFooterOrFrame/);
    assert.match(hostSource, /\.StartsWith\("Node\.js v", StringComparison\.OrdinalIgnoreCase\)/);
    assert.match(hostSource, /static string GetBestErrorDetail/);

    // Remote signal files must be deleted on consumption and --after-update
    assert.match(hostSource, /static void ClearRemoteSignalFiles/);
    assert.match(hostSource, /static bool TryConsumeRemoteSignal/);

    // Taskbar right-click Close quits cleanly while titlebar [X] hides to tray without handle recreation flicker
    assert.match(hostSource, /class TrayFriendlyForm : Form/);
    assert.match(hostSource, /ConsumeMinimizeToTrayFlag\(\)/);
    assert.match(hostSource, /mainForm\.Hide\(\);\s*\n\s*if \(mainForm\.ShowInTaskbar\) mainForm\.ShowInTaskbar = false;/);
    assert.match(hostSource, /static void CleanupBeforeExit\(bool stopHostedServer\)/);
    assert.match(hostSource, /pollTimer\.Stop\(\)/);

    // Multi-tier server launch & port 3000 cleanup
    assert.match(hostSource, /static bool IsTcpPortInUse\(int port\)/);
    assert.match(hostSource, /static bool TryStartPsScript/);
    assert.match(hostSource, /static string FindSystemNode/);

    // GitHub web + curl fallback for update checks and logged diagnostics
    assert.match(hostSource, /static bool TryFetchLatestFromGitHubWeb/);
    assert.match(hostSource, /static string DownloadTextWithFallback/);
    assert.match(hostSource, /releases\/expanded_assets\//);
    assert.match(hostSource, /\[UpdateCheck-ERR\]/);

    // Silent update checks with cooldown and zero MessageBox popups
    assert.match(hostSource, /nextAutoUpdateCheckUtc = DateTime\.UtcNow\.AddMinutes\(5\)/);
    assert.match(hostSource, /CheckAndInstallHostUpdateSync\(true, false\)/);
    assert.match(hostSource, /Interlocked\.CompareExchange\(ref updateCheckInFlight, 1, 0\)/);
    assert.doesNotMatch(hostSource, /Impossible de contacter GitHub pour verifier les mises a jour\. Verifiez votre connexion Internet\./);
    assert.doesNotMatch(hostSource, /MessageBox\.Show\("Mise a jour v/);
    assert.doesNotMatch(hostSource, /if \(!updateChecked\)\s*\{\s*CheckAndInstallHostUpdateSync\(true\);/);

    // Inno Setup & pre-update scripts wait for port release, clear signal files, and never pre-delete dist/server files
    assert.match(issSource, /StartsWith\(\$appDir/);
    assert.match(issSource, /PlayOn-Host-Remote-Update\.request/);
    assert.match(issSource, /function InitializeSetup\(\): Boolean;\s*\nbegin\s*\n\s*KillPlayOnHostProcesses\(False\);/);
    assert.match(issSource, /function PrepareToInstall\(var NeedsRestart: Boolean\): String;\s*\nbegin\s*\n\s*Result := '';\s*\n\s*KillPlayOnHostProcesses\(True\);/);
    assert.doesNotMatch(issSource, /Type:\s*filesandordirs;\s*Name:\s*"\{app\}\\dist"/);
    assert.doesNotMatch(issSource, /Type:\s*files;\s*Name:\s*"\{app\}\\server\.mjs"/);
    assert.match(hostSource, /static bool ProbeRootPageReadySync\(string rootUrl\)/);
    assert.match(hostSource, /ProbeRootPageReadySync\("http:\/\/127\.0\.0\.1:3000\/"\)/);
    assert.match(hostSource, /hostSetupDownloadUrl = hasUpdate && !string\.IsNullOrEmpty\(setupAssetUrl\) \? setupAssetUrl : ""/);
    assert.match(hostSource, /CompareSemver\(latestHostVersion, "[^"]+"\) <= 0/);
    assert.match(preUpdateSource, /PlayOn-InnoSetup-PreUpdate\.log/);
    assert.match(startPs1, /Length -gt 1024/);
    const installHostPs1 = built.entries.find((entry) =>
      entry.name.endsWith('/Install-Windows-Host.ps1')
    )?.content;
    assert.ok(installHostPs1);
    assert.match(issSource, /UsePreviousTasks=yes/);
    assert.match(issSource, /Name: "desktopicon"/);
    assert.match(issSource, /Name: "startmenuicon"/);
    assert.match(issSource, /Name: "\{autodesktop\}\\PlayOn Host Admin"; .*Tasks: desktopicon/);
    assert.match(issSource, /Name: "\{group\}\\PlayOn Host Admin"; .*Tasks: startmenuicon/);
    assert.match(installHostPs1, /Read-Host "Creer un raccourci PlayOn Host Admin sur le Bureau/);
    assert.match(installHostPs1, /Read-Host "Creer un raccourci PlayOn Host Admin dans le menu Demarrer/);
  });
});

describe('Samsung Smart TV (Tizen) package', () => {
  it('generates valid Tizen Web App manifest, TV mode launcher, and installer script', () => {
    const built = buildPackageDetails({
      target: 'samsung-tv',
      serverUrl: 'https://tv.playon.example',
      lanUrl: 'http://192.168.1.25:3000',
      externalUrl: 'https://tv.playon.example',
      serverName: 'PlayOn',
    });

    const configXml = built.entries.find((e) => e.name.endsWith('/config.xml'))?.content;
    const indexHtml = built.entries.find((e) => e.name.endsWith('/index.html'))?.content;
    const installPs1 = built.entries.find((e) => e.name.endsWith('/Install-Samsung-TV.ps1'))?.content;

    assert.ok(configXml);
    assert.ok(indexHtml);
    assert.ok(installPs1);
    assert.match(configXml, /<tizen:profile name="tv"\/>/);
    assert.match(configXml, /<tizen:privilege name="http:\/\/tizen\.org\/privilege\/tv\.inputdevice"\/>/);
    assert.match(indexHtml, /https:\/\/tv\.playon\.example\/\?mode=tv/);
    assert.match(indexHtml, /http:\/\/192\.168\.1\.25:3000\/\?mode=tv/);
    assert.match(installPs1, /\$TizenExe package -t wgt/);
  });
});

describe('Amazon Fire TV Stick APK package', () => {
  it('configures PlayOnTvTheme, LAUNCHER intent, SSL/boot watchdogs, and avoids LAYER_TYPE_HARDWARE', () => {
    const built = buildPackageDetails({
      target: 'firestick',
      serverUrl: 'https://tv.playon.example',
      lanUrl: 'http://192.168.1.25:3000',
      externalUrl: 'https://tv.playon.example',
      serverName: 'PlayOn',
    });

    const manifest = built.entries.find((e) => e.name.endsWith('/AndroidManifest.xml'))?.content;
    const styles = built.entries.find((e) => e.name.endsWith('/res/values/styles.xml'))?.content;
    const colors = built.entries.find((e) => e.name.endsWith('/res/values/colors.xml'))?.content;
    const tvBanner = built.entries.find((e) => e.name.endsWith('/res/drawable/tv_banner.xml'))?.content;
    const adaptiveIcon = built.entries.find((e) => e.name.endsWith('/res/mipmap-anydpi-v26/ic_launcher.xml'))?.content;
    const activity = built.entries.find((e) => e.name.endsWith('/TvMainActivity.kt'))?.content;

    assert.ok(manifest);
    assert.ok(styles);
    assert.ok(colors);
    assert.ok(tvBanner);
    assert.ok(adaptiveIcon);
    assert.ok(activity);
    assert.match(manifest, /android:theme="@style\/PlayOnTvTheme"/);
    assert.match(manifest, /android:icon="@mipmap\/ic_launcher"/);
    assert.match(manifest, /android:banner="@drawable\/tv_banner"/);
    assert.match(manifest, /android\.intent\.category\.LAUNCHER/);
    assert.match(manifest, /android\.intent\.category\.LEANBACK_LAUNCHER/);
    assert.match(styles, /name="PlayOnTvTheme"/);
    assert.match(styles, /#000000/);
    assert.match(colors, /<color name="ic_launcher_background">#000000<\/color>/);
    assert.match(tvBanner, /#000000/);
    assert.doesNotMatch(tvBanner, /#12161F/);
    assert.match(adaptiveIcon, /<adaptive-icon/);
    assert.doesNotMatch(activity, /LAYER_TYPE_HARDWARE/);
    assert.match(activity, /onReceivedSslError/);
    assert.match(activity, /verifyWebAppBooted/);
    assert.match(activity, /buildTvLoadingView/);
    assert.match(activity, /override fun getDefaultVideoPoster\(\): Bitmap\?/);
  });
});

describe('Android native video playback package', () => {
  it('bundles ExoPlayer and validates native playback stream URLs', () => {
    const built = buildPackageDetails({
      target: 'android-apk',
      serverUrl: 'https://playon.example',
      lanUrl: 'http://192.168.1.25:3000',
      externalUrl: 'https://playon.example',
      serverName: 'PlayOn',
    });

    const gradle = built.entries.find((entry) => entry.name.endsWith('/app/build.gradle.kts'))?.content;
    const activity = built.entries.find((entry) => entry.name.endsWith('/MainActivity.kt'))?.content;

    assert.ok(gradle);
    assert.ok(activity);
    assert.match(gradle, /androidx\.media3:media3-exoplayer:1\.8\.0/);
    assert.match(gradle, /androidx\.media3:media3-exoplayer-hls:1\.8\.0/);
    assert.match(gradle, /androidx\.media3:media3-ui:1\.8\.0/);
    assert.match(activity, /fun playWithExoPlayer\(/);
    assert.match(activity, /fun pauseExoPlayer\(/);
    assert.match(activity, /fun resumeExoPlayer\(/);
    assert.match(activity, /fun seekExoPlayer\(/);
    assert.match(activity, /MimeTypes\.APPLICATION_M3U8/);
    assert.match(activity, /isTrustedMediaStreamUrl\(url\)/);
    assert.match(activity, /ExoPlayer\.Builder\(this\)\.build\(\)/);
    assert.match(activity, /setReadTimeoutMs\(45_000\)/);
    assert.match(activity, /setAllowCrossProtocolRedirects\(true\)/);
    assert.match(activity, /if \(startPositionMs > 0L\)/);
    assert.match(activity, /import android\.graphics\.Bitmap/);
    assert.match(activity, /override fun getDefaultVideoPoster\(\): Bitmap\?/);
    assert.match(activity, /scheduleNativePlayerStartupTimeout\(\)/);
    assert.match(activity, /postDelayed\(nativePlayerStartupTimeoutRunnable, 45000L\)/);
    assert.match(activity, /if \(player\.playWhenReady && !player\.isPlaying\) \{\s*stopNativeExoPlayer\("error"\)/);
    assert.match(activity, /PlayerView\(this\)/);
    assert.match(activity, /playon-exoplayer-event/);
  });
});



