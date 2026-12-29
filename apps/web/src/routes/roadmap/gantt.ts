// P6a: the pure part of the Roadmap (UI-230..234, UI-246, UI-248, UI-928, UI-052). No React, no DOM and no clock: every
// date is a `YYYY-MM-DD` string handled with the engine's day arithmetic (CV-04), and `today` comes from the server's
// read model (UI-921). The screen positions marks from dates and its own pixel scale (display only, API 4.2.2); it never
// reorders `rows` (API-098) and computes no plan figure: it reads the members the engine already put in the response.
import { addDays, dayNumber, isoWeekday, monthIndex, monthStart, rateText, toDisplayHours } from '@pp/engine';
import type { components } from '../../api/generated/schema';
import { formatDate, formatSpan, weekdayDate } from '../../dates.ts';
import { fmtDays1 } from '../days.ts';
import { lateByText } from '../late.ts';

export type Roadmap = components['schemas']['PlanRoadmapData'];
export type RoadmapRow = Roadmap['rows'][number];
export type RoadmapProject = Extract<RoadmapRow, { type: 'project' }>['project'];
export type RoadmapMilestone = RoadmapProject['milestones'][number];
export type RoadmapDeadline = RoadmapProject['deadlines'][number];
export type RoadmapEvent = Roadmap['events'][number];
export type RoadmapMonth = Roadmap['months'][number];
export type RoadmapDependency = RoadmapProject['dependencies'][number];
export type RoadmapWait = RoadmapProject['waits'][number];

// ---- zoom (UI-230) ------------------------------------------------------------------------------------------------

export const ZOOMS = ['week', 'month', 'quarter'] as const;
export type Zoom = (typeof ZOOMS)[number];
export const DEFAULT_ZOOM: Zoom = 'month';
/** Pixels per calendar day at each zoom (UI-230). */
export const PX_PER_DAY: Record<Zoom, number> = { week: 16, month: 4, quarter: 1.6 };
/** The legacy minimum content width of the chart, label column included (`.gantt{min-width:1120px}`). */
export const MIN_CONTENT_WIDTH = 1120;

export function parseZoom(value: string | null): Zoom {
  return (ZOOMS as readonly string[]).includes(value ?? '') ? (value as Zoom) : DEFAULT_ZOOM;
}

/** The width of a span from `start` to `finish`, both days included (a one-day bar is one day wide). */
export function spanWidth(start: string, finish: string, zoom: Zoom): number {
  return (dayNumber(finish) - dayNumber(start) + 1) * PX_PER_DAY[zoom];
}

/** Fit (UI-230): the largest zoom at which the loaded window fits `availableWidth` of track; `quarter` when none does. */
export function fitZoom(totalDays: number, availableWidth: number): Zoom {
  for (const zoom of ZOOMS) if (totalDays * PX_PER_DAY[zoom] <= availableWidth) return zoom;
  return 'quarter';
}

// ---- the month range (UI-231, API-095) ----------------------------------------------------------------------------

export const MAX_MONTHS = 36;
export const CHUNK_MONTHS = 3;
const YM = /^(\d{4})-(0[1-9]|1[0-2])$/;

export interface MonthRange { from: string; to: string }

const ymToIndex = (ym: string): number => monthIndex(`${ym}-01`);
const indexToYm = (index: number): string => monthStart(index).slice(0, 7);

export function monthCount(range: MonthRange): number {
  return ymToIndex(range.to) - ymToIndex(range.from) + 1;
}

/**
 * The range in the URL. `invalid` is true when a `from` or `to` is present but not a month, is reversed or spans more than
 * 36 months (the API would answer 422); the screen then shows the default window and the notice of S06-2. One bound alone is
 * completed to a default 12-month window.
 */
export function parseRange(from: string | null, to: string | null): { range: MonthRange | null; invalid: boolean } {
  if (from === null && to === null) return { range: null, invalid: false };
  if ((from !== null && !YM.test(from)) || (to !== null && !YM.test(to))) return { range: null, invalid: true };
  let range: MonthRange;
  if (from !== null && to !== null) range = { from, to };
  else if (from !== null) range = { from, to: indexToYm(ymToIndex(from) + 11) };
  else range = { from: indexToYm(ymToIndex(to as string) - 11), to: to as string };
  const count = monthCount(range);
  if (count < 1 || count > MAX_MONTHS) return { range: null, invalid: true };
  return { range, invalid: false };
}

