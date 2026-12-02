import {
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";

type LandingButtonVariant = "primary" | "secondary";

interface LandingButtonBaseProps {
  children: ReactNode;
  variant?: LandingButtonVariant;
  className?: string;
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  ariaLabel?: string;
}

type LandingButtonProps = LandingButtonBaseProps &
  (
    | { to: string; href?: never }
    | { href: string; to?: never }
    | { to?: never; href?: never }
  );

export function LandingButton({
  children,
  variant = "primary",
  className = "",
  type = "button",
  disabled = false,
  onClick,
  ariaLabel,
  to,
  href,
}: LandingButtonProps) {
  const classes = `lp-btn lp-btn-${variant} ${className}`.trim();

  if (to) {
    return (
      <Link to={to} className={classes} aria-label={ariaLabel} onClick={onClick}>
        {children}
      </Link>
    );
  }

  if (href) {
    return (
      <a href={href} className={classes} aria-label={ariaLabel} onClick={onClick}>
        {children}
      </a>
    );
  }

  return (
    <button
      type={type}
      className={classes}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

interface SectionProps {
  id?: string;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}

export function Section({
  id,
  title,
  description,
  children,
  className = "",
}: SectionProps) {
  return (
    <section
      id={id}
      className={`lp-container lp-section ${className}`}
    >
      <div className="mb-10 max-w-3xl md:mb-12">
        <h2 className="lp-heading text-3xl md:text-4xl">{title}</h2>
        {description ? (
          <p className="lp-body-copy mt-4">{description}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

interface StatItemProps {
  value: string;
  label: string;
  source: string;
}

export function StatItem({ value, label, source }: StatItemProps) {
  return (
    <div className="border-t border-[var(--lp-line)] pt-6 md:border-l md:border-t-0 md:pt-0 md:pl-8 md:first:border-l-0 md:first:pl-0">
      <div className="lp-stat-value">{value}</div>
      <p className="lp-stat-label mt-2 font-semibold">{label}</p>
      <p className="lp-stat-note mt-1">{source}</p>
    </div>
  );
}

interface FeatureRowProps {
  number: string;
  title: string;
  description: string;
  points: string[];
  media: ReactNode;
  flipped?: boolean;
}

export function FeatureRow({
  number,
  title,
  description,
  points,
  media,
  flipped = false,
}: FeatureRowProps) {
  return (
    <div className="grid items-center gap-8 border-t border-[var(--lp-line)] py-12 md:grid-cols-2 md:gap-12 md:py-14">
      <div className={flipped ? "md:order-2" : ""}>
        <p className="text-sm font-semibold text-[var(--lp-navy)]">{number}</p>
        <h3 className="lp-heading mt-3 text-2xl md:text-3xl">{title}</h3>
        <p className="lp-body-copy mt-4">{description}</p>
        <ul className="mt-6 space-y-3">
          {points.map((point) => (
            <li key={point} className="flex items-start gap-3 text-base">
              <span
                aria-hidden="true"
                className="mt-2 h-2 w-2 shrink-0 bg-[var(--lp-navy)]"
              />
              <span>{point}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className={flipped ? "md:order-1" : ""} role="img" aria-label={title}>
        {media}
      </div>
    </div>
  );
}

export interface TabItem {
  id: string;
  label: string;
  content: ReactNode;
}

interface TabsProps {
  items: TabItem[];
  ariaLabel: string;
}

export function Tabs({ items, ariaLabel }: TabsProps) {
  const [activeId, setActiveId] = useState(items[0]?.id ?? "");
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeId),
  );
  const active = items[activeIndex];

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % items.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + items.length) % items.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = items.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    setActiveId(items[nextIndex].id);
    buttons.current[nextIndex]?.focus();
  };

  return (
    <div>
      <div className="lp-tablist" role="tablist" aria-label={ariaLabel}>
        {items.map((item, index) => (
          <button
            key={item.id}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="tab"
            id={`lp-tab-${item.id}`}
            aria-controls={`lp-panel-${item.id}`}
            aria-selected={item.id === activeId}
            tabIndex={item.id === activeId ? 0 : -1}
            className="lp-tab"
            onClick={() => setActiveId(item.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {active ? (
        <div
          key={active.id}
          role="tabpanel"
          id={`lp-panel-${active.id}`}
          aria-labelledby={`lp-tab-${active.id}`}
          tabIndex={0}
          className="lp-tabpanel lp-card mt-6 p-4 md:p-6"
        >
          {active.content}
        </div>
      ) : null}
    </div>
  );
}

interface AccordionProps {
  items: Array<{ question: string; answer: string }>;
}

export function Accordion({ items }: AccordionProps) {
  return (
    <div className="space-y-4">
      {items.map((item) => (
        <details key={item.question} className="lp-accordion lp-card p-5">
          <summary className="pr-8">{item.question}</summary>
          <div className="lp-accordion-body mt-3">
            <p className="lp-screen-muted">{item.answer}</p>
          </div>
        </details>
      ))}
    </div>
  );
}

export function LeadForm() {
  const [submitted, setSubmitted] = useState(false);

  return (
    <form
      className="lp-card space-y-5 p-6 md:p-8"
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
      }}
    >
      <div>
        <h3 className="lp-heading text-2xl">Coba 14 hari gratis</h3>
        <p className="lp-screen-muted mt-2">
          Isi data berikut untuk mendapatkan akses percobaan dan pendampingan
          implementasi.
        </p>
      </div>

      <div>
        <label htmlFor="lp-nama" className="block text-sm font-semibold">
          Nama
        </label>
        <input
          id="lp-nama"
          name="nama"
          type="text"
          required
          autoComplete="name"
          placeholder="Nama lengkap"
          className="lp-input mt-2"
        />
      </div>

      <div>
        <label htmlFor="lp-perusahaan" className="block text-sm font-semibold">
          Perusahaan
        </label>
        <input
          id="lp-perusahaan"
          name="perusahaan"
          type="text"
          required
          autoComplete="organization"
          placeholder="Nama perusahaan"
          className="lp-input mt-2"
        />
      </div>

      <div>
        <label htmlFor="lp-jumlah" className="block text-sm font-semibold">
          Jumlah petugas
        </label>
        <select
          id="lp-jumlah"
          name="jumlah-petugas"
          required
          defaultValue=""
          className="lp-input mt-2"
        >
          <option value="" disabled>
            Pilih rentang
          </option>
          <option value="1-25">1–25 petugas</option>
          <option value="26-100">26–100 petugas</option>
          <option value="101-plus">Lebih dari 100 petugas</option>
        </select>
      </div>

      <div>
        <label htmlFor="lp-whatsapp" className="block text-sm font-semibold">
          Nomor WhatsApp
        </label>
        <input
          id="lp-whatsapp"
          name="whatsapp"
          type="tel"
          required
          inputMode="tel"
          autoComplete="tel"
          placeholder="08xxxxxxxxxx"
          className="lp-input mt-2"
        />
      </div>

      <LandingButton type="submit" className="w-full">
        Kirim permintaan demo
      </LandingButton>

      {submitted ? (
        <p role="status" className="lp-status lp-status-safe w-full">
          Terima kasih. Tim kami akan menghubungi Anda melalui WhatsApp.
        </p>
      ) : (
        <p className="lp-stat-note">
          Coba 14 hari gratis. Tanpa kartu kredit dan tanpa komitmen.
        </p>
      )}
    </form>
  );
}
