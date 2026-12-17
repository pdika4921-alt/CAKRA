import React, { useCallback, useEffect, useRef, useState, type ComponentType, type PointerEvent as RPointerEvent } from "react";
import { Link } from "react-router-dom";
import { Menu, X } from "lucide-react";

/**
 * Menu melayang APK (gaya AssistiveTouch) — pengganti bilah navigasi bawah.
 *
 * - Satu tombol bulat yang bisa DIGESER ke mana saja; saat dilepas menempel
 *   ke tepi kiri/kanan terdekat dan posisinya diingat (localStorage).
 * - Ketuk (tanpa menggeser) membuka panel berisi menu; ketuk lagi, ketuk di
 *   luar panel, tombol Kembali/Escape, atau memilih menu akan menutupnya.
 * - Setelah beberapa detik tidak disentuh tombol memudar agar tidak
 *   menghalangi isi layar.
 */

export interface MenuMelayangItem {
  to: string;
  label: string;
  icon: ComponentType<{ "aria-hidden"?: boolean | "true" | "false" }>;
  image?: string;
  active: boolean;
  badge?: number;
  badgeLabel?: string;
}

interface Props {
  items: MenuMelayangItem[];
  ariaLabel: string;
  labelBuka: string;
  labelTutup: string;
}

const UKURAN = 56; // diameter tombol (px)
const TEPI = 8; // jarak dari tepi layar (px)
const AMBANG_GESER = 6; // gerakan < ini dianggap ketukan
const KUNCI_POSISI = "cakra-menu-melayang-posisi-v1";
const JEDA_PUDAR_MS = 3000;
const JARI = 112; // jari-jari busur tempat ikon menu (px)
const ITEM = 52; // diameter gelembung ikon (px)
const SETENGAH_BUSUR = 78; // busur bawaan: -78°..+78° dari arah tengah layar
const JARI_MAKS = 176; // jari-jari terbesar saat busur harus diperlebar
const JARAK_MIN = 74; // jarak minimum antar-pusat ikon (px), termasuk label

type Sisi = "kiri" | "kanan";
interface Posisi {
  sisi: Sisi;
  /** Posisi vertikal sebagai rasio tinggi layar (0..1), agar tahan rotasi. */
  rasioY: number;
}

function bacaPosisi(): Posisi {
  try {
    const p = JSON.parse(window.localStorage.getItem(KUNCI_POSISI) || "null") as Posisi | null;
    if (p && (p.sisi === "kiri" || p.sisi === "kanan") && p.rasioY >= 0 && p.rasioY <= 1) return p;
  } catch {
    /* abaikan: pakai bawaan */
  }
  return { sisi: "kanan", rasioY: 0.72 };
}

function simpanPosisi(p: Posisi) {
  try {
    window.localStorage.setItem(KUNCI_POSISI, JSON.stringify(p));
  } catch {
    /* penyimpanan diblokir: posisi hanya berlaku sampai aplikasi ditutup */
  }
}

function batasY() {
  const css = getComputedStyle(document.documentElement);
  const atasAman = parseFloat(css.getPropertyValue("--app-safe-top")) || 0;
  const min = atasAman + 64; // jangan menutupi header aplikasi
  const max = window.innerHeight - UKURAN - TEPI - 8;
  return { min, max: Math.max(min, max) };
}

function rasioKeY(rasio: number) {
  const { min, max } = batasY();
  return Math.round(min + (max - min) * rasio);
}

function yKeRasio(y: number) {
  const { min, max } = batasY();
  return max === min ? 0 : Math.min(1, Math.max(0, (y - min) / (max - min)));
}

function sisiKeX(sisi: Sisi) {
  return sisi === "kiri" ? TEPI : window.innerWidth - UKURAN - TEPI;
}

