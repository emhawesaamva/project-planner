// OWN-D99 (2026-12-23): the holidays that are non-working days in the plan, exactly as Saturdays and Sundays are. The list is built in and worked out by
// rule for every year: nothing is stored and nothing can be edited. A fixed-date holiday follows the US federal convention: on a Saturday it is observed
// the Friday before, on a Sunday the Monday after, and the observed day is the non-working one. So every day in here is a Monday to a Friday.
// `dates.ts` imports this file and this file imports `dates.ts`: only functions, nothing is called while either is loaded.
import { dayNumber, fromDayNumber } from './dates.ts';
import type { PlanDate } from './dates.ts';

export interface Holiday { date: PlanDate; name: string }

/** Monday = 1 ... Sunday = 7, of a day number (1970-01-01 was a Thursday). The calendar weekday: a holiday changes nothing here. */
const weekdayOf = (n: number): number => ((((n + 3) % 7) + 7) % 7) + 1;
const numberOf = (year: number, month: number, day: number): number => dayNumber(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);

/** The n-th such weekday of a month. */
function nth(year: number, month: number, weekday: number, n: number): number {
  const first = numberOf(year, month, 1);
  return first + ((weekday - weekdayOf(first) + 7) % 7) + (n - 1) * 7;
}
/** The day a fixed-date holiday is observed on. */
function observed(year: number, month: number, day: number): number {
  const n = numberOf(year, month, day);
  const weekday = weekdayOf(n);
  return weekday === 6 ? n - 1 : weekday === 7 ? n + 1 : n;
}

const newYearsDay = (year: number): number => observed(year, 1, 1);

interface YearDays { from: number; to: number; names: Map<number, string> }
const years = new Map<number, YearDays>();
let latest: YearDays | null = null; // the walks ask for one day after another, so nearly always for the same year

/** The non-working holidays that fall inside one calendar year. The New Year's Day of the next year is one of them when it is observed on December 31. */
function daysOfYear(year: number): YearDays {
  const known = years.get(year);
  if (known !== undefined) return known;
  const from = numberOf(year, 1, 1);
  const to = numberOf(year + 1, 1, 1) - 1;
  const thanksgiving = nth(year, 11, 4, 4);
  const all: [number, string][] = [
    [newYearsDay(year), "New Year's Day"],
    [nth(year, 1, 1, 3), 'Birthday of Martin Luther King, Jr.'],
    [nth(year, 2, 1, 3), "Washington's Birthday"],
    [nth(year, 6, 1, 1) - 7, 'Memorial Day'], // the last Monday of May is a week before the first of June
    [observed(year, 6, 19), 'Juneteenth'],
    [observed(year, 7, 4), 'Independence Day'],
    [nth(year, 9, 1, 1), 'Labor Day'],
    [nth(year, 10, 1, 2), "Indigenous Peoples' Day"],
    [observed(year, 11, 11), 'Veterans Day'],
    [thanksgiving, 'Thanksgiving Day'],
    [thanksgiving + 1, 'Day After Thanksgiving'],
    [observed(year, 12, 25), 'Christmas Day'],
    [newYearsDay(year + 1), "New Year's Day"],
  ];
  const result: YearDays = { from, to, names: new Map(all.filter(([n]) => n >= from && n <= to)) };
  years.set(year, result);
  return result;
}

const yearOf = (n: number): number => Number(fromDayNumber(n).slice(0, 4));

/** The name of the holiday observed on a day number, or null. */
export function holidayOfNumber(n: number): string | null {
  if (!Number.isFinite(n)) return null;
  if (latest === null || n < latest.from || n > latest.to) latest = daysOfYear(yearOf(n));
  return latest.names.get(n) ?? null;
}

/** The name of the holiday observed on a day (`2026-12-25` is `Christmas Day`), or null: a day that is not a holiday, or an ill-formed date. */
export const holidayName = (date: PlanDate): string | null => holidayOfNumber(dayNumber(date));

/** How many holidays lie in the day numbers `from..to`, inclusive. Every one of them is a Monday to a Friday. */
export function holidaysBetween(from: number, to: number): number {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return 0;
  let count = 0;
  for (let year = yearOf(from), last = yearOf(to); year <= last; year += 1) {
    const days = daysOfYear(year);
    if (from <= days.from && days.to <= to) count += days.names.size;
    else for (const n of days.names.keys()) if (n >= from && n <= to) count += 1;
  }
  return count;
}

/** The holidays of one calendar year in date order, on the days they are observed. */
export const holidaysIn = (year: number): Holiday[] => [...daysOfYear(year).names].sort((a, b) => a[0] - b[0]).map(([n, name]) => ({ date: fromDayNumber(n), name }));

/** OWN-D99, the one working-day rule: Monday to Friday and not a holiday. */
export const isWorkingDayNumber = (n: number): boolean => weekdayOf(n) <= 5 && holidayOfNumber(n) === null;

/** The first working day on or after `n`, and the last one on or before it. A number that is no day comes back unchanged. */
export function nextWorkingNumber(n: number): number {
  let day = n;
  while (Number.isFinite(day) && !isWorkingDayNumber(day)) day += 1;
  return day;
}
export function lastWorkingNumber(n: number): number {
  let day = n;
  while (Number.isFinite(day) && !isWorkingDayNumber(day)) day -= 1;
  return day;
}
