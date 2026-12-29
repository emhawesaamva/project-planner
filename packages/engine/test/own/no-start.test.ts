// P4 (OWN-D75): a project with no start date is in no fiscal quarter. P22 (OWN-D79): its warning is returned once per cause.
import { describe, expect, it } from 'vitest';
import { computeSchedules, computeWindow, quarterView } from '../../src/index.ts';
import { quarterNoStart, validateProject } from '../../src/internal.ts';
import type { ProjectExtras, ProjectLike } from '../../src/internal.ts';
import type { CalcSnapshot } from '../../src/calc-types.ts';

const TODAY = '2026-12-21';
const BANDS = [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }];
const settings = { fiscalYearStartMonth: 10, windowMonths: 12, sizeBands: BANDS };
const project = (id: string, startDate: string | null, patch: Record<string, unknown> = {}) => ({ id, key: id, title: id, planTitle: null, type: 'work', lifecycle: 'active', rank: null, groupId: null, startDate, finishDate: null, sizeDays: null, remainingDays: null, closure: null, deletedAt: null, brief: null, ...patch });
const snapshot = {
  settings, events: [], tasks: [], dependencies: [],
  people: [{ id: 'per_a', name: 'Avery', capacity: [] }],
  projects: [project('nothing', null), project('sized', null, { sizeDays: 10 }), project('begun', '2026-06-01'), project('closed', null, { lifecycle: 'deferred' })],
  milestones: [{ id: 'mil_1', projectId: 'sized', kind: 'milestone', number: 1, name: 'M', date: '2027-03-01', deadlineType: null, status: 'upcoming' }],
  assignments: [{ id: 'a1', projectId: 'sized', personId: 'per_a', allocationPercent: 100, sortOrder: 1 }],
} as unknown as CalcSnapshot;

describe('P4 (OWN-D75) a project with no start date on Quarters', () => {
  const window = computeWindow(TODAY, settings);
  it('OWN-D75 [unit] it is in no quarter, with or without a size, people and a dated milestone; a project that has a start and no size stays in the current quarter (UC-15)', () => {
    const view = quarterView(snapshot, TODAY, window);
    expect(view.map((q) => q.projects.map((row) => row.projectId))).toEqual([['begun'], [], [], [], []]);
    expect(view.map((q) => q.projectCount)).toEqual([1, 0, 0, 0, 0]);
    expect(view[0]?.projects[0]?.status).toBe('No schedule'); // OWN-D168: its finish is a stand-in, so it does not end in the quarter
    // the drawn stand-ins of the schedule itself are unchanged (the Roadmap bar and the load read them)
    expect(computeSchedules(snapshot, TODAY)['nothing']).toMatchObject({ state: 'unscheduled', start: TODAY, finish: TODAY });
  });
  it('OWN-D75 [unit] quarterNoStart lists it once with what is missing and its dated items, on any day and in any window, and applies the view', () => {
    const rows = quarterNoStart(snapshot, TODAY, window);
    expect(rows.map((row) => [row.projectId, row.missing, row.team, row.sizeText])).toEqual([['nothing', ['start', 'size', 'allocation'], '', ''], ['sized', ['start'], 'Avery', 'S · 10 days']]);
    expect(rows[1]?.items.map((item) => item.refId)).toEqual(['mil_1']);
    expect(JSON.stringify(rows)).not.toContain(TODAY);
    const later = computeWindow(TODAY, settings, { fromMonth: '2028-01', toMonth: '2028-12' });
    expect(quarterNoStart(snapshot, TODAY, later).map((row) => [row.projectId, row.items.length])).toEqual([['nothing', 0], ['sized', 0]]);
    expect(quarterNoStart(snapshot, TODAY, window, { hiddenProjectIds: ['sized'] }).map((row) => row.projectId)).toEqual(['nothing']);
    expect(quarterNoStart(snapshot, TODAY, window, { projectIds: ['sized', 'begun'] }).map((row) => row.projectId)).toEqual(['sized']);
  });
});

describe('P22 (OWN-D79) project.no_start is returned once per cause', () => {
  const like = project('p', null, { goalIds: [], visibility: 'normal', restrictedTo: [], key: 'pro-ject' }) as unknown as ProjectLike;
  const same = { type: 'work', lifecycle: 'active', startDate: null, deletedAt: null, closureDate: null };
  const warned = (extras: Partial<ProjectExtras>, doc = like): boolean => validateProject(doc, { today: TODAY, ...extras }).some((issue) => issue.code === 'project.no_start');
  it('OWN-D79 [unit] on a create, a restore and a change of the start date, type or lifecycle; not on any other write; always in the whole-plan check', () => {
    expect(warned({})).toBe(true); // no `before`: the standing check of the plan
    expect(warned({ before: null })).toBe(true); // a create
    expect(warned({ before: same })).toBe(false);
    for (const change of [{ startDate: '2027-01-04' }, { type: 'event' }, { lifecycle: 'proposed' }, { lifecycle: 'deferred' }, { deletedAt: new Date(0) }]) expect(warned({ before: { ...same, ...change } }), JSON.stringify(change)).toBe(true);
    expect(warned({ before: null }, { ...like, startDate: '2027-01-04' })).toBe(false);
    expect(warned({ before: null }, { ...like, lifecycle: 'deferred' })).toBe(false);
  });
});
