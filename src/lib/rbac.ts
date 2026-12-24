/**
 * Katalog izin (RBAC) yang dipakai bersama oleh server dan frontend.
 *
 * Aturan utama:
 * - `super_admin` adalah peran platform (lintas perusahaan).
 * - `pemantau` memantau SEMUA PT & area, tetapi hanya melihat (tanpa izin
 *   mengubah apa pun). Hanya Super Admin yang dapat mengangkatnya.
 * - `owner` adalah pemilik perusahaan: akses penuh, tetapi hanya pada PT miliknya.
 * - `company_admin` mengontrol operasional perusahaan tanpa hak approval.
 * - `supervisor` (Kepala Regu) dan `guard` (Petugas) dibatasi pada data sendiri
 *   untuk payroll/absensi/kasbon sesuai pengaturan.
 * - `client` tetap read-only.
 *
 * Semua izin dapat diubah Super Admin per perusahaan lewat halaman Pengaturan,
 * sehingga penamaan jabatan dan hak akses bisa disesuaikan tanpa mengubah kode.
 */

export const ROLE_KEYS = [
  "super_admin",
  "owner",
  "company_admin",
  "supervisor",
  "guard",
  "client",
  "pemantau",
] as const;

export type RoleKey = (typeof ROLE_KEYS)[number];

/** Label default; dapat diganti per perusahaan lewat pengaturan RBAC. */
export const DEFAULT_ROLE_LABELS: Record<RoleKey, string> = {
  super_admin: "Super Admin",
  owner: "Owner",
  company_admin: "Admin Perusahaan",
  supervisor: "Kepala Regu",
  guard: "Petugas",
  client: "Klien (Read-Only)",
  pemantau: "Pemantau (Semua PT)",
};

export const PERMISSION_GROUPS = [
  "Umum",
  "Peta & SOS",
  "Absensi",
  "Patroli",
  "Insiden",
  "Chat",
  "Shift",
  "Payroll",
  "Kasbon",
  "Approval & Laporan",
  "Administrasi",
] as const;

export type PermissionGroup = (typeof PERMISSION_GROUPS)[number];

export interface PermissionDef {
  key: string;
  label: string;
  group: PermissionGroup;
  hint?: string;
}

