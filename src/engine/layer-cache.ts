import type { FieldLayer, FieldSettings, RasterSource } from '../types';

/** LRU of unmodified samples. Float64 preserves the reference compositor's precision.
 * Raster buffers are immutable during a worker's lifetime. Replacing a source
 * object invalidates only entries using that source. Never cache final output.
 */
export class LayerCache {
  private readonly entries = new Map<string, Float64Array>();
  private readonly sourceIds = new WeakMap<RasterSource, number>();
  private sequence = 0;
  private bytes = 0;
  hits = 0;
  misses = 0;
  constructor(readonly budget = 64 * 1024 * 1024) {}
  get byteLength() { return this.bytes; }
  clear() { this.entries.clear(); this.bytes = 0; }
  key(layer: FieldLayer, settings: FieldSettings, source?: RasterSource): string {
    let sourceId = 0;
    if (source) {
      sourceId = this.sourceIds.get(source) ?? ++this.sequence;
      this.sourceIds.set(source, sourceId);
    }
    const p = layer.params;
    let inputs: unknown;
    if (layer.type === 'noise') inputs = [settings.seed, p.seed, p.scale, p.octaves, p.persistence, p.lacunarity, p.warp, p.noiseKind];
    else if (layer.type === 'gradient') inputs = [p.angle, p.offset];
    else if (layer.type === 'radial' || (layer.type === 'data' && layer.points.length)) {
      inputs = [p.radius, p.falloff, p.distanceMode, layer.points.map(pt => [pt.x, pt.y, pt.strength, pt.radius])];
    } else inputs = [sourceId, p.channel];
    return JSON.stringify([layer.type, settings.resolution, settings.seamless, inputs]);
  }
  getOrCreate(key: string, length: number, fill: (values: Float64Array) => void): Float64Array | undefined {
    const hit = this.entries.get(key);
    if (hit) {
      this.hits++;
      this.entries.delete(key); this.entries.set(key, hit);
      return hit;
    }
    this.misses++;
    const size = length * Float64Array.BYTES_PER_ELEMENT;
    // Reserve space before allocation and avoid monopolizing the entire cache.
    if (size > this.budget / 2 || size === 0) return undefined;
    while (this.bytes + size > this.budget && this.entries.size) {
      const oldest = this.entries.keys().next().value!;
      this.bytes -= this.entries.get(oldest)!.byteLength;
      this.entries.delete(oldest);
    }
    const values = new Float64Array(length);
    fill(values);
    this.entries.set(key, values); this.bytes += size;
    return values;
  }
}
