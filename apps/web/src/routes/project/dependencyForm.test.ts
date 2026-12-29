// R2-PAGE step 6: the pure logic of the dependency form. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { shownOptions } from '../../components/entry/listLoad.ts';
import {
  ARCHIVED, DEPENDENCY_STATUS, DEPENDENCY_TYPES, EMPTY_DEPENDENCY, OWNER_TEXT, RESTRICTED, bodyOf, canResolve, changedFields, dateRemovedText, dependencyFailure, milestoneChoices, ownerOptions, readResolvedAgain, readResolvedOn, settle, targetOptions, typeOptions,
  validateDependency, valuesOf,
} from './dependencyForm.ts';
import type { DependencyValues } from './dependencyForm.ts';

const dates = { today: '2026-12-04', fiscalYearStartMonth: 10 };
const stored = { type: 'project', title: 'Platform release 12', target: { projectId: 'prj_b', milestoneId: 'mil_b1' }, milestoneId: 'mil_a1', needBy: '2027-01-15', ownerId: 'per_1', ownerText: null };
const problem = (status: number, code: string, errors: { code: string; message: string; path: string }[] = []) =>
  new ApiError(status, { code, title: 'T', detail: 'Detail.', errors: errors.map((e) => ({ source: 'body' as const, ...e })) }, null, null);

