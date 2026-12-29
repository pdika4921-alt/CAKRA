/**
 * Editor Master Gaji karyawan + Master Komponen Gaji per PT.
 *
 * Sebelumnya editor master gaji hanya ada di berkas cadangan
 * payroll-v2.tsx.bak dan master komponen tidak punya tampilan sama sekali,
 * padahal karyawan TANPA master gaji tidak ikut Generate Periode. Endpoint
 * server-nya sudah lengkap:
 *   GET  /api/payroll/v2/master-gaji?semua=1   (termasuk yang belum diisi)
 *   PUT  /api/payroll/v2/master-gaji/:userId
 *   GET/POST/PUT/DELETE /api/payroll/v2/components
 */
import { CincinMuat } from "@/components/ui/progress-ring";
import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Pencil, Plus, Search, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useBahasa } from "@/lib/bahasa";
import { downloadExcel } from "@/lib/file-export";
import { formatRupiah } from "@/lib/format";

export interface BarisMasterGaji {
  user_id: number;
  full_name: string;
  nik?: string | null;
  site_id: number | null;
  site_name?: string | null;
  role: string;
  punya_master: number;
  jabatan: "Anggota" | "Danru";
  gaji_pokok: number;
  tarif_lembur_per_jam: number;
  ikut_bpjs: number;
  potongan_bpjs_tetap: number;
  tunjangan_jabatan: number;
  tunjangan_parkir: number;
  uang_makan_per_hari: number;
}

export interface KomponenGaji {
  id: number;
  kode: string;
  nama: string;
  tipe: "PENDAPATAN" | "POTONGAN";
  metode: string;
  nilai: number;
  dasar: string | null;
  batas_upah: number | null;
  pemicu: string | null;
  ambang: number | null;
  urutan: number;
  aktif: number;
  berlaku_untuk: "SEMUA" | "JABATAN" | "LOKASI";
  berlaku_jabatan: string | null;
  berlaku_site_id: number | null;
}

const METODE = ["TETAP", "PER_HARI_HADIR", "PER_KEJADIAN", "PER_SHIFT", "PERSENTASE", "LEMBUR", "INSENTIF_PATROLI", "MANUAL"] as const;
const DASAR = ["", "gaji_pokok", "tunjangan_jabatan", "tunjangan_parkir", "uang_makan_per_hari", "tarif_lembur_per_jam"] as const;
const PEMICU = [
  "hadir", "tidak_hadir", "cuti", "izin", "sakit", "terlambat", "pulang_cepat",
  "lupa_absen", "izin_setengah_hari", "izin_tengah_jam", "shift_malam",
] as const;

/** Kolom template Excel master gaji (urutan = urutan kolom). */
const KOLOM_EXCEL = [
  ["nik", "NIK"],
  ["nama", "Nama"],
  ["jabatan", "Jabatan (Anggota/Danru)"],
  ["gaji_pokok", "Gaji Pokok"],
  ["tarif_lembur_per_jam", "Tarif Lembur per Jam"],
  ["tunjangan_jabatan", "Tunjangan Jabatan"],
  ["tunjangan_parkir", "Tunjangan Parkir"],
  ["uang_makan_per_hari", "Uang Makan per Hari"],
  ["ikut_bpjs", "Ikut BPJS (Ya/Tidak)"],
] as const;

