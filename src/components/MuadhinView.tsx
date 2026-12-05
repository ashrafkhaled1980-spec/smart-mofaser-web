import React, { useEffect, useRef, useState } from "react";
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  Loader2,
  LocateFixed,
  MapPin,
  Moon,
  Search,
  Settings,
  Sun,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { CALCULATION_METHODS, CITIES } from "../data/citiesAndAdhkar";
import { SURAHS_META } from "../data/surahs";
import type {
  AppSection,
  BookmarkEntry,
  CalculationMethodId,
  CityOption,
  ComputedPrayerTimes,
  CustomLocation,
  MadhabId,
  PrayerKey,
} from "../types/islamic";
import { searchPlacesByName, type PlaceSearchResult } from "../utils/autoLocation";
import {
  PRAYER_LABELS_AR,
  PRAYER_LABELS_EN,
  formatCountdown,
  formatGregorianDate,
  formatHijriDate,
  formatTimeLocalized,
} from "../utils/prayerCalculator";
import {
  SALAWAT_PHRASE_AR,
  getReminderPhraseForPrayer,
  playPrePrayerReminderVoice,
  playRealAdhan,
  playSalawatReminderVoice,
  stopActiveAudio,
  subscribeAdhanPlayback,
} from "../utils/audioEngine";
import { useLanguage } from "../utils/i18n";
import {
  getNotificationPermissionState,
  requestNotificationPermission,
  showMobilePrayerNotification,
  syncNotificationPermissionState,
  type NotificationPermissionState,
} from "../utils/prayerNotifications";

interface MuadhinViewProps {
  now: Date;
  selectedCity: CityOption;
  customCoords: CustomLocation | null;
  onSelectCity: (city: CityOption) => void;
  onSelectSearchPlace: (place: PlaceSearchResult) => void;
  onRequestGeolocation: () => void;
  geoLoading: boolean;
  geoError: string | null;
  gpsBlockedOnManualDetect?: boolean;
  onClearGpsBlocked?: () => void;
  methodId: CalculationMethodId;
  onChangeMethod: (method: CalculationMethodId) => void;
  madhabId: MadhabId;
  onChangeMadhab: (madhab: MadhabId) => void;
  schedule: ComputedPrayerTimes;
  prayerAlerts: Record<PrayerKey, boolean>;
  onTogglePrayerAlert: (key: PrayerKey) => void;
  prayerReminderAlerts: Record<PrayerKey, boolean>;
  onTogglePrayerReminderAlert: (key: PrayerKey) => void;
  reminderOffsetMin: number;
  onChangeReminderOffsetMin: (min: number) => void;
  muezzinId: "makkah" | "madinah" | "egypt";
  onChangeMuezzinId: (id: "makkah" | "madinah" | "egypt") => void;
  adhanMode: "full" | "takbir_only";
  onChangeAdhanMode: (mode: "full" | "takbir_only") => void;
  salawatEnabled: boolean;
  onToggleSalawatEnabled: () => void;
  salawatIntervalHours: number;
  onChangeSalawatIntervalHours: (hours: number) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  lastRead: { surahNumber: number; ayahNumber: number };
  mushafPage?: number;
  completedJuz: number[];
  onToggleJuz: (juz: number) => void;
  bookmarks: BookmarkEntry[];
  onOpenSurah: (surahNumber: number, ayahNumber?: number, pageNumber?: number) => void;
  onNavigate: (section: AppSection) => void;
  onOpenMosqueFinder: () => void;
  onRefreshNativeNotifications?: () => void;
  autoSilentPrayer?: boolean;
  silentPolicyGranted?: boolean;
  onToggleAutoSilentPrayer?: () => void;
  onRequestSilentPolicyAccess?: () => void;
}

const ORDERED_PRAYERS: PrayerKey[] = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];

