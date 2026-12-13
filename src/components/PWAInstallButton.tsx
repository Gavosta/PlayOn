import { useState } from 'react';
import { Download, ExternalLink, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { getPlayOnServerOrigin } from '../utils/clientVersion';

interface PWAInstallButtonProps {
  compact?: boolean;
  className?: string;
}

export function PWAInstallButton({ compact = false, className = '' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const isNativeWrapper =
    typeof window !== 'undefined' &&
    (Boolean((window as Window & { PlayOnNative?: unknown }).PlayOnNative) ||
      Boolean((window as Window & { webkit?: { messageHandlers?: { playonIOS?: unknown } } }).webkit?.messageHandlers?.playonIOS) ||
      /PlayOn(?:IOS|Android|TV|Windows)/i.test(navigator.userAgent || ''));

  if (isInstalled || isNativeWrapper) {
    return null;
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isNonSafariIOSBrowser = isIOS && /(CriOS|FxiOS|EdgiOS|OPiOS)/i.test(ua);
  const mobileConfigUrl =
    typeof window !== 'undefined'
      ? `/api/downloads/apple-ios/mobileconfig?origin=${encodeURIComponent(getPlayOnServerOrigin())}`
      : '/api/downloads/apple-ios/mobileconfig';

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          void install();
        }}
        className={`inline-flex items-center gap-1.5 rounded-xl playon-btn-primary text-xs font-semibold cursor-pointer whitespace-nowrap ${
          compact ? 'px-2.5 py-1.5 min-h-[36px]' : 'px-3.5 py-2 min-h-[40px]'
        } ${className}`}
        title="Installer PlayOn sur cet appareil"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Installer l’app</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center gap-1.5 rounded-xl bg-[#171C28] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74] transition-colors cursor-pointer whitespace-nowrap ${
            compact ? 'px-2.5 py-1.5 min-h-[36px]' : 'px-3.5 py-2 min-h-[40px]'
          } ${className}`}
          title="Installer PlayOn sur iPhone ou iPad"
        >
          <Smartphone className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
          <span>{compact ? 'Sur iPhone' : 'Installer sur iOS'}</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Installer PlayOn sur iPhone ou iPad"
          >
            <div className="w-full max-w-md bg-[#11151E] border border-white/15 rounded-2xl p-5 sm:p-6 space-y-4 shadow-2xl text-left">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#F4F5F7]">
                  Installer sur iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  aria-label="Fermer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isNonSafariIOSBrowser && (
                <div className="p-3 rounded-xl bg-[#FB923C]/15 border border-[#FB923C]/40 text-xs text-[#FDBA74] leading-relaxed">
                  Pour ajouter PlayOn à l’écran d’accueil, ouvrez cette adresse dans{' '}
                  <strong className="text-[#F4F5F7]">Safari</strong>. L’ajout depuis un navigateur tiers n’est pas pris en charge par iOS.
                </div>
              )}

              <div className="space-y-3 text-xs text-[#9AA3B2]">
                <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/10 space-y-2">
                  <p className="font-semibold text-[#F4F5F7] flex items-center gap-1.5">
                    <Share className="w-3.5 h-3.5 text-[#FB923C]" />
                    <span>Ajouter PlayOn à l’écran d’accueil</span>
                  </p>
                  <ol className="space-y-1.5 list-decimal list-inside leading-relaxed">
                    <li>
                      Dans <strong className="text-[#F4F5F7]">Safari</strong>, touchez le bouton{' '}
                      <strong className="text-[#F4F5F7]">Partager</strong>.
                    </li>
                    <li>
                      Touchez <strong className="text-[#F4F5F7]">Sur l’écran d’accueil</strong> puis{' '}
                      <strong className="text-[#F4F5F7]">Ajouter</strong>.
                    </li>
                    <li>Lancez ensuite PlayOn depuis sa nouvelle icône.</li>
                  </ol>
                </div>

                <div className="p-3.5 rounded-xl bg-[#090B10] border border-[#FB923C]/25 space-y-2">
                  <p className="font-semibold text-[#FDBA74]">
                    Autre méthode — Profil Apple (.mobileconfig)
                  </p>
                  <p className="leading-relaxed">
                    Le profil ajoute un raccourci WebClip, pas une application native. iOS demande de confirmer son installation dans Réglages.
                  </p>
                  <a
                    href={mobileConfigUrl}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg playon-btn-primary text-xs font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Télécharger le profil WebClip</span>
                  </a>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-xs font-semibold text-[#F4F5F7] hover:border-white/25 cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
