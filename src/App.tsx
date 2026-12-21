import { Component, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { InstallPWA } from "./components/InstallPWA";
import { MosqueFinderModal } from "./components/MosqueFinderModal";
import { MuadhinView } from "./components/MuadhinView";
import { MushafView } from "./components/MushafView";
import { QiblaAdhkarView } from "./components/QiblaAdhkarView";
import { ScholarChatView } from "./components/ScholarChatView";
import { TopNav } from "./components/TopNav";
import { VerseArtStudioView } from "./components/VerseArtStudioView";
import { CITIES } from "./data/citiesAndAdhkar";
import { SURAH_START_PAGES } from "./data/surahs";
import type {
  AppSection,
  BookmarkEntry,
  CalculationMethodId,
  CityOption,
  CustomLocation,
  MadhabId,
  PrayerKey,
} from "./types/islamic";
import {
  SALAWAT_PHRASE_AR,
  getReminderPhraseForPrayer,
  initAudioUnlock,
  playRealAdhan,
  speakScheduledNotificationTts,
  stopActiveAudio,
  subscribeAdhanPlayback,
} from "./utils/audioEngine";
import { LanguageProvider, useLanguage } from "./utils/i18n";
import {
  PRAYER_LABELS_AR,
  PRAYER_LABELS_EN,
  computePrayerSchedule,
} from "./utils/prayerCalculator";
import {
  detectAutoLocation,
  formatLocationLabel,
  getLocationAccuracyScore,
  inferCalculationMethodFromCountry,
  isPlaceholderCity,
  reverseGeocodeCity,
  shouldReplaceCachedLocation,
  type AutoLocationResult,
  type PlaceSearchResult,
} from "./utils/autoLocation";
import {
  getNotificationPermissionState,
  isNativeMobileApp,
  removeNativeDeliveredNotification,
  scheduleNativePrayerNotifications,
  showMobilePrayerNotification,
  subscribeNativeScheduledNotifications,
  type ScheduledNotificationEvent,
} from "./utils/prayerNotifications";
import {
  checkSilentPolicyAccess,
  hasNativeMicrophonePermission,
  openSilentPolicySettings,
  refreshNativeHomeWidgets,
  requestNativeMicrophonePermission,
  subscribeWidgetNavigation,
  syncNativeHomeWidgets,
  syncNativePrayerSilentWindows,
} from "./utils/widgetBridge";
import { App as CapacitorApp } from "@capacitor/app";

type FullscreenDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElem = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function getAppFullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const doc = document as FullscreenDoc;
  return document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

async function requestAppFullscreen(): Promise<void> {
  if (typeof document === "undefined" || getAppFullscreenElement()) return;
  const el = document.documentElement as FullscreenElem;
  try {
    if (typeof el.requestFullscreen === "function") {
      await el.requestFullscreen({ navigationUI: "hide" });
    } else if (typeof el.webkitRequestFullscreen === "function") {
      await el.webkitRequestFullscreen();
    }
  } catch {
    // Ignore if user gesture is missing or WebView restricts fullscreen API
  }
}

async function exitAppFullscreen(): Promise<void> {
  if (typeof document === "undefined" || !getAppFullscreenElement()) return;
  const doc = document as FullscreenDoc;
  try {
    if (typeof document.exitFullscreen === "function") {
      await document.exitFullscreen();
    } else if (typeof doc.webkitExitFullscreen === "function") {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Ignore exit failures
  }
}

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota or private-browsing restrictions
  }
}

function safeStorageRemove(key: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage restrictions
  }
}

function normalizePrayerAlertMap(
  rawObj: unknown,
  fallback: Record<PrayerKey, boolean>
): Record<PrayerKey, boolean> {
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
    return fallback;
  }
  const obj = rawObj as Record<string, unknown>;
  return {
    fajr: typeof obj.fajr === "boolean" ? obj.fajr : fallback.fajr,
    sunrise: typeof obj.sunrise === "boolean" ? obj.sunrise : fallback.sunrise,
    dhuhr: typeof obj.dhuhr === "boolean" ? obj.dhuhr : fallback.dhuhr,
    asr: typeof obj.asr === "boolean" ? obj.asr : fallback.asr,
    maghrib: typeof obj.maghrib === "boolean" ? obj.maghrib : fallback.maghrib,
    isha: typeof obj.isha === "boolean" ? obj.isha : fallback.isha,
  };
}

