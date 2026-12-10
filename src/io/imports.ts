import type { FieldPoint, RasterSource } from '../types';
import { decodePNG16, isGrayscalePNG16 } from './png16';
import { sampleField } from '../engine/field';

const MAX_POINTS = 10_000;
const MAX_IMAGE_EDGE = 2048;

function newId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

/** Decode a local image into a bounded scalar raster. Files never leave the browser. */
export async function importRaster(file: File): Promise<RasterSource> {
  if (file.size > 80 * 1024 * 1024) throw new Error('Images must be smaller than 80 MB.');
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!['png', 'jpg', 'jpeg', 'webp', 'svg', 'avif', 'bmp', 'gif'].includes(extension ?? '') && !file.type.startsWith('image/')) {
    throw new Error('Choose a PNG, JPEG, WebP, SVG, AVIF, BMP, or GIF image.');
  }
  if (extension === 'svg' || file.type === 'image/svg+xml') validateSVG(await file.text());
  if (isGrayscalePNG16(new Uint8Array(await file.slice(0, 29).arrayBuffer()))) {
    const decoded = await decodePNG16(new Uint8Array(await file.arrayBuffer()));
    const factor = Math.min(1, MAX_IMAGE_EDGE / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * factor)), height = Math.max(1, Math.round(decoded.height * factor));
    const data = factor === 1 ? decoded.data : new Float32Array(width * height);
    if (factor < 1) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      data[y * width + x] = sampleField(decoded.data, decoded.width, decoded.height, width > 1 ? x / (width - 1) : 0.5, height > 1 ? y / (height - 1) : 0.5);
    }
    return { id: newId('raster'), name: file.name, width, height, data };
  }
  let source: ImageBitmap | HTMLImageElement | undefined;
  let objectURL: string | undefined;
  try {
    try {
      source = await createImageBitmap(file);
    } catch {
      objectURL = URL.createObjectURL(file);
      source = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('This image could not be decoded. Try exporting it as PNG.'));
        image.src = objectURL!;
      });
    }
    const originalWidth = 'naturalWidth' in source ? source.naturalWidth : source.width;
    const originalHeight = 'naturalHeight' in source ? source.naturalHeight : source.height;
    if (!originalWidth || !originalHeight) throw new Error('The image has no readable pixels.');
    const factor = Math.min(1, MAX_IMAGE_EDGE / Math.max(originalWidth, originalHeight));
    const width = Math.max(1, Math.round(originalWidth * factor));
    const height = Math.max(1, Math.round(originalHeight * factor));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('A 2D canvas is unavailable in this browser.');
    ctx.drawImage(source, 0, 0, width, height);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const data = new Float32Array(width * height);
    for (let i = 0; i < data.length; i++) {
      const p = i * 4;
      data[i] = (0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]) / 255;
    }
    return { id: newId('raster'), name: file.name, width, height, data, rgba };
  } finally {
    if (source && 'close' in source) source.close();
    if (objectURL) URL.revokeObjectURL(objectURL);
  }
}

export function validateSVG(text: string): void {
  if (text.length > 8 * 1024 * 1024) throw new Error('SVG files must be smaller than 8 MB.');
  // SVG is decoded as an image, but reject executable/remote content before decoding.
  if (/<\s*(script|foreignObject|iframe|object|embed)\b/i.test(text) || /<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new Error('SVG imports cannot contain scripts, embedded documents, or external entities.');
  }
  if (/\bon[a-z]+\s*=/i.test(text) || /@import\b/i.test(text)) throw new Error('SVG imports cannot contain event handlers or imported styles.');
  if (/\bxml:base\s*=/i.test(text) || /\\[0-9a-f]{1,6}/i.test(text)) throw new Error('SVG imports must use explicit local references without escaped URLs or remote base paths.');
  const refs = [...text.matchAll(/(?:xlink:)?href\s*=\s*["']([^"']*)["']/gi)].map(m => m[1]);
  const urls = [...text.matchAll(/url\(([^)]*)\)/gi)].map(m => m[1].trim().replace(/^["']|["']$/g, ''));
  for (const ref of [...refs, ...urls]) {
    if (!ref.startsWith('#') && !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(ref)) {
      throw new Error('SVG imports must be self-contained. Remove external image, font, or style references.');
    }
  }
}

type RawPoint = { x: number; y: number; strength: number; radius: number };
function numeric(value: unknown, label: string): number {
  if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !value.trim())) throw new Error(`${label} must be a finite number.`);
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) throw new Error(`${label} must be a finite number.`);
  return number;
}
function rawPoint(x: unknown, y: unknown, strength: unknown = 1, radius: unknown = 0.15): RawPoint {
  const point = { x: numeric(x, 'x'), y: numeric(y, 'y'), strength: numeric(strength, 'strength'), radius: numeric(radius, 'radius') };
  if (Math.abs(point.x) > 1e12 || Math.abs(point.y) > 1e12) throw new Error('Point coordinates must be between −1e12 and 1e12.');
  if (point.strength < 0 || point.strength > 10) throw new Error('Point strength must be between 0 and 10.');
  if (point.radius < .001 || point.radius > 2) throw new Error('Point radius must be between 0.001 and 2 (normalized field units).');
  return point;
}

