import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { PrayerWidget, type PrayerSilentWindow } from "capacitor-prayer-widget";
import { SURAHS_META } from "../data/surahs";
import type {
  AppLanguage,
  AppSection,
  CalculationMethodId,
  ComputedPrayerTimes,
  MadhabId,
  PrayerKey,
} from "../types/islamic";
import {
  computePrayerSchedule,
  formatGregorianDate,
  formatHijriDate,
  formatTimeLocalized,
} from "./prayerCalculator";

export interface WidgetSyncInput {
  lang: AppLanguage;
  locationLabel: string;
  latitude: number;
  longitude: number;
  methodId: CalculationMethodId;
  madhabId: MadhabId;
  schedule: ComputedPrayerTimes;
  lastSurahNumber: number;
  lastAyahNumber: number;
  lastMushafPage: number;
  now: Date;
}

let lastSyncedSignature = "";

export async function syncNativeHomeWidgets(input: WidgetSyncInput): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  const surahMeta = SURAHS_META.find((s) => s.number === input.lastSurahNumber);
  const lastSurahName =
    input.lang === "en"
      ? surahMeta?.englishName || `Surah ${input.lastSurahNumber}`
      : surahMeta?.name || `سورة ${input.lastSurahNumber}`;

  const signature = [
    input.lang,
    input.locationLabel,
    input.schedule.fajr.getTime(),
    input.schedule.isha.getTime(),
    input.schedule.nextPrayer,
    input.lastSurahNumber,
    input.lastAyahNumber,
    input.lastMushafPage,
    input.now.toDateString(),
  ].join("|");

  if (signature === lastSyncedSignature) {
    return;
  }
  lastSyncedSignature = signature;

  const tomorrowDate = new Date(input.now);
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrowSchedule = computePrayerSchedule(
    input.latitude,
    input.longitude,
    input.methodId,
    input.madhabId,
    tomorrowDate
  );

  try {
    await PrayerWidget.syncWidgetData({
      lang: input.lang,
      cityLabel: input.locationLabel,
      hijriDate: formatHijriDate(input.now, input.lang),
      gregorianDate: formatGregorianDate(input.now, input.lang),
      fajrMs: input.schedule.fajr.getTime(),
      sunriseMs: input.schedule.sunrise.getTime(),
      dhuhrMs: input.schedule.dhuhr.getTime(),
      asrMs: input.schedule.asr.getTime(),
      maghribMs: input.schedule.maghrib.getTime(),
      ishaMs: input.schedule.isha.getTime(),
      tomorrowFajrMs: tomorrowSchedule.fajr.getTime(),
      fajrTime: formatTimeLocalized(input.schedule.fajr, input.lang),
      sunriseTime: formatTimeLocalized(input.schedule.sunrise, input.lang),
      dhuhrTime: formatTimeLocalized(input.schedule.dhuhr, input.lang),
      asrTime: formatTimeLocalized(input.schedule.asr, input.lang),
      maghribTime: formatTimeLocalized(input.schedule.maghrib, input.lang),
      ishaTime: formatTimeLocalized(input.schedule.isha, input.lang),
      tomorrowFajrTime: formatTimeLocalized(tomorrowSchedule.fajr, input.lang),
      lastSurahName,
      lastAyahNumber: input.lastAyahNumber,
      lastMushafPage: input.lastMushafPage,
    });
  } catch {
    // Ignore on platforms where widget bridge is unavailable
  }
}

export async function refreshNativeHomeWidgets(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await PrayerWidget.refreshWidgets();
  } catch {
    // ignore
  }
}

const SILENT_FARD_PRAYERS: PrayerKey[] = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
const SILENT_DELAY_AFTER_ADHAN_MS = 10 * 60_000;
const SILENT_DURATION_MS = 20 * 60_000;

export async function checkSilentPolicyAccess(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  try {
    const res = await PrayerWidget.hasSilentPolicyAccess();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function openSilentPolicySettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await PrayerWidget.requestSilentPolicyAccess();
  } catch {
    // ignore
  }
}

export async function syncNativePrayerSilentWindows(input: {
  enabled: boolean;
  latitude: number;
  longitude: number;
  methodId: CalculationMethodId;
  madhabId: MadhabId;
}): Promise<{ granted: boolean }> {
  if (!Capacitor.isNativePlatform()) {
    return { granted: true };
  }

  const windows: PrayerSilentWindow[] = [];
  if (input.enabled) {
    const nowMs = Date.now();
    for (let dayOffset = -1; dayOffset < 8; dayOffset++) {
      const targetDay = new Date(nowMs);
      targetDay.setDate(targetDay.getDate() + dayOffset);
      const daySchedule = computePrayerSchedule(
        input.latitude,
        input.longitude,
        input.methodId,
        input.madhabId,
        targetDay
      );
      for (const prayerKey of SILENT_FARD_PRAYERS) {
        const adhanMs = daySchedule[prayerKey].getTime();
        const startMs = adhanMs + SILENT_DELAY_AFTER_ADHAN_MS;
        const endMs = startMs + SILENT_DURATION_MS;
        if (endMs > nowMs + 1000) {
          windows.push({ startMs, endMs });
        }
      }
    }
  }

  try {
    return await PrayerWidget.syncPrayerSilentWindows({
      enabled: input.enabled,
      windows,
    });
  } catch {
    return { granted: false };
  }
}

