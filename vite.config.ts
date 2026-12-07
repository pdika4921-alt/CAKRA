import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

// `__dirname` tidak tersedia saat Vite memuat config sebagai ESM native
// (configLoader: 'native', calon default di versi mayor berikutnya).
// Butuh Node 20.11+ — lihat prasyarat di README.
const rootDir = import.meta.dirname;

export default defineConfig(({ mode }) => {
  // Vite 6 memblokir Host yang tidak dikenal (403 "Blocked request"). Saat
  // aplikasi diakses lewat domain di belakang Nginx, daftarkan host dari env.
  const allowedHostEntries = [
    ...(process.env.VITE_ALLOWED_HOSTS || '').split(','),
    ...(process.env.CORS_ORIGINS || '').split(','),
    ...(process.env.PUBLIC_HOSTS || '').split(','),
  ]
    .map((value) => value.trim())
    .filter(Boolean);
  const allowAllHosts = allowedHostEntries.includes('*');
  const allowedHosts = Array.from(
    new Set(
      allowedHostEntries
        .filter((value) => value !== '*')
        .map((value) => {
          try {
            return new URL(value).hostname.toLowerCase();
          } catch {
            return value.split(':')[0].toLowerCase();
          }
        })
        .filter(Boolean),
    ),
  );

  return {
    // Gunakan path relatif agar hasil build dapat di-host di root maupun subfolder cPanel.
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Nama aplikasi di index.html hanya diganti pada build APK.
      {
        name: 'android-app-name',
        apply: 'build',
        transformIndexHtml(html) {
          if (mode !== 'android') return html;
          return html.replace(/Aplikasi Patroli/g, 'Cakra Guard');
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Halaman beranda tidak dipakai di APK. Buang chunk-nya supaya tidak
      // ikut terkemas ke assets Capacitor.
      {
        name: 'strip-landing-page-from-android',
        apply: 'build',
        closeBundle(): void {
          if (mode !== 'android') return;
          const assetsDir = path.resolve(rootDir, 'dist/assets');
          if (!fs.existsSync(assetsDir)) return;
          for (const file of fs.readdirSync(assetsDir)) {
            // `landing-art` dipakai ilustrasi login, jangan dihapus.
            if (file.startsWith("landing-") && !file.startsWith("landing-art-") && file.endsWith(".js")) {
              fs.unlinkSync(path.join(assetsDir, file));
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, 'src'),
      },
    },
    server: {
      // HMR & file watching dapat dimatikan lewat env var DISABLE_HMR=true
      // (untuk menghemat CPU saat environment berjalan tanpa perubahan kode).
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      allowedHosts: allowAllHosts ? true : allowedHosts,
    },
  };
});
