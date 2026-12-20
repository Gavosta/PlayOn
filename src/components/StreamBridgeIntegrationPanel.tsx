import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Music2, RefreshCw, ShieldCheck } from 'lucide-react';

interface StreamBridgeIntegrationPanelProps {
  authToken: string | null;
}

interface IntegrationStatus {
  configured: boolean;
  createdAt: number | null;
  externalUrl: string;
  musicTrackCount: number;
  sharedPlaylistCount: number;
  pendingPlaylistSyncCount?: number;
  lastPlaylistSyncAt?: number | null;
}

function formatSyncDate(timestamp?: number | null): string {
  if (!timestamp || !Number.isFinite(timestamp)) return 'Aucune synchronisation enregistrée';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(timestamp));
  } catch {
    return '—';
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `Erreur HTTP ${response.status}`);
  return data;
}

export function StreamBridgeIntegrationPanel({ authToken }: StreamBridgeIntegrationPanelProps) {
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [newToken, setNewToken] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!authToken) return;
    const response = await fetch('/api/admin/integrations/streambridge', {
      headers: { Authorization: `Bearer ${authToken}` },
      cache: 'no-store',
    });
    setStatus(await readJson<IntegrationStatus>(response));
  }, [authToken]);

  useEffect(() => {
    void loadStatus().catch((error: unknown) =>
      setFeedback(error instanceof Error ? error.message : 'Impossible de charger le pont.')
    );
  }, [loadStatus]);

  const createKey = async () => {
    if (!authToken) return;
    if (
      status?.configured &&
      !window.confirm('La nouvelle clé désactivera celle utilisée actuellement par StreamBridge. Continuer?')
    ) {
      return;
    }
    setBusy(true);
    setFeedback('');
    setNewToken('');
    try {
      const response = await fetch('/api/admin/integrations/streambridge/key', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const result = await readJson<{ token: string }>(response);
      setNewToken(result.token);
      setFeedback('Clé créée. Copiez-la maintenant dans StreamBridge; elle ne sera plus affichée ensuite.');
      await loadStatus();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Impossible de créer la clé.');
    } finally {
      setBusy(false);
    }
  };

  const revokeKey = async () => {
    if (!authToken || !window.confirm('Révoquer la clé désactivera immédiatement le pont StreamBridge. Continuer?')) {
      return;
    }
    setBusy(true);
    setFeedback('');
    try {
      const response = await fetch('/api/admin/integrations/streambridge/key', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      await readJson<{ revoked: boolean }>(response);
      setNewToken('');
      setFeedback('Clé révoquée.');
      await loadStatus();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Impossible de révoquer la clé.');
    } finally {
      setBusy(false);
    }
  };

  const copyToken = async () => {
    if (!newToken) return;
    await navigator.clipboard.writeText(newToken);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-[#FB923C]/25 bg-[#11151E] p-5 sm:p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-[#FB923C]/15 p-2.5 text-[#FDBA74]">
            <Music2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[#F4F5F7]">Connexion PlayOn ↔ StreamBridge</h2>
            <p className="mt-1 text-sm leading-relaxed text-[#9AA3B2]">
              StreamBridge peut lire les morceaux audio hébergés dans la bibliothèque Musique de
              PlayOn et synchroniser les playlists dans les deux sens sans copier les fichiers.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-white/[0.06] bg-[#090B10] p-3.5">
            <p className="text-xs text-[#9AA3B2]">URL HTTPS PlayOn</p>
            <p className="mt-1 break-all font-mono text-sm text-[#F4F5F7]">
              {status?.externalUrl || 'À définir dans Réseau & Confidentialité'}
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#090B10] p-3.5">
            <p className="text-xs text-[#9AA3B2]">État du pont</p>
            <p className={`mt-1 inline-flex items-center gap-1.5 text-sm font-medium ${status?.configured ? 'text-[#86EFAC]' : 'text-[#FDBA74]'}`}>
              <ShieldCheck className="h-4 w-4" />
              {status?.configured ? 'Clé configurée' : 'Pas encore connecté'}
            </p>
            {status?.configured && (
              <>
                <p className="mt-1 text-xs text-[#9AA3B2]">
                  {status.musicTrackCount} morceau(x) disponible(s) ·{' '}
                  {status.sharedPlaylistCount} playlist(s) partagée(s)
                  {status.pendingPlaylistSyncCount
                    ? ` · ${status.pendingPlaylistSyncCount} en attente de synchro`
                    : ''}
                </p>
                <p className="mt-1 text-[11px] text-[#9AA3B2]">
                  Dernière synchro playlists : {formatSyncDate(status.lastPlaylistSyncAt)}
                </p>
              </>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.06] bg-[#090B10] p-4 text-sm leading-relaxed text-[#D1D5DB]">
          <p className="font-semibold text-[#F4F5F7]">Synchronisation bidirectionnelle des playlists</p>
          <p className="mt-1">
            Lorsque StreamBridge se synchronise, ses playlists sont importées dans PlayOn (avec
            association automatique des morceaux par identifiant ou titre/artiste) et toutes les
            modifications ou suppressions faites dans PlayOn sont renvoyées à StreamBridge sans
            être écrasées.
          </p>
          <p className="mt-2 text-xs text-[#9AA3B2]">
            Les fichiers restent dans les dossiers du serveur PlayOn. Les pistes propres à
            StreamBridge qui ne sont pas encore sur PlayOn sont conservées dans la playlist lors
            de la resynchronisation.
          </p>
          <p className="mt-2 text-xs text-[#9AA3B2]">
            Endpoints : <code className="font-mono">GET / PUT /api/integrations/streambridge/playlists</code>{' '}
            et <code className="font-mono">POST /api/integrations/streambridge/playlists/sync</code>.
          </p>
          <p className="mt-2 text-xs text-[#FDBA74]">
            Attention : une adresse Tailscale standard en *.ts.net reste privée. Pour que
            StreamBridge puisse joindre PlayOn, activez Tailscale Funnel ou utilisez un reverse
            proxy HTTPS public.
          </p>
        </div>

        {newToken && (
          <div className="space-y-2 rounded-xl border border-[#FB923C]/40 bg-[#FB923C]/10 p-4">
            <label htmlFor="streambridge-key" className="text-xs font-semibold text-[#FDBA74]">
              Clé privée — affichée une seule fois
            </label>
            <div className="flex gap-2">
              <input
                id="streambridge-key"
                type="password"
                autoComplete="off"
                readOnly
                value={newToken}
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 font-mono text-xs text-white"
              />
              <button
                type="button"
                onClick={() => void copyToken()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FB923C] px-3 text-xs font-semibold text-[#090B10]"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copiée' : 'Copier'}
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || !status?.externalUrl.startsWith('https://')}
            onClick={() => void createKey()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#FB923C] px-4 py-2.5 text-sm font-semibold text-[#090B10] hover:bg-[#FDBA74] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            {status?.configured ? 'Régénérer la clé' : 'Générer une clé'}
          </button>
          {status?.configured && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void revokeKey()}
              className="rounded-lg border border-red-400/30 px-4 py-2.5 text-sm font-medium text-red-200 hover:bg-red-400/10 disabled:opacity-50"
            >
              Révoquer la clé
            </button>
          )}
        </div>
        {!status?.externalUrl.startsWith('https://') && (
          <p className="text-xs text-[#FDBA74]">
            Saisissez et enregistrez une URL HTTPS publique dans Réseau &amp; Confidentialité pour
            activer le pont.
          </p>
        )}
        {feedback && <p role="status" className="text-sm text-[#FDBA74]">{feedback}</p>}
      </section>
    </div>
  );
}
