/**
 * Daftar personel: "Personel Hadir" (harian) dan "Personel Terdaftar".
 *
 * Dua tampilan memakai BENTUK KARTU yang sama di aplikasi (foto, ID, nama,
 * site, jam shift, jam absen), jadi datanya disusun di satu tempat supaya
 * keduanya tidak pernah menyebut hal berbeda untuk orang yang sama.
 *
 * Aturan yang ditegakkan di sini, bukan di tampilan:
 *  - isi daftar SELALU dibatasi PT yang sedang dibuka (resolveCompanyScope);
 *  - jam absen, selfie, dan nomor telepon hanya dikirim kepada yang berhak.
 *    Tanpa attendance.view_all, pengguna hanya melihat jam absen MILIKNYA
 *    sendiri — nama rekan tetap terlihat (sama seperti peta monitoring),
 *    tetapi jam masuk/pulang orang lain tidak.
 */
import type { Express, Response } from "express";
import type Database from "better-sqlite3";
import type { AuthenticatedRequest } from "./auth.ts";

export interface PersonelDeps {
  app: Express;
  db: Database.Database;
  requireAuth: (req: AuthenticatedRequest, res: Response, next: () => void) => void;
  requirePermission: (
    ...izin: string[]
  ) => (req: AuthenticatedRequest, res: Response, next: () => void) => void;
  resolveCompanyScope: (req: AuthenticatedRequest) => number;
  /** Izin efektif pengguna pada PT yang sedang dibuka (hasil RBAC per PT). */
  punyaIzin: (req: AuthenticatedRequest, izin: string) => boolean;
}

/** Status kartu yang dipakai aplikasi; sama untuk kedua daftar. */
type StatusPersonel = "hadir" | "terlambat" | "selesai" | "izin" | "belum";

interface BarisHarian {
  user_id: number;
  full_name: string;
  nik: string | null;
  role: string;
  face_enrollment_url: string | null;
  site_name: string | null;
  attendance_date: string | null;
  status_absen: string | null;
  check_in_at: string | null;
  check_out_at: string | null;
  minutes_late: number | null;
  selfie_url: string | null;
  shift_name: string | null;
  shift_start_time: string | null;
  shift_end_time: string | null;
  roster_shift_name: string | null;
  roster_start: string | null;
  roster_end: string | null;
  roster_date: string | null;
}

