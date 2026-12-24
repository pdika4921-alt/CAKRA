/**
 * Pembaruan Aplikasi (khusus Super Admin) — Pengaturan → Pembaruan.
 *
 * Menampilkan bundel tampilan yang sedang dikirim otomatis dari VPS, dan
 * tempat mengunggah APK baru yang lalu ditawarkan ke HP lewat tombol
 * "Update". Server: server/pembaruan.ts.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Globe, Smartphone, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useBahasa } from "@/lib/bahasa";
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
  const kotak = "space-y-3 rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-4";

  return (
    <div className="space-y-4">
      <section className={kotak}>
        <div className="flex items-start gap-2">
          <Download className="mt-0.5 h-4 w-4 text-[var(--lp-ink-soft)]" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-semibold text-[var(--lp-ink)]">{t("pembaruan.adm.judul")}</h3>
            <p className="text-xs text-[var(--lp-ink-soft)]">{t("pembaruan.adm.desk")}</p>
          </div>
        </div>
        {status.isError ? (
          <p role="alert" className="text-xs text-red-700">{(status.error as Error)?.message}</p>
        ) : null}

        <div className="rounded-lg border border-[var(--lp-line)] p-3">
          <p className="flex items-center gap-2 text-sm font-medium text-[var(--lp-ink)]">
            <Globe className="h-4 w-4" aria-hidden="true" /> {t("pembaruan.adm.web")}
          </p>
          <p className="mt-1 text-xs text-[var(--lp-ink-soft)]">
            {web
              ? t("pembaruan.adm.webInfo", {
                  versi: web.versi,
                  dibuat: waktu(web.dibuat, locale),
                  jumlah: web.jumlahBerkas,
                  ukuran: formatUkuran(web.total),
                  min: web.minNative,
                })
              : t("pembaruan.adm.webKosong")}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--lp-line)] p-3">
          <p className="flex items-center gap-2 text-sm font-medium text-[var(--lp-ink)]">
            <Smartphone className="h-4 w-4" aria-hidden="true" /> {t("pembaruan.adm.apk")}
          </p>
          {apk ? (
            <>
              <p className="mt-1 text-xs text-[var(--lp-ink-soft)]">
                {t("pembaruan.adm.apkInfo", {
                  versi: apk.versionName,
                  vc: apk.versionCode,
                  ukuran: formatUkuran(apk.ukuran),
                  waktu: waktu(apk.diunggah, locale),
                  oleh: apk.oleh || "-",
                })}
                {apk.wajib ? ` · ${t("pembaruan.adm.wajib")}` : ""}
              </p>
              {apk.catatan ? <p className="mt-1 whitespace-pre-line text-xs text-[var(--lp-ink)]">{apk.catatan}</p> : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                disabled={tarik.isPending}
                onClick={() => tarik.mutate()}
              >
                {t("pembaruan.adm.tarik")}
              </Button>
            </>
          ) : (
            <p className="mt-1 text-xs text-[var(--lp-ink-soft)]">{t("pembaruan.adm.apkKosong")}</p>
          )}
        </div>
      </section>

      <section className={kotak}>
        <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--lp-ink)]">
          <Upload className="h-4 w-4" aria-hidden="true" /> {t("pembaruan.adm.unggahJudul")}
        </h3>
        <label className="block text-xs text-[var(--lp-ink-soft)]">
          {t("pembaruan.adm.berkas")}
          <input
            type="file"
            accept=".apk,application/vnd.android.package-archive"
            className="mt-1 block w-full text-sm"
            onChange={(e) => pilihBerkas(e.target.files?.[0] ?? null)}
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-[var(--lp-ink-soft)]">
            {t("pembaruan.adm.vc")}
            <Input className="mt-1 h-9 text-sm" inputMode="numeric" value={vc} onChange={(e) => setVc(e.target.value.replace(/\D/g, ""))} placeholder="50" />
          </label>
          <label className="text-xs text-[var(--lp-ink-soft)]">
            {t("pembaruan.adm.vn")}
            <Input className="mt-1 h-9 text-sm" value={vn} onChange={(e) => setVn(e.target.value)} placeholder="1.4.0" />
          </label>
        </div>
        <label className="block text-xs text-[var(--lp-ink-soft)]">
          {t("pembaruan.adm.catatan")}
          <textarea
            className="mt-1 block min-h-[72px] w-full rounded-md border border-[var(--lp-line)] bg-transparent p-2 text-sm text-[var(--lp-ink)]"
            value={catatan}
            maxLength={1000}
            onChange={(e) => setCatatan(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-[var(--lp-ink)]">
          <input type="checkbox" checked={wajib} onChange={(e) => setWajib(e.target.checked)} />
          {t("pembaruan.adm.wajib")}
        </label>
        <Button type="button" disabled={persen != null} onClick={() => void unggah()}>
          {persen != null ? t("pembaruan.adm.mengunggah", { persen }) : t("pembaruan.adm.unggah")}
        </Button>
        {pesan ? (
          <p role={pesan.tone === "err" ? "alert" : "status"} className={`text-xs ${pesan.tone === "err" ? "text-red-700" : "text-green-700"}`}>
            {pesan.text}
          </p>
        ) : null}
      </section>
    </div>
  );
}
