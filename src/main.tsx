import {Capacitor} from '@capacitor/core';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  let isNativeApp = false;
  try {
    isNativeApp = Capacitor.isNativePlatform();
  } catch {
    isNativeApp = false;
  }

  if (import.meta.env.PROD && !isNativeApp) {
    try {
      registerSW({
        immediate: true,
        onRegisterError() {
          // Ignore SW registration errors on restricted WebViews
        },
      });
    } catch {
      // Ignore SW init errors
    }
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

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<App />);
}
