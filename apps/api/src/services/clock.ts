// The clock is injected (canon C2, API-170): services never read the wall clock themselves.
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export function fixedClock(at: Date): Clock {
  return { now: () => new Date(at.getTime()) };
}

/**
 * DM-014: "today" is the calendar day in `timezone` at `at`, as `YYYY-MM-DD`. Built from the formatter's parts; no plan
 * date is ever turned into a `Date` (CV-04). R1-ACCESS owns the acceptance test of this rule (P01-AC-27).
 */
export function todayIn(timezone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * The first instant of the calendar day `day` (`YYYY-MM-DD`) in `timezone`, found by searching instants (never by building a
 * Date from the plan date, CV-04): the earliest millisecond whose calendar day there is `day` or later.
 */
export function startOfDayIn(timezone: string, day: string): Date {
  const [year, month, dayOfMonth] = day.split('-').map(Number) as [number, number, number];
  const utcMidnight = Date.UTC(year, month - 1, dayOfMonth);
  // local midnight is between 14 hours before and 12 hours after UTC midnight of the same day
  let low = utcMidnight - 15 * 3_600_000;
  let high = utcMidnight + 13 * 3_600_000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (todayIn(timezone, new Date(middle)) >= day) high = middle;
    else low = middle;
  }
  return new Date(high);
}
