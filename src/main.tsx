import './polyfills';
import {Capacitor} from '@capacitor/core';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

function renderBootFallback(rootEl: HTMLElement | null) {
  if (!rootEl || rootEl.childElementCount > 0) return;
  rootEl.innerHTML =
    '<div dir="rtl" style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#FBF9F5;color:#1C1917;font-family:system-ui,-apple-system,sans-serif">' +
    '<div style="max-width:400px;width:100%;background:#FFFFFF;border:1px solid #E5DEC9;border-radius:16px;padding:24px;text-align:center">' +
    '<h1 style="margin:0 0 10px;font-size:20px;font-weight:700;color:#14532D">مؤذن ومصحف المفسر الذكي</h1>' +
    '<p style="margin:0 0 18px;font-size:14px;line-height:1.7;color:#57534E">حدث تعارض أثناء تحميل الواجهة على هذا الجهاز. يرجى إعادة التحميل.</p>' +
    '<button type="button" onclick="window.location.reload()" style="width:100%;padding:12px 16px;border:0;border-radius:12px;background:#14532D;color:#FFFFFF;font-size:14px;font-weight:700;cursor:pointer">إعادة تحميل التطبيق</button>' +
    '</div></div>';
}

function detectNativeMobileRuntime(): boolean {
  try {
    if (Capacitor.isNativePlatform()) {
      return true;
    }
  } catch {
    // ignore
  }
  try {
    const protocol = window.location?.protocol || '';
    if (protocol === 'capacitor:' || protocol === 'file:') {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

try {
  if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    const isNativeApp = detectNativeMobileRuntime();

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
      let cacheCleanup: Promise<unknown> = Promise.resolve();
      try {
        if ('caches' in window && window.caches) {
          cacheCleanup = window.caches
            .keys()
            .then((keys) =>
              Promise.all(
                keys
                  .filter((k) => k.includes('workbox') || k.includes('precache'))
                  .map((k) => window.caches.delete(k))
              )
            )
            .catch(() => {});
        }
      } catch {
        cacheCleanup = Promise.resolve();
      }

      Promise.all([
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {}),
        cacheCleanup,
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
} catch {
  // Ignore startup SW check errors
}

const rootEl = document.getElementById('root');
if (rootEl) {
  window.addEventListener('error', () => {
    window.setTimeout(() => renderBootFallback(rootEl), 120);
  });
  try {
    createRoot(rootEl).render(<App />);
  } catch {
    renderBootFallback(rootEl);
  }
}

