/**
 * Import jadwal shift dari Excel / PDF ("absen cakra").
 *
 * Format yang dibaca: satu baris per petugas — No, Nama, Jabatan, lalu satu
 * kolom per tanggal (1..31) berisi kode shift, kemudian kolom total jam yang
 * diabaikan. Bulan & tahun dibaca dari judul ("Desember 2026").
 *
 * Kode mengikuti keterangan pada jadwal Cakra dan dipetakan ke kode shift
 * yang sama dengan fitur Jadwal Berpola, supaya tidak ada dua shift berbeda
 * untuk jam yang sama:
 *   P   Pagi Reguler 08.00–16.00 → PREG
 *   S   Sore         15.00–23.00 → SIANG
 *   M   Malam        23.00–07.00 → MALAM
 *   12P Pagi 12 Jam  07.00–19.00 → P12
 *   12M Malam 12 Jam 19.00–07.00 → M12
 *   O   Off (libur)              → tidak dijadwalkan
 * Kode lain (DN, CT, dll.) dianggap tidak bertugas dan dilaporkan sebagai
 * peringatan di pratinjau.
 *
 * Berkas ini murni (tanpa React/DOM) agar bisa diuji di Node.
 */

export interface DefShiftCakra {
  kodeFile: string;
  code: string;
  name: string;
  start: string;
  end: string;
  hours: number;
}

export const SHIFT_CAKRA: DefShiftCakra[] = [
  { kodeFile: "P", code: "PREG", name: "P · Pagi Reguler (08.00–16.00)", start: "08:00", end: "16:00", hours: 8 },
  { kodeFile: "S", code: "SIANG", name: "S · Sore (15.00–23.00)", start: "15:00", end: "23:00", hours: 8 },
  { kodeFile: "M", code: "MALAM", name: "M · Malam (23.00–07.00)", start: "23:00", end: "07:00", hours: 8 },
  { kodeFile: "12P", code: "P12", name: "12P · Pagi 12 Jam (07.00–19.00)", start: "07:00", end: "19:00", hours: 12 },
  { kodeFile: "12M", code: "M12", name: "12M · Malam 12 Jam (19.00–07.00)", start: "19:00", end: "07:00", hours: 12 },
];

const KODE_LIBUR = new Set(["O", "OFF", "L", "LIBUR", "-"]);
const ALIAS: Record<string, string> = { P12: "12P", M12: "12M", PAGI: "P", SORE: "S", MALAM: "M" };

/** Kode di berkas → kode shift sistem; null = tidak bertugas. */
export function petakanKode(mentah: string): { code: string | null; dikenal: boolean; kodeFile: string } {
  let k = String(mentah || "").toUpperCase().replace(/\s+/g, "");
  if (!k || KODE_LIBUR.has(k)) return { code: null, dikenal: true, kodeFile: k || "O" };
  k = ALIAS[k] ?? k;
  const def = SHIFT_CAKRA.find((d) => d.kodeFile === k);
  return def ? { code: def.code, dikenal: true, kodeFile: k } : { code: null, dikenal: false, kodeFile: k };
}

/** Token yang tampak seperti kode shift (untuk mengenali baris data PDF). */
const POLA_KODE = /^(O|OFF|P|S|M|12P|12M|P12|M12|DN|CT|[A-Z]{1,3}\d?)$/;

const BULAN = [
  "januari", "februari", "maret", "april", "mei", "juni",
  "juli", "agustus", "september", "oktober", "november", "desember",
];

export function cariBulanTahun(teks: string): { bulan: number; tahun: number } | null {
  const m = new RegExp(`(${BULAN.join("|")})\\s+(\\d{4})`, "i").exec(teks);
  if (!m) return null;
  return { bulan: BULAN.indexOf(m[1].toLowerCase()) + 1, tahun: Number(m[2]) };
}

export function jumlahHari(tahun: number, bulan: number): number {
  return new Date(Date.UTC(tahun, bulan, 0)).getUTCDate();
}

export interface BarisJadwal {
  nama: string;
  jabatan: string;
  /** index 0 = tanggal 1. String kosong = sel kosong. */
  kode: string[];
}

export interface HasilBaca {
  bulan: number | null;
  tahun: number | null;
  jumlahHari: number;
  baris: BarisJadwal[];
}

/* ------------------------------------------------------------------ Excel */

