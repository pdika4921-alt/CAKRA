import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

export interface SavedFile {
  filename: string;
  /** Lokasi yang bisa ditampilkan ke pengguna. */
  location: string;
  /** URI file (file:// di Android, blob: di web). */
  uri: string;
  shared: boolean;
}

type FileData = string | Blob;

function safeFilename(filename: string): string {
  return filename
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function toBase64(data: FileData): Promise<string> {
  if (typeof data === "string") {
    return bytesToBase64(new TextEncoder().encode(data));
  }
  return bytesToBase64(new Uint8Array(await data.arrayBuffer()));
}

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

/**
 * Menyimpan file ke perangkat lalu membuka dialog share Android.
 *
 * Android 10+ membatasi akses folder publik. File ditulis ke
 * Documents/CakraGuard (folder publik milik aplikasi). Jika perangkat
 * menolak, file disimpan ke cache aplikasi dan tetap bisa dibagikan /
 * dibuka lewat intent Share (mis. Files, Drive, WhatsApp).
 */
export async function saveAndShareFile(options: {
  filename: string;
  data: FileData;
  mime?: string;
  title?: string;
}): Promise<SavedFile> {
  const filename = safeFilename(options.filename);
  const mime = options.mime || "application/octet-stream";

  if (!Capacitor.isNativePlatform()) {
    return downloadInBrowser(filename, options.data, mime);
  }

  const base64 = await toBase64(options.data);
  let uri = "";
  let location = "";
  let persisted = false;

  try {
    // Coba folder publik Documents lebih dulu.
    try {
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
      // Android 10+ dapat memblokir folder publik tanpa izin khusus. Folder
      // external milik aplikasi tetap persisten dan bisa dibagikan.
      const external = await Filesystem.writeFile({
        path: `CakraGuard/${filename}`,
        data: base64,
        directory: Directory.External,
        recursive: true,
      });
      uri = external.uri;
      location = `folder file Cakra Guard (${filename})`;
      persisted = true;
    }
  } catch {
    // Fallback terakhir: cache aplikasi, tetap bisa dibuka lewat intent Share.
    const cached = await Filesystem.writeFile({
      path: filename,
      data: base64,
      directory: Directory.Cache,
      recursive: true,
    });
    uri = cached.uri;
    location = `penyimpanan sementara aplikasi (${filename})`;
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
}

export function makeCsv(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const escape = (value: string | number | null | undefined) => {
    const text = String(value ?? "");
    // Cegah formula injection saat file dibuka di Excel.
    const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return [headers.map(escape).join(","), ...rows.map((row) => row.map(escape).join(","))].join(
    "\r\n",
  );
}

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
