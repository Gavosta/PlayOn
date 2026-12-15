import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from 'react';
import {
  Camera,
  Check,
  Clock,
  Eye,
  EyeOff,
  Film,
  History,
  ImagePlus,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Music,
  Pencil,
  Play,
  Plus,
  Search,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthState,
  FamilyProfile,
  MediaCategory,
  MediaItem,
  WatchProgressEntry,
} from '../types/media';
import {
  prepareAvatarImageForUpload,
  validateAvatarImageFile,
} from '../utils/avatarUpload';
import {
  formatDuration,
  formatHistoryTimestamp,
  formatSeriesEpisodeLabel,
  getFastCoverUrl,
  isWatchEntryCompleted,
} from '../utils/format';
import { normalizeSearchText } from '../utils/search';
import { ProfileAvatar } from './ProfileAvatar';

const AVATAR_COLORS = [
  '#FB923C',
  '#38BDF8',
  '#22C55E',
  '#FB7185',
  '#A855F7',
  '#E5A93C',
  '#14B8A6',
  '#EC4899',
];
const ALL_MEDIA_CATEGORIES: MediaCategory[] = [
  'Film',
  'Séries',
  'Musique',
  'Documentaire',
  'Animation',
  'Podcast',
  'Personnel',
];
const DEFAULT_KIDS_CATEGORIES: MediaCategory[] = ['Animation', 'Film', 'Musique'];

interface FamilySpaceModalProps {
  open: boolean;
  initialTab?: 'profiles' | 'history';
  authState: AuthState;
  authToken: string | null;
  profiles: FamilyProfile[];
  activeProfileId: string;
  catalog: MediaItem[];
  progressMap: Record<string, WatchProgressEntry>;
  disableHistory?: boolean;
  canManageProfiles?: boolean;
  clientIp?: string;
  onClose: () => void;
  onSelectProfile: (profile: FamilyProfile) => void;
  onProfilesChanged: () => Promise<void>;
  onOpenAuthModal: () => void;
  onLogout: () => void;
  onPlayMedia?: (item: MediaItem) => void;
  onToggleWatched?: (item: MediaItem, isSeriesGroup?: boolean, explicitWatched?: boolean) => void;
  onClearProgress?: (mediaId: string) => void;
  onClearAllProgress?: () => void;
}

