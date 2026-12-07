import type { ReactNode } from "react";

function CheckMark({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 8.5 6.3 12 13 5" />
    </svg>
  );
}

function QrGlyph({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className} fill="currentColor">
      <path d="M2 2h11v11H2V2Zm3 3v5h5V5H5Zm14-3h11v11H19V2Zm3 3v5h5V5h-5ZM2 19h11v11H2V19Zm3 3v5h5v-5H5Zm14 2h3v3h-3v-3Zm5 0h3v3h-3v-3Zm-5 5h3v3h-3v-3Zm5 0h3v3h-3v-3Z" />
    </svg>
  );
}

function ScreenShell({
  title,
  subtitle,
  status,
  statusTone = "neutral",
  children,
}: {
  title: string;
  subtitle: string;
  status: string;
  statusTone?: "neutral" | "safe" | "alert";
  children: ReactNode;
}) {
  const tone =
    statusTone === "safe"
      ? "lp-status-safe"
      : statusTone === "alert"
        ? "lp-status-alert"
        : "lp-status-neutral";

  return (
    <div className="lp-screen mx-auto w-full max-w-xl">
      <div className="lp-screen-bar">
        <div>
          <p className="lp-screen-title">{title}</p>
          <p className="lp-screen-muted">{subtitle}</p>
        </div>
        <span className={`lp-status ${tone}`}>{status}</span>
      </div>
      {children}
    </div>
  );
}

