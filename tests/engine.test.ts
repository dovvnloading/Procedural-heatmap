import test from 'node:test';
import assert from 'node:assert/strict';
import { computeField, sampleField } from '../src/engine/field.ts';
import { LayerCache } from '../src/engine/layer-cache';
import { compileModifiers } from '../src/engine/modifiers';
import { paletteColor, renderFieldPixels, PALETTES } from '../src/engine/palettes.ts';
import type { FieldLayer, FieldSettings, RasterSource } from '../src/types.ts';

const settings: FieldSettings = { resolution: 32, seed: 90210, seamless: false, normalize: false, invert: false, gamma: 1, min: 0, max: 1 };
function layer(patch: Partial<FieldLayer> = {}): FieldLayer {
  return {
    id: 'test', name: 'Field', type: 'noise', enabled: true, opacity: 1, blend: 'normal', points: [],
    params: { scale: 4.7, octaves: 4, persistence: 0.5, lacunarity: 2, warp: 0.65, seed: 17, noiseKind: 'fbm', radius: 0.2, falloff: 2, distanceMode: 'gaussian', angle: 0, offset: 0, channel: 'luminance', invert: false, contrast: 1 },
    ...patch,
  };
}

test('seeded fields are deterministic and distinct seeds give distinct values', () => {
  const a = computeField([layer()], settings);
  const b = computeField([layer()], settings);
  const c = computeField([layer()], { ...settings, seed: 90211 });
  assert.deepEqual(a.values, b.values);
  assert.notDeepEqual(a.values, c.values);
  assert.ok(a.stats.std > 0.05);
});

test('noise models and meaningful controls change the signal', () => {
  const original = layer();
  const a = computeField([original], settings).values;
  for (const params of [{ scale: 9 }, { warp: 1.5 }, { octaves: 1 }, { persistence: 0.8 }, { noiseKind: 'ridged' }, { noiseKind: 'billow' }, { noiseKind: 'cellular' }] as const) {
    const b = computeField([{ ...original, params: { ...original.params, ...params } }], settings).values;
    assert.notDeepEqual(a, b);
    assert.ok(b.every(Number.isFinite));
  }
});

test('seamless fields match both opposite edges exactly, including domain warp', () => {
  for (const kind of ['fbm', 'ridged', 'billow', 'cellular'] as const) {
    const l = layer(); l.params.noiseKind = kind;
    const result = computeField([l], { ...settings, seamless: true });
    const n = result.width;
    for (let i = 0; i < n; i++) {
      assert.equal(result.values[i], result.values[(n - 1) * n + i]);
      assert.equal(result.values[i * n], result.values[i * n + n - 1]);
    }
  }
});

test('radial distance decreases away from the source and wraps across a tiled edge', () => {
  const l = layer({ type: 'radial', points: [{ id: 'p', x: 0, y: 0, strength: 1, radius: 0.15 }] });
  const a = computeField([l], settings);
  assert.equal(a.values[0], 1);
  assert.ok(a.values[1] < a.values[0]);
  assert.ok(a.values[31] < 0.0001);
  const tiled = computeField([l], { ...settings, seamless: true });
  assert.equal(tiled.values[31], 1);
  assert.ok(tiled.values[30] > 0.8);
});

test('weighted point data and each radial mode produce finite influence', () => {
  const l = layer({ type: 'data', points: [{ id: 'p', x: 0.25, y: 0.25, strength: 0.7, radius: 0.15 }, { id: 'q', x: 0.7, y: 0.8, strength: 1, radius: 0.1 }] });
  for (const mode of ['gaussian', 'linear', 'inverse', 'nearest'] as const) {
    l.params.distanceMode = mode;
    const result = computeField([l], settings);
    assert.ok(result.values.every(Number.isFinite));
    assert.ok(result.stats.max > 0.6);
  }
});

