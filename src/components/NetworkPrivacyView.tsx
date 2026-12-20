import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Activity,
  AppWindow,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  Loader2,
  Lock,
  LogOut,
  Megaphone,
  Radio,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Square,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import { AuthGatePanel } from './AuthGatePanel';

const AdminDashboardPanel = lazy(async () => {
  const m = await import('./AdminDashboardPanel');
  return { default: m.AdminDashboardPanel };
});
const AnnouncementAdminPanel = lazy(async () => {
  const m = await import('./AnnouncementAdminPanel');
  return { default: m.AnnouncementAdminPanel };
});
const HostRemoteUpdateCard = lazy(async () => {
  const m = await import('./HostRemoteUpdateCard');
  return { default: m.HostRemoteUpdateCard };
});
const HostUsersApprovalPanel = lazy(async () => {
  const m = await import('./HostUsersApprovalPanel');
  return { default: m.HostUsersApprovalPanel };
});
const MediaEditPanel = lazy(async () => {
  const m = await import('./MediaEditPanel');
  return { default: m.MediaEditPanel };
});
const StreamBridgeIntegrationPanel = lazy(async () => {
  const m = await import('./StreamBridgeIntegrationPanel');
  return { default: m.StreamBridgeIntegrationPanel };
});
const SysNestIntegrationPanel = lazy(async () => {
  const m = await import('./SysNestIntegrationPanel');
  return { default: m.SysNestIntegrationPanel };
});
const SystemRestartPanel = lazy(async () => {
  const m = await import('./SystemRestartPanel');
  return { default: m.SystemRestartPanel };
});
const TranscodePanel = lazy(async () => {
  const m = await import('./TranscodePanel');
  return { default: m.TranscodePanel };
});
const UsersAndTunnelPanel = lazy(async () => {
  const m = await import('./UsersAndTunnelPanel');
  return { default: m.UsersAndTunnelPanel };
});
import type {
  AdminWatchPartyOverview,
  AuthState,
  LivePlaybackSession,
  MediaItem,
  NetworkStatus,
  PrivacyConfig,
  PublicUser,
  TunnelStatus,
  UpdateStatus,
} from '../types/media';
import { clearAllWatchProgress, getClientDeviceMeta } from '../utils/format';
import { getPlayOnServerOrigin } from '../utils/clientVersion';

