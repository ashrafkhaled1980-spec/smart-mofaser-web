package com.almufassir.prayerwidget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

public class MushafAdhkarWidgetProvider extends AppWidgetProvider {

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent == null) return;
        String action = intent.getAction();
        if (WidgetDataStore.ACTION_NEXT_DHIKR.equals(action)) {
            WidgetDataStore.advanceDailyItem(context);
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            int[] ids = manager.getAppWidgetIds(new ComponentName(context, MushafAdhkarWidgetProvider.class));
            onUpdate(context, manager, ids);
        } else if (WidgetDataStore.ACTION_REFRESH_WIDGETS.equals(action)) {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            int[] ids = manager.getAppWidgetIds(new ComponentName(context, MushafAdhkarWidgetProvider.class));
            onUpdate(context, manager, ids);
        }
    }

    @Override
    public void onEnabled(Context context) {
        super.onEnabled(context);
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, MushafAdhkarWidgetProvider.class));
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

        String lastSurah = prefs.getString(WidgetDataStore.KEY_LAST_SURAH, isEn ? "Al-Fatihah" : "الفاتحة");
        int lastPage = prefs.getInt(WidgetDataStore.KEY_LAST_PAGE, 1);

        String lastReadLabel = isEn
            ? (lastSurah + " · Page " + lastPage)
            : (lastSurah + " · ص " + lastPage);

        String[] item = WidgetDataStore.getCurrentDailyItem(context);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_mushaf_adhkar);
        views.setTextViewText(R.id.tv_mushaf_widget_title, isEn ? "Mushaf & Adhkar" : "المصحف والأذكار");
        views.setTextViewText(R.id.tv_mushaf_last_read, lastReadLabel);
        views.setTextViewText(R.id.tv_daily_dhikr_text, item[0]);
        views.setTextViewText(R.id.tv_daily_dhikr_ref, item[1]);

        views.setTextViewText(R.id.btn_widget_next_dhikr, isEn ? "Next Dhikr" : "ذكر آخر");
        views.setTextViewText(R.id.btn_widget_open_qibla, isEn ? "Qibla & Adhkar" : "القبلة والأذكار");
        views.setTextViewText(R.id.btn_widget_open_mushaf, isEn ? "Open Mushaf" : "فتح المصحف");

        views.setOnClickPendingIntent(
            R.id.widget_mushaf_root,
            WidgetDataStore.createLaunchPendingIntent(context, "mushaf", 301)
        );
        views.setOnClickPendingIntent(
            R.id.btn_widget_open_mushaf,
            WidgetDataStore.createLaunchPendingIntent(context, "mushaf", 302)
        );
        views.setOnClickPendingIntent(
            R.id.btn_widget_open_qibla,
            WidgetDataStore.createLaunchPendingIntent(context, "qibla", 303)
        );
        views.setOnClickPendingIntent(
            R.id.btn_widget_next_dhikr,
            WidgetDataStore.createBroadcastPendingIntent(
                context,
                MushafAdhkarWidgetProvider.class,
                WidgetDataStore.ACTION_NEXT_DHIKR,
                304
            )
        );

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }
}
