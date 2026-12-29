// R2-DEPS (OWN-D127): the rules of the tracker's Resolve and Edit dialogs.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { OWNER_TEXT } from '../project/dependencyForm.ts';
import { ALREADY_RESOLVED, KEEP_OWNERS, PROJECT_REQUIRED, lineFailure, lineOperations, lineOwnerOptions, lineStart, lineValues, needByHint, ownerHint, readLineNeedBy, resolveInitial, resolveOperations, resolvedText, rowOptions, settleLine, validateLine, validateResolve, withLatest } from './writes.ts';
import type { StoredLineRow } from './writes.ts';
import type { TrackerGroup, TrackerRow } from './tracker.ts';

const dates = { today: '2026-12-04', fiscalYearStartMonth: 10 };
const row = (patch: Partial<TrackerRow> = {}): TrackerRow => ({ close: '', dependencyId: 'dep_a', dependencyVersion: 3, landsLate: false, milestoneId: null, milestoneNumber: null, need: null, needCalculated: false, needFrom: '', notes: [], owner: '', ownerFrom: '', projectId: 'prj_a', projectKey: 'alpha', projectTitle: 'Alpha', status: 'open', windowFinish: null, ...patch });
const group = (rows: TrackerRow[], patch: Partial<TrackerGroup> = {}): TrackerGroup => ({ firstDependencyId: 'dep_a', key: 'vendor|licence', name: 'Licence', need: null, needCalculated: false, ownerFrom: '', owners: [], rows, state: 'nodate', type: 'vendor', ...patch });
const record = (patch: Partial<StoredLineRow> = {}): StoredLineRow => ({ id: 'dep_a', version: 3, status: 'open', needBy: null, ownerId: null, ownerText: null, ...patch });
const shared = group([row(), row({ dependencyId: 'dep_b', dependencyVersion: 7, projectTitle: 'Beta', milestoneNumber: 2 })]);
const op = (id: string, expectedVersion: number, data: object) => ({ op: 'update', entity: 'dependencies', id, expectedVersion, data });

describe('Resolve of a tracker line (OWN-D127)', () => {
  it('OWN-D127 [unit] every project is ticked at first; each ticked one is an update with its own version; no date typed sends none, a typed one is sent for all', () => {
    const start = resolveInitial(shared);
    expect(rowOptions(shared).map((option) => option.label)).toEqual(['Alpha, no milestone', 'Beta, milestone 2']);
    expect(resolveOperations(shared, start, dates)).toEqual([op('dep_a', 3, { status: 'resolved' }), op('dep_b', 7, { status: 'resolved' })]);
    expect(resolveOperations(shared, { resolvedOn: '11/20', rows: 'dep_b' }, dates)).toEqual([op('dep_b', 7, { status: 'resolved', resolvedOn: '2026-11-20' })]);
    expect(validateResolve(shared, start, dates)).toEqual({});
    expect(validateResolve(shared, { resolvedOn: '12/7/26', rows: '' }, dates)).toEqual({ resolvedOn: expect.stringContaining('cannot be after today'), rows: PROJECT_REQUIRED });
    expect([resolvedText(shared, 2), resolvedText(shared, 1), resolvedText(group([row()]), 1)]).toEqual(['"Licence" resolved for all 2 dependencies.', '"Licence" resolved for 1 of 2 dependencies.', 'Dependency "Licence" resolved.']);
  });
});

