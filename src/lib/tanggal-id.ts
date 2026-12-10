/**
 * Satu-satunya sumber format tanggal & bulan Indonesia + perhitungan rentang
 * periode. Dipakai ulang di jadwal shift, rekap absensi, laporan, slip gaji,
 * dan export PDF/Excel (Modul 4, 5, 9).
 *
 * Aturan:
 * - Semua perhitungan tanggal memakai UTC agar tidak tergeser zona waktu HP.
 *   Tanggal kalender (YYYY-MM-DD) diperlakukan sebagai tanggal polos.
 * - Nama bulan selalu Bahasa Indonesia, tidak pernah dipotong di tengah kata:
 *   bila ruang sempit, pakai bentuk singkat resmi (Des), bukan "Desem...".
 */

export const BULAN_PANJANG = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
] as const;

export const BULAN_SINGKAT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
] as const;

export const HARI_PANJANG = [
  "Minggu",
  "Senin",
  "Selasa",
  "Rabu",
  "Kamis",
  "Jumat",
  "Sabtu",
] as const;

export const HARI_SINGKAT = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"] as const;

const DAY_MS = 86_400_000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const BULAN_RE = /^\d{4}-\d{2}$/;

/** Mengubah YYYY-MM-DD menjadi epoch UTC. Melempar bila format salah. */
export function parseIsoDate(iso: string): number {
  if (!ISO_RE.test(iso)) throw new Error(`Tanggal "${iso}" harus format YYYY-MM-DD.`);
  const [y, m, d] = iso.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d);
  // Tolak tanggal yang tidak ada (31 Februari dsb).
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) {
    throw new Error(`Tanggal "${iso}" tidak ada di kalender.`);
  }
  return ms;
}

export function isoFromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function tambahHari(iso: string, hari: number): string {
  return isoFromUtc(parseIsoDate(iso) + hari * DAY_MS);
}

/** Jumlah hari sebenarnya dalam satu bulan, termasuk tahun kabisat. */
export function jumlahHariBulan(tahun: number, bulan1Based: number): number {
  return new Date(Date.UTC(tahun, bulan1Based, 0)).getUTCDate();
}

/** Indeks hari: 0 = Minggu ... 6 = Sabtu. */
export function hariKe(iso: string): number {
  return new Date(parseIsoDate(iso)).getUTCDay();
}

export function isMinggu(iso: string): boolean {
  return hariKe(iso) === 0;
}

/** Senin dari minggu yang memuat `iso`. */
export function seninDari(iso: string): string {
  const ms = parseIsoDate(iso);
  const dow = new Date(ms).getUTCDay();
  return isoFromUtc(ms - ((dow + 6) % 7) * DAY_MS);
}

// ---------------------------------------------------------------------------
// Format tampilan
// ---------------------------------------------------------------------------

/** "Desember 2026" */
export function labelBulanTahun(tahun: number, bulan1Based: number): string {
  return `${BULAN_PANJANG[bulan1Based - 1]} ${tahun}`;
}

/** "Des 2026" */
export function labelBulanTahunSingkat(tahun: number, bulan1Based: number): string {
  return `${BULAN_SINGKAT[bulan1Based - 1]} ${tahun}`;
}

/** Dari "2026-12" menjadi "Desember 2026". */
export function labelDariBulanIso(bulanIso: string, singkat = false): string {
  if (!BULAN_RE.test(bulanIso)) return bulanIso;
  const [y, m] = bulanIso.split("-").map(Number);
  return singkat ? labelBulanTahunSingkat(y, m) : labelBulanTahun(y, m);
}

