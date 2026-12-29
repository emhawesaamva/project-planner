// OWN-D162: the guide's rules 40 (split a project) and 44 (hand over) are followed by a client, with the connector's own tools and nothing else: the reads the
// rule names, preview_changes, apply_changes, undo_change. Before, only their words were tested. Synthetic data only; today is 2026-12-04.
import { afterAll, describe, expect, it } from 'vitest';
import { startHarness } from '../p12/harness.ts';
import type { Harness } from '../p12/harness.ts';
import { dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const reason = 'Owner asked for this on 2026-12-04';
const EVERY_LIFECYCLE = 'proposed,active,paused,complete,deferred,cancelled';

/** A connected client: `ok` returns the answer, `refused` the problem. */
async function connect(h: Harness) {
  const client = await h.connect();
  const call = async (name: string, args: Json): Promise<{ err: boolean; body: Json }> => {
    const result = await client.callTool({ name, arguments: args });
    return { err: result.isError === true, body: result.structuredContent as Json };
  };
  return {
    ok: async (name: string, args: Json): Promise<Json> => {
      const { err, body } = await call(name, args);
      expect(err, `${name}: ${JSON.stringify(body).slice(0, 900)}`).toBe(false);
      return body;
    },
    refused: async (name: string, args: Json): Promise<Json> => {
      const { err, body } = await call(name, args);
      expect(err, `${name} was not refused`).toBe(true);
      return body;
    },
  };
}
type Agent = Awaited<ReturnType<typeof connect>>;

const readProject = async (agent: Agent, key: string): Promise<Json> => (await agent.ok('get_project', { projectRef: key, expand: 'milestones,tasks,assignments,dependencies,calc' })).data as Json;
/** What the server sets; the rest of a record is what the client writes in a full copy. */
const SERVER_SET = new Set(['id', 'version', 'projectId', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'deletedAt', 'sortOrder', 'number']);
const copyOf = (row: Json): Json => Object.fromEntries(Object.entries(row).filter(([key, value]) => !SERVER_SET.has(key) && value !== null));
const drop = (entity: string) => (row: Json): Json => ({ op: 'delete', entity, id: row.id, expectedVersion: row.version });
const byName = (rows: Json[], name: string): Json => {
  const found = rows.find((row) => row.name === name || row.title === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};
/** Every record of the plan that the rules may touch, whole, but for the stamps a write and its undo move. */
async function stored(h: Harness): Promise<Json> {
  const out: Json = {};
  for (const name of ['projects', 'milestones', 'tasks', 'assignments', 'dependencies']) {
    out[name] = (await h.db.collection(name).find(name === 'projects' ? { deletedAt: null } : {}).sort({ _id: 1 }).toArray()).map((doc) => Object.fromEntries(Object.entries(doc).filter(([key]) => !['version', 'updatedAt', 'updatedBy'].includes(key))));
  }
  return out;
}

describe('rule 40: a client splits a project', () => {
  async function plan(agent: Agent): Promise<void> {
    await agent.ok('apply_changes', { reason, operations: [
      { op: 'create', entity: 'people', tempId: 'one', data: { name: 'Rule One', kind: 'team' } },
      { op: 'create', entity: 'people', tempId: 'two', data: { name: 'Rule Two', kind: 'team' } },
      { op: 'create', entity: 'projects', tempId: 'a', data: { key: 'rule-alpha', title: 'Rule Alpha', type: 'work', lifecycle: 'active', startDate: '2026-11-02' } },
      { op: 'create', entity: 'milestones', tempId: 'pilot', data: { projectId: '@a', name: 'Pilot', status: 'done', date: '2026-11-20', dateNote: 'Moved once', doneWhen: 'The pilot ran.', externalRefs: [{ system: 'jira', key: 'RUL-1', url: null, note: null }] } },
      { op: 'create', entity: 'milestones', tempId: 'live', data: { projectId: '@a', name: 'Go live', date: '2027-03-01' } },
      { op: 'create', entity: 'milestones', tempId: 'stays', data: { projectId: '@a', name: 'Handbook' } },
      { op: 'create', entity: 'tasks', data: { projectId: '@a', name: 'Run the pilot', milestoneId: '@pilot', effortDays: 5, status: 'done', actualFinish: '2026-11-19', externalRefs: [{ system: 'jira', key: 'RUL-2', url: null, note: null }] } },
      { op: 'create', entity: 'tasks', data: { projectId: '@a', name: 'Switch over', description: 'At night.', milestoneId: '@live', effortDays: 8, status: 'in-progress' } },
      { op: 'create', entity: 'tasks', data: { projectId: '@a', name: 'Write the handbook', milestoneId: '@stays', effortDays: 10 } },
      { op: 'create', entity: 'assignments', data: { projectId: '@a', personId: '@one', allocationPercent: 60, role: 'Lead' } },
      { op: 'create', entity: 'assignments', data: { projectId: '@a', personId: '@two', allocationPercent: 40 } },
      { op: 'create', entity: 'dependencies', data: { projectId: '@a', milestoneId: '@live', type: 'decision', title: 'Sign-off', ownerId: '@one', needBy: '2027-02-15' } },
      { op: 'create', entity: 'dependencies', data: { projectId: '@a', type: 'vendor', title: 'Paper stock', ownerText: 'Print shop' } },
      { op: 'create', entity: 'projects', tempId: 'b', data: { key: 'rule-beta', title: 'Rule Beta', type: 'work', lifecycle: 'active', startDate: '2026-12-07', sizeDays: 5 } },
      { op: 'create', entity: 'dependencies', data: { projectId: '@b', type: 'project', title: 'Beta waits for go-live', target: { projectId: '@a', milestoneId: '@live' } } },
      { op: 'create', entity: 'projects', tempId: 'c', data: { key: 'rule-gamma', title: 'Rule Gamma', type: 'work', lifecycle: 'active', startDate: '2026-11-02', sizeDays: 5 } },
      { op: 'create', entity: 'dependencies', data: { projectId: '@c', type: 'project', title: 'Gamma needed the pilot', status: 'resolved', resolvedOn: '2026-11-21', target: { projectId: '@a', milestoneId: '@pilot' } } },
    ] });
    // a closed project whose dependency was met by the milestone that goes: the case the tracker does not show
    const gamma = await readProject(agent, 'rule-gamma');
    await agent.ok('update_project', { projectRef: 'rule-gamma', expectedVersion: gamma.version, lifecycle: 'complete', closure: { date: '2026-11-30' }, reason });
  }

  /** The operations as rule 40 says them, from the reads it names. */
  async function split(agent: Agent, key: string, title: string, names: readonly string[]): Promise<{ operations: Json[]; source: Json; incoming: Json[] }> {
    const source = await readProject(agent, key);
    const milestones = (source.milestones as Json[]).filter((m) => names.includes(m.name as string));
    const temp = new Map(milestones.map((m, at) => [m.id as string, `m${at + 1}`]));
    const goes = (row: Json): boolean => temp.has(row.milestoneId as string);
    const tasks = (source.tasks as Json[]).filter(goes);
    const own = (source.dependencies as Json[]).filter(goes);
    const listed = (await agent.ok('list_projects', { lifecycle: EVERY_LIFECYCLE, expand: 'dependencies', limit: 50 }));
    expect(listed.page.hasMore).toBe(false);
    const incoming = (listed.data as Json[]).filter((p) => p.id !== source.id).flatMap((p) => (p.dependencies ?? []) as Json[]).filter((d) => temp.has(d.target?.milestoneId as string));
    const inNew = (row: Json): Json => ({ projectId: '@new', ...copyOf(row), ...(row.milestoneId ? { milestoneId: `@${temp.get(row.milestoneId as string) ?? ''}` } : {}) });
    const operations: Json[] = [
      { op: 'create', entity: 'projects', tempId: 'new', data: { key: `${key}-2`, title, type: 'work', lifecycle: source.lifecycle, startDate: '2027-01-04' } },
      ...milestones.map((m) => ({ op: 'create', entity: 'milestones', tempId: temp.get(m.id as string), data: { ...copyOf(m), projectId: '@new' } })),
      ...tasks.map((task) => ({ op: 'create', entity: 'tasks', data: inNew(task) })),
      ...(source.assignments as Json[]).map((row) => ({ op: 'create', entity: 'assignments', data: inNew(row) })),
      ...own.map((d) => ({ op: 'create', entity: 'dependencies', data: inNew(d) })),
      ...incoming.map((d) => ({ op: 'update', entity: 'dependencies', id: d.id, expectedVersion: d.version, data: { target: { projectId: '@new', milestoneId: `@${temp.get(d.target.milestoneId as string) ?? ''}` } } })),
      ...milestones.map(drop('milestones')), ...tasks.map(drop('tasks')), ...own.map(drop('dependencies')),
    ];
    return { operations, source, incoming };
  }

  it('OWN-D162-AC-08 [mcp] following rule 40 splits a project in one change set: full copies, a done milestone still done on its day, the dependencies of an open and of a closed project pointed at the copies, the dry run saying both End dates; one undo takes it all back', async () => {
    const h = await startHarness('d162split');
    try {
      const agent = await connect(h);
      await plan(agent);
      const before = await stored(h);
      const { operations, source, incoming } = await split(agent, 'rule-alpha', 'Rule Alpha (part 2)', ['Pilot', 'Go live']);
      expect(incoming.map((d) => d.title).sort()).toEqual(['Beta waits for go-live', 'Gamma needed the pilot']);

      // without the dependency of the closed project, which get_dependency_tracker does not list, the split is refused
      const tracked = JSON.stringify((await agent.ok('get_dependency_tracker', {})).data);
      expect([tracked.includes('Beta waits for go-live'), tracked.includes('Gamma needed the pilot')]).toEqual([true, false]);
      const pilotUser = byName(incoming, 'Gamma needed the pilot').id;
      const short = (await agent.ok('preview_changes', { operations: operations.filter((op) => op.id !== pilotUser) })).data as Json;
      expect([short.valid, (short.errors as Json[]).map((error) => error.code)]).toEqual([false, ['milestone.delete_referenced']]);

      const dry = (await agent.ok('preview_changes', { operations, reason })).data as Json;
      expect(dry.errors).toEqual([]);
      expect(dry.valid).toBe(true);
      expect(await stored(h)).toEqual(before); // nothing is written by the dry run
      const finishes = dry.impact.finishChanges as Json[];
      expect(finishes.find((change) => change.projectId === source.id), JSON.stringify(finishes)).toMatchObject({ before: '2027-03-01' });

      const args = { operations, reason, previewHash: dry.previewHash };
      expect((await agent.refused('apply_changes', args)).errors[0].message).toBe('A delete needs allowDeletes true.');
      const done = await agent.ok('apply_changes', { ...args, allowDeletes: true });
      expect(done.tool.applied).toBe(true);

      const made = await readProject(agent, 'rule-alpha-2');
      const left = await readProject(agent, 'rule-alpha');
      const same = (rows: Json[]): Json[] => rows.map((row) => ({ ...copyOf(row), milestoneId: undefined }));
      const moved = (rows: Json[]): Json[] => rows.filter((row) => ['Pilot', 'Go live', 'Run the pilot', 'Switch over', 'Sign-off'].includes((row.name ?? row.title) as string));
      for (const kind of ['milestones', 'tasks', 'dependencies']) expect(same(made[kind] as Json[]), kind).toEqual(same(moved(source[kind] as Json[])));
      expect(same(made.assignments as Json[])).toEqual(same(source.assignments as Json[]));
      expect(byName(made.milestones as Json[], 'Pilot')).toMatchObject({ status: 'done', date: '2026-11-20', number: 1, externalRefs: [{ system: 'jira', key: 'RUL-1' }] });
      expect(byName(made.tasks as Json[], 'Run the pilot')).toMatchObject({ milestoneId: byName(made.milestones as Json[], 'Pilot').id, status: 'done', actualFinish: '2026-11-19' });
      expect(byName(made.dependencies as Json[], 'Sign-off').milestoneId).toBe(byName(made.milestones as Json[], 'Go live').id);
      expect([left.milestones, left.tasks, left.dependencies].map((rows) => (rows as Json[]).map((row) => row.name ?? row.title))).toEqual([['Handbook'], ['Write the handbook'], ['Paper stock']]);
      expect(left.assignments).toHaveLength(2);
      // what the dry run said is what the two projects now read
      const said = new Map(finishes.map((change) => [change.projectId as string, change.after as string]));
      expect(said.get(source.id as string)).toBe(left.calc.schedule.finish);
      expect(finishes.some((change) => change.after === made.calc.schedule.finish)).toBe(true);
      for (const [key, title, milestone] of [['rule-beta', 'Beta waits for go-live', 'Go live'], ['rule-gamma', 'Gamma needed the pilot', 'Pilot']] as const) {
        expect(byName((await readProject(agent, key)).dependencies as Json[], title).target, key).toEqual({ projectId: made.id, milestoneId: byName(made.milestones as Json[], milestone).id });
      }

      await agent.ok('undo_change', { changeSetId: done.changeSetId, reason: 'Owner took the split back on 2026-12-04' });
      expect(await stored(h)).toEqual(before);
      expect((await agent.refused('get_project', { projectRef: 'rule-alpha-2' })).code).toBe('not_found');
    } finally {
      await h.close();
    }
  });

  it('OWN-D162-AC-09 [mcp] a split of more than 50 operations is refused whole, by the dry run and by the write, and the rule says what to do then', async () => {
    const h = await startHarness('d162large');
    try {
      const agent = await connect(h);
      await agent.ok('apply_changes', { reason, operations: [
        { op: 'create', entity: 'projects', tempId: 'a', data: { key: 'rule-large', title: 'Rule Large', type: 'work', lifecycle: 'active', startDate: '2026-12-07' } },
        { op: 'create', entity: 'milestones', tempId: 'm', data: { projectId: '@a', name: 'Many' } },
        ...Array.from({ length: 24 }, (_, at) => ({ op: 'create', entity: 'tasks', data: { projectId: '@a', name: `Step ${at + 1}`, milestoneId: '@m', effortDays: 1 } })),
      ] });
      const before = await stored(h);
      const { operations } = await split(agent, 'rule-large', 'Rule Large (part 2)', ['Many']);
      expect(operations).toHaveLength(51); // the project, 25 copies, 25 deletes
      for (const [tool, args] of [['preview_changes', { operations }], ['apply_changes', { operations, reason, allowDeletes: true }]] as const) {
        expect(await agent.refused(tool, args), tool).toMatchObject({ code: 'limits_exceeded', limit: 50, used: 51 });
      }
      expect(await stored(h)).toEqual(before);
      const guide = (await agent.ok('get_guide', {})).data.text as string;
      expect(guide.split('\n').find((line) => line.startsWith('40.'))).toContain("Over 50 operations (rule 44 too) write nothing: ask the owner to use Split or Hand over on the project's page.");
      expect(guide.split('\n').find((line) => line.startsWith('40.'))).toContain('find them with list_projects, every lifecycle, expand dependencies: resolved ones too');
    } finally {
      await h.close();
    }
  });
});

describe('rule 44: a client hands one person\'s work on one project over', () => {
  async function plan(agent: Agent): Promise<Map<string, string>> {
    const made = await agent.ok('apply_changes', { reason, operations: [
      ...['Leaver', 'Receiver', 'Newcomer'].map((name) => ({ op: 'create', entity: 'people', tempId: name.toLowerCase(), data: { name: `Rule ${name}`, kind: 'team' } })),
      ...['a', 'b'].map((id) => ({ op: 'create', entity: 'projects', tempId: id, data: { key: `rule-hand-${id}`, title: `Rule Hand ${id}`, type: 'work', lifecycle: 'active', startDate: '2026-12-07', sizeDays: 20 } })),
      { op: 'create', entity: 'milestones', data: { projectId: '@a', name: 'Kick-off', status: 'done', date: '2026-12-01' } },
      { op: 'create', entity: 'assignments', data: { projectId: '@a', personId: '@leaver', allocationPercent: 60, role: 'Lead' } },
      { op: 'create', entity: 'assignments', data: { projectId: '@a', personId: '@receiver', allocationPercent: 70, role: 'Tester' } },
      { op: 'create', entity: 'assignments', data: { projectId: '@b', personId: '@leaver', allocationPercent: 30, role: 'Adviser' } },
      { op: 'create', entity: 'dependencies', data: { projectId: '@a', type: 'decision', title: 'Open one', ownerId: '@leaver' } },
      { op: 'create', entity: 'dependencies', data: { projectId: '@a', type: 'decision', title: 'In conflict', status: 'conflict', ownerId: '@leaver' } },
      { op: 'create', entity: 'dependencies', data: { projectId: '@a', type: 'decision', title: 'Met before', status: 'resolved', resolvedOn: '2026-12-01', ownerId: '@leaver' } },
      { op: 'create', entity: 'dependencies', data: { projectId: '@a', type: 'decision', title: 'Of the receiver', ownerId: '@receiver' } },
      { op: 'create', entity: 'dependencies', data: { projectId: '@b', type: 'decision', title: 'Elsewhere', ownerId: '@leaver' } },
    ] });
    return new Map(Object.entries(made.data.idMap as Record<string, string>));
  }

  /** The operations as rule 44 says them. */
  function handOver(source: Json, leaver: string, receiver: string): Json[] {
    const rows = source.assignments as Json[];
    const mine = rows.find((row) => row.personId === leaver) as Json;
    const theirs = rows.find((row) => row.personId === receiver);
    return [
      ...(theirs === undefined
        ? [{ op: 'update', entity: 'assignments', id: mine.id, expectedVersion: mine.version, data: { personId: receiver } }]
        : [drop('assignments')(mine), { op: 'update', entity: 'assignments', id: theirs.id, expectedVersion: theirs.version, data: { allocationPercent: Math.min(100, Number(mine.allocationPercent) + Number(theirs.allocationPercent)) } }]),
      ...(source.dependencies as Json[]).filter((d) => d.ownerId === leaver && ['open', 'conflict'].includes(d.status as string)).map((d) => ({ op: 'update', entity: 'dependencies', id: d.id, expectedVersion: d.version, data: { ownerId: receiver } })),
    ];
  }

  for (const [title, to, people] of [
    ['a receiver already on the project gets the sum, at most 100, and keeps their role', 'Receiver', [['Receiver', 100, 'Tester']]],
    ['a receiver new to it takes the place of the leaver, with allocation and role', 'Newcomer', [['Newcomer', 60, 'Lead'], ['Receiver', 70, 'Tester']]],
  ] as const) {
    it(`OWN-D162-AC-${to === 'Receiver' ? '10' : '11'} [mcp] following rule 44, ${title}; open and conflicting dependencies move, a resolved one and the other project do not, and one undo takes it back`, async () => {
      const h = await startHarness(`d162hand${to.toLowerCase()}`.slice(0, 16));
      try {
        const agent = await connect(h);
        const ids = await plan(agent);
        const id = (name: string): string => ids.get(name.toLowerCase()) as string;
        const before = await stored(h);
        const other = JSON.stringify(await readProject(agent, 'rule-hand-b'));
        const source = await readProject(agent, 'rule-hand-a');
        const operations = handOver(source, id('Leaver'), id(to));
        const dry = (await agent.ok('preview_changes', { operations, reason })).data as Json;
        expect([dry.valid, dry.errors]).toEqual([true, []]);
        expect(dry.impact.finishChanges).toEqual(to === 'Receiver' ? [expect.objectContaining({ projectId: source.id })] : []); // 130% became 100%; 60% stays 60%
        const done = await agent.ok('apply_changes', { operations, reason, previewHash: dry.previewHash, ...(to === 'Receiver' ? { allowDeletes: true } : {}) });

        const after = await readProject(agent, 'rule-hand-a');
        const names = new Map([...ids].map(([name, value]) => [value, `${name.charAt(0).toUpperCase()}${name.slice(1)}`]));
        expect((after.assignments as Json[]).map((row) => [names.get(row.personId as string), row.allocationPercent, row.role]).sort()).toEqual(people.map((row) => [...row]));
        expect(Object.fromEntries((after.dependencies as Json[]).map((d) => [d.title, names.get(d.ownerId as string)]))).toEqual({ 'Open one': to, 'In conflict': to, 'Met before': 'Leaver', 'Of the receiver': 'Receiver' });
        expect(after.milestones).toEqual(source.milestones);
        expect(JSON.stringify(await readProject(agent, 'rule-hand-b'))).toBe(other);

        await agent.ok('undo_change', { changeSetId: done.changeSetId, reason: 'Owner took the hand-over back on 2026-12-04' });
        expect(await stored(h)).toEqual(before);
      } finally {
        await h.close();
      }
    });
  }
});
