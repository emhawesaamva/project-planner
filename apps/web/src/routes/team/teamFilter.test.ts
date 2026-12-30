// Owner 2026-12-30: sort and filter of the Team screen. Synthetic people only.
import { describe, expect, it } from 'vitest';
import type { TeamPerson } from './team.ts';
import { SORT_VALUES, clearTeam, companyOptions, filterTeam, flipTeam, parseTeam } from './teamFilter.ts';

const person = (id: string, more: object = {}) => ({ id, name: id, kind: 'team', company: null, active: true, capacity: [], capacityNow: 100, ...more }) as unknown as TeamPerson;
const people = [
  person('Avery', { company: 'Example Corp' }),
  person('Blake', { kind: 'consultant', company: 'Vendor, Example Ltd', capacityNow: 50 }),
  person('Casey', { kind: 'stakeholder', company: '  ', active: false, capacityNow: null }),
  person('Devon', { kind: 'placeholder', capacityNow: null }),
];
const names = (query: string) => filterTeam(people, parseTeam(new URLSearchParams(query))).map((one) => one.name);

describe('Team filters (owner 2026-12-30)', () => {
  it('[unit] keeps who matches every filter; several values of one filter are alternatives; an unknown kind or status is no filter', () => {
    expect(names('')).toEqual(['Avery', 'Blake', 'Casey', 'Devon']);
    expect(names('kind=consultant,stakeholder')).toEqual(['Blake', 'Casey']);
    expect(names('kind=consultant,stakeholder&status=active')).toEqual(['Blake']);
    expect(names('status=inactive')).toEqual(['Casey']);
    expect(names('kind=robot&status=gone')).toHaveLength(4);
    expect(names('company=')).toEqual(['Casey', 'Devon']); // no company
    expect(names('company=Vendor, Example Ltd&company=')).toEqual(['Blake', 'Casey', 'Devon']);
    expect(names('company=Gone Ltd')).toEqual([]);
    expect(names('q=EXAMPLE')).toEqual(['Avery', 'Blake']);
    expect(names('q=dev')).toEqual(['Devon']);
  });

  it('[unit] a value is put on and taken off in the URL without losing the rest; a comma in a company name stays in it', () => {
    const params = new URLSearchParams('sort=-name&q=a');
    flipTeam(params, 'company', 'Vendor, Example Ltd');
    flipTeam(params, 'company', '');
    flipTeam(params, 'kind', 'team');
    flipTeam(params, 'kind', 'consultant');
    expect(parseTeam(new URLSearchParams(params.toString()))).toEqual({ kind: ['team', 'consultant'], company: ['Vendor, Example Ltd', ''], status: [], q: 'a' });
    flipTeam(params, 'company', 'Vendor, Example Ltd');
    flipTeam(params, 'kind', 'team');
    expect(params.toString()).toBe('sort=-name&q=a&company=&kind=consultant');
    clearTeam(params);
    expect(params.toString()).toBe('sort=-name');
  });

  it('[unit] offers each company once, A to Z, then "No company"; one that nobody has is listed only while it is chosen', () => {
    expect(companyOptions([...people, person('Eden', { company: 'example corp ' }), person('Fern', { company: 'Example Corp' })], []).map((option) => option.label)).toEqual(['Example Corp', 'example corp', 'Vendor, Example Ltd', 'No company']);
    expect(companyOptions(people, ['Gone Ltd'])).toContainEqual({ value: 'Gone Ltd', label: 'Gone Ltd', offered: false });
  });

  it('[unit] sorts the kind in the order of the app, active first, "not set" as the 100% it counts as, and empty values last', () => {
    const values = (key: string) => people.map((one) => SORT_VALUES[key]?.(one));
    expect(values('kind')).toEqual([0, 1, 4, 3]);
    expect(values('status')).toEqual([0, 0, 1, 0]);
    expect(values('capacity')).toEqual([100, 50, null, 100]);
    expect(values('company')).toEqual(['Example Corp', 'Vendor, Example Ltd', null, null]);
    expect(SORT_VALUES.changes?.(person('x', { capacity: [{ from: null, percent: 80, note: null }] }))).toBe(1);
    expect(SORT_VALUES.changes?.(person('x'))).toBeNull();
  });
});
