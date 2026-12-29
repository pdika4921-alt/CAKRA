/**
 * Menu "Personel Terdaftar" — daftar seluruh personel yang terdaftar di PT
 * yang sedang dibuka.
 *
 * Tampilannya disamakan dengan halaman dashboard lain (Aktivitas Tim, Jadwal
 * & Roster): bar judul standar AndroidTopBar, ubin ringkasan bergradien marun,
 * lalu daftar kartu. Bentuk kartunya sama persis dengan sheet "Daftar Personel
 * Hadir" di Peta (komponen KartuPersonel), hanya isi rinciannya yang berbeda:
 * di sini soal keanggotaan (peran, site, tanggal gabung, absen terakhir),
 * bukan kehadiran hari ini.
 *
 * Pembatasan PT dikerjakan SERVER (resolveCompanyScope), begitu pula
 * penyembunyian nomor telepon untuk yang tidak berizin users.manage. Halaman
 * ini hanya menampilkan apa yang dikirim server.
 */
import { CincinMuat } from "@/components/ui/progress-ring";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { KartuPersonel, type StatusPersonel } from "@/components/personel/kartu-personel";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { lintasPt } from "@/lib/rbac";
import { ROLE_LABELS } from "@/lib/format";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import { localeAktif, useBahasa, type KunciTeks } from "@/lib/bahasa";
import "@/personel.css";

interface PersonelTerdaftar {
  userId: number;
  nama: string;
  idPegawai: string | null;
  peran: string;
  site: string | null;
  ptId: number | null;
  pt: string | null;
  fotoUrl: string | null;
  telepon: string | null;
  email: string | null;
  tanggalGabung: string | null;
  absenTerakhir: string | null;
  aktif: boolean;
  statusPersetujuan: string;
}

interface ResponsTerdaftar {
  bolehLihatKontak: boolean;
  ringkas: { total: number; aktif: number; nonaktif: number; menunggu: number };
  personel: PersonelTerdaftar[];
}

type SaringStatus = "semua" | "aktif" | "menunggu" | "nonaktif";

/** Ubin ringkasan sekaligus saringan; warnanya mengikuti tema halaman lain. */
const UBIN: Array<{
  key: SaringStatus;
  label: KunciTeks;
  tone: "maroon" | "green" | "gold" | "slate";
}> = [
  { key: "semua", label: "peta.semua", tone: "maroon" },
  { key: "aktif", label: "peta.aktif", tone: "green" },
  { key: "menunggu", label: "peta.menunggu", tone: "gold" },
  { key: "nonaktif", label: "peta.nonaktif", tone: "slate" },
];

