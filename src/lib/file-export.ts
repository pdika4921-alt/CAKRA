// TypeScript global declaration for Capacitor (hanya untuk checking runtime).
// Import bare @capacitor/core tidak dilakukan di level top; deklarasi ini
// hanya agar tsc bisa mengenali propertanya saat mengakses window.Capacitor.
declare global {
  interface Window {
    Capacitor?: {
      isNativePlatform: () => boolean;
      // method-method lain yang mungkin kita butuhkan
    };
  }
}

// Tipe data file yang digunakan di seluruh fungsi.
type FileData = string | Blob;

/**
 * Lakukan safe filename.
 */
function safeFilename(filename: string): string {
  return filename
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

/**
 * Download file ke browser dengan Blob.
 * Fungsi ini selalu aman dijalankan di web dan tidak pernah menggunakan Capacitor.
 */
function downloadInBrowser(filename: string, data: FileData, mime: string): SavedFile {
  const blob = typeof data === "string" ? new Blob([data], { type: mime }) : data;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Beri waktu browser memulai unduhan sebelum URL dilepas.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return {
    filename,
    location: "folder Unduhan browser",
    uri: url,
    shared: false,
  };
}

/** Batas ukuran file (byte) di mana kita gunakan Blob di-browser vs
 *  pendekatan base64 untuk Capacitor. Di atas batas ini, browser bisa
 *   experiencing memory pressure, jadi kita beri peringatan. */
const MAX_BLOB_SIZE = 50 * 1024 * 1024; // 50MB

/**
 * Cek apakah di platform Capacitor native secara aman tanpa import bare specifier.
 * Menggunakan pendekatan runtime: jika global.Capacitor ada dan memiliki
 * method isNativePlatform, anggap sebagai platform native.
 *
 * Catatan: fungsi ini hanya memeriksa ketersediaan global; import @capacitor/*   * hanya terjadi di dalam saveAndShareFile di bawah ini.
 */
function isCapacitorNativePlatform(): boolean {
  if (typeof window === "undefined") return false;
  const cap: any = window.Capacitor;
  return cap !== undefined && typeof cap.isNativePlatform === "function"
    ? cap.isNativePlatform()
    : false;
}

/**
 * Konversi data ke base64 string untuk ditulis ke Filesystem Capacitor.
 * Fungsi ini hanya dipanggil di dalam cabang native setelah
 * isCapacitorNativePlatform() sudah benar.
 *
 * @param data - string atau Blob dari options.
 */
async function dataToBase64(data: FileData): Promise<string> {
  if (typeof data === "string") {
    // String teks (CSV/HTML) perlu di-encode UTF-8 agar karakter Indonesia
    // tidak rusak.
    return btoa(unescape(encodeURIComponent(data)));
  }
  // Blob dibaca sebagai array buffer, lalu dikonversi ke base64 murni
  // (tanpa prefix "data:application/pdf;base64," yang ditolak Filesystem).
  const bytes = new Uint8Array(await data.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Menyimpan file ke perangkat lalu membuka dialog share Android.
 *
 * Alur kerja:
 * 1. Baca opsi { filename, data, mime, title }.
 * 2. Jika di browser (isCapacitorNativePlatform() false):
 *    -> turunkan via Blob (downloadInBrowser); tidak ada import @capacitor.
 * 3. Jika native (Android/iOS):
 *    -> dynamic import(@capacitor/filesystem) di dalam fungsi async;
 *       Vite tidak akan mencoba resolve bare specifier di level top.
 *    -> tulis ke Documents/External/Cache sesuai kebutuhan.
 *    -> bagikan via Share.share().
 *
 * Catatan: Kita tidak pernah melakukan `import { Filesystem } from "@capacitor/filesystem"`
 * di level top manapun. Import hanya terjadi di dalam blok di bawah ini, yang
 * dijalankan hanya di runtime native di device Capacitor.
 */
export async function saveAndShareFile(options: {
  filename: string;
  data: FileData;
  mime?: string;
  title?: string;
}): Promise<SavedFile> {
  const filename = safeFilename(options.filename);
  const mime = options.mime || "application/octet-stream";

  // ---- TAMPILAN BROWSER / FALLBACK ----
  // Cek apakah kita di platform Capacitor native secara runtime.
  // Tidak ada import bare specifier di level top sama sekali.
  const isNative = isCapacitorNativePlatform();

  if (!isNative) {
    // Fallback browser: gunakan Blob download, tidak ada Capacitor apa-apa.
    return downloadInBrowser(filename, options.data, mime);
  }

  // ---- ALUR NATIVE (Android/iOS) ----
  // Hanya kode ini yang akan dieksekusi di device Capacitor.
  // Kita gunakan dynamic import() agar Vite tidak mencoba resolve
  // "@capacitor/filesystem" saat modul di-load di browser.
  try {
    // Import dinamis hanya tiga module yang kita butuhkan.
    const capFilesystem = await import("@capacitor/filesystem");
    const { Filesystem } = capFilesystem;
    const { Directory } = capFilesystem;
    const capShare = await import("@capacitor/share");
    const { Share } = capShare;

    // Konversi data ke base64 (harus diawali await karena dataToBase64 async).
    const base64 = await dataToBase64(options.data);
    let uri = "";
    let location = "";
    let persisted = false;

    try {
      // Coba folder publik Documents lebih dulu.
      const written = await Filesystem.writeFile({
        path: `CakraGuard/${filename}`,
        data: base64,
        directory: Directory.Documents,
        recursive: true,
      });
      uri = written.uri;
      location = `Documents/CakraGuard/${filename}`;
      persisted = true;
    } catch {
      // Android 10+ dapat memblokir folder publik tanpa izin khusus.
      // Folder External milik aplikasi tetap persisten dan bisa dibagikan.
      try {
        const external = await Filesystem.writeFile({
          path: `CakraGuard/${filename}`,
          data: base64,
          directory: Directory.External,
          recursive: true,
        });
        uri = external.uri;
        location = `folder file Cakra Guard (${filename})`;
        persisted = true;
      } catch {
        // Kedua folder publik gagal: gunakan cache di bawah.
      }
    }

    // Salinan di cache dipakai untuk dialog share Android (URI file publik
    // pada sebagian perangkat tidak bisa dibuka aplikasi lain).
    try {
      const cached = await Filesystem.writeFile({
        path: filename,
        data: base64,
        directory: Directory.Cache,
        recursive: true,
      });
      // URI share selalu dari cache agar aplikasi PDF bisa membukanya.
      uri = cached.uri;
      if (!persisted) {
        location = `penyimpanan sementara aplikasi (${filename})`;
      }
    } catch {
      // Cache gagal; tetap gunakan URI yang sudah ada.
    }

    let shared = false;
    try {
      await Share.share({
        title: options.title || filename,
        text: `${options.title || filename} - Cakra Guard`,
        url: uri,
        dialogTitle: "Buka atau simpan file",
      });
      shared = true;
    } catch {
      // Pengguna menutup dialog share. File tetap sudah tersimpan.
      shared = false;
    }

    return {
      filename,
      location: persisted ? location : `${location}; gunakan dialog share untuk menyimpan`,
      uri,
      shared,
    };
  } catch (nativeError) {
    // Jika dynamic import gagal (misal: tidak di device native),
    // turunkan ke fallback browser.
    console.warn(
      "[file-export] Native filesystem gagal, ke browser fallback:",
      nativeError
    );
    return downloadInBrowser(filename, options.data, mime);
  }
}

/**
 * Membuat string CSV dengan escaping safety.
 */
export function makeCsv(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const escape = (value: string | number | null | undefined): string => {
    const text = String(value ?? "");
    // Cegah formula injection saat file dibuka di Excel.
    const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return [headers.map(escape).join(","), ...rows.map((row) => row.map(escape).join(","))].join("\r\n");
}

/**
 * Mengunduh file CSV dari data.
 */
export async function downloadCsv(options: {
  filename: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
  title?: string;
}): Promise<SavedFile> {
  const csv = "\uFEFF" + makeCsv(options.headers, options.rows);
  return saveAndShareFile({
    filename: options.filename,
    data: csv,
    mime: "text/csv;charset=utf-8",
    title: options.title,
  });
}

/**
 * Mengunduh file PDF dari blob.
 */
export async function downloadPdf(options: {
  filename: string;
  blob: Blob;
  title?: string;
}): Promise<SavedFile> {
  return saveAndShareFile({
    filename: options.filename,
    data: options.blob,
    mime: "application/pdf",
    title: options.title,
  });
}

/**
 * Mengunduh file Excel (.xlsx) dari blob.
 */
export async function downloadExcel(options: {
  filename: string;
  blob: Blob;
  title?: string;
}): Promise<SavedFile> {
  return saveAndShareFile({
    filename: options.filename,
    data: options.blob,
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    title: options.title,
  });
}

/**
 * Interface hasil penyimpanan file.
 */
export interface SavedFile {
  filename: string;
  /** Lokasi yang bisa ditampilkan ke pengguna. */
  location: string;
  /** URI file (file:// di Android, blob: di web). */
  uri: string;
  shared: boolean;
}