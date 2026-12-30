// P7: the pure Load module (UI-460, UI-461, UI-473, UI-477). The response here is a small hand-made one in the shape of `plan.load`;
// the figures of the synthetic plan are asserted end to end in e2e/p07-load.
import { describe, expect, it } from 'vitest';
import {
  BAND_ORDER, NOT_MEASURED, awayInMonth, bandWords, legendBands, allocatedText, availabilityText, availableText, capacityInMonthText, barSummaries, cellContributions, cellLabel, cellText, previewLabel, previewText, chartCaption, contributionText, coveredRange, pausedText,
  chartTicks, chartTop, nextCell, niceMax, overCount, panRange, shiftMonth, tooltipHeadline, workText, cellKey, resolveOpenCell, editableAssignment, shareTexts, idleOf, leavesOut, previewBefore, wholeText,
} from './load.ts';
import { loadBand } from '@pp/engine';
import { SETTINGS_DEFAULTS } from '@pp/schema';
import type { BarSummary, LoadContribution, LoadData, LoadPause, LoadRow } from './load.ts';

type Month = LoadData['months'][number];
const month = (ym: string, label: string, index: number): Month => ({ ym, label, index, start: `${ym}-01`, end: `${ym}-28`, weekdays: 20, fiscalLabel: 'Q1 FY2027', fiscalQuarter: 1, fiscalYear: 2027 });
const row = (over: Partial<LoadRow>): LoadRow => ({
  allocated: [120, 45, 0, 0], assigned: [true, true, true, false], availability: [80, 80, null, null], availableDays: [18.4, 16, 16, 16], band: ['heavy', 'light', 'none', 'none'],
  cell: ['120.0%', '45.0%', '', '—'], key: 'p1', kind: 'team', name: 'Blake', over: [true, false, false, false], overMonths: ['2026-12'], peakAllocated: 120, personId: 'p1', personVersion: 1,
  qAllocated: [], qBand: [], qCell: [], qOver: [], workDays: [20.24, 7.2, 0, 0], availabilityToday: 80, availabilityChanges: [[], [], [], []], ...over,
});
const contribution = (over: Partial<LoadContribution>): LoadContribution => ({
  activeDays: 23, availableWeekdays: 23, allocated: 70, allocationPercent: 70, assignmentId: 'a1', assignmentVersion: 1, from: null, label: 'Delta', projectId: 'prj1', projectKey: 'delta', projectVersion: 1,
  restricted: false, noSchedule: false, rowKey: 'p1', to: null, weekdays: 23, workDays: 12.88, ym: '2026-12', ...over,
});
const MONTHS = [month('2026-12', 'Dec 26', 0), month('2027-01', 'Jan 27', 1), month('2027-02', 'Feb 27', 2), month('2027-03', 'Mar 27', 3)];
const data: LoadData = {
  bands: [0.75, 0.9, 1.1, 1.3, 1.5], overAllocated: ['p1'], quarters: [], unownedProjectIds: [], variant: 'mid',
  months: MONTHS,
  rows: [row({}), row({ key: 'p2', personId: 'p2', name: 'Avery', over: [false, false, false, false], band: ['light', 'none', 'none', 'none'], allocated: [10, 0, 0, 0], cell: ['10.0%', '', '', '—'], assigned: [true, true, false, false] })],
  team: [40.48, 14.4, 0, 0], teamAvailableDays: [36.8, 32, 32, 32], teamQ: [],
  contributions: [
    contribution({}),
    contribution({ label: 'Gamma Hand-over', projectId: 'prj2', projectKey: 'gamma', allocationPercent: 40, allocated: 40, workDays: 7.36 }),
    contribution({ ym: '2027-01', label: 'Restricted project', projectId: null, projectKey: undefined, restricted: true, assignmentId: null, activeDays: null, workDays: 3 }),
  ],
};
const blake = data.rows[0] as LoadRow;
const LIMITS = SETTINGS_DEFAULTS.loadBands;
const DAYS = { units: 'days', hoursPerDay: 7.5 } as const;
const HOURS = { units: 'hours', hoursPerDay: 7.5 } as const;