export function HeroMapIllustration() {
  return (
    <svg
      className="block h-auto w-full"
      viewBox="0 0 720 520"
      role="img"
      aria-labelledby="lp-hero-map-title lp-hero-map-desc"
    >
      <title id="lp-hero-map-title">
        Denah area patroli dengan rute, checkpoint, ponsel, dan petugas
      </title>
      <desc id="lp-hero-map-desc">
        Denah tampak atas gudang, kantor, parkir, dan jalan keliling. Rute
        patroli biru laut melewati empat checkpoint; bagian yang sudah dilalui
        berwarna hijau. Penanda kuning menunjukkan posisi petugas. Di samping
        denah, ponsel menampilkan progres patroli dan tombol SOS, dengan petugas
        berompi kuning di bawahnya.
      </desc>

      <rect x="4" y="4" width="712" height="512" rx="12" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
      <rect x="24" y="28" width="440" height="420" rx="8" fill="#F4EFE6" stroke="#C8BFAE" strokeWidth="1.5" />

      {/* Jalan keliling: dua garis solid, tanpa gradien atau bayangan. */}
      <rect x="64" y="68" width="360" height="340" rx="18" fill="none" stroke="#2A1414" strokeWidth="28" />
      <rect x="64" y="68" width="360" height="340" rx="18" fill="none" stroke="#DED6C8" strokeWidth="24" />

      {/* Peta bergerak sebagai satu lapisan agar semua elemen tetap sejajar. */}
      <g className="lp-art-rise">
        <rect x="96" y="106" width="150" height="96" rx="4" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
        <text x="171" y="160" textAnchor="middle" fontSize="14" fill="#2A1414" style={{ fontFamily: "var(--lp-font-body)" }}>
          Gudang
        </text>
        <rect x="280" y="106" width="120" height="96" rx="4" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
        <text x="340" y="160" textAnchor="middle" fontSize="14" fill="#2A1414" style={{ fontFamily: "var(--lp-font-body)" }}>
          Kantor
        </text>
        <rect x="96" y="270" width="150" height="110" rx="4" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
        <text x="171" y="330" textAnchor="middle" fontSize="14" fill="#2A1414" style={{ fontFamily: "var(--lp-font-body)" }}>
          Parkir
        </text>
        <rect x="112" y="344" width="44" height="20" rx="2" fill="#DED6C8" stroke="#2A1414" strokeWidth="1" />
        <rect x="186" y="344" width="44" height="20" rx="2" fill="#DED6C8" stroke="#2A1414" strokeWidth="1" />

        {/* Rute: hijau untuk yang selesai, biru laut putus-putus untuk berikutnya. */}
        <path d="M110 230 H235" fill="none" stroke="#2F7D5B" strokeWidth="5" strokeLinecap="round" />
        <path d="M235 230 H360 V370" fill="none" stroke="#8E1C1C" strokeWidth="4" strokeDasharray="10 8" strokeLinecap="round" />

        {[
          { x: 110, y: 230, n: "1", done: true },
          { x: 235, y: 230, n: "2", done: false },
          { x: 360, y: 230, n: "3", done: false },
          { x: 360, y: 370, n: "4", done: false },
        ].map((point) => (
          <g key={point.n}>
            <circle
              cx={point.x}
              cy={point.y}
              r="15"
              fill="#FBF8F2"
              stroke={point.done ? "#2F7D5B" : "#8E1C1C"}
              strokeWidth="2"
            />
            <text
              x={point.x}
              y={point.y + 5}
              textAnchor="middle"
              fontSize="14"
              fontWeight="700"
              fill={point.done ? "#2F7D5B" : "#8E1C1C"}
              style={{ fontFamily: "var(--lp-font-body)" }}
            >
              {point.n}
            </text>
          </g>
        ))}

        <circle cx="300" cy="330" r="20" fill="#F2B632" stroke="#2A1414" strokeWidth="1.5" />
        <circle cx="300" cy="324" r="5" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1" />
        <path d="M290 340c2-7 18-7 20 0" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1" />
        <rect x="268" y="360" width="64" height="26" rx="8" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
        <text x="300" y="378" textAnchor="middle" fontSize="14" fill="#2A1414" style={{ fontFamily: "var(--lp-font-body)" }}>
          Petugas
        </text>
      </g>

      {/* Ponsel dan petugas bergerak bersama sebagai satu lapisan. */}
      <g className="lp-art-rise" style={{ animationDelay: "60ms" }}>
        <defs>
          <clipPath id="lp-phone-clip">
            <rect x="506" y="72" width="162" height="330" rx="10" />
          </clipPath>
        </defs>
        <rect x="492" y="52" width="190" height="372" rx="18" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
        <g clipPath="url(#lp-phone-clip)">
          <rect x="506" y="72" width="162" height="330" fill="#F4EFE6" />
          <rect x="506" y="72" width="162" height="38" fill="#8E1C1C" />
          <text x="518" y="96" fontSize="14" fontWeight="600" fill="#FBF8F2" style={{ fontFamily: "var(--lp-font-body)" }}>
            Patroli berjalan
          </text>
          <text x="518" y="136" fontSize="14" fill="#2A1414" style={{ fontFamily: "var(--lp-font-body)" }}>
            Progres 3 dari 5
          </text>
          <rect x="518" y="146" width="138" height="8" rx="4" fill="#DED6C8" />
          <rect x="518" y="146" width="82" height="8" rx="4" fill="#8E1C1C" />
          {[
            { y: 182, label: "Gerbang utara", done: true },
            { y: 220, label: "Gudang A", done: true },
            { y: 258, label: "Area parkir", done: true },
            { y: 296, label: "Lantai 2 kantor", done: false },
          ].map((row) => (
            <g key={row.label}>
              <rect x="518" y={row.y - 14} width="138" height="30" rx="8" fill="#FBF8F2" stroke="#C8BFAE" strokeWidth="1" />
              <circle cx="532" cy={row.y + 1} r="8" fill={row.done ? "#2F7D5B" : "#FBF8F2"} stroke={row.done ? "#2F7D5B" : "#8E1C1C"} strokeWidth="1.5" />
              {row.done ? (
                <path d={`M528 ${row.y + 1} 531 ${row.y + 4} 536 ${row.y - 3}`} fill="none" stroke="#FBF8F2" strokeWidth="1.8" strokeLinecap="round" />
              ) : null}
              <text x="548" y={row.y + 5} fontSize="14" fill="#2A1414" style={{ fontFamily: "var(--lp-font-body)" }}>
                {row.label}
              </text>
            </g>
          ))}
          <rect x="518" y="344" width="138" height="44" rx="8" fill="#D9532C" />
          <text x="587" y="372" textAnchor="middle" fontSize="19" fontWeight="700" fill="#FBF8F2" style={{ fontFamily: "var(--lp-font-body)" }}>
            SOS
          </text>
        </g>

        {/* Petugas berompi kuning, digambar dengan bentuk geometris datar. */}
        <circle cx="587" cy="452" r="9" fill="#F4EFE6" stroke="#2A1414" strokeWidth="1.5" />
        <rect x="574" y="464" width="26" height="30" rx="6" fill="#F2B632" stroke="#2A1414" strokeWidth="1.5" />
        <path d="M574 470 564 486M600 470 610 486" fill="none" stroke="#2A1414" strokeWidth="4" strokeLinecap="round" />
        <path d="M582 494 578 508M592 494 596 508" fill="none" stroke="#8E1C1C" strokeWidth="5" strokeLinecap="round" />
        <text x="587" y="516" textAnchor="middle" fontSize="14" fill="#565F6E" style={{ fontFamily: "var(--lp-font-body)" }}>
          Petugas berompi
        </text>
      </g>

      {/* Legenda rute. */}
      <g className="lp-art-rise" style={{ animationDelay: "100ms" }}>
        <path d="M48 474 H72" fill="none" stroke="#2F7D5B" strokeWidth="4" strokeLinecap="round" />
        <text
          x="80"
          y="479"
          fontSize="14"
          fill="#565F6E"
          style={{ fontFamily: "var(--lp-font-body)" }}
        >
          Selesai
        </text>
        <path d="M188 474 H212" fill="none" stroke="#8E1C1C" strokeWidth="4" strokeDasharray="8 6" strokeLinecap="round" />
        <text
          x="220"
          y="479"
          fontSize="14"
          fill="#565F6E"
          style={{ fontFamily: "var(--lp-font-body)" }}
        >
          Rute berikutnya
        </text>
        <circle cx="372" cy="474" r="7" fill="#F2B632" stroke="#2A1414" strokeWidth="1" />
        <text
          x="386"
          y="479"
          fontSize="14"
          fill="#565F6E"
          style={{ fontFamily: "var(--lp-font-body)" }}
        >
          Posisi petugas
        </text>
      </g>
    </svg>
  );
}

