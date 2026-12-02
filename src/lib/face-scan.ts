import * as faceapi from "@vladmandic/face-api";

let modelsReady: Promise<void> | null = null;

async function loadModels() {
  if (!modelsReady) {
    modelsReady = Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri("/models"),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri("/models"),
      faceapi.nets.faceRecognitionNet.loadFromUri("/models"),
    ]).then(() => undefined);
  }
  return modelsReady;
}

export async function getFaceEmbedding(input: HTMLCanvasElement | HTMLVideoElement): Promise<number[]> {
  await loadModels();
  const result = await faceapi
    .detectAllFaces(input, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.6 }))
    .withFaceLandmarks(true)
    .withFaceDescriptors();
  if (result.length !== 1) {
    throw new Error(result.length === 0 ? "Wajah tidak terdeteksi. Posisikan wajah di dalam bingkai." : "Terdeteksi lebih dari satu wajah. Pastikan hanya satu orang di depan kamera.");
  }
  return Array.from(result[0].descriptor);
}

export async function validateFaceFrame(canvas: HTMLCanvasElement): Promise<number[]> {
  return getFaceEmbedding(canvas);
}
