import {
  CalculationMethod,
  Coordinates,
  Madhab,
  Prayer,
  PrayerTimes,
  Qibla,
  SunnahTimes,
} from "adhan";
import type {
  AppLanguage,
  CalculationMethodId,
  ComputedPrayerTimes,
  MadhabId,
  PrayerKey,
} from "../types/islamic";

function resolveCalculationParams(methodId: CalculationMethodId, madhabId: MadhabId) {
  let params;
  switch (methodId) {
    case "UmmAlQura":
      params = CalculationMethod.UmmAlQura();
      break;
    case "Egyptian":
      params = CalculationMethod.Egyptian();
      break;
    case "MuslimWorldLeague":
      params = CalculationMethod.MuslimWorldLeague();
      break;
    case "Dubai":
      params = CalculationMethod.Dubai();
      break;
    case "Qatar":
      params = CalculationMethod.Qatar();
      break;
    case "Kuwait":
      params = CalculationMethod.Kuwait();
      break;
    case "Karachi":
      params = CalculationMethod.Karachi();
      break;
    case "NorthAmerica":
      params = CalculationMethod.NorthAmerica();
      break;
    case "MoonsightingCommittee":
      params = CalculationMethod.MoonsightingCommittee();
      break;
    default:
      params = CalculationMethod.UmmAlQura();
  }
  params.madhab = madhabId === "Hanafi" ? Madhab.Hanafi : Madhab.Shafi;
  return params;
}

function mapAdhanPrayer(p: (typeof Prayer)[keyof typeof Prayer]): PrayerKey | "none" {
  switch (p) {
    case Prayer.Fajr:
      return "fajr";
    case Prayer.Sunrise:
      return "sunrise";
    case Prayer.Dhuhr:
      return "dhuhr";
    case Prayer.Asr:
      return "asr";
    case Prayer.Maghrib:
      return "maghrib";
    case Prayer.Isha:
      return "isha";
    default:
      return "none";
  }
}

export function calculateKaabaDistanceKm(lat: number, lng: number): number {
  const kaabaLat = 21.422487;
  const kaabaLng = 39.826206;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(kaabaLat - lat);
  const dLon = toRad(kaabaLng - lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat)) * Math.cos(toRad(kaabaLat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function computePrayerSchedule(
  latitude: number,
  longitude: number,
  methodId: CalculationMethodId,
  madhabId: MadhabId,
  now: Date = new Date()
): ComputedPrayerTimes {
  const coords = new Coordinates(latitude, longitude);
  const params = resolveCalculationParams(methodId, madhabId);
  const prayerTimes = new PrayerTimes(coords, now, params);
  const sunnahTimes = new SunnahTimes(prayerTimes);
  const qiblaAngle = Qibla(coords);

  let nextPrayer = mapAdhanPrayer(prayerTimes.nextPrayer(now));
  let nextPrayerTime = prayerTimes.timeForPrayer(prayerTimes.nextPrayer(now));

  if (nextPrayer === "none" || !nextPrayerTime) {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowPrayers = new PrayerTimes(coords, tomorrow, params);
    nextPrayer = "fajr";
    nextPrayerTime = tomorrowPrayers.fajr;
  }

  return {
    fajr: prayerTimes.fajr,
    sunrise: prayerTimes.sunrise,
    dhuhr: prayerTimes.dhuhr,
    asr: prayerTimes.asr,
    maghrib: prayerTimes.maghrib,
    isha: prayerTimes.isha,
    middleOfTheNight: sunnahTimes.middleOfTheNight,
    lastThirdOfTheNight: sunnahTimes.lastThirdOfTheNight,
    qiblaAngle,
    kaabaDistanceKm: calculateKaabaDistanceKm(latitude, longitude),
    nextPrayer,
    nextPrayerTime,
    currentPrayer: mapAdhanPrayer(prayerTimes.currentPrayer(now)),
  };
}

export const PRAYER_LABELS_AR: Record<PrayerKey, string> = {
  fajr: "الفجر",
  sunrise: "الشروق",
  dhuhr: "الظهر",
  asr: "العصر",
  maghrib: "المغرب",
  isha: "العشاء",
};

export const PRAYER_LABELS_EN: Record<PrayerKey, string> = {
  fajr: "Fajr",
  sunrise: "Sunrise",
  dhuhr: "Dhuhr",
  asr: "Asr",
  maghrib: "Maghrib",
  isha: "Isha",
};

export function formatTimeArabic(date: Date): string {
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(date);
  } catch {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
}

export function formatTimeLocalized(date: Date, lang: AppLanguage = "ar"): string {
  try {
    return new Intl.DateTimeFormat(lang === "en" ? "en-US" : "ar-EG", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(date);
  } catch {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
}

export function formatCountdown(target: Date | null, now: Date): string {
  if (!target) return "00:00:00";
  const diffMs = Math.max(0, target.getTime() - now.getTime());
  const totalSec = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hours, mins, secs].map((v) => String(v).padStart(2, "0")).join(":");
}

export function formatHijriDate(date: Date, lang: AppLanguage = "ar"): string {
  const locale = lang === "en" ? "en-US-u-ca-islamic-umalqura" : "ar-SA-u-ca-islamic-umalqura";
  const fallbackLocale = lang === "en" ? "en-US" : "ar-SA";
  try {
    return new Intl.DateTimeFormat(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date);
  } catch {
    try {
      return new Intl.DateTimeFormat(fallbackLocale, {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(date);
    } catch {
      return date.toDateString();
    }
  }
}

export function formatGregorianDate(date: Date, lang: AppLanguage = "ar"): string {
  try {
    return new Intl.DateTimeFormat(lang === "en" ? "en-US" : "ar-EG", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date);
  } catch {
    return date.toLocaleDateString();
  }
}
