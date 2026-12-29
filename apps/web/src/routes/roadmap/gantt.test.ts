// P6a (unit): the pure Roadmap module: scale, ranges, header, bar geometry, names, the expanded block, windowing.
import { describe, expect, it } from 'vitest';
import { dayNumber, monthEnd } from '@pp/engine';
import {
  GROUP_HEIGHT, PX_PER_DAY, ROW_HEIGHT, SUB_HEIGHT, INFO_LINE_HEIGHT, barGeometry, barName, barNote, bandName, buildHeader, chartRange, chunksFor, scopeDays, deadlineName, extendRange, idleName, idleSpan, fillRange, fitWindowDays, fitZoom, ghostsOf, infoLines, isoWeekNumber,
  POSITION_STATE_KEY, TODAY_LEAD_PX, layoutRows, leftEdge, milestoneName, onScrollbar, openingPosition, parseRange, positionFromState, scrollLeftFor, scrollTopFor, stateWithPosition, topRow, parseZoom, spanWidth, subRows, trackWidth, visibleSlice, waitGeometry, waitName, xOf,
} from './gantt.ts';
import type { ChartPosition, NameContext, RoadmapMilestone, RoadmapMonth, RoadmapProject, RoadmapRow } from './gantt.ts';

const MONTHS: RoadmapMonth[] = Array.from({ length: 12 }, (_, i) => {
  const index = 2026 * 12 + 11 + i;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const end = Number(monthEnd(index).slice(8, 10));
  const fiscalQuarter = [2, 2, 2, 3, 3, 3, 4, 4, 4, 1, 1, 1][month - 1] as number; // the fiscal year starts in October
  const fiscalYear = month >= 10 ? year + 1 : year;
  return { ym, index, label: `${names[month - 1]} ${String(year).slice(2)}`, start: `${ym}-01`, end: `${ym}-${String(end).padStart(2, '0')}`, weekdays: 21, fiscalYear, fiscalQuarter, fiscalLabel: `Q${fiscalQuarter} FY${fiscalYear}` };
});
const RANGE = chartRange(MONTHS); // 2026-12-01 .. 2027-11-30

function project(overrides: Record<string, unknown> = {}): RoadmapProject {
  const base = {
    projectId: 'prj_a', id: 'prj_a', version: 1, empty: false, milestonesOutsideRange: 0, key: 'alpha', title: 'Alpha', displayName: 'Alpha', rank: null, groupId: null, type: 'work', lifecycle: 'active', health: 'on-track', statusLabel: 'Active',
    goalIds: ['gol_1'],
    schedule: { anchor: '2027-02-01', start: '2027-02-01', finish: '2027-02-24', finishSource: 'calculated', state: 'scheduled', missing: [], driver: 'effort', governingDeadline: null, sizeDays: 10, remainingDays: 10, sizeBand: 'S', sizeSource: 'entered', ratePerDay: 0.56, durationWorkingDays: 18 },
    geometry: { left: 0, width: 0, startsBeforeWindow: false, endsAfterWindow: false, openEnded: false, outsideWindow: false, unscheduled: false, missing: [], deadlineMarks: [] },
    people: [], milestones: [], deadlines: [], dependencies: [], notes: [], noteCount: 0, externalRefs: [],
  };
  return { ...base, ...overrides } as unknown as RoadmapProject;
}
const withSchedule = (schedule: Record<string, unknown>, geometry: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
  const base = project();
  return project({ schedule: { ...base.schedule, ...schedule }, geometry: { ...base.geometry, ...geometry }, ...extra });
};

const NAMES: NameContext = { today: '2026-12-04', people: new Map([['per_a', 'Avery']]), goals: new Map([['gol_1', 'Security first']]) };

describe('scale and zoom (UI-230)', () => {
  it('a 30-day bar is 480, 120 and 48 px at week, month and quarter; the scale is 16, 4 and 1.6 px per day', () => {
    expect(PX_PER_DAY).toEqual({ week: 16, month: 4, quarter: 1.6 });
    expect(['week', 'month', 'quarter'].map((zoom) => spanWidth('2027-02-01', '2027-03-02', zoom as 'week'))).toEqual([480, 120, 48]);
  });
  it('an unknown zoom falls back to month; the removed `year` value does too (OWN-D1); Fit picks the largest zoom that fits and `quarter` when none does', () => {
    expect(parseZoom('quarter')).toBe('quarter');
    expect(parseZoom('decade')).toBe('month');
    expect(parseZoom('year')).toBe('month');
    expect(parseZoom(null)).toBe('month');
    expect(fitZoom(365, 834)).toBe('quarter'); // 365 x 1.6 = 584 fits, 365 x 4 = 1460 does not
    expect(fitZoom(365, 1500)).toBe('month');
    expect(fitZoom(365, 100)).toBe('quarter');
  });
});