export async function setNativeImmersiveFullscreen(enabled: boolean): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const res = await PrayerWidget.setImmersiveFullscreen({ fullscreen: enabled });
    return Boolean(res?.active);
  } catch {
    return false;
  }
}

function mapWidgetSection(rawSection: string | null | undefined): AppSection | null {
  if (!rawSection) return null;
  if (rawSection === "mushaf") return "mushaf";
  if (rawSection === "qibla" || rawSection === "qibla_adhkar") return "qibla_adhkar";
  if (rawSection === "scholar") return "scholar";
  if (rawSection === "studio") return "studio";
  if (rawSection === "muadhin") return "muadhin";
  return null;
}

export function subscribeWidgetNavigation(
  onNavigate: (section: AppSection) => void
): () => void {
  if (!Capacitor.isNativePlatform()) {
    return () => {};
  }

  let disposed = false;
  let listenerHandle: PluginListenerHandle | null = null;

  void PrayerWidget.getPendingLaunchSection()
    .then(({ section }) => {
      if (disposed) return;
      const mapped = mapWidgetSection(section);
      if (mapped) {
        onNavigate(mapped);
      }
    })
    .catch(() => {});

  void PrayerWidget.addListener("widgetAction", ({ section }) => {
    if (disposed) return;
    const mapped = mapWidgetSection(section);
    if (mapped) {
      onNavigate(mapped);
    }
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove().catch(() => {});
      } else {
        listenerHandle = handle;
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    if (listenerHandle) {
      void listenerHandle.remove().catch(() => {});
      listenerHandle = null;
    }
  };
}

export interface NativeCompassSample {
  heading: number;
  accuracy: number;
}

export function subscribeNativeCompass(
  onSample: (sample: NativeCompassSample) => void,
  onUnsupported: () => void,
  coords?: { latitude?: number; longitude?: number }
): () => void {
  if (!Capacitor.isNativePlatform()) {
    onUnsupported();
    return () => {};
  }

  let disposed = false;
  let listenerHandle: PluginListenerHandle | null = null;

  void PrayerWidget.addListener("compassReading", (sample) => {
    if (!disposed) {
      onSample(sample);
    }
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove().catch(() => {});
      } else {
        listenerHandle = handle;
      }
    })
    .catch(() => {});

  const startArgs =
    coords &&
    typeof coords.latitude === "number" &&
    Number.isFinite(coords.latitude) &&
    typeof coords.longitude === "number" &&
    Number.isFinite(coords.longitude)
      ? { latitude: coords.latitude, longitude: coords.longitude }
      : undefined;

  void PrayerWidget.startCompass(startArgs)
    .then(({ supported }) => {
      if (!disposed && !supported) {
        onUnsupported();
      }
    })
    .catch(() => {
      if (!disposed) {
        onUnsupported();
      }
    });

  return () => {
    disposed = true;
    if (listenerHandle) {
      void listenerHandle.remove().catch(() => {});
      listenerHandle = null;
    }
    void PrayerWidget.stopCompass().catch(() => {});
  };
}

let activeAdhanEndListener: PluginListenerHandle | null = null;

export async function stopNativeAdhan(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  if (activeAdhanEndListener) {
    void activeAdhanEndListener.remove().catch(() => {});
    activeAdhanEndListener = null;
  }
  try {
    await PrayerWidget.stopAdhanNative();
  } catch {
    // ignore
  }
}

export async function playNativeAdhan(options: {
  muezzinId: "makkah" | "madinah" | "egypt";
  mode: "full" | "takbir_only";
  onEnded?: () => void;
}): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  if (activeAdhanEndListener) {
    void activeAdhanEndListener.remove().catch(() => {});
    activeAdhanEndListener = null;
  }
  try {
    const handle = await PrayerWidget.addListener("adhanEnded", () => {
      if (activeAdhanEndListener === handle) {
        void handle.remove().catch(() => {});
        activeAdhanEndListener = null;
      }
      options.onEnded?.();
    });
    activeAdhanEndListener = handle;
    const res = await PrayerWidget.playAdhanNative({
      muezzinId: options.muezzinId,
      mode: options.mode,
    });
    if (!res?.started) {
      if (activeAdhanEndListener === handle) {
        void handle.remove().catch(() => {});
        activeAdhanEndListener = null;
      }
      return false;
    }
    return true;
  } catch {
    if (activeAdhanEndListener) {
      void activeAdhanEndListener.remove().catch(() => {});
      activeAdhanEndListener = null;
    }
    return false;
  }
}

export async function hasNativeMicrophonePermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  try {
    const res = await PrayerWidget.hasMicrophonePermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function requestNativeMicrophonePermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  try {
    const res = await PrayerWidget.requestMicrophonePermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

