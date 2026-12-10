# Modul 9 — Slip Gaji (nilai fleksibel per PT)

Status: **fondasi + mesin hitung selesai & teruji**. Lapisan API/UI belum dikerjakan
(lihat "Yang belum" di bawah).

## 1. Akar masalah yang ditemukan

**a. Dua sistem payroll berjalan paralel.** Keduanya hidup di kode yang sama:

| | v1 | v2 |
|---|---|---|
| Tabel | `payroll_periods`, `payroll_slips` | `payroll_periode`, `payroll_detail`, `payroll_settings`, `master_gaji_karyawan` |
| Endpoint | `/api/payroll/*` | `/api/payroll/v2/*` |
| Mesin hitung | `server/payroll_calc.ts` | inline di `server/index.ts` |
| Dipakai UI? | `payroll.tsx` — **tidak dirutekan** | `payroll-v2.tsx` — ini yang aktif |

`src/App.tsx` merutekan `/dashboard/payroll` ke **v2**; `payroll.tsx` (v1) masih
di-`lazy`-import tapi tidak pernah dipakai. Jadi ada satu set tabel + satu mesin
hitung yang menganggur, dan dua sumber kebenaran untuk hal yang sama.

**b. `payroll_settings` tidak punya `company_id`** — satu baris dipakai SEMUA PT.
Mengubah hari kerja/tarif di satu PT ikut mengubah PT lain. Ini pelanggaran
"Multi-PT terisolasi" yang paling mahal akibatnya karena menyangkut uang.
Mesin hitung v2 juga membacanya dengan `ORDER BY id ASC LIMIT 1`, sehingga
baris mana yang terpakai bergantung urutan insert.

**c. Nilai ditulis langsung di kode (pelanggaran A2).** Di `server/payroll_calc.ts`:
`/ 173` (pembagi lembur), `* 1.75` (pengali lembur), `35000` (potongan telat
per hari), `/ 25` (pembagi potongan absen). Di mesin v2: `|| 25000` tarif lembur.

**d. Tiga pengaturan payroll ada di katalog tapi TIDAK PERNAH DIBACA** —
`payroll.hari_kerja_per_bulan`, `payroll.pembagi_lembur`,
`payroll.pembulatan_rupiah`. Admin mengubahnya, tersimpan, lalu tidak terjadi
apa-apa. Pola yang sama seperti Modul 8.

**e. Komponen gaji tidak dinamis.** Spesifikasi 9.2 menuntut master komponen
(CRUD, 8 metode hitung, berlaku per jabatan/lokasi, override per karyawan).
Yang ada hanya kolom tetap: `gaji_absen`, `nominal_lembur`,
`tunjangan_progresif`, `potongan_bpjs`, `potongan_kasbon`. Tidak mungkin
menghasilkan slip Bagian C dari struktur itu — tidak ada tempat untuk
tunjangan jabatan, parkir, uang makan, BPJS 3 jenis terpisah, atau PPh21.

**f. Toleransi terlambat tidak sesuai Bagian C** (ditemukan saat menguji, bukan
bagian dari Modul 9 — lihat bagian 4).

## 2. Berkas

**Baru:**
- `server/payroll-komponen.ts` — mesin hitung komponen gaji, murni (tanpa
  Express/DB) supaya bisa diuji langsung.
- `uji/slip-gaji.mts` — 51 uji, termasuk angka wajib Bagian C.
- `catatan/MODUL-9-SLIP-GAJI.md` — berkas ini.

**Diubah:**
- `server/db.ts` — kolom & tabel Modul 9 (rincian di bawah), `seedPayrollPt()`.
- `server/attendance-shift.ts` — perbaikan menit terlambat (bagian 4).
- `src/components/absensi/pilih-shift.tsx` — ikut perbaikan itu.
- `uji/shift-master.mts` — 4 assertion disesuaikan + 9 uji toleransi baru.

## 3. Migrasi database

**Tanpa tabel duplikat** — `companies`, `users`, `attendance_logs`,
`leave_requests`, `patrol_logs`, `cash_advances`, `app_settings` dipakai ulang.

Tabel baru (3): `payroll_komponen` (master komponen per PT),
`payroll_komponen_karyawan` (override per orang),
`payroll_slip_komponen` (rincian hasil hitung = snapshot setelah FINAL).

