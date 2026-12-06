import React, { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Download, Share, Smartphone, X } from "lucide-react";
import { useLanguage } from "../utils/i18n";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  if (Capacitor.isNativePlatform()) return true;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    nav.standalone === true
  );
}

function detectIOS(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const isTouchMac =
    window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1;
  return /iphone|ipad|ipod/.test(ua) || isTouchMac;
}

export const InstallPWA: React.FC = () => {
  const { t } = useLanguage();
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandalone());
  const [isIOS, setIsIOS] = useState<boolean>(() => detectIOS());
  const [iosHintDismissed, setIosHintDismissed] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    setIsInstalled(detectStandalone());
    setIsIOS(detectIOS());

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const mediaQuery = window.matchMedia("(display-mode: standalone)");
    const handleDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    mediaQuery.addEventListener?.("change", handleDisplayModeChange);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
      mediaQuery.removeEventListener?.("change", handleDisplayModeChange);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        setIsInstalled(true);
      }
    } finally {
      setDeferredPrompt(null);
    }
  };

  if (isInstalled) {
    return null;
  }

  // iOS Safari: beforeinstallprompt is unsupported, so show a clear manual Add-to-Home-Screen hint
  if (isIOS) {
    if (iosHintDismissed) return null;
    return (
      <section
        aria-label={t("تثبيت التطبيق على الآيفون", "Install App on iPhone")}
        className="mb-6 rounded-2xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] p-4 sm:p-5 shadow-xs"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#14532D]/10 dark:bg-[#10B981]/15 text-[#14532D] dark:text-[#6EE7B7] flex items-center justify-center shrink-0">
              <Share className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm sm:text-base font-extrabold text-[#1C1917] dark:text-[#F2EFE9]">
                {t("تثبيت التطبيق على الآيفون", "Install App on iPhone")}
              </h3>
              <p className="text-xs sm:text-sm leading-relaxed text-[#57534E] dark:text-[#A8A29E]">
                {t(
                  "للتثبيت على الآيفون: اضغط على زر المشاركة في الأسفل ثم اختر 'إضافة إلى الشاشة الرئيسية'",
                  "To install on iPhone: tap the Share button at the bottom, then choose 'Add to Home Screen'."
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIosHintDismissed(true)}
            aria-label={t("إغلاق التلميح", "Dismiss hint")}
            className="p-1.5 rounded-lg text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F2EFE9] hover:bg-[#F3EFE6] dark:hover:bg-[#1E2522] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </section>
    );
  }

  // Chromium / Android / Desktop browsers supporting beforeinstallprompt
  if (!deferredPrompt) {
    return null;
  }

  return (
    <section
      aria-label={t("تثبيت التطبيق", "Install App")}
      className="mb-6 rounded-2xl border border-[#14532D]/25 dark:border-[#10B981]/30 bg-gradient-to-l from-[#14532D]/8 via-white to-[#FBF9F5] dark:from-[#10B981]/12 dark:via-[#151A18] dark:to-[#131715] p-4 sm:p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-[#14532D] dark:bg-[#10B981] text-[#FBF9F5] dark:text-[#052E16] flex items-center justify-center shrink-0 shadow-xs">
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-[#1C1917] dark:text-[#F2EFE9]">
              {t("تثبيت التطبيق على هاتفك", "Install App on Your Device")}
            </h3>
            <p className="text-xs sm:text-sm text-[#57534E] dark:text-[#A8A29E] mt-0.5">
              {t(
                "احصل على وصول سريع وتجربة تطبيق متكاملة من الشاشة الرئيسية.",
                "Get quick access and a full standalone app experience from your home screen."
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleInstallClick()}
          className="inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl bg-[#14532D] hover:bg-[#166534] dark:bg-[#10B981] dark:hover:bg-[#34D399] text-[#FBF9F5] dark:text-[#052E16] text-xs sm:text-sm font-bold shadow-sm transition-colors cursor-pointer shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>{t("تثبيت التطبيق", "Install App")}</span>
        </button>
      </div>
    </section>
  );
};
