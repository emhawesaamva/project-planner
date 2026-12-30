// OWN-D164 (review of 2026-12-28): random plans of changes, undos and redos, held against a simple model: an undo or a redo changes only what its change
// set wrote, from the value it left to the value it found; nothing entered since changes, the order of the other milestones included. Synthetic data only.
// OWN-D175: a second set of runs keeps to people and their order, goals and groups, and the projects that use them, also from the trash (PP_UNDO_LINK_SEEDS).
// OWN-D176: about half of the first names hold characters from before the text rule.
// PP_UNDO_SEEDS=from:count runs other seeds; the seeds that once failed, or that fail without one of the rules, stay in the list.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyOfStored } from '@pp/schema';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

let r: Ref;
const apps: Ref[] = [];
/** A new app on the same database: each counts the requests of an address for itself, and a run makes more than one allows in a minute. */
const freshApp = async (): Promise<void> => { r = await refApp({ ...(r ? { db: r.db } : { label: 'p9rand' }), env: { PP_RATE_LIMIT_ENABLED: 'false', PP_RATE_GLOBAL_PER_MIN: '6000' } }); apps.push(r); };
beforeAll(freshApp);
afterAll(async () => { for (const app of apps) await app.close(); await dropTestDbs(); });

// 108, 149, 157: two deletes undone out of order lost their places. 89, 209, 233: a reorder undone out of order (they fail without `requireOrder`).
const FOUND: number[] = [89, 108, 149, 157, 209, 233];
const [from, count] = (process.env.PP_UNDO_SEEDS ?? '1:34').split(':').map(Number) as [number, number];
const SEEDS = [...new Set([...FOUND, ...Array.from({ length: count }, (_, at) => from + at)])];
const [linkFrom, linkCount] = (process.env.PP_UNDO_LINK_SEEDS ?? '1:24').split(':').map(Number) as [number, number];
const LINK_SEEDS = Array.from({ length: linkCount }, (_, at) => linkFrom + at);
const STEPS = 45;
const OLD_TEXTS = ['\u202eold\u202c', '\u2066old\u2069', 'o\u0085ld'];
/** A seed keeps to one matter for most of its changes, so that they meet: the order of milestones, the dates, the Scope with the task days; or anything. */
const THEMES = ['all', 'order', 'dates', 'scope'] as const;

type Row = Record<string, unknown> & { _id: string };
type State = Map<string, { entity: string; row: Row }>;
type Op = Record<string, unknown>;
interface Diff { path: string; before: unknown; after: unknown }
interface Record_ { entityType: string; entityId: string; action: string; cascade: boolean; diff: Diff[] }
const ENTITIES = ['projects', 'milestones', 'tasks', 'waits', 'assignments', 'dependencies', 'events', 'people', 'goals', 'groups'];
const STAMPS = new Set(['_id', 'version', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'externalRefKeys']);

/** A small seeded generator (mulberry32): the same seed makes the same run. */
function random(seed: number): { int: (max: number) => number; pick: <T>(list: readonly T[]) => T; chance: (part: number) => boolean } {
  let state = seed;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (max: number): number => Math.floor(next() * max);
  return { int, pick: (list) => list[int(list.length)] as never, chance: (part) => next() < part };
}

const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null));
const same = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(json(a))) === JSON.stringify(sorted(json(b)));
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, inner]) => [key, sorted(inner)]));
  return value;
}
/** The members that differ, at the top level: what an audit path starts with. */
const changedMembers = (a: Row, b: Row): string[] => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => !STAMPS.has(key) && !same(a[key], b[key]));

