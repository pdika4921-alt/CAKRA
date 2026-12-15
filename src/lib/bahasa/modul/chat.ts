/**
 * Kamus modul "chat". Kunci WAJIB berawalan "chat." supaya tidak bentrok
 * dengan modul lain. chatEn harus punya kunci yang sama persis dengan chatId
 * (dicek TypeScript).
 */
export const chatId = {
} as const;

export const chatEn: Record<keyof typeof chatId, string> = {
};
