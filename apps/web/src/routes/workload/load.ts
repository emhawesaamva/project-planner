// P7: the pure part of the Workload page (UI-460, UI 4.5; dashboard tab Resources). The server decides every figure and every
// band (`plan.load`: `rows[].cell`, `rows[].band`, `team`, `teamAvailableDays`, `contributions`); this module only turns the
// response into display text, grid navigation and range parameters. The client never recomputes a band (Part 7, heat bands).
import { fmtNum as fmtNum3, toDisplayHours } from '@pp/engine';
import { loadPair, loadShares, loadText } from '@pp/engine/internal';
import { fmtDays } from '../days.ts';
import { formatDate } from '../../dates.ts';
import type { components } from '../../api/generated/schema';

/** UI-804: days of work with at most 2 decimals, trailing zeros trimmed (`144.9`, `11.25`, `2`); the engine's `fmtNum` keeps 3 (Scope inputs). */
export { fmtDays };
/** Allocation and availability percentages keep the engine's form (stored with at most 1 decimal). */
const fmtNum = fmtNum3;

export type LoadData = components['schemas']['PlanLoadData'];
export type LoadMonth = LoadData['months'][number];
export type LoadRow = LoadData['rows'][number];
export type LoadContribution = NonNullable<LoadData['contributions']>[number];
export type LoadPause = NonNullable<LoadData['pauses']>[number];
export type Band = LoadRow['band'][number];

export interface UnitContext { units: 'days' | 'hours'; hoursPerDay: number }

/**
 * Part 7 heat bands (OWN-D72: six colours). The words describe the band's range at the limits of Settings (OWN-D111); the number in the cell and the words of its accessible name are the
 * non-colour cue (the ▲ marks were removed by owner decision, 2026-12-20). Over-allocated is the row's `over[]` flag (over 110%, OWN-D74), never the band.
 * A project manager's cells are all `light`, whatever the figure (OWN-D73, decided by the server): their words are `NOT_MEASURED`, never the band's.
 */
export const BAND_ORDER: readonly Band[] = ['none', 'light', 'under', 'full', 'heavy', 'over', 'critical'];
/** The five limits (`bands` of the `plan.load` answer, the ones its cells were coloured by) as whole percentages. */
const limitPercents = (limits: readonly number[]): string[] => limits.map((limit) => String(Math.round(limit * 100)));
export function bandWords(limits: readonly number[]): Record<Band, string> {
  const [a = '', b = '', c = '', d = '', e = ''] = limitPercents(limits);
  return { none: 'no assignment', light: `under ${a}%`, under: `${a}% to ${b}%`, full: `${b}% to ${c}%`, heavy: `${c}% to ${d}%`, over: `${d}% to ${e}%`, critical: `${e}% or more` };
}
/** OWN-D73: said instead of the band's range for a project manager, whose cells are light grey at every figure. */
export const NOT_MEASURED = 'project manager, not measured against the load colours';
/** The legend of UI-033 and P07-AC-05, in band order; `none` is explained by the "—" note beside it, not by a swatch. */
export function legendBands(limits: readonly number[]): { band: Exclude<Band, 'none'>; label: string; color: string }[] {
  const [a = '', b = '', c = '', d = '', e = ''] = limitPercents(limits);
  return [
    { band: 'light', label: `Under ${a}%`, color: 'var(--pp-heat-light)' },
    { band: 'under', label: `${a}–${b}%`, color: 'var(--pp-heat-under)' },
    { band: 'full', label: `${b}–${c}%`, color: 'var(--pp-heat-full)' },
    { band: 'heavy', label: `${c}–${d}%`, color: 'var(--pp-heat-heavy)' },
    { band: 'over', label: `${d}–${e}%`, color: 'var(--pp-heat-over)' },
    { band: 'critical', label: `Over ${e}%`, color: 'var(--pp-heat-critical)' },
  ];
}

const months = (data: Pick<LoadData, 'months'>): readonly LoadMonth[] => data.months;

/** The text of a heat cell: "45%" (the server's allocated percentage by the rule of `loadText`, owner 2026-12-30: "110.3%" when it is over-allocated), "—" with no assignment, "0%" for an assignment idle that month. */
export function cellText(row: LoadRow, index: number): string {
  if (!row.assigned[index]) return '—';
  if (row.availableDays[index] === 0) return 'not available'; // OWN-D48: capacity 0 for the whole month
  const allocated = row.allocated[index];
  if (allocated === undefined) return '—';
  return loadText(allocated, row.over[index]);
}

