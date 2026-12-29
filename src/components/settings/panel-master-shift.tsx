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
import { CincinMuat } from "@/components/ui/progress-ring";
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
import { useBahasa } from "@/lib/bahasa";

/** Tanggal berlaku versi: Indonesia dari tanggal-id.ts, bahasa lain dari Intl. */
function labelTanggalBerlaku(iso: string, locale: string) {
  if (locale === "id-ID") return labelPeriode(iso, iso);
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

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
  const { t } = useBahasa();
  return asal === "shift" ? (
    <StatusText tone="amber">{t("shift.msKhususShift")}</StatusText>
  ) : (
    <StatusText tone="emerald">{t("shift.msMengikuti")}</StatusText>
  );
}

export default function PanelMasterShift() {
  const { t, locale } = useBahasa();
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
            ? t("shift.msDisimpanVersi", { tanggal: f.effectiveFrom })
            : t("shift.msDisimpan")
          : t("shift.msDibuat", { kode: f.code.toUpperCase(), jam: hasil?.maksJam ?? "-" }),
        tone: "ok",
      });
      setForm(null);
      segarkan();
    },
    onError: (err) =>
      setPesan({
        teks: err instanceof Error ? err.message : t("shift.msGagalSimpan"),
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
        teks: v.aktif ? t("shift.msDiaktifkan") : t("shift.msDinonaktifkan"),
        tone: "ok",
      });
      segarkan();
    },
    onError: (err) =>
      setPesan({
        teks: err instanceof Error ? err.message : t("shift.msGagalStatus"),
        tone: "error",
      }),
  });

  const hapus = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/shift-master/${id}?companyId=${companyId}`, { method: "DELETE" }),
    onSuccess: () => {
      setPesan({ teks: t("shift.msDihapus"), tone: "ok" });
      segarkan();
    },
    onError: (err) =>
      setPesan({
        teks: err instanceof Error ? err.message : t("shift.msGagalHapus"),
        tone: "error",
      }),
  });

  const Wrapper = IS_ANDROID_BUILD ? AndroidWrapper : DesktopWrapper;

  if (!bolehKelola && !can("shifts.view")) {
    return (
      <Card>
        <CardContent className="py-6">
          <p className="text-sm text-[var(--lp-ink-soft)]">
            {t("shift.msTanpaIzin")}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Wrapper>
      {isSuperAdmin && (
        <label className="flex max-w-xs flex-col gap-1">
          <span className="text-xs font-medium text-[var(--lp-ink-soft)]">{t("shift.msPt")}</span>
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
            {t("shift.msDikunci")}{" "}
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

      {isLoading && <p className="text-sm text-[var(--lp-ink-soft)]"><CincinMuat />{t("shift.msMemuat")}</p>}
      {error && (
        <p className="text-sm text-[var(--lp-alert-ink)]" role="alert">
          {error instanceof Error ? error.message : t("shift.msGagalMemuat")}
        </p>
      )}

      {bolehUbah && !form && (
        <Button size="sm" onClick={() => setForm({ ...FORM_KOSONG })}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{t("shift.msTambah")}</span>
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
              {form.id ? t("shift.msUbahJudul", { kode: form.code }) : t("shift.msBaru")}
            </h3>
            <Button type="button" variant="outline" size="sm" onClick={() => setForm(null)}>
              <X className="h-4 w-4" aria-hidden="true" />
              <span>{t("shift.tutup")}</span>
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">{t("shift.msKode")}</span>
              <Input
                value={form.code}
                maxLength={12}
                placeholder="PAGI"
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">{t("shift.msNama")}</span>
              <Input
                value={form.name}
                maxLength={60}
                placeholder={t("shift.msNamaPh")}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">{t("shift.msJamMulai")}</span>
              <Input
                type="time"
                value={form.startTime}
                onChange={(e) => setForm({ ...form, startTime: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">{t("shift.msJamSelesai")}</span>
              <Input
                type="time"
                value={form.endTime}
                onChange={(e) => setForm({ ...form, endTime: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
                {t("shift.msIstirahat")}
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
                {t("shift.msPengali")}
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
              <span className="text-xs font-medium text-[var(--lp-ink-soft)]">{t("shift.msBerlakuLokasi")}</span>
              <Select
                value={form.siteId}
                onChange={(e) => setForm({ ...form, siteId: e.target.value })}
              >
                <option value="">{t("shift.msSemuaLokasi")}</option>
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
              {t("shift.msAturanKhusus")}
            </legend>
            <p className="mb-2 text-[11px] text-[var(--lp-ink-soft)]">
              {t("shift.msKosongkan")}
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
                  {t("shift.msToleransiMenit")}
                </span>
                <Input
                  type="number"
                  min={0}
                  max={240}
                  placeholder={t("shift.msIkutPengaturan")}
                  value={form.lateToleranceMinutes}
                  onChange={(e) => setForm({ ...form, lateToleranceMinutes: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
                  {t("shift.msDibukaMenit")}
                </span>
                <Input
                  type="number"
                  min={0}
                  max={720}
                  placeholder={t("shift.msIkutPengaturan")}
                  value={form.openBeforeMinutes}
                  onChange={(e) => setForm({ ...form, openBeforeMinutes: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
                  {t("shift.msDitutupMenit")}
                </span>
                <Input
                  type="number"
                  min={0}
                  max={720}
                  placeholder={t("shift.msIkutPengaturan")}
                  value={form.closeAfterMinutes}
                  onChange={(e) => setForm({ ...form, closeAfterMinutes: e.target.value })}
                />
              </label>
            </div>
          </fieldset>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
              {t("shift.msBerlakuMulai")} {form.id ? t("shift.msWajibBila") : t("shift.msOpsional")}
            </span>
            <Input
              type="date"
              value={form.effectiveFrom}
              onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })}
            />
            <span className="text-[11px] text-[var(--lp-ink-soft)]">
              {t("shift.msSebelumTanggal")}
            </span>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-[var(--lp-ink-soft)]">{t("shift.msCatatan")}</span>
            <Input
              value={form.notes}
              maxLength={300}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </label>

          <Button type="submit" size="sm" disabled={simpan.isPending}>
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>{simpan.isPending ? t("shift.menyimpan") : t("shift.msSimpan")}</span>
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
                  {!item.aktif && <StatusText tone="amber">{t("shift.msNonaktif")}</StatusText>}
                </p>
                <p className="mt-0.5 text-xs text-[var(--lp-ink-soft)]">
                  {item.jamMulai}–{item.jamSelesai}
                  {item.melewatiTengahMalam ? ` (${t("shift.lewatTengahMalam")})` : ""} ·{" "}
                  {t("shift.jamKerja", { jam: item.durasiJam })}
                  {item.istirahatMenit > 0
                    ? ` · ${t("shift.istirahatMenit", { menit: item.istirahatMenit })}`
                    : ""}
                  {item.pengaliUpah !== 1 ? ` · ${t("shift.msUpah", { nilai: item.pengaliUpah })}` : ""}
                </p>
                <p className="mt-0.5 text-xs text-[var(--lp-ink-soft)]">
                  {item.berlakuSemuaLokasi
                    ? t("shift.msSemuaLokasiPt")
                    : t("shift.msKhususLokasi", { lokasi: item.namaLokasi ?? "-" })}
                  {item.dipakaiRoster > 0
                    ? ` · ${t("shift.msDipakaiJadwal", { jumlah: item.dipakaiRoster })}`
                    : ""}
                </p>
              </div>

              {bolehUbah && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setForm(dariItem(item))}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                    <span>{t("shift.msUbah")}</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setVersiUntuk(versiUntuk?.id === item.id ? null : item)}
                  >
                    <History className="h-4 w-4" aria-hidden="true" />
                    <span>{t("shift.msRiwayatJam", { jumlah: item.jumlahVersi })}</span>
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
                            t("shift.msKonfirmasiNonaktif", {
                              kode: item.kode,
                              jumlah: item.dipakaiRoster,
                            }),
                          )
                        : false;
                      if (item.aktif && item.dipakaiRoster > 0 && !paksa) return;
                      ubahAktif.mutate({ id: item.id, aktif: !item.aktif, paksa });
                    }}
                  >
                    <Power className="h-4 w-4" aria-hidden="true" />
                    <span>{item.aktif ? t("shift.msNonaktifkan") : t("shift.msAktifkan")}</span>
                  </Button>
                  {item.dipakaiRoster === 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={hapus.isPending}
                      onClick={() => {
                        if (!window.confirm(t("shift.msKonfirmasiHapus", { kode: item.kode }))) return;
                        hapus.mutate(item.id);
                      }}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      <span>{t("shift.msHapus")}</span>
                    </Button>
                  )}
                </div>
              )}
            </div>

            <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-[var(--lp-ink-soft)] sm:grid-cols-3">
              <div>
                <dt>{t("shift.msToleransi")}</dt>
                <dd className="flex items-center gap-1.5 text-[var(--lp-ink)]">
                  {t("shift.msMenit", { menit: item.aturanAbsen.toleransiTerlambatMenit })}
                  <LabelAsal asal={item.aturanAbsen.asalToleransi} />
                </dd>
              </div>
              <div>
                <dt>{t("shift.msDibuka")}</dt>
                <dd className="flex items-center gap-1.5 text-[var(--lp-ink)]">
                  {t("shift.msMenit", { menit: item.aturanAbsen.bukaSebelumMenit })}
                  <LabelAsal asal={item.aturanAbsen.asalBuka} />
                </dd>
              </div>
              <div>
                <dt>{t("shift.msDitutup")}</dt>
                <dd className="flex items-center gap-1.5 text-[var(--lp-ink)]">
                  {t("shift.msMenit", { menit: item.aturanAbsen.tutupSetelahMenit })}
                  <LabelAsal asal={item.aturanAbsen.asalTutup} />
                </dd>
              </div>
            </dl>

            {versiUntuk?.id === item.id && (
              <div className="mt-3 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
                <h4 className="text-xs font-bold text-[var(--lp-ink)]">
                  {t("shift.msRiwayatJudul", { kode: item.kode })}
                </h4>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {(versiData?.versi ?? []).map((v) => (
                    <li key={v.id} className="flex flex-wrap items-baseline gap-2">
                      <strong className="text-[var(--lp-ink)]">
                        {v.dariMigrasi
                          ? t("shift.msSejakAwal")
                          : t("shift.msMulai", { tanggal: labelTanggalBerlaku(v.berlakuMulai, locale) })}
                      </strong>
                      <span className="text-[var(--lp-ink-soft)]">
                        {v.jamMulai}–{v.jamSelesai} · {t("shift.msJam", { jam: v.maksJam })}
                        {v.istirahatMenit > 0
                          ? ` · ${t("shift.istirahatMenit", { menit: v.istirahatMenit })}`
                          : ""}
                        {v.pengaliUpah !== 1 ? ` · ${t("shift.msUpah", { nilai: v.pengaliUpah })}` : ""}
                        {v.dicatatOleh ? ` · ${t("shift.msOlehKecil", { nama: v.dicatatOleh })}` : ""}
                      </span>
                    </li>
                  ))}
                  {(versiData?.versi ?? []).length === 0 && (
                    <li className="text-[var(--lp-ink-soft)]">{t("shift.msBelumRiwayat")}</li>
                  )}
                </ul>
                <p className="mt-2 text-[11px] text-[var(--lp-ink-soft)]">
                  {t("shift.msCatatanRiwayat")}
                </p>
              </div>
            )}
          </div>
        ))}

        {!isLoading && items.length === 0 && (
          <p className="text-sm text-[var(--lp-ink-soft)]">
            {t("shift.msBelumAda")}
          </p>
        )}
      </div>
    </Wrapper>
  );
}

function DesktopWrapper({ children }: { children: React.ReactNode }) {
  const { t } = useBahasa();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("shift.msJudul")}</CardTitle>
        <CardDescription>
          {t("shift.msDesk")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function AndroidWrapper({ children }: { children: React.ReactNode }) {
  const { t } = useBahasa();
  return (
    <AndroidCompactCard title={t("shift.msJudul")} description={t("shift.msDeskAndroid")}>
      <div className="space-y-3">{children}</div>
    </AndroidCompactCard>
  );
}
