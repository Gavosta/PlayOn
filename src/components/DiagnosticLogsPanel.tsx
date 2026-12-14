import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bug, RefreshCw, Search, Trash2 } from 'lucide-react';
import { normalizeSearchText } from '../utils/search';

interface DiagnosticLogEntry {
  id: string;
  timestamp: number;
  username: string;
  userId: string;
  platform: string;
  appVersion: string;
  kind: 'runtime-error' | 'unhandled-rejection' | 'server-error';
  message: string;
  stack?: string;
  route?: string;
}

interface DiagnosticLogsResponse {
  entries: DiagnosticLogEntry[];
  lastIncidentAt: number | null;
  clearsAfter: number | null;
  collectionEnabled: boolean;
}

interface DiagnosticLogsPanelProps {
  authToken: string | null;
}

function formatTimestamp(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
}

export function DiagnosticLogsPanel({ authToken }: DiagnosticLogsPanelProps) {
  const [data, setData] = useState<DiagnosticLogsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredEntries = useMemo(() => {
    const query = normalizeSearchText(searchQuery);
    if (!query) return data?.entries || [];
    return (data?.entries || []).filter((entry) =>
      normalizeSearchText(
        [
          entry.message,
          entry.username,
          entry.userId,
          entry.platform,
          entry.appVersion,
          entry.kind,
          entry.stack,
          entry.route,
        ]
          .filter(Boolean)
          .join(' ')
      ).includes(query)
    );
  }, [data?.entries, searchQuery]);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const response = await fetch('/api/admin/diagnostics', { headers, cache: 'no-store' });
      const payload = (await response.json().catch(() => ({}))) as
        | DiagnosticLogsResponse
        | { error?: string };
      if (!response.ok) {
        setError(
          'error' in payload
            ? payload.error || 'Impossible de charger les journaux.'
            : 'Impossible de charger les journaux.'
        );
        return;
      }
      setData(payload as DiagnosticLogsResponse);
    } catch {
      setError('Erreur réseau lors du chargement des journaux.');
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void loadLogs();
    const timer = window.setInterval(() => void loadLogs(), 15_000);
    return () => window.clearInterval(timer);
  }, [loadLogs]);

  const clearLogs = async () => {
    if (!window.confirm('Effacer tous les journaux de diagnostic du serveur ?')) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const response = await fetch('/api/admin/diagnostics', { method: 'DELETE', headers });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error || 'Impossible de supprimer les journaux.');
        return;
      }
      setFeedback('Les journaux de diagnostic ont été effacés.');
      await loadLogs();
    } catch {
      setError('Erreur réseau lors de la suppression des journaux.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-[#11151E] border border-white/[0.08] p-5">
        <div className="flex items-start gap-3">
          <span className="p-2.5 rounded-xl bg-[#FB923C]/15 text-[#FB923C]">
            <Bug className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-[#F4F5F7]">Journaux de diagnostic</h2>
            <p className="text-xs text-[#9AA3B2] mt-1">
              Erreurs techniques récentes envoyées par les clients connectés et le serveur.
              Conservation jusqu’à 24 h après le dernier incident.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading || busy}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[#171C28] border border-white/[0.1] text-xs text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
          <button
            type="button"
            onClick={() => void clearLogs()}
            disabled={busy || loading || !data?.entries.length}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5] hover:bg-[#EF4444]/20 cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {busy ? 'Suppression…' : 'Vider le cache des logs'}
          </button>
        </div>
      </div>

      <p className="text-[11px] text-[#9AA3B2]">
        Cette action efface uniquement les journaux de diagnostic du serveur, pas le cache du
        navigateur ni les données de l’application. Les rapports contiennent un identifiant de
        compte, la plateforme, la version et le détail technique de l’erreur.
      </p>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]"
        >
          {error}
        </div>
      )}
      {feedback && (
        <div
          role="status"
          className="rounded-xl border border-[#22C55E]/30 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]"
        >
          {feedback}
        </div>
      )}
      {data && (
        <p className={`text-xs ${data.collectionEnabled ? 'text-[#22C55E]' : 'text-[#FDE047]'}`}>
          {data.collectionEnabled
            ? 'Collecte des rapports techniques activée.'
            : 'Zéro télémétrie est activé : aucun nouvel incident ne sera transmis aux journaux.'}
        </p>
      )}
      {data?.lastIncidentAt && (
        <p className="text-xs text-[#9AA3B2]">
          Dernier incident :{' '}
          <span className="text-[#F4F5F7]">{formatTimestamp(data.lastIncidentAt)}</span>
          {data.clearsAfter && <> · purge prévue après {formatTimestamp(data.clearsAfter)}</>}
        </p>
      )}

      {Boolean(data?.entries.length) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9AA3B2]" />
            <input
              name="diagnostic-logs-search"
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Rechercher dans les journaux…"
              aria-label="Rechercher dans les journaux de diagnostic"
              className="w-full rounded-lg border border-white/10 bg-[#090B10] py-2.5 pl-9 pr-3 text-sm text-[#F4F5F7] placeholder:text-[#687080] focus:border-[#FB923C] focus:outline-none"
            />
          </label>
          <span className="text-xs tabular-nums text-[#9AA3B2]">
            {filteredEntries.length}/{data?.entries.length || 0} incidents
          </span>
        </div>
      )}

      {!loading && data?.entries.length === 0 && !error && (
        <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-8 text-center text-sm text-[#9AA3B2]">
          Aucun incident enregistré.
        </div>
      )}

      {data?.entries.length && filteredEntries.length === 0 && (
        <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-8 text-center text-sm text-[#9AA3B2]">
          Aucun incident ne correspond à « {searchQuery.trim()} ».
        </div>
      )}

      {filteredEntries.map((entry) => (
        <article
          key={entry.id}
          className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#F4F5F7] break-words">{entry.message}</p>
              <p className="mt-1 text-[11px] text-[#9AA3B2]">
                {entry.username} · {entry.userId} · {entry.platform} · v{entry.appVersion || 'inconnue'}
                {entry.route ? ` · ${entry.route}` : ''}
              </p>
            </div>
            <time className="text-[11px] text-[#9AA3B2] shrink-0">{formatTimestamp(entry.timestamp)}</time>
          </div>
          {entry.stack && (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[#090B10] p-3 text-[11px] text-[#D1D5DB]">
              {entry.stack}
            </pre>
          )}
        </article>
      ))}
    </section>
  );
}
