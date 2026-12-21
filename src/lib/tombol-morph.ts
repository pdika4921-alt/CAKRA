/**
 * Efek "morphing" untuk SEMUA tombol.
 *
 * Saat ditekan, bentuk tombol berubah halus: tombol kotak membulat menjadi
 * pil, tombol bulat menjadi kotak-tumpul, lalu memantul kembali ke bentuk
 * asal. Dipasang sekali secara global (delegasi pointerdown), jadi tombol
 * baru otomatis ikut tanpa mengubah komponen satu per satu.
 *
 * Memakai Web Animations API (element.animate), bukan kelas CSS:
 * - ketukan di HP hanya ~100 ms, :active hilang sebelum morph terlihat;
 * - animasi WAAPI DITUMPUK di atas animasi CSS milik tombol (mis. animasi
 *   masuk atau posisi ikon menu melayang), tidak menggantinya;
 * - hanya border-radius dan properti `scale` yang diubah (bukan `transform`),
 *   sehingga translate posisi tidak pernah tertimpa (lihat catatan bug
 *   "Peta tidak merespons" di android-dashboard.css).
 */
const PEMILIH_TOMBOL = 'button, [role="button"], a.lp-btn, .lp-btn-primary, .lp-btn-secondary, .lp-btn-ghost';
// Kontrol peta Leaflet & elemen yang minta dikecualikan tidak ikut.
const PENGECUALIAN = ".leaflet-control, .leaflet-container a, [data-tanpa-morph]";
const DURASI_MS = 520;

const animasiAktif = new WeakMap<HTMLElement, Animation>();
let terpasang = false;

function geraknDikurangi(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function mulaiMorph(el: HTMLElement) {
  if (typeof el.animate !== "function") return;
  if (el.matches(":disabled, [aria-disabled='true']")) return;
  const tinggi = el.offsetHeight || 0;
  const lebar = el.offsetWidth || 0;
  if (!tinggi || !lebar) return;

  // Animasi sebelumnya dihentikan dulu supaya radius awal terbaca asli.
  animasiAktif.get(el)?.cancel();
  const gaya = getComputedStyle(el);
  const radiusAwal = gaya.borderRadius || "0px";
  const sisiPendek = Math.min(tinggi, lebar);
  const sudut = parseFloat(gaya.borderTopLeftRadius) || 0;
  // Sudah bulat/pil -> morph ke kotak-tumpul; selain itu -> morph ke pil.
  const sudahBulat = sudut >= sisiPendek / 2 - 1;
  const radiusTujuan = `${Math.round(sudahBulat ? sisiPendek * 0.3 : sisiPendek / 2)}px`;
  const kurangi = geraknDikurangi();

  const animasi = el.animate(
    kurangi
      ? [
          { borderRadius: radiusAwal },
          { borderRadius: radiusTujuan, offset: 0.4 },
          { borderRadius: radiusAwal },
        ]
      : [
          // `easing` pada keyframe berlaku untuk segmen SESUDAHNYA.
          { borderRadius: radiusAwal, scale: "1", easing: "cubic-bezier(.3, 0, .2, 1)" },
          { borderRadius: radiusTujuan, scale: "0.95", offset: 0.38, easing: "cubic-bezier(.4, 0, .6, 1)" },
          { borderRadius: radiusTujuan, scale: "1.015", offset: 0.62, easing: "cubic-bezier(.34, 1.45, .5, 1)" },
          { borderRadius: radiusAwal, scale: "1" },
        ],
    // Linear di tingkat keseluruhan; kelembutan diatur per segmen di atas.
    { duration: kurangi ? 240 : DURASI_MS, easing: "linear" },
  );
  animasiAktif.set(el, animasi);
  animasi.onfinish = () => {
    if (animasiAktif.get(el) === animasi) animasiAktif.delete(el);
  };
}

export function pasangTombolMorph() {
  if (terpasang || typeof document === "undefined") return;
  terpasang = true;
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!(event.target instanceof Element)) return;
      const tombol = event.target.closest<HTMLElement>(PEMILIH_TOMBOL);
      if (!tombol || tombol.closest(PENGECUALIAN)) return;
      mulaiMorph(tombol);
    },
    { passive: true, capture: true },
  );
}
