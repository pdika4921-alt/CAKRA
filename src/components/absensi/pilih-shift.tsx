/**
 * Modul 3 — Layar "Pilih Shift" sebelum absen masuk.
 *
 * Shift yang boleh dipilih dan alasan penolakannya datang dari SERVER
 * (/api/attendance/shift-pilihan), bukan dihitung di aplikasi. Jam yang
 * ditampilkan juga jam server, bukan jam HP yang bisa diubah petugas.
 *
 * Komponen ini hanya memilih; penolakan terakhir tetap dilakukan backend saat
 * absen masuk dikirim.
 */
import React, { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarCheck, Clock, Moon, Sun, Sunset } from "lucide-react";
import { apakahGalatJaringan, apiFetch } from "@/lib/api";
import { bacaCache, simpanCache } from "@/lib/antrean-offline";
import { useBahasa } from "@/lib/bahasa";

export interface ShiftPilihan {
  id: number;
  kode: string;
  nama: string;
  jamMulai: string;
  jamSelesai: string;
  durasiJam: number;
  istirahatMenit: number;
  lintasTengahMalam: boolean;
  terjadwal: boolean;
  bolehDipilih: boolean;
  alasan: string | null;
  /** Keterangan jam bila di luar jendela biasa; absen tetap bisa. */
  catatanJam?: string | null;
  menitKeMulai: number;
  /** Kelebihan di atas toleransi; menentukan apakah akan tercatat terlambat. */
  akanTerlambatMenit: number;
  /** Selisih penuh dari jam mulai shift; angka yang nanti DICATAT di absensi. */
  menitTerlambatDariMulai: number;
  toleransiTerlambatMenit: number;
}

interface ShiftPilihanResponse {
  namaLokasi: string;
  zonaWaktu: string;
  jamServer: string;
  mode: string;
  tanggal: string;
  items: ShiftPilihan[];
  wajibPilih: boolean;
  /** Akun boleh absen di lokasi mana saja & memilih shift apa saja. */
  absenBebas?: boolean;
  /** True bila daftar berasal dari data terakhir di HP (server tak terjangkau). */
  offline?: boolean;
}

/**
 * Daftar dari cache dipakai saat offline. Jendela waktu absen tidak bisa
 * dihitung tanpa server, jadi semua shift boleh dipilih — server tetap
 * memvalidasi pilihan terhadap waktu absen asli saat antrean terkirim.
 */
function dariCache(c: ShiftPilihanResponse, tanggalHariIni: string): ShiftPilihanResponse {
  const hariSama = c.tanggal === tanggalHariIni;
  return {
    ...c,
    offline: true,
    // Jadwal kemarin tidak berlaku hari ini; tampilkan semua shift.
    mode: hariSama ? c.mode : "BEBAS",
    items: c.items.map((i) => ({
      ...i,
      terjadwal: hariSama ? i.terjadwal : false,
      bolehDipilih: true,
      alasan: null,
      akanTerlambatMenit: 0,
      menitTerlambatDariMulai: 0,
    })),
  };
}

function tanggalLokalIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Ikon mengikuti jam mulai, bukan nama shift (nama bisa apa saja per PT). */
function IkonShift({ jamMulai }: { jamMulai: string }) {
  const jam = Number(String(jamMulai).slice(0, 2));
  if (jam >= 5 && jam < 12) return <Sun aria-hidden="true" />;
  if (jam >= 12 && jam < 18) return <Sunset aria-hidden="true" />;
  return <Moon aria-hidden="true" />;
}

