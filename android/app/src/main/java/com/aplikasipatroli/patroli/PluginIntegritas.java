package com.aplikasipatroli.patroli;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.List;

/**
 * Pemeriksaan integritas lokasi: Fake GPS (mock location) dan HP root.
 *
 * Dipanggil dari TypeScript (src/lib/integritas.ts) setiap kali aplikasi
 * membaca GPS. WebView mengambil lokasi lewat LocationManager/fused provider
 * Android; aplikasi lokasi palsu menyuntikkan lokasinya sebagai "test
 * provider", dan Android menandai lokasi itu dengan isMock() (API 31+) /
 * isFromMockProvider() (API 18–30). Jadi lokasi terakhir yang baru saja
 * dipakai WebView diperiksa penandanya di sini.
 *
 * Root dideteksi secara sederhana (biner `su` dan aplikasi Magisk). Server
 * yang memutuskan ditolak atau hanya ditandai, sesuai pengaturan PT.
 */
@CapacitorPlugin(name = "Integritas")
public class PluginIntegritas extends Plugin {

    /** Lokasi lebih tua dari ini tidak dipakai sebagai bukti. */
    private static final long BATAS_UMUR_MS = 10 * 60 * 1000L;

    private static final String[] JALUR_SU = {
        "/system/bin/su", "/system/xbin/su", "/sbin/su", "/su/bin/su", "/system/su",
        "/data/local/xbin/su", "/data/local/bin/su", "/data/local/su",
        "/system/sd/xbin/su", "/system/bin/failsafe/su", "/vendor/bin/su",
    };

    private static final String[] PAKET_ROOT = {
        "com.topjohnwu.magisk", "eu.chainfire.supersu", "com.noshufou.android.su",
        "com.koushikdutta.superuser", "me.weishu.kernelsu",
    };

    @PluginMethod
    public void periksa(PluginCall call) {
        Context ctx = getContext();
        JSObject hasil = new JSObject();
        boolean mock = false;
        String sumberMock = "";
        boolean adaLokasi = false;

        boolean izinLokasi =
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;

        if (izinLokasi) {
            try {
                LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
                if (lm != null) {
                    List<String> penyedia = lm.getAllProviders();
                    for (String p : penyedia) {
                        Location l;
                        try {
                            l = lm.getLastKnownLocation(p);
                        } catch (SecurityException | IllegalArgumentException e) {
                            continue;
                        }
                        if (l == null) continue;
                        long umurMs = (SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos()) / 1_000_000L;
                        if (umurMs > BATAS_UMUR_MS) continue;
                        adaLokasi = true;
                        if (lokasiPalsu(l)) {
                            mock = true;
                            sumberMock = p;
                            break;
                        }
                    }
                }
            } catch (Exception ignored) {
                // Gagal membaca bukan bukti lokasi palsu.
            }
        }

        // Android 5 ke bawah: opsi global "Izinkan lokasi palsu".
        if (!mock && Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            try {
                String v = Settings.Secure.getString(ctx.getContentResolver(), "mock_location");
                if ("1".equals(v)) {
                    mock = true;
                    sumberMock = "pengaturan_mock_location";
                }
            } catch (Exception ignored) {
            }
        }

        hasil.put("mock", mock);
        hasil.put("sumberMock", sumberMock);
        hasil.put("adaLokasi", adaLokasi);
        hasil.put("root", terRoot(ctx));
        hasil.put("opsiPengembang", opsiPengembangAktif(ctx));
        call.resolve(hasil);
    }

    @SuppressWarnings("deprecation")
    private static boolean lokasiPalsu(Location l) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return l.isMock();
        }
        return l.isFromMockProvider();
    }

    private static boolean terRoot(Context ctx) {
        for (String jalur : JALUR_SU) {
            try {
                if (new File(jalur).exists()) return true;
            } catch (Exception ignored) {
            }
        }
        PackageManager pm = ctx.getPackageManager();
        for (String paket : PAKET_ROOT) {
            try {
                pm.getPackageInfo(paket, 0);
                return true;
            } catch (PackageManager.NameNotFoundException ignored) {
            } catch (Exception ignored) {
            }
        }
        return false;
    }

    private static boolean opsiPengembangAktif(Context ctx) {
        try {
            return Settings.Global.getInt(ctx.getContentResolver(), Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1;
        } catch (Exception e) {
            return false;
        }
    }
}