export function PatrolScreen() {
  return (
    <ScreenShell
      title="Patroli malam"
      subtitle="Shift 2 · 22.00–06.00"
      status="3 dari 5"
    >
      <div className="space-y-4 p-4">
        <div className="flex items-center gap-3 border border-[var(--lp-line)] p-3">
          <span className="flex h-10 w-10 items-center justify-center bg-[var(--lp-paper)] text-[var(--lp-navy)]">
            <QrGlyph className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="lp-screen-text font-semibold">Checkpoint 3 · Lobi utara</p>
            <p className="lp-screen-muted">Terscan pukul 23.41 WIB</p>
          </div>
          <span className="lp-status lp-status-safe">
            <CheckMark className="h-4 w-4" />
            Terverifikasi
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="border border-[var(--lp-line)] p-3">
            <p className="lp-screen-muted">Foto bukti</p>
            <div className="mt-2 flex h-20 items-center justify-center border border-[var(--lp-line)] bg-[var(--lp-paper)]">
              <svg viewBox="0 0 80 56" aria-hidden="true" className="h-14 w-20">
                <rect x="1" y="1" width="78" height="54" fill="#DED6C8" stroke="#2A1414" strokeWidth="1.5" />
                <circle cx="22" cy="16" r="6" fill="#8E1C1C" />
                <path d="M2 55 28 30 46 45 60 34 78 55Z" fill="#2F7D5B" />
              </svg>
            </div>
          </div>
          <div className="border border-[var(--lp-line)] p-3">
            <p className="lp-screen-muted">Lokasi GPS</p>
            <p className="lp-screen-text mt-2 font-semibold">
              Dari GPS perangkat
            </p>
            <p className="lp-screen-muted mt-2">Jarak dihitung otomatis</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <div className="lp-btn lp-btn-primary">Scan QR</div>
          <div className="lp-btn lp-btn-secondary">Ambil foto</div>
        </div>
      </div>
    </ScreenShell>
  );
}