describe('Load model display', () => {
  it('OWN-D150-AC-20 [unit] a cell being previewed reads "not available" when the month has no capacity after the change, and a percentage otherwise, in the text and in the label', () => {
    expect(previewText({ before: 120, after: 0, availableDaysAfter: 0 })).toBe('not available');
    expect(previewText({ before: 120, after: 44.6, availableDaysAfter: 12 })).toBe('45%');
    expect(previewLabel(blake, data.months[0] as never, 0, { before: 120, after: 0, availableDaysAfter: 0 })).toContain('not available (capacity 0) after the change, 120% now');
    expect(previewLabel(blake, data.months[0] as never, 0, { before: 120, after: 60, availableDaysAfter: 21 })).toContain('60% allocated after the change, 120% now');
  });
  it('UI-477 cell text is the server percentage rounded, "—" with no assignment and "0%" for an idle assignment', () => {
    expect(cellText(blake, 0)).toBe('120%');
    expect(cellText(blake, 1)).toBe('45%');
    expect(cellText(blake, 2)).toBe('0%');
    expect(cellText(blake, 3)).toBe('—');
    // OWN-D48: a month with capacity 0 on every working day reads "not available", and its accessible name says so
    const away = row({ availableDays: [18.4, 0, 16, 16] });
    expect(cellText(away, 1)).toBe('not available');
    expect(cellLabel(away, MONTHS[1] as Month, 1, LIMITS)).toBe('Blake, Jan 27: not available (capacity 0)');
    expect(cellText(row({ availableDays: [18.4, 0, 16, 16], assigned: [true, false, true, false] }), 1)).toBe('—'); // not on a project: no assignment
    expect(allocatedText(blake, 0)).toBe('120%');
    expect(allocatedText(blake, 2)).toBe('0%');
    expect(allocatedText(blake, 3)).toBe('—');
  });

  it('owner 2026-12-30: with a filter that leaves projects out, the name of a cell says both figures; the band, the flag and the count are those of the whole load', () => {
    const part = row({ allocated: [40, 0, 0, 0], allocatedAll: [110.3, 45, 0, 0], band: ['heavy', 'light', 'none', 'none'], over: [true, false, false, false] });
    expect([leavesOut({ rows: [part] }), leavesOut(data)]).toEqual([true, false]);
    expect([cellText(part, 0), wholeText(part, 0), wholeText(blake, 0)]).toEqual(['40%', '110.3%', null]); // the flag is not about the 40: no decimal there
    expect(cellLabel(part, MONTHS[0] as Month, 0, LIMITS)).toBe('Blake, Dec 26: 40% allocated on the projects shown, 110.3% in all, 110% to 130%, over-allocated');
    expect(cellLabel(part, MONTHS[1] as Month, 1, LIMITS)).toBe('Blake, Jan 27: 0% allocated on the projects shown, 45% in all, under 75%');
    expect(overCount({ ...data, rows: [part] }, 0)).toBe(1);
  });

  it('owner 2026-12-30: a changed cell and its name never read the same figure before and after', () => {
    const change = { before: 110, after: 110.3, overBefore: false, overAfter: true, availableDaysAfter: 20 };
    const edge = row({ allocated: [110, 0, 0, 0], over: [false, false, false, false] });
    expect([previewBefore(edge, 0, change), previewText(change)]).toEqual(['110.0%', '110.3%']);
    expect(previewLabel(edge, MONTHS[0] as Month, 0, change)).toBe('Blake, Dec 26: 110.3% allocated after the change, 110.0% now');
    expect(previewBefore(row({}), 3, change)).toBe('—');
    const small = { before: 45.06, after: 45.12, overBefore: false, overAfter: false, availableDaysAfter: 20 }; // the server lists it: more than 0.05
    expect(previewLabel(edge, MONTHS[0] as Month, 0, small)).toBe('Blake, Dec 26: 45.12% allocated after the change, 45.06% now');
  });

  it('UI-033 (OWN-D72) the legend has the six bands in band order, each on its own token (no ▲ marks: owner decision, 2026-12-20)', () => {
    const legend = legendBands(LIMITS);
    expect(legend.map((item) => item.label)).toEqual(['Under 75%', '75–90%', '90–110%', '110–130%', '130–150%', 'Over 150%']);
    expect(['none', ...legend.map((item) => item.band)]).toEqual(BAND_ORDER);
    expect(legend.map((item) => item.color)).toEqual(legend.map((item) => `var(--pp-heat-${item.band})`));
  });

  it('UI-033 / BR-LOAD-9..10 (OWN-D72) the bands at the default thresholds; "over-allocated" in the accessible name follows the row\'s over flag (above 110.05%, OWN-D74), never the band', () => {
    const band = (allocated: number) => loadBand(allocated / 100, SETTINGS_DEFAULTS.loadBands);
    expect([0, 74.9, 75, 89.9, 90, 100, 105, 110, 110.06, 130, 130.06, 149.9, 150].map(band)).toEqual(['none', 'light', 'under', 'under', 'full', 'full', 'full', 'full', 'heavy', 'heavy', 'over', 'over', 'critical']);
    const name = (allocated: number, over: boolean) => cellLabel(row({ allocated: [allocated], assigned: [true], band: [band(allocated)], over: [over] }), MONTHS[0] as Month, 0, LIMITS);
    expect(name(80, false)).toBe('Blake, Dec 26: 80% allocated, 75% to 90%');
    expect(name(100, false)).toBe('Blake, Dec 26: 100% allocated, 90% to 110%');
    expect(name(105, false)).toBe('Blake, Dec 26: 105% allocated, 90% to 110%');
    expect(name(110, false)).toBe('Blake, Dec 26: 110% allocated, 90% to 110%');
    expect(name(110.4, true)).toBe('Blake, Dec 26: 110.4% allocated, 110% to 130%, over-allocated'); // owner 2026-12-30: never 110% on a cell that is over
    expect(name(140, true)).toBe('Blake, Dec 26: 140% allocated, 130% to 150%, over-allocated');
    expect(name(160, true)).toBe('Blake, Dec 26: 160% allocated, 150% or more, over-allocated');
    expect(Object.values(bandWords(LIMITS)).join(' ')).not.toContain('over-allocated');
  });

  it('OWN-D111 [unit] the legend and the words of a cell follow the limits of Settings; over-allocated stays the row\'s own flag (OWN-D74)', () => {
    const limits = [0.6, 0.75, 1.15, 1.4, 2];
    expect(legendBands(limits).map((item) => item.label)).toEqual(['Under 60%', '60–75%', '75–115%', '115–140%', '140–200%', 'Over 200%']);
    expect(Object.values(bandWords(limits))).toEqual(['no assignment', 'under 60%', '60% to 75%', '75% to 115%', '115% to 140%', '140% to 200%', '200% or more']);
    const name = (allocated: number, over: boolean) => cellLabel(row({ allocated: [allocated], assigned: [true], band: [loadBand(allocated / 100, limits)], over: [over] }), MONTHS[0] as Month, 0, limits);
    expect(name(80, false)).toBe('Blake, Dec 26: 80% allocated, 75% to 115%');
    expect(name(112, true)).toBe('Blake, Dec 26: 112% allocated, 75% to 115%, over-allocated');
  });

  it('OWN-D73 a project manager\'s cell is named with its figure and says it is not measured, never with a band or "over-allocated"; the visible text stays in the name; the footer does not count the row', () => {
    const manager = row({ kind: 'project-manager', name: 'Morgan', band: ['light', 'light', 'light', 'light'], over: [false, false, false, false], availableDays: [18.4, 16, 16, 16] });
    expect(MONTHS.map((m, i) => cellLabel(manager, m, i, LIMITS))).toEqual([
      `Morgan, Dec 26: 120% allocated, ${NOT_MEASURED}`, `Morgan, Jan 27: 45% allocated, ${NOT_MEASURED}`, `Morgan, Feb 27: 0% allocated, ${NOT_MEASURED}`, `Morgan, Mar 27: no assignment, ${NOT_MEASURED}`,
    ]);
    expect(cellLabel({ ...manager, availableDays: [18.4, 0, 16, 16] }, MONTHS[1] as Month, 1, LIMITS)).toBe(`Morgan, Jan 27: not available (capacity 0), ${NOT_MEASURED}`);
    expect(NOT_MEASURED).toBe('project manager, not measured against the load colours');
    expect(overCount({ ...data, rows: [...data.rows, manager] }, 0)).toBe(1); // Blake only
  });

  it('UI-804 the cell detail panel prints days of work with at most 2 decimals (1.145 -> 1.15, 2.305 -> 2.31), trimmed, never 3', () => {
    expect(workText(1.145, DAYS)).toBe('1.15 days of work');
    expect(availableText(2.305, DAYS)).toBe('2.31 days');
    expect(workText(1.1449999999999998, DAYS)).toBe('1.15 days of work');
    expect(workText(2.5, DAYS)).toBe('2.5 days of work');
    expect(contributionText(contribution({ workDays: 1.145 }), DAYS).detail).toBe('70% allocated · 23 of 23 working days · 1.15 days of work');
    expect(contributionText(contribution({ workDays: 2.305, allocationPercent: 12.5 }), DAYS).detail).toContain('2.31 days of work');
    // a project beyond the planning horizon is counted, and says it has no schedule
    expect(contributionText(contribution({ noSchedule: true }), DAYS).detail).toBe('70% allocated · 23 of 23 working days · 12.88 days of work · no schedule');
    // UC-14-AC-01 (OWN-D97): a project that cannot be scheduled yet adds no load, and its line says why
    expect(contributionText(contribution({ noSchedule: true, activeDays: 0, allocated: 0, workDays: 0 }), DAYS)).toEqual({ name: 'Delta', detail: '70% allocated · no schedule, so it adds no load' });
    expect(workText(1.145, HOURS)).toBe('8.6 hours of work'); // hours keep one decimal
  });

  it('UI-460 capacity reads "80% capacity" (OWN-D46: the screens say capacity) or says it is not set and counted at 100%', () => {
    expect(availabilityText(80)).toBe('80% capacity');
    expect(availabilityText(null)).toBe('not set (counted 100%)');
    // UC-16: a capacity that changes inside the month is said in the cell breakdown
    expect(capacityInMonthText(row({}), 0)).toBe('80% capacity');
    expect(capacityInMonthText(row({ availabilityChanges: [[{ from: '2026-12-14', percent: 50 }, { from: '2026-12-28', percent: null }], [], [], []] }), 0)).toBe('80% capacity, 50% from 12/14/26, not set from 12/28/26');
  });

  it('UI-461 the global unit changes the days-of-work figures only: 20.24 days is 151.8 hours at 7.5 hours a day', () => {
    expect(workText(20.24, DAYS)).toBe('20.24 days of work');
    expect(workText(20.24, HOURS)).toBe('151.8 hours of work');
    expect(workText(1, DAYS)).toBe('1 day of work');
    expect(allocatedText(blake, 0)).toBe('120%'); // a percentage never depends on the unit
  });

  it('owner 2026-12-30: a month in which the person is away on some days says of how many days the share is', () => {
    expect(contributionText(contribution({ activeDays: 10, availableWeekdays: 10, weekdays: 20, allocated: 70, workDays: 7 }), DAYS).detail).toBe('70% allocated · 10 of the 10 working days they are available (20 in the month) · 7 days of work');
  });

  it('UI-460 a cell lists its own contributions with allocation, weekdays and work, and a restricted one reads as the server labelled it', () => {
    const december = cellContributions(data, blake, '2026-12');
    expect(december.map((c) => c.label)).toEqual(['Delta', 'Gamma Hand-over']);
    expect(contributionText(december[0] as LoadContribution, DAYS)).toEqual({ name: 'Delta', detail: '70% allocated · 23 of 23 working days · 12.88 days of work' });
    expect(contributionText(december[1] as LoadContribution, HOURS)).toEqual({ name: 'Gamma Hand-over', detail: '40% allocated · 23 of 23 working days · 55.2 hours of work' });
    const restricted = cellContributions(data, blake, '2027-01')[0] as LoadContribution;
    expect(contributionText(restricted, DAYS)).toEqual({ name: 'Restricted project', detail: '70% allocated · 3 days of work' });
    expect(cellContributions(data, blake, '2027-03')).toEqual([]);
  });

  it('UI-033 a cell is named with person, month, figure and the band in words; the over-allocated column counts its rows', () => {
    expect(cellLabel(blake, MONTHS[0] as Month, 0, LIMITS)).toBe('Blake, Dec 26: 120% allocated, 110% to 130%, over-allocated');
    expect(cellLabel(blake, MONTHS[3] as Month, 3, LIMITS)).toBe('Blake, Mar 27: no assignment');
    expect(cellLabel(blake, MONTHS[2] as Month, 2, LIMITS)).toBe('Blake, Feb 27: 0% allocated, nothing this month');
    expect([0, 1].map((c) => overCount(data, c))).toEqual([1, 0]);
  });
});