/** Extends the loaded range by one 3-month chunk on a side; past 36 months the far chunk is dropped (UI-231). */
export function extendRange(range: MonthRange, side: 'left' | 'right'): MonthRange {
  let from = ymToIndex(range.from);
  let to = ymToIndex(range.to);
  if (side === 'right') {
    to += CHUNK_MONTHS;
    if (to - from + 1 > MAX_MONTHS) from = to - MAX_MONTHS + 1;
  } else {
    from -= CHUNK_MONTHS;
    if (to - from + 1 > MAX_MONTHS) to = from + MAX_MONTHS - 1;
  }
  return { from: indexToYm(from), to: indexToYm(to) };
}

/** The months of the default window (UI-230: Fit measures the default window, not whatever pan chunks are loaded). */
export const DEFAULT_WINDOW_MONTHS = 12;
export function fitWindowDays(months: readonly RoadmapMonth[]): number {
  return chartRange(months.slice(0, DEFAULT_WINDOW_MONTHS)).days;
}

const AVG_MONTH_DAYS = 30.4375;

/**
 * UI-231: the chart must not leave empty track on the right. When the loaded months are narrower than the viewport's track at
 * this zoom (quarter zoom shows 12 months in about 580 px), the range grows to the right until it fills the track, never past
 * 36 months (API-095). Unchanged when it already fills.
 */
export function fillRange(range: MonthRange, zoom: Zoom, availableWidth: number): MonthRange {
  const wanted = Math.min(Math.ceil(availableWidth / (PX_PER_DAY[zoom] * AVG_MONTH_DAYS)), MAX_MONTHS);
  const have = monthCount(range);
  if (availableWidth <= 0 || have >= wanted) return range;
  return { from: range.from, to: indexToYm(ymToIndex(range.from) + wanted - 1) };
}

/** How many 3-month chunks a pan of `deficitPx` beyond the loaded edge needs at this zoom. */
export function chunksFor(deficitPx: number, zoom: Zoom): number {
  return Math.max(1, Math.ceil(Math.ceil(deficitPx / (PX_PER_DAY[zoom] * AVG_MONTH_DAYS)) / CHUNK_MONTHS));
}

export function rangeOfMonths(months: readonly RoadmapMonth[]): MonthRange | null {
  const first = months[0];
  const last = months[months.length - 1];
  return first && last ? { from: first.ym, to: last.ym } : null;
}

// ---- geometry -----------------------------------------------------------------------------------------------------

export interface ChartRange { startDate: string; endDate: string; days: number }

/** The first day of the first loaded month to the last day of the last one. */
export function chartRange(months: readonly RoadmapMonth[]): ChartRange {
  const first = months[0];
  const last = months[months.length - 1];
  if (!first || !last) return { startDate: '1970-01-01', endDate: '1970-01-01', days: 1 };
  return { startDate: first.start, endDate: last.end, days: dayNumber(last.end) - dayNumber(first.start) + 1 };
}

/**
 * Whether a press lands on a scroll container's own scrollbar: outside its client box. `point` is measured from the top left
 * corner of the padding box; `client` is `clientWidth` by `clientHeight`. Overlay scrollbars take no room and never match.
 */
export const onScrollbar = (point: { x: number; y: number }, client: { width: number; height: number }): boolean => point.x >= client.width || point.y >= client.height;

export const trackWidth = (range: ChartRange, zoom: Zoom): number => range.days * PX_PER_DAY[zoom];
/** The left edge of a day, in pixels from the start of the track. */
export const xOf = (date: string, range: ChartRange, zoom: Zoom): number => (dayNumber(date) - dayNumber(range.startDate)) * PX_PER_DAY[zoom];
export const inRange = (date: string, range: ChartRange): boolean => dayNumber(date) >= dayNumber(range.startDate) && dayNumber(date) <= dayNumber(range.endDate);

const MISSING_WORDS: Record<string, string> = { start: 'start', size: 'scope', allocation: 'people' };
/** The missing items of an unschedulable project in the words of UI-246 (`start`, `scope`, `people`). */
export function missingWords(missing: readonly string[]): string[] {
  return missing.map((item) => MISSING_WORDS[item] ?? item);
}

