import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ALL_CODES, CODE_FORMAT, VALIDATION_ERROR_CODES, VALIDATION_WARNING_CODES, lintRegistry, personWarnings, placeholderWarnings,
  validateCapacity, validateEvent, validateSettings, validateUniqueName,
} from '../../src/internal.ts';
import type { Issue } from '../../src/internal.ts';

const EXPECTED = JSON.parse(readFileSync(new URL('../validation-codes.expected.json', import.meta.url), 'utf8')) as { errors: string[]; warnings: string[]; legacyMessages: string[][] };
const codes = (issues: Issue[]): string[] => issues.map((issue) => issue.code);

const GOOD_SETTINGS = {
  windowMonths: 12, fiscalYearStartMonth: 10, hoursPerDay: 7.5, dependencySoonDays: 30, staleDaysDefault: 30,
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }],
  loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], horizonNotes: [{ month: '2027-10', note: 'Not yet planned' }], peopleOrder: ['per_a', 'per_b'],
};

describe('validate slice', () => {
  it('P02-AC-06 [unit] every reference-data code of 26.1 and 26.2 fires on a bad example and stays silent on a good one; the registry lint of 26.8 items 1-4 passes for the codes implemented so far', () => {
    // settings.invalid
    expect(validateSettings(GOOD_SETTINGS)).toEqual([]);
    const badSettings: Record<string, object> = {
      windowMonths: { windowMonths: 37 }, window0: { windowMonths: 0 }, fiscal: { fiscalYearStartMonth: 13 }, hours: { hoursPerDay: 25 }, hoursDp: { hoursPerDay: 7.555 },
      soon: { dependencySoonDays: 0 }, stale: { staleDaysDefault: 3651 },
      descending: { sizeBands: [{ size: 'XS', maxDays: 15 }, { size: 'S', maxDays: 5 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }] },
      equal: { sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 5 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }] },
      zeroBand: { sizeBands: [{ size: 'XS', maxDays: 0 }, { size: 'S', maxDays: 5 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }] },
      xlClosed: { sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: 200 }] },
      sizeOrder: { sizeBands: [{ size: 'S', maxDays: 5 }, { size: 'XS', maxDays: 15 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }] },
      fourSizes: { sizeBands: [{ size: 'XS', maxDays: 5 }] },
      loadDescending: { loadBands: [0.9, 0.75, 1.1, 1.3, 1.5] }, loadEqual: { loadBands: [0.75, 0.9, 0.9, 1.3, 1.5] }, loadCount: { loadBands: [1, 2, 3] }, loadZero: { loadBands: [0, 0.9, 1.1, 1.3, 1.5] }, loadDp: { loadBands: [0.75, 0.905, 1.1, 1.3, 1.5] },
      loadFour: { loadBands: [0.75, 1, 1.25, 1.5] }, loadSix: { loadBands: [0.5, 0.75, 0.9, 1.1, 1.3, 1.5] }, // OWN-D72: exactly five
      dupMonth: { horizonNotes: [{ month: '2027-10', note: 'a' }, { month: '2027-10', note: 'b' }] }, dupOrder: { peopleOrder: ['per_a', 'per_a'] },
    };
    for (const [name, patch] of Object.entries(badSettings)) expect(codes(validateSettings({ ...GOOD_SETTINGS, ...patch })), name).toContain('settings.invalid');

    // capacity.*, value.precision_exceeded
    expect(validateCapacity([{ from: null, percent: 80 }, { from: '2027-03-01', percent: 85.5 }, { from: '2028-02-29', percent: null }], 'per_x')).toEqual([]);
    expect(codes(validateCapacity([{ percent: 0 }], 'per_x'))).toEqual([]); // OWN-D48: 0 is "not available"
    expect(codes(validateCapacity([{ percent: 100.5 }], 'per_x'))).toEqual(['capacity.percent_range']);
    expect(codes(validateCapacity([{ percent: -3 }], 'per_x'))).toEqual(['capacity.percent_range']);
    expect(codes(validateCapacity([{ percent: 85.04 }], 'per_x'))).toEqual(['value.precision_exceeded']);
    expect(codes(validateCapacity([{ from: '2027-02-30', percent: 50 }], 'per_x'))).toEqual(['capacity.from_invalid']);
    expect(codes(validateCapacity([{ from: 'soon', percent: 50 }], 'per_x'))).toEqual(['capacity.from_invalid']);
    expect(codes(validateCapacity([{ from: '2027-03-01' }, { from: '2027-03-01' }], 'per_x'))).toEqual(['capacity.from_duplicate']);
    expect(codes(validateCapacity([{ from: null }, { from: null }], 'per_x'))).toEqual(['capacity.from_duplicate']);
    expect(validateCapacity([{ percent: 101 }], 'per_x', '/operations/0/data/capacity')[0]?.path).toBe('/operations/0/data/capacity/0/percent');

    // event.*
    const window = { start: '2026-12-21', finish: '2027-01-04', scope: 'all' as const, projectIds: [] };
    expect(validateEvent(window, null)).toEqual([]);
    expect(validateEvent({ ...window, start: '2027-01-05' }, null).map((i) => i.code)).toEqual(['event.dates_invalid']);
    expect(validateEvent({ ...window, finish: '2027-02-30' }, null).map((i) => i.code)).toEqual(['event.dates_invalid']);
    expect(validateEvent({ ...window, start: '2026-12-21', finish: '2026-12-21' }, null)).toEqual([]);
    expect(validateEvent({ ...window, scope: 'projects', projectIds: [] }, null).map((i) => i.code)).toEqual(['event.scope_projects_required']);
    expect(validateEvent({ ...window, scope: 'projects', projectIds: ['prj_a'] }, null, new Set(['prj_a']))).toEqual([]);
    expect(validateEvent({ ...window, scope: 'projects', projectIds: ['prj_gone'] }, null, new Set(['prj_a'])).map((i) => i.code)).toEqual(['event.scope_projects_required']);

    // goal.*, group.*, person.name_duplicate (case-insensitive)
    for (const kind of ['goal', 'group', 'person'] as const) {
      expect(codes(validateUniqueName(kind, 'Security First', ['security first'], null))).toEqual([`${kind}.name_duplicate`]);
      expect(validateUniqueName(kind, 'Security First', ['Platform'], null)).toEqual([]);
    }

    // warnings: text.placeholder. OWN-D51 retired person.capacity_not_set and person.capacity_starts_late: an unset capacity counts 100 %
    const unset = { id: 'per_d', capacity: [{ from: null, percent: null }] };
    expect(personWarnings(unset, [{ from: '2027-02-01' }])).toEqual([]);
    const late = { id: 'per_n', capacity: [{ from: '2027-03-01', percent: 100 }] };
    expect(personWarnings(late, [{ from: '2027-02-01' }, { from: null }])).toEqual([]);
    expect(codes(placeholderWarnings('people', 'per_x', { '/team': '  __________ ' }))).toEqual(['text.placeholder']);
    expect(placeholderWarnings('people', 'per_x', { '/team': 'real text', '/title': null })).toEqual([]);
    expect(placeholderWarnings('people', 'per_x', { '/team': '___________' })).toEqual([]);

    // BR-CODES lint: format, uniqueness across families, every returned code registered (items 1, 3, 4)
    expect(lintRegistry()).toEqual([]);
    expect(lintRegistry({ a: ['capacity.x'], b: ['capacity.x'] }, ['capacity.x'])).toEqual(['capacity.x: in a and b (BR-CODES-2)']);
    expect(lintRegistry({ a: ['Capacity-x'] }, [])).toEqual(['Capacity-x: does not match BR-CODES-1']);
    expect(lintRegistry({ a: ['capacity.x'] }, ['capacity.y'])).toEqual(['capacity.y: returned by the engine but not in the registry']);
    for (const code of ALL_CODES) expect(CODE_FORMAT.test(code), code).toBe(true);
    // every code the validators above produced is registered, and item 2: the registry equals the reference-data rows of 26.1 / 26.2
    const REFERENCE_PREFIXES = /^(capacity|event|goal|group|person|settings|value|text)\./;
    const specErrors = EXPECTED.errors.filter((code) => REFERENCE_PREFIXES.test(code));
    const specWarnings = EXPECTED.warnings.filter((code) => REFERENCE_PREFIXES.test(code));
    expect([...VALIDATION_ERROR_CODES].sort()).toEqual([...specErrors].sort());
    expect([...VALIDATION_WARNING_CODES].sort()).toEqual([...specWarnings].sort());
  });
});
