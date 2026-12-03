package com.aplikasipatroli.patroli;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Samakan skala teks WebView dengan desain (100%), apa pun
        // pengaturan ukuran font sistem perangkat. Tanpa ini tampilan
        // awal APK bisa terlihat membesar.
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().getSettings().setTextZoom(100);
        }
    }
}
