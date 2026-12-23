/**
 * Alat Perbaikan (khusus Super Admin).
 *
 * Tujuannya: kendala sehari-hari ("perangkat ditolak", "kredensial tidak
 * valid", "menunggu persetujuan", wajah tertolak, dst.) bisa didiagnosis dan
 * dibereskan dari aplikasi — TANPA mengubah kode, menyentuh basis data
 * langsung, atau membangun ulang APK.
 *
 *   GET  /api/admin/perbaikan/cari?q=          cari akun lintas PT (email/NIK/nama)
 *   GET  /api/admin/perbaikan/pengguna/:id     diagnosa lengkap satu akun
 *   POST /api/admin/perbaikan/pengguna/:id/aksi { aksi }   jalankan perbaikan
 *   GET  /api/admin/perbaikan/ringkasan         pemeriksaan seluruh sistem
 *
 * Setiap aksi dicatat di audit log. Diagnosa mengikuti urutan pemeriksaan
 * yang sama dengan /api/auth/login supaya penyebab yang ditampilkan sama
 * dengan yang sebenarnya dialami pengguna.
 */
import type { Express, Response } from "express";
import type Database from "better-sqlite3";
import { hashPassword, type AuthenticatedRequest, type AuthUser } from "./auth.ts";
import { getSubscriptionState } from "./subscriptions.ts";

type Middleware = (req: AuthenticatedRequest, res: Response, next: () => void) => void;

export interface PerbaikanDeps {
  app: Express;
  db: Database.Database;
  requireAuth: Middleware;
  requireSuperAdmin: Middleware;
  logAudit: (
    companyId: number,
    actor: AuthUser | undefined,
    action: string,
    entityType: string,
    entityId: number | null,
    details: string,
  ) => void;
  /** Sandi sementara saat reset sandi (sama dengan bawaan Tambah Banyak). */
  sandiAwal: string;
}

export type TingkatCek = "ok" | "info" | "peringatan" | "masalah";
export type KodeAksi =
  | "aktifkan"
  | "setujui"
  | "reset_perangkat"
  | "reset_wajah"
  | "reset_sandi"
  | "keluarkan_sesi";

export interface HasilCek {
  kode: string;
  judul: string;
  tingkat: TingkatCek;
  pesan: string;
  aksi?: KodeAksi[];
}

const PERAN_LAPANGAN = new Set(["guard", "supervisor"]);
const AKSI_VALID: KodeAksi[] = ["aktifkan", "setujui", "reset_perangkat", "reset_wajah", "reset_sandi", "keluarkan_sesi"];

