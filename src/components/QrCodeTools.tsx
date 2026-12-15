import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  Check,
  Copy,
  Download,
  ExternalLink,
  ImageUp,
  QrCode,
  Tv,
  X,
} from 'lucide-react';
import type { NetworkStatus } from '../types/media';
import { getPlayOnServerOrigin } from '../utils/clientVersion';

export interface ParsedPlayOnQr {
  serverUrl: string;
  inviteCode?: string;
}

function sanitizeHttpOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin.replace(/\/$/, '');
  } catch {
    return '';
  }
}

export function parsePlayOnQrPayload(rawText: string): ParsedPlayOnQr | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as {
        serverUrl?: string;
        server?: string;
        url?: string;
        httpUrl?: string;
        inviteCode?: string;
      };
      const candidate = obj.serverUrl || obj.httpUrl || obj.server || obj.url || '';
      const origin = sanitizeHttpOrigin(candidate);
      if (origin) {
        return {
          serverUrl: origin,
          inviteCode: typeof obj.inviteCode === 'string' ? obj.inviteCode.trim().toUpperCase() : undefined,
        };
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  try {
    const normalized = trimmed.startsWith('playon://')
      ? trimmed.replace(/^playon:\/\//i, 'https://')
      : trimmed;
    const url = new URL(normalized);
    const inviteParam =
      url.searchParams.get('invite') || url.searchParams.get('code') || undefined;
    const nestedServer = url.searchParams.get('server');
    if (nestedServer) {
      const nestedOrigin = sanitizeHttpOrigin(nestedServer);
      if (nestedOrigin) {
        return {
          serverUrl: nestedOrigin,
          inviteCode: inviteParam ? inviteParam.trim().toUpperCase() : undefined,
        };
      }
    }
    if (!trimmed.startsWith('playon://')) {
      const origin = sanitizeHttpOrigin(url.toString());
      if (origin) {
        return {
          serverUrl: origin,
          inviteCode: inviteParam ? inviteParam.trim().toUpperCase() : undefined,
        };
      }
    }
  } catch {
    if (/^[a-zA-Z0-9.-]+(:\d{2,5})?$/.test(trimmed)) {
      const origin = sanitizeHttpOrigin(`http://${trimmed}`);
      if (origin) return { serverUrl: origin };
    }
  }

  return null;
}

export function QrCodeDisplay({
  value,
  size = 180,
  alt = 'Code QR PlayOn',
}: {
  value: string;
  size?: number;
  alt?: string;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    if (!value) {
      setDataUrl('');
      return;
    }
    import('qrcode')
      .then((mod) => {
        const qrApi = (mod.default || mod) as typeof import('qrcode');
        return qrApi.toDataURL(value, {
          width: Math.max(240, size * 2),
          margin: 2,
          errorCorrectionLevel: 'M',
          color: {
            dark: '#090B10',
            light: '#FFFFFF',
          },
        });
      })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  return (
    <div
      className="bg-white p-2.5 rounded-2xl shadow-lg inline-flex items-center justify-center shrink-0"
      style={{ width: size + 20, height: size + 20 }}
    >
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={alt}
          width={size}
          height={size}
          className="block w-full h-full object-contain rounded-lg"
        />
      ) : (
        <QrCode className="w-10 h-10 text-[#090B10]/40" />
      )}
    </div>
  );
}

