// R4-SPLIT (OWN-D157): the one change set of a split and the words of its dialog. Synthetic names only.
import { describe, expect, it } from 'vitest';
import { blockedItems, freeKey, movedItems, moveLines, resultLines, scopeLines, splitPlan, splitRefusal, splitSaid, splitValues, tick, tooMany, validateSplit } from './split.ts';
import type { Incoming, SplitSource, SplitValues } from './split.ts';

const dates = { today: '2026-12-04', fiscalYearStartMonth: 1 };
const units = { units: 'days' as const, hoursPerDay: 7.5 };
const jira = (key: string) => ({ system: 'jira', key, url: null, note: null });
const milestone = (id: string, number: number | null, name: string, more: Record<string, unknown> = {}) => ({ id, kind: 'milestone' as const, number, name, doneWhen: null, date: null, deadlineType: null, status: 'upcoming' as const, externalRefs: [], version: 2, ...more });
const task = (id: string, name: string, milestoneId: string | null, effortDays: number | null, more: Record<string, unknown> = {}) => ({ id, name, effortDays, status: 'not-started' as const, milestoneId, externalRefs: [], description: null, actualFinish: null, version: 3, ...more });
const dependency = (id: string, title: string, milestoneId: string | null, more: Record<string, unknown> = {}) => ({ id, type: 'decision', title, milestoneId, target: null, eventId: null, ownerId: null, ownerText: null, needBy: null, window: null, whenNote: null, status: 'open' as const, resolvedOn: null, version: 4, ...more });

const source = {
  project: { id: 'prj_a', key: 'alpha', title: 'Alpha', type: 'work', lifecycle: 'active', startDate: '2026-11-02', sizeDays: null, groupId: 'grp_1', goalIds: ['gol_1', 'gol_old'], tags: ['core'], visibility: 'normal', restrictedTo: [] },
  milestones: [
    milestone('mil_1', 1, 'Design', { date: '2026-11-20', status: 'done', doneWhen: 'Signed off', dateNote: 'agreed', externalRefs: [jira('SYN-10')] }),
    milestone('mil_2', 2, 'Build'), milestone('mil_3', 3, 'Launch'),
    milestone('mil_d', null, 'Audit', { kind: 'deadline', date: '2027-03-31', deadlineType: 'hard' }),
  ],
  tasks: [
    task('tsk_1', 'Sketch', 'mil_1', 2, { status: 'done', actualFinish: '2026-11-18', externalRefs: [jira('SYN-1')], description: 'On paper' }),
    task('tsk_2', 'Build core', 'mil_2', 10, { status: 'in-progress' }), task('tsk_3', 'Build edge', 'mil_2', 5),
    task('tsk_4', 'Launch prep', 'mil_3', 4), task('tsk_5', 'Loose end', null, 3), task('tsk_6', 'Unsized', null, null),
  ],
  assignments: [{ id: 'asg_1', personId: 'per_a', role: 'Lead', allocationPercent: 50, version: 1 }, { id: 'asg_2', personId: 'per_b', role: null, allocationPercent: 100, version: 1 }, { id: 'asg_3', personId: 'per_a', role: null, allocationPercent: 10, version: 1 }],
  dependencies: [
    dependency('dep_1', 'Vendor API', 'mil_3', { ownerId: 'per_a', needBy: '2027-02-01', whenNote: 'before go-live' }),
    dependency('dep_2', 'Budget', null),
    dependency('dep_3', 'Sign-off', 'mil_1', { status: 'resolved', resolvedOn: '2026-11-19', ownerText: 'Board', type: 'project', target: { projectId: 'prj_x', milestoneId: 'mil_x' } }),
  ],
  people: new Map([['per_a', { name: 'Avery', kind: 'team' }], ['per_b', { name: 'Blake', kind: 'team' }]]),
} as unknown as SplitSource;
const incoming: Incoming[] = [
  { id: 'dep_o1', version: 7, title: 'Needs launch', projectId: 'prj_o', project: 'Other', target: { projectId: 'prj_a', milestoneId: 'mil_3' } },
  { id: 'dep_o2', version: 8, title: 'Needs build', projectId: 'prj_o', project: 'Other', target: { projectId: 'prj_a', milestoneId: 'mil_2' } },
];
const values = (more: Partial<SplitValues> = {}): SplitValues => ({ ...splitValues(source), startDate: '1/11/27', ...more });
const plan = (moved: string, more: Partial<SplitValues> = {}) => splitPlan(source, incoming, values({ moved, ...more }), dates, new Set(['gol_old']));
const lines = (ops: ReturnType<typeof plan>['operations']) => ops.map((op) => `${op.op} ${op.entity}`);

