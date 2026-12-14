import { useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { FolderOpen, Upload, X } from 'lucide-react';
import type { MediaCategory, MediaItem, PrivacyVisibility } from '../types/media';
import { formatBytes } from '../utils/format';

interface UploadModalProps {
  open: boolean;
  authToken: string | null;
  onClose: () => void;
  onUploaded: (item: MediaItem) => void;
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

const ACCEPTED_EXTS =
  /\.(mp4|webm|mov|m4v|mkv|avi|ts|m2ts|wmv|flv|ogv|mp3|m4a|aac|ac3|eac3|dts|alac|opus|wma|aiff|wav|ogg|flac)$/i;

export function UploadModal({ open, authToken, onClose, onUploaded }: UploadModalProps) {
  const [mode, setMode] = useState<'file' | 'folder'>('file');
  const [files, setFiles] = useState<File[]>([]);
  const [title, setTitle] = useState('');
  const [seriesName, setSeriesName] = useState('');
  const [category, setCategory] = useState<MediaCategory>('Film');
  const [year, setYear] = useState(new Date().getFullYear());
  const [visibility, setVisibility] = useState<PrivacyVisibility>('external');
  const [description, setDescription] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState<number>(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSingleFile = (picked: File | null) => {
    setError('');
    if (!picked) {
      setFiles([]);
      return;
    }
    setFiles([picked]);
    if (!title) {
      const base = picked.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      setTitle(base.slice(0, 80));
    }
    if (/\.(mp3|m4a|aac|ac3|eac3|dts|alac|opus|wma|aiff|wav|ogg|flac)$/i.test(picked.name)) {
      setCategory('Musique');
    }
  };

  const handleFolderPick = (fileList: FileList | null) => {
    setError('');
    if (!fileList || fileList.length === 0) {
      setFiles([]);
      return;
    }
    const validFiles = Array.from(fileList).filter((f) => ACCEPTED_EXTS.test(f.name));
    if (validFiles.length === 0) {
      setError('Aucun fichier vidéo ou audio compatible trouvé dans ce dossier.');
      setFiles([]);
      return;
    }
    setFiles(validFiles);
    const firstRel = (validFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (firstRel && firstRel.includes('/')) {
      const folderName = firstRel.split('/')[0];
      setSeriesName(folderName);
    }
  };

  const uploadSingleWithProgress = (
    currentFile: File,
    headers: Record<string, string>,
    fileIndex: number,
    totalFiles: number
  ) =>
    new Promise<{ item?: MediaItem; error?: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const startedAt = Date.now();
      xhr.open('POST', '/api/media/upload', true);
      for (const [k, v] of Object.entries(headers)) {
        xhr.setRequestHeader(k, v);
      }
      xhr.upload.onprogress = (evt) => {
        if (!evt.lengthComputable) return;
        const pct = Math.min(100, Math.round((evt.loaded / evt.total) * 100));
        setUploadPct(pct);
        const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
        const mbps = evt.loaded / (1024 * 1024) / elapsedSec;
        setProgressLabel(
          `Transfert ${fileIndex + 1}/${totalFiles} : ${currentFile.name} · ${pct}% (${mbps.toFixed(1)} Mo/s)`
        );
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}') as { item?: MediaItem; error?: string };
          if (xhr.status >= 200 && xhr.status < 300 && parsed.item) {
            resolve(parsed);
          } else {
            resolve({ error: parsed.error || `Échec HTTP ${xhr.status}` });
          }
        } catch {
          resolve({ error: `Réponse serveur invalide (${xhr.status})` });
        }
      };
      xhr.onerror = () => reject(new Error('Erreur réseau lors du transfert.'));
      xhr.send(currentFile);
    });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (files.length === 0) {
      setError('Sélectionnez un fichier ou un dossier contenant des médias.');
      return;
    }

    setUploading(true);
    setUploadPct(0);
    setError('');
    try {
      for (let i = 0; i < files.length; i++) {
        const currentFile = files[i];
        setUploadPct(0);
        setProgressLabel(`Transfert ${i + 1}/${files.length} : ${currentFile.name}`);

        const fileTitle =
          files.length === 1 && title.trim()
            ? title.trim()
            : currentFile.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');

        const headers: Record<string, string> = {
          'Content-Type': 'application/octet-stream',
          'X-Media-Title': encodeURIComponent(fileTitle.slice(0, 80)),
          'X-Media-Filename': encodeURIComponent(currentFile.name),
          'X-Media-Category': encodeURIComponent(category),
          'X-Media-Visibility': visibility,
          'X-Media-Description': encodeURIComponent(description.trim()),
          'X-Media-Series': encodeURIComponent(seriesName.trim()),
          'X-Media-Year': String(year),
        };
        if (authToken) {
          headers.Authorization = `Bearer ${authToken}`;
        }

        const data = await uploadSingleWithProgress(currentFile, headers, i, files.length);
        if (!data.item) {
          setError(data.error || `Échec de l’import pour ${currentFile.name}.`);
          return;
        }
        onUploaded(data.item);
      }

      setFiles([]);
      setTitle('');
      setSeriesName('');
      setDescription('');
      setProgressLabel('');
      setUploadPct(0);
      onClose();
    } catch {
      setError('Erreur réseau lors de l’envoi vers votre serveur Windows.');
    } finally {
      setUploading(false);
    }
  };

  const folderInputProps = {
    webkitdirectory: '',
    directory: '',
  } as InputHTMLAttributes<HTMLInputElement>;

  const totalBytes = files.reduce((acc, f) => acc + f.size, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Importer un média ou un dossier"
    >
      <div className="w-full max-w-lg max-h-[92dvh] overflow-y-auto playon-scroll bg-[#11151E] border border-white/10 rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
          <h2 className="text-lg font-semibold text-[#F4F5F7]">
            Importer vers le serveur hôte
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#090B10] border border-white/[0.06]">
            <button
              type="button"
              onClick={() => {
                setMode('file');
                setFiles([]);
              }}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                mode === 'file' ? 'playon-btn-primary' : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              Fichier unique
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('folder');
                setFiles([]);
              }}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                mode === 'folder' ? 'playon-btn-primary' : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              Sélecteur de dossier entier
            </button>
          </div>

          <label className="block border border-dashed border-white/20 hover:border-[#FB923C]/70 rounded-xl p-5 text-center cursor-pointer transition-colors bg-[#090B10]/60">
            {mode === 'file' ? (
              <input
                name="upload-single-file"
                type="file"
                accept=".mp4,.webm,.mov,.m4v,.mkv,.avi,.ts,.m2ts,.wmv,.flv,.ogv,.mp3,.m4a,.aac,.ac3,.eac3,.dts,.alac,.opus,.wma,.aiff,.wav,.ogg,.flac,video/*,audio/*"
                className="sr-only"
                onChange={(e) => handleSingleFile(e.target.files?.[0] || null)}
              />
            ) : (
              <input
                name="upload-folder-files"
                type="file"
                multiple
                {...folderInputProps}
                className="sr-only"
                onChange={(e) => handleFolderPick(e.target.files)}
              />
            )}

            {mode === 'folder' ? (
              <FolderOpen className="w-6 h-6 mx-auto mb-2 text-[#FB923C]" />
            ) : (
              <Upload className="w-6 h-6 mx-auto mb-2 text-[#FB923C]" />
            )}

            {files.length > 0 ? (
              <div className="space-y-1">
                <p className="text-sm font-medium text-[#F4F5F7] truncate">
                  {files.length === 1
                    ? files[0].name
                    : `${files.length} fichiers prêts dans le dossier`}
                </p>
                <p className="text-xs text-[#9AA3B2] tabular-nums">{formatBytes(totalBytes)}</p>
              </div>
            ) : (
              <div className="space-y-1">
                <p className="text-sm font-medium text-[#F4F5F7]">
                  {mode === 'folder'
                    ? 'Sélectionner un dossier complet (Série, Album, Films)'
                    : 'Choisir une vidéo ou piste audio'}
                </p>
                <p className="text-xs text-[#9AA3B2]">
                  MP4, MKV, AVI, H.265/H.264, MOV, WebM, FLAC, ALAC, AAC, AC3, DTS, MP3
                </p>
              </div>
            )}
          </label>

          {mode === 'file' ? (
            <div className="space-y-1.5">
              <label htmlFor="media-title" className="block text-xs font-medium text-[#9AA3B2]">
                Titre d’affichage
              </label>
              <input
                id="media-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex. Concert acoustique 2026"
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <label htmlFor="series-name" className="block text-xs font-medium text-[#9AA3B2]">
                Nom du dossier / Série / Album
              </label>
              <input
                id="series-name"
                type="text"
                value={seriesName}
                onChange={(e) => setSeriesName(e.target.value)}
                placeholder="Nom regroupant les fichiers du dossier"
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="media-category" className="block text-xs font-medium text-[#9AA3B2]">
                Catégorie
              </label>
              <select
                id="media-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as MediaCategory)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="media-year" className="block text-xs font-medium text-[#9AA3B2]">
                Année
              </label>
              <input
                id="media-year"
                type="number"
                min={1900}
                max={2100}
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="media-visibility" className="block text-xs font-medium text-[#9AA3B2]">
                Portée
              </label>
              <select
                id="media-visibility"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as PrivacyVisibility)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              >
                <option value="localhost">Localhost</option>
                <option value="lan">Réseau LAN</option>
                <option value="external">Externe</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="media-desc" className="block text-xs font-medium text-[#9AA3B2]">
              Description (optionnel — jaquette et bannière recherchées automatiquement sur IMDb/TVMaze)
            </label>
            <textarea
              id="media-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Laissez vide pour récupérer automatiquement synopsis, cover art et bannière..."
              className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            />
          </div>

          {progressLabel && (
            <div className="space-y-1.5">
              <p className="text-xs text-[#FDBA74] font-mono tabular-nums">{progressLabel}</p>
              {uploading && (
                <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full playon-gradient-bar transition-all duration-150"
                    style={{ width: `${Math.max(4, uploadPct)}%` }}
                  />
                </div>
              )}
            </div>
          )}
          {error && <p className="text-xs text-[#EF4444]">{error}</p>}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={uploading || files.length === 0}
              className="px-5 py-2 rounded-lg playon-btn-primary text-sm disabled:opacity-50 cursor-pointer"
            >
              {uploading ? 'Import en cours...' : 'Ajouter au serveur'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
