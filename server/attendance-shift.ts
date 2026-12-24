/**
 * Modul 3 — Absen wajib memilih shift lebih dulu.
 *
 * Sebelumnya status kehadiran ditentukan satu baris kode:
 *     const status = nowHour > 8 && nowHour < 13 ? "terlambat" : "hadir";
 * Artinya semua petugas dianggap shift pagi, dan petugas shift malam yang
 * absen pukul 23:00 selalu tercatat "hadir" walau terlambat 2 jam.
 *
 * Sekarang: petugas memilih shift, server memeriksa shift itu memang boleh
 * dipakai (aktif, milik PT & lokasinya, sesuai jadwal bila mode TERJADWAL,
 * dan masih dalam jendela absen), lalu menghitung keterlambatan terhadap jam
 * shift YANG BERLAKU pada tanggal itu.
 *
 * Seluruh pemeriksaan ada di BACKEND. Daftar pilihan di aplikasi hanya
 * kenyamanan; mengirim shiftId lain lewat API tetap ditolak.
 */
import type express from "express";
import type Database from "better-sqlite3";
import type { Handler } from "express";
import type { AuthenticatedRequest } from "./auth.ts";
import type { SettingsResolver } from "./settings.ts";
import {
  aturanAbsenShift,
  durasiShiftMenit,
  jamKerjaBersih,
  menitDariJam,
  type PembacaShift,
  type ShiftRow,
} from "./shifts-master.ts";

