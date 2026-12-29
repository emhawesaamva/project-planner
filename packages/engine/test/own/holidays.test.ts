// OWN-D99 (2026-12-23): twelve holidays are non-working days, exactly as weekend days are. The dates below are literals worked out from a calendar, not from
// the implementation. Synthetic names only.
import { describe, expect, it } from 'vitest';
import { addDays, addWorkingDays, computeSchedules, computeLoad, dayNumber, fromDayNumber, isWeekday, isoWeekday, nextWorkingDay, scheduleNotes, weekdays, weekdaysInMonth } from '../../src/index.ts';
import { holidayName, holidaysIn, isWorkingDayNumber, milestonePlannedDates, shiftWorkingDays, waitSpan, workingDayShift } from '../../src/internal.ts';
import { weekdaysBetween } from '../../src/weekdays.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

const HOLIDAYS: Record<number, [string, string][]> = {
  2026: [
    ['2026-01-01', "New Year's Day"], ['2026-01-19', 'Birthday of Martin Luther King, Jr.'], ['2026-02-16', "Washington's Birthday"], ['2026-05-25', 'Memorial Day'],
    ['2026-06-19', 'Juneteenth'], ['2026-07-03', 'Independence Day'], ['2026-09-07', 'Labor Day'], ['2026-10-12', "Indigenous Peoples' Day"],
    ['2026-11-11', 'Veterans Day'], ['2026-11-26', 'Thanksgiving Day'], ['2026-11-27', 'Day After Thanksgiving'], ['2026-12-25', 'Christmas Day'],
  ],
  2027: [
    ['2027-01-01', "New Year's Day"], ['2027-01-18', 'Birthday of Martin Luther King, Jr.'], ['2027-02-15', "Washington's Birthday"], ['2027-05-31', 'Memorial Day'],
    ['2027-06-18', 'Juneteenth'], ['2027-07-05', 'Independence Day'], ['2027-09-06', 'Labor Day'], ['2027-10-11', "Indigenous Peoples' Day"],
    ['2027-11-11', 'Veterans Day'], ['2027-11-25', 'Thanksgiving Day'], ['2027-11-26', 'Day After Thanksgiving'], ['2027-12-24', 'Christmas Day'],
    ['2027-12-31', "New Year's Day"], // of 2028, a Saturday
  ],
  2028: [
    ['2028-01-17', 'Birthday of Martin Luther King, Jr.'], ['2028-02-21', "Washington's Birthday"], ['2028-05-29', 'Memorial Day'],
    ['2028-06-19', 'Juneteenth'], ['2028-07-04', 'Independence Day'], ['2028-09-04', 'Labor Day'], ['2028-10-09', "Indigenous Peoples' Day"],
    ['2028-11-10', 'Veterans Day'], ['2028-11-23', 'Thanksgiving Day'], ['2028-11-24', 'Day After Thanksgiving'], ['2028-12-25', 'Christmas Day'],
  ],
};
const ALL = new Map(Object.values(HOLIDAYS).flat());

const TODAY = '2026-12-14';
const plan = (over: Record<string, unknown> = {}): PlanCalcSnapshot => ({
  projects: [{ id: 'p', key: 'p', name: 'P', title: 'P', type: 'work', lifecycle: 'active', startDate: '2026-12-14', finishDate: null, sizeDays: 10, remainingDays: null, remainingAsOf: null, closure: null, deletedAt: null, version: 1 }],
  tasks: [], milestones: [], waits: [], dependencies: [], events: [],
  assignments: [{ id: 'a', projectId: 'p', personId: 'x', allocationPercent: 100, sortOrder: 1 }],
  people: [{ id: 'x', name: 'Avery', kind: 'team', active: true, capacity: [] }],
  settings: { peopleOrder: ['x'], sizeBands: [{ size: 'S', maxDays: null }], loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], fiscalYearStartMonth: 10, windowMonths: 12, dependencySoonDays: 30, staleDaysDefault: 30, horizonNotes: [] },
  ...over,
}) as unknown as PlanCalcSnapshot;
const finishOf = (snapshot: PlanCalcSnapshot, today = TODAY): string | null | undefined => computeSchedules(snapshot, today)['p']?.finish;