describe('the month range (UI-231, API-095)', () => {
  it('a malformed month, a reversed range and one over 36 months are invalid; a missing range is the default', () => {
    expect(parseRange(null, null)).toEqual({ range: null, invalid: false });
    expect(parseRange('2027-13', null)).toEqual({ range: null, invalid: true });
    expect(parseRange('2027-00', '2027-05')).toEqual({ range: null, invalid: true });
    expect(parseRange('2027-05', '2027-04')).toEqual({ range: null, invalid: true });
    expect(parseRange('2026-01', '2029-01')).toEqual({ range: null, invalid: true }); // 37 months
    expect(parseRange('2026-01', '2028-12')).toEqual({ range: { from: '2026-01', to: '2028-12' }, invalid: false }); // 36 months
    expect(parseRange('2027-01', '2027-06').range).toEqual({ from: '2027-01', to: '2027-06' });
  });
  it('one bound alone is completed to twelve months', () => {
    expect(parseRange('2027-01', null).range).toEqual({ from: '2027-01', to: '2027-12' });
    expect(parseRange(null, '2027-12').range).toEqual({ from: '2027-01', to: '2027-12' });
  });
  it('a pan extends the loaded range by three months and drops the far chunk past 36 months', () => {
    expect(extendRange({ from: '2026-12', to: '2027-11' }, 'right')).toEqual({ from: '2026-12', to: '2028-02' });
    expect(extendRange({ from: '2026-12', to: '2027-11' }, 'left')).toEqual({ from: '2026-09', to: '2027-11' });
    expect(extendRange({ from: '2026-01', to: '2028-12' }, 'right')).toEqual({ from: '2026-04', to: '2029-03' });
    expect(extendRange({ from: '2026-01', to: '2028-12' }, 'left')).toEqual({ from: '2025-10', to: '2028-09' });
  });
});

describe('quarter zoom fills the track and pans (UI-230, UI-231, R1BF round 2)', () => {
  const twelve = { from: '2026-12', to: '2027-11' };
  it('12 months at quarter zoom leave room, so the range grows to the viewport; month zoom and a full range stay as they are', () => {
    // 1400 px of track at 1.6 px/day is 875 days, about 29 months: the range grows to 29 months from its own start.
    expect(fillRange(twelve, 'quarter', 1400)).toEqual({ from: '2026-12', to: '2029-04' });
    expect(fillRange(twelve, 'month', 1400)).toEqual(twelve); // 365 x 4 = 1460 already fills
    expect(fillRange(twelve, 'week', 1400)).toEqual(twelve);
    expect(fillRange({ from: '2026-12', to: '2029-11' }, 'quarter', 5000)).toEqual({ from: '2026-12', to: '2029-11' }); // 36 months is the cap
    expect(fillRange(twelve, 'quarter', 5000)).toEqual({ from: '2026-12', to: '2029-11' });
    expect(fillRange(twelve, 'quarter', 0)).toEqual(twelve);
  });
  it('a pan past the loaded edge asks for as many 3-month chunks as the missing pixels need', () => {
    expect(chunksFor(10, 'quarter')).toBe(1);
    expect(chunksFor(1000, 'quarter')).toBe(Math.ceil(Math.ceil(1000 / (1.6 * 30.4375)) / 3));
    expect(chunksFor(1000, 'quarter')).toBe(7);
  });
  it('Fit measures the default 12-month window, not the months a pan loaded', () => {
    const months = Array.from({ length: 24 }, (_, i) => {
      const y = 2026 + Math.floor((11 + i) / 12);
      const m = ((11 + i) % 12) + 1;
      const ym = `${y}-${String(m).padStart(2, '0')}`;
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return { ym, start: `${ym}-01`, end: `${ym}-${last}` } as never;
    });
    expect(fitWindowDays(months)).toBe(365);
  });
});