describe('Utilisation chart model', () => {
  it('UI 4.5.1 one bar per month, the sum of the rows, which is team[] and teamAvailableDays[] when everyone is shown; the tooltip headline and the contributions by project', () => {
    const bars = barSummaries(data);
    const first = bars[0] as (typeof bars)[number];
    expect(bars.map((b) => [b.ym, b.work, b.available])).toEqual(data.months.map((m, i) => [m.ym, data.team[i], data.teamAvailableDays[i]]));
    expect(tooltipHeadline(first, DAYS)).toBe('Dec 26 · Project work 40.48 days of 36.8 days of capacity'); // OWN-D46
    expect(first.contributions.map((c) => [c.name, c.days])).toEqual([['Delta', 12.88], ['Gamma Hand-over', 7.36]]);
    expect((bars[1] as (typeof bars)[number]).contributions.map((c) => c.name)).toEqual(['Restricted project']);
    // OWN-D97: a project that adds no load is not in the month's work
    const unsized = barSummaries({ ...data, contributions: [contribution({ ym: '2027-02', noSchedule: true, activeDays: 0, allocated: 0, workDays: 0 })] });
    expect(unsized[2]?.contributions).toEqual([]);
  });

  it('owner 2026-12-30: with a person filter the bars and the capacity are those of the people shown, as the tooltip is; the caption says what is left out', () => {
    const one = barSummaries({ ...data, rows: [blake] })[0];
    expect([one?.work, one?.available]).toEqual([20.24, 18.4]); // team[] stays everyone's: 40.48 of 36.8
    expect((one?.contributions ?? []).reduce((sum, c) => sum + c.days, 0)).toBeCloseTo(one?.work ?? 0, 9);
    expect(tooltipHeadline(one as BarSummary, HOURS)).toBe('Dec 26 · Project work 151.8 hours of 138 hours of capacity');
    expect([chartCaption(true), chartCaption(false, true), chartCaption(true, true)]).toEqual(['Project work, the people shown', 'Project work on the projects shown, all people', 'Project work on the projects shown, the people shown']);
  });

  it('UI 4.5.1 the y axis takes a round top and the caption says when rows are hidden', () => {
    expect([0, 0.4, 147, 150, 150.2].map(chartTop)).toEqual([10, 20, 160, 160, 170]);
    expect(chartTicks(60)).toEqual([0, 10, 20, 30, 40, 50, 60]);
    expect(chartTicks(170)).toEqual([0, 50, 100, 150]);
    expect(chartTicks(330)).toEqual([0, 100, 200, 300]);
    expect([0, 0.4, 7, 47.38, 86.4, 120, 260].map(niceMax)).toEqual([1, 0.5, 10, 50, 100, 200, 500]);
    expect(chartCaption()).toBe('Project work, all people'); // OWN-D55: one form, no "some rows hidden"
  });
});

