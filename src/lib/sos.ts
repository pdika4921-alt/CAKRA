import { apiFetch } from "@/lib/api";
import { getCurrentDeviceLocation } from "@/lib/device-location";

export type SosEmergencyType =
  | "Darurat Umum"
  | "Pencurian / Penyusupan"
  | "Kebakaran"
  | "Kecelakaan / Medis"
  | "Perkelahian / Ancaman"
  | "Lainnya";

export const SOS_EMERGENCY_TYPES: SosEmergencyType[] = [
  "Darurat Umum",
  "Pencurian / Penyusupan",
  "Kebakaran",
  "Kecelakaan / Medis",
  "Perkelahian / Ancaman",
  "Lainnya",
];

export type SosTriggerResult = {
  id?: number;
  ticket_no?: string;
  message?: string;
  recipient_count?: number;
  recipients?: Array<{ id: number; name: string; role: string; reason: string; site_name?: string | null; lat?: number | null; lng?: number | null; last_action?: string | null }>;
  responders?: Array<{ user_id: number; user_name: string; action: string; response_seconds?: number | null; created_at?: string }>;
  settings?: { holdSeconds?: number; gpsIntervalSeconds?: number; allowSilent?: boolean; allowAudio?: boolean; allowPhoto?: boolean };
};

async function getBatteryLevel(): Promise<number | null> {
  try {
    const nav: any = navigator as any;
    if (!nav?.getBattery) return null;
    const bat = await nav.getBattery();
    if (typeof bat?.level !== "number") return null;
    return Math.max(0, Math.min(100, Math.round(bat.level * 100)));
  } catch {
    return null;
  }
}

/**
 * Memicu SOS dengan koordinat GPS asli perangkat.
 */
export async function triggerSosFromDevice(params: {
  companyId: number | null;
  siteId: number | null;
  emergencyType?: SosEmergencyType;
  silentMode?: boolean;
  note?: string;
  evidencePhotoUrl?: string;
  evidenceAudioUrl?: string;
}) : Promise<SosTriggerResult> {
  const location = await getCurrentDeviceLocation();
  const batteryLevel = await getBatteryLevel();
  return apiFetch<SosTriggerResult>("/api/sos/trigger", {
    method: "POST",
    body: JSON.stringify({
      companyId: params.companyId,
      siteId: params.siteId,
      lat: location.lat,
      lng: location.lng,
      accuracyM: location.accuracyM,
      emergencyType: params.emergencyType || "Darurat Umum",
      silentMode: Boolean(params.silentMode),
      batteryLevel,
      evidencePhotoUrl: params.evidencePhotoUrl,
      evidenceAudioUrl: params.evidenceAudioUrl,
      note: params.note || `SOS ${params.emergencyType || "Darurat Umum"} dipicu dari tombol darurat`,
    }),
  });
}

export async function sendSosLocationUpdate(params: { sosId: number; lat?: number; lng?: number; accuracyM?: number | null }) {
  const location = typeof params.lat === "number" && typeof params.lng === "number"
    ? { lat: params.lat, lng: params.lng, accuracyM: params.accuracyM ?? null }
    : await getCurrentDeviceLocation();
  const batteryLevel = await getBatteryLevel();
  return apiFetch(`/api/sos/${params.sosId}/location`, {
    method: "POST",
    body: JSON.stringify({ lat: location.lat, lng: location.lng, accuracyM: location.accuracyM, batteryLevel }),
  });
}

export async function fetchSosConfig(siteId?: number | null) {
  const q = siteId ? `?siteId=${siteId}` : "";
  return apiFetch<any>(`/api/sos/config${q}`);
}

export async function fetchSosDetail(id: number) {
  return apiFetch<any>(`/api/sos/${id}`);
}

export async function respondSos(id: number, action: "melihat" | "menuju" | "selesai", note?: string) {
  return apiFetch<any>(`/api/sos/${id}/respond`, { method: "POST", body: JSON.stringify({ action, note }) });
}

export async function cancelSos(id: number, reason: string) {
  return apiFetch<any>(`/api/sos/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) });
}

export async function closeSos(id: number, payload: { closureStatus: "handled" | "false_alarm" | "forwarded_police" | "forwarded_fire" | "forwarded_medical"; note?: string; evidencePhotoUrl?: string }) {
  return apiFetch<any>(`/api/sos/${id}/close`, { method: "POST", body: JSON.stringify(payload) });
}

export function formatSosClosureStatus(value?: string | null) {
  switch (value) {
    case "handled": return "Tertangani";
    case "false_alarm": return "Alarm palsu";
    case "forwarded_police": return "Diteruskan ke polisi";
    case "forwarded_fire": return "Diteruskan ke damkar";
    case "forwarded_medical": return "Diteruskan ke ambulans";
    default: return value || "-";
  }
}


export async function attachSosEvidence(sosId: number, payload: { evidencePhotoUrl?: string; evidenceAudioUrl?: string; note?: string }) {
  return apiFetch<{ ok: boolean; evidence_photo_url?: string | null; evidence_audio_url?: string | null }>(`/api/sos/${sosId}/evidence`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
