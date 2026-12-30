import type { MediaCategory, MediaItem } from '../types/media';

const FR_BASE_COLLATOR = new Intl.Collator('fr', { sensitivity: 'base' });

export function isAutomaticMetadataEnrichmentAllowed(
  item: Pick<MediaItem, 'mediaKind'>
): boolean {
  return item.mediaKind !== 'audio';
}

const CATEGORY_DIR_ALIASES: Record<string, MediaCategory> = {
  film: 'Film',
  films: 'Film',
  movie: 'Film',
  movies: 'Film',
  cinema: 'Film',
  'long-metrage': 'Film',
  'longs-metrages': 'Film',
  serie: 'Séries',
  series: 'Séries',
  tv: 'Séries',
  show: 'Séries',
  shows: 'Séries',
  emission: 'Séries',
  emissions: 'Séries',
  musique: 'Musique',
  music: 'Musique',
  audio: 'Musique',
  album: 'Musique',
  albums: 'Musique',
  chanson: 'Musique',
  chansons: 'Musique',
  documentaire: 'Documentaire',
  documentaires: 'Documentaire',
  documentary: 'Documentaire',
  documentaries: 'Documentaire',
  doc: 'Documentaire',
  docs: 'Documentaire',
  animation: 'Animation',
  animations: 'Animation',
  anime: 'Animation',
  animes: 'Animation',
  cartoon: 'Animation',
  cartoons: 'Animation',
  'dessin anime': 'Animation',
  'dessins animes': 'Animation',
  podcast: 'Podcast',
  podcasts: 'Podcast',
  personnel: 'Personnel',
  perso: 'Personnel',
  personal: 'Personnel',
  archive: 'Personnel',
  archives: 'Personnel',
  'home-video': 'Personnel',
  'home video': 'Personnel',
};

const CANONICAL_GENRES: Record<string, string> = {
  action: 'Action',
  aventure: 'Aventure',
  adventure: 'Aventure',
  comedie: 'Comédie',
  comedy: 'Comédie',
  drame: 'Drame',
  drama: 'Drame',
  horreur: 'Horreur',
  horror: 'Horreur',
  epouvante: 'Épouvante',
  thriller: 'Thriller',
  suspense: 'Suspense',
  policier: 'Policier',
  polar: 'Polar',
  crime: 'Policier',
  'science-fiction': 'Science-Fiction',
  'science fiction': 'Science-Fiction',
  scifi: 'Sci-Fi',
  'sci-fi': 'Sci-Fi',
  sf: 'Sci-Fi',
  fantastique: 'Fantastique',
  fantasy: 'Fantastique',
  romance: 'Romance',
  romantique: 'Romance',
  'comedie romantique': 'Comédie romantique',
  famille: 'Famille',
  family: 'Famille',
  jeunesse: 'Jeunesse',
  enfants: 'Jeunesse',
  kids: 'Jeunesse',
  guerre: 'Guerre',
  war: 'Guerre',
  western: 'Western',
  historique: 'Historique',
  histoire: 'Histoire',
  history: 'Histoire',
  biopic: 'Biopic',
  biographie: 'Biopic',
  biographies: 'Biopic',
  biography: 'Biopic',
  biopics: 'Biopic',
  musical: 'Musical',
  'comedie musicale': 'Comédie musicale',
  mystere: 'Mystère',
  mystery: 'Mystère',
  sport: 'Sport',
  sports: 'Sport',
  'super-heros': 'Super-Héros',
  superheros: 'Super-Héros',
  superhero: 'Super-Héros',
  'arts martiaux': 'Arts Martiaux',
  'martial arts': 'Arts Martiaux',
  manga: 'Manga',
  mangas: 'Manga',
  spectacle: 'Spectacle',
  humour: 'Humour',
  'stand-up': 'Stand-Up',
  standup: 'Stand-Up',
  concert: 'Concert',
  concerts: 'Concert',
  noel: 'Noël',
  christmas: 'Noël',
  catastrophe: 'Catastrophe',
  espionnage: 'Espionnage',
  spy: 'Espionnage',
  peplum: 'Péplum',
  classique: 'Classiques',
  classiques: 'Classiques',
  independant: 'Indépendant',
  marvel: 'Marvel',
  dc: 'DC Comics',
  disney: 'Disney',
  pixar: 'Pixar',
  ghibli: 'Studio Ghibli',
  rock: 'Rock',
  'classic rock': 'Classic Rock',
  'hard rock': 'Hard Rock',
  'soft rock': 'Soft Rock',
  'pop rock': 'Pop Rock',
  'indie rock': 'Indie Rock',
  'folk rock': 'Folk Rock',
  'country rock': 'Country Rock',
  'punk rock': 'Punk Rock',
  punk: 'Punk',
  metal: 'Metal',
  'heavy metal': 'Heavy Metal',
  country: 'Country',
  'alt-country': 'Alt-Country',
  bluegrass: 'Bluegrass',
  americana: 'Americana',
  folk: 'Folk',
  blues: 'Blues',
  pop: 'Pop',
  jazz: 'Jazz',
  soul: 'Soul',
  'r&b': 'R&B',
  rnb: 'R&B',
  funk: 'Funk',
  reggae: 'Reggae',
  ska: 'Ska',
  rap: 'Rap & Hip Hop',
  'hip-hop': 'Hip Hop',
  'hip hop': 'Hip Hop',
  'hip hop francophone': 'Hip Hop Francophone',
  'hip-hop francophone': 'Hip Hop Francophone',
  'country francophone': 'Country Francophone',
  francophone: 'Francophone',
  trap: 'Trap',
  electro: 'Électro',
  electronic: 'Électro',
  electronique: 'Électro',
  edm: 'EDM',
  dance: 'Dance',
  disco: 'Disco',
  house: 'House',
  techno: 'Techno',
  trance: 'Trance',
  synthwave: 'Synthwave',
  ambient: 'Ambient',
  'lo-fi': 'Lo-Fi',
  lofi: 'Lo-Fi',
  indie: 'Indie',
  alternative: 'Alternatif',
  alternatif: 'Alternatif',
  grunge: 'Grunge',
  latin: 'Latin',
  latino: 'Latin',
  salsa: 'Salsa',
  reggaeton: 'Reggaeton',
  bachata: 'Bachata',
  'bossa nova': 'Bossa Nova',
  gospel: 'Gospel',
  chanson: 'Chanson',
  'chanson francaise': 'Chanson française',
  variete: 'Variété',
  'variete francaise': 'Variété française',
  quebecois: 'Québécois',
  celtic: 'Celtique',
  celtique: 'Celtique',
  world: 'Musique du monde',
  'musique du monde': 'Musique du monde',
  classique_music: 'Classique',
  classical: 'Classique',
  opera: 'Opéra',
  soundtrack: 'Bande originale',
  'bande originale': 'Bande originale',
  ost: 'Bande originale',
  bof: 'Bande originale',
  acoustic: 'Acoustique',
  acoustique: 'Acoustique',
  instrumental: 'Instrumental',
  'k-pop': 'K-Pop',
  kpop: 'K-Pop',
  'j-pop': 'J-Pop',
  jpop: 'J-Pop',
  afrobeat: 'Afrobeat',
  swing: 'Swing',
  'new age': 'New Age',
  nature: 'Nature',
  science: 'Science',
  espace: 'Espace',
  technologie: 'Technologie',
  voyage: 'Voyage',
};

const NON_MUSIC_GENRE_TOKENS = new Set([
  'musique',
  'musiques',
  'music',
  'audio',
  'audio hote',
  'audio hq',
  'audio lossless',
  'flux local',
  'flux hote',
  'import manuel',
  'dossier hote',
  'upload',
  'upload local',
  'host-folder',
  'streambridge',
  'youtube',
  'spotify',
  'deezer',
  'itunes',
  'apple music',
  'tidal',
  'soundcloud',
  'bandcamp',
  'mp3',
  'flac',
  'wav',
  'm4a',
  'aac',
  'ogg',
  'opus',
  'alac',
  'wma',
  'aiff',
  'cd',
  'usb',
  'vinyl',
  'vinyle',
  'downloads',
  'download',
  'telechargements',
  'inconnu',
  'unknown',
  'other',
  'autre',
  'misc',
  'cellulaire',
  'cell',
  'mobile',
  'telephone',
  'iphone',
  'android',
  'samsung',
  'plex',
  'plexamp',
  'plex media',
  'plex media server',
  'plex direct',
  'jellyfin',
  'emby',
  'kodi',
  'navidrome',
  'subsonic',
]);

const GENERIC_ROOT_CONTAINERS = new Set([
  'playon',
  'librestream',
  'media',
  'medias',
  'uploads',
  'data',
  'users',
  'user',
  'home',
  'mnt',
  'volumes',
  'volume',
  'downloads',
  'download',
  'telechargements',
  'public',
  'desktop',
  'documents',
  'video',
  'videos',
  'share',
  'shared',
  'partage',
  'storage',
  'disk',
  'drive',
  'library',
  'bibliotheque',
  'nas',
  'plex',
  'plex media',
  'plex media server',
  'plexamp',
  'plex direct',
  'jellyfin',
  'emby',
  'kodi',
  'cellulaire',
  'cell',
  'mobile',
  'telephone',
  'iphone',
  'android',
  'samsung',
]);

const GENERIC_SOURCE_LABELS = new Set([
  'dossier hote',
  'import manuel',
  'nouveau dossier',
  'new folder',
]);

const WRAPPER_DIR_REGEX =
  /^(?:season|saison|series|s|disc|disque|cd|part|partie|volume|vol)\s*\d+$|^(?:extras?|bonus|featurettes?|samples?|subs?|subtitles?|sous[-_\s]?titres?|video_ts|bdmv|stream|audio|tracks?|trailers?|bande[-_\s]?annonce|2160p|1080p|720p|480p|4k|uhd|hdr|vf|vostfr|multi)$/i;

const YEAR_ONLY_DIR_REGEX = /^(?:19\d{2}|20[0-3]\d)$/;

export function normalizeDirectoryToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectCategoryFromDirSegment(segment: string): MediaCategory | null {
  const norm = normalizeDirectoryToken(segment);
  return CATEGORY_DIR_ALIASES[norm] || null;
}

function detectCategoryPrefixFromDirSegment(
  segment: string
): { category: MediaCategory; genre?: string; marker: string } | null {
  const normalized = normalizeDirectoryToken(segment).replace(/[-_]+/g, ' ');
  const aliases = Object.entries(CATEGORY_DIR_ALIASES)
    .map(([alias, category]) => ({
      alias: normalizeDirectoryToken(alias).replace(/[-_]+/g, ' '),
      category,
    }))
    .sort((a, b) => b.alias.length - a.alias.length);

  for (const { alias, category } of aliases) {
    if (normalized === alias) {
      return { category, marker: alias };
    }
    if (normalized.startsWith(`${alias} `)) {
      const genre = normalized.slice(alias.length).trim();
      return { category, genre: genre || undefined, marker: alias };
    }
  }
  return null;
}

export function isKnownGenreSegment(segment: string): boolean {
  const norm = normalizeDirectoryToken(segment);
  if (CANONICAL_GENRES[norm]) return true;
  const parts = segment
    .split(/[,/&|+]+/)
    .map((part) => normalizeDirectoryToken(part))
    .filter(Boolean);
  return parts.length > 1 && parts.every((part) => Boolean(CANONICAL_GENRES[part]));
}

export function isNonMusicGenreToken(
  value?: string | null,
  item?: Pick<MediaItem, 'sourceLabel' | 'artistName' | 'collectionName'>
): boolean {
  const norm = normalizeDirectoryToken(String(value || ''));
  if (!norm) return true;
  const compactNorm = norm.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (GENERIC_ROOT_CONTAINERS.has(norm) || GENERIC_SOURCE_LABELS.has(norm)) return true;
  if (NON_MUSIC_GENRE_TOKENS.has(norm) || (compactNorm && NON_MUSIC_GENRE_TOKENS.has(compactNorm))) {
    return true;
  }
  if (
    item?.sourceLabel &&
    !isKnownGenreSegment(String(value || '')) &&
    normalizeDirectoryToken(item.sourceLabel) === norm
  ) {
    return true;
  }
  if (item?.artistName && normalizeDirectoryToken(item.artistName) === norm) return true;
  if (item?.collectionName && normalizeDirectoryToken(item.collectionName) === norm) return true;
  return false;
}

export function preserveRawMusicGenre(raw: string): string {
  return String(raw || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/\bhip\s*[-–—]\s*hop\b/gi, 'Hip Hop')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeMusicGenreLabel(
  rawGenre?: string | null,
  item?: Pick<MediaItem, 'sourceLabel' | 'artistName' | 'collectionName'>
): string {
  const raw = String(rawGenre || '').trim();
  if (!raw) return '';
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const segment of raw.split(/\s*[,;/|]\s*/)) {
    const preserved = preserveRawMusicGenre(segment);
    if (!preserved || isNonMusicGenreToken(preserved, item)) continue;
    const dedupeKey = normalizeDirectoryToken(preserved)
      .replace(/[-–—]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      parts.push(preserved);
    }
  }
  return parts.join(', ');
}

export function isGenreOrCategoryDirectory(segment: string): boolean {
  return Boolean(detectCategoryFromDirSegment(segment) || isKnownGenreSegment(segment));
}

export function formatGenreLabel(segment: string): string {
  const cleaned = segment
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  const norm = normalizeDirectoryToken(cleaned);
  if (CANONICAL_GENRES[norm]) {
    return CANONICAL_GENRES[norm];
  }

  return cleaned
    .split(/(\s+|-)/)
    .map((part) => {
      if (part === '-' || /^\s+$/.test(part)) return part;
      if (!part) return part;
      if (part.length <= 3 && part === part.toUpperCase() && /^[A-Z0-9]+$/.test(part)) {
        return part;
      }
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join('');
}

function normalizeTitleForComparison(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(\s*(?:19\d{2}|20\d{2})\s*\)/g, ' ')
    .replace(/\b(19\d{2}|20[0-3]\d)\b/g, ' ')
    .replace(/[._-]+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitPathDirectories(rawPath: string): string[] {
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (!normalized) return [];
  const parts = normalized.split('/').map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 1) return [];
  // Drop filename (last segment)
  const dirParts = parts.slice(0, -1);
  // Drop Windows drive letter like C: or D:
  return dirParts.filter((seg, idx) => !(idx === 0 && /^[a-zA-Z]:$/.test(seg)));
}

export interface DirectoryMediaContext {
  categoryFromPath?: MediaCategory;
  genre?: string;
  folderTrail: string[];
}

const dirContextMemo = new Map<string, DirectoryMediaContext>();
const mediaGenreMemo = new Map<string, string>();
const mediaBreadcrumbMemo = new Map<string, string>();
const MAX_MEMO_ENTRIES = 4000;

function setBoundedMemo<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.size >= MAX_MEMO_ENTRIES) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, value);
}

export function isHostFolderItem(
  item: Pick<MediaItem, 'originType' | 'sourcePath' | 'sourceFolderId' | 'isSample'>
): boolean {
  if (item.isSample || item.originType === 'url') return false;
  if (item.originType === 'host-folder' || Boolean(item.sourceFolderId)) return true;
  return Boolean(item.sourcePath && item.originType !== 'upload');
}

