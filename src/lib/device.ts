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
  fingerprint: string;
  model: string;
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

  const fingerprint = `WEB-${fnv1a(signals)}${fnv1a(
    signals.split("").reverse().join(""),
  )}`;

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

  return { fingerprint, model: `${browser} di ${os}` };
}
