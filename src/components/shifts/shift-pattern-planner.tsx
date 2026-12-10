import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarDays, CalendarRange, Check, Plus, RotateCcw, Sparkles, Users, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { jakartaDateIso } from "@/lib/format";
import {
  CUSTOM_PATTERN_ID,
  SHIFT_DEFS,
  SHIFT_PATTERNS,
  addDaysIso,
  generatePlan,
  mondayOf,
  patternWeeklyHours,
  periodDates,
  slotLabel,
  slotTone,
  type PatternSlot,
  type ShiftCode,
} from "@/lib/shift-patterns";
import { HARI_SINGKAT, labelTanggalSingkat } from "@/lib/tanggal-id";

interface Personnel {
  id: number;
  full_name: string;
  role: string;
  site_id: number;
}

interface ExistingRoster {
  user_id: number;
  roster_date: string;
  /** Lokasi roster. Dipakai menghitung kelengkapan jadwal per lokasi. */
  site_id?: number;
}

export interface BulkResult {
  created: number;
  updated: number;
  removed: number;
  skipped: number;
  locked: number;
}

/**
 * Panjang maksimal siklus pola kustom = 31, yaitu bulan terpanjang.
 * Dulu 28, yang membuat pola satu-bulan-penuh tidak mungkin dibuat untuk
 * Januari/Maret/Mei dan seterusnya (lihat catatan di bagian pola kustom).
 */
const MAKS_SIKLUS_KUSTOM = 31;

const CUSTOM_CHOICES: Array<{ slot: PatternSlot; label: string }> = [
  { slot: "PAGI", label: "Pagi 8j" },
  { slot: "SIANG", label: "Siang 8j" },
  { slot: "MALAM", label: "Malam 8j" },
  { slot: "P12", label: "Pagi 12j" },
  { slot: "M12", label: "Malam 12j" },
  { slot: null, label: "Libur" },
];

/** Urutan contoh untuk kartu pola; pola reguler ditampilkan Senin–Minggu. */
function previewSlots(p: { cycle?: PatternSlot[]; weekday?: PatternSlot[] }): PatternSlot[] {
  if (p.weekday) return [...p.weekday.slice(1), p.weekday[0]];
  return (p.cycle ?? []).slice(0, 14);
}

/**
 * Modul 5: label tanggal memakai satu-satunya sumber nama bulan Indonesia.
 * Dulu komponen ini punya salinan array bulannya sendiri, sehingga perbaikan
 * nama bulan di satu tempat tidak ikut ke sini.
 */
function dateLabel(iso: string) {
  return labelTanggalSingkat(iso);
}

