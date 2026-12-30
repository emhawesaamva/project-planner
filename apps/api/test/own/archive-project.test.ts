// OWN-D148 (2026-12-28): archive a project. An archived project is out of the plan and of every read but the two that are asked for it; nothing in it
// is written until it is unarchived; archive and unarchive are one audited, undoable change set each and the owner's alone. Synthetic data only: the plan
// fixture, plus a project whose every text holds the word XYLOGRAPH so that one search of a response finds any leak.
import { OWNER_PRINCIPAL } from '../support/test-app.ts';
import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import type { OperationDef } from '../../src/registry/types.ts';
import { loadPlanDocs, planOf } from '../../src/services/plan/data.ts';
import { loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';
import { AS_VIEWER, asPlanner, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { fixtureApp, makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ok = async (call: ReturnType<Ref['call']>, status = 201): Promise<Json> => {
  const made = await call;
  expect(made.status, JSON.stringify(made.body)).toBe(status);
  return made.body.data as Json;
};
const versionOf = async (r: Ref, id: string): Promise<number> => ((await r.db.collection('projects').findOne({ _id: id as never })) as unknown as Json).version as number;
const codes = (body: Json): string[] => ((body.errors ?? []) as Json[]).map((error) => String(error.code));

/** Every object anywhere in `value` that `test` accepts. */
function deep(value: unknown, test: (node: Json) => boolean): Json[] {
  if (Array.isArray(value)) return value.flatMap((item) => deep(item, test));
  if (value === null || typeof value !== 'object') return [];
  return [...(test(value as Json) ? [value as Json] : []), ...Object.values(value).flatMap((item) => deep(item, test))];
}

const WORD = 'xylograph';
const TITLE = 'Xylograph Rollout';
const KEY = 'xylograph-rollout';
const EPIC = 'XYL-7';

interface World {
  archived: Json; holder: Json; other: Json; person: Json; group: Json; goal: Json;
  held: { milestone: Json; task: Json; wait: Json; assignment: Json; dependency: Json; attachment: Json };
  /** The same kinds of record on the project that stays in the plan. */
  seen: { milestone: Json; task: Json; wait: Json; assignment: Json; dependency: Json; attachment: Json; onArchived: Json };
  event: Json;
}

/** The plan fixture, a project to archive that holds one of everything, and a project in the plan that shares a person with it and waits on it. */
async function world(r: Ref): Promise<World> {
  const person = ((await r.call('GET', '/people', { query: { limit: '200' } })).body.data as Json[]).find((row) => row.name === 'Avery') as Json;
  const group = await ok(r.call('POST', '/groups', { body: { name: 'Harbour group' } }));
  const goal = await ok(r.call('POST', '/goals', { body: { name: 'Harbour goal', color: '#2a6f97' } }));
  const archived = (await makeProject(r, { key: KEY, title: TITLE, summary: `${WORD} summary`, brief: `The ${WORD} brief.`, tags: [WORD], epic: EPIC, lifecycle: 'active', startDate: '2026-12-07', groupId: group.id, goalIds: [goal.id] })).data as Json;
  const holder = (await makeProject(r, { key: 'harbour-works', title: 'Harbour Works', lifecycle: 'active', startDate: '2026-12-07', groupId: group.id })).data as Json;
  const other = (await makeProject(r, { key: 'quay-repairs', title: 'Quay Repairs', lifecycle: 'active', startDate: '2026-12-07', sizeDays: 20 })).data as Json;
  const fill = async (key: string, word: string) => ({
    milestone: await ok(r.call('POST', `/projects/${key}/milestones`, { body: { name: `${word} milestone`, date: '2027-02-01' } })),
    task: await ok(r.call('POST', `/projects/${key}/tasks`, { body: { name: `${word} task`, effortDays: 30, externalRefs: [{ system: 'jira', key: word === WORD ? 'XYL-8' : 'HBR-8', url: null, note: null }] } })),
    wait: await ok(r.call('POST', `/projects/${key}/waits`, { body: { name: `${word} wait`, startDate: '2027-01-11', days: 3 } })),
    assignment: await ok(r.call('POST', `/projects/${key}/assignments`, { body: { personId: person.id, allocationPercent: 40, role: `${word} lead` } })),
    attachment: await ok(r.call('POST', `/projects/${key}/attachments`, { body: { title: `${word} charter`, url: 'https://example.test/charter', kind: 'link' } })),
  });
  const held = { ...(await fill(KEY, WORD)), dependency: await ok(r.call('POST', `/projects/${KEY}/dependencies`, { body: { type: 'vendor', title: `${WORD} vendor answer`, needBy: '2027-01-15' } })) };
  const seen = {
    ...(await fill('harbour-works', 'harbour')),
    dependency: await ok(r.call('POST', '/projects/harbour-works/dependencies', { body: { type: 'decision', title: 'Harbour decision', needBy: '2027-01-15' } })),
    // the dependency of a project in the plan that waits on the project to be archived: its title is the name of that project
    onArchived: await ok(r.call('POST', '/projects/harbour-works/dependencies', { body: { type: 'project', title: TITLE, target: { projectId: archived.id, milestoneId: held.milestone.id }, needBy: '2026-11-02' } })),
  };
  await ok(r.call('POST', '/projects/quay-repairs/assignments', { body: { personId: person.id, allocationPercent: 30 } }));
  const event = await ok(r.call('POST', '/events', { body: { name: 'Harbour freeze', kind: 'freeze', scope: 'projects', projectIds: [archived.id, holder.id], start: '2027-03-01', finish: '2027-03-05' } }));
  return { archived, holder, other, person, group, goal, held, seen, event };
}

const archive = async (r: Ref, w: World, headers?: Record<string, string>) => r.call('POST', `/projects/${w.archived.id}/archive`, { ifMatch: await versionOf(r, w.archived.id), body: {}, ...(headers ? { headers } : {}) });
const unarchive = async (r: Ref, w: World, headers?: Record<string, string>) => r.call('POST', `/projects/${w.archived.id}/unarchive`, { ifMatch: await versionOf(r, w.archived.id), body: {}, ...(headers ? { headers } : {}) });

describe('archive a project (OWN-D148)', () => {
  it('OWN-D148-AC-01 [api] archive and unarchive are one audited change set each that touches the member archived alone; the owner only, on the server, by every route; the member is refused together with another field and by changes.apply; archiving twice writes nothing', async () => {
    const r = await fixtureApp('arch01');
    try {
      const w = await world(r);
      expect(w.archived.archived).toBe(false);
      for (const name of ['projects.archive', 'projects.unarchive']) {
        const operation = PRODUCTION_OPERATIONS.find((one) => one.name === name) as OperationDef;
        const remove = PRODUCTION_OPERATIONS.find((one) => one.name === 'projects.delete') as OperationDef;
        expect(operation.authz, name).toEqual(remove.authz); // the role rule of Delete: owner, admin, G10
        expect(operation.authz).toMatchObject({ minRole: 'owner', scopes: ['admin'], group: 'G10' });
        expect(operation.mcp, name).toBeNull(); // no new tool
        expect(operation.concurrency).toBe('if_match');
        expect(operation.audit).toEqual({ entities: ['projects'], actions: ['update'] });
      }

      // nobody but the owner: a viewer, a planner and a signed-in caller who is not the owner are refused and nothing is written, by each of the three routes
      const before = await r.db.collection('changeSets').countDocuments({});
      const version = await versionOf(r, w.archived.id);
      const asItWas = (await r.db.collection('projects').findOne({ _id: w.archived.id })) as unknown as Json;
      for (const headers of [AS_VIEWER, asPlanner([w.archived.id]), { 'x-test-principal': 'other' }]) {
        for (const refused of [
          await archive(r, w, headers),
          await r.call('PATCH', `/projects/${KEY}`, { ifMatch: version, body: { archived: true }, headers }),
        ]) {
          expect(refused.status, JSON.stringify([headers, refused.body])).toBe(403);
          expect(refused.body.code).toBe('forbidden');
        }
      }
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(before);
      expect(await versionOf(r, w.archived.id)).toBe(version);
      // a missing or stale If-Match
      expect((await r.call('POST', `/projects/${KEY}/archive`, { body: {} })).status).toBe(428);
      expect((await r.call('POST', `/projects/${KEY}/archive`, { ifMatch: version + 5, body: {} })).status).toBe(409);
      // not together with another field, and not through a change set of the public operation
      const mixed = await r.call('PATCH', `/projects/${KEY}`, { ifMatch: version, body: { archived: true, title: 'Other' } });
      expect(mixed.status).toBe(422);
      expect(codes(mixed.body)).toEqual(['project.archive_alone']);
      const form = { operations: [{ op: 'update', entity: 'projects', id: w.archived.id, expectedVersion: version, data: { archived: true } }] };
      const bulk = await r.call('POST', '/changes', { body: form });
      expect(bulk.status).toBe(403);
      expect(bulk.body).toMatchObject({ code: 'entity_not_allowed', errors: [{ path: '/operations/0', code: 'entity_not_allowed' }] });
      const created = await r.call('POST', '/projects', { body: { key: 'made-archived', title: 'Made archived', archived: true } });
      expect(created.status).toBe(422);
      expect(codes(created.body)).toContain('unrecognized_keys');
      // the same form may be previewed: it needs the admin scope and shows what leaves the plan
      const preview = await ok(r.call('POST', '/changes/preview', { body: form }), 200);
      expect(preview).toMatchObject({ valid: true, requiredScopes: ['admin'], records: [{ entity: 'projects', id: w.archived.id, changes: [{ path: '/archived', before: false, after: true }] }] });
      expect(preview.warnings.map((warning: Json) => warning.code)).toContain('project.has_dependents');
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(before);

      // archive: one change set, one audit record, the one member; the warning names the project that waits on it
      const done = await archive(r, w);
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(done.body.data).toMatchObject({ id: w.archived.id, archived: true, version: version + 1, lifecycle: 'active', title: TITLE });
      expect(done.body.warnings).toMatchObject([{ code: 'project.has_dependents', path: '/archived' }]);
      expect(done.body.warnings[0].message).toBe(`1 open dependency waits on this project, which is now archived: Harbour Works ("${TITLE}").`);
      const audit = await r.db.collection('auditLog').find({ changeSetId: done.body.changeSetId }).toArray();
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ entityType: 'projects', entityId: w.archived.id, action: 'update', cascade: false, channel: 'ui', actor: { userId: 'usr_owner' }, diff: [{ path: '/archived', before: false, after: true }] });
      expect(audit[0]?.at).toBeInstanceOf(Date);
      const stored = (await r.db.collection('changeSets').findOne({ _id: done.body.changeSetId })) as unknown as Json;
      expect(stored.operations).toEqual([{ op: 'update', entity: 'projects', id: w.archived.id, expectedVersion: version, data: { archived: true } }]);
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(before + 1);
      // nothing else of the project or of what it holds changed
      const doc = (await r.db.collection('projects').findOne({ _id: w.archived.id })) as unknown as Json;
      expect({ ...doc, archived: false, version, updatedAt: asItWas.updatedAt }).toEqual(asItWas);
      for (const [collection, row] of Object.entries({ milestones: w.held.milestone, tasks: w.held.task, waits: w.held.wait, assignments: w.held.assignment, dependencies: w.held.dependency, attachments: w.held.attachment })) {
        expect(((await r.db.collection(collection).findOne({ _id: row.id })) as unknown as Json).version, collection).toBe(row.version);
      }

      // archiving again writes nothing; so does unarchiving a project that is not archived
      const again = await archive(r, w);
      expect(again.status).toBe(200);
      expect(again.body.changeSetId).toBeNull();
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(before + 1);

      // unarchive by another role is refused; by the owner it is one change set back
      for (const headers of [AS_VIEWER, asPlanner([w.archived.id])]) expect((await unarchive(r, w, headers)).status).toBe(403);
      const back = await unarchive(r, w);
      expect(back.status, JSON.stringify(back.body)).toBe(200);
      expect(back.body.data).toMatchObject({ archived: false, version: version + 2 });
      expect((await r.db.collection('auditLog').find({ changeSetId: back.body.changeSetId }).toArray()).map((record) => record.diff)).toEqual([[{ path: '/archived', before: true, after: false }]]);
      expect((await unarchive(r, w)).body.changeSetId).toBeNull();
      // by PATCH with the member alone, for the connector's update_project
      const patched = await r.call('PATCH', `/projects/${KEY}`, { ifMatch: version + 2, body: { archived: true } });
      expect(patched.status).toBe(200);
      expect(patched.body.data.archived).toBe(true);
      // a token states a reason
      const token = await r.call('PATCH', `/projects/${KEY}`, { token: true, ifMatch: version + 3, body: { archived: false } });
      expect(token.body.code).toBe('reason_required');
      expect((await r.call('POST', `/projects/${KEY}/unarchive`, { token: true, ifMatch: version + 3, body: { reason: 'The owner named this project.' } })).status).toBe(200);
    } finally {
      await r.close();
    }
  }, 120_000);

  it('OWN-D148-AC-02 [api] the leak test: with the project archived, every registered read is asked (the plan models, the lists, the single reads, search, the lookups) and neither its key, its title, its Epic nor any text it holds is in an answer; what it holds reads as unknown; only projects.list and projects.get with the archived parameter show it; the change history keeps its record', async () => {
    // the plan fixture, with room for the several hundred reads of this test in one minute
    const db = await createTestDb('arch02');
    const r = await refApp({ db, env: { PP_RATE_GLOBAL_PER_MIN: '6000' } });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      const w = await world(r);
      const leaks = (text: string): string[] => [WORD, EPIC.toLowerCase(), 'xyl-8'].filter((word) => text.toLowerCase().includes(word));
      /**
       * An answer as text, without what only repeats the question: the path asked (`instance` of a problem), the filters and the search terms. The list of
       * projects a calendar window is for is left out of the id check: it keeps the id of an archived project, as it keeps the id of a deleted one.
       */
      const answer = (body: Json): { text: string; ids: string } => {
        const copy = structuredClone(body ?? {}) as Json;
        delete copy.instance;
        if (copy.meta) delete copy.meta.filters;
        if (copy.data && typeof copy.data === 'object' && !Array.isArray(copy.data)) delete copy.data.terms;
        const text = JSON.stringify(copy);
        return { text, ids: text.replace(/"projectIds":\[[^\]]*\]/g, '') };
      };
      const every = 'milestones,tasks,assignments,dependencies,waits,attachments,goals,group,people,counts,calc';
      const lifecycles = 'proposed,active,paused,complete,deferred,cancelled';

      // what each read is asked with, besides its path: enough to make it answer with everything it has
      const QUERIES: Record<string, Record<string, string>[]> = {
        'people.list': [{ include: 'counts', limit: '200' }],
        'projects.list': [{ lifecycle: lifecycles, expand: every }, { inPlan: 'true', limit: '200' }, { q: WORD }, { groupId: w.group.id, lifecycle: lifecycles }, { goalId: w.goal.id, lifecycle: lifecycles }, { personId: w.person.id, lifecycle: lifecycles }, { externalRef: `jira:${EPIC.toLowerCase()}`, lifecycle: lifecycles }, { tag: WORD, lifecycle: lifecycles }, { includeDeleted: 'true', lifecycle: lifecycles, limit: '200' }, { sort: 'planOrder', limit: '200' }],
        'projects.get': [{ expand: every }, {}],
        'milestones.query': [{ limit: '200', kind: 'milestone,deadline' }],
        'tasks.query': [{ limit: '200' }, { externalRef: 'jira:xyl-8' }],
        'assignments.query': [{ limit: '200' }, { personId: w.person.id }],
        'dependencies.query': [{ limit: '200' }, { targetProjectId: w.archived.id }],
        'waits.query': [{ limit: '200' }],
        'lookup.externalRef': [{ system: 'jira' }, { system: 'jira', key: EPIC }, { system: 'jira', key: 'XYL-8' }, { system: 'jira', includeDeleted: 'true' }],
        'lookup.reference': [{}, { kinds: 'goals,groups,events' }],
        'plan.roadmap': [{ include: 'events,deadlines,people,milestones,notes,dependencies', detailProjects: 'harbour-works' }, { q: WORD }, { projectId: KEY }, { group: w.group.id }],
        'plan.load': [{ detail: 'matrix' }, { detail: 'cells' }, { person: w.person.id }],
        'plan.dependencyTracker': [{}, { projectId: 'harbour-works' }],
        'plan.finishBy': [{ date: '2027-06-30' }],
        'plan.health': [{ itemsPerCheck: '50' }],
        'plan.scheduleNotes': [{ limit: '200' }],
        'plan.person': [{ include: 'capacity,assignments,load' }, {}],
        'plan.goals': [{}, { q: WORD }],
        'plan.projects': [{}, { lifecycle: 'active' }, { q: WORD }],
        'search.query': [{ q: WORD }, { q: 'rollout' }, { q: EPIC }, { q: 'XYL-8' }, { q: KEY }, { q: 'harbour', limit: '100' }],
        'guide.get': [{}],
      };
      // not asked, each for its reason; a read that is added to the registry and named in neither list fails the test
      const NOT_ASKED: Record<string, string> = {
        'system.live': 'holds no plan data', 'system.ready': 'holds no plan data', 'system.backupStatus': 'holds no plan data (session only)', 'system.status': 'the owner\'s alone, so not in the walk of the other roles: asked by itself below', 'auth.session': 'holds no plan data',
        'trash.get': 'the owner\'s alone, and of a record in the trash; an archived project that is not deleted is unknown to it (trash-permanent.test.ts)',
        'changes.preview': 'not a read of stored data: it answers for the operations it is sent (previewed below)',
        'changes.list': 'the history is a record', 'changes.feed': 'the history is a record', 'changes.get': 'the history is a record', 'audit.query': 'the history is a record', 'audit.get': 'the history is a record',
      };
      const reads = PRODUCTION_OPERATIONS.filter((operation) => !operation.mutating);
      expect(Object.keys(NOT_ASKED).filter((name) => !reads.some((operation) => operation.name === name))).toEqual([]);

      const PATHS: Record<string, { seen: string; held: string[] }> = {
        projectRef: { seen: 'harbour-works', held: [KEY, w.archived.id] },
        personId: { seen: w.person.id, held: [] }, goalId: { seen: w.goal.id, held: [] }, groupId: { seen: w.group.id, held: [] }, eventId: { seen: w.event.id, held: [] },
        milestoneId: { seen: w.seen.milestone.id, held: [w.held.milestone.id] }, taskId: { seen: w.seen.task.id, held: [w.held.task.id] }, waitId: { seen: w.seen.wait.id, held: [w.held.wait.id] },
        assignmentId: { seen: w.seen.assignment.id, held: [w.held.assignment.id] }, dependencyId: { seen: w.seen.onArchived.id, held: [w.held.dependency.id] }, attachmentId: { seen: w.seen.attachment.id, held: [w.held.attachment.id] },
      };
      const urlOf = (operation: OperationDef, pick: (name: string) => string): string => operation.rest.path.replace(/\{(\w+)\}/g, (_match, name: string) => {
        if (!PATHS[name]) throw new Error(`${operation.name}: the leak test knows no value for the path parameter ${name}`);
        return pick(name);
      });
      const paramsOf = (operation: OperationDef): string[] => [...operation.rest.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string);

      const walk = async (headers: Record<string, string> | undefined, expectLeak: boolean): Promise<{ asked: number; found: string[] }> => {
        const found: string[] = [];
        let asked = 0;
        for (const operation of reads) {
          if (NOT_ASKED[operation.name]) continue;
          expect(operation.rest.method, `${operation.name} is a read the leak test does not know how to ask`).toBe('GET');
          const variants = QUERIES[operation.name] ?? [{}];
          const compact = Object.hasOwn(operation.input.query?.shape ?? {}, 'compact') ? [{ ...variants[0], compact: 'true' }] : [];
          for (const query of [...variants, ...compact]) {
            const response = await r.call('GET', urlOf(operation, (name) => PATHS[name]?.seen ?? ''), { query, ...(headers ? { headers } : {}) });
            asked += 1;
            expect(response.status, `${operation.name} ${JSON.stringify(query)} ${JSON.stringify(response.body).slice(0, 300)}`).toBe(200);
            const { text, ids } = answer(response.body as Json);
            if (leaks(text).length > 0) found.push(`${operation.name} ${JSON.stringify(query)}: ${leaks(text).join(', ')}`);
            if (ids.includes(w.archived.id)) found.push(`${operation.name} ${JSON.stringify(query)}: the id`);
          }
          // the archived project itself, and each thing it holds, asked for by its own key or id: unknown
          for (const name of paramsOf(operation)) {
            for (const held of PATHS[name]?.held ?? []) {
              const response = await r.call('GET', urlOf(operation, (other) => (other === name ? held : PATHS[other]?.seen ?? '')), { query: (QUERIES[operation.name] ?? [{}])[0] ?? {}, ...(headers ? { headers } : {}) });
              asked += 1;
              if (!expectLeak) {
                expect(response.status, `${operation.name} of the archived ${name}`).toBe(404);
                expect(response.body).toMatchObject({ code: 'not_found', detail: 'No such resource.' });
              }
              if (leaks(answer(response.body as Json).text).length > 0) found.push(`${operation.name} of the archived ${name}`);
            }
          }
        }
        return { asked, found };
      };

      // the test finds the project while it is in the plan (so that it can find a leak), in many reads
      const open = await walk(undefined, true);
      expect(open.found.length).toBeGreaterThan(40);
      for (const name of ['plan.roadmap', 'plan.load', 'plan.person', 'plan.projects', 'plan.summary', 'plan.dependencyTracker', 'plan.goals', 'plan.quarters', 'plan.events', 'plan.health', 'plan.project', 'projects.list', 'projects.get', 'search.query', 'lookup.externalRef', 'milestones.query', 'tasks.query', 'assignments.query', 'dependencies.query', 'waits.query', 'dependencies.get', 'dependencies.list']) {
        expect(open.found.some((line) => line.startsWith(`${name} `)), `${name} shows the project while it is in the plan`).toBe(true);
      }

      // archived: nothing, for the owner, a planner, a viewer and the token
      expect((await archive(r, w)).status).toBe(200);
      for (const headers of [undefined, asPlanner([]), AS_VIEWER]) {
        const closed = await walk(headers, false);
        expect(closed.found, JSON.stringify(headers ?? 'owner')).toEqual([]);
        expect(closed.asked).toBeGreaterThan(120);
      }

      // the state of the server (OWN-D158): how many records there are and no word of any
      const status = answer((await r.call('GET', '/system/status')).body as Json);
      expect([leaks(status.text), status.ids.includes(w.archived.id), status.text.includes('projects')]).toEqual([[], false, true]);

      // the dependency of the project in the plan that waited on it: still open, named "Archived project", its target not shown
      const waiting = await ok(r.call('GET', `/dependencies/${w.seen.onArchived.id}`), 200);
      expect(waiting).toMatchObject({ title: 'Archived project', status: 'open', target: { archived: true }, version: w.seen.onArchived.version });
      expect(((await r.db.collection('dependencies').findOne({ _id: w.seen.onArchived.id })) as unknown as Json).title).toBe(TITLE); // as stored: nothing was rewritten
      const embedded = (await ok(r.call('GET', '/projects/harbour-works', { query: { expand: 'dependencies' } }), 200)).dependencies as Json[];
      expect(embedded.find((row) => row.id === w.seen.onArchived.id)).toMatchObject({ title: 'Archived project', target: { archived: true } });
      const roadmap = await ok(r.call('GET', '/plan/roadmap', { query: { include: 'dependencies', detailProjects: 'harbour-works' } }), 200);
      expect(deep(roadmap, (node) => node.id === w.seen.onArchived.id && 'landsLate' in node)).toMatchObject([{ title: 'Archived project', target: { projectId: null, milestoneId: null, archived: true }, landsLate: false }]);

      // asked for: the list and the single read, and nothing else
      const listed = (await ok(r.call('GET', '/projects', { query: { archived: 'include', lifecycle: lifecycles, limit: '200' } }), 200)) as unknown as Json[];
      expect(listed.find((row) => row.id === w.archived.id)).toMatchObject({ key: KEY, title: TITLE, archived: true });
      expect(listed.filter((row) => row.archived).map((row) => row.key)).toEqual([KEY]);
      expect(listed.length).toBe(((await ok(r.call('GET', '/projects', { query: { lifecycle: lifecycles, limit: '200' } }), 200)) as unknown as Json[]).length + 1);
      expect(((await ok(r.call('GET', '/projects', { query: { archived: 'only', lifecycle: lifecycles } }), 200)) as unknown as Json[]).map((row) => row.key)).toEqual([KEY]);
      expect(((await ok(r.call('GET', '/projects', { query: { archived: 'exclude', q: WORD } }), 200)) as unknown as Json[])).toEqual([]);
      expect((await r.call('GET', '/projects', { query: { archived: 'yes' } })).status).toBe(422);
      const one = await r.call('GET', `/projects/${KEY}`, { query: { archived: 'include', expand: 'milestones,tasks,waits,assignments,dependencies,attachments,counts,calc' } });
      expect(one.status).toBe(200);
      expect(one.body.data).toMatchObject({ id: w.archived.id, archived: true, title: TITLE, calc: { schedule: null }, counts: { assignments: 1, waits: 1 } });
      expect(one.body.data.tasks.map((task: Json) => task.name)).toEqual([`${WORD} task`]);
      expect((await r.call('GET', `/projects/${KEY}`, { query: { archived: 'exclude' } })).status).toBe(404);
      expect((await r.call('GET', `/projects/${KEY}`, { query: { includeDeleted: 'true' } })).status).toBe(404);
      // the parameter opens nothing a caller could not read before: a viewer still reads no internal field
      const viewer = await r.call('GET', `/projects/${KEY}`, { query: { archived: 'include' }, headers: AS_VIEWER });
      expect(viewer.status).toBe(200);
      expect(viewer.body.data).not.toHaveProperty('healthNote');

      // the history keeps what happened to it
      const history = (await ok(r.call('GET', '/changes', { query: { limit: '100', sort: '-at' } }), 200)) as unknown as Json[];
      expect(history.some((set) => (set.entities as Json[]).some((entity) => entity.entityType === 'projects' && entity.entityId === w.archived.id && entity.action === 'update'))).toBe(true);
      const feed = await r.call('GET', '/changes/feed', { query: { after: 'start', projectId: w.archived.id, limit: '100', includeOwn: 'true' } });
      expect(feed.status, JSON.stringify(feed.body)).toBe(200);
      expect(JSON.stringify(feed.body)).toContain(TITLE);
      expect(JSON.stringify(feed.body)).toContain('/archived');

      // unarchived: everything is back as it was
      expect((await unarchive(r, w)).status).toBe(200);
      const back = await walk(undefined, true);
      expect(back.found).toEqual(open.found);
      expect(await ok(r.call('GET', `/dependencies/${w.seen.onArchived.id}`), 200)).toMatchObject({ title: TITLE, target: { projectId: w.archived.id, milestoneId: w.held.milestone.id } });
    } finally {
      await r.close();
    }
  }, 300_000);

  it('OWN-D148-AC-03 [api] the engine never schedules or loads an archived project: the load of every person, the End date of every other project, the tracker and the plan health are what they are with the project deleted, and what they were is back after unarchive; the one place is planOf', async () => {
    const r = await fixtureApp('arch03');
    try {
      const w = await world(r);
      const read = async () => {
        const load = await ok(r.call('GET', '/plan/load', { query: { detail: 'cells' } }), 200);
        const projects = (await ok(r.call('GET', '/plan/projects'), 200)) as Json;
        const rows = (Array.isArray(projects) ? projects : (projects.projects ?? projects.rows)) as Json[];
        const tracker = await ok(r.call('GET', '/plan/dependency-tracker'), 200);
        const health = await ok(r.call('GET', '/plan/health'), 200);
        const summary = await ok(r.call('GET', '/plan/summary'), 200);
        return { load, schedules: Object.fromEntries(rows.map((row) => [row.key ?? row.project?.key, row.schedule ?? row.finish ?? null])), tracker: tracker.counts, trackerStates: (tracker.groups as Json[]).map((group) => [group.state, group.rows.length]), health, summary: { counts: summary.counts ?? null, lifecycle: summary.lifecycle ?? null } };
      };
      const personRow = (load: Json): Json => ((load.people ?? load.rows) as Json[]).find((row) => row.personId === w.person.id || row.id === w.person.id) as Json;

      const open = await read();
      expect(Object.keys(open.schedules)).toContain(KEY);

      expect((await archive(r, w)).status).toBe(200);
      const archived = await read();
      expect(Object.keys(archived.schedules)).not.toContain(KEY);
      expect(JSON.stringify(personRow(archived.load))).not.toBe(JSON.stringify(personRow(open.load))); // 40% of Avery no longer counts
      // the stored plan still holds it; the plan the engine is given does not, nor what it holds
      const stored = await loadPlanDocs(OWNER_PRINCIPAL.access, r.db);
      const plan = planOf(stored);
      expect(stored.projects.some((project) => project._id === w.archived.id)).toBe(true);
      for (const name of ['projects', 'milestones', 'tasks', 'assignments', 'dependencies', 'waits'] as const) {
        expect(plan.docs[name].some((doc) => doc._id === w.archived.id || doc.projectId === w.archived.id), name).toBe(false);
        expect(plan.docs[name].length, name).toBe(stored[name].length - 1);
      }
      expect([...plan.archivedTargets]).toEqual([w.seen.onArchived.id]);
      expect(plan.docs.dependencies.find((doc) => doc._id === w.seen.onArchived.id)).toMatchObject({ title: 'Archived project', target: null });
      expect(planOf(plan.docs).docs).toBe(plan.docs); // a plan with no archived project is returned as it is

      expect((await unarchive(r, w)).status).toBe(200);
      // as it was, but for the version of the project itself (two writes later)
      const unversioned = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, inner: unknown) => (/version$/i.test(key) ? undefined : inner)));
      expect(unversioned(await read())).toEqual(unversioned(open));

      // the same plan with the project deleted instead
      expect((await r.call('DELETE', `/projects/${KEY}`, { ifMatch: await versionOf(r, w.archived.id) })).status).toBe(200);
      const deleted = await read();
      expect(archived.load).toEqual(deleted.load);
      expect(archived.schedules).toEqual(deleted.schedules);
      expect(archived.tracker).toEqual(deleted.tracker);
      expect(archived.trackerStates).toEqual(deleted.trackerStates);
      // the checks are the same; the dependency that waits on the project is named by its title there, which reads "Archived project" while it is archived
      expect(archived.health).toEqual(JSON.parse(JSON.stringify(deleted.health).replaceAll(TITLE, 'Archived project')));
      expect(archived.summary).toEqual(deleted.summary);
      expect(Object.keys(deleted.schedules).length).toBeGreaterThan(3);
    } finally {
      await r.close();
    }
  }, 120_000);

  it('OWN-D148-AC-04 [api] nothing is written into an archived project: its own fields, its key, its lifecycle and everything it holds are refused with project.archived by the change-set operations and by the project routes, and read as unknown by the routes of what it holds; delete and restore work; a deleted archived project comes back archived', async () => {
    const r = await fixtureApp('arch04');
    try {
      const w = await world(r);
      expect((await archive(r, w)).status).toBe(200);
      const version = await versionOf(r, w.archived.id);
      const before = await r.db.collection('changeSets').countDocuments({});
      const refusal = { code: 'validation', status: 422 };
      const MESSAGE = 'This project is archived. An owner can unarchive it in Settings.';

      // the project's own routes
      for (const [method, url, body] of [
        ['PATCH', `/projects/${w.archived.id}`, { title: 'Renamed' }], ['PATCH', `/projects/${w.archived.id}`, { startDate: '2027-01-04' }], ['PATCH', `/projects/${w.archived.id}`, {}],
        ['POST', `/projects/${w.archived.id}/rename-key`, { key: 'another-key' }], ['POST', `/projects/${w.archived.id}/pause`, {}], ['POST', `/projects/${w.archived.id}/complete`, {}], ['POST', `/projects/${w.archived.id}/activate`, {}],
      ] as const) {
        const refused = await r.call(method, url, { ifMatch: version, body });
        expect(refused.body, `${method} ${url}`).toMatchObject(refusal);
        expect(codes(refused.body), `${method} ${url}`).toEqual(['project.archived']);
        expect(refused.body.errors[0].message).toBe(MESSAGE);
        expect(JSON.stringify(refused.body).toLowerCase()).not.toContain(WORD);
      }
      // the routes of what it holds: the project is unknown there
      for (const [method, url, body] of [
        ['POST', `/projects/${KEY}/tasks`, { name: 'New task' }], ['POST', `/projects/${KEY}/milestones`, { name: 'New milestone' }], ['POST', `/projects/${KEY}/waits`, { name: 'New wait', startDate: '2027-01-11', days: 2 }],
        ['POST', `/projects/${KEY}/dependencies`, { type: 'decision', title: 'New' }], ['POST', `/projects/${KEY}/attachments`, { title: 'New', url: 'https://example.test/x', kind: 'link' }],
        ['PUT', `/projects/${KEY}/assignments`, { personId: w.person.id, allocationPercent: 10 }],
        ['PATCH', `/tasks/${w.held.task.id}`, { name: 'Renamed' }], ['POST', `/tasks/${w.held.task.id}/status`, { status: 'done' }], ['DELETE', `/tasks/${w.held.task.id}`, undefined],
        ['PATCH', `/milestones/${w.held.milestone.id}`, { name: 'Renamed' }], ['POST', `/milestones/${w.held.milestone.id}/status`, { status: 'done' }],
        ['PATCH', `/waits/${w.held.wait.id}`, { days: 9 }], ['PATCH', `/assignments/${w.held.assignment.id}`, { allocationPercent: 90 }], ['DELETE', `/assignments/${w.held.assignment.id}`, undefined],
        ['PATCH', `/dependencies/${w.held.dependency.id}`, { title: 'Renamed' }], ['POST', `/dependencies/${w.held.dependency.id}/resolve`, {}], ['PATCH', `/attachments/${w.held.attachment.id}`, { title: 'Renamed' }],
        ['POST', '/external-refs', { entityType: 'tasks', id: w.held.task.id, action: 'set', system: 'jira', key: 'NEW-1' }],
      ] as const) {
        const refused = await r.call(method, url, { ifMatch: 1, ...(body ? { body } : {}) });
        expect(refused.status, `${method} ${url} ${JSON.stringify(refused.body)}`).toBe(404);
        expect(refused.body, `${method} ${url}`).toMatchObject({ code: 'not_found', detail: 'No such resource.' }); // the service's answer, not that of a route that does not exist
      }
      // a change set (the bulk edit, the connector's apply_changes) names records by id: every operation into the project is refused in plain words
      const operations = [
        { op: 'update', entity: 'projects', id: w.archived.id, expectedVersion: version, data: { title: 'Renamed' } },
        { op: 'update', entity: 'tasks', id: w.held.task.id, expectedVersion: w.held.task.version, data: { name: 'Renamed' } },
        { op: 'delete', entity: 'tasks', id: w.held.task.id, expectedVersion: w.held.task.version },
        { op: 'create', entity: 'tasks', data: { projectId: w.archived.id, name: 'New task' } },
        { op: 'create', entity: 'milestones', data: { projectId: w.archived.id, name: 'New milestone' } },
        { op: 'create', entity: 'waits', data: { projectId: w.archived.id, name: 'New wait', startDate: '2027-01-11', days: 2 } },
        { op: 'create', entity: 'assignments', data: { projectId: w.archived.id, personId: w.person.id, allocationPercent: 5 } },
        { op: 'update', entity: 'assignments', id: w.held.assignment.id, expectedVersion: w.held.assignment.version, data: { allocationPercent: 90 } },
        { op: 'update', entity: 'dependencies', id: w.held.dependency.id, expectedVersion: w.held.dependency.version, data: { status: 'resolved' } },
        { op: 'update', entity: 'waits', id: w.held.wait.id, expectedVersion: w.held.wait.version, data: { days: 9 } },
        { op: 'update', entity: 'milestones', id: w.held.milestone.id, expectedVersion: w.held.milestone.version, data: { status: 'done' } },
        { op: 'create', entity: 'attachments', data: { projectId: w.archived.id, title: 'New', url: 'https://example.test/x', kind: 'link' } },
      ];
      for (const operation of operations) {
        const refused = await r.call('POST', '/changes', { body: { operations: [operation] } });
        expect(refused.body, JSON.stringify(operation)).toMatchObject(refusal);
        expect(codes(refused.body), JSON.stringify(operation)).toEqual(['project.archived']);
        const preview = await ok(r.call('POST', '/changes/preview', { body: { operations: [operation] } }), 200);
        expect(preview, JSON.stringify(operation)).toMatchObject({ valid: false, errors: [{ code: 'project.archived', message: MESSAGE }], impact: null });
      }
      // a change set that also touches a project in the plan is refused whole
      const mixed = await r.call('POST', '/changes', { body: { operations: [{ op: 'update', entity: 'tasks', id: w.seen.task.id, expectedVersion: w.seen.task.version, data: { name: 'Harbour task renamed' } }, operations[1]] } });
      expect(codes(mixed.body)).toEqual(['project.archived']);
      expect(((await r.db.collection('tasks').findOne({ _id: w.seen.task.id })) as unknown as Json).name).toBe('harbour task');
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(before);
      expect(await versionOf(r, w.archived.id)).toBe(version);

      // a write to another project that names it: a new dependency on it is accepted as one on a project the plan does not have (as for a deleted project)
      const onIt = await r.call('POST', '/projects/quay-repairs/dependencies', { body: { type: 'project', title: 'Quay waits', target: { projectId: w.archived.id, milestoneId: null } } });
      expect(onIt.status, JSON.stringify(onIt.body)).toBe(201);
      expect(onIt.body.warnings.map((warning: Json) => warning.code)).toContain('dependency.target_unresolved');
      expect(onIt.body.data).toMatchObject({ title: 'Archived project', target: { archived: true } });
      // its plan name is free for a project in the plan; unarchive is then refused until one of the two is renamed
      const twin = await makeProject(r, { key: 'twin-rollout', title: TITLE, lifecycle: 'active' });
      const clash = await unarchive(r, w);
      expect(clash.status).toBe(422);
      expect(codes(clash.body)).toEqual(['project.plan_name_duplicate']);
      expect((await r.call('PATCH', '/projects/twin-rollout', { ifMatch: twin.version, body: { title: 'Twin Rollout' } })).status).toBe(200);
      // its key stays taken
      expect(codes((await r.call('POST', '/projects', { body: { key: KEY, title: 'Second' } })).body)).toEqual(['project.key_duplicate']);

      // delete works on an archived project, it is in Trash, and restore brings it back archived
      const removed = await r.call('DELETE', `/projects/${KEY}`, { ifMatch: version });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      const trash = (await ok(r.call('GET', '/projects', { query: { includeDeleted: 'true', archived: 'include', lifecycle: 'proposed,active,paused,complete,deferred,cancelled', limit: '200' } }), 200)) as unknown as Json[];
      expect(trash.find((row) => row.id === w.archived.id)).toMatchObject({ archived: true });
      expect(trash.find((row) => row.id === w.archived.id)?.deletedAt).not.toBeNull();
      const restored = await r.call('POST', `/projects/${w.archived.id}/restore`, { body: {} });
      expect(restored.status, JSON.stringify(restored.body)).toBe(200);
      expect(restored.body.data).toMatchObject({ archived: true, deletedAt: null });
      expect((await r.call('GET', `/projects/${KEY}`)).status).toBe(404);
      expect((await unarchive(r, w)).status).toBe(200);
      expect((await r.call('PATCH', `/tasks/${w.held.task.id}`, { ifMatch: w.held.task.version, body: { name: `${WORD} task renamed` } })).status).toBe(200);
    } finally {
      await r.close();
    }
  }, 120_000);

  it('OWN-D148-AC-05 [api] undo of an archive brings the project back and undo of an unarchive archives it again, each as one change set, and both can be redone; an undo that would write into an archived project is blocked with project.archived; only the owner undoes or redoes one', async () => {
    const r = await fixtureApp('arch05');
    try {
      const w = await world(r);
      const state = async (): Promise<boolean> => ((await r.db.collection('projects').findOne({ _id: w.archived.id })) as unknown as Json).archived as boolean;
      const edit = await r.call('PATCH', `/tasks/${w.held.task.id}`, { ifMatch: w.held.task.version, body: { name: `${WORD} task again` } });
      expect(edit.status).toBe(200);

      const archived = await archive(r, w);
      const id = archived.body.changeSetId as string;
      // a change inside the project cannot be undone while it is archived
      const blocked = await r.call('POST', `/changes/${edit.body.changeSetId}/undo`, { body: {} });
      expect(blocked.status).toBe(409);
      expect(blocked.body).toMatchObject({ code: 'undo_blocked', errors: [{ code: 'project.archived' }], blockers: [{ entityType: 'tasks', entityId: w.held.task.id, code: 'project.archived' }] });
      expect(((await r.db.collection('tasks').findOne({ _id: w.held.task.id })) as unknown as Json).name).toBe(`${WORD} task again`);

      // undo of the archive: not by a planner or a viewer
      for (const headers of [asPlanner([w.archived.id]), AS_VIEWER]) expect((await r.call('POST', `/changes/${id}/undo`, { body: {}, headers })).status).toBe(403);
      expect(await state()).toBe(true);
      const undone = await r.call('POST', `/changes/${id}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(await state()).toBe(false);
      expect((await r.call('GET', `/projects/${KEY}`)).status).toBe(200);
      expect((await r.db.collection('auditLog').find({ changeSetId: undone.body.changeSetId }).toArray()).map((record) => [record.entityType, record.action, record.diff])).toEqual([['projects', 'update', [{ path: '/archived', before: true, after: false }]]]);
      expect(((await r.db.collection('changeSets').findOne({ _id: undone.body.changeSetId as never })) as unknown as Json).undoes).toBe(id);

      // redo archives again
      for (const headers of [asPlanner([w.archived.id]), AS_VIEWER]) expect((await r.call('POST', `/changes/${id}/redo`, { body: {}, headers })).status).toBe(403);
      const redone = await r.call('POST', `/changes/${id}/redo`, { body: {} });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      expect(await state()).toBe(true);
      expect((await r.call('GET', `/projects/${KEY}`)).status).toBe(404);

      // unarchive, and its undo and redo
      const back = await unarchive(r, w);
      expect(await state()).toBe(false);
      const again = await r.call('POST', `/changes/${back.body.changeSetId}/undo`, { body: {} });
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      expect(await state()).toBe(true);
      expect((await r.call('GET', '/plan/projects')).body.data).not.toEqual(expect.arrayContaining([expect.objectContaining({ key: KEY })]));
      const forth = await r.call('POST', `/changes/${back.body.changeSetId}/redo`, { body: {} });
      expect(forth.status, JSON.stringify(forth.body)).toBe(201);
      expect(await state()).toBe(false);
      // with the project back in the plan, the change inside it can be undone
      expect((await r.call('POST', `/changes/${edit.body.changeSetId}/undo`, { body: {} })).status).toBe(201);
      expect(((await r.db.collection('tasks').findOne({ _id: w.held.task.id })) as unknown as Json).name).toBe(`${WORD} task`);
    } finally {
      await r.close();
    }
  }, 120_000);

  it('OWN-D148-AC-06 [api] a dependency that waits on an archived project is in the tracker as one on a project the plan does not have: not late, not counted as late, named "Archived project"; before the archive the same row landed late', async () => {
    const r = await fixtureApp('arch06');
    try {
      const w = await world(r);
      const rowOf = async (): Promise<{ group: Json; row: Json }> => {
        const tracker = await ok(r.call('GET', '/plan/dependency-tracker', { query: { projectId: 'harbour-works' } }), 200);
        for (const group of tracker.groups as Json[]) for (const row of group.rows as Json[]) if (row.dependencyId === w.seen.onArchived.id) return { group, row };
        throw new Error('the dependency is not in the tracker');
      };
      // needed 2026-11-02, delivered by a milestone dated 2027-02-01: late
      const open = await rowOf();
      expect(open.group.name).toBe(TITLE);
      expect(open.row.landsLate).toBe(true);
      expect(open.row.notes.join(' ')).toContain('Lands late for Harbour Works');

      expect((await archive(r, w)).status).toBe(200);
      const closed = await rowOf();
      expect(closed.group.name).toBe('Archived project');
      expect(closed.row.landsLate).toBe(false);
      expect(closed.row.notes).toEqual(['Names a project the plan does not have']);
      expect(closed.row.close).toBe('');
      expect(JSON.stringify(closed).toLowerCase()).not.toContain(WORD);
      expect(JSON.stringify(closed)).not.toContain(w.archived.id);
      // the project page of the project that waits says the same
      const page = await ok(r.call('GET', '/plan/projects/harbour-works'), 200);
      const onPage = (page.dependencies as Json[]).find((row) => row.dependencyId === w.seen.onArchived.id) as Json;
      expect(onPage).toMatchObject({ landsLate: false, notes: ['Names a project the plan does not have'] });
      // it stays open: the owner may resolve it or point it elsewhere
      const resolved = await r.call('POST', `/dependencies/${w.seen.onArchived.id}/resolve`, { ifMatch: w.seen.onArchived.version, body: {} });
      expect(resolved.status).toBe(200);
      expect(((await r.db.collection('dependencies').findOne({ _id: w.seen.onArchived.id })) as unknown as Json)).toMatchObject({ status: 'resolved', title: TITLE, target: { projectId: w.archived.id } });
    } finally {
      await r.close();
    }
  }, 120_000);

  it('OWN-D148-AC-07 [api] a group and a goal that an archived project still uses cannot be deleted, and the refusal counts it without naming it (the count "in all" of Settings, Groups agrees); the open assignments of a person and the plan-name rule leave it out', async () => {
    const r = await fixtureApp('arch07');
    try {
      const w = await world(r);
      const holderVersion = await versionOf(r, w.holder.id);
      expect((await r.call('PATCH', '/projects/harbour-works', { ifMatch: holderVersion, body: { groupId: null } })).status).toBe(200);
      const open = ((await ok(r.call('GET', '/people', { query: { include: 'counts', limit: '200' } }), 200)) as unknown as Json[]).find((row) => row.id === w.person.id)?.openAssignments as number;
      expect((await archive(r, w)).status).toBe(200);

      // the archived project is the only one in the group: "0 in plan / 1 in all", and the server refuses the delete
      const inApp = (await ok(r.call('GET', '/projects', { query: { groupId: w.group.id, lifecycle: 'proposed,active,paused,complete,deferred,cancelled' } }), 200)) as unknown as Json[];
      const inAll = (await ok(r.call('GET', '/projects', { query: { groupId: w.group.id, archived: 'include', lifecycle: 'proposed,active,paused,complete,deferred,cancelled' } }), 200)) as unknown as Json[];
      expect([inApp.length, inAll.length]).toEqual([0, 1]);
      for (const [url, version] of [[`/groups/${w.group.id}`, w.group.version], [`/goals/${w.goal.id}`, w.goal.version]] as const) {
        const refused = await r.call('DELETE', url, { ifMatch: version });
        expect(refused.status, url).toBe(409);
        expect(refused.body, url).toMatchObject({ code: 'in_use', referenceCount: 1, references: [{ entityType: 'projects', id: w.archived.id, title: 'Archived project' }] });
        expect(JSON.stringify(refused.body).toLowerCase()).not.toContain(WORD);
      }
      expect(((await ok(r.call('GET', '/people', { query: { include: 'counts', limit: '200' } }), 200)) as unknown as Json[]).find((row) => row.id === w.person.id)?.openAssignments).toBe(open - 1);
      // a person made inactive: the warning names the plan projects that lose them, not the archived one
      const person = await ok(r.call('GET', `/people/${w.person.id}`), 200);
      const inactive = await r.call('PATCH', `/people/${w.person.id}`, { ifMatch: person.version, body: { active: false } });
      expect(inactive.status).toBe(200);
      expect(JSON.stringify(inactive.body.warnings).toLowerCase()).not.toContain(WORD);

      // once the project is unarchived and moved out, the group can go
      expect((await unarchive(r, w)).status).toBe(200);
      expect((await r.call('PATCH', `/projects/${KEY}`, { ifMatch: await versionOf(r, w.archived.id), body: { groupId: null } })).status).toBe(200);
      expect((await r.call('DELETE', `/groups/${w.group.id}`, { ifMatch: w.group.version })).status).toBe(200);
    } finally {
      await r.close();
    }
  }, 120_000);
});
