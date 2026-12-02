/**
 * PM2 - Cakra Guard Node.js API
 *
 * Jalankan dari root project di VPS:
 *   mkdir -p logs
 *   pm2 start deploy/node/ecosystem.config.cjs
 *   pm2 save
 *   pm2 startup
 *
 * Catatan:
 * - `cwd` dihitung relatif terhadap file ini (deploy/node -> root project),
 *   jadi tidak perlu diedit walau lokasi project berbeda.
 * - NODE_ENV=production wajib: mematikan middleware Vite dev dan menyajikan
 *   hasil build `dist/` bila web juga dilayani Node.
 * - HOST=127.0.0.1 membuat port 3001 hanya bisa diakses dari mesin VPS.
 *   Nginx tetap bisa menjangkau lewat loopback; port tidak terbuka ke internet.
 */
const path = require("path");

const root = path.resolve(__dirname, "../..");

module.exports = {
  apps: [
    {
      name: "cakra-api",
      cwd: root,
      // tsx dipakai karena server/index.ts mengimpor file .ts lain.
      script: "node_modules/tsx/dist/cli.mjs",
      args: "server/index.ts",
      interpreter: "node",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "700M",
      restart_delay: 3000,
      kill_timeout: 5000,
      time: true,
      merge_logs: true,
      out_file: path.join(root, "logs", "cakra-api.out.log"),
      error_file: path.join(root, "logs", "cakra-api.error.log"),
      env: {
        NODE_ENV: "production",
        PORT: "3001",
        HOST: "127.0.0.1",
      },
    },
  ],
};