function AppContent() {
  const { lang, t } = useLanguage();
  const [activeSection, setActiveSection] = useState<AppSection>("muadhin");
  const activeSectionRef = useRef<AppSection>(activeSection);
  activeSectionRef.current = activeSection;
  const [now, setNow] = useState<Date>(() => new Date());

  // Mosque Finder Modal state declared early for history synchronization refs
  const [mosqueFinderOpen, setMosqueFinderOpen] = useState(false);
  const mosqueFinderOpenRef = useRef<boolean>(mosqueFinderOpen);
  mosqueFinderOpenRef.current = mosqueFinderOpen;

  useEffect(() => {
    if (activeSection === "mushaf") {
      void requestAppFullscreen();
    } else {
      void exitAppFullscreen();
    }
  }, [activeSection]);

  // Sync navigation and modal state with browser/Android WebView history so hardware Back button
  // returns cleanly from Mushaf (or sub-views/modal) to Home instead of exiting the APK.
  useEffect(() => {
    try {
      const existing = window.history.state as {
        noorSection?: AppSection;
        noorModal?: string | null;
        depth?: number;
      } | null;
      if (!existing || typeof existing.noorSection !== "string") {
        window.history.replaceState(
          { noorSection: activeSectionRef.current, noorModal: null, depth: 0 },
          ""
        );
      }
    } catch {
      // Ignore history restrictions
    }

    const handlePopState = (event: PopStateEvent) => {
      const state = event.state as {
        noorSection?: AppSection;
        noorModal?: string | null;
      } | null;
      const targetSection: AppSection = state?.noorSection ?? "muadhin";
      const targetModalOpen = state?.noorModal === "mosque";
      setMosqueFinderOpen(targetModalOpen);
      setActiveSection(targetSection);
      window.scrollTo(0, 0);
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  const navigateToSection = useCallback((nextSection: AppSection) => {
    const currentState = window.history.state as {
      noorSection?: AppSection;
      noorModal?: string | null;
      depth?: number;
    } | null;
    const currentDepth = typeof currentState?.depth === "number" ? currentState.depth : 0;

    if (nextSection === activeSectionRef.current && !mosqueFinderOpenRef.current) {
      return;
    }

    if (nextSection === "muadhin") {
      if (currentDepth > 0) {
        window.history.go(-currentDepth);
      } else {
        setMosqueFinderOpen(false);
        setActiveSection("muadhin");
        window.scrollTo(0, 0);
      }
      return;
    }

    setMosqueFinderOpen(false);
    try {
      window.history.pushState(
        { noorSection: nextSection, noorModal: null, depth: currentDepth + 1 },
        ""
      );
    } catch {
      // Ignore history restrictions
    }
    setActiveSection(nextSection);
    window.scrollTo(0, 0);
  }, []);

  const closeMosqueFinder = useCallback(() => {
    const currentState = window.history.state as {
      noorModal?: string | null;
    } | null;
    if (currentState?.noorModal === "mosque") {
      window.history.back();
    } else {
      setMosqueFinderOpen(false);
    }
  }, []);

  // Capacitor Android Hardware Back Button integration
  useEffect(() => {
    let sub: { remove?: () => Promise<void> | void } | null = null;
    try {
      void CapacitorApp.addListener("backButton", ({ canGoBack }: { canGoBack: boolean }) => {
        if (mosqueFinderOpenRef.current) {
          closeMosqueFinder();
          return;
        }
        if (activeSectionRef.current !== "muadhin") {
          navigateToSection("muadhin");
          return;
        }
        if (canGoBack) {
          window.history.back();
        } else {
          void CapacitorApp.exitApp().catch(() => {});
        }
      })
        .then((listener) => {
          sub = listener;
        })
        .catch(() => {});
    } catch {
      // Ignore if Capacitor bridge unavailable
    }

    return () => {
      if (sub && typeof sub.remove === "function") {
        void Promise.resolve(sub.remove()).catch(() => {});
      }
    };
  }, [navigateToSection, closeMosqueFinder]);

  const openMosqueFinder = useCallback(() => {
    if (mosqueFinderOpenRef.current) return;
    const currentState = window.history.state as {
      noorSection?: AppSection;
      noorModal?: string | null;
      depth?: number;
    } | null;
    const currentDepth = typeof currentState?.depth === "number" ? currentState.depth : 0;
    try {
      window.history.pushState(
        { noorSection: activeSectionRef.current, noorModal: "mosque", depth: currentDepth + 1 },
        ""
      );
    } catch {
      // Ignore history restrictions
    }
    setMosqueFinderOpen(true);
  }, []);

  // Theme
  const [isDark, setIsDark] = useState<boolean>(() => {
    return safeStorageGet("noor_theme") === "dark";
  });

  useEffect(() => {
    try {
      document.documentElement.classList.toggle("dark", isDark);
    } catch {
      // ignore
    }
    safeStorageSet("noor_theme", isDark ? "dark" : "light");
  }, [isDark]);

  // Location & Prayer Calculation Settings
  const [selectedCity, setSelectedCity] = useState<CityOption>(() => {
    const savedId = safeStorageGet("noor_city_id");
    return CITIES.find((c) => c.id === savedId) ?? CITIES[0];
  });
  const [customCoords, setCustomCoords] = useState<CustomLocation | null>(() => {
    try {
      const raw = safeStorageGet("noor_gps_coords");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CustomLocation> | null;
        if (
          parsed &&
          typeof parsed.latitude === "number" &&
          typeof parsed.longitude === "number" &&
          Number.isFinite(parsed.latitude) &&
          Number.isFinite(parsed.longitude)
        ) {
          const initLang = safeStorageGet("noor_lang") === "en" ? "en" : "ar";
          const city = typeof parsed.city === "string" ? parsed.city.trim() : undefined;
          const country = typeof parsed.country === "string" ? parsed.country.trim() : undefined;
          const label = formatLocationLabel(
            parsed.latitude,
            parsed.longitude,
            initLang,
            city,
            country,
            parsed.countryCode
          );
          return {
            latitude: parsed.latitude,
            longitude: parsed.longitude,
            label,
            city,
            country,
            countryCode: parsed.countryCode,
            cityLang: parsed.cityLang,
            source: parsed.source,
            accuracyScore: parsed.accuracyScore,
            accuracyMeters: parsed.accuracyMeters,
          };
        }
      }
    } catch {
      // ignore storage errors
    }
    return null;
  });
  const [methodId, setMethodId] = useState<CalculationMethodId>(() => {
    const saved = safeStorageGet("noor_method_id") as CalculationMethodId | null;
    return saved ?? CITIES[0].methodId;
  });
  const [madhabId, setMadhabId] = useState<MadhabId>(() => {
    const saved = safeStorageGet("noor_madhab_id") as MadhabId | null;
    return saved === "Hanafi" ? "Hanafi" : "Shafi";
  });
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [gpsBlockedOnManualDetect, setGpsBlockedOnManualDetect] = useState(false);

  const [prayerAlerts, setPrayerAlerts] = useState<Record<PrayerKey, boolean>>(() => {
    const defaults: Record<PrayerKey, boolean> = {
      fajr: true,
      sunrise: false,
      dhuhr: true,
      asr: true,
      maghrib: true,
      isha: true,
    };
    try {
      const raw = safeStorageGet("noor_prayer_alerts");
      if (raw) return normalizePrayerAlertMap(JSON.parse(raw), defaults);
    } catch {
      // ignore
    }
    return defaults;
  });

  const [prayerReminderAlerts, setPrayerReminderAlerts] = useState<Record<PrayerKey, boolean>>(() => {
    const defaults: Record<PrayerKey, boolean> = {
      fajr: true,
      sunrise: false,
      dhuhr: true,
      asr: true,
      maghrib: true,
      isha: true,
    };
    try {
      const raw = safeStorageGet("noor_reminder_alerts");
      if (raw) return normalizePrayerAlertMap(JSON.parse(raw), defaults);
    } catch {
      // ignore
    }
    return defaults;
  });

  // Prayer Advance Reminder & Adhan Customization state
  const [reminderOffsetMin, setReminderOffsetMin] = useState<number>(() => {
    const raw = safeStorageGet("noor_reminder_offset_min");
    if (raw === null) return 10;
    const saved = Number(raw);
    return Number.isFinite(saved) && saved >= 0 ? saved : 10;
  });
  const [muezzinId, setMuezzinId] = useState<"makkah" | "madinah" | "egypt">(() => {
    const saved = safeStorageGet("noor_muezzin_id");
    return saved === "madinah" || saved === "egypt" || saved === "makkah" ? saved : "makkah";
  });
  const [adhanMode, setAdhanMode] = useState<"full" | "takbir_only">(() => {
    const saved = safeStorageGet("noor_adhan_mode");
    return saved === "takbir_only" ? "takbir_only" : "full";
  });

  // Periodic Salawat Reminder ("اللهم صل وسلم على سيدنا محمد") every 1..12 hours
  const [salawatEnabled, setSalawatEnabled] = useState<boolean>(
    () => safeStorageGet("noor_salawat_enabled") === "1"
  );
  const [autoSilentPrayer, setAutoSilentPrayer] = useState<boolean>(
    () => safeStorageGet("noor_auto_silent_prayer") === "1"
  );
  const [silentPolicyGranted, setSilentPolicyGranted] = useState<boolean>(true);
  const [salawatIntervalHours, setSalawatIntervalHours] = useState<number>(() => {
    const saved = Number(safeStorageGet("noor_salawat_hours"));
    return Number.isInteger(saved) && saved >= 1 && saved <= 12 ? saved : 1;
  });
  const salawatLastTriggerRef = useRef<number>((() => {
    const saved = Number(safeStorageGet("noor_salawat_last_ts"));
    return Number.isFinite(saved) && saved > 0 ? saved : Date.now();
  })());

  // Mushaf & Khatma state
  const [selectedSurahNumber, setSelectedSurahNumber] = useState<number>(() => {
    const saved = Number(safeStorageGet("noor_last_surah"));
    return saved >= 1 && saved <= 114 ? saved : 1;
  });
  const [selectedAyahNumber, setSelectedAyahNumber] = useState<number>(1);
  const [mushafPage, setMushafPage] = useState<number>(() => {
    const saved = Number(safeStorageGet("noor_last_page"));
    return saved >= 1 && saved <= 604 ? saved : 1;
  });
  const [lastRead, setLastRead] = useState<{ surahNumber: number; ayahNumber: number }>(() => {
    try {
      const raw = safeStorageGet("noor_last_read");
      if (raw) {
        const parsed = JSON.parse(raw) as { surahNumber?: unknown; ayahNumber?: unknown } | null;
        if (
          parsed &&
          typeof parsed.surahNumber === "number" &&
          typeof parsed.ayahNumber === "number" &&
          parsed.surahNumber >= 1 &&
          parsed.surahNumber <= 114 &&
          parsed.ayahNumber >= 1
        ) {
          return { surahNumber: parsed.surahNumber, ayahNumber: parsed.ayahNumber };
        }
      }
    } catch {
      // ignore
    }
    return { surahNumber: 1, ayahNumber: 1 };
  });

  const [bookmarks, setBookmarks] = useState<BookmarkEntry[]>(() => {
    try {
      const raw = safeStorageGet("noor_bookmarks");
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as BookmarkEntry[]) : [];
    } catch {
      return [];
    }
  });

  const [completedJuz, setCompletedJuz] = useState<number[]>(() => {
    try {
      const raw = safeStorageGet("noor_completed_juz");
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((n): n is number => typeof n === "number" && Number.isInteger(n))
        : [];
    } catch {
      return [];
    }
  });

  // Cross-view contexts for Gemini Scholar & Art Studio
  const [scholarContextVerse, setScholarContextVerse] = useState<string | null>(null);
  const [artInspiration, setArtInspiration] = useState<{
    ayahText: string;
    surahName: string;
    ayahNum: number;
  } | null>(null);

  // Live Adhan minute trigger banner & audio state
  const [activeAdhanBanner, setActiveAdhanBanner] = useState<{
    message: string;
    isReminder: boolean;
    isSalawat?: boolean;
    blocked: boolean;
    prayerKey?: PrayerKey;
  } | null>(null);
  const [isAdhanPlaying, setIsAdhanPlaying] = useState(false);
  const triggeredKeysRef = useRef<Set<string>>(new Set());

  // Triggered keys and playback state initialized above; Mosque Finder state hoisted for history sync.

  // Unlock HTMLAudioElement & AudioContext on first user interaction + sync playback state
  useEffect(() => {
    const cleanupUnlock = initAudioUnlock();
    const unsubPlayback = subscribeAdhanPlayback((playing) => {
      setIsAdhanPlaying(playing);
      if (playing) {
        setActiveAdhanBanner((prev) => (prev ? { ...prev, blocked: false } : prev));
      }
    });
    return () => {
      cleanupUnlock();
      unsubPlayback();
    };
  }, []);

  // Clock tick every second + immediate refresh when returning to tab / unlocking screen
  useEffect(() => {
    const syncNow = () => setNow(new Date());
    const timer = window.setInterval(syncNow, 1000);
    const onVisChange = () => {
      if (document.visibilityState === "visible") {
        syncNow();
      }
    };
    document.addEventListener("visibilitychange", onVisChange);
    window.addEventListener("focus", syncNow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisChange);
      window.removeEventListener("focus", syncNow);
    };
  }, []);

  const activeCoords = customCoords ?? {
    latitude: selectedCity.latitude,
    longitude: selectedCity.longitude,
  };

  const schedule = useMemo(
    () =>
      computePrayerSchedule(
        activeCoords.latitude,
        activeCoords.longitude,
        methodId,
        madhabId,
        now
      ),
    [activeCoords.latitude, activeCoords.longitude, methodId, madhabId, now]
  );

  const buildAlertTriggerKey = useCallback(
    (
      type: "adhan" | "pre_reminder" | "salawat" | "custom",
      prayerKey?: PrayerKey,
      referenceMs?: number
    ): string | null => {
      if (type === "adhan" && prayerKey) {
        const refDate =
          typeof referenceMs === "number"
            ? new Date(referenceMs)
            : schedule[prayerKey];
        const dKey = `${refDate.getFullYear()}-${refDate.getMonth()}-${refDate.getDate()}`;
        const hhmm = `${refDate.getHours()}:${refDate.getMinutes()}`;
        return `${dKey}-${prayerKey}-${hhmm}`;
      }
      if (type === "pre_reminder" && prayerKey) {
        const refDate =
          typeof referenceMs === "number"
            ? new Date(referenceMs)
            : new Date(schedule[prayerKey].getTime() - reminderOffsetMin * 60000);
        const dKey = `${refDate.getFullYear()}-${refDate.getMonth()}-${refDate.getDate()}`;
        const hhmm = `${refDate.getHours()}:${refDate.getMinutes()}`;
        return `${dKey}-${prayerKey}-rem-${hhmm}`;
      }
      if (type === "salawat") {
        const bucket = Math.floor((referenceMs ?? Date.now()) / 120_000);
        return `salawat-${bucket}`;
      }
      return null;
    },
    [schedule, reminderOffsetMin]
  );

  const dispatchPrayerAlert = useCallback(
    (
      event: ScheduledNotificationEvent,
      source: "timer" | "native_received" | "native_action"
    ) => {
      const prayerNames = lang === "en" ? PRAYER_LABELS_EN : PRAYER_LABELS_AR;
      const isForegroundVisible =
        typeof document === "undefined" || document.visibilityState === "visible";

      if (source === "native_received") {
        const dedupKey = buildAlertTriggerKey(
          event.type,
          event.prayerKey,
          event.scheduledAtMs
        );
        const alreadyHandled =
          (dedupKey ? triggeredKeysRef.current.has(dedupKey) : false) ||
          (event.type === "salawat" && Date.now() - salawatLastTriggerRef.current < 90_000);

        if (isForegroundVisible) {
          void removeNativeDeliveredNotification(event.id);
        }
        if (alreadyHandled) {
          return;
        }
        if (dedupKey) {
          triggeredKeysRef.current.add(dedupKey);
        }
      }

      if (event.type === "adhan") {
        const k = event.prayerKey ?? "fajr";
        const prayerName = prayerNames[k];
        setActiveAdhanBanner({
          message: t(`حان الآن موعد أذان ${prayerName}`, `It is now time for ${prayerName} Adhan`),
          isReminder: false,
          blocked: false,
          prayerKey: k,
        });

        // If native notification arrived while app is backgrounded/locked, let the channel's bundled adhan_*.mp3 sound play cleanly.
        if (source === "native_received" && !isForegroundVisible) {
          return;
        }

        void playRealAdhan({
          muezzinId: event.muezzinId ?? muezzinId,
          mode: adhanMode,
          onBlocked: () => {
            setActiveAdhanBanner({
              message: t(
                `حان الآن موعد أذان ${prayerName} — اضغط لتشغيل الصوت`,
                `${prayerName} Adhan — Tap to play audio`
              ),
              isReminder: false,
              blocked: true,
              prayerKey: k,
            });
          },
        });
        return;
      }

      if (event.type === "salawat") {
        const nowTs = Date.now();
        salawatLastTriggerRef.current = nowTs;
        try {
          localStorage.setItem("noor_salawat_last_ts", String(nowTs));
        } catch {
          // ignore
        }

        setActiveAdhanBanner({
          message: t(
            SALAWAT_PHRASE_AR,
            "O Allah, send peace and blessings upon our Prophet Muhammad"
          ),
          isReminder: true,
          isSalawat: true,
          blocked: false,
        });

        if (source === "native_received" && !isForegroundVisible) {
          return;
        }

        void speakScheduledNotificationTts({
          type: "salawat",
          text: event.ttsText,
          lang,
          preferNativeTtsFirst: source !== "native_action",
          onBlocked: () => {
            setActiveAdhanBanner({
              message: t(
                `${SALAWAT_PHRASE_AR} — اضغط لتشغيل التنبيه الصوتي`,
                "Salawat Reminder — Tap to play voice alert"
              ),
              isReminder: true,
              isSalawat: true,
              blocked: true,
            });
          },
        });
        return;
      }

      if (event.type === "pre_reminder") {
        const k = event.prayerKey ?? "fajr";
        const phraseAr = getReminderPhraseForPrayer(k);
        const prayerEn = PRAYER_LABELS_EN[k];
        const mins = event.offsetMin ?? (reminderOffsetMin > 0 ? reminderOffsetMin : 10);
        const phrase =
          lang === "en"
            ? k === "sunrise"
              ? "Sunrise is approaching"
              : `${prayerEn} prayer is approaching`
            : phraseAr;

        setActiveAdhanBanner({
          message: t(
            `تنبيه استباقي: ${phraseAr} (خلال ${mins} دقيقة)`,
            `Advance Reminder: ${phrase} (in ${mins} min)`
          ),
          isReminder: true,
          blocked: false,
          prayerKey: k,
        });

        if (source === "native_received" && !isForegroundVisible) {
          return;
        }

        void speakScheduledNotificationTts({
          type: "pre_reminder",
          prayerKey: k,
          offsetMin: mins,
          lang,
          preferNativeTtsFirst: source !== "native_action",
          onBlocked: () => {
            setActiveAdhanBanner({
              message: t(
                `${phraseAr} — اضغط لتشغيل التنبيه الصوتي`,
                `${phrase} — Tap to play voice alert`
              ),
              isReminder: true,
              blocked: true,
              prayerKey: k,
            });
          },
        });
        return;
      }

      // Custom scheduled notification (no dedicated res/raw audio channel) -> always speak via standalone TTS
      const customText = event.ttsText || event.title || t("تذكير بوقت الصلاة", "Prayer Reminder");
      setActiveAdhanBanner({
        message: customText,
        isReminder: true,
        blocked: false,
      });
      void speakScheduledNotificationTts({
        type: "custom",
        text: customText,
        lang: event.lang ?? lang,
        preferNativeTtsFirst: source !== "native_action",
      });
    },
    [adhanMode, buildAlertTriggerKey, lang, muezzinId, reminderOffsetMin, t]
  );

  const dispatchPrayerAlertRef = useRef(dispatchPrayerAlert);
  useEffect(() => {
    dispatchPrayerAlertRef.current = dispatchPrayerAlert;
  }, [dispatchPrayerAlert]);

  // Listen to native Capacitor LocalNotifications arrival & tap events so scheduled alerts trigger TTS/audio
  useEffect(() => {
    if (!isNativeMobileApp()) return;
    return subscribeNativeScheduledNotifications({
      onReceived: (event) => {
        dispatchPrayerAlertRef.current(event, "native_received");
      },
      onActionPerformed: (event) => {
        dispatchPrayerAlertRef.current(event, "native_action");
      },
    });
  }, []);

  // Check if current time falls within the 2-minute trigger window for exact prayer, advance reminder, or Salawat
  useEffect(() => {
    const fardKeys: PrayerKey[] = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
    const reminderKeys: PrayerKey[] = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];
    const nowMs = now.getTime();
    const dayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
    const TRIGGER_WINDOW_MS = 120_000;
    const nativeHandlesScheduled =
      isNativeMobileApp() && getNotificationPermissionState() === "granted";

    const prayerNames = lang === "en" ? PRAYER_LABELS_EN : PRAYER_LABELS_AR;

    // 1. Exact Prayer Time Adhan + Mobile Notification
    for (const k of fardKeys) {
      if (!prayerAlerts[k]) continue;
      const tTime = schedule[k];
      const targetHhmm = `${tTime.getHours()}:${tTime.getMinutes()}`;
      const exactTriggerId = `${dayKey}-${k}-${targetHhmm}`;
      const diffMs = nowMs - tTime.getTime();

      if (diffMs >= 0 && diffMs < TRIGGER_WINDOW_MS && !triggeredKeysRef.current.has(exactTriggerId)) {
        triggeredKeysRef.current.add(exactTriggerId);
        const prayerName = prayerNames[k];
        if (!nativeHandlesScheduled) {
          void showMobilePrayerNotification(
            t(`حان الآن موعد أذان ${prayerName}`, `Time for ${prayerName} Prayer`),
            t("حيّ على الصلاة — تقبّل الله طاعتكم", "Come to prayer — May Allah accept your deeds"),
            `adhan-${dayKey}-${k}`,
            {
              silent: true,
              onClick: () => {
                void playRealAdhan({ muezzinId, mode: adhanMode });
              },
            }
          );
        }
        dispatchPrayerAlert(
          {
            type: "adhan",
            prayerKey: k,
            muezzinId,
            lang,
            scheduledAtMs: tTime.getTime(),
          },
          "timer"
        );
      }
    }

    // 2. Per-Prayer Advance Reminder Time (Notification + Spoken TTS Announcement)
    if (reminderOffsetMin > 0) {
      for (const k of reminderKeys) {
        if (!prayerReminderAlerts[k]) continue;
        const tTime = schedule[k];
        const reminderTime = new Date(tTime.getTime() - reminderOffsetMin * 60000);
        const remHhmm = `${reminderTime.getHours()}:${reminderTime.getMinutes()}`;
        const remTriggerId = `${dayKey}-${k}-rem-${remHhmm}`;
        const remDiffMs = nowMs - reminderTime.getTime();

        if (
          remDiffMs >= 0 &&
          remDiffMs < TRIGGER_WINDOW_MS &&
          !triggeredKeysRef.current.has(remTriggerId)
        ) {
          triggeredKeysRef.current.add(remTriggerId);
          const phraseAr = getReminderPhraseForPrayer(k);
          const prayerEn = PRAYER_LABELS_EN[k];
          const phrase =
            lang === "en"
              ? k === "sunrise"
                ? "Sunrise is approaching"
                : `${prayerEn} prayer is approaching`
              : phraseAr;
          const detail =
            lang === "en"
              ? k === "sunrise"
                ? `${reminderOffsetMin} minutes remaining until Sunrise`
                : `${reminderOffsetMin} minutes remaining until ${prayerEn} Adhan`
              : k === "sunrise"
              ? `يتبقى ${reminderOffsetMin} دقيقة على وقت الشروق`
              : `يتبقى ${reminderOffsetMin} دقيقة على موعد الأذان`;

          if (!nativeHandlesScheduled) {
            void showMobilePrayerNotification(phrase, detail, `reminder-${dayKey}-${k}`, {
              prayerKey: k,
              onClick: () => {
                void speakScheduledNotificationTts({
                  type: "pre_reminder",
                  prayerKey: k,
                  offsetMin: reminderOffsetMin,
                  lang,
                });
              },
            });
          }

          dispatchPrayerAlert(
            {
              type: "pre_reminder",
              prayerKey: k,
              offsetMin: reminderOffsetMin,
              lang,
              scheduledAtMs: reminderTime.getTime(),
            },
            "timer"
          );
        }
      }
    }

    // 3. Periodic Salawat Reminder ("اللهم صل وسلم على نبينا محمد") every 1..12 hours
    if (salawatEnabled) {
      const intervalMs = Math.max(1, Math.min(12, salawatIntervalHours)) * 3600_000;
      if (nowMs - salawatLastTriggerRef.current >= intervalMs) {
        if (!nativeHandlesScheduled) {
          void showMobilePrayerNotification(
            t(SALAWAT_PHRASE_AR, "Salawat Reminder"),
            t(
              "تذكير بالصلاة على النبي ﷺ",
              "O Allah, send peace and blessings upon our Prophet Muhammad ﷺ"
            ),
            `salawat-${Math.floor(nowMs / 60000)}`,
            {
              onClick: () => {
                void speakScheduledNotificationTts({
                  type: "salawat",
                  lang,
                });
              },
            }
          );
        }
        dispatchPrayerAlert(
          {
            type: "salawat",
            lang,
            scheduledAtMs: nowMs,
          },
          "timer"
        );
      }
    }
  }, [
    now,
    schedule,
    prayerAlerts,
    prayerReminderAlerts,
    reminderOffsetMin,
    muezzinId,
    adhanMode,
    salawatEnabled,
    salawatIntervalHours,
    lang,
    t,
    dispatchPrayerAlert,
  ]);

  useEffect(() => {
    safeStorageSet("noor_salawat_enabled", salawatEnabled ? "1" : "0");
  }, [salawatEnabled]);

  useEffect(() => {
    safeStorageSet("noor_salawat_hours", String(salawatIntervalHours));
  }, [salawatIntervalHours]);

  useEffect(() => {
    safeStorageSet("noor_reminder_offset_min", String(reminderOffsetMin));
  }, [reminderOffsetMin]);

  useEffect(() => {
    safeStorageSet("noor_muezzin_id", muezzinId);
  }, [muezzinId]);

  useEffect(() => {
    safeStorageSet("noor_adhan_mode", adhanMode);
  }, [adhanMode]);

  useEffect(() => {
    safeStorageSet("noor_city_id", selectedCity.id);
  }, [selectedCity]);

  useEffect(() => {
    if (customCoords) {
      safeStorageSet(
        "noor_gps_coords",
        JSON.stringify({
          latitude: customCoords.latitude,
          longitude: customCoords.longitude,
          city: customCoords.city,
          country: customCoords.country,
          countryCode: customCoords.countryCode,
          cityLang: customCoords.cityLang,
          source: customCoords.source,
          accuracyScore: customCoords.accuracyScore,
          accuracyMeters: customCoords.accuracyMeters,
          updatedAt: Date.now(),
        })
      );
    } else {
      safeStorageRemove("noor_gps_coords");
    }
  }, [customCoords]);

  const applyDetectedLocation = useCallback(
    (detected: AutoLocationResult, forceReplace = false) => {
      let replaced = false;
      setCustomCoords((prev) => {
        if (!forceReplace && !shouldReplaceCachedLocation(prev, detected)) {
          return prev;
        }
        replaced = true;
        return {
          latitude: detected.latitude,
          longitude: detected.longitude,
          label: detected.label,
          city: detected.city,
          country: detected.country,
          countryCode: detected.countryCode,
          cityLang: lang,
          source: detected.source,
          accuracyScore: detected.accuracyScore,
          accuracyMeters: detected.accuracyMeters,
        };
      });
      if ((replaced || forceReplace) && safeStorageGet("noor_method_manual") !== "1") {
        const inferred = inferCalculationMethodFromCountry(detected.countryCode);
        if (inferred) setMethodId(inferred);
      }
    },
    [lang]
  );

  // Automatically determine geolocation silently on startup with ZERO browser permission prompts,
  // upgrading cached coordinates immediately whenever a higher-accuracy provider becomes available.
  useEffect(() => {
    if (safeStorageGet("noor_city_manual") === "1") {
      return;
    }

    let savedCoords: (Partial<CustomLocation> & { updatedAt?: number }) | null = null;
    try {
      const raw = safeStorageGet("noor_gps_coords");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CustomLocation> & { updatedAt?: number } | null;
        if (
          parsed &&
          typeof parsed.latitude === "number" &&
          typeof parsed.longitude === "number" &&
          Number.isFinite(parsed.latitude) &&
          Number.isFinite(parsed.longitude)
        ) {
          savedCoords = parsed;
        }
      }
    } catch {
      // ignore storage errors
    }

    let cancelled = false;

    if (savedCoords && typeof savedCoords.latitude === "number" && typeof savedCoords.longitude === "number") {
      // Re-resolve city name via Geoapify / OpenStreetMap if missing, generic/coordinate-like, or stale language
      if (
        isPlaceholderCity(savedCoords.city) ||
        isPlaceholderCity(savedCoords.label) ||
        savedCoords.cityLang !== lang
      ) {
        void reverseGeocodeCity(savedCoords.latitude, savedCoords.longitude, lang).then((resolved) => {
          if (cancelled || !resolved) return;
          setCustomCoords((prev) =>
            prev
              ? {
                  ...prev,
                  city: resolved.city,
                  country: resolved.country,
                  countryCode: resolved.countryCode ?? prev.countryCode,
                  cityLang: lang,
                  label: resolved.label,
                }
              : prev
          );
        });
      }

      if (savedCoords.source === "manual-search") {
        return () => {
          cancelled = true;
        };
      }
    }

    void detectAutoLocation(lang, {
      onHigherAccuracy: (better) => {
        if (cancelled) return;
        applyDetectedLocation(better);
      },
    }).then((detected) => {
      if (cancelled || !detected) return;
      applyDetectedLocation(detected);
    });

    return () => {
      cancelled = true;
    };
  }, [lang, applyDetectedLocation]);

  useEffect(() => {
    safeStorageSet("noor_method_id", methodId);
  }, [methodId]);

  useEffect(() => {
    safeStorageSet("noor_madhab_id", madhabId);
  }, [madhabId]);

  useEffect(() => {
    safeStorageSet("noor_prayer_alerts", JSON.stringify(prayerAlerts));
  }, [prayerAlerts]);

  useEffect(() => {
    safeStorageSet("noor_reminder_alerts", JSON.stringify(prayerReminderAlerts));
  }, [prayerReminderAlerts]);

  useEffect(() => {
    safeStorageSet("noor_last_read", JSON.stringify(lastRead));
    safeStorageSet("noor_last_surah", String(lastRead.surahNumber));
  }, [lastRead]);

  useEffect(() => {
    if (mushafPage >= 1 && mushafPage <= 604) {
      safeStorageSet("noor_last_page", String(mushafPage));
    }
  }, [mushafPage]);

  useEffect(() => {
    safeStorageSet("noor_bookmarks", JSON.stringify(bookmarks));
  }, [bookmarks]);

  useEffect(() => {
    safeStorageSet("noor_completed_juz", JSON.stringify(completedJuz));
  }, [completedJuz]);

  const handleRequestGeolocation = async () => {
    safeStorageRemove("noor_city_manual");
    safeStorageRemove("noor_hide_quick_city_hint");
    setGeoLoading(true);
    setGeoError(null);
    const detected = await detectAutoLocation(lang, {
      allowPrompt: true,
      onHigherAccuracy: (better) => {
        applyDetectedLocation(better);
        if (better.source === "gps") {
          setGpsBlockedOnManualDetect(false);
        }
      },
    });
    if (detected) {
      applyDetectedLocation(detected, detected.source === "gps");
      setGpsBlockedOnManualDetect(detected.source !== "gps");
    } else {
      setGpsBlockedOnManualDetect(true);
      setGeoError(
        t(
          "تعذر تحديد الموقع عبر GPS أو الشبكة حالياً، يرجى اختيار مدينتك من القائمة السريعة أعلاه أو البحث عنها.",
          "Could not detect location via GPS or network right now. Please pick or search your city above."
        )
      );
    }
    setGeoLoading(false);
  };

  const handleSelectCity = (city: CityOption) => {
    safeStorageSet("noor_city_manual", "1");
    setGeoError(null);
    setGpsBlockedOnManualDetect(false);
    setCustomCoords(null);
    setSelectedCity(city);
    if (safeStorageGet("noor_method_manual") !== "1") {
      setMethodId(city.methodId);
    }
  };

  const handleSelectSearchPlace = (place: PlaceSearchResult) => {
    safeStorageRemove("noor_city_manual");
    setGeoError(null);
    setGpsBlockedOnManualDetect(false);
    setCustomCoords({
      latitude: place.latitude,
      longitude: place.longitude,
      city: place.city,
      country: place.country,
      countryCode: place.countryCode,
      cityLang: lang,
      label: place.label,
      source: "manual-search",
      accuracyScore: 100,
    });
    if (safeStorageGet("noor_method_manual") !== "1") {
      const inferred = inferCalculationMethodFromCountry(place.countryCode);
      if (inferred) setMethodId(inferred);
    }
  };

  const handleTogglePrayerAlert = (key: PrayerKey) => {
    setPrayerAlerts((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleTogglePrayerReminderAlert = (key: PrayerKey) => {
    setPrayerReminderAlerts((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleToggleBookmark = (entry: BookmarkEntry) => {
    const targetCategory = entry.category ?? "reading";
    setBookmarks((prev) => {
      const exists = prev.some(
        (b) =>
          b.surahNumber === entry.surahNumber &&
          b.ayahNumberInSurah === entry.ayahNumberInSurah &&
          (b.category ?? "reading") === targetCategory
      );
      if (exists) {
        return prev.filter(
          (b) =>
            !(
              b.surahNumber === entry.surahNumber &&
              b.ayahNumberInSurah === entry.ayahNumberInSurah &&
              (b.category ?? "reading") === targetCategory
            )
        );
      }
      return [{ ...entry, category: targetCategory }, ...prev];
    });
  };

  const handleToggleJuz = (juz: number) => {
    setCompletedJuz((prev) =>
      prev.includes(juz) ? prev.filter((j) => j !== juz) : [...prev, juz].sort((a, b) => a - b)
    );
  };

  const handleOpenSurah = useCallback(
    (surahNumber: number, ayahNumber = 1, pageNumber?: number) => {
      setSelectedSurahNumber(surahNumber);
      setSelectedAyahNumber(ayahNumber);
      if (activeSectionRef.current !== "mushaf" || pageNumber !== undefined) {
        setMushafPage(pageNumber ?? SURAH_START_PAGES[surahNumber] ?? 1);
      }
      navigateToSection("mushaf");
      void requestAppFullscreen();
    },
    [navigateToSection]
  );

  const handleUpdateLastRead = useCallback((surahNumber: number, ayahNumber: number) => {
    setLastRead((prev) =>
      prev.surahNumber === surahNumber && prev.ayahNumber === ayahNumber
        ? prev
        : { surahNumber, ayahNumber }
    );
  }, []);

  const handleAskScholarAboutAyah = useCallback(
    (ctx: string) => {
      setScholarContextVerse(ctx);
      navigateToSection("scholar");
    },
    [navigateToSection]
  );

  const handleCreateArtFromAyah = useCallback(
    (ayahText: string, surahName: string, ayahNum: number) => {
      setArtInspiration({ ayahText, surahName, ayahNum });
      navigateToSection("studio");
    },
    [navigateToSection]
  );

  const locationLabel = customCoords
    ? customCoords.label
    : lang === "en"
    ? `${selectedCity.nameEn}, ${selectedCity.countryEn}`
    : `${selectedCity.nameAr}، ${selectedCity.countryAr}`;

  const syncNativeSchedule = useCallback(
    async (requestPermissionIfNeeded = false) => {
      if (!isNativeMobileApp()) return;
      await scheduleNativePrayerNotifications({
        latitude: activeCoords.latitude,
        longitude: activeCoords.longitude,
        locationLabel,
        methodId,
        madhabId,
        prayerAlerts,
        prayerReminderAlerts,
        reminderOffsetMin,
        muezzinId,
        salawatEnabled,
        salawatIntervalHours,
        lang,
        daysAhead: 7,
        requestPermissionIfNeeded,
      });
    },
    [
      activeCoords.latitude,
      activeCoords.longitude,
      locationLabel,
      methodId,
      madhabId,
      prayerAlerts,
      prayerReminderAlerts,
      reminderOffsetMin,
      muezzinId,
      salawatEnabled,
      salawatIntervalHours,
      lang,
    ]
  );

  // In Capacitor native Android, keep background AlarmManager/LocalNotifications synced for upcoming days
  // and prompt for microphone permission once at startup after notifications so Smart Mufassir voice input works immediately.
  const micStartupRequestedRef = useRef(false);
  useEffect(() => {
    if (!isNativeMobileApp()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void syncNativeSchedule(true).finally(async () => {
        if (cancelled || micStartupRequestedRef.current) return;
        micStartupRequestedRef.current = true;
        if (safeStorageGet("noor_mic_startup_prompted") === "1") return;
        safeStorageSet("noor_mic_startup_prompted", "1");
        const granted = await hasNativeMicrophonePermission();
        if (!granted && !cancelled) {
          await requestNativeMicrophonePermission();
        }
      });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [syncNativeSchedule]);

  // Keep Android home screen widgets synced with prayer times, city, Hijri date, and last read page
  useEffect(() => {
    if (!isNativeMobileApp()) return;
    void syncNativeHomeWidgets({
      lang,
      locationLabel,
      latitude: activeCoords.latitude,
      longitude: activeCoords.longitude,
      methodId,
      madhabId,
      schedule,
      lastSurahNumber: lastRead.surahNumber,
      lastAyahNumber: lastRead.ayahNumber,
      lastMushafPage: mushafPage,
      now,
    });
  }, [
    lang,
    locationLabel,
    activeCoords.latitude,
    activeCoords.longitude,
    methodId,
    madhabId,
    schedule,
    lastRead.surahNumber,
    lastRead.ayahNumber,
    mushafPage,
    now,
  ]);

  // Handle launches from home screen widget buttons and refresh widgets when app resumes
  useEffect(() => {
    if (!isNativeMobileApp()) return;
    const unsubNav = subscribeWidgetNavigation((targetSection) => {
      navigateToSection(targetSection);
      if (targetSection === "mushaf") {
        void requestAppFullscreen();
      }
    });
    let appStateHandle: { remove?: () => Promise<void> } | null = null;
    try {
      void CapacitorApp.addListener("appStateChange", ({ isActive }: { isActive: boolean }) => {
        if (isActive) {
          void refreshNativeHomeWidgets();
          void syncNativeSchedule(false);
          void checkSilentPolicyAccess().then((granted) => {
            setSilentPolicyGranted(granted);
          });
        }
      })
        .then((handle) => {
          appStateHandle = handle;
        })
        .catch(() => {});
    } catch {
      // ignore if Capacitor bridge unavailable
    }

    return () => {
      unsubNav();
      if (appStateHandle && typeof appStateHandle.remove === "function") {
        void appStateHandle.remove().catch(() => {});
      }
    };
  }, [navigateToSection, syncNativeSchedule]);

  useEffect(() => {
    safeStorageSet("noor_auto_silent_prayer", autoSilentPrayer ? "1" : "0");
  }, [autoSilentPrayer]);

  useEffect(() => {
    if (!isNativeMobileApp()) return;
    let active = true;
    void checkSilentPolicyAccess().then((granted) => {
      if (!active) return;
      setSilentPolicyGranted(granted);
      void syncNativePrayerSilentWindows({
        enabled: autoSilentPrayer,
        latitude: activeCoords.latitude,
        longitude: activeCoords.longitude,
        methodId,
        madhabId,
      });
    });
    return () => {
      active = false;
    };
  }, [
    autoSilentPrayer,
    silentPolicyGranted,
    activeCoords.latitude,
    activeCoords.longitude,
    methodId,
    madhabId,
  ]);

  const handleToggleAutoSilentPrayer = useCallback(async () => {
    const next = !autoSilentPrayer;
    setAutoSilentPrayer(next);
    if (next && isNativeMobileApp()) {
      const granted = await checkSilentPolicyAccess();
      setSilentPolicyGranted(granted);
      if (!granted) {
        void openSilentPolicySettings();
      }
    }
  }, [autoSilentPrayer]);

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip flex flex-col bg-[#FBF9F5] text-[#1C1917] dark:bg-[#0D1110] dark:text-[#F2EFE9] transition-colors duration-200">
      {activeSection !== "mushaf" && (
        <TopNav
          activeSection={activeSection}
          onNavigate={navigateToSection}
          onResumeReading={() => {
            navigateToSection("mushaf");
            void requestAppFullscreen();
          }}
        />
      )}

      <MosqueFinderModal
        open={mosqueFinderOpen}
        onClose={closeMosqueFinder}
        initialLatitude={activeCoords.latitude}
        initialLongitude={activeCoords.longitude}
        locationLabel={locationLabel}
        hasGpsCoords={Boolean(customCoords)}
        onGpsCoordinatesChange={(latitude, longitude, label, meta) => {
          safeStorageRemove("noor_city_manual");
          const src = meta?.source ?? "manual-search";
          setCustomCoords({
            latitude,
            longitude,
            city: meta?.city,
            country: meta?.country,
            countryCode: meta?.countryCode,
            cityLang: lang,
            label:
              label ||
              formatLocationLabel(latitude, longitude, lang, meta?.city, meta?.country, meta?.countryCode),
            source: src,
            accuracyScore:
              meta?.accuracyScore ?? getLocationAccuracyScore(src, meta?.accuracyMeters),
            accuracyMeters: meta?.accuracyMeters,
          });
        }}
      />

      {activeAdhanBanner && (
        <div className="fixed top-2 inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:min-w-[420px] z-[80] rounded-xl shadow-lg bg-[#14532D] text-[#FBF9F5] dark:bg-[#10B981] dark:text-[#052E16] px-4 py-3 text-xs sm:text-sm font-medium flex flex-wrap items-center justify-between gap-3">
          <span>{activeAdhanBanner.message}</span>
          <div className="flex items-center gap-3">
            {activeAdhanBanner.isReminder && (activeAdhanBanner.prayerKey || activeAdhanBanner.isSalawat) && (
              <button
                type="button"
                onClick={() => {
                  if (activeAdhanBanner.isSalawat) {
                    void speakScheduledNotificationTts({
                      type: "salawat",
                      lang,
                    });
                  } else if (activeAdhanBanner.prayerKey) {
                    void speakScheduledNotificationTts({
                      type: "pre_reminder",
                      prayerKey: activeAdhanBanner.prayerKey,
                      offsetMin: reminderOffsetMin,
                      lang,
                    });
                  }
                }}
                className="px-3 py-1 rounded-md bg-white text-[#14532D] hover:bg-stone-100 text-xs font-semibold cursor-pointer"
              >
                {activeAdhanBanner.blocked
                  ? t("تشغيل التنبيه الصوتي", "Play Voice Alert")
                  : t("إعادة نطق التنبيه", "Replay Voice Alert")}
              </button>
            )}
            {!activeAdhanBanner.isReminder &&
              (isAdhanPlaying ? (
                <button
                  type="button"
                  onClick={() => stopActiveAudio()}
                  className="px-3 py-1 rounded-md bg-white/15 hover:bg-white/25 dark:bg-black/15 dark:hover:bg-black/25 text-xs font-semibold cursor-pointer"
                >
                  {t("إيقاف الأذان", "Stop Adhan")}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    playRealAdhan({ muezzinId, mode: adhanMode });
                  }}
                  className="px-3 py-1 rounded-md bg-white text-[#14532D] hover:bg-stone-100 text-xs font-semibold cursor-pointer"
                >
                  {activeAdhanBanner.blocked
                    ? t("تشغيل الأذان الآن", "Play Adhan Now")
                    : t("إعادة تشغيل الأذان", "Replay Adhan")}
                </button>
              ))}
            <button
              type="button"
              onClick={() => {
                stopActiveAudio();
                setActiveAdhanBanner(null);
              }}
              className="underline text-xs cursor-pointer"
            >
              {t("إغلاق", "Dismiss")}
            </button>
          </div>
        </div>
      )}

      <main
        className={
          activeSection === "mushaf"
            ? "flex-1 w-full min-h-screen min-h-[100dvh]"
            : "flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6"
        }
      >
        {activeSection === "muadhin" && (
          <>
            <InstallPWA />
            <MuadhinView
              now={now}
              selectedCity={selectedCity}
              customCoords={customCoords}
              onSelectCity={handleSelectCity}
              onSelectSearchPlace={handleSelectSearchPlace}
              onRequestGeolocation={handleRequestGeolocation}
              geoLoading={geoLoading}
              geoError={geoError}
              gpsBlockedOnManualDetect={gpsBlockedOnManualDetect}
              onClearGpsBlocked={() => setGpsBlockedOnManualDetect(false)}
              methodId={methodId}
              onChangeMethod={(m) => {
                safeStorageSet("noor_method_manual", "1");
                setMethodId(m);
              }}
              madhabId={madhabId}
              onChangeMadhab={setMadhabId}
              schedule={schedule}
              prayerAlerts={prayerAlerts}
              onTogglePrayerAlert={handleTogglePrayerAlert}
              prayerReminderAlerts={prayerReminderAlerts}
              onTogglePrayerReminderAlert={handleTogglePrayerReminderAlert}
              reminderOffsetMin={reminderOffsetMin}
              onChangeReminderOffsetMin={setReminderOffsetMin}
              muezzinId={muezzinId}
              onChangeMuezzinId={setMuezzinId}
              adhanMode={adhanMode}
              onChangeAdhanMode={setAdhanMode}
              salawatEnabled={salawatEnabled}
              onToggleSalawatEnabled={() => {
                setSalawatEnabled((prev) => {
                  const next = !prev;
                  if (next) {
                    const ts = Date.now();
                    salawatLastTriggerRef.current = ts;
                    try {
                      localStorage.setItem("noor_salawat_last_ts", String(ts));
                    } catch {
                      // ignore
                    }
                  }
                  return next;
                });
              }}
              salawatIntervalHours={salawatIntervalHours}
              onChangeSalawatIntervalHours={(hours) => {
                setSalawatIntervalHours(hours);
                const ts = Date.now();
                salawatLastTriggerRef.current = ts;
                try {
                  localStorage.setItem("noor_salawat_last_ts", String(ts));
                } catch {
                  // ignore
                }
              }}
              isDark={isDark}
              onToggleTheme={() => setIsDark((d) => !d)}
              lastRead={lastRead}
              mushafPage={mushafPage}
              completedJuz={completedJuz}
              onToggleJuz={handleToggleJuz}
              bookmarks={bookmarks}
              onOpenSurah={handleOpenSurah}
              onNavigate={navigateToSection}
              onOpenMosqueFinder={openMosqueFinder}
              onRefreshNativeNotifications={() => syncNativeSchedule(true)}
              autoSilentPrayer={autoSilentPrayer}
              silentPolicyGranted={silentPolicyGranted}
              onToggleAutoSilentPrayer={() => void handleToggleAutoSilentPrayer()}
              onRequestSilentPolicyAccess={() => void openSilentPolicySettings()}
            />
          </>
        )}

        {activeSection === "mushaf" && (
          <MushafView
            selectedSurahNumber={selectedSurahNumber}
            initialAyahNumber={selectedAyahNumber}
            currentPage={mushafPage}
            onPageChange={setMushafPage}
            onSelectSurah={handleOpenSurah}
            onNavigateSection={navigateToSection}
            bookmarks={bookmarks}
            onToggleBookmark={handleToggleBookmark}
            onUpdateLastRead={handleUpdateLastRead}
            onAskScholarAboutAyah={handleAskScholarAboutAyah}
            onCreateArtFromAyah={handleCreateArtFromAyah}
          />
        )}

        {activeSection === "qibla_adhkar" && (
          <QiblaAdhkarView
            schedule={schedule}
            locationLabel={locationLabel}
            latitude={activeCoords.latitude}
            longitude={activeCoords.longitude}
            onOpenMosqueFinder={openMosqueFinder}
          />
        )}

        {activeSection === "scholar" && (
          <ScholarChatView
            contextVerse={scholarContextVerse}
            onClearContextVerse={() => setScholarContextVerse(null)}
          />
        )}

        {activeSection === "studio" && (
          <VerseArtStudioView
            initialInspiration={artInspiration}
          />
        )}
      </main>

      {activeSection !== "mushaf" && (
        <footer className="border-t border-[#E5DEC9] dark:border-[#242C29] py-6 px-4 sm:px-6 lg:px-8 mt-auto">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs sm:text-sm text-[#78716C] dark:text-[#A8A29E]">
            <span className="font-semibold">
              {t(
                "مؤذن ومصحف المفسر الذكي · مواقيت فلكية دقيقة ومصحف وتفسير ميسّر ووسيط",
                "Muadhin & Mushaf Al-Mufassir · Accurate Astronomical Prayer Times, Quran & Tafsir"
              )}
            </span>
            <div className="flex flex-wrap items-center gap-4 font-bold">
              <button
                type="button"
                onClick={() => navigateToSection("muadhin")}
                className="hover:text-[#1C1917] dark:hover:text-[#F2EFE9] cursor-pointer"
              >
                {t("المواقيت", "Prayer Times")}
              </button>
              <button
                type="button"
                onClick={() => navigateToSection("mushaf")}
                className="hover:text-[#1C1917] dark:hover:text-[#F2EFE9] cursor-pointer"
              >
                {t("المصحف", "Mushaf")}
              </button>
              <button
                type="button"
                onClick={openMosqueFinder}
                className="hover:text-[#1C1917] dark:hover:text-[#F2EFE9] cursor-pointer"
              >
                {t("أقرب مسجد", "Nearest Mosque")}
              </button>
              <button
                type="button"
                onClick={() => navigateToSection("qibla_adhkar")}
                className="hover:text-[#1C1917] dark:hover:text-[#F2EFE9] cursor-pointer"
              >
                {t("الأذكار والقبلة", "Qibla & Adhkar")}
              </button>
              <button
                type="button"
                onClick={() => navigateToSection("scholar")}
                className="hover:text-[#1C1917] dark:hover:text-[#F2EFE9] cursor-pointer"
              >
                {t("المُفسّر الذكي", "AI Scholar")}
              </button>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Prevent unhandled React tree crashes from leaving a blank white page
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="min-h-screen flex items-center justify-center p-6 bg-[#FBF9F5] text-[#1C1917]"
        >
          <div className="max-w-md w-full rounded-2xl border border-[#E5DEC9] bg-white p-6 text-center space-y-4 shadow-sm">
            <h1 className="text-xl font-bold text-[#14532D]">مؤذن ومصحف المفسر الذكي</h1>
            <p className="text-sm text-[#57534E]">
              حدث تعارض مؤقت أثناء عرض الصفحة. اضغط الزر أدناه لإعادة التحميل بسلاسة.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2.5 px-4 rounded-xl bg-[#14532D] text-white font-bold text-sm cursor-pointer hover:bg-[#166534]"
            >
              إعادة تحميل التطبيق
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <LanguageProvider>
        <AppContent />
      </LanguageProvider>
    </AppErrorBoundary>
  );
}
