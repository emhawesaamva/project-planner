// R2-PAGE step 1 (UI-035): the date entry grammar. Pure: plan dates are `YYYY-MM-DD` strings and the arithmetic is the engine's day
// arithmetic (no Date, no Intl, no clock). The caller passes the server's today and the field's current value (the reference date).
// OWN-D92: a field shows a date as `M/D/YY`; `M/D/YYYY` and `YYYY-MM-DD` are read as well, and what is sent is always `YYYY-MM-DD`.
import { addDays, dayNumber, isWeekday, isoWeekday, mondayOf, monthEnd, monthIndex, monthStart } from '@pp/engine';
import { holidayName } from '@pp/engine/internal';

export const NOT_A_DATE = 'Not a date — try +2w, mon, eom or 2/17/27';
export const DATE_REQUIRED = 'Required';
const FIRST = '2000-01-01';
const LAST = '2099-12-31';

export interface DateContext {
  /** The server's today (`meta.today`). */
  today: string;
  /** The field's current value; relative entries count from it. Today when the field is empty. */
  reference?: string | null;
  /** `settings.fiscalYearStartMonth` (1 to 12); 1 when not given. */
  fiscalYearStartMonth?: number;
  /** P6 (OWN-D77): the date of something that has happened: a day with no year, or a weekday, is the latest one that is not after today. */
  past?: boolean;
}
export type DateParse = { ok: true; date: string | null } | { ok: false; error: string };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, '5th': 5 };
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const pad = (n: number, width: number): string => String(n).padStart(width, '0');
const monthOf = (word: string): number | null => { const i = MONTHS.indexOf(word.slice(0, 3)); return i >= 0 && (word.length === 3 || MONTHS_LONG[i] === word || (i === 8 && word === 'sept')) ? i + 1 : null; };
const MONTHS_LONG = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS_LONG = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const dayOf = (word: string): number | null => { const i = DAYS.indexOf(word.slice(0, 3)); return i >= 0 && (word.length === 3 || DAYS_LONG[i] === word) ? i + 1 : null; };

