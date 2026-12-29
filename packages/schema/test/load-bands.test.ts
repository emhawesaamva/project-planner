// OWN-D72 (2026-12-22): `settings.loadBands` holds five thresholds (six load bands). What is written has exactly five.
import { describe, expect, it } from 'vitest';
import { LEGACY_LOAD_BANDS, SETTINGS_DEFAULTS, loadBandsFromLegacy, settingsFields } from '../src/entities.ts';

const accepts = (value: unknown): boolean => settingsFields.loadBands.safeParse(value).success;

describe('load bands (OWN-D72)', () => {
  it('OWN-D72 [unit] the default is five thresholds; the setting takes exactly five, strictly ascending, above 0 and at most 10, with at most 2 decimals', () => {
    expect(SETTINGS_DEFAULTS.loadBands).toEqual([0.75, 0.9, 1.1, 1.3, 1.5]);
    expect(accepts(SETTINGS_DEFAULTS.loadBands)).toBe(true);
    for (const bad of [[0.75, 1, 1.25, 1.5], [0.5, 0.75, 0.9, 1.1, 1.3, 1.5], [0.9, 0.75, 1.1, 1.3, 1.5], [0.75, 0.9, 0.9, 1.3, 1.5], [0, 0.9, 1.1, 1.3, 1.5], [0.75, 0.9, 1.1, 1.3, 10.5], [0.75, 0.905, 1.1, 1.3, 1.5]]) expect(accepts(bad), bad.join('/')).toBe(false);
  });

  it('OWN-D72 [unit] loadBandsFromLegacy: the old default becomes the new one, a customised list keeps its four values and gains one between the first two, no room gives the default, and anything else is unchanged', () => {
    expect(loadBandsFromLegacy([...LEGACY_LOAD_BANDS])).toEqual([0.75, 0.9, 1.1, 1.3, 1.5]);
    expect(loadBandsFromLegacy([0.8, 1, 1.2, 1.4])).toEqual([0.8, 0.9, 1, 1.2, 1.4]);
    expect(loadBandsFromLegacy([0.75, 0.78, 1.2, 1.4])).toEqual([0.75, 0.76, 0.78, 1.2, 1.4]);
    expect(loadBandsFromLegacy([0.99, 1, 1.2, 1.4])).toEqual([0.75, 0.9, 1.1, 1.3, 1.5]);
    for (const same of [[0.8, 0.95, 1.05, 1.2, 1.4], [1, 2], null, 'x']) expect(loadBandsFromLegacy(same)).toBe(same);
    // every pair of first thresholds gives a list the setting accepts
    for (let a = 1; a < 120; a += 1) for (const gap of [1, 2, 3, 7, 25]) {
      const list = loadBandsFromLegacy([a / 100, (a + gap) / 100, 2, 3]);
      expect(accepts(list), `${a} and ${a + gap}: ${list.join('/')}`).toBe(true);
    }
  });
});
