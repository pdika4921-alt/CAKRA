/**
 * Paket stiker chat bawaan (SVG bergerak di public/stiker/, desain asli).
 * Server hanya menerima stiker dari daftar ini (lihat server: STIKER_SAH).
 */
export const STIKER: Array<{ id: string; label: string }> = [
  {
    "id": "siap",
    "label": "SIAP!"
  },
  {
    "id": "aman",
    "label": "AMAN"
  },
  {
    "id": "86",
    "label": "86"
  },
  {
    "id": "otw",
    "label": "OTW"
  },
  {
    "id": "mantap",
    "label": "MANTAP"
  },
  {
    "id": "makasih",
    "label": "MAKASIH"
  },
  {
    "id": "semangat",
    "label": "SEMANGAT!"
  },
  {
    "id": "hati-hati",
    "label": "HATI-HATI"
  },
  {
    "id": "standby",
    "label": "STANDBY"
  },
  {
    "id": "patroli",
    "label": "PATROLI"
  },
  {
    "id": "cek",
    "label": "CEK!"
  },
  {
    "id": "ngopi",
    "label": "NGOPI DULU"
  },
  {
    "id": "pagi",
    "label": "PAGI!"
  },
  {
    "id": "malam",
    "label": "MALAM"
  },
  {
    "id": "wkwk",
    "label": "WKWK"
  },
  {
    "id": "siaga",
    "label": "SIAGA!"
  }
];

export const urlStiker = (id: string) => `/stiker/${id}.svg`;
export const apakahStiker = (url?: string | null) => Boolean(url && /^\/stiker\/[a-z0-9-]+\.svg$/.test(url));
export const apakahGif = (url?: string | null) => Boolean(url && /\.gif($|\?)/i.test(url));
