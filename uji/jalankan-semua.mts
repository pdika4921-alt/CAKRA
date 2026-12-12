/**
 * Penjalan semua uji otomatis.
 *
 * Menyalakan server uji di port terpisah (TIDAK mengganggu server yang sedang
 * dipakai), menjalankan seluruh berkas uji, lalu mematikan server itu kembali.
 *
 * Pakai:  npm run uji
 */
import { spawn, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { createServer } from "node:net";

const berkas = readdirSync("uji")
  .filter((f) => f.endsWith(".mts") && f !== "jalankan-semua.mts")
  .sort();

/**
 * Mencari port yang BENAR-BENAR bebas.
 *
 * Penting: bila port sudah dipakai server Cakra Guard lain (mis. sisa sesi
 * sebelumnya), uji akan menyambung ke server itu dan menguji kode LAMA —
 * hasilnya gagal/berhasil tanpa alasan yang jelas. Karena itu port diperiksa
 * dengan benar-benar mengikatnya, bukan dengan memanggil /api/health (server
 * lama juga menjawab 200).
 */
async function portBebas(port: number): Promise<boolean> {
  // PENTING: mengikat 0.0.0.0, bukan 127.0.0.1.
  // Server Node mengikat 0.0.0.0. Di Windows, mengikat 127.0.0.1 pada port
  // yang sudah dipakai 0.0.0.0 kadang BERHASIL, sehingga port yang sebenarnya
  // terpakai dianggap bebas — lalu uji menyambung ke server lama dan menguji
  // kode yang sudah tidak berlaku.
  const ikat = (host: string) =>
    new Promise<boolean>((selesai) => {
      const uji = createServer();
      uji.once("error", () => selesai(false));
      uji.once("listening", () => uji.close(() => selesai(true)));
      uji.listen(port, host);
    });
  return (await ikat("0.0.0.0")) && (await ikat("127.0.0.1"));
}

async function cariPort(): Promise<number> {
  if (process.env.PORT_UJI) {
    const diminta = Number(process.env.PORT_UJI);
    if (!(await portBebas(diminta))) {
      console.error(
        `Port ${diminta} sudah dipakai proses lain. Hentikan proses itu atau pakai PORT_UJI lain.`,
      );
      process.exit(1);
    }
    return diminta;
  }
  // Rentang tinggi supaya tidak bertabrakan dengan server dev (3001) dan
  // Vite (5173/24678).
  for (let port = 4310; port <= 4360; port++) {
    if (await portBebas(port)) return port;
  }
  console.error("Tidak ada port bebas di rentang 4310–4360 untuk server uji.");
  process.exit(1);
}

const PORT = String(await cariPort());
const BASE = `http://127.0.0.1:${PORT}`;

console.log(`Menyalakan server uji di port ${PORT}…`);
const server = spawn("npx", ["tsx", "server/index.ts"], {
  env: { ...process.env, PORT, NODE_ENV: "development" },
  stdio: "ignore",
  shell: true,
});

/**
 * Mematikan server uji BESERTA anak-anaknya.
 *
 * Server di-spawn dengan shell: true, sehingga server.kill() di Windows hanya
 * mematikan cmd.exe pembungkusnya — proses "node tsx server/index.ts" di
 * dalamnya tetap hidup, menahan port HMR 24678, lalu membuat server uji pada
 * jalan BERIKUTNYA mati di tengah jalan. Gejalanya menyesatkan: berkas uji
 * tampak gagal di titik yang berubah-ubah padahal kodenya tidak bermasalah.
 */
function hentikanServer() {
  if (server.pid === undefined) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  server.kill();
}

/** Menunggu server siap, bukan menebak dengan jeda tetap. */
async function tungguSiap(batasDetik = 60): Promise<boolean> {
  for (let i = 0; i < batasDetik; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return true;
    } catch {
      /* belum siap */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

const siap = await tungguSiap();
if (!siap) {
  console.error(`Server uji tidak siap di ${BASE}. Uji dibatalkan.`);
  hentikanServer();
  process.exit(1);
}

// Pastikan yang menjawab adalah server yang BARU dinyalakan, bukan proses
// lama yang entah bagaimana masih memegang port itu. uptime besar = server
// lain, dan mengujinya berarti menguji kode yang sudah tidak berlaku.
try {
  const info = (await (await fetch(`${BASE}/api/health`)).json()) as {
    uptimeSeconds?: number;
  };
  if (Number(info.uptimeSeconds) > 120) {
    console.error(
      `Port ${PORT} dijawab server lain (sudah hidup ${info.uptimeSeconds}s). ` +
        "Uji dibatalkan supaya tidak menguji kode lama.",
    );
    hentikanServer();
    process.exit(1);
  }
} catch {
  // Bila /api/health tidak memberi uptime, lanjutkan saja.
}

let totalLulus = 0;
let totalGagal = 0;
const ringkasan: Array<{ nama: string; lulus: number; gagal: number }> = [];

for (const f of berkas) {
  const hasil = spawnSync("npx", ["tsx", `uji/${f}`], {
    env: { ...process.env, PORT_UJI: PORT },
    encoding: "utf8",
    shell: true,
  });
  const keluaran = `${hasil.stdout || ""}${hasil.stderr || ""}`;
  const lulus = (keluaran.match(/^LULUS/gm) || []).length;
  const gagal = (keluaran.match(/^GAGAL/gm) || []).length;
  totalLulus += lulus;
  totalGagal += gagal;
  ringkasan.push({ nama: f, lulus, gagal });

  console.log(`\n### ${f} — ${lulus} lulus / ${gagal} gagal`);
  // Hanya baris gagal yang dicetak penuh, supaya keluaran tetap terbaca.
  for (const baris of keluaran.split("\n")) {
    if (baris.startsWith("GAGAL")) console.log(`  ${baris}`);
  }
  // Error tak tertangani (uji berhenti di tengah) juga harus terlihat.
  if (hasil.status !== 0 && gagal === 0) {
    totalGagal += 1;
    console.log(`  BERHENTI: ${keluaran.split("\n").slice(-12).join("\n  ")}`);
  }
}

hentikanServer();

console.log("\n==================== RINGKASAN ====================");
for (const r of ringkasan) {
  console.log(`${r.gagal === 0 ? "✓" : "✗"} ${r.nama.padEnd(28)} ${r.lulus} lulus / ${r.gagal} gagal`);
}
console.log(`\nTOTAL: ${totalLulus} lulus / ${totalGagal} gagal`);
process.exit(totalGagal === 0 ? 0 : 1);
