import { SURAHS_META, SURAH_START_PAGES } from "../data/surahs";
import type {
  AppLanguage,
  AyahSearchResult,
  EnglishQuranPageAyah,
  EnglishQuranPageData,
  MushafPageAyah,
  MushafPageData,
  SurahData,
} from "../types/islamic";
import {
  matchKnownAlias,
  normalizeArabicForSearch,
  parseVerseKeyQuery,
  scoreAyahSearchMatch,
} from "./arabicSearch";

function isStandaloneMobileRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  if (typeof w.Capacitor?.isNativePlatform === "function" && w.Capacitor.isNativePlatform()) {
    return true;
  }
  const protocol = window.location?.protocol || "";
  if (protocol === "capacitor:" || protocol === "file:") return true;
  // Capacitor Android uses https://localhost without Express API backend
  if (protocol === "https:" && window.location?.hostname === "localhost") {
    return true;
  }
  return false;
}

export function normalizeUthmaniText(text: string): string {
  return text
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
}

const API_JSON_CACHE_NAME = "noor-quran-json-v1";

async function readJsonFromCache<T>(url: string): Promise<T | null> {
  if (typeof caches === "undefined") return null;
  try {
    let cached: Response | undefined;
    try {
      const jsonCache = await caches.open(API_JSON_CACHE_NAME);
      cached = await jsonCache.match(url);
    } catch {
      cached = undefined;
    }
    if (!cached) {
      cached = await caches.match(url);
    }
    if (!cached) return null;
    const text = await cached.text();
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith("<")) return null;
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

async function fetchJsonStrict<T>(url: string, timeoutMs = 15000): Promise<T | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return readJsonFromCache<T>(url);
  }
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, { signal: controller?.signal });
    if (!res.ok) {
      return await readJsonFromCache<T>(url);
    }
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct && !ct.includes("json") && !ct.includes("javascript") && !ct.includes("text/plain")) {
      return await readJsonFromCache<T>(url);
    }
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith("<")) {
      return await readJsonFromCache<T>(url);
    }
    const parsed = JSON.parse(trimmed) as T;
    if (typeof caches !== "undefined") {
      caches
        .open(API_JSON_CACHE_NAME)
        .then((cache) =>
          cache.put(
            url,
            new Response(trimmed, {
              status: 200,
              headers: { "Content-Type": "application/json; charset=utf-8" },
            })
          )
        )
        .catch(() => {});
    }
    return parsed;
  } catch {
    return await readJsonFromCache<T>(url);
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

export async function fetchMushafPageOnline(pageNumber: number): Promise<MushafPageData> {
  if (!isStandaloneMobileRuntime()) {
    const localApi = await fetchJsonStrict<MushafPageData>(`/api/quran/page/${pageNumber}`, 12000);
    if (localApi && Array.isArray(localApi.ayahs) && localApi.ayahs.length > 0) {
      return localApi;
    }
  }

  const [uthmaniJson, muyassarJson, waseetJson, enJson, qcJson] = await Promise.all([
    fetchJsonStrict<{
      data?: {
        number: number;
        ayahs: Array<{
          number: number;
          numberInSurah: number;
          juz: number;
          page: number;
          hizbQuarter: number;
          sajda: boolean | { recommended?: boolean; obligatory?: boolean };
          text: string;
          surah: {
            number: number;
            name: string;
            englishName: string;
            revelationType: string;
            numberOfAyahs: number;
          };
        }>;
      };
    }>(`https://api.alquran.cloud/v1/page/${pageNumber}/quran-uthmani`, 16000),
    fetchJsonStrict<{ data?: { ayahs: Array<{ text: string }> } }>(
      `https://api.alquran.cloud/v1/page/${pageNumber}/ar.muyassar`,
      14000
    ),
    fetchJsonStrict<{ data?: { ayahs: Array<{ number: number; text: string }> } }>(
      `https://api.alquran.cloud/v1/page/${pageNumber}/ar.waseet`,
      12000
    ),
    fetchJsonStrict<{ data?: { ayahs: Array<{ text: string }> } }>(
      `https://api.alquran.cloud/v1/page/${pageNumber}/en.sahih`,
      12000
    ),
    fetchJsonStrict<{ verses?: Array<{ verse_key: string; text_uthmani: string }> }>(
      `https://api.quran.com/api/v4/quran/verses/uthmani?page_number=${pageNumber}`,
      12000
    ),
  ]);

  if (!uthmaniJson?.data || !Array.isArray(uthmaniJson.data.ayahs) || uthmaniJson.data.ayahs.length === 0) {
    throw new Error("تعذر جلب صفحة المصحف حالياً، يرجى التحقق من الاتصال بالإنترنت وإعادة المحاولة.");
  }

  const waseetByNumber: Record<number, string> = {};
  for (const w of waseetJson?.data?.ayahs ?? []) {
    if (w.number && w.text) waseetByNumber[w.number] = w.text;
  }

  const quranComMap = new Map<string, string>();
  for (const v of qcJson?.verses ?? []) {
    if (v.verse_key && v.text_uthmani) {
      quranComMap.set(v.verse_key, v.text_uthmani);
    }
  }

  return {
    pageNumber,
    ayahs: uthmaniJson.data.ayahs.map((ayah, idx) => {
      const verseKey = `${ayah.surah.number}:${ayah.numberInSurah}`;
      const rawText = quranComMap.get(verseKey) ?? ayah.text;
      return {
        number: ayah.number,
        numberInSurah: ayah.numberInSurah,
        juz: ayah.juz,
        page: ayah.page,
        hizbQuarter: ayah.hizbQuarter,
        sajda: Boolean(ayah.sajda),
        text: normalizeUthmaniText(rawText),
        tafsir: muyassarJson?.data?.ayahs?.[idx]?.text ?? "",
        tafsirWaseet: waseetByNumber[ayah.number] ?? waseetJson?.data?.ayahs?.[idx]?.text ?? "",
        translation: enJson?.data?.ayahs?.[idx]?.text ?? "",
        surahNumber: ayah.surah.number,
        surahName: ayah.surah.name,
        surahEnglishName: ayah.surah.englishName,
        surahRevelationType: ayah.surah.revelationType,
      };
    }),
  };
}

export async function fetchSurahOnline(surahNumber: number): Promise<SurahData> {
  if (!isStandaloneMobileRuntime()) {
    const localApi = await fetchJsonStrict<SurahData>(`/api/quran/surah/${surahNumber}`, 14000);
    if (localApi && Array.isArray(localApi.ayahs) && localApi.ayahs.length > 0) {
      return localApi;
    }
  }

  const [payload, waseetJson, qcJson] = await Promise.all([
    fetchJsonStrict<{
      data?: Array<{
        number: number;
        name: string;
        englishName: string;
        revelationType: string;
        numberOfAyahs: number;
        ayahs: Array<{
          number: number;
          numberInSurah: number;
          juz: number;
          page: number;
          hizbQuarter: number;
          sajda: boolean | { recommended?: boolean; obligatory?: boolean };
          text: string;
        }>;
      }>;
    }>(`https://api.alquran.cloud/v1/surah/${surahNumber}/editions/quran-uthmani,ar.muyassar,en.sahih`, 18000),
    fetchJsonStrict<{ data?: { ayahs?: Array<{ number: number; text: string }> } }>(
      `https://api.alquran.cloud/v1/surah/${surahNumber}/ar.waseet`,
      14000
    ),
    fetchJsonStrict<{ verses?: Array<{ verse_key: string; text_uthmani: string }> }>(
      `https://api.quran.com/api/v4/quran/verses/uthmani?chapter_number=${surahNumber}`,
      14000
    ),
  ]);

  if (!payload?.data || payload.data.length < 3) {
    throw new Error("تعذر جلب بيانات السورة، يرجى التحقق من الاتصال بالإنترنت.");
  }

  const waseetByNumber: Record<number, string> = {};
  for (const w of waseetJson?.data?.ayahs ?? []) {
    if (w.number && w.text) waseetByNumber[w.number] = w.text;
  }

  const quranComMap = new Map<string, string>();
  for (const v of qcJson?.verses ?? []) {
    if (v.verse_key && v.text_uthmani) quranComMap.set(v.verse_key, v.text_uthmani);
  }

  const [uthmani, muyassar, sahih] = payload.data;
  return {
    number: uthmani.number,
    name: uthmani.name,
    englishName: uthmani.englishName,
    revelationType: uthmani.revelationType,
    numberOfAyahs: uthmani.numberOfAyahs,
    ayahs: uthmani.ayahs.map((ayah, idx) => {
      const verseKey = `${uthmani.number}:${ayah.numberInSurah}`;
      const rawText = quranComMap.get(verseKey) ?? ayah.text;
      return {
        number: ayah.number,
        numberInSurah: ayah.numberInSurah,
        juz: ayah.juz,
        page: ayah.page,
        hizbQuarter: ayah.hizbQuarter,
        sajda: Boolean(ayah.sajda),
        text: normalizeUthmaniText(rawText),
        tafsir: muyassar.ayahs[idx]?.text ?? "",
        tafsirWaseet: waseetByNumber[ayah.number] ?? waseetJson?.data?.ayahs?.[idx]?.text ?? "",
        translation: sahih.ayahs[idx]?.text ?? "",
      };
    }),
  };
}

export async function fetchWaseetTafsirPageOnline(
  pageNumber: number
): Promise<Record<number, string> | null> {
  if (!isStandaloneMobileRuntime()) {
    const localApi = await fetchJsonStrict<{ tafsirByAyah?: Record<number, string> }>(
      `/api/quran/tafsir/waseet/page/${pageNumber}`,
      12000
    );
    if (localApi?.tafsirByAyah) return localApi.tafsirByAyah;
  }
  const direct = await fetchJsonStrict<{ data?: { ayahs?: Array<{ number: number; text: string }> } }>(
    `https://api.alquran.cloud/v1/page/${pageNumber}/ar.waseet`,
    14000
  );
  if (!direct?.data?.ayahs) return null;
  const map: Record<number, string> = {};
  for (const a of direct.data.ayahs) {
    if (a.number && a.text) map[a.number] = a.text;
  }
  return map;
}

export async function fetchWaseetTafsirSurahOnline(
  surahNumber: number
): Promise<Record<number, string> | null> {
  if (!isStandaloneMobileRuntime()) {
    const localApi = await fetchJsonStrict<{ tafsirByAyah?: Record<number, string> }>(
      `/api/quran/tafsir/waseet/surah/${surahNumber}`,
      12000
    );
    if (localApi?.tafsirByAyah) return localApi.tafsirByAyah;
  }
  const direct = await fetchJsonStrict<{ data?: { ayahs?: Array<{ number: number; text: string }> } }>(
    `https://api.alquran.cloud/v1/surah/${surahNumber}/ar.waseet`,
    14000
  );
  if (!direct?.data?.ayahs) return null;
  const map: Record<number, string> = {};
  for (const a of direct.data.ayahs) {
    if (a.number && a.text) map[a.number] = a.text;
  }
  return map;
}

const DB_NAME = "noor-mushaf-offline-v1";
const DB_VERSION = 2;
const STORE_PAGES = "pages";
const STORE_EN_PAGES = "enPages";
const STORE_AUDIO_META = "audioMeta";
export const AUDIO_CACHE_NAME = "noor-quran-audio-v1";

export const JUZ_AYAH_RANGES: Array<[number, number]> = [
  [1, 148],
  [149, 259],
  [260, 385],
  [386, 516],
  [517, 640],
  [641, 750],
  [751, 899],
  [900, 1041],
  [1042, 1200],
  [1201, 1327],
  [1328, 1478],
  [1479, 1648],
  [1649, 1802],
  [1803, 2029],
  [2030, 2214],
  [2215, 2483],
  [2484, 2673],
  [2674, 2875],
  [2876, 3214],
  [3215, 3385],
  [3386, 3563],
  [3564, 3732],
  [3733, 4089],
  [4090, 4264],
  [4265, 4510],
  [4511, 4705],
  [4706, 5104],
  [5105, 5241],
  [5242, 5672],
  [5673, 6236],
];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB not supported"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PAGES)) {
        db.createObjectStore(STORE_PAGES, { keyPath: "pageNumber" });
      }
      if (!db.objectStoreNames.contains(STORE_EN_PAGES)) {
        db.createObjectStore(STORE_EN_PAGES, { keyPath: "pageNumber" });
      }
      if (!db.objectStoreNames.contains(STORE_AUDIO_META)) {
        const audioStore = db.createObjectStore(STORE_AUDIO_META, { keyPath: "key" });
        audioStore.createIndex("byQari", "qariId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
  return dbPromise;
}

export async function getOfflineEnglishPage(
  pageNumber: number
): Promise<EnglishQuranPageData | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_EN_PAGES, "readonly");
      const req = tx.objectStore(STORE_EN_PAGES).get(pageNumber);
      req.onsuccess = () => resolve((req.result as EnglishQuranPageData | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function getOfflinePage(pageNumber: number): Promise<MushafPageData | null> {
  try {
    const db = await openDb();
    const [arPage, enPage] = await Promise.all([
      new Promise<MushafPageData | null>((resolve, reject) => {
        const tx = db.transaction(STORE_PAGES, "readonly");
        const req = tx.objectStore(STORE_PAGES).get(pageNumber);
        req.onsuccess = () => resolve((req.result as MushafPageData | undefined) ?? null);
        req.onerror = () => reject(req.error);
      }),
      getOfflineEnglishPage(pageNumber),
    ]);

    if (!arPage) return null;

    if (enPage && enPage.ayahs.length > 0) {
      const enMap = new Map<number, EnglishQuranPageAyah>();
      for (const ea of enPage.ayahs) {
        enMap.set(ea.number, ea);
      }
      return {
        pageNumber: arPage.pageNumber,
        ayahs: arPage.ayahs.map((a) => {
          const enMatch = enMap.get(a.number);
          return {
            ...a,
            translation: a.translation || enMatch?.translation || "",
            surahEnglishName:
              a.surahEnglishName ||
              enMatch?.surahEnglishName ||
              SURAHS_META.find((s) => s.number === a.surahNumber)?.englishName,
          };
        }),
      };
    }

    return {
      pageNumber: arPage.pageNumber,
      ayahs: arPage.ayahs.map((a) => ({
        ...a,
        surahEnglishName:
          a.surahEnglishName ||
          SURAHS_META.find((s) => s.number === a.surahNumber)?.englishName,
      })),
    };
  } catch {
    return null;
  }
}

export async function saveOfflinePage(pageData: MushafPageData): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PAGES, "readwrite");
      tx.objectStore(STORE_PAGES).put(pageData);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export async function saveSurahPagesOffline(surah: SurahData): Promise<void> {
  if (!surah || !Array.isArray(surah.ayahs) || surah.ayahs.length === 0) return;
  try {
    const pagesMap = new Map<number, MushafPageAyah[]>();
    for (const ayah of surah.ayahs) {
      if (!ayah.page || ayah.page < 1 || ayah.page > 604) continue;
      let list = pagesMap.get(ayah.page);
      if (!list) {
        list = [];
        pagesMap.set(ayah.page, list);
      }
      list.push({
        ...ayah,
        surahNumber: surah.number,
        surahName: surah.name,
        surahEnglishName: surah.englishName,
        surahRevelationType: surah.revelationType,
      });
    }

    const db = await openDb();
    for (const [pageNumber, surahAyahs] of pagesMap.entries()) {
      const existing = await getOfflinePage(pageNumber);
      const mergedMap = new Map<number, MushafPageAyah>();
      if (existing && Array.isArray(existing.ayahs)) {
        for (const a of existing.ayahs) {
          mergedMap.set(a.number, a);
        }
      }
      for (const a of surahAyahs) {
        const prev = mergedMap.get(a.number);
        mergedMap.set(a.number, {
          ...prev,
          ...a,
          tafsir: a.tafsir || prev?.tafsir || "",
          tafsirWaseet: a.tafsirWaseet || prev?.tafsirWaseet || "",
          translation: a.translation || prev?.translation || "",
        });
      }
      const mergedAyahs = Array.from(mergedMap.values()).sort((a, b) => a.number - b.number);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_PAGES, "readwrite");
        tx.objectStore(STORE_PAGES).put({ pageNumber, ayahs: mergedAyahs });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export async function getOfflinePagesCount(): Promise<number> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PAGES, "readonly");
      const req = tx.objectStore(STORE_PAGES).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return 0;
  }
}

