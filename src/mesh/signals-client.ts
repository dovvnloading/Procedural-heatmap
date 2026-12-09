import type { MeshData, Projection, RasterSource } from '../types';

/** Isolated, bounded job. Never transfer source buffers: the live mesh remains editable. */
export function bakeMeshAsync(mesh: MeshData, mode: 'curvature' | 'height' | 'slope', resolution: number, projection: Projection, signal?: AbortSignal): Promise<RasterSource> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Surface bake cancelled', 'AbortError'));
      return;
    }
    const worker = new Worker(new URL('./signals.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;
    const finish = () => {
      clearTimeout(timeout);
      worker.terminate();
      signal?.removeEventListener('abort', abort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      finish();
      reject(error);
    };
    const abort = () => fail(new DOMException('Surface bake cancelled', 'AbortError'));
    const timeout = setTimeout(() => fail(new Error('Surface baking timed out. Lower the resolution or simplify the mesh.')), 120_000);
    worker.onmessage = (event: MessageEvent<{ source?: RasterSource; error?: string }>) => {
      if (settled) return;
      if (!event.data?.source || event.data.error) {
        fail(new Error(event.data?.error || 'The geometry map could not be baked.'));
        return;
      }
      settled = true;
      finish();
      resolve(event.data.source);
    };
    worker.onerror = event => {
      event.preventDefault();
      fail(new Error(event.message || 'The surface worker could not run. Reload the page and try again.'));
    };
    worker.onmessageerror = () => fail(new Error('The surface worker result could not be read. Run the bake again.'));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    try { worker.postMessage({ mesh, mode, resolution, projection }); }
    catch (error) { fail(error); }
  });
}
