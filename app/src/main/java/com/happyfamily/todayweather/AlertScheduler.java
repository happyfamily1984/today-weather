package com.happyfamily.todayweather;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.PersistableBundle;

import org.json.JSONObject;

import java.util.Calendar;

/** PRO 알림 예약: 비/눈 시작(1시간마다 확인), 출근길(평일 07:00), 한파·폭염(매일 19:00) */
final class AlertScheduler {
    private AlertScheduler() {}

    static final String CHANNEL = "weather_alerts";
    static final int JOB_RAIN = 8001, JOB_ONCE = 8002;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("alerts", Context.MODE_PRIVATE); }

    static JSONObject config(Context c) {
        try { return new JSONObject(prefs(c).getString("config", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    static void saveConfig(Context c, String json) { prefs(c).edit().putString("config", json).apply(); apply(c); }
    static void saveRegions(Context c, String json) { prefs(c).edit().putString("regions", json).apply(); }

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            NotificationChannel ch = new NotificationChannel(CHANNEL, "날씨 알림", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("비/눈 시작, 출근길 날씨, 한파·폭염 알림");
            nm.createNotificationChannel(ch);
        }
    }

    static void apply(Context c) {
        boolean pro = Pro.is(c);
        JSONObject cfg = config(c);
        JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (pro && cfg.optBoolean("rain", false)) {
            JobInfo job = new JobInfo.Builder(JOB_RAIN, new ComponentName(c, AlertJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(60 * 60_000L)
                    .setPersisted(true)
                    .setExtras(extras("rain"))
                    .build();
            JobInfo cur = null;
            for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == JOB_RAIN) cur = j;
            if (cur == null) try { js.schedule(job); } catch (Exception ignored) {}
        } else js.cancel(JOB_RAIN);
        arm(c, "commute", pro && cfg.optBoolean("commute", false), 7, true);
        arm(c, "heatcold", pro && cfg.optBoolean("heatcold", false), 19, false);
    }

    static PersistableBundle extras(String type) { PersistableBundle b = new PersistableBundle(); b.putString("type", type); return b; }

    private static PendingIntent alarmIntent(Context c, String type) {
        Intent i = new Intent(c, AlarmReceiver.class).setAction("com.happyfamily.todayweather.ALERT_" + type).putExtra("type", type);
        return PendingIntent.getBroadcast(c, type.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** 다음 hour 시(KST)에 알람. weekdayOnly 면 토·일은 건너뜀. 정확 알람 권한 없이 10분 창 안에서 울림 */
    static void arm(Context c, String type, boolean on, int hour, boolean weekdayOnly) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pi = alarmIntent(c, type);
        if (!on) { am.cancel(pi); return; }
        Calendar k = Calendar.getInstance(WidgetData.KST);
        k.set(Calendar.HOUR_OF_DAY, hour); k.set(Calendar.MINUTE, 0); k.set(Calendar.SECOND, 0); k.set(Calendar.MILLISECOND, 0);
        long now = System.currentTimeMillis();
        if (k.getTimeInMillis() <= now + 60_000L) k.add(Calendar.DAY_OF_MONTH, 1);
        while (weekdayOnly && (k.get(Calendar.DAY_OF_WEEK) == Calendar.SATURDAY || k.get(Calendar.DAY_OF_WEEK) == Calendar.SUNDAY)) k.add(Calendar.DAY_OF_MONTH, 1);
        // 발표 직후 자료를 쓰도록 5분 일찍부터 10분 창
        am.setWindow(AlarmManager.RTC_WAKEUP, k.getTimeInMillis() - 5 * 60_000L, 10 * 60_000L, pi);
    }

    static void runOnce(Context c, String type) {
        JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        JobInfo job = new JobInfo.Builder(JOB_ONCE + Math.abs(type.hashCode() % 50), new ComponentName(c, AlertJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setOverrideDeadline(10 * 60_000L)
                .setExtras(extras(type))
                .build();
        try { js.schedule(job); } catch (Exception ignored) {}
    }
}
