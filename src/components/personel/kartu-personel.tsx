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
import { Clock3, LogIn, LogOut, MapPin } from "lucide-react";
import { mediaUrl } from "@/lib/api-base";
import { localeAktif, t, useBahasa, type KunciTeks } from "@/lib/bahasa";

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
  polos = false,
}: KartuPersonelProps) {
  const { t } = useBahasa();
  const inisial = nama.trim().slice(0, 1).toUpperCase() || "?";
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
