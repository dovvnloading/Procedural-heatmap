import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { MeshData } from '../types';
import { computeCurvature } from './signals';

const MAX_VERTICES = 1_500_000;
const MAX_INDICES = 9_000_000;
const MAX_FILE_BYTES = 120 * 1024 * 1024;

/** Validate geometry before it reaches either WebGL or the scalar-field engine. */
export function geometryToMesh(geometry: THREE.BufferGeometry, name: string): MeshData {
  const position = geometry.getAttribute('position');
  if (!position || position.count < 3) throw new Error('This file contains no triangle mesh.');
  if (position.itemSize !== 3) throw new Error('Mesh vertices must contain three coordinates.');
  if (position.count > MAX_VERTICES) throw new Error('This mesh exceeds 1.5 million vertices. Decimate it before importing.');
  const positions = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    positions[i * 3] = position.getX(i);
    positions[i * 3 + 1] = position.getY(i);
    positions[i * 3 + 2] = position.getZ(i);
  }
  for (const n of positions) if (!Number.isFinite(n)) throw new Error('The mesh contains invalid vertex coordinates.');
  for (const n of positions) if (Math.abs(n) > 1e12) throw new Error('Mesh coordinates exceed the supported range. Center and rescale the model before importing.');
  if (geometry.index) {
    if (geometry.index.count < 3) throw new Error('This file contains no triangle mesh.');
    for (let i = 0; i < geometry.index.count; i++) {
      const index = geometry.index.getX(i);
      if (!Number.isInteger(index) || index < 0 || index >= position.count) throw new Error('The mesh has a face referencing a missing vertex.');
    }
  }
  const indices = geometry.index ? new Uint32Array(geometry.index.array) : null;
  if (indices && indices.length > MAX_INDICES) throw new Error('This mesh exceeds 3 million triangles. Decimate it before importing.');
  if ((indices?.length ?? position.count) % 3 !== 0) throw new Error('The input must contain triangulated faces.');
  if (indices) for (const index of indices) if (index >= position.count) throw new Error('The mesh has a face referencing a missing vertex.');
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal');
  if (normal.count !== position.count || normal.itemSize !== 3) throw new Error('Mesh normals must match its vertices. Recalculate its normals before importing.');
  const normals = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);
    const length = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(length)) throw new Error('The mesh contains invalid vertex normals. Recalculate its normals before importing.');
    normals[i * 3] = length > 1e-12 ? nx / length : 0;
    normals[i * 3 + 1] = length > 1e-12 ? ny / length : 1;
    normals[i * 3 + 2] = length > 1e-12 ? nz / length : 0;
  }
  const uv = geometry.getAttribute('uv');
  let uvs: Float32Array | undefined;
  if (uv && uv.count === position.count) {
    uvs = new Float32Array(uv.count * 2);
    for (let i = 0; i < uv.count; i++) { uvs[i * 2] = uv.getX(i); uvs[i * 2 + 1] = uv.getY(i); }
    if (uvs.some(v => !Number.isFinite(v) || Math.abs(v) > 1e6)) uvs = undefined;
  }
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  if (box.max.distanceTo(box.min) < 1e-10) throw new Error('All vertices occupy the same point.');
  const mesh: MeshData = {
    name, positions, normals, indices, uvs,
    vertexCount: position.count, triangleCount: (indices?.length ?? position.count) / 3,
    bounds: { min: box.min.toArray(), max: box.max.toArray() },
  };
  mesh.curvature = computeCurvature(mesh);
  return mesh;
}

