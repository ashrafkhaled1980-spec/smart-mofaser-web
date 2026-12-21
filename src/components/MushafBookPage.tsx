import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  Bookmark,
  Home,
  Image as ImageIcon,
  Languages,
  Maximize2,
  Menu,
  MessageSquareText,
  Minimize2,
  Pause,
  Play,
  Search,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { JUZ_NAMES_AR, JUZ_NAMES_EN, SURAHS_META } from "../data/surahs";
import type { BookmarkEntry, MushafPageAyah, MushafPageData, TafsirId } from "../types/islamic";
import { useLanguage } from "../utils/i18n";

interface MushafBookPageProps {
  pageData: MushafPageData | null;
  loading: boolean;
  error: string | null;
  pageNumber: number;
  flipDirection: "next" | "prev";
  fontScaleOffset: number;
  expandedWriting: boolean;
  readingScript: "ar" | "en";
  onToggleReadingScript: () => void;
  onToggleExpandedWriting: () => void;
  onNextPage: () => void;
  onPrevPage: () => void;
  onRetry: () => void;
  onOpenControlsDrawer: () => void;
  onOpenBookmarksDrawer: () => void;
  onOpenSearchDrawer: () => void;
  onExitToMain: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onEnsureFullscreen?: () => void;
  // Audio & Ayah interactions
  highlightedGlobalAyahNumber?: number | null;
  playingGlobalAyahNumber: number | null;
  isAudioPlaying: boolean;
  onPlayAyah: (ayah: MushafPageAyah) => void;
  onListenTafsirTts: (ayah: MushafPageAyah) => void;
  ttsActiveAyahNumber: number | null;
  tafsirEdition: TafsirId;
  onChangeTafsirEdition: (edition: TafsirId) => void;
  tafsirLoading?: boolean;
  bookmarks: BookmarkEntry[];
  onToggleBookmark: (entry: BookmarkEntry) => void;
  onAskScholarAboutAyah: (contextText: string) => void;
  onCreateArtFromAyah: (ayahText: string, surahName: string, ayahNum: number) => void;
}

interface MushafSectionGroup {
  surahNumber: number;
  surahName: string;
  surahEnglishName: string;
  startsSurah: boolean;
  ayahs: MushafPageAyah[];
}

interface TurningLeafState {
  id: number;
  pageNumber: number;
  sections: MushafSectionGroup[];
  fontSize: number;
  lineHeight: number | null;
  verseLineHeight: number | null;
  colWidth: number | null;
  wordSpacing: number;
  scaleX: number;
  direction: "next" | "prev";
  startAngle: number;
  readingScript: "ar" | "en";
}

export function toArabicDigits(num: number): string {
  return String(num).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)] ?? d);
}

function cleanAyahText(ayah: MushafPageAyah): string {
  const normalized = ayah.text
    .replace(/\uFEFF/g, "")
    .replace(/\u06DF/g, "\u06E0")
    .replace(/\u06EB/g, "\u06EC")
    .replace(/\u06E4/g, "\u0653")
    .replace(/\u06E3/g, "\u06DC")
    .replace(
      /([\u0626\u0628\u062A-\u062C\u062D\u062E\u0633-\u063A\u0641-\u0647\u0649\u064A][\u064B-\u065F\u0670]*)\u06E6(?=[\u0621-\u064A\u0671])/g,
      "$1\u0640\u06E7"
    )
    .trim();

  if (ayah.surahNumber !== 1 && ayah.surahNumber !== 9 && ayah.numberInSurah === 1) {
    const bismillahVariants = [
      "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ ",
      "بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ ",
      "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ ",
      "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ",
      "بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ",
    ];
    for (const prefix of bismillahVariants) {
      if (normalized.startsWith(prefix)) {
        return normalized.slice(prefix.length).trim();
      }
    }
  }
  return normalized;
}

const AyahMedallion: React.FC<{ num: number; active?: boolean }> = ({ num, active }) => (
  <span
    className={`inline-flex items-center justify-center relative mx-[1px] sm:mx-0.5 select-none ${
      active ? "text-[#14532D]" : "text-[#6D4726]"
    }`}
    style={{ width: "0.96em", height: "0.98em", verticalAlign: "-0.15em", textShadow: "none" }}
  >
    <svg viewBox="0 0 32 38" className="w-full h-full" aria-hidden="true">
      <path
        d="M16 2 C21 7, 29 11, 29 19 C29 27, 21 31, 16 36 C11 31, 3 27, 3 19 C3 11, 11 7, 16 2 Z"
        fill={active ? "rgba(20, 83, 45, 0.14)" : "rgba(232, 214, 178, 0.35)"}
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <ellipse
        cx="16"
        cy="19"
        rx="9.5"
        ry="11.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.9"
      />
      <circle cx="16" cy="4.5" r="1.2" fill="currentColor" />
      <circle cx="16" cy="33.5" r="1.2" fill="currentColor" />
    </svg>
    <span className="absolute inset-0 flex items-center justify-center font-serif-ar font-bold text-[0.43em] leading-none pt-0.5 text-[#000000]">
      {toArabicDigits(num)}
    </span>
  </span>
);

const SIDE_BORDER_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='48' viewBox='0 0 24 48'%3E%3Crect width='24' height='48' fill='%23E7D4B5'/%3E%3Cpath d='M0 0 Q12 12 24 0 M0 48 Q12 36 24 48' fill='none' stroke='%23593315' stroke-width='1.1'/%3E%3Cpath d='M2 12 C8 4, 16 4, 22 12 C22 20, 22 28, 22 36 C16 44, 8 44, 2 36 C2 28, 2 20, 2 12 Z' fill='%23C9975B' stroke='%234A2810' stroke-width='1'/%3E%3Cpath d='M5 14 C9 8, 15 8, 19 14 L19 34 C15 40, 9 40, 5 34 Z' fill='%23F4E7CF' stroke='%236B401E' stroke-width='0.8'/%3E%3Cg transform='translate(12,24)'%3E%3Ccircle cx='0' cy='-5.5' r='3' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='5' cy='-2.5' r='3' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='5' cy='2.5' r='3' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='0' cy='5.5' r='3' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='-5' cy='2.5' r='3' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='-5' cy='-2.5' r='3' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='0' cy='0' r='2.6' fill='%23E0AD48' stroke='%234A2810' stroke-width='0.6'/%3E%3C/g%3E%3Ccircle cx='12' cy='2' r='2.2' fill='%23D89E44' stroke='%234A2810' stroke-width='0.7'/%3E%3Ccircle cx='12' cy='46' r='2.2' fill='%23D89E44' stroke='%234A2810' stroke-width='0.7'/%3E%3C/svg%3E")`;

const TOP_BOTTOM_BORDER_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='56' height='32' viewBox='0 0 56 32'%3E%3Crect width='56' height='32' fill='%23E7D4B5'/%3E%3Cpath d='M0 3 C10 14, 10 18, 0 29 M56 3 C46 14, 46 18, 56 29' fill='none' stroke='%23593315' stroke-width='1.1'/%3E%3Cpath d='M10 3 C20 2, 36 2, 46 3 C51 10, 51 22, 46 29 C36 30, 20 30, 10 29 C5 22, 5 10, 10 3 Z' fill='%23C9975B' stroke='%234A2810' stroke-width='1'/%3E%3Cpath d='M13 6 C21 5, 35 5, 43 6 C47 11, 47 21, 43 26 C35 27, 21 27, 13 26 C9 21, 9 11, 13 6 Z' fill='%23F4E7CF' stroke='%236B401E' stroke-width='0.8'/%3E%3Cg transform='translate(28,16)'%3E%3Ccircle cx='0' cy='-5.5' r='3.2' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='5.5' cy='-2.5' r='3.2' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='5.5' cy='2.5' r='3.2' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='0' cy='5.5' r='3.2' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='-5.5' cy='2.5' r='3.2' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='-5.5' cy='-2.5' r='3.2' fill='%239A77B2' stroke='%234A2810' stroke-width='0.6'/%3E%3Ccircle cx='0' cy='0' r='2.8' fill='%23E0AD48' stroke='%234A2810' stroke-width='0.6'/%3E%3C/g%3E%3Ccircle cx='2' cy='16' r='2.4' fill='%23D89E44' stroke='%234A2810' stroke-width='0.7'/%3E%3Ccircle cx='54' cy='16' r='2.4' fill='%23D89E44' stroke='%234A2810' stroke-width='0.7'/%3E%3C/svg%3E")`;