async function run(seed: number, links = false): Promise<{ undone: number; redone: number; refused: number; released: number; drained: boolean }> {
  const dice = random(seed);
  const theme = THEMES[seed % THEMES.length] as (typeof THEMES)[number];
  const tag = `s${seed}-${Math.random().toString(36).slice(2, 7)}`;
  const keys: string[] = [];
  const projectIds: string[] = [];
  const own = { people: [] as string[] };
  for (const name of ['a', 'b']) {
    const p = await makeProject(r, { key: `${tag}-${name}`, type: 'work', startDate: '2027-02-01', lifecycle: 'active', ...(name === 'b' ? { sizeDays: 20 } : {}) });
    keys.push(p.key);
    projectIds.push(p.id);
  }
  for (const name of ['x', 'y', 'z']) own.people.push((await r.call('POST', '/people', { body: { name: `${tag} ${name}`, kind: 'team' } })).body.data.id as string);

  const read = async (): Promise<State> => {
    const state: State = new Map();
    const mine = await r.db.collection('projects').find({ key: { $regex: `^${tag}` } }).toArray();
    for (const project of mine) if (!projectIds.includes(String(project._id))) projectIds.push(String(project._id));
    for (const entity of ENTITIES) {
      const filter = entity === 'projects' ? { _id: { $in: projectIds as never[] } } : ['people', 'events', 'goals', 'groups'].includes(entity) ? { name: { $regex: `^${tag}` } } : { projectId: { $in: projectIds } };
      for (const row of await r.db.collection(entity).find(filter).toArray()) state.set(String(row._id), { entity, row: row as unknown as Row });
    }
    const settings = (await r.db.collection('settings').findOne({ _id: 'settings' as never })) as unknown as Row;
    state.set('settings', { entity: 'settings', row: { _id: 'settings', version: settings.version, peopleOrder: settings.peopleOrder } });
    return state;
  };
  /** The plan by names, without ids and stamps: what must be equal when everything is undone, or when one change is undone and redone. */
  const plan = (state: State): string => {
    const name = new Map([...state].map(([id, { row }]) => [id, `<${String(row.key ?? row.name ?? row.title ?? row.personId)}>`]));
    const text = (value: unknown): unknown => (typeof value === 'string' ? (name.get(value) ?? value) : Array.isArray(value) ? value.map(text) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, text(inner)])) : value);
    return [...state.values()].filter(({ row }) => row.deletedAt == null).map(({ entity, row }) => `${entity} ${JSON.stringify(sorted(text(json(Object.fromEntries(Object.entries(row).filter(([key]) => !STAMPS.has(key)))))))}`).sort().join('\n');
  };
  const orderOf = (state: State, without: ReadonlySet<string>): string => projectIds.map((projectId) => [...state.values()].filter(({ entity, row }) => entity === 'milestones' && row.projectId === projectId && row.kind === 'milestone').sort((a, b) => Number(a.row.number) - Number(b.row.number)).map(({ row }) => row._id).filter((id) => !without.has(id)).join()).join(';');
  const valid = (state: State): void => {
    for (const projectId of projectIds) {
      const inside = [...state.values()].filter(({ row }) => row.projectId === projectId);
      const numbers = inside.filter(({ entity, row }) => entity === 'milestones' && row.kind === 'milestone').map(({ row }) => Number(row.number)).sort((a, b) => a - b);
      expect(numbers, 'numbers 1 to N').toEqual(numbers.map((_, index) => index + 1));
      const project = state.get(projectId)?.row;
      if (project && project.sizeDays != null) expect(inside.some(({ entity, row }) => entity === 'tasks' && typeof row.effortDays === 'number'), 'a Scope beside tasks with days').toBe(false);
      for (const { row } of inside) if (typeof row.milestoneId === 'string') expect(state.has(row.milestoneId), 'a reference to a milestone that is gone').toBe(true);
      for (const goalId of (project?.goalIds as string[] | undefined) ?? []) expect(state.has(goalId), 'a goal that is gone, on a project').toBe(true);
      if (typeof project?.groupId === 'string') expect(state.has(project.groupId), 'a group that is gone, on a project').toBe(true);
    }
    const order = state.get('settings')?.row.peopleOrder as string[];
    expect(new Set(order).size, 'a person twice in the order').toBe(order.length);
    for (const { entity, row } of state.values()) if (entity === 'people' && row.deletedAt != null) expect(order, 'a deleted person in the order').not.toContain(row._id);
  };

  // a plan to work on: five milestones with and without dates, tasks, a wait and a needed-by date in each project; Scope in the second
  const add = async (path: string, body: Op): Promise<string> => { const answer = await r.call('POST', path, { body }); expect(answer.status, JSON.stringify(answer.body)).toBe(201); return answer.body.data.id as string; };
  for (const [at, key] of keys.entries()) {
    const made: string[] = [];
    for (const [index, name] of ['A', 'B', 'C', 'D', 'E'].entries()) made.push(await add(`/projects/${key}/milestones`, { name, ...(index % 2 === 0 ? { date: `2027-03-${10 + index}` } : {}) }));
    await add(`/projects/${key}/dependencies`, { type: 'decision', title: 'Needed', milestoneId: made[0], needBy: '2027-03-10' });
    await add(`/projects/${key}/waits`, { name: 'W', startDate: '2027-02-15', days: 5 });
    for (const name of ['T', 'U']) await add(`/projects/${key}/tasks`, { name, milestoneId: made[at], ...(at === 0 ? { effortDays: 3 } : {}) });
  }

  // OWN-D176: names from before the text rule, put into the database as no request can: the model below wants every one of them back letter by letter
  for (const [index, entity] of ['projects', 'milestones', 'waits', 'dependencies', 'people'].entries()) {
    const member = entity === 'projects' || entity === 'dependencies' ? 'title' : 'name';
    const rows = [...(await read()).values()].filter((one) => one.entity === entity);
    for (const [at, { row }] of rows.entries()) if ((at + index + seed) % 2 === 0) await r.db.collection(entity).updateOne({ _id: row._id as never }, { $set: { [member]: `${String(row[member])} ${OLD_TEXTS[(at + seed) % OLD_TEXTS.length] as string}` } });
  }

  let serial = 0;
  const label = (stem: string): string => `${stem}${(serial += 1)}`;
  const day = (): string => `2027-0${2 + dice.int(6)}-${String(1 + dice.int(28)).padStart(2, '0')}`;
  const send = async (operations: Op[]): Promise<string | null> => {
    const state = await read();
    const answer = await r.call('POST', '/changes', { body: { operations: operations.map((op) => (op.op === 'create' ? op : { ...op, expectedVersion: state.get(String(op.id))?.row.version })) } });
    expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(500);
    return answer.status < 300 ? (answer.body.changeSetId as string | null) : null;
  };
  /** One random change of any kind; null when the plan refused it or it changed nothing. */
  const change = async (): Promise<string | null> => {
    const state = await read();
    const of = (entity: string): Row[] => [...state.values()].filter((one) => one.entity === entity).map((one) => one.row).sort((a, b) => (a._id < b._id ? -1 : 1));
    const projectId = projectIds[dice.chance(0.8) === (theme !== 'scope') ? 0 : 1] as string; // most in one project, so that the changes meet
    const inside = (entity: string): Row[] => of(entity).filter((row) => row.projectId === projectId);
    const [milestones, tasks] = [inside('milestones'), inside('tasks')];
    const some = (entity: string): string | null => { const rows = inside(entity); return rows.length === 0 ? null : dice.pick(rows)._id; };
    const target = dice.chance(0.5) ? some('milestones') : null;
    const update = (entity: string, id: string | null, data: Op): Op[] => (id === null ? [] : [{ op: 'update', entity, id, data }]);
    const newTask = (extra: Op = {}): Op => ({ op: 'create', entity: 'tasks', data: { projectId, name: label('T'), ...(dice.chance(0.5) ? { effortDays: 1 + dice.int(5) } : {}), ...(target === null ? {} : { milestoneId: target }), ...extra } });
    const newMilestone = (): Op => ({ op: 'create', entity: 'milestones', data: { projectId, name: label('M'), ...(dice.chance(0.6) ? { date: day() } : {}), ...(dice.chance(0.4) ? { number: 1 + dice.int(milestones.length + 1) } : {}) } });
    const kinds: (() => Op[] | Promise<string | null>)[] = [
      () => [newMilestone()], () => [newMilestone()],
      () => update('milestones', some('milestones'), { number: 1 + dice.int(Math.max(1, milestones.length)) }), () => update('milestones', some('milestones'), { number: 1 + dice.int(Math.max(1, milestones.length)) }),
      () => update('milestones', some('milestones'), { date: dice.chance(0.2) ? null : day() }),
      () => update('milestones', some('milestones'), { name: label('M') }),
      () => update('milestones', some('milestones'), { status: dice.pick(['done', 'upcoming']) }),
      () => { const id = some('milestones'); return id === null ? [] : [{ op: 'delete', entity: 'milestones', id, detach: true }]; },
      () => { const id = some('milestones'); return id === null ? [] : [{ op: 'delete', entity: 'milestones', id, detach: true }]; },
      () => [newTask()], () => [newTask()],
      () => update('tasks', some('tasks'), { effortDays: dice.chance(0.4) ? null : 1 + dice.int(8) }),
      () => update('tasks', some('tasks'), { milestoneId: target, name: label('T') }),
      () => { const id = some('tasks'); return id === null ? [] : [{ op: 'delete', entity: 'tasks', id }]; },
      () => update('projects', projectId, { startDate: day() }), () => update('projects', projectId, { startDate: day() }),
      () => update('projects', projectId, { title: `${tag} ${label('P')}` }),
      () => update('projects', projectId, { sizeDays: 5 + dice.int(40) }), () => update('projects', projectId, { sizeDays: 5 + dice.int(40) }),
      () => [{ op: 'create', entity: 'waits', data: { projectId, name: label('W'), startDate: day(), days: 1 + dice.int(9) } }],
      () => update('waits', some('waits'), { days: 1 + dice.int(9) }),
      () => { const id = some('waits'); return id === null ? [] : [{ op: 'delete', entity: 'waits', id }]; },
      () => [{ op: 'create', entity: 'assignments', data: { projectId, personId: dice.pick(own.people), allocationPercent: 10 * (1 + dice.int(9)) } }],
      () => { const id = some('assignments'); return dice.chance(0.5) ? update('assignments', id, { personId: dice.pick(own.people) }) : id === null ? [] : [{ op: 'delete', entity: 'assignments', id }]; }, // hand-over
      () => { const m = milestones.find((row) => row._id === target); return [{ op: 'create', entity: 'dependencies', data: { projectId, type: 'decision', title: label('D'), ...(m ? { milestoneId: m._id, ...(m.date === null ? {} : { needBy: m.date }) } : {}) } }]; },
      () => { const id = some('dependencies'); return id === null ? [] : [{ op: 'delete', entity: 'dependencies', id }]; },
      () => [{ op: 'create', entity: 'milestones', tempId: 'm', data: { projectId, name: label('M') } }, newTask({ milestoneId: '@m' }), newTask({ milestoneId: '@m' })], // paste
      () => [...milestones.filter((row) => row.date !== null).map((row) => ({ op: 'update', entity: 'milestones', id: row._id, data: { date: day() } })), ...inside('waits').map((row) => ({ op: 'update', entity: 'waits', id: row._id, data: { startDate: day() } }))], // shift dates
      () => [...update('projects', projectId, { startDate: day() }), ...update('milestones', some('milestones'), { date: day() }), newTask(), ...update('tasks', some('tasks'), { effortDays: 2 })], // a what-if draft
      () => { // split: a milestone and its tasks go to a new project
        const moved = milestones.find((row) => row._id === target);
        if (!moved) return [];
        const going = tasks.filter((row) => row.milestoneId === moved._id);
        return [
          { op: 'create', entity: 'projects', tempId: 'new', data: { title: `${tag} ${label('S')}`, key: `${tag}-${label('n')}`, type: 'work', lifecycle: 'active', startDate: '2027-03-01' } },
          { op: 'create', entity: 'milestones', tempId: 'm', data: { projectId: '@new', name: copyOfStored(moved.name, true) } }, ...going.map((row) => ({ op: 'create', entity: 'tasks', data: { projectId: '@new', name: copyOfStored(row.name, true), milestoneId: '@m' } })),
          ...going.map((row) => ({ op: 'delete', entity: 'tasks', id: row._id })), { op: 'delete', entity: 'milestones', id: moved._id, detach: true },
        ];
      },
      () => [{ op: 'create', entity: 'events', data: { name: `${tag} ${label('E')}`, kind: 'freeze', blocksMilestones: false, scope: 'projects', projectIds: [projectId], start: '2027-04-05', finish: '2027-04-09' } }],
      () => { const event = of('events').at(-1); return event ? [{ op: 'create', entity: 'dependencies', data: { projectId, type: 'event', title: label('D'), eventId: event._id, window: { start: event.start, finish: event.finish } } }] : []; },
      () => { const event = of('events').at(-1); return event ? dice.chance(0.5) ? update('events', event._id, { start: '2027-04-12', finish: '2027-04-16' }) : [{ op: 'delete', entity: 'events', id: event._id }] : []; },
      async () => {
        const project = state.get(projectId)?.row as Row;
        const path = project.deletedAt != null ? 'restore' : project.archived === true ? 'unarchive' : dice.pick(['delete', 'archive']);
        const answer = path === 'delete' ? await r.call('DELETE', `/projects/${projectId}`, { ifMatch: Number(project.version) }) : await r.call('POST', `/projects/${projectId}/${path}`, { ifMatch: Number(project.version), body: {} });
        expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(500);
        return answer.status < 300 ? (answer.body.changeSetId as string | null) : null;
      },
    ];
    const about = (operations: Op[]): boolean => theme === 'all' || operations.some((op) => {
      const data = (op.data ?? {}) as Op;
      if (theme === 'order') return op.entity === 'milestones' && (op.op !== 'update' || 'number' in data);
      if (theme === 'scope') return op.entity === 'tasks' || 'sizeDays' in data;
      return op.entity === 'waits' || op.entity === 'dependencies' || op.entity === 'events' || 'startDate' in data || 'date' in data;
    });
    const choose = (): Op[] | Promise<string | null> => {
      const last = kinds.length - 1; // the archive, delete and restore of a project write at once: only by the draw below
      if (dice.int(theme === 'all' ? kinds.length : 40) === 0) return (kinds[last] as () => Promise<string | null>)();
      for (let tries = 0; tries < 12; tries += 1) {
        const made = dice.pick(kinds.slice(0, last))() as Op[];
        if (made.length > 0 && (about(made) || dice.chance(0.1))) return made;
      }
      return [];
    };
    // a project that is out of the plan comes back soon, or most of the run would be refused
    const out = state.get(projectId)?.row;
    if (out?.deletedAt != null && dice.chance(0.4)) { // nothing in the trash is deleted (DM-207); no draw here, so that the seeds keep their runs
      const held = ['waits', 'tasks', 'milestones', 'assignments', 'dependencies'].flatMap((entity) => inside(entity).slice(0, 1).map((row) => ({ op: 'delete', entity, id: row._id, ...(entity === 'milestones' ? { detach: true } : {}) })));
      expect(await send(held), 'a delete in the trash').toBeNull();
      return null;
    }
    const made = (out?.deletedAt != null || out?.archived === true) && (out.deletedAt != null || dice.chance(0.6)) ? (kinds.at(-1) as () => Promise<string | null>)() : choose();
    if (!Array.isArray(made)) return made;
    const seen = new Set<unknown>();
    const operations = made.filter((op) => op.id === undefined || !(seen.has(op.id) || !seen.add(op.id)));
    return operations.length === 0 ? null : send(operations);
  };

  /** OWN-D175: one random change of people and their order, of goals and groups, and of what links them to projects, by the routes that the screens use. */
  const linkChange = async (): Promise<string | null> => {
    const state = await read();
    const of = (entity: string): Row[] => [...state.values()].filter((one) => one.entity === entity).map((one) => one.row).sort((a, b) => (a._id < b._id ? -1 : 1));
    const some = (rows: Row[]): Row | undefined => (rows.length === 0 ? undefined : dice.pick(rows));
    const route = async (method: 'POST' | 'PATCH' | 'DELETE', path: string, row: Row | undefined, body?: Op): Promise<string | null> => {
      const answer = await r.call(method, path, { ...(row === undefined ? {} : { ifMatch: Number(row.version) }), ...(body === undefined ? {} : { body }) });
      expect(answer.status, `${method} ${path} ${JSON.stringify(answer.body)}`).toBeLessThan(500);
      return answer.status < 300 ? (answer.body.changeSetId as string | null) : null;
    };
    const people = of('people').filter((row) => row.deletedAt == null);
    const kind = dice.pick(['goals', 'groups'] as const);
    const project = state.get(projectIds[dice.int(2)] as string)?.row as Row;
    const own_ = (): Op => (kind === 'goals' ? { name: `${tag} ${label('G')}`, color: '#336699' } : { name: `${tag} ${label('G')}` });
    const uses = (id: string | null): Op => (kind === 'goals' ? { goalIds: id === null ? [] : [...new Set([...(dice.chance(0.5) ? (project.goalIds as string[]) : []), id])] } : { groupId: id });
    const linked = (id: string): Row[] => of('projects').filter((row) => row.deletedAt == null && (row.groupId === id || (row.goalIds as string[]).includes(id)));
    const kinds: (() => Promise<string | null>)[] = [
      async () => { // everybody who is not deleted, this run's people in a new order in front
        const mine = people.map((row) => row._id).sort(() => dice.int(3) - 1);
        const others = (await r.db.collection('people').find({ deletedAt: null, _id: { $nin: mine as never[] } }).sort({ _id: 1 }).toArray()).map((row) => String(row._id));
        return route('POST', '/people/reorder', undefined, { personIds: [...mine, ...others] });
      },
      () => route('POST', '/people', undefined, { name: `${tag} ${label('N')}`, kind: 'team' }),
      () => { const one = some(people); return one ? route('DELETE', `/people/${one._id}`, one) : Promise.resolve(null); },
      () => { const one = some(people); return one ? route('DELETE', `/people/${one._id}`, one) : Promise.resolve(null); },
      () => { const one = some(of('people').filter((row) => row.deletedAt != null)); return one ? route('POST', `/people/${one._id}/restore`, one, {}) : Promise.resolve(null); },
      () => { const one = some(people); return one ? route('PATCH', `/people/${one._id}`, one, { name: `${tag} ${label('N')}` }) : Promise.resolve(null); },
      () => { const one = some(people); return one ? send([{ op: 'create', entity: 'assignments', data: { projectId: project._id, personId: one._id, allocationPercent: 50 } }]) : Promise.resolve(null); },
      () => { const one = some(of('assignments')); return one ? send([{ op: 'delete', entity: 'assignments', id: one._id }]) : Promise.resolve(null); },
      () => route('POST', `/${kind}`, undefined, own_()),
      () => send([{ op: 'create', entity: kind, tempId: 'g', data: own_() }, { op: 'update', entity: 'projects', id: project._id, data: uses('@g') }]),
      () => { const one = some(of(kind)); return one ? send([{ op: 'update', entity: 'projects', id: project._id, data: uses(one._id) }]) : Promise.resolve(null); },
      () => { const one = some(of(kind)); return one ? send([{ op: 'update', entity: 'projects', id: project._id, data: uses(one._id) }]) : Promise.resolve(null); },
      () => send([{ op: 'update', entity: 'projects', id: project._id, data: uses(null) }]),
      () => { const one = some(of(kind)); return one ? route('PATCH', `/${kind}/${one._id}`, one, dice.chance(0.5) ? { archived: one.archived !== true } : { name: `${tag} ${label('G')}` }) : Promise.resolve(null); },
      () => { const one = some(of(kind)); return one ? route('DELETE', `/${kind}/${one._id}`, one) : Promise.resolve(null); },
      () => { const one = some(of(kind)); return one ? route('DELETE', `/${kind}/${one._id}`, one) : Promise.resolve(null); },
      () => { // taken off every project and deleted, in one change set
        const one = some(of(kind));
        return one ? send([...linked(one._id).map((row) => ({ op: 'update', entity: 'projects', id: row._id, data: kind === 'goals' ? { goalIds: (row.goalIds as string[]).filter((id) => id !== one._id) } : { groupId: null } })), { op: 'delete', entity: kind, id: one._id }]) : Promise.resolve(null);
      },
      () => (project.deletedAt == null ? route('DELETE', `/projects/${project._id}`, project) : route('POST', `/projects/${project._id}/restore`, project, {})),
      () => (project.deletedAt == null ? route('DELETE', `/projects/${project._id}`, project) : route('POST', `/projects/${project._id}/restore`, project, {})),
    ];
    const used = of(kind).filter((row) => row._id === project.groupId || (project.goalIds as string[]).includes(row._id));
    if (project.deletedAt != null && used.length > 0 && dice.chance(0.6)) { const one = dice.pick(used); return route('DELETE', `/${kind}/${one._id}`, one); } // what the trash uses goes
    if (project.deletedAt != null && dice.chance(0.4)) return (kinds.at(-1) as () => Promise<string | null>)();
    const id = await dice.pick(kinds)();
    if (id !== null) valid(await read());
    return id;
  };

  const log: string[] = [];
  /** The id a record of an undone and redone creation has now, by the change set that made it again. */
  const living = new Map<string, string>();
  const live = (id: string): string => { let at = id; while (living.has(at)) at = living.get(at) as string; return at; };
  const mapped = (value: unknown): unknown => (typeof value === 'string' ? live(value) : Array.isArray(value) ? value.map(mapped) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, mapped(inner)])) : value);

  const reverse = async (kind: 'undo' | 'redo', id: string): Promise<string | null> => {
    const before = await read();
    const answer = await r.call('POST', `/changes/${id}/${kind}`, { body: {} });
    const after = await read();
    const where = `seed ${seed}, ${kind} ${id} after\n${log.join('\n')}\n${JSON.stringify(answer.body).slice(0, 600)}`;
    if (answer.status !== 201) {
      expect(answer.status, where).toBe(409);
      expect(answer.body.code, where).toBe(`${kind}_blocked`);
      expect((answer.body.blockers?.length ?? 0) > 0 || typeof answer.body.reason === 'string', where).toBe(true);
      expect(plan(after), where).toBe(plan(before));
      log.push(`  ${kind} ${id}: ${String(answer.body.detail)}`);
      return null;
    }
    const records = (await r.db.collection('auditLog').find({ changeSetId: id }).toArray()) as unknown as Record_[];
    if (kind === 'redo') {
      const again = (await r.db.collection('auditLog').find({ changeSetId: answer.body.changeSetId }).sort({ _id: 1 }).toArray()) as unknown as Record_[];
      for (const entity of ENTITIES) {
        const made = (list: Record_[]): string[] => list.filter((record) => record.entityType === entity && record.action === 'create').map((record) => record.entityId).sort();
        const [old, fresh] = [made(records), made(again)];
        expect(fresh.length, where).toBe(old.length);
        old.forEach((one, at) => { if (one !== fresh[at]) living.set(one, fresh[at] as string); }); // a project keeps its id (owner 2026-12-30)
      }
    }
    const wrote = new Map(records.map((record) => [live(record.entityId), record]));
    const [found, left] = kind === 'undo' ? (['after', 'before'] as const) : (['before', 'after'] as const);
    const placed = new Set<string>();
    for (const [one, record] of wrote) if (record.entityType === 'milestones' && (record.diff.some((item) => item.path === '') || (!record.cascade && record.diff.some((item) => item.path === '/number')))) placed.add(one);
    for (const one of new Set([...before.keys(), ...after.keys()])) {
      const [a, b] = [before.get(one)?.row, after.get(one)?.row];
      const record = wrote.get(one);
      const what = `${(after.get(one) ?? before.get(one))?.entity} ${one}\n${where}`;
      if (!a || !b) {
        const whole = record?.diff.find((item) => item.path === '');
        // it comes or goes only when the change set made or removed it
        expect(whole !== undefined && (whole[left] === null) === !b, `came or went: ${what}`).toBe(true);
        continue;
      }
      for (const member of changedMembers(a, b)) {
        if (member === 'nextMilestoneNumber' || (member === 'number' && !placed.has(one))) continue; // the order is judged below
        const items = (record?.diff ?? []).filter((item) => item.path === `/${member}` || item.path.startsWith(`/${member}/`));
        const created = record?.diff.some((item) => item.path === '') && member === 'deletedAt';
        expect(items.length > 0 || created, `changed ${member}, which the change set did not write: ${JSON.stringify(a[member])} to ${JSON.stringify(b[member])}: ${what}`).toBe(true);
        for (const item of items) {
          if (item.path !== `/${member}` || member === 'deletedAt') continue;
          expect(same(a[member], mapped(item[found])) && same(b[member], mapped(item[left])), `${member} went from ${JSON.stringify(a[member])} to ${JSON.stringify(b[member])}, the change set had ${JSON.stringify(item)}: ${what}`).toBe(true);
        }
      }
    }
    for (const one of before.keys()) if (!after.has(one)) placed.add(one);
    for (const one of after.keys()) if (!before.has(one)) placed.add(one);
    expect(orderOf(after, placed), `the order of the other milestones: ${where}`).toBe(orderOf(before, placed));
    valid(after);
    return answer.body.changeSetId as string;
  };

  if (links) { // the order is saved, and each project has a goal and a group
    for (const [at, id] of projectIds.entries()) {
      const answer = await send([{ op: 'create', entity: 'goals', tempId: 'g', data: { name: `${tag} goal ${at}`, color: '#336699' } }, { op: 'create', entity: 'groups', tempId: 'h', data: { name: `${tag} group ${at}` } }, { op: 'update', entity: 'projects', id, data: { goalIds: ['@g'], groupId: '@h' } }]);
      expect(answer).not.toBeNull();
    }
    const everybody = (await r.db.collection('people').find({ deletedAt: null }).sort({ _id: -1 }).toArray()).map((row) => String(row._id));
    expect((await r.call('POST', '/people/reorder', { body: { personIds: everybody } })).status).toBe(200);
  }
  const start = plan(await read());
  const standing: string[] = [];
  const undone: string[] = [];
  const tally = { undone: 0, redone: 0, refused: 0, released: 0 };
  const undo = async (id: string): Promise<boolean> => {
    const done = await reverse('undo', id);
    log.push(`undo ${id}: ${done === null ? 'refused' : done}`);
    if (done === null) { tally.refused += 1; return false; }
    tally.undone += 1;
    standing.splice(standing.indexOf(id), 1);
    undone.push(id);
    return true;
  };
  for (let step = 0; step < STEPS; step += 1) {
    const roll = dice.int(20);
    if (roll < 11) {
      const before = plan(await read());
      const id = links ? await linkChange() : await change();
      if (id === null) continue;
      const set = (await r.db.collection('changeSets').findOne({ _id: id as never })) as unknown as { operations: unknown; summary: string };
      log.push(`change ${id}: ${JSON.stringify(set.operations).slice(0, 300)}`);
      standing.push(id);
      if (dice.chance(links ? 0.35 : 0.2)) { // there and back: the newest change is always undone exactly
        const made = plan(await read());
        const trashed = links ? await r.db.collection('projects').find({ deletedAt: { $ne: null }, _id: { $in: (await r.db.collection('auditLog').find({ changeSetId: id, entityType: 'projects', cascade: true }).toArray()).map((record) => record.entityId as never) } }).toArray() : [];
        if (trashed.length > 0) { // a goal or a group that a project in the trash used: refused until that is restored, then exact (`reverse` compares)
          expect(await undo(id), `seed ${seed}: undone into the trash\n${log.join('\n')}`).toBe(false);
          expect(log.join('\n')).toContain(`${id}: The project is deleted. Restore the project first.`);
          for (const project of trashed) {
            const back = await r.call('POST', `/projects/${String(project._id)}/restore`, { ifMatch: Number(project.version), body: {} });
            expect(back.status, JSON.stringify(back.body)).toBe(200);
            standing.push(back.body.changeSetId as string);
          }
          expect(await undo(id), `seed ${seed}: not undone after the restore\n${log.join('\n')}`).toBe(true);
          tally.released += 1;
          continue;
        }
        expect(await undo(id), `seed ${seed}: the newest change is not undone\n${log.join('\n')}`).toBe(true);
        expect(plan(await read()), `seed ${seed}: undo of the newest\n${log.join('\n')}`).toBe(before);
        const again = await reverse('redo', id);
        log.push(`redo ${id}: ${again ?? 'refused'}`);
        if (again !== null) { undone.pop(); standing.push(again); expect(plan(await read()), `seed ${seed}: redo at once\n${log.join('\n')}`).toBe(made); }
      }
    } else if (roll < 16 && standing.length > 0) await undo(dice.chance(0.3) ? (standing.at(-1) as string) : dice.pick(standing.slice(-6)));
    else if (undone.length > 0) {
      const id = dice.chance(0.4) ? (undone.at(-1) as string) : dice.pick(undone.slice(-6));
      const again = await reverse('redo', id);
      log.push(`redo ${id}: ${again ?? 'refused'}`);
      if (again === null) { tally.refused += 1; continue; }
      tally.redone += 1;
      undone.splice(undone.indexOf(id), 1);
      standing.push(again);
    }
  }
  // everything back, newest first, as often as something moves; when nothing is left standing the plan is the one of the start
  const undoAll = async (): Promise<void> => {
    for (let moved = true; moved && standing.length > 0;) {
      moved = false;
      for (const id of [...standing].reverse()) if (await undo(id)) moved = true;
    }
  };
  await undoAll();
  if (links) { // a goal or a group that the trash used comes back only when its project is restored; that restore and the delete before it then stand, and make nothing together
    for (let round = 0; round < 6; round += 1) {
      const trashed = [...(await read()).values()].filter(({ entity, row }) => entity === 'projects' && row.deletedAt != null);
      if (trashed.length === 0) break;
      const back: string[] = [];
      for (const { row } of trashed) {
        const answer = await r.call('POST', `/projects/${row._id}/restore`, { ifMatch: Number(row.version), body: {} });
        expect(answer.status, `seed ${seed}: ${JSON.stringify(answer.body)}\n${log.join('\n')}`).toBe(200);
        back.push(answer.body.changeSetId as string);
      }
      for (let moved = true; moved;) {
        moved = false;
        for (const id of [...standing].reverse()) if (await undo(id)) moved = true;
      }
      standing.push(...back);
    }
    const sets = (await r.db.collection('changeSets').find({ _id: { $in: standing as never[] } }).toArray()) as unknown as { _id: string; operations: { op: string; entity: string; data?: Op }[] }[];
    const live = [...(await read()).values()].every(({ entity, row }) => entity !== 'projects' || row.deletedAt == null);
    if (live) for (const set of sets) if (set.operations.every((op) => op.entity === 'projects' && (op.op === 'delete' || op.data?.deletedAt === null))) standing.splice(standing.indexOf(set._id), 1);
  }
  if (standing.length === 0) expect(plan(await read()), `seed ${seed}: all undone\n${log.join('\n')}`).toBe(start);
  return { ...tally, drained: standing.length === 0 };
}

