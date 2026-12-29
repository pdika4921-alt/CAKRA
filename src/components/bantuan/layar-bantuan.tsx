/**
 * Modul 7.2 — Layar "Bantuan / Customer Service" untuk pengguna.
 *
 * Alur yang dilihat pengguna: mengetik pertanyaan, dijawab asisten AI, dan
 * bila perlu diteruskan ke petugas CS. Seluruh keputusan "kapan diteruskan"
 * diambil SERVER (/api/cs/pesan), bukan di sini — aplikasi hanya menampilkan
 * hasilnya. Begitu pula jam operasional dan label kategori: dihitung server
 * dengan waktu server, bukan jam HP.
 *
 * Layar ini juga menjadi tujuan tombol "Lihat Riwayat" di Telegram
 * (/dashboard/cs?tiket=12). Riwayat itu TETAP wajib login dan tetap diperiksa
 * di server: tanpa izin cs.view_all, tiket orang lain dibalas 403.
 */
import { CincinMuat } from "@/components/ui/progress-ring";
import { FITUR_KASBON } from "@/lib/fitur";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bot,
  Clock,
  Headset,
  ImagePlus,
  MessageCircle,
  Send,
  Star,
  User,
  X,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { apiFetch } from "@/lib/api";
import { kompresFoto, namaFotoJpg } from "@/lib/kompres-foto";
import { mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";
import { useWs } from "@/lib/ws-context";
import { localeAktif, useBahasa, type KunciTeks } from "@/lib/bahasa";

interface PesanCs {
  id: number;
  sender_type: "pengguna" | "ai" | "cs" | "sistem";
  sender_name: string;
  body: string;
  attachment_url: string | null;
  created_at: string;
}

interface Percakapan {
  aiAktif: boolean;
  namaAi: string;
  sapaan: string;
  jamOperasional: { mulai: string; selesai: string; zona: string; sedangBuka: boolean };
  pesanLuarJam: string | null;
  slaMenit: number;
  wajibRating: boolean;
  /** Saluran petugas CS yang dipakai PT ini (pengaturan cs.saluran). */
  saluran?: "whatsapp" | "telegram";
  /**
   * Tautan WhatsApp siap buka untuk tiket yang sudah di antrean.
   * Dibuat ulang oleh server tiap kali layar dibuka, jadi isi pesannya selalu
   * memakai ringkasan dan nomor CS terbaru.
   */
  waLink?: string | null;
  tiket: {
    id: number;
    nomor: string;
    status: string;
    kategori: string;
    kategoriLabel: string;
    prioritas: string;
    ditanganiOleh: string | null;
  } | null;
  pesan: PesanCs[];
  jamServer: string;
}

interface RiwayatTiket {
  tiket: {
    id: number;
    ticket_no: string;
    status: string;
    category: string;
    kategoriLabel: string;
    priority: string;
    user_name: string;
    site_name: string | null;
    claimed_by_name: string | null;
    created_at: string;
    resolved_at: string | null;
  };
  pesan: PesanCs[];
}

const LABEL_STATUS: Record<string, KunciTeks> = {
  ai: "bantuan.statusDijawabAsisten",
  antrean: "bantuan.statusMenungguPetugas",
  ditangani: "bantuan.statusSedangDitangani",
  selesai: "bantuan.statusSelesai",
  ditutup: "bantuan.statusDitutup",
};

const LABEL_PRIORITAS: Record<string, KunciTeks> = {
  rendah: "bantuan.prioritasRendah",
  normal: "bantuan.prioritasNormal",
  tinggi: "bantuan.prioritasTinggi",
};

/** Label status/prioritas diterjemahkan saat render; nilai asing ditampilkan apa adanya. */
function labelDari(peta: Record<string, KunciTeks>, nilai: string, t: (k: KunciTeks) => string): string {
  return peta[nilai] ? t(peta[nilai]) : nilai;
}

/** Batas unggah sama dengan batas server (multer 5 MB) agar pesan galatnya jujur. */
const MAKS_BYTE_FOTO = 5 * 1024 * 1024;
const JENIS_FOTO = ["image/jpeg", "image/png", "image/webp"];

function jamDari(iso: string): string {
  // Waktu dari server sudah UTC; ditampilkan dalam zona HP hanya untuk
  // keterbacaan jam-menit, bukan untuk perhitungan apa pun.
  const d = new Date(iso.includes("T") ? iso : `${iso.replace(" ", "T")}Z`);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(localeAktif(), { hour: "2-digit", minute: "2-digit" });
}

function AsalPesan({ p }: { p: PesanCs }) {
  return (
    <span className="lp-bantuan-asal">
      {p.sender_type === "pengguna" ? (
        <User aria-hidden="true" />
      ) : p.sender_type === "cs" ? (
        <Headset aria-hidden="true" />
      ) : p.sender_type === "ai" ? (
        <Bot aria-hidden="true" />
      ) : null}
      {p.sender_name} - {jamDari(p.created_at)}
    </span>
  );
}

function Gelembung({ p }: { p: PesanCs }) {
  const { t } = useBahasa();
  return (
    <div className={`lp-bantuan-gelembung is-${p.sender_type}`}>
      <AsalPesan p={p} />
      <p>{p.body}</p>
      {p.attachment_url ? (
        <a href={mediaUrl(p.attachment_url)} target="_blank" rel="noreferrer">
          <img src={mediaUrl(p.attachment_url)} alt={t("bantuan.lampiranFoto")} loading="lazy" />
        </a>
      ) : null}
    </div>
  );
}

/**
 * Tampilan "Lihat Riwayat" satu tiket (hanya baca).
 *
 * Dipisah dari percakapan aktif dengan sengaja: CS yang membuka tautan dari
 * Telegram sedang melihat tiket ORANG LAIN, jadi tidak boleh ada kotak kirim
 * pesan yang seolah-olah mewakili pengguna itu.
 */
function RiwayatSatuTiket({ id, tutup }: { id: number; tutup: () => void }) {
  const { data, isLoading, error } = useQuery<RiwayatTiket>({
    queryKey: ["cs-riwayat", id],
    queryFn: () => apiFetch<RiwayatTiket>(`/api/cs/tiket/${id}`),
    retry: false,
  });
  const { t } = useBahasa();

  return (
    <div className="lp-bantuan">
      <header className="lp-bantuan-kepala">
        <div className="lp-bantuan-judul">
          <button
            type="button"
            className="lp-bantuan-kembali"
            aria-label={t("bantuan.kembaliPercakapan")}
            onClick={tutup}
          >
            <ArrowLeft aria-hidden="true" />
          </button>
          <div>
            <h2>{t("bantuan.riwayatTiket")}</h2>
            <p>
              {data
                ? `${data.tiket.ticket_no} - ${labelDari(LABEL_STATUS, data.tiket.status, t)}`
                : t("bantuan.memuat")}
            </p>
          </div>
        </div>
      </header>

      {error ? (
        <p className="lp-bantuan-galat" role="alert">
          {error instanceof Error ? error.message : t("bantuan.riwayatGagal")}
        </p>
      ) : null}

      {data ? (
        <dl className="lp-bantuan-rincian">
          <div>
            <dt>{t("bantuan.pengguna")}</dt>
            <dd>{data.tiket.user_name}</dd>
          </div>
          <div>
            <dt>{t("bantuan.lokasi")}</dt>
            <dd>{data.tiket.site_name || t("bantuan.tidakDisebutkan")}</dd>
          </div>
          <div>
            <dt>{t("bantuan.kategori")}</dt>
            <dd>{data.tiket.kategoriLabel}</dd>
          </div>
          <div>
            <dt>{t("bantuan.prioritas")}</dt>
            <dd>{labelDari(LABEL_PRIORITAS, data.tiket.priority, t)}</dd>
          </div>
          <div>
            <dt>{t("bantuan.ditangani")}</dt>
            <dd>{data.tiket.claimed_by_name || t("bantuan.belumDiambil")}</dd>
          </div>
        </dl>
      ) : null}

      <div className="lp-bantuan-pesan" role="log">
        {isLoading ? <p className="lp-bantuan-kosong"><CincinMuat />{t("bantuan.memuatRiwayat")}</p> : null}
        {(data?.pesan ?? []).map((p) => (
          <Gelembung key={p.id} p={p} />
        ))}
      </div>
    </div>
  );
}

export default function LayarBantuan() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { lastEvent } = useWs();
  const { t } = useBahasa();
  const [teks, setTeks] = useState("");
  const [galat, setGalat] = useState<string | null>(null);
  const [foto, setFoto] = useState<File | null>(null);
  const [pratinjau, setPratinjau] = useState<string | null>(null);
  const [mengunggah, setMengunggah] = useState(false);
  /**
   * Pesan yang baru dikirim ditampilkan lebih dulu (optimistic). Tanpa ini,
   * pengguna melihat pesannya "hilang" selama perjalanan ke server dan sempat
   * mengira chat tidak berfungsi.
   */
  const [pesanTertunda, setPesanTertunda] = useState<PesanCs[]>([]);
  /**
   * Tautan WhatsApp hasil balasan server yang paling baru.
   *
   * Dipakai supaya tombol WhatsApp muncul seketika setelah tiket diteruskan;
   * sesudah percakapan dibaca ulang, nilai dari server (data.waLink) yang
   * dipakai karena ringkasan tiketnya sudah paling baru.
   */
  const [waLink, setWaLink] = useState<string | null>(null);
  const idTertundaRef = useRef(0);
  const ujungRef = useRef<HTMLDivElement | null>(null);
  const berkasRef = useRef<HTMLInputElement | null>(null);
  const [params, setParams] = useSearchParams();

  // Tombol "Lihat Riwayat" di Telegram memakai ?tiket=<id>.
  const idRiwayat = useMemo(() => {
    const mentah = params.get("tiket");
    const n = Number(mentah);
    return mentah && Number.isInteger(n) && n > 0 ? n : null;
  }, [params]);

  const { data, isLoading } = useQuery<Percakapan>({
    queryKey: ["cs-percakapan"],
    queryFn: () => apiFetch<Percakapan>("/api/cs/percakapan"),
    // Disegarkan berkala agar balasan CS dari Telegram muncul tanpa perlu
    // menutup layar. WebSocket menangani kasus cepat; ini jaring pengamannya.
    refetchInterval: 15_000,
    enabled: idRiwayat === null,
  });

  /**
   * Balasan petugas CS (dari aplikasi maupun Telegram) tiba lewat WebSocket.
   * Tanpa langganan ini layar hanya menyegarkan tiap 15 detik sehingga
   * percakapan terasa satu arah.
   */
  useEffect(() => {
    if (!lastEvent?.event?.startsWith("cs:")) return;
    void qc.invalidateQueries({ queryKey: ["cs-percakapan"] });
  }, [lastEvent, qc]);

  useEffect(() => {
    ujungRef.current?.scrollIntoView({ block: "end" });
  }, [data?.pesan.length, pesanTertunda.length]);

  // URL pratinjau dari createObjectURL harus dibebaskan, kalau tidak
  // memorinya tertahan selama layar terbuka.
  useEffect(() => {
    if (!foto) {
      setPratinjau(null);
      return;
    }
    const url = URL.createObjectURL(foto);
    setPratinjau(url);
    return () => URL.revokeObjectURL(url);
  }, [foto]);

  function bersihkanFoto() {
    setFoto(null);
    if (berkasRef.current) berkasRef.current.value = "";
  }

  function pilihFoto(berkas: File | null) {
    if (!berkas) return bersihkanFoto();
    if (!JENIS_FOTO.includes(berkas.type)) {
      setGalat(t("bantuan.fotoFormat"));
      bersihkanFoto();
      return;
    }
    if (berkas.size > MAKS_BYTE_FOTO) {
      setGalat(t("bantuan.fotoBesar"));
      bersihkanFoto();
      return;
    }
    setGalat(null);
    setFoto(berkas);
  }

  const kirim = useMutation({
    mutationFn: async ({ isi }: { isi: string; idSementara: number }) => {
      /**
       * Foto diunggah lebih dulu lewat /api/uploads, lalu path hasilnya yang
       * dikirim. Server memeriksa ulang path itu (lampiranSah) dan hanya
       * menerima berkas yang benar-benar ada di folder unggahan — jadi alamat
       * luar atau path keluar folder tidak bisa diselipkan dari aplikasi.
       */
      let lampiranUrl: string | null = null;
      if (foto) {
        setMengunggah(true);
        try {
          const form = new FormData();
          form.append("photos", await kompresFoto(foto), namaFotoJpg(foto, "lampiran.jpg"));
          const up = await apiFetch<{ urls: string[] }>("/api/uploads", {
            method: "POST",
            body: form,
          });
          lampiranUrl = up.urls?.[0] ?? null;
          if (!lampiranUrl) throw new Error(t("bantuan.fotoGagalUnggah"));
        } finally {
          setMengunggah(false);
        }
      }
      return apiFetch<{ balasan: string | null; diteruskan?: boolean; waLink?: string | null }>("/api/cs/pesan", {
        method: "POST",
        body: JSON.stringify({ pesan: isi, lampiranUrl }),
      });
    },
    onMutate: ({ isi, idSementara }) => {
      const sementara: PesanCs = {
        id: idSementara,
        sender_type: "pengguna",
        sender_name: user?.full_name ?? t("bantuan.saya"),
        body: isi,
        attachment_url: pratinjau,
        created_at: new Date().toISOString(),
      };
      setPesanTertunda((prev) => [...prev, sementara]);
    },
    onSuccess: (hasil, { idSementara }) => {
      setGalat(null);
      if (hasil?.waLink) setWaLink(hasil.waLink);
      setTeks("");
      bersihkanFoto();
      setPesanTertunda((prev) => prev.filter((p) => p.id !== idSementara));
      void qc.invalidateQueries({ queryKey: ["cs-percakapan"] });
    },
    onError: (e: unknown, { idSementara }) => {
      setPesanTertunda((prev) => prev.filter((p) => p.id !== idSementara));
      setGalat(e instanceof Error ? e.message : t("bantuan.pesanGagal"));
    },
  });

  const teruskan = useMutation({
    mutationFn: () =>
      apiFetch<{ waLink?: string | null }>("/api/cs/teruskan", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    onSuccess: (hasil) => {
      setGalat(null);
      // Disimpan di state supaya tombol WhatsApp langsung muncul tanpa
      // menunggu pembacaan ulang percakapan.
      if (hasil?.waLink) setWaLink(hasil.waLink);
      void qc.invalidateQueries({ queryKey: ["cs-percakapan"] });
    },
    onError: (e: unknown) =>
      setGalat(e instanceof Error ? e.message : t("bantuan.gagalHubungkan")),
  });

  const beriRating = useMutation({
    mutationFn: (nilai: number) =>
      apiFetch(`/api/cs/tiket/${data?.tiket?.id}/rating`, {
        method: "POST",
        body: JSON.stringify({ rating: nilai }),
      }),
    onSuccess: () => {
      setGalat(null);
      void qc.invalidateQueries({ queryKey: ["cs-percakapan"] });
    },
    onError: (e: unknown) =>
      setGalat(e instanceof Error ? e.message : t("bantuan.gagalRating")),
  });

  if (idRiwayat !== null) {
    return (
      <RiwayatSatuTiket
        id={idRiwayat}
        tutup={() => {
          const sisa = new URLSearchParams(params);
          sisa.delete("tiket");
          setParams(sisa, { replace: true });
        }}
      />
    );
  }

  /**
   * Satu jalur kirim untuk form dan tombol pertanyaan cepat, supaya keduanya
   * memakai pembatas yang sama dan tidak bisa mengirim ganda.
   */
  function kirimTeks(isiMentah: string) {
    const isi = isiMentah.trim();
    if (!isi || kirim.isPending || mengunggah) return;
    idTertundaRef.current -= 1;
    kirim.mutate({ isi, idSementara: idTertundaRef.current });
  }

  const status = data?.tiket?.status;
  const bisaTeruskan = status === "ai" || (!data?.tiket && !data?.aiAktif);
  // Tautan dari server lebih dipercaya daripada sisa state lama: nomor CS
  // bisa diganti admin, dan ringkasan tiket bisa berubah.
  const tautanWa = data?.waLink ?? waLink;
  const lewatWa = (data?.saluran ?? "whatsapp") === "whatsapp";
  const perluRating =
    data?.wajibRating && (status === "selesai" || status === "ditutup") && data?.tiket;
  const sedangKirim = kirim.isPending || mengunggah;

  return (
    <div className="lp-bantuan">
      <header className="lp-bantuan-kepala">
        <div className="lp-bantuan-judul">
          <Headset aria-hidden="true" />
          <div>
            <h2>{t("bantuan.judul")}</h2>
            <p>
              {data?.tiket
                ? t("bantuan.tiketStatus", { nomor: data.tiket.nomor, status: labelDari(LABEL_STATUS, data.tiket.status, t) })
                : data?.aiAktif
                  ? t("bantuan.dijawabOleh", { nama: data?.namaAi ?? t("bantuan.asisten") })
                  : t("bantuan.terhubungCs")}
            </p>
            {data?.tiket ? (
              <p className="lp-bantuan-kategori">
                {data.tiket.kategoriLabel}
                {" · "}
                {labelDari(LABEL_PRIORITAS, data.tiket.prioritas, t)}
              </p>
            ) : null}
          </div>
        </div>
        <p className="lp-bantuan-jam">
          <Clock aria-hidden="true" />
          {data
            ? data.jamOperasional.sedangBuka
              ? t("bantuan.csBuka", { mulai: data.jamOperasional.mulai, selesai: data.jamOperasional.selesai })
              : t("bantuan.luarJamCs", { mulai: data.jamOperasional.mulai, selesai: data.jamOperasional.selesai })
            : t("bantuan.memuat")}
        </p>
      </header>

      {data?.pesanLuarJam ? <p className="lp-bantuan-catatan">{data.pesanLuarJam}</p> : null}
      {status === "antrean" ? (
        <p className="lp-bantuan-catatan">
          {lewatWa
            ? t("bantuan.antreanWa")
            : t("bantuan.antreanSla", { menit: data?.slaMenit ?? "" })}
        </p>
      ) : null}
      {status === "ditangani" && data?.tiket?.ditanganiOleh ? (
        <p className="lp-bantuan-catatan is-ok">
          {t("bantuan.terhubungDengan", { nama: data.tiket.ditanganiOleh })}
        </p>
      ) : null}

      <div className="lp-bantuan-pesan" role="log" aria-live="polite">
        {isLoading ? <p className="lp-bantuan-kosong"><CincinMuat />{t("bantuan.memuatPercakapan")}</p> : null}
        {!isLoading && !data?.pesan.length ? (
          <div className="lp-bantuan-gelembung is-ai">
            <span className="lp-bantuan-asal">
              <Bot aria-hidden="true" /> {data?.namaAi ?? t("bantuan.asistenKapital")}
            </span>
            <p>{data?.sapaan ?? t("bantuan.sapaanBawaan")}</p>
            <div className="lp-bantuan-cepat">
              <p>{t("bantuan.tanyakanCara")}</p>
              <div className="lp-bantuan-cepat-daftar">
                {[
                  t("bantuan.contohAbsen"),
                  t("bantuan.contohPatroli"),
                  t("bantuan.contohSos"),
                  ...(FITUR_KASBON ? [t("bantuan.contohKasbon")] : []),
                ].map((contoh) => (
                  <button
                    key={contoh}
                    type="button"
                    disabled={sedangKirim}
                    onClick={() => kirimTeks(contoh)}
                  >
                    {contoh}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
        {(data?.pesan ?? []).map((p) => (
          <Gelembung key={p.id} p={p} />
        ))}
        {pesanTertunda.map((p) => (
          <div key={p.id} className="lp-bantuan-tertunda" aria-live="polite">
            <Gelembung p={p} />
            <span className="lp-bantuan-status-kirim">{t("bantuan.mengirim")}</span>
          </div>
        ))}
        <div ref={ujungRef} />
      </div>

      {galat ? (
        <p className="lp-bantuan-galat" role="alert">
          {galat}
        </p>
      ) : null}

      <div className="lp-bantuan-aksi">
        {/*
          Dibuka sebagai tautan biasa, bukan window.open: di APK, Capacitor
          melepas tautan ke aplikasi WhatsApp lewat Intent, dan di browser
          wa.me membukakan WhatsApp Web. Nomor tiket serta ringkasan keluhan
          sudah ikut tertulis di pesan pembukanya.
        */}
        {tautanWa ? (
          <a className="lp-bantuan-wa" href={tautanWa} target="_blank" rel="noreferrer">
            <MessageCircle aria-hidden="true" />
            {t("bantuan.lanjutWa")}
          </a>
        ) : null}
  
        {bisaTeruskan ? (
          <button
            type="button"
            className="lp-bantuan-kecs"
            disabled={teruskan.isPending}
            onClick={() => teruskan.mutate()}
          >
            <Headset aria-hidden="true" />
            {teruskan.isPending
              ? t("bantuan.menghubungkan")
              : lewatWa
                ? t("bantuan.hubungkanWa")
                : t("bantuan.hubungkan")}
          </button>
        ) : null}
      </div>

      {perluRating ? (
        <div className="lp-bantuan-rating">
          <p>{t("bantuan.ratingTanya")}</p>
          <div className="lp-bantuan-bintang">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={t("bantuan.beriBintang", { n })}
                disabled={beriRating.isPending}
                onClick={() => beriRating.mutate(n)}
              >
                <Star aria-hidden="true" />
                <span>{n}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <form
          className="lp-bantuan-kirim"
          onSubmit={(e) => {
            e.preventDefault();
            kirimTeks(teks);
          }}
        >
          {pratinjau ? (
            <div className="lp-bantuan-pratinjau">
              <img src={pratinjau} alt={t("bantuan.pratinjauFoto")} />
              <button type="button" aria-label={t("bantuan.hapusFoto")} onClick={bersihkanFoto}>
                <X aria-hidden="true" />
              </button>
              <span>{foto?.name}</span>
            </div>
          ) : null}
          <div className="lp-bantuan-baris-kirim">
            <label className="sr-only" htmlFor="lp-bantuan-input">
              {t("bantuan.tulisPertanyaan")}
            </label>
            <input
              ref={berkasRef}
              id="lp-bantuan-foto"
              className="sr-only"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => pilihFoto(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              className="lp-bantuan-lampir"
              aria-label={t("bantuan.lampirkanFoto")}
              disabled={sedangKirim}
              onClick={() => berkasRef.current?.click()}
            >
              <ImagePlus aria-hidden="true" />
            </button>
            <input
              id="lp-bantuan-input"
              value={teks}
              maxLength={2000}
              placeholder={t("bantuan.tulisPertanyaanPh")}
              onChange={(e) => setTeks(e.target.value)}
            />
            <button
              type="submit"
              disabled={!teks.trim() || sedangKirim}
              aria-label={mengunggah ? t("bantuan.mengunggahFoto") : t("bantuan.kirimPesan")}
            >
              <Send aria-hidden="true" />
            </button>
          </div>
          {foto ? (
            <p className="lp-bantuan-petunjuk">
              {t("bantuan.petunjukFoto")}
            </p>
          ) : null}
        </form>
      )}
    </div>
  );
}
