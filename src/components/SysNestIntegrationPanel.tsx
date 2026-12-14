import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, ShieldCheck } from 'lucide-react';

interface SysNestIntegrationPanelProps {
  authToken: string | null;
}

interface IntegrationStatus {
  configured: boolean;
  createdAt: number | null;
  allowedLibraryRootCount: number;
}

async function readJson<T>(response: Response): Promise<T> {
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `Erreur HTTP ${response.status}`);
  return data;
}

export function SysNestIntegrationPanel({ authToken }: SysNestIntegrationPanelProps) {
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [newToken, setNewToken] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!authToken) return;
    const response = await fetch('/api/admin/integrations/sysnest', {
      headers: { Authorization: `Bearer ${authToken}` },
      cache: 'no-store',
    });
    setStatus(await readJson<IntegrationStatus>(response));
  }, [authToken]);

  useEffect(() => {
    void loadStatus().catch((error: unknown) =>
      setFeedback(error instanceof Error ? error.message : 'Impossible de charger le pont SysNest.')
    );
  }, [loadStatus]);

  const createKey = async () => {
    if (!authToken) return;
    if (
      status?.configured &&
      !window.confirm('La nouvelle clé révoquera celle de SysNest. Continuer?')
    ) {
      return;
    }
    setBusy(true);
    setFeedback('');
    setNewToken('');
    try {
      const response = await fetch('/api/admin/integrations/sysnest/key', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const result = await readJson<{ token: string }>(response);
      setNewToken(result.token);
      setFeedback('Clé créée. Copiez-la dans SysNest; elle ne sera plus affichée ensuite.');
      await loadStatus();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Impossible de créer la clé.');
    } finally {
      setBusy(false);
    }
  };

  const revokeKey = async () => {
    if (!authToken || !window.confirm('Révoquer la clé désactivera le pont SysNest. Continuer?')) {
      return;
    }
    setBusy(true);
    setFeedback('');
    try {
      const response = await fetch('/api/admin/integrations/sysnest/key', {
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
    <section className="rounded-2xl border border-sky-500/25 bg-[#11151E] p-5 sm:p-6 space-y-4">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-sky-500/15 p-2.5 text-sky-300">
          <KeyRound className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-[#F4F5F7]">Connexion SysNest</h2>
          <p className="mt-1 text-sm leading-relaxed text-[#9AA3B2]">
            Clé dédiée à la bibliothèque PlayOn : navigation des dossiers médias enregistrés,
            import, renommage et suppression. Aucun accès aux autres dossiers ni aux commandes système.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#090B10] p-3.5">
        <div>
          <p className="text-xs text-[#9AA3B2]">État du pont</p>
          <p className={`mt-1 inline-flex items-center gap-1.5 text-sm font-medium ${status?.configured ? 'text-emerald-300' : 'text-amber-300'}`}>
            <ShieldCheck className="h-4 w-4" />
            {status?.configured ? 'Clé configurée' : 'Pas encore connecté'}
          </p>
          <p className="mt-1 text-xs text-[#9AA3B2]">
            {status?.allowedLibraryRootCount ?? 1} racine(s) de bibliothèque PlayOn autorisée(s)
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void createKey()}
            className="min-h-10 rounded-lg bg-sky-500 px-3.5 text-xs font-semibold text-slate-950 disabled:opacity-50"
          >
            {status?.configured ? 'Remplacer la clé' : 'Générer une clé'}
          </button>
          {status?.configured && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void revokeKey()}
              className="min-h-10 rounded-lg border border-red-500/30 px-3.5 text-xs font-semibold text-red-300 disabled:opacity-50"
            >
              Révoquer
            </button>
          )}
        </div>
      </div>

      {newToken && (
        <div className="space-y-2 rounded-xl border border-sky-500/40 bg-sky-500/10 p-4">
          <label htmlFor="sysnest-integration-key" className="text-xs font-semibold text-sky-200">
            Clé privée — affichée une seule fois
          </label>
          <div className="flex gap-2">
            <input
              id="sysnest-integration-key"
              type="password"
              autoComplete="off"
              readOnly
              value={newToken}
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 font-mono text-xs text-white"
            />
            <button
              type="button"
              onClick={() => void copyToken()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-3 text-xs font-semibold text-slate-950"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copiée' : 'Copier'}
            </button>
          </div>
        </div>
      )}

      {feedback && <p role="status" className="text-xs text-[#D1D5DB]">{feedback}</p>}
    </section>
  );
}
