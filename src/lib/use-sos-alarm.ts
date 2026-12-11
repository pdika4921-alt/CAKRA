import { useEffect, useRef, useState } from "react";
import { apiFetch } from "./api";

// Nada dering alarm SOS dapat diatur super admin dari halaman Pengaturan.
// Nilai di bawah hanya fallback bila konfigurasi server belum terbaca.
export interface SosAlarmSettings {
  tone: "sirine" | "alarm" | "bel" | "klakson";
  frequencyHz: number;
  sweepHz: number;
  durationMs: number;
  gapMs: number;
  volume: number;
  vibration: boolean;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export const DEFAULT_SOS_ALARM_SETTINGS: SosAlarmSettings = {
  tone: "sirine",
  frequencyHz: 1600,
  sweepHz: 1100,
  durationMs: 380,
  gapMs: 70,
  volume: 0.98,
  vibration: true,
};

export const SOS_ALARM_TONES: Array<{
  id: SosAlarmSettings["tone"];
  label: string;
  description: string;
}> = [
  { id: "sirine", label: "Sirine", description: "Nada tinggi turun, seperti sirine darurat." },
  { id: "alarm", label: "Alarm", description: "Dua nada bergantian seperti alarm jam." },
  { id: "bel", label: "Bel", description: "Denting bel pendek berulang." },
  { id: "klakson", label: "Klakson", description: "Nada rendah panjang seperti klakson." },
];

const VIBRATION_PATTERN = [220, 80];

type AudioContextConstructor = new () => AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | null {
  const scope = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function normalizeSosAlarmSettings(input: unknown): SosAlarmSettings {
  const raw = (input ?? {}) as Partial<SosAlarmSettings>;
  const tone = SOS_ALARM_TONES.some((item) => item.id === raw.tone)
    ? (raw.tone as SosAlarmSettings["tone"])
    : DEFAULT_SOS_ALARM_SETTINGS.tone;
  return {
    tone,
    frequencyHz: clampNumber(raw.frequencyHz, 200, 4000, DEFAULT_SOS_ALARM_SETTINGS.frequencyHz),
    sweepHz: clampNumber(raw.sweepHz, 200, 4000, DEFAULT_SOS_ALARM_SETTINGS.sweepHz),
    durationMs: clampNumber(raw.durationMs, 80, 2000, DEFAULT_SOS_ALARM_SETTINGS.durationMs),
    gapMs: clampNumber(raw.gapMs, 0, 2000, DEFAULT_SOS_ALARM_SETTINGS.gapMs),
    volume: clampNumber(raw.volume, 0.05, 1, DEFAULT_SOS_ALARM_SETTINGS.volume),
    vibration: raw.vibration !== false,
    updatedAt: raw.updatedAt ?? null,
    updatedBy: raw.updatedBy ?? null,
  };
}

/** Memuat nada dering alarm yang tersimpan di server. */
export async function fetchSosAlarmSettings(): Promise<SosAlarmSettings> {
  const data = await apiFetch<unknown>("/api/sos/alarm-settings");
  return normalizeSosAlarmSettings(data);
}

/**
 * Memainkan nada dering berulang selama alarm SOS belum direspon.
 * Browser memblokir audio sebelum ada interaksi pengguna, jadi bunyi
 * dimulai ulang pada pointer/key pertama bila diperlukan.
 */
export function useSosAlarmSound(active: boolean, alarmId?: number) {
  const contextRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const settingsRef = useRef<SosAlarmSettings>(DEFAULT_SOS_ALARM_SETTINGS);

  // Muat konfigurasi lebih awal (saat aplikasi dibuka) agar bunyi pertama
  // alarm sudah memakai nada pilihan super admin. Saat alarm aktif, konfigurasi
  // disegarkan berkala sehingga perubahan nada langsung terpakai di perangkat.
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void fetchSosAlarmSettings()
        .then((settings) => {
          if (!cancelled) settingsRef.current = settings;
        })
        .catch(() => {
          // Tetap pakai nilai terakhir/fallback bila jaringan bermasalah.
        });
    };
    load();
    const refresh = active ? window.setInterval(load, 60_000) : null;
    return () => {
      cancelled = true;
      if (refresh !== null) window.clearInterval(refresh);
    };
  }, [active, alarmId]);

  const ensureContext = () => {
    if (contextRef.current) return contextRef.current;
    const AudioContextCtor = getAudioContextConstructor();
    if (!AudioContextCtor) return null;
    contextRef.current = new AudioContextCtor();
    return contextRef.current;
  };

  useEffect(() => {
    if (!active) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    let disposed = false;

    const beep = () => {
      if (disposed) return;
      const settings = settingsRef.current;

      // Getar DULU dan tanpa syarat audio: saat APK di latar belakang Android
      // boleh menangguhkan audio, tetapi getar masih terasa di saku.
      if (
        settings.vibration &&
        typeof navigator !== "undefined" &&
        typeof navigator.vibrate === "function"
      ) {
        navigator.vibrate(VIBRATION_PATTERN);
      }

      const context = ensureContext();
      if (!context) return;
      if (context.state !== "running") {
        /**
         * Android menangguhkan AudioContext begitu APK ke latar belakang atau
         * layar mati. Alarm TIDAK BOLEH ikut berhenti selama SOS belum
         * direspon: minta context jalan lagi lalu biarkan penjadwal memukul
         * ulang pada siklus berikutnya.
         *
         * Sebelumnya fungsi ini langsung berhenti, sehingga alarm senyap
         * sampai ada yang menyentuh layar — justru pada keadaan paling darurat.
         */
        void context.resume().catch(() => {});
        return;
      }
      const now = context.currentTime;
      const duration = settings.durationMs / 1000;
      const peak = settings.volume;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      gain.connect(context.destination);
      oscillator.connect(gain);

      const envelope = (hold: number) => {
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(peak, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + hold);
      };

      switch (settings.tone) {
        case "alarm": {
          // Dua nada bergantian: tinggi lalu lebih rendah di paruh kedua.
          oscillator.type = "square";
          const half = duration / 2;
          oscillator.frequency.setValueAtTime(settings.frequencyHz, now);
          oscillator.frequency.setValueAtTime(settings.sweepHz, now + half);
          envelope(duration);
          break;
        }
        case "bel": {
          oscillator.type = "sine";
          oscillator.frequency.setValueAtTime(settings.frequencyHz, now);
          // Bel: dua denting cepat lalu meredup.
          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.exponentialRampToValueAtTime(peak, now + 0.01);
          gain.gain.exponentialRampToValueAtTime(peak * 0.35, now + duration * 0.4);
          gain.gain.exponentialRampToValueAtTime(peak, now + duration * 0.55);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
          break;
        }
        case "klakson": {
          oscillator.type = "sawtooth";
          oscillator.frequency.setValueAtTime(settings.sweepHz, now);
          oscillator.frequency.linearRampToValueAtTime(settings.frequencyHz, now + duration);
          envelope(duration);
          break;
        }
        case "sirine":
        default: {
          oscillator.type = "square";
          oscillator.frequency.setValueAtTime(settings.frequencyHz, now);
          oscillator.frequency.linearRampToValueAtTime(settings.sweepHz, now + duration);
          envelope(duration);
          break;
        }
      }

      oscillator.start(now);
      oscillator.stop(now + duration + 0.02);

    };

    // Penjadwalan rekursif (bukan setInterval) agar perubahan durasi/jeda dari
    // super admin langsung dipakai pada siklus berikutnya tanpa restart APK.
    const schedule = () => {
      if (disposed) return;
      beep();
      const settings = settingsRef.current;
      timerRef.current = window.setTimeout(
        schedule,
        Math.max(120, settings.durationMs + settings.gapMs),
      );
    };

    const start = () => {
      if (disposed || timerRef.current !== null) return;
      schedule();
    };

    const unlock = () => {
      const context = ensureContext();
      if (!context) return;
      if (context.state === "running") {
        start();
      } else {
        void context.resume().then(start).catch(() => {});
      }
    };

    unlock();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    // APK kembali ke depan atau layar dinyalakan: audio dinyalakan lagi tanpa
    // menunggu pengguna menyentuh layar.
    document.addEventListener("visibilitychange", unlock);
    window.addEventListener("focus", unlock);

    return () => {
      disposed = true;
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      document.removeEventListener("visibilitychange", unlock);
      window.removeEventListener("focus", unlock);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [active, alarmId]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      void contextRef.current?.close().catch(() => {});
    },
    [],
  );
}

