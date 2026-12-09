import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDemoMesh, geometryToMesh, importMesh, validateEmbeddedGltf } from '../src/mesh/import';
import { bakeMesh, projectedUV } from '../src/mesh/signals';
import { createHeightfieldMesh, exportColoredMesh, sampleMeshField } from '../src/mesh/export';
import type { FieldResult } from '../src/types';

const field: FieldResult = {
  values: new Float32Array([0, 0.25, 0.75, 1]), width: 2, height: 2,
  stats: { min: 0, max: 1, mean: 0.5, std: 0.4, active: 0.5, histogram: [] }, elapsed: 0,
};

test('OBJ imports triangles, UVs, and vertex normals from local text', async () => {
  const text = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 1/1 2/2 3/3\nf 1/1 3/3 4/4\n';
  const mesh = await importMesh(new File([text], 'square.obj'));
  assert.equal(mesh.triangleCount, 2);
  assert.ok(mesh.uvs);
  assert.ok(mesh.normals);
  assert.deepEqual(mesh.bounds, { min: [0, 0, 0], max: [1, 1, 0] });
  assert.ok(mesh.curvature?.every(v => Math.abs(v) < 1e-6));
});

test('ASCII and binary STL are parsed as local triangle geometry', async () => {
  const ascii = 'solid triangle\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid triangle';
  const mesh = await importMesh(new File([ascii], 'triangle.stl'));
  assert.equal(mesh.triangleCount, 1);
  assert.equal(mesh.uvs, undefined);
  const binary = new ArrayBuffer(134), view = new DataView(binary);
  view.setUint32(80, 1, true);
  view.setFloat32(92, 1, true);
  view.setFloat32(108, 1, true);
  view.setFloat32(124, 1, true);
  const binaryMesh = await importMesh(new File([binary], 'triangle-binary.stl'));
  assert.equal(binaryMesh.triangleCount, 1);
  assert.deepEqual(binaryMesh.bounds, mesh.bounds);
});

test('embedded glTF policy blocks network references and unsupported compression', () => {
  assert.doesNotThrow(() => validateEmbeddedGltf({ asset: { version: '2.0' }, buffers: [{ uri: 'data:application/octet-stream;base64,AAAA' }] }));
  for (const uri of ['mesh.bin', 'https://example.com/mesh.bin', '//example.com/mesh.bin', 'file:///private/mesh.bin'])
    assert.throws(() => validateEmbeddedGltf({ buffers: [{ uri }] }), /external files/);
  assert.throws(() => validateEmbeddedGltf({ extensionsRequired: ['KHR_draco_mesh_compression'] }), /uncompressed/);
});

test('glTF preflight rejects oversized accessors and cyclic node dependencies', () => {
  assert.throws(() => validateEmbeddedGltf({ accessors: [{ type: 'VEC3', componentType: 5126, count: 4_294_967_295 }] }), /oversized/);
  assert.throws(() => validateEmbeddedGltf({ accessors: [{ type: 'MAT4', componentType: 5126, count: 9_000_000 }] }), /256 MB/);
  assert.throws(() => validateEmbeddedGltf({
    accessors: [{ type: 'VEC3', componentType: 5126, count: 1_500_001 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  }), /1.5 million vertices/);
  assert.throws(() => validateEmbeddedGltf({ nodes: [{ children: [0] }] }), /cyclic/);
  assert.throws(() => validateEmbeddedGltf({ nodes: [{ children: [1] }, { children: [0] }] }), /cyclic/);
  assert.throws(() => validateEmbeddedGltf({ nodes: [{ children: [1] }] }), /missing node/);
  assert.doesNotThrow(() => validateEmbeddedGltf({ nodes: [{ children: [1] }, {}] }));
});

test('GLB imports local binary data and applies scene transforms', async () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const document = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, translation: [2, 3, 4] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }], images: [{ uri: 'data:image/png;base64,unused-texture-does-not-need-decoding' }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }], buffers: [{ byteLength: positions.byteLength }],
  };
  const json = new TextEncoder().encode(JSON.stringify(document));
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const buffer = new ArrayBuffer(12 + 8 + jsonLength + 8 + positions.byteLength), view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, buffer.byteLength, true);
  view.setUint32(12, jsonLength, true); view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buffer, 20, jsonLength).fill(32); new Uint8Array(buffer, 20, json.length).set(json);
  view.setUint32(20 + jsonLength, positions.byteLength, true); view.setUint32(24 + jsonLength, 0x004e4942, true);
  new Uint8Array(buffer, 28 + jsonLength).set(new Uint8Array(positions.buffer));
  const mesh = await importMesh(new File([buffer], 'translated.glb'));
  assert.equal(mesh.triangleCount, 1);
  assert.deepEqual(mesh.bounds, { min: [2, 3, 4], max: [3, 4, 4] });
});

