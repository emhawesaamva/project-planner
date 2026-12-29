// R3-FLUENT (OWN-D138, UI-708): shift dates. The dates are worked out by hand. 2/15/27 (Mon) is a holiday; so are 12/25/26 and 1/1/27. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { planOf, readShiftDays, resultLines, shiftPlan, shiftSaid, validateShift } from './shift.ts';
import type { ShiftItems, ShiftProject, ShiftValues } from './shift.ts';

const work = (patch: Partial<ShiftProject> = {}): ShiftProject => ({ id: 'p1', version: 3, key: 'alpha', title: 'Alpha', type: 'work', lifecycle: 'active', startDate: '2027-02-01', finishDate: null, ...patch });
const milestone = (id: string, date: string | null, patch: Partial<ShiftItems['milestones'][number]> = {}) => ({ id, version: 1, projectId: 'p1', kind: 'milestone' as const, name: id, date, status: 'upcoming' as const, ...patch });
const wait = (id: string, startDate: string, endDate: string) => ({ id, version: 2, projectId: 'p1', name: id, startDate, endDate });
const none: ShiftItems = { milestones: [], waits: [] };
const dates = { today: '2026-12-04', fiscalYearStartMonth: 10 };
const typed = (patch: Partial<ShiftValues>): ShiftValues => ({ from: '2/15/27', days: '5', direction: 'later', ...patch }) as ShiftValues;
const moved = (projects: ShiftProject[], items: ShiftItems, from: string, days: number) => shiftPlan(projects, items, from, days, dates.today).moves.map((move) => [move.what, move.before, move.after]);

