// R3-UNDO (OWN-D138): the session's list of changes, and the words of the toasts and the refusals. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { MAX_ENTRIES, createUndoLog, toastIdOf } from './undoLog.ts';
import type { UndoEntry } from './undoLog.ts';
import { changedText, refusalText, refusedForGood, savedToast } from './undoText.ts';

const entry = (id: string): UndoEntry => ({ id, text: `Change ${id}.`, toastId: toastIdOf(id) });
const refusal = (status: number, problem: Record<string, unknown> = {}) => new ApiError(status, problem as never, null, null);

describe('the changes of this session (UI-145)', () => {
  it('OWN-D138 [unit] the newest change is undone first; the one undone last is redone first, as a new change', () => {
    const log = createUndoLog();
    expect(log.lastChange()).toBeNull();
    for (const id of ['a', 'b', 'c']) log.saved(entry(id));
    log.undone(entry('c'));
    log.undone(entry('b'));
    expect(log.lastChange()?.id).toBe('a');
    expect(log.lastUndone()?.id).toBe('b');
    log.redone('b', { ...entry('b2'), toastId: toastIdOf('b') });
    expect(log.lastUndone()?.id).toBe('c');
    expect(log.lastChange()).toMatchObject({ id: 'b2', toastId: toastIdOf('b') });
    expect([log.stands('b'), log.stands('b2'), log.stands('c')]).toEqual([false, true, false]);
  });
  it('OWN-D138 [unit] a new change ends the redo; a refused one is left out; signing out empties both lists; at most 50 are kept', () => {
    const log = createUndoLog();
    log.saved(entry('a'));
    log.undone(entry('a'));
    log.saved(entry('b'));
    expect(log.lastUndone()).toBeNull();
    log.saved(entry('c'));
    log.drop('c');
    expect(log.lastChange()?.id).toBe('b');
    log.clear();
    expect([log.lastChange(), log.lastUndone(), log.find('b')]).toEqual([null, null, null]);
    for (let i = 0; i <= MAX_ENTRIES; i += 1) log.saved(entry(`n${i}`));
    expect(log.find('n0')).toBeNull();
    expect(log.find('n1')).not.toBeNull();
  });
});

describe('the words of a save', () => {
  it('OWN-D138 [unit] a field edited in place says its new value when that is short, else that it is saved', () => {
    expect(changedText('Health', 'At risk')).toBe('Health changed to At risk.');
    expect(changedText('allocation of Avery', '50%')).toBe('Allocation of Avery changed to 50%.');
    expect(changedText('Epic', '')).toBe('Epic cleared.');
    expect(changedText('Plan brief', null)).toBe('Plan brief saved.');
    expect(changedText('Health note', 'one\ntwo')).toBe('Health note saved.');
    expect(changedText('Title', 'x'.repeat(61))).toBe('Title saved.');
  });
  it('OWN-D138 [unit] one toast holds what was saved and the warnings; the words the write brings come first', () => {
    const warnings = [{ code: 'possible_pay_figure', message: 'The text looks like it mentions a pay figure.' }];
    expect(savedToast({ warnings: [], changeSetId: 'chs_1' }, 'Saved.')).toEqual({ text: 'Saved.', body: 'Saved.', testId: 'toast-saved' });
    expect(savedToast({ warnings, changeSetId: 'chs_1' }, 'Saved.')).toEqual({ text: 'Saved.', body: 'Saved. The text looks like it mentions a pay figure.', testId: 'toast-warning' });
    expect(savedToast({ warnings, changeSetId: 'chs_1', said: 'Done.', toastId: 'toast-own' }, 'Saved.', 'toast-task')).toMatchObject({ text: 'Done.', testId: 'toast-own' });
    expect(savedToast({ warnings, changeSetId: 'chs_1' }, 'Saved.', 'toast-task').testId).toBe('toast-task');
  });
});