export function ShiftPatternPlanner({
  open,
  onClose,
  sites,
  personnel,
  existingRosters,
  defaultSiteId,
  onApplied,
}: {
  open: boolean;
  onClose: () => void;
  sites: Array<{ id: number; name: string }>;
  personnel: Personnel[];
  existingRosters: ExistingRoster[];
  defaultSiteId: number | null;
  onApplied: (result: BulkResult) => void;
}) {
  const today = jakartaDateIso();
  const [mode, setMode] = useState<"week" | "month">("month");
  const [weekAnchor, setWeekAnchor] = useState(() => addDaysIso(mondayOf(today), 7));
  const [monthAnchor, setMonthAnchor] = useState(() => today.slice(0, 7));
  const [patternId, setPatternId] = useState(SHIFT_PATTERNS[0].id);
  const [customCycle, setCustomCycle] = useState<PatternSlot[]>(["PAGI", "PAGI", "SIANG", "SIANG", "MALAM", "MALAM", null, null]);
  const [siteId, setSiteId] = useState<number>(defaultSiteId ?? sites[0]?.id ?? 0);
  const [showAllPersonnel, setShowAllPersonnel] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [stagger, setStagger] = useState(true);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sitePersonnel = useMemo(
    () =>
      personnel
        .filter((p) => showAllPersonnel || p.site_id === siteId)
        .sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [personnel, siteId, showAllPersonnel],
  );

  // Ganti site: pilih otomatis semua personel di site tersebut.
  useEffect(() => {
    if (!open) return;
    setSelected(personnel.filter((p) => p.site_id === siteId).map((p) => p.id));
  }, [open, siteId, personnel]);

  // Sembunyikan tab bar selama perencana terbuka.
  useEffect(() => {
    if (!open) return;
    document.body.dataset.mapPicker = "open";
    return () => {
      delete document.body.dataset.mapPicker;
    };
  }, [open]);

  const pattern = SHIFT_PATTERNS.find((p) => p.id === patternId);
  const cycle = patternId === CUSTOM_PATTERN_ID ? customCycle : pattern?.cycle;
  const weekday = patternId === CUSTOM_PATTERN_ID ? undefined : pattern?.weekday;
  const idealCrew = pattern?.idealCrew ?? Math.max(1, new Set(customCycle.filter(Boolean)).size + 1);

  const dates = useMemo(
    () => periodDates(mode, mode === "week" ? weekAnchor : `${monthAnchor}-01`),
    [mode, weekAnchor, monthAnchor],
  );
  const crew = useMemo(
    () => personnel.filter((p) => selected.includes(p.id)).sort((a, b) => a.id - b.id),
    [personnel, selected],
  );
  const plan = useMemo(
    () => generatePlan({ dates, crewSize: crew.length, cycle, weekday, stagger }),
    [dates, crew.length, cycle, weekday, stagger],
  );

  const conflictCount = useMemo(() => {
    const ids = new Set(crew.map((c) => c.id));
    const dateSet = new Set(dates);
    return existingRosters.filter((r) => ids.has(r.user_id) && dateSet.has(r.roster_date)).length;
  }, [crew, dates, existingRosters]);

  /**
   * Modul 4 — kelengkapan jadwal.
   *
   * Hari yang belum punya satu pun jadwal di lokasi ini. Dibedakan dari
   * "libur": libur adalah keputusan, belum dijadwalkan adalah pekerjaan yang
   * belum selesai. Admin perlu melihat tanggal mana yang masih kosong SEBELUM
   * menyimpan, bukan setelah satpam mengeluh tidak punya jadwal.
   */
  const hariBelumDijadwalkan = useMemo(() => {
    // Hanya roster di lokasi yang sedang dijadwalkan. Jadwal lokasi lain tidak
    // membuat pos ini terjaga. site_id boleh kosong pada data lama.
    const terisi = new Set(
      existingRosters
        .filter((r) => r.site_id == null || r.site_id === siteId)
        .map((r) => r.roster_date),
    );
    return dates.filter((iso) => !terisi.has(iso));
  }, [dates, existingRosters, siteId]);

  /** Hari yang masih kosong SETELAH pola ini diterapkan. */
  const sisaKosong = useMemo(() => {
    if (!crew.length) return hariBelumDijadwalkan;
    const diisiPola = new Set(
      dates.filter((_, d) => plan.grid.some((baris) => baris[d] !== null)),
    );
    return hariBelumDijadwalkan.filter((iso) => !diisiPola.has(iso));
  }, [hariBelumDijadwalkan, dates, plan, crew.length]);

  if (!open) return null;

  const toggle = (id: number) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!crew.length) throw new Error("Pilih minimal satu personel.");
      if (!cycle?.length && !weekday) throw new Error("Pola belum diisi.");
      const entries = crew.flatMap((person, p) =>
        dates
          .map((date, d) => ({ userId: person.id, date, code: plan.grid[p][d] }))
          .filter((e) => e.code !== null || replaceExisting),
      );
      const shiftDefs = plan.usedCodes.map((code) => {
        const def = SHIFT_DEFS[code];
        return { code, name: def.name, start: def.start, end: def.end, hours: def.hours };
      });
      const result = await apiFetch<BulkResult>("/api/shifts/rosters/bulk", {
        method: "POST",
        body: JSON.stringify({
          siteId,
          shiftDefs,
          entries,
          replaceExisting,
          patternName: pattern?.name ?? "Pola kustom",
        }),
      });
      onApplied(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan jadwal.");
    } finally {
      setBusy(false);
    }
  };

  const weeklyHours = patternWeeklyHours({ cycle, weekday });
  const maxPersonHours = plan.hours.reduce((m, h) => Math.max(m, h.perWeek), 0);
  const isRotation = !weekday;

  return (
    <div className="lp-planner" role="dialog" aria-modal="true" aria-labelledby="lp-planner-title">
      <header className="lp-planner-top">
        <button type="button" className="lp-topbar-back" aria-label="Tutup" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
        <div className="lp-topbar-titlewrap">
          <h1 id="lp-planner-title" className="lp-topbar-title">Buat Jadwal Berpola</h1>
          <p className="lp-topbar-subtitle">Mingguan atau bulanan, sekali simpan</p>
        </div>
      </header>

      <div className="lp-planner-body">
        {/* 1. Periode */}
        <section className="lp-planner-section">
          <h2><span>1</span> Periode</h2>
          <div className="lp-planner-seg" role="radiogroup" aria-label="Periode jadwal">
            <button type="button" role="radio" aria-checked={mode === "week"} className={mode === "week" ? "is-active" : ""} onClick={() => setMode("week")}>
              <CalendarDays aria-hidden="true" /> Mingguan
            </button>
            <button type="button" role="radio" aria-checked={mode === "month"} className={mode === "month" ? "is-active" : ""} onClick={() => setMode("month")}>
              <CalendarRange aria-hidden="true" /> Bulanan
            </button>
          </div>
          {mode === "week" ? (
            <label className="lp-planner-field">
              <span>Minggu mulai (Senin)</span>
              <input type="date" value={weekAnchor} onChange={(e) => e.target.value && setWeekAnchor(mondayOf(e.target.value))} />
            </label>
          ) : (
            <label className="lp-planner-field">
              <span>Bulan</span>
              <input type="month" value={monthAnchor} onChange={(e) => e.target.value && setMonthAnchor(e.target.value)} />
            </label>
          )}
          <p className="lp-planner-hint">
            {dateLabel(dates[0])} – {dateLabel(dates[dates.length - 1])} · {dates.length} hari
          </p>
        </section>

        {/* 2. Pola */}
        <section className="lp-planner-section">
          <h2><span>2</span> Pola Shift</h2>
          <div className="lp-planner-patterns" role="radiogroup" aria-label="Pola shift">
            {SHIFT_PATTERNS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={patternId === p.id}
                className={`lp-planner-pattern ${patternId === p.id ? "is-active" : ""}`}
                onClick={() => setPatternId(p.id)}
              >
                <span className="lp-planner-pattern-head">
                  <strong>{p.name}</strong>
                  {p.recommended ? (
                    <em><Sparkles aria-hidden="true" /> {p.recommended}</em>
                  ) : null}
                </span>
                <span className="lp-planner-cycle" aria-label={`Urutan ${p.tagline}`}>
                  {previewSlots(p).map((slot, i) => (
                    <i key={i} className={`is-${slotTone(slot)}`}>{slotLabel(slot)}</i>
                  ))}
                </span>
                <span className="lp-planner-pattern-desc">{p.description}</span>
                <span className="lp-planner-pattern-meta">
                  ±{patternWeeklyHours(p)} jam/minggu · ideal {p.idealCrew} orang/pos
                </span>
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={patternId === CUSTOM_PATTERN_ID}
              className={`lp-planner-pattern ${patternId === CUSTOM_PATTERN_ID ? "is-active" : ""}`}
              onClick={() => setPatternId(CUSTOM_PATTERN_ID)}
            >
              <span className="lp-planner-pattern-head">
                <strong>Pola Kustom</strong>
              </span>
              <span className="lp-planner-pattern-desc">Susun sendiri urutan shift dan libur sesuai kebutuhan pos.</span>
            </button>
          </div>

          {patternId === CUSTOM_PATTERN_ID ? (
            <div className="lp-planner-custom">
              <div className="lp-planner-cycle lp-planner-cycle--lg" aria-label="Urutan pola kustom">
                {customCycle.length ? (
                  customCycle.map((slot, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`is-${slotTone(slot)}`}
                      aria-label={`Hapus urutan ke-${i + 1}`}
                      onClick={() => setCustomCycle((prev) => prev.filter((_, idx) => idx !== i))}
                    >
                      {slotLabel(slot)}
                    </button>
                  ))
                ) : (
                  <small>Ketuk tombol di bawah untuk menyusun pola.</small>
                )}
              </div>
              <div className="lp-planner-chips">
                {CUSTOM_CHOICES.map((choice) => (
                  <button
                    key={choice.label}
                    type="button"
                    className={`is-${slotTone(choice.slot)}`}
                    disabled={customCycle.length >= MAKS_SIKLUS_KUSTOM}
                    onClick={() =>
                      setCustomCycle((prev) =>
                        prev.length < MAKS_SIKLUS_KUSTOM ? [...prev, choice.slot] : prev,
                      )
                    }
                  >
                    <Plus aria-hidden="true" /> {choice.label}
                  </button>
                ))}
                <button type="button" className="is-reset" onClick={() => setCustomCycle([])}>
                  <RotateCcw aria-hidden="true" /> Ulang
                </button>
              </div>
              {/*
                Modul 4 — AKAR MASALAH "jadwal hanya 28 hari".
                Batas lama 28 slot membuat pola kustom untuk bulan 31 hari
                mustahil: ketukan ke-29 sampai ke-31 tidak melakukan apa pun
                DAN tidak memberi pesan, sehingga siklus berhenti di 28 lalu
                generatePlan mengulanginya dari hari ke-29. Admin melihat
                jadwalnya "hanya 28 hari". Batas sekarang 31 (bulan terpanjang),
                tombol dimatikan saat penuh, dan panjang siklus selalu terlihat.
              */}
              <p className="lp-planner-hint">
                Panjang siklus: <strong>{customCycle.length}</strong> hari (maksimal{" "}
                {MAKS_SIKLUS_KUSTOM} hari = bulan terpanjang).
                {customCycle.length >= MAKS_SIKLUS_KUSTOM
                  ? " Batas tercapai — hapus satu slot dulu bila ingin menggantinya."
                  : customCycle.length > 0 && customCycle.length < dates.length
                    ? ` Siklus ini akan diulang dari awal pada hari ke-${customCycle.length + 1}.`
                    : ""}
              </p>
              <p className="lp-planner-hint">Ketuk kotak urutan untuk menghapusnya. Siklus {customCycle.length} hari.</p>
            </div>
          ) : null}
        </section>

        {/* 3. Site & personel */}
        <section className="lp-planner-section">
          <h2><span>3</span> Site &amp; Personel</h2>
          <label className="lp-planner-field">
            <span>Site / pos</span>
            <select value={siteId} onChange={(e) => setSiteId(Number(e.target.value))}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          <div className="lp-planner-crew-head">
            <span><Users aria-hidden="true" /> {crew.length} dipilih · ideal {idealCrew} orang</span>
            <button type="button" onClick={() => setShowAllPersonnel((v) => !v)}>
              {showAllPersonnel ? "Hanya site ini" : "Semua site"}
            </button>
          </div>
          {sitePersonnel.length ? (
            <ul className="lp-planner-crew">
              {sitePersonnel.map((p) => {
                const on = selected.includes(p.id);
                return (
                  <li key={p.id}>
                    <button type="button" className={on ? "is-on" : ""} aria-pressed={on} onClick={() => toggle(p.id)}>
                      <span className="lp-planner-check" aria-hidden="true">{on ? <Check /> : null}</span>
                      <span className="lp-planner-crew-name">{p.full_name}</span>
                      <small>{p.role === "supervisor" ? "Danru" : "Anggota"}</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="lp-planner-hint">Belum ada personel di site ini. Ketuk “Semua site”.</p>
          )}
          <label className="lp-planner-switch">
            <input type="checkbox" checked={stagger} onChange={(e) => setStagger(e.target.checked)} disabled={!isRotation} />
            <span>
              <strong>Geser rotasi antar personel</strong>
              <small>Tiap orang mulai di titik siklus berbeda agar semua shift terisi setiap hari.</small>
            </span>
          </label>
          <label className="lp-planner-switch">
            <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
            <span>
              <strong>Timpa jadwal yang sudah ada</strong>
              <small>
                {conflictCount
                  ? `${conflictCount} jadwal lama di periode ini akan ${replaceExisting ? "diganti" : "dilewati"}.`
                  : "Tidak ada jadwal lama yang bentrok."}
              </small>
            </span>
          </label>
        </section>

        {/* 4. Pratinjau */}
        <section className="lp-planner-section">
          <h2><span>4</span> Pratinjau</h2>
          <div className="lp-planner-stats">
            <div><strong>{weeklyHours}</strong><small>jam/minggu (pola)</small></div>
            <div className={plan.gapDays.length ? "is-warn" : "is-ok"}>
              <strong>{isRotation ? plan.gapDays.length : "–"}</strong>
              <small>hari shift kosong</small>
            </div>
            <div className={maxPersonHours > 56 ? "is-danger" : maxPersonHours > 40 ? "is-warn" : "is-ok"}>
              <strong>{maxPersonHours}</strong>
              <small>jam/mgg tertinggi</small>
            </div>
          </div>
          {isRotation && crew.length && plan.gapDays.length ? (
            <p className="lp-planner-alert">
              <AlertTriangle aria-hidden="true" />
              Ada {plan.gapDays.length} hari dengan shift tanpa penjaga. Tambah personel sampai {idealCrew} orang atau aktifkan geser rotasi.
            </p>
          ) : null}
          {maxPersonHours > 40 ? (
            <p className="lp-planner-alert is-soft">
              <AlertTriangle aria-hidden="true" />
              Melebihi 40 jam/minggu: kelebihan jam dihitung lembur (UU Ketenagakerjaan, maks. lembur 18 jam/minggu).
            </p>
          ) : null}
          {/*
            Modul 4 - kelengkapan jadwal. Hari yang belum dijadwalkan ditulis
            apa adanya; tidak disamakan dengan libur.
          */}
          {hariBelumDijadwalkan.length ? (
            <p className={`lp-planner-alert ${sisaKosong.length ? "" : "is-soft"}`}>
              <AlertTriangle aria-hidden="true" />
              {sisaKosong.length === 0
                ? `${hariBelumDijadwalkan.length} hari masih "Belum dijadwalkan", dan pola ini mengisi semuanya.`
                : `${sisaKosong.length} dari ${dates.length} hari tetap "Belum dijadwalkan" setelah pola ini: ` +
                  `${sisaKosong.slice(0, 8).map((iso) => Number(iso.slice(8))).join(", ")}` +
                  `${sisaKosong.length > 8 ? `, dan ${sisaKosong.length - 8} hari lain` : ""}. ` +
                  "Tambah personel atau buat jadwal terpisah untuk hari itu."}
            </p>
          ) : null}

          {crew.length ? (
            <>
              <div className="lp-planner-grid-wrap">
                <table className="lp-planner-grid">
                  <caption className="lp-planner-grid-cap">
                    Jadwal {dates.length} hari · {dateLabel(dates[0])} – {dateLabel(dates[dates.length - 1])}.
                    Geser ke samping untuk melihat seluruh tanggal.
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Personel</th>
                      {dates.map((iso) => {
                        const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
                        return (
                          <th key={iso} scope="col" className={dow === 0 ? "is-sun" : ""}>
                            <small>{HARI_SINGKAT[dow]}</small>
                            {Number(iso.slice(8))}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {crew.map((person, p) => (
                      <tr key={person.id}>
                        <th scope="row">
                          <span>{person.full_name}</span>
                          <small className={plan.hours[p].perWeek > 56 ? "is-danger" : plan.hours[p].perWeek > 40 ? "is-warn" : ""}>
                            ±{plan.hours[p].perWeek} j/mgg
                          </small>
                        </th>
                        {plan.grid[p].map((slot, d) => (
                          <td key={dates[d]}>
                            <i className={`is-${slotTone(slot)}`}>{slotLabel(slot)}</i>
                          </td>
                        ))}
                      </tr>
                    ))}
                    {isRotation ? (
                      <tr className="lp-planner-coverage">
                        <th scope="row"><span>Terisi</span></th>
                        {plan.coverage.map((c, d) => (
                          <td key={dates[d]} className={plan.gapDays.includes(d) ? "is-gap" : ""}>
                            {Object.values(c).reduce((a, b) => a + (b ?? 0), 0)}
                          </td>
                        ))}
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              <p className="lp-planner-hint">
                Pratinjau {dates.length} kolom tanggal, dari {dateLabel(dates[0])} sampai{" "}
                {dateLabel(dates[dates.length - 1])}.
              </p>
            </>
          ) : (
            <p className="lp-planner-hint">Pilih personel untuk melihat pratinjau.</p>
          )}
          <div className="lp-planner-legend">
            {(Object.keys(SHIFT_DEFS) as ShiftCode[])
              .filter((code) => plan.usedCodes.includes(code))
              .map((code) => (
                <span key={code}>
                  <i className={`is-${slotTone(code)}`}>{slotLabel(code)}</i>
                  {SHIFT_DEFS[code].name} {SHIFT_DEFS[code].start}–{SHIFT_DEFS[code].end}
                </span>
              ))}
            <span><i className="is-libur">L</i>Libur</span>
          </div>
        </section>

        {error ? <p className="lp-planner-alert" role="alert"><AlertTriangle aria-hidden="true" /> {error}</p> : null}
      </div>

      <footer className="lp-planner-foot">
        <button type="button" className="lp-planner-cancel" onClick={onClose}>Batal</button>
        <button type="button" className="lp-planner-apply" onClick={() => void apply()} disabled={busy || !crew.length}>
          {busy ? "Menyimpan…" : `Terapkan ke ${crew.length} personel`}
        </button>
      </footer>
    </div>
  );
}