function daysInMonth(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

/** `YYYY-MM-DD` of a real calendar day, or null. */
function iso(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

const yearOf = (date: string): number => Number(date.slice(0, 4));
const fullYear = (text: string): number => (text.length <= 2 ? 2000 + Number(text) : Number(text));

/**
 * A month and day with no year. An empty field (`stored` false): the next occurrence on or after the reference. A field that holds a date
 * (OWN-D67): the occurrence nearest that date, so "12/8" typed over 12/18/26 is ten days earlier, not next year; a tie goes to the later one.
 */
function nextOccurrence(month: number, day: number, reference: string, stored = false): string | null {
  const from = yearOf(reference);
  if (stored) {
    const days = (date: string): number => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86_400_000;
    const near = [from + 1, from, from - 1].map((year) => iso(year, month, day)).filter((date): date is string => date !== null)
      .sort((a, b) => Math.abs(days(a) - days(reference)) - Math.abs(days(b) - days(reference)))[0]; // the sort is stable: a tie keeps the later year
    if (near !== undefined) return near;
  }
  for (const year of [from, from + 1, from + 2, from + 3, from + 4]) {
    const date = iso(year, month, day);
    if (date !== null && date >= reference) return date; // Feb 29 waits for a leap year
  }
  return null;
}

/** P6 (OWN-D77): a month and day with no year, as the latest occurrence on or before today. */
function lastOccurrence(month: number, day: number, today: string): string | null {
  for (let year = yearOf(today); year > yearOf(today) - 9; year -= 1) {
    const date = iso(year, month, day);
    if (date !== null && date <= today) return date;
  }
  return null;
}

/** Calendar months added, the day clamped to the month's end (`+1m` from Jan 31 is Feb 28). */
export function addMonths(date: string, months: number): string {
  const index = monthIndex(date) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(Math.min(Number(date.slice(8, 10)), daysInMonth(year, month)), 2)}`;
}

/** Working days forward or back; weekends and holidays are skipped (the engine's rule). */
function addWorkDays(date: string, count: number): string {
  let current = date;
  let left = Math.abs(count);
  const step = count < 0 ? -1 : 1;
  while (left > 0) {
    current = addDays(current, step);
    if (isWeekday(current)) left -= 1;
  }
  return current;
}

/** The n-th such weekday of a month, or null when the month has no n-th one. */
function nthWeekday(year: number, month: number, weekday: number, n: number): string | null {
  const first = iso(year, month, 1);
  if (first === null) return null;
  const day = 1 + ((weekday - isoWeekday(first) + 7) % 7) + (n - 1) * 7;
  return iso(year, month, day);
}

/** The month index of the first month of the fiscal quarter (`span` 3) or fiscal year (`span` 12) that holds `date`. */
function fiscalStart(date: string, startMonth: number, span: 3 | 12): number {
  const index = monthIndex(date);
  const offset = (((index % 12) + 1 - startMonth) % 12 + 12) % 12;
  return index - (span === 12 ? offset : offset % 3);
}

function relative(text: string, context: DateContext): string | null {
  const today = context.today;
  const reference = context.reference ?? today;
  const stored = context.reference !== null && context.reference !== undefined;
  const fiscal = context.fiscalYearStartMonth ?? 1;
  const yearless = (month: number, day: number): string | null => (context.past ? lastOccurrence(month, day, today) : nextOccurrence(month, day, reference, stored));
  let match: RegExpExecArray | null;

  if ((match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)) || (match = /^(\d{4})(\d{2})(\d{2})$/.exec(text))) return iso(Number(match[1]), Number(match[2]), Number(match[3]));
  if ((match = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(text))) {
    return match[3] === undefined ? yearless(Number(match[1]), Number(match[2])) : iso(fullYear(match[3]), Number(match[1]), Number(match[2]));
  }
  if ((match = /^([a-z]+)\.? (\d{1,2})(?:,? (\d{4}))?$/.exec(text)) || (match = /^(\d{1,2}) ([a-z]+)\.?(?: (\d{4}))?$/.exec(text))) {
    const wordFirst = /^[a-z]/.test(match[1] ?? '');
    const month = monthOf((wordFirst ? match[1] : match[2]) ?? '');
    const day = Number(wordFirst ? match[2] : match[1]);
    if (month !== null) return match[3] === undefined ? yearless(month, day) : iso(Number(match[3]), month, day);
  }
  if (text === 'today') return today;
  if (text === 'tomorrow' || text === 'tmrw') return addDays(today, 1);
  if (text === 'yesterday') return addDays(today, -1);
  if ((match = /^([+-])(\d{1,4}) ?(wd|d|w|m|q|y)$/.exec(text))) {
    const count = Number(match[2]) * (match[1] === '-' ? -1 : 1);
    switch (match[3]) {
      case 'd': return addDays(reference, count);
      case 'wd': return addWorkDays(reference, count);
      case 'w': return addDays(reference, count * 7);
      case 'm': return addMonths(reference, count);
      case 'q': return addMonths(reference, count * 3);
      default: return addMonths(reference, count * 12);
    }
  }
  const weekday = dayOf(text);
  if (weekday !== null && context.past) return addDays(today, -((isoWeekday(today) - weekday + 7) % 7));
  if (weekday !== null) return addDays(reference, ((weekday - isoWeekday(reference) + 6) % 7) + 1); // strictly after the reference
  if ((match = /^(this|next) ([a-z]+)$/.exec(text))) {
    const day = dayOf(match[2] ?? '');
    if (day !== null) return addDays(mondayOf(reference), day - 1 + (match[1] === 'next' ? 7 : 0));
  }
  if ((match = /^w([+-]\d{1,3}) ([a-z]+)$/.exec(text))) {
    const day = dayOf(match[2] ?? '');
    if (day !== null) return addDays(mondayOf(reference), Number(match[1]) * 7 + day - 1);
  }
  if ((match = /^(\d|first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th) ?([a-z]+)(?: ([a-z]+))?$/.exec(text))) {
    const n = /^\d$/.test(match[1] ?? '') ? Number(match[1]) : ORDINALS[match[1] ?? ''];
    const day = dayOf(match[2] ?? '');
    if (n !== undefined && n >= 1 && n <= 5 && day !== null) {
      if (match[3] === undefined) {
        // no month: the reference month, or the next one when that day has passed
        for (const index of [monthIndex(reference), monthIndex(reference) + 1, monthIndex(reference) + 2]) {
          const date = nthWeekday(Math.floor(index / 12), (index % 12) + 1, day, n);
          if (date !== null && date >= reference) return date;
        }
        return null;
      }
      const month = monthOf(match[3]);
      if (month !== null) {
        for (const year of [yearOf(reference), yearOf(reference) + 1]) {
          const date = nthWeekday(year, month, day, n);
          if (date !== null && date >= reference) return date;
        }
      }
      return null;
    }
  }
  switch (text) {
    case 'eom': return monthEnd(monthIndex(reference));
    case 'som': return monthStart(monthIndex(reference) + 1);
    case 'eoy': return `${reference.slice(0, 4)}-12-31`;
    case 'eoq': return monthEnd(fiscalStart(reference, fiscal, 3) + 2);
    case 'soq': return monthStart(fiscalStart(reference, fiscal, 3) + 3);
    case 'eofy': return monthEnd(fiscalStart(reference, fiscal, 12) + 11);
    default: return null;
  }
}

/**
 * What the planner typed, as a plan date. Empty clears a nullable field and is "Required" otherwise; anything the grammar does not know, a day
 * that does not exist (Feb 30) and a date outside 2000 to 2099 are "Not a date".
 */
export function parseDateInput(text: string, context: DateContext, options: { nullable?: boolean } = {}): DateParse {
  const cleaned = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (cleaned === '') return options.nullable ? { ok: true, date: null } : { ok: false, error: DATE_REQUIRED };
  let date: string | null;
  try {
    date = relative(cleaned, context);
  } catch {
    date = null;
  }
  if (date === null || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < FIRST || date > LAST || !Number.isFinite(dayNumber(date))) return { ok: false, error: NOT_A_DATE };
  return { ok: true, date };
}

/**
 * UI-035, P04-AC-15: a date on a weekend is accepted with a warning that names the day and offers the working day before (the Friday, unless that is a
 * holiday). OWN-D99: a date on a holiday is treated the same, and the warning names the holiday. Null on a working day.
 */
export function nonWorkingOf(date: string): { day: string; before: string } | null {
  if (isWeekday(date)) return null;
  const holiday = holidayName(date);
  return { day: holiday === null ? (DAY_NAMES[isoWeekday(date) - 1] ?? '') : `Holiday (${holiday})`, before: addWorkDays(date, -1) };
}