describe('geometry', () => {
  it('the track runs from the first day of the first month to the last day of the last, 365 days at 4 px', () => {
    expect(RANGE).toEqual({ startDate: '2026-12-01', endDate: '2027-11-30', days: 365 });
    expect(trackWidth(RANGE, 'month')).toBe(1460);
    expect(xOf('2026-12-04', RANGE, 'month')).toBe(12);
  });
  it('a bar spans its start and finish days; Alpha is 24 days: 384, 96, 38.4 and 14.4 px', () => {
    const geometry = barGeometry(project(), RANGE, 'month');
    expect(geometry.left).toBe(xOf('2027-02-01', RANGE, 'month'));
    expect(geometry.width).toBe(96);
    expect(barGeometry(project(), RANGE, 'week').width).toBe(384);
    expect(barGeometry(project(), RANGE, 'quarter').width).toBeCloseTo(38.4, 6);
    expect(geometry.note).toBeNull();
  });
  it('an unscheduled bar is hatched, runs to the stretched finish and says what is missing in the words start, scope, people', () => {
    const kappa = withSchedule({ state: 'unscheduled', start: '2026-12-04', finish: '2027-06-01', missing: ['start', 'size', 'allocation'] }, { unscheduled: true, missing: ['start', 'size', 'allocation'] });
    const geometry = barGeometry(kappa, RANGE, 'month');
    expect(geometry.unscheduled).toBe(true);
    expect(geometry.width).toBe((dayNumber('2027-06-01') - dayNumber('2026-12-04') + 1) * 4);
    expect(geometry.note).toBe('No schedule: missing start, scope, people');
    expect(barNote(withSchedule({ state: 'unscheduled', missing: ['allocation'] }))).toBe('No schedule: missing people');
  });
  it('a project beyond the horizon runs to the right edge with the right glyph; one ending after the window gets the outlined glyph', () => {
    const beyond = barGeometry(withSchedule({ state: 'beyond-horizon', finish: null }, { openEnded: true }), RANGE, 'month');
    expect(beyond.beyondHorizon).toBe(true);
    expect(beyond.left + beyond.width).toBe(trackWidth(RANGE, 'month'));
    expect(beyond.note).toBe('Runs past the planning horizon');
    const after = barGeometry(withSchedule({ finish: '2028-02-01' }, { endsAfterWindow: true }), RANGE, 'month');
    expect(after.endsAfterWindow).toBe(true);
    expect(after.left + after.width).toBe(trackWidth(RANGE, 'month')); // clipped at the window edge
  });
  it('a bar that starts before the window is clipped at the left edge with the left glyph (Eta)', () => {
    const eta = barGeometry(withSchedule({ start: '2026-10-05', finish: '2027-09-30', finishSource: 'entered' }, { startsBeforeWindow: true }), RANGE, 'month');
    expect(eta.left).toBe(0);
    expect(eta.startsBeforeWindow).toBe(true);
  });
  it('a project outside the window is a dimmed sliver at its edge with no glyph', () => {
    const before = barGeometry(withSchedule({ start: '2026-01-05', finish: '2026-03-01' }, { outsideWindow: true, startsBeforeWindow: true }), RANGE, 'month');
    expect(before.sliver).toBe('left');
    expect(before.left).toBe(0);
    expect(before.startsBeforeWindow).toBe(false);
    const after = barGeometry(withSchedule({ start: '2028-01-05', finish: '2028-03-01' }, { outsideWindow: true }), RANGE, 'month');
    expect(after.sliver).toBe('right');
    expect(after.left + after.width).toBe(trackWidth(RANGE, 'month'));
  });
  it('a project that finishes after its deadline draws no overrun stripe and carries no note (OWN-D4)', () => {
    const after = withSchedule({ finish: '2027-02-26', governingDeadline: { date: '2027-02-19', milestoneId: 'mil_1', type: 'soft' } });
    const geometry = barGeometry(after, RANGE, 'month');
    expect(geometry).not.toHaveProperty('overrun');
    expect(geometry.note).toBeNull();
    expect(barNote(after)).toBeNull();
    // the bar runs to the End date and is drawn the same as without the deadline
    expect(geometry.left + geometry.width).toBe(xOf('2027-02-26', RANGE, 'month') + 4);
    expect(barName(after, geometry, NAMES)).not.toMatch(/\blate\b|after the deadline|past the deadline/i);
  });
});

describe('the timeline header (UI-230)', () => {
  it('month zoom has 12 month bands Dec 26 to Nov 27 with week ticks', () => {
    const header = buildHeader(MONTHS, RANGE, 'month');
    expect(header.top.map((cell) => cell.label)).toEqual(['Dec 26', 'Jan 27', 'Feb 27', 'Mar 27', 'Apr 27', 'May 27', 'Jun 27', 'Jul 27', 'Aug 27', 'Sep 27', 'Oct 27', 'Nov 27']);
    expect(header.top[0]).toMatchObject({ ym: '2026-12', left: 0, width: 31 * 4 });
    expect(header.bottom[0]).toMatchObject({ label: '1', left: 0 });
    expect(header.bottom.slice(0, 3).map((cell) => cell.label)).toEqual(['1', '7', '14']); // Dec 1 is a Tuesday: a short first tick, then Mondays
  });
  it('quarter zoom shows fiscal quarters over month ticks. week zoom week bands over day ticks', () => {
    const quarter = buildHeader(MONTHS, RANGE, 'quarter');
    expect(quarter.top.map((cell) => cell.label)).toEqual(['Q1 FY2027', 'Q2 FY2027', 'Q3 FY2027', 'Q4 FY2027', 'Q1 FY2028']);
    expect(quarter.bottom).toHaveLength(12);
    const week = buildHeader(MONTHS, RANGE, 'week');
    expect(week.bottom).toHaveLength(365);
    expect(week.top[0]?.label).toBe('Wk 49 · 12/1/26');
    expect(week.top[1]?.label).toBe('Wk 50 · 12/7/26');
  });
  it('ISO week numbers follow the week of the Thursday', () => {
    expect(isoWeekNumber('2026-12-04')).toBe(49);
    expect(isoWeekNumber('2027-01-01')).toBe(53); // a Friday: its Thursday is 2026-12-31
    expect(isoWeekNumber('2027-01-04')).toBe(1);
  });
});

