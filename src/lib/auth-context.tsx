import React, { createContext, useContext, useEffect, useState } from "react";
import { DEFAULT_ROLE_PERMISSIONS, type RoleKey } from "./rbac";
import {
  apiFetch,
  clearAuthTokens,
  getAuthToken,
  getRefreshToken,
  setAuthToken,
  setRefreshToken,
} from "./api";
import type { IndonesiaTimezone } from "./format";
import type { SubscriptionState } from "./subscription";

export type AppTheme = "dark" | "light" | "auto";

export interface CurrentUser {
  id: number;
  company_id: number;
  site_id: number | null;
  nik: string;
  full_name: string;
  email: string;
  role: "super_admin" | "owner" | "company_admin" | "supervisor" | "guard" | "client";
  role_label?: string;
  role_display_name?: string;
  permissions?: Record<string, boolean>;
}

export interface CompanyItem {
  id: number;
  code: string;
  name: string;
  sos_escalation_minutes: number;
}

export interface SiteItem {
  id: number;
  company_id: number;
  code: string;
  name: string;
  address: string;
  timezone: IndonesiaTimezone;
  lat: number;
  lng: number;
  geofence_radius_m: number;
}

interface AuthContextValue {
  user: CurrentUser | null;
  /** Status langganan perusahaan pengguna (null untuk Super Admin). */
  subscription: SubscriptionState | null;
  companies: CompanyItem[];
  sites: SiteItem[];
  selectedCompanyId: number | null;
  setSelectedCompanyId: (id: number) => void;
  selectedSiteId: number | null;
  setSelectedSiteId: (id: number | null) => void;
  timezone: IndonesiaTimezone;
  setTimezone: (tz: IndonesiaTimezone) => void;
  theme: AppTheme;
  setTheme: (t: AppTheme) => void;
  isDarkEffective: boolean;
  isBootstrapping: boolean;
  loginWithToken: (token: string, refreshToken?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  can: (permission: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionState | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [sites, setSites] = useState<SiteItem[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(null);
  const [selectedSiteId, setSelectedSiteId] = useState<number | null>(null);
  const [timezone, setTimezone] = useState<IndonesiaTimezone>("WIB");
  const [theme, setTheme] = useState<AppTheme>("light");
  const [isDarkEffective, setIsDarkEffective] = useState(false);

  useEffect(() => {
    const applyTheme = () => {
      const systemDark =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-color-scheme: dark)").matches;
      const shouldDark = theme === "dark" || (theme === "auto" && systemDark);
      setIsDarkEffective(shouldDark);
      document.documentElement.classList.toggle("dark", shouldDark);
    };
    applyTheme();
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    mq?.addEventListener?.("change", applyTheme);
    return () => mq?.removeEventListener?.("change", applyTheme);
  }, [theme]);

  const refreshProfile = async () => {
    if (!getAuthToken()) return;
    const data = await apiFetch<{
      user: CurrentUser;
      companies: CompanyItem[];
      sites: SiteItem[];
      subscription?: SubscriptionState | null;
    }>("/api/auth/me");
    setUser(data.user);
    setSubscription(data.subscription ?? null);
    setCompanies(data.companies);
    setSites(data.sites);
    setSelectedCompanyId((prev) => prev ?? data.user.company_id);
    if (data.user.site_id) {
      setSelectedSiteId(data.user.site_id);
      const userSite = data.sites.find((s) => s.id === data.user.site_id);
      if (userSite) setTimezone(userSite.timezone);
    }
  };

  // Pulihkan sesi dari storage saat aplikasi dibuka / tab di-refresh.
  // Jika access token sudah kedaluwarsa tetapi refresh token masih ada,
  // minta token baru dulu agar pengguna APK tidak perlu login ulang.
  useEffect(() => {
    let cancelled = false;
    const bootstrap = async () => {
      try {
        const hasAccess = Boolean(getAuthToken());
        const hasRefresh = Boolean(getRefreshToken());
        if (!hasAccess && !hasRefresh) return;

        if (hasAccess) {
          try {
            await refreshProfile();
            return;
          } catch {
            // lanjut ke percobaan refresh di bawah
          }
        }

        if (!hasRefresh) {
          clearAuthTokens();
          return;
        }
        try {
          const result = await apiFetch<{ token: string }>("/api/auth/refresh", {
            method: "POST",
            body: JSON.stringify({ refreshToken: getRefreshToken() }),
          });
          if (cancelled) return;
          setAuthToken(result.token);
          await refreshProfile();
        } catch {
          if (!cancelled) clearAuthTokens();
        }
      } finally {
        if (!cancelled) setIsBootstrapping(false);
      }
    };
    void bootstrap();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // apiFetch memancarkan event ini saat refresh token ditolak. Sesi lokal
  // dibersihkan dan RequireAuth otomatis mengarahkan pengguna ke Login.
  useEffect(() => {
    const handleExpired = () => {
      clearAuthTokens();
      setUser(null);
      setCompanies([]);
      setSites([]);
      setSelectedCompanyId(null);
      setSelectedSiteId(null);
    };
    window.addEventListener("auth:expired", handleExpired);
    return () => window.removeEventListener("auth:expired", handleExpired);
  }, []);

  // Server menolak request karena langganan habis: muat ulang status agar
  // layar kunci langsung tampil. Status juga dicek ulang tiap 5 menit.
  useEffect(() => {
    if (!user) return;
    let pending = false;
    let lastAt = 0;
    const reload = () => {
      // Banyak query bisa ditolak bersamaan: cukup muat ulang sekali per 20 detik.
      if (pending || Date.now() - lastAt < 20_000) return;
      pending = true;
      lastAt = Date.now();
      void refreshProfile()
        .catch(() => undefined)
        .finally(() => {
          pending = false;
        });
    };
    window.addEventListener("subscription:locked", reload);
    const timer = window.setInterval(reload, 5 * 60_000);
    return () => {
      window.removeEventListener("subscription:locked", reload);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const loginWithToken = async (token: string, refreshToken?: string) => {
    setAuthToken(token);
    setRefreshToken(refreshToken ?? null);
    await refreshProfile();
  };

  // Bila server tidak mengirim peta izin (versi lama), pakai izin bawaan peran
  // agar menu tidak terus dialihkan.
  const can = (permission: string) => {
    if (!user) return false;
    if (user.permissions) return user.permissions[permission] === true;
    const role = user.role as RoleKey;
    return DEFAULT_ROLE_PERMISSIONS[role]?.[permission] === true;
  };

  const logout = async () => {
    try {
      if (getAuthToken()) {
        await apiFetch("/api/auth/logout", { method: "POST" });
      }
    } catch {
      // ignore
    }
    clearAuthTokens();
    setUser(null);
    setSubscription(null);
    setCompanies([]);
    setSites([]);
    setSelectedCompanyId(null);
    setSelectedSiteId(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        subscription,
        companies,
        sites,
        selectedCompanyId,
        setSelectedCompanyId,
        selectedSiteId,
        setSelectedSiteId,
        timezone,
        setTimezone,
        theme,
        setTheme,
        isDarkEffective,
        isBootstrapping,
        loginWithToken,
        logout,
        refreshProfile,
        can,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
