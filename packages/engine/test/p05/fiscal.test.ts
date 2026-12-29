import { describe, expect, it } from 'vitest';
import { computeWindow, fiscalQuarters, quarterView } from '../../src/index.ts';
import type { CalcSnapshot } from '../../src/calc-types.ts';

const BANDS = [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }];
const settings = { fiscalYearStartMonth: 10, windowMonths: 12, sizeBands: BANDS };
const TODAY = '2026-12-04';

const work = (id: string, rank: number, startDate: string, sizeDays: number) => ({ id, key: id, title: id, planTitle: null, type: 'work', lifecycle: 'active', rank, groupId: null, startDate, finishDate: null, sizeDays, remainingDays: null, closure: null, deletedAt: null, brief: null });
const held = (projectId: string, date: string, id = `mil_${projectId}`) => ({ id, projectId, kind: 'milestone', number: 1, name: `M ${projectId}`, date, deadlineType: null, status: 'upcoming' });
const asg = (id: string, projectId: string, personId: string, percent: number | null, sortOrder: number) => ({ id, projectId, personId, allocationPercent: percent, sortOrder });

// The BR-FISCAL worked example. A dated milestone holds each End date (a one-day project at 100 % ends on its anchor): Alpha 2026-12-14 to
// 2027-01-29, Delta 2026-09-10 to 2027-02-26, Zeta 2026-08-03 to 2027-05-31, Theta 2026-12-01 to 2027-12-31; Epsilon starts 2027-06-15 and
// is beyond the horizon (14 days at 1 % for 1,305 days is 13.05).
const snapshot = {
  settings,
  people: [{ id: 'per_avery', name: 'Avery', capacity: [] }, { id: 'per_blake', name: 'Blake', capacity: [] }],
  events: [],
  projects: [work('alpha', 1, '2026-12-14', 12), work('delta', 2, '2026-09-10', 1), work('epsilon', 3, '2027-06-15', 14), work('zeta', 4, '2026-08-03', 120), work('theta', 5, '2026-12-01', 1)],
  milestones: [held('alpha', '2027-01-29'), held('delta', '2027-02-26'), held('zeta', '2027-05-31'), held('theta', '2027-12-31'), { ...held('alpha', '2026-12-18', 'mil_a0'), kind: 'deadline', number: null, deadlineType: 'hard' }],
  tasks: [],
  assignments: [
    asg('a1', 'alpha', 'per_avery', 100, 1), asg('a2', 'alpha', 'per_blake', null, 2), asg('a3', 'alpha', 'per_avery', null, 3),
    asg('d1', 'delta', 'per_avery', 100, 1), asg('e1', 'epsilon', 'per_avery', 1, 1), asg('z1', 'zeta', 'per_avery', 100, 1), asg('t1', 'theta', 'per_avery', 100, 1),
  ],
  dependencies: [],
} as unknown as CalcSnapshot;