export const MushafBookPage: React.FC<MushafBookPageProps> = ({
  pageData,
  loading,
  error,
  pageNumber,
  flipDirection,
  fontScaleOffset,
  expandedWriting,
  readingScript,
  onToggleReadingScript,
  onToggleExpandedWriting,
  onNextPage,
  onPrevPage,
  onRetry,
  onOpenControlsDrawer,
  onOpenBookmarksDrawer,
  onOpenSearchDrawer,
  onExitToMain,
  isFullscreen = false,
  onToggleFullscreen,
  onEnsureFullscreen,
  highlightedGlobalAyahNumber,
  playingGlobalAyahNumber,
  isAudioPlaying,
  onPlayAyah,
  onListenTafsirTts,
  ttsActiveAyahNumber,
  tafsirEdition,
  onChangeTafsirEdition,
  tafsirLoading = false,
  bookmarks,
  onToggleBookmark,
  onAskScholarAboutAyah,
  onCreateArtFromAyah,
}) => {
  const { lang, t } = useLanguage();
  const [selectedAyah, setSelectedAyah] = useState<MushafPageAyah | null>(null);
  const [ribbonMenuOpen, setRibbonMenuOpen] = useState(false);
  const [fittedFontSize, setFittedFontSize] = useState<number>(22);
  const [fittedLineHeight, setFittedLineHeight] = useState<number | null>(null);
  const [fittedVerseLineHeight, setFittedVerseLineHeight] = useState<number | null>(null);
  const [fittedColWidth, setFittedColWidth] = useState<number | null>(null);
  const [fittedWordSpacing, setFittedWordSpacing] = useState<number>(0);
  const [fittedScaleX, setFittedScaleX] = useState<number>(1);
  const [viewportTick, setViewportTick] = useState(0);
  const [turningLeaf, setTurningLeaf] = useState<TurningLeafState | null>(null);

  const swipeRootRef = useRef<HTMLDivElement | null>(null);
  const slideTrackRef = useRef<HTMLDivElement | null>(null);
  const curlShadowRef = useRef<HTMLDivElement | null>(null);
  const pageContainerRef = useRef<HTMLDivElement | null>(null);
  const pageContentRef = useRef<HTMLDivElement | null>(null);

  const prevRenderedRef = useRef<{
    pageNumber: number;
    sections: MushafSectionGroup[];
    fontSize: number;
    lineHeight: number | null;
    verseLineHeight: number | null;
    colWidth: number | null;
    wordSpacing: number;
    scaleX: number;
    readingScript: "ar" | "en";
  } | null>(null);
  const releaseAngleRef = useRef<number>(0);

  const callbacksRef = useRef({
    onNextPage,
    onPrevPage,
    onToggleExpandedWriting,
    pageNumber,
    flipDirection,
  });
  callbacksRef.current = {
    onNextPage,
    onPrevPage,
    onToggleExpandedWriting,
    pageNumber,
    flipDirection,
  };

  const suppressClickUntilRef = useRef<number>(0);
  const suppressDblClickUntilRef = useRef<number>(0);
  const lastTapTimeRef = useRef<number>(0);

  const isMobileLandscape =
    typeof window !== "undefined" &&
    window.innerWidth > window.innerHeight &&
    Math.min(window.innerWidth, window.innerHeight) < 560;

  const headerInfo = useMemo(() => {
    const isEnHeader = lang === "en" || readingScript === "en";
    if (!pageData || pageData.ayahs.length === 0) {
      return {
        juzLabel: isEnHeader ? "Juz 1" : "الجُزْءُ الأَوَّلُ",
        surahLabel: isEnHeader ? "The Holy Quran" : "المُصحَفُ الشَّرِيفُ",
      };
    }
    const first = pageData.ayahs[0];
    const juzName = isEnHeader
      ? JUZ_NAMES_EN[first.juz - 1] ?? `Juz ${first.juz}`
      : JUZ_NAMES_AR[first.juz - 1] ?? `الجُزْءُ ${toArabicDigits(first.juz)}`;
    const firstMeta = SURAHS_META.find((s) => s.number === first.surahNumber);
    const surahLabel = isEnHeader
      ? first.surahEnglishName || firstMeta?.englishName || first.surahName
      : first.surahName;
    return {
      juzLabel: juzName,
      surahLabel,
    };
  }, [pageData, lang, readingScript]);

  const sections = useMemo(() => {
    if (!pageData) return [];
    const groups: MushafSectionGroup[] = [];

    for (const ayah of pageData.ayahs) {
      const meta = SURAHS_META.find((s) => s.number === ayah.surahNumber);
      const surahEnglishName = ayah.surahEnglishName || meta?.englishName || ayah.surahName;
      const lastGroup = groups[groups.length - 1];
      if (!lastGroup || lastGroup.surahNumber !== ayah.surahNumber) {
        groups.push({
          surahNumber: ayah.surahNumber,
          surahName: ayah.surahName,
          surahEnglishName,
          startsSurah: ayah.numberInSurah === 1,
          ayahs: [ayah],
        });
      } else {
        lastGroup.ayahs.push(ayah);
      }
    }
    return groups;
  }, [pageData]);

  useLayoutEffect(() => {
    setSelectedAyah(null);
    if (pageContainerRef.current) {
      pageContainerRef.current.scrollTop = 0;
    }
    const prev = prevRenderedRef.current;
    if (prev && prev.pageNumber !== pageNumber && prev.sections.length > 0) {
      const leafId = Date.now() + Math.random();
      const startAngle = releaseAngleRef.current;
      releaseAngleRef.current = 0;
      setTurningLeaf({
        id: leafId,
        pageNumber: prev.pageNumber,
        sections: prev.sections,
        fontSize: prev.fontSize,
        lineHeight: prev.lineHeight,
        verseLineHeight: prev.verseLineHeight,
        colWidth: prev.colWidth,
        wordSpacing: prev.wordSpacing,
        scaleX: prev.scaleX,
        direction: callbacksRef.current.flipDirection,
        startAngle,
        readingScript: prev.readingScript,
      });
      const timer = window.setTimeout(() => {
        setTurningLeaf((cur) => (cur?.id === leafId ? null : cur));
      }, 450);
      return () => window.clearTimeout(timer);
    }
    releaseAngleRef.current = 0;
  }, [pageNumber]);

  useEffect(() => {
    if (!loading && !error && sections.length > 0) {
      prevRenderedRef.current = {
        pageNumber,
        sections,
        fontSize: fittedFontSize,
        lineHeight: fittedLineHeight,
        verseLineHeight: fittedVerseLineHeight,
        colWidth: fittedColWidth,
        wordSpacing: fittedWordSpacing,
        scaleX: fittedScaleX,
        readingScript,
      };
    }
  }, [
    pageNumber,
    loading,
    error,
    sections,
    fittedFontSize,
    fittedLineHeight,
    fittedVerseLineHeight,
    fittedColWidth,
    fittedWordSpacing,
    fittedScaleX,
    readingScript,
  ]);

  useEffect(() => {
    if (!highlightedGlobalAyahNumber || !pageData) return;
    const match = pageData.ayahs.find((a) => a.number === highlightedGlobalAyahNumber);
    if (match) {
      setSelectedAyah(match);
    }
  }, [highlightedGlobalAyahNumber, pageData]);

  useLayoutEffect(() => {
    let active = true;
    const bump = () => {
      if (active) setViewportTick((tick) => tick + 1);
    };
    document.fonts?.ready?.then(bump);
    const container = pageContainerRef.current;
    const ro =
      container && typeof ResizeObserver !== "undefined" ? new ResizeObserver(bump) : null;
    if (container && ro) ro.observe(container);
    window.addEventListener("resize", bump);
    window.addEventListener("orientationchange", bump);
    window.visualViewport?.addEventListener("resize", bump);
    return () => {
      active = false;
      ro?.disconnect();
      window.removeEventListener("resize", bump);
      window.removeEventListener("orientationchange", bump);
      window.visualViewport?.removeEventListener("resize", bump);
    };
  }, []);

  useLayoutEffect(() => {
    if (loading || error || !pageData) return;
    const container = pageContainerRef.current;
    const content = pageContentRef.current;
    if (!container || !content) return;

    if (readingScript === "en") {
      // English prose uses readable fixed/scaled typography with smooth vertical scroll if dense
      const enSize = Math.max(12, Math.min(20, 15 + Math.round(fontScaleOffset * 0.5)));
      content.style.width = "";
      setFittedColWidth(null);
      setFittedLineHeight(null);
      setFittedVerseLineHeight(null);
      setFittedWordSpacing(0);
      setFittedScaleX(1);
      setFittedFontSize(enSize);
      return;
    }

    const cs = window.getComputedStyle(container);
    const innerH =
      container.clientHeight -
      parseFloat(cs.paddingTop || "0") -
      parseFloat(cs.paddingBottom || "0");
    const innerW =
      container.clientWidth -
      parseFloat(cs.paddingLeft || "0") -
      parseFloat(cs.paddingRight || "0");

    if (innerH <= 60 || innerW <= 120) return;

    const prevFontSize = content.style.fontSize;
    const prevWidth = content.style.width;
    const prevLineHeight = content.style.lineHeight;
    const prevMinHeight = content.style.minHeight;
    content.style.minHeight = "";

    const isLandscape = typeof window !== "undefined" && window.innerWidth > window.innerHeight;
    const isPhoneLandscape = isLandscape && Math.min(window.innerWidth, window.innerHeight) < 560;
    const isMobilePortrait = !isLandscape && container.clientWidth < 540;

    // Mobile Landscape: fill full screen width with large, clear, non-overlapping text and smooth vertical scroll
    if (isPhoneLandscape) {
      const targetLandscapeFont = Math.max(
        20,
        Math.min(44, (pageNumber <= 2 ? 32 : 29) + fontScaleOffset)
      );
      content.style.fontSize = prevFontSize;
      content.style.width = prevWidth;
      content.style.lineHeight = prevLineHeight;
      content.style.minHeight = prevMinHeight;
      setFittedColWidth(innerW);
      setFittedLineHeight(null);
      setFittedVerseLineHeight(null);
      setFittedWordSpacing(0);
      setFittedScaleX(1);
      setFittedFontSize(targetLandscapeFont);
      return;
    }

    // Pages 1 & 2 are the ornate opening pages of the Madinah Mushaf
    if (pageNumber <= 2) {
      const colW = isMobilePortrait
        ? innerW
        : Math.min(innerW, Math.max(Math.min(innerW, 300), Math.round(innerH * 0.68)));
      content.style.width = `${colW}px`;
      content.style.lineHeight = "";
      let low = isMobilePortrait ? 20 : 12;
      let high = Math.max(22, Math.min(54, (expandedWriting ? 48 : 38) + fontScaleOffset));
      let best = low;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        content.style.fontSize = `${mid}px`;
        if (content.scrollHeight <= innerH - 10) {
          best = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      content.style.fontSize = prevFontSize;
      content.style.width = prevWidth;
      content.style.lineHeight = prevLineHeight;
      content.style.minHeight = prevMinHeight;
      setFittedColWidth(colW);
      setFittedLineHeight(null);
      setFittedVerseLineHeight(null);
      setFittedWordSpacing(0);
      setFittedScaleX(1);
      setFittedFontSize(best);
      return;
    }

    // Standard Madinah Mushaf (Pages 3–604): strictly 15 lines per page on ALL screens
    const lineSlot = Math.max(20, Math.floor((innerH - 2) / 15));
    const targetHeight = lineSlot * 15;

    // Calibrate CSS line-height so Android WebView textZoom (e.g. 0.85x / 0.9x / 1.15x)
    // still renders each Quran text line at exact `lineSlot` pixels, guaranteeing strictly 15 lines.
    let calibratedVerseLineHeight = lineSlot;
    try {
      const probe = document.createElement("div");
      probe.className = "font-quran";
      probe.style.position = "absolute";
      probe.style.visibility = "hidden";
      probe.style.pointerEvents = "none";
      probe.style.lineHeight = `${lineSlot}px`;
      probe.style.fontSize = "22px";
      probe.style.margin = "0";
      probe.style.padding = "0";
      probe.innerHTML = "<span>ب</span><br/><span>ب</span>";
      content.appendChild(probe);
      const measuredH = probe.getBoundingClientRect().height;
      content.removeChild(probe);
      const oneLine = measuredH / 2;
      if (oneLine > 10 && Math.abs(oneLine - lineSlot) > 0.35) {
        calibratedVerseLineHeight = Math.round((lineSlot * (lineSlot / oneLine)) * 100) / 100;
      }
    } catch {
      calibratedVerseLineHeight = lineSlot;
    }

    const verseEls = Array.from(content.querySelectorAll<HTMLElement>("[data-mushaf-verses='true']"));
    const slotEls = Array.from(content.querySelectorAll<HTMLElement>("[data-mushaf-slot='true']"));
    const prevVerseStyles = verseEls.map((el) => ({
      lh: el.style.lineHeight,
      ws: el.style.wordSpacing,
    }));
    const prevSlotHeights = slotEls.map((el) => ({ h: el.style.height, lh: el.style.lineHeight }));

    const setWordSpacing = (wsPx: number) => {
      verseEls.forEach((el) => {
        el.style.wordSpacing = wsPx !== 0 ? `${wsPx}px` : "";
      });
    };

    verseEls.forEach((el) => {
      el.style.lineHeight = `${calibratedVerseLineHeight}px`;
      el.style.wordSpacing = "";
    });
    slotEls.forEach((el) => {
      el.style.height = `${lineSlot}px`;
      el.style.lineHeight = `${calibratedVerseLineHeight}px`;
    });

    const maxFont = Math.min(46, Math.max(16, Math.floor(lineSlot * 0.78) + Math.max(0, fontScaleOffset)));

    const fitFontForWidth = (w: number, minF = 10, wsPx = 0): number => {
      content.style.width = `${w}px`;
      setWordSpacing(wsPx);
      let lo = Math.round(minF * 4);
      let hi = Math.round(maxFont * 4);
      let bestQuarter = lo;
      while (lo <= hi) {
        const midQ = Math.floor((lo + hi) / 2);
        content.style.fontSize = `${midQ / 4}px`;
        if (content.scrollHeight <= targetHeight + 1) {
          bestQuarter = midQ;
          lo = midQ + 1;
        } else {
          hi = midQ - 1;
        }
      }
      return bestQuarter / 4;
    };

    const fitWordSpacingTo15 = (
      fontPx: number,
      w: number,
      minWsPx = 0
    ): { lines: number; ws: number } => {
      content.style.width = `${w}px`;
      content.style.fontSize = `${fontPx}px`;
      setWordSpacing(minWsPx);
      const baseLines = Math.round(content.scrollHeight / lineSlot);
      if (baseLines === 15) return { lines: 15, ws: minWsPx };

      let loWs = Math.round(minWsPx * 4);
      let hiWs = Math.max(16, Math.round(fontPx * 0.9)) * 4;
      let bestWsQ = loWs;
      let bestLines = baseLines;
      while (loWs <= hiWs) {
        const midQ = Math.floor((loWs + hiWs) / 2);
        setWordSpacing(midQ / 4);
        const h = content.scrollHeight;
        const lines = Math.round(h / lineSlot);
        if (h <= targetHeight + 1 && lines <= 15) {
          bestWsQ = midQ;
          bestLines = lines;
          if (lines === 15) {
            hiWs = midQ - 1;
          } else {
            loWs = midQ + 1;
          }
        } else {
          hiWs = midQ - 1;
        }
      }
      const ws = bestWsQ / 4;
      setWordSpacing(ws);
      return { lines: bestLines, ws };
    };

    let chosenColW = innerW;
    let bestFont = 22;
    let chosenWordSpacing = 0;
    let chosenScaleX = 1;

    if (isMobilePortrait) {
      // Portrait Mobile (< 540px): strictly 15 lines while keeping the enlarged mobile font size (~24px)
      const targetMobileFont =
        fontScaleOffset < 0
          ? Math.max(15, 23 + fontScaleOffset)
          : Math.min(maxFont, 24 + fontScaleOffset);

      bestFont = fitFontForWidth(innerW, 10, 0);
      if (bestFont >= targetMobileFont) {
        chosenColW = innerW;
        chosenScaleX = 1;
        if (fontScaleOffset === 0) {
          let attempt = fitWordSpacingTo15(bestFont, chosenColW, 0);
          chosenWordSpacing = attempt.ws;
          if (attempt.lines < 15) {
            setWordSpacing(0);
            const minNarrowW = Math.max(Math.min(innerW, 250), Math.round(innerW * 0.84));
            let loW = minNarrowW;
            let hiW = chosenColW;
            let targetW = chosenColW;
            while (loW <= hiW) {
              const midW = Math.floor((loW + hiW) / 2);
              content.style.width = `${midW}px`;
              content.style.fontSize = `${bestFont}px`;
              const lines = Math.round(content.scrollHeight / lineSlot);
              if (content.scrollHeight <= targetHeight + 1 && lines <= 15) {
                if (lines === 15) {
                  targetW = midW;
                  loW = midW + 1;
                } else {
                  hiW = midW - 1;
                }
              } else {
                loW = midW + 1;
              }
            }
            chosenColW = targetW;
            bestFont = fitFontForWidth(chosenColW, 10, 0);
            attempt = fitWordSpacingTo15(bestFont, chosenColW, 0);
            chosenWordSpacing = attempt.ws;
          }
        }
      } else {
        const tightWs = -1.4;
        const tightBest = fitFontForWidth(innerW, 10, tightWs);
        if (tightBest >= targetMobileFont) {
          chosenColW = innerW;
          bestFont = tightBest;
          chosenScaleX = 1;
          const attempt = fitWordSpacingTo15(bestFont, chosenColW, tightWs);
          chosenWordSpacing = attempt.ws;
        } else {
          // Gently widen layout width and balance via subtle scaleX (0.80..1.0) so all 15 lines stay at targetMobileFont
          setWordSpacing(tightWs);
          content.style.fontSize = `${targetMobileFont}px`;
          let loS = 800;
          let hiS = 1000;
          let bestS = 800;
          let fittedAtTarget = false;
          while (loS <= hiS) {
            const midS = Math.floor((loS + hiS) / 2);
            const s = midS / 1000;
            const testW = Math.round(innerW / s);
            content.style.width = `${testW}px`;
            if (content.scrollHeight <= targetHeight + 1) {
              bestS = midS;
              fittedAtTarget = true;
              loS = midS + 1;
            } else {
              hiS = midS - 1;
            }
          }

          chosenScaleX = bestS / 1000;
          chosenColW = Math.round(innerW / chosenScaleX);
          if (fittedAtTarget) {
            bestFont = targetMobileFont;
          } else {
            bestFont = fitFontForWidth(chosenColW, 14, tightWs);
          }
          const attempt = fitWordSpacingTo15(bestFont, chosenColW, tightWs);
          chosenWordSpacing = attempt.ws;
        }
      }
    } else {
      // Tablet / Landscape / Desktop: keep exact classic Madinah 15-line layout untouched
      const idealBookW = isLandscape
        ? innerW - 12
        : Math.round(targetHeight * (expandedWriting ? 0.88 : 0.76)) +
          Math.max(0, fontScaleOffset) * 24;
      chosenColW = isLandscape ? innerW - 12 : Math.min(innerW, Math.max(Math.min(innerW, 280), idealBookW));

      bestFont = fitFontForWidth(chosenColW, 10, 0);
      content.style.width = `${chosenColW}px`;
      content.style.fontSize = `${bestFont}px`;

      if (content.scrollHeight > targetHeight + 1 && chosenColW < innerW) {
        chosenColW = innerW;
        bestFont = fitFontForWidth(chosenColW, 9.5, 0);
        content.style.width = `${chosenColW}px`;
        content.style.fontSize = `${bestFont}px`;
      }

      if (fontScaleOffset === 0) {
        let attempt = fitWordSpacingTo15(bestFont, chosenColW, 0);
        chosenWordSpacing = attempt.ws;

        if (attempt.lines < 15) {
          setWordSpacing(0);
          const minNarrowW = Math.max(Math.min(innerW, 210), Math.round(chosenColW * 0.64));
          let loW = minNarrowW;
          let hiW = chosenColW;
          let targetW = chosenColW;
          while (loW <= hiW) {
            const midW = Math.floor((loW + hiW) / 2);
            content.style.width = `${midW}px`;
            content.style.fontSize = `${bestFont}px`;
            const lines = Math.round(content.scrollHeight / lineSlot);
            if (content.scrollHeight <= targetHeight + 1 && lines <= 15) {
              if (lines === 15) {
                targetW = midW;
                loW = midW + 1;
              } else {
                hiW = midW - 1;
              }
            } else {
              loW = midW + 1;
            }
          }
          chosenColW = targetW;
          bestFont = fitFontForWidth(chosenColW, 10, 0);
          attempt = fitWordSpacingTo15(bestFont, chosenColW, 0);
          chosenWordSpacing = attempt.ws;
        }
      }
    }

    content.style.fontSize = prevFontSize;
    content.style.width = prevWidth;
    content.style.lineHeight = prevLineHeight;
    content.style.minHeight = prevMinHeight;
    verseEls.forEach((el, idx) => {
      el.style.lineHeight = prevVerseStyles[idx].lh;
      el.style.wordSpacing = prevVerseStyles[idx].ws;
    });
    slotEls.forEach((el, idx) => {
      el.style.height = prevSlotHeights[idx].h;
      el.style.lineHeight = prevSlotHeights[idx].lh;
    });

    setFittedColWidth(chosenColW);
    setFittedLineHeight(lineSlot);
    setFittedVerseLineHeight(calibratedVerseLineHeight);
    setFittedWordSpacing(chosenWordSpacing);
    setFittedScaleX(chosenScaleX);
    setFittedFontSize(bestFont);
  }, [pageData, loading, error, pageNumber, expandedWriting, fontScaleOffset, viewportTick, readingScript]);

  // Non-passive native touch & mouse swipe listeners so browsers/iframes never hijack horizontal flips
  useEffect(() => {
    const prevHtmlOverscrollX = document.documentElement.style.overscrollBehaviorX;
    const prevHtmlOverscrollY = document.documentElement.style.overscrollBehaviorY;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverscrollX = document.body.style.overscrollBehaviorX;
    const prevBodyOverscrollY = document.body.style.overscrollBehaviorY;
    const prevBodyOverflow = document.body.style.overflow;

    document.documentElement.style.overscrollBehaviorX = "none";
    document.documentElement.style.overscrollBehaviorY = "none";
    document.documentElement.style.overflow = "hidden";
    document.body.style.overscrollBehaviorX = "none";
    document.body.style.overscrollBehaviorY = "none";
    document.body.style.overflow = "hidden";
    window.scrollTo(0, 0);

    const el = swipeRootRef.current;
    if (!el) {
      return () => {
        document.documentElement.style.overscrollBehaviorX = prevHtmlOverscrollX;
        document.documentElement.style.overscrollBehaviorY = prevHtmlOverscrollY;
        document.documentElement.style.overflow = prevHtmlOverflow;
        document.body.style.overscrollBehaviorX = prevBodyOverscrollX;
        document.body.style.overscrollBehaviorY = prevBodyOverscrollY;
        document.body.style.overflow = prevBodyOverflow;
      };
    }

    const touchState = {
      active: false,
      startX: 0,
      startY: 0,
      lastX: 0,
      lastY: 0,
      startTime: 0,
      moved: false,
    };

    const mouseState = {
      active: false,
      startX: 0,
      startY: 0,
      lastX: 0,
      startTime: 0,
      moved: false,
    };

    let currentDragAngle = 0;
    let lastTouchTimestamp = 0;

    const setPageCurl = (dx: number, animate: boolean) => {
      const track = slideTrackRef.current;
      const shadow = curlShadowRef.current;
      if (!track) return;

      const curPage = callbacksRef.current.pageNumber;
      const atBoundary = (dx > 0 && curPage >= 604) || (dx < 0 && curPage <= 1);
      const width = Math.max(300, el.clientWidth || 380);
      const effectiveDx = atBoundary ? dx * 0.16 : dx;
      const rawAngle = (effectiveDx / width) * 95;
      const clampedAngle = Math.max(-68, Math.min(68, rawAngle));
      currentDragAngle = clampedAngle;

      if (dx === 0) {
        track.style.transition = animate ? "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)" : "none";
        track.style.transform = "perspective(1600px) rotateY(0deg)";
        if (shadow) {
          shadow.style.transition = animate ? "opacity 220ms ease-out" : "none";
          shadow.style.opacity = "0";
        }
        return;
      }

      track.style.transition = animate ? "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)" : "none";
      track.style.transformOrigin = dx > 0 ? "right center" : "left center";
      track.style.transform = `perspective(1600px) rotateY(${clampedAngle}deg)`;

      if (shadow) {
        const intensity = Math.min(0.45, (Math.abs(clampedAngle) / 68) * 0.45);
        shadow.style.transition = "none";
        shadow.style.background =
          dx > 0
            ? "linear-gradient(to left, rgba(60,34,14,0.22) 0%, rgba(255,252,245,0.28) 28%, rgba(60,34,14,0.16) 72%, rgba(0,0,0,0.06) 100%)"
            : "linear-gradient(to right, rgba(60,34,14,0.22) 0%, rgba(255,252,245,0.28) 28%, rgba(60,34,14,0.16) 72%, rgba(0,0,0,0.06) 100%)";
        shadow.style.opacity = String(intensity);
      }
    };

    const commitSwipe = (dx: number, dy: number, durationMs: number, allowDoubleTap: boolean) => {
      const velocity = Math.abs(dx) / Math.max(1, durationMs);
      const isHorizontal = Math.abs(dx) > Math.abs(dy) * 0.75;
      const reachedThreshold = Math.abs(dx) >= 26 || (Math.abs(dx) >= 14 && velocity > 0.22);

      if (isHorizontal && reachedThreshold) {
        const curPage = callbacksRef.current.pageNumber;
        const canFlip = (dx > 0 && curPage < 604) || (dx < 0 && curPage > 1);
        if (canFlip) {
          releaseAngleRef.current = currentDragAngle;
          currentDragAngle = 0;
          setPageCurl(0, false);
          suppressClickUntilRef.current = Date.now() + 340;
          if (dx > 0) {
            callbacksRef.current.onNextPage();
          } else {
            callbacksRef.current.onPrevPage();
          }
          return;
        }
      }

      currentDragAngle = 0;
      setPageCurl(0, true);

      if (Math.abs(dx) >= 10 || Math.abs(dy) >= 10) {
        suppressClickUntilRef.current = Date.now() + 260;
        return;
      }

      if (allowDoubleTap) {
        const now = Date.now();
        if (now - lastTapTimeRef.current < 320) {
          lastTapTimeRef.current = 0;
          suppressClickUntilRef.current = now + 360;
          suppressDblClickUntilRef.current = now + 450;
          callbacksRef.current.onToggleExpandedWriting();
        } else {
          lastTapTimeRef.current = now;
        }
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      lastTouchTimestamp = performance.now();
      if (e.touches.length !== 1) {
        touchState.active = false;
        setPageCurl(0, true);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          "[data-mushaf-modal='true'], [data-mushaf-toolbar='true'] button, button[data-mushaf-control='true']"
        )
      ) {
        return;
      }

      const touch = e.touches[0];
      touchState.active = true;
      touchState.startX = touch.clientX;
      touchState.startY = touch.clientY;
      touchState.lastX = touch.clientX;
      touchState.lastY = touch.clientY;
      touchState.startTime = performance.now();
      touchState.moved = false;
      setPageCurl(0, false);
    };

    const onTouchMove = (e: TouchEvent) => {
      lastTouchTimestamp = performance.now();
      if (!touchState.active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - touchState.startX;
      const dy = touch.clientY - touchState.startY;
      touchState.lastX = touch.clientX;
      touchState.lastY = touch.clientY;

      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        touchState.moved = true;
      }

      if (Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy) * 0.85) {
        if (e.cancelable) {
          e.preventDefault();
        }
        setPageCurl(dx, false);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      lastTouchTimestamp = performance.now();
      if (!touchState.active) return;
      const touch = e.changedTouches[0];
      const finalX = touch ? touch.clientX : touchState.lastX;
      const finalY = touch ? touch.clientY : touchState.lastY;
      const dx = finalX - touchState.startX;
      const dy = finalY - touchState.startY;
      const dt = performance.now() - touchState.startTime;
      touchState.active = false;
      commitSwipe(dx, dy, dt, true);
    };

    const onTouchCancel = () => {
      lastTouchTimestamp = performance.now();
      if (!touchState.active) return;
      const dx = touchState.lastX - touchState.startX;
      const dy = touchState.lastY - touchState.startY;
      const dt = performance.now() - touchState.startTime;
      touchState.active = false;
      commitSwipe(dx, dy, dt, false);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (performance.now() - lastTouchTimestamp < 700) return;
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, [data-mushaf-modal='true']")) return;

      mouseState.active = true;
      mouseState.startX = e.clientX;
      mouseState.startY = e.clientY;
      mouseState.lastX = e.clientX;
      mouseState.startTime = performance.now();
      mouseState.moved = false;
      setPageCurl(0, false);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!mouseState.active) return;
      const dx = e.clientX - mouseState.startX;
      mouseState.lastX = e.clientX;
      if (Math.abs(dx) > 6) {
        mouseState.moved = true;
        setPageCurl(dx, false);
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (!mouseState.active) return;
      const dx = e.clientX - mouseState.startX;
      const dy = e.clientY - mouseState.startY;
      const dt = performance.now() - mouseState.startTime;
      mouseState.active = false;
      commitSwipe(dx, dy, dt, false);
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchCancel, { passive: true });
    el.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);

    return () => {
      document.documentElement.style.overscrollBehaviorX = prevHtmlOverscrollX;
      document.documentElement.style.overscrollBehaviorY = prevHtmlOverscrollY;
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overscrollBehaviorX = prevBodyOverscrollX;
      document.body.style.overscrollBehaviorY = prevBodyOverscrollY;
      document.body.style.overflow = prevBodyOverflow;
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
      el.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  const pageReadingBookmarked = useMemo(() => {
    if (!pageData) return false;
    return pageData.ayahs.some((a) =>
      bookmarks.some(
        (b) =>
          b.surahNumber === a.surahNumber &&
          b.ayahNumberInSurah === a.numberInSurah &&
          (b.category ?? "reading") === "reading"
      )
    );
  }, [pageData, bookmarks]);

  const pageHifzBookmarked = useMemo(() => {
    if (!pageData) return false;
    return pageData.ayahs.some((a) =>
      bookmarks.some(
        (b) =>
          b.surahNumber === a.surahNumber &&
          b.ayahNumberInSurah === a.numberInSurah &&
          b.category === "hifz"
      )
    );
  }, [pageData, bookmarks]);

  const pageHasBookmark = pageReadingBookmarked || pageHifzBookmarked;

  const handleTogglePageCategoryBookmark = (category: "reading" | "hifz") => {
    const firstAyah = pageData?.ayahs[0];
    if (!firstAyah) return;
    onToggleBookmark({
      surahNumber: firstAyah.surahNumber,
      surahName: firstAyah.surahName,
      ayahNumberInSurah: firstAyah.numberInSurah,
      pageNumber,
      category,
      text: firstAyah.text || firstAyah.translation || "",
      savedAt: new Date().toISOString(),
    });
    setRibbonMenuOpen(false);
  };

  return (
    <div
      ref={swipeRootRef}
      dir="rtl"
      onPointerDownCapture={() => {
        onEnsureFullscreen?.();
      }}
      onClick={() => {
        if (ribbonMenuOpen) setRibbonMenuOpen(false);
      }}
      onDoubleClick={() => {
        if (Date.now() < suppressDblClickUntilRef.current) return;
        onToggleExpandedWriting();
      }}
      style={{
        touchAction: readingScript === "en" || isMobileLandscape ? "pan-y" : "none",
        overscrollBehavior: "none",
      }}
      className="fixed inset-0 z-50 w-full max-w-full h-[100dvh] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] overflow-hidden select-none bg-[#FAF7F0] flex flex-col"
    >
      {expandedWriting && (
        <button
          type="button"
          data-mushaf-control="true"
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpandedWriting();
          }}
          title={t("تصغير وإظهار الإطار والقائمة", "Minimize & show frame")}
          className="fixed top-[max(0.375rem,env(safe-area-inset-top))] left-2 z-50 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#593315]/40 bg-[#FAF7F0]/95 text-[11px] font-semibold text-[#3E2411] shadow-sm cursor-pointer"
        >
          <Minimize2 className="w-3.5 h-3.5 text-[#14532D] shrink-0" />
          <span>{t("تصغير / الإطار", "Minimize / Frame")}</span>
        </button>
      )}

      {/* Top-Right Translucent Red Bookmark Ribbon + Quick Category Popover */}
      <button
        type="button"
        data-mushaf-control="true"
        onClick={(e) => {
          e.stopPropagation();
          setRibbonMenuOpen((v) => !v);
        }}
        title={t("حفظ علامة القراءة أو الحفظ لهذه الصفحة", "Save Reading or Hifz bookmark")}
        aria-label={t("علامة مرجعية للصفحة", "Page bookmark")}
        className={`absolute top-0 right-2 sm:right-5 z-30 w-7 transition-opacity cursor-pointer ${
          expandedWriting ? "h-8 sm:h-10" : isMobileLandscape ? "h-10" : "h-12"
        } ${
          pageHasBookmark ? "opacity-90" : "opacity-50 hover:opacity-85"
        }`}
        style={{
          backgroundColor: "#E04F4F",
          clipPath: "polygon(0 0, 100% 0, 100% 100%, 50% 76%, 0 100%)",
        }}
      />

      {ribbonMenuOpen && (
        <div
          data-mushaf-modal="true"
          dir={lang === "en" ? "ltr" : "rtl"}
          onClick={(e) => e.stopPropagation()}
          className="absolute top-11 right-2 sm:right-5 z-50 w-56 rounded-xl border border-[#593315]/40 bg-[#FAF7F0] text-[#1A1008] shadow-xl p-2 space-y-1.5"
        >
          <button
            type="button"
            onClick={() => handleTogglePageCategoryBookmark("reading")}
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              pageReadingBookmarked
                ? "bg-[#14532D] text-white"
                : "bg-white hover:bg-[#F3E9D2] text-[#14532D] border border-[#14532D]/25"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <Bookmark className="w-3.5 h-3.5" />
              {t("علامة القراءة", "Reading Bookmark")}
            </span>
            <span className="text-[10px]">
              {pageReadingBookmarked ? t("محفوظة", "Saved") : t("حفظ", "Save")}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleTogglePageCategoryBookmark("hifz")}
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              pageHifzBookmarked
                ? "bg-[#855E2A] text-white"
                : "bg-white hover:bg-[#F3E9D2] text-[#855E2A] border border-[#855E2A]/30"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <Bookmark className="w-3.5 h-3.5" />
              {t("علامة الحفظ", "Hifz Bookmark")}
            </span>
            <span className="text-[10px]">
              {pageHifzBookmarked ? t("محفوظة", "Saved") : t("حفظ", "Save")}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setRibbonMenuOpen(false);
              onOpenBookmarksDrawer();
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-center text-[#3E2411] hover:bg-[#F3E9D2] border-t border-[#593315]/15 pt-2 cursor-pointer"
          >
            {t("فتح خانتي الحفظ والقراءة", "Open All Bookmarks")}
          </button>
        </div>
      )}

      {/* TOP BORDER STRIP */}
      {!expandedWriting && (
        <div
          data-mushaf-toolbar="true"
          className={`relative w-full shrink-0 border-b border-[#593315] flex items-stretch justify-between px-1.5 sm:px-10 gap-1 ${
            isMobileLandscape ? "h-[30px]" : "h-[34px]"
          }`}
          style={{
            backgroundImage: TOP_BOTTOM_BORDER_SVG,
            backgroundRepeat: "repeat-x",
            backgroundSize: "56px 32px",
            backgroundColor: "#E7D4B5",
          }}
        >
          {/* Right Cartouche: Juz Name */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenControlsDrawer();
            }}
            title={t("اضغط لفتح الفهرس والمؤذن والإعدادات", "Open index, settings & offline")}
            className="h-full px-2 sm:px-6 flex items-center justify-center bg-[#FAF7F0] border-x border-b border-[#593315] rounded-b-2xl text-[11px] sm:text-sm font-serif-ar font-bold leading-[1.45] text-[#1A1008] hover:bg-[#F3E9D2] transition-colors cursor-pointer z-20 truncate max-w-[78px] sm:max-w-none"
          >
            {headerInfo.juzLabel}
          </button>

          {/* Center Cartouche: Home + AR/EN Quran Mode + Search + Menu */}
          <div className="h-full flex items-stretch bg-[#FAF7F0] border-x border-b border-[#593315] rounded-b-2xl overflow-hidden z-20 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onExitToMain();
              }}
              title={t("الخروج إلى واجهة التطبيق الرئيسية", "Return to main app")}
              aria-label={t("العودة لواجهة التطبيق الرئيسية", "Return to main")}
              className="px-1.5 sm:px-3 flex items-center gap-1 text-[11px] sm:text-xs font-semibold text-[#14532D] hover:bg-[#F3E9D2] transition-colors cursor-pointer"
            >
              <Home className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{t("الرئيسية", "Home")}</span>
            </button>
            <div className="w-px bg-[#593315]/30 my-1.5" />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleReadingScript();
              }}
              title={t(
                "التبديل بين المصحف العربي والقرآن بالإنجليزية",
                "Switch between Arabic Mushaf & English Quran"
              )}
              aria-label={t("تبديل لغة قراءة المصحف", "Toggle Quran reading language")}
              className="px-2 sm:px-2.5 flex items-center gap-1 text-[11px] font-bold text-[#855E2A] hover:bg-[#F3E9D2] transition-colors cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5 shrink-0" />
              <span>{readingScript === "ar" ? "EN" : "ع"}</span>
            </button>
            <div className="w-px bg-[#593315]/30 my-1.5" />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenSearchDrawer();
              }}
              title={t("البحث عن آية في القرآن الكريم", "Search Quran verses")}
              aria-label={t("البحث عن آية", "Search Ayah")}
              className="px-2 sm:px-3 flex items-center justify-center text-[#3E2411] hover:bg-[#F3E9D2] transition-colors cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
            <div className="w-px bg-[#593315]/30 my-1.5" />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenBookmarksDrawer();
              }}
              title={t("العلامات المرجعية (للحفظ والقراءة)", "Bookmarks (Hifz & Reading)")}
              aria-label={t("العلامات المرجعية", "Bookmarks")}
              className="px-2 sm:px-2.5 flex items-center gap-1 text-[11px] font-semibold text-[#855E2A] hover:bg-[#F3E9D2] transition-colors cursor-pointer"
            >
              <Bookmark className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t("العلامات", "Marks")}</span>
              {bookmarks.length > 0 && (
                <span className="text-[10px] font-mono-nums px-1 rounded bg-[#855E2A]/15 text-[#855E2A]">
                  {lang === "en" ? bookmarks.length : toArabicDigits(bookmarks.length)}
                </span>
              )}
            </button>
            <div className="w-px bg-[#593315]/30 my-1.5" />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenControlsDrawer();
              }}
              title={t("فهرس السور والتحميل بدون نت والإعدادات", "Index, offline & settings")}
              aria-label={t("فتح الفهرس والإعدادات", "Open menu")}
              className="px-2 sm:px-3 flex items-center justify-center text-[#3E2411] hover:bg-[#F3E9D2] transition-colors cursor-pointer"
            >
              <Menu className="w-3.5 h-3.5" />
            </button>
            {onToggleFullscreen && (
              <>
                <div className="w-px bg-[#593315]/30 my-1.5" />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleFullscreen();
                  }}
                  title={
                    isFullscreen
                      ? t("إظهار أشرطة النظام", "Exit system fullscreen")
                      : t("ملء الشاشة بالكامل", "Full screen")
                  }
                  aria-label={
                    isFullscreen
                      ? t("إظهار أشرطة النظام", "Exit system fullscreen")
                      : t("ملء الشاشة بالكامل", "Full screen")
                  }
                  className="px-2 sm:px-2.5 flex items-center justify-center text-[#14532D] hover:bg-[#F3E9D2] transition-colors cursor-pointer"
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </>
            )}
          </div>

          {/* Left Cartouche: Surah Name */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenControlsDrawer();
            }}
            title={t("اضغط لفتح فهرس السور والمؤذن والإعدادات", "Open Surah index & settings")}
            className="h-full px-2 sm:px-6 flex items-center justify-center bg-[#FAF7F0] border-x border-b border-[#593315] rounded-b-2xl text-[11px] sm:text-sm font-serif-ar font-bold leading-[1.45] text-[#1A1008] hover:bg-[#F3E9D2] transition-colors cursor-pointer z-20 truncate max-w-[82px] sm:max-w-none"
          >
            {headerInfo.surahLabel}
          </button>
        </div>
      )}

      {/* MIDDLE ROW */}
      <div className="flex-1 min-h-0 w-full flex items-stretch">
        {!expandedWriting && (
          <div
            aria-hidden="true"
            className={`${
              isMobileLandscape ? "w-[6px]" : "w-[4px] sm:w-[18px]"
            } shrink-0 border-l border-[#593315]`}
            style={{
              backgroundImage: SIDE_BORDER_SVG,
              backgroundRepeat: "repeat-y",
              backgroundSize: "100% 48px",
              backgroundColor: "#E7D4B5",
            }}
          />
        )}

        <div
          className={`relative flex-1 min-w-0 bg-[#FAF7F0] flex flex-col overflow-hidden ${
            expandedWriting ? "" : "border-x border-[#593315]"
          }`}
          style={{
            perspective: "1600px",
            boxShadow: expandedWriting
              ? "none"
              : "inset 0 0 0 2px #FAF7F0, inset 0 0 0 3px #8B5A2B",
          }}
        >
          {!expandedWriting && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-0"
              style={{
                background:
                  "linear-gradient(to left, rgba(89,51,21,0.09) 0%, transparent 4%, transparent 96%, rgba(89,51,21,0.09) 100%)",
              }}
            />
          )}

          {/* Edge Click Zones */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (Date.now() < suppressClickUntilRef.current) return;
              onPrevPage();
            }}
            disabled={pageNumber <= 1}
            aria-label={t("الصفحة السابقة", "Previous page")}
            className={`absolute right-0 inset-y-0 ${
              isMobileLandscape ? "w-7" : "w-8 sm:w-14"
            } z-10 bg-transparent cursor-pointer disabled:pointer-events-none`}
          />

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (Date.now() < suppressClickUntilRef.current) return;
              onNextPage();
            }}
            disabled={pageNumber >= 604}
            aria-label={t("الصفحة التالية", "Next page")}
            className={`absolute left-0 inset-y-0 ${
              isMobileLandscape ? "w-7" : "w-8 sm:w-14"
            } z-10 bg-transparent cursor-pointer disabled:pointer-events-none`}
          />

          {/* Main Quranic Text Viewport */}
          <div
            ref={pageContainerRef}
            style={{
              touchAction: readingScript === "en" || isMobileLandscape ? "pan-y" : "none",
              perspective: "1600px",
            }}
            className={`relative flex-1 min-h-0 flex flex-col bg-[#FAF7F0] ${
              readingScript === "en" || isMobileLandscape ? "overflow-y-auto" : "overflow-hidden"
            } ${
              expandedWriting
                ? isMobileLandscape
                  ? "pt-8 pb-2 px-2.5"
                  : "pt-9 pb-1 px-0.5 sm:px-3"
                : isMobileLandscape
                ? "px-2.5 py-1.5"
                : "px-1 sm:px-3 py-1"
            }`}
          >
            <div
              ref={slideTrackRef}
              style={{ transformStyle: "preserve-3d", backfaceVisibility: "hidden" }}
              className={`relative flex-1 flex flex-col ${
                readingScript === "en" || isMobileLandscape ? "justify-start py-1" : "justify-center"
              } will-change-transform bg-[#FAF7F0]`}
            >
              <div
                ref={curlShadowRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-20 opacity-0"
              />

              <div
                className={`w-full flex flex-col items-center ${
                  readingScript === "en" || isMobileLandscape ? "my-auto" : ""
                }`}
              >
                {loading ? (
                  <div className="w-full space-y-3 py-4 px-2">
                    {Array.from({ length: 14 }).map((_, i) => (
                      <div key={i} className="h-5 rounded bg-[#E7D7B7]/45 animate-pulse" />
                    ))}
                  </div>
                ) : error ? (
                  <div className="py-12 px-4 max-w-full text-center space-y-3">
                    <p className="text-sm text-red-700 break-words leading-relaxed">{error}</p>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRetry();
                      }}
                      className="px-4 py-2 text-xs rounded-lg bg-[#14532D] text-white cursor-pointer"
                    >
                      {t("إعادة التحميل", "Retry")}
                    </button>
                  </div>
                ) : (
                  <div
                    ref={pageContentRef}
                    dir={readingScript === "en" ? "ltr" : "rtl"}
                    style={{
                      fontSize: `${fittedFontSize}px`,
                      ...(readingScript === "ar" && fittedColWidth ? { width: `${fittedColWidth}px` } : {}),
                      ...(readingScript === "ar" && fittedScaleX < 1
                        ? {
                            transform: `scaleX(${fittedScaleX})`,
                            transformOrigin: "center center",
                          }
                        : {}),
                      ...(readingScript === "ar" && pageNumber >= 3 && fittedLineHeight
                        ? {
                            minHeight: `${fittedLineHeight * 15}px`,
                            backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${fittedLineHeight - 1}px, rgba(139, 90, 43, 0.13) ${fittedLineHeight - 1}px, rgba(139, 90, 43, 0.13) ${fittedLineHeight}px)`,
                          }
                        : {}),
                    }}
                    className={`${
                      readingScript === "en"
                        ? "w-full space-y-2"
                        : pageNumber >= 3 && !isMobileLandscape
                        ? "shrink-0"
                        : isMobileLandscape
                        ? "shrink-0 space-y-3 pb-3"
                        : "shrink-0 space-y-2"
                    }`}
                  >
                    {sections.map((section) => {
                      const isArabicBody = readingScript === "ar" && pageNumber >= 3;
                      const isFifteenMode = isArabicBody && fittedLineHeight !== null;
                      return (
                      <div
                        key={`${section.surahNumber}-${section.ayahs[0]?.numberInSurah}`}
                        className={isFifteenMode ? "" : isMobileLandscape ? "space-y-3" : "space-y-2"}
                      >
                        {section.startsSurah && (
                          <div
                            className={
                              isFifteenMode ? "" : isMobileLandscape ? "space-y-2 pt-1" : "space-y-1.5 pt-1"
                            }
                          >
                            <div
                              data-mushaf-slot={isArabicBody ? "true" : undefined}
                              className={`px-4 mx-auto text-center border-y border-[#7A4E2D] rounded bg-[#F1E2C2]/85 flex items-center justify-center overflow-hidden ${
                                isFifteenMode ? "" : "py-2 sm:py-2.5"
                              }`}
                              style={{
                                ...(isFifteenMode && fittedLineHeight ? { height: `${fittedLineHeight}px` } : {}),
                                backgroundImage:
                                  "radial-gradient(circle at 12px 50%, rgba(122,78,45,0.2) 0, rgba(122,78,45,0.2) 5px, transparent 6px), radial-gradient(circle at calc(100% - 12px) 50%, rgba(122,78,45,0.2) 0, rgba(122,78,45,0.2) 5px, transparent 6px)",
                              }}
                            >
                              <h2
                                className={`font-serif-ar font-bold text-[#2C180A] ${
                                  isFifteenMode
                                    ? "text-[0.68em] sm:text-[0.72em] leading-[1.55]"
                                    : "text-[0.76em] sm:text-[0.82em] leading-[1.65] pt-[0.06em]"
                                }`}
                              >
                                {readingScript === "en"
                                  ? `${section.surahNumber}. Surah ${section.surahEnglishName}`
                                  : section.surahName}
                              </h2>
                            </div>

                            {section.surahNumber !== 1 && section.surahNumber !== 9 && (
                              <p
                                data-mushaf-slot={isArabicBody ? "true" : undefined}
                                className={`text-center ${
                                  readingScript === "en"
                                    ? "text-[0.88em] italic text-[#4A2810] leading-relaxed"
                                    : "font-quran text-[0.92em] text-[#000000]"
                                }`}
                                style={
                                  readingScript === "en"
                                    ? undefined
                                    : {
                                        ...(isFifteenMode && fittedLineHeight
                                          ? {
                                              height: `${fittedLineHeight}px`,
                                              lineHeight: `${fittedVerseLineHeight ?? fittedLineHeight}px`,
                                            }
                                          : { lineHeight: 1.9 }),
                                        fontWeight: 700,
                                        textShadow: "0.42px 0 0 #000000, -0.25px 0 0 #000000",
                                      }
                                }
                              >
                                {readingScript === "en"
                                  ? "In the name of Allah, the Entirely Merciful, the Especially Merciful."
                                  : "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ"}
                              </p>
                            )}
                          </div>
                        )}

                        {readingScript === "en" ? (
                          <div className="space-y-2 text-left text-[#1A1008] leading-relaxed">
                            {section.ayahs.map((ayah) => {
                              const isPlayingThis =
                                playingGlobalAyahNumber === ayah.number && isAudioPlaying;
                              const isSelected =
                                selectedAyah?.number === ayah.number ||
                                highlightedGlobalAyahNumber === ayah.number;
                              return (
                                <div
                                  key={ayah.number}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (Date.now() < suppressClickUntilRef.current) return;
                                    setSelectedAyah((prev) =>
                                      prev?.number === ayah.number ? null : ayah
                                    );
                                  }}
                                  className={`cursor-pointer rounded-lg px-2.5 py-1.5 transition-colors ${
                                    isPlayingThis
                                      ? "bg-[#14532D]/15 text-[#14532D]"
                                      : isSelected
                                      ? "bg-[#B68A52]/25 ring-1 ring-[#855E2A]/35"
                                      : "hover:bg-[#E7D7B7]/40"
                                  }`}
                                >
                                  <span className="inline-block font-mono-nums text-[0.78em] font-bold text-[#14532D] mr-1.5">
                                    [{ayah.surahNumber}:{ayah.numberInSurah}]
                                  </span>
                                  <span>
                                    {ayah.translation ||
                                      t(
                                        "الترجمة غير متوفرة حالياً — يمكنك تحميل المصحف بالإنجليزية من تبويب بدون نت.",
                                        "Translation unavailable offline — download English Quran from the Offline tab."
                                      )}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div
                            data-mushaf-verses={isArabicBody ? "true" : undefined}
                            className="font-quran text-[#000000] text-justify"
                            style={{
                              fontWeight: 700,
                              textShadow: "0.42px 0 0 #000000, -0.22px 0 0 #000000, 0 0.2px 0 #000000",
                              wordSpacing:
                                isFifteenMode && fittedWordSpacing !== 0
                                  ? `${fittedWordSpacing}px`
                                  : undefined,
                              lineHeight:
                                fittedVerseLineHeight
                                  ? `${fittedVerseLineHeight}px`
                                  : isFifteenMode && fittedLineHeight
                                  ? `${fittedLineHeight}px`
                                  : isMobileLandscape
                                  ? 1.95
                                  : expandedWriting
                                  ? 1.72
                                  : 1.78,
                              textAlignLast: "center",
                            }}
                          >
                            {section.ayahs.map((ayah) => {
                              const isPlayingThis =
                                playingGlobalAyahNumber === ayah.number && isAudioPlaying;
                              const isSelected =
                                selectedAyah?.number === ayah.number ||
                                highlightedGlobalAyahNumber === ayah.number;
                              return (
                                <span
                                  key={ayah.number}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (Date.now() < suppressClickUntilRef.current) return;
                                    setSelectedAyah((prev) =>
                                      prev?.number === ayah.number ? null : ayah
                                    );
                                  }}
                                  className={`cursor-pointer rounded transition-colors px-0 sm:px-0.5 ${
                                    isPlayingThis
                                      ? "bg-[#14532D]/15 text-[#14532D]"
                                      : isSelected
                                      ? "bg-[#B68A52]/25 ring-1 ring-[#855E2A]/35"
                                      : "hover:bg-[#E7D7B7]/40"
                                  }`}
                                >
                                  {cleanAyahText(ayah)}
                                  <AyahMedallion
                                    num={ayah.numberInSurah}
                                    active={isPlayingThis || isSelected}
                                  />
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {turningLeaf && (
              <motion.div
                key={`shadow-${turningLeaf.id}`}
                aria-hidden="true"
                initial={{ opacity: 0.34 }}
                animate={{ opacity: 0 }}
                transition={{ duration: 0.38, ease: "easeOut" }}
                className="pointer-events-none absolute inset-0 z-20"
                style={{
                  background:
                    turningLeaf.direction === "next"
                      ? "linear-gradient(to left, rgba(44,24,10,0.55) 0%, rgba(44,24,10,0.22) 45%, transparent 100%)"
                      : "linear-gradient(to right, rgba(44,24,10,0.55) 0%, rgba(44,24,10,0.22) 45%, transparent 100%)",
                }}
              />
            )}

            {turningLeaf && turningLeaf.readingScript === "ar" && (
              <motion.div
                key={`leaf-${turningLeaf.id}`}
                aria-hidden="true"
                initial={{
                  rotateY: turningLeaf.startAngle,
                  opacity: 1,
                }}
                animate={{
                  rotateY: turningLeaf.direction === "next" ? 96 : -96,
                  opacity: 0.92,
                }}
                transition={{
                  duration: 0.38,
                  ease: [0.22, 0.85, 0.32, 1],
                }}
                onAnimationComplete={() => {
                  setTurningLeaf((cur) => (cur?.id === turningLeaf.id ? null : cur));
                }}
                style={{
                  transformPerspective: 1600,
                  transformOrigin: turningLeaf.direction === "next" ? "right center" : "left center",
                  backfaceVisibility: "hidden",
                  boxShadow:
                    turningLeaf.direction === "next"
                      ? "-12px 0 28px rgba(44, 24, 10, 0.25)"
                      : "12px 0 28px rgba(44, 24, 10, 0.25)",
                }}
                className={`pointer-events-none absolute inset-0 z-30 bg-[#FAF7F0] flex flex-col ${
                  isMobileLandscape ? "justify-start pt-8 pb-2 px-2.5" : "justify-center"
                } overflow-hidden ${
                  isMobileLandscape
                    ? ""
                    : expandedWriting
                    ? "pt-9 pb-1 px-0.5 sm:px-3"
                    : "px-1 sm:px-3 py-1"
                }`}
              >
                <div
                  className="pointer-events-none absolute inset-0 z-10"
                  style={{
                    background:
                      turningLeaf.direction === "next"
                        ? "linear-gradient(to left, rgba(89,51,21,0.16) 0%, rgba(255,253,248,0.45) 18%, transparent 55%, rgba(60,34,14,0.12) 100%)"
                        : "linear-gradient(to right, rgba(89,51,21,0.16) 0%, rgba(255,253,248,0.45) 18%, transparent 55%, rgba(60,34,14,0.12) 100%)",
                  }}
                />
                <div className={`w-full flex flex-col items-center ${isMobileLandscape ? "my-auto" : ""}`}>
                <div
                  style={{
                    fontSize: `${turningLeaf.fontSize}px`,
                    ...(turningLeaf.colWidth ? { width: `${turningLeaf.colWidth}px` } : {}),
                    ...(turningLeaf.scaleX < 1
                      ? {
                          transform: `scaleX(${turningLeaf.scaleX})`,
                          transformOrigin: "center center",
                        }
                      : {}),
                  }}
                  className={`shrink-0 ${
                    turningLeaf.pageNumber >= 3 && turningLeaf.lineHeight
                      ? ""
                      : isMobileLandscape
                      ? "space-y-3"
                      : "space-y-1.5"
                  } ${
                    turningLeaf.colWidth ? "" : "w-full max-w-full"
                  }`}
                >
                  {turningLeaf.sections.map((section) => {
                    const leafFifteen = turningLeaf.pageNumber >= 3 && Boolean(turningLeaf.lineHeight);
                    return (
                    <div
                      key={`turn-${section.surahNumber}-${section.ayahs[0]?.numberInSurah}`}
                      className={leafFifteen ? "" : isMobileLandscape ? "space-y-3" : "space-y-1.5"}
                    >
                      {section.startsSurah && (
                        <div className={leafFifteen ? "" : isMobileLandscape ? "space-y-2 pt-1" : "space-y-1.5 pt-1"}>
                          <div
                            className={`px-4 mx-auto text-center border-y border-[#7A4E2D] rounded bg-[#F1E2C2]/85 flex items-center justify-center overflow-hidden ${
                              leafFifteen ? "" : "py-2.5 sm:py-3"
                            }`}
                            style={leafFifteen && turningLeaf.lineHeight ? { height: `${turningLeaf.lineHeight}px` } : undefined}
                          >
                            <h2
                              className={`font-serif-ar font-bold text-[#2C180A] ${
                                leafFifteen
                                  ? "text-[0.68em] sm:text-[0.72em] leading-[1.55]"
                                  : "text-[0.76em] sm:text-[0.82em] leading-[1.7] pt-[0.06em]"
                              }`}
                            >
                              {section.surahName}
                            </h2>
                          </div>
                          {section.surahNumber !== 1 && section.surahNumber !== 9 && (
                            <p
                              className="font-quran text-center text-[0.92em] text-[#000000]"
                              style={{
                                ...(leafFifteen && turningLeaf.lineHeight
                                  ? {
                                      height: `${turningLeaf.lineHeight}px`,
                                      lineHeight: `${turningLeaf.verseLineHeight ?? turningLeaf.lineHeight}px`,
                                    }
                                  : { lineHeight: 1.9 }),
                                fontWeight: 700,
                                textShadow: "0.42px 0 0 #000000, -0.25px 0 0 #000000",
                              }}
                            >
                              بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ
                            </p>
                          )}
                        </div>
                      )}
                      <div
                        className="font-quran text-[#000000] text-justify"
                        style={{
                          fontWeight: 700,
                          textShadow: "0.42px 0 0 #000000, -0.22px 0 0 #000000, 0 0.2px 0 #000000",
                          wordSpacing:
                            leafFifteen && turningLeaf.wordSpacing !== 0
                              ? `${turningLeaf.wordSpacing}px`
                              : undefined,
                          lineHeight:
                            turningLeaf.verseLineHeight
                              ? `${turningLeaf.verseLineHeight}px`
                              : leafFifteen && turningLeaf.lineHeight
                              ? `${turningLeaf.lineHeight}px`
                              : isMobileLandscape
                              ? 1.95
                              : expandedWriting
                              ? 1.72
                              : 1.78,
                          textAlignLast: "center",
                        }}
                      >
                        {section.ayahs.map((ayah) => (
                          <span key={`turn-ayah-${ayah.number}`} className="px-0 sm:px-0.5">
                            {cleanAyahText(ayah)}
                            <AyahMedallion num={ayah.numberInSurah} />
                          </span>
                        ))}
                      </div>
                    </div>
                    );
                  })}
                </div>
                </div>
              </motion.div>
            )}
          </div>
        </div>

        {!expandedWriting && (
          <div
            aria-hidden="true"
            className={`${
              isMobileLandscape ? "w-[6px]" : "w-[4px] sm:w-[18px]"
            } shrink-0 border-r border-[#593315]`}
            style={{
              backgroundImage: SIDE_BORDER_SVG,
              backgroundRepeat: "repeat-y",
              backgroundSize: "100% 48px",
              backgroundColor: "#E7D4B5",
            }}
          />
        )}
      </div>

      {/* BOTTOM BORDER STRIP with Centered Page Number Medallion */}
      {!expandedWriting && (
        <div
          data-mushaf-toolbar="true"
          className={`relative w-full shrink-0 border-t border-[#593315] flex items-center justify-center ${
            isMobileLandscape ? "h-[30px]" : "h-[36px]"
          }`}
          style={{
            backgroundImage: TOP_BOTTOM_BORDER_SVG,
            backgroundRepeat: "repeat-x",
            backgroundSize: "56px 32px",
            backgroundColor: "#E7D4B5",
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenControlsDrawer();
            }}
            title={t("اضغط لفتح الفهرس والانتقال السريع بين الصفحات", "Open page index & navigation")}
            className="h-full min-w-[78px] px-7 flex items-center justify-center bg-[#FAF7F0] border-x border-t border-[#593315] rounded-t-2xl font-serif-ar font-bold text-base sm:text-lg text-[#1A1008] hover:bg-[#F3E9D2] transition-colors cursor-pointer z-20"
          >
            {lang === "en" || readingScript === "en" ? pageNumber : toArabicDigits(pageNumber)}
          </button>
        </div>
      )}

      {/* Contextual Floating Ayah Action Bar */}
      {selectedAyah && (() => {
        const activeSelectedAyah =
          pageData?.ayahs.find((a) => a.number === selectedAyah.number) ?? selectedAyah;
        const activeTafsirText =
          tafsirEdition === "waseet"
            ? activeSelectedAyah.tafsirWaseet || ""
            : activeSelectedAyah.tafsir || "";
        return (
        <div
          data-mushaf-modal="true"
          dir={lang === "en" ? "ltr" : "rtl"}
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 w-[94%] max-w-2xl p-4 rounded-2xl border border-[#D6CEBE] bg-[#FAF7F0]/98 text-[#141210] backdrop-blur-md shadow-2xl space-y-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2.5 flex-1 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold text-[#14532D]">
                  {lang === "en"
                    ? `${activeSelectedAyah.surahEnglishName || SURAHS_META.find((s) => s.number === activeSelectedAyah.surahNumber)?.englishName || activeSelectedAyah.surahName} · Ayah ${activeSelectedAyah.numberInSurah}`
                    : `${activeSelectedAyah.surahName} · الآية ${toArabicDigits(activeSelectedAyah.numberInSurah)}`}
                </p>
                <div className="inline-flex items-center p-0.5 rounded-lg bg-[#EBE4D5] border border-[#D6CEBE]">
                  <button
                    type="button"
                    onClick={() => onChangeTafsirEdition("muyassar")}
                    className={`px-2.5 py-0.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      tafsirEdition === "muyassar"
                        ? "bg-white text-[#14532D] font-bold shadow-2xs"
                        : "text-[#57534E] hover:text-[#141210]"
                    }`}
                  >
                    {t("الميسر", "Al-Muyassar")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTafsirEdition("waseet")}
                    className={`px-2.5 py-0.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      tafsirEdition === "waseet"
                        ? "bg-white text-[#14532D] font-bold shadow-2xs"
                        : "text-[#57534E] hover:text-[#141210]"
                    }`}
                  >
                    {t("الوسيط لطنطاوي", "Al-Wasit (Tantawi)")}
                  </button>
                </div>
              </div>
              {readingScript === "en" && activeSelectedAyah.text && (
                <p dir="rtl" className="font-quran text-lg text-[#1A1008] leading-relaxed">
                  {activeSelectedAyah.text}
                </p>
              )}
              {activeSelectedAyah.translation && (lang === "en" || readingScript === "en") && (
                <p dir="ltr" className="text-sm text-[#2C180A] leading-relaxed max-h-24 overflow-y-auto">
                  {activeSelectedAyah.translation}
                </p>
              )}
              {tafsirEdition === "waseet" && tafsirLoading && !activeTafsirText ? (
                <p dir="rtl" className="text-base text-[#57534E] italic">
                  {t("جاري تحميل التفسير الوسيط لطنطاوي...", "Loading Al-Tafsir Al-Wasit (Tantawi)...")}
                </p>
              ) : activeTafsirText ? (
                <div
                  dir="rtl"
                  className="text-base sm:text-lg text-[#292524] leading-loose max-h-44 sm:max-h-52 overflow-y-auto pl-1.5"
                >
                  {activeTafsirText}
                </div>
              ) : activeSelectedAyah.tafsir ? (
                <div
                  dir="rtl"
                  className="text-base sm:text-lg text-[#292524] leading-loose max-h-44 sm:max-h-52 overflow-y-auto pl-1.5"
                >
                  {activeSelectedAyah.tafsir}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setSelectedAyah(null)}
              aria-label={t("إغلاق شريط الآية", "Close Ayah bar")}
              className="p-1 text-[#78716C] hover:text-[#141210] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onPlayAyah(activeSelectedAyah)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#14532D] text-[#FAF7F0] cursor-pointer"
            >
              {playingGlobalAyahNumber === activeSelectedAyah.number && isAudioPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" /> {t("إيقاف التلاوة", "Pause Audio")}
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" /> {t("تلاوة الآية", "Play Ayah")}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onListenTafsirTts(activeSelectedAyah)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CEBE] bg-white text-[#141210] cursor-pointer"
            >
              {ttsActiveAyahNumber === activeSelectedAyah.number ? (
                <>
                  <VolumeX className="w-3.5 h-3.5" /> {t("إيقاف التفسير", "Stop Tafsir")}
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5" />{" "}
                  {readingScript === "en" && lang === "ar"
                    ? "التفسير صوتياً (EN)"
                    : t("التفسير صوتياً (TTS)", "Listen Tafsir (TTS)")}
                </>
              )}
            </button>

            {(() => {
              const savedReading = bookmarks.some(
                (b) =>
                  b.surahNumber === selectedAyah.surahNumber &&
                  b.ayahNumberInSurah === selectedAyah.numberInSurah &&
                  (b.category ?? "reading") === "reading"
              );
              const savedHifz = bookmarks.some(
                (b) =>
                  b.surahNumber === selectedAyah.surahNumber &&
                  b.ayahNumberInSurah === selectedAyah.numberInSurah &&
                  b.category === "hifz"
              );
              return (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onToggleBookmark({
                        surahNumber: selectedAyah.surahNumber,
                        surahName: selectedAyah.surahName,
                        ayahNumberInSurah: selectedAyah.numberInSurah,
                        pageNumber: selectedAyah.page,
                        category: "reading",
                        text: selectedAyah.text,
                        savedAt: new Date().toISOString(),
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                      savedReading
                        ? "border-[#14532D] bg-[#14532D] text-[#FAF7F0]"
                        : "border-[#D6CEBE] bg-white text-[#14532D]"
                    }`}
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    {t("علامة القراءة", "Reading Mark")}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onToggleBookmark({
                        surahNumber: selectedAyah.surahNumber,
                        surahName: selectedAyah.surahName,
                        ayahNumberInSurah: selectedAyah.numberInSurah,
                        pageNumber: selectedAyah.page,
                        category: "hifz",
                        text: selectedAyah.text,
                        savedAt: new Date().toISOString(),
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                      savedHifz
                        ? "border-[#855E2A] bg-[#855E2A] text-[#FAF7F0]"
                        : "border-[#D6CEBE] bg-white text-[#855E2A]"
                    }`}
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    {t("علامة الحفظ", "Hifz Mark")}
                  </button>
                </>
              );
            })()}

            <button
              type="button"
              onClick={() =>
                onAskScholarAboutAyah(
                  `${selectedAyah.surahName} (${selectedAyah.surahNumber}:${selectedAyah.numberInSurah}): ${selectedAyah.text}`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CEBE] bg-white text-[#141210] cursor-pointer"
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              {t("اسأل المُفسّر", "Ask Scholar")}
            </button>

            <button
              type="button"
              onClick={() =>
                onCreateArtFromAyah(
                  selectedAyah.text,
                  selectedAyah.surahName,
                  selectedAyah.numberInSurah
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CEBE] bg-white text-[#141210] cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              {t("بطاقة بصرية", "Verse Art")}
            </button>
          </div>
        </div>
        );
      })()}
    </div>
  );
};
