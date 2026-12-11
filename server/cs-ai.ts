/**
 * Asisten AI untuk Modul 7 tahap 1.
 *
 * Keputusan penting yang dibuat di sini:
 *
 * 1. **API key tidak pernah meninggalkan server.** Aplikasi HP hanya mengirim
 *    pertanyaan ke endpoint kita sendiri; panggilan ke Anthropic dilakukan dari
 *    proses server ini memakai kunci terenkripsi dari tabel cs_secrets.
 *
 * 2. **AI tidak boleh mengarang dan tidak boleh melihat data orang lain.**
 *    AI TIDAK diberi akses database. Yang diberikan hanyalah "berkas fakta"
 *    yang sudah disiapkan server khusus untuk pengguna yang sedang bertanya
 *    (jadwal, absen, status slip gajinya sendiri) — jadi secara teknis AI tidak
 *    punya jalan untuk membaca data rekan kerja, bahkan bila diminta pengguna.
 *
 * 3. **Tanpa API key, fitur tetap jalan.** Bila kunci belum diisi atau panggilan
 *    gagal, modul ini menjawab dari basis pengetahuan (FAQ) secara lokal dan
 *    menandai `perluManusia` bila tidak yakin. Lebih baik meneruskan ke CS
 *    daripada menebak jawaban soal gaji orang.
 */
import type Database from "better-sqlite3";
import { bukaRahasia } from "./rahasia.ts";

export interface FaktaPengguna {
  nama: string;
  peran: string;
  namaPt: string;
  namaLokasi: string | null;
  /** Ringkas, tanpa NIK/rekening. */
  jadwalBerikut: string | null;
  statusAbsenHariIni: string | null;
  statusSlipTerakhir: string | null;
}

export interface ItemPengetahuan {
  id: number;
  question: string;
  answer: string;
}

/**
 * Panduan bawaan tentang ALUR & FUNGSI aplikasi.
 *
 * Disimpan di kode, bukan di database, karena isinya mengikuti fitur aplikasi
 * yang dirilis bersama kode ini. Admin tetap bisa menambah FAQ sendiri; daftar
 * ini menjadi jawaban dasar ketika pengguna bertanya "cara pakai ..." sehingga
 * asisten tidak perlu menebak atau langsung meneruskan ke petugas.
 *
 * id negatif menandai entri bawaan (tidak punya baris di tabel cs_knowledge),
 * sehingga penghitung pemakaian FAQ tidak mencoba memperbarui baris yang tidak
 * ada.
 */