function flattenScene(scene: THREE.Object3D, name: string): MeshData {
  scene.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  let total = 0;
  scene.traverse(object => {
    if (!(object as THREE.Mesh).isMesh) return;
    const mesh = object as THREE.Mesh;
    const instances = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
    for (let instance = 0; instance < instances; instance++) {
      const geometry = mesh.geometry.clone();
      total += geometry.getAttribute('position')?.count ?? 0;
      if (total > MAX_VERTICES) { geometry.dispose(); throw new Error('This scene exceeds 1.5 million vertices. Decimate it before importing.'); }
      const matrix = mesh.matrixWorld.clone();
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
        const local = new THREE.Matrix4();
        (mesh as THREE.InstancedMesh).getMatrixAt(instance, local);
        matrix.multiply(local);
      }
      geometry.applyMatrix4(matrix);
      // Reflections reverse orientation. Flattening removes the scene matrix,
      // so retain its front-face orientation in the stored triangle winding.
      if (matrix.determinant() < 0) {
        const vertexCount = geometry.getAttribute('position')?.count ?? 0;
        const indexCount = geometry.index?.count ?? vertexCount;
        const reversed = new Uint32Array(indexCount);
        for (let i = 0; i < indexCount; i += 3) {
          reversed[i] = geometry.index?.getX(i) ?? i;
          reversed[i + 1] = geometry.index?.getX(i + 2) ?? i + 2;
          reversed[i + 2] = geometry.index?.getX(i + 1) ?? i + 1;
        }
        geometry.setIndex(new THREE.BufferAttribute(reversed, 1));
      }
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
      parts.push(geometry);
    }
  });
  if (!parts.length) throw new Error('This file contains no mesh geometry.');
  const count = parts.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const hasUvs = parts.every(g => g.getAttribute('uv')?.count === g.getAttribute('position').count);
  const uvs = hasUvs ? new Float32Array(count * 2) : undefined;
  const indexCount = parts.reduce((n, g) => n + (g.index?.count ?? g.getAttribute('position').count), 0);
  if (indexCount > MAX_INDICES) {
    for (const geometry of parts) geometry.dispose();
    throw new Error('This scene exceeds 3 million triangles. Decimate it before importing.');
  }
  const indices = new Uint32Array(indexCount);
  let vertexOffset = 0, indexOffset = 0;
  for (const geometry of parts) {
    const p = geometry.getAttribute('position'), n = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      positions.set([p.getX(i), p.getY(i), p.getZ(i)], (vertexOffset + i) * 3);
      normals.set([n.getX(i), n.getY(i), n.getZ(i)], (vertexOffset + i) * 3);
      if (uvs && uv) uvs.set([uv.getX(i), uv.getY(i)], (vertexOffset + i) * 2);
    }
    const nIndices = geometry.index?.count ?? p.count;
    for (let i = 0; i < nIndices; i++) indices[indexOffset++] = vertexOffset + (geometry.index?.getX(i) ?? i);
    vertexOffset += p.count;
    geometry.dispose();
  }
  const combined = new THREE.BufferGeometry();
  combined.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  combined.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) combined.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  combined.setIndex(new THREE.BufferAttribute(indices, 1));
  const result = geometryToMesh(combined, name);
  combined.dispose();
  return result;
}

function disposeScene(scene: THREE.Object3D) {
  scene.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) {
        if (typeof value.source?.data?.close === 'function') value.source.data.close();
        value.dispose();
      }
      material.dispose();
    }
  });
}

