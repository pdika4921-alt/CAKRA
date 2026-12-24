/**
 * Pembaruan aplikasi tanpa membagikan APK manual.
 *
 * Dua jalur:
 *
 * 1. Pembaruan WEB (tampilan & logika) — tanpa APK baru.
 *    Saat deploy, VPS menjalankan `npm run build:ota` yang menghasilkan
 *    dist-apk/ (bundel mode android, sama persis dengan isi APK) beserta
 *    dist-apk/versi-web.json. HP membandingkan id bundelnya, lalu plugin
 *    Android "Pembaruan" mengunduh HANYA berkas yang berubah (dicek sha256)
 *    dan memakainya saat aplikasi dibuka berikutnya.
 *
 * 2. Pembaruan APK (perubahan native: izin, plugin Java, versi Capacitor).
 *    Super Admin mengunggah APK dari Pengaturan → Pembaruan. HP melihat
 *    versionCode lebih tinggi, menampilkan tombol "Update", mengunduh APK
 *    dan membuka pemasang Android.
 *
 *   GET  /api/pembaruan/cek?vc=&web=          publik: ada pembaruan apa?
 *   GET  /api/pembaruan/web/:id/<berkas>      publik: berkas bundel web
 *   GET  /api/pembaruan/apk/:nama             publik: berkas APK
 *   GET  /api/admin/pembaruan                 Super Admin: status
 *   POST /api/admin/pembaruan/apk/potongan    Super Admin: unggah potongan APK
 *   POST /api/admin/pembaruan/apk/selesai     Super Admin: terbitkan APK
 *   DELETE /api/admin/pembaruan/apk           Super Admin: tarik tawaran APK
 *
 * APK diunggah per potongan 8 MB supaya tidak terbentur batas
 * client_max_body_size Nginx (25 MB) — APK Cakra Guard sendiri ±23 MB.
 */
import crypto from "crypto";
import express, { type Express, type Response } from "express";
import fs from "fs";
import path from "path";
import type { AuthenticatedRequest, AuthUser } from "./auth.ts";

type Middleware = (req: AuthenticatedRequest, res: Response, next: () => void) => void;

export interface PembaruanDeps {
  app: Express;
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
}

/** Bundel web mode android hasil `npm run build:ota`. */
const DIR_WEB = path.resolve(process.cwd(), "dist-apk");
/** APK yang diunggah Super Admin + info.json. Tidak masuk git. */
const DIR_APK = path.resolve(process.cwd(), "pembaruan", "apk");
const DIR_SEMENTARA = path.resolve(process.cwd(), "pembaruan", "sementara");

interface VersiWeb {
  id: number;
  versi: string;
  minNative: number;
  dibuat: string;
}
interface BerkasWeb {
  p: string;
  h: string;
  u: number;
}
interface InfoApk {
  versionCode: number;
  versionName: string;
  catatan: string;
  wajib: boolean;
  berkas: string;
  ukuran: number;
  sha256: string;
  diunggah: string;
  oleh: string;
}

let cacheWeb: { mtime: number; versi: VersiWeb; berkas: BerkasWeb[]; total: number } | null = null;

function daftarBerkas(dir: string, akar = dir): string[] {
  const hasil: string[] = [];
  for (const entri of fs.readdirSync(dir, { withFileTypes: true })) {
    const penuh = path.join(dir, entri.name);
    if (entri.isDirectory()) hasil.push(...daftarBerkas(penuh, akar));
    else if (entri.isFile()) hasil.push(path.relative(akar, penuh).split(path.sep).join("/"));
  }
  return hasil;
}

