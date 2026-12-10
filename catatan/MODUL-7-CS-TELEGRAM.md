# Modul 7 — Customer Service (AI lalu 3 CS di Telegram)

## Cara memasang (urutannya penting)

1. **Buat bot**: chat `@BotFather` di Telegram → `/newbot` → simpan tokennya.
2. **Isi token**: Pengaturan → Customer Service → tempel token → *Simpan &
   Verifikasi*. Server memanggil `getMe` lebih dulu; token salah ditolak
   sebelum disimpan, jadi tidak ada "sudah disimpan tapi tidak jalan".
   Hanya **Super Admin** yang boleh langkah ini (ditegakkan server).
3. **Pasang webhook**: `POST /api/cs/telegram/webhook-setup` dengan
   `{ "baseUrl": "https://domain-anda" }`, atau set `PUBLIC_BASE_URL` di `.env`
   lalu panggil tanpa body. **Wajib HTTPS** — Telegram menolak HTTP.
4. **Tambah CS** (maksimal 3) → tekan *Buat Link Hubung* → kirim link ke CS.
5. **CS menekan START** satu kali di HP-nya. Status berubah menjadi
   "Terhubung ✅".
6. **Uji**: tombol *Kirim Notifikasi Tes*.
7. **Isi FAQ**. Semakin lengkap FAQ, semakin sedikit tiket yang sampai ke CS.
8. **API key AI** (opsional): simpan di `ANTHROPIC_API_KEY` pada `.env` server,
   atau per-PT di tabel `cs_secrets` (terenkripsi). Model default
   `claude-haiku-5-5`, dapat diubah di pengaturan `cs.ai_model`.

## Batasan Telegram yang tidak bisa diakali

1. **Bot tidak bisa mengirim pesan hanya dari nomor HP.** Telegram mewajibkan
   pengguna memulai percakapan lebih dulu; baru setelah itu bot menerima
   `chat_id`. Karena itu ada link `t.me/NamaBot?start=KODE`. Nomor HP yang
   diisi di panel **hanya catatan untuk admin**, tidak dipakai mengirim apa pun.
   Ini dijelaskan di panel supaya tidak dikira bug.

2. **CS yang memblokir bot tidak bisa dideteksi langsung.** Telegram menjawab
   "Forbidden: bot was blocked by the user" saat pengiriman. Galat itu dicatat
   di `cs_notifications.send_error`, jadi admin bisa melihat CS mana yang tidak
   terjangkau — tetapi hanya **setelah** ada tiket yang gagal dikirim, bukan
   sebelumnya.

3. **URL foto dari Telegram kedaluwarsa** dan memuat token bot di dalamnya.
   Karena itu server **menyalin** foto ke `uploads/` begitu webhook diterima
   (`server/cs-berkas.ts`), lalu hanya path lokal (`/uploads/cs_<waktu>_<acak>.jpg`)
   yang disimpan dan dikirim ke aplikasi. Yang tetap jadi batasan: foto yang
   dikirim CS **sebelum** pembaruan ini sudah tidak dapat diambil lagi.

4. **Satu bot per PT.** Dua PT tidak boleh memakai token yang sama: webhook
   dialamatkan per `companyId`, sehingga satu bot yang dipakai dua PT akan
   mengirim update hanya ke PT yang terakhir memasang webhook.

5. **Pesan Telegram maksimal 4096 karakter** dan `callback_data` maksimal 64
   byte. Ringkasan dipotong di 400 karakter dan pesan terakhir di 300 karakter;
   `callback_data` hanya memuat `ambil:<id>`.

## Keputusan keamanan yang diambil

- **Token bot & API key AI disimpan terenkripsi** (AES-256-GCM, kunci dari
  `SECRET_ENCRYPTION_KEY` atau `SESSION_SECRET`) di tabel `cs_secrets`, bukan
  di `app_settings` — karena nilai `app_settings` dikirim apa adanya ke panel
  admin. Yang dikirim ke klien hanya bentuk tersamar (`123456789:••••7890`).
  Catatan jujur: enkripsi ini melindungi **database yang bocor**, bukan server
  yang sudah dikuasai penyerang.