test('raster sampling is bilinear and image channels use actual channel values', () => {
  assert.equal(sampleField(new Float32Array([0, 1, 1, 0]), 2, 2, 0.5, 0.5), 0.5);
  const source: RasterSource = { id: 'image', name: 'image', width: 2, height: 2, data: new Float32Array([0.3, 0.3, 0.3, 0.3]), rgba: new Uint8ClampedArray([255, 0, 0, 128, 255, 0, 0, 128, 255, 0, 0, 128, 255, 0, 0, 128]) };
  const l = layer({ type: 'image' }); l.params.sourceId = 'image'; l.params.channel = 'red';
  assert.equal(computeField([l], settings, [source]).values[0], 1);
  l.params.channel = 'green';
  assert.equal(computeField([l], settings, [source]).values[0], 0);
  l.params.channel = 'alpha';
  assert.ok(Math.abs(computeField([l], settings, [source]).values[0] - 128 / 255) < 1e-6);
});

test('blend modes obey scalar compositing and disabled layers are ignored', () => {
  const source = (id: string, value: number): RasterSource => ({ id, name: id, width: 2, height: 2, data: new Float32Array(4).fill(value) });
  const a = layer({ type: 'image' }); a.params.sourceId = 'a';
  const b = layer({ id: 'b', type: 'image' }); b.params.sourceId = 'b';
  const sources = [source('a', 0.4), source('b', 0.3)];
  for (const [blend, expected] of [['normal', 0.3], ['add', 0.7], ['multiply', 0.12], ['screen', 0.58], ['max', 0.4], ['min', 0.3], ['subtract', 0.1]] as const) {
    b.blend = blend;
    assert.ok(Math.abs(computeField([a, b], settings, sources).values[0] - expected) < 1e-6, blend);
  }
  b.enabled = false;
  assert.ok(Math.abs(computeField([a, b], settings, sources).values[0] - 0.4) < 1e-6);
  b.enabled = true; b.blend = 'normal'; b.opacity = 0.5;
  assert.ok(Math.abs(computeField([a, b], settings, sources).values[0] - 0.35) < 1e-6);
});

test('normalization, levels, inversion and gamma preserve bounded finite fields', () => {
  const a = computeField([layer()], { ...settings, normalize: true });
  assert.equal(a.stats.min, 0); assert.equal(a.stats.max, 1);
  const b = computeField([layer()], { ...settings, normalize: true, invert: true, gamma: 2, min: 0.1, max: 0.9 });
  assert.ok(b.values.every(v => Number.isFinite(v) && v >= 0 && v <= 1));
  assert.notDeepEqual(a.values, b.values);
  const empty = computeField([], { ...settings, normalize: true });
  assert.ok(empty.values.every(v => v === 0));
  assert.equal(empty.stats.std, 0);
});

test('statistics describe all returned pixels and include the maximum histogram bin', () => {
  const result = computeField([layer()], { ...settings, normalize: true, seamless: true });
  assert.equal(result.stats.histogram.length, 64);
  assert.equal(result.stats.histogram.reduce((a, b) => a + b, 0), result.values.length);
  const mean = result.values.reduce((a, b) => a + b, 0) / result.values.length;
  assert.ok(Math.abs(result.stats.mean - mean) < 1e-9);
  assert.ok(result.stats.histogram[63] > 0);
  assert.equal(result.stats.active, result.values.filter(v => v > 0.5).length / result.values.length);
});

test('statistics use stored Float32 values at threshold boundaries', () => {
  const gradient = layer({ type: 'gradient' });
  gradient.params.offset = .25;
  const result = computeField([gradient], { ...settings, resolution: 2, gamma: 2.0000001 });
  assert.deepEqual(Array.from(result.values), [.5, 1, .5, 1]);
  assert.equal(result.stats.min, .5);
  assert.equal(result.stats.mean, .75);
  assert.equal(result.stats.std, .25);
  assert.equal(result.stats.active, .5);
  assert.equal(result.stats.histogram[32], 2);
  assert.equal(result.stats.histogram[63], 2);
});