export function registerPerbaikan(deps: PerbaikanDeps) {
  const { app, db, requireAuth, requireSuperAdmin, logAudit, sandiAwal } = deps;

  const ambilPengguna = (id: number) =>
    db
      .prepare(
        `SELECT u.id, u.company_id, u.site_id, u.nik, u.full_name, u.email, u.phone, u.role,
                u.is_active, u.approval_status, u.password_hash, u.must_change_password,
                u.face_embedding,
                c.name AS company_name, s.name AS site_name, s.is_active AS site_aktif,
                s.location_source AS site_lokasi
           FROM users u
           LEFT JOIN companies c ON c.id = u.company_id
           LEFT JOIN sites s ON s.id = u.site_id
          WHERE u.id = ?`,
      )
      .get(id) as any;

  const jumlahSesiAktif = (userId: number) =>
    (
      db
        .prepare(`SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?`)
        .get(userId, Date.now()) as { n: number }
    ).n;

  const batalkanSesi = (userId: number, oleh: string, alasan: string) =>
    db
      .prepare(
        `UPDATE sessions SET revoked_at = datetime('now'), revoked_by_name = ?, revoke_reason = ?
          WHERE user_id = ? AND revoked_at IS NULL`,
      )
      .run(oleh, alasan, userId).changes;

  /** Diagnosa satu akun, diurutkan seperti pemeriksaan saat login. */
  function diagnosa(u: any): HasilCek[] {
    const hasil: HasilCek[] = [];
    const lapangan = PERAN_LAPANGAN.has(u.role);

    // 1. Status akun — diperiksa login sebelum sandi.
    if (u.approval_status === "pending") {
      hasil.push({
        kode: "persetujuan", judul: "Persetujuan akun", tingkat: "masalah",
        pesan: "Akun masih MENUNGGU PERSETUJUAN. Saat login muncul \"Akun Anda masih menunggu persetujuan Admin Perusahaan\".",
        aksi: ["setujui"],
      });
    } else if (u.approval_status === "rejected" || !u.is_active) {
      hasil.push({
        kode: "persetujuan", judul: "Status akun", tingkat: "masalah",
        pesan: u.approval_status === "rejected"
          ? "Pendaftaran akun pernah DITOLAK. Saat login muncul \"Akun dinonaktifkan\"."
          : "Akun NONAKTIF. Saat login muncul \"Akun dinonaktifkan\".",
        aksi: ["aktifkan"],
      });
    } else {
      hasil.push({ kode: "persetujuan", judul: "Status akun", tingkat: "ok", pesan: "Akun aktif dan sudah disetujui." });
    }

    // 2. NIK ganda: login memakai "email ATAU NIK", jadi NIK yang dipakai
    //    beberapa akun bisa membuat login NIK masuk ke akun lain.
    if (u.nik) {
      const ganda = db
        .prepare(`SELECT id, full_name FROM users WHERE nik = ? AND id <> ?`)
        .all(String(u.nik), u.id) as Array<{ id: number; full_name: string }>;
      if (ganda.length) {
        hasil.push({
          kode: "nik_ganda", judul: "NIK ganda", tingkat: "peringatan",
          pesan: `NIK ${u.nik} juga dipakai: ${ganda.map((g) => `${g.full_name} (#${g.id})`).join(", ")}. Minta pengguna login memakai EMAIL, lalu perbaiki NIK lewat Pengaturan → Akun → Edit.`,
        });
      }
    }

    // 3. Kata sandi.
    if (!u.password_hash) {
      hasil.push({
        kode: "sandi", judul: "Kata sandi", tingkat: "masalah",
        pesan: "Akun belum punya kata sandi, sehingga tidak bisa login dengan sandi.",
        aksi: ["reset_sandi"],
      });
    } else {
      hasil.push({
        kode: "sandi", judul: "Kata sandi", tingkat: u.must_change_password ? "info" : "ok",
        pesan: (u.must_change_password
          ? "Wajib ganti sandi saat masuk berikutnya (sandi awal belum diganti). "
          : "Sandi sudah diatur. ") +
          "Bila pengguna lupa sandi atau muncul \"Email/NIK atau kata sandi salah\", reset ke sandi sementara.",
        aksi: ["reset_sandi"],
      });
    }

    // 4. Ikatan perangkat (hanya ditegakkan untuk petugas & kepala regu).
    const perangkat = db
      .prepare(
        `SELECT device_model, bound_at, last_seen_at FROM user_devices
          WHERE user_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1`,
      )
      .get(u.id) as { device_model: string; bound_at: string; last_seen_at: string } | undefined;
    if (!lapangan) {
      hasil.push({
        kode: "perangkat", judul: "Ikatan perangkat", tingkat: "ok",
        pesan: "Peran ini tidak dikunci ke satu perangkat.",
      });
    } else if (perangkat) {
      hasil.push({
        kode: "perangkat", judul: "Ikatan perangkat", tingkat: "info",
        pesan: `Terikat ke "${perangkat.device_model}" sejak ${perangkat.bound_at} (terakhir dipakai ${perangkat.last_seen_at}). ` +
          "Bila muncul \"Perangkat ditolak: akun terikat pada perangkat …\" (ganti HP, pindah dari Chrome ke APK, atau APK dipasang ulang), reset perangkat lalu minta pengguna login LANGSUNG dari HP & aplikasi yang akan dipakai.",
        aksi: ["reset_perangkat"],
      });
    } else {
      hasil.push({
        kode: "perangkat", judul: "Ikatan perangkat", tingkat: "ok",
        pesan: "Belum terikat. Perangkat pertama yang berhasil login akan langsung terikat.",
      });
    }

    // 5. Langganan PT (super admin tidak terkena kunci).
    if (u.role !== "super_admin") {
      const lg = getSubscriptionState(Number(u.company_id));
      if (lg.locked) {
        hasil.push({
          kode: "langganan", judul: "Langganan PT", tingkat: "masalah",
          pesan: `Langganan ${u.company_name || "PT"} sudah berakhir, semua menu terkunci. Perpanjang lewat menu Langganan (Super Admin).`,
        });
      } else if (lg.status === "grace") {
        hasil.push({
          kode: "langganan", judul: "Langganan PT", tingkat: "peringatan",
          pesan: `Langganan ${u.company_name || "PT"} dalam masa tenggang; akan terkunci bila tidak diperpanjang.`,
        });
      } else {
        hasil.push({ kode: "langganan", judul: "Langganan PT", tingkat: "ok", pesan: "Langganan PT aktif." });
      }
    }

    // 6. Wajah (APK meminta scan wajah sebelum boleh dipakai).
    if (lapangan) {
      const adaWajah = Boolean(u.face_embedding && String(u.face_embedding).length > 10);
      hasil.push({
        kode: "wajah", judul: "Data wajah", tingkat: adaWajah ? "ok" : "info",
        pesan: adaWajah
          ? "Wajah sudah terdaftar. Bila absen selalu \"wajah tidak cocok\" atau wajah terdaftar salah orang, reset wajah — pengguna scan ulang saat masuk."
          : "Belum scan wajah; APK akan memintanya saat pengguna masuk.",
        aksi: adaWajah ? ["reset_wajah"] : undefined,
      });
    }

    // 7. Site penugasan.
    if (lapangan) {
      if (!u.site_id) {
        hasil.push({
          kode: "site", judul: "Site penugasan", tingkat: "masalah",
          pesan: "Belum punya site penugasan; absen & patroli tidak bisa dipakai. Atur lewat Pengaturan → Akun → Edit.",
        });
      } else if (!u.site_aktif) {
        hasil.push({
          kode: "site", judul: "Site penugasan", tingkat: "masalah",
          pesan: `Site "${u.site_name}" nonaktif. Pindahkan pengguna ke site aktif lewat Pengaturan → Akun → Edit.`,
        });
      } else if (!u.site_lokasi || u.site_lokasi === "pending_gps") {
        hasil.push({
          kode: "site", judul: "Site penugasan", tingkat: "peringatan",
          pesan: `Titik GPS site "${u.site_name}" belum ditandai dari lokasi asli; penanda "di luar geofence" belum bisa dipercaya. Tandai di Pengaturan → Tambah PT/Site.`,
        });
      } else {
        hasil.push({ kode: "site", judul: "Site penugasan", tingkat: "ok", pesan: `Site "${u.site_name}" aktif dan titik GPS sudah ditandai.` });
      }
    }

    // 8. Master gaji (tanpa ini karyawan tidak ikut Generate Periode).
    if (lapangan) {
      const mg = db.prepare(`SELECT 1 FROM master_gaji_karyawan WHERE user_id = ?`).get(u.id);
      hasil.push({
        kode: "master_gaji", judul: "Master gaji", tingkat: mg ? "ok" : "peringatan",
        pesan: mg
          ? "Master gaji sudah diisi."
          : "Belum punya master gaji, jadi tidak ikut Generate Periode payroll. Isi di Payroll → Pengaturan Nilai → Master Gaji.",
      });
    }

    // 9. Sesi & login terakhir.
    const sesi = jumlahSesiAktif(u.id);
    const loginTerakhir = db
      .prepare(
        `SELECT created_at, details FROM audit_logs
          WHERE entity_type = 'user' AND entity_id = ? AND action = 'LOGIN_SUCCESS'
          ORDER BY id DESC LIMIT 1`,
      )
      .get(u.id) as { created_at: string; details: string } | undefined;
    hasil.push({
      kode: "sesi", judul: "Sesi & login terakhir", tingkat: "info",
      pesan: `${sesi} sesi aktif. ` +
        (loginTerakhir ? `Login berhasil terakhir: ${loginTerakhir.created_at} (UTC).` : "Belum pernah tercatat login berhasil.") +
        " Keluarkan semua sesi bila HP hilang/dipinjam orang lain atau aplikasi macet di akun lama.",
      aksi: sesi ? ["keluarkan_sesi"] : undefined,
    });

    return hasil;
  }

  const ringkasPengguna = (u: any) => ({
    id: u.id,
    full_name: u.full_name,
    email: u.email,
    nik: u.nik,
    role: u.role,
    company_id: u.company_id,
    company_name: u.company_name,
    site_name: u.site_name,
    is_active: u.is_active,
    approval_status: u.approval_status,
  });

  app.get("/api/admin/perbaikan/cari", requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const q = String(req.query.q || "").trim();
    if (q.length < 2) return res.json({ hasil: [] });
    const pola = `%${q.toLowerCase()}%`;
    const baris = db
      .prepare(
        `SELECT u.id, u.full_name, u.email, u.nik, u.role, u.company_id, u.is_active, u.approval_status,
                c.name AS company_name, s.name AS site_name
           FROM users u
           LEFT JOIN companies c ON c.id = u.company_id
           LEFT JOIN sites s ON s.id = u.site_id
          WHERE LOWER(u.email) LIKE ? OR u.nik LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(COALESCE(u.phone,'')) LIKE ?
          ORDER BY CASE WHEN LOWER(u.email) = ? THEN 0 ELSE 1 END, u.full_name COLLATE NOCASE
          LIMIT 25`,
      )
      .all(pola, `%${q}%`, pola, pola, q.toLowerCase());
    res.json({ hasil: baris.map(ringkasPengguna) });
  });

  app.get("/api/admin/perbaikan/pengguna/:id", requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const u = ambilPengguna(Number(req.params.id));
    if (!u) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
    res.json({ pengguna: ringkasPengguna(u), cek: diagnosa(u) });
  });

  app.post("/api/admin/perbaikan/pengguna/:id/aksi", requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const aksi = String(req.body?.aksi || "") as KodeAksi;
    if (!AKSI_VALID.includes(aksi)) return res.status(400).json({ error: "Aksi perbaikan tidak dikenal." });
    const u = ambilPengguna(Number(req.params.id));
    if (!u) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
    const saya = req.user!;
    if (u.id === saya.id && (aksi === "reset_sandi" || aksi === "keluarkan_sesi" || aksi === "reset_wajah")) {
      return res.status(400).json({ error: "Aksi ini tidak boleh dijalankan pada akun Anda sendiri." });
    }

    let pesan = "";
    let sandiSementara: string | undefined;
    const tx = db.transaction(() => {
      switch (aksi) {
        case "setujui":
          db.prepare(`UPDATE users SET approval_status = 'approved' WHERE id = ?`).run(u.id);
          pesan = "Akun disetujui. Pengguna sudah bisa login.";
          break;
        case "aktifkan":
          db.prepare(`UPDATE users SET is_active = 1, approval_status = 'approved' WHERE id = ?`).run(u.id);
          pesan = "Akun diaktifkan kembali.";
          break;
        case "reset_perangkat": {
          const n = db.prepare(`UPDATE user_devices SET is_active = 0 WHERE user_id = ? AND is_active = 1`).run(u.id).changes;
          pesan = n
            ? "Ikatan perangkat dilepas. Minta pengguna login LANGSUNG dari HP & aplikasi yang akan dipakai — perangkat pertama yang login akan terikat."
            : "Akun ini memang tidak sedang terikat ke perangkat mana pun.";
          break;
        }
        case "reset_wajah":
          db.prepare(`UPDATE users SET face_embedding = NULL, face_enrollment_url = NULL WHERE id = ?`).run(u.id);
          pesan = "Data wajah dihapus. Pengguna diminta scan wajah ulang saat masuk APK.";
          break;
        case "reset_sandi":
          db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?`).run(hashPassword(sandiAwal), u.id);
          batalkanSesi(u.id, saya.full_name, "Sandi direset Super Admin (Alat Perbaikan)");
          sandiSementara = sandiAwal;
          pesan = `Sandi direset ke sandi sementara "${sandiAwal}". Pengguna wajib menggantinya saat masuk.`;
          break;
        case "keluarkan_sesi": {
          const n = batalkanSesi(u.id, saya.full_name, "Dikeluarkan Super Admin (Alat Perbaikan)");
          pesan = `${n} sesi dikeluarkan. Pengguna harus login ulang.`;
          break;
        }
      }
      logAudit(
        Number(u.company_id),
        saya,
        `PERBAIKAN_${aksi.toUpperCase()}`,
        "user",
        u.id,
        `Alat Perbaikan: ${aksi} untuk ${u.full_name} (${u.email}).`,
      );
    });
    tx();
    const baru = ambilPengguna(u.id);
    res.json({ ok: true, pesan, sandiSementara, pengguna: ringkasPengguna(baru), cek: diagnosa(baru) });
  });

  /** Pemeriksaan seluruh sistem: daftar hal yang perlu ditindaklanjuti. */
  app.get("/api/admin/perbaikan/ringkasan", requireAuth, requireSuperAdmin, (_req: AuthenticatedRequest, res) => {
    type Contoh = { id?: number; label: string; pengguna?: boolean };
    const item: Array<{ kode: string; judul: string; tingkat: TingkatCek; jumlah: number; saran: string; contoh: Contoh[] }> = [];
    const tambah = (kode: string, judul: string, tingkat: TingkatCek, saran: string, contoh: Contoh[]) =>
      item.push({ kode, judul, tingkat, jumlah: contoh.length, saran, contoh: contoh.slice(0, 15) });

    const pengguna = (sql: string, ...args: unknown[]) =>
      (db.prepare(sql).all(...args) as any[]).map((r) => ({
        id: r.id, pengguna: true, label: `${r.full_name} · ${r.company_name || "-"}${r.extra ? ` · ${r.extra}` : ""}`,
      }));
    const dasar = `FROM users u LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN sites s ON s.id = u.site_id`;

    tambah("pending", "Akun menunggu persetujuan", "masalah",
      "Belum bisa login sama sekali. Buka akunnya lalu tekan Setujui.",
      pengguna(`SELECT u.id, u.full_name, c.name AS company_name ${dasar} WHERE u.approval_status = 'pending' ORDER BY u.id DESC`));

    tambah("nik_ganda", "NIK dipakai lebih dari satu akun", "peringatan",
      "Login pakai NIK bisa masuk ke akun yang salah. Perbaiki NIK di Pengaturan → Akun → Edit.",
      pengguna(
        `SELECT u.id, u.full_name, c.name AS company_name, u.nik AS extra ${dasar}
          WHERE u.nik IN (SELECT nik FROM users WHERE nik IS NOT NULL AND nik <> '' GROUP BY nik HAVING COUNT(*) > 1)
          ORDER BY u.nik, u.id`,
      ));

    tambah("tanpa_site", "Petugas tanpa site / site nonaktif", "masalah",
      "Absen & patroli tidak bisa dipakai. Atur site lewat Pengaturan → Akun → Edit.",
      pengguna(
        `SELECT u.id, u.full_name, c.name AS company_name ${dasar}
          WHERE u.role IN ('guard','supervisor') AND u.is_active = 1
            AND (u.site_id IS NULL OR s.id IS NULL OR s.is_active = 0)`,
      ));

    const situsTanpaGps = (db
      .prepare(
        `SELECT s.id, s.name, c.name AS company_name FROM sites s LEFT JOIN companies c ON c.id = s.company_id
          WHERE s.is_active = 1 AND (s.location_source IS NULL OR s.location_source = 'pending_gps')
          ORDER BY c.name, s.name`,
      )
      .all() as any[]).map((r) => ({ label: `${r.name} · ${r.company_name || "-"}` }));
    tambah("site_gps", "Site belum ditandai titik GPS-nya", "peringatan",
      "Penanda \"di luar geofence\" belum bisa dipercaya. Tandai dari lokasi asli di Pengaturan → Tambah PT/Site.",
      situsTanpaGps);

    const ptTerkunci: Contoh[] = [];
    for (const c of db.prepare(`SELECT id, name FROM companies ORDER BY name`).all() as any[]) {
      const st = getSubscriptionState(Number(c.id));
      if (st.locked || st.status === "grace") ptTerkunci.push({ label: `${c.name} · ${st.locked ? "TERKUNCI" : "masa tenggang"}` });
    }
    tambah("langganan", "Langganan PT berakhir / masa tenggang", "masalah",
      "Semua menu PT terkunci bila berakhir. Perpanjang di menu Langganan.", ptTerkunci);

    tambah("master_gaji", "Petugas tanpa master gaji", "peringatan",
      "Tidak ikut Generate Periode payroll. Isi di Payroll → Pengaturan Nilai → Master Gaji.",
      pengguna(
        `SELECT u.id, u.full_name, c.name AS company_name ${dasar}
          WHERE u.role IN ('guard','supervisor') AND u.is_active = 1 AND u.approval_status = 'approved'
            AND NOT EXISTS (SELECT 1 FROM master_gaji_karyawan mg WHERE mg.user_id = u.id)
          ORDER BY c.name, u.full_name`,
      ));

    tambah("belum_ganti_sandi", "Belum mengganti sandi awal", "info",
      "Biasanya belum pernah login. Bila mengaku tidak bisa masuk, reset sandi lalu kirim sandi sementara.",
      pengguna(
        `SELECT u.id, u.full_name, c.name AS company_name ${dasar}
          WHERE u.must_change_password = 1 AND u.is_active = 1 ORDER BY c.name, u.full_name`,
      ));

    tambah("belum_wajah", "Petugas belum scan wajah", "info",
      "APK meminta scan wajah saat pengguna masuk; tidak perlu tindakan kecuali ada keluhan.",
      pengguna(
        `SELECT u.id, u.full_name, c.name AS company_name ${dasar}
          WHERE u.role IN ('guard','supervisor') AND u.is_active = 1 AND u.approval_status = 'approved'
            AND (u.face_embedding IS NULL OR u.face_embedding = '') ORDER BY c.name, u.full_name`,
      ));

    res.json({ item, dibuat: new Date().toISOString() });
  });
}
