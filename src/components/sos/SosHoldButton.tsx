import { useEffect, useRef, useState } from "react";
import { ProgressRing } from "@/components/ui/progress-ring";
import { getAuthToken } from "@/lib/api";
import { AlertTriangle, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  SOS_EMERGENCY_TYPES,
  cancelSos,
  closeSos,
  fetchSosConfig,
  sendSosLocationUpdate,
  triggerSosFromDevice,
  attachSosEvidence,
  type SosEmergencyType,
  type SosTriggerResult,
} from "@/lib/sos";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";

type Props = {
  companyId: number | null;
  siteId: number | null;
  className?: string;
  label?: string;
  compact?: boolean;
  onTriggered?: (result: SosTriggerResult) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
  immediate?: boolean;
};


async function uploadEvidence(file: Blob, kind: "photo" | "audio", filename: string): Promise<string | null> {
  try {
    const token = getAuthToken();
    const form = new FormData();
    form.append("kind", kind);
    form.append("file", file, filename);
    const res = await fetch("/api/sos/upload-evidence", { method: "POST", headers: token ? { Authorization: "Bearer " + token } : {}, body: form });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body?.url) return null;
    return String(body.url);
  } catch {
    return null;
  }
}

async function captureSosEvidence(opts: { photo: boolean; audio: boolean; durationMs: number }): Promise<{ photoUrl?: string; audioUrl?: string }> {
  const out: { photoUrl?: string; audioUrl?: string } = {};
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return out;
  if (opts.photo) {
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      const video = document.createElement("video");
      video.srcObject = stream;
      video.muted = true;
      await video.play().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 500));
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob: Blob | null = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.82));
      if (blob) out.photoUrl = (await uploadEvidence(blob, "photo", "sos-photo.jpg")) || undefined;
    } catch {} finally { stream?.getTracks().forEach((t) => t.stop()); }
  }
  if (opts.audio && typeof MediaRecorder !== "undefined") {
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const chunks: BlobPart[] = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
      const done = new Promise<void>((resolve) => { rec.onstop = () => resolve(); });
      rec.start();
      await new Promise((r) => setTimeout(r, Math.min(30000, Math.max(3000, opts.durationMs))));
      if (rec.state !== "inactive") rec.stop();
      await done;
      const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
      if (blob.size > 0) out.audioUrl = (await uploadEvidence(blob, "audio", "sos-audio.webm")) || undefined;
    } catch {} finally { stream?.getTracks().forEach((t) => t.stop()); }
  }
  return out;
}
const QUICK_CALLS: { labelKey: KunciTeks; number: string }[] = [
  { labelKey: "monitoring.polisi", number: "110" },
  { labelKey: "monitoring.damkar", number: "113" },
  { labelKey: "monitoring.ambulans119", number: "119" },
];

// Nilai jenis darurat dikirim apa adanya ke server; hanya labelnya diterjemahkan.
const EMERGENCY_TYPE_KEYS: Record<SosEmergencyType, KunciTeks> = {
  "Darurat Umum": "monitoring.jenisDaruratUmum",
  "Pencurian / Penyusupan": "monitoring.jenisPencurian",
  "Kebakaran": "monitoring.jenisKebakaran",
  "Kecelakaan / Medis": "monitoring.jenisKecelakaan",
  "Perkelahian / Ancaman": "monitoring.jenisPerkelahian",
  "Lainnya": "monitoring.jenisLainnya",
};

function vibrate(pattern: number | number[]) {
  try { (navigator as unknown as { vibrate?: (p: number | number[]) => void })?.vibrate?.(pattern); } catch { /* ignore */ }
}

// Sirene lokal singkat (best-effort) agar ada bunyi alarm saat SOS ditekan.
export function playLocalSiren(durationMs = 4000) {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    const end = now + durationMs / 1000;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.7, now + 0.05);
    // sweep sirene naik-turun
    for (let t = 0; t < durationMs / 1000; t += 0.4) {
      osc.frequency.setValueAtTime(700, now + t);
      osc.frequency.linearRampToValueAtTime(1400, now + t + 0.2);
      osc.frequency.linearRampToValueAtTime(700, now + t + 0.4);
    }
    gain.gain.setValueAtTime(0.7, end - 0.1);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.start(now);
    osc.stop(end + 0.05);
    osc.onended = () => { try { ctx.close(); } catch {} };
  } catch {
    // ignore (autoplay policy / unsupported)
  }
}

