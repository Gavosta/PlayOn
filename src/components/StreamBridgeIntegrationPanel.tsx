import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Music2, RefreshCw, ShieldCheck, Trash2, Users } from 'lucide-react';

interface StreamBridgeIntegrationPanelProps {
  authToken: string | null;
}

interface StreamBridgeUserStatus {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'user';
  canAccessMusic: boolean;
  hasKey: boolean;
  createdAt: number | null;
  lastUsedAt: number | null;
  musicTrackCount: number;
  sharedPlaylistCount: number;
  pendingPlaylistSyncCount: number;
  lastPlaylistSyncAt: number | null;
}

interface IntegrationStatus {
  configured: boolean;
  createdAt: number | null;
  externalUrl: string;
  musicTrackCount: number;
  sharedPlaylistCount: number;
  pendingPlaylistSyncCount?: number;
  lastPlaylistSyncAt?: number | null;
  users?: StreamBridgeUserStatus[];
}

interface GeneratedKeyNotice {
  userId: string;
  displayName: string;
  token: string;
}

function formatSyncDate(timestamp?: number | null): string {
  if (!timestamp || !Number.isFinite(timestamp)) return 'Aucune synchro enregistrée';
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
  const [generatedKey, setGeneratedKey] = useState<GeneratedKeyNotice | null>(null);
  const [feedback, setFeedback] = useState('');
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{ userId: string; action: 'rotate' | 'revoke' } | null>(null);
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

  const createKey = async (user: StreamBridgeUserStatus) => {
    if (!authToken) return;
    if (
      user.hasKey &&
      !(pendingAction?.userId === user.id && pendingAction.action === 'rotate')
    ) {
      setPendingAction({ userId: user.id, action: 'rotate' });
      return;
    }
    setPendingAction(null);
    setBusyUserId(user.id);
    setFeedback('');
    setGeneratedKey(null);
    setCopied(false);
    try {
      const response = await fetch('/api/admin/integrations/streambridge/key', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ userId: user.id }),
      });
      const result = await readJson<{ token: string; userId: string; displayName?: string }>(
        response
      );
      setGeneratedKey({
        userId: result.userId,
        displayName: result.displayName || user.displayName,
        token: result.token,
      });
      setFeedback(
        `Clé créée pour ${result.displayName || user.displayName}. Copiez-la maintenant dans StreamBridge ; elle ne sera plus affichée ensuite.`
      );
      await loadStatus();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Impossible de créer la clé.');
    } finally {
      setBusyUserId(null);
    }
  };

  const revokeKey = async (user: StreamBridgeUserStatus) => {
    if (!authToken) return;
    if (!(pendingAction?.userId === user.id && pendingAction.action === 'revoke')) {
      setPendingAction({ userId: user.id, action: 'revoke' });
      return;
    }
    setPendingAction(null);
    setBusyUserId(user.id);
    setFeedback('');
    try {
      const response = await fetch(
        `/api/admin/integrations/streambridge/key?userId=${encodeURIComponent(user.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${authToken}` },
        }
      );
      await readJson<{ revoked: boolean }>(response);
      if (generatedKey?.userId === user.id) {
        setGeneratedKey(null);
      }
      setFeedback(`Clé révoquée pour ${user.displayName}.`);
      await loadStatus();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Impossible de révoquer la clé.');
    } finally {
      setBusyUserId(null);
    }
  };

  const copyToken = async () => {
    if (!generatedKey?.token) return;
    await navigator.clipboard.writeText(generatedKey.token);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const users = status?.users || [];
  const activeKeyCount = users.filter((user) => user.hasKey).length;
  const hasHttpsUrl = Boolean(status?.externalUrl.startsWith('https://'));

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
              Chaque utilisateur dispose de sa propre clé privée StreamBridge : le serveur reconnaît
              automatiquement le compte correspondant et isole ses playlists sans jamais les
              mélanger avec celles des autres utilisateurs.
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
            <p className="text-xs text-[#9AA3B2]">Clés privées actives</p>
            <p className={`mt-1 inline-flex items-center gap-1.5 text-sm font-medium ${activeKeyCount > 0 ? 'text-[#86EFAC]' : 'text-[#FDBA74]'}`}>
              <ShieldCheck className="h-4 w-4" />
              {activeKeyCount > 0
                ? `${activeKeyCount} clé${activeKeyCount > 1 ? 's' : ''} utilisateur configurée${activeKeyCount > 1 ? 's' : ''}`
                : 'Aucune clé configurée'}
            </p>
            {status && (
              <p className="mt-1 text-xs text-[#9AA3B2]">
                {status.musicTrackCount} morceau(x) dans la bibliothèque Musique
              </p>
            )}
          </div>
        </div>

        {generatedKey && (
          <div className="space-y-2 rounded-xl border border-[#FB923C]/40 bg-[#FB923C]/10 p-4">
            <label htmlFor="streambridge-key" className="text-xs font-semibold text-[#FDBA74]">
              Clé privée de {generatedKey.displayName} — affichée une seule fois
            </label>
            <div className="flex gap-2">
              <input
                id="streambridge-key"
                type="password"
                autoComplete="off"
                readOnly
                value={generatedKey.token}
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

        <div className="space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F4F5F7]">
            <Users className="h-4 w-4 text-[#FDBA74]" />
            <span>Clés privées par utilisateur</span>
          </div>

          {users.length === 0 ? (
            <p className="rounded-xl border border-white/[0.06] bg-[#090B10] p-4 text-sm text-[#9AA3B2]">
              Aucun compte actif trouvé.
            </p>
          ) : (
            <div className="space-y-2.5">
              {users.map((user) => {
                const isBusy = busyUserId === user.id;
                const confirmingRotate =
                  pendingAction?.userId === user.id && pendingAction.action === 'rotate';
                const confirmingRevoke =
                  pendingAction?.userId === user.id && pendingAction.action === 'revoke';

                return (
                  <div
                    key={user.id}
                    className="flex flex-col gap-3 rounded-xl border border-white/[0.06] bg-[#090B10] p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-[#F4F5F7]">{user.displayName}</span>
                        <span className="text-xs text-[#9AA3B2]">@{user.username}</span>
                        <span className="rounded border border-white/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[#CBD5E1]">
                          {user.role === 'admin' ? 'Admin' : 'Membre'}
                        </span>
                        {user.hasKey && (
                          <span className="text-xs font-medium text-[#86EFAC]">Clé active</span>
                        )}
                      </div>
                      <p className="text-xs text-[#9AA3B2]">
                        {user.canAccessMusic ? (
                          <>
                            {user.musicTrackCount} morceau(x) · {user.sharedPlaylistCount}{' '}
                            playlist(s)
                            {user.pendingPlaylistSyncCount > 0
                              ? ` · ${user.pendingPlaylistSyncCount} en attente`
                              : ''}
                            {' · '}
                            {formatSyncDate(user.lastPlaylistSyncAt)}
                          </>
                        ) : (
                          'Accès Musique désactivé — activez-le dans la gestion des utilisateurs.'
                        )}
                      </p>
                      {user.hasKey && user.createdAt && (
                        <p className="text-[11px] text-[#64748B]">
                          Créée le {formatSyncDate(user.createdAt)}
                          {user.lastUsedAt ? ` · Utilisée le ${formatSyncDate(user.lastUsedAt)}` : ''}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {confirmingRotate ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void createKey(user)}
                            className="rounded-lg bg-[#FB923C] px-3 py-1.5 text-xs font-semibold text-[#090B10] disabled:opacity-50"
                          >
                            Confirmer
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setPendingAction(null)}
                            className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#CBD5E1]"
                          >
                            Annuler
                          </button>
                        </>
                      ) : confirmingRevoke ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void revokeKey(user)}
                            className="rounded-lg bg-red-500/90 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                          >
                            Confirmer révocation
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setPendingAction(null)}
                            className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#CBD5E1]"
                          >
                            Annuler
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isBusy || !hasHttpsUrl || !user.canAccessMusic}
                            onClick={() => void createKey(user)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#FB923C] px-3 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#FDBA74] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {isBusy ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <KeyRound className="h-3.5 w-3.5" />
                            )}
                            {user.hasKey ? 'Régénérer' : 'Créer une clé'}
                          </button>
                          {user.hasKey && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void revokeKey(user)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-400/30 px-3 py-2 text-xs font-medium text-red-200 hover:bg-red-400/10 disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Révoquer
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.06] bg-[#090B10] p-4 text-sm leading-relaxed text-[#D1D5DB]">
          <p className="font-semibold text-[#F4F5F7]">Isolation et synchronisation bidirectionnelle</p>
          <p className="mt-1">
            Chaque clé privée ne donne accès qu’au catalogue autorisé et aux playlists de son
            propriétaire. PlayOn conserve toujours les playlists sur le serveur (seule une
            suppression manuelle dans PlayOn les retire), ce qui permet à tout utilisateur qui
            installe ou réinstalle StreamBridge de récupérer ses playlists.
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

        {!hasHttpsUrl && (
          <p className="text-xs text-[#FDBA74]">
            Saisissez et enregistrez une URL HTTPS publique dans Réseau &amp; Confidentialité pour
            activer la création de clés.
          </p>
        )}
        {feedback && <p role="status" className="text-sm text-[#FDBA74]">{feedback}</p>}
      </section>
    </div>
  );
}
