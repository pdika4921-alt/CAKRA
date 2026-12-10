import { formatRupiah } from "@/lib/format";

const DEFAULT_LOGO = "/gambar/logo111.png";

export interface PayrollSlipComponent {
  kode?: string;
  nama: string;
  tipe: "PENDAPATAN" | "POTONGAN";
  jumlah: number;
  dasar_hitung?: string | null;
  diisi_manual?: boolean | number;
}

export interface PayrollSlipAttendance {
  hari_hadir?: number;
  hari_tidak_hadir?: number;
  hari_cuti?: number;
  hari_izin?: number;
  hari_sakit?: number;
  kali_terlambat?: number;
  kali_pulang_cepat?: number;
  kali_lupa_absen?: number;
  kali_izin_setengah_hari?: number;
  kali_izin_tengah_jam?: number;
  kali_shift_malam?: number;
  persen_checkpoint?: number;
  jam_lembur_terbobot?: number;
  total_jam_lembur?: number;
}

export interface PayrollSlipData {
  full_name: string;
  nik?: string | null;
  jabatan?: string;
  join_date?: string | null;
  lokasi_tugas?: string | null;
  // legacy fallback
  gaji_pokok?: number;
  total_hadir?: number;
  gaji_absen?: number;
  total_jam_lembur?: number;
  nominal_lembur?: number;
  tunjangan_progresif?: number;
  potongan_bpjs?: number;
  potongan_kasbon?: number;
  total_thp?: number;
  // Modul 9
  komponen?: PayrollSlipComponent[];
  total_pendapatan?: number;
  total_potongan?: number;
  gaji_bersih?: number;
  attendance?: PayrollSlipAttendance;
}

export interface PayrollSlipMeta {
  periodLabel: string;
  cutoffLabel?: string;
  companyName?: string;
  companyAddress?: string;
  companyCity?: string;
  companyLogoUrl?: string | null;
  hrdName?: string | null;
  hrdSignatureUrl?: string | null;
  status?: string;
}

function n(v: unknown) { return Number(v || 0); }

function terbilangRupiah(nilai: number): string {
  const x = Math.max(0, Math.floor(Math.abs(Number(nilai) || 0)));
  const angka = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];
  const toWords = (v: number): string => {
    if (v < 12) return angka[v] || "";
    if (v < 20) return toWords(v - 10) + " belas";
    if (v < 100) return (toWords(Math.floor(v / 10)) + " puluh " + toWords(v % 10)).trim();
    if (v < 200) return ("seratus " + toWords(v - 100)).trim();
    if (v < 1000) return (toWords(Math.floor(v / 100)) + " ratus " + toWords(v % 100)).trim();
    if (v < 2000) return ("seribu " + toWords(v - 1000)).trim();
    if (v < 1000000) return (toWords(Math.floor(v / 1000)) + " ribu " + toWords(v % 1000)).trim();
    if (v < 1000000000) return (toWords(Math.floor(v / 1000000)) + " juta " + toWords(v % 1000000)).trim();
    return String(v);
  };
  return (toWords(x).replace(/\s+/g, " ").trim() || "nol") + " rupiah";
}

function legacyComponents(data: PayrollSlipData): PayrollSlipComponent[] {
  const rows: PayrollSlipComponent[] = [
    { nama: "Gaji pokok", tipe: "PENDAPATAN", jumlah: n(data.gaji_pokok) },
    { nama: "Gaji absensi", tipe: "PENDAPATAN", jumlah: n(data.gaji_absen) },
    { nama: `Lembur (${n(data.total_jam_lembur)} jam)`, tipe: "PENDAPATAN", jumlah: n(data.nominal_lembur) },
    { nama: "Tunjangan progresif", tipe: "PENDAPATAN", jumlah: n(data.tunjangan_progresif) },
    { nama: "Potongan BPJS", tipe: "POTONGAN", jumlah: n(data.potongan_bpjs) },
    { nama: "Potongan kasbon", tipe: "POTONGAN", jumlah: n(data.potongan_kasbon) },
  ];
  return rows.filter((c) => c.jumlah !== 0 || ["Gaji pokok", "Gaji absensi"].includes(c.nama));
}

export function getSlipComponents(data: PayrollSlipData): PayrollSlipComponent[] {
  const comps = Array.isArray(data.komponen) && data.komponen.length ? data.komponen : legacyComponents(data);
  return comps.filter((c) => c && c.nama);
}

