import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  BookOpen,
  CheckCircle2,
  Compass,
  Download,
  Eye,
  EyeOff,
  Home,
  Image as ImageIcon,
  Loader2,
  MessageSquareText,
  Mic,
  Pause,
  Play,
  Repeat,
  Search,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from "lucide-react";
import { QARI_LIST } from "../data/citiesAndAdhkar";
import {
  JUZ_NAMES_AR,
  JUZ_NAMES_EN,
  JUZ_START_PAGES,
  OFFLINE_FALLBACK_SURAHS,
  SURAHS_META,
  SURAH_START_PAGES,
} from "../data/surahs";
import type {
  AppSection,
  AyahItem,
  AyahSearchResult,
  BookmarkEntry,
  MushafPageAyah,
  MushafPageData,
  SurahData,
  TafsirId,
} from "../types/islamic";
import { postGeminiEndpoint } from "../utils/aiClient";
import { normalizeArabicForSearch } from "../utils/arabicSearch";
import {
  primeTtsAudioPlayback,
  requestAndPlayGeminiTts,
  stopActiveTts,
} from "../utils/audioEngine";
import { useLanguage } from "../utils/i18n";
import {
  clearOfflineEnglishQuran,
  clearOfflineMushaf,
  clearQariAudio,
  downloadAudioBatch,
  downloadEnglishQuranOffline,
  downloadFullMushafOffline,
  fetchMushafPageOnline,
  fetchSurahOnline,
  fetchWaseetTafsirPageOnline,
  fetchWaseetTafsirSurahOnline,
  getAllQuranGlobalAyahNumbers,
  getAyahAudioDirectUrl,
  getJuzGlobalAyahNumbers,
  getOfflineEnglishPage,
  getOfflineEnglishPagesCount,
  getOfflinePage,
  getOfflinePagesCount,
  getOfflineSurah,
  getQariCachedAyahSet,
  getSurahGlobalAyahNumbers,
  resolvePlayableAyahAudio,
  saveOfflinePage,
  searchAyahOffline,
  searchAyahOnline,
  searchEnglishAyahOffline,
} from "../utils/offlineQuran";
import { startAudioRecording, type ActiveAudioRecorder } from "../utils/voiceRecorder";
import { setNativeImmersiveFullscreen } from "../utils/widgetBridge";
import { MushafBookPage, toArabicDigits } from "./MushafBookPage";

interface MushafViewProps {
  selectedSurahNumber: number;
  initialAyahNumber?: number;
  currentPage?: number;
  onPageChange?: (page: number) => void;
  onSelectSurah: (surahNumber: number, ayahNumber?: number) => void;
  onNavigateSection?: (section: AppSection) => void;
  bookmarks: BookmarkEntry[];
  onToggleBookmark: (entry: BookmarkEntry) => void;
  onUpdateLastRead: (surahNumber: number, ayahNumber: number) => void;
  onAskScholarAboutAyah: (contextText: string) => void;
  onCreateArtFromAyah: (ayahText: string, surahName: string, ayahNum: number) => void;
}

type DrawerTab = "index" | "bookmarks" | "search" | "offline";
type SemanticSearchResult = AyahSearchResult & { reason: string };

const clientPageCache = new Map<number, MushafPageData>();

