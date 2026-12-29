import { describe, expect, it } from 'vitest';
import { computeWindow, ganttGeometry, ganttMilestoneRows } from '../../src/index.ts';
import { headingDue } from '../../src/internal.ts';
import type { CalcSnapshot } from '../../src/calc-types.ts';

const BANDS = [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }];
const settings = { fiscalYearStartMonth: 10, windowMonths: 12, sizeBands: BANDS };
const TODAY = '2026-12-04';

const work = (id: string, key: string, rank: number, groupId: string | null, startDate: string | null, sizeDays: number | null) => ({
  id, key, title: key, planTitle: null, type: 'work', lifecycle: 'active', rank, groupId, startDate, finishDate: null, sizeDays, remainingDays: null, closure: null, deletedAt: null, brief: null,
});
const ms = (over: Record<string, unknown>) => ({ projectId: 'prj_alpha', number: null, date: null, deadlineType: null, status: 'upcoming', ...over });
const alloc = (id: string, projectId: string, percent: number | null) => ({ id, projectId, personId: 'per_avery', allocationPercent: percent, sortOrder: 1 });

// The inputs are engineered so that the schedules are the ones printed in the BR-WINDOW worked example: milestones hold the finish dates
// (a one-day project at 100 % ends on its anchor), one project overruns the window, one cannot be scheduled, one is an event.
const base = {
  settings,
  people: [{ id: 'per_avery', name: 'Avery', capacity: [] }],
  events: [{ id: 'evt_1', name: 'Freeze', start: '2027-03-01', finish: '2027-03-05', scope: 'all', projectIds: [] }],
  projects: [
    work('prj_alpha', 'alpha', 1, 'grp_1', '2026-12-14', 1),
    work('prj_delta', 'delta', 2, 'grp_1', '2026-09-10', 1),
    work('prj_epsilon', 'epsilon', 3, null, '2027-06-15', 14),
    work('prj_theta', 'theta', 4, 'grp_2', null, 5),
    { ...work('prj_eta', 'eta', 5, null, '2028-01-10', null), type: 'event', finishDate: '2028-03-01' },
  ],
  milestones: [
    ms({ id: 'mil_a', kind: 'milestone', number: 1, name: 'A1', date: '2027-01-29' }),
    ms({ id: 'mil_d', projectId: 'prj_delta', kind: 'milestone', number: 1, name: 'D1', date: '2027-02-26' }),
  ],
  tasks: [],
  assignments: [
    alloc('asg_a', 'prj_alpha', 100), alloc('asg_d', 'prj_delta', 100),
    { ...alloc('asg_e', 'prj_epsilon', 1), personId: 'per_avery' }, // 1 % for 1,305 days is 13.05 < 14: beyond the horizon
    alloc('asg_t', 'prj_theta', 50),
  ],
  dependencies: [],
};
const snap = (over: Partial<Record<keyof typeof base, unknown>> = {}): CalcSnapshot => ({ ...base, ...over }) as unknown as CalcSnapshot;
const ORDER = ['prj_alpha', 'prj_delta', 'prj_epsilon', 'prj_theta', 'prj_eta'];

