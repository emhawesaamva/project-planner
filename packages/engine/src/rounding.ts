// BR-GEN-3: rounding and text helpers. Applied to outputs only; the engine never rounds an input (BR-GEN-4).
const EPSILON = 1e-9;

export const frac = (x: number): number => Number((x + EPSILON).toFixed(3));
export const pct1 = (x: number): number => Number((x + EPSILON).toFixed(1));

function trimmed(fixed: string): string {
  return fixed.replace(/0+$/, '').replace(/\.$/, '');
}

export const fracText = (x: number | null | undefined): string => (x === null || x === undefined ? '' : trimmed(frac(x).toFixed(3)));
export const pctText = (x: number | null | undefined): string => (x === null || x === undefined ? '' : trimmed(pct1(x).toFixed(1)));

export const roundHalfUp = (x: number): number => Math.floor(x + 0.5);

/** A fraction as a whole-number percent (0.62 gives `62%`). */
export const percentText = (x: number): string => `${roundHalfUp(x * 100)}%`;

/** A percentage with exactly one decimal (`45` gives `45.0%`). */
export const percent1Text = (p: number): string => `${(roundHalfUp(p * 10 + EPSILON) / 10).toFixed(1)}%`;

/** A rate (days of work per working day) as a person reads it: `0.56` gives `56%`, `0.565` gives `56.5%`. */
export function rateText(x: number): string {
  const value = x * 100;
  if (Math.abs(value - Math.round(value)) < EPSILON) return `${Math.round(value)}%`;
  return `${(roundHalfUp(value * 10) / 10).toFixed(1)}%`;
}

export const ceilFuzz = (x: number): number => Math.ceil(x - EPSILON);
export const ceil1 = (x: number): number => Number((ceilFuzz(x * 10) / 10).toFixed(1));

/** Up to three decimals, trailing zeros removed (`25`, `12.5`, `0.375`). */
export const fmtNum = (x: number): string => trimmed(x.toFixed(3));
