import { describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules, finishChanges, scheduleNotes, sizeBreakdown } from '../../src/index.ts';
import { validateWait, waitIntervals, waitSpan } from '../../src/internal.ts';
import type { CalcWait, PlanCalcSnapshot } from '../../src/calc-types.ts';

// OWN-D25 (wait tasks): synthetic data only. Project P starts Monday 2027-02-01, is sized 10 days and has one person at 100 % of a full week, so the rate is 1 day per
// working day and the effort finish is Friday 2027-02-12 (10 working days). Today is Friday 2027-01-15 unless a case says otherwise.
const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: ['per_a', 'per_b'],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const project = (over: Record<string, unknown> = {}) => ({
  id: 'prj_p', key: 'p', title: 'P', type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-02-01', finishDate: null, sizeDays: 10, remainingDays: 10, ...over,
});
const wait = (id: string, startDate: string, days: number, projectId = 'prj_p'): CalcWait & { name: string } => ({ id, projectId, startDate, days, name: `Wait ${id}` });
const plan = (waits: CalcWait[], over: Partial<PlanCalcSnapshot> = {}): PlanCalcSnapshot => ({
  settings: SETTINGS as never,
  people: [{ id: 'per_a', name: 'A', capacity: [], kind: 'team' }, { id: 'per_b', name: 'B', capacity: [], kind: 'team' }],
  events: [], projects: [project()] as never, milestones: [], tasks: [],
  assignments: [{ id: 'asg_a', projectId: 'prj_p', personId: 'per_a', allocationPercent: 100, sortOrder: 1 }],
  dependencies: [], waits, ...over,
});
const TODAY = '2027-01-15';
const finishOf = (snapshot: PlanCalcSnapshot, today = TODAY) => computeSchedules(snapshot, today)['prj_p'] as NonNullable<ReturnType<typeof computeSchedules>[string]>;

describe('waitSpan (OWN-D25)', () => {
  it('covers `days` working days from the start', () => {
    expect(waitSpan('2027-02-08', 1)).toMatchObject({ firstDay: '2027-02-08', endDate: '2027-02-08' });
    expect(waitSpan('2027-02-08', 5)).toMatchObject({ firstDay: '2027-02-08', endDate: '2027-02-12' });
    expect(waitSpan('2027-02-08', 6)).toMatchObject({ endDate: '2027-02-16' }); // Mon 02-15 is a holiday (OWN-D99)
    expect(waitSpan('2027-02-10', 5)).toMatchObject({ endDate: '2027-02-17' }); // across a weekend and the holiday
    expect(waitSpan('2027-02-08', 10)).toMatchObject({ endDate: '2027-02-22' });
  });
  it('starts on the next working day when the start is a weekend day', () => {
    expect(waitSpan('2027-02-06', 3)).toMatchObject({ firstDay: '2027-02-08', endDate: '2027-02-10' }); // Saturday
    expect(waitSpan('2027-02-07', 1)).toMatchObject({ firstDay: '2027-02-08', endDate: '2027-02-08' }); // Sunday
  });
  it('refuses a count that is not a whole number of 1 or more', () => {
    expect(waitSpan('2027-02-08', 0)).toBeNull();
    expect(waitSpan('2027-02-08', 1.5)).toBeNull();
  });
  it('merges overlapping and touching waits so a day counts once', () => {
    expect(waitIntervals([wait('a', '2027-02-08', 5), wait('b', '2027-02-10', 5), wait('c', '2027-02-17', 1)])).toEqual([{ from: waitSpan('2027-02-08', 1)?.firstNumber, to: waitSpan('2027-02-17', 1)?.endNumber }]);
    expect(waitIntervals([wait('a', '2027-02-08', 5), wait('b', '2027-02-15', 5)])).toHaveLength(2); // the weekend between them is not a wait day
  });
  it('validates the entered values', () => {
    const codes = (days: number, start = '2027-02-08', kind = 'work', name = 'x') => validateWait({ id: 'w', projectId: 'p', name, startDate: start, days }, { projectKind: kind }).map((i) => i.code);
    expect(codes(5)).toEqual([]);
    expect(codes(0)).toEqual(['wait.days_invalid']);
    expect(codes(2.5)).toEqual(['wait.days_invalid']);
    expect(codes(1306)).toEqual(['wait.days_invalid']);
    expect(codes(5, '2027-02-30')).toEqual(['wait.date_invalid']);
    expect(codes(5, '2027-02-08', 'event')).toEqual(['wait.on_event_project']);
    expect(codes(5, '2027-02-08', 'work', ' ')).toEqual(['wait.name_required']);
    expect(codes(100, '2099-12-01')).toEqual(['wait.end_out_of_range']);
  });
});

