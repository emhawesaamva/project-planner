// R2-PAGE step 4: the pure logic of the task form. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { TEXT_LIMITS } from '@pp/schema';
import { ApiError } from '../../api/errors.ts';
import { EMPTY_TASK, TASK_NAME_MAX, TASK_STATUS, bodyOf, canFinish, changedFields, milestoneOptions, readDays, readJiraKeys, readFinish, taskCut, taskFailure, taskPreview, validateTask, valuesOf } from './taskForm.ts';
import type { TaskValues } from './taskForm.ts';
import type { Milestone } from './project.ts';

const days = { units: 'days' as const, hoursPerDay: 7.5 };
const hours = { units: 'hours' as const, hoursPerDay: 7.5 };
const stored = { name: 'Build', effortDays: 2.133, milestoneId: 'mil_1', description: null, status: 'not-started' as const, actualFinish: null, externalRefs: [] };
const dates = { today: '2026-12-04', fiscalYearStartMonth: 1 }; // a Friday
const done = (actualFinish: string | null) => ({ ...stored, status: 'done' as const, actualFinish });
const milestone = (patch: Partial<Milestone>): Milestone => ({ id: 'm', kind: 'milestone', number: 1, name: 'M', doneWhen: null, date: '2027-01-01', deadlineType: null, status: 'upcoming', externalRefs: [], version: 1, ...patch });
const problem = (status: number, code: string, errors: { code: string; message: string; path: string }[] = []) =>
  new ApiError(status, { code, title: 'T', detail: 'Detail.', errors: errors.map((e) => ({ source: 'body' as const, ...e })) }, null, null);

