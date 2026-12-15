import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CalendarClock,
  Cast,
  Check,
  Compass,
  Download,
  Eye,
  EyeOff,
  Film,
  Folder,
  History,
  KeyRound,
  Layers,
  ListChecks,
  Music,
  Play,
  Search,
  Shield,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  Users,
  UserX,
  X,
} from 'lucide-react';
import type {
  ClientPermissions,
  MediaCategory,
  MediaItem,
  PublicUser,
} from '../types/media';
import { formatHistoryTimestamp, getFastCoverUrl } from '../utils/format';

const ALL_CATEGORIES: MediaCategory[] = [
  'Film',
  'Séries',
  'Musique',
  'Documentaire',
  'Animation',
  'Podcast',
  'Personnel',
];

const DEFAULT_CLIENT_PERMISSIONS: ClientPermissions = {
  canWatchMedia: true,
  canAccessMusic: false,
  canDownloadOffline: true,
  canCastTv: true,
  canUseWatchParty: true,
  canManageProfiles: true,
  canChangeTranscode: true,
  canViewHistory: true,
  canSeeDiscover: true,
};

function resolvePermissionsState(perms?: ClientPermissions | null): ClientPermissions {
  return {
    canWatchMedia: perms?.canWatchMedia !== false,
    canAccessMusic: perms?.canAccessMusic === true,
    canDownloadOffline: perms?.canDownloadOffline !== false,
    canCastTv: perms?.canCastTv !== false,
    canUseWatchParty: perms?.canUseWatchParty !== false,
    canManageProfiles: perms?.canManageProfiles !== false,
    canChangeTranscode: perms?.canChangeTranscode !== false,
    canViewHistory: perms?.canViewHistory !== false,
    canSeeDiscover: perms?.canSeeDiscover !== false,
  };
}

interface ClientAccessControlModalProps {
  user: PublicUser | null;
  authToken: string | null;
  catalog: MediaItem[];
  onClose: () => void;
  onUpdated: (updated: PublicUser) => void;
  onDeleted: (deletedId: string) => void;
}

export function getRemainingAccessInfo(user: PublicUser): {
  expired: boolean;
  daysLeft: number | null;
  label: string;
} {
  if (!user.accessExpiresAt) {
    return { expired: false, daysLeft: null, label: 'Accès illimité' };
  }
  const expMs = Date.parse(user.accessExpiresAt);
  if (!Number.isFinite(expMs)) {
    return { expired: false, daysLeft: null, label: 'Accès illimité' };
  }
  const diffMs = expMs - Date.now();
  if (diffMs <= 0) {
    return { expired: true, daysLeft: 0, label: 'Accès expiré' };
  }
  const daysLeft = Math.max(1, Math.ceil(diffMs / 86_400_000));
  return {
    expired: false,
    daysLeft,
    label: `${daysLeft} jour${daysLeft > 1 ? 's' : ''} restant${daysLeft > 1 ? 's' : ''}`,
  };
}

