/**
 * Alat Perbaikan (khusus Super Admin) — Pengaturan → Perbaikan.
 *
 * Cari akun → sistem memeriksa semua penyebab umum gagal masuk / gagal absen
 * → tiap masalah punya tombol perbaikan. Ditambah "Pemeriksaan Sistem" yang
 * mendaftar hal-hal yang perlu ditindaklanjuti di seluruh PT.
 * Server: server/perbaikan.ts.
 */
import { CincinMuat } from "@/components/ui/progress-ring";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Info, RefreshCw, Search, Wrench, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";
import { ROLE_LABELS } from "@/lib/format";

type Tingkat = "ok" | "info" | "peringatan" | "masalah";
type KodeAksi = "aktifkan" | "setujui" | "reset_perangkat" | "reset_wajah" | "reset_sandi" | "keluarkan_sesi";

interface RingkasPengguna {
  id: number; full_name: string; email: string; nik: string | null; role: string;
  company_id: number; company_name: string | null; site_name: string | null;
  is_active: number; approval_status: string;
}
interface HasilCek { kode: string; judul: string; tingkat: Tingkat; pesan: string; aksi?: KodeAksi[] }
interface Diagnosa { pengguna: RingkasPengguna; cek: HasilCek[] }
interface ItemRingkasan {
  kode: string; judul: string; tingkat: Tingkat; jumlah: number; saran: string;
  contoh: Array<{ id?: number; label: string; pengguna?: boolean }>;
}

const WARNA: Record<Tingkat, string> = {
  ok: "border-green-200 bg-green-50 text-green-900",
  info: "border-sky-200 bg-sky-50 text-sky-900",
  peringatan: "border-amber-200 bg-amber-50 text-amber-900",
  masalah: "border-red-200 bg-red-50 text-red-900",
};
function IkonTingkat({ t }: { t: Tingkat }) {
  const cls = "h-4 w-4 shrink-0";
  if (t === "ok") return <CheckCircle2 className={cls} aria-hidden="true" />;
  if (t === "info") return <Info className={cls} aria-hidden="true" />;
  if (t === "peringatan") return <AlertTriangle className={cls} aria-hidden="true" />;
  return <XCircle className={cls} aria-hidden="true" />;
}

const LABEL_AKSI: Record<KodeAksi, KunciTeks> = {
  aktifkan: "pengaturan.pb.aksiAktifkan",
  setujui: "pengaturan.pb.aksiSetujui",
  reset_perangkat: "pengaturan.pb.aksiResetPerangkat",
  reset_wajah: "pengaturan.pb.aksiResetWajah",
  reset_sandi: "pengaturan.pb.aksiResetSandi",
  keluarkan_sesi: "pengaturan.pb.aksiKeluarkanSesi",
};
const KONFIRMASI: Partial<Record<KodeAksi, KunciTeks>> = {
  reset_sandi: "pengaturan.pb.konfirmResetSandi",
  reset_wajah: "pengaturan.pb.konfirmResetWajah",
  keluarkan_sesi: "pengaturan.pb.konfirmKeluarkanSesi",
};