export interface BarGeometry {
  left: number;
  width: number;
  /** The date the bar is drawn from and to (a stretched or edge-clipped bar keeps the schedule's own dates in `data-*`). */
  startsBeforeWindow: boolean;
  endsAfterWindow: boolean;
  beyondHorizon: boolean;
  unscheduled: boolean;
  /** UI-248 (k): a project outside the loaded window is dimmed and drawn as a sliver at its edge, with no glyph. */
  sliver: 'left' | 'right' | null;
  note: string | null;
}

/** The text drawn beside a bar that is not an ordinary scheduled one (UI-248 (k)): not schedulable, past the horizon. A finish after a deadline is not marked (OWN-D4). */
export function barNote(project: RoadmapProject): string | null {
  const schedule = project.schedule;
  if (schedule.state === 'unscheduled') {
    const words = missingWords(schedule.missing.length > 0 ? schedule.missing : project.geometry.missing);
    return words.length > 0 ? `No schedule: missing ${words.join(', ')}` : 'No schedule';
  }
  if (schedule.state === 'beyond-horizon') return 'Runs past the planning horizon';
  return null;
}

const MIN_BAR = 3;
const SLIVER = 8;

/** Where a project's bar sits and what it says (UI-248 rows "Project bar", "Off-window glyphs"). */
export function barGeometry(project: RoadmapProject, range: ChartRange, zoom: Zoom): BarGeometry {
  const px = PX_PER_DAY[zoom];
  const total = trackWidth(range, zoom);
  const schedule = project.schedule;
  const geometry = project.geometry;
  const unscheduled = schedule.state === 'unscheduled';
  const beyondHorizon = schedule.state === 'beyond-horizon';
  const start = schedule.start;
  // An unscheduled bar is one day at the start, stretched to the last dated milestone, which the engine already put in `finish`.
  let end = beyondHorizon ? range.endDate : (schedule.finish ?? start);
  if (dayNumber(end) < dayNumber(start)) end = start;

  let left = Math.min(Math.max(xOf(start, range, zoom), 0), total);
  let right = Math.min(Math.max(xOf(end, range, zoom) + px, 0), total);
  let sliver: 'left' | 'right' | null = null;
  if (geometry.outsideWindow) {
    sliver = dayNumber(end) < dayNumber(range.startDate) ? 'left' : 'right';
    left = sliver === 'left' ? 0 : total - SLIVER;
    right = left + SLIVER;
  }
  const width = Math.max(right - left, MIN_BAR);

  return {
    left,
    width,
    startsBeforeWindow: geometry.startsBeforeWindow && sliver === null,
    endsAfterWindow: geometry.endsAfterWindow && !beyondHorizon && sliver === null,
    beyondHorizon: beyondHorizon && sliver === null,
    unscheduled,
    sliver,
    note: barNote(project),
  };
}

// ---- waits (OWN-D25) ----------------------------------------------------------------------------------------------

/** The accessible name and tooltip of a wait span: `Wait: <name>, <start> to <end>, N working days`. */
export function waitName(wait: Pick<RoadmapWait, 'name' | 'firstDay' | 'endDate' | 'days'>): string {
  return `Wait: ${wait.name}, ${formatDate(wait.firstDay)} to ${formatDate(wait.endDate)}, ${wait.days} working ${wait.days === 1 ? 'day' : 'days'}`;
}

/** Where a wait is shaded on the track: its own dates (first day to end date, both included) clipped to the window; null when it lies wholly outside. Display only. */
export function waitGeometry(wait: Pick<RoadmapWait, 'firstDay' | 'endDate'>, range: ChartRange, zoom: Zoom): { left: number; width: number } | null {
  const px = PX_PER_DAY[zoom];
  const total = trackWidth(range, zoom);
  const left = Math.min(Math.max(xOf(wait.firstDay, range, zoom), 0), total);
  const right = Math.min(Math.max(xOf(wait.endDate, range, zoom) + px, 0), total);
  if (right <= left) return null;
  return { left, width: right - left };
}

// ---- no work planned (OWN-D39) -------------------------------------------------------------------------------------

export interface IdleSpan { firstDay: string; endDate: string; heldBy: 'milestone' | 'wait' | null }

/**
 * OWN-D39: the stretch of a scheduled work project's bar after its work is done, where nobody carries load (OWN-D38): from the day after the work ends
 * (`effortFinish`; from the anchor when no work remains) to the End date, which a later milestone or wait holds. Null when the work ends on the End date.
 * Waits inside it are drawn as waits on top; the look is the same. Display only: every date is the engine's.
 */