export async function getOfflineEnglishPagesCount(): Promise<number> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_EN_PAGES, "readonly");
      const req = tx.objectStore(STORE_EN_PAGES).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return 0;
  }
}

export async function getOfflineSurah(surahNumber: number): Promise<SurahData | null> {
  try {
    const meta = SURAHS_META.find((s) => s.number === surahNumber);
    if (!meta) return null;

    const startPage = SURAH_START_PAGES[surahNumber] ?? 1;
    const nextStartPage = SURAH_START_PAGES[surahNumber + 1] ?? 605;
    const maxPage = Math.min(604, nextStartPage);

    const db = await openDb();
    const collectedAyahs: MushafPageAyah[] = [];
    const enTranslationMap = new Map<number, string>();

    await Promise.all([
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_PAGES, "readonly");
        const store = tx.objectStore(STORE_PAGES);
        const range = IDBKeyRange.bound(startPage, maxPage);
        const req = store.openCursor(range);
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve();
            return;
          }
          const page = cursor.value as MushafPageData;
          for (const a of page.ayahs) {
            if (a.surahNumber === surahNumber) {
              collectedAyahs.push(a);
            }
          }
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      }),
      new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_EN_PAGES, "readonly");
        const store = tx.objectStore(STORE_EN_PAGES);
        const range = IDBKeyRange.bound(startPage, maxPage);
        const req = store.openCursor(range);
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve();
            return;
          }
          const page = cursor.value as EnglishQuranPageData;
          for (const a of page.ayahs) {
            if (a.surahNumber === surahNumber) {
              enTranslationMap.set(a.number, a.translation);
            }
          }
          cursor.continue();
        };
        req.onerror = () => resolve();
      }),
    ]);

    if (collectedAyahs.length < meta.ayahsCount) {
      return null;
    }

    collectedAyahs.sort((a, b) => a.numberInSurah - b.numberInSurah);

    return {
      number: meta.number,
      name: meta.name,
      englishName: meta.englishName,
      revelationType: meta.revelationType,
      numberOfAyahs: meta.ayahsCount,
      ayahs: collectedAyahs.map((a) => ({
        number: a.number,
        numberInSurah: a.numberInSurah,
        juz: a.juz,
        page: a.page,
        hizbQuarter: a.hizbQuarter,
        sajda: a.sajda,
        text: a.text,
        tafsir: a.tafsir,
        tafsirWaseet: a.tafsirWaseet,
        translation: a.translation || enTranslationMap.get(a.number) || "",
      })),
    };
  } catch {
    return null;
  }
}

