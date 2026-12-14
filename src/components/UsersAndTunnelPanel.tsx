import { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  Lock,
  MessageSquareShare,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import type { NetworkStatus, TunnelStatus } from '../types/media';
import { getPlayOnServerOrigin } from '../utils/clientVersion';

interface UsersAndTunnelPanelProps {
  authToken: string | null;
  network: NetworkStatus | null;
  onTunnelUpdated: () => Promise<void>;
}

export function UsersAndTunnelPanel({
  authToken,
  network,
  onTunnelUpdated,
}: UsersAndTunnelPanelProps) {
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [tailscaleBusy, setTailscaleBusy] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedClientMsg, setCopiedClientMsg] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [wizardUrlInput, setWizardUrlInput] = useState('');
  const [savingWizardUrl, setSavingWizardUrl] = useState(false);
  const [showFixedGuide, setShowFixedGuide] = useState(false);
  const [visualGuideOpen, setVisualGuideOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [consentUrl, setConsentUrl] = useState('');

  const refreshStatus = async () => {
    try {
      const res = await fetch('/api/tunnel/status');
      if (res.ok) {
        const data = (await res.json()) as TunnelStatus;
        setTunnel(data);
      }
    } catch {
      // Ignore network hiccup
    }
  };

  useEffect(() => {
    void refreshStatus();
  }, [authToken]);

  useEffect(() => {
    if (network?.externalUrl && !network.externalUrl.includes('trycloudflare.com')) {
      setWizardUrlInput((prev) => prev || network.externalUrl);
    }
  }, [network?.externalUrl]);

  const handleEnableTailscaleFunnel = async () => {
    setTailscaleBusy(true);
    setFeedback('');
    setErrorMsg('');
    setConsentUrl('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/tunnel/tailscale-funnel', {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as {
        ok?: boolean;
        publicUrl?: string;
        error?: string;
        consentUrl?: string;
      };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'Impossible d’activer Tailscale Funnel.');
        if (data.consentUrl) setConsentUrl(data.consentUrl);
        return;
      }
      if (data.publicUrl) setWizardUrlInput(data.publicUrl);
      setFeedback(`URL fixe activée et enregistrée : ${data.publicUrl}`);
      await onTunnelUpdated();
      await refreshStatus();
    } catch {
      setErrorMsg('Erreur réseau lors de l’activation de Tailscale Funnel.');
    } finally {
      setTailscaleBusy(false);
    }
  };

  const handleApplyTailscaleUrl = async () => {
    const cleaned = wizardUrlInput.trim().replace(/\/$/, '');
    if (!cleaned.startsWith('https://')) {
      setErrorMsg('Entrez une adresse valide commençant par https://');
      return;
    }
    setSavingWizardUrl(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/network', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          externalMode: 'tailscale',
          externalUrl: cleaned,
          tlsEnabled: true,
        }),
      });
      if (!res.ok) {
        setErrorMsg('Impossible d’enregistrer cette adresse dans PlayOn.');
        return;
      }
      setFeedback(`Adresse fixe enregistrée dans PlayOn : ${cleaned}`);
      await onTunnelUpdated();
      await refreshStatus();
    } catch {
      setErrorMsg('Erreur réseau lors de l’enregistrement.');
    } finally {
      setSavingWizardUrl(false);
    }
  };

  const validLanUrl =
    network?.lanUrls?.find((u) => Boolean(u) && !u.includes('://169.254.')) || '';

  const hasStaticTailscaleSaved =
    Boolean(network?.externalUrl) && !network!.externalUrl.includes('trycloudflare.com');

  const externalBase =
    tunnel?.tailscaleFunnelUrl ||
    (hasStaticTailscaleSaved ? network!.externalUrl : '') ||
    (tunnel?.publicUrl && !tunnel.publicUrl.includes('trycloudflare.com') ? tunnel.publicUrl : '') ||
    '';

  const shareUrl = externalBase || validLanUrl || getPlayOnServerOrigin();

  const browserClientUrl = `${shareUrl.replace(/\/$/, '')}/?mode=client`;
  const tvModeUrl = `${shareUrl.replace(/\/$/, '')}/?mode=tv`;
  const lanBrowserUrl = validLanUrl ? `${validLanUrl.replace(/\/$/, '')}/?mode=client` : '';

  const isFixedUrl = Boolean(tunnel?.tailscaleFunnelUrl) || hasStaticTailscaleSaved;

  const copyShareLink = () => {
    navigator.clipboard?.writeText(browserClientUrl).catch(() => {});
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 1800);
  };

  const copyClientMessage = () => {
    const cleanBase = shareUrl.replace(/\/$/, '');
    const clientUrl = `${cleanBase}/?mode=client`;
    const msg = [
      `Voici le lien navigateur pour accéder à ${network?.serverName || 'PlayOn'} (sans rien installer) :`,
      clientUrl,
      '',
      'Ouvrez ce lien dans Chrome, Safari ou Edge (ou collez-le dans l’application PlayOn) puis connectez-vous avec votre identifiant et votre mot de passe habituels.',
    ].join('\n');
    navigator.clipboard?.writeText(msg).catch(() => {});
    setCopiedClientMsg(true);
    setTimeout(() => setCopiedClientMsg(false), 2200);
  };

  const copyFunnelCommand = () => {
    navigator.clipboard?.writeText('tailscale funnel --bg 3000').catch(() => {});
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  return (
    <section className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <Globe className="w-5 h-5 text-[#FB923C]" />
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Accès HTTPS Fixe (Tailscale Funnel · Sans ouverture de port)
            </h2>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium border ${
                isFixedUrl
                  ? 'bg-[#22C55E]/10 text-[#4ADE80] border-[#22C55E]/25'
                  : 'bg-[#FB923C]/10 text-[#FDBA74] border-[#FB923C]/25'
              }`}
            >
              {isFixedUrl ? (
                <>
                  <ShieldCheck className="w-3 h-3" />
                  URL fixe permanente
                </>
              ) : (
                <>Tailscale Funnel requis</>
              )}
            </span>
          </div>
          <p className="text-xs text-[#9AA3B2] leading-relaxed max-w-3xl">
            Utilise votre adresse HTTPS fixe Tailscale Funnel (<code className="font-mono text-[#FDBA74]">https://....ts.net</code>) par défaut pour les lecteurs Windows (.exe), Android (.apk) et navigateurs web sans changement après redémarrage.
          </p>
        </div>

        <span
          className={`text-xs font-medium whitespace-nowrap shrink-0 ${
            tunnel?.tailscaleFunnelUrl || isFixedUrl ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
          }`}
        >
          {tunnel?.tailscaleFunnelUrl || isFixedUrl
            ? '● URL fixe Tailscale active'
            : '○ En attente de Tailscale Funnel'}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-7 flex flex-col gap-2 px-4 py-3 rounded-xl bg-[#090B10] border border-white/[0.06]">
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-[#9AA3B2]">
                {externalBase
                  ? 'Lien Navigateur Web distant (HTTPS · Partout hors maison)'
                  : 'Lien Navigateur Web local (Wi-Fi — démarrez le tunnel pour l’accès hors maison)'}
              </p>
              <code className="text-xs sm:text-sm font-mono text-[#FDBA74] truncate block mt-0.5">
                {browserClientUrl}
              </code>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href={browserClientUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74]"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>Ouvrir</span>
              </a>
              <button
                type="button"
                onClick={copyShareLink}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
              >
                {copiedInvite ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                    <span>Copié</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copier</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={copyClientMessage}
                title="Copier un message prêt à envoyer à vos clients avec le lien du jour"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
              >
                {copiedClientMsg ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                    <span>Message copié</span>
                  </>
                ) : (
                  <>
                    <MessageSquareShare className="w-3.5 h-3.5 text-[#FB923C]" />
                    <span>Message clients</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {externalBase && lanBrowserUrl && lanBrowserUrl !== browserClientUrl && (
            <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[#9AA3B2] truncate">
                Navigateur Wi-Fi local :{' '}
                <code className="font-mono text-[#D1D5DB]">{lanBrowserUrl}</code>
              </span>
              <a
                href={lanBrowserUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[#FDBA74] hover:underline shrink-0"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Ouvrir</span>
              </a>
            </div>
          )}

          <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11px]">
            <span className="text-[#9AA3B2] truncate">
              Smart TV / Samsung (Mode TV) :{' '}
              <code className="font-mono text-[#FDBA74]">{tvModeUrl}</code>
            </span>
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(tvModeUrl).catch(() => {})}
              className="inline-flex items-center gap-1 text-[#FDBA74] hover:underline shrink-0 cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              <span>Copier TV</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 flex flex-wrap items-center lg:justify-end gap-2.5">
          <button
            type="button"
            disabled={tailscaleBusy}
            onClick={handleEnableTailscaleFunnel}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>
              {tailscaleBusy
                ? 'Vérification...'
                : isFixedUrl
                  ? 'Vérifier Tailscale Funnel'
                  : 'Activer Tailscale Funnel'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setVisualGuideOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#090B10] border border-[#FB923C]/35 text-xs font-medium text-[#FDBA74] hover:bg-[#FB923C]/10 cursor-pointer whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#FB923C]" />
            <span>Guide visuel URL fixe</span>
          </button>

          <button
            type="button"
            onClick={() => setShowFixedGuide((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#FDBA74] cursor-pointer whitespace-nowrap"
          >
            <Lock className="w-3.5 h-3.5 text-[#FB923C]" />
            <span>{showFixedGuide ? 'Masquer options' : 'Configurer'}</span>
          </button>
        </div>
      </div>

      {showFixedGuide && (
        <div className="pt-4 border-t border-white/[0.06] space-y-4">
          <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#F4F5F7]">
                  Configuration par défaut : Tailscale Funnel (URL HTTPS fixe permanente)
                </p>
                <p className="text-xs text-[#9AA3B2] leading-relaxed">
                  Tailscale Funnel donne à votre serveur une adresse fixe du type{' '}
                  <code className="font-mono text-[#FDBA74]">https://server.tailxxxx.ts.net</code>{' '}
                  qui ne change jamais quand vous redémarrez. Vos clients n’ont rien à installer.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVisualGuideOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#FDBA74] hover:border-[#FB923C]/40 cursor-pointer shrink-0"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Ouvrir le guide en images</span>
              </button>
            </div>

            <ol className="text-xs text-[#D1D5DB] space-y-1.5 list-decimal list-inside">
              <li>
                Sur ce PC hôte uniquement, installez Tailscale depuis{' '}
                <span className="font-mono text-[#FDBA74]">tailscale.com/download</span> et connectez-vous.
              </li>
              <li>
                Sur <span className="font-mono text-[#FDBA74]">login.tailscale.com/admin/dns</span>, descendez tout en bas et cliquez sur <strong>Enable HTTPS</strong> (avec MagicDNS actif).
              </li>
              <li>
                Cliquez sur le bouton ci-dessous ou lancez <code className="font-mono text-[#FDBA74]">tailscale funnel --bg 3000</code> dans PowerShell.
              </li>
            </ol>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={tailscaleBusy}
                onClick={handleEnableTailscaleFunnel}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>
                  {tailscaleBusy ? 'Activation...' : 'Activer / détecter l’URL fixe Tailscale'}
                </span>
              </button>
              <span className="text-[11px] text-[#9AA3B2]">
                {tunnel?.tailscaleInstalled
                  ? '✓ Tailscale détecté sur ce serveur'
                  : 'Tailscale non encore détecté sur ce serveur'}
              </span>
            </div>

            <div className="pt-3 border-t border-white/[0.06] space-y-2">
              <label htmlFor="tailscale-fixed-url" className="block text-[11px] text-[#9AA3B2]">
                Ou enregistrez manuellement votre URL fixe Tailscale (ex. https://server.tailxxxx.ts.net)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="tailscale-fixed-url"
                  type="url"
                  value={wizardUrlInput}
                  onChange={(e) => setWizardUrlInput(e.target.value)}
                  placeholder="https://server.tailxxxx.ts.net"
                  className="flex-1 px-3.5 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                <button
                  type="button"
                  disabled={savingWizardUrl || !wizardUrlInput.trim()}
                  onClick={handleApplyTailscaleUrl}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{savingWizardUrl ? 'Enregistrement...' : 'Enregistrer l’URL fixe'}</span>
                </button>
              </div>
            </div>

            {consentUrl && (
              <p className="text-xs text-[#FDBA74] break-all">
                Autorisation requise une seule fois : ouvrez{' '}
                <a
                  href={consentUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline font-mono"
                >
                  {consentUrl}
                </a>{' '}
                puis cliquez de nouveau sur « Activer / détecter l’URL fixe Tailscale ».
              </p>
            )}
          </div>
        </div>
      )}

      {feedback && <p className="text-xs text-[#4ADE80]">{feedback}</p>}
      {(errorMsg || tunnel?.lastError) && (
        <p className="text-xs text-[#EF4444]">{errorMsg || tunnel?.lastError}</p>
      )}

      {visualGuideOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Guide visuel pour garder une adresse HTTPS fixe"
        >
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto playon-scroll bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-lg font-semibold text-[#F4F5F7]">
                  Guide visuel — Avoir une adresse HTTPS fixe pour toujours
                </h3>
                <p className="text-xs text-[#9AA3B2]">
                  Suivez ces 4 étapes une seule fois sur votre PC Windows lors d’une nouvelle installation (avec Tailscale gratuit, sans nom de domaine).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVisualGuideOpen(false)}
                aria-label="Fermer le guide"
                className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.06] cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Step 1 */}
            <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#FDBA74]">
                  Étape 1 — Activer MagicDNS &amp; HTTPS dans Tailscale
                </span>
                <a
                  href="https://login.tailscale.com/admin/dns"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-[#FB923C] hover:underline"
                >
                  <span>Ouvrir la page DNS Tailscale</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <p className="text-xs text-[#D1D5DB]">
                Installez Tailscale sur votre PC hôte (<span className="font-mono text-[#FDBA74]">tailscale.com/download</span>), connectez-vous, puis allez dans l’onglet <strong>DNS</strong> de Tailscale et descendez tout en bas pour cliquer sur <strong>Enable HTTPS</strong>.
              </p>
              <div className="rounded-lg bg-[#14171F] border border-white/10 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-2.5 rounded-md bg-[#0C0E14] border border-white/[0.06] space-y-1.5">
                  <div className="text-[11px] text-[#9AA3B2]">Tailscale Admin → DNS</div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[#F4F5F7]">mon-pc.tailxxxx.ts.net</span>
                    <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] text-[#D1D5DB]">
                      ✦ MagicDNS
                    </span>
                  </div>
                </div>
                <div className="p-2.5 rounded-md bg-[#0C0E14] border border-[#FB923C]/40 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-[#F4F5F7]">HTTPS Certificates</div>
                    <div className="text-[11px] text-[#9AA3B2]">Tout en bas de la page DNS</div>
                  </div>
                  <span className="px-2.5 py-1 rounded bg-[#2563EB] text-white text-[11px] font-medium shrink-0">
                    Enable HTTPS
                  </span>
                </div>
              </div>
            </div>

            {/* Step 2 */}
            <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#FDBA74]">
                  Étape 2 — Lancer la commande dans Windows PowerShell
                </span>
                <button
                  type="button"
                  onClick={copyFunnelCommand}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
                >
                  {copiedCmd ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      <span>Commande copiée</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copier la commande</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-[#D1D5DB]">
                Ouvrez <strong>PowerShell</strong> sur le PC où tourne PlayOn et exécutez <code className="font-mono text-[#FDBA74]">tailscale funnel --bg 3000</code> (si un lien <code className="font-mono">login.tailscale.com</code> s’affiche, ouvrez-le une fois pour autoriser Funnel puis relancez).
              </p>
              <div className="rounded-lg bg-[#05070B] border border-white/10 p-3.5 font-mono text-xs space-y-1">
                <div className="flex items-center gap-2 text-[#9AA3B2] text-[11px] pb-1 border-b border-white/[0.06]">
                  <Terminal className="w-3.5 h-3.5 text-[#FB923C]" />
                  <span>Windows PowerShell</span>
                </div>
                <div className="text-[#FDE047] pt-1">PS C:\&gt; tailscale funnel --bg 3000</div>
                <div className="text-[#D1D5DB]">Available on the internet:</div>
                <div className="text-[#4ADE80] font-semibold">https://server.tailxxxx.ts.net/</div>
                <div className="text-[#9AA3B2]">|-- proxy http://127.0.0.1:3000</div>
                <div className="text-[#D1D5DB] pt-1">Funnel started and running in the background.</div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-[#9AA3B2]">
                <div className="px-3 py-2 rounded-lg bg-[#11151E] border border-white/[0.06]">
                  <span className="block text-[#D1D5DB] mb-0.5">Vérifier / revoir votre URL plus tard :</span>
                  <code className="font-mono text-[#FDBA74]">tailscale funnel status</code>
                </div>
                <div className="px-3 py-2 rounded-lg bg-[#11151E] border border-white/[0.06]">
                  <span className="block text-[#D1D5DB] mb-0.5">Désactiver le partage distant :</span>
                  <code className="font-mono text-[#FDBA74]">tailscale funnel --https=443 off</code>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={tailscaleBusy}
                  onClick={handleEnableTailscaleFunnel}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>
                    {tailscaleBusy ? 'Activation...' : 'Ou tenter l’activation automatique ici'}
                  </span>
                </button>
              </div>
            </div>

            {/* Step 3 */}
            <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] space-y-3">
              <span className="block text-xs font-semibold text-[#FDBA74]">
                Étape 3 — Enregistrer cette adresse dans PlayOn (exemple en image)
              </span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                <img
                  src="/guide-tailscale-playon.png"
                  alt="Exemple de configuration réseau PlayOn avec Tailscale"
                  className="w-full rounded-lg border border-white/10 object-cover"
                />
                <div className="space-y-3">
                  <ol className="text-xs text-[#D1D5DB] space-y-1.5 list-decimal list-inside">
                    <li>
                      Mode d’accès externe : <strong>Tailscale Funnel HTTPS fixe (Par défaut)</strong>
                    </li>
                    <li>
                      Collez votre lien <code className="font-mono text-[#FDBA74]">https://....ts.net</code>
                    </li>
                    <li>
                      Cochez <strong>Certificat TLS / HTTPS actif</strong> et cliquez sur <strong>Enregistrer</strong>.
                    </li>
                  </ol>
                  <div className="space-y-2 pt-1">
                    <input
                      name="tailscale-wizard-url"
                      type="url"
                      value={wizardUrlInput}
                      onChange={(e) => setWizardUrlInput(e.target.value)}
                      placeholder="https://server.tailxxxx.ts.net"
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                    <button
                      type="button"
                      disabled={savingWizardUrl || !wizardUrlInput.trim()}
                      onClick={handleApplyTailscaleUrl}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {savingWizardUrl
                          ? 'Enregistrement...'
                          : 'Appliquer cette URL fixe dans PlayOn'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Step 4 */}
            <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <span className="block text-xs font-semibold text-[#FDBA74]">
                  Étape 4 — Envoyer le lien définitif à vos clients
                </span>
                <p className="text-xs text-[#9AA3B2]">
                  Vos proches n’ont rien à installer (ni Tailscale, ni VPN). Le lien reste valide même après extinction et redémarrage du PC hôte.
                </p>
              </div>
              <button
                type="button"
                onClick={copyClientMessage}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer shrink-0"
              >
                {copiedClientMsg ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                    <span>Message copié</span>
                  </>
                ) : (
                  <>
                    <MessageSquareShare className="w-3.5 h-3.5 text-[#FB923C]" />
                    <span>Copier le message clients</span>
                  </>
                )}
              </button>
            </div>

            {feedback && <p className="text-xs text-[#4ADE80]">{feedback}</p>}
            {errorMsg && <p className="text-xs text-[#EF4444]">{errorMsg}</p>}
          </div>
        </div>
      )}
    </section>
  );
}