export function AttendanceScreen() {
  return (
    <ScreenShell
      title="Absensi masuk"
      subtitle="Senin, 24 November 2026"
      status="Lokasi valid"
      statusTone="safe"
    >
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <div className="border border-[var(--lp-line)] p-4">
          <p className="lp-screen-muted">Verifikasi wajah</p>
          <div className="mt-3 flex h-40 items-center justify-center border border-dashed border-[var(--lp-navy)] bg-[var(--lp-paper)]">
            <svg viewBox="0 0 120 140" aria-hidden="true" className="h-32 w-28">
              <circle cx="60" cy="48" r="26" fill="#DED6C8" stroke="#2A1414" strokeWidth="1.5" />
              <circle cx="50" cy="45" r="3" fill="#2A1414" />
              <circle cx="70" cy="45" r="3" fill="#2A1414" />
              <path d="M50 58c6 6 14 6 20 0" fill="none" stroke="#2A1414" strokeWidth="2" strokeLinecap="round" />
              <path d="M18 138c4-36 20-54 42-54s38 18 42 54" fill="#8E1C1C" stroke="#2A1414" strokeWidth="1.5" />
              <path d="M42 88h36v10H42z" fill="#F2B632" stroke="#2A1414" strokeWidth="1.5" />
            </svg>
          </div>
        </div>
        <div className="space-y-4">
          <div className="border border-[var(--lp-line)] p-3">
            <p className="lp-screen-muted">Petugas</p>
            <p className="lp-screen-text mt-1 font-semibold">Rina Setiawan</p>
            <p className="lp-screen-muted mt-1">ID 1042 · Regu A</p>
          </div>
          <div className="border border-[var(--lp-line)] p-3">
            <p className="lp-screen-muted">Waktu &amp; lokasi</p>
            <p className="lp-screen-text mt-1 font-semibold tabular-nums">07.12 WIB</p>
            <p className="lp-screen-muted mt-1">Kantor pusat · 38 m dari geofence</p>
          </div>
          <p className="lp-status lp-status-safe w-fit">
            <CheckMark className="h-4 w-4" />
            Wajah dan lokasi sesuai
          </p>
        </div>
      </div>
    </ScreenShell>
  );
}

export function SosScreen() {
  return (
    <ScreenShell
      title="Pusat SOS"
      subtitle="Notifikasi terkirim ke 3 supervisor"
      status="1 aktif"
      statusTone="alert"
    >
      <div className="space-y-4 p-4">
        <div className="border border-[var(--lp-alert)] p-4">
          <p className="text-xl font-semibold text-[var(--lp-ink)]">
            <span aria-hidden="true" className="mr-2 inline-block h-3 w-3 bg-[var(--lp-alert)] align-middle" />
            SOS diterima
          </p>
          <p className="lp-screen-text mt-1 font-semibold">Gedung B · Lantai 2</p>
          <p className="lp-screen-muted mt-1 tabular-nums">Dikirim 14.32 WIB · lokasi langsung dibagikan</p>
          <div className="lp-btn lp-btn-primary mt-4">Hubungi petugas</div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="border border-[var(--lp-line)] p-3">
            <p className="lp-screen-muted">Lokasi kejadian</p>
            <svg viewBox="0 0 200 110" aria-hidden="true" className="mt-2 h-28 w-full">
              <rect x="1" y="1" width="198" height="108" fill="#F4EFE6" stroke="#2A1414" strokeWidth="1.5" />
              <rect x="24" y="22" width="60" height="34" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
              <rect x="116" y="56" width="58" height="32" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
              <path d="M20 92 H180" fill="none" stroke="#C8BFAE" strokeWidth="8" />
              <path d="M84 38c18 0 30 12 30 30" fill="none" stroke="#8E1C1C" strokeWidth="3" strokeDasharray="6 5" />
              <circle cx="114" cy="68" r="10" fill="#D9532C" stroke="#2A1414" strokeWidth="1.5" />
              <circle cx="114" cy="68" r="3" fill="#FBF8F2" />
            </svg>
          </div>
          <div className="space-y-3">
            <div className="flex items-center justify-between border border-[var(--lp-line)] p-3">
              <span className="lp-screen-text font-semibold">Bagus Prakoso</span>
              <span className="lp-status lp-status-safe">Dikonfirmasi</span>
            </div>
            <div className="flex items-center justify-between border border-[var(--lp-line)] p-3">
              <span className="lp-screen-text font-semibold">Andi Wijaya</span>
              <span className="lp-status lp-status-neutral">Menuju lokasi</span>
            </div>
          </div>
        </div>
      </div>
    </ScreenShell>
  );
}

