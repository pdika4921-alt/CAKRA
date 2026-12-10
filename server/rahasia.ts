/**
 * Penyimpanan rahasia terenkripsi (token bot Telegram, API key AI).
 *
 * Aturan Bagian A2 proyek ini: "Rahasia hanya disimpan di server/secret,
 * tidak pernah dikirim ke aplikasi HP." Modul ini menegakkan aturan itu
 * secara teknis:
 *
 *  - Nilai disimpan terenkripsi AES-256-GCM, bukan teks biasa. Bila berkas
 *    database dicuri/ter-backup ke tempat lain, token bot tidak langsung
 *    terbaca.
 *  - Kunci enkripsi diturunkan dari SECRET_ENCRYPTION_KEY (atau SESSION_SECRET
 *    sebagai cadangan) memakai scrypt. Kunci TIDAK ikut tersimpan di database.
 *  - Hanya ada SATU fungsi yang mengembalikan nilai asli (`bukaRahasia`), dan
 *    fungsi itu hanya dipakai di sisi server saat memanggil Telegram/AI.
 *    Untuk tampilan, dipakai `topengRahasia` yang memberi bentuk tersamar.
 *
 * Catatan kejujuran: enkripsi ini melindungi database yang bocor, BUKAN server
 * yang sudah dikuasai penyerang. Siapa pun yang bisa menjalankan kode di server
 * dapat membaca kunci dari environment. Itu batas wajar untuk aplikasi ini.
 */
import crypto from "crypto";

const ALGO = "aes-256-gcm";
const PREFIX = "enc.v1";

function kunciEnkripsi(): Buffer {
  const dari =
    process.env.SECRET_ENCRYPTION_KEY ||
    process.env.SESSION_SECRET ||
    "";
  if (dari.length < 16) {
    // Di produksi auth.ts sudah menolak jalan tanpa SESSION_SECRET, jadi
    // kondisi ini hanya terjadi di pengembangan.
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "SECRET_ENCRYPTION_KEY atau SESSION_SECRET wajib diisi untuk menyimpan " +
          "token bot Telegram dan API key AI secara terenkripsi.",
      );
    }
  }
  // Salt tetap: kunci harus dapat diturunkan ulang setiap restart, kalau tidak
  // seluruh rahasia yang sudah tersimpan jadi tidak bisa dibuka lagi.
  return crypto.scryptSync(dari || "pengembangan-cakra-guard", "cakra-rahasia-v1", 32);
}

let kunciTersimpan: Buffer | null = null;
function kunci(): Buffer {
  if (!kunciTersimpan) kunciTersimpan = kunciEnkripsi();
  return kunciTersimpan;
}

/** Mengenkripsi satu nilai rahasia menjadi teks siap simpan. */
export function kunciRahasia(nilai: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, kunci(), iv);
  const terkunci = Buffer.concat([cipher.update(nilai, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString("base64"), terkunci.toString("base64"), tag.toString("base64")].join(
    ":",
  );
}

/**
 * Membuka nilai rahasia. Mengembalikan null bila gagal (kunci berubah, data
 * rusak, atau nilainya bukan hasil enkripsi modul ini) — pemanggil harus
 * memperlakukan null sebagai "belum diatur", bukan melempar ke pengguna.
 */
export function bukaRahasia(tersimpan: string | null | undefined): string | null {
  if (!tersimpan) return null;
  const bagian = tersimpan.split(":");
  if (bagian.length !== 4 || bagian[0] !== PREFIX) return null;
  try {
    const decipher = crypto.createDecipheriv(ALGO, kunci(), Buffer.from(bagian[1], "base64"));
    decipher.setAuthTag(Buffer.from(bagian[3], "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(bagian[2], "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/** Apakah sebuah nilai tersimpan memang hasil enkripsi modul ini. */
export function terenkripsi(nilai: string | null | undefined): boolean {
  return typeof nilai === "string" && nilai.startsWith(`${PREFIX}:`);
}

/**
 * Bentuk tersamar untuk ditampilkan di layar admin.
 * Token bot Telegram berbentuk "123456789:AAH...". Yang ditampilkan hanya
 * bagian ID bot (bukan rahasia) dan 4 huruf terakhir, supaya admin bisa
 * memastikan token yang benar tanpa pernah melihatnya utuh.
 */
export function topengRahasia(asli: string | null): string {
  if (!asli) return "";
  if (asli.length <= 8) return "••••";
  const pisah = asli.indexOf(":");
  if (pisah > 0 && pisah <= 16) {
    // Token Telegram: tampilkan id bot + ekor.
    return `${asli.slice(0, pisah)}:••••${asli.slice(-4)}`;
  }
  return `••••${asli.slice(-4)}`;
}
