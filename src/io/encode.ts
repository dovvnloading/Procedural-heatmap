import type { StudioDocument } from '../presets';
import type { FieldResult } from '../types';
import { exportContoursSVG, exportCSV, exportPNG, exportPNG16 } from './export';

export type ExportFormat = 'png' | 'png16' | 'gray' | 'csv' | 'rawcsv' | 'svg' | 'ply' | 'obj';
export interface ExportAsset { blob: Blob; extension: string }
export function exportResolution(format: ExportFormat, requested: number): number {
  return format === 'csv' || format === 'rawcsv' ? Math.min(requested, 1024) : requested;
}

/** Shared encoding code for worker execution and the older-browser PNG fallback. */
export async function encodeField(doc: StudioDocument, field: FieldResult, format: ExportFormat): Promise<ExportAsset> {
  if (format === 'png') return { blob: await exportPNG(field, doc.appearance), extension: 'png' };
  if (format === 'gray') return { blob: await exportPNG(field, { ...doc.appearance, opacity: 1 }, true), extension: 'png' };
  if (format === 'png16') return { blob: await exportPNG16(field), extension: 'png' };
  if (format === 'svg') return { blob: exportContoursSVG(field, doc.appearance.contourCount), extension: 'svg' };
  if (format === 'csv' || format === 'rawcsv') return { blob: exportCSV(field), extension: 'csv' };
  const { createHeightfieldMesh, exportColoredMesh } = await import('../mesh/export');
  const mesh = doc.mesh ?? createHeightfieldMesh(field, doc.heightScale);
  return { blob: exportColoredMesh(mesh, field, doc.appearance.palette, doc.mesh ? doc.projection : 'uv', format), extension: format };
}