/** Tanggal "2026-12-13" menjadi "13 Des 2026"; kosong menjadi "-". */
function tanggalPendek(nilai: string | null): string {
  if (!nilai) return "-";
  const d = new Date(`${nilai.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return nilai;
  return new Intl.DateTimeFormat(localeAktif(), {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
    .format(d)
    .replace(/\./g, "");
}

export default function PersonelTerdaftarPage() {
  const navigate = useNavigate();
  const { t } = useBahasa();
  const { user, companies, sites, selectedCompanyId, selectedSiteId } = useAuth();
  const superAdmin = lintasPt(user?.role);
  const [cari, setCari] = useState("");
  const [saring, setSaring] = useState<SaringStatus>("semua");
  const [saringSite, setSaringSite] = useState<string>("semua");
  /** Khusus super admin: "semua" = seluruh PT, atau id PT tertentu. */
  const [saringPt, setSaringPt] = useState<string>("semua");

  const ptDiminta = superAdmin ? saringPt : selectedCompanyId ? String(selectedCompanyId) : "";
  const { data, isLoading } = useQuery<ResponsTerdaftar>({
    queryKey: ["personel-terdaftar", ptDiminta, superAdmin ? null : selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (ptDiminta) params.set("companyId", ptDiminta);
      // Site global hanya berlaku untuk PT yang sedang dibuka; super admin
      // menyaring site lewat pilihan di halaman ini.
      if (!superAdmin && selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<ResponsTerdaftar>(`/api/personel/terdaftar?${params.toString()}`);
    },
  });

  const lihatSemuaPt = superAdmin && saringPt === "semua";
  const idPtTampil = superAdmin ? (lihatSemuaPt ? null : Number(saringPt)) : selectedCompanyId;
  const namaPt = lihatSemuaPt
    ? t("peta.semuaPt")
    : companies.find((c) => c.id === idPtTampil)?.name ?? companies[0]?.name ?? "PT";

  const jumlahUbin = (key: SaringStatus): number => {
    const r = data?.ringkas;
    if (!r) return 0;
    return key === "semua"
      ? r.total
      : key === "aktif"
        ? r.aktif
        : key === "menunggu"
          ? r.menunggu
          : r.nonaktif;
  };

  /** Persentase personel aktif dari total, untuk badge & progress bar. */
  const persenAktif = (() => {
    const r = data?.ringkas;
    if (!r || r.total <= 0) return 0;
    return Math.round((r.aktif / r.total) * 100);
  })();

  /** Site yang boleh dipilih: hanya milik PT yang sedang dibuka. */
  const siteDipakai = useMemo(() => {
    const daftar = new Set<string>();
    for (const p of data?.personel ?? []) if (p.site) daftar.add(p.site);
    for (const s of sites) {
      if (!idPtTampil || s.company_id === idPtTampil) daftar.add(s.name);
    }
    return Array.from(daftar).sort((a, b) => a.localeCompare(b, "id"));
  }, [data?.personel, sites, idPtTampil]);

  const terlihat = useMemo(() => {
    const kunci = cari.trim().toLowerCase();
    return (data?.personel ?? []).filter((p) => {
      if (saring === "aktif" && !(p.aktif && p.statusPersetujuan === "approved")) return false;
      if (saring === "menunggu" && p.statusPersetujuan !== "pending") return false;
      if (saring === "nonaktif" && p.aktif) return false;
      if (saringSite !== "semua" && (p.site ?? "") !== saringSite) return false;
      if (!kunci) return true;
      return (
        p.nama.toLowerCase().includes(kunci) ||
        (p.idPegawai ?? "").toLowerCase().includes(kunci) ||
        (p.site ?? "").toLowerCase().includes(kunci) ||
        (p.pt ?? "").toLowerCase().includes(kunci)
      );
    });
  }, [data?.personel, cari, saring, saringSite]);

  const statusKartu = (p: PersonelTerdaftar): StatusPersonel => {
    if (!p.aktif) return "selesai";
    if (p.statusPersetujuan === "pending") return "izin";
    return "hadir";
  };

  const lencanaKartu = (p: PersonelTerdaftar): string => {
    if (!p.aktif) return t("peta.lencanaNonaktif");
    if (p.statusPersetujuan === "pending") return t("peta.lencanaMenunggu");
    return t("peta.lencanaAktif");
  };

  return (
    <div className="lp-personel-shell">
      {IS_ANDROID_BUILD ? (
        <AndroidTopBar
          title={t("peta.personelTerdaftar")}
          subtitle={t("peta.subPersonelTerdaftar", { jumlah: data?.ringkas.total ?? 0, pt: namaPt })}
          backLabel={t("peta.kembaliBeranda")}
          onBack={() => navigate(MENU_HOME_PATH)}
        />
      ) : (
        <header className="lp-personel-webhead">
          <h1>{t("peta.personelTerdaftar")}</h1>
          <p>{t("peta.terdaftarDi", { jumlah: data?.ringkas.total ?? 0, pt: namaPt })}</p>
        </header>
      )}

      <div className="lp-personel-body">
        <section className="lp-personel-ringkas" aria-label={t("peta.ringkasanPersonelAria")}>
          <div className="lp-personel-ringkas-atas">
            <button
              type="button"
              aria-pressed={saring === "semua"}
              className={`lp-personel-ringkas-total ${saring === "semua" ? "is-active" : ""}`}
              onClick={() => setSaring("semua")}
            >
              <span className="lp-personel-ringkas-angka">{isLoading ? "–" : jumlahUbin("semua")}</span>
              <span className="lp-personel-ringkas-cap">{t("peta.totalPersonel")}</span>
            </button>
            <span className="lp-personel-ringkas-lencana">
              <i aria-hidden="true" />
              {t("peta.persenAktif", { persen: persenAktif })}
            </span>
          </div>

          <div className="lp-personel-ringkas-bar" aria-hidden="true">
            <i style={{ width: `${persenAktif}%` }} />
          </div>

          <div className="lp-personel-metrik">
            {UBIN.filter((u) => u.key !== "semua").map(({ key, label, tone }) => (
              <button
                key={key}
                type="button"
                aria-pressed={saring === key}
                className={`lp-personel-metrik-sel is-${tone} ${saring === key ? "is-active" : ""}`}
                onClick={() => setSaring(saring === key ? "semua" : key)}
              >
                <span className="lp-personel-metrik-jml">{isLoading ? "–" : jumlahUbin(key)}</span>
                <span className="lp-personel-metrik-ket">
                  <i className="lp-personel-metrik-dot" aria-hidden="true" />
                  {t(label)}
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="lp-personel-alat" aria-label={t("peta.pencarianSaringan")}>
          <label className="lp-personel-cari">
            <input
              value={cari}
              onChange={(e) => setCari(e.target.value)}
              placeholder={t("peta.cariNamaId")}
              aria-label={t("peta.cariPersonelAria")}
            />
          </label>
          {superAdmin ? (
            <select
              className="lp-personel-select"
              value={saringPt}
              onChange={(e) => {
                setSaringPt(e.target.value);
                setSaringSite("semua");
              }}
              aria-label={t("peta.saringPt")}
            >
              <option value="semua">{t("peta.semuaPt")}</option>
              {[...companies]
                .sort((a, b) => a.name.localeCompare(b.name, "id"))
                .map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
            </select>
          ) : null}
          <select
            className="lp-personel-select"
            value={saringSite}
            onChange={(e) => setSaringSite(e.target.value)}
            aria-label={t("peta.saringSite")}
          >
            <option value="semua">{t("peta.semuaSite")}</option>
            {siteDipakai.map((nama) => (
              <option key={nama} value={nama}>
                {nama}
              </option>
            ))}
          </select>
        </section>

        <p className="lp-personel-section-title">
          {t("peta.daftarPersonel")}
          <span>{t("peta.ditampilkan", { jumlah: terlihat.length })}</span>
        </p>

        <div className="lp-personel-daftar">
          {isLoading ? (
            <p className="lp-personel-kosong"><CincinMuat />{t("peta.memuatDaftarPersonel")}</p>
          ) : terlihat.length === 0 ? (
            <p className="lp-personel-kosong">
              {t("peta.kosongPersonel")}
            </p>
          ) : (
            terlihat.map((p) => (
              <KartuPersonel
                key={p.userId}
                nama={p.nama}
                idPegawai={p.idPegawai}
                site={p.site}
                fotoUrl={p.fotoUrl}
                status={statusKartu(p)}
                lencana={lencanaKartu(p)}
                polos
                telepon={data?.bolehLihatKontak ? p.telepon : null}
                rincian={[
                  ...(lihatSemuaPt
                    ? [{ ikon: "info" as const, label: t("peta.perusahaan"), nilai: p.pt || "-" }]
                    : []),
                  { ikon: "info", label: t("peta.peran"), nilai: ROLE_LABELS[p.peran] ?? p.peran },
                  { ikon: "info", label: t("peta.bergabung"), nilai: tanggalPendek(p.tanggalGabung) },
                  {
                    ikon: "absen-masuk",
                    label: t("peta.absenTerakhir"),
                    nilai: tanggalPendek(p.absenTerakhir),
                  },
                ]}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