export function useShiftPilihan(siteId: number | null | undefined, aktif = true) {
  return useQuery<ShiftPilihanResponse>({
    queryKey: ["shift-pilihan", siteId],
    enabled: aktif && Boolean(siteId),
    queryFn: () =>
      apiFetch<ShiftPilihanResponse>(`/api/attendance/shift-pilihan?siteId=${siteId}`).then(
        (hasil) => {
          simpanCache(`shift-pilihan:${siteId}`, hasil);
          return hasil;
        },
        (error) => {
          const cache = apakahGalatJaringan(error)
            ? bacaCache<ShiftPilihanResponse>(`shift-pilihan:${siteId}`)
            : null;
          if (cache?.nilai?.items) return dariCache(cache.nilai, tanggalLokalIso());
          throw error;
        },
      ),
    // Jendela absen bergeser menurut waktu; disegarkan agar tombol tidak
    // menampilkan status lama.
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export default function PilihShift({
  siteId,
  terpilih,
  onPilih,
  aktif = true,
}: {
  siteId: number | null | undefined;
  terpilih: number | null;
  onPilih: (shift: ShiftPilihan | null) => void;
  aktif?: boolean;
}) {
  const { t } = useBahasa();
  const { data, isLoading, error } = useShiftPilihan(siteId, aktif);

  // Mode SESUAI JADWAL: hanya shift jadwal hari ini yang ditampilkan — shift
  // lain toh tidak bisa dipilih dan hanya membingungkan petugas.
  const terjadwalSaja = data?.mode === "TERJADWAL";
  const items = (data?.items ?? []).filter((i) => !terjadwalSaja || i.terjadwal);
  const tidakAdaJadwal = terjadwalSaja && !isLoading && (data?.items?.length ?? 0) > 0 && items.length === 0;
  const adaYangBoleh = items.some((i) => i.bolehDipilih);

  /**
   * Bila HANYA ADA SATU shift yang boleh diabsen sekarang, shift itu dipilih
   * sendiri. Itu bukan pilihan sungguhan bagi petugas, dan menunggunya
   * diketuk membuat kamera Face ID tidak bisa langsung terbuka.
   *
   * Yang WAJIB tetap berlaku (Modul 3): shift tetap ikut terkirim ke server
   * dan server tetap memeriksa ulang — di sini hanya menghemat satu ketukan.
   * Bila ada lebih dari satu kemungkinan, petugas tetap harus memilih.
   */
  useEffect(() => {
    if (terpilih !== null) return;
    const boleh = items.filter((i) => i.bolehDipilih);
    if (boleh.length === 1) onPilih(boleh[0]);
    // onPilih sengaja tidak masuk daftar: fungsinya dibuat ulang tiap render
    // oleh pemanggil, dan memasukkannya membuat efek ini berjalan terus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, terpilih]);

  return (
    <section className="lp-pilihshift" aria-labelledby="lp-pilihshift-judul">
      <header className="lp-pilihshift-head">
        <span className="lp-pilihshift-ikon" aria-hidden="true">
          <CalendarCheck />
        </span>
        <div>
          <h2 id="lp-pilihshift-judul">{t("shift.pilihShift")}</h2>
          <p>
            {isLoading
              ? t("shift.memuatDaftar")
              : data
                ? t("shift.lokasiJamServer", {
                    lokasi: data.namaLokasi,
                    jam: data.jamServer,
                    zona: data.zonaWaktu,
                  })
                : t("shift.pilihShiftAnda")}
          </p>
        </div>
      </header>

      {error && (
        <p className="lp-pilihshift-galat" role="alert">
          {error instanceof Error ? error.message : t("shift.gagalMemuatDaftar")}
        </p>
      )}

      {data?.offline && (
        <p className="lp-pilihshift-catatan">{t("shift.offlineCache")}</p>
      )}

      {data?.mode === "TERJADWAL" && (
        <p className="lp-pilihshift-catatan">
          {t("shift.hanyaTerjadwal")}
        </p>
      )}

      {tidakAdaJadwal ? (
        <p className="lp-pilihshift-galat" role="alert">
          {t("shift.tidakAdaJadwalHariIni")}
        </p>
      ) : !isLoading && !error && items.length === 0 ? (
        <p className="lp-pilihshift-galat" role="alert">
          {t("shift.belumAdaAktif")}
        </p>
      ) : null}

      {!isLoading && items.length > 0 && !adaYangBoleh && (
        <p className="lp-pilihshift-galat" role="alert">
          {t("shift.belumBisaDiabsen")}
        </p>
      )}

      {data?.absenBebas ? (
        <p className="lp-pilihshift-bebas">{t("shift.absenBebasInfo")}</p>
      ) : null}

      <ul className="lp-pilihshift-list">
        {items.map((item) => {
          const dipilih = terpilih === item.id;
          return (
            <li key={item.id}>
              <button
                type="button"
                className={`lp-pilihshift-item ${dipilih ? "is-dipilih" : ""} ${
                  item.bolehDipilih ? "" : "is-terkunci"
                }`}
                aria-pressed={dipilih}
                disabled={!item.bolehDipilih}
                onClick={() => onPilih(dipilih ? null : item)}
              >
                <span className="lp-pilihshift-item-ikon" aria-hidden="true">
                  <IkonShift jamMulai={item.jamMulai} />
                </span>
                <span className="lp-pilihshift-item-teks">
                  <strong>
                    {item.nama}
                    {item.terjadwal && (
                      <em className="lp-pilihshift-tag">{t("shift.jadwalAnda")}</em>
                    )}
                  </strong>
                  <span className="lp-pilihshift-jam">
                    <Clock aria-hidden="true" />
                    {item.jamMulai} – {item.jamSelesai}
                    {item.lintasTengahMalam ? ` (${t("shift.lewatTengahMalam")})` : ""}
                  </span>
                  <small>
                    {t("shift.jamKerja", { jam: item.durasiJam })}
                    {item.istirahatMenit > 0
                      ? ` · ${t("shift.istirahatMenit", { menit: item.istirahatMenit })}`
                      : ""}
                  </small>

                  {/* `akanTerlambatMenit` menentukan APAKAH terlambat, tetapi
                      angka yang ditampilkan harus sama dengan yang nanti
                      dicatat server, yaitu selisih dari jam mulai shift.
                      Kalau dua angka ini berbeda, petugas melihat "terlambat
                      15 menit" lalu di laporan tercatat 25 menit. */}
                  {item.bolehDipilih && item.akanTerlambatMenit > 0 && (
                    <small className="lp-pilihshift-telat">
                      <AlertTriangle aria-hidden="true" />
                      {t("shift.tercatatTerlambat", {
                        menit: item.menitTerlambatDariMulai ?? item.akanTerlambatMenit,
                        toleransi: item.toleransiTerlambatMenit,
                      })}
                    </small>
                  )}
                  {item.bolehDipilih && item.akanTerlambatMenit === 0 && item.catatanJam && (
                    <small className="lp-pilihshift-catatan">{item.catatanJam}</small>
                  )}
                  {!item.bolehDipilih && item.alasan && (
                    <small className="lp-pilihshift-alasan">{item.alasan}</small>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
