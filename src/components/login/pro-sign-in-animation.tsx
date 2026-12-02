import { type ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import { HeroMapIllustration } from "@/components/landing/landing-art";

/*
 * ProSignInAnimation sekarang memakai palet dan tipografi yang sama dengan
 * beranda: kertas hangat, biru laut tua, kuning rompi, dan status fungsi.
 * Tidak ada glow, gradien, cincin berputar, atau parallax kursor.
 */

/** Ikon berbasis <symbol> yang didefinisikan di dalam komponen ini. */
export function FieldIcon({
  name,
  className = "",
}: {
  name: string;
  className?: string;
}) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <use href={`#lp-login-${name}`} />
    </svg>
  );
}

export interface ProSignInAnimationProps {
  /** Nama aplikasi di header. */
  brand?: ReactNode;
  /** Tautan atau tombol di sisi kanan header. */
  join?: ReactNode;
  /** Judul utama di atas form. */
  title?: ReactNode;
  /** Penjelasan singkat di bawah judul. */
  subtitle?: ReactNode;
  /** Isi form (field, tombol, dan sebagainya). */
  children?: ReactNode;
  /** Catatan keamanan di footer. */
  footer?: ReactNode;
  /** Tautan tambahan di footer. */
  footerNav?: ReactNode;
  /** Tampilan ringkas APK: tanpa ilustrasi, fokus pada logo dan form. */
  compact?: boolean;
}

function LoginIllustration() {
  // Ilustrasi login memakai gambar yang sama persis dengan beranda.
  return <HeroMapIllustration />;
}

export function ProSignInAnimation({
  brand,
  join,
  title,
  subtitle,
  children,
  footer,
  footerNav,
  compact = false,
}: ProSignInAnimationProps) {
  return (
    <div className={compact ? "lp-login lp-login-compact" : "lp-login"}>
      <svg className="lp-login-defs" aria-hidden="true" style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }}>
        <symbol id="lp-login-mail" viewBox="0 0 24 24">
          <g fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5">
            <rect x="2.5" y="4.5" width="19" height="15" rx="2" />
            <path d="M3 6l9 7 9-7" />
          </g>
        </symbol>
        <symbol id="lp-login-lock" viewBox="0 0 24 24">
          <g fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5">
            <rect x="4" y="10" width="16" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
          </g>
        </symbol>
        <symbol id="lp-login-eye" viewBox="0 0 24 24">
          <g fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5">
            <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
            <circle cx="12" cy="12" r="3" />
          </g>
        </symbol>
        <symbol id="lp-login-arrow" viewBox="0 0 24 24">
          <path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M4 12h16m-6-6 6 6-6 6" />
        </symbol>
      </svg>

      <header className="lp-login-header">
        <div className="lp-login-header-inner">
          {!compact && (
            <span className="lp-login-brand">
              <span className="lp-login-brand-mark" aria-hidden="true">
                <ShieldCheck />
              </span>
              {brand ?? "Cakra Guard"}
            </span>
          )}
          <div className="lp-login-join">{join}</div>
        </div>
      </header>

      <main className="lp-login-main">
        <div className="lp-login-grid">
          <section className="lp-login-form-wrap">
            <span className="lp-login-mark lp-login-rise" aria-hidden="true">
              {compact ? (
                <img
                  src="/gambar/logo111.png"
                  alt=""
                  className="lp-login-mark-img"
                />
              ) : (
                <ShieldCheck />
              )}
            </span>
            <h1 className="lp-login-rise">{title ?? "Selamat datang kembali."}</h1>
            <p className="lp-login-sub lp-login-rise">
              {subtitle ?? "Keamanan operasional Anda dimulai di sini."}
            </p>
            {children ?? <StaticFields />}
          </section>

          {compact && (
            <div className="lp-login-status">
              <span className="lp-login-status-dot" aria-hidden="true" />
              <span>Sistem Terkoneksi Lancar</span>
            </div>
          )}

          {!compact && (
            <aside className="lp-login-visual" aria-label="Ringkasan alur kerja patroli">
              <h2>Satu alur kerja untuk lapangan.</h2>
              <p>Dari checkpoint sampai slip gaji, semuanya tercatat di satu tempat.</p>
              <LoginIllustration />
              <div className="lp-login-points">
                {[
                  "Checkpoint terverifikasi tanpa kertas.",
                  "SOS dibagikan langsung ke supervisor.",
                  "Payroll dihitung dari data yang sudah ada.",
                ].map((point) => (
                  <div key={point} className="lp-login-point">
                    <span aria-hidden="true" />
                    <span>{point}</span>
                  </div>
                ))}
              </div>
            </aside>
          )}
        </div>
      </main>

      <footer className="lp-login-footer">
        <div className="lp-login-footer-inner">
          {footer ?? "Catatan: seluruh perubahan penting tercatat di log aktivitas aplikasi."}
          {footerNav ? <nav>{footerNav}</nav> : null}
        </div>
      </footer>
    </div>
  );
}

/** Field statis untuk halaman demo komponen. */
function StaticFields() {
  return (
    <>
      <div className="lp-login-field-group lp-login-rise">
        <label className="lp-login-label" htmlFor="lp-login-demo-email">
          Email
        </label>
        <div className="lp-login-field">
          <FieldIcon name="mail" className="lp-login-icon" />
          <input id="lp-login-demo-email" className="lp-login-input" placeholder="nama@perusahaan.id" />
        </div>
      </div>
      <div className="lp-login-field-group lp-login-rise">
        <label className="lp-login-label" htmlFor="lp-login-demo-password">
          Kata sandi
        </label>
        <div className="lp-login-field">
          <FieldIcon name="lock" className="lp-login-icon" />
          <input id="lp-login-demo-password" className="lp-login-input" type="password" placeholder="Minimal 8 karakter" />
        </div>
      </div>
      <button className="lp-login-submit lp-login-rise" type="button">
        Masuk
        <FieldIcon name="arrow" className="lp-login-icon" />
      </button>
    </>
  );
}

/** Demo untuk halaman /demo-signin — default export diperlakukan sebagai demo. */
export const Component = () => <ProSignInAnimation />;

export default ProSignInAnimation;
