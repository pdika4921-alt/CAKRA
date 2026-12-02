import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.aplikasipatroli.patroli",
  appName: "Cakra Guard",
  webDir: "dist",
  server: {
    // Skema http membuat origin WebView menjadi http://localhost.
    androidScheme: "http",
    // Diperlukan jika backend dipanggil lewat http://IP-LAN:3001.
    cleartext: true,
  },
};

export default config;
