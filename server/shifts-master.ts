/**
 * Modul 2 — Master Shift & Pengaturan Jam Kerja.
 *
 * Satu tempat untuk mengatur shift: nama, kode, jam mulai/selesai, istirahat,
 * toleransi terlambat, bobot upah, dan lokasi mana yang memakainya. Semua nilai
 * yang sebelumnya ditulis di kode kini dibaca dari sini atau dari Pengaturan
 * Bertingkat.
 *
 * Aturan penting:
 *
 * 1. "BERLAKU MULAI" — mengubah jam shift TIDAK mengubah masa lalu. Setiap
 *    perubahan jam disimpan sebagai versi baru di `shift_versions` dengan
 *    tanggal berlaku. Laporan keterlambatan bulan lalu tetap memakai jam yang
 *    berlaku saat itu. (Tanpa ini, memperbaiki jam shift hari ini akan
 *    membuat ratusan absensi lampau mendadak "terlambat".)
 *
 * 2. Shift tidak pernah dihapus keras bila sudah dipakai roster/absensi —
 *    hanya dinonaktifkan, supaya riwayat tidak rusak.
 *
 * 3. Admin PT hanya boleh mengubah shift PT-nya sendiri, dan hanya bila
 *    saklar `absen.izinkan_admin_pt_ubah_shift` dinyalakan Super Admin.
 *    Pengecekan ini di BACKEND, bukan sekadar menyembunyikan tombol.
 */
import type express from "express";
import type Database from "better-sqlite3";
import type { Handler } from "express";
import type { AuthenticatedRequest, AuthUser } from "./auth.ts";
import type { SettingsResolver } from "./settings.ts";

const POLA_JAM = /^([01]\d|2[0-3]):[0-5]\d$/;
const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/;
const POLA_KODE = /^[A-Z0-9_]{2,12}$/;

export interface ShiftRow {
  id: number;
  company_id: number;
  site_id: number | null;
  code: string;
  name: string;
  start_time: string;
  end_time: string;
  max_hours: number;
  break_minutes: number;
  crosses_midnight: number;
  wage_multiplier: number;
  late_tolerance_minutes: number | null;
  open_before_minutes: number | null;
  close_after_minutes: number | null;
  is_active: number;
  notes: string | null;
}

/** Menit sejak tengah malam dari "HH:MM". */
export function menitDariJam(jam: string): number {
  const cocok = String(jam || "").match(/^(\d{1,2}):(\d{2})/);
  if (!cocok) return 0;
  return Number(cocok[1]) * 60 + Number(cocok[2]);
}

/**
 * Durasi shift dalam menit, menangani shift yang melewati tengah malam.
 * 23:00 → 07:00 menghasilkan 480 menit, bukan negatif.
 */
export function durasiShiftMenit(mulai: string, selesai: string): number {
  const m = menitDariJam(mulai);
  const s = menitDariJam(selesai);
  return s > m ? s - m : s + 24 * 60 - m;
}

/** Shift melewati tengah malam bila jam selesai tidak lebih besar dari mulai. */
export function melewatiTengahMalam(mulai: string, selesai: string): boolean {
  return menitDariJam(selesai) <= menitDariJam(mulai);
}

/**
 * Jam kerja berbayar (jam, bukan menit) setelah dikurangi istirahat.
 * Dibulatkan 2 desimal agar tidak muncul 7.999999 pada slip gaji.
 */
export function jamKerjaBersih(
  mulai: string,
  selesai: string,
  istirahatMenit: number,
): number {
  const bersih = durasiShiftMenit(mulai, selesai) - Math.max(0, istirahatMenit);
  return Math.round(Math.max(0, bersih) / 60 * 100) / 100;
}

/**
 * Pembaca jam shift yang berlaku pada suatu tanggal.
 *
 * Dipakai modul absensi (Modul 3), jadwal (Modul 4), dan slip gaji (Modul 9) —
 * semuanya harus memakai jam yang sama agar laporan tidak saling bertentangan.
 */