describe('accessible names (UI-052, the mark table of section 2.9)', () => {
  const milestone = { id: 'mil_1', milestoneId: 'mil_1', number: 2, name: 'Supervised cycle run', date: '2027-02-22', plannedDate: '2027-02-10', state: 'open', status: 'upcoming', statusLabel: 'Upcoming', taskIds: [], version: 1, x: 1 } as RoadmapMilestone;
  it('a milestone reads number, name, date and status; done and late say so (OWN-D37: no owner, no actual date, no "date unconfirmed")', () => {
    expect(milestoneName(milestone, NAMES)).toBe('Milestone 2, Supervised cycle run, 2/22/27, upcoming');
    expect(milestoneName({ ...milestone, state: 'done' }, NAMES)).toBe('Milestone 2, Supervised cycle run, 2/22/27, done');
    expect(milestoneName({ ...milestone, date: '2026-12-01', state: 'late' }, NAMES)).toBe('Milestone 2, Supervised cycle run, 12/1/26, late by 3 days');
    // OWN-D80: one with no entered date says that its date is calculated; an entered date wins over the planned one
    expect(milestoneName({ ...milestone, date: null }, NAMES)).toBe('Milestone 2, Supervised cycle run, calculated 2/10/27, upcoming');
    expect(milestoneName({ ...milestone, date: null, plannedDate: '2026-12-01', state: 'late' }, NAMES)).toBe('Milestone 2, Supervised cycle run, calculated 12/1/26, late by 3 days');
  });
  it('deadlines and calendar windows follow the section 2.9 patterns', () => {
    const deadline = { id: 'mil_d', milestoneId: 'mil_d', name: 'Framework 8 end of support', date: '2026-12-31', x: 1, type: 'hard', status: 'upcoming', governing: true, version: 1 } as const;
    expect(deadlineName(deadline)).toBe('Hard deadline 12/31/26: Framework 8 end of support');
    expect(deadlineName({ ...deadline, type: 'soft' })).toBe('Soft deadline 12/31/26: Framework 8 end of support');
    expect(deadlineName({ ...deadline, type: null })).toBe('Deadline, type not set, 12/31/26: Framework 8 end of support');
    expect(bandName({ id: 'e', version: 1, name: 'Year-end change freeze', kind: 'freeze', start: '2026-12-21', finish: '2027-01-04', scope: 'all', projectIds: [], blocksMilestones: true })).toBe('Year-end change freeze, change freeze, 12/21/26 to 1/4/27');
  });
});

