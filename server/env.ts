// Memuat variabel .env sedini mungkin.
//
// Modul ini WAJIB diimpor paling awal (sebelum modul lain yang membaca
// process.env saat dievaluasi, mis. auth.ts yang membaca SESSION_SECRET).
// Tanpa ini, `dotenv.config()` yang dipanggil di badan index.ts berjalan
// setelah auth.ts dievaluasi, sehingga SESSION_SECRET dari .env terabaikan
// dan semua token sesi hangus setiap server di-restart.
import dotenv from "dotenv";

dotenv.config();
