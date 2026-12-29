/**
 * Modul 1.7 — Kontrol Admin: daftar perangkat per pengguna & "Paksa Logout".
 *
 * Menampilkan sesi aktif beserta status terhubung (dihitung server dari
 * heartbeat terakhir vs batas "sesi.batas_tidak_terhubung_menit"), kesiapan HP
 * yang dilaporkan perangkat (Modul 1.5), dan status pendaftaran push.
 *
 * Semua pembatasan hak akses & isolasi PT ditegakkan di BACKEND; UI hanya
 * menyembunyikan tombol yang tidak relevan.
 */
import React, { useMemo, useState } from "react";
import { CincinMuat, ProgressRing } from "@/components/ui/progress-ring";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellOff,
  BellRing,
  LogOut,
  RefreshCw,
  Smartphone,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { AndroidCompactCard } from "@/components/dashboard/android-compact";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";

interface SesiPerangkat {
  sessionId: string;
  userId: number;
  namaPengguna: string;
  peran: string;
  siteId: number | null;
  perangkat: string;
  sidikPerangkat: string;
  versiOs: string | null;
  versiAplikasi: string | null;
  caraLogin: string | null;
  dibuatPada: string | null;
  terakhirAktif: string | null;
  heartbeatTerakhir: string | null;
  menitSejakHeartbeat: number | null;
  tidakTerhubung: boolean;
  pushTerdaftar: boolean;
  kesiapanPerangkat: Record<string, boolean> | null;
  kesiapanDiperbaruiPada: string | null;
}

interface SesiResponse {
  batasTidakTerhubungMenit: number;
  items: SesiPerangkat[];
}

const LABEL_KESIAPAN: Record<string, KunciTeks> = {
  notifikasi: "akun.kesiapanNotifikasi",
  lokasiSelalu: "akun.kesiapanLokasiSelalu",
  optimasiBateraiMati: "akun.kesiapanHematBaterai",
  autostart: "akun.kesiapanAutostart",
  dikunciDiAplikasiTerbaru: "akun.kesiapanDikunci",
};

const LABEL_CARA_LOGIN: Record<string, KunciTeks> = {
  password: "akun.caraSandi",
  otp: "akun.caraOtp",
  refresh: "akun.caraRefresh",
};

