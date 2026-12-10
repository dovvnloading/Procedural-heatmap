import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { importPoints, importRaster, validateSVG } from '../src/io/imports';
import { decodePNG16 } from '../src/io/png16';
import { contourCount, contourDistance, contourLevels } from '../src/engine/contours';
import { exportProject, hydrateProject, parseProject, serializeProject } from '../src/io/project';
import { crc32, exportContoursSVG, exportCSV, exportPNG16 } from '../src/io/export';
import { presetDocument } from '../src/presets';
import type { FieldResult } from '../src/types';

function field(width: number, height: number, samples: number[]): FieldResult {
  return { width, height, values: new Float32Array(samples), stats: { min: 0, max: 1, mean: .5, std: .1, active: .5, histogram: [] }, elapsed: 0 };
}

test('CSV handles headers, BOM, quoted fields, optional data, and normalized coordinates', () => {
  const points = importPoints('\ufeff"y","x","weight","radius"\r\n"0.3","0.2","0.7","0.1"\r\n0.8,0.9,1,0.2\r\n');
  assert.equal(points.length, 2);
  assert.equal(points[0].x, .2);
  assert.equal(points[0].y, .3);
  assert.equal(points[0].strength, .7);
  assert.equal(points[0].radius, .1);
});

test('World points retain aspect ratio when normalized to the field', () => {
  const points = importPoints('x,y\n100,200\n200,250');
  assert.deepEqual(points.map(p => [p.x, p.y]), [[0, .25], [1, .75]]);
  const single = importPoints('x,y\n40,-90')[0];
  assert.equal(single.x, .5); assert.equal(single.y, .5);
});

test('GeoJSON imports point feature properties and MultiPoints', () => {
  const points = importPoints(JSON.stringify({ type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [0.1, 0.2] }, properties: { weight: 0.8 } },
    { type: 'Feature', geometry: { type: 'MultiPoint', coordinates: [[0.3, 0.4], [0.6, 0.7]] }, properties: { radius: 0.2 } },
  ] }));
  assert.equal(points.length, 3); assert.equal(points[0].strength, .8); assert.equal(points[2].radius, .2);
});

test('Point parser rejects malformed, nonfinite, unsupported, and excessive input', () => {
  assert.throws(() => importPoints('x,y\n1,NaN'), /finite/);
  assert.throws(() => importPoints('x,y\n,2'), /finite/);
  assert.throws(() => importPoints('[{"x":null,"y":2}]'), /finite/);
  assert.throws(() => importPoints('name,value\na,2'), /headers/);
  assert.throws(() => importPoints('{"type":"Polygon","coordinates":[]}'), /Only GeoJSON/);
  assert.throws(() => importPoints('x,y\n"2,3'), /unclosed/);
  assert.throws(() => importPoints(JSON.stringify(Array.from({ length: 10001 }, () => [0, 0]))), /at most/);
  for (const x of [[], [0.25], {}, false]) {
    assert.throws(() => importPoints(JSON.stringify([{ x, y: 0.5 }])), /finite number/);
  }
});

test('SVG import only allows local references and raster data URLs', () => {
  assert.doesNotThrow(() => validateSVG('<svg><defs><linearGradient id="g"/></defs><path fill="url(#g)"/></svg>'));
  assert.throws(() => validateSVG('<svg><image href="https://example.com/a.png"/></svg>'), /self-contained/);
  assert.throws(() => validateSVG('<svg><style>@import "remote.css"</style></svg>'), /imported/);
  assert.throws(() => validateSVG('<svg onload="alert(1)"></svg>'), /handlers/);
  assert.throws(() => validateSVG('<svg><foreignObject/></svg>'), /scripts/);
});

test('Project round-trip preserves scalar sources, typed arrays, and settings', () => {
  const document = presetDocument('terrain');
  document.sources.push({ id: 'image', name: 'mask.png', width: 2, height: 1, data: new Float32Array([0.1, .9]), rgba: new Uint8ClampedArray([0, 1, 2, 255, 250, 251, 252, 255]) });
  const serialized = exportProject(serializeProject(document));
  const project = parseProject(serialized);
  const hydrated = hydrateProject(project);
  assert.equal(project.name, document.name);
  assert.deepEqual(project.settings, document.settings);
  assert.ok(hydrated.sources[0].data instanceof Float32Array);
  assert.deepEqual(hydrated.sources[0].data, document.sources[0].data);
  assert.deepEqual(hydrated.sources[0].rgba, document.sources[0].rgba);
});

