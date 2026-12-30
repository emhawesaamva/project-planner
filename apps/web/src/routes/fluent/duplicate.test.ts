// R3-FLUENT (OWN-D138, UI-707): the creates of a copy. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { copyCut, copyFailure, copyLines, copyOperations, copyRefusal, copyResult, copyValues, tooMany, validateCopy } from './duplicate.ts';
import type { CopySource } from './duplicate.ts';

const source = {
  project: { id: 'p1', version: 9, key: 'alpha', title: 'Alpha', planTitle: 'Alpha plan', type: 'work', lifecycle: 'active', health: 'at-risk', healthNote: 'Late.', rank: 3, epic: 'DEMO-1', summary: 'One line.', brief: 'The brief.', groupId: 'g1', goalIds: ['goal1', 'goal2'], tags: ['core'], startDate: '2027-02-01', finishDate: null, sizeDays: 20, remainingDays: 4, visibility: 'normal', closure: null },
  milestones: [
    { id: 'm3', kind: 'milestone', number: 3, name: 'Third', date: null, doneWhen: null, status: 'upcoming', externalRefs: [] },
    { id: 'm1', kind: 'milestone', number: 1, name: 'First', date: '2027-01-08', doneWhen: 'It is.', status: 'done', externalRefs: [] },
    { id: 'm2', kind: 'milestone', number: 2, name: 'Second', date: '2027-02-10', doneWhen: 'It works.', status: 'upcoming', externalRefs: [{ system: 'jira', key: 'DEMO-2', url: null, note: null }] },
    { id: 'dl', kind: 'deadline', number: null, name: 'Contract', date: '2027-03-31', doneWhen: null, status: 'upcoming', externalRefs: [] },
  ],
  tasks: [
    { id: 't1', name: 'Build', effortDays: null, status: 'done', milestoneId: 'm2', actualFinish: '2027-02-02', description: 'How.', externalRefs: [{ system: 'jira', key: 'DEMO-3', url: null, note: null }] },
    { id: 't2', name: 'Plan', effortDays: null, status: 'in-progress', milestoneId: 'm1', actualFinish: null, description: null, externalRefs: [] },
  ],
  waits: [{ id: 'w1', name: 'Audit', description: null, startDate: '2027-02-16', days: 5 }],
  assignments: [{ id: 'a1', personId: 'per1', allocationPercent: 50, role: 'Lead' }, { id: 'a2', personId: 'per1', allocationPercent: 20, role: null }, { id: 'a3', personId: 'per2', allocationPercent: null, role: null }],
  dependencies: [{ id: 'd1' }],
} as unknown as CopySource;
const values = { title: 'Alpha (copy)', key: 'alpha-copy', keyTyped: '' };
const dataOf = (operations: ReturnType<typeof copyOperations>, entity: string) => operations.filter((op) => op.entity === entity).map((op) => ('data' in op ? op.data : null));

