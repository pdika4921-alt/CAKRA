/**
 * Barcode lama yang tercatat di PT yang salah (dibuat Super Admin untuk site
 * PT lain sebelum perbaikan pilih PT -> site) harus dipindah ke PT pemilik
 * site saat server start. Tanpa ini petugas site itu tidak menerima barcode
 * di HP-nya dan setiap scan dijawab "Barcode tidak dikenali".
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";

let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
const raw = new Database("data/patroli.db");
const site = raw.prepare(`SELECT id, company_id FROM sites WHERE company_id <> 1 ORDER BY id LIMIT 1`).get() as any;
const kode = `UJIPTB-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
let id = 0;
try {
  cek("data uji tersedia (site di PT selain 1)", Boolean(site));
  if (site) {
    id = Number(
      raw.prepare(
        `INSERT INTO checkpoints (company_id, site_id, code, name, qr_secret, lat, lng, location_source)
         VALUES (1, ?, ?, 'Uji PT salah', 'rahasia', -6.2, 106.8, 'device_gps')`,
      ).run(site.id, kode).lastInsertRowid,
    );
    // Memuat modul database menjalankan migrasi start-up yang sama dengan server.
    const { initDatabase } = await import("../server/db.ts");
    initDatabase();
    const row = raw.prepare(`SELECT company_id FROM checkpoints WHERE id = ?`).get(id) as any;
    cek("barcode dipindah ke PT pemilik site", Number(row?.company_id) === Number(site.company_id), `company_id=${row?.company_id} harap=${site.company_id}`);
    const salah = raw.prepare(
      `SELECT COUNT(*) AS n FROM checkpoints c JOIN sites s ON s.id = c.site_id WHERE c.company_id <> s.company_id`,
    ).get() as any;
    cek("tidak ada lagi barcode di PT yang salah", Number(salah.n) === 0, `n=${salah.n}`);
  }
} finally {
  if (id) raw.prepare(`DELETE FROM checkpoints WHERE id = ?`).run(id);
}
console.log(`\n${gagal === 0 ? "SEMUA UJI PERBAIKAN PT BARCODE LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