export function MenuMelayang({ items, ariaLabel, labelBuka, labelTutup }: Props) {
  const [posisi, setPosisi] = useState<Posisi>(bacaPosisi);
  const [xy, setXy] = useState(() => ({ x: sisiKeX(posisi.sisi), y: rasioKeY(posisi.rasioY) }));
  const [digeser, setDigeser] = useState(false);
  const [terbuka, setTerbuka] = useState(false);
  const [pudar, setPudar] = useState(false);
  const geser = useRef<{ id: number; dx: number; dy: number; awalX: number; awalY: number; pindah: boolean } | null>(null);
  const timerPudar = useRef<number>(0);
  const akar = useRef<HTMLDivElement | null>(null);

  const totalBadge = items.reduce((s, i) => s + (i.badge || 0), 0);

  const aturPudar = useCallback(() => {
    window.clearTimeout(timerPudar.current);
    setPudar(false);
    timerPudar.current = window.setTimeout(() => setPudar(true), JEDA_PUDAR_MS);
  }, []);

  useEffect(() => {
    aturPudar();
    return () => window.clearTimeout(timerPudar.current);
  }, [aturPudar]);

  // Tempatkan ulang saat ukuran layar berubah (rotasi, keyboard, dll.).
  useEffect(() => {
    const ulang = () => setXy({ x: sisiKeX(posisi.sisi), y: rasioKeY(posisi.rasioY) });
    ulang();
    window.addEventListener("resize", ulang);
    window.addEventListener("orientationchange", ulang);
    return () => {
      window.removeEventListener("resize", ulang);
      window.removeEventListener("orientationchange", ulang);
    };
  }, [posisi]);

  // Tutup panel: ketuk di luar, Escape, atau tombol Kembali Android.
  useEffect(() => {
    if (!terbuka) return;
    const diLuar = (e: PointerEvent) => {
      if (akar.current && !akar.current.contains(e.target as Node)) setTerbuka(false);
    };
    const tombol = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTerbuka(false);
    };
    const kembali = (e: Event) => {
      e.preventDefault?.();
      setTerbuka(false);
    };
    document.addEventListener("pointerdown", diLuar, true);
    document.addEventListener("keydown", tombol);
    document.addEventListener("backbutton", kembali);
    return () => {
      document.removeEventListener("pointerdown", diLuar, true);
      document.removeEventListener("keydown", tombol);
      document.removeEventListener("backbutton", kembali);
    };
  }, [terbuka]);

  useEffect(() => {
    if (terbuka) {
      window.clearTimeout(timerPudar.current);
      setPudar(false);
    } else {
      aturPudar();
    }
  }, [terbuka, aturPudar]);

  const mulai = (e: RPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    geser.current = {
      id: e.pointerId,
      dx: e.clientX - xy.x,
      dy: e.clientY - xy.y,
      awalX: e.clientX,
      awalY: e.clientY,
      pindah: false,
    };
    window.clearTimeout(timerPudar.current);
    setPudar(false);
  };

  const gerak = (e: RPointerEvent<HTMLButtonElement>) => {
    const g = geser.current;
    if (!g || g.id !== e.pointerId) return;
    if (!g.pindah && Math.hypot(e.clientX - g.awalX, e.clientY - g.awalY) < AMBANG_GESER) return;
    if (!g.pindah) {
      g.pindah = true;
      setDigeser(true);
      setTerbuka(false);
    }
    const x = Math.min(window.innerWidth - UKURAN - TEPI, Math.max(TEPI, e.clientX - g.dx));
    const { min, max } = batasY();
    const y = Math.min(max, Math.max(min, e.clientY - g.dy));
    setXy({ x, y });
  };

  const selesai = (e: RPointerEvent<HTMLButtonElement>) => {
    const g = geser.current;
    if (!g || g.id !== e.pointerId) return;
    geser.current = null;
    if (g.pindah) {
      // Menempel ke tepi terdekat.
      const sisi: Sisi = xy.x + UKURAN / 2 < window.innerWidth / 2 ? "kiri" : "kanan";
      const baru = { sisi, rasioY: yKeRasio(xy.y) };
      setDigeser(false);
      setPosisi(baru);
      simpanPosisi(baru);
      setXy({ x: sisiKeX(sisi), y: rasioKeY(baru.rasioY) });
      aturPudar();
    } else {
      setTerbuka((v) => !v);
    }
  };

  const batal = () => {
    if (!geser.current) return;
    geser.current = null;
    setDigeser(false);
    setXy({ x: sisiKeX(posisi.sisi), y: rasioKeY(posisi.rasioY) });
  };

  // Menu melingkar: ikon disusun pada busur setengah lingkaran yang menghadap
  // ke tengah layar. Bila tombol dekat tepi atas/bawah, busur digeser supaya
  // semua ikon tetap di dalam layar.
  const sisiSekarang: Sisi = xy.x + UKURAN / 2 < window.innerWidth / 2 ? "kiri" : "kanan";
  const arah = sisiSekarang === "kanan" ? -1 : 1;
  const pusatY = xy.y + UKURAN / 2;
  const atasAman =
    (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-safe-top")) || 0) + 8;
  const ruangAtas = pusatY - atasAman - ITEM / 2;
  const ruangBawah = window.innerHeight - 8 - ITEM / 2 - 16 /* label */ - pusatY;
  const derajat = (r: number) => (r * 180) / Math.PI;
  const jumlah = items.length;
  const batasSudut = (r: number) => ({
    bawah: -Math.min(90, derajat(Math.asin(Math.min(1, Math.max(0, ruangAtas / r))))),
    atas: Math.min(90, derajat(Math.asin(Math.min(1, Math.max(0, ruangBawah / r))))),
  });
  // Dekat tepi atas/bawah busur menyempit dan ikon berdesakan. Perbesar
  // jari-jari sampai jarak antar-ikon (tali busur) minimal JARAK_MIN.
  let jari = JARI;
  for (; jari < JARI_MAKS; jari += 8) {
    const { bawah, atas } = batasSudut(jari);
    const bentang = Math.min(atas - bawah, SETENGAH_BUSUR * 2);
    const langkah = jumlah > 1 ? (bentang / (jumlah - 1)) * (Math.PI / 180) : Math.PI;
    if (2 * jari * Math.sin(langkah / 2) >= JARAK_MIN) break;
  }
  const { bawah: batasBawahSudut, atas: batasAtasSudut } = batasSudut(jari);
  let sudutAwal = -SETENGAH_BUSUR;
  let sudutAkhir = SETENGAH_BUSUR;
  if (sudutAwal < batasBawahSudut) {
    sudutAkhir = Math.min(batasAtasSudut, sudutAkhir + (batasBawahSudut - sudutAwal));
    sudutAwal = batasBawahSudut;
  }
  if (sudutAkhir > batasAtasSudut) {
    sudutAwal = Math.max(batasBawahSudut, sudutAwal - (sudutAkhir - batasAtasSudut));
    sudutAkhir = batasAtasSudut;
  }
  const posisiItem = (i: number, n: number) => {
    const t = n <= 1 ? 0.5 : i / (n - 1);
    const sudut = ((sudutAwal + (sudutAkhir - sudutAwal) * t) * Math.PI) / 180;
    return {
      dx: Math.round(arah * jari * Math.cos(sudut)),
      dy: Math.round(jari * Math.sin(sudut)),
    };
  };

  return (
    <div
      ref={akar}
      className={`lp-menu-melayang ${pudar && !terbuka ? "lp-menu-melayang--pudar" : ""} ${
        digeser ? "lp-menu-melayang--digeser" : ""
      } ${terbuka ? "lp-menu-melayang--terbuka" : ""}`}
      style={{ transform: `translate3d(${xy.x}px, ${xy.y}px, 0)` }}
    >
      {terbuka ? (
        <nav
          id="lp-menu-melayang-panel"
          className="lp-menu-melayang-lingkar"
          aria-label={ariaLabel}
          style={{ "--jari-piringan": `${jari + 48}px` } as React.CSSProperties}
        >
          <span
            className="lp-menu-melayang-piringan"
            aria-hidden="true"
            onClick={() => setTerbuka(false)}
          />
          {items.map((item, i) => {
            const Icon = item.icon;
            const { dx, dy } = posisiItem(i, items.length);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={item.active ? "page" : undefined}
                className={`lp-menu-melayang-item ${item.active ? "lp-menu-melayang-item--aktif" : ""}`}
                style={
                  {
                    "--dx": `${dx}px`,
                    "--dy": `${dy}px`,
                    animationDelay: `${i * 30}ms`,
                  } as React.CSSProperties
                }
                onClick={() => setTerbuka(false)}
              >
                <span className="lp-menu-melayang-ikon" aria-hidden="true">
                  {item.image ? <img src={item.image} alt="" /> : <Icon aria-hidden="true" />}
                  {item.badge ? (
                    <span className="lp-menu-melayang-badge" aria-label={item.badgeLabel}>
                      {item.badge > 99 ? "99+" : item.badge}
                    </span>
                  ) : null}
                </span>
                <span className="lp-menu-melayang-label">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      ) : null}

      <button
        type="button"
        className={`lp-menu-melayang-tombol ${terbuka ? "lp-menu-melayang-tombol--terbuka" : ""}`}
        aria-label={terbuka ? labelTutup : labelBuka}
        aria-expanded={terbuka}
        aria-controls="lp-menu-melayang-panel"
        onPointerDown={mulai}
        onPointerMove={gerak}
        onPointerUp={selesai}
        onPointerCancel={batal}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setTerbuka((v) => !v);
          }
        }}
      >
        <span className="lp-menu-melayang-cincin" aria-hidden="true">
          {terbuka ? <X /> : <Menu />}
        </span>
        {!terbuka && totalBadge > 0 ? (
          <span className="lp-menu-melayang-badge lp-menu-melayang-badge--tombol" aria-hidden="true">
            {totalBadge > 99 ? "99+" : totalBadge}
          </span>
        ) : null}
      </button>
    </div>
  );
}
