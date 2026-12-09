import type { MeshData, Projection } from '../types';
import { bakeMesh } from './signals';

export interface BakeRequest { mesh: MeshData; mode: 'curvature' | 'height' | 'slope'; resolution: number; projection: Projection }

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = (event: MessageEvent<BakeRequest>) => {
  try {
    const { mesh, mode, resolution, projection } = event.data;
    const source = bakeMesh(mesh, mode, resolution, projection);
    scope.postMessage({ source }, [source.data.buffer]);
  } catch (error) {
    scope.postMessage({ error: error instanceof Error ? error.message : 'The geometry map could not be baked.' });
  }
};