export const MushafView: React.FC<MushafViewProps> = ({
  selectedSurahNumber,
  initialAyahNumber,
  currentPage: controlledPage,
  onPageChange,
  onSelectSurah,
  onNavigateSection,
  bookmarks,
  onToggleBookmark,
  onUpdateLastRead,
  onAskScholarAboutAyah,
  onCreateArtFromAyah,
}) => {
  const { lang, t } = useLanguage();
  const fmtNum = useCallback(
    (num: number) => (lang === "en" ? String(num) : toArabicDigits(num)),
    [lang]
  );

  const [viewMode, setViewMode] = useState<"mushaf" | "study">("mushaf");
  const [expandedWriting, setExpandedWriting] = useState(false);
  const [readingScript, setReadingScript] = useState<"ar" | "en">(() => {
    try {
      const saved = localStorage.getItem("noor_mushaf_script");
      if (saved === "en" || saved === "ar") return saved;
    } catch {
      // ignore storage errors
    }
    return lang === "en" ? "en" : "ar";
  });

  const handleToggleReadingScript = useCallback(() => {
    setReadingScript((prev) => {
      const next = prev === "ar" ? "en" : "ar";
      try {
        localStorage.setItem("noor_mushaf_script", next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const [controlsDrawerOpen, setControlsDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("index");

  const [internalPage, setInternalPage] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("noor_last_page"));
      if (saved >= 1 && saved <= 604) return saved;
    } catch {
      // ignore storage errors
    }
    return SURAH_START_PAGES[selectedSurahNumber] ?? 1;
  });

  const currentPage = controlledPage ?? internalPage;
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;
  const onUpdateLastReadRef = useRef(onUpdateLastRead);
  onUpdateLastReadRef.current = onUpdateLastRead;

  const setCurrentPage = useCallback(
    (updater: number | ((prev: number) => number)) => {
      const next =
        typeof updater === "function" ? updater(currentPageRef.current) : updater;
      if (controlledPage === undefined) {
        setInternalPage(next);
      }
      onPageChangeRef.current?.(next);
    },
    [controlledPage]
  );

  const [flipDirection, setFlipDirection] = useState<"next" | "prev">("next");
  const [pageData, setPageData] = useState<MushafPageData | null>(null);
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageInput, setPageInput] = useState(String(currentPage));
  const [highlightedGlobalAyah, setHighlightedGlobalAyah] = useState<number | null>(null);

  // Study mode Surah state
  const [surahData, setSurahData] = useState<SurahData | null>(null);
  const [surahLoading, setSurahLoading] = useState(false);
  const [surahError, setSurahError] = useState<string | null>(null);

  const [surahSearch, setSurahSearch] = useState("");
  const [revelationFilter, setRevelationFilter] = useState<"all" | "Meccan" | "Medinan">("all");
  const [fontScaleOffset, setFontScaleOffset] = useState(0);
  const [studyFontSize, setStudyFontSize] = useState(28);
  const [showTranslation, setShowTranslation] = useState(() => lang === "en");
  const [tafsirEdition, setTafsirEdition] = useState<TafsirId>(() => {
    try {
      const saved = localStorage.getItem("noor_tafsir_edition");
      return saved === "waseet" ? "waseet" : "muyassar";
    } catch {
      return "muyassar";
    }
  });
  const [waseetLoading, setWaseetLoading] = useState(false);
  const [hifzMode, setHifzMode] = useState(false);
  const [revealedAyahs, setRevealedAyahs] = useState<Record<number, boolean>>({});

  useEffect(() => {
    try {
      localStorage.setItem("noor_tafsir_edition", tafsirEdition);
    } catch {
      // ignore
    }
  }, [tafsirEdition]);

  useEffect(() => {
    if (lang === "en") {
      setShowTranslation(true);
    }
  }, [lang]);

  // Ayah Search state
  const [searchMode, setSearchMode] = useState<"text" | "semantic">("text");
  const [ayahQuery, setAyahQuery] = useState("");
  const [ayahResults, setAyahResults] = useState<AyahSearchResult[]>([]);
  const [ayahTotalMatches, setAyahTotalMatches] = useState(0);
  const [ayahSearching, setAyahSearching] = useState(false);
  const [ayahSearchError, setAyahSearchError] = useState<string | null>(null);
  const [semanticQuery, setSemanticQuery] = useState("");
  const [semanticResults, setSemanticResults] = useState<SemanticSearchResult[]>([]);
  const [semanticSearching, setSemanticSearching] = useState(false);
  const [semanticError, setSemanticError] = useState<string | null>(null);
  const ayahSearchInputRef = useRef<HTMLInputElement | null>(null);

  // Offline Download Manager state
  const [offlinePagesCount, setOfflinePagesCount] = useState(0);
  const [offlineEnPagesCount, setOfflineEnPagesCount] = useState(0);
  const [mushafDownloadProgress, setMushafDownloadProgress] = useState<{
    active: boolean;
    percent: number;
    label: string;
    error: string | null;
  }>({ active: false, percent: 0, label: "", error: null });
  const [enDownloadProgress, setEnDownloadProgress] = useState<{
    active: boolean;
    percent: number;
    label: string;
    error: string | null;
  }>({ active: false, percent: 0, label: "", error: null });

  // Qari recitation audio state
  const [qariId, setQariId] = useState(QARI_LIST[0].id);
  const [playingGlobalAyah, setPlayingGlobalAyah] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [repeatAyah, setRepeatAyah] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);

  // Offline Qari Audio Download state
  const [qariCachedSet, setQariCachedSet] = useState<Set<number>>(new Set());
  const [audioDownloadState, setAudioDownloadState] = useState<{
    active: boolean;
    label: string;
    completed: number;
    total: number;
    failed: number;
    error: string | null;
  }>({ active: false, label: "", completed: 0, total: 0, failed: 0, error: null });
  const audioAbortRef = useRef<AbortController | null>(null);

  // Gemini TTS tafsir audio state
  const [ttsActiveAyahNum, setTtsActiveAyahNum] = useState<number | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);

  // AI Voice Recitation Check state
  const [recordingAyahNum, setRecordingAyahNum] = useState<number | null>(null);
  const [transcribingAyahNum, setTranscribingAyahNum] = useState<number | null>(null);
  const [recitationError, setRecitationError] = useState<string | null>(null);
  const [recitationFeedback, setRecitationFeedback] = useState<
    Record<number, { transcript: string; score: number; matched: boolean }>
  >({});
  const recorderRef = useRef<ActiveAudioRecorder | null>(null);

  // Online/offline tracker
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Fullscreen state tracking for immersive Mushaf reading (Web + Capacitor Android)
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => {
    if (typeof document === "undefined") return false;
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    return Boolean(document.fullscreenElement ?? doc.webkitFullscreenElement);
  });
  const attemptedAutoFullscreenRef = useRef(false);
  const hadBrowserFullscreenRef = useRef(false);

  const applySystemFullscreen = useCallback((enable: boolean) => {
    void setNativeImmersiveFullscreen(enable);
    if (typeof document === "undefined") return;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const active = Boolean(document.fullscreenElement ?? doc.webkitFullscreenElement);
    try {
      if (enable && !active) {
        const el = document.documentElement as HTMLElement & {
          webkitRequestFullscreen?: () => Promise<void> | void;
        };
        if (typeof el.requestFullscreen === "function") {
          void Promise.resolve(el.requestFullscreen({ navigationUI: "hide" })).catch(() => {});
        } else if (typeof el.webkitRequestFullscreen === "function") {
          void Promise.resolve(el.webkitRequestFullscreen()).catch(() => {});
        }
      } else if (!enable && active) {
        if (typeof document.exitFullscreen === "function") {
          void Promise.resolve(document.exitFullscreen()).catch(() => {});
        } else if (typeof doc.webkitExitFullscreen === "function") {
          void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
        }
      }
    } catch {
      // Ignore if browser Fullscreen API is unavailable
    }
  }, []);

  useEffect(() => {
    const syncFullscreen = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const browserFs = Boolean(document.fullscreenElement ?? doc.webkitFullscreenElement);
      if (browserFs) {
        hadBrowserFullscreenRef.current = true;
        setIsFullscreen(true);
      } else if (hadBrowserFullscreenRef.current) {
        hadBrowserFullscreenRef.current = false;
        setIsFullscreen(false);
        setExpandedWriting(false);
      }
    };
    document.addEventListener("fullscreenchange", syncFullscreen);
    document.addEventListener("webkitfullscreenchange", syncFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreen);
      document.removeEventListener("webkitfullscreenchange", syncFullscreen);
      void setNativeImmersiveFullscreen(false);
    };
  }, []);

  const ensureFullscreenOnce = useCallback(() => {
    if (attemptedAutoFullscreenRef.current || typeof document === "undefined") return;
    attemptedAutoFullscreenRef.current = true;
    const isLandscapePhone =
      typeof window !== "undefined" &&
      window.innerWidth > window.innerHeight &&
      Math.min(window.innerWidth, window.innerHeight) < 560;
    if (isLandscapePhone) {
      void setNativeImmersiveFullscreen(true);
    }
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    if (document.fullscreenElement ?? doc.webkitFullscreenElement) return;
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    try {
      if (typeof el.requestFullscreen === "function") {
        void Promise.resolve(el.requestFullscreen({ navigationUI: "hide" })).catch(() => {});
      } else if (typeof el.webkitRequestFullscreen === "function") {
        void Promise.resolve(el.webkitRequestFullscreen()).catch(() => {});
      }
    } catch {
      // Ignore if fullscreen is unavailable
    }
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    attemptedAutoFullscreenRef.current = true;
    const next = !(isFullscreen || expandedWriting);
    setIsFullscreen(next);
    setExpandedWriting(next);
    applySystemFullscreen(next);
  }, [isFullscreen, expandedWriting, applySystemFullscreen]);

  // Keep screen awake while reading in the Mushaf
  useEffect(() => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator) || !navigator.wakeLock) {
      return;
    }

    let cancelled = false;
    let requesting = false;
    let sentinel: WakeLockSentinel | null = null;

    const acquireWakeLock = async () => {
      if (cancelled || requesting) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (sentinel && !sentinel.released) return;

      requesting = true;
      try {
        const nextSentinel = await navigator.wakeLock.request("screen");
        if (cancelled) {
          void nextSentinel.release().catch(() => {});
          return;
        }
        sentinel = nextSentinel;
        nextSentinel.addEventListener(
          "release",
          () => {
            if (sentinel === nextSentinel) {
              sentinel = null;
            }
          },
          { once: true }
        );
      } catch {
        // Ignore if battery saver / OS policy / unsupported context blocks wake lock
      } finally {
        requesting = false;
      }
    };

    const handleVisibilityOrFocus = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void acquireWakeLock();
      }
    };

    void acquireWakeLock();
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    window.addEventListener("pageshow", handleVisibilityOrFocus);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      window.removeEventListener("pageshow", handleVisibilityOrFocus);
      if (sentinel && !sentinel.released) {
        void sentinel.release().catch(() => {});
      }
      sentinel = null;
    };
  }, []);

  const refreshOfflineCounts = useCallback(async () => {
    const [pagesCnt, enPagesCnt, cachedAudio] = await Promise.all([
      getOfflinePagesCount(),
      getOfflineEnglishPagesCount(),
      getQariCachedAyahSet(qariId),
    ]);
    setOfflinePagesCount(pagesCnt);
    setOfflineEnPagesCount(enPagesCnt);
    setQariCachedSet(cachedAudio);
  }, [qariId]);

  useEffect(() => {
    refreshOfflineCounts();
  }, [refreshOfflineCounts]);

  useEffect(() => {
    setPageInput(String(currentPage));
    try {
      localStorage.setItem("noor_last_page", String(currentPage));
    } catch {
      // ignore storage restrictions
    }
  }, [currentPage]);

  useEffect(() => {
    if (controlsDrawerOpen && drawerTab === "search") {
      const id = window.setTimeout(() => ayahSearchInputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [controlsDrawerOpen, drawerTab]);

  const loadMushafPage = useCallback(
    async (pageNum: number) => {
      setPageError(null);

      if (clientPageCache.has(pageNum)) {
        let cached = clientPageCache.get(pageNum)!;
        if (cached.ayahs.some((a) => !a.translation)) {
          const enPage = await getOfflineEnglishPage(pageNum);
          if (enPage && enPage.ayahs.length > 0) {
            const enMap = new Map(enPage.ayahs.map((ea) => [ea.number, ea]));
            cached = {
              ...cached,
              ayahs: cached.ayahs.map((a) => ({
                ...a,
                translation: a.translation || enMap.get(a.number)?.translation || "",
                surahEnglishName:
                  a.surahEnglishName ||
                  enMap.get(a.number)?.surahEnglishName ||
                  SURAHS_META.find((s) => s.number === a.surahNumber)?.englishName,
              })),
            };
            clientPageCache.set(pageNum, cached);
          }
        }
        setPageData(cached);
        setPageLoading(false);
        if (cached.ayahs[0]) {
          onUpdateLastReadRef.current(cached.ayahs[0].surahNumber, cached.ayahs[0].numberInSurah);
        }
      } else {
        setPageLoading(true);
        // 1. Check IndexedDB offline storage first for instant load & full offline capability
        const offlinePage = await getOfflinePage(pageNum);
        if (offlinePage && offlinePage.ayahs.length > 0) {
          clientPageCache.set(pageNum, offlinePage);
          setPageData(offlinePage);
          setPageLoading(false);
          onUpdateLastReadRef.current(
            offlinePage.ayahs[0].surahNumber,
            offlinePage.ayahs[0].numberInSurah
          );
        } else {
          // 2. Fallback to network and store in IndexedDB, or standalone offline English Quran
          try {
            if (typeof navigator !== "undefined" && !navigator.onLine) {
              throw new Error("offline");
            }
            const data = await fetchMushafPageOnline(pageNum);
            clientPageCache.set(pageNum, data);
            void saveOfflinePage(data);
            setPageData(data);
            setPageLoading(false);
            if (data.ayahs[0]) {
              onUpdateLastReadRef.current(data.ayahs[0].surahNumber, data.ayahs[0].numberInSurah);
            }
          } catch (err) {
            const bundledFallback = (() => {
              const ayahs: MushafPageAyah[] = [];
              for (const surah of Object.values(OFFLINE_FALLBACK_SURAHS)) {
                for (const a of surah.ayahs) {
                  if (a.page === pageNum) {
                    ayahs.push({
                      ...a,
                      surahNumber: surah.number,
                      surahName: surah.name,
                      surahEnglishName: surah.englishName,
                      surahRevelationType: surah.revelationType,
                    });
                  }
                }
              }
              return ayahs.length > 0 ? { pageNumber: pageNum, ayahs } : null;
            })();

            if (bundledFallback) {
              clientPageCache.set(pageNum, bundledFallback);
              setPageData(bundledFallback);
              setPageLoading(false);
              onUpdateLastReadRef.current(
                bundledFallback.ayahs[0].surahNumber,
                bundledFallback.ayahs[0].numberInSurah
              );
            } else {
              const enOnly = await getOfflineEnglishPage(pageNum);
              if (enOnly && enOnly.ayahs.length > 0) {
                const constructed: MushafPageData = {
                  pageNumber: enOnly.pageNumber,
                  ayahs: enOnly.ayahs.map((ea) => ({
                    number: ea.number,
                    numberInSurah: ea.numberInSurah,
                    surahNumber: ea.surahNumber,
                    surahName: ea.surahName,
                    surahEnglishName: ea.surahEnglishName,
                    surahRevelationType:
                      SURAHS_META.find((s) => s.number === ea.surahNumber)?.revelationType ??
                      "Meccan",
                    juz: ea.juz,
                    page: ea.page,
                    hizbQuarter: 1,
                    sajda: false,
                    text: "",
                    tafsir: "",
                    translation: ea.translation,
                  })),
                };
                clientPageCache.set(pageNum, constructed);
                setPageData(constructed);
                setPageLoading(false);
                onUpdateLastReadRef.current(
                  constructed.ayahs[0].surahNumber,
                  constructed.ayahs[0].numberInSurah
                );
              } else {
                setPageError(
                  !navigator.onLine
                    ? t(
                        "أنت غير متصل بالإنترنت وهذه الصفحة غير محفوظة بعد. يمكنك تحميل المصحف كاملاً من تبويب «بدون نت».",
                        "You are offline and this page is not saved yet. Download the Mushaf or English Quran from the Offline tab."
                      )
                    : err instanceof Error
                    ? err.message
                    : t("تعذر جلب صفحة المصحف.", "Failed to load Mushaf page.")
                );
                setPageLoading(false);
              }
            }
          }
        }
      }

      // Silently warm adjacent pages into memory & IndexedDB when online
      if (typeof navigator === "undefined" || navigator.onLine) {
        for (const adj of [pageNum + 1, pageNum - 1]) {
          if (adj >= 1 && adj <= 604 && !clientPageCache.has(adj)) {
            getOfflinePage(adj).then((off) => {
              if (off && off.ayahs.length > 0) {
                clientPageCache.set(adj, off);
                return;
              }
              fetchMushafPageOnline(adj)
                .then((d) => {
                  clientPageCache.set(adj, d);
                  void saveOfflinePage(d);
                })
                .catch(() => {});
            });
          }
        }
      }
    },
    [t]
  );

  useEffect(() => {
    if (viewMode === "mushaf") {
      loadMushafPage(currentPage);
    }
  }, [currentPage, viewMode, loadMushafPage]);

  useEffect(() => {
    if (viewMode !== "study") return;
    let cancelled = false;
    setSurahLoading(true);
    setSurahError(null);
    setRevealedAyahs({});

    const loadOfflineEnglishSurahFallback = async (surahNumber: number): Promise<SurahData | null> => {
      const meta = SURAHS_META.find((s) => s.number === surahNumber);
      if (!meta) return null;
      const startPage = SURAH_START_PAGES[surahNumber] ?? 1;
      const nextStartPage = SURAH_START_PAGES[surahNumber + 1] ?? 605;
      const maxPage = Math.min(604, nextStartPage);
      const items: AyahItem[] = [];
      for (let p = startPage; p <= maxPage; p++) {
        const ep = await getOfflineEnglishPage(p);
        if (!ep) continue;
        for (const a of ep.ayahs) {
          if (a.surahNumber === surahNumber) {
            items.push({
              number: a.number,
              numberInSurah: a.numberInSurah,
              juz: a.juz,
              page: a.page,
              hizbQuarter: 1,
              sajda: false,
              text: "",
              tafsir: "",
              translation: a.translation,
            });
          }
        }
      }
      if (items.length === 0) return null;
      items.sort((a, b) => a.numberInSurah - b.numberInSurah);
      return {
        number: meta.number,
        name: meta.name,
        englishName: meta.englishName,
        revelationType: meta.revelationType,
        numberOfAyahs: meta.ayahsCount,
        ayahs: items,
      };
    };

    const loadSurah = async () => {
      // Try offline first when disconnected
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        const offlineSurah =
          (await getOfflineSurah(selectedSurahNumber)) ??
          (await loadOfflineEnglishSurahFallback(selectedSurahNumber));
        if (offlineSurah) {
          if (!cancelled) {
            setSurahData(offlineSurah);
            setSurahLoading(false);
            onUpdateLastReadRef.current(selectedSurahNumber, initialAyahNumber ?? 1);
          }
          return;
        }
      }

      try {
        const data = await fetchSurahOnline(selectedSurahNumber);
        if (!cancelled) {
          setSurahData(data);
          setSurahLoading(false);
          onUpdateLastReadRef.current(selectedSurahNumber, initialAyahNumber ?? 1);
        }
      } catch (err) {
        const offlineSurah =
          (await getOfflineSurah(selectedSurahNumber)) ??
          (await loadOfflineEnglishSurahFallback(selectedSurahNumber));
        if (offlineSurah) {
          if (!cancelled) {
            setSurahData(offlineSurah);
            setSurahLoading(false);
            onUpdateLastReadRef.current(selectedSurahNumber, initialAyahNumber ?? 1);
          }
          return;
        }
        const fallback = OFFLINE_FALLBACK_SURAHS[selectedSurahNumber];
        if (!cancelled) {
          if (fallback) {
            setSurahData(fallback);
            setSurahLoading(false);
          } else {
            setSurahError(
              err instanceof Error
                ? err.message
                : t("تعذر جلب السورة.", "Failed to load Surah.")
            );
            setSurahLoading(false);
          }
        }
      }
    };

    void loadSurah();

    return () => {
      cancelled = true;
    };
  }, [selectedSurahNumber, viewMode, initialAyahNumber, t]);

  // Hydrate Tafsir Al-Wasit (Tantawi) on-demand if pageData was loaded from older offline cache
  useEffect(() => {
    if (tafsirEdition !== "waseet" || viewMode !== "mushaf" || !pageData) return;
    if (pageData.ayahs.length === 0) return;
    const needsWaseet = pageData.ayahs.some((a) => !a.tafsirWaseet);
    if (!needsWaseet) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    let cancelled = false;
    setWaseetLoading(true);
    fetchWaseetTafsirPageOnline(pageData.pageNumber)
      .then((map) => {
        if (cancelled || !map) return;
        setPageData((prev) => {
          if (!prev || prev.pageNumber !== pageData.pageNumber) return prev;
          const updated: MushafPageData = {
            ...prev,
            ayahs: prev.ayahs.map((a) => ({
              ...a,
              tafsirWaseet: a.tafsirWaseet || map[a.number] || "",
            })),
          };
          clientPageCache.set(updated.pageNumber, updated);
          void saveOfflinePage(updated);
          return updated;
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setWaseetLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tafsirEdition, viewMode, pageData]);

  // Hydrate Tafsir Al-Wasit (Tantawi) on-demand for Study mode if surahData was loaded from older cache
  useEffect(() => {
    if (tafsirEdition !== "waseet" || viewMode !== "study" || !surahData) return;
    if (surahData.ayahs.length === 0) return;
    const needsWaseet = surahData.ayahs.some((a) => !a.tafsirWaseet);
    if (!needsWaseet) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    let cancelled = false;
    setWaseetLoading(true);
    fetchWaseetTafsirSurahOnline(surahData.number)
      .then((map) => {
        if (cancelled || !map) return;
        setSurahData((prev) => {
          if (!prev || prev.number !== surahData.number) return prev;
          return {
            ...prev,
            ayahs: prev.ayahs.map((a) => ({
              ...a,
              tafsirWaseet: a.tafsirWaseet || map[a.number] || "",
            })),
          };
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setWaseetLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tafsirEdition, viewMode, surahData]);

  // Execute Ayah search (uses IndexedDB offline index when downloaded or offline, supports Arabic & English queries)
  useEffect(() => {
    const trimmed = ayahQuery.trim();
    if (!trimmed) {
      setAyahResults([]);
      setAyahTotalMatches(0);
      setAyahSearchError(null);
      setAyahSearching(false);
      return;
    }

    let cancelled = false;
    const isLatinQuery = /[a-zA-Z]/.test(trimmed);

    const timer = window.setTimeout(async () => {
      setAyahSearching(true);
      setAyahSearchError(null);

      try {
        const canSearchOfflineEn =
          offlineEnPagesCount >= 604 && (isLatinQuery || (readingScript === "en" && offlinePagesCount < 604));
        const canSearchOfflineAr = offlinePagesCount >= 604 && !isLatinQuery;

        if (canSearchOfflineEn || (!navigator.onLine && isLatinQuery) || (!navigator.onLine && offlineEnPagesCount > 0 && offlinePagesCount === 0)) {
          const localEn = await searchEnglishAyahOffline(trimmed, 40);
          if (cancelled) return;
          if (localEn.indexedPagesCount === 0 && !navigator.onLine) {
            setAyahSearchError(
              t(
                "البحث بالإنجليزية بدون نت يتطلب تحميل المصحف الإنجليزي أولاً من تبويب «بدون نت».",
                "Offline English search requires downloading the English Quran from the Offline tab first."
              )
            );
            setAyahResults([]);
            setAyahTotalMatches(0);
          } else {
            setAyahResults(localEn.results);
            setAyahTotalMatches(localEn.results.length);
          }
          setAyahSearching(false);
          return;
        }

        if (canSearchOfflineAr || !navigator.onLine) {
          const local = await searchAyahOffline(trimmed, 40);
          if (cancelled) return;
          if (local.indexedPagesCount === 0 && !navigator.onLine) {
            setAyahSearchError(
              t(
                "البحث بدون إنترنت يتطلب تحميل المصحف أولاً من تبويب «بدون نت».",
                "Offline search requires downloading the Quran first from the Offline tab."
              )
            );
            setAyahResults([]);
            setAyahTotalMatches(0);
          } else {
            setAyahResults(local.results);
            setAyahTotalMatches(local.results.length);
          }
          setAyahSearching(false);
          return;
        }

        const data = await searchAyahOnline(trimmed, 40);
        if (cancelled) return;
        setAyahResults(data.results ?? []);
        setAyahTotalMatches(data.totalMatches ?? data.results?.length ?? 0);
        setAyahSearching(false);
      } catch (err) {
        const local = isLatinQuery
          ? await searchEnglishAyahOffline(trimmed, 40)
          : await searchAyahOffline(trimmed, 40);
        if (cancelled) return;
        if (local.results.length > 0) {
          setAyahResults(local.results);
          setAyahTotalMatches(local.results.length);
        } else {
          setAyahSearchError(
            err instanceof Error
              ? err.message
              : t("تعذر تنفيذ البحث عن الآيات.", "Could not execute verse search.")
          );
        }
        setAyahSearching(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ayahQuery, offlinePagesCount, offlineEnPagesCount, readingScript, t]);

  const goToPage = useCallback(
    (targetPage: number, clearSearchHighlight = true) => {
      const clamped = Math.max(1, Math.min(604, targetPage));
      if (clearSearchHighlight) {
        setHighlightedGlobalAyah(null);
      }
      setFlipDirection(clamped >= currentPage ? "next" : "prev");
      setCurrentPage(clamped);
    },
    [currentPage, setCurrentPage]
  );

  const handleNextPage = useCallback(() => {
    if (currentPage < 604) {
      setHighlightedGlobalAyah(null);
      setFlipDirection("next");
      setCurrentPage(Math.min(604, currentPage + 1));
    }
  }, [currentPage, setCurrentPage]);

  const handlePrevPage = useCallback(() => {
    if (currentPage > 1) {
      setHighlightedGlobalAyah(null);
      setFlipDirection("prev");
      setCurrentPage(Math.max(1, currentPage - 1));
    }
  }, [currentPage, setCurrentPage]);

  const handleToggleExpandedWriting = useCallback(() => {
    attemptedAutoFullscreenRef.current = true;
    const next = !expandedWriting;
    setExpandedWriting(next);
    setIsFullscreen(next);
    applySystemFullscreen(next);
  }, [expandedWriting, applySystemFullscreen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "Escape") {
        if (controlsDrawerOpen) {
          setControlsDrawerOpen(false);
        } else if (expandedWriting) {
          handleToggleExpandedWriting();
        }
      } else if (viewMode === "mushaf") {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          handleNextPage();
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          handlePrevPage();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    controlsDrawerOpen,
    expandedWriting,
    viewMode,
    handleNextPage,
    handlePrevPage,
    handleToggleExpandedWriting,
  ]);

  const unlockRecitationAudioElement = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.currentSrc && !audio.getAttribute("src")) {
      audio.muted = true;
      audio.src = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
      audio
        .play()
        .then(() => {
          if (audio.src.startsWith("data:audio/wav")) {
            audio.pause();
            if (audio.readyState > 0) {
              audio.currentTime = 0;
            }
          }
          audio.muted = false;
        })
        .catch(() => {
          audio.muted = false;
        });
    } else {
      audio.muted = false;
    }
  };

  // Play Qari recitation using offline CacheStorage Blob URL when cached, or same-origin proxy online
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!isPlaying || playingGlobalAyah === null) {
      audio.pause();
      return;
    }

    let cancelled = false;
    setAudioError(null);

    resolvePlayableAyahAudio(qariId, playingGlobalAyah)
      .then(async ({ src, isObjectUrl }) => {
        if (cancelled || !audioRef.current) {
          if (isObjectUrl) URL.revokeObjectURL(src);
          return;
        }
        if (activeObjectUrlRef.current && activeObjectUrlRef.current !== src) {
          URL.revokeObjectURL(activeObjectUrlRef.current);
          activeObjectUrlRef.current = null;
        }
        if (isObjectUrl) {
          activeObjectUrlRef.current = src;
        }
        audioRef.current.muted = false;
        audioRef.current.volume = 1;
        if (audioRef.current.src !== src) {
          audioRef.current.src = src;
        }
        try {
          await audioRef.current.play();
        } catch (playErr) {
          const directUrl = getAyahAudioDirectUrl(qariId, playingGlobalAyah);
          if (!cancelled && audioRef.current && src !== directUrl) {
            if (isObjectUrl && activeObjectUrlRef.current === src) {
              URL.revokeObjectURL(src);
              activeObjectUrlRef.current = null;
            }
            audioRef.current.src = directUrl;
            await audioRef.current.play();
          } else {
            throw playErr;
          }
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setIsPlaying(false);
        setAudioError(
          err instanceof Error
            ? err.message
            : t(
                "تعذر تشغيل التلاوة. تأكد من الاتصال أو تحميل التلاوة للاستماع بدون نت.",
                "Could not play recitation. Check connection or download audio for offline use."
              )
        );
      });

    return () => {
      cancelled = true;
    };
  }, [isPlaying, playingGlobalAyah, qariId, t]);

  useEffect(() => {
    return () => {
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
    };
  }, []);

  const activeAyahList = useMemo(() => {
    if (viewMode === "mushaf") {
      return pageData?.ayahs ?? [];
    }
    return surahData?.ayahs ?? [];
  }, [viewMode, pageData, surahData]);

  const handleAudioEnded = () => {
    if (playingGlobalAyah === null) return;
    if (repeatAyah) {
      if (audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(() => setIsPlaying(false));
      }
      return;
    }
    const idx = activeAyahList.findIndex((a) => a.number === playingGlobalAyah);
    if (idx !== -1 && idx + 1 < activeAyahList.length) {
      setPlayingGlobalAyah(activeAyahList[idx + 1].number);
    } else if (viewMode === "mushaf" && currentPage < 604) {
      handleNextPage();
      setPlayingGlobalAyah(playingGlobalAyah + 1);
    } else {
      setIsPlaying(false);
      setPlayingGlobalAyah(null);
    }
  };

  const handleAudioError = () => {
    if (!isPlaying || playingGlobalAyah === null || !audioRef.current) return;
    const directUrl = getAyahAudioDirectUrl(qariId, playingGlobalAyah);
    if (audioRef.current.src !== directUrl) {
      audioRef.current.src = directUrl;
      audioRef.current.play().catch(() => {
        setIsPlaying(false);
        setAudioError(
          t(
            "تعذر تشغيل التلاوة. تأكد من الاتصال أو تحميل التلاوة للاستماع بدون نت.",
            "Could not play recitation. Check connection or download audio for offline use."
          )
        );
      });
      return;
    }
    setIsPlaying(false);
    setAudioError(
      t(
        "تعذر تشغيل التلاوة. تأكد من الاتصال أو تحميل التلاوة للاستماع بدون نت.",
        "Could not play recitation. Check connection or download audio for offline use."
      )
    );
  };

  const filteredSurahs = useMemo(() => {
    const q = surahSearch.trim().toLowerCase();
    return SURAHS_META.filter((s) => {
      if (revelationFilter !== "all" && s.revelationType !== revelationFilter) {
        return false;
      }
      if (!q) return true;
      const normalizedName = s.name.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "");
      return (
        normalizedName.includes(q) ||
        s.name.includes(q) ||
        s.englishName.toLowerCase().includes(q) ||
        String(s.number) === q
      );
    });
  }, [surahSearch, revelationFilter]);

  const isBookmarkedCategory = (
    surahNum: number,
    ayahNum: number,
    category: "reading" | "hifz"
  ) =>
    bookmarks.some(
      (b) =>
        b.surahNumber === surahNum &&
        b.ayahNumberInSurah === ayahNum &&
        (b.category ?? "reading") === category
    );

  const hifzBookmarks = useMemo(
    () => bookmarks.filter((b) => b.category === "hifz"),
    [bookmarks]
  );
  const readingBookmarks = useMemo(
    () => bookmarks.filter((b) => (b.category ?? "reading") === "reading"),
    [bookmarks]
  );

  const [pendingBookmarkTarget, setPendingBookmarkTarget] = useState<{
    surahNumber: number;
    ayahNumberInSurah: number;
  } | null>(null);

  useEffect(() => {
    if (!pendingBookmarkTarget || !pageData) return;
    const match = pageData.ayahs.find(
      (a) =>
        a.surahNumber === pendingBookmarkTarget.surahNumber &&
        a.numberInSurah === pendingBookmarkTarget.ayahNumberInSurah
    );
    if (match) {
      setHighlightedGlobalAyah(match.number);
      setPendingBookmarkTarget(null);
    }
  }, [pageData, pendingBookmarkTarget]);

  const handleOpenBookmarkEntry = (entry: BookmarkEntry) => {
    const targetPage = entry.pageNumber ?? SURAH_START_PAGES[entry.surahNumber] ?? 1;
    setPendingBookmarkTarget({
      surahNumber: entry.surahNumber,
      ayahNumberInSurah: entry.ayahNumberInSurah,
    });
    onSelectSurah(entry.surahNumber, entry.ayahNumberInSurah);
    if (viewMode === "mushaf") {
      goToPage(targetPage, false);
    } else {
      setCurrentPage(targetPage);
    }
    setControlsDrawerOpen(false);
  };

  const handleToggleCurrentPageBookmark = (category: "reading" | "hifz") => {
    const firstAyah = pageData?.ayahs[0] ?? surahData?.ayahs[0];
    if (!firstAyah) return;
    const surahNum = "surahNumber" in firstAyah ? firstAyah.surahNumber : selectedSurahNumber;
    const surahMeta = SURAHS_META.find((s) => s.number === surahNum);
    const surahName =
      "surahName" in firstAyah
        ? firstAyah.surahName
        : surahData?.name ?? surahMeta?.name ?? "";
    const pageNum = firstAyah.page || currentPage;

    onToggleBookmark({
      surahNumber: surahNum,
      surahName,
      ayahNumberInSurah: firstAyah.numberInSurah,
      pageNumber: pageNum,
      category,
      text: firstAyah.text || firstAyah.translation || "",
      savedAt: new Date().toISOString(),
    });
  };

  const handleListenTafsirTts = async (
    globalNumber: number,
    surahName: string,
    ayahNumInSurah: number,
    text: string,
    tafsir: string,
    translation?: string,
    tafsirWaseet?: string,
    surahEnglishName?: string
  ) => {
    if (ttsActiveAyahNum === globalNumber) {
      stopActiveTts();
      setTtsActiveAyahNum(null);
      return;
    }
    primeTtsAudioPlayback();
    setTtsError(null);
    setTtsActiveAyahNum(globalNumber);

    let resolvedWaseet = (tafsirWaseet || "").trim();
    if (
      tafsirEdition === "waseet" &&
      !resolvedWaseet &&
      (typeof navigator === "undefined" || navigator.onLine !== false)
    ) {
      try {
        if (viewMode === "mushaf" && pageData) {
          const map = await fetchWaseetTafsirPageOnline(pageData.pageNumber);
          if (map && map[globalNumber]) {
            resolvedWaseet = map[globalNumber].trim();
          }
        } else if (surahData) {
          const map = await fetchWaseetTafsirSurahOnline(surahData.number);
          if (map && map[globalNumber]) {
            resolvedWaseet = map[globalNumber].trim();
          }
        }
      } catch {
        // fallback cleanly
      }
    }

    const chosenTafsir = tafsirEdition === "waseet" ? resolvedWaseet || tafsir : tafsir;
    const tafsirLabelAr =
      tafsirEdition === "waseet" ? "التفسير الوسيط لطنطاوي" : "التفسير الميسر";
    const tafsirLabelEn =
      tafsirEdition === "waseet"
        ? "Al-Tafsir Al-Wasit by Tantawi"
        : "Al-Muyassar Commentary";
    const speakEnglish = lang === "en" || readingScript === "en";
    const englishSurah = surahEnglishName || surahName;

    try {
      if (speakEnglish) {
        const fallbackEnglish = `Surah ${englishSurah}, Ayah ${ayahNumInSurah}.${
          translation ? ` ${translation}` : ""
        }`;
        await requestAndPlayGeminiTts(fallbackEnglish, {
          voiceName: "Fenrir",
          style:
            "Warm, natural, dignified human male Quranic scholar speaking clear English with calm pacing and natural pauses",
          translateToEnglish: true,
          englishMeta: {
            surahEnglishName: englishSurah,
            ayahNumberInSurah: ayahNumInSurah,
            tafsirLabelEn,
            ayahTranslationEn: translation,
            arabicVerseText: text,
            arabicTafsir: chosenTafsir,
          },
          onEnded: () => setTtsActiveAyahNum(null),
        });
      } else {
        const content = `الآية ${ayahNumInSurah} من ${surahName}: ${text}. ${tafsirLabelAr}: ${chosenTafsir}`;
        await requestAndPlayGeminiTts(content, {
          voiceName: "Fenrir",
          style:
            "Warm, natural, dignified human male Arab Quranic scholar speaking clear Arabic with calm cadence, natural breathing pauses, and serene clarity",
          onEnded: () => setTtsActiveAyahNum(null),
        });
      }
    } catch (err) {
      setTtsActiveAyahNum(null);
      setTtsError(
        err instanceof Error
          ? err.message
          : t("تعذر تشغيل التفسير الصوتي.", "Could not play audio commentary.")
      );
    }
  };

  const handleChooseSurahFromSidebar = (surahNumber: number) => {
    onSelectSurah(surahNumber);
    if (viewMode === "mushaf") {
      const targetPage = SURAH_START_PAGES[surahNumber] ?? 1;
      goToPage(targetPage);
      setControlsDrawerOpen(false);
    }
  };

  const handleSelectAyahSearchResult = (result: AyahSearchResult) => {
    setHighlightedGlobalAyah(result.number);
    onSelectSurah(result.surahNumber, result.numberInSurah);
    if (viewMode === "mushaf") {
      goToPage(result.page, false);
    } else {
      setCurrentPage(result.page);
    }
    setControlsDrawerOpen(false);
  };

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel();
      recorderRef.current = null;
    };
  }, []);

  const handleSemanticSearchSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = semanticQuery.trim();
    if (!q || semanticSearching) return;
    setSemanticSearching(true);
    setSemanticError(null);
    try {
      const data = await postGeminiEndpoint<{
        query: string;
        results: SemanticSearchResult[];
      }>("/api/gemini/semantic-search", { query: q });
      setSemanticResults(data.results ?? []);
    } catch (err) {
      setSemanticError(
        err instanceof Error
          ? err.message
          : t(
              "تعذر تنفيذ البحث بالمعنى عبر الذكاء الاصطناعي.",
              "Could not run AI semantic search."
            )
      );
    } finally {
      setSemanticSearching(false);
    }
  };

  const handleToggleRecitationCheck = async (ayah: AyahItem) => {
    setRecitationError(null);

    if (recordingAyahNum === ayah.number && recorderRef.current) {
      setRecordingAyahNum(null);
      setTranscribingAyahNum(ayah.number);
      try {
        const clip = await recorderRef.current.stop();
        recorderRef.current = null;
        const data = await postGeminiEndpoint<{ transcript: string }>("/api/gemini/transcribe", {
          audioBase64: clip.audioBase64,
          mimeType: clip.mimeType,
          instruction:
            "فرّغ تلاوة هذه الآية القرآنية باللغة العربية الفصحى بدقة كما سُمعت دون تشكيل أو تعليق إضافي.",
        });

        const transcript = (data.transcript || "").trim();
        const expectedWords = normalizeArabicForSearch(ayah.text).split(" ").filter(Boolean);
        const spokenWords = normalizeArabicForSearch(transcript).split(" ").filter(Boolean);

        let hits = 0;
        for (const w of expectedWords) {
          if (
            spokenWords.some(
              (sw) => sw === w || (w.length >= 3 && (sw.includes(w) || w.includes(sw)))
            )
          ) {
            hits++;
          }
        }
        const score =
          expectedWords.length > 0 ? Math.round((hits / expectedWords.length) * 100) : 0;

        setRecitationFeedback((prev) => ({
          ...prev,
          [ayah.number]: {
            transcript: transcript || t("لم يُلتقط نص واضح.", "No clear speech detected."),
            score,
            matched: score >= 75,
          },
        }));
      } catch (err) {
        recorderRef.current = null;
        setRecitationError(
          err instanceof Error
            ? err.message
            : t("تعذر تحليل التسميع الصوتي.", "Could not analyze recitation.")
        );
      } finally {
        setTranscribingAyahNum(null);
      }
      return;
    }

    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }

    try {
      const rec = await startAudioRecording();
      recorderRef.current = rec;
      setRecordingAyahNum(ayah.number);
    } catch (err) {
      setRecitationError(
        err instanceof Error ? err.message : t("تعذر بدء التسجيل.", "Failed to start recording.")
      );
    }
  };

  // Offline download handlers
  const handleDownloadFullMushaf = async () => {
    if (mushafDownloadProgress.active) return;
    setMushafDownloadProgress({
      active: true,
      percent: 2,
      label: t("جاري بدء تحميل المصحف والتفسير...", "Starting Arabic Mushaf & Tafsir download..."),
      error: null,
    });
    try {
      const { pagesCount } = await downloadFullMushafOffline((percent, label) => {
        setMushafDownloadProgress({ active: true, percent, label, error: null });
      }, lang);
      setOfflinePagesCount(pagesCount);
      setMushafDownloadProgress({
        active: false,
        percent: 100,
        label: t(
          "تم حفظ المصحف كاملاً (٦٠٤ صفحة) والتفسير الميسر بنجاح.",
          "Arabic Mushaf (604 pages) & Tafsir saved offline."
        ),
        error: null,
      });
    } catch (err) {
      setMushafDownloadProgress({
        active: false,
        percent: 0,
        label: "",
        error: err instanceof Error ? err.message : t("تعذر تحميل المصحف.", "Failed to download Mushaf."),
      });
    }
  };

  const handleClearOfflineMushaf = async () => {
    await clearOfflineMushaf();
    clientPageCache.clear();
    setOfflinePagesCount(0);
    setMushafDownloadProgress({ active: false, percent: 0, label: "", error: null });
  };

  const handleDownloadEnglishQuran = async () => {
    if (enDownloadProgress.active) return;
    setEnDownloadProgress({
      active: true,
      percent: 2,
      label: t(
        "جاري بدء تحميل القرآن بالإنجليزية...",
        "Starting English Quran (Saheeh International) download..."
      ),
      error: null,
    });
    try {
      const { pagesCount } = await downloadEnglishQuranOffline((percent, label) => {
        setEnDownloadProgress({ active: true, percent, label, error: null });
      }, lang);
      clientPageCache.clear();
      setOfflineEnPagesCount(pagesCount);
      setEnDownloadProgress({
        active: false,
        percent: 100,
        label: t(
          "تم حفظ المصحف باللغة الإنجليزية كاملاً (٦٠٤ صفحة) بدون نت.",
          "English Quran (604 pages, Saheeh International) saved offline."
        ),
        error: null,
      });
      if (viewMode === "mushaf") {
        void loadMushafPage(currentPage);
      }
    } catch (err) {
      setEnDownloadProgress({
        active: false,
        percent: 0,
        label: "",
        error:
          err instanceof Error
            ? err.message
            : t("تعذر تحميل المصحف الإنجليزي.", "Failed to download English Quran."),
      });
    }
  };

  const handleClearOfflineEnglishQuran = async () => {
    await clearOfflineEnglishQuran();
    clientPageCache.clear();
    setOfflineEnPagesCount(0);
    setEnDownloadProgress({ active: false, percent: 0, label: "", error: null });
  };

  const handleDownloadAudioScope = async (label: string, ayahNumbers: number[]) => {
    if (audioDownloadState.active || ayahNumbers.length === 0) return;
    const controller = new AbortController();
    audioAbortRef.current = controller;

    setAudioDownloadState({
      active: true,
      label,
      completed: 0,
      total: ayahNumbers.length,
      failed: 0,
      error: null,
    });

    try {
      const result = await downloadAudioBatch({
        qariId,
        ayahNumbers,
        signal: controller.signal,
        onProgress: ({ completed, total, failed }) => {
          setAudioDownloadState((prev) => ({
            ...prev,
            completed,
            total,
            failed,
          }));
        },
      });
      const updated = await getQariCachedAyahSet(qariId);
      setQariCachedSet(updated);
      setAudioDownloadState((prev) => ({
        ...prev,
        active: false,
        error:
          result.failed > 0
            ? t(
                `تعذر تحميل ${toArabicDigits(result.failed)} آية؛ يمكنك إعادة المحاولة لاستكمال الناقص.`,
                `${result.failed} verses could not be downloaded; retry to resume.`
              )
            : null,
      }));
    } catch (err) {
      const updated = await getQariCachedAyahSet(qariId);
      setQariCachedSet(updated);
      setAudioDownloadState((prev) => ({
        ...prev,
        active: false,
        error:
          err instanceof Error
            ? err.message
            : t("حدث خطأ أثناء تحميل التلاوة.", "Error downloading audio."),
      }));
    } finally {
      audioAbortRef.current = null;
    }
  };

  const handleCancelAudioDownload = () => {
    audioAbortRef.current?.abort();
    audioAbortRef.current = null;
    setAudioDownloadState((prev) => ({ ...prev, active: false }));
  };

  const handleClearQariAudio = async () => {
    await clearQariAudio(qariId);
    setQariCachedSet(new Set());
    setAudioDownloadState({
      active: false,
      label: "",
      completed: 0,
      total: 0,
      failed: 0,
      error: null,
    });
  };

  const activeSurahNumber = pageData?.ayahs[0]?.surahNumber ?? selectedSurahNumber;
  const activeJuzNumber = pageData?.ayahs[0]?.juz ?? 1;
  const currentMeta =
    SURAHS_META.find((s) => s.number === activeSurahNumber) ?? SURAHS_META[0];
  const currentQariOption = QARI_LIST.find((q) => q.id === qariId) ?? QARI_LIST[0];

  const currentPageAyahNumbers = useMemo(
    () => (pageData?.ayahs ?? []).map((a) => a.number),
    [pageData]
  );
  const currentSurahAyahNumbers = useMemo(
    () => getSurahGlobalAyahNumbers(activeSurahNumber),
    [activeSurahNumber]
  );
  const currentJuzAyahNumbers = useMemo(
    () => getJuzGlobalAyahNumbers(activeJuzNumber),
    [activeJuzNumber]
  );

  const countCachedIn = useCallback(
    (nums: number[]) => nums.filter((n) => qariCachedSet.has(n)).length,
    [qariCachedSet]
  );

  const openDrawerOnTab = (tab: DrawerTab) => {
    setDrawerTab(tab);
    setControlsDrawerOpen(true);
  };

  return (
    <>
      <audio ref={audioRef} onEnded={handleAudioEnded} onError={handleAudioError} className="hidden" />

      {/* Full-Screen Authentic Mushaf Mode */}
      {viewMode === "mushaf" ? (
        <MushafBookPage
          pageData={pageData}
          loading={pageLoading}
          error={pageError}
          pageNumber={currentPage}
          flipDirection={flipDirection}
          fontScaleOffset={fontScaleOffset}
          expandedWriting={expandedWriting}
          readingScript={readingScript}
          onToggleReadingScript={handleToggleReadingScript}
          onToggleExpandedWriting={handleToggleExpandedWriting}
          onNextPage={handleNextPage}
          onPrevPage={handlePrevPage}
          onRetry={() => loadMushafPage(currentPage)}
          onOpenControlsDrawer={() => openDrawerOnTab("index")}
          onOpenBookmarksDrawer={() => openDrawerOnTab("bookmarks")}
          onOpenSearchDrawer={() => openDrawerOnTab("search")}
          onExitToMain={() => {
            applySystemFullscreen(false);
            onNavigateSection?.("muadhin");
          }}
          isFullscreen={isFullscreen}
          onToggleFullscreen={handleToggleFullscreen}
          onEnsureFullscreen={ensureFullscreenOnce}
          highlightedGlobalAyahNumber={highlightedGlobalAyah}
          playingGlobalAyahNumber={playingGlobalAyah}
          isAudioPlaying={isPlaying}
          onPlayAyah={(ayah: MushafPageAyah) => {
            if (playingGlobalAyah === ayah.number && isPlaying) {
              setIsPlaying(false);
            } else {
              unlockRecitationAudioElement();
              setPlayingGlobalAyah(ayah.number);
              setIsPlaying(true);
              onUpdateLastRead(ayah.surahNumber, ayah.numberInSurah);
            }
          }}
          onListenTafsirTts={(ayah: MushafPageAyah) => {
            const metaEn =
              ayah.surahEnglishName ||
              SURAHS_META.find((s) => s.number === ayah.surahNumber)?.englishName ||
              ayah.surahName;
            void handleListenTafsirTts(
              ayah.number,
              lang === "en" || readingScript === "en" ? metaEn : ayah.surahName,
              ayah.numberInSurah,
              ayah.text,
              ayah.tafsir,
              ayah.translation,
              ayah.tafsirWaseet,
              metaEn
            );
          }}
          ttsActiveAyahNumber={ttsActiveAyahNum}
          tafsirEdition={tafsirEdition}
          onChangeTafsirEdition={setTafsirEdition}
          tafsirLoading={waseetLoading}
          bookmarks={bookmarks}
          onToggleBookmark={onToggleBookmark}
          onAskScholarAboutAyah={onAskScholarAboutAyah}
          onCreateArtFromAyah={onCreateArtFromAyah}
        />
      ) : (
        /* Mode 2: Study & Tafsir View */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start p-4 sm:p-6 pb-16 w-full min-h-[100dvh]">
          <aside className="lg:col-span-4 xl:col-span-3 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] overflow-hidden lg:sticky lg:top-20">
            <div className="p-4 border-b border-[#E5DEC9] dark:border-[#242C29] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold font-serif-ar text-[#1C1917] dark:text-[#F2EFE9]">
                  {t("فهرس السور (١١٤)", "Surah Index (114)")}
                </h2>
                <span className="text-xs text-[#57534E] dark:text-[#A8A29E] tabular-nums">
                  {fmtNum(filteredSurahs.length)} {t("سورة", "Surahs")}
                </span>
              </div>

              <div className="relative">
                <Search
                  className={`w-4 h-4 text-[#78716C] absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                    lang === "en" ? "left-3" : "right-3"
                  }`}
                />
                <input
                  type="search"
                  value={surahSearch}
                  onChange={(e) => setSurahSearch(e.target.value)}
                  placeholder={t("ابحث باسم السورة أو رقمها...", "Search Surah name or number...")}
                  className={`w-full py-2 text-xs rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] text-[#1C1917] dark:text-[#F2EFE9] ${
                    lang === "en" ? "pl-9 pr-3" : "pr-9 pl-3"
                  }`}
                />
              </div>

              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#F3EFE6] dark:bg-[#1B221F]">
                {[
                  { id: "all", label: t("الكل", "All") },
                  { id: "Meccan", label: t("مكية", "Meccan") },
                  { id: "Medinan", label: t("مدنية", "Medinan") },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRevelationFilter(tab.id as "all" | "Meccan" | "Medinan")}
                    className={`py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                      revelationFilter === tab.id
                        ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7] font-semibold"
                        : "text-[#57534E] dark:text-[#A8A29E]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[420px] lg:max-h-[60vh] overflow-y-auto divide-y divide-[#E5DEC9]/60 dark:divide-[#242C29]">
              {filteredSurahs.map((surah) => {
                const active = surah.number === selectedSurahNumber;
                return (
                  <button
                    key={surah.number}
                    type="button"
                    onClick={() => handleChooseSurahFromSidebar(surah.number)}
                    className={`w-full px-4 py-3 ${
                      lang === "en" ? "text-left" : "text-right"
                    } flex items-center justify-between gap-3 cursor-pointer ${
                      active
                        ? "bg-[#14532D]/[0.06] dark:bg-[#10B981]/15"
                        : "hover:bg-[#FBF9F5] dark:hover:bg-[#1B221F]"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-mono-nums shrink-0 border ${
                          active
                            ? "bg-[#14532D] text-[#FBF9F5] border-[#14532D] dark:bg-[#10B981] dark:text-[#052E16]"
                            : "bg-[#FBF9F5] dark:bg-[#1B221F] text-[#57534E] border-[#E5DEC9] dark:border-[#2D3733]"
                        }`}
                      >
                        {surah.number}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold font-serif-ar truncate">
                          {lang === "en" ? surah.englishName : surah.name}
                        </p>
                        <p className="text-xs text-[#78716C]">
                          {surah.revelationType === "Meccan"
                            ? t("مكية", "Meccan")
                            : t("مدنية", "Medinan")}{" "}
                          · {fmtNum(surah.ayahsCount)} {t("آية", "Ayahs")}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          <div className="lg:col-span-8 xl:col-span-9 space-y-6">
            <section className="p-5 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-bold font-serif-ar">
                    {lang === "en"
                      ? `Surah ${
                          SURAHS_META.find((s) => s.number === selectedSurahNumber)?.englishName ?? ""
                        }`
                      : SURAHS_META.find((s) => s.number === selectedSurahNumber)?.name}
                  </h1>
                  <p className="text-xs text-[#57534E] dark:text-[#A8A29E] mt-1">
                    {tafsirEdition === "waseet"
                      ? t("وضع التفسير والدراسة · التفسير الوسيط لطنطاوي", "Study & Tafsir Mode · Al-Tafsir Al-Wasit (Tantawi)")
                      : t("وضع التفسير والدراسة · التفسير الميسر", "Study & Tafsir Mode · Al-Muyassar")}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateSection?.("muadhin")}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] hover:bg-[#F3EFE6] dark:hover:bg-[#1B221F] cursor-pointer"
                  >
                    <Home className="w-3.5 h-3.5" />
                    {t("الرئيسية", "Home")}
                  </button>

                  <button
                    type="button"
                    onClick={() => setViewMode("mushaf")}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-[#14532D] text-white dark:bg-[#10B981] dark:text-[#052E16] cursor-pointer"
                  >
                    {t("العودة للمصحف بملء الشاشة", "Back to Fullscreen Mushaf")}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const sm = SURAHS_META.find((s) => s.number === selectedSurahNumber);
                      onAskScholarAboutAyah(
                        lang === "en"
                          ? `Explain the main themes, objectives, and virtues of Surah ${
                              sm?.englishName ?? selectedSurahNumber
                            } concisely.`
                          : `اشرح لي مقاصد ${sm?.name ?? "هذه السورة"} ومحاورها الرئيسية وفضائلها باختصار واضح.`
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-[#14532D]/40 bg-[#14532D]/5 text-[#14532D] dark:text-[#6EE7B7] cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {t("مقاصد السورة (ذكي)", "Surah Themes (AI)")}
                  </button>

                  <button
                    type="button"
                    onClick={() => openDrawerOnTab("bookmarks")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-[#855E2A]/40 bg-[#855E2A]/5 text-[#855E2A] dark:border-[#D4AF37]/40 dark:text-[#FBBF24] cursor-pointer"
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    {t("العلامات المرجعية", "Bookmarks")} ({fmtNum(bookmarks.length)})
                  </button>

                  <button
                    type="button"
                    onClick={() => openDrawerOnTab("search")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5" />
                    {t("بحث عن آية", "Search Ayah")}
                  </button>

                  <button
                    type="button"
                    onClick={() => openDrawerOnTab("offline")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {t("بدون نت", "Offline")}
                  </button>

                  <button
                    type="button"
                    onClick={() => setHifzMode((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border cursor-pointer ${
                      hifzMode
                        ? "border-[#14532D] bg-[#14532D]/10 text-[#14532D]"
                        : "border-[#D6CEBE] dark:border-[#2D3733]"
                    }`}
                  >
                    {hifzMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    {t("اختبار الحفظ", "Hifz Mode")}
                  </button>

                  <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F3EFE6] dark:bg-[#1B221F] border border-[#D6CEBE] dark:border-[#2D3733]">
                    <button
                      type="button"
                      onClick={() => setTafsirEdition("muyassar")}
                      className={`px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer ${
                        tafsirEdition === "muyassar"
                          ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7] font-semibold shadow-2xs"
                          : "text-[#57534E] dark:text-[#A8A29E]"
                      }`}
                    >
                      {t("التفسير الميسر", "Al-Muyassar")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTafsirEdition("waseet")}
                      className={`px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer ${
                        tafsirEdition === "waseet"
                          ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7] font-semibold shadow-2xs"
                          : "text-[#57534E] dark:text-[#A8A29E]"
                      }`}
                    >
                      {t("الوسيط لطنطاوي", "Al-Wasit (Tantawi)")}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowTranslation((v) => !v)}
                    className={`px-3 py-1.5 text-xs rounded-lg border cursor-pointer ${
                      showTranslation
                        ? "border-[#14532D] bg-[#14532D]/10 text-[#14532D]"
                        : "border-[#D6CEBE] dark:border-[#2D3733]"
                    }`}
                  >
                    {t("الترجمة الإنجليزية", "English Translation")}
                  </button>

                  <div className="flex items-center gap-1 border border-[#D6CEBE] dark:border-[#2D3733] rounded-lg px-2 py-1">
                    <button
                      type="button"
                      onClick={() => setStudyFontSize((s) => Math.max(20, s - 2))}
                      className="px-1.5 text-xs font-bold cursor-pointer"
                    >
                      A-
                    </button>
                    <span className="text-[11px] font-mono-nums">{studyFontSize}</span>
                    <button
                      type="button"
                      onClick={() => setStudyFontSize((s) => Math.min(40, s + 2))}
                      className="px-1.5 text-xs font-bold cursor-pointer"
                    >
                      A+
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {(ttsError || audioError || recitationError) && (
              <div className="p-3 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 dark:border-red-900/50 text-xs text-red-800 dark:text-red-300 flex flex-wrap items-center justify-between gap-2">
                <span>{audioError || ttsError || recitationError}</span>
              </div>
            )}

            {surahLoading ? (
              <div className="p-10 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] space-y-4">
                <div className="h-6 w-44 rounded bg-[#F3EFE6] dark:bg-[#242C29] animate-pulse" />
                <div className="h-24 w-full rounded bg-[#F3EFE6] dark:bg-[#242C29] animate-pulse" />
              </div>
            ) : surahError ? (
              <div className="p-8 rounded-2xl border border-red-300 bg-white dark:bg-[#151A18] text-center space-y-3">
                <p className="text-sm text-red-700">{surahError}</p>
                <button
                  type="button"
                  onClick={() => onSelectSurah(selectedSurahNumber)}
                  className="px-4 py-2 text-xs rounded-lg bg-[#14532D] text-white cursor-pointer"
                >
                  {t("إعادة المحاولة", "Retry")}
                </button>
              </div>
            ) : surahData ? (
              <div className="rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] overflow-hidden">
                {surahData.number !== 1 && surahData.number !== 9 && (
                  <div className="py-6 px-6 text-center border-b border-[#E5DEC9] dark:border-[#242C29] bg-[#FBF9F5] dark:bg-[#111614]">
                    <p className="font-quran text-2xl sm:text-3xl">
                      بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ
                    </p>
                    {lang === "en" && (
                      <p className="text-xs italic text-[#57534E] dark:text-[#A8A29E] mt-1">
                        In the name of Allah, the Entirely Merciful, the Especially Merciful.
                      </p>
                    )}
                  </div>
                )}

                <div className="divide-y divide-[#E5DEC9] dark:divide-[#242C29]">
                  {surahData.ayahs.map((ayah: AyahItem) => {
                    const active = playingGlobalAyah === ayah.number && isPlaying;
                    const highlighted =
                      highlightedGlobalAyah === ayah.number || initialAyahNumber === ayah.numberInSurah;
                    const savedReading = isBookmarkedCategory(
                      surahData.number,
                      ayah.numberInSurah,
                      "reading"
                    );
                    const savedHifz = isBookmarkedCategory(
                      surahData.number,
                      ayah.numberInSurah,
                      "hifz"
                    );
                    const hidden = hifzMode && !revealedAyahs[ayah.numberInSurah];
                    const isTtsPlayingThis = ttsActiveAyahNum === ayah.number;

                    return (
                      <article
                        key={ayah.number}
                        className={`p-6 sm:p-8 transition-colors ${
                          active
                            ? "bg-[#14532D]/[0.06] dark:bg-[#10B981]/10"
                            : highlighted
                            ? "bg-[#B68A52]/10"
                            : ""
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                          <div className="flex items-center gap-3 text-xs text-[#78716C]">
                            <span className="font-mono-nums font-semibold text-[#14532D] dark:text-[#34D399]">
                              {surahData.number}:{ayah.numberInSurah}
                            </span>
                            <span>·</span>
                            <span>
                              {t("الجزء", "Juz")} {fmtNum(ayah.juz)}
                            </span>
                            <span>·</span>
                            <span>
                              {t("صفحة", "Page")} {fmtNum(ayah.page)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (active) {
                                  setIsPlaying(false);
                                } else {
                                  unlockRecitationAudioElement();
                                  setPlayingGlobalAyah(ayah.number);
                                  setIsPlaying(true);
                                  onUpdateLastRead(surahData.number, ayah.numberInSurah);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-[#E5DEC9] dark:border-[#2D3733] cursor-pointer"
                            >
                              {active ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                              {t("تلاوة", "Recite")}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                handleListenTafsirTts(
                                  ayah.number,
                                  lang === "en" ? surahData.englishName : surahData.name,
                                  ayah.numberInSurah,
                                  ayah.text,
                                  ayah.tafsir,
                                  ayah.translation,
                                  ayah.tafsirWaseet,
                                  surahData.englishName
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-[#E5DEC9] dark:border-[#2D3733] cursor-pointer"
                            >
                              {isTtsPlayingThis ? (
                                <VolumeX className="w-3 h-3" />
                              ) : (
                                <Volume2 className="w-3 h-3" />
                              )}
                              {readingScript === "en" && lang === "ar"
                                ? "تفسير صوتي (EN)"
                                : t("تفسير صوتي", "Audio Tafsir")}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                onAskScholarAboutAyah(
                                  `${lang === "en" ? surahData.englishName : surahData.name} (${
                                    surahData.number
                                  }:${ayah.numberInSurah}): ${ayah.text || ayah.translation || ""}`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-[#E5DEC9] dark:border-[#2D3733] cursor-pointer"
                            >
                              <MessageSquareText className="w-3 h-3" />
                              {t("اسأل المُفسّر", "Ask Scholar")}
                            </button>

                            {ayah.text && (
                              <button
                                type="button"
                                disabled={transcribingAyahNum === ayah.number}
                                onClick={() => handleToggleRecitationCheck(ayah)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border cursor-pointer ${
                                  recordingAyahNum === ayah.number
                                    ? "border-red-600 bg-red-600 text-white animate-pulse"
                                    : "border-[#E5DEC9] dark:border-[#2D3733]"
                                }`}
                              >
                                {transcribingAyahNum === ayah.number ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : recordingAyahNum === ayah.number ? (
                                  <Square className="w-3 h-3" />
                                ) : (
                                  <Mic className="w-3 h-3" />
                                )}
                                {transcribingAyahNum === ayah.number
                                  ? t("تحقق...", "Checking...")
                                  : recordingAyahNum === ayah.number
                                  ? t("إيقاف", "Stop")
                                  : t("تسميع", "Test Recitation")}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                onCreateArtFromAyah(
                                  ayah.text || ayah.translation || "",
                                  lang === "en" ? surahData.englishName : surahData.name,
                                  ayah.numberInSurah
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-[#E5DEC9] dark:border-[#2D3733] cursor-pointer"
                            >
                              <ImageIcon className="w-3 h-3" />
                              {t("بطاقة بصرية", "Art Card")}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                onToggleBookmark({
                                  surahNumber: surahData.number,
                                  surahName: surahData.name,
                                  ayahNumberInSurah: ayah.numberInSurah,
                                  pageNumber: ayah.page,
                                  category: "reading",
                                  text: ayah.text || ayah.translation || "",
                                  savedAt: new Date().toISOString(),
                                })
                              }
                              aria-label={t("علامة القراءة", "Reading Bookmark")}
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border cursor-pointer ${
                                savedReading
                                  ? "border-[#14532D] text-white bg-[#14532D]"
                                  : "border-[#E5DEC9] dark:border-[#2D3733] text-[#14532D] dark:text-[#6EE7B7]"
                              }`}
                            >
                              <Bookmark className="w-3 h-3" />
                              {t("قراءة", "Read")}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                onToggleBookmark({
                                  surahNumber: surahData.number,
                                  surahName: surahData.name,
                                  ayahNumberInSurah: ayah.numberInSurah,
                                  pageNumber: ayah.page,
                                  category: "hifz",
                                  text: ayah.text || ayah.translation || "",
                                  savedAt: new Date().toISOString(),
                                })
                              }
                              aria-label={t("علامة الحفظ", "Hifz Bookmark")}
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border cursor-pointer ${
                                savedHifz
                                  ? "border-[#855E2A] text-white bg-[#855E2A]"
                                  : "border-[#E5DEC9] dark:border-[#2D3733] text-[#855E2A] dark:text-[#FBBF24]"
                              }`}
                            >
                              <Bookmark className="w-3 h-3" />
                              {t("حفظ", "Hifz")}
                            </button>
                          </div>
                        </div>

                        {ayah.text && (
                          <div
                            onClick={() => {
                              if (hifzMode) {
                                setRevealedAyahs((prev) => ({
                                  ...prev,
                                  [ayah.numberInSurah]: !prev[ayah.numberInSurah],
                                }));
                              }
                            }}
                            dir="rtl"
                            className={`font-quran text-right transition-all ${
                              hifzMode ? "cursor-pointer" : ""
                            } ${hidden ? "blur-md select-none opacity-40" : ""}`}
                            style={{ fontSize: `${studyFontSize}px` }}
                          >
                            {ayah.text}{" "}
                            <span className="text-[#855E2A] dark:text-[#D4AF37] text-[0.78em] mr-1">
                              ﴿{toArabicDigits(ayah.numberInSurah)}﴾
                            </span>
                          </div>
                        )}

                        {recitationFeedback[ayah.number] && (
                          <div
                            className={`mt-4 p-3 rounded-xl border text-xs space-y-1.5 ${
                              recitationFeedback[ayah.number].matched
                                ? "border-[#14532D]/30 bg-[#14532D]/5 text-[#14532D] dark:text-[#6EE7B7]"
                                : "border-amber-300 bg-amber-50/70 dark:bg-amber-950/20 text-amber-900 dark:text-amber-300"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold">
                                {t("نتيجة التسميع:", "Recitation Score:")}{" "}
                                {fmtNum(recitationFeedback[ayah.number].score)}% (
                                {recitationFeedback[ayah.number].matched
                                  ? t("تلاوة متقنة", "Accurate")
                                  : t("تحتاج مراجعة", "Needs Review")}
                                )
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setRecitationFeedback((prev) => {
                                    const copy = { ...prev };
                                    delete copy[ayah.number];
                                    return copy;
                                  })
                                }
                                className="underline cursor-pointer"
                              >
                                {t("إخفاء", "Hide")}
                              </button>
                            </div>
                            <p className="text-[#44403C] dark:text-[#D6D3D1]">
                              {t("ما تم سماعه:", "Heard:")}{" "}
                              {recitationFeedback[ayah.number].transcript}
                            </p>
                          </div>
                        )}

                        {(ayah.tafsir || ayah.tafsirWaseet) && (
                          <div className="mt-4 pt-3 border-t border-[#E5DEC9]/60 dark:border-[#242C29] text-base sm:text-lg text-[#292524] dark:text-[#E7E5E4] leading-loose">
                            <span className="text-sm font-bold text-[#14532D] dark:text-[#6EE7B7] ml-2 mr-2">
                              {tafsirEdition === "waseet"
                                ? t("التفسير الوسيط لطنطاوي:", "Al-Tafsir Al-Wasit (Tantawi):")
                                : t("التفسير الميسر:", "Al-Muyassar Tafsir:")}
                            </span>
                            {tafsirEdition === "waseet"
                              ? ayah.tafsirWaseet ||
                                (waseetLoading
                                  ? t("جاري تحميل التفسير الوسيط...", "Loading Al-Wasit...")
                                  : ayah.tafsir)
                              : ayah.tafsir}
                          </div>
                        )}

                        {(showTranslation || !ayah.text) && ayah.translation && (
                          <p
                            dir="ltr"
                            className="mt-2.5 text-sm text-[#3F3A36] dark:text-[#D6D3D1] leading-relaxed text-left"
                          >
                            {ayah.translation}
                          </p>
                        )}
                      </article>
                    );
                  })}
                </div>

                <div className="p-5 border-t border-[#E5DEC9] dark:border-[#242C29] bg-[#FBF9F5] dark:bg-[#111614] flex items-center justify-between gap-4">
                  <button
                    type="button"
                    disabled={surahData.number <= 1}
                    onClick={() => onSelectSurah(surahData.number - 1)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#D6CEBE] bg-white dark:bg-[#151A18] disabled:opacity-40 cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    {t("السورة السابقة", "Previous Surah")}
                  </button>
                  <span className="text-xs text-[#57534E] font-mono-nums">
                    {t("سورة", "Surah")} {fmtNum(surahData.number)} {t("من ١١٤", "of 114")}
                  </span>
                  <button
                    type="button"
                    disabled={surahData.number >= 114}
                    onClick={() => onSelectSurah(surahData.number + 1)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#14532D] text-white disabled:opacity-40 cursor-pointer"
                  >
                    {t("السورة التالية", "Next Surah")}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Slide-over Index, Ayah Search & Offline Download Drawer */}
      {controlsDrawerOpen && (
        <div
          onClick={() => setControlsDrawerOpen(false)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex justify-start"
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full bg-[#FBF9F5] dark:bg-[#111614] border-l border-[#D6CEBE] dark:border-[#242C29] flex flex-col overflow-hidden shadow-2xl"
          >
            {/* Header */}
            <div className="p-4 border-b border-[#E5DEC9] dark:border-[#242C29] flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-serif-ar text-lg font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                    {drawerTab === "bookmarks"
                      ? t("العلامات المرجعية", "Bookmarks")
                      : drawerTab === "search"
                      ? t("البحث عن آية", "Search Quran Verses")
                      : drawerTab === "offline"
                      ? t("التحميل والقراءة بدون نت", "Offline Downloads")
                      : t("فهرس المصحف والتحكم", "Mushaf Index & Controls")}
                  </h2>
                  {!isOnline && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-amber-100 text-amber-900">
                      <WifiOff className="w-3 h-3" />
                      {t("بدون نت", "Offline")}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#57534E] dark:text-[#A8A29E]">
                  {t("صفحة", "Page")} {fmtNum(currentPage)} {t("من ٦٠٤", "of 604")} ·{" "}
                  {lang === "en" ? currentMeta.englishName : currentMeta.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setControlsDrawerOpen(false)}
                aria-label={t("إغلاق القائمة", "Close drawer")}
                className="p-2 rounded-lg text-[#57534E] hover:bg-[#F3EFE6] dark:hover:bg-[#1B221F] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 4-Tab Switcher */}
            <div className="px-3 py-2.5 border-b border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => setDrawerTab("index")}
                className={`py-2 px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  drawerTab === "index"
                    ? "bg-[#14532D] text-white dark:bg-[#10B981] dark:text-[#052E16]"
                    : "bg-[#F3EFE6] dark:bg-[#1B221F] text-[#57534E] dark:text-[#A8A29E]"
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                {t("الفهرس", "Index")}
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab("bookmarks")}
                className={`py-2 px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  drawerTab === "bookmarks"
                    ? "bg-[#14532D] text-white dark:bg-[#10B981] dark:text-[#052E16]"
                    : "bg-[#F3EFE6] dark:bg-[#1B221F] text-[#57534E] dark:text-[#A8A29E]"
                }`}
              >
                <Bookmark className="w-3.5 h-3.5 shrink-0" />
                {t("العلامات", "Marks")}
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab("search")}
                className={`py-2 px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  drawerTab === "search"
                    ? "bg-[#14532D] text-white dark:bg-[#10B981] dark:text-[#052E16]"
                    : "bg-[#F3EFE6] dark:bg-[#1B221F] text-[#57534E] dark:text-[#A8A29E]"
                }`}
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                {t("بحث", "Search")}
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab("offline")}
                className={`py-2 px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  drawerTab === "offline"
                    ? "bg-[#14532D] text-white dark:bg-[#10B981] dark:text-[#052E16]"
                    : "bg-[#F3EFE6] dark:bg-[#1B221F] text-[#57534E] dark:text-[#A8A29E]"
                }`}
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                {t("بدون نت", "Offline")}
              </button>
            </div>

            {/* TAB 1: INDEX & CONTROLS */}
            {drawerTab === "index" && (
              <>
                <div className="p-4 border-b border-[#E5DEC9] dark:border-[#242C29] grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateSection?.("muadhin")}
                    className="flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-[#1C1917] dark:text-[#F2EFE9] cursor-pointer"
                  >
                    <Home className="w-3.5 h-3.5 text-[#14532D] dark:text-[#34D399]" />
                    {t("المؤذن والمواقيت", "Muadhin & Times")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateSection?.("qibla_adhkar")}
                    className="flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-[#1C1917] dark:text-[#F2EFE9] cursor-pointer"
                  >
                    <Compass className="w-3.5 h-3.5 text-[#14532D] dark:text-[#34D399]" />
                    {t("القبلة والأذكار", "Qibla & Adhkar")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateSection?.("scholar")}
                    className="flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-[#1C1917] dark:text-[#F2EFE9] cursor-pointer"
                  >
                    <MessageSquareText className="w-3.5 h-3.5 text-[#14532D] dark:text-[#34D399]" />
                    {t("المُفسّر الذكي", "AI Scholar")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateSection?.("studio")}
                    className="flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-[#1C1917] dark:text-[#F2EFE9] cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#14532D] dark:text-[#34D399]" />
                    {t("استوديو الآيات", "Verse Studio")}
                  </button>
                </div>

                <div className="p-4 border-b border-[#E5DEC9] dark:border-[#242C29] space-y-3 bg-white dark:bg-[#151A18]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const n = Number(pageInput);
                        if (Number.isFinite(n)) {
                          goToPage(n);
                          setControlsDrawerOpen(false);
                        }
                      }}
                      className="flex items-center gap-1.5 border border-[#D6CEBE] dark:border-[#2D3733] rounded-lg px-2.5 py-1.5 bg-[#FBF9F5] dark:bg-[#0D1110]"
                    >
                      <span className="text-xs text-[#57534E]">{t("صفحة:", "Page:")}</span>
                      <input
                        type="number"
                        min={1}
                        max={604}
                        value={pageInput}
                        onChange={(e) => setPageInput(e.target.value)}
                        className="w-14 text-center text-xs font-mono-nums bg-transparent text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="text-xs font-semibold text-[#14532D] dark:text-[#6EE7B7] cursor-pointer"
                      >
                        {t("انتقال", "Go")}
                      </button>
                    </form>

                    <div className="flex items-center gap-1 border border-[#D6CEBE] dark:border-[#2D3733] rounded-lg px-2 py-1">
                      <button
                        type="button"
                        onClick={() => setFontScaleOffset((s) => Math.max(-6, s - 2))}
                        className="px-2 text-xs font-bold text-[#57534E] dark:text-[#A8A29E] cursor-pointer"
                      >
                        A-
                      </button>
                      <span className="text-[11px] text-[#78716C]">{t("الخط", "Font")}</span>
                      <button
                        type="button"
                        onClick={() => setFontScaleOffset((s) => Math.min(12, s + 2))}
                        className="px-2 text-xs font-bold text-[#57534E] dark:text-[#A8A29E] cursor-pointer"
                      >
                        A+
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setViewMode(viewMode === "mushaf" ? "study" : "mushaf");
                        setControlsDrawerOpen(false);
                      }}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#14532D] text-[#14532D] dark:border-[#34D399] dark:text-[#6EE7B7] cursor-pointer"
                    >
                      {viewMode === "mushaf"
                        ? t("وضع التفسير والدراسة", "Study & Tafsir Mode")
                        : t("العودة للمصحف", "Back to Mushaf")}
                    </button>
                  </div>

                  {/* Active Tafsir Edition Switcher inside Drawer */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E5DEC9]/70 dark:border-[#242C29]">
                    <span className="text-xs font-medium text-[#57534E] dark:text-[#A8A29E]">
                      {t("كتاب التفسير:", "Tafsir Book:")}
                    </span>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F3EFE6] dark:bg-[#1B221F] border border-[#D6CEBE] dark:border-[#2D3733]">
                      <button
                        type="button"
                        onClick={() => setTafsirEdition("muyassar")}
                        className={`px-2.5 py-1 text-[11px] rounded-md transition-colors cursor-pointer ${
                          tafsirEdition === "muyassar"
                            ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7] font-semibold shadow-2xs"
                            : "text-[#57534E] dark:text-[#A8A29E]"
                        }`}
                      >
                        {t("الميسر", "Al-Muyassar")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTafsirEdition("waseet")}
                        className={`px-2.5 py-1 text-[11px] rounded-md transition-colors cursor-pointer ${
                          tafsirEdition === "waseet"
                            ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7] font-semibold shadow-2xs"
                            : "text-[#57534E] dark:text-[#A8A29E]"
                        }`}
                      >
                        {t("الوسيط لطنطاوي", "Al-Wasit (Tantawi)")}
                      </button>
                    </div>
                  </div>

                  {/* Qari Recitation Controls */}
                  <div className="pt-2 border-t border-[#E5DEC9]/70 dark:border-[#242C29] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (activeAyahList.length === 0) return;
                          if (isPlaying) {
                            setIsPlaying(false);
                          } else {
                            unlockRecitationAudioElement();
                            if (playingGlobalAyah === null) {
                              setPlayingGlobalAyah(activeAyahList[0].number);
                            }
                            setIsPlaying(true);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#14532D] text-white dark:bg-[#10B981] dark:text-[#052E16] cursor-pointer"
                      >
                        {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        {isPlaying
                          ? t("إيقاف التلاوة", "Pause Recitation")
                          : t("تلاوة الصفحة", "Recite Page")}
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const idx = activeAyahList.findIndex(
                              (a) => a.number === playingGlobalAyah
                            );
                            if (idx > 0) {
                              unlockRecitationAudioElement();
                              setPlayingGlobalAyah(activeAyahList[idx - 1].number);
                              setIsPlaying(true);
                            }
                          }}
                          className="p-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] cursor-pointer"
                          aria-label={t("الآية السابقة", "Previous Ayah")}
                        >
                          <SkipForward className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const idx = activeAyahList.findIndex(
                              (a) => a.number === playingGlobalAyah
                            );
                            if (idx !== -1 && idx + 1 < activeAyahList.length) {
                              unlockRecitationAudioElement();
                              setPlayingGlobalAyah(activeAyahList[idx + 1].number);
                              setIsPlaying(true);
                            }
                          }}
                          className="p-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] cursor-pointer"
                          aria-label={t("الآية التالية", "Next Ayah")}
                        >
                          <SkipBack className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRepeatAyah((r) => !r)}
                          className={`p-1.5 rounded-lg border cursor-pointer ${
                            repeatAyah
                              ? "border-[#14532D] bg-[#14532D]/10 text-[#14532D]"
                              : "border-[#D6CEBE] dark:border-[#2D3733]"
                          }`}
                          aria-label={t("تكرار الآية", "Repeat Ayah")}
                        >
                          <Repeat className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <select
                      value={qariId}
                      onChange={(e) => setQariId(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] text-xs text-[#1C1917] dark:text-[#F2EFE9]"
                    >
                      {QARI_LIST.map((q) => (
                        <option key={q.id} value={q.id}>
                          {t("القارئ:", "Reciter:")} {lang === "en" ? q.nameEn : q.nameAr}
                        </option>
                      ))}
                    </select>
                  </div>

                  {(ttsError || audioError) && (
                    <p className="text-xs text-red-700 dark:text-red-400">
                      {audioError || ttsError}
                    </p>
                  )}
                </div>

                {/* Juz & Surah Search Index */}
                <div className="p-4 border-b border-[#E5DEC9] dark:border-[#242C29] space-y-2.5">
                  <div className="relative">
                    <Search
                      className={`w-4 h-4 text-[#78716C] absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                        lang === "en" ? "left-3" : "right-3"
                      }`}
                    />
                    <input
                      type="search"
                      value={surahSearch}
                      onChange={(e) => setSurahSearch(e.target.value)}
                      placeholder={t("ابحث باسم السورة...", "Search Surah name...")}
                      className={`w-full py-2 text-xs rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] ${
                        lang === "en" ? "pl-9 pr-3" : "pr-9 pl-3"
                      }`}
                    />
                  </div>

                  <select
                    value={activeJuzNumber}
                    onChange={(e) => {
                      const juzIdx = Number(e.target.value) - 1;
                      goToPage(JUZ_START_PAGES[juzIdx] ?? 1);
                      setControlsDrawerOpen(false);
                    }}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-xs"
                  >
                    {(lang === "en" ? JUZ_NAMES_EN : JUZ_NAMES_AR).map((name, idx) => (
                      <option key={name} value={idx + 1}>
                        {name} ({t("صفحة", "Page")} {fmtNum(JUZ_START_PAGES[idx])})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-[#E5DEC9]/60 dark:divide-[#242C29]">
                  {filteredSurahs.map((surah) => {
                    const startPage = SURAH_START_PAGES[surah.number] ?? 1;
                    const active = pageData?.ayahs.some((a) => a.surahNumber === surah.number);
                    return (
                      <button
                        key={surah.number}
                        type="button"
                        onClick={() => handleChooseSurahFromSidebar(surah.number)}
                        className={`w-full px-4 py-3 ${
                          lang === "en" ? "text-left" : "text-right"
                        } flex items-center justify-between gap-3 cursor-pointer ${
                          active
                            ? "bg-[#14532D]/[0.08] dark:bg-[#10B981]/15"
                            : "hover:bg-[#F3EFE6]/60 dark:hover:bg-[#1B221F]"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <span className="w-7 h-7 rounded-md border border-[#D6CEBE] dark:border-[#2D3733] flex items-center justify-center text-xs font-mono-nums">
                            {surah.number}
                          </span>
                          <div>
                            <p className="text-sm font-semibold font-serif-ar">
                              {lang === "en" ? surah.englishName : surah.name}
                            </p>
                            <p className="text-[11px] text-[#78716C]">
                              {surah.revelationType === "Meccan"
                                ? t("مكية", "Meccan")
                                : t("مدنية", "Medinan")}{" "}
                              · {fmtNum(surah.ayahsCount)} {t("آية", "Ayahs")}
                            </p>
                          </div>
                        </div>
                        <span className="text-xs text-[#78716C] font-mono-nums">
                          {t("ص", "p.")} {fmtNum(startPage)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* TAB 1B: BOOKMARKS (Two Boxes: Hifz & Reading) */}
            {drawerTab === "bookmarks" && (
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {/* Box 1: Hifz (Memorization) Bookmarks */}
                <section className="rounded-xl border border-[#855E2A]/40 dark:border-[#D4AF37]/35 bg-white dark:bg-[#151A18] overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-[#855E2A]/10 dark:bg-[#D4AF37]/10 border-b border-[#855E2A]/20 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Bookmark className="w-4 h-4 text-[#855E2A] dark:text-[#FBBF24]" />
                      <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                        {t("خانة الحفظ", "Hifz (Memorization)")}
                      </h3>
                      <span className="text-[11px] font-mono-nums px-1.5 py-0.5 rounded bg-[#855E2A]/15 text-[#855E2A] dark:text-[#FBBF24]">
                        {fmtNum(hifzBookmarks.length)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleCurrentPageBookmark("hifz")}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#855E2A] text-white hover:opacity-90 cursor-pointer"
                    >
                      {t("+ الصفحة الحالية", "+ Current Page")}
                    </button>
                  </div>

                  {hifzBookmarks.length === 0 ? (
                    <p className="p-4 text-xs text-[#78716C] dark:text-[#A8A29E] text-center">
                      {t(
                        "لا توجد علامات حفظ بعد. اضغط على أي آية أو زر «+ الصفحة الحالية» لإضافتها هنا.",
                        "No Hifz bookmarks yet. Tap any verse or '+ Current Page' to save one here."
                      )}
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E5DEC9]/70 dark:divide-[#242C29]">
                      {hifzBookmarks.map((b) => {
                        const sMeta = SURAHS_META.find((s) => s.number === b.surahNumber);
                        const pageNum = b.pageNumber ?? SURAH_START_PAGES[b.surahNumber] ?? 1;
                        return (
                          <div
                            key={`hifz-${b.surahNumber}-${b.ayahNumberInSurah}-${b.savedAt}`}
                            className="p-3 flex items-start justify-between gap-2 hover:bg-[#FBF9F5] dark:hover:bg-[#1B221F] transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => handleOpenBookmarkEntry(b)}
                              className={`flex-1 min-w-0 ${
                                lang === "en" ? "text-left" : "text-right"
                              } space-y-1 cursor-pointer`}
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-bold text-[#855E2A] dark:text-[#FBBF24]">
                                  {lang === "en" && sMeta ? sMeta.englishName : b.surahName} ·{" "}
                                  {t("آية", "Ayah")} {fmtNum(b.ayahNumberInSurah)}
                                </span>
                                <span className="font-mono-nums text-[11px] text-[#78716C] shrink-0">
                                  {t("صفحة", "p.")} {fmtNum(pageNum)}
                                </span>
                              </div>
                              {b.text && (
                                <p
                                  dir="rtl"
                                  className="font-quran text-sm text-[#1C1917] dark:text-[#F2EFE9] line-clamp-1 text-right"
                                >
                                  {b.text}
                                </p>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleBookmark({ ...b, category: "hifz" })}
                              aria-label={t("حذف العلامة", "Remove bookmark")}
                              className="p-1.5 rounded-md text-[#78716C] hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Box 2: Reading (Tilawah) Bookmarks */}
                <section className="rounded-xl border border-[#14532D]/35 dark:border-[#34D399]/30 bg-white dark:bg-[#151A18] overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-[#14532D]/10 dark:bg-[#10B981]/10 border-b border-[#14532D]/20 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-[#14532D] dark:text-[#34D399]" />
                      <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                        {t("خانة القراءة", "Reading Bookmarks")}
                      </h3>
                      <span className="text-[11px] font-mono-nums px-1.5 py-0.5 rounded bg-[#14532D]/15 text-[#14532D] dark:text-[#6EE7B7]">
                        {fmtNum(readingBookmarks.length)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleCurrentPageBookmark("reading")}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#14532D] text-white dark:bg-[#10B981] dark:text-[#052E16] hover:opacity-90 cursor-pointer"
                    >
                      {t("+ الصفحة الحالية", "+ Current Page")}
                    </button>
                  </div>

                  {readingBookmarks.length === 0 ? (
                    <p className="p-4 text-xs text-[#78716C] dark:text-[#A8A29E] text-center">
                      {t(
                        "لا توجد علامات قراءة بعد. اضغط على أي آية أو زر «+ الصفحة الحالية» لحفظ موضع القراءة.",
                        "No reading bookmarks yet. Tap any verse or '+ Current Page' to save your reading spot."
                      )}
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E5DEC9]/70 dark:divide-[#242C29]">
                      {readingBookmarks.map((b) => {
                        const sMeta = SURAHS_META.find((s) => s.number === b.surahNumber);
                        const pageNum = b.pageNumber ?? SURAH_START_PAGES[b.surahNumber] ?? 1;
                        return (
                          <div
                            key={`reading-${b.surahNumber}-${b.ayahNumberInSurah}-${b.savedAt}`}
                            className="p-3 flex items-start justify-between gap-2 hover:bg-[#FBF9F5] dark:hover:bg-[#1B221F] transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => handleOpenBookmarkEntry(b)}
                              className={`flex-1 min-w-0 ${
                                lang === "en" ? "text-left" : "text-right"
                              } space-y-1 cursor-pointer`}
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-bold text-[#14532D] dark:text-[#6EE7B7]">
                                  {lang === "en" && sMeta ? sMeta.englishName : b.surahName} ·{" "}
                                  {t("آية", "Ayah")} {fmtNum(b.ayahNumberInSurah)}
                                </span>
                                <span className="font-mono-nums text-[11px] text-[#78716C] shrink-0">
                                  {t("صفحة", "p.")} {fmtNum(pageNum)}
                                </span>
                              </div>
                              {b.text && (
                                <p
                                  dir="rtl"
                                  className="font-quran text-sm text-[#1C1917] dark:text-[#F2EFE9] line-clamp-1 text-right"
                                >
                                  {b.text}
                                </p>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleBookmark({ ...b, category: "reading" })}
                              aria-label={t("حذف العلامة", "Remove bookmark")}
                              className="p-1.5 rounded-md text-[#78716C] hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* TAB 2: AYAH SEARCH (Text + AI Semantic) */}
            {drawerTab === "search" && (
              <div className="flex-1 flex flex-col overflow-hidden">
                <div className="p-4 border-b border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] space-y-3">
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#F3EFE6] dark:bg-[#1B221F]">
                    <button
                      type="button"
                      onClick={() => setSearchMode("text")}
                      className={`py-1.5 px-2 text-xs font-semibold rounded-md flex items-center justify-center gap-1.5 cursor-pointer ${
                        searchMode === "text"
                          ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7]"
                          : "text-[#57534E] dark:text-[#A8A29E]"
                      }`}
                    >
                      <Search className="w-3.5 h-3.5" />
                      {t("بحث نصي", "Text Search")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSearchMode("semantic")}
                      className={`py-1.5 px-2 text-xs font-semibold rounded-md flex items-center justify-center gap-1.5 cursor-pointer ${
                        searchMode === "semantic"
                          ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7]"
                          : "text-[#57534E] dark:text-[#A8A29E]"
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {t("بحث بالمعنى (ذكي)", "AI Topic Search")}
                    </button>
                  </div>

                  {searchMode === "text" ? (
                    <>
                      <div className="relative">
                        <Search
                          className={`w-4 h-4 text-[#78716C] absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                            lang === "en" ? "left-3" : "right-3"
                          }`}
                        />
                        <input
                          ref={ayahSearchInputRef}
                          type="search"
                          value={ayahQuery}
                          onChange={(e) => setAyahQuery(e.target.value)}
                          placeholder={t(
                            "اكتب كلمة عربية أو إنجليزية أو 2:255...",
                            "Type English/Arabic words or 2:255..."
                          )}
                          className={`w-full py-2.5 text-sm rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D] ${
                            lang === "en" ? "pl-9 pr-3" : "pr-9 pl-3"
                          }`}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[#78716C]">
                        <span>
                          {t(
                            "مثال: يرفع ابراهيم · mercy · 2:255",
                            "Examples: patience · throne · 2:255"
                          )}
                        </span>
                        <span>
                          {offlinePagesCount >= 604 || offlineEnPagesCount >= 604
                            ? t("بحث محلي بدون نت", "Offline index ready")
                            : t("بحث شامل", "Full search")}
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <form onSubmit={handleSemanticSearchSubmit} className="flex gap-2">
                        <input
                          type="text"
                          value={semanticQuery}
                          onChange={(e) => setSemanticQuery(e.target.value)}
                          placeholder={t(
                            "مثال: آيات عن الصبر، بر الوالدين، الطمأنينة...",
                            "e.g., verses about patience, gratitude, mercy..."
                          )}
                          className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D]"
                        />
                        <button
                          type="submit"
                          disabled={semanticSearching || !semanticQuery.trim()}
                          className="px-3 py-2 rounded-lg bg-[#14532D] text-white dark:bg-[#10B981] dark:text-[#052E16] text-xs font-semibold disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          {semanticSearching ? t("يبحث...", "Searching...") : t("بحث ذكي", "AI Search")}
                        </button>
                      </form>
                      <div className="flex items-center justify-between text-[11px] text-[#78716C]">
                        <span>
                          {t(
                            "مدعوم بالذكاء الاصطناعي ومتحقق من نص المصحف",
                            "AI-powered & verified against Quranic text"
                          )}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {searchMode === "text" ? (
                  <div className="flex-1 overflow-y-auto divide-y divide-[#E5DEC9]/70 dark:divide-[#242C29]">
                    {ayahSearching ? (
                      <div className="p-8 flex flex-col items-center justify-center gap-2 text-xs text-[#57534E]">
                        <Loader2 className="w-5 h-5 animate-spin text-[#14532D]" />
                        <span>{t("جاري البحث في آيات القرآن الكريم...", "Searching Quran verses...")}</span>
                      </div>
                    ) : ayahSearchError ? (
                      <div className="p-6 text-center space-y-2">
                        <p className="text-xs text-red-700 dark:text-red-400">{ayahSearchError}</p>
                        {!isOnline && (
                          <button
                            type="button"
                            onClick={() => setDrawerTab("offline")}
                            className="text-xs font-semibold text-[#14532D] underline cursor-pointer"
                          >
                            {t("الانتقال إلى قسم التحميل بدون نت", "Go to Offline Downloads")}
                          </button>
                        )}
                      </div>
                    ) : !ayahQuery.trim() ? (
                      <div className="p-8 text-center space-y-2 text-xs text-[#78716C]">
                        <p className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                          {t(
                            "ابحث في جميع آيات القرآن الكريم (٦٬٢٣٦ آية)",
                            "Search all 6,236 verses of the Holy Quran"
                          )}
                        </p>
                        <p>
                          {t(
                            "اكتب أي كلمة عربية أو إنجليزية، أو اكتب رقم السورة والآية مثل",
                            "Enter Arabic or English keywords, or jump directly by Surah:Ayah such as"
                          )}{" "}
                          <span className="font-mono-nums">2:255</span>.
                        </p>
                      </div>
                    ) : ayahResults.length === 0 ? (
                      <div className="p-8 text-center text-xs text-[#78716C]">
                        {t(
                          `لا توجد نتائج مطابقة لـ «${ayahQuery}». جرب كلمات أقصر.`,
                          `No matching verses found for "${ayahQuery}". Try shorter keywords.`
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="px-4 py-2 bg-[#F3EFE6]/60 dark:bg-[#1B221F] text-[11px] text-[#57534E] dark:text-[#A8A29E] flex items-center justify-between">
                          <span>
                            {t("النتائج المعروضة:", "Showing:")} {fmtNum(ayahResults.length)}{" "}
                            {t("من", "of")} {fmtNum(ayahTotalMatches)}
                          </span>
                          <span>{t("اضغط للانتقال للآية", "Tap to open verse")}</span>
                        </div>
                        {ayahResults.map((res) => (
                          <button
                            key={res.number}
                            type="button"
                            onClick={() => handleSelectAyahSearchResult(res)}
                            className={`w-full p-4 ${
                              lang === "en" ? "text-left" : "text-right"
                            } hover:bg-[#F3EFE6]/70 dark:hover:bg-[#1B221F] transition-colors space-y-2 cursor-pointer`}
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-bold text-[#14532D] dark:text-[#6EE7B7]">
                                {lang === "en"
                                  ? `${res.surahEnglishName || res.surahName} · Ayah ${res.numberInSurah}`
                                  : `${res.surahName} · آية ${toArabicDigits(res.numberInSurah)}`}
                              </span>
                              <span className="font-mono-nums text-[#78716C]">
                                {t("صفحة", "Page")} {fmtNum(res.page)} · {t("جزء", "Juz")}{" "}
                                {fmtNum(res.juz)}
                              </span>
                            </div>
                            {res.text && (
                              <p
                                dir="rtl"
                                className="font-quran text-lg leading-relaxed text-[#1C1917] dark:text-[#F2EFE9] text-right"
                              >
                                {res.text}
                              </p>
                            )}
                            {res.translation && (lang === "en" || readingScript === "en" || !res.text || /[a-zA-Z]/.test(ayahQuery)) && (
                              <p
                                dir="ltr"
                                className="text-xs text-[#3F3A36] dark:text-[#D6D3D1] leading-relaxed text-left"
                              >
                                {res.translation}
                              </p>
                            )}
                            {res.tafsir && lang === "ar" && (
                              <p className="text-xs text-[#57534E] dark:text-[#A8A29E] line-clamp-2">
                                {res.tafsir}
                              </p>
                            )}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                ) : (
                  <div className="flex-1 overflow-y-auto divide-y divide-[#E5DEC9]/70 dark:divide-[#242C29]">
                    {semanticSearching ? (
                      <div className="p-8 flex flex-col items-center justify-center gap-2 text-xs text-[#57534E]">
                        <Loader2 className="w-5 h-5 animate-spin text-[#14532D]" />
                        <span>
                          {t(
                            "جاري البحث الموضوعي عن الآيات المتعلقة بالمعنى...",
                            "Searching verses by meaning & theme..."
                          )}
                        </span>
                      </div>
                    ) : semanticError ? (
                      <div className="p-6 text-center space-y-3">
                        <p className="text-xs text-red-700 dark:text-red-400">{semanticError}</p>
                      </div>
                    ) : semanticResults.length === 0 ? (
                      <div className="p-6 text-center space-y-3 text-xs text-[#78716C]">
                        <p className="font-semibold text-[#1C1917] dark:text-[#F2EFE9]">
                          {t(
                            "ابحث بالموضوع أو المعنى داخل القرآن الكريم",
                            "Search the Holy Quran by Topic or Meaning"
                          )}
                        </p>
                        <div className="flex flex-wrap justify-center gap-1.5">
                          {(lang === "en"
                            ? [
                                "Verses about patience and relief",
                                "Kindness to parents",
                                "Remembrance of Allah and peace of heart",
                                "Seeking forgiveness and repentance",
                              ]
                            : [
                                "آيات عن الصبر والفرج",
                                "بر الوالدين والإحسان إليهما",
                                "ذكر الله وطمأنينة القلب",
                                "الاستغفار والتوبة",
                              ]
                          ).map((sample) => (
                            <button
                              key={sample}
                              type="button"
                              onClick={() => setSemanticQuery(sample)}
                              className="px-2.5 py-1 rounded-md border border-[#D6CEBE] dark:border-[#2D3733] hover:border-[#14532D] text-[#1C1917] dark:text-[#F2EFE9] cursor-pointer"
                            >
                              {sample}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      semanticResults.map((res) => (
                        <button
                          key={res.number}
                          type="button"
                          onClick={() => handleSelectAyahSearchResult(res)}
                          className={`w-full p-4 ${
                            lang === "en" ? "text-left" : "text-right"
                          } hover:bg-[#F3EFE6]/70 dark:hover:bg-[#1B221F] transition-colors space-y-2 cursor-pointer`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold text-[#14532D] dark:text-[#6EE7B7]">
                              {lang === "en"
                                ? `${res.surahEnglishName || res.surahName} · Ayah ${res.numberInSurah}`
                                : `${res.surahName} · آية ${toArabicDigits(res.numberInSurah)}`}
                            </span>
                            <span className="font-mono-nums text-[#78716C]">
                              {t("صفحة", "Page")} {fmtNum(res.page)} · {t("جزء", "Juz")}{" "}
                              {fmtNum(res.juz)}
                            </span>
                          </div>
                          <p
                            dir="rtl"
                            className="font-quran text-lg leading-relaxed text-[#1C1917] dark:text-[#F2EFE9] text-right"
                          >
                            {res.text}
                          </p>
                          {res.reason && (
                            <p className="text-xs px-2.5 py-1.5 rounded-lg bg-[#14532D]/5 dark:bg-[#10B981]/10 text-[#14532D] dark:text-[#6EE7B7]">
                              {t("سبب الصلة:", "Relevance:")} {res.reason}
                            </p>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: OFFLINE MUSHAF, ENGLISH QURAN, TAFSIR & AUDIO DOWNLOAD MANAGER */}
            {drawerTab === "offline" && (
              <div className="flex-1 overflow-y-auto p-4 space-y-5">
                {/* Section 1: Arabic Mushaf + Tafsir + Search Index */}
                <section className="p-4 rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                        {t("المصحف والتفسير والبحث بدون نت", "Arabic Mushaf & Tafsir Offline")}
                      </h3>
                      <p className="text-xs text-[#57534E] dark:text-[#A8A29E] mt-0.5">
                        {t(
                          "٦٠٤ صفحة بالرسم العثماني + التفسير الميسر والوسيط لطنطاوي + فهرس البحث",
                          "604 Uthmani pages + Al-Muyassar & Al-Wasit (Tantawi) Tafsir + offline search"
                        )}
                      </p>
                    </div>
                    {offlinePagesCount >= 604 && (
                      <CheckCircle2 className="w-5 h-5 text-[#14532D] dark:text-[#34D399] shrink-0" />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#57534E] dark:text-[#A8A29E]">
                        {t("الحالة:", "Status:")}
                      </span>
                      <span className="font-semibold font-mono-nums text-[#14532D] dark:text-[#6EE7B7]">
                        {fmtNum(offlinePagesCount)} / {fmtNum(604)} {t("صفحة محفوظة", "pages saved")}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#F3EFE6] dark:bg-[#1B221F] overflow-hidden">
                      <div
                        className="h-full bg-[#14532D] dark:bg-[#10B981] transition-all duration-300"
                        style={{
                          width: `${Math.min(
                            100,
                            mushafDownloadProgress.active
                              ? mushafDownloadProgress.percent
                              : Math.round((offlinePagesCount / 604) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                    {mushafDownloadProgress.label && (
                      <p className="text-[11px] text-[#57534E] dark:text-[#A8A29E]">
                        {mushafDownloadProgress.label}
                      </p>
                    )}
                    {mushafDownloadProgress.error && (
                      <p className="text-xs text-red-700 dark:text-red-400">
                        {mushafDownloadProgress.error}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={mushafDownloadProgress.active || offlinePagesCount >= 604}
                      onClick={handleDownloadFullMushaf}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#14532D] text-white dark:bg-[#10B981] dark:text-[#052E16] disabled:opacity-50 cursor-pointer"
                    >
                      {mushafDownloadProgress.active ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {offlinePagesCount >= 604
                        ? t("المصحف والتفسير محمّل بالكامل", "Arabic Mushaf Downloaded")
                        : mushafDownloadProgress.active
                        ? t(
                            `جاري التحميل (${toArabicDigits(mushafDownloadProgress.percent)}٪)`,
                            `Downloading (${mushafDownloadProgress.percent}%)`
                          )
                        : t("تحميل المصحف والتفسير كاملاً", "Download Full Arabic Mushaf")}
                    </button>

                    {offlinePagesCount > 0 && !mushafDownloadProgress.active && (
                      <button
                        type="button"
                        onClick={handleClearOfflineMushaf}
                        title={t("حذف البيانات المحمّلة", "Delete downloaded data")}
                        className="p-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </section>

                {/* Section 2: English Quran Offline (Saheeh International) */}
                <section className="p-4 rounded-xl border border-[#855E2A]/40 dark:border-[#D4AF37]/30 bg-white dark:bg-[#151A18] space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                        {t(
                          "المصحف باللغة الإنجليزية بدون نت",
                          "English Quran Offline (Saheeh International)"
                        )}
                      </h3>
                      <p className="text-xs text-[#57534E] dark:text-[#A8A29E] mt-0.5">
                        {t(
                          "ترجمة معاني القرآن الكريم كاملة (٦٠٤ صفحة / ٦٬٢٣٦ آية) للقراءة والبحث بالإنجليزية دون اتصال",
                          "Complete English Quran translation (604 pages / 6,236 verses) for offline reading & search"
                        )}
                      </p>
                    </div>
                    {offlineEnPagesCount >= 604 && (
                      <CheckCircle2 className="w-5 h-5 text-[#14532D] dark:text-[#34D399] shrink-0" />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#57534E] dark:text-[#A8A29E]">
                        {t("الحالة:", "Status:")}
                      </span>
                      <span className="font-semibold font-mono-nums text-[#855E2A] dark:text-[#D4AF37]">
                        {fmtNum(offlineEnPagesCount)} / {fmtNum(604)} {t("صفحة محفوظة", "pages saved")}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#F3EFE6] dark:bg-[#1B221F] overflow-hidden">
                      <div
                        className="h-full bg-[#855E2A] dark:bg-[#D4AF37] transition-all duration-300"
                        style={{
                          width: `${Math.min(
                            100,
                            enDownloadProgress.active
                              ? enDownloadProgress.percent
                              : Math.round((offlineEnPagesCount / 604) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                    {enDownloadProgress.label && (
                      <p className="text-[11px] text-[#57534E] dark:text-[#A8A29E]">
                        {enDownloadProgress.label}
                      </p>
                    )}
                    {enDownloadProgress.error && (
                      <p className="text-xs text-red-700 dark:text-red-400">
                        {enDownloadProgress.error}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={enDownloadProgress.active || offlineEnPagesCount >= 604}
                      onClick={handleDownloadEnglishQuran}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#855E2A] text-white dark:bg-[#D4AF37] dark:text-[#1C1917] disabled:opacity-50 cursor-pointer"
                    >
                      {enDownloadProgress.active ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {offlineEnPagesCount >= 604
                        ? t("المصحف الإنجليزي محمّل بالكامل", "English Quran Downloaded")
                        : enDownloadProgress.active
                        ? t(
                            `جاري التحميل (${toArabicDigits(enDownloadProgress.percent)}٪)`,
                            `Downloading (${enDownloadProgress.percent}%)`
                          )
                        : t("تحميل المصحف باللغة الإنجليزية", "Download English Quran")}
                    </button>

                    {offlineEnPagesCount > 0 && !enDownloadProgress.active && (
                      <button
                        type="button"
                        onClick={handleClearOfflineEnglishQuran}
                        title={t("حذف المصحف الإنجليزي المحمّل", "Delete English Quran cache")}
                        className="p-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </section>

                {/* Section 3: Offline Qari Recitation Audio */}
                <section className="p-4 rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                      {t("التلاوة الصوتية بدون نت", "Offline Audio Recitation")}
                    </h3>
                    <p className="text-xs text-[#57534E] dark:text-[#A8A29E] mt-0.5">
                      {t(
                        "حمّل التلاوة بصوت القارئ للاستماع أثناء القراءة دون اتصال",
                        "Download verses by your preferred Qari to listen offline"
                      )}
                    </p>
                  </div>

                  <select
                    value={qariId}
                    onChange={(e) => setQariId(e.target.value)}
                    disabled={audioDownloadState.active}
                    className="w-full px-3 py-2 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] text-xs text-[#1C1917] dark:text-[#F2EFE9]"
                  >
                    {QARI_LIST.map((q) => (
                      <option key={q.id} value={q.id}>
                        {t("القارئ:", "Reciter:")}{" "}
                        {lang === "en" ? `${q.nameEn} (${q.styleEn})` : `${q.nameAr} (${q.styleAr})`}
                      </option>
                    ))}
                  </select>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#57534E] dark:text-[#A8A29E]">
                        {t("المحمّل للقارئ", "Cached for")}{" "}
                        ({lang === "en" ? currentQariOption.nameEn : currentQariOption.nameAr}):
                      </span>
                      <span className="font-semibold font-mono-nums text-[#14532D] dark:text-[#6EE7B7]">
                        {fmtNum(qariCachedSet.size)} / {fmtNum(6236)} {t("آية", "Ayahs")}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#F3EFE6] dark:bg-[#1B221F] overflow-hidden">
                      <div
                        className="h-full bg-[#855E2A] dark:bg-[#D4AF37] transition-all duration-300"
                        style={{
                          width: `${
                            audioDownloadState.active && audioDownloadState.total > 0
                              ? Math.round(
                                  (audioDownloadState.completed / audioDownloadState.total) * 100
                                )
                              : Math.round((qariCachedSet.size / 6236) * 100)
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  {audioDownloadState.active && (
                    <div className="p-3 rounded-lg bg-[#FBF9F5] dark:bg-[#0D1110] border border-[#E5DEC9] dark:border-[#242C29] space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#14532D] dark:text-[#6EE7B7]">
                          {audioDownloadState.label}
                        </span>
                        <span className="font-mono-nums">
                          {fmtNum(audioDownloadState.completed)} / {fmtNum(audioDownloadState.total)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleCancelAudioDownload}
                        className="w-full py-1.5 text-xs font-medium rounded-md border border-red-300 text-red-700 hover:bg-red-50 cursor-pointer"
                      >
                        {t("إيقاف التحميل المؤقت", "Pause Download")}
                      </button>
                    </div>
                  )}

                  {audioDownloadState.error && (
                    <p className="text-xs text-red-700 dark:text-red-400">
                      {audioDownloadState.error}
                    </p>
                  )}

                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      disabled={audioDownloadState.active || currentPageAyahNumbers.length === 0}
                      onClick={() =>
                        handleDownloadAudioScope(
                          t(`تلاوة صفحة ${toArabicDigits(currentPage)}`, `Page ${currentPage} Audio`),
                          currentPageAyahNumbers
                        )
                      }
                      className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] flex items-center justify-between disabled:opacity-50 cursor-pointer"
                    >
                      <span>
                        {t(
                          `تحميل تلاوة الصفحة الحالية (${toArabicDigits(currentPage)})`,
                          `Download Current Page (${currentPage})`
                        )}
                      </span>
                      <span className="font-mono-nums text-[#78716C]">
                        {fmtNum(countCachedIn(currentPageAyahNumbers))}/
                        {fmtNum(currentPageAyahNumbers.length)}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={audioDownloadState.active}
                      onClick={() =>
                        handleDownloadAudioScope(
                          t(
                            `تلاوة ${currentMeta.name}`,
                            `Surah ${currentMeta.englishName} Audio`
                          ),
                          currentSurahAyahNumbers
                        )
                      }
                      className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] flex items-center justify-between disabled:opacity-50 cursor-pointer"
                    >
                      <span>
                        {t(
                          `تحميل ${currentMeta.name} كاملة`,
                          `Download Full Surah ${currentMeta.englishName}`
                        )}
                      </span>
                      <span className="font-mono-nums text-[#78716C]">
                        {fmtNum(countCachedIn(currentSurahAyahNumbers))}/
                        {fmtNum(currentSurahAyahNumbers.length)}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={audioDownloadState.active}
                      onClick={() =>
                        handleDownloadAudioScope(
                          t(
                            `تلاوة ${JUZ_NAMES_AR[activeJuzNumber - 1] ?? `الجزء ${activeJuzNumber}`}`,
                            `${JUZ_NAMES_EN[activeJuzNumber - 1] ?? `Juz ${activeJuzNumber}`} Audio`
                          ),
                          currentJuzAyahNumbers
                        )
                      }
                      className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] flex items-center justify-between disabled:opacity-50 cursor-pointer"
                    >
                      <span>
                        {t(
                          `تحميل ${JUZ_NAMES_AR[activeJuzNumber - 1] ?? `الجزء ${activeJuzNumber}`}`,
                          `Download ${JUZ_NAMES_EN[activeJuzNumber - 1] ?? `Juz ${activeJuzNumber}`}`
                        )}
                      </span>
                      <span className="font-mono-nums text-[#78716C]">
                        {fmtNum(countCachedIn(currentJuzAyahNumbers))}/
                        {fmtNum(currentJuzAyahNumbers.length)}
                      </span>
                    </button>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={audioDownloadState.active || qariCachedSet.size >= 6236}
                        onClick={() =>
                          handleDownloadAudioScope(
                            t(
                              `المصحف الصوتي كاملاً (${currentQariOption.nameAr})`,
                              `Complete Audio Quran (${currentQariOption.nameEn})`
                            ),
                            getAllQuranGlobalAyahNumbers()
                          )
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#14532D] text-white dark:bg-[#10B981] dark:text-[#052E16] disabled:opacity-50 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {qariCachedSet.size >= 6236
                          ? t("المصحف الصوتي محمّل كاملاً", "Complete Audio Downloaded")
                          : t("تحميل المصحف الصوتي كاملاً", "Download Complete Audio Quran")}
                      </button>

                      {qariCachedSet.size > 0 && !audioDownloadState.active && (
                        <button
                          type="button"
                          onClick={handleClearQariAudio}
                          title={t("حذف صوتيات هذا القارئ", "Delete this reciter's audio")}
                          className="p-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </section>
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
};
