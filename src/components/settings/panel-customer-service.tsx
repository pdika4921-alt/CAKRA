/**
 * Modul 7.1 & 7.6 — Panel admin Customer Service.
 *
 * Menampilkan: token bot (tersamar), daftar CS maksimal 3 dengan status
 * "Terhubung / Belum terhubung" beserta link hubung, basis pengetahuan (FAQ),
 * dan statistik tiket.
 *
 * Catatan penting: seluruh pembatasan di sini (maksimal 3 CS, hanya Super Admin
 * yang boleh mengisi token, isolasi per PT) ditegakkan di BACKEND. UI hanya
 * menyembunyikan tombol agar tidak membingungkan; menekan paksa lewat API tetap
 * ditolak server.
 */
import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpen,
  Bot,
  CheckCircle2,
  Copy,
  Link2,
  MessageCircle,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Unlink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { t as terjemah, useBahasa } from "@/lib/bahasa";

interface KunciAi {
  terpasang: boolean;
  topeng: string | null;
  diperbaruiPada: string | null;
  diperbaruiOleh: string | null;
  adaCadanganServer: boolean;
}

interface Agen {
  id: number;
  nama: string;
  usernameTelegram: string | null;
  telepon: string | null;
  prioritas: number;
  aktif: boolean;
  terhubung: boolean;
  statusHubung: string;
  terhubungPada: string | null;
  linkHubung: string | null;
}

interface ResponsAgen {
  maksCs: number;
  /** Saluran eskalasi yang aktif (pengaturan cs.saluran). */
  saluran: "whatsapp" | "telegram";
  /** Nomor WA CS apa adanya dari pengaturan. */
  waNomorAsli: string;
  /** Bentuk yang dipakai wa.me (62...); "" bila nomornya tidak sah. */
  waNomor: string;
  waLinkUji: string | null;
  tokenTersimpan: boolean;
  tokenTopeng: string;
  botUsername: string | null;
  botGalat: string | null;
  agents: Agen[];
  catatanTelegram: string;
}

interface ItemFaq {
  id: number;
  question: string;
  answer: string;
  is_active: number;
  use_count: number;
  source_ticket_id: number | null;
  updated_by_name: string | null;
}

interface Statistik {
  hari: number;
  total: number;
  perStatus: Array<{ status: string; jumlah: number }>;
  persenSelesaiAi: number;
  perCs: Array<{
    id: number;
    name: string;
    tiket_ditangani: number;
    rata_respon_menit: number | null;
    rata_selesai_menit: number | null;
    rata_rating: number | null;
  }>;
  topikTerbanyak: Array<{ category: string; kategoriLabel: string; jumlah: number }>;
  rataRating: number | null;
  jumlahRating: number;
  slaMenit: number;
}

const menit = (nilai: number | null | undefined) =>
  nilai == null ? "–" : terjemah("bantuan.panelMenit", { n: Math.round(nilai) });