export function extractDirectoryMediaContext(opts: {
  sourcePath?: string;
  rootFolderPath?: string;
  sourceLabel?: string;
  title?: string;
  seriesName?: string;
  filename?: string;
  mediaKind?: MediaItem['mediaKind'];
}): DirectoryMediaContext {
  const rawPath = (opts.sourcePath || '').trim();
  if (!rawPath) {
    return { folderTrail: [] };
  }

  const cacheKey = `${rawPath}|${opts.rootFolderPath || ''}|${opts.sourceLabel || ''}|${opts.title || ''}|${opts.seriesName || ''}|${opts.filename || ''}|${opts.mediaKind || ''}`;
  const cached = dirContextMemo.get(cacheKey);
  if (cached) return cached;

  const allDirs = splitPathDirectories(rawPath);
  if (allDirs.length === 0) {
    const empty = { folderTrail: [] };
    setBoundedMemo(dirContextMemo, cacheKey, empty);
    return empty;
  }

  let workingDirs = allDirs;
  let usedRootScope = false;
  let rootBaseSegment = '';
  if (opts.rootFolderPath) {
    const rootNorm = opts.rootFolderPath.replace(/\\/g, '/').replace(/\/+$/, '').trim();
    const fullNorm = rawPath.replace(/\\/g, '/').trim();
    const isWinLike = /^[a-zA-Z]:/.test(rootNorm) || /^[a-zA-Z]:/.test(fullNorm);
    const matchesRoot = isWinLike
      ? fullNorm.toLowerCase().startsWith(rootNorm.toLowerCase() + '/')
      : fullNorm.startsWith(rootNorm + '/');
    if (matchesRoot) {
      const rel = fullNorm.slice(rootNorm.length + 1);
      const relParts = rel.split('/').map((s) => s.trim()).filter(Boolean);
      const relDirs = relParts.length > 1 ? relParts.slice(0, -1) : [];
      const rootBase = rootNorm.split('/').filter(Boolean).pop();
      rootBaseSegment = rootBase || '';
      // If root itself is a category or genre folder (e.g. C:\playon\film or C:\playon\film\action), preserve it for context
      if (rootBase && isGenreOrCategoryDirectory(rootBase)) {
        workingDirs = [rootBase, ...relDirs];
        usedRootScope = true;
      } else if (rootBase) {
        const rootContext = detectCategoryPrefixFromDirSegment(rootBase);
        if (rootContext) {
          workingDirs = [
            rootContext.marker,
            ...(rootContext.genre ? [rootContext.genre] : []),
            ...relDirs,
          ];
          usedRootScope = true;
        } else if (relDirs.length > 0) {
          workingDirs = relDirs;
          usedRootScope = true;
        }
      } else if (relDirs.length > 0) {
        workingDirs = relDirs;
        usedRootScope = true;
      }
    }
  }

  // Filter out technical / season wrapper dirs
  const cleanDirs = workingDirs.filter((seg) => !WRAPPER_DIR_REGEX.test(seg));

  const normTitle = opts.title ? normalizeTitleForComparison(opts.title) : '';
  const normSeries = opts.seriesName ? normalizeTitleForComparison(opts.seriesName) : '';
  const normFileStem = opts.filename
    ? normalizeTitleForComparison(opts.filename.replace(/\.[^.]+$/, ''))
    : '';

  const isOwnTitleFolder = (seg: string): boolean => {
    if (isGenreOrCategoryDirectory(seg)) return false;
    const normSeg = normalizeTitleForComparison(seg);
    if (!normSeg) return false;
    const compactSeg = normSeg.replace(/\s+/g, '');
    if (normSeries) {
      const compactSeries = normSeries.replace(/\s+/g, '');
      if (
        normSeg === normSeries ||
        normSeg.includes(normSeries) ||
        normSeries.includes(normSeg) ||
        compactSeg === compactSeries
      ) {
        return true;
      }
    }
    if (normTitle) {
      const compactTitle = normTitle.replace(/\s+/g, '');
      if (
        normSeg === normTitle ||
        normSeg.includes(normTitle) ||
        normTitle.includes(normSeg) ||
        compactSeg === compactTitle
      ) {
        return true;
      }
    }
    if (normFileStem && normFileStem.length >= 4) {
      const compactStem = normFileStem.replace(/\s+/g, '');
      if (
        normSeg === normFileStem ||
        normFileStem.startsWith(normSeg) ||
        compactSeg === compactStem
      ) {
        return true;
      }
    }
    return false;
  };

  const resolveFromDirs = (dirs: string[]): DirectoryMediaContext => {
    if (dirs.length === 0) return { folderTrail: [] };

    // Find the deepest category marker (e.g., "film", "series", "documentaire", "musique")
    let categoryIdx = -1;
    let categoryFromPath: MediaCategory | undefined;
    for (let i = 0; i < dirs.length; i++) {
      const detected = detectCategoryFromDirSegment(dirs[i]);
      if (detected) {
        categoryIdx = i;
        categoryFromPath = detected;
      }
    }

    // Case 1: Category marker found (e.g. /c:/playon/film/action/titre du film/video.mp4)
    if (categoryIdx >= 0) {
      const afterCategory = dirs.slice(categoryIdx + 1);
      const meaningfulAfter = afterCategory.filter((seg, idx) => {
        if (idx === afterCategory.length - 1 && isOwnTitleFolder(seg)) return false;
        if (YEAR_ONLY_DIR_REGEX.test(seg.trim()) && !isOwnTitleFolder(seg)) return false;
        return true;
      });

      const isAudioContext = opts.mediaKind === 'audio' || categoryFromPath === 'Musique';
      const genreSegment = isAudioContext
        ? meaningfulAfter.find((seg) => isKnownGenreSegment(seg))
        : meaningfulAfter[0];
      const genre = genreSegment ? formatGenreLabel(genreSegment) : undefined;
      const trail = [dirs[categoryIdx], ...meaningfulAfter].filter(Boolean);
      return { categoryFromPath, genre: genre || undefined, folderTrail: trail };
    }

    // Case 2: No explicit category folder in path — strip generic roots (playon, users, media, ...)
    const nonGenericDirs = dirs.filter(
      (seg) => !GENERIC_ROOT_CONTAINERS.has(normalizeDirectoryToken(seg))
    );
    const candidates = nonGenericDirs.filter((seg, idx) => {
      if (idx === nonGenericDirs.length - 1 && isOwnTitleFolder(seg)) return false;
      if (YEAR_ONLY_DIR_REGEX.test(seg.trim()) && !isOwnTitleFolder(seg)) return false;
      return true;
    });

    if (candidates.length > 0) {
      const normSourceLabel = opts.sourceLabel ? normalizeDirectoryToken(opts.sourceLabel) : '';
      const scopedCandidates =
        candidates.length > 1 &&
        normSourceLabel &&
        normalizeDirectoryToken(candidates[0]) === normSourceLabel &&
        !isKnownGenreSegment(candidates[0])
          ? candidates.slice(1)
          : candidates;

      // For audio tracks, only treat a folder as genre when it is an actual recognized musical genre (e.g. Country, Rock)
      // rather than an origin/provenance, source label, or artist folder.
      const knownGenre = scopedCandidates.find((seg) => isKnownGenreSegment(seg));
      const chosen = opts.mediaKind === 'audio' ? knownGenre : knownGenre || scopedCandidates[0];
      const genre = chosen ? formatGenreLabel(chosen) : undefined;
      return { genre: genre || undefined, folderTrail: scopedCandidates };
    }

    return { folderTrail: [] };
  };

  let res = resolveFromDirs(cleanDirs);
  if (usedRootScope && !res.categoryFromPath) {
    const cleanAllDirs = allDirs.filter((seg) => !WRAPPER_DIR_REGEX.test(seg));
    const hasCategoryInFullPath = cleanAllDirs.some((seg) => Boolean(detectCategoryFromDirSegment(seg)));
    if (hasCategoryInFullPath) {
      if (!res.genre) {
        res = resolveFromDirs(cleanAllDirs);
      } else if (rootBaseSegment && isKnownGenreSegment(rootBaseSegment)) {
        const fullRes = resolveFromDirs(cleanAllDirs);
        if (fullRes.categoryFromPath) {
          res = { ...res, categoryFromPath: fullRes.categoryFromPath };
        }
      }
    }
  }

  setBoundedMemo(dirContextMemo, cacheKey, res);
  return res;
}

export function getMediaGenre(
  item: Pick<
    MediaItem,
    | 'genre'
    | 'category'
    | 'sourcePath'
    | 'sourceFolderId'
    | 'sourceLabel'
    | 'originType'
    | 'isSample'
    | 'title'
    | 'seriesName'
    | 'filename'
  > &
    Partial<Pick<MediaItem, 'mediaKind' | 'artistName' | 'collectionName'>>
): string {
  const hostItem = isHostFolderItem(item);
  const isAudio = item.mediaKind === 'audio' || item.category === 'Musique';
  const cacheKey = `${hostItem ? '1' : '0'}|${isAudio ? 'a' : 'v'}|${item.genre || ''}|${item.sourcePath || ''}|${item.sourceLabel || ''}|${item.artistName || ''}|${item.collectionName || ''}|${item.title || ''}|${item.seriesName || ''}|${item.filename || ''}`;
  const cached = mediaGenreMemo.get(cacheKey);
  if (cached !== undefined) return cached;

  let result = '';
  if (isAudio) {
    result = sanitizeMusicGenreLabel(item.genre, item);
    if (!result && item.sourcePath) {
      const ctx = extractDirectoryMediaContext({
        sourcePath: item.sourcePath,
        sourceLabel: item.sourceLabel,
        title: item.title,
        seriesName: item.seriesName,
        filename: item.filename,
        mediaKind: 'audio',
      });
      result = sanitizeMusicGenreLabel(ctx.genre, item);
    }
  } else if (hostItem && item.sourcePath) {
    const ctx = extractDirectoryMediaContext({
      sourcePath: item.sourcePath,
      sourceLabel: item.sourceLabel,
      title: item.title,
      seriesName: item.seriesName,
      filename: item.filename,
      mediaKind: item.mediaKind,
    });
    result = ctx.genre || '';
  } else if (item.genre && item.genre.trim()) {
    const formatted = formatGenreLabel(item.genre);
    result = GENERIC_ROOT_CONTAINERS.has(normalizeDirectoryToken(formatted)) ? '' : formatted;
  } else {
    const ctx = extractDirectoryMediaContext({
      sourcePath: item.sourcePath,
      sourceLabel: item.sourceLabel,
      title: item.title,
      seriesName: item.seriesName,
      filename: item.filename,
      mediaKind: item.mediaKind,
    });
    result = ctx.genre || '';
  }
  if (result && GENERIC_ROOT_CONTAINERS.has(normalizeDirectoryToken(result))) {
    result = '';
  }
  setBoundedMemo(mediaGenreMemo, cacheKey, result);
  return result;
}

export function getMediaFolderBreadcrumb(item: Pick<MediaItem, 'sourcePath' | 'title' | 'seriesName' | 'filename' | 'category' | 'genre'>): string {
  const cacheKey = `${item.sourcePath || ''}|${item.title || ''}|${item.seriesName || ''}|${item.filename || ''}|${item.category}|${item.genre || ''}`;
  const cached = mediaBreadcrumbMemo.get(cacheKey);
  if (cached !== undefined) return cached;

  const ctx = extractDirectoryMediaContext({
    sourcePath: item.sourcePath,
    title: item.title,
    seriesName: item.seriesName,
    filename: item.filename,
  });
  let result = '';
  if (ctx.folderTrail.length > 0) {
    result = ctx.folderTrail.map((part) => formatGenreLabel(part)).join(' / ');
  } else {
    const rawGenre = item.genre ? formatGenreLabel(item.genre) : '';
    const genre =
      rawGenre && !GENERIC_ROOT_CONTAINERS.has(normalizeDirectoryToken(rawGenre)) ? rawGenre : '';
    result = genre ? `${item.category} / ${genre}` : item.category;
  }
  setBoundedMemo(mediaBreadcrumbMemo, cacheKey, result);
  return result;
}

function parseIsoDateUtcMidday(rawDate: string): { year: number; ms: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawDate.trim());
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day, 12, 0, 0);
  return Number.isFinite(ms) ? { year, ms } : null;
}

function hasExplicitYearInSource(item: MediaItem, targetYear: number): boolean {
  const yearRegex = new RegExp(`(^|[^\\d])${targetYear}([^\\d]|$)`);
  const candidates = [item.filename, item.sourcePath, item.title];
  for (const raw of candidates) {
    if (!raw) continue;
    if (yearRegex.test(raw)) return true;
  }
  return false;
}

export function isVerifiedCurrentYearRelease(
  item: MediaItem,
  referenceNowMs = Date.now()
): boolean {
  const currentYear = new Date(referenceNowMs).getFullYear();

  if (
    item.year === currentYear &&
    (item.yearVerified === true ||
      item.metadataSource === 'Manuel' ||
      hasExplicitYearInSource(item, currentYear))
  ) {
    return true;
  }

  if (item.releaseDate && item.releaseDate.trim().length >= 4) {
    const raw = item.releaseDate.trim();
    const parsedUtc = parseIsoDateUtcMidday(raw);
    if (parsedUtc) {
      return parsedUtc.year === currentYear;
    }
    const yearPrefixMatch = /^(\d{4})\b/.exec(raw);
    if (yearPrefixMatch) {
      return parseInt(yearPrefixMatch[1], 10) === currentYear;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).getFullYear() === currentYear;
    }
  }

  return false;
}

export function isCurrentYearFeaturedMovie(
  item: MediaItem,
  referenceNowMs = Date.now()
): boolean {
  const isSeries =
    item.category === 'Séries' ||
    item.seasonNumber !== undefined ||
    item.episodeNumber !== undefined;

  if (isSeries) return false;
  if (item.category !== 'Film') return false;

  return isVerifiedCurrentYearRelease(item, referenceNowMs);
}

export function isMovieReleasedWithinLastThreeWeeksCurrentYear(
  item: MediaItem,
  referenceNowMs = Date.now()
): boolean {
  return isCurrentYearFeaturedMovie(item, referenceNowMs);
}

export function createRandomShuffleSeed(): number {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
      const buf = new Uint32Array(1);
      globalThis.crypto.getRandomValues(buf);
      const val = (buf[0] ^ (Date.now() & 0xffffffff)) >>> 0;
      return val || 1;
    }
  } catch {
    // Fallback below
  }
  return ((Math.floor(Math.random() * 0x7fffffff) ^ Date.now()) >>> 0) || 1;
}