describe('BR-WINDOW', () => {
  it('P05-AC-04 [unit] BR-WINDOW, ganttGeometry and ganttMilestoneRows goldens: the section 8 worked example, leap-year February, a Sunday-start month, projects before and after the window', () => {
    // BR-WINDOW-1: twelve months from the month of today; Month.end is the LAST day, Window.end the day after
    const window = computeWindow(TODAY, settings);
    expect(window.months.map((m) => m.label)).toEqual(['Dec 26', 'Jan 27', 'Feb 27', 'Mar 27', 'Apr 27', 'May 27', 'Jun 27', 'Jul 27', 'Aug 27', 'Sep 27', 'Oct 27', 'Nov 27']);
    expect(window).toMatchObject({ from: '2026-12-01', to: '2027-11-30', end: '2027-12-01' });
    expect(window.months[0]).toEqual({ index: 2026 * 12 + 11, year: 2026, month: 12, label: 'Dec 26', start: '2026-12-01', end: '2026-12-31' });
    // an explicit range of 1 to 36 months replaces the default; anything else is ignored
    expect(computeWindow(TODAY, settings, { fromMonth: '2027-01', toMonth: '2027-03' }).months.map((m) => m.label)).toEqual(['Jan 27', 'Feb 27', 'Mar 27']);
    expect(computeWindow(TODAY, settings, { fromMonth: '2027-01', toMonth: '2030-01' }).months).toHaveLength(12);
    expect(computeWindow(TODAY, settings, { fromMonth: '2027-01', toMonth: '2029-12' }).months).toHaveLength(36);
    expect(computeWindow(TODAY, settings, { fromMonth: '2027-03', toMonth: '2027-01' }).months).toHaveLength(12);
    // leap-year February: one month of 29 days; Sunday-start November 2026 ends on Monday the 30th
    const leap = computeWindow(TODAY, settings, { fromMonth: '2028-02', toMonth: '2028-02' });
    expect(leap).toMatchObject({ from: '2028-02-01', to: '2028-02-29', end: '2028-03-01' });
    expect(leap.months[0]).toMatchObject({ label: 'Feb 28', end: '2028-02-29' });
    const november = computeWindow('2026-11-15', settings);
    expect(november.months[0]).toMatchObject({ label: 'Nov 26', start: '2026-11-01', end: '2026-11-30' });

    // BR-WINDOW-3, -4: bars (window 2026-12-01 to 2027-12-01 = 365 days; today line at 0.8219)
    const geometry = ganttGeometry(snap(), TODAY, window, ORDER);
    expect(geometry.todayX).toBeCloseTo(0.8219, 4);
    const row = (id: string) => {
      const found = geometry.rows.find((r) => r.projectId === id);
      if (!found) throw new Error(`no row ${id}`);
      return found;
    };
    expect(row('prj_alpha').left).toBeCloseTo(3.5616, 4);
    expect(row('prj_alpha').width).toBeCloseTo(12.8767, 4);
    expect(row('prj_alpha')).toMatchObject({ startsBeforeWindow: false, openEnded: false, endsAfterWindow: false, outsideWindow: false, unscheduled: false });
    expect(row('prj_alpha')).not.toHaveProperty('overrun');
    expect(row('prj_alpha')).not.toHaveProperty('late');
    expect(row('prj_delta').left).toBe(0);
    expect(row('prj_delta').width).toBeCloseTo(24.1096, 4);
    expect(row('prj_delta').startsBeforeWindow).toBe(true); // the ◀ marker
    expect(row('prj_epsilon').left).toBeCloseTo(53.6986, 4);
    expect(row('prj_epsilon').width).toBeCloseTo(46.3014, 4);
    expect(row('prj_epsilon')).toMatchObject({ openEnded: true, endsAfterWindow: false, outsideWindow: false }); // the ▶ marker
    expect(row('prj_theta').left).toBeCloseTo(0.8219, 4);
    expect(row('prj_theta').width).toBe(0.3);
    expect(row('prj_theta')).toMatchObject({ unscheduled: true, missing: ['start'], startsBeforeWindow: false });
    expect(row('prj_eta')).toMatchObject({ left: 100, width: 0.3, outsideWindow: true });
    // a project wholly before the window gets left 0, width 0.3; a finish after the window sets endsAfterWindow and shows no ▶
    const before = ganttGeometry(snap({ projects: [{ ...base.projects[4], startDate: '2025-01-06', finishDate: '2025-02-06' }] }), TODAY, window, ['prj_eta']);
    expect(before.rows[0]).toMatchObject({ left: 0, width: 0.3, outsideWindow: true, startsBeforeWindow: true });
    const after = ganttGeometry(snap({ projects: [{ ...base.projects[4], startDate: '2027-06-01', finishDate: '2028-02-01' }] }), TODAY, window, ['prj_eta']);
    expect(after.rows[0]).toMatchObject({ endsAfterWindow: true, openEnded: false, outsideWindow: false });
    // group headings (BR-ORDER-3, OWN-D9): one before the first project of each run of one group, and one before an ungrouped run that follows a grouped project
    expect(geometry.rows.map((r) => r.headingBefore)).toEqual([true, false, true, true, true]);
    // BR-WINDOW-5: event bands and the today line
    expect(geometry.bands).toHaveLength(1);
    expect(geometry.bands[0]?.left).toBeCloseTo(24.6575, 4);
    expect(geometry.bands[0]?.width).toBeCloseTo(1.0959, 4);
    expect(ganttGeometry(snap(), '2027-12-01', window, ORDER).todayX).toBeNull(); // today is the day after the window
    // deadline flag 2027-03-15 at 28.4932, governing
    const flagged = ganttGeometry(snap({ milestones: [...base.milestones, ms({ id: 'mil_dl', kind: 'deadline', name: 'DL', date: '2027-03-15', deadlineType: 'hard' })] }), TODAY, window, ['prj_alpha']);
    expect(flagged.rows[0]?.deadlineMarks).toHaveLength(1);
    expect(flagged.rows[0]?.deadlineMarks[0]).toMatchObject({ milestoneId: 'mil_dl', date: '2027-03-15', type: 'hard', governing: true });
    expect(flagged.rows[0]?.deadlineMarks[0]?.x).toBeCloseTo(28.4932, 4);
    // a deadline outside the window gets no flag
    expect(ganttGeometry(snap({ milestones: [...base.milestones, ms({ id: 'mil_far', kind: 'deadline', name: 'DL', date: '2028-03-15', deadlineType: 'hard' })] }), TODAY, window, ['prj_alpha']).rows[0]?.deadlineMarks).toEqual([]);
    // Alpha with a governing deadline 2027-01-22 (finish 2027-01-29): the flag is drawn, no overrun segment and no late flag (OWN-D4)
    const late = ganttGeometry(snap({ milestones: [...base.milestones, ms({ id: 'mil_dl', kind: 'deadline', name: 'DL', date: '2027-01-22', deadlineType: 'hard' })] }), TODAY, window, ['prj_alpha']);
    expect(late.rows[0]?.deadlineMarks.map((d) => d.milestoneId)).toEqual(['mil_dl']);
    expect(late.rows[0]).not.toHaveProperty('overrun');
    expect(late.rows[0]).not.toHaveProperty('late');

    // BR-WINDOW-6: milestone rows under an open project
    const detail = snap({
      milestones: [
        ms({ id: 'mil_1', kind: 'milestone', number: 1, name: 'Past', date: '2026-12-01' }),
        ms({ id: 'mil_2', kind: 'milestone', number: 2, name: 'Done', date: '2027-01-20', status: 'done' }),
        ms({ id: 'mil_3', kind: 'milestone', number: 3, name: 'Undated' }),
        ms({ id: 'mil_4', kind: 'milestone', number: 4, name: 'Open', date: '2027-01-10' }),
        ms({ id: 'mil_dl', kind: 'deadline', name: 'DL', date: '2027-03-15', deadlineType: 'soft' }),
        ms({ id: 'mil_dl0', kind: 'deadline', name: 'DL early', date: '2027-03-01', deadlineType: 'hard', status: 'done' }),
      ],
    });
    const rows = ganttMilestoneRows(detail, TODAY, 'prj_alpha', window);
    expect(rows.rows.map((r) => `${r.number}:${r.state}`)).toEqual(['1:late', '4:open', '2:done', '3:open']); // by (date, number), the undated one at its planned date (OWN-D80)
    expect(rows.rows[1]?.x).toBeCloseTo(10.9589, 4); // 40 days of 365
    // OWN-D80: number 3 has no entered date and no task: it takes the date of the milestone before it, 2027-01-20 = 50 days of 365
    expect(rows.rows[3]).toMatchObject({ date: null, plannedDate: '2027-01-20' });
    expect(rows.rows[3]?.x).toBeCloseTo(13.6986, 4);
    expect(ganttMilestoneRows(snap({ milestones: [ms({ id: 'mil_u', kind: 'milestone', number: 1, name: 'Undated' })] }), TODAY, 'prj_alpha', window).rows[0]).toMatchObject({ date: null, plannedDate: null, x: null }); // nothing before it: no date
    expect(rows.deadlines.map((d) => `${d.milestoneId}:${d.governing}:${d.status}`)).toEqual(['mil_dl0:false:done', 'mil_dl:true:upcoming']);
    expect(rows.deadlines[1]).toMatchObject({ type: 'soft', date: '2027-03-15' });
    expect(rows).not.toHaveProperty('keyDates'); // OWN-D16: the kind is removed
    expect(rows.empty).toBe(false);
    expect(ganttMilestoneRows(snap({ milestones: [] }), TODAY, 'prj_alpha', window)).toMatchObject({ rows: [], deadlines: [], empty: true });
    // the leap-year window positions: 2028-02-15 is day 14 of 29
    expect(ganttMilestoneRows(snap({ milestones: [ms({ id: 'mil_l', kind: 'milestone', number: 1, name: 'L', date: '2028-02-15' })] }), TODAY, 'prj_alpha', leap).rows[0]?.x).toBeCloseTo((14 / 29) * 100, 9);
  });
});

