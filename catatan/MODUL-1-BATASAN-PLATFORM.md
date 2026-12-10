# Modul 1 — Batasan Platform yang Harus Diketahui

Dokumen ini bagian dari laporan Modul 1 (Bagian D poin 4). Isinya hal-hal yang
**tidak dapat diselesaikan oleh kode** karena dibatasi sistem operasi, sehingga
perlu diketahui saat memakai dan mendukung aplikasi di lapangan.

---

## 1. Android

### 1.1 Notifikasi "Sedang bertugas" wajib ada, tidak bisa disembunyikan

Android **tidak mengizinkan** proses berjalan lama di latar belakang tanpa
notifikasi yang terlihat pengguna. Notifikasi "Sedang bertugas — Shift X di
lokasi Y" bukan pilihan desain, tapi syarat sistem. Bila notifikasi itu
dimatikan petugas dari pengaturan HP, layanan ikut dihentikan sistem dan lokasi
berhenti terkirim.

### 1.2 Autostart & "aplikasi dikunci" tidak bisa dibaca aplikasi

Tidak ada API Android untuk membaca status autostart/mulai-otomatis maupun
status "aplikasi dikunci di menu aplikasi terbaru". Keduanya pengaturan khusus
pabrikan. Karena itu di Pemeriksaan Kesiapan HP dua item tersebut **dicentang
sendiri oleh petugas**, bukan dideteksi. Yang bisa dibaca otomatis hanya:

| Item | Bisa dibaca otomatis? |
|---|---|
| Izin notifikasi | Ya |
| Izin lokasi (granted/tidak) | Ya |
| Izin lokasi **"Selalu"** vs "Saat digunakan" | **Tidak** — Permissions API tidak membedakannya |
| Pengecualian hemat baterai | Ya (`isIgnoringBatteryOptimizations`) |
| Autostart / mulai otomatis | **Tidak** |
| Aplikasi dikunci di aplikasi terbaru | **Tidak** |

### 1.3 Halaman autostart berbeda tiap pabrikan dan bisa berubah

Tidak ada Intent resmi Android untuk halaman autostart. Aplikasi mencoba
daftar Intent khusus pabrikan (MIUI/HyperOS, ColorOS, Funtouch/OriginOS,
realme UI, EMUI/HarmonyOS, XOS/HiOS, One UI). Bila nama kelasnya berubah di
versi antarmuka baru, tombol otomatis gagal dan aplikasi **menampilkan panduan
langkah manual** sesuai merek — bukan tombol yang diam-diam tidak bekerja.

### 1.4 Android 12+ membatasi start foreground service dari latar belakang

Bila aplikasi sedang tidak di depan, `startForegroundService` dapat ditolak
sistem. Aplikasi melaporkan kegagalan itu ke petugas (peringatan di layar),
tidak menganggapnya berhasil. Praktik di lapangan: nyalakan layanan saat
petugas benar-benar sedang membuka aplikasi untuk absen masuk — itulah yang
dilakukan sekarang.

### 1.5 Android 14+ wajib menyatakan tipe foreground service

Sudah dipenuhi: `foregroundServiceType="location"` di manifest dan
`FOREGROUND_SERVICE_LOCATION` di permission. Tanpa keduanya Android 14+ menolak
menjalankan layanan sama sekali.

### 1.6 `USE_FULL_SCREEN_INTENT` tidak lagi otomatis sejak Android 14

Sejak Android 14 izin tampil layar penuh hanya diberikan otomatis untuk
aplikasi panggilan/alarm. Untuk aplikasi lain petugas harus mengizinkannya
manual. Karena itu notifikasi SOS memakai channel `IMPORTANCE_HIGH` +
`setBypassDnd(true)` + getar sebagai cadangan, sehingga tetap berbunyi walau
tampilan layar penuh ditolak.

### 1.7 Widget & Quick Settings Tile bergantung launcher / versi

- Pemasangan widget otomatis (`requestPinAppWidget`) butuh Android 8.0+ **dan**
  launcher yang mendukungnya. Sebagian launcher pihak ketiga tidak.
- Dialog "tambah tile" resmi baru ada di Android 13+. Di bawahnya petugas harus
  menambahkan tile sendiri dari tombol edit di Pengaturan Cepat.
- `startActivityAndCollapse` berubah tanda tangan di Android 14 (harus
  `PendingIntent`). Keduanya sudah ditangani di `TileSos.java`.

Bila otomatis tidak tersedia, panel "SOS Tanpa Buka Aplikasi" menampilkan
panduan manual.

### 1.8 Pintasan tekan-lama ikon butuh Android 7.1+

Di bawah API 25 pintasan statis tidak muncul. Jalur SOS cepat lainnya (widget,
tombol di notifikasi "Sedang bertugas") tetap tersedia.

### 1.9 Widget TIDAK mengirim SOS sendiri — sengaja

Widget dan tile **membuka aplikasi dengan aksi SOS**, bukan mengirim SOS
langsung dari widget. Alasannya: pengiriman butuh sesi login yang masih berlaku,
posisi GPS terkini, dan konfirmasi. Mengirim langsung dari widget akan membuat
SOS palsu dari dalam kantong sangat mudah terjadi.

Pada cold start, penekanan SOS disimpan di `MainActivity.sosTertunda` dan
diambil JavaScript segera setelah siap — tanpa itu SOS hilang justru pada
keadaan paling darurat.

