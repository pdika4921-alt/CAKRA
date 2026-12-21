import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { pantauInsetSistem } from './lib/layanan-tugas';
import { pasangTombolMorph } from './lib/tombol-morph';

/**
 * Penanda APK dipasang dari MODE build, bukan dari deteksi runtime Capacitor.
 *
 * Deteksi runtime terbukti tidak bisa diandalkan di sini: kelas is-apk tidak
 * pernah terpasang pada APK vc11, sehingga --app-safe-top tetap 0px dan kartu
 * hero Payroll tergambar di balik status bar. MODE diputuskan saat bundel
 * dibuat sehingga selalu benar di APK.
 *
 * platform.ts sengaja TIDAK diimpor: berkas itu ikut terbawa ke berkas uji
 * yang dijalankan tsx tanpa Vite, dan import.meta.env di sana undefined.
 */
if (import.meta.env.MODE === "android") {
  document.documentElement.classList.add("is-apk");
}

// Nilai inset yang sebenarnya diambil dari Android; kelas di atas hanya dasar.
pantauInsetSistem();

// Semua tombol berubah bentuk (morph) halus saat ditekan.
pasangTombolMorph();

createRoot(document.getElementById('root')!).render(<App />);
