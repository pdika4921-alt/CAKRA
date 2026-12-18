import { useState } from "react";
import { mediaUrl } from "@/lib/api-base";
import { inisialNama } from "@/lib/foto-profil";

/**
 * Avatar pengguna: foto profil pilihan sendiri bila ada, selain itu inisial
 * nama. Bila foto gagal dimuat (berkas hilang/offline) kembali ke inisial.
 */
export function FotoPengguna({
  nama,
  foto,
  className,
  inisial,
}: {
  nama: string;
  foto?: string | null;
  className?: string;
  /** Teks pengganti saat tanpa foto; bawaan 2 huruf inisial nama. */
  inisial?: string;
}) {
  const [gagal, setGagal] = useState<string | null>(null);
  const src = foto ? mediaUrl(foto) : "";
  const tampilkanFoto = Boolean(src) && gagal !== src;
  return (
    <span className={`${className ?? ""} lp-foto-pengguna ${tampilkanFoto ? "punya-foto" : ""}`} aria-hidden="true">
      {tampilkanFoto ? (
        <img src={src} alt="" draggable={false} onError={() => setGagal(src)} />
      ) : (
        inisial ?? inisialNama(nama)
      )}
    </span>
  );
}