async function buildFullMushafPagesDirect(
  onProgress: (percent: number, stageLabel: string) => void,
  lang: AppLanguage
): Promise<MushafPageData[]> {
  onProgress(
    18,
    lang === "en"
      ? "Downloading Arabic Mushaf & Tafsir directly..."
      : "جاري تنزيل صفحات المصحف والتفسير من المصدر مباشرة..."
  );

  const [uthmaniJson, muyassarJson, simpleJson, waseetJson, qcJson] = await Promise.all([
    fetchJsonStrict<{
      data?: {
        surahs?: Array<{
          number: number;
          name: string;
          englishName: string;
          revelationType: string;
          ayahs: Array<{
            number: number;
            numberInSurah: number;
            juz: number;
            page: number;
            hizbQuarter: number;
            sajda: boolean | { recommended?: boolean; obligatory?: boolean };
            text: string;
          }>;
        }>;
      };
    }>("https://api.alquran.cloud/v1/quran/quran-uthmani", 45000),
    fetchJsonStrict<{ data?: { surahs?: Array<{ ayahs: Array<{ text: string }> }> } }>(
      "https://api.alquran.cloud/v1/quran/ar.muyassar",
      45000
    ),
    fetchJsonStrict<{ data?: { surahs?: Array<{ ayahs: Array<{ text: string }> }> } }>(
      "https://api.alquran.cloud/v1/quran/quran-simple-clean",
      45000
    ),
    fetchJsonStrict<{ data?: { surahs?: Array<{ ayahs: Array<{ text: string }> }> } }>(
      "https://api.alquran.cloud/v1/quran/ar.waseet",
      45000
    ),
    fetchJsonStrict<{ verses?: Array<{ verse_key: string; text_uthmani: string }> }>(
      "https://api.quran.com/api/v4/quran/verses/uthmani",
      45000
    ),
  ]);

  const surahs = uthmaniJson?.data?.surahs ?? [];
  const muyassarSurahs = muyassarJson?.data?.surahs ?? [];
  const simpleSurahs = simpleJson?.data?.surahs ?? [];
  const waseetSurahs = waseetJson?.data?.surahs ?? [];

  if (surahs.length !== 114) {
    throw new Error(
      lang === "en"
        ? "Failed to download Mushaf & Tafsir from source."
        : "تعذر تنزيل بيانات المصحف والتفسير من الخادم."
    );
  }

  const quranComMap = new Map<string, string>();
  for (const v of qcJson?.verses ?? []) {
    if (v.verse_key && v.text_uthmani) quranComMap.set(v.verse_key, v.text_uthmani);
  }

  const pagesMap = new Map<number, MushafPageAyah[]>();
  for (let p = 1; p <= 604; p++) pagesMap.set(p, []);

  for (let sIdx = 0; sIdx < surahs.length; sIdx++) {
    const surah = surahs[sIdx];
    const mSurah = muyassarSurahs[sIdx];
    const wSurah = waseetSurahs[sIdx];
    const cleanSurah = simpleSurahs[sIdx];

    for (let aIdx = 0; aIdx < surah.ayahs.length; aIdx++) {
      const ayah = surah.ayahs[aIdx];
      const verseKey = `${surah.number}:${ayah.numberInSurah}`;
      const rawUthmani = quranComMap.get(verseKey) ?? ayah.text;
      const normalizedText = normalizeUthmaniText(rawUthmani);
      const bucket = pagesMap.get(ayah.page);
      if (bucket) {
        bucket.push({
          number: ayah.number,
          numberInSurah: ayah.numberInSurah,
          juz: ayah.juz,
          page: ayah.page,
          hizbQuarter: ayah.hizbQuarter,
          sajda: Boolean(ayah.sajda),
          text: normalizedText,
          tafsir: mSurah?.ayahs?.[aIdx]?.text ?? "",
          tafsirWaseet: wSurah?.ayahs?.[aIdx]?.text ?? "",
          searchText: cleanSurah?.ayahs?.[aIdx]?.text ?? normalizedText,
          surahNumber: surah.number,
          surahName: surah.name,
          surahEnglishName: surah.englishName,
          surahRevelationType: surah.revelationType,
        });
      }
    }
  }

  const pages: MushafPageData[] = [];
  for (let p = 1; p <= 604; p++) {
    pages.push({ pageNumber: p, ayahs: pagesMap.get(p) ?? [] });
  }
  return pages;
}

