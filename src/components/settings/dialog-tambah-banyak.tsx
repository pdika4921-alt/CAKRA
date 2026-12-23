import { useEffect, useState, type ChangeEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useBahasa } from "@/lib/bahasa";

/**
 * Tambah banyak pengguna sekaligus (Super Admin, Pengaturan → Pengguna).
 *
 * Kolom berkas mengikuti formulir Daftar Baru: NIK, Nama Lengkap, Email,
 * No HP, Kata Sandi, Site (+ Peran opsional). Alur: pilih berkas → server
 * memeriksa tanpa menyimpan (pratinjau) → "Buat N akun". Pustaka xlsx dimuat
 * hanya saat dipakai supaya bundel aplikasi tidak membengkak.
 */

type Kolom = "nik" | "nama" | "email" | "hp" | "sandi" | "site" | "peran";

const JUDUL_TEMPLATE: Array<[Kolom, string]> = [
  ["nik", "NIK"],
  ["nama", "Nama Lengkap"],
  ["email", "Email"],
  ["hp", "No HP"],
  ["sandi", "Kata Sandi"],
  ["site", "Site"],
  ["peran", "Peran"],
];

/** Judul kolom yang dikenali (huruf kecil, spasi tunggal). */
const ALIAS_KOLOM: Record<string, Kolom> = {
  nik: "nik",
  "no induk": "nik",
  "nomor induk": "nik",
  "nik / no induk": "nik",
  "nama lengkap": "nama",
  nama: "nama",
  "full name": "nama",
  name: "nama",
  email: "email",
  "e-mail": "email",
  "no hp": "hp",
  "no. hp": "hp",
  "nomor hp": "hp",
  hp: "hp",
  telepon: "hp",
  "no telepon": "hp",
  "no wa": "hp",
  whatsapp: "hp",
  phone: "hp",
  "kata sandi": "sandi",
  sandi: "sandi",
  password: "sandi",
  site: "site",
  lokasi: "site",
  "site penugasan": "site",
  "kode site": "site",
  peran: "peran",
  role: "peran",
  jabatan: "peran",
};

export interface BarisBerkas {
  baris: number;
  nik: string;
  nama: string;
  email: string;
  hp: string;
  sandi: string;
  site: string;
  peran: string;
}

interface HasilServer {
  perusahaan: string;
  total: number;
  valid: number;
  gagal: number;
  dibuat: number;
  dryRun: boolean;
  hasil: Array<{ baris: number; nama: string; email: string; ok: boolean; galat: string[]; id?: number }>;
}

const normJudul = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Ubah isi lembar (array of array) menjadi baris pengguna. Baris judul =
 * baris pertama yang memuat kolom Email. Baris kosong dilewati. Galat yang
 * hanya terlihat di sisi klien (NIK tersimpan sebagai angka) dikembalikan
 * terpisah per nomor baris Excel.
 */
export function bacaLembar(aoa: unknown[][]): { rows: BarisBerkas[]; galatKlien: Record<number, string[]> } {
  const idxJudul = aoa.findIndex((r) => Array.isArray(r) && r.some((c) => ALIAS_KOLOM[normJudul(c)] === "email"));
  if (idxJudul < 0) throw new Error("Kolom Email tidak ditemukan. Gunakan template yang disediakan.");
  const peta = new Map<number, Kolom>();
  (aoa[idxJudul] as unknown[]).forEach((c, i) => {
    const k = ALIAS_KOLOM[normJudul(c)];
    if (k && ![...peta.values()].includes(k)) peta.set(i, k);
  });
  const rows: BarisBerkas[] = [];
  const galatKlien: Record<number, string[]> = {};
  for (let i = idxJudul + 1; i < aoa.length; i++) {
    const r = aoa[i] || [];
    if (!r.some((c) => String(c ?? "").trim() !== "")) continue;
    const b: BarisBerkas = { baris: i + 1, nik: "", nama: "", email: "", hp: "", sandi: "", site: "", peran: "" };
    peta.forEach((kolom, idx) => {
      const v = r[idx];
      if (kolom === "nik" && typeof v === "number") {
        // Excel hanya menyimpan 15 digit angka: NIK 16 digit yang diketik
        // sebagai angka sudah berubah digit terakhirnya.
        if (Math.abs(v) >= 1e15) {
          (galatKlien[b.baris] ||= []).push(
            "NIK tersimpan sebagai angka di Excel (digit terakhir bisa berubah). Format kolom NIK sebagai Teks lalu ketik ulang.",
          );
        }
        b.nik = Number.isInteger(v) ? BigInt(v).toString() : String(v);
        return;
      }
      if ((kolom === "hp" || kolom === "sandi") && typeof v === "number") {
        b[kolom] = Number.isInteger(v) ? BigInt(v).toString() : String(v);
        if (kolom === "hp" && !b.hp.startsWith("0") && !b.hp.startsWith("62")) b.hp = `0${b.hp}`;
        return;
      }
      b[kolom] = String(v ?? "").trim();
    });
    rows.push(b);
  }
  return { rows, galatKlien };
}