function formatViewingTitle(session: LivePlaybackSession): string {
  if (session.seriesName) {
    const se =
      session.seasonNumber && session.episodeNumber
        ? `S${String(session.seasonNumber).padStart(2, '0')}E${String(session.episodeNumber).padStart(2, '0')}`
        : session.seasonNumber
          ? `S${session.seasonNumber}`
          : '';
    return [
      session.seriesName,
      se,
      session.mediaTitle && session.mediaTitle !== session.seriesName ? session.mediaTitle : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  return session.mediaTitle || 'Lecture en cours';
}

function formatElapsedClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

interface NetworkPrivacyViewProps {
  authState: AuthState;
  authChecked?: boolean;
  catalog?: MediaItem[];
  network: NetworkStatus | null;
  privacy: PrivacyConfig | null;
  updateStatus?: UpdateStatus | null;
  authToken: string | null;
  isLocked: boolean;
  isHostAdminOnly?: boolean;
  isRemoteClientOnly?: boolean;
  isSyncingCatalog?: boolean;
  onSyncCatalog?: () => Promise<{
    addedCount: number;
    removedCount: number;
    updatedCount: number;
    totalMedia: number;
  } | null>;
  onAuthenticated?: (user: PublicUser, token: string) => Promise<void>;
  onUnlockWithPin: (pin: string) => Promise<boolean>;
  onSaveNetwork: (patch: Partial<NetworkStatus>) => Promise<void>;
  onSavePrivacy: (patch: Partial<PrivacyConfig> & { newPin?: string }) => Promise<void>;
  onMediaIndexed: () => Promise<void>;
  onMediaUpdated?: (updated: MediaItem | MediaItem[]) => void;
  onMediaDeleted?: (deletedId: string) => void;
  onTunnelUpdated: () => Promise<void>;
  onOpenAuthModal: () => void;
  onLogout: () => void;
}

export function NetworkPrivacyView({
  authState,
  authChecked = true,
  catalog = [],
  network,
  privacy,
  updateStatus = null,
  authToken,
  isLocked,
  isHostAdminOnly = false,
  isRemoteClientOnly = false,
  isSyncingCatalog = false,
  onSyncCatalog,
  onAuthenticated,
  onUnlockWithPin,
  onSaveNetwork,
  onSavePrivacy,
  onMediaIndexed,
  onMediaUpdated,
  onMediaDeleted,
  onTunnelUpdated,
  onOpenAuthModal,
  onLogout,
}: NetworkPrivacyViewProps) {
  const isAdmin = Boolean(
    authState.user && authState.user.role === 'admin' && authState.user.id !== 'pin-admin'
  );

  const [serverName, setServerName] = useState(
    network?.serverName || 'PlayOn Windows Host'
  );
  const [externalUrl, setExternalUrl] = useState(network?.externalUrl || '');
  const [externalMode, setExternalMode] = useState<NetworkStatus['externalMode']>(
    network?.externalMode &&
      network.externalMode !== 'reverse_proxy' &&
      network.externalMode !== 'auto_tunnel'
      ? network.externalMode
      : 'tailscale'
  );
  const [tlsEnabled, setTlsEnabled] = useState(Boolean(network?.tlsEnabled));
  const [savingNet, setSavingNet] = useState(false);

  const [adminUserInput, setAdminUserInput] = useState(() => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem('playon_remembered_admin_login_v1') : null;
      if (!raw) return '';
      const parsed = JSON.parse(raw) as { name?: string };
      return typeof parsed.name === 'string' ? parsed.name : '';
    } catch {
      return '';
    }
  });
  const [adminPassInput, setAdminPassInput] = useState(() => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem('playon_remembered_admin_login_v1') : null;
      if (!raw) return '';
      const parsed = JSON.parse(raw) as { password?: string };
      return typeof parsed.password === 'string' ? parsed.password : '';
    } catch {
      return '';
    }
  });
  const [rememberAdminLogin, setRememberAdminLogin] = useState(() => {
    try {
      return Boolean(
        typeof window !== 'undefined' && window.localStorage.getItem('playon_remembered_admin_login_v1')
      );
    } catch {
      return false;
    }
  });
  const [showAdminPass, setShowAdminPass] = useState(false);
  const [adminLoginBusy, setAdminLoginBusy] = useState(false);
  const [adminLoginError, setAdminLoginError] = useState('');

  const [syncResultMsg, setSyncResultMsg] = useState('');

  useEffect(() => {
    if (!network) return;
    setServerName(network.serverName || 'PlayOn Windows Host');
    setExternalUrl(network.externalUrl || '');
    setExternalMode(
      network.externalMode &&
        network.externalMode !== 'reverse_proxy' &&
        network.externalMode !== 'auto_tunnel'
        ? network.externalMode
        : 'tailscale'
    );
    setTlsEnabled(Boolean(network.tlsEnabled));
  }, [network]);

  const [netFeedback, setNetFeedback] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [unlockPinInput, setUnlockPinInput] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [privacyFeedback, setPrivacyFeedback] = useState('');
  const [copiedUrl, setCopiedUrl] = useState('');
  const [hostTab, setHostTab] = useState<
    | 'dashboard'
    | 'announcements'
    | 'users'
    | 'media'
    | 'apps'
    | 'network'
    | 'system-restart'
  >(() => {
    try {
      const saved =
        typeof window !== 'undefined'
          ? window.sessionStorage.getItem('playon_admin_host_tab')
          : null;
      if (
        saved === 'dashboard' ||
        saved === 'announcements' ||
        saved === 'users' ||
        saved === 'media' ||
        saved === 'apps' ||
        saved === 'network' ||
        saved === 'system-restart'
      ) {
        return saved;
      }
      if (saved === 'pending') {
        return 'users';
      }
      if (saved === 'file-edit') {
        return 'media';
      }
    } catch {
      // Ignore storage error
    }
    return 'dashboard';
  });

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem('playon_admin_host_tab', hostTab);
      }
    } catch {
      // Ignore storage error
    }
  }, [hostTab]);

  const adminNavRef = useRef<HTMLElement | null>(null);
  const navDragRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    moved: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, moved: false });
  const [canScrollTabsLeft, setCanScrollTabsLeft] = useState(false);
  const [canScrollTabsRight, setCanScrollTabsRight] = useState(false);

  const updateNavScrollEdges = useCallback(() => {
    window.requestAnimationFrame(() => {
      const el = adminNavRef.current;
      if (!el) return;
      setCanScrollTabsLeft(el.scrollLeft > 4);
      setCanScrollTabsRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
    });
  }, []);

  useEffect(() => {
    updateNavScrollEdges();
    const el = adminNavRef.current;
    if (!el) return;
    const handleResize = () => updateNavScrollEdges();
    window.addEventListener('resize', handleResize);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => updateNavScrollEdges());
      observer.observe(el);
    }
    return () => {
      window.removeEventListener('resize', handleResize);
      observer?.disconnect();
    };
  }, [updateNavScrollEdges]);

  const selectHostTab = useCallback(
    (
      nextTab:
        | 'dashboard'
        | 'announcements'
        | 'users'
        | 'media'
        | 'apps'
        | 'network'
        | 'system-restart'
    ) => {
      startTransition(() => {
        setHostTab(nextTab);
      });
    },
    []
  );

  useEffect(() => {
    const navEl = adminNavRef.current;
    if (!navEl) return;
    const rafId = window.requestAnimationFrame(() => {
      const activeBtn = navEl.querySelector<HTMLElement>(`[data-admin-tab="${hostTab}"]`);
      if (activeBtn) {
        activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    });
    const timer = window.setTimeout(updateNavScrollEdges, 220);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timer);
    };
  }, [hostTab, updateNavScrollEdges]);

  const scrollAdminTabs = useCallback((direction: -1 | 1) => {
    const el = adminNavRef.current;
    if (!el) return;
    const step = Math.max(160, Math.round(el.clientWidth * 0.65));
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  }, []);

  const handleNavPointerDown = useCallback((ev: ReactPointerEvent<HTMLElement>) => {
    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
    const el = adminNavRef.current;
    if (!el) return;
    navDragRef.current = {
      active: true,
      startX: ev.clientX,
      startScrollLeft: el.scrollLeft,
      moved: false,
    };
  }, []);

  const handleNavPointerMove = useCallback((ev: ReactPointerEvent<HTMLElement>) => {
    const drag = navDragRef.current;
    if (!drag.active || ev.pointerType !== 'mouse') return;
    const el = adminNavRef.current;
    if (!el) return;
    const dx = ev.clientX - drag.startX;
    if (Math.abs(dx) > 6) {
      drag.moved = true;
    }
    if (drag.moved) {
      el.scrollLeft = drag.startScrollLeft - dx;
    }
  }, []);

  const handleNavPointerEnd = useCallback(() => {
    navDragRef.current.active = false;
  }, []);

  const handleNavClickCapture = useCallback((ev: React.MouseEvent<HTMLElement>) => {
    if (navDragRef.current.moved) {
      ev.preventDefault();
      ev.stopPropagation();
      navDragRef.current.moved = false;
    }
  }, []);
  const [hostCounts, setHostCounts] = useState<{
    pendingCount: number;
    usersCount: number;
    liveCount: number;
  }>({ pendingCount: 0, usersCount: 0, liveCount: 0 });
  const [watchPartyOverview, setWatchPartyOverview] = useState<AdminWatchPartyOverview>({
    activeRooms: [],
    history: [],
  });
  const [activeViewers, setActiveViewers] = useState<
    Array<{ session: LivePlaybackSession; accountName: string }>
  >([]);
  const [summaryTickMs, setSummaryTickMs] = useState(() => Date.now());
  const [closingRoomCode, setClosingRoomCode] = useState<string | null>(null);
  const [liveTunnel, setLiveTunnel] = useState<TunnelStatus | null>(null);

  const confirmedHttpsUrl =
    [network?.externalUrl, liveTunnel?.publicUrl, liveTunnel?.tailscaleFunnelUrl]
      .find((u): u is string => typeof u === 'string' && /^https:\/\//i.test(u.trim()))
      ?.trim() || '';

  const refreshLiveTunnel = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await fetch('/api/tunnel/status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as TunnelStatus;
      setLiveTunnel(data);
      const discovered = [data.publicUrl, data.tailscaleFunnelUrl].find(
        (u) => typeof u === 'string' && /^https:\/\//i.test(u.trim())
      );
      if (discovered && network?.externalUrl !== discovered) {
        await onTunnelUpdated();
      }
    } catch {
      // Ignore transient probe error
    }
  }, [isAdmin, network?.externalUrl, onTunnelUpdated]);

  useEffect(() => {
    if (!isAdmin) return;
    void refreshLiveTunnel();
    if (confirmedHttpsUrl) return;
    const id = window.setInterval(() => {
      void refreshLiveTunnel();
    }, 3000);
    return () => window.clearInterval(id);
  }, [isAdmin, confirmedHttpsUrl, refreshLiveTunnel]);

  const hostTabRef = useRef(hostTab);
  hostTabRef.current = hostTab;
  const hostCountsInFlightRef = useRef(false);

  const refreshHostCounts = useCallback(() => {
    if (!isAdmin) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (hostCountsInFlightRef.current) return;
    hostCountsInFlightRef.current = true;
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    if (hostTabRef.current === 'users') {
      Promise.all([
        fetch('/api/admin/users-overview?summary=1', { headers }).then((r) => (r.ok ? r.json() : null)),
        fetch('/api/admin/watch-parties', { headers }).then((r) => (r.ok ? r.json() : null)),
      ])
        .then(([ov, wp]) => {
          const usersList = (ov?.users || []) as Array<{
            user?: { displayName?: string; username?: string };
            nowPlaying?: LivePlaybackSession[];
          }>;
          if (ov && Array.isArray(ov.users)) {
            const sessions = usersList
              .flatMap((u) =>
                (Array.isArray(u.nowPlaying) ? u.nowPlaying : []).map((session) => ({
                  session,
                  accountName:
                    session.profileName ||
                    session.profileUsername ||
                    u.user?.displayName ||
                    u.user?.username ||
                    'Utilisateur',
                }))
              )
              .sort((a, b) => (b.session.updatedAt || 0) - (a.session.updatedAt || 0));
            setActiveViewers(sessions);
          }
          if (wp && Array.isArray(wp.activeRooms) && Array.isArray(wp.history)) {
            setWatchPartyOverview(wp as AdminWatchPartyOverview);
          }
        })
        .catch(() => {})
        .finally(() => {
          hostCountsInFlightRef.current = false;
        });
      return;
    }

    Promise.all([
      fetch('/api/invites', { headers }).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/admin/users-overview?summary=1', { headers }).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/admin/watch-parties', { headers }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([inv, ov, wp]) => {
        const pendingCount =
          (inv?.pendingInvites?.length || 0) + (inv?.pendingUsers?.length || 0);
        const usersList = (ov?.users || []) as Array<{
          user?: { displayName?: string; username?: string };
          nowPlaying?: LivePlaybackSession[];
        }>;
        const sessions = usersList
          .flatMap((u) =>
            (Array.isArray(u.nowPlaying) ? u.nowPlaying : []).map((session) => ({
              session,
              accountName:
                session.profileName ||
                session.profileUsername ||
                u.user?.displayName ||
                u.user?.username ||
                'Utilisateur',
            }))
          )
          .sort((a, b) => (b.session.updatedAt || 0) - (a.session.updatedAt || 0));
        setHostCounts({
          pendingCount,
          usersCount: usersList.length,
          liveCount: sessions.length,
        });
        if (ov && Array.isArray(ov.users)) {
          setActiveViewers(sessions);
        }
        if (wp && Array.isArray(wp.activeRooms) && Array.isArray(wp.history)) {
          setWatchPartyOverview(wp as AdminWatchPartyOverview);
        }
      })
      .catch(() => {})
      .finally(() => {
        hostCountsInFlightRef.current = false;
      });
  }, [isAdmin, authToken]);

  useEffect(() => {
    refreshHostCounts();
    if (!isAdmin) return;
    const pollId = window.setInterval(refreshHostCounts, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshHostCounts();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(pollId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refreshHostCounts, isAdmin]);

  useEffect(() => {
    if (watchPartyOverview.activeRooms.length === 0) return;
    const id = window.setInterval(() => setSummaryTickMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [watchPartyOverview.activeRooms.length]);

  const handleCloseWatchPartyRoom = useCallback(
    async (roomCode: string) => {
      setClosingRoomCode(roomCode);
      try {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch(
          `/api/admin/watch-parties/${encodeURIComponent(roomCode)}`,
          {
            method: 'DELETE',
            headers,
          }
        );
        if (res.ok) {
          refreshHostCounts();
        }
      } catch {
        // Ignore transient network error
      } finally {
        setClosingRoomCode(null);
      }
    },
    [authToken, refreshHostCounts]
  );

  const copyText = (value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedUrl(value);
    setTimeout(() => setCopiedUrl(''), 1800);
  };

  const handleRemoteAdminLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAdminLoginBusy(true);
    setAdminLoginError('');
    try {
      const device = getClientDeviceMeta();
      const trimmedAdminName = adminUserInput.trim();
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: trimmedAdminName,
          username: trimmedAdminName,
          password: adminPassInput,
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          deviceType: device.deviceType,
        }),
      });
      const data = (await res.json()) as {
        user?: PublicUser;
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.user || !data.token) {
        setAdminLoginError(data.error || 'Nom ou mot de passe administrateur invalide.');
        return;
      }
      if (data.user.role !== 'admin') {
        setAdminLoginError('Ce compte Spectateur ne dispose pas des droits Administrateur.');
        return;
      }
      try {
        if (rememberAdminLogin) {
          window.localStorage.setItem(
            'playon_remembered_admin_login_v1',
            JSON.stringify({ name: trimmedAdminName, password: adminPassInput })
          );
        } else {
          window.localStorage.removeItem('playon_remembered_admin_login_v1');
        }
      } catch {
        // Ignore storage error
      }
      if (!rememberAdminLogin) {
        setAdminPassInput('');
      }
      await onAuthenticated?.(data.user, data.token);
    } catch {
      setAdminLoginError('Impossible de joindre le serveur hôte.');
    } finally {
      setAdminLoginBusy(false);
    }
  };

  const handleGlobalSyncClick = async () => {
    if (!onSyncCatalog) return;
    setSyncResultMsg('');
    const result = await onSyncCatalog();
    if (result) {
      setSyncResultMsg(
        `Catalogue synchronisé : +${result.addedCount} ajouté(s), ${result.updatedCount} reclassé(s), ${result.removedCount} retiré(s) · ${result.totalMedia} média(s) visibles sur tous les clients.`
      );
    } else {
      setSyncResultMsg('Échec de la synchronisation avec les dossiers hôte.');
    }
  };

  const handleNetworkSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (externalUrl.trim()) {
      try {
        const parsed = new URL(externalUrl.trim());
        if (parsed.protocol !== 'https:' || !parsed.hostname) throw new Error('invalid URL');
      } catch {
        setNetFeedback('Saisissez une adresse HTTPS valide, par exemple https://stream.exemple.org.');
        return;
      }
    }
    setSavingNet(true);
    setNetFeedback('');
    try {
      await onSaveNetwork({
        serverName,
        externalUrl,
        externalMode,
        tlsEnabled,
      });
      setNetFeedback('Configuration du serveur hôte enregistrée.');
    } catch {
      setNetFeedback('Connexion administrateur requise pour enregistrer.');
    } finally {
      setSavingNet(false);
    }
  };

  const handleSetPin = async (e: FormEvent) => {
    e.preventDefault();
    if (newPinInput.trim().length < 4) {
      setPrivacyFeedback('Le code PIN doit contenir au moins 4 caractères.');
      return;
    }
    try {
      await onSavePrivacy({ newPin: newPinInput.trim(), pinEnabled: true });
      setNewPinInput('');
      setPrivacyFeedback('Code PIN serveur haché et activé.');
    } catch {
      setPrivacyFeedback('Connectez-vous en tant qu’administrateur pour modifier le PIN.');
    }
  };

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setUnlockError('');
    const ok = await onUnlockWithPin(unlockPinInput);
    if (ok) {
      setUnlockPinInput('');
    } else {
      setUnlockError('Code PIN incorrect.');
    }
  };

  const handlePurgeHistory = () => {
    clearAllWatchProgress(undefined, authState.user?.id);
    setPrivacyFeedback('Historique local de progression effacé.');
  };

  if (!authChecked && !isAdmin) {
    return (
      <div className="max-w-lg mx-auto py-12">
        <div className="bg-[#11151E] border border-white/10 rounded-2xl p-6 flex items-center gap-3 text-sm text-[#9AA3B2]">
          <Loader2 className="w-4 h-4 animate-spin text-[#FB923C]" />
          <span>Vérification de votre session…</span>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-lg mx-auto py-8 space-y-6">
        <div className="bg-[#11151E] border border-white/10 rounded-2xl p-6 sm:p-8 space-y-5 shadow-2xl">
          <div className="flex items-start gap-3.5">
            <div className="p-3 rounded-xl bg-[#171C28] border border-white/10 text-[#FB923C] shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h1 className="text-xl font-bold text-[#F4F5F7]">
                Accès Administrateur sécurisé
              </h1>
              <p className="text-xs text-[#9AA3B2] leading-relaxed">
                Seul un utilisateur Administrateur connecté avec son identifiant et son mot de passe peut accéder au tableau de bord et aux réglages du serveur.
              </p>
            </div>
          </div>

          {!authState.hasAdmin ? (
            <div className="space-y-3">
              {onAuthenticated ? (
                <AuthGatePanel
                  hasAdmin={false}
                  allowSelfRegistration={false}
                  forceClaimOnly={true}
                  compactFormOnly={true}
                  serverName={network?.serverName || 'PlayOn'}
                  onAuthenticated={onAuthenticated}
                />
              ) : (
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
                >
                  Créer mon compte Administrateur
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={handleRemoteAdminLogin} className="space-y-4">
              {authState.user && authState.user.role !== 'admin' && (
                <div className="p-3 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#9AA3B2]">
                  Session actuelle : <strong className="text-[#F4F5F7]">{authState.user.displayName}</strong> (Spectateur). Seul un compte Administrateur (utilisateur et mot de passe) peut accéder à cet onglet :
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="remote-admin-user" className="block text-xs font-medium text-[#9AA3B2]">
                  Nom Administrateur
                </label>
                <input
                  id="remote-admin-user"
                  type="text"
                  required
                  autoComplete="username"
                  value={adminUserInput}
                  onChange={(e) => setAdminUserInput(e.target.value)}
                  placeholder="ex. admin"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="remote-admin-pass" className="block text-xs font-medium text-[#9AA3B2]">
                  Mot de passe Administrateur
                </label>
                <div className="relative">
                  <input
                    id="remote-admin-pass"
                    type={showAdminPass ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={adminPassInput}
                    onChange={(e) => setAdminPassInput(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPass((prev) => !prev)}
                    aria-label={showAdminPass ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    className={`absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg cursor-pointer transition-colors ${
                      showAdminPass ? 'text-[#FB923C]' : 'text-[#9AA3B2] hover:text-[#FDBA74]'
                    }`}
                  >
                    {showAdminPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <label className="flex items-center gap-2 text-xs text-[#9AA3B2] hover:text-[#D1D5DB] cursor-pointer select-none pt-0.5">
                  <input
                    name="admin-show-password"
                    type="checkbox"
                    checked={showAdminPass}
                    onChange={(e) => setShowAdminPass(e.target.checked)}
                    className="accent-[#FB923C] w-3.5 h-3.5 rounded shrink-0"
                  />
                  <span>Afficher le mot de passe en écrivant</span>
                </label>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#D1D5DB] cursor-pointer select-none">
                <input
                  name="admin-remember-login"
                  type="checkbox"
                  checked={rememberAdminLogin}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setRememberAdminLogin(checked);
                    if (!checked) {
                      try {
                        window.localStorage.removeItem('playon_remembered_admin_login_v1');
                      } catch {
                        // Ignore storage error
                      }
                    }
                  }}
                  className="accent-[#FB923C] w-4 h-4 rounded shrink-0"
                />
                <span>Mémoriser le nom et le mot de passe</span>
              </label>

              {adminLoginError && <p className="text-xs text-[#EF4444]">{adminLoginError}</p>}

              <button
                type="submit"
                disabled={adminLoginBusy}
                className="w-full py-2.5 rounded-xl playon-btn-primary text-sm cursor-pointer disabled:opacity-50"
              >
                {adminLoginBusy ? 'Connexion...' : 'Connexion Administrateur'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 min-w-0 w-full max-w-full">
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F4F5F7]">
            Administration du serveur
          </h1>
          <p className="text-xs sm:text-sm text-[#9AA3B2]">
            Gérez vos clients, dossiers médias, transcodage, applications et accès sécurisé.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {onSyncCatalog && (
            <button
              type="button"
              disabled={isSyncingCatalog}
              onClick={handleGlobalSyncClick}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl playon-btn-primary text-xs whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncingCatalog ? 'animate-spin' : ''}`} />
              <span>
                {isSyncingCatalog
                  ? 'Synchronisation...'
                  : 'Synchroniser tout le catalogue'}
              </span>
            </button>
          )}

          {authState.user ? (
            <div className="flex items-center gap-3 px-4 py-2 rounded-xl bg-[#11151E] border border-white/10">
              <div className="text-xs">
                <p className="font-semibold text-[#F4F5F7]">{authState.user.displayName}</p>
                <p className="text-[#9AA3B2]">Hôte Administrateur</p>
              </div>
              <button
                type="button"
                onClick={onLogout}
                title="Se déconnecter"
                className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
            >
              Se connecter / Créer un compte
            </button>
          )}
        </div>
      </section>

      {syncResultMsg && (
        <div className="px-4 py-3 rounded-xl bg-[#11151E] border border-[#22C55E]/35 text-xs text-[#22C55E]">
          {syncResultMsg}
        </div>
      )}

      {isLocked && !authState.user && (
        <div className="bg-[#171C28] border border-[#FB923C]/40 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#F4F5F7]">
              Session administrateur requise pour modifier le serveur
            </p>
            <p className="text-xs text-[#9AA3B2]">
              Connectez-vous avec votre compte Hôte Admin ou votre code PIN serveur.
            </p>
            {unlockError && <p className="text-xs text-[#EF4444]">{unlockError}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
            >
              Connexion Compte
            </button>
            {privacy?.hasPinConfigured && (
              <form onSubmit={handleUnlock} className="flex items-center gap-2">
                <input
                  type="text"
                  name="admin-unlock-username"
                  autoComplete="username"
                  value="admin"
                  readOnly
                  tabIndex={-1}
                  aria-hidden="true"
                  className="sr-only"
                />
                <input
                  name="admin-unlock-pin"
                  type="password"
                  autoComplete="current-password"
                  value={unlockPinInput}
                  onChange={(e) => setUnlockPinInput(e.target.value)}
                  placeholder="Ou code PIN"
                  className="w-32 px-3 py-2 rounded-lg bg-[#090B10] border border-white/15 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                <button
                  type="submit"
                  aria-label="Déverrouiller avec PIN"
                  className="p-2 rounded-lg bg-[#090B10] border border-white/15 text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
                >
                  <Unlock className="w-4 h-4" />
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Live Watch Party Status Summary Bar */}
      {isAdmin && (
        <div
          className={`rounded-2xl px-4 py-3 border flex flex-col gap-2.5 ${
            watchPartyOverview.activeRooms.length > 0
              ? 'bg-[#11151E] border-[#22C55E]/35'
              : 'bg-[#11151E] border-white/[0.08]'
          }`}
        >
          {watchPartyOverview.activeRooms.length > 0 ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#22C55E] shrink-0">
                  <Radio className="w-3.5 h-3.5" />
                  <span>
                    Lecture simultanée · Salon actif ({watchPartyOverview.activeRooms.length})
                  </span>
                </span>
                <span className="text-[11px] text-[#9AA3B2] font-mono tabular-nums">
                  {watchPartyOverview.history.length} session
                  {watchPartyOverview.history.length > 1 ? 's' : ''} en historique
                </span>
              </div>
              <div className="space-y-2">
                {watchPartyOverview.activeRooms.map((room) => {
                  const liveSec = Math.max(
                    room.durationSec,
                    Math.round((summaryTickMs - room.createdAt) / 1000)
                  );
                  const participantCount = room.participants?.length || 0;
                  return (
                    <div
                      key={room.roomCode}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#090B10] border border-[#22C55E]/20 px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 text-[#D1D5DB]">
                        <strong className="text-[#F4F5F7] truncate">{room.roomName}</strong>
                        <span className="font-mono tabular-nums text-[#FDBA74]">
                          ({room.roomCode.replace(/^LS-/, '')} · {formatElapsedClock(liveSec)})
                        </span>
                        <span className="text-[#9AA3B2] tabular-nums">
                          · {participantCount} participant{participantCount > 1 ? 's' : ''}
                        </span>
                        <span className="truncate">— {room.mediaTitle}</span>
                      </div>
                      <button
                        type="button"
                        disabled={closingRoomCode === room.roomCode}
                        onClick={() => void handleCloseWatchPartyRoom(room.roomCode)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/35 text-[11px] font-medium text-[#FCA5A5] hover:bg-[#EF4444]/25 cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        <Square className="w-3 h-3" />
                        <span>
                          {closingRoomCode === room.roomCode ? 'Fermeture...' : 'Fermer'}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2.5 text-xs text-[#9AA3B2]">
              <Radio className="w-3.5 h-3.5 text-[#9AA3B2] shrink-0" />
              <span>
                Lecture simultanée : <strong className="text-[#F4F5F7]">Aucun salon actif</strong> ·{' '}
                <span className="font-mono tabular-nums">
                  {watchPartyOverview.history.length}
                </span>{' '}
                session{watchPartyOverview.history.length > 1 ? 's' : ''} en historique
              </span>
            </div>
          )}
        </div>
      )}

      {/* Live Active Viewers Status Summary Bar */}
      {isAdmin && (
        <div
          className={`rounded-2xl px-4 py-3 border flex flex-col gap-2.5 ${
            activeViewers.length > 0
              ? 'bg-[#11151E] border-[#22C55E]/35'
              : 'bg-[#11151E] border-white/[0.08]'
          }`}
        >
          {activeViewers.length > 0 ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#22C55E] shrink-0">
                  <Users className="w-3.5 h-3.5" />
                  <span>
                    Utilisateurs actifs · En direct ({activeViewers.length})
                  </span>
                </span>
                <span className="text-[11px] text-[#9AA3B2] font-mono tabular-nums">
                  {new Set(activeViewers.map((v) => v.session.userId)).size} compte
                  {new Set(activeViewers.map((v) => v.session.userId)).size > 1 ? 's' : ''}
                </span>
              </div>
              <div className="space-y-2">
                {activeViewers.map(({ session, accountName }) => {
                  const statusLabel = session.status === 'paused' ? 'En pause' : 'En lecture';
                  const titleLabel = formatViewingTitle(session);
                  return (
                    <div
                      key={session.sessionKey}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#090B10] border border-[#22C55E]/20 px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 text-[#D1D5DB]">
                        <strong className="text-[#F4F5F7] truncate">{accountName}</strong>
                        <span className="text-[#9AA3B2]">· {statusLabel}</span>
                        {session.deviceName && (
                          <span className="text-[#9AA3B2] truncate">({session.deviceName})</span>
                        )}
                        <span className="truncate">— {titleLabel}</span>
                      </div>
                      {session.durationSec > 0 && (
                        <span className="text-[11px] font-mono tabular-nums text-[#FDBA74] shrink-0">
                          {formatElapsedClock(session.positionSec)} / {formatElapsedClock(session.durationSec)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2.5 text-xs text-[#9AA3B2]">
              <Users className="w-3.5 h-3.5 text-[#9AA3B2] shrink-0" />
              <span>
                Utilisateurs actifs :{' '}
                <strong className="text-[#F4F5F7]">Aucun visionnement en cours</strong>
              </span>
            </div>
          )}
        </div>
      )}

      {/* Clean Sub-Navigation — mobile touch swipe + left/right scroll cues */}
      <div className="relative min-w-0 w-full max-w-full">
        {canScrollTabsLeft && (
          <button
            type="button"
            onClick={() => scrollAdminTabs(-1)}
            aria-label="Faire défiler les onglets admin vers la gauche"
            className="absolute left-0 top-0 bottom-[1px] z-10 flex items-center pl-0.5 pr-3 bg-gradient-to-r from-[#090B10] via-[#090B10]/90 to-transparent text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}

        <nav
          ref={adminNavRef}
          aria-label="Sections administration"
          onScroll={updateNavScrollEdges}
          onPointerDown={handleNavPointerDown}
          onPointerMove={handleNavPointerMove}
          onPointerUp={handleNavPointerEnd}
          onPointerCancel={handleNavPointerEnd}
          onPointerLeave={handleNavPointerEnd}
          onClickCapture={handleNavClickCapture}
          className={`flex items-center gap-1 sm:gap-2 border-b border-white/[0.08] w-full min-w-0 playon-scroll-x playon-no-scrollbar snap-x snap-proximity select-none ${
            canScrollTabsLeft ? 'pl-6' : ''
          } ${canScrollTabsRight ? 'pr-6' : ''}`}
        >
          <button
            type="button"
            data-admin-tab="dashboard"
            onClick={() => selectHostTab('dashboard')}
            className={`relative snap-start inline-flex items-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              hostTab === 'dashboard'
                ? 'text-[#F4F5F7] font-semibold'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            <Activity className="w-4 h-4 text-[#FB923C]" />
            <span>Tableau de bord</span>
            {hostTab === 'dashboard' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full playon-gradient-bar"
              />
            )}
          </button>

          <button
            type="button"
            data-admin-tab="users"
            onClick={() => selectHostTab('users')}
            className={`relative snap-start inline-flex items-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              hostTab === 'users'
                ? 'text-[#F4F5F7] font-semibold'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            <Users className="w-4 h-4 text-[#FB923C]" />
            <span>Clients &amp; Accès</span>
            <span className="font-mono tabular-nums text-[11px] text-[#9AA3B2]">
              {hostCounts.usersCount}
            </span>
            {hostCounts.liveCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[#22C55E] text-[11px] font-semibold tabular-nums">
                <Radio className="w-3 h-3" />
                {hostCounts.liveCount}
              </span>
            )}
            {hostTab === 'users' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full playon-gradient-bar"
              />
            )}
          </button>

          <button
            type="button"
            data-admin-tab="announcements"
            onClick={() => selectHostTab('announcements')}
            className={`relative snap-start inline-flex items-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              hostTab === 'announcements'
                ? 'text-[#F4F5F7] font-semibold'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            <Megaphone className="w-4 h-4 text-[#FB923C]" />
            <span>Annonces</span>
            {hostTab === 'announcements' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full playon-gradient-bar"
              />
            )}
          </button>

          <button
            type="button"
            data-admin-tab="media"
            onClick={() => selectHostTab('media')}
            className={`relative snap-start inline-flex items-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              hostTab === 'media'
                ? 'text-[#F4F5F7] font-semibold'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            <FolderOpen className="w-4 h-4 text-[#FB923C]" />
            <span>Bibliothèque &amp; Médias</span>
            <span className="font-mono tabular-nums text-[11px] text-[#9AA3B2]">
              {catalog.length}
            </span>
            {hostTab === 'media' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full playon-gradient-bar"
              />
            )}
          </button>

          <button
            type="button"
            data-admin-tab="apps"
            onClick={() => selectHostTab('apps')}
            className={`relative snap-start inline-flex items-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              hostTab === 'apps'
                ? 'text-[#F4F5F7] font-semibold'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            <AppWindow className="w-4 h-4 text-[#FB923C]" />
            <span>Apps</span>
            {hostTab === 'apps' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full playon-gradient-bar"
              />
            )}
          </button>

          <button
            type="button"
            data-admin-tab="network"
            onClick={() => selectHostTab('network')}
            className={`relative snap-start inline-flex items-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              hostTab === 'network'
                ? 'text-[#F4F5F7] font-semibold'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            <Server className="w-4 h-4 text-[#FB923C]" />
            <span>Réseau &amp; Confidentialité</span>
            {hostTab === 'network' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full playon-gradient-bar"
              />
            )}
          </button>

          <button
            type="button"
            data-admin-tab="system-restart"
            onClick={() => selectHostTab('system-restart')}
            className={`relative snap-start inline-flex items-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              hostTab === 'system-restart'
                ? 'text-[#F4F5F7] font-semibold'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            <RotateCcw className="w-4 h-4 text-[#FB923C]" />
            <span>Restart Système</span>
            {hostTab === 'system-restart' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full playon-gradient-bar"
              />
            )}
          </button>
        </nav>

        {canScrollTabsRight && (
          <button
            type="button"
            onClick={() => scrollAdminTabs(1)}
            aria-label="Faire défiler les onglets admin vers la droite"
            className="absolute right-0 top-0 bottom-[1px] z-10 flex items-center pl-3 pr-0.5 bg-gradient-to-l from-[#090B10] via-[#090B10]/90 to-transparent text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}
      </div>

      <Suspense
        fallback={
          hostTab === 'dashboard' ? (
            <div className="space-y-4">
              <div className="min-h-[68px] rounded-2xl bg-[#11151E] border border-white/[0.08] px-4 py-3 animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-12 gap-4">
                <div className="col-span-1 xl:col-span-4 min-h-[176px] rounded-2xl bg-[#11151E] border border-white/[0.08] animate-pulse" />
                <div className="col-span-1 xl:col-span-4 min-h-[176px] rounded-2xl bg-[#11151E] border border-white/[0.08] animate-pulse" />
                <div className="col-span-1 sm:col-span-2 xl:col-span-4 min-h-[176px] rounded-2xl bg-[#11151E] border border-white/[0.08] animate-pulse" />
                <div className="col-span-1 sm:col-span-2 xl:col-span-12 min-h-[224px] rounded-2xl bg-[#11151E] border border-white/[0.08] animate-pulse" />
                <div className="col-span-1 sm:col-span-2 xl:col-span-12 min-h-[196px] rounded-2xl bg-[#11151E] border border-white/[0.08] animate-pulse" />
              </div>
            </div>
          ) : (
            <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 min-h-[200px] flex items-center gap-3 text-xs text-[#9AA3B2]">
              <Loader2 className="w-4 h-4 animate-spin text-[#FB923C]" />
              <span>Chargement de la section…</span>
            </div>
          )
        }
      >
        {hostTab === 'dashboard' && (
          <AdminDashboardPanel
            authToken={authToken}
            isHostAdminOnly={isHostAdminOnly}
            isRemoteClientOnly={isRemoteClientOnly}
          />
        )}

        {hostTab === 'announcements' && <AnnouncementAdminPanel authToken={authToken} />}
        {hostTab === 'system-restart' && (
          <SystemRestartPanel
            authToken={authToken}
            isSyncingCatalog={isSyncingCatalog}
            onSyncCatalog={onSyncCatalog}
          />
        )}

        {hostTab === 'users' && (
          <HostUsersApprovalPanel
            authState={authState}
            authToken={authToken}
            catalog={catalog}
            network={network}
            privacy={privacy}
            onSavePrivacy={onSavePrivacy}
            onOpenAuthModal={onOpenAuthModal}
            onCountsChanged={setHostCounts}
            onSwitchToNetworkTab={() => selectHostTab('network')}
          />
        )}

        {hostTab === 'media' && (
          <div className="space-y-6">
            <MediaEditPanel
              catalog={catalog}
              authToken={authToken}
              onMediaIndexed={onMediaIndexed}
              onMediaUpdated={(updated) => onMediaUpdated?.(updated)}
              onMediaDeleted={(deletedId) => onMediaDeleted?.(deletedId)}
            />
            <TranscodePanel authToken={authToken} />
          </div>
        )}

        {hostTab === 'apps' && (
          <div className="space-y-6">
            <section className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[#9AA3B2]">
                StreamBridge
              </h2>
              <StreamBridgeIntegrationPanel authToken={authToken} />
            </section>
            <section className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[#9AA3B2]">
                SysNest
              </h2>
              <SysNestIntegrationPanel authToken={authToken} />
            </section>
          </div>
        )}

        {hostTab === 'network' && (
          <div className="space-y-6">
            <HostRemoteUpdateCard
              authToken={authToken}
              initialUpdateStatus={updateStatus}
              onUpdated={onTunnelUpdated}
            />

            <UsersAndTunnelPanel
              authToken={authToken}
              network={network}
              onTunnelUpdated={onTunnelUpdated}
            />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-6">
              <div className="flex items-center gap-2.5">
                <Globe className="w-5 h-5 text-[#FB923C]" />
                <h2 className="text-lg font-semibold text-[#F4F5F7]">
                  Adresses Localhost, LAN &amp; Extérieur
                </h2>
              </div>

              <div className="space-y-3">
                {/* Direct Browser Access Links */}
                {(() => {
                  const primaryLan =
                    network?.lanUrls?.find((u) => Boolean(u) && !u.includes('://169.254.')) ||
                    getPlayOnServerOrigin();
                  const externalBase = (network?.externalUrl || '').replace(/\/$/, '');
                  const bestBase = (externalBase || primaryLan).replace(/\/$/, '');
                  const browserRows: Array<{
                    label: string;
                    sub: string;
                    url: string;
                  }> = [
                    ...(externalBase
                      ? [
                          {
                            label: 'Lien Navigateur Distant (HTTPS · Hors maison)',
                            sub: 'Chrome, Safari, Edge, Firefox — sans rien installer',
                            url: `${externalBase}/?mode=client`,
                          },
                        ]
                      : []),
                    {
                      label: 'Lien Smart TV / Samsung / Fire TV (Mode TV)',
                      sub: 'À ouvrir dans le navigateur Internet de la TV ou ajouter en favori fixe',
                      url: `${bestBase}/?mode=tv`,
                    },
                    {
                      label: 'Lien Navigateur Wi-Fi local (Maison)',
                      sub: 'Accès direct navigateur sur votre réseau local',
                      url: `${primaryLan.replace(/\/$/, '')}/?mode=client`,
                    },
                    {
                      label: 'Lien Navigateur Console Admin Hôte',
                      sub: 'Administration du serveur depuis un navigateur',
                      url: `${bestBase}/?mode=host`,
                    },
                  ];
                  return (
                    <div className="space-y-2 pb-2 border-b border-white/[0.06]">
                      <p className="text-xs font-semibold text-[#FDBA74]">
                        Liens Navigateur Web (Accès direct sans installation)
                      </p>
                      {browserRows.map((row) => (
                        <div
                          key={row.label}
                          className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#090B10] border border-[#FB923C]/20"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[#F4F5F7]">{row.label}</p>
                            <p className="text-[11px] text-[#9AA3B2]">{row.sub}</p>
                            <p className="text-xs sm:text-sm font-mono tabular-nums text-[#FDBA74] truncate mt-0.5">
                              {row.url}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={row.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74]"
                              title="Ouvrir dans un nouvel onglet du navigateur"
                            >
                              <ExternalLink className="w-3.5 h-3.5 text-[#FB923C]" />
                              <span>Ouvrir</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => copyText(row.url)}
                              className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
                              aria-label={`Copier ${row.label}`}
                            >
                              {copiedUrl === row.url ? (
                                <Check className="w-4 h-4 text-[#22C55E]" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}

                <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
                  <div className="min-w-0">
                    <p className="text-xs text-[#9AA3B2]">Localhost (Hôte Windows)</p>
                    <p className="text-sm font-mono tabular-nums text-[#F4F5F7] truncate">
                      {network?.localhostUrl || 'http://localhost:3000'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <a
                      href={network?.localhostUrl || 'http://localhost:3000'}
                      target="_blank"
                      rel="noreferrer"
                      className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#FDBA74] hover:bg-white/10"
                      aria-label="Ouvrir localhost dans le navigateur"
                      title="Ouvrir dans le navigateur"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                    <button
                      type="button"
                      onClick={() => copyText(network?.localhostUrl || 'http://localhost:3000')}
                      className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
                      aria-label="Copier l'URL localhost"
                    >
                      {copiedUrl === (network?.localhostUrl || 'http://localhost:3000') ? (
                        <Check className="w-4 h-4 text-[#22C55E]" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {(network?.lanUrls.length ? network.lanUrls : [getPlayOnServerOrigin()]).map(
                  (url) => (
                    <div
                      key={url}
                      className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]"
                    >
                      <div className="min-w-0">
                        <p className="text-xs text-[#9AA3B2]">
                          Réseau local (Navigateur / APK / Fire TV / Cast)
                        </p>
                        <p className="text-sm font-mono tabular-nums text-[#F4F5F7] truncate">
                          {url}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#FDBA74] hover:bg-white/10"
                          aria-label="Ouvrir l'adresse réseau local dans le navigateur"
                          title="Ouvrir dans le navigateur"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                        <button
                          type="button"
                          onClick={() => copyText(url)}
                          className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
                          aria-label="Copier l'adresse réseau local"
                        >
                          {copiedUrl === url ? (
                            <Check className="w-4 h-4 text-[#22C55E]" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  )
                )}
              </div>

              <form
                onSubmit={handleNetworkSubmit}
                className="pt-4 border-t border-white/[0.08] space-y-4"
              >
                <h3 className="text-sm font-semibold text-[#F4F5F7]">
                  Configuration réseau du serveur (Admin uniquement)
                </h3>

                <div className="space-y-1.5">
                  <label htmlFor="srv-name" className="block text-xs text-[#9AA3B2]">
                    Nom d’identification du serveur Windows
                  </label>
                  <input
                    id="srv-name"
                    type="text"
                    value={serverName}
                    onChange={(e) => setServerName(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="ext-mode" className="block text-xs text-[#9AA3B2]">
                    Mode d’accès externe
                  </label>
                  <select
                    id="ext-mode"
                    value={externalMode}
                    onChange={(e) =>
                      setExternalMode(e.target.value as NetworkStatus['externalMode'])
                    }
                    className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  >
                    <option value="tailscale">
                      Tailscale Funnel HTTPS fixe (Par défaut)
                    </option>
                    <option value="none">Réseau local uniquement</option>
                    <option value="wireguard">Optionnel : VPN WireGuard manuel</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="ext-url" className="block text-xs text-[#9AA3B2]">
                    Adresse HTTPS publique personnalisée
                  </label>
                  <input
                    id="ext-url"
                    type="url"
                    pattern="https://.*"
                    value={externalUrl}
                    onChange={(e) => setExternalUrl(e.target.value)}
                    placeholder="https://server.tailxxxx.ts.net"
                    className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                  <p className="text-[11px] text-[#9AA3B2]">
                    Adresse Tailscale Funnel détectée automatiquement (<code className="font-mono">https://....ts.net</code>) ou votre domaine HTTPS personnalisé pour accéder à PlayOn et connecter StreamBridge.
                  </p>
                </div>

                <label className="flex items-center gap-2.5 text-sm text-[#D1D5DB] cursor-pointer">
                  <input
                    name="network-tls-enabled"
                    type="checkbox"
                    checked={tlsEnabled}
                    onChange={(e) => setTlsEnabled(e.target.checked)}
                    className="accent-[#FB923C] w-4 h-4"
                  />
                  <span>Certificat TLS / HTTPS actif</span>
                </label>

                {netFeedback && <p className="text-xs text-[#FDBA74]">{netFeedback}</p>}

                <button
                  type="submit"
                  disabled={savingNet}
                  className="px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingNet ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </form>
            </div>

            <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-6">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-[#22C55E]" />
                <h2 className="text-lg font-semibold text-[#F4F5F7]">
                  Politique d’accès &amp; Vie privée
                </h2>
              </div>

              <div className="divide-y divide-white/[0.06]">
                <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-[#F4F5F7]">
                      Exiger un compte pour accéder au catalogue
                    </p>
                    <p className="text-xs text-[#9AA3B2]">
                      Bloque l’accès aux films, séries et musiques sans connexion.
                    </p>
                  </div>
                  <input
                    name="privacy-require-auth"
                    type="checkbox"
                    checked={Boolean(privacy?.requireAuthForMedia)}
                    onChange={(e) => {
                      if (!authState.hasAdmin && e.target.checked) {
                        onOpenAuthModal();
                        return;
                      }
                      onSavePrivacy({ requireAuthForMedia: e.target.checked });
                    }}
                    className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-[#F4F5F7]">
                      Autoriser l’inscription libre
                    </p>
                    <p className="text-xs text-[#9AA3B2]">
                      Permet aux visiteurs de créer leur propre compte client.
                    </p>
                  </div>
                  <input
                    name="privacy-allow-self-registration"
                    type="checkbox"
                    checked={Boolean(privacy?.allowSelfRegistration)}
                    onChange={(e) => onSavePrivacy({ allowSelfRegistration: e.target.checked })}
                    className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-[#F4F5F7]">
                      Exiger un code d’invitation unique
                    </p>
                    <p className="text-xs text-[#9AA3B2]">
                      Restreint les nouvelles inscriptions aux codes uniques générés depuis Clients &amp; Accès (« Inviter un client »).
                    </p>
                  </div>
                  <input
                    name="privacy-require-invite-code"
                    type="checkbox"
                    checked={Boolean(privacy?.requireInviteCode)}
                    onChange={(e) => {
                      if (!authState.hasAdmin && e.target.checked) {
                        onOpenAuthModal();
                        return;
                      }
                      onSavePrivacy({
                        requireInviteCode: e.target.checked,
                        ...(e.target.checked ? { requireAuthForMedia: true } : {}),
                      });
                    }}
                    className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-[#F4F5F7]">
                      Politique Zéro Télémétrie
                    </p>
                    <p className="text-xs text-[#9AA3B2]">
                      Aucun traceur tiers ni rapport d’erreur n’est envoyé lorsque cette option est activée.
                      Désactivez-la pour transmettre uniquement les incidents techniques aux journaux admin.
                    </p>
                  </div>
                  <input
                    name="privacy-zero-telemetry"
                    type="checkbox"
                    checked={Boolean(privacy?.zeroTelemetry)}
                    onChange={(e) => onSavePrivacy({ zeroTelemetry: e.target.checked })}
                    className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-[#F4F5F7]">
                      Mode Éphémère (Sans historique local)
                    </p>
                    <p className="text-xs text-[#9AA3B2]">
                      Désactive la sauvegarde locale du timecode de reprise.
                    </p>
                  </div>
                  <input
                    name="privacy-disable-history"
                    type="checkbox"
                    checked={Boolean(privacy?.disableHistory)}
                    onChange={(e) => onSavePrivacy({ disableHistory: e.target.checked })}
                    className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-[#F4F5F7]">
                      Autoriser le téléchargement hors-ligne (Coffre App)
                    </p>
                    <p className="text-xs text-[#9AA3B2]">
                      Par défaut désactivé : lecture directe par segments sans téléchargement préalable.
                    </p>
                  </div>
                  <input
                    name="privacy-allow-offline-downloads"
                    type="checkbox"
                    checked={Boolean(privacy?.allowOfflineDownloads)}
                    onChange={(e) =>
                      onSavePrivacy({ allowOfflineDownloads: e.target.checked })
                    }
                    className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
                  />
                </label>
              </div>

              <div className="pt-4 border-t border-white/[0.08] space-y-4">
                <form onSubmit={handleSetPin} className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    name="privacy-backup-username"
                    autoComplete="username"
                    value={authState.user?.username || 'admin'}
                    readOnly
                    tabIndex={-1}
                    aria-hidden="true"
                    className="sr-only"
                  />
                  <input
                    name="privacy-backup-pin"
                    type="password"
                    autoComplete="new-password"
                    minLength={4}
                    value={newPinInput}
                    onChange={(e) => setNewPinInput(e.target.value)}
                    placeholder="PIN secours serveur (4+ car.)"
                    className="flex-1 min-w-[180px] px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-semibold text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
                  >
                    Définir PIN
                  </button>
                </form>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={handlePurgeHistory}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#171C28] text-xs font-medium text-[#D1D5DB] hover:text-[#EF4444] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Effacer l’historique de lecture local</span>
                </button>
                {privacyFeedback && (
                  <p className="text-xs text-[#22C55E] mt-2">{privacyFeedback}</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      </Suspense>

      {/* HTTPS Server Confirmation Banner — placed below tab content to prevent above-the-fold CLS */}
      {isAdmin && confirmedHttpsUrl && (
        <div className="rounded-2xl px-4 py-3 bg-[#11151E] border border-[#22C55E]/35 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-4 h-4 text-[#22C55E] shrink-0" />
            <div className="min-w-0 text-xs">
              <span className="font-semibold text-[#22C55E]">Serveur HTTPS prêt : </span>
              <span className="font-mono text-[#F4F5F7] break-all">{confirmedHttpsUrl}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={confirmedHttpsUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#22C55E]/50 hover:text-[#22C55E]"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#22C55E]" />
              <span>Ouvrir</span>
            </a>
            <button
              type="button"
              onClick={() => copyText(confirmedHttpsUrl)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#22C55E]/50 cursor-pointer"
            >
              {copiedUrl === confirmedHttpsUrl ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                  <span className="text-[#22C55E]">Copié</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[#9AA3B2]" />
                  <span>Copier</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {isAdmin &&
        !confirmedHttpsUrl &&
        liveTunnel?.running && (
          <div className="rounded-2xl px-4 py-3 bg-[#11151E] border border-[#FB923C]/35 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0 text-xs">
              <Loader2 className="w-4 h-4 text-[#FB923C] animate-spin shrink-0" />
              <span className="text-[#F4F5F7]">
                <strong className="text-[#FDBA74]">
                  Activation du serveur HTTPS sécurisé en cours…
                </strong>{' '}
                Le lien HTTPS apparaîtra automatiquement dès la connexion.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void refreshLiveTunnel()}
                className="text-xs font-medium text-[#FB923C] hover:text-[#FDBA74] cursor-pointer whitespace-nowrap"
              >
                Vérifier
              </button>
              <button
                type="button"
                onClick={() => selectHostTab('network')}
                className="text-xs font-medium text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer whitespace-nowrap"
              >
                Réseau →
              </button>
            </div>
          </div>
        )}
    </div>
  );
}