/** Reject dependencies before GLTFLoader can make a network request. */
export function validateEmbeddedGltf(json: unknown): void {
  if (!json || typeof json !== 'object') throw new Error('The glTF document is invalid.');
  const root = json as Record<string, unknown>;
  const required = Array.isArray(root.extensionsRequired) ? root.extensionsRequired : [];
  if (required.some(e => ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression'].includes(String(e))))
    throw new Error('Compressed glTF geometry is not supported. Export an uncompressed GLB or OBJ.');
  const inspect = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'uri' && typeof child === 'string' && !child.startsWith('data:'))
        throw new Error('This glTF references external files. Export a self-contained GLB or embedded glTF.');
      if (child && typeof child === 'object') inspect(child);
    }
  };
  inspect(root);

  // Sparse and bufferless accessors allocate from declared counts, independently of file size.
  const accessorList = Array.isArray(root.accessors) ? root.accessors as Record<string, unknown>[] : [];
  const itemSizes: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
  const componentSizes: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  let decodedBytes = 0;
  for (const accessor of accessorList) {
    const count = accessor?.count, size = itemSizes[String(accessor?.type)], bytes = componentSizes[Number(accessor?.componentType)];
    if (!Number.isSafeInteger(count) || Number(count) < 0 || Number(count) > MAX_INDICES || !size || !bytes)
      throw new Error('The glTF has invalid or oversized geometry accessors. Export a smaller, uncompressed mesh.');
    decodedBytes += Number(count) * size * bytes;
    if (decodedBytes > 256 * 1024 * 1024) throw new Error('The decoded glTF data exceeds 256 MB. Simplify the asset before importing.');
  }
  const meshes = Array.isArray(root.meshes) ? root.meshes as Record<string, unknown>[] : [];
  for (const mesh of meshes) for (const primitive of Array.isArray(mesh.primitives) ? mesh.primitives : []) {
    const positionIndex = primitive.attributes?.POSITION;
    if (positionIndex !== undefined && Number(accessorList[positionIndex]?.count) > MAX_VERTICES)
      throw new Error('This mesh exceeds 1.5 million vertices. Decimate it before importing.');
  }

  // A cyclic node dependency never resolves inside GLTFLoader. Reject cycles before parsing.
  const nodes = Array.isArray(root.nodes) ? root.nodes as Record<string, unknown>[] : [];
  const colors = new Uint8Array(nodes.length);
  for (let start = 0; start < nodes.length; start++) {
    if (colors[start]) continue;
    const stack: { node: number; cursor: number }[] = [{ node: start, cursor: 0 }];
    colors[start] = 1;
    while (stack.length) {
      const frame = stack[stack.length - 1], children = nodes[frame.node]?.children;
      if (!Array.isArray(children) || frame.cursor >= children.length) { colors[frame.node] = 2; stack.pop(); continue; }
      const child = children[frame.cursor++];
      if (!Number.isSafeInteger(child) || child < 0 || child >= nodes.length) throw new Error('The glTF scene references a missing node.');
      if (colors[child] === 1) throw new Error('The glTF scene contains a cyclic node graph. Re-export it with a valid hierarchy.');
      if (colors[child] === 0) { colors[child] = 1; stack.push({ node: child, cursor: 0 }); }
    }
  }
}

function glbDocument(buffer: ArrayBuffer): unknown {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2)
    throw new Error('This is not a valid glTF 2.0 binary file.');
  const length = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a || length + 20 > buffer.byteLength) throw new Error('The GLB document is truncated.');
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length)).replace(/\0+$/, ''));
}

