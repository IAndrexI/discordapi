package vip.protutech.chat.wear;

import android.content.Context;
import android.content.SharedPreferences;

public final class WatchPrefs {
    private static final String PREFS = "protutech_watch_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String KEY_LAST_TS = "last_ts";
    private static final String DEFAULT_URL = "https://chat.protutech.vip";

    private WatchPrefs() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static String getServerUrl(Context ctx) {
        String raw = prefs(ctx).getString(KEY_SERVER_URL, DEFAULT_URL);
        if (raw == null || raw.trim().isEmpty()) return DEFAULT_URL;
        return raw.trim().replaceAll("/+$", "");
    }

    public static void setServerUrl(Context ctx, String url) {
        String clean = (url == null || url.trim().isEmpty()) ? DEFAULT_URL : url.trim().replaceAll("/+$", "");
        prefs(ctx).edit().putString(KEY_SERVER_URL, clean).apply();
    }

    public static long getLastTimestamp(Context ctx) {
        return prefs(ctx).getLong(KEY_LAST_TS, 0L);
    }

    public static void setLastTimestamp(Context ctx, long ts) {
        prefs(ctx).edit().putLong(KEY_LAST_TS, ts).apply();
    }
}
