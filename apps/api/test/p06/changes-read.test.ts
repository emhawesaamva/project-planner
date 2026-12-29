import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { secondChannelLeg } from '../p12/mcp-legs.ts';
import { TestClock } from '../support/access.ts';
import { fixtureApp, fixtureId } from '../support/projects.ts';
import type { Ref } from '../support/ref.ts';
import { decodeFeedCursor, encodeFeedCursor } from '../../src/services/changes/feed-cursor.ts';

afterAll(dropTestDbs);

const SECOND = 1000;

interface Milestone {
  _id: string;
  version: number;
}

/** A token write of one milestone patch (channel `api`); returns the change set id. */
async function patchMilestone(r: Ref, clock: TestClock, projectKey: string, number: number, data: Record<string, unknown>, reason: string, token = true): Promise<string> {
  clock.advance(SECOND);
  const found = (await r.db.collection('milestones').findOne({ projectId: fixtureId(projectKey) as never, number })) as unknown as Milestone;
  const done = await r.call('PATCH', `/milestones/${found._id}`, { token, ifMatch: found.version, body: { ...data, reason } });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return done.body.changeSetId as string;
}

describe('change feed', () => {
  it('P06-AC-01 [api] changes.list|get|feed: oldest first, opaque cursor, after=start|latest, includeOwn, externalSystem, detail, limit up to 200, a malformed cursor is 422 invalid_cursor', async () => {
    const clock = new TestClock();
    const r = await fixtureApp('p6feed', clock);
    try {
      const total = await r.db.collection('changeFeed').countDocuments({});
      expect(total).toBeGreaterThan(5);
      const newestSeq = (await r.db.collection('changeFeed').find({}).sort({ _id: -1 }).limit(1).toArray())[0]?._id as unknown as number;

      // the cursor is the one encoding of API-144 rule 2, and plan.summary shows the same string (R12)
      expect(encodeFeedCursor(412)).toBe('eyJrIjoiZmVlZCIsInNlcSI6NDEyLCJ2IjoxfQ');
      expect(decodeFeedCursor('eyJrIjoiZmVlZCIsInNlcSI6NDEyLCJ2IjoxfQ')).toBe(412);
      const latest = await r.call('GET', '/changes/feed', { query: { after: 'latest' } });
      expect(latest.status, JSON.stringify(latest.body)).toBe(200);
      expect(latest.body.data).toEqual([]);
      expect(latest.body.page).toEqual({ limit: 50, nextCursor: encodeFeedCursor(newestSeq), hasMore: false });
      expect((await r.call('GET', '/changes/feed')).body.page.nextCursor).toBe(encodeFeedCursor(newestSeq)); // neither after nor since: latest
      expect((await r.call('GET', '/plan/summary')).body.data.feedCursor).toBe(encodeFeedCursor(newestSeq));

      // the whole history, oldest first, through pages of 40 (after=start), and again in one page of 200
      const seen: string[] = [];
      let cursor: string | undefined = 'start';
      for (let guard = 0; guard < 20 && cursor !== undefined; guard += 1) {
        const page: Awaited<ReturnType<Ref['call']>> = await r.call('GET', '/changes/feed', { query: { after: cursor, limit: '40' } });
        expect(page.status, JSON.stringify(page.body)).toBe(200);
        seen.push(...(page.body.data as { changeSetId: string }[]).map((item) => item.changeSetId));
        expect(page.body.page.nextCursor).toEqual(expect.any(String));
        cursor = page.body.page.hasMore ? (page.body.page.nextCursor as string) : undefined;
      }
      expect(seen).toHaveLength(total);
      const stored = (await r.db.collection('changeFeed').find({}).sort({ _id: 1 }).toArray()).map((doc) => doc.changeSetId as string);
      expect(seen).toEqual(stored); // ascending commit order
      const one = await r.call('GET', '/changes/feed', { query: { after: 'start', limit: '200' } });
      expect((one.body.data as unknown[]).length).toBe(Math.min(200, total));
      expect(one.body.data[0]).toMatchObject({ channel: 'system', actor: { userId: 'usr_system' } });

      // limit 1..200 only; a malformed, foreign or future cursor is 422 invalid_cursor
      for (const limit of ['0', '201', 'x']) expect((await r.call('GET', '/changes/feed', { query: { after: 'start', limit } })).status, limit).toBe(422);
      const listCursor = (await r.call('GET', '/changes', { query: { limit: '1' } })).body.page.nextCursor as string;
      for (const bad of ['not a cursor!', 'e30', listCursor, encodeFeedCursor(newestSeq + 5), Buffer.from('{"k":"feed","seq":-1,"v":1}').toString('base64url')]) {
        const refused = await r.call('GET', '/changes/feed', { query: { after: bad } });
        expect(refused.status, bad).toBe(422);
        expect(refused.body.code, bad).toBe('invalid_cursor');
      }

      // two writes over the token (channel api) on Alpha and Beta, a third over the session (channel ui)
      const first = await patchMilestone(r, clock, 'alpha-upgrade', 1, { name: 'Design approved (slipped)' }, 'Slip the design date.');
      const second = await patchMilestone(r, clock, 'beta-migration', 1, { doneWhen: 'Vendor delay.' }, 'Note the vendor delay.');
      clock.advance(SECOND);
      const alphaVersion = ((await r.db.collection('projects').findOne({ _id: fixtureId('alpha-upgrade') as never })) as unknown as { version: number }).version;
      const sessionWrite = await r.call('PATCH', `/projects/${fixtureId('alpha-upgrade')}`, { ifMatch: alphaVersion, body: { summary: 'Upgrade the Alpha platform (revised).' } });
      expect(sessionWrite.status, JSON.stringify(sessionWrite.body)).toBe(200);

      // after a cursor: only what is newer, ascending; the session (ui) sees both token writes, its own only with includeOwn
      const since = await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor } });
      expect((since.body.data as { changeSetId: string }[]).map((item) => item.changeSetId)).toEqual([first, second]);
      expect(since.body.page.hasMore).toBe(false);
      const withOwn = await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, includeOwn: 'true' } });
      expect((withOwn.body.data as unknown[]).length).toBe(3);
      // the token (api) does not see its own writes by default, and sees the session's
      const asToken = await r.call('GET', '/changes/feed', { token: true, query: { after: latest.body.page.nextCursor } });
      expect((asToken.body.data as { channel: string }[]).map((item) => item.channel)).toEqual(['ui']);
      expect((await r.call('GET', '/changes/feed', { token: true, query: { after: latest.body.page.nextCursor, includeOwn: 'true' } })).body.data).toHaveLength(3);

      // hasMore and the cursor of a short page
      const short = await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, includeOwn: 'true', limit: '1' } });
      expect(short.body.data).toHaveLength(1);
      expect(short.body.page.hasMore).toBe(true);
      expect(decodeFeedCursor(short.body.page.nextCursor as string)).toBe(newestSeq + 1);
      expect((await r.call('GET', '/changes/feed', { query: { after: short.body.page.nextCursor, includeOwn: 'true', limit: '5' } })).body.data).toHaveLength(2);

      // filters drop entities and items, and the cursor still advances past them
      const gammaOnly = await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, includeOwn: 'true', projectId: 'gamma-hand-over' } });
      expect(gammaOnly.body.data).toEqual([]);
      expect(decodeFeedCursor(gammaOnly.body.page.nextCursor as string)).toBe(newestSeq + 3);
      const byKey = await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, includeOwn: 'true', projectId: 'beta-migration' } });
      expect((byKey.body.data as { changeSetId: string }[]).map((item) => item.changeSetId)).toEqual([second]);
      const byId = await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, includeOwn: 'true', projectId: fixtureId('beta-migration') } });
      expect(byId.body.data).toHaveLength(1);
      const byType = await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, includeOwn: 'true', entityType: 'projects' } });
      expect((byType.body.data as { entities: { entityType: string }[] }[]).flatMap((item) => item.entities.map((entity) => entity.entityType))).toEqual(['projects']);
      expect((await r.call('GET', '/changes/feed', { query: { after: 'start', entityType: 'nonsense' } })).status).toBe(422);
      // externalSystem keeps the entities that carry a reference of that system; the milestone of Alpha carries ALPHA-110
      const jira = await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, includeOwn: 'true', externalSystem: 'jira' } });
      const jiraEntities = (jira.body.data as { entities: { entityId: string; externalRefs: { system: string; key: string }[] }[] }[]).flatMap((item) => item.entities);
      expect(jiraEntities.length).toBeGreaterThan(0);
      for (const entity of jiraEntities) expect(entity.externalRefs.some((ref) => ref.system === 'jira')).toBe(true);
      expect((await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, includeOwn: 'true', externalSystem: 'confluence' } })).body.data).toEqual([]);

      // detail: fields (default) carries the changed paths, diff the values, none neither
      const fields = (await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, projectId: 'alpha-upgrade' } })).body.data[0].entities[0];
      expect(fields).toMatchObject({ entityType: 'milestones', action: 'update', projectKey: 'alpha-upgrade', changedPaths: ['/name'] });
      expect(fields.diff).toBeUndefined();
      const diff = (await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, projectId: 'alpha-upgrade', detail: 'diff' } })).body.data[0].entities[0];
      expect(diff.diff).toEqual([{ path: '/name', before: 'Design approved', after: 'Design approved (slipped)' }]);
      const none = (await r.call('GET', '/changes/feed', { query: { after: latest.body.page.nextCursor, projectId: 'alpha-upgrade', detail: 'none' } })).body.data[0].entities[0];
      expect(none.changedPaths).toEqual([]);

      // since: the first change set committed on or after that day (settings time zone); a later day gives the newest cursor
      // the staged loader (R1-BASE) wrote on 2026-12-01 and 2026-12-03; the test's own writes are on 2026-12-04
      const sinceStart = await r.call('GET', '/changes/feed', { query: { since: '2026-12-01', limit: '200' } });
      expect(sinceStart.body.data.length).toBe(Math.min(200, total + 2)); // the session's own write is left out
      const sinceToday = await r.call('GET', '/changes/feed', { query: { since: '2026-12-04', limit: '200' } });
      expect(sinceToday.body.data.map((item: { changeSetId: string }) => item.changeSetId)).toEqual([first, second]);
      const sinceLater = await r.call('GET', '/changes/feed', { query: { since: '2026-12-05' } });
      expect(sinceLater.body.data).toEqual([]);
      expect(decodeFeedCursor(sinceLater.body.page.nextCursor as string)).toBe(newestSeq + 3);
      expect((await r.call('GET', '/changes/feed', { query: { since: 'tomorrow' } })).status).toBe(422);

      // changes.list: newest first, an opaque list cursor, filters, undoable
      const list = await r.call('GET', '/changes', { query: { limit: '2' } });
      expect(list.status, JSON.stringify(list.body)).toBe(200);
      expect((list.body.data as { id: string }[]).map((row) => row.id)).toEqual([sessionWrite.body.changeSetId, second]);
      expect(list.body.data[0]).not.toHaveProperty('seq');
      const next = await r.call('GET', '/changes', { query: { limit: '2', cursor: list.body.page.nextCursor } });
      expect((next.body.data as { id: string }[])[0]?.id).toBe(first);
      expect((await r.call('GET', '/changes', { query: { limit: '2', cursor: list.body.page.nextCursor, channel: 'api' } })).body.code).toBe('invalid_cursor'); // another filter
      expect(((await r.call('GET', '/changes', { query: { channel: 'api' } })).body.data as { id: string }[]).map((row) => row.id)).toEqual([second, first]);
      expect(((await r.call('GET', '/changes', { query: { projectId: fixtureId('beta-migration'), channel: 'api' } })).body.data as { id: string }[]).map((row) => row.id)).toEqual([second]);
      expect(((await r.call('GET', '/changes', { query: { 'at.gte': '2026-12-04T15:04:06.000Z', channel: 'api,ui' } })).body.data as unknown[]).length).toBe(3);
      expect((await r.call('GET', '/changes', { query: { actorId: 'usr_system', limit: '200' } })).body.data).toHaveLength(total - 1); // all but the staged re-plan (R1-BASE), written by the owner user
      expect(((await r.call('GET', '/changes', { query: { actorId: 'usr_owner', limit: '200' } })).body.data as { reason: string }[]).map((row) => row.reason)).toContain('Re-plan after vendor slip');
      expect((await r.call('GET', '/changes', { query: { bogus: 'x' } })).body.errors[0].code).toBe('unknown_filter');
      expect((await r.call('GET', '/changes', { query: { sort: 'seq' } })).status).toBe(422);
      const undone = await r.call('POST', `/changes/${first}/undo`, { token: true, body: { reason: 'The slip was wrong.' } });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      const eligible = ((await r.call('GET', '/changes', { query: { undoable: 'true', channel: 'api' } })).body.data as { id: string }[]).map((row) => row.id);
      expect(eligible).toEqual([second]); // the original is undone and the undo is an undo
      expect(((await r.call('GET', '/changes', { query: { undoable: 'false', channel: 'api' } })).body.data as { id: string }[]).map((row) => row.id)).toEqual([undone.body.changeSetId, first]);

      // changes.get: the stored change set, never `seq`; expand adds the operations and the audit records
      const got = await r.call('GET', `/changes/${first}`);
      expect(got.status, JSON.stringify(got.body)).toBe(200);
      expect(got.body.data).toMatchObject({ id: first, channel: 'api', reason: 'Slip the design date.', undoneBy: undone.body.changeSetId, undoes: null, redoneBy: null, summary: '1 updated', actor: { userId: 'usr_owner', name: 'API token' } });
      expect(got.body.data).not.toHaveProperty('seq');
      expect(got.body.data).not.toHaveProperty('operations');
      expect(got.body.data.entities).toEqual([expect.objectContaining({ entityType: 'milestones', projectId: fixtureId('alpha-upgrade'), versionBefore: 2, versionAfter: 3 })]);
      const expanded = await r.call('GET', `/changes/${first}`, { query: { expand: 'operations,audit' } });
      expect(expanded.body.data.operations).toEqual([expect.objectContaining({ op: 'update', entity: 'milestones' })]);
      expect(expanded.body.data.audit).toEqual([expect.objectContaining({ entityType: 'milestones', reason: 'Slip the design date.', changeSetId: first })]);
      expect((await r.call('GET', `/changes/${first}`, { query: { expand: 'nope' } })).status).toBe(422);
      expect((await r.call('GET', '/changes/chs_01JD5K8Q2M7R4T9W3XAB6C0DEF')).status).toBe(404);

      // never the presentation audience (API-144 rule 8)
      for (const url of ['/changes', '/changes/feed', `/changes/${first}`]) expect((await r.call('GET', url, { query: { audience: 'presentation' } })).status, url).toBe(403);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('R3-UNDO [api] expand=labels on changes.list and changes.get names each record, its project and the changed paths; an allocation is named for its person, also once it is removed; without it nothing is added', async () => {
    const clock = new TestClock();
    const r = await fixtureApp('p6labels', clock);
    try {
      const moved = await patchMilestone(r, clock, 'alpha-upgrade', 1, { name: 'Design approved (slipped)' }, 'Slip the design date.');
      const row = (await r.db.collection('assignments').findOne({ projectId: fixtureId('alpha-upgrade') as never })) as unknown as { _id: string; version: number; personId: string };
      const person = (await r.db.collection('people').findOne({ _id: row.personId as never })) as unknown as { name: string };
      clock.advance(SECOND);
      const removed = await r.call('DELETE', `/assignments/${row._id}`, { ifMatch: row.version });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);

      const listed = await r.call('GET', '/changes', { query: { limit: '2', expand: 'labels' } });
      expect(listed.status, JSON.stringify(listed.body)).toBe(200);
      const sets = listed.body.data as { id: string; channel: string; entities: Record<string, unknown>[] }[];
      expect(sets.map((set) => set.id)).toEqual([removed.body.changeSetId, moved]);
      expect(sets.map((set) => set.channel)).toEqual(['ui', 'api']);
      expect(sets[0]?.entities).toContainEqual(expect.objectContaining({ entityType: 'assignments', entityId: row._id, action: 'delete', label: person.name, projectKey: 'alpha-upgrade', projectTitle: 'Alpha Upgrade', changedPaths: [] }));
      expect(sets[1]?.entities).toEqual([expect.objectContaining({ entityType: 'milestones', label: 'Design approved (slipped)', projectKey: 'alpha-upgrade', changedPaths: ['/name'] })]);
      const one = await r.call('GET', `/changes/${moved}`, { query: { expand: 'labels' } });
      expect(one.body.data.entities).toEqual(sets[1]?.entities);

      const plain = (await r.call('GET', '/changes', { query: { limit: '1' } })).body.data[0].entities[0];
      for (const key of ['label', 'projectKey', 'projectTitle', 'changedPaths']) expect(plain).not.toHaveProperty(key);
      expect((await r.call('GET', '/changes', { query: { expand: 'nope' } })).status).toBe(422);
      expect((await r.call('GET', '/changes', { query: { expand: 'labels', limit: '51' } })).status).toBe(422);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('P06-AC-32 [api] a change set written over the token (channel api) appears in the feed read by a session with its reason, actor and the Jira reference of the entity; the writer\'s own feed excludes it unless includeOwn=true', async () => {
    await secondChannelLeg(); // the MCP leg carried by P12c (Part 12 section 5)
    const clock = new TestClock();
    const r = await fixtureApp('p6jira', clock);
    try {
      const before = await r.call('GET', '/changes/feed', { query: { after: 'latest' } });
      const id = await patchMilestone(r, clock, 'alpha-upgrade', 1, { date: '2027-03-05' }, 'test slip');

      // read over a second channel (a session, channel ui): the item carries the reason, the actor and jira / ALPHA-110
      const feed = await r.call('GET', '/changes/feed', { query: { after: before.body.page.nextCursor } });
      expect(feed.body.data).toHaveLength(1);
      expect(feed.body.data[0]).toMatchObject({ changeSetId: id, reason: 'test slip', channel: 'api', actor: { userId: 'usr_owner', name: 'API token' } });
      expect(feed.body.data[0].entities).toEqual([
        expect.objectContaining({ entityType: 'milestones', projectId: fixtureId('alpha-upgrade'), projectKey: 'alpha-upgrade', action: 'update', version: 3, /* the staged re-plan (R1-BASE) moved this milestone once */ label: 'Design approved' /* OWN-D7: the label of a new change set carries the name, no number */, changedPaths: ['/date'], externalRefs: [{ system: 'jira', key: 'ALPHA-110', url: null, note: null }] }),
      ]);

      // the REST bearer caller does not see its own change set unless includeOwn=true
      expect((await r.call('GET', '/changes/feed', { token: true, query: { after: before.body.page.nextCursor } })).body.data).toEqual([]);
      const own = await r.call('GET', '/changes/feed', { token: true, query: { after: before.body.page.nextCursor, includeOwn: 'true' } });
      expect((own.body.data as { changeSetId: string }[]).map((item) => item.changeSetId)).toEqual([id]);
      // the system and migration channels are nobody's own: the fixture's change sets show for every caller
      expect((await r.call('GET', '/changes/feed', { token: true, query: { after: 'start', limit: '1' } })).body.data[0]).toMatchObject({ channel: 'system' });
    } finally {
      await r.close();
    }
  }, 60_000);
});