export function seededShuffleArray<T>(items: T[], seed: number): T[] {
  const copy = [...items];
  let state = (seed >>> 0) || 1;
  for (let i = copy.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function getShelfShuffleSeed(seed: number, shelfId: string): number {
  let hash = seed >>> 0;
  for (let index = 0; index < shelfId.length; index += 1) {
    hash = Math.imul(hash ^ shelfId.charCodeAt(index), 16777619) >>> 0;
  }
  return hash || 1;
}

export interface DisplayMediaGroup {
  item: MediaItem;
  isGroupedSeries: boolean;
  episodeCount: number;
  seasonCount: number;
}

export function extractSeriesBaseName(item: MediaItem): string {
  const rawSeries = (item.seriesName || '').trim();
  if (rawSeries) return rawSeries;
  const fromTitle = (item.title || '')
    .replace(/\bS\d{1,2}\s*[·.\-]?\s*E\d{1,3}\b.*$/i, '')
    .replace(/\b(?:Saison|Season)\s*\d{1,2}\b.*$/i, '')
    .replace(/\b(?:[ÉE]pisode|Episode)\s*\d{1,3}\b.*$/i, '')
    .replace(/[\s·.\-–—]+$/g, '')
    .trim();
  return fromTitle || item.title;
}

const seriesKeyCache = new Map<string, string>();
const MAX_SERIES_KEY_CACHE = 4000;

export function normalizeSeriesKey(raw?: string | null): string {
  const input = String(raw || '');
  if (!input) return '';
  const cached = seriesKeyCache.get(input);
  if (cached !== undefined) return cached;
  const normalized = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  if (seriesKeyCache.size >= MAX_SERIES_KEY_CACHE) {
    const first = seriesKeyCache.keys().next().value;
    if (first !== undefined) seriesKeyCache.delete(first);
  }
  seriesKeyCache.set(input, normalized);
  return normalized;
}

export interface MediaEditSeasonGroup {
  seasonNumber: number;
  label: string;
  posterUrl: string;
  episodes: MediaItem[];
}

export interface MediaEditSeriesNode {
  kind: 'series';
  seriesKey: string;
  seriesName: string;
  category: MediaCategory;
  posterUrl: string;
  backdropUrl: string;
  representative: MediaItem;
  episodes: MediaItem[];
  seasons: MediaEditSeasonGroup[];
}

export interface MediaEditSingleNode {
  kind: 'single';
  item: MediaItem;
}

export type MediaEditTreeNode = MediaEditSeriesNode | MediaEditSingleNode;

export function isSeriesForMediaEdit(item: MediaItem): boolean {
  return (
    item.category === 'Séries' ||
    item.seasonNumber !== undefined ||
    item.episodeNumber !== undefined ||
    (item.category === 'Animation' && Boolean(item.seriesName && item.seriesName.trim()))
  );
}

export function buildMediaEditTree(items: MediaItem[]): MediaEditTreeNode[] {
  const nodes: Array<{ kind: 'single'; item: MediaItem } | { kind: 'seriesBucket'; seriesKey: string; items: MediaItem[] }> = [];
  const buckets = new Map<string, { kind: 'seriesBucket'; seriesKey: string; items: MediaItem[] }>();

  for (const item of items) {
    if (!isSeriesForMediaEdit(item)) {
      nodes.push({ kind: 'single', item });
      continue;
    }
    const baseName = extractSeriesBaseName(item);
    const key = normalizeSeriesKey(baseName) || item.id;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { kind: 'seriesBucket', seriesKey: key, items: [] };
      buckets.set(key, bucket);
      nodes.push(bucket);
    }
    bucket.items.push(item);
  }

  return nodes.map((entry) => {
    if (entry.kind === 'single') {
      return entry;
    }

    const sortedEpisodes = [...entry.items].sort((a, b) => {
      const sa = a.seasonNumber || 1;
      const sb = b.seasonNumber || 1;
      if (sa !== sb) return sa - sb;
      const ea = a.episodeNumber ?? 0;
      const eb = b.episodeNumber ?? 0;
      if (ea !== eb) return ea - eb;
      return FR_BASE_COLLATOR.compare(a.title, b.title);
    });

    const representative =
      sortedEpisodes.find((ep) => ep.posterUrl && ep.backdropUrl) ||
      sortedEpisodes.find((ep) => ep.posterUrl) ||
      sortedEpisodes.find((ep) => ep.backdropUrl) ||
      sortedEpisodes[0];

    const seriesName =
      sortedEpisodes.find((ep) => ep.seriesName && ep.seriesName.trim())?.seriesName?.trim() ||
      extractSeriesBaseName(representative);

    const posterUrl =
      representative.posterUrl ||
      sortedEpisodes.find((ep) => ep.posterUrl)?.posterUrl ||
      representative.backdropUrl ||
      sortedEpisodes.find((ep) => ep.backdropUrl)?.backdropUrl ||
      '';

    const backdropUrl =
      representative.backdropUrl ||
      sortedEpisodes.find((ep) => ep.backdropUrl)?.backdropUrl ||
      posterUrl;

    const seasonMap = new Map<number, MediaItem[]>();
    for (const ep of sortedEpisodes) {
      const sNum = ep.seasonNumber && ep.seasonNumber > 0 ? ep.seasonNumber : 1;
      const arr = seasonMap.get(sNum) || [];
      arr.push(ep);
      seasonMap.set(sNum, arr);
    }

    const seasons: MediaEditSeasonGroup[] = Array.from(seasonMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([seasonNumber, eps]) => ({
        seasonNumber,
        label: `Saison ${seasonNumber}`,
        posterUrl:
          eps.find((ep) => ep.posterUrl)?.posterUrl ||
          eps.find((ep) => ep.backdropUrl)?.backdropUrl ||
          posterUrl,
        episodes: eps,
      }));

    return {
      kind: 'series',
      seriesKey: entry.seriesKey,
      seriesName,
      category: representative.category,
      posterUrl,
      backdropUrl,
      representative,
      episodes: sortedEpisodes,
      seasons,
    };
  });
}

export function groupCatalogSeriesForDisplay(
  items: MediaItem[],
  progressMap?: Record<string, { positionSec?: number; updatedAt?: number }>
): DisplayMediaGroup[] {
  const out: Array<{ order: number; groupKey: string | null; items: MediaItem[] }> = [];
  const seriesBuckets = new Map<string, { order: number; groupKey: string; items: MediaItem[] }>();

  items.forEach((item, index) => {
    const isSeries =
      item.category === 'Séries' ||
      item.seasonNumber !== undefined ||
      item.episodeNumber !== undefined;
    if (!isSeries) {
      out.push({ order: index, groupKey: null, items: [item] });
      return;
    }
    const baseSeriesName = extractSeriesBaseName(item);
    const key = normalizeSeriesKey(baseSeriesName) || item.id;
    let bucket = seriesBuckets.get(key);
    if (!bucket) {
      bucket = { order: index, groupKey: key, items: [] };
      seriesBuckets.set(key, bucket);
      out.push(bucket);
    }
    bucket.items.push(item);
  });

  return out.map((entry) => {
    if (!entry.groupKey) {
      return {
        item: entry.items[0],
        isGroupedSeries: false,
        episodeCount: 1,
        seasonCount: 0,
      };
    }

    const seasons = new Set<number>();
    let best = entry.items[0];
    let bestScore = -Infinity;

    for (const candidate of entry.items) {
      seasons.add(candidate.seasonNumber || 1);
      let score = 0;
      if (candidate.posterUrl) score += 100;
      if (candidate.backdropUrl) score += 40;
      const prog = progressMap?.[candidate.id];
      if (prog && (prog.positionSec || 0) > 2) {
        score += 200;
      }
      // Prefer earlier season/episode as clean default cover
      const s = candidate.seasonNumber || 1;
      const e = candidate.episodeNumber || 1;
      score -= s * 0.5 + e * 0.01;
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    const displaySeriesName =
      (best.seriesName && best.seriesName.trim()) ||
      entry.items.find((ep) => ep.seriesName && ep.seriesName.trim())?.seriesName?.trim() ||
      extractSeriesBaseName(best);

    // Ensure poster/backdrop fallback from any sibling episode if best lacks artwork
    const fallbackPoster =
      best.posterUrl || entry.items.find((ep) => ep.posterUrl)?.posterUrl || '';
    const fallbackBackdrop =
      best.backdropUrl || entry.items.find((ep) => ep.backdropUrl)?.backdropUrl || '';
    const rep: MediaItem =
      fallbackPoster !== best.posterUrl ||
      fallbackBackdrop !== best.backdropUrl ||
      displaySeriesName !== best.seriesName
        ? {
            ...best,
            seriesName: displaySeriesName,
            posterUrl: fallbackPoster,
            backdropUrl: fallbackBackdrop,
          }
        : best;

    return {
      item: rep,
      isGroupedSeries: true,
      episodeCount: entry.items.length,
      seasonCount: Math.max(1, seasons.size),
    };
  });
}

function normalizeSeriesKeyLocal(raw?: string | null): string {
  return normalizeSeriesKey(raw);
}

export function getCurrentYearFeaturedSeriesGroups(
  items: MediaItem[],
  progressMap?: Record<string, { positionSec?: number; updatedAt?: number }>,
  referenceNowMs = Date.now()
): DisplayMediaGroup[] {
  const seriesItems = items.filter((item) => item.category === 'Séries');
  if (seriesItems.length === 0) return [];

  const verifiedSeriesKeys = new Set<string>();
  const verifiedStandaloneIds = new Set<string>();

  for (const item of seriesItems) {
    if (!isVerifiedCurrentYearRelease(item, referenceNowMs)) continue;
    const sk = normalizeSeriesKeyLocal(item.seriesName);
    if (sk) {
      verifiedSeriesKeys.add(sk);
    } else {
      verifiedStandaloneIds.add(item.id);
    }
  }

  if (verifiedSeriesKeys.size === 0 && verifiedStandaloneIds.size === 0) {
    return [];
  }

  const qualifyingEpisodes = seriesItems.filter((item) => {
    const sk = normalizeSeriesKeyLocal(item.seriesName);
    if (sk && verifiedSeriesKeys.has(sk)) return true;
    return verifiedStandaloneIds.has(item.id);
  });

  return groupCatalogSeriesForDisplay(qualifyingEpisodes, progressMap);
}

export function isCurrentYearFeaturedSeriesItem(
  item: MediaItem,
  catalog: MediaItem[],
  referenceNowMs = Date.now()
): boolean {
  if (item.category !== 'Séries') return false;
  if (isVerifiedCurrentYearRelease(item, referenceNowMs)) return true;
  const sk = normalizeSeriesKeyLocal(item.seriesName);
  if (!sk) return false;
  return catalog.some(
    (candidate) =>
      candidate.category === 'Séries' &&
      normalizeSeriesKeyLocal(candidate.seriesName) === sk &&
      isVerifiedCurrentYearRelease(candidate, referenceNowMs)
  );
}

export interface CollectionSeriesSummary {
  seriesKey: string;
  seriesName: string;
  representative: MediaItem;
  seasonCount: number;
  episodeCount: number;
  episodes: MediaItem[];
  unwatchedCount: number;
}

export interface MediaCollectionGroup {
  id: string;
  key: string;
  title: string;
  description: string;
  posterUrl: string;
  backdropUrl: string;
  yearRangeLabel: string;
  startYear: number | null;
  endYear: number | null;
  genres: string[];
  categories: MediaCategory[];
  movies: MediaItem[];
  albums: MediaItem[];
  seriesGroups: CollectionSeriesSummary[];
  watchedMovieCount: number;
  totalItemsCount: number;
  isExplicit: boolean;
}

const SEQUEL_SUBTITLE_WORDS = new Set([
  'returns',
  'reloaded',
  'revolutions',
  'resurrections',
  'resurrection',
  'origins',
  'begins',
  'beginning',
  'forever',
  'rises',
  'rise',
  'revenge',
  'redemption',
  'reckoning',
  'unleashed',
  'ultimatum',
  'supremacy',
  'identity',
  'legacy',
  'fallout',
  'rogue',
  'beyond',
  'into darkness',
  'generation',
  'generations',
  'first contact',
  'insurrection',
  'nemesis',
  'final chapter',
  'the final chapter',
  'chapitre final',
  'le chapitre final',
  'la suite',
  'suite',
  'part one',
  'part two',
  'part three',
  'partie 1',
  'partie 2',
  'partie 3',
]);

const GENERIC_FRANCHISE_STOPWORDS = new Set([
  'the',
  'le',
  'la',
  'les',
  'un',
  'une',
  'des',
  'a',
  'an',
  'film',
  'films',
  'movie',
  'movies',
  'saga',
  'collection',
  'integrale',
  'trilogy',
  'trilogie',
  'part',
  'partie',
  'chapter',
  'chapitre',
  'episode',
  'vol',
  'volume',
  'edition',
  'special',
  'story',
  'tale',
  'legend',
  'new',
  'last',
  'first',
  'final',
  'chronicles',
  'adventures',
  'world',
  'war',
  'day',
  'night',
  'dark',
  'black',
  'red',
  'blue',
  'dead',
  'house',
  'man',
  'men',
  'girl',
  'boy',
  'love',
  'life',
]);

const ROMAN_NUMERAL_VALUES: Record<string, number> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
  xi: 11,
  xii: 12,
};

function normalizeCollectionToken(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTechnicalNoiseFromTitle(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(\s*(?:19\d{2}|20\d{2}|vf|vostfr|multi|truefrench|french|4k|uhd|hdr|2160p|1080p|720p|480p|bluray|bdrip|webrip|web-dl|x264|x265|hevc|directors?\s*cut|extended|unrated|remastered)[^)]*\)/gi, ' ')
    .replace(/\b(?:2160p|1080p|720p|480p|4k|uhd|hdr10?|bluray|bdrip|webrip|web-dl|h264|h265|x264|x265|hevc|truefrench|vostfr|vf|multi)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractInstallmentOrder(title: string): number {
  const cleaned = stripTechnicalNoiseFromTitle(title);
  const partDigit = /(?:part(?:ie)?|chapter|chapitre|vol(?:ume)?|episode|épisode|tome|#)\s*(\d{1,2})\b/i.exec(
    cleaned
  );
  if (partDigit) return parseInt(partDigit[1], 10);

  const romanMatch = /\b(xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i)\b(?:\s*[:\-–—]|$)/i.exec(
    cleaned
  );
  if (romanMatch) {
    const val = ROMAN_NUMERAL_VALUES[romanMatch[1].toLowerCase()];
    if (val) return val;
  }

  const trailingDigit = /\b(\d{1,2})\b(?:\s*[:\-–—]|$)/.exec(cleaned);
  if (trailingDigit) {
    const n = parseInt(trailingDigit[1], 10);
    if (n >= 1 && n <= 25) return n;
  }
  return 0;
}

export function isSeriesCatalogEntry(item: MediaItem): boolean {
  return (
    item.category === 'Séries' ||
    item.seasonNumber !== undefined ||
    item.episodeNumber !== undefined
  );
}

function extractFranchiseCandidates(item: MediaItem): Array<{ key: string; label: string; specificity: number }> {
  const results = new Map<string, { key: string; label: string; specificity: number }>();
  const cleanTitle = stripTechnicalNoiseFromTitle(item.title || '');

  const registerCandidate = (rawLabel: string, specificityBonus = 0) => {
    const trimmed = rawLabel
      .replace(/[:\-–—|,/]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!trimmed) return;
    const norm = normalizeCollectionToken(trimmed);
    if (!norm || norm.length < 4) return;
    const words = norm.split(' ').filter(Boolean);
    if (words.length === 1 && (GENERIC_FRANCHISE_STOPWORDS.has(words[0]) || /^\d+$/.test(words[0]))) {
      return;
    }
    if (words.every((w) => GENERIC_FRANCHISE_STOPWORDS.has(w))) return;
    const specificity = norm.length + words.length * 4 + specificityBonus;
    const prev = results.get(norm);
    if (!prev || specificity > prev.specificity) {
      results.set(norm, { key: norm, label: trimmed, specificity });
    }
  };

  // 1. Colon or dash split: "Star Trek: The Motion Picture", "John Wick - Chapter 4", "Mission: Impossible - Fallout"
  const colonIdx = cleanTitle.indexOf(':');
  if (colonIdx >= 4) {
    const beforeColon = cleanTitle.slice(0, colonIdx).trim();
    const afterColon = cleanTitle.slice(colonIdx + 1).trim();
    registerCandidate(beforeColon, 6);
    // Support compound franchises like "Mission: Impossible - Fallout"
    const dashInsideAfter = afterColon.search(/\s+[-–—]\s+/);
    if (dashInsideAfter > 0) {
      registerCandidate(`${beforeColon}: ${afterColon.slice(0, dashInsideAfter).trim()}`, 14);
    }
  }

  const dashMatch = /\s+[-–—]\s+/.exec(cleanTitle);
  if (dashMatch && dashMatch.index >= 4) {
    const beforeDash = cleanTitle.slice(0, dashMatch.index).trim();
    registerCandidate(beforeDash, 8);
  }

  // 2. Strip trailing sequel markers from title (e.g. "John Wick 2", "Star Trek IV: ...", "Dune: Part Two", "Star Wars: Episode IV")
  const strippedSequel = cleanTitle
    .replace(/\s*[:\-–—]\s*(?:part(?:ie)?|chapter|chapitre|episode|épisode|vol(?:ume)?|tome)\s*(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|un|deux|trois|quatre|cinq|xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i)\b.*$/i, '')
    .replace(/\s+(?:part(?:ie)?|chapter|chapitre|episode|épisode|vol(?:ume)?|tome)\s*(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|un|deux|trois|quatre|cinq|xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i)\b.*$/i, '')
    .replace(/\s+\b(?:xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii)\b(?:\s*[:\-–—].*)?$/i, '')
    .replace(/\s+\b([2-9]|1[0-9]|2[0-5])\b(?:\s*[:\-–—].*)?$/i, '')
    .trim();

  if (strippedSequel && strippedSequel !== cleanTitle) {
    registerCandidate(strippedSequel, 10);
  }

  // Strip known sequel subtitle words ("Matrix Reloaded" -> "Matrix")
  const words = cleanTitle.split(/\s+/);
  if (words.length >= 2) {
    const lastTwo = words.slice(-2).join(' ').toLowerCase();
    const lastOne = words[words.length - 1].toLowerCase();
    if (words.length >= 3 && SEQUEL_SUBTITLE_WORDS.has(lastTwo)) {
      registerCandidate(words.slice(0, -2).join(' '), 5);
    } else if (SEQUEL_SUBTITLE_WORDS.has(lastOne)) {
      registerCandidate(words.slice(0, -1).join(' '), 5);
    }
  }

  // 3. Canonical franchise detection (e.g. "Rogue One: A Star Wars Story", "La Guerre des Étoiles")
  const combinedTextForSaga = `${cleanTitle} ${item.sourcePath || ''} ${item.collectionName || ''}`;
  if (/\bstar\s+wars\b/i.test(combinedTextForSaga) || /\bla\s+guerre\s+des\s+[ée]toiles\b/i.test(combinedTextForSaga)) {
    registerCandidate('Star Wars', 40);
  }

  // 4. Full base title without trailing "1" or "I" so the first film matches "Title 2"
  const baseFirst = cleanTitle
    .replace(/\s+\b(?:1|i)\b$/i, '')
    .trim();
  registerCandidate(baseFirst, 2);

  // 4. Meaningful collection subfolder (e.g. /Films/Star Trek/Star Trek (2009).mkv)
  const dirCtx = extractDirectoryMediaContext({
    sourcePath: item.sourcePath,
    title: item.title,
    seriesName: item.seriesName,
    filename: item.filename,
  });
  for (const seg of dirCtx.folderTrail) {
    if (!isGenreOrCategoryDirectory(seg)) {
      const cleanedSeg = stripTechnicalNoiseFromTitle(seg.replace(/[_]+/g, ' '));
      registerCandidate(cleanedSeg, 4);
    }
  }

  return Array.from(results.values());
}

function formatCollectionDisplayTitle(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:the|le|la|les)\s+/i, (m) => m.charAt(0).toUpperCase() + m.slice(1).toLowerCase());
}

function isMediaMatchForCollection(
  itemTextValues: Array<string | undefined>,
  collectionKey: string,
  explicitCollectionName?: string
): boolean {
  if (explicitCollectionName && itemTextValues[0]) {
    const expNorm = normalizeCollectionToken(explicitCollectionName);
    if (expNorm && normalizeCollectionToken(itemTextValues[0]) === expNorm) {
      return true;
    }
  }
  const colNorm = normalizeCollectionToken(collectionKey);
  if (!colNorm || colNorm.length < 4) return false;
  for (const val of itemTextValues) {
    if (!val) continue;
    const norm = normalizeCollectionToken(val);
    if (!norm) continue;
    if (
      norm === colNorm ||
      norm.startsWith(`${colNorm} `) ||
      norm.includes(` ${colNorm} `) ||
      norm.endsWith(` ${colNorm}`)
    ) {
      return true;
    }
  }
  return false;
}

