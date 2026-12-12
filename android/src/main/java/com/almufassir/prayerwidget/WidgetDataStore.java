package com.almufassir.prayerwidget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import java.util.Locale;

final class WidgetDataStore {

    static final String PREFS_NAME = "AlMufassirWidgetPrefs";
    static final String ACTION_REFRESH_WIDGETS = "com.almufassir.prayerwidget.ACTION_REFRESH_WIDGETS";
    static final String ACTION_NEXT_DHIKR = "com.almufassir.prayerwidget.ACTION_NEXT_DHIKR";
    static final String EXTRA_OPEN_SECTION = "openSection";

    static final String KEY_HAS_DATA = "hasData";
    static final String KEY_LANG = "lang";
    static final String KEY_CITY = "cityLabel";
    static final String KEY_HIJRI = "hijriDate";
    static final String KEY_GREGORIAN = "gregorianDate";

    static final String KEY_FAJR_MS = "fajrMs";
    static final String KEY_SUNRISE_MS = "sunriseMs";
    static final String KEY_DHUHR_MS = "dhuhrMs";
    static final String KEY_ASR_MS = "asrMs";
    static final String KEY_MAGHRIB_MS = "maghribMs";
    static final String KEY_ISHA_MS = "ishaMs";
    static final String KEY_TOMORROW_FAJR_MS = "tomorrowFajrMs";

    static final String KEY_FAJR_TIME = "fajrTime";
    static final String KEY_SUNRISE_TIME = "sunriseTime";
    static final String KEY_DHUHR_TIME = "dhuhrTime";
    static final String KEY_ASR_TIME = "asrTime";
    static final String KEY_MAGHRIB_TIME = "maghribTime";
    static final String KEY_ISHA_TIME = "ishaTime";
    static final String KEY_TOMORROW_FAJR_TIME = "tomorrowFajrTime";

    static final String KEY_LAST_SURAH = "lastSurahName";
    static final String KEY_LAST_AYAH = "lastAyahNumber";
    static final String KEY_LAST_PAGE = "lastMushafPage";
    static final String KEY_DHIKR_INDEX = "dhikrIndex";

    private static final String[][] DAILY_ITEMS_AR = {
        { "﴿أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ﴾", "سورة الرعد · آية ٢٨" },
        { "﴿فَاذْكُرُونِي أَذْكُرْكُمْ وَاشْكُرُوا لِي وَلَا تَكْفُرُونِ﴾", "سورة البقرة · آية ١٥٢" },
        { "﴿وَمَن يَتَّقِ اللَّهَ يَجْعَل لَّهُ مَخْرَجًا﴾", "سورة الطلاق · آية ٢" },
        { "﴿إِنَّ مَعَ الْعُسْرِ يُسْرًا﴾", "سورة الشرح · آية ٦" },
        { "اللَّهُمَّ صَلِّ وَسَلِّمْ وَبَارِكْ عَلَى نَبِيِّنَا مُحَمَّدٍ", "الصلاة على النبي ﷺ" },
        { "سُبْحَانَ اللَّهِ وَبِحَمْدِهِ ، سُبْحَانَ اللَّهِ الْعَظِيمِ", "أذكار التسبيح" },
        { "حَسْبُنَا اللَّهُ وَنِعْمَ الْوَكِيلُ", "أذكار التفويض والتوكل" },
        { "لَا إِلَهَ إِلَّا أَنْتَ سُبْحَانَكَ إِنِّي كُنْتُ مِنَ الظَّالِمِينَ", "دعاء ذي النون" },
        { "رَبِّ اشْرَحْ لِي صَدْرِي وَيَسِّرْ لِي أَمْرِي", "سورة طه · آية ٢٥-٢٦" },
        { "أَسْتَغْفِرُ اللَّهَ الْعَظِيمَ وَأَتُوبُ إِلَيْهِ", "أذكار الاستغفار" },
    };

    private static final String[][] DAILY_ITEMS_EN = {
        { "\"Unquestionably, by the remembrance of Allah hearts are assured.\"", "Surah Ar-Ra'd · 13:28" },
        { "\"So remember Me; I will remember you.\"", "Surah Al-Baqarah · 2:152" },
        { "\"Whoever fears Allah — He will make for him a way out.\"", "Surah At-Talaq · 65:2" },
        { "\"Indeed, with hardship will be ease.\"", "Surah Ash-Sharh · 94:6" },
        { "O Allah, send peace and blessings upon our Prophet Muhammad", "Salawat" },
        { "SubhanAllahi wa bihamdihi, SubhanAllahil-Azim", "Dhikr of Praise" },
        { "HasbunAllahu wa ni'mal-Wakil", "Sufficient for us is Allah" },
        { "La ilaha illa Anta Subhanaka inni kuntu minaz-zalimin", "Dua of Yunus" },
    };

    private WidgetDataStore() {}

