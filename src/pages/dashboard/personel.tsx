/**
 * Menu "Personel Terdaftar" — daftar seluruh personel yang terdaftar di PT
 * yang sedang dibuka.
 *
 * Bentuk kartunya sama persis dengan sheet "Daftar Personel Hadir" di Peta
 * (komponen KartuPersonel), hanya isi rinciannya yang berbeda: di sini soal
 * keanggotaan (peran, site, tanggal gabung, absen terakhir), bukan kehadiran
 * hari ini.
 *
 * Pembatasan PT dikerjakan SERVER (resolveCompanyScope), begitu pula
 * penyembunyian nomor telepon untuk yang tidak berizin users.manage. Halaman
 * ini hanya menampilkan apa yang dikirim server.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Search, Users } from "lucide-react";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { KartuPersonel, type StatusPersonel } from "@/components/personel/kartu-personel";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { ROLE_LABELS } from "@/lib/format";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import "@/personel.css";

interface PersonelTerdaftar {
  userId: number;
  nama: string;
  idPegawai: string | null;
  peran: string;
  site: string | null;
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

const LABEL_SARING: Record<SaringStatus, string> = {
  semua: "Semua",
  aktif: "Aktif",
  menunggu: "Menunggu",
  nonaktif: "Nonaktif",
};

/** Tanggal "2026-12-13" menjadi "13 Des 2026"; kosong menjadi "-". */
function tanggalPendek(nilai: string | null): string {
  if (!nilai) return "-";
  const d = new Date(`${nilai.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return nilai;
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
    .format(d)
    .replace(/\./g, "");
}

export default function PersonelTerdaftarPage() {
  const navigate = useNavigate();
  const { companies, sites, selectedCompanyId, selectedSiteId } = useAuth();
  const [cari, setCari] = useState("");
  const [saring, setSaring] = useState<SaringStatus>("semua");
  const [saringSite, setSaringSite] = useState<string>("semua");

  const { data, isLoading } = useQuery<ResponsTerdaftar>({
    queryKey: ["personel-terdaftar", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<ResponsTerdaftar>(`/api/personel/terdaftar?${params.toString()}`);
    },
  });

  const namaPt =
    companies.find((c) => c.id === selectedCompanyId)?.name ?? companies[0]?.name ?? "PT";

  /** Site yang boleh dipilih: hanya milik PT yang sedang dibuka. */
  const siteDipakai = useMemo(() => {
    const daftar = new Set<string>();
    for (const p of data?.personel ?? []) if (p.site) daftar.add(p.site);
    for (const s of sites) if (!selectedCompanyId || s.company_id === selectedCompanyId) daftar.add(s.name);
    return Array.from(daftar).sort((a, b) => a.localeCompare(b, "id"));
  }, [data?.personel, sites, selectedCompanyId]);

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
        (p.site ?? "").toLowerCase().includes(kunci)
      );
    });
  }, [data?.personel, cari, saring, saringSite]);

  const statusKartu = (p: PersonelTerdaftar): StatusPersonel => {
    if (!p.aktif) return "selesai";
    if (p.statusPersetujuan === "pending") return "izin";
    return "hadir";
  };

  const lencanaKartu = (p: PersonelTerdaftar): string => {
    if (!p.aktif) return "NONAKTIF";
    if (p.statusPersetujuan === "pending") return "MENUNGGU PERSETUJUAN";
    return "AKTIF";
  };

  return (
    <div className="lp-personel-halaman">
      {IS_ANDROID_BUILD ? (
        <AndroidTopBar
          title="Personel Terdaftar"
          subtitle={`${data?.ringkas.total ?? 0} personel · ${namaPt}`}
          onBack={() => navigate(MENU_HOME_PATH)}
        />
      ) : (
        <header>
          <h1 className="text-lg font-bold">Personel Terdaftar</h1>
          <p className="text-xs text-[var(--pf-ink-soft)]">
            {data?.ringkas.total ?? 0} personel terdaftar di {namaPt}
          </p>
        </header>
      )}

      <div className="lp-personel-ringkas">
        {(Object.keys(LABEL_SARING) as SaringStatus[]).map((key) => (
          <button
            key={key}
            type="button"
            className={saring === key ? "is-active" : ""}
            onClick={() => setSaring(key)}
          >
            <strong>
              {key === "semua"
                ? data?.ringkas.total ?? 0
                : key === "aktif"
                  ? data?.ringkas.aktif ?? 0
                  : key === "menunggu"
                    ? data?.ringkas.menunggu ?? 0
                    : data?.ringkas.nonaktif ?? 0}
            </strong>
            <small>{LABEL_SARING[key]}</small>
          </button>
        ))}
      </div>

      <label className="lp-personel-cari">
        <Search aria-hidden="true" />
        <input
          value={cari}
          onChange={(e) => setCari(e.target.value)}
          placeholder="Cari nama atau ID…"
          aria-label="Cari personel berdasarkan nama atau ID"
        />
      </label>

      <div className="lp-personel-saring">
        <select
          value={saring}
          onChange={(e) => setSaring(e.target.value as SaringStatus)}
          aria-label="Saring menurut status keanggotaan"
        >
          {(Object.keys(LABEL_SARING) as SaringStatus[]).map((key) => (
            <option key={key} value={key}>
              {LABEL_SARING[key]}
            </option>
          ))}
        </select>
        <select
          value={saringSite}
          onChange={(e) => setSaringSite(e.target.value)}
          aria-label="Saring menurut site"
        >
          <option value="semua">Semua Site</option>
          {siteDipakai.map((nama) => (
            <option key={nama} value={nama}>
              {nama}
            </option>
          ))}
        </select>
      </div>

      <div className="lp-personel-daftar">
        {isLoading ? (
          <p className="lp-personel-kosong">Memuat daftar personel…</p>
        ) : terlihat.length === 0 ? (
          <p className="lp-personel-kosong">
            <Users aria-hidden="true" style={{ display: "block", margin: "0 auto 6px" }} />
            Tidak ada personel yang cocok dengan pencarian ini.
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
              rincian={[
                { ikon: "info", label: "Peran", nilai: ROLE_LABELS[p.peran] ?? p.peran },
                { ikon: "info", label: "Bergabung", nilai: tanggalPendek(p.tanggalGabung) },
                { ikon: "absen-masuk", label: "Absen Terakhir", nilai: tanggalPendek(p.absenTerakhir) },
                {
                  ikon: "info",
                  label: "Telepon",
                  nilai: data?.bolehLihatKontak ? p.telepon || "-" : "disembunyikan",
                },
              ]}
            />
          ))
        )}
      </div>
    </div>
  );
}