function sha256Berkas(file: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/** Manifes bundel web; dihitung ulang hanya bila versi-web.json berubah. */
function bacaWeb() {
  const fileVersi = path.join(DIR_WEB, "versi-web.json");
  if (!fs.existsSync(fileVersi)) return null;
  const mtime = fs.statSync(fileVersi).mtimeMs;
  if (cacheWeb && cacheWeb.mtime === mtime) return cacheWeb;
  try {
    const versi = JSON.parse(fs.readFileSync(fileVersi, "utf8")) as VersiWeb;
    if (!Number.isFinite(versi.id) || !fs.existsSync(path.join(DIR_WEB, "index.html"))) return null;
    let total = 0;
    const berkas = daftarBerkas(DIR_WEB)
      .filter((p) => p !== "versi-web.json")
      .map((p) => {
        const penuh = path.join(DIR_WEB, p);
        const u = fs.statSync(penuh).size;
        total += u;
        return { p, h: sha256Berkas(penuh), u };
      });
    cacheWeb = { mtime, versi, berkas, total };
    return cacheWeb;
  } catch (e) {
    console.error("[pembaruan] gagal membaca bundel web:", e);
    return null;
  }
}

function bacaApk(): InfoApk | null {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(DIR_APK, "info.json"), "utf8")) as InfoApk;
    if (!fs.existsSync(path.join(DIR_APK, info.berkas))) return null;
    return info;
  } catch {
    return null;
  }
}