describe('the End date with waits (OWN-D25, BR-FINISH-5)', () => {
  it('has no effect without a wait', () => {
    expect(finishOf(plan([]))).toMatchObject({ finish: '2027-02-12', effortFinish: '2027-02-12', driver: 'effort', waitDays: 0, lastWaitEnd: null });
  });
  it('moves the End date by exactly the wait working days when the wait is in the middle of the work', () => {
    const s = finishOf(plan([wait('a', '2027-02-04', 5)])); // Thu 02-04 .. Wed 02-10
    expect(s).toMatchObject({ effortFinish: '2027-02-22', finish: '2027-02-22', driver: 'effort', waitDays: 5, lastWaitEnd: '2027-02-10', durationWorkingDays: 15 });
  });
  it('counts a wait across a weekend in working days', () => {
    expect(finishOf(plan([wait('a', '2027-02-04', 4)]))).toMatchObject({ finish: '2027-02-19' }); // 02-04, 05, 08, 09
  });
  it('starts a wait that begins on a weekend on the next working day', () => {
    expect(finishOf(plan([wait('a', '2027-02-06', 3)]))).toMatchObject({ finish: '2027-02-18', lastWaitEnd: '2027-02-10' });
  });
  it('ignores a wait wholly in the past', () => {
    const s = finishOf(plan([wait('a', '2027-01-04', 5)], {}), '2027-02-08'); // today Mon 02-08; 3 days of work done is not modelled: remaining stays 10
    const without = finishOf(plan([]), '2027-02-08');
    expect(s.finish).toBe(without.finish);
    expect(s.waitDays).toBe(0);
  });
  it('costs a wait in progress only its remaining days and starts work on the day after it', () => {
    const snapshot = plan([wait('a', '2027-02-08', 5)]); // Mon 02-08 .. Fri 02-12
    const s = finishOf(snapshot, '2027-02-10'); // today Wed: 3 wait days remain (10, 11, 12)
    expect(s).toMatchObject({ anchor: '2027-02-16', effortFinish: '2027-03-01', finish: '2027-03-01', waitDays: 3 });
    expect(s.ratePerDay).toBeCloseTo(1, 9);
    expect(finishOf(plan([]), '2027-02-10')).toMatchObject({ finish: '2027-02-24' });
  });
  it('counts overlapping waits once', () => {
    const s = finishOf(plan([wait('a', '2027-02-04', 5), wait('b', '2027-02-08', 5)])); // union 02-04 .. 02-12: 7 working days
    expect(s).toMatchObject({ finish: '2027-02-24', waitDays: 7, lastWaitEnd: '2027-02-12' });
  });
  it('holds the End date until a wait that ends after the work, and reports the wait as the driver', () => {
    const s = finishOf(plan([wait('a', '2027-03-01', 10)])); // Mon 03-01 .. Fri 03-12
    expect(s).toMatchObject({ effortFinish: '2027-02-12', finish: '2027-03-12', driver: 'wait', lastWaitEnd: '2027-03-12', waitDays: 10, durationWorkingDays: 29 });
  });
  it('lets a later milestone win over both, and reads effort on a tie', () => {
    const milestone = { id: 'mil_1', projectId: 'prj_p', kind: 'milestone', number: 1, name: 'M', date: '2027-03-31', deadlineType: null, status: 'upcoming' };
    expect(finishOf(plan([wait('a', '2027-03-01', 10)], { milestones: [milestone] as never }))).toMatchObject({ finish: '2027-03-31', driver: 'milestone', lastWaitEnd: '2027-03-12' });
    const tie = { ...milestone, date: '2027-03-12' };
    expect(finishOf(plan([wait('a', '2027-03-01', 10)], { milestones: [tie] as never }))).toMatchObject({ finish: '2027-03-12', driver: 'milestone' });
    const tieEffort = finishOf(plan([wait('a', '2027-02-08', 5)], { milestones: [{ ...milestone, date: '2027-02-22' }] as never }));
    expect(tieEffort).toMatchObject({ finish: '2027-02-22', driver: 'effort' });
  });
  it('counts both assignments of a person for the whole project, across the wait (one person twice on a project: possible in a plan from before OWN-D128)', () => {
    const assignments = [
      { id: 'asg_a', projectId: 'prj_p', personId: 'per_a', allocationPercent: 50, sortOrder: 1 },
      { id: 'asg_b', projectId: 'prj_p', personId: 'per_a', allocationPercent: 100, sortOrder: 2 },
    ];
    // both count for the whole project: 50% + 100% = 1.5 a day from the start
    // Without the wait: 10 / 1.5 = 6.67, the 7th working day is 02-09 
    expect(finishOf(plan([], { assignments }))).toMatchObject({ finish: '2027-02-09' });
    // a wait on 02-08..02-12: 02-01..02-05 deliver 7.5, the remaining 2.5 take two days from 02-16 (02-15 is a holiday): 02-17
    const s = finishOf(plan([wait('a', '2027-02-08', 5)], { assignments }));
    expect(s.effortFinish).toBe('2027-02-17');
  });
  it('leaves a project with no schedule as it is, and its finish is not moved by waits', () => {
    const noAllocation = plan([wait('a', '2027-03-01', 10)], { assignments: [] });
    expect(finishOf(noAllocation)).toMatchObject({ state: 'unscheduled', missing: ['allocation'], finish: '2027-02-01', driver: null, waitDays: 0 });
    const noStart = plan([wait('a', '2027-03-01', 10)], { projects: [project({ startDate: null })] as never });
    expect(finishOf(noStart)).toMatchObject({ state: 'unscheduled', missing: ['start'] });
  });
  it('shows the effect of a wait in finishChanges', () => {
    const before = computeSchedules(plan([]), TODAY);
    const after = computeSchedules(plan([wait('a', '2027-03-01', 10)]), TODAY);
    expect(finishChanges(before, after)).toEqual([{ projectId: 'prj_p', before: '2027-02-12', after: '2027-03-12' }]);
  });
  it('does not touch size, scope or the band', () => {
    const a = finishOf(plan([]));
    const b = finishOf(plan([wait('a', '2027-02-04', 5)]));
    expect([b.sizeDays, b.remainingDays, b.doneDays, b.sizeBand]).toEqual([a.sizeDays, a.remainingDays, a.doneDays, a.sizeBand]);
  });
  it('lists the waits and reports the rate change at the wait in the size breakdown', () => {
    const breakdown = sizeBreakdown(plan([wait('a', '2027-02-04', 5)]), TODAY, 'prj_p');
    expect(breakdown?.waits).toEqual([{ waitId: 'a', name: 'Wait a', startDate: '2027-02-04', days: 5, firstDay: '2027-02-04', endDate: '2027-02-10' }]);
    expect(breakdown?.rateChangesOn).toBe('2027-02-04');
  });
});

