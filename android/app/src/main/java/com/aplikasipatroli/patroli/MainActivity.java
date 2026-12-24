package com.aplikasipatroli.patroli;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /**
     * SOS yang dipicu saat aplikasi masih dingin (belum pernah dibuka).
     *
     * Pada cold start, WebView belum memuat JavaScript saat onCreate berjalan,
     * sehingga event window akan hilang begitu saja. Penandanya disimpan di
     * sini dan diambil JavaScript lewat PluginTugas.ambilSosTertunda() segera
     * setelah aplikasi siap — tanpa ini, SOS dari widget/shortcut gagal diam-
     * diam justru pada keadaan paling darurat.
     */
    private static volatile boolean sosTertunda = false;

    public static boolean ambilSosTertunda() {
        boolean ada = sosTertunda;
        sosTertunda = false;
        return ada;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Modul 1.4, 1.5 & 1.6: daftarkan plugin jembatan sebelum bridge dibuat.
        registerPlugin(PluginTugas.class);
        // Deteksi Fake GPS / HP root (dipakai saat absen & scan patroli).
        registerPlugin(PluginIntegritas.class);
        // Pembaruan tampilan dari VPS + tombol Update APK.
        registerPlugin(PluginPembaruan.class);
        // Bundel tampilan baru yang gagal tampil dikembalikan ke versi sebelumnya
        // SEBELUM Bridge memuatnya.
        PluginPembaruan.periksaPengaman(this);

        super.onCreate(savedInstanceState);

        // Channel notifikasi dibuat sedini mungkin agar notifikasi SOS
        // (Modul 6.3) sudah punya channel prioritas tinggi saat dibutuhkan.
        LayananTugas.siapkanChannel(this);

        // Samakan skala teks WebView dengan desain (100%), apa pun
        // pengaturan ukuran font sistem perangkat. Tanpa ini tampilan
        // awal APK bisa terlihat membesar.
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().getSettings().setTextZoom(100);
        }

        teruskanAksiSos(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        teruskanAksiSos(intent);
    }

    /**
     * Modul 1.6 — SOS ditekan dari notifikasi "Sedang bertugas" atau dari
     * shortcut tekan-lama ikon aplikasi. Aplikasi dibuka lalu memancarkan
     * event ke lapisan JavaScript, yang menjalankan aturan SOS Modul 6
     * (termasuk ketika layar masih terkunci PIN).
     */
    private void teruskanAksiSos(Intent intent) {
        if (intent == null || !LayananTugas.AKSI_SOS.equals(intent.getAction())) {
            return;
        }
        // Intent ditandai sudah diproses supaya SOS tidak terkirim dua kali
        // ketika activity dibuat ulang (mis. rotasi layar) dengan intent sama.
        intent.setAction(null);

        // Selalu dicatat: bila JavaScript belum siap mendengarkan, penanda ini
        // yang menyelamatkan SOS-nya.
        sosTertunda = true;

        if (getBridge() == null || getBridge().getWebView() == null) {
            return;
        }
        getBridge().getWebView().post(
                () -> getBridge().triggerWindowJSEvent("cakra:sos-dari-notifikasi"));
    }
}
