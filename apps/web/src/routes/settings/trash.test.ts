// Owner 2026-12-30: the words of the permanent delete in Trash, of the history of it, and of an undo that meets it.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { refusalText } from '../../components/undo/undoText.ts';
import { describe as words, historyRows } from '../history/history.ts';
import type { ChangeSet } from '../history/history.ts';
import { KEPT } from '../projects/deleteInfo.ts';
import { elsewhereLines, goesText, purgeFailure } from './trash.ts';

const none = { dependencies: 0, dependencyProjects: [], windowsDeleted: 0, windowsDeletedNames: [], windowsChanged: 0 };
const holds = { tasks: 12, milestones: 3, deadlines: 1, waits: 1, people: 2, dependencies: 1, attachments: 0 };
const refused = (status: number, code: string, more: Record<string, unknown> = {}) => new ApiError(status, { type: `urn:pp:problem:${code}`, title: '', status, detail: '', code, ...more } as never, null, null);

describe('the permanent delete in Trash (owner 2026-12-30)', () => {
  it('[unit] says what goes with a project, in it and outside it, and that a person takes nothing', () => {
    expect(goesText({ kind: 'project', holds })).toBe('Deleted with it: 12 tasks, 3 milestones, 1 deadline, 1 wait, 2 people on it and 1 dependency.');
    expect(goesText({ kind: 'person', holds: { ...holds, tasks: 0 } })).toBe('They are on no project, so nothing else is deleted.');
    expect(elsewhereLines({ elsewhere: none })).toEqual([]);
    expect(elsewhereLines({ elsewhere: { dependencies: 1, dependencyProjects: ['Kept'], windowsDeleted: 1, windowsDeletedNames: ['Freeze'], windowsChanged: 1 } })).toEqual([
      '1 dependency of another project waits on it and is deleted too, in: Kept.', '1 calendar window is for this project alone and is deleted too: Freeze.', '1 calendar window that is also for other projects no longer names it.',
    ]);
    expect(elsewhereLines({ elsewhere: { dependencies: 3, dependencyProjects: ['A', 'B'], windowsDeleted: 12, windowsDeletedNames: ['W1', 'W2'], windowsChanged: 2 } })).toEqual([
      '3 dependencies of other projects wait on it and are deleted too, in: A and B.', '12 calendar windows are for this project alone and are deleted too: W1, W2 and 10 more.', '2 calendar windows that are also for other projects no longer name it.',
    ]);
  });

  it('[unit] a refusal says what is so now, and that nothing was deleted', () => {
    expect(purgeFailure(refused(403, 'forbidden'), 'project').message).toBe('Only the owner can delete permanently. Nothing was deleted.');
    expect(purgeFailure(refused(404, 'not_found'), 'person').message).toBe('This person is no longer in Trash: already deleted permanently.');
    expect(purgeFailure(refused(422, 'validation', { errors: [{ source: 'path', path: 'recordId', code: 'trash.not_in_trash', message: '' }] }), 'project').message).toBe('This project is no longer in Trash: already restored. Nothing was deleted.');
    expect(purgeFailure(refused(409, 'in_use'), 'person').message).toContain('nothing was deleted');
    expect(purgeFailure(refused(409, 'version_conflict'), 'project')).toMatchObject({ conflict: true, message: 'This project changed since you opened this. Nothing was deleted. Check what goes with it now, then delete it again.' });
  });

  it('[unit] the history says it was permanent, how much went with it, and offers no Undo; a delete to Trash reads and is offered as before', () => {
    const change = (versionAfter: number | null, more = 0) => ({
      id: 'chs_1', at: '', channel: 'ui', reason: null, undoes: null, undoneBy: null, redoes: null, redoneBy: null, summary: '',
      entities: [{ entityType: 'projects', entityId: 'prj_1', projectId: 'prj_1', action: 'delete', versionBefore: 2, versionAfter, label: 'Alpha' }, ...Array.from({ length: more }, (_, index) => ({ entityType: 'tasks', entityId: `tsk_${index}`, projectId: 'prj_1', action: 'delete', versionBefore: 1, versionAfter: null, label: `T${index}` }))],
    }) as unknown as ChangeSet;
    expect(words(change(null))).toBe('Project "Alpha" deleted permanently');
    expect(words(change(null, 1))).toBe('Project "Alpha" deleted permanently, with 1 more record');
    expect(words(change(null, 12))).toBe('Project "Alpha" deleted permanently, with 12 more records');
    expect(words(change(3))).toBe('Project "Alpha" deleted');
    expect(historyRows([change(null, 2)])[0]?.offer).toBeNull();
    expect(historyRows([change(3)])[0]?.offer).toBe('undo');
  });

  it('[unit] an undo of an older change says that the record was deleted permanently, and does not send anyone to Trash', () => {
    const blocked = (reason: string) => refused(409, 'undo_blocked', { blockers: [{ entityType: 'projects', entityId: 'prj_1', reason }] });
    expect(refusalText('undo', blocked('project_purged'))).toBe("Can't undo: the project was deleted permanently.");
    expect(refusalText('redo', blocked('person_purged'))).toBe("Can't redo: the person was deleted permanently.");
    expect(refusalText('undo', blocked('record_purged'))).toBe("Can't undo: a record it touched was deleted permanently, together with a project.");
    expect(refusalText('undo', refused(409, 'undo_blocked', { reason: 'is_permanent' }))).toBe("Can't undo: a permanent delete cannot be undone.");
  });

  it('[unit] the ordinary delete no longer promises that nothing is ever erased', () => {
    expect(KEPT).toContain('until the owner deletes it there permanently');
    expect(KEPT).toContain('while it is in Trash');
  });
});
