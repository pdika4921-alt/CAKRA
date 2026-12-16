import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import L from "leaflet";
import {
  AlertTriangle,
  Battery,
  CheckCircle2,
  Crosshair,
  Layers,
  Map,
  MapPin,
  Navigation,
  Phone,
  Play,
  Radio,
  Route,
  Satellite,
  Search,
  ShieldCheck,
  Siren,
  Smartphone,
  X,
} from "lucide-react";
import {
  AndroidActions,
} from "@/components/dashboard/android-controls";
import {
  AndroidCompactCard,
  AndroidCompactItem,
  AndroidCompactList,
} from "@/components/dashboard/android-compact";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { Dialog } from "@/components/ui/dialog";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import {
  formatDeviceLocation,
  getCurrentDeviceLocation,
  type DeviceLocation,
} from "@/lib/device-location";
import { formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { useWs } from "@/lib/ws-context";
import { SosHoldButton } from "@/components/sos/SosHoldButton";
import { localeAktif, useBahasa } from "@/lib/bahasa";
import { closeSos, respondSos, cancelSos } from "@/lib/sos";

function mapToken(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const value = window
    .getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return value || fallback;
}

const TIMEZONE_MAP: Record<string, string> = {
  WIB: "Asia/Jakarta",
  WITA: "Asia/Makassar",
  WIT: "Asia/Jayapura",
};

function parseTimestamp(isoOrSql: string | null | undefined): number {
  if (!isoOrSql) return 0;
  const normalized = isoOrSql.includes("T")
    ? isoOrSql
    : `${isoOrSql.replace(" ", "T")}Z`;
  const value = new Date(normalized).getTime();
  return Number.isNaN(value) ? 0 : value;
}

function formatActivityClock(
  isoOrSql: string | null | undefined,
  tz: string,
): string {
  const value = parseTimestamp(isoOrSql);
  if (!value) return "--:--";
  return new Intl.DateTimeFormat(localeAktif(), {
    timeZone: TIMEZONE_MAP[tz] ?? "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

interface MonitoringResponse {
  guards: Array<{
    user_id: number;
    full_name: string;
    role: string;
    phone: string;
    site_name: string;
    lat: number;
    lng: number;
    battery_level: number | null;
    is_online: number;
    last_activity: string;
    updated_at: string;
  }>;
  checkpoints: Array<{
    id: number;
    code: string;
    name: string;
    lat: number;
    lng: number;
    radius_m: number;
  }>;
  sites: Array<{
    id: number;
    name: string;
    lat: number;
    lng: number;
    geofence_radius_m: number;
  }>;
  incidents: Array<{
    id: number;
    title: string;
    severity: string;
    status: string;
    lat: number;
    lng: number;
  }>;
  sosAlerts: Array<{
    id: number;
    ticket_no?: string | null;
    guard_name: string;
    guard_phone: string;
    site_name: string;
    lat: number;
    lng: number;
    status: string;
    escalation_level: number;
    accuracy_m?: number | null;
    note: string;
    created_at: string;
    acknowledged_by_name?: string;
    resolved_by_name?: string;
    resolution_note?: string;
  }>;
  patrolPlayback: Array<{
    id: number;
    lat: number;
    lng: number;
    scanned_at: string;
    status: string;
    checkpoint_name: string;
    guard_name: string;
  }>;
}

/*
 * Basis peta tanpa API key. CARTO kini mengembalikan gambar placeholder
 * bertuliskan "API key required" (HTTP 200), sehingga tidak dipakai lagi.
 * OSM standard dan Esri World Imagery memberikan citra tile asli.
 */
const BASE_LAYERS = {
  street: {
    labelKey: "monitoring.petaJalan",
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },
  satellite: {
    labelKey: "monitoring.petaSatelit",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri &mdash; Sumber: Esri, Maxar, Earthstar Geographics",
    maxZoom: 19,
  },
} as const;

type BaseLayerKey = keyof typeof BASE_LAYERS;

// Auto-pan Leaflet dihitung dalam piksel tanpa memperhitungkan zoom tampilan
// APK, sehingga posisi popup bisa melompat ke atas. Penggeseran peta
// dilakukan manual di focusSearchResult.
const TACTICAL_POPUP_OPTIONS: L.PopupOptions = {
  autoPan: false,
};

export default function MonitoringPage() {
  const { user, selectedCompanyId, selectedSiteId, timezone, can } = useAuth();
  const { lastEvent, setSosAlarmStatus } = useWs();
  const qc = useQueryClient();
  const { t, bahasa, locale } = useBahasa();

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const markerRefs = useRef<globalThis.Map<string, L.Marker>>(
    new globalThis.Map(),
  );
  const framedSiteRef = useRef<string | null>(null);

  const [baseLayer, setBaseLayer] = useState<BaseLayerKey>("street");
  const [showGeofence, setShowGeofence] = useState(true);
  const [showCheckpoints, setShowCheckpoints] = useState(true);
  const [showPlayback, setShowPlayback] = useState(true);
  const [playbackIdx, setPlaybackIdx] = useState(999);
  const [resolutionNotes, setResolutionNotes] = useState<Record<number, string>>({});
  const [myLocation, setMyLocation] = useState<DeviceLocation | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [sosQueueOpen, setSosQueueOpen] = useState(!IS_ANDROID_BUILD);
  const [deviceStatusOpen, setDeviceStatusOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);

  const { data, refetch } = useQuery({
    queryKey: ["monitoring", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<MonitoringResponse>(`/api/monitoring/live?${params.toString()}`);
    },
  });

  useEffect(() => {
    if (
      lastEvent?.event === "sos:triggered" ||
      lastEvent?.event === "sos:updated" ||
      lastEvent?.event === "location:updated" ||
      lastEvent?.event === "patrol:logged"
    ) {
      refetch();
    }
  }, [lastEvent, refetch]);

  const sosMutation = useMutation({
    mutationFn: async (vars: { id: number; status: string; resolutionNote?: string; closureStatus?: "handled" | "false_alarm" | "forwarded_police" | "forwarded_fire" | "forwarded_medical"; action?: "melihat" | "menuju" | "selesai" }) => {
      if (vars.status === "resolved") {
        return closeSos(vars.id, { closureStatus: vars.closureStatus || "handled", note: vars.resolutionNote });
      }
      if (vars.action) {
        return respondSos(vars.id, vars.action, vars.resolutionNote);
      }
      return apiFetch(`/api/sos/${vars.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: vars.status, resolutionNote: vars.resolutionNote }),
      });
    },
    onSuccess: (_data, vars) => {
      setSosActionError(null);
      qc.invalidateQueries({ queryKey: ["monitoring"] });
      qc.invalidateQueries({ queryKey: ["sos-alerts-paginated"] });
      qc.invalidateQueries({ queryKey: ["sos-metrics"] });
      qc.invalidateQueries({ queryKey: ["sos-detail"] });
      setSosAlarmStatus(vars.id, vars.status);
      if (vars.status === "resolved") setSosTicketId(null);
    },
    onError: (err: any) => setSosActionError(err?.message || t("monitoring.gagalPerbaruiSos")),
  });

  const sosCancelMutation = useMutation({
    mutationFn: async (vars: { id: number; reason: string }) => cancelSos(vars.id, vars.reason),
    onSuccess: () => {
      setSosActionError(null);
      qc.invalidateQueries({ queryKey: ["monitoring"] });
      qc.invalidateQueries({ queryKey: ["sos-alerts-paginated"] });
      qc.invalidateQueries({ queryKey: ["sos-metrics"] });
      qc.invalidateQueries({ queryKey: ["sos-detail"] });
      setSosTicketId(null);
    },
    onError: (err: any) => setSosActionError(err?.message || t("monitoring.gagalBatalkanSos")),
  });

  const [sosTicketId, setSosTicketId] = useState<number | null>(null);
  const [closureStatus, setClosureStatus] = useState<"handled"|"false_alarm"|"forwarded_police"|"forwarded_fire"|"forwarded_medical">("handled");
  const [sosActionError, setSosActionError] = useState<string | null>(null);

  // Web SOS queue: server-side search/filter/pagination states
  const [sosSearch, setSosSearch] = useState("");
  const [debouncedSosSearch, setDebouncedSosSearch] = useState("");
  const [sosStatusFilter, setSosStatusFilter] = useState("all");
  const [sosDateFrom, setSosDateFrom] = useState("");
  const [sosDateTo, setSosDateTo] = useState("");
  const [sosPage, setSosPage] = useState(1);
  const [sosPageSize] = useState(10);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSosSearch(sosSearch);
      setSosPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [sosSearch]);

  const sosMetricsQuery = useQuery({
    queryKey: ["sos-metrics", selectedCompanyId, selectedSiteId],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("site_id", String(selectedSiteId));
      return apiFetch<any>(`/api/sos/metrics?${params.toString()}`);
    },
    refetchInterval: 15000,
  });

  const sosDetailQuery = useQuery({
    queryKey: ["sos-detail", sosTicketId],
    queryFn: () => apiFetch<any>(`/api/sos/${sosTicketId}`),
    enabled: sosTicketId !== null,
  });

  const sosAlertsQuery = useQuery({
    queryKey: [
      "sos-alerts-paginated",
      selectedSiteId,
      debouncedSosSearch,
      sosStatusFilter,
      sosDateFrom,
      sosDateTo,
      sosPage,
      sosPageSize,
    ],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (selectedSiteId) params.set("site_id", String(selectedSiteId));
      if (debouncedSosSearch) params.set("q", debouncedSosSearch);
      if (sosStatusFilter && sosStatusFilter !== "all") params.set("status", sosStatusFilter);
      if (sosDateFrom) params.set("from", sosDateFrom);
      if (sosDateTo) params.set("to", sosDateTo);
      params.set("page", String(sosPage));
      params.set("page_size", String(sosPageSize));
      return apiFetch<{
        items: Array<any>;
        total: number;
        page: number;
        page_size: number;
        total_pages: number;
      }>(`/api/sos/alerts?${params.toString()}`);
    },
    enabled: !IS_ANDROID_BUILD,
    refetchInterval: 10000,
  });

  // Simpan referensi marker SOS untuk disorot saat baris dipilih
  const sosMarkersRef = useRef<globalThis.Map<number, { openPopup: () => unknown }>>(
    new globalThis.Map(),
  );
  const sosFocusRef = useRef<L.CircleMarker | null>(null);

  // Jaga agar halaman tidak berada di luar total setelah filter berubah.
  useEffect(() => {
    const totalPages = sosAlertsQuery.data?.total_pages;
    if (totalPages && sosPage > totalPages) setSosPage(totalPages);
  }, [sosAlertsQuery.data, sosPage]);

  const focusSosOnMap = (sos: {
    id: number;
    lat: number;
    lng: number;
    guard_name?: string;
    site_name?: string;
    ticket_no?: string | null;
  }) => {
    if (mapRef.current) {
      mapRef.current.flyTo([sos.lat, sos.lng], 17, { duration: 0.8 });
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    const marker = sosMarkersRef.current.get(sos.id);
    if (marker) {
      sosFocusRef.current?.remove();
      sosFocusRef.current = null;
      marker.openPopup();
      return;
    }
    // Baris riwayat di luar 20 marker terakhir: buat penanda sementara.
    if (mapRef.current) {
      sosFocusRef.current?.remove();
      sosFocusRef.current = L.circleMarker([sos.lat, sos.lng], {
        radius: 16,
        color: "#ffffff",
        weight: 3,
        fillColor: "#D9532C",
        fillOpacity: 0.55,
      })
        .bindPopup(
          `<strong>SOS</strong><br/>${sos.guard_name ?? ""}${
            sos.site_name ? ` (${sos.site_name})` : ""
          }<br/><span style="font-family:monospace;font-size:12px">${sos.ticket_no ?? `#${sos.id}`}</span>`,
        )
        .addTo(mapRef.current)
        .openPopup();
    }
  };

  // Bonus: tempel nomor tiket penuh di kolom cari -> langsung sorot SOS tersebut
  const lastAutoFocusTicket = useRef("");
  useEffect(() => {
    if (IS_ANDROID_BUILD) return;
    const term = debouncedSosSearch.trim().toUpperCase();
    if (!/^SOS-\d{8}-\d{4}$/.test(term)) {
      lastAutoFocusTicket.current = "";
      return;
    }
    if (lastAutoFocusTicket.current === term) return;
    const item = sosAlertsQuery.data?.items?.find(
      (s: any) => String(s.ticket_no || "").toUpperCase() === term,
    );
    if (item && mapRef.current) {
      lastAutoFocusTicket.current = term;
      focusSosOnMap(item);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSosSearch, sosAlertsQuery.data]);

  // Fokus SOS dari tombol "Lihat Lokasi SOS" di banner atas (layout).
  // Bekerja saat halaman ini baru dibuka maupun saat sudah terbuka.
  const [pendingSosFocus, setPendingSosFocus] = useState<number | null>(() => {
    try {
      const raw = sessionStorage.getItem("lp-sos-focus");
      sessionStorage.removeItem("lp-sos-focus");
      return raw ? Number(raw) || null : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    const handler = (event: Event) => {
      const id = Number((event as CustomEvent<{ id: number }>).detail?.id);
      if (id) setPendingSosFocus(id);
      try {
        sessionStorage.removeItem("lp-sos-focus");
      } catch {
        // abaikan
      }
    };
    window.addEventListener("sos:focus", handler);
    return () => window.removeEventListener("sos:focus", handler);
  }, []);
  useEffect(() => {
    if (pendingSosFocus === null || !mapRef.current) return;
    const target =
      data?.sosAlerts.find((s) => s.id === pendingSosFocus) ??
      sosAlertsQuery.data?.items?.find((s: any) => s.id === pendingSosFocus);
    if (!target || target.lat == null || target.lng == null) return;
    setPendingSosFocus(null);
    focusSosOnMap(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSosFocus, data, sosAlertsQuery.data]);

  const sosTicket =
    sosTicketId !== null
      ? data?.sosAlerts.find((s) => s.id === sosTicketId) ??
        sosAlertsQuery.data?.items?.find((s: any) => s.id === sosTicketId) ??
        null
      : null;

  const shareMyLocation = async () => {
    setLocationLoading(true);
    setLocationError(null);
    try {
      const location = await getCurrentDeviceLocation();
      setMyLocation(location);
      await apiFetch("/api/monitoring/position", {
        method: "POST",
        body: JSON.stringify({
          siteId: selectedSiteId || data?.sites[0]?.id || 1,
          lat: location.lat,
          lng: location.lng,
          accuracyM: location.accuracyM,
          lastActivity: "Lokasi dibagikan dari peta monitoring",
        }),
      });
      mapRef.current?.setView([location.lat, location.lng], 18);
      qc.invalidateQueries({ queryKey: ["monitoring"] });
    } catch (error) {
      setLocationError(error instanceof Error ? error.message : t("monitoring.gagalBagikanLokasi"));
    } finally {
      setLocationLoading(false);
    }
  };

  const [sosDialogOpen, setSosDialogOpen] = useState(false);
  const triggerSosFromDevice = async () => {
    setSosDialogOpen(true);
  };

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: IS_ANDROID_BUILD ? [-6.2, 106.8] : [0, 0],
      zoom: IS_ANDROID_BUILD ? 12 : 2,
    });
    mapRef.current = map;
    layerGroupRef.current = L.layerGroup().addTo(map);
    requestAnimationFrame(() => map.invalidateSize());
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Peta mengisi area fleksibel; ukur ulang saat panel/ringkasan berubah tinggi.
  useEffect(() => {
    const element = mapContainerRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      mapRef.current?.invalidateSize();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (IS_ANDROID_BUILD && data) {
      const hasMapPoints =
        data.guards.length > 0 || data.checkpoints.length > 0 || data.sites.length > 0;
      const siteKey = `${selectedSiteId ?? "all"}:${hasMapPoints ? "ready" : "empty"}`;
      if (framedSiteRef.current === siteKey) return;
      framedSiteRef.current = siteKey;
      const points: Array<[number, number]> = [
        ...data.sites.map((s) => [s.lat, s.lng] as [number, number]),
        ...data.checkpoints.map((cp) => [cp.lat, cp.lng] as [number, number]),
        ...data.guards.map((g) => [g.lat, g.lng] as [number, number]),
        ...data.sosAlerts
          .filter((s) => s.status !== "resolved")
          .map((s) => [s.lat, s.lng] as [number, number]),
      ];
      if (myLocation) points.push([myLocation.lat, myLocation.lng]);
      if (points.length) {
        map.fitBounds(L.latLngBounds(points), {
          paddingTopLeft: [16, 132],
          paddingBottomRight: [16, 96],
          maxZoom: 17,
        });
      } else {
        map.setView([-6.2, 106.8], 12);
      }
      return;
    }
    if (myLocation) {
      map.setView([myLocation.lat, myLocation.lng], 18);
      return;
    }
    const target = data?.sites.find((s) => s.id === selectedSiteId);
    if (target) map.setView([target.lat, target.lng], 17);
  }, [myLocation, data, selectedSiteId]);

  // Tampilkan posisi pengguna saat ini tanpa mengirim ulang ke server.
  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;
    let cancelled = false;
    void getCurrentDeviceLocation()
      .then((location) => {
        if (!cancelled) setMyLocation(location);
      })
      .catch(() => {
        // Izin/lokasi sudah ditangani gerbang lokasi APK.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const config = BASE_LAYERS[baseLayer];
    const layer = L.tileLayer(config.url, {
      attribution: config.attribution,
      maxZoom: config.maxZoom,
    });
    layer.addTo(map);
    return () => {
      map.removeLayer(layer);
    };
  }, [baseLayer]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group || !data) return;
    group.clearLayers();
    markerRefs.current.clear();

    const palette = {
      navy: mapToken("--lp-navy", "#1F3A5F"),
      amber: mapToken("--lp-amber", "#F2B632"),
      amberInk: mapToken("--lp-amber-ink", "#8A5A00"),
      alert: mapToken("--lp-alert", "#D9532C"),
      safe: mapToken("--lp-safe-ink", "#25654A"),
      surface: mapToken("--lp-surface", "#FBF8F2"),
      lineSoft: mapToken("--lp-line-soft", "#DED6C8"),
      inkSoft: mapToken("--lp-ink-soft", "#565F6E"),
    };

    if (showGeofence) {
      for (const s of data.sites) {
        L.circle([s.lat, s.lng], {
          radius: s.geofence_radius_m,
          color: palette.navy,
          fillColor: palette.navy,
          fillOpacity: 0.08,
          weight: 1.5,
          dashArray: "5 5",
        })
          .bindPopup(
            IS_ANDROID_BUILD
              ? `<strong>${s.name}</strong><br/>${t("monitoring.radiusM", { m: s.geofence_radius_m })}`
              : `<strong>${s.name}</strong><br/>${t("monitoring.radiusGeofence", { m: s.geofence_radius_m })}`,
          )
          .addTo(group);
      }
    }

    if (showCheckpoints) {
      data.checkpoints.forEach((cp, index) => {
        if (IS_ANDROID_BUILD) {
          const marker = L.marker([cp.lat, cp.lng], {
            icon: L.divIcon({
              className: "lp-tactical-checkpoint",
              html: `<span>${index + 1}</span>`,
              iconSize: [24, 24],
              iconAnchor: [12, 12],
              // Popup dibuka di bawah marker agar tidak tertutup banner atas.
              popupAnchor: [0, 16],
            }),
          })
            .bindPopup(
              `<strong>${t("monitoring.checkpointKode", { kode: cp.code })}</strong><br/>${cp.name} · ${t("monitoring.radiusM", { m: cp.radius_m })}`,
              TACTICAL_POPUP_OPTIONS,
            )
            .addTo(group);
          markerRefs.current.set(`cp-${cp.id}`, marker);
          return;
        }
        L.circleMarker([cp.lat, cp.lng], {
          radius: 6,
          color: palette.amberInk,
          fillColor: palette.amber,
          fillOpacity: 0.9,
          weight: 2,
        })
          .bindPopup(
            `<strong>${cp.code}</strong><br/>${cp.name} (${t("monitoring.radiusM", { m: cp.radius_m })})`,
          )
          .addTo(group);
      });
    }

    if (showPlayback && data.patrolPlayback.length > 0) {
      const sliced = data.patrolPlayback.slice(0, Math.max(1, playbackIdx));
      const coords = sliced.map((p) => [p.lat, p.lng] as [number, number]);
      L.polyline(coords, {
        color: palette.amberInk,
        weight: 3,
        opacity: IS_ANDROID_BUILD ? 0.9 : 0.8,
        dashArray: IS_ANDROID_BUILD ? "10 8" : undefined,
        lineCap: "round",
      }).addTo(group);
    }

    for (const inc of data.incidents) {
      L.circleMarker([inc.lat, inc.lng], {
        radius: 7,
        color: palette.amberInk,
        fillColor: palette.amber,
        fillOpacity: 0.9,
        weight: 2,
      })
        .bindPopup(
          IS_ANDROID_BUILD
            ? `<strong>${inc.title}</strong><br/>${inc.status}`
            : `<strong>${t("monitoring.insidenJudul", { judul: inc.title })}</strong><br/>${t("monitoring.statusNilai", { status: inc.status })}`,
        )
        .addTo(group);
    }

    // Trail & responder posisi untuk SOS yang sedang dibuka (Modul 6.6)
    const selectedSos = sosTicketId ? data.sosAlerts.find((x) => x.id === sosTicketId) : null;
    const selectedDetail: any = sosDetailQuery.data;
    if (selectedDetail?.trail?.length > 1) {
      const coords = selectedDetail.trail.map((p: any) => [Number(p.lat), Number(p.lng)] as [number, number]).filter((c: any) => Number.isFinite(c[0]) && Number.isFinite(c[1]));
      if (coords.length > 1) {
        L.polyline(coords, { color: "#dc2626", weight: 4, opacity: 0.85, dashArray: "6 6" }).bindPopup(t("monitoring.trailGpsSos")).addTo(group);
      }
    }
    if (selectedDetail?.recipients?.length) {
      for (const r of selectedDetail.recipients as any[]) {
        if (typeof r.lat !== "number" || typeof r.lng !== "number") continue;
        L.circleMarker([r.lat, r.lng], { radius: 7, color: "#0f766e", fillColor: "#14b8a6", fillOpacity: 0.9, weight: 2 })
          .bindPopup(`<strong>${r.name}</strong><br/>${r.last_action || t("monitoring.penerimaKecil")}${r.last_seen ? "<br/>"+new Date(r.last_seen).toLocaleString(locale) : ""}`)
          .addTo(group);
      }
    }
    // auto-focus selected SOS
    if (selectedSos && !IS_ANDROID_BUILD) {
      // keep marker visible; detail panel handles focus via button
    }

    for (const sos of data.sosAlerts) {
      if (IS_ANDROID_BUILD) {
        // APK tetap hanya menampilkan SOS yang belum selesai.
        if (sos.status === "resolved") continue;
        const marker = L.marker([sos.lat, sos.lng], {
          icon: L.divIcon({
            className: "lp-tactical-sos",
            html: `<span>!</span>`,
            iconSize: [30, 30],
            iconAnchor: [15, 15],
            popupAnchor: [0, 20],
          }),
        })
          .bindPopup(
            `<strong>SOS DANGER</strong><br/>${sos.guard_name} · ${sos.site_name}`,
            TACTICAL_POPUP_OPTIONS,
          )
          .addTo(group);
        sosMarkersRef.current.set(sos.id, marker);
        continue;
      }
      // Web: riwayat selesai tetap punya marker agar baris riwayat bisa disorot.
      const isResolved = sos.status === "resolved";
      const marker = L.circleMarker([sos.lat, sos.lng], {
        radius: isResolved ? 8 : 12,
        color: isResolved ? palette.safe : palette.alert,
        fillColor: isResolved ? palette.safe : palette.alert,
        fillOpacity: isResolved ? 0.7 : 0.95,
        weight: isResolved ? 2 : 3,
      })
        .bindPopup(
          `<strong>${isResolved ? t("monitoring.sosSelesaiKapital") : t("monitoring.sosAktifKapital")}</strong><br/>${sos.guard_name} (${sos.site_name})<br/><span style="font-family:monospace;font-size:12px">${sos.ticket_no ?? ""}</span>`,
        )
        .addTo(group);
      sosMarkersRef.current.set(sos.id, marker);
    }

    for (const g of data.guards) {
      if (IS_ANDROID_BUILD) {
        const online = g.is_online === 1 || Boolean(g.is_online);
        const marker = L.marker([g.lat, g.lng], {
          icon: L.divIcon({
            className: `lp-tactical-person ${online ? "is-online" : "is-offline"}`,
            html: `<span></span>`,
            iconSize: [30, 30],
            iconAnchor: [15, 15],
            popupAnchor: [0, 18],
          }),
        })
          .bindPopup(
            `<strong>${g.full_name}</strong><br/>${g.last_activity}<br/>${t("monitoring.bateraiNilai", {
              nilai: g.battery_level === null ? "—" : `${g.battery_level}%`,
            })}`,
            TACTICAL_POPUP_OPTIONS,
          )
          .addTo(group);
        markerRefs.current.set(`person-${g.user_id}`, marker);
        continue;
      }
      L.circleMarker([g.lat, g.lng], {
        radius: 8,
        color: palette.surface,
        fillColor: g.is_online ? palette.safe : palette.inkSoft,
        fillOpacity: 1,
        weight: 2,
      })
        .bindPopup(
          `<strong>${g.full_name}</strong><br/>${g.last_activity}<br/>${t("monitoring.bateraiTitikDua", { nilai: g.battery_level === null ? t("monitoring.tidakTersedia") : `${g.battery_level}%` })}`,
        )
        .addTo(group);
    }

    if (myLocation) {
      if (IS_ANDROID_BUILD) {
        if (myLocation.accuracyM !== null) {
          L.circle([myLocation.lat, myLocation.lng], {
            radius: myLocation.accuracyM,
            color: "#2563EB",
            fillColor: "#2563EB",
            fillOpacity: 0.14,
            weight: 1.5,
          }).addTo(group);
        }
        L.marker([myLocation.lat, myLocation.lng], {
          icon: L.divIcon({
            className: "lp-tactical-self",
            html: `<span></span>`,
            iconSize: [30, 30],
            iconAnchor: [15, 15],
            popupAnchor: [0, 18],
          }),
        })
          .bindPopup(
            `<strong>${t("monitoring.gpsAnda")}</strong><br/>${formatDeviceLocation(myLocation)}`,
            TACTICAL_POPUP_OPTIONS,
          )
          .addTo(group);
      } else {
        if (myLocation.accuracyM !== null) {
          L.circle([myLocation.lat, myLocation.lng], {
            radius: myLocation.accuracyM,
            color: palette.navy,
            fillColor: palette.navy,
            fillOpacity: 0.06,
            weight: 1,
          }).addTo(group);
        }
        L.circleMarker([myLocation.lat, myLocation.lng], {
          radius: 9,
          color: palette.surface,
          fillColor: palette.navy,
          fillOpacity: 1,
          weight: 3,
        })
          .bindPopup(
            `<strong>${t("monitoring.perangkatAnda")}</strong><br/>${formatDeviceLocation(myLocation)}`,
          )
          .addTo(group);
      }
    }
  }, [data, showGeofence, showCheckpoints, showPlayback, playbackIdx, myLocation, bahasa]);

  const canHandleSos = Boolean(user && can("sos.respond"));
  const maxPlayback = data?.patrolPlayback.length || 0;

  const activeSosAlerts = data?.sosAlerts.filter((s) => s.status !== "resolved") ?? [];
  const activeSos = activeSosAlerts[0];
  const onlineGuards = data?.guards.filter((g) => g.is_online === 1).length ?? 0;
  const checkpointCount = data?.checkpoints.length ?? 0;
  const contactGuard =
    data?.guards.find((g) => g.role === "supervisor" && g.phone?.trim()) ??
    data?.guards.find((g) => g.phone?.trim());
  const contactPhone = contactGuard?.phone?.trim() ?? "";

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const searchResults = normalizedSearch
    ? [
        ...(data?.checkpoints ?? [])
          .filter((cp) => `${cp.code} ${cp.name}`.toLowerCase().includes(normalizedSearch))
          .map((cp) => ({
            key: `cp-${cp.id}`,
            label: cp.name,
            meta: t("monitoring.checkpointKode", { kode: cp.code }),
            lat: cp.lat,
            lng: cp.lng,
          })),
        ...(data?.guards ?? [])
          .filter((g) => g.full_name.toLowerCase().includes(normalizedSearch))
          .map((g) => ({
            key: `person-${g.user_id}`,
            label: g.full_name,
            meta: t("monitoring.personelSite", { site: g.site_name }),
            lat: g.lat,
            lng: g.lng,
          })),
      ].slice(0, 5)
    : [];

  const focusSearchResult = (result: { key: string; lat: number; lng: number }) => {
    const map = mapRef.current;
    if (map) {
      map.setView([result.lat, result.lng], 18);
      // Turunkan titik fokus agar popup terbuka di bawah kolom pencarian.
      map.panBy([0, -64], { animate: false });
    }
    markerRefs.current.get(result.key)?.openPopup();
    setSearchOpen(false);
  };

  const callSupervisor = () => {
    setContactError(null);
    if (!contactPhone) {
      setContactError(t("monitoring.nomorDanruKosong"));
      return;
    }
    window.location.href = `tel:${contactPhone.replace(/[^\d+]/g, "")}`;
  };

  const activityEntries = [
    ...(data?.sosAlerts ?? []).map((sos) => ({
      id: `sos-${sos.id}`,
      at: parseTimestamp(sos.created_at),
      time: formatActivityClock(sos.created_at, timezone),
      title:
        sos.status === "resolved"
          ? t("monitoring.sosSelesaiDitangani")
          : sos.status === "en_route"
            ? t("monitoring.timMenujuSos")
            : sos.status === "acknowledged"
              ? t("monitoring.sosDiterimaPetugas")
              : t("monitoring.sosAktifLevel", { level: sos.escalation_level }),
      detail: `${sos.guard_name} · ${sos.site_name}`,
      tone: sos.status === "resolved" ? "safe" : "alert",
    })),
    ...(data?.patrolPlayback ?? []).map((entry) => ({
      id: `patrol-${entry.id}`,
      at: parseTimestamp(entry.scanned_at),
      time: formatActivityClock(entry.scanned_at, timezone),
      title: t("monitoring.patroliTercatat"),
      detail: `${entry.guard_name} · ${entry.checkpoint_name}`,
      tone: "safe",
    })),
    ...(data?.guards ?? []).map((guard) => ({
      id: `guard-${guard.user_id}`,
      at: parseTimestamp(guard.updated_at),
      time: formatActivityClock(guard.updated_at, timezone),
      title: guard.is_online === 1 ? t("monitoring.personelAktifSektor") : t("monitoring.personelOffline"),
      detail: `${guard.full_name} · ${guard.site_name}`,
      tone: guard.is_online === 1 ? "info" : "neutral",
    })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 3);

  const androidDeviceStatusPanel = (
    <div
      id="android-device-status"
      hidden={!deviceStatusOpen}
      className="lp-android-monitoring-panel"
    >
      <button
        type="button"
        onClick={() => setDeviceStatusOpen(false)}
        aria-label={t("monitoring.tutupStatusPerangkat")}
        className="lp-android-panel-close"
      >
        {t("monitoring.tutup")}
      </button>
      <AndroidCompactCard
        title={t("monitoring.statusPerangkat")}
        description={t("monitoring.jumlahOnline", { online: onlineGuards, total: data?.guards.length ?? 0 })}
      >
        {data?.guards.length ? (
          <AndroidCompactList label={t("monitoring.statusPerangkatPetugas")}>
            {data.guards.map((g) => (
              <AndroidCompactItem
                key={g.user_id}
                title={g.full_name}
                meta={g.site_name}
                summary={
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Battery
                      className="h-3.5 w-3.5 text-[var(--lp-safe-ink)]"
                      aria-hidden="true"
                    />
                    {t("monitoring.bateraiNilai", { nilai: g.battery_level === null ? "—" : `${g.battery_level}%` })}
                  </span>
                }
                status={
                  <StatusText tone={g.is_online ? "emerald" : "neutral"}>
                    {g.is_online ? "Online" : "Offline"}
                  </StatusText>
                }
              >
                <p>{t("monitoring.aktivitasNilai", { nilai: g.last_activity })}</p>
                <p>{t("monitoring.updateNilai", { nilai: formatTimestampTz(g.updated_at, timezone) })}</p>
              </AndroidCompactItem>
            ))}
          </AndroidCompactList>
        ) : (
          <p className="py-2 text-sm text-[var(--lp-ink-soft)]">
            {t("monitoring.belumAdaPerangkat")}
          </p>
        )}
      </AndroidCompactCard>
    </div>
  );

  const androidSosQueuePanel = (
    <div
      id="android-sos-queue"
      hidden={!sosQueueOpen}
      className="lp-android-monitoring-panel"
    >
      <button
        type="button"
        onClick={() => setSosQueueOpen(false)}
        aria-label={t("monitoring.tutupAntreanSos")}
        className="lp-android-panel-close"
      >
        {t("monitoring.tutup")}
      </button>
      <AndroidCompactCard
        title={t("monitoring.antreanSos")}
        description={t("monitoring.aktifTotal", {
          aktif: activeSosAlerts.length,
          total: data?.sosAlerts.length ?? 0,
        })}
      >
        <div>
          {data?.sosAlerts.length ? (
            <AndroidCompactList label={t("monitoring.daftarSos")}>
              {data.sosAlerts.map((sos) => (
                <AndroidCompactItem
                  key={sos.id}
                  title={sos.guard_name}
                  meta={sos.site_name}
                  status={
                    <StatusText
                      tone={
                        sos.status === "resolved"
                          ? "emerald"
                          : sos.status === "active"
                            ? "red"
                            : "amber"
                      }
                    >
                      {sos.status === "active"
                        ? t("monitoring.aktifLv", { level: sos.escalation_level })
                        : sos.status === "acknowledged"
                          ? t("monitoring.diterima")
                          : sos.status === "en_route"
                            ? t("monitoring.menuju")
                            : t("monitoring.selesai")}
                    </StatusText>
                  }
                  className={
                    sos.status === "active"
                      ? "border-[var(--lp-alert)] bg-[var(--lp-paper)]"
                      : undefined
                  }
                >
                  <p>{sos.note}</p>
                  <p className="font-mono text-sm tabular-nums">
                    {formatTimestampTz(sos.created_at, timezone)} · {sos.lat.toFixed(5)},{" "}
                    {sos.lng.toFixed(5)}
                    {sos.accuracy_m !== null && sos.accuracy_m !== undefined
                      ? ` · ±${sos.accuracy_m} m`
                      : ""}
                  </p>
                  {sos.resolution_note ? (
                    <p className="text-[var(--lp-safe-ink)]">
                      {t("monitoring.olehNilai", { nama: sos.resolved_by_name ?? "", catatan: sos.resolution_note })}
                    </p>
                  ) : null}
                  {sos.status !== "resolved" && canHandleSos ? (
                    <div className="space-y-2">
                      <AndroidActions
                        compact
                        actions={[
                          ...(sos.status === "active"
                            ? [
                                {
                                  id: `ack-${sos.id}`,
                                  label: t("monitoring.terima"),
                                  tone: "primary" as const,
                                  onClick: () =>
                                    sosMutation.mutate({
                                      id: sos.id,
                                      status: "acknowledged",
                                    }),
                                },
                              ]
                            : []),
                          ...(sos.status === "active" || sos.status === "acknowledged"
                            ? [
                                {
                                  id: `enroute-${sos.id}`,
                                  label: t("monitoring.menuju"),
                                  icon: <Navigation className="h-4 w-4" />,
                                  tone: "secondary" as const,
                                  onClick: () =>
                                    sosMutation.mutate({
                                      id: sos.id,
                                      status: "en_route",
                                    }),
                                },
                              ]
                            : []),
                        ]}
                      />
                      <Input
                        className="h-9 text-sm"
                        placeholder={t("monitoring.catatanPlaceholder")}
                        value={resolutionNotes[sos.id] || ""}
                        onChange={(e) =>
                          setResolutionNotes((prev) => ({
                            ...prev,
                            [sos.id]: e.target.value,
                          }))
                        }
                      />
                      <AndroidActions
                        compact
                        actions={[
                          {
                            id: `resolve-${sos.id}`,
                            label: t("monitoring.selesai"),
                            icon: <CheckCircle2 className="h-4 w-4" />,
                            tone: "primary" as const,
                            fullWidth: true,
                            onClick: () =>
                              sosMutation.mutate({
                                id: sos.id,
                                status: "resolved",
                                resolutionNote:
                                  resolutionNotes[sos.id] || "Situasi aman terkendali",
                              }),
                          },
                        ]}
                      />
                    </div>
                  ) : null}
                </AndroidCompactItem>
              ))}
            </AndroidCompactList>
          ) : (
            <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("monitoring.belumAdaSos")}</p>
          )}
        </div>
      </AndroidCompactCard>
    </div>
  );

  if (IS_ANDROID_BUILD) {
    return (
      <div className="lp-android-tactical">
        <div className="lp-android-tactical-map">
          <div ref={mapContainerRef} className="lp-android-map-canvas" />

          <div
            className={`lp-tactical-alert ${activeSos ? "is-active" : ""}`}
            role="status"
            aria-live="polite"
          >
            <span className="lp-tactical-alert-icon" aria-hidden="true">
              <Siren />
            </span>
            <span className="lp-tactical-alert-copy">
              <strong>{t("monitoring.siagaDarurat")}</strong>
              <span>
                {activeSos
                  ? t("monitoring.statusSosAktif", { nama: activeSos.guard_name, site: activeSos.site_name })
                  : t("monitoring.statusAman")}
              </span>
            </span>
          </div>

          <div className="lp-tactical-search">
            <Search aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              placeholder={t("monitoring.cariPlaceholder")}
              aria-label={t("monitoring.cariAria")}
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSearchOpen(false);
                }}
                aria-label={t("monitoring.hapusPencarian")}
              >
                <X aria-hidden="true" />
              </button>
            ) : null}
            {searchOpen && normalizedSearch ? (
              <div className="lp-tactical-search-results">
                {searchResults.length ? (
                  searchResults.map((result) => (
                    <button
                      key={result.key}
                      type="button"
                      onClick={() => focusSearchResult(result)}
                    >
                      <strong>{result.label}</strong>
                      <span>{result.meta}</span>
                    </button>
                  ))
                ) : (
                  <p>{t("monitoring.tidakDitemukan")}</p>
                )}
              </div>
            ) : null}
          </div>

          <div className="lp-tactical-map-tools">
            <button
              type="button"
              className={layersOpen ? "is-active" : ""}
              onClick={() => setLayersOpen((value) => !value)}
              aria-expanded={layersOpen}
              aria-controls="lp-tactical-layers"
            >
              <Layers aria-hidden="true" />
              <span>{t("monitoring.layers")}</span>
            </button>
            <button
              type="button"
              onClick={() => void shareMyLocation()}
              disabled={locationLoading}
            >
              <Crosshair aria-hidden="true" />
              <span>{locationLoading ? "GPS..." : t("monitoring.centerGps")}</span>
            </button>
          </div>

          {layersOpen ? (
            <div
              id="lp-tactical-layers"
              className="lp-tactical-layers"
              role="dialog"
              aria-label={t("monitoring.lapisanPeta")}
            >
              <p className="lp-tactical-layers-title">{t("monitoring.jenisPeta")}</p>
              <div className="lp-tactical-layer-row">
                {(Object.keys(BASE_LAYERS) as BaseLayerKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={baseLayer === key ? "is-active" : ""}
                    onClick={() => setBaseLayer(key)}
                  >
                    {key === "satellite" ? (
                      <Satellite aria-hidden="true" />
                    ) : (
                      <Map aria-hidden="true" />
                    )}
                    <span>{t(BASE_LAYERS[key].labelKey)}</span>
                  </button>
                ))}
              </div>
              <p className="lp-tactical-layers-title">{t("monitoring.lapisan")}</p>
              <div className="lp-tactical-layer-row">
                <button
                  type="button"
                  className={showGeofence ? "is-active" : ""}
                  onClick={() => setShowGeofence((value) => !value)}
                >
                  <ShieldCheck aria-hidden="true" />
                  <span>Geofence</span>
                </button>
                <button
                  type="button"
                  className={showCheckpoints ? "is-active" : ""}
                  onClick={() => setShowCheckpoints((value) => !value)}
                >
                  <MapPin aria-hidden="true" />
                  <span>Checkpoint</span>
                </button>
                <button
                  type="button"
                  className={showPlayback ? "is-active" : ""}
                  onClick={() => setShowPlayback((value) => !value)}
                >
                  <Route aria-hidden="true" />
                  <span>{t("monitoring.jejakRute")}</span>
                </button>
              </div>
              {showPlayback && maxPlayback > 0 ? (
                <label className="lp-tactical-playback">
                  <span className="inline-flex items-center gap-1">
                    <Play aria-hidden="true" />
                    {t("monitoring.ruteProgres", { n: Math.min(playbackIdx, maxPlayback), max: maxPlayback })}
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={maxPlayback}
                    value={Math.min(playbackIdx, maxPlayback)}
                    onChange={(event) => setPlaybackIdx(Number(event.target.value))}
                    aria-label={t("monitoring.sliderRutePatroli")}
                  />
                </label>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            className="lp-tactical-fab"
            onClick={callSupervisor}
            aria-label={t("monitoring.hubungiAria")}
          >
            <Phone aria-hidden="true" />
            <span>
              {t("monitoring.hubungi")}
              <br />
              {t("monitoring.danruKepalaPos")}
            </span>
          </button>

          <div className="lp-android-monitoring-panel-wrap">
            {androidDeviceStatusPanel}
            {androidSosQueuePanel}
          </div>
        </div>

        <section className="lp-android-tactical-sheet" aria-label={t("monitoring.ringkasanPetaSos")}>
          <div className="lp-tactical-badges">
            <span>
              <i className="lp-tactical-badge-dot" aria-hidden="true" />
              {t("monitoring.personelAktif", { n: onlineGuards })}
            </span>
            <span>
              <MapPin aria-hidden="true" />
              {t("monitoring.jumlahCheckpoint", { n: checkpointCount })}
            </span>
          </div>

          <div className="lp-tactical-actions">
            {can("sos.trigger") ? (
              <button
                type="button"
                className="lp-tactical-action lp-tactical-action--sos"
                onClick={() => void triggerSosFromDevice()}

              >
                <AlertTriangle aria-hidden="true" />
                <span>SOS</span>
              </button>
            ) : null}
            <button
              type="button"
              className={`lp-tactical-action ${deviceStatusOpen ? "is-active" : ""}`}
              onClick={() => setDeviceStatusOpen((value) => !value)}
            >
              <Smartphone aria-hidden="true" />
              <span>Status</span>
            </button>
            <button
              type="button"
              className={`lp-tactical-action ${sosQueueOpen ? "is-active" : ""}`}
              onClick={() => setSosQueueOpen((value) => !value)}
            >
              <Radio aria-hidden="true" />
              <span>{t("monitoring.antrean")}</span>
              {activeSosAlerts.length ? <b>{activeSosAlerts.length}</b> : null}
            </button>
          </div>

          {contactError || locationError ? (
            <p className="lp-tactical-error" role="alert">
              {contactError || locationError}
            </p>
          ) : null}

          <div className="lp-tactical-log">
            <div className="lp-tactical-log-head">
              <span>{t("monitoring.aktivitasTerbaru")}</span>
              <span className="lp-tactical-live">Live</span>
            </div>
            <ul>
              {activityEntries.length ? (
                activityEntries.map((entry) => (
                  <li
                    key={entry.id}
                    className={`lp-tactical-log-item lp-tactical-log-item--${entry.tone}`}
                  >
                    <span className="lp-tactical-log-dot" aria-hidden="true" />
                    <span className="lp-tactical-log-copy">
                      <strong>{entry.title}</strong>
                      <span>{entry.detail}</span>
                    </span>
                    <time>{entry.time}</time>
                  </li>
                ))
              ) : (
                <li className="lp-tactical-log-empty">{t("monitoring.belumAdaAktivitas")}</li>
              )}
            </ul>
          </div>

          <p className="lp-tactical-footer">Cakra Guard™</p>
        </section>
      </div>
    );
  }

  return (
    <div className={IS_ANDROID_BUILD ? "lp-android-monitoring" : "space-y-6"}>
      {!IS_ANDROID_BUILD && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-[var(--lp-ink)]">
              {t("monitoring.judulWeb")}
            </h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              {t("monitoring.subWeb")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-[var(--lp-line)] p-0.5">
              <span className="px-1.5 text-sm font-medium text-[var(--lp-ink-soft)]">{t("monitoring.petaLabel")}</span>
              {(Object.keys(BASE_LAYERS) as BaseLayerKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setBaseLayer(key)}
                  className={`rounded-md px-2 py-1 text-sm font-medium cursor-pointer ${
                    baseLayer === key
                      ? "bg-[var(--lp-navy)] text-[var(--lp-surface)]"
                      : "text-[var(--lp-ink-soft)] hover:text-[var(--lp-navy)]"
                  }`}
                >
                  {t(BASE_LAYERS[key].labelKey)}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowGeofence((v) => !v)}
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium cursor-pointer ${
                showGeofence
                  ? "border-[var(--lp-navy)] bg-[var(--lp-line-soft)] text-[var(--lp-safe-ink)]"
                  : "border-[var(--lp-line)] text-[var(--lp-ink-soft)]"
              }`}
            >
              {t("monitoring.layerGeofence")}
            </button>
            <button
              type="button"
              onClick={() => setShowCheckpoints((v) => !v)}
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium cursor-pointer ${
                showCheckpoints
                  ? "border-[var(--lp-navy)] bg-[var(--lp-line-soft)] text-[var(--lp-safe-ink)]"
                  : "border-[var(--lp-line)] text-[var(--lp-ink-soft)]"
              }`}
            >
              {t("monitoring.layerCheckpointQr")}
            </button>
            <button
              type="button"
              onClick={() => setShowPlayback((v) => !v)}
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium cursor-pointer ${
                showPlayback
                  ? "border-[var(--lp-amber)] bg-[var(--lp-surface)] text-[var(--lp-amber-ink)]"
                  : "border-[var(--lp-line)] text-[var(--lp-ink-soft)]"
              }`}
            >
              {t("monitoring.jejakRutePatroli")}
            </button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void shareMyLocation()}
              disabled={locationLoading}
            >
              <Crosshair className="h-4 w-4" aria-hidden="true" />
              <span>{locationLoading ? t("monitoring.mencariGps") : t("monitoring.lokasiSaya")}</span>
            </Button>
            {can("sos.trigger") && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => void triggerSosFromDevice()}

              >
                <AlertTriangle className="h-4 w-4" />
                <span>SOS</span>
              </Button>
            )}
          </div>
          {(locationError || myLocation) && (
            <p
              className={`text-sm ${locationError ? "text-[var(--lp-alert-ink)]" : "text-[var(--lp-ink-soft)]"}`}
              role={locationError ? "alert" : undefined}
            >
              {locationError || t("monitoring.posisiPerangkat", { lokasi: formatDeviceLocation(myLocation!) })}
            </p>
          )}
        </div>
      )}

      <SosHoldButton
        companyId={selectedCompanyId}
        siteId={selectedSiteId || data?.sites[0]?.id || 1}
        hideTrigger
        immediate
        open={sosDialogOpen}
        onOpenChange={setSosDialogOpen}
        onTriggered={() => { void refetch(); }}
      />
      <div
        className={
          IS_ANDROID_BUILD
            ? "lp-android-monitoring-body"
            : "space-y-6"
        }
      >
        {/* Map + Playback */}
        <div className={IS_ANDROID_BUILD ? "lp-android-monitoring-map" : "space-y-4"}>
          <Card className={IS_ANDROID_BUILD ? "lp-android-map-card overflow-hidden" : "overflow-hidden"}>
            <div
              ref={mapContainerRef}
              className={
                IS_ANDROID_BUILD
                  ? "lp-android-map-canvas w-full"
                  : "w-full h-[60vh] min-h-[420px]"
              }
            />
            {maxPlayback > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--lp-line)] px-4 py-3 text-sm">
                <div className="flex items-center gap-2">
                  <Play className="h-3.5 w-3.5 text-[var(--lp-amber-ink)]" />
                  <span className="font-medium">
                    {IS_ANDROID_BUILD ? t("monitoring.ruteLabel") : t("monitoring.playbackRuteHistoris")}
                  </span>
                  <span className="font-mono text-[var(--lp-ink-soft)]">
                    {t("monitoring.titikProgres", { n: Math.min(playbackIdx, maxPlayback), max: maxPlayback })}
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={maxPlayback}
                  value={Math.min(playbackIdx, maxPlayback)}
                  onChange={(e) => setPlaybackIdx(Number(e.target.value))}
                  className="w-48 accent-[var(--lp-amber)]"
                  aria-label={t("monitoring.sliderRute")}
                />
              </div>
            )}
          </Card>

          {/* Guard Telemetry */}
          {IS_ANDROID_BUILD ? (
            <div
              id="android-device-status"
              hidden={!deviceStatusOpen}
              className="lp-android-monitoring-panel"
            >
              <button
                type="button"
                onClick={() => setDeviceStatusOpen(false)}
                aria-label={t("monitoring.tutupStatusPerangkat")}
                className="lp-android-panel-close"
              >
                {t("monitoring.tutup")}
              </button>
              <AndroidCompactCard
                title={t("monitoring.statusPerangkat")}
                description={t("monitoring.jumlahOnline", {
                  online: data?.guards.filter((g) => g.is_online).length ?? 0,
                  total: data?.guards.length ?? 0,
                })}
              >
              {data?.guards.length ? (
                <AndroidCompactList label={t("monitoring.statusPerangkatPetugas")}>
                  {data.guards.map((g) => (
                    <AndroidCompactItem
                      key={g.user_id}
                      title={g.full_name}
                      meta={g.site_name}
                      summary={
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Battery
                            className="h-3.5 w-3.5 text-[var(--lp-safe-ink)]"
                            aria-hidden="true"
                          />
                          {t("monitoring.bateraiNilai", { nilai: g.battery_level === null ? "—" : `${g.battery_level}%` })}
                        </span>
                      }
                      status={
                        <StatusText tone={g.is_online ? "emerald" : "neutral"}>
                          {g.is_online ? "Online" : "Offline"}
                        </StatusText>
                      }
                    >
                      <p>{t("monitoring.aktivitasNilai", { nilai: g.last_activity })}</p>
                      <p>{t("monitoring.updateNilai", { nilai: formatTimestampTz(g.updated_at, timezone) })}</p>
                    </AndroidCompactItem>
                  ))}
                </AndroidCompactList>
              ) : (
                <p className="py-2 text-sm text-[var(--lp-ink-soft)]">
                  {t("monitoring.belumAdaPerangkat")}
                </p>
              )}
              </AndroidCompactCard>
            </div>
          ) : null}
        </div>

        {/* Metrik SOS (Modul 6.6) */}
        {!IS_ANDROID_BUILD && (
          <div className="grid gap-3 md:grid-cols-5">
            <Card><CardContent className="p-4"><p className="text-xs text-[var(--lp-ink-soft)]">{t("monitoring.sosAktif")}</p><p className="text-2xl font-semibold">{sosMetricsQuery.data?.active_count ?? 0}</p></CardContent></Card>
            <Card><CardContent className="p-4"><p className="text-xs text-[var(--lp-ink-soft)]">{t("monitoring.totalSos")}</p><p className="text-2xl font-semibold">{sosMetricsQuery.data?.total ?? 0}</p></CardContent></Card>
            <Card><CardContent className="p-4"><p className="text-xs text-[var(--lp-ink-soft)]">{t("monitoring.rataResponsPertama")}</p><p className="text-2xl font-semibold">{sosMetricsQuery.data?.avg_first_response_seconds ? t("monitoring.detik", { n: Math.round(sosMetricsQuery.data.avg_first_response_seconds) }) : "-"}</p></CardContent></Card>
            <Card><CardContent className="p-4"><p className="text-xs text-[var(--lp-ink-soft)]">{t("monitoring.rataSelesai")}</p><p className="text-2xl font-semibold">{sosMetricsQuery.data?.avg_resolution_seconds ? t("monitoring.detik", { n: Math.round(sosMetricsQuery.data.avg_resolution_seconds) }) : "-"}</p></CardContent></Card>
            <Card><CardContent className="p-4"><p className="text-xs text-[var(--lp-ink-soft)]">{t("monitoring.alarmPalsu")}</p><p className="text-2xl font-semibold">{sosMetricsQuery.data?.false_alarm_count ?? 0}</p></CardContent></Card>
          </div>
        )}

        {!IS_ANDROID_BUILD && (sosMetricsQuery.data?.false_alarms_by_guard?.length ?? 0) > 0 && (
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">{t("monitoring.alarmPalsuPerSatpam")}</CardTitle></CardHeader>
            <CardContent className="pt-0">
              <div className="space-y-1 text-sm">
                {sosMetricsQuery.data.false_alarms_by_guard.map((g: any) => (
                  <div key={g.user_id} className="flex items-center justify-between border-b border-[var(--lp-line)] py-1 last:border-b-0">
                    <span>{g.guard_name}</span>
                    <span className="font-semibold text-[var(--lp-alert-ink)]">{g.false_alarm_count}x</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* SOS Queue & Escalation Panel */}
        <div
          className={IS_ANDROID_BUILD ? "lp-android-monitoring-panel-wrap" : "space-y-6"}
        >
          {IS_ANDROID_BUILD ? (
            <div
              id="android-sos-queue"
              hidden={!sosQueueOpen}
              className="lp-android-monitoring-panel"
            >
              <button
                type="button"
                onClick={() => setSosQueueOpen(false)}
                aria-label={t("monitoring.tutupAntreanSos")}
                className="lp-android-panel-close"
              >
                {t("monitoring.tutup")}
              </button>
              <AndroidCompactCard
                title={t("monitoring.antreanSos")}
                description={t("monitoring.aktifTotal", {
                  aktif: data?.sosAlerts.filter((s) => s.status !== "resolved").length ?? 0,
                  total: data?.sosAlerts.length ?? 0,
                })}
              >
              <div>
                {data?.sosAlerts.length ? (
                  <AndroidCompactList label={t("monitoring.daftarSos")}>
                    {data.sosAlerts.map((sos) => (
                      <AndroidCompactItem
                        key={sos.id}
                        title={sos.guard_name}
                        meta={sos.site_name}
                        status={
                          <StatusText
                            tone={
                              sos.status === "resolved"
                                ? "emerald"
                                : sos.status === "active"
                                  ? "red"
                                  : "amber"
                            }
                          >
                            {sos.status === "active"
                              ? t("monitoring.aktifLv", { level: sos.escalation_level })
                              : sos.status === "acknowledged"
                                ? t("monitoring.diterima")
                                : sos.status === "en_route"
                                  ? t("monitoring.menuju")
                                  : t("monitoring.selesai")}
                          </StatusText>
                        }
                        className={
                          sos.status === "active"
                            ? "border-[var(--lp-alert)] bg-[var(--lp-paper)]"
                            : undefined
                        }
                      >
                        <p>{sos.note}</p>
                        <p className="font-mono text-sm tabular-nums">
                          {formatTimestampTz(sos.created_at, timezone)} · {sos.lat.toFixed(5)},{" "}
                          {sos.lng.toFixed(5)}
                          {sos.accuracy_m !== null && sos.accuracy_m !== undefined
                            ? ` · ±${sos.accuracy_m} m`
                            : ""}
                        </p>
                        {sos.resolution_note ? (
                          <p className="text-[var(--lp-safe-ink)]">
                            {t("monitoring.olehNilai", { nama: sos.resolved_by_name ?? "", catatan: sos.resolution_note })}
                          </p>
                        ) : null}
                        {sos.status !== "resolved" && canHandleSos ? (
                          <div className="space-y-2">
                            <AndroidActions
                              compact
                              actions={[
                                ...(sos.status === "active"
                                  ? [
                                      {
                                        id: `ack-${sos.id}`,
                                        label: t("monitoring.terima"),
                                        tone: "primary" as const,
                                        onClick: () =>
                                          sosMutation.mutate({
                                            id: sos.id,
                                            status: "acknowledged",
                                          }),
                                      },
                                    ]
                                  : []),
                                ...(sos.status === "active" || sos.status === "acknowledged"
                                  ? [
                                      {
                                        id: `enroute-${sos.id}`,
                                        label: t("monitoring.menuju"),
                                        icon: <Navigation className="h-4 w-4" />,
                                        tone: "secondary" as const,
                                        onClick: () =>
                                          sosMutation.mutate({
                                            id: sos.id,
                                            status: "en_route",
                                          }),
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                            <Input
                              className="h-9 text-sm"
                              placeholder={t("monitoring.catatanPlaceholder")}
                              value={resolutionNotes[sos.id] || ""}
                              onChange={(e) =>
                                setResolutionNotes((prev) => ({
                                  ...prev,
                                  [sos.id]: e.target.value,
                                }))
                              }
                            />
                            <AndroidActions
                              compact
                              actions={[
                                {
                                  id: `resolve-${sos.id}`,
                                  label: t("monitoring.selesai"),
                                  icon: <CheckCircle2 className="h-4 w-4" />,
                                  tone: "primary" as const,
                                  fullWidth: true,
                                  onClick: () =>
                                    sosMutation.mutate({
                                      id: sos.id,
                                      status: "resolved",
                                      resolutionNote:
                                        resolutionNotes[sos.id] || "Situasi aman terkendali",
                                    }),
                                },
                              ]}
                            />
                          </div>
                        ) : null}
                      </AndroidCompactItem>
                    ))}
                  </AndroidCompactList>
                ) : (
                  <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("monitoring.belumAdaSos")}</p>
                )}
              </div>
              </AndroidCompactCard>
            </div>
          ) : (
            <Card>
              <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-[var(--lp-alert-ink)]" />
                <span>{t("monitoring.antreanRiwayat")}</span>
              </CardTitle>
              <CardDescription>
                {t("monitoring.eskalasiOtomatis")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-[var(--lp-ink-soft)]" />
                  <Input
                    className="pl-9 h-9 text-sm"
                    placeholder={t("monitoring.cariTiketPlaceholder")}
                    value={sosSearch}
                    onChange={(e) => setSosSearch(e.target.value)}
                  />
                </div>
                <select
                  className="h-9 rounded-md border border-[var(--lp-line)] bg-[var(--lp-surface)] px-3 text-sm font-medium text-[var(--lp-ink)]"
                  value={sosStatusFilter}
                  onChange={(e) => {
                    setSosStatusFilter(e.target.value);
                    setSosPage(1);
                  }}
                >
                  <option value="all">{t("monitoring.semuaStatus")}</option>
                  <option value="active">{t("monitoring.aktif")}</option>
                  <option value="escalated">{t("monitoring.dieskalasi")}</option>
                  <option value="acknowledged">{t("monitoring.diterima")}</option>
                  <option value="en_route">{t("monitoring.menujuLokasi")}</option>
                  <option value="resolved">{t("monitoring.selesai")}</option>
                </select>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    aria-label={t("monitoring.dariTanggal")}
                    className="h-9 rounded-md border border-[var(--lp-line)] bg-[var(--lp-surface)] px-2 text-sm text-[var(--lp-ink)] font-mono"
                    value={sosDateFrom}
                    onChange={(e) => {
                      setSosDateFrom(e.target.value);
                      setSosPage(1);
                    }}
                  />
                  <span className="text-sm text-[var(--lp-ink-soft)]">{t("monitoring.sd")}</span>
                  <input
                    type="date"
                    aria-label={t("monitoring.sampaiTanggal")}
                    className="h-9 rounded-md border border-[var(--lp-line)] bg-[var(--lp-surface)] px-2 text-sm text-[var(--lp-ink)] font-mono"
                    value={sosDateTo}
                    onChange={(e) => {
                      setSosDateTo(e.target.value);
                      setSosPage(1);
                    }}
                  />
                </div>
              </div>

              {/* Desktop: tabel padat dengan scroll internal + header sticky */}
              <div className="hidden md:block overflow-x-auto rounded-lg border border-[var(--lp-line)]">
                <div className="max-h-[480px] overflow-y-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-[var(--lp-line-soft)] text-[var(--lp-ink-soft)] border-b border-[var(--lp-line)]">
                      <tr>
                        <th className="py-2.5 px-3 font-medium">{t("monitoring.noTiket")}</th>
                        <th className="py-2.5 px-3 font-medium">{t("monitoring.waktu")}</th>
                        <th className="py-2.5 px-3 font-medium">{t("monitoring.petugas")}</th>
                        <th className="py-2.5 px-3 font-medium">Site</th>
                        <th className="py-2.5 px-3 font-medium">{t("monitoring.lokasi")}</th>
                        <th className="py-2.5 px-3 font-medium">Status</th>
                        <th className="py-2.5 px-3 font-medium">{t("monitoring.penanganan")}</th>
                        <th className="py-2.5 px-3 font-medium text-right">{t("monitoring.aksi")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--lp-line)]">
                      {sosAlertsQuery.data?.items?.length ? (
                        sosAlertsQuery.data.items.map((sos: any) => {
                          const isOpen = sos.status !== "resolved";
                          return (
                            <tr
                              key={sos.id}
                              onClick={() => focusSosOnMap(sos)}
                              className={`cursor-pointer transition-colors hover:bg-[var(--lp-line-soft)] ${
                                isOpen ? "bg-[var(--lp-paper)]" : ""
                              } ${sos.status === "active" ? "border-l-4 border-l-[var(--lp-alert)]" : ""}`}
                            >
                              <td className="py-2.5 px-3 font-mono text-xs font-semibold text-[var(--lp-navy)] whitespace-nowrap">
                                <span className="inline-flex items-center gap-1">
                                  {sos.ticket_no || `SOS-${sos.id}`}
                                  <button
                                    type="button"
                                    title={t("monitoring.salinTiket")}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void navigator.clipboard
                                        ?.writeText(sos.ticket_no || String(sos.id))
                                        .catch(() => undefined);
                                    }}
                                    className="text-[var(--lp-ink-soft)] hover:text-[var(--lp-ink)]"
                                  >
                                    ⧉
                                  </button>
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-[var(--lp-ink-soft)] whitespace-nowrap">
                                {formatTimestampTz(sos.created_at, timezone)}
                              </td>
                              <td className="py-2.5 px-3">
                                <p className="font-medium text-[var(--lp-ink)]">{sos.guard_name}</p>
                                <p className="text-xs text-[var(--lp-ink-soft)]">
                                  {sos.guard_phone || "-"}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 text-[var(--lp-ink-soft)]">{sos.site_name}</td>
                              <td className="py-2.5 px-3 font-mono text-xs tabular-nums whitespace-nowrap">
                                {Number(sos.lat).toFixed(5)}, {Number(sos.lng).toFixed(5)}
                                {sos.accuracy_m !== null && sos.accuracy_m !== undefined
                                  ? ` · ±${sos.accuracy_m}m`
                                  : ""}
                              </td>
                              <td className="py-2.5 px-3">
                                <StatusText
                                  tone={
                                    sos.status === "resolved"
                                      ? "emerald"
                                      : sos.status === "active"
                                        ? "red"
                                        : "amber"
                                  }
                                >
                                  {sos.status === "active"
                                    ? t("monitoring.aktifLv", { level: sos.escalation_level })
                                    : sos.status === "acknowledged"
                                      ? t("monitoring.diterima")
                                      : sos.status === "en_route"
                                        ? t("monitoring.menuju")
                                        : t("monitoring.selesai")}
                                </StatusText>
                              </td>
                              <td className="py-2.5 px-3 text-xs text-[var(--lp-ink-soft)] max-w-[220px]">
                                {sos.resolution_note ? (
                                  <span className="text-[var(--lp-safe-ink)]">
                                    {sos.resolved_by_name ? `${sos.resolved_by_name}: ` : ""}
                                    {sos.resolution_note}
                                  </span>
                                ) : (
                                  <span className="line-clamp-2">
                                    {sos.note || t("monitoring.menungguPenanganan")}
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <div className="flex items-center justify-end gap-1">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 text-xs"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSosTicketId(sos.id);
                                    }}
                                  >
                                    Detail
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      focusSosOnMap(sos);
                                    }}
                                  >
                                    <Navigation className="h-3 w-3 mr-1" />
                                    <span>{t("monitoring.peta")}</span>
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td
                            colSpan={8}
                            className="py-8 text-center text-sm text-[var(--lp-ink-soft)]"
                          >
                            {sosAlertsQuery.isLoading
                              ? t("monitoring.memuatSos")
                              : t("monitoring.tidakAdaSos")}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile (<768px): kartu ringkas */}
              <div className="md:hidden divide-y divide-[var(--lp-line)] rounded-lg border border-[var(--lp-line)]">
                {sosAlertsQuery.data?.items?.length ? (
                  sosAlertsQuery.data.items.map((sos: any) => {
                    const isOpen = sos.status !== "resolved";
                    return (
                      <div
                        key={sos.id}
                        className={`p-2.5 space-y-1 ${
                          isOpen ? "bg-[var(--lp-paper)]" : ""
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => focusSosOnMap(sos)}
                          className="w-full text-left space-y-1"
                        >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-mono text-[11px] font-semibold text-[var(--lp-navy)]">
                              {sos.ticket_no || `SOS-${sos.id}`}
                            </p>
                            <p className="font-semibold text-sm text-[var(--lp-ink)] truncate">
                              {sos.guard_name}
                            </p>
                            <p className="text-xs text-[var(--lp-ink-soft)] truncate">
                              {sos.site_name}
                            </p>
                          </div>
                          <StatusText
                            tone={
                              sos.status === "resolved"
                                ? "emerald"
                                : sos.status === "active"
                                  ? "red"
                                  : "amber"
                            }
                          >
                            {sos.status === "active"
                              ? t("monitoring.aktifLv", { level: sos.escalation_level })
                              : sos.status === "acknowledged"
                                ? t("monitoring.diterima")
                                : sos.status === "en_route"
                                  ? t("monitoring.menuju")
                                  : t("monitoring.selesai")}
                          </StatusText>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[var(--lp-ink-soft)] font-mono">
                          <span>{formatTimestampTz(sos.created_at, timezone)}</span>
                          <span className="text-[var(--lp-navy)] underline">{t("monitoring.petaPanah")}</span>
                        </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSosTicketId(sos.id)}
                          className="text-[11px] font-semibold text-[var(--lp-navy)] underline"
                        >
                          {t("monitoring.detailTangani")}
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <p className="py-6 text-center text-sm text-[var(--lp-ink-soft)]">
                    {sosAlertsQuery.isLoading ? t("monitoring.memuat") : t("monitoring.tidakAdaSos")}
                  </p>
                )}
              </div>

              {/* Jumlah hasil + paginasi */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1 text-sm text-[var(--lp-ink-soft)]">
                <span>
                  {sosAlertsQuery.data && sosAlertsQuery.data.total > 0
                    ? t("monitoring.menampilkan", {
                        dari: (sosPage - 1) * sosPageSize + 1,
                        sampai: Math.min(sosPage * sosPageSize, sosAlertsQuery.data.total),
                        total: sosAlertsQuery.data.total,
                      })
                    : sosAlertsQuery.isLoading
                      ? t("monitoring.memuat")
                      : t("monitoring.tidakAdaSos")}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={sosPage <= 1 || sosAlertsQuery.isFetching}
                    onClick={() => setSosPage((p) => Math.max(1, p - 1))}
                  >
                    {t("monitoring.sebelumnya")}
                  </Button>
                  <span className="font-mono text-xs">
                    {sosPage} / {sosAlertsQuery.data?.total_pages ?? 1}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      !sosAlertsQuery.data ||
                      sosPage >= sosAlertsQuery.data.total_pages ||
                      sosAlertsQuery.isFetching
                    }
                    onClick={() => setSosPage((p) => p + 1)}
                  >
                    {t("monitoring.berikutnya")}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
          )}

          {/* Status Perangkat Petugas Lapangan (web) */}
          {!IS_ANDROID_BUILD ? (
            <Card>
              <CardHeader>
                <CardTitle>{t("monitoring.statusPerangkatLapangan")}</CardTitle>
                <CardDescription>{t("monitoring.pembaruanGps")}</CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)]">
                    <tr>
                      <th className="py-2 pr-4 font-medium">{t("monitoring.petugas")}</th>
                      <th className="py-2 pr-4 font-medium">Site</th>
                      <th className="py-2 pr-4 font-medium">{t("monitoring.aktivitasTerakhir")}</th>
                      <th className="py-2 pr-4 font-medium">{t("monitoring.baterai")}</th>
                      <th className="py-2 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--lp-line)]">
                    {data?.guards.map((g) => (
                      <tr key={g.user_id} className="hover:bg-[var(--lp-line-soft)]">
                        <td className="py-2.5 pr-4 font-medium">{g.full_name}</td>
                        <td className="py-2.5 pr-4 text-[var(--lp-ink-soft)]">{g.site_name}</td>
                        <td className="py-2.5 pr-4">{g.last_activity}</td>
                        <td className="py-2.5 pr-4 font-mono tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Battery className="h-3.5 w-3.5 text-[var(--lp-safe-ink)]" />
                            {g.battery_level === null ? "—" : `${g.battery_level}%`}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <StatusText tone={g.is_online ? "emerald" : "neutral"}>
                            {g.is_online ? "Online" : "Offline"}
                          </StatusText>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>

      {/* Detail tiket SOS: dipicu dari kartu antrean */}
      <Dialog
        open={sosTicketId !== null}
        onOpenChange={(open) => {
          if (!open) setSosTicketId(null);
        }}
        title={sosTicket?.ticket_no ? t("monitoring.tiketNo", { no: sosTicket.ticket_no }) : t("monitoring.tiketSosId", { id: sosTicket?.id ?? "" })}
        description={sosTicket ? `${sosTicket.guard_name} · ${sosTicket.site_name}` : undefined}
      >
        {sosTicket ? (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusText tone={sosTicket.status === "resolved" ? "emerald" : sosTicket.status === "active" ? "red" : "amber"}>
                {sosTicket.status === "active" ? t("monitoring.aktifLvBulat", { level: sosTicket.escalation_level }) : sosTicket.status === "acknowledged" ? t("monitoring.diterima") : sosTicket.status === "en_route" ? t("monitoring.menujuLokasi") : t("monitoring.selesai")}
              </StatusText>
              <p className="font-semibold text-[var(--lp-ink)]">{sosTicket.guard_name}</p>
              <span className="text-[var(--lp-ink-soft)]">{sosTicket.site_name}</span>
              {sosTicket.emergency_type ? <span className="rounded bg-[var(--lp-line-soft)] px-2 py-0.5 text-xs">{sosTicket.emergency_type}</span> : null}
            </div>
            <p className="text-[var(--lp-ink-soft)]">{sosTicket.note}</p>
            <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" className="underline" onClick={() => focusSosOnMap(sosTicket as any)}>{t("monitoring.bukaLokasiPeta")}</button>
              <a className="underline" href={`https://www.google.com/maps?q=${sosTicket.lat},${sosTicket.lng}`} target="_blank" rel="noreferrer">Google Maps</a>
            </div>
            <p className="font-mono text-sm tabular-nums text-[var(--lp-ink-soft)]">
              {formatTimestampTz(sosTicket.created_at, timezone)} • {sosTicket.lat.toFixed(5)}, {sosTicket.lng.toFixed(5)}
              {sosTicket.accuracy_m !== null && sosTicket.accuracy_m !== undefined ? ` • ±${sosTicket.accuracy_m} m` : ""}
            </p>
            <div className="grid gap-2 md:grid-cols-3 text-xs">
              <div className="rounded border border-[var(--lp-line)] p-2"><div className="text-[var(--lp-ink-soft)]">{t("monitoring.penerima")}</div><div className="font-semibold">{sosDetailQuery.data?.recipient_count ?? sosTicket.recipient_count ?? 0}</div></div>
              <div className="rounded border border-[var(--lp-line)] p-2"><div className="text-[var(--lp-ink-soft)]">{t("monitoring.responsPertama")}</div><div className="font-semibold">{sosTicket.first_response_seconds ? t("monitoring.detik", { n: sosTicket.first_response_seconds }) : (sosDetailQuery.data?.first_response_at ? t("monitoring.ada") : "-")}</div></div>
              <div className="rounded border border-[var(--lp-line)] p-2"><div className="text-[var(--lp-ink-soft)]">{t("monitoring.statusAkhir")}</div><div className="font-semibold">{sosTicket.closure_status || (sosTicket.status === "resolved" ? "resolved" : "-")}</div></div>
            </div>
            {(sosDetailQuery.data?.recipients?.length ?? 0) > 0 ? (
              <div className="rounded border border-[var(--lp-line)] p-2">
                <p className="mb-1 text-xs font-semibold">{t("monitoring.penerimaRespons")}</p>
                <div className="max-h-40 overflow-auto space-y-1">
                  {sosDetailQuery.data.recipients.map((r: any) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 text-xs">
                      <span>{r.name} <span className="text-[var(--lp-ink-soft)]">({r.reason})</span></span>
                      <span className="text-[var(--lp-ink-soft)]">{r.last_action || t("monitoring.menunggu")}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {(sosDetailQuery.data?.responders?.length ?? 0) > 0 ? (
              <div className="rounded border border-[var(--lp-line)] p-2">
                <p className="mb-1 text-xs font-semibold">{t("monitoring.logRespon")}</p>
                <div className="max-h-32 overflow-auto space-y-1 text-xs">
                  {sosDetailQuery.data.responders.map((r: any) => (
                    <div key={r.id}>{r.user_name} — {r.action}{r.response_seconds != null ? ` (${t("monitoring.detik", { n: r.response_seconds })})` : ""}</div>
                  ))}
                </div>
              </div>
            ) : null}
            {sosTicket.evidence_photo_url || sosTicket.evidence_audio_url || sosDetailQuery.data?.evidence_photo_url || sosDetailQuery.data?.evidence_audio_url ? (
              <div className="rounded border border-[var(--lp-line)] p-2 text-xs">
                <p className="mb-1 font-semibold">{t("monitoring.bukti")}</p>
                <div className="flex flex-wrap gap-2">
                  {(sosDetailQuery.data?.evidence_photo_url || sosTicket.evidence_photo_url) ? <a className="underline" href={sosDetailQuery.data?.evidence_photo_url || sosTicket.evidence_photo_url} target="_blank" rel="noreferrer">{t("monitoring.fotoBukti")}</a> : null}
                  {(sosDetailQuery.data?.evidence_audio_url || sosTicket.evidence_audio_url) ? <a className="underline" href={sosDetailQuery.data?.evidence_audio_url || sosTicket.evidence_audio_url} target="_blank" rel="noreferrer">{t("monitoring.audioBukti")}</a> : null}
                </div>
              </div>
            ) : null}
            {sosTicket.resolution_note ? (
              <p className="text-sm text-[var(--lp-safe-ink)]">{t("monitoring.tutupOleh", { nama: sosTicket.resolved_by_name || sosTicket.closed_by_name || "", catatan: sosTicket.resolution_note })}</p>
            ) : null}

            {sosTicket.status !== "resolved" && canHandleSos ? (
              <div className="space-y-2 border-t border-[var(--lp-line)] pt-3">
                {sosTicket.status === "active" ? (
                  <Button
                    size="sm"
                    variant="amber"
                    className="h-9 text-sm"
                    disabled={sosMutation.isPending}
                    onClick={() =>
                      sosMutation.mutate({ id: sosTicket.id, status: "acknowledged" })
                    }
                  >
                    {t("monitoring.terimaSos")}
                  </Button>
                ) : null}
                {sosTicket.status === "active" || sosTicket.status === "acknowledged" ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-9 text-sm"
                    disabled={sosMutation.isPending}
                    onClick={() => sosMutation.mutate({ id: sosTicket.id, status: "en_route" })}
                  >
                    <Navigation className="h-3 w-3" />
                    <span>{t("monitoring.menujuLokasi")}</span>
                  </Button>
                ) : null}
                <div className="space-y-2 rounded border border-[var(--lp-line)] p-2">
                  <p className="text-xs font-semibold">{t("monitoring.tutupSosModul")}</p>
                  <select className="w-full rounded-md border border-[var(--lp-line)] bg-[var(--lp-surface)] px-2 py-2 text-sm" value={closureStatus} onChange={(e) => setClosureStatus(e.target.value as any)}>
                    <option value="handled">{t("monitoring.tertangani")}</option>
                    <option value="false_alarm">{t("monitoring.alarmPalsu")}</option>
                    <option value="forwarded_police">{t("monitoring.diteruskanPolisi")}</option>
                    <option value="forwarded_fire">{t("monitoring.diteruskanDamkar")}</option>
                    <option value="forwarded_medical">{t("monitoring.diteruskanAmbulans")}</option>
                  </select>
                  <Input className="h-10 text-sm" placeholder={t("monitoring.catatanPenyelesaian")} value={resolutionNotes[sosTicket.id] || ""} onChange={(e) => setResolutionNotes((prev) => ({ ...prev, [sosTicket.id]: e.target.value }))} />
                  {sosActionError ? <p className="text-xs text-red-600">{sosActionError}</p> : null}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" className="h-9 text-sm" disabled={sosMutation.isPending} onClick={() => sosMutation.mutate({ id: sosTicket.id, status: "resolved", closureStatus, resolutionNote: resolutionNotes[sosTicket.id] || "Situasi aman terkendali" })}>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{t("monitoring.simpanTutup")}</span>
                    </Button>
                    <Button size="sm" variant="outline" className="h-9 text-sm" disabled={sosCancelMutation.isPending} onClick={() => { const reason = resolutionNotes[sosTicket.id] || ""; if (reason.trim().length < 3) { setSosActionError(t("monitoring.isiAlasanBatal")); return; } sosCancelMutation.mutate({ id: sosTicket.id, reason }); }}>
                      {t("monitoring.batalkanAlarmPalsu")}
                    </Button>
                  </div>
                  <p className="text-[11px] text-[var(--lp-ink-soft)]">{t("monitoring.panggilanCepatInfo")}</p>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