export function buildMediaCollections(
  catalog: MediaItem[],
  progressMap: Record<string, { positionSec?: number; durationSec?: number; watched?: boolean }> = {}
): MediaCollectionGroup[] {
  const movieItems: MediaItem[] = [];
  const seriesItems: MediaItem[] = [];
  const audioItems: MediaItem[] = [];

  for (const item of catalog) {
    if (item.mediaKind === 'audio') {
      audioItems.push(item);
    } else if (isSeriesCatalogEntry(item)) {
      seriesItems.push(item);
    } else if (
      item.category === 'Film' ||
      item.category === 'Animation' ||
      item.category === 'Documentaire'
    ) {
      movieItems.push(item);
    }
  }

  // Pass 1: Explicit admin collectionName groups
  const assignedMovieIds = new Set<string>();
  const buckets = new Map<
    string,
    {
      key: string;
      title: string;
      isExplicit: boolean;
      movies: MediaItem[];
    }
  >();

  const explicitBuckets = new Map<string, { title: string; movies: MediaItem[] }>();
  for (const movie of movieItems) {
    const exp = (movie.collectionName || '').trim();
    if (!exp) continue;
    const expKey = normalizeCollectionToken(exp);
    if (!expKey) continue;
    let bucket = explicitBuckets.get(expKey);
    if (!bucket) {
      bucket = { title: exp, movies: [] };
      explicitBuckets.set(expKey, bucket);
    }
    bucket.movies.push(movie);
  }

  for (const [expKey, bucket] of explicitBuckets.entries()) {
    const matchingSeriesCount = seriesItems.filter(
      (s) => normalizeCollectionToken(s.collectionName || '') === expKey
    ).length;
    const matchingAudioCount = audioItems.filter(
      (a) => normalizeCollectionToken(a.collectionName || '') === expKey
    ).length;
    if (bucket.movies.length >= 2 || (bucket.movies.length >= 1 && matchingSeriesCount + matchingAudioCount >= 1)) {
      buckets.set(`exp:${expKey}`, {
        key: expKey,
        title: bucket.title,
        isExplicit: true,
        movies: bucket.movies,
      });
      bucket.movies.forEach((m) => assignedMovieIds.add(m.id));
    }
  }

  // Pass 2: Automatic sequel / franchise candidate matching on remaining movies
  const remainingMovies = movieItems.filter((m) => !assignedMovieIds.has(m.id));
  const candidateOccurrences = new Map<
    string,
    { key: string; labelCounts: Map<string, number>; specificity: number; movieIds: Set<string> }
  >();
  const movieCandidatesMap = new Map<string, Array<{ key: string; label: string; specificity: number }>>();

  for (const movie of remainingMovies) {
    const cands = extractFranchiseCandidates(movie);
    movieCandidatesMap.set(movie.id, cands);
    for (const c of cands) {
      let occ = candidateOccurrences.get(c.key);
      if (!occ) {
        occ = {
          key: c.key,
          labelCounts: new Map(),
          specificity: c.specificity,
          movieIds: new Set(),
        };
        candidateOccurrences.set(c.key, occ);
      }
      occ.movieIds.add(movie.id);
      occ.labelCounts.set(c.label, (occ.labelCounts.get(c.label) || 0) + 1);
      if (c.specificity > occ.specificity) occ.specificity = c.specificity;
    }
  }

  // Assign each movie to its best shared candidate (2+ distinct movies), preferring highest specificity & group size
  const autoGroups = new Map<string, { key: string; title: string; movies: MediaItem[] }>();
  for (const movie of remainingMovies) {
    const cands = movieCandidatesMap.get(movie.id) || [];
    const viable = cands
      .map((c) => ({ cand: c, occ: candidateOccurrences.get(c.key) }))
      .filter((entry): entry is { cand: { key: string; label: string; specificity: number }; occ: NonNullable<typeof entry.occ> } =>
        Boolean(entry.occ && entry.occ.movieIds.size >= 2)
      )
      .sort((a, b) => {
        // Prefer longer franchise stems (e.g. "Mission: Impossible" over "Mission"), then more movies
        if (b.cand.key.length !== a.cand.key.length) {
          return b.cand.key.length - a.cand.key.length;
        }
        if (b.occ.movieIds.size !== a.occ.movieIds.size) {
          return b.occ.movieIds.size - a.occ.movieIds.size;
        }
        return b.occ.specificity - a.occ.specificity;
      });

    if (viable.length === 0) continue;
    const chosen = viable[0];
    let grp = autoGroups.get(chosen.occ.key);
    if (!grp) {
      const bestLabel =
        Array.from(chosen.occ.labelCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ||
        chosen.cand.label;
      grp = {
        key: chosen.occ.key,
        title: formatCollectionDisplayTitle(bestLabel),
        movies: [],
      };
      autoGroups.set(chosen.occ.key, grp);
    }
    grp.movies.push(movie);
  }

  for (const [key, grp] of autoGroups.entries()) {
    if (grp.movies.length < 2) continue;
    buckets.set(`auto:${key}`, {
      key: grp.key,
      title: grp.title,
      isExplicit: false,
      movies: grp.movies,
    });
  }

  // Build final sorted MediaCollectionGroup list with matching albums & TV series
  const collections: MediaCollectionGroup[] = [];

  for (const [id, bucket] of buckets.entries()) {
    const sortedMovies = [...bucket.movies].sort((a, b) => {
      const ya = a.year && a.year > 1800 ? a.year : 9999;
      const yb = b.year && b.year > 1800 ? b.year : 9999;
      if (ya !== yb) return ya - yb;
      const oa = extractInstallmentOrder(a.title);
      const ob = extractInstallmentOrder(b.title);
      if (oa !== ob) return oa - ob;
      return FR_BASE_COLLATOR.compare(a.title, b.title);
    });

    const years = sortedMovies
      .map((m) => m.year)
      .filter((y): y is number => typeof y === 'number' && y >= 1900 && y <= 2100);
    const startYear = years.length > 0 ? Math.min(...years) : null;
    const endYear = years.length > 0 ? Math.max(...years) : null;
    const yearRangeLabel =
      startYear !== null && endYear !== null
        ? startYear === endYear
          ? String(startYear)
          : `${startYear} — ${endYear}`
        : '';

    const genres: string[] = [];
    const categories = Array.from(new Set(sortedMovies.map((m) => m.category)));

    const matchingAlbums = audioItems
      .filter((a) =>
        isMediaMatchForCollection(
          [a.collectionName, a.title, a.subtitle, a.sourcePath],
          bucket.key,
          bucket.isExplicit ? bucket.title : undefined
        )
      )
      .sort((a, b) => (a.year || 9999) - (b.year || 9999) || a.title.localeCompare(b.title));

    const matchingSeriesRaw = seriesItems.filter((s) =>
      isMediaMatchForCollection(
        [s.collectionName, s.seriesName, s.title, s.sourcePath],
        bucket.key,
        bucket.isExplicit ? bucket.title : undefined
      )
    );

    const seriesMap = new Map<string, MediaItem[]>();
    for (const ep of matchingSeriesRaw) {
      const sName = (ep.seriesName || ep.title || '').trim();
      const sKey = normalizeCollectionToken(sName) || ep.id;
      const arr = seriesMap.get(sKey) || [];
      arr.push(ep);
      seriesMap.set(sKey, arr);
    }

    const seriesGroups: CollectionSeriesSummary[] = Array.from(seriesMap.entries())
      .map(([seriesKey, episodes]) => {
        const sortedEps = [...episodes].sort((a, b) => {
          const sa = a.seasonNumber || 1;
          const sb = b.seasonNumber || 1;
          if (sa !== sb) return sa - sb;
          return (a.episodeNumber || 0) - (b.episodeNumber || 0);
        });
        const seasons = new Set(sortedEps.map((e) => e.seasonNumber || 1));
        const rep =
          sortedEps.find((e) => e.posterUrl) ||
          sortedEps.find((e) => e.backdropUrl) ||
          sortedEps[0];
        let unwatchedCount = 0;
        for (const ep of sortedEps) {
          const p = progressMap[ep.id];
          const dur = ep.durationSec || p?.durationSec || 0;
          const isWatched = Boolean(
            p && (p.watched === true || (dur > 0 && (p.positionSec || 0) >= dur * 0.9))
          );
          if (!isWatched) unwatchedCount += 1;
        }
        return {
          seriesKey,
          seriesName: (rep.seriesName || rep.title).trim(),
          representative: rep,
          seasonCount: seasons.size,
          episodeCount: sortedEps.length,
          episodes: sortedEps,
          unwatchedCount,
        };
      })
      .sort(
        (a, b) =>
          (a.representative.year || 9999) - (b.representative.year || 9999) ||
          FR_BASE_COLLATOR.compare(a.seriesName, b.seriesName)
      );

    let watchedMovieCount = 0;
    for (const mv of sortedMovies) {
      const p = progressMap[mv.id];
      const dur = mv.durationSec || p?.durationSec || 0;
      if (p && (p.watched === true || (dur > 0 && (p.positionSec || 0) >= dur * 0.9))) {
        watchedMovieCount += 1;
      }
    }

    const posterUrl =
      sortedMovies.find((m) => m.posterUrl)?.posterUrl ||
      sortedMovies.find((m) => m.backdropUrl)?.backdropUrl ||
      seriesGroups.find((s) => s.representative.posterUrl)?.representative.posterUrl ||
      '';

    const backdropUrl =
      sortedMovies.find((m) => m.backdropUrl)?.backdropUrl ||
      sortedMovies.find((m) => m.posterUrl)?.posterUrl ||
      posterUrl;

    const firstSynopsis =
      sortedMovies.find((m) => m.description && m.description.trim().length > 20)?.description ||
      '';

    collections.push({
      id,
      key: bucket.key,
      title: bucket.title,
      description: firstSynopsis,
      posterUrl,
      backdropUrl,
      yearRangeLabel,
      startYear,
      endYear,
      genres,
      categories,
      movies: sortedMovies,
      albums: matchingAlbums,
      seriesGroups,
      watchedMovieCount,
      totalItemsCount: sortedMovies.length + matchingAlbums.length + seriesGroups.length,
      isExplicit: bucket.isExplicit,
    });
  }

  return collections.sort((a, b) => {
    if (b.movies.length !== a.movies.length) return b.movies.length - a.movies.length;
    return FR_BASE_COLLATOR.compare(a.title, b.title);
  });
}

export function findCollectionForMedia(
  collections: MediaCollectionGroup[],
  item: Pick<MediaItem, 'id' | 'seriesName'>
): MediaCollectionGroup | null {
  for (const col of collections) {
    if (col.movies.some((m) => m.id === item.id)) return col;
    if (col.albums.some((a) => a.id === item.id)) return col;
    if (
      col.seriesGroups.some(
        (sg) =>
          sg.representative.id === item.id || sg.episodes.some((ep) => ep.id === item.id)
      )
    ) {
      return col;
    }
  }
  return null;
}

const SHELF_CATEGORY_LABELS: Record<MediaCategory, string> = {
  Film: 'Films',
  Séries: 'Séries',
  Documentaire: 'Documentaires',
  Animation: 'Animation',
  Musique: 'Musique',
  Podcast: 'Podcasts',
  Personnel: 'Archives personnelles',
};

export const RECENT_SHELF_LIMIT = 70;

export interface LibraryShelfEntry {
  key: string;
  item: MediaItem;
  seriesGroup?: DisplayMediaGroup;
  seasonNumber?: number;
  seasonEpisodeCount?: number;
  addedAtMs: number;
}

export interface LibraryShelf {
  id: string;
  title: string;
  category: MediaCategory;
  genre: string;
  filterKind?:
    | 'recent-films'
    | 'recent-series'
    | 'recent-seasons'
    | 'all-series'
    | 'holiday'
    | 'remembrance'
    | 'valentine'
    | 'halloween'
    | 'source'
    | 'genre';
  itemIds?: string[];
  entries: LibraryShelfEntry[];
  latestAddedAtMs: number;
}

function normalizeHolidaySearchText(raw?: string | null): string {
  return String(raw || '')
    .replace(/([a-z\u00e0-\u00ff])([A-Z\u00c0-\u00df])/g, '$1 $2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`´]/g, ' ')
    .replace(/[._\-:/\\|()[\],!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const HOLIDAY_GENRE_REGEX =
  /\b(noel|noelle|temps des fetes|fetes|christmas|xmas|x mas|fetes de noel|films? de noel|films? des fetes|christmas movies?|holiday|holidays)\b/;

const HOLIDAY_FOLDER_REGEX =
  /\b(noel|noelle|temps des fetes|fetes|fetes de noel|films? de noel|films? des fetes|telefilms? de noel|telefilms? des fetes|special noel|special fetes|christmas|xmas|x mas|christmas movies?|holiday movies?|holidays?)\b/;

const HOLIDAY_TITLE_REGEX =
  /\b(noel|noelle|christmas|xmas|x mas|temps des fetes|joyeuses fetes|pere noel|mere noel|papa noel|saint nicolas|santa claus|the santa clause|santa clause|bad santa|secret santa|dear santa|santa baby|santa paws|santa buddies|get santa|santa with muscles|santa s slay|mrs claus|mrs santa|fred claus|grinch|scrooge|scrooged|fantomes en fete|krampus|reveillon|jour de l an|joyeux noel|merry christmas|merry madagascar|joyeux madagascar|happy holidays?|drole de noel|maman j ai (?:encore )?rate l avion|maman je m occupe des mechants|home alone|polar express|pole express|boreal express|etrange noel|nightmare before christmas|casse noisette|nutcracker|rudolph the red nosed|rudolph le renne|frosty the snowman|frosty le bonhomme|jack frost|miracle sur la 34(?:e|eme)?|miracle on 34th|love actually|the holiday|holiday inn|last holiday|holiday rush|holidate|red one|violent night|violente nuit|arthur christmas|mission noel|christmas chronicles|chroniques de noel|calendrier de l avent|advent calendar|lutin de noel|lutins de noel|buddy le lutin|buddy l elfe|nico le petit renne|petit renne|jingle all the way|la course au jouet|candy cane lane|sapin de noel|le sapin a les boules|sapin a les boules|white christmas|christmas carol|cantique de noel|boule de neige|snow globe|feliz navidad|yuletide|la princesse de chicago|princess switch|joyeux bordel|office christmas party|happiest season|flocons d amour|let it snow|que souffle la romance|single all the way|love hard|voisin contre voisin|deck the halls|tout sauf en famille|four christmases|la vie est belle|its a wonderful life|it s a wonderful life|famille de coeur|the family man|esprit de famille|the family stone|l amour a tout prix|while you were sleeping|un amour a new york|serendipity|bad moms 2|retour de papa 2|daddy s home 2|the night before|piege de cristal|die hard|gremlins|les cinq legendes|rise of the guardians|shrek the halls|shrek joyeuses fetes|trolls holiday|special fetes|la guerre des tuques|snowtime|la course des tuques|homme qui inventa noel|bonhomme de neige|the snowman)\b/;

const HOLIDAY_DESCRIPTION_REGEX =
  /\b(noel|noelle|christmas|xmas|x mas|temps des fetes|fetes de fin d annee|fetes de noel|joyeuses fetes|pere noel|mere noel|papa noel|santa claus|north pole|pole nord|reveillon|veille de noel|soir de noel|matin de noel|nuit de noel|jour de noel|magie de noel|esprit de noel|miracle de noel|vacances de noel|sapin de noel|cadeaux? de noel|magie des fetes|esprit des fetes|holiday season|holiday spirit|festive season|christmas eve|christmas spirit|christmas morning|christmas magic|christmas day|christmas time)\b/;

/**
 * Visible strictly from December 1 (month 11) through January 31 (month 0) every year;
 * hidden starting February 1 through November 30.
 */
export function isHolidaySeasonActive(referenceNowMs = Date.now()): boolean {
  const date = new Date(referenceNowMs);
  if (!Number.isFinite(date.getTime())) return false;
  const month = date.getMonth();
  return month === 11 || month === 0;
}

export function isHolidayChristmasMovie(
  item: Pick<
    MediaItem,
    | 'id'
    | 'title'
    | 'subtitle'
    | 'description'
    | 'genre'
    | 'category'
    | 'mediaKind'
    | 'seriesName'
    | 'seasonNumber'
    | 'episodeNumber'
    | 'sourcePath'
    | 'sourceFolderId'
    | 'sourceLabel'
    | 'originType'
    | 'isSample'
    | 'filename'
    | 'collectionName'
  >
): boolean {
  if (isSeriesCatalogEntry(item as MediaItem)) return false;
  if (item.mediaKind === 'audio') return false;
  const category = item.category || 'Film';
  if (category !== 'Film' && category !== 'Animation') return false;

  const primaryGenre = getPrimaryShelfGenre(item);
  const mediaGenre = getMediaGenre(item);
  const genreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre].filter(Boolean).join(' ')
  );
  if (genreHaystack && HOLIDAY_GENRE_REGEX.test(genreHaystack)) {
    return true;
  }

  const folderHaystack = normalizeHolidaySearchText(
    [...splitPathDirectories(item.sourcePath || ''), item.sourceLabel].filter(Boolean).join(' ')
  );
  if (folderHaystack && HOLIDAY_FOLDER_REGEX.test(folderHaystack)) {
    return true;
  }

  const titleHaystack = normalizeHolidaySearchText(
    [item.title, item.subtitle, item.collectionName, item.filename].filter(Boolean).join(' ')
  );
  if (titleHaystack && HOLIDAY_TITLE_REGEX.test(titleHaystack)) {
    return true;
  }

  const cleanTitle = normalizeHolidaySearchText(item.title);
  if (
    cleanTitle === 'klaus' ||
    /^klaus\s+(?:(?:19|20)\d{2}|le secret|1080p|720p|4k|french|truefrench|multi|bluray|web)/.test(
      cleanTitle
    ) ||
    cleanTitle === 'spirited' ||
    /^spirited\s+(?:202\d|1080p|720p|4k|french|multi|web)/.test(cleanTitle) ||
    cleanTitle === 'elf' ||
    cleanTitle === 'elfe' ||
    /^(?:elf|elfe)\s+(?:(?:19|20)\d{2}|1080p|720p|4k|french|truefrench|multi|bluray|web)/.test(
      cleanTitle
    )
  ) {
    return true;
  }

  const descHaystack = normalizeHolidaySearchText(item.description);
  if (descHaystack && HOLIDAY_DESCRIPTION_REGEX.test(descHaystack)) {
    return true;
  }

  return false;
}

const HOLIDAY_KNOWN_SERIES_TITLES_REGEX =
  /\b(home for christmas|hjem til jul|merry happy whatever|the santa clauses|super noel la serie|hawkeye|how to ruin christmas|christmas flow|a storm for christmas|tempete de noel|over christmas|uberweihnachten|three days of christmas|trois noels|dash lily|dash and lily|a charlie brown christmas|olaf presents|guardians of the galaxy holiday special|les gardiens de la galaxie joyeuses fetes)\b/;

export function isHolidayChristmasSeries(
  item: Pick<
    MediaItem,
    | 'id'
    | 'title'
    | 'subtitle'
    | 'description'
    | 'genre'
    | 'category'
    | 'mediaKind'
    | 'seriesName'
    | 'seasonNumber'
    | 'episodeNumber'
    | 'sourcePath'
    | 'sourceFolderId'
    | 'sourceLabel'
    | 'originType'
    | 'isSample'
    | 'filename'
    | 'collectionName'
  >
): boolean {
  if (!isSeriesCatalogEntry(item as MediaItem)) return false;
  if (item.mediaKind === 'audio') return false;

  const primaryGenre = getPrimaryShelfGenre(item);
  const mediaGenre = getMediaGenre(item);
  const genreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre].filter(Boolean).join(' ')
  );
  if (genreHaystack && HOLIDAY_GENRE_REGEX.test(genreHaystack)) {
    return true;
  }

  const folderHaystack = normalizeHolidaySearchText(
    [...splitPathDirectories(item.sourcePath || ''), item.sourceLabel].filter(Boolean).join(' ')
  );
  if (folderHaystack && HOLIDAY_FOLDER_REGEX.test(folderHaystack)) {
    return true;
  }

  const seriesTitleHaystack = normalizeHolidaySearchText(
    [item.seriesName, item.title, item.collectionName, item.filename].filter(Boolean).join(' ')
  );
  if (
    seriesTitleHaystack &&
    (HOLIDAY_TITLE_REGEX.test(seriesTitleHaystack) ||
      HOLIDAY_KNOWN_SERIES_TITLES_REGEX.test(seriesTitleHaystack))
  ) {
    return true;
  }

  const cleanTitle = normalizeHolidaySearchText(item.seriesName || item.title);
  if (
    cleanTitle === 'elves' ||
    cleanTitle === 'les lutins' ||
    /^(?:elves|les lutins)\s+(?:202\d|s\d+)/.test(cleanTitle)
  ) {
    return true;
  }

  const descHaystack = normalizeHolidaySearchText(item.description);
  if (descHaystack && HOLIDAY_DESCRIPTION_REGEX.test(descHaystack)) {
    return true;
  }

  return false;
}

const REMEMBRANCE_EXPLICIT_FOLDER_REGEX =
  /\b(jour du souvenir|remembrance|remembrance day|war true story|guerre true story|guerre histoire vraie|films de guerre histoire vraie)\b/;

const REMEMBRANCE_EXCLUDED_GENRE_REGEX =
  /\b(science fiction|sci fi|fantastique|fantasy|horreur|horror|comedie|comedy|animation|anime|western|musical|romance)\b/;

const REMEMBRANCE_EXCLUDED_TITLE_REGEX =
  /\b(star wars|world war z|tropic thunder|tonnerre sous les tropiques|rambo|inglourious basterds|starship troopers|pacific rim|warcraft|captain america|wonder woman|edge of tomorrow|tomorrow war|transformers|g i joe|avengers|godzilla)\b/;

const REMEMBRANCE_WAR_SIGNAL_REGEX =
  /\b(guerre|war|wwi|wwii|ww1|ww2|premiere guerre|seconde guerre|deuxieme guerre|world war|bataille|battle|soldat|soldats|soldier|soldiers|armee|army|marines|navy seals|seal team|regiment|bataillon|battalion|platoon|commando|commandos|debarquement|normandie|normandy|d day|pearl harbor|dunkerque|dunkirk|stalingrad|iwo jima|okinawa|verdun|vimy|gallipoli|passchendaele|vietnam|irak|iraq|afghanistan|mogadiscio|mogadishu|somalie|somalia|sniper|porte avions|sous marin|u boat|resistance|maquis|camp de concentration|auschwitz|holocaust|holocauste|tranchees|trenches|infanterie|infantry|parachutiste|paratrooper|airborne|militaire|military)\b/;

const REMEMBRANCE_TRUE_STORY_SIGNAL_REGEX =
  /\b(true story|based on a true story|based on true events|inspired by a true story|inspired by true events|real life|actual events|true account|historical account|biographical|biopic|histoire vraie|tire d une histoire vraie|inspire d une histoire vraie|inspire de faits reels|base sur une histoire vraie|base sur des faits reels|faits reels|fait reel|veritable histoire|d apres une histoire vraie|d apres des faits reels)\b/;

const REMEMBRANCE_KNOWN_WAR_TRUE_STORY_TITLES_REGEX =
  /\b(hacksaw ridge|tu ne tueras point|dunkirk|dunkerque|black hawk down|la chute du faucon noir|american sniper|lone survivor|du sang et des larmes|13 hours|thirteen hours|zero dark thirty|schindler s list|la liste de schindler|the pianist|le pianiste|darkest hour|les heures sombres|unbroken|we were soldiers|nous etions soldats|flags of our fathers|memoires de nos peres|letters from iwo jima|lettres d iwo jima|midway|tora tora tora|patton|valkyrie|walkyrie|operation mincemeat|anthropoid|defiance|les insurges|hotel rwanda|the imitation game|imitation game|joyeux noel|indigenes|la rafle|downfall|der untergang|the longest day|le jour le plus long|a bridge too far|un pont trop loin|the great escape|la grande evasion|gettysburg|passchendaele|hyena road|greyhound|uss greyhound|devotion|the outpost|assaut sur l avant poste|12 strong|horse soldiers|rescue dawn|born on the fourth of july|ne un 4 juillet|the zone of interest|la zone d interet|warfare|enemy at the gates|the covenant|platoon|empire of the sun|l empire du soleil|the killing fields|la dechirure|gallipoli|courage under fire|a l epreuve du feu|the thin red line|la ligne rouge|das boot|mosul|kilo two bravo|kajaki|the forgotten battle|la bataille oubliee|narvik|the 12th man|le 12e homme|max manus|flame & citron|flammen & citronen|son of saul|le fils de saul|the railway man|les voies du destin|unbroken path to redemption|megan leavey|thank you for your service|taking chance|the siege of jadotville|danger close|brest fortress|the eagle has landed|the battle of britain|bataille d angleterre|the dam busters|briseurs de barrages|sand castle|jarhead|all quiet on the western front|a l ouest rien de nouveau|1917)\b/;

/**
 * Visible strictly from November 1 through November 14 every year;
 * hidden starting November 15 through October 31.
 */
export function isRemembranceSeasonActive(referenceNowMs = Date.now()): boolean {
  const date = new Date(referenceNowMs);
  if (!Number.isFinite(date.getTime())) return false;
  const month = date.getMonth();
  const day = date.getDate();
  return month === 10 && day >= 1 && day <= 14;
}

export function isRemembranceWarTrueStoryMovie(
  item: Pick<
    MediaItem,
    | 'id'
    | 'title'
    | 'subtitle'
    | 'description'
    | 'genre'
    | 'category'
    | 'mediaKind'
    | 'seriesName'
    | 'seasonNumber'
    | 'episodeNumber'
    | 'sourcePath'
    | 'sourceFolderId'
    | 'sourceLabel'
    | 'originType'
    | 'isSample'
    | 'filename'
    | 'collectionName'
  >
): boolean {
  if (isSeriesCatalogEntry(item as MediaItem)) return false;
  if (item.mediaKind === 'audio') return false;
  const category = item.category || 'Film';
  if (category !== 'Film') return false;

  const primaryGenre = getPrimaryShelfGenre(item);
  const mediaGenre = getMediaGenre(item);
  const genreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre].filter(Boolean).join(' ')
  );
  const titleHaystack = normalizeHolidaySearchText(
    [item.title, item.subtitle, item.collectionName, item.filename].filter(Boolean).join(' ')
  );

  if (REMEMBRANCE_EXCLUDED_TITLE_REGEX.test(titleHaystack)) {
    return false;
  }
  if (genreHaystack && REMEMBRANCE_EXCLUDED_GENRE_REGEX.test(genreHaystack)) {
    return false;
  }

  const folderOrGenreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre, item.sourcePath, item.sourceLabel]
      .filter(Boolean)
      .join(' ')
  );
  if (folderOrGenreHaystack && REMEMBRANCE_EXPLICIT_FOLDER_REGEX.test(folderOrGenreHaystack)) {
    return true;
  }

  if (titleHaystack && REMEMBRANCE_KNOWN_WAR_TRUE_STORY_TITLES_REGEX.test(titleHaystack)) {
    return true;
  }

  const cleanTitle = normalizeHolidaySearchText(item.title);
  if (
    cleanTitle === 'la chute' ||
    /^la chute\s+2004$/.test(cleanTitle) ||
    cleanTitle === 'glory' ||
    /^glory\s+1989$/.test(cleanTitle) ||
    cleanTitle === 'la ruse' ||
    /^invincible\s+2014$/.test(cleanTitle)
  ) {
    return true;
  }

  const descHaystack = normalizeHolidaySearchText(item.description);
  const fullText = [genreHaystack, folderOrGenreHaystack, titleHaystack, descHaystack]
    .filter(Boolean)
    .join(' ');
  if (!fullText) return false;

  const hasWarSignal = REMEMBRANCE_WAR_SIGNAL_REGEX.test(fullText);
  if (!hasWarSignal) return false;

  return REMEMBRANCE_TRUE_STORY_SIGNAL_REGEX.test(fullText);
}

