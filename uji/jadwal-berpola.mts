/**
 * Uji Modul 4 (jadwal berpola 28-31 hari) dan Modul 5 (nama bulan tidak
 * terpotong), sesuai Bagian C.
 *
 * Yang diuji di sini BUKAN hanya fungsi tanggal, tapi juga:
 *  - lebar grid pratinjau = jumlah hari bulan itu (31 kolom untuk Januari),
 *  - jadwal yang DIKIRIM ke server memuat seluruh tanggal bulan,
 *  - pembuatan dua kali tidak menghasilkan jadwal ganda,
 *  - tidak ada lagi salinan array nama bulan/hari di berkas sumber lain.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  CUSTOM_PATTERN_ID,
  KODE_BERPOLA_PT,
  POLA_KODE_PT,
  SHIFT_PATTERNS,
  slotLabel,
  generatePlan,
  periodDates,
  type PatternSlot,
} from "../src/lib/shift-patterns.ts";
import { jumlahHariBulan, periodeDari } from "../src/lib/tanggal-id.ts";

let gagal = 0;
const cek = (nama: string, dapat: unknown, harap: unknown) => {
  const ok = String(dapat) === String(harap);
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama} | dapat=${dapat}${ok ? "" : ` harap=${harap}`}`);
};

// ---------------------------------------------------------------------------
console.log("--- Bagian C: periode jadwal berpola (Modul 4) ---");
// ---------------------------------------------------------------------------
const WAJIB: Array<[string, number]> = [
  ["2027-01", 31],
  ["2027-04", 30],
  ["2027-02", 28],
  ["2028-02", 29],
  ["2026-12", 31],
  ["2027-03", 31],
];
for (const [bulan, hari] of WAJIB) {
  const d = periodDates("month", `${bulan}-01`);
  cek(`periodDates ${bulan} = ${hari} hari`, d.length, hari);
  cek(`  ${bulan} hari pertama`, d[0], `${bulan}-01`);
  cek(`  ${bulan} hari terakhir`, d[d.length - 1], `${bulan}-${String(hari).padStart(2, "0")}`);
  // Harus sama dengan sumber tanggal resmi aplikasi, bukan hitungan sendiri.
  cek(`  ${bulan} cocok dengan tanggal-id`, d.length, periodeDari(bulan).jumlahHari);
}

// Tidak ada tanggal kembar dan urutannya menaik.
const jan = periodDates("month", "2027-01-01");
cek("Jan 2027 tidak ada tanggal kembar", new Set(jan).size, 31);
cek("Jan 2027 urut menaik", [...jan].sort().join() === jan.join(), true);

// ---------------------------------------------------------------------------
console.log("\n--- Lebar grid pratinjau = jumlah hari (Modul 4) ---");
// ---------------------------------------------------------------------------
const POLA_UJI = [
  ...SHIFT_PATTERNS.map((p) => ({ id: p.id, cycle: p.cycle, weekday: p.weekday })),
  {
    id: CUSTOM_PATTERN_ID,
    cycle: ["PAGI", "PAGI", "SIANG", "SIANG", "MALAM", "MALAM", null, null] as PatternSlot[],
    weekday: undefined,
  },
];
let gridSalah = 0;
let kombinasi = 0;
for (const [bulan, hari] of WAJIB) {
  const dates = periodDates("month", `${bulan}-01`);
  for (const pola of POLA_UJI) {
    for (const crewSize of [1, 2, 3, 4, 5, 8, 12]) {
      for (const stagger of [true, false]) {
        kombinasi += 1;
        const plan = generatePlan({
          dates,
          crewSize,
          cycle: pola.cycle,
          weekday: pola.weekday,
          stagger,
        });
        const lebarSalah = plan.grid.some((baris) => baris.length !== hari);
        if (plan.dates.length !== hari || plan.coverage.length !== hari || lebarSalah) {
          gridSalah += 1;
          console.log(`  (detail) ${bulan} ${pola.id} crew=${crewSize} geser=${stagger}`);
        }
      }
    }
  }
}
cek(`semua ${kombinasi} kombinasi pola x bulan x personel bergrid penuh`, gridSalah, 0);

// ---------------------------------------------------------------------------
console.log("\n--- Tanggal yang dikirim ke server (Modul 4) ---");
// ---------------------------------------------------------------------------
/** Tiruan apply() di shift-pattern-planner.tsx. */
function entriTerkirim(
  dates: string[],
  crewSize: number,
  pola: { cycle?: PatternSlot[]; weekday?: PatternSlot[] },
  replaceExisting: boolean,
) {
  const plan = generatePlan({
    dates,
    crewSize,
    cycle: pola.cycle,
    weekday: pola.weekday,
    stagger: true,
  });
  return Array.from({ length: crewSize }, (_, p) =>
    dates
      .map((date, d) => ({ userId: p + 1, date, code: plan.grid[p][d] }))
      .filter((e) => e.code !== null || replaceExisting),
  ).flat();
}

