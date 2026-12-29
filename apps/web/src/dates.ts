// OWN-D28 (2026-12-16): every calendar date a person reads on any screen is `M/D/YY` (month and day without leading zeros, two-digit year:
// `2027-02-05` -> `2/5/27`). The format is fixed and independent of the browser locale (no Date, no Intl). Plan dates are `YYYY-MM-DD` strings and are
// never turned into a JavaScript Date (CV-04): the weekday comes from the engine's day arithmetic. ONE function turns an ISO day into text
// (`formatDate`); every other helper here, and every screen, goes through it.
import { isoWeekday } from '@pp/engine';
import { holidayName } from '@pp/engine/internal';

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const ISO_MONTH = /^(\d{4})-(\d{2})$/;

// OWN-D30 (2026-12-17): a whole month reads `Feb 2027`, with fixed English abbreviations (no Intl, no locale, no Date).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** A whole month, `2027-02` -> `Feb 2027` (a month-level item has no day to show). Anything else, including a month number outside 01-12, is returned as it came. */
export function formatMonth(month: string): string {
  const match = ISO_MONTH.exec(month);
  const name = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && name ? `${name} ${match[1]}` : month;
}

/** `2027-02-22` -> `2/22/27`, `2026-12-05` -> `12/5/26`; a whole month `2027-02` -> `Feb 2027` (`formatMonth`). Anything else is returned as it came. */
export function formatDate(date: string): string {
  const match = ISO_DAY.exec(date);
  if (!match) return formatMonth(date);
  return `${Number(match[2])}/${Number(match[3])}/${(match[1] as string).slice(2)}`;
}

/** `2027-02-01`, `2027-02-12` -> `2/1/27 to 2/12/27`; a one-day span is one date. */
export function formatSpan(start: string, finish: string): string {
  return start === finish ? formatDate(start) : `${formatDate(start)} to ${formatDate(finish)}`;
}

/** `2027-02-22` -> `Mon 2/22/27` (the weekday comes from the engine's day arithmetic). */
export function weekdayDate(date: string): string {
  return `${WEEKDAYS[isoWeekday(date) - 1] ?? ''} ${formatDate(date)}`;
}

/** OWN-D99: the hover text of one day of a calendar or a timeline: `Thu 12/24/26`, and on a holiday its name too, `Fri 12/25/26 · Christmas Day`. */
export function dayTitle(date: string): string {
  const holiday = holidayName(date);
  return holiday === null ? weekdayDate(date) : `${weekdayDate(date)} · ${holiday}`;
}

/** OWN-D80: a milestone's date in a line of text: `2/22/27`, or `Calculated 2/22/27` when it is worked out from the tasks and nobody entered it. */
export function sourcedDate(date: string, calculated: boolean | null | undefined): string {
  return calculated ? `Calculated ${formatDate(date)}` : formatDate(date);
}

/** `2027-02-22T09:30:00Z` -> `2/22/27T09:30:00Z`: the time part stays as it is, the date part reads `M/D/YY`. */
export function formatDateTime(stamp: string): string {
  return `${formatDate(stamp.slice(0, 10))}${stamp.slice(10)}`;
}

// A `YYYY-MM-DD` token: not part of a longer number or word (`2027-02-221`, `id-2027-02-22`, `x2027-02-22`) and a plausible month and day.
const ISO_TOKEN = /(?<![\w-])(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?![\w-])/g;

/**
 * Text WRITTEN BY THE SERVER (schedule notes, tracker notes, error messages, validation and sizing sentences): every `YYYY-MM-DD` token becomes
 * `M/D/YY`. Apply it only to such strings; never to text a person typed (names, descriptions, the plan brief, markdown notes).
 */
export function serverText(text: string): string {
  return text.replace(ISO_TOKEN, (_all, year: string, month: string, day: string) => `${Number(month)}/${Number(day)}/${year.slice(2)}`);
}