const REMEMBRANCE_KNOWN_WAR_TRUE_STORY_SERIES_REGEX =
  /\b(band of brothers|freres d armes|the pacific|masters of the air|generation kill|sas rogue heroes|generation war|unsere mutter unsere vater|nos meres nos peres|the liberator|world war ii in colour|world war ii from the frontlines|greatest events of wwii in colour|wwii in hd|apocalypse la 2e guerre mondiale|apocalypse la 1re guerre mondiale|medal of honor|the long road home|our world war|the vietnam war|ken burns the civil war|five came back|valley of tears|vallee des larmes|anzacs|a small light|un petit rayon de lumiere|transatlantic|all the light we cannot see|toute la lumiere que nous ne pouvons voir|world on fire|the tattooist of auschwitz|le tatoueur d auschwitz|we were the lucky ones)\b/;

export function isRemembranceWarTrueStorySeries(
  item: Pick<
    MediaItem,
    | 'id'
    | 'title'
    | 'subtitle'
    | 'description'
    | 'genre'
    | 'category'
    | 'mediaKind'
    | 'seriesName'
    | 'seasonNumber'
    | 'episodeNumber'
    | 'sourcePath'
    | 'sourceFolderId'
    | 'sourceLabel'
    | 'originType'
    | 'isSample'
    | 'filename'
    | 'collectionName'
  >
): boolean {
  if (!isSeriesCatalogEntry(item as MediaItem)) return false;
  if (item.mediaKind === 'audio') return false;

  const primaryGenre = getPrimaryShelfGenre(item);
  const mediaGenre = getMediaGenre(item);
  const genreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre].filter(Boolean).join(' ')
  );
  const titleHaystack = normalizeHolidaySearchText(
    [item.seriesName, item.title, item.collectionName, item.filename].filter(Boolean).join(' ')
  );

  if (REMEMBRANCE_EXCLUDED_TITLE_REGEX.test(titleHaystack)) {
    return false;
  }
  if (genreHaystack && REMEMBRANCE_EXCLUDED_GENRE_REGEX.test(genreHaystack)) {
    return false;
  }

  const folderOrGenreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre, item.sourcePath, item.sourceLabel]
      .filter(Boolean)
      .join(' ')
  );
  if (folderOrGenreHaystack && REMEMBRANCE_EXPLICIT_FOLDER_REGEX.test(folderOrGenreHaystack)) {
    return true;
  }

  if (
    titleHaystack &&
    (REMEMBRANCE_KNOWN_WAR_TRUE_STORY_SERIES_REGEX.test(titleHaystack) ||
      REMEMBRANCE_KNOWN_WAR_TRUE_STORY_TITLES_REGEX.test(titleHaystack))
  ) {
    return true;
  }

  const descHaystack = normalizeHolidaySearchText(item.description);
  const fullText = [genreHaystack, folderOrGenreHaystack, titleHaystack, descHaystack]
    .filter(Boolean)
    .join(' ');
  if (!fullText) return false;

  const hasWarSignal = REMEMBRANCE_WAR_SIGNAL_REGEX.test(fullText);
  if (!hasWarSignal) return false;

  return REMEMBRANCE_TRUE_STORY_SIGNAL_REGEX.test(fullText);
}

const VALENTINE_EXPLICIT_FOLDER_OR_GENRE_REGEX =
  /\b(saint valentin|st valentin|valentine|valentines|valentine s day|romance|romantique|film d amour|films d amour|comedie romantique|romantic comedy|romcom|amour|love story|love stories)\b/;

const VALENTINE_EXCLUDED_GENRE_REGEX =
  /\b(horreur|horror|slasher|gore|epouvante|zombie|guerre|war|documentaire|documentary|policier|crime)\b/;

const VALENTINE_EXCLUDED_TITLE_REGEX =
  /\b(saw|scream|terrifier|conjuring|annabelle|insidious|resident evil|final destination|destination finale|chucky|halloween|friday the 13th|vendredi 13|nightmare on elm street|my bloody valentine|meurtres a la saint valentin)\b/;

const VALENTINE_KNOWN_LOVE_TITLES_REGEX =
  /\b(titanic|the notebook|n oublie jamais|pretty woman|notting hill|coup de foudre a notting hill|dirty dancing|mon fantome d amour|love actually|bridget jones|la la land|p s i love you|me before you|avant toi|a star is born|romeo juliet|romeo et juliette|pride and prejudice|orgueil et prejuges|moulin rouge|le fabuleux destin d amelie poulain|jeux d enfants|nos etoiles contraires|the fault in our stars|500 days of summer|500 jours ensemble|eternal sunshine|when harry met sally|quand harry rencontre sally|sleepless in seattle|nuits blanches a seattle|you ve got mail|vous avez un message|crazy rich asians|the proposal|la proposition|how to lose a guy in 10 days|comment se faire larguer en 10 lecons|10 things i hate about you|10 bonnes raisons de te larguer|breakfast at tiffany s|casablanca|love story|before sunrise|before sunset|dear john|cher john|safe haven|un havre de paix|the vow|je te promets|about time|il etait temps|silver linings playbook|happiness therapy|palm springs|anyone but you|tout sauf toi|past lives|purple hearts|nos coeurs meurtris|a travers ma fenetre|a tous les garcons|to all the boys|marry me|ticket to paradise|portrait de la jeune fille en feu|out of africa|the english patient|le patient anglais|doctor zhivago|gone with the wind|autant en emporte le vent|the princess bride|princess bride|serendipity|un amour a new york|sweet home alabama|maid in manhattan|27 dresses|27 robes|the wedding planner|un mariage trop parfait|leap year|friends with benefits|sexe entre amis|no strings attached|sex friends|love rosie|a walk to remember|le temps d un automne|five feet apart|midnight sun|everything everything|the age of adaline|l age d adaline|blue valentine|the shape of water|la forme de l eau|sense and sensibility|raison et sentiments|jane eyre|wuthering heights|les hauts de hurlevent|l arnacoeur|un bonheur n arrive jamais seul|prete moi ta main|hors de prix|l amour dure trois ans|un homme a la hauteur|love at first sight|coup de foudre|it ends with us|jamais plus|the idea of you|l idee d etre avec toi)\b/;

const VALENTINE_DESCRIPTION_LOVE_REGEX =
  /\b(histoire d amour|grand amour|coup de foudre|tombe amoureux|tombe amoureuse|tombent amoureux|passion amoureuse|saint valentin|valentine s day|romance|love story|fall in love|falls in love|falling in love|true love|soulmate|soulmates|ame soeur|ames soeurs|triangle amoureux|love triangle|comedie romantique|romantic comedy|romantic drama)\b/;

/**
 * Visible strictly from February 1 through February 20 every year;
 * hidden starting February 21 through January 31.
 */
export function isValentineSeasonActive(referenceNowMs = Date.now()): boolean {
  const date = new Date(referenceNowMs);
  if (!Number.isFinite(date.getTime())) return false;
  const month = date.getMonth();
  const day = date.getDate();
  return month === 1 && day >= 1 && day <= 20;
}

export function isValentineLoveMovie(
  item: Pick<
    MediaItem,
    | 'id'
    | 'title'
    | 'subtitle'
    | 'description'
    | 'genre'
    | 'category'
    | 'mediaKind'
    | 'seriesName'
    | 'seasonNumber'
    | 'episodeNumber'
    | 'sourcePath'
    | 'sourceFolderId'
    | 'sourceLabel'
    | 'originType'
    | 'isSample'
    | 'filename'
    | 'collectionName'
  >
): boolean {
  if (isSeriesCatalogEntry(item as MediaItem)) return false;
  if (item.mediaKind === 'audio') return false;
  const category = item.category || 'Film';
  if (category !== 'Film') return false;

  const primaryGenre = getPrimaryShelfGenre(item);
  const mediaGenre = getMediaGenre(item);
  const titleHaystack = normalizeHolidaySearchText(
    [item.title, item.subtitle, item.collectionName, item.filename].filter(Boolean).join(' ')
  );
  if (titleHaystack && VALENTINE_EXCLUDED_TITLE_REGEX.test(titleHaystack)) {
    return false;
  }

  const folderOrGenreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre, item.sourcePath, item.sourceLabel]
      .filter(Boolean)
      .join(' ')
  );
  if (
    folderOrGenreHaystack &&
    /\b(saint valentin|st valentin|film d amour|films d amour)\b/.test(folderOrGenreHaystack)
  ) {
    return true;
  }

  const genreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre].filter(Boolean).join(' ')
  );
  const hasExplicitRomanceGenre = Boolean(
    folderOrGenreHaystack && VALENTINE_EXPLICIT_FOLDER_OR_GENRE_REGEX.test(folderOrGenreHaystack)
  );
  if (genreHaystack && VALENTINE_EXCLUDED_GENRE_REGEX.test(genreHaystack) && !hasExplicitRomanceGenre) {
    return false;
  }

  if (hasExplicitRomanceGenre) {
    return true;
  }

  if (titleHaystack && VALENTINE_KNOWN_LOVE_TITLES_REGEX.test(titleHaystack)) {
    return true;
  }

  const cleanTitle = normalizeHolidaySearchText(item.title);
  if (
    cleanTitle === 'ghost' ||
    /^ghost\s+1990$/.test(cleanTitle) ||
    cleanTitle === 'amelie' ||
    cleanTitle === 'un jour' ||
    cleanTitle === 'one day' ||
    cleanTitle === 'brooklyn'
  ) {
    return true;
  }

  const descHaystack = normalizeHolidaySearchText(item.description);
  if (descHaystack && VALENTINE_DESCRIPTION_LOVE_REGEX.test(descHaystack)) {
    return true;
  }

  return false;
}

const VALENTINE_KNOWN_LOVE_SERIES_REGEX =
  /\b(bridgerton|la chronique des bridgerton|queen charlotte|la reine charlotte|outlander|emily in paris|nobody wants this|heartstopper|normal people|maxton hall|virgin river|sweet magnolias|a l ombre des magnolias|jane the virgin|sex and the city|and just like that|gossip girl|gilmore girls|when calls the heart|le coeur a ses raisons|crash landing on you|business proposal|king the land|true beauty|hometown cha cha cha|my demon|marry my husband|the summer i turned pretty|l ete ou je suis devenue jolie|xo kitty|dash lily|dash and lily|modern love|lovesick|starstruck|fellow travelers|heated rivalry|my life with the walter boys|ma vie avec les walter boys|poldark|sanditon|les demoiselles du telephone|cable girls|velvet|love victor|young royals|pride and prejudice|orgueil et prejuges|sense and sensibility|jane eyre)\b/;

export function isValentineLoveSeries(
  item: Pick<
    MediaItem,
    | 'id'
    | 'title'
    | 'subtitle'
    | 'description'
    | 'genre'
    | 'category'
    | 'mediaKind'
    | 'seriesName'
    | 'seasonNumber'
    | 'episodeNumber'
    | 'sourcePath'
    | 'sourceFolderId'
    | 'sourceLabel'
    | 'originType'
    | 'isSample'
    | 'filename'
    | 'collectionName'
  >
): boolean {
  if (!isSeriesCatalogEntry(item as MediaItem)) return false;
  if (item.mediaKind === 'audio') return false;

  const primaryGenre = getPrimaryShelfGenre(item);
  const mediaGenre = getMediaGenre(item);
  const titleHaystack = normalizeHolidaySearchText(
    [item.seriesName, item.title, item.collectionName, item.filename].filter(Boolean).join(' ')
  );
  if (titleHaystack && VALENTINE_EXCLUDED_TITLE_REGEX.test(titleHaystack)) {
    return false;
  }

  const folderOrGenreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre, item.sourcePath, item.sourceLabel]
      .filter(Boolean)
      .join(' ')
  );
  if (
    folderOrGenreHaystack &&
    /\b(saint valentin|st valentin|film d amour|films d amour|serie d amour|series d amour)\b/.test(
      folderOrGenreHaystack
    )
  ) {
    return true;
  }

  const genreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre].filter(Boolean).join(' ')
  );
  const hasExplicitRomanceGenre = Boolean(
    folderOrGenreHaystack && VALENTINE_EXPLICIT_FOLDER_OR_GENRE_REGEX.test(folderOrGenreHaystack)
  );
  if (genreHaystack && VALENTINE_EXCLUDED_GENRE_REGEX.test(genreHaystack) && !hasExplicitRomanceGenre) {
    return false;
  }

  if (hasExplicitRomanceGenre) {
    return true;
  }

  if (
    titleHaystack &&
    (VALENTINE_KNOWN_LOVE_SERIES_REGEX.test(titleHaystack) ||
      VALENTINE_KNOWN_LOVE_TITLES_REGEX.test(titleHaystack))
  ) {
    return true;
  }

  const cleanTitle = normalizeHolidaySearchText(item.seriesName || item.title);
  if (cleanTitle === 'un jour' || cleanTitle === 'one day' || cleanTitle === 'heartland') {
    return true;
  }

  const descHaystack = normalizeHolidaySearchText(item.description);
  if (descHaystack && VALENTINE_DESCRIPTION_LOVE_REGEX.test(descHaystack)) {
    return true;
  }

  return false;
}

