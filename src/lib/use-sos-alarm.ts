import { useEffect, useRef } from "react";

// Alarm SOS panjang seperti "KRINGGGGG" agar terdengar jelas di HP.
const BEEP_FREQUENCY_HZ = 1050;
const BEEP_DURATION_MS = 2200;
const BEEP_GAP_MS = 250;
const BEEP_VOLUME = 0.58;

type AudioContextConstructor = new () => AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | null {
  const scope = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

/**
 * Memainkan bunyi pendek berulang selama alarm SOS belum direspon.
 * Browser memblokir audio sebelum ada interaksi pengguna, jadi bunyi
 * dimulai ulang pada pointer/key pertama bila diperlukan.
 */
export function useSosAlarmSound(active: boolean, alarmId?: number) {
  const contextRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);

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
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    let disposed = false;

    const beep = () => {
      const context = contextRef.current;
      if (!context || context.state !== "running" || disposed) return;

      const now = context.currentTime;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "square";
      oscillator.frequency.setValueAtTime(BEEP_FREQUENCY_HZ, now);
      oscillator.frequency.linearRampToValueAtTime(820, now + BEEP_DURATION_MS / 1000);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(BEEP_VOLUME, now + 0.04);
      // Nada turun perlahan di ujung bunyi supaya terdengar seperti "KRINGGGGG".
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        now + BEEP_DURATION_MS / 1000,
      );
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(now);
      oscillator.stop(now + BEEP_DURATION_MS / 1000);
    };

    const start = () => {
      if (disposed || timerRef.current !== null) return;
      beep();
      timerRef.current = window.setInterval(
        beep,
        BEEP_DURATION_MS + BEEP_GAP_MS,
      );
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

    return () => {
      disposed = true;
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [active, alarmId]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      void contextRef.current?.close().catch(() => {});
    },
    [],
  );
}
