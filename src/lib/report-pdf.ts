import logoUrl from "@/assets/images/logo-cakra.png";
import { apiUrl, mediaUrl } from "@/lib/api-base";

export interface ReportPdfSection {
  title: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
  /** Bobot lebar kolom relatif. Default semua kolom sama. */
  weights?: number[];
  /** Keterangan singkat di bawah judul bagian. */
  note?: string;
}

export interface ReportSummaryItem {
  label: string;
  value: string | number;
  detail?: string;
}

/** Foto bukti (evidence) yang dilampirkan di akhir laporan. */
export interface ReportEvidence {
  /** Path upload (/uploads/...) atau URL lengkap. */
  url: string;
  caption: string;
  /** Kelompok lampiran, mis. "Patroli" / "Insiden". */
  group: string;
}

export interface ReportDocument {
  title: string;
  period: string;
  subtitle?: string;
  /** Nama perusahaan / site yang tampil di kop laporan. */
  organization?: string;
  generatedAt?: string;
  summary?: ReportSummaryItem[];
  sections: ReportPdfSection[];
  evidence?: ReportEvidence[];
}

/** Batas foto yang disematkan ke PDF agar ukuran file tetap wajar. */
export const MAX_PDF_EVIDENCE = 60;

const BRAND = { r: 127, g: 29, b: 29 }; // merah marun Cakra
const GOLD = { r: 196, g: 154, b: 56 };
const INK = { r: 30, g: 41, b: 59 };
const SOFT = { r: 100, g: 116, b: 139 };

export function pdfSafe(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/ /g, " ")
    .replace(/[–—]/g, "-")
    .replace(/·/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    // Helvetica standar jsPDF mendukung WinAnsi/Latin-1.
    .replace(/[^\x20-\x7e -ÿ]/g, "");
}

/** URL foto bukti yang bisa dibuka dari web maupun APK. */
export function evidenceSrc(url: string): string {
  return /^(https?:|data:|blob:)/.test(url) ? url : mediaUrl(url);
}

/**
 * Alamat cadangan foto bukti. `mediaUrl` mengarahkan /uploads/ ke
 * /api/uploads/ (agar lolos proxy Nginx yang hanya mem-proxy /api/), tetapi
 * pada sebagian pemasangan justru jalur /uploads/ yang dilayani. Saat PDF
 * dibuat, kedua jalur dicoba agar satu konfigurasi yang keliru tidak membuat
 * lampiran foto kosong.
 */
function evidenceSrcCandidates(url: string): string[] {
  const primary = evidenceSrc(url);
  const candidates = [primary];
  if (/^\/uploads\//.test(url)) {
    const direct = apiUrl(url);
    if (direct && direct !== primary) candidates.push(direct);
  }
  return candidates;
}

interface LoadedImage {
  dataUrl: string;
  width: number;
  height: number;
  format: "JPEG" | "PNG";
}

/**
 * Muat gambar lewat fetch (bukan <img crossOrigin>) agar canvas tidak
 * "tainted", lalu perkecil supaya PDF tidak membengkak.
 */
