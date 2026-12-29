// OWN-D178 (2026-12-29): the change list says how a project's lifecycle and its archived value changed (API-142, `expand=labels`), over REST and the
// connector and for changes that are stored already; and a deferred project is cancelled with a closure date only (DM-203, section 21.1, API-091).
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { fixtureApp, fixtureId, makeProject } from '../support/projects.ts';
import type { Made } from '../support/projects.ts';
import { startHarness } from '../p12/harness.ts';

afterAll(dropTestDbs);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/** From the database: `projects.get` does not give an archived project. */
const versionOf = async (r: Ref, key: string): Promise<number> => ((await r.db.collection('projects').findOne({ key })) as unknown as Json).version as number;
const good = async (call: ReturnType<Ref['call']>): Promise<Json> => {
  const made = await call;
  expect([200, 201], JSON.stringify(made.body)).toContain(made.status);
  return made.body as Json;
};
/** The project's entry in one change set, as `changes.get` gives it; `changes.list` must give the same. */
async function entryOf(r: Ref, changeSetId: string, projectId: string): Promise<Json> {
  const one = (await good(r.call('GET', `/changes/${changeSetId}`, { query: { expand: 'labels' } }))).data as Json;
  const row = ((await good(r.call('GET', '/changes', { query: { expand: 'labels', limit: '50' } }))).data as Json[]).find((set) => set.id === changeSetId) as Json;
  const entry = (one.entities as Json[]).find((entity) => entity.entityId === projectId) as Json;
  expect((row.entities as Json[]).find((entity) => entity.entityId === projectId)).toEqual(entry);
  return entry;
}
const act = async (r: Ref, made: Made, action: string, body: Json = {}): Promise<string> => String((await good(r.call('POST', `/projects/${made.key}/${action}`, { ifMatch: await versionOf(r, made.key), body }))).changeSetId);
const turn = (entry: Json): Json => ({ ...('lifecycle' in entry ? { lifecycle: entry.lifecycle } : {}), ...('archived' in entry ? { archived: entry.archived } : {}) });

/** What a deferred project that was cancelled with no closure date left behind before OWN-D178: the closure dropped, in the project, the audit and the feed. */
async function cancelledTheOldWay(r: Ref, made: Made): Promise<string> {
  await act(r, made, 'defer', { date: '2026-12-01', outcome: 'Next year.' });
  const id = await act(r, made, 'cancel', { date: '2026-12-02' });
  const deferred = { date: '2026-12-01', outcome: 'Next year.', kind: 'deferred', previousRank: null };
  await r.db.collection('projects').updateOne({ _id: made.id as never }, { $set: { closure: null } });
  await r.db.collection('auditLog').updateOne({ changeSetId: id, entityId: made.id }, { $set: { diff: [{ path: '/closure', before: deferred, after: null }, { path: '/lifecycle', before: 'deferred', after: 'cancelled' }] } });
  await r.db.collection('changeSets').updateOne({ _id: id as never }, { $set: { 'operations.0.data': { lifecycle: 'cancelled' } } });
  await r.db.collection('changeFeed').updateOne({ changeSetId: id }, { $set: { 'entities.$[of].changedPaths': ['/closure', '/lifecycle'] } }, { arrayFilters: [{ 'of.entityId': made.id }] });
  return id;
}