/**
 * Memutar satu contoh nada dering (dipakai tombol "Coba" di Pengaturan).
 * Berbeda dari hook di atas, fungsi ini hanya membunyikan satu siklus.
 */
export async function previewSosAlarmTone(settings: SosAlarmSettings) {
  const AudioContextCtor = getAudioContextConstructor();
  if (!AudioContextCtor) return;
  const context = new AudioContextCtor();
  try {
    await context.resume();
    const now = context.currentTime;
    const duration = settings.durationMs / 1000;
    const peak = settings.volume;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    gain.connect(context.destination);
    oscillator.connect(gain);

    switch (settings.tone) {
      case "alarm": {
        oscillator.type = "square";
        const half = duration / 2;
        oscillator.frequency.setValueAtTime(settings.frequencyHz, now);
        oscillator.frequency.setValueAtTime(settings.sweepHz, now + half);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(peak, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        break;
      }
      case "bel": {
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(settings.frequencyHz, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(peak, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(peak * 0.35, now + duration * 0.4);
        gain.gain.exponentialRampToValueAtTime(peak, now + duration * 0.55);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        break;
      }
      case "klakson": {
        oscillator.type = "sawtooth";
        oscillator.frequency.setValueAtTime(settings.sweepHz, now);
        oscillator.frequency.linearRampToValueAtTime(settings.frequencyHz, now + duration);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(peak, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        break;
      }
      case "sirine":
      default: {
        oscillator.type = "square";
        oscillator.frequency.setValueAtTime(settings.frequencyHz, now);
        oscillator.frequency.linearRampToValueAtTime(settings.sweepHz, now + duration);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(peak, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        break;
      }
    }

    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
    if (
      settings.vibration &&
      typeof navigator !== "undefined" &&
      typeof navigator.vibrate === "function"
    ) {
      navigator.vibrate(VIBRATION_PATTERN);
    }
    await new Promise((resolve) => window.setTimeout(resolve, settings.durationMs + 80));
  } finally {
    void context.close().catch(() => {});
  }
}

/** Hook bantu untuk memuat pengaturan alarm di halaman Pengaturan. */
export function useSosAlarmSettingsQuery() {
  const [settings, setSettings] = useState<SosAlarmSettings>(DEFAULT_SOS_ALARM_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchSosAlarmSettings()
      .then((value) => {
        if (!cancelled) {
          setSettings(value);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Gagal memuat nada dering alarm.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { settings, setSettings, loading, error };
}
