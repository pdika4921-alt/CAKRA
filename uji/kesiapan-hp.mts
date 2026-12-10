/**
 * Uji Modul 1.5 — deteksi merek HP & panduan kesiapan.
 * User-agent di bawah adalah contoh nyata WebView Android per merek,
 * mencakup semua perangkat uji di Bagian C.
 */
import { deteksiMerekHp, NAMA_MEREK, type MerekHp } from "../src/lib/kesiapan-hp.ts";

let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const KASUS: Array<{ ua: string; harap: MerekHp; label: string }> = [
  {
    label: "Redmi Note 12",
    harap: "xiaomi",
    ua: "Mozilla/5.0 (Linux; Android 13; 23021RAAEG Build/TKQ1.221114.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/119.0.0.0 Mobile Safari/537.36 XiaoMi/MiuiBrowser/13.0",
  },
  {
    label: "POCO X5",
    harap: "xiaomi",
    ua: "Mozilla/5.0 (Linux; Android 13; POCO X5 Pro 5G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  },
  {
    label: "OPPO A78",
    harap: "oppo",
    ua: "Mozilla/5.0 (Linux; Android 13; CPH2565) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Mobile Safari/537.36",
  },
  {
    label: "vivo Y36",
    harap: "vivo",
    ua: "Mozilla/5.0 (Linux; Android 13; vivo 1920) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/117.0.0.0 Mobile Safari/537.36 VivoBrowser/9.0",
  },
  {
    label: "realme C55",
    harap: "realme",
    ua: "Mozilla/5.0 (Linux; Android 13; RMX3710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36",
  },
  {
    label: "Infinix Hot 30",
    harap: "infinix",
    ua: "Mozilla/5.0 (Linux; Android 13; Infinix X6831) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36",
  },
  {
    label: "Samsung Galaxy A14 (Android murah)",
    harap: "samsung",
    ua: "Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36",
  },
  {
    label: "Samsung Galaxy S23",
    harap: "samsung",
    ua: "Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36",
  },
  {
    label: "TECNO Spark",
    harap: "tecno",
    ua: "Mozilla/5.0 (Linux; Android 12; TECNO KI5q) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Mobile Safari/537.36",
  },
  {
    label: "Huawei Nova",
    harap: "huawei",
    ua: "Mozilla/5.0 (Linux; Android 10; HUAWEI NOVA 5T) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/107.0.0.0 Mobile Safari/537.36 HuaweiBrowser/13.0",
  },
  {
    label: "HP merek tidak dikenal",
    harap: "lainnya",
    ua: "Mozilla/5.0 (Linux; Android 11; ABC-X100) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/100.0.0.0 Mobile Safari/537.36",
  },
  {
    label: "iPhone (jika versi iOS dibuat)",
    harap: "lainnya",
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1",
  },
];

console.log("--- 1.5 deteksi merek HP (perangkat uji Bagian C) ---");
for (const k of KASUS) {
  const dapat = deteksiMerekHp(k.ua);
  cek(`${k.label} -> ${NAMA_MEREK[k.harap]}`, dapat === k.harap, dapat === k.harap ? "" : `dapat=${dapat}`);
}

console.log("--- 1.5 setiap merek punya nama tampilan ---");
const semuaMerek: MerekHp[] = [
  "xiaomi", "oppo", "vivo", "realme", "infinix", "tecno", "samsung", "huawei", "lainnya",
];
for (const m of semuaMerek) {
  cek(`nama tampilan ${m}`, Boolean(NAMA_MEREK[m]) && NAMA_MEREK[m].length > 1, NAMA_MEREK[m]);
}

console.log(gagal === 0 ? "\n== SEMUA LULUS ==" : `\n== ${gagal} GAGAL ==`);