describe('the expanded block (UI-928)', () => {
  const alpha = project({
    people: [
      { personId: 'per_a', name: 'Avery', kind: 'team', assignmentId: 'asg_1', assignmentVersion: 1, allocationPercent: 50 },
      { personId: 'per_a', name: 'Avery', kind: 'team', assignmentId: 'asg_2', assignmentVersion: 1, allocationPercent: 65 },
      { personId: 'per_d', name: 'Devon', kind: 'team', assignmentId: 'asg_3', assignmentVersion: 1, allocationPercent: null },
      { personId: 'per_r', name: 'Riley', kind: 'stakeholder', assignmentId: 'asg_4', assignmentVersion: 1, allocationPercent: 20 }, // OWN-D122
    ],
    deadlines: [{ id: 'mil_d', milestoneId: 'mil_d', name: 'Vendor support ends', date: '2027-03-31', x: 1, type: 'hard', status: 'upcoming', governing: true, version: 1 }],
  });
  it('UI-804 Scope and remaining days on the roadmap show one decimal, trimmed: 12.857 is 12.9, 4.05 is 4.1, 10.0 is 10', () => {
    const odd = withSchedule({ sizeDays: 12.857, remainingDays: 4.05 }, {}, {});
    expect(infoLines(odd, { units: 'days', hoursPerDay: 7.5 })).toContain('Scope 12.9 days, 4.1 remaining (S)');
    expect([scopeDays(10), scopeDays(0.5), scopeDays(2.133), scopeDays(1)]).toEqual(['10', '0.5', '2.1', '1']);
  });
  it('Alpha reads Start, End date, Scope, People, one line per person, the deadline', () => {
    expect(infoLines(alpha, { units: 'days', hoursPerDay: 7.5 })).toEqual([
      'Start Mon 2/1/27', 'End date Wed 2/24/27 (calculated)', 'Scope 10 days, 10 remaining (S)', 'People 56%', 'Avery 50%; Avery 65%', 'Devon no allocation', 'Riley stakeholder',
      '⚑ 3/31/27 hard deadline: Vendor support ends',
    ]);
  });
  it('an unscheduled project says what is missing, a project with no size says "not sized", an empty one says "No milestones.", hours follow the preference', () => {
    const none = withSchedule({ state: 'unscheduled', missing: ['start', 'allocation'], sizeDays: null, ratePerDay: null, sizeBand: null }, {}, { empty: true });
    const lines = infoLines(none, { units: 'days', hoursPerDay: 7.5 });
    expect(lines).toContain('no start date');
    expect(lines).toContain('No schedule: missing start, people');
    expect(lines).toContain('Scope not sized');
    expect(lines).toContain('No milestones.');
    expect(infoLines(alpha, { units: 'hours', hoursPerDay: 7.5 })).toContain('Scope 75 hours, 75 remaining (S)');
    const event = withSchedule({ finishSource: 'entered' }, {}, { type: 'event' });
    expect(infoLines(event, { units: 'days', hoursPerDay: 7.5 }).some((line) => line.startsWith('Scope') || line.startsWith('People'))).toBe(false);
    expect(infoLines(event, { units: 'days', hoursPerDay: 7.5 })).toContain('End date Wed 2/24/27 (entered)');
  });
  it('a long deadline name is cut at 90 characters', () => {
    const long = project({ deadlines: [{ id: 'd', milestoneId: 'd', name: 'x'.repeat(200), date: '2027-03-31', x: 1, type: null, status: 'upcoming', governing: true, version: 1 }] });
    const line = infoLines(long, { units: 'days', hoursPerDay: 7.5 }).find((l) => l.startsWith('⚑')) as string;
    expect(line).toBe(`⚑ 3/31/27 deadline, type not set: ${'x'.repeat(89)}…`);
  });
});

describe('sub-rows (UI-234)', () => {
  const m = (id: string, number: number, date: string | null, plannedDate: string | null = null) => ({ id, milestoneId: id, number, name: `M${number}`, date, plannedDate, state: 'open', status: 'upcoming', statusLabel: 'Upcoming', taskIds: [], version: 1, x: 1 });
  it('OWN-D80 [unit] lists the milestones by the date they show, entered or calculated, then number, and the out-of-range line; one with neither date is not in the chart; tasks are never rows', () => {
    const p = project({
      milestones: [m('b', 2, '2027-02-24'), m('a', 1, '2027-02-17'), m('c', 3, null), m('u', 5, null, '2027-02-19'), m('far', 6, null, '2031-01-01'), m('old', 4, '2026-01-01')],
      milestonesOutsideRange: 1,
    });
    const rows = subRows(p, RANGE);
    expect(rows.map((r) => (r.kind === 'milestone' ? `${r.milestone.id} ${r.date} ${r.calculated}` : r.kind))).toEqual(['a 2027-02-17 false', 'u 2027-02-19 true', 'b 2027-02-24 false', 'outside']);
    expect(JSON.stringify(rows)).not.toContain('No date');
  });
});

describe('ghost chips for hidden dependency targets (UI-113)', () => {
  const dependency = (id: string, target: Record<string, unknown> | null) => ({ id, version: 1, type: 'project', title: id, status: 'open', milestoneId: null, target, need: null, state: 'soon', landsLate: false, notes: [], close: '' });
  it('a target that is not among the visible rows is hidden by filters only while a filter is active; a restricted stub is always named', () => {
    const p = project({ dependencies: [dependency('d1', { projectId: 'prj_b', milestoneId: null }), dependency('d2', { projectId: 'prj_a', milestoneId: null }), dependency('d3', { projectId: null, milestoneId: null, restricted: true }), dependency('d4', null)] });
    const visible = new Set(['prj_a']);
    expect(ghostsOf(p, visible, true)).toEqual([{ dependencyId: 'd1', kind: 'hidden', projectId: 'prj_b' }, { dependencyId: 'd3', kind: 'restricted', projectId: null }]);
    expect(ghostsOf(p, visible, false)).toEqual([{ dependencyId: 'd3', kind: 'restricted', projectId: null }]);
  });
});

