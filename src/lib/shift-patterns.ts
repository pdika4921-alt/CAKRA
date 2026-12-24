/**
 * Pola jadwal shift satpam + generator roster mingguan/bulanan.
 *
 * Rotasi dihitung dari tanggal jangkar tetap (ROTATION_EPOCH), jadi jadwal
 * bulan berikutnya otomatis menyambung dengan bulan sebelumnya selama urutan
 * personel sama. Tiap personel digeser (offset) merata di dalam siklus agar
 * setiap shift terisi setiap hari.
 */

export type ShiftCode = "PAGI" | "SIANG" | "MALAM" | "P12" | "M12" | "REG";
/** null = libur */
export type PatternSlot = ShiftCode | null;

export interface ShiftDef {
  code: ShiftCode;
  name: string;
  short: string;
  start: string;
  end: string;
  hours: number;
}

export const SHIFT_DEFS: Record<ShiftCode, ShiftDef> = {
  PAGI: { code: "PAGI", name: "Shift Pagi", short: "P", start: "07:00", end: "15:00", hours: 8 },
  // Empat kode di bawah = kode jadwal PT (sama dengan keterangan PDF Cakra).
  SIANG: { code: "SIANG", name: "S · Sore (15.00–23.00)", short: "S", start: "15:00", end: "23:00", hours: 8 },
  MALAM: { code: "MALAM", name: "M · Malam (23.00–07.00)", short: "M", start: "23:00", end: "07:00", hours: 8 },
  P12: { code: "P12", name: "12P · Pagi 12 Jam (07.00–19.00)", short: "12P", start: "07:00", end: "19:00", hours: 12 },
  M12: { code: "M12", name: "12M · Malam 12 Jam (19.00–07.00)", short: "12M", start: "19:00", end: "07:00", hours: 12 },
  REG: { code: "REG", name: "Reguler (Non-Shift)", short: "R", start: "08:00", end: "17:00", hours: 8 },
};

/**
 * Kode jadwal PT yang dipakai "Buat jadwal berpola": S, M, 12P, 12M (+ O = off).
 * Harus sama dengan KODE_PILIH_BERPOLA di server/attendance-shift.ts, karena
 * pilihan shift di absen karyawan memakai kode yang sama.
 */
export const KODE_BERPOLA_PT: ShiftCode[] = ["SIANG", "MALAM", "P12", "M12"];

export interface ShiftPattern {
  id: string;
  name: string;
  tagline: string;
  description: string;
  /** Siklus berulang (untuk pola rotasi). */
  cycle?: PatternSlot[];
  /** Pola per hari kalender, index 0 = Minggu ... 6 = Sabtu (untuk reguler). */
  weekday?: PatternSlot[];
  /** Jumlah personel ideal per pos agar semua shift terisi tiap hari. */
  idealCrew: number;
  recommended?: string;
}

const P = "PAGI" as const;
const S = "SIANG" as const;
const M = "MALAM" as const;
const L = null;

export const SHIFT_PATTERNS: ShiftPattern[] = [
  {
    id: "8j-ppssmmll",
    name: "3 Shift 8 Jam · Rotasi 2-2-2-2",
    tagline: "P P S S M M L L",
    description:
      "2 hari pagi, 2 siang, 2 malam, lalu 2 libur. Paling seimbang untuk pos jaga 24 jam dan paling mendekati batas 40 jam/minggu.",
    cycle: [P, P, S, S, M, M, L, L],
    idealCrew: 4,
    recommended: "Rekomendasi pos 24 jam",
  },
  {
    id: "12j-ppmmll",
    name: "2 Shift 12 Jam · Pola 2-2-2",
    tagline: "12P 12P 12M 12M O O",
    description:
      "2 hari pagi 12 jam, 2 malam 12 jam, 2 libur. Cocok bila personel terbatas: 3 orang sudah menutup 24 jam.",
    cycle: ["P12", "P12", "M12", "M12", L, L],
    idealCrew: 3,
    recommended: "Hemat personel",
  },
  {
    id: "12j-221",
    name: "2 Shift 12 Jam · Pola 2-2-1",
    tagline: "12P 12P 12M 12M O",
    description:
      "2 pagi, 2 malam, 1 libur (12 jam). Jam kerja tinggi, wajib dihitung lembur. Pakai untuk pos yang butuh 2 orang per shift.",
    cycle: ["P12", "P12", "M12", "M12", L],
    idealCrew: 5,
  },
  {
    id: "8j-mingguan",
    name: "3 Shift 8 Jam · Ganti Mingguan",
    tagline: "6P L · 6S L · 6M L",
    description:
      "Seminggu pagi, seminggu siang, seminggu malam; libur 1 hari tiap minggu. Mudah diingat petugas.",
    cycle: [P, P, P, P, P, P, L, S, S, S, S, S, S, L, M, M, M, M, M, M, L],
    idealCrew: 4,
  },
  {
    id: "reg-5-2",
    name: "Reguler 5-2 (Non-Shift)",
    tagline: "Sen–Jum 08:00–17:00",
    description:
      "Senin sampai Jumat jam kantor, Sabtu–Minggu libur. Untuk staf admin, danru kantor, atau pos yang tutup malam.",
    weekday: [L, "REG", "REG", "REG", "REG", "REG", L],
    idealCrew: 1,
  },
  {
    id: "reg-6-1",
    name: "Reguler 6-1",
    tagline: "Sen–Sab, Minggu libur",
    description: "Enam hari kerja jam kantor, Minggu libur. Untuk pos yang buka hari Sabtu.",
    weekday: [L, "REG", "REG", "REG", "REG", "REG", "REG"],
    idealCrew: 1,
  },
];

