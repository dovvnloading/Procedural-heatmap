import type { FieldLayer, FieldSettings } from '../types';
import { fract } from './noise';

/**
 * Point fields keep every input sample. Dense shared-radius Gaussian fields use
 * cubic raster deposition and separable FFT convolution. This is a numerical
 * rasterization, never point subsampling: all positions and weights contribute.
 *
 * For nonperiodic Gaussian kernels, the cubic interpolation error is bounded by
 * 24 * (pixelSpacing / radius)^4 * sum(abs(weights)); the FFT path is used only
 * when radius >= 16 pixel spacings. Periodic shortest-distance kernels have a
 * derivative cusp at the antipode; there the conservative bound additionally
 * includes 8 * pixelSpacing * (3 / radius^2) * exp(-0.75 / radius^2)
 * * sum(abs(weights)). Kernel tail omission is <= 4e-9 * sum(abs(weights)).
 * These are bounds on the raw scalar signal, before levels/normalization.
 *
 * Small/variable-radius compact fields are splatted directly, with no position
 * rasterization. Nearest-source lookup uses an exact bounding-volume tree.
 */
const TAIL_EPSILON = 1e-9;
const MAX_DIRECT_EVALUATIONS = 120_000_000;
const clamp = (x: number, min: number, max: number): number => Math.max(min, Math.min(max, x));
const finite = (x: number, fallback: number): number => Number.isFinite(x) ? x : fallback;

interface SourcePoint { x: number; y: number; strength: number; radius: number; index: number }
type Sampler = (u: number, v: number) => number;

function preparePoints(layer: FieldLayer, seamless: boolean): SourcePoint[] {
  const radius = clamp(finite(layer.params.radius, 0.2), 0.001, 4);
  return layer.points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.strength)).map((p, index) => ({
    x: seamless ? fract(p.x) : p.x, y: seamless ? fract(p.y) : p.y,
    strength: p.strength, radius: Math.max(0.001, radius * (finite(p.radius, 0.15) / 0.15)), index,
  }));
}

interface PointNode {
  minX: number; minY: number; maxX: number; maxY: number;
  left?: PointNode; right?: PointNode; points?: SourcePoint[];
}

function buildTree(points: SourcePoint[]): PointNode {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const node: PointNode = { minX, minY, maxX, maxY };
  if (points.length <= 12) { node.points = points; return node; }
  const axis = maxX - minX >= maxY - minY ? 'x' : 'y';
  points.sort((a, b) => a[axis] - b[axis] || a.index - b.index);
  const middle = points.length >> 1;
  node.left = buildTree(points.slice(0, middle));
  node.right = buildTree(points.slice(middle));
  return node;
}

function axisDistance(value: number, min: number, max: number): number {
  return value < min ? min - value : value > max ? value - max : 0;
}

function boxDistance(node: PointNode, x: number, y: number, seamless: boolean): number {
  let dx = axisDistance(x, node.minX, node.maxX), dy = axisDistance(y, node.minY, node.maxY);
  if (seamless) {
    dx = Math.min(dx, axisDistance(x - 1, node.minX, node.maxX), axisDistance(x + 1, node.minX, node.maxX));
    dy = Math.min(dy, axisDistance(y - 1, node.minY, node.maxY), axisDistance(y + 1, node.minY, node.maxY));
  }
  return dx * dx + dy * dy;
}

function nearestSampler(points: SourcePoint[], seamless: boolean, falloff: number): Sampler {
  if (!points.length) return () => 0;
  const tree = buildTree(points.slice());
  return (x, y) => {
    let closest: SourcePoint | undefined;
    let best = Infinity;
    const visit = (node: PointNode): void => {
      if (boxDistance(node, x, y, seamless) > best) return;
      if (node.points) {
        for (const point of node.points) {
          let dx = Math.abs(x - point.x), dy = Math.abs(y - point.y);
          if (seamless) { dx = Math.min(dx, Math.abs(1 - dx)); dy = Math.min(dy, Math.abs(1 - dy)); }
          const distance = dx * dx + dy * dy;
          if (distance < best || (distance === best && point.index < (closest?.index ?? Infinity))) { best = distance; closest = point; }
        }
        return;
      }
      const left = node.left!, right = node.right!;
      if (boxDistance(left, x, y, seamless) <= boxDistance(right, x, y, seamless)) { visit(left); visit(right); }
      else { visit(right); visit(left); }
    };
    visit(tree);
    if (!closest) return 0;
    const point = closest as SourcePoint;
    return Math.pow(Math.max(0, 1 - Math.sqrt(best) / point.radius), falloff) * point.strength;
  };
}

class FFT {
  readonly length: number;
  private readonly reverse: Uint32Array;
  private readonly cosine: Float64Array;
  private readonly sine: Float64Array;

