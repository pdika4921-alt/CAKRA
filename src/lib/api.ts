import {
  API_BASE_URL,
  apiUrl,
  getApiBaseCandidates,
  setActiveApiBase,
} from "./api-base";

// Sesi Bearer token disimpan di sessionStorage: bertahan selama tab/browser
// masih terbuka (refresh halaman tidak memutus sesi), tetapi otomatis
// hilang saat tab ditutup sehingga tidak dipertahankan antar sesi.
// localStorage sengaja TIDAK dipakai agar token tidak selamanya menempel
// di perangkat bersama.
const TOKEN_KEY = "aplikasi-patroli.session";

function readStoredToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    // sessionStorage tidak tersedia (mode privasi ketat / storage penuh)
    return null;
  }
}

let memoryToken: string | null = readStoredToken();

export function setAuthToken(token: string | null) {
  memoryToken = token;
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // abaikan: token tetap hidup di memori untuk sesi ini
  }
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

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {},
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
    throw new ApiError(
      res.status,
      String(data.error || `Permintaan gagal (${res.status})`),
    );
  }

  return data as T;
}
