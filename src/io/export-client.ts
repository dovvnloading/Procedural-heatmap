import type { StudioDocument } from '../presets';
import { generateExport } from '../state';
import { encodeField, exportResolution, type ExportAsset, type ExportFormat } from './encode';

/** Generate and encode in one isolated worker. Abort terminates generation AND encoding.
 * Older browsers without OffscreenCanvas retain the DOM PNG encoder as a fallback.
 */
export async function generateExportAsset(doc: StudioDocument, requested: number, format: ExportFormat, signal?: AbortSignal): Promise<ExportAsset> {
  const cancelled = () => new DOMException('Export cancelled', 'AbortError');
  if (signal?.aborted) throw cancelled();
  const resolution = exportResolution(format, requested);
  if ((format === 'png' || format === 'gray') && (typeof OffscreenCanvas === 'undefined' || typeof OffscreenCanvas.prototype.convertToBlob !== 'function')) {
    const field = await generateExport(doc, resolution, signal);
    if (signal?.aborted) throw cancelled();
    const asset = await encodeField(doc, field, format);
    if (signal?.aborted) throw cancelled();
    return asset;
  }
  // Mesh data is unnecessary for raster exports; avoid copying it to the worker.
  const snapshot = format === 'ply' || format === 'obj' ? doc : { ...doc, mesh: null };
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;
    const stop = () => {
      clearTimeout(timeout);
      worker.terminate();
      worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null;
      signal?.removeEventListener('abort', abort);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true; stop(); reject(error);
    };
    const abort = () => fail(cancelled());
    const timeout = setTimeout(() => fail(new Error('Export exceeded two minutes. Reduce resolution or simplify the project.')), 120000);
    worker.onmessage = (event: MessageEvent<{ asset?: ExportAsset; error?: string }>) => {
      if (settled) return;
      if (!event.data?.asset || event.data.error || !(event.data.asset.blob instanceof Blob) || !event.data.asset.extension) {
        fail(new Error(event.data?.error || 'The export worker returned no asset.'));
        return;
      }
      settled = true; stop(); resolve(event.data.asset);
    };
    worker.onerror = event => {
      event.preventDefault();
      fail(new Error(event.message || 'The export worker could not run.'));
    };
    worker.onmessageerror = () => fail(new Error('The export asset could not be read.'));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    try { worker.postMessage({ doc: snapshot, resolution, format }); }
    catch (error) { fail(error); }
  });
}