export function idleSpan(project: Pick<RoadmapProject, 'type' | 'schedule'>): IdleSpan | null {
  const s = project.schedule;
  if (project.type !== 'work' || s.state !== 'scheduled' || s.finish === null || s.effortFinish === null) return null;
  const nothingLeft = s.remainingDays !== null && s.remainingDays <= 1e-9;
  const firstDay = nothingLeft ? (s.anchor ?? s.effortFinish) : addDays(s.effortFinish, 1);
  if (firstDay > s.finish) return null;
  return { firstDay, endDate: s.finish, heldBy: s.driver === 'milestone' || s.driver === 'wait' ? s.driver : null };
}

/** The accessible name and tooltip of the stretch: `No work planned: <from> to <to> (the work is done; a milestone holds the End date)`. */
export function idleName(span: IdleSpan): string {
  const why = span.heldBy === 'milestone' ? 'the work is done; a milestone holds the End date' : span.heldBy === 'wait' ? 'the work is done; a wait holds the End date' : 'the work is done';
  return `No work planned: ${formatDate(span.firstDay)} to ${formatDate(span.endDate)} (${why})`;
}

// ---- the timeline header (UI-230) ---------------------------------------------------------------------------------

/** `day`: a one-day cell of the week zoom, labelled with the weekday's letter. */
export interface HeaderCell { key: string; label: string; left: number; width: number; ym?: string; day?: boolean }
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
export interface Header { top: HeaderCell[]; bottom: HeaderCell[] }

/** ISO week number of a date: the week of its Thursday, counted from that Thursday's year. */
export function isoWeekNumber(date: string): number {
  const thursday = addDays(date, 4 - isoWeekday(date));
  return Math.floor((dayNumber(thursday) - dayNumber(`${thursday.slice(0, 4)}-01-01`)) / 7) + 1;
}

function groupMonths(months: readonly RoadmapMonth[], keyOf: (month: RoadmapMonth) => string, labelOf: (month: RoadmapMonth) => string, range: ChartRange, zoom: Zoom): HeaderCell[] {
  const cells: HeaderCell[] = [];
  let current: { key: string; first: RoadmapMonth; last: RoadmapMonth } | null = null;
  const flush = () => {
    if (!current) return;
    const left = xOf(current.first.start, range, zoom);
    cells.push({ key: current.key, label: labelOf(current.first), left, width: xOf(current.last.end, range, zoom) + PX_PER_DAY[zoom] - left });
  };
  for (const month of months) {
    const key = keyOf(month);
    if (current && current.key === key) current.last = month;
    else {
      flush();
      current = { key, first: month, last: month };
    }
  }
  flush();
  return cells;
}

/**
 * The two header tiers: week = week bands over day ticks; month = month bands over week ticks; quarter = fiscal quarter
 * bands over month ticks (UI-230; the year zoom was removed, OWN-D1). The labels come from `months[]`.
 */
export function buildHeader(months: readonly RoadmapMonth[], range: ChartRange, zoom: Zoom): Header {
  const px = PX_PER_DAY[zoom];
  const first = dayNumber(range.startDate);
  const last = dayNumber(range.endDate);
  if (zoom === 'month') {
    const top = months.map((month) => ({ key: month.ym, ym: month.ym, label: month.label, left: xOf(month.start, range, zoom), width: (dayNumber(month.end) - dayNumber(month.start) + 1) * px }));
    const bottom: HeaderCell[] = [];
    for (let day = first; day <= last; day += 1) {
      const date = addDays(range.startDate, day - first);
      if (isoWeekday(date) !== 1 && day !== first) continue;
      const next = Math.min(day + (day === first ? 8 - isoWeekday(date) : 7), last + 1);
      bottom.push({ key: date, label: String(Number(date.slice(8, 10))), left: (day - first) * px, width: (next - day) * px });
    }
    return { top, bottom };
  }
  if (zoom === 'week') {
    const top: HeaderCell[] = [];
    const bottom: HeaderCell[] = [];
    for (let day = first; day <= last; day += 1) {
      const date = addDays(range.startDate, day - first);
      // owner 2026-12-22: a 16 px day cell cannot hold a day number; it shows the weekday's letter (the week band above carries the date)
      bottom.push({ key: date, label: DAY_LETTERS[isoWeekday(date) - 1] ?? '', left: (day - first) * px, width: px, day: true });
      if (isoWeekday(date) === 1 || day === first) {
        const span = Math.min(day === first ? 8 - isoWeekday(date) : 7, last - day + 1);
        top.push({ key: `w-${date}`, label: `Wk ${isoWeekNumber(date)} · ${formatDate(date)}`, left: (day - first) * px, width: span * px });
      }
    }
    return { top, bottom };
  }
  return {
    top: groupMonths(months, (m) => `${m.fiscalYear}-${m.fiscalQuarter}`, (m) => m.fiscalLabel, range, zoom),
    bottom: months.map((month) => ({ key: month.ym, label: month.label.slice(0, 3), left: xOf(month.start, range, zoom), width: (dayNumber(month.end) - dayNumber(month.start) + 1) * px })),
  };
}

