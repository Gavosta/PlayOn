import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { build as esbuild } from 'esbuild';
import { buildPackageDetails, RELEASE_VERSION } from '../server/packages.ts';
import type { ClientTarget } from '../src/types/media.ts';

function collectChangelogBullets(currentVersion: string): string[] {
  try {
    const tagsRaw = execSync('git tag -l "v*" --sort=-v:refname', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const tags = tagsRaw
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean);
    const currentTag = `v${currentVersion}`;
    const prevTag = tags.find((t) => t !== currentTag);
    const range = prevTag ? `${prevTag}..HEAD` : '-n 15';
    const logCmd = prevTag
      ? `git log ${range} --pretty=format:"%s"`
      : 'git log -n 15 --pretty=format:"%s"';
    const logRaw = execSync(logCmd, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const lines = logRaw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(
        (l) =>
          Boolean(l) &&
          !/^chore\(release\):/i.test(l) &&
          !/\[skip ci\]/i.test(l) &&
          !/^Merge /i.test(l)
      );
    return Array.from(new Set(lines)).slice(0, 20);
  } catch {
    return [];
  }
}

const ROOT_DIR = process.cwd();
const RELEASES_DIR = path.resolve(ROOT_DIR, 'releases', `v${RELEASE_VERSION}`);
const EXTRACT_DIR = path.resolve(ROOT_DIR, 'build', 'release-sources');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const shouldExtractSources = process.argv.includes('--extract-sources');
const writeZips = process.argv.includes('--with-zips') && !process.argv.includes('--no-zips');

if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  fs.writeFileSync(
    path.join(DIST_DIR, 'web-version.json'),
    `${JSON.stringify({ version: `v${RELEASE_VERSION}` })}\n`,
    'utf8'
  );
}

const SOURCE_TARGETS: ClientTarget[] = [
  'windows-server',
  'windows',
  'apple-macos',
  'apple-ios',
  'android-apk',
  'firestick',
];

fs.mkdirSync(RELEASES_DIR, { recursive: true });
if (shouldExtractSources) {
  fs.mkdirSync(EXTRACT_DIR, { recursive: true });
}

// Clean up legacy .zip archives from the releases directory unless --with-zips is explicitly set
if (!writeZips) {
  for (const existing of fs.readdirSync(RELEASES_DIR)) {
    if (existing.toLowerCase().endsWith('.zip')) {
      fs.unlinkSync(path.join(RELEASES_DIR, existing));
    }
  }
}