export function registerPersonel({
  app,
  db,
  requireAuth,
  requirePermission,
  resolveCompanyScope,
  punyaIzin,
}: PersonelDeps) {
  /**
   * Tanggal "hari ini" menurut zona lokasi, bukan jam server.
   * Server bisa berjalan di UTC; tanpa ini, daftar personel berganti hari
   * pukul 07:00 WIB.
   */
  function tanggalLokal(zona = "Asia/Jakarta"): string {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: zona,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }

  /** Hanya tanggal berbentuk YYYY-MM-DD yang diterima dari query. */
  function tanggalDiminta(nilai: unknown): string {
    const teks = String(nilai || "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(teks) ? teks : tanggalLokal();
  }

  /**
   * Menyimpulkan status kartu dari absensi + izin.
   *
   * "selesai" sengaja dipisah dari "hadir": di lapangan, personel yang sudah
   * pulang tidak sama dengan yang sedang berjaga, dan legenda di aplikasi
   * membedakan keduanya.
   */
  function statusKartu(baris: BarisHarian, sedangIzin: boolean): StatusPersonel {
    if (sedangIzin) return "izin";
    if (!baris.check_in_at) return "belum";
    const mentah = String(baris.status_absen || "").toLowerCase();
    if (mentah === "izin" || mentah === "sakit") return "izin";
    if (baris.check_out_at) return "selesai";
    if (mentah === "terlambat" || (baris.minutes_late ?? 0) > 0) return "terlambat";
    return "hadir";
  }

  /**
   * Daftar personel untuk SATU hari — dipakai sheet "Daftar Personel Hadir"
   * di peta. Semua personel aktif PT ikut, termasuk yang belum absen, supaya
   * jumlah "x dari y personel" tidak pernah berbeda dengan isi daftarnya.
   */
  app.get(
    "/api/personel/harian",
    requireAuth,
    requirePermission("monitoring.view"),
    (req: AuthenticatedRequest, res) => {
      // Super admin boleh melihat personel SEMUA PT di peta (companyId=semua).
      const semuaPt = (req.user!.role === "super_admin" || req.user!.role === "pemantau") && req.query.companyId === "semua";
      const companyId = semuaPt ? null : resolveCompanyScope(req);
      const siteId = req.query.siteId ? Number(req.query.siteId) : null;
      const tanggal = tanggalDiminta(req.query.tanggal);
      const bolehLihatSemua =
        punyaIzin(req, "attendance.view_all") || punyaIzin(req, "attendance.approve");
      const sayaId = req.user?.id ?? 0;

      const baris = db
        .prepare(
          `SELECT u.id AS user_id, u.full_name, u.nik, u.role, u.face_enrollment_url,
                  COALESCE(sa.name, sr.name, su.name) AS site_name,
                  COALESCE(a.site_id, r.site_id, u.site_id) AS site_id_efektif,
                  a.attendance_date, a.status AS status_absen, a.check_in_at, a.check_out_at,
                  a.minutes_late, a.selfie_url, a.shift_name, a.shift_start_time, a.shift_end_time,
                  sh.name AS roster_shift_name, sh.start_time AS roster_start,
                  sh.end_time AS roster_end, r.roster_date
             FROM users u
             LEFT JOIN attendance_logs a
                    ON a.user_id = u.id AND a.company_id = u.company_id
                   AND a.attendance_date = ?
             LEFT JOIN shift_rosters r
                    ON r.user_id = u.id AND r.company_id = u.company_id AND r.roster_date = ?
             LEFT JOIN shifts sh ON sh.id = r.shift_id
             LEFT JOIN sites sa ON sa.id = a.site_id
             LEFT JOIN sites sr ON sr.id = r.site_id
             LEFT JOIN sites su ON su.id = u.site_id
            WHERE (? IS NULL OR u.company_id = ?) AND u.is_active = 1 AND u.approval_status = 'approved'
            ORDER BY u.full_name ASC`,
        )
        .all(tanggal, tanggal, companyId, companyId) as Array<BarisHarian & { site_id_efektif: number | null }>;

      const izinHariIni = new Set(
        (
          db
            .prepare(
              `SELECT user_id FROM leave_requests
                WHERE (? IS NULL OR company_id = ?) AND status = 'approved'
                  AND start_date <= ? AND end_date >= ?`,
            )
            .all(companyId, companyId, tanggal, tanggal) as Array<{ user_id: number }>
        ).map((x) => x.user_id),
      );

      const tersaring = siteId
        ? baris.filter((b) => Number(b.site_id_efektif) === siteId)
        : baris;

      const personel = tersaring.map((b) => {
        const status = statusKartu(b, izinHariIni.has(b.user_id));
        // Jam absen & selfie orang lain hanya untuk yang berizin melihat
        // seluruh absensi. Nama, site, dan jam shift tetap terlihat karena
        // itu informasi jadwal regu, bukan catatan kehadiran pribadi.
        const detail = bolehLihatSemua || b.user_id === sayaId;
        return {
          userId: b.user_id,
          nama: b.full_name,
          /* ID yang dicetak di kartu; NIK kosong tidak dipaksakan menjadi "-". */
          idPegawai: b.nik || null,
          peran: b.role,
          site: b.site_name || null,
          fotoUrl: detail ? b.selfie_url || b.face_enrollment_url : b.face_enrollment_url,
          status,
          tanggal,
          shiftNama: b.shift_name || b.roster_shift_name || null,
          shiftMulai: b.shift_start_time || b.roster_start || null,
          shiftSelesai: b.shift_end_time || b.roster_end || null,
          absenMasuk: detail ? b.check_in_at : null,
          absenKeluar: detail ? b.check_out_at : null,
          menitTerlambat: detail ? b.minutes_late ?? null : null,
          /* Jujur ke aplikasi: jam absen disembunyikan, bukan "tidak ada". */
          detailDisembunyikan: !detail && Boolean(b.check_in_at),
        };
      });

      const ringkas = {
        total: personel.length,
        hadir: personel.filter((p) => p.status === "hadir").length,
        terlambat: personel.filter((p) => p.status === "terlambat").length,
        selesai: personel.filter((p) => p.status === "selesai").length,
        izin: personel.filter((p) => p.status === "izin").length,
        belum: personel.filter((p) => p.status === "belum").length,
      };

      res.json({ tanggal, bolehLihatDetail: bolehLihatSemua, ringkas, personel });
    },
  );

  /**
   * Personel TERDAFTAR di PT — menu tersendiri di aplikasi.
   *
   * Berbeda dengan daftar harian: tidak bergantung tanggal, memuat personel
   * yang belum disetujui dan yang dinonaktifkan (ditandai), karena gunanya
   * untuk memeriksa data keanggotaan, bukan kehadiran.
   */
  app.get(
    "/api/personel/terdaftar",
    requireAuth,
    requirePermission("monitoring.view"),
    (req: AuthenticatedRequest, res) => {
      // Super admin boleh melihat personel SEMUA PT sekaligus (companyId=semua).
      // Peran lain tetap terkunci ke PT-nya sendiri lewat resolveCompanyScope.
      const semuaPt = (req.user!.role === "super_admin" || req.user!.role === "pemantau") && req.query.companyId === "semua";
      const companyId = semuaPt ? null : resolveCompanyScope(req);
      const siteId = req.query.siteId ? Number(req.query.siteId) : null;
      // Nomor telepon & email adalah data pribadi: hanya untuk pengelola
      // pengguna, bukan untuk semua yang bisa membuka peta.
      const bolehLihatKontak = punyaIzin(req, "users.manage");

      const baris = db
        .prepare(
          `SELECT u.id, u.full_name, u.nik, u.role, u.phone, u.email, u.join_date,
                  u.approval_status, u.is_active, u.face_enrollment_url,
                  u.site_id, s.name AS site_name, u.company_id, c.name AS company_name,
                  (SELECT a.attendance_date FROM attendance_logs a
                    WHERE a.user_id = u.id AND a.company_id = u.company_id
                    ORDER BY a.attendance_date DESC LIMIT 1) AS absen_terakhir
             FROM users u
             LEFT JOIN sites s ON s.id = u.site_id
             LEFT JOIN companies c ON c.id = u.company_id
            WHERE (? IS NULL OR u.company_id = ?)
            ORDER BY u.is_active DESC, u.full_name ASC`,
        )
        .all(companyId, companyId) as Array<Record<string, unknown>>;

      const tersaring = siteId ? baris.filter((b) => Number(b.site_id) === siteId) : baris;

      const personel = tersaring.map((b) => ({
        userId: Number(b.id),
        nama: String(b.full_name || ""),
        idPegawai: (b.nik as string) || null,
        peran: String(b.role || ""),
        site: (b.site_name as string) || null,
        ptId: b.company_id == null ? null : Number(b.company_id),
        pt: (b.company_name as string) || null,
        fotoUrl: (b.face_enrollment_url as string) || null,
        telepon: bolehLihatKontak ? (b.phone as string) || null : null,
        email: bolehLihatKontak ? (b.email as string) || null : null,
        tanggalGabung: (b.join_date as string) || null,
        absenTerakhir: (b.absen_terakhir as string) || null,
        aktif: Number(b.is_active) === 1,
        statusPersetujuan: String(b.approval_status || ""),
      }));

      res.json({
        bolehLihatKontak,
        ringkas: {
          total: personel.length,
          aktif: personel.filter((p) => p.aktif).length,
          nonaktif: personel.filter((p) => !p.aktif).length,
          menunggu: personel.filter((p) => p.statusPersetujuan === "pending").length,
        },
        personel,
      });
    },
  );
}
