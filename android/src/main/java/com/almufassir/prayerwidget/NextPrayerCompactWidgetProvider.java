package com.almufassir.prayerwidget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

public class NextPrayerCompactWidgetProvider extends AppWidgetProvider {

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && WidgetDataStore.ACTION_REFRESH_WIDGETS.equals(intent.getAction())) {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            int[] ids = manager.getAppWidgetIds(new ComponentName(context, NextPrayerCompactWidgetProvider.class));
            onUpdate(context, manager, ids);
        }
    }

    @Override
    public void onEnabled(Context context) {
        super.onEnabled(context);
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, NextPrayerCompactWidgetProvider.class));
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
            city = isEn ? "Al-Mufassir" : "المفسر الذكي";
        }

        WidgetDataStore.NextPrayerInfo next = WidgetDataStore.computeNextPrayer(context);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_next_prayer_compact);
        views.setTextViewText(R.id.tv_compact_city, city);
        views.setTextViewText(R.id.tv_compact_prayer, next.label);
        views.setTextViewText(R.id.tv_compact_time, next.timeText);
        views.setTextViewText(R.id.tv_compact_remaining, next.remainingText);

        views.setOnClickPendingIntent(
            R.id.widget_compact_root,
            WidgetDataStore.createLaunchPendingIntent(context, "muadhin", 201)
        );

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }
}
