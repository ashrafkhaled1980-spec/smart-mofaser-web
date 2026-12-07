import { Capacitor } from "@capacitor/core";
import {
  LocalNotifications,
  type Channel,
  type LocalNotificationSchema,
} from "@capacitor/local-notifications";
import type {
  AppLanguage,
  CalculationMethodId,
  MadhabId,
  PrayerKey,
} from "../types/islamic";
import type { AdhanMuezzinId } from "./audioEngine";
import {
  PRAYER_LABELS_AR,
  PRAYER_LABELS_EN,
  computePrayerSchedule,
} from "./prayerCalculator";

export type NotificationPermissionState = "granted" | "denied" | "default" | "unsupported";

export interface NativePrayerScheduleConfig {
  latitude: number;
  longitude: number;
  locationLabel: string;
  methodId: CalculationMethodId;
  madhabId: MadhabId;
  prayerAlerts: Record<PrayerKey, boolean>;
  prayerReminderAlerts: Record<PrayerKey, boolean>;
  reminderOffsetMin: number;
  muezzinId: AdhanMuezzinId;
  salawatEnabled?: boolean;
  salawatIntervalHours?: number;
  lang: AppLanguage;
  daysAhead?: number;
  requestPermissionIfNeeded?: boolean;
}

const CHANNEL_ADHAN_MAKKAH = "adhan_makkah_v2";
const CHANNEL_ADHAN_MADINAH = "adhan_madinah_v2";
const CHANNEL_ADHAN_EGYPT = "adhan_egypt_v2";
const LEGACY_ADHAN_CHANNEL_IDS = [
  "adhan_makkah_v1",
  "adhan_madinah_v1",
  "adhan_egypt_v1",
];
const CHANNEL_PRE_REMINDER = "prayer_prereminder_v1";
const CHANNEL_SALAWAT = "salawat_reminder_v1";
const CHANNEL_SILENT_BANNER = "silent_banner_v1";

const FARD_PRAYERS: PrayerKey[] = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
const REMINDER_PRAYERS: PrayerKey[] = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];

let cachedNativePermState: NotificationPermissionState = "default";
let nativeChannelsReady = false;
let exactPromptedThisSession = false;

function mapCapacitorPermission(display: string | undefined): NotificationPermissionState {
  if (display === "granted") return "granted";
  if (display === "denied") return "denied";
  return "default";
}

function getMuezzinChannelConfig(muezzinId: AdhanMuezzinId): {
  channelId: string;
  sound: string;
} {
  if (muezzinId === "madinah") {
    return { channelId: CHANNEL_ADHAN_MADINAH, sound: "adhan_madinah.mp3" };
  }
  if (muezzinId === "egypt") {
    return { channelId: CHANNEL_ADHAN_EGYPT, sound: "adhan_egypt.mp3" };
  }
  return { channelId: CHANNEL_ADHAN_MAKKAH, sound: "adhan_makkah.mp3" };
}