// ---- accessible names (UI-052, the mark table of section 2.9) -------------------------------------------------------

export interface NameContext {
  today: string;
  /** Person id -> name. */
  people: ReadonlyMap<string, string>;
  /** Goal id -> name. */
  goals: ReadonlyMap<string, string>;
}

/** OWN-D80: where a milestone's mark stands: its entered date, else its planned date (`calculated`); null when it has neither, and then it is not drawn. */
export function markDate(milestone: Pick<RoadmapMilestone, 'date' | 'plannedDate'>): { date: string | null; calculated: boolean } {
  return milestone.date !== null ? { date: milestone.date, calculated: false } : { date: milestone.plannedDate, calculated: milestone.plannedDate !== null };
}

export function milestoneName(milestone: RoadmapMilestone, context: NameContext): string {
  const parts = [`Milestone ${milestone.number}`, milestone.name];
  const { date, calculated } = markDate(milestone);
  if (date) parts.push(calculated ? `calculated ${formatDate(date)}` : formatDate(date));
  if (milestone.state === 'done') parts.push('done'); // OWN-D37: no actual date, no owner, no date confirmation
  else if (milestone.state === 'late' && date) parts.push(lateByText(date, context.today)); // UC-36: the one wording
  else parts.push('upcoming');
  return parts.join(', ');
}

export function deadlineName(deadline: RoadmapDeadline): string {
  const lead = deadline.type === 'hard' ? 'Hard deadline' : deadline.type === 'soft' ? 'Soft deadline' : 'Deadline, type not set,';
  return `${lead} ${formatDate(deadline.date)}: ${deadline.name}`;
}

const EVENT_KIND_WORDS: Record<string, string> = { freeze: 'Change freeze', holiday: 'Holiday', cycle: 'Cycle', other: 'Calendar window' };
export function bandName(event: RoadmapEvent): string {
  return `${event.name}, ${(EVENT_KIND_WORDS[event.kind] ?? 'Calendar window').toLowerCase()}, ${formatSpan(event.start, event.finish)}`;
}

export const todayName = (today: string): string => `Today, ${formatDate(today)}`;

export function barName(project: RoadmapProject, geometry: BarGeometry, context: NameContext): string {
  const schedule = project.schedule;
  const first = project.goalIds[0];
  const goal = first ? context.goals.get(first) : undefined;
  const parts = [project.displayName];
  if (geometry.unscheduled) parts.push(geometry.note?.toLowerCase() ?? 'no schedule');
  else if (geometry.beyondHorizon) parts.push(`starts ${formatDate(schedule.start)}`, 'runs past the planning horizon');
  else {
    parts.push(schedule.finish ? `${formatDate(schedule.start)} to ${formatDate(schedule.finish)}` : formatDate(schedule.start));
    parts.push(`${schedule.finishSource} end date`);
    if (geometry.note) parts.push(geometry.note.toLowerCase());
  }
  if (project.type === 'event') parts.push('event');
  if (geometry.startsBeforeWindow) parts.push('starts before the visible range');
  if (geometry.endsAfterWindow) parts.push('end date is after the visible range');
  parts.push(goal ? `goal ${goal}` : 'no goal');
  return parts.join(', ');
}

// ---- rows, sub-rows and the expanded block (UI-234, UI-928) ---------------------------------------------------------

