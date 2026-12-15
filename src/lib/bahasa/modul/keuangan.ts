/**
 * Kamus modul "keuangan". Kunci WAJIB berawalan "keuangan." supaya tidak bentrok
 * dengan modul lain. keuanganEn harus punya kunci yang sama persis dengan keuanganId
 * (dicek TypeScript).
 */
export const keuanganId = {
} as const;

export const keuanganEn: Record<keyof typeof keuanganId, string> = {
};