export default function PanelCustomerService() {
  const { user } = useAuth();
  const { t } = useBahasa();
  const qc = useQueryClient();
  const superAdmin = user?.role === "super_admin";

  const [namaBaru, setNamaBaru] = useState("");
  const [usernameBaru, setUsernameBaru] = useState("");
  const [teleponBaru, setTeleponBaru] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [kunciAiInput, setKunciAiInput] = useState("");
  const [faqTanya, setFaqTanya] = useState("");
  const [faqJawab, setFaqJawab] = useState("");
  const [pesan, setPesan] = useState<string | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  const [linkTampil, setLinkTampil] = useState<Record<number, string>>({});

  const agenQuery = useQuery<ResponsAgen>({
    queryKey: ["cs-agents"],
    queryFn: () => apiFetch<ResponsAgen>("/api/cs/agents"),
  });
  const faqQuery = useQuery<{ items: ItemFaq[] }>({
    queryKey: ["cs-faq"],
    queryFn: () => apiFetch<{ items: ItemFaq[] }>("/api/cs/pengetahuan"),
  });
  const statQuery = useQuery<Statistik>({
    queryKey: ["cs-stat"],
    queryFn: () => apiFetch<Statistik>("/api/cs/statistik?hari=30"),
  });
  const kunciAiQuery = useQuery<KunciAi>({
    queryKey: ["cs-ai-kunci"],
    queryFn: () => apiFetch<KunciAi>("/api/cs/ai/kunci"),
  });

  const segarkan = () => {
    void qc.invalidateQueries({ queryKey: ["cs-agents"] });
    void qc.invalidateQueries({ queryKey: ["cs-faq"] });
    void qc.invalidateQueries({ queryKey: ["cs-stat"] });
    void qc.invalidateQueries({ queryKey: ["cs-ai-kunci"] });
  };
  const tanganiGalat = (e: unknown) =>
    setGalat(e instanceof Error ? e.message : t("bantuan.panelGalatUmum"));

  const tambahAgen = useMutation({
    mutationFn: () =>
      apiFetch("/api/cs/agents", {
        method: "POST",
        body: JSON.stringify({
          nama: namaBaru,
          usernameTelegram: usernameBaru,
          telepon: teleponBaru,
        }),
      }),
    onSuccess: () => {
      setNamaBaru("");
      setUsernameBaru("");
      setTeleponBaru("");
      setGalat(null);
      setPesan(t("bantuan.panelAgenDitambah"));
      segarkan();
    },
    onError: tanganiGalat,
  });

  const ubahAgen = useMutation({
    mutationFn: (v: { id: number; aktif?: boolean; prioritas?: number }) =>
      apiFetch(`/api/cs/agents/${v.id}`, { method: "PUT", body: JSON.stringify(v) }),
    onSuccess: () => {
      setGalat(null);
      segarkan();
    },
    onError: tanganiGalat,
  });

  const hapusAgen = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/cs/agents/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      setGalat(null);
      setPesan(t("bantuan.panelAgenDihapus"));
      segarkan();
    },
    onError: tanganiGalat,
  });

  const buatLink = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ linkHubung: string }>(`/api/cs/agents/${id}/link`, { method: "POST" }),
    onSuccess: (data, id) => {
      setGalat(null);
      setLinkTampil((prev) => ({ ...prev, [id]: data.linkHubung }));
      segarkan();
    },
    onError: tanganiGalat,
  });

  const putusLink = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/cs/agents/${id}/link`, { method: "DELETE" }),
    onSuccess: () => {
      setGalat(null);
      setPesan(t("bantuan.panelTelegramDiputus"));
      segarkan();
    },
    onError: tanganiGalat,
  });

  const simpanToken = useMutation({
    mutationFn: () =>
      apiFetch<{ botUsername: string }>("/api/cs/telegram/token", {
        method: "PUT",
        body: JSON.stringify({ token: tokenInput }),
      }),
    onSuccess: (data) => {
      setTokenInput("");
      setGalat(null);
      setPesan(t("bantuan.panelTokenTersimpan", { bot: data.botUsername }));
      segarkan();
    },
    onError: tanganiGalat,
  });

  const simpanKunciAi = useMutation({
    mutationFn: () =>
      apiFetch<{ topeng: string }>("/api/cs/ai/kunci", {
        method: "PUT",
        body: JSON.stringify({ kunci: kunciAiInput }),
      }),
    onSuccess: (hasil) => {
      setKunciAiInput("");
      setGalat(null);
      setPesan(t("bantuan.panelKunciTersimpan", { topeng: hasil.topeng }));
      segarkan();
    },
    onError: tanganiGalat,
  });

  const hapusKunciAi = useMutation({
    mutationFn: () => apiFetch("/api/cs/ai/kunci", { method: "DELETE" }),
    onSuccess: () => {
      setGalat(null);
      setPesan(t("bantuan.panelKunciDihapus"));
      segarkan();
    },
    onError: tanganiGalat,
  });

  const kirimTes = useMutation({
    mutationFn: () =>
      apiFetch<{ hasil: Array<{ nama: string; ok: boolean; galat?: string }> }>(
        "/api/cs/telegram/test",
        { method: "POST" },
      ),
    onSuccess: (data) => {
      setGalat(null);
      const berhasil = data.hasil.filter((h) => h.ok).length;
      const rinci = data.hasil
        .filter((h) => !h.ok)
        .map((h) => `${h.nama}: ${h.galat}`)
        .join("; ");
      setPesan(
        t("bantuan.panelTesTerkirim", { berhasil, total: data.hasil.length }) +
          (rinci ? t("bantuan.panelTesGagal", { rinci }) : ""),
      );
    },
    onError: tanganiGalat,
  });

  const tambahFaq = useMutation({
    mutationFn: () =>
      apiFetch("/api/cs/pengetahuan", {
        method: "POST",
        body: JSON.stringify({ pertanyaan: faqTanya, jawaban: faqJawab }),
      }),
    onSuccess: () => {
      setFaqTanya("");
      setFaqJawab("");
      setGalat(null);
      setPesan(t("bantuan.panelFaqDitambah"));
      segarkan();
    },
    onError: tanganiGalat,
  });

  const hapusFaq = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/cs/pengetahuan/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      setGalat(null);
      segarkan();
    },
    onError: tanganiGalat,
  });

  const data = agenQuery.data;
  /**
   * Saluran CS yang aktif. Bawaannya whatsapp supaya saat data panel belum
   * termuat, bagian Telegram tidak berkelip muncul lalu hilang.
   */
  const lewatWa = (data?.saluran ?? "whatsapp") === "whatsapp";
  const penuh = Boolean(data && data.agents.length >= data.maksCs);

  return (
    <div className="space-y-4">
      {galat ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-[#fde3e3] px-3 py-2 text-xs font-semibold text-[#a51414]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
          {galat}
        </p>
      ) : null}
      {pesan ? (
        <p className="flex items-start gap-2 rounded-xl bg-[#dcfce7] px-3 py-2 text-xs font-semibold text-[#15803d]">
          <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
          {pesan}
        </p>
      ) : null}

      {/* ---------------- Saluran petugas CS ---------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> {t("bantuan.panelSaluranJudul")}
          </CardTitle>
          <CardDescription>
            {t("bantuan.panelSaluranDeskAwal")} <code>cs.saluran</code>{t("bantuan.panelSaluranDeskAkhir")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{t("bantuan.panelSaluranAktif")}</span>
            {lewatWa ? (
              <StatusText tone="emerald">WhatsApp</StatusText>
            ) : (
              <StatusText tone="amber">{t("bantuan.panelBotTelegram")}</StatusText>
            )}
          </div>
          {lewatWa ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{t("bantuan.panelNomorCs")}</span>
                {data?.waNomor ? (
                  <>
                    <span>{data.waNomorAsli}</span>
                    <span className="text-[var(--pf-ink-soft)]">{t("bantuan.panelDipakai", { nomor: data.waNomor })}</span>
                  </>
                ) : (
                  <StatusText tone="red">
                    {t("bantuan.panelNomorBelum")}
                  </StatusText>
                )}
              </div>
              {data?.waLinkUji ? (
                <a
                  href={data.waLinkUji}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#15803d] underline"
                >
                  <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" /> {t("bantuan.panelTesWa")}
                </a>
              ) : null}
              <p className="rounded-xl bg-[var(--map-pink-tint)] px-3 py-2 leading-relaxed text-[var(--pf-ink-soft)]">
                {t("bantuan.panelCatatanWa")}
              </p>
            </>
          ) : null}
        </CardContent>
      </Card>

      {/* ---------------- Bot Telegram (hanya bila saluran = telegram) ---------------- */}
      {lewatWa ? (
        <Card>
          <CardContent className="space-y-2 py-4 text-xs text-[var(--pf-ink-soft)]">
            <p className="font-semibold text-[var(--pf-ink)]">{t("bantuan.panelBotNonaktif")}</p>
            <p className="leading-relaxed">
              {t("bantuan.panelBotNonaktifDeskAwal")}{" "}
              <code>cs.saluran</code> {t("bantuan.panelMenjadi")} <code>telegram</code>{" "}
              {t("bantuan.panelBotNonaktifDeskAkhir")}
            </p>
          </CardContent>
        </Card>
      ) : null}
      {lewatWa ? null : (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bot className="h-4 w-4" aria-hidden="true" /> {t("bantuan.panelBotTelegram")}
          </CardTitle>
          <CardDescription>
            {t("bantuan.panelTokenDesk")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{t("bantuan.panelStatus")}</span>
            {data?.tokenTersimpan ? (
              <StatusText tone="emerald">
                {t("bantuan.panelTersimpan", { topeng: data.tokenTopeng })}{data.botUsername ? ` · @${data.botUsername}` : ""}
              </StatusText>
            ) : (
              <StatusText tone="red">{t("bantuan.panelBelumDiisi")}</StatusText>
            )}
          </div>
          {data?.botGalat ? (
            <p className="text-[#a51414]">
              {t("bantuan.panelTokenDitolak", { galat: data.botGalat })}
            </p>
          ) : null}

          {superAdmin ? (
            <div className="space-y-2">
              <label className="block font-semibold" htmlFor="cs-token">
                {t("bantuan.panelTokenLabel")}
              </label>
              <Input
                id="cs-token"
                type="password"
                autoComplete="off"
                placeholder="123456789:AA..."
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={!tokenInput.trim() || simpanToken.isPending}
                  onClick={() => simpanToken.mutate()}
                >
                  {simpanToken.isPending ? t("bantuan.panelMemeriksa") : t("bantuan.panelSimpanVerifikasi")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!data?.tokenTersimpan || kirimTes.isPending}
                  onClick={() => kirimTes.mutate()}
                >
                  <Send className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  {kirimTes.isPending ? t("bantuan.mengirim") : t("bantuan.panelKirimTes")}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-[var(--pf-ink-soft)]">
              {t("bantuan.panelHanyaSuperToken")}
            </p>
          )}

          <p className="rounded-xl bg-[var(--map-pink-tint)] px-3 py-2 leading-relaxed text-[var(--pf-ink-soft)]">
            {data?.catatanTelegram}
          </p>
        </CardContent>
      </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{t("bantuan.panelKunciAi")}</CardTitle>
          <CardDescription className="text-xs">
            {t("bantuan.panelKunciAiDesk")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{t("bantuan.panelStatus")}</span>
            {kunciAiQuery.data?.terpasang ? (
              <StatusText tone="emerald">
                {t("bantuan.panelTersimpan", { topeng: kunciAiQuery.data.topeng ?? "" })}
                {kunciAiQuery.data.diperbaruiOleh ? t("bantuan.panelOleh", { nama: kunciAiQuery.data.diperbaruiOleh }) : ""}
              </StatusText>
            ) : kunciAiQuery.data?.adaCadanganServer ? (
              <StatusText tone="amber">{t("bantuan.panelKunciCadangan")}</StatusText>
            ) : (
              <StatusText tone="red">{t("bantuan.panelKunciBelum")}</StatusText>
            )}
          </div>

          {superAdmin ? (
            <div className="space-y-2">
              <label className="block font-semibold" htmlFor="cs-kunci-ai">
                {t("bantuan.panelKunciAnthropic")}
              </label>
              <Input
                id="cs-kunci-ai"
                type="password"
                autoComplete="off"
                placeholder="sk-ant-..."
                value={kunciAiInput}
                onChange={(e) => setKunciAiInput(e.target.value)}
              />
              <p className="text-[var(--pf-ink-soft)]">
                {t("bantuan.panelKunciAwalan")} <strong>sk-ant-</strong>.{" "}
                {t("bantuan.panelKunciLain")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={!kunciAiInput.trim() || simpanKunciAi.isPending}
                  onClick={() => simpanKunciAi.mutate()}
                >
                  {simpanKunciAi.isPending ? t("bantuan.panelMenyimpan") : t("bantuan.panelSimpanKunci")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!kunciAiQuery.data?.terpasang || hapusKunciAi.isPending}
                  onClick={() => hapusKunciAi.mutate()}
                >
                  <Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  {hapusKunciAi.isPending ? t("bantuan.panelMenghapus") : t("bantuan.panelHapus")}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-[var(--pf-ink-soft)]">
              {t("bantuan.panelHanyaSuperKunci")}
            </p>
          )}
        </CardContent>
      </Card>

      {/* ---------------- Daftar CS ---------------- */}
      {/* Daftar petugas di bawah khusus jalur Telegram: isinya link hubung &
          status chat_id, yang tidak ada padanannya di jalur WhatsApp. */}
      {lewatWa ? null : (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t("bantuan.panelPetugasCs", { n: data?.agents.length ?? 0, maks: data?.maksCs ?? 3 })}
          </CardTitle>
          <CardDescription>
            {t("bantuan.panelMaksPetugas", { maks: data?.maksCs ?? 3 })}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {(data?.agents ?? []).map((agen) => {
            const link = linkTampil[agen.id] ?? agen.linkHubung;
            return (
              <div
                key={agen.id}
                className="space-y-2 rounded-xl border border-[var(--pf-card-line)] p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold">{agen.nama}</p>
                    <p className="text-[var(--pf-ink-soft)]">
                      {agen.usernameTelegram ? `@${agen.usernameTelegram}` : ""}
                      {agen.usernameTelegram && agen.telepon ? " · " : ""}
                      {agen.telepon ?? ""}
                      {t("bantuan.panelPrioritas", { n: agen.prioritas })}
                    </p>
                  </div>
                  <StatusText tone={agen.terhubung ? "emerald" : "red"}>
                    {agen.terhubung ? t("bantuan.panelTerhubung") : t("bantuan.panelBelumTerhubung")}
                  </StatusText>
                </div>

                {link ? (
                  <div className="space-y-1">
                    <p className="font-semibold">{t("bantuan.panelLinkHubung")}</p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap rounded bg-[var(--pf-page-bg)] px-2 py-1">
                        {link}
                      </code>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={t("bantuan.panelSalinLink", { nama: agen.nama })}
                        onClick={() => {
                          void navigator.clipboard
                            ?.writeText(link)
                            .then(() => setPesan(t("bantuan.panelLinkDisalin")))
                            .catch(() => setGalat(t("bantuan.panelGagalSalin")));
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={buatLink.isPending}
                    onClick={() => buatLink.mutate(agen.id)}
                  >
                    <Link2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                    {agen.terhubung ? t("bantuan.panelLinkBaru") : t("bantuan.panelBuatLink")}
                  </Button>
                  {agen.terhubung ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => putusLink.mutate(agen.id)}
                    >
                      <Unlink className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> {t("bantuan.panelPutuskan")}
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => ubahAgen.mutate({ id: agen.id, aktif: !agen.aktif })}
                  >
                    {agen.aktif ? t("bantuan.panelNonaktifkan") : t("bantuan.panelAktifkan")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => hapusAgen.mutate(agen.id)}
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> {t("bantuan.panelHapus")}
                  </Button>
                </div>
              </div>
            );
          })}

          {penuh ? (
            <p className="rounded-xl bg-[#fdf3d8] px-3 py-2 text-xs font-semibold text-[#8a5a00]">
              {t("bantuan.panelSudahPenuh", { maks: data?.maksCs ?? 3 })}
            </p>
          ) : (
            <div className="space-y-2 rounded-xl border border-dashed border-[var(--map-pink-border)] p-3">
              <p className="text-xs font-bold">{t("bantuan.panelTambahPetugas")}</p>
              <Input
                placeholder={t("bantuan.panelNamaCs")}
                value={namaBaru}
                onChange={(e) => setNamaBaru(e.target.value)}
              />
              <Input
                placeholder={t("bantuan.panelUsernameTg")}
                value={usernameBaru}
                onChange={(e) => setUsernameBaru(e.target.value)}
              />
              <Input
                placeholder={t("bantuan.panelNomorHp")}
                value={teleponBaru}
                onChange={(e) => setTeleponBaru(e.target.value)}
              />
              <Button
                size="sm"
                disabled={!namaBaru.trim() || tambahAgen.isPending}
                onClick={() => tambahAgen.mutate()}
              >
                <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> {t("bantuan.panelTambah")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      )}

      {/* ---------------- Basis pengetahuan ---------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <BookOpen className="h-4 w-4" aria-hidden="true" /> {t("bantuan.panelFaqJudul")}
          </CardTitle>
          <CardDescription>
            {t("bantuan.panelFaqDesk")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          {(faqQuery.data?.items ?? []).map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-[var(--pf-card-line)] p-3"
            >
              <p className="font-bold">{item.question}</p>
              <p className="mt-1 text-[var(--pf-ink-soft)]">{item.answer}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <StatusText tone={item.is_active ? "emerald" : "red"}>
                  {item.is_active ? t("bantuan.panelAktif") : t("bantuan.panelNonaktif")}
                </StatusText>
                <span className="text-[var(--pf-ink-soft)]">{t("bantuan.panelDipakaiKali", { n: item.use_count })}</span>
                {item.source_ticket_id ? (
                  <span className="text-[var(--pf-ink-soft)]">
                    {t("bantuan.panelDariTiket", { id: item.source_ticket_id })}
                  </span>
                ) : null}
                <Button size="sm" variant="outline" onClick={() => hapusFaq.mutate(item.id)}>
                  {t("bantuan.panelHapus")}
                </Button>
              </div>
            </div>
          ))}
          <div className="space-y-2 rounded-xl border border-dashed border-[var(--map-pink-border)] p-3">
            <p className="font-bold">{t("bantuan.panelTambahFaq")}</p>
            <Input
              placeholder={t("bantuan.panelFaqTanyaPh")}
              value={faqTanya}
              onChange={(e) => setFaqTanya(e.target.value)}
            />
            <Input
              placeholder={t("bantuan.panelFaqJawabPh")}
              value={faqJawab}
              onChange={(e) => setFaqJawab(e.target.value)}
            />
            <Button
              size="sm"
              disabled={faqTanya.trim().length < 5 || faqJawab.trim().length < 5}
              onClick={() => tambahFaq.mutate()}
            >
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> {t("bantuan.panelTambahFaq")}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* ---------------- Statistik ---------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("bantuan.panelStatJudul")}</CardTitle>
          <CardDescription>
            {t("bantuan.panelStatDesk", { menit: statQuery.data?.slaMenit ?? "–" })}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-[var(--pf-page-bg)] p-2 text-center">
              <p className="text-lg font-bold">{statQuery.data?.total ?? 0}</p>
              <p className="text-[var(--pf-ink-soft)]">{t("bantuan.panelTiket")}</p>
            </div>
            <div className="rounded-xl bg-[var(--pf-page-bg)] p-2 text-center">
              <p className="text-lg font-bold">{statQuery.data?.persenSelesaiAi ?? 0}%</p>
              <p className="text-[var(--pf-ink-soft)]">{t("bantuan.panelSelesaiAi")}</p>
            </div>
            <div className="rounded-xl bg-[var(--pf-page-bg)] p-2 text-center">
              <p className="text-lg font-bold">
                {statQuery.data?.rataRating ?? "–"}
              </p>
              <p className="text-[var(--pf-ink-soft)]">
                {t("bantuan.panelRating", { n: statQuery.data?.jumlahRating ?? 0 })}
              </p>
            </div>
          </div>

          {(statQuery.data?.perCs ?? []).length ? (
            <div className="space-y-2">
              <p className="font-bold">{t("bantuan.panelKinerja")}</p>
              {(statQuery.data?.perCs ?? []).map((cs) => (
                <div
                  key={cs.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--pf-card-line)] px-3 py-2"
                >
                  <span className="font-semibold">{cs.name}</span>
                  <span className="text-[var(--pf-ink-soft)]">
                    {t("bantuan.panelKinerjaBaris", {
                      tiket: cs.tiket_ditangani,
                      respon: menit(cs.rata_respon_menit),
                      selesai: menit(cs.rata_selesai_menit),
                      rating: cs.rata_rating ? cs.rata_rating.toFixed(1) : "–",
                    })}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          {(statQuery.data?.topikTerbanyak ?? []).length ? (
            <div>
              <p className="font-bold">{t("bantuan.panelTopik")}</p>
              <ul className="mt-1 space-y-1">
                {(statQuery.data?.topikTerbanyak ?? []).map((topik) => (
                  <li key={topik.category} className="flex justify-between">
                    <span>{topik.kategoriLabel || topik.category}</span>
                    <span className="text-[var(--pf-ink-soft)]">{topik.jumlah}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <Button size="sm" variant="outline" onClick={segarkan}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> {t("bantuan.panelSegarkan")}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