test('color mapping preserves scalar inputs and produces opaque RGBA buffers', () => {
  const result = computeField([layer()], settings);
  const copy = result.values.slice();
  for (const palette of PALETTES) {
    const pixels = renderFieldPixels(result.values, result.width, result.height, { palette: palette.id, contours: true, contourCount: 12, shade: true, grid: true, opacity: 1 });
    assert.equal(pixels.length, result.values.length * 4);
    assert.equal(pixels[3], 255);
    assert.ok(paletteColor(0, palette.id).every(c => c >= 0 && c <= 255));
  }
  assert.deepEqual(copy, result.values);
  assert.deepEqual(paletteColor(0, 'mono'), [0, 0, 0]);
  assert.deepEqual(paletteColor(1, 'mono'), [255, 255, 255]);
});

test('seamless color exports retain identical opposite edges with relief and contours', () => {
  const result = computeField([layer()], { ...settings, resolution: 64, seamless: true, normalize: true });
  const n = result.width;
  for (const [shade, contours] of [[true, false], [false, true], [true, true]]) {
    const pixels = renderFieldPixels(result.values, n, n, { palette: 'thermal', contours, contourCount: 12, shade, grid: false, opacity: 0.83 });
    for (let i = 0; i < n; i++) {
      assert.deepEqual(pixels.slice(i * n * 4, i * n * 4 + 4), pixels.slice((i * n + n - 1) * 4, (i * n + n - 1) * 4 + 4), `Horizontal color seam at row ${i}; relief=${shade}, contours=${contours}`);
      assert.deepEqual(pixels.slice(i * 4, i * 4 + 4), pixels.slice(((n - 1) * n + i) * 4, ((n - 1) * n + i) * 4 + 4), `Vertical color seam at column ${i}; relief=${shade}, contours=${contours}`);
    }
  }
});

test('color derivatives detect periodic axes independently on rectangular fields', () => {
  const width = 17, height = 11;
  const values = Float32Array.from({ length: width * height }, (_, i) => 0.25 + 0.2 * Math.cos(2 * Math.PI * (i % width) / (width - 1)) + 0.3 * Math.floor(i / width) / (height - 1));
  for (let y = 0; y < height; y++) values[y * width + width - 1] = values[y * width];
  const pixels = renderFieldPixels(values, width, height, { palette: 'magma', contours: true, contourCount: 17, shade: true, grid: false, opacity: 1 });
  for (let y = 0; y < height; y++) {
    assert.deepEqual(pixels.slice(y * width * 4, y * width * 4 + 4), pixels.slice((y * width + width - 1) * 4, (y * width + width - 1) * 4 + 4));
  }
  assert.notEqual(values[0], values[(height - 1) * width]);
});

test('nonperiodic color fields retain clamped edge derivatives', () => {
  const values = new Float32Array([0, 0.25, 1, 0.5, 0.35, 0.2, 0.6, 0.15, 0.7]);
  const pixels = renderFieldPixels(values, 3, 3, { palette: 'thermal', contours: false, contourCount: 12, shade: true, grid: false, opacity: 1 });
  const nx = -0.25 * 3 * 0.24, ny = -0.5 * 3 * 0.24;
  const light = 0.85 + ((nx * -0.45 + ny * -0.55 + 0.7) / Math.sqrt(nx * nx + ny * ny + 1)) * 0.24;
  assert.deepEqual(pixels.slice(0, 3), new Uint8ClampedArray(paletteColor(0, 'thermal').map(channel => channel * light)));
});

test('unreasonable allocations fail explicitly', () => {
  assert.throws(() => computeField([], { ...settings, resolution: 8192 }), /resolution/);
});