/**
 * Membaca sheet yang sudah diubah ke array baris (XLSX.utils.sheet_to_json
 * dengan header: 1). Kolom tanggal dicari dari baris berisi angka 1,2,3,...
 */
export function bacaBarisExcel(rows: unknown[][]): HasilBaca {
  const teksSemua = rows.map((r) => r.map((c) => String(c ?? "")).join(" ")).join("\n");
  const bt = cariBulanTahun(teksSemua);

  // Baris tanggal: urutan 1..N (N >= 28) berurutan di kolom berdekatan.
  let barisTanggal = -1;
  let kolomHari: number[] = [];
  for (let i = 0; i < rows.length && barisTanggal < 0; i++) {
    const r = rows[i];
    for (let c = 0; c < r.length; c++) {
      if (Number(r[c]) !== 1 || String(r[c]).trim() !== "1") continue;
      const kol = [c];
      for (let d = 2, cc = c + 1; cc < r.length && d <= 31; cc++) {
        if (String(r[cc] ?? "").trim() === String(d)) {
          kol.push(cc);
          d++;
        } else break;
      }
      if (kol.length >= 28) {
        barisTanggal = i;
        kolomHari = kol;
        break;
      }
    }
  }
  if (barisTanggal < 0) throw new Error("Kolom tanggal (1, 2, 3, …) tidak ditemukan di berkas.");

  // Kolom Nama & Jabatan dari baris judul di atas baris tanggal.
  let kolNama = -1;
  let kolJabatan = -1;
  for (let i = 0; i <= barisTanggal; i++) {
    rows[i].forEach((c, idx) => {
      const t = String(c ?? "").trim().toLowerCase();
      if (t === "nama" && kolNama < 0) kolNama = idx;
      if (t === "jabatan" && kolJabatan < 0) kolJabatan = idx;
    });
  }
  if (kolNama < 0) kolNama = Math.max(0, kolomHari[0] - 2);

  const hari = bt ? jumlahHari(bt.tahun, bt.bulan) : kolomHari.length;
  const baris: BarisJadwal[] = [];
  for (let i = barisTanggal + 1; i < rows.length; i++) {
    const r = rows[i];
    const nama = String(r[kolNama] ?? "").trim();
    if (!nama || /^keterangan/i.test(nama)) continue;
    const kode = kolomHari.slice(0, hari).map((c) => String(r[c] ?? "").trim().toUpperCase());
    const terisi = kode.filter(Boolean).length;
    if (terisi < Math.min(5, hari / 3)) continue; // bukan baris jadwal
    baris.push({ nama, jabatan: kolJabatan >= 0 ? String(r[kolJabatan] ?? "").trim() : "", kode });
  }
  return { bulan: bt?.bulan ?? null, tahun: bt?.tahun ?? null, jumlahHari: hari, baris };
}

/* -------------------------------------------------------------------- PDF */

export interface TokenPdf {
  teks: string;
  /** Titik tengah horizontal & posisi vertikal (satuan PDF). */
  x: number;
  y: number;
  halaman: number;
}

/**
 * Membaca token teks PDF beserta posisinya. Kolom tanggal ditentukan dari
 * posisi angka 1..31 di baris judul, lalu setiap kode di baris petugas
 * dimasukkan ke kolom tanggal terdekat — jadi sel kosong tidak menggeser
 * tanggal berikutnya.
 */
