# PlayOn v1.1.153 — Détails de la mise à jour & Guide d'installation

## Détails de la mise à jour (v1.1.153)
### Démarrage plus rapide & interface progressive
- **Chargement à la demande sur Windows, mobile et TV** : le lecteur vidéo, la diffusion, l’administration, les détails média et les téléchargements sont chargés seulement à leur ouverture, avec un indicateur visuel accessible. Le bundle JavaScript initial a été réduit d’environ 34 % (de 1 033 à 679 Ko, avant gzip).

### Compatibilité Apple (macOS/iPadOS), historique par compte & lecteur optimisé (v1.1.153)
- **Lecture fiable sur MacBook, iPad et iPhone** : amélioration de la détection iPadOS/Safari WebKit, démarrage HLS accéléré et prévention des faux messages d’erreur de compatibilité lors du lancement ou des micro-coupures.
- **Historique de lecture isolé par compte** : chaque utilisateur conserve désormais strictement son propre historique, sa progression et sa liste sans mélange entre comptes.
- **Bouton quitter (`X`) discret en lecture** : le bouton `X` en haut de l’écran disparaît automatiquement après 10 secondes de lecture et réapparaît d’un simple toucher/clic sur l’écran.
- **Icône de mise à jour lumineuse & tableau Admin épuré** : nouvelle icône de mise à jour orange animée pour repérer immédiatement les nouvelles versions, et interface Admin allégée.

### Mini-lecteur flottant, lecture optimisée & préférences synchronisées
- **Mini-lecteur flottant sur Mobile, Tablette & Windows** : sur mobile/tablette, maintenez le doigt au centre pour déplacer la fenêtre et sur n’importe quel coin pour ajuster sa taille (avec prise en charge du Picture-in-Picture natif Android/iOS) ; sur Windows, maintenez le clic souris dans la fenêtre pour la déplacer et sur n’importe quel coin pour la redimensionner.
- **Déplacement fluide & fenêtre PiP hors de PlayOn** : le déplacement du mini-lecteur est limité aux mises à jour visuelles nécessaires pour éviter de perturber la vidéo ; le Picture-in-Picture système peut rester au-dessus des autres applications et se déplacer sur l’écran. Android/Fire TV l’ouvrent aussi automatiquement lorsque l’utilisateur quitte PlayOn pendant une vidéo, si l’appareil prend en charge le PiP.
- **Arrêt réel en pause/stop & lecture Originale stabilisée** : la lecture ne continue plus en arrière-plan après Pause/Stop, les pauses/écrans noirs en qualité Originale sont corrigés, et la barre de progression est synchronisée avec la position réelle.
- **Jaquettes ultra-rapides & réglages lecteur synchronisés** : affichage accéléré des couvertures/jaquettes sur tout le catalogue et synchronisation automatique des choix utilisateur (qualité vidéo, piste audio, sous-titres, volume) entre sessions et appareils.

### Statut « Vu » (crochet) & liste « À visionner prochainement » (+)
- **Marquage Vu automatique & manuel** : un film ou épisode atteint au générique est automatiquement marqué Vu avec un crochet dans le coin de sa jaquette ; possibilité de cocher/décocher Vu manuellement à tout moment.
- **Liste « À visionner prochainement »** : un clic sur le bouton `+` dans le coin d’une jaquette ajoute le film ou la série à votre liste ; dès que le contenu est terminé, il est automatiquement retiré de la liste et marqué Vu.

### Administration, Transcodage, HTTPS automatique & Mises à jour multi-plateformes
- **Limites de débit transcodage (Admin → Transcodage)** : options à choix multiple appliquées à l’ensemble des comptes utilisateurs pour limiter les visionnements à haut débit.
- **StreamBridge réservé aux administrateurs (`Admin → Apps`)** : la section StreamBridge a été retirée de l’onglet public **Apps** et déplacée dans le sous-onglet **Apps** de la console **Admin** afin que seuls les administrateurs y aient accès.
- **Invitations simplifiées** : génération et gestion des codes d’invitation uniques intégrées directement dans la fenêtre *Inviter ou créer un compte relié au serveur* (suppression de l’onglet séparé *Invitations*).
- **Mise à jour Host Windows à la demande & HTTPS auto-configuré** : l’installation d’une mise à jour nécessite une action explicite; l’autodémarrage du Host est désactivé par défaut. L’adresse HTTPS est affichée en priorité et le lien serveur est pré-configuré après installation.
- **Interface Android actualisée par OTA** : après validation que le serveur connecté exécute la même version, l’application peut télécharger et appliquer le bundle Web vérifié par SHA-256 sans réinstaller l’APK.
- **Application Web / Internet (PWA)** : les vérifications et installations de mises à jour sont lancées manuellement depuis l’écran « Mises à jour ».

### Historique technique des modifications
- ci: update macOS release workflow runner and DNS setup
- chore: remove unused environment variables from template
- perf: optimize polling intervals and add document visibility checks

> **Note Android / Google Play Protect :** comme l’APK est distribué directement hors Google Play Store, si Android affiche un avertissement standard pour application hors Play Store lors de l’installation manuelle, touchez **« Installer quand même »**.
>
> **Aucune perte de données :** la mise à jour conserve automatiquement vos dossiers indexés, jaquettes, comptes clients, profils foyer et historiques de lecture.

---

