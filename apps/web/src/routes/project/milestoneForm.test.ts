// R2-PAGE step 3: the pure logic of the milestone and deadline form. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { TEXT_LIMITS } from '@pp/schema';
import { ApiError } from '../../api/errors.ts';
import { EMPTY_MILESTONE as EMPTY, NAME_MAX, bodyOf, canUnpin, changedFields, deleteReferenced, milestoneFailure, milestonePreview, numberSentences, readDate, readNumber, shiftedText, validateMilestone, valuesOf } from './milestoneForm.ts';
import type { MilestoneRules, MilestoneValues } from './milestoneForm.ts';

const dates = { today: '2026-12-04', fiscalYearStartMonth: 10 };
/** Four milestones: an added one is number 5, which is what the form opens with. */
const milestone: MilestoneRules = { kind: 'milestone', event: false, dates, count: 4 };
const deadline: MilestoneRules = { kind: 'deadline', event: false, dates, count: 4 };
const EMPTY_MILESTONE = { ...EMPTY, number: '5' };
const stored = { name: 'Design agreed', number: 2, date: '2026-12-11', doneWhen: 'Signed off.', deadlineType: null };
const problem = (status: number, code: string, errors: { code: string; message: string; path?: string; params?: Record<string, unknown> }[] = []) =>
  new ApiError(status, { code, title: 'T', detail: 'Detail.', errors: errors.map((e) => ({ path: '/x', source: 'body' as const, ...e })) }, null, null);