/** "9 Desember 2026" */
export function labelTanggalPanjang(iso: string): string {
  const d = new Date(parseIsoDate(iso));
  return `${d.getUTCDate()} ${BULAN_PANJANG[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "9 Des 2026" */
export function labelTanggalSingkat(iso: string): string {
  const d = new Date(parseIsoDate(iso));
  return `${d.getUTCDate()} ${BULAN_SINGKAT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "Sen, 9 Des 2026" */
export function labelTanggalDenganHari(iso: string, hariPanjang = false): string {
  const d = new Date(parseIsoDate(iso));
  const hari = hariPanjang ? HARI_PANJANG[d.getUTCDay()] : HARI_SINGKAT[d.getUTCDay()];
  return `${hari}, ${d.getUTCDate()} ${BULAN_SINGKAT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * Header periode yang benar untuk kedua mode:
 * - BULAN_KALENDER -> "Desember 2026"
 * - CUT_OFF        -> "21 Des 2026 - 20 Jan 2027"
 */
export function labelPeriode(mulai: string, selesai: string): string {
  const a = new Date(parseIsoDate(mulai));
  const b = new Date(parseIsoDate(selesai));
  const samaBulan =
    a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth();
  // Satu bulan kalender penuh: tampilkan nama bulannya saja.
  if (
    samaBulan &&
    a.getUTCDate() === 1 &&
    b.getUTCDate() === jumlahHariBulan(b.getUTCFullYear(), b.getUTCMonth() + 1)
  ) {
    return labelBulanTahun(a.getUTCFullYear(), a.getUTCMonth() + 1);
  }
  return `${labelTanggalSingkat(mulai)} – ${labelTanggalSingkat(selesai)}`;
}

/**
 * Versi ringkas label periode untuk ruang sempit (chip, tab, kolom tabel).
 * Tidak pernah memotong kata: memakai singkatan bulan resmi.
 */
export function labelPeriodeSingkat(mulai: string, selesai: string): string {
  const a = new Date(parseIsoDate(mulai));
  const b = new Date(parseIsoDate(selesai));
  const samaBulan =
    a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth();
  if (
    samaBulan &&
    a.getUTCDate() === 1 &&
    b.getUTCDate() === jumlahHariBulan(b.getUTCFullYear(), b.getUTCMonth() + 1)
  ) {
    return labelBulanTahunSingkat(a.getUTCFullYear(), a.getUTCMonth() + 1);
  }
  const kiri = `${a.getUTCDate()} ${BULAN_SINGKAT[a.getUTCMonth()]}`;
  const kanan = `${b.getUTCDate()} ${BULAN_SINGKAT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  return `${kiri} – ${kanan}`;
}

// ---------------------------------------------------------------------------
// Rentang periode (satu helper, dipakai jadwal + rekap + laporan + slip gaji)
// ---------------------------------------------------------------------------

export type ModePeriode = "BULAN_KALENDER" | "CUT_OFF";

export interface Periode {
  /** Tanggal pertama (YYYY-MM-DD), inklusif. */
  mulai: string;
  /** Tanggal terakhir (YYYY-MM-DD), inklusif. */
  selesai: string;
  /** Semua tanggal dalam periode, berurutan. Panjangnya 28-31 untuk bulanan. */
  tanggal: string[];
  /** Jumlah hari sebenarnya. */
  jumlahHari: number;
  /** Header siap pakai, mis. "Desember 2026" / "21 Des 2026 - 20 Jan 2027". */
  label: string;
  labelSingkat: string;
  mode: ModePeriode;
}

/**
 * Rentang satu periode.
 *
 * @param bulanIso bulan acuan "YYYY-MM"
 * @param mode     BULAN_KALENDER atau CUT_OFF
 * @param cutoffMulai tanggal mulai cut-off (mis. 21). Hanya dipakai bila CUT_OFF.
 *
 * BULAN_KALENDER: tgl 1 s/d hari terakhir bulan itu (28/29/30/31 otomatis).
 * CUT_OFF: tgl `cutoffMulai` bulan itu s/d (cutoffMulai - 1) bulan berikutnya,
 *          melewati batas bulan maupun tahun dengan benar.
 */
export function periodeDari(
  bulanIso: string,
  mode: ModePeriode = "BULAN_KALENDER",
  cutoffMulai = 21,
): Periode {
  if (!BULAN_RE.test(bulanIso)) {
    throw new Error(`Bulan "${bulanIso}" harus format YYYY-MM.`);
  }
  const [tahun, bulan] = bulanIso.split("-").map(Number);
  if (bulan < 1 || bulan > 12) throw new Error(`Bulan "${bulanIso}" tidak valid.`);

  let mulai: string;
  let selesai: string;

  if (mode === "CUT_OFF") {
    const hariMulai = Math.min(Math.max(1, Math.trunc(cutoffMulai) || 1), 28);
    mulai = `${bulanIso}-${String(hariMulai).padStart(2, "0")}`;
    // Hari sebelum tanggal cut-off di bulan berikutnya.
    const bulanDepan = bulan === 12 ? 1 : bulan + 1;
    const tahunDepan = bulan === 12 ? tahun + 1 : tahun;
    const akhirIso = `${tahunDepan}-${String(bulanDepan).padStart(2, "0")}-${String(
      hariMulai,
    ).padStart(2, "0")}`;
    selesai = tambahHari(akhirIso, -1);
  } else {
    mulai = `${bulanIso}-01`;
    selesai = `${bulanIso}-${String(jumlahHariBulan(tahun, bulan)).padStart(2, "0")}`;
  }

  const tanggal = rentangTanggal(mulai, selesai);
  return {
    mulai,
    selesai,
    tanggal,
    jumlahHari: tanggal.length,
    label: labelPeriode(mulai, selesai),
    labelSingkat: labelPeriodeSingkat(mulai, selesai),
    mode,
  };
}

/** Semua tanggal dari `mulai` s/d `selesai`, inklusif di kedua ujung. */
export function rentangTanggal(mulai: string, selesai: string): string[] {
  const awal = parseIsoDate(mulai);
  const akhir = parseIsoDate(selesai);
  if (akhir < awal) {
    throw new Error("Tanggal selesai tidak boleh lebih awal dari tanggal mulai.");
  }
  // Batas wajar 400 hari untuk mencegah loop tak berujung dari input salah.
  const total = Math.round((akhir - awal) / DAY_MS);
  if (total > 400) throw new Error("Rentang periode melebihi 400 hari.");
  return Array.from({ length: total + 1 }, (_, i) => isoFromUtc(awal + i * DAY_MS));
}

/** Rentang satu minggu (Senin s/d Minggu) yang memuat `iso`. */
export function periodeMinggu(iso: string): Periode {
  const mulai = seninDari(iso);
  const selesai = tambahHari(mulai, 6);
  const tanggal = rentangTanggal(mulai, selesai);
  return {
    mulai,
    selesai,
    tanggal,
    jumlahHari: 7,
    label: labelPeriode(mulai, selesai),
    labelSingkat: labelPeriodeSingkat(mulai, selesai),
    mode: "BULAN_KALENDER",
  };
}

/**
 * Periode yang memuat tanggal tertentu, sesuai mode PT.
 * Untuk CUT_OFF, tanggal sebelum hari cut-off masuk ke periode bulan sebelumnya.
 */
export function periodeYangMemuat(
  iso: string,
  mode: ModePeriode = "BULAN_KALENDER",
  cutoffMulai = 21,
): Periode {
  const d = new Date(parseIsoDate(iso));
  let tahun = d.getUTCFullYear();
  let bulan = d.getUTCMonth() + 1;
  if (mode === "CUT_OFF" && d.getUTCDate() < Math.min(Math.max(1, cutoffMulai), 28)) {
    bulan -= 1;
    if (bulan === 0) {
      bulan = 12;
      tahun -= 1;
    }
  }
  return periodeDari(`${tahun}-${String(bulan).padStart(2, "0")}`, mode, cutoffMulai);
}

// ---------------------------------------------------------------------------
// Uang & terbilang
// ---------------------------------------------------------------------------

/** "8.149.884" (titik ribuan, tanpa "Rp"). */
export function formatRibuan(nilai: number): string {
  const n = Math.round(Number(nilai) || 0);
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(n);
}

/** "Rp 8.149.884" */
export function formatRupiahId(nilai: number): string {
  const n = Math.round(Number(nilai) || 0);
  return `${n < 0 ? "-" : ""}Rp ${formatRibuan(Math.abs(n))}`;
}

const SATUAN = [
  "",
  "satu",
  "dua",
  "tiga",
  "empat",
  "lima",
  "enam",
  "tujuh",
  "delapan",
  "sembilan",
  "sepuluh",
  "sebelas",
];

/** Terbilang Bahasa Indonesia untuk slip gaji. */
export function terbilang(nilai: number): string {
  const n = Math.round(Math.abs(Number(nilai) || 0));
  if (n === 0) return "nol rupiah";
  const kata = terbilangAngka(n).replace(/\s+/g, " ").trim();
  const prefix = Number(nilai) < 0 ? "minus " : "";
  return `${prefix}${kata} rupiah`;
}

function terbilangAngka(n: number): string {
  if (n < 12) return SATUAN[n];
  if (n < 20) return `${SATUAN[n - 10]} belas`;
  if (n < 100) {
    const sisa = n % 10;
    return `${SATUAN[Math.floor(n / 10)]} puluh${sisa ? ` ${SATUAN[sisa]}` : ""}`;
  }
  if (n < 200) return `seratus${n % 100 ? ` ${terbilangAngka(n % 100)}` : ""}`;
  if (n < 1_000) {
    const sisa = n % 100;
    return `${SATUAN[Math.floor(n / 100)]} ratus${sisa ? ` ${terbilangAngka(sisa)}` : ""}`;
  }
  if (n < 2_000) return `seribu${n % 1_000 ? ` ${terbilangAngka(n % 1_000)}` : ""}`;
  if (n < 1_000_000) {
    const sisa = n % 1_000;
    return `${terbilangAngka(Math.floor(n / 1_000))} ribu${sisa ? ` ${terbilangAngka(sisa)}` : ""}`;
  }
  if (n < 1_000_000_000) {
    const sisa = n % 1_000_000;
    return `${terbilangAngka(Math.floor(n / 1_000_000))} juta${
      sisa ? ` ${terbilangAngka(sisa)}` : ""
    }`;
  }
  if (n < 1_000_000_000_000) {
    const sisa = n % 1_000_000_000;
    return `${terbilangAngka(Math.floor(n / 1_000_000_000))} miliar${
      sisa ? ` ${terbilangAngka(sisa)}` : ""
    }`;
  }
  const sisa = n % 1_000_000_000_000;
  return `${terbilangAngka(Math.floor(n / 1_000_000_000_000))} triliun${
    sisa ? ` ${terbilangAngka(sisa)}` : ""
  }`;
}