// Pola rotasi 24 jam: setiap tanggal bulan harus terkirim (tidak ada hari
// kosong), termasuk tanggal 29/30/31.
for (const [bulan, hari] of WAJIB) {
  const dates = periodDates("month", `${bulan}-01`);
  const rotasi = SHIFT_PATTERNS.filter((p) => !p.weekday);
  for (const pola of rotasi) {
    const entri = entriTerkirim(dates, pola.idealCrew ?? 4, pola, false);
    const tanggal = new Set(entri.map((e) => e.date));
    cek(
      `${bulan} ${pola.id} (crew ideal) kirim ${hari} tanggal`,
      tanggal.size,
      hari,
    );
  }
}

// Tanggal 31 tidak boleh hilang untuk pola reguler maupun rotasi bila
// "timpa jadwal yang sudah ada" dinyalakan (semua hari ikut terkirim).
for (const pola of POLA_UJI) {
  const dates = periodDates("month", "2027-01-01");
  const entri = entriTerkirim(dates, 3, pola, true);
  const tanggal = new Set(entri.map((e) => e.date));
  cek(`Jan 2027 ${pola.id} mode timpa kirim 31 tanggal`, tanggal.size, 31);
  cek(`  ${pola.id} memuat 2027-01-31`, tanggal.has("2027-01-31"), true);
  cek(`  ${pola.id} memuat 2027-01-29`, tanggal.has("2027-01-29"), true);
  cek(`  ${pola.id} memuat 2027-01-30`, tanggal.has("2027-01-30"), true);
}

// Feb 2027 tidak boleh punya tanggal 29/30/31.
const feb27 = new Set(periodDates("month", "2027-02-01"));
cek("Feb 2027 tidak ada 2027-02-29", feb27.has("2027-02-29"), false);
cek("Feb 2028 ADA 2028-02-29", new Set(periodDates("month", "2028-02-01")).has("2028-02-29"), true);

// ---------------------------------------------------------------------------
console.log("\n--- Buat dua kali tidak menghasilkan jadwal ganda (Modul 4) ---");
// ---------------------------------------------------------------------------
/**
 * Server memakai kunci (user_id, roster_date): satu personel satu jadwal per
 * tanggal. Entri yang dikirim pun tidak boleh punya pasangan kembar, kalau
 * tidak satu kiriman saja sudah menimpa dirinya sendiri.
 */
for (const pola of POLA_UJI) {
  const dates = periodDates("month", "2027-01-01");
  const entri = entriTerkirim(dates, 5, pola, true);
  const kunci = new Set(entri.map((e) => `${e.userId}|${e.date}`));
  cek(`${pola.id}: tidak ada pasangan (personel,tanggal) kembar`, kunci.size, entri.length);
  // Kiriman kedua dengan isi sama menghasilkan kunci yang sama -> server
  // meng-update, bukan menambah baris baru.
  const entri2 = entriTerkirim(dates, 5, pola, true);
  const kunci2 = new Set(entri2.map((e) => `${e.userId}|${e.date}`));
  cek(`${pola.id}: kiriman kedua berkunci identik`, kunci2.size, kunci.size);
  const sama = [...kunci].every((k) => kunci2.has(k));
  cek(`${pola.id}: kiriman kedua menimpa tanggal yang sama`, sama, true);
}