    static SharedPreferences getPrefs(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    static final class NextPrayerInfo {
        final int slotIndex; // 0=fajr, 1=sunrise, 2=dhuhr, 3=asr, 4=maghrib, 5=isha
        final String label;
        final String timeText;
        final String remainingText;
        final boolean hasSchedule;

        NextPrayerInfo(int slotIndex, String label, String timeText, String remainingText, boolean hasSchedule) {
            this.slotIndex = slotIndex;
            this.label = label;
            this.timeText = timeText;
            this.remainingText = remainingText;
            this.hasSchedule = hasSchedule;
        }
    }

    static NextPrayerInfo computeNextPrayer(Context context) {
        SharedPreferences prefs = getPrefs(context);
        String lang = prefs.getString(KEY_LANG, "ar");
        boolean isEn = "en".equals(lang);

        if (!prefs.getBoolean(KEY_HAS_DATA, false)) {
            return new NextPrayerInfo(
                -1,
                isEn ? "Open app to sync" : "الصلاة القادمة",
                "--:--",
                isEn ? "Tap to load times" : "افتح التطبيق لتحديث المواقيت",
                false
            );
        }

        long nowMs = System.currentTimeMillis();
        long[] timesMs = new long[] {
            prefs.getLong(KEY_FAJR_MS, 0L),
            prefs.getLong(KEY_SUNRISE_MS, 0L),
            prefs.getLong(KEY_DHUHR_MS, 0L),
            prefs.getLong(KEY_ASR_MS, 0L),
            prefs.getLong(KEY_MAGHRIB_MS, 0L),
            prefs.getLong(KEY_ISHA_MS, 0L),
        };
        String[] labels = isEn
            ? new String[] { "Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha" }
            : new String[] { "الفجر", "الشروق", "الظهر", "العصر", "المغرب", "العشاء" };
        String[] formatted = new String[] {
            prefs.getString(KEY_FAJR_TIME, "--:--"),
            prefs.getString(KEY_SUNRISE_TIME, "--:--"),
            prefs.getString(KEY_DHUHR_TIME, "--:--"),
            prefs.getString(KEY_ASR_TIME, "--:--"),
            prefs.getString(KEY_MAGHRIB_TIME, "--:--"),
            prefs.getString(KEY_ISHA_TIME, "--:--"),
        };

        int nextIdx = -1;
        long targetMs = 0L;
        String targetTime = "--:--";

        for (int i = 0; i < timesMs.length; i++) {
            if (timesMs[i] > nowMs) {
                nextIdx = i;
                targetMs = timesMs[i];
                targetTime = formatted[i];
                break;
            }
        }

        if (nextIdx == -1) {
            long tomorrowFajrMs = prefs.getLong(KEY_TOMORROW_FAJR_MS, 0L);
            if (tomorrowFajrMs > nowMs) {
                nextIdx = 0;
                targetMs = tomorrowFajrMs;
                targetTime = prefs.getString(KEY_TOMORROW_FAJR_TIME, formatted[0]);
            } else {
                nextIdx = 0;
                targetTime = formatted[0];
                return new NextPrayerInfo(
                    0,
                    labels[0],
                    targetTime,
                    isEn ? "Open app for today" : "اضغط لتحديث اليوم",
                    true
                );
            }
        }

        long diffMinutes = Math.max(1L, (targetMs - nowMs + 59999L) / 60000L);
        long hours = diffMinutes / 60L;
        long mins = diffMinutes % 60L;

        String remaining;
        if (isEn) {
            if (hours > 0) {
                remaining = String.format(Locale.US, "in %dh %dm", hours, mins);
            } else {
                remaining = String.format(Locale.US, "in %dm", mins);
            }
        } else {
            if (hours > 0 && mins > 0) {
                remaining = "بعد " + hours + " س " + mins + " د";
            } else if (hours > 0) {
                remaining = "بعد " + hours + " س";
            } else {
                remaining = "بعد " + mins + " د";
            }
        }

        return new NextPrayerInfo(nextIdx, labels[nextIdx], targetTime, remaining, true);
    }

    static String[] getCurrentDailyItem(Context context) {
        SharedPreferences prefs = getPrefs(context);
        boolean isEn = "en".equals(prefs.getString(KEY_LANG, "ar"));
        String[][] pool = isEn ? DAILY_ITEMS_EN : DAILY_ITEMS_AR;
        int idx = Math.abs(prefs.getInt(KEY_DHIKR_INDEX, 0)) % pool.length;
        return pool[idx];
    }

    static void advanceDailyItem(Context context) {
        SharedPreferences prefs = getPrefs(context);
        int next = (prefs.getInt(KEY_DHIKR_INDEX, 0) + 1) % 1000;
        prefs.edit().putInt(KEY_DHIKR_INDEX, next).apply();
    }

    static PendingIntent createLaunchPendingIntent(Context context, String section, int requestCode) {
        Intent launchIntent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (launchIntent == null) {
            launchIntent = new Intent(Intent.ACTION_MAIN);
            launchIntent.addCategory(Intent.CATEGORY_LAUNCHER);
            launchIntent.setPackage(context.getPackageName());
        }
        launchIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_CLEAR_TOP |
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        if (section != null) {
            launchIntent.putExtra(EXTRA_OPEN_SECTION, section);
        }
        return PendingIntent.getActivity(
            context,
            requestCode,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    static PendingIntent createBroadcastPendingIntent(
        Context context,
        Class<?> receiverClass,
        String action,
        int requestCode
    ) {
        Intent intent = new Intent(context, receiverClass);
        intent.setAction(action);
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    static void notifyAllWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        Class<?>[] providers = new Class<?>[] {
            PrayerTimesWidgetProvider.class,
            NextPrayerCompactWidgetProvider.class,
            MushafAdhkarWidgetProvider.class,
        };
        for (Class<?> cls : providers) {
            ComponentName cn = new ComponentName(context, cls);
            int[] ids = manager.getAppWidgetIds(cn);
            if (ids != null && ids.length > 0) {
                Intent updateIntent = new Intent(context, cls);
                updateIntent.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
                updateIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
                context.sendBroadcast(updateIntent);
            }
        }
    }
}