- **Webhook diverifikasi tiga lapis**: header
  `X-Telegram-Bot-Api-Secret-Token` (dibandingkan dengan `timingSafeEqual`,
  bukan `===`), `chat_id` harus milik CS terdaftar di PT itu, dan pembatas laju
  per `chat_id`. Webhook **selalu menjawab 200** walau ditolak — Telegram akan
  mengirim ulang terus-menerus bila mendapat status lain, yang justru
  memperparah serangan. Penolakan dicatat di log server.

- **Kode hubung sekali pakai**: setelah CS menekan START, `link_code` dihapus.
  Link yang pernah tersebar di grup chat tidak bisa dipakai orang lain mengaku
  sebagai CS.

- **Data sensitif tidak pernah ke Telegram.** `saringDataSensitif()` menyembunyikan
  NIK 16 digit, nomor rekening 9–18 digit, dan nominal rupiah — dijalankan dua
  kali (saat ringkasan dibuat dan saat notifikasi disusun), karena pesan
  Telegram tidak bisa ditarik kembali. Detail lengkap dibuka lewat tombol
  "Lihat Riwayat" yang mengarah ke dashboard dan **butuh login**.

- **AI tidak diberi akses database.** AI hanya menerima "berkas fakta" yang
  sudah disiapkan server untuk pengguna yang sedang bertanya (jadwal, absen,
  status slip — **tanpa nominal**). Jadi secara teknis AI tidak punya jalan
  membaca data rekan kerja, bahkan bila dipancing pengguna.

- **Pembatas laju per AKUN, bukan per IP.** Alasannya sama dengan pembatas PIN
  di Modul 1: di pos jaga seluruh satpam berbagi satu WiFi/NAT, sehingga
  pembatas per IP akan menghukum orang yang tidak bersalah. Disimpan di
  database (`cs_rate_limits`), bukan memori, agar tidak hilang setiap deploy.

- **Klaim tiket atomik** lewat satu `UPDATE ... WHERE status = 'antrean'`.
  Hanya pemanggil pertama melihat `changes === 1`. Tidak ada celah "baca lalu
  tulis" yang bisa dimasuki dua CS sekaligus. Diuji di `uji/cs-telegram.mts`.

- **Maksimal 3 CS diperiksa DI DALAM transaksi**, tepat sebelum INSERT.
  Memeriksanya di luar transaksi bisa dilewati bila dua admin menambah CS
  bersamaan.

## Sudah ditutup di putaran "sisa Modul 7"

1. **Foto dari CS disalin ke `uploads/`.** `server/cs-berkas.ts` →
   `simpanBerkasTelegram()`: mengunduh dengan batas waktu, menolak di atas 5 MB
   (diperiksa dua kali: `Content-Length` lalu ukuran sebenarnya), hanya
   jpg/png/webp, menulis nama acak, dan memastikan path hasil tidak keluar dari
   folder unggahan. Fungsi ini **tidak pernah melempar galat**: bila unduhan
   gagal, pesan teks CS tetap tersimpan dan CS diberi tahu lewat Telegram —
   kehilangan isi keluhan lebih merugikan daripada kehilangan foto.

2. **Pengguna bisa mengirim foto.** Tombol lampir di layar Bantuan mengunggah
   lewat `/api/uploads` lebih dulu, lalu mengirim path hasilnya. Server
   memeriksa ulang path itu dengan `lampiranSah()` dan hanya menerima
   `/uploads/<nama-aman>` yang **benar-benar ada di disk**. Ini menutup celah
   yang sempat saya buat sendiri: sebelumnya `lampiranUrl` dari HP disimpan apa
   adanya, sehingga bisa diisi alamat pelacak milik luar atau path `..` keluar
   folder.

3. **Kategori & prioritas tiket ditentukan server.** `klasifikasiTiket()` di
   `server/cs-ai.ts` memakai 9 kategori berbasis daftar kata kunci
   (darurat, gaji, kasbon, absensi, jadwal, patroli, akun, aplikasi, umum).
   **Bukan** AI, dengan tiga alasan: (a) nama kategori karangan AI akan merusak
   statistik "topik terbanyak" karena setiap tiket bisa dapat nama baru,
   (b) harus tetap bekerja saat API key tidak ada — justru saat itulah paling
   banyak tiket diteruskan, (c) hasilnya dapat diperiksa dan gratis.
   Prioritas hanya bisa **dinaikkan** (frustrasi / topik wajib manusia →
   `tinggi`), tidak pernah diturunkan, dan **tidak pernah** dibaca dari body
   permintaan HP.

