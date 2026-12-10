# Modul 8 — Checkpoint: perpindahan kamera & aturan scan

## 1. Akar masalah yang ditemukan

**Sepuluh pengaturan checkpoint ada di katalog tetapi TIDAK SATU PUN dibaca
kode.** Super Admin bisa mengubah "Kamera default layar scan", radius, jeda
scan ulang, wajib selfie, wajib foto area, wajib catatan, izinkan offline,
format barcode — menekan Simpan, nilainya tersimpan ke `app_settings`, dan
**tidak terjadi apa-apa**. Layar scan selalu membuka kamera belakang karena
`facingMode: "environment"` ditulis langsung di kode, dan tidak ada tombol
untuk berpindah kamera sama sekali.

Ini pelanggaran aturan A2 "tidak ada nilai yang ditulis langsung di kode" dalam
bentuk yang paling menyesatkan: pengaturannya **terlihat berfungsi** di panel
admin. Admin akan menyangka sudah mengatur, padahal tidak.

Saya buktikan dengan menyapu seluruh `server/` dan `src/`: setiap kunci
`checkpoint.*` hanya muncul di `server/settings.ts` (katalog) dan
`tiered-settings-panel.tsx` (daftar pilihan dropdown), tidak pernah dibaca.

## 2. Berkas yang berubah / ditambah

**Baru:**
- `src/checkpoint.css` — tombol balik kamera, cermin kamera depan, status kamera.
- `uji/checkpoint-kamera.mts` — 78 pemeriksaan.
- `catatan/MODUL-8-CHECKPOINT-KAMERA.md` (berkas ini).

**Diubah:**
- `server/index.ts` — `checkpointSetting()` (pembaca bertingkat lokasi→PT→global),
  `radiusCheckpoint()`, endpoint `GET /api/checkpoints/config`, dan penegakan
  aturan di `POST /api/patrols/sync` (jeda scan ulang, wajib foto/selfie/catatan,
  offline, radius).
- `src/pages/dashboard/patrols.tsx` — pemilihan & perpindahan kamera, pemindai
  banyak format, pesan penolakan server yang bisa ditindaklanjuti.
- `src/index.css` — impor `checkpoint.css`.

**Tidak ada migrasi database.** Semua memakai tabel yang sudah ada
(`checkpoints`, `patrol_logs`, `app_settings`) sesuai aturan A2 "pakai ulang
tabel yang sudah ada".

## 3. Keputusan yang diambil, beserta alasannya

**Urutan pemilihan kamera:** pilihan terakhir petugas di HP itu (localStorage)
→ pengaturan admin → kamera belakang. Pilihan petugas disimpan di HP, bukan di
server, karena ini preferensi **perangkat**: satu HP dipakai bergiliran dan
kamera depan bisa rusak pada unit tertentu. Yang wajib dari server adalah
apakah berpindah kamera **diizinkan** sama sekali.

**`facingMode: { exact: ... }` dicoba lebih dulu**, lalu tanpa `exact`, lalu
tanpa `facingMode` sama sekali. Sebagian HP mengabaikan `facingMode` tanpa
`exact` dan selalu memberi kamera depan; sebaliknya tablet tanpa kamera depan
akan menolak `exact`. Mundur bertahap lebih baik daripada layar scan yang gelap.

**Stream lama dihentikan sebelum kamera baru dibuka.** Tanpa ini banyak HP
menolak permintaan kedua dengan `NotReadableError` karena kamera masih dipegang
stream sebelumnya, dan lampu kameranya tetap menyala.

**Radius per checkpoint menang atas radius pengaturan lokasi.** Alasannya
nyata: satu pos bisa di basement parkir dengan GPS buruk sehingga butuh radius
lebih longgar daripada pos lain di lokasi yang sama. Radius pengaturan dipakai
untuk checkpoint baru dan checkpoint yang radiusnya disetel 0.

**Kewajiban foto/catatan ditegakkan di SERVER, bukan hanya disembunyikan
tombolnya.** Aplikasi versi lama atau permintaan buatan tangan tidak boleh bisa
melewatinya.

**Jeda scan ulang bukan sama dengan `idempotency_key`.** Kunci itu hanya
menangkap pengiriman ulang permintaan yang sama; jeda ini menangkap petugas
yang memindai QR yang sama dua kali agar laporannya terlihat penuh. Dihitung
dengan waktu **server** (`julianday`), bukan jam HP yang bisa diubah petugas.

## 4. Hasil uji

`npm run uji` → **822 lulus / 0 gagal** (sebelumnya 744).
`uji/checkpoint-kamera.mts` menyumbang **78** pemeriksaan: pengaturan terbaca
petugas tanpa izin admin, pengaturan bertingkat lokasi→PT, nilai rusak tidak
mematikan pemindai, wajib foto/catatan ditolak server, jeda scan ulang, scan
offline dimatikan admin, radius per pos vs pengaturan, QR tetap wajib, QR palsu
ditolak, isolasi multi-PT, petugas tidak boleh membuat checkpoint, dan 9 kunci
pengaturan benar-benar dibaca serta dapat diatur per lokasi.

