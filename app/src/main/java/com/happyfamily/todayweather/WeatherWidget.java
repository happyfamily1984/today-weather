package com.happyfamily.todayweather;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/** 오늘날씨 위젯(크기에 따라 1×1 ~ 4×4 배치) */
public class WeatherWidget extends AppWidgetProvider {
    /** 0 오늘날씨, 1 지역 비교, 2 기관 비교 */
    protected int mode() { return 0; }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) WidgetUpdater.render(c, m, id, mode());
        WidgetUpdater.schedule(c, false);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle opt) {
        WidgetUpdater.render(c, m, id, mode());
    }

    @Override
    public void onEnabled(Context c) { WidgetUpdater.schedule(c, true); }

    @Override
    public void onReceive(Context c, Intent i) {
        super.onReceive(c, i);
        if (WidgetUpdater.ACTION_REFRESH.equals(i.getAction())) WidgetUpdater.schedule(c, true);
    }
}
