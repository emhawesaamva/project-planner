import { describe, expect, it } from 'vitest';
import { toDays, toDisplayHours } from '../../src/index.ts';

describe('units (BR-UNITS)', () => {
  it('P04-AC-12 [unit] 5 days = 37.5 h; 80 h typed gives 10.667 days stored and 80.0 h displayed; toDays and toDisplayHours round-trip', () => {
    expect(toDisplayHours(5, 7.5)).toBe(37.5);
    expect(toDays(80, 7.5)).toBe(10.667);
    expect(toDisplayHours(toDays(80, 7.5), 7.5)).toBe(80);
    expect(toDisplayHours(10.667, 7.5).toFixed(1)).toBe('80.0');

    // round-trip property: the hours a person types (one decimal) come back unchanged after the days are stored with three decimals
    let checked = 0;
    for (const hoursPerDay of [4, 5, 6, 6.5, 7, 7.5, 8, 8.25, 12]) {
      for (let tenths = 0; tenths <= 4000; tenths += 7) {
        const hours = tenths / 10;
        const days = toDays(hours, hoursPerDay);
        expect(Number.isFinite(days)).toBe(true);
        expect(Math.abs(days * 1000 - Math.round(days * 1000)) < 1e-6, `${hours} h at ${hoursPerDay}: days has more than 3 decimals`).toBe(true);
        expect(toDisplayHours(days, hoursPerDay), `${hours} h at ${hoursPerDay}`).toBe(hours);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(5000);
    // the other direction: days stored with three decimals display to one decimal and convert back to the same days
    for (const days of [0, 0.001, 0.5, 1, 2.25, 3.333, 10.667, 99.999, 1000]) expect(toDays(toDisplayHours(days, 7.5), 7.5)).toBeCloseTo(days, 1);
  });
});