export async function downloadFullMushafOffline(
  onProgress: (percent: number, stageLabel: string) => void,
  lang: AppLanguage = "ar"
): Promise<{ pagesCount: number }> {
  onProgress(
    5,
    lang === "en"
      ? "Connecting to download Arabic Mushaf & Tafsir..."
      : "جاري الاتصال لتحميل المصحف والتفسير..."
  );

  let pages: MushafPageData[] = [];

  if (!isStandaloneMobileRuntime()) {
    try {
      const response = await fetch("/api/quran/offline-bundle");
      const ct = (response.headers.get("content-type") || "").toLowerCase();
      if (response.ok && ct.includes("json")) {
        const totalBytesHeader = Number(response.headers.get("content-length") || 0);
        if (response.body && totalBytesHeader > 0) {
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              const pct = Math.min(60, 5 + Math.round((received / totalBytesHeader) * 55));
              onProgress(
                pct,
                lang === "en"
                  ? "Downloading Mushaf pages (604) & Tafsir..."
                  : "جاري تنزيل صفحات المصحف (٦٠٤ صفحة) والتفسير الميسر..."
              );
            }
          }

          const merged = new Uint8Array(received);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.byteLength;
          }
          const text = new TextDecoder().decode(merged);
          const json = JSON.parse(text) as { pages?: MushafPageData[] };
          pages = json.pages ?? [];
        } else {
          onProgress(
            35,
            lang === "en"
              ? "Downloading Mushaf pages (604) & Tafsir..."
              : "جاري تنزيل صفحات المصحف (٦٠٤ صفحة) والتفسير الميسر..."
          );
          const json = (await response.json()) as { pages?: MushafPageData[] };
          pages = json.pages ?? [];
        }
      }
    } catch {
      pages = [];
    }
  }

  if (pages.length < 604) {
    pages = await buildFullMushafPagesDirect(onProgress, lang);
  }

  if (pages.length < 604) {
    throw new Error(
      lang === "en"
        ? "Mushaf bundle is incomplete, please retry."
        : "حزمة المصحف غير مكتملة، يرجى المحاولة مرة أخرى."
    );
  }

  onProgress(
    68,
    lang === "en"
      ? "Saving Mushaf & search index to device..."
      : "جاري حفظ المصحف وفهرس البحث في ذاكرة الجهاز..."
  );
  const db = await openDb();
  const batchSize = 50;

  for (let i = 0; i < pages.length; i += batchSize) {
    const slice = pages.slice(i, i + batchSize);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PAGES, "readwrite");
      const store = tx.objectStore(STORE_PAGES);
      for (const p of slice) {
        store.put(p);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const pct = 68 + Math.round(((i + slice.length) / pages.length) * 32);
    onProgress(
      Math.min(100, pct),
      lang === "en"
        ? `Saved ${Math.min(604, i + slice.length)} of 604 pages...`
        : `تم حفظ ${Math.min(604, i + slice.length)} من ٦٠٤ صفحة...`
    );
  }

  onProgress(
    100,
    lang === "en"
      ? "Mushaf, Tafsir & offline search index saved."
      : "اكتمل حفظ المصحف والتفسير وفهرس البحث بدون نت."
  );
  return { pagesCount: pages.length };
}

