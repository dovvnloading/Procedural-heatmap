export type LayerType = 'noise' | 'radial' | 'gradient' | 'image' | 'data' | 'curvature';
export type BlendMode = 'normal' | 'add' | 'multiply' | 'screen' | 'max' | 'min' | 'subtract';
export type NoiseKind = 'fbm' | 'ridged' | 'billow' | 'cellular';
export interface FieldPoint { id: string; x: number; y: number; z?: number; strength: number; radius: number }
export interface LayerParams {
  scale: number; octaves: number; persistence: number; lacunarity: number; warp: number;
  seed: number; noiseKind: NoiseKind; radius: number; falloff: number;
  distanceMode: 'gaussian' | 'linear' | 'inverse' | 'nearest';
  angle: number; offset: number; sourceId?: string; channel: 'luminance' | 'red' | 'green' | 'blue' | 'alpha';
  invert: boolean; contrast: number;
}
export type FieldModifier =
  | { kind: 'smooth' | 'invert' }
  | { kind: 'threshold'; cutoff: number; softness: number }
  | { kind: 'terrace'; steps: number }
  | { kind: 'levels'; low: number; high: number };
export interface FieldLayer {
  id: string; name: string; type: LayerType; enabled: boolean; opacity: number;
  blend: BlendMode; params: LayerParams; points: FieldPoint[]; modifiers?: FieldModifier[];
}
export interface FieldSettings {
  resolution: number; seed: number; seamless: boolean; normalize: boolean;
  invert: boolean; gamma: number; min: number; max: number;
  normalizationRange?: { min: number; max: number };
}
export interface RasterSource { id: string; name: string; width: number; height: number; data: Float32Array; rgba?: Uint8ClampedArray }
export interface FieldResult {
  values: Float32Array; width: number; height: number;
  stats: { min: number; max: number; mean: number; std: number; active: number; histogram: number[] };
  elapsed: number;
  rawRange?: { min: number; max: number };
}
/** Omit sources only when reusing assets already registered in this worker. */
export interface FieldRequest { id: number; layers: FieldLayer[]; settings: FieldSettings; sources?: RasterSource[]; cache?: boolean; rawOutput?: boolean }
export interface MeshData {
  name: string; positions: Float32Array; indices: Uint32Array | null;
  normals?: Float32Array; uvs?: Float32Array; curvature?: Float32Array;
  vertexCount: number; triangleCount: number;
  bounds: { min: [number, number, number]; max: [number, number, number] };
}
export type Projection = 'uv' | 'xy' | 'xz' | 'yz' | 'triplanar';
export interface Appearance { palette: string; contours: boolean; contourCount: number; grid: boolean; shade: boolean; opacity: number }
export interface ProjectState {
  version: 1; name: string; layers: FieldLayer[]; settings: FieldSettings; appearance: Appearance;
  projection?: Projection;
  heightScale?: number;
  sources: Array<Omit<RasterSource,'data'|'rgba'> & { data: number[]; rgba?: number[] }>;
  mesh?: Omit<MeshData,'positions'|'indices'|'normals'|'uvs'|'curvature'> & { positions: number[]; indices: number[] | null; normals?: number[]; uvs?: number[]; curvature?: number[] };
}
