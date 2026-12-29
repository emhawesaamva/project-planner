import { describe, expect, it } from 'vitest';
import { addDays, fromDayNumber, dayNumber, isWeekday, monthIndex, weekdays, weekdaysInMonth } from '../../src/index.ts';

/** The day-by-day count the closed form must equal (BR-WEEKDAYS-3), built from `isWeekday` only (the literal holiday dates are in own/holidays.test.ts). */
function bruteForce(start: string, finish: string): number {
  let count = 0;
  for (let n = dayNumber(start); n <= dayNumber(finish); n += 1) if (isWeekday(fromDayNumber(n))) count += 1;
  return count;
}

describe('BR-WEEKDAYS', () => {
  it('P05-AC-01 [unit] BR-WEEKDAYS goldens and the property closed form = day by day; the QA-208 anchors 17, 78, 54, 59 and 25 (OWN-D99: the holidays are left out; 18, 85, 60, 65 and 25 before)', () => {
    // QA-208 anchors
    expect(weekdays('2027-02-01', '2027-02-24')).toBe(17); // less 02-15
    expect(weekdays('2026-11-02', '2027-02-26')).toBe(78); // less 11-11, 11-26, 11-27, 12-25, 01-01, 01-18, 02-15
    expect(weekdays('2026-11-09', '2027-01-29')).toBe(54);
    expect(weekdays('2026-11-02', '2027-01-29')).toBe(59);
    expect(weekdays('2027-02-25', '2027-03-31')).toBe(25);

    // the BR-WEEKDAYS examples and edge cases
    expect(weekdays('2026-12-04', '2026-12-20')).toBe(11);
    expect(weekdays('2027-01-09', '2027-01-10')).toBe(0);
    expect(weekdays('2027-01-04', '2027-01-15')).toBe(10);
    expect(weekdays('2027-01-09', '2027-01-09')).toBe(0); // a Saturday on its own
    expect(weekdays('2027-01-08', '2027-01-08')).toBe(1); // a Friday on its own
    expect(weekdays('2027-02-24', '2027-02-01')).toBe(0); // inverted, not an error
    expect(weekdays(null, '2027-02-01')).toBe(0);
    expect(weekdays('2027-02-01', null)).toBe(0);
    expect(weekdays('2027-02-30', '2027-03-01')).toBe(0); // not a real day
    expect(weekdays('not a date', '2027-03-01')).toBe(0);
    // month totals
    expect(weekdaysInMonth(monthIndex('2026-12-01'))).toBe(22);
    expect(weekdaysInMonth(monthIndex('2027-01-01'))).toBe(19);
    expect(weekdaysInMonth(monthIndex('2027-02-01'))).toBe(19);
    expect(weekdaysInMonth(monthIndex('2027-03-01'))).toBe(23);
    // leap-year February (BR-ORACLE-12 item 12) and the Sunday-start month (item 13)
    expect(weekdays('2028-02-01', '2028-02-29')).toBe(20);
    expect(weekdaysInMonth(monthIndex('2028-02-01'))).toBe(20);
    expect(weekdaysInMonth(monthIndex('2026-11-01'))).toBe(18);
    // bounds of weekdaysInMonth: a null bound is open, a bound outside the month changes nothing
    expect(weekdaysInMonth(monthIndex('2027-02-01'), '2027-02-15', null)).toBe(9);
    expect(weekdaysInMonth(monthIndex('2027-02-01'), null, '2027-02-24')).toBe(17);
    expect(weekdaysInMonth(monthIndex('2027-02-01'), '2027-01-01', '2027-04-01')).toBe(19);
    expect(weekdaysInMonth(monthIndex('2027-02-01'), '2027-03-01', null)).toBe(0);

    // property over 10 000 pseudo-random ranges (a fixed linear congruential generator, so the run is reproducible)
    let seed = 20_270_201;
    const next = (limit: number): number => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return seed % limit;
    };
    const base = dayNumber('2026-01-01');
    for (let i = 0; i < 10_000; i += 1) {
      const from = fromDayNumber(base + next(1500));
      const to = addDays(from, next(420));
      expect(weekdays(from, to), `${from}..${to}`).toBe(bruteForce(from, to));
    }
  });
});
