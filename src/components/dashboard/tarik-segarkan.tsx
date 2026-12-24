/**
 * Tarik ke bawah untuk menyegarkan (APK).
 *
 * Dulu satu-satunya cara memuat data/tampilan terbaru adalah menutup lalu
 * membuka aplikasi lagi. Sekarang: di puncak halaman, tarik layar ke bawah
 * lalu lepas. Aplikasi memuat ulang dirinya — bila ada pembaruan web (OTA)
 * yang sudah terunduh, pembaruan itu langsung dipakai.
 *
 * Gerakan diabaikan bila:
 *  - halaman peta (geser peta tidak boleh memicu muat ulang),
 *  - jari mulai di dalam daftar yang sedang tergulir (bukan di puncaknya),
 *  - jari mulai di kolom isian, dialog, atau elemen bertanda data-tanpa-tarik.
 * Listener pasif: gulir biasa tidak pernah tertahan.
 */
import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { pembaruanTersedia, terapkanWeb } from "@/lib/pembaruan";
import { useBahasa } from "@/lib/bahasa";
import "@/tarik-segarkan.css";

const AMBANG_PX = 70;
const MAKS_PX = 110;

function adaYangTergulir(dari: Element | null, batas: Element): boolean {
  let el: Element | null = dari;
  while (el) {
    if ((el as HTMLElement).scrollTop > 0) return true;
    if (el === batas) return false;
    el = el.parentElement;
  }
  return false;
}

export function segarkanAplikasi() {
  if (pembaruanTersedia()) {
    // Memuat bundel OTA yang sudah siap; bila belum ada, muat ulang biasa.
    void terapkanWeb().catch(() => window.location.reload());
  } else {
    window.location.reload();
  }
}

export function TarikSegarkan() {
  const { t } = useBahasa();
  const [tarik, setTarik] = useState(0);
  const [memuat, setMemuat] = useState(false);
  const awalY = useRef<number | null>(null);
  const tarikRef = useRef(0);

  useEffect(() => {
    const mulai = (e: TouchEvent) => {
      awalY.current = null;
      if (memuat || e.touches.length !== 1) return;
      const main = document.getElementById("konten-dashboard");
      const target = e.target as Element | null;
      if (!main || !target || !main.contains(target)) return;
      if (main.classList.contains("lp-android-main--map")) return;
      if (target.closest(".leaflet-container, input, textarea, select, [role='dialog'], [data-tanpa-tarik]")) return;
      if (adaYangTergulir(target, main)) return;
      awalY.current = e.touches[0].clientY;
    };
    const gerak = (e: TouchEvent) => {
      if (awalY.current === null) return;
      const dy = e.touches[0].clientY - awalY.current;
      const nilai = dy > 0 ? Math.min(MAKS_PX, dy * 0.55) : 0;
      tarikRef.current = nilai;
      setTarik(nilai);
    };
    const lepas = () => {
      if (awalY.current === null) return;
      awalY.current = null;
      const cukup = tarikRef.current >= AMBANG_PX;
      tarikRef.current = 0;
      if (cukup) {
        setMemuat(true);
        setTarik(AMBANG_PX);
        window.setTimeout(segarkanAplikasi, 250);
      } else {
        setTarik(0);
      }
    };
    document.addEventListener("touchstart", mulai, { passive: true });
    document.addEventListener("touchmove", gerak, { passive: true });
    document.addEventListener("touchend", lepas, { passive: true });
    document.addEventListener("touchcancel", lepas, { passive: true });
    return () => {
      document.removeEventListener("touchstart", mulai);
      document.removeEventListener("touchmove", gerak);
      document.removeEventListener("touchend", lepas);
      document.removeEventListener("touchcancel", lepas);
    };
  }, [memuat]);

  if (tarik <= 4 && !memuat) return null;
  const siap = tarik >= AMBANG_PX;
  return (
    <div
      className={`lp-tarik-segarkan ${siap ? "is-siap" : ""} ${memuat ? "is-memuat" : ""}`}
      style={{ transform: `translate(-50%, ${tarik}px)` }}
      role="status"
      aria-live="polite"
    >
      <RefreshCw aria-hidden="true" style={memuat ? undefined : { transform: `rotate(${tarik * 3}deg)` }} />
      <span>{memuat ? t("umum.memuatUlang") : siap ? t("umum.lepasMuatUlang") : t("umum.tarikMuatUlang")}</span>
    </div>
  );
}
