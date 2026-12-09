import type { Appearance, FieldResult } from '../types';
import { renderFieldPixels } from '../engine/palettes';

function finiteUnit(value: number) { return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0; }

/** Download a local artifact. Retain the URL briefly so Safari can consume it. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-');
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function validateField(field: FieldResult) {
  if (!Number.isInteger(field.width) || !Number.isInteger(field.height) || field.width < 1 || field.height < 1 || field.width > 8192 || field.height > 8192 || field.values.length !== field.width * field.height) {
    throw new Error('The field dimensions do not match its scalar data.');
  }
}

export async function exportPNG(field: FieldResult, appearance: Appearance, grayscale = false): Promise<Blob> {
  validateField(field);
  const canvas = document.createElement('canvas');
  canvas.width = field.width; canvas.height = field.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('PNG export requires a 2D canvas.');
  const pixels = grayscale ? new Uint8ClampedArray(field.values.length * 4) : renderFieldPixels(field.values, field.width, field.height, appearance);
  if (grayscale) {
    for (let i = 0; i < field.values.length; i++) {
      const v = Math.round(finiteUnit(field.values[i]) * 255);
      pixels[i * 4] = v; pixels[i * 4 + 1] = v; pixels[i * 4 + 2] = v; pixels[i * 4 + 3] = 255;
    }
  }
  const image = ctx.createImageData(field.width, field.height);
  image.data.set(pixels);
  ctx.putImageData(image, 0, 0);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The browser could not encode this PNG.')), 'image/png'));
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const output = new Uint8Array(data.length + 12);
  const view = new DataView(output.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) output[i + 4] = type.charCodeAt(i);
  output.set(data, 8);
  view.setUint32(data.length + 8, crc32(output.subarray(4, data.length + 8)), false);
  return output;
}

/** True 16-bit, single-channel PNG. Values are linear scalar data, never color-managed. */
export async function exportPNG16(field: FieldResult): Promise<Blob> {
  validateField(field);
  if (typeof CompressionStream === 'undefined') throw new Error('16-bit PNG export requires a modern browser with CompressionStream support. Use CSV for lossless scalar values.');
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, field.width, false); headerView.setUint32(4, field.height, false);
  header[8] = 16; // Bit depth.
  header[9] = 0; // Grayscale, no alpha.
  const rowBytes = field.width * 2 + 1;
  const raw = new Uint8Array(field.height * rowBytes);
  for (let y = 0; y < field.height; y++) {
    const row = y * rowBytes;
    raw[row] = 0; // PNG filter: none.
    for (let x = 0; x < field.width; x++) {
      const sample = Math.round(finiteUnit(field.values[y * field.width + x]) * 65535);
      raw[row + 1 + x * 2] = sample >>> 8;
      raw[row + 2 + x * 2] = sample & 255;
    }
  }
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  return new Blob([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', new Uint8Array(0)),
  ], { type: 'image/png' });
}

/** Row-major scalar grid: first row is y=0, each comma-separated cell is a float. */
export function exportCSV(field: FieldResult): Blob {
  validateField(field);
  const chunks: string[] = [];
  for (let y = 0; y < field.height; y++) {
    const row: string[] = [];
    for (let x = 0; x < field.width; x++) {
      const value = field.values[y * field.width + x];
      row.push(Number.isFinite(value) ? String(value) : '0');
    }
    chunks.push(row.join(',') + '\n');
  }
  return new Blob(chunks, { type: 'text/csv;charset=utf-8' });
}

/** Export scalar iso-lines. For large fields contours sample at most a 1024² grid. */
export function exportContoursSVG(field: FieldResult, levels = 12): Blob {
  validateField(field);
  if (!Number.isInteger(levels) || levels < 1 || levels > 64) throw new Error('Use between 1 and 64 contour levels.');
  const step = Math.max(1, Math.ceil(Math.max(field.width, field.height) / 1024));
  const { width, height, values } = field;
  const paths: string[] = [];
  const lookup: Record<number, number[][]> = {
    1: [[3, 0]], 2: [[0, 1]], 3: [[3, 1]], 4: [[1, 2]], 6: [[0, 2]], 7: [[3, 2]],
    8: [[2, 3]], 9: [[0, 2]], 11: [[1, 2]], 12: [[1, 3]], 13: [[0, 1]], 14: [[3, 0]],
  };
  function lerp(a: number, b: number, level: number) { return Math.abs(b - a) < 1e-12 ? .5 : Math.max(0, Math.min(1, (level - a) / (b - a))); }
  const format = (v: number) => Number(v.toFixed(3)).toString();
  for (let l = 1; l <= levels; l++) {
    const level = l / (levels + 1);
    const segments: string[] = [];
    for (let y = 0; y < height - 1; y += step) for (let x = 0; x < width - 1; x += step) {
      const x2 = Math.min(x + step, width - 1), y2 = Math.min(y + step, height - 1);
      const a = finiteUnit(values[y * width + x]), b = finiteUnit(values[y * width + x2]);
      const c = finiteUnit(values[y2 * width + x2]), d = finiteUnit(values[y2 * width + x]);
      const cell = (a >= level ? 1 : 0) | (b >= level ? 2 : 0) | (c >= level ? 4 : 0) | (d >= level ? 8 : 0);
      if (cell === 0 || cell === 15) continue;
      let pairs = lookup[cell];
      if (cell === 5 || cell === 10) {
        // The bilinear saddle, rather than the arithmetic center, determines
        // which opposite corners are connected (the asymptotic decider).
        const determinant = (a - level) * (c - level) - (b - level) * (d - level);
        pairs = determinant >= 0 ? [[0, 1], [2, 3]] : [[3, 0], [1, 2]];
      }
      const edges = [
        [x + (x2 - x) * lerp(a, b, level), y],
        [x2, y + (y2 - y) * lerp(b, c, level)],
        [x + (x2 - x) * lerp(d, c, level), y2],
        [x, y + (y2 - y) * lerp(a, d, level)],
      ];
      for (const [from, to] of pairs) segments.push(`M${format(edges[from][0])},${format(edges[from][1])}L${format(edges[to][0])},${format(edges[to][1])}`);
    }
    if (segments.length) paths.push(`<path data-value="${level.toFixed(6)}" d="${segments.join('')}"/>`);
  }
  return new Blob([
    `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width - 1 || 1} ${height - 1 || 1}">\n<title>Isofield scalar contours</title>\n<desc>${levels} evenly spaced iso-levels between 0 and 1. Scalar field ${width} by ${height}; sampling step ${step}. Coordinates use an upper-left origin.</desc>\n<g fill="none" stroke="#182027" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">\n${paths.join('\n')}\n</g>\n</svg>`,
  ], { type: 'image/svg+xml;charset=utf-8' });
}