const HALLOWEEN_EXPLICIT_FOLDER_OR_GENRE_REGEX =
  /\b(halloween|horreur|horror|epouvante|slasher|gore|films d horreur|film d horreur|horror movies)\b/;

const HALLOWEEN_EXCLUDED_GENRE_REGEX =
  /\b(pour enfants|jeunesse|enfants|kids|animation|documentaire|documentary|romance|comedie romantique|musique|music|concert|podcast)\b/;

const HALLOWEEN_KNOWN_HORROR_TITLES_REGEX =
  /\b(halloween|the shining|shining|the exorcist|l exorciste|scream|a nightmare on elm street|les griffes de la nuit|friday the 13th|vendredi 13|conjuring|the conjuring|annabelle|insidious|sinister|the ring|le cercle|the grudge|pennywise|get out|hereditary|heredite|midsommar|the witch|babadook|the babadook|paranormal activity|poltergeist|carrie|psycho|psychose|the thing|evil dead|chucky|child s play|jeu d enfant|hellraiser|candyman|texas chainsaw massacre|massacre a la tronconneuse|final destination|destination finale|the nun|la nonne|m3gan|talk to me|la main|terrifier|maxxxine|nosferatu|dracula|frankenstein|the omen|la malediction|rosemary s baby|blair witch|the blair witch project|28 days later|28 jours plus tard|train to busan|dernier train pour busan|a quiet place|sans un bruit|the descent|martyrs|haute tension|lights out|dans le noir|happy death day|ready or not|wedding nightmare|trick r treat|the mist|pet sematary|simetierre|doctor sleep|longlegs|the substance|alien romulus|alien covenant|late night with the devil|sinners|my bloody valentine|meurtres a la saint valentin|jeepers creepers|the strangers|les intrus|hostel|the cabin in the woods|la cabane dans les bois|it follows|the autopsy of jane doe|the others|les autres|sixth sense|sixieme sens|sleepy hollow|the crow|suspiria)\b/;

const HALLOWEEN_DESCRIPTION_HORROR_REGEX =
  /\b(film d horreur|horror film|horror movie|epouvante|maison hantee|haunted house|esprit malefique|evil spirit|entite malefique|possession demoniaque|exorcisme|exorcism|tueur masque|masked killer|slasher|morts vivants|zombie|zombies|loup garou|werewolf|sorciere|sorcieres|malediction|nuit d halloween|halloween night|phenomenes paranormaux|paranormal|demoniaque|demonic)\b/;

/**
 * Visible strictly from October 1 through November 1 every year;
 * hidden starting November 2 through September 30.
 */
export function isHalloweenSeasonActive(referenceNowMs = Date.now()): boolean {
  const date = new Date(referenceNowMs);
  if (!Number.isFinite(date.getTime())) return false;
  const month = date.getMonth();
  const day = date.getDate();
  return (month === 9 && day >= 1 && day <= 31) || (month === 10 && day === 1);
}

export function isHalloweenHorrorMovie(
  item: Pick<
    MediaItem,
    | 'id'
    | 'title'
    | 'subtitle'
    | 'description'
    | 'genre'
    | 'category'
    | 'mediaKind'
    | 'seriesName'
    | 'seasonNumber'
    | 'episodeNumber'
    | 'sourcePath'
    | 'sourceFolderId'
    | 'sourceLabel'
    | 'originType'
    | 'isSample'
    | 'filename'
    | 'collectionName'
  >
): boolean {
  if (isSeriesCatalogEntry(item as MediaItem)) return false;
  if (item.mediaKind === 'audio') return false;
  const category = item.category || 'Film';
  if (category !== 'Film') return false;

  const primaryGenre = getPrimaryShelfGenre(item);
  const mediaGenre = getMediaGenre(item);
  const folderOrGenreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre, item.sourcePath, item.sourceLabel]
      .filter(Boolean)
      .join(' ')
  );
  const genreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre].filter(Boolean).join(' ')
  );

  const hasExplicitHorrorSignal = Boolean(
    folderOrGenreHaystack && HALLOWEEN_EXPLICIT_FOLDER_OR_GENRE_REGEX.test(folderOrGenreHaystack)
  );
  if (hasExplicitHorrorSignal) {
    return true;
  }

  if (genreHaystack && HALLOWEEN_EXCLUDED_GENRE_REGEX.test(genreHaystack)) {
    return false;
  }

  const titleHaystack = normalizeHolidaySearchText(
    [item.title, item.subtitle, item.collectionName, item.filename].filter(Boolean).join(' ')
  );
  if (titleHaystack && HALLOWEEN_KNOWN_HORROR_TITLES_REGEX.test(titleHaystack)) {
    return true;
  }

  const cleanTitle = normalizeHolidaySearchText(item.title);
  if (
    cleanTitle === 'ca' ||
    cleanTitle === 'ca chapitre 1' ||
    cleanTitle === 'ca chapitre 2' ||
    /^ca\s+(?:1990|2017|2019)$/.test(cleanTitle) ||
    cleanTitle === 'smile' ||
    /^smile\s+(?:2|202\d)$/.test(cleanTitle) ||
    cleanTitle === 'pearl' ||
    /^pearl\s+202\d$/.test(cleanTitle) ||
    cleanTitle === 'nope' ||
    /^nope\s+202\d$/.test(cleanTitle) ||
    cleanTitle === 'alien' ||
    /^alien\s+(?:1979|le huitieme passager)$/.test(cleanTitle) ||
    cleanTitle === 'saw' ||
    /^saw\s+(?:[2-9]|10|x|i+|legacy|the final chapter|200\d|201\d|202\d)\b/.test(cleanTitle)
  ) {
    return true;
  }

  const descHaystack = normalizeHolidaySearchText(item.description);
  if (descHaystack && HALLOWEEN_DESCRIPTION_HORROR_REGEX.test(descHaystack)) {
    return true;
  }

  return false;
}

const HALLOWEEN_KNOWN_HORROR_SERIES_REGEX =
  /\b(the walking dead|fear the walking dead|the ones who live|dead city|daryl dixon|american horror story|american horror stories|the haunting of hill house|the haunting of bly manor|midnight mass|sermons de minuit|the fall of the house of usher|la chute de la maison usher|stranger things|wednesday|mercredi|chilling adventures of sabrina|les nouvelles aventures de sabrina|penny dreadful|bates motel|hannibal|ash vs evil dead|supernatural|the x files|x files|twin peaks|castle rock|lovecraft country|servant|yellowjackets|interview with the vampire|entretien avec un vampire|mayfair witches|slasher|the strain|all of us are dead|sweet home|hellbound|marianne|black summer|z nation|izombie|santa clarita diet|true blood|the vampire diaries|vampire diaries|the originals|buffy the vampire slayer|buffy contre les vampires|grimm|channel zero|creepshow|tales from the crypt|les contes de la crypte|goosebumps|chair de poule|are you afraid of the dark|fais moi peur|cabinet of curiosities|le cabinet de curiosites|archive 81|the terror|locke key|swarm|grotesquerie|agatha all along|it welcome to derry|welcome to derry|scream queens|the last of us|brand new cherry flavor|the midnight club|wayward pines|les revenants|hemlock grove|castlevania)\b/;

export function isHalloweenHorrorSeries(
  item: Pick<
    MediaItem,
    | 'id'
    | 'title'
    | 'subtitle'
    | 'description'
    | 'genre'
    | 'category'
    | 'mediaKind'
    | 'seriesName'
    | 'seasonNumber'
    | 'episodeNumber'
    | 'sourcePath'
    | 'sourceFolderId'
    | 'sourceLabel'
    | 'originType'
    | 'isSample'
    | 'filename'
    | 'collectionName'
  >
): boolean {
  if (!isSeriesCatalogEntry(item as MediaItem)) return false;
  if (item.mediaKind === 'audio') return false;

  const primaryGenre = getPrimaryShelfGenre(item);
  const mediaGenre = getMediaGenre(item);
  const folderOrGenreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre, item.sourcePath, item.sourceLabel]
      .filter(Boolean)
      .join(' ')
  );
  const genreHaystack = normalizeHolidaySearchText(
    [primaryGenre, mediaGenre, item.genre].filter(Boolean).join(' ')
  );

  const hasExplicitHorrorSignal = Boolean(
    folderOrGenreHaystack && HALLOWEEN_EXPLICIT_FOLDER_OR_GENRE_REGEX.test(folderOrGenreHaystack)
  );
  if (hasExplicitHorrorSignal) {
    return true;
  }

  if (genreHaystack && HALLOWEEN_EXCLUDED_GENRE_REGEX.test(genreHaystack)) {
    return false;
  }

  const titleHaystack = normalizeHolidaySearchText(
    [item.seriesName, item.title, item.collectionName, item.filename].filter(Boolean).join(' ')
  );
  if (
    titleHaystack &&
    (HALLOWEEN_KNOWN_HORROR_SERIES_REGEX.test(titleHaystack) ||
      HALLOWEEN_KNOWN_HORROR_TITLES_REGEX.test(titleHaystack))
  ) {
    return true;
  }

  const cleanTitle = normalizeHolidaySearchText(item.seriesName || item.title);
  if (
    cleanTitle === 'from' ||
    /^from\s+(?:202\d|s\d+)/.test(cleanTitle) ||
    cleanTitle === 'evil' ||
    /^evil\s+(?:2019|202\d|s\d+)/.test(cleanTitle) ||
    cleanTitle === 'them' ||
    /^them\s+(?:202\d|s\d+)/.test(cleanTitle) ||
    cleanTitle === 'buffy' ||
    cleanTitle === 'angel' ||
    /^angel\s+(?:1999|s\d+)/.test(cleanTitle) ||
    cleanTitle === 'kingdom' ||
    /^kingdom\s+(?:2019|202\d|s\d+)/.test(cleanTitle)
  ) {
    return true;
  }

  const descHaystack = normalizeHolidaySearchText(item.description);
  if (descHaystack && HALLOWEEN_DESCRIPTION_HORROR_REGEX.test(descHaystack)) {
    return true;
  }

  return false;
}

export function getSourceFolderShelfLabel(
  item: Pick<
    MediaItem,
    'originType' | 'sourcePath' | 'sourceFolderId' | 'sourceLabel' | 'isSample'
  >
): string {
  if (!isHostFolderItem(item)) return '';
  const raw = (item.sourceLabel || '').trim();
  if (!raw) return '';
  const norm = normalizeDirectoryToken(raw);
  if (
    !norm ||
    GENERIC_ROOT_CONTAINERS.has(norm) ||
    GENERIC_SOURCE_LABELS.has(norm)
  ) {
    return '';
  }
  return raw;
}

export function getPrimaryShelfGenre(
  item: Pick<
    MediaItem,
    'genre' | 'sourcePath' | 'sourceFolderId' | 'sourceLabel' | 'originType' | 'isSample' | 'title' | 'seriesName' | 'filename' | 'category'
  > &
    Partial<Pick<MediaItem, 'mediaKind' | 'artistName' | 'collectionName'>>
): string {
  let raw = getMediaGenre(item);
  if (!raw) return '';
  if (/[,/|]/.test(raw)) {
    const firstPart = raw.split(/[,/|]/)[0]?.trim() || '';
    raw = firstPart ? formatGenreLabel(firstPart) : raw;
  }
  const norm = normalizeDirectoryToken(raw);
  if (GENERIC_ROOT_CONTAINERS.has(norm)) {
    return '';
  }
  if (norm === 'jeunesse' || norm === 'enfants' || norm === 'kids') {
    return 'Pour Enfants';
  }
  if (norm === normalizeDirectoryToken(item.category || '')) {
    return '';
  }
  return raw;
}

const parsedTimestampCache = new Map<string, number | null>();
const MAX_PARSED_TS_CACHE = 4000;

function parseTimestampCached(raw: string): number | null {
  const cached = parsedTimestampCache.get(raw);
  if (cached !== undefined) return cached;
  const parsed = Date.parse(raw);
  const val = Number.isFinite(parsed) ? parsed : null;
  if (parsedTimestampCache.size >= MAX_PARSED_TS_CACHE) {
    const first = parsedTimestampCache.keys().next().value;
    if (first !== undefined) parsedTimestampCache.delete(first);
  }
  parsedTimestampCache.set(raw, val);
  return val;
}

function getItemAddedTimestampMs(item: Pick<MediaItem, 'createdAt' | 'year'>): number {
  if (item.createdAt) {
    const parsed = parseTimestampCached(item.createdAt);
    if (parsed !== null) return parsed;
  }
  if (Number.isFinite(item.year) && item.year > 1900) {
    return Date.UTC(item.year, 0, 1);
  }
  return 0;
}

function getExactAddedTimestampMs(item: Pick<MediaItem, 'createdAt'>): number | null {
  if (!item.createdAt) return null;
  return parseTimestampCached(item.createdAt);
}

