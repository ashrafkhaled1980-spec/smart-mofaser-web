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

  const response = await fetch("/api/quran/offline-bundle");
  if (!response.ok) {
    throw new Error(
      lang === "en"
        ? "Failed to download Mushaf & Tafsir from server."
        : "تعذر تنزيل بيانات المصحف والتفسير من الخادم."
    );
  }

  let pages: MushafPageData[] = [];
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

  const response = await fetch("/api/quran/offline-bundle-en");
  if (!response.ok) {
    throw new Error(
      lang === "en"
        ? "Failed to download English Quran bundle from server."
        : "تعذر تنزيل حزمة القرآن الكريم باللغة الإنجليزية."
    );
  }

  let pages: EnglishQuranPageData[] = [];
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

export async function resolvePlayableAyahAudio(
  qariId: string,
  ayahNumber: number
): Promise<{ src: string; isObjectUrl: boolean; isCached: boolean }> {
  const proxyUrl = getAyahAudioProxyPath(qariId, ayahNumber);

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(AUDIO_CACHE_NAME);
      const cached = await cache.match(proxyUrl);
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

  if (typeof caches !== "undefined") {
    fetch(proxyUrl)
      .then(async (res) => {
        if (!res.ok) return;
        const ct = res.headers.get("content-type") ?? "";
        if (!ct.includes("audio") && !ct.includes("octet-stream")) return;
        const cache = await caches.open(AUDIO_CACHE_NAME);
        await cache.put(proxyUrl, res.clone());
        await recordAudioMeta(qariId, ayahNumber);
      })
      .catch(() => {});
  }

  return { src: proxyUrl, isObjectUrl: false, isCached: false };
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

  async function worker(): Promise<void> {
    while (cursor < pending.length) {
      if (signal?.aborted) return;
      const myIdx = cursor++;
      const ayahNum = pending[myIdx];
      const url = getAyahAudioProxyPath(qariId, ayahNum);

      try {
        const res = await fetch(url, { signal });
        const ct = res.headers.get("content-type") ?? "";
        if (!res.ok || (!ct.includes("audio") && !ct.includes("octet-stream"))) {
          failed++;
        } else {
          await cache.put(url, res);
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
