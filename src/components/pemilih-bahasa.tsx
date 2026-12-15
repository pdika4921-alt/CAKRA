import { DAFTAR_BAHASA, useBahasa } from "@/lib/bahasa";

/**
 * Tombol pilih bahasa (ID / EN). Dipakai di Profil dan layar Login.
 * Pilihan langsung berlaku di seluruh aplikasi dan tersimpan di HP.
 */
export default function PemilihBahasa({ className = "" }: { className?: string }) {
  const { bahasa, setBahasa, t } = useBahasa();
  return (
    <span className={`lp-bahasa-pilih ${className}`} role="radiogroup" aria-label={t("bahasa.judul")}>
      {DAFTAR_BAHASA.map((b) => (
        <button
          key={b.kode}
          type="button"
          role="radio"
          aria-checked={bahasa === b.kode}
          aria-label={b.nama}
          title={b.nama}
          className={bahasa === b.kode ? "is-aktif" : ""}
          onClick={() => setBahasa(b.kode)}
        >
          {b.bendera}
        </button>
      ))}
    </span>
  );
}
