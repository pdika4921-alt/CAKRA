import {
  API_BASE_URL,
  apiUrl,
  getApiBaseCandidates,
  setActiveApiBase,
} from "./api-base";

// Modul 1.2 — token sesi disimpan di Android Keystore / iOS Keychain untuk
// APK (lihat secure-token-store.ts), dengan cermin localStorage agar
// pembacaan saat aplikasi dibuka tetap sinkron. Web memakai localStorage
// supaya sesi bertahan setelah tab ditutup; kerahasiaan dijaga oleh umur
// access token yang pendek + rotasi refresh token di server.
import {
  bacaTokenAman,
  bacaTokenSinkron,
  tulisToken,
  waktuKedaluwarsaToken,
} from "./secure-token-store";
import { headerIntegritas } from "@/lib/integritas";

let memoryToken: string | null = bacaTokenSinkron("access");
let memoryRefreshToken: string | null = bacaTokenSinkron("refresh");

export function setAuthToken(token: string | null) {
  memoryToken = token;
  void tulisToken("access", token);
}

export function setRefreshToken(token: string | null) {
  memoryRefreshToken = token;
  void tulisToken("refresh", token);
}

/**
 * Memuat token dari penyimpanan aman perangkat. Dipanggil sekali saat
 * aplikasi dibuka (sebelum memulihkan sesi), karena API Keystore async
 * sedangkan pembacaan awal di atas bersifat sinkron.
 */
export async function muatTokenDariPenyimpananAman(): Promise<void> {
  const [akses, refresh] = await Promise.all([
    bacaTokenAman("access"),
    bacaTokenAman("refresh"),
  ]);
  if (akses && akses !== memoryToken) memoryToken = akses;
  if (refresh && refresh !== memoryRefreshToken) memoryRefreshToken = refresh;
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

/**
 * Server tidak terjangkau (offline, sinyal lemah, waktu habis). Dipakai
 * antrean offline untuk membedakan "simpan dulu, kirim nanti" dari
 * penolakan server (ApiError) yang tidak akan berhasil bila diulang.
 */
export class GalatJaringan extends Error {}

/** True bila galat ini berarti server belum terjangkau (boleh dicoba lagi nanti). */
export function apakahGalatJaringan(error: unknown): boolean {
  if (error instanceof GalatJaringan) return true;
  if (error instanceof ApiError) return error.status === 502 || error.status === 503 || error.status === 504;
  return false;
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

/**
 * Hanya SATU proses refresh dalam satu waktu; request lain menunggu di
 * antrean promise yang sama (Bagian C: "5 request bersamaan saat token habis
 * -> hanya 1 refresh").
 */
let refreshPromise: Promise<string | null> | null = null;

/** Galat jaringan: kegagalan refresh TIDAK boleh dianggap sesi berakhir. */
export class RefreshGagalJaringan extends Error {}

/** Penanda hasil refresh terakhir, agar 401 bisa dibedakan dari offline. */
let refreshTerakhirGagalKarenaJaringan = false;

export function refreshGagalKarenaJaringan(): boolean {
  return refreshTerakhirGagalKarenaJaringan;
}

async function refreshAccessToken(): Promise<string | null> {
  if (!memoryRefreshToken) return null;
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const result = await apiFetch<{ token: string; refreshToken?: string }>(
          "/api/auth/refresh",
          {
            method: "POST",
            body: JSON.stringify({ refreshToken: memoryRefreshToken }),
          },
          { skipRefresh: true },
        );
        setAuthToken(result.token);
        // Server merotasi refresh token: generasi baru WAJIB disimpan, kalau
        // tidak, pemakaian berikutnya akan dianggap token dicuri dan sesi
        // dibatalkan.
        if (result.refreshToken) setRefreshToken(result.refreshToken);
        refreshTerakhirGagalKarenaJaringan = false;
        return result.token;
      } catch (error) {
        // Server menolak (401/403) = sesi memang berakhir.
        // Gagal menjangkau server = offline: JANGAN logout.
        refreshTerakhirGagalKarenaJaringan = !(error instanceof ApiError);
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

/**
 * Modul 1.2 — refresh proaktif: memperbarui access token SEBELUM habis
 * (saat aplikasi kembali dibuka atau menjelang kedaluwarsa), supaya request
 * pertama setelah kembali dari latar belakang tidak pernah kena 401.
 */
const AMBANG_REFRESH_DINI_MS = 5 * 60 * 1000;

export async function segarkanTokenBilaHampirHabis(): Promise<void> {
  if (!memoryRefreshToken) return;
  const exp = waktuKedaluwarsaToken(memoryToken);
  // Tidak ada access token / tidak terbaca / sisa umur < ambang -> refresh.
  if (exp === null || exp - Date.now() < AMBANG_REFRESH_DINI_MS) {
    await refreshAccessToken();
  }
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
  // Hasil deteksi Fake GPS / root terakhir (hanya APK). Lihat lib/integritas.ts.
  const integritas = headerIntegritas();
  if (integritas && !headers.has("X-Integritas")) headers.set("X-Integritas", integritas);

  // Coba alamat aktif lebih dulu, lalu alamat konfigurasi, lalu cadangan
  // (mis. 10.0.2.2 untuk emulator Android). Hanya beralih ke alamat
  // berikutnya bila koneksi gagal atau server membalas HTML (SPA fallback),
  // bukan saat server membalas JSON seperti 401/403.
  const candidates = getApiBaseCandidates();
  /*
    Batas waktu per jenis permintaan. 8 detik cukup untuk membaca data, tetapi
    terlalu pendek untuk mengunggah foto atau mengirim laporan di sinyal
    seluler — dulu permintaan dibatalkan di tengah jalan dan petugas melihat
    "Tidak dapat menjangkau server" padahal server sehat.
  */
  const metode = String(options.method || "GET").toUpperCase();
  const batasMs =
    options.body instanceof FormData ? 90_000 : metode === "GET" || metode === "HEAD" ? 8_000 : 30_000;
  let waktuHabis = false;
  let res: Response | null = null;
  let text = "";
  let usedBase = "";
  let networkError: unknown = null;
  let htmlError: ApiError | null = null;

  for (const base of candidates) {
    const controller = new AbortController();
    const timeout = options.signal
      ? null
      : setTimeout(() => {
          waktuHabis = true;
          controller.abort();
        }, batasMs);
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
    if (waktuHabis) {
      throw new GalatJaringan(
        options.body instanceof FormData
          ? "Unggahan terlalu lama karena sinyal lemah. Coba lagi di tempat dengan sinyal lebih baik."
          : "Server terlalu lama merespons karena sinyal lemah. Coba lagi.",
      );
    }
    throw new GalatJaringan(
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
      // Modul 1.2: saat 401, coba refresh SEKALI lalu ulangi request.
      const fresh = await refreshAccessToken();
      if (fresh) {
        return apiFetch<T>(url, options, { skipRefresh: true });
      }
      // Logout HANYA jika refresh benar-benar ditolak server. Bila refresh
      // gagal karena internet putus, token dibiarkan utuh dan aplikasi
      // menampilkan status "Offline" — pengguna tidak ter-logout.
      if (refreshGagalKarenaJaringan()) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("auth:offline"));
        }
        throw new GalatJaringan(
          "Tidak dapat menjangkau server untuk memperbarui sesi. Periksa koneksi internet Anda.",
        );
      }
      clearAuthTokens();
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("auth:expired", {
            detail: { code: data.code ?? null, message: data.error ?? null },
          }),
        );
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