for (const target of SOURCE_TARGETS) {
  const pkg = buildPackageDetails({
    target,
    serverUrl: 'http://localhost:3000',
    lanUrl: 'http://localhost:3000',
    externalUrl: '',
    serverName: 'PlayOn',
    hostFolders: [],
  });

  if (writeZips) {
    fs.writeFileSync(path.join(RELEASES_DIR, pkg.filename), pkg.buffer);
  }

  if (shouldExtractSources) {
    const targetExtractRoot = path.join(EXTRACT_DIR, target);
    fs.mkdirSync(targetExtractRoot, { recursive: true });
    for (const entry of pkg.entries) {
      // Strip the top-level rootFolder prefix so gradlew / iscc run directly inside targetExtractRoot
      const rel = entry.name.startsWith(`${pkg.rootFolder}/`)
        ? entry.name.slice(pkg.rootFolder.length + 1)
        : entry.name;
      const outPath = path.resolve(targetExtractRoot, rel);
      if (!outPath.startsWith(targetExtractRoot + path.sep)) continue;
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, entry.content, 'utf8');
    }

    const publicDir = path.resolve(ROOT_DIR, 'public');
    const faviconSrc = path.join(publicDir, 'favicon.ico');
    const appIconSrc = path.join(publicDir, 'pwa-512x512.png');
    const tvBannerSrc = path.join(publicDir, 'playon-tv-banner.png');

    if ((target === 'windows-server' || target === 'windows') && fs.existsSync(faviconSrc)) {
      fs.copyFileSync(faviconSrc, path.join(targetExtractRoot, 'playon.ico'));
    }

    if (target === 'windows-server') {
      await esbuild({
        entryPoints: [path.resolve(ROOT_DIR, 'server.ts')],
        bundle: true,
        platform: 'node',
        format: 'esm',
        external: ['vite'],
        banner: {
          js: 'import { createRequire } from "module"; const require = createRequire(import.meta.url);',
        },
        outfile: path.join(targetExtractRoot, 'server.mjs'),
      });
    }

    if (target === 'android-apk') {
      if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
        throw new Error('dist/index.html is required to package the Android OTA interface.');
      }
      const webAssetsDir = path.join(
        targetExtractRoot,
        'app',
        'src',
        'main',
        'assets',
        'playon-web'
      );
      fs.mkdirSync(webAssetsDir, { recursive: true });
      fs.cpSync(DIST_DIR, webAssetsDir, { recursive: true, force: true });
    }

    if (target === 'apple-macos' && fs.existsSync(appIconSrc)) {
      fs.copyFileSync(appIconSrc, path.join(targetExtractRoot, 'app-icon.png'));
    }

    const appIcon192Src = path.join(publicDir, 'pwa-192x192.png');
    const appIconMaskableSrc = path.join(publicDir, 'pwa-maskable-512x512.png');

    if ((target === 'android-apk' || target === 'firestick') && fs.existsSync(appIconSrc)) {
      const resDir = path.join(targetExtractRoot, 'app', 'src', 'main', 'res');
      const nodpiDir = path.join(resDir, 'drawable-nodpi');
      const mipmapXxxhdpiDir = path.join(resDir, 'mipmap-xxxhdpi');
      const mipmapXxhdpiDir = path.join(resDir, 'mipmap-xxhdpi');
      const mipmapXhdpiDir = path.join(resDir, 'mipmap-xhdpi');
      const mipmapHdpiDir = path.join(resDir, 'mipmap-hdpi');
      fs.mkdirSync(nodpiDir, { recursive: true });
      fs.mkdirSync(mipmapXxxhdpiDir, { recursive: true });
      fs.mkdirSync(mipmapXxhdpiDir, { recursive: true });
      fs.mkdirSync(mipmapXhdpiDir, { recursive: true });
      fs.mkdirSync(mipmapHdpiDir, { recursive: true });

      const foregroundIcon =
        target === 'firestick' && fs.existsSync(appIconMaskableSrc)
          ? appIconMaskableSrc
          : appIconSrc;
      fs.copyFileSync(foregroundIcon, path.join(nodpiDir, 'ic_launcher_foreground.png'));
      fs.copyFileSync(appIconSrc, path.join(mipmapXxxhdpiDir, 'ic_launcher.png'));
      fs.copyFileSync(appIconSrc, path.join(mipmapXxxhdpiDir, 'ic_launcher_round.png'));

      const icon192 = fs.existsSync(appIcon192Src) ? appIcon192Src : appIconSrc;
      fs.copyFileSync(icon192, path.join(mipmapXxhdpiDir, 'ic_launcher.png'));
      fs.copyFileSync(icon192, path.join(mipmapXxhdpiDir, 'ic_launcher_round.png'));
      fs.copyFileSync(icon192, path.join(mipmapXhdpiDir, 'ic_launcher.png'));
      fs.copyFileSync(icon192, path.join(mipmapXhdpiDir, 'ic_launcher_round.png'));
      fs.copyFileSync(icon192, path.join(mipmapHdpiDir, 'ic_launcher.png'));
      fs.copyFileSync(icon192, path.join(mipmapHdpiDir, 'ic_launcher_round.png'));

      const xmlIcon = path.join(resDir, 'drawable', 'ic_launcher_foreground.xml');
      if (fs.existsSync(xmlIcon)) fs.unlinkSync(xmlIcon);

      const legacyAnydpiIcon = path.join(resDir, 'mipmap-anydpi', 'ic_launcher.xml');
      const legacyAnydpiRoundIcon = path.join(resDir, 'mipmap-anydpi', 'ic_launcher_round.xml');
      if (fs.existsSync(legacyAnydpiIcon)) fs.unlinkSync(legacyAnydpiIcon);
      if (fs.existsSync(legacyAnydpiRoundIcon)) fs.unlinkSync(legacyAnydpiRoundIcon);
    }

    if (target === 'firestick' && fs.existsSync(tvBannerSrc)) {
      const nodpiDir = path.join(targetExtractRoot, 'app', 'src', 'main', 'res', 'drawable-nodpi');
      const xhdpiDir = path.join(targetExtractRoot, 'app', 'src', 'main', 'res', 'drawable-xhdpi');
      fs.mkdirSync(nodpiDir, { recursive: true });
      fs.mkdirSync(xhdpiDir, { recursive: true });
      fs.copyFileSync(tvBannerSrc, path.join(nodpiDir, 'tv_banner.png'));
      fs.copyFileSync(tvBannerSrc, path.join(xhdpiDir, 'tv_banner.png'));
      const xmlBanner = path.join(
        targetExtractRoot,
        'app',
        'src',
        'main',
        'res',
        'drawable',
        'tv_banner.xml'
      );
      if (fs.existsSync(xmlBanner)) fs.unlinkSync(xmlBanner);
    }
  }
}