describe('Range and grid navigation', () => {
  it('UI-460 months pan by three and the covered range is the response months', () => {
    expect(shiftMonth('2026-11', 3)).toBe('2027-02');
    expect(shiftMonth('2027-01', -3)).toBe('2026-10');
    expect(coveredRange(data)).toEqual({ from: '2026-12', to: '2027-03' });
    expect(panRange({ from: '2026-12', to: '2027-11' }, 1)).toEqual({ from: '2027-03', to: '2028-02' });
    expect(panRange({ from: '2026-12', to: '2027-11' }, -1)).toEqual({ from: '2026-09', to: '2027-08' });
    expect(coveredRange({ months: [] })).toBeNull();
  });

  it('UI-460 arrows move across the cells, Home and End go to the row ends, the grid does not wrap', () => {
    expect(nextCell({ row: 0, col: 0 }, 'ArrowRight', 2, 4)).toEqual({ row: 0, col: 1 });
    expect(nextCell({ row: 0, col: 3 }, 'ArrowRight', 2, 4)).toEqual({ row: 0, col: 3 });
    expect(nextCell({ row: 0, col: 0 }, 'ArrowDown', 2, 4)).toEqual({ row: 1, col: 0 });
    expect(nextCell({ row: 1, col: 2 }, 'ArrowUp', 2, 4)).toEqual({ row: 0, col: 2 });
    expect(nextCell({ row: 1, col: 2 }, 'Home', 2, 4)).toEqual({ row: 1, col: 0 });
    expect(nextCell({ row: 1, col: 2 }, 'End', 2, 4)).toEqual({ row: 1, col: 3 });
    expect(nextCell({ row: 1, col: 2 }, 'Home', 2, 4, true)).toEqual({ row: 0, col: 0 });
    expect(nextCell({ row: 0, col: 0 }, 'a', 2, 4)).toBeNull();
  });
});

