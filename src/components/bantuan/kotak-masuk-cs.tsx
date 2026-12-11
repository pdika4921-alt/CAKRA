/**
 * Kotak masuk CS untuk admin/Danru (izin cs.view_all / cs.manage).
 *
 * Sebelumnya balasan petugas hanya bisa dikirim lewat bot Telegram; kalau bot
 * belum dihubungkan, percakapan dari aplikasi terasa satu arah. Komponen ini
 * menjadi jalur balasan KEDUA: baca tiket, balas, dan tutup langsung dari
 * dashboard/APK. Pesan disiarkan lewat WebSocket sehingga layar Bantuan
 * pengguna langsung menampilkan balasan.
 */
import React, { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCheck, Headset, Send, User } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";
import { useWs } from "@/lib/ws-context";
import { formatTimestampTz } from "@/lib/format";

interface TiketCs {
  id: number;
  ticket_no: string;
  user_name: string;
  user_role: string;
  site_name: string | null;
  category: string;
  kategoriLabel: string;
  priority: string;
  status: string;
  claimed_by_name: string | null;
  created_at: string;
}

interface PesanCs {
  id: number;
  sender_type: "pengguna" | "ai" | "cs" | "sistem";
  sender_name: string;
  body: string;
  attachment_url: string | null;
  created_at: string;
}

interface DetailTiket {
  tiket: TiketCs;
  pesan: PesanCs[];
}

const STATUS_LABEL: Record<string, string> = {
  ai: "Dijawab AI",
  antrean: "Menunggu CS",
  ditangani: "Ditangani",
  selesai: "Selesai",
  ditutup: "Ditutup",
};

const PRIORITAS_LABEL: Record<string, string> = {
  rendah: "Prioritas rendah",
  normal: "Prioritas normal",
  tinggi: "Prioritas tinggi",
};

const FILTER: Array<{ id: string; label: string }> = [
  { id: "antrean", label: "Antrean" },
  { id: "ditangani", label: "Ditangani" },
  { id: "selesai", label: "Selesai" },
];