export default function PanelPerangkatSesi() {
  const { user, can } = useAuth();
  const { t } = useBahasa();
  const qc = useQueryClient();
  const bolehKelola = can("users.manage");
  const [filterPengguna, setFilterPengguna] = useState<string>("0");
  const [pesan, setPesan] = useState<{ teks: string; tone: "ok" | "error" } | null>(null);

  const { data, isLoading, error, refetch, isFetching } = useQuery<SesiResponse>({
    queryKey: ["sesi-perangkat"],
    queryFn: () => apiFetch<SesiResponse>("/api/sessions"),
    // Status "Tidak terhubung" bergantung waktu, jadi disegarkan berkala.
    refetchInterval: 60_000,
  });

  const items = data?.items ?? [];

  const daftarPengguna = useMemo(() => {
    const unik = new Map<number, string>();
    for (const item of items) unik.set(item.userId, item.namaPengguna);
    return [...unik.entries()].sort((a, b) => a[1].localeCompare(b[1], "id-ID"));
  }, [items]);

  const itemsTampil =
    filterPengguna === "0"
      ? items
      : items.filter((item) => String(item.userId) === filterPengguna);

  const paksaLogoutSesi = useMutation({
    mutationFn: (sessionId: string) =>
      apiFetch(`/api/sessions/${sessionId}/revoke`, {
        method: "POST",
        body: JSON.stringify({ alasan: "Paksa logout dari panel admin" }),
      }),
    onSuccess: () => {
      setPesan({
        teks: t("akun.sesiDipaksaLogout"),
        tone: "ok",
      });
      void qc.invalidateQueries({ queryKey: ["sesi-perangkat"] });
    },
    onError: (err) =>
      setPesan({
        teks: err instanceof Error ? err.message : t("akun.sesiGagalPaksa"),
        tone: "error",
      }),
  });

  const paksaLogoutPengguna = useMutation({
    mutationFn: (userId: number) =>
      apiFetch(`/api/users/${userId}/revoke-sessions`, {
        method: "POST",
        body: JSON.stringify({ alasan: "Paksa logout semua perangkat dari panel admin" }),
      }),
    onSuccess: (hasil) => {
      const jumlah = (hasil as { jumlahSesi?: number })?.jumlahSesi ?? 0;
      setPesan({
        teks: t("akun.sesiJumlahDipaksa", { n: jumlah }),
        tone: "ok",
      });
      void qc.invalidateQueries({ queryKey: ["sesi-perangkat"] });
    },
    onError: (err) =>
      setPesan({
        teks: err instanceof Error ? err.message : t("akun.sesiGagalPaksa"),
        tone: "error",
      }),
  });

  const Wrapper = IS_ANDROID_BUILD ? AndroidWrapper : DesktopWrapper;

  return (
    <Wrapper jumlah={items.length}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[180px] flex-1 flex-col gap-1">
          <span className="text-xs font-medium text-[var(--lp-ink-soft)]">{t("akun.sesiPengguna")}</span>
          <Select
            value={filterPengguna}
            onChange={(e) => setFilterPengguna(e.target.value)}
          >
            <option value="0">{t("akun.sesiSemuaPengguna", { n: items.length })}</option>
            {daftarPengguna.map(([id, nama]) => (
              <option key={id} value={String(id)}>
                {nama}
              </option>
            ))}
          </Select>
        </label>
        <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
          {isFetching ? <ProgressRing ukuran={16} warna="currentColor" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
          <span>{t("akun.sesiSegarkan")}</span>
        </Button>
        {bolehKelola && filterPengguna !== "0" && (
          <Button
            variant="outline"
            size="sm"
            disabled={paksaLogoutPengguna.isPending}
            onClick={() => paksaLogoutPengguna.mutate(Number(filterPengguna))}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{t("akun.sesiPaksaSemua")}</span>
          </Button>
        )}
      </div>

      {pesan && (
        <div
          role="status"
          className={`rounded-lg border px-3 py-2 text-sm ${
            pesan.tone === "ok"
              ? "border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink)]"
              : "border-[var(--lp-alert)] bg-[var(--lp-surface)] text-[var(--lp-alert-ink)]"
          }`}
        >
          {pesan.teks}
        </div>
      )}

      {isLoading && (
        <p className="text-sm text-[var(--lp-ink-soft)]"><CincinMuat />{t("akun.sesiMemuat")}</p>
      )}

      {error && (
        <p className="text-sm text-[var(--lp-alert-ink)]" role="alert">
          {error instanceof Error ? error.message : t("akun.sesiGagalMemuat")}
        </p>
      )}

      {!isLoading && !error && itemsTampil.length === 0 && (
        <p className="text-sm text-[var(--lp-ink-soft)]">
          {t("akun.sesiKosong")}
        </p>
      )}

      <div className="space-y-2">
        {itemsTampil.map((item) => {
          const belumSiap = item.kesiapanPerangkat
            ? Object.entries(item.kesiapanPerangkat).filter(([, siap]) => !siap)
            : [];
          const iniPerangkatSaya = item.userId === user?.id;
          return (
            <div
              key={item.sessionId}
              className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-[var(--lp-ink)]">
                    <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.perangkat}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--lp-ink-soft)]">
                    {item.namaPengguna}
                    {item.versiOs ? ` · Android ${item.versiOs}` : ""}
                    {item.versiAplikasi ? ` · ${t("akun.sesiAplikasi", { versi: item.versiAplikasi })}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {item.tidakTerhubung ? (
                    <StatusText tone="amber">
                      <WifiOff className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                      {t("akun.sesiTidakTerhubung")}
                      {item.menitSejakHeartbeat !== null
                        ? ` ${t("akun.sesiMenit", { n: item.menitSejakHeartbeat })}`
                        : ""}
                    </StatusText>
                  ) : (
                    <StatusText tone="emerald">{t("akun.sesiTerhubung")}</StatusText>
                  )}
                  {item.pushTerdaftar ? (
                    <StatusText tone="emerald">
                      <BellRing className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                      {t("akun.sesiPushAktif")}
                    </StatusText>
                  ) : (
                    <StatusText tone="amber">
                      <BellOff className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                      {t("akun.sesiPushBelum")}
                    </StatusText>
                  )}
                </div>
              </div>

              <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-[var(--lp-ink-soft)] sm:grid-cols-2">
                <div className="flex gap-1">
                  <dt>{t("akun.sesiLogin")}</dt>
                  <dd>
                    {LABEL_CARA_LOGIN[String(item.caraLogin)] ? t(LABEL_CARA_LOGIN[String(item.caraLogin)]) : item.caraLogin ?? "-"} ·{" "}
                    {formatTimestampTz(item.dibuatPada)}
                  </dd>
                </div>
                <div className="flex gap-1">
                  <dt>{t("akun.sesiTerakhirAktif")}</dt>
                  <dd>{formatTimestampTz(item.terakhirAktif)}</dd>
                </div>
              </dl>

              {belumSiap.length > 0 && (
                <p className="mt-2 text-xs text-[var(--lp-ink-soft)]">
                  {t("akun.sesiKesiapanBelum")}{" "}
                  <strong className="text-[var(--lp-ink)]">
                    {belumSiap.map(([id]) => (LABEL_KESIAPAN[id] ? t(LABEL_KESIAPAN[id]) : id)).join(", ")}
                  </strong>
                </p>
              )}
              {item.kesiapanPerangkat === null && (
                <p className="mt-2 text-xs text-[var(--lp-ink-soft)]">
                  {t("akun.sesiBelumKirimKesiapan")}
                </p>
              )}

              {bolehKelola && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={paksaLogoutSesi.isPending}
                    title={
                      iniPerangkatSaya
                        ? t("akun.sesiPerangkatSendiri")
                        : t("akun.sesiKeluarkan")
                    }
                    onClick={() => paksaLogoutSesi.mutate(item.sessionId)}
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>{t("akun.sesiPaksaLogout")}{iniPerangkatSaya ? t("akun.sesiPerangkatAnda") : ""}</span>
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <p className="text-xs text-[var(--lp-ink-soft)]">
        {t("akun.sesiCatatanAwal")} <strong>{t("akun.sesiTidakTerhubung")}</strong>{" "}
        {t("akun.sesiCatatanTengah", { menit: data?.batasTidakTerhubungMenit ?? "—" })}{" "}
        (<code>sesi.batas_tidak_terhubung_menit</code>).
      </p>
    </Wrapper>
  );
}

function DesktopWrapper({
  children,
  jumlah,
}: {
  children: React.ReactNode;
  jumlah: number;
}) {
  const { t } = useBahasa();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("akun.sesiJudul")}</CardTitle>
        <CardDescription>
          {t("akun.sesiDeskripsi", { n: jumlah })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function AndroidWrapper({
  children,
  jumlah,
}: {
  children: React.ReactNode;
  jumlah: number;
}) {
  const { t } = useBahasa();
  return (
    <AndroidCompactCard
      title={t("akun.sesiJudulRingkas")}
      description={t("akun.sesiAktifRingkas", { n: jumlah })}
    >
      <div className="space-y-3">{children}</div>
    </AndroidCompactCard>
  );
}
