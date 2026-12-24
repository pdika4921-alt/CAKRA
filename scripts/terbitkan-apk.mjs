#!/usr/bin/env node
/**
 * Menerbitkan hasil build Gradle ke folder apk/.
 *
 * ADA SEBABNYA skrip ini dibuat: hasil build sebelumnya hanya disalin ke nama
 * berversi (cakra-guard-v1.1.3-12des-vc9.apk), sementara berkas generik
 * apk/cakra-guard.apk — yang dicontohkan scripts/check-apk.mjs dan paling
 * masuk akal untuk dicopy ke HP — tertinggal di build lama. Akibatnya APK lama
 * terpasang berkali-kali dan perubahan tampak "tidak ada sama sekali".
 *
 * Karena itu setiap build rilis sekarang MENIMPA nama generik juga.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const akar = join(dirname(fileURLToPath(import.meta.url)), "..");
const sumber = join(akar, "android/app/build/outputs/apk/release/app-release.apk");
if (!existsSync(sumber)) {
  console.error(`Tidak menemukan hasil build: ${sumber}`);
  console.error("Jalankan `npm run apk:release` lebih dulu.");
  process.exit(1);
}

const gradle = readFileSync(join(akar, "android/app/build.gradle"), "utf8");
const versionName = /versionName\s+"([^"]+)"/.exec(gradle)?.[1] ?? "0.0.0";
const versionCode = /versionCode\s+(\d+)/.exec(gradle)?.[1] ?? "0";

const tujuan = join(akar, "apk");
mkdirSync(tujuan, { recursive: true });

const berversi = `cakra-guard-v${versionName}-vc${versionCode}.apk`;
for (const nama of ["cakra-guard.apk", berversi]) {
  copyFileSync(sumber, join(tujuan, nama));
  console.log(`apk/${nama}`);
}
console.log(
  `\nversionName ${versionName} · versionCode ${versionCode}\n` +
    "Pasang apk/cakra-guard.apk ke HP. Periksa dengan: npm run apk:check\n\n" +
    "Tidak perlu share APK lewat WA: unggah berkas di atas lewat\n" +
    "Pengaturan → Pembaruan (Super Admin). HP akan melihat tombol Update.\n" +
    "Ingat: perubahan native → naikkan MIN_NATIVE_CODE di src/lib/app-version.ts.",
);