describe('layout and windowing (UI-233)', () => {
  const rows = (n: number): RoadmapRow[] => [
    { type: 'group', groupId: 'grp_1', name: 'G', projectCount: n },
    ...Array.from({ length: n }, (_, i) => ({ type: 'project' as const, project: project({ projectId: `prj_${i}`, key: `p${i}` }) })),
  ];
  const input = (n: number, open: string[] = []) => ({ rows: rows(n), expanded: new Set(open), range: RANGE, info: { units: 'days' as const, hoursPerDay: 7.5 }, filtersActive: false });
  it('only the rows in the viewport plus ten before and after are rendered; the rest is the spacer height', () => {
    const layout = layoutRows(input(120));
    expect(layout.rows).toHaveLength(121);
    expect(layout.height).toBe(GROUP_HEIGHT + 120 * ROW_HEIGHT);
    const top = visibleSlice(layout, 0, 650);
    expect(top.start).toBe(0);
    expect(top.end).toBeLessThanOrEqual(12 + 10 + 1);
    const middle = visibleSlice(layout, 3000, 650);
    expect(middle.end - middle.start).toBeLessThanOrEqual(11 + 20 + 1);
    expect(middle.start).toBeGreaterThan(30);
    const bottom = visibleSlice(layout, layout.height, 650);
    expect(bottom.end).toBe(121);
  });
  it('an expanded row is as tall as its sub-rows or its information block, whichever is more', () => {
    const open = rows(1);
    const first = open[1] as Extract<RoadmapRow, { type: 'project' }>;
    first.project = project({ key: 'p0', milestones: [1, 2, 3].map((n) => ({ id: `m${n}`, milestoneId: `m${n}`, number: n, name: `M${n}`, date: `2027-02-0${n}`, state: 'open', status: 'upcoming', statusLabel: 'Upcoming', taskIds: [], version: 1, x: 1 })) });
    const layout = layoutRows({ ...input(1), rows: open, expanded: new Set(['p0']) });
    const row = layout.rows[1];
    expect(row?.kind === 'project' && row.subs).toHaveLength(3);
    expect(row?.height).toBe(Math.max(ROW_HEIGHT + 3 * SUB_HEIGHT, ROW_HEIGHT + (row?.kind === 'project' ? row.info.length : 0) * INFO_LINE_HEIGHT));
  });
});

describe('the "No group" heading row (OWN-D9, OWN-D24)', () => {
  const none = (n: number): RoadmapRow => ({ type: 'group', groupId: null, name: 'No group', projectCount: n });
  it('is keyed `none`, comes after every group, and is laid out like any heading', () => {
    const rows: RoadmapRow[] = [
      { type: 'group', groupId: 'grp_1', name: 'G', projectCount: 1 }, { type: 'project', project: project({ projectId: 'prj_1', key: 'p1' }) },
      { type: 'group', groupId: 'grp_2', name: 'H', projectCount: 1 }, { type: 'project', project: project({ projectId: 'prj_3', key: 'p3' }) },
      none(2), { type: 'project', project: project({ projectId: 'prj_2', key: 'p2' }) }, { type: 'project', project: project({ projectId: 'prj_4', key: 'p4' }) },
    ];
    const layout = layoutRows({ rows, expanded: new Set(), range: RANGE, info: { units: 'days', hoursPerDay: 7.5 }, filtersActive: false });
    const keys = layout.rows.filter((r) => r.kind === 'group').map((r) => r.key);
    expect(keys).toEqual(['grp_1', 'grp_2', 'none']);
    expect(new Set(layout.rows.map((r) => r.key)).size).toBe(layout.rows.length);
    expect(layout.rows.filter((r) => r.kind === 'group').map((r) => r.kind === 'group' && r.name)).toEqual(['G', 'H', 'No group']);
    expect(layout.height).toBe(3 * GROUP_HEIGHT + 4 * ROW_HEIGHT);
  });
});

describe('OWN-D25 wait spans', () => {
  const wait = { name: 'Vendor approval', firstDay: '2027-03-01', endDate: '2027-03-12', days: 10 };
  it('names a wait: name, first day to end date and the working days', () => {
    expect(waitName(wait)).toBe('Wait: Vendor approval, 3/1/27 to 3/12/27, 10 working days');
    expect(waitName({ ...wait, endDate: '2027-03-01', days: 1 })).toBe('Wait: Vendor approval, 3/1/27 to 3/1/27, 1 working day');
  });
  it('shades from the first day to the end date, both included, and clips to the window', () => {
    const geometry = waitGeometry(wait, RANGE, 'month');
    expect(geometry).toEqual({ left: xOf('2027-03-01', RANGE, 'month'), width: 12 * PX_PER_DAY.month });
    const clipped = waitGeometry({ firstDay: '2026-11-20', endDate: '2026-12-04' }, RANGE, 'month');
    expect(clipped).toEqual({ left: 0, width: 4 * PX_PER_DAY.month });
    expect(waitGeometry({ firstDay: '2025-01-01', endDate: '2025-01-10' }, RANGE, 'month')).toBeNull();
    expect(waitGeometry({ firstDay: '2028-01-03', endDate: '2028-01-14' }, RANGE, 'month')).toBeNull();
  });
});