describe('BR-FISCAL', () => {
  it('P05-AC-05 [unit] BR-FISCAL goldens: 2026-12 is Q1 FY2027, quarter membership, status labels and quarterView per the legacy rules', () => {
    const window = computeWindow(TODAY, settings);
    // BR-FISCAL-1: five quarters because the window starts in December; labels use the four-digit fiscal year
    const quarters = fiscalQuarters(window, settings);
    expect(quarters.map((q) => `${q.label} ${q.range}`)).toEqual(['Q1 FY2027 Oct–Dec 2026', 'Q2 FY2027 Jan–Mar 2027', 'Q3 FY2027 Apr–Jun 2027', 'Q4 FY2027 Jul–Sep 2027', 'Q1 FY2028 Oct–Dec 2027']);
    expect(quarters[0]).toMatchObject({ index: 0, startMonth: 2026 * 12 + 9, endMonth: 2026 * 12 + 11, quarter: 1, fiscalYear: 2027 });
    expect(quarters.map((q) => q.index)).toEqual([0, 1, 2, 3, 4]);
    // with S = 1 the first two quarters are Q4 FY2026 and Q1 FY2027
    expect(fiscalQuarters(window, { fiscalYearStartMonth: 1 }).slice(0, 2).map((q) => q.label)).toEqual(['Q4 FY2026', 'Q1 FY2027']);
    // a window starting on a quarter boundary starts that quarter; a one-month window touches one quarter
    expect(fiscalQuarters(computeWindow('2027-01-10', settings), settings)[0]?.label).toBe('Q2 FY2027');
    expect(fiscalQuarters(computeWindow(TODAY, settings, { fromMonth: '2027-02', toMonth: '2027-02' }), settings).map((q) => q.range)).toEqual(['Jan–Mar 2027']);

    // BR-FISCAL-2, -3: the table of the worked example
    const view = quarterView(snapshot, TODAY, window);
    const status = (project: string): string[] => view.map((q) => q.projects.find((row) => row.projectId === project)?.status ?? '–');
    expect(status('alpha')).toEqual(['Starts', 'Ends', '–', '–', '–']);
    expect(status('delta')).toEqual(['Runs through', 'Ends', '–', '–', '–']);
    expect(status('epsilon')).toEqual(['–', '–', 'Starts', 'Runs through', 'Continues past the window']);
    expect(status('zeta')).toEqual(['Runs through', 'Runs through', 'Ends', '–', '–']);
    expect(status('theta')).toEqual(['Starts', 'Runs through', 'Runs through', 'Runs through', 'Ends']);
    // a one-quarter project starts and ends in it
    const same = quarterView({ ...snapshot, milestones: [held('alpha', '2026-12-18')] } as unknown as CalcSnapshot, TODAY, window);
    expect(same[0]?.projects.find((row) => row.projectId === 'alpha')?.status).toBe('Starts and ends');

    // BR-FISCAL-5 (OWN-D24): rows by entered start date (Quarters shows no group headings), then key; project counts, team in assignment order without repeats, size text, items of the quarter
    expect(view.map((q) => q.projectCount)).toEqual([4, 4, 3, 2, 2]);
    expect(view[0]?.projects.map((row) => row.projectId)).toEqual(['zeta', 'delta', 'theta', 'alpha']); // start dates 2026-08-03, 09-10, 12-01, 12-14
    const alpha = view[0]?.projects.find((row) => row.projectId === 'alpha');
    expect(alpha?.team).toBe('Avery, Blake'); // a person with an assignment and no allocation still counts; Avery is listed once
    expect(alpha?.sizeText).toBe('S · 12 days');
    expect(alpha?.items.map((item) => item.type)).toEqual(['deadline']); // the deadline of December; the January milestone belongs to Q2
    expect(view[1]?.projects.find((row) => row.projectId === 'delta')?.items.map((item) => item.type)).toEqual(['milestone']);
    expect(view[3]?.projects.find((row) => row.projectId === 'zeta')).toBeUndefined();
    expect(view[0]?.projects.find((row) => row.projectId === 'zeta')?.sizeText).toBe('XL · 120 days');
    expect(quarterView({ ...snapshot, projects: [{ ...snapshot.projects[0], sizeDays: null }] } as unknown as CalcSnapshot, TODAY, window)[0]?.projects[0]?.sizeText).toBe('');

    // the view is applied to the output: statuses come from the full run, counts are recomputed, a hidden project vanishes
    const hidden = quarterView(snapshot, TODAY, window, { hiddenProjectIds: ['delta'] });
    expect(hidden.map((q) => q.projectCount)).toEqual([3, 3, 3, 2, 2]);
    expect(JSON.stringify(hidden)).not.toContain('delta');
    const filtered = quarterView(snapshot, TODAY, window, { projectIds: ['theta'] });
    expect(filtered.map((q) => q.projectCount)).toEqual([1, 1, 1, 1, 1]);
    expect(filtered[0]?.projects[0]?.status).toBe('Starts');
  });
});
