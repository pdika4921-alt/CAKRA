import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BatteryMedium, MapPin, RefreshCw, Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { getCurrentDeviceLocation } from "@/lib/device-location";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";

type MemberStatus = "online" | "away" | "offline";

interface TeamMember {
  id: number;
  name: string;
  role: string;
  site: string;
  status: MemberStatus;
  on_duty: boolean;
  last_seen: string | null;
  last_activity: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  battery_level: number | null;
  /** Jarak dari posisi GPS Anda, dihitung server (meter). */
  distance_m: number | null;
}

interface TeamResponse {
  members: TeamMember[];
  viewerLocated: boolean;
}

const STATUS_STYLE: Record<MemberStatus, { label: string; border: string; bg: string; dot: string }> = {
  online: { label: "Online", border: "#10b981", bg: "#f0fdf4", dot: "#16a34a" },
  away: { label: "Tidak aktif", border: "#f59e0b", bg: "#fffbeb", dot: "#d97706" },
  offline: { label: "Offline", border: "#cbd5e1", bg: "#f8fafc", dot: "#94a3b8" },
};

function formatDistance(meters: number | null): string | null {
  if (meters == null) return null;
  if (meters < 1000) return `${meters} m`;
  return `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0).replace(".", ",")} km`;
}

function formatLastSeen(iso: string | null, now: number): string {
  if (!iso) return "Belum ada lokasi";
  const diffMin = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return "Baru saja";
  if (diffMin < 60) return `${diffMin} menit lalu`;
  const hours = Math.round(diffMin / 60);
  if (hours < 24) return `${hours} jam lalu`;
  return `${Math.round(hours / 24)} hari lalu`;
}

