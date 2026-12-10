package com.aplikasipatroli.patroli;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;

/**
 * Modul 1.4 — "Tetap aktif selama shift".
 *
 * Foreground service dengan notifikasi tetap "Sedang bertugas — Shift [nama]
 * di [lokasi]" selama shift aktif. Notifikasi ini WAJIB ada: Android tidak
 * mengizinkan proses latar belakang berjalan lama tanpa notifikasi yang
 * terlihat pengguna.
 *
 * Service dihentikan saat petugas absen pulang (dipanggil dari JavaScript
 * lewat PluginTugas.hentikan()).
 *
 * Catatan: notifikasi membawa aksi SOS, sehingga petugas dapat memicu SOS
 * tanpa membuka aplikasi (Modul 1.6).
 */
public class LayananTugas extends Service {

    public static final String CHANNEL_TUGAS = "cakra_tugas";
    public static final String CHANNEL_SOS = "cakra_sos";

    public static final String AKSI_MULAI = "com.aplikasipatroli.patroli.MULAI_TUGAS";
    public static final String AKSI_HENTIKAN = "com.aplikasipatroli.patroli.HENTIKAN_TUGAS";
    public static final String AKSI_SOS = "com.aplikasipatroli.patroli.SOS_DARI_NOTIFIKASI";

    public static final String EXTRA_SHIFT = "namaShift";
    public static final String EXTRA_LOKASI = "namaLokasi";
    public static final String EXTRA_JAM = "jamShift";

    private static final int ID_NOTIFIKASI = 4201;

    /** Supaya JavaScript dapat menanyakan status tanpa menebak. */
    private static volatile boolean sedangBerjalan = false;

    private PowerManager.WakeLock wakeLock;

    public static boolean sedangBerjalan() {
        return sedangBerjalan;
    }

    /**
     * Membuat kedua channel notifikasi.
     *
     * Channel SOS memakai IMPORTANCE_HIGH + suara + getar agar tetap berbunyi
     * dan dapat tampil layar penuh (Modul 6.3). Channel tugas memakai
     * IMPORTANCE_LOW supaya notifikasi "Sedang bertugas" tidak berbunyi terus.
     */
    public static void siapkanChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }

        NotificationChannel tugas = new NotificationChannel(
                CHANNEL_TUGAS,
                "Sedang Bertugas",
                NotificationManager.IMPORTANCE_LOW);
        tugas.setDescription("Notifikasi tetap selama shift berlangsung.");
        tugas.setShowBadge(false);
        manager.createNotificationChannel(tugas);

        NotificationChannel sos = new NotificationChannel(
                CHANNEL_SOS,
                "Panggilan Darurat SOS",
                NotificationManager.IMPORTANCE_HIGH);
        sos.setDescription("Panggilan darurat dari rekan satu PT. Jangan dimatikan.");
        sos.enableVibration(true);
        sos.setVibrationPattern(new long[] { 0, 600, 250, 600, 250, 600 });
        sos.setBypassDnd(true);
        sos.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(sos);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        siapkanChannel(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String aksi = intent != null ? intent.getAction() : null;

        if (AKSI_HENTIKAN.equals(aksi)) {
            hentikanDiri();
            return START_NOT_STICKY;
        }

        String namaShift = intent != null ? intent.getStringExtra(EXTRA_SHIFT) : null;
        String namaLokasi = intent != null ? intent.getStringExtra(EXTRA_LOKASI) : null;
        String jamShift = intent != null ? intent.getStringExtra(EXTRA_JAM) : null;

        Notification notifikasi = bangunNotifikasi(namaShift, namaLokasi, jamShift);

        // Sejak Android 10 tipe foreground service wajib dinyatakan; tipe
        // "location" dipakai karena posisi dikirim berkala selama shift.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(ID_NOTIFIKASI, notifikasi, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(ID_NOTIFIKASI, notifikasi);
        }

        ambilWakeLock();
        sedangBerjalan = true;

        // START_STICKY: bila sistem sempat menghentikan proses karena memori
        // penuh, Android menyalakan service kembali sehingga shift tidak
        // terputus diam-diam.
        return START_STICKY;
    }

    private Notification bangunNotifikasi(String namaShift, String namaLokasi, String jamShift) {
        String judul = "Sedang bertugas";
        if (namaShift != null && !namaShift.isEmpty()) {
            judul = "Sedang bertugas — Shift " + namaShift;
        }

        StringBuilder isi = new StringBuilder();
        if (namaLokasi != null && !namaLokasi.isEmpty()) {
            isi.append("di ").append(namaLokasi);
        }
        if (jamShift != null && !jamShift.isEmpty()) {
            if (isi.length() > 0) {
                isi.append(" · ");
            }
            isi.append(jamShift);
        }
        if (isi.length() == 0) {
            isi.append("Lokasi dikirim berkala selama shift berlangsung.");
        }

        // Ketuk notifikasi -> buka aplikasi.
        Intent bukaAplikasi = new Intent(this, MainActivity.class);
        bukaAplikasi.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent intentBuka = PendingIntent.getActivity(
                this,
                0,
                bukaAplikasi,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        // Modul 1.6 — tombol SOS langsung dari notifikasi, tanpa membuka
        // aplikasi lebih dulu.
        Intent intentSosAsli = new Intent(this, MainActivity.class);
        intentSosAsli.setAction(AKSI_SOS);
        intentSosAsli.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent intentSos = PendingIntent.getActivity(
                this,
                1,
                intentSosAsli,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new NotificationCompat.Builder(this, CHANNEL_TUGAS)
                .setContentTitle(judul)
                .setContentText(isi.toString())
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setContentIntent(intentBuka)
                .addAction(android.R.drawable.ic_dialog_alert, "Kirim SOS", intentSos)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .build();
    }

    /**
     * WakeLock parsial menjaga CPU tetap melayani pengiriman lokasi walau
     * layar mati. Tidak menjaga layar tetap menyala, jadi dampak baterainya
     * wajar untuk satu shift.
     */
    private void ambilWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            return;
        }
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm == null) {
            return;
        }
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "CakraGuard::Tugas");
        wakeLock.setReferenceCounted(false);
        // Batas 16 jam: lebih panjang dari shift terpanjang (12 jam) tetapi
        // tetap ada batas agar tidak menahan CPU selamanya bila ada kesalahan.
        wakeLock.acquire(16 * 60 * 60 * 1000L);
    }

    private void lepasWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        wakeLock = null;
    }

    @SuppressWarnings("deprecation")
    private void hentikanDiri() {
        sedangBerjalan = false;
        lepasWakeLock();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(Service.STOP_FOREGROUND_REMOVE);
        } else {
            // stopForeground(boolean) hanya dipakai pada Android < 7 yang
            // belum punya konstanta STOP_FOREGROUND_REMOVE.
            stopForeground(true);
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        sedangBerjalan = false;
        lepasWakeLock();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        // Service ini tidak dipakai lewat binding.
        return null;
    }
}
