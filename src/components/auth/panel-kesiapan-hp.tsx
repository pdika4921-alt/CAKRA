/**
 * Modul 1.5 — Pemeriksaan Kesiapan HP.
 *
 * Checklist dengan tanda centang / peringatan, tombol menuju halaman
 * pengaturan HP yang tepat, dan panduan sesuai merek HP. Hasilnya dikirim ke
 * server agar komandan dapat melihat perangkat mana yang belum siap.
 *
 * Tidak memblokir apa pun: ini murni peringatan (sesuai 1.5).
 */
import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { getDeviceIdentity } from "@/lib/device";
import { ukurInsetSistem } from "@/lib/layanan-tugas";
import {
  bukaPengaturanHp,
  itemBelumSiap,
  periksaKesiapanHp,
  semuaSiap,
  type ItemKesiapan,
} from "@/lib/kesiapan-hp";
import { useBahasa } from "@/lib/bahasa";

const KUNCI_KONFIRMASI = "cakra-guard.kesiapan-konfirmasi";

type Konfirmasi = Partial<Record<ItemKesiapan["id"], boolean>>;

function bacaKonfirmasi(): Konfirmasi {
  try {
    return JSON.parse(window.localStorage.getItem(KUNCI_KONFIRMASI) || "{}") as Konfirmasi;
  } catch {
    return {};
  }
}

function simpanKonfirmasi(nilai: Konfirmasi) {
  try {
    window.localStorage.setItem(KUNCI_KONFIRMASI, JSON.stringify(nilai));
  } catch {
    /* abaikan */
  }
}