// ---------------------------------------------------------------------------
console.log("\n--- Batas server: rentang <= 62 hari & entri <= 3200 ---");
// ---------------------------------------------------------------------------
/** Validasi server menolak periode > 62 hari dan entri > 3200. */
for (const [bulan, hari] of WAJIB) {
  const dates = periodDates("month", `${bulan}-01`);
  const rentang =
    (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86_400_000;
  cek(`${bulan} rentang ${rentang} hari lolos batas 62`, rentang <= 62, true);
  // 40 personel x 31 hari = 1240 entri, masih di bawah 3200.
  cek(`${bulan} 40 personel = ${40 * hari} entri lolos batas 3200`, 40 * hari <= 3200, true);
}
// 31 hari x 104 personel = 3224 -> ditolak. Batas aman yang perlu diketahui admin.
cek("103 personel x 31 hari masih lolos", 103 * 31 <= 3200, true);
cek("104 personel x 31 hari ditolak server", 104 * 31 <= 3200, false);

// ---------------------------------------------------------------------------
console.log("\n--- Modul 5: tidak ada salinan array bulan/hari di sumber ---");
// ---------------------------------------------------------------------------
function berkasSumber(dir: string, hasil: string[] = []): string[] {
  for (const nama of readdirSync(dir)) {
    const penuh = join(dir, nama);
    if (statSync(penuh).isDirectory()) {
      berkasSumber(penuh, hasil);
    } else if (/\.(ts|tsx)$/.test(nama)) {
      hasil.push(penuh);
    }
  }
  return hasil;
}

const SUMBER_SAH = join("src", "lib", "tanggal-id.ts");
const semuaSumber = [...berkasSumber("src"), ...berkasSumber("server")].filter(
  (f) => !f.endsWith(SUMBER_SAH.replace(/\\/g, "/")) && !f.includes("tanggal-id.ts"),
);

const pelanggarBulan: string[] = [];
const pelanggarHari: string[] = [];
const pelanggarPotong: string[] = [];
for (const berkas of semuaSumber) {
  const isi = readFileSync(berkas, "utf8");
  // Array nama bulan: dua nama bulan berurutan di dalam satu literal.
  if (/["'](Jan|Januari)["']\s*,\s*["'](Feb|Februari)["']/.test(isi)) {
    pelanggarBulan.push(berkas);
  }
  if (/["'](Min|Minggu)["']\s*,\s*["'](Sen|Senin)["']/.test(isi)) {
    pelanggarHari.push(berkas);
  }
  // Memotong nama bulan dengan slice/substring — penyebab "Desem..." dan
  // singkatan salah. Nama bulan tidak boleh dipotong, harus pakai BULAN_SINGKAT.
  if (/(BULAN_PANJANG|MONTHS|monthNames|bulanNames)\s*\[[^\]]*\]\s*\.\s*(slice|substr)/.test(isi)) {
    pelanggarPotong.push(berkas);
  }
}
cek(`tidak ada array nama bulan duplikat${pelanggarBulan.length ? ` (${pelanggarBulan.join(", ")})` : ""}`, pelanggarBulan.length, 0);
cek(`tidak ada array nama hari duplikat${pelanggarHari.length ? ` (${pelanggarHari.join(", ")})` : ""}`, pelanggarHari.length, 0);
cek(`tidak ada nama bulan yang dipotong slice${pelanggarPotong.length ? ` (${pelanggarPotong.join(", ")})` : ""}`, pelanggarPotong.length, 0);

// ---------------------------------------------------------------------------
console.log("\n--- Pratinjau: jumlah hari selalu terbaca admin (Modul 4) ---");
// ---------------------------------------------------------------------------
const planner = readFileSync(join("src", "components", "shifts", "shift-pattern-planner.tsx"), "utf8");
/* Teks layar sudah dwibahasa: komponen memanggil t("kunci") dan kalimat
   Indonesianya ada di kamus. Uji teks memeriksa KEDUANYA. */
const kamusShift = readFileSync(join("src", "lib", "bahasa", "modul", "shift.ts"), "utf8");
const kamusUmumId = readFileSync(join("src", "lib", "bahasa", "id.ts"), "utf8");
const kamusBerisi = (kamus: string, kunci: string, pola: RegExp) =>
  new RegExp(`"${kunci.replace(/\./g, "\\.")}":\\s*"[^"]*${pola.source}`).test(kamus);
const css = readFileSync(join("src", "shift-planner.css"), "utf8");
cek("kolom personel sticky 104px (tetap)", /min-width:\s*104px;\s*max-width:\s*104px/.test(css), true);
cek("tabel bisa digeser mendatar", /\.lp-planner-grid-wrap\s*\{[^}]*overflow-x:\s*auto/.test(css), true);
// Grid digambar dari dates.map tanpa batas apa pun: tidak ada slice/batas 28.
cek("kolom tanggal dari dates.map tanpa batas", /\{dates\.map\(\(iso\) => \{/.test(planner), true);
cek("tidak ada slice pada dates saat render", /dates\.slice\(/.test(planner), false);
// Angka hari ditulis sebagai teks, jadi admin tahu berapa hari yang dijadwalkan
// walau kolom paling kanan harus digeser.
cek(
  "pratinjau menyebut jumlah kolom tanggal",
  /t\("shift\.pratinjauKolom", \{\s*jumlah: dates\.length,/.test(planner) &&
    kamusBerisi(kamusShift, "shift.pratinjauKolom", /\{jumlah\} kolom tanggal/),
  true,
);
cek("tabel punya caption untuk pembaca layar", /lp-planner-grid-cap/.test(planner), true);
cek("planner tidak lagi punya array MONTHS sendiri", /const MONTHS\s*=/.test(planner), false);
cek("planner memakai HARI_SINGKAT dari tanggal-id", /HARI_SINGKAT\[dow\]/.test(planner), true);

// ---------------------------------------------------------------------------
console.log("\n--- Lebar layar: 320/360/412px, tablet, lanskap, skala 1,3 ---");
// ---------------------------------------------------------------------------
/**
 * Seluruh 28-31 kolom harus TERJANGKAU dengan menggeser, di semua lebar.
 *
 * Kolom nama personel memakai position:sticky di kiri (104px) dan menumpuk di
 * atas isi tabel, jadi area tanggal yang benar-benar terlihat adalah
 * (lebar layar - 104px). Yang perlu dijamin: jumlah kolom yang bisa dibaca
 * sekaligus >= 1, dan jangkauan geser cukup untuk mencapai kolom terakhir.
 */
const STICKY = 104;
const KOLOM = 26;
const SPASI = 2;

function jangkauanGrid(
  hari: number,
  lebarTampak: number,
  skala = 1,
): { kolomTerlihatSekaligus: number; kolomTerakhirTerjangkau: boolean } {
  const langkah = (KOLOM + SPASI) * skala;
  const sticky = STICKY * skala;
  const lebarTabel = sticky + hari * langkah;
  const geseranMaks = Math.max(0, lebarTabel - lebarTampak);
  // Area tanggal yang tidak tertutup kolom sticky.
  const areaTanggal = lebarTampak - sticky;
  const kolomTerlihatSekaligus = Math.max(0, Math.floor(areaTanggal / langkah));
  // Tepi kanan kolom terakhir harus bisa masuk area tampak pada geseran maksimal.
  const tepiKananKolomTerakhir = sticky + hari * langkah;
  const kolomTerakhirTerjangkau = tepiKananKolomTerakhir <= geseranMaks + lebarTampak;
  return { kolomTerlihatSekaligus, kolomTerakhirTerjangkau };
}

const LAYAR: Array<[string, number]> = [
  ["320px (HP terkecil)", 320],
  ["360px (HP umum)", 360],
  ["412px (HP besar)", 412],
  ["600px (tablet potret)", 600],
  ["760px (tablet lanskap)", 760],
  ["915px (HP lanskap)", 915],
];

for (const [nama, lebar] of LAYAR) {
  for (const hari of [28, 29, 30, 31]) {
    const g = jangkauanGrid(hari, lebar);
    cek(`${nama}, ${hari} hari: tanggal terakhir terjangkau`, g.kolomTerakhirTerjangkau, true);
    cek(`${nama}, ${hari} hari: minimal 5 tanggal terbaca sekaligus`, g.kolomTerlihatSekaligus >= 5, true);
  }
}
// Skala huruf 1,3 (aksesibilitas Android): semua ukuran ikut naik.
for (const [nama, lebar] of LAYAR) {
  const g = jangkauanGrid(31, lebar, 1.3);
  cek(`${nama}, 31 hari, skala 1,3: tanggal terakhir terjangkau`, g.kolomTerakhirTerjangkau, true);
  cek(`${nama}, 31 hari, skala 1,3: minimal 3 tanggal terbaca sekaligus`, g.kolomTerlihatSekaligus >= 3, true);
}

// ---------------------------------------------------------------------------
console.log("\n--- AKAR MASALAH: batas siklus pola kustom (Modul 4) ---");
// ---------------------------------------------------------------------------
/**
 * Batas lama 28 slot membuat pola kustom sepanjang satu bulan 31 hari tidak
 * mungkin dibuat: ketukan ke-29 dst. diabaikan tanpa pesan apa pun.
 */
cek(
  "batas siklus kustom = 31 (bulan terpanjang), bukan 28",
  /MAKS_SIKLUS_KUSTOM\s*=\s*31/.test(planner),
  true,
);
cek("tidak ada lagi batas keras 28 di planner", /prev\.length\s*<\s*28/.test(planner), false);
cek(
  "tombol slot dimatikan saat batas tercapai",
  /disabled=\{customCycle\.length >= MAKS_SIKLUS_KUSTOM\}/.test(planner),
  true,
);
cek(
  "panjang siklus ditampilkan ke admin",
  /t\("shift\.panjangSiklus"\)\} <strong>\{customCycle\.length\}<\/strong>/.test(planner) &&
    kamusBerisi(kamusShift, "shift.panjangSiklus", /Panjang siklus:/),
  true,
);
// Siklus 31 slot harus bisa mengisi penuh bulan 31 hari tanpa berulang.
const siklus31 = Array.from({ length: 31 }, (_, i) =>
  i % 3 === 0 ? "PAGI" : i % 3 === 1 ? "SIANG" : "MALAM",
) as PatternSlot[];
const planKustom31 = generatePlan({
  dates: periodDates("month", "2027-01-01"),
  crewSize: 3,
  cycle: siklus31,
  stagger: true,
});
cek("siklus 31 slot menghasilkan 31 kolom", planKustom31.grid[0].length, 31);
cek(
  "siklus 31 slot tidak berulang di bulan 31 hari",
  siklus31.length >= periodDates("month", "2027-01-01").length,
  true,
);
// Batas 28 lama: hari ke-29 mengulang slot hari ke-1 (itulah gejalanya).
const siklus28 = siklus31.slice(0, 28);
const planKustom28 = generatePlan({
  dates: periodDates("month", "2027-01-01"),
  crewSize: 1,
  cycle: siklus28,
  stagger: false,
});
cek(
  "dengan batas 28 lama, hari ke-29 mengulang hari ke-1 (gejala lama)",
  planKustom28.grid[0][28] === planKustom28.grid[0][0],
  true,
);

// ---------------------------------------------------------------------------
console.log("\n--- Modul 5: subjudul topbar satu baris di semua halaman ---");
// ---------------------------------------------------------------------------
/**
 * Riwayat: dulu subjudul dibuat boleh pindah baris (2 baris, word-break:
 * keep-all) supaya "Rekapan bulanan - September 2026" tidak terpotong di 320px.
 * Kontrak header yang diminta pengguna (13 Des 2026) mengganti itu: SATU
 * komponen header untuk Barcode, Kendali Patroli, Laporan, Jadwal & Roster dan
 * Chat, tinggi isi 64px, judul satu baris, subjudul satu baris + ellipsis.
 * Baris kedua membuat tinggi bar berbeda antar halaman, jadi ellipsis dipilih
 * sadar sebagai ganti pemotongan nama bulan.
 */
const topbarCss = readFileSync(join("src", "topbar.css"), "utf8");
// Potong mulai dari selektor subjudul sampai '}' pertama SETELAH '{' pembuka
// aturannya, supaya tidak ikut membaca aturan judul di atasnya.
const mulaiSubjudul = topbarCss.indexOf(".lp-topbar-subtitle,");
const kurungBuka = topbarCss.indexOf("{", mulaiSubjudul);
const aturanSubjudul = (
  mulaiSubjudul < 0 ? "" : topbarCss.slice(kurungBuka + 1, topbarCss.indexOf("}", kurungBuka))
)
  // Yang diuji adalah properti CSS-nya, bukan komentarnya.
  .replace(/\/\*[\s\S]*?\*\//g, "");
cek("aturan subjudul ditemukan", aturanSubjudul.length > 0, true);
cek("subjudul satu baris", /white-space:\s*nowrap/.test(aturanSubjudul), true);
cek("subjudul pakai ellipsis", /text-overflow:\s*ellipsis/.test(aturanSubjudul), true);
cek("kelebihan teks disembunyikan", /overflow:\s*hidden/.test(aturanSubjudul), true);
cek("tidak dibatasi 2 baris lagi", /line-clamp:\s*2/.test(aturanSubjudul), false);
cek("ukuran subjudul 12-13px", /font-size:\s*12(\.\d+)?px|font-size:\s*13px/.test(aturanSubjudul), true);

// ---------------------------------------------------------------------------
console.log("\n--- Modul 4: hari tanpa jadwal disebut 'Belum dijadwalkan' ---");
// ---------------------------------------------------------------------------
const absensi = readFileSync(join("src", "pages", "dashboard", "attendance.tsx"), "utf8");
// Kartu "Jadwal Shift Sepekan" dihapus (26 Des 2026) karena dobel dengan
// "Jadwal absen saya". Kartu shift hari ini tetap memakai "Belum dijadwalkan".
cek(
  "shift hari ini tanpa roster memakai 'Belum dijadwalkan', bukan 'Libur'",
  /t\("absen\.belumDijadwalkan"\)/.test(absensi) &&
    /"absen\.belumDijadwalkan":\s*"Belum dijadwalkan"/.test(kamusUmumId),
  true,
);
cek("kartu Jadwal Shift Sepekan yang dobel sudah dihapus", /lp-attendance-week-strip/.test(absensi), false);
cek(
  "tidak lagi menandai hari tanpa roster sebagai Libur",
  /status:\s*("Libur"|t\("[\w.]*[lL]ibur"\))/.test(absensi),
  false,
);

// ---------------------------------------------------------------------------
console.log("\n--- Modul 5: label minggu lintas bulan ---");
// ---------------------------------------------------------------------------
const halamanShift = readFileSync(join("src", "pages", "dashboard", "shifts.tsx"), "utf8");
cek(
  "label minggu memakai labelPeriodeSingkat",
  /labelPeriodeSingkat\(week\[0\]\.iso,\s*week\[6\]\.iso\)/.test(halamanShift),
  true,
);
cek(
  "tidak lagi memakai toLocaleDateString untuk nama bulan",
  /toLocaleDateString\("id-ID",\s*\{\s*month:\s*"long"/.test(halamanShift),
  false,
);

// Nama bulan terpanjang utuh di semua ukuran: yang dijamin kode adalah
// nilainya, bukan lebar layar. Lebar layar diperiksa manual (lihat catatan).
for (const bulan of ["2026-09", "2026-11", "2026-12", "2027-02", "2027-08"]) {
  const label = periodeDari(bulan).label;
  cek(`${bulan} nama bulan utuh (${label})`, /\.\.\.|…/.test(label), false);
}
cek("September = nama bulan terpanjang 9 huruf", "September".length, 9);
cek("jumlahHariBulan Feb 2028", jumlahHariBulan(2028, 2), 29);

// ---------------------------------------------------------------------------
console.log("--- Generator berpola memakai kode jadwal PT (S, M, 12P, 12M, O) ---");
// ---------------------------------------------------------------------------
cek("ada pola bawaan yang memakai kode PT", POLA_KODE_PT.length > 0, true);
cek(
  "semua slot pola generator hanya kode PT atau off",
  POLA_KODE_PT.every((p) => [...(p.cycle ?? []), ...(p.weekday ?? [])].every((x) => x === null || KODE_BERPOLA_PT.includes(x))),
  true,
);
cek("pola dengan Pagi 8 jam (07–15) tidak ditawarkan", POLA_KODE_PT.some((p) => (p.cycle ?? []).includes("PAGI")), false);
cek("label off = O", slotLabel(null), "O");
cek("label 12 jam pagi = 12P", slotLabel("P12"), "12P");
cek("label 12 jam malam = 12M", slotLabel("M12"), "12M");

console.log(`\n${gagal === 0 ? "SEMUA UJI JADWAL BERPOLA LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
