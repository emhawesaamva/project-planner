// OWN-D141-AC-01 [unit]: the Person page's narrowing and words, and what a changed allocation says about the load. Small hand-made answers in the shape
// of `plan.person` and of the preview; the figures of the synthetic plan are asserted in e2e/p07-person.
import { describe, expect, it } from 'vitest';
import type { LoadImpact } from '../team/capacityForm.ts';
import { allocationSentences, ownLoadSentences } from './effect.ts';
import { factsOf, horizon, monthLines, monthsOf, noLoadText } from './person.ts';
import type { PersonLoad } from './person.ts';
import { OWNED_NAMED, inactiveNote, withPlaces } from './owned.ts';
import type { OwnedRow } from './owned.ts';

const contribution = (over: Partial<PersonLoad['contributions'][number]>): PersonLoad['contributions'][number] => ({
  activeDays: 10, availableWeekdays: 20, allocated: 25, allocationPercent: 50, assignmentId: 'a1', assignmentVersion: 3, from: null, label: 'Alpha', projectId: 'p1', projectKey: 'alpha', projectVersion: 1,
  restricted: false, noSchedule: false, rowKey: 'one', to: null, weekdays: 20, workDays: 5, ym: '2026-12', ...over,
});
const load = (over: Partial<PersonLoad> = {}): PersonLoad => ({
  allocated: [25, 0], assigned: [true, false], availability: [100, 100], availabilityChanges: [[], []], availabilityToday: 100, availableDays: [20, 20], band: ['light', 'none'], cell: ['25.0%', '—'],
  contributions: [contribution({})], key: 'one', kind: 'team', name: 'Avery', over: [false, false], overMonths: [], peakAllocated: 25, personId: 'one', personVersion: 1, qAllocated: [], qBand: [], qCell: [], qOver: [], workDays: [5, 0], ...over,
});
const facts = (over: Record<string, unknown> = {}) => factsOf({ id: 'one', version: 1, name: 'Avery', kind: 'team', active: true, company: null, ...over });
const units = { units: 'days', hoursPerDay: 7.5 } as const;

describe('the Person page (OWN-D141)', () => {
  it('OWN-D141-AC-01 takes the name, kind, company and state only, and never the e-mail', () => {
    expect(factsOf({ id: 'one', version: 1, name: 'Avery', kind: 'consultant', active: false, company: 'Example Co', email: 'avery@example.test' })).toEqual({ id: 'one', name: 'Avery', kind: 'consultant', company: 'Example Co', active: false });
    expect(facts({ company: '', active: undefined })).toMatchObject({ company: null, active: true });
  });

  it('OWN-D141-AC-01 asks for the months the Workload page opens with, across a year, and reads them from the answer', () => {
    expect(horizon('2026-12-04', 12)).toEqual({ from: '2026-12', to: '2027-11' });
    expect(horizon('2026-01-31', 1)).toEqual({ from: '2026-01', to: '2026-01' });
    expect(monthsOf({ window: { months: [{ ym: '2026-12', label: 'Dec 26', index: 1 }] } })).toEqual([{ ym: '2026-12', label: 'Dec 26' }]);
    expect(monthsOf({})).toEqual([]);
    expect(monthsOf(undefined)).toEqual([]);
  });

  it('OWN-D141-AC-01 says why there is no table of load: a stakeholder, an inactive person, nobody\'s work', () => {
    expect(noLoadText(facts(), load())).toBeNull();
    expect(noLoadText(facts({ kind: 'stakeholder' }), load())).toContain('no capacity and no load');
    expect(noLoadText(facts({ active: false }), load({ assigned: [] }))).toContain('inactive');
    expect(noLoadText(facts(), load({ assigned: [] }))).toBe('No project work in these months.');
    expect(noLoadText(facts(), undefined)).toBe('No project work in these months.');
  });

  it('OWN-D141-AC-01 lists the projects of a month in the words of the drawer, a hidden project without a link and a fully paused one', () => {
    const one = load({
      contributions: [contribution({}), contribution({ ym: '2027-01', label: 'Later' }), contribution({ assignmentId: null, projectId: null, projectKey: undefined, label: 'Restricted project', restricted: true, activeDays: null, allocationPercent: null, workDays: 1 })],
      pauses: [{ assignmentId: 'a1', label: 'Alpha', pausedDays: 2, projectId: 'p1', projectKey: 'alpha', rowKey: 'one', ym: '2026-12' }, { assignmentId: 'a9', label: 'Beta', pausedDays: 20, projectId: 'p9', projectKey: 'beta', rowKey: 'one', ym: '2026-12' }],
    });
    expect(monthLines(one, '2026-12', units)).toEqual([
      { key: 'a1', projectKey: 'alpha', name: 'Alpha', detail: '50% allocated · 10 of 20 working days · 5 days of work · paused 2 days' },
      { key: 'restricted-1', projectKey: null, name: 'Restricted project', detail: '25% allocated · 1 day of work' },
      { key: 'paused-a9', projectKey: 'beta', name: 'Beta', detail: 'no work planned this month' }, // OWN-D178-AC-08: nothing says that it waits: its work may be done
    ]);
    // work that comes in a later month: it was not done yet, so it is paused
    const later = load({ contributions: [contribution({ assignmentId: 'a9', ym: '2027-01' })], pauses: one.pauses ?? [] });
    expect(monthLines(later, '2026-12', units).map((line) => line.detail)).toEqual(['no work planned this month', 'paused 20 days (no work this month)']);
    expect(monthLines(later, '2026-12', units, 0).map((line) => line.detail)).toEqual(['not available this month', 'not available this month']); // away the whole month, with work after it: nothing waits
    // OWN-D173-AC-18: away on some days of the month: those days are among the paused ones, so nothing shows that the project waits
    expect(monthLines(later, '2026-12', units, 5, true).map((line) => line.detail)).toEqual(['no work planned this month', 'no work planned this month']);
    // owner 2026-12-30: the days of leave are left out of the days the person is available, and are not counted a second time
    const leave = { ...one, contributions: one.contributions.map((c) => ({ ...c, availableWeekdays: 12 })), pauses: (one.pauses ?? []).map((p) => ({ ...p, awayDays: p.pausedDays })) };
    expect(monthLines(leave, '2026-12', units, 5, true)[0]?.detail).toBe('50% allocated · 10 of the 12 working days they are available (20 in the month) · 5 days of work');
  });
});

