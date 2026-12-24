/**
 * Langkah awal "Jadwal & Roster" (khusus pengelola: Danru/Admin/Owner/Super
 * Admin): pilih PT + site, pilih cara jadwal, lalu tekan **Simpan**.
 *
 *  - Jadwal berpola → absen MANUAL (BEBAS): karyawan memilih sendiri shift
 *    berkode PT (S, M, 12P, 12M) saat absen. Halaman hanya menampilkan
 *    keterangan kode.
 *  - Import jadwal → absen SESUAI JADWAL (TERJADWAL): jadwal import site itu
 *    tampil utuh dan menjadi patokan absen karyawannya.
 *
 * Mode disimpan per site lewat PUT /api/shifts/mode-site, jadi site lain di
 * PT yang sama tidak ikut berubah.
 */
import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarRange, CheckCircle2, FileSpreadsheet, Save } from "lucide-react";
import { Select } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";
import "@/pemilih-jadwal.css";

export type ModeJadwal = "BEBAS" | "TERJADWAL";

/** Mode jadwal tersimpan untuk satu site. */
export function useModeSite(companyId: number | null, siteId: number | null) {
  return useQuery({
    queryKey: ["mode-absen-site", companyId, siteId],
    enabled: Boolean(companyId && siteId),
    retry: false,
    queryFn: () =>
      apiFetch<{ mode: ModeJadwal }>(`/api/shifts/mode-site?companyId=${companyId}&siteId=${siteId}`).then(
        (r) => (r.mode === "TERJADWAL" ? "TERJADWAL" : "BEBAS") as ModeJadwal,
      ),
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
  /** Mode yang sudah tersimpan untuk site terpilih (undefined = sedang dimuat). */
  modeTersimpan: ModeJadwal | undefined;
}) {
  const { t } = useBahasa();
  const qc = useQueryClient();
  const [pilihan, setPilihan] = useState<ModeJadwal | null>(null);
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);

  // Ganti site / mode tersimpan berubah → pilihan kembali ke yang tersimpan.
  useEffect(() => {
    setPilihan(null);
    setPesan(null);
  }, [props.siteId, props.companyId, props.modeTersimpan]);

  const aktif: ModeJadwal | undefined = pilihan ?? props.modeTersimpan;
  const berubah = pilihan !== null && pilihan !== props.modeTersimpan;

  const simpan = useMutation({
    mutationFn: (mode: ModeJadwal) =>
      apiFetch<{ mode: ModeJadwal }>("/api/shifts/mode-site", {
        method: "PUT",
        body: JSON.stringify({ companyId: props.companyId, siteId: props.siteId, mode }),
      }),
    onSuccess: (r) => {
      qc.setQueryData(["mode-absen-site", props.companyId, props.siteId], r.mode);
      qc.invalidateQueries({ queryKey: ["shift-pilihan"] });
      setPilihan(null);
      setPesan({ ok: true, teks: t("shift.pilih.disimpan") });
    },
    onError: (e) => setPesan({ ok: false, teks: e instanceof Error ? e.message : String(e) }),
  });

  const tombol = (mode: ModeJadwal) => (
    <button
      type="button"
      className={`lp-pjadwal-tombol ${aktif === mode ? "is-aktif" : ""}`}
      aria-pressed={aktif === mode}
      disabled={!props.siteId || simpan.isPending}
      onClick={() => {
        setPesan(null);
        setPilihan(mode);
      }}
    >
      {aktif === mode ? (
        <CheckCircle2 aria-hidden="true" />
      ) : mode === "BEBAS" ? (
        <CalendarRange aria-hidden="true" />
      ) : (
        <FileSpreadsheet aria-hidden="true" />
      )}
      {t(mode === "BEBAS" ? "shift.pilih.tBerpola" : "shift.pilih.tImport")}
    </button>
  );

  return (
    <section className="lp-pjadwal" aria-label={t("shift.pilih.judul")}>
      <div className="lp-pjadwal-target">
        <label>
          <span>{t("shift.pilih.labelPt")}</span>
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
          <span>{t("shift.pilih.labelSite")}</span>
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

      <div className="lp-pjadwal-opsi" role="group" aria-label={t("shift.pilih.langkah2")}>
        {tombol("BEBAS")}
        {tombol("TERJADWAL")}
      </div>

      <div className="lp-pjadwal-bawah">
        <span className="lp-pjadwal-mode">
          {aktif ? t(aktif === "TERJADWAL" ? "shift.pilih.statusImport" : "shift.pilih.statusBerpola") : ""}
        </span>
        <button
          type="button"
          className={`lp-pjadwal-simpan ${berubah ? "is-perlu" : ""}`}
          disabled={!berubah || simpan.isPending || !props.siteId}
          onClick={() => pilihan && simpan.mutate(pilihan)}
        >
          {berubah ? (
            <>
              <Save aria-hidden="true" /> {t("shift.pilih.simpan")}
            </>
          ) : (
            <>
              <CheckCircle2 aria-hidden="true" /> {t("shift.pilih.tersimpan")}
            </>
          )}
        </button>
      </div>

      {pesan ? (
        <p role={pesan.ok ? "status" : "alert"} className={`lp-pjadwal-pesan ${pesan.ok ? "is-ok" : "is-galat"}`}>
          {pesan.teks}
        </p>
      ) : null}
    </section>
  );
}

/**
 * Keterangan kode shift PT. Satu-satunya isi halaman bila site memakai
 * jadwal berpola: karyawan memilih sendiri salah satu kode ini saat absen.
 */
export const KODE_SHIFT_PT: Array<{ kode: string; teks: KunciTeks; jam: string }> = [
  { kode: "O", teks: "shift.kodePt.off", jam: "" },
  { kode: "S", teks: "shift.kodePt.sore", jam: "15.00–23.00" },
  { kode: "M", teks: "shift.kodePt.malam", jam: "23.00–07.00" },
  { kode: "12P", teks: "shift.kodePt.pagi12", jam: "07.00–19.00" },
  { kode: "12M", teks: "shift.kodePt.malam12", jam: "19.00–07.00" },
];

export function KeteranganKodeShift() {
  const { t } = useBahasa();
  return (
    <section className="lp-kode-pt" aria-label={t("shift.kodePt.judul")}>
      <ul>
        {KODE_SHIFT_PT.map((k) => (
          <li key={k.kode}>
            <b className={`is-${k.kode.toLowerCase()}`}>{k.kode}</b>
            <span>{t(k.teks)}</span>
            {k.jam ? <em>{k.jam}</em> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
