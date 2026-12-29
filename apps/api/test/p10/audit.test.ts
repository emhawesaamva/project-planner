import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { TestClock } from '../support/access.ts';
import { fixtureApp, fixtureId } from '../support/projects.ts';
import { AS_VIEWER, asPlanner } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';

afterAll(dropTestDbs);

interface Row {
  id: string;
  at: string;
  actor: { userId: string; tokenId: string | null; name: string };
  channel: string;
  requestId: string;
  changeSetId: string | null;
  entityType: string;
  entityId: string;
  projectId: string | null;
  action: string;
  reason: string | null;
  proposalId: string | null;
  cascade: boolean;
  diff: { path: string; before: unknown; after: unknown }[];
}

const query = async (r: Ref, params: Record<string, string>, headers?: Record<string, string>): Promise<{ status: number; rows: Row[]; body: { page: { nextCursor: string | null; hasMore: boolean } } }> => {
  const response = await r.call('GET', '/audit', { query: { limit: '200', ...params }, ...(headers ? { headers } : {}) });
  return { status: response.status, rows: (response.body?.data ?? []) as Row[], body: response.body };
};

describe('audit diagnosis', () => {
  it('P10-AC-03 [api] audit.query: every filter, restricted projects filtered, rows without a project owner-only, diff values over 200 characters shortened under compact, no write operation exists', async () => {
    const clock = new TestClock();
    const r = await fixtureApp('p10audit', clock);
    try {
      // two token writes with reasons: one milestone note of 500 characters (compact), one more milestone patch
      clock.advance(1000);
      const alphaId = fixtureId('alpha-upgrade');
      const milestones = (await r.db.collection('milestones').find({ projectId: alphaId as never }).sort({ number: 1 }).toArray()) as unknown as { _id: string; version: number }[];
      const long = 'n'.repeat(500);
      const first = await r.call('PATCH', `/milestones/${milestones[0]?._id}`, { token: true, ifMatch: milestones[0]?.version as number, body: { doneWhen: long, reason: 'Record the long note.' } });
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      const changeSetId = first.body.changeSetId as string;
      const requestId = String(first.headers['x-request-id']);
      clock.advance(1000);
      const second = await r.call('PATCH', `/milestones/${milestones[1]?._id}`, { ifMatch: milestones[1]?.version as number, body: { doneWhen: 'short' } });
      expect(second.status, JSON.stringify(second.body)).toBe(200);

      const all = await query(r, {});
      expect(all.status).toBe(200);
      const total = await r.db.collection('auditLog').countDocuments({});
      expect(all.rows.length).toBe(Math.min(200, total));
      // newest first, wire shape: id for _id, ISO at
      const times = all.rows.map((row) => row.at);
      expect([...times].sort().reverse()).toEqual(times);
      expect(all.rows[0]).toMatchObject({ id: expect.stringMatching(/^aud_/), at: expect.stringMatching(/Z$/) });
      expect(all.rows[0]).not.toHaveProperty('_id');
      for (const row of all.rows) expect(row.at <= new Date().toISOString()).toBe(true);

      // pages: limit and cursor walk the whole trail once, newest first
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let guard = 0; guard < 200; guard += 1) {
        const page = await r.call('GET', '/audit', { query: { limit: '40', ...(cursor ? { cursor } : {}) } });
        expect(page.status, JSON.stringify(page.body)).toBe(200);
        seen.push(...(page.body.data as Row[]).map((row) => row.id));
        if (!page.body.page.hasMore) break;
        cursor = page.body.page.nextCursor as string;
      }
      expect(seen).toHaveLength(total);
      expect(new Set(seen).size).toBe(total);

      // every filter, each checked against the stored trail
      const stored = (await r.db.collection('auditLog').find({}).toArray()) as unknown as (Row & { _id: string; at: Date; actor: Row['actor']; channel: string })[];
      const ids = async (params: Record<string, string>): Promise<string[]> => (await query(r, params)).rows.map((row) => row.id).sort();
      const expectIds = (predicate: (row: (typeof stored)[number]) => boolean): string[] => stored.filter(predicate).map((row) => row._id).sort();
      expect(await ids({ entityType: 'milestones' })).toEqual(expectIds((row) => row.entityType === 'milestones'));
      expect(await ids({ entityType: 'milestones,tasks' })).toEqual(expectIds((row) => ['milestones', 'tasks'].includes(row.entityType)));
      expect(await ids({ entityId: String(milestones[0]?._id) })).toEqual(expectIds((row) => row.entityId === milestones[0]?._id));
      expect(await ids({ projectId: alphaId })).toEqual(expectIds((row) => row.projectId === alphaId));
      expect(await ids({ actorId: 'usr_owner' })).toEqual(expectIds((row) => row.actor.userId === 'usr_owner'));
      expect(await ids({ actorId: 'me' })).toEqual(expectIds((row) => row.actor.userId === 'usr_owner'));
      expect(await ids({ actorId: 'usr_system' })).toEqual(expectIds((row) => row.actor.userId === 'usr_system'));
      expect(await ids({ tokenId: 'tok_none' })).toEqual([]);
      expect(await ids({ channel: 'api' })).toEqual(expectIds((row) => row.channel === 'api'));
      expect(await ids({ channel: 'system' })).toEqual(expectIds((row) => row.channel === 'system'));
      expect(await ids({ excludeChannel: 'system' })).toEqual(expectIds((row) => row.channel !== 'system'));
      expect(await ids({ action: 'create' })).toEqual(expectIds((row) => row.action === 'create'));
      expect(await ids({ action: 'update' })).toEqual(expectIds((row) => row.action === 'update'));
      expect(await ids({ changeSetId })).toEqual(expectIds((row) => row.changeSetId === changeSetId));
      expect((await query(r, { changeSetId })).rows.map((row) => row.reason)).toEqual(['Record the long note.']);
      expect(await ids({ requestId })).toEqual(expectIds((row) => row.requestId === requestId));
      expect(await ids({ requestId })).not.toEqual([]);
      expect(await ids({ proposalId: 'prp_none' })).toEqual([]);
      expect(await ids({ hasReason: 'true' })).toEqual(expectIds((row) => row.reason !== null));
      expect(await ids({ hasReason: 'false' })).toEqual(expectIds((row) => row.reason === null));
      expect(await ids({ hasReason: 'true' })).not.toEqual([]);
      const cascades = stored.filter((row) => row.cascade);
      expect(cascades.length).toBeGreaterThan(0);
      expect(await ids({})).toEqual(expectIds(() => true)); // includeCascade defaults to true
      expect(await ids({ includeCascade: 'true' })).toEqual(expectIds(() => true));
      expect(await ids({ includeCascade: 'false' })).toEqual(expectIds((row) => !row.cascade));
      const midpoint = stored.find((row) => row.changeSetId === changeSetId)?.at.toISOString() as string; // the fixture rows are older than the two writes
      expect(await ids({ 'at.gte': midpoint })).toEqual(expectIds((row) => row.at.toISOString() >= midpoint));
      expect(await ids({ 'at.lte': midpoint })).toEqual(expectIds((row) => row.at.toISOString() <= midpoint));
      expect((await ids({ 'at.gte': midpoint })).length).toBeLessThan(total);
      // combined filters narrow, an unknown filter or enum value is a 422
      expect(await ids({ projectId: alphaId, action: 'update', channel: 'api' })).toEqual(expectIds((row) => row.projectId === alphaId && row.action === 'update' && row.channel === 'api'));
      expect((await r.call('GET', '/audit', { query: { nonsense: '1' } })).status).toBe(422);
      expect((await r.call('GET', '/audit', { query: { channel: 'carrier-pigeon' } })).status).toBe(422);

      // compact shortens diff values over 200 characters; the full record keeps them (undo depends on it, DM-850 g)
      const full = (await query(r, { changeSetId })).rows[0] as Row;
      expect(full.diff.find((item) => item.path === '/doneWhen')?.after).toBe(long);
      const compact = await r.call('GET', '/audit', { query: { changeSetId, compact: 'true' } });
      const shortened = (compact.body.data as Row[])[0]?.diff.find((item) => item.path === '/doneWhen')?.after as string;
      expect(shortened).toBe(`${'n'.repeat(200)}…`);
      const get = await r.call('GET', `/audit/${full.id}`);
      expect(get.status).toBe(200);
      expect(get.body.data).toEqual(full);

      // rows without a project (users, settings, people, sign-in) exist and belong to the owner alone
      const projectless = stored.filter((row) => row.projectId === null);
      expect(projectless.length).toBeGreaterThan(0);
      expect(await ids({ entityType: projectless[0]?.entityType as string })).toContain(projectless[0]?._id);
      const planner = await query(r, {}, asPlanner([]));
      expect(planner.status).toBe(200);
      expect(planner.rows.every((row) => row.projectId !== null)).toBe(true);
      const restrictedIds = new Set((await r.db.collection('projects').find({ visibility: 'restricted' }).toArray()).map((row) => String(row._id)));
      expect(restrictedIds.size).toBeGreaterThan(0);
      expect(planner.rows.length).toBe(stored.filter((row) => row.projectId !== null && !restrictedIds.has(row.projectId)).length);
      expect((await r.call('GET', `/audit/${projectless[0]?._id}`, { headers: asPlanner([]) })).status).toBe(404);
      expect((await r.call('GET', `/audit/${projectless[0]?._id}`)).status).toBe(200);

      // a restricted project's records are filtered for a caller without access, judged against the current visibility
      const sigmaId = String((await r.db.collection('projects').findOne({ key: 'restricted-sigma' }))?._id);
      const sigmaRows = stored.filter((row) => row.projectId === sigmaId);
      expect(sigmaRows.length).toBeGreaterThan(0);
      expect((await query(r, {})).rows.filter((row) => row.projectId === sigmaId)).toHaveLength(sigmaRows.length);
      expect(planner.rows.some((row) => row.projectId === sigmaId)).toBe(false);
      expect((await query(r, { projectId: sigmaId }, asPlanner([]))).rows).toEqual([]);
      expect((await query(r, { projectId: sigmaId }, asPlanner([sigmaId]))).rows).toHaveLength(sigmaRows.length);
      expect((await r.call('GET', `/audit/${sigmaRows[0]?._id}`, { headers: asPlanner([]) })).status).toBe(404);
      expect((await r.call('GET', `/audit/${sigmaRows[0]?._id}`, { headers: asPlanner([sigmaId]) })).status).toBe(200);
      // the visible projects' records stay readable
      expect((await query(r, { projectId: alphaId }, asPlanner([]))).rows).toHaveLength(stored.filter((row) => row.projectId === alphaId).length);

      // the viewer never reads the audit trail; neither does the presentation audience (DM-853, SEC-115)
      expect((await r.call('GET', '/audit', { headers: AS_VIEWER })).status).toBe(403);
      expect((await r.call('GET', `/audit/${full.id}`, { headers: AS_VIEWER })).status).toBe(403);
      expect((await r.call('GET', '/audit', { query: { audience: 'presentation' } })).status).toBe(403);
      // another signed-in caller, and no caller at all
      expect((await r.call('GET', '/audit', { headers: { 'x-test-principal': 'other' } })).status).toBe(403);
      expect((await r.call('GET', '/audit', { headers: { 'x-test-principal': 'none' } })).status).toBe(401);
      expect((await r.call('GET', '/audit/aud_01JD5K8Q2M7R4T9W3XAB6C0DEF')).status).toBe(404);
      expect((await r.call('GET', '/audit/not-an-id')).status).toBe(404) // a malformed id names nothing, as for every other read;

      // read only: no operation writes the audit trail, over REST or in the registry, and no MCP tool exists
      const auditOps = PRODUCTION_OPERATIONS.filter((op) => op.name.startsWith('audit.'));
      expect(auditOps.map((op) => op.name).sort()).toEqual(['audit.get', 'audit.query']);
      for (const op of auditOps) {
        expect(op.mutating).toBe(false);
        expect(op.rest.method).toBe('GET');
        expect(op.mcp).toBeNull();
      }
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
        expect([404, 405], method).toContain((await r.call(method, '/audit', { body: {} })).status);
        expect([404, 405], method).toContain((await r.call(method, `/audit/${full.id}`, { body: {}, ifMatch: 1 })).status);
      }
      expect(await r.db.collection('auditLog').countDocuments({})).toBe(total);
    } finally {
      await r.close();
    }
  });
});