4. **"Lihat Riwayat" membuka tiket yang ditunjuk.** Layar Bantuan membaca
   `?tiket=<id>`, memvalidasi bahwa nilainya bilangan bulat positif, lalu
   mengambil isinya dari `/api/cs/tiket/:id`. Tampilan riwayat **sengaja tanpa
   kotak kirim pesan** — CS yang membukanya sedang melihat tiket orang lain.
   Hak aksesnya diperiksa di server: tanpa izin `cs.view_all`, tiket milik
   orang lain dibalas 403 walaupun id-nya benar (diuji lewat HTTP, bukan hanya
   dibaca dari kode).

## Belum dikerjakan (jujur, bukan tersembunyi)

1. **Deteksi frustrasi memakai daftar frasa**, bukan analisis sentimen AI.
   Dipilih sengaja: hasilnya dapat diperiksa, dapat ditambah admin, dan tidak
   memakai kuota. Konsekuensinya, sindiran halus tidak terdeteksi.

2. **Klasifikasi kategori juga berbasis kata kunci**, jadi keluhan yang tidak
   memakai satu pun kata dari daftar masuk ke `umum`. Itu disengaja: lebih baik
   jujur "umum" daripada salah kategori. Daftar katanya ada di
   `KATEGORI_CS` dan perlu ditambah dari pengalaman nyata.

   Satu bentrokan kata sudah ditemukan lewat uji dan diperbaiki: frasa
   "keluar sendiri" ada di kategori `akun` (maksudnya terlogout) sekaligus
   `aplikasi` (maksudnya tertutup paksa). Karena `akun` diperiksa lebih dulu,
   "aplikasi keluar sendiri terus" salah masuk ke `akun`. Frasa di `akun`
   diubah menjadi "logout sendiri" / "keluar dari akun".

3. **Pengguna hanya bisa melampirkan satu foto per pesan.** Server dan multer
   sudah bisa menerima 4; batas satu ada di layar aplikasi, untuk menjaga kotak
   kirim tetap sederhana di layar 320px.

4. **Modul 6 (SOS ke petugas yang sedang bertugas) baru sampai skema
   database.** Tabel `sos_recipients` dan `sos_responders` sudah ada dan ikut
   dibuat `initDatabase()`, tetapi `broadcastToCompany` pada `/api/sos/trigger`
   **belum** diganti dengan penerima yang difilter sedang bertugas. Jadi SOS
   masih tersiar ke semua perangkat yang login di PT itu, termasuk satpam yang
   sudah absen pulang.

## Hasil uji

`npm run uji` → **689 lulus / 0 gagal**, dengan `uji/cs-telegram.mts`
menyumbang **183** pemeriksaan: enkripsi rahasia, penyaringan data sensitif,
aturan penerusan, pencarian FAQ, instruksi AI, jam operasional lintas tengah
malam & lintas zona (WIB/WIT), pembatas laju per akun, batas 3 CS, hak akses
token, isolasi multi-PT, penolakan webhook tanpa/dengan secret salah, klaim
atomik, larangan menghapus CS yang masih memegang tiket, klasifikasi 9 kategori
dengan kalimat apa adanya seperti yang ditulis satpam, penolakan 8 bentuk
lampiran berbahaya (alamat luar, `..`, path sistem, berkas tidak ada),
penolakan riwayat tiket orang lain lewat HTTP, dan pemeriksaan bahwa tidak ada
berkas sisi klien yang memanggil `api.telegram.org`/`api.anthropic.com`.

Tiga uji **gagal pada percobaan pertama** dan semuanya berguna: satu menemukan
bentrokan kata kunci yang nyata (butir 2 di atas), dua lainnya menemukan
kesalahan di uji saya sendiri — saya melarang `req.body?.prioritas` di seluruh
berkas padahal nilai itu sah dipakai di rute pengelolaan **petugas CS** (urutan
panggil, milik Super Admin), dan saya menuntut lampiran bernilai teks kosong
ditolak padahal teks kosong justru berarti "pesan tanpa foto".

Satu cacat lama juga ikut diperbaiki: tiga teks notifikasi Telegram menulis
`.` di dalam template literal, yang di JavaScript hanya menghasilkan `.`
tanpa escape — Telegram akan menolak pesan itu dengan galat 400 MarkdownV2.
Sekarang ditulis `\.`.
