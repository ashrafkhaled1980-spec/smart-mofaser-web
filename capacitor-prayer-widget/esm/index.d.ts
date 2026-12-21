import type { PluginListenerHandle } from "@capacitor/core";

export interface PrayerWidgetSyncPayload {
  lang: "ar" | "en";
  cityLabel: string;
  hijriDate: string;
  gregorianDate: string;
  fajrMs: number;
  sunriseMs: number;
  dhuhrMs: number;
  asrMs: number;
  maghribMs: number;
  ishaMs: number;
  tomorrowFajrMs: number;
  fajrTime: string;
  sunriseTime: string;
  dhuhrTime: string;
  asrTime: string;
  maghribTime: string;
  ishaTime: string;
  tomorrowFajrTime: string;
  lastSurahName: string;
  lastAyahNumber: number;
  lastMushafPage: number;
}

export interface PrayerSilentWindow {
  startMs: number;
  endMs: number;
}

export interface PrayerWidgetPlugin {
  syncWidgetData(data: PrayerWidgetSyncPayload): Promise<void>;
  refreshWidgets(): Promise<void>;
  getPendingLaunchSection(): Promise<{ section: string | null }>;
  hasSilentPolicyAccess(): Promise<{ granted: boolean }>;
  requestSilentPolicyAccess(): Promise<void>;
  syncPrayerSilentWindows(data: {
    enabled: boolean;
    windows: PrayerSilentWindow[];
  }): Promise<{ granted: boolean }>;
  setImmersiveFullscreen(data: {
    fullscreen: boolean;
  }): Promise<{ active: boolean }>;
  startCompass(options?: {
    latitude?: number;
    longitude?: number;
  }): Promise<{ supported: boolean }>;
  stopCompass(): Promise<void>;
  playAdhanNative(data: {
    muezzinId: "makkah" | "madinah" | "egypt";
    mode: "full" | "takbir_only";
  }): Promise<{ started: boolean }>;
  stopAdhanNative(): Promise<void>;
  hasMicrophonePermission(): Promise<{ granted: boolean }>;
  requestMicrophonePermission(): Promise<{ granted: boolean }>;
  addListener(
    eventName: "widgetAction",
    listenerFunc: (event: { section: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "compassReading",
    listenerFunc: (event: { heading: number; accuracy: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "adhanEnded",
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

export declare const PrayerWidget: PrayerWidgetPlugin;