const changelogBullets = collectChangelogBullets(RELEASE_VERSION);
const detailedHighlights = [
  '### Démarrage plus rapide & interface progressive',
  '- **Chargement à la demande sur Windows, mobile et TV** : le lecteur vidéo, la diffusion, l’administration, les détails média et les téléchargements sont chargés seulement à leur ouverture, avec un indicateur visuel accessible. Le bundle JavaScript initial a été réduit d’environ 34 % (de 1 033 à 679 Ko, avant gzip).',
  '',
  '### Compatibilité Apple (macOS/iPadOS), historique par compte & lecteur optimisé (v' + RELEASE_VERSION + ')',
  '- **Lecture fiable sur MacBook, iPad et iPhone** : amélioration de la détection iPadOS/Safari WebKit, démarrage HLS accéléré et prévention des faux messages d’erreur de compatibilité lors du lancement ou des micro-coupures.',
  '- **Historique de lecture isolé par compte** : chaque utilisateur conserve désormais strictement son propre historique, sa progression et sa liste sans mélange entre comptes.',
  '- **Bouton quitter (`X`) discret en lecture** : le bouton `X` en haut de l’écran disparaît automatiquement après 10 secondes de lecture et réapparaît d’un simple toucher/clic sur l’écran.',
  '- **Icône de mise à jour lumineuse & tableau Admin épuré** : nouvelle icône de mise à jour orange animée pour repérer immédiatement les nouvelles versions, et interface Admin allégée.',
  '',
  '### Mini-lecteur flottant, lecture optimisée & préférences synchronisées',
  '- **Mini-lecteur flottant sur Mobile, Tablette & Windows** : sur mobile/tablette, maintenez le doigt au centre pour déplacer la fenêtre et sur n’importe quel coin pour ajuster sa taille (avec prise en charge du Picture-in-Picture natif Android/iOS) ; sur Windows, maintenez le clic souris dans la fenêtre pour la déplacer et sur n’importe quel coin pour la redimensionner.',
  '- **Déplacement fluide & fenêtre PiP hors de PlayOn** : le déplacement du mini-lecteur est limité aux mises à jour visuelles nécessaires pour éviter de perturber la vidéo ; le Picture-in-Picture système peut rester au-dessus des autres applications et se déplacer sur l’écran. Android/Fire TV l’ouvrent aussi automatiquement lorsque l’utilisateur quitte PlayOn pendant une vidéo, si l’appareil prend en charge le PiP.',
  '- **Arrêt réel en pause/stop & lecture Originale stabilisée** : la lecture ne continue plus en arrière-plan après Pause/Stop, les pauses/écrans noirs en qualité Originale sont corrigés, et la barre de progression est synchronisée avec la position réelle.',
  '- **Jaquettes ultra-rapides & réglages lecteur synchronisés** : affichage accéléré des couvertures/jaquettes sur tout le catalogue et synchronisation automatique des choix utilisateur (qualité vidéo, piste audio, sous-titres, volume) entre sessions et appareils.',
  '',
  '### Statut « Vu » (crochet) & liste « À visionner prochainement » (+)',
  '- **Marquage Vu automatique & manuel** : un film ou épisode atteint au générique est automatiquement marqué Vu avec un crochet dans le coin de sa jaquette ; possibilité de cocher/décocher Vu manuellement à tout moment.',
  '- **Liste « À visionner prochainement »** : un clic sur le bouton `+` dans le coin d’une jaquette ajoute le film ou la série à votre liste ; dès que le contenu est terminé, il est automatiquement retiré de la liste et marqué Vu.',
  '',
  '### Administration, Transcodage, HTTPS automatique & Mises à jour multi-plateformes',
  '- **Limites de débit transcodage (Admin → Transcodage)** : options à choix multiple appliquées à l’ensemble des comptes utilisateurs pour limiter les visionnements à haut débit.',
  '- **StreamBridge réservé aux administrateurs (`Admin → Apps`)** : la section StreamBridge a été retirée de l’onglet public **Apps** et déplacée dans le sous-onglet **Apps** de la console **Admin** afin que seuls les administrateurs y aient accès.',
  '- **Invitations simplifiées** : génération et gestion des codes d’invitation uniques intégrées directement dans la fenêtre *Inviter ou créer un compte relié au serveur* (suppression de l’onglet séparé *Invitations*).',
  '- **Mise à jour Host Windows à la demande & HTTPS auto-configuré** : l’installation d’une mise à jour nécessite une action explicite; l’autodémarrage du Host est désactivé par défaut. L’adresse HTTPS est affichée en priorité et le lien serveur est pré-configuré après installation.',
  '- **Interface Android actualisée par OTA** : après validation que le serveur connecté exécute la même version, l’application peut télécharger et appliquer le bundle Web vérifié par SHA-256 sans réinstaller l’APK.',
  '- **Application Web / Internet (PWA)** : les vérifications et installations de mises à jour sont lancées manuellement depuis l’écran « Mises à jour ».',
];