describe('the change set of a split', () => {
  it('OWN-D157-AC-01 [unit] the form opens with "<title> (part 2)", its key, no start date, nothing ticked and each person ticked once', () => {
    expect(splitValues(source)).toEqual({ title: 'Alpha (part 2)', key: 'alpha-part-2', keyTyped: '', startDate: '', moved: '', people: 'per_a,per_b' });
    expect(validateSplit(splitValues(source), dates, source)).toEqual({ startDate: 'Required', moved: 'Tick at least one milestone, deadline or task to move.' });
    expect(validateSplit(values({ moved: 'tsk_5' }), dates, source)).toEqual({});
    expect(validateSplit(values({ moved: 'tsk_5', title: ' ', key: 'A b' }), dates, source)).toMatchObject({ title: expect.any(String) as string, key: expect.any(String) as string });
    expect(validateSplit(values({ moved: 'gone_1' }), dates, source).moved).toBeDefined(); // an id the project no longer has moves nothing
  });

  it('OWN-D176-AC-07 [unit] an old record moves without the characters that nobody sees and the server refuses: every text of a milestone, a task, an allocation and a dependency; the title that is typed is sent as it was typed', () => {
    const odd = (value: unknown, key = ''): unknown => (typeof value === 'string' && ['name', 'title', 'doneWhen', 'dateNote', 'description', 'note', 'role', 'ownerText', 'whenNote'].includes(key) ? `${key === 'name' ? '\u202e' : ''}${value}\u0085`
      : Array.isArray(value) ? value.map((item) => odd(item)) : value !== null && typeof value === 'object' && !(value instanceof Map) ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, odd(item, name)])) : value);
    const old = { ...(odd(source) as SplitSource), people: source.people };
    const moved = { ...values({ moved: 'mil_1,mil_3,mil_d,tsk_5' }) };
    const dirty = splitPlan(old, incoming, moved, dates, new Set());
    expect(JSON.stringify(old)).toContain('\u0085');
    expect(dirty.operations).toEqual(splitPlan(source, incoming, moved, dates, new Set()).operations);
    expect(splitValues(old).title).toBe('Alpha (part 2)');
    // owner 2026-12-30: said in the preview, with the fields, for what moves only
    expect(dirty.cut).toMatch(/^Hidden characters that cannot be saved are left out of the title of the project, the name of milestone ".+ and \d+ more\. Every character you can see stays\.$/);
    expect(dirty.cut).not.toMatch(/[\u0085\u202e]/);
    const one = splitPlan({ ...source, tasks: source.tasks.map((task) => (['tsk_4', 'tsk_5'].includes(task.id) ? { ...task, name: `${task.name}\u0085` } : task)) }, incoming, values({ moved: 'tsk_5' }), dates, new Set());
    expect(one.cut).toBe(`Hidden characters that cannot be saved are left out of the name of task "${source.tasks.find((task) => task.id === 'tsk_5')?.name ?? ''}". Every character you can see stays.`);
    expect(splitPlan(source, incoming, moved, dates, new Set()).cut).toBeNull();
    expect(splitPlan(old, incoming, { ...moved, title: 'Typed\u0085' }, dates, new Set()).operations[0]).toMatchObject({ data: { title: 'Typed\u0085' } }); // judged by the server
  });

  it('OWN-D166-AC-13 [unit] the key that is proposed is the next one that no project has or had: the number at its end counts on, else one is added, within the 64 characters', () => {
    expect(freeKey('alpha-part-2', new Set())).toBe('alpha-part-2');
    expect(freeKey('alpha-part-2', new Set(['alpha-part-2', 'alpha-part-3']))).toBe('alpha-part-4');
    expect(freeKey('alpha', new Set(['alpha']))).toBe('alpha-2');
    expect(freeKey('', new Set(['']))).toBe('');
    const long = `${'a'.repeat(62)}-9`;
    const next = freeKey(long, new Set([long]));
    expect([next.length <= 64, next.endsWith('-10')]).toEqual([true, true]);
    expect(splitValues(source, new Set(['alpha-part-2']))).toMatchObject({ title: 'Alpha (part 2)', key: 'alpha-part-3' });
  });

  it('OWN-D157-AC-01 [unit] ticking a milestone ticks its tasks and unticking it unticks them; a ticked milestone always takes its tasks; a task alone goes without its milestone', () => {
    expect(tick(source, '', 'mil_2', true)).toBe('mil_2,tsk_2,tsk_3');
    expect(tick(source, 'mil_2,tsk_2,tsk_3,tsk_5', 'mil_2', false)).toBe('tsk_5');
    expect(tick(source, 'tsk_5', 'tsk_6', true)).toBe('tsk_5,tsk_6');
    expect(movedItems(source, 'mil_2').tasks.map((one) => one.id)).toEqual(['tsk_2', 'tsk_3']);
    const alone = movedItems(source, 'tsk_3,mil_d');
    expect([alone.milestones.map((m) => m.id), alone.tasks.map((one) => one.id), alone.loose.map((one) => one.id)]).toEqual([['mil_d'], ['tsk_3'], ['tsk_3']]);
  });

  it('OWN-D157-AC-01 [unit] the new project first, with a new key, the same group, goals that are not archived and tags, the typed start date and the status of the original; never the Epic or the size', () => {
    const made = plan('tsk_5').operations[0];
    expect(made).toEqual({ op: 'create', entity: 'projects', tempId: 'new', data: { title: 'Alpha (part 2)', key: 'alpha-part-2', type: 'work', lifecycle: 'active', startDate: '2027-01-11', groupId: 'grp_1', goalIds: ['gol_1'], tags: ['core'] } });
  });

  it('OWN-D157-AC-01 [unit] the moved records are created anew with new ids and deleted in the original: milestones in their order then deadlines, tasks tied to the new milestones, done items with their dates, Jira keys, the people once each', () => {
    const made = plan('mil_3,mil_1,tsk_5,mil_d');
    expect(lines(made.operations)).toEqual([
      'create projects', 'create milestones', 'create milestones', 'create milestones', 'create tasks', 'create tasks', 'create tasks', 'create assignments', 'create assignments',
      'create dependencies', 'create dependencies', 'update dependencies', 'delete dependencies', 'delete dependencies', 'delete tasks', 'delete tasks', 'delete tasks', 'delete milestones', 'delete milestones', 'delete milestones',
    ]);
    expect(made.operations.slice(1, 4)).toEqual([
      { op: 'create', entity: 'milestones', tempId: 'm1', data: { projectId: '@new', name: 'Design', date: '2026-11-20', dateNote: 'agreed', doneWhen: 'Signed off', status: 'done', externalRefs: [jira('SYN-10')] } },
      { op: 'create', entity: 'milestones', tempId: 'm2', data: { projectId: '@new', name: 'Launch' } },
      { op: 'create', entity: 'milestones', tempId: 'm3', data: { projectId: '@new', name: 'Audit', kind: 'deadline', deadlineType: 'hard', date: '2027-03-31' } },
    ]);
    expect(made.operations.slice(4, 7)).toEqual([
      { op: 'create', entity: 'tasks', data: { projectId: '@new', name: 'Sketch', effortDays: 2, description: 'On paper', milestoneId: '@m1', status: 'done', actualFinish: '2026-11-18', externalRefs: [jira('SYN-1')] } },
      { op: 'create', entity: 'tasks', data: { projectId: '@new', name: 'Launch prep', effortDays: 4, milestoneId: '@m2' } },
      { op: 'create', entity: 'tasks', data: { projectId: '@new', name: 'Loose end', effortDays: 3 } },
    ]);
    expect(made.operations.slice(7, 9)).toEqual([
      { op: 'create', entity: 'assignments', data: { projectId: '@new', personId: 'per_a', allocationPercent: 50, role: 'Lead' } },
      { op: 'create', entity: 'assignments', data: { projectId: '@new', personId: 'per_b', allocationPercent: 100 } },
    ]);
    expect(made.operations.slice(-6)).toEqual([
      { op: 'delete', entity: 'tasks', id: 'tsk_1', expectedVersion: 3 }, { op: 'delete', entity: 'tasks', id: 'tsk_4', expectedVersion: 3 }, { op: 'delete', entity: 'tasks', id: 'tsk_5', expectedVersion: 3 },
      { op: 'delete', entity: 'milestones', id: 'mil_1', expectedVersion: 2 }, { op: 'delete', entity: 'milestones', id: 'mil_3', expectedVersion: 2 }, { op: 'delete', entity: 'milestones', id: 'mil_d', expectedVersion: 2 },
    ]);
    expect(made.subjects.length).toBe(made.operations.length);
  });

  it('OWN-D157-AC-01 [unit] a task that goes without its milestone leads to none; an unticked person is not put on the new project', () => {
    const made = plan('tsk_3', { people: 'per_b' });
    expect(made.operations).toEqual([
      expect.objectContaining({ op: 'create', entity: 'projects' }),
      { op: 'create', entity: 'tasks', data: { projectId: '@new', name: 'Build edge', effortDays: 5 } },
      { op: 'create', entity: 'assignments', data: { projectId: '@new', personId: 'per_b', allocationPercent: 100 } },
      { op: 'delete', entity: 'tasks', id: 'tsk_3', expectedVersion: 3 },
    ]);
    expect(made.loose.map((one) => one.name)).toEqual(['Build edge']);
  });

  it('OWN-D157-AC-01 [unit] dependencies: one tied to a moved milestone goes with it (with its target, owner, dates and status); another project\'s dependency on a moved milestone is pointed at the new record; one on a milestone that stays, and one tied to no milestone, are left alone', () => {
    const made = plan('mil_3,mil_1');
    const deps = made.operations.filter((op) => op.entity === 'dependencies');
    expect(deps).toEqual([
      { op: 'create', entity: 'dependencies', data: { projectId: '@new', milestoneId: '@m2', type: 'decision', title: 'Vendor API', ownerId: 'per_a', needBy: '2027-02-01', whenNote: 'before go-live' } },
      { op: 'create', entity: 'dependencies', data: { projectId: '@new', milestoneId: '@m1', type: 'project', title: 'Sign-off', target: { projectId: 'prj_x', milestoneId: 'mil_x' }, ownerText: 'Board', status: 'resolved', resolvedOn: '2026-11-19' } },
      { op: 'update', entity: 'dependencies', id: 'dep_o1', expectedVersion: 7, data: { target: { projectId: '@new', milestoneId: '@m2' } } },
      { op: 'delete', entity: 'dependencies', id: 'dep_1', expectedVersion: 4 },
      { op: 'delete', entity: 'dependencies', id: 'dep_3', expectedVersion: 4 },
    ]);
    expect(made.repointed.map((one) => one.title)).toEqual(['Needs launch']);
    expect(plan('tsk_5').operations.filter((op) => op.entity === 'dependencies')).toEqual([]);
    // every delete of a milestone comes after what referred to it
    const at = (entity: string, op: string) => made.operations.findIndex((one) => one.entity === entity && one.op === op);
    expect(at('milestones', 'delete')).toBeGreaterThan(Math.max(at('dependencies', 'update'), made.operations.findLastIndex((one) => one.entity === 'tasks' && one.op === 'delete'), made.operations.findLastIndex((one) => one.entity === 'dependencies' && one.op === 'delete')));
  });

  it('OWN-D166-AC-01 [unit] a dependency whose target the server hides (an archived project, or one the reader may not see) is never written back: the split is blocked at its milestone, with what to do, and there is nothing to send', () => {
    const hidden = (target: unknown, title: string, type = 'project') => ({ ...source, dependencies: [...source.dependencies, dependency('dep_h', title, 'mil_3', { type, target })] }) as unknown as SplitSource;
    const split = (from: SplitSource, moved: string) => splitPlan(from, incoming, values({ moved }), dates, new Set());
    const archived = split(hidden({ archived: true }, 'Archived project'), 'mil_3');
    expect(archived.operations).toEqual([]);
    expect(Object.fromEntries(blockedItems(archived))).toEqual({ mil_3: ['Its dependency "Archived project" waits on an archived project. What it waits on is hidden, so it cannot be moved without losing it. Unarchive that project first (an owner can, in Settings, under Projects), or untick this milestone.'] });
    // a dependency of another type keeps its title, and its target is hidden all the same
    const vendor = split(hidden({ archived: true }, 'Vendor sign-off', 'vendor'), 'mil_3');
    expect([vendor.operations, blockedItems(vendor).get('mil_3')?.[0]]).toEqual([[], expect.stringContaining('Its dependency "Vendor sign-off" waits on an archived project.')]);
    const restricted = split(hidden({ restricted: true }, 'Restricted project'), 'mil_3');
    expect([restricted.operations, blockedItems(restricted).get('mil_3')]).toEqual([[], ['Its dependency "Restricted project" waits on a project you may not see. What it waits on is hidden, so it cannot be moved without losing it. Untick this milestone.']]);
    // the milestone stays, or the target can be seen: nothing is in the way
    const stays = split(hidden({ archived: true }, 'Archived project'), 'tsk_5');
    expect([stays.operations.length > 0, blockedItems(stays).size]).toEqual([true, 0]);
    expect([split(source, 'mil_1').operations.length > 0, blockedItems(split(source, 'mil_1')).size]).toEqual([true, 0]);
  });

  it('OWN-D172-AC-05 [unit] a dependency resolved on a day after today, stored before the rule against it, is said at its milestone with what to correct, and there is nothing to send; its date is never left out', () => {
    const late = (resolvedOn: string, more: Record<string, unknown> = {}) => ({ ...source, dependencies: [...source.dependencies, dependency('dep_l', 'Budget agreed', 'mil_3', { status: 'resolved', resolvedOn, ...more })] }) as unknown as SplitSource;
    const split = (from: SplitSource, moved: string) => splitPlan(from, incoming, values({ moved }), dates, new Set());
    const words = 'Its dependency "Budget agreed" is resolved on 12/5/26, a day after today. The server takes no such day on the new record that a split makes. Correct the resolved date first (Edit, under Dependencies on this page), or untick this milestone.';
    const made = split(late('2026-12-05'), 'mil_3');
    expect([made.operations, blockedItems(made).get('mil_3')]).toEqual([[], [words]]);
    // hidden as well: both are said
    const both = blockedItems(split(late('2026-12-05', { type: 'vendor', target: { archived: true } }), 'mil_3')).get('mil_3');
    expect(both).toEqual([expect.stringContaining('waits on an archived project'), words]);
    // today is no day after today, and a milestone that stays keeps its dependency
    for (const free of [split(late('2026-12-04'), 'mil_3'), split(late('2026-12-05'), 'tsk_5')]) expect([free.operations.length > 0, blockedItems(free).size]).toEqual([true, 0]);
  });

  it('OWN-D157-AC-01 [unit] a change set takes 500 operations: a split that needs more is refused with its count', () => {
    const many = { ...source, milestones: [], dependencies: [], tasks: Array.from({ length: 250 }, (_, n) => task(`tsk_${n}`, `Task ${n}`, null, 1)) } as unknown as SplitSource;
    const all = many.tasks.map((one) => one.id).join(',');
    const over = splitPlan(many, [], { ...splitValues(many), startDate: '1/11/27', moved: all }, dates, new Set());
    expect(over.operations.length).toBe(503); // the project, 250 tasks, two people, 250 deletes
    expect(tooMany(over.operations)).toBe('This split needs 503 changes at once; one change holds at most 500, so nothing is split. Untick items until it fits: what stays can be split off again afterwards.');
    const fits = splitPlan(many, [], { ...splitValues(many), startDate: '1/11/27', moved: many.tasks.slice(0, 248).map((one) => one.id).join(',') }, dates, new Set());
    expect([fits.operations.length, tooMany(fits.operations)]).toEqual([499, null]);
  });
});