describe('OWN-D99 the holidays', () => {
  it('OWN-D99 [unit] every holiday of 2026, 2027 and 2028 falls on its day, observed days included, and no other day is one', () => {
    for (const [year, list] of Object.entries(HOLIDAYS)) expect(holidaysIn(Number(year)), year).toEqual(list.map(([date, name]) => ({ date, name })));
    for (let n = dayNumber('2026-01-01'); n <= dayNumber('2028-12-31'); n += 1) {
      const date = fromDayNumber(n);
      expect(holidayName(date), date).toBe(ALL.get(date) ?? null);
      expect(isWeekday(date), date).toBe(isoWeekday(date) <= 5 && !ALL.has(date));
      expect(isWorkingDayNumber(n), date).toBe(isWeekday(date));
    }
  });

  it('OWN-D99 [unit] a fixed date on a Saturday is observed the Friday before and on a Sunday the Monday after; the date itself is then only a weekend day', () => {
    for (const [actual, observed] of [
      ['2026-07-04', '2026-07-03'], ['2027-06-19', '2027-06-18'], ['2027-12-25', '2027-12-24'], ['2028-01-01', '2027-12-31'], ['2028-11-11', '2028-11-10'], // Saturdays
      ['2027-07-04', '2027-07-05'], ['2022-06-19', '2022-06-20'], ['2022-12-25', '2022-12-26'], ['2023-01-01', '2023-01-02'], ['2029-11-11', '2029-11-12'], // Sundays
    ] as const) {
      expect(holidayName(actual), actual).toBeNull();
      expect(holidayName(observed), observed).not.toBeNull();
      expect(isWeekday(observed), observed).toBe(false);
    }
    expect(holidayName('2028-06-19')).toBe('Juneteenth'); // a Monday, as it is
    expect(holidayName('not a date')).toBeNull();
  });

  it('OWN-D99 [unit] counts leave the holidays out: Thanksgiving week has 3 working days, November 2026 has 18 and December 22', () => {
    expect(weekdays('2026-11-23', '2026-11-27')).toBe(3);
    expect(weekdays('2026-12-25', '2026-12-25')).toBe(0);
    const months = [[2026, 11, 18], [2026, 12, 22], [2027, 1, 19], [2027, 2, 19], [2027, 3, 23], [2027, 5, 20], [2027, 12, 21], [2028, 1, 20]] as const;
    for (const [year, month, count] of months) expect(weekdaysInMonth(year * 12 + month - 1), `${year}-${month}`).toBe(count);
  });

  it('OWN-D99 [unit] the closed form agrees with a count day by day, for every start in a year and a half and spans up to four years', () => {
    const working = (n: number): boolean => { const date = fromDayNumber(n); return isoWeekday(date) <= 5 && !ALL.has(date); };
    const base = dayNumber('2026-01-01');
    const end = dayNumber('2028-12-31');
    const upTo = [0];
    for (let n = base; n <= end; n += 1) upTo.push((upTo.at(-1) as number) + (working(n) ? 1 : 0));
    for (let from = base; from <= base + 550; from += 1) {
      for (let to = from - 1; to <= end; to += to - from < 40 ? 1 : 13) expect(weekdaysBetween(from, to)).toBe((upTo[to - base + 1] as number) - (upTo[from - base] as number));
    }
    // other years, against the day test the walks use
    for (const [a, b] of [['2000-01-01', '2004-12-31'], ['2010-12-30', '2012-01-02'], ['2095-03-01', '2099-12-31']] as const) {
      let count = 0;
      for (let n = dayNumber(a); n <= dayNumber(b); n += 1) if (isWorkingDayNumber(n)) count += 1;
      expect(weekdays(a, b), a).toBe(count);
    }
  });

  it('OWN-D99 [unit] walking forward and back skips a holiday, also one beside a weekend', () => {
    expect(nextWorkingDay('2026-12-25')).toBe('2026-12-28');
    expect(nextWorkingDay('2026-11-26')).toBe('2026-11-30');
    expect(nextWorkingDay('2027-01-16')).toBe('2027-01-19'); // Saturday, Sunday, the holiday on Monday
    expect(addWorkingDays('2026-12-24', 1)).toBe('2026-12-28');
    expect(shiftWorkingDays('2026-12-28', -1)).toBe('2026-12-24');
    expect(shiftWorkingDays('2026-12-24', 5)).toBe('2027-01-04');
    expect(shiftWorkingDays('2027-01-04', -5)).toBe('2026-12-24');
    expect(workingDayShift('2026-12-24', '2027-01-04')).toBe(5);
    expect(workingDayShift('2027-01-04', '2026-12-24')).toBe(-5);
  });

  it('OWN-D99 [unit] a wait covers its working days: it starts after a holiday and runs past the ones inside it, whatever its length', () => {
    expect(waitSpan('2026-12-21', 5)).toMatchObject({ firstDay: '2026-12-21', endDate: '2026-12-28' });
    expect(waitSpan('2026-12-25', 1)).toMatchObject({ firstDay: '2026-12-28', endDate: '2026-12-28' });
    expect(waitSpan('2027-01-18', 2)).toMatchObject({ firstDay: '2027-01-19', endDate: '2027-01-20' });
    for (const start of ['2026-11-02', '2026-12-18', '2026-12-24', '2027-12-30']) {
      let day = nextWorkingDay(start);
      for (let days = 1; days <= 270; days += 1) {
        expect(waitSpan(start, days)?.endDate, `${start} ${days}`).toBe(day);
        day = nextWorkingDay(addDays(day, 1));
      }
    }
  });
});

