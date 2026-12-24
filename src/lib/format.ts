import { localeAktif, t, type KunciTeks } from "./bahasa";
export type IndonesiaTimezone = "WIB" | "WITA" | "WIT";

/** Tanggal YYYY-MM-DD menurut WIB (sama dengan attendance_date di server). */
export function jakartaDateIso(offsetDays = 0): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(Date.now() + offsetDays * 86_400_000));
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

/**
 * Status absensi milik user: sesi aktif (masuk belum keluar, hari ini atau
 * kemarin untuk shift malam) dan log hari ini.
 */
export function findMyAttendance<
  T extends { user_id: number; attendance_date: string; check_in_at?: string | null; check_out_at?: string | null },
>(logs: T[] | undefined, userId: number | undefined) {
  const today = jakartaDateIso();
  const yesterday = jakartaDateIso(-1);
  const mine = (logs || []).filter((log) => log.user_id === userId);
  const active = mine.find(
    (log) =>
      (log.attendance_date === today || log.attendance_date === yesterday) &&
      log.check_in_at &&
      !log.check_out_at,
  );
  const todayLog = active ?? mine.find((log) => log.attendance_date === today);
  return {
    log: todayLog,
    hasActiveSession: Boolean(active),
    hasCheckedOutToday: Boolean(!active && todayLog?.check_in_at && todayLog?.check_out_at),
  };
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function formatTimestampTz(
  isoOrSql: string | null | undefined,
  tz: IndonesiaTimezone = "WIB",
  /** Dokumen resmi (PDF/Excel) memaksa "id-ID"; tampilan mengikuti bahasa aktif. */
  locale: string = localeAktif(),
): string {
  if (!isoOrSql) return "-";
  const normalized = isoOrSql.includes("T")
    ? isoOrSql
    : isoOrSql.replace(" ", "T") + "Z";
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return isoOrSql;

  const tzMap: Record<IndonesiaTimezone, string> = {
    WIB: "Asia/Jakarta",
    WITA: "Asia/Makassar",
    WIT: "Asia/Jayapura",
  };
  return (
    new Intl.DateTimeFormat(locale, {
      timeZone: tzMap[tz],
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d) + ` ${tz}`
  );
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
) {
  const escape = (val: string | number | null | undefined) => {
    const s = String(val ?? "").replace(/"/g, '""');
    return `"${s}"`;
  };
  const csv = [headers.map(escape).join(","), ...rows.map((r) => r.map(escape).join(","))].join(
    "\n",
  );
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Label peran mengikuti bahasa aktif: tiap properti adalah getter sehingga
 * dibaca ulang saat komponen merender (komponen pemakai sudah useBahasa()).
 */
export const ROLE_LABELS: Record<string, string> = Object.defineProperties(
  {} as Record<string, string>,
  Object.fromEntries(
    (["super_admin", "owner", "company_admin", "supervisor", "guard", "client", "pemantau"] as const).map((r) => [
      r,
      { enumerable: true, get: () => t(`umum.peran.${r}` as KunciTeks) },
    ]),
  ),
);

/**
 * Waktu ringkas untuk daftar percakapan: jam saja bila hari ini
 * ("10.46"), selain itu tanggal pendek ("08 Des").
 *
 * Dipakai agar kolom waktu tidak memakan lebar baris sehingga nama grup
 * tidak cepat terpotong. Zona waktu mengikuti pilihan perusahaan, sama
 * seperti formatTimestampTz.
 */
export function formatTimestampRingkasTz(
  isoOrSql: string | null | undefined,
  tz: IndonesiaTimezone = "WIB",
): string {
  if (!isoOrSql) return "";
  const normalized = isoOrSql.includes("T")
    ? isoOrSql
    : isoOrSql.replace(" ", "T") + "Z";
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return "";
  const zona = { WIB: "Asia/Jakarta", WITA: "Asia/Makassar", WIT: "Asia/Jayapura" }[tz];
  const loc = localeAktif();
  const kunciHari = new Intl.DateTimeFormat("id-ID", {
    timeZone: zona,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  if (kunciHari.format(d) === kunciHari.format(new Date())) {
    return new Intl.DateTimeFormat(loc, {
      timeZone: zona,
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  }
  return new Intl.DateTimeFormat(loc, {
    timeZone: zona,
    day: "2-digit",
    month: "short",
  }).format(d);
}
