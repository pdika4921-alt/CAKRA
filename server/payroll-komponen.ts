/**
 * Modul 9 — mesin hitung komponen gaji.
 *
 * Dipisah dari server/index.ts supaya bisa diuji tanpa menyalakan Express.
 * Aturan yang dipegang modul ini:
 *
 *  - Tidak ada tarif yang ditulis di kode. Semua angka datang dari
 *    `payroll_komponen` (master per PT), `payroll_komponen_karyawan`
 *    (override per orang), atau `master_gaji_karyawan` (nilai dasar).
 *  - Pembulatan dilakukan PER KOMPONEN, bukan di total. Jadi
 *    total = jumlah komponen yang sudah dibulatkan.
 *  - Komponen MANUAL tidak pernah dihitung di sini; nilainya diisi HRD
 *    saat review dan dibaca dari baris slip yang sudah ada.
 */

/** Nilai dasar per karyawan dari `master_gaji_karyawan`. */
export interface DasarGaji {
  gaji_pokok: number;
  tunjangan_jabatan: number;
  tunjangan_parkir: number;
  uang_makan_per_hari: number;
  tarif_lembur_per_jam: number;
}

/** Rekap kehadiran satu karyawan untuk satu periode. */
export interface RekapKehadiran {
  hari_hadir: number;
  hari_tidak_hadir: number;
  hari_cuti: number;
  hari_izin: number;
  hari_sakit: number;
  kali_terlambat: number;
  kali_pulang_cepat: number;
  kali_lupa_absen: number;
  kali_izin_setengah_hari: number;
  kali_izin_tengah_jam: number;
  kali_shift_malam: number;
  jam_lembur_terbobot: number;
  persen_checkpoint: number;
}

/** Satu baris master komponen, sudah digabung dengan override karyawan. */
export interface Komponen {
  id: number | null;
  kode: string;
  nama: string;
  tipe: "PENDAPATAN" | "POTONGAN";
  metode: string;
  nilai: number;
  dasar: string | null;
  batas_upah: number | null;
  pemicu: string | null;
  ambang: number | null;
  urutan: number;
}

export interface AturanPeriode {
  /** Pembagi upah lembur per jam. Default 173 (ketentuan umum). */
  pembagi_lembur: number;
  /** Pembulatan tiap komponen, dalam rupiah. 1 = ke rupiah terdekat. */
  pembulatan_rupiah: number;
  /** Hari kerja standar sebulan, dipakai metode berbasis proporsi hari. */
  hari_kerja_standar: number;
}

export interface BarisSlip {
  kode: string;
  nama: string;
  tipe: "PENDAPATAN" | "POTONGAN";
  metode: string;
  urutan: number;
  /** Penjelasan singkat cara angka ini didapat, tampil di slip. */
  dasar_hitung: string | null;
  jumlah: number;
  diisi_manual: boolean;
}

/**
 * Membulatkan ke kelipatan `kelipatan` rupiah terdekat.
 * `kelipatan` <= 1 berarti ke rupiah terdekat.
 */
export function bulatkan(nilai: number, kelipatan: number): number {
  if (!Number.isFinite(nilai)) return 0;
  const k = Number.isFinite(kelipatan) && kelipatan > 1 ? Math.round(kelipatan) : 1;
  return Math.round(nilai / k) * k;
}

/**
 * Mengambil nilai dasar bernama `dasar` dari master gaji karyawan.
 * Nama yang tidak dikenal menghasilkan 0 — bukan error — supaya satu
 * komponen salah tulis tidak menggagalkan seluruh penggajian.
 */
function nilaiDasar(dasar: string | null, g: DasarGaji): number {
  switch (dasar) {
    case "gaji_pokok": return Number(g.gaji_pokok) || 0;
    case "tunjangan_jabatan": return Number(g.tunjangan_jabatan) || 0;
    case "tunjangan_parkir": return Number(g.tunjangan_parkir) || 0;
    case "uang_makan_per_hari": return Number(g.uang_makan_per_hari) || 0;
    case "tarif_lembur_per_jam": return Number(g.tarif_lembur_per_jam) || 0;
    default: return 0;
  }
}

/** Jumlah kejadian sesuai `pemicu`. Pemicu tak dikenal menghasilkan 0. */
function jumlahKejadian(pemicu: string | null, r: RekapKehadiran): number {
  switch (pemicu) {
    case "hadir": return Number(r.hari_hadir) || 0;
    case "tidak_hadir": return Number(r.hari_tidak_hadir) || 0;
    case "cuti": return Number(r.hari_cuti) || 0;
    case "izin": return Number(r.hari_izin) || 0;
    case "sakit": return Number(r.hari_sakit) || 0;
    case "terlambat": return Number(r.kali_terlambat) || 0;
    case "pulang_cepat": return Number(r.kali_pulang_cepat) || 0;
    case "lupa_absen": return Number(r.kali_lupa_absen) || 0;
    case "izin_setengah_hari": return Number(r.kali_izin_setengah_hari) || 0;
    case "izin_tengah_jam": return Number(r.kali_izin_tengah_jam) || 0;
    case "shift_malam": return Number(r.kali_shift_malam) || 0;
    default: return 0;
  }
}

/** Format angka ringkas untuk kolom "dasar hitung" di slip. */
function ringkas(n: number): string {
  const bulat = Math.round(n * 100) / 100;
  return bulat.toLocaleString("id-ID", { maximumFractionDigits: 2 });
}

/**
 * Menghitung satu komponen. Mengembalikan `null` bila komponen MANUAL
 * (nilainya bukan urusan mesin hitung).
 */
