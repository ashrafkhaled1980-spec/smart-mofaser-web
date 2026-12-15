export function normalizeArabicForSearch(text: string): string {
  return text
    .replace(/\uFEFF/g, "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    // Remove tatweel, tashkeel, and Uthmani Quranic annotation signs
    .replace(/[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    // Normalize small high/low letters if present
    .replace(/[\u06E6\u06E7]/g, "ي")
    // Normalize Alef variants (including Alef Wasla ٱ)
    .replace(/[\u0622\u0623\u0625\u0671]/g, "ا")
    // Normalize Alef Maksura & Hamza forms for flexible Arabic search
    .replace(/\u0649/g, "ي")
    .replace(/\u0624/g, "و")
    .replace(/\u0626/g, "ي")
    .replace(/\u0629/g, "ه")
    // Remove punctuation
    .replace(/[^\u0621-\u064Aa-zA-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export interface ParsedVerseKeyQuery {
  surahNumber: number;
  ayahNumber: number;
}

export function parseVerseKeyQuery(query: string): ParsedVerseKeyQuery | null {
  const normalizedDigits = query
    .trim()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  const match = normalizedDigits.match(/^(\d{1,3})\s*[:/\-]\s*(\d{1,3})$/);
  if (!match) return null;
  const surahNumber = Number(match[1]);
  const ayahNumber = Number(match[2]);
  if (
    !Number.isInteger(surahNumber) ||
    surahNumber < 1 ||
    surahNumber > 114 ||
    !Number.isInteger(ayahNumber) ||
    ayahNumber < 1
  ) {
    return null;
  }
  return { surahNumber, ayahNumber };
}

const KNOWN_VERSE_ALIASES: Array<{ keywords: string[]; surah: number; ayah: number }> = [
  { keywords: ["ايه الكرسي", "آية الكرسي", "الكرسي"], surah: 2, ayah: 255 },
  { keywords: ["اواخر البقره", "خواتيم البقره", "امن الرسول"], surah: 2, ayah: 285 },
  { keywords: ["سيد الاستغفار"], surah: 3, ayah: 135 },
  { keywords: ["ايه الدين", "أطول آية", "اطول ايه"], surah: 2, ayah: 282 },
  { keywords: ["ايه النور", "الله نور السماوات"], surah: 24, ayah: 35 },
];

export function matchKnownAlias(normalizedQuery: string): { surah: number; ayah: number } | null {
  for (const entry of KNOWN_VERSE_ALIASES) {
    if (entry.keywords.some((kw) => normalizeArabicForSearch(kw) === normalizedQuery)) {
      return { surah: entry.surah, ayah: entry.ayah };
    }
  }
  return null;
}

export function scoreAyahSearchMatch(
  normalizedQuery: string,
  queryTokens: string[],
  normalizedText: string,
  normalizedSurahName: string,
  surahNumber: number,
  numberInSurah: number,
  verseKey: ParsedVerseKeyQuery | null,
  aliasMatch: { surah: number; ayah: number } | null
): number {
  if (verseKey && verseKey.surahNumber === surahNumber && verseKey.ayahNumber === numberInSurah) {
    return 1000;
  }
  if (aliasMatch && aliasMatch.surah === surahNumber && aliasMatch.ayah === numberInSurah) {
    return 950;
  }
  if (!normalizedQuery) return 0;

  if (normalizedText.includes(normalizedQuery)) {
    return normalizedText.startsWith(normalizedQuery) ? 500 : 350;
  }

  const combined = `${normalizedSurahName} ${normalizedText}`;
  if (queryTokens.length > 1 && queryTokens.every((t) => combined.includes(t))) {
    return 180;
  }

  return 0;
}
