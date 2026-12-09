Memperbaiki tiga masalah yang dilaporkan: foto bukti hilang dari PDF laporan,
APK gagal dipasang di HP Samsung, dan halaman login yang berat.

## 1. Foto bukti hilang saat generate PDF (`ea901b1`)

Foto dibaca dua cara: `<img>` pada pratinjau (tanpa header `Origin`) dan
`fetch()` saat membuat PDF (dengan `Origin`). Middleware CORS hanya memasang
header bila request punya `Origin` — termasuk `Vary: Origin` yang dipasang
*setelah* pengecekan itu — sementara foto dilayani dengan
`Cache-Control: public, max-age=604800`.

Akibatnya entri cache dari `<img>`, yang tidak membawa
`Access-Control-Allow-Origin`, ikut dipakai ulang oleh `fetch()` karena tidak
ada `Vary: Origin` yang memisahkannya. Browser memblokir respons itu,
`loadImage()` mengembalikan `null`, dan PDF hanya menulis "Foto tidak dapat
dimuat". Paling parah di APK karena origin WebView `http://localhost` selalu
berbeda host dengan backend.

**Verifikasi** — server sungguhan, mereplikasi urutan `<img>` lalu `fetch()`:

| Jalur | Kode lama | Setelah perbaikan |
|---|---|---|
| `/uploads` | GAGAL (`Vary` tidak ada) | LOLOS |
| `/api/uploads` | GAGAL (`Vary` tidak ada) | LOLOS |

Generate PDF nyata dengan jspdf: **3/3 foto tersemat** (3 objek JPEG
`/DCTDecode`).

## 2. APK gagal dipasang di Samsung (`3e79af5`)

APK di `apk/` ternyata hasil `assembleDebug`: kunci debug
(`CN=Android Debug`), `android:debuggable=true`, dan hanya skema v2. Samsung
(Knox/Auto Blocker), Xiaomi, Oppo dan Vivo menolaknya. HP Android 9+ dengan
pengamanan longgar masih menerimanya — itu sebabnya gejalanya tampak tidak
konsisten.

Penyebabnya `android/app/build.gradle` tidak punya `signingConfigs` sama
sekali, sehingga `assembleRelease` pun menghasilkan APK *unsigned*.

**Verifikasi** — APK rilis hasil build (20.53 MB):

- `apksigner` Google: `Verifies`, `CN=Cakra Guard, O=Cakra, C=ID`
- `zipalign -c 4`: `Verification successful`
- fingerprint SHA256 keystore cocok dengan sertifikat di APK
- 165 berkas web terkemas, `index.html` + `capacitor.config.json` ada

| | APK debug lama | APK rilis baru |
|---|---|---|
| Kunci | `CN=Android Debug` | `CN=Cakra Guard` |
| `debuggable` | `true` | tidak ada |
| Skema | v2 saja | v1+v2+v3 |

## 3. Halaman login 1.3 MB (`385d4bc`)

`face-scan.ts` meng-`import` face-api secara statis, menyeret ~1 MB ke chunk
login padahal hanya dipakai saat Face ID ditekan. Chunk login:
**1.321 kB -> 27 kB** (98% lebih ringan). Sekaligus memperbaiki peringatan
`__dirname` di `vite.config.ts`.

## Catatan untuk reviewer

`apksigner` melaporkan `v1 scheme: false` pada minSdk 24+ walau berkas v1 ada,
sebab v1 tidak *dipakai* pada rentang itu; dengan `--min-sdk-version 21` ia
terverifikasi `true`. Temuan ini membuat saya mengoreksi `check-apk.mjs`, yang
awalnya salah melaporkan v1 hilang — kini hanya dipermasalahkan bila
`minSdk < 24`.

## Setelah merge

1. Buat keystore rilis: lihat panduan di README (`npm run apk:release`).
2. **Cadangkan `.jks` + sandinya.** Jika hilang, pembaruan ditolak Android dan
   pengguna harus pasang ulang dari nol.
3. Pengguna APK debug lama **harus uninstall dulu** — Android menolak update
   dengan kunci berbeda (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`). Sekali saja.
4. Restart server backend agar header `Vary: Origin` aktif.

Belum diuji pasang langsung di HP Samsung — ketiga penyebab penolakan sudah
hilang, tapi konfirmasi di perangkat nyata masih diperlukan.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
