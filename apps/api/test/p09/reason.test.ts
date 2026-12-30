import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import type { OperationDef } from '../../src/registry/types.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { reasonLeg } from '../p12/mcp-legs.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

// P09-AC-30, API leg: every change set carries a reason (stated or generated), and a token must state one of 5 to 500
// characters for every plan write. The table sends one token write per mutating registry operation with a reason, and
// reads the reason back from the change set and its audit records. The MCP leg (P12c) and the UI leg (R2-FORMS) are carried.

interface Built {
  path?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
  version?: number;
}
type Builder = (r: Ref, tag: string, reason: string) => Promise<Built>;

let counter = 0;
const unique = (): string => `R${(counter += 1)}`;

async function make(r: Ref, url: string, body: Record<string, unknown>): Promise<{ id: string; version: number }> {
  const response = await r.call('POST', url, { body });
  if (response.status !== 201) throw new Error(`setup ${url}: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body.data;
}
const person = (r: Ref, tag: string) => make(r, '/people', { name: `P ${tag}`, kind: 'team', capacity: [{ from: '2027-01-04', percent: 50 }] });
const goal = (r: Ref, tag: string) => make(r, '/goals', { name: `G ${tag}`, color: '#2a6f97' });
const group = (r: Ref, tag: string) => make(r, '/groups', { name: `Grp ${tag}` });
const event = (r: Ref, tag: string) => make(r, '/events', { name: `E ${tag}`, kind: 'holiday', scope: 'all', start: '2027-02-01', finish: '2027-02-02' });
const project = (r: Ref, lifecycle = 'active') => makeProject(r, { type: 'work', startDate: '2027-01-04', lifecycle });
const started = (r: Ref) => makeProject(r, { type: 'work', startDate: '2026-01-05', lifecycle: 'active' });
const milestone = async (r: Ref, key: string) => make(r, `/projects/${key}/milestones`, { name: `M ${unique()}` });
const task = (r: Ref, key: string) => make(r, `/projects/${key}/tasks`, { name: `T ${unique()}` });
const wait = (r: Ref, key: string) => make(r, `/projects/${key}/waits`, { name: `W ${unique()}`, startDate: '2027-03-01', days: 5 });
const attachment = (r: Ref, key: string) => make(r, `/projects/${key}/attachments`, { title: 'Link', url: 'https://example.test/a', kind: 'link' });
const ids = async (r: Ref, url: string): Promise<string[]> => ((await r.call('GET', url)).body.data as { id: string }[]).map((row) => row.id);
const closure = { outcome: 'Done.' };

const BUILDERS: Record<string, Builder> = {
  'settings.update': async (r, tag, reason) => {
    const current = (await r.call('GET', '/settings')).body.data.version as number;
    const operation = { op: 'update', entity: 'settings', id: 'settings', expectedVersion: current, data: { installationName: `Title ${tag}` } };
    const preview = await r.call('POST', '/changes/preview', { token: true, body: { operations: [operation], reason } });
    return { body: { installationName: `Title ${tag}`, previewHash: preview.body.data.previewHash }, version: current };
  },
  'people.create': async (_r, tag) => ({ body: { name: `New ${tag}`, kind: 'team' } }),
  'people.update': async (r, tag) => {
    const p = await person(r, tag);
    return { path: { personId: p.id }, body: { team: `Team ${tag}` }, version: p.version };
  },
  'people.delete': async (r, tag) => {
    const p = await person(r, tag);
    return { path: { personId: p.id }, version: p.version };
  },
  'people.restore': async (r, tag) => {
    const p = await person(r, tag);
    expect((await r.call('DELETE', `/people/${p.id}`, { ifMatch: p.version })).status).toBe(200);
    return { path: { personId: p.id }, body: {} };
  },
  'people.reorder': async (r, tag) => {
    await person(r, tag);
    await person(r, `${tag}b`);
    return { body: { personIds: (await ids(r, '/people')).reverse() } };
  },
  'people.capacity.replace': async (r, tag) => {
    const p = await person(r, tag);
    return { path: { personId: p.id }, body: { capacity: [{ percent: 90 }] }, version: p.version };
  },
  'people.capacity.set': async (r, tag) => ({ path: { personId: (await person(r, tag)).id, from: '2027-03-01' }, body: { percent: 60 } }),
  'people.capacity.delete': async (r, tag) => {
    const p = await person(r, tag);
    return { path: { personId: p.id, from: '2027-01-04' }, version: p.version };
  },
  'goals.create': async (_r, tag) => ({ body: { name: `New goal ${tag}`, color: '#2a6f97' } }),
  'goals.update': async (r, tag) => {
    const g = await goal(r, tag);
    return { path: { goalId: g.id }, body: { outcome: `Outcome ${tag}` }, version: g.version };
  },
  'goals.delete': async (r, tag) => {
    const g = await goal(r, tag);
    return { path: { goalId: g.id }, version: g.version };
  },
  'goals.reorder': async (r, tag) => {
    await goal(r, tag);
    await goal(r, `${tag}b`);
    return { body: { goalIds: (await ids(r, '/goals')).reverse() } };
  },
  'groups.create': async (_r, tag) => ({ body: { name: `New group ${tag}` } }),
  'groups.update': async (r, tag) => {
    const g = await group(r, tag);
    return { path: { groupId: g.id }, body: { description: `Described ${tag}` }, version: g.version };
  },
  'groups.delete': async (r, tag) => {
    const g = await group(r, tag);
    return { path: { groupId: g.id }, version: g.version };
  },
  'events.create': async (_r, tag) => ({ body: { name: `New event ${tag}`, kind: 'holiday', scope: 'all', start: '2027-04-01', finish: '2027-04-02' } }),
  'events.update': async (r, tag) => {
    const e = await event(r, tag);
    return { path: { eventId: e.id }, body: { finish: '2027-02-05' }, version: e.version };
  },
  'events.delete': async (r, tag) => {
    const e = await event(r, tag);
    return { path: { eventId: e.id }, version: e.version };
  },
  'projects.create': async (_r, tag) => ({ body: { key: `reason-${tag.toLowerCase()}`, title: `Title ${tag}` } }),
  'projects.update': async (r) => {
    const p = await project(r);
    return { path: { projectRef: p.key }, body: { title: 'Retitled' }, version: p.version };
  },
  'projects.delete': async (r) => {
    const p = await project(r);
    return { path: { projectRef: p.key }, version: p.version };
  },
  'projects.restore': async (r) => {
    const p = await project(r);
    expect((await r.call('DELETE', `/projects/${p.key}`, { ifMatch: p.version })).status).toBe(200);
    return { path: { projectRef: p.key }, body: {} };
  },
  // OWN-D148
  'projects.archive': async (r) => {
    const p = await project(r);
    return { path: { projectRef: p.key }, body: {}, version: p.version };
  },
  'projects.unarchive': async (r) => {
    const p = await project(r);
    const archived = await r.call('POST', `/projects/${p.key}/archive`, { ifMatch: p.version, body: {} });
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    return { path: { projectRef: p.key }, body: {}, version: archived.body.data.version as number };
  },
  'projects.renameKey': async (r, tag) => {
    const p = await project(r);
    return { path: { projectRef: p.key }, body: { key: `renamed-${tag.toLowerCase()}` }, version: p.version };
  },
  'projects.activate': async (r) => {
    const p = await project(r, 'proposed');
    return { path: { projectRef: p.key }, body: {}, version: p.version };
  },
  'projects.pause': async (r) => {
    const p = await project(r);
    return { path: { projectRef: p.key }, body: { healthNote: 'Waiting.' }, version: p.version };
  },
  'projects.resume': async (r) => {
    const p = await project(r, 'paused');
    return { path: { projectRef: p.key }, body: {}, version: p.version };
  },
  'projects.complete': async (r) => {
    const p = await started(r); // UC-21 (OWN-D63): a project cannot be complete before its start date
    return { path: { projectRef: p.key }, body: { ...closure }, version: p.version };
  },
  'projects.defer': async (r) => {
    const p = await project(r);
    return { path: { projectRef: p.key }, body: { ...closure }, version: p.version };
  },
  'projects.cancel': async (r) => {
    const p = await project(r);
    return { path: { projectRef: p.key }, body: { ...closure }, version: p.version };
  },
  'projects.reopen': async (r) => {
    const p = await started(r);
    const closed = await r.call('POST', `/projects/${p.key}/complete`, { ifMatch: p.version, body: { ...closure } });
    expect(closed.status).toBe(200);
    return { path: { projectRef: p.key }, body: { lifecycle: 'paused' }, version: closed.body.data.version };
  },
  'attachments.create': async (r) => ({ path: { projectRef: (await project(r)).key }, body: { title: 'Link', url: 'https://example.test/b', kind: 'link' } }),
  'attachments.update': async (r) => {
    const a = await attachment(r, (await project(r)).key);
    return { path: { attachmentId: a.id }, body: { title: 'Renamed link' }, version: a.version };
  },
  'attachments.delete': async (r) => {
    const a = await attachment(r, (await project(r)).key);
    return { path: { attachmentId: a.id }, version: a.version };
  },
  'changes.apply': async (_r, tag) => ({ body: { operations: [{ op: 'create', entity: 'goals', data: { name: `Applied ${tag}`, color: '#2a6f97' } }] } }),
  'milestones.create': async (r) => ({ path: { projectRef: (await project(r)).key }, body: { name: 'New milestone' } }),
  'milestones.update': async (r) => {
    const m = await milestone(r, (await project(r)).key);
    return { path: { milestoneId: m.id }, body: { name: 'Renamed milestone' }, version: m.version };
  },
  'milestones.setStatus': async (r) => {
    const m = await milestone(r, (await project(r)).key);
    return { path: { milestoneId: m.id }, body: { status: 'done' }, version: m.version };
  },
  'milestones.delete': async (r) => {
    const m = await milestone(r, (await project(r)).key);
    return { path: { milestoneId: m.id }, version: m.version };
  },
  'tasks.create': async (r) => ({ path: { projectRef: (await project(r)).key }, body: { name: 'New task' } }),
  'tasks.update': async (r) => {
    const t = await task(r, (await project(r)).key);
    return { path: { taskId: t.id }, body: { effortDays: 5 }, version: t.version };
  },
  'tasks.setStatus': async (r) => {
    const t = await task(r, (await project(r)).key);
    return { path: { taskId: t.id }, body: { status: 'done' }, version: t.version };
  },
  'tasks.reorder': async (r) => {
    const p = await project(r);
    const a = await task(r, p.key);
    const b = await task(r, p.key);
    return { path: { projectRef: p.key }, body: { taskIds: [b.id, a.id] } };
  },
  'tasks.delete': async (r) => {
    const t = await task(r, (await project(r)).key);
    return { path: { taskId: t.id }, version: t.version };
  },
  'waits.create': async (r) => ({ path: { projectRef: (await project(r)).key }, body: { name: 'New wait', startDate: '2027-03-01', days: 5 } }),
  'waits.update': async (r) => {
    const w = await wait(r, (await project(r)).key);
    return { path: { waitId: w.id }, body: { days: 6 }, version: w.version };
  },
  'waits.delete': async (r) => {
    const w = await wait(r, (await project(r)).key);
    return { path: { waitId: w.id }, version: w.version };
  },
  'assignments.create': async (r, tag) => ({ path: { projectRef: (await project(r)).key }, body: { personId: (await person(r, tag)).id, allocationPercent: 40 } }),
  'assignments.upsert': async (r, tag) => ({ path: { projectRef: (await project(r)).key }, body: { personId: (await person(r, tag)).id, role: 'Lead' } }),
  'assignments.update': async (r, tag) => {
    const p = await project(r);
    const a = await make(r, `/projects/${p.key}/assignments`, { personId: (await person(r, tag)).id, allocationPercent: 40 });
    return { path: { assignmentId: a.id }, body: { allocationPercent: 55 }, version: a.version };
  },
  'assignments.delete': async (r, tag) => {
    const p = await project(r);
    const a = await make(r, `/projects/${p.key}/assignments`, { personId: (await person(r, tag)).id, allocationPercent: 40 });
    return { path: { assignmentId: a.id }, version: a.version };
  },
  'dependencies.create': async (r) => ({ path: { projectRef: (await project(r)).key }, body: { type: 'vendor', title: 'Vendor delivery' } }),
  'dependencies.update': async (r) => {
    const d = await make(r, `/projects/${(await project(r)).key}/dependencies`, { type: 'vendor', title: 'Vendor delivery' });
    return { path: { dependencyId: d.id }, body: { title: 'Vendor delivery, revised' }, version: d.version };
  },
  'dependencies.resolve': async (r) => {
    const d = await make(r, `/projects/${(await project(r)).key}/dependencies`, { type: 'vendor', title: 'Vendor delivery' });
    return { path: { dependencyId: d.id }, body: { resolvedOn: '2026-11-12' }, version: d.version };
  },
  'dependencies.delete': async (r) => {
    const d = await make(r, `/projects/${(await project(r)).key}/dependencies`, { type: 'vendor', title: 'Vendor delivery' });
    return { path: { dependencyId: d.id }, version: d.version };
  },
  'externalRefs.apply': async (r) => {
    const t = await task(r, (await project(r)).key);
    return { body: { entityType: 'tasks', id: t.id, action: 'set', system: 'jira', key: 'KEY-2001' } };
  },
};

// Not plan writes: the session operations and the user's own preferences. The undo and redo write their reason from the
// original (`Undo of <id>[: reason]`), which P09-AC-04 covers.
const OUT_OF_SCOPE = new Set(['auth.login', 'auth.logout', 'users.preferences.update', 'changes.undo', 'changes.redo', 'trash.delete']); // trash.delete: no token gets to it (own/trash-permanent.test.ts)
// The status group (API-163, ruling V10): a token does not need to state a reason, the service writes one.
const GENERATED = new Set(['tasks.setStatus', 'milestones.setStatus', 'externalRefs.apply']);

const urlOf = (operation: OperationDef, built: Built): string => operation.rest.path.replace(/\{(\w+)\}/g, (_m, key: string) => built.path?.[key] ?? key);

describe('the reason on every change set (P09-AC-30)', () => {
  it('P09-AC-30 [api] every token write states a reason that lands on the change set and its audit records, and the status group writes its own', async () => {
    await reasonLeg(); // the MCP leg carried by P12c (Part 12 section 5)
    const r = await refApp({ label: 'reason' });
    try {
      // the table covers exactly the mutating plan-write operations, the G10 ones and the status group included
      const covered = PRODUCTION_OPERATIONS.filter((operation) => operation.mutating && !OUT_OF_SCOPE.has(operation.name)).map((operation) => operation.name);
      expect(Object.keys(BUILDERS).sort()).toEqual([...covered].sort());
      expect(PRODUCTION_OPERATIONS.filter((operation) => operation.planWrite).every((operation) => covered.includes(operation.name) || OUT_OF_SCOPE.has(operation.name))).toBe(true);

      for (const operation of PRODUCTION_OPERATIONS.filter((candidate) => covered.includes(candidate.name))) {
        const label = (what: string) => `${operation.name}: ${what}`;
        const reason = `Reason stated for ${operation.name} by a token.`;
        const inQuery = operation.rest.method === 'DELETE';
        const send = async (built: Built, withReason: string | undefined) =>
          r.call(operation.rest.method, urlOf(operation, built), {
            token: true,
            ...(operation.concurrency === 'if_match' ? { ifMatch: built.version } : {}),
            ...(operation.input.body && !(operation.name === 'externalRefs.apply') ? { body: { ...(built.body ?? {}), ...(withReason !== undefined ? { reason: withReason } : {}) } } : operation.input.body ? { body: built.body ?? {} } : {}),
            ...(inQuery ? { query: { ...(built.query ?? {}), ...(withReason !== undefined ? { reason: withReason } : {}) } } : {}),
          });

        // without a reason a token writes nothing (the status group excepted)
        const build = BUILDERS[operation.name] as Builder;
        const bare = await build(r, unique(), reason);
        if (!GENERATED.has(operation.name)) {
          const before = await r.db.collection('changeSets').countDocuments({});
          const refused = await send(bare, undefined);
          expect(refused.status, label(`no reason ${JSON.stringify(refused.body).slice(0, 200)}`)).toBe(422);
          expect(refused.body.code, label(`no reason code ${JSON.stringify(refused.body).slice(0, 400)}`)).toBe('reason_required');
          expect(await r.db.collection('changeSets').countDocuments({}), label('nothing written')).toBe(before);
        }

        // with a reason: it is on the change set and on every audit record, with the api channel
        const built = GENERATED.has(operation.name) ? bare : await build(r, unique(), reason);
        const ok = await send(built, GENERATED.has(operation.name) ? undefined : reason);
        expect([200, 201], label(`success ${JSON.stringify(ok.body).slice(0, 300)}`)).toContain(ok.status);
        const changeSetId = ok.body.changeSetId as string;
        expect(changeSetId, label('change set')).toMatch(/^chs_/);
        const changeSet = await r.db.collection('changeSets').findOne({ _id: changeSetId as never });
        expect(changeSet, label('stored change set')).not.toBeNull();
        const audit = await r.db.collection('auditLog').find({ changeSetId }).toArray();
        expect(audit.length, label('audit records')).toBeGreaterThan(0);
        if (GENERATED.has(operation.name)) {
          expect(typeof changeSet?.reason, label('generated reason')).toBe('string');
          expect([...(changeSet?.reason as string)].length, label('generated reason length')).toBeGreaterThanOrEqual(5);
          for (const record of audit) expect(record.reason, label('audit reason')).toBe(changeSet?.reason);
        } else {
          expect(changeSet?.reason, label('change set reason')).toBe(reason);
          for (const record of audit) expect(record.reason, label('audit reason')).toBe(reason);
        }
        for (const record of audit) expect(record.channel, label('channel')).toBe('api');
      }

      // a stated reason also wins over the generated one in the status group
      const t = await task(r, (await project(r)).key);
      const stated = await r.call('POST', `/tasks/${t.id}/status`, { token: true, ifMatch: t.version, body: { status: 'in-progress', reason: 'Started on the stated reason.' } });
      expect(stated.status).toBe(200);
      expect((await r.db.collection('auditLog').findOne({ changeSetId: stated.body.changeSetId }))?.reason).toBe('Started on the stated reason.');
    } finally {
      await r.close();
    }
  }, 300_000);
});
