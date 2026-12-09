import type { MeshData, Projection, RasterSource } from '../types';

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

function meshNormals(mesh: MeshData): Float32Array {
  if (mesh.normals) return mesh.normals;
  const normals = new Float32Array(mesh.positions.length);
  const p = mesh.positions, count = mesh.indices?.length ?? mesh.vertexCount;
  for (let i = 0; i < count; i += 3) {
    const a = mesh.indices?.[i] ?? i, b = mesh.indices?.[i + 1] ?? i + 1, c = mesh.indices?.[i + 2] ?? i + 2;
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) { normals[v * 3] += nx; normals[v * 3 + 1] += ny; normals[v * 3 + 2] += nz; }
  }
  for (let i = 0; i < mesh.vertexCount; i++) {
    const length = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]) || 1;
    normals[i * 3] /= length; normals[i * 3 + 1] /= length; normals[i * 3 + 2] /= length;
  }
  return normals;
}

/** Position-welded face-normal variation; a normalized curvature proxy, not stress. */
export function computeCurvature(mesh: MeshData): Float32Array {
  const { positions, indices, vertexCount, bounds } = mesh;
  const scale = Math.max(...bounds.max.map((v, i) => v - bounds.min[i]), 1e-9);
  const quantize = 1e6 / scale;
  const welded = new Map<string, number>();
  const groups = new Uint32Array(vertexCount);
  let groupCount = 0;
  for (let i = 0; i < vertexCount; i++) {
    const key = `${Math.round(positions[i * 3] * quantize)},${Math.round(positions[i * 3 + 1] * quantize)},${Math.round(positions[i * 3 + 2] * quantize)}`;
    let id = welded.get(key);
    if (id === undefined) { id = groupCount++; welded.set(key, id); }
    groups[i] = id;
  }
  const sums = new Float64Array(groupCount * 3), areas = new Float64Array(groupCount);
  const triangles = (indices?.length ?? vertexCount) / 3;
  const faceNormals = new Float32Array(triangles * 3), faceAreas = new Float32Array(triangles);
  for (let face = 0; face < triangles; face++) {
    const a = indices?.[face * 3] ?? face * 3, b = indices?.[face * 3 + 1] ?? face * 3 + 1, c = indices?.[face * 3 + 2] ?? face * 3 + 2;
    const ux = positions[b * 3] - positions[a * 3], uy = positions[b * 3 + 1] - positions[a * 3 + 1], uz = positions[b * 3 + 2] - positions[a * 3 + 2];
    const vx = positions[c * 3] - positions[a * 3], vy = positions[c * 3 + 1] - positions[a * 3 + 1], vz = positions[c * 3 + 2] - positions[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const area = Math.hypot(nx, ny, nz);
    if (area < 1e-20) continue;
    faceNormals.set([nx / area, ny / area, nz / area], face * 3);
    faceAreas[face] = area;
    for (const vertex of [a, b, c]) {
      const g = groups[vertex];
      sums[g * 3] += nx; sums[g * 3 + 1] += ny; sums[g * 3 + 2] += nz; areas[g] += area;
    }
  }
  for (let g = 0; g < groupCount; g++) {
    const length = Math.hypot(sums[g * 3], sums[g * 3 + 1], sums[g * 3 + 2]) || 1;
    sums[g * 3] /= length; sums[g * 3 + 1] /= length; sums[g * 3 + 2] /= length;
  }
  const variation = new Float64Array(groupCount);
  for (let face = 0; face < triangles; face++) {
    for (let corner = 0; corner < 3; corner++) {
      const vertex = indices?.[face * 3 + corner] ?? face * 3 + corner, g = groups[vertex];
      const dot = sums[g * 3] * faceNormals[face * 3] + sums[g * 3 + 1] * faceNormals[face * 3 + 1] + sums[g * 3 + 2] * faceNormals[face * 3 + 2];
      variation[g] += (1 - Math.min(1, Math.max(-1, dot))) * faceAreas[face];
    }
  }
  let max = 0;
  for (let g = 0; g < groupCount; g++) {
    variation[g] = Math.sqrt(Math.max(0, variation[g] / (areas[g] || 1)));
    max = Math.max(max, variation[g]);
  }
  const result = new Float32Array(vertexCount);
  if (max > 1e-7) for (let i = 0; i < vertexCount; i++) result[i] = variation[groups[i]] / max;
  return result;
}

/** Coordinates use canvas orientation: y=0 is the top row. */
export function projectedUV(mesh: MeshData, vertex: number, projection: Projection): [number, number] {
  if (projection === 'uv' && mesh.uvs) return [clamp01(mesh.uvs[vertex * 2]), 1 - clamp01(mesh.uvs[vertex * 2 + 1])];
  const axis = projection === 'xz' ? [0, 2] : projection === 'yz' ? [2, 1] : [0, 1];
  const normalized = (a: number) => (mesh.positions[vertex * 3 + a] - mesh.bounds.min[a]) / (mesh.bounds.max[a] - mesh.bounds.min[a] || 1);
  return [normalized(axis[0]), 1 - normalized(axis[1])];
}

export function bakeMesh(mesh: MeshData, mode: 'curvature' | 'height' | 'slope', resolution: number, projection: Projection): RasterSource {
  const size = Math.min(2048, Math.max(32, Math.round(resolution)));
  if (projection === 'triplanar') throw new Error('Choose UV, XY, XZ, or YZ to bake a two-dimensional geometry map.');
  const values = new Float32Array(mesh.vertexCount);
  const curvature = mode === 'curvature' ? mesh.curvature ?? computeCurvature(mesh) : undefined;
  const normals = mode === 'slope' ? meshNormals(mesh) : undefined;
  const yRange = mesh.bounds.max[1] - mesh.bounds.min[1] || 1;
  for (let i = 0; i < values.length; i++) {
    values[i] = mode === 'curvature' ? curvature![i] : mode === 'height'
      ? (mesh.positions[i * 3 + 1] - mesh.bounds.min[1]) / yRange
      : 1 - Math.abs(normals![i * 3 + 1]);
  }
  const data = new Float32Array(size * size), depth = new Float32Array(size * size).fill(-Infinity);
  const coverage = new Uint8Array(size * size);
  const projected = new Float32Array(mesh.vertexCount * 2);
  for (let i = 0; i < mesh.vertexCount; i++) {
    const uv = projectedUV(mesh, i, projection); projected[i * 2] = uv[0] * (size - 1); projected[i * 2 + 1] = uv[1] * (size - 1);
  }
  // A depth buffer gives planar projections a stable frontmost surface instead of order-dependent overlaps.
  const depthAxis = projection === 'xz' ? 1 : projection === 'yz' ? 0 : 2;
  const count = mesh.indices?.length ?? mesh.vertexCount;
  let rasterWork = 0;
  for (let face = 0; face < count; face += 3) {
    const a = mesh.indices?.[face] ?? face, b = mesh.indices?.[face + 1] ?? face + 1, c = mesh.indices?.[face + 2] ?? face + 2;
    const ax = projected[a * 2], ay = projected[a * 2 + 1], bx = projected[b * 2], by = projected[b * 2 + 1], cx = projected[c * 2], cy = projected[c * 2 + 1];
    const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(denom) < 1e-10) continue;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy)));
    rasterWork += Math.max(0, maxX - minX + 1) * Math.max(0, maxY - minY + 1);
    if (rasterWork > 64_000_000) throw new Error('This projection has too much overlapping geometry to bake at this resolution. Lower the resolution or use a clean UV atlas.');
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / denom;
      const v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / denom;
      const w = 1 - u - v;
      if (u < -1e-5 || v < -1e-5 || w < -1e-5) continue;
      const d = u * mesh.positions[a * 3 + depthAxis] + v * mesh.positions[b * 3 + depthAxis] + w * mesh.positions[c * 3 + depthAxis];
      const index = y * size + x;
      if (d >= depth[index]) {
        depth[index] = d; data[index] = clamp01(u * values[a] + v * values[b] + w * values[c]); coverage[index] = 1;
      }
    }
  }
  // One-pixel dilation prevents black seams along atlas edges without filling empty islands.
  const padded = new Float32Array(data);
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
    const i = y * size + x;
    if (coverage[i]) continue;
    let total = 0, n = 0;
    for (const offset of [-size, size, -1, 1]) if (coverage[i + offset]) { total += data[i + offset]; n++; }
    if (n) padded[i] = total / n;
  }
  return { id: `mesh-${mode}-${Date.now().toString(36)}`, name: `${mesh.name} · ${mode}`, width: size, height: size, data: padded };
}
