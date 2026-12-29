// UI-804: days of work. The engine's `fmtNum` keeps 3 decimals (the stored and Scope-input precision); these two round for reading.
import { fmtNum } from '@pp/engine';

const round = (x: number, places: 1 | 2): number => {
  const factor = places === 1 ? 10 : 100;
  return Math.round((x + Math.sign(x) * 1e-9) * factor) / factor;
};

/** Days of work with at most 2 decimals, trailing zeros trimmed (`11.25`, `2`, `0.5`): Quarters, Goals, the Project page, Load. */
export const fmtDays = (x: number): string => fmtNum(round(x, 2));

/** A project's Scope on Projects and Roadmap: at most 1 decimal, trimmed (legacy `Math.round(x*10)/10`: `12.9`, `10`). */
export const fmtDays1 = (x: number): string => fmtNum(round(x, 1));
