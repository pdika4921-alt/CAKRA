package com.aplikasipatroli.patroli;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import org.json.JSONObject;

/**
 * Pembaruan aplikasi tanpa membagikan APK manual (lihat server/pembaruan.ts).
 *
 * 1. Bundel web: berkas tampilan baru diunduh ke files/ota/<id>/ — hanya
 *    berkas yang hash-nya berubah; sisanya disalin dari bundel yang sedang
 *    dipakai atau dari aset bawaan APK. Lalu jalurnya disimpan di preferensi
 *    Capacitor (CapWebViewSettings/serverBasePath) sehingga Bridge memuatnya
 *    saat aplikasi dibuka berikutnya. Capacitor otomatis kembali ke aset
 *    bawaan saat APK baru dipasang (Bridge.isNewBinary).
 *
 *    Pengaman: bundel baru berstatus "menunggu". JavaScript memanggil
 *    konfirmasi() setelah tampil normal. Bila sekali dibuka tanpa
 *    konfirmasi (bundel rusak / layar putih), pembukaan berikutnya mengembalikan
 *    bundel sebelumnya lewat periksaPengaman() dan id itu tidak dipakai lagi.
 *
 * 2. APK: diunduh ke cache lalu pemasang Android dibuka lewat FileProvider.
 */
@CapacitorPlugin(name = "Pembaruan")
public class PluginPembaruan extends Plugin {

    private static final String PREF_CAP = "CapWebViewSettings";
    private static final String KUNCI_JALUR = "serverBasePath";
    private static final String PREF = "CakraPembaruan";
    private static final int BATAS_GAGAL = 1;

    private volatile boolean sibukWeb = false;
    private volatile boolean sibukApk = false;

    // ------------------------------------------------------------------
    // Dipanggil MainActivity sebelum Bridge dibuat.
    // ------------------------------------------------------------------
    public static void periksaPengaman(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE);
        SharedPreferences cap = ctx.getSharedPreferences(PREF_CAP, Activity.MODE_PRIVATE);
        if (!p.getBoolean("menunggu", false)) return;

