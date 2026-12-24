/**
 * Langkah awal "Jadwal & Roster": pilih PT + site, lalu pilih cara membuat
 * jadwal. Pilihan cara menentukan mode absen SITE tersebut:
 *
 *  - Buat jadwal berpola → absen seperti biasa (MANUAL / BEBAS): karyawan
 *    memilih shift sendiri; jadwal hanya ditandai "Jadwal Anda".
 *  - Import jadwal → absen SESUAI JADWAL (TERJADWAL): karyawan site itu hanya
 *    bisa absen di shift hasil import pada harinya.
 *
 * Mode disimpan per site (`absen.mode_pilih_shift`, cakupan site) sehingga
 * site lain di PT yang sama tidak ikut berubah. Mengubah mode hanya boleh
 * Super Admin (dicek juga di server); pengelola lain tetap bisa membuka alat
 * jadwal dan melihat mode yang berlaku.
 */
import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarRange, CheckCircle2, FileSpreadsheet, Layers } from "lucide-react";
import { Select } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useBahasa } from "@/lib/bahasa";
import "@/pemilih-jadwal.css";

interface ItemSetting {
  key: string;
  value: unknown;
  originLabel?: string;
}

export type MetodeJadwal = "berpola" | "import";

export function usePakaiModeSite(companyId: number | null, siteId: number | null) {
  return useQuery({
    queryKey: ["mode-absen-site", companyId, siteId],
    enabled: Boolean(companyId && siteId),
    retry: false,
    queryFn: () =>
      apiFetch<{ items: ItemSetting[] }>(`/api/settings/values?companyId=${companyId}&siteId=${siteId}`).then((r) => {
        const it = r.items.find((i) => i.key === "absen.mode_pilih_shift");
        return {
          mode: String(it?.value ?? "BEBAS").toUpperCase() === "TERJADWAL" ? "TERJADWAL" : "BEBAS",
          asal: it?.originLabel ?? "",
        };
      }),
  });
}

export function PemilihJadwal(props: {
  isSuperAdmin: boolean;
  companies: Array<{ id: number; name: string }>;
  companyId: number | null;
  onPilihPt: (id: number) => void;
  sites: Array<{ id: number; name: string }>;
  siteId: number | null;
  onPilihSite: (id: number) => void;
  onBuka: (metode: MetodeJadwal) => void;
}) {
  const { t } = useBahasa();
  const qc = useQueryClient();
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const modeSite = usePakaiModeSite(props.companyId, props.siteId);
  const mode = modeSite.data?.mode ?? "BEBAS";
  const metodeAktif: MetodeJadwal = mode === "TERJADWAL" ? "import" : "berpola";
  const namaSite = props.sites.find((s) => s.id === props.siteId)?.name ?? "";

  const simpanMode = useMutation({
    mutationFn: (nilai: "BEBAS" | "TERJADWAL") =>
      apiFetch("/api/settings/values", {
        method: "PUT",
        body: JSON.stringify({
          key: "absen.mode_pilih_shift",
          scope: "site",
          companyId: props.companyId,
          siteId: props.siteId,
          value: nilai,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["mode-absen-site", props.companyId, props.siteId] });
      qc.invalidateQueries({ queryKey: ["shift-pilihan"] });
    },
  });

  const standar = useMutation({
    mutationFn: () =>
      apiFetch<{ dibuat: string[]; sudahAda: string[] }>("/api/shifts/standar", {
        method: "POST",
        body: JSON.stringify({ companyId: props.companyId }),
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

  const pilih = async (metode: MetodeJadwal) => {
    setPesan(null);
    if (!props.siteId) {
      setPesan({ ok: false, teks: t("shift.pilih.siteWajib") });
      return;
    }
    const target = metode === "import" ? "TERJADWAL" : "BEBAS";
    if (props.isSuperAdmin && target !== mode) {
      try {
        await simpanMode.mutateAsync(target);
        setPesan({
          ok: true,
          teks: t(metode === "import" ? "shift.pilih.modeJadiImport" : "shift.pilih.modeJadiBerpola", { site: namaSite }),
        });
      } catch (e) {
        setPesan({ ok: false, teks: e instanceof Error ? e.message : String(e) });
        return;
      }
    }
    props.onBuka(metode);
  };

  return (
    <section className="lp-pjadwal" aria-labelledby="lp-pjadwal-judul">
      <h2 id="lp-pjadwal-judul" className="lp-pjadwal-judul">
        <Layers aria-hidden="true" /> {t("shift.pilih.judul")}
      </h2>

      <div className="lp-pjadwal-target">
        <label>
          <span>{t("shift.pilih.langkah1Pt")}</span>
          {props.isSuperAdmin ? (
            <Select
              value={props.companyId ?? ""}
              onChange={(e) => props.onPilihPt(Number(e.target.value))}
              aria-label={t("shift.pilih.langkah1Pt")}
            >
              {props.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          ) : (
            <strong>{props.companies.find((c) => c.id === props.companyId)?.name ?? "-"}</strong>
          )}
        </label>
        <label>
          <span>{t("shift.pilih.langkah1Site")}</span>
          <Select
            value={props.siteId ?? ""}
            onChange={(e) => props.onPilihSite(Number(e.target.value))}
            aria-label={t("shift.pilih.langkah1Site")}
          >
            {props.sites.length === 0 ? <option value="">{t("shift.pilih.tanpaSite")}</option> : null}
            {props.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
      </div>

      <p className="lp-pjadwal-langkah">{t("shift.pilih.langkah2")}</p>
      <div className="lp-pjadwal-opsi">
        <button
          type="button"
          className={`lp-pjadwal-kartu ${metodeAktif === "berpola" ? "is-aktif" : ""}`}
          disabled={!props.siteId || simpanMode.isPending}
          onClick={() => void pilih("berpola")}
        >
          <CalendarRange aria-hidden="true" />
          <strong>{t("shift.buatJadwalBerpola")}</strong>
          <small>{t("shift.pilih.berpolaDesk")}</small>
          {metodeAktif === "berpola" ? (
            <em>
              <CheckCircle2 aria-hidden="true" /> {t("shift.pilih.dipakai")}
            </em>
          ) : null}
        </button>
        <button
          type="button"
          className={`lp-pjadwal-kartu ${metodeAktif === "import" ? "is-aktif" : ""}`}
          disabled={!props.siteId || simpanMode.isPending}
          onClick={() => void pilih("import")}
        >
          <FileSpreadsheet aria-hidden="true" />
          <strong>{t("shift.imp.tombol")}</strong>
          <small>{t("shift.pilih.importDesk")}</small>
          {metodeAktif === "import" ? (
            <em>
              <CheckCircle2 aria-hidden="true" /> {t("shift.pilih.dipakai")}
            </em>
          ) : null}
        </button>
      </div>

      {props.siteId ? (
        <p className="lp-pjadwal-mode">
          {t(mode === "TERJADWAL" ? "shift.pilih.statusImport" : "shift.pilih.statusBerpola", { site: namaSite })}
          {!props.isSuperAdmin ? ` ${t("shift.mode.hanyaSuper")}` : ""}
        </p>
      ) : null}

      <button
        type="button"
        className="lp-pjadwal-standar"
        disabled={standar.isPending || !props.companyId}
        onClick={() => standar.mutate()}
      >
        {t("shift.mode.pasangStandar")}
      </button>

      {pesan ? (
        <p role={pesan.ok ? "status" : "alert"} className={`lp-pjadwal-pesan ${pesan.ok ? "is-ok" : "is-galat"}`}>
          {pesan.teks}
        </p>
      ) : null}
    </section>
  );
}
