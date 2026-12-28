/**
 * Kartu personel — SATU bentuk kartu untuk dua daftar:
 *  - "Daftar Personel Hadir" (sheet di Peta), dan
 *  - "Personel Terdaftar" (menu tersendiri, per PT).
 *
 * Disatukan supaya orang yang sama tidak pernah tampil dengan susunan berbeda
 * di dua layar. Kartu hanya menampilkan; seluruh penyaringan per PT, dan
 * penyembunyian jam absen bagi yang tidak berizin, dikerjakan server.
 */
import React from "react";
import { Clock3, LogIn, LogOut, MapPin, Phone } from "lucide-react";
import { mediaUrl } from "@/lib/api-base";
import { localeAktif, t, useBahasa, type KunciTeks } from "@/lib/bahasa";

/** Ikon WhatsApp (lucide tak punya ikon merek); dipakai di tombol kontak. */
function IkonWhatsApp() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M.5 23.5l1.6-5.9a11.4 11.4 0 1 1 4.3 4.2L.5 23.5ZM12 3.8a7.6 7.6 0 0 0-6.5 11.6l.2.3-1 3.5 3.6-.9.3.2A7.6 7.6 0 1 0 12 3.8Zm4.4 10.8c-.2.5-1.2 1-1.6 1-.4.1-.9.1-1.5-.1a9.8 9.8 0 0 1-4.9-4.3c-.4-.6-.6-1.4-.6-1.9 0-.5.4-1 .6-1.1.2-.2.4-.2.5-.2h.4c.2 0 .3 0 .5.4l.6 1.5c.1.1.1.3 0 .4l-.3.4-.3.3c-.1.1-.2.3-.1.5.2.3.7 1.1 1.5 1.8 1 .9 1.8 1.1 2.1 1.2.2.1.4.1.5-.1l.6-.7c.2-.2.3-.2.5-.1l1.5.7c.2.1.4.2.4.3.1.1.1.6 0 1Z" />
    </svg>
  );
}

/** "083165360418" → "6283165360418" untuk tautan wa.me (nomor Indonesia). */
function nomorWa(telepon: string): string {
  const angka = telepon.replace(/\D/g, "");
  if (angka.startsWith("0")) return `62${angka.slice(1)}`;
  if (angka.startsWith("62")) return angka;
  return `62${angka}`;
}

export type StatusPersonel = "hadir" | "terlambat" | "selesai" | "izin" | "belum";

/** Kunci kamus label status; diterjemahkan saat render lewat labelStatusPersonel(). */
export const KUNCI_STATUS_PERSONEL: Record<StatusPersonel, KunciTeks> = {
  hadir: "peta.tepatWaktu",
  terlambat: "peta.terlambat",
  selesai: "peta.selesai",
  izin: "peta.izin",
  belum: "peta.belumAbsen",
};

/** Label status sesuai bahasa aktif (panggil saat render, bukan di level modul). */
export function labelStatusPersonel(status: StatusPersonel): string {
  return t(KUNCI_STATUS_PERSONEL[status]);
}

/** Satu baris di kotak rincian kartu (dua kolom per baris). */
export interface RincianPersonel {
  ikon: "shift-masuk" | "shift-keluar" | "absen-masuk" | "absen-keluar" | "info";
  label: string;
  nilai: string;
}

export interface KartuPersonelProps {
  nama: string;
  idPegawai: string | null;
  site: string | null;
  fotoUrl: string | null;
  status: StatusPersonel;
  /** Baris rincian; ditampilkan berpasangan dua kolom seperti contoh model. */
  rincian: RincianPersonel[];
  /** Lencana bawah, mis. "LATE ATTENDANCE". Kosong = tidak ditampilkan. */
  lencana?: string | null;
  /** Catatan kecil di bawah kartu, mis. alasan jam absen disembunyikan. */
  catatan?: string | null;
  /**
   * Nomor telepon untuk kaki kartu dengan tombol cepat Telepon & WhatsApp.
   * Kosong/null = kaki tidak ditampilkan (mis. nomor disembunyikan server).
   */
  telepon?: string | null;
  /**
   * Tampilan polos tanpa ikon dan tanpa huruf kapital paksa. Dipakai halaman
   * Personel Terdaftar; sheet Peta tetap memakai tampilan lengkap.
   */
  polos?: boolean;
}

const IKON: Record<RincianPersonel["ikon"], React.ReactNode> = {
  "shift-masuk": <Clock3 aria-hidden="true" />,
  "shift-keluar": <Clock3 aria-hidden="true" />,
  "absen-masuk": <LogIn aria-hidden="true" />,
  "absen-keluar": <LogOut aria-hidden="true" />,
  info: <Clock3 aria-hidden="true" />,
};

