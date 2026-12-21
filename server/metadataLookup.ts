import path from 'node:path';
import type { MediaCategory, MediaKind } from '../src/types/media.ts';
import {
  extractDirectoryMediaContext,
  isGenreOrCategoryDirectory,
} from '../src/utils/mediaOrganization.ts';

export interface ParsedFilenameInfo {
  cleanTitle: string;
  year?: number;
  seriesName?: string;
  artistName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  detectedCategory?: MediaCategory;
  detectedGenre?: string;
}
export type MetadataSourceName =
  | 'TMDB'
  | 'IMDb'
  | 'TVMaze'
  | 'iTunes'
  | 'AniList'
  | 'Deezer'
  | 'Wikipedia'
  | 'Wikidata';
export type MetadataSourcePreference =
  | 'auto'
  | 'tmdb'
  | 'imdb'
  | 'itunes'
  | 'tvmaze'
  | 'anilist'
  | 'deezer'
  | 'wikipedia';

export interface MetadataCandidate {
  id: string;
  title: string;
  year?: number;
  releaseDate?: string;
  category: MediaCategory;
  genre?: string;
  collectionName?: string;
  description: string;
  posterUrl: string;
  backdropUrl?: string;
  seriesName?: string;
  actors?: string[];
  source: MetadataSourceName;
  externalId?: string;
}

export function isTmdbConfigured(): boolean {
  return Boolean(getTmdbCredential());
}

export function getActiveOpenMetadataSources(): MetadataSourceName[] {
  return ['IMDb', 'TVMaze', 'iTunes', 'AniList', 'Deezer', 'Wikipedia', 'Wikidata'];
}

const RELEASE_NOISE_REGEX =
  /\b(2160p|1080p|720p|480p|4k|uhd|hdr|hdr10|dv|dolby|vision|bluray|bdrip|brrip|webrip|web[-.\s]?dl|hdrip|dvdrip|cam|ts|hdts|remux|x264|x265|h264|h265|hevc|av1|xvid|divx|10bit|aac|ac3|eac3|dts|dtshd|truehd|atmos|flac|mp3|french|truefrench|vff|vfq|vostfr|multi|subfrench|eng|vo|proper|repack|extended|unrated|directors\.?cut|complete)\b/gi;

const GENERIC_WRAPPER_DIR_REGEX =
  /^(?:season|saison|series|s|disc|disque|cd|part|partie|volume|vol)\s*\d+$|^(?:extras?|bonus|featurettes?|samples?|subs?|subtitles?|sous[-_\s]?titres?|video_ts|bdmv|stream|audio|tracks?|trailers?|bande[-_\s]?annonce)$/i;

const GENERIC_MEDIA_FILENAME_REGEX =
  /^(?:video|movie|film|media|main|feature|stream|track|audio|song|piste|episode|ep|disc|cd|part|partie|clip|output|recording|vid|mov|img)?[\s._-]*\d{0,4}$|^s\d{1,2}\s*e\d{1,3}$|^\d{1,2}x\d{1,3}$/i;

function normalizeBracketedYears(raw: string): string {
  return raw
    .replace(/\[\s*(19\d{2}|20[0-3]\d)\s*\]/g, ' $1 ')
    .replace(/\(\s*(19\d{2}|20[0-3]\d)\s*\)/g, ' $1 ');
}

export function extractExplicitYearFromText(raw: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = normalizeBracketedYears(raw)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\b(2160p|1080p|720p|480p|x264|x265|h264|h265)\b/gi, ' ');
  const matches = [...cleaned.matchAll(/\b(19\d{2}|20[0-3]\d)\b/g)];
  if (matches.length === 0) return undefined;
  const last = matches[matches.length - 1];
  const parsed = parseInt(last[1], 10);
  return parsed >= 1900 && parsed <= 2035 ? parsed : undefined;
}

