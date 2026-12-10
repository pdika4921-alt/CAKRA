/**
 * Modul 2 — Panel admin "Shift & Jam Kerja".
 *
 * Satu tempat untuk mengatur jam shift, istirahat, toleransi terlambat, jendela
 * absen, bobot upah, dan lokasi yang memakainya. Nilai yang dikosongkan berarti
 * "ikut Pengaturan Bertingkat" (Lokasi → PT → Default Global).
 *
 * Mengubah jam shift mewajibkan tanggal "BERLAKU MULAI" supaya absensi dan gaji
 * yang sudah berjalan tidak berubah. Riwayat versinya dapat dibuka per shift.
 */
import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Clock,
  History,
  Lock,
  Pencil,
  Plus,
  Power,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { AndroidCompactCard } from "@/components/dashboard/android-compact";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { labelPeriode } from "@/lib/tanggal-id";

interface AturanAbsen {
  toleransiTerlambatMenit: number;
  bukaSebelumMenit: number;
  tutupSetelahMenit: number;
  asalToleransi: string;
  asalBuka: string;
  asalTutup: string;
}

interface ShiftItem {
  id: number;
  kode: string;
  nama: string;
  siteId: number | null;
  namaLokasi: string | null;
  berlakuSemuaLokasi: boolean;
  jamMulai: string;
  jamSelesai: string;
  melewatiTengahMalam: boolean;
  istirahatMenit: number;
  durasiJam: number;
  maksJam: number;
  pengaliUpah: number;
  aktif: boolean;
  catatan: string | null;
  dipakaiRoster: number;
  jumlahVersi: number;
  aturanAbsen: AturanAbsen;
  nilaiKhususShift: {
    toleransiTerlambatMenit: number | null;
    bukaSebelumMenit: number | null;
    tutupSetelahMenit: number | null;
  };
}

interface ShiftResponse {
  companyId: number;
  bolehUbah: boolean;
  adminPtBolehUbah: boolean;
  items: ShiftItem[];
}

interface VersiItem {
  id: number;
  berlakuMulai: string;
  jamMulai: string;
  jamSelesai: string;
  maksJam: number;
  istirahatMenit: number;
  melewatiTengahMalam: boolean;
  pengaliUpah: number;
  toleransiTerlambatMenit: number | null;
  dicatatPada: string;
  dicatatOleh: string | null;
  dariMigrasi: boolean;
}

interface FormShift {
  id: number | null;
  code: string;
  name: string;
  siteId: string;
  startTime: string;
  endTime: string;
  breakMinutes: string;
  wageMultiplier: string;
  lateToleranceMinutes: string;
  openBeforeMinutes: string;
  closeAfterMinutes: string;
  effectiveFrom: string;
  notes: string;
}

const FORM_KOSONG: FormShift = {
  id: null,
  code: "",
  name: "",
  siteId: "",
  startTime: "07:00",
  endTime: "15:00",
  breakMinutes: "0",
  wageMultiplier: "1",
  lateToleranceMinutes: "",
  openBeforeMinutes: "",
  closeAfterMinutes: "",
  effectiveFrom: "",
  notes: "",
};

function dariItem(item: ShiftItem): FormShift {
  return {
    id: item.id,
    code: item.kode,
    name: item.nama,
    siteId: item.siteId ? String(item.siteId) : "",
    startTime: item.jamMulai.slice(0, 5),
    endTime: item.jamSelesai.slice(0, 5),
    breakMinutes: String(item.istirahatMenit),
    wageMultiplier: String(item.pengaliUpah),
    lateToleranceMinutes:
      item.nilaiKhususShift.toleransiTerlambatMenit === null
        ? ""
        : String(item.nilaiKhususShift.toleransiTerlambatMenit),
    openBeforeMinutes:
      item.nilaiKhususShift.bukaSebelumMenit === null
        ? ""
        : String(item.nilaiKhususShift.bukaSebelumMenit),
    closeAfterMinutes:
      item.nilaiKhususShift.tutupSetelahMenit === null
        ? ""
        : String(item.nilaiKhususShift.tutupSetelahMenit),
    effectiveFrom: "",
    notes: item.catatan ?? "",
  };
}

