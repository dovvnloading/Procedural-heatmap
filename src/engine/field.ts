import type { FieldLayer, FieldResult, FieldSettings, RasterSource } from '../types';
import { Noise2D, fract, hash32, periodicNoise, smoothstep } from './noise';
import { createPointSampler } from './points';
import type { LayerCache } from './layer-cache';
import { compileModifiers } from './modifiers';

const clamp = (value: number, min = 0, max = 1): number => Math.max(min, Math.min(max, value));
const finite = (value: number, fallback: number): number => Number.isFinite(value) ? value : fallback;

/** Bilinear sampling. UVs use top-left origin; out-of-range coordinates clamp to the edge. */
export function sampleField(values: ArrayLike<number>, width: number, height: number, u: number, v: number): number {
  if (!width || !height || !values.length) return 0;
  const x = clamp(u) * (width - 1), y = clamp(v) * (height - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
  const tx = x - x0, ty = y - y0;
  const a = values[y0 * width + x0], b = values[y0 * width + x1];
  const c = values[y1 * width + x0], d = values[y1 * width + x1];
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

function rasterChannel(source: RasterSource, channel: FieldLayer['params']['channel']): Float32Array {
  if (!source.rgba || channel === 'luminance') return source.data;
  const data = new Float32Array(source.width * source.height);
  const channelIndex = ({ red: 0, green: 1, blue: 2, alpha: 3 } as const)[channel];
  for (let i = 0; i < data.length; i++) data[i] = source.rgba[i * 4 + channelIndex] / 255;
  return data;
}

type Sampler = (u: number, v: number) => number;

function rasterSampler(source: RasterSource | undefined, layer: FieldLayer, seamless: boolean): Sampler {
  if (!source) return () => 0;
  const data = rasterChannel(source, layer.params.channel);
  const sample = (u: number, v: number) => sampleField(data, source.width, source.height, u, v);
  if (!seamless) return sample;
  // Blend only the outer 15% of each edge; interior image detail is preserved.
  return (u, v) => {
    const ux = Math.min(u, 1 - u), vy = Math.min(v, 1 - v);
    const sx = ux < 0.15 ? 0.5 * (1 - smoothstep(ux / 0.15)) : 0;
    const sy = vy < 0.15 ? 0.5 * (1 - smoothstep(vy / 0.15)) : 0;
    const a = sample(u, v), b = sample(1 - u, v);
    const c = sample(u, 1 - v), d = sample(1 - u, 1 - v);
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  };
}

function noiseSampler(layer: FieldLayer, settings: FieldSettings): Sampler {
  const p = layer.params;
  const noise = new Noise2D(hash32((settings.seed | 0) + Math.imul(p.seed | 0, 0x9e3779b1)));
  const scale = clamp(finite(p.scale, 4), 0.05, 200);
  const octaves = Math.round(clamp(finite(p.octaves, 5), 1, 10));
  const persistence = clamp(finite(p.persistence, 0.5), 0, 1);
  const lacunarity = clamp(finite(p.lacunarity, 2), 1, 4);
  const warp = clamp(finite(p.warp, 0), 0, 5);
  const kind = p.noiseKind || 'fbm';
  const seamless = settings.seamless;
  const frequencies = new Float64Array(octaves);
  const amplitudes = new Float64Array(octaves);
  let frequency = scale, amplitude = 1, total = 0;
  for (let i = 0; i < octaves; i++) {
    frequencies[i] = frequency;
    amplitudes[i] = amplitude;
    total += amplitude;
    amplitude *= persistence;
    frequency *= lacunarity;
  }
  const sample = (u: number, v: number, s: number, cell = false): number => seamless
    ? periodicNoise(noise, u, v, s, cell)
    : cell ? noise.cellular(u * s, v * s) : noise.simplex(u * s + 31.416, v * s + 47.853);
  return (u, v) => {
    // Two independent low-frequency displacement fields keep the domain coherent.
    if (warp > 0) {
      const dx = sample(u + 0.173, v + 0.721, scale * 0.6);
      const dy = sample(u + 0.637, v + 0.259, scale * 0.6);
      u += dx * warp * 0.16;
      v += dy * warp * 0.16;
    }
    let sum = 0;
    for (let i = 0; i < octaves; i++) {
      let n = sample(u, v, frequencies[i], kind === 'cellular');
      if (kind === 'ridged') { n = 1 - Math.abs(n); n = n * n * 2 - 1; }
      else if (kind === 'billow') n = Math.abs(n) * 2 - 1;
      sum += n * amplitudes[i];
    }
    return clamp(sum / total * 0.5 + 0.5);
  };
}

function layerSampler(layer: FieldLayer, settings: FieldSettings, sources: Map<string, RasterSource>): Sampler {
  if (layer.type === 'noise') return noiseSampler(layer, settings);
  if (layer.type === 'radial' || (layer.type === 'data' && layer.points.length)) return createPointSampler(layer, settings);
  if (layer.type === 'gradient') {
    const angle = finite(layer.params.angle, 0) * Math.PI / 180;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const offset = finite(layer.params.offset, 0);
    if (settings.seamless) {
      const denominator = Math.abs(dx) + Math.abs(dy) || 1;
      return (u, v) => 0.5 + 0.5 * (
        Math.cos(2 * Math.PI * fract(u + offset)) * dx + Math.cos(2 * Math.PI * fract(v + offset)) * dy
      ) / denominator;
    }
    return (u, v) => clamp(0.5 + (u - 0.5) * dx + (v - 0.5) * dy + offset);
  }
  return rasterSampler(sources.get(layer.params.sourceId || ''), layer, settings.seamless);
}

function composite(base: number, value: number, opacity: number, blend: FieldLayer['blend']): number {
  let result: number;
  switch (blend) {
    case 'add': result = base + value; break;
    case 'multiply': result = base * value; break;
    case 'screen': result = 1 - (1 - base) * (1 - value); break;
    case 'max': result = Math.max(base, value); break;
    case 'min': result = Math.min(base, value); break;
    case 'subtract': result = base - value; break;
    default: result = value;
  }
  return base + (result - base) * opacity;
}

/** Generate a square scalar field. Layers are ordered from base to top. */
export function computeField(layers: FieldLayer[], settings: FieldSettings, sources: RasterSource[] = [], cache?: LayerCache, rawOutput = false): FieldResult {
  const started = performance.now();
  const resolution = Math.round(finite(settings.resolution, 512));
  if (resolution < 2 || resolution > 4096) throw new Error('Field resolution must be between 2 and 4096.');
  if (layers.length > 64) throw new Error('A field can contain up to 64 layers.');
  const pixels = resolution * resolution;
  const values = new Float32Array(pixels);
  const sourceMap = new Map(sources.map(source => [source.id, source]));
  let first = true;
  for (const layer of layers) {
    if (!layer.enabled || layer.opacity <= 0) continue;
    const cached = cache?.getOrCreate(cache.key(layer, settings, sourceMap.get(layer.params.sourceId || '')), pixels, output => {
      const sample = layerSampler(layer, settings, sourceMap);
      for (let y = 0; y < resolution; y++) for (let x = 0; x < resolution; x++) {
        output[y * resolution + x] = sample(x / (resolution - 1), y / (resolution - 1));
      }
    });
    const sample = cached ? undefined : layerSampler(layer, settings, sourceMap);
    const opacity = clamp(finite(layer.opacity, 1));
    const contrast = clamp(finite(layer.params.contrast, 1), 0, 20);
    const invert = layer.params.invert;
    const modify = layer.modifiers?.length ? compileModifiers(layer.modifiers) : undefined;
    for (let y = 0; y < resolution; y++) {
      const v = y / (resolution - 1);
      for (let x = 0; x < resolution; x++) {
        const index = y * resolution + x;
        let value = cached ? cached[index] : sample!(x / (resolution - 1), v);
        if (invert) value = 1 - value;
        value = (value - 0.5) * contrast + 0.5;
        if (modify) value = modify(value);
        values[index] = first ? value * opacity : composite(values[index], value, opacity, layer.blend);
      }
    }
    first = false;
  }
  let rawMin = Infinity, rawMax = -Infinity;
  for (let i = 0; i < pixels; i++) {
    if (!Number.isFinite(values[i])) values[i] = 0;
    rawMin = Math.min(rawMin, values[i]);
    rawMax = Math.max(rawMax, values[i]);
  }
  const locked = settings.normalizationRange;
  const rangeMin = locked?.min ?? rawMin, rangeMax = locked?.max ?? rawMax;
  const span = rangeMax - rangeMin;
  const normalize = settings.normalize && span > 1e-10;
  // Raw exports retain pre-mapping Float32 values. Their histogram is relative to the raw range.
  const rawSpan = rawMax - rawMin;
  const bin = (value: number) => Math.min(63, Math.max(0, Math.floor((rawOutput ? (rawSpan > 0 ? (value - rawMin) / rawSpan : 0) : value) * 64)));
  const low = clamp(finite(settings.min, 0));
  const high = clamp(finite(settings.max, 1));
  const levelSpan = Math.max(0.0001, high - low);
  const gamma = clamp(finite(settings.gamma, 1), 0.05, 20);
  const exponent = 1 / gamma;
  let min = Infinity, max = -Infinity, sum = 0, squareSum = 0, active = 0;
  const histogram = new Array<number>(64).fill(0);
  for (let i = 0; i < pixels; i++) {
    let value = values[i];
    if (!rawOutput) {
      if (normalize) value = (value - rangeMin) / span;
      value = clamp((value - low) / levelSpan);
      if (settings.invert) value = 1 - value;
      if (gamma !== 1) value = Math.pow(value, exponent);
    }
    values[i] = value;
    // Statistics describe the Float32 data actually returned and exported,
    // including values that round onto a histogram or threshold boundary.
    value = values[i];
    min = Math.min(min, value); max = Math.max(max, value);
    sum += value; squareSum += value * value;
    if (value > 0.5) active++;
    histogram[bin(value)]++;
  }
  // Explicitly match the stored edges. This also eliminates floating-point drift
  // from nonlinear radial falloffs at opposite representations of the same UV.
  if (settings.seamless) {
    for (let y = 0; y < resolution; y++) values[y * resolution + resolution - 1] = values[y * resolution];
    for (let x = 0; x < resolution; x++) values[(resolution - 1) * resolution + x] = values[x];
    // Recompute statistics so they describe exactly the returned array.
    min = Infinity; max = -Infinity; sum = 0; squareSum = 0; active = 0; histogram.fill(0);
    for (let i = 0; i < pixels; i++) {
      const value = values[i];
      min = Math.min(min, value); max = Math.max(max, value);
      sum += value; squareSum += value * value;
      if (value > 0.5) active++;
      histogram[bin(value)]++;
    }
  }
  const mean = sum / pixels;
  return {
    values, width: resolution, height: resolution,
    stats: { min, max, mean, std: Math.sqrt(Math.max(0, squareSum / pixels - mean * mean)), active: active / pixels, histogram },
    elapsed: performance.now() - started,
    rawRange: { min: rawMin, max: rawMax },
  };
}
