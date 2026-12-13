package vip.protutech.chat.wear;

import android.os.Bundle;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;

import vip.protutech.chat.R;

public class FilterRulesActivity extends AppCompatActivity {
    private String activeTab = "people";
    private JSONObject rulesObj = new JSONObject();
    private JSONObject catalogObj = new JSONObject();
    private final List<String> labels = new ArrayList<>();
    private final List<String> ids = new ArrayList<>();
    private ListView listView;
    private ArrayAdapter<String> adapter;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_filters);

        listView = findViewById(R.id.filterList);
        adapter = new ArrayAdapter<>(this, android.R.layout.simple_list_item_multiple_choice, labels);
        listView.setAdapter(adapter);

        findViewById(R.id.tabPeople).setOnClickListener(v -> { activeTab = "people"; renderTab(); });
        findViewById(R.id.tabServers).setOnClickListener(v -> { activeTab = "servers"; renderTab(); });
        findViewById(R.id.tabGroups).setOnClickListener(v -> { activeTab = "groups"; renderTab(); });

        listView.setOnItemClickListener((parent, view, position, id) -> toggleItem(position));
        loadRules();
    }

    private void loadRules() {
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                JSONObject res = WatchApiClient.get(WatchPrefs.getServerUrl(this), "/api/watch/rules");
                if (res.optBoolean("ok", false)) {
                    rulesObj = res.optJSONObject("rules") != null ? res.optJSONObject("rules") : new JSONObject();
                    catalogObj = res.optJSONObject("catalog") != null ? res.optJSONObject("catalog") : new JSONObject();
                    runOnUiThread(this::renderTab);
                }
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(this, "Sync failed", Toast.LENGTH_SHORT).show());
            }
        });
    }

    private void renderTab() {
        labels.clear();
        ids.clear();
        String ruleKey = activeTab.equals("people") ? "allowedUserIds" : activeTab.equals("servers") ? "allowedGuildIds" : "allowedRoomIds";
        Set<String> selected = toSet(rulesObj.optJSONArray(ruleKey));

        if (activeTab.equals("people")) {
            JSONArray users = catalogObj.optJSONArray("users");
            if (users != null) {
                for (int i = 0; i < users.length(); i++) {
                    JSONObject u = users.optJSONObject(i);
                    if (u == null) continue;
                    ids.add(u.optString("userId"));
                    labels.add(u.optString("displayName", u.optString("userId")));
                }
            }
        } else if (activeTab.equals("servers")) {
            JSONArray guilds = catalogObj.optJSONArray("guilds");
            if (guilds != null) {
                for (int i = 0; i < guilds.length(); i++) {
                    JSONObject g = guilds.optJSONObject(i);
                    if (g == null) continue;
                    ids.add(g.optString("id"));
                    labels.add(g.optString("name", g.optString("id")));
                }
            }
        } else {
            for (String k : new String[]{"groupChats", "dms"}) {
                JSONArray arr = catalogObj.optJSONArray(k);
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject r = arr.optJSONObject(i);
                        if (r == null) continue;
                        ids.add(r.optString("id"));
                        labels.add(r.optString("name", r.optString("id")));
                    }
                }
            }
        }

        adapter.notifyDataSetChanged();
        for (int i = 0; i < ids.size(); i++) {
            listView.setItemChecked(i, selected.contains(ids.get(i)));
        }
    }

    private void toggleItem(int pos) {
        if (pos < 0 || pos >= ids.size()) return;
        String targetId = ids.get(pos);
        String ruleKey = activeTab.equals("people") ? "allowedUserIds" : activeTab.equals("servers") ? "allowedGuildIds" : "allowedRoomIds";
        Set<String> selected = toSet(rulesObj.optJSONArray(ruleKey));
        if (selected.contains(targetId)) selected.remove(targetId);
        else selected.add(targetId);

        JSONArray nextArr = new JSONArray();
        for (String s : selected) nextArr.put(s);
        try {
            rulesObj.put(ruleKey, nextArr);
            JSONObject payload = new JSONObject();
            payload.put(ruleKey, nextArr);
            Executors.newSingleThreadExecutor().execute(() -> {
                try {
                    WatchApiClient.request(WatchPrefs.getServerUrl(this), "PUT", "/api/watch/rules", payload);
                } catch (Exception ignored) {
                }
            });
        } catch (Exception ignored) {
        }
    }

    private static Set<String> toSet(JSONArray arr) {
        Set<String> set = new HashSet<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                set.add(arr.optString(i));
            }
        }
        return set;
    }
}
