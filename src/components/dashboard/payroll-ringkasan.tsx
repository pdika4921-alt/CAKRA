/**
 * Ringkasan dasbor payroll: kartu angka kunci, tren antar periode, dan
 * komposisi pendapatan/potongan satu periode.
 *
 * Catatan rancangan yang sengaja dipilih:
 *
 *  - **Satu sumbu saja.** Rupiah dan jam lembur tidak pernah digambar di satu
 *    grafik dengan dua sumbu Y. Jam lembur tampil sebagai kartu angka, bukan
 *    garis kedua, karena skalanya tidak sebanding dengan rupiah dan dua sumbu
 *    membuat perbandingan apa pun menyesatkan.
 *  - **Balok bertumpuk, bukan tiga garis.** Gaji bersih + potongan secara
 *    definisi sama dengan total pendapatan, jadi tumpukan dua warna sekaligus
 *    menunjukkan besaran, tren, dan porsinya. Tiga garis terpisah akan
 *    menggambar informasi yang sama tiga kali.
 *  - **Dua warna, sudah divalidasi.** #B5282A dan #D97706 lolos pemeriksaan
 *    pita terang, ambang kroma, keterpisahan buta warna (ΔE 16,4 deutan /
 *    15,2 tritan), ambang penglihatan normal (ΔE 18,5), dan kontras >= 3:1 di
 *    atas permukaan putih. Warna mengikuti maknanya, bukan urutannya: merah
 *    selalu gaji bersih, kuning selalu potongan, di kedua grafik.
 *  - **Identitas tidak pernah hanya dari warna.** Ada legenda, label nominal
 *    langsung pada grafik komposisi, dan tabel angka yang bisa dibuka untuk
 *    tren.
 */
import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Clock, Coins, TrendingUp, Users, Wallet } from "lucide-react";
import { formatRupiah } from "@/lib/format";
import { BULAN_SINGKAT } from "@/lib/tanggal-id";
import { t as terjemah, useBahasa } from "@/lib/bahasa";

/** Gaji bersih (THP). Dipakai konsisten di kedua grafik. */
const WARNA_BERSIH = "#B5282A";
/** Potongan. */
const WARNA_POTONGAN = "#D97706";
const WARNA_GRID = "#E7DCDC";
const WARNA_TEKS_LEMBUT = "#7A6262";

export interface TrenPeriode {
  id: number;
  bulan: string;
  tahun: number;
  status: string;
  jumlah_karyawan: number;
  total_pendapatan: number;
  total_potongan: number;
  total_thp: number;
  jam_lembur: number;
}

export interface KomposisiKomponen {
  kode: string;
  nama: string;
  tipe: string;
  jumlah: number;
}

interface Props {
  tren: TrenPeriode[];
  komposisi: KomposisiKomponen[];
  /** Angka periode yang sedang dibuka, dari tabel detail. */
  periodeAktif: {
    label: string;
    statusLabel: string;
    jumlahKaryawan: number;
    totalPendapatan: number;
    totalPotongan: number;
    totalTHP: number;
    jamLembur: number;
  };
  /** Tampilan rapat untuk APK. */
  rapat?: boolean;
  /**
   * Sembunyikan kartu angka. Dipakai pada layar yang sudah punya kartu
   * ringkasannya sendiri, supaya angka yang sama tidak tampil dua kali.
   */
  tanpaKpi?: boolean;
}

function labelPeriode(t: { bulan: string; tahun: number }, bahasa: string, locale: string) {
  const idx = Math.max(1, Math.min(12, Number(t.bulan))) - 1;
  const nama =
    bahasa === "id"
      ? BULAN_SINGKAT[idx]
      : new Date(Date.UTC(2000, idx, 1)).toLocaleDateString(locale, { month: "short", timeZone: "UTC" });
  return `${nama || t.bulan} ${String(t.tahun).slice(2)}`;
}

/**
 * "Rp 4,1 jt" — hanya untuk label sumbu, supaya tidak saling tumpuk. Akhiran
 * (M/jt/rb) mengikuti bahasa aktif; dipanggil saat render, bukan di level modul.
 */
function singkatRupiah(nilai: number) {
  const x = Number(nilai) || 0;
  const tanda = x < 0 ? "-" : "";
  const a = Math.abs(x);
  if (a >= 1_000_000_000) return `${tanda}Rp ${(a / 1_000_000_000).toFixed(1).replace(".", ",")} ${terjemah("keuangan.ring.miliar")}`;
  if (a >= 1_000_000) return `${tanda}Rp ${(a / 1_000_000).toFixed(1).replace(".", ",")} ${terjemah("keuangan.ring.juta")}`;
  if (a >= 1_000) return `${tanda}Rp ${Math.round(a / 1_000)} ${terjemah("keuangan.ring.ribu")}`;
  return `${tanda}Rp ${a}`;
}

