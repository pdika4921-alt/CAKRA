import { formatRupiah } from "@/lib/format";
import logoUrl from "@/assets/images/logo-cakra.png";

export interface PayrollSlipData {
  full_name: string;
  jabatan?: string;
  gaji_pokok: number;
  total_hadir: number;
  gaji_absen: number;
  total_jam_lembur: number;
  nominal_lembur: number;
  tunjangan_progresif: number;
  potongan_bpjs: number;
  potongan_kasbon: number;
  total_thp: number;
}

export interface PayrollSlipMeta {
  periodLabel: string;
  companyName?: string;
  status?: string;
}

export function payrollSlipRows(data: PayrollSlipData): Array<[string, number]> {
  return [
    ["Gaji pokok", Number(data.gaji_pokok || 0)],
    ["Gaji absensi", Number(data.gaji_absen || 0)],
    [`Lembur (${Number(data.total_jam_lembur || 0)} jam)`, Number(data.nominal_lembur || 0)],
    ["Tunjangan progresif", Number(data.tunjangan_progresif || 0)],
    ["Potongan BPJS", -Number(data.potongan_bpjs || 0)],
    ["Potongan kasbon", -Number(data.potongan_kasbon || 0)],
    ["Total diterima (THP)", Number(data.total_thp || 0)],
  ];
}

export function payrollSlipCsv(data: PayrollSlipData, meta: PayrollSlipMeta) {
  return {
    headers: ["Komponen", "Nilai"],
    rows: [
      ["Nama", data.full_name],
      ["Jabatan", data.jabatan || "-"],
      ["Periode", meta.periodLabel],
      ["Status", meta.status || "-"],
      ["Kehadiran", `${Number(data.total_hadir || 0)} hari`],
      ...payrollSlipRows(data).map(([label, amount]) => [label, amount] as [string, number]),
    ] as Array<Array<string | number>>,
  };
}

function pdfSafe(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u00b7/g, "-")
    .replace(/[^\x20-\x7e\u00a0-\u00ff]/g, "");
}

async function loadLogoDataUrl(): Promise<string | null> {
  try {
    const response = await fetch(logoUrl);
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function createPayrollSlipPdf(
  data: PayrollSlipData,
  meta: PayrollSlipMeta,
): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = 210;
  const marginX = 18;
  const contentWidth = pageWidth - marginX * 2;
  const logoDataUrl = await loadLogoDataUrl();

  doc.setFillColor(23, 48, 95);
  doc.rect(0, 0, pageWidth, 32, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("CAKRA GUARD", marginX, 15);
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text("SLIP GAJI KARYAWAN", marginX, 23);
  doc.setFontSize(8);
  doc.text(pdfSafe(meta.companyName || "Manajemen Keamanan Terintegrasi"), marginX, 28);

  // Logo perusahaan di sisi kanan kop PDF.
  if (logoDataUrl) {
    const badge = 22;
    const badgeX = pageWidth - marginX - badge;
    const badgeY = 5;
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(badgeX, badgeY, badge, badge, 3, 3, "F");
    const ratio = 320 / 291;
    let logoHeight = badge - 4;
    let logoWidth = logoHeight * ratio;
    if (logoWidth > badge - 4) {
      logoWidth = badge - 4;
      logoHeight = logoWidth / ratio;
    }
    doc.addImage(
      logoDataUrl,
      "PNG",
      badgeX + (badge - logoWidth) / 2,
      badgeY + (badge - logoHeight) / 2,
      logoWidth,
      logoHeight,
    );
  }

  doc.setTextColor(23, 48, 95);
  doc.setFontSize(9);
  doc.setFont("helvetica", "bold");
  doc.text(pdfSafe(data.full_name), marginX, 44);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(80, 95, 118);
  doc.text(`Jabatan: ${pdfSafe(data.jabatan || "-")}`, marginX, 50);
  doc.text(`Periode: ${pdfSafe(meta.periodLabel)}`, marginX, 55);
  doc.text(`Status payroll: ${pdfSafe(meta.status || "-")}`, marginX, 60);
  doc.text(`Kehadiran: ${Number(data.total_hadir || 0)} hari`, marginX, 65);

  let y = 75;
  doc.setFillColor(237, 242, 252);
  doc.rect(marginX, y - 6, contentWidth, 8, "F");
  doc.setTextColor(45, 64, 94);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.text("KOMPONEN GAJI", marginX + 3, y);
  doc.text("NOMINAL", marginX + contentWidth - 3, y, { align: "right" });
  y += 8;

  const rows = payrollSlipRows(data);

  doc.setFont("helvetica", "normal");
  for (const [label, amount] of rows) {
    const isTotal = label.startsWith("Total");
    if (isTotal) {
      doc.setDrawColor(23, 48, 95);
      doc.line(marginX, y - 4, marginX + contentWidth, y - 4);
    }
    doc.setTextColor(isTotal ? 21 : 35, isTotal ? 128 : 49, isTotal ? 61 : 72);
    doc.setFont("helvetica", isTotal ? "bold" : "normal");
    doc.setFontSize(isTotal ? 9.5 : 8.5);
    doc.text(pdfSafe(label), marginX + 3, y);
    doc.text(pdfSafe(formatRupiah(amount)), marginX + contentWidth - 3, y, { align: "right" });

    if (label === "Lembur" || label.startsWith("Lembur") || label === "Tunjangan progresif") {
      // Baris pemisah halus antara pendapatan dan potongan.
      doc.setDrawColor(228, 234, 244);
      doc.line(marginX, y + 2.5, marginX + contentWidth, y + 2.5);
      y += 4;
    }
    y += 8;
  }

  y += 10;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(110, 122, 140);
  doc.text(
    "Slip ini dihasilkan otomatis oleh Cakra Guard. Komponen BPJS dan pajak mengikuti",
    marginX,
    y,
  );
  doc.text("konfigurasi payroll yang berlaku dan wajib divalidasi HR sebelum pembayaran.", marginX, y + 4);
  doc.text(
    `Dicetak: ${new Date().toLocaleString("id-ID")}`,
    marginX,
    y + 13,
  );
  doc.text("Cakra Guard", pageWidth - marginX, y + 13, { align: "right" });

  return doc.output("blob");
}

export function payrollSlipFilename(
  data: PayrollSlipData,
  periodLabel: string,
  extension: "pdf" | "csv",
): string {
  const name = data.full_name
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  const period = periodLabel.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  return `slip-gaji-${name || "karyawan"}-${period || "periode"}.${extension}`;
}