export function buatPembacaShift(db: Database.Database) {
  const versiPadaTanggal = db.prepare(
    `SELECT start_time, end_time, max_hours, break_minutes, crosses_midnight,
            wage_multiplier, late_tolerance_minutes, effective_from
       FROM shift_versions
      WHERE shift_id = ? AND effective_from <= ?
      ORDER BY effective_from DESC
      LIMIT 1`,
  );

  /**
   * Jam shift yang BERLAKU pada tanggal tertentu.
   * Mengembalikan null bila shift tidak ada.
   */
  function jamShiftPada(shiftId: number, tanggalIso: string) {
    const versi = versiPadaTanggal.get(shiftId, tanggalIso) as
      | {
          start_time: string;
          end_time: string;
          max_hours: number;
          break_minutes: number;
          crosses_midnight: number;
          wage_multiplier: number;
          late_tolerance_minutes: number | null;
          effective_from: string;
        }
      | undefined;
    if (versi) {
      return {
        mulai: versi.start_time,
        selesai: versi.end_time,
        maksJam: versi.max_hours,
        istirahatMenit: versi.break_minutes,
        melewatiTengahMalam: versi.crosses_midnight === 1,
        pengaliUpah: versi.wage_multiplier,
        toleransiTerlambatMenit: versi.late_tolerance_minutes,
        berlakuMulai: versi.effective_from,
      };
    }
    // Tidak ada versi yang berlaku pada tanggal itu (mis. shift dibuat setelah
    // tanggal tersebut). Pakai jam shift saat ini sebagai perkiraan terbaik,
    // dan tandai agar pemanggil tahu ini bukan jam historis.
    const shift = db
      .prepare(
        `SELECT start_time, end_time, max_hours, break_minutes, crosses_midnight,
                wage_multiplier, late_tolerance_minutes
           FROM shifts WHERE id = ?`,
      )
      .get(shiftId) as ShiftRow | undefined;
    if (!shift) return null;
    return {
      mulai: shift.start_time,
      selesai: shift.end_time,
      maksJam: shift.max_hours,
      istirahatMenit: shift.break_minutes ?? 0,
      melewatiTengahMalam: (shift.crosses_midnight ?? 0) === 1,
      pengaliUpah: shift.wage_multiplier ?? 1,
      toleransiTerlambatMenit: shift.late_tolerance_minutes,
      berlakuMulai: null as string | null,
    };
  }

  return { jamShiftPada };
}

export type PembacaShift = ReturnType<typeof buatPembacaShift>;

/**
 * Nilai jendela absen & toleransi yang BERLAKU untuk satu shift di satu
 * lokasi: nilai khusus shift mengalahkan Pengaturan Bertingkat.
 *
 * Urutan: shift -> lokasi -> PT -> default global.
 */
export function aturanAbsenShift(
  settings: SettingsResolver,
  shift: {
    late_tolerance_minutes: number | null;
    open_before_minutes: number | null;
    close_after_minutes: number | null;
  },
  companyId: number,
  siteId: number,
) {
  const dariPengaturan = (kunci: string) => settings.num(kunci, companyId, siteId);
  return {
    toleransiTerlambatMenit:
      shift.late_tolerance_minutes ?? dariPengaturan("absen.toleransi_terlambat_menit"),
    bukaSebelumMenit: shift.open_before_minutes ?? dariPengaturan("absen.buka_sebelum_menit"),
    tutupSetelahMenit: shift.close_after_minutes ?? dariPengaturan("absen.tutup_setelah_menit"),
    asalToleransi: shift.late_tolerance_minutes !== null ? "shift" : "pengaturan",
    asalBuka: shift.open_before_minutes !== null ? "shift" : "pengaturan",
    asalTutup: shift.close_after_minutes !== null ? "shift" : "pengaturan",
  };
}