async function buildEnglishQuranPagesDirect(
  onProgress: (percent: number, stageLabel: string) => void,
  lang: AppLanguage
): Promise<EnglishQuranPageData[]> {
  onProgress(
    25,
    lang === "en"
      ? "Downloading English Quran (Saheeh International) directly..."
      : "جاري تنزيل المصحف الإنجليزي مباشرة..."
  );

  const json = await fetchJsonStrict<{
    data?: {
      surahs?: Array<{
        number: number;
        name: string;
        englishName: string;
        ayahs: Array<{
          number: number;
          numberInSurah: number;
          juz: number;
          page: number;
          text: string;
        }>;
      }>;
    };
  }>("https://api.alquran.cloud/v1/quran/en.sahih", 45000);

  const surahs = json?.data?.surahs ?? [];
  if (surahs.length !== 114) {
    throw new Error(
      lang === "en"
        ? "Failed to download English Quran bundle."
        : "تعذر تنزيل حزمة القرآن الكريم باللغة الإنجليزية."
    );
  }

  const pagesMap = new Map<number, EnglishQuranPageAyah[]>();
  for (let p = 1; p <= 604; p++) pagesMap.set(p, []);

  for (const surah of surahs) {
    for (const ayah of surah.ayahs) {
      const bucket = pagesMap.get(ayah.page);
      if (bucket) {
        bucket.push({
          number: ayah.number,
          numberInSurah: ayah.numberInSurah,
          juz: ayah.juz,
          page: ayah.page,
          surahNumber: surah.number,
          surahName: surah.name,
          surahEnglishName: surah.englishName,
          translation: ayah.text,
        });
      }
    }
  }

  const pages: EnglishQuranPageData[] = [];
  for (let p = 1; p <= 604; p++) {
    pages.push({ pageNumber: p, ayahs: pagesMap.get(p) ?? [] });
  }
  return pages;
}

export async function downloadEnglishQuranOffline(
  onProgress: (percent: number, stageLabel: string) => void,
  lang: AppLanguage = "en"
): Promise<{ pagesCount: number }> {
  onProgress(
    5,
    lang === "en"
      ? "Connecting to download English Quran (Saheeh International)..."
      : "جاري الاتصال لتحميل المصحف باللغة الإنجليزية..."
  );

  let pages: EnglishQuranPageData[] = [];

  if (!isStandaloneMobileRuntime()) {
    try {
      const response = await fetch("/api/quran/offline-bundle-en");
      const ct = (response.headers.get("content-type") || "").toLowerCase();
      if (response.ok && ct.includes("json")) {
        const totalBytesHeader = Number(response.headers.get("content-length") || 0);
        if (response.body && totalBytesHeader > 0) {
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              const pct = Math.min(60, 5 + Math.round((received / totalBytesHeader) * 55));
              onProgress(
                pct,
                lang === "en"
                  ? "Downloading English Quran (604 pages, 6,236 verses)..."
                  : "جاري تنزيل المصحف الإنجليزي (٦٠٤ صفحة)..."
              );
            }
          }

          const merged = new Uint8Array(received);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.byteLength;
          }
          const text = new TextDecoder().decode(merged);
          const json = JSON.parse(text) as { pages?: EnglishQuranPageData[] };
          pages = json.pages ?? [];
        } else {
          onProgress(
            35,
            lang === "en"
              ? "Downloading English Quran (604 pages, 6,236 verses)..."
              : "جاري تنزيل المصحف الإنجليزي (٦٠٤ صفحة)..."
          );
          const json = (await response.json()) as { pages?: EnglishQuranPageData[] };
          pages = json.pages ?? [];
        }
      }
    } catch {
      pages = [];
    }
  }

  if (pages.length < 604) {
    pages = await buildEnglishQuranPagesDirect(onProgress, lang);
  }

  if (pages.length < 604) {
    throw new Error(
      lang === "en"
        ? "English Quran bundle is incomplete, please retry."
        : "حزمة القرآن الإنجليزي غير مكتملة، يرجى المحاولة مرة أخرى."
    );
  }

  onProgress(
    68,
    lang === "en"
      ? "Saving English Quran & search index offline..."
      : "جاري حفظ القرآن الإنجليزي وفهرس البحث في ذاكرة الجهاز..."
  );

  const db = await openDb();
  const batchSize = 50;
  for (let i = 0; i < pages.length; i += batchSize) {
    const slice = pages.slice(i, i + batchSize);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_EN_PAGES, "readwrite");
      const store = tx.objectStore(STORE_EN_PAGES);
      for (const p of slice) {
        store.put(p);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const pct = 68 + Math.round(((i + slice.length) / pages.length) * 32);
    onProgress(
      Math.min(100, pct),
      lang === "en"
        ? `Saved ${Math.min(604, i + slice.length)} of 604 pages...`
        : `تم حفظ ${Math.min(604, i + slice.length)} من ٦٠٤ صفحة...`
    );
  }

  onProgress(
    100,
    lang === "en"
      ? "English Quran (Saheeh International) ready offline."
      : "اكتمل حفظ القرآن الكريم باللغة الإنجليزية بدون نت."
  );
  return { pagesCount: pages.length };
}

