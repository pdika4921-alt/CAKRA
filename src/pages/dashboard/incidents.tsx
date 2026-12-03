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
import { apiUrl, mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";import {
  formatDeviceLocation,
  getCurrentDeviceLocation,
  type DeviceLocation,
} from "@/lib/device-location";
import { downloadCsv } from "@/lib/file-export";
import { formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { Capacitor } from "@capacitor/core";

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
  const { user, sites, selectedCompanyId, selectedSiteId, timezone } = useAuth();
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
      Array.from(files)
        .slice(0, 4)
        .forEach((f) => fd.append("photos", f));
      const token = getAuthToken();
      const res = await fetch(apiUrl("/api/uploads"), {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const json = await res.json();
      if (Array.isArray(json.urls)) {
        setUploadedUrls((prev) => [...prev, ...json.urls]);
      }
    } finally {
      setUploading(false);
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
      navigate("/dashboard");
      event.preventDefault();
    };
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
      setLocationError(error instanceof Error ? error.message : "Gagal membaca lokasi perangkat.");
    } finally {
      setLocationLoading(false);
    }
  };

  const createMutation = useMutation({
    mutationFn: () => {
      if (!deviceLocation) {
        return Promise.reject(new Error("Lokasi perangkat wajib diisi."));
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
      setLocationError(error instanceof Error ? error.message : "Gagal mengirim laporan."),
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

  const canManage = user && ["super_admin", "company_admin", "supervisor"].includes(user.role);

  const exportIncidentCsv = async () => {
    setExporting(true);
    setDownloadState(null);
    try {
      const saved = await downloadCsv({
        filename: `laporan-insiden-${new Date().toISOString().slice(0, 10)}.csv`,
        headers: ["ID", "Judul", "Kategori", "Keparahan", "Status", "Site", "Pelapor", "Waktu"],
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
        title: "Laporan Insiden",
      });
      setDownloadState({
        tone: "success",
        message: `${saved.filename} berhasil dibuat (${saved.location}). ${
          saved.shared ? "Dialog buka/simpan sudah dibuka." : "Buka lewat aplikasi Files/Excel."
        }`,
      });
    } catch (error) {
      setDownloadState({
        tone: "error",
        message: `Gagal mengunduh laporan insiden: ${
          error instanceof Error ? error.message : "terjadi kesalahan"
        }`,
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
          ? `Kronologi Insiden #${incidentDetail.id}`
          : "Kronologi & Tindak Lanjut Insiden"
      }
      description={
        incidentDetail
          ? `${incidentDetail.title} - ${incidentDetail.site_name}`
          : "Detail kejadian dan riwayat tindak lanjut."
      }
      maxWidthClass="max-w-2xl"
      panelClassName="lp-incident-detail-dialog border-slate-200 bg-white text-slate-900"
    >
      {!incidentDetail && detailLoading ? (
        <p className="py-6 text-center text-sm text-slate-500">Memuat kronologi...</p>
      ) : incidentDetail ? (
        <div className="space-y-4 text-sm">
          {detailFromList ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs text-slate-600" role="status">
              Menampilkan kronologi dari daftar insiden. Detail penuh aktif setelah backend
              terbaru dijalankan ulang di server.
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
              {androidLabel(incidentDetail.status)}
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
              {androidLabel(incidentDetail.severity)}
            </StatusText>
            <span className="text-slate-500">
              {incidentDetail.category} - {formatTimestampTz(incidentDetail.occurred_at, timezone)}
            </span>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <h3 className="mb-1 font-semibold text-slate-900">Kronologi Kejadian</h3>
            <p className="whitespace-pre-wrap leading-relaxed text-slate-700">
              {incidentDetail.chronology || "Kronologi belum diisi."}
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <p className="text-slate-500">
              <strong className="text-slate-900">Pelapor:</strong>{" "}
              {incidentDetail.reporter_name}
            </p>
            <p className="text-slate-500">
              <strong className="text-slate-900">Saksi:</strong>{" "}
              {incidentDetail.witnesses || "-"}
            </p>
            <p className="text-slate-500">
              <strong className="text-slate-900">GPS:</strong>{" "}
              <span className="font-mono">
                {incidentDetail.lat?.toFixed(5)}, {incidentDetail.lng?.toFixed(5)}
              </span>
            </p>
            <p className="text-slate-500">
              <strong className="text-slate-900">Petugas tindak lanjut:</strong>{" "}
              {incidentDetail.assignee_name || "-"}
            </p>
          </div>

          {parseJsonArray<string>(incidentDetail.photos_json).length ? (
            <div>
              <h3 className="mb-2 font-semibold text-slate-900">Foto Bukti</h3>
              <div className="flex flex-wrap gap-2">
                {parseJsonArray<string>(incidentDetail.photos_json).map((src, index) => (
                  <button
                    key={`${src}-${index}`}
                    type="button"
                    onClick={() => setPhotoView(mediaUrl(src))}
                    className="overflow-hidden rounded-lg border border-slate-200 bg-white p-0 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                    aria-label={`Perbesar foto bukti insiden ${incidentDetail.id}`}
                  >
                    <img
                      src={mediaUrl(src)}
                      alt={`Bukti insiden ${incidentDetail.id}`}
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
              <Clock3 className="h-4 w-4" /> Riwayat Tindak Lanjut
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
              <p className="text-slate-500">Belum ada tindak lanjut.</p>
            )}
            {user?.role !== "client" ? (
              <div className="mt-3 flex gap-2">
                <Input
                  className="h-10 text-sm"
                  placeholder="Tambahkan tindak lanjut..."
                  value={commentText[incidentDetail.id] || ""}
                  onChange={(e) =>
                    setCommentText((prev) => ({
                      ...prev,
                      [incidentDetail.id]: e.target.value,
                    }))
                  }
                />
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-10 text-sm"
                  disabled={!commentText[incidentDetail.id]?.trim() || commentMutation.isPending}
                  onClick={() =>
                    commentText[incidentDetail.id]?.trim() &&
                    commentMutation.mutate({
                      id: incidentDetail.id,
                      text: commentText[incidentDetail.id],
                    })
                  }
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  <span>Kirim</span>
                </Button>
              </div>
            ) : null}
          </div>

          {/* Tindak Lanjut & Penyelesaian Laporan */}
          {user?.role !== "client" ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <h3 className="mb-2 flex items-center gap-1.5 font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4" /> Tindak Lanjut &amp; Penyelesaian
              </h3>
              {incidentDetail.status === "selesai" || incidentDetail.status === "ditutup" ? (
                <p className="text-sm text-emerald-700">
                  Laporan insiden ini sudah {androidLabel(incidentDetail.status).toLowerCase()}.
                  {incidentDetail.assignee_name ? ` Ditangani oleh ${incidentDetail.assignee_name}.` : ""}
                </p>
              ) : canManage ? (
                <>
                  <p className="mb-2 text-xs text-slate-600">
                    Pilih status untuk memperbarui tindak lanjut laporan insiden.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-9"
                      disabled={statusMutation.isPending || incidentDetail.status === "diproses"}
                      onClick={() => statusMutation.mutate({ id: incidentDetail.id, status: "diproses" })}
                    >
                      Proses
                    </Button>
                    <Button
                      size="sm"
                      className="h-9 bg-emerald-600 text-white hover:bg-emerald-700"
                      disabled={statusMutation.isPending}
                      onClick={() => statusMutation.mutate({ id: incidentDetail.id, status: "selesai" })}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" /> Tandai Selesai
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-9"
                      disabled={statusMutation.isPending}
                      onClick={() => statusMutation.mutate({ id: incidentDetail.id, status: "ditutup" })}
                    >
                      Tutup Laporan
                    </Button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-600">
                  Hanya supervisor / admin yang dapat mengubah status laporan. Anda dapat
                  menambahkan catatan tindak lanjut di atas.
                </p>
              )}
            </div>
          ) : null}
        </div>
      ) : detailError ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
          Gagal memuat detail insiden.{" "}
          {detailErrorObj instanceof Error ? detailErrorObj.message : "Terjadi kesalahan."}
        </div>
      ) : (
        <p className="py-6 text-center text-sm text-slate-500">
          Pilih insiden untuk melihat kronologi.
        </p>
      )}
    </Dialog>

    {photoView ? (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Foto bukti insiden"
        onClick={() => setPhotoView(null)}
      >
        <button
          type="button"
          onClick={() => setPhotoView(null)}
          className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-white/90 text-slate-900 shadow cursor-pointer"
          aria-label="Tutup foto"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <img
          src={photoView}
          alt="Foto bukti insiden"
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
      label: exporting ? "Menyiapkan..." : "Ekspor CSV",
      icon: <Download className="h-4 w-4" />,
      tone: "secondary",
      disabled: exporting,
      onClick: () => void exportIncidentCsv(),
    },
    ...(user?.role !== "client"
      ? [
          {
            id: "create",
            label: "+ Lapor Insiden",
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
      { id: "all", label: "Semua" },
      { id: "dilaporkan", label: "Dilaporkan" },
      { id: "diproses", label: "Diproses" },
      { id: "selesai", label: "Selesai" },
      { id: "ditutup", label: "Ditutup" },
    ];
    const accent = (i: { status: string }) =>
      i.status === "selesai" || i.status === "ditutup" ? "emerald" : i.status === "diproses" ? "amber" : "red";
    const statusBadge = (s: string) =>
      s === "selesai" || s === "ditutup" ? "Selesai" : s === "diproses" ? "Diproses" : "Dilaporkan";
    return (
      <div className="lp-incident-shell">
        <header className="lp-incident-topbar">
          <button type="button" className="lp-incident-back" aria-label="Kembali" onClick={() => navigate("/dashboard")}>
            <ArrowLeft aria-hidden="true" />
          </button>
          <div className="lp-incident-titlewrap">
            <h1 className="lp-incident-title">Laporan & Tindak Lanjut Insiden</h1>
            <p className="lp-incident-subtitle">Monitoring kejadian lapangan real-time</p>
          </div>
        </header>

        <div className="lp-incident-actions">
          <button
            type="button"
            className="lp-incident-btn-outline"
            onClick={() => void exportIncidentCsv()}
            disabled={exporting}
          >
            <Download aria-hidden="true" /> {exporting ? "Menyiapkan..." : "Ekspor CSV"}
          </button>
          {user?.role !== "client" ? (
            <button type="button" className="lp-incident-btn-red" onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" /> + Lapor Insiden
            </button>
          ) : null}
        </div>

        {downloadState ? (
          <p className={`lp-download-note lp-download-note--${downloadState.tone}`} role="status">
            {downloadState.message}
          </p>
        ) : null}

        <div className="lp-incident-kpi">
          <div className="lp-incident-kpi-card is-red"><span className="lp-incident-kpi-value">{kpi.dilaporkan}</span><span className="lp-incident-kpi-label">Dilaporkan</span></div>
          <div className="lp-incident-kpi-card is-amber"><span className="lp-incident-kpi-value">{kpi.diproses}</span><span className="lp-incident-kpi-label">Diproses</span></div>
          <div className="lp-incident-kpi-card is-emerald"><span className="lp-incident-kpi-value">{kpi.selesai}</span><span className="lp-incident-kpi-label">Selesai</span></div>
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
                      <div className="lp-incident-card-footer"><span>Pelapor: {inc.reporter_name}</span><button type="button" className="lp-incident-kronologi" onClick={() => setDetailId(inc.id)}>Lihat Kronologi &gt;</button></div>
                    </div>
                    {photos.length ? (
                      <button
                        type="button"
                        className="lp-incident-thumb-button"
                        onClick={() => setPhotoView(mediaUrl(photos[0]))}
                        aria-label={`Lihat foto bukti ${inc.title}`}
                      >
                        <img src={mediaUrl(photos[0])} alt="Bukti" className="lp-incident-thumb" referrerPolicy="no-referrer" loading="lazy" />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="lp-incident-empty"><ShieldCheck aria-hidden="true" /><p>Tidak ada insiden pada filter ini.</p></div>
        )}

        <Dialog open={createOpen} onOpenChange={setCreateOpen} title="Lapor Insiden" description="Foto bukti, maks 5MB.">
          <div className="space-y-3 text-sm">
            <div><label className="mb-1 block font-medium">Judul</label><Input placeholder="Contoh: pintu terbuka" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
            <div className="grid grid-cols-3 gap-2">
              <div><label className="mb-1 block font-medium">Site</label><Select value={siteId} onChange={(e) => setSiteId(e.target.value)}>{sites.map((s) => (<option key={s.id} value={s.id}>{s.name}</option>))}</Select></div>
              <div><label className="mb-1 block font-medium">Kategori</label><Select value={category} onChange={(e) => setCategory(e.target.value)}><option value="Keamanan Perimeter">Keamanan Perimeter</option><option value="Akses Tidak Sah">Akses Tidak Sah</option><option value="Kerusakan Fasilitas">Kerusakan Fasilitas</option><option value="Keselamatan K3 / Kebakaran">Keselamatan K3 / Kebakaran</option></Select></div>
              <div><label className="mb-1 block font-medium">Tingkat</label><Select value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></Select></div>
            </div>
            <div><label className="mb-1 block font-medium">Kronologi</label><Textarea placeholder="Ceritakan kejadian..." value={chronology} onChange={(e) => setChronology(e.target.value)} /></div>
            <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
              <div className="flex items-center justify-between gap-2"><span className="font-medium">Titik GPS</span><Button type="button" variant="outline" size="sm" onClick={() => void captureLocation()} disabled={locationLoading}><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /><span>{locationLoading ? "Mencari..." : "Ambil"}</span></Button></div>
              {deviceLocation ? <p className="mt-2 font-mono text-sm text-[var(--lp-ink-soft)]"><MapPin className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />{formatDeviceLocation(deviceLocation)}</p> : <p className="mt-2 text-[var(--lp-ink-soft)]">Belum ada GPS.</p>}
              {locationError ? <p className="mt-2 text-sm text-[var(--lp-alert-ink)]" role="alert">{locationError}</p> : null}</div>
            <div><label className="mb-1 block font-medium">Saksi</label><Input placeholder="Saksi" value={witnesses} onChange={(e) => setWitnesses(e.target.value)} /></div>
            <div><label className="mb-1 block font-medium">Foto bukti</label><label className="inline-flex items-center gap-2 rounded-lg border border-dashed border-[var(--lp-line)] px-4 py-2.5 cursor-pointer hover:bg-[var(--lp-line-soft)]"><Upload className="h-4 w-4 text-[var(--lp-safe-ink)]" /><span>{uploading ? "Mengunggah..." : "Pilih Foto (maks. 4 berkas)"}</span><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handlePhotoUpload} className="hidden" /></label>
              {uploadedUrls.length > 0 ? <div className="mt-2 flex flex-wrap gap-2">{uploadedUrls.map((u, i) => (<img key={i} src={mediaUrl(u)} alt="Preview bukti" className="h-14 w-20 rounded border border-[var(--lp-line)] object-cover" />))}</div> : null}</div>
            <div className="flex justify-end gap-2 pt-2"><Button variant="outline" size="sm" onClick={() => setCreateOpen(false)}>Batal</Button><Button size="sm" onClick={() => createMutation.mutate()} disabled={!title || !chronology || !deviceLocation || createMutation.isPending}>Kirim Laporan</Button></div>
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
          title="Laporan & Tindak Lanjut Insiden"
          description="Monitoring kejadian lapangan real-time"
          actions={<AndroidActions actions={androidHeaderActions} />}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-[var(--lp-ink)]">
              Pelaporan Insiden & Berita Acara Lapangan
            </h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              Dokumentasi multi-foto, kronologi waktu nyata, eskalasi supervisor, dan ekspor arsip.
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
              <span>{exporting ? "Menyiapkan..." : "Ekspor CSV"}</span>
            </Button>
            {user?.role !== "client" && (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" />
                <span>Laporkan Insiden</span>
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
          label="Filter status insiden"
          options={[
            { id: "all", label: "Semua", active: filterStatus === "all" },
            { id: "dilaporkan", label: "Dilaporkan", active: filterStatus === "dilaporkan" },
            { id: "diproses", label: "Diproses", active: filterStatus === "diproses" },
            { id: "selesai", label: "Selesai", active: filterStatus === "selesai" },
            { id: "ditutup", label: "Ditutup", active: filterStatus === "ditutup" },
          ]}
          onToggle={setFilterStatus}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-1 w-fit">
          {[
            { id: "all", label: "Semua" },
            { id: "dilaporkan", label: "Dilaporkan" },
            { id: "diproses", label: "Diproses" },
            { id: "selesai", label: "Selesai" },
            { id: "ditutup", label: "Ditutup" },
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
          title="Daftar insiden"
          description="Detail: kronologi & foto."
        >
          {filtered.length ? (
            <AndroidCompactList label="Daftar insiden">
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
                        #{inc.id} · {inc.category} · {inc.site_name} ·{" "}
                        <StatusText tone={severityTone}>{androidLabel(inc.severity)}</StatusText>
                      </>
                    }
                    summary={`Pelapor ${inc.reporter_name} · ${formatTimestampTz(inc.occurred_at, timezone)}`}
                    status={<StatusText tone={statusTone}>{androidLabel(inc.status)}</StatusText>}
                  >
                    {canManage ? (
                      <div>
                        <label className="mb-1 block font-medium">Ubah status</label>
                        <Select
                          aria-label="Ubah status insiden"
                          className="h-10 w-full text-sm"
                          value={inc.status}
                          onChange={(e) =>
                            statusMutation.mutate({ id: inc.id, status: e.target.value })
                          }
                        >
                          <option value="dilaporkan">Dilaporkan</option>
                          <option value="diproses">Diproses</option>
                          <option value="selesai">Selesai</option>
                          <option value="ditutup">Ditutup</option>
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
                            alt={`Bukti foto insiden ${inc.id}`}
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
                    {user?.role !== "client" ? (
                      <div className="space-y-2">
                        <Input
                          className="h-10 text-sm"
                          placeholder="Tulis catatan..."
                          value={commentText[inc.id] || ""}
                          onChange={(e) =>
                            setCommentText((prev) => ({ ...prev, [inc.id]: e.target.value }))
                          }
                        />
                        <AndroidActions
                          actions={[
                            {
                              id: `comment-${inc.id}`,
                              label: "Kirim",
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
            <p className="py-2 text-sm text-[var(--lp-ink-soft)]">Belum ada insiden.</p>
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
                      <span>{inc.category}</span>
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
                        Keparahan {inc.severity.toUpperCase()}
                      </StatusText>
                      <span>·</span>
                      <span>{inc.site_name}</span>
                    </div>
                    <CardTitle className="mt-1 text-base">{inc.title}</CardTitle>
                    <CardDescription className="mt-0.5">
                      Pelapor: {inc.reporter_name} ·{" "}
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
                      Status: {inc.status.toUpperCase()}
                    </StatusText>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9 px-2 text-sm"
                      onClick={() => setDetailId(inc.id)}
                    >
                      Lihat Kronologi
                    </Button>
                    {canManage && (
                      <Select
                        aria-label="Ubah status insiden"
                        className="h-10 w-36 text-sm"
                        value={inc.status}
                        onChange={(e) =>
                          statusMutation.mutate({ id: inc.id, status: e.target.value })
                        }
                      >
                        <option value="dilaporkan">Dilaporkan</option>
                        <option value="diproses">Diproses</option>
                        <option value="selesai">Selesai</option>
                        <option value="ditutup">Ditutup</option>
                      </Select>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 text-sm">
                  <p className="leading-relaxed text-[var(--lp-navy)]">
                    {inc.chronology}
                  </p>
                  <p className="text-[var(--lp-ink-soft)]">
                    <strong>Saksi:</strong> {inc.witnesses || "-"} ·{" "}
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
                          alt={`Bukti foto insiden ${inc.id}`}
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
                    {user?.role !== "client" && (
                      <div className="flex gap-2 pt-1">
                        <Input
                          className="h-10 text-sm"
                          placeholder="Tambahkan catatan tindak lanjut..."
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
                          <span>Kirim</span>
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
        title={IS_ANDROID_BUILD ? "Lapor Insiden" : "Buat Laporan Insiden Baru"}
        description={
          IS_ANDROID_BUILD
            ? "Foto bukti, maks 5MB."
            : "Lampirkan foto bukti lapangan (JPG/PNG/WEBP maks 5MB per foto)."
        }
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? "Judul" : "Judul Insiden"}
            </label>
            <Input
              placeholder={
                IS_ANDROID_BUILD ? "Contoh: pintu terbuka" : "Contoh: Pintu Gudang B Terbuka Tanpa Segel"
              }
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-medium">Site</label>
              <Select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Kategori</label>
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="Keamanan Perimeter">Keamanan Perimeter</option>
                <option value="Akses Tidak Sah">Akses Tidak Sah</option>
                <option value="Kerusakan Fasilitas">Kerusakan Fasilitas</option>
                <option value="Keselamatan K3 / Kebakaran">Keselamatan K3 / Kebakaran</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {IS_ANDROID_BUILD ? "Tingkat" : "Tingkat Keparahan"}
              </label>
              <Select value={severity} onChange={(e) => setSeverity(e.target.value)}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? "Kronologi" : "Kronologi Kejadian"}
            </label>
            <Textarea
              placeholder={
                IS_ANDROID_BUILD
                  ? "Ceritakan kejadian..."
                  : "Jelaskan urutan kejadian, tindakan awal, dan kondisi terkini..."
              }
              value={chronology}
              onChange={(e) => setChronology(e.target.value)}
            />
          </div>
          <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                {IS_ANDROID_BUILD ? "Titik GPS" : "Titik Kejadian (GPS Perangkat)"}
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
                    ? "Mencari..."
                    : IS_ANDROID_BUILD
                      ? "Ambil"
                      : "Ambil Lokasi"}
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
                {IS_ANDROID_BUILD ? "Belum ada GPS." : "Lokasi belum diambil."}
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
              {IS_ANDROID_BUILD ? "Saksi" : "Saksi di Lokasi"}
            </label>
            <Input
              placeholder={IS_ANDROID_BUILD ? "Saksi" : "Nama saksi / petugas pendamping"}
              value={witnesses}
              onChange={(e) => setWitnesses(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? "Foto bukti" : "Unggah Multi Foto Bukti"}
            </label>
            <label className="inline-flex items-center gap-2 rounded-lg border border-dashed border-[var(--lp-line)] px-4 py-2.5 cursor-pointer hover:bg-[var(--lp-line-soft)]">
              <Upload className="h-4 w-4 text-[var(--lp-safe-ink)]" />
              <span>{uploading ? "Mengunggah..." : "Pilih Foto (maks. 4 berkas)"}</span>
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
                    alt="Preview bukti"
                    className="h-14 w-20 rounded border border-[var(--lp-line)] object-cover"
                  />
                ))}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              Batal
            </Button>
            <Button
              size="sm"
              onClick={() => createMutation.mutate()}
              disabled={!title || !chronology || !deviceLocation || createMutation.isPending}
            >
              Kirim Laporan
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
