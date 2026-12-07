import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import L from "leaflet";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Clock3,
  Crosshair,
  Layers,
  Loader2,
  MapPin,
  Moon,
  Sun,
  Sunrise,
  Users,
  X,
} from "lucide-react";
import { InfoChip, PickerSheet, PillBadge } from "@/components/map/map-ui";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { getCurrentDeviceLocation } from "@/lib/device-location";
import { jakartaDateIso } from "@/lib/format";
import { triggerSosFromDevice } from "@/lib/sos";
import { IS_ANDROID_BUILD } from "@/lib/platform";

interface MonitoringResponse {
  guards: Array<{
    user_id: number;
    full_name: string;
    role: string;
    site_name: string;
    lat: number;
    lng: number;
    is_online: number;
    battery_level: number | null;
    last_activity: string;
  }>;
  sites: Array<{ id: number; name: string; lat: number; lng: number }>;
  sosAlerts: Array<{
    id: number;
    ticket_no?: string | null;
    guard_name: string;
    site_name: string;
    lat: number;
    lng: number;
    status: string;
    escalation_level: number;
  }>;
}

interface OverviewResponse {
  kpis: {
    guardCount: number;
    onlineGuards: number;
    patrolCompliancePct: number;
    activeSos: number;
  };
  attendanceStats: Array<{ status: string; count: number }>;
}

interface AttendanceResponse {
  logs: Array<{
    id: number;
    user_id: number;
    full_name?: string | null;
    nik?: string | null;
    site_name?: string | null;
    attendance_date: string;
    status?: string | null;
    check_in_at: string;
    check_out_at?: string | null;
    type?: string | null;
  }>;
  leaves?: Array<{
    id: number;
    user_id: number;
    full_name?: string | null;
    site_name?: string | null;
    leave_type?: string | null;
    start_date: string;
    end_date: string;
    status: string;
  }>;
}

type PersonnelFilter = "hadir" | "terlambat" | "izin" | "belum";

const PERSONNEL_LABEL: Record<PersonnelFilter, string> = {
  hadir: "Hadir",
  terlambat: "Terlambat",
  izin: "Izin",
  belum: "Belum Hadir",
};

const STREET_TILES = {
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: "&copy; OpenStreetMap",
};
const SAT_TILES = {
  url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  attribution: "Tiles &copy; Esri",
};

function greetingFor(date: Date) {
  const h = date.getHours();
  if (h >= 4 && h < 11) return { label: "Selamat Pagi", Icon: Sunrise };
  if (h >= 11 && h < 15) return { label: "Selamat Siang", Icon: Sun };
  if (h >= 15 && h < 18) return { label: "Selamat Sore", Icon: Sun };
  return { label: "Selamat Malam", Icon: Moon };
}

