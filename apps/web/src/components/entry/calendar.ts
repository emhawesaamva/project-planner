// OWN-D67 (UI-036): the month grid behind the "Choose a date" button of a date field. Pure: plan dates are `YYYY-MM-DD` strings and the
// arithmetic is the engine's day arithmetic (no Date, no Intl, no clock); the caller passes the server's today. Weeks start on Sunday.
import { addDays, isoWeekday, monthEnd, monthIndex, monthStart, nextWorkingDay as workingDayFrom } from '@pp/engine';
import { holidayName } from '@pp/engine/internal';
import { addMonths } from './dateInput.ts';

export const CALENDAR_FIRST = '2000-01-01';
export const CALENDAR_LAST = '2099-12-31';
export const WEEKDAY_HEADS: readonly { short: string; long: string }[] = [
  { short: 'Su', long: 'Sunday' }, { short: 'Mo', long: 'Monday' }, { short: 'Tu', long: 'Tuesday' }, { short: 'We', long: 'Wednesday' },
  { short: 'Th', long: 'Thursday' }, { short: 'Fr', long: 'Friday' }, { short: 'Sa', long: 'Saturday' },
];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** `holiday` (OWN-D99): the name of the holiday that makes the day a non-working one, or null; the grid shows such a day as a weekend day. */
export interface CalendarDay { date: string; day: number; weekend: boolean; holiday: string | null }

/** 0 (Sunday) to 6 (Saturday). */
const column = (date: string): number => isoWeekday(date) % 7;
const clamp = (date: string): string => (date < CALENDAR_FIRST ? CALENDAR_FIRST : date > CALENDAR_LAST ? CALENDAR_LAST : date);

/** A real plan day the grid can show, or null (an empty field, text that is not a date, a day outside 2000 to 2099). */
export function calendarDate(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= CALENDAR_FIRST && value <= CALENDAR_LAST && addDays(value, 0) === value ? value : null;
}

/** The weeks of the month that holds `date`, Sunday first; null where the week belongs to another month. */
export function monthWeeks(date: string): (CalendarDay | null)[][] {
  const index = monthIndex(date);
  const first = monthStart(index);
  const length = Number(monthEnd(index).slice(8, 10));
  const cells: (CalendarDay | null)[] = Array.from({ length: column(first) }, () => null);
  for (let day = 1; day <= length; day += 1) {
    const current = addDays(first, day - 1);
    cells.push({ date: current, day, weekend: isoWeekday(current) > 5, holiday: holidayName(current) });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (CalendarDay | null)[][] = [];
  for (let at = 0; at < cells.length; at += 7) weeks.push(cells.slice(at, at + 7));
  return weeks;
}

/** `2027-02-17` -> `February 2027`. */
export function monthTitle(date: string): string {
  return `${MONTH_NAMES[Number(date.slice(5, 7)) - 1] ?? ''} ${date.slice(0, 4)}`;
}

/** `2027-02-17` -> `Wednesday, February 17, 2027`: the name a day cell is read by; a holiday's name follows (OWN-D99). */
export function dayName(date: string): string {
  const holiday = holidayName(date);
  return `${WEEKDAY_HEADS[column(date)]?.long ?? ''}, ${MONTH_NAMES[Number(date.slice(5, 7)) - 1] ?? ''} ${Number(date.slice(8, 10))}, ${date.slice(0, 4)}${holiday === null ? '' : `, ${holiday}`}`;
}

/**
 * Where a key moves the focused day: arrows by a day or a week, Home and End to the Sunday and Saturday of the week, PageUp and PageDown by a
 * month (with Shift by a year; the day is kept, or the month's last day). Null for any other key. Never outside 2000 to 2099.
 */
export function calendarMove(date: string, key: string, shift = false): string | null {
  switch (key) {
    case 'ArrowLeft': return clamp(addDays(date, -1));
    case 'ArrowRight': return clamp(addDays(date, 1));
    case 'ArrowUp': return clamp(addDays(date, -7));
    case 'ArrowDown': return clamp(addDays(date, 7));
    case 'Home': return clamp(addDays(date, -column(date)));
    case 'End': return clamp(addDays(date, 6 - column(date)));
    case 'PageUp': return clamp(addMonths(date, shift ? -12 : -1));
    case 'PageDown': return clamp(addMonths(date, shift ? 12 : 1));
    default: return null;
  }
}

/** The same day one month earlier or later (the buttons beside the month's name). */
export const stepMonth = (date: string, months: number): string => clamp(addMonths(date, months));

/** The first working day after `today`: weekends and holidays are skipped (the engine's rule), as in the `+1wd` entry. */
export const nextWorkingDay = (today: string): string => workingDayFrom(addDays(today, 1));
