import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import {
  Accordion,
  FeatureRow,
  LandingButton,
  LeadForm,
  Section,
  StatItem,
  Tabs,
  type TabItem,
} from "@/components/landing/landing-ui";
import {
  AttendanceScreen,
  HeroMapIllustration,
  IncidentScreen,
  OperationsDashboard,
  PatrolScreen,
  PayrollDashboard,
  PayrollScreen,
  SosScreen,
  StandardsDashboard,
} from "@/components/landing/landing-art";
import { useAuth } from "@/lib/auth-context";
import { useBahasa } from "@/lib/bahasa";
import PemilihBahasa from "@/components/pemilih-bahasa";

const navLinks = [
  { labelKey: "landing.nav.fitur", href: "#fitur" },
  { labelKey: "landing.nav.caraKerja", href: "#cara-kerja" },
  { labelKey: "landing.nav.harga", href: "#harga" },
  { labelKey: "landing.nav.kontak", href: "#kontak" },
] as const;

interface FeatureItem {
  short: string;
  number: string;
  title: string;
  description: string;
  points: string[];
  media: ReactNode;
  flipped?: boolean;
}

function Brand() {
  const { t } = useBahasa();
  return (
    <Link to="/" className="lp-brand" aria-label={t("landing.nav.brandAria")}>
      <span className="lp-brand-mark" aria-hidden="true">
        <img src="/gambar/logo111.png" alt="" className="lp-brand-mark-img" />
      </span>
      Cakra Guard
    </Link>
  );
}

