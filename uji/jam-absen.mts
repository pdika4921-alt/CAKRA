/**
 * Jam absen di kartu shift harus dikonversi dari UTC.
 *
 * Server menyimpan check_in_at sebagai "YYYY-MM-DD HH:MM:SS" (UTC, tanpa
 * penanda zona). Bila teks itu langsung diberikan ke new Date(), browser
 * menganggapnya jam lokal HP sehingga di HP WIB jam masuk 06.52 tampil 23.52.
 */
import { readFileSync } from "node:fs";

let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const isi = readFileSync("src/pages/dashboard/attendance.tsx", "utf8");
const fungsi = isi.match(/const jamLokal = \(iso: string\) =>([\s\S]*?)\} \$\{timezone\}`;/)?.[1] ?? "";
cek("fungsi jamLokal ditemukan", fungsi.length > 0);
cek("jamLokal menambahkan 'Z' pada waktu SQLite tanpa zona", /replace\(" ", "T"\) \+ "Z"/.test(fungsi));

// Perilaku: rumus yang sama menghasilkan jam WIB yang benar.
const jam = (iso: string) =>
  new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z").toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  });
cek("'2026-12-25 23:52:00' (UTC) tampil 06.52 WIB", jam("2026-12-25 23:52:00") === "06.52", jam("2026-12-25 23:52:00"));
cek("ISO dengan Z tetap benar", jam("2026-12-25T23:52:00.000Z") === "06.52");

console.log(gagal ? `\n${gagal} uji GAGAL` : "\nSemua uji lulus");
process.exit(gagal ? 1 : 0);
