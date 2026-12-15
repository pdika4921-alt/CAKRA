/**
 * Kamus modul "patroli". Kunci WAJIB berawalan "patroli." supaya tidak bentrok
 * dengan modul lain. patroliEn harus punya kunci yang sama persis dengan patroliId
 * (dicek TypeScript).
 */
export const patroliId = {
} as const;

export const patroliEn: Record<keyof typeof patroliId, string> = {
};
