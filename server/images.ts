import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import type { InferenceSession as Session } from 'onnxruntime-node';
import type { ImageFeatures } from './scoring.ts';
import { modelDir } from './settings.ts';

const weightsSha = '7cc2152f501f2b140d51a044e2944d2abd0c42813904450a5c0728a5cb81eba0';
const cacheName = 'mobilenetv2-embedding-int8.onnx';
const outputName = 'pooled_features';
const verify = (weights: Uint8Array) => createHash('sha256').update(weights).digest('hex') === weightsSha;

async function loadWeights() {
  const supplied = process.env['MODEL_WEIGHTS'];
  const filename = supplied || resolve(modelDir(), cacheName);
  try {
    const weights = await readFile(filename);
    if (verify(weights)) return weights;
    if (supplied) throw new Error('Model weights failed integrity validation.');
  } catch (error) {
    if (supplied || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const weights = await readFile(resolve('models', cacheName));
  if (!verify(weights)) throw new Error('Bundled weights failed integrity validation.');
  const temporary = `${filename}.partial`;
  await writeFile(temporary, weights, { mode: 0o600 });
  await rename(temporary, filename);
  return weights;
}

type Runtime = typeof import('onnxruntime-node');
export type Encoder = { session: Session; runtime: Runtime };

export async function loadEncoder(): Promise<Encoder | null> {
  if (process.env['IMAGE_ENCODER'] === 'local') return null;
  try {
    const [weights, runtime] = await Promise.all([loadWeights(), import('onnxruntime-node')]);
    const session = await runtime.InferenceSession.create(new Uint8Array(weights), { executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1 });
    return { session, runtime };
  } catch (error) {
    console.warn('[images] MobileNetV2 unavailable. Using local visual features.', error instanceof Error ? error.message : '');
    return null;
  }
}

export async function embed(file: string, { session, runtime }: Encoder) {
  const size = 224 * 224;
  const rgb = await sharp(file).resize(224, 224, { fit: 'cover' }).removeAlpha().toColourspace('srgb').raw().toBuffer();
  const floats = new Float32Array(3 * size);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  for (let channel = 0; channel < 3; channel++) {
    for (let i = 0; i < size; i++) floats[channel * size + i] = (rgb[i * 3 + channel] / 255 - mean[channel]) / std[channel];
  }
  const result = await session.run({ input: new runtime.Tensor('float32', floats, [1, 3, 224, 224]) });
  const features = result[outputName].data as Float32Array;
  const norm = Math.sqrt(features.reduce((sum, value) => sum + value * value, 0));
  return Array.from(features, (value) => Math.round(value / (norm || 1) * 10_000) / 10_000);
}

const normalize = (histogram: number[]) => {
  const total = histogram.reduce((sum, value) => sum + value, 0) || 1;
  return histogram.map((value) => value / total);
};

export async function localFeatures(file: string): Promise<ImageFeatures> {
  const size = 48;
  const data = await sharp(file).resize(size, size, { fit: 'cover' }).removeAlpha().toColourspace('srgb').raw().toBuffer();
  const color = Array<number>(25).fill(0);
  const edge = Array<number>(8).fill(0);
  const layout = Array<number>(9).fill(0);
  const brightness = (x: number, y: number) => {
    const index = (y * size + x) * 3;
    return 0.21 * data[index] + 0.72 * data[index + 1] + 0.07 * data[index + 2];
  };
  const center = (size - 1) / 2;
  const background = [0, 1, 2].map((channel) => [0, size - 1, size * (size - 1), size * size - 1]
    .reduce((sum, corner) => sum + data[corner * 3 + channel], 0) / 4);
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const index = (y * size + x) * 3;
      const [r, g, b] = [data[index], data[index + 1], data[index + 2]];
      const high = Math.max(r, g, b);
      const delta = high - Math.min(r, g, b);
      const hue = delta === 0 ? 0 : high === r ? (g - b) / delta : high === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
      const saturated = delta > 20 && high > 35 && delta / high > 0.19;
      const tone = Math.min(6, Math.floor(high / 37));
      const hueBin = Math.floor(((hue + 6) % 6) * 3.0);
      const radial = Math.max(0.12, 1 - Math.hypot(x - center, y - center) / size * 1.45);
      const foreground = 0.14 + Math.min(1, Math.hypot(r - background[0], g - background[1], b - background[2]) / 100);
      color[saturated ? hueBin : 18 + tone] += radial * foreground;
      const dx = brightness(x + 1, y) - brightness(x - 1, y);
      const dy = brightness(x, y + 1) - brightness(x, y - 1);
      const magnitude = Math.min(110, Math.hypot(dx, dy)) * radial;
      if (magnitude > 3) {
        const angle = (Math.atan2(dy, dx) + Math.PI) % Math.PI;
        edge[Math.min(7, Math.floor(angle / Math.PI * 8))] += magnitude;
        layout[Math.floor(y / 16) * 3 + Math.floor(x / 16)] += magnitude;
      }
    }
  }
  return { color: normalize(color), edge: normalize(edge), layout: normalize(layout) };
}
