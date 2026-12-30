import { describe, expect, it } from 'vitest';
import { validateCapacity } from '@pp/engine/internal';
import { ApiError } from '../../api/errors.ts';
import { DAY_TAKEN, PERCENT_DECIMALS, PERCENT_RANGE, START_TAKEN, capacityCut, capacityOperation, lineErrors, linesChanged, linesOf, loadSentence, overlayOf, parseCapacity, rowsOf, sortLines, viewSentences } from './capacityForm.ts';
import type { CapacityLine, CellChange } from './capacityForm.ts';
import { EMPTY_PERSON, PERSON_KINDS, personBody, personFailure, personInUse, personOperation, personPatch, personSentences, personValues, validatePerson } from './personForm.ts';
import { labelOf } from '../../components/index.ts';

const TODAY = '2026-12-04';
const line = (key: string, from: string, percent: string, note = '', unset = false): CapacityLine => ({ key, from, percent, note, unset });
const change = (name: string, ym: string, before: number, after: number): CellChange => ({ rowKey: name, personId: name, name, ym, before, after, delta: after - before, bandBefore: 'light', bandAfter: 'light', overBefore: false, overAfter: false, availableDaysAfter: 20 });

describe('Capacity dialog (OWN-D132)', () => {
  it('reads a percentage: 0 to 100 with one decimal, 0 included; anything else is refused in the words of capacity.percent_range', () => {
    expect(['0', '60', ' 60 % ', '87.5', '100'].map((text) => parseCapacity(text))).toEqual([0, 60, 60, 87.5, 100].map((value) => ({ ok: true, value })));
    for (const text of ['120', '100.1', '-5', 'abc', '60-80', '']) expect(parseCapacity(text), text).toEqual({ ok: false, error: PERCENT_RANGE });
    expect(parseCapacity('60.25')).toEqual({ ok: false, error: PERCENT_DECIMALS });
    expect(parseCapacity('', true)).toEqual({ ok: true, value: null }); // stored without a percentage
    expect(validateCapacity([{ from: null, percent: 120 }], null)[0]).toMatchObject({ code: 'capacity.percent_range', message: PERCENT_RANGE });
  });

  it('OWN-D176-AC-08 [unit] the history is sent whole: an old note nobody touched goes along without the characters that the server refuses, and is no edit by itself; a typed one is sent as it was typed', () => {
    const stored = [{ from: null, percent: 80, note: 'agreed\u0085' }];
    const lines = linesOf(stored);
    expect(linesChanged(lines, lines, stored, TODAY)).toBe(false);
    expect(rowsOf([...lines, line('new1', '3/1/27', '60', 'typed\u0085x')], TODAY, lines)).toEqual([{ from: null, percent: 80, note: 'agreed' }, { from: '2027-03-01', percent: 60, note: 'typed\u0085x' }]);
    // owner 2026-12-30: and the dialog says so, once there is something to save
    const said = (rows: CapacityLine[]) => capacityCut(rows, TODAY, lines, stored);
    const more = line('new1', '3/1/27', '60');
    expect(said(lines)).toBeNull();
    expect(said([...lines, more])).toBe('Hidden characters that cannot be saved are left out of the note of the row from the start. Every character you can see stays.');
    expect(said([line('row0', '2/1/27', '80', 'agreed\u0085')])).toContain('the note of the row from 2/1/27.');
    expect(said([line('row0', '', '80', 'agreed again'), more])).toBeNull(); // typed anew
    expect(said([line('row0', '', '80', 'agreed \u202eagain'), more])).toContain('the note of the row from the start.'); // typed, and the server takes it out of a line
    expect(said([line('row0', '', '80', 'agreed\u0085again'), more])).toBeNull(); // typed, and refused with a message
    expect(said([more])).toBeNull(); // the row is deleted
  });

  it('opens a stored history in date order and reads it back unchanged, a row with no percentage included', () => {
    const stored = [{ from: '2027-03-01', percent: 90, note: null }, { from: null, percent: null, note: 'not agreed' }];
    const lines = linesOf(stored);
    expect(lines.map((row) => [row.from, row.percent, row.note, row.unset])).toEqual([['', '', 'not agreed', true], ['3/1/27', '90', '', false]]);
    expect(rowsOf(lines, TODAY)).toEqual([stored[1], stored[0]]);
    expect(linesChanged(lines, lines, stored, TODAY)).toBe(false);
    expect(linesChanged(lines, lines.map((row) => (row.from === '' ? row : { ...row, from: '2027-03-01' })), stored, TODAY)).toBe(false); // the same day written another way
    expect(linesChanged(lines, [...lines, line('new1', '', '')], stored, TODAY)).toBe(true);
  });

  it('puts the rows in date order and writes each date out; a date it cannot read and an empty new row stay last', () => {
    const sorted = sortLines([line('a', '3/1/27', '90'), line('b', 'someday', '50'), line('n', '', ''), line('c', '2027-01-15', '60'), line('d', '', '100')], TODAY);
    expect(sorted.map((row) => [row.key, row.from])).toEqual([['d', ''], ['c', '1/15/27'], ['a', '3/1/27'], ['b', 'someday'], ['n', '']]);
  });

  it('refuses two rows on one day and two from the start, and a note shaped like a secret, but not a note that was there', () => {
    const errors = lineErrors([line('a', '', '100'), line('b', '', '50'), line('c', '1/15/27', '60'), line('d', '2027-01-15', '0')], TODAY);
    expect(errors).toEqual({ b: { from: START_TAKEN }, d: { from: DAY_TAKEN } });
    const secret = line('a', '', '100', 'id 123-45-6789');
    expect(lineErrors([secret], TODAY).a?.note).toContain('Social Security number');
    expect(lineErrors([secret], TODAY, [secret])).toEqual({});
    expect(rowsOf([line('b', '', 'x')], TODAY)).toBeNull();
  });

  it('asks the preview about a people update with the whole history', () => {
    const capacity = [{ from: null, percent: 60, note: null }];
    expect(capacityOperation({ id: 'per_1', version: 4 }, capacity)).toEqual([{ op: 'update', entity: 'people', id: 'per_1', expectedVersion: 4, data: { capacity } }]);
  });

  it('names the load cells that change, six at most, and one decimal where the whole figures are the same', () => {
    expect(loadSentence({ changedCells: [change('Avery', '2027-02', 46.99, 50), change('Blake', '2027-02', 18.8, 19.1)] })).toBe('Load: Avery Feb 27 47% → 50%, Blake Feb 27 18.8% → 19.1%');
    expect(loadSentence({ changedCells: Array.from({ length: 8 }, (_, i) => change('Avery', `2027-0${i + 1}`, 0, 10)) })).toMatch(/Jun 27 0% → 10% and 2 more$/);
    expect(loadSentence({ changedCells: [change('Avery', '2027-02', 45.06, 45.12)] })).toBe('Load: Avery Feb 27 45.06% → 45.12%'); // owner 2026-12-30
    expect(loadSentence({ changedCells: [] })).toBe('No load changes');
    expect(loadSentence({ changedCells: [{ ...change('Avery', '2027-02', 52.63, 110.3), overAfter: true }] })).toBe('Load: Avery Feb 27 53% → 110.3%'); // owner 2026-12-30: as in every dialog
  });

  it('shows the new figures in the table only where they are the figures of the table, and says when they are not', () => {
    const load = { months: ['2026-12', '2027-01'], changedCells: [change('Avery', '2027-01', 0, 6)] };
    const key = (row: string, ym: string) => `${row}|${ym}`;
    expect([...overlayOf(load, { months: load.months, filtered: false }, key).keys()]).toEqual(['Avery|2027-01']);
    expect(overlayOf(load, { months: load.months, filtered: true }, key).size).toBe(0); // the table leaves projects out: 0% there is not the 0% of the preview
    expect(overlayOf(null, { months: load.months, filtered: false }, key).size).toBe(0);
    expect(viewSentences(load, undefined)).toEqual([]);
    expect(viewSentences(load, { months: load.months, filtered: false })).toEqual([]);
    expect(viewSentences(load, { months: ['2027-01', '2027-02'], filtered: false })).toEqual(['The load preview covers Dec 26 to Jan 27 only']);
    expect(viewSentences(load, { months: load.months, filtered: true })).toHaveLength(1);
  });
});

