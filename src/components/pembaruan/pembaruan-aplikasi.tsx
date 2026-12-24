/**
 * Kartu pembaruan di APK (dipasang sekali di App.tsx).
 *
 * - Saat dibuka / kembali ke depan (maks. tiap 30 menit) mengecek VPS.
 * - Tampilan baru diunduh diam-diam (hanya berkas yang berubah), lalu muncul
 *   kartu "Tampilan baru siap" → Muat ulang / Nanti.
 * - APK baru (perubahan native) → kartu dengan tombol "Update": unduh APK
 *   lalu membuka pemasang Android. Tidak perlu lagi membagikan APK lewat WA.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";
import { useBahasa } from "@/lib/bahasa";
import {
  EVENT_CEK_MANUAL,
  cekPembaruan,
  formatUkuran,
  infoNative,
  konfirmasiBundel,
  pasangApkTerunduh,
  pembaruanTersedia,
  siapkanWeb,
  terapkanWeb,
  unduhDanPasangApk,
  type TawaranApk,
} from "@/lib/pembaruan";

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

  const kartu =
    "pointer-events-auto w-full max-w-md rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xl";
  const tombolUtama =
    "inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60";
  const tombolKedua = "rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600";

  return (
    <>
      {tampilApk && apk?.wajib ? <div className="fixed inset-0 z-[9998] bg-black/50" aria-hidden="true" /> : null}
      <div
        className="pointer-events-none fixed inset-x-0 z-[9999] flex justify-center px-4"
        style={{ bottom: "calc(var(--app-safe-bottom, 0px) + 84px)" }}
        role="status"
      >
        {tampilApk && apk ? (
          <div className={kartu}>
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-blue-50 p-2 text-blue-600">
                <Download className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t("pembaruan.apkJudul", { versi: apk.versionName })}</p>
                {apk.catatan ? <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{apk.catatan}</p> : null}
                <p className="mt-1 text-xs text-slate-500">
                  {apk.wajib ? t("pembaruan.apkWajib") + " " : ""}
                  {t("pembaruan.apkDesk", { ukuran: formatUkuran(apk.ukuran) })}
                </p>
                {statusApk.tahap === "izin" ? (
                  <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
                    <b>{t("pembaruan.izinJudul")}.</b> {t("pembaruan.izinDesk")}
                  </p>
                ) : null}
                {statusApk.tahap === "gagal" ? (
                  <p className="mt-2 rounded-lg bg-red-50 p-2 text-xs text-red-800">
                    {t("pembaruan.gagal", { pesan: statusApk.pesan })}
                  </p>
                ) : null}
                {statusApk.tahap === "unduh" ? (
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full bg-blue-600 transition-all" style={{ width: `${statusApk.persen}%` }} />
                  </div>
                ) : null}
              </div>
              {!apk.wajib && statusApk.tahap !== "unduh" ? (
                <button type="button" aria-label={t("pembaruan.nanti")} className="p-1 text-slate-400" onClick={() => setApkDitunda(true)}>
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </div>
            <div className="mt-3 flex justify-end gap-2">
              {!apk.wajib ? (
                <button type="button" className={tombolKedua} disabled={statusApk.tahap === "unduh"} onClick={() => setApkDitunda(true)}>
                  {t("pembaruan.nanti")}
                </button>
              ) : null}
              {statusApk.tahap === "izin" ? (
                <button type="button" className={tombolUtama} onClick={() => void pasangLagi(statusApk.jalur)}>
                  {t("pembaruan.pasang")}
                </button>
              ) : (
                <button type="button" className={tombolUtama} disabled={statusApk.tahap === "unduh"} onClick={() => void mulaiUpdateApk()}>
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {statusApk.tahap === "unduh"
                    ? t("pembaruan.mengunduh", { persen: statusApk.persen })
                    : t("pembaruan.update")}
                </button>
              )}
            </div>
          </div>
        ) : tampilWeb ? (
          <div className={kartu}>
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-emerald-50 p-2 text-emerald-600">
                <RefreshCw className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t("pembaruan.webSiapJudul")}</p>
                <p className="mt-1 text-sm text-slate-600">{t("pembaruan.webSiapDesk", { versi: webSiap ?? "" })}</p>
              </div>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" className={tombolKedua} onClick={() => setWebDitunda(true)}>
                {t("pembaruan.nanti")}
              </button>
              <button type="button" className={tombolUtama} onClick={() => void terapkanWeb().catch(() => setWebDitunda(true))}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                {t("pembaruan.muatUlang")}
              </button>
            </div>
          </div>
        ) : kabar ? (
          <div className="pointer-events-auto rounded-full bg-slate-900/90 px-4 py-2 text-sm text-white shadow-lg">{kabar.teks}</div>
        ) : null}
      </div>
    </>
  );
}