describe('the words of the Split dialog', () => {
  it('OWN-D157-AC-02 [unit] what moves: the items, a task without its milestone, the people who also stay, the dependencies by name, and what the original keeps', () => {
    const made = plan('mil_3,mil_1,tsk_3,mil_d');
    expect(moveLines(source, made).map((line) => line.text)).toEqual([
      'Moves: 2 milestones, 1 deadline, 3 tasks. They become new records in the new project, numbered from 1; their names, days, dates, status and Jira keys stay, and what is done stays done (2).',
      '1 task moves without its milestone, which stays: "Build edge". In the new project it leads to no milestone.',
      'People on the new project too: Avery (50%), Blake (100%). They stay on "Alpha" with the allocation they have there.',
      'Dependencies that go with their milestone: "Vendor API" (for 3. Launch), "Sign-off" (for 1. Design).',
      'Dependency of other projects pointed at the new project: "Needs launch" of Other (waits on 3. Launch).',
      'Not given to the new project: 1 archived goal, which stays with the original.',
      '"Alpha" keeps its key, title, Epic, summary, Plan brief, waits, attachments and history, and everything that is not ticked.',
    ]);
    expect(moveLines(source, plan('tsk_5', { people: '' })).map((line) => line.key)).toEqual(['items', 'people', 'goals', 'kept']);
    const live = splitPlan(source, incoming, values({ moved: 'tsk_5' }), dates, new Set());
    expect(moveLines(source, live).map((line) => line.key)).toEqual(['items', 'people', 'kept']); // no goal is archived: nothing is said
    expect(moveLines(source, plan('tsk_5', { people: '' }))[1]?.text).toBe('No one is put on the new project.');
  });

  it('OWN-D157-AC-02 [unit] the Scope of each afterwards: the sum of the task days on both sides, none left, none yet, and an entered size that stays with the original', () => {
    expect(scopeLines(source, plan('mil_3,tsk_5'), units, 'Alpha (part 2)')).toEqual({
      original: '"Alpha": Scope 17 d, the days of its 4 tasks that stay (now 24 d).', made: '"Alpha (part 2)": Scope 7 d, the days of its 2 tasks.',
    });
    expect(scopeLines(source, plan('tsk_6'), units, 'Part').made).toBe('"Part" has no Scope yet: no task that moves has days. Enter a size or task days on its page.');
    expect(scopeLines(source, plan('mil_d'), units, 'Part').made).toBe('"Part" has no Scope yet: no task moves. Enter a size or task days on its page.');
    expect(scopeLines(source, plan('mil_1,mil_2,mil_3,tsk_5'), units, 'Part').original).toBe('"Alpha" has no Scope left: none of the 1 task that stays has days (now 24 d). It has no End date until it has a Scope.');
    const entered = { ...source, project: { ...source.project, sizeDays: 30 }, tasks: [task('tsk_9', 'Later', null, null)] } as unknown as SplitSource;
    const sized = splitPlan(entered, [], { ...splitValues(entered), startDate: '1/11/27', moved: 'tsk_9' }, dates, new Set());
    expect(scopeLines(entered, sized, units, 'Part').original).toBe('"Alpha" keeps its entered Scope of 30 d: no task has days, so nothing is taken off it.');
    const bare = { ...entered, project: { ...source.project, sizeDays: null } } as unknown as SplitSource;
    expect(scopeLines(bare, sized, units, 'Part').original).toBe('"Alpha" has no Scope, as now.');
  });

  type Note = { code: string; projectId: string };
  type Finish = { projectId: string; projectKey: string; before: string | null; after: string | null; hadSchedule?: boolean; hasSchedule?: boolean };
  /** The dry run's answer: the End dates that change and the notes that come and go. A note that stays is in neither list, as the server sends it. */
  const dryRun = (finishChanges: Finish[], added: Note[] = [], removed: Note[] = []) => ({ idMap: { new: 'prj_n' }, warnings: [], impact: { finishChanges, scheduleNotes: { added, removed }, load: { changedCells: [] } } }) as unknown as Parameters<typeof resultLines>[0];
  const scheduled = { state: 'scheduled' as const, missing: [], finish: '2027-01-29' };
  const note = (projectId: string, code: string): Note => ({ projectId, code });

  it('OWN-D166-AC-05 [unit] whether a project has an End date is what the server says, never worked out here: people who are inactive or at 0% capacity give none, and finished tasks give one with no people at all', () => {
    const made = plan('mil_3,tsk_5');
    const text = (preview: ReturnType<typeof dryRun>, schedule: Parameters<typeof resultLines>[4], of = made) => resultLines(preview, source, of, 'Part', schedule).slice(0, 2).map((line) => line.text);
    // Avery and Blake have an allocation, and the server says that nobody works: the finish it sends is a stand-in
    const stood = [{ projectId: 'prj_a', projectKey: 'alpha', before: '2026-12-04', after: '2026-12-07' }, { projectId: 'prj_n', projectKey: 'part', before: null, after: '2027-01-11' }];
    expect(text(dryRun(stood, [note('prj_n', 'finish.no_allocation')]), { state: 'unscheduled', missing: ['allocation'], finish: '2026-12-04' })).toEqual([
      '"Alpha" has no End date, as now.',
      '"Part" has no End date yet: that is worked out once it has a Scope and people with an allocation. The people ticked do no work on it now: they are inactive, a stakeholder or without capacity.',
    ]);
    // only what is done moves, and no one is ticked: the End date is the day it finished
    const done = plan('mil_1', { people: '' });
    expect(text(dryRun([{ projectId: 'prj_n', projectKey: 'part', before: null, after: '2027-01-11' }]), scheduled, done)[1]).toBe('"Part": End date 1/11/27, calculated from its start date and its tasks.');
    // the original keeps only finished work: it still has an End date
    expect(text(dryRun([{ projectId: 'prj_a', projectKey: 'alpha', before: '2027-01-29', after: '2026-11-18' }]), scheduled)[0]).toBe('"Alpha": End date 1/29/27 → 11/18/26.');
  });

  it('OWN-D166-AC-05 [unit] the original loses, gains or keeps its End date by the notes of the dry run on top of what the server says of it now; past the planning horizon there is none, in words', () => {
    const made = plan('mil_3,tsk_5');
    const original = (preview: ReturnType<typeof dryRun>, schedule: Parameters<typeof resultLines>[4]) => resultLines(preview, source, made, 'Part', schedule)[0]?.text;
    const move = [{ projectId: 'prj_a', projectKey: 'alpha', before: '2027-01-29', after: '2026-12-04' }];
    expect(original(dryRun(move, [note('prj_a', 'finish.no_size')]), scheduled)).toBe('"Alpha": End date 1/29/27 → none. It has no Scope left.');
    expect(original(dryRun(move, [note('prj_a', 'finish.no_allocation')]), scheduled)).toBe('"Alpha": End date 1/29/27 → none. No one with an allocation works on it.');
    const without = { state: 'unscheduled' as const, missing: ['allocation' as const], finish: '2026-12-04' };
    expect(original(dryRun([{ projectId: 'prj_a', projectKey: 'alpha', before: '2026-12-04', after: '2026-11-18' }], [], [note('prj_a', 'finish.no_allocation')]), without)).toBe('"Alpha": End date none → 11/18/26.');
    expect(original(dryRun([], [], [note('prj_a', 'finish.no_allocation')]), without)).toBe('"Alpha": End date none → 12/4/26.'); // the day is the one that stood in for it
    expect(original(dryRun([], [note('prj_x', 'finish.no_size')]), scheduled)).toBe('"Alpha": its End date does not move.'); // a note of another project
    const beyond = { state: 'beyond-horizon' as const, missing: [], finish: null };
    expect(original(dryRun([]), beyond)).toBe('"Alpha": its End date stays beyond the planning horizon.');
    expect(original(dryRun([{ projectId: 'prj_a', projectKey: 'alpha', before: null, after: '2031-01-15' }], [], [note('prj_a', 'finish.beyond_horizon')]), beyond)).toBe('"Alpha": End date beyond the planning horizon → 1/15/31.');
    expect(resultLines(dryRun([], [note('prj_n', 'finish.beyond_horizon')]), source, made, 'Part', scheduled)[1]?.text).toBe('"Part": its End date is beyond the planning horizon: at this rate its work does not end within five years.');
  });

  it('OWN-D169 [unit] another project is said with its End dates only: a day that stands in for one is not, before or after', () => {
    const said = resultLines(dryRun([{ projectId: 'prj_p', projectKey: 'pay', before: '2026-12-04', after: '2026-12-07', hadSchedule: false, hasSchedule: false }, { projectId: 'prj_q', projectKey: 'quay', before: '2027-01-15', after: '2026-12-07', hadSchedule: true, hasSchedule: false }, { projectId: 'prj_r', projectKey: 'rail', before: '2027-03-01', after: '2027-03-08', hadSchedule: true, hasSchedule: true }]), source, plan('mil_3,tsk_5'), 'Part', scheduled).filter((line) => line.key.startsWith('other-')).map((line) => line.text);
    expect(said).toEqual(['quay would have no End date any more (1/15/27 now).', 'rail End date 3/1/27 → 3/8/27.']);
  });

  it('OWN-D163 [unit] the work of a project that ends later while its End date stays is said, by its key, as in every other preview; not for the original when its own line already says that it has no End date left', () => {
    const made = plan('mil_3,tsk_5');
    const change = (projectId: string, projectKey: string, after: string | null) => ({ projectId, projectKey, before: '2027-01-15', after, endDate: '2027-02-26', workingDaysLeft: after === null ? null : 4 });
    const said = (workEndChanges: object[], added: Note[] = []) => {
      const preview = dryRun([], added);
      return resultLines({ ...preview, impact: { ...preview.impact, workEndChanges } } as typeof preview, source, made, 'Part', scheduled).filter((line) => line.key.startsWith('workend')).map((line) => line.text);
    };
    expect(said([change('prj_a', 'alpha', '2027-02-22'), change('prj_o', 'other', null)])).toEqual([
      'alpha: the work ends 1/15/27 → 2/22/27, with 4 working days left before the End date moves.',
      'other: the work no longer has an end (1/15/27 before): it has no start date, no Scope or nobody who can work on it.',
    ]);
    expect(said([change('prj_a', 'alpha', null)], [note('prj_a', 'finish.no_size')])).toEqual([]);
    expect(said([])).toEqual([]);
  });

  it('OWN-D157-AC-02 [unit] the dry run: both End dates, other projects, the load and the warnings; a project that cannot be scheduled is never given the stand-in date', () => {
    const made = plan('mil_3,tsk_5');
    const preview = (changes: { projectId: string; projectKey: string; before: string | null; after: string | null }[], notes: Note[] = []) => ({
      idMap: { new: 'prj_n' }, warnings: [{ code: 'x', severity: 'warning' as const, message: 'A note.', path: '/x' }, { code: 'x', severity: 'warning' as const, message: 'A note.', path: '/y' }],
      impact: { finishChanges: changes, scheduleNotes: { added: notes, removed: [] }, load: { changedCells: [] } },
    }) as unknown as Parameters<typeof resultLines>[0];
    const said = resultLines(preview([{ projectId: 'prj_a', projectKey: 'alpha', before: '2027-01-29', after: '2027-01-15' }, { projectId: 'prj_n', projectKey: 'alpha-part-2', before: null, after: '2027-02-05' }, { projectId: 'prj_o', projectKey: 'other', before: '2027-03-01', after: '2027-03-08' }]), source, made, 'Alpha (part 2)', scheduled);
    expect(said.map((line) => line.text)).toEqual([
      '"Alpha": End date 1/29/27 → 1/15/27.', '"Alpha (part 2)": End date 2/5/27, calculated from its start date, its tasks and its people.', 'other End date 3/1/27 → 3/8/27.', 'Load: no one’s load changes.', 'A note.',
    ]);
    expect(resultLines(preview([]), source, made, 'Part', scheduled)[0]?.text).toBe('"Alpha": its End date does not move.');
    // no one on the new project: the server's date for it is a stand-in and is not shown
    const alone = plan('mil_3,tsk_5', { people: '' });
    expect(resultLines(preview([{ projectId: 'prj_n', projectKey: 'p', before: null, after: '2027-01-11' }], [note('prj_n', 'finish.no_allocation')]), source, alone, 'Part', scheduled)[1]?.text).toBe('"Part" has no End date yet: that is worked out once it has a Scope and people with an allocation.');
    // every task with days moves: the original has no Scope left
    const emptied = plan('mil_1,mil_2,mil_3,tsk_5');
    expect(resultLines(preview([{ projectId: 'prj_a', projectKey: 'alpha', before: '2027-01-29', after: '2026-11-02' }], [note('prj_a', 'finish.no_size')]), source, emptied, 'Part', scheduled)[0]?.text).toBe('"Alpha": End date 1/29/27 → none. It has no Scope left.');
    expect(resultLines({ ...preview([]), impact: null }, source, made, 'Part', scheduled)).toEqual([]);
  });

  it('OWN-D157-AC-02 [unit] a refusal of the server is said at what it names: the key at the key, an item at the item, a dependency at the dependency, the rest as one line', () => {
    const made = plan('mil_3');
    const at = (subject: string) => made.subjects.findIndex((one) => (one.kind === 'project' ? 'project' : `${one.kind}:${one.id}`) === subject);
    const refusal = splitRefusal([
      { code: 'project.key_duplicate', message: 'x', path: '/operations/0/data/key' },
      { code: 'milestone.delete_referenced', message: 'Milestone is still referenced.', path: `/operations/${made.subjects.length - 1}` },
      { code: 'task.name_required', message: 'A task needs a name.', path: `/operations/${at('item:tsk_4')}/data/name` },
      { code: 'reference_unresolved', message: 'The owner is not a known person.', path: `/operations/${at('dependency:dep_1')}/data/ownerId` },
      { code: 'version_conflict', message: 'It changed.', path: `/operations/${at('incoming:dep_o1')}` },
      { code: 'other', message: 'Something else.', path: '/reason' },
    ], '', made);
    expect(refusal?.failure.fields).toEqual({ key: 'This key is already used by another project, or was. Choose another key.' });
    expect(refusal?.failure.message).toBe('Something else. See the items marked in the lists; untick them, or put right what the server names.');
    expect(Object.fromEntries(refusal?.pinned ?? [])).toEqual({ 'item:mil_3': ['Milestone is still referenced.'], 'item:tsk_4': ['A task needs a name.'], 'dependency:dep_1': ['The owner is not a known person.'], 'incoming:dep_o1': ['It changed.'] });
    expect(splitRefusal([], '', made)).toBeNull();
    expect(splitRefusal(undefined, 'The request was refused.', made)?.failure.message).toBe('The request was refused.');
  });

  it('OWN-D166-AC-03 [unit] a milestone that something the app does not list waits on is refused in words: an archived project, one in Trash, or a dependency added just now, and what to do', () => {
    const made = plan('mil_3');
    const refused = (params: Record<string, number>) => splitRefusal([{ code: 'milestone.delete_referenced', message: 'Milestone is still referenced.', path: `/operations/${made.subjects.length - 1}`, params }], '', made)?.pinned.get('item:mil_3');
    expect(refused({ taskCount: 0, dependencyCount: 1 })).toEqual(['1 dependency that is not listed here waits on this milestone. It belongs to a project that is archived or in Trash, or it was added just now. Press Read again; if this stays, an owner brings that project back in Settings, or untick this milestone.']);
    expect(refused({ taskCount: 0, dependencyCount: 2 })?.[0]).toContain('2 dependencies that are not listed here wait on this milestone. They belong to projects that are archived or in Trash, or they were added just now.');
    expect(refused({ taskCount: 1, dependencyCount: 0 })).toEqual(['Milestone is still referenced.']);
  });

  it('OWN-D157-AC-02 [unit] the toast', () => {
    expect(splitSaid(plan('mil_3,mil_d,tsk_5'), ' Alpha (part 2) ')).toBe('Split: 1 milestone, 1 deadline and 2 tasks moved to "Alpha (part 2)".');
    expect(splitSaid(plan('tsk_5'), 'Part')).toBe('Split: 1 task moved to "Part".');
  });
});
