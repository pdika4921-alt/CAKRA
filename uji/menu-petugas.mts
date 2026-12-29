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
const menuBersama = fs.readFileSync("src/lib/menu-beranda.ts", "utf8");
cek("menu Beranda bersama memakai saringan menu petugas", /menuTersembunyi\(role, key\)/.test(menuBersama));
const beranda = fs.readFileSync("src/pages/dashboard/android-beranda.tsx", "utf8");
cek("beranda APK memakai menu bersama", beranda.includes("daftarMenuBeranda(role, can)"));
const ringkasan = fs.readFileSync("src/pages/dashboard/overview.tsx", "utf8");
for (const peran of ["super_admin", "owner", "company_admin", "supervisor", "guard"]) {
  if (!FITUR_KASBON) cek(`${peran}: menu Kasbon disembunyikan`, menuTersembunyi(peran, "/dashboard/kasbon"));
}
cek("beranda web memakai menu bersama yang sama dengan APK", ringkasan.includes("daftarMenuBeranda(user.role, can)"));
// Sidebar web memuat semua menu Beranda APK dengan nama yang sama.
const { daftarMenuBeranda } = await import("../src/lib/menu-beranda.ts");
const semuaIzin = () => true;
for (const m of daftarMenuBeranda("super_admin", semuaIzin)) {
  const nav = NAV_ITEMS.find((i) => i.to === m.to);
  cek(`sidebar web punya ${m.to} bernama sama`, Boolean(nav) && nav!.label === m.label, `${nav?.label} vs ${m.label}`);
}
console.log(`\n${gagal === 0 ? "SEMUA UJI MENU PETUGAS LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
