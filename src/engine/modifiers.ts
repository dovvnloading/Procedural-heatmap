import type { FieldModifier } from '../types';

export const MAX_MODIFIERS = 8;
const unit = (n: number) => Math.max(0, Math.min(1, n));
const smooth = (n: number) => n * n * (3 - 2 * n);
export function makeModifier(kind: FieldModifier['kind']): FieldModifier {
  if (kind === 'threshold') return { kind, cutoff: .5, softness: .1 };
  if (kind === 'terrace') return { kind, steps: 5 };
  if (kind === 'levels') return { kind, low: 0, high: 1 };
  return { kind };
}
/** Scalar, non-destructive operations executed in order, after layer contrast. */
export function compileModifiers(modifiers: readonly FieldModifier[] = []): (value: number) => number {
  const operations = modifiers.slice(0, MAX_MODIFIERS).map(m => {
    switch (m.kind) {
      case 'invert': return (v: number) => 1 - v;
      case 'smooth': return (v: number) => smooth(unit(v));
      case 'levels': return (v: number) => unit((v - m.low) / Math.max(1e-10, m.high - m.low));
      case 'terrace': {
        const steps = Math.max(1, Math.min(64, Math.round(m.steps)));
        return (v: number) => Math.round(unit(v) * steps) / steps;
      }
      case 'threshold': return (v: number) => m.softness <= 0 ? Number(v >= m.cutoff)
        : smooth(unit((v - m.cutoff + m.softness * .5) / m.softness));
    }
  });
  return value => {
    for (const operation of operations) value = operation(value);
    return value;
  };
}