describe('R3-FLUENT shift', () => {
  it('OWN-D140 [unit] exactly what is dated on or after the day moves; an earlier date, an undated milestone, a done one and a deadline stay, and the deadline is listed', () => {
    const items: ShiftItems = {
      milestones: [milestone('before', '2027-02-12'), milestone('on', '2027-02-16'), milestone('late', '2027-02-24'), milestone('undated', null), milestone('done', '2027-02-24', { status: 'done' }), milestone('contract', '2027-03-31', { kind: 'deadline' })],
      waits: [wait('audit', '2027-02-22', '2027-02-26')],
    };
    const plan = shiftPlan([work()], items, '2027-02-16', 5, dates.today);
    expect(plan.operations).toEqual([
      { op: 'update', entity: 'milestones', id: 'on', expectedVersion: 1, data: { date: '2027-02-23' } },
      { op: 'update', entity: 'milestones', id: 'late', expectedVersion: 1, data: { date: '2027-03-03' } },
      { op: 'update', entity: 'waits', id: 'audit', expectedVersion: 2, data: { startDate: '2027-03-01' } },
    ]);
    expect(plan.kept.map((one) => one.name)).toEqual(['contract']);
  });

  it('OWN-D140 [unit] a start date moves alone (`carry: false`): the milestone dated before the day is not carried with it', () => {
    const plan = shiftPlan([work({ startDate: '2027-02-16' })], { milestones: [milestone('early', '2027-02-10')], waits: [] }, '2027-02-15', 1, dates.today);
    expect(plan.operations).toEqual([{ op: 'update', entity: 'projects', id: 'p1', expectedVersion: 3, data: { startDate: '2027-02-17', carry: false } }]);
  });

  it('OWN-D140 [unit] weekends and holidays are skipped both ways, and a date on one snaps to a working day first', () => {
    expect(moved([work()], { milestones: [milestone('m', '2027-02-12')], waits: [] }, '2027-02-10', 1)).toEqual([['Milestone "m"', '2027-02-12', '2027-02-16']]); // Fri, over the weekend and the holiday
    expect(moved([work()], { milestones: [milestone('m', '2027-02-17')], waits: [] }, '2027-02-10', -2)).toEqual([['Milestone "m"', '2027-02-17', '2027-02-12']]);
    expect(moved([work()], { milestones: [milestone('m', '2027-02-20')], waits: [] }, '2027-02-10', 5)).toEqual([['Milestone "m"', '2027-02-20', '2027-03-01']]); // a Saturday counts as Mon 2/22
  });

  it('OWN-D140 [unit] a wait that is over stays, also when its dates are after the day; one under way that began on or after it moves', () => {
    const items = { milestones: [], waits: [wait('over', '2026-11-16', '2026-11-20'), wait('now', '2026-12-01', '2026-12-10')] };
    expect(moved([work({ startDate: '2026-10-01' })], items, '2026-11-02', 1)).toEqual([['Wait "now"', '2026-12-01', '2026-12-02']]);
  });

  it('OWN-D140 [unit] an event: its start and End date are named one by one; only the End date moves when the day lies inside it', () => {
    const event = work({ type: 'event', startDate: '2027-03-01', finishDate: '2027-03-05' });
    expect(shiftPlan([event], none, '2027-02-15', 5, dates.today).operations[0]).toMatchObject({ data: { startDate: '2027-03-08', finishDate: '2027-03-12', carry: false } });
    expect(shiftPlan([event], none, '2027-03-02', 5, dates.today).operations[0]).toEqual({ op: 'update', entity: 'projects', id: 'p1', expectedVersion: 3, data: { finishDate: '2027-03-12' } });
  });

  it('OWN-D140 [unit] several projects are one list; a closed one is left alone', () => {
    const projects = [work({ startDate: '2027-02-16' }), work({ id: 'p2', title: 'Beta', startDate: '2027-02-17' }), work({ id: 'p3', title: 'Old', lifecycle: 'complete', startDate: '2027-02-17' })];
    expect(shiftPlan(projects, none, '2027-02-15', 1, dates.today).moves.map((move) => move.project)).toEqual(['Alpha', 'Beta']);
  });

  it('OWN-D140 [unit] what is typed: a whole number of days, a day, and something to move; too many records for one change set are refused before anything is sent', () => {
    expect(readShiftDays(typed({ days: '5' }))).toBe(5);
    expect(readShiftDays(typed({ days: '5', direction: 'earlier' }))).toBe(-5);
    for (const days of ['', '0', '-3', '1.5', '1306', 'x']) expect(readShiftDays(typed({ days })), days).toBeNull();
    expect(validateShift(typed({ days: '' }), [work()], none, dates).days).toContain('from 1 to 1305');
    expect(validateShift(typed({}), [work()], none, dates).from).toBe('Nothing that can move is dated on or after 2/15/27.');
    expect(validateShift(typed({ from: 'soon' }), [work()], none, dates).from).toBeDefined();
    const many = { milestones: Array.from({ length: 501 }, (_, at) => milestone(`m${at}`, '2027-03-01')), waits: [] };
    expect(validateShift(typed({}), [work()], many, dates).from).toContain('501 records; one change holds at most 500');
    expect(planOf(typed({ days: '' }), [work()], many, dates)).toBeNull();
  });

  it('OWN-D140 [unit] the result is the server’s: End dates by title, calculated milestones that follow, needed-by dates; an event’s own End date is not said twice', () => {
    const change = (projectId: string, before: string, after: string) => ({ projectId, projectKey: projectId, before, after });
    const lines = resultLines({
      impact: {
        finishChanges: [change('p1', '2027-02-26', '2027-03-05'), change('e1', '2027-03-05', '2027-03-12'), change('other', '2027-04-01', '2027-04-02')] as never,
        milestoneChanges: [{ name: 'Tested', dateBefore: null, dateAfter: null, plannedDateBefore: '2027-02-18', plannedDateAfter: '2027-02-25' }] as never,
      },
      sideEffects: [{ entity: 'dependencies', id: 'd1', field: 'needBy', before: '2027-02-17', after: '2027-02-24' }] as never,
      warnings: [{ message: 'The wait "x" ends on 2027-02-01.' }],
    }, [work(), work({ id: 'e1', type: 'event' })]);
    expect(lines).toEqual(['End date of Alpha: 2/26/27 → 3/5/27.', 'End date of other: 4/1/27 → 4/2/27.', 'Calculated milestone "Tested" follows: 2/18/27 → 2/25/27.', '1 needed-by date set to a milestone\'s date follows it.', 'The wait "x" ends on 2/1/27.']);
    expect(resultLines({ impact: { finishChanges: [], milestoneChanges: [] }, sideEffects: [], warnings: [] }, [work()])).toEqual(['No other End date moves.']);
    expect(shiftSaid({ operations: [], kept: [], moves: [{}, {}, {}] as never }, -1)).toBe('3 dates moved 1 working day earlier.');
  });

  it('OWN-D163-AC-12 [unit] work that ends later while the End date stays is said once, straight after the End dates', () => {
    const works = [{ projectId: 'p1', projectKey: 'alpha', before: '2027-02-12', after: '2027-02-19', endDate: '2027-02-24', workingDaysLeft: 3 }];
    expect(resultLines({ impact: { finishChanges: [], milestoneChanges: [], workEndChanges: works }, sideEffects: [], warnings: [] }, [work()]))
      .toEqual(['No other End date moves.', 'Alpha: the work ends 2/12/27 → 2/19/27, with 3 working days left before the End date moves.']);
  });

  it('OWN-D169-AC-10 [unit] Shift dates never says a day that stands in for an End date', () => {
    const standIn = (hadSchedule: boolean, hasSchedule: boolean) => ({ impact: { finishChanges: [{ projectId: 'p1', projectKey: 'alpha', before: '2027-01-04', after: '2027-01-15', hadSchedule, hasSchedule }], milestoneChanges: [] }, sideEffects: [], warnings: [] });
    expect(resultLines(standIn(false, false), [work()])).toEqual(['No other End date moves.']);
    expect(resultLines(standIn(false, true), [work()])).toEqual(['Alpha had no End date; it would end 1/15/27.']);
    expect(resultLines(standIn(true, false), [work()])).toEqual(['Alpha would have no End date any more (1/4/27 now).']);
  });

  it('OWN-D174-AC-08 [unit] an End date that goes beyond the planning horizon, or comes back from there, is said as that', () => {
    const lines = (before: string | null, after: string | null) => resultLines({ impact: { finishChanges: [{ projectId: 'p1', projectKey: 'alpha', before, after, hadSchedule: true, hasSchedule: true }], milestoneChanges: [] }, sideEffects: [], warnings: [] }, [work()]);
    expect(lines('2027-01-25', null)).toEqual(['End date of Alpha: 1/25/27 → beyond the planning horizon: at this rate its work does not end within five years.']);
    expect(lines(null, '2031-01-15')).toEqual(['End date of Alpha: beyond the planning horizon → 1/15/31.']);
  });

  it('OWN-D174-AC-01 [unit] a project that loses its End date is said once; the work of another that only ends later is still said', () => {
    const works = [
      { projectId: 'p1', projectKey: 'alpha', before: '2027-01-08', after: null, endDate: '2027-03-01', workingDaysLeft: null },
      { projectId: 'p2', projectKey: 'beta', before: '2027-02-12', after: '2027-02-19', endDate: '2027-02-24', workingDaysLeft: 3 },
    ];
    const lost = { projectId: 'p1', projectKey: 'alpha', before: '2027-03-01', after: '2027-03-01', hadSchedule: true, hasSchedule: false };
    expect(resultLines({ impact: { finishChanges: [lost], milestoneChanges: [], workEndChanges: works }, sideEffects: [], warnings: [] }, [work(), work({ id: 'p2', title: 'Beta' })]))
      .toEqual(['Alpha would have no End date any more (3/1/27 now).', 'Beta: the work ends 2/12/27 → 2/19/27, with 3 working days left before the End date moves.']);
    // more than are named: the count leaves them out too
    const many = ['p1', 'p2', 'p3', 'p4'].map((id) => ({ ...lost, projectId: id, projectKey: id }));
    expect(resultLines({ impact: { finishChanges: many, milestoneChanges: [], workEndChanges: many.map(({ projectId, projectKey }) => ({ ...works[0], projectId, projectKey })) as never }, sideEffects: [], warnings: [] }, [])).toHaveLength(4);
  });
});