describe('the lifecycle and the archived value of a project change (OWN-D178)', () => {
  it('OWN-D178-AC-09 [api] archive, unarchive, close, reopen, undo and redo each give the value before and after, on changes.list and changes.get; another change of a project, and a create, give neither', async () => {
    const r = await refApp({ label: 'own178ways' });
    try {
      const made = await makeProject(r, { title: 'Larch', lifecycle: 'active' });
      const first = ((await good(r.call('GET', '/changes', { query: { limit: '1' } }))).data as Json[])[0]?.id as string;
      expect(turn(await entryOf(r, first, made.id))).toEqual({});

      const archive = await act(r, made, 'archive');
      expect(turn(await entryOf(r, archive, made.id))).toEqual({ archived: { before: false, after: true } });
      expect(turn(await entryOf(r, await act(r, made, 'unarchive'), made.id))).toEqual({ archived: { before: true, after: false } });

      const cancel = await act(r, made, 'cancel', { date: '2026-12-01' });
      expect(turn(await entryOf(r, cancel, made.id))).toEqual({ lifecycle: { before: 'active', after: 'cancelled' } });
      const undo = String((await good(r.call('POST', `/changes/${cancel}/undo`, { body: {} }))).changeSetId);
      expect(turn(await entryOf(r, undo, made.id))).toEqual({ lifecycle: { before: 'cancelled', after: 'active' } });
      const redo = String((await good(r.call('POST', `/changes/${cancel}/redo`, { body: {} }))).changeSetId);
      expect(turn(await entryOf(r, redo, made.id))).toEqual({ lifecycle: { before: 'active', after: 'cancelled' } });
      expect(turn(await entryOf(r, await act(r, made, 'reopen'), made.id))).toEqual({ lifecycle: { before: 'cancelled', after: 'active' } });

      const titled = await good(r.call('PATCH', `/projects/${made.key}`, { ifMatch: await versionOf(r, made.key), body: { title: 'Larch Two' } }));
      expect(turn(await entryOf(r, String(titled.changeSetId), made.id))).toEqual({});
      // without `expand=labels` nothing is added
      for (const set of (await good(r.call('GET', '/changes', { query: { limit: '50' } }))).data as Json[]) for (const entity of set.entities as Json[]) expect(turn(entity)).toEqual({});
    } finally {
      await r.close();
    }
  }, 60_000);

  it('OWN-D178-AC-09 [api] the two values and nothing else: the health note and the outcome written in the same change are in no answer, for a session and for the token', async () => {
    const r = await fixtureApp('own178hide');
    try {
      const NOTE = 'Quillwort note'; const OUTCOME = 'Quillwort outcome';
      const closed = await good(r.call('PATCH', '/projects/alpha-upgrade', { ifMatch: await versionOf(r, 'alpha-upgrade'), body: { lifecycle: 'cancelled', closure: { date: '2026-12-01', outcome: OUTCOME }, healthNote: NOTE } }));
      for (const token of [false, true]) {
        for (const path of ['/changes', `/changes/${String(closed.changeSetId)}`]) {
          const answer = await good(r.call('GET', path, { token, query: { expand: 'labels' } }));
          expect(JSON.stringify(answer), `${path} ${token}`).not.toContain('Quillwort');
          const set = (Array.isArray(answer.data) ? (answer.data as Json[]).find((one) => one.id === closed.changeSetId) : answer.data) as Json;
          const entry = (set.entities as Json[]).find((entity) => entity.entityId === fixtureId('alpha-upgrade')) as Json;
          expect(Object.keys(entry).sort()).toEqual(['action', 'changedPaths', 'entityId', 'entityType', 'label', 'lifecycle', 'projectId', 'projectKey', 'projectTitle', 'versionAfter', 'versionBefore']);
          expect(entry.lifecycle).toEqual({ before: 'active', after: 'cancelled' });
        }
      }
    } finally {
      await r.close();
    }
  }, 60_000);

  it('OWN-D178-AC-09 [api] a stored change gives its values from the audit: a deferred project cancelled with its closure dropped was not reopened; a member the project did not have yet counts as not archived; with no audit record neither value is given', async () => {
    const r = await refApp({ label: 'own178old' });
    try {
      const made = await makeProject(r, { title: 'Alder' });
      const old = await cancelledTheOldWay(r, made);
      expect(await entryOf(r, old, made.id)).toMatchObject({ changedPaths: ['/closure', '/lifecycle'], lifecycle: { before: 'deferred', after: 'cancelled' } });

      const other = await makeProject(r, { title: 'Birch' });
      const archived = await act(r, other, 'archive');
      const audit = r.db.collection('auditLog');
      await audit.updateOne({ changeSetId: archived, entityId: other.id }, { $set: { diff: [{ path: '/archived', before: null, after: true }] } });
      expect(turn(await entryOf(r, archived, other.id))).toEqual({ archived: { before: false, after: true } });
      await audit.updateOne({ changeSetId: archived, entityId: other.id }, { $set: { diff: [{ path: '/archived', before: null, after: false }] } });
      expect(turn(await entryOf(r, archived, other.id))).toEqual({}); // the member was only added
      await audit.updateOne({ changeSetId: archived, entityId: other.id }, { $set: { changeSetId: 'chs_01JD5K8Q2M7R4T9W3XAB6C0DEF' } });
      expect(await entryOf(r, archived, other.id)).toMatchObject({ changedPaths: ['/archived'] });
      expect(turn(await entryOf(r, archived, other.id))).toEqual({});
    } finally {
      await r.close();
    }
  }, 60_000);
});

