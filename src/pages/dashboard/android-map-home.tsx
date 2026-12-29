import { CincinMuat } from "@/components/ui/progress-ring";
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
  MapPin,
  Moon,
  Search,
  Sun,
  Sunrise,
  Users,
  X,
} from "lucide-react";
import { InfoChip, PickerSheet, PillBadge } from "@/components/map/map-ui";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { lintasPt } from "@/lib/rbac";
import { getCurrentDeviceLocation } from "@/lib/device-location";
import { SosHoldButton } from "@/components/sos/SosHoldButton";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { localeAktif, useBahasa, type KunciTeks } from "@/lib/bahasa";
import {
  KartuPersonel,
  labelStatusPersonel,
  LegendaPersonel,
  labelJadwal,
  labelWaktuAbsen,
  type StatusPersonel,
} from "@/components/personel/kartu-personel";
import "@/personel.css";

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

interface PersonelHarian {
  userId: number;
  nama: string;
  idPegawai: string | null;
  peran: string;
  site: string | null;
  fotoUrl: string | null;
  status: StatusPersonel;
  tanggal: string;
  shiftNama: string | null;
  shiftMulai: string | null;
  shiftSelesai: string | null;
  absenMasuk: string | null;
  absenKeluar: string | null;
  menitTerlambat: number | null;
  detailDisembunyikan: boolean;
}

interface ResponsPersonelHarian {
  tanggal: string;
  bolehLihatDetail: boolean;
  ringkas: {
    total: number;
    hadir: number;
    terlambat: number;
    selesai: number;
    izin: number;
    belum: number;
  };
  personel: PersonelHarian[];
}

/**
   Saringan status pada sheet personel.

   "hadir_semua" dipakai saat kartu statistik "Hadir" diketuk: yang dimaksud
   admin adalah semua yang sudah masuk hari ini, termasuk yang sudah pulang.
*/
type SaringPersonel = "semua" | "hadir_semua" | StatusPersonel;

/** Kunci kamus label saringan; diterjemahkan saat render. */
const LABEL_SARING_PERSONEL: Record<SaringPersonel, KunciTeks> = {
  semua: "peta.semua",
  hadir_semua: "peta.hadirSemua",
  hadir: "peta.tepatWaktu",
  terlambat: "peta.terlambat",
  selesai: "peta.selesai",
  izin: "peta.izin",
  belum: "peta.belumAbsen",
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
  if (h >= 4 && h < 11) return { label: "peta.selamatPagi" as KunciTeks, Icon: Sunrise };
  if (h >= 11 && h < 15) return { label: "peta.selamatSiang" as KunciTeks, Icon: Sun };
  if (h >= 15 && h < 18) return { label: "peta.selamatSore" as KunciTeks, Icon: Sun };
  return { label: "peta.selamatMalam" as KunciTeks, Icon: Moon };
}