async function ensureNativeChannels(): Promise<void> {
  if (!Capacitor.isNativePlatform() || nativeChannelsReady) return;
  if (Capacitor.getPlatform() !== "android") {
    nativeChannelsReady = true;
    return;
  }

  for (const oldId of LEGACY_ADHAN_CHANNEL_IDS) {
    try {
      await LocalNotifications.deleteChannel({ id: oldId });
    } catch {
      // Ignore if legacy channel does not exist
    }
  }

  const channels: Channel[] = [
    {
      id: CHANNEL_ADHAN_MAKKAH,
      name: "أذان الحرم المكي",
      description: "تنبيهات دخول وقت الصلاة بصوت أذان الحرم المكي",
      sound: "adhan_makkah.mp3",
      importance: 5,
      visibility: 1,
      vibration: true,
    },
    {
      id: CHANNEL_ADHAN_MADINAH,
      name: "أذان الحرم النبوي",
      description: "تنبيهات دخول وقت الصلاة بصوت أذان المسجد النبوي",
      sound: "adhan_madinah.mp3",
      importance: 5,
      visibility: 1,
      vibration: true,
    },
    {
      id: CHANNEL_ADHAN_EGYPT,
      name: "الأذان المصري",
      description: "تنبيهات دخول وقت الصلاة بالأذان المصري",
      sound: "adhan_egypt.mp3",
      importance: 5,
      visibility: 1,
      vibration: true,
    },
    {
      id: CHANNEL_PRE_REMINDER,
      name: "التنبيه قبل الأذان",
      description: "إشعارات التذكير المسبق قبل دخول وقت الصلاة",
      importance: 4,
      visibility: 1,
      vibration: true,
    },
    {
      id: CHANNEL_SALAWAT,
      name: "تنبيه الصلاة على النبي ﷺ",
      description: "التذكير الدوري بالصلاة على النبي محمد ﷺ",
      importance: 3,
      visibility: 1,
      vibration: true,
    },
    {
      id: CHANNEL_SILENT_BANNER,
      name: "معاينة الإشعارات",
      description: "عرض إشعار بصري صامت أثناء تجربة الصوت المنطوق",
      importance: 2,
      visibility: 1,
      vibration: false,
    },
  ];

  for (const ch of channels) {
    try {
      await LocalNotifications.createChannel(ch);
    } catch {
      // Ignore individual channel errors on older Android versions
    }
  }
  nativeChannelsReady = true;
}

export function isNativeMobileApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function getNotificationPermissionState(): NotificationPermissionState {
  if (Capacitor.isNativePlatform()) {
    return cachedNativePermState;
  }
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  return Notification.permission;
}

export async function syncNotificationPermissionState(): Promise<NotificationPermissionState> {
  if (Capacitor.isNativePlatform()) {
    try {
      const status = await LocalNotifications.checkPermissions();
      cachedNativePermState = mapCapacitorPermission(status.display);
      return cachedNativePermState;
    } catch {
      return cachedNativePermState;
    }
  }
  return getNotificationPermissionState();
}