function normalizeSeriesLooseKey(raw?: string | null): string {
  return String(raw || '')
    .replace(/\(\s*(?:19\d{2}|20\d{2})\s*\)/g, ' ')
    .replace(/[._\-:]+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function extractExplicitBracketedSourceYear(
  item: Pick<MediaItem, 'filename' | 'sourcePath' | 'title'>,
  currentYear: number
): number {
  const maxValidYear = currentYear + 2;
  const regex = /[(\[]\s*((?:19\d{2}|20[0-3]\d))\s*[)\]]/g;
  const candidates = [item.filename, item.sourcePath, item.title];
  for (const raw of candidates) {
    if (!raw) continue;
    const matches = [...raw.matchAll(regex)];
    if (matches.length === 0) continue;
    const last = matches[matches.length - 1];
    const parsed = parseInt(last[1], 10);
    if (parsed >= 1888 && parsed <= maxValidYear) {
      return parsed;
    }
  }
  return 0;
}

function isYearExplicitOrVerified(
  item: Pick<MediaItem, 'year' | 'releaseDate' | 'yearVerified' | 'metadataSource' | 'filename' | 'sourcePath' | 'title'>,
  currentYear: number
): boolean {
  const maxValidYear = currentYear + 2;
  if (item.yearVerified === true || item.metadataSource === 'Manuel') return true;
  if (extractExplicitBracketedSourceYear(item, currentYear) > 0) return true;
  if (item.releaseDate) {
    const parsedRelease = parseIsoDateUtcMidday(item.releaseDate);
    if (parsedRelease && parsedRelease.year >= 1888 && parsedRelease.year <= maxValidYear) {
      return true;
    }
  }
  if (typeof item.year === 'number' && Number.isFinite(item.year)) {
    const rounded = Math.trunc(item.year);
    if (rounded >= 1888 && rounded <= maxValidYear && hasExplicitYearInSource(item as MediaItem, rounded)) {
      return true;
    }
  }
  return false;
}

function getEffectiveShelfSortYear(
  item: Pick<
    MediaItem,
    'year' | 'releaseDate' | 'yearVerified' | 'metadataSource' | 'filename' | 'sourcePath' | 'title'
  >,
  currentYear: number
): number {
  const maxValidYear = currentYear + 2;
  const parsedRawYear =
    typeof item.year === 'number' && Number.isFinite(item.year) ? Math.trunc(item.year) : 0;
  const validRawYear =
    parsedRawYear >= 1888 && parsedRawYear <= maxValidYear ? parsedRawYear : 0;
  const parsedRelease = item.releaseDate ? parseIsoDateUtcMidday(item.releaseDate) : null;
  const validReleaseYear =
    parsedRelease && parsedRelease.year >= 1888 && parsedRelease.year <= maxValidYear
      ? parsedRelease.year
      : 0;

  if (item.metadataSource === 'Manuel') {
    return validRawYear || validReleaseYear;
  }
  const explicitBracketedYear = extractExplicitBracketedSourceYear(item, currentYear);
  if (explicitBracketedYear > 0) {
    return explicitBracketedYear;
  }
  if (item.yearVerified === true) {
    return validRawYear || validReleaseYear;
  }
  if (validRawYear > 0 && hasExplicitYearInSource(item as MediaItem, validRawYear)) {
    return validRawYear;
  }
  if (validReleaseYear > 0) {
    return validReleaseYear;
  }
  return validRawYear;
}

function compareByCurrentYearDescendingThenRecent(
  yearA: number,
  addedMsA: number,
  titleA: string,
  yearB: number,
  addedMsB: number,
  titleB: string
): number {
  if (yearA !== yearB) {
    if (yearA === 0) return 1;
    if (yearB === 0) return -1;
    return yearB - yearA;
  }
  if (addedMsB !== addedMsA) return addedMsB - addedMsA;
  return FR_BASE_COLLATOR.compare(titleA, titleB);
}

function normalizeCoverArtDedupKey(rawUrl?: string | null): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    if (trimmed.includes('/api/covers/ext?')) {
      const parsed = new URL(trimmed, 'http://localhost');
      const innerUrl = parsed.searchParams.get('url');
      if (innerUrl) {
        const cleanInner = innerUrl.trim();
        try {
          const innerParsed = new URL(cleanInner);
          return `${innerParsed.origin}${innerParsed.pathname}`.toLowerCase();
        } catch {
          return cleanInner.toLowerCase();
        }
      }
    }
    const parsed = new URL(trimmed, 'http://localhost');
    if (parsed.origin === 'http://localhost') {
      return parsed.pathname.toLowerCase();
    }
    return `${parsed.origin}${parsed.pathname}`.toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}

export const SEASONAL_THEME_SHELF_IDS = [
  'seasonal::jour-du-souvenir',
  'seasonal::halloween',
  'seasonal::saint-valentin',
  'seasonal::temps-des-fetes',
] as const;

export type SeasonalThemeShelfIdValue = (typeof SEASONAL_THEME_SHELF_IDS)[number];

export interface SeasonalThemeMeta {
  id: SeasonalThemeShelfIdValue;
  kind: 'holiday' | 'valentine' | 'halloween' | 'remembrance';
  label: string;
  periodLabel: string;
  imageSrc: string;
}

export const SEASONAL_THEMES_META: readonly SeasonalThemeMeta[] = [
  {
    id: 'seasonal::temps-des-fetes',
    kind: 'holiday',
    label: 'Temps des Fêtes',
    periodLabel: '1 déc. – 31 janv.',
    imageSrc: '/seasonal/holiday.jpg',
  },
  {
    id: 'seasonal::saint-valentin',
    kind: 'valentine',
    label: 'Saint-Valentin',
    periodLabel: '1 fév. – 20 fév.',
    imageSrc: '/seasonal/valentine.jpg',
  },
  {
    id: 'seasonal::halloween',
    kind: 'halloween',
    label: 'Halloween',
    periodLabel: '1 oct. – 1 nov.',
    imageSrc: '/seasonal/halloween.jpg',
  },
  {
    id: 'seasonal::jour-du-souvenir',
    kind: 'remembrance',
    label: 'Jour du Souvenir',
    periodLabel: '1 nov. – 14 nov.',
    imageSrc: '/seasonal/remembrance.jpg',
  },
] as const;

export function isSeasonalThemeShelfId(
  shelfId?: string | null
): shelfId is SeasonalThemeShelfIdValue {
  return Boolean(
    shelfId && (SEASONAL_THEME_SHELF_IDS as readonly string[]).includes(shelfId)
  );
}

export function isSeasonalThemeActive(
  themeId: SeasonalThemeShelfIdValue,
  referenceNowMs = Date.now()
): boolean {
  switch (themeId) {
    case 'seasonal::temps-des-fetes':
      return isHolidaySeasonActive(referenceNowMs);
    case 'seasonal::saint-valentin':
      return isValentineSeasonActive(referenceNowMs);
    case 'seasonal::halloween':
      return isHalloweenSeasonActive(referenceNowMs);
    case 'seasonal::jour-du-souvenir':
      return isRemembranceSeasonActive(referenceNowMs);
    default:
      return false;
  }
}

export function doesItemMatchSeasonalThemeAuto(
  themeId: SeasonalThemeShelfIdValue,
  item: MediaItem,
  isSeriesGroup = false
): boolean {
  switch (themeId) {
    case 'seasonal::temps-des-fetes':
      return isSeriesGroup ? isHolidayChristmasSeries(item) : isHolidayChristmasMovie(item);
    case 'seasonal::saint-valentin':
      return isSeriesGroup ? isValentineLoveSeries(item) : isValentineLoveMovie(item);
    case 'seasonal::halloween':
      return isSeriesGroup ? isHalloweenHorrorSeries(item) : isHalloweenHorrorMovie(item);
    case 'seasonal::jour-du-souvenir':
      return isSeriesGroup
        ? isRemembranceWarTrueStorySeries(item)
        : isRemembranceWarTrueStoryMovie(item);
    default:
      return false;
  }
}

export function buildLibraryShelves(
  catalog: MediaItem[],
  progressMap: Record<string, { positionSec?: number; updatedAt?: number }> = {},
  referenceNowMs = Date.now(),
  seasonalExclusions: Record<string, string[]> = {},
  includeEmptyExcludedSeasonal = false,
  seasonalInclusions: Record<string, string[]> = {}
): LibraryShelf[] {
  const currentYear = new Date(referenceNowMs).getUTCFullYear();
  const topRecentShelves: LibraryShelf[] = [];
  const holidaySeasonActive = isHolidaySeasonActive(referenceNowMs);
  const remembranceSeasonActive = isRemembranceSeasonActive(referenceNowMs);
  const valentineSeasonActive = isValentineSeasonActive(referenceNowMs);
  const halloweenSeasonActive = isHalloweenSeasonActive(referenceNowMs);
  let hasSeasonalHolidayShelf = false;
  let hasSeasonalValentineShelf = false;
  let hasSeasonalHalloweenShelf = false;

  const excludedRemembranceIds = new Set(seasonalExclusions['seasonal::jour-du-souvenir'] || []);
  const excludedHalloweenIds = new Set(seasonalExclusions['seasonal::halloween'] || []);
  const excludedValentineIds = new Set(seasonalExclusions['seasonal::saint-valentin'] || []);
  const excludedHolidayIds = new Set(seasonalExclusions['seasonal::temps-des-fetes'] || []);

  const includedRemembranceIds = new Set(seasonalInclusions['seasonal::jour-du-souvenir'] || []);
  const includedHalloweenIds = new Set(seasonalInclusions['seasonal::halloween'] || []);
  const includedValentineIds = new Set(seasonalInclusions['seasonal::saint-valentin'] || []);
  const includedHolidayIds = new Set(seasonalInclusions['seasonal::temps-des-fetes'] || []);

  // Precompute grouped TV series so seasonal theme folders and series shelves share
  // identical 1-card-per-series grouping and full episode ID lists.
  const allSeriesItems = catalog.filter((item) => isSeriesCatalogEntry(item));
  const groupedAllSeries = groupCatalogSeriesForDisplay(allSeriesItems, progressMap);
  const newestAddedBySeries = new Map<string, number>();
  const recentSeriesLatestByKey = new Map<string, number>();
  const recentSeriesVerifiedYearByKey = new Map<string, number>();
  const recentSeriesFallbackYearByKey = new Map<string, number>();
  const seriesEpisodeIdsByKey = new Map<string, string[]>();
  const seriesEpisodesByKey = new Map<string, MediaItem[]>();

  for (const ep of allSeriesItems) {
    const sKey = normalizeSeriesKeyLocal(ep.seriesName || extractSeriesBaseName(ep)) || ep.id;
    const addedAtMs = getItemAddedTimestampMs(ep);
    newestAddedBySeries.set(sKey, Math.max(newestAddedBySeries.get(sKey) || 0, addedAtMs));

    let ids = seriesEpisodeIdsByKey.get(sKey);
    if (!ids) {
      ids = [];
      seriesEpisodeIdsByKey.set(sKey, ids);
    }
    ids.push(ep.id);

    let eps = seriesEpisodesByKey.get(sKey);
    if (!eps) {
      eps = [];
      seriesEpisodesByKey.set(sKey, eps);
    }
    eps.push(ep);

    const exactMs = getExactAddedTimestampMs(ep);
    if (exactMs === null) continue;
    const prevMs = recentSeriesLatestByKey.get(sKey) || 0;
    if (exactMs > prevMs) recentSeriesLatestByKey.set(sKey, exactMs);
    const epYear = getEffectiveShelfSortYear(ep, currentYear);
    if (epYear > 0) {
      if (isYearExplicitOrVerified(ep, currentYear)) {
        if (epYear > (recentSeriesVerifiedYearByKey.get(sKey) || 0)) {
          recentSeriesVerifiedYearByKey.set(sKey, epYear);
        }
      } else if (epYear > (recentSeriesFallbackYearByKey.get(sKey) || 0)) {
        recentSeriesFallbackYearByKey.set(sKey, epYear);
      }
    }
  }

  const anySeasonalActive =
    remembranceSeasonActive ||
    halloweenSeasonActive ||
    valentineSeasonActive ||
    holidaySeasonActive;

  const groupedSeriesForSeasonal = anySeasonalActive
    ? groupedAllSeries.map((group) => {
        const sKey =
          normalizeSeriesKeyLocal(group.item.seriesName || extractSeriesBaseName(group.item)) ||
          group.item.id;
        const episodeIds = seriesEpisodeIdsByKey.get(sKey) || [group.item.id];
        const episodes = seriesEpisodesByKey.get(sKey) || [group.item];
        const seriesTitle =
          group.item.seriesName || extractSeriesBaseName(group.item) || group.item.title;
        const mergedGenres = Array.from(
          new Set(
            episodes
              .map((ep) => (ep.genre || '').trim())
              .filter(Boolean)
          )
        ).join(', ');
        const seriesDescription =
          episodes.find(
            (ep) =>
              ep.description &&
              ep.description.trim() &&
              !ep.description.includes('vidéo importée')
          )?.description || group.item.description;
        const matchCandidate: MediaItem = {
          ...group.item,
          title: seriesTitle,
          seriesName: seriesTitle,
          subtitle: '',
          filename: '',
          genre: mergedGenres || group.item.genre,
          description: seriesDescription,
        };
        const sortYear =
          recentSeriesVerifiedYearByKey.get(sKey) ||
          recentSeriesFallbackYearByKey.get(sKey) ||
          getEffectiveShelfSortYear(group.item, currentYear);
        const addedAtMs =
          recentSeriesLatestByKey.get(sKey) ||
          newestAddedBySeries.get(sKey) ||
          getItemAddedTimestampMs(group.item);
        return {
          sKey,
          group,
          episodeIds,
          matchCandidate,
          sortYear,
          addedAtMs,
        };
      })
    : [];

  const buildSeasonalShelfEntries = (
    prefix: string,
    excludedIds: Set<string>,
    includedIds: Set<string>,
    matchesMovie: (item: MediaItem) => boolean,
    matchesSeries: (item: MediaItem) => boolean
  ) => {
    const entries: Array<LibraryShelfEntry & { sortYear: number }> = [];
    const matchingItemIds: string[] = [];

    for (const item of catalog) {
      if (item.mediaKind === 'audio' || item.category === 'Musique') continue;
      if (excludedIds.has(item.id)) continue;
      const manuallyIncluded =
        includedIds.has(item.id) &&
        !isSeriesCatalogEntry(item) &&
        !isSeriesForMediaEdit(item);
      if (!manuallyIncluded && !matchesMovie(item)) continue;
      const exactMs = getExactAddedTimestampMs(item);
      entries.push({
        key: `${prefix}-${item.id}`,
        item,
        addedAtMs: exactMs ?? getItemAddedTimestampMs(item),
        sortYear: getEffectiveShelfSortYear(item, currentYear),
      });
      matchingItemIds.push(item.id);
    }

    for (const seriesEntry of groupedSeriesForSeasonal) {
      if (seriesEntry.episodeIds.some((id) => excludedIds.has(id))) continue;
      const manuallyIncluded = seriesEntry.episodeIds.some((id) => includedIds.has(id));
      if (!manuallyIncluded && !matchesSeries(seriesEntry.matchCandidate)) continue;
      entries.push({
        key: `${prefix}-series-${seriesEntry.sKey}`,
        item: seriesEntry.group.item,
        seriesGroup: seriesEntry.group,
        addedAtMs: seriesEntry.addedAtMs,
        sortYear: seriesEntry.sortYear,
      });
      for (const id of seriesEntry.episodeIds) {
        matchingItemIds.push(id);
      }
    }

    entries.sort((a, b) =>
      compareByCurrentYearDescendingThenRecent(
        a.sortYear,
        a.addedAtMs,
        a.seriesGroup ? a.item.seriesName || a.item.title : a.item.title,
        b.sortYear,
        b.addedAtMs,
        b.seriesGroup ? b.item.seriesName || b.item.title : b.item.title
      )
    );

    const cleanEntries: LibraryShelfEntry[] = entries.map(
      ({ sortYear: _sortYear, ...entry }) => entry
    );
    return { cleanEntries, matchingItemIds };
  };

  // 0a. Seasonal "Jour du Souvenir" folder: visible ONLY from November 1 to November 14 every year,
  //     strictly hidden starting November 15, containing true-story war movies and series.
  if (remembranceSeasonActive) {
    const { cleanEntries, matchingItemIds } = buildSeasonalShelfEntries(
      'remembrance',
      excludedRemembranceIds,
      includedRemembranceIds,
      isRemembranceWarTrueStoryMovie,
      isRemembranceWarTrueStorySeries
    );
    if (
      cleanEntries.length > 0 ||
      (includeEmptyExcludedSeasonal && excludedRemembranceIds.size > 0)
    ) {
      topRecentShelves.push({
        id: 'seasonal::jour-du-souvenir',
        title: 'Jour du Souvenir',
        category: 'Film',
        genre: 'Guerre',
        filterKind: 'remembrance',
        itemIds: matchingItemIds,
        entries: cleanEntries,
        latestAddedAtMs:
          cleanEntries.length > 0
            ? Math.max(...cleanEntries.map((entry) => entry.addedAtMs))
            : referenceNowMs,
      });
    }
  }

  // 0a-bis. Seasonal "Halloween" folder: visible ONLY from October 1 to November 1 every year,
  //         strictly hidden starting November 2, containing horror movies and series.
  if (halloweenSeasonActive) {
    const { cleanEntries, matchingItemIds } = buildSeasonalShelfEntries(
      'halloween',
      excludedHalloweenIds,
      includedHalloweenIds,
      isHalloweenHorrorMovie,
      isHalloweenHorrorSeries
    );
    if (
      cleanEntries.length > 0 ||
      (includeEmptyExcludedSeasonal && excludedHalloweenIds.size > 0)
    ) {
      hasSeasonalHalloweenShelf = cleanEntries.length > 0;
      topRecentShelves.push({
        id: 'seasonal::halloween',
        title: 'Halloween',
        category: 'Film',
        genre: 'Horreur',
        filterKind: 'halloween',
        itemIds: matchingItemIds,
        entries: cleanEntries,
        latestAddedAtMs:
          cleanEntries.length > 0
            ? Math.max(...cleanEntries.map((entry) => entry.addedAtMs))
            : referenceNowMs,
      });
    }
  }

  // 0b. Seasonal "Saint-Valentin" folder: visible ONLY from February 1 to February 20 every year,
  //     strictly hidden starting February 21, containing love/romance movies and series.
  if (valentineSeasonActive) {
    const { cleanEntries, matchingItemIds } = buildSeasonalShelfEntries(
      'valentine',
      excludedValentineIds,
      includedValentineIds,
      isValentineLoveMovie,
      isValentineLoveSeries
    );
    if (
      cleanEntries.length > 0 ||
      (includeEmptyExcludedSeasonal && excludedValentineIds.size > 0)
    ) {
      hasSeasonalValentineShelf = cleanEntries.length > 0;
      topRecentShelves.push({
        id: 'seasonal::saint-valentin',
        title: 'Saint-Valentin',
        category: 'Film',
        genre: 'Romance',
        filterKind: 'valentine',
        itemIds: matchingItemIds,
        entries: cleanEntries,
        latestAddedAtMs:
          cleanEntries.length > 0
            ? Math.max(...cleanEntries.map((entry) => entry.addedAtMs))
            : referenceNowMs,
      });
    }
  }

  // 0c. Seasonal "Temps des Fêtes" folder: visible ONLY from December 1 to January 31 every year,
  //     strictly hidden starting February 1, containing Christmas & Holiday movies and series.
  if (holidaySeasonActive) {
    const { cleanEntries, matchingItemIds } = buildSeasonalShelfEntries(
      'holiday',
      excludedHolidayIds,
      includedHolidayIds,
      isHolidayChristmasMovie,
      isHolidayChristmasSeries
    );
    if (
      cleanEntries.length > 0 ||
      (includeEmptyExcludedSeasonal && excludedHolidayIds.size > 0)
    ) {
      hasSeasonalHolidayShelf = cleanEntries.length > 0;
      topRecentShelves.push({
        id: 'seasonal::temps-des-fetes',
        title: 'Temps des Fêtes',
        category: 'Film',
        genre: 'Noël',
        filterKind: 'holiday',
        itemIds: matchingItemIds,
        entries: cleanEntries,
        latestAddedAtMs:
          cleanEntries.length > 0
            ? Math.max(...cleanEntries.map((entry) => entry.addedAtMs))
            : referenceNowMs,
      });
    }
  }

  // 1. Show up to 70 movies (Film, standalone Animation, standalone Documentaire) ranked by release year
  //    descending from current year (e.g. 2026 -> 2025 -> 2024...), prioritizing verified/explicit years
  //    over unverified mtime fallbacks within the same year, then newest added on the server.
  const recentFilmEntries: Array<LibraryShelfEntry & { sortYear: number; isVerifiedYear: boolean }> = [];
  for (const item of catalog) {
    if (
      item.mediaKind === 'audio' ||
      isSeriesCatalogEntry(item) ||
      isSeriesForMediaEdit(item) ||
      Boolean(item.seriesName && item.seriesName.trim())
    ) {
      continue;
    }
    if (
      item.category !== 'Film' &&
      item.category !== 'Animation' &&
      item.category !== 'Documentaire'
    ) {
      continue;
    }
    const exactMs = getExactAddedTimestampMs(item);
    const sortYear = getEffectiveShelfSortYear(item, currentYear);
    if (exactMs === null && sortYear === 0) continue;
    recentFilmEntries.push({
      key: `recent-film-${item.id}`,
      item,
      addedAtMs: exactMs ?? getItemAddedTimestampMs(item),
      sortYear,
      isVerifiedYear: isYearExplicitOrVerified(item, currentYear),
    });
  }
  recentFilmEntries.sort((a, b) => {
    if (a.sortYear !== b.sortYear) {
      if (a.sortYear === 0) return 1;
      if (b.sortYear === 0) return -1;
      return b.sortYear - a.sortYear;
    }
    if (a.isVerifiedYear !== b.isVerifiedYear) {
      return a.isVerifiedYear ? -1 : 1;
    }
    if (b.addedAtMs !== a.addedAtMs) return b.addedAtMs - a.addedAtMs;
    return FR_BASE_COLLATOR.compare(a.item.title, b.item.title);
  });
  const currentYearFilmCount = recentFilmEntries.filter(
    (entry) => entry.sortYear >= currentYear
  ).length;
  const recentFilmDisplayLimit = Math.max(RECENT_SHELF_LIMIT, currentYearFilmCount);
  const cappedRecentFilms: LibraryShelfEntry[] = recentFilmEntries
    .slice(0, recentFilmDisplayLimit)
    .map(({ sortYear: _sortYear, isVerifiedYear: _isVerifiedYear, ...entry }) => entry);
  if (cappedRecentFilms.length > 0) {
    topRecentShelves.push({
      id: 'recent::films',
      title: 'Nouveautés Films',
      category: 'Film',
      genre: '',
      filterKind: 'recent-films',
      itemIds: cappedRecentFilms.map((e) => e.item.id),
      entries: cappedRecentFilms,
      latestAddedAtMs: Math.max(...cappedRecentFilms.map((e) => e.addedAtMs)),
    });
  }

  // 2. Rank TV series by the most recently added episode, and build Nouveautés Séries (year desc from current year)
  //    plus Nouvelles saisons ajoutées (Episode 1 only + series cover art, zero duplicate cover art).
  if (groupedAllSeries.length > 0) {
    const entries = groupedAllSeries
      .map((group) => {
        const key =
          normalizeSeriesKeyLocal(group.item.seriesName || extractSeriesBaseName(group.item)) ||
          group.item.id;
        return {
          key: `series-${group.item.id}`,
          item: group.item,
          seriesGroup: group,
          addedAtMs: newestAddedBySeries.get(key) || getItemAddedTimestampMs(group.item),
        };
      })
      .sort((a, b) => b.addedAtMs - a.addedAtMs);

    topRecentShelves.push({
      id: 'category::series',
      title: 'Séries',
      category: 'Séries',
      genre: '',
      filterKind: 'all-series',
      itemIds: allSeriesItems.map((item) => item.id),
      entries,
      latestAddedAtMs: entries[0]?.addedAtMs || 0,
    });
  }
  if (recentSeriesLatestByKey.size > 0) {
    const sortedRecentSeries = groupedAllSeries
      .filter((group) => {
        const sKey =
          normalizeSeriesKeyLocal(group.item.seriesName || extractSeriesBaseName(group.item)) ||
          group.item.id;
        return recentSeriesLatestByKey.has(sKey);
      })
      .map((group) => {
        const sKey =
          normalizeSeriesKeyLocal(group.item.seriesName || extractSeriesBaseName(group.item)) ||
          group.item.id;
        const maxSeriesYear =
          recentSeriesVerifiedYearByKey.get(sKey) ||
          recentSeriesFallbackYearByKey.get(sKey) ||
          getEffectiveShelfSortYear(group.item, currentYear);
        const displayItem =
          maxSeriesYear > 0 && group.item.year !== maxSeriesYear
            ? { ...group.item, year: maxSeriesYear }
            : group.item;
        return {
          key: `recent-series-${group.item.id}`,
          item: displayItem,
          seriesGroup: group,
          addedAtMs: recentSeriesLatestByKey.get(sKey) || 0,
          sortYear: maxSeriesYear,
        };
      })
      .sort((a, b) =>
        compareByCurrentYearDescendingThenRecent(
          a.sortYear,
          a.addedAtMs,
          a.item.seriesName || a.item.title,
          b.sortYear,
          b.addedAtMs,
          b.item.seriesName || b.item.title
        )
      );

    const recentSeriesEntries: LibraryShelfEntry[] = sortedRecentSeries
      .slice(0, RECENT_SHELF_LIMIT)
      .map(({ sortYear: _sortYear, ...entry }) => entry);

    if (recentSeriesEntries.length > 0) {
      const matchingEpisodeIds: string[] = [];
      for (const entry of recentSeriesEntries) {
        const sKey =
          normalizeSeriesKeyLocal(entry.item.seriesName || extractSeriesBaseName(entry.item)) ||
          entry.item.id;
        const ids = seriesEpisodeIdsByKey.get(sKey);
        if (ids) {
          for (const id of ids) matchingEpisodeIds.push(id);
        }
      }

      topRecentShelves.push({
        id: 'recent::series',
        title: 'Nouveautés Séries',
        category: 'Séries',
        genre: '',
        filterKind: 'recent-series',
        itemIds: matchingEpisodeIds,
        entries: recentSeriesEntries,
        latestAddedAtMs: Math.max(...recentSeriesEntries.map((e) => e.addedAtMs)),
      });
    }
  }

  // 3. Nouvelles saisons ajoutées (only Episode 1 qualifies & timestamps a season; inherits series cover art; zero duplicate cover art).
  if (allSeriesItems.length > 0) {
    const seriesArtByKey = new Map<string, { posterUrl: string; backdropUrl: string }>();
    const seriesArtByLooseKey = new Map<string, { posterUrl: string; backdropUrl: string }>();

    const registerSeriesArt = (
      rawName: string | undefined,
      fallbackId: string,
      posterUrl: string | undefined,
      backdropUrl: string | undefined
    ) => {
      if (!posterUrl && !backdropUrl) return;
      const sKey = normalizeSeriesKeyLocal(rawName) || fallbackId;
      const existing = seriesArtByKey.get(sKey) || { posterUrl: '', backdropUrl: '' };
      if (!existing.posterUrl && posterUrl) existing.posterUrl = posterUrl;
      if (!existing.backdropUrl && backdropUrl) existing.backdropUrl = backdropUrl;
      seriesArtByKey.set(sKey, existing);

      const loose = normalizeSeriesLooseKey(rawName);
      if (loose) {
        const existingLoose = seriesArtByLooseKey.get(loose) || { posterUrl: '', backdropUrl: '' };
        if (!existingLoose.posterUrl && posterUrl) existingLoose.posterUrl = posterUrl;
        if (!existingLoose.backdropUrl && backdropUrl) existingLoose.backdropUrl = backdropUrl;
        seriesArtByLooseKey.set(loose, existingLoose);
      }
    };

    for (const group of groupedAllSeries) {
      const seriesLabel = group.item.seriesName || extractSeriesBaseName(group.item);
      registerSeriesArt(
        seriesLabel,
        group.item.id,
        group.item.posterUrl,
        group.item.backdropUrl
      );
    }
    for (const ep of allSeriesItems) {
      const seriesLabel = ep.seriesName || extractSeriesBaseName(ep);
      registerSeriesArt(seriesLabel, ep.id, ep.posterUrl, ep.backdropUrl);
    }

    const seasonBuckets = new Map<
      string,
      {
        seriesKey: string;
        seasonNumber: number;
        episodes: MediaItem[];
        episodeOneItems: MediaItem[];
        episodeOneAddedMs: number | null;
        verifiedYear: number;
        fallbackYear: number;
      }
    >();

    for (const ep of allSeriesItems) {
      const sKey = normalizeSeriesKeyLocal(ep.seriesName || extractSeriesBaseName(ep)) || ep.id;
      const sNum =
        typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber) && ep.seasonNumber > 0
          ? Math.trunc(ep.seasonNumber)
          : 1;
      const bucketId = `${sKey}::s${sNum}`;
      let bucket = seasonBuckets.get(bucketId);
      if (!bucket) {
        bucket = {
          seriesKey: sKey,
          seasonNumber: sNum,
          episodes: [],
          episodeOneItems: [],
          episodeOneAddedMs: null,
          verifiedYear: 0,
          fallbackYear: 0,
        };
        seasonBuckets.set(bucketId, bucket);
      }
      bucket.episodes.push(ep);

      const isEpisodeOne =
        typeof ep.episodeNumber === 'number' &&
        Number.isFinite(ep.episodeNumber) &&
        Math.trunc(ep.episodeNumber) === 1;
      if (!isEpisodeOne) continue;

      const exactMs = getExactAddedTimestampMs(ep);
      if (exactMs === null) continue;

      bucket.episodeOneItems.push(ep);
      if (bucket.episodeOneAddedMs === null || exactMs > bucket.episodeOneAddedMs) {
        bucket.episodeOneAddedMs = exactMs;
      }
      const epYear = getEffectiveShelfSortYear(ep, currentYear);
      if (epYear > 0) {
        if (isYearExplicitOrVerified(ep, currentYear)) {
          if (epYear > bucket.verifiedYear) bucket.verifiedYear = epYear;
        } else if (epYear > bucket.fallbackYear) {
          bucket.fallbackYear = epYear;
        }
      }
    }

    const candidateSeasons = Array.from(seasonBuckets.values())
      .filter((bucket) => bucket.episodeOneItems.length > 0 && bucket.episodeOneAddedMs !== null)
      .map((bucket) => {
        let bestEp = bucket.episodeOneItems[0];
        let bestScore = -Infinity;
        for (const ep of bucket.episodeOneItems) {
          let score = 0;
          if (ep.posterUrl) score += 100;
          if (ep.backdropUrl) score += 40;
          if (score > bestScore) {
            bestScore = score;
            bestEp = ep;
          }
        }
        const displaySeriesName =
          (bestEp.seriesName && bestEp.seriesName.trim()) ||
          bucket.episodes.find((e) => e.seriesName && e.seriesName.trim())?.seriesName?.trim() ||
          extractSeriesBaseName(bestEp);
        const seriesArt =
          seriesArtByKey.get(bucket.seriesKey) ||
          seriesArtByLooseKey.get(normalizeSeriesLooseKey(displaySeriesName));
        const epPoster =
          bestEp.posterUrl ||
          bucket.episodeOneItems.find((e) => e.posterUrl)?.posterUrl ||
          '';
        const epBackdrop =
          bestEp.backdropUrl ||
          bucket.episodeOneItems.find((e) => e.backdropUrl)?.backdropUrl ||
          '';
        const seriesHasDedicatedPortrait = Boolean(
          seriesArt?.posterUrl && seriesArt.posterUrl !== seriesArt.backdropUrl
        );
        const epPosterIsJustBackdrop = Boolean(epPoster && epPoster === epBackdrop);
        const resolvedPoster =
          (epPoster && !(epPosterIsJustBackdrop && seriesHasDedicatedPortrait) ? epPoster : '') ||
          seriesArt?.posterUrl ||
          epPoster ||
          bucket.episodes.find((e) => e.posterUrl)?.posterUrl ||
          seriesArt?.backdropUrl ||
          '';
        const resolvedBackdrop =
          epBackdrop ||
          seriesArt?.backdropUrl ||
          bucket.episodes.find((e) => e.backdropUrl)?.backdropUrl ||
          resolvedPoster ||
          '';
        const maxSortYear =
          bucket.verifiedYear ||
          bucket.fallbackYear ||
          getEffectiveShelfSortYear(bestEp, currentYear);
        const repItem: MediaItem = {
          ...bestEp,
          seriesName: displaySeriesName,
          seasonNumber: bucket.seasonNumber,
          year: maxSortYear > 0 ? maxSortYear : bestEp.year,
          posterUrl: resolvedPoster,
          backdropUrl: resolvedBackdrop,
        };
        return {
          bucket,
          maxSortYear,
          addedAtMs: bucket.episodeOneAddedMs!,
          repItem,
          coverRaw: resolvedPoster || resolvedBackdrop,
        };
      })
      .sort((a, b) =>
        compareByCurrentYearDescendingThenRecent(
          a.maxSortYear,
          a.addedAtMs,
          a.repItem.seriesName || a.repItem.title,
          b.maxSortYear,
          b.addedAtMs,
          b.repItem.seriesName || b.repItem.title
        )
      );

    const seenCoverKeys = new Set<string>();
    const recentSeasonEntries: LibraryShelfEntry[] = [];
    const matchingSeasonEpisodeIds: string[] = [];

    for (const candidate of candidateSeasons) {
      const normalizedCover = normalizeCoverArtDedupKey(candidate.coverRaw);
      const dedupKey = normalizedCover || `no-cover:${candidate.bucket.seriesKey}`;
      if (seenCoverKeys.has(dedupKey)) continue;
      seenCoverKeys.add(dedupKey);

      recentSeasonEntries.push({
        key: `recent-season-${candidate.bucket.seriesKey}-s${candidate.bucket.seasonNumber}`,
        item: candidate.repItem,
        seasonNumber: candidate.bucket.seasonNumber,
        seasonEpisodeCount: candidate.bucket.episodes.length,
        addedAtMs: candidate.addedAtMs,
      });
      for (const ep of candidate.bucket.episodes) {
        matchingSeasonEpisodeIds.push(ep.id);
      }

      if (recentSeasonEntries.length >= RECENT_SHELF_LIMIT) break;
    }

    if (recentSeasonEntries.length > 0) {
      topRecentShelves.push({
        id: 'recent::seasons',
        title: 'Nouvelles saisons ajoutées',
        category: 'Séries',
        genre: '',
        filterKind: 'recent-seasons',
        itemIds: matchingSeasonEpisodeIds,
        entries: recentSeasonEntries,
        latestAddedAtMs: Math.max(...recentSeasonEntries.map((e) => e.addedAtMs)),
      });
    }
  }

  const buckets = new Map<
    string,
    {
      id: string;
      title: string;
      category: MediaCategory;
      genre: string;
      filterKind: 'source' | 'genre';
      rawItems: MediaItem[];
    }
  >();

  for (const item of catalog) {
    if (isSeriesCatalogEntry(item)) continue;
    const category: MediaCategory = item.category || 'Film';
    const categoryLabel = SHELF_CATEGORY_LABELS[category] || category;
    const hostItem = isHostFolderItem(item);

    let shelfTitle = '';
    let bucketGenre = '';
    let bucketFilterKind: 'source' | 'genre' = 'source';
    let id = '';

    if (hostItem) {
      const sourceLabel = getSourceFolderShelfLabel(item);
      shelfTitle = sourceLabel || categoryLabel;
      const normTitle = normalizeDirectoryToken(shelfTitle);
      bucketGenre = normTitle === normalizeDirectoryToken(categoryLabel) ? '' : shelfTitle;
      id = item.sourceFolderId
        ? `source::folder::${item.sourceFolderId}`
        : `source::${normTitle || category}`;
    } else {
      const genre = getPrimaryShelfGenre(item);
      if (
        hasSeasonalHolidayShelf &&
        genre &&
        HOLIDAY_GENRE_REGEX.test(normalizeHolidaySearchText(genre)) &&
        isHolidayChristmasMovie(item)
      ) {
        continue;
      }
      if (
        hasSeasonalValentineShelf &&
        genre &&
        /\b(saint valentin|st valentin|valentine|valentines)\b/.test(normalizeHolidaySearchText(genre)) &&
        isValentineLoveMovie(item)
      ) {
        continue;
      }
      if (
        hasSeasonalHalloweenShelf &&
        genre &&
        /\bhalloween\b/.test(normalizeHolidaySearchText(genre)) &&
        isHalloweenHorrorMovie(item)
      ) {
        continue;
      }
      shelfTitle = genre || categoryLabel;
      bucketGenre = genre;
      bucketFilterKind = genre ? 'genre' : 'source';
      id = genre ? `${category}::${genre}` : `source::${normalizeDirectoryToken(categoryLabel) || category}`;
    }

    if (
      hostItem &&
      hasSeasonalHolidayShelf &&
      HOLIDAY_GENRE_REGEX.test(normalizeHolidaySearchText(shelfTitle)) &&
      isHolidayChristmasMovie(item)
    ) {
      continue;
    }
    if (
      hostItem &&
      hasSeasonalValentineShelf &&
      /\b(saint valentin|st valentin|valentine|valentines)\b/.test(normalizeHolidaySearchText(shelfTitle)) &&
      isValentineLoveMovie(item)
    ) {
      continue;
    }
    if (
      hostItem &&
      hasSeasonalHalloweenShelf &&
      /\bhalloween\b/.test(normalizeHolidaySearchText(shelfTitle)) &&
      isHalloweenHorrorMovie(item)
    ) {
      continue;
    }

    let bucket = buckets.get(id);
    if (!bucket) {
      bucket = {
        id,
        title: shelfTitle,
        category,
        genre: bucketGenre,
        filterKind: bucketFilterKind,
        rawItems: [],
      };
      buckets.set(id, bucket);
    }
    bucket.rawItems.push(item);
  }

  const shelves: LibraryShelf[] = [];

  for (const bucket of buckets.values()) {
    const entries: LibraryShelfEntry[] = [];

    if (bucket.category === 'Séries') {
      const grouped = groupCatalogSeriesForDisplay(bucket.rawItems, progressMap);
      const maxCreatedBySeries = new Map<string, number>();
      for (const ep of bucket.rawItems) {
        const key = normalizeSeriesKeyLocal(ep.seriesName || extractSeriesBaseName(ep)) || ep.id;
        const ts = getItemAddedTimestampMs(ep);
        const prev = maxCreatedBySeries.get(key) || 0;
        if (ts > prev) maxCreatedBySeries.set(key, ts);
      }
      for (const group of grouped) {
        const sKey =
          normalizeSeriesKeyLocal(group.item.seriesName || extractSeriesBaseName(group.item)) ||
          group.item.id;
        entries.push({
          key: `series-${group.item.id}`,
          item: group.item,
          seriesGroup: group,
          addedAtMs: maxCreatedBySeries.get(sKey) || getItemAddedTimestampMs(group.item),
        });
      }
    } else {
      for (const item of bucket.rawItems) {
        entries.push({
          key: item.id,
          item,
          addedAtMs: getItemAddedTimestampMs(item),
        });
      }
    }

    entries.sort((a, b) => {
      if (b.addedAtMs !== a.addedAtMs) return b.addedAtMs - a.addedAtMs;
      const yearDiff = (b.item.year || 0) - (a.item.year || 0);
      if (yearDiff !== 0) return yearDiff;
      return FR_BASE_COLLATOR.compare(a.item.title, b.item.title);
    });

    if (entries.length === 0) continue;

    shelves.push({
      id: bucket.id,
      title: bucket.title,
      category: bucket.category,
      genre: bucket.genre,
      filterKind: bucket.filterKind,
      itemIds: bucket.rawItems.map((item) => item.id),
      entries,
      latestAddedAtMs: entries[0]?.addedAtMs || 0,
    });
  }

  shelves.sort((a, b) => {
    if (b.latestAddedAtMs !== a.latestAddedAtMs) return b.latestAddedAtMs - a.latestAddedAtMs;
    if (b.entries.length !== a.entries.length) return b.entries.length - a.entries.length;
    return FR_BASE_COLLATOR.compare(a.title, b.title);
  });

  const topShelfOrder: Record<string, number> = {
    'seasonal::jour-du-souvenir': 0,
    'seasonal::halloween': 1,
    'seasonal::saint-valentin': 2,
    'seasonal::temps-des-fetes': 3,
    'recent::films': 4,
    'recent::series': 5,
    'recent::seasons': 6,
    'category::series': 7,
  };
  topRecentShelves.sort((a, b) => (topShelfOrder[a.id] ?? 8) - (topShelfOrder[b.id] ?? 8));
  return [...topRecentShelves, ...shelves];
}


