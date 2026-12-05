import * as faceapi from "@vladmandic/face-api";

let modelsReady: Promise<void> | null = null;

async function loadModels() {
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
  return modelsReady;
}

/** Muat model lebih awal agar tombol absen tidak menunggu lama. */
export function preloadFaceModels() {
  return loadModels().catch(() => undefined);
}

/**
 * Embedding 128 dimensi dari wajah terbesar di frame. Ambang deteksi sama
 * dengan overlay kamera agar "wajah terdeteksi" di layar tidak ditolak saat
 * foto diproses.
 */
export async function getFaceEmbedding(input: HTMLCanvasElement | HTMLVideoElement): Promise<number[]> {
  await loadModels();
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
  await loadModels();
  const results = await faceapi.detectAllFaces(
    input,
    new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 }),
  );
  return {
    count: results.length,
    score: results[0]?.score ?? 0,
  };
}