export const PENGETAHUAN_BAWAAN: ItemPengetahuan[] = [
  {
    id: -1,
    question: "Bagaimana cara login / masuk aplikasi Cakra Guard?",
    answer:
      "Buka aplikasi, lalu masuk memakai email atau NIK terdaftar dan kata sandi. " +
      "Di APK tersedia juga masuk dengan fingerprint atau kode OTP email. " +
      "Bila kata sandi lupa, minta reset kepada admin perusahaan atau super admin.",
  },
  {
    id: -2,
    question: "Bagaimana cara absen masuk (check in) dan absen pulang (check out)?",
    answer:
      "Buka menu Absensi, pilih shift yang berlaku, lalu tekan tombol absen masuk. " +
      "Aplikasi meminta foto selfie dan lokasi GPS; pastikan berada di dalam radius " +
      "lokasi tugas. Saat pulang, buka menu Absensi lagi dan tekan absen pulang. " +
      "Bila lokasi tidak terdeteksi, nyalakan GPS dan izin lokasi aplikasi.",
  },
  {
    id: -3,
    question: "Bagaimana cara melakukan patroli dan scan checkpoint?",
    answer:
      "Buka menu Patroli, pilih ronde/pos yang sedang berjalan, lalu pindai QR atau " +
      "barcode di checkpoint. Setiap scan mencatat waktu dan lokasi. Bila checkpoint " +
      "tidak terbaca, gunakan pencatatan manual bila tersedia, atau laporkan ke Danru.",
  },
  {
    id: -4,
    question: "Bagaimana cara mengirim SOS darurat?",
    answer:
      "Di halaman utama atau menu Peta & SOS, tekan dan tahan tombol SOS. Alarm beserta " +
      "lokasi langsung dikirim ke Danru, supervisor, dan admin. Setelah aman, tunggu " +
      "konfirmasi atau tutup laporan sesuai arahan petugas yang merespons.",
  },
  {
    id: -5,
    question: "Bagaimana cara chat dengan rekan regu atau Danru?",
    answer:
      "Buka menu Chat, pilih ruang grup regu atau percakapan langsung, lalu tulis pesan. " +
      "Pesan baru muncul otomatis. Tombol lokasi dapat membagikan posisi GPS saat ini.",
  },
  {
    id: -6,
    question: "Bagaimana cara melaporkan insiden atau kejadian?",
    answer:
      "Buka menu Insiden, tekan tombol lapor, isi jenis kejadian dan keterangan, lalu " +
      "lampirkan foto bila ada. Laporan masuk ke Danru/supervisor untuk ditindaklanjuti.",
  },
  {
    id: -7,
    question: "Bagaimana cara melihat jadwal shift dan mengajukan tukar shift?",
    answer:
      "Buka menu Jadwal shift untuk melihat roster. Untuk tukar shift, pilih shift yang " +
      "ingin ditukar lalu ajukan ke rekan dan atasan; persetujuan muncul di menu Approval.",
  },
  {
    id: -8,
    question: "Bagaimana cara mengajukan kasbon?",
    answer:
      "Buka menu Kasbon, tekan ajukan kasbon, isi nominal dan alasan, lalu kirim. " +
      "Status persetujuan dapat dipantau di menu yang sama; pencairan mengikuti " +
      "kebijakan perusahaan.",
  },
  {
    id: -9,
    question: "Bagaimana cara melihat dan mengunduh slip gaji?",
    answer:
      "Buka menu Payroll / Slip Gaji, pilih periode, lalu buka atau unduh slip PDF. " +
      "Rincian gaji hanya terlihat oleh pemilik slip; bila ada selisih, ajukan lewat " +
      "Bantuan agar diteruskan ke admin.",
  },
  {
    id: -10,
    question: "Bagaimana cara mengubah PIN, fingerprint, atau profil saya?",
    answer:
      "Buka menu Profil. Di sana dapat diubah data profil, PIN aplikasi, serta " +
      "mengaktifkan fingerprint/biometrik. Perubahan penting tercatat di log aktivitas.",
  },
  {
    id: -11,
    question: "Bagaimana cara memperpanjang langganan atau masa trial?",
    answer:
      "Buka menu Langganan untuk melihat masa aktif dan memperpanjang. Bila trial sudah " +
      "berakhir, fitur operasional dikunci sementara sampai pembayaran dikonfirmasi. " +
      "Hubungi admin perusahaan bila butuh bantuan pembayaran.",
  },
  {
    id: -12,
    question: "Bagaimana cara memakai menu Bantuan / Customer Service?",
    answer:
      "Buka menu Bantuan, tulis pertanyaan. Asisten AI menjawab lebih dulu memakai FAQ " +
      "dan panduan aplikasi. Bila perlu manusia, tekan \"Hubungkan ke petugas CS\" dan " +
      "balasan petugas akan muncul di percakapan yang sama.",
  },
  {
    id: -13,
    question: "Aplikasi lambat, error, atau tidak bisa dibuka. Apa yang harus dilakukan?",
    answer:
      "Pastikan koneksi internet stabil, lalu tutup dan buka ulang aplikasi. Periksa juga " +
      "izin lokasi, kamera, dan notifikasi. Bila masih gagal, kirim laporan lewat Bantuan " +
      "beserta tangkapan layar agar diperiksa admin.",
  },
];

export interface JawabanAi {
  jawaban: string;
  /** Harus diteruskan ke CS manusia. */
  perluManusia: boolean;
  alasan: "diminta" | "ai_gagal" | "topik_wajib" | "frustrasi" | null;
  /** id FAQ yang dipakai, untuk menaikkan use_count. */
  pengetahuanDipakai: number | null;
  /** Dari mana jawaban berasal: untuk ditampilkan apa adanya ke pengguna. */
  sumber: "ai" | "faq" | "aturan";
}

