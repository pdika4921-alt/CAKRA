import { Capacitor } from "@capacitor/core";

// Mode "android" dipakai oleh `vite build --mode android` saat membuat APK.
// Nilainya dikompilasi ke dalam bundle, sehingga cabang web bisa dibuang
// sepenuhnya dari APK oleh Vite.
export const IS_ANDROID_BUILD = import.meta.env.MODE === "android";

// Runtime check tetap dipakai untuk build web yang dijalankan di dalam
// WebView Capacitor (misalnya saat development).
export const IS_NATIVE_APP = IS_ANDROID_BUILD || Capacitor.isNativePlatform();
