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

const navLinks = [
  { label: "Fitur", href: "#fitur" },
  { label: "Cara kerja", href: "#cara-kerja" },
  { label: "Harga", href: "#harga" },
  { label: "Kontak", href: "#kontak" },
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
  return (
    <Link to="/" className="lp-brand" aria-label="Cakra Guard, ke beranda">
      <span className="lp-brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3Z" />
          <path d="M9 12l2 2 4-5" />
        </svg>
      </span>
      Cakra Guard
    </Link>
  );
}

function FeatureCarousel({ items }: { items: FeatureItem[] }) {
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
      <div className="lp-feature-tabs" role="tablist" aria-label="Pilih fitur patroli">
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
          aria-label="Fitur sebelumnya"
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
          aria-label="Fitur berikutnya"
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
        Menampilkan fitur {active + 1} dari {items.length}: {items[active].title}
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
  const [menuOpen, setMenuOpen] = useState(false);
  const dashboardHref = user ? "/dashboard" : "/login";

  const tabItems: TabItem[] = [
    {
      id: "operasional",
      label: "Operasional",
      content: (
        <TabContent
          label="Tampilan dashboard operasional dengan peta patroli, metrik harian, dan notifikasi SOS"
          dashboard={<OperationsDashboard />}
          benefits={[
            "Peta dan rute patroli terbaca sekilas.",
            "SOS langsung muncul bersama lokasi kejadian.",
            "Status checkpoint tersimpan tanpa input ulang.",
          ]}
        />
      ),
    },
    {
      id: "standar",
      label: "Standar",
      content: (
        <TabContent
          label="Tampilan pemantauan standar kerja dengan progres kepatuhan per area"
          dashboard={<StandardsDashboard />}
          benefits={[
            "SOP dan hasil audit berada di satu tempat.",
            "Kepatuhan terlihat per site dan per regu.",
            "Bukti verifikasi siap diekspor ke PDF.",
          ]}
        />
      ),
    },
    {
      id: "payroll",
      label: "Payroll",
      content: (
        <TabContent
          label="Tampilan payroll dan shift dengan rincian gaji, lembur, dan status pembayaran"
          dashboard={<PayrollDashboard />}
          benefits={[
            "Lembur dan tunjangan dihitung otomatis.",
            "Slip gaji PDF langsung tersedia.",
            "Data yang perlu ditinjau ditandai jelas.",
          ]}
        />
      ),
    },
  ];

  const featureItems: FeatureItem[] = [
    {
      short: "Patroli",
      number: "01 — Patroli & checkpoint",
      title: "Checkpoint terbukti, bukan sekadar tanda tangan",
      description: "Petugas memindai QR atau NFC di setiap titik. Foto bukti dan lokasi tersimpan bersamaan, sehingga supervisor tidak perlu menanyakan ulang.",
      points: [
        "Scan QR atau NFC di titik patroli.",
        "Foto bukti tersimpan otomatis.",
        "GPS memastikan petugas berada di lokasi.",
      ],
      media: <PatrolScreen />,
    },
    {
      short: "Absensi",
      number: "02 — Absensi kamera",
      title: "Absensi yang tetap jujur di lapangan",
      description: "Selfie dan geofence memastikan absensi dilakukan oleh orang yang tepat, di area yang tepat, pada waktu yang tepat.",
      points: [
        "Verifikasi wajah langsung di perangkat.",
        "Batas area kerja dapat diatur per site.",
        "Koreksi absensi tercatat di audit log.",
      ],
      media: <AttendanceScreen />,
      flipped: true,
    },
    {
      short: "SOS",
      number: "03 — Tombol SOS",
      title: "Bantuan sampai tanpa harus menunggu telepon",
      description: "Satu tekanan mengirim lokasi sekaligus memberi tahu supervisor dan regu terdekat. Riwayat respons tetap tersimpan untuk evaluasi.",
      points: [
        "Notifikasi instan ke beberapa supervisor.",
        "Lokasi kejadian dibagikan langsung.",
        "Eskalasi otomatis bila belum direspons.",
      ],
      media: <SosScreen />,
    },
    {
      short: "Laporan",
      number: "04 — Laporan kejadian",
      title: "Kronologi jelas sejak kejadian pertama",
      description: "Foto, waktu, dan status verifikasi berkumpul dalam satu laporan. Tidak ada lagi catatan terpisah yang harus disatukan menjelang akhir bulan.",
      points: [
        "Unggah foto langsung dari lapangan.",
        "Kronologi tersusun otomatis.",
        "Status verifikasi terlihat sekilas.",
      ],
      media: <IncidentScreen />,
      flipped: true,
    },
    {
      short: "Payroll",
      number: "05 — Payroll & shift",
      title: "Gaji dan shift beres sebelum tanggal gajian",
      description: "Lembur, tunjangan, dan potongan dihitung dari data absensi serta shift yang sudah terverifikasi. Slip gaji dapat diunduh per petugas.",
      points: [
        "Lembur dihitung dari jadwal dan absensi.",
        "Tunjangan dan potongan dapat dikonfigurasi.",
        "Slip gaji PDF siap dibagikan.",
      ],
      media: <PayrollScreen />,
    },
  ];

  return (
    <div className="lp-page">
      <a href="#konten-utama" className="lp-skip">
        Lewati ke konten utama
      </a>

      <header className="lp-nav">
        <div className="lp-container flex h-[72px] items-center justify-between gap-6">
          <Brand />

          <nav aria-label="Navigasi utama" className="hidden items-center gap-7 md:flex">
            {navLinks.map((link) => (
              <a key={link.label} href={link.href} className="lp-nav-link">
                {link.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-3">
            <LandingButton
              to={dashboardHref}
              variant="secondary"
              className="hidden sm:inline-flex"
            >
              Masuk
            </LandingButton>
            <LandingButton href="#harga" className="hidden sm:inline-flex">
              Minta demo
            </LandingButton>
            <button
              type="button"
              className="lp-focus flex h-11 w-11 items-center justify-center border border-[var(--lp-navy)] text-[var(--lp-navy)] md:hidden"
              style={{ borderRadius: "var(--lp-radius-control)" }}
              aria-label={menuOpen ? "Tutup menu navigasi" : "Buka menu navigasi"}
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
            <nav aria-label="Navigasi seluler" className="lp-container flex flex-col gap-1 py-4">
              {navLinks.map((link) => (
                <a
                  key={link.label}
                  href={link.href}
                  className="lp-nav-link py-3"
                  onClick={() => setMenuOpen(false)}
                >
                  {link.label}
                </a>
              ))}
              <div className="mt-3 flex flex-col gap-3">
                <LandingButton to={dashboardHref} variant="secondary" className="w-full">
                  Masuk
                </LandingButton>
                <LandingButton href="#harga" className="w-full" onClick={() => setMenuOpen(false)}>
                  Minta demo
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
                Patroli, absensi, dan SOS dalam satu sistem.
              </h1>
              <p className="lp-body-copy mt-6">
                Pantau petugas secara langsung, verifikasi laporan, dan hitung
                payroll tanpa kertas.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <LandingButton href="#harga">Minta demo</LandingButton>
                <LandingButton href="#cara-kerja" variant="secondary">
                  Lihat cara kerja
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
              label="Kepatuhan patroli"
              source="Sumber: rekap patroli 24 site, 1–30 November 2026"
            />
            <StatItem
              value="24 site"
              label="Dipantau langsung"
              source="Sumber: data aktif sistem, per 28 November 2026"
            />
            <StatItem
              value="< 2 menit"
              label="Respons SOS"
              source="Sumber: log respons SOS, Agustus–November 2026"
            />
          </div>
        </section>

        <Section
          id="fitur"
          title="Lima hal yang selalu dibutuhkan lapangan"
          description="Pilih fitur untuk melihat alur kerjanya. Setiap layar dirancang untuk satu pekerjaan nyata: memastikan petugas hadir, patroli berjalan, dan laporan siap dipakai."
        >
          <FeatureCarousel items={featureItems} />
        </Section>

        <Section
          id="cara-kerja"
          title="Tiga langkah sampai laporan siap dibaca"
          description="Implementasi dimulai dari hal kecil: titik yang jelas, petugas yang siap, dan data yang langsung masuk ke satu tempat."
        >
          <div className="grid gap-6 md:grid-cols-3">
            {[
              {
                title: "Pasang titik",
                description:
                  "Tandai checkpoint dan batas area kerja di denah site. QR dapat dicetak dan dipasang dalam satu hari.",
              },
              {
                title: "Petugas patroli",
                description:
                  "Petugas scan titik, ambil foto, dan menekan SOS bila perlu. Semua masuk ke sistem tanpa input ulang.",
              },
              {
                title: "Pantau & laporan",
                description:
                  "Supervisor melihat progres langsung, memverifikasi laporan, lalu mengekspor rekap untuk payroll.",
              },
            ].map((step, index) => (
              <div key={step.title} className="lp-card relative p-6">
                <p className="text-sm font-semibold text-[var(--lp-navy)]">
                  Langkah {index + 1}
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
          title="Jelajahi sistem"
          description="Lihat tampilan yang dipakai sehari-hari. Pilih bagian yang paling dekat dengan pekerjaan Anda."
        >
          <Tabs items={tabItems} ariaLabel="Pilihan tampilan sistem" />
        </Section>

        <section className="border-y border-[var(--lp-line)] bg-[var(--lp-surface)]">
          <div className="lp-container lp-section">
            <h2 className="lp-heading text-2xl md:text-3xl">
              Dipakai tim keamanan multi-site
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
                  “Checkpoint patroli sekarang bisa diverifikasi tanpa menunggu
                  laporan kertas dari lapangan.”
                </p>
                <footer className="lp-screen-muted mt-4">
                  Andi Prasetyo · Kepala Operasional, PT Garda Nusantara
                </footer>
              </blockquote>
              <blockquote className="lp-card p-6">
                <p className="text-lg">
                  “Waktu kami habiskan untuk merekap absensi dan lembur berkurang
                  drastis setiap akhir bulan.”
                </p>
                <footer className="lp-screen-muted mt-4">
                  Rina Kartika · Manager HR, PT Mitra Pengamanan
                </footer>
              </blockquote>
            </div>
            <p className="lp-stat-note mt-6">
              Nama perusahaan dan narasumber di atas adalah contoh untuk
              keperluan presentasi.
            </p>
          </div>
        </section>

        <Section
          id="faq"
          title="Pertanyaan yang sering ditanyakan"
          description="Beberapa hal yang biasanya ditanyakan sebelum memulai."
        >
          <Accordion
            items={[
              {
                question: "Apakah sistem bisa dipakai tanpa sinyal internet?",
                answer:
                  "Ya. Scan checkpoint dan foto disimpan di perangkat lebih dulu, lalu dikirim otomatis ketika sinyal kembali. Status sinkronisasi terlihat jelas di layar petugas.",
              },
              {
                question: "Apakah data lokasi petugas disimpan?",
                answer:
                  "Ya, untuk keperluan verifikasi patroli dan respons SOS. Akses dibatasi sesuai peran dan setiap pembukaan data tercatat di log aktivitas.",
              },
              {
                question: "Bisakah payroll disesuaikan dengan aturan perusahaan?",
                answer:
                  "Bisa. Komponen gaji, lembur, tunjangan, dan potongan dapat dikonfigurasi sebelum periode diproses. Perubahan selalu tercatat.",
              },
              {
                question: "Berapa lama proses implementasinya?",
                answer:
                  "Untuk satu site, pemasangan titik dan pelatihan singkat biasanya selesai dalam beberapa hari setelah data petugas dan denah area tersedia.",
              },
            ]}
          />
        </Section>

        <section id="harga" className="lp-container lp-section">
          <div className="grid gap-10 md:grid-cols-2 md:gap-16">
            <div>
              <h2 className="lp-heading text-3xl md:text-4xl">
                Coba 14 hari gratis dan lihat bedanya.
              </h2>
              <p className="lp-body-copy mt-5">
                Kami bantu menyiapkan titik patroli dan data awal sehingga Anda
                bisa mencoba alur kerja sebenarnya, bukan hanya demo terbatas.
              </p>
              <ul className="mt-6 space-y-3">
                {[
                  "Pendampingan saat pemasangan checkpoint.",
                  "Bantuan migrasi data petugas dan site.",
                  "Laporan hasil uji coba di akhir masa percobaan.",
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
                Biaya langganan disesuaikan dengan jumlah petugas dan site.
                Penawaran tertulis diberikan sebelum Anda memutuskan.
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
              Sistem patroli, absensi, SOS, dan payroll untuk tim keamanan yang
              bekerja di lapangan.
            </p>
          </div>
          <div>
            <h3 className="text-base font-semibold text-[var(--lp-navy)]">Tautan</h3>
            <ul className="mt-4 space-y-2">
              {navLinks.map((link) => (
                <li key={link.label}>
                  <a href={link.href} className="lp-nav-link">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-base font-semibold text-[var(--lp-navy)]">Kontak</h3>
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
            <h3 className="text-base font-semibold text-[var(--lp-navy)]">Alamat</h3>
            <p className="lp-screen-muted mt-4">
              Jalan Jenderal Sudirman No. 28, Jakarta Pusat, DKI Jakarta 10220
            </p>
          </div>
        </div>
        <div id="privasi" className="border-t border-[var(--lp-line)]">
          <div className="lp-container flex flex-col gap-3 py-6 text-sm text-[var(--lp-ink-soft)] md:flex-row md:items-center md:justify-between">
            <p>© 2026 Cakra Guard. Seluruh hak dilindungi.</p>
            <div className="flex flex-wrap gap-5">
              <a href="#privasi" className="lp-nav-link">
                Kebijakan privasi
              </a>
              <LandingButton to={dashboardHref} variant="secondary">
                Masuk
              </LandingButton>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