describe('a deferred project that is cancelled (OWN-D178, DM-203, API-091)', () => {
  const CODE = 'project.closure_date_required';
  it('OWN-D178-AC-10 [api] without a closure date it is refused by projects.update, changes.preview and changes.apply, and its closure stays; with a date the closure is replaced; projects.cancel takes today', async () => {
    const r = await refApp({ label: 'own178close' });
    try {
      const made = await makeProject(r, { title: 'Cedar' });
      await act(r, made, 'defer', { date: '2026-12-01', outcome: 'Next year.' });
      const version = await versionOf(r, made.key);
      for (const data of [{ lifecycle: 'cancelled' }, { lifecycle: 'cancelled', closure: { outcome: 'Dropped.' } }, { lifecycle: 'cancelled', closure: null }]) {
        const label = JSON.stringify(data);
        const patched = await r.call('PATCH', `/projects/${made.key}`, { ifMatch: version, body: data });
        expect(patched.status, label).toBe(422);
        expect((patched.body.errors as Json[]).map((error) => [error.code, error.path]), label).toEqual([[CODE, '/operations/0/data/closure/date']]);
        const operations = [{ op: 'update', entity: 'projects', id: made.id, expectedVersion: version, data }];
        const applied = await r.call('POST', '/changes', { body: { operations } });
        expect(applied.status, label).toBe(422);
        expect((applied.body.errors as Json[]).map((error) => error.code), label).toEqual([CODE]);
        const preview = await r.call('POST', '/changes/preview', { body: { operations } });
        expect(JSON.stringify(preview.body), label).toContain(CODE);
      }
      const kept = (await good(r.call('GET', `/projects/${made.key}`))).data as Json;
      expect(kept).toMatchObject({ lifecycle: 'deferred', version, closure: { date: '2026-12-01', outcome: 'Next year.', kind: 'deferred' } });

      const dated = (await good(r.call('PATCH', `/projects/${made.key}`, { ifMatch: version, body: { lifecycle: 'cancelled', closure: { date: '2026-12-03', outcome: 'Dropped.' } } }))).data as Json;
      expect(dated).toMatchObject({ lifecycle: 'cancelled', closure: { date: '2026-12-03', outcome: 'Dropped.', kind: 'cancelled' } });

      const second = await makeProject(r, { title: 'Damson' });
      await act(r, second, 'defer', { date: '2026-12-01' });
      await act(r, second, 'cancel');
      expect(((await good(r.call('GET', `/projects/${second.key}`))).data as Json).closure).toMatchObject({ kind: 'cancelled', date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string });
    } finally {
      await r.close();
    }
  }, 60_000);

  it('OWN-D178-AC-10 [api] a change that dropped the closure before can still be undone, which brings it back; repeating it is refused for the missing date and leaves the closure; a cancelled project without a closure can still be edited', async () => {
    const r = await refApp({ label: 'own178undo' });
    try {
      const made = await makeProject(r, { title: 'Elder' });
      const old = await cancelledTheOldWay(r, made);
      const read = async (): Promise<Json> => (await good(r.call('GET', `/projects/${made.key}`))).data as Json;
      await good(r.call('POST', `/changes/${old}/undo`, { body: {} }));
      expect(await read()).toMatchObject({ lifecycle: 'deferred', closure: { date: '2026-12-01', outcome: 'Next year.', kind: 'deferred' } });
      const redo = await r.call('POST', `/changes/${old}/redo`, { body: {} });
      expect([redo.status, redo.body.code, (redo.body.errors as Json[]).map((error) => error.code)]).toEqual([409, 'redo_blocked', [CODE]]);
      expect(await read()).toMatchObject({ lifecycle: 'deferred', closure: { date: '2026-12-01', outcome: 'Next year.', kind: 'deferred' } });

      const second = await makeProject(r, { title: 'Hazel' });
      await cancelledTheOldWay(r, second);
      const edited = await good(r.call('PATCH', `/projects/${second.key}`, { ifMatch: await versionOf(r, second.key), body: { title: 'Hazel Two' } }));
      expect(edited.data).toMatchObject({ title: 'Hazel Two', lifecycle: 'cancelled', closure: null });
    } finally {
      await r.close();
    }
  }, 60_000);
});

describe('over the connector (OWN-D178)', () => {
  it('OWN-D178-AC-09, -10 [mcp] list_changes with expand labels gives the same values, false among them, in its short form too; update_project refuses to cancel a deferred project without a closure date', async () => {
    const h = await startHarness('own178mcp');
    try {
      const client = await h.connect();
      const call = async (name: string, args: Json): Promise<{ err: boolean; body: Json }> => {
        const result = await client.callTool({ name, arguments: args });
        return { err: result.isError === true, body: result.structuredContent as Json };
      };
      const ok = async (name: string, args: Json): Promise<Json> => {
        const result = await call(name, args);
        expect(result.err, `${name} -> ${JSON.stringify(result.body).slice(0, 400)}`).toBe(false);
        return result.body;
      };
      const reason = 'Owner asked for this on 2026-12-29';
      const made = (await ok('create_project', { key: 'fir-works', title: 'Fir Works', reason })).data as Json;
      const deferred = await ok('update_project', { projectRef: 'fir-works', expectedVersion: made.version, lifecycle: 'deferred', closure: { date: '2026-12-01', outcome: 'Next year.' }, reason });
      const refused = await call('update_project', { projectRef: 'fir-works', expectedVersion: deferred.data.version, lifecycle: 'cancelled', reason });
      expect(refused.err).toBe(true);
      expect(JSON.stringify(refused.body)).toContain('project.closure_date_required');
      expect(((await ok('get_project', { projectRef: 'fir-works' })).data as Json).closure).toMatchObject({ date: '2026-12-01', outcome: 'Next year.' });
      await ok('update_project', { projectRef: 'fir-works', expectedVersion: deferred.data.version, archived: true, reason });

      for (const compact of [undefined, false]) {
        const rows = (await ok('list_changes', { expand: 'labels', limit: 2, ...(compact === undefined ? {} : { compact }) })).data as Json[];
        expect(rows.map((row) => turn((row.entities as Json[])[0] as Json)), String(compact)).toEqual([{ archived: { before: false, after: true } }, { lifecycle: { before: 'proposed', after: 'deferred' } }]);
      }
      expect((await client.listTools()).tools.find((tool) => tool.name === 'list_changes')?.description).toContain('expand labels');
    } finally {
      await h.close();
    }
  }, 60_000);
});
