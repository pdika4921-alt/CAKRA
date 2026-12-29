/**
 * Nama lama dipertahankan agar pemanggil lama tetap jalan; isinya kini
 * progress ring (lihat progress-ring.tsx).
 */
import { ProgressRing } from "./progress-ring";

export function MorphLoader({ ukuran = 44, label }: { ukuran?: number; label?: string }) {
  return (
    <span className="lp-morph-bungkus">
      <ProgressRing ukuran={ukuran} label={label} />
      <span className="lp-sr-only">{label || "Memuat…"}</span>
    </span>
  );
}

/**
 * Layar muat penuh — sama persis dengan splash di index.html (logo + ring,
 * latar sama), jadi tidak ada kedipan saat splash memudar.
 */
export function LayarMuat({ label }: { label?: string }) {
  return (
    <div className="lp-layar-muat">
      <div>
        <img src="/gambar/logo111.png" alt="" />
        <ProgressRing ukuran={48} label={label} />
      </div>
    </div>
  );
}
