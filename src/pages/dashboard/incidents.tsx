import { CincinMuat } from "@/components/ui/progress-ring";
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Clock3, Download, MapPin, MessageSquarePlus, Plus, RefreshCw, ShieldCheck, Upload, X } from "lucide-react";
import {
  AndroidActions,
  AndroidToggleRow,
  type AndroidActionItem,
} from "@/components/dashboard/android-controls";
import {
  AndroidCompactCard,
  AndroidCompactItem,
  AndroidCompactList,
  AndroidPageHeader,
  androidLabel,
} from "@/components/dashboard/android-compact";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { apiFetch, getAuthToken } from "@/lib/api";
import { kompresFoto, namaFotoJpg } from "@/lib/kompres-foto";
import { apiUrl, mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";import {
  formatDeviceLocation,
  getCurrentDeviceLocation,
  type DeviceLocation,
} from "@/lib/device-location";
import { downloadCsv } from "@/lib/file-export";
import { formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import { Capacitor } from "@capacitor/core";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";

/** Label tampilan untuk nilai enum dari server; nilai yang dikirim ke server tidak berubah. */
const LABEL_STATUS_INSIDEN: Record<string, KunciTeks> = {
  dilaporkan: "insiden.statusDilaporkan",
  diproses: "insiden.statusDiproses",
  selesai: "insiden.statusSelesai",
  ditutup: "insiden.statusDitutup",
};
const LABEL_KEPARAHAN: Record<string, KunciTeks> = {
  low: "insiden.sevLow",
  medium: "insiden.sevMedium",
  high: "insiden.sevHigh",
  critical: "insiden.sevCritical",
};
const LABEL_KATEGORI: Record<string, KunciTeks> = {
  "Keamanan Perimeter": "insiden.katPerimeter",
  "Akses Tidak Sah": "insiden.katAkses",
  "Kerusakan Fasilitas": "insiden.katKerusakan",
  "Keselamatan K3 / Kebakaran": "insiden.katK3",
};

interface IncidentRow {
  id: number;
  site_name: string;
  reporter_name: string;
  assignee_name?: string;
  title: string;
  category: string;
  severity: string;
  status: string;
  chronology: string;
  witnesses: string;
  lat: number;
  lng: number;
  photos_json: string;
  comments_json: string;
  occurred_at: string;
}

interface IncidentComment {
  author: string;
  text: string;
  at: string;
}

function parseJsonArray<T>(raw?: string | null): T[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export default function IncidentsPage() {
  const navigate = useNavigate();
  const { user, sites, selectedCompanyId, selectedSiteId, timezone, can } = useAuth();
  const { t } = useBahasa();
  const labelStatus = (s: string) => (LABEL_STATUS_INSIDEN[s] ? t(LABEL_STATUS_INSIDEN[s]) : androidLabel(s));
  const labelKeparahan = (s: string) => (LABEL_KEPARAHAN[s] ? t(LABEL_KEPARAHAN[s]) : androidLabel(s));
  const labelKategori = (s: string) => (LABEL_KATEGORI[s] ? t(LABEL_KATEGORI[s]) : s);
  const qc = useQueryClient();

  const [filterStatus, setFilterStatus] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Keamanan Perimeter");
  const [severity, setSeverity] = useState("medium");
  const [siteId, setSiteId] = useState("1");
  const [chronology, setChronology] = useState("");
  const [witnesses, setWitnesses] = useState("");
  const [uploadedUrls, setUploadedUrls] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [deviceLocation, setDeviceLocation] = useState<DeviceLocation | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const [commentText, setCommentText] = useState<Record<number, string>>({});
  const [detailId, setDetailId] = useState<number | null>(null);
  const [photoView, setPhotoView] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [downloadState, setDownloadState] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const { data } = useQuery({
    queryKey: ["incidents", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<{ incidents: IncidentRow[] }>(`/api/incidents?${params.toString()}`);
    },
  });

  const {
    data: detailData,
    isLoading: detailLoading,
    isError: detailError,
    error: detailErrorObj,
  } = useQuery({
    queryKey: ["incident", detailId],
    queryFn: () => apiFetch<{ incident: IncidentRow }>(`/api/incidents/${detailId}`),
    enabled: detailId !== null,
  });
  const listIncidentDetail =
    detailId !== null
      ? (data?.incidents || []).find((item) => item.id === detailId)
      : undefined;
  // Bila endpoint detail belum tersedia di server lama, tetap tampilkan
  // kronologi dari data daftar insiden agar tombol "Lihat Kronologi" berguna.
  const incidentDetail = detailData?.incident ?? listIncidentDetail;
  const detailFromList = !detailData?.incident && Boolean(listIncidentDetail);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const fd = new FormData();
      for (const f of Array.from(files).slice(0, 4)) {
        fd.append("photos", await kompresFoto(f), namaFotoJpg(f, "foto-insiden.jpg"));
      }
      const token = getAuthToken();
      const res = await fetch(apiUrl("/api/uploads"), {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(json.urls) || json.urls.length === 0) {
        throw new Error(json?.error || t("insiden.gagalUnggahCoba"));
      }
      setLocationError(null);
      setUploadedUrls((prev) => [...prev, ...json.urls].slice(0, 4));
    } catch (error) {
      setLocationError(error instanceof Error ? error.message : t("insiden.gagalUnggah"));
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  useEffect(() => {
    if (createOpen && !deviceLocation && !locationLoading) void captureLocation();
  }, [createOpen]);

  // Tombol back Android: tutup overlay (foto/detail/form) dulu, baru keluar
  // halaman. Ini mencegah halaman insiden "tertutup" saat user hanya ingin
  // menutup dialog yang sedang terbuka.
  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;
    const handleBackButton = (event: any) => {
      if (photoView) {
        setPhotoView(null);
        event.preventDefault();
        return;
      }
      if (detailId !== null) {
        setDetailId(null);
        event.preventDefault();
        return;
      }
      if (createOpen) {
        setCreateOpen(false);
        event.preventDefault();
        return;
      }
      navigate(MENU_HOME_PATH);
      event.preventDefault();
    };
    // Di luar APK (pratinjau browser) objek Capacitor tidak punya addListener.
    if (typeof (Capacitor as unknown as { addListener?: unknown }).addListener !== "function") return;
    // @ts-ignore — Capacitor menambahkan addListener/removeListener secara dinamis
    Capacitor.addListener("backButton", handleBackButton);
    return () => {
      // @ts-ignore
      Capacitor.removeListener("backButton", handleBackButton);
    };
  }, [photoView, detailId, createOpen, navigate]);

  const captureLocation = async () => {
    setLocationLoading(true);
    setLocationError(null);
    try {
      setDeviceLocation(await getCurrentDeviceLocation());
    } catch (error) {
      setLocationError(error instanceof Error ? error.message : t("insiden.gagalLokasi"));
    } finally {
      setLocationLoading(false);
    }
  };

  const createMutation = useMutation({
    mutationFn: () => {
      if (!deviceLocation) {
        return Promise.reject(new Error(t("insiden.lokasiWajib")));
      }
      if (uploadedUrls.length === 0) {
        return Promise.reject(
          new Error(t("insiden.fotoWajib")),
        );
      }
      return apiFetch("/api/incidents", {
        method: "POST",
        body: JSON.stringify({
          siteId: Number(siteId),
          title,
          category,
          severity,
          chronology,
          witnesses,
          lat: deviceLocation.lat,
          lng: deviceLocation.lng,
          accuracyM: deviceLocation.accuracyM,
          photos: uploadedUrls,
        }),
      });
    },
    onSuccess: () => {
      setCreateOpen(false);
      setTitle("");
      setChronology("");
      setWitnesses("");
      setUploadedUrls([]);
      setDeviceLocation(null);
      qc.invalidateQueries({ queryKey: ["incidents"] });
    },
    onError: (error) =>
      setLocationError(error instanceof Error ? error.message : t("insiden.gagalKirim")),
  });

  const statusMutation = useMutation({
    mutationFn: (vars: { id: number; status: string }) =>
      apiFetch(`/api/incidents/${vars.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: vars.status }),
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["incidents"] });
      qc.invalidateQueries({ queryKey: ["incident", vars.id] });
    },
  });

  const commentMutation = useMutation({
    mutationFn: (vars: { id: number; text: string }) =>
      apiFetch(`/api/incidents/${vars.id}/comments`, {
        method: "POST",
        body: JSON.stringify({ text: vars.text }),
      }),
    onSuccess: (_data, vars) => {
      setCommentText((prev) => ({ ...prev, [vars.id]: "" }));
      qc.invalidateQueries({ queryKey: ["incidents"] });
      qc.invalidateQueries({ queryKey: ["incident", vars.id] });
    },
  });

  const filtered = (data?.incidents || []).filter(
    (inc) => filterStatus === "all" || inc.status === filterStatus,
  );

  const canManage = Boolean(user && can("incidents.manage"));

  const exportIncidentCsv = async () => {
    setExporting(true);
    setDownloadState(null);
    try {
      const saved = await downloadCsv({
        filename: `laporan-insiden-${new Date().toISOString().slice(0, 10)}.csv`,
        headers: [
          t("insiden.csvId"),
          t("insiden.csvJudul"),
          t("insiden.csvKategori"),
          t("insiden.csvKeparahan"),
          t("insiden.csvStatus"),
          t("insiden.csvSite"),
          t("insiden.csvPelapor"),
          t("insiden.csvWaktu"),
        ],
        rows: filtered.map((i) => [
          i.id,
          i.title,
          i.category,
          i.severity,
          i.status,
          i.site_name,
          i.reporter_name,
          i.occurred_at,
        ]),
        title: t("insiden.csvJudulLaporan"),
      });
      setDownloadState({
        tone: "success",
        message: t("insiden.unduhBerhasil", {
          file: saved.filename,
          lokasi: saved.location,
          aksi: saved.shared ? t("insiden.unduhDialogDibuka") : t("insiden.unduhBukaFiles"),
        }),
      });
    } catch (error) {
      setDownloadState({
        tone: "error",
        message: t("insiden.unduhGagal", {
          galat: error instanceof Error ? error.message : t("insiden.terjadiKesalahan"),
        }),
      });
    } finally {
      setExporting(false);
    }
  };

  const incidentDetailDialog = (
    <>
    <Dialog
      open={detailId !== null}
      onOpenChange={(open) => {
        if (!open) setDetailId(null);
      }}
      title={
        incidentDetail
          ? t("insiden.kronologiNomor", { id: incidentDetail.id })
          : t("insiden.kronologiJudul")
      }
      description={
        incidentDetail
          ? `${incidentDetail.title} - ${incidentDetail.site_name}`
          : t("insiden.kronologiDesk")
      }
      maxWidthClass="max-w-2xl"
      panelClassName="lp-incident-detail-dialog border-slate-200 bg-white text-slate-900"
    >
      {!incidentDetail && detailLoading ? (
        <p className="py-6 text-center text-sm text-slate-500"><CincinMuat />{t("insiden.memuatKronologi")}</p>
      ) : incidentDetail ? (
        <div className="space-y-4 text-sm">
          {detailFromList ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs text-slate-600" role="status">
              {t("insiden.dariDaftar")}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <StatusText
              tone={
                incidentDetail.status === "selesai" || incidentDetail.status === "ditutup"
                  ? "emerald"
                  : incidentDetail.status === "diproses"
                    ? "amber"
                    : "red"
              }
            >
              {labelStatus(incidentDetail.status)}
            </StatusText>
            <StatusText
              tone={
                incidentDetail.severity === "critical" || incidentDetail.severity === "high"
                  ? "red"
                  : incidentDetail.severity === "medium"
                    ? "amber"
                    : "neutral"
              }
            >
              {labelKeparahan(incidentDetail.severity)}
            </StatusText>
            <span className="text-slate-500">
              {labelKategori(incidentDetail.category)} - {formatTimestampTz(incidentDetail.occurred_at, timezone)}
            </span>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <h3 className="mb-1 font-semibold text-slate-900">{t("insiden.kronologiKejadian")}</h3>
            <p className="whitespace-pre-wrap leading-relaxed text-slate-700">
              {incidentDetail.chronology || t("insiden.kronologiKosong")}
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <p className="text-slate-500">
              <strong className="text-slate-900">{t("insiden.pelaporLabel")}</strong>{" "}
              {incidentDetail.reporter_name}
            </p>
            <p className="text-slate-500">
              <strong className="text-slate-900">{t("insiden.saksiLabel")}</strong>{" "}
              {incidentDetail.witnesses || "-"}
            </p>
            <p className="text-slate-500">
              <strong className="text-slate-900">GPS:</strong>{" "}
              <span className="font-mono">
                {incidentDetail.lat?.toFixed(5)}, {incidentDetail.lng?.toFixed(5)}
              </span>
            </p>
            <p className="text-slate-500">
              <strong className="text-slate-900">{t("insiden.petugasTindakLanjut")}</strong>{" "}
              {incidentDetail.assignee_name || "-"}
            </p>
          </div>

          {parseJsonArray<string>(incidentDetail.photos_json).length ? (
            <div>
              <h3 className="mb-2 font-semibold text-slate-900">{t("insiden.fotoBukti")}</h3>
              <div className="flex flex-wrap gap-2">
                {parseJsonArray<string>(incidentDetail.photos_json).map((src, index) => (
                  <button
                    key={`${src}-${index}`}
                    type="button"
                    onClick={() => setPhotoView(mediaUrl(src))}
                    className="overflow-hidden rounded-lg border border-slate-200 bg-white p-0 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                    aria-label={t("insiden.perbesarFoto", { id: incidentDetail.id })}
                  >
                    <img
                      src={mediaUrl(src)}
                      alt={t("insiden.buktiInsiden", { id: incidentDetail.id })}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="h-24 w-36 object-cover"
                    />
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="border-t border-slate-200 pt-3">
            <h3 className="mb-2 flex items-center gap-1.5 font-semibold text-slate-900">
              <Clock3 className="h-4 w-4" /> {t("insiden.riwayatTindakLanjut")}
            </h3>
            {parseJsonArray<IncidentComment>(incidentDetail.comments_json).length ? (
              <div className="space-y-2">
                {parseJsonArray<IncidentComment>(incidentDetail.comments_json).map((comment, index) => (
                  <div
                    key={`${comment.at}-${index}`}
                    className="rounded-md border border-slate-200 bg-slate-50 p-2"
                  >
                    <div className="flex flex-wrap justify-between gap-1 text-xs">
                      <strong className="text-slate-900">{comment.author}</strong>
                      <span className="text-slate-500">{comment.at}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-slate-700">{comment.text}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-slate-500">{t("insiden.belumTindakLanjut")}</p>
            )}
          </div>
        </div>
      ) : detailError ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
          {t("insiden.gagalDetail")}{" "}
          {detailErrorObj instanceof Error ? detailErrorObj.message : t("insiden.kesalahanUmum")}
        </div>
      ) : (
        <p className="py-6 text-center text-sm text-slate-500">
          {t("insiden.pilihInsiden")}
        </p>
      )}
    </Dialog>

    {photoView ? (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
        role="dialog"
        aria-modal="true"
        aria-label={t("insiden.fotoBuktiInsiden")}
        onClick={() => setPhotoView(null)}
      >
        <button
          type="button"
          onClick={() => setPhotoView(null)}
          className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-white/90 text-slate-900 shadow cursor-pointer"
          aria-label={t("insiden.tutupFoto")}
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <img
          src={photoView}
          alt={t("insiden.fotoBuktiInsiden")}
          referrerPolicy="no-referrer"
          className="max-h-[88vh] max-w-full rounded-lg bg-white object-contain shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        />
      </div>
    ) : null}
    </>
  );

  const androidHeaderActions: AndroidActionItem[] = [
    {
      id: "export",
      label: exporting ? t("insiden.menyiapkan") : t("insiden.eksporCsv"),
      icon: <Download className="h-4 w-4" />,
      tone: "secondary",
      disabled: exporting,
      onClick: () => void exportIncidentCsv(),
    },
    ...(can("incidents.report")
      ? [
          {
            id: "create",
            label: t("insiden.laporInsidenPlus"),
            icon: <Plus className="h-4 w-4" />,
            tone: "primary" as const,
            onClick: () => setCreateOpen(true),
          },
        ]
      : []),
  ];

﻿  if (IS_ANDROID_BUILD) {
    const incidents = data?.incidents || [];
    const kpi = {
      dilaporkan: incidents.filter((i) => i.status === "dilaporkan").length,
      diproses: incidents.filter((i) => i.status === "diproses").length,
      selesai: incidents.filter((i) => i.status === "selesai" || i.status === "ditutup").length,
    };
    const list = incidents.filter((i) => filterStatus === "all" || i.status === filterStatus);
    const pills = [
      { id: "all", label: t("insiden.semua") },
      { id: "dilaporkan", label: t("insiden.statusDilaporkan") },
      { id: "diproses", label: t("insiden.statusDiproses") },
      { id: "selesai", label: t("insiden.statusSelesai") },
      { id: "ditutup", label: t("insiden.statusDitutup") },
    ];
    const accent = (i: { status: string }) =>
      i.status === "selesai" || i.status === "ditutup" ? "emerald" : i.status === "diproses" ? "amber" : "red";
    const statusBadge = (s: string) =>
      s === "selesai" || s === "ditutup"
        ? t("insiden.statusSelesai")
        : s === "diproses"
          ? t("insiden.statusDiproses")
          : t("insiden.statusDilaporkan");
    return (
      <div className="lp-incident-shell">
        <header className="lp-incident-topbar">
          <button type="button" className="lp-incident-back" aria-label={t("insiden.kembali")} onClick={() => navigate(MENU_HOME_PATH)}>
            <ArrowLeft aria-hidden="true" />
          </button>
          <div className="lp-incident-titlewrap">
            <h1 className="lp-incident-title">{t("insiden.judulHalaman")}</h1>
            <p className="lp-incident-subtitle">{t("insiden.subHalaman")}</p>
          </div>
        </header>

        <div className="lp-incident-actions">
          <button
            type="button"
            className="lp-incident-btn-outline"
            onClick={() => void exportIncidentCsv()}
            disabled={exporting}
          >
            <Download aria-hidden="true" /> {exporting ? t("insiden.menyiapkan") : t("insiden.eksporCsv")}
          </button>
          {can("incidents.report") ? (
            <button type="button" className="lp-incident-btn-red" onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" /> {t("insiden.laporInsidenPlus")}
            </button>
          ) : null}
        </div>

        {downloadState ? (
          <p className={`lp-download-note lp-download-note--${downloadState.tone}`} role="status">
            {downloadState.message}
          </p>
        ) : null}

        <div className="lp-incident-kpi">
          <div className="lp-incident-kpi-card is-red"><span className="lp-incident-kpi-value">{kpi.dilaporkan}</span><span className="lp-incident-kpi-label">{t("insiden.statusDilaporkan")}</span></div>
          <div className="lp-incident-kpi-card is-amber"><span className="lp-incident-kpi-value">{kpi.diproses}</span><span className="lp-incident-kpi-label">{t("insiden.statusDiproses")}</span></div>
          <div className="lp-incident-kpi-card is-emerald"><span className="lp-incident-kpi-value">{kpi.selesai}</span><span className="lp-incident-kpi-label">{t("insiden.statusSelesai")}</span></div>
        </div>

        <div className="lp-incident-pills">
          {pills.map((p) => (
            <button key={p.id} type="button" className={"lp-incident-pill" + (filterStatus === p.id ? " is-active" : "")} onClick={() => setFilterStatus(p.id)}>{p.label}</button>
          ))}
        </div>

        {list.length ? (
          <div className="lp-incident-list">
            {list.map((inc) => {
              const photos = parseJsonArray<string>(inc.photos_json);
              return (
                <div key={inc.id} className={"lp-incident-card accent-" + accent(inc)}>
                  <div className="lp-incident-card-main">
                    <div className="lp-incident-card-info">
                      <span className={"lp-incident-status status-" + accent(inc)}>{statusBadge(inc.status)}</span>
                      <h2 className="lp-incident-card-title">{inc.title}</h2>
                      <p className="lp-incident-card-meta"><MapPin aria-hidden="true" /> {inc.site_name} · {formatTimestampTz(inc.occurred_at, timezone)}</p>
                      <div className="lp-incident-card-footer"><span>{t("insiden.pelaporNama", { nama: inc.reporter_name })}</span><button type="button" className="lp-incident-kronologi" onClick={() => setDetailId(inc.id)}>{t("insiden.lihatKronologi")} &gt;</button></div>
                    </div>
                    {photos.length ? (
                      <button
                        type="button"
                        className="lp-incident-thumb-button"
                        onClick={() => setPhotoView(mediaUrl(photos[0]))}
                        aria-label={t("insiden.lihatFotoBukti", { judul: inc.title })}
                      >
                        <img src={mediaUrl(photos[0])} alt={t("insiden.bukti")} className="lp-incident-thumb" referrerPolicy="no-referrer" loading="lazy" />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="lp-incident-empty"><ShieldCheck aria-hidden="true" /><p>{t("insiden.kosongFilter")}</p></div>
        )}

        <Dialog open={createOpen} onOpenChange={setCreateOpen} title={t("insiden.laporInsiden")} description={t("insiden.fotoMaks")}>
          <div className="space-y-3 text-sm">
            <div><label className="mb-1 block font-medium">{t("insiden.judul")}</label><Input placeholder={t("insiden.contohJudul")} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
            <div className="grid grid-cols-3 gap-2">
              <div><label className="mb-1 block font-medium">{t("insiden.site")}</label><Select value={siteId} onChange={(e) => setSiteId(e.target.value)}>{sites.map((s) => (<option key={s.id} value={s.id}>{s.name}</option>))}</Select></div>
              <div><label className="mb-1 block font-medium">{t("insiden.kategori")}</label><Select value={category} onChange={(e) => setCategory(e.target.value)}><option value="Keamanan Perimeter">{t("insiden.katPerimeter")}</option><option value="Akses Tidak Sah">{t("insiden.katAkses")}</option><option value="Kerusakan Fasilitas">{t("insiden.katKerusakan")}</option><option value="Keselamatan K3 / Kebakaran">{t("insiden.katK3")}</option></Select></div>
              <div><label className="mb-1 block font-medium">{t("insiden.tingkat")}</label><Select value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="low">{t("insiden.sevLow")}</option><option value="medium">{t("insiden.sevMedium")}</option><option value="high">{t("insiden.sevHigh")}</option><option value="critical">{t("insiden.sevCritical")}</option></Select></div>
            </div>
            <div><label className="mb-1 block font-medium">{t("insiden.kronologi")}</label><Textarea placeholder={t("insiden.ceritakan")} value={chronology} onChange={(e) => setChronology(e.target.value)} /></div>
            <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
              <div className="flex items-center justify-between gap-2"><span className="font-medium">{t("insiden.titikGps")}</span><Button type="button" variant="outline" size="sm" onClick={() => void captureLocation()} disabled={locationLoading}><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /><span>{locationLoading ? t("insiden.mencari") : t("insiden.ambil")}</span></Button></div>
              {deviceLocation ? <p className="mt-2 font-mono text-sm text-[var(--lp-ink-soft)]"><MapPin className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />{formatDeviceLocation(deviceLocation)}</p> : <p className="mt-2 text-[var(--lp-ink-soft)]">{t("insiden.belumGps")}</p>}
              {locationError ? <p className="mt-2 text-sm text-[var(--lp-alert-ink)]" role="alert">{locationError}</p> : null}</div>
            <div><label className="mb-1 block font-medium">{t("insiden.saksi")}</label><Input placeholder={t("insiden.saksi")} value={witnesses} onChange={(e) => setWitnesses(e.target.value)} /></div>
            <div><label className="mb-1 block font-medium">{t("insiden.fotoLapangan")} <span className="text-[var(--lp-alert-ink)]">{t("insiden.wajib")}</span></label><label className="inline-flex items-center gap-2 rounded-lg border border-dashed border-[var(--lp-line)] px-4 py-2.5 cursor-pointer hover:bg-[var(--lp-line-soft)]"><Upload className="h-4 w-4 text-[var(--lp-safe-ink)]" /><span>{uploading ? t("insiden.mengunggah") : t("insiden.pilihFoto")}</span><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handlePhotoUpload} className="hidden" /></label>
              {uploadedUrls.length > 0 ? <div className="mt-2 flex flex-wrap gap-2">{uploadedUrls.map((u, i) => (<img key={i} src={mediaUrl(u)} alt={t("insiden.previewBukti")} className="h-14 w-20 rounded border border-[var(--lp-line)] object-cover" />))}</div> : null}</div>
            <div className="flex justify-end gap-2 pt-2"><Button variant="outline" size="sm" onClick={() => setCreateOpen(false)}>{t("insiden.batal")}</Button><Button size="sm" onClick={() => createMutation.mutate()} disabled={!title || !chronology || !deviceLocation || uploadedUrls.length === 0 || uploading || createMutation.isPending}>{t("insiden.kirimLaporan")}</Button></div>
          </div>
        </Dialog>

        {incidentDetailDialog}

        <p className="lp-tactical-footer">Cakra Guard™</p>
      </div>
    );
  }


  return (
    <div className="space-y-6">
      {IS_ANDROID_BUILD ? (
        <AndroidPageHeader
          title={t("insiden.judulHalaman")}
          description={t("insiden.subHalaman")}
          actions={<AndroidActions actions={androidHeaderActions} />}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-[var(--lp-ink)]">
              {t("insiden.judulWeb")}
            </h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              {t("insiden.subWeb")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void exportIncidentCsv()}
              disabled={exporting}
            >
              <Download className="h-4 w-4" />
              <span>{exporting ? t("insiden.menyiapkan") : t("insiden.eksporCsv")}</span>
            </Button>
            {can("incidents.report") && (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" />
                <span>{t("insiden.laporkanInsiden")}</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {downloadState ? (
        <p className={`lp-download-note lp-download-note--${downloadState.tone}`} role="status">
          {downloadState.message}
        </p>
      ) : null}

      {IS_ANDROID_BUILD ? (
        <AndroidToggleRow
          label={t("insiden.filterStatus")}
          options={[
            { id: "all", label: t("insiden.semua"), active: filterStatus === "all" },
            { id: "dilaporkan", label: t("insiden.statusDilaporkan"), active: filterStatus === "dilaporkan" },
            { id: "diproses", label: t("insiden.statusDiproses"), active: filterStatus === "diproses" },
            { id: "selesai", label: t("insiden.statusSelesai"), active: filterStatus === "selesai" },
            { id: "ditutup", label: t("insiden.statusDitutup"), active: filterStatus === "ditutup" },
          ]}
          onToggle={setFilterStatus}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-1 w-fit">
          {[
            { id: "all", label: t("insiden.semua") },
            { id: "dilaporkan", label: t("insiden.statusDilaporkan") },
            { id: "diproses", label: t("insiden.statusDiproses") },
            { id: "selesai", label: t("insiden.statusSelesai") },
            { id: "ditutup", label: t("insiden.statusDitutup") },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterStatus(tab.id)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium cursor-pointer transition-colors ${
                filterStatus === tab.id
                  ? "bg-[var(--lp-navy)] text-[var(--lp-surface)]"
                  : "text-[var(--lp-ink-soft)] hover:text-[var(--lp-ink)]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {IS_ANDROID_BUILD ? (
        <AndroidCompactCard
          title={t("insiden.daftarInsiden")}
          description={t("insiden.detailKronologiFoto")}
        >
          {filtered.length ? (
            <AndroidCompactList label={t("insiden.daftarInsiden")}>
              {filtered.map((inc) => {
                const photos = JSON.parse(inc.photos_json || "[]") as string[];
                const comments = JSON.parse(inc.comments_json || "[]") as Array<{
                  author: string;
                  text: string;
                  at: string;
                }>;
                const severityTone = (
                  inc.severity === "critical" || inc.severity === "high"
                    ? "red"
                    : inc.severity === "medium"
                      ? "amber"
                      : "neutral"
                ) as "red" | "amber" | "neutral";
                const statusTone = (
                  inc.status === "selesai" || inc.status === "ditutup"
                    ? "emerald"
                    : inc.status === "diproses"
                      ? "amber"
                      : "red"
                ) as "emerald" | "amber" | "red";
                return (
                  <AndroidCompactItem
                    key={inc.id}
                    title={inc.title}
                    meta={
                      <>
                        #{inc.id} · {labelKategori(inc.category)} · {inc.site_name} ·{" "}
                        <StatusText tone={severityTone}>{labelKeparahan(inc.severity)}</StatusText>
                      </>
                    }
                    summary={t("insiden.pelaporRingkas", { nama: inc.reporter_name, waktu: formatTimestampTz(inc.occurred_at, timezone) })}
                    status={<StatusText tone={statusTone}>{labelStatus(inc.status)}</StatusText>}
                  >
                    {canManage ? (
                      <div>
                        <label className="mb-1 block font-medium">{t("insiden.ubahStatus")}</label>
                        <Select
                          aria-label={t("insiden.ubahStatusInsiden")}
                          className="h-10 w-full text-sm"
                          value={inc.status}
                          onChange={(e) =>
                            statusMutation.mutate({ id: inc.id, status: e.target.value })
                          }
                        >
                          <option value="dilaporkan">{t("insiden.statusDilaporkan")}</option>
                          <option value="diproses">{t("insiden.statusDiproses")}</option>
                          <option value="selesai">{t("insiden.statusSelesai")}</option>
                          <option value="ditutup">{t("insiden.statusDitutup")}</option>
                        </Select>
                      </div>
                    ) : null}
                    <p>{inc.chronology}</p>
                    <p>
                      Saksi: {inc.witnesses || "-"} · GPS: {inc.lat?.toFixed(5)},{" "}
                      {inc.lng?.toFixed(5)}
                    </p>
                    {photos.length ? (
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {photos.map((src, idx) => (
                          <img
                            key={idx}
                            src={mediaUrl(src)}
                            alt={t("insiden.buktiFotoInsiden", { id: inc.id })}
                            referrerPolicy="no-referrer"
                            className="h-16 w-24 shrink-0 rounded-[var(--lp-radius-control)] border border-[var(--lp-line)] object-cover"
                          />
                        ))}
                      </div>
                    ) : null}
                    {comments.length ? (
                      <div className="space-y-1">
                        {comments.map((c, idx) => (
                          <p key={idx}>
                            <strong className="text-[var(--lp-ink)]">{c.author}:</strong> {c.text} ·{" "}
                            {c.at}
                          </p>
                        ))}
                      </div>
                    ) : null}
                    {can("incidents.report") ? (
                      <div className="space-y-2">
                        <Input
                          className="h-10 text-sm"
                          placeholder={t("insiden.tulisCatatan")}
                          value={commentText[inc.id] || ""}
                          onChange={(e) =>
                            setCommentText((prev) => ({ ...prev, [inc.id]: e.target.value }))
                          }
                        />
                        <AndroidActions
                          actions={[
                            {
                              id: `comment-${inc.id}`,
                              label: t("insiden.kirim"),
                              icon: <MessageSquarePlus className="h-4 w-4" />,
                              tone: "secondary",
                              fullWidth: true,
                              disabled: !commentText[inc.id]?.trim(),
                              onClick: () =>
                                commentMutation.mutate({
                                  id: inc.id,
                                  text: commentText[inc.id],
                                }),
                            },
                          ]}
                        />
                      </div>
                    ) : null}
                  </AndroidCompactItem>
                );
              })}
            </AndroidCompactList>
          ) : (
            <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("insiden.belumAda")}</p>
          )}
        </AndroidCompactCard>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {filtered.map((inc) => {
            const photos = parseJsonArray<string>(inc.photos_json);
            const comments = parseJsonArray<IncidentComment>(inc.comments_json);
            return (
              <Card key={inc.id}>
                <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--lp-ink-soft)]">
                      <span className="font-mono">#{inc.id}</span>
                      <span>·</span>
                      <span>{labelKategori(inc.category)}</span>
                      <span>·</span>
                      <StatusText
                        tone={
                          inc.severity === "critical" || inc.severity === "high"
                            ? "red"
                            : inc.severity === "medium"
                              ? "amber"
                              : "neutral"
                        }
                      >
                        {t("insiden.keparahanNilai", { nilai: labelKeparahan(inc.severity).toUpperCase() })}
                      </StatusText>
                      <span>·</span>
                      <span>{inc.site_name}</span>
                    </div>
                    <CardTitle className="mt-1 text-base">{inc.title}</CardTitle>
                    <CardDescription className="mt-0.5">
                      {t("insiden.pelaporNama", { nama: inc.reporter_name })} ·{" "}
                      {formatTimestampTz(inc.occurred_at, timezone)}
                    </CardDescription>
                  </div>

                  <div className="flex items-center gap-2">
                    <StatusText
                      tone={
                        inc.status === "selesai" || inc.status === "ditutup"
                          ? "emerald"
                          : inc.status === "diproses"
                            ? "amber"
                            : "red"
                      }
                    >
                      {t("insiden.statusNilai", { nilai: labelStatus(inc.status).toUpperCase() })}
                    </StatusText>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9 px-2 text-sm"
                      onClick={() => setDetailId(inc.id)}
                    >
                      {t("insiden.lihatKronologi")}
                    </Button>
                    {canManage && (
                      <Select
                        aria-label={t("insiden.ubahStatusInsiden")}
                        className="h-10 w-36 text-sm"
                        value={inc.status}
                        onChange={(e) =>
                          statusMutation.mutate({ id: inc.id, status: e.target.value })
                        }
                      >
                        <option value="dilaporkan">{t("insiden.statusDilaporkan")}</option>
                        <option value="diproses">{t("insiden.statusDiproses")}</option>
                        <option value="selesai">{t("insiden.statusSelesai")}</option>
                        <option value="ditutup">{t("insiden.statusDitutup")}</option>
                      </Select>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 text-sm">
                  <p className="leading-relaxed text-[var(--lp-navy)]">
                    {inc.chronology}
                  </p>
                  <p className="text-[var(--lp-ink-soft)]">
                    <strong>{t("insiden.saksiLabel")}</strong> {inc.witnesses || "-"} ·{" "}
                    <span className="font-mono">
                      {inc.lat?.toFixed(5)}, {inc.lng?.toFixed(5)}
                    </span>
                  </p>

                  {photos.length > 0 && (
                    <div className="flex flex-wrap gap-3">
                      {photos.map((src, idx) => (
                        <img
                          key={idx}
                          src={mediaUrl(src)}
                          alt={t("insiden.buktiFotoInsiden", { id: inc.id })}
                          referrerPolicy="no-referrer"
                          className="h-28 w-40 rounded-lg border border-[var(--lp-line)] object-cover"
                        />
                      ))}
                    </div>
                  )}

                  <div className="border-t border-[var(--lp-line)] pt-3 space-y-2">
                    {comments.map((c, idx) => (
                      <div key={idx} className="text-sm text-[var(--lp-ink-soft)]">
                        <strong className="text-[var(--lp-ink)]">
                          {c.author}:
                        </strong>{" "}
                        {c.text}{" "}
                        <span className="font-mono text-sm text-[var(--lp-ink-soft)]">({c.at})</span>
                      </div>
                    ))}
                    {can("incidents.report") && (
                      <div className="flex gap-2 pt-1">
                        <Input
                          className="h-10 text-sm"
                          placeholder={t("insiden.tambahCatatan")}
                          value={commentText[inc.id] || ""}
                          onChange={(e) =>
                            setCommentText((prev) => ({ ...prev, [inc.id]: e.target.value }))
                          }
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-10 text-sm"
                          onClick={() =>
                            commentText[inc.id]?.trim() &&
                            commentMutation.mutate({
                              id: inc.id,
                              text: commentText[inc.id],
                            })
                          }
                        >
                          <MessageSquarePlus className="h-3.5 w-3.5" />
                          <span>{t("insiden.kirim")}</span>
                        </Button>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {incidentDetailDialog}

      {/* Create Incident Modal */}
      <Dialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title={IS_ANDROID_BUILD ? t("insiden.laporInsiden") : t("insiden.buatLaporanBaru")}
        description={
          IS_ANDROID_BUILD
            ? t("insiden.fotoMaks")
            : t("insiden.lampirkanFotoDesk")
        }
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? t("insiden.judul") : t("insiden.judulInsiden")}
            </label>
            <Input
              placeholder={
                IS_ANDROID_BUILD ? t("insiden.contohJudul") : t("insiden.contohJudulWeb")
              }
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-medium">{t("insiden.site")}</label>
              <Select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium">{t("insiden.kategori")}</label>
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="Keamanan Perimeter">{t("insiden.katPerimeter")}</option>
                <option value="Akses Tidak Sah">{t("insiden.katAkses")}</option>
                <option value="Kerusakan Fasilitas">{t("insiden.katKerusakan")}</option>
                <option value="Keselamatan K3 / Kebakaran">{t("insiden.katK3")}</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {IS_ANDROID_BUILD ? t("insiden.tingkat") : t("insiden.tingkatKeparahan")}
              </label>
              <Select value={severity} onChange={(e) => setSeverity(e.target.value)}>
                <option value="low">{t("insiden.sevLow")}</option>
                <option value="medium">{t("insiden.sevMedium")}</option>
                <option value="high">{t("insiden.sevHigh")}</option>
                <option value="critical">{t("insiden.sevCritical")}</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? t("insiden.kronologi") : t("insiden.kronologiKejadian")}
            </label>
            <Textarea
              placeholder={
                IS_ANDROID_BUILD
                  ? t("insiden.ceritakan")
                  : t("insiden.jelaskanUrutan")
              }
              value={chronology}
              onChange={(e) => setChronology(e.target.value)}
            />
          </div>
          <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                {IS_ANDROID_BUILD ? t("insiden.titikGps") : t("insiden.titikKejadian")}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void captureLocation()}
                disabled={locationLoading}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {locationLoading
                    ? t("insiden.mencari")
                    : IS_ANDROID_BUILD
                      ? t("insiden.ambil")
                      : t("insiden.ambilLokasi")}
                </span>
              </Button>
            </div>
            {deviceLocation ? (
              <p className="mt-2 font-mono text-sm text-[var(--lp-ink-soft)]">
                <MapPin className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                {formatDeviceLocation(deviceLocation)}
              </p>
            ) : (
              <p className="mt-2 text-[var(--lp-ink-soft)]">
                {IS_ANDROID_BUILD ? t("insiden.belumGps") : t("insiden.lokasiBelum")}
              </p>
            )}
            {locationError && (
              <p className="mt-2 text-sm text-[var(--lp-alert-ink)]" role="alert">
                {locationError}
              </p>
            )}
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? t("insiden.saksi") : t("insiden.saksiDiLokasi")}
            </label>
            <Input
              placeholder={IS_ANDROID_BUILD ? t("insiden.saksi") : t("insiden.namaSaksi")}
              value={witnesses}
              onChange={(e) => setWitnesses(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? t("insiden.fotoLapangan") : t("insiden.unggahMultiFoto")}{" "}<span className="text-[var(--lp-alert-ink)]">{t("insiden.wajib")}</span>
            </label>
            <label className="inline-flex items-center gap-2 rounded-lg border border-dashed border-[var(--lp-line)] px-4 py-2.5 cursor-pointer hover:bg-[var(--lp-line-soft)]">
              <Upload className="h-4 w-4 text-[var(--lp-safe-ink)]" />
              <span>{uploading ? t("insiden.mengunggah") : t("insiden.pilihFoto")}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                onChange={handlePhotoUpload}
                className="hidden"
              />
            </label>
            {uploadedUrls.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {uploadedUrls.map((u, i) => (
                  <img
                    key={i}
                    src={mediaUrl(u)}
                    alt={t("insiden.previewBukti")}
                    className="h-14 w-20 rounded border border-[var(--lp-line)] object-cover"
                  />
                ))}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              {t("insiden.batal")}
            </Button>
            <Button
              size="sm"
              onClick={() => createMutation.mutate()}
              disabled={!title || !chronology || !deviceLocation || uploadedUrls.length === 0 || uploading || createMutation.isPending}
            >
              {t("insiden.kirimLaporan")}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