Kolom ditambahkan ke tabel yang sudah ada:
- `payroll_settings`: `company_id`, `cutoff_mulai_hari`, `cutoff_selesai_hari`,
  `pembagi_lembur`, `pembulatan_rupiah`, `pph21_mode`, `updated_at`, `updated_by_name`
- `companies`: `logo_url`, `city`, `hrd_name`, `hrd_signature_url`
- `users`: `join_date`
- `payroll_periode`: snapshot cut-off/pembagi/pembulatan/hari kerja + jejak finalisasi & terbit
- `payroll_detail`: 10 kolom rangkuman kehadiran, `jam_lembur_terbobot`,
  `persen_checkpoint`, `lokasi_tugas`, `total_pendapatan`, `total_potongan`, `catatan_koreksi`
- `master_gaji_karyawan`: `company_id`, `tunjangan_jabatan`, `tunjangan_parkir`, `uang_makan_per_hari`

**Migrasi data:** baris `payroll_settings` lama (tanpa `company_id`) dihibahkan
ke PT pertama agar nilai yang sudah dipakai HRD tidak hilang; duplikat per PT
dibuang supaya `LIMIT 1` tidak lagi memilih baris acak; tiap PT dapat 13
komponen default (9.2) lewat `INSERT OR IGNORE` — aman dijalankan berulang dan
tidak menimpa perubahan HRD.

**Satu bug lama ikut terbaiki:** `ensureColumn("payroll_periode","company_id")`
dipanggil **sebelum** `CREATE TABLE payroll_periode`. Di database yang sudah ada
tabelnya ini lolos, tapi di database baru `ALTER TABLE` gagal
(`no such table`) — saya buktikan di SQLite. Seluruh blok dipindah ke setelah
`CREATE TABLE`.

## 4. Hasil uji Bagian C

**TOTAL: 882 lulus / 0 gagal** (naik dari 822). `tsc --noEmit` bersih,
`npm run build` sukses.

**Slip gaji (Modul 9) — cocok PERSIS:**

| Komponen | Hasil |
|---|---|
| Gaji pokok | 5.600.000 |
| Tunjangan jabatan | 1.800.000 |
| Uang makan (26 hari) | 260.000 |
| Tunjangan parkir | 150.000 |
| Lembur 10,5 jam-terbobot × (5.600.000 ÷ 173) | 339.884 |
| **Total Pendapatan** | **8.149.884** ✓ |
| Absen 1 × 20.000 | 20.000 |
| Terlambat 8 × 1.950 | 15.600 |
| BPJS Kes 1% / JHT 2% / JP 1% | 56.000 / 112.000 / 56.000 |
| PPh21 (manual) | 25.000 |
| **Total Potongan** | **284.600** ✓ |
| **Gaji Bersih** | **7.865.284** ✓ |

Pembulatan ke rupiah terdekat **per komponen**, dan total adalah jumlah
komponen yang sudah dibulatkan — bukan pembulatan di akhir.

**Jadwal & tampilan (M4/M5):** Jan 2027=31, Apr 2027=30, Feb 2027=28,
Feb 2028=29, Des 2026 ada tgl 31, cut-off 21 Des–20 Jan=31 hari,
"September 2026"/"Desember 2026" utuh. Semua lulus.

**Dua bug ditemukan oleh uji, keduanya diperbaiki:**

1. **Bug di kode saya sendiri** — `Number(null)` bernilai **0**, bukan NaN.
   Jadi komponen INSENTIF_PATROLI yang ambangnya belum diisi lolos
   `persen >= 0` dan **terbayar penuh ke semua orang**. Sekarang ambang
   kosong berarti 0 + alasannya tertulis di slip.

2. **Toleransi terlambat tidak sesuai Bagian C** (kode lama, bukan Modul 9).
   Bagian C: shift 07:00 toleransi 10 menit, absen 07:25 → **terlambat 25
   menit**. Kode lama mencatat **15** karena toleransi ikut dikurangkan
   (`selisih - toleransi`). Dua konsep tercampur di satu field. Sekarang
   dipisah: `akanTerlambatMenit` menentukan APAKAH terlambat,
   `menitTerlambatDariMulai` adalah angka yang DICATAT. Absen 07:08 tetap
   tepat waktu, 07:25 tercatat 25 menit.

   Perbaikan ini mengubah perilaku yang sudah berjalan, jadi **4 assertion di
   `uji/shift-master.mts` yang mengunci rumus lama (25−5=20) ikut saya ubah ke
   25** — Bagian C yang jadi acuan. Layar "Pilih Shift" juga disamakan; sebelum
   ini petugas akan melihat "terlambat 15 menit" sementara laporan mencatat 25.

