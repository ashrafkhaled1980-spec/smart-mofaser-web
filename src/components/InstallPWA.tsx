import { useState, useEffect } from 'react';
<<<<<<< HEAD
import { Capacitor } from '@capacitor/core';
=======
>>>>>>> 817620c (Stabilize Gradle SDK and repositories in build workflow)

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

<<<<<<< HEAD
function resolveApkDownloadUrl(): string | null {
  const configured = import.meta.env.VITE_APK_DOWNLOAD_URL?.trim();
  if (configured) {
    return configured;
  }

  if (typeof window !== 'undefined') {
    const { hostname, pathname } = window.location;
    if (hostname.endsWith('.github.io')) {
      const owner = hostname.replace(/\.github\.io$/, '');
      const repo = pathname.split('/').filter(Boolean)[0] || 'smart-mofaser-web';
      if (owner) {
        return `https://github.com/${owner}/${repo}/releases/latest/download/smart-mofaser-release.apk`;
      }
    }
  }

  return null;
}

export function InstallPWA() {
  const isNativeApp = Capacitor.isNativePlatform();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showManualInstructions, setShowManualInstructions] = useState(false);
  const [showApkInstructions, setShowApkInstructions] = useState(false);

  useEffect(() => {
    if (isNativeApp) {
      return;
    }

=======
export function InstallPWA() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showManualInstructions, setShowManualInstructions] = useState(false);

  useEffect(() => {
>>>>>>> 817620c (Stabilize Gradle SDK and repositories in build workflow)
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const installedHandler = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handler);
    window.addEventListener('appinstalled', installedHandler);

    if (window.matchMedia('(display-mode: standalone)').matches) {
      setIsInstalled(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', installedHandler);
    };
  }, [isNativeApp]);

  if (isNativeApp) {
    return null;
  }

  const apkDownloadUrl = resolveApkDownloadUrl();

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        console.log('User accepted the install prompt');
      }
      setDeferredPrompt(null);
    } else {
      setShowManualInstructions(true);
    }
  };

  return (
    <div className="flex flex-col items-center gap-2 p-4">
      <div className="flex flex-wrap items-center justify-center gap-3">
        {!isInstalled && (
          <button
            onClick={handleInstallClick}
            className="rounded-lg bg-emerald-600 px-6 py-3 font-bold text-white shadow-md transition hover:bg-emerald-700"
          >
            📲 تثبيت التطبيق
          </button>
        )}

<<<<<<< HEAD
        {apkDownloadUrl ? (
          <a
            href={apkDownloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            download="smart-mofaser-release.apk"
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-700 bg-emerald-950 px-5 py-3 font-bold text-emerald-50 shadow-md transition hover:bg-emerald-900"
          >
            <span>📥</span>
            <span>تحميل تطبيق الأندرويد (APK)</span>
          </a>
        ) : (
          <button
            type="button"
            onClick={() => setShowApkInstructions((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-700 bg-emerald-950 px-5 py-3 font-bold text-emerald-50 shadow-md transition hover:bg-emerald-900"
          >
            <span>📥</span>
            <span>تحميل تطبيق الأندرويد (APK)</span>
          </button>
        )}
      </div>

      {showManualInstructions && !isInstalled && (
        <div className="mt-2 max-w-sm rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <p className="mb-2 font-bold">للتثبيت يدوياً:</p>
          <p>
            اضغط على أيقونة القائمة (⋮) في أعلى متصفح كروم، ثم اختر{' '}
            <strong>“تثبيت التطبيق”</strong> أو{' '}
            <strong>“إضافة إلى الشاشة الرئيسية”</strong>.
          </p>
          <button
            onClick={() => setShowManualInstructions(false)}
            className="mt-3 text-xs font-semibold text-amber-600 underline"
          >
=======
  return (
    <div className="flex flex-col items-center gap-2 p-4">
      <button
        onClick={handleInstallClick}
        className="rounded-lg bg-emerald-600 px-6 py-3 font-bold text-white shadow-md transition hover:bg-emerald-700"
      >
        📲 تثبيت التطبيق
      </button>

      {showManualInstructions && (
        <div className="mt-2 max-w-sm rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <p className="mb-2 font-bold">للتثبيت يدوياً:</p>
          <p>
            اضغط على أيقونة القائمة (⋮) في أعلى متصفح كروم، ثم اختر{' '}
            <strong>“تثبيت التطبيق”</strong> أو{' '}
            <strong>“إضافة إلى الشاشة الرئيسية”</strong>.
          </p>
          <button
            onClick={() => setShowManualInstructions(false)}
            className="mt-3 text-xs font-semibold text-amber-600 underline"
          >
>>>>>>> 817620c (Stabilize Gradle SDK and repositories in build workflow)
            إغلاق التعليمات
          </button>
        </div>
      )}
<<<<<<< HEAD

      {showApkInstructions && !apkDownloadUrl && (
        <div className="mt-2 max-w-sm rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <p className="mb-1 font-bold">نسخة الأندرويد (APK)</p>
          <p>
            يمكنك تحميل النسخة الموقّعة من صفحة Releases في GitHub أو عبر متجر Galaxy Store فور رفع الإصدار، أو ضبط المتغير{' '}
            <code className="font-mono text-xs">VITE_APK_DOWNLOAD_URL</code> لربطه مباشرة.
          </p>
          <button
            type="button"
            onClick={() => setShowApkInstructions(false)}
            className="mt-3 text-xs font-semibold text-emerald-700 underline"
          >
            إغلاق
          </button>
        </div>
      )}
=======
>>>>>>> 817620c (Stabilize Gradle SDK and repositories in build workflow)
    </div>
  );
}

export default InstallPWA;
