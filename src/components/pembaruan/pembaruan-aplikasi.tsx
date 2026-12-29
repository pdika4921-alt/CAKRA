/**
 * Kartu pembaruan di APK (dipasang sekali di App.tsx).
 *
 * - Saat dibuka / kembali ke depan (maks. tiap 30 menit) mengecek VPS.
 * - Semua kabar tampil sebagai "live pill" di atas header.
 * - Tampilan baru diunduh diam-diam (hanya berkas yang berubah), lalu pill
 *   "Tampilan baru siap" → Muat ulang / tutup.
 * - APK baru (perubahan native) → pill "Update x tersedia" dengan tombol
 *   Update: unduh APK (persen tampil di pill) lalu membuka pemasang Android.
 */
import { ProgressRing } from "@/components/ui/progress-ring";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";
import { useBahasa } from "@/lib/bahasa";
import {
  EVENT_CEK_MANUAL,
  cekPembaruan,
  infoNative,
  konfirmasiBundel,
  pasangApkTerunduh,
  pembaruanTersedia,
  siapkanWeb,
  terapkanWeb,
  unduhDanPasangApk,
  type TawaranApk,
} from "@/lib/pembaruan";
import "@/pembaruan-pill.css";

const JEDA_CEK_MS = 30 * 60 * 1000;

type StatusApk =
  | { tahap: "tawar" }
  | { tahap: "unduh"; persen: number }
  | { tahap: "izin"; jalur: string }
  | { tahap: "gagal"; pesan: string };