export function registerPembaruan(deps: PembaruanDeps) {
  const { app, requireAuth, requireSuperAdmin, logAudit } = deps;

  app.get("/api/pembaruan/cek", (req, res) => {
    const vc = Number(req.query.vc) || 0;
    const webSekarang = Number(req.query.web) || 0;
    res.setHeader("Cache-Control", "no-store");

    const apk = bacaApk();
    const tawaranApk =
      apk && apk.versionCode > vc
        ? {
            versionCode: apk.versionCode,
            versionName: apk.versionName,
            catatan: apk.catatan,
            wajib: apk.wajib,
            ukuran: apk.ukuran,
            sha256: apk.sha256,
            url: `/api/pembaruan/apk/${encodeURIComponent(apk.berkas)}`,
          }
        : null;

    const web = bacaWeb();
    const tawaranWeb =
      web && web.versi.id > webSekarang && vc >= web.versi.minNative
        ? {
            id: web.versi.id,
            versi: web.versi.versi,
            dibuat: web.versi.dibuat,
            dasarUrl: `/api/pembaruan/web/${web.versi.id}/`,
            total: web.total,
            berkas: web.berkas,
          }
        : null;

    res.json({ web: tawaranWeb, apk: tawaranApk });
  });

  // Berkas bundel web. Hanya id yang sedang aktif yang dilayani, supaya HP
  // tidak mencampur berkas dari dua build berbeda.
  const statikWeb = express.static(DIR_WEB, { index: false, dotfiles: "ignore", maxAge: "1h" });
  app.use("/api/pembaruan/web/:id", (req, res, next) => {
    const web = bacaWeb();
    if (!web || String(web.versi.id) !== req.params.id) {
      res.status(404).json({ error: "Bundel tidak ditemukan." });
      return;
    }
    statikWeb(req, res, () => res.status(404).json({ error: "Berkas tidak ditemukan." }));
  });

  app.use(
    "/api/pembaruan/apk",
    express.static(DIR_APK, {
      index: false,
      dotfiles: "ignore",
      setHeaders: (res, file) => {
        if (file.endsWith(".apk")) res.setHeader("Content-Type", "application/vnd.android.package-archive");
      },
    }),
  );

  app.get("/api/admin/pembaruan", requireAuth, requireSuperAdmin, (_req, res) => {
    const web = bacaWeb();
    res.json({
      web: web
        ? { ...web.versi, jumlahBerkas: web.berkas.length, total: web.total }
        : null,
      apk: bacaApk(),
    });
  });

  // Potongan APK: body mentah, ?unggah=<id acak>&ke=<nomor potongan mulai 0>
  app.post(
    "/api/admin/pembaruan/apk/potongan",
    requireAuth,
    requireSuperAdmin,
    express.raw({ type: "*/*", limit: "12mb" }),
    (req, res) => {
      const idUnggah = String(req.query.unggah || "");
      const ke = Number(req.query.ke);
      if (!/^[a-z0-9]{8,40}$/i.test(idUnggah) || !Number.isInteger(ke) || ke < 0) {
        res.status(400).json({ error: "Parameter unggah tidak valid." });
        return;
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: "Potongan kosong." });
        return;
      }
      fs.mkdirSync(DIR_SEMENTARA, { recursive: true });
      const file = path.join(DIR_SEMENTARA, `${idUnggah}.part`);
      const ukuranSekarang = fs.existsSync(file) ? fs.statSync(file).size : 0;
      if (ke === 0 && ukuranSekarang > 0) fs.truncateSync(file, 0);
      fs.appendFileSync(file, req.body);
      res.json({ ok: true, ukuran: fs.statSync(file).size });
    },
  );

  app.post("/api/admin/pembaruan/apk/selesai", requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const { unggah, versionCode, versionName, catatan, wajib } = (req.body || {}) as Record<string, unknown>;
    const idUnggah = String(unggah || "");
    const vc = Number(versionCode);
    const vn = String(versionName || "").trim();
    if (!/^[a-z0-9]{8,40}$/i.test(idUnggah)) {
      res.status(400).json({ error: "Id unggah tidak valid." });
      return;
    }
    if (!Number.isInteger(vc) || vc <= 0 || !/^[0-9][0-9A-Za-z.\-]{0,30}$/.test(vn)) {
      res.status(400).json({ error: "versionCode / versionName tidak valid." });
      return;
    }
    const sementara = path.join(DIR_SEMENTARA, `${idUnggah}.part`);
    if (!fs.existsSync(sementara)) {
      res.status(400).json({ error: "Berkas unggahan tidak ditemukan. Ulangi unggah." });
      return;
    }
    const isi = fs.readFileSync(sementara);
    // APK adalah arsip ZIP: harus diawali "PK\x03\x04".
    if (isi.length < 1024 || isi.readUInt32LE(0) !== 0x04034b50) {
      fs.rmSync(sementara, { force: true });
      res.status(400).json({ error: "Berkas bukan APK yang valid." });
      return;
    }
    const lama = bacaApk();
    if (lama && vc < lama.versionCode) {
      res.status(400).json({ error: `versionCode ${vc} lebih rendah dari APK yang sudah terbit (${lama.versionCode}).` });
      return;
    }

    fs.mkdirSync(DIR_APK, { recursive: true });
    const namaBerkas = `cakra-guard-v${vn}-vc${vc}.apk`;
    fs.renameSync(sementara, path.join(DIR_APK, namaBerkas));
    const info: InfoApk = {
      versionCode: vc,
      versionName: vn,
      catatan: String(catatan || "").slice(0, 1000),
      wajib: Boolean(wajib),
      berkas: namaBerkas,
      ukuran: isi.length,
      sha256: crypto.createHash("sha256").update(isi).digest("hex"),
      diunggah: new Date().toISOString(),
      oleh: req.user?.full_name || req.user?.email || "",
    };
    fs.writeFileSync(path.join(DIR_APK, "info.json"), JSON.stringify(info, null, 2));
    // Hapus APK lama supaya disk VPS tidak penuh.
    for (const f of fs.readdirSync(DIR_APK)) {
      if (f.endsWith(".apk") && f !== namaBerkas) fs.rmSync(path.join(DIR_APK, f), { force: true });
    }
    logAudit(req.user!.company_id, req.user, "pembaruan.apk_terbit", "app", vc, `APK ${vn} (vc${vc}) diterbitkan`);
    res.json({ ok: true, apk: info });
  });

  app.delete("/api/admin/pembaruan/apk", requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const info = bacaApk();
    fs.rmSync(path.join(DIR_APK, "info.json"), { force: true });
    if (info) {
      logAudit(req.user!.company_id, req.user, "pembaruan.apk_tarik", "app", info.versionCode, `Tawaran APK ${info.versionName} ditarik`);
    }
    res.json({ ok: true });
  });
}
