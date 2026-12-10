/**
 * Modul 1.4 — pendaftaran ulang token notifikasi.
 *
 * Token push HARUS didaftarkan ulang setiap aplikasi dibuka, setiap login, dan
 * setiap token berubah (FCM mengganti token saat aplikasi dipasang ulang, data
 * dibersihkan, atau token kedaluwarsa). Tanpa itu, SOS terkirim ke token mati
 * dan HP tidak berbunyi sama sekali.
 *
 * KEADAAN SAAT INI: proyek ini belum memakai Firebase Cloud Messaging —
 * tidak ada google-services.json dan paket @capacitor/push-notifications
 * belum dipasang. Realtime saat ini berjalan lewat WebSocket + notifikasi
 * lokal, yang hanya bekerja selama proses aplikasi masih hidup (dijaga oleh
 * foreground service Modul 1.4).
 *
 * Modul ini sudah menyiapkan seluruh jalurnya: begitu Firebase ditambahkan,
 * pendaftaran token langsung berjalan tanpa mengubah pemanggilnya. Sebelum itu,
 * `daftarkanTokenPush()` melaporkan status "belum dikonfigurasi" sehingga panel
 * admin menampilkan "Push belum terdaftar" apa adanya — bukan diam-diam
 * menganggap notifikasi sudah aman.
 */
import { apiFetch } from "./api";
import { APP_VERSION_LABEL } from "./app-version";
import { getDeviceIdentity } from "./device";
import { IS_ANDROID_BUILD } from "./platform";

export type StatusPush =
  | "terdaftar"
  | "ditolak_pengguna"
  | "belum_dikonfigurasi"
  | "bukan_aplikasi"
  | "gagal";

export interface HasilPush {
  status: StatusPush;
  token?: string;
  pesan?: string;
}

/** Token terakhir yang sudah dikirim, supaya tidak mengirim ulang sia-sia. */
let tokenTerakhirDikirim: string | null = null;

interface PluginPush {
  checkPermissions(): Promise<{ receive: string }>;
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  addListener(
    nama: "registration",
    penangan: (data: { value: string }) => void,
  ): Promise<unknown>;
  addListener(
    nama: "registrationError",
    penangan: (data: { error: string }) => void,
  ): Promise<unknown>;
}

/**
 * Memuat plugin push bila paketnya terpasang.
 *
 * Specifier disimpan di variabel supaya Vite tidak mencoba menyelesaikannya
 * saat build — paketnya belum ada di package.json, dan build harus tetap
 * berhasil.
 */
async function muatPluginPush(): Promise<PluginPush | null> {
  const nama = "@capacitor/push-notifications";
  try {
    const mod = (await import(/* @vite-ignore */ nama)) as {
      PushNotifications?: PluginPush;
    };
    return mod.PushNotifications ?? null;
  } catch {
    return null;
  }
}

/** Mengirim token ke server. Dipakai juga saat FCM memberi token baru. */
async function kirimTokenKeServer(token: string): Promise<void> {
  if (token === tokenTerakhirDikirim) return;
  const { fingerprint } = getDeviceIdentity();
  await apiFetch("/api/devices/push-token", {
    method: "POST",
    body: JSON.stringify({
      deviceFingerprint: fingerprint,
      pushToken: token,
      // Server memvalidasi platform sebagai android | ios | web.
      platform: "android",
      appVersion: APP_VERSION_LABEL,
    }),
  });
  tokenTerakhirDikirim = token;
}

/**
 * Mendaftarkan (atau mendaftarkan ulang) token push.
 *
 * Aman dipanggil berulang: pengiriman ke server dilewati bila tokennya sama
 * dengan yang terakhir berhasil dikirim.
 */
export async function daftarkanTokenPush(): Promise<HasilPush> {
  if (!IS_ANDROID_BUILD) {
    return { status: "bukan_aplikasi" };
  }

  const plugin = await muatPluginPush();
  if (!plugin) {
    return {
      status: "belum_dikonfigurasi",
      pesan:
        "Notifikasi push (FCM) belum dikonfigurasi di aplikasi ini. Selama shift, " +
        "notifikasi tetap sampai lewat layanan 'Sedang bertugas'.",
    };
  }

  try {
    let izin = await plugin.checkPermissions();
    if (izin.receive !== "granted") {
      izin = await plugin.requestPermissions();
    }
    if (izin.receive !== "granted") {
      return {
        status: "ditolak_pengguna",
        pesan:
          "Izin notifikasi belum diberikan. Panggilan SOS tidak akan muncul di HP ini.",
      };
    }

    // Pendengar dipasang SEBELUM register(), karena token dikirim lewat event.
    const token = await new Promise<string>((selesai, gagal) => {
      const batasWaktu = window.setTimeout(
        () => gagal(new Error("Server notifikasi tidak merespons.")),
        20_000,
      );
      void plugin.addListener("registration", (data) => {
        window.clearTimeout(batasWaktu);
        selesai(data.value);
      });
      void plugin.addListener("registrationError", (data) => {
        window.clearTimeout(batasWaktu);
        gagal(new Error(data.error));
      });
      void plugin.register();
    });

    await kirimTokenKeServer(token);
    return { status: "terdaftar", token };
  } catch (error) {
    return {
      status: "gagal",
      pesan:
        error instanceof Error
          ? error.message
          : "Token notifikasi gagal didaftarkan.",
    };
  }
}

/**
 * Memasang pendaftaran ulang otomatis: saat aplikasi kembali ke depan dan
 * secara berkala. Mengembalikan fungsi pembersih.
 *
 * Dipanggil sekali dari layout dashboard setelah pengguna login.
 */
export function pasangPendaftaranUlangPush(): () => void {
  if (!IS_ANDROID_BUILD) return () => {};

  let berhenti = false;
  const coba = () => {
    if (berhenti) return;
    void daftarkanTokenPush();
  };

  coba();

  const saatTerlihat = () => {
    if (document.visibilityState === "visible") coba();
  };
  document.addEventListener("visibilitychange", saatTerlihat);
  window.addEventListener("focus", coba);
  // FCM dapat memutar token tanpa pemberitahuan; periksa ulang tiap 6 jam.
  const timer = window.setInterval(coba, 6 * 60 * 60 * 1000);

  return () => {
    berhenti = true;
    document.removeEventListener("visibilitychange", saatTerlihat);
    window.removeEventListener("focus", coba);
    window.clearInterval(timer);
  };
}

/** Dipakai saat logout: token lama tidak boleh dianggap masih terkirim. */
export function lupakanTokenPush(): void {
  tokenTerakhirDikirim = null;
}
