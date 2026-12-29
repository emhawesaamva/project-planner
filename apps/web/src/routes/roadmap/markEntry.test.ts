// OWN-D125 (unit): the items of the mark menu by kind, status and role; what its two forms check and send.
import { describe, expect, it } from 'vitest';
import { valuesOf } from '../project/milestoneForm.ts';
import type { Roadmap } from './gantt.ts';
import { findMark, markCanUnpin, markItems, markPatch, rulesOf, validateMark } from './markEntry.ts';
import type { Mark } from './markEntry.ts';

const DATES = { today: '2026-12-04', fiscalYearStartMonth: 10 };
const milestone = { id: 'mil_1', version: 3, name: 'Go-live', date: '2027-02-24', plannedDate: '2027-02-20', number: 2, status: 'upcoming', state: 'late' };
const deadline = { id: 'mil_9', version: 5, name: 'Support ends', date: '2027-03-31', type: 'hard', status: 'upcoming' };
const plan = (type = 'work', over: object = {}) => ({
  rows: [{ type: 'group', name: 'Any' }, { type: 'project', project: { projectId: 'prj_1', key: 'alpha', type, milestones: [{ ...milestone, ...over }], deadlines: [deadline] } }],
}) as unknown as Pick<Roadmap, 'rows'>;
const theMilestone = (over: object = {}, type = 'work') => findMark(plan(type, over), { kind: 'milestone', id: 'mil_1' }) as Mark;
const theDeadline = () => findMark(plan(), { kind: 'deadline', id: 'mil_9' }) as Mark;
const values = (mark: Mark, over: object = {}) => ({ ...valuesOf(mark as Parameters<typeof valuesOf>[0]), ...over });

describe('the mark menu (OWN-D125)', () => {
  it('OWN-D125-AC-01 [unit] a mark is found by kind and id with its version and project; one that is gone is null', () => {
    expect(theMilestone()).toMatchObject({ kind: 'milestone', version: 3, status: 'upcoming', projectId: 'prj_1', projectKey: 'alpha', event: false });
    expect(theDeadline()).toMatchObject({ kind: 'deadline', version: 5, deadlineType: 'hard', number: null });
    expect(findMark(plan(), { kind: 'deadline', id: 'mil_1' })).toBeNull();
  });

  it('OWN-D125-AC-01 [unit] Open is first for every role; the write items are for a writer and follow the status, not the late state', () => {
    const labels = (mark: Mark, canWrite: boolean) => markItems(mark, canWrite).map((item) => item.label);
    expect(labels(theMilestone(), true)).toEqual(['Open', 'Edit date…', 'Mark done']);
    expect(labels(theMilestone({ status: 'done' }), true)).toEqual(['Open', 'Edit date…', 'Mark upcoming']);
    expect(labels(theDeadline(), true)).toEqual(['Open', 'Edit deadline…']);
    expect(labels(theMilestone(), false)).toEqual(['Open']);
    expect(labels(theDeadline(), false)).toEqual(['Open']);
  });

  it('OWN-D125-AC-01 [unit] a milestone sends its date alone, and nothing when it did not change; a date pins a calculated one, no date unpins', () => {
    const mark = theMilestone();
    const rules = rulesOf(mark, DATES);
    expect(markPatch(mark, values(mark), rules)).toEqual({});
    expect(markPatch(mark, values(mark, { date: '+1w' }), rules)).toEqual({ date: '2027-03-03' });
    expect(markPatch(mark, values(mark, { date: '' }), rules)).toEqual({ date: null });
    const calculated = theMilestone({ date: null });
    expect(values(calculated).date).toBe('');
    expect(markPatch(calculated, values(calculated, { date: '2/22/27' }), rulesOf(calculated, DATES))).toEqual({ date: '2027-02-22' });
    expect([markCanUnpin(mark), markCanUnpin(calculated), markCanUnpin(theMilestone({ status: 'done' })), markCanUnpin(theMilestone({}, 'event'))]).toEqual([true, false, false, false]);
  });

  it('OWN-D125-AC-01 [unit] the date is required on a done milestone, on an event and on a deadline; the number, which is not on the form, is not judged', () => {
    const empty = (mark: Mark) => validateMark(values(mark, { date: '' }), rulesOf(mark, DATES));
    expect(empty(theMilestone())).toEqual({});
    expect(empty(theMilestone({ status: 'done' }))).toEqual({ date: 'Enter a date: a done milestone keeps its date.' });
    expect(empty(theMilestone({}, 'event'))).toEqual({ date: 'Enter a date: a milestone of an event needs one.' });
    expect(empty(theDeadline())).toEqual({ date: 'Enter the date of the deadline.' });
  });

  it('OWN-D125-AC-01 [unit] a deadline sends the changed ones of name, date and type, and never a "Done when" the chart does not hold', () => {
    const mark = theDeadline();
    const rules = rulesOf(mark, DATES);
    expect(markPatch(mark, values(mark), rules)).toEqual({});
    expect(markPatch(mark, values(mark, { name: 'Support is over', date: '4/30/27', deadlineType: 'soft' }), rules)).toEqual({ name: 'Support is over', date: '2027-04-30', deadlineType: 'soft' });
  });
});
