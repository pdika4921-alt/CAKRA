# Pembaruan Aplikasi tanpa Share APK

Sejak APK **1.4.0 (vc50)**. APK ini masih harus dibagikan manual **satu kali terakhir**;
setelah itu semua pembaruan lewat VPS.

## A. Perubahan tampilan / logika (paling sering) — TANPA build APK

1. Commit & push seperti biasa.
2. Di VPS: `bash deploy/node/update.sh` (sudah menjalankan `npm run build:ota`).
3. Selesai. HP mengunduh berkas yang berubah saja saat aplikasi dibuka, lalu
   muncul kartu **"Tampilan baru siap → Muat ulang"**. Bila dilewati, otomatis
   dipakai saat aplikasi dibuka berikutnya.

Pengaman: bila tampilan baru gagal tampil (layar putih), pembukaan berikutnya
otomatis kembali ke versi sebelumnya dan versi itu tidak dipakai lagi.

## B. Perubahan native — perlu APK baru, tapi TANPA share manual

Native = file di `android/`, izin di AndroidManifest, plugin Java
(`PluginTugas`, `PluginIntegritas`, `PluginPembaruan`, …), atau menambah /
memperbarui plugin Capacitor di package.json.

1. Naikkan `versionCode`/`versionName` di `android/app/build.gradle`.
2. Naikkan `MIN_NATIVE_CODE` di `src/lib/app-version.ts` ke versionCode baru
   (agar HP lama tidak diberi tampilan yang memanggil fitur native baru).
3. `npm run apk:release`.
4. Login Super Admin → **Pengaturan → Pembaruan** → unggah
   `apk/cakra-guard-vX-vcY.apk` (versi terisi otomatis dari nama berkas) →
   **Unggah & terbitkan**. Centang *Wajib* bila HP tidak boleh menunda.
5. Deploy VPS seperti biasa (langkah A) supaya tampilan di VPS ikut baru.

HP melihat kartu **"Versi X tersedia → Update"**, mengunduh APK, lalu membuka
pemasang Android. Pertama kali, Android meminta izin *"Pasang dari sumber
ini"* untuk Cakra Guard (sekali saja).

Cek manual dari HP: **Profil → "Cek pembaruan"** (di samping nomor versi).

## Lokasi di VPS

- `dist-apk/` — bundel tampilan (dibuat ulang setiap deploy)
- `pembaruan/apk/` — APK yang diunggah + `info.json` (tidak masuk git; APK lama dihapus otomatis)
- Kode: `server/pembaruan.ts`, `android/.../PluginPembaruan.java`,
  `src/components/pembaruan/pembaruan-aplikasi.tsx`, `src/components/settings/panel-pembaruan.tsx`
