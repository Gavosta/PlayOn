import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Gamepad2,
  Laptop,
  Smartphone,
  Tv,
  X,
} from 'lucide-react';
import type {
  ClientTarget,
  NetworkStatus,
  ReleaseArtifactInfo,
} from '../types/media';
import { getPlayOnServerOrigin } from '../utils/clientVersion';
import { PWAInstallButton } from './PWAInstallButton';
import { ServerConnectionQrPanel } from './QrCodeTools';

interface DownloadsViewProps {
  network: NetworkStatus | null;
  isAdmin?: boolean;
  authToken?: string | null;
}

interface AppInstallSpec {
  target: ClientTarget;
  title: string;
  badge: string;
  platformMeta: string;
  installerName: string;
  summary: string;
  details: string[];
  commandHint: string;
  icon: typeof Laptop;
}

const CLIENT_APP_SPECS: AppInstallSpec[] = [
  {
    target: 'windows',
    title: 'Windows Player',
    badge: 'PC Client Distant',
    platformMeta: 'Windows 10 / 11 · Setup .exe (Client uniquement)',
    installerName: 'PlayOn-Player-Setup.exe',
    summary:
      'Lecteur Windows léger pour un autre PC distant (sans serveur) via HTTPS sécurisé avec vos profils famille.',
    details: [
      'À installer sur vos PC clients distants (/?mode=client) — pour le PC serveur utilisez PlayOn Host Admin',
      'Reprise de lecture, coffre hors-ligne chiffré et mises à jour manuelles',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Windows-Client.ps1',
    icon: Laptop,
  },
  {
    target: 'android-apk',
    title: 'Android Mobile',
    badge: 'Smartphone & Tablette',
    platformMeta: 'Android 7.0 – 15 · APK signé',
    installerName: 'PlayOn-Android-Mobile.apk',
    summary:
      'Application mobile Android prête à installer (ou PWA en 1 clic sur Chrome Android) avec connexion LAN/HTTPS automatique.',
    details: [
      'Carrousels Films, Séries, Musique et téléchargement hors-ligne chiffré',
      'Bascule automatique entre réseau local Wi-Fi et tunnel HTTPS distant',
    ],
    commandHint: 'adb install -r PlayOn-Android-Mobile.apk',
    icon: Smartphone,
  },
  {
    target: 'firestick',
    title: 'Fire TV & Android TV',
    badge: 'Télévision',
    platformMeta: 'Fire OS 6–8 · Android / Google TV · APK',
    installerName: '/firestick.apk (PlayOn-FireStick-TV.apk)',
    summary:
      'Interface TV 10 pieds pilotable à la télécommande (D-pad, Play/Pause, Avance rapide) avec bannière Leanback.',
    details: [
      'Compatible Fire TV Stick Lite, 4K, 4K Max, Cube, Android TV et Google TV',
      'Sans PC (Downloader) : débloquez Options développeur (7 clics sur À propos), autorisez Downloader puis entrez l’URL complète …/firestick.apk',
      'Depuis Windows (Wi-Fi) : activez Débogage ADB sur la TV puis lancez Install-Firestick-Windows.ps1',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Firestick-Windows.ps1',
    icon: Tv,
  },
  {
    target: 'xbox',
    title: 'Xbox Series S / X',
    badge: 'Console & Manette Xbox',
    platformMeta: 'Xbox Series S / X · .msix (Dev Mode) ou Edge Xbox',
    installerName: '/xbox.msix (PlayOn-Xbox-Series.msix)',
    summary:
      'Installez PlayOn style APK sur Xbox (.msix via Mode Développeur) ou lancez /?mode=tv sur Microsoft Edge Xbox avec manette Xbox complète.',
    details: [
      'Manette Xbox : D-pad / Stick gauche (navigation), A (ouvrir / pause), B (retour), X (Lecture/Pause), Y (Recherche), LB/RB (-15s/+15s), LT/RT (précédent/suivant)',
      'Sideload .msix (style APK) : activez Xbox Dev Mode puis envoyez PlayOn-Xbox-Series.msix sur https://IP_XBOX:11443 (Portail Xbox)',
      'Sans Mode Développeur : ouvrez simplement Microsoft Edge sur Xbox vers l’adresse /?mode=tv',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Xbox-DevMode.ps1',
    icon: Gamepad2,
  },
  {
    target: 'samsung-tv',
    title: 'Samsung Smart TV (Tizen)',
    badge: 'Smart TV Tizen',
    platformMeta: 'Samsung TV 2018 – 2026 (Tizen OS) · Mode TV & Tizen',
    installerName: 'PlayOn-Samsung-SmartTV-Tizen.zip',
    summary:
      'Ouvrez PlayOn plein écran dans le navigateur Internet de votre TV Samsung (/?mode=tv) ou installez le raccourci Smart Hub Tizen.',
    details: [
      'Méthode rapide sans PC : ouvrez Internet sur la TV Samsung → saisissez l’URL HTTPS ou Wi-Fi TV → ajoutez aux Favoris',
      'Méthode Smart Hub (.wgt) : téléchargez le Pack Tizen (.zip), activez Apps → 12345 sur la TV et lancez Install-Samsung-TV.ps1',
      'Compatible code d’appairage TV à 6 chiffres, télécommande Samsung et DLNA',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Samsung-TV.ps1',
    icon: Tv,
  },
];

export function DownloadsView({ network, authToken = null }: DownloadsViewProps) {
  const [expandedTarget, setExpandedTarget] = useState<ClientTarget | null>(null);
  const [releaseMap, setReleaseMap] = useState<Partial<Record<ClientTarget, ReleaseArtifactInfo>>>({});
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [showFirestickGuide, setShowFirestickGuide] = useState(false);
  const [showXboxGuide, setShowXboxGuide] = useState(false);
  const [showSamsungGuide, setShowSamsungGuide] = useState(false);

  const windowOrigin = typeof window !== 'undefined' ? getPlayOnServerOrigin() : '';
  const httpsBaseUrl =
    (network?.externalUrl && network.externalUrl.startsWith('https://') ? network.externalUrl : '') ||
    (windowOrigin.startsWith('https://') ? windowOrigin : '') ||
    network?.externalUrl ||
    '';
  const lanBaseUrl =
    (network?.lanUrls || []).find((u) => !u.includes('://169.254.')) ||
    (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(windowOrigin) ? windowOrigin : '') ||
    windowOrigin;
  const endpointMode: 'external' | 'lan' = httpsBaseUrl ? 'external' : 'lan';
  const httpsTvUrl = httpsBaseUrl ? `${httpsBaseUrl.replace(/\/$/, '')}/?mode=tv` : '';
  const lanTvUrl = lanBaseUrl ? `${lanBaseUrl.replace(/\/$/, '')}/?mode=tv` : '';
  const httpsFirestickApkUrl = httpsBaseUrl ? `${httpsBaseUrl.replace(/\/$/, '')}/firestick.apk` : '';
  const lanFirestickApkUrl = lanBaseUrl ? `${lanBaseUrl.replace(/\/$/, '')}/firestick.apk` : '';
  const httpsXboxMsixUrl = httpsBaseUrl ? `${httpsBaseUrl.replace(/\/$/, '')}/xbox.msix` : '';
  const lanXboxMsixUrl = lanBaseUrl ? `${lanBaseUrl.replace(/\/$/, '')}/xbox.msix` : '';

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      endpoint: endpointMode,
      origin: getPlayOnServerOrigin(),
    });
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    fetch(`/api/releases?${params.toString()}`, { headers })
      .then((r) => (r.ok ? r.json() : null))
      .then((relData: { releases?: ReleaseArtifactInfo[] } | null) => {
        if (!active || !relData?.releases) return;
        const nextMap: Partial<Record<ClientTarget, ReleaseArtifactInfo>> = {};
        for (const rel of relData.releases) {
          nextMap[rel.target] = rel;
        }
        setReleaseMap(nextMap);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [endpointMode, network?.externalUrl, authToken]);

  const buildLocalPackHref = (target: ClientTarget) => {
    const params = new URLSearchParams({
      endpoint: endpointMode,
      origin: getPlayOnServerOrigin(),
    });
    return `/api/downloads/${target}?${params.toString()}`;
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    });
  };

  const renderPrimaryAction = (spec: AppInstallSpec) => {
    if (spec.target === 'samsung-tv') {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSamsungGuide(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Tv className="w-4 h-4" />
            <span>Guide Samsung TV</span>
          </button>
          <a
            href={buildLocalPackHref('samsung-tv')}
            download
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
            title="Télécharger le pack Tizen Web App (config.xml, index.html, Install-Samsung-TV.ps1)"
          >
            <Download className="w-4 h-4" />
            <span>Pack Tizen (.zip)</span>
          </a>
          <a
            href="/?mode=tv"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Mode TV</span>
          </a>
        </div>
      );
    }

    if (spec.target === 'firestick') {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowFirestickGuide(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Tv className="w-4 h-4" />
            <span>Guide APK Fire Stick</span>
          </button>
          <a
            href="/firestick.apk"
            download="PlayOn-FireStick-TV.apk"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
            title="Télécharger directement l'APK PlayOn Fire TV depuis ce serveur"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Télécharger APK</span>
          </a>
          <a
            href={buildLocalPackHref(spec.target)}
            download
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
            title="Télécharger l'assistant local pré-configuré avec l'URL de ce serveur"
          >
            <span>Assistant local</span>
          </a>
        </div>
      );
    }

    if (spec.target === 'xbox') {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowXboxGuide(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Gamepad2 className="w-4 h-4" />
            <span>Guide Xbox Series S/X</span>
          </button>
          <a
            href="/xbox.msix"
            download="PlayOn-Xbox-Series.msix"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
            title="Télécharger l'application PlayOn Xbox (.msix) pour Xbox Dev Mode"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Télécharger .MSIX</span>
          </a>
          <a
            href={buildLocalPackHref('xbox')}
            download
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
            title="Télécharger le pack Xbox (script Dev Portal + projet UWP pré-configuré)"
          >
            <span>Pack Xbox (.zip)</span>
          </a>
        </div>
      );
    }

    const releaseExtLabel = 'Release GitHub (.exe / .apk)';

    return (
      <div className="flex flex-wrap items-center gap-2">
        <a
          href="https://github.com/Gavosta/PlayOn/releases"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>{releaseExtLabel}</span>
        </a>
        <a
          href={buildLocalPackHref(spec.target)}
          download
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
          title="Télécharger l'assistant local pré-configuré avec l'URL de ce serveur"
        >
          <span>Assistant local</span>
        </a>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F4F5F7]">
          Applications &amp; Installateurs
        </h1>
        <PWAInstallButton />
      </section>

      <ServerConnectionQrPanel network={network} />

      {/* Client Player Apps */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[#9AA3B2]">
            Lecteurs Clients (Pour regarder &amp; écouter)
          </h2>
          <span className="text-xs text-[#9AA3B2]">{CLIENT_APP_SPECS.length} plateformes</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {CLIENT_APP_SPECS.map((spec) => {
            const Icon = spec.icon;
            const isExpanded = expandedTarget === spec.target;
            const rel = releaseMap[spec.target];
            const isTvTarget =
              spec.target === 'firestick' ||
              spec.target === 'xbox' ||
              spec.target === 'samsung-tv';

            return (
              <article
                key={spec.target}
                className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-white/15 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <span className="inline-block text-[11px] font-mono text-[#FDBA74]">
                        {spec.badge}
                      </span>
                      <h3 className="text-base font-semibold text-[#F4F5F7]">{spec.title}</h3>
                      <p className="text-xs text-[#9AA3B2]">{spec.platformMeta}</p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#171C28] border border-white/[0.06] text-[#FB923C] shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                  </div>

                  <p className="text-xs text-[#9AA3B2] leading-relaxed">{spec.summary}</p>

                  <p className="text-[11px] font-mono text-[#D1D5DB] truncate">
                    {spec.installerName}
                  </p>

                  {isTvTarget && (
                    <div className="space-y-1.5">
                      {spec.target === 'firestick' && (httpsFirestickApkUrl || lanFirestickApkUrl) && (
                        <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#090B10] border border-[#FB923C]/25 text-[11px]">
                          <span className="text-[#FDBA74] truncate font-mono">
                            {httpsFirestickApkUrl || lanFirestickApkUrl}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                'firestick-apk-url',
                                httpsFirestickApkUrl || lanFirestickApkUrl
                              )
                            }
                            className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                          >
                            {copiedKey === 'firestick-apk-url' ? (
                              <Check className="w-3 h-3 text-[#22C55E]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedKey === 'firestick-apk-url' ? 'Copié' : 'URL APK'}</span>
                          </button>
                        </div>
                      )}
                      {spec.target === 'xbox' && (httpsXboxMsixUrl || lanXboxMsixUrl) && (
                        <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#090B10] border border-[#22C55E]/25 text-[11px]">
                          <span className="text-[#86EFAC] truncate font-mono">
                            {httpsXboxMsixUrl || lanXboxMsixUrl}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                'xbox-msix-url',
                                httpsXboxMsixUrl || lanXboxMsixUrl
                              )
                            }
                            className="inline-flex items-center gap-1 text-[#86EFAC] shrink-0 cursor-pointer"
                          >
                            {copiedKey === 'xbox-msix-url' ? (
                              <Check className="w-3 h-3 text-[#22C55E]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedKey === 'xbox-msix-url' ? 'Copié' : 'URL .MSIX'}</span>
                          </button>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#090B10] border border-white/[0.06] text-[11px]">
                        <span className="text-[#9AA3B2] truncate font-mono">
                          {httpsTvUrl || 'HTTPS inactif (activez le tunnel dans Réseau)'}
                        </span>
                        {httpsTvUrl && (
                          <button
                            type="button"
                            onClick={() => copyText(`${spec.target}-https`, httpsTvUrl)}
                            className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                          >
                            {copiedKey === `${spec.target}-https` ? (
                              <Check className="w-3 h-3 text-[#22C55E]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedKey === `${spec.target}-https` ? 'Copié' : 'HTTPS TV'}</span>
                          </button>
                        )}
                      </div>

                      {lanTvUrl && (
                        <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#090B10] border border-white/[0.06] text-[11px]">
                          <span className="text-[#9AA3B2] truncate font-mono">{lanTvUrl}</span>
                          <button
                            type="button"
                            onClick={() => copyText(`${spec.target}-lan`, lanTvUrl)}
                            className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                          >
                            {copiedKey === `${spec.target}-lan` ? (
                              <Check className="w-3 h-3 text-[#22C55E]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedKey === `${spec.target}-lan` ? 'Copié' : 'Wi-Fi TV'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {isExpanded && (
                    <div className="pt-3 border-t border-white/[0.08] space-y-2.5 text-xs">
                      {rel && (
                        <p className="text-[#9AA3B2]">Prérequis : {rel.minRequirements}</p>
                      )}
                      <ul className="space-y-1 text-[#D1D5DB]">
                        {spec.details.map((line) => (
                          <li key={line}>· {line}</li>
                        ))}
                      </ul>
                      <div className="p-2.5 rounded-lg bg-[#090B10] border border-white/[0.06] overflow-x-auto">
                        <code className="text-[11px] font-mono text-[#FDBA74] whitespace-nowrap">
                          {spec.commandHint}
                        </code>
                      </div>
                      <a
                        href={buildLocalPackHref(spec.target)}
                        download
                        className="inline-block text-[11px] text-[#9AA3B2] hover:text-[#FDBA74] underline"
                      >
                        Assistant script local / projet source
                      </a>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedTarget(isExpanded ? null : spec.target)}
                    className="inline-flex items-center gap-1 text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    <span>{isExpanded ? 'Moins' : 'Détails'}</span>
                    {isExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {renderPrimaryAction(spec)}
                </div>
              </article>
            );
          })}
        </div>
      </section>


      {showSamsungGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Installer sur Samsung Smart TV"
        >
          <div className="w-full max-w-lg bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto playon-scroll">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#F4F5F7]">
                Installer sur Samsung Smart TV (Tizen)
              </h3>
              <button
                type="button"
                onClick={() => setShowSamsungGuide(false)}
                className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-[#9AA3B2]">
              <div className="p-3 rounded-xl bg-[#090B10] border border-[#FB923C]/25 space-y-2">
                <p className="font-semibold text-[#FDBA74]">
                  Option A — Navigateur Internet Samsung (Recommandé, sans PC)
                </p>
                <ol className="space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Ouvrez l’application <strong className="text-[#F4F5F7]">Internet</strong> sur votre TV Samsung.
                  </li>
                  <li>
                    Saisissez l’adresse TV ci-dessous (privilégiez le lien <strong className="text-[#F4F5F7]">HTTPS</strong> s’il est actif) :
                  </li>
                </ol>
                {httpsTvUrl && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#11151E] border border-white/10 text-xs">
                    <span className="font-mono text-[#F4F5F7] truncate">{httpsTvUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyText('modal-samsung-https', httpsTvUrl)}
                      className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'modal-samsung-https' ? (
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'modal-samsung-https' ? 'Copié' : 'Copier HTTPS'}</span>
                    </button>
                  </div>
                )}
                {lanTvUrl && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#11151E] border border-white/10 text-xs">
                    <span className="font-mono text-[#F4F5F7] truncate">{lanTvUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyText('modal-samsung-lan', lanTvUrl)}
                      className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'modal-samsung-lan' ? (
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'modal-samsung-lan' ? 'Copié' : 'Copier Wi-Fi'}</span>
                    </button>
                  </div>
                )}
                <p className="leading-relaxed">
                  Ajoutez la page aux <strong className="text-[#F4F5F7]">Favoris</strong> ou à l’<strong className="text-[#F4F5F7]">écran d’accueil</strong> de la TV, puis couplez avec le code à 6 chiffres.
                </p>
              </div>

              <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-2">
                <p className="font-semibold text-[#F4F5F7]">
                  Option B — Icône native Smart Hub (Tizen .wgt)
                </p>
                <ol className="space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Sur la TV Samsung, ouvrez <strong className="text-[#F4F5F7]">Apps</strong>, composez <strong className="text-[#F4F5F7]">12345</strong> avec la télécommande, activez <strong className="text-[#F4F5F7]">Developer Mode</strong> et indiquez l’IP de votre PC.
                  </li>
                  <li>
                    Téléchargez le{' '}
                    <a
                      href={buildLocalPackHref('samsung-tv')}
                      download
                      className="text-[#FB923C] underline font-medium"
                    >
                      Pack Tizen (.zip)
                    </a>{' '}
                    et exécutez <code className="font-mono text-[#F4F5F7]">Install-Samsung-TV.ps1</code> (avec Tizen Studio installé).
                  </li>
                </ol>
              </div>

              <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-1">
                <p className="font-semibold text-[#F4F5F7]">
                  Option C — Diffusion sans installation (DLNA)
                </p>
                <p className="leading-relaxed">
                  Depuis votre téléphone ou PC, ouvrez <strong className="text-[#F4F5F7]">Diffusion TV</strong> puis <strong className="text-[#F4F5F7]">Rechercher des téléviseurs</strong> sur le même Wi-Fi.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowSamsungGuide(false)}
              className="w-full py-2.5 rounded-xl playon-btn-primary text-sm cursor-pointer"
            >
              Compris
            </button>
          </div>
        </div>
      )}
      {showFirestickGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Installer l'APK sur Amazon Fire TV Stick"
        >
          <div className="w-full max-w-lg bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto playon-scroll">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#F4F5F7]">
                Installer l’APK sur Amazon Fire TV Stick
              </h3>
              <button
                type="button"
                onClick={() => setShowFirestickGuide(false)}
                className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-[#9AA3B2]">
              <div className="p-3 rounded-xl bg-[#090B10] border border-[#FB923C]/25 space-y-2">
                <p className="font-semibold text-[#FDBA74]">
                  Méthode A — Directement sur le Fire Stick (sans PC, via Downloader)
                </p>
                <ol className="space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Sur la TV, ouvrez <strong className="text-[#F4F5F7]">Paramètres → Ma Fire TV → À propos</strong> et cliquez <strong className="text-[#F4F5F7]">7 fois</strong> sur le nom de votre Fire TV Stick pour débloquer les <strong className="text-[#F4F5F7]">Options pour les développeurs</strong>.
                  </li>
                  <li>
                    Installez l’application gratuite <strong className="text-[#F4F5F7]">Downloader</strong> depuis l’Appstore Amazon, puis allez dans <strong className="text-[#F4F5F7]">Options pour les développeurs → Installer des applications inconnues</strong> et activez <strong className="text-[#F4F5F7]">Downloader</strong>.
                  </li>
                  <li>
                    Ouvrez <strong className="text-[#F4F5F7]">Downloader</strong> et entrez l’<strong className="text-[#F4F5F7]">adresse complète</strong> ci-dessous (commençant par <code className="font-mono text-[#F4F5F7]">https://</code> ou <code className="font-mono text-[#F4F5F7]">http://</code>) pour lancer le téléchargement direct de l’APK, puis validez <strong className="text-[#F4F5F7]">Installer</strong> :
                  </li>
                </ol>

                <div className="p-2.5 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 text-[11px] text-[#FCA5A5] leading-relaxed">
                  Ne tapez jamais uniquement <code className="font-mono text-[#F4F5F7]">playon-firestick-tv.apk</code> sans <code className="font-mono text-[#F4F5F7]">https://</code> ou <code className="font-mono text-[#F4F5F7]">http://</code> devant, sinon Downloader tente de l’ouvrir comme un site web et affiche <code className="font-mono text-[#F4F5F7]">ERR_NAME_NOT_RESOLVED</code>.
                </div>

                {httpsFirestickApkUrl && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#11151E] border border-[#FB923C]/30 text-xs">
                    <span className="font-mono text-[#FDBA74] truncate">{httpsFirestickApkUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyText('modal-firestick-apk-https', httpsFirestickApkUrl)}
                      className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'modal-firestick-apk-https' ? (
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'modal-firestick-apk-https' ? 'Copié' : 'Copier APK HTTPS'}</span>
                    </button>
                  </div>
                )}

                {lanFirestickApkUrl && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#11151E] border border-[#FB923C]/20 text-xs">
                    <span className="font-mono text-[#FDBA74] truncate">{lanFirestickApkUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyText('modal-firestick-apk-lan', lanFirestickApkUrl)}
                      className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'modal-firestick-apk-lan' ? (
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'modal-firestick-apk-lan' ? 'Copié' : 'Copier APK Wi-Fi'}</span>
                    </button>
                  </div>
                )}

                <p className="text-[11px] text-[#9AA3B2]">
                  Ou via GitHub :{' '}
                  <a
                    href="https://github.com/Gavosta/PlayOn/releases"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#FB923C] underline font-medium"
                  >
                    https://github.com/Gavosta/PlayOn/releases
                  </a>
                </p>

                <p className="text-xs text-[#9AA3B2] pt-1">
                  4. Au premier lancement sur la TV, saisissez l’adresse de votre serveur ci-dessous :
                </p>

                {httpsTvUrl && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#11151E] border border-white/10 text-xs">
                    <span className="font-mono text-[#F4F5F7] truncate">{httpsTvUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyText('modal-firestick-https', httpsTvUrl)}
                      className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'modal-firestick-https' ? (
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'modal-firestick-https' ? 'Copié' : 'Copier HTTPS'}</span>
                    </button>
                  </div>
                )}

                {lanTvUrl && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#11151E] border border-white/10 text-xs">
                    <span className="font-mono text-[#F4F5F7] truncate">{lanTvUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyText('modal-firestick-lan', lanTvUrl)}
                      className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'modal-firestick-lan' ? (
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'modal-firestick-lan' ? 'Copié' : 'Copier Wi-Fi'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-2">
                <p className="font-semibold text-[#F4F5F7]">
                  Méthode B — Depuis votre PC Windows (en Wi-Fi avec ADB)
                </p>
                <ol className="space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Sur le Fire Stick, activez <strong className="text-[#F4F5F7]">Débogage ADB</strong> dans <strong className="text-[#F4F5F7]">Paramètres → Ma Fire TV → Options pour les développeurs</strong> et notez son IP dans <strong className="text-[#F4F5F7]">À propos → Réseau</strong>.
                  </li>
                  <li>
                    Téléchargez{' '}
                    <a
                      href="https://github.com/Gavosta/PlayOn/releases"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#FB923C] underline font-medium"
                    >
                      PlayOn-v…-FireStick-TV.apk
                    </a>{' '}
                    et l’
                    <a
                      href={buildLocalPackHref('firestick')}
                      download
                      className="text-[#FB923C] underline font-medium"
                    >
                      Assistant local (.zip)
                    </a>
                    , extrayez le dossier et lancez{' '}
                    <code className="font-mono text-[#F4F5F7]">Install-Firestick-Windows.ps1</code> puis acceptez l’autorisation affichée sur la TV.
                  </li>
                </ol>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowFirestickGuide(false)}
              className="w-full py-2.5 rounded-xl playon-btn-primary text-sm cursor-pointer"
            >
              Compris
            </button>
          </div>
        </div>
      )}

      {showXboxGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Installer PlayOn sur Xbox Series S et Series X"
        >
          <div className="w-full max-w-lg bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto playon-scroll">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Gamepad2 className="w-5 h-5 text-[#22C55E]" />
                <h3 className="text-base font-semibold text-[#F4F5F7]">
                  Installer PlayOn sur Xbox Series S / X
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowXboxGuide(false)}
                className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-[#9AA3B2]">
              <div className="p-3 rounded-xl bg-[#090B10] border border-[#22C55E]/25 space-y-2">
                <p className="font-semibold text-[#86EFAC]">
                  Option A — Application installable style APK (.MSIX via Mode Développeur)
                </p>
                <ol className="space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Sur votre Xbox Series S / X, installez <strong className="text-[#F4F5F7]">Xbox Dev Mode</strong> depuis le Microsoft Store puis activez le mode développeur (portail <code className="font-mono text-[#F4F5F7]">https://IP_XBOX:11443</code>).
                  </li>
                  <li>
                    Téléchargez l’application{' '}
                    <a
                      href="/xbox.msix"
                      download="PlayOn-Xbox-Series.msix"
                      className="text-[#86EFAC] underline font-medium"
                    >
                      PlayOn-Xbox-Series.msix
                    </a>{' '}
                    directement depuis votre compte PlayOn.
                  </li>
                  <li>
                    Ouvrez <code className="font-mono text-[#F4F5F7]">https://IP_XBOX:11443</code> → <strong className="text-[#F4F5F7]">My games &amp; apps → Add</strong>, choisissez le fichier <code className="font-mono text-[#F4F5F7]">.msix</code> et cliquez sur <strong className="text-[#F4F5F7]">Start</strong> (ou exécutez <code className="font-mono text-[#F4F5F7]">Install-Xbox-DevMode.ps1</code> depuis le{' '}
                    <a
                      href={buildLocalPackHref('xbox')}
                      download
                      className="text-[#FB923C] underline font-medium"
                    >
                      Pack Xbox (.zip)
                    </a>
                    ).
                  </li>
                </ol>

                {httpsXboxMsixUrl && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#11151E] border border-[#22C55E]/25 text-xs">
                    <span className="font-mono text-[#86EFAC] truncate">{httpsXboxMsixUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyText('modal-xbox-msix-https', httpsXboxMsixUrl)}
                      className="inline-flex items-center gap-1 text-[#86EFAC] shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'modal-xbox-msix-https' ? (
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'modal-xbox-msix-https' ? 'Copié' : 'Copier .MSIX'}</span>
                    </button>
                  </div>
                )}

                {lanXboxMsixUrl && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#11151E] border border-white/10 text-xs">
                    <span className="font-mono text-[#D1D5DB] truncate">{lanXboxMsixUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyText('modal-xbox-msix-lan', lanXboxMsixUrl)}
                      className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'modal-xbox-msix-lan' ? (
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'modal-xbox-msix-lan' ? 'Copié' : 'Copier Wi-Fi'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="p-3 rounded-xl bg-[#090B10] border border-[#FB923C]/25 space-y-2">
                <p className="font-semibold text-[#FDBA74]">
                  Option B — Directement dans Microsoft Edge Xbox (sans Mode Développeur)
                </p>
                <ol className="space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Ouvrez <strong className="text-[#F4F5F7]">Microsoft Edge</strong> sur votre Xbox Series S / X.
                  </li>
                  <li>
                    Entrez l’adresse TV ci-dessous et passez en plein écran — votre manette Xbox fonctionne automatiquement :
                  </li>
                </ol>
                {httpsTvUrl && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#11151E] border border-white/10 text-xs">
                    <span className="font-mono text-[#F4F5F7] truncate">{httpsTvUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyText('modal-xbox-tv-https', httpsTvUrl)}
                      className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'modal-xbox-tv-https' ? (
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'modal-xbox-tv-https' ? 'Copié' : 'Copier HTTPS'}</span>
                    </button>
                  </div>
                )}
                {lanTvUrl && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#11151E] border border-white/10 text-xs">
                    <span className="font-mono text-[#F4F5F7] truncate">{lanTvUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyText('modal-xbox-tv-lan', lanTvUrl)}
                      className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'modal-xbox-tv-lan' ? (
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'modal-xbox-tv-lan' ? 'Copié' : 'Copier Wi-Fi'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-1.5">
                <p className="font-semibold text-[#F4F5F7]">Contrôles Manette Xbox pris en charge</p>
                <ul className="space-y-1 text-xs text-[#D1D5DB]">
                  <li>· <strong className="text-[#F4F5F7]">D-pad / Stick gauche</strong> : navigation haut, bas, gauche, droite</li>
                  <li>· <strong className="text-[#F4F5F7]">A</strong> : sélectionner / ouvrir · <strong className="text-[#F4F5F7]">B</strong> : retour / fermer le lecteur</li>
                  <li>· <strong className="text-[#F4F5F7]">X / Menu</strong> : Lecture / Pause · <strong className="text-[#F4F5F7]">Y</strong> : recherche</li>
                  <li>· <strong className="text-[#F4F5F7]">LB / RB</strong> : -15s / +15s · <strong className="text-[#F4F5F7]">LT / RT</strong> : épisode ou média précédent / suivant</li>
                </ul>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowXboxGuide(false)}
              className="w-full py-2.5 rounded-xl playon-btn-primary text-sm cursor-pointer"
            >
              Compris
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
