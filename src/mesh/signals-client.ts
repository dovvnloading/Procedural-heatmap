import type { MeshData, Projection, RasterSource } from '../types';

/** Isolated, bounded job. Never transfer source buffers: the live mesh remains editable. */
export function bakeMeshAsync(mesh: MeshData, mode: 'curvature' | 'height' | 'slope', resolution: number, projection: Projection): Promise<RasterSource> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./signals.worker.ts', import.meta.url), { type: 'module' });
    const finish = () => { clearTimeout(timeout); worker.terminate(); };
    const timeout = setTimeout(() => { finish(); reject(new Error('Surface baking timed out. Lower the resolution or simplify the mesh.')); }, 120_000);
    worker.onmessage = (event: MessageEvent<{ source?: RasterSource; error?: string }>) => {
      finish();
      if (event.data.source) resolve(event.data.source);
      else reject(new Error(event.data.error || 'The geometry map could not be baked.'));
    };
    worker.onerror = event => { finish(); reject(new Error(event.message || 'The surface worker could not run. Reload the page and try again.')); };
    try { worker.postMessage({ mesh, mode, resolution, projection }); }
    catch (error) { finish(); reject(error); }
  });
}