export async function loadImage(
  src: string,
  options: { maxSize?: number; format?: "JPEG" | "PNG"; quality?: number } = {},
): Promise<LoadedImage | null> {
  const { maxSize = 1000, format = "JPEG", quality = 0.78 } = options;
  try {
    // `cache: "reload"` menembus entri cache yang tersimpan tanpa header CORS
    // (mis. hasil permintaan <img> pada pratinjau laporan). Tanpa ini, respons
    // lama yang tidak membawa Access-Control-Allow-Origin ikut dipakai ulang
    // dan fetch() diblokir browser sehingga foto gagal masuk PDF.
    const response = await fetch(src, { credentials: "omit", cache: "reload" });
    if (!response.ok) return null;
    const blob = await response.blob();
    if (blob.type && !blob.type.startsWith("image/")) return null;
    if (blob.size === 0) return null;
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Gambar tidak dapat dibaca"));
        el.src = objectUrl;
      });
      const scale = Math.min(1, maxSize / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      if (format === "JPEG") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl =
        format === "JPEG" ? canvas.toDataURL("image/jpeg", quality) : canvas.toDataURL("image/png");
      return { dataUrl, width, height, format };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

/**
 * Muat satu foto bukti, mencoba setiap alamat cadangan sampai berhasil.
 * Dipakai lampiran PDF agar foto tidak hilang hanya karena satu jalur URL
 * (mis. /api/uploads/) tidak dilayani di pemasangan tertentu.
 */
export async function loadEvidenceImage(
  url: string,
  options: { maxSize?: number } = {},
): Promise<LoadedImage | null> {
  for (const candidate of evidenceSrcCandidates(url)) {
    const image = await loadImage(candidate, options);
    if (image) return image;
  }
  return null;
}

let logoCache: Promise<LoadedImage | null> | null = null;
export function loadCakraLogo(): Promise<LoadedImage | null> {
  if (!logoCache) {
    logoCache = loadImage(logoUrl, { maxSize: 360, format: "PNG" }).then((logo) => {
      if (!logo) logoCache = null;
      return logo;
    });
  }
  return logoCache;
}

export { logoUrl as cakraLogoUrl };

export async function createReportPdf(
  options: ReportDocument,
  hooks: { onProgress?: (message: string) => void } = {},
): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 18;
  let y = 0;

  hooks.onProgress?.("Memuat logo...");
  const logo = await loadCakraLogo();
  const logoRatio = logo ? logo.height / logo.width : 0.91;

  const setColor = (c: { r: number; g: number; b: number }) => doc.setTextColor(c.r, c.g, c.b);

  /** Kop surat halaman pertama: logo Cakra di atas judul laporan. */
  const drawLetterhead = () => {
    doc.setFillColor(BRAND.r, BRAND.g, BRAND.b);
    doc.rect(0, 0, pageWidth, 5, "F");
    doc.setFillColor(GOLD.r, GOLD.g, GOLD.b);
    doc.rect(0, 5, pageWidth, 1, "F");

    const logoW = 24;
    const logoH = logoW * logoRatio;
    const top = 11;
    if (logo) doc.addImage(logo.dataUrl, logo.format, marginX, top, logoW, logoH);
    const textX = marginX + logoW + 5;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(17);
    setColor(BRAND);
    doc.text("CAKRA GUARD", textX, top + 6);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    setColor(SOFT);
    doc.text("Sistem Patroli & Manajemen Keamanan", textX, top + 11);
    if (options.organization) {
      doc.setFont("helvetica", "bold");
      setColor(INK);
      doc.text(pdfSafe(options.organization), textX, top + 16, { maxWidth: contentWidth - logoW - 5 });
    }
    const lineY = Math.max(top + logoH, top + 19) + 3;
    doc.setDrawColor(BRAND.r, BRAND.g, BRAND.b);
    doc.setLineWidth(0.7);
    doc.line(marginX, lineY, marginX + contentWidth, lineY);
    doc.setDrawColor(GOLD.r, GOLD.g, GOLD.b);
    doc.setLineWidth(0.3);
    doc.line(marginX, lineY + 1.2, marginX + contentWidth, lineY + 1.2);
    doc.setLineWidth(0.2);

    let ty = lineY + 9;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    setColor(INK);
    doc.text(pdfSafe(options.title).toUpperCase(), pageWidth / 2, ty, { align: "center" });
    ty += 5.5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    setColor(SOFT);
    doc.text(`Periode: ${pdfSafe(options.period)}`, pageWidth / 2, ty, { align: "center" });
    if (options.subtitle) {
      ty += 4.5;
      doc.text(pdfSafe(options.subtitle), pageWidth / 2, ty, { align: "center" });
    }
    y = ty + 8;
  };

  /** Kop ringkas di halaman berikutnya (logo kecil + judul). */
  const drawRunningHeader = () => {
    doc.setFillColor(BRAND.r, BRAND.g, BRAND.b);
    doc.rect(0, 0, pageWidth, 3, "F");
    const logoW = 9;
    if (logo) doc.addImage(logo.dataUrl, logo.format, marginX, 6, logoW, logoW * logoRatio);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    setColor(BRAND);
    doc.text("CAKRA GUARD", marginX + logoW + 3, 10.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    setColor(SOFT);
    doc.text(`${pdfSafe(options.title)} - ${pdfSafe(options.period)}`, marginX + logoW + 3, 14.5);
    doc.setDrawColor(222, 210, 210);
    doc.line(marginX, 18.5, marginX + contentWidth, 18.5);
    y = 25;
  };

  const newPage = () => {
    doc.addPage();
    drawRunningHeader();
  };

  const ensureSpace = (height: number) => {
    if (y + height > bottomLimit) newPage();
  };

  const drawTableHeader = (headers: string[], widths: number[]) => {
    doc.setFillColor(BRAND.r, BRAND.g, BRAND.b);
    doc.rect(marginX, y - 3.6, contentWidth, 6.4, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.4);
    doc.setTextColor(255, 255, 255);
    let x = marginX + 1.5;
    headers.forEach((header, index) => {
      doc.text(pdfSafe(header), x, y + 0.8, { maxWidth: widths[index] - 3 });
      x += widths[index];
    });
    y += 6.2;
  };

  drawLetterhead();

  // ---------- Ringkasan ----------
  if (options.summary?.length) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    setColor(BRAND);
    doc.text("RINGKASAN", marginX, y);
    y += 3;
    const perRow = 4;
    const gap = 3;
    const boxW = (contentWidth - gap * (perRow - 1)) / perRow;
    const boxH = 17;
    options.summary.forEach((item, index) => {
      const col = index % perRow;
      if (col === 0 && index > 0) y += boxH + gap;
      if (col === 0) ensureSpace(boxH + 2);
      const x = marginX + col * (boxW + gap);
      doc.setFillColor(250, 245, 240);
      doc.setDrawColor(230, 214, 200);
      doc.roundedRect(x, y, boxW, boxH, 2, 2, "FD");
      doc.setFillColor(GOLD.r, GOLD.g, GOLD.b);
      doc.rect(x, y + 2, 0.9, boxH - 4, "F");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      setColor(SOFT);
      doc.text(pdfSafe(item.label), x + 3, y + 4.8, { maxWidth: boxW - 5 });
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      setColor(INK);
      doc.text(pdfSafe(item.value), x + 3, y + 10.8, { maxWidth: boxW - 5 });
      if (item.detail) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(6.4);
        setColor(SOFT);
        doc.text(pdfSafe(item.detail), x + 3, y + 14.6, { maxWidth: boxW - 5 });
      }
    });
    y += boxH + 9;
  }

  // ---------- Tabel rekap ----------
  for (const section of options.sections) {
    const weights =
      section.weights && section.weights.length === section.headers.length
        ? section.weights
        : section.headers.map(() => 1);
    const widths = columnWidths(contentWidth, weights);

    ensureSpace(24);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    setColor(BRAND);
    doc.text(pdfSafe(section.title).toUpperCase(), marginX, y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    setColor(SOFT);
    doc.text(`${section.rows.length} data`, marginX + contentWidth, y, { align: "right" });
    y += 4;
    if (section.note) {
      doc.text(pdfSafe(section.note), marginX, y, { maxWidth: contentWidth });
      y += 4;
    }
    y += 2;
    drawTableHeader(section.headers, widths);

    if (!section.rows.length) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8);
      setColor(SOFT);
      doc.text("Tidak ada data pada periode ini.", marginX + 1.5, y + 1);
      y += 10;
      continue;
    }

    section.rows.forEach((cells, rowIndex) => {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.4);
      const lines = cells.map(
        (cell, index) => doc.splitTextToSize(pdfSafe(cell), Math.max(8, widths[index] - 3)) as string[],
      );
      const maxLines = Math.max(1, ...lines.map((line) => line.length));
      const rowHeight = maxLines * 3.5 + 2.8;
      if (y + rowHeight > bottomLimit) {
        // Header kolom diulang agar tabel tetap terbaca di halaman baru.
        newPage();
        drawTableHeader(section.headers, widths);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.4);
      }
      if (rowIndex % 2 === 1) {
        doc.setFillColor(250, 247, 247);
        doc.rect(marginX, y - 3.2, contentWidth, rowHeight, "F");
      }
      let x = marginX + 1.5;
      setColor(INK);
      lines.forEach((cellLines, index) => {
        doc.text(cellLines, x, y);
        x += widths[index];
      });
      y += rowHeight;
      doc.setDrawColor(236, 226, 226);
      doc.line(marginX, y - 3.2, marginX + contentWidth, y - 3.2);
    });
    y += 7;
  }

  // ---------- Lampiran bukti foto ----------
  const evidence = (options.evidence || []).slice(0, MAX_PDF_EVIDENCE);
  if (evidence.length) {
    newPage();
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    setColor(BRAND);
    doc.text("LAMPIRAN BUKTI FOTO (EVIDENCE)", marginX, y);
    y += 4.5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    setColor(SOFT);
    const total = options.evidence?.length ?? 0;
    doc.text(
      total > evidence.length
        ? `Menampilkan ${evidence.length} dari ${total} foto. Daftar lengkap (tautan) tersedia di file Excel.`
        : `${evidence.length} foto bukti dari laporan lapangan pada periode ini.`,
      marginX,
      y,
    );
    y += 6;

    const cols = 3;
    const gap = 4;
    const cellW = (contentWidth - gap * (cols - 1)) / cols;
    const imgH = cellW * 0.75;
    const cellH = imgH + 12;
    let col = 0;
    let currentGroup = "";

    for (let index = 0; index < evidence.length; index += 1) {
      const item = evidence[index];
      if (item.group !== currentGroup) {
        if (col !== 0) {
          y += cellH;
          col = 0;
        }
        ensureSpace(cellH + 8);
        currentGroup = item.group;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        setColor(INK);
        doc.text(pdfSafe(`Bukti ${item.group}`), marginX, y);
        y += 3;
      }
      if (col === 0) ensureSpace(cellH);
      hooks.onProgress?.(`Memuat foto bukti ${index + 1}/${evidence.length}...`);
      const x = marginX + col * (cellW + gap);
      doc.setDrawColor(226, 214, 214);
      doc.setFillColor(248, 246, 246);
      doc.rect(x, y, cellW, imgH, "FD");
      const image = await loadEvidenceImage(item.url, { maxSize: 900 });
      if (image) {
        const ratio = Math.min(cellW / image.width, imgH / image.height);
        const w = image.width * ratio;
        const h = image.height * ratio;
        doc.addImage(image.dataUrl, image.format, x + (cellW - w) / 2, y + (imgH - h) / 2, w, h);
      } else {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(7);
        setColor(SOFT);
        doc.text("Foto tidak dapat dimuat", x + cellW / 2, y + imgH / 2, { align: "center" });
      }
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.6);
      setColor(INK);
      const caption = doc.splitTextToSize(`${index + 1}. ${pdfSafe(item.caption)}`, cellW) as string[];
      doc.text(caption.slice(0, 3), x, y + imgH + 3.2);
      col += 1;
      if (col === cols) {
        col = 0;
        y += cellH;
      }
    }
    if (col !== 0) y += cellH;
  }

  // ---------- Kolom tanda tangan ----------
  const signY = y + 6;
  if (signY + 28 > bottomLimit) newPage();
  const sy = Math.max(y + 6, 30);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  setColor(INK);
  doc.text("Mengetahui,", pageWidth - marginX - 50, sy);
  doc.text("( ................................ )", pageWidth - marginX - 50, sy + 22);

  // ---------- Footer ----------
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(226, 214, 214);
    doc.line(marginX, pageHeight - 13, marginX + contentWidth, pageHeight - 13);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.8);
    setColor(SOFT);
    doc.text(
      `Cakra Guard - ${pdfSafe(options.title)}${options.generatedAt ? ` - Dicetak ${pdfSafe(options.generatedAt)}` : ""}`,
      marginX,
      pageHeight - 9,
    );
    doc.text(`Halaman ${page}/${totalPages}`, marginX + contentWidth, pageHeight - 9, { align: "right" });
  }

  return doc.output("blob");
}

function columnWidths(contentWidth: number, weights: number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + Math.max(0.1, weight), 0);
  return weights.map((weight) => (Math.max(0.1, weight) / total) * contentWidth);
}