export default function PembaruanAplikasi() {
  const { t } = useBahasa();
  const [apk, setApk] = useState<TawaranApk | null>(null);
  const [statusApk, setStatusApk] = useState<StatusApk>({ tahap: "tawar" });
  const [apkDitunda, setApkDitunda] = useState(false);
  const [webSiap, setWebSiap] = useState<string | null>(null);
  const [webDitunda, setWebDitunda] = useState(false);
  // Pesan singkat untuk cek manual; `tetap` = jangan hilang sendiri (proses berjalan).
  const [kabar, setKabarState] = useState<{ teks: string; tetap: boolean } | null>(null);
  const setKabar = useCallback(
    (teks: string | null, tetap = false) => setKabarState(teks ? { teks, tetap } : null),
    [],
  );
  const cekTerakhir = useRef(0);
  const sedangCek = useRef(false);
  const sedangSiapkanWeb = useRef(false);

  const cek = useCallback(
    async (manual: boolean) => {
      if (!pembaruanTersedia() || sedangCek.current) return;
      sedangCek.current = true;
      cekTerakhir.current = Date.now();
      if (manual) setKabar(t("pembaruan.mengecek"), true);
      try {
        const info = await infoNative();
        if (!info) return;
        const hasil = await cekPembaruan(info.versionCode);

        if (hasil.apk) {
          setApk(hasil.apk);
          if (manual) setApkDitunda(false);
        }

        const web = hasil.web;
        if (web && web.id !== info.idDitolak) {
          if (web.id === info.idSiap) {
            setWebSiap(web.versi);
          } else if (!sedangSiapkanWeb.current) {
            sedangSiapkanWeb.current = true;
            try {
              await siapkanWeb(web, manual
                ? (selesai, total) => setKabar(t("pembaruan.menyiapkan", { selesai, total }), true)
                : undefined);
              setWebSiap(web.versi);
              setWebDitunda(false);
            } finally {
              sedangSiapkanWeb.current = false;
            }
          }
        }

        if (manual) {
          setKabar(hasil.apk || web ? null : t("pembaruan.terbaru"));
          if (hasil.apk || web) setWebDitunda(false);
        }
      } catch (e) {
        if (manual) {
          setKabar(e instanceof Error && !/HTTP|fetch|network/i.test(e.message)
            ? t("pembaruan.gagal", { pesan: e.message })
            : t("pembaruan.tidakBisaCek"));
        }
      } finally {
        sedangCek.current = false;
      }
    },
    [t, setKabar],
  );

  useEffect(() => {
    if (!pembaruanTersedia()) return;
    // Bundel yang sedang dimuat tampil normal → jangan di-rollback.
    void konfirmasiBundel();
    const awal = window.setTimeout(() => void cek(false), 4000);
    const saatTampil = () => {
      if (document.visibilityState === "visible" && Date.now() - cekTerakhir.current > JEDA_CEK_MS) {
        void cek(false);
      }
    };
    const manual = () => void cek(true);
    document.addEventListener("visibilitychange", saatTampil);
    window.addEventListener(EVENT_CEK_MANUAL, manual);
    return () => {
      window.clearTimeout(awal);
      document.removeEventListener("visibilitychange", saatTampil);
      window.removeEventListener(EVENT_CEK_MANUAL, manual);
    };
  }, [cek]);

  useEffect(() => {
    if (!kabar || kabar.tetap) return;
    const id = window.setTimeout(() => setKabar(null), 3500);
    return () => window.clearTimeout(id);
  }, [kabar, setKabar]);

  const mulaiUpdateApk = async () => {
    if (!apk) return;
    setStatusApk({ tahap: "unduh", persen: 0 });
    try {
      const { perluIzin, jalur } = await unduhDanPasangApk(apk, (sudah, total) => {
        const persen = total > 0 ? Math.min(100, Math.round((sudah / total) * 100)) : 0;
        setStatusApk({ tahap: "unduh", persen });
      });
      setStatusApk(perluIzin ? { tahap: "izin", jalur } : { tahap: "tawar" });
    } catch (e) {
      setStatusApk({ tahap: "gagal", pesan: e instanceof Error ? e.message : String(e) });
    }
  };

  const pasangLagi = async (jalur: string) => {
    try {
      const { perluIzin } = await pasangApkTerunduh(jalur);
      setStatusApk(perluIzin ? { tahap: "izin", jalur } : { tahap: "tawar" });
    } catch (e) {
      setStatusApk({ tahap: "gagal", pesan: e instanceof Error ? e.message : String(e) });
    }
  };

  const tampilApk = apk && (apk.wajib || !apkDitunda);
  const tampilWeb = !tampilApk && webSiap && !webDitunda;

  if (!tampilApk && !tampilWeb && !kabar) return null;

  /*
    "Live pill": satu kapsul melayang di atas header (dekat status bar) agar
    pembaruan langsung terlihat di halaman mana pun, tanpa menutupi konten.
  */
  let isi: React.ReactNode = null;
  let catatan: React.ReactNode = null;
  let nada = "is-info";
  let persen: number | null = null;

  if (tampilApk && apk) {
    nada = statusApk.tahap === "gagal" ? "is-galat" : "is-apk";
    const judul =
      statusApk.tahap === "unduh"
        ? t("pembaruan.mengunduh", { persen: statusApk.persen })
        : t("pembaruan.apkJudul", { versi: apk.versionName });
    if (statusApk.tahap === "unduh") persen = statusApk.persen;
    isi = (
      <>
        <span className="lp-upd-titik" aria-hidden="true" />
        {statusApk.tahap === "unduh" ? (
          <ProgressRing ukuran={22} nilai={statusApk.persen} warna="currentColor" label={judul} />
        ) : (
          <Download className="lp-upd-ikon" aria-hidden="true" />
        )}
        <span className="lp-upd-teks">{judul}</span>
        {statusApk.tahap === "izin" ? (
          <button type="button" className="lp-upd-tombol" onClick={() => void pasangLagi(statusApk.jalur)}>
            {t("pembaruan.pasang")}
          </button>
        ) : statusApk.tahap !== "unduh" ? (
          <button type="button" className="lp-upd-tombol" onClick={() => void mulaiUpdateApk()}>
            {t("pembaruan.update")}
          </button>
        ) : null}
        {!apk.wajib && statusApk.tahap !== "unduh" ? (
          <button type="button" aria-label={t("pembaruan.nanti")} className="lp-upd-tutup" onClick={() => setApkDitunda(true)}>
            <X aria-hidden="true" />
          </button>
        ) : null}
      </>
    );
    if (statusApk.tahap === "izin") catatan = t("pembaruan.izinDesk");
    else if (statusApk.tahap === "gagal") catatan = t("pembaruan.gagal", { pesan: statusApk.pesan });
    else if (apk.wajib) catatan = t("pembaruan.apkWajibSingkat");
  } else if (tampilWeb) {
    nada = "is-web";
    isi = (
      <>
        <span className="lp-upd-titik" aria-hidden="true" />
        <RefreshCw className="lp-upd-ikon" aria-hidden="true" />
        <span className="lp-upd-teks">{t("pembaruan.webSiapJudul")}</span>
        <button type="button" className="lp-upd-tombol" onClick={() => void terapkanWeb().catch(() => setWebDitunda(true))}>
          {t("pembaruan.muatUlang")}
        </button>
        <button type="button" aria-label={t("pembaruan.nanti")} className="lp-upd-tutup" onClick={() => setWebDitunda(true)}>
          <X aria-hidden="true" />
        </button>
      </>
    );
  } else if (kabar) {
    isi = <span className="lp-upd-teks">{kabar.teks}</span>;
  }

  return (
    <>
      {tampilApk && apk?.wajib ? <div className="lp-upd-tirai" aria-hidden="true" /> : null}
      <div className="lp-upd-wadah" role="status" aria-live="polite">
        <div className={"lp-upd-pill " + nada}>
          {persen !== null ? <span className="lp-upd-progres" style={{ width: `${persen}%` }} aria-hidden="true" /> : null}
          {isi}
        </div>
        {catatan ? <p className={"lp-upd-catatan " + nada}>{catatan}</p> : null}
      </div>
    </>
  );
}