export const CUSTOM_PATTERN_ID = "custom";

/** Pola bawaan yang seluruh slotnya memakai kode jadwal PT (untuk generator berpola). */
export const POLA_KODE_PT: ShiftPattern[] = SHIFT_PATTERNS.filter((p) =>
  [...(p.cycle ?? []), ...(p.weekday ?? [])].every((slot) => slot === null || KODE_BERPOLA_PT.includes(slot)),
);

/** Tanggal jangkar rotasi agar jadwal antarbulan menyambung. */
const ROTATION_EPOCH = Date.UTC(2026, 0, 5); // Senin, 5 Jan 2026
const DAY_MS = 86_400_000;

function parseIso(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function isoFromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDaysIso(iso: string, days: number): string {
  return isoFromUtc(parseIso(iso) + days * DAY_MS);
}

/** Senin dari minggu yang memuat `iso`. */
export function mondayOf(iso: string): string {
  const ms = parseIso(iso);
  const dow = new Date(ms).getUTCDay(); // 0 = Minggu
  return isoFromUtc(ms - ((dow + 6) % 7) * DAY_MS);
}

export function periodDates(mode: "week" | "month", anchor: string): string[] {
  if (mode === "week") {
    const start = mondayOf(anchor);
    return Array.from({ length: 7 }, (_, i) => addDaysIso(start, i));
  }
  const [y, m] = anchor.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: days }, (_, i) =>
    isoFromUtc(Date.UTC(y, m - 1, i + 1)),
  );
}

export function weekdayOf(iso: string): number {
  return new Date(parseIso(iso)).getUTCDay();
}

export interface GeneratedPlan {
  dates: string[];
  /** grid[personIndex][dateIndex] */
  grid: PatternSlot[][];
  /** Jumlah personel per shift per tanggal. */
  coverage: Array<Partial<Record<ShiftCode, number>>>;
  /** Kode shift yang dipakai pola (untuk cek kekosongan). */
  usedCodes: ShiftCode[];
  /** Tanggal (index) yang punya shift tanpa personel. */
  gapDays: number[];
  /** Jam per personel dan rata-rata jam per minggu. */
  hours: Array<{ total: number; perWeek: number }>;
}

export function generatePlan(options: {
  dates: string[];
  crewSize: number;
  cycle?: PatternSlot[];
  weekday?: PatternSlot[];
  stagger: boolean;
}): GeneratedPlan {
  const { dates, crewSize, cycle, weekday, stagger } = options;
  const grid: PatternSlot[][] = [];
  for (let p = 0; p < crewSize; p += 1) {
    const row: PatternSlot[] = dates.map((iso) => {
      if (weekday) return weekday[weekdayOf(iso)] ?? null;
      if (!cycle || cycle.length === 0) return null;
      const offset = stagger ? Math.round((p * cycle.length) / Math.max(1, crewSize)) : 0;
      const dayIndex = Math.round((parseIso(iso) - ROTATION_EPOCH) / DAY_MS);
      const idx = (((dayIndex + offset) % cycle.length) + cycle.length) % cycle.length;
      return cycle[idx];
    });
    grid.push(row);
  }

  const usedCodes = Array.from(
    new Set((weekday ?? cycle ?? []).filter((s): s is ShiftCode => Boolean(s))),
  );
  const coverage = dates.map((_, d) => {
    const counts: Partial<Record<ShiftCode, number>> = {};
    grid.forEach((row) => {
      const slot = row[d];
      if (slot) counts[slot] = (counts[slot] ?? 0) + 1;
    });
    return counts;
  });
  // Pola reguler tidak wajib terisi tiap hari; pola rotasi harus 24 jam.
  const gapDays = weekday
    ? []
    : coverage
        .map((c, i) => (usedCodes.some((code) => !c[code]) ? i : -1))
        .filter((i) => i >= 0);
  const hours = grid.map((row) => {
    const total = row.reduce((sum, slot) => sum + (slot ? SHIFT_DEFS[slot].hours : 0), 0);
    return { total, perWeek: dates.length ? Math.round((total / dates.length) * 7) : 0 };
  });
  return { dates, grid, coverage, usedCodes, gapDays, hours };
}

/** Rata-rata jam per minggu dari satu siklus pola. */
export function patternWeeklyHours(pattern: { cycle?: PatternSlot[]; weekday?: PatternSlot[] }): number {
  const slots = pattern.weekday ?? pattern.cycle ?? [];
  if (!slots.length) return 0;
  const total = slots.reduce((sum, slot) => sum + (slot ? SHIFT_DEFS[slot].hours : 0), 0);
  return Math.round((total / slots.length) * 7);
}

export function slotLabel(slot: PatternSlot): string {
  // "O" = off, sesuai keterangan jadwal PT.
  return slot ? SHIFT_DEFS[slot].short : "O";
}

/** Kelas warna sel: pagi, siang, malam, reguler, libur. */
export function slotTone(slot: PatternSlot): "pagi" | "siang" | "malam" | "reg" | "libur" {
  if (!slot) return "libur";
  if (slot === "PAGI" || slot === "P12") return "pagi";
  if (slot === "SIANG") return "siang";
  if (slot === "MALAM" || slot === "M12") return "malam";
  return "reg";
}
