import type { Appearance } from '../types';
import { contourCount as normalizeContourCount, contourDistance } from './contours';

export interface Palette { id: string; name: string; colors: string[]; category: string }

export const PALETTES: Palette[] = [
  { id: 'thermal', name: 'Spectrum', category: 'Multihue', colors: ['#151747', '#253a91', '#2c73b9', '#27b6bf', '#71d5ac', '#cce78b', '#f3e46d', '#f3a955', '#e56843', '#ac3342'] },
  { id: 'magma', name: 'Magma', category: 'Sequential', colors: ['#080713', '#25113b', '#4c1767', '#79277b', '#ab3679', '#d85070', '#f47b67', '#fbaa7b', '#fdd4a4', '#fcf4cf'] },
  { id: 'viridis', name: 'Viridis', category: 'Sequential', colors: ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725'] },
  { id: 'ice', name: 'Glacier', category: 'Sequential', colors: ['#101c31', '#173b5a', '#1c6178', '#2e8692', '#58aaab', '#8bcbc3', '#c1e3d8', '#eef6eb'] },
  { id: 'mono', name: 'Grayscale', category: 'Utility', colors: ['#000000', '#ffffff'] },
  { id: 'ember', name: 'Ember', category: 'Sequential', colors: ['#160e17', '#3b1528', '#701c32', '#aa2935', '#d74935', '#ed7c42', '#f4b65f', '#f7df9b', '#fff7dc'] },
  { id: 'diverging', name: 'Balance', category: 'Diverging', colors: ['#22365d', '#386b91', '#78a9b5', '#ccd9d1', '#eeece0', '#e5bc97', '#c87860', '#9c4245', '#5e263b'] },
  { id: 'acid', name: 'Chlorophyll', category: 'Sequential', colors: ['#101c20', '#153937', '#2a5f48', '#548953', '#88b85f', '#c2da77', '#edf2ac'] },
];

const clamp = (x: number): number => Math.max(0, Math.min(1, x));
const colorStops = new Map(PALETTES.map(palette => [palette.id, palette.colors.map(hex => [
  parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
] as [number, number, number])]));
const tables = new Map<string, Uint8ClampedArray>();

export function paletteColor(value: number, id = 'thermal'): [number, number, number] {
  const colors = colorStops.get(id) || colorStops.get('thermal')!;
  const position = clamp(Number.isFinite(value) ? value : 0) * (colors.length - 1);
  const lower = Math.floor(position), upper = Math.min(colors.length - 1, lower + 1), mix = position - lower;
  return [0, 1, 2].map(channel => Math.round(colors[lower][channel] + (colors[upper][channel] - colors[lower][channel]) * mix)) as [number, number, number];
}

export function paletteGradient(id: string, direction = 'to right'): string {
  const palette = PALETTES.find(p => p.id === id) || PALETTES[0];
  return `linear-gradient(${direction}, ${palette.colors.join(', ')})`;
}

function paletteTable(id: string): Uint8ClampedArray {
  if (tables.has(id)) return tables.get(id)!;
  const table = new Uint8ClampedArray(1024 * 3);
  for (let i = 0; i < 1024; i++) table.set(paletteColor(i / 1023, id), i * 3);
  tables.set(id, table);
  return table;
}

/** Colorize scalar data. Decorative contours and lighting never modify the field. */
export function renderFieldPixels(values: Float32Array, width: number, height: number, appearance: Appearance): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const table = paletteTable(appearance.palette);
  const contourCount = normalizeContourCount(appearance.contourCount);
  const alpha = Math.round(clamp(appearance.opacity ?? 1) * 255);
  const lightX = -0.45, lightY = -0.55, lightZ = 0.7;
  const slopeScale = Math.min(width, height) * 0.24;
  // Seamless fields store the same endpoint twice. Detect each periodic axis
  // from those exact duplicate samples, then take central differences across
  // the interior seam rather than clamping to either duplicate endpoint. Both
  // relief and contour antialiasing must use the same periodic derivatives.
  let periodicX = width > 2, periodicY = height > 2;
  for (let y = 0; periodicX && y < height; y++) periodicX = values[y * width] === values[y * width + width - 1];
  for (let x = 0; periodicY && x < width; x++) periodicY = values[x] === values[(height - 1) * width + x];
  for (let y = 0; y < height; y++) {
    const previousRow = (periodicY && y === 0 ? height - 2 : Math.max(0, y - 1)) * width;
    const nextRow = (periodicY && y === height - 1 ? 1 : Math.min(height - 1, y + 1)) * width;
    for (let x = 0; x < width; x++) {
      const i = y * width + x, value = clamp(values[i]);
      const leftX = periodicX && x === 0 ? width - 2 : Math.max(0, x - 1);
      const rightX = periodicX && x === width - 1 ? 1 : Math.min(width - 1, x + 1);
      const left = values[y * width + leftX], right = values[y * width + rightX];
      const top = values[previousRow + x], bottom = values[nextRow + x];
      const dx = right - left, dy = bottom - top;
      let light = 1;
      if (appearance.shade) {
        const nx = -dx * slopeScale, ny = -dy * slopeScale;
        const dot = (nx * lightX + ny * lightY + lightZ) / Math.sqrt(nx * nx + ny * ny + 1);
        light = 0.85 + dot * 0.24;
      }
      if (appearance.contours) {
        const distance = contourDistance(value, contourCount);
        const footprint = Math.max(0.003, Math.hypot(dx, dy) * (contourCount + 1) * 0.55);
        const coverage = clamp((footprint - distance) / Math.max(0.004, footprint * 0.65));
        light *= 1 - coverage * 0.27;
      }
      const c = Math.round(value * 1023) * 3, out = i * 4;
      pixels[out] = table[c] * light;
      pixels[out + 1] = table[c + 1] * light;
      pixels[out + 2] = table[c + 2] * light;
      pixels[out + 3] = alpha;
    }
  }
  return pixels;
}
