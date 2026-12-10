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

const PANDUAN_WIDGET = [
  "Tekan lama area kosong di layar utama HP",
  'Pilih "Widget"',
  'Cari "Cakra Guard" lalu geser widget SOS ke layar utama',
];

const PANDUAN_TILE = [
  "Geser dari atas layar dua kali untuk membuka Pengaturan Cepat",
  "Ketuk ikon pensil / tombol edit",
  'Cari "SOS Cakra Guard" lalu geser ke panel',
];

export default function PanelAksesSos() {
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
        setPesanWidget("Konfirmasi pemasangan widget muncul di layar utama HP Anda.");
        setPanduan(null);
      } else {
        setPesanWidget(hasil.alasan ?? "Pemasangan otomatis tidak tersedia.");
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
        setPesanTile("Konfirmasi penambahan tile muncul di layar HP Anda.");
        setPanduan(null);
      } else {
        setPesanTile(hasil.alasan ?? "Penambahan otomatis tidak tersedia.");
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
          <h2 id="lp-aksessos-judul">SOS Tanpa Buka Aplikasi</h2>
          <p>
            Pasang jalur cepat agar SOS tetap bisa ditekan walau aplikasi sedang
            tertutup atau HP terkunci.
          </p>
        </div>
      </header>

      <ul className="lp-aksessos-list">
        <li className="is-otomatis">
          <span className="lp-aksessos-item-ikon" aria-hidden="true">
            <BellRing />
          </span>
          <div>
            <strong>Tombol SOS di notifikasi &quot;Sedang bertugas&quot;</strong>
            <small>
              Sudah aktif otomatis selama shift berlangsung. Geser panel notifikasi
              lalu ketuk &quot;Kirim SOS&quot;.
            </small>
          </div>
        </li>

        <li className="is-otomatis">
          <span className="lp-aksessos-item-ikon" aria-hidden="true">
            <Siren />
          </span>
          <div>
            <strong>Tekan lama ikon Cakra Guard</strong>
            <small>
              Sudah aktif otomatis. Tekan lama ikon aplikasi di layar utama, lalu
              pilih &quot;Kirim SOS Darurat&quot;.
            </small>
          </div>
        </li>

        <li>
          <span className="lp-aksessos-item-ikon" aria-hidden="true">
            <LayoutGrid />
          </span>
          <div>
            <strong>Widget SOS di layar utama</strong>
            <small>Tombol merah besar, satu ketukan langsung memicu SOS.</small>
            <button
              type="button"
              className="lp-aksessos-tombol"
              onClick={() => void tambahWidget()}
              disabled={!IS_ANDROID_BUILD || sibuk === "widget"}
            >
              {sibuk === "widget" ? "Memasang…" : "Pasang Widget SOS"}
            </button>
            {pesanWidget && (
              <p className="lp-aksessos-pesan" role="status">
                {pesanWidget}
              </p>
            )}
            {panduan === "widget" && (
              <ol className="lp-aksessos-panduan">
                {PANDUAN_WIDGET.map((langkah, i) => (
                  <li key={i}>{langkah}</li>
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
            <strong>Tombol SOS di Pengaturan Cepat</strong>
            <small>
              Muncul di panel geser-dari-atas, bisa ditekan tanpa kembali ke layar
              utama.
            </small>
            <button
              type="button"
              className="lp-aksessos-tombol"
              onClick={() => void tambahTile()}
              disabled={!IS_ANDROID_BUILD || sibuk === "tile"}
            >
              {sibuk === "tile" ? "Menambahkan…" : "Tambah Tombol Cepat"}
            </button>
            {pesanTile && (
              <p className="lp-aksessos-pesan" role="status">
                {pesanTile}
              </p>
            )}
            {panduan === "tile" && (
              <ol className="lp-aksessos-panduan">
                {PANDUAN_TILE.map((langkah, i) => (
                  <li key={i}>{langkah}</li>
                ))}
              </ol>
            )}
          </div>
        </li>
      </ul>

      {!IS_ANDROID_BUILD && (
        <p className="lp-aksessos-pesan" role="status">
          Widget dan tombol Pengaturan Cepat hanya tersedia di aplikasi Android.
        </p>
      )}
    </section>
  );
}