test('mirrored GLB instances preserve outward winding when scene transforms are flattened', async () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const document = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, scale: [-1, 1, 1] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }], buffers: [{ byteLength: positions.byteLength }],
  };
  const json = new TextEncoder().encode(JSON.stringify(document));
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const buffer = new ArrayBuffer(28 + jsonLength + positions.byteLength), view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, buffer.byteLength, true);
  view.setUint32(12, jsonLength, true); view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buffer, 20, jsonLength).fill(32); new Uint8Array(buffer, 20, json.length).set(json);
  view.setUint32(20 + jsonLength, positions.byteLength, true); view.setUint32(24 + jsonLength, 0x004e4942, true);
  new Uint8Array(buffer, 28 + jsonLength).set(new Uint8Array(positions.buffer));
  const mesh = await importMesh(new File([buffer], 'mirrored.glb'));
  assert.deepEqual(mesh.bounds, { min: [-1, 0, 0], max: [0, 1, 0] });
  const [a, b, c] = Array.from(mesh.indices!);
  const normalZ = (mesh.positions[b * 3] - mesh.positions[a * 3]) * (mesh.positions[c * 3 + 1] - mesh.positions[a * 3 + 1])
    - (mesh.positions[b * 3 + 1] - mesh.positions[a * 3 + 1]) * (mesh.positions[c * 3] - mesh.positions[a * 3]);
  assert.ok(normalZ > 0, 'Mirroring must preserve the front face after flattening.');
  assert.ok(mesh.normals![2] > .99, 'Stored normals must agree with the triangle winding.');
});

test('UV bake and field sampling agree with image top-down coordinates', () => {
  const geometry = new THREE.PlaneGeometry(1, 1, 1, 1);
  const mesh = geometryToMesh(geometry, 'plane');
  const baked = bakeMesh(mesh, 'height', 32, 'uv');
  assert.ok(baked.data[0] > 0.99, 'The upper edge has maximum height.');
  assert.ok(baked.data[baked.data.length - 1] < 0.01, 'The lower edge has minimum height.');
  assert.deepEqual(projectedUV(mesh, 0, 'uv'), [0, 0]);
  assert.equal(sampleMeshField(mesh, 0, field, 'uv'), 0);
  assert.equal(sampleMeshField(mesh, 3, field, 'uv'), 1);
  assert.throws(() => bakeMesh(mesh, 'curvature', 32, 'triplanar'), /two-dimensional/);
  geometry.dispose();
});

test('curvature detects shared edges even across split STL-style vertices', () => {
  const plane = geometryToMesh(new THREE.PlaneGeometry(2, 2, 4, 4), 'flat');
  const box = geometryToMesh(new THREE.BoxGeometry(2, 2, 2, 3, 3, 3).toNonIndexed(), 'box');
  assert.ok(plane.curvature!.every(v => v < 1e-6));
  assert.ok(box.curvature!.some(v => v > 0.8));
  assert.ok(box.curvature!.some(v => v < 0.1));
});

test('slope baking reconstructs missing normals from saved geometry', () => {
  const mesh = geometryToMesh(new THREE.PlaneGeometry(2, 2), 'vertical plane');
  const original = bakeMesh(mesh, 'slope', 32, 'uv');
  const reconstructed = bakeMesh({ ...mesh, normals: undefined }, 'slope', 32, 'uv');
  assert.deepEqual(reconstructed.data, original.data);
  assert.ok(reconstructed.data[512] > 0.99);
});