describe('OWN-D39 the stretch of a bar after the work is done', () => {
  // the dates are the engine's: `effortFinish` is the day the remaining work is used up, `finish` the End date, `driver` what holds it
  const held = (schedule: Record<string, unknown>, extra: Record<string, unknown> = {}) => withSchedule({ effortFinish: '2027-01-04', finish: '2027-02-05', driver: 'milestone', anchor: '2027-01-01', start: '2027-01-01', remainingDays: 2, ...schedule }, {}, extra);
  it('runs from the day after the work ends to the End date, and says what holds the End date', () => {
    expect(idleSpan(held({}))).toEqual({ firstDay: '2027-01-05', endDate: '2027-02-05', heldBy: 'milestone' });
    expect(idleSpan(held({ driver: 'wait', finish: '2027-03-12' }))).toEqual({ firstDay: '2027-01-05', endDate: '2027-03-12', heldBy: 'wait' });
    expect(idleName({ firstDay: '2027-01-05', endDate: '2027-02-05', heldBy: 'milestone' })).toBe('No work planned: 1/5/27 to 2/5/27 (the work is done; a milestone holds the End date)');
    expect(idleName({ firstDay: '2027-01-05', endDate: '2027-03-12', heldBy: 'wait' })).toBe('No work planned: 1/5/27 to 3/12/27 (the work is done; a wait holds the End date)');
    expect(idleName({ firstDay: '2027-01-05', endDate: '2027-02-05', heldBy: null })).toBe('No work planned: 1/5/27 to 2/5/27 (the work is done)');
  });
  it('is absent when the work ends on the End date, for an event, and for a project that is not scheduled or has no effort finish', () => {
    expect(idleSpan(held({ effortFinish: '2027-02-05', driver: 'effort' }))).toBeNull();
    expect(idleSpan(held({}, { type: 'event' }))).toBeNull();
    expect(idleSpan(held({ state: 'unscheduled' }))).toBeNull();
    expect(idleSpan(held({ state: 'beyond-horizon', finish: null }))).toBeNull();
    expect(idleSpan(held({ effortFinish: null }))).toBeNull();
  });
  it('starts on the anchor when no work remains: the whole bar from there on carries no load', () => {
    expect(idleSpan(held({ remainingDays: 0, anchor: '2027-01-15', effortFinish: '2027-01-15' }))).toEqual({ firstDay: '2027-01-15', endDate: '2027-02-05', heldBy: 'milestone' });
  });
  it('is placed like a wait: first day to End date, both included', () => {
    const span = idleSpan(held({})) as { firstDay: string; endDate: string };
    expect(waitGeometry(span, RANGE, 'month')).toEqual({ left: xOf('2027-01-05', RANGE, 'month'), width: 32 * PX_PER_DAY.month }); // 01-05..02-05 is 32 calendar days
  });
});

describe('a press on the chart scrollbar is not a pan (owner report 2026-12-21)', () => {
  const client = { width: 900, height: 500 }; // the box inside the scrollbars
  it('OWN-D61-AC-01: is on a scrollbar when it is right of or below the client box', () => {
    expect(onScrollbar({ x: 905, y: 200 }, client)).toBe(true); // the vertical scrollbar
    expect(onScrollbar({ x: 400, y: 506 }, client)).toBe(true); // the horizontal scrollbar
    expect(onScrollbar({ x: 900, y: 500 }, client)).toBe(true); // the corner
  });
  it('is not on a scrollbar anywhere inside the client box', () => {
    expect(onScrollbar({ x: 0, y: 0 }, client)).toBe(false);
    expect(onScrollbar({ x: 899, y: 499 }, client)).toBe(false);
  });
});

