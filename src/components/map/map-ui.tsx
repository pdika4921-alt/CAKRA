import { useEffect, type ReactNode } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { useBahasa } from "@/lib/bahasa";

/* Komponen UI halaman Peta. Warna diambil dari token di src/map-theme.css. */

export type InfoChipTone = "pink" | "blue";

/** Kotak filter (Site / Perusahaan) yang membuka bottom sheet pilihan. */
export function InfoChip({
  tone,
  icon,
  label,
  value,
  onPress,
  ariaLabel,
}: {
  tone: InfoChipTone;
  icon: ReactNode;
  label: string;
  value: string;
  onPress: () => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      className={`map-info-chip is-${tone}`}
      onClick={onPress}
      aria-label={ariaLabel}
      aria-haspopup="dialog"
    >
      <span className="map-info-chip-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="map-info-chip-copy">
        <span className="map-info-chip-label">{label}</span>
        <span className="map-info-chip-value">{value}</span>
      </span>
      <ChevronDown className="map-info-chip-caret" aria-hidden="true" />
    </button>
  );
}

/** Pil kecil berlatar pink, dipakai untuk tanggal & jam. */
export function PillBadge({
  icon,
  children,
  ariaLabel,
}: {
  icon?: ReactNode;
  children: ReactNode;
  ariaLabel?: string;
}) {
  return (
    <span className="map-pill-badge" aria-label={ariaLabel}>
      {icon ? (
        <span className="map-pill-badge-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="map-pill-badge-text">{children}</span>
    </span>
  );
}

export interface PickerOption {
  value: string;
  label: string;
}

/** Bottom sheet daftar pilihan; nama panjang ditampilkan utuh di sini. */
export function PickerSheet({
  open,
  title,
  options,
  selected,
  onSelect,
  onClose,
}: {
  open: boolean;
  title: string;
  options: PickerOption[];
  selected: string;
  onSelect: (value: string) => void;
  onClose: () => void;
}) {
  const { t } = useBahasa();
  // Sembunyikan menu bawah selama sheet terbuka.
  useEffect(() => {
    if (!open) return;
    document.body.dataset.mapPicker = "open";
    return () => {
      delete document.body.dataset.mapPicker;
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="lp-map-modal" role="dialog" aria-modal="true" aria-label={title}>
      <button
        type="button"
        className="lp-map-modal-backdrop"
        aria-label={t("peta.tutupPilihan")}
        onClick={onClose}
      />
      <div className="lp-map-modal-card map-picker">
        <div className="lp-map-modal-head">
          <h3>{title}</h3>
          <button type="button" aria-label={t("peta.tutup")} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <ul className="map-picker-list" role="listbox" aria-label={title}>
          {options.map((option) => {
            const active = option.value === selected;
            return (
              <li key={option.value || "__all"}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`map-picker-option ${active ? "is-active" : ""}`}
                  onClick={() => {
                    onSelect(option.value);
                    onClose();
                  }}
                >
                  <span>{option.label}</span>
                  {active ? <Check aria-hidden="true" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