function pointFixture(count: number, radius = 0.15): FieldLayer['points'] {
  return Array.from({ length: count }, (_, i) => ({ id: String(i), x: (i * 0.6180339887499) % 1, y: (i * 0.414213562373) % 1, strength: (i % 3 === 0 ? -0.25 : 1) / count, radius }));
}

test('dense Gaussian FFT retains every weighted source and matches direct evaluation', () => {
  const l = layer({ type: 'data', points: pointFixture(500) });
  l.params.radius = 0.3;
  const resolution = 64;
  for (const seamless of [false, true]) {
    const result = computeField([l], { ...settings, resolution, seamless });
    for (let y = 0; y < resolution; y += 3) {
      for (let x = 0; x < resolution; x += 3) {
        let exact = 0;
        for (const p of l.points) {
          let dx = Math.abs(x / (resolution - 1) - p.x), dy = Math.abs(y / (resolution - 1) - p.y);
          if (seamless) { dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy); }
          exact += Math.exp(-3 * (dx * dx + dy * dy) / (0.3 * 0.3)) * p.strength;
        }
        assert.ok(Math.abs(result.values[y * resolution + x] - exact) < 0.000003, `Gaussian error at ${x},${y}, tiled=${seamless}`);
      }
    }
    // Altering a source beyond the 500th position must still affect the field.
    const edited = { ...l, points: [...l.points, { id: 'extra', x: 0.5, y: 0.5, strength: 0.5, radius: 0.15 }] };
    const changed = computeField([edited], { ...settings, resolution, seamless });
    assert.ok(changed.values[32 * resolution + 32] - result.values[32 * resolution + 32] > 0.45);
  }
});

test('nearest tree agrees with exhaustive search, including periodic ties and varying radii', () => {
  const l = layer({ type: 'data', points: pointFixture(500).map((p, i) => ({ ...p, strength: 0.25 + i % 7 / 10, radius: 0.08 + i % 9 / 40 })) });
  l.params.distanceMode = 'nearest';
  l.params.falloff = 1.7;
  const resolution = 31;
  for (const seamless of [false, true]) {
    const result = computeField([l], { ...settings, resolution, seamless });
    for (let y = 0; y < resolution; y += 2) {
      for (let x = 0; x < resolution; x += 2) {
        let best = Infinity, expected = 0;
        for (const p of l.points) {
          let dx = Math.abs(x / (resolution - 1) - p.x), dy = Math.abs(y / (resolution - 1) - p.y);
          if (seamless) { dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy); }
          const distance = dx * dx + dy * dy;
          if (distance < best) {
            best = distance;
            expected = Math.pow(Math.max(0, 1 - Math.sqrt(distance) / (l.params.radius * p.radius / 0.15)), 1.7) * p.strength;
          }
        }
        assert.ok(Math.abs(result.values[y * resolution + x] - Math.max(0, Math.min(1, expected))) < 1e-6);
      }
    }
  }
});

test('compact source splats preserve edge wrapping and per-source radii', () => {
  const l = layer({ type: 'data', points: pointFixture(300).map((p, i) => ({ ...p, strength: 0.03, radius: 0.015 + i % 5 / 500 })) });
  l.params.distanceMode = 'linear';
  const result = computeField([l], { ...settings, resolution: 64, seamless: true });
  for (const index of [0, 12, 64 * 13 + 29, 64 * 63 + 63]) {
    const x = (index % 64) / 63, y = Math.floor(index / 64) / 63;
    let exact = 0;
    for (const p of l.points) {
      const dx = Math.min(Math.abs(x - p.x), 1 - Math.abs(x - p.x)), dy = Math.min(Math.abs(y - p.y), 1 - Math.abs(y - p.y));
      exact += Math.max(0, 1 - Math.hypot(dx, dy) / (l.params.radius * p.radius / 0.15)) ** 2 * p.strength;
    }
    assert.ok(Math.abs(result.values[index] - exact) < 1e-7);
  }
});

