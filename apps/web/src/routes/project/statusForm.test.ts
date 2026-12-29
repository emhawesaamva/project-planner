import { describe, expect, it } from 'vitest';
import { ALLOWED_FROM } from '@pp/engine/internal';
import { TEXT_LIMITS } from '@pp/schema';
import { ApiError } from '../../api/errors.ts';
import { CONFLICT_KEPT, OUTCOME_MAX, closeValues, closurePatch, statusFailure, statusOptions, statusPatch, statusPreview, statusWords, validateClose } from './statusForm.ts';
import { STATUSES } from './statusInfo.ts';

const dates = { today: '2026-12-04', fiscalYearStartMonth: 10 };
const project = { id: 'p1', version: 4, lifecycle: 'active' as const, startDate: '2026-11-02', closure: null };
const closed = { closure: { date: '2026-12-01', outcome: 'Delivered.', kind: 'complete' as const, previousRank: null } };

describe('OWN-D112 a status chosen from the menu', () => {
  it('OWN-D112 [unit] the menu lists the current status and exactly what the engine allows from it', () => {
    for (const from of STATUSES) expect(statusOptions(from).map((option) => option.value)).toEqual(STATUSES.filter((to) => to === from || (ALLOWED_FROM[to] ?? []).includes(from)));
    expect(statusWords('paused', 'active').save).toBe('Resume project');
    expect(statusWords('complete', 'active').save).toBe('Reopen project');
    expect(statusWords('active', 'cancelled').save).toBe('Mark as cancelled');
  });

  it('OWN-D112 [unit] closing sends the day and the note; any other status sends the status alone', () => {
    expect(closeValues(project, dates.today)).toEqual({ date: '12/4/26', outcome: '' });
    expect(statusPatch('complete', { date: '12/3/26', outcome: ' Done. \n' }, dates)).toEqual({ lifecycle: 'complete', closure: { date: '2026-12-03', outcome: ' Done.' } });
    expect(statusPatch('deferred', { date: '12/3', outcome: ' ' }, dates)).toEqual({ lifecycle: 'deferred', closure: { date: '2026-12-03' } }); // a day with no year is the latest past one
    expect(statusPatch('paused', null, dates)).toEqual({ lifecycle: 'paused' });
    expect(statusPreview(project, 'complete', '2026-12-04')).toEqual([{ op: 'update', entity: 'projects', id: 'p1', expectedVersion: 4, data: { lifecycle: 'complete', closure: { date: '2026-12-04' } } }]);
    expect(statusPreview(project, 'proposed', null)).toBeNull(); // not allowed from Active
  });

  it('OWN-D112 [unit] a project cannot be finished before it starts, but may be cancelled before; a future day is accepted (the server warns)', () => {
    expect(validateClose({ date: '11/1/26', outcome: '' }, project, 'complete', dates).date).toContain('starts on 11/2/26');
    expect(validateClose({ date: '11/1/26', outcome: '' }, project, 'cancelled', dates)).toEqual({});
    expect(validateClose({ date: '1/15/27', outcome: '' }, project, 'complete', dates)).toEqual({});
    expect(validateClose({ date: '', outcome: '' }, project, 'complete', dates).date).toBeTruthy();
    expect(OUTCOME_MAX).toBe(TEXT_LIMITS.Md);
  });

  it('OWN-D112 [unit] an edit of the closure sends only what differs; an emptied note is null', () => {
    expect(closurePatch(closed, { date: '12/1/26', outcome: 'Delivered.' }, dates)).toEqual({});
    expect(closurePatch(closed, { date: '12/1/26', outcome: '' }, dates)).toEqual({ closure: { outcome: null } });
    expect(closurePatch(closed, { date: '12/2/26', outcome: 'Delivered.' }, dates)).toEqual({ closure: { date: '2026-12-02' } });
  });

  it('OWN-D112 [unit] a version conflict says the input is kept; a transition refused by the server names the status it has now', () => {
    expect(statusFailure(new ApiError(409, { status: 409, code: 'version_conflict' } as never, null, null), 'active', 'paused').message).toBe(CONFLICT_KEPT);
    expect(statusFailure(new ApiError(409, { status: 409, code: 'lifecycle_transition_invalid', from: 'complete' } as never, null, null), 'active', 'paused').message).toContain('A project that is Complete cannot become Paused');
  });
});
