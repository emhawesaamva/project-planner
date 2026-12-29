import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { KEY_ERROR, NEW_VALUES, keyFromTitle, newBody, newFailure, newLines, newPreview, previewRefusal, settleNew, validateNew } from './newProjectForm.ts';
import type { NewValues } from './newProjectForm.ts';

const dates = { today: '2026-12-04', fiscalYearStartMonth: 10 };
const values = (patch: Partial<NewValues> = {}): NewValues => ({ ...NEW_VALUES, title: 'Omega Test', key: 'omega-test', ...patch });

describe('OWN-D112 the New project form', () => {
  it('OWN-D112 [unit] the key follows the title until it is typed, and again when it is emptied', () => {
    expect(keyFromTitle('Omega Test')).toBe('omega-test');
    expect(keyFromTitle('  Évaluation & Plan (2027) ')).toBe('evaluation-plan-2027');
    expect(keyFromTitle(`${'a'.repeat(63)} b`)).toBe('a'.repeat(63)); // cut at 64 characters, never ending in a dash
    let now = settleNew({ ...NEW_VALUES, title: 'Omega' }, 'title');
    expect(now.key).toBe('omega');
    now = settleNew({ ...now, key: 'own-key' }, 'key');
    now = settleNew({ ...now, title: 'Omega Two' }, 'title');
    expect(now.key).toBe('own-key');
    now = settleNew({ ...now, key: '' }, 'key');
    expect(settleNew({ ...now, title: 'Omega Three' }, 'title').key).toBe('omega-three');
  });

  it('OWN-D112 [unit] title and key are required; an event needs both dates in order; nothing is asked of the server before that', () => {
    expect(validateNew(NEW_VALUES, dates)).toEqual({ title: 'Enter a title.', key: KEY_ERROR });
    for (const key of ['ab', 'Omega', 'a--b', '-ab', 'a b']) expect(validateNew(values({ key }), dates).key, key).toBe(KEY_ERROR);
    expect(validateNew(values(), dates)).toEqual({});
    expect(Object.keys(validateNew(values({ type: 'event' }), dates)).sort()).toEqual(['finishDate', 'startDate']);
    expect(validateNew(values({ type: 'event', startDate: '12/14/26', finishDate: '12/7/26' }), dates)).toEqual({ finishDate: 'End date is before start' });
    expect(newPreview(NEW_VALUES, dates)).toBeNull();
  });

  it('OWN-D112 [unit] the body holds only what was entered; an End date typed for an event is dropped when the type goes back to work', () => {
    expect(newBody(values(), dates)).toEqual({ title: 'Omega Test', key: 'omega-test', type: 'work' });
    expect(newBody(values({ startDate: '12/14/26', finishDate: '12/18/26', groupId: 'grp_1', goalIds: 'gol_1,gol_2', summary: ' One line. ' }), dates))
      .toEqual({ title: 'Omega Test', key: 'omega-test', type: 'work', startDate: '2026-12-14', groupId: 'grp_1', goalIds: ['gol_1', 'gol_2'], summary: 'One line.' });
    expect(newBody(values({ type: 'event', startDate: '12/14/26', finishDate: '12/18/26' }), dates)).toMatchObject({ type: 'event', finishDate: '2026-12-18' });
    expect(newPreview(values({ summary: 'typed' }), dates)).toEqual([{ op: 'create', entity: 'projects', tempId: 'new', data: { title: 'Omega Test', key: 'omega-test', type: 'work' } }]);
  });

  it('OWN-D112 [unit] a taken key and a taken name are said under their fields, from the dry run and from a refused save', () => {
    const duplicate = { code: 'project.key_duplicate', message: 'This key is already used.', path: '/operations/0/data/key', source: 'body' };
    expect(previewRefusal({ valid: false, errors: [duplicate] })?.fields).toEqual({ key: 'This key is already used by another project, or was. Choose another key.' });
    expect(previewRefusal({ valid: false, errors: [{ ...duplicate, code: 'project.plan_name_duplicate', message: 'Another plan project has the same plan name.', path: '/title' }] })?.fields).toEqual({ title: 'Another plan project has the same plan name.' });
    expect(previewRefusal({ valid: true, errors: [] })).toBeNull();
    const refused = newFailure(new ApiError(409, { status: 409, code: 'duplicate', errors: [duplicate] } as never, null, null));
    expect(refused.fields.key).toMatch(/already used/);
    expect(refused.conflict).toBe(false);
  });

  it('OWN-D169 [unit] another project is said with its End dates only: a day that stands in for one is not, and with nothing else no other End date moves', () => {
    const others = [{ projectId: 'prj_p', projectKey: 'pay', before: '2026-12-04', after: '2026-12-07', hadSchedule: false, hasSchedule: false }, { projectId: 'prj_q', projectKey: 'quay', before: '2027-01-15', after: '2026-12-07', hadSchedule: true, hasSchedule: false }, { projectId: 'prj_r', projectKey: 'rail', before: '2027-03-01', after: '2027-03-08', hadSchedule: true, hasSchedule: true }];
    const said = (finishChanges: object[]) => newLines({ idMap: { new: 'prj_new' }, warnings: [], impact: { finishChanges } } as unknown as Parameters<typeof newLines>[0], { key: 'mine', type: 'work' } as unknown as Parameters<typeof newLines>[1]).slice(2);
    expect(said(others)).toEqual(['quay would have no End date any more (1/15/27 now).', 'rail End date 3/1/27 → 3/8/27.']);
    expect(said(others.slice(0, 1))).toEqual(['No other End date moves.']);
  });

  it('OWN-D112 [unit] the line never shows the stand-in finish of a project with no schedule; an End date of another project is named', () => {
    const preview = (finishChanges: { projectId: string; projectKey: string; before: string | null; after: string | null }[]) => ({ idMap: { new: 'prj_new' }, warnings: [], impact: { finishChanges } });
    const own = { projectId: 'prj_new', projectKey: 'omega-test', before: null, after: '2026-12-04' };
    const work = newLines(preview([own]), newBody(values(), dates)).join(' ');
    expect(work).not.toContain('12/4/26');
    expect(work).toContain('No other End date moves.');
    expect(newLines(preview([own, { projectId: 'prj_b', projectKey: 'beta', before: '2026-12-10', after: '2026-12-11' }]), newBody(values(), dates))).toContain('beta End date 12/10/26 → 12/11/26.');
    expect(newLines(preview([]), newBody(values({ type: 'event', startDate: '12/14/26', finishDate: '12/18/26' }), dates))).toContain('Its End date is 12/18/26, as entered.');
  });
});
