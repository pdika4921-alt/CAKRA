/**
 * Modul 1.3 — penjaga idle.
 *
 * Mengunci layar dengan PIN/biometrik setelah aplikasi tidak disentuh lebih
 * lama dari batas yang diatur per PT. Sesi dan refresh token TIDAK dihapus,
 * jadi membuka kunci tidak memerlukan login penuh.
 *
 * Kapan layar kunci TIDAK ditampilkan:
 *  - kebijakan kunci dimatikan admin (sesi.kunci_pin_aktif = Tidak)
 *  - pengguna belum membuat PIN (agar tidak terjebak di layar kunci)
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import LayarKunciPin from "./layar-kunci-pin";

interface KebijakanKunci {
  kunciAktif: boolean;
  idleMenit: number;
  punyaPin: boolean;
  sosTanpaPin: boolean;
}

const KUNCI_WAKTU_AKTIF = "cakra-guard.terakhir-aktif";

export default function PenjagaIdle({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [kebijakan, setKebijakan] = useState<KebijakanKunci | null>(null);
  const [terkunci, setTerkunci] = useState(false);
  const waktuAktifRef = useRef<number>(Date.now());

  // Ambil kebijakan kunci dari server (nilainya dari Pengaturan per PT).
  useEffect(() => {
    if (!user) {
      setKebijakan(null);
      setTerkunci(false);
      return;
    }
    let batal = false;
    void (async () => {
      try {
        const hasil = await apiFetch<KebijakanKunci>("/api/auth/lock-policy");
        if (!batal) setKebijakan(hasil);
      } catch {
        // Gagal membaca kebijakan: jangan mengunci, supaya pengguna tidak
        // terhalang hanya karena jaringan bermasalah.
        if (!batal) setKebijakan(null);
      }
    })();
    return () => {
      batal = true;
    };
  }, [user?.id]);

  const aktifAktif = Boolean(user && kebijakan?.kunciAktif && kebijakan.punyaPin);

  const catatAktivitas = useCallback(() => {
    waktuAktifRef.current = Date.now();
    try {
      window.localStorage.setItem(KUNCI_WAKTU_AKTIF, String(waktuAktifRef.current));
    } catch {
      /* penyimpanan tidak tersedia: cukup pakai memori */
    }
  }, []);

  // Pulihkan waktu aktif terakhir agar idle tetap terhitung walau aplikasi
  // sempat dimatikan sistem (cold start setelah lama di latar belakang).
  useEffect(() => {
    if (!aktifAktif) return;
    try {
      const tersimpan = Number(window.localStorage.getItem(KUNCI_WAKTU_AKTIF));
      if (Number.isFinite(tersimpan) && tersimpan > 0) {
        waktuAktifRef.current = tersimpan;
        const lewatMenit = (Date.now() - tersimpan) / 60_000;
        if (lewatMenit >= (kebijakan?.idleMenit ?? 30)) setTerkunci(true);
      } else {
        catatAktivitas();
      }
    } catch {
      catatAktivitas();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aktifAktif]);

  // Pantau aktivitas pengguna + periksa idle secara berkala.
  useEffect(() => {
    if (!aktifAktif || terkunci) return;
    const batasMs = (kebijakan?.idleMenit ?? 30) * 60_000;

    const peristiwa: Array<keyof WindowEventMap> = [
      "pointerdown",
      "keydown",
      "touchstart",
      "wheel",
    ];
    for (const nama of peristiwa) {
      window.addEventListener(nama, catatAktivitas, { passive: true });
    }

    const saatVisibilitas = () => {
      if (document.visibilityState === "visible") {
        // Kembali dari latar belakang: hitung berapa lama sempat ditinggalkan.
        if (Date.now() - waktuAktifRef.current >= batasMs) setTerkunci(true);
        else catatAktivitas();
      } else {
        // Masuk latar belakang: simpan titik waktu terakhir.
        catatAktivitas();
      }
    };
    document.addEventListener("visibilitychange", saatVisibilitas);

    const timer = window.setInterval(() => {
      if (Date.now() - waktuAktifRef.current >= batasMs) setTerkunci(true);
    }, 15_000);

    return () => {
      for (const nama of peristiwa) {
        window.removeEventListener(nama, catatAktivitas);
      }
      document.removeEventListener("visibilitychange", saatVisibilitas);
      window.clearInterval(timer);
    };
  }, [aktifAktif, terkunci, kebijakan?.idleMenit, catatAktivitas]);

  const bukaKunci = useCallback(() => {
    catatAktivitas();
    setTerkunci(false);
  }, [catatAktivitas]);

  return (
    <>
      {children}
      {terkunci && aktifAktif && <LayarKunciPin onTerbuka={bukaKunci} />}
    </>
  );
}