test('Project reader validates sample lengths and references before opening', () => {
  const base = serializeProject(presetDocument('terrain'));
  assert.throws(() => parseProject(JSON.stringify({ ...base, version: 2 })), /version/);
  assert.throws(() => parseProject(JSON.stringify({ ...base, settings: { ...base.settings, resolution: 999999 } })), /Resolution/);
  assert.throws(() => parseProject(JSON.stringify({ ...base, sources: [{ id: 'bad', name: 'bad', width: 2, height: 2, data: [0] }] })), /sample count/);
  const missing = structuredClone(base); missing.layers[0].params.sourceId = 'missing';
  assert.throws(() => parseProject(JSON.stringify(missing)), /source.*missing/i);
  const duplicate = structuredClone(base);
  duplicate.layers[0].points = [
    { id: 'same', x: .2, y: .3, radius: .15, strength: 1 },
    { id: 'same', x: .6, y: .7, radius: .15, strength: 1 },
  ];
  assert.throws(() => parseProject(JSON.stringify(duplicate)), /Point IDs must be unique/);
});

test('Project reader rejects faceless and collapsed meshes', () => {
  const base = serializeProject(presetDocument('terrain'));
  const mesh = { name: 'invalid', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [] };
  assert.throws(() => parseProject(JSON.stringify({ ...base, mesh })), /complete triangle/);
  assert.throws(() => parseProject(JSON.stringify({ ...base, mesh: { ...mesh, positions: [0, 0, 0], indices: [0, 0, 0] } })), /three complete/);
  assert.throws(() => parseProject(JSON.stringify({ ...base, mesh: { ...mesh, positions: new Array(9).fill(0), indices: [0, 1, 2] } })), /same point/);
});

test('Project saving supports imported filenames and an unfinished layer rename', () => {
  const document = presetDocument('terrain');
  document.layers[0].name = '';
  document.layers[1].name = 'a'.repeat(240);
  const project = parseProject(exportProject(serializeProject(document)));
  assert.equal(project.layers[0].name, 'Untitled layer');
  assert.equal(project.layers[1].name, 'a'.repeat(240));
  assert.throws(() => importPoints('x,y,strength,radius\n0.2,0.3,1,0.00001'), /radius/);
});

test('Project projection survives round-trips and older version1 files receive a compatible default', () => {
  const document = presetDocument('terrain');
  const saved = serializeProject({ ...document, projection: 'xz' });
  const restored = parseProject(exportProject(saved));
  assert.equal(restored.projection, 'xz');
  assert.equal(hydrateProject(restored).projection, 'xz');
  delete saved.projection;
  assert.equal(parseProject(JSON.stringify(saved)).projection, 'xy');
  assert.throws(() => parseProject(JSON.stringify({ ...saved, projection: 'camera' })), /projection/);
  document.mesh = {
    name: 'triangle', positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: null, uvs: new Float32Array([0, 0, 1, 0, 0, 1]), vertexCount: 3, triangleCount: 1,
    bounds: { min: [0, 0, 0], max: [1, 1, 0] },
  };
  const legacyUV = serializeProject(document);
  delete legacyUV.projection;
  assert.equal(parseProject(JSON.stringify(legacyUV)).projection, 'uv');
});

test('Terrain height scale is retained in projects and defaults compatibly for older files', () => {
  const saved = serializeProject({ ...presetDocument('terrain'), heightScale: .73 });
  const restored = parseProject(exportProject(saved));
  assert.equal(restored.heightScale, .73);
  assert.equal(hydrateProject(restored).heightScale, .73);
  delete saved.heightScale;
  const legacy = parseProject(JSON.stringify(saved));
  assert.equal(legacy.heightScale, .32);
  assert.equal(hydrateProject(legacy).heightScale, .32);
  assert.throws(() => parseProject(JSON.stringify({ ...saved, heightScale: 1.01 })), /height scale/);
  assert.throws(() => parseProject(JSON.stringify({ ...saved, heightScale: -1 })), /height scale/);
  assert.equal(parseProject(JSON.stringify({ ...saved, heightScale: 0 })).heightScale, 0);
});