describe('R3-FLUENT duplicate', () => {
  it('OWN-D170-AC-08 [unit] the key proposed is the next one that no project has or had', () => {
    expect(copyValues('Alpha', new Set(['alpha']))).toEqual({ title: 'Alpha (copy)', key: 'alpha-copy', keyTyped: '' });
    expect(copyValues('Alpha', new Set(['alpha-copy', 'alpha-copy-2'])).key).toBe('alpha-copy-3');
  });

  it('OWN-D176-AC-06 [unit] an old project is copied without the characters that nobody sees and the server refuses, in every copied text; what can be read stays, line breaks too, and the original is not touched', () => {
    const odd = (text: string): string => `${text}\u0085\u009b`;
    const old = structuredClone(source) as unknown as { project: Record<string, unknown>; milestones: Record<string, unknown>[]; tasks: Record<string, unknown>[]; waits: Record<string, unknown>[]; assignments: Record<string, unknown>[] };
    Object.assign(old.project, { title: '\u202eAlpha\u202c\u0085', summary: odd('One line.'), brief: odd('The\n\tbrief.') });
    for (const row of [...old.milestones, ...old.tasks, ...old.waits]) Object.assign(row, { name: `\u2067${odd(String(row.name))}\u2069` });
    for (const row of old.milestones) if (typeof row.doneWhen === 'string') row.doneWhen = odd(row.doneWhen);
    Object.assign(old.tasks[0] as object, { description: odd('How.') });
    Object.assign(old.waits[0] as object, { description: odd('Why.') });
    Object.assign(old.assignments[0] as object, { role: odd('Lead') });
    const before = structuredClone(old);
    const plain = structuredClone(source) as unknown as typeof old;
    Object.assign(plain.project, { brief: 'The\n\tbrief.' });
    Object.assign(plain.waits[0] as object, { description: 'Why.' });
    expect(copyValues(String(old.project.title))).toEqual({ title: 'Alpha (copy)', key: 'alpha-copy', keyTyped: '' });
    expect(copyOperations(old as unknown as CopySource, values, new Set())).toEqual(copyOperations(plain as unknown as CopySource, values, new Set()));
    expect(old).toEqual(before);
    // owner 2026-12-30: and the dialog says so, with the fields; nothing when there is nothing to say
    const said = copyCut(old as unknown as CopySource, new Set()) ?? '';
    expect(said).toMatch(/^Hidden characters that cannot be saved are left out of the title of the project, the summary of the project, the Plan brief of the project, the name of milestone "/);
    expect(said).toMatch(/ and \d+ more\. Every character you can see stays\.$/);
    expect(copyCut(plain as unknown as CopySource, new Set())).toBeNull();
  });

  it('OWN-D140 [unit] the project first with the scope, group, goals, tags and texts; no status, health, rank, Epic, plan name, remaining days or closure', () => {
    const operations = copyOperations(source, values, new Set(['goal2']));
    expect(operations[0]).toEqual({ op: 'create', entity: 'projects', tempId: 'copy', data: { title: 'Alpha (copy)', key: 'alpha-copy', type: 'work', summary: 'One line.', brief: 'The brief.', groupId: 'g1', goalIds: ['goal1'], tags: ['core'], startDate: '2027-02-01', sizeDays: 20 } });
    expect(JSON.stringify(operations)).not.toContain('DEMO-');
  });

  it('OWN-D140 [unit] open milestones in their order, a calculated one without a date; tasks with no status and led to a copied milestone only; one row for each person; waits', () => {
    const operations = copyOperations(source, values, new Set());
    expect(dataOf(operations, 'milestones')).toEqual([{ projectId: '@copy', name: 'Second', date: '2027-02-10', doneWhen: 'It works.' }, { projectId: '@copy', name: 'Third' }]);
    expect(dataOf(operations, 'tasks')).toEqual([{ projectId: '@copy', name: 'Build', description: 'How.', milestoneId: '@m1' }, { projectId: '@copy', name: 'Plan' }]);
    expect(dataOf(operations, 'assignments')).toEqual([{ projectId: '@copy', personId: 'per1', allocationPercent: 50, role: 'Lead' }, { projectId: '@copy', personId: 'per2', allocationPercent: null }]);
    expect(dataOf(operations, 'waits')).toEqual([{ projectId: '@copy', name: 'Audit', startDate: '2027-02-16', days: 5 }]);
    expect(operations.every((op) => op.op === 'create')).toBe(true);
    expect(dataOf(operations, 'dependencies')).toEqual([]);
  });

  it('OWN-D140 [unit] the entered size stays out when a task has days (OWN-D50); an event keeps its End date; a restricted project makes a restricted copy', () => {
    const sized = { ...source, tasks: [{ ...source.tasks[0], effortDays: 3 }] } as unknown as CopySource;
    expect(dataOf(copyOperations(sized, values, new Set()), 'projects')[0]).not.toHaveProperty('sizeDays');
    const event = { ...source, project: { ...source.project, type: 'event', finishDate: '2027-02-05', sizeDays: null } } as unknown as CopySource;
    expect(dataOf(copyOperations(event, values, new Set()), 'projects')[0]).toMatchObject({ type: 'event', finishDate: '2027-02-05' });
    const restricted = { ...source, project: { ...source.project, visibility: 'restricted', restrictedTo: ['usr1'] } } as unknown as CopySource;
    expect(dataOf(copyOperations(restricted, values, new Set()), 'projects')[0]).toMatchObject({ visibility: 'restricted', restrictedTo: ['usr1'] });
    expect(copyLines(restricted, new Set()).join(' ')).toContain('its copy is restricted');
  });

  it('OWN-D140 [unit] the title and key on offer, their limits, and a project with too many records', () => {
    expect(copyValues('Alpha')).toEqual({ title: 'Alpha (copy)', key: 'alpha-copy', keyTyped: '' });
    expect([...copyValues('x'.repeat(200)).title]).toHaveLength(200);
    expect(validateCopy(values)).toEqual({});
    expect(validateCopy({ ...values, title: ' ', key: 'A' })).toMatchObject({ title: expect.any(String) as string, key: expect.any(String) as string });
    expect(tooMany(copyOperations(source, values, new Set()))).toBeNull();
    const many = { ...source, tasks: Array.from({ length: 500 }, (_, at) => ({ ...source.tasks[1], id: `t${at}` })) } as unknown as CopySource;
    expect(tooMany(copyOperations(many, values, new Set()))).toContain('at most 500');
  });

  it('OWN-D169 [unit] the server says whether the copy has an End date, and another project is said with its End dates only: a day that stands in for one is not', () => {
    const others = [{ projectId: 'prj_p', projectKey: 'pay', before: '2026-12-04', after: '2026-12-07', hadSchedule: false, hasSchedule: false }, { projectId: 'prj_q', projectKey: 'quay', before: '2027-01-15', after: '2026-12-07', hadSchedule: true, hasSchedule: false }, { projectId: 'prj_r', projectKey: 'rail', before: '2027-03-01', after: '2027-03-08', hadSchedule: true, hasSchedule: true }];
    const result = (copy: object) => copyResult({ idMap: { copy: 'prj_new' }, impact: { finishChanges: [{ projectId: 'prj_new', projectKey: 'copy', before: null, hadSchedule: false, ...copy }, ...others], load: { changedCells: [] } } } as unknown as Parameters<typeof copyResult>[0], source).slice(0, 3);
    const rest = ['quay would have no End date any more (1/15/27 now).', 'rail End date 3/1/27 → 3/8/27.'];
    expect(result({ after: '2027-04-01', hasSchedule: true })).toEqual(["The copy's End date: 4/1/27.", ...rest]);
    expect(result({ after: '2027-04-01', hasSchedule: false })).toEqual(['The copy has no End date yet: that is worked out once it has a start date, a Scope and people.', ...rest]);
  });

  it('OWN-D140 [unit] the dialog says what is copied and what is not, and the server says what the copy adds', () => {
    const lines = copyLines(source, new Set(['goal2'])).join(' ');
    expect(lines).toContain('2 open milestones, 2 tasks (Not started), 2 people with their allocations and 1 wait.');
    expect(lines).toContain('Not copied: 1 done milestone, 1 deadline, 1 dependency, 1 archived goal, the Epic and Jira keys, attachments, the health note and the status.');
    const preview = { idMap: { copy: 'new' }, impact: { finishChanges: [{ projectId: 'new', projectKey: 'alpha-copy', before: null, after: '2027-04-01' }], load: { changedCells: [] } } };
    expect(copyResult(preview, source)[0]).toBe("The copy's End date: 4/1/27.");
    expect(copyResult(preview, { ...source, assignments: [] })[0]).toContain('no End date yet');
  });

  it('OWN-D140 [unit] a refusal about the new project stands at its field; one about another record is a line', () => {
    const error = (path: string, code: string, message: string) => ({ source: 'body', path, code, message });
    const refusal = copyRefusal({ valid: false, errors: [error('/operations/0/data/key', 'project.key_duplicate', 'Used.'), error('/operations/3/data/startDate', 'x', 'Before 2027-02-01.')] as never });
    expect(refusal?.fields.key).toContain('already used');
    expect(refusal?.fields.title).toBeUndefined();
    expect(refusal?.message).toBe('Before 2/1/27.');
    expect(copyRefusal({ valid: true, errors: [] })).toBeNull();
    // the dialog has no field for the rest of the project: a refusal of it is a line, never silent; the save says the same
    const group = [error('/operations/0/data/groupId', 'project.group_unknown', 'Unknown group.')];
    expect(copyRefusal({ valid: false, errors: group as never })).toMatchObject({ message: 'Unknown group.', fields: {} });
    const save = copyFailure(new ApiError(422, { status: 422, code: 'validation_failed', errors: [...group, error('/operations/3/data/startDate', 'x', 'Before 2027-02-01.'), error('/operations/0/data/title', 'project.plan_name_duplicate', 'Same name.')] } as never, null, null));
    expect(save.message).toBe('Unknown group. Before 2/1/27.');
    expect(save.fields).toEqual({ title: 'Same name.' });
    expect(copyFailure(new ApiError(0, null, null, null)).message).toContain("Can't reach the server");
  });

  it('OWN-D174-AC-03 [unit] a copy whose work ends beyond the planning horizon is in no End date change; the note of the server says it, and so does the dialog', () => {
    const preview = (projectId: string) => ({ idMap: { copy: 'new' }, impact: { finishChanges: [], scheduleNotes: { added: [{ code: 'finish.beyond_horizon', projectId }] }, load: { changedCells: [] } } });
    expect(copyResult(preview('new'), source)[0]).toBe("The copy's End date is beyond the planning horizon: at this rate its work does not end within five years.");
    expect(copyResult(preview('other'), source)[0]).toContain('no End date yet');
  });
});
