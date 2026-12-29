/**
 * Pembaruan Aplikasi (khusus Super Admin) — Pengaturan → Pembaruan.
 *
 * Menampilkan bundel tampilan yang sedang dikirim otomatis dari VPS, dan
 * tempat mengunggah APK baru yang lalu ditawarkan ke HP lewat tombol
 * "Update". Server: server/pembaruan.ts.
 */
import { ProgressRing } from "@/components/ui/progress-ring";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Globe, Smartphone, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useBahasa } from "@/lib/bahasa";
import "@/pembaruan-panel.css";
import { formatUkuran } from "@/lib/pembaruan";

interface StatusPembaruan {
  web: { id: number; versi: string; minNative: number; dibuat: string; jumlahBerkas: number; total: number } | null;
  apk: {
    versionCode: number; versionName: string; catatan: string; wajib: boolean;
    berkas: string; ukuran: number; diunggah: string; oleh: string;
  } | null;
}

const UKURAN_POTONGAN = 4 * 1024 * 1024;

function waktu(iso: string, locale: string) {
  try {
    return new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return iso;
  }
}

export default function PanelPembaruan() {
  const { t, locale } = useBahasa();
  const qc = useQueryClient();
  const [berkas, setBerkas] = useState<File | null>(null);
  const [vc, setVc] = useState("");
  const [vn, setVn] = useState("");
  const [catatan, setCatatan] = useState("");
  const [wajib, setWajib] = useState(false);
  const [persen, setPersen] = useState<number | null>(null);
  const [pesan, setPesan] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const status = useQuery({
    queryKey: ["admin-pembaruan"],
    queryFn: () => apiFetch<StatusPembaruan>("/api/admin/pembaruan"),
  });

  const tarik = useMutation({
    mutationFn: () => apiFetch("/api/admin/pembaruan/apk", { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-pembaruan"] }),
  });

  // Isi otomatis dari nama berkas hasil `npm run apk:release`
  // (cakra-guard-v1.4.0-vc50.apk).
  const pilihBerkas = (f: File | null) => {
    setBerkas(f);
    const m = f ? /v([0-9][0-9A-Za-z.\-]*)-vc(\d+)\.apk$/i.exec(f.name) : null;
    if (m) {
      setVn(m[1]);
      setVc(m[2]);
    }
  };

  const unggah = async () => {
    setPesan(null);
    if (!berkas || !vc || !vn) {
      setPesan({ tone: "err", text: t("pembaruan.adm.lengkapi") });
      return;
    }
    const idUnggah = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try {
      const jumlah = Math.ceil(berkas.size / UKURAN_POTONGAN);
      for (let i = 0; i < jumlah; i++) {
        setPersen(Math.round((i / jumlah) * 100));
        const potong = berkas.slice(i * UKURAN_POTONGAN, (i + 1) * UKURAN_POTONGAN);
        await apiFetch(`/api/admin/pembaruan/apk/potongan?unggah=${idUnggah}&ke=${i}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: potong,
        });
      }
      setPersen(100);
      await apiFetch("/api/admin/pembaruan/apk/selesai", {
        method: "POST",
        body: JSON.stringify({ unggah: idUnggah, versionCode: Number(vc), versionName: vn.trim(), catatan, wajib }),
      });
      setPesan({ tone: "ok", text: t("pembaruan.adm.terbit", { versi: vn }) });
      setBerkas(null);
      setCatatan("");
      setWajib(false);
      qc.invalidateQueries({ queryKey: ["admin-pembaruan"] });
    } catch (e) {
      setPesan({ tone: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setPersen(null);
    }
  };

  const web = status.data?.web;
  const apk = status.data?.apk;
  // Versi terbaca dari nama berkas hasil `npm run apk:release` → kolom versi
  // hanya muncul bila nama berkas tidak memuat versi.
  const versiTerbaca = Boolean(berkas && vc && vn && /v[0-9].*-vc\d+\.apk$/i.test(berkas.name));

  return (
    <div className="lp-pbr">
      {/* Status singkat */}
      <section className="lp-pbr-kartu">
        <div className="lp-pbr-baris">
          <Globe aria-hidden="true" />
          <div>
            <strong>{t("pembaruan.adm.webSingkat")}</strong>
            <small>
              {web
                ? t("pembaruan.adm.webSingkatInfo", { versi: web.versi, dibuat: waktu(web.dibuat, locale) })
                : t("pembaruan.adm.webKosong")}
            </small>
          </div>
          <span className={`lp-pbr-tanda ${web ? "is-ok" : ""}`}>{web ? "✓" : "–"}</span>
        </div>
        <div className="lp-pbr-baris">
          <Smartphone aria-hidden="true" />
          <div>
            <strong>{t("pembaruan.adm.apkSingkat")}</strong>
            <small>
              {apk
                ? `${apk.versionName} (vc${apk.versionCode}) · ${formatUkuran(apk.ukuran)} · ${waktu(apk.diunggah, locale)}${
                    apk.wajib ? ` · ${t("pembaruan.adm.wajibSingkat")}` : ""
                  }`
                : t("pembaruan.adm.apkKosong")}
            </small>
          </div>
          {apk ? (
            <button type="button" className="lp-pbr-tarik" disabled={tarik.isPending} onClick={() => tarik.mutate()}>
              {t("pembaruan.adm.tarik")}
            </button>
          ) : null}
        </div>
        {status.isError ? (
          <p role="alert" className="lp-pbr-pesan is-err">{(status.error as Error)?.message}</p>
        ) : null}
      </section>

      {/* Kirim APK baru */}
      <section className="lp-pbr-kartu">
        <h3 className="lp-pbr-judul">
          <Upload aria-hidden="true" /> {t("pembaruan.adm.kirimJudul")}
        </h3>
        <label className="lp-pbr-pilih">
          <Download aria-hidden="true" />
          <span>{berkas ? berkas.name : t("pembaruan.adm.pilihBerkas")}</span>
          <input
            type="file"
            accept=".apk,application/vnd.android.package-archive"
            onChange={(e) => pilihBerkas(e.target.files?.[0] ?? null)}
          />
        </label>
        {berkas && versiTerbaca ? (
          <p className="lp-pbr-info">
            {t("pembaruan.adm.versiTerbaca", { versi: vn, vc, ukuran: formatUkuran(berkas.size) })}
          </p>
        ) : null}
        {berkas && !versiTerbaca ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-[var(--lp-ink-soft)]">
              {t("pembaruan.adm.vc")}
              <Input className="mt-1 h-9 text-sm" inputMode="numeric" value={vc} onChange={(e) => setVc(e.target.value.replace(/\D/g, ""))} placeholder="51" />
            </label>
            <label className="text-xs text-[var(--lp-ink-soft)]">
              {t("pembaruan.adm.vn")}
              <Input className="mt-1 h-9 text-sm" value={vn} onChange={(e) => setVn(e.target.value)} placeholder="1.4.1" />
            </label>
          </div>
        ) : null}
        {berkas ? (
          <>
            <textarea
              className="lp-pbr-catatan"
              value={catatan}
              maxLength={1000}
              placeholder={t("pembaruan.adm.catatanPh")}
              onChange={(e) => setCatatan(e.target.value)}
            />
            <label className="lp-pbr-cek">
              <input type="checkbox" checked={wajib} onChange={(e) => setWajib(e.target.checked)} />
              {t("pembaruan.adm.wajib")}
            </label>
            <Button type="button" className="w-full" disabled={persen != null} onClick={() => void unggah()}>
              {persen != null ? <ProgressRing ukuran={30} nilai={persen} tampilAngka warna="currentColor" /> : null}
              {persen != null ? t("pembaruan.adm.mengunggah", { persen }) : t("pembaruan.adm.kirim")}
            </Button>
          </>
        ) : (
          <p className="lp-pbr-info">{t("pembaruan.adm.kirimDesk")}</p>
        )}
        {pesan ? (
          <p role={pesan.tone === "err" ? "alert" : "status"} className={`lp-pbr-pesan ${pesan.tone === "err" ? "is-err" : "is-ok"}`}>
            {pesan.text}
          </p>
        ) : null}
      </section>
    </div>
  );
}