export function SosHoldButton({ companyId, siteId, className, label = "SOS", compact, onTriggered, open: controlledOpen, onOpenChange, hideTrigger, immediate }: Props) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (v: boolean) => { if (controlledOpen === undefined) setUncontrolledOpen(v); onOpenChange?.(v); };
  const autoTriggeredRef = useRef(false);
  const { t } = useBahasa();

  const [config, setConfig] = useState<any>(null);
  const [emergencyType, setEmergencyType] = useState<SosEmergencyType>("Darurat Umum");
  const [note, setNote] = useState("");
  const [silentMode, setSilentMode] = useState(false);
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<SosTriggerResult | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [showCancel, setShowCancel] = useState(false);
  const timerRef = useRef<number | null>(null);
  const startRef = useRef<number>(0);
  const gpsTimerRef = useRef<number | null>(null);

  const holdSeconds = Math.max(1, Number(config?.holdSeconds || 3));

  useEffect(() => {
    if (!open) return;
    fetchSosConfig(siteId).then((c) => {
      setConfig(c);
      if (typeof c?.holdSeconds === "number") { /* config loaded */ }
    }).catch(() => {});
  }, [open, siteId]);

  useEffect(() => () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (gpsTimerRef.current) window.clearInterval(gpsTimerRef.current);
  }, []);

  useEffect(() => {
    if (!active?.id || !config?.gpsIntervalSeconds) return;
    if (gpsTimerRef.current) window.clearInterval(gpsTimerRef.current);
    const ms = Math.max(5, Number(config.gpsIntervalSeconds)) * 1000;
    gpsTimerRef.current = window.setInterval(() => {
      void sendSosLocationUpdate({ sosId: Number(active.id) }).catch(() => {});
    }, ms);
    return () => { if (gpsTimerRef.current) window.clearInterval(gpsTimerRef.current); };
  }, [active?.id, config?.gpsIntervalSeconds]);

  const clearHold = () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    setHolding(false);
    setProgress(0);
    setCountdown(null);
  };

  const beginHold = () => {
    if (sending || active) return;
    setError(null);
    setHolding(true);
    startRef.current = Date.now();
    vibrate(30);
    timerRef.current = window.setInterval(() => {
      const elapsed = (Date.now() - startRef.current) / 1000;
      const p = Math.min(1, elapsed / holdSeconds);
      setProgress(p);
      setCountdown(Math.max(0, Math.ceil(holdSeconds - elapsed)));
      if (p >= 1) {
        clearHold();
        vibrate([80, 40, 80]);
        void doTrigger();
      }
    }, 50);
  };

  const doTrigger = async () => {
    setSending(true);
    setError(null);
    // Alarm lokal langsung bunyi saat SOS ditekan (darurat). 
    try { playLocalSiren(5000); } catch {}
    try { vibrate([200, 80, 200, 80, 400]); } catch {}
    try {
      let evidencePhotoUrl: string | undefined;
      let evidenceAudioUrl: string | undefined;
      // 6.2: bukti otomatis (best-effort). Foto cepat sebelum trigger; audio direkam setelah trigger agar SOS tidak tertunda.
      if ((config?.allowPhoto ?? config?.autoPhoto)) {
        const evidence = await captureSosEvidence({ photo: true, audio: false, durationMs: 0 });
        evidencePhotoUrl = evidence.photoUrl;
      }
      const result = await triggerSosFromDevice({
        companyId,
        siteId,
        emergencyType,
        silentMode,
        note: note || undefined,
        ...(evidencePhotoUrl ? { evidencePhotoUrl } : {}),
      } as any);
      if ((config?.allowAudio ?? config?.autoAudio) && result?.id) {
        void (async () => {
          const late = await captureSosEvidence({ photo: false, audio: true, durationMs: 15000 });
          if (late.audioUrl) {
            try { await attachSosEvidence(Number(result.id), { evidenceAudioUrl: late.audioUrl }); } catch {}
          }
        })();
      }
      setActive(result);
      onTriggered?.(result);
    } catch (e) {
      const msg = e instanceof Error ? e.message : t("monitoring.gagalKirimSos");
      setError(msg + " " + t("monitoring.jikaInternetGagalBawah"));
    } finally {
      setSending(false);
    }
  };

  const doCancel = async () => {
    if (!active?.id) return;
    if (cancelReason.trim().length < 3) { setError(t("monitoring.alasanWajibDiisi")); return; }
    setSending(true);
    setError(null);
    try {
      await cancelSos(Number(active.id), cancelReason.trim());
      setActive(null);
      setShowCancel(false);
      setCancelReason("");
      setNote("");
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("monitoring.gagalBatalkanSos"));
    } finally {
      setSending(false);
    }
  };

  const closeResolved = async (closureStatus: "handled" | "false_alarm" | "forwarded_police" | "forwarded_fire" | "forwarded_medical") => {
    if (!active?.id) return;
    setSending(true);
    setError(null);
    try {
      await closeSos(Number(active.id), { closureStatus, note: note || undefined });
      setActive(null);
      setNote("");
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("monitoring.gagalTutupSos"));
    } finally {
      setSending(false);
    }
  };


  // Mode immediate: klik SOS langsung kirim darurat (tanpa konfirmasi/hold).
  const doTriggerRef = useRef(doTrigger);
  doTriggerRef.current = doTrigger;
  useEffect(() => {
    if (!open) { autoTriggeredRef.current = false; return; }
    if (!immediate) return;
    if (autoTriggeredRef.current || sending || active) return;
    autoTriggeredRef.current = true;
    void doTriggerRef.current();
  }, [open, immediate, sending, active]);
  const circumference = 2 * Math.PI * 46;
  const dashOffset = circumference * (1 - progress);

  return (
    <>
      {!hideTrigger ? (
        <button type="button" className={className} onClick={() => { setError(null); setOpen(true); }} aria-label={t("monitoring.bukaSosAria")}>
          {compact ? <><AlertTriangle className="h-4 w-4" /> <span>{label}</span></> : label}
        </button>
      ) : null}
      <Dialog open={open} onOpenChange={(v) => { if (!sending) { setOpen(v); if (!v) clearHold(); } }} title={t("monitoring.sosDaruratJudul")} description={immediate ? t("monitoring.sinyalDikirim") : t("monitoring.tahanDeskripsi")}>
        <div style={{ display: "grid", gap: 12 }}>
          {!active ? (
            immediate ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-center">
                <div className="mx-auto mb-3 flex h-20 w-20 items-center justify-center rounded-full bg-red-600 text-white shadow-lg">
                  {sending ? <ProgressRing ukuran={36} warna="currentColor" /> : <AlertTriangle className="h-9 w-9" />}
                </div>
                <p className="text-base font-bold text-red-800">{sending ? t("monitoring.mengirimSos") : (error ? t("monitoring.sosGagalDikirim") : t("monitoring.sosDarurat"))}</p>
                <p className="mt-1 text-xs text-red-700">{sending ? t("monitoring.alarmAktifGps") : (error ? t("monitoring.periksaKoneksi") : t("monitoring.menyiapkanSinyal"))}</p>
                {!sending && error ? (
                  <div className="mt-3 flex justify-center">
                    <Button size="sm" variant="destructive" onClick={() => { setError(null); autoTriggeredRef.current = false; void doTrigger(); }}>{t("monitoring.kirimUlangSos")}</Button>
                  </div>
                ) : null}
              </div>
            ) : (
            <>
              <div>
                <label className="text-xs font-medium">{t("monitoring.jenisDarurat")}</label>
                <select className="mt-1 w-full rounded-md border border-[var(--lp-line)] bg-[var(--lp-surface)] px-3 py-2 text-sm" value={emergencyType} onChange={(e) => setEmergencyType(e.target.value as SosEmergencyType)}>
                  {SOS_EMERGENCY_TYPES.map((jenis) => <option key={jenis} value={jenis}>{EMERGENCY_TYPE_KEYS[jenis] ? t(EMERGENCY_TYPE_KEYS[jenis]) : jenis}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium">{t("monitoring.catatanOpsional")}</label>
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("monitoring.contohPenyusup")} />
              </div>
              {config?.allowSilent ? (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={silentMode} onChange={(e) => setSilentMode(e.target.checked)} />
                  {t("monitoring.modeDiam")}
                </label>
              ) : null}
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-center">
                <p className="mb-2 text-sm font-medium text-red-800">{t("monitoring.tahanDetik", { n: holdSeconds })}</p>
                <button
                  type="button"
                  onPointerDown={beginHold}
                  onPointerUp={clearHold}
                  onPointerLeave={clearHold}
                  onPointerCancel={clearHold}
                  disabled={sending}
                  className="relative mx-auto flex h-28 w-28 select-none items-center justify-center rounded-full bg-red-600 text-white shadow-lg active:scale-[0.98] disabled:opacity-60"
                  style={{ touchAction: "none" }}
                  aria-label={t("monitoring.tahanAria")}
                >
                  <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 100 100" aria-hidden="true">
                    <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="8" />
                    <circle cx="50" cy="50" r="46" fill="none" stroke="white" strokeWidth="8" strokeDasharray={String(circumference)} strokeDashoffset={String(dashOffset)} />
                  </svg>
                  <span className="relative z-10 flex flex-col items-center font-bold">
                    {sending ? <ProgressRing ukuran={32} warna="currentColor" /> : <AlertTriangle className="h-8 w-8" />}
                    <span className="mt-1 text-lg">{holding && countdown !== null ? countdown : "SOS"}</span>
                  </span>
                </button>
                <p className="mt-2 text-xs text-red-700">{holding ? t("monitoring.terusTahan") : t("monitoring.countdownInfo")}</p>
              </div>
              <p className="text-[11px] text-[var(--lp-ink-soft)]">{t("monitoring.catatanWeb")}</p>
            </>
            )
          ) : (
            <>
              <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900">
                <p className="font-semibold">{active.message || t("monitoring.sosTerkirim")}</p>
                <p>{t("monitoring.tiketPenerima", { tiket: active.ticket_no || ("#" + active.id), n: active.recipient_count ?? active.recipients?.length ?? 0 })}</p>
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold">{t("monitoring.penerimaResponder")}</p>
                <div className="max-h-40 overflow-auto rounded border border-[var(--lp-line)]">
                  {(active.recipients || []).length === 0 ? (
                    <p className="p-2 text-xs text-[var(--lp-ink-soft)]">{t("monitoring.belumAdaPenerima")}</p>
                  ) : (
                    (active.recipients || []).map((r: any) => {
                      const distanceM = (typeof r.lat === "number" && typeof r.lng === "number" && typeof (active as any).lat === "number" && typeof (active as any).lng === "number")
                        ? Math.round(Math.hypot((r.lat - (active as any).lat) * 111320, (r.lng - (active as any).lng) * 111320 * Math.cos(((active as any).lat * Math.PI) / 180)))
                        : null;
                      return (
                      <div key={r.id} className="flex items-center justify-between gap-2 border-b border-[var(--lp-line)] px-2 py-1.5 text-xs last:border-b-0">
                        <div>
                          <div className="font-medium">{r.name}</div>
                          <div className="text-[var(--lp-ink-soft)]">{r.role} • {r.reason}{r.site_name ? (" • " + r.site_name) : ""}{distanceM !== null ? ` • ~${distanceM}m` : ""}</div>
                        </div>
                        <div className="text-right text-[11px] text-[var(--lp-ink-soft)]">{r.last_action || t("monitoring.menunggu")}</div>
                      </div>
                    );})
                  )}
                </div>
              </div>
              {showCancel ? (
                <div className="grid gap-2 rounded border border-amber-200 bg-amber-50 p-3">
                  <label className="text-xs font-medium text-amber-900">{t("monitoring.alasanPembatalan")}</label>
                  <Input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder={t("monitoring.contohAlarmPalsu")} />
                  <div className="flex gap-2">
                    <Button size="sm" variant="destructive" onClick={() => void doCancel()} disabled={sending}>{t("monitoring.konfirmasiBatal")}</Button>
                    <Button size="sm" variant="outline" onClick={() => setShowCancel(false)} disabled={sending}>{t("monitoring.kembali")}</Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setShowCancel(true)} disabled={sending}>{t("monitoring.batalkanSos")}</Button>
                  <Button size="sm" variant="secondary" onClick={() => void closeResolved("handled")} disabled={sending}>{t("monitoring.tandaiTertangani")}</Button>
                </div>
              )}
            </>
          )}

          <div className="border-t border-[var(--lp-line)] pt-3">
            <p className="mb-2 text-xs font-semibold">{t("monitoring.panggilanCepatSms")}</p>
            <div className="flex flex-wrap gap-2">
              {QUICK_CALLS.map((c) => (
                <a key={c.number} href={"tel:" + c.number} className="inline-flex items-center gap-1 rounded-md border border-[var(--lp-line)] px-2 py-1.5 text-xs font-medium hover:bg-[var(--lp-surface)]">
                  <Phone className="h-3.5 w-3.5" /> {t(c.labelKey)} {c.number}
                </a>
              ))}
              <a href={"sms:?&body=" + encodeURIComponent(t("monitoring.smsIsi"))} className="inline-flex items-center gap-1 rounded-md border border-[var(--lp-line)] px-2 py-1.5 text-xs font-medium hover:bg-[var(--lp-surface)]">
                {t("monitoring.smsDarurat")}
              </a>
            </div>
            <p className="mt-2 text-[11px] text-[var(--lp-ink-soft)]">{t("monitoring.jikaInternetGagalInfo")}</p>
          </div>

          {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
        </div>
      </Dialog>
    </>
  );
}