/** "Min, 13 Des 2026" — dipakai bersama jam supaya sama di semua kartu. */
export function labelTanggalSingkat(tanggal: string): string {
  const d = new Date(`${tanggal}T00:00:00`);
  if (Number.isNaN(d.getTime())) return tanggal;
  const bagian = new Intl.DateTimeFormat(localeAktif(), {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).formatToParts(d);
  const ambil = (jenis: string) =>
    (bagian.find((p) => p.type === jenis)?.value ?? "").replace(/\.$/, "");
  return `${ambil("weekday")}, ${ambil("day")} ${ambil("month")} ${ambil("year")}`;
}

/** "Min, 13 Des 2026 - 07:00" dari tanggal + jam shift "07:00". */
export function labelJadwal(tanggal: string | null, jam: string | null): string {
  if (!jam) return "-";
  const jamRapi = jam.slice(0, 5);
  return tanggal ? `${labelTanggalSingkat(tanggal)} - ${jamRapi}` : jamRapi;
}

/**
 * "Min, 13 Des 2026 - 07:29" dari timestamp absensi.
 *
 * Waktu dari server disimpan UTC tanpa penanda zona; tanpa menambahkan "Z"
 * ponsel akan membacanya sebagai waktu lokal dan jam absen bergeser 7 jam.
 */
export function labelWaktuAbsen(iso: string | null): string {
  if (!iso) return "-";
  const teks = iso.includes("T") ? iso : `${iso.replace(" ", "T")}Z`;
  const d = new Date(teks);
  if (Number.isNaN(d.getTime())) return "-";
  const jam = new Intl.DateTimeFormat(localeAktif(), {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  const tanggal = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  return `${labelTanggalSingkat(tanggal)} - ${jam}`;
}

export function KartuPersonel({
  nama,
  idPegawai,
  site,
  fotoUrl,
  status,
  rincian,
  lencana,
  catatan,
  telepon,
  polos = false,
}: KartuPersonelProps) {
  const { t } = useBahasa();
  const inisial = nama.trim().slice(0, 1).toUpperCase() || "?";
  const teleponRapi = telepon?.trim() || "";
  return (
    <article className={`lp-personel-kartu is-${status}${polos ? " is-polos" : ""}`}>
      <header className="lp-personel-kepala">
        <span className="lp-personel-foto" aria-hidden="true">
          {fotoUrl ? <img src={mediaUrl(fotoUrl)} alt="" loading="lazy" /> : <span>{inisial}</span>}
          <i className={`lp-personel-titik is-${status}`} />
        </span>
        <span className="lp-personel-identitas">
          <small className="lp-personel-id">ID: {idPegawai || t("peta.belumDiisi")}</small>
          <strong className="lp-personel-nama">{polos ? nama : nama.toUpperCase()}</strong>
        </span>
      </header>

      <p className="lp-personel-site">
        {polos ? null : <MapPin aria-hidden="true" />}
        <span>
          <small>{polos ? t("profil.site") : "SITE LOCATION"}</small>
          {site || t("peta.belumDitempatkan")}
        </span>
      </p>

      {rincian.length ? (
        <div className="lp-personel-rincian">
          {rincian.map((item) => (
            <div key={`${item.ikon}-${item.label}`} className="lp-personel-rincian-sel">
              <small>
                {polos ? null : IKON[item.ikon]}
                {item.label}
              </small>
              <span>{item.nilai}</span>
            </div>
          ))}
        </div>
      ) : null}

      {lencana ? <p className={`lp-personel-lencana is-${status}`}>{lencana}</p> : null}
      {catatan ? <p className="lp-personel-catatan">{catatan}</p> : null}

      {teleponRapi ? (
        <div className="lp-personel-kaki">
          <span className="lp-personel-telp">
            <small>{t("peta.telepon")}</small>
            {teleponRapi}
          </span>
          <span className="lp-personel-aksi">
            <a
              className="lp-personel-aksi-telp"
              href={`tel:${teleponRapi.replace(/\s/g, "")}`}
              aria-label={t("peta.teleponAria", { nama })}
            >
              <Phone aria-hidden="true" />
            </a>
            <a
              className="lp-personel-aksi-wa"
              href={`https://wa.me/${nomorWa(teleponRapi)}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("peta.whatsappAria", { nama })}
            >
              <IkonWhatsApp />
            </a>
          </span>
        </div>
      ) : null}
    </article>
  );
}

/** Legenda warna titik status; dipakai di atas daftar pada kedua layar. */
export function LegendaPersonel({ status }: { status: StatusPersonel[] }) {
  useBahasa();
  return (
    <p className="lp-personel-legenda">
      {status.map((s) => (
        <span key={s}>
          <i className={`lp-personel-titik is-${s}`} />
          {labelStatusPersonel(s)}
        </span>
      ))}
    </p>
  );
}
