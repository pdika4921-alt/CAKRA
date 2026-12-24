/**
 * Import Jadwal Shift dari Excel / PDF (format "absen cakra").
 *
 * Alur: pilih site → pilih berkas → pratinjau (nama dicocokkan otomatis ke
 * personel PT, bisa dikoreksi) → simpan lewat /api/shifts/rosters/bulk.
 * Setelah tersimpan, petugas di PT dengan mode absen "Sesuai Jadwal" langsung
 * mendapat shift-nya saat absen.
 */
import { useMemo, useState } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useBahasa } from "@/lib/bahasa";
import {
  SHIFT_CAKRA,
  bacaBarisExcel,
  bacaTokenPdf,
  cocokkanPersonel,
  jumlahHari,
  petakanKode,
  tanggalIso,
  type BarisJadwal,
  type TokenPdf,
} from "@/lib/jadwal-cakra";

interface Personel {
  id: number;
  full_name: string;
  role: string;
  site_id: number | null;
}
interface SiteRingkas {
  id: number;
  name: string;
}
export interface HasilImport {
  created: number;
  updated: number;
  removed: number;
  skipped: number;
  locked: number;
}

async function bacaPdf(file: File): Promise<TokenPdf[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const token: TokenPdf[] = [];
  for (let h = 1; h <= doc.numPages; h++) {
    const isi = await (await doc.getPage(h)).getTextContent();
    for (const it of isi.items as Array<{ str?: string; transform?: number[]; width?: number }>) {
      if (!it.str?.trim() || !it.transform) continue;
      token.push({ teks: it.str, x: it.transform[4] + (it.width || 0) / 2, y: it.transform[5], halaman: h });
    }
  }
  return token;
}

async function bacaExcel(file: File): Promise<unknown[][]> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "" });
}

