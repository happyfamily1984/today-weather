package com.happyfamily.todayweather;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** 알림 내용 만들기(기상청 단기예보) */
public class AlertJob extends JobService {
    @Override
    public boolean onStartJob(JobParameters params) {
        String type = params.getExtras().getString("type", "rain");
        new Thread(() -> {
            try { run(getApplicationContext(), type); } catch (Exception ignored) {}
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return false; }

    static void run(Context c, String type) throws Exception {
        if (!Pro.is(c)) return;
        JSONObject cfg = AlertScheduler.config(c);
        if (!cfg.optBoolean(type, false)) return;
        JSONObject off = cfg.optJSONObject("off");
        JSONArray regions = new JSONArray(AlertScheduler.prefs(c).getString("regions", "[]"));
        if (regions.length() == 0) return;
        if (type.equals("rain")) {
            for (int i = 0; i < regions.length(); i++) {
                JSONObject r = regions.getJSONObject(i);
                if (off != null && off.optBoolean(r.optString("key"), false)) continue;
                try { rain(c, r); } catch (Exception ignored) {}
            }
        } else {
            JSONObject r = null;
            for (int i = 0; i < regions.length(); i++) {
                JSONObject x = regions.getJSONObject(i);
                if (off == null || !off.optBoolean(x.optString("key"), false)) { r = x; break; }
            }
            if (r == null) return;
            WidgetData.Fc f = WidgetData.kmaFetch(r.getDouble("lat"), r.getDouble("lon"), true);
            if (type.equals("commute")) commute(c, r, f); else heatCold(c, r, f);
        }
    }

    static boolean wet(Integer wc) { return wc != null && wc >= 51; }
    static boolean snow(Integer wc) { return wc != null && ((wc >= 71 && wc <= 77) || wc == 85 || wc == 86); }

    static void rain(Context c, JSONObject r) throws Exception {
        WidgetData.Fc f = WidgetData.kmaFetch(r.getDouble("lat"), r.getDouble("lon"), false);
        long now = System.currentTimeMillis();
        String nk = WidgetData.hourKey(now);
        String limit = WidgetData.hourKey(now + 2 * 3600_000L);
        WidgetData.Hour cur = null, start = null;
        for (WidgetData.Hour h : f.hours) {
            if (h.k.equals(nk)) cur = h;
            if (h.k.compareTo(nk) > 0 && h.k.compareTo(limit) <= 0 && wet(h.wc) && start == null) start = h;
        }
        if (start == null || (cur != null && wet(cur.wc))) return;
        String key = r.optString("key") + "|" + start.k;
        SharedPreferences p = AlertScheduler.prefs(c);
        Set<String> sent = new HashSet<>(p.getStringSet("sent", new HashSet<>()));
        if (sent.contains(key)) return;
        String what = snow(start.wc) ? "눈" : "비";
        int hh = Integer.parseInt(start.k.substring(8));
        String title = r.optString("name") + "에 곧 " + what + "가 와요";
        String body = ampm(hh) + "쯤 " + what + "가 시작돼요" + (start.pop != null ? " · 강수 확률 " + start.pop + "%" : "") + ". " + (snow(start.wc) ? "길이 미끄러울 수 있어요." : "우산을 챙기세요.");
        notify(c, Math.abs(key.hashCode()), title, body);
        sent.add(key);
        // 오래된 기록 정리
        String today = WidgetData.dayKey(now);
        Set<String> keep = new HashSet<>();
        for (String s : sent) { int bar = s.lastIndexOf('|'); if (bar > 0 && s.substring(bar + 1).compareTo(today) >= 0) keep.add(s); }
        p.edit().putStringSet("sent", keep).apply();
    }

    static void commute(Context c, JSONObject r, WidgetData.Fc f) {
        String today = WidgetData.dayKey(System.currentTimeMillis());
        WidgetData.Day td = null; for (WidgetData.Day d : f.days) if (d.d.equals(today)) td = d;
        WidgetData.Hour cur = f.cur;
        double fl = cur.fl != null ? cur.fl : cur.tp;
        double low = td != null ? Math.min(fl, td.mn) : fl;
        int maxPop = 0; String firstWet = null; boolean sn = false;
        for (WidgetData.Hour h : f.hours) {
            if (!h.k.startsWith(today)) continue;
            if (h.pop != null) maxPop = Math.max(maxPop, h.pop);
            if ((wet(h.wc) || (h.pop != null && h.pop >= 60)) && firstWet == null) { firstWet = h.k; sn = snow(h.wc); }
        }
        String umb = firstWet != null ? "우산 챙기세요(" + ampm(Integer.parseInt(firstWet.substring(8))) + "쯤 " + (sn ? "눈" : "비") + ")" : maxPop >= 30 ? "작은 우산 있으면 좋아요" : "우산 필요 없어요";
        String title = "출근길 " + r.optString("name") + " " + Math.round(cur.tp) + "° · " + WidgetUpdater.text(cur.wc == null ? 3 : cur.wc);
        String body = (td != null ? "최고 " + Math.round(td.mx) + "° / 최저 " + Math.round(td.mn) + "° · 체감 " + Math.round(fl) + "°\n" : "") + outfit(low) + " · " + umb;
        notify(c, 9101, title, body);
    }

    static void heatCold(Context c, JSONObject r, WidgetData.Fc f) {
        String today = WidgetData.dayKey(System.currentTimeMillis()), tmr = WidgetData.addDays(today, 1);
        WidgetData.Day a = null, b = null;
        for (WidgetData.Day d : f.days) { if (d.d.equals(today)) a = d; if (d.d.equals(tmr)) b = d; }
        if (b == null) return;
        String title = null, body = null;
        if (b.mn <= -12 || (a != null && a.mn - b.mn >= 7)) {
            title = "내일 " + r.optString("name") + " 한파 주의";
            body = "내일 아침 최저 " + Math.round(b.mn) + "°" + (a != null && a.mn - b.mn >= 1 ? ", 오늘보다 " + Math.round(a.mn - b.mn) + "° 낮아요" : "") + ". 두꺼운 외투와 장갑을 챙기세요.";
        } else if (b.mx >= 33 || (a != null && b.mx - a.mx >= 7 && b.mx >= 28)) {
            title = "내일 " + r.optString("name") + " 폭염 주의";
            body = "내일 낮 최고 " + Math.round(b.mx) + "°" + (a != null && b.mx - a.mx >= 1 ? ", 오늘보다 " + Math.round(b.mx - a.mx) + "° 높아요" : "") + ". 물을 자주 마시고 한낮 외출은 줄이세요.";
        }
        if (title != null) notify(c, 9201, title, body);
    }

    static String outfit(double low) {
        if (low <= -5) return "롱패딩·목도리";
        if (low <= 0) return "패딩·두꺼운 코트";
        if (low <= 5) return "코트·니트";
        if (low <= 9) return "트렌치코트·야상";
        if (low <= 13) return "자켓·가디건";
        if (low <= 17) return "얇은 가디건·맨투맨";
        if (low <= 22) return "긴팔·얇은 셔츠";
        if (low <= 26) return "반팔·얇은 셔츠";
        return "반팔·반바지";
    }

    static String ampm(int h) { return (h < 12 ? "오전 " : "오후 ") + (h % 12 == 0 ? 12 : h % 12) + "시"; }

    static void notify(Context c, int id, String title, String body) {
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        AlertScheduler.channel(c);
        PendingIntent open = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, AlertScheduler.CHANNEL) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.ic_stat_weather).setContentTitle(title).setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body)).setContentIntent(open).setAutoCancel(true)
                .setColor(0xFFF0C66D);
        ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).notify(id, b.build());
    }
}
