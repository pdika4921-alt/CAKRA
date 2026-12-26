/**
 * Uji "Tren 7 hari" pada /api/dashboard/overview memakai data asli:
 * tiap titik harus sama dengan hitungan langsung dari database (tanggal WIB),
 * dan scan patroli baru hari ini harus ikut terhitung di titik terakhir.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";
import { tanggalDiZona } from "../server/attendance-shift.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
const FP = "uji-tren-mingguan";
const KUNCI = `uji-tren-${crypto.randomUUID()}`;
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const owner = db.prepare(`SELECT id, company_id, role FROM users WHERE role = 'owner' AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;
const site = owner
  ? (db.prepare(`SELECT id FROM sites WHERE company_id = ? ORDER BY id LIMIT 1`).get(owner.company_id) as any)
  : null;
// Checkpoint sementara khusus uji ini (dihapus di akhir).
const cp = site
  ? {
      id: Number(
        db.prepare(
          `INSERT INTO checkpoints (company_id, site_id, code, name, qr_secret, lat, lng, radius_m, sequence_order, is_active)
           VALUES (?, ?, ?, 'Uji Tren', ?, 0, 0, 50, 99, 0)`,
        ).run(owner.company_id, site.id, KUNCI, KUNCI).lastInsertRowid,
      ),
      site_id: site.id,
    }
  : null;

async function tren(tok: string) {
  const r = await fetch(`${BASE}/api/dashboard/overview`, { headers: { Authorization: `Bearer ${tok}` } });
  return { status: r.status, body: (await r.json()) as any };
}

try {
  cek("data uji tersedia (owner + site)", Boolean(owner && cp));
  if (owner && cp) {
    const sid = crypto.randomUUID();
    db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
      .run(sid, owner.id, FP, Date.now() + 3600_000);
    const tok = signSessionToken({ sessionId: sid, userId: owner.id, companyId: owner.company_id, role: owner.role });

    const awal = await tren(tok);
    const t1 = awal.body?.weeklyTrend ?? [];
    cek("overview 200 dan tren berisi 7 hari", awal.status === 200 && t1.length === 7);
    const tanggal = Array.from({ length: 7 }, (_, i) => tanggalDiZona("Asia/Jakarta", i - 6));
    cek("tanggal tren = 7 hari terakhir WIB, berakhir hari ini", JSON.stringify(t1.map((x: any) => x.date)) === JSON.stringify(tanggal), t1.map((x: any) => x.date).join(","));

    let cocok = true;
    for (const titik of t1) {
      const p = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(status='on_time'),0) tepat FROM patrol_logs WHERE company_id = ? AND date(scanned_at,'+7 hours') = ?`).get(owner.company_id, titik.date) as any;
      const i = (db.prepare(`SELECT COUNT(*) c FROM incidents WHERE company_id = ? AND date(occurred_at,'+7 hours') = ?`).get(owner.company_id, titik.date) as any).c;
      const kep = p.total > 0 ? Math.round((p.tepat / p.total) * 100) : 0;
      if (titik.patroli !== p.total || titik.insiden !== i || titik.kepatuhan !== kep) cocok = false;
    }
    cek("tiap titik (patroli, kepatuhan, insiden) sama dengan hitungan database", cocok);

    const sebelum = t1[6]?.patroli ?? 0;
    db.prepare(
      `INSERT INTO patrol_logs (company_id, site_id, user_id, checkpoint_id, idempotency_key, scanned_at, lat, lng, distance_m, status)
       VALUES (?, ?, ?, ?, ?, datetime('now'), 0, 0, 0, 'on_time')`,
    ).run(owner.company_id, cp.site_id, owner.id, cp.id, KUNCI);
    const akhir = await tren(tok);
    const t2 = akhir.body?.weeklyTrend ?? [];
    cek("scan patroli baru hari ini menambah titik hari ini", t2[6]?.patroli === sebelum + 1, `${sebelum} -> ${t2[6]?.patroli}`);
    cek("titik hari sebelumnya tidak berubah", JSON.stringify(t1.slice(0, 6)) === JSON.stringify(t2.slice(0, 6)));
  }
} finally {
  db.prepare("DELETE FROM patrol_logs WHERE idempotency_key = ?").run(KUNCI);
  db.prepare("DELETE FROM checkpoints WHERE code = ?").run(KUNCI);
  db.prepare("DELETE FROM sessions WHERE device_fingerprint = ?").run(FP);
  db.close();
}
console.log(gagal ? `\n${gagal} uji GAGAL` : "\nSemua uji lulus");
process.exit(gagal ? 1 : 0);
