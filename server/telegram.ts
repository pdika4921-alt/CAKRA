/**
 * Lapisan transport Telegram untuk Modul 7.
 *
 * Modul ini SENGAJA hanya tahu cara berbicara dengan Telegram; ia tidak tahu
 * apa-apa tentang tiket, AI, atau basis pengetahuan. Dengan begitu logika CS
 * dapat diuji tanpa jaringan, dan bila Telegram diganti WhatsApp nanti, hanya
 * berkas ini yang berubah.
 *
 * Batasan Telegram yang penting dan tidak bisa diakali (dijelaskan juga ke
 * admin di panel): **bot tidak dapat mengirim pesan hanya dengan nomor HP.**
 * Telegram mewajibkan pengguna memulai percakapan dengan bot lebih dulu,
 * setelah itu bot menerima `chat_id` dan baru bisa mengirim pesan. Itulah
 * sebabnya setiap CS harus menekan link t.me/NamaBot?start=KODEUNIK.
 */

const BASIS = "https://api.telegram.org";

export interface TombolTelegram {
  text: string;
  /** callback_data maksimal 64 byte menurut aturan Telegram. */
  callback_data: string;
}

export interface HasilKirim {
  ok: boolean;
  messageId?: string;
  galat?: string;
}

/**
 * Karakter yang WAJIB di-escape pada parse_mode MarkdownV2 Telegram.
 * Ditulis sebagai daftar karakter, bukan regex, supaya tidak ada backslash
 * ganda yang mudah salah saat berkas ini disunting.
 */
const KARAKTER_MARKDOWN = "_*[]()~`>#+-=|{}.!" + String.fromCharCode(92);

function escapeMarkdown(teks: string): string {
  let hasil = "";
  for (const ch of String(teks)) {
    hasil += KARAKTER_MARKDOWN.includes(ch) ? String.fromCharCode(92) + ch : ch;
  }
  return hasil;
}

/**
 * Membungkus teks agar aman dikirim sebagai MarkdownV2.
 * Dipakai untuk nilai yang berasal dari pengguna (nama, isi pesan), yang bisa
 * memuat karakter apa pun.
 */
export function teksAman(teks: string): string {
  return escapeMarkdown(String(teks ?? ""));
}

async function panggil(
  token: string,
  metode: string,
  muatan: Record<string, unknown>,
): Promise<{ ok: boolean; hasil?: any; galat?: string }> {
  try {
    const respons = await fetch(`${BASIS}/bot${token}/${metode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(muatan),
      // Jangan menggantung permintaan pengguna karena Telegram lambat.
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await respons.json()) as { ok?: boolean; result?: any; description?: string };
    if (!respons.ok || !data.ok) {
      return { ok: false, galat: data.description || `HTTP ${respons.status}` };
    }
    return { ok: true, hasil: data.result };
  } catch (error) {
    const pesan = error instanceof Error ? error.message : "gagal menghubungi Telegram";
    return { ok: false, galat: pesan };
  }
}

/** Mengirim pesan teks, dengan tombol opsional. */
export async function kirimPesan(
  token: string,
  chatId: string,
  teks: string,
  tombol?: TombolTelegram[][],
): Promise<HasilKirim> {
  const muatan: Record<string, unknown> = {
    chat_id: chatId,
    text: teks,
    parse_mode: "MarkdownV2",
    disable_web_page_preview: true,
  };
  if (tombol?.length) muatan.reply_markup = { inline_keyboard: tombol };
  const hasil = await panggil(token, "sendMessage", muatan);
  if (!hasil.ok) return { ok: false, galat: hasil.galat };
  return { ok: true, messageId: String(hasil.hasil?.message_id ?? "") };
}

/**
 * Mengganti isi pesan yang sudah terkirim DAN menghapus tombolnya.
 *
 * Inilah yang membuat aturan 7.4 bisa ditepati: begitu satu CS menekan AMBIL,
 * notifikasi di HP CS lain diubah menjadi "sudah ditangani" dan tombolnya
 * hilang, sehingga tidak ada dua CS mengerjakan satu tiket.
 */
export async function suntingPesan(
  token: string,
  chatId: string,
  messageId: string,
  teks: string,
): Promise<HasilKirim> {
  const hasil = await panggil(token, "editMessageText", {
    chat_id: chatId,
    message_id: Number(messageId),
    text: teks,
    parse_mode: "MarkdownV2",
    disable_web_page_preview: true,
    // reply_markup dikosongkan: tombol dihapus.
    reply_markup: { inline_keyboard: [] },
  });
  if (!hasil.ok) return { ok: false, galat: hasil.galat };
  return { ok: true, messageId };
}

/**
 * Menjawab penekanan tombol. WAJIB dipanggil, kalau tidak Telegram menampilkan
 * ikon memuat berputar di HP CS selama beberapa detik.
 */
export async function jawabTombol(
  token: string,
  callbackQueryId: string,
  teks: string,
  peringatan = false,
): Promise<void> {
  await panggil(token, "answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    // Batas Telegram 200 karakter.
    text: teks.slice(0, 200),
    show_alert: peringatan,
  });
}

/** Mengambil info bot; dipakai tombol "Kirim Notifikasi Tes" & validasi token. */
export async function infoBot(
  token: string,
): Promise<{ ok: boolean; username?: string; nama?: string; galat?: string }> {
  const hasil = await panggil(token, "getMe", {});
  if (!hasil.ok) return { ok: false, galat: hasil.galat };
  return { ok: true, username: hasil.hasil?.username, nama: hasil.hasil?.first_name };
}

/**
 * Memasang webhook beserta secret_token.
 *
 * secret_token membuat Telegram menyertakan header
 * X-Telegram-Bot-Api-Secret-Token pada setiap permintaan. Tanpa ini, siapa pun
 * yang menebak URL webhook bisa mengirim pesan palsu seolah dari Telegram.
 */
export async function pasangWebhook(
  token: string,
  url: string,
  secretToken: string,
): Promise<{ ok: boolean; galat?: string }> {
  const hasil = await panggil(token, "setWebhook", {
    url,
    secret_token: secretToken,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });
  return hasil.ok ? { ok: true } : { ok: false, galat: hasil.galat };
}

export async function lepasWebhook(token: string): Promise<{ ok: boolean; galat?: string }> {
  const hasil = await panggil(token, "deleteWebhook", { drop_pending_updates: false });
  return hasil.ok ? { ok: true } : { ok: false, galat: hasil.galat };
}

/** Mengunduh berkas (foto) yang dikirim CS. Mengembalikan URL sementara. */
export async function urlBerkas(
  token: string,
  fileId: string,
): Promise<{ ok: boolean; url?: string; galat?: string }> {
  const hasil = await panggil(token, "getFile", { file_id: fileId });
  if (!hasil.ok || !hasil.hasil?.file_path) {
    return { ok: false, galat: hasil.galat || "file_path kosong" };
  }
  return { ok: true, url: `${BASIS}/file/bot${token}/${hasil.hasil.file_path}` };
}

// ---------------------------------------------------------------------------
// Bentuk data update dari Telegram (hanya yang dipakai)
// ---------------------------------------------------------------------------
export interface UpdateTelegram {
  update_id?: number;
  message?: {
    message_id: number;
    chat: { id: number | string };
    from?: { id: number | string; username?: string; first_name?: string };
    text?: string;
    caption?: string;
    photo?: Array<{ file_id: string; file_size?: number }>;
  };
  callback_query?: {
    id: string;
    from: { id: number | string; username?: string; first_name?: string };
    message?: { message_id: number; chat: { id: number | string } };
    data?: string;
  };
}
