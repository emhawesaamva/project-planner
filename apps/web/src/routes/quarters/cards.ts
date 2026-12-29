// P6b: the pure part of the Quarters screen (UI-540). The engine already decided which projects are in a quarter and the
// status text (BR-FISCAL-2, -3); this module only turns the response into display text and range parameters. No fiscal
// arithmetic of its own: a quarter's months come from `quarter.start` and `quarter.end` of the response.
import type { components } from '../../api/generated/schema';
import { formatDate } from '../../dates.ts';
import { missingWords } from '../roadmap/gantt.ts';

export type QuartersData = components['schemas']['PlanQuartersData'];
export type QuarterCard = QuartersData['quarters'][number];
export type QuarterProject = QuarterCard['projects'][number];
/** P4 (OWN-D75): a project with no start date: in no quarter, no status, no dates. */
export type NoStartProject = QuartersData['noStart'][number];

/** The quarter windows the selector offers; the default ("Window") sends no `from` or `to`. */
export const SPANS = [4, 6, 8] as const;
export type Span = (typeof SPANS)[number];

/** `Q1 FY2027` -> `Q1-FY2027` (the test id suffix; no abbreviated fiscal-year label exists anywhere, BR-FISCAL-1). */
export const cardSlug = (label: string): string => label.replace(/\s+/g, '-');

/** `2026-10` shifted by `delta` months. */
export function shiftMonth(ym: string, delta: number): string {
  const index = Number(ym.slice(0, 4)) * 12 + (Number(ym.slice(5, 7)) - 1) + delta;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

export interface QuarterRange { from: string; to: string }

/** The months the response covers, from the first quarter's start to the last quarter's end. */
export function coveredRange(quarters: readonly QuarterCard[]): QuarterRange | null {
  const first = quarters[0];
  const last = quarters[quarters.length - 1];
  return first && last ? { from: first.start.slice(0, 7), to: last.end.slice(0, 7) } : null;
}

/** Moving by a quarter keeps the width; choosing a span keeps the first quarter. */
export const moveRange = (range: QuarterRange, quarters: -1 | 1): QuarterRange => ({ from: shiftMonth(range.from, quarters * 3), to: shiftMonth(range.to, quarters * 3) });
export const spanRange = (range: QuarterRange, span: Span): QuarterRange => ({ from: range.from, to: shiftMonth(range.from, span * 3 - 1) });

/** `from` and `to` as `YYYY-MM`, both or neither; anything else is ignored (the API would answer 422). */
export function parseWindow(from: string | null, to: string | null): QuarterRange | null {
  const ok = (value: string | null): value is string => value !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  return ok(from) && ok(to) && from <= to ? { from, to } : null;
}

/**
 * UC-42: the range a pan or a span choice starts from: the one the live URL asks for (`window.location.search`), which is ahead of the answer
 * on screen while a quarter loads; the months the answer covers only when the URL names no valid range (the default window).
 */
export function liveWindow(search: string, covered: QuarterRange | null): QuarterRange | null {
  const params = new URLSearchParams(search);
  return parseWindow(params.get('from'), params.get('to')) ?? covered;
}

/** The selected span of an explicit range, or null when it is not 4, 6 or 8 whole quarters. */
export function selectedSpan(range: QuarterRange | null): Span | null {
  if (!range) return null;
  return SPANS.find((span) => shiftMonth(range.from, span * 3 - 1) === range.to) ?? null;
}

export const projectsHeading = (count: number): string => `${count} ${count === 1 ? 'project' : 'projects'} in progress`;

/** P4 (OWN-D75): the words the Roadmap uses for a project that cannot be scheduled: "No schedule: missing start, scope". */
export function noScheduleText(missing: readonly string[]): string {
  const words = missingWords(missing);
  return words.length > 0 ? `No schedule: missing ${words.join(', ')}` : 'No schedule';
}
export const noStartHeading = (count: number): string => `${count} ${count === 1 ? 'project' : 'projects'} with no start date`;

/** UI-540: the dates line from the project's own `schedule.start` and `schedule.finish`; a missing finish is "Continues past the window". */
export function datesText(project: QuarterProject): string {
  const { start, finish, state, missing } = project.schedule;
  // P4 (OWN-D75): the finish of a project with no schedule is a stand-in (today, or its last milestone), never an End date to show; nor is the start when it is missing
  if (state === 'unscheduled') return missing.includes('start') ? noScheduleText(missing) : `${formatDate(start)} · ${noScheduleText(missing)}`;
  if (finish === null) return `${formatDate(start)} to beyond the window`;
  return start === finish ? formatDate(start) : `${formatDate(start)} to ${formatDate(finish)}`;
}

// OWN-D53: the quarters screen shows no team and scope line and no list of dated items, so their text helpers are gone
