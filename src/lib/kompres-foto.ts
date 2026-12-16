/**
 * Kompres foto kamera sebelum diunggah.
 *
 * Foto kamera HP modern berukuran 3–8 MB. Diunggah mentah, foto itu:
 *  - ditolak server (batas 5 MB) dengan memutus koneksi di tengah unggahan,
 *    sehingga aplikasi hanya melihat "Tidak dapat menjangkau server"; dan
 *  - sering melewati batas waktu permintaan di jaringan seluler.
 * Hasil kompres (sisi terpanjang 1600 px, JPEG 0.8) biasanya 200–500 KB,
 * masih cukup tajam untuk bukti lapangan dan cap waktu.
 *
 * Bila gambar gagal dibaca (format aneh, memori kurang), berkas asli
 * dikembalikan apa adanya supaya unggahan tetap dicoba.
 */
export async function kompresFoto(
  berkas: Blob,
  sisiMaks = 1600,
  kualitas = 0.8,
): Promise<Blob> {
  if (!berkas.type.startsWith("image/")) return berkas;
  // Sudah kecil: tidak perlu diproses ulang.
  if (berkas.size <= 350 * 1024) return berkas;
  try {
    const gambar = await bacaGambar(berkas);
    const skala = Math.min(1, sisiMaks / Math.max(gambar.width, gambar.height));
    const lebar = Math.max(1, Math.round(gambar.width * skala));
    const tinggi = Math.max(1, Math.round(gambar.height * skala));
    const kanvas = document.createElement("canvas");
    kanvas.width = lebar;
    kanvas.height = tinggi;
    const ctx = kanvas.getContext("2d");
    if (!ctx) return berkas;
    ctx.drawImage(gambar.sumber, 0, 0, lebar, tinggi);
    gambar.lepas();
    const hasil = await new Promise<Blob | null>((selesai) =>
      kanvas.toBlob((b) => selesai(b), "image/jpeg", kualitas),
    );
    // Kanvas dikosongkan agar memori WebView cepat dibebaskan.
    kanvas.width = 0;
    kanvas.height = 0;
    if (!hasil || hasil.size >= berkas.size) return berkas;
    return hasil;
  } catch {
    return berkas;
  }
}

/** Nama berkas .jpg untuk hasil kompres (FormData butuh nama berkas). */
export function namaFotoJpg(asli: Blob, cadangan = "foto.jpg"): string {
  const nama = (asli as File).name || cadangan;
  return nama.replace(/\.[a-z0-9]+$/i, "") + ".jpg";
}

async function bacaGambar(berkas: Blob): Promise<{
  sumber: CanvasImageSource;
  width: number;
  height: number;
  lepas: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      // imageOrientation "from-image" memutar foto sesuai EXIF (foto HP tegak).
      const bmp = await createImageBitmap(berkas, { imageOrientation: "from-image" });
      return { sumber: bmp, width: bmp.width, height: bmp.height, lepas: () => bmp.close() };
    } catch {
      /* lanjut ke cara <img> */
    }
  }
  const url = URL.createObjectURL(berkas);
  try {
    const img = await new Promise<HTMLImageElement>((selesai, gagal) => {
      const el = new Image();
      el.onload = () => selesai(el);
      el.onerror = () => gagal(new Error("Foto tidak dapat dibaca."));
      el.src = url;
    });
    return {
      sumber: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      lepas: () => URL.revokeObjectURL(url),
    };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}
