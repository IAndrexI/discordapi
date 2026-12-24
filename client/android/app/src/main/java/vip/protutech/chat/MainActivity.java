package vip.protutech.chat;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        if (BuildConfig.IS_ADMIN_EDITION && this.bridge != null && this.bridge.getWebView() != null) {
            String ua = this.bridge.getWebView().getSettings().getUserAgentString();
            this.bridge.getWebView().getSettings().setUserAgentString(ua + " ProtutechAdminEdition/1");
        }
    }
}
