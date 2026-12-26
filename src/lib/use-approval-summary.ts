import { FITUR_KASBON } from "@/lib/fitur";
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

export interface ApprovalSummary {
  kasbon: number;
  cuti: number;
  shift: number;
  insiden: number;
  sos: number;
  total: number;
}

export const EMPTY_APPROVAL_SUMMARY: ApprovalSummary = {
  kasbon: 0,
  cuti: 0,
  shift: 0,
  insiden: 0,
  sos: 0,
  total: 0,
};

/** Jumlah pengajuan yang menunggu tindakan (dipakai badge & notifikasi). */
export function useApprovalSummary() {
  const { user, selectedCompanyId, selectedSiteId, can } = useAuth();
  const isApprover = Boolean(user && can("approval.view"));

  const params = new URLSearchParams();
  if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
  if (selectedSiteId) params.set("siteId", String(selectedSiteId));
  const qs = params.toString();

  const query = useQuery({
    queryKey: ["approval-summary", selectedCompanyId, selectedSiteId, user?.id],
    enabled: isApprover,
    queryFn: async (): Promise<ApprovalSummary> => {
      const summaryUrl = `/api/approvals/summary${qs ? `?${qs}` : ""}`;
      try {
        return await apiFetch<ApprovalSummary>(summaryUrl);
      } catch {
        // Fallback untuk server lama yang belum punya endpoint ringkasan.
        const statuses =
          user?.role === "supervisor"
            ? ["pending"]
            : ["pending", "supervisor_approved"];
        const [kasbonRes, attendanceRes, shiftsRes, incidentsRes, liveRes] =
          await Promise.all([
            apiFetch<{ kasbons: Array<{ status: string }> }>(
              `/api/kasbon?companyId=${selectedCompanyId || ""}`,
            ),
            apiFetch<{ leaves: Array<{ status: string }> }>(
              `/api/attendance${qs ? `?${qs}` : ""}`,
            ),
            apiFetch<{ swaps: Array<{ status: string }> }>(
              `/api/shifts?companyId=${selectedCompanyId || ""}`,
            ),
            apiFetch<{ incidents: Array<{ status: string }> }>(
              `/api/incidents${qs ? `?${qs}` : ""}`,
            ),
            apiFetch<{ sosAlerts: Array<{ status: string }> }>(
              `/api/monitoring/live${qs ? `?${qs}` : ""}`,
            ),
          ]);
        const kasbon = (kasbonRes.kasbons || []).filter((k) =>
          statuses.includes(k.status),
        ).length;
        const cuti = (attendanceRes.leaves || []).filter(
          (l) => l.status === "pending",
        ).length;
        const shift = (shiftsRes.swaps || []).filter(
          (s) => s.status === "pending",
        ).length;
        const insiden = (incidentsRes.incidents || []).filter((i) =>
          ["dilaporkan", "diproses"].includes(i.status),
        ).length;
        const sos = (liveRes.sosAlerts || []).filter((s) =>
          ["active", "acknowledged", "en_route"].includes(s.status),
        ).length;
        return {
          kasbon,
          cuti,
          shift,
          insiden,
          sos,
          total: kasbon + cuti + shift + insiden + sos,
        };
      }
    },
    // Kasbon disembunyikan: jangan ikut dihitung di badge/notifikasi.
    select: (d: ApprovalSummary): ApprovalSummary =>
      FITUR_KASBON ? d : { ...d, total: Math.max(0, d.total - (d.kasbon || 0)), kasbon: 0 },
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  return {
    ...query,
    isApprover,
    summary: query.data ?? EMPTY_APPROVAL_SUMMARY,
  };
}

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audioContext || audioContext.state === "closed") {
      audioContext = new AudioCtor();
    }
    if (audioContext.state === "suspended") {
      void audioContext.resume();
    }
    return audioContext;
  } catch {
    return null;
  }
}

/** Buka AudioContext saat gesture pertama agar notifikasi berikutnya bisa berbunyi. */
export function unlockApprovalAudio() {
  getAudioContext();
}

function playApprovalChime() {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const start = ctx.currentTime + 0.02;
    // Dua nada singkat (ting-ting) agar terdengar seperti notifikasi masuk.
    [880, 1174.66].forEach((frequency, index) => {
      const offset = start + index * 0.16;
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, offset);
      gain.gain.setValueAtTime(0.0001, offset);
      gain.gain.exponentialRampToValueAtTime(0.32, offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, offset + 0.22);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(offset);
      oscillator.stop(offset + 0.24);
    });
  } catch {
    // Suara tidak tersedia (mis. autoplay diblokir); badge tetap tampil.
  }
}

/**
 * Bunyikan nada + getar hanya ketika jumlah approval NAIK (ada pengajuan baru).
 * Saat pertama kali data dimuat tidak dibunyikan agar tidak mengganggu.
 */
export function useApprovalAlerts(
  summary: ApprovalSummary,
  ready: boolean,
  enabled: boolean,
) {
  const previousTotal = useRef<number | null>(null);

  // Gesture pertama pengguna membuka AudioContext (kebijakan autoplay).
  useEffect(() => {
    if (!enabled) return;
    const unlock = () => {
      unlockApprovalAudio();
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
      document.removeEventListener("touchstart", unlock);
    };
    document.addEventListener("pointerdown", unlock, { passive: true });
    document.addEventListener("keydown", unlock);
    document.addEventListener("touchstart", unlock, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
      document.removeEventListener("touchstart", unlock);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      previousTotal.current = null;
      return;
    }
    if (!ready) return;

    const total = summary.total;
    const previous = previousTotal.current;
    previousTotal.current = total;

    if (previous !== null && total > previous) {
      playApprovalChime();
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate([140, 70, 140]);
      }
    }
  }, [enabled, ready, summary.total]);
}