const gitHistorySection =
  changelogBullets.length > 0
    ? [
        '',
        '### Historique technique des modifications',
        ...changelogBullets.map((line) => `- ${line}`),
      ]
    : [];

const changelogSection = [...detailedHighlights, ...gitHistorySection].join('\n');

const releaseNotes = `# PlayOn v${RELEASE_VERSION} — Détails de la mise à jour & Guide d'installation

## Détails de la mise à jour (v${RELEASE_VERSION})
${changelogSection}

> **Note Android / Google Play Protect :** comme l’APK est distribué directement hors Google Play Store, si Android affiche un avertissement standard pour application hors Play Store lors de l’installation manuelle, touchez **« Installer quand même »**.
>
> **Aucune perte de données :** la mise à jour conserve automatiquement vos dossiers indexés, jaquettes, comptes clients, profils foyer et historiques de lecture.

---

## Fichiers disponibles dans cette version
- **PC Serveur Hôte (Windows)** : \`PlayOn-Host-Admin-Setup-${RELEASE_VERSION}.exe\`
- **Lecteur PC Client (Windows)** : \`PlayOn-Player-Setup-${RELEASE_VERSION}.exe\`
- **Apple iMac & MacBook (macOS Universal)** : \`PlayOn-v${RELEASE_VERSION}-macOS-Player.dmg\`
- **Smartphone & Tablette Android** : \`PlayOn-v${RELEASE_VERSION}-Android-Mobile.apk\`
- **Bundle interface Android OTA** : \`playon-web-bundle.zip\` (proposé uniquement lorsque le serveur connecté est à la même version)
- **Amazon Fire TV Stick / Android TV / Google TV** : \`PlayOn-v${RELEASE_VERSION}-FireStick-TV.apk\`
- **Apple iPhone & iPad (iOS / iPadOS)** : Profil \`.mobileconfig\` en 1 clic & Safari PWA depuis votre serveur PlayOn

---

## Comment installer les applications selon votre appareil

### 1. PC Windows Principal — Serveur Hôte (\`PlayOn-Host-Admin-Setup-${RELEASE_VERSION}.exe\`)
*À installer uniquement sur le PC qui stocke vos films, séries et musiques.*
1. Téléchargez et lancez \`PlayOn-Host-Admin-Setup-${RELEASE_VERSION}.exe\` (si Windows SmartScreen s'affiche, cliquez sur **Informations complémentaires → Exécuter quand même**).
2. Suivez l'assistant d'installation : Node.js et FFmpeg sont inclus automatiquement.
3. Ouvrez **PlayOn Host Admin**, créez votre compte **Hôte Admin**, puis ajoutez vos dossiers médias dans **Admin → Dossiers**.
4. Pour partager hors de chez vous sans VPN, activez le **Tunnel HTTPS automatique** dans **Admin → Gestion des utilisateurs & Tunnel**.

### 2. PC Windows Distant — Lecteur Client (\`PlayOn-Player-Setup-${RELEASE_VERSION}.exe\`)
*Pour regarder vos médias sur un autre ordinateur Windows à la maison ou à distance.*
1. Téléchargez et exécutez \`PlayOn-Player-Setup-${RELEASE_VERSION}.exe\`.
2. Lancez **PlayOn Player** depuis le menu Démarrer ou le raccourci bureau.
3. Saisissez l'adresse du serveur Hôte (\`http://IP-LOCALE:3000\` sur le Wi-Fi/LAN, ou l'URL \`https://...\` à distance).
4. Connectez-vous avec votre identifiant client et mot de passe.

### 3. Apple iMac & MacBook (\`PlayOn-v${RELEASE_VERSION}-macOS-Player.dmg\`)
*Application native macOS Universal (Apple Silicon M1–M4 & Intel) avec AirPlay et plein écran.*
1. Téléchargez et ouvrez \`PlayOn-v${RELEASE_VERSION}-macOS-Player.dmg\`.
2. Glissez **PlayOn Player** dans votre dossier **Applications**.
3. Au premier lancement uniquement, faites **clic droit → Ouvrir** (ou **Réglages Système → Confidentialité et sécurité → Ouvrir quand même**).
4. Saisissez l'adresse LAN ou HTTPS du serveur PlayOn puis connectez-vous avec votre compte client.

### 4. Smartphone & Tablette Android (\`PlayOn-v${RELEASE_VERSION}-Android-Mobile.apk\`)
1. Téléchargez \`PlayOn-v${RELEASE_VERSION}-Android-Mobile.apk\` directement depuis votre téléphone Android.
2. Ouvrez le fichier \`.apk\` téléchargé et autorisez **Installer des applications inconnues** pour votre navigateur si Android le demande.
3. Validez l'installation puis ouvrez **PlayOn**.
4. Entrez l'adresse du serveur (LAN ou HTTPS externe) puis connectez-vous avec votre compte client.
5. Si le serveur et l’interface de la release sont compatibles, PlayOn propose leur mise à jour OTA dans l’application. Les changements natifs Android nécessitent toujours une nouvelle APK.

### 5. Apple iPhone & iPad (iOS / iPadOS · Profil \`.mobileconfig\` & Safari PWA)
*Note importante : utilisez obligatoirement **Safari** sur votre iPhone ou iPad (Apple bloque l'installation des profils dans Chrome, Edge ou Firefox sur iOS).*

**Option A — Profil Apple pré-configuré (\`.mobileconfig\`) — Sans App Store ni câble :**
*Ce profil installe une icône PlayOn en plein écran sur votre écran d'accueil, déjà configurée avec l'adresse exacte de votre serveur.*
1. Ouvrez **Safari** sur votre iPhone ou iPad et accédez à votre serveur PlayOn (\`http://IP-DU-SERVEUR:3000\` sur le Wi-Fi de la maison, ou votre URL \`https://...\` à distance).
2. Connectez-vous avec votre compte PlayOn, puis ouvrez l'onglet **Applications**.
3. Descendez jusqu'à la carte **Apple iPhone & iPad** et appuyez sur **Profil iOS (.mobileconfig)**.
4. Quand iOS affiche *« Ce site web tente de télécharger un profil de configuration »*, touchez **Autoriser**, puis **Fermer**.
5. Ouvrez l'application **Réglages** de votre iPhone/iPad, puis touchez **Profil téléchargé** tout en haut *(ou allez dans **Réglages → Général → VPN et gestion de l'appareil → PlayOn**)*.
6. Touchez **Installer** en haut à droite, entrez votre code d'accès iPhone/iPad si demandé, confirmez **Installer**, puis touchez **OK**.
7. Revenez sur l'écran d'accueil : l'icône **PlayOn** s'ouvre en plein écran directement sur votre serveur *(si l'adresse du serveur change plus tard, supprimez l'ancien profil dans **Réglages → Général → VPN et gestion de l'appareil** et re-téléchargez-le)*.

**Option B — Ajout rapide Safari (sans passer par Réglages) :**
1. Ouvrez **Safari** sur votre iPhone ou iPad et affichez la page PlayOn de votre serveur.
2. Appuyez sur le bouton **Partager** (carré avec une flèche vers le haut) dans la barre Safari.
3. Faites défiler vers le bas, sélectionnez **Sur l'écran d'accueil**, puis appuyez sur **Ajouter**.

### 6. Amazon Fire TV Stick / Android TV / Google TV (\`PlayOn-v${RELEASE_VERSION}-FireStick-TV.apk\`)
**Option A — Installation directe sur la TV (via Downloader) :**
1. Sur Fire TV, ouvrez **Paramètres → Ma Fire TV → Options pour les développeurs** et activez **Applications de sources inconnues** (ou pour **Downloader**).
2. Installez l'app gratuite **Downloader** depuis l'Appstore Amazon (ou Google Play sur Android TV).
3. Saisissez le lien direct vers \`PlayOn-v${RELEASE_VERSION}-FireStick-TV.apk\`, téléchargez puis cliquez sur **Installer**.
4. Ouvrez PlayOn TV : saisissez l'adresse du serveur ou couplez votre écran avec le code à 6 chiffres.

**Option B — Sans installation (navigateur TV) :**
- Ouvrez **Amazon Silk** (Fire TV) ou votre navigateur TV et allez simplement sur \`http://IP-DU-SERVEUR:3000/?mode=tv\`.

### 7. Chromecast / Google Cast
- Aucune application à installer sur le Chromecast : ouvrez PlayOn sur Chrome, Edge ou Android Mobile, cliquez sur l'icône **Cast / TV** et sélectionnez votre téléviseur.
`;

fs.writeFileSync(path.join(RELEASES_DIR, 'RELEASE-NOTES.md'), releaseNotes, 'utf8');

if (!writeZips) {
  const placeholderSums = [
    '# Les empreintes SHA-256 finales sont calculées automatiquement lors de la publication GitHub Actions des installateurs .exe, .dmg et .apk.',
  ];
  fs.writeFileSync(path.join(RELEASES_DIR, 'SHA256SUMS.txt'), `${placeholderSums.join('\n')}\n`, 'utf8');
}

console.log(`Prepared clean release notes & sources (no .zip) in ${RELEASES_DIR}`);
