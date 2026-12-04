package app.btc5.practice;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.widget.RemoteViews;

import org.json.JSONArray;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.DateFormat;
import java.text.NumberFormat;
import java.util.Date;
import java.util.Locale;

/**
 * BTC5 home-screen widget (Android). Shows a live countdown to the end of the current 5-minute round, the
 * BTC price and the price to beat (the round's opening price) as of the last refresh, and which side leads.
 * Play money only; it reads public Binance prices and nothing about the player. Tapping it opens the app.
 *
 * Refreshes: when added, every 30 minutes (Android's minimum), and just after each round closes while the
 * phone is awake (a non-waking alarm, so it costs no battery while the screen is off). The countdown itself
 * is a Chronometer, which the home screen ticks every second without waking the app.
 *
 * Copied into the generated android/ project by native/android/install.py during the Codemagic build.
 */
public class RoundWidget extends AppWidgetProvider {
    static final String REFRESH = "app.btc5.practice.ROUND_WIDGET_REFRESH";
    static final long ROUND_MS = 300_000L;
    static final String[] URLS = {
        "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=5m&limit=1",
        "https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=5m&limit=1"
    };
    static final int UP = 0xFF37D39A, DOWN = 0xFFFF5C4D;

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        refresh(ctx);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (REFRESH.equals(intent.getAction())) refresh(ctx);
    }

    @Override
    public void onDisabled(Context ctx) {
        alarms(ctx).cancel(refreshIntent(ctx));
    }

    private void refresh(Context ctx) {
        final PendingResult pending = goAsync();
        final Context app = ctx.getApplicationContext();
        new Thread(() -> {
            try {
                double[] d = fetch();
                if (d != null) save(app, d);
                draw(app, d != null);
            } catch (Throwable t) {
                draw(app, false);
            } finally {
                scheduleNext(app);
                pending.finish();
            }
        }).start();
    }

    /** The current 5-minute candle: {start ms, open, last price}, or null when offline. */
    static double[] fetch() {
        for (String u : URLS) {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(u).openConnection();
                c.setConnectTimeout(6000);
                c.setReadTimeout(6000);
                if (c.getResponseCode() != 200) continue;
                StringBuilder sb = new StringBuilder();
                try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()))) {
                    String line;
                    while ((line = r.readLine()) != null) sb.append(line);
                }
                JSONArray k = new JSONArray(sb.toString()).getJSONArray(0);
                return new double[] { k.getLong(0), Double.parseDouble(k.getString(1)), Double.parseDouble(k.getString(4)) };
            } catch (Exception e) {
                // try the next address
            } finally {
                if (c != null) c.disconnect();
            }
        }
        return null;
    }

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences("btc5_round_widget", Context.MODE_PRIVATE);
    }

    static void save(Context ctx, double[] d) {
        prefs(ctx).edit()
            .putLong("start", (long) d[0])
            .putFloat("open", (float) d[1])
            .putFloat("price", (float) d[2])
            .putLong("at", System.currentTimeMillis())
            .apply();
    }

    static String money(double v) {
        NumberFormat f = NumberFormat.getCurrencyInstance(Locale.US);
        f.setMaximumFractionDigits(0);
        return f.format(v);
    }

    static void draw(Context ctx, boolean fresh) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, RoundWidget.class));
        if (ids == null || ids.length == 0) return;

        long now = System.currentTimeMillis();
        long end = (now / ROUND_MS + 1) * ROUND_MS;
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.btc5_widget_round);
        v.setChronometer(R.id.btc5_countdown, SystemClock.elapsedRealtime() + (end - now), null, true);
        if (Build.VERSION.SDK_INT >= 24) v.setChronometerCountDown(R.id.btc5_countdown, true);

        SharedPreferences p = prefs(ctx);
        long at = p.getLong("at", 0);
        if (at > 0) {
            double open = p.getFloat("open", 0), price = p.getFloat("price", 0);
            v.setTextViewText(R.id.btc5_price, "BTC " + money(price));
            if (p.getLong("start", 0) == end - ROUND_MS) {   // the saved candle is this round's
                boolean up = price >= open;                  // same rule as the app: a tie counts as UP
                v.setTextViewText(R.id.btc5_beat, "Beat " + money(open));
                v.setTextViewText(R.id.btc5_lead, up ? "▲ UP" : "▼ DOWN");
                v.setTextColor(R.id.btc5_lead, up ? UP : DOWN);
            } else {
                v.setTextViewText(R.id.btc5_beat, "New round started");
                v.setTextViewText(R.id.btc5_lead, "");
            }
            String when = DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(at));
            v.setTextViewText(R.id.btc5_updated, (fresh ? "Updated " : "Offline · last ") + when);
        } else {
            v.setTextViewText(R.id.btc5_updated, fresh ? "" : "Offline · tap to open BTC5");
        }

        Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (open != null) {
            v.setOnClickPendingIntent(R.id.btc5_root, PendingIntent.getActivity(ctx, 0, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        mgr.updateAppWidget(ids, v);
    }

    static AlarmManager alarms(Context ctx) {
        return (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
    }

    static PendingIntent refreshIntent(Context ctx) {
        Intent i = new Intent(ctx, RoundWidget.class).setAction(REFRESH);
        return PendingIntent.getBroadcast(ctx, 1, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** Refresh 3 s after the round closes, only if the phone is awake then (RTC, not RTC_WAKEUP). */
    static void scheduleNext(Context ctx) {
        int[] ids = AppWidgetManager.getInstance(ctx).getAppWidgetIds(new ComponentName(ctx, RoundWidget.class));
        if (ids == null || ids.length == 0) return;
        long next = (System.currentTimeMillis() / ROUND_MS + 1) * ROUND_MS + 3000;
        alarms(ctx).setWindow(AlarmManager.RTC, next, 10_000, refreshIntent(ctx));
    }
}