describe('a refused undo (UI-146)', () => {
  const blockers = [{ entityType: 'milestones', entityId: 'mil_1', producedVersion: 2, currentVersion: 3 }];
  it('OWN-D138 [unit] names the record in the way, or says a record when its name cannot be read', () => {
    const names = [{ entityType: 'milestones', entityId: 'mil_1', label: 'Design' }];
    expect(refusalText('undo', refusal(409, { code: 'undo_blocked', blockers }), names)).toBe('Can\'t undo: milestone "Design" was changed after this.');
    expect(refusalText('undo', refusal(409, { code: 'undo_blocked', blockers }))).toBe("Can't undo: a record it touched was changed after this.");
    expect(refusalText('redo', refusal(409, { code: 'redo_blocked', blockers }), names)).toBe('Can\'t redo: milestone "Design" was changed after the undo.');
    expect(refusalText('undo', refusal(409, { blockers: [{ entityType: 'milestones', entityId: 'mil_1', referencedBy: [{}, {}] }] }), names)).toBe('Can\'t undo: milestone "Design" is now used by 2 other records.');
    expect(refusalText('undo', refusal(409, { blockers: [{ entityType: 'projects', entityId: 'prj_1', reason: 'project_deleted' }] }))).toBe("Can't undo: the project is deleted. Restore it first, in Settings, under Trash.");
    // OWN-D148-AC-05: a change inside a project that was archived since
    expect(refusalText('undo', refusal(409, { blockers: [{ entityType: 'tasks', entityId: 'tsk_1', code: 'project.archived' }] }), [{ entityType: 'tasks', entityId: 'tsk_1', label: 'Survey' }])).toBe("Can't undo: the project is archived. An owner can unarchive it first, in Settings, under Projects.");
  });
  it('OWN-D164 [unit] a record that the change did not touch is named from the answer, and more of them are counted; no raw id and no long list', () => {
    const at = (entityType: string, entityId: string) => ({ entityType, entityId, producedVersion: null, currentVersion: 1 });
    const said = (blockers: object[], names: string, kind: 'undo' | 'redo' = 'undo') => refusalText(kind, refusal(409, { code: `${kind}_blocked`, blockers, detail: `It would also change what was entered or changed since: ${names}.` }));
    const since = at('milestones', 'mil_2');
    expect(said([since], 'milestone "Since"')).toBe('Can\'t undo: it would also change milestone "Since", entered or changed since.');
    expect(said([since], 'milestone "Since"', 'redo')).toBe('Can\'t redo: it would also change milestone "Since", entered or changed since.');
    expect(said([since], 'milestone "The "big" one, v1.0"')).toContain('milestone "The "big" one, v1.0", entered');
    expect(said([since, at('waits', 'wai_1')], 'milestone "A, B", wait "Legal"')).toBe('Can\'t undo: it would also change milestone "A, B" and another record, entered or changed since.');
    expect(said([since, since, at('events', 'evt_1')], 'milestone "A", milestone "B", calendar window "C"')).toContain('milestone "A" and 2 other records, entered');
    expect(said([at('assignments', 'asg_1')], 'allocation "per_01JD5K8Q2M7R4T9W3XAB6C0DEF"')).toBe("Can't undo: it would also change a record, entered or changed since.");
    const order = (detail: string) => refusalText('undo', refusal(409, { blockers: [since], detail }));
    expect(order('The order of the milestones changed: milestone "Since" was added or moved since.')).toBe('Can\'t undo: the order of the milestones changed: milestone "Since" was added or moved since.');
    expect(order('The order of the milestones changed: a milestone was deleted since.')).toBe("Can't undo: the order of the milestones changed: a milestone was deleted since.");
    // the record is one of the change set, but the field is not: still this refusal
    expect(refusalText('undo', refusal(409, { blockers: [since], detail: 'It would also change what was entered or changed since: milestone "Since".' }), [{ entityType: 'milestones', entityId: 'mil_2', label: 'Since' }])).toContain('it would also change milestone "Since"');
  });
  it('OWN-D138 [unit] every other refusal says why, in the server\'s words when there are no better ones', () => {
    // OWN-D173: a rule of the plan, not a later change; and the settings are many
    const size = { entityType: 'projects', entityId: 'prj_1', code: 'project.size_from_tasks' };
    expect(refusalText('undo', refusal(409, { blockers: [size], detail: 'The size comes from the task days (2 days); remove the days from every task to enter a size.' }), [{ entityType: 'projects', entityId: 'prj_1', label: 'Alpha' }])).toMatch(/^Can't undo: the (size|scope) comes from the task days \(2 days\)/i);
    const settings = { entityType: 'settings', entityId: 'settings', producedVersion: 2, currentVersion: 3 };
    for (const known of [[], [{ entityType: 'settings', entityId: 'settings', label: null }], [{ entityType: 'settings', entityId: 'settings', label: 'Settings' }]]) expect(refusalText('undo', refusal(409, { blockers: [settings], detail: 'A document changed after this change set.' }), known)).toBe("Can't undo: the settings were changed after this.");
    expect(refusalText('undo', refusal(409, { reason: 'already_undone' }))).toBe("Can't undo: it was already undone.");
    expect(refusalText('undo', refusal(409, { reason: 'migration_channel' }))).toBe("Can't undo: imported changes cannot be undone.");
    expect(refusalText('redo', refusal(409, { reason: 'validation', detail: 'The change set cannot be redone: a key is taken.' }))).toBe("Can't redo: the change set cannot be redone: a key is taken.");
    expect(refusalText('undo', refusal(403))).toBe("Can't undo: you do not have permission.");
    expect(refusalText('undo', refusal(0))).toContain('it is not known whether this was undone'); // OWN-D171
    for (const status of [0, 401, 429, 500]) expect(refusedForGood(refusal(status)), String(status)).toBe(false); // the same press may work later
    for (const status of [403, 404, 409, 422]) expect(refusedForGood(refusal(status)), String(status)).toBe(true);
  });
});