function KartuAngka({
  ikon,
  label,
  nilai,
  catatan,
  aksen,
}: {
  ikon: React.ReactNode;
  label: string;
  nilai: string;
  catatan: string;
  aksen: string;
}) {
  return (
    <div className="lp-pay-kpi">
      <span className="lp-pay-kpi-ico" style={{ background: `${aksen}14`, color: aksen }} aria-hidden="true">
        {ikon}
      </span>
      <div className="lp-pay-kpi-body">
        <span className="lp-pay-kpi-label">{label}</span>
        <strong className="lp-pay-kpi-value">{nilai}</strong>
        <span className="lp-pay-kpi-note">{catatan}</span>
      </div>
    </div>
  );
}

function Petunjuk({ active, payload, label }: any) {
  const { t } = useBahasa();
  if (!active || !Array.isArray(payload) || payload.length === 0) return null;
  const total = payload.reduce((s: number, p: any) => s + (Number(p?.value) || 0), 0);
  return (
    <div className="lp-pay-tip" role="tooltip">
      <p className="lp-pay-tip-title">{label}</p>
      {payload.map((p: any) => (
        <p key={String(p?.dataKey)} className="lp-pay-tip-row">
          <span className="lp-pay-tip-dot" style={{ background: p?.color }} aria-hidden="true" />
          <span>{p?.name}</span>
          <b>{formatRupiah(Number(p?.value) || 0)}</b>
        </p>
      ))}
      <p className="lp-pay-tip-total">
        <span>{t("keuangan.ring.totalPendapatanKecil")}</span>
        <b>{formatRupiah(total)}</b>
      </p>
    </div>
  );
}