export const PERMISSION_CATALOG: PermissionDef[] = [
  { key: "dashboard.view", label: "Melihat dashboard", group: "Umum" },

  { key: "monitoring.view", label: "Melihat peta & personel", group: "Peta & SOS" },
  { key: "sos.trigger", label: "Mengirim SOS", group: "Peta & SOS" },
  {
    key: "sos.respond",
    label: "Merespons SOS",
    group: "Peta & SOS",
    hint: "Menerima popup wajib respons dan mengubah status SOS.",
  },

  { key: "attendance.self", label: "Absen sendiri (masuk/pulang)", group: "Absensi" },
  {
    key: "attendance.view_all",
    label: "Melihat absensi personel lain",
    group: "Absensi",
    hint: "Jika dimatikan, pengguna hanya melihat absensinya sendiri.",
  },
  { key: "attendance.approve", label: "Koreksi / setujui absensi & cuti", group: "Absensi" },

  { key: "patrols.self", label: "Melakukan patroli & scan checkpoint", group: "Patroli" },
  {
    key: "patrols.view_all",
    label: "Melihat laporan patroli personel lain",
    group: "Patroli",
  },
  { key: "patrols.manage", label: "Mengelola checkpoint / barcode", group: "Patroli" },

  { key: "incidents.report", label: "Melaporkan insiden", group: "Insiden" },
  {
    key: "incidents.view_all",
    label: "Melihat insiden personel lain",
    group: "Insiden",
  },
  { key: "incidents.manage", label: "Menindaklanjuti / menutup insiden", group: "Insiden" },

  { key: "chat.use", label: "Menggunakan chat", group: "Chat" },
  { key: "chat.moderate", label: "Moderasi pesan chat", group: "Chat" },
  {
    key: "chat.manage_rooms",
    label: "Membuat grup chat baru",
    group: "Chat",
    hint: "Membuat grup di PT sendiri dan memilih anggotanya. Bawaan: Super Admin & Owner.",
  },

  {
    key: "cs.use",
    label: "Membuka Bantuan / Customer Service",
    group: "Chat",
    hint: "Semua peran lapangan perlu ini agar bisa minta bantuan.",
  },
  {
    key: "cs.manage",
    label: "Mengelola CS, FAQ & bot Telegram",
    group: "Chat",
    hint: "Menambah petugas CS (maks. 3), mengisi token bot, dan mengubah basis pengetahuan.",
  },
  {
    key: "cs.view_all",
    label: "Melihat semua tiket CS",
    group: "Chat",
    hint: "Bila dimatikan, pengguna hanya melihat tiketnya sendiri.",
  },

  { key: "shifts.view", label: "Melihat jadwal shift", group: "Shift" },
  { key: "shifts.manage", label: "Mengatur roster shift", group: "Shift" },
  { key: "shifts.swap", label: "Mengajukan tukar shift", group: "Shift" },
  { key: "shifts.approve", label: "Menyetujui tukar shift", group: "Shift" },

  { key: "payroll.self", label: "Melihat slip payroll sendiri", group: "Payroll" },
  {
    key: "payroll.view_all",
    label: "Melihat payroll personel lain",
    group: "Payroll",
    hint: "Jika dimatikan, pengguna hanya melihat slip payroll dirinya sendiri.",
  },
  { key: "payroll.manage", label: "Mengelola periode & komponen payroll", group: "Payroll" },

  { key: "kasbon.self", label: "Mengajukan kasbon", group: "Kasbon" },
  {
    key: "kasbon.view_all",
    label: "Melihat kasbon personel lain",
    group: "Kasbon",
    hint: "Jika dimatikan, pengguna hanya melihat kasbon dirinya sendiri.",
  },
  { key: "kasbon.approve", label: "Menyetujui kasbon (tahap Kepala Regu)", group: "Kasbon" },
  {
    key: "kasbon.approve_final",
    label: "Approval final kasbon",
    group: "Kasbon",
    hint: "Super Admin secara default tidak memiliki izin ini.",
  },

  { key: "approval.view", label: "Membuka menu Approval", group: "Approval & Laporan" },
  { key: "reports.view", label: "Melihat & mengekspor laporan", group: "Approval & Laporan" },

  { key: "users.manage", label: "Mengelola akun pengguna", group: "Administrasi" },
  { key: "settings.view", label: "Melihat pengaturan perusahaan", group: "Administrasi" },
  { key: "settings.manage", label: "Mengubah pengaturan perusahaan", group: "Administrasi" },
  {
    key: "rbac.manage",
    label: "Mengatur peran, nama jabatan & hak akses",
    group: "Administrasi",
  },
  { key: "alarm.manage", label: "Mengatur nada alarm SOS", group: "Administrasi" },
];

export type PermissionKey = string;

export type PermissionMap = Record<string, boolean>;

function allPermissions(value: boolean): PermissionMap {
  const map: PermissionMap = {};
  for (const item of PERMISSION_CATALOG) map[item.key] = value;
  return map;
}

/**
 * Izin yang BOLEH dimiliki Pemantau. Semuanya hanya melihat; izin lain selalu
 * dimatikan, juga bila template peran diubah lewat halaman RBAC.
 */
export const IZIN_PEMANTAU = [
  "dashboard.view",
  "monitoring.view",
  "attendance.self",
  "attendance.view_all",
  "patrols.view_all",
  "incidents.view_all",
  "shifts.view",
  "reports.view",
  "cs.use",
  // Chat semua anggota & kirim atensi seperti Danru, di PT mana pun.
  "chat.use",
] as const;

function permissionsOnly(enabled: readonly string[]): PermissionMap {
  const map = allPermissions(false);
  for (const key of enabled) if (key in map) map[key] = true;
  return map;
}

/** Peran yang boleh melihat data lintas PT (memilih PT mana pun). */
export function lintasPt(role: string | null | undefined): boolean {
  return role === "super_admin" || role === "pemantau";
}

/** Salin default lalu terapkan pengecualian. */
function permissionsWith(disabled: string[] = []): PermissionMap {
  const map = allPermissions(true);
  for (const key of disabled) map[key] = false;
  return map;
}