        String jalurAktif = cap.getString(KUNCI_JALUR, "");
        String jalurBaru = p.getString("jalurBaru", "");
        // APK baru terpasang → Capacitor sudah/akan mengosongkan jalur; selesai.
        if (jalurAktif == null || jalurAktif.isEmpty() || !jalurAktif.equals(jalurBaru)) {
            p.edit().putBoolean("menunggu", false).apply();
            return;
        }
        int gagal = p.getInt("percobaan", 0) + 1;
        if (gagal > BATAS_GAGAL) {
            String sebelumnya = p.getString("jalurSebelumnya", "");
            if (sebelumnya != null && !sebelumnya.isEmpty() && !new File(sebelumnya).exists()) sebelumnya = "";
            cap.edit().putString(KUNCI_JALUR, sebelumnya == null ? "" : sebelumnya).apply();
            p.edit()
                .putBoolean("menunggu", false)
                .putLong("idDitolak", p.getLong("idBaru", 0))
                .putInt("percobaan", 0)
                .apply();
        } else {
            p.edit().putInt("percobaan", gagal).apply();
        }
    }

    // ------------------------------------------------------------------
    // Info
    // ------------------------------------------------------------------
    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        try {
            PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            r.put("versionCode", (int) PackageInfoCompat.getLongVersionCode(pi));
            r.put("versionName", pi.versionName);
        } catch (Exception e) {
            r.put("versionCode", 0);
            r.put("versionName", "");
        }
        SharedPreferences p = getContext().getSharedPreferences(PREF, Context.MODE_PRIVATE);
        r.put("idDitolak", p.getLong("idDitolak", 0));
        r.put("idSiap", siapDipakai() ? p.getLong("idBaru", 0) : 0);
        r.put("bisaPasang", bisaPasangApk());
        call.resolve(r);
    }

    /** Bundel baru sudah tersimpan tapi belum dimuat WebView. */
    private boolean siapDipakai() {
        SharedPreferences cap = getContext().getSharedPreferences(PREF_CAP, Activity.MODE_PRIVATE);
        String tersimpan = cap.getString(KUNCI_JALUR, "");
        String dimuat = bridge.getServerBasePath();
        return tersimpan != null && !tersimpan.isEmpty() && !tersimpan.equals(dimuat);
    }

    @PluginMethod
    public void konfirmasi(PluginCall call) {
        SharedPreferences p = getContext().getSharedPreferences(PREF, Context.MODE_PRIVATE);
        String dimuat = bridge.getServerBasePath();
        if (p.getBoolean("menunggu", false) && dimuat != null && dimuat.equals(p.getString("jalurBaru", ""))) {
            p.edit().putBoolean("menunggu", false).putInt("percobaan", 0).apply();
        }
        bersihkanBundelLama();
        call.resolve();
    }

    // ------------------------------------------------------------------
    // Bundel web
    // ------------------------------------------------------------------
    @PluginMethod
    public void siapkanWeb(PluginCall call) {
        if (sibukWeb) {
            call.reject("Pembaruan sedang diunduh.");
            return;
        }
        long idBaca;
        try {
            idBaca = Long.parseLong(call.getString("id", "0"));
        } catch (NumberFormatException e) {
            idBaca = 0;
        }
        final long id = idBaca;
        final String dasarUrl = call.getString("dasarUrl", "");
        final JSArray berkas = call.getArray("berkas");
        if (id <= 0 || dasarUrl.isEmpty() || berkas == null) {
            call.reject("Data pembaruan tidak lengkap.");
            return;
        }
        sibukWeb = true;
        new Thread(() -> {
            File tujuan = new File(getContext().getFilesDir(), "ota/" + id);
            try {
                hapus(tujuan);
                File sumberLama = null;
                String aktif = bridge.getServerBasePath();
                if (aktif != null && !aktif.isEmpty()) sumberLama = new File(aktif);

                int total = berkas.length();
                int diunduh = 0;
                for (int i = 0; i < total; i++) {
                    JSONObject b = berkas.getJSONObject(i);
                    String rel = b.getString("p");
                    String hash = b.getString("h");
                    if (rel.contains("..") || rel.startsWith("/")) throw new IOException("Jalur tidak valid: " + rel);
                    File keluar = new File(tujuan, rel);
                    File induk = keluar.getParentFile();
                    if (induk != null) induk.mkdirs();

                    boolean beres = false;
                    if (sumberLama != null) {
                        File lama = new File(sumberLama, rel);
                        if (lama.isFile() && hash.equals(sha256(new FileInputStream(lama)))) {
                            salin(new FileInputStream(lama), keluar);
                            beres = true;
                        }
                    }
                    if (!beres) beres = salinDariAset(rel, hash, keluar);
                    if (!beres) {
                        unduh(dasarUrl + kodekanJalur(rel), keluar, null);
                        if (!hash.equals(sha256(new FileInputStream(keluar)))) {
                            throw new IOException("Berkas rusak saat diunduh: " + rel);
                        }
                        diunduh++;
                    }
                    if (i % 5 == 0 || i == total - 1) {
                        JSObject ev = new JSObject();
                        ev.put("selesai", i + 1);
                        ev.put("total", total);
                        notifyListeners("progresWeb", ev);
                    }
                }
                if (!new File(tujuan, "index.html").isFile()) throw new IOException("index.html tidak ada.");

                SharedPreferences cap = getContext().getSharedPreferences(PREF_CAP, Activity.MODE_PRIVATE);
                cap.edit().putString(KUNCI_JALUR, tujuan.getAbsolutePath()).apply();
                getContext().getSharedPreferences(PREF, Context.MODE_PRIVATE).edit()
                    .putBoolean("menunggu", true)
                    .putInt("percobaan", 0)
                    .putLong("idBaru", id)
                    .putString("jalurBaru", tujuan.getAbsolutePath())
                    .putString("jalurSebelumnya", aktif == null ? "" : aktif)
                    .apply();

                JSObject r = new JSObject();
                r.put("id", id);
                r.put("diunduh", diunduh);
                r.put("total", total);
                call.resolve(r);
            } catch (Exception e) {
                hapus(tujuan);
                call.reject("Gagal menyiapkan pembaruan: " + e.getMessage());
            } finally {
                sibukWeb = false;
            }
        }).start();
    }

    /** Muat ulang sekarang memakai bundel yang sudah disiapkan. */
    @PluginMethod
    public void terapkan(PluginCall call) {
        SharedPreferences cap = getContext().getSharedPreferences(PREF_CAP, Activity.MODE_PRIVATE);
        String jalur = cap.getString(KUNCI_JALUR, "");
        if (jalur == null || jalur.isEmpty() || !new File(jalur, "index.html").isFile()) {
            call.reject("Belum ada pembaruan yang siap.");
            return;
        }
        call.resolve();
        bridge.setServerBasePath(jalur);
    }

    private boolean salinDariAset(String rel, String hash, File keluar) {
        try {
            if (!hash.equals(sha256(getContext().getAssets().open("public/" + rel)))) return false;
            salin(getContext().getAssets().open("public/" + rel), keluar);
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private void bersihkanBundelLama() {
        File akar = new File(getContext().getFilesDir(), "ota");
        File[] isi = akar.listFiles();
        if (isi == null) return;
        String dimuat = bridge.getServerBasePath();
        String tersimpan = getContext().getSharedPreferences(PREF_CAP, Activity.MODE_PRIVATE).getString(KUNCI_JALUR, "");
        for (File f : isi) {
            String j = f.getAbsolutePath();
            if (j.equals(dimuat) || j.equals(tersimpan)) continue;
            if (sibukWeb) continue;
            hapus(f);
        }
    }

    // ------------------------------------------------------------------
    // APK
    // ------------------------------------------------------------------
    @PluginMethod
    public void unduhApk(PluginCall call) {
        if (sibukApk) {
            call.reject("APK sedang diunduh.");
            return;
        }
        final String url = call.getString("url", "");
        final String hash = call.getString("sha256", "");
        final int vc = call.getInt("versionCode", 0);
        if (url.isEmpty()) {
            call.reject("Alamat APK kosong.");
            return;
        }
        sibukApk = true;
        new Thread(() -> {
            File dir = new File(getContext().getCacheDir(), "apk");
            dir.mkdirs();
            File[] lama = dir.listFiles();
            if (lama != null) for (File f : lama) f.delete();
            File apk = new File(dir, "cakra-guard-vc" + vc + ".apk");
            try {
                unduh(url, apk, (sudah, total) -> {
                    JSObject ev = new JSObject();
                    ev.put("sudah", sudah);
                    ev.put("total", total);
                    notifyListeners("progresApk", ev);
                });
                if (!hash.isEmpty() && !hash.equalsIgnoreCase(sha256(new FileInputStream(apk)))) {
                    apk.delete();
                    throw new IOException("APK rusak saat diunduh, coba lagi.");
                }
                JSObject r = new JSObject();
                r.put("jalur", apk.getAbsolutePath());
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Gagal mengunduh APK: " + e.getMessage());
            } finally {
                sibukApk = false;
            }
        }).start();
    }

    @PluginMethod
    public void pasangApk(PluginCall call) {
        String jalur = call.getString("jalur", "");
        File apk = new File(jalur);
        if (jalur.isEmpty() || !apk.isFile()) {
            call.reject("APK belum diunduh.");
            return;
        }
        JSObject r = new JSObject();
        if (!bisaPasangApk()) {
            // Android 8+: pengguna harus mengizinkan "Pasang aplikasi tak dikenal"
            // untuk Cakra Guard (sekali saja).
            Intent izin = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName()));
            izin.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(izin);
            r.put("perluIzin", true);
            call.resolve(r);
            return;
        }
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
        Intent pasang = new Intent(Intent.ACTION_VIEW);
        pasang.setDataAndType(uri, "application/vnd.android.package-archive");
        pasang.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(pasang);
        r.put("perluIzin", false);
        call.resolve(r);
    }

    private boolean bisaPasangApk() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    // ------------------------------------------------------------------
    // Utilitas
    // ------------------------------------------------------------------
    private interface Progres {
        void kabar(long sudah, long total);
    }

    private static String kodekanJalur(String rel) {
        StringBuilder sb = new StringBuilder();
        for (String bagian : rel.split("/")) {
            if (sb.length() > 0) sb.append('/');
            sb.append(Uri.encode(bagian));
        }
        return sb.toString();
    }

    private static void unduh(String alamat, File keluar, Progres progres) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(alamat).openConnection();
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        c.setInstanceFollowRedirects(true);
        try {
            int kode = c.getResponseCode();
            if (kode != 200) throw new IOException("HTTP " + kode);
            long total = c.getContentLengthLong();
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(keluar)) {
                byte[] buf = new byte[64 * 1024];
                long sudah = 0;
                long terakhir = 0;
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    sudah += n;
                    if (progres != null && sudah - terakhir > 256 * 1024) {
                        terakhir = sudah;
                        progres.kabar(sudah, total);
                    }
                }
                if (progres != null) progres.kabar(sudah, total);
            }
        } finally {
            c.disconnect();
        }
    }

    private static String sha256(InputStream in) throws IOException {
        try (InputStream s = in) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = s.read(buf)) > 0) md.update(buf, 0, n);
            StringBuilder sb = new StringBuilder();
            for (byte b : md.digest()) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
    }

    private static void salin(InputStream in, File keluar) throws IOException {
        try (InputStream s = in; OutputStream out = new FileOutputStream(keluar)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = s.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    private static void hapus(File f) {
        if (f == null || !f.exists()) return;
        File[] isi = f.listFiles();
        if (isi != null) for (File c : isi) hapus(c);
        f.delete();
    }
}