/** Owner 2026-12-30: what a load figure is a percentage of, after the figure: "57% of their available working days". A day at any capacity above 0 counts. */
export const OF_AVAILABLE = 'of their available working days';

/** The allocated percentage of a month with an assignment, as in the cell of the table, also when the person is not available ("0%"). */
export const allocatedText = (row: LoadRow, index: number): string => (row.assigned[index] ? loadText(row.allocated[index] ?? 0, row.over[index]) : '—');

/** Owner 2026-12-30: whether a filter leaves projects out: the figures are then of the projects shown, the colours and the over-allocation of the whole load (`allocatedAll`). */
export const leavesOut = (data: Pick<LoadData, 'rows'>): boolean => data.rows.some((row) => row.allocatedAll !== undefined);
/** The person's whole load in a month when the figures leave projects out ("130%"); null when they count everything. */
export function wholeText(row: Pick<LoadRow, 'allocatedAll' | 'over'>, index: number): string | null {
  const all = row.allocatedAll?.[index];
  return all === undefined ? null : loadText(all, row.over[index]);
}

/** OWN-D46: "80% capacity", or the missing-capacity wording of UI-460 for a person whose availability is unset. */
export function availabilityText(value: number | null | undefined): string {
  return value === null || value === undefined ? 'not set (counted 100%)' : `${fmtNum(value)}% capacity`;
}

/** UC-16: the Capacity line of a cell: the capacity on the month's first day, then each change that starts inside the month ("80% capacity, 50% from 1/18/27"). */
export function capacityInMonthText(row: Pick<LoadRow, 'availability' | 'availabilityChanges'>, index: number): string {
  const changes = row.availabilityChanges[index] ?? [];
  const then = changes.map((change) => `${change.percent === null ? 'not set' : `${fmtNum(change.percent)}%`} from ${formatDate(change.from)}`);
  return [availabilityText(row.availability[index]), ...then].join(', ');
}

/** "day" when the figure reads 1, whatever is behind its two decimals. */
const dayWord = (days: number): string => (fmtDays(days) === '1' ? 'day' : 'days');

/** Days as a number in the global unit, for the chart's bars and axis. */
export const inUnit = (days: number, context: UnitContext): number => (context.units === 'hours' ? toDisplayHours(days, context.hoursPerDay) : days);
export function availableText(days: number, context: UnitContext): string {
  if (context.units === 'hours') { const hours = fmtNum(inUnit(days, context)); return `${hours} ${hours === '1' ? 'hour' : 'hours'}`; }
  return `${fmtDays(days)} ${dayWord(days)}`;
}
/** Days of work as text, or hours in the global unit (UI-461, BR-UNITS-2); percentages never change. */
export const workText = (days: number, context: UnitContext): string => `${availableText(days, context)} of work`;

/** The contributions of one cell, in the server's order. */
export function cellContributions(data: LoadData, row: LoadRow, ym: string): LoadContribution[] {
  return (data.contributions ?? []).filter((c) => c.rowKey === row.key && c.ym === ym);
}

/** OWN-D25: the waits that pause work in one cell, in the server's order (a fully paused month has a pause and no contribution). */
export function cellPauses(data: Pick<LoadData, 'pauses'>, row: Pick<LoadRow, 'key'>, ym: string): LoadPause[] {
  return (data.pauses ?? []).filter((p) => p.rowKey === row.key && p.ym === ym);
}

/**
 * What is said of the days of a month on which an assignment does no work, of those on which the person is available (owner 2026-12-30: the line says how many those are, so
 * a day of leave is not counted again). `done`: those after the project's work is finished; `paused`: those of a wait.
 */
export interface Idle { paused: number; done: number }
export function idleOf(pauses: readonly LoadPause[], assignmentId: string | null): Idle {
  const pause = pauses.find((p) => p.assignmentId === assignmentId);
  return { paused: (pause?.pausedDays ?? 0) - (pause?.doneDays ?? 0) - (pause?.awayDays ?? 0), done: pause?.doneDays ?? 0 };
}