## Fichiers disponibles dans cette version
- **PC Serveur Hôte (Windows)** : `PlayOn-Host-Admin-Setup-1.1.153.exe`
- **Lecteur PC Client (Windows)** : `PlayOn-Player-Setup-1.1.153.exe`
- **Apple iMac & MacBook (macOS Universal)** : `PlayOn-v1.1.153-macOS-Player.dmg`
- **Smartphone & Tablette Android** : `PlayOn-v1.1.153-Android-Mobile.apk`
- **Bundle interface Android OTA** : `playon-web-bundle.zip` (proposé uniquement lorsque le serveur connecté est à la même version)
- **Amazon Fire TV Stick / Android TV / Google TV** : `PlayOn-v1.1.153-FireStick-TV.apk`
- **Apple iPhone & iPad (iOS / iPadOS)** : Profil `.mobileconfig` en 1 clic & Safari PWA depuis votre serveur PlayOn

---

## Comment installer les applications selon votre appareil

### 1. PC Windows Principal — Serveur Hôte (`PlayOn-Host-Admin-Setup-1.1.153.exe`)
*À installer uniquement sur le PC qui stocke vos films, séries et musiques.*
1. Téléchargez et lancez `PlayOn-Host-Admin-Setup-1.1.153.exe` (si Windows SmartScreen s'affiche, cliquez sur **Informations complémentaires → Exécuter quand même**).
2. Suivez l'assistant d'installation : Node.js et FFmpeg sont inclus automatiquement.
3. Ouvrez **PlayOn Host Admin**, créez votre compte **Hôte Admin**, puis ajoutez vos dossiers médias dans **Admin → Dossiers**.
4. Pour partager hors de chez vous sans VPN, activez le **Tunnel HTTPS automatique** dans **Admin → Gestion des utilisateurs & Tunnel**.

### 2. PC Windows Distant — Lecteur Client (`PlayOn-Player-Setup-1.1.153.exe`)
*Pour regarder vos médias sur un autre ordinateur Windows à la maison ou à distance.*
1. Téléchargez et exécutez `PlayOn-Player-Setup-1.1.153.exe`.
2. Lancez **PlayOn Player** depuis le menu Démarrer ou le raccourci bureau.
3. Saisissez l'adresse du serveur Hôte (`http://IP-LOCALE:3000` sur le Wi-Fi/LAN, ou l'URL `https://...` à distance).
4. Connectez-vous avec votre identifiant client et mot de passe.

### 3. Apple iMac & MacBook (`PlayOn-v1.1.153-macOS-Player.dmg`)
*Application native macOS Universal (Apple Silicon M1–M4 & Intel) avec AirPlay et plein écran.*
1. Téléchargez et ouvrez `PlayOn-v1.1.153-macOS-Player.dmg`.
2. Glissez **PlayOn Player** dans votre dossier **Applications**.
3. Au premier lancement uniquement, faites **clic droit → Ouvrir** (ou **Réglages Système → Confidentialité et sécurité → Ouvrir quand même**).
4. Saisissez l'adresse LAN ou HTTPS du serveur PlayOn puis connectez-vous avec votre compte client.

### 4. Smartphone & Tablette Android (`PlayOn-v1.1.153-Android-Mobile.apk`)
1. Téléchargez `PlayOn-v1.1.153-Android-Mobile.apk` directement depuis votre téléphone Android.
2. Ouvrez le fichier `.apk` téléchargé et autorisez **Installer des applications inconnues** pour votre navigateur si Android le demande.
3. Validez l'installation puis ouvrez **PlayOn**.
4. Entrez l'adresse du serveur (LAN ou HTTPS externe) puis connectez-vous avec votre compte client.
5. Si le serveur et l’interface de la release sont compatibles, PlayOn propose leur mise à jour OTA dans l’application. Les changements natifs Android nécessitent toujours une nouvelle APK.

### 5. Apple iPhone & iPad (iOS / iPadOS · Profil `.mobileconfig` & Safari PWA)
*Note importante : utilisez obligatoirement **Safari** sur votre iPhone ou iPad (Apple bloque l'installation des profils dans Chrome, Edge ou Firefox sur iOS).*

**Option A — Profil Apple pré-configuré (`.mobileconfig`) — Sans App Store ni câble :**
*Ce profil installe une icône PlayOn en plein écran sur votre écran d'accueil, déjà configurée avec l'adresse exacte de votre serveur.*
1. Ouvrez **Safari** sur votre iPhone ou iPad et accédez à votre serveur PlayOn (`http://IP-DU-SERVEUR:3000` sur le Wi-Fi de la maison, ou votre URL `https://...` à distance).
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

### 6. Amazon Fire TV Stick / Android TV / Google TV (`PlayOn-v1.1.153-FireStick-TV.apk`)
**Option A — Installation directe sur la TV (via Downloader) :**
1. Sur Fire TV, ouvrez **Paramètres → Ma Fire TV → Options pour les développeurs** et activez **Applications de sources inconnues** (ou pour **Downloader**).
2. Installez l'app gratuite **Downloader** depuis l'Appstore Amazon (ou Google Play sur Android TV).
3. Saisissez le lien direct vers `PlayOn-v1.1.153-FireStick-TV.apk`, téléchargez puis cliquez sur **Installer**.
4. Ouvrez PlayOn TV : saisissez l'adresse du serveur ou couplez votre écran avec le code à 6 chiffres.

**Option B — Sans installation (navigateur TV) :**
- Ouvrez **Amazon Silk** (Fire TV) ou votre navigateur TV et allez simplement sur `http://IP-DU-SERVEUR:3000/?mode=tv`.

### 7. Chromecast / Google Cast
- Aucune application à installer sur le Chromecast : ouvrez PlayOn sur Chrome, Edge ou Android Mobile, cliquez sur l'icône **Cast / TV** et sélectionnez votre téléviseur.
