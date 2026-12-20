import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { getPlayOnServerOrigin } from '../utils/clientVersion';
import {
  Ban,
  CalendarClock,
  Check,
  CheckSquare,
  ChevronRight,
  Clock,
  Copy,
  Dices,
  Eye,
  EyeOff,
  Film,
  Filter,
  Gamepad2,
  History,
  Info,
  KeyRound,
  Laptop,
  Link2,
  Lock,
  Monitor,
  Music,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Smartphone,
  Square,
  Trash2,
  Tv,
  User,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import {
  ClientAccessControlModal,
  getRemainingAccessInfo,
} from './ClientAccessControlModal';
import { ProfileAvatar } from './ProfileAvatar';
import type {
  AdminPlayOnUserOverview,
  AuthState,
  DeviceType,
  HostInviteCode,
  MediaCategory,
  MediaItem,
  NetworkStatus,
  PrivacyConfig,
  PublicUser,
} from '../types/media';
import {
  formatDateTimeFr,
  formatDuration,
  formatHistoryTimestamp,
  formatSeriesEpisodeLabel,
  formatWatchHours,
  getFastCoverUrl,
} from '../utils/format';

const ALL_CATEGORIES: MediaCategory[] = [
  'Film',
  'Séries',
  'Musique',
  'Documentaire',
  'Animation',
  'Podcast',
  'Personnel',
];

interface HostUsersApprovalPanelProps {
  authState: AuthState;
  authToken: string | null;
  catalog?: MediaItem[];
  network: NetworkStatus | null;
  privacy: PrivacyConfig | null;
  onSavePrivacy?: (patch: Partial<PrivacyConfig>) => Promise<void>;
  onOpenAuthModal: () => void;
  onCountsChanged?: (counts: { pendingCount: number; usersCount: number; liveCount: number }) => void;
  onSwitchToNetworkTab?: () => void;
}

function DeviceIcon({ type }: { type: DeviceType }) {
  switch (type) {
    case 'android':
    case 'ios':
      return <Smartphone className="w-4 h-4 text-[#38BDF8]" />;
    case 'firestick':
    case 'tv':
      return <Tv className="w-4 h-4 text-[#FB923C]" />;
    case 'xbox':
      return <Gamepad2 className="w-4 h-4 text-[#22C55E]" />;
    case 'windows':
    case 'macos':
    case 'linux':
      return <Laptop className="w-4 h-4 text-[#22C55E]" />;
    default:
      return <Monitor className="w-4 h-4 text-[#9AA3B2]" />;
  }
}

export function HostUsersApprovalPanel({
  authState,
  authToken,
  catalog,
  network,
  privacy,
  onOpenAuthModal,
  onCountsChanged,
  onSwitchToNetworkTab,
}: HostUsersApprovalPanelProps) {
  const [serverInstanceId, setServerInstanceId] = useState(authState.serverInstanceId || '');
  const [serverName, setServerName] = useState(network?.serverName || 'PlayOn Windows Host');
  const [pendingInvites, setPendingInvites] = useState<HostInviteCode[]>([]);
  const [pendingUsers, setPendingUsers] = useState<PublicUser[]>([]);
  const [usersOverview, setUsersOverview] = useState<AdminPlayOnUserOverview[]>([]);

  const [labelInput, setLabelInput] = useState('');
  const [expiresHours, setExpiresHours] = useState<string>('168');
  const [inviteAllCategories, setInviteAllCategories] = useState<boolean>(true);
  const [inviteAllowedCategories, setInviteAllowedCategories] = useState<MediaCategory[]>(ALL_CATEGORIES);
  const [inviteDurationMode, setInviteDurationMode] = useState<'unlimited' | 'days'>('unlimited');
  const [inviteAccessDays, setInviteAccessDays] = useState<string>('30');
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'admins' | 'clients' | 'restricted'>('all');
  const [liveOnlyFilter, setLiveOnlyFilter] = useState(false);
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'created' | 'devices'>('recent');
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [bulkSelectMode, setBulkSelectMode] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteModalTab, setInviteModalTab] = useState<'viewer' | 'admin' | 'invite'>('viewer');
  const [lastCreatedInvite, setLastCreatedInvite] = useState<HostInviteCode | null>(null);
  const [devicesModalUserId, setDevicesModalUserId] = useState<string | null>(null);
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkCustomDays, setBulkCustomDays] = useState<string>('30');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [catalogItems, setCatalogItems] = useState<MediaItem[]>(() => catalog || []);
  useEffect(() => {
    if (catalog) {
      setCatalogItems(catalog);
    }
  }, [catalog]);
  const [controllingUser, setControllingUser] = useState<PublicUser | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [inlineSavingUserId, setInlineSavingUserId] = useState<string | null>(null);
  const [customDaysByUserId, setCustomDaysByUserId] = useState<Record<string, string>>({});

  // In-memory session credential helper (never persisted in plaintext)
  const [sessionCredentials, setSessionCredentials] = useState<Record<string, string>>({});
  const [visibleSessionPwdIds, setVisibleSessionPwdIds] = useState<Set<string>>(() => new Set());
  const [passwordTargetUser, setPasswordTargetUser] = useState<PublicUser | null>(null);
  const [modalNewPassword, setModalNewPassword] = useState('');
  const [modalShowPassword, setModalShowPassword] = useState(true);
  const [savingModalPassword, setSavingModalPassword] = useState(false);

  // Dedicated Watch History Modal
  const [historyModalUserId, setHistoryModalUserId] = useState<string | null>(null);
  const [historyProfileFilter, setHistoryProfileFilter] = useState<string>('all');
  const [historyVisibleLimit, setHistoryVisibleLimit] = useState<number>(40);

  const [newClientName, setNewClientName] = useState('');
  const [newClientUser, setNewClientUser] = useState('');
  const [newClientPass, setNewClientPass] = useState('');
  const [showNewClientPass, setShowNewClientPass] = useState(false);
  const [newClientRole, setNewClientRole] = useState<'viewer' | 'admin'>('viewer');
  const [newClientAllCategories, setNewClientAllCategories] = useState<boolean>(true);
  const [newClientCategories, setNewClientCategories] = useState<MediaCategory[]>(ALL_CATEGORIES);
  const [newClientDurationMode, setNewClientDurationMode] = useState<'unlimited' | 'days'>('unlimited');
  const [newClientDays, setNewClientDays] = useState<string>('30');
  const [creatingClient, setCreatingClient] = useState(false);

  const isAdmin = !authState.hasAdmin || authState.user?.role === 'admin';
  const activeAdminCount = useMemo(
    () =>
      usersOverview.filter(
        (ov) => ov.user.role === 'admin' && ov.user.status === 'active'
      ).length,
    [usersOverview]
  );

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const hasCatalogProp = Boolean(catalog);
      const [invRes, ovRes, mediaRes] = await Promise.all([
        fetch('/api/invites', { headers }),
        fetch('/api/admin/users-overview', { headers }),
        hasCatalogProp ? Promise.resolve(null) : fetch('/api/media', { headers }),
      ]);

      let nextPendingCount = 0;
      let nextUsersCount = 0;
      let nextLiveCount = 0;

      if (invRes.ok) {
        const invJson = (await invRes.json()) as {
          serverInstanceId: string;
          serverName: string;
          pendingInvites: HostInviteCode[];
          pendingUsers: PublicUser[];
        };
        setServerInstanceId(invJson.serverInstanceId || '');
        setServerName(invJson.serverName || 'PlayOn Windows Host');
        setPendingInvites(invJson.pendingInvites || []);
        setPendingUsers(invJson.pendingUsers || []);
        nextPendingCount =
          (invJson.pendingInvites?.length || 0) + (invJson.pendingUsers?.length || 0);
      }

      if (ovRes.ok) {
        const ovJson = (await ovRes.json()) as {
          serverInstanceId: string;
          serverName: string;
          users: AdminPlayOnUserOverview[];
        };
        const list = ovJson.users || [];
        setUsersOverview(list);
        setLoadError('');
        nextUsersCount = list.length;
        nextLiveCount = list.reduce((sum, u) => sum + u.nowPlaying.length, 0);
        setSelectedClientId((prev) =>
          prev && list.some((u) => u.user.id === prev) ? prev : list[0]?.user.id || ''
        );
      } else {
        const errJson = (await ovRes.json().catch(() => ({}))) as { error?: string };
        setLoadError(
          errJson.error ||
            `Impossible de charger la liste des utilisateurs (HTTP ${ovRes.status}).`
        );
      }

      if (mediaRes && mediaRes.ok) {
        const mediaJson = (await mediaRes.json()) as { items?: MediaItem[] };
        setCatalogItems(mediaJson.items || []);
      }

      onCountsChanged?.({
        pendingCount: nextPendingCount,
        usersCount: nextUsersCount,
        liveCount: nextLiveCount,
      });
    } catch {
      setLoadError('Erreur réseau lors du chargement des comptes utilisateurs.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, authToken, onCountsChanged, catalog]);

  useEffect(() => {
    void loadAll();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadAll();
    }, 25_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadAll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadAll]);

  const shareBaseUrl =
    network?.externalUrl ||
    network?.lanUrls?.[0] ||
    (typeof window !== 'undefined' ? getPlayOnServerOrigin() : '');

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(''), 1800);
  };

  const handleCreateCode = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/invites', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          label: labelInput.trim() || 'Invité foyer',
          expiresInHours: Number(expiresHours) || 0,
          accessDaysLimit:
            inviteDurationMode === 'days'
              ? Math.max(1, Math.min(3650, Math.round(Number(inviteAccessDays) || 1)))
              : null,
          allowedCategories: inviteAllCategories ? null : inviteAllowedCategories,
        }),
      });
      const data = (await res.json()) as { invite?: HostInviteCode; error?: string };
      if (!res.ok || !data.invite) {
        setError(data.error || 'Impossible de générer le code unique.');
        return;
      }
      setLabelInput('');
      setLastCreatedInvite(data.invite);
      setFeedback(
        `Code unique ${data.invite.code} généré et relié à votre serveur (${data.invite.serverInstanceId}).`
      );
      await loadAll();
    } catch {
      setError('Erreur réseau lors de la création du code.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeCode = async (id: string) => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/invites/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
    });
    if (res.ok) {
      setLastCreatedInvite((prev) => (prev?.id === id ? null : prev));
      await loadAll();
    }
  };

  const handleApprovePending = async (id: string) => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/invites/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      headers,
    });
    if (res.ok) {
      setFeedback('Utilisateur approuvé et ajouté à Clients & Accès.');
      await loadAll();
    }
  };

  const openInviteModal = (tab: 'viewer' | 'admin' | 'invite' = 'viewer') => {
    setError('');
    setLastCreatedInvite(null);
    setInviteModalTab(tab);
    if (tab === 'viewer' || tab === 'admin') {
      setNewClientRole(tab);
    }
    setInviteModalOpen(true);
  };

  const handleToggleUserStatus = async (target: PublicUser) => {
    const nextStatus = target.status === 'active' ? 'suspended' : 'active';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/users/${encodeURIComponent(target.id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      await loadAll();
    }
  };

  const handleDeleteUser = async (target: PublicUser) => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/users/${encodeURIComponent(target.id)}`, {
      method: 'DELETE',
      headers,
    });
    if (res.ok) {
      setConfirmDeleteUserId(null);
      await loadAll();
    }
  };

  const handleCreateClientAccount = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingClient(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const chosenPass = newClientPass;
      const parsedDays =
        newClientDurationMode === 'days'
          ? Math.max(1, Math.min(3650, Math.round(Number(newClientDays) || 1)))
          : null;
      const res = await fetch('/api/users/family', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          displayName: newClientName.trim() || newClientUser.trim(),
          username: newClientUser.trim().toLowerCase(),
          password: chosenPass,
          role: newClientRole,
          ownHouseholdOnly: true,
          accessDaysLimit: newClientRole === 'admin' ? null : parsedDays,
          allowedCategories:
            newClientRole === 'admin' || newClientAllCategories ? null : newClientCategories,
        }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Impossible de créer ce compte.');
        return;
      }
      setSessionCredentials((prev) => ({ ...prev, [data.user!.id]: chosenPass }));
      const createdWasAdmin = newClientRole === 'admin';
      setNewClientName('');
      setNewClientUser('');
      setNewClientPass('');
      setNewClientRole('viewer');
      setNewClientAllCategories(true);
      setNewClientCategories(ALL_CATEGORIES);
      setNewClientDurationMode('unlimited');
      setNewClientDays('30');
      setFeedback(
        createdWasAdmin
          ? `Administrateur ${data.user.displayName} (@${data.user.username}) ajouté et validé par le propriétaire.`
          : `Client ${data.user.displayName} (@${data.user.username}) créé avec ses restrictions.`
      );
      setSelectedClientId(data.user.id);
      setInviteModalOpen(false);
      await loadAll();
    } catch {
      setError('Erreur réseau lors de la création du compte.');
    } finally {
      setCreatingClient(false);
    }
  };

  const handleQuickPatchUser = async (
    target: PublicUser,
    payload: Record<string, unknown>,
    successMsg: string
  ) => {
    setInlineSavingUserId(target.id);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/users/${encodeURIComponent(target.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Impossible de modifier les restrictions.');
        return;
      }
      setUsersOverview((prev) =>
        prev.map((ov) => (ov.user.id === data.user!.id ? { ...ov, user: data.user! } : ov))
      );
      setFeedback(successMsg);
    } catch {
      setError('Erreur réseau lors de la mise à jour des restrictions.');
    } finally {
      setInlineSavingUserId(null);
    }
  };

  const generateReadablePassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#';
    const arr = new Uint32Array(12);
    crypto.getRandomValues(arr);
    return Array.from(arr, (n) => chars[n % chars.length]).join('');
  };

  const handleSaveModalPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!passwordTargetUser || modalNewPassword.length < 6) return;
    setSavingModalPassword(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/users/${encodeURIComponent(passwordTargetUser.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ newPassword: modalNewPassword }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Impossible de modifier le mot de passe.');
        return;
      }
      setSessionCredentials((prev) => ({ ...prev, [passwordTargetUser.id]: modalNewPassword }));
      setVisibleSessionPwdIds((prev) => new Set(prev).add(passwordTargetUser.id));
      setFeedback(
        `Mot de passe mis à jour pour @${passwordTargetUser.username}. L’ancienne session a été révoquée.`
      );
      setPasswordTargetUser(null);
      setModalNewPassword('');
      await loadAll();
    } catch {
      setError('Erreur réseau lors de la modification du mot de passe.');
    } finally {
      setSavingModalPassword(false);
    }
  };

  const handleBulkAction = async (
    action:
      | 'suspend'
      | 'activate'
      | 'block_playback'
      | 'allow_playback'
      | 'limit_days'
      | 'set_categories'
      | 'delete',
    days?: number,
    allowedCategories?: MediaCategory[] | null
  ) => {
    const ids = Array.from(selectedUserIds);
    if (ids.length === 0) return;
    setBulkBusy(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/users/bulk-action', {
        method: 'POST',
        headers,
        body: JSON.stringify({ userIds: ids, action, days, allowedCategories }),
      });
      const data = (await res.json()) as { ok?: boolean; affectedCount?: number; error?: string };
      if (!res.ok) {
        setError(data.error || 'Impossible d’appliquer l’action sur la sélection.');
        return;
      }
      const actionLabels: Record<typeof action, string> = {
        suspend: 'accès suspendu(s)',
        activate: 'compte(s) réactivé(s)',
        block_playback: 'lecture(s) bloquée(s)',
        allow_playback: 'lecture(s) autorisée(s)',
        limit_days: days ? `limité(s) à ${days} jour(s)` : 'durée passée à Indéfini',
        set_categories:
          allowedCategories === null
            ? 'toutes catégories autorisées (Oui)'
            : `catégories limitées (${allowedCategories?.length || 0})`,
        delete: 'supprimé(s) du serveur',
      };
      setFeedback(`${data.affectedCount || ids.length} client(s) : ${actionLabels[action]}.`);
      setSelectedUserIds(new Set());
      setConfirmBulkDelete(false);
      await loadAll();
    } catch {
      setError('Erreur réseau lors de l’action groupée.');
    } finally {
      setBulkBusy(false);
    }
  };

  const toggleSelectedUser = (userId: string) => {
    setSelectedUserIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const isUserRestrictedOrExpired = useCallback((ov: AdminPlayOnUserOverview): boolean => {
    const rem = getRemainingAccessInfo(ov.user);
    return (
      ov.user.status === 'suspended' ||
      rem.expired ||
      ov.user.permissions?.canWatchMedia === false ||
      Array.isArray(ov.user.allowedCategories) ||
      Array.isArray(ov.user.allowedMediaIds)
    );
  }, []);

  const normalizeSearch = (val?: string | null) =>
    (val || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const normalizedQuery = normalizeSearch(searchQuery).replace(/^@+/, '');
  const isSearching = normalizedQuery.length > 0;

  const filteredOverview = useMemo(() => {
    const q = normalizedQuery;
    const filtered = usersOverview.filter((ov) => {
      if (roleFilter === 'admins' && ov.user.role !== 'admin') return false;
      if (
        roleFilter === 'clients' &&
        (ov.user.role === 'admin' || ov.user.status !== 'active' || getRemainingAccessInfo(ov.user).expired)
      ) {
        return false;
      }
      if (roleFilter === 'restricted' && !isUserRestrictedOrExpired(ov)) return false;
      if (liveOnlyFilter && ov.nowPlaying.length === 0) return false;

      if (!q) return true;
      const matchUser =
        normalizeSearch(ov.user.displayName).includes(q) ||
        normalizeSearch(ov.user.username).includes(q) ||
        normalizeSearch(ov.user.id).includes(q) ||
        normalizeSearch(ov.inviteCode?.code || ov.user.inviteCode).includes(q) ||
        normalizeSearch(ov.inviteCode?.label).includes(q);
      const matchHousehold = (ov.householdProfiles || []).some(
        (p) =>
          normalizeSearch(p.name).includes(q) ||
          normalizeSearch(p.username).includes(q) ||
          normalizeSearch(p.linkedUsername).includes(q)
      );
      const matchDevices = (ov.devices || []).some(
        (d) =>
          normalizeSearch(d.deviceName).includes(q) ||
          normalizeSearch(d.osName).includes(q) ||
          normalizeSearch(d.ipAddress).includes(q) ||
          normalizeSearch(d.browserOrApp).includes(q)
      );
      const matchLive = (ov.nowPlaying || []).some(
        (np) =>
          normalizeSearch(np.mediaTitle).includes(q) ||
          normalizeSearch(np.profileName).includes(q)
      );
      const matchHistory = (ov.history || []).some(
        (h) =>
          normalizeSearch(h.entry?.title).includes(q) ||
          normalizeSearch(h.entry?.seriesName).includes(q) ||
          normalizeSearch(h.profileName).includes(q)
      );
      return matchUser || matchHousehold || matchDevices || matchLive || matchHistory;
    });

    const getLastActivityMs = (ov: AdminPlayOnUserOverview): number => {
      if (ov.nowPlaying.length > 0) return Number.MAX_SAFE_INTEGER;
      const histTs = ov.history[0]?.entry?.updatedAt || 0;
      const devTs = ov.devices.reduce(
        (max, d) => Math.max(max, Date.parse(d.lastSeenAt || '') || 0),
        0
      );
      const createdTs = Date.parse(ov.user.createdAt || '') || 0;
      return Math.max(histTs, devTs, createdTs);
    };

    return [...filtered].sort((a, b) => {
      if (sortBy === 'name') {
        return a.user.displayName.localeCompare(b.user.displayName, 'fr', {
          sensitivity: 'base',
        });
      }
      if (sortBy === 'created') {
        return (Date.parse(b.user.createdAt || '') || 0) - (Date.parse(a.user.createdAt || '') || 0);
      }
      if (sortBy === 'devices') {
        return b.devices.length - a.devices.length || a.user.displayName.localeCompare(b.user.displayName, 'fr');
      }
      // 'recent': keep admins & active streams visible, then sort by latest activity
      if (a.user.role === 'admin' && b.user.role !== 'admin') return -1;
      if (b.user.role === 'admin' && a.user.role !== 'admin') return 1;
      return getLastActivityMs(b) - getLastActivityMs(a);
    });
  }, [usersOverview, normalizedQuery, roleFilter, liveOnlyFilter, sortBy, isUserRestrictedOrExpired]);

  useEffect(() => {
    if (filteredOverview.length === 0) return;
    if (!filteredOverview.some((ov) => ov.user.id === selectedClientId)) {
      setSelectedClientId(filteredOverview[0].user.id);
    }
  }, [filteredOverview, selectedClientId]);

  const matchingPendingUsers = useMemo(() => {
    if (!normalizedQuery) return [];
    return pendingUsers.filter(
      (u) =>
        normalizeSearch(u.displayName).includes(normalizedQuery) ||
        normalizeSearch(u.username).includes(normalizedQuery)
    );
  }, [pendingUsers, normalizedQuery]);

  const matchingPendingInvites = useMemo(() => {
    if (!normalizedQuery) return [];
    return pendingInvites.filter(
      (inv) =>
        normalizeSearch(inv.code).includes(normalizedQuery) ||
        normalizeSearch(inv.label).includes(normalizedQuery)
    );
  }, [pendingInvites, normalizedQuery]);

  if (!isAdmin) {
    return (
      <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 text-center space-y-3">
        <Lock className="w-6 h-6 text-[#FB923C] mx-auto" />
        <p className="text-sm font-medium text-[#F4F5F7]">
          Connexion Hôte Administrateur requise pour gérer les codes uniques et utilisateurs.
        </p>
        <button
          type="button"
          onClick={onOpenAuthModal}
          className="px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
        >
          Se connecter en tant qu’Hôte
        </button>
      </div>
    );
  }

  // Onglet "Clients & Accès" (Organisateur Master-Detail + Codes d'invitation uniques intégrés)
  const adminsCount = usersOverview.filter((ov) => ov.user.role === 'admin').length;
  const activeClientsCount = usersOverview.filter(
    (ov) =>
      ov.user.role !== 'admin' &&
      ov.user.status === 'active' &&
      !getRemainingAccessInfo(ov.user).expired
  ).length;
  const restrictedCount = usersOverview.filter((ov) => isUserRestrictedOrExpired(ov)).length;
  const selectableFilteredClients = filteredOverview.filter((ov) => ov.user.role !== 'admin');
  const allFilteredSelected =
    selectableFilteredClients.length > 0 &&
    selectableFilteredClients.every((ov) => selectedUserIds.has(ov.user.id));

  const selectedOverview =
    filteredOverview.find((ov) => ov.user.id === selectedClientId) ||
    filteredOverview[0] ||
    null;

  const historyModalOverview = historyModalUserId
    ? usersOverview.find((ov) => ov.user.id === historyModalUserId) || null
    : null;

  const devicesModalOverview = devicesModalUserId
    ? usersOverview.find((ov) => ov.user.id === devicesModalUserId) || null
    : null;

  const getAvatarTone = (user: PublicUser): string => {
    if (user.role === 'admin') return 'bg-[#D97706] text-[#090B10]';
    const tones = [
      'bg-[#0284C7] text-white',
      'bg-[#CA8A04] text-[#090B10]',
      'bg-[#059669] text-white',
      'bg-[#7C3AED] text-white',
      'bg-[#E11D48] text-white',
    ];
    let hash = 0;
    for (let i = 0; i < user.id.length; i += 1) {
      hash = (hash * 31 + user.id.charCodeAt(i)) >>> 0;
    }
    return tones[hash % tones.length];
  };

  return (
    <div className="space-y-4">
      <div className="bg-[#0F131C] border border-white/[0.08] rounded-2xl overflow-hidden shadow-2xl">
        {/* Top Organizer Header Bar */}
        <div className="px-4 sm:px-6 py-4 border-b border-white/[0.07] bg-[#131823]/90 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FB923C]/15 border border-[#FB923C]/30 flex items-center justify-center shrink-0">
              <Server className="w-4 h-4 text-[#FB923C]" />
            </div>
            <h2 className="text-base sm:text-lg font-semibold text-[#F4F5F7] truncate">
              Gestion des clients reliés au serveur ({usersOverview.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:w-64 sm:flex-none">
              <Search className="w-3.5 h-3.5 text-[#9AA3B2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                name="host-clients-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher un client..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]"
              />
            </div>

            <button
              type="button"
              onClick={() => openInviteModal('viewer')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1A202E] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FDBA74] cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-[#F4F5F7]" />
              <span>Inviter un client</span>
            </button>

            <button
              type="button"
              onClick={loadAll}
              title="Actualiser la liste"
              className="p-2 rounded-xl bg-[#1A202E] border border-white/10 text-[#9AA3B2] hover:text-[#FDBA74] hover:border-[#FB923C]/50 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Filter Tabs + Sort Controls */}
        <div className="px-4 sm:px-6 py-3 border-b border-white/[0.07] bg-[#0C1018] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', `Tous (${usersOverview.length})`],
                ['admins', `Hôtes & Admins (${adminsCount})`],
                ['clients', `Clients Actifs (${activeClientsCount})`],
                ['restricted', `Restreints / Expirés (${restrictedCount})`],
              ] as const
            ).map(([key, label]) => {
              const active = roleFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRoleFilter(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#FB923C]/15 border-[#FB923C]/65 text-[#FDBA74]'
                      : 'bg-[#141925] border-white/[0.08] text-[#9AA3B2] hover:text-[#F4F5F7] hover:border-white/20'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#9AA3B2]">Trier par :</span>
            <select
              name="host-clients-sort"
              value={sortBy}
              onChange={(e) =>
                setSortBy(e.target.value as 'recent' | 'name' | 'created' | 'devices')
              }
              aria-label="Trier les clients"
              className="px-3 py-1.5 rounded-lg bg-[#141925] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C] cursor-pointer"
            >
              <option value="recent">Activité récente</option>
              <option value="name">Nom (A–Z)</option>
              <option value="created">Date de création</option>
              <option value="devices">Appareils</option>
            </select>

            <button
              type="button"
              onClick={() => setLiveOnlyFilter((v) => !v)}
              title={
                liveOnlyFilter
                  ? 'Afficher tous les clients (lecture en direct désactivée)'
                  : 'Filtrer uniquement les clients en lecture directe'
              }
              aria-pressed={liveOnlyFilter}
              className={`p-1.5 rounded-lg border cursor-pointer ${
                liveOnlyFilter
                  ? 'bg-[#22C55E]/15 border-[#22C55E]/60 text-[#22C55E]'
                  : 'bg-[#141925] border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              <Filter className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setBulkSelectMode((prev) => {
                  if (prev) {
                    setSelectedUserIds(new Set());
                    setConfirmBulkDelete(false);
                  }
                  return !prev;
                });
              }}
              title={
                bulkSelectMode
                  ? 'Quitter la sélection multiple'
                  : 'Sélection multiple & actions groupées'
              }
              aria-pressed={bulkSelectMode}
              className={`p-1.5 rounded-lg border cursor-pointer ${
                bulkSelectMode || selectedUserIds.size > 0
                  ? 'bg-[#FB923C]/15 border-[#FB923C]/60 text-[#FDBA74]'
                  : 'bg-[#141925] border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inline Alerts */}
        {(error || feedback || loadError) && (
          <div className="px-4 sm:px-6 pt-3 space-y-2">
            {error && (
              <div className="px-3.5 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5]">
                {error}
              </div>
            )}
            {feedback && (
              <div className="px-3.5 py-2 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/30 text-xs text-[#86EFAC]">
                {feedback}
              </div>
            )}
            {loadError && (
              <div className="px-3.5 py-2.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 flex flex-wrap items-center justify-between gap-3 text-xs text-[#FCA5A5]">
                <span>{loadError}</span>
                <button
                  type="button"
                  onClick={loadAll}
                  className="px-3 py-1 rounded-lg bg-[#171C28] border border-white/10 text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
                >
                  Réessayer
                </button>
              </div>
            )}
          </div>
        )}

        {/* Pending Approval Requests Banner (visible inline now that Invitations tab is merged) */}
        {pendingUsers.length > 0 && (
          <div className="mx-4 sm:mx-6 mt-3 px-4 py-3 rounded-xl bg-[#FB923C]/10 border border-[#FB923C]/35 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#FDBA74]">
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>
                <strong className="font-mono tabular-nums">{pendingUsers.length}</strong> demande
                {pendingUsers.length > 1 ? 's' : ''} d’accès en attente d’approbation
              </span>
            </div>
            <button
              type="button"
              onClick={() => openInviteModal('invite')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg playon-btn-primary text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <span>Examiner &amp; Approuver</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Bulk Action Bar */}
        {selectedUserIds.size > 0 && (
          <div className="mx-4 sm:mx-6 mt-3 p-3.5 rounded-xl bg-[#171C28] border border-[#FB923C]/45 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="px-2.5 py-1 rounded-lg bg-[#FB923C]/20 text-[#FDBA74] text-xs font-bold tabular-nums">
                {selectedUserIds.size} client{selectedUserIds.size > 1 ? 's' : ''} sélectionné
                {selectedUserIds.size > 1 ? 's' : ''}
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedUserIds(new Set());
                  setConfirmBulkDelete(false);
                }}
                className="text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
              >
                Tout désélectionner
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('set_categories', undefined, null)}
                className="px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#86EFAC] hover:border-[#22C55E]/50 cursor-pointer disabled:opacity-50"
              >
                Toutes catégories : Oui
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() =>
                  handleBulkAction('set_categories', undefined, ['Film', 'Séries', 'Animation'])
                }
                className="px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer disabled:opacity-50"
              >
                Vidéos seules
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('set_categories', undefined, ['Musique', 'Podcast'])}
                className="px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer disabled:opacity-50"
              >
                Audio seul
              </button>
              <div className="inline-flex items-center gap-1 bg-[#090B10] border border-white/15 rounded-lg px-2 py-1">
                <CalendarClock className="w-3.5 h-3.5 text-[#FB923C]" />
                <input
                  name="host-clients-bulk-days"
                  type="number"
                  min={1}
                  max={3650}
                  value={bulkCustomDays}
                  onChange={(e) => setBulkCustomDays(e.target.value)}
                  aria-label="Nombre de jours d’accès"
                  className="w-12 bg-transparent text-xs font-mono tabular-nums text-[#F4F5F7] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() =>
                    handleBulkAction(
                      'limit_days',
                      Math.max(1, Math.min(3650, Math.round(Number(bulkCustomDays) || 1)))
                    )
                  }
                  className="px-2 py-0.5 rounded bg-[#171C28] text-[11px] font-medium text-[#FDBA74] hover:text-[#F4F5F7] cursor-pointer disabled:opacity-50"
                >
                  Appliquer j
                </button>
              </div>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('limit_days', 0)}
                className="px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#22C55E] hover:border-[#22C55E]/50 cursor-pointer disabled:opacity-50"
              >
                Indéfini
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('block_playback')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Bloquer</span>
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('allow_playback')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#22C55E] hover:border-[#22C55E]/50 cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Autoriser</span>
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('suspend')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FB923C]/15 border border-[#FB923C]/40 text-xs font-semibold text-[#FDBA74] cursor-pointer disabled:opacity-50"
              >
                <UserX className="w-3.5 h-3.5" />
                <span>Suspendre</span>
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('activate')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/40 text-xs font-semibold text-[#22C55E] cursor-pointer disabled:opacity-50"
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Réactiver</span>
              </button>
              {confirmBulkDelete ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleBulkAction('delete')}
                    className="px-2.5 py-1.5 rounded-lg bg-[#EF4444] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Confirmer
                  </button>
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => setConfirmBulkDelete(false)}
                    className="px-2 py-1.5 rounded-lg bg-[#090B10] text-xs text-[#9AA3B2] cursor-pointer"
                  >
                    Annuler
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => setConfirmBulkDelete(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/40 text-xs font-semibold text-[#FCA5A5] cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Enlever</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Master-Detail Organizer Workspace */}
        {filteredOverview.length === 0 || !selectedOverview ? (
          <div className="p-10 text-center space-y-3">
            <Users className="w-8 h-8 text-[#9AA3B2] mx-auto" />
            <p className="text-sm font-medium text-[#F4F5F7]">
              {searchQuery.trim()
                ? `Aucun compte trouvé pour « ${searchQuery.trim()} ».`
                : 'Aucun utilisateur PlayOn correspondant.'}
            </p>
            <p className="text-xs text-[#9AA3B2] max-w-md mx-auto">
              {searchQuery.trim()
                ? 'Vérifiez l’orthographe, retirez les filtres actifs, ou ajoutez ce client.'
                : 'Ajoutez un client ou générez un code unique via « + Inviter un client ».'}
            </p>
            {(searchQuery.trim() || roleFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setRoleFilter('all');
                }}
                className="px-4 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
              >
                Afficher tous les comptes ({usersOverview.length})
              </button>
            )}
          </div>
        ) : (
          <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* LEFT MASTER PANEL: LISTE DES CLIENTS */}
            <aside className="lg:col-span-4 rounded-xl bg-[#121722] border border-white/[0.08] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between gap-2 bg-[#161C29]">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9AA3B2]">
                  LISTE DES CLIENTS ({filteredOverview.length})
                </span>
                <div className="flex items-center gap-2">
                  {bulkSelectMode && selectableFilteredClients.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (allFilteredSelected) {
                          setSelectedUserIds(new Set());
                        } else {
                          setSelectedUserIds(
                            new Set(selectableFilteredClients.map((ov) => ov.user.id))
                          );
                        }
                      }}
                      className="text-[11px] text-[#FDBA74] hover:underline cursor-pointer"
                    >
                      {allFilteredSelected ? 'Aucun' : 'Tous'}
                    </button>
                  )}
                  <span className="w-2 h-2 rounded-full bg-[#FB923C]" />
                </div>
              </div>

              <div className="p-3 space-y-2.5 max-h-[620px] overflow-y-auto playon-scroll">
                {filteredOverview.map((ov) => {
                  const { user, inviteCode, householdProfiles, devices, nowPlaying } = ov;
                  const isActiveSelection = selectedOverview.user.id === user.id;
                  const isChecked = selectedUserIds.has(user.id);
                  const codeValue = inviteCode?.code || user.inviteCode;
                  const rem = user.role !== 'admin' ? getRemainingAccessInfo(user) : null;
                  const isExpired = Boolean(rem?.expired);
                  const originLabel = codeValue
                    ? `Code: ${codeValue}`
                    : user.role === 'admin'
                      ? 'Hôte principal'
                      : user.approvedByHost
                        ? 'Créé par admin'
                        : 'Inscription libre';

                  return (
                    <div
                      key={user.id}
                      className={`rounded-xl border transition-all ${
                        isActiveSelection
                          ? 'bg-[#FB923C]/[0.08] border-[#FB923C]/80 shadow-[0_0_24px_rgba(251,146,60,0.08)]'
                          : 'bg-[#171D2B]/80 border-white/[0.07] hover:border-white/20'
                      }`}
                    >
                      <div className="p-3.5 flex items-start gap-3">
                        {bulkSelectMode && user.role !== 'admin' && (
                          <button
                            type="button"
                            onClick={() => toggleSelectedUser(user.id)}
                            aria-label={`Sélectionner ${user.displayName}`}
                            className="mt-1 text-[#FB923C] cursor-pointer shrink-0"
                          >
                            {isChecked ? (
                              <CheckSquare className="w-4 h-4" />
                            ) : (
                              <Square className="w-4 h-4 text-[#6B7280]" />
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setSelectedClientId(user.id)}
                          className="flex-1 min-w-0 flex items-start gap-3 text-left cursor-pointer"
                        >
                          <div
                            className={`w-10 h-10 rounded-full font-bold text-sm flex items-center justify-center shrink-0 ${getAvatarTone(
                              user
                            )}`}
                          >
                            {user.displayName.slice(0, 1).toUpperCase()}
                          </div>

                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-sm font-semibold text-[#F4F5F7] truncate">
                                  {user.displayName}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                                    user.role === 'admin'
                                      ? 'bg-[#FB923C]/20 text-[#FDBA74]'
                                      : 'bg-[#38BDF8]/15 text-[#7DD3FC]'
                                  }`}
                                >
                                  {user.role === 'admin' ? 'Admin' : 'Client'}
                                </span>
                              </div>
                              {nowPlaying.length > 0 && (
                                <span
                                  title="Lecture en cours"
                                  className="w-2 h-2 rounded-full bg-[#22C55E] shrink-0"
                                />
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="font-mono text-[#9AA3B2] truncate">
                                @{user.username}
                              </span>
                              <span
                                className={`font-medium ${
                                  user.status !== 'active'
                                    ? 'text-[#EF4444]'
                                    : isExpired
                                      ? 'text-[#FCA5A5]'
                                      : 'text-[#22C55E]'
                                }`}
                              >
                                •{' '}
                                {user.status !== 'active'
                                  ? 'Suspendu'
                                  : isExpired
                                    ? 'Expiré'
                                    : 'Actif'}
                              </span>
                            </div>

                            <p className="text-[11px] text-[#9AA3B2] truncate">
                              {originLabel} · {householdProfiles.length} membre
                              {householdProfiles.length > 1 ? 's' : ''} · {devices.length} app.
                            </p>

                            {isActiveSelection ? (
                              <p className="text-[11px] font-medium text-[#FB923C] flex items-center gap-1.5 pt-0.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#FB923C]" />
                                <span>Sélectionné</span>
                              </p>
                            ) : (
                              <p className="text-[11px] text-[#9AA3B2] pt-0.5 truncate">
                                Accès :{' '}
                                <span
                                  className={
                                    isExpired
                                      ? 'text-[#FCA5A5]'
                                      : user.accessExpiresAt
                                        ? 'text-[#FDBA74]'
                                        : 'text-[#D1D5DB]'
                                  }
                                >
                                  {user.role === 'admin' || !user.accessExpiresAt
                                    ? 'Illimité'
                                    : rem?.label}
                                </span>
                              </p>
                            )}
                          </div>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </aside>

            {/* RIGHT DETAIL ORGANIZER PANEL */}
            {(() => {
              const {
                user,
                inviteCode,
                householdProfiles,
                history,
                historyCount,
                totalWatchSeconds,
                nowPlaying,
                devices,
              } = selectedOverview;
              const codeValue = inviteCode?.code || user.inviteCode;
              const sessionPwd = sessionCredentials[user.id];
              const pwdVisible = visibleSessionPwdIds.has(user.id);
              const rem = user.role !== 'admin' ? getRemainingAccessInfo(user) : null;
              const isExpired = Boolean(rem?.expired);
              const playbackBlocked =
                user.role !== 'admin' && user.permissions?.canWatchMedia === false;
              const totalHist = historyCount ?? history.length;

              const cats = user.allowedCategories;
              const isAllCategories = !Array.isArray(cats);
              const isMoviesSeriesPreset =
                Array.isArray(cats) &&
                cats.length === 4 &&
                ['Film', 'Séries', 'Animation', 'Documentaire'].every((c) =>
                  cats.includes(c as MediaCategory)
                );
              const isMusicPreset =
                Array.isArray(cats) &&
                cats.length === 2 &&
                ['Musique', 'Podcast'].every((c) => cats.includes(c as MediaCategory));
              const isKidsPreset =
                Array.isArray(cats) &&
                cats.length === 2 &&
                ['Animation', 'Documentaire'].every((c) => cats.includes(c as MediaCategory));

              const accessStatusSummary =
                user.role === 'admin'
                  ? 'Aucune restriction active (Hôte)'
                  : [
                      user.status !== 'active'
                        ? 'Compte suspendu'
                        : playbackBlocked
                          ? 'Lecture bloquée'
                          : isExpired
                            ? 'Durée expirée'
                            : !user.accessExpiresAt
                              ? 'Durée illimitée'
                              : rem?.label,
                      isAllCategories
                        ? 'Toutes catégories'
                        : `${cats?.length || 0} catégorie(s)`,
                      Array.isArray(user.allowedMediaIds)
                        ? `${user.allowedMediaIds.length} média(s) ciblé(s)`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ');

              const sortedDevices = [...devices].sort(
                (a, b) => Number(b.isOnline) - Number(a.isOnline)
              );
              const visibleDevices = sortedDevices.slice(0, 3);
              const extraDevicesCount = Math.max(0, sortedDevices.length - visibleDevices.length);

              return (
                <section className="lg:col-span-8 rounded-xl bg-[#121722] border border-white/[0.08] p-4 sm:p-5 space-y-4">
                  {/* Selected Client Header */}
                  <div className="pb-4 border-b border-white/[0.07] space-y-3">
                    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div
                          className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full font-bold text-lg sm:text-xl flex items-center justify-center shrink-0 ${getAvatarTone(
                            user
                          )}`}
                        >
                          {user.displayName.slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-lg font-semibold text-[#F4F5F7] truncate">
                              {user.displayName}
                            </h3>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide ${
                                user.role === 'admin'
                                  ? 'bg-[#FB923C]/20 border border-[#FB923C]/40 text-[#FDBA74]'
                                  : 'bg-[#38BDF8]/15 border border-[#38BDF8]/35 text-[#7DD3FC]'
                              }`}
                            >
                              {user.role === 'admin' ? 'ADMINISTRATEUR' : 'CLIENT'}
                            </span>
                            {playbackBlocked && (
                              <span className="px-2 py-0.5 rounded-full bg-[#EF4444]/15 border border-[#EF4444]/35 text-[10px] font-semibold text-[#FCA5A5]">
                                Lecture bloquée
                              </span>
                            )}
                          </div>

                          <p className="text-xs font-mono text-[#9AA3B2]">@{user.username}</p>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9AA3B2]">
                            <span
                              className={`font-medium ${
                                user.status !== 'active'
                                  ? 'text-[#EF4444]'
                                  : isExpired
                                    ? 'text-[#FCA5A5]'
                                    : 'text-[#22C55E]'
                              }`}
                            >
                              ●{' '}
                              {user.status !== 'active'
                                ? 'Suspendu'
                                : isExpired
                                  ? 'Expiré'
                                  : 'Actif'}
                            </span>
                            <span>·</span>
                            <span>
                              {codeValue ? (
                                <button
                                  type="button"
                                  onClick={() => copyText(`inv-${user.id}`, codeValue)}
                                  className="inline-flex items-center gap-1 font-mono text-[#FDBA74] hover:underline cursor-pointer"
                                  title="Copier le code unique"
                                >
                                  <span>Code : {codeValue}</span>
                                  {copiedId === `inv-${user.id}` ? (
                                    <Check className="w-3 h-3 text-[#22C55E]" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              ) : user.role === 'admin' ? (
                                'Hôte principal'
                              ) : user.approvedByHost ? (
                                'Créé par admin'
                              ) : (
                                'Inscription libre'
                              )}
                            </span>
                            <span>·</span>
                            <span>Créé le {formatDateTimeFr(user.createdAt)}</span>
                            <span>·</span>
                            <span className="text-[#FB923C] font-medium">
                              {formatWatchHours(totalWatchSeconds)} d’écoute
                            </span>
                          </div>

                          {sessionPwd && (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#090B10] border border-[#22C55E]/30 text-[11px] mt-1">
                              <span className="text-[#9AA3B2]">Mot de passe défini :</span>
                              <code className="font-mono text-[#86EFAC]">
                                {pwdVisible ? sessionPwd : '••••••••'}
                              </code>
                              <button
                                type="button"
                                onClick={() =>
                                  setVisibleSessionPwdIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(user.id)) next.delete(user.id);
                                    else next.add(user.id);
                                    return next;
                                  })
                                }
                                title={pwdVisible ? 'Masquer' : 'Afficher'}
                                className="text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                              >
                                {pwdVisible ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => copyText(`pwd-${user.id}`, sessionPwd)}
                                title="Copier le mot de passe"
                                className="text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                              >
                                {copiedId === `pwd-${user.id}` ? (
                                  <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Primary Action Buttons */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setPasswordTargetUser(user);
                            setModalNewPassword('');
                            setModalShowPassword(true);
                          }}
                          className="px-3.5 py-2 rounded-xl bg-[#1A202E] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
                        >
                          Modifier le mot de passe
                        </button>

                        {user.role !== 'admin' && (
                          <button
                            type="button"
                            onClick={() => handleToggleUserStatus(user)}
                            className={`px-3.5 py-2 rounded-xl border text-xs font-medium cursor-pointer ${
                              user.status === 'active'
                                ? 'bg-[#FB923C]/10 border-[#FB923C]/50 text-[#FDBA74] hover:bg-[#FB923C]/20'
                                : 'bg-[#22C55E]/15 border-[#22C55E]/50 text-[#86EFAC] hover:bg-[#22C55E]/25'
                            }`}
                          >
                            {user.status === 'active' ? 'Suspendre' : 'Réactiver'}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setControllingUser(user)}
                          className="px-4 py-2 rounded-xl playon-btn-primary text-xs font-semibold cursor-pointer"
                        >
                          Gérer l’accès
                        </button>
                      </div>
                    </div>

                    {/* Subtle Secondary Server Controls */}
                    {user.id !== authState.user?.id && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                        {user.role !== 'admin' ? (
                          <>
                            <button
                              type="button"
                              disabled={inlineSavingUserId === user.id}
                              onClick={() =>
                                void handleQuickPatchUser(
                                  user,
                                  {
                                    permissions: {
                                      ...(user.permissions || {}),
                                      canWatchMedia: playbackBlocked,
                                    },
                                  },
                                  playbackBlocked
                                    ? `Lecture autorisée pour @${user.username}.`
                                    : `Lecture bloquée pour @${user.username}.`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#090B10] border border-white/10 text-[#9AA3B2] hover:text-[#FDBA74] hover:border-[#FB923C]/40 cursor-pointer disabled:opacity-50"
                            >
                              <ShieldOff className="w-3 h-3" />
                              <span>{playbackBlocked ? 'Autoriser lecture' : 'Bloquer lecture'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={inlineSavingUserId === user.id}
                              onClick={() =>
                                void handleQuickPatchUser(
                                  user,
                                  { role: 'admin' },
                                  `@${user.username} validé comme Administrateur par le propriétaire.`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#090B10] border border-white/10 text-[#FDBA74] hover:border-[#FB923C]/50 cursor-pointer disabled:opacity-50"
                            >
                              <ShieldCheck className="w-3 h-3" />
                              <span>Valider Admin</span>
                            </button>

                            {confirmDeleteUserId === user.id ? (
                              <span className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUser(user)}
                                  className="px-2.5 py-1 rounded-lg bg-[#EF4444] text-white font-semibold cursor-pointer"
                                >
                                  Confirmer suppression
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserId(null)}
                                  className="px-2 py-1 rounded-lg bg-[#090B10] border border-white/10 text-[#9AA3B2] cursor-pointer"
                                >
                                  Annuler
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(user.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#090B10] border border-white/10 text-[#9AA3B2] hover:text-[#FCA5A5] hover:border-[#EF4444]/40 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Supprimer</span>
                              </button>
                            )}
                          </>
                        ) : (
                          activeAdminCount > 1 && (
                            <button
                              type="button"
                              disabled={inlineSavingUserId === user.id}
                              onClick={() =>
                                void handleQuickPatchUser(
                                  user,
                                  { role: 'viewer' },
                                  `Droits Administrateur retirés pour @${user.username}.`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#090B10] border border-white/10 text-[#9AA3B2] hover:text-[#FCA5A5] cursor-pointer disabled:opacity-50"
                            >
                              <span>Retirer Admin</span>
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>

                  {/* 2x2 Organizer Cards Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* 1. MEMBRES DU FOYER */}
                    <div className="rounded-xl bg-[#161C29]/80 border border-white/[0.07] p-4 space-y-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                        MEMBRES DU FOYER ({householdProfiles.length})
                      </h4>

                      {householdProfiles.length === 0 ? (
                        <p className="text-xs text-[#6B7280] py-2">
                          Aucun profil de foyer créé pour ce compte.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-48 overflow-y-auto playon-scroll pr-1">
                          {householdProfiles.map((prof, idx) => (
                            <div
                              key={prof.id}
                              className="flex items-center justify-between gap-2.5 py-1.5"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <ProfileAvatar
                                  name={prof.name}
                                  username={prof.username || prof.linkedUsername}
                                  avatarColor={prof.avatarColor}
                                  avatarUrl={prof.avatarUrl}
                                  className="w-7 h-7 text-xs"
                                />
                                <span className="text-xs sm:text-sm font-medium text-[#F4F5F7] truncate">
                                  {prof.name}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
                                <span className="inline-flex items-center gap-1 text-[#9AA3B2]">
                                  {prof.isKids && <User className="w-3 h-3 text-[#9AA3B2]" />}
                                  <span>
                                    {prof.isKids
                                      ? 'Enfant'
                                      : idx === 0
                                        ? 'Standard (Titulaire)'
                                        : 'Standard'}
                                  </span>
                                </span>
                                {prof.isKids && (
                                  <span className="px-2 py-0.5 rounded-full bg-[#FB923C]/15 border border-[#FB923C]/40 text-[10px] font-medium text-[#FDBA74]">
                                    Contrôle parental
                                  </span>
                                )}
                                {prof.hasPin && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/5 text-[10px] text-[#FDBA74]">
                                    <Lock className="w-2.5 h-2.5" />
                                    <span>NIP</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 2. CONTRÔLE D'ACCÈS & DURÉE */}
                    <div className="rounded-xl bg-[#161C29]/80 border border-white/[0.07] p-4 space-y-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                        CONTRÔLE D’ACCÈS &amp; DURÉE
                      </h4>

                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-[#9AA3B2] mr-1">Accès au catalogue :</span>
                          <button
                            type="button"
                            disabled={user.role === 'admin' || inlineSavingUserId === user.id}
                            onClick={() =>
                              void handleQuickPatchUser(
                                user,
                                { allowedCategories: null },
                                `Toutes les catégories autorisées pour @${user.username}.`
                              )
                            }
                            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer disabled:cursor-default ${
                              user.role === 'admin' || isAllCategories
                                ? 'bg-[#FB923C]/20 border-[#FB923C]/60 text-[#FDBA74]'
                                : 'bg-[#0D1119] border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                            }`}
                          >
                            Toutes catégories
                          </button>

                          {user.role !== 'admin' && (
                            <>
                              <button
                                type="button"
                                disabled={inlineSavingUserId === user.id}
                                onClick={() =>
                                  void handleQuickPatchUser(
                                    user,
                                    {
                                      allowedCategories: [
                                        'Film',
                                        'Séries',
                                        'Animation',
                                        'Documentaire',
                                      ],
                                    },
                                    `Accès Films & Séries appliqué pour @${user.username}.`
                                  )
                                }
                                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer ${
                                  isMoviesSeriesPreset
                                    ? 'bg-[#FB923C]/20 border-[#FB923C]/60 text-[#FDBA74]'
                                    : 'bg-[#0D1119] border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                                }`}
                              >
                                Films &amp; Séries
                              </button>

                              <button
                                type="button"
                                disabled={inlineSavingUserId === user.id}
                                onClick={() =>
                                  void handleQuickPatchUser(
                                    user,
                                    { allowedCategories: ['Animation', 'Documentaire'] },
                                    `Accès Enfants appliqué pour @${user.username}.`
                                  )
                                }
                                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer ${
                                  isKidsPreset
                                    ? 'bg-[#FB923C]/20 border-[#FB923C]/60 text-[#FDBA74]'
                                    : 'bg-[#0D1119] border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                                }`}
                              >
                                Enfants
                              </button>

                              <button
                                type="button"
                                disabled={inlineSavingUserId === user.id}
                                onClick={() =>
                                  void handleQuickPatchUser(
                                    user,
                                    { allowedCategories: ['Musique', 'Podcast'] },
                                    `Accès Musique appliqué pour @${user.username}.`
                                  )
                                }
                                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer ${
                                  isMusicPreset
                                    ? 'bg-[#FB923C]/20 border-[#FB923C]/60 text-[#FDBA74]'
                                    : 'bg-[#0D1119] border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                                }`}
                              >
                                Musique
                              </button>

                              <button
                                type="button"
                                onClick={() => setControllingUser(user)}
                                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer ${
                                  !isAllCategories &&
                                  !isMoviesSeriesPreset &&
                                  !isKidsPreset &&
                                  !isMusicPreset
                                    ? 'bg-[#FB923C]/20 border-[#FB923C]/60 text-[#FDBA74]'
                                    : 'bg-[#0D1119] border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                                }`}
                              >
                                Personnaliser
                              </button>
                            </>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-[#9AA3B2] mr-1">Durée d’accès :</span>
                          <button
                            type="button"
                            disabled={user.role === 'admin' || inlineSavingUserId === user.id}
                            onClick={() =>
                              void handleQuickPatchUser(
                                user,
                                { accessDaysLimit: null },
                                `Accès passé à Indéfini pour @${user.username}.`
                              )
                            }
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer disabled:cursor-default ${
                              user.role === 'admin' || !user.accessExpiresAt
                                ? 'bg-[#1D2434] border-white/25 text-[#F4F5F7]'
                                : 'bg-[#0D1119] border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                            }`}
                          >
                            Indéfini
                          </button>

                          {user.role !== 'admin' && (() => {
                            const draftDays =
                              customDaysByUserId[user.id] ??
                              (user.accessDaysLimit ? String(user.accessDaysLimit) : '');
                            const applyCustomDays = () => {
                              const parsed = Math.max(
                                1,
                                Math.min(3650, Math.round(Number(draftDays) || 0))
                              );
                              if (!Number.isFinite(Number(draftDays)) || Number(draftDays) < 1) {
                                return;
                              }
                              void handleQuickPatchUser(
                                user,
                                { accessDaysLimit: parsed },
                                `Durée définie à ${parsed} jour${parsed > 1 ? 's' : ''} pour @${user.username}.`
                              );
                            };
                            return (
                              <div className="inline-flex items-center gap-1.5">
                                <input
                                  id={`user-access-days-${user.id}`}
                                  name={`user-access-days-${user.id}`}
                                  type="number"
                                  min={1}
                                  max={3650}
                                  inputMode="numeric"
                                  value={draftDays}
                                  disabled={inlineSavingUserId === user.id}
                                  onChange={(e) =>
                                    setCustomDaysByUserId((prev) => ({
                                      ...prev,
                                      [user.id]: e.target.value,
                                    }))
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      applyCustomDays();
                                    }
                                  }}
                                  placeholder="Jours"
                                  aria-label={`Nombre de jours d’accès pour @${user.username}`}
                                  className="w-20 px-2 py-1 rounded-md bg-[#0D1119] border border-white/15 focus:border-[#FB923C] focus:outline-none text-[11px] font-mono tabular-nums text-[#F4F5F7] placeholder:text-[#6B7280] disabled:opacity-50"
                                />
                                <button
                                  type="button"
                                  disabled={
                                    inlineSavingUserId === user.id ||
                                    !draftDays.trim() ||
                                    Number(draftDays) < 1
                                  }
                                  onClick={applyCustomDays}
                                  className="px-2.5 py-1 rounded-md bg-[#FB923C]/10 border border-[#FB923C]/45 text-[11px] font-medium text-[#FDBA74] hover:bg-[#FB923C]/20 cursor-pointer disabled:opacity-50 disabled:cursor-default"
                                >
                                  Appliquer
                                </button>
                              </div>
                            );
                          })()}
                        </div>

                        <p className="pt-1 flex items-center gap-1.5 text-[11px] text-[#9AA3B2]">
                          <Info className="w-3.5 h-3.5 text-[#9AA3B2] shrink-0" />
                          <span>{accessStatusSummary}</span>
                        </p>
                      </div>
                    </div>

                    {/* 3. APPAREILS AUTORISÉS */}
                    <div className="rounded-xl bg-[#161C29]/80 border border-white/[0.07] p-4 flex flex-col justify-between gap-3">
                      <div className="space-y-3">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                          APPAREILS AUTORISÉS ({devices.length})
                        </h4>

                        {devices.length === 0 ? (
                          <p className="text-xs text-[#6B7280] py-2">
                            Aucun appareil enregistré pour ce compte.
                          </p>
                        ) : (
                          <div className="space-y-2.5">
                            {visibleDevices.map((dev) => (
                              <div
                                key={dev.id}
                                className="flex items-center justify-between gap-3 py-1"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div className="p-1.5 rounded-lg bg-[#0D1119] border border-white/[0.06] shrink-0">
                                    <DeviceIcon type={dev.deviceType} />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-xs sm:text-sm font-medium text-[#F4F5F7] truncate">
                                      {dev.deviceName}
                                    </p>
                                    <p
                                      className={`text-[11px] truncate ${
                                        dev.isOnline ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
                                      }`}
                                    >
                                      {dev.isOnline
                                        ? 'Session active - En cours'
                                        : dev.ipAddress || `${dev.osName} · ${dev.browserOrApp}`}
                                    </p>
                                  </div>
                                </div>

                                <span
                                  className={`text-[11px] font-medium shrink-0 ${
                                    dev.isOnline ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
                                  }`}
                                >
                                  {dev.isOnline ? 'En ligne' : 'Hors ligne'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {devices.length > 0 && (
                        <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-xs">
                          <span className="text-[#9AA3B2]">
                            {extraDevicesCount > 0
                              ? `+ ${extraDevicesCount} autre${extraDevicesCount > 1 ? 's' : ''} terminaux enregistrés`
                              : `${devices.length} terminal enregistré`}
                          </span>
                          <button
                            type="button"
                            onClick={() => setDevicesModalUserId(user.id)}
                            className="inline-flex items-center gap-1 font-medium text-[#FB923C] hover:text-[#FDBA74] cursor-pointer"
                          >
                            <span>
                              Gérer les {devices.length} appareil{devices.length > 1 ? 's' : ''}
                            </span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* 4. ACTIVITÉ & DERNIÈRES LECTURES */}
                    <div className="rounded-xl bg-[#161C29]/80 border border-white/[0.07] p-4 flex flex-col justify-between gap-3">
                      <div className="space-y-3">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                          ACTIVITÉ &amp; DERNIÈRES LECTURES
                        </h4>

                        <div className="space-y-1.5">
                          <p className="text-[11px] font-semibold text-[#22C55E] flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
                            <span>EN DIRECT ({nowPlaying.length})</span>
                          </p>
                          {nowPlaying.length === 0 ? (
                            <p className="text-xs text-[#9AA3B2]">Aucune lecture active</p>
                          ) : (
                            <div className="space-y-1.5">
                              {nowPlaying.slice(0, 2).map((np) => (
                                <div
                                  key={np.sessionKey}
                                  className="px-2.5 py-2 rounded-lg bg-[#0D1119] border border-[#22C55E]/30 space-y-0.5"
                                >
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <span className="font-medium text-[#F4F5F7] truncate">
                                      {np.mediaTitle}
                                    </span>
                                    <span className="text-[10px] font-mono text-[#22C55E] shrink-0">
                                      {formatDuration(np.positionSec)}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#9AA3B2] truncate">
                                    {np.profileName} · {np.deviceName}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5 pt-1">
                          <p className="text-xs font-medium text-[#9AA3B2]">Historique récent</p>
                          {history.length === 0 ? (
                            <p className="text-xs text-[#6B7280]">
                              Aucun média lu pour ce foyer pour l’instant.
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {history.slice(0, 3).map(({ profileId, entry }) => {
                                const epLabel = formatSeriesEpisodeLabel(entry);
                                return (
                                  <div
                                    key={`${profileId}-${entry.mediaId}`}
                                    className="flex items-center justify-between gap-3 text-xs"
                                  >
                                    <span className="text-[#F4F5F7] font-medium truncate">
                                      {entry.title || entry.mediaId}
                                      {epLabel ? ` · ${epLabel}` : ''}
                                    </span>
                                    <span className="text-[11px] text-[#9AA3B2] font-mono tabular-nums shrink-0">
                                      {formatHistoryTimestamp(entry.updatedAt)}
                                      {entry.positionSec > 0
                                        ? ` · ${formatDuration(entry.positionSec)}`
                                        : ''}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="pt-2 border-t border-white/[0.06] flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setHistoryProfileFilter('all');
                            setHistoryModalUserId(user.id);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#FB923C] hover:text-[#FDBA74] cursor-pointer"
                        >
                          <span>
                            Voir l’historique complet ({totalHist} lecture
                            {totalHist > 1 ? 's' : ''})
                          </span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              );
            })()}
          </div>
        )}

        {/* Organizer Footer */}
        <div className="px-4 sm:px-6 py-3 border-t border-white/[0.07] bg-[#0C1018] flex flex-wrap items-center justify-between gap-2 text-xs text-[#9AA3B2]">
          <span>
            Affichage de {filteredOverview.length} client{filteredOverview.length > 1 ? 's' : ''}{' '}
            sur {usersOverview.length}
          </span>
          <button
            type="button"
            onClick={() => openInviteModal('invite')}
            className="inline-flex items-center gap-1.5 text-[#FDBA74] hover:underline cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Codes d’invitation uniques</span>
            {(pendingInvites.length > 0 || pendingUsers.length > 0) && (
              <span className="px-1.5 py-0.5 rounded bg-[#FB923C]/15 font-mono tabular-nums text-[11px] text-[#FDBA74]">
                {pendingInvites.length + pendingUsers.length}
              </span>
            )}
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Matching Pending Users or Invites when Searching */}
      {isSearching && (matchingPendingUsers.length > 0 || matchingPendingInvites.length > 0) && (
        <div className="bg-[#11151E] border border-[#FB923C]/35 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#FDBA74] flex items-center gap-2">
              <KeyRound className="w-4 h-4" />
              <span>Comptes ou invitations en attente correspondant à « {searchQuery} »</span>
            </p>
            <button
              type="button"
              onClick={() => openInviteModal('invite')}
              className="text-xs text-[#FB923C] hover:underline cursor-pointer"
            >
              Gérer les codes uniques →
            </button>
          </div>
          <div className="space-y-2">
            {matchingPendingUsers.map((u) => (
              <div
                key={u.id}
                className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-semibold text-[#F4F5F7]">{u.displayName}</span>{' '}
                  <span className="font-mono text-[#9AA3B2]">@{u.username}</span>{' '}
                  <span className="ml-1 px-2 py-0.5 rounded bg-[#FB923C]/15 text-[#FDBA74] text-[10px]">
                    En attente d’approbation
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleApprovePending(u.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#22C55E] text-[#090B10] font-semibold cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Approuver maintenant</span>
                </button>
              </div>
            ))}
            {matchingPendingInvites.map((inv) => (
              <div
                key={inv.id}
                className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-[#FDBA74]">{inv.code}</span> ·{' '}
                  <span className="text-[#F4F5F7]">{inv.label}</span>
                  <span className="ml-2 text-[#9AA3B2]">
                    (code non encore utilisé par le client)
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Invite / Create Client Account / Unique Code Modal */}
      {inviteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Inviter ou créer un compte client"
        >
          <div className="w-full max-w-2xl max-h-[88dvh] overflow-y-auto bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {inviteModalTab === 'invite' ? (
                  <KeyRound className="w-5 h-5 text-[#FB923C]" />
                ) : (
                  <UserPlus className="w-5 h-5 text-[#FB923C]" />
                )}
                <h3 className="text-base font-semibold text-[#F4F5F7]">
                  Inviter ou créer un compte relié au serveur
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInviteModalOpen(false)}
                aria-label="Fermer"
                className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setInviteModalTab('viewer');
                  setNewClientRole('viewer');
                }}
                className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer whitespace-nowrap ${
                  inviteModalTab === 'viewer'
                    ? 'playon-btn-primary'
                    : 'bg-[#090B10] border border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                }`}
              >
                Compte Client
              </button>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setInviteModalTab('admin');
                  setNewClientRole('admin');
                }}
                className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer whitespace-nowrap ${
                  inviteModalTab === 'admin'
                    ? 'playon-btn-primary'
                    : 'bg-[#090B10] border border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                }`}
              >
                Admin (propriétaire)
              </button>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setInviteModalTab('invite');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium cursor-pointer whitespace-nowrap ${
                  inviteModalTab === 'invite'
                    ? 'playon-btn-primary'
                    : 'bg-[#090B10] border border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Générer un code unique</span>
                {(pendingInvites.length > 0 || pendingUsers.length > 0) && (
                  <span
                    className={`px-1.5 py-0.2 rounded font-mono tabular-nums text-[10px] ${
                      inviteModalTab === 'invite'
                        ? 'bg-black/25 text-[#090B10] font-bold'
                        : 'bg-[#FB923C]/15 text-[#FDBA74]'
                    }`}
                  >
                    {pendingInvites.length + pendingUsers.length}
                  </span>
                )}
              </button>
            </div>

            {inviteModalTab !== 'invite' ? (
              <form onSubmit={handleCreateClientAccount} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    name="new-client-display-name"
                    type="text"
                    required
                    value={newClientName}
                    onChange={(e) => setNewClientName(e.target.value)}
                    placeholder="Nom / Prénom (ex. Sophie)"
                    className="px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                  <input
                    name="new-client-username"
                    type="text"
                    autoComplete="username"
                    required
                    minLength={3}
                    maxLength={32}
                    value={newClientUser}
                    onChange={(e) => setNewClientUser(e.target.value)}
                    placeholder="Identifiant"
                    className="px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                  <div className="relative">
                    <input
                      name="new-client-password"
                      type={showNewClientPass ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={6}
                      value={newClientPass}
                      onChange={(e) => setNewClientPass(e.target.value)}
                      placeholder="Mot de passe (6+ car.)"
                      className="w-full pl-3 pr-9 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewClientPass((prev) => !prev)}
                      aria-label={showNewClientPass ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      title={showNewClientPass ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                    >
                      {showNewClientPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {newClientRole === 'admin' ? (
                  <p className="pt-2 border-t border-white/[0.06] text-xs text-[#FDBA74] flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>
                      Ce compte sera validé comme Administrateur avec accès complet au serveur.
                    </span>
                  </p>
                ) : (
                  <div className="pt-2 border-t border-white/[0.06] space-y-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[#9AA3B2]">Accès au catalogue :</span>
                        <button
                          type="button"
                          onClick={() => setNewClientAllCategories(true)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                            newClientAllCategories
                              ? 'playon-btn-primary'
                              : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                          }`}
                        >
                          Toutes catégories
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewClientAllCategories(false)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                            !newClientAllCategories
                              ? 'playon-btn-primary'
                              : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                          }`}
                        >
                          Restreindre
                        </button>
                      </div>
                      {!newClientAllCategories && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {ALL_CATEGORIES.map((cat) => {
                            const checked = newClientCategories.includes(cat);
                            return (
                              <button
                                key={cat}
                                type="button"
                                onClick={() =>
                                  setNewClientCategories((prev) =>
                                    prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
                                  )
                                }
                                className={`px-2 py-1 rounded-md text-[11px] border cursor-pointer ${
                                  checked
                                    ? 'bg-[#FB923C]/20 border-[#FB923C]/50 text-[#FDBA74]'
                                    : 'bg-[#090B10] border-white/10 text-[#9AA3B2]'
                                }`}
                              >
                                {cat}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[#9AA3B2]">Durée d’accès :</span>
                      <button
                        type="button"
                        onClick={() => setNewClientDurationMode('unlimited')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                          newClientDurationMode === 'unlimited'
                            ? 'playon-btn-primary'
                            : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                        }`}
                      >
                        Indéfini
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewClientDurationMode('days')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                          newClientDurationMode === 'days'
                            ? 'playon-btn-primary'
                            : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                        }`}
                      >
                        X jours
                      </button>
                      {newClientDurationMode === 'days' && (
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            name="new-client-days"
                            type="number"
                            min={1}
                            max={3650}
                            value={newClientDays}
                            onChange={(e) => setNewClientDays(e.target.value)}
                            className="w-20 px-2.5 py-1 rounded-md bg-[#090B10] border border-white/15 text-[11px] font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                          />
                          <span className="text-[11px] text-[#9AA3B2]">jours</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {error && <p className="text-xs text-[#EF4444]">{error}</p>}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setInviteModalOpen(false)}
                    className="px-4 py-2 rounded-lg text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={creatingClient}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl playon-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>
                      {creatingClient
                        ? 'Création...'
                        : newClientRole === 'admin'
                          ? 'Ajouter Admin'
                          : 'Créer le client'}
                    </span>
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/[0.06] text-[11px]">
                  <div className="flex flex-wrap items-center gap-2 text-[#9AA3B2]">
                    <span className="inline-flex items-center gap-1 text-[#22C55E] font-medium">
                      <Server className="w-3.5 h-3.5" />
                      <span>{serverName}</span>
                    </span>
                    <span className="font-mono text-[#6B7280]">
                      ({serverInstanceId || 'local'})
                    </span>
                    <span>·</span>
                    <span>
                      Code requis :{' '}
                      <strong
                        className={
                          privacy?.requireInviteCode ? 'text-[#22C55E]' : 'text-[#FDBA74]'
                        }
                      >
                        {privacy?.requireInviteCode ? 'Oui' : 'Optionnel'}
                      </strong>
                    </span>
                  </div>
                  {onSwitchToNetworkTab && (
                    <button
                      type="button"
                      onClick={() => {
                        setInviteModalOpen(false);
                        onSwitchToNetworkTab();
                      }}
                      className="text-[11px] font-medium text-[#FB923C] hover:text-[#FDBA74] cursor-pointer whitespace-nowrap"
                    >
                      Régler dans Réseau →
                    </button>
                  )}
                </div>

                <form onSubmit={handleCreateCode} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      name="invite-label"
                      type="text"
                      maxLength={64}
                      value={labelInput}
                      onChange={(e) => setLabelInput(e.target.value)}
                      placeholder="Nom / Foyer invité (ex. Famille Julie)"
                      className="sm:col-span-2 px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                    <select
                      name="invite-expires-hours"
                      value={expiresHours}
                      onChange={(e) => setExpiresHours(e.target.value)}
                      className="px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    >
                      <option value="24">Code valide 24 h</option>
                      <option value="168">Code valide 7 jours</option>
                      <option value="720">Code valide 30 jours</option>
                      <option value="0">Sans expiration</option>
                    </select>
                  </div>

                  <div className="pt-2 border-t border-white/[0.06] space-y-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[#9AA3B2]">Accès au catalogue :</span>
                        <button
                          type="button"
                          onClick={() => setInviteAllCategories(true)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                            inviteAllCategories
                              ? 'playon-btn-primary'
                              : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                          }`}
                        >
                          Toutes catégories
                        </button>
                        <button
                          type="button"
                          onClick={() => setInviteAllCategories(false)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                            !inviteAllCategories
                              ? 'playon-btn-primary'
                              : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                          }`}
                        >
                          Restreindre
                        </button>
                      </div>
                      {!inviteAllCategories && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {ALL_CATEGORIES.map((cat) => {
                            const active = inviteAllowedCategories.includes(cat);
                            return (
                              <button
                                key={cat}
                                type="button"
                                onClick={() =>
                                  setInviteAllowedCategories((prev) =>
                                    prev.includes(cat)
                                      ? prev.filter((c) => c !== cat)
                                      : [...prev, cat]
                                  )
                                }
                                className={`px-2 py-1 rounded-md text-[11px] border cursor-pointer ${
                                  active
                                    ? 'bg-[#FB923C]/20 border-[#FB923C]/50 text-[#FDBA74]'
                                    : 'bg-[#090B10] border-white/10 text-[#9AA3B2]'
                                }`}
                              >
                                {cat}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[#9AA3B2]">Durée d’accès :</span>
                      <button
                        type="button"
                        onClick={() => setInviteDurationMode('unlimited')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                          inviteDurationMode === 'unlimited'
                            ? 'playon-btn-primary'
                            : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                        }`}
                      >
                        Indéfini
                      </button>
                      <button
                        type="button"
                        onClick={() => setInviteDurationMode('days')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                          inviteDurationMode === 'days'
                            ? 'playon-btn-primary'
                            : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                        }`}
                      >
                        X jours
                      </button>
                      {inviteDurationMode === 'days' && (
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            name="invite-access-days"
                            type="number"
                            min={1}
                            max={3650}
                            value={inviteAccessDays}
                            onChange={(e) => setInviteAccessDays(e.target.value)}
                            className="w-20 px-2.5 py-1 rounded-md bg-[#090B10] border border-white/15 text-[11px] font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                          />
                          <span className="text-[11px] text-[#9AA3B2]">jours</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {error && <p className="text-xs text-[#EF4444]">{error}</p>}

                  {lastCreatedInvite && (
                    <div className="p-3.5 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/35 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-[11px] font-medium text-[#86EFAC]">
                          Code unique généré pour « {lastCreatedInvite.label} »
                        </p>
                        <p className="font-mono text-base font-bold tracking-wider text-[#F4F5F7] tabular-nums">
                          {lastCreatedInvite.code}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            copyText(`new-code-${lastCreatedInvite.id}`, lastCreatedInvite.code)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#22C55E] cursor-pointer"
                        >
                          {copiedId === `new-code-${lastCreatedInvite.id}` ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                              <span>Copié</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copier code</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              `new-link-${lastCreatedInvite.id}`,
                              `${shareBaseUrl.replace(/\/$/, '')}/?invite=${encodeURIComponent(
                                lastCreatedInvite.code
                              )}&mode=client`
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#22C55E] cursor-pointer"
                        >
                          {copiedId === `new-link-${lastCreatedInvite.id}` ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                              <span>Lien copié</span>
                            </>
                          ) : (
                            <>
                              <Link2 className="w-3.5 h-3.5" />
                              <span>Copier le lien</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setInviteModalOpen(false)}
                      className="px-4 py-2 rounded-lg text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                    >
                      Fermer
                    </button>
                    <button
                      type="submit"
                      disabled={creating}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl playon-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>{creating ? 'Génération...' : 'Générer un code unique'}</span>
                    </button>
                  </div>
                </form>

                {/* Active Unused Invite Codes */}
                <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-[#F4F5F7]">
                      Codes uniques en attente ({pendingInvites.length})
                    </h4>
                    <button
                      type="button"
                      onClick={loadAll}
                      className="inline-flex items-center gap-1 text-[11px] text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                      <span>Actualiser</span>
                    </button>
                  </div>

                  {pendingInvites.length === 0 ? (
                    <p className="text-xs text-[#9AA3B2] py-3 px-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
                      Aucun code en attente. Générez un code ci-dessus pour inviter un client.
                    </p>
                  ) : (
                    <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl overflow-hidden max-h-56 overflow-y-auto">
                      {pendingInvites.map((inv) => {
                        const inviteUrl = `${shareBaseUrl.replace(
                          /\/$/,
                          ''
                        )}/?invite=${encodeURIComponent(inv.code)}&mode=client`;
                        return (
                          <div
                            key={inv.id}
                            className="p-3 bg-[#090B10]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="px-2 py-0.5 rounded-md bg-[#FB923C]/15 border border-[#FB923C]/40 font-mono text-xs font-bold tracking-wider text-[#FDBA74]">
                                  {inv.code}
                                </span>
                                <span className="text-xs font-medium text-[#F4F5F7] truncate">
                                  {inv.label}
                                </span>
                              </div>
                              <p className="text-[11px] text-[#9AA3B2] font-mono">
                                {inv.expiresAt
                                  ? `Expire le ${formatHistoryTimestamp(Date.parse(inv.expiresAt))}`
                                  : 'Code permanent'}
                                {' · '}
                                {Array.isArray(inv.allowedCategories)
                                  ? inv.allowedCategories.join(', ') || 'Aucune catégorie'
                                  : 'Toutes catégories'}
                                {' · '}
                                {inv.accessDaysLimit
                                  ? `Accès ${inv.accessDaysLimit} j`
                                  : 'Accès indéfini'}
                              </p>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => copyText(`code-${inv.id}`, inv.code)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#171C28] text-[11px] font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
                              >
                                {copiedId === `code-${inv.id}` ? (
                                  <>
                                    <Check className="w-3 h-3 text-[#22C55E]" />
                                    <span>Copié</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Code</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => copyText(`link-${inv.id}`, inviteUrl)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#171C28] text-[11px] font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
                              >
                                {copiedId === `link-${inv.id}` ? (
                                  <>
                                    <Check className="w-3 h-3 text-[#22C55E]" />
                                    <span>Copié</span>
                                  </>
                                ) : (
                                  <>
                                    <Link2 className="w-3 h-3" />
                                    <span>Lien</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => handleRevokeCode(inv.id)}
                                title="Révoquer ce code"
                                className="p-1.5 rounded-lg bg-[#171C28] text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Pending Approval Requests */}
                {pendingUsers.length > 0 && (
                  <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                    <h4 className="text-xs font-semibold text-[#FDBA74]">
                      Demandes en attente d’approbation ({pendingUsers.length})
                    </h4>
                    <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl overflow-hidden">
                      {pendingUsers.map((u) => (
                        <div
                          key={u.id}
                          className="p-3 bg-[#090B10]/70 flex flex-wrap items-center justify-between gap-2.5"
                        >
                          <div>
                            <p className="text-xs font-medium text-[#F4F5F7]">{u.displayName}</p>
                            <p className="text-[11px] text-[#9AA3B2] font-mono">@{u.username}</p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleApprovePending(u.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#22C55E] text-[#090B10] text-[11px] font-semibold hover:bg-[#34D399] cursor-pointer"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>Approuver</span>
                            </button>
                            {confirmDeleteUserId === u.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUser(u)}
                                  className="px-2 py-1 rounded-lg bg-[#EF4444] text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  Confirmer
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserId(null)}
                                  className="px-2 py-1 rounded-lg bg-[#171C28] text-[11px] text-[#9AA3B2] cursor-pointer"
                                >
                                  Annuler
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(u.id)}
                                title="Refuser / Effacer ce compte"
                                className="p-1.5 rounded-lg bg-[#171C28] text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dedicated Authorized Devices Modal */}
      {devicesModalOverview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={`Appareils de ${devicesModalOverview.user.displayName}`}
        >
          <div className="w-full max-w-2xl max-h-[85dvh] bg-[#11151E] border border-white/10 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4 bg-[#0D1017]">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Monitor className="w-4 h-4 text-[#38BDF8]" />
                  <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                    Appareils autorisés · {devicesModalOverview.user.displayName}
                  </h3>
                </div>
                <p className="text-xs text-[#9AA3B2] mt-0.5">
                  @{devicesModalOverview.user.username} · {devicesModalOverview.devices.length}{' '}
                  appareil{devicesModalOverview.devices.length > 1 ? 's' : ''} enregistré
                  {devicesModalOverview.devices.length > 1 ? 's' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDevicesModalUserId(null)}
                aria-label="Fermer"
                className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto playon-scroll p-5 space-y-2.5">
              {devicesModalOverview.devices.length === 0 ? (
                <p className="text-xs text-[#6B7280] text-center py-8">
                  Aucun appareil enregistré pour cet utilisateur.
                </p>
              ) : (
                devicesModalOverview.devices.map((dev) => (
                  <div
                    key={dev.id}
                    className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#090B10] border border-white/[0.06]"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="p-2 rounded-lg bg-[#171C28] shrink-0 mt-0.5">
                        <DeviceIcon type={dev.deviceType} />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate">
                          {dev.deviceName}
                        </p>
                        <p className="text-[11px] text-[#9AA3B2] truncate">
                          {dev.osName} · {dev.browserOrApp} · IP {dev.ipAddress}
                        </p>
                        {dev.lastMediaTitle && (
                          <p className="text-[11px] text-[#D1D5DB] truncate">
                            Dernier média : {dev.lastMediaTitle}
                          </p>
                        )}
                        <p className="text-[10px] text-[#6B7280]">
                          Vu le {formatHistoryTimestamp(Date.parse(dev.lastSeenAt))}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                        dev.isOnline
                          ? 'bg-[#22C55E]/15 text-[#22C55E]'
                          : 'bg-white/5 text-[#9AA3B2]'
                      }`}
                    >
                      {dev.isOnline ? 'En ligne' : 'Hors ligne'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quick Password Reset / Generator Modal */}
      {passwordTargetUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Mot de passe de ${passwordTargetUser.displayName}`}
        >
          <form
            onSubmit={handleSaveModalPassword}
            className="w-full max-w-md bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-[#F4F5F7]">
                  Mot de passe · {passwordTargetUser.displayName}
                </h3>
                <p className="text-xs font-mono text-[#9AA3B2]">@{passwordTargetUser.username}</p>
              </div>
              <button
                type="button"
                onClick={() => setPasswordTargetUser(null)}
                className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#9AA3B2] leading-relaxed">
              Les mots de passe existants sont protégés par hachage <code className="font-mono">scrypt</code> et ne peuvent jamais être lus en clair. Définissez ou générez un nouveau mot de passe à transmettre au client.
            </p>

            <div className="space-y-2">
              <input
                type="text"
                name="host-modal-username"
                autoComplete="username"
                value={passwordTargetUser.username}
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                className="sr-only"
              />
              <div className="relative">
                <input
                  name="host-modal-new-password"
                  type={modalShowPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={6}
                  maxLength={128}
                  value={modalNewPassword}
                  onChange={(e) => setModalNewPassword(e.target.value)}
                  placeholder="Nouveau mot de passe (6+ caractères)"
                  className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#090B10] border border-white/15 text-sm font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                <button
                  type="button"
                  onClick={() => setModalShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                >
                  {modalShowPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setModalNewPassword(generateReadablePassword());
                  setModalShowPassword(true);
                }}
                className="inline-flex items-center gap-1.5 text-xs text-[#FDBA74] hover:underline cursor-pointer"
              >
                <Dices className="w-3.5 h-3.5" />
                <span>Générer un mot de passe sécurisé</span>
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPasswordTargetUser(null)}
                className="px-4 py-2 rounded-lg text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingModalPassword || modalNewPassword.length < 6}
                className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
              >
                {savingModalPassword ? 'Enregistrement...' : 'Appliquer & Afficher'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Dedicated Client Watch History Modal */}
      {historyModalOverview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={`Historique de ${historyModalOverview.user.displayName}`}
        >
          <div className="w-full max-w-3xl max-h-[90dvh] bg-[#11151E] border border-white/10 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4 bg-[#0D1017]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <History className="w-4 h-4 text-[#FB923C]" />
                  <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                    Historique de visionnage · {historyModalOverview.user.displayName}
                  </h3>
                </div>
                <p className="text-xs text-[#9AA3B2] mt-0.5">
                  @{historyModalOverview.user.username} ·{' '}
                  <strong className="text-[#FB923C]">
                    {formatWatchHours(historyModalOverview.totalWatchSeconds)}
                  </strong>{' '}
                  d’écoute cumulée · {historyModalOverview.householdProfiles.length} membre(s) dans
                  le foyer
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalUserId(null)}
                aria-label="Fermer"
                className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {historyModalOverview.householdProfiles.length > 1 && (
              <div className="px-5 py-3 border-b border-white/[0.06] flex flex-wrap items-center gap-1.5 bg-[#090B10]/50">
                <button
                  type="button"
                  onClick={() => {
                    setHistoryProfileFilter('all');
                    setHistoryVisibleLimit(40);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                    historyProfileFilter === 'all'
                      ? 'playon-btn-primary'
                      : 'bg-[#171C28] text-[#9AA3B2] hover:text-[#F4F5F7]'
                  }`}
                >
                  Tous les membres ({historyModalOverview.history.length})
                </button>
                {historyModalOverview.householdProfiles.map((prof) => {
                  const count = historyModalOverview.history.filter(
                    (h) => h.profileId === prof.id
                  ).length;
                  return (
                    <button
                      key={prof.id}
                      type="button"
                      onClick={() => {
                        setHistoryProfileFilter(prof.id);
                        setHistoryVisibleLimit(40);
                      }}
                      className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                        historyProfileFilter === prof.id
                          ? 'playon-btn-primary'
                          : 'bg-[#171C28] text-[#9AA3B2] hover:text-[#F4F5F7]'
                      }`}
                    >
                      {prof.name} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex-1 overflow-y-auto playon-scroll p-5">
              {(() => {
                const items =
                  historyProfileFilter === 'all'
                    ? historyModalOverview.history
                    : historyModalOverview.history.filter(
                        (h) => h.profileId === historyProfileFilter
                      );
                if (items.length === 0) {
                  return (
                    <div className="py-12 text-center space-y-2">
                      <History className="w-8 h-8 text-[#6B7280] mx-auto" />
                      <p className="text-sm text-[#9AA3B2]">
                        Aucun historique de visionnage enregistré pour cette sélection.
                      </p>
                    </div>
                  );
                }
                return (
                  <div className="space-y-2.5">
                    {items.slice(0, historyVisibleLimit).map(({ profileId, profileName, entry }) => {
                      const seriesLabel = formatSeriesEpisodeLabel(entry);
                      const pct =
                        entry.durationSec > 0
                          ? Math.min(100, Math.round((entry.positionSec / entry.durationSec) * 100))
                          : 0;
                      return (
                        <div
                          key={`${profileId}-${entry.mediaId}`}
                          className="flex items-center gap-3.5 p-3 rounded-xl bg-[#090B10] border border-white/[0.06]"
                        >
                          <div className="w-12 h-16 rounded-lg overflow-hidden bg-[#171C28] shrink-0 flex items-center justify-center">
                            {entry.posterUrl ? (
                              <img
                                src={getFastCoverUrl(entry.posterUrl, 'thumb')}
                                alt={entry.title || entry.mediaId}
                                width={48}
                                height={64}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : entry.mediaKind === 'audio' ? (
                              <Music className="w-5 h-5 text-[#FB923C]" />
                            ) : (
                              <Film className="w-5 h-5 text-[#9AA3B2]" />
                            )}
                          </div>

                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm font-semibold text-[#F4F5F7] truncate">
                                {entry.title || entry.mediaId}
                              </p>
                              {entry.durationSec > 0 && (
                                <span className="text-[11px] font-mono text-[#FDBA74] shrink-0">
                                  {pct}%
                                </span>
                              )}
                            </div>
                            {seriesLabel && (
                              <p className="text-xs font-medium text-[#FDBA74] truncate">
                                {seriesLabel}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#9AA3B2]">
                              <span>
                                Membre : <strong className="text-[#D1D5DB]">{profileName}</strong>
                              </span>
                              <span className="font-mono tabular-nums">
                                {formatDuration(entry.positionSec)}
                                {entry.durationSec > 0
                                  ? ` / ${formatDuration(entry.durationSec)}`
                                  : ''}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {formatDateTimeFr(entry.updatedAt)}
                              </span>
                            </div>
                            {entry.durationSec > 0 && (
                              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden mt-1">
                                <div
                                  className="h-full playon-gradient-bar"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      <ClientAccessControlModal
        user={controllingUser}
        authToken={authToken}
        catalog={catalogItems}
        onClose={() => setControllingUser(null)}
        onUpdated={(updated) => {
          setControllingUser(updated);
          setUsersOverview((prev) =>
            prev.map((ov) => (ov.user.id === updated.id ? { ...ov, user: updated } : ov))
          );
          void loadAll();
        }}
        onDeleted={(deletedId) => {
          setUsersOverview((prev) => prev.filter((ov) => ov.user.id !== deletedId));
          void loadAll();
        }}
      />
    </div>
  );
}
