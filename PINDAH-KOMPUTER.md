# Pindah Komputer — Cakra Guard

Panduan ini dibuat supaya di komputer baru Anda **tinggal melanjutkan kerja, tanpa revisi kode**.

Semua yang dibutuhkan sudah ada di dalam folder `aplikasi-patroli` ini.

---

## Langkah singkat (3 langkah)

### 1. Salin seluruh folder ini

Salin folder `aplikasi-patroli` **apa adanya** ke komputer baru (flashdisk / hard disk eksternal).

> **Jangan lupa folder `_PENTING-JANGAN-HILANG`.**
> Isinya keystore + `.env` yang sengaja tidak masuk GitHub. Kalau hilang, APK rilis
> tidak bisa diperbarui lagi (lihat bagian "Kenapa keystore penting" di bawah).

Mau lebih hemat? Folder `node_modules`, `dist`, `android\build`, `android\app\build`,
dan `android\.gradle` boleh **tidak** disalin — semuanya dibuat ulang otomatis.
Itu memotong ukuran dari ~778 MB jadi ~140 MB.

### 2. Pasang 3 program di komputer baru

| Program | Kapan dibutuhkan | Unduh |
|---|---|---|
| **Node.js 22 LTS** atau lebih baru | Wajib — menjalankan aplikasi | https://nodejs.org |
| **JDK 21** (Temurin) | Hanya untuk build APK | https://adoptium.net/temurin/releases/?version=21 |
| **Android SDK** (Android Studio atau cmdline-tools) | Hanya untuk build APK | https://developer.android.com/studio |

Untuk Android SDK, komponen yang dipakai project ini:
`platform-tools`, `platforms;android-36`, `build-tools;36.0.0`.

### 3. Jalankan skrip setup

Buka PowerShell di folder project, lalu:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-komputer-baru.ps1
```

Skrip itu otomatis:
- memeriksa Node.js, JDK, dan Android SDK;
- memulihkan `.env`, `.env.android`, `keystore.properties`, dan `cakra-guard-release.jks`
  dari folder `_PENTING-JANGAN-HILANG`;
- **menulis ulang `android\local.properties`** sesuai lokasi SDK di komputer baru
  (ini penyebab utama kenapa dulu harus revisi manual);
- menjalankan `npm install`.

Selesai. Jalankan aplikasi:

```powershell
npm run dev
```

Lalu buka **http://localhost:3001** (bukan 3000).

---

## Membuat APK

```powershell
npm run apk:debug      # APK uji coba
npm run apk:release    # APK rilis bertanda tangan (untuk dibagikan)
```

Hasilnya ada di `android\app\build\outputs\apk\`.
Cek kesiapan tanda tangan dengan `npm run apk:check`.

---

## Kenapa keystore penting

`android\cakra-guard-release.jks` adalah kunci tanda tangan APK rilis. Android **menolak**
pembaruan aplikasi yang ditandatangani kunci berbeda.

Kalau berkas ini hilang, semua pengguna harus **menghapus aplikasi lalu memasang ulang
dari nol** — data di HP mereka ikut hilang. Jadi:

- Jangan pernah hapus folder `_PENTING-JANGAN-HILANG`.
- Simpan juga satu salinan di tempat lain (Google Drive pribadi / flashdisk khusus).
- **Jangan di-commit ke GitHub.** Sudah dikunci lewat `.gitignore`.

Di komputer ini, `.jks` hanya ada **satu-satunya** di folder project — sudah diperiksa, tidak
ada cadangan lain di drive C/D/E.

---

## Isi folder tambahan

| Folder | Isi |
|---|---|
| `_PENTING-JANGAN-HILANG\` | Keystore rilis, `.env`, `.env.android`, contoh `local.properties`. Rahasia — jangan di-commit. |
| `catatan\spesifikasi-asli\` | Catatan asli permintaan & revisi dari `00.Data`, supaya riwayat keputusan tidak hilang. |
| `contoh-keluaran\` | Contoh laporan PDF/Excel hasil aplikasi, sebagai acuan format. |
| `setup-komputer-baru.ps1` | Skrip setup otomatis di atas. |

---

## Kode juga ada di GitHub

Repositori: **https://github.com/pdika4921-alt/CAKRA**

Kalau folder ini rusak, kode bisa diambil ulang dengan:

```powershell
git clone https://github.com/pdika4921-alt/CAKRA.git
```

Tapi **keystore dan `.env` tidak ada di GitHub** (memang disengaja, supaya rahasia tidak
tersebar). Keduanya hanya dari `_PENTING-JANGAN-HILANG`.

### Pekerjaan yang belum di-commit

Saat panduan ini dibuat, ada perubahan yang **belum masuk GitHub**:

- `deploy/node/update.sh` (diubah)
- `scripts/generate-panduan-pdf.mjs` (diubah)
- `DESKRIPSI-PR.md` (baru)
- `Panduan-Penggunaan-Cakra-Guard-v1.1.pdf` (baru)

Karena itu, **salin folder ini apa adanya** — jangan andalkan GitHub saja.

---

## Kalau ada masalah

| Gejala | Penyebab & solusi |
|---|---|
| `npm run dev` error modul | Hapus `node_modules`, jalankan `npm install`. |
| Build APK: *SDK location not found* | Jalankan ulang `setup-komputer-baru.ps1`. |
| Build APK: *Unsupported class file major version* | JDK bukan versi 21. Set `JAVA_HOME` ke JDK 21. |
| Login selalu logout | `.env` hilang. Pulihkan dari `_PENTING-JANGAN-HILANG`. |
| APK: "Aplikasi tidak terpasang" | `keystore.properties`/`.jks` hilang → APK jadi unsigned. Pulihkan dari cadangan. |
| Data patroli hilang | Database ada di `data\patroli.db`. Pastikan folder `data\` ikut tersalin. |
