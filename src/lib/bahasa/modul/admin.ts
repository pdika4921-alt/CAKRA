/**
 * Kamus modul "admin". Kunci WAJIB berawalan "admin." supaya tidak bentrok
 * dengan modul lain. adminEn harus punya kunci yang sama persis dengan adminId
 * (dicek TypeScript).
 */
export const adminId = {
} as const;

export const adminEn: Record<keyof typeof adminId, string> = {
};