describe('OWN-D99 the plan', () => {
  it('OWN-D99 [unit] the End date and a planned milestone date walk over Christmas and New Year\'s Day', () => {
    expect(finishOf(plan())).toBe('2026-12-28'); // Dec 14-18, 21-24, 28
    const twenty = plan({ projects: [{ ...plan().projects[0], sizeDays: 15 }] });
    expect(finishOf(twenty)).toBe('2027-01-05'); // ... 28-31, Jan 4, 5
    expect(computeSchedules(twenty, TODAY)['p']?.durationWorkingDays).toBe(15);
    expect(finishOf(plan({ waits: [{ id: 'w', projectId: 'p', name: 'W', startDate: '2026-12-21', days: 5 }] }))).toBe('2027-01-05'); // the wait takes Dec 21-24 and 28
    const tasks = plan({ tasks: [{ id: 't', projectId: 'p', name: 'T', effortDays: 10, status: 'not-started', sortOrder: 1, milestoneId: 'm', actualFinish: null }], milestones: [{ id: 'm', projectId: 'p', name: 'M', kind: 'milestone', number: 1, date: null, status: 'upcoming', deadlineType: null }] });
    expect(milestonePlannedDates(tasks, TODAY, 'p')).toEqual({ m: '2026-12-28' });
    expect(computeSchedules(plan(), '2026-12-25')['p']?.anchor).toBe('2026-12-28'); // read on a holiday, the work begins the next working day
  });

  it('OWN-D99 [unit] a month\'s load and available days leave the holiday out: a full month at 100% is 100%', () => {
    const load = computeLoad(plan({ projects: [{ ...plan().projects[0], startDate: '2026-12-01', sizeDays: 60 }] }), '2026-12-01');
    expect(load.rows[0]?.allocated[0]).toBeCloseTo(100, 9);
    expect(load.rows[0]?.availableDays[0]).toBe(22);
    expect(load.contributions[0]).toMatchObject({ activeDays: 22, weekdays: 22 });
  });

  it('OWN-D99 [unit] an entered milestone date on a holiday raises the note a weekend date raises, and says which holiday', () => {
    const on = (date: string) => scheduleNotes(plan({ milestones: [{ id: 'm', projectId: 'p', name: 'M', kind: 'milestone', number: 1, date, status: 'upcoming', deadlineType: null }] }), TODAY).filter((n) => n.code === 'milestone.on_weekend');
    expect(on('2027-01-18')).toEqual([{ code: 'milestone.on_weekend', projectId: 'p', personId: null, milestoneId: 'm', text: 'P milestone 1 (M): 2027-01-18 is a holiday (Birthday of Martin Luther King, Jr.)', params: { date: '2027-01-18', weekday: 'Monday', holiday: 'Birthday of Martin Luther King, Jr.' } }]);
    expect(on('2027-01-16')[0]?.text).toBe('P milestone 1 (M): 2027-01-16 is a Saturday');
    expect(on('2027-01-19')).toEqual([]);
  });
});
