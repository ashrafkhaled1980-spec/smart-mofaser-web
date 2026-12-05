package com.almufassir.prayerwidget;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioManager;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;

public class PrayerSilentReceiver extends BroadcastReceiver {

    static final String PREFS_NAME = "AlMufassirSilentPrefs";
    static final String ACTION_ENABLE_SILENT = "com.almufassir.prayerwidget.ACTION_ENABLE_SILENT";
    static final String ACTION_RESTORE_SOUND = "com.almufassir.prayerwidget.ACTION_RESTORE_SOUND";

    static final String KEY_ENABLED = "autoSilentEnabled";
    static final String KEY_EVENTS_JSON = "scheduledSilentEventsJson";
    static final String KEY_ACTIVE_BY_APP = "silentActiveByApp";
    static final String KEY_PREV_RINGER = "prevRingerMode";
    static final String KEY_PREV_FILTER = "prevInterruptionFilter";
    static final String KEY_USED_DND_FILTER = "usedDndFilter";

    private static final int MAX_SLOTS = 120;
    private static final int REQ_CODE_BASE = 71000;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (ACTION_ENABLE_SILENT.equals(action)) {
            handleEnableSilent(context);
        } else if (ACTION_RESTORE_SOUND.equals(action)) {
            handleRestoreSound(context);
        } else if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            rescheduleStoredEvents(context);
        }
    }

    static boolean hasPolicyAccess(Context context) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.isNotificationPolicyAccessGranted();
    }

    static void handleEnableSilent(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ENABLED, false)) return;
        if (!hasPolicyAccess(context)) return;

        AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (am == null || nm == null) return;

        boolean alreadySilencedByApp = prefs.getBoolean(KEY_ACTIVE_BY_APP, false);
        int currentRinger = am.getRingerMode();
        int currentFilter = nm.getCurrentInterruptionFilter();

        SharedPreferences.Editor editor = prefs.edit();
        if (!alreadySilencedByApp) {
            editor.putInt(KEY_PREV_RINGER, currentRinger);
            editor.putInt(KEY_PREV_FILTER, currentFilter);
        }

        boolean usedDnd = false;
        try {
            if (currentRinger != AudioManager.RINGER_MODE_SILENT) {
                am.setRingerMode(AudioManager.RINGER_MODE_SILENT);
            }
            if (am.getRingerMode() != AudioManager.RINGER_MODE_SILENT) {
                nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALARMS);
                usedDnd = true;
            }
        } catch (SecurityException ignored) {
            return;
        }

        editor.putBoolean(KEY_ACTIVE_BY_APP, true);
        editor.putBoolean(KEY_USED_DND_FILTER, usedDnd);
        editor.apply();
    }

    static void handleRestoreSound(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ACTIVE_BY_APP, false)) return;
        if (!hasPolicyAccess(context)) {
            prefs.edit().putBoolean(KEY_ACTIVE_BY_APP, false).apply();
            return;
        }

        AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);

        int prevRinger = prefs.getInt(KEY_PREV_RINGER, AudioManager.RINGER_MODE_NORMAL);
        int prevFilter = prefs.getInt(KEY_PREV_FILTER, NotificationManager.INTERRUPTION_FILTER_ALL);
        boolean usedDnd = prefs.getBoolean(KEY_USED_DND_FILTER, false);

        try {
            if (usedDnd && nm != null) {
                nm.setInterruptionFilter(prevFilter);
            }
            if (am != null) {
                am.setRingerMode(prevRinger);
            }
        } catch (SecurityException ignored) {
            // ignore if policy permission was revoked meanwhile
        }

        prefs.edit()
            .putBoolean(KEY_ACTIVE_BY_APP, false)
            .putBoolean(KEY_USED_DND_FILTER, false)
            .apply();
    }

    static void cancelAllSilentAlarms(Context context) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;

        for (int i = 0; i < MAX_SLOTS; i++) {
            PendingIntent startPi = createAlarmPendingIntent(
                context,
                ACTION_ENABLE_SILENT,
                REQ_CODE_BASE + (i * 2),
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
            );
            if (startPi != null) {
                alarmManager.cancel(startPi);
                startPi.cancel();
            }

            PendingIntent endPi = createAlarmPendingIntent(
                context,
                ACTION_RESTORE_SOUND,
                REQ_CODE_BASE + (i * 2) + 1,
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
            );
            if (endPi != null) {
                alarmManager.cancel(endPi);
                endPi.cancel();
            }
        }
    }

    static void scheduleEvents(Context context, boolean enabled, JSONArray eventsJson) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putString(KEY_EVENTS_JSON, eventsJson != null ? eventsJson.toString() : "[]")
            .apply();

        cancelAllSilentAlarms(context);

        if (!enabled) {
            if (prefs.getBoolean(KEY_ACTIVE_BY_APP, false)) {
                handleRestoreSound(context);
            }
            return;
        }

        if (!hasPolicyAccess(context) || eventsJson == null) {
            return;
        }

        scheduleArrayWithAlarmManager(context, eventsJson);
    }

    static void rescheduleStoredEvents(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ENABLED, false) || !hasPolicyAccess(context)) {
            return;
        }
        String raw = prefs.getString(KEY_EVENTS_JSON, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            scheduleArrayWithAlarmManager(context, arr);
        } catch (Exception ignored) {
            // ignore malformed JSON
        }
    }

    private static void scheduleArrayWithAlarmManager(Context context, JSONArray eventsJson) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;

        long nowMs = System.currentTimeMillis();
        boolean insideActiveWindow = false;
        int slot = 0;

        for (int i = 0; i < eventsJson.length() && slot < MAX_SLOTS; i++) {
            JSONObject obj = eventsJson.optJSONObject(i);
            if (obj == null) continue;
            long startMs = obj.optLong("startMs", 0L);
            long endMs = obj.optLong("endMs", 0L);
            if (endMs <= nowMs + 1000L) continue;

            if (startMs <= nowMs) {
                insideActiveWindow = true;
            } else {
                PendingIntent startPi = createAlarmPendingIntent(
                    context,
                    ACTION_ENABLE_SILENT,
                    REQ_CODE_BASE + (slot * 2),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                scheduleExactOrIdle(alarmManager, startMs, startPi);
            }

            PendingIntent endPi = createAlarmPendingIntent(
                context,
                ACTION_RESTORE_SOUND,
                REQ_CODE_BASE + (slot * 2) + 1,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            scheduleExactOrIdle(alarmManager, endMs, endPi);
            slot++;
        }

        if (insideActiveWindow) {
            handleEnableSilent(context);
        }
    }

    private static PendingIntent createAlarmPendingIntent(
        Context context,
        String action,
        int requestCode,
        int flags
    ) {
        Intent intent = new Intent(context, PrayerSilentReceiver.class);
        intent.setAction(action);
        return PendingIntent.getBroadcast(context, requestCode, intent, flags);
    }

    private static void scheduleExactOrIdle(
        AlarmManager alarmManager,
        long triggerAtMs,
        PendingIntent pendingIntent
    ) {
        if (pendingIntent == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarmManager.canScheduleExactAlarms()) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent);
            } else {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent);
            }
        } catch (SecurityException ignored) {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent);
        }
    }
}