export function hitungKomponen(
  k: Komponen,
  g: DasarGaji,
  r: RekapKehadiran,
  a: AturanPeriode,
): BarisSlip | null {
  if (k.metode === "MANUAL") return null;

  let mentah = 0;
  let dasarHitung: string | null = null;

  switch (k.metode) {
    case "TETAP": {
      // `dasar` kosong artinya nominal langsung dari master komponen.
      mentah = k.dasar ? nilaiDasar(k.dasar, g) : Number(k.nilai) || 0;
      break;
    }
    case "PER_HARI_HADIR": {
      const per = k.dasar ? nilaiDasar(k.dasar, g) : Number(k.nilai) || 0;
      const hari = Number(r.hari_hadir) || 0;
      mentah = per * hari;
      dasarHitung = `${hari} hari x ${ringkas(per)}`;
      break;
    }
    case "PER_KEJADIAN":
    case "PER_SHIFT": {
      const per = k.dasar ? nilaiDasar(k.dasar, g) : Number(k.nilai) || 0;
      const n = jumlahKejadian(k.pemicu, r);
      mentah = per * n;
      dasarHitung = `${n} x ${ringkas(per)}`;
      break;
    }
    case "PERSENTASE": {
      let dasar = k.dasar ? nilaiDasar(k.dasar, g) : 0;
      if (k.batas_upah != null && Number(k.batas_upah) > 0) {
        dasar = Math.min(dasar, Number(k.batas_upah));
      }
      const persen = Number(k.nilai) || 0;
      mentah = (dasar * persen) / 100;
      dasarHitung = `${ringkas(persen)}% x ${ringkas(dasar)}`;
      break;
    }
    case "LEMBUR": {
      /* Upah lembur per jam = gaji pokok / pembagi. Pembagi dari pengaturan
         PT (default 173), BUKAN angka di kode. `nilai` adalah pengali. */
      const pembagi = Number(a.pembagi_lembur) > 0 ? Number(a.pembagi_lembur) : 173;
      const perJam = (Number(g.gaji_pokok) || 0) / pembagi;
      const pengali = Number(k.nilai) > 0 ? Number(k.nilai) : 1;
      const jam = Number(r.jam_lembur_terbobot) || 0;
      mentah = jam * perJam * pengali;
      dasarHitung =
        `${ringkas(jam)} jam-terbobot x (${ringkas(Number(g.gaji_pokok) || 0)} / ${pembagi})` +
        (pengali !== 1 ? ` x ${ringkas(pengali)}` : "");
      break;
    }
    case "INSENTIF_PATROLI": {
      /* Ambang WAJIB diisi. `Number(null)` bernilai 0 (bukan NaN), jadi tanpa
         pemeriksaan null di bawah ini komponen tanpa ambang akan lolos
         "persen >= 0" dan terbayar penuh ke semua orang. Admin yang lupa
         mengisi ambang lebih baik melihat 0 + alasannya di slip daripada
         diam-diam membayar insentif yang belum tentu layak. */
      const persen = Number(r.persen_checkpoint) || 0;
      const adaAmbang =
        k.ambang !== null && k.ambang !== undefined && Number.isFinite(Number(k.ambang));
      if (!adaAmbang) {
        mentah = 0;
        dasarHitung = `checkpoint ${ringkas(persen)}% (ambang belum diatur)`;
        break;
      }
      const ambang = Number(k.ambang);
      mentah = persen >= ambang ? Number(k.nilai) || 0 : 0;
      dasarHitung = `checkpoint ${ringkas(persen)}% (ambang ${ringkas(ambang)}%)`;
      break;
    }
    default:
      // Metode tak dikenal: tampilkan 0 dan tandai, jangan diam-diam hilang.
      mentah = 0;
      dasarHitung = `metode "${k.metode}" tidak dikenal`;
  }

  return {
    kode: k.kode,
    nama: k.nama,
    tipe: k.tipe,
    metode: k.metode,
    urutan: Number(k.urutan) || 0,
    dasar_hitung: dasarHitung,
    jumlah: bulatkan(mentah, a.pembulatan_rupiah),
    diisi_manual: false,
  };
}

export interface HasilSlip {
  baris: BarisSlip[];
  total_pendapatan: number;
  total_potongan: number;
  gaji_bersih: number;
}

/**
 * Menghitung seluruh komponen satu karyawan.
 *
 * `manual` memetakan kode komponen MANUAL ke nominal yang diisi HRD; kode
 * yang tidak ada di peta tampil 0 agar barisnya tetap terlihat di slip.
 */
export function hitungSlip(
  komponen: Komponen[],
  g: DasarGaji,
  r: RekapKehadiran,
  a: AturanPeriode,
  manual: Record<string, number> = {},
): HasilSlip {
  const baris: BarisSlip[] = [];

  for (const k of komponen) {
    if (k.metode === "MANUAL") {
      baris.push({
        kode: k.kode,
        nama: k.nama,
        tipe: k.tipe,
        metode: "MANUAL",
        urutan: Number(k.urutan) || 0,
        dasar_hitung: null,
        jumlah: bulatkan(Number(manual[k.kode]) || 0, a.pembulatan_rupiah),
        diisi_manual: true,
      });
      continue;
    }
    const hasil = hitungKomponen(k, g, r, a);
    if (hasil) baris.push(hasil);
  }

  baris.sort((x, y) => x.urutan - y.urutan || x.kode.localeCompare(y.kode));

  // Total = jumlah komponen yang SUDAH dibulatkan (aturan Bagian C).
  let total_pendapatan = 0;
  let total_potongan = 0;
  for (const b of baris) {
    if (b.tipe === "PENDAPATAN") total_pendapatan += b.jumlah;
    else total_potongan += b.jumlah;
  }

  return {
    baris,
    total_pendapatan,
    total_potongan,
    gaji_bersih: total_pendapatan - total_potongan,
  };
}