export function QrCameraScanner({
  onDetected,
  onClose,
}: {
  onDetected: (parsed: ParsedPlayOnQr) => void;
  onClose?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const jsQrRef = useRef<typeof import('jsqr').default | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [scannerError, setScannerError] = useState('');

  const loadJsQr = async () => {
    if (jsQrRef.current) return jsQrRef.current;
    const mod = await import('jsqr');
    const fn = (mod.default || mod) as typeof import('jsqr').default;
    jsQrRef.current = fn;
    return fn;
  };

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  useEffect(() => {
    if (!cameraActive) return;
    let cancelled = false;
    let rafId = 0;

    const tick = () => {
      if (cancelled) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const jsQrFn = jsQrRef.current;
      if (video && canvas && jsQrFn && video.readyState >= video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQrFn(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });
          if (code?.data) {
            const parsed = parsePlayOnQrPayload(code.data);
            if (parsed) {
              stopCamera();
              onDetected(parsed);
              return;
            }
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    void loadJsQr().then(() => {
      if (!cancelled) {
        rafId = window.requestAnimationFrame(tick);
      }
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [cameraActive, onDetected]);

  const startCamera = async () => {
    setScannerError('');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setScannerError(
        'Caméra indisponible dans ce navigateur. Importez une image QR ou collez le lien ci-dessus.'
      );
      return;
    }
    try {
      const [stream] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        }),
        loadJsQr(),
      ]);
      streamRef.current = stream;
      setCameraActive(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      }, 30);
    } catch {
      setScannerError(
        'Accès caméra refusé ou indisponible. Vous pouvez importer une capture du code QR ci-dessous.'
      );
    }
  };

  const handleImageFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScannerError('');
    try {
      const [bitmap, jsQrFn] = await Promise.all([
        createImageBitmap(file),
        loadJsQr(),
      ]);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setScannerError('Impossible de lire l’image sélectionnée.');
        return;
      }
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQrFn(imgData.data, imgData.width, imgData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (!code?.data) {
        setScannerError('Aucun code QR PlayOn détecté dans cette image.');
        return;
      }
      const parsed = parsePlayOnQrPayload(code.data);
      if (!parsed) {
        setScannerError('Le code QR lu ne contient pas une adresse HTTP/HTTPS PlayOn valide.');
        return;
      }
      stopCamera();
      onDetected(parsed);
    } catch {
      setScannerError('Impossible de décoder ce fichier image.');
    }
  };

  return (
    <div className="rounded-xl bg-[#090B10] border border-white/10 p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#F4F5F7] flex items-center gap-1.5">
          <QrCode className="w-3.5 h-3.5 text-[#FB923C]" />
          <span>Scanner un code QR</span>
        </span>
        {onClose && (
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Fermer le scanner"
            className="p-1 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {cameraActive ? (
        <div className="relative rounded-xl overflow-hidden bg-black aspect-video border border-[#FB923C]/40">
          <video
            ref={videoRef}
            playsInline
            muted
            disablePictureInPicture
            className="w-full h-full object-cover pointer-events-none"
          />
          <canvas ref={canvasRef} className="hidden" />
          <div className="absolute inset-0 pointer-events-none border-2 border-[#FB923C]/50 m-6 rounded-xl" />
          <button
            type="button"
            onClick={stopCamera}
            className="absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-black/75 text-xs text-[#F4F5F7] border border-white/15 cursor-pointer"
          >
            Arrêter caméra
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={startCamera}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Caméra QR</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer"
          >
            <ImageUp className="w-3.5 h-3.5 text-[#FB923C]" />
            <span>Image QR</span>
          </button>
          <input
            ref={fileInputRef}
            name="qr-image-file"
            type="file"
            accept="image/*"
            onChange={handleImageFile}
            className="hidden"
          />
        </div>
      )}

      {scannerError && <p className="text-[11px] text-[#EF4444] leading-snug">{scannerError}</p>}
    </div>
  );
}