export function IncidentScreen() {
  return (
    <ScreenShell
      title="Laporan INV-204"
      subtitle="Gedung B · Lantai 2"
      status="Menunggu verifikasi"
    >
      <div className="space-y-4 p-4">
        <div className="border border-[var(--lp-line)] p-3">
          <p className="lp-screen-muted">Foto kejadian</p>
          <svg viewBox="0 0 400 150" aria-hidden="true" className="mt-2 h-32 w-full">
            <rect x="1" y="1" width="398" height="148" fill="#DED6C8" stroke="#2A1414" strokeWidth="1.5" />
            <rect x="24" y="20" width="120" height="110" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
            <rect x="170" y="20" width="206" height="110" fill="#F4EFE6" stroke="#2A1414" strokeWidth="1.5" />
            <circle cx="240" cy="58" r="16" fill="#F2B632" stroke="#2A1414" strokeWidth="1.5" />
            <path d="M226 108c4-24 22-34 28-34s24 10 28 34" fill="#8E1C1C" stroke="#2A1414" strokeWidth="1.5" />
            <path d="M338 42 366 42 366 74 338 74Z" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
          </svg>
        </div>
        <div className="border border-[var(--lp-line)] p-3">
          <p className="lp-screen-muted">Kronologi</p>
          <p className="lp-screen-text mt-2">
            Petugas menemukan pintu akhir terbuka dan langsung mengamankan area
            sebelum supervisor tiba.
          </p>
        </div>
        <ol className="space-y-3">
          {[
            { time: "14.12", label: "Kejadian dilaporkan", tone: "neutral" },
            { time: "14.20", label: "Foto dan lokasi diunggah", tone: "safe" },
            { time: "14.35", label: "Menunggu verifikasi supervisor", tone: "neutral" },
          ].map((step) => (
            <li key={step.time} className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className={`h-3 w-3 shrink-0 ${
                  step.tone === "safe"
                    ? "bg-[var(--lp-safe)]"
                    : "border-2 border-[var(--lp-navy)] bg-[var(--lp-surface)]"
                }`}
              />
              <span className="lp-screen-text tabular-nums">{step.time}</span>
              <span className="lp-screen-muted">{step.label}</span>
            </li>
          ))}
        </ol>
      </div>
    </ScreenShell>
  );
}

export function PayrollScreen() {
  return (
    <ScreenShell
      title="Payroll · Juli 2026"
      subtitle="Periode 1–31 Juli · 42 petugas"
      status="Dibayar"
      statusTone="safe"
    >
      <div className="space-y-4 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { label: "Gaji pokok", value: "Rp 168.000.000" },
            { label: "Lembur", value: "Rp 18.450.000" },
            { label: "Tunjangan", value: "Rp 9.200.000" },
          ].map((item) => (
            <div key={item.label} className="border border-[var(--lp-line)] p-3">
              <p className="lp-screen-muted">{item.label}</p>
              <p className="lp-screen-text mt-1 font-semibold tabular-nums">{item.value}</p>
            </div>
          ))}
        </div>
        <div className="border border-[var(--lp-line)]">
          <div className="grid grid-cols-[1.4fr_1fr_1fr] gap-2 border-b border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
            <p className="lp-screen-text font-semibold">Petugas</p>
            <p className="lp-screen-text font-semibold">Shift</p>
            <p className="lp-screen-text font-semibold text-right tabular-nums">Total</p>
          </div>
          {[
            { name: "Rina Setiawan", shift: "Shift 2 · 8 hari", total: "Rp 4.850.000" },
            { name: "Bagus Prakoso", shift: "Shift 1 · 7 hari", total: "Rp 4.320.000" },
            { name: "Andi Wijaya", shift: "Shift 3 · 9 hari", total: "Rp 5.180.000" },
          ].map((row) => (
            <div
              key={row.name}
              className="grid grid-cols-[1.4fr_1fr_1fr] gap-2 border-b border-[var(--lp-line)] p-3 last:border-b-0"
            >
              <p className="lp-screen-text">{row.name}</p>
              <p className="lp-screen-muted">{row.shift}</p>
              <p className="lp-screen-text text-right tabular-nums">{row.total}</p>
            </div>
          ))}
        </div>
        <p className="lp-status lp-status-safe w-fit">
          <CheckMark className="h-4 w-4" />
          Slip gaji PDF tersedia
        </p>
      </div>
    </ScreenShell>
  );
}