export default function PanelPerbaikan() {
  const { t } = useBahasa();
  const qc = useQueryClient();
  const [kataCari, setKataCari] = useState("");
  const [kueri, setKueri] = useState("");
  const [pilihId, setPilihId] = useState<number | null>(null);
  const [pesan, setPesan] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const cari = useQuery({
    queryKey: ["perbaikan-cari", kueri],
    queryFn: () => apiFetch<{ hasil: RingkasPengguna[] }>(`/api/admin/perbaikan/cari?q=${encodeURIComponent(kueri)}`),
    enabled: kueri.length >= 2,
  });
  const diagnosa = useQuery({
    queryKey: ["perbaikan-diagnosa", pilihId],
    queryFn: () => apiFetch<Diagnosa>(`/api/admin/perbaikan/pengguna/${pilihId}`),
    enabled: pilihId != null,
  });
  const ringkasan = useQuery({
    queryKey: ["perbaikan-ringkasan"],
    queryFn: () => apiFetch<{ item: ItemRingkasan[] }>(`/api/admin/perbaikan/ringkasan`),
  });

  const jalankan = useMutation({
    mutationFn: (aksi: KodeAksi) =>
      apiFetch<Diagnosa & { pesan: string; sandiSementara?: string }>(`/api/admin/perbaikan/pengguna/${pilihId}/aksi`, {
        method: "POST",
        body: JSON.stringify({ aksi }),
      }),
    onSuccess: (res) => {
      qc.setQueryData(["perbaikan-diagnosa", pilihId], { pengguna: res.pengguna, cek: res.cek });
      qc.invalidateQueries({ queryKey: ["perbaikan-ringkasan"] });
      qc.invalidateQueries({ queryKey: ["perbaikan-cari"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      setPesan({ tone: "ok", text: res.pesan });
    },
    onError: (e) => setPesan({ tone: "err", text: e instanceof Error ? e.message : String(e) }),
  });

  const pilih = (id: number) => {
    setPilihId(id);
    setPesan(null);
    window.setTimeout(() => document.getElementById("lp-perbaikan-diagnosa")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const tekanAksi = (aksi: KodeAksi, nama: string) => {
    const k = KONFIRMASI[aksi];
    if (k && !window.confirm(t(k, { nama }))) return;
    jalankan.mutate(aksi);
  };

  const d = diagnosa.data;
  const jumlahMasalah = d ? d.cek.filter((c) => c.tingkat === "masalah").length : 0;

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-4">
        <div className="flex items-start gap-2">
          <Wrench className="mt-0.5 h-4 w-4 text-[var(--lp-ink-soft)]" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-semibold text-[var(--lp-ink)]">{t("pengaturan.pb.judulCari")}</h3>
            <p className="text-xs text-[var(--lp-ink-soft)]">{t("pengaturan.pb.descCari")}</p>
          </div>
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setKueri(kataCari.trim()); }}>
          <label className="relative flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--lp-ink-soft)]" aria-hidden="true" />
            <Input className="h-10 text-sm" style={{ paddingLeft: "2.25rem" }} value={kataCari} onChange={(e) => setKataCari(e.target.value)} placeholder={t("pengaturan.pb.cariPh")} aria-label={t("pengaturan.pb.cariPh")} />
          </label>
          <Button type="submit" size="sm" className="h-10">{t("pengaturan.pb.tombolCari")}</Button>
        </form>
        {kueri.length >= 2 && (
          cari.isLoading ? <p className="text-xs text-[var(--lp-ink-soft)]"><CincinMuat />{t("pengaturan.pb.memuat")}</p>
          : cari.isError ? <p role="alert" className="text-xs text-red-700">{(cari.error as Error)?.message}</p>
          : (cari.data?.hasil ?? []).length === 0 ? <p className="text-xs text-[var(--lp-ink-soft)]">{t("pengaturan.pb.tidakDitemukan")}</p>
          : (
            <ul className="divide-y divide-[var(--lp-line)] rounded-lg border border-[var(--lp-line)]">
              {(cari.data?.hasil ?? []).map((u) => (
                <li key={u.id}>
                  <button type="button" onClick={() => pilih(u.id)} className={`w-full px-3 py-2 text-left ${pilihId === u.id ? "bg-[var(--lp-line)]/40" : ""}`}>
                    <div className="text-sm font-medium text-[var(--lp-ink)] break-words">{u.full_name}</div>
                    <div className="text-xs text-[var(--lp-ink-soft)] break-all">
                      {u.email} • {ROLE_LABELS[u.role as keyof typeof ROLE_LABELS] || u.role} • {u.company_name || "-"}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )
        )}
      </section>

      {pilihId != null && (
        <section id="lp-perbaikan-diagnosa" className="space-y-3 rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-4" aria-live="polite">
          {diagnosa.isLoading || !d ? (
            <p className="text-xs text-[var(--lp-ink-soft)]">{diagnosa.isError ? (diagnosa.error as Error)?.message : t("pengaturan.pb.memuat")}</p>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[var(--lp-ink)] break-words">{d.pengguna.full_name}</h3>
                  <p className="text-xs text-[var(--lp-ink-soft)] break-all">
                    {d.pengguna.email} • NIK {d.pengguna.nik || "-"} • {d.pengguna.company_name || "-"} • {d.pengguna.site_name || "-"}
                  </p>
                  <p className={`mt-1 text-xs font-semibold ${jumlahMasalah ? "text-red-700" : "text-green-700"}`}>
                    {jumlahMasalah ? t("pengaturan.pb.adaMasalah", { n: jumlahMasalah }) : t("pengaturan.pb.tidakAdaMasalah")}
                  </p>
                </div>
                <Button type="button" size="sm" variant="outline" className="h-8 px-2" onClick={() => diagnosa.refetch()} aria-label={t("pengaturan.pb.periksaUlang")}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </div>
              {pesan && (
                <div role={pesan.tone === "err" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-xs ${pesan.tone === "err" ? WARNA.masalah : WARNA.ok}`}>
                  {pesan.text}
                </div>
              )}
              <ul className="space-y-2">
                {d.cek.map((c) => (
                  <li key={c.kode} className={`rounded-lg border px-3 py-2 ${WARNA[c.tingkat]}`}>
                    <div className="flex items-center gap-2 text-sm font-semibold"><IkonTingkat t={c.tingkat} />{c.judul}</div>
                    <p className="mt-1 text-xs leading-relaxed">{c.pesan}</p>
                    {c.aksi?.length ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {c.aksi.map((a) => (
                          <Button key={a} type="button" size="sm" variant={c.tingkat === "masalah" ? "default" : "outline"} className="h-8 text-xs"
                            disabled={jalankan.isPending} onClick={() => tekanAksi(a, d.pengguna.full_name)}>
                            {t(LABEL_AKSI[a])}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      <section className="space-y-3 rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--lp-ink)]">{t("pengaturan.pb.judulSistem")}</h3>
            <p className="text-xs text-[var(--lp-ink-soft)]">{t("pengaturan.pb.descSistem")}</p>
          </div>
          <Button type="button" size="sm" variant="outline" className="h-8 px-2" onClick={() => ringkasan.refetch()} aria-label={t("pengaturan.pb.periksaUlang")}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
        {ringkasan.isLoading ? <p className="text-xs text-[var(--lp-ink-soft)]"><CincinMuat />{t("pengaturan.pb.memuat")}</p>
        : ringkasan.isError ? <p role="alert" className="text-xs text-red-700">{(ringkasan.error as Error)?.message}</p>
        : (
          <ul className="space-y-2">
            {(ringkasan.data?.item ?? []).map((it) => {
              const tingkat: Tingkat = it.jumlah === 0 ? "ok" : it.tingkat;
              return (
                <li key={it.kode} className={`rounded-lg border px-3 py-2 ${WARNA[tingkat]}`}>
                  <details>
                    <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                      <IkonTingkat t={tingkat} />
                      <span className="flex-1">{it.judul}</span>
                      <span className="rounded-full bg-white/70 px-2 py-0.5 text-xs">{it.jumlah}</span>
                    </summary>
                    <p className="mt-1 text-xs leading-relaxed">{it.saran}</p>
                    {it.contoh.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {it.contoh.map((c, i) => (
                          <li key={`${it.kode}-${c.id ?? i}`} className="text-xs">
                            {c.pengguna && c.id ? (
                              <button type="button" className="underline underline-offset-2" onClick={() => pilih(c.id!)}>{c.label}</button>
                            ) : c.label}
                          </li>
                        ))}
                        {it.jumlah > it.contoh.length && <li className="text-xs opacity-75">{t("pengaturan.pb.danLainnya", { n: it.jumlah - it.contoh.length })}</li>}
                      </ul>
                    )}
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
