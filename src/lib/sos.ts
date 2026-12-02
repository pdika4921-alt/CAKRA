import { apiFetch } from "@/lib/api";
import { getCurrentDeviceLocation } from "@/lib/device-location";

/**
 * Memicu SOS dengan koordinat GPS asli perangkat. Dipakai baik oleh tombol
 * cepat di header maupun kartu SOS pada dashboard APK.
 */
export async function triggerSosFromDevice(params: {
  companyId: number | null;
  siteId: number | null;
}) {
  const location = await getCurrentDeviceLocation();
  await apiFetch("/api/sos/trigger", {
    method: "POST",
    body: JSON.stringify({
      companyId: params.companyId,
      siteId: params.siteId,
      lat: location.lat,
      lng: location.lng,
      accuracyM: location.accuracyM,
      note: "SOS dipicu dari tombol darurat dashboard dengan GPS perangkat",
    }),
  });
}
