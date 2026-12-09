import type { FieldRequest } from '../types';
import { computeField } from './field';

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = (event: MessageEvent<FieldRequest>) => {
  const { id, layers, settings, sources } = event.data;
  try {
    const result = computeField(layers, settings, sources);
    worker.postMessage({ id, result }, [result.values.buffer]);
  } catch (error) {
    worker.postMessage({ id, error: error instanceof Error ? error.message : 'Field generation failed.' });
  }
};
