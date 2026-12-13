package vip.protutech.chat.wear;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;

import vip.protutech.chat.R;

public class MainActivity extends AppCompatActivity {
    private ArrayAdapter<String> adapter;
    private final List<String> items = new ArrayList<>();
    private TextView statusView;

    private final BroadcastReceiver alertsReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            loadRecentAlerts();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        statusView = findViewById(R.id.watchStatus);
        ListView list = findViewById(R.id.alertsList);
        adapter = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, items);
        list.setAdapter(adapter);

        findViewById(R.id.btnFilters).setOnClickListener(v ->
                startActivity(new Intent(this, FilterRulesActivity.class)));
        findViewById(R.id.btnServer).setOnClickListener(v ->
                startActivity(new Intent(this, ServerConfigActivity.class)));

        if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, 101);
        }

        Intent svc = new Intent(this, WatchNotificationService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(svc);
        } else {
            startService(svc);
        }
        loadRecentAlerts();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(alertsReceiver, new IntentFilter(WatchNotificationService.ACTION_ALERTS_UPDATED), Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(alertsReceiver, new IntentFilter(WatchNotificationService.ACTION_ALERTS_UPDATED));
        }
        loadRecentAlerts();
    }

    @Override
    protected void onPause() {
        try {
            unregisterReceiver(alertsReceiver);
        } catch (Exception ignored) {
        }
        super.onPause();
    }

    private void loadRecentAlerts() {
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                JSONObject res = WatchApiClient.get(WatchPrefs.getServerUrl(this), "/api/watch/notifications?since=0");
                JSONArray arr = res.optJSONArray("notifications");
                List<String> next = new ArrayList<>();
                if (arr != null) {
                    for (int i = arr.length() - 1; i >= Math.max(0, arr.length() - 15); i--) {
                        JSONObject o = arr.getJSONObject(i);
                        next.add(o.optString("senderName", "User") + ": " + o.optString("body", ""));
                    }
                }
                if (next.isEmpty()) next.add("No filtered alerts yet");
                runOnUiThread(() -> {
                    items.clear();
                    items.addAll(next);
                    adapter.notifyDataSetChanged();
                    statusView.setText("Connected");
                });
            } catch (Exception e) {
                runOnUiThread(() -> statusView.setText("Offline"));
            }
        });
    }
}
