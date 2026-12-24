import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Check, Clock, Database, Download, Headset, MapPin, Pencil, Play, Plus, RefreshCw, ScanFace, ScrollText, Settings as SettingsIcon, ShieldCheck, Siren, SlidersHorizontal, Smartphone, Trash2, Type, UserCheck, Users, Wrench, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import {
  AndroidCompactCard,
  AndroidCompactItem,
  AndroidCompactList,
  AndroidPageHeader,
} from "@/components/dashboard/android-compact";
import {
  AndroidActions,
  type AndroidActionItem,
} from "@/components/dashboard/android-controls";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";
import TieredSettingsPanel from "@/components/settings/tiered-settings-panel";
import {
  formatDeviceLocation,
  getCurrentDeviceLocation,
  type DeviceLocation,
} from "@/lib/device-location";
import { formatTimestampTz, ROLE_LABELS } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import RbacSettingsPanel from "@/pages/dashboard/rbac-settings";
import PanelMasterShift from "@/components/settings/panel-master-shift";
import PanelPerangkatSesi from "@/components/settings/panel-perangkat-sesi";
import PanelCustomerService from "@/components/settings/panel-customer-service";
import DialogTambahBanyak from "@/components/settings/dialog-tambah-banyak";
import PanelPerbaikan from "@/components/settings/panel-perbaikan";
import PanelPembaruan from "@/components/settings/panel-pembaruan";
import {
  DEFAULT_SOS_ALARM_SETTINGS,
  normalizeSosAlarmSettings,
  previewSosAlarmTone,
  SOS_ALARM_TONES,
  useSosAlarmSettingsQuery,
  type SosAlarmSettings,
} from "@/lib/use-sos-alarm";
import {
  applyDisplayScale,
  DISPLAY_SCALES,
  readDisplayScale,
  type DisplayScaleId,
} from "@/lib/display-prefs";

interface AdminUser {
  id: number;
  full_name: string;
  nik: string;
  raw_nik?: string;
  email: string;
  phone?: string;
  role: string;
  site_id: number | null;
  site_name?: string;
  ptkp_status: string;
  base_salary: number;
  approval_status: "approved" | "pending" | "rejected";
  is_active: number;
  device_model?: string;
  device_fingerprint?: string;
  face_enrolled?: number;
  absen_bebas?: number;
}

interface EditUserForm {
  id: number;
  fullName: string;
  nik: string;
  email: string;
  phone: string;
  role: string;
  siteId: string;
  ptkpStatus: string;
  baseSalary: string;
  approvalStatus: "approved" | "pending" | "rejected";
  isActive: boolean;
  password: string;
  /** Hanya dikirim oleh Super Admin. */
  absenBebas?: boolean;
}

interface AdminOverviewResponse {
  users: AdminUser[];
  sites: Array<{
    id: number;
    code: string;
    name: string;
    address: string;
    timezone: string;
    lat: number;
    lng: number;
    geofence_radius_m: number;
    location_source?: string | null;
  }>;
  auditLogs: Array<{
    id: number;
    actor_name: string;
    action: string;
    entity_type: string;
    details: string;
    created_at: string;
  }>;
  roleLabels?: Record<string, string>;
}

