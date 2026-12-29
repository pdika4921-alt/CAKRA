/**
 * Saringan PT & site per halaman (Statistik, Aktivitas Tim, Kendali Patroli,
 * Approval, Laporan, Chat, Barcode).
 *
 * - Akun lintas PT (Super Admin, Pemantau): memilih PT (termasuk "Semua PT")
 *   dan site (termasuk "Semua site").
 * - Supervisor: memilih site di PT-nya sendiri (termasuk "Semua site").
 * - Peran lain: mengikuti pilihan PT/site di header (saringan tidak tampil),
 *   kecuali halaman meminta `siteUntukSemua`.
 *
 * Saringan ini milik halaman masing-masing dan TIDAK mengubah pilihan di
 * header aplikasi. "Semua PT" dikirim ke server sebagai companyId=semua dan
 * hanya dihormati server untuk akun lintas PT; perubahan data tetap memakai
 * PT milik baris data yang diubah.
 */
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useBahasa } from "@/lib/bahasa";
import { lintasPt } from "@/lib/rbac";

export const SEMUA_PT = "semua";

export interface SaringPtSiteState {
  /** PT yang dipakai halaman; null bila "Semua PT" dipilih. */
  pt: number | null;
  /** true bila "Semua PT" dipilih. */
  semuaPt: boolean;
  /** Nilai companyId untuk dikirim ke server: "semua", id PT, atau null. */
  ptParam: string | null;
  /** Site yang dipakai halaman; null = semua site. */
  site: number | null;
  bolehPt: boolean;
  bolehSite: boolean;
  setPt: (id: number | typeof SEMUA_PT | null) => void;
  setSite: (id: number | null) => void;
}

export function useSaringPtSite(
  opsi: { tanpaSite?: boolean; tanpaSemuaPt?: boolean; siteUntukSemua?: boolean; awalSemuaPt?: boolean } = {},
): SaringPtSiteState {
  const { user, selectedCompanyId, selectedSiteId } = useAuth();
  const bolehPt = lintasPt(user?.role);
  const bolehSite =
    !opsi.tanpaSite && (bolehPt || user?.role === "supervisor" || Boolean(opsi.siteUntukSemua));
  const [pilihan, setPilihan] = useState<number | typeof SEMUA_PT | null>(
    opsi.awalSemuaPt && bolehPt ? SEMUA_PT : null,
  );
  // "Semua PT" sejak awal berarti juga semua site.
  const [site, setSite] = useState<number | null>(opsi.awalSemuaPt && bolehPt ? null : selectedSiteId);
  const semuaPt = bolehPt && !opsi.tanpaSemuaPt && pilihan === SEMUA_PT;
  const pt = semuaPt
    ? null
    : bolehPt && typeof pilihan === "number"
      ? pilihan
      : selectedCompanyId;
  return {
    pt,
    semuaPt,
    ptParam: semuaPt ? SEMUA_PT : pt ? String(pt) : null,
    site: bolehSite ? site : selectedSiteId,
    bolehPt,
    bolehSite,
    setPt: (id) => {
      setPilihan(id);
      setSite(null);
    },
    setSite,
  };
}

export function SaringPtSite({
  saring,
  label,
  onUbah,
  tanpaSemuaPt = false,
}: {
  saring: SaringPtSiteState;
  label: string;
  /** Dipanggil setelah PT atau site berubah (mis. menutup panel rincian). */
  onUbah?: () => void;
  /** Sembunyikan opsi "Semua PT" (halaman yang wajib satu PT). */
  tanpaSemuaPt?: boolean;
}) {
  const { companies, sites } = useAuth();
  const { t } = useBahasa();
  if (!saring.bolehPt && !saring.bolehSite) return null;
  const namaPt = new Map(companies.map((c) => [c.id, c.name]));
  const daftarSite = sites
    .filter((st) => saring.semuaPt || !saring.pt || st.company_id === saring.pt)
    .slice()
    .sort((a, b) =>
      saring.semuaPt
        ? (namaPt.get(a.company_id) ?? "").localeCompare(namaPt.get(b.company_id) ?? "", "id") ||
          a.name.localeCompare(b.name, "id")
        : a.name.localeCompare(b.name, "id"),
    );
  return (
    <div className="lp-saring-ptsite" aria-label={label}>
      {saring.bolehPt ? (
        <label>
          <span>{t("patroli.cpPt")}</span>
          <select
            value={saring.semuaPt ? SEMUA_PT : saring.pt ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              saring.setPt(v === SEMUA_PT ? SEMUA_PT : Number(v) || null);
              onUbah?.();
            }}
          >
            {tanpaSemuaPt ? null : <option value={SEMUA_PT}>{t("umum.semuaPt")}</option>}
            {[...companies]
              .sort((a, b) => a.name.localeCompare(b.name, "id"))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
      ) : null}
      {saring.bolehSite ? (
        <label>
          <span>{t("patroli.cpSite")}</span>
          <select
            value={saring.site ?? ""}
            onChange={(e) => {
              saring.setSite(Number(e.target.value) || null);
              onUbah?.();
            }}
          >
            <option value="">{t("peta.semuaSite")}</option>
            {daftarSite.map((st) => (
              <option key={st.id} value={st.id}>
                {saring.semuaPt ? `${st.name} · ${namaPt.get(st.company_id) ?? "-"}` : st.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  );
}