### 1.10 Notifikasi push (FCM) BELUM dikonfigurasi

Keadaan sekarang: proyek belum memakai Firebase Cloud Messaging — tidak ada
`google-services.json` dan paket `@capacitor/push-notifications` belum dipasang.
Realtime berjalan lewat WebSocket + notifikasi lokal, yang **hanya bekerja
selama proses aplikasi masih hidup** (dijaga foreground service selama shift).

Artinya: di luar shift, bila aplikasi ditutup penuh dari menu aplikasi terbaru,
notifikasi SOS **tidak akan sampai** ke HP itu sampai aplikasi dibuka kembali.

Jalurnya sudah disiapkan di `src/lib/push.ts`: pendaftaran ulang token saat
aplikasi dibuka, saat login, dan berkala tiap 6 jam, plus endpoint server
`POST /api/devices/push-token`. Panel admin menampilkan "Push belum terdaftar"
apa adanya. Begitu Firebase ditambahkan, pendaftaran langsung berjalan tanpa
mengubah pemanggilnya.

**Perlu keputusan:** apakah FCM diaktifkan (butuh proyek Firebase + server key
disimpan di server, tidak pernah dikirim ke HP).

### 1.11 Battery level & BATTERY_STATS

`BATTERY_STATS` adalah izin level-signature yang tidak mungkin didapat aplikasi
biasa, jadi tidak dipakai. Level baterai pengirim SOS tetap bisa dibaca lewat
API baterai sistem tanpa izin khusus.

---

## 2. iOS — mengapa belum ada dan apa batasannya

Sesuai keputusan: **Android saja**, iOS cukup dijelaskan. Proyek ini juga belum
punya folder `ios/` (hanya `android/`), sehingga belum ada build iOS sama sekali.

Bila nanti dibuat, batasan iOS berikut **tidak bisa dihindari** dan mengubah
cara kerja beberapa bagian Modul 1:

### 2.1 Tidak ada foreground service

iOS tidak punya padanan foreground service Android. Aplikasi di latar belakang
hanya mendapat waktu eksekusi sangat terbatas. Notifikasi tetap "Sedang
bertugas" **tidak mungkin** dibuat seperti di Android.

Yang bisa dipakai sebagai pengganti:
- `allowsBackgroundLocationUpdates` + izin lokasi "Always" → lokasi tetap
  terkirim di latar belakang, tapi dikendalikan sistem (bukan interval tetap).
- Significant-location-change / region monitoring → membangunkan aplikasi saat
  petugas berpindah, bukan setiap beberapa detik.
- Indikator panah lokasi di status bar menggantikan notifikasi tetap.

Akibat praktis: **interval lokasi tidak bisa dijamin** di iOS. Pengaturan
`sesi.interval_lokasi_detik` akan menjadi target, bukan jaminan.

### 2.2 Tidak ada autostart & tidak bisa jalan setelah restart

Di iOS aplikasi tidak bisa menyalakan dirinya sendiri setelah HP di-restart.
Petugas harus membuka aplikasi sekali. Item "Mulai otomatis" di Pemeriksaan
Kesiapan HP tidak berlaku untuk iOS.

### 2.3 Tidak ada widget penekan aksi langsung dengan cara yang sama

Widget iOS (WidgetKit) hanya boleh menjalankan App Intent terbatas atau membuka
aplikasi lewat deep link. Pendekatan "widget membuka aplikasi dengan aksi SOS"
masih bisa dipakai, tapi tombol di notifikasi harus memakai Notification
Content Extension.

### 2.4 Tidak ada Quick Settings Tile

iOS Control Center tidak dapat ditambahi tombol oleh aplikasi pihak ketiga
(sampai iOS 18 Control Center widget — dan itu pun terbatas pada App Intent).

### 2.5 Keychain menggantikan Keystore

Penyimpanan token sudah memakai `@aparajita/capacitor-secure-storage`, yang di
iOS otomatis memakai Keychain. Ini bagian yang **tidak perlu diubah** bila iOS
ditambahkan.

### 2.6 Push WAJIB untuk SOS di iOS

Karena tidak ada foreground service, satu-satunya cara SOS sampai ke iPhone yang
aplikasinya tertutup adalah **APNs** (push), dengan payload prioritas tinggi
(`interruption-level: critical` butuh entitlement khusus dari Apple yang harus
diajukan dan disetujui).

---

## 3. Ringkasan: apa yang perlu dilakukan di HP petugas

Tidak ada kode yang bisa menggantikan langkah-langkah ini. Dipandu oleh
Pemeriksaan Kesiapan HP di Profil.

1. Izinkan notifikasi (Android 13+ menanyakan saat runtime).
2. Izin lokasi pilih **"Izinkan sepanjang waktu"**, bukan "Saat aplikasi
   digunakan".
3. Matikan optimasi baterai untuk Cakra Guard ("Tanpa batasan").
4. Nyalakan **Mulai otomatis / Autostart** — khususnya Xiaomi/Redmi/POCO,
   OPPO, vivo, realme, Infinix, TECNO.
5. **Kunci aplikasi** di menu aplikasi terbaru agar tidak tertutup saat HP
   membersihkan memori.
6. Pasang **widget SOS** dan/atau tombol SOS di Pengaturan Cepat dari panel
   "SOS Tanpa Buka Aplikasi".
