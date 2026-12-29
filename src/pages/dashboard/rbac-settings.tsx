import { FITUR_KASBON } from "@/lib/fitur";
import { ProgressRing } from "@/components/ui/progress-ring";
import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Save, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { PERMISSION_CATALOG, PERMISSION_GROUPS, type RoleKey } from "@/lib/rbac";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";
import { pengaturanId } from "@/lib/bahasa/modul/pengaturan";

/**
 * Nama izin & grup datang dari katalog server (bahasa Indonesia). Bila kamus
 * punya terjemahan untuk kunci izin itu, pakai terjemahan; kalau tidak (izin
 * baru dari server), tampilkan teks server apa adanya.
 */
function kunciKamus(kunci: string): KunciTeks | null {
  return kunci in pengaturanId ? (kunci as KunciTeks) : null;
}
const slugGrup = (grup: string) => grup.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");

interface RoleSettingItem {
  role: RoleKey;
  displayName: string;
  permissions: Record<string, boolean>;
  customized: boolean;
}

interface RbacSettingsResponse {
  companyId: number;
  company: { id: number; code: string; name: string };
  editableRoles: RoleKey[];
  roles: RoleSettingItem[];
  catalog: Array<{ key: string; label: string; group: string; hint?: string }>;
}

/**
 * Panel khusus Super Admin / pengelola RBAC: mengatur nama jabatan dan
 * checklist hak akses setiap peran untuk satu perusahaan. Setiap perusahaan
 * memiliki konfigurasinya sendiri sehingga data antar-PT tetap terisolasi.
 */
