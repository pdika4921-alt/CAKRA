import React from "react";
import {
  AnimatedGradient,
  type AnimatedGradientConfig,
} from "@/components/ui/animated-gradient";

/*
 * Konfigurasi didefinisikan di luar komponen: jangan pernah mengirim objek
 * `config` inline ke AnimatedGradient, karena itu menyebabkan shader
 * dikompilasi ulang setiap render.
 *
 * Latar sengaja diredam: kabut gelap yang tenang, bukan motif marmer.
 */
export const STAGE_GRADIENT: AnimatedGradientConfig = {
  preset: "custom",
  color1: "#020807",
  color2: "#0B4F3E",
  color3: "#041A14",
  rotation: 20,
  proportion: 45,
  scale: 0.25,
  speed: 8,
  distortion: 3,
  swirl: 30,
  swirlIterations: 6,
  softness: 100,
  offset: 0,
  shape: "Edge",
  shapeSize: 45,
} as const;

export const STAGE_NOISE = { opacity: 0.1, scale: 1 } as const;
export const STAGE_RADIUS = 16;

/* Dipakai sejak frame pertama dan sebagai fallback bila WebGL2 tidak ada. */
export const STAGE_FALLBACK =
  "radial-gradient(ellipse at 50% 50%, #0B4F3E 0%, #041A14 48%, #020807 100%)";

interface FolderStageBackdropProps {
  radius?: number | string;
  className?: string;
}

/**
 * Lapisan latar panggung map: gradient WebGL2 + gelap + vignette + satu glow.
 * Panggung induk WAJIB `relative isolate overflow-hidden rounded-2xl`.
 */
export function FolderStageBackdrop({
  radius = STAGE_RADIUS,
  className = "",
}: FolderStageBackdropProps) {
  const radiusValue = typeof radius === "number" ? `${radius}px` : radius;

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 isolate overflow-hidden ${className}`}
      style={{
        zIndex: -1,
        borderRadius: radiusValue,
        backgroundColor: "#060D0A",
      }}
    >
      <AnimatedGradient
        config={STAGE_GRADIENT}
        noise={STAGE_NOISE}
        radius={radius}
        fallback={STAGE_FALLBACK}
        className="fr-stage-gradient"
      />

      {/* Gelap 40% + vignette tepi: motif tetap ada tetapi tidak mencolok. */}
      <div className="absolute inset-0 z-[1] bg-black/40" />
      <div
        className="absolute inset-0 z-[2]"
        style={{
          background:
            "radial-gradient(ellipse 78% 74% at 50% 50%, rgba(0,0,0,0) 0%, rgba(0,0,0,0.18) 58%, rgba(0,0,0,0.62) 100%)",
        }}
      />

      {/* Satu titik fokus: pendaran emerald lembut tepat di belakang map. */}
      <div
        className="absolute inset-0 z-[3]"
        style={{
          background:
            "radial-gradient(circle 42% at 50% 50%, rgba(16,185,129,0.14) 0%, rgba(16,185,129,0.05) 42%, transparent 72%)",
        }}
      />
    </div>
  );
}

export default FolderStageBackdrop;
