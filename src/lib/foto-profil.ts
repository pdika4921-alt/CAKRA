/**
 * Foto profil pilihan pengguna sendiri.
 *
 * Foto dari kamera HP bisa 5–12 MB, padahal server menolak berkas > 5 MB.
 * Sebelum diunggah foto dipotong persegi di tengah lalu dikecilkan ke
 * UKURAN_SISI piksel (JPEG), cukup tajam untuk avatar dan hemat kuota.
 */
const UKURAN_SISI = 512;
const MUTU_JPEG = 0.86;
const TIPE_DITERIMA = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

export function fotoDiterima(file: File): boolean {
  return file.type === "" || TIPE_DITERIMA.includes(file.type) || file.type.startsWith("image/");
}

function muatGambar(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Foto tidak bisa dibaca. Pilih foto JPG atau PNG."));
    };
    img.src = url;
  });
}

/** Potong persegi di tengah + kecilkan → Blob JPEG siap unggah. */
export async function siapkanFotoProfil(file: File): Promise<Blob> {
  if (!fotoDiterima(file)) throw new Error("Berkas yang dipilih bukan foto.");
  const img = await muatGambar(file);
  const sisi = Math.min(img.naturalWidth, img.naturalHeight);
  if (!sisi) throw new Error("Foto tidak bisa dibaca. Pilih foto lain.");
  const sx = (img.naturalWidth - sisi) / 2;
  const sy = (img.naturalHeight - sisi) / 2;
  const target = Math.min(UKURAN_SISI, sisi);
  const canvas = document.createElement("canvas");
  canvas.width = target;
  canvas.height = target;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Perangkat tidak mendukung pengolahan foto.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sisi, sisi, 0, 0, target, target);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", MUTU_JPEG));
  if (!blob) throw new Error("Gagal memproses foto.");
  return blob;
}

export function inisialNama(nama: string): string {
  return (
    nama
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((b) => b.charAt(0).toUpperCase())
      .join("") || "?"
  );
}
