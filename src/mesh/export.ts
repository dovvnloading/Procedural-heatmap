import type { FieldResult, MeshData, Projection } from '../types';
import * as THREE from 'three';
import { paletteColor } from '../engine/palettes';
import { sampleField } from '../engine/field';
import { geometryToMesh } from './import';
import { projectedUV } from './signals';

/** Export the same 4 × 4 heightfield domain and orientation used in the surface viewport. */
export function createHeightfieldMesh(field: FieldResult, heightScale: number, segments = 180): MeshData {
  const divisions = Number.isFinite(segments) ? Math.max(1, Math.min(256, Math.round(segments))) : 180;
  const geometry = new THREE.PlaneGeometry(4, 4, divisions, divisions);
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
  for (let i = 0; i < positions.count; i++) positions.setY(i, sampleField(field.values, field.width, field.height, uv.getX(i), 1 - uv.getY(i)) * heightScale * 1.35);
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  try { return geometryToMesh(geometry, 'Field terrain'); }
  finally { geometry.dispose(); }
}

export function sampleMeshField(mesh: MeshData, vertex: number, field: FieldResult, projection: Projection): number {
  const sample = (u: number, v: number) => {
    const x = Math.min(field.width - 1, Math.max(0, u * (field.width - 1)));
    const y = Math.min(field.height - 1, Math.max(0, v * (field.height - 1)));
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(field.width - 1, x0 + 1), y1 = Math.min(field.height - 1, y0 + 1);
    const tx = x - x0, ty = y - y0;
    return (field.values[y0 * field.width + x0] * (1 - tx) + field.values[y0 * field.width + x1] * tx) * (1 - ty)
      + (field.values[y1 * field.width + x0] * (1 - tx) + field.values[y1 * field.width + x1] * tx) * ty;
  };
  if (projection !== 'triplanar') { const uv = projectedUV(mesh, vertex, projection); return sample(uv[0], uv[1]); }
  const n = mesh.normals;
  const weights = n ? [Math.abs(n[vertex * 3]), Math.abs(n[vertex * 3 + 1]), Math.abs(n[vertex * 3 + 2])] : [0, 0, 1];
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const yz = projectedUV(mesh, vertex, 'yz'), xz = projectedUV(mesh, vertex, 'xz'), xy = projectedUV(mesh, vertex, 'xy');
  return (sample(...yz) * weights[0] + sample(...xz) * weights[1] + sample(...xy) * weights[2]) / sum;
}

/** Binary PLY preserves both RGB vertex colors and the normalized scalar field value. */
export function exportColoredMesh(mesh: MeshData, field: FieldResult, palette: string, projection: Projection, format: 'ply' | 'obj' = 'ply'): Blob {
  if (format === 'obj') {
    const lines = ['# Isofield vertex-colored OBJ', '# Vertex RGB values are a widely supported OBJ extension; use PLY for explicit scalar values.'];
    for (let i = 0; i < mesh.vertexCount; i++) {
      const c = paletteColor(sampleMeshField(mesh, i, field, projection), palette);
      lines.push(`v ${mesh.positions[i * 3]} ${mesh.positions[i * 3 + 1]} ${mesh.positions[i * 3 + 2]} ${(c[0] / 255).toFixed(6)} ${(c[1] / 255).toFixed(6)} ${(c[2] / 255).toFixed(6)}`);
    }
    if (mesh.uvs) for (let i = 0; i < mesh.vertexCount; i++) lines.push(`vt ${mesh.uvs[i * 2]} ${mesh.uvs[i * 2 + 1]}`);
    const count = mesh.indices?.length ?? mesh.vertexCount;
    for (let i = 0; i < count; i += 3) {
      const face = [0, 1, 2].map(j => (mesh.indices?.[i + j] ?? i + j) + 1);
      lines.push(`f ${face.map(n => mesh.uvs ? `${n}/${n}` : String(n)).join(' ')}`);
    }
    return new Blob([lines.join('\n') + '\n'], { type: 'text/plain' });
  }
  const triangleCount = (mesh.indices?.length ?? mesh.vertexCount) / 3;
  const header = new TextEncoder().encode(`ply\nformat binary_little_endian 1.0\ncomment Isofield scalar field and vertex colors\nelement vertex ${mesh.vertexCount}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nproperty float field\nelement face ${triangleCount}\nproperty list uchar uint vertex_indices\nend_header\n`);
  const buffer = new ArrayBuffer(mesh.vertexCount * 19 + triangleCount * 13);
  const view = new DataView(buffer); let offset = 0;
  for (let i = 0; i < mesh.vertexCount; i++) {
    for (let axis = 0; axis < 3; axis++) { view.setFloat32(offset, mesh.positions[i * 3 + axis], true); offset += 4; }
    const value = sampleMeshField(mesh, i, field, projection), c = paletteColor(value, palette);
    for (let channel = 0; channel < 3; channel++) view.setUint8(offset++, Math.round(c[channel]));
    view.setFloat32(offset, value, true); offset += 4;
  }
  for (let i = 0; i < triangleCount; i++) {
    view.setUint8(offset++, 3);
    for (let j = 0; j < 3; j++) { view.setUint32(offset, mesh.indices?.[i * 3 + j] ?? i * 3 + j, true); offset += 4; }
  }
  return new Blob([header, buffer], { type: 'application/octet-stream' });
}
