// OWN-D84: the text of the "Project status" dialog. Synthetic values only; today is Friday 2026-12-04.
import { describe, expect, it } from 'vitest';
import { ALLOWED_FROM } from '@pp/engine/internal';
import { Lifecycle } from '@pp/schema';
import type { Sizing } from './project.ts';
import { STATUSES, closureSentence, dryRun, endSentences, loadSentence, meaning, reach, warningSentences } from './statusInfo.ts';
import type { Status } from './statusInfo.ts';

const TODAY = '2026-12-04';
const project = (over: object = {}) => ({ id: 'prj_1', version: 3, type: 'work' as const, lifecycle: 'active' as Status, startDate: '2026-11-02' as string | null, closure: null, ...over });
const sizing = (over: object = {}): Sizing => ({ type: 'work', taskSum: null, enteredSizeDays: 10, enteredRemainingDays: null, tasks: [], assignments: [{ personId: 'per_1', allocationPercent: 50 }], schedule: { state: 'scheduled', finish: '2027-01-08' }, ...over }) as unknown as Sizing;
type Notes = Parameters<typeof endSentences>[0]['scheduleNotes'];
const notes = (...codes: string[]): Notes => ({ before: 0, after: codes.length, removed: [], added: codes.map((code) => ({ key: code, code, projectId: 'prj_1', projectKey: 'alpha', milestoneId: null, text: code })) });
const moved = (before: string | null, after: string | null, projectId = 'prj_1', projectKey = 'alpha', [hadSchedule, hasSchedule] = [true, true], scheduleNotes = notes()) => ({ finishChanges: [{ projectId, projectKey, before, after, hadSchedule, hasSchedule }], scheduleNotes });
/** The project's own line, with the server's word on whether it had and has a schedule. */
const own = (before: string | null, after: string | null, had: boolean, has: boolean, ...codes: string[]) => moved(before, after, 'prj_1', 'alpha', [had, has], notes(...codes));
const none = { finishChanges: [], scheduleNotes: notes() };
const closure = (outcome: string) => ({ date: '2026-12-01', outcome, kind: 'deferred' as const, previousRank: null });