export function getSlipTotals(data: PayrollSlipData) {
  const comps = getSlipComponents(data);
  const total_pendapatan = data.total_pendapatan != null ? n(data.total_pendapatan) : comps.filter(c => c.tipe === "PENDAPATAN").reduce((s, c) => s + n(c.jumlah), 0);
  const total_potongan = data.total_potongan != null ? n(data.total_potongan) : comps.filter(c => c.tipe === "POTONGAN").reduce((s, c) => s + n(c.jumlah), 0);
  const gaji_bersih = data.gaji_bersih != null ? n(data.gaji_bersih) : (data.total_thp != null ? n(data.total_thp) : total_pendapatan - total_potongan);
  return { total_pendapatan, total_potongan, gaji_bersih };
}

export function payrollSlipRows(data: PayrollSlipData): Array<[string, number]> {
  const { total_pendapatan, total_potongan, gaji_bersih } = getSlipTotals(data);
  const rows: Array<[string, number]> = [];
  for (const c of getSlipComponents(data)) rows.push([c.nama, c.tipe === "POTONGAN" ? -Math.abs(n(c.jumlah)) : n(c.jumlah)]);
  rows.push(["Total pendapatan", total_pendapatan]);
  rows.push(["Total potongan", -Math.abs(total_potongan)]);
  rows.push(["Gaji bersih (Take Home Pay)", gaji_bersih]);
  return rows;
}

export function payrollSlipCsv(data: PayrollSlipData, meta: PayrollSlipMeta) {
  const totals = getSlipTotals(data);
  const a = data.attendance || {};
  return {
    headers: ["Komponen", "Nilai"],
    rows: [
      ["Nama", data.full_name],
      ["NIK", data.nik || "-"],
      ["Jabatan", data.jabatan || "-"],
      ["Tgl Mulai Bekerja", data.join_date || "-"],
      ["Periode", meta.periodLabel],
      ["Cutoff", meta.cutoffLabel || "-"],
      ["Lokasi Tugas", data.lokasi_tugas || "-"],
      ["Status", meta.status || "-"],
      ["", ""],
      ["PENDAPATAN", ""],
      ...getSlipComponents(data).filter(c => c.tipe === "PENDAPATAN").map(c => [c.nama, n(c.jumlah)] as [string, number]),
      ["Total Pendapatan", totals.total_pendapatan],
      ["", ""],
      ["POTONGAN", ""],
      ...getSlipComponents(data).filter(c => c.tipe === "POTONGAN").map(c => [c.nama, n(c.jumlah)] as [string, number]),
      ["Total Potongan", totals.total_potongan],
      ["", ""],
      ["GAJI BERSIH / TAKE HOME PAY", totals.gaji_bersih],
      ["Terbilang", terbilangRupiah(totals.gaji_bersih)],
      ["", ""],
      ["RANGKUMAN KEHADIRAN", ""],
      ["Kehadiran (hari)", n(a.hari_hadir ?? data.total_hadir)],
      ["Ketidakhadiran (hari)", n(a.hari_tidak_hadir)],
      ["Cuti (hari)", n(a.hari_cuti)],
      ["Izin (hari)", n(a.hari_izin)],
      ["Sakit (hari)", n(a.hari_sakit)],
      ["Terlambat (kali)", n(a.kali_terlambat)],
      ["Pulang Lebih Dulu (kali)", n(a.kali_pulang_cepat)],
      ["Lupa Absen (kali)", n(a.kali_lupa_absen)],
      ["Izin Setengah Hari (kali)", n(a.kali_izin_setengah_hari)],
      ["Izin di Tengah Jam Kerja (kali)", n(a.kali_izin_tengah_jam)],
      ["Shift Malam (kali)", n(a.kali_shift_malam)],
      ["% Checkpoint Terpenuhi", `${n(a.persen_checkpoint)}%`],
      ["Jam Lembur", n(a.jam_lembur_terbobot ?? data.total_jam_lembur)],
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

async function loadLogoDataUrl(url?: string | null): Promise<string | null> {
  const src = url && String(url).trim() ? String(url).trim() : DEFAULT_LOGO;
  try {
    const response = await fetch(src);
    if (!response.ok) {
      if (src !== DEFAULT_LOGO) return loadLogoDataUrl(DEFAULT_LOGO);
      return null;
    }
    const blob = await response.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });
  } catch {
    if (src !== DEFAULT_LOGO) return loadLogoDataUrl(DEFAULT_LOGO);
    return null;
  }
}

function formatDateId(value?: string | null) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" });
}

