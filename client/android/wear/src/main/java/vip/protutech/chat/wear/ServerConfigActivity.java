package vip.protutech.chat.wear;

import android.os.Bundle;
import android.widget.EditText;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import org.json.JSONObject;

import java.util.concurrent.Executors;

import vip.protutech.chat.R;

public class ServerConfigActivity extends AppCompatActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_server_config);

        EditText input = findViewById(R.id.inputServerUrl);
        input.setText(WatchPrefs.getServerUrl(this));

        findViewById(R.id.btnSaveServer).setOnClickListener(v -> {
            WatchPrefs.setServerUrl(this, input.getText().toString());
            Toast.makeText(this, "Saved", Toast.LENGTH_SHORT).show();
            finish();
        });

        findViewById(R.id.btnTestPing).setOnClickListener(v -> {
            WatchPrefs.setServerUrl(this, input.getText().toString());
            Executors.newSingleThreadExecutor().execute(() -> {
                try {
                    WatchApiClient.request(WatchPrefs.getServerUrl(this), "POST", "/api/watch/test", new JSONObject());
                    runOnUiThread(() -> Toast.makeText(this, "Test Sent!", Toast.LENGTH_SHORT).show());
                } catch (Exception e) {
                    runOnUiThread(() -> Toast.makeText(this, "Failed", Toast.LENGTH_SHORT).show());
                }
            });
        });
    }
}