/** "Mengikuti Pengaturan" vs "Khusus shift ini" — label asal nilai (A2). */
function LabelAsal({ asal }: { asal: string }) {
  return asal === "shift" ? (
    <StatusText tone="amber">Khusus shift ini</StatusText>
  ) : (
    <StatusText tone="emerald">Mengikuti Pengaturan</StatusText>
  );
}

export default function PanelMasterShift() {
  const { user, companies, sites, can } = useAuth();
  const qc = useQueryClient();
  const isSuperAdmin = user?.role === "super_admin";
  const bolehKelola = can("shifts.manage");

  const [companyId, setCompanyId] = useState<number>(
    isSuperAdmin ? companies[0]?.id ?? 0 : user?.company_id ?? 0,
  );
  const [form, setForm] = useState<FormShift | null>(null);
  const [versiUntuk, setVersiUntuk] = useState<ShiftItem | null>(null);
  const [pesan, setPesan] = useState<{ teks: string; tone: "ok" | "error" } | null>(null);

  const siteOptions = useMemo(
    () => sites.filter((s) => s.company_id === companyId),
    [sites, companyId],
  );

  const { data, isLoading, error } = useQuery<ShiftResponse>({
    queryKey: ["shift-master", companyId],
    queryFn: () => apiFetch<ShiftResponse>(`/api/shift-master?companyId=${companyId}`),
    enabled: companyId > 0,
  });

  const { data: versiData } = useQuery<{ shift: { kode: string; nama: string }; versi: VersiItem[] }>({
    queryKey: ["shift-versi", versiUntuk?.id],
    enabled: Boolean(versiUntuk),
    queryFn: () =>
      apiFetch(`/api/shift-master/${versiUntuk!.id}/versi?companyId=${companyId}`),
  });

  const items = data?.items ?? [];
  const bolehUbah = Boolean(data?.bolehUbah) && bolehKelola;

  const segarkan = () => {
    void qc.invalidateQueries({ queryKey: ["shift-master"] });
    void qc.invalidateQueries({ queryKey: ["shift-versi"] });
    // Daftar shift untuk absensi ikut berubah.
    void qc.invalidateQueries({ queryKey: ["shift-pilihan"] });
    void qc.invalidateQueries({ queryKey: ["shifts"] });
  };

  const bodyDariForm = (f: FormShift) => ({
    code: f.code.trim().toUpperCase(),
    name: f.name.trim(),
    siteId: f.siteId ? Number(f.siteId) : null,
    startTime: f.startTime,
    endTime: f.endTime,
    breakMinutes: Number(f.breakMinutes || 0),
    wageMultiplier: Number(f.wageMultiplier || 1),
    lateToleranceMinutes: f.lateToleranceMinutes === "" ? null : Number(f.lateToleranceMinutes),
    openBeforeMinutes: f.openBeforeMinutes === "" ? null : Number(f.openBeforeMinutes),
    closeAfterMinutes: f.closeAfterMinutes === "" ? null : Number(f.closeAfterMinutes),
    effectiveFrom: f.effectiveFrom || undefined,
    notes: f.notes.trim() || null,
  });

  const simpan = useMutation({
    mutationFn: (f: FormShift) =>
      f.id
        ? apiFetch(`/api/shift-master/${f.id}?companyId=${companyId}`, {
            method: "PUT",
            body: JSON.stringify(bodyDariForm(f)),
          })
        : apiFetch(`/api/shift-master?companyId=${companyId}`, {
            method: "POST",
            body: JSON.stringify(bodyDariForm(f)),
          }),
    onSuccess: (hasil: any, f) => {
      setPesan({
        teks: f.id
          ? hasil?.versiBaru
            ? `Shift disimpan. Jam baru berlaku mulai ${f.effectiveFrom}; absensi sebelum tanggal itu tidak berubah.`
            : "Shift disimpan."
          : `Shift ${f.code.toUpperCase()} dibuat (${hasil?.maksJam ?? "-"} jam kerja).`,
        tone: "ok",
      });
      setForm(null);
      segarkan();
    },
    onError: (err) =>
      setPesan({
        teks: err instanceof Error ? err.message : "Gagal menyimpan shift.",
        tone: "error",
      }),
  });

  const ubahAktif = useMutation({
    mutationFn: ({ id, aktif, paksa }: { id: number; aktif: boolean; paksa?: boolean }) =>
      apiFetch(`/api/shift-master/${id}/aktif?companyId=${companyId}`, {
        method: "POST",
        body: JSON.stringify({ aktif, paksa }),
      }),
    onSuccess: (_h, v) => {
      setPesan({
        teks: v.aktif ? "Shift diaktifkan." : "Shift dinonaktifkan. Riwayat absensi tetap utuh.",
        tone: "ok",
      });
      segarkan();
    },
    onError: (err) =>
      setPesan({
        teks: err instanceof Error ? err.message : "Gagal mengubah status shift.",
        tone: "error",
      }),
  });

  const hapus = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/shift-master/${id}?companyId=${companyId}`, { method: "DELETE" }),
    onSuccess: () => {
      setPesan({ teks: "Shift dihapus.", tone: "ok" });
      segarkan();
    },
    onError: (err) =>
      setPesan({
        teks: err instanceof Error ? err.message : "Gagal menghapus shift.",
        tone: "error",
      }),
  });

  const Wrapper = IS_ANDROID_BUILD ? AndroidWrapper : DesktopWrapper;

  if (!bolehKelola && !can("shifts.view")) {
    return (
      <Card>
        <CardContent className="py-6">
          <p className="text-sm text-[var(--lp-ink-soft)]">
            Anda tidak memiliki izin untuk melihat pengaturan shift.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Wrapper>
      {isSuperAdmin && (
        <label className="flex max-w-xs flex-col gap-1">
          <span className="text-xs font-medium text-[var(--lp-ink-soft)]">PT</span>
          <Select
            value={String(companyId)}
            onChange={(e) => {
              setCompanyId(Number(e.target.value));
              setForm(null);
              setVersiUntuk(null);
            }}
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
      )}

      {!bolehUbah && bolehKelola && (
        <div className="flex items-start gap-2 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] px-3 py-2 text-sm text-[var(--lp-ink-soft)]">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Perubahan jam shift dikunci oleh Super Admin karena memengaruhi perhitungan
            gaji. Super Admin dapat membukanya lewat pengaturan{" "}
            <code>absen.izinkan_admin_pt_ubah_shift</code>.
          </span>
        </div>
      )}

      {pesan && (
        <div
          role="status"
          className={`rounded-lg border px-3 py-2 text-sm ${
            pesan.tone === "ok"
              ? "border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink)]"
              : "border-[var(--lp-alert)] bg-[var(--lp-surface)] text-[var(--lp-alert-ink)]"
          }`}
        >
          {pesan.teks}
        </div>
      )}

      {isLoading && <p className="text-sm text-[var(--lp-ink-soft)]">Memuat shift…</p>}
      {error && (
        <p className="text-sm text-[var(--lp-alert-ink)]" role="alert">
          {error instanceof Error ? error.message : "Gagal memuat shift."}
        </p>
      )}

      {bolehUbah && !form && (
        <Button size="sm" onClick={() => setForm({ ...FORM_KOSONG })}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Tambah Shift</span>
        </Button>
      )}

      {form && (
        <form
          className="space-y-3 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-3"
          onSubmit={(e) => {
            e.preventDefault();
            simpan.mutate(form);
          }}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[var(--lp-ink)]">
              {form.id ? `Ubah Shift ${form.code}` : "Shift Baru"}
            </h3>
            <Button type="button" variant="outline" size="sm" onClick={() => setForm(null)}>
              <X className="h-4 w-4" aria-hidden="true" />
              <span>Tutup</span>
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">Kode shift</span>
              <Input
                value={form.code}
                maxLength={12}
                placeholder="PAGI"
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">Nama shift</span>
              <Input
                value={form.name}
                maxLength={60}
                placeholder="Shift Pagi"
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">Jam mulai</span>
              <Input
                type="time"
                value={form.startTime}
                onChange={(e) => setForm({ ...form, startTime: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">Jam selesai</span>
              <Input
                type="time"
                value={form.endTime}
                onChange={(e) => setForm({ ...form, endTime: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
                Istirahat (menit, tidak dibayar)
              </span>
              <Input
                type="number"
                min={0}
                max={240}
                value={form.breakMinutes}
                onChange={(e) => setForm({ ...form, breakMinutes: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
                Pengali upah (mis. 1,25 untuk malam)
              </span>
              <Input
                type="number"
                step="0.05"
                min={0.5}
                max={3}
                value={form.wageMultiplier}
                onChange={(e) => setForm({ ...form, wageMultiplier: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">Berlaku di lokasi</span>
              <Select
                value={form.siteId}
                onChange={(e) => setForm({ ...form, siteId: e.target.value })}
              >
                <option value="">Semua lokasi di PT ini</option>
                {siteOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          <fieldset className="rounded-lg border border-[var(--lp-line)] p-3">
            <legend className="px-1 text-xs font-bold text-[var(--lp-ink-soft)]">
              Aturan absen khusus shift ini
            </legend>
            <p className="mb-2 text-[11px] text-[var(--lp-ink-soft)]">
              Kosongkan untuk mengikuti Pengaturan Bertingkat (Lokasi → PT → Default Global).
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
                  Toleransi terlambat (menit)
                </span>
                <Input
                  type="number"
                  min={0}
                  max={240}
                  placeholder="ikut pengaturan"
                  value={form.lateToleranceMinutes}
                  onChange={(e) => setForm({ ...form, lateToleranceMinutes: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
                  Absen dibuka sebelum (menit)
                </span>
                <Input
                  type="number"
                  min={0}
                  max={720}
                  placeholder="ikut pengaturan"
                  value={form.openBeforeMinutes}
                  onChange={(e) => setForm({ ...form, openBeforeMinutes: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
                  Absen ditutup setelah (menit)
                </span>
                <Input
                  type="number"
                  min={0}
                  max={720}
                  placeholder="ikut pengaturan"
                  value={form.closeAfterMinutes}
                  onChange={(e) => setForm({ ...form, closeAfterMinutes: e.target.value })}
                />
              </label>
            </div>
          </fieldset>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
              Berlaku mulai {form.id ? "(wajib bila jam diubah)" : "(opsional)"}
            </span>
            <Input
              type="date"
              value={form.effectiveFrom}
              onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })}
            />
            <span className="text-[11px] text-[var(--lp-ink-soft)]">
              Absensi dan gaji sebelum tanggal ini tetap memakai jam yang lama.
            </span>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-[var(--lp-ink-soft)]">Catatan</span>
            <Input
              value={form.notes}
              maxLength={300}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </label>

          <Button type="submit" size="sm" disabled={simpan.isPending}>
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>{simpan.isPending ? "Menyimpan…" : "Simpan Shift"}</span>
          </Button>
        </form>
      )}

      <div className="space-y-2">
        {items.map((item) => (
          <div
            key={item.id}
            className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--lp-ink)]">
                  <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {item.kode} · {item.nama}
                  </span>
                  {!item.aktif && <StatusText tone="amber">Nonaktif</StatusText>}
                </p>
                <p className="mt-0.5 text-xs text-[var(--lp-ink-soft)]">
                  {item.jamMulai}–{item.jamSelesai}
                  {item.melewatiTengahMalam ? " (lewat tengah malam)" : ""} · {item.durasiJam} jam
                  kerja
                  {item.istirahatMenit > 0 ? ` · istirahat ${item.istirahatMenit} menit` : ""}
                  {item.pengaliUpah !== 1 ? ` · upah ×${item.pengaliUpah}` : ""}
                </p>
                <p className="mt-0.5 text-xs text-[var(--lp-ink-soft)]">
                  {item.berlakuSemuaLokasi
                    ? "Berlaku di semua lokasi PT"
                    : `Khusus lokasi: ${item.namaLokasi ?? "-"}`}
                  {item.dipakaiRoster > 0 ? ` · dipakai ${item.dipakaiRoster} jadwal` : ""}
                </p>
              </div>

              {bolehUbah && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setForm(dariItem(item))}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                    <span>Ubah</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setVersiUntuk(versiUntuk?.id === item.id ? null : item)}
                  >
                    <History className="h-4 w-4" aria-hidden="true" />
                    <span>Riwayat jam ({item.jumlahVersi})</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={ubahAktif.isPending}
                    onClick={() => {
                      // Shift yang masih dipakai jadwal mendatang ditolak
                      // server; konfirmasi dulu supaya admin sadar dampaknya.
                      const paksa = item.aktif && item.dipakaiRoster > 0
                        ? window.confirm(
                            `Shift ${item.kode} masih dipakai ${item.dipakaiRoster} jadwal. ` +
                              "Nonaktifkan tetap? Petugas pada jadwal itu tidak akan bisa absen dengan shift ini.",
                          )
                        : false;
                      if (item.aktif && item.dipakaiRoster > 0 && !paksa) return;
                      ubahAktif.mutate({ id: item.id, aktif: !item.aktif, paksa });
                    }}
                  >
                    <Power className="h-4 w-4" aria-hidden="true" />
                    <span>{item.aktif ? "Nonaktifkan" : "Aktifkan"}</span>
                  </Button>
                  {item.dipakaiRoster === 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={hapus.isPending}
                      onClick={() => {
                        if (!window.confirm(`Hapus shift ${item.kode} secara permanen?`)) return;
                        hapus.mutate(item.id);
                      }}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      <span>Hapus</span>
                    </Button>
                  )}
                </div>
              )}
            </div>

            <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-[var(--lp-ink-soft)] sm:grid-cols-3">
              <div>
                <dt>Toleransi terlambat</dt>
                <dd className="flex items-center gap-1.5 text-[var(--lp-ink)]">
                  {item.aturanAbsen.toleransiTerlambatMenit} menit
                  <LabelAsal asal={item.aturanAbsen.asalToleransi} />
                </dd>
              </div>
              <div>
                <dt>Absen dibuka sebelum</dt>
                <dd className="flex items-center gap-1.5 text-[var(--lp-ink)]">
                  {item.aturanAbsen.bukaSebelumMenit} menit
                  <LabelAsal asal={item.aturanAbsen.asalBuka} />
                </dd>
              </div>
              <div>
                <dt>Absen ditutup setelah</dt>
                <dd className="flex items-center gap-1.5 text-[var(--lp-ink)]">
                  {item.aturanAbsen.tutupSetelahMenit} menit
                  <LabelAsal asal={item.aturanAbsen.asalTutup} />
                </dd>
              </div>
            </dl>

            {versiUntuk?.id === item.id && (
              <div className="mt-3 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
                <h4 className="text-xs font-bold text-[var(--lp-ink)]">
                  Riwayat jam shift {item.kode}
                </h4>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {(versiData?.versi ?? []).map((v) => (
                    <li key={v.id} className="flex flex-wrap items-baseline gap-2">
                      <strong className="text-[var(--lp-ink)]">
                        {v.dariMigrasi
                          ? "Sejak awal"
                          : `Mulai ${labelPeriode(v.berlakuMulai, v.berlakuMulai)}`}
                      </strong>
                      <span className="text-[var(--lp-ink-soft)]">
                        {v.jamMulai}–{v.jamSelesai} · {v.maksJam} jam
                        {v.istirahatMenit > 0 ? ` · istirahat ${v.istirahatMenit} menit` : ""}
                        {v.pengaliUpah !== 1 ? ` · upah ×${v.pengaliUpah}` : ""}
                        {v.dicatatOleh ? ` · oleh ${v.dicatatOleh}` : ""}
                      </span>
                    </li>
                  ))}
                  {(versiData?.versi ?? []).length === 0 && (
                    <li className="text-[var(--lp-ink-soft)]">Belum ada riwayat.</li>
                  )}
                </ul>
                <p className="mt-2 text-[11px] text-[var(--lp-ink-soft)]">
                  Absensi dan slip gaji memakai jam yang berlaku pada tanggalnya masing-masing,
                  sehingga perubahan jam tidak mengubah laporan yang sudah terbit.
                </p>
              </div>
            )}
          </div>
        ))}

        {!isLoading && items.length === 0 && (
          <p className="text-sm text-[var(--lp-ink-soft)]">
            Belum ada shift di PT ini. Tambahkan shift lebih dulu agar petugas dapat absen.
          </p>
        )}
      </div>
    </Wrapper>
  );
}

function DesktopWrapper({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Shift &amp; Jam Kerja</CardTitle>
        <CardDescription>
          Jam shift, istirahat, toleransi terlambat, dan jendela absen. Perubahan jam memakai
          tanggal &quot;Berlaku mulai&quot; agar absensi dan gaji yang sudah berjalan tidak
          berubah.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function AndroidWrapper({ children }: { children: React.ReactNode }) {
  return (
    <AndroidCompactCard title="Shift & Jam Kerja" description="Jam, istirahat, toleransi.">
      <div className="space-y-3">{children}</div>
    </AndroidCompactCard>
  );
}