export const DEFAULT_ROLE_PERMISSIONS: Record<RoleKey, PermissionMap> = {
  // Super Admin: semua aturan kecuali approval kasbon.
  super_admin: permissionsWith(["kasbon.approve", "kasbon.approve_final"]),

  // Owner: semua operasional bisa, tetapi seluruh kueri dibatasi ke PT miliknya.
  // Pengaturan RBAC & alarm tetap menjadi kewenangan Super Admin.
  owner: permissionsWith(["rbac.manage", "alarm.manage"]),

  // Admin perusahaan: kontrol semua operasional, tetapi tidak boleh approval.
  company_admin: permissionsWith([
    "chat.manage_rooms",
    "approval.view",
    "attendance.approve",
    "shifts.approve",
    "kasbon.approve",
    "kasbon.approve_final",
    "rbac.manage",
    "alarm.manage",
  ]),

  // Kepala Regu: operasional lapangan + approval tahap pertama.
  supervisor: permissionsWith([
    "chat.manage_rooms",
    // Kepala Regu boleh melihat tiket anggotanya, tetapi pengaturan bot
    // Telegram dan token tetap kewenangan Admin PT/Super Admin.
    "cs.manage",
    "payroll.view_all",
    "payroll.manage",
    "patrols.manage",
    "users.manage",
    "settings.view",
    "settings.manage",
    "rbac.manage",
    "alarm.manage",
    "kasbon.approve_final",
  ]),

  // Petugas: data sendiri, tanpa approval.
  guard: permissionsWith([
    "chat.manage_rooms",
    "sos.respond",
    // Petugas boleh MEMINTA bantuan (cs.use tetap aktif), tetapi tidak boleh
    // mengelola bot/FAQ maupun membaca tiket rekannya.
    "cs.manage",
    "cs.view_all",
    "attendance.view_all",
    "attendance.approve",
    "patrols.view_all",
    "patrols.manage",
    "incidents.view_all",
    "incidents.manage",
    "chat.moderate",
    "shifts.manage",
    "shifts.approve",
    "payroll.view_all",
    "payroll.manage",
    "kasbon.view_all",
    "kasbon.approve",
    "kasbon.approve_final",
    "approval.view",
    "users.manage",
    "settings.view",
    "settings.manage",
    "rbac.manage",
    "alarm.manage",
  ]),

  // Klien: baca saja.
  client: permissionsWith([
    "chat.manage_rooms",
    "sos.trigger",
    "cs.manage",
    "cs.view_all",
    "sos.respond",
    "attendance.self",
    "attendance.approve",
    "patrols.self",
    "patrols.manage",
    "incidents.report",
    "incidents.manage",
    "chat.use",
    "chat.moderate",
    "shifts.manage",
    "shifts.swap",
    "shifts.approve",
    // Klien tidak boleh melihat gaji petugas (data pribadi karyawan).
    "payroll.self",
    "payroll.view_all",
    "payroll.manage",
    "kasbon.self",
    "kasbon.view_all",
    "kasbon.approve",
    "kasbon.approve_final",
    "approval.view",
    "users.manage",
    "settings.view",
    "settings.manage",
    "rbac.manage",
    "alarm.manage",
  ]),

  // Pemantau: lihat saja, semua PT & area.
  pemantau: permissionsOnly(IZIN_PEMANTAU),
};

export function isRoleKey(value: string): value is RoleKey {
  return (ROLE_KEYS as readonly string[]).includes(value);
}

export function roleLabel(role: string): string {
  return isRoleKey(role) ? DEFAULT_ROLE_LABELS[role] : role;
}

/**
 * Gabungkan default peran dengan override dari database. Hanya key yang
 * dikenal yang dipakai agar data lama/asing tidak bocor ke UI.
 */
export function normalizePermissionMap(
  role: RoleKey,
  override?: Record<string, unknown> | null,
): PermissionMap {
  const base = DEFAULT_ROLE_PERMISSIONS[role] ?? allPermissions(false);
  const result: PermissionMap = { ...base };
  if (override && typeof override === "object") {
    for (const item of PERMISSION_CATALOG) {
      const value = (override as Record<string, unknown>)[item.key];
      if (typeof value === "boolean") result[item.key] = value;
    }
  }
  // Super Admin tidak boleh kehilangan akses pengaturan RBAC agar tidak
  // terkunci dari halaman konfigurasi.
  if (role === "super_admin") result["rbac.manage"] = true;
  // Pemantau tidak pernah boleh punya izin mengubah, apa pun isi override-nya.
  if (role === "pemantau") {
    for (const key of Object.keys(result)) {
      if (!(IZIN_PEMANTAU as readonly string[]).includes(key)) result[key] = false;
    }
  }
  return result;
}

export function hasPermission(
  permissions: PermissionMap | null | undefined,
  key: string,
): boolean {
  if (!permissions) return false;
  return permissions[key] === true;
}