/** "paused 12 days" (OWN-D25: working days on which a wait of the project stops the work). */
export function pausedText(days: number): string {
  return `paused ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** OWN-D173: whether the person has a day without capacity in the month. The server counts those days among `pausedDays`, so nothing shows then that the project itself waits. */
export const awayInMonth = (row: Pick<LoadRow, 'availability' | 'availabilityChanges'>, index: number): boolean =>
  row.availability[index] === 0 || (row.availabilityChanges[index] ?? []).some((change) => change.percent === 0);

/**
 * OWN-D178: what is said of a project with no work in a whole month. The server counts in `pausedDays` the days of a wait, the days after the work is done and
 * the days the person is not available, and does not say which. A month in which the person has no available day says so (OWN-D48). Work that comes later shows that the work was not done yet, so it is paused; without it
 * only the month is said, in the words of the Roadmap (OWN-D39). OWN-D173: so too when the person is `away` on some days of the month.
 */
export function idleMonthText(pause: Pick<LoadPause, 'assignmentId' | 'rowKey' | 'ym' | 'pausedDays'>, contributions: readonly Pick<LoadContribution, 'assignmentId' | 'rowKey' | 'ym'>[], availableDays: number | undefined, away: boolean): string {
  if (availableDays === 0) return 'not available this month';
  const workLater = contributions.some((c) => c.assignmentId === pause.assignmentId && c.rowKey === pause.rowKey && c.ym > pause.ym);
  return workLater && !away ? `${pausedText(pause.pausedDays)} (no work this month)` : 'no work planned this month';
}

/** OWN-D97: the line of a project that cannot be scheduled yet; the server lists it with zeros (a counted line always has an active day). */
const addsNoLoad = (c: LoadContribution): boolean => c.noSchedule && c.activeDays === 0;

/** "Alpha Upgrade — 50% allocated · 18 of 20 working days · 7.2 days of work" (UI 4.5.1 cell popover; P07-AC-03 adds the working days; OWN-D99: holidays are not among them). */
export function contributionText(c: LoadContribution, context: UnitContext, idle?: Idle, share = loadText(c.allocated)): { name: string; detail: string } {
  const parts: string[] = [];
  parts.push(c.allocationPercent === null ? `${share} allocated` : `${fmtNum(c.allocationPercent)}% allocated`);
  if (addsNoLoad(c)) return { name: c.label, detail: [...parts, 'no schedule, so it adds no load'].join(' · ') };
  // owner 2026-12-30: the share is of the days the person is available, so a month with days off says how many those are
  if (c.activeDays !== null) parts.push(c.availableWeekdays < c.weekdays ? `${c.activeDays} of the ${c.availableWeekdays} working days they are available (${c.weekdays} in the month)` : `${c.activeDays} of ${c.weekdays} working days`);
  parts.push(workText(c.workDays, context));
  if (idle && idle.paused > 0) parts.push(pausedText(idle.paused));
  if (idle && idle.done > 0) parts.push(`no work left on ${idle.done} ${idle.done === 1 ? 'day' : 'days'}`); // owner 2026-12-30: the project's work is finished, so it is not paused
  if (c.noSchedule) parts.push('no schedule'); // beyond the planning horizon: counted with no end
  return { name: c.label, detail: parts.join(' · ') };
}

/** OWN-D141: each project's part of the month's percentage ("23%"), null for one that adds no load. Owner 2026-12-30: the parts as written add up to `total` as written (`shown`). */
export function shareTexts(contributions: readonly LoadContribution[], total: number, shown: string): (string | null)[] {
  const counted = contributions.filter((c) => !addsNoLoad(c));
  const texts = loadShares(counted.map((c) => c.allocated), total, (/\.(\d+)/.exec(shown)?.[1] ?? '').length); // with as many decimals as the total has
  return contributions.map((c) => (addsNoLoad(c) ? null : texts[counted.indexOf(c)] ?? null));
}

/** OWN-D141: the assignment whose allocation can be changed from a contribution; null for the work of a project the reader may not see, or without an allocation. */
export function editableAssignment(c: Pick<LoadContribution, 'assignmentId' | 'assignmentVersion' | 'projectId' | 'restricted' | 'allocationPercent'>): { id: string; version: number; allocationPercent: number } | null {
  if (c.restricted || c.projectId === null || c.assignmentId === null || c.assignmentVersion === null || c.allocationPercent === null) return null;
  return { id: c.assignmentId, version: c.assignmentVersion, allocationPercent: c.allocationPercent };
}

/** How many rows are over-allocated in a month column: the footer row "People over 110%" (UI-033, OWN-D74). A project manager is never one of them (OWN-D73). */
export function overCount(data: LoadData, index: number): number {
  return data.rows.filter((row) => row.over[index] === true).length;
}

export interface BarSummary { ym: string; label: string; work: number; available: number; contributions: { key: string; name: string; days: number }[] }

/**
 * One bar per month: the work and the capacity of the people in the table; the tooltip lists the same work by project. Owner 2026-12-30: the sums of the rows, not
 * `team[m]` and `teamAvailableDays[m]`, which count everyone whatever the person filter; without that filter they are the same.
 */
export function barSummaries(data: LoadData): BarSummary[] {
  const sum = (index: number, days: 'workDays' | 'availableDays'): number => data.rows.reduce((total, row) => total + (row[days][index] ?? 0), 0);
  return months(data).map((month, index) => {
    const byProject = new Map<string, { key: string; name: string; days: number }>();
    for (const c of data.contributions ?? []) {
      if (c.ym !== month.ym || addsNoLoad(c)) continue; // OWN-D97: no work, so not in the month's work by project
      const key = c.projectId ?? `${c.restricted ? 'restricted' : 'other'}:${c.label}`;
      const entry = byProject.get(key) ?? { key, name: c.label, days: 0 };
      entry.days += c.workDays;
      byProject.set(key, entry);
    }
    return { ym: month.ym, label: month.label, work: sum(index, 'workDays'), available: sum(index, 'availableDays'), contributions: [...byProject.values()].sort((a, b) => b.days - a.days) };
  });
}

/** "Jan 27 · Project work 86.4 days of 120 days of capacity" (UI 4.5.1; OWN-D46), in hours when the unit is hours (owner 2026-12-30). */
export const tooltipHeadline = (bar: BarSummary, units: UnitContext): string => `${bar.label} · Project work ${availableText(bar.work, units)} of ${availableText(bar.available, units)} of capacity`;

/** Owner 2026-12-23 (was: whole days, 10 over): the top of the chart's y axis is the first multiple of 10 that is at least 10 days over the tallest month in view. */
export const chartTop = (tallest: number): number => Math.ceil((Math.max(0, tallest) + 10) / 10) * 10;

/** Owner 2026-12-23: the y axis is labelled in round numbers: every multiple of 10, 20, 50, 100 ... up to the top, at most seven labels. */
export function chartTicks(top: number): number[] {
  let step = 10;
  for (const next of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]) if (top / step > 6) step = next;
  const ticks: number[] = [];
  for (let value = 0; value <= top; value += step) ticks.push(value);
  return ticks;
}

/** The chart's y axis: the smallest 1, 2, 2.5, 5 or 10 times a power of ten that holds the tallest bar. */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * magnitude >= value) return step * magnitude;
  return 10 * magnitude;
}

/** The caption of the chart. Owner 2026-12-30: it says when a filter leaves people or projects out of the bars. */
export const chartCaption = (somePeople = false, someProjects = false): string => `Project work${someProjects ? ' on the projects shown' : ''}, ${somePeople ? 'the people shown' : 'all people'}`;

// ---- the month range ----------------------------------------------------------------------------------------------------

/** `2026-10` shifted by `delta` months. */
export function shiftMonth(ym: string, delta: number): string {
  const index = Number(ym.slice(0, 4)) * 12 + (Number(ym.slice(5, 7)) - 1) + delta;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}
export const PAN_MONTHS = 3;
/** The months the response covers, as the `from`/`to` pair the API reads (the window is at most 36 months, API-095). */
export function coveredRange(data: Pick<LoadData, 'months'>): { from: string; to: string } | null {
  const first = data.months[0];
  const last = data.months[data.months.length - 1];
  return first && last ? { from: first.ym, to: last.ym } : null;
}
export function panRange(range: { from: string; to: string }, direction: -1 | 1): { from: string; to: string } {
  return { from: shiftMonth(range.from, direction * PAN_MONTHS), to: shiftMonth(range.to, direction * PAN_MONTHS) };
}

// ---- grid navigation (S07-4: arrows move across the cells) ---------------------------------------------------------------

export interface GridPos { row: number; col: number }

/** The next cell for an arrow, Home or End key; the grid does not wrap. `null` for a key that does not move. */
export function nextCell(pos: GridPos, key: string, rows: number, cols: number, ctrl = false): GridPos | null {
  const clamp = (value: number, max: number) => Math.max(0, Math.min(max - 1, value));
  switch (key) {
    case 'ArrowLeft': return { row: pos.row, col: clamp(pos.col - 1, cols) };
    case 'ArrowRight': return { row: pos.row, col: clamp(pos.col + 1, cols) };
    case 'ArrowUp': return { row: clamp(pos.row - 1, rows), col: pos.col };
    case 'ArrowDown': return { row: clamp(pos.row + 1, rows), col: pos.col };
    case 'Home': return { row: ctrl ? 0 : pos.row, col: 0 };
    case 'End': return { row: ctrl ? rows - 1 : pos.row, col: cols - 1 };
    default: return null;
  }
}

/** The accessible name of a heat cell: person, month, figure, band in words, and "over-allocated" when the row says so (`over[]`, BR-LOAD-10; OWN-D72). A project manager's cell says so instead of a band (OWN-D73). */
export function cellLabel(row: LoadRow, month: LoadMonth, index: number, limits: readonly number[]): string {
  const band = row.band[index] ?? 'none';
  const manager = row.kind === 'project-manager' ? `, ${NOT_MEASURED}` : '';
  if (!row.assigned[index]) return `${row.name}, ${month.label}: no assignment${manager}`;
  if (row.availableDays[index] === 0) return `${row.name}, ${month.label}: not available (capacity 0)${manager}`; // OWN-D48
  const whole = wholeText(row, index); // owner 2026-12-30: with a filter the band and the flag are of this figure, not of the one in the cell
  const figure = `${row.name}, ${month.label}: ${cellText(row, index)} allocated${whole === null ? '' : ` on the projects shown, ${whole} in all`}`; // the visible text stays inside the name (WCAG 2.5.3)
  if (manager !== '') return `${figure}${manager}`;
  if (band === 'none') return `${figure}, nothing this month`;
  return `${figure}, ${bandWords(limits)[band]}${row.over[index] === true ? ', over-allocated' : ''}`;
}

/** A changed cell of the server's preview; with the figure of before, so that the two never read the same (`loadPair`, owner 2026-12-30). */
export interface FigureChange { before: number; after: number; overBefore?: boolean; overAfter?: boolean; availableDaysAfter: number }
/** The figure a cell reads after a change being typed. OWN-D150 (h): a month with no capacity at all reads "not available", as it does once saved (OWN-D48). */
export const previewText = (change: FigureChange): string => (change.availableDaysAfter === 0 ? 'not available' : loadPair(change).after);
/** The figure a changed cell has now, written to go with `previewText`; the words of `cellText` when it is no percentage. */
export const previewBefore = (row: LoadRow, index: number, change: FigureChange): string => (row.assigned[index] && row.availableDays[index] !== 0 && change.availableDaysAfter !== 0 ? loadPair(change).before : cellText(row, index));
/** OWN-D132: the accessible name of a cell that shows the figure of a capacity not saved yet. */
export const previewLabel = (row: LoadRow, month: LoadMonth, index: number, change: FigureChange): string =>
  `${row.name}, ${month.label}: ${change.availableDaysAfter === 0 ? 'not available (capacity 0)' : `${previewText(change)} allocated`} after the change, ${row.assigned[index] ? previewBefore(row, index, change) : 'no assignment'} now`;

// ---- the open breakdown (UC-40) ------------------------------------------------------------------------------------------

/** Which cell's breakdown is open: the person's row (`row.key`) and the month, never a row or column number (the table changes under it). */
export interface OpenCell { rowKey: string; ym: string }

/** The DOM-independent name of a cell, for the map of cell buttons. */
export const cellKey = (rowKey: string, ym: string): string => `${rowKey}|${ym}`;

/**
 * Where the open cell is in the table now, or null when its person or its month is no longer shown (the breakdown then closes). After a
 * background re-read that adds, removes or reorders people the popover still names the same person and month.
 */
export function resolveOpenCell(open: OpenCell | null, rows: readonly Pick<LoadRow, 'key'>[], monthList: readonly Pick<LoadMonth, 'ym'>[]): GridPos | null {
  if (open === null) return null;
  const row = rows.findIndex((candidate) => candidate.key === open.rowKey);
  const col = monthList.findIndex((month) => month.ym === open.ym);
  return row < 0 || col < 0 ? null : { row, col };
}