describe('load with waits (OWN-D25, BR-LOAD)', () => {
  // February 2027 has 19 working days (02-15 is a holiday). With the person at 100 %, an unpaused month reads 100 % of the days the project runs.
  const load = (waits: CalcWait[], over: Partial<PlanCalcSnapshot> = {}) => computeLoad(plan(waits, over), TODAY, { fromMonth: '2027-01', toMonth: '2027-04' });
  const cell = (result: ReturnType<typeof load>, person: string, month: string) => {
    const i = result.months.findIndex((m) => m.start.startsWith(month));
    const row = result.rows.find((r) => r.personId === person);
    return { allocated: row?.allocated[i], workDays: row?.workDays[i], assigned: row?.assigned[i] };
  };
  it('pauses a month partly: the days of the wait claim nothing', () => {
    const free = load([]);
    const paused = load([wait('a', '2027-02-04', 5)]); // 5 of the 15 working days February holds up to the End date 02-22 are paused
    expect(cell(free, 'per_a', '2027-02').workDays).toBeCloseTo(10, 9);
    expect(cell(paused, 'per_a', '2027-02').workDays).toBeCloseTo(10, 9); // the End date moved by the same 5 days: still 10 days of work in total
    expect(cell(paused, 'per_a', '2027-02').allocated).toBeCloseTo((100 * 15 - 100 * 5) / 19, 9); // 10 active days of 19 working days
    expect(paused.pauses).toEqual([{ projectId: 'prj_p', key: 'per_a', monthIndex: paused.months[1]?.index, assignmentId: 'asg_a', pausedDays: 5 }]);
  });
  it('pauses a month fully: nothing is claimed and the person stays assigned', () => {
    // wait 03-01..03-12 holds the End date to 03-12; the effort is done on 02-12: March is claimed only on the days the wait does not cover
    const paused = load([wait('a', '2027-03-01', 10)]);
    const march = cell(paused, 'per_a', '2027-03');
    expect(march.allocated).toBeCloseTo(0, 9);
    expect(march.assigned).toBe(true);
    expect(paused.pauses.find((p) => p.monthIndex === paused.months[2]?.index)).toMatchObject({ pausedDays: 10 });
  });
  it('stops the load when the work is done if a later wait holds the End date (OWN-D27, BR-LOAD-W2; kept by OWN-D38 as the wait case of BR-LOAD-W3)', () => {
    // effort ends Fri 02-12; the wait 03-01..03-12 holds the End date: 02-16..02-26 are neither work nor wait, and claim nothing
    const held = load([wait('a', '2027-03-01', 10)]);
    const free = load([]);
    const feb = cell(held, 'per_a', '2027-02');
    expect(feb.workDays).toBeCloseTo(10, 9); // 02-01..02-12 only
    expect(feb.allocated).toBeCloseTo((100 * 10) / 19, 9);
    expect(feb.allocated).toBeCloseTo(cell(free, 'per_a', '2027-02').allocated as number, 9); // the same as with no wait at all
    expect(held.pauses.find((p) => p.monthIndex === held.months[1]?.index)).toMatchObject({ pausedDays: 9 }); // 02-16..02-26
    expect(cell(held, 'per_a', '2027-03').workDays ?? 0).toBeCloseTo(0, 9);
  });
  it('a milestone between the work and the wait carries no load: the people stop where the work ends (OWN-D38, BR-LOAD-W3)', () => {
    // before OWN-D38 the load ran on to the milestone (02-19): 15 days in February and 02-22..02-26 paused. Now the 10 days of work end on 02-12 and every
    // later day up to the End date (03-12) is idle, exactly as without the milestone
    const milestone = { id: 'mil_1', projectId: 'prj_p', kind: 'milestone', number: 1, name: 'M', date: '2027-02-19', deadlineType: null, status: 'upcoming' };
    const held = load([wait('a', '2027-03-01', 10)], { milestones: [milestone] as never });
    const plain = load([wait('a', '2027-03-01', 10)]);
    expect(cell(held, 'per_a', '2027-02').workDays).toBeCloseTo(10, 9); // 02-01..02-12 (15 before)
    expect(held.pauses.find((p) => p.monthIndex === held.months[1]?.index)).toMatchObject({ pausedDays: 9 }); // 02-16..02-26 (5 before)
    expect(cell(held, 'per_a', '2027-02')).toEqual(cell(plain, 'per_a', '2027-02'));
    expect(held.pauses).toEqual(plain.pauses);
  });
  it('pauses every person on the project', () => {
    const assignments = [
      { id: 'asg_a', projectId: 'prj_p', personId: 'per_a', allocationPercent: 50, sortOrder: 1 },
      { id: 'asg_b', projectId: 'prj_p', personId: 'per_b', allocationPercent: 50, sortOrder: 2 },
    ];
    const free = load([], { assignments });
    const paused = load([wait('a', '2027-02-04', 5)], { assignments });
    for (const person of ['per_a', 'per_b']) {
      expect(cell(paused, person, '2027-02').allocated).toBeLessThan(cell(free, person, '2027-02').allocated as number + 1e-9 + 100);
      expect(paused.pauses.filter((p) => p.key === person)).toHaveLength(1);
    }
  });
  it('changes nothing for a wait outside the project span', () => {
    const wholly = load([wait('a', '2027-01-04', 5)]); // before the project starts
    const free = load([]);
    expect(wholly.pauses).toEqual([]);
    expect(wholly.rows.map((r) => r.allocated)).toEqual(free.rows.map((r) => r.allocated));
  });
});