describe('OWN-D25 paused days in a Load cell', () => {
  it('OWN-D173-AC-18 [unit] a person is away in a month with a day of no capacity, whether it starts so or comes to it; an unset or a lower capacity is not away', () => {
    expect(awayInMonth({ availability: [0], availabilityChanges: [[{ from: '2027-01-04', percent: 100 }]] }, 0)).toBe(true);
    expect(awayInMonth({ availability: [100], availabilityChanges: [[{ from: '2026-12-24', percent: 0 }]] }, 0)).toBe(true);
    expect(awayInMonth({ availability: [null], availabilityChanges: [[{ from: '2026-12-24', percent: 50 }, { from: '2026-12-28', percent: null }]] }, 0)).toBe(false);
  });

  it('words the pause and adds it to the contribution detail only when something is paused', () => {
    expect(pausedText(1)).toBe('paused 1 day');
    expect(pausedText(12)).toBe('paused 12 days');
    expect(contributionText(contribution({ workDays: 1.145 }), DAYS, { paused: 5, done: 0 }).detail).toBe('70% allocated · 23 of 23 working days · 1.15 days of work · paused 5 days');
    expect(contributionText(contribution({ workDays: 1.145 }), DAYS).detail).not.toContain('paused');
  });

  it('owner 2026-12-30: the days after the work is finished read "no work left", apart from the days of a wait or without capacity', () => {
    const pause = { rowKey: 'p1', ym: '2026-12', projectId: 'prj1', label: 'Delta', assignmentId: 'a1', pausedDays: 8, doneDays: 3 };
    const said = (pauses: LoadPause[]) => contributionText(contribution({ workDays: 4 }), DAYS, idleOf(pauses, 'a1')).detail.replace('70% allocated · 23 of 23 working days · 4 days of work', '');
    expect(said([pause])).toBe(' · paused 5 days · no work left on 3 days');
    expect(said([{ ...pause, awayDays: 5 }])).toBe(' · no work left on 3 days'); // days of leave are no days of theirs: the line gives the days they are available
    expect(said([{ ...pause, awayDays: 1 }])).toBe(' · paused 4 days · no work left on 3 days');
    expect(said([{ ...pause, pausedDays: 1, doneDays: 1 }])).toBe(' · no work left on 1 day');
    expect(said([{ ...pause, assignmentId: 'a2' }])).toBe('');
  });
});

