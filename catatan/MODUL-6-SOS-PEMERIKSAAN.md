# Modul 6 (SOS) — hasil pemeriksaan

Modul ini dikerjakan agen lain. Berkas ini mencatat hasil **pemeriksaan saya**:
apa yang sudah benar, empat cacat yang ditemukan beserta buktinya, dan apa
yang masih menjadi batasan.

Semua temuan di bawah **dibuktikan dengan uji yang dijalankan**, bukan hanya
dari membaca kode. Uji barunya ada di `uji/sos-penerima.mts` (55 pemeriksaan).

## Yang sudah benar

- **Penerima difilter dari absensi, bukan disiarkan ke seluruh PT.**
  `resolveSosRecipients()` hanya mengambil petugas yang `check_in_at IS NOT NULL
  AND check_out_at IS NULL`. Dibuktikan lewat uji nyata: satpam yang sudah absen
  pulang **tidak** muncul di `sos_recipients`.
- **Shift lintas tengah malam ikut terhitung** — filternya memakai
  `attendance_date IN (hari ini WIB, kemarin WIB)`, jadi satpam shift malam yang
  masuk jam 20:00 tetap menerima SOS pada jam 02:00.
- **Isi SOS dikirim lewat `broadcastToUsers`** (hanya penerima terpilih).
  `broadcastToCompany` hanya dipakai untuk ringkasan status dashboard, tidak
  memuat daftar penerima.
- **Ada jaring pengaman**: bila tidak ada satu pun petugas bertugas di lokasi
  itu, penerima dinaikkan ke komandan + admin PT. Jadi SOS tidak pernah
  "terkirim ke nol orang".
- **Setiap penerima dicatat beserta alasannya** (`bertugas`, `komandan`,
  `admin_pt`, `lokasi_lain`, `super_admin`) sehingga bisa diaudit setelah
  kejadian.
- **Waktu memakai waktu server zona Asia/Jakarta** (`jakartaDateIso()`), bukan
  jam HP. Nomor tiket SOS juga memakai tanggal WIB.
- **Pengirim tidak dikirimi SOS-nya sendiri**, dan pengirim boleh membatalkan
  (kasus salah tekan).

## Empat cacat yang ditemukan dan diperbaiki

### 1. Komandan & admin diblokir 403 saat menolong anggotanya (paling serius)

Lima tempat memeriksa izin dengan `(req.user as any)?.permissions?.["sos.respond"]`.
Field `permissions` **tidak pernah diisi** `requireAuth` — `AuthUser` di
`server/auth.ts` hanya memuat id, company_id, site_id, nik, full_name, email,
role. Jadi nilainya selalu `undefined` dan `canManage` selalu `false`.

Akibatnya: **komandan regu dan admin PT tidak bisa menutup, membatalkan, atau
mengunggah bukti SOS anggotanya** — padahal mereka memang punya izin
`sos.respond`. Tombolnya ada di dashboard, tetapi server menolak 403.

Bug ini tidak terlihat dari uji "petugas biasa ditolak" karena hasilnya
kebetulan benar (403) dengan alasan yang salah. Baru terlihat setelah saya
menguji **sisi positifnya**: "komandan BOLEH menutup" → dapat 403.

Perbaikan: fungsi `izinPengguna(req, izin)` yang memakai
`getEffectivePermissions(permissionCompanyId(req), role)` — sumber izin yang
sama dengan seluruh aplikasi, sehingga perubahan izin per PT oleh Super Admin
tetap berlaku.

### 2. Notifikasi Telegram SOS bocor antar-PT

`notifySosEscalationTelegram()` memakai satu `TELEGRAM_BOT_TOKEN` +
`SOS_TELEGRAM_CHAT_IDS` global dari `.env` untuk **semua PT**. SOS milik PT A
akan terkirim ke grup Telegram PT B lengkap dengan nama petugas dan koordinat
lokasinya — pelanggaran langsung aturan A2 "multi-PT terisolasi". Nomor chat
juga hanya bisa diubah dengan menyunting `.env` dan restart server, bukan dari
halaman Pengaturan.

Perbaikan: memakai ulang infrastruktur Modul 7 — token bot milik PT itu sendiri
(terenkripsi di `cs_secrets`) dan hanya dikirim ke petugas CS PT itu yang sudah
menghubungkan akun Telegram-nya. Teksnya dilewatkan `teksAman()` dan tidak
memuat NIK, rekening, atau nominal.

Catatan: karena token diambil dari `cs_secrets`, notifikasi Telegram SOS baru
aktif setelah Super Admin memasang token bot di **Pengaturan → Customer
Service**. Sebelum itu fungsinya diam saja — SOS di aplikasi tetap jalan normal.

### 3. Penerima tidak diberi tahu saat bukti foto/audio diunggah

`listSosRecipients()` memberi alias `r.user_id as id`, tetapi rute
`/api/sos/:id/evidence` membacanya sebagai `r.user_id` → `Number(undefined)` =
`NaN` → `broadcastToUsers` membuang semuanya lewat `Number.isFinite`. Jadi foto
bukti yang diunggah pengirim **tidak pernah sampai** ke layar penolong.

### 4. Pengaturan SOS tidak bisa diatur per lokasi

`sosSetting()` sudah memanggil `settings.num(key, companyId, siteId)` — niatnya
jelas per lokasi. Tetapi 9 key SOS di katalog tidak punya `perSite: true`,
dan resolver mengabaikan tingkat lokasi untuk key seperti itu. Jadi nilai per
lokasi tidak mungkin tersimpan dan diam-diam selalu jatuh ke nilai PT.

Aturan A2 meminta nilai dapat diatur per PT **dan** per lokasi (mis. jeda
eskalasi di pos terpencil wajar lebih singkat daripada pos di tengah kota).
`perSite: true` ditambahkan ke 9 key. `sos.sertakan_super_admin` sengaja
dibiarkan tingkat PT/global karena itu kewenangan lintas-lokasi.

## Masih menjadi batasan (belum dikerjakan)

1. **Tidak ada notifikasi push (FCM).** SOS sampai lewat WebSocket, jadi hanya
   terbaca oleh HP yang aplikasinya sedang terbuka atau masih tersambung. HP
   yang aplikasinya ditutup penuh **tidak berbunyi**. Ini batasan paling
   penting untuk modul darurat dan perlu keputusan Anda soal mengaktifkan FCM.

2. **Watchdog eskalasi berjalan di memori proses** (`setInterval` 15 detik).
   Bila server di-restart saat ada SOS aktif, hitungan jeda eskalasi mulai lagi
   dari `created_at` — ini benar — tetapi bila server mati total, tidak ada
   eskalasi sama sekali.

3. **`isUserOnDuty` dipanggil per komandan** (satu kueri per orang). Aman untuk
   jumlah komandan sekarang, tetapi perlu digabung ke satu kueri bila satu PT
   punya puluhan komandan.

4. **Belum diuji di HP sungguhan**: tekan-tahan 3 detik, mode diam, rekam audio,
   dan GPS berkala hanya diperiksa lewat kode dan API, bukan di perangkat.

## Hasil uji

`npm run uji` → **744 lulus / 0 gagal** (sebelum pemeriksaan ini: 689).
`uji/sos-penerima.mts` menyumbang **55** pemeriksaan.

Dua di antaranya gagal pada percobaan pertama dan keduanya menemukan cacat
nyata nomor 1 di atas — bukti bahwa menguji "yang seharusnya DITOLAK" saja
tidak cukup; yang "seharusnya BOLEH" juga wajib diuji.
