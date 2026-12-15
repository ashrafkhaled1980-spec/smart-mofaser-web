import React from "react";
import { Languages } from "lucide-react";
import type { AppSection } from "../types/islamic";
import { useLanguage } from "../utils/i18n";

interface TopNavProps {
  activeSection: AppSection;
  onNavigate: (section: AppSection) => void;
  onResumeReading: () => void;
}

const NAV_ITEMS: Array<{ id: AppSection; labelAr: string; labelEn: string }> = [
  { id: "muadhin", labelAr: "المؤذن والمواقيت", labelEn: "Prayer & Muadhin" },
  { id: "mushaf", labelAr: "المصحف الشريف", labelEn: "Holy Quran" },
  { id: "qibla_adhkar", labelAr: "القبلة والأذكار", labelEn: "Qibla & Adhkar" },
  { id: "scholar", labelAr: "المُفسّر الذكي", labelEn: "AI Scholar" },
  { id: "studio", labelAr: "استوديو الآيات", labelEn: "Verse Studio" },
];

export const TopNav: React.FC<TopNavProps> = ({
  activeSection,
  onNavigate,
  onResumeReading,
}) => {
  const { lang, toggleLang, t } = useLanguage();

  return (
    <header className="sticky top-0 z-40 bg-[#FBF9F5]/95 dark:bg-[#0D1110]/95 backdrop-blur-md border-b border-[#E5DEC9] dark:border-[#242C29]">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onNavigate("muadhin")}
          className="text-base sm:text-2xl font-extrabold font-serif-ar tracking-tight text-[#1C1917] dark:text-[#F2EFE9] truncate min-w-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#14532D] dark:focus-visible:outline-[#34D399]"
        >
          {t("مؤذن ومصحف المفسر الذكي", "Muadhin & Mushaf Al-Mufassir")}
        </button>

        {/* Zone 2: 5 concise single-line text nav links */}
        <nav
          aria-label={t("التنقل الرئيسي", "Primary navigation")}
          className="hidden lg:flex items-center gap-6 text-base font-bold"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`py-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 border-b-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#14532D] dark:focus-visible:outline-[#34D399] ${
                  isActive
                    ? "text-[#14532D] dark:text-[#6EE7B7] border-[#14532D] dark:border-[#34D399] font-extrabold"
                    : "text-[#57534E] dark:text-[#A8A29E] border-transparent hover:text-[#1C1917] dark:hover:text-[#F2EFE9] hover:border-[#D6CEBE] dark:hover:border-[#3F4A45]"
                }`}
              >
                {lang === "en" ? item.labelEn : item.labelAr}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Language Switcher + Primary CTA */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleLang}
            title={t("التبديل إلى اللغة الإنجليزية", "Switch to Arabic")}
            aria-label={t("تبديل اللغة", "Switch language")}
            className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm font-bold rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-[#1C1917] dark:text-[#F2EFE9] hover:bg-[#F3EFE6] dark:hover:bg-[#1E2522] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Languages className="w-4 h-4 text-[#14532D] dark:text-[#34D399]" />
            <span>{lang === "ar" ? "EN" : "عربي"}</span>
          </button>

          <button
            type="button"
            onClick={onResumeReading}
            className="px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-bold rounded-lg bg-[#14532D] text-[#FBF9F5] hover:bg-[#166534] dark:bg-[#10B981] dark:text-[#052E16] dark:hover:bg-[#34D399] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14532D] dark:focus-visible:outline-[#34D399]"
          >
            {t("متابعة القراءة", "Resume Reading")}
          </button>
        </div>
      </div>

      {/* Compact mobile/tablet navigation strip */}
      <nav
        aria-label={t("التنقل السريع", "Quick navigation")}
        className="lg:hidden flex items-center gap-4 overflow-x-auto px-4 py-2.5 border-t border-[#E5DEC9]/70 dark:border-[#242C29] text-sm font-bold"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isActive
                  ? "text-[#14532D] dark:text-[#6EE7B7] font-extrabold underline underline-offset-4"
                  : "text-[#57534E] dark:text-[#A8A29E]"
              }`}
            >
              {lang === "en" ? item.labelEn : item.labelAr}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