export default function KotakMasukCs() {
  const { selectedCompanyId, timezone } = useAuth();
  const { lastEvent } = useWs();
  const qc = useQueryClient();
  const [filter, setFilter] = useState("antrean");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [balasan, setBalasan] = useState("");
  const [galat, setGalat] = useState<string | null>(null);

  const scope = selectedCompanyId ? `?companyId=${selectedCompanyId}` : "";

  const daftar = useQuery({
    queryKey: ["cs-tiket", selectedCompanyId, filter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (filter) params.set("status", filter);
      const q = params.toString();
      return apiFetch<{ tickets: TiketCs[] }>(`/api/cs/tiket${q ? `?${q}` : ""}`);
    },
    // WebSocket menangani kasus cepat; ini jaring pengaman bila koneksi putus.
    refetchInterval: 15_000,
  });

  const detail = useQuery({
    queryKey: ["cs-tiket-detail", selectedId, selectedCompanyId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiFetch<DetailTiket>(`/api/cs/tiket/${selectedId}${scope}`),
    refetchInterval: 15_000,
  });

  useEffect(() => {
    if (!lastEvent?.event?.startsWith("cs:")) return;
    void qc.invalidateQueries({ queryKey: ["cs-tiket"] });
    void qc.invalidateQueries({ queryKey: ["cs-tiket-detail"] });
  }, [lastEvent, qc]);

  // Bila tiket yang dibuka pindah filter (mis. sudah selesai), daftar tetap
  // menampilkan tiket itu sampai petugas menutupnya sendiri.
  const tiketAktif = detail.data?.tiket;

  const balas = useMutation({
    mutationFn: (pesan: string) =>
      apiFetch(`/api/cs/tiket/${selectedId}/balas${scope}`, {
        method: "POST",
        body: JSON.stringify({ pesan }),
      }),
    onSuccess: () => {
      setGalat(null);
      setBalasan("");
      void qc.invalidateQueries({ queryKey: ["cs-tiket-detail"] });
      void qc.invalidateQueries({ queryKey: ["cs-tiket"] });
    },
    onError: (e: unknown) =>
      setGalat(e instanceof Error ? e.message : "Balasan gagal dikirim."),
  });

  const selesai = useMutation({
    mutationFn: () =>
      apiFetch(`/api/cs/tiket/${selectedId}/selesai${scope}`, {
        method: "POST",
        body: JSON.stringify({}),
      }),
    onSuccess: () => {
      setGalat(null);
      void qc.invalidateQueries({ queryKey: ["cs-tiket-detail"] });
      void qc.invalidateQueries({ queryKey: ["cs-tiket"] });
    },
    onError: (e: unknown) =>
      setGalat(e instanceof Error ? e.message : "Tiket gagal ditutup."),
  });

  const tikets = useMemo(() => daftar.data?.tickets ?? [], [daftar.data]);

  return (
    <div className={`lp-cs-inbox ${selectedId ? "is-open" : ""}`}>
      <aside className="lp-cs-inbox-list">
        <div className="lp-cs-inbox-tabs" role="tablist" aria-label="Status tiket CS">
          {FILTER.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              className={`lp-cs-inbox-tab ${filter === f.id ? "is-active" : ""}`}
              onClick={() => {
                setFilter(f.id);
                setGalat(null);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        {daftar.isLoading ? (
          <p className="lp-bantuan-kosong">Memuat tiket...</p>
        ) : null}
        {daftar.error ? (
          <p className="lp-bantuan-galat" role="alert">
            {daftar.error instanceof Error ? daftar.error.message : "Tiket gagal dimuat."}
          </p>
        ) : null}

        <ul className="lp-cs-inbox-items">
          {tikets.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                className={`lp-cs-inbox-item ${selectedId === t.id ? "is-active" : ""}`}
                onClick={() => {
                  setSelectedId(t.id);
                  setBalasan("");
                  setGalat(null);
                }}
              >
                <span className="lp-cs-inbox-item-top">
                  <span className="lp-cs-inbox-name">{t.user_name}</span>
                  <span className={`lp-cs-inbox-status is-${t.status}`}>
                    {STATUS_LABEL[t.status] ?? t.status}
                  </span>
                </span>
                <span className="lp-cs-inbox-item-sub">
                  {t.ticket_no} · {t.kategoriLabel}
                  {t.priority === "tinggi" ? " · Mendesak" : ""}
                </span>
                <span className="lp-cs-inbox-item-sub">
                  {t.site_name || "Tanpa lokasi"} · {formatTimestampTz(t.created_at, timezone)}
                </span>
              </button>
            </li>
          ))}
          {!daftar.isLoading && !tikets.length ? (
            <li className="lp-bantuan-kosong">Tidak ada tiket pada filter ini.</li>
          ) : null}
        </ul>
      </aside>

      <section className="lp-cs-inbox-thread" aria-label="Percakapan tiket">
        {!selectedId ? (
          <div className="lp-cs-inbox-placeholder">
            <Headset aria-hidden="true" />
            <p>Pilih tiket di daftar untuk membaca dan membalas.</p>
          </div>
        ) : detail.isLoading ? (
          <p className="lp-bantuan-kosong">Memuat percakapan...</p>
        ) : detail.error ? (
          <p className="lp-bantuan-galat" role="alert">
            {detail.error instanceof Error ? detail.error.message : "Percakapan gagal dimuat."}
          </p>
        ) : tiketAktif ? (
          <>
            <header className="lp-cs-inbox-thread-head">
              <button
                type="button"
                className="lp-bantuan-kembali lp-cs-inbox-back"
                aria-label="Kembali ke daftar tiket"
                onClick={() => setSelectedId(null)}
              >
                <ArrowLeft aria-hidden="true" />
              </button>
              <div className="lp-cs-inbox-thread-title">
                <strong>{tiketAktif.user_name}</strong>
                <span>
                  {tiketAktif.ticket_no} · {STATUS_LABEL[tiketAktif.status] ?? tiketAktif.status}
                  {" · "}
                  {PRIORITAS_LABEL[tiketAktif.priority] ?? tiketAktif.priority}
                </span>
                <span>
                  {tiketAktif.site_name || "Tanpa lokasi"}
                  {tiketAktif.claimed_by_name
                    ? ` · Ditangani ${tiketAktif.claimed_by_name}`
                    : ""}
                </span>
              </div>
              {tiketAktif.status !== "selesai" && tiketAktif.status !== "ditutup" ? (
                <button
                  type="button"
                  className="lp-cs-inbox-done"
                  disabled={selesai.isPending}
                  onClick={() => {
                    if (window.confirm("Tutup tiket ini sebagai selesai?")) selesai.mutate();
                  }}
                >
                  {selesai.isPending ? "Menutup..." : "Tandai selesai"}
                </button>
              ) : (
                <span className="lp-cs-inbox-closed">
                  <CheckCheck aria-hidden="true" /> Selesai
                </span>
              )}
            </header>

            <div className="lp-bantuan-pesan lp-cs-inbox-pesan" role="log">
              {(detail.data?.pesan ?? []).map((p) => (
                <div
                  key={p.id}
                  className={`lp-cs-inbox-bubble ${
                    p.sender_type === "cs"
                      ? "is-mine"
                      : p.sender_type === "sistem"
                        ? "is-sistem"
                        : ""
                  }`}
                >
                  <span className="lp-bantuan-asal">
                    {p.sender_type === "cs" ? (
                      <Headset aria-hidden="true" />
                    ) : p.sender_type === "pengguna" ? (
                      <User aria-hidden="true" />
                    ) : null}
                    {p.sender_name} · {formatTimestampTz(p.created_at, timezone)}
                  </span>
                  <p>{p.body}</p>
                  {p.attachment_url ? (
                    <a href={mediaUrl(p.attachment_url)} target="_blank" rel="noreferrer">
                      <img src={mediaUrl(p.attachment_url)} alt="Lampiran foto" loading="lazy" />
                    </a>
                  ) : null}
                </div>
              ))}
            </div>

            {galat ? (
              <p className="lp-bantuan-galat" role="alert">
                {galat}
              </p>
            ) : null}

            {tiketAktif.status !== "selesai" && tiketAktif.status !== "ditutup" ? (
              <form
                className="lp-cs-inbox-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const isi = balasan.trim();
                  if (isi && !balas.isPending) balas.mutate(isi);
                }}
              >
                <input
                  className="lp-cs-inbox-input"
                  placeholder="Tulis balasan sebagai petugas CS..."
                  maxLength={2000}
                  value={balasan}
                  onChange={(e) => setBalasan(e.target.value)}
                />
                <button
                  type="submit"
                  className="lp-cs-inbox-send"
                  disabled={!balasan.trim() || balas.isPending}
                  aria-label="Kirim balasan"
                >
                  <Send aria-hidden="true" />
                </button>
              </form>
            ) : null}
          </>
        ) : null}
      </section>
    </div>
  );
}
