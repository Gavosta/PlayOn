import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type FormEvent,
} from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  Image as ImageIcon,
  Layers,
  Loader2,
  Music,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import type { HostFolderEntry, MediaCategory, MediaItem } from '../types/media';
import { formatBytes, getFastCoverUrl } from '../utils/format';
import {
  dataUrlToImageFile,
  extractImageFromDataTransfer,
  normalizeImageFileForUpload,
  parseImageUrlCandidate,
  readImageOrUrlFromNavigatorClipboard,
} from '../utils/imageClipboard';
import {
  buildMediaEditTree,
  getMediaGenre,
  isHostFolderItem,
  isSeriesForMediaEdit,
  type MediaEditSeriesNode,
} from '../utils/mediaOrganization';

interface MediaEditPanelProps {
  catalog: MediaItem[];
  authToken: string | null;
  onMediaIndexed: () => Promise<void>;
  onMediaUpdated: (updated: MediaItem | MediaItem[]) => void;
  onMediaDeleted?: (deletedId: string) => void;
}

interface MetadataCandidate {
  id: string;
  source: string;
  title: string;
  year?: number;
  category?: MediaCategory;
  genre?: string;
  collectionName?: string;
  description?: string;
  posterUrl?: string;
  backdropUrl?: string;
  seriesName?: string;
  actors?: string[];
}

interface DraftFields {
  title: string;
  year: string;
  genre: string;
  category: MediaCategory;
  seriesName: string;
  seasonNumber: string;
  episodeNumber: string;
  collectionName: string;
  description: string;
  posterUrl: string;
  backdropUrl: string;
}

const CATEGORIES: MediaCategory[] = [
  'Film',
  'Séries',
  'Musique',
  'Documentaire',
  'Animation',
  'Podcast',
  'Personnel',
];

function extractDraft(item: MediaItem): DraftFields {
  return {
    title: item.title || '',
    year: item.year ? String(item.year) : '',
    genre: item.genre || '',
    category: item.category,
    seriesName: item.seriesName || '',
    seasonNumber: item.seasonNumber ? String(item.seasonNumber) : '',
    episodeNumber: item.episodeNumber ? String(item.episodeNumber) : '',
    collectionName: item.collectionName || '',
    description: item.description || '',
    posterUrl: item.posterUrl || '',
    backdropUrl: item.backdropUrl || '',
  };
}

