import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  className?: string;
}

export function PWAInstallButton({ compact = false, className = '' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const isNativeWrapper =
    typeof window !== 'undefined' &&
    (Boolean((window as Window & { PlayOnNative?: unknown }).PlayOnNative) ||
      /PlayOn(?:Android|TV|Windows)/i.test(navigator.userAgent || ''));

  if (isInstalled || isNativeWrapper || !isInstallable) {
    return null;
  }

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