export const LABEL_WIDTH = 350;
/** OWN-D165: the name column as it is drawn: narrower on a phone (`--gantt-label-w` in roadmap.css, the one place that sets it). */
export const labelWidth = (chart: Element | null | undefined): number => chart?.querySelector<HTMLElement>('.gantt-corner')?.offsetWidth ?? LABEL_WIDTH;
/** The same width for a style: the column and what stands after it follow the style sheet, also when the window is turned. */
export const LABEL_VAR = 'var(--gantt-label-w)';
export const HEADER_HEIGHT = 48;
export const GROUP_HEIGHT = 32;
export const ROW_HEIGHT = 60;
export const SUB_HEIGHT = 28;
export const INFO_LINE_HEIGHT = 20;
export const GHOST_HEIGHT = 28;
export const ROW_BUFFER = 10;

export type SubRow =
  | { kind: 'milestone'; milestone: RoadmapMilestone; date: string; calculated: boolean }
  | { kind: 'outside'; count: number };

/** What an expanded project shows under its bar: the milestones that have a date, entered or calculated, and the out-of-range line. One with neither is not in the chart at all (OWN-D80); the project page lists it. Tasks are never rows (UI-234). */
export function subRows(project: RoadmapProject, range: ChartRange): SubRow[] {
  const placed = project.milestones.flatMap((milestone) => { const { date, calculated } = markDate(milestone); return date !== null && inRange(date, range) ? [{ kind: 'milestone' as const, milestone, date, calculated }] : []; });
  placed.sort((a, b) => dayNumber(a.date) - dayNumber(b.date) || a.milestone.number - b.milestone.number);
  const rows: SubRow[] = placed;
  if (project.milestonesOutsideRange > 0) rows.push({ kind: 'outside', count: project.milestonesOutsideRange });
  return rows;
}

export interface InfoContext { units: 'days' | 'hours'; hoursPerDay: number }

const cut = (text: string, length: number): string => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

/** UI-804: a project's Scope on the Roadmap shows one decimal, trimmed (legacy `Math.round(x*10)/10`: `12.9`, `10`); the stored value keeps three. */
export const scopeDays = fmtDays1;

/** "10 days, 4 remaining (S)"; null for an event, which has no Scope. */
export function scopeValue(project: RoadmapProject, context: InfoContext): string | null {
  const schedule = project.schedule;
  if (project.type === 'event') return null;
  if (schedule.sizeDays === null) return 'not sized';
  const show = (days: number): string => (context.units === 'hours' ? `${toDisplayHours(days, context.hoursPerDay)} hours` : `${scopeDays(days)} ${days === 1 ? 'day' : 'days'}`);
  const remaining = schedule.remainingDays ?? schedule.sizeDays;
  return `${show(schedule.sizeDays)}, ${context.units === 'hours' ? toDisplayHours(remaining, context.hoursPerDay) : scopeDays(remaining)} remaining${schedule.sizeBand ? ` (${schedule.sizeBand})` : ''}`;
}

/** What stands after a person's name: the allocation, or why there is none. */
export const personAmount = (person: Pick<RoadmapProject['people'][number], 'kind' | 'allocationPercent'>): string => (person.kind === 'stakeholder' ? 'stakeholder' : person.allocationPercent === null ? 'no allocation' : `${person.allocationPercent}%`);

/** UI-928, the legacy `.info` block: Start, End date, Scope, People with one line per person, one line per deadline, "No milestones.". */
export function infoLines(project: RoadmapProject, context: InfoContext): string[] {
  const schedule = project.schedule;
  const lines: string[] = [];
  lines.push(project.type === 'work' && schedule.missing.includes('start') ? 'no start date' : `Start ${weekdayDate(schedule.start)}`);
  if (schedule.state === 'unscheduled') {
    const words = missingWords(schedule.missing);
    lines.push(words.length > 0 ? `No schedule: missing ${words.join(', ')}` : 'No schedule');
  } else if (schedule.state === 'beyond-horizon') lines.push('Beyond the planning horizon');
  else if (schedule.finish) lines.push(`End date ${weekdayDate(schedule.finish)} (${schedule.finishSource})`);
  const scope = scopeValue(project, context);
  if (scope) lines.push(`Scope ${scope}`);
  if (project.type === 'work') lines.push(schedule.ratePerDay === null ? 'People none' : `People ${rateText(schedule.ratePerDay)}`);
  const byPerson = new Map<string, string[]>();
  for (const person of project.people) {
    const periods = byPerson.get(person.personId) ?? [];
    periods.push(`${person.name} ${personAmount(person)}`);
    byPerson.set(person.personId, periods);
  }
  for (const periods of byPerson.values()) lines.push(periods.join('; '));
  for (const deadline of project.deadlines) {
    const type = deadline.type === 'hard' ? 'hard deadline' : deadline.type === 'soft' ? 'soft deadline' : 'deadline, type not set';
    lines.push(`⚑ ${formatDate(deadline.date)} ${type}: ${cut(deadline.name, 90)}`);
  }
  if (project.empty) lines.push('No milestones.');
  return lines;
}

