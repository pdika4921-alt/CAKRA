import { useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Eye, EyeOff, KeyRound, LogOut, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useAuth, type CurrentUser } from "@/lib/auth-context";
import { useBahasa } from "@/lib/bahasa";

/**
 * Wajib ganti kata sandi saat pertama kali masuk.
 *
 * Akun yang sandinya diset admin (Tambah Banyak dengan sandi awal "1234", atau
 * reset sandi dari Edit Akun) ditandai `must_change_password`. Penjaga ini
 * dipasang DI DALAM PenjagaWajah, jadi urutannya: scan wajah dulu (APK),
 * lalu ganti sandi, baru dasbor terbuka. Berlaku di APK maupun web.
 *
 * `must_change_password` yang tidak ada (server lama) TIDAK memblokir siapa pun.
 */
export function perluGantiSandi(user: CurrentUser | null | undefined): boolean {
  return Boolean(user && user.must_change_password === true);
}

export default function PenjagaGantiSandi({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!perluGantiSandi(user)) return <>{children}</>;
  return <LayarGantiSandi />;
}

const SANDI_MIN = 8;

function LayarGantiSandi() {
  const { user, refreshProfile, logout } = useAuth();
  const { t } = useBahasa();
  const navigate = useNavigate();
  const [sandi, setSandi] = useState("");
  const [ulang, setUlang] = useState("");
  const [lihat, setLihat] = useState(false);
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);

  const simpan = async (e: FormEvent) => {
    e.preventDefault();
    setGalat(null);
    if (sandi.length < SANDI_MIN) return setGalat(t("gantiSandi.min8"));
    if (sandi !== ulang) return setGalat(t("gantiSandi.tidakSama"));
    setProses(true);
    try {
      await apiFetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: sandi }),
      });
      await refreshProfile(); // must_change_password = false → dasbor terbuka
    } catch (err) {
      setGalat(err instanceof Error ? err.message : t("gantiSandi.gagal"));
    } finally {
      setProses(false);
    }
  };

  const keluar = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <main className="lp-wajib-wajah" role="main" aria-labelledby="lp-ganti-sandi-judul">
      <form className="lp-wajib-wajah-kartu" onSubmit={(e) => void simpan(e)}>
        <span className="lp-wajib-wajah-ikon" aria-hidden="true">
          <KeyRound />
        </span>
        <h1 id="lp-ganti-sandi-judul">{t("gantiSandi.judul")}</h1>
        <p className="lp-wajib-wajah-nama">{user?.full_name}</p>
        <p className="lp-wajib-wajah-sub">{t("gantiSandi.sub")}</p>

        <label className="lp-ganti-sandi-label" htmlFor="lp-ganti-sandi-baru">
          {t("gantiSandi.baru")}
        </label>
        <div className="lp-ganti-sandi-isian">
          <input
            id="lp-ganti-sandi-baru"
            type={lihat ? "text" : "password"}
            autoComplete="new-password"
            minLength={SANDI_MIN}
            required
            value={sandi}
            onChange={(e) => setSandi(e.target.value)}
            placeholder={t("gantiSandi.min8Ph")}
          />
          <button
            type="button"
            aria-label={lihat ? t("gantiSandi.sembunyikan") : t("gantiSandi.tampilkan")}
            onClick={() => setLihat((v) => !v)}
          >
            {lihat ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </button>
        </div>

        <label className="lp-ganti-sandi-label" htmlFor="lp-ganti-sandi-ulang">
          {t("gantiSandi.ulang")}
        </label>
        <div className="lp-ganti-sandi-isian">
          <input
            id="lp-ganti-sandi-ulang"
            type={lihat ? "text" : "password"}
            autoComplete="new-password"
            minLength={SANDI_MIN}
            required
            value={ulang}
            onChange={(e) => setUlang(e.target.value)}
          />
        </div>

        {galat ? (
          <p className="lp-wajib-wajah-galat" role="alert">
            {galat}
          </p>
        ) : null}

        <button type="submit" className="lp-wajib-wajah-utama" disabled={proses}>
          <ShieldCheck aria-hidden="true" />
          {proses ? t("gantiSandi.menyimpan") : t("gantiSandi.simpan")}
        </button>
        <button type="button" className="lp-wajib-wajah-keluar" onClick={() => void keluar()}>
          <LogOut aria-hidden="true" />
          {t("wajah.keluar")}
        </button>
      </form>
    </main>
  );
}
