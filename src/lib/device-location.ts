import { periksaIntegritas } from "@/lib/integritas";

export interface DeviceLocation {
  lat: number;
  lng: number;
  accuracyM: number | null;
  capturedAt: string;
}

function locationErrorMessage(code: number): string {
  if (code === 1) {
    return "Izin lokasi ditolak. Aktifkan izin Lokasi untuk aplikasi ini di Pengaturan Android, lalu coba lagi.";
  }
  if (code === 2) {
    return "Posisi GPS belum tersedia. Nyalakan layanan lokasi dan coba di area terbuka.";
  }
  if (code === 3) {
    return "Waktu pencarian GPS habis. Coba lagi di area dengan sinyal satelit lebih baik.";
  }
  return "Gagal membaca lokasi perangkat. Coba lagi.";
}

/**
 * Mengambil koordinat asli dari perangkat. Di APK, WebView Capacitor meminta
 * izin ACCESS_FINE_LOCATION lewat permission prompt Android secara otomatis.
 */
export function getCurrentDeviceLocation(timeoutMs = 15000): Promise<DeviceLocation> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.reject(
      new Error("Perangkat/browser ini tidak mendukung pembacaan lokasi GPS."),
    );
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          reject(new Error("Koordinat GPS tidak valid. Coba lagi."));
          return;
        }
        const hasil = {
          lat: latitude,
          lng: longitude,
          accuracyM: Number.isFinite(accuracy) ? Math.round(accuracy) : null,
          capturedAt: new Date().toISOString(),
        };
        // APK: periksa Fake GPS / root dari lokasi yang baru saja dipakai.
        // Hasilnya ikut terkirim (header X-Integritas) pada request berikutnya.
        void periksaIntegritas().finally(() => resolve(hasil));
      },
      (error) => reject(new Error(locationErrorMessage(error.code))),
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 0,
      },
    );
  });
}

export function formatDeviceLocation(location: DeviceLocation): string {
  const accuracy = location.accuracyM === null ? "" : ` · akurasi ±${location.accuracyM} m`;
  return `${location.lat.toFixed(6)}, ${location.lng.toFixed(6)}${accuracy}`;
}
