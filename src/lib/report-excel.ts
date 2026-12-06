import { evidenceSrc, type ReportDocument } from "@/lib/report-pdf";

type Cell = string | number;

export interface ReportSheet {
  name: string;
  /** Baris kop (judul, periode) sebelum tabel. */
  preamble: Cell[][];
  headers: string[];
  rows: Cell[][];
  /** Indeks kolom yang berisi tautan foto bukti. */
  linkColumn?: number;
}

const INVALID_SHEET_CHARS = /[\\/?*[\]:]/g;

function uniqueSheetName(name: string, used: Set<string>): string {
  const base = name.replace(INVALID_SHEET_CHARS, " ").trim().slice(0, 31) || "Sheet";
  let candidate = base;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${n})`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    n += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

const cell = (value: string | number | null | undefined): Cell =>
  typeof value === "number" ? value : String(value ?? "");

/** Susunan sheet Excel. Dipakai untuk file .xlsx dan pratinjau di layar. */
export function buildReportSheets(doc: ReportDocument): ReportSheet[] {
  const used = new Set<string>();
  const preamble = (sub: string): Cell[][] => [
    ["CAKRA GUARD"],
    [doc.title],
    [`Periode: ${doc.period}`],
    ...(doc.organization ? [[doc.organization] as Cell[]] : []),
    [sub],
  ];
  const sheets: ReportSheet[] = [];

  sheets.push({
    name: uniqueSheetName("Ringkasan", used),
    preamble: [
      ...preamble("Ringkasan laporan"),
      ...(doc.generatedAt ? [[`Dicetak: ${doc.generatedAt}`] as Cell[]] : []),
    ],
    headers: ["Keterangan", "Nilai", "Detail"],
    rows: (doc.summary || []).map((item) => [cell(item.label), cell(item.value), cell(item.detail)]),
  });

  for (const section of doc.sections) {
    sheets.push({
      name: uniqueSheetName(section.title.replace(/^Rekap\s+/i, ""), used),
      preamble: preamble(section.note ? `${section.title} - ${section.note}` : section.title),
      headers: section.headers,
      rows: section.rows.map((row) => row.map(cell)),
    });
  }

  if (doc.evidence?.length) {
    sheets.push({
      name: uniqueSheetName("Bukti Foto", used),
      preamble: preamble("Lampiran bukti foto (evidence) - klik tautan untuk membuka foto"),
      headers: ["No", "Kategori", "Keterangan", "Tautan Foto"],
      rows: doc.evidence.map((item, index) => [index + 1, item.group, item.caption, evidenceSrc(item.url)]),
      linkColumn: 3,
    });
  }
  return sheets;
}

export async function createReportWorkbook(doc: ReportDocument): Promise<Blob> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  workbook.Props = { Title: doc.title, Author: "Cakra Guard", Company: "Cakra Guard" };

  for (const sheet of buildReportSheets(doc)) {
    const aoa: Cell[][] = [...sheet.preamble, [], sheet.headers, ...sheet.rows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const headerRow = sheet.preamble.length + 1;

    // Lebar kolom otomatis berdasarkan isi terpanjang.
    ws["!cols"] = sheet.headers.map((header, col) => {
      const longest = Math.max(
        header.length,
        ...sheet.rows.slice(0, 500).map((row) => String(row[col] ?? "").length),
      );
      return { wch: Math.min(60, Math.max(10, longest + 2)) };
    });
    // Judul kop digabung selebar tabel.
    const lastCol = Math.max(0, sheet.headers.length - 1);
    ws["!merges"] = sheet.preamble.map((_, r) => ({ s: { r, c: 0 }, e: { r, c: lastCol } }));
    ws["!autofilter"] = {
      ref: XLSX.utils.encode_range({
        s: { r: headerRow, c: 0 },
        e: { r: headerRow + Math.max(sheet.rows.length, 1), c: lastCol },
      }),
    };

    if (sheet.linkColumn !== undefined) {
      sheet.rows.forEach((row, index) => {
        const address = XLSX.utils.encode_cell({ r: headerRow + 1 + index, c: sheet.linkColumn! });
        const target = String(row[sheet.linkColumn!] ?? "");
        if (ws[address] && target) {
          ws[address].l = { Target: target, Tooltip: "Buka foto bukti" };
        }
      });
    }
    XLSX.utils.book_append_sheet(workbook, ws, sheet.name);
  }

  const buffer = XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
  return new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
