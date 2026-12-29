import { afterAll, describe, expect, it } from 'vitest';
import { TestClock } from '../support/access.ts';
import { fixtureApp, fixtureId } from '../support/projects.ts';
import { dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

interface FeedItem {
  changeSetId: string;
  reason: string | null;
  channel: string;
  actor: { userId: string; name: string };
  entities: { entityType: string; entityId: string; projectKey?: string; label?: string; action: string; externalRefs: { system: string; key: string }[] }[];
}

describe('staged fixture feed', () => {
  it('P06-AC-02 [api] the stage-2 change set is in changes.feed with its reason, its actor and ALPHA-110 on Alpha milestone 1; a caller\'s own changes are left out unless includeOwn=true, and the loader\'s (channel system) are in every caller\'s feed', async () => {
    const clock = new TestClock();
    const r = await fixtureApp('p6staged', clock);
    try {
      const feedOf = async (token: boolean, query: Record<string, string> = {}): Promise<FeedItem[]> => {
        const response = await r.call('GET', '/changes/feed', { token, query: { after: 'start', limit: '200', ...query } });
        expect(response.status, JSON.stringify(response.body)).toBe(200);
        return response.body.data as FeedItem[];
      };

      // the re-plan: one change set, the owner user, on the seeding channel, in the feed of a session and of a token alike
      for (const token of [false, true]) {
        const feed = await feedOf(token);
        const replans = feed.filter((item) => item.reason === 'Re-plan after vendor slip');
        expect(replans, token ? 'token' : 'session').toHaveLength(1);
        const replan = replans[0] as FeedItem;
        expect(replan).toMatchObject({ channel: 'system', actor: { userId: 'usr_owner', name: 'Owner' } });
        const milestone = replan.entities.find((entity) => entity.entityType === 'milestones' && entity.projectKey === 'alpha-upgrade' && entity.action === 'update');
        expect(milestone, 'Alpha milestone 1').toMatchObject({ projectKey: 'alpha-upgrade', action: 'update', label: 'Design approved' /* OWN-D7: the label carries the name, no number */ });
        expect(milestone?.externalRefs).toEqual([expect.objectContaining({ system: 'jira', key: 'ALPHA-110' })]);
        // the loader's earlier change sets (as usr_system) come before it, and are in the feed too
        const index = feed.indexOf(replan);
        expect(index).toBeGreaterThan(0);
        expect(feed.slice(0, index).every((item) => item.channel === 'system' && item.actor.userId === 'usr_system')).toBe(true);
        expect(index).toBe(feed.length - 1); // the re-plan is the last thing the loader writes
        // filtered by the external system the entity carries
        const jira = await feedOf(token, { externalSystem: 'jira' });
        expect(jira.some((item) => item.reason === 'Re-plan after vendor slip')).toBe(true);
      }

      // a token write over REST (channel api): absent from that caller's own feed, present with includeOwn=true, and in the session's feed
      const latest = await r.call('GET', '/changes/feed', { query: { after: 'latest' } });
      const cursor = latest.body.page.nextCursor as string;
      clock.advance(1000);
      const milestone = (await r.db.collection('milestones').findOne({ projectId: fixtureId('alpha-upgrade') as never, number: 1 })) as unknown as { _id: string; version: number };
      const patched = await r.call('PATCH', `/milestones/${milestone._id}`, { token: true, ifMatch: milestone.version, body: { name: 'Design approved (again)', reason: 'Own change' } });
      expect(patched.status, JSON.stringify(patched.body)).toBe(200);
      const own = patched.body.changeSetId as string;
      expect((await r.call('GET', '/changes/feed', { token: true, query: { after: cursor } })).body.data).toEqual([]);
      const withOwn = await r.call('GET', '/changes/feed', { token: true, query: { after: cursor, includeOwn: 'true' } });
      expect((withOwn.body.data as FeedItem[]).map((item) => item.changeSetId)).toEqual([own]);
      expect(((await r.call('GET', '/changes/feed', { query: { after: cursor } })).body.data as FeedItem[]).map((item) => item.changeSetId)).toEqual([own]);
    } finally {
      await r.close();
    }
  }, 60_000);
});
