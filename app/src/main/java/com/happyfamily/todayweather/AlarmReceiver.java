package com.happyfamily.todayweather;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 출근길·한파폭염 알람 → 알림 작업 실행 후 다음 알람 예약. 부팅·업데이트 후에도 다시 예약 */
public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String a = i.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) {
            AlertScheduler.apply(c);
            WidgetUpdater.schedule(c, false);
            return;
        }
        String type = i.getStringExtra("type");
        if (type == null) return;
        AlertScheduler.runOnce(c, type);
        AlertScheduler.apply(c); // 다음 날 알람
    }
}
