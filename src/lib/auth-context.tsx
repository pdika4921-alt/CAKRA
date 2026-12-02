import React, { createContext, useContext, useEffect, useState } from "react";
import { apiFetch, getAuthToken, setAuthToken } from "./api";
import type { IndonesiaTimezone } from "./format";

export type AppTheme = "dark" | "light" | "auto";

export interface CurrentUser {
  id: number;
  company_id: number;
  site_id: number | null;
  nik: string;
  full_name: string;
  email: string;
  role: "super_admin" | "company_admin" | "supervisor" | "guard" | "client";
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
  loginWithToken: (token: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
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
    }>("/api/auth/me");
    setUser(data.user);
    setCompanies(data.companies);
    setSites(data.sites);
    setSelectedCompanyId((prev) => prev ?? data.user.company_id);
    if (data.user.site_id) {
      setSelectedSiteId(data.user.site_id);
      const userSite = data.sites.find((s) => s.id === data.user.site_id);
      if (userSite) setTimezone(userSite.timezone);
    }
  };

  // Pulihkan sesi dari sessionStorage saat aplikasi dibuka / tab di-refresh
  useEffect(() => {
    if (getAuthToken()) {
      refreshProfile().catch(() => {
        // token kedaluwarsa/ tidak valid — biarkan RequireAuth mengarahkan ke login
      });
    }
  }, []);

  const loginWithToken = async (token: string) => {
    setAuthToken(token);
    await refreshProfile();
  };

  const logout = async () => {
    try {
      if (getAuthToken()) {
        await apiFetch("/api/auth/logout", { method: "POST" });
      }
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setCompanies([]);
    setSites([]);
    setSelectedCompanyId(null);
    setSelectedSiteId(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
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
        loginWithToken,
        logout,
        refreshProfile,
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