export function registerShiftMaster(deps: {
  app: express.Express;
  db: Database.Database;
  settings: SettingsResolver;
  pembacaShift: PembacaShift;
  requireAuth: Handler;
  requirePermission: (...permissions: string[]) => Handler;
  logAudit: (
    companyId: number,
    actor: AuthUser | undefined,
    action: string,
    entityType: string,
    entityId: number | null,
    details: string,
  ) => void;
  resolveCompanyScope: (req: AuthenticatedRequest) => number;
}) {
  const {
    app,
    db,
    settings,
    pembacaShift,
    requireAuth,
    requirePermission,
    logAudit,
    resolveCompanyScope,
  } = deps;

  /**
   * Siapa yang boleh mengubah master shift.
   *
   * Super Admin selalu boleh. Admin PT hanya bila Super Admin menyalakan
   * `absen.izinkan_admin_pt_ubah_shift` — jam shift memengaruhi perhitungan
   * gaji, jadi defaultnya terkunci.
   */
  function bolehUbahShift(
    req: AuthenticatedRequest,
    companyId: number,
  ): { boleh: true } | { boleh: false; status: number; pesan: string } {
    if (req.user!.role === "super_admin") return { boleh: true };
    if (req.user!.company_id !== companyId) {
      return {
        boleh: false,
        status: 403,
        pesan: "Shift tersebut bukan milik PT Anda.",
      };
    }
    if (!settings.bool("absen.izinkan_admin_pt_ubah_shift", companyId)) {
      return {
        boleh: false,
        status: 403,
        pesan:
          "Perubahan master shift dikunci oleh Super Admin. " +
          "Hubungi Super Admin untuk mengubah jam shift.",
      };
    }
    return { boleh: true };
  }

  /** Lokasi harus milik PT yang sama — mencegah shift bocor antar-PT. */
  function lokasiMilikPt(siteId: number, companyId: number): boolean {
    return Boolean(
      db
        .prepare(`SELECT 1 FROM sites WHERE id = ? AND company_id = ?`)
        .get(siteId, companyId),
    );
  }

  /** Validasi isian shift. Semua batas divalidasi di server. */
  function validasiShift(body: any, companyId: number): string | null {
    const kode = String(body?.code || "").toUpperCase();
    if (!POLA_KODE.test(kode)) {
      return "Kode shift 2–12 karakter, hanya huruf besar, angka, dan garis bawah.";
    }
    const nama = String(body?.name || "").trim();
    if (nama.length < 2 || nama.length > 60) {
      return "Nama shift 2–60 karakter.";
    }
    if (!POLA_JAM.test(String(body?.startTime))) {
      return "Jam mulai harus format HH:MM (contoh 07:00).";
    }
    if (!POLA_JAM.test(String(body?.endTime))) {
      return "Jam selesai harus format HH:MM (contoh 15:00).";
    }
    const mulai = String(body.startTime);
    const selesai = String(body.endTime);
    if (mulai === selesai) {
      return "Jam mulai dan jam selesai tidak boleh sama.";
    }
    const durasiMenit = durasiShiftMenit(mulai, selesai);
    if (durasiMenit < 60) {
      return "Durasi shift minimal 1 jam.";
    }
    if (durasiMenit > 16 * 60) {
      return "Durasi shift maksimal 16 jam.";
    }
    const istirahat = Number(body?.breakMinutes ?? 0);
    if (!Number.isInteger(istirahat) || istirahat < 0 || istirahat > 240) {
      return "Istirahat 0–240 menit.";
    }
    if (istirahat >= durasiMenit) {
      return "Istirahat tidak boleh selama atau lebih lama dari durasi shift.";
    }
    const pengali = Number(body?.wageMultiplier ?? 1);
    if (!Number.isFinite(pengali) || pengali < 0.5 || pengali > 3) {
      return "Pengali upah antara 0,5 dan 3.";
    }
    for (const [field, label, maks] of [
      ["lateToleranceMinutes", "Toleransi terlambat", 240],
      ["openBeforeMinutes", "Buka absen sebelum shift", 720],
      ["closeAfterMinutes", "Tutup absen setelah shift", 720],
    ] as const) {
      const nilai = body?.[field];
      if (nilai === null || nilai === undefined || nilai === "") continue;
      const angka = Number(nilai);
      if (!Number.isInteger(angka) || angka < 0 || angka > maks) {
        return `${label} harus bilangan bulat 0–${maks} menit, atau dikosongkan untuk mengikuti Pengaturan.`;
      }
    }
    if (body?.siteId !== null && body?.siteId !== undefined && body?.siteId !== "") {
      const siteId = Number(body.siteId);
      if (!Number.isInteger(siteId) || siteId <= 0) return "Lokasi tidak valid.";
      if (!lokasiMilikPt(siteId, companyId)) {
        return "Lokasi tidak ditemukan pada PT tersebut.";
      }
    }
    if (body?.effectiveFrom !== undefined && body?.effectiveFrom !== null && body?.effectiveFrom !== "") {
      const tgl = String(body.effectiveFrom);
      if (!POLA_TANGGAL.test(tgl) || Number.isNaN(Date.parse(tgl))) {
        return 'Tanggal "Berlaku mulai" harus format YYYY-MM-DD.';
      }
    }
    return null;
  }

  /** Angka opsional: string kosong & null berarti "ikut Pengaturan". */
  const angkaOpsional = (nilai: unknown): number | null =>
    nilai === null || nilai === undefined || nilai === "" ? null : Number(nilai);

  // ======================================================================
  // DAFTAR MASTER SHIFT
  // ======================================================================
  app.get(
    "/api/shift-master",
    requireAuth,
    requirePermission("shifts.view", "shifts.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const siteId = req.query.siteId ? Number(req.query.siteId) : 0;

      const rows = db
        .prepare(
          `SELECT s.*, st.name AS site_name,
                  (SELECT COUNT(*) FROM shift_rosters r WHERE r.shift_id = s.id) AS dipakai_roster,
                  (SELECT COUNT(*) FROM shift_versions v WHERE v.shift_id = s.id) AS jumlah_versi
             FROM shifts s
             LEFT JOIN sites st ON st.id = s.site_id
            WHERE s.company_id = ?
              ${siteId ? "AND (s.site_id IS NULL OR s.site_id = ?)" : ""}
            ORDER BY s.is_active DESC, s.start_time ASC, s.code ASC`,
        )
        .all(...(siteId ? [companyId, siteId] : [companyId])) as Array<
        ShiftRow & { site_name: string | null; dipakai_roster: number; jumlah_versi: number }
      >;

      const items = rows.map((row) => {
        const aturan = aturanAbsenShift(settings, row, companyId, row.site_id ?? 0);
        return {
          id: row.id,
          kode: row.code,
          nama: row.name,
          siteId: row.site_id,
          namaLokasi: row.site_name,
          berlakuSemuaLokasi: row.site_id === null,
          jamMulai: row.start_time,
          jamSelesai: row.end_time,
          melewatiTengahMalam: (row.crosses_midnight ?? 0) === 1,
          istirahatMenit: row.break_minutes ?? 0,
          durasiJam: jamKerjaBersih(row.start_time, row.end_time, row.break_minutes ?? 0),
          maksJam: row.max_hours,
          pengaliUpah: row.wage_multiplier ?? 1,
          aktif: (row.is_active ?? 1) === 1,
          catatan: row.notes,
          dipakaiRoster: row.dipakai_roster,
          jumlahVersi: row.jumlah_versi,
          // Nilai efektif + asalnya, supaya admin tahu mana yang khusus shift
          // dan mana yang mengikuti Pengaturan Bertingkat.
          aturanAbsen: aturan,
          nilaiKhususShift: {
            toleransiTerlambatMenit: row.late_tolerance_minutes,
            bukaSebelumMenit: row.open_before_minutes,
            tutupSetelahMenit: row.close_after_minutes,
          },
        };
      });

      res.json({
        companyId,
        bolehUbah: bolehUbahShift(req, companyId).boleh,
        // Ditampilkan sebagai keterangan bila tombol ubah terkunci.
        adminPtBolehUbah: settings.bool("absen.izinkan_admin_pt_ubah_shift", companyId),
        items,
      });
    },
  );

  // ======================================================================
  // RIWAYAT VERSI JAM SATU SHIFT
  // ======================================================================
  app.get(
    "/api/shift-master/:id/versi",
    requireAuth,
    requirePermission("shifts.view", "shifts.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const shiftId = Number(req.params.id);
      const shift = db
        .prepare(`SELECT id, company_id, code, name FROM shifts WHERE id = ?`)
        .get(shiftId) as { id: number; company_id: number; code: string; name: string } | undefined;
      if (!shift) return res.status(404).json({ error: "Shift tidak ditemukan." });
      if (req.user!.role !== "super_admin" && shift.company_id !== companyId) {
        return res.status(403).json({ error: "Shift tersebut bukan milik PT Anda." });
      }

      const versi = db
        .prepare(
          `SELECT id, effective_from, start_time, end_time, max_hours, break_minutes,
                  crosses_midnight, wage_multiplier, late_tolerance_minutes,
                  created_at, created_by_name
             FROM shift_versions
            WHERE shift_id = ?
            ORDER BY effective_from DESC, id DESC`,
        )
        .all(shiftId) as Array<Record<string, unknown>>;

      res.json({
        shift: { id: shift.id, kode: shift.code, nama: shift.name },
        versi: versi.map((v) => ({
          id: v.id,
          berlakuMulai: v.effective_from,
          jamMulai: v.start_time,
          jamSelesai: v.end_time,
          maksJam: v.max_hours,
          istirahatMenit: v.break_minutes,
          melewatiTengahMalam: v.crosses_midnight === 1,
          pengaliUpah: v.wage_multiplier,
          toleransiTerlambatMenit: v.late_tolerance_minutes,
          dicatatPada: v.created_at,
          dicatatOleh: v.created_by_name,
          // Versi paling lampau hasil migrasi ditandai agar tidak
          // membingungkan ("1970" bukan tanggal yang dimasukkan admin).
          dariMigrasi: v.effective_from === "1970-01-01",
        })),
      });
    },
  );

  // ======================================================================
  // BUAT SHIFT BARU
  // ======================================================================
  app.post(
    "/api/shift-master",
    requireAuth,
    requirePermission("shifts.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const izin = bolehUbahShift(req, companyId);
      if (!izin.boleh) return res.status(izin.status).json({ error: izin.pesan });

      const galat = validasiShift(req.body, companyId);
      if (galat) return res.status(400).json({ error: galat });

      const kode = String(req.body.code).toUpperCase();
      const sudahAda = db
        .prepare(`SELECT id FROM shifts WHERE company_id = ? AND code = ?`)
        .get(companyId, kode);
      if (sudahAda) {
        return res.status(409).json({ error: `Kode shift ${kode} sudah dipakai di PT ini.` });
      }

      const mulai = String(req.body.startTime);
      const selesai = String(req.body.endTime);
      const istirahat = Number(req.body.breakMinutes ?? 0);
      const siteId = angkaOpsional(req.body.siteId);
      const pengali = Number(req.body.wageMultiplier ?? 1);
      const maksJam = jamKerjaBersih(mulai, selesai, istirahat);
      const berlakuMulai = String(req.body.effectiveFrom || "").trim() || "1970-01-01";

      const hasil = db.transaction(() => {
        const shiftId = Number(
          db
            .prepare(
              `INSERT INTO shifts
                 (company_id, site_id, code, name, start_time, end_time, max_hours,
                  break_minutes, crosses_midnight, wage_multiplier,
                  late_tolerance_minutes, open_before_minutes, close_after_minutes,
                  is_active, notes, created_at, updated_at, updated_by_name)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,datetime('now'),datetime('now'),?)`,
            )
            .run(
              companyId,
              siteId,
              kode,
              String(req.body.name).trim(),
              mulai,
              selesai,
              maksJam,
              istirahat,
              melewatiTengahMalam(mulai, selesai) ? 1 : 0,
              pengali,
              angkaOpsional(req.body.lateToleranceMinutes),
              angkaOpsional(req.body.openBeforeMinutes),
              angkaOpsional(req.body.closeAfterMinutes),
              req.body.notes ? String(req.body.notes).slice(0, 300) : null,
              req.user!.full_name,
            ).lastInsertRowid,
        );

        db.prepare(
          `INSERT INTO shift_versions
             (company_id, shift_id, effective_from, start_time, end_time, max_hours,
              break_minutes, crosses_midnight, wage_multiplier, late_tolerance_minutes,
              created_by_name)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          companyId,
          shiftId,
          berlakuMulai,
          mulai,
          selesai,
          maksJam,
          istirahat,
          melewatiTengahMalam(mulai, selesai) ? 1 : 0,
          pengali,
          angkaOpsional(req.body.lateToleranceMinutes),
          req.user!.full_name,
        );

        logAudit(
          companyId,
          req.user,
          "SHIFT_CREATED",
          "shift",
          shiftId,
          `Shift ${kode} (${String(req.body.name).trim()}) dibuat: ${mulai}–${selesai}, ` +
            `istirahat ${istirahat} menit, ${maksJam} jam kerja, berlaku mulai ${berlakuMulai}.`,
        );
        return shiftId;
      })();

      res.status(201).json({ id: hasil, maksJam });
    },
  );

  // ======================================================================
  // UBAH SHIFT — perubahan jam membuat versi baru
  // ======================================================================
  app.put(
    "/api/shift-master/:id",
    requireAuth,
    requirePermission("shifts.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const shiftId = Number(req.params.id);
      const lama = db.prepare(`SELECT * FROM shifts WHERE id = ?`).get(shiftId) as
        | ShiftRow
        | undefined;
      if (!lama) return res.status(404).json({ error: "Shift tidak ditemukan." });

      // Isolasi multi-PT diperiksa terhadap PEMILIK shift, bukan hanya scope
      // yang diminta pemanggil.
      const izin = bolehUbahShift(req, lama.company_id);
      if (!izin.boleh) return res.status(izin.status).json({ error: izin.pesan });

      const galat = validasiShift(req.body, lama.company_id);
      if (galat) return res.status(400).json({ error: galat });

      const kode = String(req.body.code).toUpperCase();
      const bentrok = db
        .prepare(`SELECT id FROM shifts WHERE company_id = ? AND code = ? AND id <> ?`)
        .get(lama.company_id, kode, shiftId);
      if (bentrok) {
        return res.status(409).json({ error: `Kode shift ${kode} sudah dipakai di PT ini.` });
      }

      const mulai = String(req.body.startTime);
      const selesai = String(req.body.endTime);
      const istirahat = Number(req.body.breakMinutes ?? 0);
      const pengali = Number(req.body.wageMultiplier ?? 1);
      const maksJam = jamKerjaBersih(mulai, selesai, istirahat);
      const toleransi = angkaOpsional(req.body.lateToleranceMinutes);
      const siteId = angkaOpsional(req.body.siteId);

      // Jam berubah -> wajib ada tanggal "Berlaku mulai" supaya absensi &
      // gaji masa lalu tidak ikut berubah.
      const jamBerubah =
        lama.start_time !== mulai ||
        lama.end_time !== selesai ||
        (lama.break_minutes ?? 0) !== istirahat ||
        (lama.wage_multiplier ?? 1) !== pengali;

      const berlakuMulai = String(req.body.effectiveFrom || "").trim();
      if (jamBerubah && !berlakuMulai) {
        return res.status(400).json({
          error:
            'Perubahan jam shift wajib menyertakan tanggal "Berlaku mulai" ' +
            "agar absensi dan gaji yang sudah berjalan tidak berubah.",
          code: "BERLAKU_MULAI_WAJIB",
        });
      }

      const hasil = db.transaction(() => {
        db.prepare(
          `UPDATE shifts
              SET site_id = ?, code = ?, name = ?, start_time = ?, end_time = ?,
                  max_hours = ?, break_minutes = ?, crosses_midnight = ?,
                  wage_multiplier = ?, late_tolerance_minutes = ?,
                  open_before_minutes = ?, close_after_minutes = ?,
                  notes = ?, updated_at = datetime('now'), updated_by_name = ?
            WHERE id = ?`,
        ).run(
          siteId,
          kode,
          String(req.body.name).trim(),
          mulai,
          selesai,
          maksJam,
          istirahat,
          melewatiTengahMalam(mulai, selesai) ? 1 : 0,
          pengali,
          toleransi,
          angkaOpsional(req.body.openBeforeMinutes),
          angkaOpsional(req.body.closeAfterMinutes),
          req.body.notes ? String(req.body.notes).slice(0, 300) : null,
          req.user!.full_name,
          shiftId,
        );

        let versiDibuat = false;
        if (jamBerubah) {
          // Satu tanggal berlaku hanya boleh punya satu versi: menyimpan dua
          // kali di tanggal sama berarti memperbaiki versi itu, bukan
          // menumpuk riwayat.
          db.prepare(
            `INSERT INTO shift_versions
               (company_id, shift_id, effective_from, start_time, end_time, max_hours,
                break_minutes, crosses_midnight, wage_multiplier, late_tolerance_minutes,
                created_by_name)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(shift_id, effective_from) DO UPDATE SET
               start_time = excluded.start_time,
               end_time = excluded.end_time,
               max_hours = excluded.max_hours,
               break_minutes = excluded.break_minutes,
               crosses_midnight = excluded.crosses_midnight,
               wage_multiplier = excluded.wage_multiplier,
               late_tolerance_minutes = excluded.late_tolerance_minutes,
               created_by_name = excluded.created_by_name`,
          ).run(
            lama.company_id,
            shiftId,
            berlakuMulai,
            mulai,
            selesai,
            maksJam,
            istirahat,
            melewatiTengahMalam(mulai, selesai) ? 1 : 0,
            pengali,
            toleransi,
            req.user!.full_name,
          );
          versiDibuat = true;
        }

        const perubahan: string[] = [];
        if (lama.code !== kode) perubahan.push(`kode ${lama.code} -> ${kode}`);
        if (lama.name !== String(req.body.name).trim()) {
          perubahan.push(`nama ${lama.name} -> ${String(req.body.name).trim()}`);
        }
        if (lama.start_time !== mulai || lama.end_time !== selesai) {
          perubahan.push(
            `jam ${lama.start_time}–${lama.end_time} -> ${mulai}–${selesai} (berlaku ${berlakuMulai})`,
          );
        }
        if ((lama.break_minutes ?? 0) !== istirahat) {
          perubahan.push(`istirahat ${lama.break_minutes ?? 0} -> ${istirahat} menit`);
        }
        if ((lama.wage_multiplier ?? 1) !== pengali) {
          perubahan.push(`pengali upah ${lama.wage_multiplier ?? 1} -> ${pengali}`);
        }
        if ((lama.late_tolerance_minutes ?? null) !== toleransi) {
          perubahan.push(
            `toleransi terlambat ${lama.late_tolerance_minutes ?? "ikut pengaturan"} -> ${
              toleransi ?? "ikut pengaturan"
            }`,
          );
        }
        if ((lama.site_id ?? null) !== siteId) {
          perubahan.push(
            `lokasi ${lama.site_id ?? "semua lokasi"} -> ${siteId ?? "semua lokasi"}`,
          );
        }

        logAudit(
          lama.company_id,
          req.user,
          "SHIFT_UPDATED",
          "shift",
          shiftId,
          perubahan.length
            ? `Shift ${kode}: ${perubahan.join("; ")}.`
            : `Shift ${kode} disimpan tanpa perubahan nilai.`,
        );
        return versiDibuat;
      })();

      res.json({ ok: true, versiBaru: hasil, maksJam });
    },
  );

  // ======================================================================
  // AKTIFKAN / NONAKTIFKAN SHIFT
  // ======================================================================
  app.post(
    "/api/shift-master/:id/aktif",
    requireAuth,
    requirePermission("shifts.manage"),
    (req: AuthenticatedRequest, res) => {
      const shiftId = Number(req.params.id);
      const shift = db
        .prepare(`SELECT id, company_id, code, name, is_active FROM shifts WHERE id = ?`)
        .get(shiftId) as
        | { id: number; company_id: number; code: string; name: string; is_active: number }
        | undefined;
      if (!shift) return res.status(404).json({ error: "Shift tidak ditemukan." });
      const izin = bolehUbahShift(req, shift.company_id);
      if (!izin.boleh) return res.status(izin.status).json({ error: izin.pesan });

      const aktif = req.body?.aktif === true;

      // Menonaktifkan shift yang masih dipakai jadwal MASA DEPAN akan membuat
      // petugas tidak bisa absen. Ditolak dengan menyebut jumlahnya, bukan
      // dibiarkan lalu gagal saat petugas absen di lapangan.
      if (!aktif) {
        const hariIni = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Jakarta",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date());
        const mendatang = (
          db
            .prepare(
              `SELECT COUNT(*) AS n FROM shift_rosters WHERE shift_id = ? AND roster_date >= ?`,
            )
            .get(shiftId, hariIni) as { n: number }
        ).n;
        if (mendatang > 0 && req.body?.paksa !== true) {
          return res.status(409).json({
            error:
              `Shift ${shift.code} masih dipakai ${mendatang} jadwal mulai hari ini. ` +
              "Ganti jadwal itu lebih dulu, atau kirim ulang dengan konfirmasi paksa.",
            code: "MASIH_DIPAKAI",
            jumlahJadwal: mendatang,
          });
        }
      }

      db.prepare(
        `UPDATE shifts SET is_active = ?, updated_at = datetime('now'), updated_by_name = ? WHERE id = ?`,
      ).run(aktif ? 1 : 0, req.user!.full_name, shiftId);

      logAudit(
        shift.company_id,
        req.user,
        aktif ? "SHIFT_ACTIVATED" : "SHIFT_DEACTIVATED",
        "shift",
        shiftId,
        `Shift ${shift.code} (${shift.name}) ${aktif ? "diaktifkan" : "dinonaktifkan"}. ` +
          `Status lama: ${shift.is_active === 1 ? "aktif" : "nonaktif"}.`,
      );
      res.json({ ok: true, aktif });
    },
  );

  // ======================================================================
  // HAPUS SHIFT — hanya bila belum pernah dipakai
  // ======================================================================
  app.delete(
    "/api/shift-master/:id",
    requireAuth,
    requirePermission("shifts.manage"),
    (req: AuthenticatedRequest, res) => {
      const shiftId = Number(req.params.id);
      const shift = db
        .prepare(`SELECT id, company_id, code, name FROM shifts WHERE id = ?`)
        .get(shiftId) as
        | { id: number; company_id: number; code: string; name: string }
        | undefined;
      if (!shift) return res.status(404).json({ error: "Shift tidak ditemukan." });
      const izin = bolehUbahShift(req, shift.company_id);
      if (!izin.boleh) return res.status(izin.status).json({ error: izin.pesan });

      // Shift yang sudah dipakai TIDAK dihapus keras: roster & laporan lama
      // akan kehilangan acuan jam kerjanya.
      const dipakai = (
        db
          .prepare(`SELECT COUNT(*) AS n FROM shift_rosters WHERE shift_id = ?`)
          .get(shiftId) as { n: number }
      ).n;
      if (dipakai > 0) {
        return res.status(409).json({
          error:
            `Shift ${shift.code} sudah dipakai ${dipakai} jadwal, jadi tidak dapat dihapus. ` +
            "Nonaktifkan saja agar riwayat absensi dan gaji tetap utuh.",
          code: "SUDAH_DIPAKAI",
          jumlahJadwal: dipakai,
        });
      }

      db.transaction(() => {
        db.prepare(`DELETE FROM shift_versions WHERE shift_id = ?`).run(shiftId);
        db.prepare(`DELETE FROM shifts WHERE id = ?`).run(shiftId);
        logAudit(
          shift.company_id,
          req.user,
          "SHIFT_DELETED",
          "shift",
          shiftId,
          `Shift ${shift.code} (${shift.name}) dihapus (belum dipakai jadwal mana pun).`,
        );
      })();

      res.json({ ok: true });
    },
  );

  // ======================================================================
  // JAM SHIFT YANG BERLAKU PADA TANGGAL TERTENTU
  // ======================================================================
  /**
   * Dipakai panel admin untuk memeriksa "jam mana yang dipakai tanggal X",
   * sekaligus memastikan perubahan "Berlaku mulai" benar-benar tidak mengubah
   * masa lalu.
   */
  app.get(
    "/api/shift-master/:id/berlaku",
    requireAuth,
    requirePermission("shifts.view", "shifts.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const shiftId = Number(req.params.id);
      const tanggal = String(req.query.tanggal || "");
      if (!POLA_TANGGAL.test(tanggal)) {
        return res.status(400).json({ error: "Tanggal harus format YYYY-MM-DD." });
      }
      const shift = db
        .prepare(`SELECT company_id FROM shifts WHERE id = ?`)
        .get(shiftId) as { company_id: number } | undefined;
      if (!shift) return res.status(404).json({ error: "Shift tidak ditemukan." });
      if (req.user!.role !== "super_admin" && shift.company_id !== companyId) {
        return res.status(403).json({ error: "Shift tersebut bukan milik PT Anda." });
      }

      const jam = pembacaShift.jamShiftPada(shiftId, tanggal);
      if (!jam) return res.status(404).json({ error: "Shift tidak ditemukan." });
      res.json({ tanggal, ...jam });
    },
  );
}