describe('Person dialogs (OWN-D132)', () => {
  const avery = { name: 'Avery', kind: 'team' as const, company: 'Example Corp', active: true };
  it('offers every kind by its label and needs a name', () => {
    expect(PERSON_KINDS.map((kind) => labelOf('person.kind', kind))).toEqual(['Team member', 'Consultant', 'Project manager', 'Planned hire', 'Stakeholder']);
    expect(validatePerson(EMPTY_PERSON)).toEqual({ name: 'Enter a name.' });
    expect(personBody({ name: ' Robin ', kind: 'consultant', company: ' ', status: 'active' })).toEqual({ name: 'Robin', kind: 'consultant', company: null, active: true });
  });
  it('sends only what changed, and previews only the kind and the status', () => {
    const values = personValues(avery);
    expect(personPatch(avery, values)).toEqual({});
    expect(personPatch(avery, { ...values, company: '', status: 'inactive' })).toEqual({ company: null, active: false });
    expect(personOperation({ id: 'per_1', version: 2 }, { name: 'Ava' })).toBeNull();
    expect(personOperation({ id: 'per_1', version: 2 }, { name: 'Ava', active: false })).toEqual([{ op: 'update', entity: 'people', id: 'per_1', expectedVersion: 2, data: { active: false } }]);
  });
  it('says the projects that lose the person before the load', () => {
    const warnings = [{ code: 'person.inactive_assigned', severity: 'warning' as const, message: 'Avery is allocated on 1 plan project (Alpha).' }, { code: 'other', severity: 'warning' as const, message: 'Not said.' }];
    expect(personSentences({ warnings, impact: { load: { months: [], changedCells: [], overAllocatedBefore: [], overAllocatedAfter: [] } } })).toEqual(['Avery is allocated on 1 plan project (Alpha)', 'No load changes']);
    // owner 2026-12-30: made a project manager, or no longer one: the figures stay and the months in which the person is flagged are named
    const flagged = (ym: string, overBefore: boolean) => ({ rowKey: 'a', personId: 'a', name: 'Avery', ym, before: 120, after: 120, delta: 0, bandBefore: 'heavy' as const, bandAfter: 'light' as const, overBefore, overAfter: !overBefore, availableDaysAfter: 20 });
    const said = (...changedCells: ReturnType<typeof flagged>[]) => personSentences({ warnings: [], impact: { load: { months: [], changedCells, overAllocatedBefore: [], overAllocatedAfter: [] } } });
    expect(said(flagged('2027-01', true), flagged('2027-02', true))).toEqual(['Avery is no longer over-allocated in Jan 27, Feb 27']);
    expect(said(flagged('2027-01', false))).toEqual(['Avery becomes over-allocated in Jan 27']);
    expect(said(flagged('2027-01', true), { ...flagged('2027-02', true), after: 60 })).toEqual(['Load: Avery Feb 27 120% → 60%', 'Avery is no longer over-allocated in Jan 27']);
  });
  it('says a taken name at the name, a conflict with what to do next, and a person in use in plain words', () => {
    const refused = (status: number, code: string, detail = '') => new ApiError(status, { code, detail } as never, null, null);
    expect(personFailure(refused(409, 'duplicate'), 'save').fields).toEqual({ name: 'This name is already used.' });
    expect(personFailure(refused(409, 'version_conflict'), 'save').message).toBe('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    expect(personInUse(refused(409, 'version_conflict'), 'Avery')).toBeNull();
    expect(personInUse(refused(409, 'in_use', 'The person is still referenced; set active to false instead.'), 'Avery')).toMatch(/^Avery was not deleted: they are on a project/);
    expect(personInUse(refused(409, 'in_use', 'The person is still assigned on the deleted project alpha; restore that project first.'), 'Avery')).toContain('deleted project alpha');
  });
});
