/**
 * Tukar shift: dialog pengajuan + bagian "Aturan & riwayat tukar shift".
 *
 * Aturan (ditegakkan SERVER, di sini hanya ditampilkan lebih awal):
 *  - Diajukan paling lambat H-n sebelum tanggal jadwal (setting
 *    `shift.tukar_min_hari`, bawaan H-1).
 *  - Petugas hanya menukar jadwalnya sendiri; pengelola shift boleh atas nama
 *    petugas.
 *  - Disetujui Danru/Admin → jadwal (termasuk hasil import) ikut berubah:
 *    kedua petugas saling bertukar shift, atau jadwal dipindah bila pengganti
 *    sedang libur.
 */
import React, { useMemo, useState } from "react";
import { ArrowLeftRight, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { useBahasa } from "@/lib/bahasa";
import "@/tukar-shift.css";

export interface RosterTukar {
  id: number;
  user_id: number;
  full_name: string;
  shift_code: string;
  shift_name: string;
  start_time: string;
  end_time: string;
  roster_date: string;
  site_name: string;
}

export interface SwapTukar {
  id: number;
  requester_name: string;
  target_name: string;
  roster_date: string;
  shift_name: string;
  site_name?: string | null;
  reason: string;
  status: string;
  approved_by_name?: string | null;
  requester_shift?: string | null;
  target_shift?: string | null;
}

function tambahHariIso(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function DialogTukarShift({
  open,
  onClose,
  rosters,
  personnel,
  userId,
  bolehKelola,
  minHari,
  hariIni,
  onAjukan,
  sedangKirim,
  galat,
}: {
  open: boolean;
  onClose: () => void;
  rosters: RosterTukar[];
  personnel: Array<{ id: number; full_name: string }>;
  userId: number | undefined;
  bolehKelola: boolean;
  minHari: number;
  hariIni: string;
  onAjukan: (v: { rosterId: number; targetUserId: number; reason: string }) => void;
  sedangKirim: boolean;
  galat: string | null;
}) {
  const { t } = useBahasa();
  const batas = tambahHariIso(hariIni, minHari);
  // Hanya jadwal yang masih boleh ditukar (≥ H-n) dan — untuk petugas —
  // jadwal miliknya sendiri.
  const pilihanJadwal = useMemo(
    () =>
      rosters
        .filter((r) => r.roster_date >= batas && (bolehKelola || r.user_id === userId))
        .sort((a, b) => a.roster_date.localeCompare(b.roster_date)),
    [rosters, batas, bolehKelola, userId],
  );
  const [rosterId, setRosterId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [alasan, setAlasan] = useState("");
  const jadwal = pilihanJadwal.find((r) => String(r.id) === rosterId) ?? pilihanJadwal[0];
  const kandidat = personnel.filter((p) => p.id !== jadwal?.user_id);
  const target = kandidat.find((p) => String(p.id) === targetId) ?? kandidat[0];
  const jadwalTarget = jadwal
    ? rosters.find((r) => r.user_id === target?.id && r.roster_date === jadwal.roster_date)
    : undefined;
  const labelShift = (r?: RosterTukar) =>
    r ? `${r.shift_name} (${r.start_time}–${r.end_time})` : t("shift.tukar.libur");

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title={t("shift.tukarShiftJudul")}>
      <div className="space-y-3 text-sm">
        <p className="lp-tukar-aturan-singkat">
          {minHari > 0 ? t("shift.tukar.aturanH", { n: minHari, tanggal: batas }) : t("shift.tukar.aturanH0")}
        </p>
        {galat ? (
          <p className="lp-tukar-galat" role="alert">
            {galat}
          </p>
        ) : null}
        {pilihanJadwal.length === 0 ? (
          <p className="lp-tukar-kosong">{t("shift.tukar.tidakAdaJadwal", { tanggal: batas })}</p>
        ) : (
          <>
            <div>
              <label className="mb-1 block font-medium">{t("shift.tukar.jadwalDitukar")}</label>
              <Select value={jadwal ? String(jadwal.id) : ""} onChange={(e) => setRosterId(e.target.value)}>
                {pilihanJadwal.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.roster_date} · {r.full_name} · {r.shift_name} ({r.start_time}–{r.end_time})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium">{t("shift.tukar.denganSiapa")}</label>
              <Select value={target ? String(target.id) : ""} onChange={(e) => setTargetId(e.target.value)}>
                {kandidat.map((p) => {
                  const rj = jadwal
                    ? rosters.find((r) => r.user_id === p.id && r.roster_date === jadwal.roster_date)
                    : undefined;
                  return (
                    <option key={p.id} value={p.id}>
                      {p.full_name} — {labelShift(rj)}
                    </option>
                  );
                })}
              </Select>
            </div>
            {jadwal && target ? (
              <div className="lp-tukar-pratinjau" aria-live="polite">
                <div>
                  <strong>{jadwal.full_name}</strong>
                  <span>{labelShift(jadwal)}</span>
                  <small>{t("shift.tukar.menjadi", { shift: labelShift(jadwalTarget) })}</small>
                </div>
                <ArrowLeftRight aria-hidden="true" />
                <div>
                  <strong>{target.full_name}</strong>
                  <span>{labelShift(jadwalTarget)}</span>
                  <small>{t("shift.tukar.menjadi", { shift: labelShift(jadwal) })}</small>
                </div>
              </div>
            ) : null}
            <div>
              <label className="mb-1 block font-medium">{t("shift.alasan")}</label>
              <Input placeholder={t("shift.alasanTukarPh")} value={alasan} onChange={(e) => setAlasan(e.target.value)} />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            {t("shift.batal")}
          </Button>
          <Button
            size="sm"
            disabled={!jadwal || !target || !alasan.trim() || sedangKirim}
            onClick={() =>
              jadwal && target && onAjukan({ rosterId: jadwal.id, targetUserId: target.id, reason: alasan.trim() })
            }
          >
            {t("shift.ajukan")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

const KELAS_STATUS: Record<string, string> = { pending: "is-tunggu", approved: "is-ok", rejected: "is-tolak" };

export function AturanTukarShift({
  swaps,
  minHari,
  bolehSetujui,
  onPutuskan,
  onAjukan,
  bolehAjukan,
}: {
  swaps: SwapTukar[];
  minHari: number;
  bolehSetujui: boolean;
  onPutuskan: (id: number, status: "approved" | "rejected") => void;
  onAjukan: () => void;
  bolehAjukan: boolean;
}) {
  const { t } = useBahasa();
  const labelStatus = (s: string) =>
    s === "approved" ? t("shift.statusDisetujui") : s === "rejected" ? t("shift.statusDitolak") : t("shift.statusMenunggu");
  return (
    <section className="lp-tukar" aria-labelledby="lp-tukar-judul">
      <header className="lp-tukar-head">
        <ArrowLeftRight aria-hidden="true" />
        <h2 id="lp-tukar-judul">{t("shift.tukar.judulAturan")}</h2>
      </header>
      <ol className="lp-tukar-aturan">
        <li>{minHari > 0 ? t("shift.tukar.aturan1", { n: minHari }) : t("shift.tukar.aturanH0")}</li>
        <li>{t("shift.tukar.aturan2")}</li>
        <li>{t("shift.tukar.aturan3")}</li>
        <li>{t("shift.tukar.aturan4")}</li>
      </ol>
      {bolehAjukan ? (
        <button type="button" className="lp-tukar-ajukan" onClick={onAjukan}>
          <ArrowLeftRight aria-hidden="true" /> {t("shift.tukar.ajukanBaru")}
        </button>
      ) : null}

      <p className="lp-tukar-sub">{t("shift.tukar.riwayat")}</p>
      {swaps.length === 0 ? (
        <p className="lp-tukar-kosong">{t("shift.tukar.belumAda")}</p>
      ) : (
        <ul className="lp-tukar-list">
          {swaps.map((sw) => (
            <li key={sw.id} className={`lp-tukar-item ${KELAS_STATUS[sw.status] ?? ""}`}>
              <div className="lp-tukar-item-atas">
                <span className="lp-tukar-tanggal">{sw.roster_date}</span>
                <span className="lp-tukar-status">{labelStatus(sw.status)}</span>
              </div>
              <div className="lp-tukar-pasangan">
                <div>
                  <strong>{sw.requester_name}</strong>
                  <small>{sw.requester_shift || sw.shift_name}</small>
                </div>
                <ArrowLeftRight aria-hidden="true" />
                <div>
                  <strong>{sw.target_name}</strong>
                  <small>{sw.target_shift || t("shift.tukar.libur")}</small>
                </div>
              </div>
              {sw.reason ? <p className="lp-tukar-alasan">“{sw.reason}”</p> : null}
              {sw.site_name ? <p className="lp-tukar-meta">{sw.site_name}</p> : null}
              {sw.approved_by_name ? (
                <p className="lp-tukar-meta">{t("shift.tukar.olehNama", { nama: sw.approved_by_name })}</p>
              ) : null}
              {bolehSetujui && sw.status === "pending" ? (
                <div className="lp-tukar-aksi">
                  <Button size="sm" onClick={() => onPutuskan(sw.id, "approved")}>
                    <Check className="h-3.5 w-3.5" /> {t("shift.setujui")}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onPutuskan(sw.id, "rejected")}>
                    <X className="h-3.5 w-3.5" /> {t("shift.tolak")}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