export default function PayrollRingkasan({
  tren,
  komposisi,
  periodeAktif,
  rapat = false,
  tanpaKpi = false,
}: Props) {
  const [tabelTren, setTabelTren] = useState(false);
  const { t, bahasa, locale } = useBahasa();

  const dataTrenPenuh = useMemo(
    () =>
      tren.map((t) => ({
        ...t,
        label: labelPeriode(t, bahasa, locale),
        /* Potongan tidak pernah digambar melebihi pendapatan: bila slip sempat
           minus, tumpukannya akan terbaca aneh. Dijepit di 0 agar grafik tetap
           jujur terhadap sumbu, sedangkan angka aslinya tetap di tabel. */
        bersih: Math.max(0, Number(t.total_thp) || 0),
        potongan: Math.max(0, Number(t.total_potongan) || 0),
      })),
    [tren, bahasa, locale],
  );

  /**
   * Lebar layar HP hanya ~320px. Dua belas balok di ruang itu membuat label
   * periode saling tumpuk, sehingga Recharts hanya menampilkan label pertama
   * dan terakhir — penonton melihat 12 balok tetapi cuma bisa mengenali 2.
   *
   * Di mode rapat grafik memakai 6 periode TERAKHIR saja agar setiap balok
   * punya labelnya sendiri. Tampilan tabel di bawah tetap memuat seluruh
   * periode, jadi tidak ada data yang hilang dari pengguna.
   */
  const dataTren = useMemo(
    () => (rapat ? dataTrenPenuh.slice(-6) : dataTrenPenuh),
    [dataTrenPenuh, rapat],
  );

  /* Sembilan komponen terbesar; sisanya dikumpulkan jadi satu baris supaya
     grafiknya tidak memanjang tanpa batas. */
  const dataKomposisi = useMemo(() => {
    const urut = komposisi.slice().sort((a, b) => b.jumlah - a.jumlah);
    const utama = urut.slice(0, 9);
    const sisa = urut.slice(9);
    const hasil = utama.map((k) => ({ nama: k.nama, tipe: k.tipe, jumlah: Number(k.jumlah) || 0 }));
    if (sisa.length > 0) {
      hasil.push({
        nama: t("keuangan.ring.lainLain", { n: sisa.length }),
        tipe: sisa.every((k) => k.tipe === "POTONGAN") ? "POTONGAN" : "PENDAPATAN",
        jumlah: sisa.reduce((s, k) => s + (Number(k.jumlah) || 0), 0),
      });
    }
    return hasil;
  }, [komposisi, t, bahasa]);

  const adaTren = dataTren.some((d) => d.bersih > 0 || d.potongan > 0);
  const adaKomposisi = dataKomposisi.length > 0;
  const tinggiTren = rapat ? 190 : 230;
  const tinggiKomposisi = Math.max(rapat ? 190 : 210, dataKomposisi.length * (rapat ? 26 : 30) + 40);

  const rataLembur =
    periodeAktif.jumlahKaryawan > 0
      ? periodeAktif.jamLembur / periodeAktif.jumlahKaryawan
      : 0;

  return (
    <div className={`lp-pay-ringkasan ${rapat ? "is-rapat" : ""}`}>
      {tanpaKpi ? null : (
      <div className="lp-pay-kpi-grid">
        <KartuAngka
          ikon={<Wallet />}
          label={t("keuangan.ring.totalGajiBersih")}
          nilai={formatRupiah(periodeAktif.totalTHP)}
          catatan={`${periodeAktif.label} · ${periodeAktif.statusLabel}`}
          aksen={WARNA_BERSIH}
        />
        <KartuAngka
          ikon={<Coins />}
          label={t("keuangan.totalPendapatan")}
          nilai={formatRupiah(periodeAktif.totalPendapatan)}
          catatan={t("keuangan.ring.gajiKotor")}
          aksen="#8A5A00"
        />
        <KartuAngka
          ikon={<Users />}
          label={t("keuangan.ring.karyawanDigaji")}
          nilai={String(periodeAktif.jumlahKaryawan)}
          catatan={t("keuangan.ring.padaPeriodeAktif")}
          aksen="#1F4E79"
        />
        <KartuAngka
          ikon={<Clock />}
          label={t("keuangan.ring.rataLembur")}
          nilai={t("keuangan.pv2.nJam", { n: rataLembur.toFixed(1).replace(".", ",") })}
          catatan={t("keuangan.ring.totalJamTerbobot", { n: periodeAktif.jamLembur.toFixed(1).replace(".", ",") })}
          aksen="#1F7A5A"
        />
        <KartuAngka
          ikon={<TrendingUp />}
          label={t("keuangan.totalPotongan")}
          nilai={formatRupiah(periodeAktif.totalPotongan)}
          catatan={
            periodeAktif.totalPendapatan > 0
              ? t("keuangan.ring.persenDariPendapatan", { n: Math.round((periodeAktif.totalPotongan / periodeAktif.totalPendapatan) * 100) })
              : t("keuangan.ring.belumAdaPendapatan")
          }
          aksen={WARNA_POTONGAN}
        />
      </div>
      )}

      <div className="lp-pay-chart-grid">
        <section className="lp-pay-chart-card" aria-label={t("keuangan.ring.trenAria")}>
          <header className="lp-pay-chart-head">
            <div>
              <h3>{t("keuangan.ring.trenJudul")}</h3>
              <p>
                {t("keuangan.ring.tinggiBalok")}{" "}
                {rapat ? t("keuangan.ring.enamTerakhir") : t("keuangan.ring.maks12")}{t("keuangan.ring.tabelMemuat")}
              </p>
            </div>
            <button
              type="button"
              className="lp-pay-chart-toggle"
              aria-pressed={tabelTren}
              onClick={() => setTabelTren((v) => !v)}
            >
              {tabelTren ? t("keuangan.ring.lihatGrafik") : t("keuangan.ring.lihatTabel")}
            </button>
          </header>

          <ul className="lp-pay-legend">
            <li>
              <span style={{ background: WARNA_BERSIH }} aria-hidden="true" />
              {t("keuangan.ring.gajiBersihThp")}
            </li>
            <li>
              <span style={{ background: WARNA_POTONGAN }} aria-hidden="true" />
              {t("keuangan.potongan")}
            </li>
          </ul>

          {!adaTren ? (
            <p className="lp-pay-chart-empty">
              {t("keuangan.ring.trenKosong")}
            </p>
          ) : tabelTren ? (
            <div className="lp-pay-table-wrap">
              <table className="lp-pay-table">
                <thead>
                  <tr>
                    <th scope="col">{t("keuangan.periode")}</th>
                    <th scope="col">{t("keuangan.karyawan")}</th>
                    <th scope="col">{t("keuangan.pendapatan")}</th>
                    <th scope="col">{t("keuangan.potongan")}</th>
                    <th scope="col">{t("keuangan.ring.gajiBersih")}</th>
                  </tr>
                </thead>
                <tbody>
                  {dataTrenPenuh.map((d) => (
                    <tr key={d.id}>
                      <th scope="row">{d.label}</th>
                      <td>{d.jumlah_karyawan}</td>
                      <td>{formatRupiah(d.total_pendapatan)}</td>
                      <td>{formatRupiah(d.total_potongan)}</td>
                      <td>{formatRupiah(d.total_thp)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ height: tinggiTren }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dataTren} margin={{ top: 8, right: 8, left: 4, bottom: 0 }} barCategoryGap="28%">
                  <CartesianGrid stroke={WARNA_GRID} vertical={false} />
                  <XAxis
                    dataKey="label"
                    stroke={WARNA_TEKS_LEMBUT}
                    fontSize={rapat ? 10 : 11}
                    tickLine={false}
                    axisLine={false}
                    interval={rapat ? 0 : "preserveStartEnd"}
                  />
                  <YAxis
                    stroke={WARNA_TEKS_LEMBUT}
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    width={rapat ? 46 : 68}
                    tickFormatter={(v) => singkatRupiah(Number(v))}
                  />
                  <Tooltip
                    content={<Petunjuk />}
                    cursor={{ fill: "rgba(181,40,42,.06)" }}
                    wrapperStyle={{ pointerEvents: "none", outline: "none" }}
                  />
                  {/* stroke putih 2px = celah permukaan antar segmen tumpukan */}
                  <Bar
                    dataKey="bersih"
                    name={t("keuangan.ring.gajiBersihThp")}
                    stackId="gaji"
                    fill={WARNA_BERSIH}
                    stroke="#ffffff"
                    strokeWidth={2}
                  />
                  <Bar
                    dataKey="potongan"
                    name={t("keuangan.potongan")}
                    stackId="gaji"
                    fill={WARNA_POTONGAN}
                    stroke="#ffffff"
                    strokeWidth={2}
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="lp-pay-chart-card" aria-label={t("keuangan.ring.komposisiAria")}>
          <header className="lp-pay-chart-head">
            <div>
              <h3>{t("keuangan.ring.komposisiJudul", { periode: periodeAktif.label })}</h3>
              <p>{t("keuangan.ring.komposisiSub")}</p>
            </div>
          </header>

          <ul className="lp-pay-legend">
            <li>
              <span style={{ background: WARNA_BERSIH }} aria-hidden="true" />
              {t("keuangan.pendapatan")}
            </li>
            <li>
              <span style={{ background: WARNA_POTONGAN }} aria-hidden="true" />
              {t("keuangan.potongan")}
            </li>
          </ul>

          {!adaKomposisi ? (
            <p className="lp-pay-chart-empty">
              {t("keuangan.ring.komposisiKosong")}
            </p>
          ) : (
            <div style={{ height: tinggiKomposisi }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={dataKomposisi}
                  layout="vertical"
                  margin={{ top: 4, right: rapat ? 56 : 86, left: 4, bottom: 0 }}
                  barCategoryGap="26%"
                >
                  <CartesianGrid stroke={WARNA_GRID} horizontal={false} />
                  <XAxis
                    type="number"
                    stroke={WARNA_TEKS_LEMBUT}
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => singkatRupiah(Number(v))}
                  />
                  <YAxis
                    type="category"
                    dataKey="nama"
                    stroke={WARNA_TEKS_LEMBUT}
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    width={rapat ? 104 : 136}
                  />
                  <Tooltip
                    formatter={(v: any, _n: any, item: any) => [
                      formatRupiah(Number(v) || 0),
                      item?.payload?.tipe === "POTONGAN" ? t("keuangan.potongan") : t("keuangan.pendapatan"),
                    ]}
                    cursor={{ fill: "rgba(181,40,42,.06)" }}
                    wrapperStyle={{ pointerEvents: "none", outline: "none" }}
                    contentStyle={{
                      border: "1px solid #EFDCDC",
                      borderRadius: 10,
                      background: "#fff",
                      fontSize: 12,
                      boxShadow: "0 4px 14px rgba(20,35,75,.1)",
                    }}
                  />
                  <Bar dataKey="jumlah" radius={[0, 4, 4, 0]} stroke="#ffffff" strokeWidth={2}>
                    {dataKomposisi.map((d) => (
                      <Cell
                        key={d.nama}
                        fill={d.tipe === "POTONGAN" ? WARNA_POTONGAN : WARNA_BERSIH}
                      />
                    ))}
                    <LabelList
                      dataKey="jumlah"
                      position="right"
                      fontSize={11}
                      fill={WARNA_TEKS_LEMBUT}
                      formatter={(v: any) => singkatRupiah(Number(v))}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
