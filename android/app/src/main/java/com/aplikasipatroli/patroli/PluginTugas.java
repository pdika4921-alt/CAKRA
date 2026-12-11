package com.aplikasipatroli.patroli;

import android.app.StatusBarManager;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Insets;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsets;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Jembatan JavaScript untuk Modul 1.4 (foreground service shift), Modul 1.5
 * (Pemeriksaan Kesiapan HP), dan Modul 1.6 (akses SOS tanpa membuka aplikasi).
 *
 * Dipakai dari TypeScript lewat nama plugin "Tugas".
 */
@CapacitorPlugin(name = "Tugas")
public class PluginTugas extends Plugin {

    /**
     * Modul 1.4 — menyalakan notifikasi tetap "Sedang bertugas" saat petugas
     * absen masuk. Dipanggil dengan nama shift, lokasi, dan jam shift.
     */
    @PluginMethod
    public void mulaiTugas(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, LayananTugas.class);
        intent.setAction(LayananTugas.AKSI_MULAI);
        intent.putExtra(LayananTugas.EXTRA_SHIFT, call.getString("namaShift", ""));
        intent.putExtra(LayananTugas.EXTRA_LOKASI, call.getString("namaLokasi", ""));
        intent.putExtra(LayananTugas.EXTRA_JAM, call.getString("jamShift", ""));

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(intent);
            } else {
                ctx.startService(intent);
            }
            call.resolve(new JSObject().put("berjalan", true));
        } catch (Exception e) {
            // Android 12+ membatasi start foreground service dari latar
            // belakang. Kegagalan dilaporkan apa adanya agar aplikasi dapat
            // memberi tahu petugas, bukan diam-diam gagal.
            call.reject("Tidak dapat menyalakan layanan tugas: " + e.getMessage());
        }
    }

    /** Modul 1.4 — dipanggil saat absen pulang: notifikasi tetap dihapus. */
    @PluginMethod
    public void hentikanTugas(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, LayananTugas.class);
        intent.setAction(LayananTugas.AKSI_HENTIKAN);
        try {
            ctx.startService(intent);
        } catch (Exception ignored) {
            // Service mungkin sudah mati; tidak ada yang perlu dilakukan.
        }
        call.resolve(new JSObject().put("berjalan", false));
    }

    @PluginMethod
    public void statusTugas(PluginCall call) {
        call.resolve(new JSObject().put("berjalan", LayananTugas.sedangBerjalan()));
    }

    /**
     * Modul 1.5 — membuka halaman pengaturan HP yang tepat.
     *
     * Tujuan yang didukung:
     *   notifikasi | lokasi | baterai | autostart | aplikasi
     *
     * Halaman autostart berbeda di setiap pabrikan dan TIDAK ada Intent resmi
     * Android untuknya. Bila Intent khusus pabrikan gagal dibuka, fungsi ini
     * mengembalikan dibuka=false supaya aplikasi menampilkan panduan manual,
     * bukan tombol yang tidak melakukan apa-apa.
     */
    @PluginMethod
    public void bukaPengaturan(PluginCall call) {
        String tujuan = call.getString("tujuan", "aplikasi");
        Context ctx = getContext();
        String paket = ctx.getPackageName();
        boolean dibuka = false;

        try {
            if ("notifikasi".equals(tujuan) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                i.putExtra(Settings.EXTRA_APP_PACKAGE, paket);
                dibuka = jalankan(i);
            } else if ("baterai".equals(tujuan)) {
                // Minta pengecualian hemat baterai hanya bila belum dikecualikan.
                PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                boolean sudahDikecualikan = pm != null
                        && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                        && pm.isIgnoringBatteryOptimizations(paket);
                if (!sudahDikecualikan && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    i.setData(Uri.parse("package:" + paket));
                    dibuka = jalankan(i);
                }
                if (!dibuka) {
                    dibuka = jalankan(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                }
            } else if ("autostart".equals(tujuan)) {
                dibuka = bukaAutostartPabrikan();
            }

            // "lokasi", "aplikasi", dan semua kegagalan di atas jatuh ke
            // halaman detail aplikasi, tempat izin lokasi juga diatur.
            if (!dibuka) {
                Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                i.setData(Uri.parse("package:" + paket));
                dibuka = jalankan(i);
            }
        } catch (Exception ignored) {
            dibuka = false;
        }

        call.resolve(new JSObject().put("dibuka", dibuka));
    }

    /**
     * Intent halaman autostart per pabrikan. Daftar ini bersifat upaya
     * terbaik: nama kelas dapat berubah antarversi antarmuka pabrikan.
     */
    private boolean bukaAutostartPabrikan() {
        String[][] kandidat = new String[][] {
            // Xiaomi / Redmi / POCO (MIUI & HyperOS)
            { "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity" },
            // OPPO (ColorOS)
            { "com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity" },
            { "com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity" },
            { "com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity" },
            // vivo (Funtouch / OriginOS)
            { "com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity" },
            { "com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity" },
            // realme
            { "com.coloros.safecenter", "com.coloros.safecenter.permission.startupapp.StartupAppListActivity" },
            // Huawei / Honor
            { "com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity" },
            { "com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity" },
            // Infinix / TECNO (XOS / HiOS)
            { "com.transsion.phonemaster", "com.cyin.himgr.autostart.AutoStartActivity" },
            // Samsung (One UI) — tidak punya autostart, arahkan ke hemat baterai
            { "com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity" },
        };

        for (String[] pasangan : kandidat) {
            Intent i = new Intent();
            i.setClassName(pasangan[0], pasangan[1]);
            if (jalankan(i)) {
                return true;
            }
        }
        return false;
    }

    /** Menjalankan Intent; mengembalikan false bila halamannya tidak ada. */
    private boolean jalankan(Intent intent) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (intent.resolveActivity(getContext().getPackageManager()) == null) {
                return false;
            }
            getContext().startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Modul 1.5 — status yang BISA dibaca otomatis: pengecualian hemat
     * baterai. Autostart & "aplikasi dikunci" tidak punya API pembacaan,
     * sehingga tetap dikonfirmasi pengguna di layar checklist.
     */
    @PluginMethod
    public void statusKesiapan(PluginCall call) {
        Context ctx = getContext();
        boolean bateraiBebas = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            bateraiBebas = pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        }
        call.resolve(new JSObject()
                .put("optimasiBateraiMati", bateraiBebas)
                .put("layananTugasBerjalan", LayananTugas.sedangBerjalan()));
    }

    /**
     * Modul 1.6 — mengambil SOS yang dipicu saat aplikasi masih dingin.
     *
     * Dipanggil JavaScript sekali setelah aplikasi siap. Penandanya langsung
     * dihapus setelah dibaca supaya satu penekanan hanya menghasilkan satu SOS.
     */
    @PluginMethod
    public void ambilSosTertunda(PluginCall call) {
        call.resolve(new JSObject().put("ada", MainActivity.ambilSosTertunda()));
    }

    /**
     * Modul 1.6 — menawarkan pemasangan widget SOS ke layar utama.
     *
     * requestPinAppWidget tersedia sejak Android 8.0 (API 26) dan hanya
     * berfungsi bila launcher mendukungnya (sebagian launcher pihak ketiga
     * tidak). Bila tidak didukung, aplikasi menampilkan panduan manual
     * "tekan lama layar utama → Widget → Cakra Guard".
     */
    @PluginMethod
    public void pasangWidgetSos(PluginCall call) {
        boolean diminta = false;
        String alasan = null;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            alasan = "Android versi ini belum mendukung pemasangan widget otomatis.";
        } else {
            try {
                AppWidgetManager manager = (AppWidgetManager)
                        getContext().getSystemService(Context.APPWIDGET_SERVICE);
                if (manager == null || !manager.isRequestPinAppWidgetSupported()) {
                    alasan = "Launcher di HP ini tidak mendukung pemasangan widget otomatis.";
                } else {
                    diminta = manager.requestPinAppWidget(
                            new ComponentName(getContext(), WidgetSos.class), null, null);
                    if (!diminta) {
                        alasan = "Permintaan pemasangan widget ditolak launcher.";
                    }
                }
            } catch (Exception e) {
                alasan = "Gagal meminta pemasangan widget: " + e.getMessage();
            }
        }
        JSObject hasil = new JSObject().put("diminta", diminta);
        if (alasan != null) {
            hasil.put("alasan", alasan);
        }
        call.resolve(hasil);
    }

    /**
     * Modul 1.6 — menawarkan penambahan Quick Settings Tile "SOS".
     *
     * Dialog permintaan resmi baru ada di Android 13 (API 33). Di bawahnya
     * pengguna harus menambahkan tile sendiri lewat tombol edit di panel
     * Pengaturan Cepat, sehingga aplikasi hanya menampilkan panduan.
     */
    @PluginMethod
    public void pasangTileSos(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            call.resolve(new JSObject()
                    .put("diminta", false)
                    .put("alasan", "Android versi ini belum punya dialog tambah tile; "
                            + "tambahkan manual lewat tombol edit di Pengaturan Cepat."));
            return;
        }
        try {
            StatusBarManager sb = (StatusBarManager)
                    getContext().getSystemService(Context.STATUS_BAR_SERVICE);
            if (sb == null) {
                call.resolve(new JSObject()
                        .put("diminta", false)
                        .put("alasan", "Layanan status bar tidak tersedia."));
                return;
            }
            sb.requestAddTileService(
                    new ComponentName(getContext(), TileSos.class),
                    getContext().getString(R.string.tile_sos_label),
                    Icon.createWithResource(getContext(), R.drawable.ic_sos),
                    Runnable::run,
                    hasil -> { /* Hasil dialog ditangani sistem; tidak perlu aksi. */ });
            call.resolve(new JSObject().put("diminta", true));
        } catch (Exception e) {
            call.resolve(new JSObject()
                    .put("diminta", false)
                    .put("alasan", "Gagal meminta penambahan tile: " + e.getMessage()));
        }
    }
    /**
     * Tinggi inset sistem (status bar & bilah navigasi) dalam satuan CSS px.
     *
     * Android WebView mengembalikan env(safe-area-inset-*) = 0px, dan variabel
     * --safe-area-inset-* dari Capacitor tidak selalu sampai ke halaman. Karena
     * targetSdk 36 memaksa aplikasi menggambar edge-to-edge, tanpa angka ini
     * isi halaman tertutup jam dan ikon sinyal — itulah sebab tampilan Peta,
     * Chat, dan Payroll terlihat "terlalu naik".
     *
     * Jadi angkanya diambil langsung dari sistem, bukan ditebak lewat CSS.
     */
    @PluginMethod
    public void ambilInsetSistem(PluginCall call) {
        float kerapatan = getContext().getResources().getDisplayMetrics().density;
        if (kerapatan <= 0f) {
            kerapatan = 1f;
        }

        int atas = 0;
        int bawah = 0;
        int kiri = 0;
        int kanan = 0;

        View akar = getBridge() != null && getBridge().getWebView() != null
                ? getBridge().getWebView().getRootView()
                : null;
        if (akar != null) {
            WindowInsets jendela = akar.getRootWindowInsets();
            if (jendela != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    Insets sistem = jendela.getInsets(WindowInsets.Type.systemBars());
                    atas = sistem.top;
                    bawah = sistem.bottom;
                    kiri = sistem.left;
                    kanan = sistem.right;
                } else {
                    atas = jendela.getSystemWindowInsetTop();
                    bawah = jendela.getSystemWindowInsetBottom();
                    kiri = jendela.getSystemWindowInsetLeft();
                    kanan = jendela.getSystemWindowInsetRight();
                }
            }
        }

        // Cadangan: saat dipanggil terlalu dini, insets belum terpasang. Tinggi
        // status bar dari resource sistem tetap jauh lebih baik daripada nol.
        if (atas <= 0) {
            int id = getContext().getResources().getIdentifier("status_bar_height", "dimen", "android");
            if (id > 0) {
                atas = getContext().getResources().getDimensionPixelSize(id);
            }
        }

        JSObject hasil = new JSObject();
        hasil.put("atas", Math.round(atas / kerapatan));
        hasil.put("bawah", Math.round(bawah / kerapatan));
        hasil.put("kiri", Math.round(kiri / kerapatan));
        hasil.put("kanan", Math.round(kanan / kerapatan));
        call.resolve(hasil);
    }
}