async function bacaBerkas(file: File) {
  const XLSX = await import("xlsx");
  const nama = file.name.toLowerCase();
  let wb;
  if (nama.endsWith(".csv") || file.type === "text/csv") {
    const teks = (await file.text()).replace(/^\uFEFF/, "");
    // Excel berbahasa Indonesia menyimpan CSV dengan titik koma.
    const barisPertama = teks.split(/\r?\n/, 1)[0] || "";
    const pemisah = (barisPertama.match(/;/g)?.length || 0) > (barisPertama.match(/,/g)?.length || 0) ? ";" : ",";
    const teksKoma =
      pemisah === ";"
        ? teks
            .split(/\r?\n/)
            .map((l) =>
              l
                .split(";")
                .map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c))
                .join(","),
            )
            .join("\n")
        : teks;
    wb = XLSX.read(teksKoma, { type: "string", raw: true });
  } else {
    wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  }
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) throw new Error("Berkas kosong.");
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "" });
  return bacaLembar(aoa);
}

async function unduhTemplate(sites: Array<{ code: string; name: string }>) {
  const XLSX = await import("xlsx");
  const contohSite = sites[0]?.code || sites[0]?.name || "KODE-SITE";
  const aoa = [
    JUDUL_TEMPLATE.map(([, j]) => j),
    ["3201010101010001", "Budi Santoso", "budi@contoh.co.id", "081234567890", "1234", contohSite, "Petugas"],
    ["3201010101010002", "Siti Aminah", "siti@contoh.co.id", "081298765432", "", contohSite, "Supervisor"],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // NIK & No HP sebagai TEKS supaya Excel tidak membulatkan angka panjang.
  for (let r = 1; r <= 400; r++) {
    for (const c of [0, 3]) {
      const ref = XLSX.utils.encode_cell({ r, c });
      const cell = ws[ref];
      if (cell) {
        cell.t = "s";
        cell.v = String(cell.v);
        cell.z = "@";
      } else {
        ws[ref] = { t: "s", v: "", z: "@" };
      }
    }
  }
  ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 400, c: JUDUL_TEMPLATE.length - 1 } });
  ws["!cols"] = [{ wch: 20 }, { wch: 26 }, { wch: 28 }, { wch: 16 }, { wch: 14 }, { wch: 18 }, { wch: 14 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Pengguna");
  const daftar = XLSX.utils.aoa_to_sheet([
    ["Kode Site", "Nama Site"],
    ...sites.map((s) => [s.code || "", s.name]),
    [],
    ["Peran yang diterima:", "Petugas, Supervisor, Admin, Owner, Klien (kosong = Petugas)"],
    ["Admin/Owner:", "kolom Site boleh dikosongkan"],
  ]);
  daftar["!cols"] = [{ wch: 22 }, { wch: 50 }];
  XLSX.utils.book_append_sheet(wb, daftar, "Daftar Site");
  XLSX.writeFile(wb, "template-tambah-banyak-pengguna.xlsx");
}

export default function DialogTambahBanyak({
  open,
  onOpenChange,
  companies,
  semuaSite,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Semua PT yang bisa dipilih (super admin). */
  companies: Array<{ id: number; name: string }>;
  /** Site semua PT; disaring sesuai PT terpilih untuk template. */
  semuaSite: Array<{ code: string; name: string; company_id: number }>;
}) {
  const { t } = useBahasa();
  /*
   * PT tujuan dipilih DI DALAM dialog dan wajib dipilih ulang tiap kali
   * dialog dibuka. Dulu PT diambil diam-diam dari pilihan perusahaan di
   * header, sehingga file BPS pernah terkirim ke PT Cakrawala ("site
   * Jakarta Pusat tidak ditemukan").
   */
  const [companyId, setCompanyId] = useState<number | null>(null);
  useEffect(() => {
    if (open) setCompanyId(null);
  }, [open]);
  const namaPerusahaan = companies.find((c) => c.id === companyId)?.name ?? "";
  const sites = companyId ? semuaSite.filter((s) => s.company_id === companyId) : [];
  const qc = useQueryClient();
  const [namaBerkas, setNamaBerkas] = useState("");
  const [rows, setRows] = useState<BarisBerkas[]>([]);
  const [galatKlien, setGalatKlien] = useState<Record<number, string[]>>({});
  const [hasil, setHasil] = useState<HasilServer | null>(null);
  const [sibuk, setSibuk] = useState<"periksa" | "simpan" | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  const [selesai, setSelesai] = useState<string | null>(null);

  const reset = () => {
    setNamaBerkas("");
    setRows([]);
    setGalatKlien({});
    setHasil(null);
    setGalat(null);
    setSelesai(null);
  };

  const kirim = (data: BarisBerkas[], dryRun: boolean) =>
    apiFetch<HasilServer>("/api/admin/users/bulk", {
      method: "POST",
      body: JSON.stringify({ companyId, dryRun, rows: data }),
    });

  const pilihBerkas = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    reset();
    setNamaBerkas(file.name);
    setSibuk("periksa");
    try {
      const baca = await bacaBerkas(file).catch((err) => {
        throw err instanceof Error && /Kolom Email|kosong/.test(err.message) ? err : new Error(t("pengaturan.banyakGagalBaca"));
      });
      if (baca.rows.length === 0) throw new Error("Berkas tidak berisi baris pengguna.");
      setRows(baca.rows);
      setGalatKlien(baca.galatKlien);
      setHasil(await kirim(baca.rows, true));
    } catch (err) {
      setGalat(err instanceof Error ? err.message : t("pengaturan.banyakGagalBaca"));
    } finally {
      setSibuk(null);
    }
  };

  // Baris yang lolos pemeriksaan server DAN klien.
  const siapDibuat = hasil
    ? hasil.hasil.filter((h) => h.ok && !galatKlien[h.baris]).map((h) => h.baris)
    : [];

  const simpan = async () => {
    if (!siapDibuat.length) return;
    setSibuk("simpan");
    setGalat(null);
    try {
      const kirimRows = rows.filter((r) => siapDibuat.includes(r.baris));
      const r = await kirim(kirimRows, false);
      // Gabungkan: baris yang tidak dikirim tetap tampil dengan galatnya.
      const perBaris = new Map(hasil!.hasil.map((h) => [h.baris, h]));
      r.hasil.forEach((h) => perBaris.set(h.baris, h));
      setHasil({ ...r, hasil: [...perBaris.values()].sort((a, b) => a.baris - b.baris) });
      setSelesai(t("pengaturan.banyakSelesai", { jumlah: r.dibuat }));
      void qc.invalidateQueries({ queryKey: ["admin-overview"] });
    } catch (err) {
      setGalat(err instanceof Error ? err.message : String(err));
    } finally {
      setSibuk(null);
    }
  };

  const jumlahGagal = hasil ? hasil.hasil.filter((h) => !h.ok || galatKlien[h.baris]).length : 0;
  const sudahDisimpan = hasil ? !hasil.dryRun : false;

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset();
        onOpenChange(v);
      }}
      title={t("pengaturan.banyakJudul")}
      description={namaPerusahaan ? t("pengaturan.banyakSub", { pt: namaPerusahaan }) : t("pengaturan.banyakPilihPtDulu")}
      maxWidthClass="max-w-3xl"
    >
      <div className="lp-tambah-banyak space-y-3 text-sm">
        <label className="block space-y-1">
          <span className="font-semibold">{t("pengaturan.banyakPt")}</span>
          <Select
            aria-label={t("pengaturan.banyakPt")}
            value={companyId ? String(companyId) : ""}
            disabled={sibuk !== null}
            onChange={(e) => {
              // Ganti PT = hasil pemeriksaan lama tidak berlaku lagi.
              reset();
              setCompanyId(e.target.value ? Number(e.target.value) : null);
            }}
          >
            <option value="">{t("pengaturan.banyakPilihPt")}</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          {companyId ? (
            <span className="block text-xs text-[var(--lp-ink-soft)]">
              {t("pengaturan.banyakSiteTersedia", {
                daftar: sites.length ? sites.map((s) => s.name).join(", ") : "—",
              })}
            </span>
          ) : null}
        </label>
        <p className="text-[var(--lp-ink-soft)]">{t("pengaturan.banyakKolom")}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={!companyId} onClick={() => void unduhTemplate(sites)}>
            <Download /> {t("pengaturan.banyakTemplate")}
          </Button>
          <label className="lp-tambah-banyak-pilih" aria-disabled={!companyId || sibuk !== null}>
            <input
              type="file"
              accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              hidden
              disabled={!companyId || sibuk !== null}
              onChange={(e) => void pilihBerkas(e)}
            />
            <Upload aria-hidden="true" /> {t("pengaturan.banyakPilih")}
          </label>
        </div>

        {namaBerkas ? (
          <p className="flex items-center gap-1.5 font-medium">
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" /> {namaBerkas}
          </p>
        ) : null}
        {sibuk === "periksa" ? <p role="status">{t("pengaturan.banyakPeriksa")}</p> : null}
        {galat ? (
          <p className="lp-tambah-banyak-galat" role="alert">
            {galat}
          </p>
        ) : null}
        {selesai ? (
          <p className="lp-tambah-banyak-ok" role="status">
            {selesai}
          </p>
        ) : null}

        {hasil ? (
          <>
            {!sudahDisimpan ? (
              <p className="font-semibold" role="status">
                {t("pengaturan.banyakRingkas", {
                  valid: siapDibuat.length,
                  gagal: jumlahGagal,
                  total: hasil.total,
                })}
              </p>
            ) : null}
            <div className="lp-tambah-banyak-tabel">
              <table>
                <thead>
                  <tr>
                    <th>{t("pengaturan.banyakBaris")}</th>
                    <th>{t("pengaturan.banyakNama")}</th>
                    <th>Email</th>
                    <th>{t("pengaturan.banyakStatus")}</th>
                  </tr>
                </thead>
                <tbody>
                  {hasil.hasil.map((h) => {
                    const semuaGalat = [...(galatKlien[h.baris] || []), ...h.galat];
                    const ok = semuaGalat.length === 0;
                    return (
                      <tr key={h.baris} className={ok ? "is-ok" : "is-galat"}>
                        <td>{h.baris}</td>
                        <td>{h.nama || "—"}</td>
                        <td className="break-all">{h.email || "—"}</td>
                        <td>
                          {ok ? (
                            h.id ? t("pengaturan.banyakDibuat") : t("pengaturan.banyakSiap")
                          ) : (
                            <ul>
                              {semuaGalat.map((g) => (
                                <li key={g}>{g}</li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={() => { reset(); onOpenChange(false); }}>
            {t("pengaturan.banyakTutup")}
          </Button>
          {hasil && !sudahDisimpan ? (
            <Button type="button" onClick={() => void simpan()} disabled={sibuk !== null || siapDibuat.length === 0}>
              {sibuk === "simpan"
                ? t("pengaturan.banyakMenyimpan")
                : t("pengaturan.banyakSimpan", { jumlah: siapDibuat.length })}
            </Button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
