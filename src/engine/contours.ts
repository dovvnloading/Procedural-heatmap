/** Shared definition: N interior isolines, excluding the endpoints. */
export const MIN_CONTOURS = 1;
export const MAX_CONTOURS = 64;
export function contourCount(value: number): number {
  return Math.max(MIN_CONTOURS, Math.min(MAX_CONTOURS, Number.isFinite(value) ? Math.round(value) : 12));
}
export function contourLevels(count: number): number[] {
  const n = contourCount(count);
  return Array.from({ length: n }, (_, i) => (i + 1) / (n + 1));
}
/** Distance in contour-interval units, also used in the surface shader. */
export function contourDistance(value: number, count: number): number {
  const band = value * (count + 1);
  return Math.abs(band - Math.max(1, Math.min(count, Math.round(band))));
}