describe('OWN-D9 heading rule', () => {
  const window = computeWindow(TODAY, settings);
  const heads = (groups: (string | null)[]): boolean[] => {
    const projects = groups.map((g, i) => work(`prj_${i}`, `p${i}`, i + 1, g, '2026-12-14', 1));
    const geometry = ganttGeometry(snap({ projects, assignments: [], milestones: [] }), TODAY, window, projects.map((p) => p.id));
    return geometry.rows.map((r) => r.headingBefore);
  };
  it('an ungrouped run after a group gets a heading', () => expect(heads(['g1', null, null])).toEqual([true, true, false]));
  it('an ungrouped run at the top of the list gets none', () => expect(heads([null, null, 'g1'])).toEqual([false, false, true]));
  it('an ungrouped run between two groups gets one', () => expect(heads(['g1', null, 'g2'])).toEqual([true, true, true]));
  it('two different groups in a row each get one, a repeat of the same group does not', () => expect(heads(['g1', 'g2', 'g2'])).toEqual([true, true, false]));
  it('a single ungrouped project last gets one', () => expect(heads(['g1', 'g1', null])).toEqual([true, false, true]));
  it('headingDue is the one rule: the group differs from the row above', () => {
    expect(headingDue(null, null)).toBe(false);
    expect(headingDue('g1', null)).toBe(true);
    expect(headingDue(null, 'g1')).toBe(true);
    expect(headingDue('g1', 'g1')).toBe(false);
  });
});