describe('the dependency form (R2-PAGE step 6)', () => {
  it('P04/AC-18 [unit] add: the type and target pickers; a project dependency sends its target project and milestone, the milestone it is needed for, the needed-by date and the owner', () => {
    expect(typeOptions().map((option) => option.value)).toEqual([...DEPENDENCY_TYPES]);
    expect(targetOptions([{ id: 'prj_a', title: 'Alpha' }, { id: 'prj_b', title: 'Beta' }], 'prj_a', '')).toEqual([{ value: '', label: 'No target project' }, { value: 'prj_b', label: 'Beta' }]); // never itself
    expect(milestoneChoices([{ id: 'k', number: null, name: 'Audit', kind: 'deadline' }, { id: 'b', number: 2, name: 'Two', kind: 'milestone' }, { id: 'a', number: 1, name: 'One', kind: 'milestone' }], 'The whole project'))
      .toEqual([{ value: '', label: 'The whole project' }, { value: 'a', label: '1. One' }, { value: 'b', label: '2. Two' }, { value: 'k', label: 'Audit (deadline)' }]);
    const values: DependencyValues = { type: 'project', title: ' Platform release 12 ', targetProjectId: 'prj_b', targetMilestoneId: 'mil_b1', milestoneId: 'mil_a1', needBy: '+2w', owner: 'per_1', ownerText: '', resolvedOn: '' };
    expect(validateDependency(values, dates, 'prj_a')).toEqual({});
    expect(bodyOf(values, dates)).toEqual({ type: 'project', title: 'Platform release 12', target: { projectId: 'prj_b', milestoneId: 'mil_b1' }, milestoneId: 'mil_a1', needBy: '2026-12-18', ownerId: 'per_1', ownerText: null });
  });
  it('a dependency that is not on a project has no target; an owner can be a name typed as text', () => {
    const values: DependencyValues = { ...EMPTY_DEPENDENCY, type: 'decision', title: 'Budget approved', owner: OWNER_TEXT, ownerText: ' Finance office ' };
    expect(bodyOf(values, dates)).toEqual({ type: 'decision', title: 'Budget approved', target: null, milestoneId: null, needBy: null, ownerId: null, ownerText: 'Finance office' });
    expect(settle({ ...EMPTY_DEPENDENCY, type: 'vendor', targetProjectId: 'prj_b', targetMilestoneId: 'mil_b1' }, 'type')).toMatchObject({ targetProjectId: '', targetMilestoneId: '' });
    expect(settle({ ...EMPTY_DEPENDENCY, targetProjectId: 'prj_c', targetMilestoneId: 'mil_b1' }, 'targetProjectId')).toMatchObject({ targetProjectId: 'prj_c', targetMilestoneId: '' });
    expect(settle({ ...EMPTY_DEPENDENCY, owner: 'per_1', ownerText: 'Old' }, 'owner').ownerText).toBe('');
    expect(ownerOptions([{ id: 'p2', name: 'Blake', active: true }, { id: 'p1', name: 'Avery', active: true }, { id: 'p3', name: 'Gone', active: false }], 'p3').map((option) => option.label)).toEqual(['No owner', 'Avery', 'Blake', 'Gone', 'Someone else (type the name)']);
  });
  it('says what is missing before anything is sent: the title, itself as a target, an unreadable date, an owner name left empty', () => {
    expect(validateDependency(EMPTY_DEPENDENCY, dates, 'prj_a')).toEqual({ title: 'Enter what this project depends on.' });
    expect(validateDependency({ ...EMPTY_DEPENDENCY, title: 'x', targetProjectId: 'prj_a' }, dates, 'prj_a')).toEqual({ targetProjectId: 'A project cannot depend on itself.' });
    expect(validateDependency({ ...EMPTY_DEPENDENCY, title: 'x', needBy: 'soon' }, dates, 'prj_a')).toEqual({ needBy: 'Not a date — try +2w, mon, eom or 2/17/27' });
    expect(validateDependency({ ...EMPTY_DEPENDENCY, title: 'x', owner: OWNER_TEXT }, dates, 'prj_a')).toEqual({ ownerText: "Type the owner's name, or choose No owner." });
  });
  it('P04/AC-18 [unit] edit: opens with the stored values and sends only what changed, so an untouched needed-by date keeps following its milestone', () => {
    expect(valuesOf(stored)).toEqual({ type: 'project', title: 'Platform release 12', targetProjectId: 'prj_b', targetMilestoneId: 'mil_b1', milestoneId: 'mil_a1', needBy: '1/15/27', owner: 'per_1', ownerText: '', resolvedOn: '' });
    expect(changedFields(stored, valuesOf(stored), dates)).toEqual({});
    expect(changedFields(stored, { ...valuesOf(stored), title: 'Platform release 13' }, dates)).toEqual({ title: 'Platform release 13' });
    expect(changedFields(stored, { ...valuesOf(stored), needBy: '+1w' }, dates)).toEqual({ needBy: '2027-01-22' }); // from the stored date
    for (const same of ['1/15/27', '1/15/2027', '2027-01-15']) expect(changedFields(stored, { ...valuesOf(stored), needBy: same }, dates), same).toEqual({});
    expect(changedFields(stored, { ...valuesOf(stored), targetMilestoneId: '' }, dates)).toEqual({ target: { projectId: 'prj_b', milestoneId: null } });
    expect(changedFields(stored, settle({ ...valuesOf(stored), type: 'vendor' }, 'type'), dates)).toEqual({ type: 'vendor', target: null });
    expect(changedFields(stored, { ...valuesOf(stored), owner: OWNER_TEXT, ownerText: 'Vendor desk', milestoneId: '', needBy: '' }, dates)).toEqual({ milestoneId: null, needBy: null, ownerId: null, ownerText: 'Vendor desk' });
  });
  it('OWN-D126 [unit] after a conflict the other half of a linked pair goes along when someone changed it: person and typed name, type and target', () => {
    const open = { ...stored, ownerId: null, ownerText: null };
    const typed = { ...valuesOf(open), owner: OWNER_TEXT, ownerText: 'Finance office' };
    expect(changedFields(open, typed, dates)).toEqual({ ownerText: 'Finance office' });
    expect(changedFields(open, typed, dates, { ...open, ownerId: 'per_2' })).toEqual({ ownerId: null, ownerText: 'Finance office' });
    expect(changedFields(open, { ...valuesOf(open), owner: 'per_1' }, dates, { ...open, ownerText: 'Theirs' })).toEqual({ ownerId: 'per_1', ownerText: null });
    expect(changedFields(open, { ...valuesOf(open), title: 'Mine' }, dates, { ...open, ownerId: 'per_2' })).toEqual({ title: 'Mine' }); // their owner stays
    const other = { ...valuesOf(stored), targetMilestoneId: '' };
    expect(changedFields(stored, other, dates, { ...stored, type: 'vendor', target: null })).toEqual({ type: 'project', target: { projectId: 'prj_b', milestoneId: null } });
    const bare = { ...stored, target: null };
    expect(changedFields(bare, settle({ ...valuesOf(bare), type: 'vendor' }, 'type'), dates, stored)).toEqual({ type: 'vendor', target: null });
  });
  it('OWN-D69 [unit] while the target milestones load, the field keeps the stored milestone: a changed title sends the title alone; another target project starts without a milestone', () => {
    const loading = { state: 'loading' as const, noun: 'target milestones', reload: () => undefined };
    const values = { ...valuesOf(stored), title: 'Platform release 13' };
    expect(shownOptions(milestoneChoices([], 'The whole project'), values.targetMilestoneId, loading)).toEqual([{ value: 'mil_b1', label: 'Loading…' }]);
    expect(changedFields(stored, values, dates)).toEqual({ title: 'Platform release 13' });
    const other = settle({ ...values, targetProjectId: 'prj_c' }, 'targetProjectId');
    expect(shownOptions(milestoneChoices([], 'The whole project'), other.targetMilestoneId, loading)).toEqual([{ value: '', label: 'Loading…' }]); // never "The whole project"
  });
  it('P04/AC-18 [unit] a target the reader may not see reads "Restricted project" in the picker and is never re-sent while it is left alone', () => {
    const restricted = { ...stored, target: { restricted: true } as never };
    const values = valuesOf(restricted);
    expect(values.targetProjectId).toBe(RESTRICTED);
    expect(targetOptions([{ id: 'prj_b', title: 'Beta' }], 'prj_a', RESTRICTED)).toEqual([{ value: '', label: 'No target project' }, { value: 'prj_b', label: 'Beta' }, { value: RESTRICTED, label: 'Restricted project' }]);
    expect(targetOptions([{ id: 'prj_b', title: 'Beta' }], 'prj_a', 'prj_hidden').at(-1)).toEqual({ value: 'prj_hidden', label: 'Restricted project' });
    expect(changedFields(restricted, { ...values, title: 'Renamed' }, dates)).toEqual({ title: 'Renamed' });
    expect(changedFields(restricted, { ...values, targetProjectId: 'prj_b' }, dates)).toEqual({ target: { projectId: 'prj_b', milestoneId: null } });
  });
  it('OWN-D148-AC-06 [unit] a target that is archived reads "Archived project" in the picker and is never re-sent while it is left alone; the title the server gave ("Archived project") is not written back', () => {
    const archived = { ...stored, title: 'Archived project', target: { archived: true } as never };
    const values = valuesOf(archived);
    expect(values.targetProjectId).toBe(ARCHIVED);
    expect(values.targetMilestoneId).toBe('');
    expect(targetOptions([{ id: 'prj_b', title: 'Beta' }], 'prj_a', ARCHIVED)).toEqual([{ value: '', label: 'No target project' }, { value: 'prj_b', label: 'Beta' }, { value: ARCHIVED, label: 'Archived project' }]);
    expect(changedFields(archived, values, dates)).toEqual({});
    expect(changedFields(archived, { ...values, needBy: '2027-03-01' }, dates)).toEqual({ needBy: '2027-03-01' });
    expect(changedFields(archived, { ...values, targetProjectId: 'prj_b' }, dates)).toEqual({ target: { projectId: 'prj_b', milestoneId: null } });
    expect(changedFields(archived, { ...values, targetProjectId: '' }, dates)).toEqual({ target: null });
  });
  it('P04/AC-18 [unit] resolve: offered for an open dependency; the date is optional (empty leaves today to the server) and reads the date grammar', () => {
    expect(canResolve({ status: 'open' })).toBe(true);
    expect(canResolve({ status: 'conflict' })).toBe(true);
    expect(canResolve({ status: 'resolved' })).toBe(false);
    expect(canResolve({ status: 'superseded' })).toBe(false);
    expect(readResolvedOn('', dates)).toEqual({ ok: true, value: null });
    expect(readResolvedOn('yesterday', dates)).toEqual({ ok: true, value: '2026-12-03', note: 'Thu 12/3/26' });
    expect(readResolvedOn('whenever', dates).ok).toBe(false);
  });
  it('OWN-D77 [unit] the resolved date is the day it happened: a day with no year is the latest one, a weekday the last one, and a day after today is refused with how it was read', () => {
    const read = (text: string) => { const parsed = readResolvedOn(text, dates); return parsed.ok ? parsed.value : parsed.error; };
    expect(read('11/20')).toBe('2026-11-20'); // not next year
    expect(read('12/4')).toBe('2026-12-04');
    expect(read('5/1')).toBe('2026-05-01');
    expect(read('Dec 8')).toBe('2025-12-08');
    expect(read('2/29')).toBe('2024-02-29');
    expect(read('mon')).toBe('2026-11-30');
    expect(read('fri')).toBe('2026-12-04');
    expect(read('-3d')).toBe('2026-12-01');
    expect(read('11/20/25')).toBe('2025-11-20'); // any day in the past
    expect(read('12/7/26')).toBe('The resolved date cannot be after today. This reads as Mon 12/7/26.');
  });
  it('OWN-D77 [unit] edit: a resolved dependency opens with its resolved date and sends it when it changed; it cannot be emptied or set after today; an open one has no such field; what is stored never blocks another edit', () => {
    const done = { ...stored, status: 'resolved' as const, resolvedOn: '2026-12-04' };
    const values = valuesOf(done);
    expect(values.resolvedOn).toBe('12/4/26'); // OWN-D92
    for (const same of ['12/4/26', '12/4/2026', '2026-12-04']) expect(changedFields(done, { ...values, resolvedOn: same }, dates), same).toEqual({});
    expect(changedFields(done, values, dates)).toEqual({});
    expect(changedFields(done, { ...values, resolvedOn: '11/20' }, dates)).toEqual({ resolvedOn: '2026-11-20' });
    expect(changedFields(done, { ...values, resolvedOn: '-1w' }, dates)).toEqual({ resolvedOn: '2026-11-27' });
    expect(validateDependency({ ...values, resolvedOn: '' }, dates, 'prj_a', done)).toEqual({ resolvedOn: 'Enter the day it was resolved.' });
    expect(validateDependency({ ...values, resolvedOn: '+1w' }, dates, 'prj_a', done)).toEqual({ resolvedOn: 'The resolved date cannot be after today. This reads as Fri 12/11/26.' });
    const undated = { ...done, resolvedOn: null };
    expect(validateDependency({ ...valuesOf(undated), title: 'x' }, dates, 'prj_a', undated)).toEqual({});
    expect(changedFields(undated, { ...valuesOf(undated), resolvedOn: 'yesterday' }, dates)).toEqual({ resolvedOn: '2026-12-03' });
    const later = { ...done, resolvedOn: '2027-01-15' }; // an agent may have written it
    expect(readResolvedAgain(valuesOf(later), dates, later).ok).toBe(true);
    expect(changedFields({ ...stored, status: 'open', resolvedOn: null }, { ...valuesOf(stored), resolvedOn: '11/20' }, dates)).toEqual({});
    expect(bodyOf(values, dates, done)).not.toHaveProperty('resolvedOn');
  });
  it('OWN-D113 [unit] the status menu offers the four statuses by their names; leaving Resolved says the resolved date is removed, and nothing is said when no date is lost', () => {
    expect(DEPENDENCY_STATUS).toEqual([{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }, { value: 'conflict', label: 'Conflict to resolve' }, { value: 'superseded', label: 'Superseded' }]);
    const done = { title: 'Budget approved', status: 'resolved' as const, resolvedOn: '2026-11-20' };
    expect(dateRemovedText(done, 'open')).toBe('Dependency "Budget approved" is now Open. Its resolved date, 11/20/26, is removed.');
    expect(dateRemovedText(done, 'superseded')).toBe('Dependency "Budget approved" is now Superseded. Its resolved date, 11/20/26, is removed.');
    expect(dateRemovedText({ ...done, resolvedOn: null }, 'open')).toBeNull();
    expect(dateRemovedText({ ...done, status: 'superseded', resolvedOn: null }, 'open')).toBeNull();
  });
  it('a refusal is pinned to its field: title, target not found, itself, a target on a non-project type, a milestone of another project, a bad date', () => {
    const one = (code: string, message: string, path: string) => dependencyFailure(problem(422, 'validation', [{ code, message, path }]), 'save');
    expect(one('dependency.title_required', 'A dependency needs a title.', '/title').fields).toEqual({ title: 'A dependency needs a title.' });
    expect(one('dependency.target_not_found', 'The target project does not exist.', '/target/projectId').fields).toEqual({ targetProjectId: 'The target project does not exist.' });
    expect(one('dependency.target_self', 'A project cannot depend on itself.', '/target/projectId').fields).toEqual({ targetProjectId: 'A project cannot depend on itself.' });
    expect(one('dependency.target_type_mismatch', 'A target is only for project dependencies.', '/target').fields).toEqual({ targetProjectId: 'A target is only for project dependencies.' });
    expect(one('dependency.milestone_not_in_project', 'The milestone is not in this project.', '/milestoneId').fields).toEqual({ milestoneId: 'The milestone is not in this project.' });
    expect(one('dependency.date_invalid', 'Not a real calendar day.', '/needBy').fields).toEqual({ needBy: 'Not a real calendar day.' });
    expect(one('dependency.window_invalid', 'Only an event dependency has a window.', '/window')).toMatchObject({ message: 'Only an event dependency has a window.', fields: {} });
    expect(dependencyFailure(problem(409, 'version_conflict'), 'save').message).toContain('Someone changed this since you opened it.');
  });
});
