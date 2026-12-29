/**
 * Stiker & GIF untuk chat interaktif.
 *
 * - Stiker bawaan: SVG bergerak di public/stiker/ (desain asli), dikirim
 *   sebagai lampiran /stiker/<id>.svg.
 * - Galeri: foto dikompres seperti biasa; GIF dikirim APA ADANYA supaya
 *   tetap bergerak (kompres ke JPG akan membuatnya diam).
 */
import { useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { mediaUrl } from "@/lib/api-base";
import { useBahasa } from "@/lib/bahasa";
import { kompresFoto, namaFotoJpg } from "@/lib/kompres-foto";
import { STIKER, apakahStiker, urlStiker } from "@/lib/stiker";
import { ProgressRing } from "@/components/ui/progress-ring";
import "@/chat-stiker.css";

const BATAS_GIF = 5 * 1024 * 1024;

export function PemilihStiker({
  onPilih,
  onTutup,
}: {
  onPilih: (url: string) => void;
  onTutup: () => void;
}) {
  const { t } = useBahasa();
  return (
    <div className="lp-stiker-laci" role="dialog" aria-label={t("chat.stiker")}>
      <div className="lp-stiker-kepala">
        <strong>{t("chat.stiker")}</strong>
        <button type="button" onClick={onTutup} aria-label={t("chat.tutupStiker")}>
          <X aria-hidden="true" />
        </button>
      </div>
      <div className="lp-stiker-grid">
        {STIKER.map((s) => (
          <button key={s.id} type="button" onClick={() => onPilih(urlStiker(s.id))} aria-label={s.label}>
            <img src={urlStiker(s.id)} alt="" loading="lazy" />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Tombol pilih GIF/foto dari galeri; memanggil onUrl dengan URL hasil unggah. */
export function TombolGaleriChat({
  onUrl,
  onGalat,
  disabled,
  className = "",
}: {
  onUrl: (url: string) => void;
  onGalat: (pesan: string | null) => void;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useBahasa();
  const ref = useRef<HTMLInputElement>(null);
  const [mengunggah, setMengunggah] = useState(false);

  const pilih = async (berkas: File | undefined) => {
    if (!berkas) return;
    onGalat(null);
    const gif = berkas.type === "image/gif";
    if (gif && berkas.size > BATAS_GIF) {
      onGalat(t("chat.gifTerlaluBesar"));
      return;
    }
    setMengunggah(true);
    try {
      const data = new FormData();
      if (gif) {
        const nama = (berkas.name || "animasi.gif").replace(/\.[a-z0-9]+$/i, "") + ".gif";
        data.append("photos", berkas, nama);
      } else {
        const kecil = await kompresFoto(berkas);
        const jpg = kecil.type === "image/jpeg";
        data.append("photos", kecil, jpg ? namaFotoJpg(berkas, "foto-chat.jpg") : berkas.name || "foto-chat.png");
      }
      const hasil = await apiFetch<{ urls: string[] }>("/api/uploads", { method: "POST", body: data });
      if (hasil.urls?.[0]) onUrl(hasil.urls[0]);
    } catch (error) {
      onGalat(error instanceof Error ? error.message : t("chat.gagalKirimGambar"));
    } finally {
      setMengunggah(false);
      if (ref.current) ref.current.value = "";
    }
  };

  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={t("chat.kirimGambar")}
        title={t("chat.kirimGambar")}
        disabled={disabled || mengunggah}
        onClick={() => ref.current?.click()}
      >
        {mengunggah ? <ProgressRing ukuran={16} warna="currentColor" /> : <ImagePlus className="h-4 w-4" aria-hidden="true" />}
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/gif,image/jpeg,image/png,image/webp"
        hidden
        onChange={(e) => void pilih(e.target.files?.[0])}
      />
    </>
  );
}

/** Lampiran gambar di gelembung chat: stiker besar tanpa bingkai, foto/GIF bisa diperbesar. */
export function LampiranChat({ url }: { url: string }) {
  const { t } = useBahasa();
  if (apakahStiker(url)) {
    return <img className="lp-chat-stiker" src={url} alt={t("chat.stiker")} loading="lazy" />;
  }
  return (
    <a className="lp-chat-gambar" href={mediaUrl(url)} target="_blank" rel="noreferrer">
      <img src={mediaUrl(url)} alt={t("chat.fotoLampiran")} loading="lazy" />
    </a>
  );
}
