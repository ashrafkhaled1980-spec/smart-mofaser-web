package com.almufassir.prayerwidget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.widget.RemoteViews;

public class PrayerTimesWidgetProvider extends AppWidgetProvider {

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && WidgetDataStore.ACTION_REFRESH_WIDGETS.equals(intent.getAction())) {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            int[] ids = manager.getAppWidgetIds(new ComponentName(context, PrayerTimesWidgetProvider.class));
            onUpdate(context, manager, ids);
        }
    }

    @Override
    public void onEnabled(Context context) {
        super.onEnabled(context);
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, PrayerTimesWidgetProvider.class));
        if (ids != null && ids.length > 0) {
            onUpdate(context, manager, ids);
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager appWidgetManager, int appWidgetId, android.os.Bundle newOptions) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions);
        updateAppWidget(context, appWidgetManager, appWidgetId);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null) return;
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        SharedPreferences prefs = WidgetDataStore.getPrefs(context);
        boolean isEn = "en".equals(prefs.getString(WidgetDataStore.KEY_LANG, "ar"));

        String city = prefs.getString(WidgetDataStore.KEY_CITY, "");
        if (city == null || city.isEmpty()) {
            city = isEn ? "Al-Mufassir Muadhin" : "مؤذن المفسر الذكي";
        }
        String hijri = prefs.getString(WidgetDataStore.KEY_HIJRI, "");
        if (hijri == null || hijri.isEmpty()) {
            hijri = isEn ? "Prayer Times" : "مواقيت الصلاة اليومية";
        }

        WidgetDataStore.NextPrayerInfo next = WidgetDataStore.computeNextPrayer(context);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_prayer_times);
        views.setTextViewText(R.id.tv_widget_city, city);
        views.setTextViewText(R.id.tv_widget_hijri, hijri);

        if (next.hasSchedule) {
            String banner = isEn
                ? ("Next: " + next.label + " · " + next.timeText)
                : ("الصلاة القادمة: " + next.label + " · " + next.timeText);
            views.setTextViewText(R.id.tv_next_prayer_banner, banner);
            views.setTextViewText(R.id.tv_next_remaining, next.remainingText);
        } else {
            views.setTextViewText(R.id.tv_next_prayer_banner, next.label);
            views.setTextViewText(R.id.tv_next_remaining, next.remainingText);
        }

        views.setTextViewText(R.id.lbl_fajr, isEn ? "Fajr" : "الفجر");
        views.setTextViewText(R.id.lbl_sunrise, isEn ? "Sunrise" : "الشروق");
        views.setTextViewText(R.id.lbl_dhuhr, isEn ? "Dhuhr" : "الظهر");
        views.setTextViewText(R.id.lbl_asr, isEn ? "Asr" : "العصر");
        views.setTextViewText(R.id.lbl_maghrib, isEn ? "Maghrib" : "المغرب");
        views.setTextViewText(R.id.lbl_isha, isEn ? "Isha" : "العشاء");

        views.setTextViewText(R.id.tv_time_fajr, prefs.getString(WidgetDataStore.KEY_FAJR_TIME, "--:--"));
        views.setTextViewText(R.id.tv_time_sunrise, prefs.getString(WidgetDataStore.KEY_SUNRISE_TIME, "--:--"));
        views.setTextViewText(R.id.tv_time_dhuhr, prefs.getString(WidgetDataStore.KEY_DHUHR_TIME, "--:--"));
        views.setTextViewText(R.id.tv_time_asr, prefs.getString(WidgetDataStore.KEY_ASR_TIME, "--:--"));
        views.setTextViewText(R.id.tv_time_maghrib, prefs.getString(WidgetDataStore.KEY_MAGHRIB_TIME, "--:--"));
        views.setTextViewText(R.id.tv_time_isha, prefs.getString(WidgetDataStore.KEY_ISHA_TIME, "--:--"));

        int[] boxIds = {
            R.id.box_fajr, R.id.box_sunrise, R.id.box_dhuhr,
            R.id.box_asr, R.id.box_maghrib, R.id.box_isha,
        };
        int[] lblIds = {
            R.id.lbl_fajr, R.id.lbl_sunrise, R.id.lbl_dhuhr,
            R.id.lbl_asr, R.id.lbl_maghrib, R.id.lbl_isha,
        };
        int[] timeIds = {
            R.id.tv_time_fajr, R.id.tv_time_sunrise, R.id.tv_time_dhuhr,
            R.id.tv_time_asr, R.id.tv_time_maghrib, R.id.tv_time_isha,
        };

        for (int i = 0; i < boxIds.length; i++) {
            boolean active = (i == next.slotIndex);
            views.setInt(
                boxIds[i],
                "setBackgroundResource",
                active ? R.drawable.bg_widget_prayer_active : R.drawable.bg_widget_prayer_idle
            );
            views.setTextColor(lblIds[i], Color.parseColor(active ? "#FFE58F" : "#CBEBD8"));
            views.setTextColor(timeIds[i], Color.parseColor(active ? "#FFE58F" : "#FFFFFF"));
        }

        views.setOnClickPendingIntent(
            R.id.widget_prayer_root,
            WidgetDataStore.createLaunchPendingIntent(context, "muadhin", 101)
        );
        views.setOnClickPendingIntent(
            R.id.btn_refresh_prayer_widget,
            WidgetDataStore.createBroadcastPendingIntent(
                context,
                PrayerTimesWidgetProvider.class,
                WidgetDataStore.ACTION_REFRESH_WIDGETS,
                102
            )
        );

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }
}