export async function importMesh(file: File): Promise<MeshData> {
  if (file.size > MAX_FILE_BYTES) throw new Error('Mesh files must be smaller than 120 MB.');
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'obj') {
    const scene = new OBJLoader().parse(await file.text());
    try { return flattenScene(scene, file.name); } finally { disposeScene(scene); }
  }
  if (extension === 'stl' || extension === 'ply') {
    const buffer = await file.arrayBuffer();
    if (extension === 'stl') {
      if (buffer.byteLength < 84) throw new Error('This STL file is truncated or contains no triangle geometry.');
      const faces = new DataView(buffer).getUint32(80, true), expected = 84 + faces * 50;
      const start = new TextDecoder().decode(buffer.slice(0, 9));
      if (expected === buffer.byteLength || !start.includes('solid')) {
        if (expected > buffer.byteLength) throw new Error('The binary STL is truncated: its triangle count exceeds the file data.');
        if (faces * 3 > MAX_VERTICES) throw new Error('This STL exceeds 1.5 million vertices. Decimate it before importing.');
      }
    }
    if (extension === 'ply') {
      const header = new TextDecoder().decode(buffer.slice(0, Math.min(65536, buffer.byteLength))).split('end_header')[0];
      if (!/element\s+face\s+[1-9]\d*/.test(header)) throw new Error('This PLY contains points but no faces. Import point coordinates as CSV instead.');
      const vertices = Number(header.match(/element\s+vertex\s+(\d+)/)?.[1]), faces = Number(header.match(/element\s+face\s+(\d+)/)?.[1]);
      if (!Number.isSafeInteger(vertices) || vertices < 3 || vertices > MAX_VERTICES || !Number.isSafeInteger(faces) || faces > MAX_INDICES / 3)
        throw new Error('This PLY exceeds the supported vertex or triangle limit. Decimate it before importing.');
    }
    const geometry = extension === 'stl' ? new STLLoader().parse(buffer) : new PLYLoader().parse(buffer);
    try { return geometryToMesh(geometry, file.name); } finally { geometry.dispose(); }
  }
  if (extension === 'glb' || extension === 'gltf') {
    const input = extension === 'glb' ? await file.arrayBuffer() : await file.text();
    const document = typeof input === 'string' ? JSON.parse(input) : glbDocument(input);
    validateEmbeddedGltf(document);
    const manager = new THREE.LoadingManager();
    manager.setURLModifier(url => {
      if (!url.startsWith('data:') && !url.startsWith('blob:')) throw new Error('External asset requests are disabled. Use an embedded glTF or GLB.');
      return url;
    });
    const loader = new GLTFLoader(manager);
    // Original materials are unused; avoid decoding embedded textures just to discard them.
    loader.register(() => ({ name: 'ISOFIELD_geometry_material', loadMaterial: () => Promise.resolve(new THREE.MeshBasicMaterial()) }));
    const gltf = await loader.parseAsync(input, '');
    if (!gltf.scene) throw new Error('This glTF contains no scene. Export the mesh with its scene hierarchy.');
    try { return flattenScene(gltf.scene, file.name); } finally { for (const scene of gltf.scenes) disposeScene(scene); }
  }
  throw new Error('Choose an OBJ, STL, PLY, GLB, or embedded glTF file.');
}

export function createDemoMesh(kind: 'sphere' | 'torus' | 'terrain' | 'vehicle'): MeshData {
  let geometry: THREE.BufferGeometry;
  if (kind === 'sphere') geometry = new THREE.SphereGeometry(1.6, 112, 72);
  else if (kind === 'torus') geometry = new THREE.TorusKnotGeometry(1.05, 0.36, 240, 48, 2, 3);
  else if (kind === 'terrain') {
    geometry = new THREE.PlaneGeometry(4, 4, 128, 128);
    geometry.rotateX(-Math.PI / 2);
    const p = geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      p.setY(i, 0.34 * Math.sin(x * 2 + z) * Math.cos(z * 2) + 0.13 * Math.cos(x * 5 - z * 3));
    }
    geometry.computeVertexNormals();
  } else {
    // A deliberately unbranded, smoothly sampled concept shell with an explicit UV atlas.
    const longitudinal = 120, radial = 72;
    const positions = new Float32Array((longitudinal + 1) * (radial + 1) * 3);
    const uvs = new Float32Array((longitudinal + 1) * (radial + 1) * 2);
    const indices: number[] = [];
    for (let i = 0; i <= longitudinal; i++) {
      const u = i / longitudinal, x = (u - 0.5) * 4.8;
      const endTaper = Math.pow(Math.max(0.001, Math.sin(Math.PI * u)), 0.24);
      const roof = 0.62 * Math.exp(-Math.pow((u - 0.48) / 0.25, 4));
      for (let j = 0; j <= radial; j++) {
        const v = j / radial, a = v * Math.PI * 2;
        const cos = Math.cos(a), sin = Math.sin(a);
        const index = i * (radial + 1) + j;
        const y = (cos >= 0 ? 0.36 + roof * Math.pow(cos, 2) : 0.28) * cos * endTaper;
        positions.set([x, y, sin * 0.95 * endTaper], index * 3);
        uvs.set([u, v], index * 2);
        if (i < longitudinal && j < radial) {
          const a = index, b = index + radial + 1;
          indices.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
    }
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices); geometry.computeVertexNormals();
  }
  const names = { sphere: 'Sphere', torus: 'Torus knot', terrain: 'Terrain patch', vehicle: 'Concept shell' };
  const result = geometryToMesh(geometry, names[kind]);
  geometry.dispose();
  return result;
}