## 5. Batasan platform

Belum ada yang khusus Android/iOS di modul ini — mesin hitung berjalan di
server. Dua hal yang perlu diketahui saat lapisan UI dikerjakan:

- **Unduh PDF di Android**: slip memakai jalur `jspdf` yang sama dengan laporan
  patroli (sudah di versi 4.2.1). Di WebView, `doc.save()` mengunduh lewat
  Blob — sudah terbukti jalan untuk laporan, jadi risikonya rendah.
- **Rupiah & nama bulan** memakai `formatRibuan()`/`terbilang()` dari
  `src/lib/tanggal-id.ts` yang sudah teruji 40 uji, bukan
  `Intl.NumberFormat` bawaan HP — ini penting karena HP murah dengan
  locale tidak lengkap bisa memberi format berbeda.

## 6. Yang belum dikerjakan (lanjutan Modul 9)

Fondasi (skema + mesin hitung + uji angka wajib) sudah selesai. Yang belum:

- **Endpoint API**: CRUD master komponen, profil PT, generate DRAFT dari rekap
  (absensi M3 + izin + lembur + patroli M8), review/isi MANUAL, FINALISASI
  (snapshot), TERBITKAN (+ notifikasi).
- **Rekap otomatis**: mengisi 10 kolom kehadiran + `jam_lembur_terbobot`
  (pakai `shift_wage_multiplier`) + `persen_checkpoint` + `lokasi_tugas`.
- **Penyatuan v1 & v2**: hapus `payroll_periods`/`payroll_slips`,
  `server/payroll_calc.ts`, dan `src/pages/dashboard/payroll.tsx` setelah
  dipastikan tidak ada data v1 yang masih terpakai. **Belum saya hapus** karena
  perlu keputusan Anda (lihat bagian 7).
- **UI**: layar slip satpam + unduh PDF, panel pengaturan payroll per PT,
  layar proses penggajian (DRAFT → review → FINAL → TERBIT).
- **Hak akses 9.4**: satpam hanya slip terbit miliknya; Admin PT hanya PT-nya.
- **PPh21 OTOMATIS TER**: tabel TER/PTKP sudah ada (`tax_ter_configs`,
  `users.ptkp_status`); mode OTOMATIS belum disambungkan. Saat ini PPh21
  berjalan sebagai komponen MANUAL — dan inilah yang dipakai Bagian C.

## 7. Perlu keputusan Anda

1. **Data payroll v1 — hapus atau arsipkan?** Tabel `payroll_periods` dan
   `payroll_slips` tidak terjangkau UI mana pun, tapi saya **tidak** menghapusnya
   tanpa izin: kalau di VPS ada slip lama di sana, itu catatan gaji yang hilang
   permanen. Saya bisa cek isinya di VPS dulu kalau Anda mau.

2. **Potongan absen & terlambat: nominal tetap atau proporsional?**
   Bagian C memakai nominal tetap (1 × 20.000, 8 × 1.950), jadi default yang
   saya pasang `PER_KEJADIAN` dengan nilai **0** — artinya HRD harus mengisi
   tarifnya dulu. Kode lama memakai rumus proporsional
   (`gaji_pokok / 25`, `35.000`/hari). Kalau PT Anda sebenarnya memakai
   proporsional, saya tambah metode `PER_KEJADIAN_PERSEN`.

3. **Uang makan 260.000 itu per bulan atau 26 × 10.000?** Saya pasang
   `PER_HARI_HADIR` (10.000 × 26 hari = 260.000) karena itu yang masuk akal
   untuk satpam yang hadirnya bervariasi. Kalau nilainya tetap per bulan
   tanpa memandang kehadiran, metodenya harus `TETAP`.

4. **Masih berlaku dari modul sebelumnya:** aktifkan FCM untuk notifikasi SOS,
   dan **cadangkan `_PENTING-JANGAN-HILANG\` (keystore rilis) ke luar
   komputer ini**. Tanpa keystore itu APK tidak bisa diperbarui lagi selamanya.
