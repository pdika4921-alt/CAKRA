/**
 * Progress ring — loader bersama web & APK.
 *
 * - Tanpa `nilai`: cincin berputar (proses yang lamanya tidak diketahui).
 * - Dengan `nilai` 0–100: cincin terisi sesuai persen, angka di tengah bila
 *   `tampilAngka`.
 * Gaya .lp-ring ada di index.html supaya splash sebelum JavaScript siap
 * tampil identik dengan loader React.
 */
import type { CSSProperties } from "react";

const KELILING = 2 * Math.PI * 20;

export function ProgressRing({
  ukuran = 44,
  nilai,
  label,
  tampilAngka = false,
  warna,
  className = "",
}: {
  ukuran?: number;
  nilai?: number | null;
  label?: string;
  tampilAngka?: boolean;
  /** Warna busur (CSS), mis. "currentColor" untuk mengikuti teks tombol. */
  warna?: string;
  className?: string;
}) {
  const pasti = typeof nilai === "number" && Number.isFinite(nilai);
  const n = pasti ? Math.max(0, Math.min(100, nilai as number)) : 0;
  const gaya = { ["--lp-ring-ukuran" as string]: `${ukuran}px` } as CSSProperties;
  if (warna) (gaya as Record<string, string>)["--lp-ring-warna"] = warna;
  return (
    <span
      className={`lp-ring ${className}`}
      style={gaya}
      data-nilai={pasti ? Math.round(n) : undefined}
      role={pasti ? "progressbar" : "status"}
      aria-valuenow={pasti ? Math.round(n) : undefined}
      aria-valuemin={pasti ? 0 : undefined}
      aria-valuemax={pasti ? 100 : undefined}
      aria-label={label || "Memuat…"}
    >
      <svg viewBox="0 0 50 50" aria-hidden="true">
        <circle className="lp-ring-jalur" cx="25" cy="25" r="20" />
        <circle
          className="lp-ring-busur"
          cx="25"
          cy="25"
          r="20"
          style={pasti ? { strokeDasharray: KELILING, strokeDashoffset: KELILING * (1 - n / 100) } : undefined}
        />
      </svg>
      {pasti && tampilAngka ? <span className="lp-ring-angka" aria-hidden="true">{Math.round(n)}%</span> : null}
    </span>
  );
}

/** Cincin kecil sebaris dengan teks "Memuat …" (daftar, kartu, tombol). */
export function CincinMuat({ ukuran = 16 }: { ukuran?: number }) {
  return <ProgressRing ukuran={ukuran} className="lp-ring-sebaris" label="" />;
}
