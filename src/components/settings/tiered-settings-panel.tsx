/**
 * Panel Pengaturan Bertingkat: Default Global (Super Admin) -> Per PT -> Per Lokasi.
 *
 * Mengikuti A2: setiap nilai menampilkan label asal
 * ("Mengikuti Default Global / Diatur Khusus PT / Diatur Khusus Lokasi")
 * beserta tombol "Kembalikan ke default". Tidak ada nilai yang ditulis di kode
 * aplikasi; semuanya dibaca dari katalog server.
 */
import { CincinMuat } from "@/components/ui/progress-ring";
import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Globe2, MapPin, RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { AndroidCompactCard } from "@/components/dashboard/android-compact";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";

type SettingType = "int" | "float" | "bool" | "string" | "time" | "json";
type SettingOrigin = "global_default" | "global" | "company" | "site";
type SettingScope = "global" | "company" | "site";

interface SettingItem {
  key: string;
  label: string;
  group: string;
  type: SettingType;
  unit: string | null;
  min: number | null;
  max: number | null;
  help: string | null;
  perSite: boolean;
  superAdminOnly?: boolean;
  factoryDefault: unknown;
  value: unknown;
  origin: SettingOrigin;
  originLabel: string;
  hasGlobalOverride: boolean;
  hasCompanyOverride: boolean;
  hasSiteOverride: boolean;
}

interface SettingsResponse {
  companyId: number;
  siteId: number;
  canEditGlobal: boolean;
  items: SettingItem[];
}

/** Warna penanda asal nilai, mengikuti palet StatusText yang sudah ada. */
function originTone(origin: SettingOrigin): "emerald" | "neutral" | "amber" {
  if (origin === "site") return "amber";
  if (origin === "company") return "neutral";
  return "emerald";
}

/** Label asal nilai, diterjemahkan dari enum origin (originLabel server tetap jadi cadangan). */
const LABEL_ASAL: Record<SettingOrigin, KunciTeks> = {
  global_default: "pengaturan.asalGlobal",
  global: "pengaturan.asalGlobal",
  company: "pengaturan.asalPt",
  site: "pengaturan.asalLokasi",
};

/** Pilihan untuk pengaturan bertipe daftar tetap. Label berupa kunci kamus. */
const PILIHAN_TETAP: Record<string, Array<{ value: string; label: KunciTeks }>> = {
  "absen.mode_pilih_shift": [
    { value: "BEBAS", label: "pengaturan.pilihBebas" },
    { value: "TERJADWAL", label: "pengaturan.pilihTerjadwal" },
  ],
  "absen.periode_mode": [
    { value: "BULAN_KALENDER", label: "pengaturan.pilihBulanKalender" },
    { value: "CUT_OFF", label: "pengaturan.pilihCutOff" },
  ],
  "checkpoint.kamera_default": [
    { value: "belakang", label: "pengaturan.pilihKameraBelakang" },
    { value: "depan", label: "pengaturan.pilihKameraDepan" },
  ],
};