export function OperationsDashboard() {
  return (
    <div className="lp-screen">
      <div className="lp-screen-bar">
        <div>
          <p className="lp-screen-title">Pusat operasional</p>
          <p className="lp-screen-muted">Ringkasan aktivitas seluruh site hari ini</p>
        </div>
        <span className="lp-status lp-status-neutral">24 site aktif</span>
      </div>
      <div className="grid md:grid-cols-[170px_1fr]">
        <aside className="hidden border-r border-[var(--lp-line)] p-4 md:block">
          <p className="lp-screen-muted">Menu</p>
          <ul className="mt-3 space-y-2">
            {["Dashboard", "Patroli", "Absensi", "SOS", "Laporan", "Payroll"].map(
              (label, index) => (
                <li
                  key={label}
                  className={
                    index === 0
                      ? "border border-[var(--lp-line)] bg-[var(--lp-paper)] p-2 font-semibold text-[var(--lp-navy)]"
                      : "p-2 text-[var(--lp-ink-soft)]"
                  }
                >
                  {label}
                </li>
              ),
            )}
          </ul>
        </aside>
        <div className="p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { label: "Patroli selesai", value: "148" },
              { label: "Kepatuhan", value: "98,4%" },
              { label: "SOS aktif", value: "1" },
            ].map((item) => (
              <div key={item.label} className="border border-[var(--lp-line)] p-3">
                <p className="lp-screen-muted">{item.label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--lp-navy)]">
                  {item.value}
                </p>
              </div>
            ))}
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="border border-[var(--lp-line)] p-3">
              <p className="lp-screen-text font-semibold">Peta patroli</p>
              <svg viewBox="0 0 320 170" aria-hidden="true" className="mt-2 h-auto w-full">
                <rect x="1" y="1" width="318" height="168" fill="#F4EFE6" stroke="#2A1414" strokeWidth="1.5" />
                <rect x="24" y="26" width="110" height="52" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
                <rect x="176" y="90" width="118" height="54" fill="#FBF8F2" stroke="#2A1414" strokeWidth="1.5" />
                <path d="M48 130 H150 V70 H250" fill="none" stroke="#8E1C1C" strokeWidth="4" strokeDasharray="9 7" strokeLinecap="round" />
                <path d="M48 130 H150" fill="none" stroke="#2F7D5B" strokeWidth="4" strokeLinecap="round" />
                <circle cx="48" cy="130" r="9" fill="#FBF8F2" stroke="#2F7D5B" strokeWidth="2" />
                <circle cx="250" cy="70" r="9" fill="#FBF8F2" stroke="#8E1C1C" strokeWidth="2" />
                <circle cx="196" cy="42" r="10" fill="#F2B632" stroke="#2A1414" strokeWidth="1.5" />
              </svg>
            </div>
            <div className="border border-[var(--lp-line)] p-3">
              <p className="lp-screen-text font-semibold">SOS terbaru</p>
              <div className="mt-2 border border-[var(--lp-alert)] p-3">
                <p className="font-semibold text-[var(--lp-ink)]">
                  <span aria-hidden="true" className="mr-2 inline-block h-3 w-3 bg-[var(--lp-alert)] align-middle" />
                  Gedung B · Lantai 2
                </p>
                <p className="lp-screen-muted mt-1">Diterima 14.32 · menunggu respons</p>
              </div>
              <div className="mt-3 flex items-center justify-between border border-[var(--lp-line)] p-3">
                <span className="lp-screen-text">Rina Setiawan</span>
                <span className="lp-status lp-status-safe">Terverifikasi</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function StandardsDashboard() {
  return (
    <div className="lp-screen">
      <div className="lp-screen-bar">
        <div>
          <p className="lp-screen-title">Standar kerja</p>
          <p className="lp-screen-muted">Audit SOP triwulan IV · 12 November 2026</p>
        </div>
        <span className="lp-status lp-status-safe">Sesuai SOP</span>
      </div>
      <div className="space-y-3 p-4">
        {[
          { title: "Patroli sesuai jadwal", detail: "148 dari 151 checkpoint selesai", value: "98%", fill: "98%" },
          { title: "Absensi terverifikasi", detail: "2 koreksi perlu tinjauan supervisor", value: "96%", fill: "96%" },
          { title: "Laporan kejadian", detail: "Semua laporan memiliki kronologi dan foto", value: "100%", fill: "100%" },
        ].map((item) => (
          <div key={item.title} className="border border-[var(--lp-line)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="lp-screen-text font-semibold">{item.title}</p>
              <p className="lp-screen-text font-semibold tabular-nums text-[var(--lp-navy)]">
                {item.value}
              </p>
            </div>
            <div className="mt-3 h-2 w-full bg-[var(--lp-line-soft)]">
              <div
                className="h-2 bg-[var(--lp-navy)]"
                style={{ width: item.fill }}
              />
            </div>
            <p className="lp-screen-muted mt-2">{item.detail}</p>
          </div>
        ))}
        <p className="lp-status lp-status-neutral w-fit">Ringkasan dapat diekspor ke PDF</p>
      </div>
    </div>
  );
}