/** Tanggal YYYY-MM-DD menurut zona waktu lokasi. */
export function tanggalDiZona(zona: string, geserHari = 0, basisMs = Date.now()): string {
  const bagian = new Intl.DateTimeFormat("en-CA", {
    timeZone: zona,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(basisMs + geserHari * 86_400_000));
  const ambil = (tipe: string) => bagian.find((p) => p.type === tipe)?.value ?? "";
  return `${ambil("year")}-${ambil("month")}-${ambil("day")}`;
}

/** Menit sejak tengah malam menurut zona waktu lokasi — memakai jam SERVER. */
export function menitSekarangDiZona(zona: string, saat = new Date()): number {
  const bagian = new Intl.DateTimeFormat("en-GB", {
    timeZone: zona,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(saat);
  const jam = Number(bagian.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const menit = Number(bagian.find((p) => p.type === "minute")?.value ?? 0);
  return jam * 60 + menit;
}

const ZONA_PER_KODE: Record<string, string> = {
  WIB: "Asia/Jakarta",
  WITA: "Asia/Makassar",
  WIT: "Asia/Jayapura",
};

export function zonaLokasi(kode: string | null | undefined): string {
  return ZONA_PER_KODE[String(kode || "WIB")] || "Asia/Jakarta";
}

/**
 * Selisih menit dari sekarang ke jam mulai shift, pada poros yang benar untuk
 * shift lintas tengah malam.
 *
 * Contoh shift malam 23:00–07:00: petugas absen 23:10 -> terlambat 10 menit.
 * Petugas absen 00:30 (sudah lewat tengah malam) -> terlambat 90 menit, bukan
 * dianggap datang 22,5 jam lebih awal.
 */
export function selisihKeMulaiShift(
  menitSekarang: number,
  menitMulai: number,
  lintasTengahMalam: boolean,
): number {
  let selisih = menitSekarang - menitMulai;
  if (lintasTengahMalam || Math.abs(selisih) > 12 * 60) {
    // Pilih representasi terdekat: shift tidak pernah berjarak lebih dari 12
    // jam dari waktu absen yang wajar.
    if (selisih > 12 * 60) selisih -= 24 * 60;
    else if (selisih < -12 * 60) selisih += 24 * 60;
  }
  return selisih;
}

export interface ShiftTersedia {
  id: number;
  kode: string;
  nama: string;
  jamMulai: string;
  jamSelesai: string;
  durasiJam: number;
  istirahatMenit: number;
  lintasTengahMalam: boolean;
  terjadwal: boolean;
  bolehDipilih: boolean;
  alasan: string | null;
  /**
   * Info jam bila absen di luar jendela biasa (mis. "Lebih awal 75 menit dari
   * jam shift"). Hanya keterangan: absen TIDAK dikunci karena jam.
   */
  catatanJam: string | null;
  menitKeMulai: number;
  /** Kelebihan di atas toleransi; penentu status hadir/terlambat. */
  akanTerlambatMenit: number;
  /** Selisih penuh dari jam mulai shift; angka yang DICATAT (Bagian C). */
  menitTerlambatDariMulai: number;
  toleransiTerlambatMenit: number;
}

/**
 * Kode jadwal Cakra yang ditawarkan saat site memakai JADWAL BERPOLA (absen
 * pilih shift sendiri): S, M, 12P, 12M. "O" = off, jadi tidak ada di pilihan.
 * Label dipakai sebagai nama tampilan agar karyawan melihat kode yang sama
 * dengan keterangan jadwal PT.
 */
export const KODE_PILIH_BERPOLA = new Map<string, string>([
  ["SIANG", "S · Sore"],
  ["MALAM", "M · Malam"],
  ["P12", "12P · Pagi 12 Jam"],
  ["M12", "12M · Malam 12 Jam"],
]);
/**
 * Shift bawaan aplikasi yang bukan kode jadwal PT. Di mode berpola tidak
 * ditawarkan, supaya pilihan absen punya patokan yang sama untuk semua
 * karyawan. Shift buatan admin sendiri (kode lain) tetap tampil.
 */
export const KODE_TIDAK_DITAWARKAN_BERPOLA = new Set(["PAGI", "REG", "PREG"]);

/** Akun yang boleh absen di lokasi mana saja dan memilih shift apa saja. */
export function akunAbsenBebas(db: Database.Database, userId: number): boolean {
  const row = db.prepare(`SELECT absen_bebas FROM users WHERE id = ?`).get(userId) as
    | { absen_bebas?: number | null }
    | undefined;
  return Number(row?.absen_bebas) === 1;
}

export function registerAttendanceShift(deps: {
  app: express.Express;
  db: Database.Database;
  settings: SettingsResolver;
  pembacaShift: PembacaShift;
  requireAuth: Handler;
  requirePermission: (...permissions: string[]) => Handler;
  resolveCompanyScope: (req: AuthenticatedRequest) => number;
  /** Memastikan kode S/M/12P/12M ada di PT (idempoten; tidak mengubah yang sudah ada). */
  pastikanKodeBerpola?: (companyId: number) => void;
}) {
  const { app, db, settings, pembacaShift, requireAuth, requirePermission, resolveCompanyScope } =
    deps;

  /**
   * Shift yang boleh dipilih petugas untuk absen masuk sekarang.
   *
   * Dipakai layar "Pilih Shift" di aplikasi, dan dipakai ulang oleh validasi
   * check-in supaya aturan di daftar dan aturan di penyimpanan TIDAK pernah
   * berbeda.
   */
  function shiftUntukAbsen(params: {
    companyId: number;
    siteId: number;
    userId: number;
    zona: string;
    /** Waktu absen sebenarnya (absen offline yang baru terkirim). Bawaan: sekarang. */
    saat?: Date;
    /** Akun "absen bebas": semua shift boleh dipilih, termasuk yang tidak terjadwal. */
    bebas?: boolean;
  }): {
    mode: string;
    tanggal: string;
    zona: string;
    items: ShiftTersedia[];
  } {
    const { companyId, siteId, userId, zona } = params;
    const mode = String(settings.str("absen.mode_pilih_shift", companyId, siteId)).toUpperCase();
    const basis = params.saat ?? new Date();
    const tanggal = tanggalDiZona(zona, 0, basis.getTime());
    const kemarin = tanggalDiZona(zona, -1, basis.getTime());
    const menitSekarang = menitSekarangDiZona(zona, basis);
    const berpola = mode !== "TERJADWAL";
    if (berpola) deps.pastikanKodeBerpola?.(companyId);

    // Shift milik PT ini yang berlaku untuk lokasinya (site_id NULL = semua
    // lokasi). Shift nonaktif tidak ditawarkan.
    const semuaShift = db
      .prepare(
        `SELECT * FROM shifts
          WHERE company_id = ? AND is_active = 1 AND (site_id IS NULL OR site_id = ?)
          ORDER BY start_time ASC`,
      )
      .all(companyId, siteId) as ShiftRow[];
    const shifts = berpola
      ? semuaShift.filter((s) => !KODE_TIDAK_DITAWARKAN_BERPOLA.has(String(s.code).toUpperCase()))
      : semuaShift;

    // Jadwal petugas hari ini DAN kemarin: shift malam yang mulai kemarin
    // masih berjalan lewat tengah malam, jadi tetap terjadwal.
    const terjadwalIds = new Set(
      (
        db
          .prepare(
            `SELECT shift_id, roster_date FROM shift_rosters
              WHERE user_id = ? AND roster_date IN (?, ?)`,
          )
          .all(userId, tanggal, kemarin) as Array<{ shift_id: number; roster_date: string }>
      ).map((r) => r.shift_id),
    );

    const items: ShiftTersedia[] = shifts.map((shift) => {
      // Jam yang BERLAKU pada tanggal ini — bukan jam master terbaru.
      const jam = pembacaShift.jamShiftPada(shift.id, tanggal) ?? {
        mulai: shift.start_time,
        selesai: shift.end_time,
        istirahatMenit: shift.break_minutes ?? 0,
        melewatiTengahMalam: (shift.crosses_midnight ?? 0) === 1,
        toleransiTerlambatMenit: shift.late_tolerance_minutes,
        maksJam: shift.max_hours,
        pengaliUpah: shift.wage_multiplier ?? 1,
        berlakuMulai: null,
      };
      const aturan = aturanAbsenShift(settings, shift, companyId, siteId);
      const toleransi = jam.toleransiTerlambatMenit ?? aturan.toleransiTerlambatMenit;

      const menitMulai = menitDariJam(jam.mulai);
      const selisih = selisihKeMulaiShift(menitSekarang, menitMulai, jam.melewatiTengahMalam);
      const terjadwal = terjadwalIds.has(shift.id);

      /* Jam TIDAK lagi mengunci absen (permintaan semua PT): petugas yang
         datang lebih awal / lewat dari jendela buka-tutup tetap bisa absen.
         Jendela hanya dipakai sebagai keterangan jam di layar; status
         hadir/terlambat tetap dihitung dari jam mulai shift. */
      let alasan: string | null = null;
      if (mode === "TERJADWAL" && !terjadwal && !params.bebas) {
        alasan = "Tidak ada di jadwal Anda hari ini.";
      }
      let catatanJam: string | null = null;
      if (selisih < -aturan.bukaSebelumMenit) {
        catatanJam = `Lebih awal ${Math.abs(selisih)} menit dari jam shift.`;
      } else if (selisih > aturan.tutupSetelahMenit) {
        catatanJam = `Lewat ${selisih} menit dari jam mulai shift.`;
      }

      return {
        id: shift.id,
        kode: shift.code,
        nama: KODE_PILIH_BERPOLA.get(String(shift.code).toUpperCase()) ?? shift.name,
        jamMulai: jam.mulai,
        jamSelesai: jam.selesai,
        durasiJam: jamKerjaBersih(jam.mulai, jam.selesai, jam.istirahatMenit),
        istirahatMenit: jam.istirahatMenit,
        lintasTengahMalam: jam.melewatiTengahMalam,
        terjadwal,
        bolehDipilih: alasan === null,
        alasan,
        catatanJam,
        menitKeMulai: selisih,
        /* Dua angka yang BERBEDA dan sengaja dipisah:
           - `akanTerlambatMenit`: kelebihan di atas toleransi. Dipakai untuk
             menentukan status hadir/terlambat dan untuk peringatan di layar
             pilih shift ("absen sekarang tercatat terlambat ... menit").
           - `menitTerlambatDariMulai`: selisih PENUH dari jam mulai shift.
             Inilah yang dicatat sebagai menit terlambat, sesuai Bagian C:
             shift 07:00 toleransi 10 menit, absen 07:25 => terlambat 25 menit
             (bukan 15). Toleransi menentukan APAKAH terlambat, bukan
             mengurangi berapa lama terlambatnya. */
        akanTerlambatMenit: Math.max(0, selisih - toleransi),
        menitTerlambatDariMulai: Math.max(0, selisih),
        toleransiTerlambatMenit: toleransi,
      };
    });

    // Yang boleh dipilih di atas; di antaranya yang terjadwal lebih dulu,
    // lalu yang jam mulainya paling dekat dengan sekarang.
    items.sort((a, b) => {
      if (a.bolehDipilih !== b.bolehDipilih) return a.bolehDipilih ? -1 : 1;
      if (a.terjadwal !== b.terjadwal) return a.terjadwal ? -1 : 1;
      return Math.abs(a.menitKeMulai) - Math.abs(b.menitKeMulai);
    });

    return { mode, tanggal, zona, items };
  }

  /**
   * Memeriksa pilihan shift petugas dan menyiapkan data yang disimpan ke
   * attendance_logs.
   *
   * Dipakai langsung oleh /api/attendance/check-in.
   */
  function validasiPilihanShift(params: {
    companyId: number;
    siteId: number;
    userId: number;
    zona: string;
    shiftId: unknown;
    saat?: Date;
    bebas?: boolean;
  }):
    | {
        ok: true;
        shift: {
          id: number;
          code: string;
          name: string;
          startTime: string;
          endTime: string;
          breakMinutes: number;
          crossesMidnight: number;
          wageMultiplier: number;
        };
        status: "hadir" | "terlambat";
        minutesLate: number;
        toleransiMenit: number;
        sumber: "dipilih" | "jadwal";
      }
    | { ok: false; status: number; pesan: string; kode: string } {
    const { companyId, siteId, userId, zona } = params;
    const daftar = shiftUntukAbsen({ companyId, siteId, userId, zona, saat: params.saat, bebas: params.bebas });

    let shiftId = Number(params.shiftId);
    let sumber: "dipilih" | "jadwal" = "dipilih";

    if (!Number.isInteger(shiftId) || shiftId <= 0) {
      // Shift tidak dikirim. Bila jadwalnya hanya satu dan boleh dipilih,
      // pakai itu supaya petugas dengan jadwal tetap tidak terhalang. Bila
      // ada beberapa kemungkinan, petugas HARUS memilih sendiri — menebak di
      // sini akan mencatat shift yang salah pada slip gajinya.
      const kandidat = daftar.items.filter((i) => i.bolehDipilih && i.terjadwal);
      if (kandidat.length === 1) {
        shiftId = kandidat[0].id;
        sumber = "jadwal";
      } else {
        return {
          ok: false,
          status: 400,
          kode: "SHIFT_WAJIB_DIPILIH",
          pesan:
            kandidat.length === 0
              ? "Pilih shift lebih dulu sebelum absen masuk."
              : "Anda punya lebih dari satu shift hari ini. Pilih shift yang akan dijalani.",
        };
      }
    }

    const dipilih = daftar.items.find((i) => i.id === shiftId);
    if (!dipilih) {
      // Bisa karena shift milik PT/lokasi lain, nonaktif, atau tidak ada.
      // Pesannya tidak membocorkan keberadaan shift PT lain.
      return {
        ok: false,
        status: 400,
        kode: "SHIFT_TIDAK_TERSEDIA",
        pesan: "Shift tersebut tidak tersedia untuk lokasi penugasan Anda.",
      };
    }
    if (!dipilih.bolehDipilih) {
      return {
        ok: false,
        status: 422,
        kode: "DI_LUAR_JENDELA_ABSEN",
        pesan: dipilih.alasan || "Shift tersebut tidak dapat dipilih sekarang.",
      };
    }

    /* Status ditentukan toleransi, tetapi menit yang DICATAT adalah selisih
       penuh dari jam mulai shift (Bagian C: absen 07:25 pada shift 07:00
       toleransi 10 menit => terlambat 25 menit). */
    const lewatToleransi = dipilih.akanTerlambatMenit > 0;
    const minutesLate = lewatToleransi ? dipilih.menitTerlambatDariMulai : 0;
    return {
      ok: true,
      shift: {
        id: dipilih.id,
        code: dipilih.kode,
        name: dipilih.nama,
        startTime: dipilih.jamMulai,
        endTime: dipilih.jamSelesai,
        breakMinutes: dipilih.istirahatMenit,
        crossesMidnight: dipilih.lintasTengahMalam ? 1 : 0,
        wageMultiplier:
          (
            db.prepare(`SELECT wage_multiplier FROM shifts WHERE id = ?`).get(dipilih.id) as
              | { wage_multiplier: number }
              | undefined
          )?.wage_multiplier ?? 1,
      },
      status: lewatToleransi ? "terlambat" : "hadir",
      minutesLate,
      toleransiMenit: dipilih.toleransiTerlambatMenit,
      sumber,
    };
  }

  // ======================================================================
  // DAFTAR SHIFT UNTUK LAYAR "PILIH SHIFT"
  // ======================================================================
  app.get(
    "/api/attendance/shift-pilihan",
    requireAuth,
    requirePermission("attendance.self"),
    (req: AuthenticatedRequest, res) => {
      if (req.user!.role === "client") {
        return res.status(403).json({ error: "Klien tidak melakukan absensi." });
      }
      // Absen selalu dicatat di PT akun sendiri. Pemantau boleh MEMBACA PT
      // lain, tetapi daftar shift absennya tetap dari PT-nya sendiri supaya
      // sama dengan PT yang dipakai saat absen masuk disimpan.
      const companyId = req.user!.role === "pemantau" ? req.user!.company_id : resolveCompanyScope(req);
      const siteId = Number(req.query.siteId) || req.user!.site_id || 0;
      if (!siteId) {
        return res
          .status(400)
          .json({ error: "Lokasi penugasan belum diatur. Hubungi admin PT Anda." });
      }
      const site = db
        .prepare(`SELECT id, name, timezone FROM sites WHERE id = ? AND company_id = ?`)
        .get(siteId, companyId) as
        | { id: number; name: string; timezone: string | null }
        | undefined;
      if (!site) return res.status(404).json({ error: "Lokasi tidak ditemukan." });

      const zona = zonaLokasi(site.timezone);
      const hasil = shiftUntukAbsen({
        companyId,
        siteId,
        userId: req.user!.id,
        zona,
        bebas: akunAbsenBebas(db, req.user!.id),
      });

      res.json({
        namaLokasi: site.name,
        zonaWaktu: site.timezone || "WIB",
        // Jam server dikirim agar aplikasi tidak memakai jam HP yang bisa diubah.
        jamServer: new Intl.DateTimeFormat("en-GB", {
          timeZone: zona,
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(new Date()),
        ...hasil,
        absenBebas: akunAbsenBebas(db, req.user!.id),
        wajibPilih: true,
      });
    },
  );

  return { shiftUntukAbsen, validasiPilihanShift };
}

export type AbsensiShift = ReturnType<typeof registerAttendanceShift>;

/** Diekspor untuk uji: durasi dipakai juga saat menghitung jam kerja. */
export { durasiShiftMenit };