export function bacaTokenPdf(token: TokenPdf[]): HasilBaca {
  const bt = cariBulanTahun(token.map((t) => t.teks).join(" "));

  // Kelompokkan per baris (y berdekatan, per halaman).
  const urut = [...token].sort((a, b) => a.halaman - b.halaman || b.y - a.y || a.x - b.x);
  const baris: TokenPdf[][] = [];
  for (const t of urut) {
    const akhir = baris[baris.length - 1];
    if (akhir && akhir[0].halaman === t.halaman && Math.abs(akhir[0].y - t.y) <= 3) akhir.push(t);
    else baris.push([t]);
  }
  baris.forEach((b) => b.sort((a, c) => a.x - c.x));

  // Baris tanggal.
  let idxTanggal = -1;
  let xHari: number[] = [];
  for (let i = 0; i < baris.length && idxTanggal < 0; i++) {
    const b = baris[i];
    for (let s = 0; s < b.length; s++) {
      if (b[s].teks.trim() !== "1") continue;
      const xs = [b[s].x];
      for (let d = 2, j = s + 1; j < b.length && d <= 31; j++) {
        if (b[j].teks.trim() === String(d)) {
          xs.push(b[j].x);
          d++;
        } else break;
      }
      if (xs.length >= 28) {
        idxTanggal = i;
        xHari = xs;
        break;
      }
    }
  }
  if (idxTanggal < 0) throw new Error("Kolom tanggal (1, 2, 3, …) tidak ditemukan di PDF.");

  // Kolom Jabatan (opsional) untuk memisahkan nama dan jabatan.
  let xJabatan: number | null = null;
  for (let i = 0; i <= idxTanggal; i++) {
    const j = baris[i].find((t) => t.teks.trim().toLowerCase() === "jabatan");
    if (j) xJabatan = j.x;
  }

  const lebarKolom = (xHari[xHari.length - 1] - xHari[0]) / Math.max(1, xHari.length - 1);
  const batasKiri = xHari[0] - lebarKolom * 0.6;
  const batasKanan = xHari[xHari.length - 1] + lebarKolom * 0.6;
  const hari = bt ? jumlahHari(bt.tahun, bt.bulan) : xHari.length;

  const hasil: BarisJadwal[] = [];
  for (let i = idxTanggal + 1; i < baris.length; i++) {
    const b = baris[i];
    const kode = Array.from({ length: hari }, () => "");
    const kiri: TokenPdf[] = [];
    let jumlahKode = 0;
    for (const t of b) {
      const teks = t.teks.trim();
      if (!teks) continue;
      if (t.x < batasKiri) {
        kiri.push(t);
        continue;
      }
      if (t.x > batasKanan) continue; // kolom total jam
      const k = teks.toUpperCase().replace(/\s+/g, "");
      if (!POLA_KODE.test(k)) continue;
      let terdekat = 0;
      for (let d = 1; d < xHari.length; d++) {
        if (Math.abs(xHari[d] - t.x) < Math.abs(xHari[terdekat] - t.x)) terdekat = d;
      }
      if (terdekat < hari) {
        kode[terdekat] = k;
        jumlahKode++;
      }
    }
    if (jumlahKode < Math.min(5, hari / 3)) continue;
    // Token kiri: nomor urut, nama, jabatan.
    const bagian = kiri.filter((t, idx) => !(idx === 0 && /^\d+\.?$/.test(t.teks.trim())));
    const namaTok = xJabatan == null ? bagian : bagian.filter((t) => t.x < xJabatan! - 8);
    const jabTok = xJabatan == null ? [] : bagian.filter((t) => t.x >= xJabatan! - 8);
    const nama = namaTok.map((t) => t.teks.trim()).join(" ").replace(/\s+/g, " ").trim();
    if (!nama) continue;
    hasil.push({ nama, jabatan: jabTok.map((t) => t.teks.trim()).join(" ").trim(), kode });
  }
  return { bulan: bt?.bulan ?? null, tahun: bt?.tahun ?? null, jumlahHari: hari, baris: hasil };
}

/* ---------------------------------------------------------- Cocokkan nama */

function normal(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Skor kemiripan nama 0..1 (sama persis, awalan, lalu irisan kata). */
export function skorNama(a: string, b: string): number {
  const x = normal(a);
  const y = normal(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.replace(/ /g, "") === y.replace(/ /g, "")) return 0.97;
  if (x.startsWith(y) || y.startsWith(x)) return 0.9;
  const kx = new Set(x.split(" "));
  const ky = new Set(y.split(" "));
  let sama = 0;
  for (const k of kx) if (ky.has(k)) sama++;
  return sama / Math.max(kx.size, ky.size);
}

export function cocokkanPersonel<T extends { id: number; full_name: string }>(
  nama: string,
  personel: T[],
): T | null {
  let terbaik: T | null = null;
  let skor = 0;
  for (const p of personel) {
    const s = skorNama(nama, p.full_name);
    if (s > skor) {
      skor = s;
      terbaik = p;
    }
  }
  return skor >= 0.5 ? terbaik : null;
}

/** "2026-12-05" untuk tanggal ke-d (1-based). */
export function tanggalIso(tahun: number, bulan: number, d: number): string {
  return `${tahun}-${String(bulan).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