// ---------------------------------------------------------------------------
// Deteksi niat tanpa AI (selalu dijalankan lebih dulu, murah dan pasti)
// ---------------------------------------------------------------------------

const FRASA_MINTA_MANUSIA = [
  "bicara dengan orang",
  "bicara dengan manusia",
  "mau bicara dengan cs",
  "sambungkan ke cs",
  "hubungi cs",
  "panggil cs",
  "admin dong",
  "bukan bot",
  "jangan bot",
  "operator",
];

const FRASA_FRUSTRASI = [
  "tidak membantu",
  "gak membantu",
  "nggak membantu",
  "percuma",
  "bodoh",
  "goblok",
  "tolol",
  "kesal",
  "marah",
  "sudah berkali-kali",
  "dari tadi",
  "lambat sekali",
  "parah",
];

function normalkan(teks: string): string {
  return String(teks || "").toLowerCase().trim();
}

/** Pengguna secara eksplisit meminta manusia. */
export function mintaManusia(pesan: string): boolean {
  const t = normalkan(pesan);
  return FRASA_MINTA_MANUSIA.some((f) => t.includes(f));
}

/**
 * Nada frustrasi. Sengaja memakai daftar frasa, bukan "analisis sentimen AI":
 * hasilnya dapat diperiksa, dapat ditambah admin, dan tidak memakai kuota.
 */
export function terdeteksiFrustrasi(pesan: string): boolean {
  const t = normalkan(pesan);
  if (FRASA_FRUSTRASI.some((f) => t.includes(f))) return true;
  // Huruf kapital semua + tanda seru berulang: marah yang ditulis, bukan diucap.
  const kapital = pesan.replace(/[^A-Za-z]/g, "");
  if (kapital.length >= 12 && kapital === kapital.toUpperCase()) return true;
  if ((pesan.match(/!/g) || []).length >= 3) return true;
  return false;
}

/**
 * Topik yang wajib langsung ke manusia, dari pengaturan PT.
 * Mengembalikan kata yang cocok supaya bisa dicatat di tiket.
 */