export async function clearOfflineMushaf(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PAGES, "readwrite");
    tx.objectStore(STORE_PAGES).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearOfflineEnglishQuran(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_EN_PAGES, "readwrite");
    tx.objectStore(STORE_EN_PAGES).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function searchAyahOffline(
  query: string,
  limit = 40
): Promise<{ results: AyahSearchResult[]; indexedPagesCount: number }> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { results: [], indexedPagesCount: await getOfflinePagesCount() };
  }

  const verseKey = parseVerseKeyQuery(trimmed);
  const normalizedQuery = normalizeArabicForSearch(trimmed);
  const aliasMatch = matchKnownAlias(normalizedQuery);
  const queryTokens = normalizedQuery.split(" ").filter(Boolean);

  if (!verseKey && !aliasMatch && normalizedQuery.length < 2) {
    return { results: [], indexedPagesCount: await getOfflinePagesCount() };
  }

  const db = await openDb();
  const scored: Array<{ score: number; item: AyahSearchResult }> = [];
  let pagesCount = 0;

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PAGES, "readonly");
    const req = tx.objectStore(STORE_PAGES).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      pagesCount++;
      const page = cursor.value as MushafPageData;
      for (const ayah of page.ayahs) {
        const normText = normalizeArabicForSearch(ayah.searchText || ayah.text);
        const normSurah = normalizeArabicForSearch(ayah.surahName);
        const score = scoreAyahSearchMatch(
          normalizedQuery,
          queryTokens,
          normText,
          normSurah,
          ayah.surahNumber,
          ayah.numberInSurah,
          verseKey,
          aliasMatch
        );
        if (score > 0) {
          scored.push({
            score,
            item: {
              number: ayah.number,
              numberInSurah: ayah.numberInSurah,
              surahNumber: ayah.surahNumber,
              surahName: ayah.surahName,
              surahEnglishName:
                ayah.surahEnglishName ||
                SURAHS_META.find((s) => s.number === ayah.surahNumber)?.englishName,
              page: ayah.page,
              juz: ayah.juz,
              text: ayah.text,
              tafsir: ayah.tafsir,
              translation: ayah.translation,
            },
          });
        }
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });

  scored.sort((a, b) => b.score - a.score || a.item.number - b.item.number);
  return {
    results: scored.slice(0, limit).map((s) => s.item),
    indexedPagesCount: pagesCount,
  };
}

export async function searchEnglishAyahOffline(
  query: string,
  limit = 40
): Promise<{ results: AyahSearchResult[]; indexedPagesCount: number }> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { results: [], indexedPagesCount: await getOfflineEnglishPagesCount() };
  }

  const verseKey = parseVerseKeyQuery(trimmed);
  const lowerQuery = trimmed.toLowerCase();
  const tokens = lowerQuery.split(/\s+/).filter(Boolean);

  if (!verseKey && lowerQuery.length < 2) {
    return { results: [], indexedPagesCount: await getOfflineEnglishPagesCount() };
  }

  const db = await openDb();
  const scored: Array<{ score: number; item: AyahSearchResult }> = [];
  let pagesCount = 0;

  // Optionally also grab Arabic text from pages store if cached
  const arabicByGlobal = new Map<number, { text: string; tafsir: string }>();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_PAGES, "readonly");
    const req = tx.objectStore(STORE_PAGES).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const p = cursor.value as MushafPageData;
      for (const a of p.ayahs) {
        arabicByGlobal.set(a.number, { text: a.text, tafsir: a.tafsir });
      }
      cursor.continue();
    };
    req.onerror = () => resolve();
  });

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_EN_PAGES, "readonly");
    const req = tx.objectStore(STORE_EN_PAGES).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      pagesCount++;
      const page = cursor.value as EnglishQuranPageData;
      for (const ayah of page.ayahs) {
        let score = 0;
        if (
          verseKey &&
          ayah.surahNumber === verseKey.surahNumber &&
          ayah.numberInSurah === verseKey.ayahNumber
        ) {
          score += 1000;
        }
        const hay = ayah.translation.toLowerCase();
        const surahHay = ayah.surahEnglishName.toLowerCase();
        if (hay.includes(lowerQuery)) {
          score += 120;
        } else if (surahHay.includes(lowerQuery)) {
          score += 40;
        } else if (tokens.length > 0 && tokens.every((tk) => hay.includes(tk))) {
          score += 65;
        }

        if (score > 0) {
          const ar = arabicByGlobal.get(ayah.number);
          scored.push({
            score,
            item: {
              number: ayah.number,
              numberInSurah: ayah.numberInSurah,
              surahNumber: ayah.surahNumber,
              surahName: ayah.surahName,
              surahEnglishName: ayah.surahEnglishName,
              page: ayah.page,
              juz: ayah.juz,
              text: ar?.text || "",
              tafsir: ar?.tafsir || "",
              translation: ayah.translation,
            },
          });
        }
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });

  scored.sort((a, b) => b.score - a.score || a.item.number - b.item.number);
  return {
    results: scored.slice(0, limit).map((s) => s.item),
    indexedPagesCount: pagesCount,
  };
}

interface ArabicSearchCorpusEntry {
  number: number;
  numberInSurah: number;
  surahNumber: number;
  surahName: string;
  surahEnglishName: string;
  page: number;
  juz: number;
  text: string;
  normText: string;
  normSurah: string;
}

interface EnglishSearchCorpusEntry {
  number: number;
  numberInSurah: number;
  surahNumber: number;
  surahName: string;
  surahEnglishName: string;
  page: number;
  juz: number;
  translation: string;
}

let memoryArabicSearchCorpus: ArabicSearchCorpusEntry[] | null = null;

let memoryEnglishSearchCorpus: EnglishSearchCorpusEntry[] | null = null;

