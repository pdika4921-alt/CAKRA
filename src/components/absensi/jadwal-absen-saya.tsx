/**
 * "Jadwal absen saya" — jadwal petugas yang login untuk beberapa hari ke depan.
 *
 * Sumber: /api/shifts/saya, yaitu tabel jadwal yang sama dengan hasil import
 * PDF/Excel, jadwal berpola, dan jadwal manual — termasuk perubahan dari tukar
 * shift yang sudah disetujui. Disimpan di HP agar tetap tampil saat offline.
 */
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays } from "lucide-react";
import { apakahGalatJaringan, apiFetch } from "@/lib/api";
import { bacaCache, simpanCache } from "@/lib/antrean-offline";
import { useBahasa } from "@/lib/bahasa";
import { labelTanggalDenganHari } from "@/lib/tanggal-id";
import "@/tukar-shift.css";

interface JadwalSaya {
  hariIni: string;
  minHariTukar: number;
  jadwal: Array<{
    id: number;
    roster_date: string;
    shift_code: string;
    shift_name: string;
    start_time: string;
    end_time: string;
    site_name: string | null;
    status_tukar: string | null;
  }>;
  tukar: Array<{
    id: number;
    status: string;
    roster_date: string;
    requester_name: string;
    target_name: string;
    requester_shift: string | null;
    target_shift: string | null;
  }>;
}

export function useJadwalSaya(userId: number | undefined, hari = 14) {
  return useQuery<JadwalSaya>({
    queryKey: ["shift-saya", userId, hari],
    enabled: Boolean(userId),
    staleTime: 60_000,
    queryFn: () =>
      apiFetch<JadwalSaya>(`/api/shifts/saya?hari=${hari}`).then(
        (hasil) => {
          simpanCache(`shift-saya:${userId}`, hasil);
          return hasil;
        },
        (error) => {
          const cache = apakahGalatJaringan(error) ? bacaCache<JadwalSaya>(`shift-saya:${userId}`) : null;
          if (cache?.nilai) return cache.nilai;
          throw error;
        },
      ),
  });
}

export default function JadwalAbsenSaya({
  userId,
  onLihatSemua,
}: {
  userId: number | undefined;
  onLihatSemua?: () => void;
}) {
  const { t } = useBahasa();
  const { data, isLoading } = useJadwalSaya(userId);
  const hariIni = data?.hariIni ?? "";
  const daftar = (data?.jadwal ?? []).filter((j) => j.roster_date >= hariIni).slice(0, 7);
  const tukarMenunggu = (data?.tukar ?? []).filter((s) => s.status === "pending");

  const besok = (() => {
    if (!hariIni) return "";
    const d = new Date(`${hariIni}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  })();
  const labelHari = (iso: string) =>
    iso === hariIni ? t("shift.saya.hariIni") : iso === besok ? t("shift.saya.besok") : labelTanggalDenganHari(iso);

  return (
    <section className="lp-jadwal-saya" aria-labelledby="lp-jadwal-saya-judul">
      <header className="lp-jadwal-saya-head">
        <CalendarDays aria-hidden="true" />
        <h2 id="lp-jadwal-saya-judul">{t("shift.saya.judul")}</h2>
      </header>
      {isLoading ? null : daftar.length === 0 ? (
        <p className="lp-tukar-kosong">{t("shift.saya.kosong")}</p>
      ) : (
        <ul className="lp-jadwal-saya-list" style={{ marginTop: 10 }}>
          {daftar.map((j) => (
            <li key={j.id} className={`lp-jadwal-saya-item ${j.roster_date === hariIni ? "is-hari-ini" : ""}`}>
              <div>
                <strong>{labelHari(j.roster_date)}</strong>
                <small>
                  {j.shift_name}
                  {j.site_name ? ` · ${j.site_name}` : ""}
                </small>
                {j.status_tukar === "pending" ? (
                  <span className="lp-jadwal-saya-tag">{t("shift.saya.tukarMenunggu")}</span>
                ) : j.status_tukar === "approved" ? (
                  <span className="lp-jadwal-saya-tag is-ok">{t("shift.saya.hasilTukar")}</span>
                ) : null}
              </div>
              <span className="lp-jadwal-saya-jam">
                {j.start_time}–{j.end_time}
              </span>
            </li>
          ))}
        </ul>
      )}
      {tukarMenunggu.length > 0 ? (
        <ul className="lp-tukar-list" style={{ marginTop: 10 }}>
          {tukarMenunggu.map((s) => (
            <li key={s.id} className="lp-tukar-item is-tunggu">
              <div className="lp-tukar-item-atas">
                <span className="lp-tukar-tanggal">{s.roster_date}</span>
                <span className="lp-tukar-status">{t("shift.statusMenunggu")}</span>
              </div>
              <div className="lp-tukar-pasangan">
                <div>
                  <strong>{s.requester_name}</strong>
                  <small>{s.requester_shift}</small>
                </div>
                <span aria-hidden="true">⇄</span>
                <div>
                  <strong>{s.target_name}</strong>
                  <small>{s.target_shift || t("shift.tukar.libur")}</small>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {onLihatSemua ? (
        <button type="button" className="lp-jadwal-saya-link" onClick={onLihatSemua}>
          {t("shift.saya.lihatSemua")} →
        </button>
      ) : null}
    </section>
  );
}