describe('the schedule note finish.held_by_wait (OWN-D31)', () => {
  const held = (waits: CalcWait[], over: Partial<PlanCalcSnapshot> = {}) => scheduleNotes(plan(waits, over), TODAY).filter((n) => n.code === 'finish.held_by_wait');
  it('names the wait that holds the End date and both dates', () => {
    expect(held([wait('a', '2027-03-01', 10)])).toEqual([{
      code: 'finish.held_by_wait', projectId: 'prj_p', personId: null, milestoneId: null,
      text: 'P: the End date 2027-03-12 is held by the wait "Wait a"; the work would end on 2027-02-12.', params: { finish: '2027-03-12', waitName: 'Wait a', workEnd: '2027-02-12' },
    }]);
  });
  it('names the wait whose end date is the last, not an earlier one', () => {
    const notes = held([wait('a', '2027-02-15', 2), wait('b', '2027-03-01', 10), wait('c', '2027-02-22', 3)]);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.params).toMatchObject({ waitName: 'Wait b', finish: '2027-03-12' });
  });
  it('reads the work end as the later of the effort finish and the last milestone', () => {
    const milestone = { id: 'mil_1', projectId: 'prj_p', kind: 'milestone', number: 1, name: 'M', date: '2027-02-26', deadlineType: null, status: 'upcoming' };
    expect(held([wait('a', '2027-03-01', 10)], { milestones: [milestone] as never })[0]?.params).toMatchObject({ workEnd: '2027-02-26' });
  });
  it('is not raised without a wait, for a wait inside the work, for a wait that does not hold the End date, or when a milestone is the driver', () => {
    expect(held([])).toEqual([]);
    expect(held([wait('a', '2027-02-04', 5)])).toEqual([]); // the work is pushed out, the wait ends before the End date
    expect(held([wait('a', '2027-02-08', 5)], { milestones: [{ id: 'mil_1', projectId: 'prj_p', kind: 'milestone', number: 1, name: 'M', date: '2027-02-22', deadlineType: null, status: 'upcoming' }] as never })).toEqual([]);
    const late = { id: 'mil_1', projectId: 'prj_p', kind: 'milestone', number: 1, name: 'M', date: '2027-03-31', deadlineType: null, status: 'upcoming' };
    expect(held([wait('a', '2027-03-01', 10)], { milestones: [late] as never })).toEqual([]);
  });
  it('is not raised for a project with no schedule', () => {
    expect(held([wait('a', '2027-03-01', 10)], { projects: [project({ startDate: null })] as never })).toEqual([]);
  });
});