describe('UC-37 the place in the chart is kept in the history entry', () => {
  const rows = (n: number): RoadmapRow[] => [
    { type: 'group', groupId: 'grp_1', name: 'G', projectCount: n },
    ...Array.from({ length: n }, (_, i) => ({ type: 'project' as const, project: project({ projectId: `prj_${i}`, key: `p${i}` }) })),
  ];
  const layout = layoutRows({ rows: rows(60), expanded: new Set(), range: RANGE, info: { units: 'days', hoursPerDay: 7.5 }, filtersActive: false });

  it('UC-37-AC-01 [unit] pan to next summer and row 40, leave and come Back: the same left-edge date and top row are restored from the entry', () => {
    // scrolled so that 2027-07-10 and a third of a day are at the left edge, and row p39 is 20 px past the top
    const scrollLeft = (dayNumber('2027-07-10') - dayNumber(RANGE.startDate) + 0.25) * PX_PER_DAY.month;
    const scrollTop = GROUP_HEIGHT + 39 * ROW_HEIGHT + 20;
    const position: ChartPosition = { ...leftEdge(scrollLeft, RANGE, 'month'), ...topRow(layout, scrollTop) };
    expect(position).toEqual({ date: '2027-07-10', part: 0.25, row: 'project:p39', offset: 20 });
    // the router's own members of the entry stay; the position sits beside them
    const state = stateWithPosition({ usr: null, key: 'abc', idx: 3 }, position);
    expect(state).toEqual({ usr: null, key: 'abc', idx: 3, [POSITION_STATE_KEY]: position });
    // Back (or a reload): the entry's state gives the position back, and the chart opens there, not at today
    const restored = openingPosition(positionFromState(JSON.parse(JSON.stringify(state))), '2026-12-04', RANGE, 'month');
    expect(restored).toEqual(position);
    expect(scrollLeftFor(restored, RANGE, 'month')).toBe(Math.round(scrollLeft));
    expect(scrollTopFor(restored, layout)).toBe(scrollTop);
  });

  it('UC-37-AC-01 [unit] a fresh visit has no stored place and opens at today: the today line a little inside the left edge, the first row on top', () => {
    const today = '2027-03-15';
    const opening = openingPosition(positionFromState({ usr: null, key: 'default', idx: 0 }), today, RANGE, 'month');
    expect(opening.row).toBeNull();
    expect(scrollTopFor(opening, layout)).toBe(0);
    expect(scrollLeftFor(opening, RANGE, 'month')).toBe(xOf(today, RANGE, 'month') - TODAY_LEAD_PX);
    // today in the first days of the range: the chart cannot scroll left of its start
    expect(scrollLeftFor(openingPosition(null, '2026-12-04', RANGE, 'month'), RANGE, 'month')).toBe(0);
    // today outside the loaded months (a shared link to another year): the start of the range
    expect(openingPosition(null, '2029-01-01', RANGE, 'month')).toEqual({ date: RANGE.startDate, part: 0, row: null, offset: 0 });
    expect(positionFromState(null)).toBeNull();
    expect(positionFromState(undefined)).toBeNull();
  });

  it('UC-37-AC-01 [unit] the stored place survives a change of the loaded range and of the rows: the date is a date, the row is a name', () => {
    const position: ChartPosition = { date: '2027-07-10', part: 0, row: 'project:p39', offset: 20 };
    // three months loaded on the left: every pixel moves, the date does not
    const wider = chartRange([{ ...(MONTHS[0] as RoadmapMonth), start: '2026-09-01' }, ...MONTHS.slice(1)]);
    expect(scrollLeftFor(position, wider, 'month') - scrollLeftFor(position, RANGE, 'month')).toBe((dayNumber('2026-12-01') - dayNumber('2026-09-01')) * PX_PER_DAY.month);
    expect(leftEdge(scrollLeftFor(position, wider, 'month'), wider, 'month')).toEqual({ date: '2027-07-10', part: 0 });
    // a date before the loaded range cannot be shown: the left edge
    expect(scrollLeftFor({ date: '2026-01-01', part: 0 }, RANGE, 'month')).toBe(0);
    // a row above it expanded since: the row is found by name at its new top
    const taller = layoutRows({ rows: rows(60), expanded: new Set(['p3']), range: RANGE, info: { units: 'days', hoursPerDay: 7.5 }, filtersActive: false });
    const grown = (taller.rows[4]?.height ?? 0) - ROW_HEIGHT;
    expect(grown).toBeGreaterThan(0);
    expect(scrollTopFor(position, taller)).toBe(scrollTopFor(position, layout) + grown);
    // the row is gone (filtered out): the top of the chart, never a row that happens to be at that offset
    expect(scrollTopFor({ row: 'project:gone', offset: 20 }, layout)).toBe(0);
    expect(topRow(layout, 0)).toEqual({ row: 'group:grp_1', offset: 0 });
    expect(topRow(layout, layout.height + 50)).toEqual({ row: null, offset: layout.height + 50 });
  });

  it('UC-37-AC-01 [unit] a state that is not a position is ignored (another page wrote it, or it is damaged)', () => {
    const good = { date: '2027-07-10', part: 0.5, row: null, offset: 0 };
    expect(positionFromState({ [POSITION_STATE_KEY]: good })).toEqual(good);
    for (const bad of [{ ...good, date: '2027-13-40' }, { ...good, date: 5 }, { ...good, part: 1 }, { ...good, part: Number.NaN }, { ...good, row: 7 }, { ...good, offset: -1 }, 'x', null]) {
      expect(positionFromState({ [POSITION_STATE_KEY]: bad })).toBeNull();
    }
  });
});
