/**
 * Modul 1.6 — "Akses SOS tanpa membuka aplikasi".
 *
 * Memasang jalur-jalur cepat SOS: widget layar utama, Quick Settings Tile,
 * dan menjelaskan dua jalur yang otomatis tersedia (tombol di notifikasi
 * "Sedang bertugas" dan tekan-lama ikon aplikasi).
 *
 * Catatan platform: kedua pemasangan di bawah bergantung pada dukungan
 * launcher / versi Android. Bila tidak didukung, panel menampilkan panduan
 * manual — bukan tombol yang tidak melakukan apa pun.
 */
import React, { useState } from "react";
import { BellRing, LayoutGrid, Siren, SlidersVertical } from "lucide-react";
import { pasangTileSos, pasangWidgetSos } from "@/lib/layanan-tugas";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";

const PANDUAN_WIDGET: KunciTeks[] = [
  "monitoring.aksesWidgetLangkah1",
  "monitoring.aksesWidgetLangkah2",
  "monitoring.aksesWidgetLangkah3",
];

const PANDUAN_TILE: KunciTeks[] = [
  "monitoring.aksesTileLangkah1",
  "monitoring.aksesTileLangkah2",
  "monitoring.aksesTileLangkah3",
];

export default function PanelAksesSos() {
  const { t } = useBahasa();
  const [pesanWidget, setPesanWidget] = useState<string | null>(null);
  const [pesanTile, setPesanTile] = useState<string | null>(null);
  const [panduan, setPanduan] = useState<"widget" | "tile" | null>(null);
  const [sibuk, setSibuk] = useState<"widget" | "tile" | null>(null);

  const tambahWidget = async () => {
    setSibuk("widget");
    setPesanWidget(null);
    try {
      const hasil = await pasangWidgetSos();
      if (hasil.diminta) {
        setPesanWidget(t("monitoring.aksesWidgetDiminta"));
        setPanduan(null);
      } else {
        setPesanWidget(hasil.alasan ?? t("monitoring.aksesWidgetTidakTersedia"));
        setPanduan("widget");
      }
    } finally {
      setSibuk(null);
    }
  };

  const tambahTile = async () => {
    setSibuk("tile");
    setPesanTile(null);
    try {
      const hasil = await pasangTileSos();
      if (hasil.diminta) {
        setPesanTile(t("monitoring.aksesTileDiminta"));
        setPanduan(null);
      } else {
        setPesanTile(hasil.alasan ?? t("monitoring.aksesTileTidakTersedia"));
        setPanduan("tile");
      }
    } finally {
      setSibuk(null);
    }
  };

  return (
    <section className="lp-aksessos" aria-labelledby="lp-aksessos-judul">
      <header className="lp-aksessos-head">
        <span className="lp-aksessos-ikon" aria-hidden="true">
          <Siren />
        </span>
        <div>
          <h2 id="lp-aksessos-judul">{t("monitoring.aksesJudul")}</h2>
          <p>{t("monitoring.aksesDeskripsi")}</p>
        </div>
      </header>

      <ul className="lp-aksessos-list">
        <li className="is-otomatis">
          <span className="lp-aksessos-item-ikon" aria-hidden="true">
            <BellRing />
          </span>
          <div>
            <strong>{t("monitoring.aksesNotifJudul")}</strong>
            <small>{t("monitoring.aksesNotifDeskripsi")}</small>
          </div>
        </li>

        <li className="is-otomatis">
          <span className="lp-aksessos-item-ikon" aria-hidden="true">
            <Siren />
          </span>
          <div>
            <strong>{t("monitoring.aksesIkonJudul")}</strong>
            <small>{t("monitoring.aksesIkonDeskripsi")}</small>
          </div>
        </li>

        <li>
          <span className="lp-aksessos-item-ikon" aria-hidden="true">
            <LayoutGrid />
          </span>
          <div>
            <strong>{t("monitoring.aksesWidgetJudul")}</strong>
            <small>{t("monitoring.aksesWidgetDeskripsi")}</small>
            <button
              type="button"
              className="lp-aksessos-tombol"
              onClick={() => void tambahWidget()}
              disabled={!IS_ANDROID_BUILD || sibuk === "widget"}
            >
              {sibuk === "widget" ? t("monitoring.aksesMemasang") : t("monitoring.aksesPasangWidget")}
            </button>
            {pesanWidget && (
              <p className="lp-aksessos-pesan" role="status">
                {pesanWidget}
              </p>
            )}
            {panduan === "widget" && (
              <ol className="lp-aksessos-panduan">
                {PANDUAN_WIDGET.map((langkah, i) => (
                  <li key={i}>{t(langkah)}</li>
                ))}
              </ol>
            )}
          </div>
        </li>

        <li>
          <span className="lp-aksessos-item-ikon" aria-hidden="true">
            <SlidersVertical />
          </span>
          <div>
            <strong>{t("monitoring.aksesTileJudul")}</strong>
            <small>{t("monitoring.aksesTileDeskripsi")}</small>
            <button
              type="button"
              className="lp-aksessos-tombol"
              onClick={() => void tambahTile()}
              disabled={!IS_ANDROID_BUILD || sibuk === "tile"}
            >
              {sibuk === "tile" ? t("monitoring.aksesMenambahkan") : t("monitoring.aksesTambahTile")}
            </button>
            {pesanTile && (
              <p className="lp-aksessos-pesan" role="status">
                {pesanTile}
              </p>
            )}
            {panduan === "tile" && (
              <ol className="lp-aksessos-panduan">
                {PANDUAN_TILE.map((langkah, i) => (
                  <li key={i}>{t(langkah)}</li>
                ))}
              </ol>
            )}
          </div>
        </li>
      </ul>

      {!IS_ANDROID_BUILD && (
        <p className="lp-aksessos-pesan" role="status">
          {t("monitoring.aksesHanyaAndroid")}
        </p>
      )}
    </section>
  );
}