  constructor(length: number) {
    this.length = length;
    this.reverse = new Uint32Array(length);
    this.cosine = new Float64Array(length / 2);
    this.sine = new Float64Array(length / 2);
    const bits = Math.round(Math.log2(length));
    for (let i = 0; i < length; i++) {
      let x = i, reversed = 0;
      for (let bit = 0; bit < bits; bit++) { reversed = (reversed << 1) | (x & 1); x >>>= 1; }
      this.reverse[i] = reversed;
    }
    for (let i = 0; i < length / 2; i++) { this.cosine[i] = Math.cos(2 * Math.PI * i / length); this.sine[i] = Math.sin(2 * Math.PI * i / length); }
  }

  transform(real: Float64Array, imaginary: Float64Array, inverse = false): void {
    const n = this.length;
    for (let i = 0; i < n; i++) {
      const j = this.reverse[i];
      if (j > i) {
        const r = real[i], im = imaginary[i]; real[i] = real[j]; imaginary[i] = imaginary[j]; real[j] = r; imaginary[j] = im;
      }
    }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2, step = n / size;
      for (let offset = 0; offset < n; offset += size) {
        for (let j = 0; j < half; j++) {
          const twiddle = j * step, wr = this.cosine[twiddle], wi = this.sine[twiddle] * (inverse ? 1 : -1);
          const a = offset + j, b = a + half;
          const tr = real[b] * wr - imaginary[b] * wi, ti = real[b] * wi + imaginary[b] * wr;
          real[b] = real[a] - tr; imaginary[b] = imaginary[a] - ti;
          real[a] += tr; imaginary[a] += ti;
        }
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { real[i] /= n; imaginary[i] /= n; }
  }
}

function cubicWeights(fraction: number): [number, number, number, number] {
  const t = fraction;
  return [-t * (t - 1) * (t - 2) / 6, (t + 1) * (t - 1) * (t - 2) / 2, -(t + 1) * t * (t - 2) / 2, (t + 1) * t * (t - 1) / 6];
}

/** Separable Gaussian convolution, including arbitrary-period circular grids. */
function gaussianRaster(points: SourcePoint[], resolution: number, seamless: boolean, target: Float64Array): void {
  const radius = points[0].radius;
  const count = seamless ? resolution - 1 : resolution + 4;
  const padding = seamless ? 0 : 2;
  // Only the central `resolution` outputs are retained. Their maximum distance
  // from any nonzero ghost deposition is `resolution`, so 2*resolution padding
  // is sufficient even though the working grid includes four ghost columns.
  const n = 2 ** Math.ceil(Math.log2(Math.max(count, 2 * resolution)));
  const spacing = 1 / (resolution - 1);
  const grid = new Float64Array(count * count);
  for (const point of points) {
    const x = point.x / spacing + padding, y = point.y / spacing + padding;
    const ix = Math.floor(x), iy = Math.floor(y);
    const wx = cubicWeights(x - ix), wy = cubicWeights(y - iy);
    for (let dy = 0; dy < 4; dy++) {
      const row = seamless ? (iy + dy - 1 + count) % count : iy + dy - 1;
      if (row < 0 || row >= count) continue;
      for (let dx = 0; dx < 4; dx++) {
        const col = seamless ? (ix + dx - 1 + count) % count : ix + dx - 1;
        if (col >= 0 && col < count) grid[row * count + col] += point.strength * wx[dx] * wy[dy];
      }
    }
  }
  const plan = new FFT(n);
  const kr = new Float64Array(n), ki = new Float64Array(n);
  for (let i = 0; i < (seamless ? count : n); i++) {
    const distance = Math.min(i, (seamless ? count : n) - i) * spacing;
    const value = Math.exp(-3 * distance * distance / (radius * radius));
    kr[i] = value < TAIL_EPSILON ? 0 : value;
  }
  plan.transform(kr, ki);
  const real = new Float64Array(n), imaginary = new Float64Array(n);
  const convolve = () => {
    plan.transform(real, imaginary);
    for (let i = 0; i < n; i++) {
      const r = real[i] * kr[i] - imaginary[i] * ki[i];
      imaginary[i] = real[i] * ki[i] + imaginary[i] * kr[i]; real[i] = r;
    }
    plan.transform(real, imaginary, true);
  };
  for (let y = 0; y < count; y++) {
    real.fill(0); imaginary.fill(0);
    real.set(grid.subarray(y * count, (y + 1) * count));
    convolve();
    for (let x = 0; x < count; x++) grid[y * count + x] = real[x] + (seamless ? real[x + count] : 0);
  }
  for (let x = 0; x < count; x++) {
    real.fill(0); imaginary.fill(0);
    for (let y = 0; y < count; y++) real[y] = grid[y * count + x];
    convolve();
    for (let y = 0; y < count; y++) grid[y * count + x] = real[y] + (seamless ? real[y + count] : 0);
  }
  for (let y = 0; y < resolution; y++) {
    const sy = seamless ? y % count : y + padding;
    for (let x = 0; x < resolution; x++) {
      const sx = seamless ? x % count : x + padding;
      target[y * resolution + x] += grid[sy * count + sx];
    }
  }
}

function directField(points: SourcePoint[], resolution: number, seamless: boolean, mode: FieldLayer['params']['distanceMode'], falloff: number, target: Float64Array): void {
  const scale = resolution - 1;
  // A raw-signal absolute bound, independent of how densely the points overlap.
  const gaussianCutoff = Math.pow(-Math.log(TAIL_EPSILON) / 3, 1 / falloff);
  let work = 0;
  for (const point of points) {
    const reach = mode === 'linear' ? point.radius : mode === 'gaussian' ? point.radius * gaussianCutoff : Infinity;
    work += Math.min(resolution * resolution, Math.ceil((2 * reach * scale + 3) ** 2));
  }
  if (work > MAX_DIRECT_EVALUATIONS) {
    const suggestion = mode === 'inverse'
      ? 'Use Gaussian with falloff 2, Nearest, a smaller field resolution, or fewer points for an inverse field.'
      : 'Use Gaussian with falloff 2 and shared source radii, Nearest, a smaller radius, or a smaller field resolution.';
    throw new Error(`This point field exceeds the direct evaluation budget (${Math.round(work / 1e6)} million evaluations). ${suggestion} Every source is retained; no points were sampled or discarded.`);
  }
  for (const point of points) {
    const reach = mode === 'linear' ? point.radius : mode === 'gaussian' ? point.radius * gaussianCutoff : Infinity;
    const minX = seamless ? 0 : Math.max(0, Math.floor((point.x - reach) * scale));
    const maxX = seamless ? scale : Math.min(scale, Math.ceil((point.x + reach) * scale));
    const minY = seamless ? 0 : Math.max(0, Math.floor((point.y - reach) * scale));
    const maxY = seamless ? scale : Math.min(scale, Math.ceil((point.y + reach) * scale));
    const radiusSquared = point.radius * point.radius, reachSquared = reach * reach;
    const columns: number[] = [], xDistances: number[] = [];
    for (let x = minX; x <= maxX; x++) {
      let dx = Math.abs(x / scale - point.x);
      if (seamless) dx = Math.min(dx, Math.abs(1 - dx));
      if (dx <= reach) { columns.push(x); xDistances.push(dx * dx); }
    }
    for (let y = minY; y <= maxY; y++) {
      let dy = Math.abs(y / scale - point.y);
      if (seamless) dy = Math.min(dy, Math.abs(1 - dy));
      if (dy > reach) continue;
      const dySquared = dy * dy;
      for (let column = 0; column < columns.length; column++) {
        const x = columns[column];
        const distanceSquared = xDistances[column] + dySquared;
        if (distanceSquared > reachSquared) continue;
        let influence: number;
        if (mode === 'linear') {
          const value = Math.max(0, 1 - Math.sqrt(distanceSquared) / point.radius);
          influence = falloff === 2 ? value * value : Math.pow(value, falloff);
        } else if (mode === 'inverse') {
          const power = falloff === 2 ? distanceSquared / radiusSquared : Math.pow(Math.sqrt(distanceSquared) / point.radius, falloff);
          influence = 1 / (1 + 4 * power);
        } else {
          const power = falloff === 2 ? distanceSquared / radiusSquared : Math.pow(Math.sqrt(distanceSquared) / point.radius, falloff);
          influence = Math.exp(-3 * power);
        }
        target[y * resolution + x] += influence * point.strength;
      }
    }
  }
}

export function createPointSampler(layer: FieldLayer, settings: FieldSettings): Sampler {
  const points = preparePoints(layer, settings.seamless);
  const falloff = clamp(finite(layer.params.falloff, 2), 0.1, 12);
  const mode = layer.params.distanceMode || 'gaussian';
  if (mode === 'nearest') return nearestSampler(points, settings.seamless, falloff);
  const resolution = Math.round(settings.resolution);
  const values = new Float64Array(resolution * resolution);
  if (mode === 'gaussian' && falloff === 2 && points.length >= 64) {
    const groups = new Map<number, SourcePoint[]>();
    const direct: SourcePoint[] = [];
    for (const point of points) {
      if (point.radius < 16 / (resolution - 1) || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) { direct.push(point); continue; }
      let group = groups.get(point.radius);
      if (!group) { group = []; groups.set(point.radius, group); }
      group.push(point);
    }
    const dense = Array.from(groups.values()).filter(group => group.length >= 64);
    for (const group of groups.values()) if (group.length < 64) direct.push(...group);
    if (dense.length > 16) throw new Error('This Gaussian field has too many dense radius groups. Use up to 16 shared source radii or Nearest; all input points are retained.');
    // Validate expensive residual work before spending time on FFT groups.
    directField(direct, resolution, settings.seamless, mode, falloff, values);
    for (const group of dense) gaussianRaster(group, resolution, settings.seamless, values);
  } else directField(points, resolution, settings.seamless, mode, falloff, values);
  return (u, v) => values[Math.round(v * (resolution - 1)) * resolution + Math.round(u * (resolution - 1))];
}