describe('random changes, undos and redos (OWN-D164)', () => {
  const totals = { undone: 0, redone: 0, refused: 0, drained: 0 };
  it.each(SEEDS)('OWN-D164-AC-09 [api] seed %i: nothing entered since changes, and what is all undone is as it was', async (seed) => {
      if (seed % 20 === 0) await freshApp();
    const out = await run(seed);
    totals.undone += out.undone;
    totals.redone += out.redone;
    totals.refused += out.refused;
    totals.drained += out.drained ? 1 : 0;
  }, 60_000);
  it('OWN-D164-AC-09 [api] the runs held enough undos and redos to mean something', () => {
    if (process.env.PP_UNDO_SEEDS !== undefined) process.stdout.write(`${JSON.stringify(totals)}\n`);
    expect(totals.undone).toBeGreaterThan(SEEDS.length * 5);
    expect(totals.redone).toBeGreaterThan(SEEDS.length);
    expect(totals.refused).toBeGreaterThan(SEEDS.length);
    expect(totals.drained).toBeGreaterThan(SEEDS.length / 4);
  });
});

describe('random changes of people, goals and groups, undos and redos (OWN-D175)', () => {
  const totals = { undone: 0, redone: 0, refused: 0, released: 0, drained: 0 };
  it.each(LINK_SEEDS)('OWN-D175-AC-07 [api] seed %i: what comes back is linked as it was, and nothing names a record that is gone', async (seed) => {
    if (seed % 20 === 1) await freshApp();
    const out = await run(seed, true);
    for (const key of ['undone', 'redone', 'refused', 'released'] as const) totals[key] += out[key];
    totals.drained += out.drained ? 1 : 0;
  }, 60_000);
  it('OWN-D175-AC-07 [api] the runs held enough undos and redos to mean something', () => {
    if (process.env.PP_UNDO_LINK_SEEDS !== undefined) process.stdout.write(`${JSON.stringify(totals)}\n`);
    expect(totals.undone).toBeGreaterThan(LINK_SEEDS.length * 5);
    expect(totals.redone).toBeGreaterThan(LINK_SEEDS.length);
    expect(totals.refused).toBeGreaterThan(LINK_SEEDS.length);
    expect(totals.released).toBeGreaterThan(0);
    expect(totals.drained).toBeGreaterThan(LINK_SEEDS.length / 4);
  });
});