test('colored PLY exports round-trip triangle topology and color attributes', async () => {
  const mesh = geometryToMesh(new THREE.PlaneGeometry(1, 1, 2, 2), 'plane');
  const blob = exportColoredMesh(mesh, field, 'thermal', 'uv', 'ply');
  const header = await blob.slice(0, 500).text();
  assert.match(header, /property float field/);
  const imported = await importMesh(new File([blob], 'colored.ply'));
  assert.equal(imported.vertexCount, mesh.vertexCount);
  assert.equal(imported.triangleCount, mesh.triangleCount);
  assert.deepEqual(imported.bounds, mesh.bounds);
  const obj = await exportColoredMesh(mesh, field, 'thermal', 'uv', 'obj').text();
  assert.match(obj, /Vertex RGB/);
  assert.equal(obj.split('\n').filter(line => line.startsWith('f ')).length, mesh.triangleCount);
});

test('heightfield mesh export matches viewport coordinates, heights, winding, and samples', () => {
  const mesh = createHeightfieldMesh(field, 0.5, 1);
  assert.equal(mesh.vertexCount, 4);
  assert.equal(mesh.triangleCount, 2);
  assert.ok(mesh.indices);
  assert.deepEqual(Array.from(mesh.indices), [0, 2, 1, 2, 3, 1]);
  assert.deepEqual(projectedUV(mesh, 0, 'uv'), [0, 0]);
  assert.equal(mesh.positions[0], -2);
  assert.equal(mesh.positions[2], -2);
  for (let i = 0; i < mesh.vertexCount; i++) {
    assert.ok(Math.abs(mesh.positions[i * 3 + 1] - field.values[i] * 0.5 * 1.35) < 1e-6);
    assert.equal(sampleMeshField(mesh, i, field, 'uv'), field.values[i]);
    assert.ok(mesh.normals![i * 3 + 1] > 0, 'Terrain faces point upward.');
  }
  assert.equal(mesh.bounds.min[0], -2);
  assert.equal(mesh.bounds.max[0], 2);
});

test('demo meshes provide valid, bounded, UV-mapped geometry', () => {
  for (const kind of ['sphere', 'torus', 'terrain', 'vehicle'] as const) {
    const mesh = createDemoMesh(kind);
    assert.ok(mesh.vertexCount > 100);
    assert.ok(mesh.triangleCount > 100);
    assert.equal(mesh.uvs!.length, mesh.vertexCount * 2);
    assert.ok(mesh.curvature!.every(Number.isFinite));
  }
});

test('invalid geometry and faceless PLY fail with actionable messages', async () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, NaN, 0, 0, 0, 1, 0]), 3));
  assert.throws(() => geometryToMesh(geometry, 'bad'), /invalid vertex/);
  await assert.rejects(() => importMesh(new File(['ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 0 0\n0 1 0\n'], 'cloud.ply')), /no faces/);
  const truncatedSTL = new ArrayBuffer(84);
  new DataView(truncatedSTL).setUint32(80, 4_294_967_295, true);
  await assert.rejects(() => importMesh(new File([truncatedSTL], 'truncated.stl')), /truncated/);
  await assert.rejects(() => importMesh(new File(['ply\nformat ascii 1.0\nelement vertex 999999999\nproperty float x\nelement face 1\nproperty list uchar uint vertex_indices\nend_header\n'], 'oversized.ply')), /limit/);
});

test('geometry validation rejects fractional indices and incomplete normal attributes', () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geometry.setIndex(new THREE.Float32BufferAttribute([0, 1, 1.5], 1));
  assert.throws(() => geometryToMesh(geometry, 'fractional'), /missing vertex/);
  geometry.setIndex([0, 1, 2]);
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1], 3));
  assert.throws(() => geometryToMesh(geometry, 'missing normals'), /normals must match/);
  geometry.dispose();
});
