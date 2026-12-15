import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { AppLanguage } from "../types/islamic";

interface LanguageContextValue {
  lang: AppLanguage;
  isRtl: boolean;
  setLang: (lang: AppLanguage) => void;
  toggleLang: () => void;
  t: (ar: string, en: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<AppLanguage>(() => {
    try {
      const saved = localStorage.getItem("noor_app_lang");
      return saved === "en" ? "en" : "ar";
    } catch {
      return "ar";
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("noor_app_lang", lang);
    } catch {
      // ignore
    }
    const html = document.documentElement;
    html.lang = lang;
    html.dir = lang === "ar" ? "rtl" : "ltr";
    document.title =
      lang === "ar"
        ? "مؤذن ومصحف المفسر الذكي — المصحف الشريف ومواقيت الصلاة"
        : "Muadhin & Mushaf Al-Mufassir — Holy Quran & Prayer Times";
  }, [lang]);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => (prev === "ar" ? "en" : "ar"));
  }, []);

  const t = useCallback(
    (ar: string, en: string) => (lang === "en" ? en : ar),
    [lang]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      isRtl: lang === "ar",
      setLang,
      toggleLang,
      t,
    }),
    [lang, setLang, toggleLang, t]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      lang: "ar",
      isRtl: true,
      setLang: () => {},
      toggleLang: () => {},
      t: (ar) => ar,
    };
  }
  return ctx;
}