export default function PanelKesiapanHp({
  ringkas = false,
}: {
  /** Mode ringkas untuk dipakai di kartu Profil. */
  ringkas?: boolean;
}) {
  const { t } = useBahasa();
  const [items, setItems] = useState<ItemKesiapan[]>([]);
  const [namaMerekAsli, setNamaMerek] = useState<string | null>(null);
  const namaMerek = namaMerekAsli ?? t("akun.hpAnda");
  const [memuat, setMemuat] = useState(true);
  const [terbuka, setTerbuka] = useState<string | null>(null);
  const [konfirmasi, setKonfirmasi] = useState<Konfirmasi>(() => bacaKonfirmasi());
  const [pesan, setPesan] = useState<string | null>(null);
  const [diagInset, setDiagInset] = useState("mengukur…");

  /**
   * Diagnosa inset status bar.
   *
   * Nilai terhitung custom property masih berupa ekspresi max(), jadi nilai
   * yang BENAR-BENAR dipakai tata letak diukur lewat elemen uji setinggi
   * var(--app-safe-top). Angka dari Android ditampilkan di sebelahnya supaya
   * jelas mana yang gagal: jembatan plugin, atau CSS halaman.
   */
  useEffect(() => {
    let batal = false;
    const ukur = async () => {
      const uji = document.createElement("div");
      uji.style.cssText =
        "position:absolute;top:0;left:0;visibility:hidden;pointer-events:none;height:var(--app-safe-top);";
      document.body.appendChild(uji);
      const dipakai = uji.offsetHeight;
      uji.remove();

      const native = await ukurInsetSistem();
      const penanda = document.documentElement.classList.contains("is-apk") ? "ya" : "TIDAK";
      if (batal) return;
      setDiagInset(
        `dipakai ${dipakai}px · Android ${native ? `${native.atas}px` : "plugin gagal"} · is-apk ${penanda}`,
      );
    };
    void ukur();
    return () => {
      batal = true;
    };
  }, []);

  const periksa = useCallback(
    async (konf: Konfirmasi) => {
      setMemuat(true);
      try {
        const hasil = await periksaKesiapanHp(konf);
        setItems(hasil.items);
        setNamaMerek(hasil.namaMerek);
        // Laporkan ke server supaya dashboard komandan tahu kesiapan perangkat.
        try {
          const { fingerprint } = getDeviceIdentity();
          const checklist: Record<string, boolean> = {};
          for (const item of hasil.items) checklist[item.id] = item.status === "siap";
          await apiFetch("/api/devices/readiness", {
            method: "POST",
            body: JSON.stringify({ deviceFingerprint: fingerprint, checklist }),
          });
        } catch {
          // Gagal melapor bukan masalah bagi pengguna; checklist tetap tampil.
        }
      } finally {
        setMemuat(false);
      }
    },
    [],
  );

  useEffect(() => {
    void periksa(konfirmasi);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ubahKonfirmasi = (id: ItemKesiapan["id"], nilai: boolean) => {
    const baru = { ...konfirmasi, [id]: nilai };
    setKonfirmasi(baru);
    simpanKonfirmasi(baru);
    void periksa(baru);
  };

  const bukaPengaturan = async (item: ItemKesiapan) => {
    const berhasil = await bukaPengaturanHp(item.tujuanPengaturan);
    if (!berhasil) {
      setTerbuka(item.id);
      setPesan(
        t("akun.hpBukaManual"),
      );
    }
  };

  const belum = itemBelumSiap(items);
  const siapSemua = items.length > 0 && semuaSiap(items);

  return (
    <section className="lp-kesiapan" aria-labelledby="lp-kesiapan-judul">
      <header className="lp-kesiapan-head">
        <span className="lp-kesiapan-ikon" aria-hidden="true">
          <ShieldCheck />
        </span>
        <div>
          <h2 id="lp-kesiapan-judul">{t("akun.hpJudul")}</h2>
          <p>
            {memuat
              ? t("akun.hpMemeriksa")
              : siapSemua
                ? t("akun.hpSiapSemua", { merek: namaMerek })
                : t("akun.hpPerluDiperiksa", { n: belum.length })}
          </p>
        </div>
        <button
          type="button"
          className="lp-kesiapan-ulang"
          onClick={() => void periksa(konfirmasi)}
          disabled={memuat}
          aria-label={t("akun.hpPeriksaUlang")}
        >
          <RefreshCw className={memuat ? "lp-spin" : ""} aria-hidden="true" />
        </button>
      </header>

      {/* Diagnosa inset status bar — angka ini yang dilaporkan saat tampilan
          halaman terlihat tertutup status bar. Dilipat agar tidak mengganggu
          petugas; diketuk hanya saat diminta tim teknis. */}
      <details className="lp-kesiapan-diag-lipat">
        <summary>Info teknis</summary>
        <p className="lp-kesiapan-diag">
          <strong>Inset status bar:</strong> {diagInset}
        </p>
      </details>

      {pesan && (
        <p className="lp-kesiapan-pesan" role="status">
          {pesan}
        </p>
      )}

      <ul className="lp-kesiapan-list">
        {items.map((item) => {
          const siap = item.status === "siap";
          const sedangBuka = terbuka === item.id;
          // Mode ringkas hanya menampilkan yang belum siap.
          if (ringkas && siap) return null;
          return (
            <li key={item.id} className={siap ? "is-siap" : "is-belum"}>
              <button
                type="button"
                className="lp-kesiapan-row"
                aria-expanded={sedangBuka}
                onClick={() => setTerbuka(sedangBuka ? null : item.id)}
              >
                <span className="lp-kesiapan-status" aria-hidden="true">
                  {siap ? <CheckCircle2 /> : <AlertTriangle />}
                </span>
                <span className="lp-kesiapan-teks">
                  <strong>{item.judul}</strong>
                  <small>{item.keterangan}</small>
                </span>
                <span className="lp-kesiapan-tanda">
                  <b>{siap ? t("akun.hpSiap") : t("akun.hpPerluDicek")}</b>
                  <ChevronDown className={sedangBuka ? "is-open" : ""} aria-hidden="true" />
                </span>
              </button>

              {sedangBuka && (
                <div className="lp-kesiapan-detail">
                  <ol>
                    {item.panduan.map((langkah, i) => (
                      <li key={i}>{langkah}</li>
                    ))}
                  </ol>
                  <div className="lp-kesiapan-aksi">
                    <button type="button" onClick={() => void bukaPengaturan(item)}>
                      <ExternalLink aria-hidden="true" />
                      <span>{t("akun.hpBukaPengaturan")}</span>
                    </button>
                    {!item.otomatis && (
                      <label className="lp-kesiapan-konfirm">
                        <input
                          type="checkbox"
                          checked={konfirmasi[item.id] === true}
                          onChange={(e) => ubahKonfirmasi(item.id, e.target.checked)}
                        />
                        <span>{t("akun.hpSudahDiatur")}</span>
                      </label>
                    )}
                  </div>
                  {!item.otomatis && (
                    <p className="lp-kesiapan-catatan">
                      {t("akun.hpCatatanManual")}
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {!memuat && siapSemua && ringkas && (
        <p className="lp-kesiapan-pesan" role="status">
          {t("akun.hpSemuaSiap")}
        </p>
      )}
    </section>
  );
}
