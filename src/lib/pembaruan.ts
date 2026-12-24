/**
 * Jembatan ke plugin Android "Pembaruan" + pengecekan ke VPS.
 * Server: server/pembaruan.ts. Native: PluginPembaruan.java.
 *
 * Aman dipanggil di web / APK lama: tanpa plugin, semua fungsi netral.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { apiUrl } from "./api-base";
import { WEB_BUILD_ID } from "./app-version";

export interface BerkasWeb { p: string; h: string; u: number }
export interface TawaranWeb {
  id: number; versi: string; dibuat: string; dasarUrl: string; total: number; berkas: BerkasWeb[];
}
export interface TawaranApk {
  versionCode: number; versionName: string; catatan: string; wajib: boolean;
  ukuran: number; sha256: string; url: string;
}
export interface HasilCek { web: TawaranWeb | null; apk: TawaranApk | null }

export interface InfoNative {
  versionCode: number; versionName: string; idDitolak: number; idSiap: number; bisaPasang: boolean;
}

interface PluginPembaruan {
  info(): Promise<InfoNative>;
  konfirmasi(): Promise<void>;
  siapkanWeb(o: { id: string; dasarUrl: string; berkas: BerkasWeb[] }): Promise<{ id: number; diunduh: number; total: number }>;
  terapkan(): Promise<void>;
  unduhApk(o: { url: string; sha256: string; versionCode: number }): Promise<{ jalur: string }>;
  pasangApk(o: { jalur: string }): Promise<{ perluIzin: boolean }>;
  addListener(
    e: "progresWeb" | "progresApk",
    f: (d: { selesai?: number; total?: number; sudah?: number }) => void,
  ): Promise<PluginListenerHandle>;
}

const Pembaruan = registerPlugin<PluginPembaruan>("Pembaruan");

export function pembaruanTersedia(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("Pembaruan");
}

export async function infoNative(): Promise<InfoNative | null> {
  if (!pembaruanTersedia()) return null;
  try {
    return await Pembaruan.info();
  } catch {
    return null;
  }
}

/** Tandai bundel yang sedang dimuat sudah tampil normal (cegah rollback). */
export async function konfirmasiBundel(): Promise<void> {
  if (!pembaruanTersedia()) return;
  try {
    await Pembaruan.konfirmasi();
  } catch {
    // abaikan
  }
}

export async function cekPembaruan(versionCode: number): Promise<HasilCek> {
  const url = apiUrl(`/api/pembaruan/cek?vc=${versionCode}&web=${WEB_BUILD_ID}`);
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as HasilCek;
}

export async function siapkanWeb(
  w: TawaranWeb,
  onProgres?: (selesai: number, total: number) => void,
): Promise<void> {
  const h = onProgres
    ? await Pembaruan.addListener("progresWeb", (d) => onProgres(d.selesai ?? 0, d.total ?? 0))
    : null;
  try {
    await Pembaruan.siapkanWeb({ id: String(w.id), dasarUrl: apiUrl(w.dasarUrl), berkas: w.berkas });
  } finally {
    await h?.remove();
  }
}

export function terapkanWeb(): Promise<void> {
  return Pembaruan.terapkan();
}

export async function unduhDanPasangApk(
  a: TawaranApk,
  onProgres?: (sudah: number, total: number) => void,
): Promise<{ perluIzin: boolean; jalur: string }> {
  const h = onProgres
    ? await Pembaruan.addListener("progresApk", (d) => onProgres(d.sudah ?? 0, d.total ?? a.ukuran))
    : null;
  try {
    const { jalur } = await Pembaruan.unduhApk({ url: apiUrl(a.url), sha256: a.sha256, versionCode: a.versionCode });
    const { perluIzin } = await Pembaruan.pasangApk({ jalur });
    return { perluIzin, jalur };
  } finally {
    await h?.remove();
  }
}

export function pasangApkTerunduh(jalur: string): Promise<{ perluIzin: boolean }> {
  return Pembaruan.pasangApk({ jalur });
}

/** Event global: tombol "Cek pembaruan" di Profil memicu pengecekan manual. */
export const EVENT_CEK_MANUAL = "cakra:cek-pembaruan";

export function formatUkuran(b: number): string {
  if (b >= 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(b / 1024))} KB`;
}
