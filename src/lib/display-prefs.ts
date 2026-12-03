// Preferensi ukuran tampilan khusus APK. Web sengaja tidak terpengaruh karena
// applyDisplayScale hanya dipanggil dari build APK (IS_ANDROID_BUILD).
export type DisplayScaleId = "kecil" | "normal" | "besar" | "sangat-besar";

export interface DisplayScaleOption {
  id: DisplayScaleId;
  label: string;
  description: string;
  zoom: number;
}

export const DISPLAY_SCALES: DisplayScaleOption[] = [
  { id: "kecil", label: "Kecil", description: "Muat lebih banyak di layar", zoom: 0.9 },
  { id: "normal", label: "Normal", description: "Ukuran standar", zoom: 1 },
  { id: "besar", label: "Besar", description: "Lebih mudah dibaca", zoom: 1.18 },
  { id: "sangat-besar", label: "Sangat Besar", description: "Teks paling jelas", zoom: 1.32 },
];

export const DEFAULT_DISPLAY_SCALE: DisplayScaleId = "normal";

// Versi baru membedakan pilihan pengguna dari nilai default lama yang pernah
// tersimpan otomatis sebagai "besar". Nilai pilihan manual tetap dihormati.
const STORAGE_KEY = "cakra-guard.display-scale-v2";
const LEGACY_STORAGE_KEY = "cakra-guard.display-scale";
const LEGACY_DEFAULT_SCALE: DisplayScaleId = "besar";

export function readDisplayScale(): DisplayScaleId {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && DISPLAY_SCALES.some((item) => item.id === saved)) {
      return saved as DisplayScaleId;
    }

    // Migrasi nilai lama. "besar" dari key lama adalah default otomatis lama,
    // sedangkan pilihan lain dianggap pilihan manual dan tetap dipertahankan.
    const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy && DISPLAY_SCALES.some((item) => item.id === legacy)) {
      const migrated = legacy === LEGACY_DEFAULT_SCALE ? DEFAULT_DISPLAY_SCALE : legacy;
      window.localStorage.setItem(STORAGE_KEY, migrated);
      return migrated as DisplayScaleId;
    }
  } catch {
    // localStorage tidak tersedia (mode privasi ketat) — pakai default.
  }
  return DEFAULT_DISPLAY_SCALE;
}

export function zoomForScale(id: DisplayScaleId): number {
  return DISPLAY_SCALES.find((item) => item.id === id)?.zoom ?? 1;
}

/**
 * Terapkan skala ke seluruh dokumen. `zoom` di elemen root bekerja seperti
 * zoom peramban: semua teks, ikon, jarak, header, tab bar, dan dialog ikut
 * membesar tanpa membuat lebar konten meluber.
 */
export function applyDisplayScale(id: DisplayScaleId) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.displayScale = id;
  root.style.setProperty("--lp-ui-zoom", String(zoomForScale(id)));
  root.style.zoom = String(zoomForScale(id));
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // abaikan: skala tetap aktif untuk sesi ini lewat properti zoom.
  }
}
