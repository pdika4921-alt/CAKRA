// Device fingerprint untuk ikatan 1 akun = 1 perangkat.
//
// Versi sebelumnya hanya memakai navigator.platform sehingga SEMUA browser
// di Windows menghasilkan fingerprint yang sama (mudah "dipinjam" lintas PC).
// Sekarang digabungkan beberapa sinyal yang stabil selama satu perangkat:
// user agent, platform, resolusi layar, jumlah core CPU, RAM, dan zona waktu.
// Hasilnya di-hash agar tidak membocorkan detail perangkat di permukaan UI.

function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export interface DeviceIdentity {
  /** ID perangkat stabil (acak, dibuat sekali & disimpan). Dipakai untuk device binding. */
  fingerprint: string;
  /**
   * Sidik jari gaya lama (hash user agent + layar + dll). Hanya dikirim agar
   * server bisa memindahkan ikatan lama ke ID stabil tanpa reset admin.
   */
  legacyFingerprint: string;
  model: string;
}

// Masalah versi lama: sidik jari memuat user agent LENGKAP (termasuk versi
// Chrome/WebView), ukuran layar, bahasa, dll. Setiap kali Chrome / Android
// System WebView memperbarui diri (kira-kira tiap 4 minggu), sidik jari ikut
// berubah sehingga petugas ditolak "Perangkat ditolak: akun terikat ...".
// Sekarang ID perangkat dibuat acak SEKALI lalu disimpan di localStorage,
// sehingga tetap sama walau browser/WebView diperbarui.
const DEVICE_ID_KEY = "cakra_device_id_v1";

function randomId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "");
  if (c?.getRandomValues) {
    const b = new Uint8Array(16);
    c.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
}

function getStableDeviceId(fallback: string): string {
  try {
    const saved = window.localStorage.getItem(DEVICE_ID_KEY);
    if (saved && /^DEV-[0-9a-f]{16,64}$/.test(saved)) return saved;
    const id = `DEV-${randomId()}`;
    window.localStorage.setItem(DEVICE_ID_KEY, id);
    // Pastikan benar-benar tersimpan; bila penyimpanan diblokir, pakai
    // sidik jari lama agar tidak membuat ID baru di setiap pemanggilan.
    return window.localStorage.getItem(DEVICE_ID_KEY) === id ? id : fallback;
  } catch {
    return fallback;
  }
}

export function getDeviceIdentity(): DeviceIdentity {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    userAgentData?: { platform?: string };
  };

  const platform =
    nav.userAgentData?.platform || nav.platform || nav.userAgent || "unknown";
  const screenKey = `${window.screen?.width || 0}x${window.screen?.height || 0}x${
    window.screen?.colorDepth || 0
  }`;
  const signals = [
    nav.userAgent,
    platform,
    screenKey,
    String(nav.hardwareConcurrency || 0),
    String(nav.deviceMemory || 0),
    Intl.DateTimeFormat().resolvedOptions().timeZone || "",
    nav.language || "",
  ].join("|");

  const legacyFingerprint = `WEB-${fnv1a(signals)}${fnv1a(
    signals.split("").reverse().join(""),
  )}`;
  const fingerprint = getStableDeviceId(legacyFingerprint);

  // Nama perangkat untuk ditampilkan admin (tetap bisa dibedakan di UI)
  const ua = nav.userAgent;
  let browser = "Browser";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\//.test(ua)) browser = "Opera";
  else if (/Chrome\//.test(ua)) browser = "Chrome";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Safari\//.test(ua)) browser = "Safari";

  let os = "Unknown OS";
  if (/Windows NT 10/.test(ua)) os = "Windows 10/11";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Android/.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/.test(ua)) os = "iOS";
  else if (/Mac OS X/.test(ua)) os = "macOS";
  else if (/Linux/.test(ua)) os = "Linux";

  return { fingerprint, legacyFingerprint, model: `${browser} di ${os}` };
}