function getBasenameFromPath(rawPath: string): string {
  const normalized = rawPath.trim();
  const idx = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function draftsEqual(a: DraftFields, b: DraftFields): boolean {
  return (
    a.title.trim() === b.title.trim() &&
    a.year.trim() === b.year.trim() &&
    a.genre.trim() === b.genre.trim() &&
    a.category === b.category &&
    a.seriesName.trim() === b.seriesName.trim() &&
    a.seasonNumber.trim() === b.seasonNumber.trim() &&
    a.episodeNumber.trim() === b.episodeNumber.trim() &&
    a.collectionName.trim() === b.collectionName.trim() &&
    a.description.trim() === b.description.trim() &&
    a.posterUrl.trim() === b.posterUrl.trim() &&
    a.backdropUrl.trim() === b.backdropUrl.trim()
  );
}

export function MediaEditPanel({
  catalog,
  authToken,
  onMediaIndexed,
  onMediaUpdated,
  onMediaDeleted,
}: MediaEditPanelProps) {
  // Windows Libraries compact state
  const [folders, setFolders] = useState<HostFolderEntry[]>([]);
  const [addDrawerOpen, setAddDrawerOpen] = useState(false);
  const [pathInput, setPathInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [defaultCat, setDefaultCat] = useState<MediaCategory>('Film');
  const [addingFolder, setAddingFolder] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browseDir, setBrowseDir] = useState('');
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [dirEntries, setDirEntries] = useState<Array<{ name: string; path: string }>>([]);
  const [busyFolderId, setBusyFolderId] = useState<string | null>(null);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editPath, setEditPath] = useState('');
  const [editCategory, setEditCategory] = useState<MediaCategory>('Film');
  const [savingFolderEdit, setSavingFolderEdit] = useState(false);
  const [enrichingArtwork, setEnrichingArtwork] = useState(false);
  const [refreshingAllMetadata, setRefreshingAllMetadata] = useState(false);
  const [folderFeedback, setFolderFeedback] = useState('');
  const [folderError, setFolderError] = useState('');
  const [bgSyncStatus, setBgSyncStatus] = useState<{ running: boolean; pendingCount: number }>({
    running: false,
    pendingCount: 0,
  });

  // Media Edit selection & search
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MediaCategory>('all');
  const [selectedId, setSelectedId] = useState<string>(() => catalog[0]?.id || '');
  const [editScope, setEditScope] = useState<'series' | 'episode'>(() =>
    catalog[0] && isSeriesForMediaEdit(catalog[0]) ? 'series' : 'episode'
  );
  const [expandedSeriesKeys, setExpandedSeriesKeys] = useState<Set<string>>(() => new Set());
  const [expandedSeasonKeys, setExpandedSeasonKeys] = useState<Set<string>>(() => new Set());
  const TREE_PAGE_SIZE = 40;
  const [visibleTreeLimit, setVisibleTreeLimit] = useState(TREE_PAGE_SIZE);
  const treeContainerRef = useRef<HTMLDivElement | null>(null);
  const treeSentinelRef = useRef<HTMLDivElement | null>(null);

  // Editable draft fields
  const [draft, setDraft] = useState<DraftFields>({
    title: '',
    year: '',
    genre: '',
    category: 'Film',
    seriesName: '',
    seasonNumber: '',
    episodeNumber: '',
    collectionName: '',
    description: '',
    posterUrl: '',
    backdropUrl: '',
  });
  const [filename, setFilename] = useState('');
  const [lastSavedFilename, setLastSavedFilename] = useState('');

  // Auto-save & upload states
  const [saveStatus, setSaveStatus] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>(
    'idle'
  );
  const [saveMessage, setSaveMessage] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingBackdrop, setUploadingBackdrop] = useState(false);
  const [coverDragOver, setCoverDragOver] = useState(false);
  const [backdropDragOver, setBackdropDragOver] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingMedia, setDeletingMedia] = useState(false);

  // Bases ouvertes (IMDb, TVMaze, iTunes, AniList, Deezer, Wikipedia/Wikidata) + TMDB optionnel
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupSource, setLookupSource] = useState<
    'auto' | 'tmdb' | 'imdb' | 'itunes' | 'tvmaze' | 'anilist' | 'deezer' | 'wikipedia'
  >('auto');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupSearched, setLookupSearched] = useState(false);
  const [candidates, setCandidates] = useState<MetadataCandidate[]>([]);
  const [applyingCandidateId, setApplyingCandidateId] = useState<string | null>(null);

  // Refs for race-free debounced auto-save
  const draftRef = useRef<DraftFields>(draft);
  draftRef.current = draft;
  const selectedIdRef = useRef<string>(selectedId);
  selectedIdRef.current = selectedId;
  const editScopeRef = useRef<'series' | 'episode'>(editScope);
  editScopeRef.current = editScope;
  const savedSnapshotRef = useRef<DraftFields | null>(null);
  const isDirtyRef = useRef(false);
  const autoSaveTimerRef = useRef<number | null>(null);
  const flushAutoSaveRef = useRef<() => Promise<void>>(async () => {});
  const saveSeqRef = useRef(0);
  const prevSelectedIdRef = useRef<string>('');

  const loadFolders = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/host/folders', { headers });
      if (res.ok) {
        const data = (await res.json()) as { folders: HostFolderEntry[] };
        setFolders(data.folders || []);
      }
    } catch {
      // Ignore
    }
  }, [authToken]);

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);

  useEffect(() => {
    let active = true;
    let wasRunning = false;
    let timer = 0;
    const pollStatus = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch('/api/host/sync/status', { headers });
        if (res.status === 404 || res.status === 405) {
          if (timer) window.clearInterval(timer);
          return;
        }
        if (!res.ok || !active) return;
        const data = (await res.json()) as { running?: boolean; pendingCount?: number };
        const running = Boolean(data.running);
        const pendingCount = Number(data.pendingCount || 0);
        setBgSyncStatus({ running, pendingCount });
        if (wasRunning && !running) {
          await onMediaIndexed();
        }
        wasRunning = running;
      } catch {
        // Ignore polling errors
      }
    };
    void pollStatus();
    timer = window.setInterval(pollStatus, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [authToken, onMediaIndexed]);

  const browseHostDirectory = async (targetDir?: string) => {
    setFolderError('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const q = targetDir ? `?dir=${encodeURIComponent(targetDir)}` : '';
      const res = await fetch(`/api/host/browse${q}`, { headers });
      if (!res.ok) {
        setFolderError('Impossible de parcourir ce dossier sur l’hôte.');
        return;
      }
      const data = (await res.json()) as {
        currentDir: string;
        parentDir: string | null;
        entries: Array<{ name: string; path: string }>;
      };
      setBrowseDir(data.currentDir);
      setParentDir(data.parentDir);
      setDirEntries(data.entries || []);
      setBrowserOpen(true);
    } catch {
      setFolderError('Erreur lors du parcours des dossiers.');
    }
  };

  const handleAddFolder = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedPath = pathInput.trim();
    if (!trimmedPath) {
      setFolderError('Veuillez saisir ou parcourir un chemin de dossier.');
      return;
    }
    setAddingFolder(true);
    setFolderError('');
    setFolderFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/host/folders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          path: trimmedPath,
          label: labelInput.trim(),
          defaultCategory: defaultCat,
          visibility: 'external',
        }),
      });
      const data = (await res.json()) as {
        folder?: HostFolderEntry;
        addedCount?: number;
        error?: string;
      };
      if (!res.ok || !data.folder) {
        setFolderError(data.error || 'Ajout impossible.');
        return;
      }
      setFolders((prev) => {
        const exists = prev.some((f) => f.id === data.folder!.id);
        return exists
          ? prev.map((f) => (f.id === data.folder!.id ? data.folder! : f))
          : [...prev, data.folder!];
      });
      setPathInput('');
      setLabelInput('');
      setBrowserOpen(false);
      setAddDrawerOpen(false);
      await onMediaIndexed();
      setFolderFeedback(
        typeof data.addedCount === 'number' && data.addedCount > 0
          ? `Bibliothèque « ${data.folder.label} » ajoutée (${data.addedCount} média(s) indexé(s)).`
          : `Bibliothèque « ${data.folder.label} » ajoutée.`
      );
    } catch {
      setFolderError('Erreur réseau lors de l’ajout.');
    } finally {
      setAddingFolder(false);
    }
  };

  const handleScanFolder = async (folder: HostFolderEntry) => {
    setBusyFolderId(folder.id);
    setFolderError('');
    setFolderFeedback('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/host/folders/${encodeURIComponent(folder.id)}/scan`, {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as {
        addedCount?: number;
        updatedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setFolderError(data.error || 'Échec de l’analyse du dossier.');
        return;
      }
      await loadFolders();
      await onMediaIndexed();
      setFolderFeedback(
        `Dossier « ${folder.label} » analysé : ${data.addedCount || 0} nouveau(x), ${data.updatedCount || 0} média(s) reclassé(s).`
      );
    } catch {
      setFolderError('Erreur réseau lors de l’analyse.');
    } finally {
      setBusyFolderId(null);
    }
  };

  const handleSaveEditFolder = async (folderId: string) => {
    setSavingFolderEdit(true);
    setFolderError('');
    setFolderFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/host/folders/${encodeURIComponent(folderId)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          label: editLabel.trim(),
          path: editPath.trim(),
          defaultCategory: editCategory,
        }),
      });
      const data = (await res.json()) as { folder?: HostFolderEntry; error?: string };
      if (!res.ok || !data.folder) {
        setFolderError(data.error || 'Modification du dossier impossible.');
        return;
      }
      setFolders((prev) => prev.map((f) => (f.id === folderId ? data.folder! : f)));
      setEditingFolderId(null);
      await onMediaIndexed();
      setFolderFeedback('Bibliothèque mise à jour.');
    } catch {
      setFolderError('Erreur réseau lors de la modification.');
    } finally {
      setSavingFolderEdit(false);
    }
  };

  const handleDeleteFolder = async (folderId: string) => {
    setFolderError('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/host/folders/${encodeURIComponent(folderId)}`, {
        method: 'DELETE',
        headers,
      });
      if (res.ok) {
        setFolders((prev) => prev.filter((f) => f.id !== folderId));
        if (editingFolderId === folderId) setEditingFolderId(null);
        await onMediaIndexed();
      }
    } catch {
      setFolderError('Suppression impossible.');
    }
  };

  const handleAutoEnrichArtwork = async (forceRefresh = false) => {
    if (forceRefresh) setRefreshingAllMetadata(true);
    else setEnrichingArtwork(true);
    setFolderError('');
    setFolderFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/media/auto-enrich', {
        method: 'POST',
        headers,
        body: JSON.stringify({ forceRefresh, preferredSource: 'auto' }),
      });
      const data = (await res.json()) as {
        checkedCount?: number;
        enrichedCount?: number;
        remainingMissingCount?: number;
        tmdbConfigured?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setFolderError(data.error || 'Recherche automatique des métadonnées impossible.');
        return;
      }
      await onMediaIndexed();
      const baseNote = forceRefresh
        ? `${data.enrichedCount || 0} fiche(s) actualisée(s) (cover art, description, infos) sur ${data.checkedCount || 0} média(s).`
        : `${data.enrichedCount || 0} cover/description(s) récupérée(s) automatiquement.`;
      setFolderFeedback(
        data.tmdbConfigured === false
          ? `${baseNote} (Sources publiques gratuites sans clé actives : IMDb, TVMaze, iTunes, AniList, Deezer, Wikipedia/Wikidata — TMDB nécessite une clé personnelle via TMDB_API_KEY).`
          : baseNote
      );
    } catch {
      setFolderError('Erreur réseau lors de la mise à jour automatique des métadonnées.');
    } finally {
      setEnrichingArtwork(false);
      setRefreshingAllMetadata(false);
    }
  };

  // Pre-compute search index for instant filtering inside Media Edit
  const catalogSearchIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of catalog) {
      map.set(
        item.id,
        [
          item.title,
          item.filename,
          item.year,
          item.category,
          item.genre,
          item.seriesName,
          item.sourcePath,
          item.sourceLabel,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
      );
    }
    return map;
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalog.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (catalogSearchIndex.get(item.id) || '').includes(q);
    });
  }, [catalog, catalogSearchIndex, searchQuery, categoryFilter]);

  const fullMediaEditTree = useMemo(() => buildMediaEditTree(catalog), [catalog]);
  const mediaEditTree = useMemo(() => buildMediaEditTree(filteredCatalog), [filteredCatalog]);

  useEffect(() => {
    setVisibleTreeLimit(TREE_PAGE_SIZE);
  }, [searchQuery, categoryFilter]);

  useEffect(() => {
    if (visibleTreeLimit >= mediaEditTree.length) return;
    const root = treeContainerRef.current;
    const sentinel = treeSentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleTreeLimit((prev) =>
            Math.min(mediaEditTree.length, prev + TREE_PAGE_SIZE)
          );
        }
      },
      { root, rootMargin: '240px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleTreeLimit, mediaEditTree.length]);

  useEffect(() => {
    if (catalog.length === 0) {
      setSelectedId('');
      return;
    }
    if (!selectedId || !catalog.some((m) => m.id === selectedId)) {
      const firstNode = fullMediaEditTree[0];
      if (firstNode?.kind === 'series') {
        setSelectedId(firstNode.representative.id);
        setEditScope('series');
      } else if (firstNode?.kind === 'single') {
        setSelectedId(firstNode.item.id);
        setEditScope('episode');
      } else {
        setSelectedId(catalog[0].id);
        setEditScope(isSeriesForMediaEdit(catalog[0]) ? 'series' : 'episode');
      }
    }
  }, [catalog, selectedId, fullMediaEditTree]);

  const selectedMedia = useMemo(
    () => catalog.find((m) => m.id === selectedId) || null,
    [catalog, selectedId]
  );

  const activeSeriesNode = useMemo<MediaEditSeriesNode | null>(() => {
    if (!selectedMedia || !isSeriesForMediaEdit(selectedMedia)) return null;
    return (
      fullMediaEditTree.find(
        (node): node is MediaEditSeriesNode =>
          node.kind === 'series' && node.episodes.some((ep) => ep.id === selectedMedia.id)
      ) || null
    );
  }, [fullMediaEditTree, selectedMedia]);

  const isEditingSeriesFolder = Boolean(activeSeriesNode && editScope === 'series');

  // Sync form when switching media or when catalog refreshes (if not currently dirty)
  useEffect(() => {
    if (!selectedMedia) return;
    const selectionChanged = prevSelectedIdRef.current !== selectedMedia.id;
    if (!selectionChanged && isDirtyRef.current) return;

    prevSelectedIdRef.current = selectedMedia.id;
    const nextDraft = extractDraft(selectedMedia);
    if (activeSeriesNode && editScopeRef.current === 'series') {
      nextDraft.seriesName = nextDraft.seriesName || activeSeriesNode.seriesName;
      nextDraft.posterUrl = nextDraft.posterUrl || activeSeriesNode.posterUrl;
      nextDraft.backdropUrl = nextDraft.backdropUrl || activeSeriesNode.backdropUrl;
    }
    setDraft(nextDraft);
    draftRef.current = nextDraft;
    savedSnapshotRef.current = nextDraft;
    isDirtyRef.current = false;

    const diskName = getBasenameFromPath(selectedMedia.sourcePath || selectedMedia.filename);
    setFilename(diskName || selectedMedia.filename);
    setLastSavedFilename(diskName || selectedMedia.filename);

    if (selectionChanged) {
      setSaveStatus('idle');
      setSaveMessage('');
      setDeleteConfirmOpen(false);
      setLookupOpen(false);
      setLookupQuery(selectedMedia.seriesName || selectedMedia.title);
      setCandidates([]);
      setLookupSearched(false);
    }
  }, [selectedMedia, activeSeriesNode]);

  const applyServerUpdatedItems = useCallback(
    (primary: MediaItem, updatedItems?: MediaItem[]) => {
      const list = updatedItems && updatedItems.length > 0 ? updatedItems : [primary];
      onMediaUpdated(list.length === 1 ? list[0] : list);
    },
    [onMediaUpdated]
  );

  const persistDraftForId = useCallback(
    async (targetId: string, fields: DraftFields, diskFilenameOverride?: string) => {
      const targetItem = catalog.find((m) => m.id === targetId);
      if (!targetItem) return;

      const applySeries =
        editScopeRef.current === 'series' && isSeriesForMediaEdit(targetItem);

      const trimmedTitle = fields.title.trim() || targetItem.title;
      const parsedYear = Number(fields.year);
      const validYear =
        Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100
          ? Math.round(parsedYear)
          : targetItem.year;

      const parsedSeason = Number(fields.seasonNumber);
      const parsedEpisode = Number(fields.episodeNumber);

      const payload: Record<string, unknown> = {
        title: applySeries ? targetItem.title : trimmedTitle,
        description: fields.description.trim(),
        year: validYear,
        posterUrl: fields.posterUrl.trim(),
        backdropUrl: fields.backdropUrl.trim(),
        seriesName:
          fields.category === 'Séries' || fields.category === 'Animation'
            ? fields.seriesName.trim()
            : '',
        collectionName: fields.collectionName.trim(),
        applyToSeries: applySeries,
      };
      if (!isHostFolderItem(targetItem)) {
        payload.category = fields.category;
        payload.genre = fields.genre.trim();
      }

      if (!applySeries) {
        if (fields.seasonNumber.trim() === '') {
          payload.seasonNumber = null;
        } else if (Number.isFinite(parsedSeason) && parsedSeason > 0) {
          payload.seasonNumber = Math.round(parsedSeason);
        }
        if (fields.episodeNumber.trim() === '') {
          payload.episodeNumber = null;
        } else if (Number.isFinite(parsedEpisode) && parsedEpisode > 0) {
          payload.episodeNumber = Math.round(parsedEpisode);
        }
      }

      if (
        !applySeries &&
        diskFilenameOverride !== undefined &&
        diskFilenameOverride.trim() &&
        !targetItem.isSample &&
        targetItem.originType !== 'url'
      ) {
        payload.filename = diskFilenameOverride.trim();
      }

      const seq = ++saveSeqRef.current;
      setSaveStatus('saving');
      setSaveMessage('');

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch(`/api/media/${encodeURIComponent(targetId)}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as {
          item?: MediaItem;
          updatedItems?: MediaItem[];
          sourceUpdated?: boolean;
          sourceQueued?: boolean;
          moved?: boolean;
          error?: string;
        };

        if (!res.ok || !data.item) {
          if (seq === saveSeqRef.current) {
            setSaveStatus('error');
            setSaveMessage(data.error || 'Échec de la sauvegarde automatique.');
          }
          return;
        }

        const updated = data.item;
        applyServerUpdatedItems(updated, data.updatedItems);

        if (selectedIdRef.current === targetId && seq === saveSeqRef.current) {
          const updatedDraft = extractDraft(updated);
          savedSnapshotRef.current = updatedDraft;
          const noNewerTyping = draftsEqual(draftRef.current, fields);
          if (noNewerTyping) {
            isDirtyRef.current = false;
            setSaveStatus('saved');
          }
          const updatedBasename = getBasenameFromPath(updated.sourcePath || updated.filename);
          setFilename(updatedBasename || updated.filename);
          setLastSavedFilename(updatedBasename || updated.filename);
          setSaveMessage(
            data.sourceUpdated
              ? data.moved
                ? 'Catalogue et fichier source mis à jour (fichier renommé et métadonnées enregistrées).'
                : 'Catalogue et métadonnées enregistrés dans le fichier média original.'
              : data.sourceQueued
                ? applySeries
                  ? data.moved
                    ? `Dossier série et fichiers sources renommés (${data.updatedItems?.length || 1} épisode(s)) — écriture des métadonnées en arrière-plan.`
                    : `Dossier série enregistré (${data.updatedItems?.length || 1} épisode(s)) — écriture des fichiers en arrière-plan.`
                  : data.moved
                    ? 'Catalogue et fichier source renommé enregistrés — écriture des métadonnées en arrière-plan.'
                    : 'Catalogue enregistré — mise à jour du fichier source en arrière-plan.'
                : applySeries
                  ? data.moved
                    ? `Dossier série et fichiers renommés (${data.updatedItems?.length || 1} épisode(s) synchronisé(s)).`
                    : `Dossier série mis à jour (${data.updatedItems?.length || 1} épisode(s) synchronisé(s)).`
                  : data.moved
                    ? 'Catalogue mis à jour et fichier source renommé sur le disque.'
                    : 'Enregistré automatiquement dans le catalogue.'
          );
        }
      } catch {
        if (seq === saveSeqRef.current) {
          setSaveStatus('error');
          setSaveMessage('Erreur réseau lors de la sauvegarde automatique.');
        }
      }
    },
    [authToken, catalog, applyServerUpdatedItems]
  );

  const flushAutoSave = useCallback(
    async (explicitFilename?: string) => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      const targetId = selectedIdRef.current;
      if (!targetId) return;
      const snapshot = savedSnapshotRef.current;
      const currentDraft = draftRef.current;
      const hasDraftChanges = !snapshot || !draftsEqual(currentDraft, snapshot);
      const hasFilenameChange =
        editScopeRef.current !== 'series' &&
        explicitFilename !== undefined &&
        explicitFilename.trim() !== '' &&
        explicitFilename.trim() !== lastSavedFilename;

      if (!hasDraftChanges && !hasFilenameChange) {
        isDirtyRef.current = false;
        return;
      }
      await persistDraftForId(
        targetId,
        currentDraft,
        hasFilenameChange ? explicitFilename : undefined
      );
    },
    [lastSavedFilename, persistDraftForId]
  );

  flushAutoSaveRef.current = flushAutoSave;

  // Persist pending edits before leaving the editor.
  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
      if (isDirtyRef.current) void flushAutoSaveRef.current();
    };
  }, []);

  const updateDraftField = <K extends keyof DraftFields>(field: K, value: DraftFields[K]) => {
    isDirtyRef.current = true;
    const nextDraft = { ...draftRef.current, [field]: value };
    draftRef.current = nextDraft;
    setDraft(nextDraft);
    setSaveStatus('pending');

    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void flushAutoSave();
    }, 550);
  };

  const handleSelectSeriesFolder = async (node: MediaEditSeriesNode) => {
    if (isDirtyRef.current) {
      await flushAutoSave();
    }
    setExpandedSeriesKeys((prev) => {
      const next = new Set(prev);
      next.add(node.seriesKey);
      return next;
    });
    setEditScope('series');
    editScopeRef.current = 'series';
    setSelectedId(node.representative.id);
    if (node.representative.id === selectedId) {
      const nextDraft = extractDraft(node.representative);
      nextDraft.seriesName = nextDraft.seriesName || node.seriesName;
      nextDraft.posterUrl = nextDraft.posterUrl || node.posterUrl;
      nextDraft.backdropUrl = nextDraft.backdropUrl || node.backdropUrl;
      setDraft(nextDraft);
      draftRef.current = nextDraft;
      savedSnapshotRef.current = nextDraft;
      isDirtyRef.current = false;
      setLookupQuery(node.seriesName);
    }
  };

  const handleSelectMedia = async (
    nextId: string,
    targetScope: 'series' | 'episode' = 'episode'
  ) => {
    if (nextId === selectedId && editScope === targetScope) return;
    if (isDirtyRef.current) {
      await flushAutoSave();
    }
    setEditScope(targetScope);
    editScopeRef.current = targetScope;
    setSelectedId(nextId);
  };

  const toggleSeriesExpanded = (seriesKey: string) => {
    setExpandedSeriesKeys((prev) => {
      const next = new Set(prev);
      if (next.has(seriesKey)) next.delete(seriesKey);
      else next.add(seriesKey);
      return next;
    });
  };

  const toggleSeasonExpanded = (seasonKey: string) => {
    setExpandedSeasonKeys((prev) => {
      const next = new Set(prev);
      if (next.has(seasonKey)) next.delete(seasonKey);
      else next.add(seasonKey);
      return next;
    });
  };

  const handleCoverUpload = async (rawFile: File | null) => {
    if (!rawFile || !selectedMedia) return;
    const file = normalizeImageFileForUpload(rawFile, 'pasted-cover');
    setUploadingCover(true);
    setSaveMessage('');
    try {
      const applySeries = isEditingSeriesFolder;
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Cover-Filename': encodeURIComponent(file.name),
      };
      if (file.type) headers['X-Cover-Content-Type'] = file.type;
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const qs = applySeries ? '?applyToSeries=1' : '';
      const res = await fetch(`/api/media/${encodeURIComponent(selectedMedia.id)}/cover${qs}`, {
        method: 'POST',
        headers,
        body: file,
      });
      const data = (await res.json()) as {
        item?: MediaItem;
        updatedItems?: MediaItem[];
        sourceUpdated?: boolean;
        sourceQueued?: boolean;
        error?: string;
      };
      if (!res.ok || !data.item) {
        setSaveStatus('error');
        setSaveMessage(data.error || 'Échec de l’import du cover art.');
        return;
      }
      const nextPoster = data.item.posterUrl;
      const nextDraft = { ...draftRef.current, posterUrl: nextPoster };
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      if (savedSnapshotRef.current) {
        savedSnapshotRef.current = { ...savedSnapshotRef.current, posterUrl: nextPoster };
      }
      applyServerUpdatedItems(data.item, data.updatedItems);
      setSaveStatus('saved');
      setSaveMessage(
        data.sourceUpdated
          ? applySeries
            ? `Pochette intégrée aux fichiers sources de la série (${data.updatedItems?.length || 1} épisode(s)).`
            : 'Pochette intégrée au fichier média original.'
          : data.sourceQueued
            ? applySeries
              ? `Cover art enregistré — intégration aux ${data.updatedItems?.length || 1} épisode(s) en arrière-plan.`
              : 'Cover art enregistré — intégration au fichier source en arrière-plan.'
            : 'Cover art enregistré dans le catalogue.'
      );
    } catch {
      setSaveStatus('error');
      setSaveMessage('Erreur réseau lors de l’envoi du cover art.');
    } finally {
      setUploadingCover(false);
    }
  };

  const applyPastedImageUrl = (target: 'cover' | 'backdrop', rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (trimmed.startsWith('data:image/')) {
      const converted = dataUrlToImageFile(
        trimmed,
        target === 'cover' ? 'pasted-cover' : 'pasted-backdrop'
      );
      if (converted) {
        if (target === 'cover') void handleCoverUpload(converted);
        else void handleBackdropUpload(converted);
        return true;
      }
    }
    const parsedUrl = parseImageUrlCandidate(trimmed);
    if (!parsedUrl) return false;
    updateDraftField(target === 'cover' ? 'posterUrl' : 'backdropUrl', parsedUrl);
    void flushAutoSave();
    return true;
  };

  const handleArtworkPasteClick = async (target: 'cover' | 'backdrop') => {
    setSaveMessage('');
    const result = await readImageOrUrlFromNavigatorClipboard(
      target === 'cover' ? 'pasted-cover' : 'pasted-backdrop'
    );
    if (result.kind === 'file') {
      if (target === 'cover') void handleCoverUpload(result.file);
      else void handleBackdropUpload(result.file);
      return;
    }
    if (result.kind === 'url') {
      applyPastedImageUrl(target, result.url);
      return;
    }
    setSaveStatus('error');
    setSaveMessage(
      result.reason === 'permission' || result.reason === 'unsupported'
        ? 'Lecture directe du presse-papiers bloquée. Faites clic droit → Coller (ou Ctrl+V) dans la zone d’aperçu ou le champ URL.'
        : 'Aucune image ou lien d’image trouvé dans le presse-papiers.'
    );
  };

  const handleArtworkPasteEvent = (
    target: 'cover' | 'backdrop',
    event: ReactClipboardEvent<HTMLElement>,
    allowDefaultTextInInput = false
  ) => {
    const result = extractImageFromDataTransfer(
      event.clipboardData,
      target === 'cover' ? 'pasted-cover' : 'pasted-backdrop'
    );
    if (result.kind === 'file') {
      event.preventDefault();
      if (target === 'cover') void handleCoverUpload(result.file);
      else void handleBackdropUpload(result.file);
      return;
    }
    if (result.kind === 'url') {
      event.preventDefault();
      applyPastedImageUrl(target, result.url);
      return;
    }
    if (!allowDefaultTextInInput) {
      setSaveStatus('error');
      setSaveMessage('Aucune image ou lien valide détecté dans le collage.');
    }
  };

  const handleArtworkDrop = (
    target: 'cover' | 'backdrop',
    event: ReactDragEvent<HTMLElement>
  ) => {
    event.preventDefault();
    if (target === 'cover') setCoverDragOver(false);
    else setBackdropDragOver(false);
    const result = extractImageFromDataTransfer(
      event.dataTransfer,
      target === 'cover' ? 'dropped-cover' : 'dropped-backdrop'
    );
    if (result.kind === 'file') {
      if (target === 'cover') void handleCoverUpload(result.file);
      else void handleBackdropUpload(result.file);
      return;
    }
    if (result.kind === 'url') {
      applyPastedImageUrl(target, result.url);
      return;
    }
    setSaveStatus('error');
    setSaveMessage('Déposez une image (JPEG, PNG, WebP, GIF, AVIF...) ou un lien d’image.');
  };

  const handleBackdropUpload = async (rawFile: File | null) => {
    if (!rawFile || !selectedMedia) return;
    const file = normalizeImageFileForUpload(rawFile, 'pasted-backdrop');
    setUploadingBackdrop(true);
    setSaveMessage('');
    try {
      const applySeries = isEditingSeriesFolder;
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Backdrop-Filename': encodeURIComponent(file.name),
      };
      if (file.type) headers['X-Backdrop-Content-Type'] = file.type;
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const qs = applySeries ? '?applyToSeries=1' : '';
      const res = await fetch(
        `/api/media/${encodeURIComponent(selectedMedia.id)}/backdrop${qs}`,
        {
          method: 'POST',
          headers,
          body: file,
        }
      );
      const data = (await res.json()) as {
        item?: MediaItem;
        updatedItems?: MediaItem[];
        error?: string;
      };
      if (!res.ok || !data.item) {
        setSaveStatus('error');
        setSaveMessage(data.error || 'Échec de l’import de la bannière.');
        return;
      }
      const nextBackdrop = data.item.backdropUrl || '';
      const nextDraft = { ...draftRef.current, backdropUrl: nextBackdrop };
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      if (savedSnapshotRef.current) {
        savedSnapshotRef.current = { ...savedSnapshotRef.current, backdropUrl: nextBackdrop };
      }
      applyServerUpdatedItems(data.item, data.updatedItems);
      setSaveStatus('saved');
      setSaveMessage(
        applySeries
          ? `Bannière appliquée au dossier série (${data.updatedItems?.length || 1} épisode(s)).`
          : 'Bannière enregistrée dans le catalogue.'
      );
    } catch {
      setSaveStatus('error');
      setSaveMessage('Erreur réseau lors de l’envoi de la bannière.');
    } finally {
      setUploadingBackdrop(false);
    }
  };

  const handleLookupMetadata = async () => {
    const q =
      lookupQuery.trim() ||
      (isEditingSeriesFolder ? draft.seriesName.trim() : '') ||
      draft.title.trim();
    if (!q) return;
    setLookupBusy(true);
    setLookupSearched(true);
    setSaveMessage('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const params = new URLSearchParams({
        q,
        category: draft.category,
        year: draft.year || '',
        source: lookupSource,
      });
      const res = await fetch(`/api/metadata/search?${params.toString()}`, { headers });
      const data = (await res.json()) as {
        results?: MetadataCandidate[];
        candidates?: MetadataCandidate[];
        error?: string;
      };
      if (!res.ok) {
        setSaveStatus('error');
        setSaveMessage(data.error || 'Recherche TMDB / IMDb / iTunes indisponible.');
        setCandidates([]);
        return;
      }
      setCandidates(data.results || data.candidates || []);
    } catch {
      setSaveStatus('error');
      setSaveMessage('Impossible de contacter les bases TMDB / IMDb / iTunes / TVMaze.');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleApplyCandidate = async (candidate: MetadataCandidate) => {
    if (!selectedMedia) return;
    setApplyingCandidateId(candidate.id);
    setSaveMessage('');
    try {
      const applySeries = isEditingSeriesFolder;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/media/${encodeURIComponent(selectedMedia.id)}/enrich`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          candidate,
          preserveTitle: applySeries,
          applyToSeries: applySeries,
        }),
      });
      const data = (await res.json()) as {
        item?: MediaItem;
        updatedItems?: MediaItem[];
        sourceUpdated?: boolean;
        sourceQueued?: boolean;
        error?: string;
      };
      if (!res.ok || !data.item) {
        setSaveStatus('error');
        setSaveMessage(data.error || 'Impossible d’appliquer cette fiche.');
        return;
      }
      const nextDraft = extractDraft(data.item);
      draftRef.current = nextDraft;
      savedSnapshotRef.current = nextDraft;
      isDirtyRef.current = false;
      setDraft(nextDraft);
      applyServerUpdatedItems(data.item, data.updatedItems);
      setSaveStatus('saved');
      setSaveMessage(
        data.sourceUpdated
          ? applySeries
            ? `Fiche et pochette intégrées aux fichiers sources de la série (${data.updatedItems?.length || 1} épisode(s)).`
            : `Fiche et pochette intégrées au fichier média original depuis ${candidate.source}.`
          : data.sourceQueued
            ? applySeries
              ? `Fiche appliquée (${data.updatedItems?.length || 1} épisode(s)) — écriture des fichiers en arrière-plan.`
              : `Fiche appliquée depuis ${candidate.source} — écriture du fichier source en arrière-plan.`
            : `Fiche appliquée depuis ${candidate.source} sur la source Windows.`
      );
    } catch {
      setSaveStatus('error');
      setSaveMessage('Erreur réseau lors de l’application de la fiche.');
    } finally {
      setApplyingCandidateId(null);
    }
  };

  const handleDeleteSelectedMedia = async (deleteDiskFile: boolean) => {
    if (!selectedMedia || selectedMedia.isSample) return;
    setDeletingMedia(true);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const qs = deleteDiskFile ? '?deleteFile=1' : '';
      const res = await fetch(`/api/media/${encodeURIComponent(selectedMedia.id)}${qs}`, {
        method: 'DELETE',
        headers,
      });
      const data = (await res.json()) as { deletedId?: string; error?: string };
      if (!res.ok || !data.deletedId) {
        setSaveStatus('error');
        setSaveMessage(data.error || 'Suppression impossible.');
        return;
      }
      setDeleteConfirmOpen(false);
      onMediaDeleted?.(data.deletedId);
      await onMediaIndexed();
    } catch {
      setSaveStatus('error');
      setSaveMessage('Erreur réseau lors de la suppression.');
    } finally {
      setDeletingMedia(false);
    }
  };

  const isLocalEditableFile = Boolean(
    selectedMedia && !selectedMedia.isSample && selectedMedia.originType !== 'url'
  );

  return (
    <div className="space-y-6">
      {/* Compact Windows Libraries Bar (No 'Sélecteur de dossiers — Serveur Hôte Windows', no duplicate 'Synchroniser tout' button) */}
      <section className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-base sm:text-lg font-semibold text-[#F4F5F7]">
              Bibliothèques Windows
            </h2>
            <p className="text-xs text-[#9AA3B2]">
              Vos dossiers locaux indexés directement sans déplacer ni dupliquer les originaux.
              Les métadonnées des fichiers audio ne sont jamais enrichies automatiquement ; vous
              pouvez les modifier ici.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAddDrawerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
              <span>Ajouter une bibliothèque</span>
            </button>

            <button
              type="button"
              disabled={enrichingArtwork || refreshingAllMetadata}
              onClick={() => void handleAutoEnrichArtwork(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
            >
              <Sparkles className={`w-3.5 h-3.5 ${enrichingArtwork ? 'animate-pulse' : ''}`} />
              <span>{enrichingArtwork ? 'Recherche...' : 'Auto-Covers & Infos'}</span>
            </button>

            <button
              type="button"
              disabled={enrichingArtwork || refreshingAllMetadata}
              onClick={() => void handleAutoEnrichArtwork(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#171C28] border border-[#FB923C]/35 text-xs font-medium text-[#FB923C] hover:border-[#FB923C] hover:bg-[#FB923C]/10 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshingAllMetadata ? 'animate-spin' : ''}`}
              />
              <span>
                {refreshingAllMetadata
                  ? 'Mise à jour...'
                  : 'Tout actualiser (Bases gratuites / TMDB)'}
              </span>
            </button>
          </div>
        </div>

        {addDrawerOpen && (
          <div className="p-4 rounded-xl bg-[#090B10] border border-white/10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#F4F5F7]">
                Ajouter un dossier Windows / Hôte
              </p>
              <button
                type="button"
                onClick={() => browseHostDirectory()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
              >
                <Folder className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>Parcourir l’hôte</span>
              </button>
            </div>

            {browserOpen && (
              <div className="p-3 rounded-xl bg-[#11151E] border border-white/10 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <code className="text-xs font-mono text-[#FDBA74] truncate">
                    {browseDir || 'Ce PC'}
                  </code>
                  <div className="flex items-center gap-2 shrink-0">
                    {parentDir && (
                      <button
                        type="button"
                        onClick={() => browseHostDirectory(parentDir)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#171C28] text-xs text-[#F4F5F7] cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                        <span>Parent</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!browseDir}
                      onClick={() => {
                        setPathInput(browseDir);
                        setLabelInput(
                          browseDir.split(/[\\/]/).filter(Boolean).pop() || 'Bibliothèque'
                        );
                        setBrowserOpen(false);
                      }}
                      className="px-3 py-1 rounded playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                    >
                      Choisir ce dossier
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 max-h-40 overflow-y-auto playon-scroll">
                  {dirEntries.map((entry) => (
                    <button
                      key={entry.path}
                      type="button"
                      onClick={() => browseHostDirectory(entry.path)}
                      className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#090B10] hover:bg-[#171C28] text-left text-xs text-[#D1D5DB] truncate cursor-pointer"
                    >
                      <Folder className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                      <span className="truncate">{entry.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleAddFolder} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5 space-y-1">
                <label htmlFor="lib-win-path" className="block text-xs text-[#9AA3B2]">
                  Chemin du dossier
                </label>
                <input
                  id="lib-win-path"
                  type="text"
                  required
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  placeholder="Ex. D:\Films ou C:\Users\Nom\Videos"
                  className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <div className="md:col-span-3 space-y-1">
                <label htmlFor="lib-win-label" className="block text-xs text-[#9AA3B2]">
                  Libellé
                </label>
                <input
                  id="lib-win-label"
                  type="text"
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  placeholder="Ex. Films 4K"
                  className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <div className="md:col-span-2 space-y-1">
                <label htmlFor="lib-win-cat" className="block text-xs text-[#9AA3B2]">
                  Catégorie
                </label>
                <select
                  id="lib-win-cat"
                  value={defaultCat}
                  onChange={(e) => setDefaultCat(e.target.value as MediaCategory)}
                  className="w-full px-2.5 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={addingFolder}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{addingFolder ? 'Ajout...' : 'Ajouter'}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {bgSyncStatus.running && (
          <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#090B10] border border-[#FB923C]/30 text-xs text-[#FDBA74]">
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>
              Enrichissement en arrière-plan :{' '}
              <strong className="tabular-nums">{bgSyncStatus.pendingCount}</strong> média(s) restant(s)...
            </span>
          </div>
        )}

        {folderFeedback && <p className="text-xs text-[#22C55E]">{folderFeedback}</p>}
        {folderError && <p className="text-xs text-[#EF4444]">{folderError}</p>}

        {folders.length === 0 ? (
          <div className="px-4 py-5 rounded-xl bg-[#090B10]/50 border border-white/[0.06] text-center text-xs text-[#9AA3B2]">
            Aucune bibliothèque configurée. Cliquez sur « Ajouter une bibliothèque » pour indexer un dossier Windows.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl overflow-hidden">
            {folders.map((folder) => {
              const isEditing = editingFolderId === folder.id;
              return (
                <div key={folder.id} className="px-4 py-3 bg-[#090B10]/60 space-y-2.5">
                  {isEditing ? (
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                      <div className="md:col-span-4 space-y-1">
                        <label className="block text-[11px] text-[#9AA3B2]">Chemin</label>
                        <input
                          name="folder-edit-path"
                          type="text"
                          value={editPath}
                          onChange={(e) => setEditPath(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>
                      <div className="md:col-span-3 space-y-1">
                        <label className="block text-[11px] text-[#9AA3B2]">Libellé</label>
                        <input
                          name="folder-edit-label"
                          type="text"
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>
                      <div className="md:col-span-2 space-y-1">
                        <label className="block text-[11px] text-[#9AA3B2]">Catégorie</label>
                        <select
                          name="folder-edit-category"
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as MediaCategory)}
                          className="w-full px-2 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                        >
                          {CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="md:col-span-3 flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={savingFolderEdit}
                          onClick={() => handleSaveEditFolder(folder.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Valider</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingFolderId(null)}
                          aria-label="Annuler la modification"
                          className="p-1.5 rounded-lg bg-[#171C28] text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-medium text-[#F4F5F7] truncate">
                          {folder.label}
                        </p>
                        <p className="text-xs font-mono text-[#9AA3B2] truncate">
                          {folder.path} · {folder.defaultCategory} ·{' '}
                          <span
                            className={folder.existsOnHost ? 'text-[#22C55E]' : 'text-[#FDBA74]'}
                          >
                            {folder.existsOnHost ? 'Actif' : 'Chemin non trouvé'}
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyFolderId === folder.id}
                          onClick={() => handleScanFolder(folder)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              busyFolderId === folder.id ? 'animate-spin' : ''
                            }`}
                          />
                          <span>Scanner</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingFolderId(folder.id);
                            setEditLabel(folder.label);
                            setEditPath(folder.path);
                            setEditCategory(folder.defaultCategory);
                          }}
                          aria-label={`Modifier ${folder.label}`}
                          className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFolder(folder.id)}
                          aria-label={`Retirer ${folder.label}`}
                          className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Media Edit Section (Direct Windows Source Edit + Auto-Save, Zero Duplicates) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left List */}
        <aside className="lg:col-span-4 bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#F4F5F7]">Media Edit</h2>
          </div>

          <div className="space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-[#9AA3B2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                name="media-edit-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher titre, série, année..."
                aria-label="Rechercher un média à éditer"
                className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]"
              />
            </div>

            <select
              name="media-edit-category-filter"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | MediaCategory)}
              aria-label="Filtrer par catégorie dans Media Edit"
              className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
            >
              <option value="all">Toutes les catégories</option>
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {filteredCatalog.length === 0 ? (
            <div className="py-10 px-4 text-center border border-white/[0.06] rounded-xl bg-[#090B10]/60 space-y-1.5">
              <p className="text-sm font-medium text-[#F4F5F7]">Aucun média trouvé</p>
              <p className="text-xs text-[#9AA3B2]">
                Ajoutez une bibliothèque Windows ci-dessus ou importez un fichier.
              </p>
            </div>
          ) : (
            <div
              ref={treeContainerRef}
              className="max-h-[640px] overflow-y-auto playon-scroll divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl bg-[#090B10]/50"
            >
              {mediaEditTree.slice(0, visibleTreeLimit).map((node) => {
                if (node.kind === 'single') {
                  const item = node.item;
                  const active = item.id === selectedId;
                  const coverSrc = item.posterUrl || item.backdropUrl;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void handleSelectMedia(item.id, 'episode')}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#171C28] text-[#F4F5F7]'
                          : 'hover:bg-[#171C28]/50 text-[#D1D5DB]'
                      }`}
                    >
                      <div className="w-15 aspect-[2/3] rounded-md bg-[#11151E] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                        {coverSrc ? (
                          <img
                            src={getFastCoverUrl(coverSrc, 'thumb')}
                            alt={item.title}
                            width={60}
                            height={90}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        ) : item.mediaKind === 'audio' ? (
                          <Music className="w-4 h-4 text-[#FB923C]" />
                        ) : (
                          <Film className="w-4 h-4 text-[#9AA3B2]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p
                          className={`text-xs font-semibold truncate ${
                            active ? 'text-[#FDBA74]' : 'text-[#F4F5F7]'
                          }`}
                        >
                          {item.title}
                        </p>
                        <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">
                          {[
                            item.category,
                            getMediaGenre(item) || '',
                            item.year ? String(item.year) : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        <p className="text-[11px] font-mono text-[#6B7280] truncate">
                          {getBasenameFromPath(item.filename) || item.filename}
                        </p>
                      </div>
                    </button>
                  );
                }

                // Series Folder Node (Dossier Série avec cover art -> Saisons -> Épisodes)
                const isSearching = searchQuery.trim().length > 0;
                const isSeriesExpanded = isSearching || expandedSeriesKeys.has(node.seriesKey);
                const isSeriesActive =
                  activeSeriesNode?.seriesKey === node.seriesKey && editScope === 'series';
                const hasSelectedEpisode = node.episodes.some((ep) => ep.id === selectedId);

                return (
                  <div key={`series:${node.seriesKey}`} className="bg-[#090B10]/40">
                    <div
                      className={`flex items-center gap-2 px-2.5 py-2.5 transition-colors ${
                        isSeriesActive
                          ? 'bg-[#171C28] text-[#F4F5F7] border-l-2 border-[#FB923C]'
                          : hasSelectedEpisode
                            ? 'bg-[#171C28]/45 text-[#F4F5F7]'
                            : 'hover:bg-[#171C28]/50 text-[#D1D5DB]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSeriesExpanded(node.seriesKey)}
                        aria-label={
                          isSeriesExpanded
                            ? `Replier la série ${node.seriesName}`
                            : `Déplier la série ${node.seriesName}`
                        }
                        className="p-1 rounded-md text-[#9AA3B2] hover:text-[#FDBA74] hover:bg-white/[0.06] cursor-pointer shrink-0"
                      >
                        {isSeriesExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleSelectSeriesFolder(node)}
                        className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <div className="relative w-[66px] aspect-[2/3] rounded-md bg-[#11151E] border border-white/15 overflow-hidden shrink-0 flex items-center justify-center">
                          {node.posterUrl ? (
                            <img
                              src={getFastCoverUrl(node.posterUrl, 'thumb')}
                              alt={node.seriesName}
                              width={66}
                              height={99}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Tv className="w-4 h-4 text-[#FB923C]" />
                          )}
                          <span
                            className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded bg-[#090B10]/85 border border-white/15 flex items-center justify-center"
                            title="Dossier Série"
                          >
                            {isSeriesExpanded ? (
                              <FolderOpen className="w-2.5 h-2.5 text-[#FB923C]" />
                            ) : (
                              <Folder className="w-2.5 h-2.5 text-[#FB923C]" />
                            )}
                          </span>
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <p
                              className={`text-xs font-semibold truncate ${
                                isSeriesActive ? 'text-[#FDBA74]' : 'text-[#F4F5F7]'
                              }`}
                            >
                              {node.seriesName}
                            </p>
                          </div>
                          <p className="text-[11px] text-[#FB923C] font-medium tabular-nums truncate">
                            Dossier Série · {node.seasons.length} saison
                            {node.seasons.length > 1 ? 's' : ''} · {node.episodes.length} ép.
                          </p>
                          <p className="text-[10px] text-[#9AA3B2] truncate">
                            {[
                              node.category,
                              getMediaGenre(node.representative) || '',
                              node.representative.year ? String(node.representative.year) : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </button>
                    </div>

                    {isSeriesExpanded && (
                      <div className="pl-5 pr-2 pb-2 pt-1 space-y-1.5 border-t border-white/[0.04] bg-[#07090E]/80">
                        {node.seasons.map((season) => {
                          const seasonDomKey = `${node.seriesKey}::S${season.seasonNumber}`;
                          const isSeasonExpanded =
                            isSearching || expandedSeasonKeys.has(seasonDomKey);
                          return (
                            <div
                              key={seasonDomKey}
                              className="rounded-lg border border-white/[0.06] bg-[#0C1018]/90 overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() => toggleSeasonExpanded(seasonDomKey)}
                                className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left hover:bg-white/[0.04] cursor-pointer"
                              >
                                {isSeasonExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-[#9AA3B2] shrink-0" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-[#9AA3B2] shrink-0" />
                                )}
                                <div className="w-9 aspect-[2/3] rounded bg-[#11151E] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                                  {season.posterUrl ? (
                                    <img
                                      src={getFastCoverUrl(season.posterUrl, 'thumb')}
                                      alt={season.label}
                                      width={36}
                                      height={54}
                                      referrerPolicy="no-referrer"
                                      loading="lazy"
                                      decoding="async"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <Layers className="w-3 h-3 text-[#FB923C]" />
                                  )}
                                </div>
                                <span className="text-xs font-medium text-[#E5E7EB] flex-1 truncate">
                                  {season.label}
                                </span>
                                <span className="text-[10px] font-mono tabular-nums text-[#9AA3B2]">
                                  {season.episodes.length} ép.
                                </span>
                              </button>

                              {isSeasonExpanded && (
                                <div className="divide-y divide-white/[0.04] border-t border-white/[0.05] bg-[#090B10]/70">
                                  {season.episodes.map((ep) => {
                                    const epActive =
                                      ep.id === selectedId && editScope === 'episode';
                                    const epCode =
                                      ep.seasonNumber || ep.episodeNumber
                                        ? `S${String(ep.seasonNumber || season.seasonNumber).padStart(2, '0')}E${String(ep.episodeNumber || 0).padStart(2, '0')}`
                                        : 'Ép.';
                                    const epThumb = ep.posterUrl || ep.backdropUrl;
                                    return (
                                      <button
                                        key={ep.id}
                                        type="button"
                                        onClick={() => void handleSelectMedia(ep.id, 'episode')}
                                        className={`w-full flex items-center gap-2.5 pl-4 pr-2.5 py-2 text-left transition-colors cursor-pointer ${
                                          epActive
                                            ? 'bg-[#171C28] text-[#F4F5F7] border-l-2 border-[#FB923C]'
                                            : 'hover:bg-[#171C28]/50 text-[#D1D5DB]'
                                        }`}
                                      >
                                        <div className="w-[42px] aspect-[2/3] rounded bg-[#11151E] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                                          {epThumb ? (
                                            <img
                                              src={getFastCoverUrl(epThumb, 'thumb')}
                                              alt={ep.title}
                                              width={42}
                                              height={63}
                                              referrerPolicy="no-referrer"
                                              loading="lazy"
                                              decoding="async"
                                              className="w-full h-full object-cover"
                                            />
                                          ) : (
                                            <Film className="w-3 h-3 text-[#9AA3B2]" />
                                          )}
                                        </div>
                                        <div className="min-w-0 flex-1 space-y-0.5">
                                          <div className="flex items-center gap-1.5 min-w-0">
                                            <span className="px-1.5 py-0.5 rounded bg-[#FB923C]/15 text-[#FDBA74] font-mono text-[10px] shrink-0">
                                              {epCode}
                                            </span>
                                            <span
                                              className={`text-xs font-medium truncate ${
                                                epActive ? 'text-[#FDBA74]' : 'text-[#F4F5F7]'
                                              }`}
                                            >
                                              {ep.title}
                                            </span>
                                          </div>
                                          <p className="text-[10px] font-mono text-[#6B7280] truncate">
                                            {getBasenameFromPath(ep.filename) || ep.filename}
                                          </p>
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
              {mediaEditTree.length > visibleTreeLimit && (
                <div ref={treeSentinelRef} className="p-3 text-center">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleTreeLimit((prev) =>
                        Math.min(mediaEditTree.length, prev + TREE_PAGE_SIZE)
                      )
                    }
                    className="px-4 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C]/60 cursor-pointer"
                  >
                    Afficher plus ({mediaEditTree.length - visibleTreeLimit} restants)
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>

        {/* Right Editor */}
        <div className="lg:col-span-8 bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-6">
          {!selectedMedia ? (
            <div className="py-16 text-center space-y-2">
              <Film className="w-8 h-8 text-[#9AA3B2] mx-auto" />
              <p className="text-base font-semibold text-[#F4F5F7]">
                Sélectionnez un média à modifier
              </p>
              <p className="text-xs text-[#9AA3B2]">
                Modifiez le titre, le cover art, la description et l’année directement à la source Windows sans créer de doublon.
              </p>
            </div>
          ) : (
            <>
              {activeSeriesNode && (
                <div className="p-2 rounded-xl bg-[#090B10] border border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSelectSeriesFolder(activeSeriesNode)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        isEditingSeriesFolder
                          ? 'playon-btn-primary'
                          : 'bg-[#171C28] text-[#9AA3B2] hover:text-[#F4F5F7]'
                      }`}
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>
                        Dossier Série ({activeSeriesNode.seasons.length} S ·{' '}
                        {activeSeriesNode.episodes.length} ép.)
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSelectMedia(selectedMedia.id, 'episode')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        !isEditingSeriesFolder
                          ? 'playon-btn-primary'
                          : 'bg-[#171C28] text-[#9AA3B2] hover:text-[#F4F5F7]'
                      }`}
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>
                        Épisode{' '}
                        {selectedMedia.seasonNumber || selectedMedia.episodeNumber
                          ? `S${String(selectedMedia.seasonNumber || 1).padStart(2, '0')}E${String(selectedMedia.episodeNumber || 0).padStart(2, '0')}`
                          : 'sélectionné'}
                      </span>
                    </button>
                  </div>
                  <span className="text-[11px] text-[#9AA3B2] px-1">
                    {isEditingSeriesFolder
                      ? 'Le cover art et les infos seront appliqués à toute la série.'
                      : 'Modification ciblée sur cet épisode uniquement.'}
                  </span>
                </div>
              )}

              {/* Header + Live Auto-Save Status */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/[0.08]">
                <div className="space-y-1 min-w-0 flex-1">
                  <h3 className="text-lg font-semibold text-[#F4F5F7] truncate">
                    {isEditingSeriesFolder
                      ? `Dossier Série · ${draft.seriesName || activeSeriesNode?.seriesName || selectedMedia.title}`
                      : draft.title || selectedMedia.title}
                  </h3>
                  <p className="text-xs text-[#22C55E] flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isEditingSeriesFolder
                        ? `Synchronisation sur ${activeSeriesNode?.episodes.length || 1} épisode(s) · Aucun doublon`
                        : 'Modification directe sur le fichier d’origine · Sauvegarde automatique sans doublon'}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 text-xs">
                  {saveStatus === 'saving' || saveStatus === 'pending' ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#171C28] border border-[#FB923C]/35 text-[#FDBA74]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>
                        {saveStatus === 'saving' ? 'Enregistrement...' : 'Modification...'}
                      </span>
                    </span>
                  ) : saveStatus === 'saved' ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#4ADE80]">
                      <Check className="w-3.5 h-3.5" />
                      <span>Enregistré</span>
                    </span>
                  ) : saveStatus === 'error' ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 text-[#FCA5A5]">
                      <span>Erreur</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#090B10] border border-white/10 text-[#9AA3B2]">
                      <span>Auto-save actif</span>
                    </span>
                  )}
                </div>
              </div>

              {saveMessage && (
                <p
                  className={`px-3.5 py-2.5 rounded-xl border text-xs ${
                    saveStatus === 'error'
                      ? 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#FCA5A5]'
                      : 'bg-[#22C55E]/10 border-[#22C55E]/30 text-[#4ADE80]'
                  }`}
                >
                  {saveMessage}
                </p>
              )}

              {/* Cover Art & Bannière + Online Lookup */}
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Cover Art */}
                  <div
                    onPaste={(e) => handleArtworkPasteEvent('cover', e, true)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setCoverDragOver(true);
                    }}
                    onDragLeave={() => setCoverDragOver(false)}
                    onDrop={(e) => handleArtworkDrop('cover', e)}
                    className={`p-4 rounded-xl bg-[#090B10] border transition-colors space-y-3 ${
                      coverDragOver ? 'border-[#FB923C]' : 'border-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[#F4F5F7]">Cover Art (Affiche)</p>
                      <button
                        type="button"
                        onClick={() => setLookupOpen((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#FB923C] hover:text-[#FDBA74] cursor-pointer"
                      >
                        <Globe className="w-3 h-3" />
                        <span>{lookupOpen ? 'Masquer recherche' : 'Rechercher en ligne'}</span>
                      </button>
                    </div>
                    <div className="flex items-center gap-3.5">
                      <button
                        type="button"
                        onPaste={(e) => handleArtworkPasteEvent('cover', e)}
                        onClick={() => void handleArtworkPasteClick('cover')}
                        disabled={uploadingCover}
                        aria-label="Coller une image comme pochette"
                        title="Cliquez pour coller une image copiée (ou Ctrl+V / glisser-déposer)"
                        className="w-16 aspect-[2/3] rounded-lg bg-[#11151E] border border-white/10 hover:border-[#FB923C] overflow-hidden shrink-0 flex items-center justify-center cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#FB923C] disabled:opacity-60"
                      >
                        {draft.posterUrl ? (
                          <img
                            src={getFastCoverUrl(draft.posterUrl, 'thumb')}
                            alt={draft.title || selectedMedia.title}
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-[#6B7280]" />
                        )}
                      </button>
                      <div className="flex flex-col gap-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center justify-center min-h-[38px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer">
                            <input
                              name="media-edit-cover-file"
                              type="file"
                              accept="image/*"
                              className="sr-only"
                              onChange={(e) => {
                                void handleCoverUpload(e.target.files?.[0] || null);
                                e.target.value = '';
                              }}
                            />
                            {uploadingCover ? 'Envoi...' : 'Importer'}
                          </label>
                          <button
                            type="button"
                            disabled={uploadingCover}
                            onClick={() => void handleArtworkPasteClick('cover')}
                            title="Coller une image ou un lien depuis le presse-papiers sans télécharger"
                            className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
                          >
                            <ClipboardPaste className="w-3.5 h-3.5" />
                            <span>Coller</span>
                          </button>
                          {draft.posterUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                updateDraftField('posterUrl', '');
                                void flushAutoSave();
                              }}
                              className="inline-flex items-center gap-1 min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Retirer</span>
                            </button>
                          )}
                        </div>
                        <input
                          name="media-edit-poster-url"
                          type="text"
                          value={draft.posterUrl}
                          onChange={(e) => updateDraftField('posterUrl', e.target.value)}
                          onPaste={(e) => handleArtworkPasteEvent('cover', e, true)}
                          onBlur={() => void flushAutoSave()}
                          placeholder="URL du cover art ou clic droit → Coller..."
                          aria-label="URL du Cover Art"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-[11px] font-mono text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>
                    </div>
                    <p className="text-[10px] text-[#6B7280]">
                      Cliquez sur « Coller », faites clic droit → Coller ou glissez une image sans télécharger.
                    </p>
                  </div>

                  {/* Bannière 16:9 */}
                  <div
                    onPaste={(e) => handleArtworkPasteEvent('backdrop', e, true)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setBackdropDragOver(true);
                    }}
                    onDragLeave={() => setBackdropDragOver(false)}
                    onDrop={(e) => handleArtworkDrop('backdrop', e)}
                    className={`p-4 rounded-xl bg-[#090B10] border transition-colors space-y-3 ${
                      backdropDragOver ? 'border-[#FB923C]' : 'border-white/[0.06]'
                    }`}
                  >
                    <p className="text-xs font-semibold text-[#F4F5F7]">Bannière (16:9 · Optionnel)</p>
                    <div className="flex items-center gap-3.5">
                      <button
                        type="button"
                        onPaste={(e) => handleArtworkPasteEvent('backdrop', e)}
                        onClick={() => void handleArtworkPasteClick('backdrop')}
                        disabled={uploadingBackdrop}
                        aria-label="Coller une image comme bannière"
                        title="Cliquez pour coller une image copiée (ou Ctrl+V / glisser-déposer)"
                        className="w-24 aspect-video rounded-lg bg-[#11151E] border border-white/10 hover:border-[#FB923C] overflow-hidden shrink-0 flex items-center justify-center cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#FB923C] disabled:opacity-60"
                      >
                        {draft.backdropUrl || draft.posterUrl ? (
                          <img
                            src={getFastCoverUrl(draft.backdropUrl || draft.posterUrl, 'thumb')}
                            alt={draft.title || selectedMedia.title}
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-[#6B7280]" />
                        )}
                      </button>
                      <div className="flex flex-col gap-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center justify-center min-h-[38px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer">
                            <input
                              name="media-edit-backdrop-file"
                              type="file"
                              accept="image/*"
                              className="sr-only"
                              onChange={(e) => {
                                void handleBackdropUpload(e.target.files?.[0] || null);
                                e.target.value = '';
                              }}
                            />
                            {uploadingBackdrop ? 'Envoi...' : 'Importer'}
                          </label>
                          <button
                            type="button"
                            disabled={uploadingBackdrop}
                            onClick={() => void handleArtworkPasteClick('backdrop')}
                            title="Coller une image ou un lien depuis le presse-papiers sans télécharger"
                            className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
                          >
                            <ClipboardPaste className="w-3.5 h-3.5" />
                            <span>Coller</span>
                          </button>
                          {draft.backdropUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                updateDraftField('backdropUrl', '');
                                void flushAutoSave();
                              }}
                              className="inline-flex items-center gap-1 min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Retirer</span>
                            </button>
                          )}
                        </div>
                        <input
                          name="media-edit-backdrop-url"
                          type="text"
                          value={draft.backdropUrl}
                          onChange={(e) => updateDraftField('backdropUrl', e.target.value)}
                          onPaste={(e) => handleArtworkPasteEvent('backdrop', e, true)}
                          onBlur={() => void flushAutoSave()}
                          placeholder="URL de la bannière ou clic droit → Coller..."
                          aria-label="URL de la bannière"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-[11px] font-mono text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>
                    </div>
                    <p className="text-[10px] text-[#6B7280]">
                      Cliquez sur « Coller », faites clic droit → Coller ou glissez une image sans télécharger.
                    </p>
                  </div>
                </div>

                {lookupOpen && (
                  <div className="p-4 rounded-xl bg-[#090B10] border border-[#FB923C]/25 space-y-3">
                    <p className="text-xs font-medium text-[#F4F5F7] flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-[#FB923C]" />
                      <span>
                        Assistant Cover Art &amp; Infos (IMDb, TVMaze, iTunes, AniList, Deezer, Wikipedia)
                      </span>
                    </p>
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <input
                        name="media-edit-lookup-query"
                        type="text"
                        value={lookupQuery}
                        onChange={(e) => setLookupQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleLookupMetadata();
                          }
                        }}
                        placeholder="Titre à rechercher..."
                        className="flex-1 min-w-[170px] min-h-[40px] px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                      />
                      <select
                        name="media-edit-lookup-source"
                        value={lookupSource}
                        onChange={(e) =>
                          setLookupSource(
                            e.target.value as
                              | 'auto'
                              | 'tmdb'
                              | 'imdb'
                              | 'itunes'
                              | 'tvmaze'
                              | 'anilist'
                              | 'deezer'
                              | 'wikipedia'
                          )
                        }
                        aria-label="Base de métadonnées"
                        className="min-h-[40px] px-2.5 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
                      >
                        <option value="auto">Toutes les bases</option>
                        <option value="imdb">IMDb (ouvert)</option>
                        <option value="tvmaze">TVMaze (ouvert)</option>
                        <option value="itunes">iTunes (ouvert)</option>
                        <option value="anilist">AniList (ouvert)</option>
                        <option value="deezer">Deezer (ouvert)</option>
                        <option value="wikipedia">Wikipedia / Wikidata (ouvert)</option>
                        <option value="tmdb">TMDB (clé perso)</option>
                      </select>
                      <button
                        type="button"
                        disabled={lookupBusy}
                        onClick={() => void handleLookupMetadata()}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{lookupBusy ? 'Recherche...' : 'Rechercher'}</span>
                      </button>
                    </div>

                    {candidates.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto playon-scroll pt-1">
                        {candidates.map((cand) => (
                          <button
                            key={cand.id}
                            type="button"
                            disabled={applyingCandidateId !== null}
                            onClick={() => void handleApplyCandidate(cand)}
                            className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#11151E] border border-white/10 hover:border-[#FB923C] text-left transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <div className="w-10 aspect-[2/3] rounded bg-[#171C28] overflow-hidden shrink-0 flex items-center justify-center">
                              {cand.posterUrl ? (
                                <img
                                  src={getFastCoverUrl(cand.posterUrl, 'thumb')}
                                  alt={cand.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <ImageIcon className="w-4 h-4 text-[#6B7280]" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <p className="text-xs font-semibold text-[#F4F5F7] truncate">
                                {cand.title}
                              </p>
                              <p className="text-[11px] font-mono text-[#FDBA74] truncate">
                                {cand.source}
                                {cand.year ? ` · ${cand.year}` : ''}
                                {cand.genre ? ` · ${cand.genre}` : cand.category ? ` · ${cand.category}` : ''}
                              </p>
                              {cand.description && (
                                <p className="text-[11px] text-[#9AA3B2] line-clamp-2 leading-snug">
                                  {cand.description}
                                </p>
                              )}
                              <span className="inline-block text-[11px] font-medium text-[#22C55E]">
                                {applyingCandidateId === cand.id ? 'Application...' : 'Appliquer'}
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}

                    {lookupSearched && !lookupBusy && candidates.length === 0 && (
                      <p className="text-xs text-[#9AA3B2]">
                        Aucun résultat trouvé pour « {lookupQuery} ».
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Core Metadata Fields: Titre / Série, Année, Catégorie, Saison/Épisode, Description */}
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  {!isEditingSeriesFolder ? (
                    <div className="md:col-span-6 space-y-1.5">
                      <label htmlFor="me-title" className="block text-xs font-medium text-[#9AA3B2]">
                        Titre {activeSeriesNode ? 'de l’épisode' : ''}
                      </label>
                      <input
                        id="me-title"
                        type="text"
                        value={draft.title}
                        onChange={(e) => updateDraftField('title', e.target.value)}
                        onBlur={() => void flushAutoSave()}
                        placeholder="Titre du film, épisode ou média..."
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                      />
                    </div>
                  ) : (
                    <div className="md:col-span-6 space-y-1.5">
                      <label htmlFor="me-series" className="block text-xs font-medium text-[#9AA3B2]">
                        Nom de la série (dossier)
                      </label>
                      <input
                        id="me-series"
                        type="text"
                        value={draft.seriesName}
                        onChange={(e) => updateDraftField('seriesName', e.target.value)}
                        onBlur={() => void flushAutoSave()}
                        placeholder="Nom principal de la série..."
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                      />
                    </div>
                  )}

                  <div className="md:col-span-3 space-y-1.5">
                    <label htmlFor="me-year" className="block text-xs font-medium text-[#9AA3B2]">
                      Année
                    </label>
                    <input
                      id="me-year"
                      type="number"
                      min={1900}
                      max={2100}
                      value={draft.year}
                      onChange={(e) => updateDraftField('year', e.target.value)}
                      onBlur={() => void flushAutoSave()}
                      placeholder="2026"
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>

                  <div className="md:col-span-3 space-y-1.5">
                    <label htmlFor="me-category" className="block text-xs font-medium text-[#9AA3B2]">
                      Catégorie {isHostFolderItem(selectedMedia) ? '(Host)' : ''}
                    </label>
                    <select
                      id="me-category"
                      value={draft.category}
                      disabled={isHostFolderItem(selectedMedia)}
                      onChange={(e) => {
                        updateDraftField('category', e.target.value as MediaCategory);
                        void flushAutoSave();
                      }}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C] disabled:opacity-65 disabled:cursor-not-allowed"
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {!isEditingSeriesFolder &&
                  (draft.category === 'Séries' || draft.category === 'Animation') && (
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                      <div className="md:col-span-6 space-y-1.5">
                        <label
                          htmlFor="me-series"
                          className="block text-xs font-medium text-[#9AA3B2]"
                        >
                          Nom de la série
                        </label>
                        <input
                          id="me-series"
                          type="text"
                          value={draft.seriesName}
                          onChange={(e) => updateDraftField('seriesName', e.target.value)}
                          onBlur={() => void flushAutoSave()}
                          placeholder="Nom de la série (regroupe les épisodes automatiquement)"
                          className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>

                      <div className="md:col-span-3 space-y-1.5">
                        <label
                          htmlFor="me-season-num"
                          className="block text-xs font-medium text-[#9AA3B2]"
                        >
                          Saison
                        </label>
                        <input
                          id="me-season-num"
                          type="number"
                          min={1}
                          max={99}
                          value={draft.seasonNumber}
                          onChange={(e) => updateDraftField('seasonNumber', e.target.value)}
                          onBlur={() => void flushAutoSave()}
                          placeholder="1"
                          className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>

                      <div className="md:col-span-3 space-y-1.5">
                        <label
                          htmlFor="me-episode-num"
                          className="block text-xs font-medium text-[#9AA3B2]"
                        >
                          Épisode
                        </label>
                        <input
                          id="me-episode-num"
                          type="number"
                          min={1}
                          max={999}
                          value={draft.episodeNumber}
                          onChange={(e) => updateDraftField('episodeNumber', e.target.value)}
                          onBlur={() => void flushAutoSave()}
                          placeholder="1"
                          className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>
                    </div>
                  )}

                <div className="space-y-1.5">
                  <label htmlFor="me-collection" className="block text-xs font-medium text-[#9AA3B2]">
                    {selectedMedia?.mediaKind === 'audio'
                      ? 'Album'
                      : 'Collection / Saga (regroupe les suites automatiquement ou sur mesure)'}
                  </label>
                  <input
                    id="me-collection"
                    type="text"
                    value={draft.collectionName}
                    onChange={(e) => updateDraftField('collectionName', e.target.value)}
                    onBlur={() => void flushAutoSave()}
                    placeholder={
                      selectedMedia?.mediaKind === 'audio'
                        ? 'Nom de l’album'
                        : 'Ex. Star Trek Universe, John Wick, Fast & Furious...'
                    }
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="me-description" className="block text-xs font-medium text-[#9AA3B2]">
                    {isEditingSeriesFolder ? 'Synopsis de la série' : 'Description'}
                  </label>
                  <textarea
                    id="me-description"
                    rows={4}
                    value={draft.description}
                    onChange={(e) => updateDraftField('description', e.target.value)}
                    onBlur={() => void flushAutoSave()}
                    placeholder="Synopsis ou résumé du média..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                </div>
              </div>

              {isEditingSeriesFolder && activeSeriesNode ? (
                <div className="pt-4 border-t border-white/[0.08] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#F4F5F7] flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-[#FB923C]" />
                      <span>
                        Contenu du dossier ({activeSeriesNode.seasons.length} saison
                        {activeSeriesNode.seasons.length > 1 ? 's' : ''} ·{' '}
                        {activeSeriesNode.episodes.length} épisode
                        {activeSeriesNode.episodes.length > 1 ? 's' : ''})
                      </span>
                    </p>
                    <span className="text-[11px] text-[#9AA3B2]">
                      Cliquez sur un épisode pour l’éditer individuellement
                    </span>
                  </div>
                  <div className="space-y-2.5 max-h-64 overflow-y-auto playon-scroll pr-1">
                    {activeSeriesNode.seasons.map((season) => (
                      <div
                        key={`editor-season-${season.seasonNumber}`}
                        className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#FDBA74]">
                            {season.label}
                          </span>
                          <span className="text-[11px] font-mono text-[#9AA3B2]">
                            {season.episodes.length} épisode
                            {season.episodes.length > 1 ? 's' : ''}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {season.episodes.map((ep) => {
                            const code =
                              ep.seasonNumber || ep.episodeNumber
                                ? `S${String(ep.seasonNumber || season.seasonNumber).padStart(2, '0')}E${String(ep.episodeNumber || 0).padStart(2, '0')}`
                                : 'Ép.';
                            return (
                              <button
                                key={ep.id}
                                type="button"
                                onClick={() => void handleSelectMedia(ep.id, 'episode')}
                                className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-[#11151E] border border-white/[0.06] hover:border-[#FB923C]/60 text-left transition-colors cursor-pointer"
                              >
                                <span className="px-1.5 py-0.5 rounded bg-[#FB923C]/15 text-[#FDBA74] font-mono text-[10px] shrink-0">
                                  {code}
                                </span>
                                <span className="text-xs text-[#F4F5F7] truncate flex-1">
                                  {ep.title}
                                </span>
                                <Pencil className="w-3 h-3 text-[#9AA3B2] shrink-0" />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                /* Original Windows Source File Box (In-place rename without duplicates) */
                <div className="pt-4 border-t border-white/[0.08] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#9AA3B2]">
                      Fichier d’origine ({formatBytes(selectedMedia.sizeBytes)}) :
                    </span>
                    <code className="font-mono text-[#D1D5DB] break-all">
                      {getBasenameFromPath(selectedMedia.sourcePath || selectedMedia.filename) ||
                        selectedMedia.filename}
                    </code>
                  </div>

                  {isLocalEditableFile && (
                    <div className="flex flex-wrap sm:flex-nowrap items-end gap-2">
                      <div className="flex-1 min-w-[200px] space-y-1">
                        <label htmlFor="me-filename" className="block text-[11px] text-[#9AA3B2]">
                          Nom du fichier d’origine sur le disque (renommage sans doublon)
                        </label>
                        <input
                          id="me-filename"
                          type="text"
                          value={filename}
                          onChange={(e) => setFilename(e.target.value)}
                          onBlur={() => {
                            if (filename.trim() && filename.trim() !== lastSavedFilename) {
                              void flushAutoSave(filename.trim());
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (filename.trim() && filename.trim() !== lastSavedFilename) {
                                void flushAutoSave(filename.trim());
                              }
                            }
                          }}
                          className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-[#090B10] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>
                      {filename.trim() !== lastSavedFilename && (
                        <button
                          type="button"
                          onClick={() => void flushAutoSave(filename.trim())}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer shrink-0"
                        >
                          Renommer le fichier
                        </button>
                      )}
                    </div>
                  )}

                  {!selectedMedia.isSample && (
                    <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                      {!deleteConfirmOpen ? (
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#171C28] border border-[#EF4444]/30 text-xs font-medium text-[#FCA5A5] hover:bg-[#EF4444]/15 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Supprimer ce média</span>
                        </button>
                      ) : (
                        <div className="w-full p-3.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-[#FCA5A5]">
                            Supprimer <strong>{selectedMedia.title}</strong> ?
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={deletingMedia}
                              onClick={() => void handleDeleteSelectedMedia(false)}
                              className="px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/15 text-xs text-[#F4F5F7] cursor-pointer disabled:opacity-50"
                            >
                              Catalogue seul
                            </button>
                            {isLocalEditableFile && (
                              <button
                                type="button"
                                disabled={deletingMedia}
                                onClick={() => void handleDeleteSelectedMedia(true)}
                                className="px-3 py-1.5 rounded-lg bg-[#EF4444] text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                              >
                                Catalogue + disque
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDeleteConfirmOpen(false)}
                              className="px-2.5 py-1.5 rounded-lg text-xs text-[#D1D5DB] cursor-pointer"
                            >
                              Annuler
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