export function PayrollDashboard() {
  return (
    <div className="lp-screen">
      <div className="lp-screen-bar">
        <div>
          <p className="lp-screen-title">Payroll &amp; shift</p>
          <p className="lp-screen-muted">Periode Juli 2026 · siap diproses</p>
        </div>
        <span className="lp-status lp-status-neutral">3 perlu tinjauan</span>
      </div>
      <div className="space-y-4 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { label: "Petugas aktif", value: "126" },
            { label: "Total gaji", value: "Rp 812.400.000" },
            { label: "Lembur", value: "Rp 48.200.000" },
          ].map((item) => (
            <div key={item.label} className="border border-[var(--lp-line)] p-3">
              <p className="lp-screen-muted">{item.label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--lp-navy)]">
                {item.value}
              </p>
            </div>
          ))}
        </div>
        <div className="border border-[var(--lp-line)]">
          <div className="grid grid-cols-[1.3fr_1fr_1fr_1fr] gap-2 border-b border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
            <p className="lp-screen-text font-semibold">Petugas</p>
            <p className="lp-screen-text font-semibold">Shift</p>
            <p className="lp-screen-text font-semibold">Lembur</p>
            <p className="lp-screen-text font-semibold">Status</p>
          </div>
          {[
            { name: "Rina Setiawan", shift: "Shift 2", overtime: "8 jam", status: "Selesai", safe: true },
            { name: "Bagus Prakoso", shift: "Shift 1", overtime: "4 jam", status: "Selesai", safe: true },
            { name: "Andi Wijaya", shift: "Shift 3", overtime: "12 jam", status: "Ditinjau", safe: false },
          ].map((row) => (
            <div
              key={row.name}
              className="grid grid-cols-[1.3fr_1fr_1fr_1fr] gap-2 border-b border-[var(--lp-line)] p-3 last:border-b-0"
            >
              <p className="lp-screen-text">{row.name}</p>
              <p className="lp-screen-muted">{row.shift}</p>
              <p className="lp-screen-text tabular-nums">{row.overtime}</p>
              <span className={row.safe ? "lp-status lp-status-safe" : "lp-status lp-status-alert"}>
                {row.status}
              </span>
            </div>
          ))}
        </div>
        <div className="lp-btn lp-btn-primary">Unduh rekap PDF</div>
      </div>
    </div>
  );
}