test('large noncompact jobs fail before evaluation instead of silently discarding points', () => {
  const l = layer({ type: 'data', points: pointFixture(5000) });
  l.params.distanceMode = 'inverse';
  assert.throws(() => computeField([l], { ...settings, resolution: 512 }), /direct evaluation budget.*no points were sampled or discarded/);
});

test('cached samples preserve reference results and reuse generators for output/blend edits', () => {
  const cache = new LayerCache();
  const original = layer();
  const a = computeField([original], settings, [], cache);
  assert.deepEqual(a.values, computeField([original], settings).values);
  const changed = { ...original, opacity: .4, params: { ...original.params, contrast: 1.2, invert: true } };
  const updated = { ...settings, gamma: 1.8, normalize: true };
  assert.deepEqual(computeField([changed], updated, [], cache).values, computeField([changed], updated).values);
  assert.equal(cache.hits, 1);
  assert.equal(cache.misses, 1);
  computeField([changed], { ...updated, seed: 999 }, [], cache);
  assert.equal(cache.misses, 2);
});

test('layer cache invalidates replaced source objects and bounds retained bytes', () => {
  const cache = new LayerCache(16384);
  const l = layer({ type: 'image' });
  l.params.sourceId = 'image';
  const a = { id: 'image', name: 'a', width: 1, height: 1, data: new Float32Array([.2]) };
  const b = { ...a, data: new Float32Array([.7]) };
  assert.notDeepEqual(computeField([l], settings, [a], cache).values, computeField([l], settings, [b], cache).values);
  assert.equal(cache.misses, 2);
  for (let i = 0; i < 10; i++) computeField([layer()], { ...settings, seed: i }, [], cache);
  assert.ok(cache.byteLength <= cache.budget);
  const misses = cache.misses;
  computeField([l], { ...settings, resolution: 64 }, [a], cache);
  assert.equal(cache.misses, misses + 1);
  assert.ok(cache.byteLength <= cache.budget);
});

test('ordered modifiers are non-destructive and reusable with generator cache', () => {
  const original = layer({ type: 'gradient' });
  original.params.angle = 0; original.params.offset = 0;
  const cache = new LayerCache();
  const baseline = computeField([original], settings, [], cache);
  const modified: FieldLayer = { ...original, modifiers: [{ kind: 'threshold', cutoff: .5, softness: 0 }, { kind: 'invert' }] };
  const result = computeField([modified], settings, [], cache);
  assert.equal(result.values[0], 1);
  assert.equal(result.values[31], 0);
  assert.equal(cache.hits, 1);
  assert.equal(baseline.values[0], 0);
  assert.equal(baseline.values[31], 1);
  assert.equal(compileModifiers([{ kind: 'terrace', steps: 4 }])(.62), .5);
  assert.equal(compileModifiers([{ kind: 'levels', low: .25, high: .75 }])(.5), .5);
  assert.equal(compileModifiers([{ kind: 'threshold', cutoff: .5, softness: .2 }])(.5), .5);
});

test('locked normalization and raw output preserve unmapped scalar values', () => {
  const source = { id: 'r', name: 'r', width: 2, height: 1, data: new Float32Array([-2, 4]) };
  const l = layer({ type: 'image' }); l.params.sourceId = 'r';
  const mapped = computeField([l], { ...settings, normalize: true, normalizationRange: { min: -4, max: 4 } }, [source]);
  assert.equal(mapped.values[0], .25);
  assert.equal(mapped.values[31], 1);
  assert.deepEqual(mapped.rawRange, { min: -2, max: 4 });
  const raw = computeField([l], { ...settings, normalize: true, invert: true, gamma: 2 }, [source], undefined, true);
  assert.equal(raw.values[0], -2);
  assert.equal(raw.values[31], 4);
  assert.equal(raw.stats.min, -2);
  assert.equal(raw.stats.max, 4);
  assert.equal(raw.stats.histogram.reduce((a, b) => a + b, 0), raw.values.length);
});
