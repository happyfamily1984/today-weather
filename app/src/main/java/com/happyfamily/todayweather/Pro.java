package com.happyfamily.todayweather;

import android.content.Context;

/** PRO 상태 저장(앱·위젯·알림이 같이 읽음) */
final class Pro {
    private Pro() {}
    static final String PRODUCT_ID = "pro_unlock";

    static boolean is(Context c) {
        return c.getSharedPreferences("app", Context.MODE_PRIVATE).getBoolean("pro", false);
    }

    static void set(Context c, boolean v) {
        boolean was = is(c);
        c.getSharedPreferences("app", Context.MODE_PRIVATE).edit().putBoolean("pro", v).apply();
        if (was != v) {
            WidgetUpdater.updateAll(c);
            AlertScheduler.apply(c);
            if (v) WidgetUpdater.schedule(c, true);
        }
    }
}
