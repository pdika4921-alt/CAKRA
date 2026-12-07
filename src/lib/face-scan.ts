type FaceApi = typeof import("@vladmandic/face-api");

let faceApiReady: Promise<FaceApi> | null = null;
let modelsReady: Promise<void> | null = null;

/**
 * Pustaka face-api berukuran ~1 MB. Dimuat dinamis agar tidak ikut ke chunk
 * halaman login/absensi; chunk-nya baru diunduh saat Face ID benar-benar
 * dipakai. Jika gagal, reset supaya percobaan berikutnya memuat ulang.
 */
async function loadFaceApi(): Promise<FaceApi> {
  if (!faceApiReady) {
    faceApiReady = import("@vladmandic/face-api").catch((error) => {
      faceApiReady = null;
      throw error;
    });
  }
  return faceApiReady;
}

async function loadModels(): Promise<FaceApi> {
  const faceapi = await loadFaceApi();
  if (!modelsReady) {
    // Jika gagal memuat, reset supaya percobaan berikutnya memuat ulang
    // (sebelumnya promise gagal tersimpan dan Face ID macet sampai app ditutup).
    const base = "/models";
    modelsReady = Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(base),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri(base),
      faceapi.nets.faceRecognitionNet.loadFromUri(base),
    ])
      .then(() => undefined)
      .catch((error) => {
        modelsReady = null;
        throw error;
      });
  }
  await modelsReady;
  return faceapi;
}

/** Muat pustaka + model lebih awal agar tombol absen tidak menunggu lama. */
export function preloadFaceModels() {
  return loadModels()
    .then(() => undefined)
    .catch(() => undefined);
}

/**
 * Embedding 128 dimensi dari wajah terbesar di frame. Ambang deteksi sama
 * dengan overlay kamera agar "wajah terdeteksi" di layar tidak ditolak saat
 * foto diproses.
 */
export async function getFaceEmbedding(input: HTMLCanvasElement | HTMLVideoElement): Promise<number[]> {
  const faceapi = await loadModels();
  const result = await faceapi
    .detectAllFaces(input, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 }))
    .withFaceLandmarks(true)
    .withFaceDescriptors();
  if (result.length === 0) {
    throw new Error("Wajah tidak terdeteksi. Posisikan wajah di dalam bingkai dan pastikan pencahayaan cukup.");
  }
  const largest = result.reduce((best, cur) =>
    cur.detection.box.area > best.detection.box.area ? cur : best,
  );
  return Array.from(largest.descriptor);
}

export async function validateFaceFrame(canvas: HTMLCanvasElement): Promise<number[]> {
  return getFaceEmbedding(canvas);
}

export interface FacePresence {
  count: number;
  score: number;
}

/**
 * Deteksi wajah cepat untuk overlay kamera (tanpa menghitung embedding).
 * Dipakai agar pengguna mendapat umpan balik langsung sebelum absen.
 */
export async function detectFacePresence(
  input: HTMLCanvasElement | HTMLVideoElement,
): Promise<FacePresence> {
  const faceapi = await loadModels();
  const results = await faceapi.detectAllFaces(
    input,
    new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 }),
  );
  return {
    count: results.length,
    score: results[0]?.score ?? 0,
  };
}
