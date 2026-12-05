import {Capacitor} from '@capacitor/core';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const isNativeApp = Capacitor.isNativePlatform();
  if (import.meta.env.PROD && !isNativeApp) {
    registerSW({immediate: true});
  } else {
    const hadController = Boolean(navigator.serviceWorker.controller);
    Promise.all([
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister()))),
      'caches' in window
        ? window.caches
            .keys()
            .then((keys) =>
              Promise.all(
                keys
                  .filter((k) => k.includes('workbox') || k.includes('precache'))
                  .map((k) => window.caches.delete(k))
              )
            )
        : Promise.resolve(),
    ])
      .then(() => {
        if (isNativeApp && hadController) {
          try {
            const flag = 'noor_native_sw_cleared_v1';
            if (!sessionStorage.getItem(flag)) {
              sessionStorage.setItem(flag, '1');
              window.location.reload();
            }
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {
        // ignore
      });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