export function FamilySpaceModal({
  open,
  initialTab = 'profiles',
  authState,
  authToken,
  profiles,
  activeProfileId,
  catalog,
  progressMap,
  disableHistory = false,
  canManageProfiles = true,
  clientIp,
  onClose,
  onSelectProfile,
  onProfilesChanged,
  onOpenAuthModal,
  onLogout,
  onPlayMedia,
  onToggleWatched,
  onClearProgress,
  onClearAllProgress,
}: FamilySpaceModalProps) {
  const [tab, setTab] = useState<'profiles' | 'history'>(
    disableHistory ? 'profiles' : initialTab
  );
  const [unlockedIds, setUnlockedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (open) {
      setTab(disableHistory ? 'profiles' : initialTab);
    }
  }, [open, initialTab, disableHistory]);

  const isAdmin = Boolean(authState.user?.role === 'admin');
  const parentAvailableCategories = useMemo(() => {
    if (!isAdmin && Array.isArray(authState.user?.allowedCategories)) {
      return ALL_MEDIA_CATEGORIES.filter((cat) =>
        authState.user!.allowedCategories!.includes(cat)
      );
    }
    return ALL_MEDIA_CATEGORIES;
  }, [isAdmin, authState.user]);

  // Add Member / Self-service Profile creation state
  const [nameInput, setNameInput] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [selectedColor, setSelectedColor] = useState(AVATAR_COLORS[1]);
  const [createAvatarFile, setCreateAvatarFile] = useState<File | null>(null);
  const [createAvatarPreviewUrl, setCreateAvatarPreviewUrl] = useState<string | null>(null);
  const [isKids, setIsKids] = useState(false);
  const [createRemoteLogin, setCreateRemoteLogin] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [showPasswordInput, setShowPasswordInput] = useState(false);
  const [createAllCategories, setCreateAllCategories] = useState(true);
  const [createCategories, setCreateCategories] = useState<MediaCategory[]>(ALL_MEDIA_CATEGORIES);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setCreateCategories((prev) => {
      const filtered = prev.filter((c) => parentAvailableCategories.includes(c));
      return filtered.length > 0 ? filtered : parentAvailableCategories;
    });
  }, [parentAvailableCategories]);

  useEffect(() => {
    if (!createAvatarFile) {
      setCreateAvatarPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(createAvatarFile);
    setCreateAvatarPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [createAvatarFile]);

  // PIN Prompt when switching to or deleting a protected profile
  const [pinTarget, setPinTarget] = useState<{
    mode: 'switch' | 'delete';
    profile: FamilyProfile;
  } | null>(null);
  const [pinCheckInput, setPinCheckInput] = useState('');
  const [pinCheckError, setPinCheckError] = useState('');
  const [pinCheckBusy, setPinCheckBusy] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const HISTORY_PAGE_SIZE = 40;
  const [visibleHistoryLimit, setVisibleHistoryLimit] = useState(HISTORY_PAGE_SIZE);

  // Edit any created family/child profile & visible categories
  const [editingProfile, setEditingProfile] = useState<FamilyProfile | null>(null);
  const [avatarEditingProfile, setAvatarEditingProfile] = useState<FamilyProfile | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarDragActive, setAvatarDragActive] = useState(false);
  const [avatarPinInput, setAvatarPinInput] = useState('');
  const [editName, setEditName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editColor, setEditColor] = useState(AVATAR_COLORS[0]);
  const [editIsKids, setEditIsKids] = useState(false);
  const [editAllCategories, setEditAllCategories] = useState(true);
  const [editAllowedCategories, setEditAllowedCategories] =
    useState<MediaCategory[]>(ALL_MEDIA_CATEGORIES);
  const [editNewPassword, setEditNewPassword] = useState('');
  const [editCurrentPin, setEditCurrentPin] = useState('');
  const [editNewPin, setEditNewPin] = useState('');
  const [editRemovePin, setEditRemovePin] = useState(false);
  const [editBusy, setEditBusy] = useState(false);

  const verifiedPinsRef = useRef<Map<string, string>>(new Map());
  const editAvatarFileInputRef = useRef<HTMLInputElement | null>(null);
  const selfAvatarFileInputRef = useRef<HTMLInputElement | null>(null);
  const createAvatarFileInputRef = useRef<HTMLInputElement | null>(null);

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) || profiles[0] || null;

  const historyRows = useMemo(() => {
    const catalogMap = new Map(catalog.map((item) => [item.id, item]));
    return Object.values(progressMap)
      .filter(
        (entry) =>
          Boolean(entry) &&
          catalogMap.has(entry.mediaId) &&
          (entry.positionSec >= 1 || entry.watched === true)
      )
      .map((entry) => {
        const mediaItem = catalogMap.get(entry.mediaId)!;
        const title = mediaItem.title || entry.title || 'Média écouté';
        const posterUrl = mediaItem.posterUrl || entry.posterUrl || '';
        const category = mediaItem.category || entry.category || 'Média';
        const mediaKind = mediaItem.mediaKind || entry.mediaKind || 'video';
        const seriesName = mediaItem.seriesName ?? entry.seriesName;
        const seasonNumber = mediaItem.seasonNumber ?? entry.seasonNumber;
        const episodeNumber = mediaItem.episodeNumber ?? entry.episodeNumber;
        const artistName = mediaItem.artistName ?? entry.artistName;
        const durationSec = mediaItem.durationSec || entry.durationSec || 0;
        const seriesLabel = formatSeriesEpisodeLabel({
          seriesName,
          seasonNumber,
          episodeNumber,
        });
        const pct =
          durationSec > 0
            ? Math.min(100, Math.max(2, Math.round((entry.positionSec / durationSec) * 100)))
            : 0;
        const isCompleted = isWatchEntryCompleted(entry, durationSec);

        return {
          entry,
          mediaItem,
          title,
          posterUrl,
          category,
          mediaKind,
          seriesLabel,
          artistName,
          durationSec,
          pct,
          isCompleted,
        };
      })
      .sort((a, b) => (b.entry.updatedAt || 0) - (a.entry.updatedAt || 0));
  }, [catalog, progressMap]);
  const filteredHistoryRows = useMemo(() => {
    const query = normalizeSearchText(historySearch);
    if (!query) return historyRows;
    return historyRows.filter((row) =>
      normalizeSearchText(
        `${row.title} ${row.category} ${row.seriesLabel} ${row.artistName || ''}`
      ).includes(query)
    );
  }, [historyRows, historySearch]);

  useEffect(() => {
    setVisibleHistoryLimit(HISTORY_PAGE_SIZE);
  }, [open, tab, historySearch]);

  if (!open) return null;

  const isSubAccount = Boolean(authState.user?.parentUserId);
  const isChildProfileActive = Boolean(activeProfile?.isKids && !isAdmin);
  const effectiveCanManageProfiles =
    canManageProfiles && !isSubAccount && !isChildProfileActive;
  const effectiveHouseholdIp = clientIp || authState.clientIp || '';

  const toggleCategorySelection = (
    list: MediaCategory[],
    cat: MediaCategory,
    fallback: MediaCategory[]
  ): MediaCategory[] => {
    if (list.includes(cat)) {
      const next = list.filter((c) => c !== cat);
      return next.length > 0 ? next : fallback;
    }
    return [...list, cat];
  };

  const getEffectiveProfilePin = (profileId: string, explicitPin?: string): string => {
    const trimmedExplicit = (explicitPin || '').trim();
    if (trimmedExplicit) return trimmedExplicit;
    const fromAvatarInput = avatarPinInput.trim();
    if (fromAvatarInput) return fromAvatarInput;
    const fromEditInput = editCurrentPin.trim();
    if (fromEditInput) return fromEditInput;
    return verifiedPinsRef.current.get(profileId) || '';
  };

  const syncUpdatedProfileState = (updated: FamilyProfile) => {
    setEditingProfile((prev) => (prev && prev.id === updated.id ? updated : prev));
    setAvatarEditingProfile((prev) => (prev && prev.id === updated.id ? updated : prev));
  };

  const handleUploadAvatarFile = async (
    targetProfile: FamilyProfile,
    file: File,
    explicitPin?: string
  ) => {
    const validationErr = validateAvatarImageFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setAvatarBusy(true);
    setError('');
    setFeedback('');
    try {
      const prepared = await prepareAvatarImageForUpload(file);
      const headers: Record<string, string> = {
        'Content-Type': prepared.contentType || 'application/octet-stream',
        'x-avatar-filename': encodeURIComponent(prepared.filename),
        'x-profile-id': activeProfileId,
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const pin = getEffectiveProfilePin(targetProfile.id, explicitPin);
      if (pin) headers['x-profile-pin'] = pin;

      const res = await fetch(
        `/api/family/profiles/${encodeURIComponent(targetProfile.id)}/avatar`,
        {
          method: 'POST',
          headers,
          body: prepared.blob,
        }
      );
      const data = (await res.json()) as { profile?: FamilyProfile; error?: string };
      if (!res.ok) {
        setError(data.error || 'Impossible d’importer cette image d’avatar.');
        return;
      }
      if (data.profile) {
        syncUpdatedProfileState(data.profile);
      }
      setFeedback(`Avatar de « ${targetProfile.name} » mis à jour.`);
      await onProfilesChanged();
    } catch {
      setError('Erreur réseau lors de l’envoi de l’image d’avatar.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleRemoveAvatar = async (targetProfile: FamilyProfile, explicitPin?: string) => {
    setAvatarBusy(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-profile-id': activeProfileId,
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const pin = getEffectiveProfilePin(targetProfile.id, explicitPin);
      if (pin) headers['x-profile-pin'] = pin;

      const res = await fetch(
        `/api/family/profiles/${encodeURIComponent(targetProfile.id)}/avatar`,
        {
          method: 'DELETE',
          headers,
          body: JSON.stringify({ currentPin: pin || undefined }),
        }
      );
      const data = (await res.json()) as { profile?: FamilyProfile; error?: string };
      if (!res.ok) {
        setError(data.error || 'Impossible de retirer la photo d’avatar.');
        return;
      }
      if (data.profile) {
        syncUpdatedProfileState(data.profile);
      }
      setFeedback(`Photo d’avatar retirée pour « ${targetProfile.name} ».`);
      await onProfilesChanged();
    } catch {
      setError('Erreur réseau lors de la suppression de l’avatar.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleSelfColorChange = async (
    targetProfile: FamilyProfile,
    hex: string,
    explicitPin?: string
  ) => {
    setAvatarBusy(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-profile-id': activeProfileId,
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const pin = getEffectiveProfilePin(targetProfile.id, explicitPin);
      if (pin) headers['x-profile-pin'] = pin;

      const res = await fetch(
        `/api/family/profiles/${encodeURIComponent(targetProfile.id)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            avatarColor: hex,
            currentPin: pin || undefined,
          }),
        }
      );
      const data = (await res.json()) as { profile?: FamilyProfile; error?: string };
      if (!res.ok) {
        setError(data.error || 'Impossible de changer la couleur d’avatar.');
        return;
      }
      if (data.profile) {
        syncUpdatedProfileState(data.profile);
      }
      setFeedback(`Couleur d’avatar mise à jour pour « ${targetProfile.name} ».`);
      await onProfilesChanged();
    } catch {
      setError('Erreur réseau lors de la mise à jour de l’avatar.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const startAvatarOnlyEdit = (profile: FamilyProfile) => {
    if (avatarEditingProfile?.id === profile.id) {
      setAvatarEditingProfile(null);
      return;
    }
    setAvatarEditingProfile(profile);
    setEditingProfile(null);
    setAvatarPinInput(verifiedPinsRef.current.get(profile.id) || '');
    setError('');
    setFeedback('');
  };

  const handleAvatarDrop = (profile: FamilyProfile, event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setAvatarDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void handleUploadAvatarFile(profile, file);
    }
  };

  const handleAvatarPaste = (profile: FamilyProfile, event: ClipboardEvent<HTMLElement>) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const pastedFile = item.getAsFile();
        if (pastedFile) {
          event.preventDefault();
          void handleUploadAvatarFile(profile, pastedFile);
          return;
        }
      }
    }
  };

  const startEditProfile = (profile: FamilyProfile) => {
    if (editingProfile?.id === profile.id) {
      setEditingProfile(null);
      return;
    }
    setAvatarEditingProfile(null);
    setEditingProfile(profile);
    setEditName(profile.name);
    setEditUsername(profile.username || profile.linkedUsername || '');
    setEditColor(profile.avatarColor || AVATAR_COLORS[0]);
    setEditIsKids(Boolean(profile.isKids));
    const hasRestrictedCats = Array.isArray(profile.allowedCategories);
    setEditAllCategories(!hasRestrictedCats);
    setEditAllowedCategories(
      hasRestrictedCats
        ? profile.allowedCategories!.filter((c) => parentAvailableCategories.includes(c))
        : parentAvailableCategories
    );
    setEditNewPassword('');
    setEditCurrentPin(verifiedPinsRef.current.get(profile.id) || '');
    setEditNewPin('');
    setEditRemovePin(false);
    setError('');
    setFeedback('');
  };

  const handleSaveProfileEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingProfile) return;
    setEditBusy(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-profile-id': activeProfileId,
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const effectivePin = getEffectiveProfilePin(editingProfile.id, editCurrentPin);
      if (effectivePin) headers['x-profile-pin'] = effectivePin;
      const res = await fetch(`/api/family/profiles/${encodeURIComponent(editingProfile.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          name: editName.trim(),
          username: editUsername.trim().toLowerCase(),
          avatarColor: editColor,
          isKids: editIsKids,
          allowedCategories: editAllCategories ? null : editAllowedCategories,
          currentPin: effectivePin || undefined,
          newPin: !editRemovePin && editNewPin.trim() ? editNewPin.trim() : undefined,
          removePin: editRemovePin,
          newPassword: editNewPassword.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { profile?: FamilyProfile; error?: string };
      if (!res.ok) {
        setError(data.error || 'Impossible de mettre à jour ce profil.');
        return;
      }
      setEditingProfile(null);
      setFeedback('Profil, avatar et paramètres enregistrés.');
      await onProfilesChanged();
    } catch {
      setError('Erreur réseau lors de la mise à jour.');
    } finally {
      setEditBusy(false);
    }
  };

  const uploadAvatarForNewlyCreatedProfile = async (
    createdProfile: FamilyProfile,
    file: File | null,
    pin?: string
  ) => {
    if (!file) return;
    const validationErr = validateAvatarImageFile(file);
    if (validationErr) return;
    try {
      const prepared = await prepareAvatarImageForUpload(file);
      const headers: Record<string, string> = {
        'Content-Type': prepared.contentType || 'application/octet-stream',
        'x-avatar-filename': encodeURIComponent(prepared.filename),
        'x-profile-id': activeProfileId,
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      if (pin) headers['x-profile-pin'] = pin;
      await fetch(`/api/family/profiles/${encodeURIComponent(createdProfile.id)}/avatar`, {
        method: 'POST',
        headers,
        body: prepared.blob,
      });
    } catch {
      // Ignore post-creation avatar upload failure; user can retry in edit
    }
  };

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) return;
    if (createAvatarFile) {
      const validationErr = validateAvatarImageFile(createAvatarFile);
      if (validationErr) {
        setError(validationErr);
        return;
      }
    }
    setBusy(true);
    setError('');
    setFeedback('');

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-profile-id': activeProfileId,
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const cleanUsername = usernameInput.trim().toLowerCase();
      const cleanPin = pinInput.trim();
      const resolvedCategories = createAllCategories ? null : createCategories;

      if (createRemoteLogin && isAdmin) {
        const res = await fetch('/api/users/family', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            displayName: nameInput.trim(),
            username: cleanUsername,
            password: passwordInput,
            avatarColor: selectedColor,
            isKids,
            pin: cleanPin || undefined,
            allowedCategories: resolvedCategories,
          }),
        });
        const data = (await res.json()) as { profile?: FamilyProfile; error?: string };
        if (!res.ok) {
          setError(data.error || 'Impossible de créer le profil membre.');
          return;
        }
        if (data.profile) {
          if (cleanPin) verifiedPinsRef.current.set(data.profile.id, cleanPin);
          await uploadAvatarForNewlyCreatedProfile(data.profile, createAvatarFile, cleanPin || undefined);
          setUnlockedIds((prev) => new Set(prev).add(data.profile!.id));
          if (!isKids && profiles.length <= 1) {
            onSelectProfile(data.profile);
          }
        }
        setFeedback(`Compte "${nameInput.trim()}" créé avec accès streaming.`);
      } else {
        const res = await fetch('/api/family/profiles', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: nameInput.trim(),
            username: cleanUsername || undefined,
            avatarColor: selectedColor,
            isKids,
            pin: cleanPin || undefined,
            allowedCategories: resolvedCategories,
            createAccount: createRemoteLogin && Boolean(passwordInput),
            password: createRemoteLogin ? passwordInput : undefined,
          }),
        });
        const data = (await res.json()) as { profile?: FamilyProfile; error?: string };
        if (!res.ok) {
          setError(data.error || 'Impossible de créer ce profil.');
          return;
        }
        if (data.profile) {
          if (cleanPin) verifiedPinsRef.current.set(data.profile.id, cleanPin);
          await uploadAvatarForNewlyCreatedProfile(data.profile, createAvatarFile, cleanPin || undefined);
          setUnlockedIds((prev) => new Set(prev).add(data.profile!.id));
          if (!isKids && !createRemoteLogin && profiles.length <= 1) {
            onSelectProfile(data.profile);
          }
        }
        setFeedback(
          createRemoteLogin
            ? `Sous-compte "${nameInput.trim()}" créé sous votre foyer avec accès streaming extérieur.`
            : `${isKids ? 'Profil enfant' : 'Profil famille'} "${nameInput.trim()}" ajouté au foyer.`
        );
      }

      setNameInput('');
      setUsernameInput('');
      setPinInput('');
      setPasswordInput('');
      setCreateAvatarFile(null);
      setIsKids(false);
      setCreateRemoteLogin(false);
      setCreateAllCategories(true);
      setCreateCategories(parentAvailableCategories);
      await onProfilesChanged();
    } catch {
      setError('Erreur réseau lors de la création du profil.');
    } finally {
      setBusy(false);
    }
  };

  const handleClickProfile = (profile: FamilyProfile) => {
    if (profile.hasPin && profile.id !== activeProfileId && !unlockedIds.has(profile.id)) {
      setPinTarget({ mode: 'switch', profile });
      setPinCheckInput('');
      setPinCheckError('');
      return;
    }
    onSelectProfile(profile);
    onClose();
  };

  const handleDeleteProfile = async (profile: FamilyProfile, suppliedPin?: string) => {
    setError('');
    const isParentDeletingSub = Boolean(
      authState.user && profile.ownerUserId === authState.user.id && profile.id !== 'default'
    );
    if (profile.hasPin && !isAdmin && !isParentDeletingSub && !suppliedPin) {
      setPinTarget({ mode: 'delete', profile });
      setPinCheckInput('');
      setPinCheckError('');
      return;
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-profile-id': activeProfileId,
    };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/family/profiles/${encodeURIComponent(profile.id)}`, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({ pin: suppliedPin || undefined }),
    });
    if (res.ok) {
      if (editingProfile?.id === profile.id) setEditingProfile(null);
      setPinTarget(null);
      await onProfilesChanged();
    } else {
      const data = (await res.json()) as { error?: string };
      if (pinTarget) {
        setPinCheckError(data.error || 'Code NIP incorrect.');
      } else {
        setError(data.error || 'Impossible de supprimer ce profil.');
      }
    }
  };

  const handleSubmitPinPrompt = async (e: FormEvent) => {
    e.preventDefault();
    if (!pinTarget) return;
    setPinCheckBusy(true);
    setPinCheckError('');

    try {
      if (pinTarget.mode === 'delete') {
        await handleDeleteProfile(pinTarget.profile, pinCheckInput.trim());
        return;
      }

      const enteredPin = pinCheckInput.trim();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(
        `/api/family/profiles/${encodeURIComponent(pinTarget.profile.id)}/verify-pin`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ pin: enteredPin }),
        }
      );
      const data = (await res.json()) as { verified?: boolean; error?: string };
      if (!res.ok || !data.verified) {
        setPinCheckError(data.error || 'Code NIP incorrect.');
        return;
      }
      verifiedPinsRef.current.set(pinTarget.profile.id, enteredPin);
      setUnlockedIds((prev) => new Set(prev).add(pinTarget.profile.id));
      const target = pinTarget.profile;
      setPinTarget(null);
      setPinCheckInput('');
      onSelectProfile(target);
      onClose();
    } catch {
      setPinCheckError('Impossible de vérifier le NIP.');
    } finally {
      setPinCheckBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Espace Profils, Foyer et Historique des écoutes"
    >
      <div className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto playon-scroll bg-[#11151E] border border-white/10 rounded-2xl my-auto shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-[#FB923C]" />
            <div>
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Mon Profil, Foyer &amp; Historique
              </h2>
              <p className="text-xs text-[#9AA3B2]">
                Créez votre profil, ajoutez les membres du même foyer avec NIP optionnel et consultez vos écoutes.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-navigation tabs */}
        <div className="px-6 pt-4">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#090B10] border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setTab('profiles')}
              className={`flex-1 inline-flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                tab === 'profiles'
                  ? 'playon-btn-primary'
                  : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Profils &amp; Foyer ({profiles.length})</span>
            </button>
            {!disableHistory && (
              <button
                type="button"
                onClick={() => setTab('history')}
                className={`flex-1 inline-flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  tab === 'history'
                    ? 'playon-btn-primary'
                    : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>Historique des écoutes ({historyRows.length})</span>
              </button>
            )}
          </div>
        </div>

        {tab === 'profiles' ? (
          <div className="p-6 space-y-6">
            {/* Account Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <div className="space-y-0.5">
                {authState.user ? (
                  <>
                    <p className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                      <Shield className="w-4 h-4 text-[#22C55E]" />
                      <span>{authState.user.displayName}</span>
                      <span className="text-xs font-mono text-[#9AA3B2]">
                        (@{authState.user.username})
                      </span>
                    </p>
                    <p className="text-xs text-[#9AA3B2]">
                      {authState.user.role === 'admin'
                        ? 'Compte Hôte Administrateur · Accès complet'
                        : 'Compte Membre / Spectateur'}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-semibold text-[#F4F5F7]">Espace Foyer Local</p>
                    <p className="text-xs text-[#9AA3B2]">
                      Créez votre profil ou connectez-vous pour synchroniser vos écoutes sur PC, Mobile APK et TV.
                    </p>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {authState.user ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onLogout();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs font-medium text-[#EF4444] hover:bg-white/10 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Déconnexion</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAuthModal();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Connexion / Compte</span>
                  </button>
                )}
              </div>
            </div>

            {/* PIN Verification Prompt */}
            {pinTarget && (
              <form
                onSubmit={handleSubmitPinPrompt}
                className="p-4 rounded-xl bg-[#171C28] border border-[#FB923C]/50 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F4F5F7]">
                    <KeyRound className="w-4 h-4 text-[#FB923C]" />
                    <span>
                      {pinTarget.mode === 'delete'
                        ? `Confirmer la suppression de ${pinTarget.profile.name}`
                        : `Code NIP requis pour ${pinTarget.profile.name}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPinTarget(null)}
                    className="text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Annuler
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    name="family-pin-username"
                    autoComplete="username"
                    value={
                      pinTarget.profile.username ||
                      pinTarget.profile.linkedUsername ||
                      pinTarget.profile.name
                    }
                    readOnly
                    tabIndex={-1}
                    aria-hidden="true"
                    className="sr-only"
                  />
                  <input
                    name="family-pin-check"
                    type="password"
                    autoComplete="off"
                    inputMode="numeric"
                    autoFocus
                    required
                    value={pinCheckInput}
                    onChange={(e) => setPinCheckInput(e.target.value)}
                    placeholder="Entrez le code NIP..."
                    className="flex-1 min-w-[160px] px-3 py-2 rounded-lg bg-[#090B10] border border-white/15 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                  <button
                    type="submit"
                    disabled={pinCheckBusy}
                    className="px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                  >
                    {pinCheckBusy
                      ? 'Vérification...'
                      : pinTarget.mode === 'delete'
                        ? 'Supprimer'
                        : 'Déverrouiller'}
                  </button>
                </div>
                {pinCheckError && <p className="text-xs text-[#EF4444]">{pinCheckError}</p>}
              </form>
            )}

            {/* Family Members Grid */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                  Membres du même foyer ({profiles.length})
                </h3>
                {!isAdmin && effectiveHouseholdIp && (
                  <span className="text-[11px] font-mono text-[#9AA3B2]">
                    Foyer IP · {effectiveHouseholdIp}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {profiles.map((profile) => {
                  const isActive = profile.id === activeProfileId;
                  const handle = profile.username || profile.linkedUsername;
                  const catSummary = Array.isArray(profile.allowedCategories)
                    ? profile.allowedCategories.length > 0
                      ? profile.allowedCategories.join(', ')
                      : 'Aucune catégorie'
                    : 'Toutes catégories';
                  const canEditOwnAvatar =
                    !effectiveCanManageProfiles &&
                    (isActive || isAdmin || !profile.hasPin || unlockedIds.has(profile.id));
                  return (
                    <div
                      key={profile.id}
                      className={`relative group rounded-xl border p-3.5 flex items-center gap-3 transition-colors ${
                        isActive
                          ? 'bg-[#171C28] border-[#FB923C]'
                          : 'bg-[#090B10] border-white/[0.08] hover:border-white/25'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleClickProfile(profile)}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="relative shrink-0">
                          <ProfileAvatar
                            name={profile.name}
                            username={profile.username || profile.linkedUsername}
                            avatarColor={profile.avatarColor}
                            avatarUrl={profile.avatarUrl}
                            className="w-10 h-10 text-sm"
                          />
                          {profile.hasPin && (
                            <span
                              title="Profil protégé par NIP"
                              className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#090B10] border border-white/20 flex items-center justify-center text-[#FB923C]"
                            >
                              <Lock className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm font-semibold text-[#F4F5F7] truncate">
                              {profile.name}
                            </p>
                            {profile.isKids && (
                              <span className="px-1.5 py-0.5 rounded bg-[#A855F7]/20 text-[10px] font-semibold text-[#D8B4FE] shrink-0">
                                Enfant
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#9AA3B2] truncate">
                            {handle ? `@${handle}` : 'Profil foyer'} · {catSummary}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {isActive && <Check className="w-4 h-4 text-[#FB923C] mr-0.5" />}
                        {effectiveCanManageProfiles && (
                          <button
                            type="button"
                            onClick={() => startEditProfile(profile)}
                            title={`Gérer ${profile.name}, avatar et catégories`}
                            aria-label={`Gérer ${profile.name}`}
                            className={`p-2 rounded-lg cursor-pointer transition-colors ${
                              editingProfile?.id === profile.id
                                ? 'bg-[#FB923C]/20 text-[#FB923C]'
                                : 'text-[#9AA3B2] hover:text-[#FDBA74] hover:bg-white/5'
                            }`}
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                        )}
                        {canEditOwnAvatar && (
                          <button
                            type="button"
                            onClick={() => startAvatarOnlyEdit(profile)}
                            title={`Modifier l’avatar de ${profile.name}`}
                            aria-label={`Modifier l’avatar de ${profile.name}`}
                            className={`p-2 rounded-lg cursor-pointer transition-colors ${
                              avatarEditingProfile?.id === profile.id
                                ? 'bg-[#FB923C]/20 text-[#FB923C]'
                                : 'text-[#9AA3B2] hover:text-[#FDBA74] hover:bg-white/5'
                            }`}
                          >
                            <Camera className="w-4 h-4" />
                          </button>
                        )}
                        {!isActive && effectiveCanManageProfiles && profiles.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteProfile(profile)}
                            aria-label={`Supprimer ${profile.name}`}
                            className="p-2 rounded-lg text-[#6B7280] hover:text-[#EF4444] hover:bg-white/5 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Self-service Avatar & Color customization for users without full household management */}
            {!effectiveCanManageProfiles && avatarEditingProfile && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setAvatarDragActive(true);
                }}
                onDragLeave={() => setAvatarDragActive(false)}
                onDrop={(e) => handleAvatarDrop(avatarEditingProfile, e)}
                onPaste={(e) => handleAvatarPaste(avatarEditingProfile, e)}
                className={`p-4 rounded-xl bg-[#090B10] border space-y-4 transition-colors ${
                  avatarDragActive ? 'border-[#FB923C] bg-[#171C28]/70' : 'border-[#FB923C]/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#F4F5F7]">
                    <Camera className="w-4 h-4 text-[#FB923C]" />
                    <span>Personnaliser l’avatar de « {avatarEditingProfile.name} »</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAvatarEditingProfile(null)}
                    className="text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Fermer
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <ProfileAvatar
                    name={avatarEditingProfile.name}
                    username={avatarEditingProfile.username || avatarEditingProfile.linkedUsername}
                    avatarColor={avatarEditingProfile.avatarColor}
                    avatarUrl={avatarEditingProfile.avatarUrl}
                    className="w-16 h-16 text-xl ring-2 ring-white/15"
                  />
                  <div className="flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={selfAvatarFileInputRef}
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) {
                            void handleUploadAvatarFile(avatarEditingProfile, file);
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={avatarBusy}
                        onClick={() => selfAvatarFileInputRef.current?.click()}
                        className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl playon-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <ImagePlus className="w-4 h-4" />
                        <span>
                          {avatarBusy
                            ? 'Envoi en cours…'
                            : 'Importer une image (Mobile, Windows…)'}
                        </span>
                      </button>
                      {avatarEditingProfile.avatarUrl && (
                        <button
                          type="button"
                          disabled={avatarBusy}
                          onClick={() => void handleRemoveAvatar(avatarEditingProfile)}
                          className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#D1D5DB] hover:text-[#EF4444] cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Retirer la photo</span>
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-[#9AA3B2]">
                      Choisissez une photo depuis votre appareil, glissez-déposez un fichier ou collez (Ctrl+V).
                    </p>
                  </div>
                </div>

                {avatarEditingProfile.hasPin &&
                  !isAdmin &&
                  !verifiedPinsRef.current.has(avatarEditingProfile.id) && (
                    <div className="space-y-1 max-w-xs">
                      <label htmlFor="self-avatar-pin" className="block text-[11px] text-[#9AA3B2]">
                        Code NIP du profil (si requis)
                      </label>
                      <input
                        id="self-avatar-pin"
                        type="password"
                        inputMode="numeric"
                        autoComplete="current-password"
                        value={avatarPinInput}
                        onChange={(e) => setAvatarPinInput(e.target.value)}
                        placeholder="NIP actuel"
                        className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                      />
                    </div>
                  )}

                <div className="space-y-1.5">
                  <span className="block text-[11px] text-[#9AA3B2]">Couleur de fond d’avatar</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {AVATAR_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        disabled={avatarBusy}
                        onClick={() => void handleSelfColorChange(avatarEditingProfile, hex)}
                        aria-label={`Couleur ${hex}`}
                        className={`w-8 h-8 rounded-full cursor-pointer transition-transform disabled:opacity-50 ${
                          avatarEditingProfile.avatarColor === hex
                            ? 'ring-2 ring-white scale-110'
                            : 'opacity-80 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>

                {error && <p role="alert" className="text-xs text-[#EF4444]">{error}</p>}
                {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}
              </div>
            )}

            {/* Manage Any Created Family / Child Profile & Categories */}
            {effectiveCanManageProfiles && editingProfile && (
              <form
                onSubmit={handleSaveProfileEdit}
                onDragOver={(e) => {
                  e.preventDefault();
                  setAvatarDragActive(true);
                }}
                onDragLeave={() => setAvatarDragActive(false)}
                onDrop={(e) => handleAvatarDrop(editingProfile, e)}
                onPaste={(e) => handleAvatarPaste(editingProfile, e)}
                className={`p-4 rounded-xl bg-[#090B10] border space-y-3.5 transition-colors ${
                  avatarDragActive ? 'border-[#FB923C] bg-[#171C28]/70' : 'border-[#FB923C]/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#F4F5F7]">
                    <KeyRound className="w-4 h-4 text-[#FB923C]" />
                    <span>Gérer « {editingProfile.name} » · Avatar, Catégories &amp; Accès</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingProfile(null)}
                    className="text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Fermer
                  </button>
                </div>

                {/* Avatar photo upload & color selector */}
                <div className="p-3 rounded-xl bg-[#11151E] border border-white/[0.08] space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3.5">
                    <ProfileAvatar
                      name={editName || editingProfile.name}
                      username={editUsername || editingProfile.username || editingProfile.linkedUsername}
                      avatarColor={editColor}
                      avatarUrl={editingProfile.avatarUrl}
                      className="w-14 h-14 text-lg ring-2 ring-white/15"
                    />
                    <div className="flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={editAvatarFileInputRef}
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (file) {
                              void handleUploadAvatarFile(editingProfile, file);
                            }
                          }}
                        />
                        <button
                          type="button"
                          disabled={avatarBusy}
                          onClick={() => editAvatarFileInputRef.current?.click()}
                          className="inline-flex items-center gap-2 px-3.5 min-h-[40px] rounded-lg playon-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <ImagePlus className="w-4 h-4" />
                          <span>
                            {avatarBusy ? 'Envoi…' : 'Importer une photo (Mobile, Windows…)'}
                          </span>
                        </button>
                        {editingProfile.avatarUrl && (
                          <button
                            type="button"
                            disabled={avatarBusy}
                            onClick={() => void handleRemoveAvatar(editingProfile)}
                            className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#D1D5DB] hover:text-[#EF4444] cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Retirer la photo</span>
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-[#9AA3B2]">
                        PNG, JPG, WebP, GIF ou photo mobile · glisser-déposer ou coller (Ctrl+V).
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-[11px] text-[#9AA3B2] mr-1">Couleur :</span>
                    {AVATAR_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setEditColor(hex)}
                        aria-label={`Couleur ${hex}`}
                        className={`w-7 h-7 rounded-full cursor-pointer transition-transform ${
                          editColor === hex ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="edit-prof-name" className="block text-[11px] text-[#9AA3B2]">
                      Prénom / Nom affiché
                    </label>
                    <input
                      id="edit-prof-name"
                      type="text"
                      required
                      maxLength={40}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="edit-prof-user" className="block text-[11px] text-[#9AA3B2]">
                      Nom d’utilisateur (@identifiant)
                    </label>
                    <input
                      id="edit-prof-user"
                      type="text"
                      autoComplete="username"
                      maxLength={32}
                      value={editUsername}
                      onChange={(e) => setEditUsername(e.target.value)}
                      placeholder="ex. sophie.foyer"
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                </div>

                <div className="space-y-2 pt-1 border-t border-white/[0.06]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
                      <input
                        name="family-edit-is-kids"
                        type="checkbox"
                        checked={editIsKids}
                        onChange={(e) => {
                          const nextKids = e.target.checked;
                          setEditIsKids(nextKids);
                          if (nextKids && editAllCategories) {
                            const kidDefaults = DEFAULT_KIDS_CATEGORIES.filter((c) =>
                              parentAvailableCategories.includes(c)
                            );
                            setEditAllCategories(false);
                            setEditAllowedCategories(
                              kidDefaults.length > 0 ? kidDefaults : parentAvailableCategories
                            );
                          }
                        }}
                        className="accent-[#FB923C] w-4 h-4"
                      />
                      <span>Compte Enfant</span>
                    </label>

                    <div className="flex items-center gap-1.5 text-[11px]">
                      <span className="text-[#9AA3B2]">Catégories visibles :</span>
                      <button
                        type="button"
                        onClick={() => setEditAllCategories(true)}
                        className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                          editAllCategories
                            ? 'playon-btn-primary'
                            : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                        }`}
                      >
                        Toutes
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditAllCategories(false)}
                        className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                          !editAllCategories
                            ? 'playon-btn-primary'
                            : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                        }`}
                      >
                        Sélectionner
                      </button>
                    </div>
                  </div>

                  {!editAllCategories && (
                    <div className="flex flex-wrap gap-1.5">
                      {parentAvailableCategories.map((cat) => {
                        const checked = editAllowedCategories.includes(cat);
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() =>
                              setEditAllowedCategories((prev) =>
                                toggleCategorySelection(prev, cat, parentAvailableCategories)
                              )
                            }
                            className={`px-2.5 py-1 rounded-md text-[11px] border cursor-pointer ${
                              checked
                                ? 'bg-[#FB923C]/20 border-[#FB923C]/50 text-[#FDBA74]'
                                : 'bg-[#11151E] border-white/10 text-[#9AA3B2]'
                            }`}
                          >
                            {cat}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {editingProfile.hasPin &&
                    !isAdmin &&
                    !verifiedPinsRef.current.has(editingProfile.id) && (
                      <div className="space-y-1">
                        <label htmlFor="edit-cur-pin" className="block text-[11px] text-[#9AA3B2]">
                          NIP actuel requis
                        </label>
                        <input
                          id="edit-cur-pin"
                          name="family-current-pin"
                          type="password"
                          autoComplete="current-password"
                          inputMode="numeric"
                          required
                          value={editCurrentPin}
                          onChange={(e) => setEditCurrentPin(e.target.value)}
                          placeholder="NIP actuel"
                          className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>
                    )}
                  <div className="space-y-1">
                    <label htmlFor="edit-new-pin" className="block text-[11px] text-[#9AA3B2]">
                      {editingProfile.hasPin
                        ? 'Nouveau NIP (optionnel)'
                        : 'Définir un NIP (4+ car., optionnel)'}
                    </label>
                    <input
                      id="edit-new-pin"
                      name="family-new-pin"
                      type="password"
                      autoComplete="new-password"
                      inputMode="numeric"
                      disabled={editRemovePin}
                      maxLength={12}
                      value={editNewPin}
                      onChange={(e) => setEditNewPin(e.target.value)}
                      placeholder="Laissez vide pour conserver"
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] disabled:opacity-40 focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                  {(editingProfile.linkedUserId || editingProfile.linkedUsername) &&
                    editingProfile.id !== 'default' && (
                      <div className="space-y-1">
                        <label htmlFor="edit-sub-pass" className="block text-[11px] text-[#9AA3B2]">
                          Nouveau mot de passe (optionnel, 6+ car.)
                        </label>
                        <input
                          id="edit-sub-pass"
                          name="family-new-password"
                          type="password"
                          autoComplete="new-password"
                          minLength={6}
                          maxLength={128}
                          value={editNewPassword}
                          onChange={(e) => setEditNewPassword(e.target.value)}
                          placeholder="Laissez vide pour conserver"
                          className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>
                    )}
                </div>

                {editingProfile.hasPin && (
                  <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
                    <input
                      name="family-edit-remove-pin"
                      type="checkbox"
                      checked={editRemovePin}
                      onChange={(e) => setEditRemovePin(e.target.checked)}
                      className="accent-[#FB923C] w-4 h-4"
                    />
                    <span>Retirer le code NIP de ce profil</span>
                  </label>
                )}

                {error && <p role="alert" className="text-xs text-[#EF4444]">{error}</p>}
                {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingProfile(null)}
                    className="px-3 py-1.5 rounded-lg text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={editBusy}
                    className="px-4 py-1.5 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                  >
                    {editBusy ? 'Enregistrement...' : 'Enregistrer'}
                  </button>
                </div>
              </form>
            )}

            {/* Self-service Profile & Household Member Creation Form */}
            {effectiveCanManageProfiles ? (
              <form
                onSubmit={handleAddMember}
                className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-[#FB923C]" />
                    <h3 className="text-sm font-semibold text-[#F4F5F7]">
                      Ajouter un compte famille ou enfant
                    </h3>
                  </div>
                  {!isAdmin && (
                    <span className="text-[11px] text-[#FDBA74] bg-[#FB923C]/10 border border-[#FB923C]/30 rounded-lg px-2 py-0.5">
                      Ajout sous le même foyer (IP) · Streaming extérieur inclus
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="fam-name" className="block text-xs text-[#9AA3B2]">
                      Prénom / Nom affiché
                    </label>
                    <input
                      id="fam-name"
                      type="text"
                      required
                      maxLength={40}
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder="ex. Sophie, Léo..."
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="fam-username" className="block text-xs text-[#9AA3B2]">
                      Nom d’utilisateur (@identifiant)
                    </label>
                    <input
                      id="fam-username"
                      type="text"
                      autoComplete="username"
                      required={createRemoteLogin}
                      maxLength={32}
                      value={usernameInput}
                      onChange={(e) => setUsernameInput(e.target.value)}
                      placeholder="ex. leo.foyer"
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="fam-pin" className="block text-xs text-[#9AA3B2]">
                      Code NIP (optionnel · 4 à 12 caractères)
                    </label>
                    <input
                      id="fam-pin"
                      name="family-create-pin"
                      type="password"
                      autoComplete="new-password"
                      inputMode="numeric"
                      maxLength={12}
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      placeholder="Optionnel (ex. 1234)"
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-xs text-[#9AA3B2]">Avatar &amp; couleur</span>
                    <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                      <ProfileAvatar
                        name={nameInput || 'Nouveau'}
                        username={usernameInput}
                        avatarColor={selectedColor}
                        previewUrl={createAvatarPreviewUrl}
                        className="w-9 h-9 text-xs"
                      />
                      <input
                        ref={createAvatarFileInputRef}
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0] || null;
                          e.target.value = '';
                          if (!file) return;
                          const validationErr = validateAvatarImageFile(file);
                          if (validationErr) {
                            setError(validationErr);
                            return;
                          }
                          setError('');
                          setCreateAvatarFile(file);
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => createAvatarFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-2.5 min-h-[34px] rounded-lg bg-[#11151E] border border-white/10 text-[11px] text-[#D1D5DB] hover:border-[#FB923C]/50 hover:text-white cursor-pointer"
                      >
                        <ImagePlus className="w-3.5 h-3.5 text-[#FB923C]" />
                        <span>{createAvatarFile ? 'Changer l’image' : 'Importer une image'}</span>
                      </button>
                      {createAvatarFile && (
                        <button
                          type="button"
                          onClick={() => setCreateAvatarFile(null)}
                          className="text-[11px] text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                        >
                          Retirer
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1.5">
                      {AVATAR_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setSelectedColor(hex)}
                          aria-label={`Couleur ${hex}`}
                          className={`w-7 h-7 rounded-full cursor-pointer transition-transform ${
                            selectedColor === hex ? 'ring-2 ring-white scale-110' : 'opacity-75'
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
                      <input
                        name="family-create-is-kids"
                        type="checkbox"
                        checked={isKids}
                        onChange={(e) => {
                          const nextKids = e.target.checked;
                          setIsKids(nextKids);
                          if (nextKids) {
                            const kidDefaults = DEFAULT_KIDS_CATEGORIES.filter((c) =>
                              parentAvailableCategories.includes(c)
                            );
                            setCreateAllCategories(false);
                            setCreateCategories(
                              kidDefaults.length > 0 ? kidDefaults : parentAvailableCategories
                            );
                          } else {
                            setCreateAllCategories(true);
                            setCreateCategories(parentAvailableCategories);
                          }
                        }}
                        className="accent-[#FB923C] w-4 h-4"
                      />
                      <span>Compte Enfant</span>
                    </label>

                    <div className="flex items-center gap-1.5 text-[11px]">
                      <span className="text-[#9AA3B2]">Catégories visibles :</span>
                      <button
                        type="button"
                        onClick={() => setCreateAllCategories(true)}
                        className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                          createAllCategories
                            ? 'playon-btn-primary'
                            : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                        }`}
                      >
                        Toutes
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateAllCategories(false)}
                        className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                          !createAllCategories
                            ? 'playon-btn-primary'
                            : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                        }`}
                      >
                        Sélectionner
                      </button>
                    </div>
                  </div>

                  {!createAllCategories && (
                    <div className="flex flex-wrap gap-1.5">
                      {parentAvailableCategories.map((cat) => {
                        const checked = createCategories.includes(cat);
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() =>
                              setCreateCategories((prev) =>
                                toggleCategorySelection(prev, cat, parentAvailableCategories)
                              )
                            }
                            className={`px-2.5 py-1 rounded-md text-[11px] border cursor-pointer ${
                              checked
                                ? 'bg-[#FB923C]/20 border-[#FB923C]/50 text-[#FDBA74]'
                                : 'bg-[#11151E] border-white/10 text-[#9AA3B2]'
                            }`}
                          >
                            {cat}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
                    <input
                      name="family-create-remote-login"
                      type="checkbox"
                      checked={createRemoteLogin}
                      onChange={(e) => setCreateRemoteLogin(e.target.checked)}
                      className="accent-[#FB923C] w-4 h-4"
                    />
                    <span>
                      Créer aussi un mot de passe (connexion et streaming extérieur PC / Mobile)
                    </span>
                  </label>
                </div>

                {createRemoteLogin && (
                  <div className="pt-1 relative">
                    <input
                      name="family-create-password"
                      type={showPasswordInput ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={6}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="Mot de passe du sous-compte (6+ car.)"
                      className="w-full pl-3 pr-9 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasswordInput((prev) => !prev)}
                      aria-label={showPasswordInput ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      title={showPasswordInput ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 mt-0.5 p-1 rounded-md text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                    >
                      {showPasswordInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                )}

                {error && <p className="text-xs text-[#EF4444]">{error}</p>}
                {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>{busy ? 'Création en cours...' : 'Créer le profil / Ajouter au foyer'}</span>
                </button>
              </form>
            ) : (
              <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs text-[#9AA3B2]">
                {isChildProfileActive
                  ? 'Vous pouvez modifier l’avatar de votre profil avec l’icône appareil photo. Passez sur votre profil parent pour créer ou supprimer des membres.'
                  : isSubAccount
                    ? 'Vous pouvez personnaliser votre avatar et sa couleur avec l’icône appareil photo. Seul le compte foyer principal gère les autres membres.'
                    : 'Vous pouvez personnaliser votre avatar et sa couleur avec l’icône appareil photo. La création des profils foyer est limitée par l’administrateur.'}
              </div>
            )}
          </div>
        ) : (
          /* Listening & Watching History Tab */
          <div className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#FB923C]" />
                  <span>
                    Historique de {activeProfile?.name || 'ce profil'}
                  </span>
                </h3>
                <p className="text-xs text-[#9AA3B2]">
                  Titres lus, pochettes (cover art), séries, saisons et épisodes pour ce profil.
                </p>
              </div>

              {isAdmin && historyRows.length > 0 && onClearAllProgress && (
                <button
                  type="button"
                  onClick={onClearAllProgress}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Effacer tout l’historique</span>
                </button>
              )}
            </div>

            {historyRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9AA3B2]" />
                  <input
                    name="family-history-search"
                    type="search"
                    value={historySearch}
                    onChange={(event) => setHistorySearch(event.target.value)}
                    placeholder="Rechercher un film, une série ou un artiste…"
                    aria-label="Rechercher dans l’historique des écoutes"
                    className="w-full rounded-lg border border-white/10 bg-[#090B10] py-2.5 pl-9 pr-3 text-sm text-[#F4F5F7] placeholder:text-[#687080] focus:border-[#FB923C] focus:outline-none"
                  />
                </label>
                <span className="text-xs tabular-nums text-[#9AA3B2]">
                  {filteredHistoryRows.length}/{historyRows.length}
                </span>
              </div>
            )}

            {disableHistory && (
              <div className="p-3.5 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#9AA3B2]">
                Le mode éphémère (sans historique) est activé dans la configuration serveur.
              </div>
            )}

            {historyRows.length === 0 ? (
              <div className="p-10 rounded-xl bg-[#090B10] border border-white/[0.06] text-center space-y-2">
                <History className="w-8 h-8 text-[#6B7280] mx-auto" />
                <p className="text-sm font-semibold text-[#F4F5F7]">
                  Aucune écoute enregistrée pour ce profil
                </p>
                <p className="text-xs text-[#9AA3B2]">
                  Lancez un film, une série ou une piste audio pour retrouver ici son titre, sa pochette et l’épisode suivi.
                </p>
              </div>
            ) : filteredHistoryRows.length === 0 ? (
              <div className="p-8 rounded-xl bg-[#090B10] border border-white/[0.06] text-center text-sm text-[#9AA3B2]">
                Aucun titre ne correspond à « {historySearch.trim()} ».
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[55vh] overflow-y-auto playon-scroll pr-1">
                {filteredHistoryRows.slice(0, visibleHistoryLimit).map(
                  ({
                    entry,
                    mediaItem,
                    title,
                    posterUrl,
                    category,
                    mediaKind,
                    seriesLabel,
                    artistName,
                    durationSec,
                    pct,
                    isCompleted,
                  }) => (
                    <div
                      key={entry.mediaId}
                      className="flex items-center gap-3.5 p-3 rounded-xl bg-[#090B10] border border-white/[0.08] hover:border-white/20 transition-colors"
                    >
                      {/* Cover Art Thumbnail */}
                      <div className="relative w-12 h-[72px] sm:w-14 sm:h-[84px] rounded-lg overflow-hidden bg-[#171C28] border border-white/10 shrink-0 group">
                        <button
                          type="button"
                          disabled={!mediaItem || !onPlayMedia}
                          onClick={() => {
                            if (mediaItem && onPlayMedia) {
                              onPlayMedia(mediaItem);
                              onClose();
                            }
                          }}
                          className="block w-full h-full cursor-pointer disabled:cursor-default"
                        >
                          {(mediaItem?.posterUrl || posterUrl || mediaItem?.backdropUrl) ? (
                            <img
                              src={getFastCoverUrl(mediaItem?.posterUrl || posterUrl || mediaItem?.backdropUrl, 'thumb')}
                              alt={title}
                              width={56}
                              height={84}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                              {mediaKind === 'audio' ? (
                                <Music className="w-5 h-5 text-[#FB923C]" />
                              ) : (
                                <Film className="w-5 h-5 text-[#FB923C]" />
                              )}
                            </div>
                          )}
                          {mediaItem && onPlayMedia && (
                            <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                              <Play className="w-5 h-5 text-[#FDBA74] fill-current" />
                            </span>
                          )}
                          {pct > 0 && !isCompleted && (
                            <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
                              <div className="h-full w-full bg-white/20">
                                <div
                                  className="h-full playon-gradient-bar"
                                  style={{ width: `${Math.max(4, pct)}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </button>
                        {mediaItem && onToggleWatched ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleWatched(mediaItem, false);
                            }}
                            aria-label={
                              isCompleted
                                ? `Vu : marquer ${title} comme non vu`
                                : `Non vu : marquer ${title} comme vu`
                            }
                            title={isCompleted ? 'Vu · cliquer pour marquer non vu' : 'Non vu · cliquer pour marquer comme vu'}
                            className={`absolute top-1 right-1 z-20 w-6 h-6 rounded-full inline-flex items-center justify-center border-2 transition-transform active:scale-95 cursor-pointer ${
                              isCompleted
                                ? 'bg-[#22C55E] border-white text-white shadow-[0_2px_10px_rgba(34,197,94,0.85)]'
                                : 'bg-[#EF4444] border-white text-white shadow-[0_2px_10px_rgba(239,68,68,0.85)]'
                            }`}
                          >
                            {isCompleted ? (
                              <Check className="w-3 h-3 stroke-[3.25]" />
                            ) : (
                              <Eye className="w-3 h-3 stroke-[2.5]" />
                            )}
                          </button>
                        ) : (
                          <span
                            className={`pointer-events-none absolute top-1 right-1 z-20 w-6 h-6 rounded-full inline-flex items-center justify-center border-2 ${
                              isCompleted
                                ? 'bg-[#22C55E] border-white text-white shadow-[0_2px_10px_rgba(34,197,94,0.85)]'
                                : 'bg-[#EF4444] border-white text-white shadow-[0_2px_10px_rgba(239,68,68,0.85)]'
                            }`}
                          >
                            {isCompleted ? (
                              <Check className="w-3 h-3 stroke-[3.25]" />
                            ) : (
                              <Eye className="w-3 h-3 stroke-[2.5]" />
                            )}
                          </span>
                        )}
                      </div>

                      {/* Title, Series + Season/Episode, Timestamp */}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-[#F4F5F7] truncate">{title}</p>
                          {isCompleted && (
                            <span className="px-1.5 py-0.5 rounded bg-[#22C55E]/15 text-[10px] font-medium text-[#22C55E] shrink-0">
                              Terminé
                            </span>
                          )}
                        </div>

                        {seriesLabel ? (
                          <p className="text-xs font-medium text-[#FDBA74] truncate">
                            {seriesLabel}
                          </p>
                        ) : (
                          <p className="text-xs text-[#9AA3B2] truncate">
                            {category}
                            {artistName ? ` · ${artistName}` : ''}
                          </p>
                        )}

                        <p className="text-[11px] font-mono text-[#9AA3B2] tabular-nums truncate">
                          {formatDuration(entry.positionSec)}
                          {durationSec > 0 ? ` / ${formatDuration(durationSec)}` : ''}
                          {entry.updatedAt ? ` · ${formatHistoryTimestamp(entry.updatedAt)}` : ''}
                        </p>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-1.5 shrink-0">
                        {mediaItem && onPlayMedia && (
                          <button
                            type="button"
                            onClick={() => {
                              onPlayMedia(mediaItem);
                              onClose();
                            }}
                            title="Reprendre la lecture"
                            className="p-2 rounded-lg bg-[#171C28] text-[#FDBA74] hover:bg-[#FB923C] hover:text-[#090B10] transition-colors cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                          </button>
                        )}
                        {isAdmin && onClearProgress && (
                          <button
                            type="button"
                            onClick={() => onClearProgress(entry.mediaId)}
                            title="Retirer de l’historique"
                            aria-label={`Retirer ${title} de l’historique`}
                            className="p-2 rounded-lg text-[#6B7280] hover:text-[#EF4444] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