export function ServerConnectionQrPanel({
  network,
  compact = false,
  onConnectUrl,
}: {
  network: NetworkStatus | null;
  compact?: boolean;
  onConnectUrl?: (parsed: ParsedPlayOnQr) => void;
}) {
  const [qrMode, setQrMode] = useState<'auto-os' | 'browser' | 'tv'>('auto-os');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const { autoOsQrUrl, browserQrUrl, tvQrUrl, httpsTvUrl, lanTvUrl } = useMemo(() => {
    const windowOrigin =
      typeof window !== 'undefined' ? sanitizeHttpOrigin(getPlayOnServerOrigin()) : '';
    const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(windowOrigin);

    const validLanOrigins = (network?.lanUrls || [])
      .map((u) => sanitizeHttpOrigin(u))
      .filter((u) => Boolean(u) && !u.includes('://169.254.'));

    const lanOrigin = validLanOrigins[0] || (!isLoopback ? windowOrigin : '') || '';
    const externalOrigin = sanitizeHttpOrigin(network?.externalUrl || '');
    const httpsWindowOrigin = windowOrigin.startsWith('https://') ? windowOrigin : '';

    const httpsTargetBase =
      (externalOrigin.startsWith('https://') ? externalOrigin : '') ||
      httpsWindowOrigin ||
      externalOrigin;
    const preferredBase = httpsTargetBase || lanOrigin || windowOrigin;

    const installParams = new URLSearchParams();
    if (preferredBase) installParams.set('server', preferredBase);
    if (lanOrigin && lanOrigin !== preferredBase) installParams.set('lan', lanOrigin);

    return {
      autoOsQrUrl: preferredBase ? `${preferredBase}/install?${installParams.toString()}` : '',
      browserQrUrl: preferredBase ? `${preferredBase}/?mode=client` : '',
      tvQrUrl: preferredBase ? `${preferredBase}/?mode=tv` : '',
      httpsTvUrl: httpsTargetBase ? `${httpsTargetBase}/?mode=tv` : '',
      lanTvUrl: lanOrigin ? `${lanOrigin}/?mode=tv` : '',
    };
  }, [network]);

  const activeQrValue =
    qrMode === 'auto-os' ? autoOsQrUrl : qrMode === 'tv' ? tvQrUrl : browserQrUrl;

  const copyUrl = (key: string, value: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    });
  };

  return (
    <section
      className={`bg-[#11151E] border border-white/[0.08] rounded-2xl min-w-0 w-full ${
        compact ? 'p-3.5 sm:p-4 space-y-3.5' : 'p-4 sm:p-6 space-y-4'
      }`}
    >
      {/* 3-Tab Selector: Auto-OS vs Browser vs Mode TV */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#090B10] border border-white/[0.06]">
        <button
          type="button"
          onClick={() => setQrMode('auto-os')}
          className={`flex items-center justify-center gap-2 min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition-all ${
            qrMode === 'auto-os'
              ? 'playon-btn-primary'
              : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
          }`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Auto-OS (App)</span>
        </button>
        <button
          type="button"
          onClick={() => setQrMode('browser')}
          className={`flex items-center justify-center gap-2 min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition-all ${
            qrMode === 'browser'
              ? 'playon-btn-primary'
              : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
          }`}
        >
          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          <span>Lien Navigateur</span>
        </button>
        <button
          type="button"
          onClick={() => setQrMode('tv')}
          className={`flex items-center justify-center gap-2 min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition-all ${
            qrMode === 'tv'
              ? 'playon-btn-primary'
              : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
          }`}
        >
          <Tv className="w-3.5 h-3.5 shrink-0" />
          <span>Mode TV (Samsung / TV)</span>
        </button>
      </div>

      {/* Always-visible QR Code */}
      <div className="flex flex-col items-center gap-3.5 w-full">
        <QrCodeDisplay
          value={activeQrValue}
          size={compact ? 164 : 188}
          alt={
            qrMode === 'auto-os'
              ? 'Code QR Auto-OS PlayOn'
              : qrMode === 'tv'
                ? 'Code QR Mode TV PlayOn'
                : 'Code QR Lien Navigateur PlayOn'
          }
        />

        {!compact && (
          <div className="w-full max-w-2xl grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.06] min-w-0">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-[#9AA3B2]">
                  HTTPS TV (Externe / Smart TV)
                </p>
                <p className="font-mono text-[#F4F5F7] truncate">
                  {httpsTvUrl || 'Tunnel HTTPS non actif (voir onglet Réseau)'}
                </p>
              </div>
              {httpsTvUrl && (
                <button
                  type="button"
                  onClick={() => copyUrl('qr-https-tv', httpsTvUrl)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#171C28] border border-white/10 text-[#FDBA74] shrink-0 cursor-pointer"
                >
                  {copiedKey === 'qr-https-tv' ? (
                    <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'qr-https-tv' ? 'Copié' : 'Copier'}</span>
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.06] min-w-0">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-[#9AA3B2]">
                  Wi-Fi Local TV (LAN)
                </p>
                <p className="font-mono text-[#F4F5F7] truncate">
                  {lanTvUrl || activeQrValue}
                </p>
              </div>
              {(lanTvUrl || activeQrValue) && (
                <button
                  type="button"
                  onClick={() => copyUrl('qr-lan-tv', lanTvUrl || activeQrValue)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#171C28] border border-white/10 text-[#FDBA74] shrink-0 cursor-pointer"
                >
                  {copiedKey === 'qr-lan-tv' ? (
                    <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'qr-lan-tv' ? 'Copié' : 'Copier'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {onConnectUrl && (
          <div className="w-full max-w-xl space-y-2 flex flex-col items-center">
            <button
              type="button"
              onClick={() => setScannerOpen((v) => !v)}
              aria-label="Scanner un code QR avec la caméra"
              className={`inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                scannerOpen
                  ? 'bg-[#FB923C]/15 border-[#FB923C]/50 text-[#FDBA74]'
                  : 'bg-[#171C28] border-white/10 text-[#F4F5F7] hover:border-[#FB923C]/50'
              }`}
            >
              <Camera className="w-3.5 h-3.5 text-[#FB923C]" />
              <span>Scanner un code QR</span>
            </button>

            {scannerOpen && (
              <div className="w-full">
                <QrCameraScanner
                  onDetected={(parsed) => {
                    setScannerOpen(false);
                    onConnectUrl(parsed);
                  }}
                  onClose={() => setScannerOpen(false)}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