// ---- filtered-out dependency targets (UI-113) ---------------------------------------------------------------------

export interface Ghost { dependencyId: string; kind: 'hidden' | 'restricted'; projectId: string | null }

/**
 * A dependency whose target project is not among the visible rows: "→ hidden by filters" with the target's title, or "Restricted
 * project" for a stub. Without an active filter a missing target is a project that is not in the plan, which is not the filters' doing.
 */
export function ghostsOf(project: RoadmapProject, visible: ReadonlySet<string>, filtersActive: boolean): Ghost[] {
  const ghosts: Ghost[] = [];
  for (const dependency of project.dependencies) {
    const target = dependency.target;
    if (!target) continue;
    if (target.restricted) ghosts.push({ dependencyId: dependency.id, kind: 'restricted', projectId: null });
    else if (filtersActive && target.projectId && !visible.has(target.projectId)) ghosts.push({ dependencyId: dependency.id, kind: 'hidden', projectId: target.projectId });
  }
  return ghosts;
}

// ---- layout and windowing (UI-233) --------------------------------------------------------------------------------

export type BodyRow =
  | { kind: 'group'; key: string; name: string; projectCount: number; top: number; height: number; index: number }
  | { kind: 'project'; key: string; project: RoadmapProject; expanded: boolean; subs: SubRow[]; info: string[]; ghosts: Ghost[]; top: number; height: number; index: number };

export interface Layout { rows: BodyRow[]; height: number }

export interface LayoutInput {
  rows: readonly RoadmapRow[];
  expanded: ReadonlySet<string>;
  range: ChartRange;
  info: InfoContext;
  filtersActive: boolean;
}

/** A group row's key: its group, or `none` for the "No group" run (OWN-D24: ungrouped projects come after every group, so there is one such run). */
export const groupKey = (row: { groupId: string | null }): string => row.groupId ?? 'none';

/** Every row's top and height, from the data alone, so the window can be computed without measuring the DOM. */
export function layoutRows(input: LayoutInput): Layout {
  const visible = new Set<string>();
  for (const row of input.rows) if (row.type === 'project') visible.add(row.project.projectId);
  const rows: BodyRow[] = [];
  let top = 0;
  input.rows.forEach((row, index) => {
    if (row.type === 'group') {
      rows.push({ kind: 'group', key: groupKey(row), name: row.name, projectCount: row.projectCount, top, height: GROUP_HEIGHT, index });
      top += GROUP_HEIGHT;
      return;
    }
    const project = row.project;
    const expanded = input.expanded.has(project.key);
    const ghosts = ghostsOf(project, visible, input.filtersActive);
    const subs = expanded ? subRows(project, input.range) : [];
    const info = expanded ? infoLines(project, input.info) : [];
    const labelHeight = ROW_HEIGHT + info.length * INFO_LINE_HEIGHT + ghosts.length * GHOST_HEIGHT;
    const trackHeight = ROW_HEIGHT + subs.length * SUB_HEIGHT;
    const height = Math.max(labelHeight, trackHeight);
    rows.push({ kind: 'project', key: project.key, project, expanded, subs, info, ghosts, top, height, index });
    top += height;
  });
  return { rows, height: top };
}

/** The rows to render: those in the viewport plus `buffer` before and after (UI-233). Indices are of `layout.rows`. */
export function visibleSlice(layout: Layout, scrollTop: number, viewportHeight: number, buffer = ROW_BUFFER): { start: number; end: number } {
  const { rows } = layout;
  let first = rows.findIndex((row) => row.top + row.height > scrollTop);
  if (first < 0) first = Math.max(rows.length - 1, 0);
  let last = first;
  while (last < rows.length - 1 && (rows[last + 1] as BodyRow).top < scrollTop + viewportHeight) last += 1;
  return { start: Math.max(first - buffer, 0), end: Math.min(last + buffer + 1, rows.length) };
}