export const MuadhinView: React.FC<MuadhinViewProps> = ({
  now,
  selectedCity,
  customCoords,
  onSelectCity,
  onSelectSearchPlace,
  onRequestGeolocation,
  geoLoading,
  geoError,
  gpsBlockedOnManualDetect = false,
  onClearGpsBlocked,
  methodId,
  onChangeMethod,
  madhabId,
  onChangeMadhab,
  schedule,
  prayerAlerts,
  onTogglePrayerAlert,
  prayerReminderAlerts,
  onTogglePrayerReminderAlert,
  reminderOffsetMin,
  onChangeReminderOffsetMin,
  muezzinId,
  onChangeMuezzinId,
  adhanMode,
  onChangeAdhanMode,
  salawatEnabled,
  onToggleSalawatEnabled,
  salawatIntervalHours,
  onChangeSalawatIntervalHours,
  isDark,
  onToggleTheme,
  lastRead,
  mushafPage,
  completedJuz,
  onToggleJuz,
  bookmarks,
  onOpenSurah,
  onNavigate,
  onOpenMosqueFinder,
  onRefreshNativeNotifications,
  autoSilentPrayer = false,
  silentPolicyGranted = true,
  onToggleAutoSilentPrayer,
  onRequestSilentPolicyAccess,
}) => {
  const { lang, t } = useLanguage();
  const [adhanPlaying, setAdhanPlaying] = useState(false);
  const [notifPerm, setNotifPerm] = useState<NotificationPermissionState>(() =>
    getNotificationPermissionState()
  );
  const [testingReminder, setTestingReminder] = useState(false);
  const [testingSalawat, setTestingSalawat] = useState(false);
  const [showPrayerSettings, setShowPrayerSettings] = useState(false);

  useEffect(() => {
    void syncNotificationPermissionState().then(setNotifPerm);
  }, []);

  // City / Neighborhood live search state
  const [placeQuery, setPlaceQuery] = useState("");
  const [placeResults, setPlaceResults] = useState<PlaceSearchResult[]>([]);
  const [placeSearching, setPlaceSearching] = useState(false);
  const [placeDropdownOpen, setPlaceDropdownOpen] = useState(false);
  const [quickDropdownOpen, setQuickDropdownOpen] = useState(false);
  const [quickPickerOpenOverride, setQuickPickerOpenOverride] = useState<boolean | null>(null);
  const [hintDismissed, setHintDismissed] = useState<boolean>(
    () => localStorage.getItem("noor_hide_quick_city_hint") === "1"
  );
  const quickSearchInputRef = useRef<HTMLInputElement | null>(null);
  const quickSearchWrapperRef = useRef<HTMLDivElement | null>(null);
  const placeSearchWrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return subscribeAdhanPlayback(setAdhanPlaying);
  }, []);

  useEffect(() => {
    const q = placeQuery.trim();
    if (q.length < 2) {
      setPlaceResults([]);
      setPlaceSearching(false);
      return;
    }
    let cancelled = false;
    setPlaceSearching(true);
    const timer = window.setTimeout(() => {
      void searchPlacesByName(q, lang).then((res) => {
        if (cancelled) return;
        setPlaceResults(res);
        setPlaceSearching(false);
        if (document.activeElement === quickSearchInputRef.current) {
          setQuickDropdownOpen(true);
        } else {
          setPlaceDropdownOpen(true);
        }
      });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [placeQuery, lang]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (placeSearchWrapperRef.current && !placeSearchWrapperRef.current.contains(target)) {
        setPlaceDropdownOpen(false);
      }
      if (quickSearchWrapperRef.current && !quickSearchWrapperRef.current.contains(target)) {
        setQuickDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const isApproxNetworkLocation =
    customCoords?.source === "ip" ||
    customCoords?.source === "server" ||
    customCoords?.source === "timezone";

  const showQuickLocationBar =
    quickPickerOpenOverride !== null
      ? quickPickerOpenOverride
      : gpsBlockedOnManualDetect || (isApproxNetworkLocation && !hintDismissed);

  const regionalQuickCities: CityOption[] = React.useMemo(() => {
    const cc = customCoords?.countryCode?.toUpperCase();
    let tz = "";
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      tz = "";
    }

    let ids: string[];
    if (cc === "SA" || tz === "Asia/Riyadh") {
      ids = ["makkah", "madinah", "jeddah", "riyadh", "dammam", "taif", "tabuk", "abha"];
    } else if (cc === "EG" || tz === "Africa/Cairo") {
      ids = ["cairo", "alexandria", "giza", "mansoura", "aswan"];
    } else if (cc === "AE" || tz === "Asia/Dubai") {
      ids = ["dubai", "abudhabi", "sharjah"];
    } else if (cc === "MA" || tz === "Africa/Casablanca") {
      ids = ["casablanca", "rabat", "marrakech"];
    } else {
      ids = ["makkah", "madinah", "riyadh", "cairo", "amman", "dubai", "istanbul", "london"];
    }

    return ids
      .map((id) => CITIES.find((c) => c.id === id))
      .filter((c): c is CityOption => Boolean(c));
  }, [customCoords?.countryCode]);

  const handleToggleQuickPicker = () => {
    setQuickPickerOpenOverride((prev) => {
      const currentlyVisible =
        prev !== null
          ? prev
          : gpsBlockedOnManualDetect || (isApproxNetworkLocation && !hintDismissed);
      const next = !currentlyVisible;
      if (next) {
        window.setTimeout(() => quickSearchInputRef.current?.focus(), 80);
      }
      return next;
    });
  };

  const handleDismissQuickPicker = () => {
    localStorage.setItem("noor_hide_quick_city_hint", "1");
    setHintDismissed(true);
    setQuickPickerOpenOverride(false);
    setQuickDropdownOpen(false);
    onClearGpsBlocked?.();
  };

  const handlePickQuickCity = (city: CityOption) => {
    onSelectCity(city);
    setPlaceQuery("");
    setPlaceResults([]);
    setQuickDropdownOpen(false);
    setPlaceDropdownOpen(false);
    setQuickPickerOpenOverride(false);
    setHintDismissed(true);
    onClearGpsBlocked?.();
  };

  const handlePickSearchPlace = (place: PlaceSearchResult) => {
    onSelectSearchPlace(place);
    setPlaceQuery("");
    setPlaceResults([]);
    setQuickDropdownOpen(false);
    setPlaceDropdownOpen(false);
    setQuickPickerOpenOverride(false);
    setHintDismissed(true);
    onClearGpsBlocked?.();
  };

  const locationLabel = customCoords
    ? customCoords.label
    : lang === "en"
    ? `${selectedCity.nameEn}, ${selectedCity.countryEn}`
    : `${selectedCity.nameAr}، ${selectedCity.countryAr}`;

  const lastSurahMeta = SURAHS_META.find((s) => s.number === lastRead.surahNumber) ?? SURAHS_META[0];
  const khatmaPercent = Math.round((completedJuz.length / 30) * 100);
  const nextPrayerKey: PrayerKey =
    schedule.nextPrayer === "none" ? "fajr" : schedule.nextPrayer;
  const prayerLabels = lang === "en" ? PRAYER_LABELS_EN : PRAYER_LABELS_AR;
  const nextPrayerName = prayerLabels[nextPrayerKey];
  const currentMethod = CALCULATION_METHODS.find((m) => m.id === methodId);

  const handleTogglePlayAdhan = () => {
    if (adhanPlaying) {
      stopActiveAudio();
    } else {
      void playRealAdhan({
        muezzinId,
        mode: adhanMode,
      });
    }
  };

  const handleEnableMobileNotifications = async () => {
    const next = await requestNotificationPermission();
    setNotifPerm(next);
    if (next === "granted") {
      onRefreshNativeNotifications?.();
      await showMobilePrayerNotification(
        t("تم تفعيل إشعارات مؤذن ومصحف المفسر الذكي", "Muadhin & Mushaf Al-Mufassir Notifications Enabled"),
        t(
          "ستصلك تنبيهات الأذان والتذكير المسبق قبل الصلاة على هاتفك.",
          "You will receive Adhan & advance prayer reminders on your device."
        ),
        "noor-notif-enabled"
      );
    }
  };

  const handleTestReminderAlert = async () => {
    setTestingReminder(true);
    try {
      // Trigger spoken audio synchronously in user gesture BEFORE any async permission/notification bridge calls
      const audioPromise = playPrePrayerReminderVoice(nextPrayerKey);
      const phrase = getReminderPhraseForPrayer(nextPrayerKey);
      const mins = reminderOffsetMin > 0 ? reminderOffsetMin : 10;

      if (getNotificationPermissionState() === "granted") {
        void showMobilePrayerNotification(
          lang === "en" ? `${PRAYER_LABELS_EN[nextPrayerKey]} prayer is approaching` : phrase,
          lang === "en"
            ? `Test alert: ${mins} minutes remaining until Adhan`
            : `تنبيه تجريبي: يتبقى ${mins} دقيقة على موعد الأذان`,
          "noor-reminder-test",
          { silent: true }
        );
      }

      await audioPromise;
    } finally {
      setTestingReminder(false);
    }
  };

  const handleTestSalawatAlert = async () => {
    setTestingSalawat(true);
    try {
      // Trigger spoken audio synchronously in user gesture BEFORE any async permission/notification bridge calls
      const audioPromise = playSalawatReminderVoice();

      if (getNotificationPermissionState() === "granted") {
        void showMobilePrayerNotification(
          t(SALAWAT_PHRASE_AR, "Salawat Reminder"),
          t(
            "تنبيه تجريبي بالصلاة على النبي ﷺ",
            "O Allah, send peace and blessings upon our Prophet Muhammad ﷺ"
          ),
          "noor-salawat-test",
          { silent: true }
        );
      }

      await audioPromise;
    } finally {
      setTestingSalawat(false);
    }
  };

  return (
    <div className="space-y-4 pb-10 w-full max-w-full overflow-x-hidden">
      {/* Workspace Utility Strip below Top Bar */}
      <section className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-[#E5DEC9] dark:border-[#242C29]">
        <div className="flex flex-wrap items-center gap-2 text-sm sm:text-base text-[#57534E] dark:text-[#A8A29E]">
          <span className="font-bold text-[#1C1917] dark:text-[#F2EFE9]">
            {formatHijriDate(now, lang)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-medium">{formatGregorianDate(now, lang)}</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={handleToggleQuickPicker}
            title={t("اضغط لتغيير المدينة أو البحث عنها", "Tap to change or search city")}
            className="inline-flex items-center gap-1 font-semibold underline decoration-dotted underline-offset-4 hover:text-[#14532D] dark:hover:text-[#34D399] transition-colors cursor-pointer"
          >
            <span>{locationLabel}</span>
            <span className="text-xs sm:text-sm font-bold text-[#855E2A] dark:text-[#FBBF24]">
              ({t("تغيير", "Change")})
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenMosqueFinder}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-bold rounded-lg bg-[#14532D] text-[#FBF9F5] hover:bg-[#166534] dark:bg-[#10B981] dark:text-[#052E16] dark:hover:bg-[#34D399] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MapPin className="w-4 h-4" />
            {t("أقرب مسجد", "Nearest Mosque")}
          </button>

          <button
            type="button"
            onClick={onRequestGeolocation}
            disabled={geoLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-bold rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#161B19] text-[#1C1917] dark:text-[#F2EFE9] hover:bg-[#F3EFE6] dark:hover:bg-[#1E2522] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LocateFixed className="w-4 h-4 text-[#14532D] dark:text-[#34D399]" />
            {geoLoading
              ? t("جاري التحديد...", "Locating...")
              : t("تحديد موقعي تلقائياً", "Auto-Detect Location")}
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-bold rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#161B19] text-[#1C1917] dark:text-[#F2EFE9] hover:bg-[#F3EFE6] dark:hover:bg-[#1E2522] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isDark ? (
              <>
                <Sun className="w-4 h-4 text-amber-400" />
                {t("الوضع النهاري", "Light Mode")}
              </>
            ) : (
              <>
                <Moon className="w-4 h-4 text-[#14532D]" />
                {t("وضع القيام الليلي", "Night Mode")}
              </>
            )}
          </button>
        </div>
      </section>

      {/* Inline Quick City Picker & Search Bar (directly accessible on mobile without scrolling) */}
      {showQuickLocationBar && (
        <section
          aria-label={t("تحديد المدينة بدقة", "Set exact city")}
          className="rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] px-3 py-2.5 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs sm:text-sm font-medium text-[#57534E] dark:text-[#A8A29E] leading-relaxed">
              {gpsBlockedOnManualDetect
                ? t(
                    `تعذر الحصول على إشارة GPS (تأكد من السماح للمتصفح بالوصول للموقع)؛ الموقع التقديري عبر الشبكة: ${locationLabel}. اختر مدينتك أو ابحث عنها:`,
                    `Unable to read GPS signal (check browser location permission); network estimate is ${locationLabel}. Pick or search your city:`
                  )
                : isApproxNetworkLocation
                ? t(
                    `الموقع التقديري عبر الشبكة: ${locationLabel} — اختر مدينتك أو ابحث عنها لضبط المواقيت والقبلة بدقة:`,
                    `Network IP estimate: ${locationLabel} — pick or search your exact city for accurate times & Qibla:`
                  )
                : t(
                    `الموقع الحالي: ${locationLabel} — اختر مدينة أو ابحث عن منطقتك:`,
                    `Current location: ${locationLabel} — pick a city or search your area:`
                  )}
            </p>
            <button
              type="button"
              onClick={handleDismissQuickPicker}
              aria-label={t("إغلاق", "Close")}
              className="p-1 rounded-md text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F2EFE9] hover:bg-[#F3EFE6] dark:hover:bg-[#1E2522] shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {regionalQuickCities.map((city) => {
              const cityDisplay = lang === "en" ? city.nameEn : city.nameAr;
              const isSelected = customCoords
                ? customCoords.city === cityDisplay
                : selectedCity.id === city.id;
              return (
                <button
                  key={city.id}
                  type="button"
                  onClick={() => handlePickQuickCity(city)}
                  className={`px-3 py-1.5 rounded-lg border text-xs sm:text-sm font-bold whitespace-nowrap transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-[#14532D] text-[#FBF9F5] border-[#14532D] dark:bg-[#10B981] dark:text-[#052E16] dark:border-[#10B981]"
                      : "bg-[#FBF9F5] dark:bg-[#1B221F] text-[#1C1917] dark:text-[#F2EFE9] border-[#D6CEBE] dark:border-[#2D3733] hover:border-[#14532D] dark:hover:border-[#34D399]"
                  }`}
                >
                  {cityDisplay}
                </button>
              );
            })}
          </div>

          <div ref={quickSearchWrapperRef} className="relative">
            <Search
              className={`w-4 h-4 text-[#78716C] absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                lang === "en" ? "left-2.5" : "right-2.5"
              }`}
            />
            <input
              ref={quickSearchInputRef}
              type="text"
              value={placeQuery}
              onFocus={() => {
                if (placeResults.length > 0) setQuickDropdownOpen(true);
              }}
              onChange={(e) => {
                setPlaceQuery(e.target.value);
                if (e.target.value.trim().length >= 2) setQuickDropdownOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") setQuickDropdownOpen(false);
              }}
              placeholder={t("أو اكتب اسم مدينتك أو حيّك (مثلاً: المدينة المنورة)...", "Or search any city or district...")}
              aria-label={t("بحث سريع عن المدينة", "Quick search for city")}
              className={`w-full py-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#111614] text-sm text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D] dark:focus:border-[#34D399] ${
                lang === "en" ? "pl-9 pr-9" : "pr-9 pl-9"
              }`}
            />
            {(placeSearching || placeQuery) && (
              <button
                type="button"
                onClick={() => {
                  setPlaceQuery("");
                  setPlaceResults([]);
                  setQuickDropdownOpen(false);
                }}
                aria-label={t("مسح البحث", "Clear search")}
                className={`absolute top-1/2 -translate-y-1/2 text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F2EFE9] cursor-pointer ${
                  lang === "en" ? "right-2.5" : "left-2.5"
                }`}
              >
                {placeSearching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <X className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            {quickDropdownOpen && placeQuery.trim().length >= 2 && (
              <div className="absolute z-40 mt-1 inset-x-0 rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] shadow-lg max-h-60 overflow-y-auto divide-y divide-[#E5DEC9]/60 dark:divide-[#242C29]">
                {placeSearching && placeResults.length === 0 ? (
                  <div className="px-3 py-2.5 text-xs text-[#78716C] dark:text-[#A8A29E]">
                    {t("جاري البحث عن الموقع...", "Searching locations...")}
                  </div>
                ) : placeResults.length === 0 ? (
                  <div className="px-3 py-2.5 text-xs text-[#78716C] dark:text-[#A8A29E]">
                    {t("لم يتم العثور على نتائج مطابقة.", "No matching places found.")}
                  </div>
                ) : (
                  placeResults.map((place) => (
                    <button
                      key={`quick-${place.id}`}
                      type="button"
                      onClick={() => handlePickSearchPlace(place)}
                      className="w-full text-start px-3 py-2 hover:bg-[#F3EFE6] dark:hover:bg-[#1E2522] transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                        {place.label}
                      </div>
                      {place.subtitle && (
                        <div className="text-[10px] text-[#78716C] dark:text-[#A8A29E] truncate mt-0.5">
                          {place.subtitle}
                        </div>
                      )}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Top Prayer Times, Countdown & Alert Settings Card */}
      <section
        aria-label={t("شريط مواقيت الصلاة وإعدادات التنبيه المسبق والأذان", "Prayer times bar & alert settings")}
        className="rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-[#FBF9F5] dark:bg-[#151A18] p-3 sm:p-4.5 shadow-xs space-y-3.5"
      >
        {/* Row 1: Countdown & Next Prayer info */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E5DEC9] dark:border-[#242C29]">
          <div className="flex items-center gap-2 text-base sm:text-lg text-[#57534E] dark:text-[#A8A29E] min-w-0">
            <Clock className="w-5 h-5 text-[#14532D] dark:text-[#34D399] shrink-0" />
            <span className="font-bold truncate">
              {nextPrayerKey === "sunrise"
                ? t("المتبقي للشروق:", "Until Sunrise:")
                : t("المتبقي لصلاة", "Until")}
            </span>
            {nextPrayerKey !== "sunrise" && (
              <strong className="font-extrabold text-[#1C1917] dark:text-[#F2EFE9] text-lg sm:text-xl shrink-0">
                {nextPrayerName}:
              </strong>
            )}
          </div>
          <span className="font-mono-nums text-2xl sm:text-4xl font-extrabold text-[#14532D] dark:text-[#34D399] tabular-nums whitespace-nowrap tracking-wide">
            {formatCountdown(schedule.nextPrayerTime, now)}
          </span>
        </div>

        {/* Row 2: 6 Prayer times grid with live per-prayer quick toggles */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 sm:gap-2.5">
          {ORDERED_PRAYERS.map((key) => {
            const isNext = nextPrayerKey === key;
            const isCurrent = schedule.currentPrayer === key;
            const adhanOn = prayerAlerts[key];
            const reminderOn = prayerReminderAlerts[key];
            const isFard = key !== "sunrise";
            return (
              <div
                key={key}
                className={`px-2 py-2.5 sm:py-3 rounded-xl border text-center transition-all flex flex-col justify-between gap-1.5 ${
                  isNext
                    ? "border-[#14532D] dark:border-[#34D399] bg-[#14532D]/10 dark:bg-[#10B981]/15 ring-1 ring-[#14532D]/20 dark:ring-[#34D399]/30"
                    : isCurrent
                    ? "border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#1B221F]"
                    : "border-[#E5DEC9]/70 dark:border-[#242C29]/70 bg-white/90 dark:bg-[#111614]/70"
                }`}
              >
                <div>
                  <div
                    className={`text-sm sm:text-base font-bold whitespace-nowrap leading-tight ${
                      isNext
                        ? "text-[#14532D] dark:text-[#6EE7B7]"
                        : "text-[#57534E] dark:text-[#A8A29E]"
                    }`}
                  >
                    {prayerLabels[key]}
                  </div>
                  <div
                    className={`text-base sm:text-xl font-extrabold tabular-nums mt-1 whitespace-nowrap ${
                      isNext
                        ? "text-[#14532D] dark:text-[#34D399]"
                        : "text-[#1C1917] dark:text-[#F2EFE9]"
                    }`}
                  >
                    {formatTimeLocalized(schedule[key], lang)}
                  </div>
                </div>

                <div className="flex items-center justify-center gap-1 pt-1 border-t border-[#E5DEC9]/60 dark:border-[#242C29]/70">
                  {isFard && (
                    <button
                      type="button"
                      onClick={() => onTogglePrayerAlert(key)}
                      title={
                        adhanOn
                          ? t(`إيقاف أذان ${prayerLabels[key]}`, `Mute ${prayerLabels[key]} Adhan`)
                          : t(`تفعيل أذان ${prayerLabels[key]}`, `Enable ${prayerLabels[key]} Adhan`)
                      }
                      aria-label={
                        adhanOn
                          ? t(`إيقاف أذان ${prayerLabels[key]}`, `Mute ${prayerLabels[key]} Adhan`)
                          : t(`تفعيل أذان ${prayerLabels[key]}`, `Enable ${prayerLabels[key]} Adhan`)
                      }
                      className={`p-1 rounded-md transition-colors cursor-pointer ${
                        adhanOn
                          ? "text-[#14532D] dark:text-[#34D399] bg-[#14532D]/10 dark:bg-[#10B981]/15"
                          : "text-[#A8A29E] dark:text-[#57534E] hover:text-[#57534E]"
                      }`}
                    >
                      {adhanOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onTogglePrayerReminderAlert(key)}
                    title={
                      reminderOn
                        ? t(`إيقاف تنبيه قبل ${prayerLabels[key]}`, `Disable pre-reminder for ${prayerLabels[key]}`)
                        : t(`تفعيل تنبيه قبل ${prayerLabels[key]}`, `Enable pre-reminder for ${prayerLabels[key]}`)
                    }
                    aria-label={
                      reminderOn
                        ? t(`إيقاف تنبيه قبل ${prayerLabels[key]}`, `Disable pre-reminder for ${prayerLabels[key]}`)
                        : t(`تفعيل تنبيه قبل ${prayerLabels[key]}`, `Enable pre-reminder for ${prayerLabels[key]}`)
                    }
                    className={`p-1 rounded-md transition-colors cursor-pointer ${
                      reminderOn
                        ? "text-[#855E2A] dark:text-[#FBBF24] bg-[#855E2A]/10 dark:bg-[#D4AF37]/15"
                        : "text-[#A8A29E] dark:text-[#57534E] hover:text-[#57534E]"
                    }`}
                  >
                    {reminderOn ? <BellRing className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Row 3: إعدادات التطبيق قبل وقت الصلاة وفي وقت الصلاة */}
        <div className="pt-2.5 border-t border-[#E5DEC9] dark:border-[#242C29] space-y-3">
          <button
            type="button"
            onClick={() => setShowPrayerSettings((prev) => !prev)}
            aria-expanded={showPrayerSettings}
            className="w-full flex items-center justify-between gap-2 text-start rounded-lg py-0.5 hover:opacity-90 transition-opacity cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-[#14532D] dark:text-[#34D399] shrink-0" />
              <h3 className="text-sm sm:text-base font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                {t("إعدادات الأذان والتنبيه والمدينة", "Prayer, Alert & City Settings")}
              </h3>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-lg border border-[#D6CEBE]/70 dark:border-[#2D3733] bg-white/70 dark:bg-[#1A201D] text-[#57534E] dark:text-[#A8A29E] hover:bg-[#E5DEC9]/40 dark:hover:bg-[#242C29] transition-colors shrink-0">
              <Settings className="w-4 h-4 text-[#14532D] dark:text-[#34D399]" />
              <span>{showPrayerSettings ? t("طي الإعدادات", "Collapse") : t("تعديل الإعدادات", "Edit Settings")}</span>
              <ChevronDown
                className={`w-4 h-4 transition-transform duration-200 ${
                  showPrayerSettings ? "rotate-180" : ""
                }`}
              />
            </span>
          </button>

          {showPrayerSettings && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-0.5">
              {/* Card 1: قبل وقت الصلاة (التنبيه المسبق) */}
              <div className="p-3 sm:p-3.5 rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#1A201D] space-y-3 shadow-2xs">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E5DEC9]/70 dark:border-[#242C29]">
                  <div className="flex items-center gap-1.5">
                    <BellRing className="w-4 h-4 text-[#855E2A] dark:text-[#FBBF24]" />
                    <span className="text-xs sm:text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                      {t("قبل وقت الصلاة", "Before Prayer Time")}
                    </span>
                  </div>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#855E2A]/10 text-[#855E2A] dark:bg-[#D4AF37]/20 dark:text-[#FBBF24] tabular-nums">
                    {ORDERED_PRAYERS.filter((k) => prayerReminderAlerts[k]).length}/{ORDERED_PRAYERS.length}{" "}
                    {t("مفعّل", "on")}
                  </span>
                </div>

                <div className="space-y-2.5 text-xs">
                  <label className="flex flex-col gap-1 text-[#57534E] dark:text-[#A8A29E]">
                    <span className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                      {t("توقيت التذكير قبل الأذان:", "Pre-Reminder Offset:")}
                    </span>
                    <select
                      value={reminderOffsetMin}
                      onChange={(e) => onChangeReminderOffsetMin(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#131715] text-xs font-medium text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D]"
                    >
                      <option value={0}>{t("عند وقت الأذان فقط (بدون تذكير مسبق)", "At Adhan time only")}</option>
                      <option value={5}>{t("قبل 5 دقائق من الأذان", "5 minutes before")}</option>
                      <option value={10}>{t("قبل 10 دقائق (افتراضي وموصى به)", "10 minutes before (Default)")}</option>
                      <option value={15}>{t("قبل 15 دقيقة من الأذان", "15 minutes before")}</option>
                      <option value={20}>{t("قبل 20 دقيقة من الأذان", "20 minutes before")}</option>
                      <option value={30}>{t("قبل 30 دقيقة من الأذان", "30 minutes before")}</option>
                    </select>
                  </label>

                  {/* Per-Prayer Pre-Reminder Toggle Controls */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                        {t("تحديد كل وقت على حدة:", "Per-Prayer Toggle:")}
                      </span>
                      <div className="flex items-center gap-1.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => {
                            ORDERED_PRAYERS.forEach((k) => {
                              if (!prayerReminderAlerts[k]) onTogglePrayerReminderAlert(k);
                            });
                          }}
                          className="text-[#14532D] dark:text-[#6EE7B7] hover:underline cursor-pointer font-medium"
                        >
                          {t("تفعيل الكل", "All on")}
                        </button>
                        <span className="text-[#D6CEBE] dark:text-[#2D3733]">|</span>
                        <button
                          type="button"
                          onClick={() => {
                            ORDERED_PRAYERS.forEach((k) => {
                              if (prayerReminderAlerts[k]) onTogglePrayerReminderAlert(k);
                            });
                          }}
                          className="text-[#78716C] dark:text-[#A8A29E] hover:underline cursor-pointer font-medium"
                        >
                          {t("إيقاف الكل", "All off")}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {ORDERED_PRAYERS.map((key) => {
                        const enabled = prayerReminderAlerts[key];
                        return (
                          <button
                            key={`rem-toggle-${key}`}
                            type="button"
                            onClick={() => onTogglePrayerReminderAlert(key)}
                            aria-pressed={enabled}
                            className={`flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer ${
                              enabled
                                ? "border-[#855E2A]/50 bg-[#855E2A]/10 text-[#855E2A] dark:border-[#D4AF37]/50 dark:bg-[#D4AF37]/15 dark:text-[#FBBF24]"
                                : "border-[#E5DEC9] dark:border-[#242C29] bg-[#FBF9F5] dark:bg-[#131715] text-[#78716C] dark:text-[#78716C]"
                            }`}
                          >
                            <span className="truncate">{prayerLabels[key]}</span>
                            {enabled ? (
                              <BellRing className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <BellOff className="w-3.5 h-3.5 shrink-0 opacity-60" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={handleTestReminderAlert}
                      disabled={testingReminder}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#855E2A]/40 bg-[#855E2A]/10 text-[#855E2A] dark:border-[#D4AF37]/40 dark:text-[#FBBF24] hover:bg-[#855E2A]/15 transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      <BellRing className="w-3.5 h-3.5" />
                      <span>
                        {testingReminder
                          ? t("جاري تشغيل التنبيه التجريبي...", "Testing Alert...")
                          : t("تجربة صوت التنبيه المسبق", "Test Pre-Reminder Audio")}
                      </span>
                    </button>
                  </div>

                  <p className="text-[10px] text-[#78716C] dark:text-[#A8A29E] leading-relaxed">
                    {reminderOffsetMin > 0
                      ? t(
                          `ينبهك صوتياً بصوت الذكر وإشعار على الهاتف قبل الأذان بـ ${reminderOffsetMin} دقائق للأوقات المفعّلة أعلاه.`,
                          `Plays audio reminder and sends alert ${reminderOffsetMin} mins before enabled times.`
                        )
                      : t(
                          "التنبيه المسبق متوقف؛ اختر الدقائق أعلاه لتفعيل التنبيه الاستباقي للأوقات المحددة.",
                          "Pre-reminder is at 0 min; select minutes above to enable advance alerts."
                        )}
                  </p>
                </div>
              </div>

              {/* Card 2: في وقت الصلاة (الأذان) */}
              <div className="p-3 sm:p-3.5 rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#1A201D] space-y-3 shadow-2xs">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E5DEC9]/70 dark:border-[#242C29]">
                  <div className="flex items-center gap-1.5">
                    <Volume2 className="w-4 h-4 text-[#14532D] dark:text-[#34D399]" />
                    <span className="text-xs sm:text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                      {t("في وقت الصلاة", "At Prayer Time")}
                    </span>
                  </div>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#14532D]/10 text-[#14532D] dark:bg-[#10B981]/20 dark:text-[#6EE7B7] tabular-nums">
                    {(["fajr", "dhuhr", "asr", "maghrib", "isha"] as PrayerKey[]).filter(
                      (k) => prayerAlerts[k]
                    ).length}
                    /5 {t("مفعّل", "on")}
                  </span>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1 text-[#57534E] dark:text-[#A8A29E]">
                      <span className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                        {t("صوت المؤذن:", "Muadhin:")}
                      </span>
                      <select
                        value={muezzinId}
                        onChange={(e) => onChangeMuezzinId(e.target.value as "makkah" | "madinah" | "egypt")}
                        className="w-full px-2 py-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#131715] text-xs font-medium text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D]"
                      >
                        <option value="makkah">{t("الحرم المكي (علي ملا)", "Makkah (Ali Mulla)")}</option>
                        <option value="madinah">{t("الحرم النبوي الشريف", "Prophet's Mosque")}</option>
                        <option value="egypt">{t("الأذان المصري الخاشع", "Egyptian Adhan")}</option>
                      </select>
                    </label>

                    <label className="flex flex-col gap-1 text-[#57534E] dark:text-[#A8A29E]">
                      <span className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                        {t("صيغة الأذان:", "Adhan Style:")}
                      </span>
                      <select
                        value={adhanMode}
                        onChange={(e) => onChangeAdhanMode(e.target.value as "full" | "takbir_only")}
                        className="w-full px-2 py-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#131715] text-xs font-medium text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D]"
                      >
                        <option value="full">{t("أذان كامل", "Full Adhan")}</option>
                        <option value="takbir_only">{t("تكبيرتان فقط", "Two Takbirs Only")}</option>
                      </select>
                    </label>
                  </div>

                  {/* Per-Prayer Adhan Toggle Controls */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                        {t("تحديد كل صلاة على حدة:", "Per-Prayer Adhan:")}
                      </span>
                      <div className="flex items-center gap-1.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => {
                            (["fajr", "dhuhr", "asr", "maghrib", "isha"] as PrayerKey[]).forEach((k) => {
                              if (!prayerAlerts[k]) onTogglePrayerAlert(k);
                            });
                          }}
                          className="text-[#14532D] dark:text-[#6EE7B7] hover:underline cursor-pointer font-medium"
                        >
                          {t("تفعيل الكل", "All on")}
                        </button>
                        <span className="text-[#D6CEBE] dark:text-[#2D3733]">|</span>
                        <button
                          type="button"
                          onClick={() => {
                            (["fajr", "dhuhr", "asr", "maghrib", "isha"] as PrayerKey[]).forEach((k) => {
                              if (prayerAlerts[k]) onTogglePrayerAlert(k);
                            });
                          }}
                          className="text-[#78716C] dark:text-[#A8A29E] hover:underline cursor-pointer font-medium"
                        >
                          {t("إيقاف الكل", "All off")}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                      {(["fajr", "dhuhr", "asr", "maghrib", "isha"] as PrayerKey[]).map((key) => {
                        const enabled = prayerAlerts[key];
                        return (
                          <button
                            key={`adhan-toggle-${key}`}
                            type="button"
                            onClick={() => onTogglePrayerAlert(key)}
                            aria-pressed={enabled}
                            className={`flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer ${
                              enabled
                                ? "border-[#14532D]/50 bg-[#14532D]/10 text-[#14532D] dark:border-[#34D399]/50 dark:bg-[#10B981]/15 dark:text-[#6EE7B7]"
                                : "border-[#E5DEC9] dark:border-[#242C29] bg-[#FBF9F5] dark:bg-[#131715] text-[#78716C] dark:text-[#78716C]"
                            }`}
                          >
                            <span className="truncate">{prayerLabels[key]}</span>
                            {enabled ? (
                              <Volume2 className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <VolumeX className="w-3.5 h-3.5 shrink-0 opacity-60" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={handleTogglePlayAdhan}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#14532D] text-white hover:bg-[#166534] dark:bg-[#10B981] dark:text-[#052E16] dark:hover:bg-[#34D399] transition-colors cursor-pointer"
                    >
                      {adhanPlaying ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                      <span>
                        {adhanPlaying
                          ? t("إيقاف صوت الأذان", "Stop Adhan Audio")
                          : t("تشغيل الأذان للتجربة والتحقق", "Test Play Adhan Audio")}
                      </span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-0.5 text-[11px]">
                    {notifPerm === "default" && (
                      <button
                        type="button"
                        onClick={handleEnableMobileNotifications}
                        className="inline-flex items-center gap-1 text-[#14532D] dark:text-[#6EE7B7] hover:underline cursor-pointer font-medium"
                      >
                        <Bell className="w-3 h-3" />
                        <span>{t("تفعيل إشعارات الهاتف عند دخول الوقت", "Enable mobile Adhan notifications")}</span>
                      </button>
                    )}
                    {notifPerm === "granted" && (
                      <span className="inline-flex items-center gap-1 text-[#14532D] dark:text-[#6EE7B7] font-medium">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{t("إشعارات الأذان مفعّلة على هذا الجهاز", "Notifications active")}</span>
                      </span>
                    )}
                    {notifPerm === "denied" && (
                      <span className="text-[10px] text-amber-700 dark:text-amber-300">
                        {t("الإشعارات محظورة من المتصفح — اسمح بها من إعدادات الموقع", "Notifications blocked in browser")}
                      </span>
                    )}
                  </div>

                  {/* تحويل الهاتف لصامت تلقائياً بعد الأذان بـ 10 دقائق لمدة 20 دقيقة */}
                  <div className="pt-2.5 border-t border-[#E5DEC9]/70 dark:border-[#242C29] space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                        <VolumeX className="w-3.5 h-3.5 text-[#14532D] dark:text-[#34D399]" />
                        <span>{t("صامت تلقائي أثناء الصلاة:", "Auto-Silent for Prayer:")}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onToggleAutoSilentPrayer?.()}
                        aria-pressed={autoSilentPrayer}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold rounded-lg border transition-colors cursor-pointer ${
                          autoSilentPrayer
                            ? "bg-[#14532D] text-white border-[#14532D] dark:bg-[#10B981] dark:text-[#052E16] dark:border-[#10B981]"
                            : "bg-[#FBF9F5] dark:bg-[#131715] text-[#57534E] dark:text-[#A8A29E] border-[#D6CEBE] dark:border-[#2D3733] hover:border-[#14532D]"
                        }`}
                      >
                        {autoSilentPrayer ? (
                          <>
                            <VolumeX className="w-3 h-3" />
                            <span>{t("مفعّل (اضغط للإيقاف)", "ON (Tap to Stop)")}</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3 h-3" />
                            <span>{t("متوقف (اضغط للتشغيل)", "OFF (Tap to Enable)")}</span>
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-[10px] text-[#78716C] dark:text-[#A8A29E] leading-relaxed">
                      {t(
                        "يتحول الهاتف تلقائياً إلى الوضع الصامت بعد كل أذان بـ 10 دقائق لمدة 20 دقيقة فقط ثم يعود لوضعه الطبيعي.",
                        "Automatically switches phone to Silent 10 minutes after Adhan for 20 minutes only, then restores sound."
                      )}
                    </p>
                    {autoSilentPrayer && !silentPolicyGranted && (
                      <button
                        type="button"
                        onClick={() => onRequestSilentPolicyAccess?.()}
                        className="text-[10px] font-bold text-[#855E2A] dark:text-[#FBBF24] underline hover:opacity-80 cursor-pointer text-start"
                      >
                        {t(
                          "اضغط هنا لمنح صلاحية «عدم الإزعاج» ليتمكن التطبيق من كتم الهاتف تلقائياً",
                          "Tap here to grant Do Not Disturb access so silent mode works automatically"
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Card 2.5: تنبيه الصلاة على النبي ﷺ (اللهم صلِّ وسلم وبارك على نبينا محمد) */}
              <div className="md:col-span-2 p-3 sm:p-3.5 rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#1A201D] space-y-3 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E5DEC9]/70 dark:border-[#242C29]">
                  <div className="flex items-center gap-1.5">
                    <BellRing className="w-4 h-4 text-[#14532D] dark:text-[#34D399]" />
                    <span className="text-xs sm:text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                      {t("تنبيه: اللهم صلِّ وسلم وبارك على نبينا محمد", "Salawat Reminder (Blessings on the Prophet ﷺ)")}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleSalawatEnabled}
                    aria-pressed={salawatEnabled}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                      salawatEnabled
                        ? "bg-[#14532D] text-white border-[#14532D] dark:bg-[#10B981] dark:text-[#052E16] dark:border-[#10B981]"
                        : "bg-[#FBF9F5] dark:bg-[#131715] text-[#57534E] dark:text-[#A8A29E] border-[#D6CEBE] dark:border-[#2D3733] hover:border-[#14532D]"
                    }`}
                  >
                    {salawatEnabled ? (
                      <>
                        <BellRing className="w-3.5 h-3.5" />
                        <span>{t("مفعّل (اضغط للإيقاف)", "ON (Tap to Stop)")}</span>
                      </>
                    ) : (
                      <>
                        <BellOff className="w-3.5 h-3.5" />
                        <span>{t("متوقف (اضغط للتشغيل)", "OFF (Tap to Enable)")}</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs items-end">
                  <label className="flex flex-col gap-1 text-[#57534E] dark:text-[#A8A29E]">
                    <span className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                      {t("تكرار التنبيه كل:", "Repeat Every:")}
                    </span>
                    <select
                      value={salawatIntervalHours}
                      onChange={(e) => onChangeSalawatIntervalHours(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#131715] text-xs font-medium text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D]"
                    >
                      {Array.from({ length: 12 }, (_, idx) => idx + 1).map((hrs) => (
                        <option key={hrs} value={hrs}>
                          {lang === "en"
                            ? hrs === 1
                              ? "Every 1 hour"
                              : `Every ${hrs} hours`
                            : hrs === 1
                            ? "كل ساعة"
                            : hrs === 2
                            ? "كل ساعتين"
                            : hrs <= 10
                            ? `كل ${hrs} ساعات`
                            : `كل ${hrs} ساعة`}
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="button"
                    onClick={handleTestSalawatAlert}
                    disabled={testingSalawat}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#14532D]/40 bg-[#14532D]/10 text-[#14532D] dark:border-[#34D399]/40 dark:bg-[#10B981]/15 dark:text-[#6EE7B7] hover:bg-[#14532D]/15 transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>
                      {testingSalawat
                        ? t("جاري تشغيل الذكر...", "Playing...")
                        : t("تشغيل وتجربة الصوت الآن", "Test Salawat Audio")}
                    </span>
                  </button>
                </div>

                <p className="text-[10px] text-[#78716C] dark:text-[#A8A29E] leading-relaxed">
                  {salawatEnabled
                    ? t(
                        `سيعمل تنبيه "اللهم صلِّ وسلم وبارك على نبينا محمد" بالصوت والإشعار تلقائياً كل ${
                          salawatIntervalHours === 1
                            ? "ساعة"
                            : salawatIntervalHours === 2
                            ? "ساعتين"
                            : salawatIntervalHours <= 10
                            ? `${salawatIntervalHours} ساعات`
                            : `${salawatIntervalHours} ساعة`
                        }.`,
                        `Plays voice & notification "O Allah, send peace and blessings upon our Prophet Muhammad" every ${salawatIntervalHours} hour(s).`
                      )
                    : t(
                        "التنبيه متوقف حالياً؛ اضغط على زر التشغيل أعلاه لتفعيله بالتكرار المختار.",
                        "Salawat reminder is currently off; tap Enable above to start periodic reminders."
                      )}
                </p>
              </div>

              {/* Card 3: إعدادات المدينة والحساب الفلكي */}
              <div className="md:col-span-2 p-3 sm:p-3.5 rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#1A201D] space-y-3 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E5DEC9]/70 dark:border-[#242C29]">
                  <div className="flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-[#14532D] dark:text-[#34D399]" />
                    <span className="text-xs sm:text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                      {t("إعدادات المدينة والحساب الفلكي", "Location & Calculation Settings")}
                    </span>
                  </div>
                  {isApproxNetworkLocation && (
                    <span className="text-[10px] font-medium text-[#855E2A] dark:text-[#FBBF24]">
                      {t(
                        "تم تقدير الموقع عبر الشبكة — اختر مدينتك أدناه لدقة تامة",
                        "Estimated via network — pick your city below for full precision"
                      )}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs items-end">
                  <label className="flex flex-col gap-1 text-[#57534E] dark:text-[#A8A29E]">
                    <span className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                      {t("المدينة:", "City:")}
                    </span>
                    <select
                      value={customCoords ? "custom" : selectedCity.id}
                      onChange={(e) => {
                        const found = CITIES.find((c) => c.id === e.target.value);
                        if (found) onSelectCity(found);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#131715] text-xs font-medium text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D]"
                    >
                      {customCoords && <option value="custom">{customCoords.label}</option>}
                      {CITIES.map((city) => (
                        <option key={city.id} value={city.id}>
                          {lang === "en"
                            ? `${city.nameEn} — ${city.countryEn}`
                            : `${city.nameAr} — ${city.countryAr}`}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div ref={placeSearchWrapperRef} className="relative flex flex-col gap-1">
                    <span className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                      {t("بحث عن مدينة أو حي:", "Search City or District:")}
                    </span>
                    <div className="relative">
                      <Search
                        className={`w-3.5 h-3.5 text-[#78716C] absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                          lang === "en" ? "left-2.5" : "right-2.5"
                        }`}
                      />
                      <input
                        type="text"
                        value={placeQuery}
                        onFocus={() => {
                          if (placeResults.length > 0) setPlaceDropdownOpen(true);
                        }}
                        onChange={(e) => {
                          setPlaceQuery(e.target.value);
                          if (e.target.value.trim().length >= 2) setPlaceDropdownOpen(true);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setPlaceDropdownOpen(false);
                        }}
                        placeholder={t("ابحث عن مدينتك أو حيّك...", "Search city or district...")}
                        aria-label={t("بحث عن مدينة أو حي", "Search city or district")}
                        className={`w-full py-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#131715] text-xs text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D] dark:focus:border-[#34D399] ${
                          lang === "en" ? "pl-8 pr-7" : "pr-8 pl-7"
                        }`}
                      />
                      {(placeSearching || placeQuery) && (
                        <button
                          type="button"
                          onClick={() => {
                            setPlaceQuery("");
                            setPlaceResults([]);
                            setPlaceDropdownOpen(false);
                          }}
                          aria-label={t("مسح البحث", "Clear search")}
                          className={`absolute top-1/2 -translate-y-1/2 text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F2EFE9] cursor-pointer ${
                            lang === "en" ? "right-2" : "left-2"
                          }`}
                        >
                          {placeSearching ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <X className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>

                    {placeDropdownOpen && placeQuery.trim().length >= 2 && (
                      <div className="absolute z-40 top-full mt-1 inset-x-0 rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] shadow-lg max-h-64 overflow-y-auto divide-y divide-[#E5DEC9]/60 dark:divide-[#242C29]">
                        {placeSearching && placeResults.length === 0 ? (
                          <div className="px-3 py-2.5 text-xs text-[#78716C] dark:text-[#A8A29E]">
                            {t("جاري البحث عن الموقع...", "Searching locations...")}
                          </div>
                        ) : placeResults.length === 0 ? (
                          <div className="px-3 py-2.5 text-xs text-[#78716C] dark:text-[#A8A29E]">
                            {t("لم يتم العثور على نتائج مطابقة.", "No matching places found.")}
                          </div>
                        ) : (
                          placeResults.map((place) => (
                            <button
                              key={place.id}
                              type="button"
                              onClick={() => handlePickSearchPlace(place)}
                              className="w-full text-start px-3 py-2 hover:bg-[#F3EFE6] dark:hover:bg-[#1E2522] transition-colors cursor-pointer"
                            >
                              <div className="text-xs font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                                {place.label}
                              </div>
                              {place.subtitle && (
                                <div className="text-[10px] text-[#78716C] dark:text-[#A8A29E] truncate mt-0.5">
                                  {place.subtitle}
                                </div>
                              )}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  <label className="flex flex-col gap-1 text-[#57534E] dark:text-[#A8A29E]">
                    <span className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                      {t("طريقة الحساب:", "Method:")}
                    </span>
                    <select
                      value={methodId}
                      onChange={(e) => onChangeMethod(e.target.value as CalculationMethodId)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#131715] text-xs font-medium text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D]"
                    >
                      {CALCULATION_METHODS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {lang === "en" ? m.nameEn : m.nameAr}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span className="text-xs font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                    {t("المذهب الفقهي (صلاة العصر):", "Asr Calculation (Madhab):")}
                  </span>
                  <div className="flex flex-wrap items-center p-1 rounded-lg bg-[#F3EFE6] dark:bg-[#131715] border border-[#E5DEC9] dark:border-[#242C29] max-w-full">
                    <button
                      type="button"
                      onClick={() => onChangeMadhab("Shafi")}
                      className={`px-2.5 sm:px-3 py-1 text-xs rounded-md transition-colors cursor-pointer ${
                        madhabId === "Shafi"
                          ? "bg-white dark:bg-[#1A201D] text-[#14532D] dark:text-[#6EE7B7] font-semibold shadow-xs"
                          : "text-[#57534E] dark:text-[#A8A29E]"
                      }`}
                    >
                      {t("الجمهور (الشافعي/المالكي/الحنبلي)", "Standard (Shafi'i/Maliki/Hanbali)")}
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeMadhab("Hanafi")}
                      className={`px-2.5 sm:px-3 py-1 text-xs rounded-md transition-colors cursor-pointer ${
                        madhabId === "Hanafi"
                          ? "bg-white dark:bg-[#1A201D] text-[#14532D] dark:text-[#6EE7B7] font-semibold shadow-xs"
                          : "text-[#57534E] dark:text-[#A8A29E]"
                      }`}
                    >
                      {t("المذهب الحنفي", "Hanafi")}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Astronomical & Calculation method footer inside the card */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 pt-2.5 border-t border-[#E5DEC9]/70 dark:border-[#242C29] text-xs sm:text-sm text-[#57534E] dark:text-[#A8A29E]">
            <div className="flex items-center gap-1.5">
              <Compass className="w-4 h-4 text-[#855E2A] dark:text-[#D4AF37]" />
              <span>
                {t("اتجاه القبلة:", "Qibla:")}{" "}
                <strong className="text-[#1C1917] dark:text-[#F2EFE9] tabular-nums font-bold">
                  {Math.round(schedule.qiblaAngle)}°
                </strong>
              </span>
            </div>
            <span>
              {t("منتصف الليل:", "Midnight:")}{" "}
              <strong className="text-[#1C1917] dark:text-[#F2EFE9] tabular-nums font-bold">
                {formatTimeLocalized(schedule.middleOfTheNight, lang)}
              </strong>
            </span>
            <span>
              {t("الثلث الأخير:", "Last Third:")}{" "}
              <strong className="text-[#1C1917] dark:text-[#F2EFE9] tabular-nums font-bold">
                {formatTimeLocalized(schedule.lastThirdOfTheNight, lang)}
              </strong>
            </span>
            <span className="hidden sm:inline">
              {t("طريقة الحساب:", "Method:")}{" "}
              <strong className="text-[#1C1917] dark:text-[#F2EFE9] font-bold">
                {lang === "en" ? currentMethod?.nameEn : currentMethod?.nameAr}
              </strong>
            </span>
          </div>
        </div>
      </section>

      {geoError && (
        <div className="p-3.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-sm font-medium">
          {geoError}
        </div>
      )}

      {/* Resume Reading Section */}
      <section className="w-full">
        <div className="rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs sm:text-sm font-bold text-[#855E2A] dark:text-[#D4AF37]">
              {t("آخر موضع للقراءة", "Last Reading Position")}
            </p>
            <h3 className="text-lg sm:text-xl font-extrabold font-serif-ar text-[#1C1917] dark:text-[#F2EFE9] mt-0.5">
              {lang === "en" ? lastSurahMeta.englishName : lastSurahMeta.name} ·{" "}
              {t("الآية", "Ayah")} {lastRead.ayahNumber}
            </h3>
            <p className="text-xs sm:text-sm font-medium text-[#57534E] dark:text-[#A8A29E] mt-1">
              {t("الجزء", "Juz")} {lastSurahMeta.juzStart}
              {mushafPage ? ` · ${t("صفحة", "Page")} ${mushafPage}` : ""} ·{" "}
              {t("المحفوظات:", "Bookmarks:")} {bookmarks.length}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => onOpenSurah(lastRead.surahNumber, lastRead.ayahNumber, mushafPage)}
              className="px-4 py-2.5 text-xs sm:text-sm font-bold rounded-xl bg-[#14532D] text-[#FBF9F5] hover:bg-[#166534] dark:bg-[#10B981] dark:text-[#052E16] cursor-pointer"
            >
              {t("فتح في المصحف", "Open in Mushaf")}
            </button>
            <button
              type="button"
              onClick={() => onNavigate("qibla_adhkar")}
              className="px-4 py-2.5 text-xs sm:text-sm font-bold rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] text-[#1C1917] dark:text-[#F2EFE9] hover:bg-[#F3EFE6] dark:hover:bg-[#1E2522] cursor-pointer"
            >
              {t("الأذكار والقبلة", "Qibla & Adhkar")}
            </button>
          </div>
        </div>

        {bookmarks.length > 0 && (
          <div className="mt-4 p-4 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18]">
            <p className="text-xs sm:text-sm font-bold text-[#57534E] dark:text-[#A8A29E] mb-2">
              {t("علامات مرجعية محفوظة", "Saved Bookmarks")}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {bookmarks.slice(0, 4).map((b) => {
                const sMeta = SURAHS_META.find((s) => s.number === b.surahNumber);
                const isHifz = b.category === "hifz";
                return (
                  <button
                    key={`${b.category ?? "reading"}-${b.surahNumber}-${b.ayahNumberInSurah}`}
                    type="button"
                    onClick={() => onOpenSurah(b.surahNumber, b.ayahNumberInSurah, b.pageNumber)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md border border-[#E5DEC9] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#1B221F] text-[#1C1917] dark:text-[#F2EFE9] hover:border-[#14532D] cursor-pointer"
                  >
                    <span
                      className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${
                        isHifz
                          ? "bg-[#855E2A]/15 text-[#855E2A] dark:text-[#FBBF24]"
                          : "bg-[#14532D]/12 text-[#14532D] dark:text-[#6EE7B7]"
                      }`}
                    >
                      {isHifz ? t("حفظ", "Hifz") : t("قراءة", "Read")}
                    </span>
                    <span>
                      {lang === "en" && sMeta ? sMeta.englishName : b.surahName} ·{" "}
                      {t("آية", "Ayah")} {b.ayahNumberInSurah}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
