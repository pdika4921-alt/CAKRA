# Modul 4 & 5 — Batasan platform dan hal yang tidak bisa dijamin kode

Dokumen ini jujur menyebut apa yang SUDAH dijamin uji otomatis dan apa yang
masih harus diperiksa mata manusia di HP sungguhan.

## Sudah dijamin uji otomatis (`npm run uji` → `uji/jadwal-berpola.mts`)

- Jumlah hari per bulan: Jan 2027 = 31, Apr 2027 = 30, Feb 2027 = 28,
  Feb 2028 = 29 (kabisat), Des 2026 = 31 dan punya tanggal 31.
- Cut-off 21 Des 2026 – 20 Jan 2027 = 31 hari (`uji/tanggal-id.mts`).
- Lebar grid pratinjau = jumlah hari bulan itu, untuk **504 kombinasi**
  pola × bulan × jumlah personel × geser-rotasi.
- Jadwal yang dikirim ke server memuat seluruh tanggal bulan, termasuk
  tanggal 29, 30, dan 31.
- Membuat jadwal dua kali tidak menghasilkan baris ganda: setiap entri
  berkunci `(user_id, roster_date)`, dan kiriman kedua berkunci identik
  sehingga server meng-UPDATE, bukan menambah.
- Tidak ada lagi salinan array nama bulan/hari di berkas sumber mana pun —
  satu-satunya sumber adalah `src/lib/tanggal-id.ts`.
- Tidak ada nama bulan yang dipotong dengan `slice`/`substr`.
- Seluruh 28–31 kolom tanggal terjangkau dengan menggeser di lebar
  320 / 360 / 412 / 600 / 760 / 915 px, juga pada skala huruf 1,3.

## Batasan: yang TIDAK bisa dibuktikan tanpa HP/emulator

1. **Pengukuran piksel sesungguhnya.** Proyek ini tidak memakai Playwright
   atau Puppeteer, jadi uji di atas menghitung geometri grid secara
   aritmetis (lebar kolom 26px + jarak 2px + kolom nama sticky 104px), bukan
   mengukur hasil render Chrome/WebView. Angka itu akan berbeda bila tema
   mengubah `--lp-*`, bila pengguna memakai font sistem yang jauh lebih
   lebar, atau bila WebView menerapkan pembulatan subpiksel berbeda.
   **Perlu diperiksa manual:** buka "Buat Jadwal Berpola" → Bulanan →
   pilih Januari → geser tabel sampai ujung dan pastikan tanggal 31 terbaca.

2. **Skala huruf di atas 1,3.** Android mengizinkan sampai 2,0 pada beberapa
   peranti (dan "ukuran tampilan" terpisah dari "ukuran font"). Pada 2,0 satu
   kolom tanggal melebar sampai ~56px sehingga hanya ~4 kolom terbaca
   sekaligus di layar 360px. Tabelnya tetap benar dan tetap bisa digeser,
   tapi membaca satu bulan penuh menjadi tidak nyaman. Belum ada tampilan
   alternatif (mis. daftar per minggu) untuk kasus ini.

3. **Lanskap pada HP sangat pendek.** Di lanskap 360×640, tinggi tampak
   tinggal ~360px; bodi planner bisa digeser vertikal, tapi bila ada lebih
   dari ~8 personel, baris "Terisi" berada jauh di bawah. Ini mengganggu,
   bukan salah hitung.

4. **PDF & Excel.** Nama bulan di PDF/Excel kini memakai fungsi yang sama
   dengan di layar (`labelTanggalDenganHari`, `labelDariBulanIso`), jadi
   nilainya pasti utuh. Yang tidak bisa dijamin kode: lebar kolom di
   pembaca PDF pihak ketiga dan di Excel milik pengguna. Lebar kolom Excel
   dihitung dari teks terpanjang (`src/lib/report-excel.ts`), maksimal 60
   karakter; bila pengguna memperkecil kolom sendiri, Excel menampilkan
   `####`. Itu pengaturan di sisi pengguna, bukan data yang salah.
   Keterangan foto di PDF masih dibatasi 3 baris
   (`src/lib/report-pdf.ts`) — keterangan yang sangat panjang terpotong,
   tapi itu keterangan bebas, bukan nama bulan.

5. **`text-transform: capitalize` pada navigasi minggu.** Aturan CSS lama
   masih ada di `.lp-shift-weeknav`. Label sekarang sudah berkapital benar
   dari `tanggal-id.ts`, jadi aturan itu tidak mengubah apa pun — tapi bila
   nanti ada label yang sengaja huruf kecil, aturan ini akan menaikkannya.

## Akar masalah bug "jadwal hanya 28 hari" — catatan kejujuran

Saya **tidak** menemukan satu bug tunggal yang memotong jadwal menjadi tepat
28 hari, dan saya tidak ingin mengaku sudah memperbaiki sesuatu yang belum
terbukti. Yang terbukti dari pengujian:

- `periodDates` BENAR untuk semua bulan (31/30/28/29). Bukan ini penyebabnya.
- `generatePlan` BENAR: lebar grid selalu sama dengan jumlah hari.
- Entri yang dikirim ke server BENAR: seluruh tanggal bulan ikut terkirim.
- Hipotesis pertama saya (filter hari libur nasional) **salah** — sudah diuji.
- Hipotesis kedua saya (kolom sticky menutupi tanggal akhir secara permanen)
  juga **salah** — hitungan geometri membuktikan kolom itu tetap terjangkau
  dengan menggeser. Penyangga yang sempat saya tambahkan sudah dicabut
  kembali karena jadi kode mati.

Satu-satunya batas keras 28 yang benar-benar ada di jalur ini:
**panjang siklus pola kustom dibatasi 28 slot**
(`src/components/shifts/shift-pattern-planner.tsx`). Ketukan ke-29 sampai
ke-31 tidak melakukan apa pun DAN tidak memberi pesan, sehingga pola untuk
bulan 31 hari mustahil dibuat dan siklusnya berulang dari hari ke-29. Bila
bug yang dilihat pengguna muncul saat memakai **Pola Kustom**, inilah
penyebabnya, dan sudah diperbaiki (batas 31, tombol dimatikan saat penuh,
panjang siklus ditampilkan).

Bila bug muncul pada **pola bawaan** (bukan kustom), penyebabnya belum
ditemukan dan **masih perlu bukti dari sisi pengguna**: tangkapan layar
jadwal yang salah, atau `git log --oneline -3` dari VPS untuk memastikan
versi kode yang berjalan di sana sama dengan yang di sini. Catatan tambahan:
di komputer ini ada **dua server Cakra Guard lama yang masih hidup**
(PID 13580 port 3990 dan PID 15140 port 4310, build 2026-12-02). Bila
aplikasi HP menunjuk ke salah satunya, yang terlihat adalah kode lama.