export default function SettingsPage() {
  const { user, companies, sites: semuaSite, selectedCompanyId, timezone, refreshProfile, can } = useAuth();
  const { t } = useBahasa();
  const qc = useQueryClient();

  const canManageRbac = can("rbac.manage");
  const canViewSettings = can("settings.view") || can("settings.manage");
  // Modul 2 — master shift & jam kerja.
  const canViewShift = can("shifts.view") || can("shifts.manage");
  // Modul 7 — pengelolaan CS, bot Telegram & FAQ.
  const canManageCs = can("cs.manage");
  const [tab, setTab] = useState<
    | "users"
    | "sites"
    | "audit"
    | "alarm"
    | "postgres"
    | "rbac"
    | "perangkat"
    | "shift"
    | "cs"
    | "tiered"
    | "perbaikan"
    | "pembaruan"
    | "tampilan"
  >("users");
  const [newUserOpen, setNewUserOpen] = useState(false);
  const [tambahBanyakOpen, setTambahBanyakOpen] = useState(false);
  const [uName, setUName] = useState("");
  const [uNik, setUNik] = useState("");
  const [uEmail, setUEmail] = useState("");
  const [uPass, setUPass] = useState("");
  const [uRole, setURole] = useState("guard");
  const [uSiteId, setUSiteId] = useState("1");
  const [editingUser, setEditingUser] = useState<EditUserForm | null>(null);
  const [actionError, setActionError] = useState("");
  const [displayScale, setDisplayScale] = useState<DisplayScaleId>(() => readDisplayScale());

  // Nada dering alarm SOS: hanya super admin yang boleh mengubah.
  const isSuperAdmin = user?.role === "super_admin";
  const {
    settings: alarmSettings,
    setSettings: setAlarmSettings,
    loading: alarmLoading,
    error: alarmLoadError,
  } = useSosAlarmSettingsQuery();
  const [alarmForm, setAlarmForm] = useState<SosAlarmSettings>(DEFAULT_SOS_ALARM_SETTINGS);
  const [alarmBusy, setAlarmBusy] = useState(false);
  const [alarmError, setAlarmError] = useState("");
  const [alarmSaved, setAlarmSaved] = useState(false);

  useEffect(() => {
    setAlarmForm(alarmSettings);
  }, [alarmSettings]);

  const saveAlarmSettings = async () => {
    if (!isSuperAdmin) return;
    setAlarmBusy(true);
    setAlarmError("");
    setAlarmSaved(false);
    try {
      const updated = await apiFetch<unknown>("/api/sos/alarm-settings", {
        method: "PUT",
        body: JSON.stringify(alarmForm),
      });
      const normalized = normalizeSosAlarmSettings(updated);
      setAlarmSettings(normalized);
      setAlarmForm(normalized);
      setAlarmSaved(true);
      qc.invalidateQueries({ queryKey: ["sos-alarm-settings"] });
    } catch (error) {
      setAlarmError(
        error instanceof Error ? error.message : t("pengaturan.setGagalNada"),
      );
    } finally {
      setAlarmBusy(false);
    }
  };

  const changeDisplayScale = (id: DisplayScaleId) => {
    setDisplayScale(id);
    applyDisplayScale(id);
  };

  const showError = (error: unknown) =>
    setActionError(error instanceof Error ? error.message : t("pengaturan.setAksiGagal"));

  const openEdit = (u: AdminUser) => {
    setActionError("");
    setEditingUser({
      id: u.id,
      fullName: u.full_name,
      nik: u.raw_nik || u.nik,
      email: u.email,
      phone: u.phone || "",
      role: u.role,
      siteId: u.site_id ? String(u.site_id) : "",
      ptkpStatus: u.ptkp_status || "TK/0",
      baseSalary: String(u.base_salary || 5250000),
      approvalStatus: u.approval_status || "approved",
      isActive: u.is_active !== 0,
      password: "",
      absenBebas: u.absen_bebas === 1,
    });
  };

  const setEditField = <K extends keyof EditUserForm>(key: K, value: EditUserForm[K]) =>
    setEditingUser((prev) => (prev ? { ...prev, [key]: value } : prev));

  const [newSiteOpen, setNewSiteOpen] = useState(false);
  const [sCode, setSCode] = useState("");
  const [sName, setSName] = useState("");
  const [sAddress, setSAddress] = useState("");
  const [sTz, setSTz] = useState("WIB");
  const [sRadius, setSRadius] = useState("150");
  const [siteLocation, setSiteLocation] = useState<DeviceLocation | null>(null);
  const [siteLocationLoading, setSiteLocationLoading] = useState(false);
  const [siteLocationError, setSiteLocationError] = useState<string | null>(null);
  const [siteGpsUpdatingId, setSiteGpsUpdatingId] = useState<number | null>(null);
  const [siteGpsError, setSiteGpsError] = useState<string | null>(null);

  const captureSiteLocation = async () => {
    setSiteLocationLoading(true);
    setSiteLocationError(null);
    try {
      setSiteLocation(await getCurrentDeviceLocation());
    } catch (error) {
      setSiteLocationError(error instanceof Error ? error.message : t("pengaturan.setGagalLokasi"));
    } finally {
      setSiteLocationLoading(false);
    }
  };

  const markSiteGps = async (siteId: number) => {
    setSiteGpsUpdatingId(siteId);
    setSiteGpsError(null);
    try {
      const location = await getCurrentDeviceLocation();
      await apiFetch(`/api/admin/sites/${siteId}/location`, {
        method: "PATCH",
        body: JSON.stringify({
          lat: location.lat,
          lng: location.lng,
          accuracyM: location.accuracyM,
        }),
      });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      refreshProfile();
    } catch (error) {
      setSiteGpsError(error instanceof Error ? error.message : t("pengaturan.setGagalTandai"));
    } finally {
      setSiteGpsUpdatingId(null);
    }
  };

  useEffect(() => {
    if (newSiteOpen && !siteLocation && !siteLocationLoading) void captureSiteLocation();
  }, [newSiteOpen]);

  const { data } = useQuery({
    queryKey: ["admin-overview", selectedCompanyId],
    queryFn: () =>
      apiFetch<AdminOverviewResponse>(
        `/api/admin/overview?companyId=${selectedCompanyId || ""}`,
      ),
  });

  const roleLabelFor = (role: string) =>
    data?.roleLabels?.[role] || ROLE_LABELS[role] || role;

  const { data: pgSchema } = useQuery({
    queryKey: ["postgres-schema"],
    enabled: tab === "postgres",
    queryFn: () =>
      apiFetch<{
        sql: string;
        endpoints: Array<{ module: string; method: string; path: string; desc: string }>;
      }>("/api/architecture/postgres-schema"),
  });

  const approveUserMutation = useMutation({
    mutationFn: (vars: { id: number; approvalStatus: "approved" | "rejected" }) =>
      apiFetch(`/api/admin/users/${vars.id}/approve`, {
        method: "PATCH",
        body: JSON.stringify({ approvalStatus: vars.approvalStatus }),
      }),
    onSuccess: () => {
      setActionError("");
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: showError,
  });

  const resetDeviceMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/admin/users/${id}/reset-device`, { method: "POST" }),
    onSuccess: () => {
      setActionError("");
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: showError,
  });

  const resetFaceMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/admin/users/${id}/reset-face`, { method: "POST" }),
    onSuccess: () => {
      setActionError("");
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: showError,
  });
  const resetWajah = (u: AdminUser) => {
    if (window.confirm(t("pengaturan.resetWajahKonfirmasi", { nama: u.full_name }))) {
      resetFaceMutation.mutate(u.id);
    }
  };

  const createUserMutation = useMutation({
    mutationFn: () =>
      apiFetch("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({
          companyId: selectedCompanyId,
          siteId: uRole === "company_admin" || uRole === "owner" ? null : Number(uSiteId),
          nik: uNik,
          fullName: uName,
          email: uEmail,
          password: uPass,
          role: uRole,
        }),
      }),
    onSuccess: () => {
      setNewUserOpen(false);
      setUName("");
      setUNik("");
      setUEmail("");
      setUPass("");
      setActionError("");
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: showError,
  });

  const updateUserMutation = useMutation({
    mutationFn: (form: EditUserForm) =>
      apiFetch(`/api/admin/users/${form.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          companyId: selectedCompanyId,
          siteId: form.role === "company_admin" || form.role === "owner" ? null : Number(form.siteId) || null,
          nik: form.nik,
          fullName: form.fullName,
          email: form.email,
          phone: form.phone,
          role: form.role,
          ptkpStatus: form.ptkpStatus,
          baseSalary: Number(form.baseSalary),
          approvalStatus: form.approvalStatus,
          isActive: form.isActive,
          ...(form.password ? { password: form.password } : {}),
          ...(isSuperAdmin && form.absenBebas !== undefined ? { absenBebas: form.absenBebas } : {}),
        }),
      }),
    onSuccess: () => {
      setEditingUser(null);
      setActionError("");
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      refreshProfile();
    },
    onError: showError,
  });

  const deleteUserMutation = useMutation({
    mutationFn: (u: AdminUser) =>
      apiFetch(`/api/admin/users/${u.id}`, {
        method: "DELETE",
        body: JSON.stringify({ companyId: selectedCompanyId }),
      }),
    onSuccess: () => {
      setActionError("");
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      refreshProfile();
    },
    onError: showError,
  });

  const createSiteMutation = useMutation({
    mutationFn: () => {
      if (!siteLocation) return Promise.reject(new Error(t("pengaturan.setLokasiWajib")));
      return apiFetch("/api/admin/sites", {
        method: "POST",
        body: JSON.stringify({
          companyId: selectedCompanyId,
          code: sCode,
          name: sName,
          address: sAddress,
          timezone: sTz,
          geofenceRadiusM: Number(sRadius),
          lat: siteLocation.lat,
          lng: siteLocation.lng,
          accuracyM: siteLocation.accuracyM,
        }),
      });
    },
    onSuccess: () => {
      setNewSiteOpen(false);
      setSCode("");
      setSName("");
      setSAddress("");
      setSiteLocation(null);
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      refreshProfile();
    },
    onError: (error) =>
      setSiteLocationError(error instanceof Error ? error.message : t("pengaturan.setGagalSimpanSite")),
  });

  const downloadSql = () => {
    if (!pgSchema?.sql) return;
    const blob = new Blob([pgSchema.sql], { type: "application/sql;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "aplikasi_patroli_postgres_postgis.sql";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const isAdmin = Boolean(user && can("users.manage"));
  const canManageUser = (target: AdminUser) =>
    Boolean(
      isAdmin &&
        target.role !== "super_admin" &&
        ((target.role !== "owner" && target.role !== "pemantau") || user?.role === "super_admin"),
    );
  const copy = (short: KunciTeks, long: KunciTeks) => t(IS_ANDROID_BUILD ? short : long);

  const androidTabs = [
    { id: "users", label: t("pengaturan.tabAkun"), hint: t("pengaturan.tabAkunHint"), Icon: Users },
    { id: "sites", label: t("pengaturan.tabTambahPt"), hint: t("pengaturan.tabTambahPtHint"), Icon: MapPin },
    ...(canViewShift
      ? [{ id: "shift", label: t("pengaturan.tabShift"), hint: t("pengaturan.tabShiftHint"), Icon: Clock }]
      : []),
    ...(canViewSettings
      ? [{ id: "tiered", label: t("pengaturan.tabAturan"), hint: t("pengaturan.tabAturanHint"), Icon: SlidersHorizontal }]
      : []),
    { id: "perangkat", label: t("pengaturan.tabPerangkat"), hint: t("pengaturan.tabPerangkatHint"), Icon: Smartphone },
    { id: "tampilan", label: t("pengaturan.ukuranTampilan"), hint: t("pengaturan.ukuranDesk"), Icon: Type },
    ...(canManageCs
      ? [{ id: "cs", label: t("pengaturan.tabCs"), hint: t("pengaturan.tabCsHint"), Icon: Headset }]
      : []),
    { id: "audit", label: t("pengaturan.tabAudit"), hint: t("pengaturan.tabAuditHint"), Icon: ScrollText },
    ...(isSuperAdmin ? [{ id: "alarm", label: t("pengaturan.tabAlarm"), hint: t("pengaturan.tabAlarmHint"), Icon: BellRing }] : []),
    ...(isSuperAdmin ? [{ id: "perbaikan", label: t("pengaturan.tabPerbaikan"), hint: t("pengaturan.tabPerbaikanHint"), Icon: Wrench }] : []),
    ...(isSuperAdmin ? [{ id: "pembaruan", label: t("pembaruan.adm.tab"), hint: t("pembaruan.adm.tabHint"), Icon: Download }] : []),
    ...(canManageRbac ? [{ id: "rbac", label: t("pengaturan.tabPeran"), hint: t("pengaturan.tabPeranHint"), Icon: ShieldCheck }] : []),
  ] as const;
  const activeAndroidTab = androidTabs.find((item) => item.id === tab) ?? androidTabs[0];

  /*
    APK: Pengaturan tampil sebagai MENU. Setiap bagian (Akun, Pembaruan,
    Ukuran tampilan, …) dibuka sebagai halaman sendiri lewat ?bagian=…, jadi
    isinya tidak bercampur dan tombol kembali HP kembali ke menu.
  */
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const bagianParam = searchParams.get("bagian");
  const bagianAndroid = IS_ANDROID_BUILD
    ? androidTabs.find((item) => item.id === bagianParam) ?? null
    : null;
  const tabTampil: typeof tab | null = IS_ANDROID_BUILD ? ((bagianAndroid?.id as typeof tab | undefined) ?? null) : tab;
  useEffect(() => {
    if (bagianAndroid && bagianAndroid.id !== tab) setTab(bagianAndroid.id as typeof tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bagianAndroid?.id]);
  const bukaBagian = (id: string) => {
    setTab(id as typeof tab);
    const berikut = new URLSearchParams(searchParams);
    berikut.set("bagian", id);
    setSearchParams(berikut);
    window.scrollTo({ top: 0 });
  };
  const tutupBagian = () => {
    if (window.history.length > 1) navigate(-1);
    else {
      const berikut = new URLSearchParams(searchParams);
      berikut.delete("bagian");
      setSearchParams(berikut, { replace: true });
    }
  };

  return (
    <div className={IS_ANDROID_BUILD ? "lp-settings-page space-y-4" : "space-y-6"}>
      {IS_ANDROID_BUILD ? (
        bagianAndroid ? (
          <AndroidTopBar
            title={bagianAndroid.label}
            subtitle={bagianAndroid.hint}
            backLabel={t("pengaturan.judul")}
            onBack={tutupBagian}
          />
        ) : (
          <AndroidTopBar title={t("pengaturan.judul")} subtitle={t("pengaturan.subJudul")} />
        )
      ) : null}
      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--lp-alert)] bg-[var(--lp-surface)] px-3 py-2 text-sm text-[var(--lp-alert-ink)]"
        >
          {actionError}
        </div>
      )}
      {IS_ANDROID_BUILD ? (
        bagianAndroid ? null : (
        <>
          <section className="lp-set-hero" aria-label={t("pengaturan.ringkasan")}>
            <span className="lp-set-hero-ring" aria-hidden="true" />
            <span className="lp-set-hero-icon" aria-hidden="true">
              <SettingsIcon />
            </span>
            <div className="lp-set-hero-copy">
              <small>{t("pengaturan.panelAdmin")}</small>
              <strong>{t("pengaturan.pilihBagian")}</strong>
              <span>{user?.full_name || t("pengaturan.administrator")}</span>
            </div>
          </section>
          <nav className="lp-set-menu" aria-label={t("pengaturan.bagian")}>
            {androidTabs.map(({ id, label, hint, Icon }) => (
              <button key={id} type="button" className="lp-set-menu-item" onClick={() => bukaBagian(id)}>
                <span className="lp-set-tab-icon" aria-hidden="true">
                  <Icon />
                </span>
                <span className="lp-set-menu-teks">
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </span>
                <span className="lp-set-menu-panah" aria-hidden="true">›</span>
              </button>
            ))}
          </nav>
        </>
        )
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-[var(--lp-ink)]">
              {t("pengaturan.judulWeb")}
            </h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              {t("pengaturan.subWeb")}
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-1">
            {[
              { id: "users", label: t("pengaturan.webPenggunaDevice") },
              { id: "sites", label: t("pengaturan.webTambahPt") },
              ...(canViewShift ? [{ id: "shift", label: t("pengaturan.webShift") }] : []),
              ...(canViewSettings ? [{ id: "tiered", label: t("pengaturan.webAturan") }] : []),
              { id: "perangkat", label: t("pengaturan.webPerangkat") },
              ...(canManageCs ? [{ id: "cs", label: t("pengaturan.webCs") }] : []),
              { id: "audit", label: t("pengaturan.webAudit") },
              ...(isSuperAdmin
                ? [{ id: "alarm", label: t("pengaturan.webAlarm") }]
                : []),
              ...(isSuperAdmin
                ? [{ id: "perbaikan", label: t("pengaturan.webPerbaikan") }]
                : []),
              ...(isSuperAdmin
                ? [{ id: "pembaruan", label: t("pembaruan.adm.tab") }]
                : []),
              ...(canManageRbac
                ? [{ id: "rbac", label: t("pengaturan.webPeran") }]
                : []),
              { id: "postgres", label: t("pengaturan.webPostgres") },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium cursor-pointer ${
                  tab === item.id
                    ? "bg-[var(--lp-navy)] text-[var(--lp-surface)]"
                    : "text-[var(--lp-ink-soft)] hover:text-[var(--lp-ink)]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {IS_ANDROID_BUILD && tabTampil === "tampilan" && (
        <AndroidCompactCard
          title={t("pengaturan.ukuranTampilan")}
          description={t("pengaturan.ukuranDesk")}
        >
          <div
            className="grid grid-cols-2 gap-1.5"
            role="radiogroup"
            aria-label={t("pengaturan.ukuranAria")}
          >
            {DISPLAY_SCALES.map((option) => {
              const active = displayScale === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => changeDisplayScale(option.id)}
                  className={`flex cursor-pointer flex-col items-start gap-0.5 rounded-[var(--lp-radius-control)] border px-2.5 py-2 text-left transition-none ${
                    active
                      ? "border-[var(--lp-navy)] bg-[var(--lp-navy)] text-[var(--lp-surface)]"
                      : "border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink)]"
                  }`}
                >
                  <span className="text-[12px] font-semibold">{option.label}</span>
                  <span
                    className={`text-[10.5px] ${
                      active ? "text-white/80" : "text-[var(--lp-ink-soft)]"
                    }`}
                  >
                    {option.description}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[10.5px] text-[var(--lp-ink-soft)]">
            {t("pengaturan.ukuranTersimpan")}
          </p>
        </AndroidCompactCard>
      )}

      {tabTampil === "users" &&
        (IS_ANDROID_BUILD ? (
          <AndroidCompactCard
            title={t("pengaturan.setPengguna")}
            description={t("pengaturan.setSetujuiReset")}
            actions={
              isAdmin ? (
                <AndroidActions
                  compact
                  actions={[
                    {
                      id: "new-user",
                      label: t("pengaturan.setTambah"),
                      ariaLabel: t("pengaturan.tambahAkunAria"),
                      icon: <Plus className="h-4 w-4" />,
                      tone: "primary",
                      onClick: () => setNewUserOpen(true),
                    },
                    ...(isSuperAdmin
                      ? [
                          {
                            id: "bulk-user",
                            label: t("pengaturan.banyakTombol"),
                            ariaLabel: t("pengaturan.banyakJudul"),
                            icon: <Users className="h-4 w-4" />,
                            tone: "secondary" as const,
                            onClick: () => setTambahBanyakOpen(true),
                          },
                        ]
                      : []),
                  ]}
                />
              ) : undefined
            }
          >
            <AndroidCompactList label={t("pengaturan.daftarPengguna")}>
              {data?.users.map((u) => {
                const actions: AndroidActionItem[] = [
                  ...(u.approval_status === "pending" && isAdmin
                    ? [
                        {
                          id: `approve-${u.id}`,
                          label: t("pengaturan.setujui"),
                          ariaLabel: t("pengaturan.setujuiNama", { nama: u.full_name }),
                          icon: <Check className="h-4 w-4" />,
                          tone: "primary" as const,
                          onClick: () =>
                            approveUserMutation.mutate({
                              id: u.id,
                              approvalStatus: "approved",
                            }),
                        },
                        {
                          id: `reject-${u.id}`,
                          label: t("pengaturan.tolak"),
                          ariaLabel: t("pengaturan.tolakNama", { nama: u.full_name }),
                          icon: <X className="h-4 w-4" />,
                          tone: "secondary" as const,
                          onClick: () =>
                            approveUserMutation.mutate({
                              id: u.id,
                              approvalStatus: "rejected",
                            }),
                        },
                      ]
                    : []),
                  ...(u.device_model
                    ? [
                        {
                          id: `reset-${u.id}`,
                          label: t("pengaturan.setReset"),
                          ariaLabel: t("pengaturan.resetPerangkatNama", { nama: u.full_name }),
                          icon: <UserCheck className="h-4 w-4" />,
                          tone: "secondary" as const,
                          onClick: () => resetDeviceMutation.mutate(u.id),
                        },
                      ]
                    : []),
                  ...(u.face_enrolled && canManageUser(u)
                    ? [
                        {
                          id: `reset-wajah-${u.id}`,
                          label: t("pengaturan.resetWajah"),
                          ariaLabel: t("pengaturan.resetWajahNama", { nama: u.full_name }),
                          icon: <ScanFace className="h-4 w-4" />,
                          tone: "secondary" as const,
                          disabled: resetFaceMutation.isPending,
                          onClick: () => resetWajah(u),
                        },
                      ]
                    : []),
                  ...(canManageUser(u)
                    ? [
                        {
                          id: `edit-${u.id}`,
                          label: t("pengaturan.edit"),
                          ariaLabel: t("pengaturan.editNama", { nama: u.full_name }),
                          icon: <Pencil className="h-4 w-4" />,
                          tone: "secondary" as const,
                          disabled: updateUserMutation.isPending,
                          onClick: () => openEdit(u),
                        },
                      ]
                    : []),
                  ...(canManageUser(u) && u.id !== user?.id
                    ? [
                        {
                          id: `delete-${u.id}`,
                          label: t("pengaturan.hapus"),
                          ariaLabel: t("pengaturan.hapusNama", { nama: u.full_name }),
                          icon: <Trash2 className="h-4 w-4" />,
                          tone: "alert" as const,
                          disabled: deleteUserMutation.isPending,
                          onClick: () => {
                            const ok = window.confirm(
                              t("pengaturan.konfirmasiHapusRingkas", { nama: u.full_name, email: u.email }),
                            );
                            if (ok) deleteUserMutation.mutate(u);
                          },
                        },
                      ]
                    : []),
                ];
                return (
                  <AndroidCompactItem
                    key={u.id}
                    title={u.full_name}
                    meta={`${u.email} · ${u.site_name || t("pengaturan.semuaSite")}`}
                    summary={`${roleLabelFor(u.role)} · ${
                      u.device_model || t("pengaturan.belumTerikat")
                    }`}
                    status={
                      <StatusText
                        tone={
                          u.approval_status === "approved"
                            ? "emerald"
                            : u.approval_status === "pending"
                              ? "amber"
                              : "red"
                        }
                      >
                        {u.approval_status.toUpperCase()}
                      </StatusText>
                    }
                  >
                    {actions.length ? <AndroidActions compact actions={actions} /> : null}
                  </AndroidCompactItem>
                );
              })}
            </AndroidCompactList>
          </AndroidCompactCard>
        ) : (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <div>
              <CardTitle>
                {copy("pengaturan.setPengguna", "pengaturan.setDaftarPengguna")}
              </CardTitle>
              <CardDescription>
                {copy(
                  "pengaturan.setSetujuiReset",
                  "pengaturan.setSetujuiResetPanjang",
                )}
              </CardDescription>
            </div>
            {isAdmin && (
              <div className="flex flex-wrap gap-2">
                {isSuperAdmin ? (
                  <Button size="sm" variant="outline" onClick={() => setTambahBanyakOpen(true)}>
                    <Users className="h-4 w-4" />
                    <span>{t("pengaturan.banyakTombol")}</span>
                  </Button>
                ) : null}
                <Button size="sm" onClick={() => setNewUserOpen(true)}>
                  <Plus className="h-4 w-4" />
                  <span>{copy("pengaturan.setTambah", "pengaturan.setTambahAkun")}</span>
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)]">
                <tr>
                  <th className="py-2 pr-3 font-medium">{copy("pengaturan.setNama", "pengaturan.setNamaNik")}</th>
                  <th className="py-2 pr-3 font-medium">{copy("pengaturan.setRole", "pengaturan.setRoleSite")}</th>
                  <th className="py-2 pr-3 font-medium">
                    {copy("pengaturan.setPerangkat", "pengaturan.setPerangkatTerikat")}
                  </th>
                  <th className="py-2 pr-3 font-medium">{t("pengaturan.setStatus")}</th>
                  <th className="py-2 font-medium text-right">{t("pengaturan.aksi")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lp-line)]">
                {data?.users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium">{u.full_name}</div>
                      <div className="font-mono text-sm text-[var(--lp-ink-soft)]">
                        {u.email} · {u.nik}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div>{roleLabelFor(u.role)}</div>
                      <div className="text-sm text-[var(--lp-ink-soft)]">{u.site_name || t("pengaturan.semuaSite")}</div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-sm">
                      {u.device_model ? (
                        <span className="inline-flex items-center gap-1 text-[var(--lp-safe-ink)]">
                          <Smartphone className="h-3.5 w-3.5" />
                          {u.device_model}
                        </span>
                      ) : (
                        <span className="text-[var(--lp-ink-soft)]">{t("pengaturan.belumTerikat")}</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <StatusText
                        tone={
                          u.approval_status === "approved"
                            ? "emerald"
                            : u.approval_status === "pending"
                              ? "amber"
                              : "red"
                        }
                      >
                        {u.approval_status.toUpperCase()}
                      </StatusText>
                    </td>
                    <td className="py-2.5 text-right space-x-1">
                      {u.approval_status === "pending" && isAdmin && (
                        <>
                          <Button
                            size="sm"
                            className="h-9 px-2 text-sm"
                            onClick={() =>
                              approveUserMutation.mutate({ id: u.id, approvalStatus: "approved" })
                            }
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>{t("pengaturan.setujui")}</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-9 px-2 text-sm"
                            onClick={() =>
                              approveUserMutation.mutate({ id: u.id, approvalStatus: "rejected" })
                            }
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                      {u.device_model && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-9 px-2 text-sm"
                          onClick={() => resetDeviceMutation.mutate(u.id)}
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>{copy("pengaturan.setReset", "pengaturan.setResetDevice")}</span>
                        </Button>
                      )}
                      {Boolean(u.face_enrolled) && canManageUser(u) && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-9 px-2 text-sm"
                          disabled={resetFaceMutation.isPending}
                          aria-label={t("pengaturan.resetWajahNama", { nama: u.full_name })}
                          onClick={() => resetWajah(u)}
                        >
                          <ScanFace className="h-3.5 w-3.5" />
                          <span>{t("pengaturan.resetWajah")}</span>
                        </Button>
                      )}
                      {canManageUser(u) && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-9 px-2 text-sm"
                          disabled={updateUserMutation.isPending}
                          onClick={() => openEdit(u)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>{t("pengaturan.edit")}</span>
                        </Button>
                      )}
                      {canManageUser(u) && u.id !== user?.id && (
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-9 px-2 text-sm"
                          disabled={deleteUserMutation.isPending}
                          onClick={() => {
                            const ok = window.confirm(
                              t("pengaturan.konfirmasiHapus", { nama: u.full_name, email: u.email }),
                            );
                            if (ok) deleteUserMutation.mutate(u);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>{t("pengaturan.hapus")}</span>
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
        ))}

      {tabTampil === "sites" && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <div>
              <CardTitle>{copy("pengaturan.setSite", "pengaturan.setSiteGeofence")}</CardTitle>
              <CardDescription>
                {copy("pengaturan.setRadiusZona", "pengaturan.setIsolasiLokasi")}
              </CardDescription>
            </div>
            {isAdmin && (
              <Button size="sm" onClick={() => setNewSiteOpen(true)}>
                <Plus className="h-4 w-4" />
                <span>{copy("pengaturan.setTambah", "pengaturan.setTambahSite")}</span>
              </Button>
            )}
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {siteGpsError && (
              <p
                className="sm:col-span-2 text-sm text-[var(--lp-alert-ink)]"
                role="alert"
              >
                {siteGpsError}
              </p>
            )}
            {data?.sites.map((s) => (
              <div
                key={s.id}
                className="rounded-lg border border-[var(--lp-line)] p-4 text-sm space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[var(--lp-safe-ink)]">
                    {s.code}
                  </span>
                  <span className="font-mono text-[var(--lp-ink-soft)]">
                    {t("pengaturan.radius", { zona: s.timezone, m: s.geofence_radius_m })}
                  </span>
                </div>
                <p className="text-sm font-semibold">{s.name}</p>
                <p className="text-[var(--lp-ink-soft)]">{s.address}</p>
                <p className="font-mono text-sm text-[var(--lp-ink-soft)]">
                  {s.location_source === "device_gps"
                    ? `${s.lat.toFixed(6)}, ${s.lng.toFixed(6)}`
                    : copy("pengaturan.setBelumTitik", "pengaturan.setTitikBelumGps")}
                </p>
                {isAdmin && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void markSiteGps(s.id)}
                    disabled={siteGpsUpdatingId === s.id}
                  >
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {siteGpsUpdatingId === s.id
                        ? t("pengaturan.setMencariGps")
                        : s.location_source === "device_gps"
                          ? copy("pengaturan.setPerbarui", "pengaturan.setPerbaruiGps")
                          : copy("pengaturan.setTandai", "pengaturan.setTandaiGps")}
                    </span>
                  </Button>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tabTampil === "audit" && (
        <Card>
          <CardHeader>
            <CardTitle>{copy("pengaturan.setAudit", "pengaturan.setAuditLog")}</CardTitle>
            <CardDescription>
              {copy(
                "pengaturan.setRekamanAksi",
                "pengaturan.setRekamanPermanen",
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-[var(--lp-line)] text-sm">
            {data?.auditLogs.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <strong>{a.actor_name}</strong> ·{" "}
                  <span className="font-mono text-[var(--lp-safe-ink)]">
                    {a.action}
                  </span>
                  <p className="text-[var(--lp-ink-soft)]">{a.details}</p>
                </div>
                <span className="font-mono text-sm text-[var(--lp-ink-soft)]">
                  {formatTimestampTz(a.created_at, timezone)}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tabTampil === "rbac" && canManageRbac && <RbacSettingsPanel />}

      {/* Modul 2 — master shift & jam kerja. */}
      {tabTampil === "shift" && canViewShift && <PanelMasterShift />}

      {tabTampil === "tiered" && canViewSettings && <TieredSettingsPanel excludeGroups={["Payroll"]} />}


      {/* Modul 1.7 — daftar perangkat per pengguna & Paksa Logout. */}
      {tabTampil === "perangkat" && <PanelPerangkatSesi />}
      {tabTampil === "cs" && canManageCs && <PanelCustomerService />}

      {tabTampil === "perbaikan" && isSuperAdmin && <PanelPerbaikan />}
      {tabTampil === "pembaruan" && isSuperAdmin && <PanelPembaruan />}

      {tabTampil === "alarm" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Siren className="h-4 w-4 text-[var(--lp-safe-ink)]" />
              <span>{copy("pengaturan.setNadaAlarm", "pengaturan.setNadaDering")}</span>
            </CardTitle>
            <CardDescription>
              {copy(
                "pengaturan.setAturBunyi",
                "pengaturan.setPilihUjiNada",
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {alarmLoadError ? (
              <p className="rounded-lg border border-[var(--lp-alert)] bg-[var(--lp-surface)] px-3 py-2 text-sm text-[var(--lp-alert-ink)]" role="alert">
                {alarmLoadError}
              </p>
            ) : null}

            {!isSuperAdmin ? (
              <p className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] px-3 py-2 text-sm text-[var(--lp-ink-soft)]">
                {t("pengaturan.nadaHanyaSuper")}
              </p>
            ) : null}

            <div>
              <p className="mb-2 font-medium">{t("pengaturan.jenisNada")}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {SOS_ALARM_TONES.map((tone) => {
                  const active = alarmForm.tone === tone.id;
                  return (
                    <button
                      key={tone.id}
                      type="button"
                      disabled={!isSuperAdmin}
                      onClick={() => setAlarmForm((prev) => ({ ...prev, tone: tone.id }))}
                      className={`cursor-pointer rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                        active
                          ? "border-[var(--lp-navy)] bg-[var(--lp-navy)] text-[var(--lp-surface)]"
                          : "border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink)]"
                      }`}
                      aria-pressed={active}
                    >
                      <span className="block text-[13px] font-semibold">{tone.label}</span>
                      <span
                        className={`block text-[11px] ${
                          active ? "text-white/80" : "text-[var(--lp-ink-soft)]"
                        }`}
                      >
                        {tone.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block font-medium">{t("pengaturan.frekUtama")}</span>
                <Input
                  type="number"
                  min={200}
                  max={4000}
                  step={10}
                  value={String(alarmForm.frequencyHz)}
                  disabled={!isSuperAdmin}
                  onChange={(e) =>
                    setAlarmForm((prev) => ({ ...prev, frequencyHz: Number(e.target.value) }))
                  }
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-medium">{t("pengaturan.frekAkhir")}</span>
                <Input
                  type="number"
                  min={200}
                  max={4000}
                  step={10}
                  value={String(alarmForm.sweepHz)}
                  disabled={!isSuperAdmin}
                  onChange={(e) =>
                    setAlarmForm((prev) => ({ ...prev, sweepHz: Number(e.target.value) }))
                  }
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-medium">{t("pengaturan.durasiBunyi")}</span>
                <Input
                  type="number"
                  min={80}
                  max={2000}
                  step={20}
                  value={String(alarmForm.durationMs)}
                  disabled={!isSuperAdmin}
                  onChange={(e) =>
                    setAlarmForm((prev) => ({ ...prev, durationMs: Number(e.target.value) }))
                  }
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-medium">{t("pengaturan.jedaBunyi")}</span>
                <Input
                  type="number"
                  min={0}
                  max={2000}
                  step={10}
                  value={String(alarmForm.gapMs)}
                  disabled={!isSuperAdmin}
                  onChange={(e) =>
                    setAlarmForm((prev) => ({ ...prev, gapMs: Number(e.target.value) }))
                  }
                />
              </label>
            </div>

            <label className="block">
              <span className="mb-1 block font-medium">
                {t("pengaturan.volume", { n: Math.round(alarmForm.volume * 100) })}
              </span>
              <input
                type="range"
                min={5}
                max={100}
                step={1}
                value={Math.round(alarmForm.volume * 100)}
                disabled={!isSuperAdmin}
                onChange={(e) =>
                  setAlarmForm((prev) => ({ ...prev, volume: Number(e.target.value) / 100 }))
                }
                className="w-full accent-[var(--lp-navy)]"
              />
            </label>

            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={alarmForm.vibration}
                disabled={!isSuperAdmin}
                onChange={(e) =>
                  setAlarmForm((prev) => ({ ...prev, vibration: e.target.checked }))
                }
                className="accent-[var(--lp-navy)]"
              />
              <span>{t("pengaturan.getarkan")}</span>
            </label>

            {alarmError ? (
              <p className="text-sm text-[var(--lp-alert-ink)]" role="alert">
                {alarmError}
              </p>
            ) : null}
            {alarmSaved ? (
              <p className="text-sm text-[var(--lp-safe-ink)]" role="status">
                {t("pengaturan.nadaTersimpan")}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void previewSosAlarmTone(normalizeSosAlarmSettings(alarmForm))}
              >
                <Play className="h-4 w-4" />
                <span>{t("pengaturan.cobaNada")}</span>
              </Button>
              {isSuperAdmin ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void saveAlarmSettings()}
                  disabled={alarmBusy || alarmLoading}
                >
                  <Check className="h-4 w-4" />
                  <span>{alarmBusy ? t("pengaturan.menyimpan") : t("pengaturan.simpanNada")}</span>
                </Button>
              ) : null}
              {alarmSettings.updatedBy ? (
                <span className="text-[11px] text-[var(--lp-ink-soft)]">
                  {t("pengaturan.terakhirDiubah", { nama: alarmSettings.updatedBy })}
                  {alarmSettings.updatedAt
                    ? ` · ${formatTimestampTz(alarmSettings.updatedAt, timezone)}`
                    : ""}
                </span>
              ) : null}
            </div>
          </CardContent>
        </Card>
      )}

      {tabTampil === "postgres" && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-[var(--lp-safe-ink)]" />
                  <span>
                    {copy(
                      "pengaturan.setSkemaSql",
                      "pengaturan.setEksporSkema",
                    )}
                  </span>
                </CardTitle>
                <CardDescription>
                  {copy(
                    "pengaturan.setDdl",
                    "pengaturan.setMencakup",
                  )}
                </CardDescription>
              </div>
              <Button size="sm" onClick={downloadSql} disabled={!pgSchema?.sql}>
                <Download className="h-4 w-4" />
                <span>{copy("pengaturan.setUnduhSql", "pengaturan.setUnduhFileSql")}</span>
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <pre className="max-h-96 overflow-auto rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-4 font-mono text-sm text-[var(--lp-ink)]">
                {pgSchema?.sql || t("pengaturan.memuatSkema")}
              </pre>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                {copy("pengaturan.setEndpointApi", "pengaturan.setDaftarEndpoint")}
              </CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)]">
                  <tr>
                    <th className="py-2 pr-3">{t("pengaturan.modul")}</th>
                    <th className="py-2 pr-3">Method</th>
                    <th className="py-2 pr-3">Endpoint</th>
                    <th className="py-2">{t("pengaturan.deskripsi")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--lp-line)]">
                  {pgSchema?.endpoints.map((ep, idx) => (
                    <tr key={idx}>
                      <td className="py-2 pr-3 font-medium">{ep.module}</td>
                      <td className="py-2 pr-3 font-mono text-[var(--lp-amber-ink)]">{ep.method}</td>
                      <td className="py-2 pr-3 font-mono text-[var(--lp-safe-ink)]">{ep.path}</td>
                      <td className="py-2 text-[var(--lp-ink-soft)]">{ep.desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {isSuperAdmin ? (
        <DialogTambahBanyak
          open={tambahBanyakOpen}
          onOpenChange={setTambahBanyakOpen}
          companies={companies.map((c) => ({ id: c.id, name: c.name }))}
          semuaSite={semuaSite.map((s) => ({ code: s.code || "", name: s.name, company_id: s.company_id }))}
        />
      ) : null}

      {/* Create User Modal */}
      <Dialog
        open={newUserOpen}
        onOpenChange={setNewUserOpen}
        title={copy("pengaturan.setAkunBaru", "pengaturan.setTambahPengguna")}
      >
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">{copy("pengaturan.setNama", "pengaturan.setNamaLengkap")}</label>
              <Input value={uName} onChange={(e) => setUName(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block font-medium">{copy("pengaturan.setNik", "pengaturan.setNik16")}</label>
              <Input value={uNik} onChange={(e) => setUNik(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">{t("pengaturan.email")}</label>
            <Input type="email" value={uEmail} onChange={(e) => setUEmail(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">{copy("pengaturan.setRole", "pengaturan.setRoleRbac")}</label>
              <Select value={uRole} onChange={(e) => setURole(e.target.value)}>
                <option value="guard">{roleLabelFor("guard")}</option>
                <option value="supervisor">{roleLabelFor("supervisor")}</option>
                <option value="company_admin">{roleLabelFor("company_admin")}</option>
                {isSuperAdmin ? <option value="owner">{roleLabelFor("owner")}</option> : null}
                <option value="client">{roleLabelFor("client")}</option>
                {isSuperAdmin ? <option value="pemantau">{roleLabelFor("pemantau")}</option> : null}
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium">{copy("pengaturan.setSite", "pengaturan.setSitePenugasan")}</label>
              <Select value={uSiteId} onChange={(e) => setUSiteId(e.target.value)}>
                {data?.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {copy("pengaturan.setSandiMin", "pengaturan.setSandiAwal")}
            </label>
            <Input type="password" value={uPass} onChange={(e) => setUPass(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setNewUserOpen(false)}>
              {t("pengaturan.batal")}
            </Button>
            <Button
              size="sm"
              onClick={() => createUserMutation.mutate()}
              disabled={!uName || !uEmail || uPass.length < 8}
            >
              {copy("pengaturan.simpan", "pengaturan.setSimpanAkun")}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Edit User Modal */}
      <Dialog
        open={editingUser !== null}
        onOpenChange={(open) => {
          if (!open) setEditingUser(null);
        }}
        title={copy("pengaturan.setEditAkun", "pengaturan.setEditPengguna")}
      >
        {editingUser && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">{copy("pengaturan.setNama", "pengaturan.setNamaLengkap")}</label>
                <Input
                  value={editingUser.fullName}
                  onChange={(e) => setEditField("fullName", e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">{copy("pengaturan.setNik", "pengaturan.setNik16")}</label>
                <Input
                  value={editingUser.nik}
                  onChange={(e) => setEditField("nik", e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium">{t("pengaturan.email")}</label>
              <Input
                type="email"
                value={editingUser.email}
                onChange={(e) => setEditField("email", e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">{t("pengaturan.telepon")}</label>
                <Input
                  value={editingUser.phone}
                  onChange={(e) => setEditField("phone", e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">{copy("pengaturan.setRole", "pengaturan.setRoleRbac")}</label>
                <Select
                  value={editingUser.role}
                  disabled={editingUser.id === user?.id}
                  onChange={(e) => {
                    const role = e.target.value;
                    setEditingUser((prev) =>
                      prev ? { ...prev, role, siteId: role === "company_admin" || role === "owner" ? "" : prev.siteId } : prev,
                    );
                  }}
                >
                  <option value="guard">{roleLabelFor("guard")}</option>
                  <option value="supervisor">{roleLabelFor("supervisor")}</option>
                  <option value="company_admin">{roleLabelFor("company_admin")}</option>
                  {isSuperAdmin ? <option value="owner">{roleLabelFor("owner")}</option> : null}
                  <option value="client">{roleLabelFor("client")}</option>
                  {isSuperAdmin ? <option value="pemantau">{roleLabelFor("pemantau")}</option> : null}
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">{copy("pengaturan.setSite", "pengaturan.setSitePenugasan")}</label>
                <Select
                  value={editingUser.role === "company_admin" || editingUser.role === "owner" ? "" : editingUser.siteId}
                  disabled={editingUser.role === "company_admin" || editingUser.role === "owner"}
                  onChange={(e) => setEditField("siteId", e.target.value)}
                >
                  <option value="">{t("pengaturan.tanpaSite")}</option>
                  {data?.sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block font-medium">{copy("pengaturan.setStatus", "pengaturan.setStatusPersetujuan")}</label>
                <Select
                  value={editingUser.approvalStatus}
                  onChange={(e) =>
                    setEditField(
                      "approvalStatus",
                      e.target.value as EditUserForm["approvalStatus"],
                    )
                  }
                >
                  <option value="approved">{t("pengaturan.disetujui")}</option>
                  <option value="pending">{t("pengaturan.menunggu")}</option>
                  <option value="rejected">{t("pengaturan.ditolak")}</option>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">{copy("pengaturan.setPtkp", "pengaturan.setStatusPtkp")}</label>
                <Input
                  value={editingUser.ptkpStatus}
                  onChange={(e) => setEditField("ptkpStatus", e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">{copy("pengaturan.setGajiPokok", "pengaturan.setGajiPokokRp")}</label>
                <Input
                  type="number"
                  value={editingUser.baseSalary}
                  onChange={(e) => setEditField("baseSalary", e.target.value)}
                />
              </div>
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-[var(--lp-navy)]"
                checked={editingUser.isActive}
                disabled={editingUser.id === user?.id}
                onChange={(e) => setEditField("isActive", e.target.checked)}
              />
              <span className="font-medium">{t("pengaturan.akunAktif")}</span>
            </label>
            {isSuperAdmin ? (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5 h-3.5 w-3.5 accent-[var(--lp-navy)]"
                  checked={Boolean(editingUser.absenBebas)}
                  onChange={(e) => setEditField("absenBebas", e.target.checked)}
                />
                <span>
                  <span className="block font-medium">{t("pengaturan.absenBebas")}</span>
                  <small className="block text-[var(--lp-muted,#64748b)]">{t("pengaturan.absenBebasInfo")}</small>
                </span>
              </label>
            ) : null}
            <div>
              <label className="mb-1 block font-medium">
                {copy("pengaturan.setSandiBaru", "pengaturan.setSandiBaruPanjang")}
              </label>
              <Input
                type="password"
                value={editingUser.password}
                onChange={(e) => setEditField("password", e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditingUser(null)}
              >
                {t("pengaturan.batal")}
              </Button>
              <Button
                size="sm"
                disabled={
                  !editingUser.fullName ||
                  !editingUser.nik ||
                  !editingUser.email ||
                  (editingUser.password !== "" && editingUser.password.length < 4) ||
                  updateUserMutation.isPending
                }
                onClick={() => updateUserMutation.mutate(editingUser)}
              >
                {copy("pengaturan.simpan", "pengaturan.setSimpanPerubahan")}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Create Site Modal */}
      <Dialog
        open={newSiteOpen}
        onOpenChange={setNewSiteOpen}
        title={copy("pengaturan.setSiteBaru", "pengaturan.setTambahSiteGeofence")}
      >
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">{copy("pengaturan.setKode", "pengaturan.setKodeSite")}</label>
              <Input placeholder="SBY-PERAK" value={sCode} onChange={(e) => setSCode(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block font-medium">{t("pengaturan.zonaWaktu")}</label>
              <Select value={sTz} onChange={(e) => setSTz(e.target.value)}>
                <option value="WIB">WIB</option>
                <option value="WITA">WITA</option>
                <option value="WIT">WIT</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">{t("pengaturan.namaSite")}</label>
            <Input placeholder="Pelabuhan Tanjung Perak" value={sName} onChange={(e) => setSName(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block font-medium">{t("pengaturan.alamat")}</label>
            <Input value={sAddress} onChange={(e) => setSAddress(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {copy("pengaturan.setRadiusM", "pengaturan.setRadiusGeofence")}
            </label>
            <Input type="number" value={sRadius} onChange={(e) => setSRadius(e.target.value)} />
          </div>
          <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                {copy("pengaturan.setTitikGps", "pengaturan.setTitikPusat")}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void captureSiteLocation()}
                disabled={siteLocationLoading}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{siteLocationLoading ? t("pengaturan.mencari") : copy("pengaturan.setUlangi", "pengaturan.setAmbilUlang")}</span>
              </Button>
            </div>
            {siteLocation ? (
              <p className="mt-2 font-mono text-sm text-[var(--lp-ink-soft)]">
                <MapPin className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                {formatDeviceLocation(siteLocation)}
              </p>
            ) : (
              <p className="mt-2 text-[var(--lp-ink-soft)]">
                {siteLocationLoading
                  ? copy("pengaturan.setMencariGps", "pengaturan.setMengambilGps")
                  : copy("pengaturan.setBelumGps", "pengaturan.setLokasiBelum")}
              </p>
            )}
            {siteLocationError && (
              <p className="mt-2 text-sm text-[var(--lp-alert-ink)]" role="alert">
                {siteLocationError}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setNewSiteOpen(false)}>
              {t("pengaturan.batal")}
            </Button>
            <Button
              size="sm"
              onClick={() => createSiteMutation.mutate()}
              disabled={!sCode || !sName || !siteLocation || createSiteMutation.isPending}
            >
              {copy("pengaturan.simpan", "pengaturan.setSimpanSite")}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