/** Contoh: "Sab, 05 Des 2026 · 11:01" */
function shortDateTime(date: Date) {
  const parts = new Intl.DateTimeFormat(localeAktif(), {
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
  return new Intl.DateTimeFormat(localeAktif(), {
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
  const { t, bahasa } = useBahasa();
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
  const [personnelFilter, setPersonnelFilter] = useState<SaringPersonel>("hadir_semua");
  const [cariPersonel, setCariPersonel] = useState("");
  const [saringSitePersonel, setSaringSitePersonel] = useState("semua");
  const [sosDialogOpen, setSosDialogOpen] = useState(false);
  const [picker, setPicker] = useState<"site" | "company" | null>(null);
  /**
   * Khusus super admin: peta menampilkan SEMUA PT sekaligus (bawaan), atau
   * satu PT bila dipilih. Disimpan lokal di halaman ini supaya pilihan PT
   * global (dipakai menu lain seperti Tambah Banyak) tidak berubah jadi "semua".
   */
  const superAdmin = lintasPt(user?.role);
  const [petaSemuaPt, setPetaSemuaPt] = useState(superAdmin);
  const semuaPt = superAdmin && petaSemuaPt;
  /** Nilai companyId untuk API peta: "semua" atau id PT terpilih. */
  const ptKueri = semuaPt ? "semua" : selectedCompanyId ? String(selectedCompanyId) : "";

  // Sembunyikan menu bawah selama dialog SOS terbuka.
  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;
    if (sosDialogOpen) {
      document.body.dataset.sosSheet = "open";
    } else {
      delete document.body.dataset.sosSheet;
    }
    return () => {
      delete document.body.dataset.sosSheet;
    };
  }, [sosDialogOpen]);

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
  /**
   * Tinggi kartu "Personel Hari Ini" diukur saat berjalan dan dibagikan
   * lewat --map-sheet-tinggi, supaya tulisan atribusi Leaflet bisa diletakkan
   * tepat di atas kartu tanpa menebak tingginya (isi kartu berubah mengikuti
   * jumlah kolom dan skala huruf perangkat).
   */
  const sheetRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const ukur = () => {
      document.documentElement.style.setProperty(
        "--map-sheet-tinggi",
        `${Math.round(el.getBoundingClientRect().height)}px`,
      );
    };
    ukur();
    const amati = new ResizeObserver(ukur);
    amati.observe(el);
    return () => {
      amati.disconnect();
      document.documentElement.style.removeProperty("--map-sheet-tinggi");
    };
  }, []);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const myMarkerRef = useRef<L.CircleMarker | null>(null);
  const framedRef = useRef("");

  const visibleSites = useMemo(
    () => sites.filter((s) => semuaPt || !selectedCompanyId || s.company_id === selectedCompanyId),
    [sites, selectedCompanyId, semuaPt],
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const liveQuery = useQuery({
    queryKey: ["android-map-home-live", ptKueri, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (ptKueri) params.set("companyId", ptKueri);
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<MonitoringResponse>(`/api/monitoring/live?${params.toString()}`);
    },
    refetchInterval: 15_000,
  });

  const overviewQuery = useQuery({
    queryKey: ["android-map-home-overview", ptKueri, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      params.set("scope", "today");
      return apiFetch<OverviewResponse>(`/api/dashboard/overview?${params.toString()}`);
    },
    refetchInterval: 30_000,
  });

  /**
   * Satu sumber untuk kartu statistik DAN isi sheet personel.
   *
   * Sebelumnya keduanya memakai sumber berbeda (/api/dashboard/overview untuk
   * angka, /api/attendance untuk daftar), sehingga angka di kartu bisa tidak
   * sama dengan jumlah baris yang terbuka di sheet.
   */
  const personelQuery = useQuery({
    queryKey: ["android-map-personel-harian", ptKueri, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (ptKueri) params.set("companyId", ptKueri);
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<ResponsPersonelHarian>(`/api/personel/harian?${params.toString()}`);
    },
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
        .bindTooltip(t("peta.lokasiAnda"), { direction: "top" })
        .addTo(map);
    }
    myMarkerRef.current.setTooltipContent(t("peta.lokasiAnda"));
  }, [myLocation, bahasa]);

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
          }${guard.battery_level != null ? ` · ${t("peta.baterai", { persen: guard.battery_level })}` : ""}`,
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
  }, [liveQuery.data, selectedSiteId, myLocation, bahasa]);

  /** Angka kartu statistik; diambil dari daftar personel yang sama. */
  const stats = useMemo(() => {
    const r = personelQuery.data?.ringkas;
    return {
      hadir: (r?.hadir ?? 0) + (r?.selesai ?? 0),
      terlambat: r?.terlambat ?? 0,
      izin: r?.izin ?? 0,
      belum: r?.belum ?? 0,
      total: r?.total ?? 0,
    };
  }, [personelQuery.data]);

  /** Site yang bisa dipilih di sheet; hanya yang benar-benar muncul di daftar. */
  const sitePersonel = useMemo(() => {
    const daftar = new Set<string>();
    for (const p of personelQuery.data?.personel ?? []) if (p.site) daftar.add(p.site);
    return Array.from(daftar).sort((a, b) => a.localeCompare(b, "id"));
  }, [personelQuery.data]);

  const personnelList = useMemo(() => {
    const kunci = cariPersonel.trim().toLowerCase();
    return (personelQuery.data?.personel ?? []).filter((orang) => {
      if (personnelFilter === "hadir_semua") {
        if (orang.status !== "hadir" && orang.status !== "selesai") return false;
      } else if (personnelFilter !== "semua" && orang.status !== personnelFilter) {
        return false;
      }
      if (saringSitePersonel !== "semua" && (orang.site ?? "") !== saringSitePersonel) return false;
      if (!kunci) return true;
      return (
        orang.nama.toLowerCase().includes(kunci) ||
        (orang.idPegawai ?? "").toLowerCase().includes(kunci) ||
        (orang.site ?? "").toLowerCase().includes(kunci)
      );
    });
  }, [personelQuery.data, personnelFilter, saringSitePersonel, cariPersonel]);

  const greeting = greetingFor(now);
  const greetingLabel = t(greeting.label);
  const GreetingIcon = greeting.Icon;
  const firstName = user?.full_name?.trim().split(/\s+/)[0] || t("peta.petugas");
  const selectedSiteName =
    visibleSites.find((s) => s.id === selectedSiteId)?.name ?? t("peta.semuaSite");
  const selectedCompanyName = semuaPt
    ? t("peta.semuaPt")
    : companies.find((c) => c.id === selectedCompanyId)?.name ??
      companies[0]?.name ??
      t("peta.perusahaan");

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

  // Modul 6: SOS memakai dialog tahan-3-detik.
  const handleSos = async () => { setSosDialogOpen(true); };

  return (
    <div className={`lp-map-home ${IS_ANDROID_BUILD ? "is-android" : ""}`}>
      <SosHoldButton
        companyId={selectedCompanyId}
        siteId={selectedSiteId || liveQuery.data?.sites[0]?.id || 1}
        hideTrigger
        open={sosDialogOpen}
        onOpenChange={setSosDialogOpen}
        onTriggered={() => { void liveQuery.refetch(); void overviewQuery.refetch(); }}
      />
      <div ref={mapElRef} className="lp-map-home-canvas" aria-label={t("peta.petaMonitoring")} />

      {/* Header atas: tanpa latar, menumpuk langsung di atas peta */}
      <header className="map-header">
        <div className="map-header-row">
          <div className="map-greeting">
            <p className="map-greeting-eyebrow map-halo-thin">{greetingLabel}</p>
            <h1 className="map-greeting-name map-halo">{firstName}</h1>
            <PillBadge
              icon={<Clock3 />}
              ariaLabel={t("peta.tanggalJam", { waktu: fullDateLabel(now) })}
            >
              {shortDateTime(now)}
            </PillBadge>
          </div>
          <span className="map-weather" role="img" aria-label={greetingLabel}>
            <GreetingIcon aria-hidden="true" />
          </span>
        </div>

        <div className="map-filter-row">
          <InfoChip
            tone="pink"
            icon={<MapPin />}
            label="Site"
            value={selectedSiteName}
            ariaLabel={t("peta.filterSiteAria", { nama: selectedSiteName })}
            onPress={() => setPicker("site")}
          />
          <InfoChip
            tone="blue"
            icon={<Building2 />}
            label={t("peta.perusahaan")}
            value={selectedCompanyName}
            ariaLabel={t("peta.perusahaanAria", { nama: selectedCompanyName })}
            onPress={() => setPicker("company")}
          />
        </div>
      </header>

      <PickerSheet
        open={picker === "site"}
        title={t("peta.pilihSite")}
        selected={selectedSiteId ? String(selectedSiteId) : ""}
        options={[
          { value: "", label: t("peta.semuaSite") },
          ...visibleSites.map((site) => ({
            value: String(site.id),
            // Mode semua PT: nama site bisa kembar antar-PT, jadi sertakan PT-nya.
            label: semuaPt
              ? `${site.name} · ${companies.find((c) => c.id === site.company_id)?.name ?? "-"}`
              : site.name,
          })),
        ]}
        onSelect={(value) => setSelectedSiteId(value ? Number(value) : null)}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        open={picker === "company"}
        title={t("peta.pilihPerusahaan")}
        selected={semuaPt ? "semua" : selectedCompanyId ? String(selectedCompanyId) : ""}
        options={[
          ...(superAdmin ? [{ value: "semua", label: t("peta.semuaPt") }] : []),
          ...companies.map((c) => ({ value: String(c.id), label: c.name })),
        ]}
        onSelect={(value) => {
          if (value === "semua") {
            if (semuaPt) return;
            setPetaSemuaPt(true);
            setSelectedSiteId(null);
            return;
          }
          if (!semuaPt && Number(value) === selectedCompanyId) return;
          setPetaSemuaPt(false);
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
          aria-label={mapType === "street" ? t("peta.tampilkanSatelit") : t("peta.tampilkanPetaJalan")}
        >
          {mapType === "street" ? <Layers aria-hidden="true" /> : <MapPin aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="lp-map-rail-btn"
          onClick={() => void focusMe()}
          aria-label={t("peta.lokasiSaya")}
        >
          <Crosshair aria-hidden="true" />
        </button>
      </div>

      {/* Panel ringkasan kehadiran */}
      <section ref={sheetRef} className="lp-map-sheet" aria-label={t("peta.ringkasanKehadiranAria")}>
        <div className="lp-map-sheet-head">
          <div>
            <p className="lp-map-sheet-eyebrow map-halo-thin">{t("peta.ringkasanKehadiran")}</p>
            <h2 className="lp-map-sheet-title map-halo">{t("peta.personelHariIni")}</h2>
          </div>
          <button
            type="button"
            className="lp-map-sheet-link"
            onClick={() => {
              setPersonnelFilter("hadir_semua");
              setPersonnelOpen(true);
            }}
          >
            <Users aria-hidden="true" />
            <span>{t("peta.lihatDaftarHadir")}</span>
            <ArrowRight aria-hidden="true" />
          </button>
        </div>

        <div className="lp-map-stats">
          {[
            { key: "hadir_semua", label: t("peta.hadir"), value: stats.hadir, tone: "safe" },
            { key: "terlambat", label: t("peta.terlambat"), value: stats.terlambat, tone: "amber" },
            { key: "izin", label: t("peta.izin"), value: stats.izin, tone: "info" },
            { key: "belum", label: t("peta.belumHadir"), value: stats.belum, tone: "alert" },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              className={`lp-map-stat lp-map-stat--${item.tone}`}
              onClick={() => {
                setPersonnelFilter(item.key as SaringPersonel);
                setPersonnelOpen(true);
              }}
            >
              <span className="lp-map-stat-value">
                {personelQuery.isLoading ? "–" : item.value}
              </span>
              <span className="lp-map-stat-label">{item.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* FAB SOS */}
      {!personnelOpen && picker === null && (
        <button
          type="button"
          className="lp-map-sos-fab"
          onClick={() => { try { const Ctx=(window as any).AudioContext||(window as any).webkitAudioContext; if(Ctx){ const ctx=new Ctx(); const o=ctx.createOscillator(); const g=ctx.createGain(); o.type='sawtooth'; o.connect(g); g.connect(ctx.destination); const now=ctx.currentTime; g.gain.setValueAtTime(0.0001,now); g.gain.exponentialRampToValueAtTime(0.7,now+0.05); for(let t=0;t<4;t+=0.4){ o.frequency.setValueAtTime(700,now+t); o.frequency.linearRampToValueAtTime(1400,now+t+0.2); o.frequency.linearRampToValueAtTime(700,now+t+0.4);} g.gain.exponentialRampToValueAtTime(0.0001,now+4); o.start(now); o.stop(now+4.05); o.onended=()=>{try{ctx.close();}catch{}} } } catch {} try{(navigator as any).vibrate?.([200,80,200,80,400]);}catch{} setSosDialogOpen(true); }}
          aria-label={t("peta.kirimSos")}
        >
          <SirenGlyph />
          <span>SOS</span>
        </button>
      )}

      {/*
        Sheet "Daftar Personel Hadir".

        Susunannya mengikuti model yang diminta: kepala merah + jumlah,
        pencarian nama/ID, dua saringan (status & site), legenda warna, lalu
        kartu berisi foto, ID, nama, site, jam shift, dan jam absen.
      */}
      {personnelOpen ? (
        <div
          className="lp-map-modal"
          role="dialog"
          aria-modal="true"
          aria-label={t("peta.daftarPersonelHadirAria")}
        >
          <button
            type="button"
            className="lp-map-modal-backdrop"
            aria-label={t("peta.tutup")}
            onClick={() => setPersonnelOpen(false)}
          />
          <div className="lp-map-modal-card lp-map-personnel">
            <div className="lp-map-personnel-head">
              <Users aria-hidden="true" />
              <div>
                <h3>{t("peta.daftarPersonelHadir")}</h3>
                <p>{t("peta.dariPersonel", { jumlah: personnelList.length, total: stats.total })}</p>
              </div>
              <button type="button" aria-label={t("peta.tutup")} onClick={() => setPersonnelOpen(false)}>
                <X aria-hidden="true" />
              </button>
            </div>

            <div className="lp-map-personnel-alat">
              <label className="lp-personel-cari">
                <Search aria-hidden="true" />
                <input
                  value={cariPersonel}
                  onChange={(e) => setCariPersonel(e.target.value)}
                  placeholder={t("peta.cariNamaId")}
                  aria-label={t("peta.cariPersonelAria")}
                />
              </label>
              <div className="lp-personel-saring">
                <select
                  value={personnelFilter}
                  onChange={(e) => setPersonnelFilter(e.target.value as SaringPersonel)}
                  aria-label={t("peta.saringStatus")}
                >
                  {(Object.keys(LABEL_SARING_PERSONEL) as SaringPersonel[]).map((key) => (
                    <option key={key} value={key}>
                      {t(LABEL_SARING_PERSONEL[key])}
                    </option>
                  ))}
                </select>
                <select
                  value={saringSitePersonel}
                  onChange={(e) => setSaringSitePersonel(e.target.value)}
                  aria-label={t("peta.saringSite")}
                >
                  <option value="semua">Site ID</option>
                  {sitePersonel.map((nama) => (
                    <option key={nama} value={nama}>
                      {nama}
                    </option>
                  ))}
                </select>
              </div>
              <LegendaPersonel status={["hadir", "terlambat", "selesai"]} />
            </div>

            <div className="lp-personel-daftar lp-map-personnel-list">
              {personelQuery.isLoading ? (
                <p className="lp-personel-kosong"><CincinMuat />{t("peta.memuatPersonel")}</p>
              ) : personnelList.length === 0 ? (
                <p className="lp-personel-kosong">
                  {t("peta.tidakAdaPersonel", {
                    status: t(LABEL_SARING_PERSONEL[personnelFilter]).toLowerCase(),
                  })}
                </p>
              ) : (
                personnelList.map((orang) => (
                  <KartuPersonel
                    key={orang.userId}
                    nama={orang.nama}
                    idPegawai={orang.idPegawai}
                    site={orang.site}
                    fotoUrl={orang.fotoUrl}
                    status={orang.status}
                    lencana={
                      orang.status === "terlambat"
                        ? orang.menitTerlambat
                          ? t("peta.lencanaTerlambatMenit", { menit: orang.menitTerlambat })
                          : t("peta.lencanaTerlambat")
                        : orang.status === "belum"
                          ? t("peta.lencanaBelumAbsen")
                          : orang.status === "izin"
                            ? t("peta.lencanaIzin")
                            : labelStatusPersonel(orang.status).toUpperCase()
                    }
                    catatan={
                      orang.detailDisembunyikan
                        ? t("peta.catatanJamRekan")
                        : null
                    }
                    rincian={[
                      {
                        ikon: "shift-masuk",
                        label: t("peta.shiftMasuk"),
                        nilai: labelJadwal(orang.tanggal, orang.shiftMulai),
                      },
                      {
                        ikon: "shift-keluar",
                        label: t("peta.shiftKeluar"),
                        nilai: labelJadwal(orang.tanggal, orang.shiftSelesai),
                      },
                      {
                        ikon: "absen-masuk",
                        label: t("peta.absenMasuk"),
                        nilai: labelWaktuAbsen(orang.absenMasuk),
                      },
                      {
                        ikon: "absen-keluar",
                        label: t("peta.absenKeluar"),
                        nilai: labelWaktuAbsen(orang.absenKeluar),
                      },
                    ]}
                  />
                ))
              )}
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

