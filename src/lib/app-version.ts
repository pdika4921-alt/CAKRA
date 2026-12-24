/** Versi aplikasi yang tampil di layar login & profil. Naikkan setiap build APK. */
export const APP_VERSION = "1.4.0";
export const APP_BUILD = "24-12-2026";
export const APP_VERSION_LABEL = `Versi ${APP_VERSION} · build ${APP_BUILD}`;

/**
 * versionCode APK paling rendah yang cocok dengan bundel web ini.
 *
 * Pembaruan web otomatis (tanpa APK baru) hanya dikirim ke HP dengan
 * versionCode >= angka ini. NAIKKAN ke versionCode APK baru setiap kali
 * bagian native berubah (plugin Java baru/berubah, izin baru, plugin
 * Capacitor baru) — HP lama lalu diminta Update APK, bukan diberi tampilan
 * yang memanggil fitur native yang belum mereka punya.
 */
export const MIN_NATIVE_CODE = 50;

/** Id bundel web (waktu build), diisi Vite. 0 saat dijalankan tanpa Vite. */
export const WEB_BUILD_ID: number =
  typeof __WEB_BUILD_ID__ !== "undefined" ? Number(__WEB_BUILD_ID__) : 0;