describe('UC-40 the open breakdown follows its person and month', () => {
  const open = { rowKey: 'p2', ym: '2027-01' };
  it('UC-40-AC-01 [unit] a person added above while the popover is open: it still names the same person and month', () => {
    expect(resolveOpenCell(open, data.rows, data.months)).toEqual({ row: 1, col: 1 });
    const added = [row({ key: 'p0', personId: 'p0', name: 'Casey' }), ...data.rows]; // the plan changed in the background
    const now = resolveOpenCell(open, added, data.months);
    expect(now).toEqual({ row: 2, col: 1 });
    expect(added[now?.row ?? -1]?.name).toBe('Avery');
    expect(data.months[now?.col ?? -1]?.ym).toBe('2027-01');
    // the months moved on by one (the window pans): the same month is one column earlier
    expect(resolveOpenCell(open, added, data.months.slice(1))).toEqual({ row: 2, col: 0 });
  });
  it('UC-40-AC-01 [unit] it closes when that cell is gone: the person left the table, or the month left the range', () => {
    expect(resolveOpenCell(open, data.rows.filter((r) => r.key !== 'p2'), data.months)).toBeNull();
    expect(resolveOpenCell(open, data.rows, data.months.filter((m) => m.ym !== '2027-01'))).toBeNull();
    expect(resolveOpenCell(null, data.rows, data.months)).toBeNull();
  });
  it('UC-40-AC-01 [unit] a cell button is found by person and month, never by row and column number', () => {
    expect(cellKey('p2', '2027-01')).toBe('p2|2027-01');
    expect(cellKey('p2', '2027-01')).not.toBe(cellKey('p1', '2027-01'));
  });
});

