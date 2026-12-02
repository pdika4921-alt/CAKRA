import React from "react";

import {
  STAGE_FALLBACK,
  STAGE_GRADIENT,
  STAGE_NOISE,
  STAGE_RADIUS,
} from "@/components/landing/folder-stage-backdrop";
import AnimatedGradient from "@/components/ui/animated-gradient";
import DemoChartsPage from "./demo/charts";

/*
 * LAMPIRAN B — halaman uji visual AnimatedGradient (bukan aplikasi produksi).
 * Buka http://localhost:3001/demo.
 *
 * Perbaikan dari demo asli: komponen TIDAK menerima children. Teks
 * "Hello, World!" diletakkan sebagai elemen tersendiri di atas gradient,
 * di dalam container `relative isolate`. Config dipakai dari konstanta,
 * sehingga klik tombol tidak menyebabkan shader di-compile ulang.
 */
export default function DemoPage() {
  const [clicks, setClicks] = React.useState(0);

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8">
      <section className="space-y-3">
        <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Demo AnimatedGradient — latar panggung map dokumen
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Gradient WebGL2 berada di belakang teks. Klik tombol untuk mengubah
          state; shader tidak boleh di-init ulang. Uji juga reduced-motion dan
          tab tersembunyi di DevTools Performance.
        </p>

        <div className="relative isolate h-[260px] w-full overflow-hidden rounded-[24px] bg-black">
          <AnimatedGradient
            config={STAGE_GRADIENT}
            noise={STAGE_NOISE}
            radius={STAGE_RADIUS}
            fallback={STAGE_FALLBACK}
            className="fr-demo-gradient"
          />

          {/* Teks adalah elemen terpisah, bukan children dari AnimatedGradient. */}
          <div className="relative z-10 flex h-full flex-col items-center justify-center gap-3 text-center text-white">
            <span className="text-sm font-semibold uppercase tracking-[0.3em] text-emerald-200">
              Hello, World!
            </span>
            <button
              type="button"
              onClick={() => setClicks((value) => value + 1)}
              className="rounded-full border border-white/30 bg-black/30 px-4 py-2 text-xs font-medium backdrop-blur-md transition-colors hover:bg-black/50"
            >
              Klik state: {clicks}
            </button>
            <p className="max-w-md text-xs text-white/70">
              Config konstan → tidak ada re-init shader saat state berubah.
            </p>
          </div>
        </div>
      </section>

      {/* Demo chart yang sudah ada tetap tersedia di halaman yang sama. */}
      <DemoChartsPage />
    </div>
  );
}