export async function searchAyahOnline(
  query: string,
  limit = 40
): Promise<{ totalMatches: number; results: AyahSearchResult[] }> {
  const trimmed = query.trim();
  if (!trimmed) return { totalMatches: 0, results: [] };

  if (!isStandaloneMobileRuntime()) {
    const apiRes = await fetchJsonStrict<{
      totalMatches?: number;
      results?: AyahSearchResult[];
    }>(`/api/quran/search?q=${encodeURIComponent(trimmed)}&limit=${limit}`, 15000);
    if (apiRes && Array.isArray(apiRes.results)) {
      return {
        totalMatches: apiRes.totalMatches ?? apiRes.results.length,
        results: apiRes.results,
      };
    }
  }

  const verseKey = parseVerseKeyQuery(trimmed);
  if (verseKey) {
    const directAyah = await fetchJsonStrict<{
      data?: Array<{
        number: number;
        numberInSurah: number;
        juz: number;
        page: number;
        text: string;
        surah: { number: number; name: string; englishName: string };
      }>;
    }>(
      `https://api.alquran.cloud/v1/ayah/${verseKey.surahNumber}:${verseKey.ayahNumber}/editions/quran-uthmani,ar.muyassar,en.sahih`,
      12000
    );
    const items = directAyah?.data;
    if (items && items.length >= 1) {
      const uth = items[0];
      return {
        totalMatches: 1,
        results: [
          {
            number: uth.number,
            numberInSurah: uth.numberInSurah,
            surahNumber: uth.surah.number,
            surahName: uth.surah.name,
            surahEnglishName: uth.surah.englishName,
            page: uth.page,
            juz: uth.juz,
            text: normalizeUthmaniText(uth.text),
            tafsir: items[1]?.text ?? "",
            translation: items[2]?.text ?? "",
          },
        ],
      };
    }
  }

  const hasLatin = /[a-zA-Z]/.test(trimmed);
  if (hasLatin) {
    if (!memoryEnglishSearchCorpus) {
      const json = await fetchJsonStrict<{
        data?: {
          surahs?: Array<{
            number: number;
            name: string;
            englishName: string;
            ayahs: Array<{
              number: number;
              numberInSurah: number;
              juz: number;
              page: number;
              text: string;
            }>;
          }>;
        };
      }>("https://api.alquran.cloud/v1/quran/en.sahih", 40000);
      const list: EnglishSearchCorpusEntry[] = [];
      for (const s of json?.data?.surahs ?? []) {
        for (const a of s.ayahs) {
          list.push({
            number: a.number,
            numberInSurah: a.numberInSurah,
            surahNumber: s.number,
            surahName: s.name,
            surahEnglishName: s.englishName,
            page: a.page,
            juz: a.juz,
            translation: a.text,
          });
        }
      }
      if (list.length > 0) memoryEnglishSearchCorpus = list;
    }

    if (!memoryEnglishSearchCorpus) {
      throw new Error("Unable to search verses right now.");
    }

    const lowerQ = trimmed.toLowerCase();
    const tokens = lowerQ.split(/\s+/).filter(Boolean);
    const scored: Array<{ score: number; item: AyahSearchResult }> = [];
    for (const item of memoryEnglishSearchCorpus) {
      let score = 0;
      const hay = item.translation.toLowerCase();
      const surahHay = item.surahEnglishName.toLowerCase();
      if (hay.includes(lowerQ)) score += 120;
      else if (surahHay.includes(lowerQ)) score += 45;
      else if (tokens.length > 0 && tokens.every((tk) => hay.includes(tk))) score += 70;
      if (score > 0) {
        scored.push({
          score,
          item: {
            number: item.number,
            numberInSurah: item.numberInSurah,
            surahNumber: item.surahNumber,
            surahName: item.surahName,
            surahEnglishName: item.surahEnglishName,
            page: item.page,
            juz: item.juz,
            text: "",
            tafsir: "",
            translation: item.translation,
          },
        });
      }
    }
    scored.sort((a, b) => b.score - a.score || a.item.number - b.item.number);
    return {
      totalMatches: scored.length,
      results: scored.slice(0, limit).map((s) => s.item),
    };
  }

  if (!memoryArabicSearchCorpus) {
    const json = await fetchJsonStrict<{
      data?: {
        surahs?: Array<{
          number: number;
          name: string;
          englishName: string;
          ayahs: Array<{
            number: number;
            numberInSurah: number;
            juz: number;
            page: number;
            text: string;
          }>;
        }>;
      };
    }>("https://api.alquran.cloud/v1/quran/quran-simple-clean", 40000);
    const list: ArabicSearchCorpusEntry[] = [];
    for (const s of json?.data?.surahs ?? []) {
      const normSurah = normalizeArabicForSearch(s.name);
      for (const a of s.ayahs) {
        list.push({
          number: a.number,
          numberInSurah: a.numberInSurah,
          surahNumber: s.number,
          surahName: s.name,
          surahEnglishName: s.englishName,
          page: a.page,
          juz: a.juz,
          text: a.text,
          normText: normalizeArabicForSearch(a.text),
          normSurah,
        });
      }
    }
    if (list.length > 0) memoryArabicSearchCorpus = list;
  }

  if (!memoryArabicSearchCorpus) {
    throw new Error("تعذر البحث عن الآيات حالياً.");
  }

  const normalizedQuery = normalizeArabicForSearch(trimmed);
  const aliasMatch = matchKnownAlias(normalizedQuery);
  const queryTokens = normalizedQuery.split(" ").filter(Boolean);
  const scored: Array<{ score: number; item: AyahSearchResult }> = [];

  for (const entry of memoryArabicSearchCorpus) {
    const score = scoreAyahSearchMatch(
      normalizedQuery,
      queryTokens,
      entry.normText,
      entry.normSurah,
      entry.surahNumber,
      entry.numberInSurah,
      verseKey,
      aliasMatch
    );
    if (score > 0) {
      scored.push({
        score,
        item: {
          number: entry.number,
          numberInSurah: entry.numberInSurah,
          surahNumber: entry.surahNumber,
          surahName: entry.surahName,
          surahEnglishName: entry.surahEnglishName,
          page: entry.page,
          juz: entry.juz,
          text: entry.text,
          tafsir: "",
        },
      });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.item.number - b.item.number);
  return {
    totalMatches: scored.length,
    results: scored.slice(0, limit).map((s) => s.item),
  };
}

// =========================================================================
// Offline Qari Audio Storage (CacheStorage + IndexedDB metadata index)
// =========================================================================

export function getSurahGlobalAyahNumbers(surahNumber: number): number[] {
  let start = 1;
  for (const s of SURAHS_META) {
    if (s.number === surahNumber) {
      return Array.from({ length: s.ayahsCount }, (_, idx) => start + idx);
    }
    start += s.ayahsCount;
  }
  return [];
}

export function getJuzGlobalAyahNumbers(juzNumber: number): number[] {
  const pair = JUZ_AYAH_RANGES[juzNumber - 1];
  if (!pair) return [];
  const [start, end] = pair;
  return Array.from({ length: end - start + 1 }, (_, idx) => start + idx);
}

export function getAllQuranGlobalAyahNumbers(): number[] {
  return Array.from({ length: 6236 }, (_, idx) => idx + 1);
}

export function getAyahAudioProxyPath(qariId: string, ayahNumber: number): string {
  return `/api/quran/audio/${encodeURIComponent(qariId)}/${ayahNumber}`;
}

export function getAyahAudioDirectUrl(qariId: string, ayahNumber: number): string {
  return `https://cdn.islamic.network/quran/audio/128/${encodeURIComponent(qariId)}/${ayahNumber}.mp3`;
}

async function recordAudioMeta(qariId: string, ayahNumber: number): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIO_META, "readwrite");
      tx.objectStore(STORE_AUDIO_META).put({
        key: `${qariId}:${ayahNumber}`,
        qariId,
        ayahNumber,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function getQariCachedAyahSet(qariId: string): Promise<Set<number>> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIO_META, "readonly");
      const index = tx.objectStore(STORE_AUDIO_META).index("byQari");
      const req = index.getAll(IDBKeyRange.only(qariId));
      req.onsuccess = () => {
        const set = new Set<number>();
        for (const item of req.result as Array<{ ayahNumber: number }>) {
          set.add(item.ayahNumber);
        }
        resolve(set);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return new Set();
  }
}

