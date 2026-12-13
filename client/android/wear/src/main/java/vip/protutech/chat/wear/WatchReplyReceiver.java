package vip.protutech.chat.wear;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import androidx.core.app.NotificationCompat;
import androidx.core.app.RemoteInput;

import org.json.JSONObject;

import java.util.concurrent.Executors;

import vip.protutech.chat.R;

public class WatchReplyReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        Bundle remoteInput = RemoteInput.getResultsFromIntent(intent);
        if (remoteInput == null) return;
        CharSequence reply = remoteInput.getCharSequence(WatchNotificationService.KEY_TEXT_REPLY);
        if (reply == null || reply.toString().trim().isEmpty()) return;

        String roomId = intent.getStringExtra("roomId");
        int notifId = intent.getIntExtra("notifId", 0);
        String text = reply.toString().trim();

        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                JSONObject body = new JSONObject();
                body.put("roomId", roomId != null ? roomId : "!proto_general:local.protutech");
                body.put("body", text);
                WatchApiClient.request(WatchPrefs.getServerUrl(context), "POST", "/api/watch/reply", body);
            } catch (Exception ignored) {
            }
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm != null && notifId != 0) {
                nm.notify(
                        notifId,
                        new NotificationCompat.Builder(context, WatchNotificationService.CHANNEL_ALERTS)
                                .setSmallIcon(R.drawable.ic_watch_logo)
                                .setContentTitle("Reply Sent")
                                .setContentText(text)
                                .setAutoCancel(true)
                                .build()
                );
            }
        });
    }
}