describe('the task form (R2-PAGE step 4)', () => {
  it('P04/AC-16 [unit] Days accepts 2, 2d and 16h (16 ÷ 7.5 = 2.133 days sent); an empty Days is unsized', () => {
    const body = (text: string) => bodyOf({ ...EMPTY_TASK, name: 'Build', days: text }, days).effortDays;
    expect(body('2')).toBe(2);
    expect(body('2d')).toBe(2);
    expect(body('16h')).toBe(2.133);
    expect(body('')).toBeNull();
    expect(bodyOf({ ...EMPTY_TASK, name: 'Build', days: '16' }, hours).effortDays).toBe(2.133); // the unit toggle: a bare number is hours
  });
  it('S04/2 [unit] 90m in Days is a validation message under the field: the form may not be sent', () => {
    const errors = validateTask({ ...EMPTY_TASK, name: 'Build', days: '90m' }, days);
    expect(Object.keys(errors)).toEqual(['days']);
    expect(errors.days).toContain('Days is a number of days such as 2, 2d or 1.5, or hours such as 16h.');
    expect(readDays('90m', days).ok).toBe(false);
    expect(validateTask({ ...EMPTY_TASK, name: 'Build', days: '1001' }, days).days).toBe('Days can be at most 1000 days.');
    expect(validateTask({ ...EMPTY_TASK, days: '2' }, days)).toEqual({ name: 'Enter a name.' });
    expect(validateTask({ ...EMPTY_TASK, name: 'Build' }, days)).toEqual({});
  });
  it('OWN-D150-AC-19 [unit] a name may be as long as the server takes and no longer: 120 characters, counted as characters and not as code units', () => {
    expect(TASK_NAME_MAX).toBe(TEXT_LIMITS.Name);
    expect(validateTask({ ...EMPTY_TASK, name: 'x'.repeat(120) }, days)).toEqual({});
    expect(validateTask({ ...EMPTY_TASK, name: '😀'.repeat(120) }, days)).toEqual({});
    expect(validateTask({ ...EMPTY_TASK, name: 'x'.repeat(121) }, days)).toEqual({ name: 'The name can be at most 120 characters.' });
  });
  it('P04/AC-16 [unit] the milestone picker lists this project\'s milestones of kind milestone only, in table order, after "No milestone"', () => {
    const options = milestoneOptions([milestone({ id: 'b', number: 2, name: 'Two', date: '2027-02-01' }), milestone({ id: 'k', kind: 'deadline', number: null, name: 'Audit' }), milestone({ id: 'a', number: 1, name: 'One', date: '2027-01-01' })]);
    expect(options).toEqual([{ value: '', label: 'No milestone' }, { value: 'a', label: '1. One' }, { value: 'b', label: '2. Two' }]);
  });
  it('sends a trimmed name, the milestone or null, the description or null, and no reason, status or remaining days', () => {
    const values: TaskValues = { name: ' Build the thing ', days: '1.5', milestoneId: '', actualFinish: '', externalRefs: '', description: 'Two parts.\n' };
    expect(bodyOf(values, days)).toEqual({ name: 'Build the thing', effortDays: 1.5, milestoneId: null, description: 'Two parts.' });
  });
  it('an edit opens with the stored values and sends only what changed; unchanged hours are never re-sent rounded', () => {
    expect(valuesOf(stored, days)).toEqual({ name: 'Build', days: '2.133', milestoneId: 'mil_1', actualFinish: '', externalRefs: '', description: '' });
    expect(valuesOf(stored, hours).days).toBe('16h');
    expect(changedFields(stored, valuesOf(stored, days), days, dates)).toEqual({});
    expect(changedFields({ ...stored, effortDays: 0.3 }, valuesOf({ ...stored, effortDays: 0.3 }, hours), hours, dates)).toEqual({}); // 0.3 d shows as 2.3h
    expect(changedFields(stored, { ...valuesOf(stored, days), days: '' }, days, dates)).toEqual({ effortDays: null });
    expect(changedFields(stored, { ...valuesOf(stored, days), days: '3', milestoneId: '' }, days, dates)).toEqual({ effortDays: 3, milestoneId: null });
    expect(changedFields(stored, { ...valuesOf(stored, days), name: 'Build it', description: 'Why.' }, days, dates)).toEqual({ name: 'Build it', description: 'Why.' });
  });
  it('previews what can move an End date: days and the milestone, never a rename', () => {
    expect(taskPreview({ kind: 'add', projectId: 'prj_1', body: { name: 'Build', effortDays: 2, milestoneId: null, description: null } })).toEqual([{ op: 'create', entity: 'tasks', data: { projectId: 'prj_1', name: 'Build', effortDays: 2, milestoneId: null, description: null } }]);
    expect(taskPreview({ kind: 'add', projectId: 'prj_1', body: { name: 'Build', effortDays: null, milestoneId: null, description: null } })).toBeNull();
    expect(taskPreview({ kind: 'edit', task: { id: 'tsk_1', version: 2 }, patch: { name: 'x' } })).toBeNull();
    expect(taskPreview({ kind: 'edit', task: { id: 'tsk_1', version: 2 }, patch: { effortDays: 3 } })).toEqual([{ op: 'update', entity: 'tasks', id: 'tsk_1', expectedVersion: 2, data: { effortDays: 3 } }]);
    expect(taskPreview({ kind: 'delete', task: { id: 'tsk_1', version: 2, effortDays: 2 } })).toEqual([{ op: 'delete', entity: 'tasks', id: 'tsk_1', expectedVersion: 2 }]);
    expect(taskPreview({ kind: 'delete', task: { id: 'tsk_1', version: 2, effortDays: null } })).toBeNull();
  });
  it('a refusal is pinned to its field or said in words: name, days, a milestone of another project, an event', () => {
    const one = (code: string, message: string, path: string) => taskFailure(problem(422, 'validation', [{ code, message, path }]), 'save');
    expect(one('task.name_required', 'Task name is required.', '/name').fields).toEqual({ name: 'Task name is required.' });
    expect(one('task.effort_invalid', 'Task days must be a number from 0 to 1000.', '/effortDays').fields).toEqual({ days: 'Task days must be a number from 0 to 1000.' });
    expect(one('task.milestone_wrong_project', 'Milestone belongs to another project.', '/milestoneId').fields).toEqual({ milestoneId: 'Milestone belongs to another project.' });
    expect(one('task.on_event_project', 'An event has no tasks.', '/projectId')).toMatchObject({ message: 'An event has no tasks.', fields: {} });
    expect(taskFailure(problem(409, 'version_conflict'), 'save').message).toContain('Someone changed this since you opened it.');
  });
  it('OWN-D86 [unit] the finish date is off and empty unless the task is done: nothing is read, checked or sent for it', () => {
    for (const status of ['not-started', 'in-progress'] as const) {
      const open = { ...stored, status };
      expect(canFinish(open)).toBe(false);
      expect(valuesOf({ ...open, actualFinish: '2026-12-02' }, days).actualFinish).toBe('');
      const typed = { ...valuesOf(open, days), actualFinish: 'nonsense' };
      expect(readFinish(typed, dates, open)).toBeNull();
      expect(validateTask(typed, days, { stored: open, dates })).toEqual({});
      expect(changedFields(open, { ...typed, actualFinish: '2026-12-02' }, days, dates)).toEqual({});
    }
    expect(canFinish(done(null))).toBe(true);
    expect(bodyOf({ ...EMPTY_TASK, name: 'New', actualFinish: '2026-12-02' }, days)).not.toHaveProperty('actualFinish'); // Add never sends one
  });
  it('OWN-D86 [unit] a done task: a date is sent when it changed, emptied it is null, unchanged it is not sent', () => {
    const save = (from: string | null, text: string) => changedFields(done(from), { ...valuesOf(done(from), days), actualFinish: text }, days, dates);
    expect(valuesOf(done('2026-12-02'), days).actualFinish).toBe('12/2/26'); // OWN-D92
    expect(valuesOf(done(null), days).actualFinish).toBe('');
    expect(save(null, '')).toEqual({});
    expect(save(null, '2026-12-02')).toEqual({ actualFinish: '2026-12-02' });
    expect(save(null, '11/20')).toEqual({ actualFinish: '2026-11-20' }); // no year: the latest one, never next year
    expect(save(null, 'today')).toEqual({ actualFinish: '2026-12-04' });
    for (const same of ['2026-12-02', '12/2/26', '12/2/2026', valuesOf(done('2026-12-02'), days).actualFinish]) expect(save('2026-12-02', same), same).toEqual({});
    expect(save('2026-12-02', '')).toEqual({ actualFinish: null });
  });
  it('OWN-D86 [unit] a finish date after today is refused under the field in the server\'s words; what is stored is accepted; a weekend offers the working day before', () => {
    const check = (from: string | null, text: string) => validateTask({ ...valuesOf(done(from), days), actualFinish: text }, days, { stored: done(from), dates });
    expect(check(null, '2026-12-07')).toEqual({ actualFinish: 'Actual finish is in the future. This reads as Mon 12/7/26.' });
    expect(check(null, 'nonsense').actualFinish).toContain('Not a date');
    expect(check(null, '')).toEqual({});
    expect(check(null, '2026-12-04')).toEqual({});
    expect(check('2026-12-07', '2026-12-07')).toEqual({});
    expect(readFinish({ ...EMPTY_TASK, actualFinish: '2026-11-28' }, dates, done(null))).toMatchObject({ ok: true, value: '2026-11-28', warn: 'Saturday', fix: { text: '11/25/26' } }); // OWN-D99: Thu 11/26 and Fri 11/27 are holidays
    expect(readFinish({ ...EMPTY_TASK, actualFinish: '2026-11-21' }, dates, done(null))).toMatchObject({ ok: true, value: '2026-11-21', warn: 'Saturday', fix: { text: '11/20/26' } });
    const refusal = (code: string) => taskFailure(problem(422, 'validation', [{ code, message: 'Actual finish is in the future.', path: '/operations/0/data/actualFinish' }]), 'save').fields;
    expect(refusal('task.actual_finish_future')).toEqual({ actualFinish: 'Actual finish is in the future.' });
  });
  it('OWN-D86 [unit] a finish date is previewed: the End date of a project with no work left is its latest finish date', () => {
    expect(taskPreview({ kind: 'edit', task: { id: 'tsk_1', version: 2 }, patch: { actualFinish: null } })).toEqual([{ op: 'update', entity: 'tasks', id: 'tsk_1', expectedVersion: 2, data: { actualFinish: null } }]);
  });
  describe('the Jira keys (OWN-D130)', () => {
    const jira = (key: string, more: { url?: string | null; note?: string | null } = {}) => ({ system: 'jira', key, url: null, note: null, ...more });
    const other = { system: 'github', key: 'SYN-9', url: 'https://code.example/9', note: 'pull request' };
    const task = (...externalRefs: ReturnType<typeof jira>[]) => ({ ...stored, externalRefs });
    const save = (from: ReturnType<typeof task>, text: string, now = from) => changedFields(from, { ...valuesOf(from, days), externalRefs: text }, days, dates, now);
    it('OWN-D130 [unit] a new task sends the keys typed, upper-cased and each once; with none it sends no list', () => {
      const body = (text: string) => bodyOf({ ...EMPTY_TASK, name: 'New', externalRefs: text }, days);
      expect(body(' syn-1 ').externalRefs).toEqual([jira('SYN-1')]);
      expect(body('SYN-1, syn-2; SYN-1,').externalRefs).toEqual([jira('SYN-1'), jira('SYN-2')]);
      for (const none of ['', '  ', ',']) expect(body(none), none).not.toHaveProperty('externalRefs');
    });
    it('OWN-D176-AC-08 [unit] the list is sent whole: a stored note goes along without the characters that nobody sees and the server refuses', () => {
      const old = task(jira('SYN-1', { note: 'agreed\u0085' }));
      expect(save(old, 'SYN-1')).toEqual({});
      expect(save(old, 'SYN-1, SYN-2').externalRefs).toEqual([jira('SYN-1', { note: 'agreed' }), jira('SYN-2')]);
      // owner 2026-12-30: and the form says so, once the list is sent
      const said = (from: ReturnType<typeof task>, text: string) => taskCut(from, { ...valuesOf(from, days), externalRefs: text });
      expect(said(old, 'SYN-1')).toBeNull();
      expect(said(old, 'SYN-1, SYN-2')).toBe('Hidden characters that cannot be saved are left out of the note on SYN-1. Every character you can see stays.');
      expect(said(old, 'SYN-2')).toBeNull(); // the reference goes, with its note
      expect(said(old, 'SYN-1, nonsense')).toBeNull(); // nothing can be saved
      expect(said(task(jira('SYN-1'), { ...other, note: '\u202epull\u0085' }), 'SYN-1, SYN-2')).toContain('left out of the note on SYN-9.'); // one the field does not show
      expect(said(task(jira('SYN-1', { note: 'agreed' })), 'SYN-1, SYN-2')).toBeNull();
    });
    it('OWN-D130 [unit] text that is not a Jira key is refused under the field; more than 20 references too', () => {
      for (const bad of ['see the ticket', 'SYN', 'SYN-0', 'SYN-1 SYN-2', 'https://jira.example/browse/SYN-1', 'javascript:alert(1)']) expect(validateTask({ ...EMPTY_TASK, name: 'New', externalRefs: bad }, days), bad).toEqual({ externalRefs: 'Enter Jira keys such as ABC-123, separated by commas.' });
      const many = (count: number) => Array.from({ length: count }, (_, i) => `SYN-${i + 1}`).join(',');
      expect(readJiraKeys(many(20)).ok).toBe(true);
      expect(readJiraKeys(many(21))).toEqual({ ok: false, error: 'A task can hold at most 20 references.' });
      expect(readJiraKeys(many(20), [other]).ok).toBe(false);
    });
    it('OWN-D130 [unit] an edit sends the whole list only when the keys changed; a kept key keeps its address and note, another system stays', () => {
      const from = task(jira('SYN-1', { url: 'https://jira.example/browse/SYN-1', note: 'main' }), other, jira('SYN-2'));
      expect(valuesOf(from, days).externalRefs).toBe('SYN-1, SYN-2');
      for (const same of ['SYN-1, SYN-2', 'syn-1,syn-2']) expect(save(from, same), same).toEqual({});
      expect(save(from, 'SYN-1, SYN-3')).toEqual({ externalRefs: [from.externalRefs[0], jira('SYN-3'), other] });
      expect(save(from, 'SYN-3')).toEqual({ externalRefs: [jira('SYN-3'), other] }); // a changed key does not keep the address of the old one
      expect(save(from, '')).toEqual({ externalRefs: [other] });
      expect(save(task(jira('SYN-1')), '')).toEqual({ externalRefs: [] });
    });
    it('OWN-D130 [unit] a stored key of another shape does not stop an edit and can be kept or cleared; one that holds a comma is left alone', () => {
      const from = task(jira('tbd later'), jira('A, B'));
      expect(valuesOf(from, days).externalRefs).toBe('tbd later');
      expect(validateTask({ ...valuesOf(from, days), name: 'Renamed' }, days, { stored: from, dates })).toEqual({});
      expect(save(from, 'tbd later, SYN-1')).toEqual({ externalRefs: [jira('tbd later'), jira('SYN-1'), jira('A, B')] });
      expect(save(from, '')).toEqual({ externalRefs: [jira('A, B')] });
    });
    it('OWN-D130 [unit] after a conflict the keys typed are kept, and what the field does not show is the list as it is now', () => {
      const from = task(jira('SYN-1'));
      const now = task(jira('SYN-1', { note: 'theirs' }), other);
      expect(save(from, 'SYN-1, SYN-2', now)).toEqual({ externalRefs: [jira('SYN-1', { note: 'theirs' }), jira('SYN-2'), other] });
      expect(changedFields(from, { ...valuesOf(from, days), name: 'Mine' }, days, dates, now)).toEqual({ name: 'Mine' }); // keys not touched here: theirs stand
    });
    it('OWN-D130 [unit] a refusal of the list is said at the field, and a changed list alone asks for no End date preview', () => {
      const at = (code: string, path: string) => taskFailure(problem(422, 'validation', [{ code, message: 'Refused.', path }]), 'save').fields;
      expect(at('invalid_value', '/externalRefs/0/key')).toEqual({ externalRefs: 'Refused.' });
      expect(at('duplicate_external_ref', '/operations/0/data/externalRefs')).toEqual({ externalRefs: 'Refused.' });
      expect(taskPreview({ kind: 'edit', task: { id: 'tsk_1', version: 2 }, patch: { externalRefs: [] } })).toBeNull();
    });
  });
  it('OWN-D42 the status words are Not started, In progress and Done; "In progress" is stored as in-progress', () => {
    expect(TASK_STATUS).toEqual([{ value: 'not-started', label: 'Not started' }, { value: 'in-progress', label: 'In progress' }, { value: 'done', label: 'Done' }]);
  });
});