export function topikWajibManusia(pesan: string, daftarKoma: string): string | null {
  const t = normalkan(pesan);
  for (const mentah of String(daftarKoma || "").split(",")) {
    const topik = normalkan(mentah);
    if (topik.length >= 3 && t.includes(topik)) return topik;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Pencarian FAQ lokal
// ---------------------------------------------------------------------------

/** Memisah teks menjadi kata-kata yang berarti (membuang kata umum). */
const KATA_UMUM = new Set([
  "yang","untuk","dari","dengan","pada","adalah","saya","dan","atau","ini",
  "itu","di","ke","apa","bagaimana","kenapa","mengapa","kapan","bisa","tidak",
  "sudah","belum","akan","nya","ada","mau","juga","aja","kok","ya","gimana",
]);

function kataPenting(teks: string): string[] {
  return normalkan(teks)
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((k) => k.length >= 3 && !KATA_UMUM.has(k));
}

/**
 * Mencari FAQ paling cocok. Skor = berapa banyak kata penting pertanyaan
 * pengguna yang muncul di pertanyaan/jawaban FAQ, dibagi jumlah kata penting.
 * Ambang 0,5 dipilih agar tidak menjawab FAQ yang hanya kebetulan punya satu
 * kata sama — lebih baik diteruskan ke CS daripada menjawab salah.
 */
export function cariPengetahuan(
  pesan: string,
  daftar: ItemPengetahuan[],
): { item: ItemPengetahuan; skor: number } | null {
  const kata = kataPenting(pesan);
  if (!kata.length) return null;
  let terbaik: { item: ItemPengetahuan; skor: number } | null = null;
  for (const item of daftar) {
    const isi = `${item.question} ${item.answer}`.toLowerCase();
    const cocok = kata.filter((k) => isi.includes(k)).length;
    const skor = cocok / kata.length;
    if (!terbaik || skor > terbaik.skor) terbaik = { item, skor };
  }
  if (!terbaik || terbaik.skor < 0.5) return null;
  return terbaik;
}

// ---------------------------------------------------------------------------
// Panggilan ke Claude
// ---------------------------------------------------------------------------

const GAYA: Record<string, string> = {
  "ramah-formal":
    "Ramah dan sopan, memakai kata sapaan 'Bapak/Ibu'. Kalimat lengkap namun tidak berbelit.",
  santai: "Santai dan hangat seperti rekan kerja, tetap sopan. Hindari bahasa gaul berlebihan.",
  singkat: "Sesingkat mungkin. Jawab langsung ke inti, maksimal tiga kalimat.",
};

/**
 * Menyusun instruksi sistem.
 *
 * Fakta pengguna disisipkan sebagai data, dan AI dilarang menjawab di luar
 * fakta itu. Ini satu-satunya cara mencegah AI "mengarang" jadwal atau nilai
 * gaji yang kelihatan meyakinkan tetapi salah.
 */
export function susunInstruksi(opsi: {
  namaAsisten: string;
  gaya: string;
  fakta: FaktaPengguna;
  pengetahuan: ItemPengetahuan[];
}): string {
  const gaya = GAYA[opsi.gaya] ?? GAYA["ramah-formal"];
  // FAQ milik admin didahulukan (SOP perusahaan), lalu panduan bawaan aplikasi
  // supaya pertanyaan "cara pakai ..." selalu punya jawaban.
  const faq = [...opsi.pengetahuan, ...PENGETAHUAN_BAWAAN]
    .slice(0, 60)
    .map((k, i) => `${i + 1}. T: ${k.question}\n   J: ${k.answer}`)
    .join("\n");
  const f = opsi.fakta;
  return [
    `Anda adalah "${opsi.namaAsisten}", asisten bantuan di dalam aplikasi patroli satpam Cakra Guard.`,
    `Gaya bahasa: ${gaya}`,
    "Selalu menjawab dalam Bahasa Indonesia.",
    "",
    "ATURAN YANG TIDAK BOLEH DILANGGAR:",
    "1. Jawab HANYA berdasarkan DATA PENGGUNA dan BASIS PENGETAHUAN di bawah.",
    "2. Bila informasinya tidak ada di situ, jangan menduga. Jawab bahwa Anda",
    "   belum punya datanya dan akhiri jawaban dengan tanda [TERUSKAN].",
    "3. Jangan pernah menyebut atau menebak data pengguna lain. Anda hanya",
    "   memiliki data orang yang sedang bertanya.",
    "4. Jangan pernah menyebut NIK, nomor rekening, atau rincian nominal gaji.",
    "   Untuk hal itu arahkan pengguna membuka menu Slip Gaji di aplikasi.",
    "5. Jangan menjanjikan tindakan yang tidak bisa Anda lakukan (mengubah",
    "   jadwal, mencairkan kasbon, membatalkan absen).",
    "6. Untuk pertanyaan cara memakai aplikasi, jawab memakai panduan aplikasi",
    "   di BASIS PENGETAHUAN dan sebutkan nama menu yang harus dibuka.",
    "",
    "DATA PENGGUNA YANG BERTANYA:",
    `- Nama: ${f.nama}`,
    `- Peran: ${f.peran}`,
    `- Perusahaan: ${f.namaPt}`,
    `- Lokasi tugas: ${f.namaLokasi ?? "belum ditentukan"}`,
    `- Jadwal berikutnya: ${f.jadwalBerikut ?? "belum dijadwalkan"}`,
    `- Absen hari ini: ${f.statusAbsenHariIni ?? "belum ada catatan"}`,
    `- Slip gaji terakhir: ${f.statusSlipTerakhir ?? "belum ada"}`,
    "",
    "BASIS PENGETAHUAN:",
    faq || "(belum ada FAQ yang diisi admin)",
  ].join("\n");
}

export interface RiwayatPesan {
  peran: "pengguna" | "asisten";
  isi: string;
}

/** Memanggil Claude. Mengembalikan null bila tidak tersedia/gagal. */
export async function tanyaClaude(opsi: {
  apiKey: string;
  model: string;
  instruksi: string;
  riwayat: RiwayatPesan[];
}): Promise<{ teks: string } | { galat: string }> {
  try {
    const respons = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": opsi.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: opsi.model,
        max_tokens: 700,
        system: opsi.instruksi,
        messages: opsi.riwayat.map((m) => ({
          role: m.peran === "pengguna" ? "user" : "assistant",
          content: m.isi,
        })),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!respons.ok) {
      const tubuh = await respons.text();
      return { galat: `HTTP ${respons.status}: ${tubuh.slice(0, 200)}` };
    }
    const data = (await respons.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const teks = (data.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text || "")
      .join("\n")
      .trim();
    if (!teks) return { galat: "jawaban AI kosong" };
    return { teks };
  } catch (error) {
    return { galat: error instanceof Error ? error.message : "gagal memanggil AI" };
  }
}

/** Membaca API key AI milik satu PT (terenkripsi di database). */
export function apiKeyAi(db: Database.Database, companyId: number): string | null {
  const row = db
    .prepare(`SELECT value_encrypted FROM cs_secrets WHERE company_id = ? AND name = 'ai_api_key'`)
    .get(companyId) as { value_encrypted?: string } | undefined;
  // Cadangan: kunci global dari environment, berguna saat satu kunci dipakai
  // seluruh PT. Tetap tidak pernah dikirim ke aplikasi HP.
  return bukaRahasia(row?.value_encrypted) || process.env.ANTHROPIC_API_KEY || null;
}

/**
 * Membuat ringkasan masalah untuk notifikasi Telegram.
 *
 * Ringkasan dibuat dari pesan pengguna, lalu DISARING agar tidak membawa data
 * sensitif ke Telegram (aturan 7.6). Penyaringan dilakukan di sini, bukan
 * dipercayakan ke AI, karena AI bisa salah dan Telegram tidak bisa ditarik
 * kembali.
 */
export function saringDataSensitif(teks: string): string {
  let hasil = String(teks || "");
  // NIK 16 digit, nomor rekening 9-18 digit, nominal rupiah panjang.
  hasil = hasil.replace(/\b\d{16}\b/g, "[NIK disembunyikan]");
  hasil = hasil.replace(/\b\d{9,18}\b/g, "[nomor disembunyikan]");
  hasil = hasil.replace(
    /\bRp\.?\s?\d{1,3}([.,]\d{3})+\b/gi,
    "[nominal disembunyikan]",
  );
  return hasil;
}

/** Memotong ringkasan agar pesan Telegram tidak melebihi batas. */
export function ringkas(teks: string, maks = 400): string {
  const bersih = saringDataSensitif(teks).replace(/\s+/g, " ").trim();
  if (bersih.length <= maks) return bersih;
  return `${bersih.slice(0, maks - 1)}…`;
}

// ---------------------------------------------------------------------------
// Klasifikasi kategori & prioritas tiket (7.3)
// ---------------------------------------------------------------------------

/**
 * Kategori tiket beserta kata kuncinya.
 *
 * Dibuat dengan daftar kata kunci, BUKAN dengan memanggil AI, atas tiga
 * pertimbangan:
 *  - kategori dipakai untuk statistik "topik terbanyak"; bila AI mengarang
 *    nama kategori baru setiap kali, statistiknya menjadi tidak berarti,
 *  - klasifikasi tetap jalan saat API key belum diisi atau AI sedang gagal —
 *    justru saat itulah tiket paling banyak diteruskan ke CS,
 *  - hasilnya dapat diperiksa dan dijelaskan ke admin, serta tidak memakai kuota.
 *
 * Urutan daftar menentukan prioritas pencocokan: yang lebih spesifik dan lebih
 * mendesak diletakkan lebih dulu.
 */
export const KATEGORI_CS = [
  {
    id: "darurat",
    label: "Darurat & keselamatan",
    kata: [
      "kecelakaan", "terluka", "luka", "kebakaran", "banjir", "ancaman",
      "diancam", "dipukul", "pelecehan", "perampokan", "pencurian", "maling",
      "darurat", "pingsan", "sakit parah", "dibawa ke rumah sakit",
    ],
    prioritas: "tinggi" as const,
  },
  {
    id: "gaji",
    label: "Gaji & slip",
    kata: [
      "gaji", "slip", "payroll", "upah", "thr", "tunjangan", "potongan",
      "bpjs", "pph", "pajak", "lembur tidak dibayar", "belum dibayar",
      "transfer", "rekening",
    ],
    prioritas: "tinggi" as const,
  },
  {
    id: "kasbon",
    label: "Kasbon",
    kata: ["kasbon", "pinjaman", "cicilan", "utang", "kas bon"],
    prioritas: "normal" as const,
  },
  {
    id: "absensi",
    label: "Absensi",
    kata: [
      "absen", "absensi", "check in", "checkin", "check out", "checkout",
      "terlambat", "alpa", "izin", "cuti", "sakit", "selfie", "face id",
      "wajah", "geofence", "radius", "lokasi tidak terdeteksi",
    ],
    prioritas: "normal" as const,
  },
  {
    id: "jadwal",
    label: "Jadwal & shift",
    kata: [
      "jadwal", "shift", "roster", "tukar shift", "ganti shift", "libur",
      "belum dijadwalkan", "jam kerja", "rotasi",
    ],
    prioritas: "normal" as const,
  },
  {
    id: "patroli",
    label: "Patroli & checkpoint",
    kata: ["patroli", "checkpoint", "scan", "barcode", "qr", "titik patroli", "ronde"],
    prioritas: "normal" as const,
  },
  {
    id: "akun",
    label: "Akun & login",
    kata: [
      "login", "masuk aplikasi", "kata sandi", "password", "sandi", "pin",
      "lupa", "terlogout", "logout sendiri", "keluar dari akun", "akun terkunci",
      "otp", "verifikasi",
    ],
    prioritas: "normal" as const,
  },
  {
    id: "aplikasi",
    label: "Kendala aplikasi",
    kata: [
      "error", "galat", "force close", "keluar sendiri", "lemot", "lambat",
      "tidak bisa dibuka", "blank", "putih", "crash", "notifikasi tidak muncul",
      "gps", "kamera", "baterai",
    ],
    prioritas: "normal" as const,
  },
] as const;

export type KategoriCs = (typeof KATEGORI_CS)[number]["id"] | "umum";
export type PrioritasCs = "rendah" | "normal" | "tinggi";

export interface HasilKlasifikasi {
  kategori: KategoriCs;
  label: string;
  prioritas: PrioritasCs;
  /** Kata yang membuat kategori ini terpilih; dicatat agar bisa diperiksa. */
  kataCocok: string[];
}

/**
 * Menentukan kategori & prioritas dari isi pesan.
 *
 * Prioritas dinaikkan menjadi "tinggi" bila pengguna terdeteksi kesal atau
 * topiknya wajib ditangani manusia — keluhan yang sudah memanas tidak boleh
 * menunggu di belakang pertanyaan biasa.
 */
export function klasifikasiTiket(
  pesan: string,
  opsi: { frustrasi?: boolean; topikWajib?: boolean } = {},
): HasilKlasifikasi {
  const teks = normalkan(pesan);
  let terpilih: HasilKlasifikasi = {
    kategori: "umum",
    label: "Umum",
    prioritas: "normal",
    kataCocok: [],
  };

  for (const kat of KATEGORI_CS) {
    const cocok = kat.kata.filter((k) => teks.includes(k));
    if (cocok.length) {
      terpilih = {
        kategori: kat.id,
        label: kat.label,
        prioritas: kat.prioritas,
        kataCocok: cocok.slice(0, 4),
      };
      break;
    }
  }

  const urutan: PrioritasCs[] = ["rendah", "normal", "tinggi"];
  const naikkan = (ke: PrioritasCs) => {
    if (urutan.indexOf(ke) > urutan.indexOf(terpilih.prioritas)) {
      terpilih = { ...terpilih, prioritas: ke };
    }
  };
  if (opsi.frustrasi || opsi.topikWajib) naikkan("tinggi");

  return terpilih;
}

/** Label kategori untuk ditampilkan; aman untuk nilai lama/tak dikenal. */
export function labelKategori(id: string): string {
  const found = KATEGORI_CS.find((k) => k.id === id);
  return found?.label ?? (id === "umum" ? "Umum" : id);
}
