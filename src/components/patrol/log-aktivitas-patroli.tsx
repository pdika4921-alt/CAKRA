/**
 * Log Aktivitas Patroli (web).
 *
 * - Saringan sendiri (PT, site, tanggal, status, nama/checkpoint), tidak
 *   bergantung pada pilihan PT/site di header — dulu log ikut site akun
 *   sehingga patroli di site/PT lain tidak terlihat.
 * - Menampilkan SEMUA foto laporan (hingga 3 per scan) + penampil foto besar.
 * - Menampilkan juga scan yang DITOLAK server beserta alasannya, supaya admin
 *   tahu kenapa petugas "sudah patroli" tetapi tidak tercatat.
 */
import { useMemo, useState } from "react";
import { ProgressRing } from "@/components/ui/progress-ring";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ImageOff, RefreshCw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { StatusText } from "@/components/ui/status-text";
import { SaringPtSite, useSaringPtSite } from "@/components/saring-pt-site";
import { apiFetch } from "@/lib/api";
import { mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";
import { formatTimestampTz } from "@/lib/format";
import "@/log-patroli.css";

interface BarisLog {
  id: number;
  scanned_at: string;
  distance_m?: number;
  photo_url?: string | null;
  photo_urls?: string | null;
  notes: string | null;
  status?: string;
  reason?: string;
  checkpoint_name: string | null;
  checkpoint_code: string | null;
  guard_name: string | null;
  guard_nik: string | null;
  site_name: string | null;
  company_name: string | null;
}

interface Baris extends BarisLog {
  jenis: "tercatat" | "ditolak";
  foto: string[];
}

const ALASAN: Record<string, KunciTeks> = {
  qr_required: "patroli.tolakQrRequired",
  qr_invalid: "patroli.tolakQrInvalid",
  location_invalid: "patroli.tolakLokasi",
  mock_location: "patroli.tolakLokasiPalsu",
  photo_required: "patroli.tolakFoto",
  selfie_required: "patroli.tolakSelfie",
  notes_required: "patroli.tolakCatatan",
  offline_disabled: "patroli.tolakOffline",
  checkpoint_tidak_ditemukan: "patroli.tolakCpTidakAda",
  checkpoint_dihapus: "patroli.tolakCpTidakAda",
  too_soon: "patroli.log.alasanJeda",
};

const TZ_OFFSET: Record<string, number> = { WIB: 7, WITA: 8, WIT: 9 };

function fotoDari(b: { photo_url?: string | null; photo_urls?: string | null }): string[] {
  try {
    const list = JSON.parse(b.photo_urls || "[]");
    if (Array.isArray(list) && list.length) return list.filter((u): u is string => typeof u === "string");
  } catch {
    /* data lama */
  }
  return b.photo_url ? [b.photo_url] : [];
}

function tanggalLokal(offsetH: number, geserHari = 0): string {
  const d = new Date(Date.now() + offsetH * 3_600_000 + geserHari * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function keSqlUtc(tanggal: string, jam: string, offsetH: number): string {
  const ms = Date.parse(`${tanggal}T${jam}Z`) - offsetH * 3_600_000;
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19);
}

export function LogAktivitasPatroli() {
  const { t } = useBahasa();
  const { timezone } = useAuth();
  const offsetH = TZ_OFFSET[timezone] ?? 7;
  // Akun lintas PT (Super Admin/Pemantau) langsung melihat "Semua PT".
  const saring = useSaringPtSite({ siteUntukSemua: true, awalSemuaPt: true });
  const [dari, setDari] = useState(() => tanggalLokal(offsetH, -6));
  const [sampai, setSampai] = useState(() => tanggalLokal(offsetH));
  const [jenis, setJenis] = useState<"semua" | "tercatat" | "ditolak" | "berfoto">("semua");
  const [cari, setCari] = useState("");
  const [lihat, setLihat] = useState<{ baris: Baris; i: number } | null>(null);

  const params = new URLSearchParams();
  if (saring.ptParam) params.set("companyId", saring.ptParam);
  if (saring.site) params.set("siteId", String(saring.site));
  params.set("fromUtc", keSqlUtc(dari, "00:00:00", offsetH));
  params.set("toUtc", keSqlUtc(sampai < dari ? dari : sampai, "23:59:59", offsetH));

  const { data, isLoading, isFetching, refetch, error } = useQuery({
    queryKey: ["patrol-log-web", params.toString()],
    queryFn: () => apiFetch<{ logs: BarisLog[]; ditolak: BarisLog[] }>(`/api/patrols/log?${params.toString()}`),
    refetchInterval: 60_000,
  });

  const semuaBaris = useMemo<Baris[]>(() => {
    const a = (data?.logs ?? []).map((b) => ({ ...b, jenis: "tercatat" as const, foto: fotoDari(b) }));
    const r = (data?.ditolak ?? []).map((b) => ({ ...b, jenis: "ditolak" as const, foto: fotoDari(b) }));
    return [...a, ...r].sort((x, y) => (x.scanned_at < y.scanned_at ? 1 : x.scanned_at > y.scanned_at ? -1 : 0));
  }, [data]);

  const kata = cari.trim().toLowerCase();
  const baris = semuaBaris.filter((b) => {
    if (jenis === "tercatat" && b.jenis !== "tercatat") return false;
    if (jenis === "ditolak" && b.jenis !== "ditolak") return false;
    if (jenis === "berfoto" && !b.foto.length) return false;
    if (!kata) return true;
    return [b.guard_name, b.guard_nik, b.checkpoint_code, b.checkpoint_name, b.site_name, b.notes]
      .some((v) => String(v ?? "").toLowerCase().includes(kata));
  });

  const jumlahTercatat = data?.logs.length ?? 0;
  const jumlahDitolak = data?.ditolak.length ?? 0;
  const jumlahFoto = semuaBaris.reduce((n, b) => n + (b.jenis === "tercatat" ? b.foto.length : 0), 0);

  const labelStatus = (b: Baris): { teks: string; tone: "emerald" | "amber" | "red" } => {
    if (b.jenis === "ditolak") {
      const kunci = ALASAN[b.reason ?? ""];
      return { teks: `${t("patroli.log.ditolak")}: ${kunci ? t(kunci) : b.reason}`, tone: "red" };
    }
    if (b.status === "on_time") return { teks: t("patroli.tepatWaktu"), tone: "emerald" };
    if (b.status === "late") return { teks: t("patroli.terlambat"), tone: "amber" };
    return { teks: t("patroli.luarRadius"), tone: "red" };
  };

  const fotoAktif = lihat ? lihat.baris.foto[lihat.i] : null;
  const geser = (arah: 1 | -1) =>
    setLihat((l) => (l ? { ...l, i: (l.i + arah + l.baris.foto.length) % l.baris.foto.length } : l));

  return (
    <Card>
      <CardHeader>
        <div className="lp-logp-kepala">
          <div>
            <CardTitle>{t("patroli.logAktivitasJudul")}</CardTitle>
            <CardDescription>{t("patroli.log.sub")}</CardDescription>
          </div>
          <button type="button" className="lp-logp-segar" onClick={() => void refetch()} disabled={isFetching}>
            {isFetching ? <ProgressRing ukuran={16} warna="currentColor" /> : <RefreshCw className="h-4 w-4" />}
            <span>{t("patroli.log.muatUlang")}</span>
          </button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="lp-logp-saring">
          <SaringPtSite saring={saring} label={t("patroli.log.saringan")} />
          <div className="lp-logp-baris-saring">
            <label>
              <span>{t("patroli.log.dari")}</span>
              <input type="date" value={dari} max={sampai} onChange={(e) => e.target.value && setDari(e.target.value)} />
            </label>
            <label>
              <span>{t("patroli.log.sampai")}</span>
              <input type="date" value={sampai} min={dari} onChange={(e) => e.target.value && setSampai(e.target.value)} />
            </label>
            <label className="lp-logp-cari">
              <span>{t("patroli.log.cari")}</span>
              <input
                type="search"
                value={cari}
                placeholder={t("patroli.log.cariPlaceholder")}
                onChange={(e) => setCari(e.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="lp-logp-ringkas" role="tablist" aria-label={t("patroli.log.saringan")}>
          {(
            [
              ["semua", t("patroli.log.semua"), jumlahTercatat + jumlahDitolak],
              ["tercatat", t("patroli.log.tercatat"), jumlahTercatat],
              ["berfoto", t("patroli.log.berfoto"), jumlahFoto],
              ["ditolak", t("patroli.log.ditolak"), jumlahDitolak],
            ] as const
          ).map(([k, label, n]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={jenis === k}
              className={`lp-logp-ubin is-${k} ${jenis === k ? "is-aktif" : ""}`}
              onClick={() => setJenis(k)}
            >
              <b className="tabular-nums">{isLoading ? "–" : n}</b>
              <span>{label}</span>
            </button>
          ))}
        </div>

        {jumlahDitolak > 0 && jenis !== "ditolak" ? (
          <p className="lp-logp-peringatan">
            {t("patroli.log.adaDitolak", { n: jumlahDitolak })}{" "}
            <button type="button" onClick={() => setJenis("ditolak")}>
              {t("patroli.log.lihatDitolak")}
            </button>
          </p>
        ) : null}

        {error ? (
          <p className="lp-logp-kosong">{error instanceof Error ? error.message : String(error)}</p>
        ) : isLoading ? (
          <p className="lp-logp-kosong">
            <ProgressRing ukuran={28} label={t("patroli.log.memuat")} /> {t("patroli.log.memuat")}
          </p>
        ) : !baris.length ? (
          <p className="lp-logp-kosong">{t("patroli.log.kosong")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="lp-logp-tabel">
              <thead>
                <tr>
                  <th>{t("patroli.waktuScan", { zona: timezone })}</th>
                  <th>{t("patroli.petugas")}</th>
                  <th>Checkpoint</th>
                  <th>{t("patroli.log.foto")}</th>
                  <th>{t("patroli.catatan")}</th>
                  <th className="text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {baris.map((b) => {
                  const st = labelStatus(b);
                  return (
                    <tr key={`${b.jenis}-${b.id}`} className={b.jenis === "ditolak" ? "is-ditolak" : ""}>
                      <td className="font-mono tabular-nums whitespace-nowrap">
                        {formatTimestampTz(b.scanned_at, timezone)}
                      </td>
                      <td>
                        <div className="font-medium">{b.guard_name ?? "-"}</div>
                        <div className="lp-logp-redup">
                          {[b.guard_nik, b.site_name, saring.semuaPt ? b.company_name : null].filter(Boolean).join(" · ")}
                        </div>
                      </td>
                      <td>
                        {b.checkpoint_code ? (
                          <>
                            <span className="font-mono text-[var(--lp-safe-ink)]">{b.checkpoint_code}</span> ·{" "}
                            {b.checkpoint_name}
                          </>
                        ) : (
                          <span className="lp-logp-redup">{t("patroli.log.cpTidakDikenal")}</span>
                        )}
                        {b.jenis === "tercatat" && typeof b.distance_m === "number" ? (
                          <div className="lp-logp-redup tabular-nums">{t("patroli.dariCp", { m: b.distance_m })}</div>
                        ) : null}
                      </td>
                      <td>
                        {b.foto.length ? (
                          <div className="lp-logp-foto">
                            {b.foto.map((url, i) => (
                              <button
                                key={url}
                                type="button"
                                onClick={() => setLihat({ baris: b, i })}
                                aria-label={t("patroli.log.bukaFoto", { n: i + 1 })}
                              >
                                <img src={mediaUrl(url)} alt="" loading="lazy" />
                              </button>
                            ))}
                          </div>
                        ) : (
                          <span className="lp-logp-tanpa-foto">
                            <ImageOff className="h-4 w-4" aria-hidden="true" /> {t("patroli.log.tanpaFoto")}
                          </span>
                        )}
                      </td>
                      <td className="lp-logp-catatan">{b.notes || "-"}</td>
                      <td className="text-right">
                        <StatusText tone={st.tone} className="whitespace-normal">
                          {st.teks}
                        </StatusText>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      <Dialog
        open={Boolean(lihat)}
        onOpenChange={(o) => !o && setLihat(null)}
        title={lihat ? `${lihat.baris.checkpoint_code ?? ""} · ${lihat.baris.checkpoint_name ?? ""}` : ""}
        description={
          lihat
            ? `${lihat.baris.guard_name ?? "-"} · ${formatTimestampTz(lihat.baris.scanned_at, timezone)} · ${lihat.baris.site_name ?? ""}`
            : undefined
        }
        maxWidthClass="max-w-3xl"
      >
        {lihat && fotoAktif ? (
          <div className="lp-logp-penampil">
            <div className="lp-logp-penampil-gambar">
              <a href={mediaUrl(fotoAktif)} target="_blank" rel="noreferrer">
                <img src={mediaUrl(fotoAktif)} alt={t("patroli.log.bukaFoto", { n: lihat.i + 1 })} />
              </a>
              {lihat.baris.foto.length > 1 ? (
                <>
                  <button type="button" className="is-kiri" onClick={() => geser(-1)} aria-label="‹">
                    <ChevronLeft />
                  </button>
                  <button type="button" className="is-kanan" onClick={() => geser(1)} aria-label="›">
                    <ChevronRight />
                  </button>
                </>
              ) : null}
            </div>
            <p className="lp-logp-redup">
              {t("patroli.log.fotoKe", { i: lihat.i + 1, n: lihat.baris.foto.length })} · {lihat.baris.notes || "-"}
            </p>
          </div>
        ) : null}
      </Dialog>
    </Card>
  );
}
