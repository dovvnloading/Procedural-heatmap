import type { StudioDocument } from '../presets';
import { computeField } from '../engine/field';
import { encodeField, exportResolution, type ExportFormat } from './encode';

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = async (event: MessageEvent<{ doc: StudioDocument; resolution: number; format: ExportFormat }>) => {
  const { doc, resolution, format } = event.data;
  try {
    const field = computeField(doc.layers, { ...doc.settings, resolution: exportResolution(format, resolution) }, doc.sources, undefined, format === 'rawcsv');
    const asset = await encodeField(doc, field, format);
    worker.postMessage({ asset });
  } catch (error) {
    worker.postMessage({ error: error instanceof Error ? error.message : 'Export failed.' });
  }
};
