package vip.protutech.chat.wear;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.core.app.RemoteInput;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import vip.protutech.chat.R;

public class WatchNotificationService extends Service {
    public static final String CHANNEL_SYNC = "protutech_watch_sync";
    public static final String CHANNEL_ALERTS = "protutech_watch_alerts";
    public static final String ACTION_ALERTS_UPDATED = "vip.protutech.chat.wear.ALERTS_UPDATED";
    public static final String KEY_TEXT_REPLY = "key_text_reply";

    private ScheduledExecutorService scheduler;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels();
        Notification foreground = new NotificationCompat.Builder(this, CHANNEL_SYNC)
                .setSmallIcon(R.drawable.ic_watch_logo)
                .setContentTitle("Protutech Watch")
                .setContentText("Listening for filtered notifications")
                .setOngoing(true)
                .build();
        startForeground(1001, foreground);

        scheduler = Executors.newSingleThreadScheduledExecutor();
        scheduler.scheduleWithFixedDelay(this::pollNotifications, 1, 5, TimeUnit.SECONDS);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (scheduler != null) scheduler.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            NotificationChannel sync = new NotificationChannel(
                    CHANNEL_SYNC, "Watch Sync", NotificationManager.IMPORTANCE_LOW);
            NotificationChannel alerts = new NotificationChannel(
                    CHANNEL_ALERTS, "Filtered Chat Alerts", NotificationManager.IMPORTANCE_HIGH);
            alerts.enableVibration(true);
            nm.createNotificationChannel(sync);
            nm.createNotificationChannel(alerts);
        }
    }

    private void pollNotifications() {
        try {
            long since = WatchPrefs.getLastTimestamp(this);
            String baseUrl = WatchPrefs.getServerUrl(this);
            JSONObject res = WatchApiClient.get(baseUrl, "/api/watch/notifications?since=" + since);
            if (!res.optBoolean("ok", false)) return;

            JSONArray arr = res.optJSONArray("notifications");
            if (arr == null || arr.length() == 0) return;

            long maxTs = since;
            NotificationManager nm = getSystemService(NotificationManager.class);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.getJSONObject(i);
                long ts = item.optLong("timestamp", System.currentTimeMillis());
                if (ts > maxTs) maxTs = ts;

                String sender = item.optString("senderName", "Protutech");
                String roomName = item.optString("roomName", "Chat");
                String guildName = item.optString("guildName", "");
                String body = item.optString("body", "");
                String roomId = item.optString("roomId", "");

                String title = guildName.isEmpty() ? sender + " • #" + roomName : sender + " (" + guildName + ")";

                Intent replyIntent = new Intent(this, WatchReplyReceiver.class);
                replyIntent.putExtra("roomId", roomId);
                int notifId = (int) (ts % Integer.MAX_VALUE);
                replyIntent.putExtra("notifId", notifId);

                PendingIntent replyPending = PendingIntent.getBroadcast(
                        this,
                        notifId,
                        replyIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
                );

                RemoteInput remoteInput = new RemoteInput.Builder(KEY_TEXT_REPLY)
                        .setLabel("Reply")
                        .build();

                NotificationCompat.Action replyAction = new NotificationCompat.Action.Builder(
                        R.drawable.ic_watch_logo, "Reply", replyPending)
                        .addRemoteInput(remoteInput)
                        .build();

                Notification notif = new NotificationCompat.Builder(this, CHANNEL_ALERTS)
                        .setSmallIcon(R.drawable.ic_watch_logo)
                        .setContentTitle(title)
                        .setContentText(body)
                        .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                        .setPriority(NotificationCompat.PRIORITY_HIGH)
                        .setAutoCancel(true)
                        .addAction(replyAction)
                        .build();

                nm.notify(notifId, notif);
            }
            WatchPrefs.setLastTimestamp(this, maxTs);
            sendBroadcast(new Intent(ACTION_ALERTS_UPDATED));
        } catch (Exception ignored) {
        }
    }
}
