// Müstehcen görsel sınıflandırıcısı: ayrı iş parçacığında (worker_threads) çalışır, ana sunucuyu bekletmez.
// Model: MobileNetV2 (nsfwjs / GantMan nsfw_model, MIT — backend/models/nsfw_mobilenet_v2/LICENSE), 224x224 RGB girdi,
// 5 sınıf: Drawing, Hentai, Neutral, Porn, Sexy. Hesaplama WebAssembly ile yapılır (yerel kütüphane gerekmez; ARM64 ve
// Alpine'da aynı çalışır). Model ilk görselde bir kez yüklenir (~0,2 sn); görsel başına ~70 ms.
import { parentPort } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as tf from '@tensorflow/tfjs-core';
import { loadLayersModel } from '@tensorflow/tfjs-layers';
import '@tensorflow/tfjs-backend-wasm';

const MODEL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../models/nsfw_mobilenet_v2');
export const CLASSES = ['drawing', 'hentai', 'neutral', 'porn', 'sexy'];
const SIZE = 224;

let modelP = null;
function model() {
  modelP ??= (async () => {
    await tf.setBackend('wasm');
    await tf.ready();
    const json = JSON.parse(await readFile(path.join(MODEL_DIR, 'model.json'), 'utf8'));
    const weights = await readFile(path.join(MODEL_DIR, 'weights.bin'));
    const m = await loadLayersModel(tf.io.fromMemory({
      modelTopology: json.modelTopology,
      weightSpecs: json.weightsManifest.flatMap((g) => g.weights),
      weightData: weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.byteLength),
    }));
    return m;
  })();
  return modelP;
}

/** frames: Uint8Array, n × 224 × 224 × 3 (RGB). Her kare için sınıf olasılıkları döner. */
async function classify(frames, n) {
  const m = await model();
  const out = tf.tidy(() => {
    const x = tf.div(tf.cast(tf.tensor4d(frames, [n, SIZE, SIZE, 3], 'int32'), 'float32'), 255);
    return m.predict(x);
  });
  const data = await out.data();
  out.dispose();
  const res = [];
  for (let i = 0; i < n; i++) {
    res.push(Object.fromEntries(CLASSES.map((c, k) => [c, Math.round(data[i * CLASSES.length + k] * 1000) / 1000])));
  }
  return res;
}

parentPort?.on('message', async ({ id, frames, n }) => {
  try {
    parentPort.postMessage({ id, scores: await classify(new Uint8Array(frames), n) });
  } catch (e) {
    parentPort.postMessage({ id, error: String(e?.message ?? e) });
  }
});
