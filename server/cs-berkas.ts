/**
 * Modul 7 — penyimpanan lampiran CS.
 *
 * Dua kebutuhan yang dipenuhi berkas ini:
 *
 * 1. **Foto dari CS (Telegram) harus disalin ke penyimpanan sendiri.**
 *    URL berkas Telegram (`api.telegram.org/file/bot<TOKEN>/...`) memuat token
 *    bot di dalam alamatnya DAN kedaluwarsa dalam waktu singkat. Menyimpan URL
 *    itu di database berarti: (a) token bot bocor ke siapa pun yang membaca
 *    tabel atau menerima respons API, dan (b) foto hilang beberapa saat
 *    kemudian. Karena itu berkasnya diunduh server lalu disimpan di `uploads/`,
 *    dan hanya path lokal yang masuk database.
 *
 * 2. **Lampiran dari aplikasi harus diverifikasi.** Endpoint pesan menerima
 *    `lampiranUrl` dari klien; tanpa pemeriksaan, nilai itu bisa diisi URL
 *    situs luar (pelacak/phishing yang tampil di dalam tiket) atau path
 *    traversal seperti `/uploads/../../.env`. Hanya nama berkas yang benar-benar
 *    ada di `uploads/` yang diterima.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";

/** Jenis gambar yang diterima, beserta ekstensinya. */
const JENIS_DIIZINKAN: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

/** Batas 5 MB, sama dengan unggahan bukti di modul lain. */
const MAKS_BYTE = 5 * 1024 * 1024;

/**
 * Nama berkas aman: hanya huruf, angka, titik, garis bawah, dan tanda hubung.
 * Tidak boleh memuat pemisah direktori atau "..".
 */
const NAMA_AMAN = /^[A-Za-z0-9._-]+$/;

export interface HasilSimpan {
  ok: boolean;
  /** Path yang boleh disimpan di database dan dikirim ke klien. */
  url?: string;
  galat?: string;
}

/**
 * Mengunduh satu berkas dari URL Telegram lalu menyimpannya di `uploads/`.
 *
 * Catatan: galat TIDAK dilempar. Pesan CS tetap harus tersimpan walau fotonya
 * gagal diunduh — kehilangan teks keluhan jauh lebih merugikan daripada
 * kehilangan lampirannya.
 */
export async function simpanBerkasTelegram(opsi: {
  url: string;
  direktoriUnggah: string;
}): Promise<HasilSimpan> {
  try {
    const respons = await fetch(opsi.url, { signal: AbortSignal.timeout(20_000) });
    if (!respons.ok) return { ok: false, galat: `HTTP ${respons.status}` };

    const jenis = String(respons.headers.get("content-type") || "").split(";")[0].trim();
    const ekstensi = JENIS_DIIZINKAN[jenis];
    if (!ekstensi) return { ok: false, galat: `jenis berkas tidak didukung: ${jenis || "tidak diketahui"}` };

    // Content-Length diperiksa lebih dulu bila ada, supaya berkas raksasa tidak
    // sempat diunduh sama sekali.
    const panjang = Number(respons.headers.get("content-length") || 0);
    if (panjang > MAKS_BYTE) return { ok: false, galat: "berkas melebihi 5 MB" };

    const isi = Buffer.from(await respons.arrayBuffer());
    // Diperiksa ulang: server yang tidak mengirim Content-Length tetap dibatasi.
    if (isi.byteLength > MAKS_BYTE) return { ok: false, galat: "berkas melebihi 5 MB" };
    if (isi.byteLength === 0) return { ok: false, galat: "berkas kosong" };

    fs.mkdirSync(opsi.direktoriUnggah, { recursive: true });
    const nama = `cs_${Date.now()}_${crypto.randomBytes(6).toString("hex")}${ekstensi}`;
    const tujuan = path.resolve(opsi.direktoriUnggah, nama);
    // Pengaman terakhir: nama dibuat sendiri, tetapi tetap diperiksa agar
    // perubahan kode di kemudian hari tidak membuka jalan keluar direktori.
    if (!tujuan.startsWith(path.resolve(opsi.direktoriUnggah) + path.sep)) {
      return { ok: false, galat: "path berkas tidak valid" };
    }
    fs.writeFileSync(tujuan, isi);
    return { ok: true, url: `/uploads/${nama}` };
  } catch (error) {
    return {
      ok: false,
      galat: error instanceof Error ? error.message : "gagal mengunduh berkas",
    };
  }
}

/**
 * Memverifikasi `lampiranUrl` yang dikirim aplikasi.
 *
 * Hanya menerima bentuk "/uploads/<nama-berkas>" yang berkasnya BENAR-BENAR
 * ada di direktori unggah. URL luar ditolak supaya tiket tidak bisa dipakai
 * menanam tautan pelacak, dan path traversal ditolak supaya berkas di luar
 * `uploads/` tidak bisa ditunjuk.
 */
export function lampiranSah(
  nilai: unknown,
  direktoriUnggah: string,
): { ok: boolean; url?: string; galat?: string } {
  if (nilai == null || nilai === "") return { ok: true, url: undefined };
  const teks = String(nilai).trim();
  const awalan = "/uploads/";
  if (!teks.startsWith(awalan)) {
    return {
      ok: false,
      galat:
        "Lampiran harus diunggah lebih dulu lewat /api/uploads. Tautan dari luar tidak diterima.",
    };
  }
  const nama = teks.slice(awalan.length);
  if (!nama || !NAMA_AMAN.test(nama) || nama.includes("..")) {
    return { ok: false, galat: "Nama berkas lampiran tidak valid." };
  }
  const penuh = path.resolve(direktoriUnggah, nama);
  if (!penuh.startsWith(path.resolve(direktoriUnggah) + path.sep)) {
    return { ok: false, galat: "Path lampiran tidak valid." };
  }
  if (!fs.existsSync(penuh)) {
    return { ok: false, galat: "Berkas lampiran tidak ditemukan di server." };
  }
  return { ok: true, url: `${awalan}${nama}` };
}