export default function TieredSettingsPanel(props: { onlyGroups?: string[]; excludeGroups?: string[]; compact?: boolean; variant?: "default" | "android-nilai" } = {}) {
  const { user, companies, sites, can } = useAuth();
  const { t } = useBahasa();
  const labelAsal = (item: SettingItem) => (LABEL_ASAL[item.origin] ? t(LABEL_ASAL[item.origin]) : item.originLabel);
  const qc = useQueryClient();
  const isSuperAdmin = user?.role === "super_admin";
  const canManage = can("settings.manage");
  const isAndroidNilai = props.variant === "android-nilai";

  // Tingkat yang sedang diedit.
  const [scope, setScope] = useState<SettingScope>(isSuperAdmin ? "global" : "company");
  const [companyId, setCompanyId] = useState<number>(
    isSuperAdmin ? companies[0]?.id ?? 0 : user?.company_id ?? 0,
  );
  const [siteId, setSiteId] = useState<number>(0);
  const [grupAktif, setGrupAktif] = useState<string>("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [pesan, setPesan] = useState<{ teks: string; tone: "ok" | "error" } | null>(null);

  const siteOptions = useMemo(
    () => sites.filter((s) => s.company_id === companyId),
    [sites, companyId],
  );

  // Nilai efektif dibaca untuk konteks yang sedang dilihat.
  const konteksCompany = scope === "global" ? 0 : companyId;
  const konteksSite = scope === "site" ? siteId : 0;

  const { data, isLoading, error } = useQuery<SettingsResponse>({
    queryKey: ["settings-values", konteksCompany, konteksSite],
    queryFn: () => {
      const params = new URLSearchParams();
      if (konteksCompany) params.set("companyId", String(konteksCompany));
      if (konteksSite) params.set("siteId", String(konteksSite));
      const qs = params.toString();
      return apiFetch<SettingsResponse>(`/api/settings/values${qs ? `?${qs}` : ""}`);
    },
  });

  const allItems = data?.items ?? [];
  const items = allItems.filter((i) => {
    if (props.onlyGroups && props.onlyGroups.length > 0) return props.onlyGroups.includes(i.group);
    if (props.excludeGroups && props.excludeGroups.length > 0) return !props.excludeGroups.includes(i.group);
    return true;
  });
  const grup = useMemo(() => {
    const urut: string[] = [];
    for (const item of items) if (!urut.includes(item.group)) urut.push(item.group);
    return urut;
  }, [items]);
  const grupTampil = grupAktif && grup.includes(grupAktif) ? grupAktif : grup[0] ?? "";
  const itemsTampil = items.filter((item) => item.group === grupTampil);

  const simpan = useMutation({
    mutationFn: (vars: { key: string; value: string }) =>
      apiFetch("/api/settings/values", {
        method: "PUT",
        body: JSON.stringify({
          key: vars.key,
          scope,
          companyId: scope === "global" ? undefined : companyId,
          siteId: scope === "site" ? siteId : undefined,
          value: vars.value,
        }),
      }),
    onSuccess: (_res, vars) => {
      setDraft((prev) => {
        const next = { ...prev };
        delete next[vars.key];
        return next;
      });
      setPesan({ teks: t("pengaturan.tierTersimpan"), tone: "ok" });
      void qc.invalidateQueries({ queryKey: ["settings-values"] });
    },
    onError: (err) =>
      setPesan({
        teks: err instanceof Error ? err.message : t("pengaturan.tierGagalSimpan"),
        tone: "error",
      }),
  });

  const kembalikan = useMutation({
    mutationFn: (key: string) =>
      apiFetch("/api/settings/values", {
        method: "DELETE",
        body: JSON.stringify({
          key,
          scope,
          companyId: scope === "global" ? undefined : companyId,
          siteId: scope === "site" ? siteId : undefined,
        }),
      }),
    onSuccess: () => {
      setPesan({ teks: t("pengaturan.tierDikembalikan"), tone: "ok" });
      void qc.invalidateQueries({ queryKey: ["settings-values"] });
    },
    onError: (err) =>
      setPesan({
        teks: err instanceof Error ? err.message : t("pengaturan.tierGagalKembali"),
        tone: "error",
      }),
  });

  const nilaiTampil = (item: SettingItem): string => {
    if (draft[item.key] !== undefined) return draft[item.key];
    if (item.type === "json") return JSON.stringify(item.value);
    return String(item.value ?? "");
  };

  /** Apakah tingkat yang sedang dipilih punya override untuk key ini. */
  const adaOverrideDiTingkatIni = (item: SettingItem) =>
    scope === "global"
      ? item.hasGlobalOverride
      : scope === "company"
        ? item.hasCompanyOverride
        : item.hasSiteOverride;

  const tingkatSiap =
    scope === "global" ? true : scope === "company" ? companyId > 0 : companyId > 0 && siteId > 0;

  if (!canManage && !can("settings.view")) {
    return (
      <Card>
        <CardContent className="py-6">
          <p className="text-sm text-[var(--lp-ink-soft)]">
            {t("pengaturan.tierTanpaIzin")}
          </p>
        </CardContent>
      </Card>
    );
  }

  const Wrapper = IS_ANDROID_BUILD ? AndroidCompactWrapper : DesktopWrapper;

  return (
    <Wrapper variant={props.variant}>
      {/* 1. Pemilih tingkat pengaturan */}
      <div className={isAndroidNilai ? "lp-nilai-scope" : "space-y-3"}>
        <div
          className={isAndroidNilai ? "lp-nilai-scope-tabs" : "flex flex-wrap items-center gap-1 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-1"}
          role="radiogroup"
          aria-label={t("pengaturan.tierTingkat")}
        >
          {(
            [
              { id: "global" as SettingScope, label: t("pengaturan.tierDefaultGlobal"), Icon: Globe2 },
              { id: "company" as SettingScope, label: t("pengaturan.tierPerPt"), Icon: Building2 },
              { id: "site" as SettingScope, label: t("pengaturan.tierPerLokasi"), Icon: MapPin },
            ] satisfies Array<{ id: SettingScope; label: string; Icon: typeof Globe2 }>
          )
            .filter((tab) => tab.id !== "global" || isSuperAdmin)
            .map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={scope === id}
                onClick={() => {
                  setScope(id);
                  setPesan(null);
                  setDraft({});
                }}
                className={isAndroidNilai
                  ? `lp-nilai-scope-tab ${scope === id ? "is-active" : ""}`
                  : `flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${
                      scope === id
                        ? "bg-[var(--lp-navy)] text-[var(--lp-surface)]"
                        : "text-[var(--lp-ink-soft)] hover:text-[var(--lp-ink)]"
                    }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
        </div>

        {scope !== "global" && (
          <div className={isAndroidNilai ? "lp-nilai-scope-fields" : "flex flex-wrap items-end gap-3"}>
            <label className={isAndroidNilai ? "lp-nilai-field" : "flex min-w-[180px] flex-1 flex-col gap-1"}>
              <span className={isAndroidNilai ? "lp-nilai-field-label" : "text-xs font-medium text-[var(--lp-ink-soft)]"}>{t("pengaturan.tierPt")}</span>
              <Select
                className={isAndroidNilai ? "lp-nilai-select" : undefined}
                value={String(companyId)}
                disabled={!isSuperAdmin}
                onChange={(e) => {
                  setCompanyId(Number(e.target.value));
                  setSiteId(0);
                  setDraft({});
                }}
              >
                {(isSuperAdmin ? companies : companies.filter((c) => c.id === user?.company_id)).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </label>
            {scope === "site" && (
              <label className={isAndroidNilai ? "lp-nilai-field" : "flex min-w-[180px] flex-1 flex-col gap-1"}>
                <span className={isAndroidNilai ? "lp-nilai-field-label" : "text-xs font-medium text-[var(--lp-ink-soft)]"}>{t("pengaturan.tierLokasiPos")}</span>
                <Select
                  className={isAndroidNilai ? "lp-nilai-select" : undefined}
                  value={String(siteId)}
                  onChange={(e) => {
                    setSiteId(Number(e.target.value));
                    setDraft({});
                  }}
                >
                  <option value="0">{t("pengaturan.tierPilihLokasi")}</option>
                  {siteOptions.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </Select>
              </label>
            )}
          </div>
        )}

        <p className={isAndroidNilai ? "lp-nilai-scope-note" : "text-xs text-[var(--lp-ink-soft)]"}>
          {isAndroidNilai
            ? t("pengaturan.tierUrutan")
            : <>{t("pengaturan.tierUrutanAwal")} <strong>{t("pengaturan.tierLokasi")}</strong> {t("pengaturan.tierMengalahkan")} <strong>{t("pengaturan.tierPt")}</strong>{t("pengaturan.tierPtMengalahkan")} <strong>{t("pengaturan.tierDefaultGlobal")}</strong>.</>}
        </p>
      </div>

      {pesan && (
        <div
          role="status"
          className={isAndroidNilai
            ? `lp-nilai-msg ${pesan.tone === "ok" ? "is-ok" : "is-error"}`
            : `rounded-lg border px-3 py-2 text-sm ${
                pesan.tone === "ok"
                  ? "border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink)]"
                  : "border-red-300 bg-red-50 text-red-700"
              }`}
        >
          {pesan.teks}
        </div>
      )}


      {items.length === 0 && (
        <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] px-3 py-4 text-sm text-[var(--lp-ink-soft)]">
          {t("pengaturan.tierKosong")}
        </div>
      )}
      {/* 2. Kelompok pengaturan */}
      {grup.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t("pengaturan.tierKelompok")}>
          {grup.map((g) => (
            <button
              key={g}
              type="button"
              role="tab"
              aria-selected={grupTampil === g}
              onClick={() => setGrupAktif(g)}
              className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold ${
                grupTampil === g
                  ? "border-[var(--lp-navy)] bg-[var(--lp-navy)] text-[var(--lp-surface)]"
                  : "border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink-soft)]"
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      )}

      {/* 3. Daftar pengaturan */}
      {isLoading && <p className="text-sm text-[var(--lp-ink-soft)]"><CincinMuat />{t("pengaturan.tierMemuat")}</p>}
      {error && (
        <p className="text-sm text-red-600">
          {error instanceof Error ? error.message : t("pengaturan.tierGagalMuat")}
        </p>
      )}

      {!isLoading && !tingkatSiap && (
        <p className="text-sm text-[var(--lp-ink-soft)]">
          {scope === "site" ? t("pengaturan.tierPilihLokasiDulu") : t("pengaturan.tierPilihPtDulu")}
        </p>
      )}

      {!isLoading && tingkatSiap && (
        <div className={isAndroidNilai ? "lp-nilai-list" : "space-y-2"}>
          {itemsTampil.map((item) => {
            const bisaDiaturDiSini = scope !== "site" || item.perSite;
            // Pengaturan khusus Super Admin: admin PT hanya melihat.
            const bolehUbah = canManage && (!item.superAdminOnly || isSuperAdmin);
            const berubah = draft[item.key] !== undefined;
            const batasText = (item.min !== null || item.max !== null)
              ? t("pengaturan.tierBatas", { rentang: `${item.min ?? 0}${item.max !== null ? ` - ${item.max}` : "+"}${item.unit ? ` ${item.unit}` : ""}` })
              : "";
            const control = !bisaDiaturDiSini ? (
              <p className="text-xs text-[var(--lp-ink-soft)]">{t("pengaturan.tierHanyaPt")}</p>
            ) : item.type === "bool" ? (
              <Select
                className={isAndroidNilai ? "lp-nilai-input" : "max-w-[160px]"}
                value={nilaiTampil(item) === "true" ? "true" : "false"}
                disabled={!bolehUbah}
                onChange={(e) => setDraft((p) => ({ ...p, [item.key]: e.target.value }))}
              >
                <option value="true">{t("pengaturan.ya")}</option>
                <option value="false">{t("pengaturan.tidak")}</option>
              </Select>
            ) : PILIHAN_TETAP[item.key] ? (
              <Select
                className={isAndroidNilai ? "lp-nilai-input" : "max-w-[340px]"}
                value={nilaiTampil(item)}
                disabled={!bolehUbah}
                onChange={(e) => setDraft((p) => ({ ...p, [item.key]: e.target.value }))}
              >
                {PILIHAN_TETAP[item.key].map((o) => (
                  <option key={o.value} value={o.value}>{t(o.label)}</option>
                ))}
              </Select>
            ) : (
              <div className={isAndroidNilai ? "lp-nilai-input-wrap" : "flex items-center gap-2"}>
                <Input
                  className={isAndroidNilai ? "lp-nilai-input tabular-nums" : "max-w-[160px] tabular-nums"}
                  type={item.type === "int" || item.type === "float" ? "number" : item.type === "time" ? "time" : "text"}
                  inputMode={item.type === "int" ? "numeric" : undefined}
                  min={item.min ?? undefined}
                  max={item.max ?? undefined}
                  value={nilaiTampil(item)}
                  disabled={!bolehUbah}
                  aria-label={item.label}
                  onChange={(e) => setDraft((p) => ({ ...p, [item.key]: e.target.value }))}
                />
                {item.unit && <span className={isAndroidNilai ? "lp-nilai-unit" : "text-xs text-[var(--lp-ink-soft)]"}>{item.unit}</span>}
              </div>
            );

            if (isAndroidNilai) {
              return (
                <div key={item.key} className="lp-nilai-card">
                  <div className="lp-nilai-card-head">
                    <div className="lp-nilai-card-title-wrap">
                      <p className="lp-nilai-card-title">{item.label}</p>
                      {item.help && <p className="lp-nilai-card-help">{item.help}</p>}
                    </div>
                    <StatusText tone={originTone(item.origin)}>{labelAsal(item)}</StatusText>
                  </div>

                  <div className="lp-nilai-card-row">
                    <div className="lp-nilai-control">{control}</div>
                    {bisaDiaturDiSini && canManage && (
                      <Button size="sm" className="lp-nilai-save" disabled={!berubah || simpan.isPending} onClick={() => simpan.mutate({ key: item.key, value: draft[item.key] })}>
                        <Save className="h-4 w-4" aria-hidden="true" />
                        <span>{t("pengaturan.simpan")}</span>
                      </Button>
                    )}
                  </div>

                  <div className="lp-nilai-card-foot">
                    <span className="lp-nilai-batas">{batasText}</span>
                    {bisaDiaturDiSini && canManage && (
                      <button
                        type="button"
                        className="lp-nilai-reset"
                        disabled={!adaOverrideDiTingkatIni(item) || kembalikan.isPending}
                        title={adaOverrideDiTingkatIni(item) ? t("pengaturan.tierHapusKhusus") : t("pengaturan.tierSudahDefault")}
                        onClick={() => kembalikan.mutate(item.key)}
                      >
                        {t("pengaturan.tierKembalikan")}
                      </button>
                    )}
                  </div>
                </div>
              );
            }

            return (
              <div key={item.key} className="rounded-[var(--lp-radius-control)] border border-[var(--lp-line)] bg-[var(--lp-surface)] p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[var(--lp-ink)]">{item.label}</p>
                    {item.help && <p className="mt-0.5 text-xs text-[var(--lp-ink-soft)]">{item.help}</p>}
                  </div>
                  <StatusText tone={originTone(item.origin)}>{labelAsal(item)}</StatusText>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {control}
                  {bisaDiaturDiSini && canManage && (
                    <>
                      <Button size="sm" disabled={!berubah || simpan.isPending} onClick={() => simpan.mutate({ key: item.key, value: draft[item.key] })}>
                        <Save className="h-4 w-4" aria-hidden="true" />
                        <span>{t("pengaturan.simpan")}</span>
                      </Button>
                      <Button size="sm" variant="outline" disabled={!adaOverrideDiTingkatIni(item) || kembalikan.isPending}
                        title={adaOverrideDiTingkatIni(item) ? t("pengaturan.tierHapusKhusus") : t("pengaturan.tierSudahDefault")}
                        onClick={() => kembalikan.mutate(item.key)}>
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        <span>{t("pengaturan.tierKembalikanDefault")}</span>
                      </Button>
                    </>
                  )}
                </div>

                {batasText && <p className="mt-1.5 text-[11px] text-[var(--lp-ink-soft)]">{batasText}</p>}
              </div>
            );
          })}
        </div>
      )}
    </Wrapper>
  );
}

function DesktopWrapper({ children }: { children: React.ReactNode }) {
  const { t } = useBahasa();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("pengaturan.tierJudul")}</CardTitle>
        <CardDescription>
          {t("pengaturan.tierDesk")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function AndroidCompactWrapper({ children, variant }: { children: React.ReactNode; variant?: "default" | "android-nilai" }) {
  const { t } = useBahasa();
  if (variant === "android-nilai") { return <div className="lp-nilai-panel">{children}</div>; }
  return (
    <AndroidCompactCard
      title={t("pengaturan.tierJudul")}
      description={t("pengaturan.tierDeskRingkas")}
    >
      <div className="space-y-3">{children}</div>
    </AndroidCompactCard>
  );
}