export async function createPayrollSlipPdf(data: PayrollSlipData, meta: PayrollSlipMeta): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = 210;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const logoDataUrl = await loadLogoDataUrl(meta.companyLogoUrl);
  const comps = getSlipComponents(data);
  const pendapatan = comps.filter((c) => c.tipe === "PENDAPATAN");
  const potongan = comps.filter((c) => c.tipe === "POTONGAN");
  const totals = getSlipTotals(data);
  const att = data.attendance || {};

  doc.setFillColor(23, 48, 95);
  doc.rect(0, 0, pageWidth, 34, "F");
  if (logoDataUrl) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(marginX, 5, 22, 22, 2, 2, "F");
      const fmt = logoDataUrl.includes("image/jpeg") ? "JPEG" : "PNG";
      doc.addImage(logoDataUrl, fmt, marginX + 1.5, 6.5, 19, 19, undefined, "FAST");
    } catch {}
  }
  const textX = logoDataUrl ? marginX + 26 : marginX;
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(pdfSafe(meta.companyName || "Cakra Guard"), textX, 12);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  const addr = [meta.companyAddress, meta.companyCity].filter(Boolean).join(", ");
  if (addr) doc.text(pdfSafe(addr).slice(0, 95), textX, 17.5);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("SLIP GAJI", pageWidth - marginX, 13, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.text(pdfSafe(meta.periodLabel), pageWidth - marginX, 19, { align: "right" });
  if (meta.status) doc.text(pdfSafe(`Status: ${meta.status}`), pageWidth - marginX, 24, { align: "right" });

  let y = 42;
  doc.setTextColor(30, 41, 59);
  doc.setFontSize(8.5);
  const leftInfo: Array<[string, string]> = [
    ["Nama", data.full_name || "-"],
    ["NIK", data.nik || "-"],
    ["Jabatan", data.jabatan || "-"],
    ["Tgl Mulai Bekerja", formatDateId(data.join_date)],
  ];
  const rightInfo: Array<[string, string]> = [
    ["Periode Gaji", meta.periodLabel || "-"],
    ["Cutoff", meta.cutoffLabel || "-"],
    ["Lokasi Tugas", data.lokasi_tugas || "-"],
  ];
  const drawInfo = (items: Array<[string, string]>, x: number, labelW: number) => {
    let yy = y;
    for (const [k, v] of items) {
      doc.setFont("helvetica", "normal"); doc.setTextColor(90, 100, 115);
      doc.text(pdfSafe(k), x, yy);
      doc.setTextColor(30, 41, 59); doc.setFont("helvetica", "bold");
      doc.text(pdfSafe(`: ${v}`).slice(0, 52), x + labelW, yy);
      yy += 5;
    }
    return yy;
  };
  const y1 = drawInfo(leftInfo, marginX, 28);
  const y2 = drawInfo(rightInfo, marginX + contentWidth / 2 + 2, 24);
  y = Math.max(y1, y2) + 2;

  const colGap = 6;
  const colW = (contentWidth - colGap) / 2;
  const drawTable = (title: string, items: PayrollSlipComponent[], x: number, top: number, total: number, totalColor: [number, number, number]) => {
    doc.setFillColor(241, 245, 249);
    doc.rect(x, top, colW, 7, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); doc.setTextColor(30, 41, 59);
    doc.text(title, x + 2, top + 4.8);
    let yy = top + 11;
    doc.setFont("helvetica", "normal"); doc.setFontSize(8);
    const rows = items.length ? items : [{ nama: "-", tipe: "PENDAPATAN" as const, jumlah: 0 }];
    for (const it of rows) {
      doc.setTextColor(51, 65, 85);
      doc.text(pdfSafe(it.nama).slice(0, 30), x + 2, yy);
      doc.text(pdfSafe(formatRupiah(n(it.jumlah))), x + colW - 2, yy, { align: "right" });
      yy += 5.2;
      if (it.dasar_hitung) {
        doc.setFontSize(6.8); doc.setTextColor(120, 130, 145);
        doc.text(pdfSafe(it.dasar_hitung).slice(0, 45), x + 2, yy - 0.5);
        doc.setFontSize(8); doc.setTextColor(51, 65, 85);
        yy += 3.2;
      }
      if (yy > 245) { doc.addPage(); yy = 20; }
    }
    yy += 1;
    doc.setDrawColor(203, 213, 225);
    doc.line(x, yy, x + colW, yy);
    yy += 5;
    doc.setFont("helvetica", "bold"); doc.setTextColor(...totalColor);
    doc.text(`Total ${title}`, x + 2, yy);
    doc.text(pdfSafe(formatRupiah(total)), x + colW - 2, yy, { align: "right" });
    return yy;
  };

  const topTable = y;
  const yPend = drawTable("PENDAPATAN", pendapatan, marginX, topTable, totals.total_pendapatan, [22, 101, 52]);
  const yPot = drawTable("POTONGAN", potongan, marginX + colW + colGap, topTable, totals.total_potongan, [180, 38, 38]);
  y = Math.max(yPend, yPot) + 8;

  if (y > 235) { doc.addPage(); y = 20; }
  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(16, 185, 129);
  doc.roundedRect(marginX, y, contentWidth, 18, 2, 2, "FD");
  doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(6, 95, 70);
  doc.text("GAJI BERSIH / TAKE HOME PAY", marginX + 4, y + 7);
  doc.setFontSize(15); doc.setTextColor(4, 120, 87);
  doc.text(pdfSafe(formatRupiah(totals.gaji_bersih)), pageWidth - marginX - 4, y + 11.5, { align: "right" });
  y += 22;
  doc.setFont("helvetica", "italic"); doc.setFontSize(8); doc.setTextColor(71, 85, 105);
  const terbilang = `Terbilang: ${terbilangRupiah(totals.gaji_bersih)}`;
  const terLines = doc.splitTextToSize(pdfSafe(terbilang), contentWidth - 4);
  doc.text(terLines, marginX + 2, y);
  y += (terLines.length * 4.2) + 4;

  if (y > 235) { doc.addPage(); y = 20; }
  doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(30, 41, 59);
  doc.text("RANGKUMAN KEHADIRAN", marginX, y);
  y += 4;
  doc.setDrawColor(226, 232, 240);
  doc.line(marginX, y, marginX + contentWidth, y);
  y += 5;
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.8); doc.setTextColor(51, 65, 85);
  const summary = [
    `Kehadiran: ${n(att.hari_hadir ?? data.total_hadir)} hari`,
    `Ketidakhadiran: ${n(att.hari_tidak_hadir)} hari`,
    `Cuti: ${n(att.hari_cuti)} hari`,
    `Izin: ${n(att.hari_izin)} hari`,
    `Sakit: ${n(att.hari_sakit)} hari`,
    `Terlambat: ${n(att.kali_terlambat)} kali`,
    `Pulang Lebih Dulu: ${n(att.kali_pulang_cepat)} kali`,
    `Lupa Absen: ${n(att.kali_lupa_absen)} kali`,
    `Izin Setengah Hari: ${n(att.kali_izin_setengah_hari)} kali`,
    `Izin di Tengah Jam Kerja: ${n(att.kali_izin_tengah_jam)} kali`,
    `Shift Malam: ${n(att.kali_shift_malam)} kali`,
    `% Checkpoint Terpenuhi: ${n(att.persen_checkpoint)}%`,
    `Jam Lembur: ${n(att.jam_lembur_terbobot ?? data.total_jam_lembur)} jam`,
  ];
  const colCount = 3;
  const sumColW = contentWidth / colCount;
  summary.forEach((item, idx) => {
    const col = idx % colCount;
    const row = Math.floor(idx / colCount);
    doc.text(pdfSafe(item), marginX + col * sumColW, y + row * 5);
  });
  y += Math.ceil(summary.length / colCount) * 5 + 8;

  if (y > 255) { doc.addPage(); y = 20; }
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(100, 116, 139);
  doc.text(`Dicetak: ${new Date().toLocaleString("id-ID")}`, marginX, y);
  if (meta.hrdName) {
    doc.text("HRD / Personalia", pageWidth - marginX - 35, y, { align: "center" });
    if (meta.hrdSignatureUrl) {
      try { const sig = await loadLogoDataUrl(meta.hrdSignatureUrl); if (sig) { const fmt = sig.includes("image/jpeg") ? "JPEG" : "PNG"; doc.addImage(sig, fmt, pageWidth - marginX - 50, y + 2, 30, 15, undefined, "FAST"); } } catch {}
    }
    doc.setFont("helvetica", "bold"); doc.setTextColor(30, 41, 59);
    doc.text(pdfSafe(meta.hrdName), pageWidth - marginX - 35, y + 20, { align: "center" });
  } else {
    doc.text(pdfSafe(meta.companyName || "Cakra Guard"), pageWidth - marginX, y, { align: "right" });
  }

  return doc.output("blob");
}

export function payrollSlipFilename(data: PayrollSlipData, periodLabel: string, extension: "pdf" | "csv"): string {
  const name = (data.full_name || "karyawan")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  const period = (periodLabel || "periode").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  return `slip-gaji-${name || "karyawan"}-${period || "periode"}.${extension}`;
}
