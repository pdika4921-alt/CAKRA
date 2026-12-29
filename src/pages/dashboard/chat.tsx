import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  CheckCheck,
  MapPin,
  MessageSquarePlus,
  Search,
  UserPlus,
  Send,
  ShieldBan,
  Smile,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { SaringPtSite, useSaringPtSite } from "@/components/saring-pt-site";
import { useAuth } from "@/lib/auth-context";
import { getCurrentDeviceLocation } from "@/lib/device-location";
import { ROLE_LABELS, formatTimestampRingkasTz, formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import { useWs } from "@/lib/ws-context";
import { Capacitor } from "@capacitor/core";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { AttentionPanel } from "@/components/chat/attention-panel";
import { useBahasa } from "@/lib/bahasa";
import "@/chat-attention.css";
import { LampiranChat, PemilihStiker, TombolGaleriChat } from "@/components/chat/stiker-gif";
import { apakahGif, apakahStiker } from "@/lib/stiker";

const ATTENTION_SENDER_ROLES = ["super_admin", "owner", "company_admin", "supervisor", "pemantau"];

interface ChatRoom {
  id: number;
  company_id?: number | null;
  site_id?: number | null;
  room_type: string;
  name: string;
  last_message?: string;
  last_at?: string;
  last_attachment_url?: string;
  unread_count?: number;
}

interface ChatMessage {
  id: number;
  room_id: number;
  sender_id: number;
  sender_name: string;
  sender_role: string;
  message_type: string;
  body: string;
  attachment_url?: string;
  lat?: number;
  lng?: number;
  is_read: number;
  is_moderated: number;
  created_at: string;
}

export default function ChatPage() {
  const { user, companies, timezone, can } = useAuth();
  const { lastEvent } = useWs();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { t } = useBahasa();

  /*
    Saringan PT & site. Super Admin/Pemantau: PT (termasuk Semua PT) & site;
    Supervisor: site di PT-nya sendiri. Akun PT lain memakai PT & site miliknya
    (server pun mengunci PT). Tidak mengubah pilihan PT di header aplikasi.
  */
  const saring = useSaringPtSite();
  // "semua" = Semua PT; dikirim apa adanya ke server sebagai companyId.
  const ptChat = saring.ptParam;
  const siteSaring = saring.site;
  const namaPt = new Map(companies.map((c) => [c.id, c.name]));

  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [threadRoomId, setThreadRoomId] = useState<number | null>(null);
  const [chatFilter, setChatFilter] = useState<"all" | "group" | "danru">("all");
  const [composerOpen, setComposerOpen] = useState(false);
  const scope = ptChat ? `?companyId=${ptChat}` : "";
  const [chatSearch, setChatSearch] = useState("");
  const [body, setBody] = useState("");
  const [locationError, setLocationError] = useState<string | null>(null);
  const [stikerBuka, setStikerBuka] = useState(false);
  const messageInputRef = useRef<HTMLInputElement>(null);

  /**
   * Pembuatan grup chat.
   *
   * Hanya peran dengan izin chat.manage_rooms (bawaan: Super Admin & Owner)
   * yang melihat tombolnya. Server memeriksa izin yang sama, jadi
   * menyembunyikan tombol bukan satu-satunya pengaman.
   */
  // Grup dibuat di satu PT, jadi tombolnya disembunyikan dalam mode Semua PT.
  const bolehBuatGrup = can("chat.manage_rooms") && !saring.semuaPt;
  const [grupOpen, setGrupOpen] = useState(false);
  const [grupNama, setGrupNama] = useState("");
  const [grupAnggota, setGrupAnggota] = useState<number[]>([]);
  const [grupError, setGrupError] = useState("");

  // Dialog grup harus menyembunyikan menu bawah (Peta-Beranda-Chat-Profil),
  // sama seperti Dialog global: CSS membaca body[data-open-overlays].
  useEffect(() => {
    if (!grupOpen) return;
    const hitung = (delta: 1 | -1) => {
      const next = Math.max(0, Number(document.body.dataset.openOverlays || "0") + delta);
      if (next > 0) document.body.dataset.openOverlays = String(next);
      else delete document.body.dataset.openOverlays;
    };
    hitung(1);
    return () => hitung(-1);
  }, [grupOpen]);

  const { data: calonAnggota } = useQuery({
    queryKey: ["chat-anggota-tersedia", ptChat],
    enabled: bolehBuatGrup && grupOpen,
    queryFn: () =>
      apiFetch<{ users: Array<{ id: number; full_name: string; role: string }> }>(
        `/api/chat/anggota-tersedia${scope}`,
      ),
  });

  const buatGrupMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ room: ChatRoom }>(`/api/chat/rooms${scope}`, {
        method: "POST",
        body: JSON.stringify({ name: grupNama.trim(), memberIds: grupAnggota }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["chat-rooms"] });
      setGrupOpen(false);
      setGrupNama("");
      setGrupAnggota([]);
      setGrupError("");
    },
    onError: (e: unknown) =>
      setGrupError(e instanceof Error ? e.message : t("chat.grupGagalDibuat")),
  });

  const { data: roomsData } = useQuery({
    queryKey: ["chat-rooms", ptChat],
    queryFn: () =>
      apiFetch<{ rooms: ChatRoom[] }>(
        `/api/chat/rooms?companyId=${ptChat || ""}`,
      ),
  });

  // Saringan site: hanya ruang milik site itu. "Semua site" = semua ruang PT.
  // Mode Semua PT: nama PT ditambahkan agar ruang bernama sama bisa dibedakan.
  const roomsSaring = (roomsData?.rooms || [])
    .filter((r) => !siteSaring || r.site_id === siteSaring)
    .map((r) => {
      const pt = r.company_id ? namaPt.get(r.company_id) : undefined;
      return saring.semuaPt && pt && !r.name.includes(pt) ? { ...r, name: `${r.name} · ${pt}` } : r;
    });

  // Pesan, kirim & moderasi memakai PT milik ruang yang dibuka.
  const ptRuang = roomsData?.rooms.find((r) => r.id === activeRoomId)?.company_id;
  const scopeRuang = ptRuang ? `?companyId=${ptRuang}` : scope;

  useEffect(() => {
    if (!activeRoomId && roomsSaring.length) {
      setActiveRoomId(roomsSaring[0].id);
    }
  }, [activeRoomId, roomsSaring]);

  const { data: msgsData, refetch: refetchMsgs } = useQuery({
    queryKey: ["chat-messages", activeRoomId, ptChat],
    enabled: Boolean(activeRoomId),
    queryFn: () =>
      apiFetch<{ messages: ChatMessage[] }>(`/api/chat/rooms/${activeRoomId}/messages${scopeRuang}`),
  });

  useEffect(() => {
    if (lastEvent?.event === "chat:message") {
      refetchMsgs();
      qc.invalidateQueries({ queryKey: ["chat-rooms"] });
    }
  }, [lastEvent, refetchMsgs, qc]);

  const sendMutation = useMutation({
    mutationFn: (payload: { body: string; messageType?: string; lat?: number; lng?: number; attachmentUrl?: string }) =>
      apiFetch(`/api/chat/rooms/${activeRoomId}/messages${scopeRuang}`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setBody("");
      refetchMsgs();
      qc.invalidateQueries({ queryKey: ["chat-rooms"] });
    },
  });

  const moderateMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/chat/messages/${id}/moderate${scopeRuang}`, { method: "PATCH" }),
    onSuccess: () => refetchMsgs(),
  });

  const shareLocation = async () => {
    if (!activeRoomId) return;
    setLocationError(null);
    try {
      const location = await getCurrentDeviceLocation();
      sendMutation.mutate({
        body: "Berbagi lokasi posisi siaga dari GPS perangkat",
        messageType: "location",
        lat: location.lat,
        lng: location.lng,
      });
    } catch (error) {
      setLocationError(error instanceof Error ? error.message : t("chat.gagalBagikanLokasi"));
    }
  };

  // Stiker & GIF/foto: dikirim sebagai lampiran tanpa teks.
  const kirimLampiran = (url: string) => {
    if (!activeRoomId && !threadRoomId) return;
    if (threadRoomId) setActiveRoomId(threadRoomId);
    setStikerBuka(false);
    sendMutation.mutate({ body: "", messageType: "photo", attachmentUrl: url });
  };

  const canModerate = Boolean(user && can("chat.moderate"));
  const activeRoom = roomsData?.rooms.find((room) => room.id === activeRoomId);

  const { data: monitoringData } = useQuery({
    queryKey: ["monitoring-for-chat", ptChat],
    enabled: IS_ANDROID_BUILD,
    queryFn: () => {
      const params = new URLSearchParams();
      if (ptChat) params.set("companyId", String(ptChat));
      return apiFetch<{ guards: Array<{ is_online: number }> }>(
        `/api/monitoring/live?${params.toString()}`,
      );
    },
    staleTime: 30000,
  });
  const siagaCount =
    monitoringData?.guards?.filter((g) => g.is_online === 1).length ?? 0;

  const saringanPtSite = saring.bolehPt || saring.bolehSite ? (
    <div className="lp-chat-saring">
    <SaringPtSite
      saring={saring}
      label={t("chat.saringPtSite")}
      onUbah={() => {
        setActiveRoomId(null);
        setThreadRoomId(null);
      }}
    />
    </div>
  ) : null;

  const filteredRooms = roomsSaring.filter((r) => {
    const q = chatSearch.trim().toLowerCase();
    if (q && !r.name.toLowerCase().includes(q) && !(r.last_message || "").toLowerCase().includes(q)) {
      return false;
    }
    if (chatFilter === "group") return r.room_type !== "direct";
    if (chatFilter === "danru") return /danru|posko/i.test(r.name);
    return true;
  });

  const canSendAttention = Boolean(user && ATTENTION_SENDER_ROLES.includes(user.role));

  const roomInitials = (name: string) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || "R";

  // Tangani hardware back button di Android agar chat tidak langsung tertutup.
  // PENTING: hook ini WAJIB dipanggil sebelum early-return di bawah agar tidak
  // melanggar Rules of Hooks (penyebab layar blank saat room grup diklik).
  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;

    const handleBackButton = (event: any) => {
      // Jika keyboard sedang aktif (input fokus), cukup tutup keyboard—
      // jangan kosongkan pesan atau keluar dari chat.
      if (typeof document !== "undefined" && document.activeElement === messageInputRef.current) {
        messageInputRef.current?.blur();
        event.preventDefault();
        return;
      }
      // Jika ada teks yang belum terkirim, kosongkan dulu sebagai konfirmasi.
      if (body.trim()) {
        setBody("");
        event.preventDefault();
        return;
      }
      // Jika ada room terpilih, kembali ke daftar room
      if (threadRoomId) {
        setThreadRoomId(null);
        event.preventDefault();
        return;
      }
      // Jika tidak ada room terpilih, kembali ke dashboard
      navigate(MENU_HOME_PATH);
      event.preventDefault();
    };

    // Daftarkan listener hardware back button Capacitor
    // Di luar APK (pratinjau browser) objek Capacitor tidak punya addListener.
    if (typeof (Capacitor as unknown as { addListener?: unknown }).addListener !== "function") return;
    // @ts-ignore — Capacitor menambahkan addListener/removeListener secara dinamis
    Capacitor.addListener("backButton", handleBackButton);

    return () => {
      // @ts-ignore
      Capacitor.removeListener("backButton", handleBackButton);
    };
  }, [body, threadRoomId, navigate]);

  const dialogGrup = grupOpen ? (
    <div
      className="lp-grup-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("chat.buatGrupAria")}
    >
      <div className="lp-grup-sheet">
        <h2 className="lp-grup-judul">{t("chat.buatGrupJudul")}</h2>
        <p className="lp-grup-catatan">{t("chat.buatGrupCatatan")}</p>

        <label className="lp-grup-label" htmlFor="nama-grup">
          {t("chat.namaGrup")}
        </label>
        <input
          id="nama-grup"
          className="lp-grup-input"
          value={grupNama}
          onChange={(e) => setGrupNama(e.target.value)}
          placeholder={t("chat.namaGrupPlaceholder")}
          maxLength={60}
        />

        <p className="lp-grup-label">
          {t("chat.anggotaDipilih", { n: grupAnggota.length })}
        </p>
        <div className="lp-grup-daftar">
          {(calonAnggota?.users ?? [])
            .filter((u) => u.id !== user?.id)
            .map((u) => {
              const dipilih = grupAnggota.includes(u.id);
              return (
                <label key={u.id} className="lp-grup-item">
                  <input
                    type="checkbox"
                    checked={dipilih}
                    onChange={() =>
                      setGrupAnggota((prev) =>
                        dipilih ? prev.filter((id) => id !== u.id) : [...prev, u.id],
                      )
                    }
                  />
                  <span className="lp-grup-nama">{u.full_name}</span>
                  <span className="lp-grup-peran">{ROLE_LABELS[u.role] ?? u.role}</span>
                </label>
              );
            })}
          {calonAnggota && calonAnggota.users.length <= 1 ? (
            <p className="lp-grup-kosong">{t("chat.belumAdaPersonelLain")}</p>
          ) : null}
        </div>

        {grupError ? (
          <p className="lp-grup-error" role="alert">
            {grupError}
          </p>
        ) : null}

        <div className="lp-grup-aksi">
          <button
            type="button"
            className="lp-grup-batal"
            onClick={() => setGrupOpen(false)}
          >
            {t("chat.batal")}
          </button>
          <button
            type="button"
            className="lp-grup-simpan"
            disabled={
              grupNama.trim().length < 3 ||
              grupAnggota.length === 0 ||
              buatGrupMutation.isPending
            }
            onClick={() => {
              setGrupError("");
              buatGrupMutation.mutate();
            }}
          >
            {buatGrupMutation.isPending ? t("chat.menyimpan") : t("chat.buatGrup")}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (IS_ANDROID_BUILD) {
    if (threadRoomId) {
      return (
        <div className="lp-chat-thread">
          <header className="lp-chat-topbar">
            <button
              type="button"
              className="lp-chat-back"
              aria-label={t("chat.kembaliDaftar")}
              onClick={() => setThreadRoomId(null)}
            >
              <ArrowLeft aria-hidden="true" />
            </button>
            <h1 className="lp-chat-title">
              {roomsData?.rooms.find((r) => r.id === threadRoomId)?.name || "Chat"}
            </h1>
            <span className="lp-chat-siaga">
              <span className="lp-chat-siaga-dot" aria-hidden="true" />
              {t("chat.personelSiagaKapital", { n: siagaCount })}
            </span>
          </header>

          <Card className="lp-chat-thread-card">
            <div className="lp-chat-thread-messages">
              {msgsData?.messages.map((m) => {
                const isMine = m.sender_id === user?.id;
                return (
                  <div
                    key={m.id}
                    className={`lp-chat-bubble-row ${isMine ? "is-mine" : ""}`}
                  >
                    <div
                      className={`lp-chat-bubble ${isMine ? "is-mine" : ""} ${
                        apakahStiker(m.attachment_url) && !m.body ? "is-stiker" : ""
                      }`}
                    >
                      <div className="lp-chat-bubble-head">
                        <span className="lp-chat-bubble-name">{m.sender_name}</span>
                        <span className="lp-chat-bubble-time">
                          {formatTimestampTz(m.created_at, timezone)}
                        </span>
                        {canModerate && !m.is_moderated ? (
                          <button
                            type="button"
                            onClick={() => moderateMutation.mutate(m.id)}
                            className="lp-chat-moderate"
                            aria-label={t("chat.moderasiPesanNama", { nama: m.sender_name })}
                          >
                            <ShieldBan className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                      {m.body ? <p className="lp-chat-bubble-body">{m.body}</p> : null}
                      {m.attachment_url && !m.is_moderated ? <LampiranChat url={m.attachment_url} /> : null}
                      {m.message_type === "location" && m.lat ? (
                        <p className="lp-chat-bubble-loc">
                          {t("chat.lokasiKoordinat", { lat: m.lat.toFixed(5), lng: m.lng?.toFixed(5) ?? "" })}
                        </p>
                      ) : null}
                      {isMine ? (
                        <CheckCheck
                          className="lp-chat-bubble-check"
                          aria-hidden="true"
                        />
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!body.trim() || !threadRoomId) return;
                setActiveRoomId(threadRoomId);
                sendMutation.mutate({ body });
              }}
              className="lp-chat-thread-input"
            >
              <button
                type="button"
                className="lp-chat-loc-btn"
                aria-label={t("chat.bagikanLokasi")}
                onClick={() => void shareLocation()}
                disabled={sendMutation.isPending}
              >
                <MapPin className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`lp-chat-loc-btn ${stikerBuka ? "lp-chat-alat-aktif" : ""}`}
                aria-label={t("chat.bukaStiker")}
                aria-expanded={stikerBuka}
                onClick={() => setStikerBuka((v) => !v)}
                disabled={sendMutation.isPending}
              >
                <Smile className="h-4 w-4" aria-hidden="true" />
              </button>
              <TombolGaleriChat
                className="lp-chat-loc-btn"
                onUrl={kirimLampiran}
                onGalat={setLocationError}
                disabled={sendMutation.isPending}
              />
              <input
                ref={messageInputRef}
                className="lp-chat-text-input"
                placeholder={t("chat.tulisPesan")}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
              <button
                type="submit"
                className="lp-chat-send-btn"
                disabled={!body.trim() || sendMutation.isPending}
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
            {stikerBuka ? <PemilihStiker onPilih={kirimLampiran} onTutup={() => setStikerBuka(false)} /> : null}
            {locationError ? (
              <p className="lp-chat-loc-error" role="alert">
                {locationError}
              </p>
            ) : null}
          </Card>
        </div>
      );
    }

    return (
      <div className="lp-chat-listview">
        <AndroidTopBar
          title={t("chat.chatRegu")}
          subtitle={
            <>
              <span
                className={`lp-chat-siaga-dot ${siagaCount > 0 ? "is-aktif" : ""}`}
                aria-hidden="true"
              />
              {t("chat.personelSiaga", { n: siagaCount })}
            </>
          }
          onBack={() => navigate(MENU_HOME_PATH)}
          actions={
            <>
              {bolehBuatGrup ? (
                <button
                  type="button"
                  className="lp-topbar-iconbtn"
                  aria-label={t("chat.buatGrupAria")}
                  onClick={() => {
                    setGrupError("");
                    setGrupOpen(true);
                  }}
                >
                  <UserPlus aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                className="lp-topbar-iconbtn"
                aria-label={t("chat.cariChat")}
                onClick={() => setChatSearch((v) => (v ? "" : " "))}
              >
                <Search aria-hidden="true" />
              </button>
            </>
          }
        />

        {chatSearch.trim() === " " ? (
          <div className="lp-chat-searchbar">
            <Search aria-hidden="true" />
            <input
              autoFocus
              className="lp-chat-search-input"
              placeholder={t("chat.cariNamaPesan")}
              value=""
              onChange={(e) => setChatSearch(e.target.value)}
            />
          </div>
        ) : chatSearch.trim() !== "" ? (
          <div className="lp-chat-searchbar">
            <Search aria-hidden="true" />
            <input
              autoFocus
              className="lp-chat-search-input"
              placeholder={t("chat.cariNamaPesan")}
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
            />
          </div>
        ) : null}

        {saringanPtSite}

        <div className="lp-chat-filters">
          {[
            { id: "all", label: t("chat.filterSemua") },
            { id: "group", label: t("chat.filterGrupRegu") },
            { id: "danru", label: t("chat.filterDanruPosko") },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              className={`lp-chat-pill ${chatFilter === f.id ? "is-active" : ""}`}
              onClick={() => setChatFilter(f.id as typeof chatFilter)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="lp-chat-scroll">
          {/* Atensi dikirim per PT: tidak ditampilkan dalam mode Semua PT. */}
          {saring.semuaPt ? null : (
            <AttentionPanel
              companyId={saring.pt}
              composerOpen={composerOpen}
              onComposerOpenChange={setComposerOpen}
            />
          )}

          <ul className="lp-chat-list">
          {filteredRooms.map((r) => {
            const unread = r.unread_count ?? 0;
            const preview = r.last_attachment_url
              ? apakahStiker(r.last_attachment_url)
                ? t("chat.stiker")
                : apakahGif(r.last_attachment_url)
                  ? t("chat.gif")
                  : t("chat.foto")
              : r.last_message || t("chat.belumAdaPesan");
            const time = r.last_at ? formatTimestampRingkasTz(r.last_at, timezone) : "";
            const isDanru = /danru/i.test(r.name);
            return (
              <li key={r.id}>
                <button
                  type="button"
                  className="lp-chat-item"
                  onClick={() => {
                    setActiveRoomId(r.id);
                    setThreadRoomId(r.id);
                  }}
                >
                  <div className="lp-chat-avatar">
                    <span className="lp-chat-avatar-initials">
                      {roomInitials(r.name)}
                    </span>
                    <span className="lp-chat-online-dot" aria-hidden="true" />
                    {isDanru ? (
                      <span className="lp-chat-role-badge">{t("chat.badgeDanru")}</span>
                    ) : null}
                  </div>
                  <div className="lp-chat-item-body">
                    <div className="lp-chat-item-row1">
                      <span className="lp-chat-item-name">{r.name}</span>
                      <span className="lp-chat-item-time">{time}</span>
                    </div>
                    <div className="lp-chat-item-row2">
                      <span className="lp-chat-item-preview">{preview}</span>
                      <span className="lp-chat-item-status">
                        {unread > 0 ? (
                          <span className="lp-chat-unread">{unread}</span>
                        ) : null}
                        <CheckCheck className="lp-chat-check" aria-hidden="true" />
                      </span>
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
            {filteredRooms.length === 0 ? (
              <li className="lp-chat-empty">{t("chat.belumAdaPercakapan")}</li>
            ) : null}
          </ul>

          <p className="lp-tactical-footer">Cakra Guard™</p>
        </div>

        <button
          type="button"
          className="lp-chat-fab"
          aria-label={canSendAttention ? t("chat.kirimAtensiAria") : t("chat.bukaRuangChat")}
          onClick={() => {
            if (canSendAttention) {
              setComposerOpen(true);
              window.scrollTo({ top: 0, behavior: "smooth" });
              return;
            }
            const first = roomsData?.rooms?.[0];
            if (first) {
              setActiveRoomId(first.id);
              setThreadRoomId(first.id);
            }
          }}
        >
          <MessageSquarePlus aria-hidden="true" />
        </button>

        {dialogGrup}
      </div>
    );
  }

  return (
    <div className="space-y-4">
    {bolehBuatGrup ? (
      <div className="flex justify-end">
        <Button
          type="button"
          onClick={() => {
            setGrupError("");
            setGrupOpen(true);
          }}
        >
          <UserPlus className="h-4 w-4 mr-2" aria-hidden="true" />
          {t("chat.buatGrup")}
        </Button>
      </div>
    ) : null}
    {dialogGrup}
    {saringanPtSite}
    {saring.semuaPt ? null : (
      <AttentionPanel
        companyId={saring.pt}
        composerOpen={composerOpen}
        onComposerOpenChange={setComposerOpen}
      />
    )}
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-[540px]">
      <Card className="lg:col-span-4 overflow-y-auto divide-y divide-[var(--lp-line)]">
        {roomsSaring.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setActiveRoomId(r.id)}
            className={`w-full text-left p-4 transition-colors cursor-pointer ${
              activeRoomId === r.id
                ? "bg-[var(--lp-line-soft)]"
                : "hover:bg-[var(--lp-line-soft)]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[var(--lp-ink)] truncate">
                {r.name}
              </span>
              <span className="text-sm font-mono text-[var(--lp-safe-ink)]">
                {r.room_type === "direct" ? "1-1" : t("chat.grupKapital")}
              </span>
            </div>
            <p className="mt-1 text-sm text-[var(--lp-ink-soft)] truncate">
              {r.last_message || t("chat.belumAdaPesan")}
            </p>
          </button>
        ))}
      </Card>

      <Card className="lg:col-span-8 flex flex-col justify-between overflow-hidden">
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {msgsData?.messages.map((m) => {
            const isMine = m.sender_id === user?.id;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[80%] rounded-xl px-3.5 py-2.5 text-sm border ${
                    isMine
                      ? "bg-[var(--lp-navy)] border-[var(--lp-navy)] text-[var(--lp-ink)]"
                      : "bg-[var(--lp-line-soft)] border-[var(--lp-line)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-4 mb-1">
                    <span className="font-semibold text-sm text-[var(--lp-safe-ink)]">
                      {m.sender_name}
                    </span>
                    {canModerate && !m.is_moderated && (
                      <button
                        type="button"
                        onClick={() => moderateMutation.mutate(m.id)}
                        className="text-[var(--lp-ink-soft)] hover:text-[var(--lp-alert-ink)] cursor-pointer"
                        title={t("chat.moderasiPesan")}
                      >
                        <ShieldBan className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  {m.body ? <p className="leading-relaxed">{m.body}</p> : null}
                  {m.attachment_url && !m.is_moderated ? <LampiranChat url={m.attachment_url} /> : null}
                  {m.message_type === "location" && m.lat && (
                    <p className="mt-1 font-mono text-sm text-[var(--lp-amber-ink)]">
                      {t("chat.koordinat", { lat: m.lat.toFixed(5), lng: m.lng?.toFixed(5) ?? "" })}
                    </p>
                  )}
                  <div className="mt-1 flex items-center justify-end gap-1 text-sm text-[var(--lp-ink-soft)] font-mono">
                    <span>{formatTimestampTz(m.created_at, timezone)}</span>
                    <CheckCheck className="h-3 w-3 text-[var(--lp-safe-ink)]" />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!body.trim() || !activeRoomId) return;
            sendMutation.mutate({ body });
          }}
          className="border-t border-[var(--lp-line)] p-3 flex items-center gap-2"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t("chat.bagikanLokasi")}
            title={t("chat.bagikanLokasi")}
            onClick={() => void shareLocation()}
            disabled={sendMutation.isPending}
          >
            <MapPin className="h-4 w-4 text-[var(--lp-amber-ink)]" />
          </Button>
          <Button
            type="button"
            variant={stikerBuka ? "default" : "outline"}
            size="sm"
            aria-label={t("chat.bukaStiker")}
            title={t("chat.bukaStiker")}
            aria-expanded={stikerBuka}
            onClick={() => setStikerBuka((v) => !v)}
            disabled={!activeRoomId || sendMutation.isPending}
          >
            <Smile className="h-4 w-4" />
          </Button>
          <TombolGaleriChat
            className="inline-flex h-8 items-center justify-center rounded-md border border-[var(--lp-line)] px-2.5 text-[var(--lp-ink)]"
            onUrl={kirimLampiran}
            onGalat={setLocationError}
            disabled={!activeRoomId || sendMutation.isPending}
          />
          <Input
            placeholder={t("chat.tulisPesanRegu")}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <Button type="submit" size="sm" disabled={!body.trim() || sendMutation.isPending}>
            <Send className="h-4 w-4" />
            <span>{t("chat.kirim")}</span>
          </Button>
        </form>
        {stikerBuka ? <PemilihStiker onPilih={kirimLampiran} onTutup={() => setStikerBuka(false)} /> : null}
        {locationError && (
          <p className="border-t border-[var(--lp-line)] px-3 py-2 text-sm text-[var(--lp-alert-ink)]" role="alert">
            {locationError}
          </p>
        )}
      </Card>
    </div>
    </div>
  );
}