describe('the project status dialog (OWN-D84)', () => {
  it('lists the six statuses of the schema and says for each what the engine table says', () => {
    expect(STATUSES).toEqual(Lifecycle.options);
    for (const from of STATUSES) for (const to of STATUSES) {
      expect(reach(from, to).state).toBe(from === to ? 'current' : ALLOWED_FROM[to]?.includes(from) ? 'allowed' : 'refused');
      expect(dryRun(project({ lifecycle: from }), to, TODAY) !== null).toBe(reach(from, to).state === 'allowed');
    }
    expect(reach('active', 'proposed').text).toBe('Not allowed from Active. It can be reached from Complete, Deferred or Cancelled.');
    expect(reach('complete', 'cancelled').text).toBe('Not allowed from Complete. It can be reached from Proposed, Active, Paused or Deferred.');
  });
  it('explains an event by its entered dates, a work project by its calculated End date', () => {
    expect(meaning('paused', 'work').join(' ')).toContain('as if it resumes today');
    expect(meaning('paused', 'event').join(' ')).not.toContain('resumes today');
    expect(meaning('active', 'event').join(' ')).toContain('Its dates are the ones entered.');
  });
  it('OWN-D165 [unit] says that people are loaded only once a work project has a schedule; an event always has its dates', () => {
    for (const status of ['proposed', 'active'] as const) expect(meaning(status, 'work')[0]).toContain('its people are loaded once it has a schedule');
    expect(meaning('paused', 'work').join(' ')).toContain('When it resumes its people are loaded again, if it has a schedule.');
    for (const status of ['proposed', 'active', 'paused'] as const) expect(meaning(status, 'event').join(' ')).not.toContain('schedule');
  });
  it('asks the dry run for a closing status with today as the closure date, and not while today is unknown', () => {
    expect(dryRun(project(), 'paused', TODAY)).toEqual([{ op: 'update', entity: 'projects', id: 'prj_1', expectedVersion: 3, data: { lifecycle: 'paused' } }]);
    expect(dryRun(project(), 'complete', TODAY)).toEqual([{ op: 'update', entity: 'projects', id: 'prj_1', expectedVersion: 3, data: { lifecycle: 'complete', closure: { date: TODAY } } }]);
    expect(dryRun(project(), 'complete', '')).toBeNull();
  });
  it('says the End date before and after', () => {
    expect(endSentences(none, project(), 'paused', sizing())).toEqual(['End date: stays 1/8/27.']);
    expect(endSentences(moved('2027-01-08', TODAY), project(), 'complete', sizing())).toEqual(['End date: 1/8/27 → 12/4/26.']);
    expect(endSentences(own('2027-01-08', null, true, false), project(), 'cancelled', sizing())).toEqual(['End date: 1/8/27 → none.']);
    expect(endSentences(own(null, '2027-01-08', false, true), project({ lifecycle: 'cancelled' }), 'active', sizing({ schedule: null }))).toEqual(['End date: none → 1/8/27.']);
    expect(endSentences(none, project({ lifecycle: 'deferred' }), 'cancelled', sizing({ schedule: null }))).toEqual(['End date: none now, and none after.']);
    expect(endSentences(moved('2027-02-01', '2027-02-05', 'prj_2', 'beta'), project(), 'paused', sizing())[1]).toBe('beta End date 2/1/27 → 2/5/27.');
  });
  it('OWN-D169 [unit] never says a stand-in day of another project: it had no End date, would have none any more, or has none on either side', () => {
    const other = (hadSchedule: boolean, hasSchedule: boolean) => endSentences(moved('2027-02-01', '2027-02-05', 'prj_2', 'beta', [hadSchedule, hasSchedule]), project(), 'paused', sizing()).slice(1);
    expect(other(false, true)).toEqual(['beta had no End date; it would end 2/5/27.']);
    expect(other(true, false)).toEqual(['beta would have no End date any more (2/1/27 now).']);
    expect(other(false, false)).toEqual([]);
    expect(other(true, true)).toEqual(['beta End date 2/1/27 → 2/5/27.']);
  });
  it('never shows the stand-in finish of a project with no schedule', () => {
    const open = sizing({ schedule: { state: 'unscheduled', finish: TODAY } });
    expect(endSentences(own(TODAY, null, false, false), project(), 'cancelled', open)).toEqual(['End date: none now, and none after.']);
    expect(endSentences(none, project(), 'paused', open)).toEqual(['End date: no schedule now, and none after.']);
    expect(endSentences(none, project(), 'complete', open)).toEqual(['End date: no schedule → 12/4/26.']);
    expect(endSentences(own(null, TODAY, false, false, 'finish.no_start', 'finish.no_size', 'finish.no_allocation'), project({ lifecycle: 'deferred', startDate: null }), 'active', sizing({ schedule: null, enteredSizeDays: null, assignments: [] }))).toEqual(['End date: none → no schedule (it has no start date, no Scope and no one allocated).']);
  });
  it('OWN-D172-AC-01 [unit] a reopen that leaves the project without a schedule says so by the word of the server, never the day that stands in: its only person is inactive, or allocated without capacity', () => {
    const complete = project({ lifecycle: 'complete' });
    const closed = sizing({ schedule: { state: 'scheduled', finish: '2026-11-02' } }); // Avery is on it with 50%, and inactive
    expect(endSentences(own('2026-11-02', TODAY, true, false, 'finish.no_allocation'), complete, 'active', closed)).toEqual(['End date: 11/2/26 → no schedule (it has no one who can work on it).']);
    expect(endSentences(own(TODAY, TODAY, true, false, 'finish.no_allocation'), complete, 'active', sizing({ schedule: { state: 'scheduled', finish: TODAY } }))).toEqual(['End date: 12/4/26 → no schedule (it has no one who can work on it).']); // on the same day
    expect(endSentences(own('2026-11-02', TODAY, true, false, 'finish.no_allocation'), complete, 'active', sizing({ assignments: [], schedule: { state: 'scheduled', finish: '2026-11-02' } }))).toEqual(['End date: 11/2/26 → no schedule (it has no one allocated).']);
    // the other way round: nobody is allocated and the server has a schedule for it, because its work is done
    expect(endSentences(own('2026-11-02', '2026-11-18', true, true), complete, 'active', sizing({ assignments: [], schedule: { state: 'scheduled', finish: '2026-11-02' } }))).toEqual(['End date: 11/2/26 → 11/18/26.']);
  });
  it('OWN-D172-AC-01 [unit] a planned project that loses or gets its schedule with the status says that too', () => {
    expect(endSentences(own('2027-01-08', TODAY, true, false, 'finish.no_allocation'), project(), 'paused', sizing())).toEqual(['End date: 1/8/27 → no schedule (it has no one who can work on it).']);
    expect(endSentences(own(TODAY, '2027-01-08', false, true), project({ lifecycle: 'paused' }), 'active', sizing({ schedule: { state: 'unscheduled', finish: TODAY } }))).toEqual(['End date: no schedule → 1/8/27.']);
    expect(endSentences(own(TODAY, '2026-12-07', false, false), project({ lifecycle: 'paused' }), 'active', sizing({ schedule: { state: 'unscheduled', finish: TODAY } }))).toEqual(['End date: no schedule now, and none after.']);
  });
  it('says so when the work runs past the planning horizon', () => {
    const far = sizing({ schedule: { state: 'beyond-horizon', finish: null } });
    expect(endSentences(none, project(), 'paused', far)).toEqual(['End date: stays beyond the planning horizon.']);
    expect(endSentences(none, project(), 'cancelled', far)).toEqual(['End date: beyond the planning horizon → none.']);
    expect(endSentences(moved(null, TODAY), project(), 'complete', far)).toEqual(['End date: beyond the planning horizon → 12/4/26.']);
    expect(endSentences(none, project({ lifecycle: 'deferred' }), 'active', sizing({ schedule: null }))).toEqual(['End date: none → beyond the planning horizon.']);
    expect(endSentences(moved('2026-12-01', null), project({ lifecycle: 'complete' }), 'active', sizing({ schedule: { state: 'scheduled', finish: '2026-12-01' } }))).toEqual(['End date: 12/1/26 → beyond the planning horizon.']);
  });
  it('names the people whose load changes, once each', () => {
    const cell = (personId: string, name: string, ym: string, before: number, after: number) => ({ personId, name, ym, before, after });
    expect(loadSentence([{ ...cell('a', 'Avery', '2027-02', 52.63, 110.3), overAfter: true }])).toContain('53% → 110.3%'); // owner 2026-12-30: as in every dialog
    expect(loadSentence([cell('a', 'Avery', '2027-02', 45.06, 45.12)])).toContain('45.06% → 45.12%');
    expect(loadSentence([])).toBe('Load: no one’s load changes.');
    expect(loadSentence([cell('a', 'Avery', '2027-01', 20, 0), cell('a', 'Avery', '2026-12', 45.45, 0), cell('b', 'Blake', '2026-12', 10, 0)])).toBe('Total load changes for 2 people: Avery, Dec 2026 to Jan 2027: most in Dec 2026, 45% → 0%; Blake, Dec 2026: 10% → 0%.');
    expect(loadSentence(Array.from({ length: 7 }, (_, i) => cell(`p${i}`, `P${i}`, '2026-12', 10, 0)))).toContain('and 2 more.');
  });
  it('says what happens to the closure it has', () => {
    expect(closureSentence(project(), 'paused')).toBeNull();
    expect(closureSentence({ closure: closure('Next year') }, 'active')).toBe('The closure date it has now (12/1/26) and its outcome note would be removed.');
    expect(closureSentence({ closure: closure('') }, 'cancelled')).toBe('The closure date it has now (12/1/26) would be replaced.');
  });
  it('puts the warnings in plain words with counts and names', () => {
    const items = {
      tasks: [{ name: 'Build', status: 'in-progress' as const }, { name: 'Plan', status: 'done' as const }],
      milestones: [{ name: 'Cut', kind: 'milestone' as const, status: 'upcoming' as const }, { name: 'Audit', kind: 'deadline' as const, status: 'upcoming' as const }],
      waits: [{ name: 'Vendor', endDate: '2026-12-16' }, { name: 'Past', endDate: '2026-12-01' }],
    };
    const warn = (code: string, params: object, message = 'x') => [{ code, message, severity: 'warning' as const, params }];
    expect(warningSentences(warn('project.closed_with_open_work', { tasks: 1, milestones: 1, waits: 1 }), items, TODAY)).toEqual(['Still open: 1 task not done ("Build"), 1 milestone not done ("Cut") and 1 wait that ends after the closure date ("Vendor").']);
    expect(warningSentences(warn('project.has_dependents', { count: 1, dependents: 'Beta ("Data feed")' }), items, TODAY)).toEqual(['1 open dependency of another project waits on this project: Beta ("Data feed").']);
    expect(warningSentences([...warn('other', {}, 'Dated 2027-01-08.'), ...warn('other', {}, 'Dated 2027-01-08.')], items, TODAY)).toEqual(['Dated 1/8/27.']);
  });
});
