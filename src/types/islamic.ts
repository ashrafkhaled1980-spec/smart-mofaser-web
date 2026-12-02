export type AppLanguage = "ar" | "en";

export type TafsirId = "muyassar" | "waseet";

export type AppSection = "muadhin" | "mushaf" | "qibla_adhkar" | "scholar" | "studio";

export interface SurahMeta {
  number: number;
  name: string;
  englishName: string;
  ayahsCount: number;
  revelationType: "Meccan" | "Medinan";
  juzStart: number;
}

export interface AyahItem {
  number: number;
  numberInSurah: number;
  juz: number;
  page: number;
  hizbQuarter: number;
  sajda: boolean;
  text: string;
  tafsir: string;
  tafsirWaseet?: string;
  translation: string;
}

export interface SurahData {
  number: number;
  name: string;
  englishName: string;
  revelationType: string;
  numberOfAyahs: number;
  ayahs: AyahItem[];
}

export interface MushafPageAyah {
  number: number;
  numberInSurah: number;
  juz: number;
  page: number;
  hizbQuarter: number;
  sajda: boolean;
  text: string;
  tafsir: string;
  tafsirWaseet?: string;
  translation?: string;
  searchText?: string;
  surahNumber: number;
  surahName: string;
  surahEnglishName?: string;
  surahRevelationType: string;
}

export interface MushafPageData {
  pageNumber: number;
  ayahs: MushafPageAyah[];
}

export interface EnglishQuranPageAyah {
  number: number;
  numberInSurah: number;
  juz: number;
  page: number;
  surahNumber: number;
  surahName: string;
  surahEnglishName: string;
  translation: string;
}

export interface EnglishQuranPageData {
  pageNumber: number;
  ayahs: EnglishQuranPageAyah[];
}

export interface AyahSearchResult {
  number: number;
  numberInSurah: number;
  surahNumber: number;
  surahName: string;
  surahEnglishName?: string;
  page: number;
  juz: number;
  text: string;
  tafsir: string;
  tafsirWaseet?: string;
  translation?: string;
}

export interface CityOption {
  id: string;
  nameAr: string;
  nameEn: string;
  countryAr: string;
  countryEn: string;
  latitude: number;
  longitude: number;
  methodId: CalculationMethodId;
}

export type LocationSource = "gps" | "manual-search" | "ip" | "server" | "timezone";

export interface CustomLocation {
  latitude: number;
  longitude: number;
  label: string;
  city?: string;
  country?: string;
  countryCode?: string;
  cityLang?: AppLanguage;
  source?: LocationSource;
  accuracyScore?: number;
  accuracyMeters?: number;
}

export type CalculationMethodId =
  | "UmmAlQura"
  | "Egyptian"
  | "MuslimWorldLeague"
  | "Dubai"
  | "Qatar"
  | "Kuwait"
  | "Karachi"
  | "NorthAmerica"
  | "MoonsightingCommittee";

export type MadhabId = "Shafi" | "Hanafi";

export type PrayerKey = "fajr" | "sunrise" | "dhuhr" | "asr" | "maghrib" | "isha";

export interface ComputedPrayerTimes {
  fajr: Date;
  sunrise: Date;
  dhuhr: Date;
  asr: Date;
  maghrib: Date;
  isha: Date;
  middleOfTheNight: Date;
  lastThirdOfTheNight: Date;
  qiblaAngle: number;
  kaabaDistanceKm: number;
  nextPrayer: PrayerKey | "none";
  nextPrayerTime: Date | null;
  currentPrayer: PrayerKey | "none";
}

export interface BookmarkEntry {
  surahNumber: number;
  surahName: string;
  ayahNumberInSurah: number;
  pageNumber?: number;
  category?: "reading" | "hifz";
  text: string;
  note?: string;
  savedAt: string;
}

export interface DhikrItem {
  id: string;
  category: "morning" | "evening" | "after_prayer" | "sleep" | "quranic_dua" | "general";
  text: string;
  translationEn?: string;
  count: number;
  reference: string;
  referenceEn?: string;
  benefit?: string;
}

export interface QariOption {
  id: string;
  nameAr: string;
  nameEn: string;
  styleAr: string;
  styleEn: string;
}

export type ChatModelId =
  | "gemini-4-hydrogen"
  | "gemini-4-carbon"
  | "gemini-4-neon"
  | "gemini-3.1-flash-lite";

export type ScholarRoleId = "tafsir" | "hifz" | "fiqh" | "tadabbur";

export interface ChatMessage {
  id: string;
  role: "user" | "model";
  text: string;
  model?: ChatModelId;
  timestamp: string;
}

export interface GeneratedArtItem {
  id: string;
  prompt: string;
  imageDataUrl: string;
  imageSize: "1K" | "2K" | "4K";
  aspectRatio: string;
  caption?: string;
  createdAt: string;
}

export interface MosquePlace {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  distanceMeters: number;
  osmUri: string;
  directionsUri: string;
}