export function ClientAccessControlModal({
  user,
  authToken,
  catalog,
  onClose,
  onUpdated,
  onDeleted,
}: ClientAccessControlModalProps) {
  const [status, setStatus] = useState<'active' | 'suspended'>('active');
  const [limitMode, setLimitMode] = useState<'unlimited' | 'days'>('unlimited');
  const [daysInput, setDaysInput] = useState<string>('30');

  const [restrictCategories, setRestrictCategories] = useState(false);
  const [selectedCategories, setSelectedCategories] = useState<MediaCategory[]>(ALL_CATEGORIES);

  const [restrictMedia, setRestrictMedia] = useState(false);
  const [selectedMediaIds, setSelectedMediaIds] = useState<string[]>([]);
  const [mediaSearch, setMediaSearch] = useState('');
  const [mediaCatFilter, setMediaCatFilter] = useState<'Toutes' | MediaCategory>('Toutes');
  const [mediaSourceFilter, setMediaSourceFilter] = useState<string>('Tous');
  const ACCESS_LIST_PAGE_SIZE = 40;
  const [visibleMediaLimit, setVisibleMediaLimit] = useState(ACCESS_LIST_PAGE_SIZE);
  const [permissions, setPermissions] = useState<ClientPermissions>(DEFAULT_CLIENT_PERMISSIONS);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  const [savingAccess, setSavingAccess] = useState(false);
  const [adjustingDays, setAdjustingDays] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    setStatus(user.status);
    if (user.accessExpiresAt) {
      const rem = getRemainingAccessInfo(user);
      setLimitMode('days');
      setDaysInput(String(rem.daysLeft && rem.daysLeft > 0 ? rem.daysLeft : user.accessDaysLimit || 7));
    } else {
      setLimitMode('unlimited');
      setDaysInput('30');
    }

    if (Array.isArray(user.allowedCategories)) {
      setRestrictCategories(true);
      setSelectedCategories(user.allowedCategories);
    } else {
      setRestrictCategories(false);
      setSelectedCategories(ALL_CATEGORIES);
    }

    if (Array.isArray(user.allowedMediaIds)) {
      setRestrictMedia(true);
      setSelectedMediaIds(user.allowedMediaIds);
    } else {
      setRestrictMedia(false);
      setSelectedMediaIds([]);
    }

    setPermissions(resolvePermissionsState(user.permissions));
    setMediaSearch('');
    setMediaCatFilter('Toutes');
    setMediaSourceFilter('Tous');
    setNewPassword('');
    setConfirmPassword('');
    setShowPass(false);
    setConfirmDelete(false);
    setFeedback('');
    setError('');
  }, [user]);

  const sourceOptions = useMemo(() => {
    const labels = new Set<string>();
    for (const item of catalog) {
      labels.add(
        item.sourceLabel || (item.originType === 'upload' ? 'Import manuel' : 'Dossier hôte')
      );
    }
    return Array.from(labels).sort((a, b) => a.localeCompare(b));
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = mediaSearch.trim().toLowerCase();
    return catalog.filter((item) => {
      if (restrictCategories && !selectedCategories.includes(item.category)) {
        return false;
      }
      if (mediaCatFilter !== 'Toutes' && item.category !== mediaCatFilter) {
        return false;
      }
      const itemSource =
        item.sourceLabel || (item.originType === 'upload' ? 'Import manuel' : 'Dossier hôte');
      if (mediaSourceFilter !== 'Tous' && itemSource !== mediaSourceFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.seriesName || '').toLowerCase().includes(q) ||
        (item.artistName || '').toLowerCase().includes(q) ||
        itemSource.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [
    catalog,
    mediaSearch,
    mediaCatFilter,
    mediaSourceFilter,
    restrictCategories,
    selectedCategories,
  ]);

  useEffect(() => {
    setVisibleMediaLimit(ACCESS_LIST_PAGE_SIZE);
  }, [user, mediaSearch, mediaCatFilter, mediaSourceFilter, restrictCategories, selectedCategories]);

  if (!user) return null;

  const remaining = getRemainingAccessInfo(user);

  const toggleCategory = (cat: MediaCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const toggleMediaId = (id: string) => {
    setSelectedMediaIds((prev) =>
      prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id]
    );
  };

  const togglePermission = (key: keyof ClientPermissions) => {
    setPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSaveAccess = async () => {
    setSavingAccess(true);
    setError('');
    setFeedback('');
    try {
      const parsedDays = Math.max(1, Math.min(3650, Math.round(Number(daysInput) || 1)));
      const payload: Record<string, unknown> = {
        status,
        accessDaysLimit: limitMode === 'unlimited' ? null : parsedDays,
        allowedCategories: restrictCategories ? selectedCategories : null,
        allowedMediaIds: restrictMedia ? selectedMediaIds : null,
        permissions,
      };

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch(`/api/users/${encodeURIComponent(user.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Impossible d’enregistrer les contrôles client.');
        return;
      }
      onUpdated(data.user);
      setFeedback('Contrôles d’accès enregistrés et appliqués immédiatement.');
    } catch {
      setError('Erreur réseau lors de la sauvegarde.');
    } finally {
      setSavingAccess(false);
    }
  };

  const handleAdjustDaysImmediate = async (mode: { delta?: number; setUnlimited?: boolean; exactDays?: number }) => {
    setAdjustingDays(true);
    setError('');
    setFeedback('');
    try {
      const payload: Record<string, unknown> = mode.setUnlimited
        ? { accessDaysLimit: null }
        : typeof mode.exactDays === 'number'
          ? { accessDaysLimit: Math.max(1, Math.min(3650, Math.round(mode.exactDays))) }
          : { adjustDaysDelta: mode.delta || 0 };

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch(`/api/users/${encodeURIComponent(user.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Impossible d’ajuster la durée d’accès.');
        return;
      }
      onUpdated(data.user);
      if (data.user.accessExpiresAt) {
        const nextRem = getRemainingAccessInfo(data.user);
        setLimitMode('days');
        setDaysInput(String(nextRem.daysLeft || 1));
        setFeedback(`Durée d’accès ajustée : ${nextRem.label}.`);
      } else {
        setLimitMode('unlimited');
        setFeedback('Durée d’accès passée à Indéfini (illimité).');
      }
    } catch {
      setError('Erreur réseau lors de l’ajustement de la durée.');
    } finally {
      setAdjustingDays(false);
    }
  };

  const handleQuickSuspendToggle = async () => {
    const nextStatus = status === 'active' ? 'suspended' : 'active';
    setStatus(nextStatus);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/users/${encodeURIComponent(user.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (res.ok && data.user) {
        onUpdated(data.user);
        setFeedback(
          nextStatus === 'suspended'
            ? 'Le compte client a été suspendu immédiatement.'
            : 'Le compte client a été réactivé.'
        );
      } else {
        setStatus(user.status);
        setError(data.error || 'Impossible de modifier le statut.');
      }
    } catch {
      setStatus(user.status);
      setError('Erreur réseau lors du changement de statut.');
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    if (newPassword.length < 6) {
      setError('Le mot de passe doit contenir au moins 6 caractères.');
      return;
    }
    if (confirmPassword && newPassword !== confirmPassword) {
      setError('Les deux mots de passe ne correspondent pas.');
      return;
    }
    setSavingPassword(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/users/${encodeURIComponent(user.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ newPassword }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Impossible de modifier le mot de passe.');
        return;
      }
      setNewPassword('');
      setConfirmPassword('');
      onUpdated(data.user);
      setFeedback('Nouveau mot de passe enregistré. L’ancienne session client a été révoquée.');
    } catch {
      setError('Erreur réseau lors du changement de mot de passe.');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    setError('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/users/${encodeURIComponent(user.id)}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || 'Impossible de supprimer ce compte client.');
        return;
      }
      onDeleted(user.id);
      onClose();
    } catch {
      setError('Erreur réseau lors de la suppression.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={`Contrôle client ${user.displayName}`}
    >
      <div className="w-full max-w-3xl max-h-[92dvh] bg-[#11151E] border border-white/10 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4 bg-[#0D1017]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full playon-gradient-bg text-[#090B10] font-bold text-sm flex items-center justify-center shrink-0">
              {user.displayName.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[#F4F5F7] truncate">
                  Contrôle client · {user.displayName}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                    status === 'active'
                      ? 'bg-[#22C55E]/15 text-[#22C55E]'
                      : 'bg-[#EF4444]/15 text-[#EF4444]'
                  }`}
                >
                  {status === 'active' ? 'Actif' : 'Suspendu'}
                </span>
              </div>
              <p className="text-xs font-mono text-[#9AA3B2] truncate">
                @{user.username} · {remaining.label}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto playon-scroll p-5 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 text-xs text-[#FCA5A5]">
              {error}
            </div>
          )}
          {feedback && (
            <div className="p-3 rounded-xl bg-[#22C55E]/15 border border-[#22C55E]/35 text-xs text-[#86EFAC] flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{feedback}</span>
            </div>
          )}

          {/* 1. Suspendre / Réactiver le compte */}
          <section className="p-4 rounded-xl bg-[#090B10] border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#FB923C]" />
                <span>Statut du compte client</span>
              </h3>
              <p className="text-xs text-[#9AA3B2]">
                {status === 'active'
                  ? 'Le client peut se connecter et lire les médias autorisés.'
                  : 'Compte bloqué : le client ne peut plus se connecter ni lancer de flux.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleQuickSuspendToggle}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
                status === 'active'
                  ? 'bg-[#EF4444]/15 border border-[#EF4444]/35 text-[#FCA5A5] hover:bg-[#EF4444]/25'
                  : 'bg-[#22C55E] text-[#090B10] hover:bg-[#34D399]'
              }`}
            >
              {status === 'active' ? (
                <>
                  <UserX className="w-4 h-4" />
                  <span>Suspendre le compte</span>
                </>
              ) : (
                <>
                  <UserCheck className="w-4 h-4" />
                  <span>Réactiver le compte</span>
                </>
              )}
            </button>
          </section>

          {/* 2. Durée d'accès au serveur (Indéfini ou X jours + ajustement) */}
          <section className="p-4 rounded-xl bg-[#090B10] border border-white/[0.07] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-[#FB923C]" />
                  <span>Durée d’accès au serveur (Indéfini ou X jours)</span>
                </h3>
                <p className="text-xs text-[#9AA3B2]">
                  Donnez un accès indéfini ou limité à X jours, et ajustez la durée à tout moment.
                </p>
              </div>
              <span
                className={`text-xs font-mono tabular-nums shrink-0 ${
                  !user.accessExpiresAt
                    ? 'text-[#22C55E]'
                    : remaining.expired
                      ? 'text-[#FCA5A5]'
                      : 'text-[#FDBA74]'
                }`}
              >
                {!user.accessExpiresAt
                  ? 'Indéfini (illimité)'
                  : remaining.expired
                    ? 'Accès expiré'
                    : `${remaining.label} · Expire le ${formatHistoryTimestamp(Date.parse(user.accessExpiresAt))}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setLimitMode('unlimited')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  limitMode === 'unlimited'
                    ? 'playon-btn-primary'
                    : 'bg-[#11151E] border border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                }`}
              >
                Indéfini
              </button>
              <div
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${
                  limitMode === 'days'
                    ? 'border-[#FB923C]/60 bg-[#FB923C]/10'
                    : 'border-white/10 bg-[#11151E]'
                }`}
              >
                <input
                  id="client-days-limit"
                  type="number"
                  min={1}
                  max={3650}
                  value={daysInput}
                  onFocus={() => setLimitMode('days')}
                  onChange={(e) => {
                    setLimitMode('days');
                    setDaysInput(e.target.value);
                  }}
                  aria-label="Nombre de jours d’accès"
                  className="w-20 bg-transparent text-center text-xs font-mono tabular-nums text-[#F4F5F7] focus:outline-none"
                />
                <label className="text-xs text-[#D1D5DB]" htmlFor="client-days-limit">
                  jours
                </label>
              </div>
              {limitMode === 'days' && (
                <button
                  type="button"
                  disabled={adjustingDays}
                  onClick={() =>
                    handleAdjustDaysImmediate({ exactDays: Number(daysInput) || 1 })
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/15 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
                >
                  Appliquer {Math.max(1, Math.round(Number(daysInput) || 1))} j
                </button>
              )}
            </div>

            <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#9AA3B2] mr-1">Ajuster immédiatement :</span>
              {[-7, -1, 1, 7, 30].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  disabled={adjustingDays}
                  onClick={() => handleAdjustDaysImmediate({ delta })}
                  className="px-2.5 py-1 rounded-lg bg-[#11151E] border border-white/10 text-[11px] font-mono tabular-nums text-[#D1D5DB] hover:border-[#FB923C] hover:text-[#FDBA74] cursor-pointer disabled:opacity-50"
                >
                  {delta > 0 ? `+${delta} j` : `${delta} j`}
                </button>
              ))}
              {user.accessExpiresAt && (
                <button
                  type="button"
                  disabled={adjustingDays}
                  onClick={() => handleAdjustDaysImmediate({ setUnlimited: true })}
                  className="px-2.5 py-1 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/35 text-[11px] font-medium text-[#86EFAC] hover:bg-[#22C55E]/25 cursor-pointer disabled:opacity-50"
                >
                  Passer à Indéfini
                </button>
              )}
            </div>
          </section>

          {/* 3. Accès à toutes les catégories : Oui / Non */}
          <section className="p-4 rounded-xl bg-[#090B10] border border-white/[0.07] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#FB923C]" />
                  <span>Accès à toutes les catégories : {restrictCategories ? 'Non' : 'Oui'}</span>
                </h3>
                <p className="text-xs text-[#9AA3B2]">
                  Choisissez « Oui » pour ouvrir toutes les catégories ou « Non » pour sélectionner précisément les catégories autorisées.
                </p>
              </div>
              <div className="flex items-center gap-1 bg-[#11151E] p-1 rounded-lg border border-white/[0.06] shrink-0">
                <button
                  type="button"
                  onClick={() => setRestrictCategories(false)}
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    !restrictCategories
                      ? 'playon-btn-primary'
                      : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                  }`}
                >
                  Oui (Toutes)
                </button>
                <button
                  type="button"
                  onClick={() => setRestrictCategories(true)}
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    restrictCategories
                      ? 'playon-btn-primary'
                      : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                  }`}
                >
                  Non (Restreindre)
                </button>
              </div>
            </div>

            {restrictCategories && (
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-wrap gap-2">
                  {ALL_CATEGORIES.map((cat) => {
                    const checked = selectedCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => toggleCategory(cat)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#FB923C]/20 border-[#FB923C]/50 text-[#FDBA74]'
                            : 'bg-[#11151E] border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                            checked
                              ? 'bg-[#FB923C] border-[#FB923C] text-[#090B10]'
                              : 'border-white/25'
                          }`}
                        >
                          {checked && <Check className="w-2.5 h-2.5" />}
                        </span>
                        <span>{cat}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSelectedCategories(['Musique', 'Podcast'])}
                    className="text-[#FDBA74] hover:underline cursor-pointer"
                  >
                    Audio uniquement (Musique &amp; Podcast)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCategories(['Film', 'Séries', 'Animation'])}
                    className="text-[#FDBA74] hover:underline cursor-pointer"
                  >
                    Vidéos (Films, Séries &amp; Animation)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCategories(ALL_CATEGORIES)}
                    className="text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Tout cocher
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCategories([])}
                    className="text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Tout décocher
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 4. Sélection ce qu'il veut voir (Médias spécifiques) */}
          <section className="p-4 rounded-xl bg-[#090B10] border border-white/[0.07] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                  <ListChecks className="w-4 h-4 text-[#FB923C]" />
                  <span>Sélection précise des médias (ce qu’il veut voir)</span>
                </h3>
                <p className="text-xs text-[#9AA3B2]">
                  Choisissez exactement quels films, séries ou pistes audio ce client a le droit de voir.
                </p>
              </div>
              <div className="flex items-center gap-1 bg-[#11151E] p-1 rounded-lg border border-white/[0.06] shrink-0">
                <button
                  type="button"
                  onClick={() => setRestrictMedia(false)}
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    !restrictMedia
                      ? 'playon-btn-primary'
                      : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                  }`}
                >
                  Tout le catalogue
                </button>
                <button
                  type="button"
                  onClick={() => setRestrictMedia(true)}
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    restrictMedia
                      ? 'playon-btn-primary'
                      : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                  }`}
                >
                  Sélection ({selectedMediaIds.length})
                </button>
              </div>
            </div>

            {restrictMedia && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-[#9AA3B2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      name="client-access-media-search"
                      type="search"
                      value={mediaSearch}
                      onChange={(e) => setMediaSearch(e.target.value)}
                      placeholder="Rechercher un titre, série, artiste ou dossier..."
                      className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                  <select
                    name="client-access-media-category"
                    value={mediaCatFilter}
                    onChange={(e) =>
                      setMediaCatFilter(e.target.value as 'Toutes' | MediaCategory)
                    }
                    className="px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  >
                    <option value="Toutes">Toutes catégories</option>
                    {ALL_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  {sourceOptions.length > 1 && (
                    <select
                      name="client-access-media-source"
                      value={mediaSourceFilter}
                      onChange={(e) => setMediaSourceFilter(e.target.value)}
                      className="px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    >
                      <option value="Tous">Tous dossiers</option>
                      {sourceOptions.map((src) => (
                        <option key={src} value={src}>
                          {src}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] text-[#9AA3B2]">
                  <span>
                    {selectedMediaIds.length} média(s) autorisé(s) sur {catalog.length}
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedMediaIds((prev) =>
                          Array.from(new Set([...prev, ...filteredCatalog.map((m) => m.id)]))
                        )
                      }
                      className="text-[#FDBA74] hover:underline cursor-pointer"
                    >
                      Tout sélectionner ({filteredCatalog.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedMediaIds([])}
                      className="hover:text-[#F4F5F7] cursor-pointer"
                    >
                      Tout vider
                    </button>
                  </div>
                </div>

                {catalog.length === 0 ? (
                  <p className="text-xs text-[#6B7280] p-4 rounded-lg bg-[#11151E] border border-white/[0.06] text-center">
                    Aucun média dans la bibliothèque pour le moment.
                  </p>
                ) : filteredCatalog.length === 0 ? (
                  <p className="text-xs text-[#6B7280] p-4 rounded-lg bg-[#11151E] border border-white/[0.06] text-center">
                    Aucun média ne correspond aux filtres / catégories autorisées.
                  </p>
                ) : (
                  <div className="max-h-56 overflow-y-auto playon-scroll divide-y divide-white/[0.05] border border-white/[0.08] rounded-xl bg-[#11151E]">
                    {filteredCatalog.slice(0, visibleMediaLimit).map((item) => {
                      const checked = selectedMediaIds.includes(item.id);
                      const srcLabel =
                        item.sourceLabel ||
                        (item.originType === 'upload' ? 'Import manuel' : 'Dossier hôte');
                      return (
                        <label
                          key={item.id}
                          className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-white/[0.03]"
                        >
                          <input
                            name={`client-access-media-${item.id}`}
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMediaId(item.id)}
                            className="accent-[#FB923C] w-4 h-4 shrink-0"
                          />
                          <div className="w-8 h-10 rounded overflow-hidden bg-[#171C28] shrink-0 flex items-center justify-center">
                            {item.posterUrl ? (
                              <img
                                src={getFastCoverUrl(item.posterUrl, 'thumb')}
                                alt={item.title}
                                width={32}
                                height={40}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : item.mediaKind === 'audio' ? (
                              <Music className="w-3.5 h-3.5 text-[#FB923C]" />
                            ) : (
                              <Film className="w-3.5 h-3.5 text-[#9AA3B2]" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-[#F4F5F7] truncate">
                              {item.title}
                            </p>
                            <p className="text-[11px] text-[#9AA3B2] truncate flex items-center gap-1.5">
                              <span>
                                {item.category} · {item.year}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[#6B7280]">
                                <Folder className="w-2.5 h-2.5" />
                                {srcLabel}
                              </span>
                            </p>
                          </div>
                        </label>
                      );
                    })}
                    {filteredCatalog.length > visibleMediaLimit && (
                      <div className="p-2.5 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleMediaLimit((prev) =>
                              Math.min(filteredCatalog.length, prev + ACCESS_LIST_PAGE_SIZE)
                            )
                          }
                          className="px-3.5 py-1.5 rounded-lg bg-[#090B10] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C]/60 cursor-pointer"
                        >
                          Afficher plus ({filteredCatalog.length - visibleMediaLimit} restants)
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 4b. Ce qu'il peut VOIR dans l'interface */}
          <section className="p-4 rounded-xl bg-[#090B10] border border-white/[0.07] space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                <Compass className="w-4 h-4 text-[#FB923C]" />
                <span>Ce que le client peut VOIR dans l’application</span>
              </h3>
              <p className="text-xs text-[#9AA3B2]">
                Contrôlez la visibilité des onglets et sections pour ce compte client.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#11151E] border border-white/[0.07] cursor-pointer">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-[#F4F5F7] flex items-center gap-1.5">
                    <Compass className="w-3.5 h-3.5 text-[#FB923C]" />
                    <span>Onglet Découvrir &amp; Applications</span>
                  </p>
                  <p className="text-[11px] text-[#9AA3B2]">
                    Affiche la bannière vedette et les téléchargements d’applications clients.
                  </p>
                </div>
                <input
                  name="client-access-can-see-discover"
                  type="checkbox"
                  checked={permissions.canSeeDiscover}
                  onChange={() => togglePermission('canSeeDiscover')}
                  className="accent-[#FB923C] w-4 h-4 mt-0.5 shrink-0"
                />
              </label>

              <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#11151E] border border-white/[0.07] cursor-pointer">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-[#F4F5F7] flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-[#FB923C]" />
                    <span>Historique &amp; Continuer à écouter</span>
                  </p>
                  <p className="text-[11px] text-[#9AA3B2]">
                    Permet de voir l’historique des écoutes et la reprise automatique.
                  </p>
                </div>
                <input
                  name="client-access-can-view-history"
                  type="checkbox"
                  checked={permissions.canViewHistory}
                  onChange={() => togglePermission('canViewHistory')}
                  className="accent-[#FB923C] w-4 h-4 mt-0.5 shrink-0"
                />
              </label>
            </div>
          </section>

          {/* 5. Ce qu'il peut FAIRE */}
          <section className="p-4 rounded-xl bg-[#090B10] border border-white/[0.07] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-[#FB923C]" />
                  <span>Ce que le client peut FAIRE (actions autorisées)</span>
                </h3>
                <p className="text-xs text-[#9AA3B2]">
                  Activez ou bloquez chaque fonctionnalité pour ce compte (appliqué côté serveur et interface).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setPermissions({
                      ...DEFAULT_CLIENT_PERMISSIONS,
                      canAccessMusic: true,
                    })
                  }
                  className="px-2.5 py-1 rounded-lg bg-[#11151E] border border-white/10 text-[11px] text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
                >
                  Tout autoriser
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPermissions({
                      canWatchMedia: true,
                      canAccessMusic: false,
                      canDownloadOffline: false,
                      canCastTv: false,
                      canUseWatchParty: false,
                      canManageProfiles: false,
                      canChangeTranscode: false,
                      canViewHistory: true,
                      canSeeDiscover: false,
                    })
                  }
                  className="px-2.5 py-1 rounded-lg bg-[#11151E] border border-white/10 text-[11px] text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer"
                >
                  Lecture simple
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPermissions({
                      canWatchMedia: false,
                      canAccessMusic: false,
                      canDownloadOffline: false,
                      canCastTv: false,
                      canUseWatchParty: false,
                      canManageProfiles: false,
                      canChangeTranscode: false,
                      canViewHistory: false,
                      canSeeDiscover: false,
                    })
                  }
                  className="px-2.5 py-1 rounded-lg bg-[#11151E] border border-white/10 text-[11px] text-[#FCA5A5] hover:border-[#EF4444]/40 cursor-pointer"
                >
                  Catalogue seul
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  {
                    key: 'canWatchMedia',
                    icon: Play,
                    title: 'Lire les vidéos et médias autorisés',
                    desc: 'Autorise la lecture des médias; l’onglet Musique se règle séparément.',
                  },
                  {
                    key: 'canAccessMusic',
                    icon: Music,
                    title: 'Accéder à l’onglet Musique',
                    desc: 'Affiche la musique et les playlists propres à ce compte.',
                  },
                  {
                    key: 'canDownloadOffline',
                    icon: Download,
                    title: 'Télécharger hors-ligne (Coffre App)',
                    desc: 'Autorise le téléchargement chiffré sur l’appareil.',
                  },
                  {
                    key: 'canCastTv',
                    icon: Cast,
                    title: 'Diffuser sur TV (Cast / Fire TV)',
                    desc: 'Autorise l’onglet Diffusion TV et le couplage 6 chiffres.',
                  },
                  {
                    key: 'canUseWatchParty',
                    icon: Users,
                    title: 'Lecture simultanée (Watch Party)',
                    desc: 'Autorise la création/rejointe de salons partagés.',
                  },
                  {
                    key: 'canManageProfiles',
                    icon: UserCheck,
                    title: 'Créer / modifier ses profils foyer',
                    desc: 'Autorise l’ajout, l’édition et la suppression de profils.',
                  },
                  {
                    key: 'canChangeTranscode',
                    icon: SlidersHorizontal,
                    title: 'Qualité de lecture (720p / 1080p / 4K)',
                    desc: 'Autorise la sélection de résolution dans le lecteur.',
                  },
                ] as Array<{
                  key: keyof ClientPermissions;
                  icon: typeof Play;
                  title: string;
                  desc: string;
                }>
              ).map(({ key, icon: Icon, title, desc }) => (
                <label
                  key={key}
                  className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#11151E] border border-white/[0.07] cursor-pointer"
                >
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-[#F4F5F7] flex items-center gap-1.5">
                      <Icon className="w-3.5 h-3.5 text-[#FB923C]" />
                      <span>{title}</span>
                    </p>
                    <p className="text-[11px] text-[#9AA3B2]">{desc}</p>
                  </div>
                  <input
                    name={`client-access-perm-${key}`}
                    type="checkbox"
                    checked={permissions[key]}
                    onChange={() => togglePermission(key)}
                    className="accent-[#FB923C] w-4 h-4 mt-0.5 shrink-0"
                  />
                </label>
              ))}
            </div>
          </section>

          {/* Save Permissions Button */}
          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingAccess}
              onClick={handleSaveAccess}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>
                {savingAccess
                  ? 'Enregistrement...'
                  : 'Enregistrer ce qu’il peut voir et faire'}
              </span>
            </button>
          </div>

          {/* 5. Changer le mot de passe (si oublié) */}
          <form
            onSubmit={handleResetPassword}
            className="p-4 rounded-xl bg-[#090B10] border border-white/[0.07] space-y-3"
          >
            <div>
              <h3 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#FB923C]" />
                <span>Changer le mot de passe du client (si oublié)</span>
              </h3>
              <p className="text-xs text-[#9AA3B2]">
                Définissez un nouveau mot de passe pour @{user.username} et transmettez-le au client.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                name="client-reset-username"
                autoComplete="username"
                value={user.username}
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                className="sr-only"
              />
              <div className="relative">
                <input
                  name="client-reset-new-password"
                  type={showPass ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={6}
                  maxLength={128}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Nouveau mot de passe (6+ car.)"
                  className="w-full pl-3 pr-9 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'Masquer' : 'Afficher'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                >
                  {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <input
                name="client-reset-confirm-password"
                type={showPass ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={6}
                maxLength={128}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirmer le mot de passe"
                className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>

            <button
              type="submit"
              disabled={savingPassword || newPassword.length < 6}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-semibold text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FDBA74] cursor-pointer disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {savingPassword ? 'Mise à jour...' : 'Changer le mot de passe'}
              </span>
            </button>
          </form>

          {/* 6. Effacer le compte client */}
          <section className="p-4 rounded-xl bg-[#EF4444]/5 border border-[#EF4444]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-[#FCA5A5] flex items-center gap-2">
                <Trash2 className="w-4 h-4" />
                <span>Effacer le compte client</span>
              </h3>
              <p className="text-xs text-[#9AA3B2]">
                Supprime définitivement @{user.username}, ses profils foyer, ses appareils et son historique.
              </p>
            </div>

            {confirmDelete ? (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDeleteAccount}
                  className="px-3.5 py-2 rounded-xl bg-[#EF4444] text-white text-xs font-semibold hover:bg-[#DC2626] cursor-pointer disabled:opacity-50"
                >
                  {deleting ? 'Suppression...' : 'Confirmer la suppression'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-2 rounded-xl bg-[#171C28] text-xs text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 text-xs font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/25 shrink-0 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Effacer ce compte</span>
              </button>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