`npx tsc --noEmit` bersih. `npm run build` ✓.
`gradlew compileDebugJavaWithJavac` exit 0. Izin `android.permission.CAMERA`
sudah ada di manifest.

**Empat uji gagal pada percobaan pertama, dan semuanya berguna:**

1. **Bug nyata di kode saya sendiri:** `Number(x) || 300` memperlakukan **0
   sebagai "tidak ada nilai"**. Untuk jeda scan ulang, 0 berarti "dimatikan
   admin" — nilai yang sah. Jadi mematikan jeda justru mengembalikannya ke 300
   detik dan petugas tetap diblokir memindai ulang. Diperbaiki dengan
   `Number.isFinite()`. Pola `|| fallback` yang sama masih dipakai di
   `sosSetting()` (Modul 6), tetapi di sana semua nilai minimalnya ≥ 1 sehingga
   belum menimbulkan masalah — saya catat, tidak saya ubah tanpa sebab.
2. **Asumsi skema saya salah:** saya menguji checkpoint "tanpa radius" dengan
   `radius_m = NULL`, padahal kolomnya `NOT NULL DEFAULT 35`. Uji disesuaikan
   memakai 0 sebagai penanda "ikuti pengaturan".
3. **Cacat di uji saya:** assertion mencocokkan `/api/settings/values` yang ada
   di dalam **komentar penjelasan saya sendiri**. Komentar dibuang lebih dulu
   sebelum diperiksa — kesalahan yang sama pernah terjadi di uji Modul 7.

## 5. Batasan platform

1. **Barcode satu dimensi (code_128, code_39, ean_13) tidak dijamin bisa
   dipindai.** `jsqr` — satu-satunya pustaka pemindai di project ini — **hanya
   bisa QR**. Format 1D dibaca memakai `BarcodeDetector` bawaan WebView, yang
   **tidak ada di semua perangkat**: di Android biasanya tersedia lewat Google
   Play Services, tetapi tidak ada di WebView lama atau HP tanpa Play Services.
   Pada perangkat seperti itu layar scan **mengatakannya terang-terangan**
   ("perangkat ini hanya dapat memindai QR") alih-alih gagal diam-diam.
   Bila barcode 1D benar-benar dibutuhkan di semua HP, perlu menambah pustaka
   seperti ZXing/`@zxing/library` — itu keputusan Anda karena menambah ukuran APK.

2. **QR selalu disertakan** meski admin mematikannya di pengaturan format.
   Seluruh checkpoint yang sudah dibuat memakai QR; mematikan `qr_code` tidak
   boleh membuat semua pos lama mendadak tidak bisa dipindai.

3. **Perpindahan kamera belum diuji di HP sungguhan.** Yang diuji di sini
   adalah logika pemilihan, penghentian stream, dan penegakan aturan di server.
   Perilaku kamera yang sebenarnya — termasuk apakah `exact` dihormati dan
   apakah daftar kamera terbaca — berbeda antar merek HP dan hanya bisa
   dipastikan di perangkat.

4. **Kamera butuh HTTPS di browser.** Di web, `getUserMedia` hanya berjalan di
   HTTPS atau `localhost`. Di APK tidak ada masalah ini.

5. **Pengaturan radius tidak mengubah checkpoint lama.** Checkpoint yang sudah
   punya `radius_m` sendiri tetap memakai angkanya. Untuk memberlakukan radius
   pengaturan ke pos lama, radiusnya harus disetel 0.

## 6. Perlu keputusan Anda

1. **Apakah barcode 1D (code_128/code_39/ean_13) benar-benar dipakai?** Bila
   ya, saya tambahkan pustaka ZXing agar jalan di semua HP. Bila hanya QR yang
   dipakai, tiga format itu sebaiknya dihapus dari pilihan pengaturan supaya
   admin tidak menyalakan sesuatu yang tidak jalan di sebagian HP.

2. **Default `checkpoint.wajib_foto_area`.** Sekarang defaultnya `false`
   (pabrik), tetapi kode lama **selalu** mewajibkan foto. Jadi setelah
   pembaruan ini, foto menjadi **tidak wajib** kecuali Anda menyalakannya.
   Saya biarkan apa adanya karena mengubah default = mengubah aturan kerja —
   tetapi tolong konfirmasi: foto area wajib atau opsional?

3. **Dua hal lama yang masih menunggu** (dari Modul 6 & 7): mengaktifkan FCM
   untuk notifikasi SOS, dan **pencadangan `_PENTING-JANGAN-HILANG\`**
   (keystore release + `.env` produksi) keluar dari drive F. Yang kedua harus
   Anda lakukan sendiri — tanpa keystore itu APK tidak bisa diperbarui lagi.