/** Contoh: "Sab, 05 Des 2026 · 11:01" */
function shortDateTime(date: Date) {
  const parts = new Intl.DateTimeFormat("id-ID", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).formatToParts(date);
  const pick = (type: string) =>
    (parts.find((p) => p.type === type)?.value ?? "").replace(/\.$/, "");
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${pick("weekday")}, ${pick("day")} ${pick("month")} ${pick("year")} · ${time}`;
}

function fullDateLabel(date: Date) {
  return new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export default function AndroidMapHomePage() {
  const navigate = useNavigate();
  const {
    user,
    sites,
    companies,
    selectedCompanyId,
    setSelectedCompanyId,
    selectedSiteId,
    setSelectedSiteId,
  } = useAuth();

  const [now, setNow] = useState(() => new Date());
  const [mapType, setMapType] = useState<"street" | "satellite">("street");
  const [myLocation, setMyLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [personnelOpen, setPersonnelOpen] = useState(false);
  const [personnelFilter, setPersonnelFilter] = useState<PersonnelFilter>("hadir");
  const [sosConfirmOpen, setSosConfirmOpen] = useState(false);
  const [sosBusy, setSosBusy] = useState(false);
  const [sosError, setSosError] = useState<string | null>(null);
  const [picker, setPicker] = useState<"site" | "company" | null>(null);

  // Sembunyikan menu bawah selama sheet konfirmasi SOS terbuka agar tombol
  // Kirim SOS / Batal tidak tertutup menu navigasi.
  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;
    if (sosConfirmOpen) {
      document.body.dataset.sosSheet = "open";
    } else {
      delete document.body.dataset.sosSheet;
    }
    return () => {
      delete document.body.dataset.sosSheet;
    };
  }, [sosConfirmOpen]);

  // Sembunyikan menu bawah selama daftar personel terbuka agar daftar tidak
  // tertutup menu navigasi.
  useEffect(() => {
    if (!IS_ANDROID_BUILD || !personnelOpen) return;
    document.body.dataset.mapPersonnel = "open";
    return () => {
      delete document.body.dataset.mapPersonnel;
    };
  }, [personnelOpen]);

  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const myMarkerRef = useRef<L.CircleMarker | null>(null);
  const framedRef = useRef("");

  const visibleSites = useMemo(
    () => sites.filter((s) => !selectedCompanyId || s.company_id === selectedCompanyId),
    [sites, selectedCompanyId],
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const liveQuery = useQuery({
    queryKey: ["android-map-home-live", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<MonitoringResponse>(`/api/monitoring/live?${params.toString()}`);
    },
    refetchInterval: 15_000,
  });

  const overviewQuery = useQuery({
    queryKey: ["android-map-home-overview", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      params.set("scope", "today");
      return apiFetch<OverviewResponse>(`/api/dashboard/overview?${params.toString()}`);
    },
    refetchInterval: 30_000,
  });

  const attendanceQuery = useQuery({
    queryKey: ["android-map-home-attendance", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<AttendanceResponse>(`/api/attendance?${params.toString()}`);
    },
    enabled: true,
    refetchInterval: 30_000,
  });

  // Inisialisasi peta sekali.
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current, {
      center: [-6.2, 106.8],
      zoom: 12,
      zoomControl: false,
      attributionControl: true,
    });
    mapRef.current = map;
    tileRef.current = L.tileLayer(STREET_TILES.url, {
      attribution: STREET_TILES.attribution,
      maxZoom: 19,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    requestAnimationFrame(() => map.invalidateSize());
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Ganti basemap.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) map.removeLayer(tileRef.current);
    const config = mapType === "satellite" ? SAT_TILES : STREET_TILES;
    tileRef.current = L.tileLayer(config.url, {
      attribution: config.attribution,
      maxZoom: 19,
    }).addTo(map);
  }, [mapType]);

  // Posisi perangkat sendiri (titik biru). Saat aplikasi dibuka, lokasi hanya
  // dibaca bila izin sudah pernah diberikan, supaya tidak ada pemberitahuan
  // GPS ketika masuk. Izin diminta saat tombol "Lokasi saya" diketuk, atau
  // oleh fitur yang membutuhkannya (absensi, patroli, SOS).
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const status = await navigator.permissions?.query?.({ name: "geolocation" });
        if (status?.state !== "granted") return;
        const loc = await getCurrentDeviceLocation();
        if (active) setMyLocation({ lat: loc.lat, lng: loc.lng });
      } catch {
        // izin belum ada / GPS mati: peta tetap bisa dipakai
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !myLocation) return;
    if (myMarkerRef.current) {
      myMarkerRef.current.setLatLng([myLocation.lat, myLocation.lng]);
    } else {
      myMarkerRef.current = L.circleMarker([myLocation.lat, myLocation.lng], {
        radius: 7,
        color: "#ffffff",
        weight: 2,
        fillColor: "#2563eb",
        fillOpacity: 1,
      })
        .bindTooltip("Lokasi Anda", { direction: "top" })
        .addTo(map);
    }
  }, [myLocation]);

  // Marker site, personel, dan SOS.
  useEffect(() => {
    const map = mapRef.current;
    const group = layerRef.current;
    const data = liveQuery.data;
    if (!map || !group || !data) return;
    group.clearLayers();

    for (const site of data.sites) {
      L.marker([site.lat, site.lng], {
        icon: L.divIcon({
          className: "",
          html: `<span class="lp-map-pin lp-map-pin--site"><span>${site.name
            .replace(/[<>&]/g, "")
            .slice(0, 2)
            .toUpperCase()}</span></span>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
      })
        .bindPopup(`<strong>${site.name}</strong><br/>Site`)
        .addTo(group);
    }

    for (const guard of data.guards) {
      L.marker([guard.lat, guard.lng], {
        icon: L.divIcon({
          className: "",
          html: `<span class="lp-map-pin lp-map-pin--guard ${
            guard.is_online ? "is-online" : ""
          }"><span>${guard.full_name
            .replace(/[<>&]/g, "")
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0])
            .join("")}</span></span>`,
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        }),
      })
        .bindPopup(
          `<strong>${guard.full_name}</strong><br/>${guard.site_name}<br/>${
            guard.is_online ? "Online" : "Offline"
          }${guard.battery_level != null ? ` · Baterai ${guard.battery_level}%` : ""}`,
        )
        .addTo(group);
    }

    for (const sos of data.sosAlerts.filter((s) => s.status !== "resolved")) {
      L.marker([sos.lat, sos.lng], {
        icon: L.divIcon({
          className: "",
          html: `<span class="lp-map-pin lp-map-pin--sos"><span>SOS</span></span>`,
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        }),
        zIndexOffset: 1000,
      })
        .bindPopup(
          `<strong>SOS ${sos.ticket_no ?? ""}</strong><br/>${sos.guard_name} · ${sos.site_name}`,
        )
        .addTo(group);
    }

    const siteKey = `${selectedSiteId ?? "all"}:${data.sites.length}:${data.guards.length}`;
    if (framedRef.current !== siteKey) {
      framedRef.current = siteKey;
      const points: Array<[number, number]> = [
        ...data.sites.map((s) => [s.lat, s.lng] as [number, number]),
        ...data.guards.map((g) => [g.lat, g.lng] as [number, number]),
        ...data.sosAlerts
          .filter((s) => s.status !== "resolved")
          .map((s) => [s.lat, s.lng] as [number, number]),
      ];
      if (myLocation) points.push([myLocation.lat, myLocation.lng]);
      if (points.length) {
        map.fitBounds(L.latLngBounds(points), {
          paddingTopLeft: [18, 190],
          paddingBottomRight: [18, 220],
          maxZoom: 17,
        });
      }
    }
  }, [liveQuery.data, selectedSiteId, myLocation]);

  const stats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of overviewQuery.data?.attendanceStats ?? []) {
      counts.set(item.status, (counts.get(item.status) ?? 0) + item.count);
    }
    const hadir = (counts.get("hadir") ?? 0) + (counts.get("lembur") ?? 0);
    const terlambat = counts.get("terlambat") ?? 0;
    const izin = (counts.get("izin") ?? 0) + (counts.get("sakit") ?? 0);
    const total = overviewQuery.data?.kpis.guardCount ?? 0;
    const belum = Math.max(total - (hadir + terlambat + izin), 0);
    return { hadir, terlambat, izin, belum };
  }, [overviewQuery.data]);

  // Daftar personel untuk sheet statistik. Log absensi API berisi semua
  // tanggal, jadi hanya log hari ini yang dipakai; sisanya dihitung dari
  // daftar personel live agar "Belum Hadir" tetap akurat per site.
  const personnel = useMemo(() => {
    const today = jakartaDateIso();
    const logs = (attendanceQuery.data?.logs ?? []).filter(
      (log) => log.attendance_date === today,
    );
    const leaves = (attendanceQuery.data?.leaves ?? []).filter(
      (leave) =>
        leave.status === "approved" &&
        leave.start_date <= today &&
        leave.end_date >= today,
    );

    const entries: Array<{
      key: string;
      name: string;
      site: string;
      detail: string;
      filter: PersonnelFilter;
    }> = [];
    const handled = new Set<number>();

    for (const log of logs) {
      if (handled.has(log.user_id)) continue;
      handled.add(log.user_id);
      const raw = (log.status || "hadir").toLowerCase();
      const filter: PersonnelFilter =
        raw === "terlambat" ? "terlambat" : raw === "izin" || raw === "sakit" ? "izin" : "hadir";
      const time = new Date(log.check_in_at).toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
      });
      entries.push({
        key: `log-${log.id}`,
        name: log.full_name || `Personel #${log.user_id}`,
        site: log.site_name || "Site",
        detail:
          filter === "izin"
            ? `Izin disetujui${log.check_out_at ? " · sudah kembali" : ""}`
            : `Masuk ${time}${log.check_out_at ? " · sudah keluar" : ""}`,
        filter,
      });
    }

    for (const leave of leaves) {
      if (handled.has(leave.user_id)) continue;
      handled.add(leave.user_id);
      entries.push({
        key: `leave-${leave.id}`,
        name: leave.full_name || `Personel #${leave.user_id}`,
        site: leave.site_name || "Site",
        detail: `Izin ${(leave.leave_type || "disetujui").replace(/_/g, " ")}`,
        filter: "izin",
      });
    }

    for (const guard of liveQuery.data?.guards ?? []) {
      if (handled.has(guard.user_id)) continue;
      handled.add(guard.user_id);
      entries.push({
        key: `guard-${guard.user_id}`,
        name: guard.full_name,
        site: guard.site_name,
        detail: guard.is_online ? "Online · belum absen" : "Belum absen hari ini",
        filter: "belum",
      });
    }

    return entries;
  }, [attendanceQuery.data, liveQuery.data]);

  const personnelList = useMemo(
    () => personnel.filter((item) => item.filter === personnelFilter),
    [personnel, personnelFilter],
  );

  const greeting = greetingFor(now);
  const GreetingIcon = greeting.Icon;
  const firstName = user?.full_name?.trim().split(/\s+/)[0] || "Petugas";
  const selectedSiteName =
    visibleSites.find((s) => s.id === selectedSiteId)?.name ?? "Semua Site";
  const selectedCompanyName =
    companies.find((c) => c.id === selectedCompanyId)?.name ??
    companies[0]?.name ??
    "Perusahaan";

  const focusMe = async () => {
    if (!mapRef.current) return;
    let target = myLocation;
    if (!target) {
      try {
        const loc = await getCurrentDeviceLocation();
        target = { lat: loc.lat, lng: loc.lng };
        setMyLocation(target);
      } catch {
        return;
      }
    }
    mapRef.current?.flyTo([target.lat, target.lng], 17, { duration: 0.6 });
  };

  const handleSos = async () => {
    setSosBusy(true);
    setSosError(null);
    try {
      await triggerSosFromDevice({
        companyId: selectedCompanyId,
        siteId: selectedSiteId || visibleSites[0]?.id || null,
      });
      setSosConfirmOpen(false);
      navigate("/dashboard/monitoring");
    } catch (error) {
      setSosError(error instanceof Error ? error.message : "Gagal memicu SOS.");
    } finally {
      setSosBusy(false);
    }
  };

  return (
    <div className={`lp-map-home ${IS_ANDROID_BUILD ? "is-android" : ""}`}>
      <div ref={mapElRef} className="lp-map-home-canvas" aria-label="Peta monitoring" />

      {/* Header atas: tanpa latar, menumpuk langsung di atas peta */}
      <header className="map-header">
        <div className="map-header-row">
          <div className="map-greeting">
            <p className="map-greeting-eyebrow map-halo-thin">{greeting.label}</p>
            <h1 className="map-greeting-name map-halo">{firstName}</h1>
            <PillBadge
              icon={<Clock3 />}
              ariaLabel={`Tanggal dan jam: ${fullDateLabel(now)}`}
            >
              {shortDateTime(now)}
            </PillBadge>
          </div>
          <span className="map-weather" role="img" aria-label={greeting.label}>
            <GreetingIcon aria-hidden="true" />
          </span>
        </div>

        <div className="map-filter-row">
          <InfoChip
            tone="pink"
            icon={<MapPin />}
            label="Site"
            value={selectedSiteName}
            ariaLabel={`Filter site: ${selectedSiteName}. Ketuk untuk mengganti.`}
            onPress={() => setPicker("site")}
          />
          <InfoChip
            tone="blue"
            icon={<Building2 />}
            label="Perusahaan"
            value={selectedCompanyName}
            ariaLabel={`Perusahaan: ${selectedCompanyName}. Ketuk untuk mengganti.`}
            onPress={() => setPicker("company")}
          />
        </div>
      </header>

      <PickerSheet
        open={picker === "site"}
        title="Pilih Site"
        selected={selectedSiteId ? String(selectedSiteId) : ""}
        options={[
          { value: "", label: "Semua Site" },
          ...visibleSites.map((site) => ({ value: String(site.id), label: site.name })),
        ]}
        onSelect={(value) => setSelectedSiteId(value ? Number(value) : null)}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        open={picker === "company"}
        title="Pilih Perusahaan"
        selected={selectedCompanyId ? String(selectedCompanyId) : ""}
        options={companies.map((c) => ({ value: String(c.id), label: c.name }))}
        onSelect={(value) => {
          if (Number(value) === selectedCompanyId) return;
          setSelectedCompanyId(Number(value));
          setSelectedSiteId(null);
        }}
        onClose={() => setPicker(null)}
      />

      {/* Tombol peta kanan */}
      <div className="lp-map-rail">
        <button
          type="button"
          className="lp-map-rail-btn"
          onClick={() => setMapType((v) => (v === "street" ? "satellite" : "street"))}
          aria-label={mapType === "street" ? "Tampilkan satelit" : "Tampilkan peta jalan"}
        >
          {mapType === "street" ? <Layers aria-hidden="true" /> : <MapPin aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="lp-map-rail-btn"
          onClick={() => void focusMe()}
          aria-label="Lokasi saya"
        >
          <Crosshair aria-hidden="true" />
        </button>
      </div>

      {/* Panel ringkasan kehadiran */}
      <section className="lp-map-sheet" aria-label="Ringkasan kehadiran">
        <div className="lp-map-sheet-head">
          <div>
            <p className="lp-map-sheet-eyebrow map-halo-thin">Ringkasan Kehadiran</p>
            <h2 className="lp-map-sheet-title map-halo">Personel Hari Ini</h2>
          </div>
          <button
            type="button"
            className="lp-map-sheet-link"
            onClick={() => {
              setPersonnelFilter("hadir");
              setPersonnelOpen(true);
            }}
          >
            <Users aria-hidden="true" />
            <span>Lihat Daftar Personel Hadir</span>
            <ArrowRight aria-hidden="true" />
          </button>
        </div>

        <div className="lp-map-stats">
          {[
            { key: "hadir", label: "Hadir", value: stats.hadir, tone: "safe" },
            { key: "terlambat", label: "Terlambat", value: stats.terlambat, tone: "amber" },
            { key: "izin", label: "Izin", value: stats.izin, tone: "info" },
            { key: "belum", label: "Belum Hadir", value: stats.belum, tone: "alert" },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              className={`lp-map-stat lp-map-stat--${item.tone}`}
              onClick={() => {
                setPersonnelFilter(item.key as PersonnelFilter);
                setPersonnelOpen(true);
              }}
            >
              <span className="lp-map-stat-value">
                {overviewQuery.isLoading ? "–" : item.value}
              </span>
              <span className="lp-map-stat-label">{item.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* FAB SOS */}
      <button
        type="button"
        className="lp-map-sos-fab"
        onClick={() => setSosConfirmOpen(true)}
        aria-label="Kirim SOS"
      >
        <SirenGlyph />
        <span>SOS</span>
      </button>

      {/* Daftar personel sesuai kartu statistik yang diketuk */}
      {personnelOpen ? (
        <div
          className="lp-map-modal"
          role="dialog"
          aria-modal="true"
          aria-label={`Daftar personel ${PERSONNEL_LABEL[personnelFilter]}`}
        >
          <button
            type="button"
            className="lp-map-modal-backdrop"
            aria-label="Tutup"
            onClick={() => setPersonnelOpen(false)}
          />
          <div className="lp-map-modal-card lp-map-personnel">
            <div className="lp-map-modal-head">
              <div>
                <p className="lp-map-sheet-eyebrow">Daftar Personel</p>
                <h3>{PERSONNEL_LABEL[personnelFilter]}</h3>
              </div>
              <button type="button" aria-label="Tutup" onClick={() => setPersonnelOpen(false)}>
                <X aria-hidden="true" />
              </button>
            </div>
            <div className="lp-map-personnel-tabs" role="tablist" aria-label="Filter status">
              {(Object.keys(PERSONNEL_LABEL) as PersonnelFilter[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={personnelFilter === key}
                  className={personnelFilter === key ? "is-active" : ""}
                  onClick={() => setPersonnelFilter(key)}
                >
                  {PERSONNEL_LABEL[key]}
                </button>
              ))}
            </div>
            <div className="lp-map-personnel-list">
              {attendanceQuery.isLoading ? (
                <p className="lp-map-personnel-empty">Memuat data personel…</p>
              ) : personnelList.length === 0 ? (
                <p className="lp-map-personnel-empty">
                  Tidak ada personel berstatus {PERSONNEL_LABEL[personnelFilter].toLowerCase()}.
                </p>
              ) : (
                personnelList.map((person) => (
                  <div key={person.key} className="lp-map-personnel-item">
                    <span className="lp-map-personnel-avatar" aria-hidden="true">
                      {person.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="lp-map-personnel-copy">
                      <strong>{person.name}</strong>
                      <small>{person.site}</small>
                    </span>
                    <span className={`lp-map-personnel-status is-${person.filter}`}>
                      {person.detail}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Konfirmasi SOS — satu layar penuh, tidak bisa ditutup dengan klik
          latar. Hanya tombol Batal atau Kirim SOS yang menutup sheet. */}
      {sosConfirmOpen ? (
        <div
          className="lp-map-modal lp-map-sos-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="Konfirmasi SOS"
        >
          <div className="lp-map-modal-card lp-map-sos-confirm">
            <div className="lp-map-sos-confirm-icon" aria-hidden="true">
              <AlertTriangle />
            </div>
            <div className="lp-map-modal-head">
              <h3>Kirim SOS?</h3>
            </div>
            <p className="lp-map-modal-sub">
              Alarm akan dikirim ke petugas dan admin terdekat beserta lokasi perangkat Anda.
              Alarm berbunyi terus sampai ada yang merespon.
            </p>
            {sosError ? (
              <p className="lp-map-modal-error" role="alert">
                {sosError}
              </p>
            ) : null}
            <div className="lp-map-sos-actions">
              <button
                type="button"
                className="lp-map-sos-cancel"
                onClick={() => setSosConfirmOpen(false)}
              >
                Batal
              </button>
              <button
                type="button"
                className="lp-map-sos-send"
                onClick={() => void handleSos()}
                disabled={sosBusy}
              >
                {sosBusy ? <Loader2 className="lp-otp-spin" aria-hidden="true" /> : null}
                {sosBusy ? "Mengirim…" : "Kirim SOS"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SirenGlyph() {
  return (
    <span className="lp-map-sos-glyph" aria-hidden="true">
      <AlertTriangle />
    </span>
  );
}