let proxyAudioUnavailable = false;

export async function resolvePlayableAyahAudio(
  qariId: string,
  ayahNumber: number
): Promise<{ src: string; isObjectUrl: boolean; isCached: boolean }> {
  const cacheKey = getAyahAudioProxyPath(qariId, ayahNumber);
  const directUrl = getAyahAudioDirectUrl(qariId, ayahNumber);

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(AUDIO_CACHE_NAME);
      const cached =
        (await cache.match(cacheKey)) ??
        (await cache.match(directUrl)) ??
        (await caches.match(cacheKey)) ??
        (await caches.match(directUrl));
      if (cached) {
        const blob = await cached.blob();
        const objectUrl = URL.createObjectURL(blob);
        return { src: objectUrl, isObjectUrl: true, isCached: true };
      }
    } catch {
      // fall through
    }
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("هذه الآية غير محمّلة للاستماع بدون إنترنت. / This Ayah is not downloaded for offline playback.");
  }

  const isStaticHost =
    typeof window !== "undefined" && window.location.hostname.endsWith(".github.io");
  const shouldTryProxy = !isStandaloneMobileRuntime() && !isStaticHost && !proxyAudioUnavailable;

  if (shouldTryProxy) {
    try {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? window.setTimeout(() => controller.abort(), 3500) : null;
      try {
        const res = await fetch(cacheKey, { signal: controller?.signal });
        const ct = (res.headers.get("content-type") ?? "").toLowerCase();
        if (res.ok && (ct.includes("audio") || ct.includes("octet-stream"))) {
          if (typeof caches !== "undefined") {
            try {
              const cache = await caches.open(AUDIO_CACHE_NAME);
              await cache.put(cacheKey, res.clone());
              await recordAudioMeta(qariId, ayahNumber);
            } catch {
              // ignore cache write error
            }
          }
          const blob = await res.blob();
          const objectUrl = URL.createObjectURL(blob);
          return { src: objectUrl, isObjectUrl: true, isCached: true };
        }
        if (res.status === 404 || ct.includes("text/html")) {
          proxyAudioUnavailable = true;
        }
      } finally {
        if (timer !== null) window.clearTimeout(timer);
      }
    } catch {
      // Fall back to direct CDN URL
    }
  }

  if (typeof caches !== "undefined") {
    fetch(directUrl)
      .then(async (res) => {
        if (!res.ok) return;
        const ct = (res.headers.get("content-type") ?? "").toLowerCase();
        if (!ct.includes("audio") && !ct.includes("octet-stream")) return;
        const cache = await caches.open(AUDIO_CACHE_NAME);
        await cache.put(cacheKey, res.clone());
        await recordAudioMeta(qariId, ayahNumber);
      })
      .catch(() => {});
  }

  return { src: directUrl, isObjectUrl: false, isCached: false };
}

export async function downloadAudioBatch(options: {
  qariId: string;
  ayahNumbers: number[];
  onProgress: (info: { completed: number; total: number; failed: number }) => void;
  signal?: AbortSignal;
}): Promise<{ downloaded: number; skipped: number; failed: number }> {
  const { qariId, ayahNumbers, onProgress, signal } = options;
  if (typeof caches === "undefined") {
    throw new Error("CacheStorage is not supported in this browser.");
  }

  const uniqueAyahs = Array.from(new Set(ayahNumbers)).filter((n) => n >= 1 && n <= 6236);
  const existingSet = await getQariCachedAyahSet(qariId);
  const pending = uniqueAyahs.filter((n) => !existingSet.has(n));
  const skipped = uniqueAyahs.length - pending.length;

  if (pending.length === 0) {
    onProgress({ completed: uniqueAyahs.length, total: uniqueAyahs.length, failed: 0 });
    return { downloaded: 0, skipped, failed: 0 };
  }

  const cache = await caches.open(AUDIO_CACHE_NAME);
  let completed = skipped;
  let downloaded = 0;
  let failed = 0;
  const total = uniqueAyahs.length;

  onProgress({ completed, total, failed });

  const CONCURRENCY = 5;
  let cursor = 0;
  const preferDirect = isStandaloneMobileRuntime();

  async function worker(): Promise<void> {
    while (cursor < pending.length) {
      if (signal?.aborted) return;
      const myIdx = cursor++;
      const ayahNum = pending[myIdx];
      const cacheKey = getAyahAudioProxyPath(qariId, ayahNum);
      const directUrl = getAyahAudioDirectUrl(qariId, ayahNum);

      try {
        let res = await fetch(preferDirect ? directUrl : cacheKey, { signal });
        let ct = res.headers.get("content-type") ?? "";
        if (!preferDirect && (!res.ok || (!ct.includes("audio") && !ct.includes("octet-stream")))) {
          res = await fetch(directUrl, { signal });
          ct = res.headers.get("content-type") ?? "";
        }
        if (!res.ok || (!ct.includes("audio") && !ct.includes("octet-stream"))) {
          failed++;
        } else {
          await cache.put(cacheKey, res);
          await recordAudioMeta(qariId, ayahNum);
          downloaded++;
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          return;
        }
        failed++;
      } finally {
        completed++;
        onProgress({ completed, total, failed });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pending.length) }, () => worker()));
  return { downloaded, skipped, failed };
}

export async function clearQariAudio(qariId: string): Promise<void> {
  const cachedSet = await getQariCachedAyahSet(qariId);
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(AUDIO_CACHE_NAME);
      for (const ayahNum of cachedSet) {
        await cache.delete(getAyahAudioProxyPath(qariId, ayahNum));
        await cache.delete(getAyahAudioDirectUrl(qariId, ayahNum));
      }
    } catch {
      // ignore
    }
  }

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIO_META, "readwrite");
    const store = tx.objectStore(STORE_AUDIO_META);
    const index = store.index("byQari");
    const req = index.openCursor(IDBKeyRange.only(qariId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      cursor.delete();
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