describe('the drawer of a cell (OWN-D141)', () => {
  it('OWN-D141-AC-01 says each project\'s part of the month, and nothing for a project that adds no load', () => {
    expect(shareTexts([contribution({ allocated: 22.72 })], 22.72, '23%')).toEqual(['23%']);
    const none = contribution({ allocated: 0, activeDays: 0, noSchedule: true });
    // owner 2026-12-30: 33.4 + 33.4 + 33.4 = 100.2 reads 100%, so one part takes the unit that is missing; the line that adds no load takes none
    expect(shareTexts([none, ...[1, 2, 3].map(() => contribution({ allocated: 33.4 }))], 100.2, '100%')).toEqual([null, '34%', '33%', '33%']);
    expect(shareTexts([contribution({ allocated: 60.15 }), contribution({ allocated: 50.15 })], 110.3, '110.3%')).toEqual(['60.2%', '50.1%']); // the decimals of the total
    expect(shareTexts([contribution({ allocated: 22.56 }), contribution({ allocated: 22.56 })], 45.12, '45.12%')).toEqual(['22.56%', '22.56%']);
    expect(contributionText(contribution({ restricted: true, allocationPercent: null, activeDays: null, allocated: 22.727272 }), DAYS).detail).toBe('23% allocated · 12.88 days of work');
  });
  it('OWN-D141-AC-01 offers the edit for a visible project with an allocation only', () => {
    expect(editableAssignment(contribution({ assignmentVersion: 4 }))).toEqual({ id: 'a1', version: 4, allocationPercent: 70 });
    expect(editableAssignment(contribution({ allocationPercent: 0 }))).toMatchObject({ allocationPercent: 0 });
    for (const over of [{ restricted: true }, { projectId: null }, { assignmentId: null }, { assignmentVersion: null }, { allocationPercent: null }]) expect(editableAssignment(contribution(over))).toBeNull();
  });
});
