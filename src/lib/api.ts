import {
  API_BASE_URL,
  apiUrl,
  getApiBaseCandidates,
  setActiveApiBase,
} from "./api-base";

// Sesi Bearer token disimpan di sessionStorage untuk web agar tidak menempel
// permanen di perangkat bersama. Di APK, token disimpan di localStorage agar
// sesi bertahan saat aplikasi ditutup (cold start) dan dapat diperpanjang
// dengan refresh token. Untuk keamanan maksimum di perangkat, gunakan
// penyimpanan terenkripsi platform; wrapper ini menjadi fallback yang aman
// untuk WebView.
const IS_NATIVE_BUILD = import.meta.env.MODE === "android";
const TOKEN_KEY = "aplikasi-patroli.session";
const REFRESH_KEY = "aplikasi-patroli.refresh";

function authStorage(): Storage | null {
  try {
    return IS_NATIVE_BUILD ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function readStoredToken(): string | null {
  try {
    return authStorage()?.getItem(TOKEN_KEY) ?? null;
  } catch {
    // storage tidak tersedia (mode privasi ketat / storage penuh)
    return null;
  }
}

let memoryToken: string | null = readStoredToken();
let memoryRefreshToken: string | null = (() => {
  try {
    return authStorage()?.getItem(REFRESH_KEY) ?? null;
  } catch {
    return null;
  }
})();

export function setAuthToken(token: string | null) {
  memoryToken = token;
  try {
    if (token) {
      authStorage()?.setItem(TOKEN_KEY, token);
    } else {
      authStorage()?.removeItem(TOKEN_KEY);
    }
  } catch {
    // abaikan: token tetap hidup di memori untuk sesi ini
  }
}

export function setRefreshToken(token: string | null) {
  memoryRefreshToken = token;
  try {
    if (token) {
      authStorage()?.setItem(REFRESH_KEY, token);
    } else {
      authStorage()?.removeItem(REFRESH_KEY);
    }
  } catch {
    // abaikan
  }
}

export function getRefreshToken(): string | null {
  return memoryRefreshToken;
}

export function clearAuthTokens() {
  setAuthToken(null);
  setRefreshToken(null);
}


export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Endpoint yang tidak boleh memicu refresh otomatis (agar tidak rekursif
// atau menutupi pesan kesalahan kredensial/OTP yang sebenarnya).
const NO_REFRESH_PATHS = [
  "/api/auth/request-otp",
  "/api/auth/verify-otp",
  "/api/auth/refresh",
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/register-company",
  "/api/auth/logout",
];

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (!memoryRefreshToken) return null;
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const result = await apiFetch<{ token: string }>(
          "/api/auth/refresh",
          {
            method: "POST",
            body: JSON.stringify({ refreshToken: memoryRefreshToken }),
          },
          { skipRefresh: true },
        );
        setAuthToken(result.token);
        return result.token;
      } catch {
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

export async function apiDownloadBlob(url: string, options: RequestInit = {}): Promise<Blob> {
  const candidates = getApiBaseCandidates();
  let lastError: unknown = null;
  for (const base of candidates) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const attempt = await fetch(apiUrl(url, base), {
        ...options,
        signal: options.signal ?? controller.signal,
      });
      if (attempt.ok) return await attempt.blob();
      lastError = new ApiError(attempt.status, "Unduh file gagal.");
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Unduh file gagal.");
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {},
  internal: { skipRefresh?: boolean } = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (memoryToken) {
    headers.set("Authorization", `Bearer ${memoryToken}`);
  }

  // Coba alamat aktif lebih dulu, lalu alamat konfigurasi, lalu cadangan
  // (mis. 10.0.2.2 untuk emulator Android). Hanya beralih ke alamat
  // berikutnya bila koneksi gagal atau server membalas HTML (SPA fallback),
  // bukan saat server membalas JSON seperti 401/403.
  const candidates = getApiBaseCandidates();
  let res: Response | null = null;
  let text = "";
  let usedBase = "";
  let networkError: unknown = null;
  let htmlError: ApiError | null = null;

  for (const base of candidates) {
    const controller = new AbortController();
    const timeout = options.signal
      ? null
      : setTimeout(() => controller.abort(), 8000);
    try {
      const attempt = await fetch(apiUrl(url, base), {
        ...options,
        headers,
        signal: options.signal ?? controller.signal,
      });
      const body = await attempt.text();
      if (/^\s*(<!doctype html|<html[\s>])/i.test(body)) {
        htmlError = new ApiError(
          attempt.status === 200 ? 502 : attempt.status,
          "Server mengembalikan halaman web, bukan data API. Pastikan backend terbaru sudah dijalankan ulang.",
        );
        continue;
      }
      res = attempt;
      text = body;
      usedBase = base;
      break;
    } catch (error) {
      networkError = error;
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  if (!res) {
    if (htmlError) throw htmlError;
    void networkError;
    throw new Error(
      API_BASE_URL
        ? `Tidak dapat menjangkau server di ${API_BASE_URL}. Pastikan server menyala dan HP terhubung Wi-Fi yang sama.`
        : "Tidak dapat menjangkau server. Periksa koneksi internet Anda.",
    );
  }

  if (usedBase) {
    setActiveApiBase(usedBase);
  }

  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const canRefresh =
      res.status === 401 &&
      !internal.skipRefresh &&
      Boolean(memoryRefreshToken) &&
      !NO_REFRESH_PATHS.some((path) => url.startsWith(path));
    if (canRefresh) {
      const fresh = await refreshAccessToken();
      if (fresh) {
        return apiFetch<T>(url, options, { skipRefresh: true });
      }
      // Refresh token ditolak: bersihkan sesi dan minta aplikasi kembali ke login.
      clearAuthTokens();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("auth:expired"));
      }
    }
    // Langganan perusahaan berakhir: minta aplikasi menampilkan layar kunci.
    if (res.status === 402 && data.code === "SUBSCRIPTION_LOCKED" && typeof window !== "undefined") {
      window.dispatchEvent(new Event("subscription:locked"));
    }
    throw new ApiError(
      res.status,
      String(data.error || `Permintaan gagal (${res.status})`),
    );
  }

  return data as T;
}
