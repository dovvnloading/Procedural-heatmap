import type { FieldRequest, RasterSource } from '../types';
import { computeField } from './field';
import { LayerCache } from './layer-cache';

const worker = self as unknown as DedicatedWorkerGlobalScope;
const cache = new LayerCache();
let sources: RasterSource[] = [];
worker.onmessage = (event: MessageEvent<FieldRequest>) => {
  const { id, layers, settings } = event.data;
  try {
    if (event.data.sources !== undefined) {
      sources = event.data.sources;
      // Structured-cloned replacements must never reuse cached asset samples.
      cache.clear();
    }
    const result = computeField(layers, settings, sources, event.data.cache ? cache : undefined, event.data.rawOutput);
    worker.postMessage({ id, result }, [result.values.buffer]);
  } catch (error) {
    worker.postMessage({ id, error: error instanceof Error ? error.message : 'Field generation failed.' });
  }
};