export default function TeamMapPage() {
  const navigate = useNavigate();
  const { selectedCompanyId, selectedSiteId } = useAuth();
  const [search, setSearch] = useState("");
  const [myLocation, setMyLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Posisi GPS perangkat untuk menghitung jarak ke tiap anggota tim.
  const locate = () => {
    setLocationError(null);
    void getCurrentDeviceLocation()
      .then((loc) => setMyLocation({ lat: loc.lat, lng: loc.lng }))
      .catch((error) =>
        setLocationError(
          error instanceof Error ? error.message : "Lokasi perangkat tidak tersedia.",
        ),
      );
  };

  useEffect(() => {
    locate();
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const teamQuery = useQuery({
    queryKey: ["team-active", selectedCompanyId, selectedSiteId, myLocation?.lat, myLocation?.lng],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      if (myLocation) {
        params.set("lat", String(myLocation.lat));
        params.set("lng", String(myLocation.lng));
      }
      return apiFetch<TeamResponse>(`/api/team/active?${params.toString()}`);
    },
    refetchInterval: 30_000,
  });

  const members = teamQuery.data?.members ?? [];
  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.role.toLowerCase().includes(q) ||
        m.site.toLowerCase().includes(q),
    );
  }, [members, search]);

  const onlineCount = members.filter((m) => m.status === "online").length;
  const onDutyCount = members.filter((m) => m.on_duty).length;

  return (
    <div className={IS_ANDROID_BUILD ? "lp-team-shell" : "p-4"}>
      {IS_ANDROID_BUILD ? (
        <header className="lp-attendance-topbar lp-team-topbar">
          <button
            type="button"
            className="lp-attendance-back"
            aria-label="Kembali"
            onClick={() => navigate(MENU_HOME_PATH)}
          >
            <ArrowLeft aria-hidden="true" />
          </button>
          <h1 className="lp-attendance-title">Aktivitas Tim</h1>
        </header>
      ) : null}
      <Card className="shadow-lg">
        <CardHeader
          className={
            IS_ANDROID_BUILD
              ? "flex flex-col items-stretch gap-3 pb-2"
              : "flex items-center justify-between pb-2"
          }
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="flex items-center">
                <Users className="mr-2 h-4 w-4" aria-hidden="true" /> Anggota Tim
              </CardTitle>
              <p className="mt-1 text-xs text-[var(--lp-ink-soft)]">
                {teamQuery.isSuccess
                  ? `${onlineCount} online · ${onDutyCount} bertugas · ${members.length} terdaftar`
                  : "Memuat data tim…"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                locate();
                void teamQuery.refetch();
              }}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--lp-line)] text-[var(--lp-ink-soft)]"
              aria-label="Perbarui data tim dan lokasi saya"
            >
              <RefreshCw
                className={`h-4 w-4 ${teamQuery.isFetching ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
          </div>
          <Input
            placeholder="Cari nama, jabatan, atau site…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={IS_ANDROID_BUILD ? "w-full" : "w-64"}
            aria-label="Cari anggota tim"
          />
          {locationError || (teamQuery.isSuccess && !teamQuery.data?.viewerLocated) ? (
            <p className="text-xs text-[var(--lp-ink-soft)]" role="status">
              Jarak belum bisa dihitung karena lokasi perangkat Anda tidak tersedia. Aktifkan GPS
              lalu ketuk tombol perbarui.
            </p>
          ) : null}
        </CardHeader>

        <CardContent>
          {teamQuery.isLoading ? (
            <p className="py-6 text-center text-sm text-[var(--lp-ink-soft)]">Memuat anggota tim…</p>
          ) : teamQuery.isError ? (
            <p className="py-6 text-center text-sm text-[var(--lp-alert-ink)]" role="alert">
              {teamQuery.error instanceof Error
                ? teamQuery.error.message
                : "Gagal memuat data tim."}
            </p>
          ) : filteredMembers.length === 0 ? (
            <p className="py-6 text-center text-sm text-[var(--lp-ink-soft)]">
              {members.length ? "Tidak ada anggota yang cocok dengan pencarian." : "Belum ada anggota tim di site ini."}
            </p>
          ) : (
            <ul className="space-y-3" aria-label="Daftar anggota tim">
              {filteredMembers.map((member) => {
                const style = STATUS_STYLE[member.status];
                const distance = formatDistance(member.distance_m);
                return (
                  <li
                    key={member.id}
                    className="flex items-center gap-3 rounded-lg border p-3"
                    style={{ borderColor: style.border, background: style.bg }}
                  >
                    <span
                      className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-sm font-bold text-[var(--lp-ink)]"
                      style={{ border: `2px solid ${style.dot}` }}
                      aria-hidden="true"
                    >
                      {member.name.trim().slice(0, 1).toUpperCase()}
                      <span
                        className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white"
                        style={{ background: style.dot }}
                      />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{member.name}</div>
                      <div className="truncate text-xs text-[var(--lp-ink-soft)]">
                        {member.role} · {member.site}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--lp-ink-soft)]">
                        <span style={{ color: style.dot, fontWeight: 700 }}>{style.label}</span>
                        {" · "}
                        {member.on_duty ? "Bertugas" : "Belum/selesai absen"}
                        {" · "}
                        {formatLastSeen(member.last_seen, now)}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 text-xs">
                      {distance ? (
                        <span
                          className="inline-flex items-center gap-1 font-semibold text-[var(--lp-ink)]"
                          aria-label={`Jarak dari Anda ${distance}`}
                        >
                          <MapPin className="h-3.5 w-3.5 text-green-600" aria-hidden="true" />
                          {distance}
                        </span>
                      ) : (
                        <span className="text-[var(--lp-ink-soft)]">–</span>
                      )}
                      {member.battery_level != null ? (
                        <span
                          className="inline-flex items-center gap-1 text-[var(--lp-ink-soft)]"
                          aria-label={`Baterai ${member.battery_level} persen`}
                        >
                          <BatteryMedium className="h-3.5 w-3.5" aria-hidden="true" />
                          {member.battery_level}%
                        </span>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
