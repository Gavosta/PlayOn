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


