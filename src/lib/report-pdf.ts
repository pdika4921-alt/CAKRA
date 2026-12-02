export interface ReportPdfSection {
  title: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
  /** Bobot lebar kolom relatif. Default semua kolom sama. */
  weights?: number[];
}

function pdfSafe(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u00b7/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, "...")
    // Helvetica standar jsPDF mendukung WinAnsi/Latin-1.
    .replace(/[^\x20-\x7e\u00a0-\u00ff]/g, "");
}

export async function createReportPdf(options: {
  title: string;
  period: string;
  sections: ReportPdfSection[];
  subtitle?: string;
}): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 18;
  let y = 0;

  const drawPageHeader = (withTitle = false) => {
    doc.setFillColor(23, 48, 95);
    doc.rect(0, 0, pageWidth, 8, "F");
    if (withTitle) {
      doc.setTextColor(23, 48, 95);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text("CAKRA GUARD", marginX, 20);
      doc.setFontSize(11);
      doc.text(pdfSafe(options.title), marginX, 27);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(90, 103, 125);
      doc.text(`Periode: ${pdfSafe(options.period)}`, marginX, 33);
      if (options.subtitle) doc.text(pdfSafe(options.subtitle), marginX, 38);
      y = options.subtitle ? 45 : 41;
    } else {
      doc.setTextColor(90, 103, 125);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.text(pdfSafe(options.title), marginX, 14);
      y = 20;
    }
    doc.setTextColor(23, 48, 95);
  };

  const ensureSpace = (height: number) => {
    if (y + height <= bottomLimit) return;
    doc.addPage();
    drawPageHeader(false);
  };

  const drawSectionHeader = (section: ReportPdfSection, weights: number[]) => {
    ensureSpace(20);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(23, 48, 95);
    doc.text(pdfSafe(section.title), marginX, y);
    y += 5;

    const widths = columnWidths(contentWidth, weights);
    doc.setFillColor(237, 242, 252);
    doc.rect(marginX, y - 3.2, contentWidth, 6.2, "F");
    doc.setFontSize(7.5);
    doc.setTextColor(45, 64, 94);
    let x = marginX + 1.5;
    section.headers.forEach((header, index) => {
      doc.text(pdfSafe(header), x, y + 1, { maxWidth: widths[index] - 3 });
      x += widths[index];
    });
    y += 7;
    return widths;
  };

  const drawRow = (cells: Array<string | number | null | undefined>, widths: number[]) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    const lines = cells.map((cell, index) =>
      doc.splitTextToSize(pdfSafe(cell), Math.max(8, widths[index] - 3)) as string[],
    );
    const maxLines = Math.max(1, ...lines.map((line) => line.length));
    const rowHeight = maxLines * 3.7 + 3;
    if (y + rowHeight > bottomLimit) {
      doc.addPage();
      drawPageHeader(false);
      // Header kolom diulang agar tabel tetap terbaca.
      doc.setFillColor(237, 242, 252);
      doc.rect(marginX, y - 3.2, contentWidth, 6.2, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(45, 64, 94);
      let hx = marginX + 1.5;
      const headers = currentHeaders;
      headers.forEach((header, index) => {
        doc.text(pdfSafe(header), hx, y + 1, { maxWidth: widths[index] - 3 });
        hx += widths[index];
      });
      y += 7;
      doc.setFont("helvetica", "normal");
      doc.setTextColor(23, 48, 95);
    }

    let x = marginX + 1.5;
    doc.setTextColor(35, 49, 72);
    lines.forEach((cellLines, index) => {
      doc.text(cellLines, x, y + 1);
      x += widths[index];
    });
    y += rowHeight;
    doc.setDrawColor(222, 230, 242);
    doc.line(marginX, y - 2.2, marginX + contentWidth, y - 2.2);
  };

  let currentHeaders: string[] = [];
  drawPageHeader(true);

  for (const section of options.sections) {
    const weights =
      section.weights && section.weights.length === section.headers.length
        ? section.weights
        : section.headers.map(() => 1);
    const widths = drawSectionHeader(section, weights);
    currentHeaders = section.headers;
    if (!section.rows.length) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text("Tidak ada data pada periode ini.", marginX + 1.5, y);
      y += 9;
      continue;
    }
    for (const row of section.rows) {
      drawRow(row, widths);
    }
    y += 4;
  }

  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(120, 132, 150);
    doc.text(
      `Cakra Guard - ${pdfSafe(options.title)} - Halaman ${page}/${totalPages}`,
      marginX,
      pageHeight - 9,
    );
  }

  return doc.output("blob");
}

function columnWidths(contentWidth: number, weights: number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + Math.max(0.1, weight), 0);
  return weights.map((weight) => (Math.max(0.1, weight) / total) * contentWidth);
}