export function ImportJadwal(props: {
  open: boolean;
  onClose: () => void;
  companyId: number | null;
  sites: SiteRingkas[];
  personnel: Personel[];
  defaultSiteId?: number | null;
  onApplied: (r: HasilImport) => void;
}) {
  const { t } = useBahasa();
  const [siteId, setSiteId] = useState<number>(props.defaultSiteId || props.sites[0]?.id || 0);
  const [namaBerkas, setNamaBerkas] = useState("");
  const [baris, setBaris] = useState<BarisJadwal[]>([]);
  const [pilihan, setPilihan] = useState<Record<number, number>>({});
  const [bulan, setBulan] = useState(() => new Date().getMonth() + 1);
  const [tahun, setTahun] = useState(() => new Date().getFullYear());
  const [ganti, setGanti] = useState(true);
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);

  const reset = () => {
    setBaris([]);
    setPilihan({});
    setNamaBerkas("");
    setGalat(null);
  };

  const muatBerkas = async (file: File | null) => {
    reset();
    if (!file) return;
    setSibuk(true);
    setNamaBerkas(file.name);
    try {
      const pdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
      const hasil = pdf ? bacaTokenPdf(await bacaPdf(file)) : bacaBarisExcel(await bacaExcel(file));
      if (hasil.baris.length === 0) throw new Error(t("shift.imp.tidakAdaBaris"));
      if (hasil.bulan) setBulan(hasil.bulan);
      if (hasil.tahun) setTahun(hasil.tahun);
      setBaris(hasil.baris);
      const awal: Record<number, number> = {};
      hasil.baris.forEach((b, i) => {
        const p = cocokkanPersonel(b.nama, props.personnel);
        awal[i] = p?.id ?? 0;
      });
      setPilihan(awal);
    } catch (e) {
      setGalat(e instanceof Error ? e.message : String(e));
    } finally {
      setSibuk(false);
    }
  };

  const hari = jumlahHari(tahun, bulan);
  const kodeTakDikenal = useMemo(() => {
    const set = new Set<string>();
    baris.forEach((b) => b.kode.forEach((k) => k && !petakanKode(k).dikenal && set.add(k)));
    return Array.from(set);
  }, [baris]);

  const ringkas = (b: BarisJadwal) => {
    const hit = new Map<string, number>();
    b.kode.slice(0, hari).forEach((k) => {
      const kunci = k ? petakanKode(k).kodeFile : "–";
      hit.set(kunci, (hit.get(kunci) || 0) + 1);
    });
    return Array.from(hit.entries())
      .map(([k, n]) => `${k}×${n}`)
      .join(" ");
  };

  const jumlahCocok = Object.values(pilihan).filter((id) => id > 0).length;
  const dipakaiGanda = useMemo(() => {
    const hit = new Map<number, number>();
    Object.values(pilihan).forEach((id) => id > 0 && hit.set(id, (hit.get(id) || 0) + 1));
    return new Set(Array.from(hit.entries()).filter(([, n]) => n > 1).map(([id]) => id));
  }, [pilihan]);

  const simpan = async () => {
    setGalat(null);
    if (!siteId) return setGalat(t("shift.imp.pilihSite"));
    if (jumlahCocok === 0) return setGalat(t("shift.imp.belumAdaCocok"));
    if (dipakaiGanda.size > 0) return setGalat(t("shift.imp.personelGanda"));
    const entries: Array<{ userId: number; date: string; code: string | null }> = [];
    const kodeDipakai = new Set<string>();
    baris.forEach((b, i) => {
      const userId = pilihan[i];
      if (!userId) return;
      for (let d = 1; d <= hari; d++) {
        const { code } = petakanKode(b.kode[d - 1] || "O");
        if (code) kodeDipakai.add(code);
        entries.push({ userId, date: tanggalIso(tahun, bulan, d), code });
      }
    });
    const shiftDefs = SHIFT_CAKRA.filter((s) => kodeDipakai.has(s.code)).map((s) => ({
      code: s.code,
      name: s.name,
      start: s.start,
      end: s.end,
      hours: s.hours,
    }));
    if (shiftDefs.length === 0) return setGalat(t("shift.imp.semuaLibur"));

    setSibuk(true);
    const total: HasilImport = { created: 0, updated: 0, removed: 0, skipped: 0, locked: 0 };
    try {
      // Batas server 3200 entri per simpan — dipecah per kelompok petugas.
      for (let i = 0; i < entries.length; i += 3100) {
        const r = await apiFetch<HasilImport>("/api/shifts/rosters/bulk", {
          method: "POST",
          body: JSON.stringify({
            companyId: props.companyId || undefined,
            siteId,
            shiftDefs,
            entries: entries.slice(i, i + 3100),
            replaceExisting: ganti,
            patternName: `Import ${namaBerkas}`.slice(0, 80),
          }),
        });
        (Object.keys(total) as Array<keyof HasilImport>).forEach((k) => (total[k] += r[k] || 0));
      }
      props.onApplied(total);
      reset();
    } catch (e) {
      setGalat(e instanceof Error ? e.message : String(e));
    } finally {
      setSibuk(false);
    }
  };

  const NAMA_BULAN = Array.from({ length: 12 }, (_, i) =>
    new Intl.DateTimeFormat("id-ID", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, i, 1))),
  );

  return (
    <Dialog
      open={props.open}
      onOpenChange={(o) => {
        if (!o) props.onClose();
      }}
      title={t("shift.imp.judul")}
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-3 text-sm">
        <p className="text-[var(--lp-ink-soft)]">{t("shift.imp.desk")}</p>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block font-medium">{t("shift.imp.site")}</span>
            <Select value={String(siteId)} onChange={(e) => setSiteId(Number(e.target.value))}>
              {props.sites.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          </label>
          <label className="block">
            <span className="mb-1 block font-medium">{t("shift.imp.berkas")}</span>
            <span className="flex items-center gap-2 rounded-lg border border-dashed border-[var(--lp-line)] p-2">
              <FileSpreadsheet className="h-4 w-4 shrink-0" aria-hidden="true" />
              <input
                type="file"
                accept=".xlsx,.xls,.csv,.pdf,application/pdf"
                className="w-full text-xs"
                onChange={(e) => void muatBerkas(e.target.files?.[0] ?? null)}
              />
            </span>
          </label>
        </div>

        <div className="rounded-lg bg-[var(--lp-paper)] p-2 text-xs text-[var(--lp-ink-soft)]">
          <b>{t("shift.imp.keterangan")}</b>{" "}
          {SHIFT_CAKRA.map((s) => s.name).join(" · ")} · O · {t("shift.imp.libur")}
        </div>

        {sibuk && !baris.length ? <p>{t("shift.imp.membaca")}</p> : null}

        {baris.length > 0 ? (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <label>
                <span className="mb-1 block font-medium">{t("shift.imp.bulan")}</span>
                <Select value={String(bulan)} onChange={(e) => setBulan(Number(e.target.value))}>
                  {NAMA_BULAN.map((n, i) => (
                    <option key={n} value={i + 1}>{n}</option>
                  ))}
                </Select>
              </label>
              <label>
                <span className="mb-1 block font-medium">{t("shift.imp.tahun")}</span>
                <Select value={String(tahun)} onChange={(e) => setTahun(Number(e.target.value))}>
                  {[tahun - 1, tahun, tahun + 1].map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </Select>
              </label>
              <span className="pb-2 text-xs text-[var(--lp-ink-soft)]">
                {t("shift.imp.ringkasan", { baris: baris.length, cocok: jumlahCocok, hari })}
              </span>
            </div>

            {kodeTakDikenal.length ? (
              <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
                {t("shift.imp.kodeLain", { kode: kodeTakDikenal.join(", ") })}
              </p>
            ) : null}

            <div className="max-h-[45vh] overflow-auto rounded-lg border border-[var(--lp-line)]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-[var(--lp-surface)]">
                  <tr className="text-left">
                    <th className="p-2">{t("shift.imp.namaBerkas")}</th>
                    <th className="p-2">{t("shift.imp.personel")}</th>
                    <th className="p-2">{t("shift.imp.isi")}</th>
                  </tr>
                </thead>
                <tbody>
                  {baris.map((b, i) => (
                    <tr key={i} className="border-t border-[var(--lp-line)] align-top">
                      <td className="p-2">
                        <div className="font-medium">{b.nama}</div>
                        {b.jabatan ? <div className="text-[var(--lp-ink-soft)]">{b.jabatan}</div> : null}
                      </td>
                      <td className="p-2">
                        <Select
                          value={String(pilihan[i] ?? 0)}
                          onChange={(e) => setPilihan((p) => ({ ...p, [i]: Number(e.target.value) }))}
                          className={dipakaiGanda.has(pilihan[i]) ? "border-red-500" : ""}
                        >
                          <option value="0">{t("shift.imp.lewati")}</option>
                          {props.personnel.map((p) => (
                            <option key={p.id} value={p.id}>{p.full_name}</option>
                          ))}
                        </Select>
                      </td>
                      <td className="p-2 font-mono text-[11px] text-[var(--lp-ink-soft)]">{ringkas(b)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <label className="flex items-center gap-2">
              <input type="checkbox" checked={ganti} onChange={(e) => setGanti(e.target.checked)} />
              {t("shift.imp.gantiLama")}
            </label>
          </>
        ) : null}

        {galat ? <p role="alert" className="text-xs text-red-700">{galat}</p> : null}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={props.onClose}>{t("shift.batal")}</Button>
          <Button size="sm" disabled={sibuk || baris.length === 0} onClick={() => void simpan()}>
            <Upload className="h-4 w-4" aria-hidden="true" />
            {sibuk && baris.length ? t("shift.imp.menyimpan") : t("shift.imp.simpan")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
