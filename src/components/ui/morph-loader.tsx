/**
 * Loader "shape morph" (bentuk berganti cookie -> bunga -> segi lima ->
 * matahari sambil berputar). Gaya .lp-morph didefinisikan di index.html agar
 * splash sebelum JavaScript siap dan loader React tampil identik.
 */
export function MorphLoader({ ukuran = 44, label }: { ukuran?: number; label?: string }) {
  return (
    <span className="lp-morph-bungkus" role="status">
      <span
        className="lp-morph"
        aria-hidden="true"
        style={{ ["--lp-morph-ukuran" as string]: `${ukuran}px` }}
      />
      <span className="lp-sr-only">{label || "Memuat…"}</span>
    </span>
  );
}

/**
 * Layar muat penuh — sengaja sama persis dengan splash di index.html (logo +
 * loader morph, latar sama). Saat splash memudar, yang terlihat di baliknya
 * tampilan yang sama, jadi tidak ada kedipan/pergantian mendadak.
 */
export function LayarMuat({ label }: { label?: string }) {
  return (
    <div className="lp-layar-muat">
      <div>
        <img src="/gambar/logo111.png" alt="" />
        <MorphLoader label={label} />
      </div>
    </div>
  );
}
