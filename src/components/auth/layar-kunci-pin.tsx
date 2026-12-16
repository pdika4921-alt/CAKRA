/**
 * Modul 1.3 — Buka cepat tanpa login ulang.
 *
 * Setelah aplikasi idle melebihi batas (diatur per PT), layar ini muncul dan
 * cukup PIN 6 digit / sidik jari / face unlock untuk melanjutkan — BUKAN login
 * penuh, karena sesi dan refresh token tetap hidup.
 *
 * Penting (1.3): TOMBOL SOS TETAP BISA DITEKAN DARI LAYAR INI tanpa
 * memasukkan PIN, karena situasi darurat tidak boleh terhalang kunci layar.
 */
import React, { useEffect, useRef, useState } from "react";
import { BiometricAuth } from "@aparajita/capacitor-biometric-auth";
import { Delete, Fingerprint, LogOut, Siren } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { SosHoldButton } from "@/components/sos/SosHoldButton";
import { IS_NATIVE_APP } from "@/lib/platform";
import { useBahasa } from "@/lib/bahasa";

const PANJANG_PIN = 6;

export default function LayarKunciPin({
  onTerbuka,
}: {
  onTerbuka: () => void;
}) {
  const { user, selectedCompanyId, selectedSiteId, logout } = useAuth();
  const { t } = useBahasa();
  const [pin, setPin] = useState("");
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [biometrikTersedia, setBiometrikTersedia] = useState(false);
  const [statusSos, setStatusSos] = useState<string | null>(null);
  const [sosSibuk, setSosSibuk] = useState(false);
  const [sosDialogOpen, setSosDialogOpen] = useState(false);
  const sudahCobaBiometrik = useRef(false);

  // Cek ketersediaan biometrik sekali.
  useEffect(() => {
    if (!IS_NATIVE_APP) return;
    let batal = false;
    void (async () => {
      try {
        const info = await BiometricAuth.checkBiometry();
        if (!batal) setBiometrikTersedia(Boolean(info?.isAvailable));
      } catch {
        if (!batal) setBiometrikTersedia(false);
      }
    })();
    return () => {
      batal = true;
    };
  }, []);

  const bukaDenganPin = async (kode: string) => {
    setSibuk(true);
    setGalat(null);
    try {
      await apiFetch("/api/auth/unlock-pin", {
        method: "POST",
        body: JSON.stringify({ pin: kode }),
      });
      onTerbuka();
    } catch (err) {
      setPin("");
      setGalat(
        err instanceof Error ? err.message : t("akun.pinSalah"),
      );
    } finally {
      setSibuk(false);
    }
  };

  const bukaDenganBiometrik = async () => {
    if (sibuk) return;
    setGalat(null);
    try {
      await BiometricAuth.authenticate({
        reason: t("akun.pinBioAlasan"),
        androidTitle: t("akun.pinBioJudul"),
        androidSubtitle: t("akun.pinBioSub"),
        allowDeviceCredential: true,
        androidConfirmationRequired: false,
      });
      // Biometrik perangkat sudah memverifikasi pemilik HP; sesi tetap sama
      // sehingga tidak perlu memanggil server.
      onTerbuka();
    } catch {
      setGalat(t("akun.pinBioGagal"));
    }
  };

  // Tawarkan biometrik sekali saat layar muncul.
  useEffect(() => {
    if (!biometrikTersedia || sudahCobaBiometrik.current) return;
    sudahCobaBiometrik.current = true;
    void bukaDenganBiometrik();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [biometrikTersedia]);

  const tekanAngka = (angka: string) => {
    if (sibuk || pin.length >= PANJANG_PIN) return;
    const baru = pin + angka;
    setPin(baru);
    if (baru.length === PANJANG_PIN) void bukaDenganPin(baru);
  };

  const hapusAngka = () => {
    if (sibuk) return;
    setPin((p) => p.slice(0, -1));
    setGalat(null);
  };

  /** SOS dari layar kunci - tidak memerlukan PIN (Modul 1.3 & 1.6). */
  const kirimSos = () => {
    setStatusSos(null);
    setSosDialogOpen(true);
  };

  // legacy state refs kept to avoid wider refactor
  void sosSibuk; void setSosSibuk;

  return (
    <div className="lp-pinlock" role="dialog" aria-modal="true" aria-labelledby="lp-pinlock-judul">
      <div className="lp-pinlock-inner">
        <header className="lp-pinlock-head">
          <h1 id="lp-pinlock-judul">{t("akun.pinTerkunci")}</h1>
          <p>
            {user?.full_name
              ? t("akun.pinMasukkanNama", { nama: user.full_name })
              : t("akun.pinMasukkan")}
          </p>
        </header>

        <div className="lp-pinlock-dots" aria-label={t("akun.pinTerisi", { n: pin.length, total: PANJANG_PIN })}>
          {Array.from({ length: PANJANG_PIN }, (_, i) => (
            <span key={i} className={i < pin.length ? "is-filled" : ""} aria-hidden="true" />
          ))}
        </div>

        {galat && (
          <p className="lp-pinlock-error" role="alert">
            {galat}
          </p>
        )}

        <div className="lp-pinlock-pad" role="group" aria-label={t("akun.pinPapan")}>
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((n) => (
            <button key={n} type="button" onClick={() => tekanAngka(n)} disabled={sibuk}>
              {n}
            </button>
          ))}
          {biometrikTersedia ? (
            <button
              type="button"
              onClick={() => void bukaDenganBiometrik()}
              aria-label={t("akun.pinBukaBio")}
              disabled={sibuk}
            >
              <Fingerprint aria-hidden="true" />
            </button>
          ) : (
            <span aria-hidden="true" />
          )}
          <button type="button" onClick={() => tekanAngka("0")} disabled={sibuk}>
            0
          </button>
          <button type="button" onClick={hapusAngka} aria-label={t("akun.pinHapusDigit")} disabled={sibuk}>
            <Delete aria-hidden="true" />
          </button>
        </div>

        {/*
          Tombol SOS pada layar kunci. Sengaja TIDAK memerlukan PIN:
          keadaan darurat tidak boleh tertahan oleh kunci layar.
        */}
        <button
          type="button"
          className="lp-pinlock-sos"
          onClick={() => void kirimSos()}
          disabled={sosSibuk}
        >
          <Siren aria-hidden="true" />
          <span>{sosSibuk ? t("akun.pinMengirimSos") : t("akun.pinSosDarurat")}</span>
        </button>
        {statusSos && (
          <p className="lp-pinlock-sos-status" role="status">
            {statusSos}
          </p>
        )}

        <button type="button" className="lp-pinlock-logout" onClick={() => void logout()}>
          <LogOut aria-hidden="true" />
          <span>{t("akun.pinKeluarAkunLain")}</span>
        </button>
      </div>
    </div>
  );
}