function FeatureCarousel({ items }: { items: FeatureItem[] }) {
  const { t } = useBahasa();
  const [active, setActive] = useState(0);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const tabId = (index: number) => `lp-fitur-tab-${index}`;
  const panelId = (index: number) => `lp-fitur-panel-${index}`;

  const handleKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % items.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + items.length) % items.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = items.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    setActive(nextIndex);
    buttons.current[nextIndex]?.focus();
  };

  return (
    <div className="lp-feature-carousel">
      <div className="lp-feature-tabs" role="tablist" aria-label={t("landing.fitur.pilih")}>
        {items.map((item, index) => (
          <button
            key={item.short}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="tab"
            id={tabId(index)}
            aria-controls={panelId(index)}
            aria-selected={index === active}
            tabIndex={index === active ? 0 : -1}
            className="lp-feature-tab"
            onClick={() => setActive(index)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            <span className="lp-feature-index" aria-hidden="true">
              {String(index + 1).padStart(2, "0")}
            </span>
            <span>{item.short}</span>
          </button>
        ))}
      </div>

      <div className="lp-feature-nav">
        <button
          type="button"
          className="lp-feature-arrow"
          aria-label={t("landing.fitur.sebelumnya")}
          disabled={active === 0}
          onClick={() => setActive(active - 1)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <span className="lp-feature-count" aria-hidden="true">
          {active + 1} / {items.length}
        </span>
        <button
          type="button"
          className="lp-feature-arrow"
          aria-label={t("landing.fitur.berikutnya")}
          disabled={active === items.length - 1}
          onClick={() => setActive(active + 1)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      </div>

      {items.map((item, index) => (
        <div
          key={item.short}
          role="tabpanel"
          id={panelId(index)}
          aria-labelledby={tabId(index)}
          tabIndex={0}
          hidden={index !== active}
        >
          {index === active ? (
            <div className="lp-feature-panel">
              <FeatureRow
                number={item.number}
                title={item.title}
                description={item.description}
                points={item.points}
                media={item.media}
                flipped={item.flipped}
              />
            </div>
          ) : null}
        </div>
      ))}

      <p className="lp-sr-only" aria-live="polite">
        {t("landing.fitur.menampilkan", {
          n: active + 1,
          total: items.length,
          judul: items[active].title,
        })}
      </p>
    </div>
  );
}

function TabContent({
  label,
  dashboard,
  benefits,
}: {
  label: string;
  dashboard: ReactNode;
  benefits: string[];
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-[1.6fr_0.6fr]">
      <div role="img" aria-label={label}>
        {dashboard}
      </div>
      <ul className="space-y-4">
        {benefits.map((benefit) => (
          <li key={benefit} className="flex items-start gap-3 text-base">
            <span
              aria-hidden="true"
              className="mt-2 h-2 w-2 shrink-0 bg-[var(--lp-navy)]"
            />
            <span>{benefit}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function LandingPage() {
  const { user } = useAuth();
  const { t } = useBahasa();
  const [menuOpen, setMenuOpen] = useState(false);
  const dashboardHref = user ? "/dashboard" : "/login";

  const tabItems: TabItem[] = [
    {
      id: "operasional",
      label: t("landing.jelajah.ops.label"),
      content: (
        <TabContent
          label={t("landing.jelajah.ops.aria")}
          dashboard={<OperationsDashboard />}
          benefits={[
            t("landing.jelajah.ops.b1"),
            t("landing.jelajah.ops.b2"),
            t("landing.jelajah.ops.b3"),
          ]}
        />
      ),
    },
    {
      id: "standar",
      label: t("landing.jelajah.std.label"),
      content: (
        <TabContent
          label={t("landing.jelajah.std.aria")}
          dashboard={<StandardsDashboard />}
          benefits={[
            t("landing.jelajah.std.b1"),
            t("landing.jelajah.std.b2"),
            t("landing.jelajah.std.b3"),
          ]}
        />
      ),
    },
    {
      id: "payroll",
      label: t("landing.jelajah.pay.label"),
      content: (
        <TabContent
          label={t("landing.jelajah.pay.aria")}
          dashboard={<PayrollDashboard />}
          benefits={[
            t("landing.jelajah.pay.b1"),
            t("landing.jelajah.pay.b2"),
            t("landing.jelajah.pay.b3"),
          ]}
        />
      ),
    },
  ];

  const featureMedia = {
    patroli: { media: <PatrolScreen />, flipped: false },
    absensi: { media: <AttendanceScreen />, flipped: true },
    sos: { media: <SosScreen />, flipped: false },
    laporan: { media: <IncidentScreen />, flipped: true },
    payroll: { media: <PayrollScreen />, flipped: false },
  } as const;
  const featureItems: FeatureItem[] = (
    ["patroli", "absensi", "sos", "laporan", "payroll"] as const
  ).map((id) => ({
    short: t(`landing.fitur.${id}.short`),
    number: t(`landing.fitur.${id}.number`),
    title: t(`landing.fitur.${id}.title`),
    description: t(`landing.fitur.${id}.desc`),
    points: [
      t(`landing.fitur.${id}.p1`),
      t(`landing.fitur.${id}.p2`),
      t(`landing.fitur.${id}.p3`),
    ],
    media: featureMedia[id].media,
    flipped: featureMedia[id].flipped,
  }));

  return (
    <div className="lp-page">
      <a href="#konten-utama" className="lp-skip">
        {t("landing.nav.lewati")}
      </a>

      <header className="lp-nav">
        <div className="lp-container flex h-[72px] items-center justify-between gap-3 sm:gap-6">
          <Brand />

          <nav aria-label={t("landing.nav.utama")} className="hidden items-center gap-7 md:flex">
            {navLinks.map((link) => (
              <a key={link.href} href={link.href} className="lp-nav-link">
                {t(link.labelKey)}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2 sm:gap-3">
            <PemilihBahasa className="lp-bahasa-landing max-sm:[&>button]:min-w-9! max-sm:[&>button]:px-2!" />
            <LandingButton
              to={dashboardHref}
              variant="secondary"
              className="hidden sm:inline-flex"
            >
              {t("landing.nav.masuk")}
            </LandingButton>
            <LandingButton href="#harga" className="hidden sm:inline-flex">
              {t("landing.nav.mintaDemo")}
            </LandingButton>
            <button
              type="button"
              className="lp-focus flex h-11 w-11 items-center justify-center border border-[var(--lp-navy)] text-[var(--lp-navy)] md:hidden"
              style={{ borderRadius: "var(--lp-radius-control)" }}
              aria-label={menuOpen ? t("landing.nav.tutupMenu") : t("landing.nav.bukaMenu")}
              aria-expanded={menuOpen}
              aria-controls="lp-mobile-nav"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                {menuOpen ? (
                  <path d="M6 6l12 12M18 6 6 18" />
                ) : (
                  <path d="M4 7h16M4 12h16M4 17h16" />
                )}
              </svg>
            </button>
          </div>
        </div>

        {menuOpen ? (
          <div id="lp-mobile-nav" className="lp-mobile-panel md:hidden">
            <nav aria-label={t("landing.nav.seluler")} className="lp-container flex flex-col gap-1 py-4">
              {navLinks.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="lp-nav-link py-3"
                  onClick={() => setMenuOpen(false)}
                >
                  {t(link.labelKey)}
                </a>
              ))}
              <div className="mt-3 flex flex-col gap-3">
                <LandingButton to={dashboardHref} variant="secondary" className="w-full">
                  {t("landing.nav.masuk")}
                </LandingButton>
                <LandingButton href="#harga" className="w-full" onClick={() => setMenuOpen(false)}>
                  {t("landing.nav.mintaDemo")}
                </LandingButton>
              </div>
            </nav>
          </div>
        ) : null}
      </header>

      <main id="konten-utama">
        <section className="border-b border-[var(--lp-line)]">
          <div className="lp-container lp-section grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
            <div>
              <h1
                className="lp-heading max-w-[18ch] text-[30px] sm:text-4xl lg:text-[40px] xl:text-5xl"
                style={{ textWrap: "balance" }}
              >
                {t("landing.hero.judul")}
              </h1>
              <p className="lp-body-copy mt-6">
                {t("landing.hero.sub")}
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <LandingButton href="#harga">{t("landing.nav.mintaDemo")}</LandingButton>
                <LandingButton href="#cara-kerja" variant="secondary">
                  {t("landing.hero.lihatCaraKerja")}
                </LandingButton>
              </div>
            </div>
            <div className="lp-art-frame p-3 md:p-4">
              <HeroMapIllustration />
            </div>
          </div>
        </section>

        <section className="border-b border-[var(--lp-line)]">
          <div className="lp-container lp-section grid gap-8 sm:grid-cols-3">
            <StatItem
              value="98,4%"
              label={t("landing.stat.kepatuhan")}
              source={t("landing.stat.kepatuhanSumber")}
            />
            <StatItem
              value={t("landing.stat.siteNilai")}
              label={t("landing.stat.site")}
              source={t("landing.stat.siteSumber")}
            />
            <StatItem
              value={t("landing.stat.sosNilai")}
              label={t("landing.stat.sos")}
              source={t("landing.stat.sosSumber")}
            />
          </div>
        </section>

        <Section
          id="fitur"
          title={t("landing.fitur.judul")}
          description={t("landing.fitur.deskripsi")}
        >
          <FeatureCarousel items={featureItems} />
        </Section>

        <Section
          id="cara-kerja"
          title={t("landing.cara.judul")}
          description={t("landing.cara.deskripsi")}
        >
          <div className="grid gap-6 md:grid-cols-3">
            {([1, 2, 3] as const).map((n) => ({
              title: t(`landing.cara.${n}.title`),
              description: t(`landing.cara.${n}.desc`),
            })).map((step, index) => (
              <div key={step.title} className="lp-card relative p-6">
                <p className="text-sm font-semibold text-[var(--lp-navy)]">
                  {t("landing.cara.langkah", { n: index + 1 })}
                </p>
                <h3 className="lp-heading mt-3 text-xl">{step.title}</h3>
                <p className="lp-screen-muted mt-3">{step.description}</p>
                {index < 2 ? (
                  <span
                    aria-hidden="true"
                    className="absolute -right-3 top-1/2 hidden h-px w-6 bg-[var(--lp-navy)] md:block"
                  />
                ) : null}
              </div>
            ))}
          </div>
        </Section>

        <Section
          id="jelajahi"
          title={t("landing.jelajah.judul")}
          description={t("landing.jelajah.deskripsi")}
        >
          <Tabs items={tabItems} ariaLabel={t("landing.jelajah.aria")} />
        </Section>

        <section className="border-y border-[var(--lp-line)] bg-[var(--lp-surface)]">
          <div className="lp-container lp-section">
            <h2 className="lp-heading text-2xl md:text-3xl">
              {t("landing.testi.judul")}
            </h2>
            <div className="mt-8 grid gap-4 sm:grid-cols-3">
              {[
                "PT Garda Nusantara",
                "PT Mitra Pengamanan",
                "CV Bintang Satria",
              ].map((name) => (
                <div
                  key={name}
                  className="flex items-center gap-3 border border-[var(--lp-line)] p-5"
                  style={{ borderRadius: "var(--lp-radius-card)" }}
                >
                  <span
                    aria-hidden="true"
                    className="h-8 w-8 border border-[var(--lp-navy)] bg-[var(--lp-paper)]"
                    style={{ borderRadius: "var(--lp-radius-control)" }}
                  />
                  <span className="text-base font-semibold text-[var(--lp-navy)]">
                    {name}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-8 grid gap-6 md:grid-cols-2">
              <blockquote className="lp-card p-6">
                <p className="text-lg">
                  {t("landing.testi.1.kutipan")}
                </p>
                <footer className="lp-screen-muted mt-4">
                  {t("landing.testi.1.oleh")}
                </footer>
              </blockquote>
              <blockquote className="lp-card p-6">
                <p className="text-lg">
                  {t("landing.testi.2.kutipan")}
                </p>
                <footer className="lp-screen-muted mt-4">
                  {t("landing.testi.2.oleh")}
                </footer>
              </blockquote>
            </div>
            <p className="lp-stat-note mt-6">
              {t("landing.testi.catatan")}
            </p>
          </div>
        </section>

        <Section
          id="faq"
          title={t("landing.faq.judul")}
          description={t("landing.faq.deskripsi")}
        >
          <Accordion
            items={([1, 2, 3, 4] as const).map((n) => ({
              question: t(`landing.faq.${n}.q`),
              answer: t(`landing.faq.${n}.a`),
            }))}
          />
        </Section>

        <section id="harga" className="lp-container lp-section">
          <div className="grid gap-10 md:grid-cols-2 md:gap-16">
            <div>
              <h2 className="lp-heading text-3xl md:text-4xl">
                {t("landing.harga.judul")}
              </h2>
              <p className="lp-body-copy mt-5">
                {t("landing.harga.sub")}
              </p>
              <ul className="mt-6 space-y-3">
                {[
                  t("landing.harga.p1"),
                  t("landing.harga.p2"),
                  t("landing.harga.p3"),
                ].map((item) => (
                  <li key={item} className="flex items-start gap-3 text-base">
                    <span
                      aria-hidden="true"
                      className="mt-2 h-2 w-2 shrink-0 bg-[var(--lp-navy)]"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <p className="lp-stat-note mt-6">
                {t("landing.harga.catatan")}
              </p>
            </div>
            <LeadForm />
          </div>
        </section>
      </main>

      <footer id="kontak" className="border-t border-[var(--lp-line)] bg-[var(--lp-surface)]">
        <div className="lp-container grid gap-10 py-10 md:grid-cols-4 md:py-12">
          <div>
            <Brand />
            <p className="lp-screen-muted mt-4 max-w-[32ch]">
              {t("landing.footer.tagline")}
            </p>
          </div>
          <div>
            <h3 className="text-base font-semibold text-[var(--lp-navy)]">{t("landing.footer.tautan")}</h3>
            <ul className="mt-4 space-y-2">
              {navLinks.map((link) => (
                <li key={link.href}>
                  <a href={link.href} className="lp-nav-link">
                    {t(link.labelKey)}
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-base font-semibold text-[var(--lp-navy)]">{t("landing.footer.kontak")}</h3>
            <p className="lp-screen-muted mt-4">
              <a href="mailto:halo@aplikasipatroli.id" className="lp-nav-link">
                halo@aplikasipatroli.id
              </a>
            </p>
            <p className="lp-screen-muted mt-2">
              <a href="tel:+622150001234" className="lp-nav-link">
                +62 21 5000 1234
              </a>
            </p>
          </div>
          <div>
            <h3 className="text-base font-semibold text-[var(--lp-navy)]">{t("landing.footer.alamat")}</h3>
            <p className="lp-screen-muted mt-4">
              Jalan Jenderal Sudirman No. 28, Jakarta Pusat, DKI Jakarta 10220
            </p>
          </div>
        </div>
        <div id="privasi" className="border-t border-[var(--lp-line)]">
          <div className="lp-container flex flex-col gap-3 py-6 text-sm text-[var(--lp-ink-soft)] md:flex-row md:items-center md:justify-between">
            <p>{t("landing.footer.hakCipta")}</p>
            <div className="flex flex-wrap gap-5">
              <a href="#privasi" className="lp-nav-link">
                {t("landing.footer.privasi")}
              </a>
              <LandingButton to={dashboardHref} variant="secondary">
                {t("landing.nav.masuk")}
              </LandingButton>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