describe('what a changed allocation says (OWN-D141, OWN-D123)', () => {
  const cell = (personId: string, name: string, ym: string, before: number, after: number): LoadImpact['changedCells'][number] => ({ rowKey: personId, personId, name, ym, before, after, delta: after - before, bandBefore: 'full', bandAfter: 'light', overBefore: false, overAfter: false, availableDaysAfter: 20 });
  const impact = (over: Partial<LoadImpact>): LoadImpact => ({ months: ['2026-12', '2027-01'], changedCells: [], overAllocatedBefore: [], overAllocatedAfter: [], ...over });
  const avery = { id: 'one', name: 'Avery' };

  it('OWN-D141-AC-01 names this person\'s months and counts the other people', () => {
    expect(ownLoadSentences(impact({ changedCells: [cell('two', 'Blake', '2026-12', 10, 20), cell('one', 'Avery', '2026-12', 120, 95), cell('two', 'Blake', '2027-01', 1, 2)] }), avery)).toEqual(['Load: Avery Dec 26 120% → 95%', 'The load of 1 other person changes too']);
    expect(ownLoadSentences(impact({}), avery)).toEqual(['No load changes for Avery']);
  });

  it('OWN-D141-AC-01 says when the person stops or starts being over-allocated, by the server\'s own list', () => {
    expect(ownLoadSentences(impact({ overAllocatedBefore: ['one', 'two'], overAllocatedAfter: ['two'] }), avery)).toContain('Avery is no longer over-allocated');
    expect(ownLoadSentences(impact({ overAllocatedAfter: ['one'] }), avery)).toContain('Avery becomes over-allocated');
    expect(ownLoadSentences(impact({ overAllocatedBefore: ['one'], overAllocatedAfter: ['one'] }), avery)).toEqual(['No load changes for Avery']);
    // owner 2026-12-30: over-allocated in a far month before and after; a month gained or lost is still said
    const both = { overAllocatedBefore: ['one'], overAllocatedAfter: ['one'] };
    const month = (ym: string, overBefore: boolean, overAfter: boolean) => ({ ...cell('one', 'Avery', ym, 100, 120), overBefore, overAfter });
    expect(ownLoadSentences(impact({ ...both, changedCells: [month('2027-01', false, true)] }), avery)).toContain('Avery becomes over-allocated in more months');
    expect(ownLoadSentences(impact({ ...both, changedCells: [month('2027-01', true, false)] }), avery)).toContain('Avery is over-allocated in fewer months');
    expect(ownLoadSentences(impact({ ...both, changedCells: [month('2027-01', true, false), month('2027-02', false, true)] }), avery)).toContain('Avery is over-allocated in other months');
  });

  it('OWN-D141-AC-01 adds why the table does not show the figures, and nothing without an answer', () => {
    expect(allocationSentences(impact({}), avery, { months: ['2026-12'], filtered: true })).toEqual(['No load changes for Avery', 'The table is filtered by project, so it does not show the new figures']);
    expect(allocationSentences(null, avery, { months: [], filtered: false })).toEqual([]);
  });
});

describe('the open dependencies a person owns (OWN-D169)', () => {
  const row = (id: string): OwnedRow => ({ dependencyId: id, dependencyVersion: 1, title: `Need ${id}`, need: null, needCalculated: false, state: 'nodate' });
  const tracker = { groups: [{ rows: [{ dependencyId: 'd1', projectKey: 'alpha', projectTitle: 'Alpha' }] }] } as unknown as Parameters<typeof withPlaces>[1];

  it('OWN-D169-AC-03 [unit] each links to its row on its project, and stays in the list without a link while the place is not known', () => {
    expect(withPlaces([row('d1'), row('d2')], tracker)).toMatchObject([{ title: 'Need d1', project: 'Alpha', href: '/projects/alpha#project-row-dependency-d1' }, { title: 'Need d2', project: null, href: null }]);
    expect(withPlaces([row('d1')], undefined)).toMatchObject([{ href: null }]);
  });

  it('OWN-D169-AC-04 [unit] the note names them, counts what is over five, says when they could not be read, and is absent when there is none', () => {
    const note = (ids: string[], failed = false) => inactiveNote('Avery', { owned: withPlaces(ids.map(row), tracker), failed });
    expect(note([])).toBeNull();
    expect(inactiveNote('Avery', { owned: null, failed: false })).toBeNull();
    expect(note(['d1'])).toBe('Avery owns 1 open dependency and stays the owner: "Need d1" (Alpha). Give it another owner on the project page.');
    expect(note(['d1', 'd2'])).toBe('Avery owns 2 open dependencies and stays the owner: "Need d1" (Alpha), "Need d2". Give them another owner on the project page.');
    expect(note(Array.from({ length: OWNED_NAMED + 2 }, (_, i) => `x${i}`))).toContain('"Need x4" and 2 more.');
    expect(inactiveNote('Avery', { owned: null, failed: true })).toContain('could not be read');
  });
});
