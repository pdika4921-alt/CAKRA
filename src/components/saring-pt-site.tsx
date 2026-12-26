/**
 * Saringan PT & site per halaman (Statistik, Aktivitas Tim, Kendali Patroli).
 *
 * - Akun lintas PT (Super Admin, Pemantau): memilih PT dan site.
 * - Supervisor: memilih site di PT-nya sendiri.
 * - Peran lain: mengikuti pilihan PT/site di header (saringan tidak tampil).
 *
 * Saringan ini milik halaman masing-masing dan TIDAK mengubah pilihan di
 * header aplikasi. Server tetap mengunci PT untuk akun PT.
 */
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useBahasa } from "@/lib/bahasa";
import { lintasPt } from "@/lib/rbac";

export interface SaringPtSiteState {
  /** PT yang dipakai halaman (hasil saringan, atau PT header). */
  pt: number | null;
  /** Site yang dipakai halaman; null = semua site. */
  site: number | null;
  bolehPt: boolean;
  bolehSite: boolean;
  setPt: (id: number | null) => void;
  setSite: (id: number | null) => void;
}

export function useSaringPtSite(opsi: { tanpaSite?: boolean } = {}): SaringPtSiteState {
  const { user, selectedCompanyId, selectedSiteId } = useAuth();
  const bolehPt = lintasPt(user?.role);
  const bolehSite = !opsi.tanpaSite && (bolehPt || user?.role === "supervisor");
  const [pt, setPtState] = useState<number | null>(null);
  const [site, setSite] = useState<number | null>(selectedSiteId);
  return {
    pt: bolehPt ? pt ?? selectedCompanyId : selectedCompanyId,
    site: bolehSite ? site : selectedSiteId,
    bolehPt,
    bolehSite,
    setPt: (id) => {
      setPtState(id);
      setSite(null);
    },
    setSite,
  };
}

export function SaringPtSite({
  saring,
  label,
  onUbah,
}: {
  saring: SaringPtSiteState;
  label: string;
  /** Dipanggil setelah PT atau site berubah (mis. menutup panel rincian). */
  onUbah?: () => void;
}) {
  const { companies, sites } = useAuth();
  const { t } = useBahasa();
  if (!saring.bolehPt && !saring.bolehSite) return null;
  return (
    <div className="lp-saring-ptsite" aria-label={label}>
      {saring.bolehPt ? (
        <label>
          <span>{t("patroli.cpPt")}</span>
          <select
            value={saring.pt ?? ""}
            onChange={(e) => {
              saring.setPt(Number(e.target.value) || null);
              onUbah?.();
            }}
          >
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
            {sites
              .filter((st) => !saring.pt || st.company_id === saring.pt)
              .map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
          </select>
        </label>
      ) : null}
    </div>
  );
}
