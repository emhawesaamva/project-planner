// OWN-D177: what the wait dialogs ask of `changes.preview` before a save. Synthetic names only.
import { describe, expect, it } from 'vitest';
import { waitPreview } from './WaitDialogs.tsx';

const wait = { id: 'wat_a', version: 3 };

describe('the dry run of a wait (OWN-D177)', () => {
  it('OWN-D177-AC-06 [unit] an add, a delete and an edit of the start or the days ask; a name or a description, typed in either form, does not, and neither is sent', () => {
    const body = { name: 'Vendor approval', startDate: '2026-12-14', days: 5, description: 'Long text' };
    expect(waitPreview({ kind: 'add', projectId: 'prj_a', body })).toEqual([{ op: 'create', entity: 'waits', data: { projectId: 'prj_a', name: 'New wait', startDate: '2026-12-14', days: 5 } }]);
    expect(waitPreview({ kind: 'add', projectId: 'prj_a', body: { ...body, name: 'Renamed', description: null } })).toEqual(waitPreview({ kind: 'add', projectId: 'prj_a', body })); // the same question: it is not asked again
    expect(waitPreview({ kind: 'delete', wait })).toEqual([{ op: 'delete', entity: 'waits', id: 'wat_a', expectedVersion: 3 }]);
    expect(waitPreview({ kind: 'edit', wait, patch: { days: 2, name: 'Renamed', description: null } })).toEqual([{ op: 'update', entity: 'waits', id: 'wat_a', expectedVersion: 3, data: { days: 2 } }]);
    expect(waitPreview({ kind: 'edit', wait, patch: { startDate: '2026-12-15' } })).toEqual([{ op: 'update', entity: 'waits', id: 'wat_a', expectedVersion: 3, data: { startDate: '2026-12-15' } }]);
    expect(waitPreview({ kind: 'edit', wait, patch: { name: 'Renamed', description: 'New' } })).toBeNull();
    expect(waitPreview({ kind: 'edit', wait, patch: {} })).toBeNull();
  });
});
