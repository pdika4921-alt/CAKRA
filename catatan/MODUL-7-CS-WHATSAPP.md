# Modul 7 (lanjutan) — CS dialihkan ke WhatsApp

Sejak **13 Desember 2026** jalur petugas CS memakai **WhatsApp**, bukan bot
Telegram. Nomor bawaannya **081319875065** (dipakai sebagai `6281319875065`).
Jalur Telegram **tidak dihapus**, hanya dimatikan — lihat "Kembali ke Telegram".

## Dua pengaturan yang mengendalikan ini

| Kunci | Bawaan | Arti |
| --- | --- | --- |
| `cs.saluran` | `whatsapp` | `whatsapp` = tiket dilanjutkan lewat tautan wa.me. `telegram` = dikirim bot seperti sebelumnya. Nilai lain dianggap `whatsapp`. |
| `cs.wa_nomor` | `081319875065` | Boleh ditulis `0813...`, `62813...`, atau `+62 813-...`; server menormalkan sendiri ke bentuk `62...`. |

Keduanya pengaturan bertingkat: **Global → per PT**. Jadi satu PT boleh memakai
nomor WhatsApp-nya sendiri, dan satu PT boleh tetap memakai Telegram sementara
PT lain sudah WhatsApp.

## Cara kerjanya

1. Pengguna chat dengan asisten AI seperti biasa (FAQ, jam operasional, batas
   pesan per jam — semuanya tidak berubah).
2. Saat tiket diteruskan ke manusia (ditekan tombol, AI menyerah, topik wajib
   manusia, atau terdeteksi frustrasi), server **tidak mengirim apa pun**.
   Server membuat **tautan WhatsApp** berisi: nomor tiket, prioritas, kategori,
   nama & peran pengguna, lokasi, alasan diteruskan, ringkasan masalah (400
   karakter), pesan terakhir (300 karakter), dan tautan riwayat yang wajib login
   bila `PUBLIC_BASE_URL` diisi.
3. Tautan itu dikirim ke aplikasi (`waLink`) pada tiga tempat: balasan
   `POST /api/cs/pesan`, `POST /api/cs/teruskan`, dan `GET /api/cs/percakapan`
   (supaya tombolnya tetap ada setelah layar dibuka ulang).
4. Pengguna menekan tombol hijau **"Lanjutkan ke WhatsApp CS"**. Di APK,
   Capacitor melepas tautan ke aplikasi WhatsApp; di browser, wa.me membuka
   WhatsApp Web.

Isi pesan WhatsApp melewati `saringDataSensitif()` **dua lapis**, sama seperti
jalur Telegram: NIK, nomor rekening, dan nominal gaji tidak pernah ikut. Alasan:
pesan WhatsApp juga tidak bisa ditarik kembali.

## Batasan yang harus diketahui (jangan dikira bug)

1. **Balasan CS terjadi di dalam WhatsApp.** Balasan itu **tidak** masuk kembali
   ke layar Bantuan, karena tidak ada webhook — ini tautan biasa, bukan
   WhatsApp Business API. Petugas yang ingin balasannya masuk ke riwayat tiket
   harus membalas dari halaman **CS** di dashboard (`/dashboard/cs`), yang tetap
   berfungsi seperti sebelumnya.
2. **Tidak ada tombol AMBIL dan tidak ada klaim otomatis.** Siapa yang menangani
   diisi dari dashboard CS.
3. **Tidak ada pengingat SLA otomatis.** `periksaSla()` sengaja tidak mengirim
   apa pun pada saluran WhatsApp (`sebarkanTiket` mengembalikan `tanpaCs: true`),
   karena server tidak punya cara mengirim pesan WhatsApp. Tiket yang belum
   dijawab tetap terlihat di antrean dashboard CS.
4. **Pengguna harus menekan tombolnya.** Tautan tidak dibuka otomatis: Android
   dan browser memblokir pembukaan aplikasi luar tanpa sentuhan pengguna.
5. **Nomor salah = tombol tidak muncul.** Bila `cs.wa_nomor` kosong atau tidak
   masuk akal (kurang dari 10 angka), server mengembalikan `waLink: null`,
   tiket tetap masuk antrean, dan pesan sistemnya berbunyi "Nomor WhatsApp CS
   belum diatur". Panel CS menandainya merah.

## Kembali ke Telegram

Semua kode, tabel (`cs_agents`, `cs_notifications`), endpoint webhook, dan
183 pemeriksaan uji Telegram tetap ada. Untuk memakainya lagi:

1. Pengaturan → ubah `cs.saluran` menjadi `telegram` (global atau per PT).
2. Panel Customer Service akan menampilkan kembali kartu **Bot Telegram** dan
   **Petugas CS** beserta link hubungnya.
3. Langkah pemasangan bot tidak berubah — ikuti `MODUL-7-CS-TELEGRAM.md`.

## Mengapa bukan WhatsApp Business API

API resmi Meta bisa membuat percakapan dua arah seperti Telegram, tetapi:
nomor yang dipakai harus **didaftarkan ke API** dan setelah itu tidak bisa lagi
dipakai di aplikasi WhatsApp biasa; perlu akun Meta Business terverifikasi,
token permanen, dan webhook HTTPS; serta di luar jendela 24 jam hanya boleh
mengirim **template yang disetujui** dan berbayar. Karena nomor 081319875065
adalah nomor WhatsApp biasa yang dipakai sehari-hari, jalur tautan wa.me yang
dipilih — tanpa biaya, tanpa onboarding, bisa langsung jalan.