// ---- the place in the chart, kept in the history entry (UC-37) ------------------------------------------------------------

/**
 * Where the planner is in the chart: the date at the left edge of the timeline (a day and the part of a day past it, so the place is exact)
 * and the row at the top (its key and how far it is scrolled past its top edge). The URL holds the loaded range, the zoom and the open rows;
 * this is the position inside them. It is stored in the history entry (`history.state`), so Back and a reload return to the same month and
 * row, and a fresh visit has none.
 */
export interface ChartPosition { date: string; part: number; row: string | null; offset: number }

/** The member of `history.state` the position is kept under, beside the router's own members. */
export const POSITION_STATE_KEY = 'ppRoadmap';

const ISO_DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** The position stored in a history entry's state, or null when there is none or it is not one (a fresh visit, another page's state). */
export function positionFromState(state: unknown): ChartPosition | null {
  if (typeof state !== 'object' || state === null) return null;
  const stored = (state as Record<string, unknown>)[POSITION_STATE_KEY];
  if (typeof stored !== 'object' || stored === null) return null;
  const { date, part, row, offset } = stored as Record<string, unknown>;
  if (typeof date !== 'string' || !ISO_DAY.test(date)) return null;
  if (typeof part !== 'number' || !Number.isFinite(part) || part < 0 || part >= 1) return null;
  if (row !== null && typeof row !== 'string') return null;
  if (typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0) return null;
  return { date, part, row, offset };
}

/** The history state with the position added, every other member (the router's) kept. */
export function stateWithPosition(state: unknown, position: ChartPosition): Record<string, unknown> {
  return { ...(typeof state === 'object' && state !== null ? state as Record<string, unknown> : {}), [POSITION_STATE_KEY]: position };
}

/** The date at the left edge of the timeline for a horizontal scroll position. */
export function leftEdge(scrollLeft: number, range: ChartRange, zoom: Zoom): { date: string; part: number } {
  const days = Math.max(scrollLeft, 0) / PX_PER_DAY[zoom];
  const whole = Math.floor(days);
  return { date: addDays(range.startDate, whole), part: days - whole };
}

/** The horizontal scroll position that puts a date (and part of a day) at the left edge; a date before the loaded range gives 0. */
export function scrollLeftFor(edge: { date: string; part: number }, range: ChartRange, zoom: Zoom): number {
  return Math.max(0, Math.round((dayNumber(edge.date) - dayNumber(range.startDate) + edge.part) * PX_PER_DAY[zoom]));
}

/** The name a row is remembered by: its kind and key (a group and a project may share a key). */
export const rowName = (row: Pick<BodyRow, 'kind' | 'key'>): string => `${row.kind}:${row.key}`;

/** The row at the top of the chart body for a vertical scroll position, and how far it is scrolled past its top edge. */
export function topRow(layout: Layout, scrollTop: number): { row: string | null; offset: number } {
  const top = Math.max(scrollTop, 0);
  const found = layout.rows.find((row) => row.top + row.height > top);
  return found ? { row: rowName(found), offset: top - found.top } : { row: null, offset: top };
}

/** The vertical scroll position that puts the remembered row back at the top; a row that is gone (filtered out, deleted) gives the top of the chart. */
export function scrollTopFor(position: Pick<ChartPosition, 'row' | 'offset'>, layout: Layout): number {
  if (position.row === null) return 0;
  const found = layout.rows.find((row) => rowName(row) === position.row);
  return found ? found.top + Math.min(position.offset, Math.max(found.height - 1, 0)) : 0;
}

/** How far to the left of today the chart opens, so the today line is not under the label column's edge. */
export const TODAY_LEAD_PX = 24;

/**
 * Where the chart opens: at the position of its history entry (Back, reload), and with none at today: today's line near the left edge of
 * the timeline, top row first. When today is outside the loaded range the chart opens at the start of the range.
 */
export function openingPosition(stored: ChartPosition | null, today: string, range: ChartRange, zoom: Zoom): ChartPosition {
  if (stored !== null) return stored;
  if (!inRange(today, range)) return { date: range.startDate, part: 0, row: null, offset: 0 };
  return { ...leftEdge(Math.max(0, xOf(today, range, zoom) - TODAY_LEAD_PX), range, zoom), row: null, offset: 0 };
}
