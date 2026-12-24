/**
 * Kartu "Mode absen PT" di halaman Jadwal Shift.
 *
 * - MANUAL (BEBAS): karyawan memilih shift sendiri saat absen dari daftar
 *   shift PT (shift standar Cakra: P, S, M, 12P, 12M).
 * - SESUAI JADWAL (TERJADWAL): shift diambil dari jadwal hasil import /
 *   jadwal berpola; karyawan hanya bisa absen di shift jadwalnya hari itu.
 *
 * Hanya Super Admin yang dapat mengubah mode (dicek juga di server).
 */
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { CalendarCheck2, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useBahasa } from "@/lib/bahasa";

interface ItemSetting {
  key: string;
  value: unknown;
}

export function ModeAbsenPt(props: { companyId: number | null; isSuperAdmin: boolean; companyName?: string }) {
  const { t } = useBahasa();
  const qc = useQueryClient();
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const cid = props.companyId || 0;

  const nilai = useQuery({
    queryKey: ["mode-absen-pt", cid],
    queryFn: () =>
      apiFetch<{ items: ItemSetting[] }>(`/api/settings/values?companyId=${cid}`).then(
        (r) => String(r.items.find((i) => i.key === "absen.mode_pilih_shift")?.value ?? "BEBAS").toUpperCase(),
      ),
    enabled: cid > 0,
    retry: false,
  });

  const ubahMode = useMutation({
    mutationFn: (mode: string) =>
      apiFetch("/api/settings/values", {
        method: "PUT",
        body: JSON.stringify({ key: "absen.mode_pilih_shift", scope: "company", companyId: cid, value: mode }),
      }),
    onSuccess: () => {
      setPesan({ ok: true, teks: t("shift.mode.tersimpan") });
      qc.invalidateQueries({ queryKey: ["mode-absen-pt", cid] });
    },
    onError: (e) => setPesan({ ok: false, teks: e instanceof Error ? e.message : String(e) }),
  });

  const standar = useMutation({
    mutationFn: () =>
      apiFetch<{ dibuat: string[]; sudahAda: string[] }>("/api/shifts/standar", {
        method: "POST",
        body: JSON.stringify({ companyId: cid }),
      }),
    onSuccess: (r) => {
      setPesan({
        ok: true,
        teks: r.dibuat.length
          ? t("shift.mode.standarDibuat", { kode: r.dibuat.join(", ") })
          : t("shift.mode.standarSudahAda"),
      });
      qc.invalidateQueries({ queryKey: ["shifts"] });
    },
    onError: (e) => setPesan({ ok: false, teks: e instanceof Error ? e.message : String(e) }),
  });

  if (!cid || nilai.isError) return null;
  const mode = nilai.data ?? "BEBAS";

  return (
    <section className="space-y-2 rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-3 text-sm">
      <div className="flex items-start gap-2">
        {mode === "TERJADWAL" ? (
          <CalendarCheck2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        ) : (
          <ListChecks className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-[var(--lp-ink)]">
            {t("shift.mode.judul")}
            {props.companyName ? ` · ${props.companyName}` : ""}
          </p>
          <p className="text-xs text-[var(--lp-ink-soft)]">
            {mode === "TERJADWAL" ? t("shift.mode.deskJadwal") : t("shift.mode.deskManual")}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={mode}
          disabled={!props.isSuperAdmin || ubahMode.isPending || nilai.isLoading}
          onChange={(e) => ubahMode.mutate(e.target.value)}
          className="max-w-[260px]"
          aria-label={t("shift.mode.judul")}
        >
          <option value="BEBAS">{t("shift.mode.manual")}</option>
          <option value="TERJADWAL">{t("shift.mode.jadwal")}</option>
        </Select>
        <Button size="sm" variant="outline" disabled={standar.isPending} onClick={() => standar.mutate()}>
          {t("shift.mode.pasangStandar")}
        </Button>
      </div>
      {!props.isSuperAdmin ? <p className="text-xs text-[var(--lp-ink-soft)]">{t("shift.mode.hanyaSuper")}</p> : null}
      {pesan ? (
        <p role={pesan.ok ? "status" : "alert"} className={`text-xs ${pesan.ok ? "text-green-700" : "text-red-700"}`}>
          {pesan.teks}
        </p>
      ) : null}
    </section>
  );
}
