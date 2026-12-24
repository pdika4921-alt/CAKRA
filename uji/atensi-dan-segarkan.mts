/**
 * Pemeriksaan statis: atensi tampil + berbunyi + masuk notifikasi Android,
 * thread chat APK tidak tertutup bar judul, dan tarik-untuk-memuat-ulang
 * terpasang di layout APK.
 */
import fs from "fs";
let gagal = 0;
const cek = (nama: string, ok: boolean) => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}`);
};
const pusat = fs.readFileSync("src/components/patrol/patrol-round-center.tsx", "utf8");
cek("notifikasi atensi ikut ditampilkan", /TAMPIL_KINDS = new Set\(\[\.\.\.ESCALATION_KINDS, ATENSI_KIND\]\)/.test(pusat));
cek("atensi membunyikan suara", /n\.kind === ATENSI_KIND\)\) \{\s*playPatrolChime\(\)/.test(pusat));
cek("atensi selalu masuk notifikasi Android", /n\.kind === ATENSI_KIND \|\| document\.visibilityState !== "visible"/.test(pusat));
const css = fs.readFileSync("src/index.css", "utf8");
cek("thread chat memberi jarak setinggi bar judul", /\.lp-android-dashboard \.lp-chat-thread \{[^}]*padding: calc\(64px \+ var\(--app-safe-top\)/.test(css));
const layout = fs.readFileSync("src/pages/dashboard/layout.tsx", "utf8");
cek("tarik untuk memuat ulang dipasang di APK", /IS_ANDROID_BUILD \? <TarikSegarkan \/> : null/.test(layout));
const tarik = fs.readFileSync("src/components/dashboard/tarik-segarkan.tsx", "utf8");
cek("tarik tidak aktif di halaman peta", /lp-android-main--map/.test(tarik));
cek("muat ulang memakai bundel OTA bila siap", /terapkanWeb\(\)\.catch\(\(\) => window\.location\.reload\(\)\)/.test(tarik));
console.log(`\n${gagal === 0 ? "SEMUA UJI ATENSI & SEGARKAN LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