export async function requestNotificationPermission(
  promptExactAlarms = true
): Promise<NotificationPermissionState> {
  if (Capacitor.isNativePlatform()) {
    try {
      const current = await LocalNotifications.checkPermissions();
      let mapped = mapCapacitorPermission(current.display);
      if (mapped !== "granted") {
        const requested = await LocalNotifications.requestPermissions();
        mapped = mapCapacitorPermission(requested.display);
      }
      cachedNativePermState = mapped;

      if (mapped === "granted") {
        await ensureNativeChannels();
        if (Capacitor.getPlatform() === "android" && promptExactAlarms) {
          try {
            const exact = await LocalNotifications.checkExactNotificationSetting();
            if (exact.exact_alarm !== "granted") {
              exactPromptedThisSession = true;
              await LocalNotifications.changeExactNotificationSetting();
            }
          } catch {
            // Exact alarm settings helper may not be supported on older Android
          }
        }
      }
      return mapped;
    } catch {
      return cachedNativePermState;
    }
  }

  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  if (Notification.permission === "granted" || Notification.permission === "denied") {
    return Notification.permission;
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export async function showMobilePrayerNotification(
  title: string,
  body: string,
  tag?: string,
  optionsArg?: { silent?: boolean }
): Promise<boolean> {
  const isSilent = optionsArg?.silent === true;
  if (Capacitor.isNativePlatform()) {
    try {
      const status = await LocalNotifications.checkPermissions();
      cachedNativePermState = mapCapacitorPermission(status.display);
      if (cachedNativePermState !== "granted") {
        return false;
      }
      await ensureNativeChannels();
      const id = 900000 + (Math.floor(Date.now() / 100) % 90000);
      await LocalNotifications.schedule({
        notifications: [
          {
            id,
            title,
            body,
            channelId: isSilent ? CHANNEL_SILENT_BANNER : CHANNEL_PRE_REMINDER,
            schedule: {
              at: new Date(Date.now() + 200),
              allowWhileIdle: true,
            },
            foreground: true,
            autoCancel: true,
            extra: tag ? { tag } : undefined,
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return false;
  }
  if (Notification.permission !== "granted") {
    return false;
  }

  const baseUrl = ((import.meta.env?.BASE_URL as string | undefined) || "/").replace(/\/?$/, "/");
  const iconUrl = `${baseUrl}pwa-192x192.png`;

  const options: NotificationOptions & {
    renotify?: boolean;
    vibrate?: number[];
    silent?: boolean;
  } = {
    body,
    icon: iconUrl,
    badge: iconUrl,
    dir: "rtl",
    lang: "ar",
    tag: tag || "noor-prayer-alert",
    renotify: true,
    ...(isSilent ? { silent: true } : { vibrate: [200, 100, 200] }),
  };

  try {
    if ("serviceWorker" in navigator) {
      const reg =
        (await navigator.serviceWorker.getRegistration()) ||
        (await navigator.serviceWorker.ready.catch(() => undefined));
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, options);
        return true;
      }
    }
  } catch {
    // Fall back to standard Notification constructor on desktop browsers
  }

  try {
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

export async function scheduleNativePrayerNotifications(
  config: NativePrayerScheduleConfig
): Promise<{ scheduled: number; permission: NotificationPermissionState }> {
  if (!Capacitor.isNativePlatform()) {
    return { scheduled: 0, permission: getNotificationPermissionState() };
  }

  try {
    let perm = await syncNotificationPermissionState();
    if (perm !== "granted" && config.requestPermissionIfNeeded) {
      perm = await requestNotificationPermission(true);
    }
    if (perm !== "granted") {
      return { scheduled: 0, permission: perm };
    }

    let exactGranted = true;
    if (Capacitor.getPlatform() === "android") {
      try {
        let exact = await LocalNotifications.checkExactNotificationSetting();
        if (
          exact.exact_alarm !== "granted" &&
          config.requestPermissionIfNeeded &&
          !exactPromptedThisSession
        ) {
          exactPromptedThisSession = true;
          await LocalNotifications.changeExactNotificationSetting();
          exact = await LocalNotifications.checkExactNotificationSetting();
        }
        exactGranted = exact.exact_alarm === "granted";
      } catch {
        exactGranted = true;
      }
    }

    await ensureNativeChannels();

    // Cancel previously scheduled prayer, pre-reminder, and salawat notifications
    try {
      const pending = await LocalNotifications.getPending();
      const toCancel = pending.notifications
        .filter((n) => n.id >= 100000 && n.id < 400000)
        .map((n) => ({ id: n.id }));
      if (toCancel.length > 0) {
        await LocalNotifications.cancel({ notifications: toCancel });
      }
    } catch {
      // Continue with scheduling even if pending lookup fails
    }

    const nowMs = Date.now();
    const minFutureMs = nowMs + 5000;
    const daysAhead = Math.max(1, Math.min(14, config.daysAhead ?? 7));
    const { channelId: adhanChannelId, sound: adhanSound } = getMuezzinChannelConfig(
      config.muezzinId
    );
    const isEn = config.lang === "en";
    const notifications: LocalNotificationSchema[] = [];

    for (let dayOffset = 0; dayOffset < daysAhead; dayOffset++) {
      const targetDay = new Date(nowMs);
      targetDay.setDate(targetDay.getDate() + dayOffset);

      const daySchedule = computePrayerSchedule(
        config.latitude,
        config.longitude,
        config.methodId,
        config.madhabId,
        targetDay
      );

      // 1. Exact prayer time Adhan notifications with chosen Adhan sound
      FARD_PRAYERS.forEach((prayerKey, idx) => {
        if (!config.prayerAlerts[prayerKey]) return;
        const atDate = daySchedule[prayerKey];
        if (atDate.getTime() <= minFutureMs) return;

        const prayerName = isEn ? PRAYER_LABELS_EN[prayerKey] : PRAYER_LABELS_AR[prayerKey];
        notifications.push({
          id: 100000 + dayOffset * 100 + idx,
          title: isEn ? `Time for ${prayerName} Adhan` : `حان الآن موعد أذان ${prayerName}`,
          body: isEn
            ? `Come to prayer · ${config.locationLabel}`
            : `حيّ على الصلاة · ${config.locationLabel}`,
          channelId: adhanChannelId,
          sound: adhanSound,
          schedule: {
            at: atDate,
            allowWhileIdle: true,
          },
          isExactNotification: exactGranted,
          foreground: true,
          autoCancel: true,
          extra: {
            type: "adhan",
            prayerKey,
            muezzinId: config.muezzinId,
          },
        });
      });

      // 2. Pre-prayer advance reminder notifications according to selected offset minutes
      if (config.reminderOffsetMin > 0) {
        REMINDER_PRAYERS.forEach((prayerKey, idx) => {
          if (!config.prayerReminderAlerts[prayerKey]) return;
          const prayerDate = daySchedule[prayerKey];
          const reminderDate = new Date(
            prayerDate.getTime() - config.reminderOffsetMin * 60_000
          );
          if (reminderDate.getTime() <= minFutureMs) return;

          const prayerName = isEn ? PRAYER_LABELS_EN[prayerKey] : PRAYER_LABELS_AR[prayerKey];
          const title = isEn
            ? prayerKey === "sunrise"
              ? "Sunrise is approaching"
              : `${prayerName} prayer is approaching`
            : prayerKey === "sunrise"
            ? "اقترب وقت الشروق"
            : `اقتربت صلاة ${prayerName}`;
          const body = isEn
            ? prayerKey === "sunrise"
              ? `${config.reminderOffsetMin} minutes remaining until Sunrise`
              : `${config.reminderOffsetMin} minutes remaining until ${prayerName} Adhan`
            : prayerKey === "sunrise"
            ? `يتبقى ${config.reminderOffsetMin} دقيقة على وقت الشروق`
            : `يتبقى ${config.reminderOffsetMin} دقيقة على موعد الأذان`;

          notifications.push({
            id: 200000 + dayOffset * 100 + idx,
            title,
            body,
            channelId: CHANNEL_PRE_REMINDER,
            schedule: {
              at: reminderDate,
              allowWhileIdle: true,
            },
            isExactNotification: exactGranted,
            foreground: true,
            autoCancel: true,
            extra: {
              type: "pre_reminder",
              prayerKey,
              offsetMin: config.reminderOffsetMin,
            },
          });
        });
      }
    }

    // 3. Periodic Salawat reminders in background when enabled
    if (config.salawatEnabled) {
      const intervalHours = Math.max(1, Math.min(12, config.salawatIntervalHours ?? 1));
      const occurrences = Math.min(12, Math.floor(48 / intervalHours));
      for (let i = 1; i <= occurrences; i++) {
        const atDate = new Date(nowMs + i * intervalHours * 3600_000);
        notifications.push({
          id: 300000 + i,
          title: isEn ? "Salawat Reminder" : "اللهم صلِّ وسلم وبارك على نبينا محمد",
          body: isEn
            ? "O Allah, send peace and blessings upon our Prophet Muhammad ﷺ"
            : "تذكير بالصلاة على النبي ﷺ",
          channelId: CHANNEL_SALAWAT,
          schedule: {
            at: atDate,
            allowWhileIdle: true,
          },
          isExactNotification: exactGranted,
          foreground: true,
          autoCancel: true,
          extra: {
            type: "salawat",
          },
        });
      }
    }

    if (notifications.length > 0) {
      await LocalNotifications.schedule({ notifications });
    }

    return { scheduled: notifications.length, permission: perm };
  } catch {
    return { scheduled: 0, permission: cachedNativePermState };
  }
}
