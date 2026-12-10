import { contourCount } from '../engine/contours';
import { MAX_MODIFIERS } from '../engine/modifiers';
import type { FieldModifier } from '../types';
import type { Appearance, FieldLayer, FieldSettings, MeshData, Projection, ProjectState, RasterSource } from '../types';
import type { StudioDocument } from '../presets';

const MAX_PROJECT_BYTES = 128 * 1024 * 1024;
const MAX_SOURCE_PIXELS = 2048 * 2048;
const MAX_TOTAL_PIXELS = 16 * 1024 * 1024;

type RecordValue = Record<string, unknown>;
type NumericSamples = ArrayLike<number>;
type ValidatedProject = Omit<ProjectState, 'sources' | 'mesh'> & {
  sources: Array<Omit<ProjectState['sources'][number], 'data' | 'rgba'> & { data: NumericSamples; rgba?: NumericSamples }>;
  mesh?: Omit<NonNullable<ProjectState['mesh']>, 'positions' | 'indices' | 'normals' | 'uvs' | 'curvature'> & {
    positions: NumericSamples; indices: NumericSamples | null; normals?: NumericSamples; uvs?: NumericSamples; curvature?: NumericSamples;
  };
};
function record(value: unknown, label: string): RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} is missing or invalid.`);
  return value as RecordValue;
}
function number(value: unknown, label: string, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) throw new Error(`${label} must be ${integer ? 'an integer' : 'a finite number'} between ${min} and ${max}.`);
  return value;
}
function string(value: unknown, label: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${label} must be a nonempty string of at most ${max} characters.`);
  return value;
}
function boolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${label} must be true or false.`);
  return value;
}
function choice<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) throw new Error(`${label} is not supported.`);
  return value as T;
}
function array(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`${label} is missing or exceeds the supported size.`);
  return value;
}
function numericArray(value: unknown, label: string, max: number, typedAssets: boolean): NumericSamples {
  const isNumericView = typedAssets && ArrayBuffer.isView(value) && !(value instanceof DataView);
  if ((!Array.isArray(value) && !isNumericView) || (value as NumericSamples).length > max) throw new Error(`${label} is missing or exceeds the supported size.`);
  return value as NumericSamples;
}
function samples(value: unknown, length: number, label: string, min: number, max: number, integer = false, typedAssets = false): NumericSamples {
  const a = numericArray(value, label, length, typedAssets);
  if (a.length !== length) throw new Error(`${label} has an incorrect sample count.`);
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) {
      throw new Error(`${label}[${i}] is outside the supported numeric range.`);
    }
  }
  return a;
}

function validateModifier(value: unknown): FieldModifier {
  const m = record(value, 'Modifier');
  const kind = choice(m.kind, ['smooth', 'invert', 'threshold', 'terrace', 'levels'] as const, 'Modifier type');
  if (kind === 'threshold') return { kind, cutoff: number(m.cutoff, 'Threshold', 0, 1), softness: number(m.softness, 'Softness', 0, 1) };
  if (kind === 'terrace') return { kind, steps: number(m.steps, 'Terrace steps', 1, 64, true) };
  if (kind === 'levels') {
    const low = number(m.low, 'Modifier black point', 0, 1), high = number(m.high, 'Modifier white point', 0, 1);
    if (high <= low) throw new Error('Modifier white point must be greater than black point.');
    return { kind, low, high };
  }
  return { kind };
}

function validateLayer(value: unknown): FieldLayer {
  const l = record(value, 'Layer');
  const p = record(l.params, 'Layer parameters');
  return {
    id: string(l.id, 'Layer ID'), name: typeof l.name === 'string' && !l.name.trim() ? 'Untitled layer' : string(l.name, 'Layer name', 512),
    type: choice(l.type, ['noise', 'radial', 'gradient', 'image', 'data', 'curvature'], 'Layer type'),
    enabled: boolean(l.enabled, 'Layer visibility'), opacity: number(l.opacity, 'Layer opacity', 0, 1),
    blend: choice(l.blend, ['normal', 'add', 'multiply', 'screen', 'max', 'min', 'subtract'], 'Blend mode'),
    params: {
      scale: number(p.scale, 'Scale', .001, 256), octaves: number(p.octaves, 'Octaves', 1, 12, true),
      persistence: number(p.persistence, 'Persistence', 0, 1), lacunarity: number(p.lacunarity, 'Lacunarity', 1, 8),
      warp: number(p.warp, 'Warp', 0, 10), seed: number(p.seed, 'Layer seed', -2147483648, 2147483647, true),
      noiseKind: choice(p.noiseKind, ['fbm', 'ridged', 'billow', 'cellular'], 'Noise type'),
      radius: number(p.radius, 'Radius', .001, 2), falloff: number(p.falloff, 'Falloff', .01, 32),
      distanceMode: choice(p.distanceMode, ['gaussian', 'linear', 'inverse', 'nearest'], 'Distance falloff'),
      angle: number(p.angle, 'Angle', -3600, 3600), offset: number(p.offset, 'Offset', -10, 10),
      ...(p.sourceId === undefined ? {} : { sourceId: string(p.sourceId, 'Source ID') }),
      channel: choice(p.channel, ['luminance', 'red', 'green', 'blue', 'alpha'], 'Image channel'),
      invert: boolean(p.invert, 'Layer inversion'), contrast: number(p.contrast, 'Layer contrast', .01, 10),
    },
    ...(l.modifiers === undefined ? {} : { modifiers: array(l.modifiers, 'Layer modifiers', MAX_MODIFIERS).map(validateModifier) }),
    points: array(l.points, 'Layer points', 10_000).map(value => {
      const pt = record(value, 'Point');
      return {
        id: string(pt.id, 'Point ID'), x: number(pt.x, 'Point x', 0, 1), y: number(pt.y, 'Point y', 0, 1),
        ...(pt.z === undefined ? {} : { z: number(pt.z, 'Point z', -1e12, 1e12) }),
        strength: number(pt.strength, 'Point strength', 0, 10), radius: number(pt.radius, 'Point radius', .001, 2),
      };
    }),
  };
}

function validateProject(value: unknown, typedAssets = false): ValidatedProject {
  const p = record(value, 'Project');
  if (p.version !== 1) throw new Error('This project version is not supported. Choose a version 1 heatmap project.');
  const s = record(p.settings, 'Field settings');
  const a = record(p.appearance, 'Appearance');
  const settings: FieldSettings = {
    resolution: number(s.resolution, 'Resolution', 32, 4096, true),
    seed: number(s.seed, 'Seed', -2147483648, 2147483647, true),
    seamless: boolean(s.seamless, 'Seamless'), normalize: boolean(s.normalize, 'Normalize'),
    invert: boolean(s.invert, 'Invert'), gamma: number(s.gamma, 'Gamma', .05, 8),
    min: number(s.min, 'Range minimum', 0, 1), max: number(s.max, 'Range maximum', 0, 1),
  };
  if (settings.max <= settings.min) throw new Error('The range maximum must be greater than the minimum.');
  if (s.normalizationRange !== undefined) {
    const range = record(s.normalizationRange, 'Locked normalization range');
    const min = number(range.min, 'Normalization minimum', -3.4028234663852886e38, 3.4028234663852886e38);
    const max = number(range.max, 'Normalization maximum', -3.4028234663852886e38, 3.4028234663852886e38);
    if (max - min <= 1e-10) throw new Error('Locked normalization range must have a positive span.');
    settings.normalizationRange = { min, max };
  }
  const appearance: Appearance = {
    palette: string(a.palette, 'Palette', 64), contours: boolean(a.contours, 'Contours'),
    contourCount: contourCount(number(a.contourCount, 'Contour count', 1, 100, true)), grid: boolean(a.grid, 'Grid'),
    shade: boolean(a.shade, 'Shading'), opacity: number(a.opacity, 'Display opacity', 0, 1),
  };
  let totalPixels = 0;
  const sources = array(p.sources, 'Sources', 32).map(value => {
    const source = record(value, 'Source');
    const width = number(source.width, 'Source width', 1, 2048, true);
    const height = number(source.height, 'Source height', 1, 2048, true);
    const pixels = width * height;
    totalPixels += pixels;
    if (pixels > MAX_SOURCE_PIXELS || totalPixels > MAX_TOTAL_PIXELS) throw new Error('This project contains too many image samples (16 million total maximum).');
    return {
      id: string(source.id, 'Source ID'), name: string(source.name, 'Source name', 512), width, height,
      data: samples(source.data, pixels, 'Source scalar data', -1e10, 1e10, false, typedAssets),
      ...(source.rgba === undefined ? {} : { rgba: samples(source.rgba, pixels * 4, 'Source color data', 0, 255, true, typedAssets) }),
    };
  });
  const sourceIds = new Set(sources.map(s => s.id));
  if (sourceIds.size !== sources.length) throw new Error('Source IDs must be unique.');
  const layers = array(p.layers, 'Layers', 64).map(validateLayer);
  if (new Set(layers.map(l => l.id)).size !== layers.length) throw new Error('Layer IDs must be unique.');
  if (layers.reduce((count, l) => count + l.points.length, 0) > 10_000) throw new Error('A project supports at most 10,000 points across all layers.');
  for (const layer of layers) {
    if (layer.params.sourceId && !sourceIds.has(layer.params.sourceId)) throw new Error(`The source for “${layer.name}” is missing.`);
    if (new Set(layer.points.map(point => point.id)).size !== layer.points.length) throw new Error('Point IDs must be unique within each layer.');
  }
  const result: ValidatedProject = { version: 1, name: string(p.name, 'Project name'), layers, settings, appearance, sources };
  if (p.mesh !== undefined) {
    const m = record(p.mesh, 'Mesh');
    const positionsArray = numericArray(m.positions, 'Mesh positions', 4_500_000, typedAssets);
    if (positionsArray.length < 9 || positionsArray.length % 3 !== 0) throw new Error('Mesh positions must contain at least three complete 3D vertices.');
    const positions = samples(positionsArray, positionsArray.length, 'Mesh positions', -1e12, 1e12, false, typedAssets);
    const vertexCount = positions.length / 3;
    let indices: NumericSamples | null = null;
    if (m.indices !== null && m.indices !== undefined) {
      const indexArray = numericArray(m.indices, 'Mesh indices', 9_000_000, typedAssets);
      if (!indexArray.length || indexArray.length % 3 !== 0) throw new Error('Mesh indices must contain at least one complete triangle.');
      indices = samples(indexArray, indexArray.length, 'Mesh indices', 0, vertexCount - 1, true, typedAssets);
    } else if (vertexCount % 3 !== 0) throw new Error('An unindexed mesh must contain complete triangles.');
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) { const axis = i % 3; min[axis] = Math.min(min[axis], positions[i]); max[axis] = Math.max(max[axis], positions[i]); }
    if (Math.hypot(...max.map((value, axis) => value - min[axis])) < 1e-10) throw new Error('All mesh vertices occupy the same point.');
    result.mesh = {
      name: string(m.name, 'Mesh name', 512), positions, indices, vertexCount, triangleCount: indices ? indices.length / 3 : vertexCount / 3,
      bounds: { min, max },
      ...(m.normals === undefined ? {} : { normals: samples(m.normals, positions.length, 'Mesh normals', -1, 1, false, typedAssets) }),
      ...(m.uvs === undefined ? {} : { uvs: samples(m.uvs, vertexCount * 2, 'Mesh UVs', -1e6, 1e6, false, typedAssets) }),
      ...(m.curvature === undefined ? {} : { curvature: samples(m.curvature, vertexCount, 'Mesh curvature', 0, 1e10, false, typedAssets) }),
    };
  }
  result.projection = p.projection === undefined
    ? result.mesh?.uvs ? 'uv' : 'xy'
    : choice<Projection>(p.projection, ['uv', 'xy', 'xz', 'yz', 'triplanar'], 'Mesh projection');
  result.heightScale = p.heightScale === undefined ? .32 : number(p.heightScale, 'Terrain height scale', 0, 1);
  return result;
}

/** Validate the entire file before replacing an active project. */
export function parseProject(text: string): ProjectState {
  if (text.length > MAX_PROJECT_BYTES) throw new Error('Project files must be smaller than 128 MB.');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('This is not a valid heatmap JSON project.'); }
  // JSON parsing can only produce ordinary arrays; typed assets are accepted
  // exclusively by the IndexedDB restoration path below.
  return validateProject(value) as ProjectState;
}

export function exportProject(state: ProjectState): string {
  const serialized = JSON.stringify(validateProject(state));
  if (serialized.length > MAX_PROJECT_BYTES) throw new Error('This project exceeds the 128 MB project limit. Reduce source resolution or remove unused sources.');
  return serialized;
}

export function serializeProject(state: {
  name: string; layers: FieldLayer[]; settings: FieldSettings; appearance: Appearance; sources: RasterSource[]; mesh?: MeshData | null; projection?: Projection; heightScale?: number;
}): ProjectState {
  return {
    version: 1, name: state.name, layers: state.layers, settings: state.settings, appearance: state.appearance,
    projection: state.projection ?? (state.mesh?.uvs ? 'uv' : 'xy'),
    heightScale: state.heightScale ?? .32,
    sources: state.sources.map(source => ({ ...source, data: Array.from(source.data), ...(source.rgba ? { rgba: Array.from(source.rgba) } : { rgba: undefined }) })),
    ...(state.mesh ? { mesh: {
      ...state.mesh, positions: Array.from(state.mesh.positions), indices: state.mesh.indices ? Array.from(state.mesh.indices) : null,
      normals: state.mesh.normals ? Array.from(state.mesh.normals) : undefined,
      uvs: state.mesh.uvs ? Array.from(state.mesh.uvs) : undefined,
      curvature: state.mesh.curvature ? Array.from(state.mesh.curvature) : undefined,
    } } : {}),
  };
}

export function hydrateProject(project: ValidatedProject): { sources: RasterSource[]; mesh?: MeshData; projection: Projection; heightScale: number } {
  return {
    projection: project.projection ?? (project.mesh?.uvs ? 'uv' : 'xy'),
    heightScale: project.heightScale ?? .32,
    sources: project.sources.map(source => ({ ...source, data: new Float32Array(source.data), rgba: source.rgba ? new Uint8ClampedArray(source.rgba) : undefined })),
    ...(project.mesh ? { mesh: {
      ...project.mesh, positions: new Float32Array(project.mesh.positions), indices: project.mesh.indices ? new Uint32Array(project.mesh.indices) : null,
      normals: project.mesh.normals ? new Float32Array(project.mesh.normals) : undefined,
      uvs: project.mesh.uvs ? new Float32Array(project.mesh.uvs) : undefined,
      curvature: project.mesh.curvature ? new Float32Array(project.mesh.curvature) : undefined,
    } } : {}),
  };
}

/** Validate persisted workspace data without expanding typed assets into JS arrays. */
export function validateStoredDocument(value: unknown): StudioDocument {
  const stored = record(value, 'Saved workspace');
  const project = validateProject({
    ...stored,
    version: 1,
    name: typeof stored.name === 'string' && !stored.name.trim() ? 'Untitled field' : stored.name,
    mesh: stored.mesh === null ? undefined : stored.mesh,
  }, true);
  const hydrated = hydrateProject(project);
  return {
    name: project.name, layers: project.layers, settings: project.settings, appearance: project.appearance,
    sources: hydrated.sources, mesh: hydrated.mesh ?? null,
    projection: hydrated.projection, heightScale: hydrated.heightScale,
  };
}
