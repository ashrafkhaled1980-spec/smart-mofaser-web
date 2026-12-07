import { useState, useEffect } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function InstallPWA() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showManualInstructions, setShowManualInstructions] = useState(false);

  useEffect(() => {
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
  }, []);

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

  if (isInstalled) {
    return null;
  }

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
            إغلاق التعليمات
          </button>
        </div>
      )}
    </div>
  );
}

export default InstallPWA;
