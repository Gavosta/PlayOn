import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Megaphone, Search, Trash2 } from 'lucide-react';
import type { AdminAnnouncement } from '../types/media';
import { normalizeSearchText } from '../utils/search';

interface AnnouncementRecipient {
  id: string;
  username: string;
  displayName: string;
}

interface AnnouncementAdminPanelProps {
  authToken: string | null;
}

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error || `Erreur HTTP ${response.status}`);
  }
  return payload;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Impossible de charger les annonces.';
}

export function AnnouncementAdminPanel({ authToken }: AnnouncementAdminPanelProps) {
  const [message, setMessage] = useState('');
  const [audience, setAudience] = useState<'all' | 'selected'>('all');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [duration, setDuration] = useState('30');
  const [durationUnit, setDurationUnit] = useState<'seconds' | 'minutes' | 'hours'>('minutes');
  const [neverExpires, setNeverExpires] = useState(false);
  const [users, setUsers] = useState<AnnouncementRecipient[]>([]);
  const [announcements, setAnnouncements] = useState<AdminAnnouncement[]>([]);
  const [recipientSearch, setRecipientSearch] = useState('');
  const [announcementSearch, setAnnouncementSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');

  const wordCount = useMemo(
    () => message.trim().split(/\s+/u).filter(Boolean).length,
    [message]
  );
  const filteredUsers = useMemo(() => {
    const query = normalizeSearchText(recipientSearch);
    if (!query) return users;
    return users.filter((user) =>
      normalizeSearchText(`${user.displayName} ${user.username}`).includes(query)
    );
  }, [recipientSearch, users]);
  const filteredAnnouncements = useMemo(() => {
    const query = normalizeSearchText(announcementSearch);
    if (!query) return announcements;
    return announcements.filter((announcement) => {
      const recipients =
        announcement.targetUserIds === null
          ? 'Tous les utilisateurs'
          : announcement.targetUserIds
              .map((id) => {
                const user = users.find((candidate) => candidate.id === id);
                return user ? `${user.displayName} ${user.username}` : id;
              })
              .join(' ');
      return normalizeSearchText(`${announcement.message} ${recipients}`).includes(query);
    });
  }, [announcementSearch, announcements, users]);

  const loadAnnouncements = useCallback(async () => {
    if (!authToken) return;
    const response = await fetch('/api/admin/announcements', {
      headers: { Authorization: `Bearer ${authToken}` },
      cache: 'no-store',
    });
    const data = await parseResponse<{
      announcements: AdminAnnouncement[];
      users: AnnouncementRecipient[];
    }>(response);
    setAnnouncements(data.announcements);
    setUsers(data.users);
    setSelectedUserIds((current) => current.filter((id) => data.users.some((user) => user.id === id)));
  }, [authToken]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadAnnouncements()
      .catch((error: unknown) => {
        if (active) setFeedback(getErrorMessage(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadAnnouncements]);

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!authToken || !message.trim() || wordCount > 15) return;
    if (audience === 'selected' && selectedUserIds.length === 0) {
      setFeedback('Sélectionnez au moins un utilisateur.');
      return;
    }

    const parsedDuration = Number(duration);
    const totalSeconds = neverExpires
      ? null
      : Math.round(
          parsedDuration *
            (durationUnit === 'hours' ? 3600 : durationUnit === 'minutes' ? 60 : 1)
        );
    if (
      totalSeconds !== null &&
      (!Number.isInteger(parsedDuration) || parsedDuration < 1 || totalSeconds > 2_592_000)
    ) {
      setFeedback('La durée maximale est de 30 jours.');
      return;
    }

    setSaving(true);
    setFeedback('');
    try {
      const response = await fetch('/api/admin/announcements', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: message.trim(),
          targetUserIds: audience === 'all' ? null : selectedUserIds,
          durationMinutes:
            totalSeconds === null || durationUnit === 'seconds'
              ? null
              : Math.round(totalSeconds / 60),
          durationSeconds:
            totalSeconds !== null && durationUnit === 'seconds' ? totalSeconds : undefined,
        }),
      });
      await parseResponse<{ announcement: AdminAnnouncement }>(response);
      setMessage('');
      setFeedback('Annonce publiée.');
      await loadAnnouncements();
    } catch (error) {
      setFeedback(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (announcementId: string) => {
    if (!authToken) return;
    setFeedback('');
    try {
      const response = await fetch(
        `/api/admin/announcements/${encodeURIComponent(announcementId)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${authToken}` } }
      );
      await parseResponse<{ deleted: boolean }>(response);
      await loadAnnouncements();
    } catch (error) {
      setFeedback(getErrorMessage(error));
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-[#FB923C]/25 bg-[#11151E] p-5 sm:p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-[#FB923C]/15 p-2.5 text-[#FDBA74]">
            <Megaphone className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[#F4F5F7]">Créer une annonce</h2>
            <p className="mt-1 text-sm text-[#9AA3B2]">
              Les annonces actives apparaissent en haut à gauche de PlayOn.
            </p>
          </div>
        </div>

        <form onSubmit={(event) => void handleCreate(event)} className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="announcement-message" className="text-xs font-medium text-[#D1D5DB]">
              Message · maximum 15 mots
            </label>
            <textarea
              id="announcement-message"
              maxLength={240}
              rows={2}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Ex. Nouvelle sélection musicale disponible ce soir."
              className="w-full resize-y rounded-xl border border-white/10 bg-[#090B10] px-3.5 py-3 text-sm text-white placeholder:text-[#687080] focus:border-[#FB923C] focus:outline-none"
            />
            <p className={`text-right text-xs ${wordCount > 15 ? 'text-red-300' : 'text-[#9AA3B2]'}`}>
              {wordCount}/15 mots
            </p>
          </div>

          <fieldset className="space-y-3">
            <legend className="mb-2 text-xs font-medium text-[#D1D5DB]">Destinataires</legend>
            <div className="flex flex-wrap gap-3">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-[#F4F5F7]">
                <input
                  type="radio"
                  name="announcement-audience"
                  checked={audience === 'all'}
                  onChange={() => setAudience('all')}
                  className="accent-[#FB923C]"
                />
                Tous les utilisateurs
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-[#F4F5F7]">
                <input
                  type="radio"
                  name="announcement-audience"
                  checked={audience === 'selected'}
                  onChange={() => setAudience('selected')}
                  className="accent-[#FB923C]"
                />
                Choisir un ou plusieurs
              </label>
            </div>
            {audience === 'selected' && (
              <div className="space-y-2">
                <label className="relative block">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9AA3B2]" />
                  <input
                    name="announcement-recipient-search"
                    type="search"
                    value={recipientSearch}
                    onChange={(event) => setRecipientSearch(event.target.value)}
                    placeholder="Rechercher un destinataire…"
                    aria-label="Rechercher un destinataire"
                    className="w-full rounded-lg border border-white/10 bg-[#090B10] py-2 pl-9 pr-3 text-xs text-[#F4F5F7] placeholder:text-[#687080] focus:border-[#FB923C] focus:outline-none"
                  />
                </label>
                <div className="grid max-h-52 grid-cols-1 gap-2 overflow-y-auto rounded-xl border border-white/[0.08] bg-[#090B10] p-3 sm:grid-cols-2">
                  {filteredUsers.map((user) => (
                    <label
                      key={user.id}
                      className="flex cursor-pointer items-center gap-2 text-sm text-[#D1D5DB]"
                    >
                      <input
                        name={`announcement-recipient-${user.id}`}
                        type="checkbox"
                        checked={selectedUserIds.includes(user.id)}
                        onChange={(event) =>
                          setSelectedUserIds((current) =>
                            event.target.checked
                              ? [...current, user.id]
                              : current.filter((id) => id !== user.id)
                          )
                        }
                        className="accent-[#FB923C]"
                      />
                      <span className="truncate">{user.displayName}</span>
                      <span className="truncate text-xs text-[#8D96A5]">@{user.username}</span>
                    </label>
                  ))}
                  {filteredUsers.length === 0 && (
                    <p className="col-span-full text-xs text-[#9AA3B2]">
                      {users.length === 0
                        ? 'Aucun utilisateur actif à sélectionner.'
                        : 'Aucun destinataire ne correspond à cette recherche.'}
                    </p>
                  )}
                </div>
              </div>
            )}
          </fieldset>

          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-40 flex-1 flex-col gap-1.5 text-xs text-[#D1D5DB]">
              Durée de l’annonce
              <input
                name="announcement-duration"
                type="number"
                min="1"
                max={
                  durationUnit === 'hours'
                    ? '720'
                    : durationUnit === 'minutes'
                      ? '43200'
                      : '2592000'
                }
                value={duration}
                disabled={neverExpires}
                onChange={(event) => setDuration(event.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#090B10] px-3 py-2.5 text-sm text-white disabled:opacity-50"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-[#D1D5DB]">
              Unité
              <select
                name="announcement-duration-unit"
                value={durationUnit}
                disabled={neverExpires}
                onChange={(event) =>
                  setDurationUnit(event.target.value as 'seconds' | 'minutes' | 'hours')
                }
                className="rounded-lg border border-white/10 bg-[#090B10] px-3 py-2.5 text-sm text-white disabled:opacity-50"
              >
                <option value="seconds">Secondes</option>
                <option value="minutes">Minutes</option>
                <option value="hours">Heures</option>
              </select>
            </label>
            <label className="flex cursor-pointer items-center gap-2 pb-2.5 text-sm text-[#D1D5DB]">
              <input
                name="announcement-never-expires"
                type="checkbox"
                checked={neverExpires}
                onChange={(event) => setNeverExpires(event.target.checked)}
                className="accent-[#FB923C]"
              />
              Sans expiration
            </label>
            <button
              type="submit"
              disabled={saving || !message.trim() || wordCount > 15}
              className="rounded-lg bg-[#FB923C] px-4 py-2.5 text-sm font-semibold text-[#090B10] transition hover:bg-[#FDBA74] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Publication…' : 'Publier l’annonce'}
            </button>
          </div>
        </form>
        {feedback && <p role="status" className="text-sm text-[#FDBA74]">{feedback}</p>}
      </section>

      <section className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[#F4F5F7]">Annonces actives</h2>
          <span className="rounded-full bg-[#FB923C]/15 px-2.5 py-1 text-xs text-[#FDBA74]">
            {filteredAnnouncements.length}/{announcements.length}
          </span>
        </div>
        {announcements.length > 0 && (
          <label className="relative mb-4 block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9AA3B2]" />
            <input
              name="announcement-search"
              type="search"
              value={announcementSearch}
              onChange={(event) => setAnnouncementSearch(event.target.value)}
              placeholder="Rechercher une annonce ou un destinataire…"
              aria-label="Rechercher parmi les annonces actives"
              className="w-full rounded-lg border border-white/10 bg-[#090B10] py-2.5 pl-9 pr-3 text-sm text-[#F4F5F7] placeholder:text-[#687080] focus:border-[#FB923C] focus:outline-none"
            />
          </label>
        )}
        {loading ? (
          <p className="text-sm text-[#9AA3B2]">Chargement…</p>
        ) : announcements.length === 0 ? (
          <p className="text-sm text-[#9AA3B2]">Aucune annonce active.</p>
        ) : filteredAnnouncements.length === 0 ? (
          <p className="text-sm text-[#9AA3B2]">
            Aucune annonce ne correspond à « {announcementSearch.trim()} ».
          </p>
        ) : (
          <div className="space-y-2">
            {filteredAnnouncements.map((announcement) => {
              const recipients =
                announcement.targetUserIds === null
                  ? 'Tous les utilisateurs'
                  : announcement.targetUserIds
                      .map((id) => users.find((user) => user.id === id)?.displayName || id)
                      .join(', ');
              return (
                <div
                  key={announcement.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#090B10] p-3"
                >
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-white">{announcement.message}</p>
                    <p className="mt-1 text-xs text-[#9AA3B2]">
                      {recipients} ·{' '}
                      {announcement.expiresAt
                        ? `Expire ${new Date(announcement.expiresAt).toLocaleString('fr-CA')}`
                        : 'Sans expiration'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(announcement.id)}
                    className="shrink-0 rounded-lg p-2 text-[#A7AFBB] transition hover:bg-red-500/10 hover:text-red-300"
                    aria-label="Supprimer l’annonce"
                    title="Supprimer l’annonce"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
