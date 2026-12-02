export type IndonesiaTimezone = "WIB" | "WITA" | "WIT";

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
    new Intl.DateTimeFormat("id-ID", {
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

export const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  company_admin: "Admin Perusahaan",
  supervisor: "Supervisor / Danru",
  guard: "Petugas / Satpam",
  client: "Klien (Read-Only)",
};