test('PNG16 contains exact big-endian grayscale samples and valid CRCs', async () => {
  const blob = await exportPNG16(field(3, 1, [0, .5, 1]));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual(Array.from(bytes.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer);
  const idat: Uint8Array[] = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = view.getUint32(offset, false);
    const kind = new TextDecoder().decode(bytes.slice(offset + 4, offset + 8));
    const data = bytes.slice(offset + 8, offset + 8 + length);
    assert.equal(view.getUint32(offset + 8 + length, false), crc32(bytes.slice(offset + 4, offset + 8 + length)));
    if (kind === 'IHDR') { assert.equal(data[8], 16); assert.equal(data[9], 0); }
    if (kind === 'IDAT') idat.push(data);
    offset += length + 12;
  }
  assert.deepEqual(Array.from(inflateSync(Buffer.concat(idat))), [0, 0, 0, 128, 0, 255, 255]);
});

test('CSV export preserves a row-major numeric grid without palette transforms', async () => {
  const data = field(2, 2, [0, .5, 1, .25]);
  assert.equal(await exportCSV(data).text(), '0,0.5\n1,0.25\n');
});

test('SVG contours intersect a linear ramp at the correct field coordinate', async () => {
  const svg = await exportContoursSVG(field(2, 2, [0, 1, 0, 1]), 1).text();
  assert.match(svg, /data-value="0.500000"/);
  assert.match(svg, /M0\.5,0L0\.5,1/);
  assert.match(svg, /viewBox="0 0 1 1"/);
});

test('SVG saddle topology follows the bilinear determinant when the arithmetic center disagrees', async () => {
  // Top-left and bottom-right are high. Their arithmetic mean is above .5,
  // but the bilinear saddle is below it: the two high islands stay separate.
  const svg = await exportContoursSVG(field(2, 2, [.9, .29, .29, .53]), 1).text();
  assert.match(svg, /M0,0\.656L0\.656,0M1,0\.875L0\.875,1/);
  // Invert the same samples: the isoline geometry must remain unchanged.
  const inverted = await exportContoursSVG(field(2, 2, [.1, .71, .71, .47]), 1).text();
  assert.match(inverted, /M0,0\.656L0\.656,0M1,0\.875L0\.875,1/);
});

test('16-bit grayscale exports import without an 8-bit canvas or sample loss', async () => {
  const samples = [0, 1, 257, 32768, 65534, 65535];
  const blob = await exportPNG16(field(3, 2, samples.map(n => n / 65535)));
  const imported = await importRaster(new File([blob], 'height.png', { type: 'image/png' }));
  assert.equal(imported.width, 3);
  assert.equal(imported.height, 2);
  assert.deepEqual(Array.from(imported.data, v => Math.round(v * 65535)), samples);
  const corrupt = new Uint8Array(await blob.arrayBuffer());
  corrupt[29] ^= 1;
  await assert.rejects(decodePNG16(corrupt), /checksum/);
  await assert.rejects(decodePNG16(new Uint8Array(await blob.slice(0, -4).arrayBuffer())), /Truncated/);
});

test('contour levels are interior, shared and bounded for legacy projects', () => {
  assert.deepEqual(contourLevels(3), [.25, .5, .75]);
  assert.equal(contourDistance(.5, 3), 0);
  assert.equal(contourDistance(0, 3), 1);
  assert.equal(contourDistance(1, 3), 1);
  assert.equal(contourCount(100), 64);
  const saved = serializeProject(presetDocument('terrain'));
  saved.appearance.contourCount = 100;
  assert.equal(parseProject(JSON.stringify(saved)).appearance.contourCount, 64);
});

test('modifier stacks and locked normalization ranges survive project round trips', () => {
  const doc = presetDocument('terrain');
  doc.layers[0].modifiers = [{ kind: 'levels', low: .2, high: .8 }, { kind: 'threshold', cutoff: .5, softness: .1 }, { kind: 'invert' }];
  doc.settings.normalizationRange = { min: -.5, max: 2 };
  const saved = serializeProject(doc);
  const restored = parseProject(exportProject(saved));
  assert.deepEqual(restored.layers[0].modifiers, doc.layers[0].modifiers);
  assert.deepEqual(restored.settings.normalizationRange, doc.settings.normalizationRange);
  saved.layers[0].modifiers = [{ kind: 'levels', low: .8, high: .2 }];
  assert.throws(() => parseProject(JSON.stringify(saved)), /white point/);
});
