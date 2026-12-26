/**
 * Akun petugas (guard) tidak melihat menu Statistik, Laporan, Kasbon,
 * Payroll — walau izinnya ada. Peran lain tetap melihatnya.
 */
import fs from "fs";
import { NAV_ITEMS, canSeeNavItem, menuTersembunyi } from "../src/lib/dashboard-nav.ts";
import { FITUR_KASBON } from "../src/lib/fitur.ts";


let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
const izinPenuh = { "payroll.self": true, "kasbon.self": true, "reports.view": true, "dashboard.view": true } as Record<string, boolean>;
for (const to of ["/dashboard/summary", "/dashboard/reports", "/dashboard/kasbon", "/dashboard/payroll"]) {
  cek(`guard: ${to} disembunyikan`, menuTersembunyi("guard", to));
  // Kasbon disembunyikan untuk SEMUA peran selama FITUR_KASBON mati.
  if (to === "/dashboard/kasbon" && !FITUR_KASBON) cek(`supervisor: ${to} ikut disembunyikan (FITUR_KASBON mati)`, menuTersembunyi("supervisor", to));
  else cek(`supervisor: ${to} tetap tampil`, !menuTersembunyi("supervisor", to));
  const item = NAV_ITEMS.find((i) => i.to === to);
  if (item) cek(`sidebar guard tanpa ${to}`, !canSeeNavItem(item, "guard", izinPenuh));
}
const beranda = fs.readFileSync("src/pages/dashboard/android-beranda.tsx", "utf8");
cek("beranda APK memakai saringan menu petugas", /menuTersembunyi\(role, key\)/.test(beranda));
const ringkasan = fs.readFileSync("src/pages/dashboard/overview.tsx", "utf8");
for (const peran of ["super_admin", "owner", "company_admin", "supervisor", "guard"]) {
  if (!FITUR_KASBON) cek(`${peran}: menu Kasbon disembunyikan`, menuTersembunyi(peran, "/dashboard/kasbon"));
}
cek("ringkasan web memakai saringan menu petugas", /menuTersembunyi\(user\.role, action\.to\)/.test(ringkasan));
console.log(`\n${gagal === 0 ? "SEMUA UJI MENU PETUGAS LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