export default function RbacSettingsPanel() {
  const { user, companies, selectedCompanyId, refreshProfile } = useAuth();
  const { t } = useBahasa();
  const terjemahAtau = (kunci: string, cadangan: string) => {
    const k = kunciKamus(kunci);
    return k ? t(k) : cadangan;
  };
  const isSuperAdmin = user?.role === "super_admin";
  const [companyId, setCompanyId] = useState<number | null>(null);
  const [roles, setRoles] = useState<RoleSettingItem[]>([]);
  const [activeRole, setActiveRole] = useState<RoleKey | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (companyId !== null) return;
    if (isSuperAdmin) {
      const first = selectedCompanyId || companies[0]?.id || null;
      if (first) setCompanyId(first);
    } else if (user?.company_id) {
      setCompanyId(user.company_id);
    }
  }, [companyId, companies, isSuperAdmin, selectedCompanyId, user?.company_id]);

  const query = useQuery({
    queryKey: ["rbac-settings", companyId],
    enabled: companyId !== null,
    queryFn: () =>
      apiFetch<RbacSettingsResponse>(
        `/api/rbac/settings${companyId ? `?companyId=${companyId}` : ""}`,
      ),
  });

  useEffect(() => {
    if (!query.data) return;
    setRoles(query.data.roles.filter((item) => item.role !== "super_admin"));
    setActiveRole((prev) => prev ?? query.data.editableRoles[0] ?? null);
    setError("");
    setSaved(false);
  }, [query.data]);

  const catalog = query.data?.catalog ?? PERMISSION_CATALOG;
  const editableRoles = query.data?.editableRoles ?? [];

  const groupedCatalog = useMemo(() => {
    return PERMISSION_GROUPS.map((group) => ({
      group,
      items: catalog.filter((item) => item.group === group),
    })).filter((entry) => entry.items.length > 0 && (FITUR_KASBON || entry.group !== "Kasbon"));
  }, [catalog]);

  const active = roles.find((item) => item.role === activeRole) ?? roles[0] ?? null;

  const updateRole = (role: RoleKey, updater: (item: RoleSettingItem) => RoleSettingItem) => {
    setRoles((prev) => prev.map((item) => (item.role === role ? updater(item) : item)));
    setSaved(false);
  };

  const togglePermission = (key: string) => {
    if (!active) return;
    updateRole(active.role, (item) => ({
      ...item,
      permissions: { ...item.permissions, [key]: !item.permissions[key] },
    }));
  };

  const save = async () => {
    if (!companyId) return;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await apiFetch<RbacSettingsResponse>("/api/rbac/settings", {
        method: "PUT",
        body: JSON.stringify({
          companyId,
          roles: roles.map((item) => ({
            role: item.role,
            displayName: item.displayName,
            permissions: item.permissions,
          })),
        }),
      });
      setSaved(true);
      // Perbarui profil agar perubahan nama jabatan/hak akses langsung terasa.
      void refreshProfile();
      await query.refetch();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("pengaturan.rbacGagalSimpan"));
    } finally {
      setSaving(false);
    }
  };

  if (query.isLoading) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] px-4 py-6 text-sm text-[var(--lp-ink-soft)]">
        <ProgressRing ukuran={16} warna="currentColor" />
        {t("pengaturan.rbacMemuat")}
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="rounded-lg border border-[var(--lp-alert)] bg-[var(--lp-surface)] px-4 py-3 text-sm text-[var(--lp-alert-ink)]" role="alert">
        {query.error instanceof Error
          ? query.error.message
          : t("pengaturan.rbacGagalMuat")}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-base font-bold text-[var(--lp-ink)]">
              <ShieldCheck className="h-4 w-4 text-[var(--lp-safe-ink)]" aria-hidden="true" />
              {t("pengaturan.rbacJudul")}
            </h2>
            <p className="mt-1 text-sm text-[var(--lp-ink-soft)]">
              {t("pengaturan.rbacDesk")}
            </p>
          </div>
          {isSuperAdmin && companies.length > 0 ? (
            <div className="w-full sm:w-64">
              <label className="mb-1 block text-sm font-medium">{t("pengaturan.rbacPerusahaan")}</label>
              <Select
                value={companyId ?? ""}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setCompanyId(next);
                  setActiveRole(null);
                }}
              >
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <p className="text-sm font-medium text-[var(--lp-ink-soft)]">
              {query.data?.company?.name}
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <div className="space-y-1 rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-2">
          <p className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-[var(--lp-ink-soft)]">
            {t("pengaturan.rbacDaftarPeran")}
          </p>
          {roles.map((role) => (
            <button
              key={role.role}
              type="button"
              onClick={() => setActiveRole(role.role)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium ${
                active?.role === role.role
                  ? "bg-[var(--lp-navy)] text-white"
                  : "text-[var(--lp-ink)] hover:bg-[var(--lp-line-soft)]"
              }`}
            >
              <span className="truncate">{role.displayName || role.role}</span>
              {role.customized ? (
                <span
                  className={`shrink-0 text-[10px] font-semibold ${
                    active?.role === role.role ? "text-white/70" : "text-[var(--lp-ink-soft)]"
                  }`}
                >
                  {t("pengaturan.rbacKhusus")}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        {active ? (
          <div className="rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-4">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--lp-line)] pb-3">
              <div className="min-w-0 flex-1">
                <label className="mb-1 block text-sm font-medium">
                  {t("pengaturan.rbacNamaJabatan", { peran: active.role })}
                </label>
                <Input
                  value={active.displayName}
                  maxLength={80}
                  onChange={(event) =>
                    updateRole(active.role, (item) => ({
                      ...item,
                      displayName: event.target.value,
                    }))
                  }
                />
              </div>
              <Button size="sm" onClick={() => void save()} disabled={saving}>
                {saving ? (
                  <ProgressRing ukuran={16} warna="currentColor" />
                ) : (
                  <Save className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{saving ? t("pengaturan.menyimpan") : t("pengaturan.simpan")}</span>
              </Button>
            </div>

            {error ? (
              <p className="mt-3 rounded-lg border border-[var(--lp-alert)] px-3 py-2 text-sm text-[var(--lp-alert-ink)]" role="alert">
                {error}
              </p>
            ) : null}
            {saved ? (
              <p className="mt-3 rounded-lg border border-[var(--lp-safe)] px-3 py-2 text-sm text-[var(--lp-safe-ink)]" role="status">
                {t("pengaturan.rbacTersimpan")}
              </p>
            ) : null}

            <div className="mt-4 space-y-5">
              {groupedCatalog.map((entry) => (
                <div key={entry.group}>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--lp-ink-soft)]">
                    {terjemahAtau(`pengaturan.grup.${slugGrup(entry.group)}`, entry.group)}
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {entry.items.map((permission) => {
                      const checked = active.permissions[permission.key] === true;
                      return (
                        <label
                          key={permission.key}
                          className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--lp-line)] px-3 py-2 text-sm hover:bg-[var(--lp-line-soft)]"
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5 h-4 w-4 accent-[var(--lp-navy)]"
                            checked={checked}
                            onChange={() => togglePermission(permission.key)}
                          />
                          <span>
                            <span className="block font-medium">{terjemahAtau(`pengaturan.izin.${permission.key}`, permission.label)}</span>
                            {permission.hint ? (
                              <span className="mt-0.5 block text-xs text-[var(--lp-ink-soft)]">
                                {terjemahAtau(`pengaturan.izinHint.${permission.key}`, permission.hint)}
                              </span>
                            ) : null}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <p className="mt-4 text-xs text-[var(--lp-ink-soft)]">
              {t("pengaturan.rbacCatatan", { n: editableRoles.length })}
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] px-4 py-6 text-sm text-[var(--lp-ink-soft)]">
            {t("pengaturan.rbacPilihPeran")}
          </div>
        )}
      </div>
    </div>
  );
}