function parseJSONPoints(value: unknown): RawPoint[] {
  if (Array.isArray(value)) {
    return value.map((point, index) => {
      if (Array.isArray(point)) return rawPoint(point[0], point[1], point[2] ?? 1, point[3] ?? .15);
      if (!point || typeof point !== 'object') throw new Error(`Point ${index + 1} must be an object or coordinate array.`);
      const p = point as Record<string, unknown>;
      return rawPoint(p.x ?? p.longitude ?? p.lng ?? p.lon, p.y ?? p.latitude ?? p.lat, p.strength ?? p.weight ?? p.value ?? 1, p.radius ?? .15);
    });
  }
  if (!value || typeof value !== 'object') throw new Error('JSON must contain a point array or a GeoJSON point collection.');
  const geo = value as Record<string, unknown>;
  if (geo.type === 'FeatureCollection') {
    if (!Array.isArray(geo.features)) throw new Error('GeoJSON FeatureCollection requires a features array.');
    return geo.features.flatMap(parseJSONPoints);
  }
  if (geo.type === 'Feature') {
    if (!geo.geometry || typeof geo.geometry !== 'object') throw new Error('GeoJSON Feature has no point geometry.');
    const properties = geo.properties && typeof geo.properties === 'object' ? geo.properties as Record<string, unknown> : {};
    return parseJSONPoints(geo.geometry).map(p => rawPoint(p.x, p.y, properties.strength ?? properties.weight ?? properties.value ?? p.strength, properties.radius ?? p.radius));
  }
  if (geo.type === 'Point' && Array.isArray(geo.coordinates)) return [rawPoint(geo.coordinates[0], geo.coordinates[1])];
  if (geo.type === 'MultiPoint' && Array.isArray(geo.coordinates)) {
    return geo.coordinates.map((coordinate: unknown) => {
      if (!Array.isArray(coordinate)) throw new Error('GeoJSON point coordinates must be arrays.');
      return rawPoint(coordinate[0], coordinate[1]);
    });
  }
  if (Array.isArray(geo.points)) return parseJSONPoints(geo.points);
  throw new Error('Only GeoJSON Point, MultiPoint, and point FeatureCollections are supported.');
}

function parseDelimited(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delimiter = firstLine.includes('\t') ? '\t' : firstLine.includes(';') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else if (!quoted && cell.trim()) throw new Error('Invalid CSV quoting.');
      else quoted = !quoted;
    } else if (!quoted && char === delimiter) { row.push(cell.trim()); cell = ''; }
    else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = []; cell = '';
    } else cell += char;
  }
  if (quoted) throw new Error('CSV contains an unclosed quoted value.');
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

/** Parse local CSV/JSON/GeoJSON. World coordinates use one aspect-preserving normalization. */
export function importPoints(text: string): FieldPoint[] {
  text = text.replace(/^\uFEFF/, '').trim();
  if (text.length > 16 * 1024 * 1024) throw new Error('Point files must be smaller than 16 MB.');
  if (!text) throw new Error('The point file is empty.');
  let raw: RawPoint[];
  if (text.startsWith('[') || text.startsWith('{')) {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { throw new Error('The JSON file is malformed.'); }
    raw = parseJSONPoints(parsed);
  } else {
    const rows = parseDelimited(text);
    if (!rows.length) throw new Error('The CSV file is empty.');
    const header = rows[0].map(h => h.toLowerCase().trim());
    const xColumn = header.findIndex(h => ['x', 'longitude', 'lon', 'lng'].includes(h));
    const yColumn = header.findIndex(h => ['y', 'latitude', 'lat'].includes(h));
    const hasHeader = xColumn >= 0 || yColumn >= 0 || rows[0].some(c => c !== '' && !Number.isFinite(Number(c)));
    if (hasHeader && (xColumn < 0 || yColumn < 0)) throw new Error('CSV headers must include x and y (or longitude and latitude).');
    const strengthColumn = header.findIndex(h => ['strength', 'weight', 'value', 'intensity'].includes(h));
    const radiusColumn = header.indexOf('radius');
    raw = rows.slice(hasHeader ? 1 : 0).map((row, index) => {
      try {
        return rawPoint(row[hasHeader ? xColumn : 0], row[hasHeader ? yColumn : 1], hasHeader ? (strengthColumn >= 0 ? row[strengthColumn] : 1) : (row[2] ?? 1), hasHeader ? (radiusColumn >= 0 ? row[radiusColumn] : .15) : (row[3] ?? .15));
      } catch (error) { throw new Error(`CSV row ${index + (hasHeader ? 2 : 1)}: ${(error as Error).message}`); }
    });
  }
  if (!raw.length) throw new Error('No points were found in this file.');
  if (raw.length > MAX_POINTS) throw new Error(`This file contains ${raw.length.toLocaleString()} points. Use at most ${MAX_POINTS.toLocaleString()} points.`);
  const normalized = raw.every(p => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of raw) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const span = Math.max(maxX - minX, maxY - minY);
  return raw.map((p, i) => ({
    id: `point-${i}-${newId('import')}`,
    x: normalized ? p.x : span ? (p.x - (minX + maxX) / 2) / span + .5 : .5,
    y: normalized ? p.y : span ? (p.y - (minY + maxY) / 2) / span + .5 : .5,
    strength: p.strength, radius: p.radius,
  }));
}