function normalizeLookupText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeTitleSimilarityScore(query: string, candidateTitle: string): number {
  const nq = normalizeLookupText(query);
  const nc = normalizeLookupText(candidateTitle);
  if (!nq || !nc) return 0;
  if (nq === nc) return 120;

  // Strip common French/English wrapper tokens for closer core comparison
  const stripWrappers = (s: string) =>
    s
      .replace(/\b(?:le film|the movie|film|movie|part|partie|edition|integrale)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const sq = stripWrappers(nq);
  const sc = stripWrappers(nc);
  if (sq && sc && sq === sc) return 105;

  let score = 0;
  if (nc.startsWith(nq) || nq.startsWith(nc)) score += 55;
  else if (nc.includes(nq) || nq.includes(nc)) score += 40;

  const stop = new Set(['le', 'la', 'les', 'de', 'du', 'des', 'un', 'une', 'et', 'en', 'the', 'of', 'and', 'in', 'a', 'an']);
  const qTokens = (sq || nq).split(' ').filter((w) => w.length >= 2 && !stop.has(w));
  const cTokens = new Set((sc || nc).split(' ').filter((w) => w.length >= 2 && !stop.has(w)));
  if (qTokens.length > 0 && cTokens.size > 0) {
    let hits = 0;
    for (const t of qTokens) {
      if (cTokens.has(t)) hits += 1;
    }
    const recall = hits / qTokens.length;
    const precision = hits / cTokens.size;
    score += Math.round((recall * 0.7 + precision * 0.3) * 75);
  }
  return score;
}

function scoreImdbEntryMatch(opts: {
  query: string;
  candidateTitle: string;
  qid?: string;
  qLabel?: string;
  fallbackCategory: MediaCategory;
  preferredYear?: number;
  candidateYear?: number;
  hasImage: boolean;
}): number {
  let score = computeTitleSimilarityScore(opts.query, opts.candidateTitle);
  const qid = (opts.qid || opts.qLabel || '').toLowerCase();
  const isSeriesTarget = opts.fallbackCategory === 'Séries';

  if (qid.includes('videogame') || qid.includes('musicvideo') || qid.includes('podcast')) {
    score -= 90;
  } else if (qid === 'video' || qid === 'short' || qid === 'tvshort' || qid === 'tvspecial') {
    score -= 55;
  } else if (isSeriesTarget) {
    if (qid.includes('tvseries') || qid.includes('tvminiseries') || qid.includes('tv')) score += 40;
    else if (qid.includes('movie') || qid.includes('feature')) score -= 25;
  } else {
    if (qid.includes('movie') || qid.includes('feature') || qid.includes('tvmovie')) score += 35;
    else if (qid.includes('tvseries') || qid.includes('tvminiseries')) score -= 30;
  }

  if (opts.preferredYear && opts.preferredYear >= 1900 && opts.candidateYear) {
    const diff = Math.abs(opts.preferredYear - opts.candidateYear);
    if (diff === 0) score += 45;
    else if (diff === 1) score += 20;
    else if (diff > 4) score -= 25;
  }

  if (opts.hasImage) score += 10;
  return score;
}

function buildImdbQueryVariants(query: string): string[] {
  const cleaned = query
    .replace(RELEASE_NOISE_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const variants: string[] = [];
  const push = (v: string) => {
    const t = v.trim();
    if (t.length >= 2 && !variants.some((x) => x.toLowerCase() === t.toLowerCase())) {
      variants.push(t);
    }
  };
  push(cleaned);

  // Handle patterns like "Pokémon Le Film 6 – Jirachi le génie des vœux" -> "Pokémon Jirachi" & "Jirachi le génie des vœux"
  const filmNumMatch = /^(.+?)\s+(?:le\s+film|the\s+movie|film|movie)\s*\d{0,2}\s*[-–:]\s*(.+)$/i.exec(
    cleaned
  );
  if (filmNumMatch) {
    const franchise = filmNumMatch[1].trim();
    const subtitle = filmNumMatch[2].trim();
    const subFirstWords = subtitle.split(/\s+/).slice(0, 3).join(' ');
    push(`${franchise} ${subFirstWords}`);
    push(subtitle);
  }

  const sepMatch = /^(.+?)\s*[-–:]\s*(.+)$/.exec(cleaned);
  if (sepMatch) {
    if (sepMatch[2].trim().length >= 4) push(sepMatch[2].trim());
    if (sepMatch[1].trim().length >= 4) push(sepMatch[1].trim());
  }

  return variants.slice(0, 3);
}

function extractTitleAndYear(raw: string): { title: string; year?: number } {
  let working = normalizeBracketedYears(raw)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let year: number | undefined;
  const yearMatches = [...working.matchAll(/\b(19\d{2}|20[0-3]\d)\b/g)];
  if (yearMatches.length > 0) {
    const last = yearMatches[yearMatches.length - 1];
    const parsedYear = parseInt(last[1], 10);
    if (parsedYear >= 1900 && parsedYear <= 2035) {
      year = parsedYear;
      const beforeYear = working.slice(0, last.index).trim();
      if (beforeYear.length >= 2) {
        working = beforeYear;
      }
    }
  }

  working = working
    .replace(RELEASE_NOISE_REGEX, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[-–:\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { title: working, year };
}

export function parseMediaFilename(
  rawName: string,
  fallbackCategory: MediaCategory = 'Film',
  mediaKind: MediaKind = 'video',
  parentFolderName?: string
): ParsedFilenameInfo {
  const baseNoExt = path.basename(rawName, path.extname(rawName));
  let working = normalizeBracketedYears(baseNoExt)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let seasonNumber: number | undefined;
  let episodeNumber: number | undefined;
  let seriesName: string | undefined;
  let detectedCategory: MediaCategory | undefined;

  const epMatch =
    /\bS(\d{1,2})\s*E(\d{1,3})\b/i.exec(working) ||
    /\b(\d{1,2})x(\d{1,3})\b/i.exec(working);
  if (epMatch) {
    seasonNumber = parseInt(epMatch[1], 10);
    episodeNumber = parseInt(epMatch[2], 10);
    detectedCategory = 'Séries';
    const beforeEp = working.slice(0, epMatch.index).trim();
    if (beforeEp.length >= 2) {
      seriesName = beforeEp.replace(/[-–:\s]+$/, '').trim();
      working = seriesName;
    } else if (parentFolderName && !GENERIC_WRAPPER_DIR_REGEX.test(parentFolderName.trim())) {
      seriesName = extractTitleAndYear(parentFolderName).title || parentFolderName.replace(/[._-]+/g, ' ').trim();
      working = seriesName;
    }
  }

  const extracted = extractTitleAndYear(working);
  working = extracted.title;

  if (!working) {
    working = baseNoExt.replace(/[._-]+/g, ' ').trim() || 'Média PlayOn';
  }

  if (mediaKind === 'audio' && !detectedCategory) {
    detectedCategory = fallbackCategory === 'Podcast' ? 'Podcast' : 'Musique';
  }

  return {
    cleanTitle: working,
    year: extracted.year,
    seriesName,
    seasonNumber,
    episodeNumber,
    detectedCategory: detectedCategory || fallbackCategory,
  };
}

export function parseMediaFromPath(
  fullFilePath: string,
  rootFolderPath: string,
  fallbackCategory: MediaCategory = 'Film',
  mediaKind: MediaKind = 'video',
  siblingMediaCount = 1
): ParsedFilenameInfo {
  const filename = path.basename(fullFilePath);
  const baseNoExt = path.basename(filename, path.extname(filename));
  const relDir = path.dirname(path.relative(path.resolve(rootFolderPath), path.resolve(fullFilePath)));
  const rawDirs =
    relDir && relDir !== '.'
      ? relDir.split(path.sep).map((s) => s.trim()).filter(Boolean)
      : [];

  const YEAR_ONLY_DIR_REGEX = /^(?:19\d{2}|20[0-3]\d)$/;
  let folderSeasonNumber: number | undefined;
  let folderYear: number | undefined;
  for (const seg of rawDirs) {
    const seasonFolderMatch = /^(?:season|saison|series|s)\s*(\d{1,2})$/i.exec(seg);
    if (seasonFolderMatch) {
      folderSeasonNumber = parseInt(seasonFolderMatch[1], 10);
      continue;
    }
    if (YEAR_ONLY_DIR_REGEX.test(seg)) {
      const y = parseInt(seg, 10);
      if (y >= 1900 && y <= 2035) folderYear = y;
    }
  }

  const meaningfulDirs = rawDirs.filter((seg) => !GENERIC_WRAPPER_DIR_REGEX.test(seg));
  const titleCandidateDirs = meaningfulDirs.filter(
    (seg) => !isGenreOrCategoryDirectory(seg) && !YEAR_ONLY_DIR_REGEX.test(seg)
  );
  const deepestDir = titleCandidateDirs[titleCandidateDirs.length - 1];
  const parentDir =
    titleCandidateDirs.length >= 2 ? titleCandidateDirs[titleCandidateDirs.length - 2] : undefined;

  const parsedFile = parseMediaFilename(filename, fallbackCategory, mediaKind, deepestDir);
  const seasonNumber = parsedFile.seasonNumber ?? folderSeasonNumber;
  const episodeNumber = parsedFile.episodeNumber;

  const tempContext = extractDirectoryMediaContext({
    sourcePath: fullFilePath,
    rootFolderPath,
    title: parsedFile.cleanTitle,
    seriesName: parsedFile.seriesName,
    filename,
  });

  const resolvedFallbackCategory =
    tempContext.categoryFromPath || fallbackCategory;
  const directoryYear = deepestDir ? extractTitleAndYear(deepestDir).year : undefined;
  const resolvedFallbackYear = directoryYear || parsedFile.year || folderYear;
  const isLikelyMovieInSeriesLibrary =
    mediaKind === 'video' &&
    resolvedFallbackCategory === 'Séries' &&
    seasonNumber === undefined &&
    episodeNumber === undefined &&
    Boolean(resolvedFallbackYear);

  const isExplicitNonSeriesCategory =
    !tempContext.categoryFromPath &&
    (fallbackCategory === 'Animation' ||
      fallbackCategory === 'Documentaire' ||
      fallbackCategory === 'Podcast' ||
      fallbackCategory === 'Personnel');

  const isSeries =
    !isLikelyMovieInSeriesLibrary &&
    (parsedFile.detectedCategory === 'Séries' ||
      resolvedFallbackCategory === 'Séries' ||
      seasonNumber !== undefined ||
      episodeNumber !== undefined);

  if (!deepestDir) {
    return {
      ...parsedFile,
      year: parsedFile.year || folderYear,
      seasonNumber,
      detectedCategory:
        isLikelyMovieInSeriesLibrary
          ? 'Film'
          : isSeries && !isExplicitNonSeriesCategory
            ? 'Séries'
            : tempContext.categoryFromPath ||
              (isExplicitNonSeriesCategory ? fallbackCategory : parsedFile.detectedCategory),
      detectedGenre: tempContext.genre,
    };
  }

  const dirInfo = extractTitleAndYear(deepestDir);
  const dirTitle = dirInfo.title || deepestDir.replace(/[._-]+/g, ' ').trim();
  const fileCleanedForGeneric = baseNoExt
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(RELEASE_NOISE_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const isGenericFile =
    !fileCleanedForGeneric || GENERIC_MEDIA_FILENAME_REGEX.test(fileCleanedForGeneric);

  if (isSeries) {
    const finalSeriesName = dirTitle || parsedFile.seriesName;
    const finalContext = extractDirectoryMediaContext({
      sourcePath: fullFilePath,
      rootFolderPath,
      title: finalSeriesName || parsedFile.cleanTitle,
      seriesName: finalSeriesName,
      filename,
    });
    const seriesCategory: MediaCategory =
      isExplicitNonSeriesCategory
        ? fallbackCategory
        : 'Séries';
    return {
      cleanTitle: dirTitle || parsedFile.cleanTitle,
      year: dirInfo.year || parsedFile.year || folderYear,
      seriesName: finalSeriesName,
      seasonNumber,
      episodeNumber,
      detectedCategory: seriesCategory,
      detectedGenre: finalContext.genre,
    };
  }

  if (mediaKind === 'audio') {
    const cleanedTrack = parsedFile.cleanTitle.replace(/^\d{1,3}\s*[-–.]\s*/, '').trim();
    const artistTitleMatch = cleanedTrack.match(/^([^–-]+?)\s+[-–]\s+(.+)$/);
    const filenameArtist = artistTitleMatch?.[1]?.trim();
    const filenameTitle = artistTitleMatch?.[2]?.trim();
    const folderArtist =
      parentDir && !GENERIC_WRAPPER_DIR_REGEX.test(parentDir.trim())
        ? extractTitleAndYear(parentDir).title
        : undefined;
    const isFolderGenericOrAlbum =
      !dirTitle ||
      GENERIC_WRAPPER_DIR_REGEX.test(dirTitle.trim()) ||
      /^(?:musique|music|audio|chansons?|albums?|singles?|cellulaire|plex)$/i.test(dirTitle.trim());
    const cleanTitle = isGenericFile
      ? (!isFolderGenericOrAlbum ? dirTitle : '') || cleanedTrack || parsedFile.cleanTitle
      : filenameTitle || cleanedTrack || dirTitle || parsedFile.cleanTitle;
    const resolvedArtist =
      filenameArtist ||
      (siblingMediaCount > 1 && !isFolderGenericOrAlbum ? dirTitle : folderArtist) ||
      (!isFolderGenericOrAlbum ? dirTitle : undefined);
    const finalContext = extractDirectoryMediaContext({
      sourcePath: fullFilePath,
      rootFolderPath,
      title: cleanTitle,
      filename,
      mediaKind: 'audio',
    });
    return {
      cleanTitle,
      year: dirInfo.year || parsedFile.year || folderYear,
      artistName: resolvedArtist,
      detectedCategory:
        tempContext.categoryFromPath ||
        parsedFile.detectedCategory ||
        (fallbackCategory === 'Podcast' ? 'Podcast' : 'Musique'),
      detectedGenre: finalContext.genre,
    };
  }

  // Video (Film, Documentaire, Animation, Personnel): use directory title when file is in its own media directory or filename is generic
  const preferDirTitle = Boolean(dirTitle) && (siblingMediaCount <= 1 || isGenericFile);
  const cleanTitle = preferDirTitle ? dirTitle : parsedFile.cleanTitle;
  const finalContext = extractDirectoryMediaContext({
    sourcePath: fullFilePath,
    rootFolderPath,
    title: cleanTitle,
    filename,
  });

  return {
    cleanTitle,
    year: dirInfo.year || parsedFile.year || folderYear,
    seriesName: parsedFile.seriesName,
    seasonNumber,
    episodeNumber,
    detectedCategory: isLikelyMovieInSeriesLibrary
      ? 'Film'
      : tempContext.categoryFromPath || parsedFile.detectedCategory || fallbackCategory,
    detectedGenre: finalContext.genre,
  };
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapGenresToCategory(genres: string[], fallback: MediaCategory): MediaCategory {
  const joined = genres.join(' ').toLowerCase();
  if (joined.includes('documentary') || joined.includes('documentaire')) return 'Documentaire';
  if (joined.includes('animation') || joined.includes('anime')) return 'Animation';
  if (joined.includes('music') || joined.includes('concert') || joined.includes('musique')) {
    return 'Musique';
  }
  return fallback;
}

function getTmdbCredential(): string {
  return (
    process.env.TMDB_API_KEY ||
    process.env.PLAYON_TMDB_API_KEY ||
    process.env.TMDB_READ_ACCESS_TOKEN ||
    ''
  ).trim();
}

async function fetchTmdbJson<T>(apiPath: string, timeoutMs = 4500): Promise<T | null> {
  const credential = getTmdbCredential();
  if (!credential) return null;

  const isBearerToken = credential.includes('.') || credential.length > 45;
  const url = new URL(`https://api.themoviedb.org/3${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`);
  if (!isBearerToken) {
    url.searchParams.set('api_key', credential);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      'User-Agent': 'PlayOnMediaServer/1.1',
      Accept: 'application/json',
    };
    if (isBearerToken) {
      headers.Authorization = `Bearer ${credential}`;
    }
    const res = await fetch(url.toString(), {
      signal: controller.signal,
      headers,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'PlayOnMediaServer/1.1 (local media library)',
        Accept: 'application/json,text/html,*/*',
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = 4000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,*/*',
        'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
      },
    });
    if (res.status !== 200) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface TmdbSearchEntry {
  id?: number;
  media_type?: 'movie' | 'tv' | 'person';
  title?: string;
  original_title?: string;
  name?: string;
  original_name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  popularity?: number;
  vote_count?: number;
}

interface TmdbDetailsResponse {
  id?: number;
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  genres?: Array<{ id?: number; name?: string }>;
  belongs_to_collection?: { id?: number; name?: string } | null;
  credits?: {
    cast?: Array<{ name?: string; order?: number }>;
  };
  images?: {
    posters?: Array<{ file_path?: string; vote_average?: number }>;
    backdrops?: Array<{ file_path?: string; aspect_ratio?: number; vote_average?: number }>;
  };
}

function cleanTmdbCollectionName(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const cleaned = raw
    .replace(/\s*[-–:]?\s*(?:Collection|Saga|Trilogie|Quadrilogie|Trilogy)$/i, '')
    .trim();
  return cleaned || raw.trim() || undefined;
}

async function searchTmdb(
  query: string,
  fallbackCategory: MediaCategory,
  preferredYear?: number
): Promise<MetadataCandidate[]> {
  if (!isTmdbConfigured()) return [];

  const variants = buildImdbQueryVariants(query);
  if (variants.length === 0) return [];

  const isSeriesTarget = fallbackCategory === 'Séries';
  const allowMulti = fallbackCategory === 'Animation' || fallbackCategory === 'Documentaire';

  const runTmdbQuery = async (term: string, yearFilter?: number): Promise<TmdbSearchEntry[]> => {
    const endpoint = isSeriesTarget ? '/search/tv' : allowMulti ? '/search/multi' : '/search/movie';
    const params = new URLSearchParams({
      query: term,
      language: 'fr-FR',
      include_adult: 'false',
    });
    if (yearFilter && yearFilter >= 1900) {
      if (isSeriesTarget) params.set('first_air_date_year', String(yearFilter));
      else if (!allowMulti) params.set('year', String(yearFilter));
    }
    const data = await fetchTmdbJson<{ results?: TmdbSearchEntry[] }>(
      `${endpoint}?${params.toString()}`,
      4500
    );
    const list = (data?.results || []).filter(
      (entry) => entry.id && (!allowMulti || entry.media_type === 'movie' || entry.media_type === 'tv')
    );
    if (list.length === 0 && yearFilter) {
      return runTmdbQuery(term, undefined);
    }
    return list;
  };

  const merged = new Map<string, TmdbSearchEntry & { resolvedType: 'movie' | 'tv' }>();
  const addHits = (hits: TmdbSearchEntry[]) => {
    for (const entry of hits) {
      if (!entry.id) continue;
      const resolvedType: 'movie' | 'tv' =
        entry.media_type === 'tv' || (!entry.media_type && isSeriesTarget) ? 'tv' : 'movie';
      const key = `${resolvedType}:${entry.id}`;
      if (!merged.has(key)) {
        merged.set(key, { ...entry, resolvedType });
      }
    }
  };

  addHits(await runTmdbQuery(variants[0], preferredYear));

  if (merged.size === 0 && variants.length > 1) {
    for (const v of variants.slice(1)) {
      addHits(await runTmdbQuery(v, preferredYear));
      if (merged.size >= 6) break;
    }
  }

  // Fallback to multi-search if movie search returned nothing (e.g. a miniseries categorized as Film)
  if (merged.size === 0 && !allowMulti) {
    const multiData = await fetchTmdbJson<{ results?: TmdbSearchEntry[] }>(
      `/search/multi?query=${encodeURIComponent(variants[0])}&language=fr-FR&include_adult=false`,
      4000
    );
    addHits(
      (multiData?.results || []).filter(
        (entry) => entry.media_type === 'movie' || entry.media_type === 'tv'
      )
    );
  }

  const rawEntries = Array.from(merged.values());
  if (rawEntries.length === 0) return [];

  const scored = rawEntries
    .map((entry) => {
      const displayTitle = entry.title || entry.name || '';
      const origTitle = entry.original_title || entry.original_name || '';
      const rawDate = entry.release_date || entry.first_air_date || '';
      const candYear = /^\d{4}/.test(rawDate) ? parseInt(rawDate.slice(0, 4), 10) : undefined;
      let score = Math.max(
        computeTitleSimilarityScore(query, displayTitle),
        origTitle ? computeTitleSimilarityScore(query, origTitle) : 0
      );
      if (isSeriesTarget && entry.resolvedType === 'tv') score += 25;
      if (!isSeriesTarget && !allowMulti && entry.resolvedType === 'movie') score += 20;
      if (preferredYear && candYear) {
        const diff = Math.abs(preferredYear - candYear);
        if (diff === 0) score += 35;
        else if (diff === 1) score += 15;
        else if (diff > 4) score -= 20;
      }
      if (entry.poster_path) score += 10;
      if (entry.overview) score += 6;
      return { entry, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const detailed = await Promise.all(
    scored.map(async ({ entry }): Promise<MetadataCandidate | null> => {
      if (!entry.id) return null;
      const details = await fetchTmdbJson<TmdbDetailsResponse>(
        `/${entry.resolvedType}/${entry.id}?language=fr-FR&append_to_response=credits,images&include_image_language=fr,en,null`,
        4500
      );
      let overview = (details?.overview || entry.overview || '').trim();
      if (!overview) {
        const enDetails = await fetchTmdbJson<{ overview?: string }>(
          `/${entry.resolvedType}/${entry.id}?language=en-US`,
          3000
        );
        overview = (enDetails?.overview || '').trim();
      }

      const genreNames = (details?.genres || [])
        .map((g) => (typeof g.name === 'string' ? g.name.trim() : ''))
        .filter(Boolean);
      const genreText = genreNames.slice(0, 3).join(', ') || undefined;

      const resolvedCategory: MediaCategory =
        entry.resolvedType === 'tv'
          ? fallbackCategory === 'Animation' || fallbackCategory === 'Documentaire'
            ? mapGenresToCategory(genreNames, 'Séries')
            : 'Séries'
          : mapGenresToCategory(genreNames, fallbackCategory === 'Séries' ? 'Film' : fallbackCategory);

      const posterPath =
        details?.poster_path ||
        entry.poster_path ||
        details?.images?.posters?.find((p) => p.file_path)?.file_path ||
        '';
      const bestWideBackdrop =
        details?.backdrop_path ||
        entry.backdrop_path ||
        details?.images?.backdrops
          ?.filter((b) => b.file_path && (b.aspect_ratio || 1.7) >= 1.3)
          .sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0))[0]?.file_path ||
        '';

      const posterUrl = posterPath ? `https://image.tmdb.org/t/p/w780${posterPath}` : '';
      const backdropUrl = bestWideBackdrop
        ? `https://image.tmdb.org/t/p/w1280${bestWideBackdrop}`
        : posterUrl || undefined;

      const rawDate = details?.release_date || details?.first_air_date || entry.release_date || entry.first_air_date || '';
      const releaseDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate.trim().slice(0, 10))
        ? rawDate.trim().slice(0, 10)
        : undefined;
      const year = /^\d{4}/.test(rawDate) ? parseInt(rawDate.slice(0, 4), 10) : preferredYear;

      const actors = (details?.credits?.cast || [])
        .map((c) => (typeof c.name === 'string' ? c.name.trim() : ''))
        .filter(Boolean)
        .slice(0, 12);

      const resolvedTitle = (details?.title || details?.name || entry.title || entry.name || query).trim();

      return {
        id: `tmdb-${entry.resolvedType}-${entry.id}`,
        title: resolvedTitle,
        year: Number.isFinite(year) ? year : undefined,
        releaseDate,
        category: resolvedCategory,
        genre: genreText,
        collectionName: cleanTmdbCollectionName(details?.belongs_to_collection?.name),
        description: stripHtml(overview).slice(0, 700),
        posterUrl,
        backdropUrl,
        seriesName: entry.resolvedType === 'tv' ? resolvedTitle : undefined,
        actors: actors.length > 0 ? actors : undefined,
        source: 'TMDB',
        externalId: String(entry.id),
      };
    })
  );

  return detailed.filter((c): c is MetadataCandidate => Boolean(c));
}

async function fetchWikipediaSummaryByTitle(
  query: string,
  langOrder: Array<'fr' | 'en'> = ['fr', 'en']
): Promise<{ description?: string; imageUrl?: string; title?: string }> {
  const cleaned = query.trim();
  if (!cleaned) return {};
  const slug = encodeURIComponent(cleaned.replace(/\s+/g, '_'));
  const responses = await Promise.all(
    langOrder.map((lang) =>
      fetchJsonWithTimeout<{
        title?: string;
        type?: string;
        extract?: string;
        thumbnail?: { source?: string };
        originalimage?: { source?: string };
      }>(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}`, 2200)
    )
  );
  for (const data of responses) {
    if (data?.extract && data.type !== 'disambiguation') {
      return {
        title: data.title,
        description: stripHtml(data.extract).slice(0, 650),
        imageUrl: data.originalimage?.source || data.thumbnail?.source,
      };
    }
  }
  return {};
}

async function fetchImdbFallbackSummary(
  ttId: string,
  title: string,
  isSeries: boolean
): Promise<{
  description?: string;
  backdropUrl?: string;
  genres?: string[];
  releaseDate?: string;
  actors?: string[];
}> {
  if (isSeries && /^tt\d+$/.test(ttId)) {
    const show = await fetchJsonWithTimeout<{
      id?: number;
      summary?: string;
      genres?: string[];
      premiered?: string;
      image?: { original?: string; medium?: string };
    }>(`https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(ttId)}`, 2800);
    if (show?.id) {
      return {
        description: show.summary ? stripHtml(show.summary).slice(0, 650) : undefined,
        backdropUrl: show.image?.original || show.image?.medium,
        genres: show.genres?.length ? show.genres : undefined,
        releaseDate:
          show.premiered && /^\d{4}-\d{2}-\d{2}/.test(show.premiered)
            ? show.premiered.slice(0, 10)
            : undefined,
      };
    }
  }

  const wiki = await fetchWikipediaSummaryByTitle(title, ['fr', 'en']);
  if (wiki.description) {
    return {
      description: wiki.description,
    };
  }
  return {};
}

async function fetchImdbDetails(ttId: string): Promise<{
  description?: string;
  backdropUrl?: string;
  posterUrl?: string;
  genres?: string[];
  year?: number;
  releaseDate?: string;
  actors?: string[];
}> {
  if (!/^tt\d+$/.test(ttId)) return {};
  const html = await fetchTextWithTimeout(`https://www.imdb.com/title/${ttId}/`, 2400);
  if (!html) return {};

  try {
    const ldMatch = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i.exec(html);
    let description: string | undefined;
    let posterUrl: string | undefined;
    let backdropUrl: string | undefined;
    let genres: string[] | undefined;
    let year: number | undefined;
    let releaseDate: string | undefined;
    let actors: string[] | undefined;

    if (ldMatch?.[1]) {
      const ld = JSON.parse(ldMatch[1]) as {
        description?: string;
        image?: string;
        genre?: string[] | string;
        datePublished?: string;
        trailer?: { thumbnailUrl?: string };
        actor?: Array<{ name?: string }> | { name?: string };
      };
      if (ld.description) description = stripHtml(ld.description).slice(0, 650);
      const normalizeImg = (val?: string) =>
        typeof val === 'string'
          ? val.trim().startsWith('//')
            ? `https:${val.trim()}`
            : val.trim()
          : '';
      const ldPoster = normalizeImg(ld.image);
      if (/^https?:\/\//i.test(ldPoster)) posterUrl = ldPoster;
      const ldThumb = normalizeImg(ld.trailer?.thumbnailUrl);
      if (/^https?:\/\//i.test(ldThumb)) {
        backdropUrl = ldThumb;
      }
      if (Array.isArray(ld.genre)) genres = ld.genre;
      else if (typeof ld.genre === 'string') genres = [ld.genre];
      if (ld.datePublished) {
        const cleanDate = ld.datePublished.trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
          releaseDate = cleanDate;
        }
        const y = parseInt(ld.datePublished.slice(0, 4), 10);
        if (y >= 1900 && y <= 2035) year = y;
      }
      if (Array.isArray(ld.actor)) {
        const parsedActors = ld.actor
          .map((a) => (typeof a?.name === 'string' ? stripHtml(a.name).trim() : ''))
          .filter(Boolean)
          .slice(0, 12);
        if (parsedActors.length > 0) actors = parsedActors;
      } else if (ld.actor && typeof ld.actor === 'object' && typeof ld.actor.name === 'string') {
        const single = stripHtml(ld.actor.name).trim();
        if (single) actors = [single];
      }
    }

    if (!backdropUrl) {
      const ogImgRaw =
        /<meta property="og:image" content="([^"]+)"/i.exec(html)?.[1] ||
        /<meta name="twitter:image" content="([^"]+)"/i.exec(html)?.[1];
      const ogImg = ogImgRaw?.trim().startsWith('//') ? `https:${ogImgRaw.trim()}` : ogImgRaw?.trim();
      if (ogImg && /^https?:\/\//i.test(ogImg)) {
        backdropUrl = ogImg;
      }
    }

    return { description, backdropUrl, posterUrl, genres, year, releaseDate, actors };
  } catch {
    return {};
  }
}

async function fetchImdbSuggestionList(query: string) {
  const cleaned = query.trim();
  if (!cleaned) return [];
  const firstCharMatch = /[a-z0-9]/i.exec(cleaned.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  const firstChar = (firstCharMatch?.[0] || 'a').toLowerCase();
  const slug = cleaned.replace(/\s+/g, '_').slice(0, 80);
  const url = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(slug)}.json`;

  const data = await fetchJsonWithTimeout<{
    d?: Array<{
      id?: string;
      l?: string;
      q?: string;
      qid?: string;
      y?: number;
      s?: string;
      i?: { imageUrl?: string };
    }>;
  }>(url, 4000);

  return (data?.d || []).filter((entry) => entry.id?.startsWith('tt') && entry.l);
}

async function searchImdb(
  query: string,
  fallbackCategory: MediaCategory,
  preferredYear?: number
): Promise<MetadataCandidate[]> {
  const variants = buildImdbQueryVariants(query);
  if (variants.length === 0) return [];

  const mergedById = new Map<
    string,
    {
      id?: string;
      l?: string;
      q?: string;
      qid?: string;
      y?: number;
      s?: string;
      i?: { imageUrl?: string };
    }
  >();

  const primaryList = await fetchImdbSuggestionList(variants[0]);
  for (const e of primaryList) {
    if (e.id && !mergedById.has(e.id)) mergedById.set(e.id, e);
  }

  // If primary query returned nothing or weak title match, query cleaned variants too
  const bestPrimaryScore = primaryList.reduce(
    (max, e) => Math.max(max, computeTitleSimilarityScore(query, e.l || '')),
    0
  );
  if (variants.length > 1 && (primaryList.length === 0 || bestPrimaryScore < 55)) {
    const altLists = await Promise.all(
      variants.slice(1, 3).map((v) => fetchImdbSuggestionList(v))
    );
    for (const altList of altLists) {
      for (const e of altList) {
        if (e.id && !mergedById.has(e.id)) mergedById.set(e.id, e);
      }
    }
  }

  const rawList = Array.from(mergedById.values());
  if (rawList.length === 0) return [];

  const sorted = [...rawList].sort((a, b) => {
    const scoreA = scoreImdbEntryMatch({
      query,
      candidateTitle: a.l || '',
      qid: a.qid,
      qLabel: a.q,
      fallbackCategory,
      preferredYear,
      candidateYear: a.y,
      hasImage: Boolean(a.i?.imageUrl),
    });
    const scoreB = scoreImdbEntryMatch({
      query,
      candidateTitle: b.l || '',
      qid: b.qid,
      qLabel: b.q,
      fallbackCategory,
      preferredYear,
      candidateYear: b.y,
      hasImage: Boolean(b.i?.imageUrl),
    });
    return scoreB - scoreA;
  });

  const top = sorted.slice(0, 3);
  const results = await Promise.all(
    top.map(async (item, idx): Promise<MetadataCandidate> => {
      const qid = (item.qid || item.q || '').toLowerCase();
      let cat: MediaCategory = fallbackCategory;
      if (qid.includes('tv')) cat = 'Séries';
      else if (fallbackCategory === 'Séries' && !qid.includes('movie')) cat = 'Séries';
      else if (qid.includes('movie') || qid.includes('feature')) {
        cat =
          fallbackCategory === 'Documentaire' || fallbackCategory === 'Animation'
            ? fallbackCategory
            : 'Film';
      }

      let details = idx < 2 && item.id ? await fetchImdbDetails(item.id) : {};
      if (idx < 2 && (!details.description || details.description.length < 20)) {
        const fallbackDetails = await fetchImdbFallbackSummary(
          item.id || '',
          item.l || query,
          cat === 'Séries'
        );
        details = {
          ...details,
          description: details.description || fallbackDetails.description,
          backdropUrl: details.backdropUrl || fallbackDetails.backdropUrl,
          genres: details.genres?.length ? details.genres : fallbackDetails.genres,
          releaseDate: details.releaseDate || fallbackDetails.releaseDate,
        };
      }

      if (details.genres?.length) {
        cat = mapGenresToCategory(details.genres, cat);
      }

      const poster = details.posterUrl || item.i?.imageUrl || '';
      const backdrop = details.backdropUrl || poster || undefined;
      const desc =
        details.description ||
        (item.s ? `${item.q || cat} · Avec ${item.s}` : '');
      const suggestionActors = item.s
        ? item.s
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 8)
        : undefined;
      const actors = details.actors?.length ? details.actors : suggestionActors;
      const genre = details.genres?.length ? details.genres.slice(0, 3).join(', ') : undefined;

      return {
        id: `imdb-${item.id}`,
        title: item.l || query,
        year: details.year || item.y || preferredYear,
        releaseDate: details.releaseDate,
        category: cat,
        genre,
        description: desc,
        posterUrl: poster,
        backdropUrl: backdrop,
        seriesName: cat === 'Séries' ? item.l : undefined,
        actors,
        source: 'IMDb',
        externalId: item.id,
      };
    })
  );

  return results;
}

async function searchTvMaze(
  query: string,
  fallbackCategory: MediaCategory
): Promise<MetadataCandidate[]> {
  const data = await fetchJsonWithTimeout<
    Array<{
      show?: {
        id?: number;
        name?: string;
        type?: string;
        genres?: string[];
        premiered?: string;
        summary?: string;
        image?: { medium?: string; original?: string };
      };
    }>
  >(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`, 3500);

  if (!Array.isArray(data) || data.length === 0) return [];
  const candidates = await Promise.all(
    data.slice(0, 2).map(async (row): Promise<MetadataCandidate | null> => {
      const show = row.show;
      if (!show?.id || !show.name) return null;
      let backdropUrl = show.image?.original || show.image?.medium || undefined;
      const [images, castList] = await Promise.all([
        fetchJsonWithTimeout<
          Array<{
            type?: string;
            resolutions?: { original?: { url?: string }; medium?: { url?: string } };
          }>
        >(`https://api.tvmaze.com/shows/${show.id}/images`, 2400),
        fetchJsonWithTimeout<
          Array<{ person?: { name?: string } }>
        >(`https://api.tvmaze.com/shows/${show.id}/cast`, 2200),
      ]);
      if (Array.isArray(images)) {
        const bg =
          images.find((im) => im.type === 'background') ||
          images.find((im) => im.type === 'banner');
        const bgUrl = bg?.resolutions?.original?.url || bg?.resolutions?.medium?.url;
        if (bgUrl) backdropUrl = bgUrl;
      }
      const actors = Array.isArray(castList)
        ? Array.from(
            new Set(
              castList
                .map((c) => (typeof c.person?.name === 'string' ? c.person.name.trim() : ''))
                .filter(Boolean)
            )
          ).slice(0, 12)
        : undefined;

      const year = show.premiered ? parseInt(show.premiered.slice(0, 4), 10) : undefined;
      const releaseDate =
        show.premiered && /^\d{4}-\d{2}-\d{2}/.test(show.premiered)
          ? show.premiered.slice(0, 10)
          : undefined;
      const genres = [...(show.genres || []), show.type || ''];
      const category = mapGenresToCategory(
        genres,
        fallbackCategory === 'Film' ? 'Séries' : fallbackCategory
      );
      const genreText = show.genres?.length ? show.genres.slice(0, 3).join(', ') : undefined;

      return {
        id: `tvmaze-${show.id}`,
        title: show.name,
        year: Number.isFinite(year) ? year : undefined,
        releaseDate,
        category,
        genre: genreText,
        description: show.summary ? stripHtml(show.summary).slice(0, 650) : '',
        posterUrl: show.image?.original || show.image?.medium || '',
        backdropUrl,
        seriesName: category === 'Séries' ? show.name : undefined,
        actors: actors && actors.length > 0 ? actors : undefined,
        source: 'TVMaze',
        externalId: String(show.id),
      };
    })
  );

  return candidates.filter((c): c is MetadataCandidate => Boolean(c));
}

interface ItunesSearchEntry {
  wrapperType?: string;
  kind?: string;
  trackId?: number;
  collectionId?: number;
  trackName?: string;
  collectionName?: string;
  artistName?: string;
  primaryGenreName?: string;
  releaseDate?: string;
  longDescription?: string;
  shortDescription?: string;
  description?: string;
  artworkUrl100?: string;
}

function cleanItunesSeriesTitle(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/,\s*(?:Seasons?|Saisons?|Series|Complete\s+Series|Intégrale)\b.*$/i, '')
    .replace(/\s*\((?:Seasons?|Saisons?)\s*\d+[^)]*\)$/i, '')
    .trim();
}

async function searchItunes(
  query: string,
  fallbackCategory: MediaCategory,
  mediaKind: MediaKind = 'video'
): Promise<MetadataCandidate[]> {
  const fetchCountryMatches = async (country: string) => {
    const url =
      mediaKind === 'audio'
        ? `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&country=${country}&media=${fallbackCategory === 'Podcast' ? 'podcast' : 'music'}&limit=6`
        : `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&country=${country}&limit=14`;

    const data = await fetchJsonWithTimeout<{ results?: ItunesSearchEntry[] }>(url, 2500);
    const list = data?.results || [];
    if (list.length === 0) return [];

    return list
      .filter((r) => {
        if (mediaKind === 'audio') {
          return (
            r.wrapperType === 'collection' ||
            r.kind === 'song' ||
            r.kind === 'podcast' ||
            r.wrapperType === 'track'
          );
        }
        return (
          r.kind === 'feature-movie' ||
          r.kind === 'tv-episode' ||
          (r.wrapperType === 'collection' && (r.collectionName || '').length > 0)
        );
      })
      .map((r) => {
        const isTv = r.kind === 'tv-episode';
        const candidateTitle =
          mediaKind === 'audio'
            ? r.collectionName || r.trackName || ''
            : isTv
              ? cleanItunesSeriesTitle(r.collectionName) || r.trackName || ''
              : r.trackName || r.collectionName || '';
        let score = computeTitleSimilarityScore(query, candidateTitle);
        if (mediaKind === 'video') {
          if (fallbackCategory === 'Séries' && isTv) score += 20;
          else if (fallbackCategory !== 'Séries' && r.kind === 'feature-movie') score += 20;
          else if (fallbackCategory === 'Film' && isTv) score -= 20;
        }
        return { item: r, title: candidateTitle, score };
      })
      .filter((x) => x.title && x.score >= 45)
      .sort((a, b) => b.score - a.score);
  };

  let bestMatched = await fetchCountryMatches('ca');
  if (bestMatched.length === 0) {
    const [frMatched, usMatched] = await Promise.all([
      fetchCountryMatches('fr'),
      fetchCountryMatches('us'),
    ]);
    bestMatched = frMatched.length > 0 ? frMatched : usMatched;
  }

  if (bestMatched.length === 0) return [];

  const deduped: Array<{ item: ItunesSearchEntry; title: string; score: number }> = [];
  const seenTitles = new Set<string>();
  for (const row of bestMatched) {
    const k = `${row.item.kind || row.item.wrapperType}:${row.title.toLowerCase()}`;
    if (seenTitles.has(k)) continue;
    seenTitles.add(k);
    deduped.push(row);
    if (deduped.length >= 3) break;
  }

  return deduped.map(({ item: r, title }, i) => {
    const rawArt = r.artworkUrl100 || '';
    const isMovie = r.kind === 'feature-movie';
    const hiResPoster = rawArt
      ? rawArt.replace(/\/\d+x\d+bb\./, isMovie ? '/600x900bb.' : '/900x900bb.')
      : '';
    const hiResBackdrop = rawArt
      ? rawArt.replace(/\/\d+x\d+bb\./, '/1000x1000bb.')
      : '';
    const year = r.releaseDate ? parseInt(r.releaseDate.slice(0, 4), 10) : undefined;
    const releaseDate =
      r.releaseDate && /^\d{4}-\d{2}-\d{2}/.test(r.releaseDate)
        ? r.releaseDate.slice(0, 10)
        : undefined;
    const genres = [r.primaryGenreName || ''];
    const baseCat: MediaCategory =
      mediaKind === 'video' && r.kind === 'tv-episode'
        ? fallbackCategory === 'Animation' || fallbackCategory === 'Documentaire'
          ? fallbackCategory
          : 'Séries'
        : fallbackCategory;
    const cat = mapGenresToCategory(genres, baseCat);
    const desc = stripHtml(
      r.longDescription ||
        r.description ||
        r.shortDescription ||
        (r.artistName ? `Par ${r.artistName}` : '')
    ).slice(0, 650);

    return {
      id: `itunes-${r.trackId || r.collectionId || i}`,
      title: title || query,
      year: Number.isFinite(year) ? year : undefined,
      releaseDate,
      category: cat,
      genre: r.primaryGenreName || undefined,
      description: desc,
      posterUrl: hiResPoster,
      backdropUrl: hiResBackdrop || hiResPoster || undefined,
      seriesName: cat === 'Séries' ? title : undefined,
      source: 'iTunes',
      externalId: String(r.trackId || r.collectionId || ''),
    };
  });
}

async function searchWikipedia(
  query: string,
  fallbackCategory: MediaCategory
): Promise<MetadataCandidate[]> {
  for (const lang of ['fr', 'en']) {
    const slug = encodeURIComponent(query.trim().replace(/\s+/g, '_'));
    const data = await fetchJsonWithTimeout<{
      title?: string;
      extract?: string;
      thumbnail?: { source?: string };
      originalimage?: { source?: string };
      pageid?: number;
    }>(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}`, 3000);

    if (data?.title && (data.originalimage?.source || data.thumbnail?.source || data.extract)) {
      const img = data.originalimage?.source || data.thumbnail?.source || '';
      return [
        {
          id: `wiki-${lang}-${data.pageid || slug}`,
          title: data.title,
          category: fallbackCategory,
          description: (data.extract || '').slice(0, 650),
          posterUrl: img,
          backdropUrl: img || undefined,
          source: 'Wikipedia',
        },
      ];
    }
  }
  return [];
}

interface AniListMediaNode {
  id?: number;
  format?: 'TV' | 'TV_SHORT' | 'MOVIE' | 'SPECIAL' | 'OVA' | 'ONA' | 'MUSIC';
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  };
  startDate?: {
    year?: number | null;
    month?: number | null;
    day?: number | null;
  } | null;
  genres?: string[] | null;
  description?: string | null;
  coverImage?: {
    extraLarge?: string | null;
    large?: string | null;
  } | null;
  bannerImage?: string | null;
  studios?: {
    nodes?: Array<{ name?: string | null }>;
  } | null;
}

async function searchAniList(
  query: string,
  fallbackCategory: MediaCategory,
  preferredYear?: number
): Promise<MetadataCandidate[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3800);
  try {
    const gql = `
      query ($search: String) {
        Page(perPage: 5) {
          media(search: $search, type: ANIME, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
            id
            format
            title { romaji english native }
            startDate { year month day }
            genres
            description(asHtml: false)
            coverImage { extraLarge large }
            bannerImage
            studios(isMain: true) { nodes { name } }
          }
        }
      }
    `;
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'PlayOnMediaServer/1.1',
      },
      body: JSON.stringify({ query: gql, variables: { search: query } }),
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as {
      data?: { Page?: { media?: AniListMediaNode[] } };
    };
    const rows = payload?.data?.Page?.media || [];
    if (rows.length === 0) return [];

    return rows
      .map((entry): { item: MetadataCandidate; score: number } | null => {
        const title = (
          entry.title?.english ||
          entry.title?.romaji ||
          entry.title?.native ||
          ''
        ).trim();
        if (!title || !entry.id) return null;

        const year = entry.startDate?.year ?? undefined;
        const month = entry.startDate?.month;
        const day = entry.startDate?.day;
        const releaseDate =
          year && month && day
            ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
            : undefined;

        const isSeriesFormat =
          entry.format === 'TV' ||
          entry.format === 'TV_SHORT' ||
          entry.format === 'OVA' ||
          entry.format === 'ONA';
        const resolvedCat: MediaCategory =
          fallbackCategory === 'Animation'
            ? 'Animation'
            : isSeriesFormat
              ? 'Séries'
              : 'Animation';

        const posterUrl = entry.coverImage?.extraLarge || entry.coverImage?.large || '';
        const backdropUrl = entry.bannerImage || posterUrl || undefined;
        const genreText = entry.genres?.filter(Boolean).slice(0, 3).join(', ') || 'Animation';
        const desc = entry.description ? stripHtml(entry.description).slice(0, 650) : '';

        const bestTitleScore = Math.max(
          computeTitleSimilarityScore(query, title),
          entry.title?.romaji ? computeTitleSimilarityScore(query, entry.title.romaji) : 0
        );
        let score = bestTitleScore;
        if (preferredYear && year) {
          const diff = Math.abs(preferredYear - year);
          if (diff === 0) score += 25;
          else if (diff === 1) score += 10;
          else if (diff > 4) score -= 20;
        }
        if (posterUrl) score += 10;

        return {
          score,
          item: {
            id: `anilist-${entry.id}`,
            title,
            year: year || preferredYear,
            releaseDate,
            category: resolvedCat,
            genre: genreText,
            description: desc,
            posterUrl,
            backdropUrl,
            seriesName: isSeriesFormat ? title : undefined,
            source: 'AniList',
            externalId: String(entry.id),
          },
        };
      })
      .filter((x): x is { item: MetadataCandidate; score: number } => Boolean(x && x.score >= 30))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((x) => x.item);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

interface DeezerAlbumItem {
  id?: number;
  title?: string;
  cover_xl?: string;
  cover_big?: string;
  cover_medium?: string;
  artist?: { name?: string };
  nb_tracks?: number;
}

interface DeezerTrackItem {
  id?: number;
  title?: string;
  artist?: { name?: string };
  album?: {
    id?: number;
    title?: string;
    cover_xl?: string;
    cover_big?: string;
    cover_medium?: string;
  };
}

async function searchDeezer(
  query: string,
  fallbackCategory: MediaCategory
): Promise<MetadataCandidate[]> {
  const [albumsRes, tracksRes] = await Promise.all([
    fetchJsonWithTimeout<{ data?: DeezerAlbumItem[] }>(
      `https://api.deezer.com/search/album?q=${encodeURIComponent(query)}&limit=4`,
      3200
    ),
    fetchJsonWithTimeout<{ data?: DeezerTrackItem[] }>(
      `https://api.deezer.com/search/track?q=${encodeURIComponent(query)}&limit=4`,
      3200
    ),
  ]);

  const candidates: MetadataCandidate[] = [];
  const seenKeys = new Set<string>();

  for (const album of albumsRes?.data || []) {
    const title = (album.title || '').trim();
    const cover = album.cover_xl || album.cover_big || album.cover_medium || '';
    if (!title || !album.id) continue;
    const key = `album:${title.toLowerCase()}:${(album.artist?.name || '').toLowerCase()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    candidates.push({
      id: `deezer-album-${album.id}`,
      title,
      category: fallbackCategory === 'Podcast' ? 'Podcast' : 'Musique',
      genre: undefined,
      collectionName: title,
      description: album.artist?.name
        ? `Album par ${album.artist.name}${album.nb_tracks ? ` · ${album.nb_tracks} titres` : ''}`
        : '',
      posterUrl: cover,
      backdropUrl: cover || undefined,
      actors: album.artist?.name ? [album.artist.name] : undefined,
      source: 'Deezer',
      externalId: String(album.id),
    });
  }

  for (const track of tracksRes?.data || []) {
    const title = (track.title || '').trim();
    const cover =
      track.album?.cover_xl || track.album?.cover_big || track.album?.cover_medium || '';
    if (!title || !track.id) continue;
    const key = `track:${title.toLowerCase()}:${(track.artist?.name || '').toLowerCase()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    candidates.push({
      id: `deezer-track-${track.id}`,
      title,
      category: fallbackCategory === 'Podcast' ? 'Podcast' : 'Musique',
      genre: undefined,
      collectionName: track.album?.title || undefined,
      description: [
        track.artist?.name ? `Par ${track.artist.name}` : '',
        track.album?.title ? `Album : ${track.album.title}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      posterUrl: cover,
      backdropUrl: cover || undefined,
      actors: track.artist?.name ? [track.artist.name] : undefined,
      source: 'Deezer',
      externalId: String(track.id),
    });
  }

  return candidates.slice(0, 4);
}

function buildWikipediaMediaSearchTerms(
  query: string,
  fallbackCategory: MediaCategory,
  preferredYear?: number
): string[] {
  const cleaned = query.trim();
  if (!cleaned) return [];
  const terms: string[] = [];
  if (fallbackCategory === 'Séries') {
    terms.push(`${cleaned} série télévisée`, cleaned);
  } else if (fallbackCategory === 'Documentaire') {
    terms.push(`${cleaned} documentaire`, cleaned);
  } else if (fallbackCategory === 'Animation') {
    terms.push(`${cleaned} animation`, cleaned);
  } else if (fallbackCategory === 'Film') {
    terms.push(
      preferredYear ? `${cleaned} film ${preferredYear}` : `${cleaned} film`,
      cleaned
    );
  } else {
    terms.push(cleaned);
  }
  return Array.from(new Set(terms));
}

async function fetchWikidataReleaseMeta(
  entityId: string
): Promise<{ year?: number; releaseDate?: string; imdbId?: string; imageUrl?: string }> {
  if (!/^Q\d+$/.test(entityId)) return {};
  const data = await fetchJsonWithTimeout<{
    entities?: Record<
      string,
      {
        claims?: {
          P577?: Array<{ mainsnak?: { datavalue?: { value?: { time?: string } } } }>;
          P345?: Array<{ mainsnak?: { datavalue?: { value?: string } } }>;
          P18?: Array<{ mainsnak?: { datavalue?: { value?: string } } }>;
        };
      }
    >;
  }>(
    `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(entityId)}&props=claims&format=json`,
    2500
  );
  const claims = data?.entities?.[entityId]?.claims;
  if (!claims) return {};

  const rawTime = claims.P577?.[0]?.mainsnak?.datavalue?.value?.time || '';
  const dateMatch = /^\+?(\d{4})-(\d{2})-(\d{2})/.exec(rawTime);
  const year = dateMatch ? parseInt(dateMatch[1], 10) : undefined;
  const releaseDate =
    dateMatch && dateMatch[2] !== '00' && dateMatch[3] !== '00'
      ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`
      : undefined;

  const rawImdb = claims.P345?.[0]?.mainsnak?.datavalue?.value;
  const imdbId = typeof rawImdb === 'string' && /^tt\d+$/.test(rawImdb) ? rawImdb : undefined;
  const rawImg = claims.P18?.[0]?.mainsnak?.datavalue?.value;
  const imageUrl =
    typeof rawImg === 'string' && rawImg.trim()
      ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(rawImg.trim())}?width=900`
      : undefined;

  return {
    year: year && year >= 1900 && year <= 2035 ? year : undefined,
    releaseDate,
    imdbId,
    imageUrl,
  };
}

async function searchWikipediaAndWikidata(
  query: string,
  fallbackCategory: MediaCategory,
  preferredYear?: number
): Promise<MetadataCandidate[]> {
  const searchTerms = buildWikipediaMediaSearchTerms(query, fallbackCategory, preferredYear).slice(
    0,
    2
  );
  if (searchTerms.length === 0) return [];

  const searchPairs = (['fr', 'en'] as const).flatMap((lang) =>
    searchTerms.map((term, termIdx) => ({ lang, term, termIdx }))
  );

  const searchResults = await Promise.all(
    searchPairs.map(async ({ lang, term, termIdx }) => {
      const searchRes = await fetchJsonWithTimeout<{
        query?: {
          search?: Array<{ pageid?: number; title?: string; snippet?: string }>;
        };
      }>(
        `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(term)}&format=json&srlimit=3`,
        2100
      );
      const hits = searchRes?.query?.search || [];
      const scoredHits = hits
        .map((h) => {
          const titleClean = (h.title || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
          const snippet = stripHtml(h.snippet || '').toLowerCase();
          let score = Math.max(
            computeTitleSimilarityScore(query, h.title || ''),
            computeTitleSimilarityScore(query, titleClean)
          );
          if (
            snippet.includes('film') ||
            snippet.includes('série') ||
            snippet.includes('series') ||
            snippet.includes('documentaire') ||
            snippet.includes('album') ||
            snippet.includes('animation')
          ) {
            score += 20;
          }
          if (preferredYear && snippet.includes(String(preferredYear))) {
            score += 20;
          }
          if (lang === 'fr') score += 4;
          if (termIdx === 0) score += 2;
          return { lang, hit: h, score };
        })
        .filter((x) => x.score >= 45 && x.hit.title)
        .sort((a, b) => b.score - a.score);

      return scoredHits[0] || null;
    })
  );

  const bestCandidate = searchResults
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
    .sort((a, b) => b.score - a.score)[0];

  const bestTitle = bestCandidate?.hit.title;
  if (bestTitle) {
    const { lang, hit: best } = bestCandidate;
    const pageData = await fetchJsonWithTimeout<{
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            title?: string;
            extract?: string;
            thumbnail?: { source?: string };
            original?: { source?: string };
            pageprops?: { wikibase_item?: string };
          }
        >;
      };
    }>(
      `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts|pageimages|pageprops&exintro=1&explaintext=1&piprop=thumbnail|original&pithumbsize=900&titles=${encodeURIComponent(bestTitle)}&format=json`,
      2200
    );

    const page = Object.values(pageData?.query?.pages || {})[0];
    if (page?.title && page.extract) {
      const wikibaseId = page.pageprops?.wikibase_item;
      const wdMeta = wikibaseId ? await fetchWikidataReleaseMeta(wikibaseId) : {};
      const img = page.original?.source || page.thumbnail?.source || wdMeta.imageUrl || '';
      const cleanTitle = page.title
        .replace(/\s*\((?:film|série|serie|téléfilm|documentaire|album)[^)]*\)\s*$/i, '')
        .trim();
      const year = wdMeta.year || extractExplicitYearFromText(page.extract) || preferredYear;

      return [
        {
          id: `wiki-${lang}-${page.pageid || best.pageid || encodeURIComponent(page.title)}`,
          title: cleanTitle || page.title,
          year,
          releaseDate: wdMeta.releaseDate,
          category: fallbackCategory,
          description: stripHtml(page.extract).slice(0, 650),
          posterUrl: img,
          backdropUrl: img || undefined,
          seriesName: fallbackCategory === 'Séries' ? cleanTitle || page.title : undefined,
          source: 'Wikipedia',
          externalId: wdMeta.imdbId || wikibaseId,
        },
      ];
    }
  }

  // Direct Wikidata fallback if Wikipedia pages weren't matched
  const wdSearch = await fetchJsonWithTimeout<{
    search?: Array<{ id?: string; label?: string; description?: string }>;
  }>(
    `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(query)}&language=fr&format=json&limit=4`,
    2200
  );
  const wdHit = (wdSearch?.search || []).find((entry) => {
    const desc = (entry.description || '').toLowerCase();
    return (
      desc.includes('film') ||
      desc.includes('série') ||
      desc.includes('series') ||
      desc.includes('album') ||
      desc.includes('documentaire') ||
      desc.includes('animation')
    );
  });
  if (wdHit?.id && wdHit.label) {
    const wdMeta = await fetchWikidataReleaseMeta(wdHit.id);
    return [
      {
        id: `wikidata-${wdHit.id}`,
        title: wdHit.label,
        year: wdMeta.year || preferredYear,
        releaseDate: wdMeta.releaseDate,
        category: fallbackCategory,
        description: wdHit.description || '',
        posterUrl: wdMeta.imageUrl || '',
        backdropUrl: wdMeta.imageUrl,
        source: 'Wikidata',
        externalId: wdMeta.imdbId || wdHit.id,
      },
    ];
  }

  return [];
}

const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const EMPTY_SEARCH_CACHE_TTL_MS = 60 * 1000;
const MAX_SEARCH_CACHE_ENTRIES = 200;
const metadataSearchCache = new Map<
  string,
  { expiresAt: number; results: MetadataCandidate[] }
>();
const inFlightMetadataSearches = new Map<string, Promise<MetadataCandidate[]>>();

export async function searchMetadataCandidates(opts: {
  query: string;
  category?: MediaCategory;
  year?: number;
  mediaKind?: MediaKind;
  source?: MetadataSourcePreference;
}): Promise<MetadataCandidate[]> {
  const query = opts.query.trim();
  if (!query) return [];
  const fallbackCategory = opts.category || (opts.mediaKind === 'audio' ? 'Musique' : 'Film');
  const sourcePref: MetadataSourcePreference = opts.source || 'auto';

  const cacheKey = `${opts.mediaKind || 'video'}|${sourcePref}|${fallbackCategory}|${opts.year || ''}|${query.toLowerCase()}`;
  const now = Date.now();
  const cached = metadataSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    metadataSearchCache.delete(cacheKey);
    metadataSearchCache.set(cacheKey, cached);
    return cached.results.map((entry) => ({
      ...entry,
      actors: entry.actors ? [...entry.actors] : undefined,
    }));
  }

  const inflight = inFlightMetadataSearches.get(cacheKey);
  if (inflight) {
    const shared = await inflight;
    return shared.map((entry) => ({
      ...entry,
      actors: entry.actors ? [...entry.actors] : undefined,
    }));
  }

  const runSearch = async (): Promise<MetadataCandidate[]> => {
    const tasks: Promise<MetadataCandidate[]>[] = [];
    if (opts.mediaKind !== 'audio') {
      if ((sourcePref === 'auto' || sourcePref === 'tmdb') && isTmdbConfigured()) {
        tasks.push(searchTmdb(query, fallbackCategory, opts.year));
      }
      if (sourcePref === 'auto' || sourcePref === 'imdb') {
        tasks.push(searchImdb(query, fallbackCategory, opts.year));
      }
      if (
        sourcePref === 'tvmaze' ||
        (sourcePref === 'auto' &&
          (fallbackCategory === 'Séries' ||
            fallbackCategory === 'Animation' ||
            fallbackCategory === 'Documentaire'))
      ) {
        tasks.push(searchTvMaze(query, fallbackCategory));
      }
      if (
        sourcePref === 'anilist' ||
        (sourcePref === 'auto' && fallbackCategory === 'Animation')
      ) {
        tasks.push(searchAniList(query, fallbackCategory, opts.year));
      }
      if (sourcePref === 'auto' || sourcePref === 'wikipedia') {
        tasks.push(searchWikipediaAndWikidata(query, fallbackCategory, opts.year));
      }
    } else if (sourcePref === 'auto' || sourcePref === 'deezer') {
      tasks.push(searchDeezer(query, fallbackCategory));
    }

    if (sourcePref === 'auto' || sourcePref === 'itunes') {
      tasks.push(searchItunes(query, fallbackCategory, opts.mediaKind || 'video'));
    }

    const settled = await Promise.allSettled(tasks);
    const merged: MetadataCandidate[] = [];
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value.length > 0) {
        merged.push(...res.value);
      }
    }

    if (merged.length === 0 && sourcePref === 'auto') {
      const wiki = await searchWikipedia(query, fallbackCategory);
      merged.push(...wiki);
    }

    // Cross-fill missing descriptions, wide backdrops, genres or actors from closely matching siblings
    for (const c of merged) {
      const richFallback =
        merged.find(
          (m) =>
            m !== c &&
            computeTitleSimilarityScore(c.title, m.title) >= 75 &&
            (m.source === 'TMDB' ||
              m.source === 'TVMaze' ||
              m.source === 'AniList' ||
              m.source === 'Wikipedia' ||
              m.source === 'Deezer' ||
              m.source === 'iTunes' ||
              Boolean(m.description))
        ) || null;
      if (richFallback) {
        if ((!c.backdropUrl || c.backdropUrl === c.posterUrl) && richFallback.backdropUrl) {
          c.backdropUrl = richFallback.backdropUrl;
        }
        if ((!c.description || c.description.length < 35) && richFallback.description) {
          c.description = richFallback.description;
        }
        if (!c.genre && richFallback.genre) {
          c.genre = richFallback.genre;
        }
        if (!c.releaseDate && richFallback.releaseDate) {
          c.releaseDate = richFallback.releaseDate;
        }
        if (!c.collectionName && richFallback.collectionName) {
          c.collectionName = richFallback.collectionName;
        }
        if ((!c.actors || c.actors.length === 0) && richFallback.actors?.length) {
          c.actors = richFallback.actors;
        }
      }
    }

    const sourcePriorityWeight = (src: MetadataSourceName): number => {
      if (sourcePref !== 'auto') {
        if (src.toLowerCase() === sourcePref) return 45;
      }
      if (src === 'TMDB') return 38;
      if (src === 'IMDb') return 24;
      if (src === 'AniList') return fallbackCategory === 'Animation' ? 28 : 16;
      if (src === 'TVMaze') return 18;
      if (src === 'Deezer') return opts.mediaKind === 'audio' ? 26 : 12;
      if (src === 'iTunes') return 14;
      if (src === 'Wikipedia') return 10;
      if (src === 'Wikidata') return 8;
      return 0;
    };

    const seen = new Set<string>();
    const finalResults = merged
      .filter((item) => {
        const key = `${item.source}:${item.title.toLowerCase()}:${item.year || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => {
        const scoreItem = (cand: MetadataCandidate) => {
          let s = computeTitleSimilarityScore(query, cand.title) + sourcePriorityWeight(cand.source);
          if (opts.year && cand.year) {
            const diff = Math.abs(opts.year - cand.year);
            if (diff === 0) s += 16;
            else if (diff === 1) s += 6;
            else if (diff > 4) s -= 15;
          } else if (cand.year) {
            s += 6;
          }
          if (cand.posterUrl) s += 10;
          if (cand.backdropUrl && cand.backdropUrl !== cand.posterUrl) s += 6;
          if (cand.description && cand.description.length > 35) s += 12;
          return s;
        };
        return scoreItem(b) - scoreItem(a);
      })
      .slice(0, 10)
      .map((cand) => ({
        ...cand,
        posterUrl: cand.posterUrl?.trim().startsWith('//')
          ? `https:${cand.posterUrl.trim()}`
          : cand.posterUrl,
        backdropUrl: cand.backdropUrl?.trim().startsWith('//')
          ? `https:${cand.backdropUrl.trim()}`
          : cand.backdropUrl,
      }));

    if (metadataSearchCache.size >= MAX_SEARCH_CACHE_ENTRIES) {
      const oldestKey = metadataSearchCache.keys().next().value;
      if (oldestKey) metadataSearchCache.delete(oldestKey);
    }
    metadataSearchCache.set(cacheKey, {
      expiresAt: Date.now() + (finalResults.length > 0 ? SEARCH_CACHE_TTL_MS : EMPTY_SEARCH_CACHE_TTL_MS),
      results: finalResults,
    });
    return finalResults;
  };

  const promise = runSearch().finally(() => {
    inFlightMetadataSearches.delete(cacheKey);
  });
  inFlightMetadataSearches.set(cacheKey, promise);
  const results = await promise;
  return results.map((entry) => ({
    ...entry,
    actors: entry.actors ? [...entry.actors] : undefined,
  }));
}
