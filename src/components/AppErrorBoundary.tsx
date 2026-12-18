import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  retryKey: number;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '', retryKey: 0 };
  }

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : 'Une erreur inattendue est survenue.',
      retryKey: 0,
    };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[PlayOn UI ErrorBoundary]', error, info.componentStack);
    const message = error instanceof Error ? error.message : String(error);
    if (
      /Rendered fewer hooks|#310\b|\b310\b|Unable to preload CSS|Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(
        message
      )
    ) {
      void this.recoverStalePwaOnce(
        /Unable to preload CSS|Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(
          message
        )
          ? 'playon_recovered_preload_at'
          : 'playon_recovered_react_310'
      );
    }
  }

  private async clearCachesAndReload() {
    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) =>
          registration.unregister().catch(() => false)
        ));
      }
      if ('caches' in window) {
        const cacheNames = await window.caches.keys();
        await Promise.all(cacheNames.map((cacheName) =>
          window.caches.delete(cacheName).catch(() => false)
        ));
      }
    } catch {
      // Proceed to reload even if cache cleanup is unavailable.
    }
    window.location.reload();
  }

  private async recoverStalePwaOnce(marker = 'playon_recovered_react_310') {
    try {
      if (marker === 'playon_recovered_preload_at') {
        const lastAt = Number(window.sessionStorage.getItem(marker) || '0');
        if (Date.now() - lastAt < 15000) return;
        window.sessionStorage.setItem(marker, String(Date.now()));
      } else {
        if (window.sessionStorage.getItem(marker)) return;
        window.sessionStorage.setItem(marker, '1');
      }
      await this.clearCachesAndReload();
    } catch {
      // Keep the visible retry controls usable if cache cleanup is unavailable.
    }
  }

  render() {
    if (!this.state.hasError) {
      return <Fragment key={this.state.retryKey}>{this.props.children}</Fragment>;
    }

    return (
      <div className="min-h-[100dvh] bg-[#090B10] text-[#F4F5F7] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-[#11151E] border border-[#EF4444]/40 p-6 text-center space-y-4 shadow-2xl">
          <AlertTriangle className="w-10 h-10 text-[#EF4444] mx-auto" />
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-[#F4F5F7]">
              PlayOn a rencontré une erreur d’affichage
            </h1>
            <p className="text-xs text-[#9AA3B2] leading-relaxed break-words">
              {this.state.errorMessage || 'Le lecteur ou l’interface a interrompu son rendu.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => void this.clearCachesAndReload()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl playon-btn-primary text-xs font-semibold cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Recharger PlayOn</span>
            </button>
            <button
              type="button"
              onClick={() => this.setState((state) => ({
                hasError: false,
                errorMessage: '',
                retryKey: state.retryKey + 1,
              }))}
              className="px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
            >
              Réessayer
            </button>
          </div>
        </div>
      </div>
    );
  }
}
