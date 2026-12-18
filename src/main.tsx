import {useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {AppErrorBoundary} from './components/AppErrorBoundary.tsx';
import './index.css';

import {
  capturePlayerClientVersionFromUrl,
} from './utils/clientVersion';
import { installZoomLock } from './utils/zoomLock';

capturePlayerClientVersionFromUrl();
installZoomLock();

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    const preloadEvent = event as Event & { payload?: unknown };
    const message =
      preloadEvent.payload instanceof Error
        ? preloadEvent.payload.message
        : String(preloadEvent.payload || '');
    // Prevent redundant CSS preload failures (common on Android WebView appassets.androidplatform.net)
    // from crashing already-styled lazy routes into the full-screen error boundary.
    if (/Unable to preload CSS/i.test(message)) {
      event.preventDefault();
      return;
    }
    try {
      const marker = 'playon_preload_reload_at';
      const lastRetryAt = Number(window.sessionStorage.getItem(marker) || '0');
      if (Date.now() - lastRetryAt < 15000) return;
      window.sessionStorage.setItem(marker, String(Date.now()));
      event.preventDefault();
      void (async () => {
        if ('serviceWorker' in navigator) {
          const registrations = await navigator.serviceWorker.getRegistrations().catch(() => []);
          await Promise.all(registrations.map((reg) => reg.unregister().catch(() => false)));
        }
        if ('caches' in window) {
          const keys = await window.caches.keys().catch(() => []);
          await Promise.all(keys.map((key) => window.caches.delete(key).catch(() => false)));
        }
        window.location.reload();
      })();
    } catch {
      // Fall through silently if storage/reload is blocked
    }
  });
}

function BootedRoot() {
  useEffect(() => {
    (window as Window & { __playonBooted?: boolean }).__playonBooted = true;
    try {
      sessionStorage.removeItem('playon_boot_retry_at');
    } catch {
      // Ignore storage failures
    }
  }, []);

  return (
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );
}

createRoot(document.getElementById('root')!).render(<BootedRoot />);