function angka(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
  const digits = String(v ?? "").replace(/[^\d]/g, "");
  return digits ? Number(digits) : 0;
}
function ribuan(v: string | number): string {
  const d = String(v ?? "").replace(/[^\d]/g, "");
  return d ? d.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : "";
}
function normalNik(v: unknown): string {
  return String(v ?? "").replace(/\s+/g, "").replace(/^'/, "");
}

function RupiahField({ label, value, onChange, disabled }: { label: string; value: number; onChange: (n: number) => void; disabled?: boolean }) {
  return (
    <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
      <span>{label}</span>
      <Input inputMode="numeric" className="h-9 text-sm" disabled={disabled} value={ribuan(value)} onChange={(e) => onChange(angka(e.target.value))} />
    </label>
  );
}

/* ============================ MASTER GAJI ============================ */

function MasterGajiPanel({ companyQs, bolehUbah }: { companyQs: string; bolehUbah: boolean }) {
  const { t } = useBahasa();
  const qc = useQueryClient();
  const [cari, setCari] = useState("");
  const [edit, setEdit] = useState<BarisMasterGaji | null>(null);
  const [pesan, setPesan] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [mengimpor, setMengimpor] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const kunci = ["payroll-v2-master-gaji-semua", companyQs];
  const { data, isLoading, isError, error } = useQuery({
    queryKey: kunci,
    queryFn: () => apiFetch<BarisMasterGaji[]>(`/api/payroll/v2/master-gaji?semua=1${companyQs}`),
  });
  const baris = Array.isArray(data) ? data : [];
  const terfilter = useMemo(() => {
    const q = cari.trim().toLowerCase();
    if (!q) return baris;
    return baris.filter((b) => `${b.full_name} ${b.nik || ""} ${b.site_name || ""}`.toLowerCase().includes(q));
  }, [baris, cari]);
  const belumDiisi = baris.filter((b) => !b.punya_master).length;

  const segarkan = () => {
    qc.invalidateQueries({ queryKey: ["payroll-v2-master-gaji-semua"] });
    qc.invalidateQueries({ queryKey: ["payroll-v2-master-gaji"] });
    qc.invalidateQueries({ queryKey: ["payroll-v2-details"] });
  };

  const simpanSatu = (b: BarisMasterGaji) =>
    apiFetch<{ ok: boolean; slip_dihitung_ulang?: number }>(`/api/payroll/v2/master-gaji/${b.user_id}?${companyQs.replace(/^&/, "")}`, {
      method: "PUT",
      body: JSON.stringify({
        jabatan: b.jabatan,
        gaji_pokok: b.gaji_pokok,
        tarif_lembur_per_jam: b.tarif_lembur_per_jam,
        tunjangan_jabatan: b.tunjangan_jabatan,
        tunjangan_parkir: b.tunjangan_parkir,
        uang_makan_per_hari: b.uang_makan_per_hari,
        ikut_bpjs: Boolean(b.ikut_bpjs),
      }),
    });

  const simpan = useMutation({
    mutationFn: simpanSatu,
    onSuccess: (res, b) => {
      segarkan();
      setEdit(null);
      setPesan({ tone: "ok", text: t("keuangan.mg.tersimpan", { nama: b.full_name, n: res?.slip_dihitung_ulang ?? 0 }) });
    },
    onError: (e) => setPesan({ tone: "err", text: e instanceof Error ? e.message : String(e) }),
  });

  async function unduhTemplate() {
    const XLSX = await import("xlsx");
    const aoa: (string | number)[][] = [
      KOLOM_EXCEL.map(([, j]) => j),
      ...baris.map((b) => [
        String(b.nik || ""), b.full_name, b.jabatan, b.gaji_pokok, b.tarif_lembur_per_jam,
        b.tunjangan_jabatan, b.tunjangan_parkir, b.uang_makan_per_hari, b.ikut_bpjs ? "Ya" : "Tidak",
      ]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // NIK sebagai teks supaya Excel tidak membulatkan angka 16 digit.
    for (let r = 1; r < aoa.length; r++) {
      const ref = XLSX.utils.encode_cell({ r, c: 0 });
      if (ws[ref]) { ws[ref].t = "s"; ws[ref].z = "@"; }
    }
    ws["!cols"] = [{ wch: 20 }, { wch: 28 }, { wch: 20 }, { wch: 14 }, { wch: 18 }, { wch: 16 }, { wch: 16 }, { wch: 18 }, { wch: 18 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Master Gaji");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" });
    await downloadExcel({
      filename: "master-gaji-karyawan.xlsx",
      blob: new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
      title: t("keuangan.mg.judul"),
    });
  }

  async function impor(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setMengimpor(true);
    setPesan(null);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      if (!sheet) throw new Error(t("keuangan.mg.berkasKosong"));
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "" });
      const judul = (aoa[0] || []).map((h) => String(h).trim().toLowerCase());
      const idx = (kolom: string, label: string) => {
        const i = judul.findIndex((h) => h === label.toLowerCase() || h.startsWith(kolom.replace(/_/g, " ")));
        return i >= 0 ? i : KOLOM_EXCEL.findIndex(([k]) => k === kolom);
      };
      const pos = Object.fromEntries(KOLOM_EXCEL.map(([k, j]) => [k, idx(k, j)])) as Record<string, number>;
      const perNik = new Map(baris.filter((b) => b.nik).map((b) => [normalNik(b.nik), b]));
      let berhasil = 0;
      const dilewati: string[] = [];
      for (const row of aoa.slice(1)) {
        const nik = normalNik(row[pos.nik]);
        if (!nik) continue;
        const target = perNik.get(nik);
        if (!target) { dilewati.push(nik); continue; }
        const ikut = String(row[pos.ikut_bpjs] ?? "").trim().toLowerCase();
        await simpanSatu({
          ...target,
          jabatan: String(row[pos.jabatan] ?? "").trim().toLowerCase() === "danru" ? "Danru" : "Anggota",
          gaji_pokok: angka(row[pos.gaji_pokok]),
          tarif_lembur_per_jam: angka(row[pos.tarif_lembur_per_jam]),
          tunjangan_jabatan: angka(row[pos.tunjangan_jabatan]),
          tunjangan_parkir: angka(row[pos.tunjangan_parkir]),
          uang_makan_per_hari: angka(row[pos.uang_makan_per_hari]),
          ikut_bpjs: ["ya", "y", "1", "true", "yes"].includes(ikut) ? 1 : 0,
        });
        berhasil += 1;
      }
      segarkan();
      setPesan({
        tone: dilewati.length ? "err" : "ok",
        text: t("keuangan.mg.hasilImpor", { n: berhasil }) + (dilewati.length ? " " + t("keuangan.mg.nikTakDikenal", { daftar: dilewati.slice(0, 10).join(", ") }) : ""),
      });
    } catch (err) {
      setPesan({ tone: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setMengimpor(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-[var(--lp-ink-soft)]">{t("keuangan.mg.desc")}</p>
      {belumDiisi > 0 && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {t("keuangan.mg.belumDiisiInfo", { n: belumDiisi })}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--lp-ink-soft)]" />
          <Input className="h-9 text-sm" style={{ paddingLeft: "2.25rem" }} value={cari} onChange={(e) => setCari(e.target.value)} placeholder={t("keuangan.mg.cari")} aria-label={t("keuangan.mg.cari")} />
        </label>
        <Button type="button" size="sm" variant="outline" onClick={unduhTemplate} disabled={!baris.length}>
          <Download className="mr-1 h-4 w-4" />{t("keuangan.mg.unduhExcel")}
        </Button>
        {bolehUbah && (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={mengimpor}>
              <Upload className="mr-1 h-4 w-4" />{mengimpor ? t("keuangan.mg.mengimpor") : t("keuangan.mg.imporExcel")}
            </Button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={impor} aria-label={t("keuangan.mg.imporExcel")} />
          </>
        )}
      </div>
      {pesan && (
        <div role={pesan.tone === "err" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-xs ${pesan.tone === "err" ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}>
          {pesan.text}
        </div>
      )}
      {isLoading ? (
        <p className="text-sm text-[var(--lp-ink-soft)]"><CincinMuat />{t("keuangan.mg.memuat")}</p>
      ) : isError ? (
        <p role="alert" className="text-sm text-red-700">{(error as Error)?.message}</p>
      ) : terfilter.length === 0 ? (
        <p className="text-sm text-[var(--lp-ink-soft)]">{t("keuangan.mg.kosong")}</p>
      ) : (
        <ul className="divide-y divide-[var(--lp-line)] rounded-lg border border-[var(--lp-line)]">
          {terfilter.map((b) => (
            <li key={b.user_id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--lp-ink)]">
                  <span className="break-words">{b.full_name}</span>
                  {!b.punya_master && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">{t("keuangan.mg.belumDiisi")}</span>
                  )}
                </div>
                <div className="text-xs text-[var(--lp-ink-soft)] break-words">
                  {b.nik || "-"} • {b.jabatan} • {b.site_name || "-"}
                </div>
              </div>
              <div className="text-right text-xs">
                <div className="font-semibold text-[var(--lp-ink)]">{formatRupiah(b.gaji_pokok)}</div>
                <div className="text-[var(--lp-ink-soft)]">{b.ikut_bpjs ? t("keuangan.mg.ikutBpjs") : t("keuangan.mg.tanpaBpjs")}</div>
              </div>
              {bolehUbah && (
                <Button type="button" size="sm" variant="outline" className="h-8 px-2" onClick={() => setEdit({ ...b })} aria-label={t("keuangan.mg.ubahNama", { nama: b.full_name })}>
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!edit} onOpenChange={(v) => { if (!v) setEdit(null); }} title={edit ? t("keuangan.mg.ubahNama", { nama: edit.full_name }) : ""} description={t("keuangan.mg.ubahDesc")}>
        {edit && (
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => { e.preventDefault(); simpan.mutate(edit); }}
          >
            <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
              <span>{t("keuangan.mg.jabatan")}</span>
              <Select className="h-9 text-sm" value={edit.jabatan} onChange={(e) => setEdit({ ...edit, jabatan: e.target.value === "Danru" ? "Danru" : "Anggota" })}>
                <option value="Anggota">Anggota</option>
                <option value="Danru">Danru</option>
              </Select>
            </label>
            <RupiahField label={t("keuangan.mg.gajiPokok")} value={edit.gaji_pokok} onChange={(n) => setEdit({ ...edit, gaji_pokok: n })} />
            <RupiahField label={t("keuangan.mg.tarifLembur")} value={edit.tarif_lembur_per_jam} onChange={(n) => setEdit({ ...edit, tarif_lembur_per_jam: n })} />
            <RupiahField label={t("keuangan.mg.tunjJabatan")} value={edit.tunjangan_jabatan} onChange={(n) => setEdit({ ...edit, tunjangan_jabatan: n })} />
            <RupiahField label={t("keuangan.mg.tunjParkir")} value={edit.tunjangan_parkir} onChange={(n) => setEdit({ ...edit, tunjangan_parkir: n })} />
            <RupiahField label={t("keuangan.mg.uangMakan")} value={edit.uang_makan_per_hari} onChange={(n) => setEdit({ ...edit, uang_makan_per_hari: n })} />
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={Boolean(edit.ikut_bpjs)} onChange={(e) => setEdit({ ...edit, ikut_bpjs: e.target.checked ? 1 : 0 })} />
              <span>{t("keuangan.mg.ikutBpjsLabel")}</span>
            </label>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEdit(null)}>{t("keuangan.mg.batal")}</Button>
              <Button type="submit" size="sm" disabled={simpan.isPending}>{simpan.isPending ? t("keuangan.mg.menyimpan") : t("keuangan.mg.simpan")}</Button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}

/* =========================== MASTER KOMPONEN =========================== */

const KOMPONEN_BARU: Omit<KomponenGaji, "id"> = {
  kode: "", nama: "", tipe: "PENDAPATAN", metode: "TETAP", nilai: 0, dasar: null, batas_upah: null,
  pemicu: null, ambang: null, urutan: 0, aktif: 1, berlaku_untuk: "SEMUA", berlaku_jabatan: null, berlaku_site_id: null,
};

function KomponenPanel({ companyQs, companyId, bolehUbah }: { companyQs: string; companyId: number | null; bolehUbah: boolean }) {
  const { t } = useBahasa();
  const { sites } = useAuth();
  const sitePt = (sites || []).filter((s) => !companyId || Number(s.company_id) === companyId);
  const qc = useQueryClient();
  const [form, setForm] = useState<(Omit<KomponenGaji, "id"> & { id?: number }) | null>(null);
  const [pesan, setPesan] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const qs = companyQs.replace(/^&/, "?");

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["payroll-v2-components", companyQs],
    queryFn: () => apiFetch<KomponenGaji[]>(`/api/payroll/v2/components${qs}`),
  });
  const daftar = Array.isArray(data) ? data : [];
  const segarkan = () => qc.invalidateQueries({ queryKey: ["payroll-v2-components"] });

  const simpan = useMutation({
    mutationFn: (f: Omit<KomponenGaji, "id"> & { id?: number }) => {
      const body = JSON.stringify({
        ...f,
        nilai: Number(f.nilai) || 0,
        urutan: Number(f.urutan) || 0,
        dasar: f.dasar || null,
        pemicu: f.pemicu || null,
        batas_upah: f.batas_upah == null || f.batas_upah === ("" as unknown) ? null : Number(f.batas_upah),
        ambang: f.ambang == null || f.ambang === ("" as unknown) ? null : Number(f.ambang),
        berlaku_jabatan: f.berlaku_untuk === "JABATAN" ? f.berlaku_jabatan || "Anggota" : null,
        berlaku_site_id: f.berlaku_untuk === "LOKASI" ? Number(f.berlaku_site_id) || null : null,
      });
      return f.id
        ? apiFetch(`/api/payroll/v2/components/${f.id}${qs}`, { method: "PUT", body })
        : apiFetch(`/api/payroll/v2/components${qs}`, { method: "POST", body });
    },
    onSuccess: () => { segarkan(); setForm(null); setPesan({ tone: "ok", text: t("keuangan.kg.tersimpan") }); },
    onError: (e) => setPesan({ tone: "err", text: e instanceof Error ? e.message : String(e) }),
  });
  const hapus = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/payroll/v2/components/${id}${qs}`, { method: "DELETE" }),
    onSuccess: () => { segarkan(); setPesan({ tone: "ok", text: t("keuangan.kg.terhapus") }); },
    onError: (e) => setPesan({ tone: "err", text: e instanceof Error ? e.message : String(e) }),
  });

  const pakaiDasar = form && ["TETAP", "PER_HARI_HADIR", "PER_KEJADIAN", "PER_SHIFT", "PERSENTASE"].includes(form.metode);
  const pakaiPemicu = form && ["PER_KEJADIAN", "PER_SHIFT"].includes(form.metode);
  const pakaiBatas = form?.metode === "PERSENTASE";
  const pakaiAmbang = form?.metode === "INSENTIF_PATROLI";

  return (
    <div className="space-y-3">
      <p className="text-xs text-[var(--lp-ink-soft)]">{t("keuangan.kg.desc")}</p>
      {bolehUbah && (
        <Button type="button" size="sm" onClick={() => setForm({ ...KOMPONEN_BARU, urutan: daftar.length + 1 })}>
          <Plus className="mr-1 h-4 w-4" />{t("keuangan.kg.tambah")}
        </Button>
      )}
      {pesan && (
        <div role={pesan.tone === "err" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-xs ${pesan.tone === "err" ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}>
          {pesan.text}
        </div>
      )}
      {isLoading ? (
        <p className="text-sm text-[var(--lp-ink-soft)]"><CincinMuat />{t("keuangan.mg.memuat")}</p>
      ) : isError ? (
        <p role="alert" className="text-sm text-red-700">{(error as Error)?.message}</p>
      ) : daftar.length === 0 ? (
        <p className="text-sm text-[var(--lp-ink-soft)]">{t("keuangan.kg.kosong")}</p>
      ) : (
        <ul className="divide-y divide-[var(--lp-line)] rounded-lg border border-[var(--lp-line)]">
          {daftar.map((k) => (
            <li key={k.id} className={`flex items-center gap-3 px-3 py-2 ${k.aktif ? "" : "opacity-60"}`}>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-[var(--lp-ink)] break-words">
                  {k.nama} <span className="text-xs text-[var(--lp-ink-soft)]">({k.kode})</span>
                </div>
                <div className="text-xs text-[var(--lp-ink-soft)] break-words">
                  {k.tipe === "POTONGAN" ? t("keuangan.kg.potongan") : t("keuangan.kg.pendapatan")} • {t(`keuangan.kg.metode.${k.metode}` as never)}
                  {k.metode === "PERSENTASE" ? ` • ${k.nilai}%` : k.metode !== "LEMBUR" && k.metode !== "MANUAL" && !k.dasar ? ` • ${formatRupiah(k.nilai)}` : ""}
                  {!k.aktif ? ` • ${t("keuangan.kg.nonaktif")}` : ""}
                </div>
              </div>
              {bolehUbah && (
                <div className="flex gap-1">
                  <Button type="button" size="sm" variant="outline" className="h-8 px-2" onClick={() => setForm({ ...k })} aria-label={t("keuangan.kg.ubahNama", { nama: k.nama })}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button" size="sm" variant="outline" className="h-8 px-2" disabled={hapus.isPending}
                    aria-label={t("keuangan.kg.hapusNama", { nama: k.nama })}
                    onClick={() => { if (window.confirm(t("keuangan.kg.konfirmHapus", { nama: k.nama }))) hapus.mutate(k.id); }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!form} onOpenChange={(v) => { if (!v) setForm(null); }} title={form?.id ? t("keuangan.kg.ubahNama", { nama: form.nama }) : t("keuangan.kg.tambah")} description={t("keuangan.kg.formDesc")}>
        {form && (
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); simpan.mutate(form); }}>
            <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
              <span>{t("keuangan.kg.kode")}</span>
              <Input className="h-9 text-sm uppercase" required disabled={!!form.id} value={form.kode} onChange={(e) => setForm({ ...form, kode: e.target.value })} placeholder="TUNJ_TRANSPORT" />
            </label>
            <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
              <span>{t("keuangan.kg.nama")}</span>
              <Input className="h-9 text-sm" required value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} />
            </label>
            <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
              <span>{t("keuangan.kg.tipe")}</span>
              <Select className="h-9 text-sm" value={form.tipe} onChange={(e) => setForm({ ...form, tipe: e.target.value === "POTONGAN" ? "POTONGAN" : "PENDAPATAN" })}>
                <option value="PENDAPATAN">{t("keuangan.kg.pendapatan")}</option>
                <option value="POTONGAN">{t("keuangan.kg.potongan")}</option>
              </Select>
            </label>
            <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
              <span>{t("keuangan.kg.metodeLabel")}</span>
              <Select className="h-9 text-sm" value={form.metode} onChange={(e) => setForm({ ...form, metode: e.target.value })}>
                {METODE.map((m) => <option key={m} value={m}>{t(`keuangan.kg.metode.${m}` as never)}</option>)}
              </Select>
            </label>
            {pakaiDasar && (
              <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
                <span>{t("keuangan.kg.dasar")}</span>
                <Select className="h-9 text-sm" value={form.dasar || ""} onChange={(e) => setForm({ ...form, dasar: e.target.value || null })}>
                  {DASAR.map((d) => <option key={d} value={d}>{t(`keuangan.kg.dasar.${d || "nominal"}` as never)}</option>)}
                </Select>
              </label>
            )}
            {form.metode !== "MANUAL" && (
              <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
                <span>{form.metode === "PERSENTASE" ? t("keuangan.kg.nilaiPersen") : form.metode === "LEMBUR" ? t("keuangan.kg.nilaiPengali") : t("keuangan.kg.nilaiNominal")}</span>
                <Input className="h-9 text-sm" inputMode="decimal" value={String(form.nilai ?? "")} onChange={(e) => setForm({ ...form, nilai: e.target.value.replace(",", ".") as unknown as number })} />
              </label>
            )}
            {pakaiPemicu && (
              <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
                <span>{t("keuangan.kg.pemicu")}</span>
                <Select className="h-9 text-sm" value={form.pemicu || "hadir"} onChange={(e) => setForm({ ...form, pemicu: e.target.value })}>
                  {PEMICU.map((p) => <option key={p} value={p}>{t(`keuangan.kg.pemicu.${p}` as never)}</option>)}
                </Select>
              </label>
            )}
            {pakaiBatas && (
              <RupiahField label={t("keuangan.kg.batasUpah")} value={Number(form.batas_upah) || 0} onChange={(n) => setForm({ ...form, batas_upah: n || null })} />
            )}
            {pakaiAmbang && (
              <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
                <span>{t("keuangan.kg.ambang")}</span>
                <Input className="h-9 text-sm" inputMode="decimal" required value={form.ambang == null ? "" : String(form.ambang)} onChange={(e) => setForm({ ...form, ambang: e.target.value === "" ? null : (e.target.value.replace(",", ".") as unknown as number) })} />
              </label>
            )}
            <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
              <span>{t("keuangan.kg.berlakuUntuk")}</span>
              <Select className="h-9 text-sm" value={form.berlaku_untuk} onChange={(e) => setForm({ ...form, berlaku_untuk: e.target.value as KomponenGaji["berlaku_untuk"] })}>
                <option value="SEMUA">{t("keuangan.kg.berlakuSemua")}</option>
                <option value="JABATAN">{t("keuangan.kg.berlakuJabatan")}</option>
                <option value="LOKASI">{t("keuangan.kg.berlakuLokasi")}</option>
              </Select>
            </label>
            {form.berlaku_untuk === "JABATAN" && (
              <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
                <span>{t("keuangan.mg.jabatan")}</span>
                <Select className="h-9 text-sm" value={form.berlaku_jabatan || "Anggota"} onChange={(e) => setForm({ ...form, berlaku_jabatan: e.target.value })}>
                  <option value="Anggota">Anggota</option>
                  <option value="Danru">Danru</option>
                </Select>
              </label>
            )}
            {form.berlaku_untuk === "LOKASI" && (
              <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
                <span>{t("keuangan.kg.site")}</span>
                <Select className="h-9 text-sm" required value={form.berlaku_site_id ? String(form.berlaku_site_id) : ""} onChange={(e) => setForm({ ...form, berlaku_site_id: Number(e.target.value) || null })}>
                  <option value="">{t("keuangan.kg.pilihSite")}</option>
                  {sitePt.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </label>
            )}
            <label className="grid gap-1 text-xs text-[var(--lp-ink-soft)]">
              <span>{t("keuangan.kg.urutan")}</span>
              <Input className="h-9 text-sm" inputMode="numeric" value={String(form.urutan ?? 0)} onChange={(e) => setForm({ ...form, urutan: angka(e.target.value) })} />
            </label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={Boolean(form.aktif)} onChange={(e) => setForm({ ...form, aktif: e.target.checked ? 1 : 0 })} />
              <span>{t("keuangan.kg.aktif")}</span>
            </label>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setForm(null)}>{t("keuangan.mg.batal")}</Button>
              <Button type="submit" size="sm" disabled={simpan.isPending}>{simpan.isPending ? t("keuangan.mg.menyimpan") : t("keuangan.mg.simpan")}</Button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}

/* ================================ PANEL ================================ */

/** Panel bertab: Master Gaji | Komponen Gaji. Dipasang di tab "Pengaturan Nilai". */
export default function PayrollMasterPanel({ companyId, bolehUbah }: { companyId?: number | string | null; bolehUbah: boolean }) {
  const { t } = useBahasa();
  const [tab, setTab] = useState<"gaji" | "komponen">("gaji");
  const companyQs = companyId ? `&companyId=${companyId}` : "";
  return (
    <section className="space-y-3 rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-4" aria-label={t("keuangan.mg.judul")}>
      <div className="flex items-center gap-1 rounded-lg border border-[var(--lp-line)] p-1" role="tablist">
        {([["gaji", t("keuangan.mg.judul")], ["komponen", t("keuangan.kg.judul")]] as const).map(([id, label]) => (
          <button
            key={id} type="button" role="tab" aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${tab === id ? "bg-[var(--lp-navy)] text-[var(--lp-surface)]" : "text-[var(--lp-ink-soft)]"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "gaji" ? <MasterGajiPanel companyQs={companyQs} bolehUbah={bolehUbah} /> : <KomponenPanel companyQs={companyQs} companyId={companyId ? Number(companyId) : null} bolehUbah={bolehUbah} />}
    </section>
  );
}