describe('Edit of a tracker line (OWN-D127)', () => {
  const mixed = lineStart(shared, [record({ needBy: '2027-01-15', ownerId: 'per_q' }), record({ id: 'dep_b', version: 8, needBy: '2026-12-01', ownerText: 'Finance' })]);

  it('OWN-D127 [unit] dependencies with different dates and owners keep them until one is chosen; a relative date is one day for all; the versions are those of the values read', () => {
    const start = lineValues(mixed);
    expect(start).toEqual({ needBy: '', owner: KEEP_OWNERS, ownerText: '' });
    expect(lineOperations(mixed, start, dates)).toEqual([]);
    expect(lineOperations(mixed, { ...start, owner: 'per_q' }, dates)).toEqual([op('dep_b', 8, { ownerId: 'per_q', ownerText: null })]);
    expect(lineOperations(mixed, { ...start, needBy: '+2w' }, dates)).toEqual([op('dep_a', 3, { needBy: '2026-12-18' }), op('dep_b', 8, { needBy: '2026-12-18' })]);
    expect(lineOperations(mixed, { ...start, owner: '' }, dates)).toEqual([op('dep_a', 3, { ownerId: null, ownerText: null }), op('dep_b', 8, { ownerId: null, ownerText: null })]);
    expect(needByHint(mixed)).toBe('Now: Alpha 1/15/27; Beta 12/1/26. A date here replaces them all. Leave it empty to keep them.');
    expect(lineOwnerOptions(mixed, [], KEEP_OWNERS)[0]?.value).toBe(KEEP_OWNERS);
  });

  it('OWN-D127 [unit] one stored value opens in its field, can be emptied, and only what changed is sent; a wrong date or a blank name sends nothing', () => {
    const one = lineStart(shared, [record({ needBy: '2026-12-18', ownerId: 'per_q' }), record({ id: 'dep_b', version: 8, needBy: '2026-12-18', ownerId: 'per_q' })]);
    const start = lineValues(one);
    expect(start).toEqual({ needBy: '12/18/26', owner: 'per_q', ownerText: '' });
    expect(lineOperations(one, start, dates)).toEqual([]);
    expect(lineOperations(one, { ...start, needBy: '' }, dates)).toEqual([op('dep_a', 3, { needBy: null }), op('dep_b', 8, { needBy: null })]);
    expect(lineOperations(one, { ...start, owner: OWNER_TEXT, ownerText: ' Finance office ' }, dates)[0]?.data).toEqual({ ownerId: null, ownerText: 'Finance office' });
    expect(validateLine(one, { needBy: '31/31', owner: OWNER_TEXT, ownerText: ' ' }, dates)).toEqual({ needBy: 'Not a date — try +2w, mon, eom or 2/17/27', ownerText: "Type the owner's name, or choose No owner." });
    expect(readLineNeedBy(one, { ...start, needBy: '+1w' }, dates)).toMatchObject({ value: '2026-12-25' }); // from the date in the field, as on the project page
    expect(settleLine({ ...start, ownerText: 'x' }, 'owner').ownerText).toBe('');
    expect(lineOwnerOptions(one, [], '').some((option) => option.value === KEEP_OWNERS)).toBe(false);
  });

  it('OWN-D127 [unit] an event with a calendar window takes no needed-by date; a date or an owner the tracker worked out is named, not stored', () => {
    const event = lineStart(group([row({ needFrom: 'window', need: '2026-12-21' })], { need: '2026-12-21' }), [record()]);
    expect(event.datedIds).toEqual([]);
    expect(lineOperations(event, { needBy: '12/18/26', owner: '', ownerText: '' }, dates)).toEqual([]);
    expect(needByHint(event)).toContain('calendar window');
    const derived = lineStart(group([row({ needFrom: 'milestone', milestoneNumber: 1, need: '2027-02-15' })], { need: '2027-02-15', owners: ['Avery, Blake'], ownerFrom: 'team on that project' }), [record()]);
    expect(needByHint(derived)).toBe('Now 2/15/27, date of Alpha milestone 1. A date here is used instead.');
    expect(ownerHint(derived)).toBe('Now Avery, Blake (team on that project). An owner here is used instead.');
  });
});

describe('Refusals (OWN-D127)', () => {
  const problem = (status: number, code: string, extra: object = {}) => new ApiError(status, { code, title: 'x', status, detail: 'd', ...extra } as never, null, null);
  it('OWN-D127 [unit] a conflict with a dependency that is resolved now says so; after any other conflict the next press uses the versions read since; a field the form does not have is said above it', () => {
    expect(lineFailure(problem(409, 'version_conflict', { current: { status: 'resolved' } }), 'resolve').message).toContain(ALREADY_RESOLVED);
    expect(lineFailure(problem(409, 'version_conflict', { current: { status: 'superseded' } }), 'edit').message).toContain('no longer open');
    expect(lineFailure(problem(409, 'version_conflict', { current: { status: 'open' } }), 'edit').message).toBe('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    const operations = resolveOperations(shared, resolveInitial(shared), dates);
    expect(withLatest(operations, [row({ dependencyVersion: 9 })]).map((one) => one.expectedVersion)).toEqual([9, 7]); // the one that left the tracker is refused again
    const refused = problem(422, 'validation', { errors: [{ source: 'body', path: '/operations/0/data/resolvedOn', code: 'dependency.date_invalid', message: 'Not a day.' }] });
    expect(lineFailure(refused, 'resolve')).toMatchObject({ message: 'Not a day.', fields: {} });
    expect(lineFailure(refused, 'edit')).toMatchObject({ message: '', fields: { needBy: 'Not a day.' } });
    const owner = problem(422, 'validation', { errors: [{ source: 'body', path: '/operations/0/data/ownerText', code: 'value.not_allowed', message: 'Not both.' }] });
    expect(lineFailure(owner, 'edit')).toMatchObject({ message: 'Not both.', fields: {} });
  });
});