describe('the milestone and deadline form (R2-PAGE step 3)', () => {
  it('S04/1 [unit] a milestone "QA sign-off" dated +2w is sent with its name, the date 2026-12-18 and nothing the server decides (no number while it is the last, no confirmation, no owner)', () => {
    const values: MilestoneValues = { ...EMPTY_MILESTONE, name: ' QA sign-off ', date: '+2w' };
    expect(validateMilestone(values, milestone)).toEqual({});
    expect(bodyOf(values, milestone)).toEqual({ kind: 'milestone', name: 'QA sign-off', date: '2026-12-18', doneWhen: null });
    expect(milestonePreview({ kind: 'add', projectId: 'prj_1', body: bodyOf(values, milestone) })).toEqual([{ op: 'create', entity: 'milestones', data: { projectId: 'prj_1', kind: 'milestone', name: 'QA sign-off', date: '2026-12-18', doneWhen: null } }]);
  });
  it('OWN-D150-AC-19 [unit] a name may be as long as the server takes and no longer: 120 characters', () => {
    expect(NAME_MAX).toBe(TEXT_LIMITS.Name);
    expect(validateMilestone({ ...EMPTY_MILESTONE, name: 'x'.repeat(120) }, milestone)).toEqual({});
    expect(validateMilestone({ ...EMPTY_MILESTONE, name: 'x'.repeat(121) }, milestone)).toEqual({ name: 'The name can be at most 120 characters.' });
    expect(validateMilestone({ ...EMPTY, name: 'x'.repeat(121), date: '2027-03-31', deadlineType: 'hard' }, deadline)).toEqual({ name: 'The name can be at most 120 characters.' });
  });
  it('a work project\'s milestone may have no date yet; a deadline and an event\'s milestone need one; a deadline needs its type', () => {
    expect(validateMilestone({ ...EMPTY_MILESTONE, name: 'Later' }, milestone)).toEqual({});
    expect(bodyOf({ ...EMPTY_MILESTONE, name: 'Later' }, milestone).date).toBeNull();
    expect(milestonePreview({ kind: 'add', projectId: 'prj_1', body: bodyOf({ ...EMPTY_MILESTONE, name: 'Later' }, milestone) })).toBeNull(); // no date: no End date can move
    expect(validateMilestone({ ...EMPTY_MILESTONE, name: 'Kick-off' }, { ...milestone, event: true })).toEqual({ date: 'Enter a date: a milestone of an event needs one.' });
    expect(validateMilestone(EMPTY, deadline)).toEqual({ name: 'Enter a name.', date: 'Enter the date of the deadline.', deadlineType: 'Choose hard or soft.' });
    expect(validateMilestone({ ...EMPTY_MILESTONE, name: 'x', date: 'soon' }, milestone)).toEqual({ date: 'Not a date — try +2w, mon, eom or 2/17/27' });
    expect(bodyOf({ ...EMPTY, name: 'Audit', date: '2027-03-31', deadlineType: 'hard' }, deadline)).toEqual({ kind: 'deadline', name: 'Audit', date: '2027-03-31', doneWhen: null, deadlineType: 'hard' });
    // a deadline whose type was never set can be edited without choosing one
    expect(validateMilestone({ ...EMPTY, name: 'Audit', date: '2027-03-31' }, { ...deadline, stored: { ...stored, deadlineType: null } })).toEqual({});
  });
  it('P04/AC-15 [unit] the date field warns about a weekend, names the day and offers the Friday before; a weekday shows no chip', () => {
    expect(readDate({ ...EMPTY_MILESTONE, date: '2027-02-28' }, milestone)).toEqual({ ok: true, value: '2027-02-28', note: 'Sun 2/28/27', warn: 'Sunday', fix: { label: '→ Fri 2/26/27', text: '2/26/27' } });
    expect(readDate({ ...EMPTY_MILESTONE, date: '2027-02-26' }, milestone)).toEqual({ ok: true, value: '2027-02-26', note: 'Fri 2/26/27' });
    expect(validateMilestone({ ...EMPTY_MILESTONE, name: 'Weekend', date: '2027-02-28' }, milestone)).toEqual({}); // a warning, never a block
  });
  it('OWN-D80 [unit] "Back to calculated" is for a dated work milestone that is not done; a done one keeps its date; clearing sends date null and is previewed', () => {
    const dated = { kind: 'milestone', date: '2027-01-08', status: 'upcoming' } as const;
    expect(canUnpin(dated, false)).toBe(true);
    expect([canUnpin({ ...dated, status: 'done' }, false), canUnpin({ ...dated, date: null }, false), canUnpin({ ...dated, kind: 'deadline' }, false), canUnpin(dated, true)]).toEqual([false, false, false, false]);
    const done = { ...milestone, stored: { ...stored, status: 'done' as const } };
    expect(validateMilestone({ ...valuesOf(stored), date: '' }, done)).toEqual({ date: 'Enter a date: a done milestone keeps its date.' });
    expect(validateMilestone({ ...valuesOf(stored), date: '' }, { ...done, stored: { ...done.stored, date: null } })).toEqual({}); // done before the rule, never dated
    expect(validateMilestone({ ...valuesOf(stored), date: '' }, { ...milestone, stored })).toEqual({});
    expect(milestonePreview({ kind: 'edit', milestone: { id: 'mil_1', version: 3 }, patch: { date: null } })).toEqual([{ op: 'update', entity: 'milestones', id: 'mil_1', expectedVersion: 3, data: { date: null } }]);
  });
  it('an edit opens with the stored values, counts a relative date from the stored date and sends only what changed', () => {
    const rules = { ...milestone, stored };
    expect(valuesOf(stored)).toEqual({ name: 'Design agreed', number: '2', date: '12/11/26', doneWhen: 'Signed off.', deadlineType: '' }); // OWN-D92
    expect(changedFields(stored, valuesOf(stored), rules)).toEqual({});
    expect(changedFields(stored, { ...valuesOf(stored), date: '+1w' }, rules)).toEqual({ date: '2026-12-18' });
    for (const same of ['12/11/26', '12/11/2026', '2026-12-11']) expect(changedFields(stored, { ...valuesOf(stored), date: same }, rules), same).toEqual({}); // OWN-D92
    expect(changedFields(stored, { ...valuesOf(stored), date: '12/8' }, rules)).toEqual({ date: '2026-12-08' }); // OWN-D67: nearest the stored date
    expect(changedFields(stored, { ...valuesOf(stored), date: '', doneWhen: '' }, rules)).toEqual({ date: null, doneWhen: null });
    expect(changedFields({ ...stored, deadlineType: 'soft' }, { ...valuesOf(stored), deadlineType: 'hard' }, { ...deadline, stored })).toEqual({ deadlineType: 'hard' });
    const patch = changedFields(stored, { ...valuesOf(stored), name: 'Design signed' }, rules);
    expect(patch).toEqual({ name: 'Design signed' });
    expect(milestonePreview({ kind: 'edit', milestone: { id: 'mil_1', version: 3 }, patch })).toBeNull(); // a rename moves no date
    expect(milestonePreview({ kind: 'edit', milestone: { id: 'mil_1', version: 3 }, patch: { date: '2026-12-18' } })).toEqual([{ op: 'update', entity: 'milestones', id: 'mil_1', expectedVersion: 3, data: { date: '2026-12-18' } }]);
  });
  it('P04/AC-21 [unit] a delete refused because tasks or a dependency use the milestone gives the counts and the sentence; "Detach and delete" previews with detach', () => {
    const refused = problem(422, 'validation', [{ code: 'milestone.delete_referenced', message: 'The milestone is referenced.', path: '/operations/0', params: { taskCount: 3, dependencyCount: 1 } }]);
    expect(deleteReferenced(refused)).toEqual({ taskCount: 3, dependencyCount: 1, text: '3 tasks and 1 dependency reference this milestone.' });
    expect(deleteReferenced(problem(422, 'validation', [{ code: 'milestone.delete_referenced', message: 'x', params: { taskCount: 0, dependencyCount: 1 } }]))?.text).toBe('1 dependency references this milestone.');
    expect(deleteReferenced(problem(422, 'validation', [{ code: 'milestone.delete_referenced', message: 'x', params: { taskCount: 2, dependencyCount: 0 } }]))?.text).toBe('2 tasks reference this milestone.');
    expect(deleteReferenced(problem(422, 'validation', [{ code: 'milestone.delete_referenced', message: 'x' }]))?.text).toBe('Other records reference this milestone.');
    expect(deleteReferenced(problem(422, 'validation', [{ code: 'milestone.name_required', message: 'x' }]))).toBeNull();
    expect(deleteReferenced(problem(409, 'version_conflict'))).toBeNull();
    expect(milestonePreview({ kind: 'delete', milestone: { id: 'mil_1', version: 3 }, detach: true })).toEqual([{ op: 'delete', entity: 'milestones', id: 'mil_1', expectedVersion: 3, detach: true }]);
    expect(milestonePreview({ kind: 'delete', milestone: { id: 'mil_1', version: 3 }, detach: false })).toEqual([{ op: 'delete', entity: 'milestones', id: 'mil_1', expectedVersion: 3 }]);
  });
  it('a refusal is pinned to its field: name required, date required or invalid, a type on a milestone; a conflict says to save again to keep the values', () => {
    const one = (code: string, message: string, path: string) => milestoneFailure(problem(422, 'validation', [{ code, message, path }]), 'save');
    expect(one('milestone.name_required', 'Milestone name is required.', '/name').fields).toEqual({ name: 'Milestone name is required.' });
    expect(one('too_big', 'Enter a whole number from 1 to 4.', '/operations/0/data/number').fields).toEqual({ number: 'Enter a whole number from 1 to 4.' }); // OWN-D85
    expect(one('milestone.date_required', 'This milestone needs a date.', '/date').fields).toEqual({ date: 'This milestone needs a date.' });
    expect(one('milestone.date_invalid', 'Milestone date is not a real day.', '/date').fields).toEqual({ date: 'Milestone date is not a real day.' });
    expect(one('milestone.deadline_type_on_non_deadline', 'Only a deadline has a deadline type.', '/deadlineType').fields).toEqual({ deadlineType: 'Only a deadline has a deadline type.' });
    expect(milestoneFailure(problem(409, 'version_conflict'), 'save').message).toBe('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    expect(milestoneFailure(problem(403, 'forbidden'), 'delete', 'deadline').message).toBe('You do not have permission to change this deadline.');
  });
  it('OWN-D85 [unit] the number is a whole number from 1 to the last (one more on Add): digits only; a decimal, a sign, text, nothing, 0 and past the end are refused in plain words', () => {
    const edit = { ...milestone, stored };
    for (const [text, number] of [['1', 1], ['4', 4], [' 3 ', 3], ['02', 2]] as const) expect(readNumber(text, edit), text).toBe(number);
    for (const text of ['', ' ', '0', '5', '-1', '+2', '2.0', '1.5', '1,5', '2e0', 'two', '#2', '1 2', '99999999999999999999']) {
      expect(readNumber(text, edit), text).toBeNull();
      expect(validateMilestone({ ...valuesOf(stored), number: text }, edit), text).toEqual({ number: 'Enter a whole number from 1 to 4.' });
    }
    expect(validateMilestone({ ...EMPTY_MILESTONE, name: 'New' }, milestone)).toEqual({});
    expect(validateMilestone({ ...EMPTY_MILESTONE, name: 'New', number: '6' }, milestone)).toEqual({ number: 'Enter a whole number from 1 to 5.' });
    expect(validateMilestone({ ...EMPTY, name: 'Limit', date: '2027-03-31', deadlineType: 'soft' }, deadline)).toEqual({}); // a deadline has none
  });
  it('OWN-D85 [unit] a number is sent only when it says something: another place on Add, a change on Edit; both are previewed without a date, and so is every delete', () => {
    const add = bodyOf({ ...EMPTY_MILESTONE, name: 'New', number: '2' }, milestone);
    expect(add).toEqual({ kind: 'milestone', name: 'New', number: 2, date: null, doneWhen: null });
    expect(milestonePreview({ kind: 'add', projectId: 'prj_1', body: add })).toEqual([{ op: 'create', entity: 'milestones', data: { projectId: 'prj_1', ...add } }]);
    expect(bodyOf({ ...EMPTY_MILESTONE, name: 'New' }, milestone)).not.toHaveProperty('number');
    const patch = changedFields(stored, { ...valuesOf(stored), number: '4' }, { ...milestone, stored });
    expect(patch).toEqual({ number: 4 });
    expect(milestonePreview({ kind: 'edit', milestone: { id: 'mil_1', version: 3 }, patch })).toEqual([{ op: 'update', entity: 'milestones', id: 'mil_1', expectedVersion: 3, data: { number: 4 } }]);
    expect(changedFields(stored, { ...valuesOf(stored), number: '02' }, { ...milestone, stored })).toEqual({});
  });
  it('OWN-D85 [unit] the preview line and the toast say what moves, from the side effects the server sent: names up to three, then a count', () => {
    const list = ['Kickoff', 'Design agreed', 'Build done', 'Go-live', 'Review'].map((name, index) => ({ id: `m${index + 1}`, name }));
    const shift = (id: string, before: number, after: number) => ({ entity: 'milestones', id, field: 'number', before, after });
    const two = [shift('m3', 3, 4), shift('m2', 2, 3), { entity: 'projects', id: 'prj_1', field: 'sizeDays', before: 1, after: null }];
    expect(numberSentences(two, list, { to: 2, from: 4 })).toEqual(['Milestone 4 becomes 2', '"Design agreed" and "Build done" each move down one']);
    expect(numberSentences([shift('m2', 2, 1)], list, { to: 2, from: 1 })).toEqual(['Milestone 1 becomes 2', '"Design agreed" moves up one']);
    expect(numberSentences(two, list, { to: 2 })[0]).toBe('The new milestone is number 2');
    expect(numberSentences(two, list, null)).toEqual(['"Design agreed" and "Build done" each move down one']);
    expect(numberSentences([], list, null)).toEqual([]); // a date changed, no number
    expect(shiftedText([shift('m1', 1, 2), shift('m2', 2, 3), shift('m3', 3, 4)], list, 'moved')).toBe('"Kickoff", "Design agreed" and "Build done" each moved down one');
    expect(shiftedText([shift('m1', 1, 2), shift('m2', 2, 3), shift('m3', 3, 4), shift('m4', 4, 5)], list, 'moved')).toBe('4 milestones each moved down one');
    expect(shiftedText([shift('m9', 2, 1)], list, 'moved')).toBe('"A milestone" moved up one'); // added by someone else since the page was read
  });
});
