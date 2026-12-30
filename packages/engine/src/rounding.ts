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

const decimalsText = (p: number, digits: number): string => `${(roundHalfUp(p * 10 ** digits + EPSILON) / 10 ** digits).toFixed(digits)}%`;
/** A percentage with exactly one decimal (`45` gives `45.0%`). */
export const percent1Text = (p: number): string => decimalsText(p, 1);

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

/**
 * Owner 2026-12-30: the one way a load figure is written, on every screen, in every preview sentence and in the schedule notes: a whole number. With one
 * decimal when the figure is over-allocated (`over`, the caller's flag) and the whole number would read 110%, the limit itself: "110.3%", never "110%".
 */
export const loadText = (value: number, over = false): string => {
  const whole = roundHalfUp(value + EPSILON);
  return over && whole === 110 ? percent1Text(value) : `${whole}%`;
};
/** Beyond this many decimals two figures differ by the noise of a sum only: they are the same figure. */
const PAIR_DECIMALS = 6;
/**
 * A load before and after a change. When both would read the same whole number although they differ, both have one decimal: "47.1% → 47.4%", "110.0% → 110.3%". When one
 * still reads the same on both sides, two ("45.12% → 45.18%"; owner 2026-12-30: the server lists a change of more than 0.05), and more only for a smaller
 * change listed for its colour or its over-allocation. A figure that stays, listed for one of those alone, reads the same on both sides.
 */
export function loadPair(change: { before: number; after: number; overBefore?: boolean; overAfter?: boolean }): { before: string; after: string } {
  if (roundHalfUp(change.before + EPSILON) !== roundHalfUp(change.after + EPSILON)) return { before: loadText(change.before, change.overBefore), after: loadText(change.after, change.overAfter) };
  for (let digits = 1; digits <= PAIR_DECIMALS; digits += 1) {
    const [before, after] = [decimalsText(change.before, digits), decimalsText(change.after, digits)];
    if (before !== after) return { before, after };
  }
  const text = loadText(change.after, change.overBefore === true || change.overAfter === true);
  return { before: text, after: text };
}

/**
 * Owner 2026-12-30: the parts of a load as they are listed under it, with as many decimals (`digits`) as the total, so that they add up to the total the reader sees (largest
 * remainder: every part is rounded down, and the units still missing go to the parts that lost most). For reading only; no figure is changed. Parts that are
 * not the whole of the total keep their own rounding.
 */
export function loadShares(parts: readonly number[], total: number, digits = 0): string[] {
  const scale = 10 ** digits;
  const down = parts.map((part) => Math.floor(part * scale + EPSILON));
  const missing = roundHalfUp(total * scale + EPSILON) - down.reduce((sum, part) => sum + part, 0);
  const whole = Math.abs(parts.reduce((sum, part) => sum + part, 0) - total) < 1e-6 && missing >= 0 && missing <= parts.length;
  const next = new Set(parts.map((part, index) => ({ index, lost: part * scale - (down[index] as number) })).sort((a, b) => b.lost - a.lost || a.index - b.index).slice(0, whole ? missing : 0).map((one) => one.index));
  return parts.map((part, index) => {
    const units = whole ? (down[index] as number) + (next.has(index) ? 1 : 0) : roundHalfUp(part * scale + EPSILON);
    return units === 0 && part > EPSILON ? `under ${(1 / scale).toFixed(digits)}%` : `${(units / scale).toFixed(digits)}%`;
  });
}
