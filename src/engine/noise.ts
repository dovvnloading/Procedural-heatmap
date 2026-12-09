/** Deterministic, allocation-free coherent noise. No global random state. */
const GRADIENTS = new Float64Array([
  1, 1, -1, 1, 1, -1, -1, -1,
  1, 0, -1, 0, 1, 0, -1, 0,
  0, 1, 0, -1, 0, 1, 0, -1,
]);

export function hash32(value: number): number {
  value = Math.imul(value ^ (value >>> 16), 0x21f0aaad);
  value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
  return (value ^ (value >>> 15)) >>> 0;
}

export class Noise2D {
  private readonly permutation = new Uint8Array(512);
  private readonly seed: number;

  constructor(seed: number) {
    this.seed = hash32(seed | 0);
    const source = Uint8Array.from({ length: 256 }, (_, i) => i);
    let state = this.seed;
    for (let i = 255; i >= 0; i--) {
      state = hash32(state + 0x9e3779b9);
      const j = state % (i + 1);
      [source[i], source[j]] = [source[j], source[i]];
    }
    for (let i = 0; i < 512; i++) this.permutation[i] = source[i & 255];
  }

  /** 2D simplex gradient noise, approximately [-1, 1]. */
  simplex(x: number, y: number): number {
    const f = (Math.sqrt(3) - 1) / 2;
    const g = (3 - Math.sqrt(3)) / 6;
    const skew = (x + y) * f;
    const i = Math.floor(x + skew);
    const j = Math.floor(y + skew);
    const unskew = (i + j) * g;
    const x0 = x - (i - unskew);
    const y0 = y - (j - unskew);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = 1 - i1;
    const x1 = x0 - i1 + g;
    const y1 = y0 - j1 + g;
    const x2 = x0 - 1 + 2 * g;
    const y2 = y0 - 1 + 2 * g;
    const ii = i & 255;
    const jj = j & 255;
    const p = this.permutation;
    const g0 = (p[ii + p[jj]] % 12) * 2;
    const g1 = (p[ii + i1 + p[jj + j1]] % 12) * 2;
    const g2 = (p[ii + 1 + p[jj + 1]] % 12) * 2;
    let n0 = 0, n1 = 0, n2 = 0;
    let t = 0.5 - x0 * x0 - y0 * y0;
    if (t > 0) { t *= t; n0 = t * t * (GRADIENTS[g0] * x0 + GRADIENTS[g0 + 1] * y0); }
    t = 0.5 - x1 * x1 - y1 * y1;
    if (t > 0) { t *= t; n1 = t * t * (GRADIENTS[g1] * x1 + GRADIENTS[g1 + 1] * y1); }
    t = 0.5 - x2 * x2 - y2 * y2;
    if (t > 0) { t *= t; n2 = t * t * (GRADIENTS[g2] * x2 + GRADIENTS[g2 + 1] * y2); }
    return 70 * (n0 + n1 + n2);
  }

  /** Inverted nearest-cell distance, approximately [-1, 1]. */
  cellular(x: number, y: number): number {
    const ix = Math.floor(x), iy = Math.floor(y);
    let min = Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx, cy = iy + dy;
        const h = hash32(Math.imul(cx, 374761393) ^ Math.imul(cy, 668265263) ^ this.seed);
        const px = cx + (h & 65535) / 65535;
        const py = cy + (h >>> 16) / 65535;
        const d = (x - px) ** 2 + (y - py) ** 2;
        if (d < min) min = d;
      }
    }
    return 1 - Math.min(1, Math.sqrt(min)) * 2;
  }
}

export const fract = (x: number): number => x - Math.floor(x);
export const smoothstep = (x: number): number => x * x * (3 - 2 * x);

/** Four translated samples with a C1 crossfade, periodic even at noninteger scales. */
export function periodicNoise(noise: Noise2D, u: number, v: number, scale: number, cellular = false): number {
  const fu = fract(u), fv = fract(v);
  const x = fu * scale, y = fv * scale;
  const sx = smoothstep(fu), sy = smoothstep(fv);
  const a = cellular ? noise.cellular(x, y) : noise.simplex(x, y);
  const b = cellular ? noise.cellular(x - scale, y) : noise.simplex(x - scale, y);
  const c = cellular ? noise.cellular(x, y - scale) : noise.simplex(x, y - scale);
  const d = cellular ? noise.cellular(x - scale, y - scale) : noise.simplex(x - scale, y - scale);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}
