import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf } from '../support/ref.ts';
import { fixtureApp, fixtureId } from '../support/projects.ts';
import type { Ref } from '../support/ref.ts';

afterAll(dropTestDbs);

const keys = async (r: Ref, query: Record<string, string> = {}): Promise<string[]> => {
  const response = await r.call('GET', '/projects', { query });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return (response.body.data as { key: string }[]).map((row) => row.key);
};
const goalId = async (r: Ref, name: string): Promise<string> => String((await r.db.collection('goals').findOne({ name }))?._id);
const groupId = async (r: Ref, name: string): Promise<string> => String((await r.db.collection('groups').findOne({ name }))?._id);
const patch = async (r: Ref, key: string, body: Record<string, unknown>) => {
  const response = await r.call('PATCH', `/projects/${key}`, { ifMatch: etagOf((await r.call('GET', `/projects/${key}`)).headers), body });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
};

// OWN-D24: the default sort is the entered start date (none last), then key; rank plays no part
const PLAN_ORDER = ['eta-reporting', 'beta-migration', 'restricted-delta', 'gamma-hand-over', 'epsilon-data-cleanse', 'restricted-sigma', 'alpha-upgrade', 'zeta-portal-refresh', 'kappa-vendor-review'];

describe('projects.list', () => {
  it('P03-AC-06 [api] projects.list: every filter, default sort startDate then key (OWN-D24), inPlan, closed projects need inPlan=false, includeDeleted, q, cursor paging, expansions', async () => {
    const r = await fixtureApp('p3list');
    try {
      // default: the proposed, active and paused projects, in plan order (BR-ORDER: Beta follows Alpha, its group-mate)
      expect(await keys(r)).toEqual(PLAN_ORDER);
      // inPlan=true: the nine plan projects (the owner sees the restricted ones; the viewer's seven are R4-RESTRICTED)
      expect(await keys(r, { inPlan: 'true' })).toEqual(PLAN_ORDER);
      // closed projects need inPlan=false or an explicit lifecycle
      expect((await keys(r, { inPlan: 'false' })).sort()).toEqual(['iota-chat-pilot', 'theta-legacy-retire']);
      expect(await keys(r, { lifecycle: 'complete' })).toEqual(['theta-legacy-retire']);
      expect((await keys(r, { lifecycle: 'complete,deferred' })).sort()).toEqual(['iota-chat-pilot', 'theta-legacy-retire']);
      expect(await keys(r, { lifecycle: 'proposed' })).toEqual(['zeta-portal-refresh']);
      expect(await keys(r, { lifecycle: 'paused,proposed' })).toEqual(['eta-reporting', 'zeta-portal-refresh']);

      // the other filters
      expect(await keys(r, { health: 'at-risk' })).toEqual(['beta-migration']);
      expect(await keys(r, { type: 'event' })).toEqual(['eta-reporting']);
      expect(await keys(r, { goalId: await goalId(r, 'Security first') })).toEqual(['restricted-delta', 'restricted-sigma', 'alpha-upgrade']);
      expect(await keys(r, { groupId: await groupId(r, 'Platform renewal') })).toEqual(['beta-migration', 'alpha-upgrade']);
      expect(await keys(r, { groupId: 'none' })).toEqual(['restricted-delta', 'gamma-hand-over', 'epsilon-data-cleanse', 'restricted-sigma', 'kappa-vendor-review']);
      expect(await keys(r, { personId: 'per_01JD5K8Q2M7R4T9W3XAB6C0DEF' })).toEqual([]); // no assignment of this person
      expect(await keys(r, { 'rank.gte': '5', 'rank.lte': '9' })).toEqual(['eta-reporting', 'epsilon-data-cleanse', 'zeta-portal-refresh', 'kappa-vendor-review']);
      expect(await keys(r, { visibility: 'restricted' })).toEqual(['restricted-delta', 'restricted-sigma']);
      await patch(r, 'gamma-hand-over', { tags: ['handover', 'support'] });
      expect(await keys(r, { tag: 'handover' })).toEqual(['gamma-hand-over']);
      expect(await keys(r, { tag: 'nothing' })).toEqual([]);
      // OWN-D44: a project's reference is its epic (upper-cased); the filters read it through externalRefKeys
      await patch(r, 'alpha-upgrade', { epic: 'abc-1' });
      expect(await keys(r, { externalRef: 'jira:abc-1' })).toEqual(['alpha-upgrade']);
      expect(await keys(r, { externalSystem: 'jira' })).toEqual(['beta-migration', 'alpha-upgrade']) // the fixture gives Beta a Jira reference too;
      expect(await keys(r, { hasExternalRef: 'true' })).toEqual(['beta-migration', 'alpha-upgrade']);
      expect(await keys(r, { hasExternalRef: 'false' })).toEqual(PLAN_ORDER.filter((key) => key !== 'alpha-upgrade' && key !== 'beta-migration'));

      // q over title, key, summary and tags (OWN-D129: no aliases) (case- and diacritic-insensitive substring)
      expect(await keys(r, { q: 'KESTREL' })).toEqual(['restricted-delta']);
      expect(await keys(r, { q: 'alpha' })).toEqual(['alpha-upgrade']);
      expect(await keys(r, { q: 'gamma hand-over' })).toEqual(['gamma-hand-over']);
      expect(await keys(r, { q: 'gamma handover' })).toEqual([]); // OWN-D129: only an alias had these words
      expect(await keys(r, { q: 'handover' })).toEqual(['gamma-hand-over']); // the tag
      expect(await keys(r, { q: 'portal' })).toEqual(['zeta-portal-refresh']);

      // sorts
      expect(await keys(r, { sort: 'title' })).toEqual([...PLAN_ORDER].sort((a, b) => titleOf(a).localeCompare(titleOf(b))));
      expect((await keys(r, { sort: '-key' }))[0]).toBe('zeta-portal-refresh');
      expect((await keys(r, { sort: 'rank' })).slice(0, 3)).toEqual(['alpha-upgrade', 'gamma-hand-over', 'beta-migration']);
      expect((await keys(r, { sort: 'startDate' }))[0]).toBe('eta-reporting');
      expect(await keys(r, { sort: 'updatedAt' })).toHaveLength(9);
      expect((await r.call('GET', '/projects', { query: { sort: 'size' } })).status).toBe(422);

      // cursor paging: pages of 4 cover the list once, in order, and `count` reports the total
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page: { status: number; body: { data: { key: string }[]; page: { nextCursor: string | null; hasMore: boolean; total?: number } } } = await r.call('GET', '/projects', { query: { limit: '4', count: 'true', ...(cursor ? { cursor } : {}) } });
        expect(page.status).toBe(200);
        expect(page.body.page.total).toBe(9);
        seen.push(...page.body.data.map((row) => row.key));
        cursor = page.body.page.nextCursor;
        pages += 1;
      } while (cursor);
      expect(pages).toBe(3);
      expect(seen).toEqual(PLAN_ORDER);
      // a cursor from another filter is refused
      const first = await r.call('GET', '/projects', { query: { limit: '2' } });
      expect((await r.call('GET', '/projects', { query: { limit: '2', health: 'at-risk', cursor: first.body.page.nextCursor } })).body.code).toBe('invalid_cursor');

      // expansions
      const expanded = await r.call('GET', '/projects', { query: { expand: 'goals,group,attachments,counts', q: 'alpha', limit: '1' } });
      expect(expanded.body.data[0]).toMatchObject({ key: 'alpha-upgrade', group: { name: 'Platform renewal' } });
      expect(expanded.body.data[0].goals.map((goal: { name: string }) => goal.name).sort()).toEqual(['Platform health', 'Security first']);
      expect(expanded.body.data[0].attachments).toHaveLength(3);
      expect(expanded.body.data[0].counts).toBeDefined();
      const calc = await r.call('GET', '/projects', { query: { expand: 'calc', q: 'alpha', limit: '2' } }); // `expand=calc` since P5c (API-056)
      expect(calc.status).toBe(200);
      expect(calc.body.data[0].calc.schedule).toMatchObject({ state: 'scheduled', finishSource: 'calculated' });
      expect((await r.call('GET', '/projects', { query: { expand: 'bogus' } })).status).toBe(422);

      // includeDeleted
      const gone = await r.call('DELETE', `/projects/${fixtureId('kappa-vendor-review')}`, { ifMatch: etagOf((await r.call('GET', `/projects/${fixtureId('kappa-vendor-review')}`)).headers), query: { reason: 'Test delete.' } });
      expect(gone.status).toBe(200);
      expect(await keys(r)).not.toContain('kappa-vendor-review');
      expect(await keys(r, { includeDeleted: 'true' })).toContain('kappa-vendor-review');
      expect((await r.call('GET', '/projects/kappa-vendor-review')).status).toBe(404);
      expect((await r.call('GET', '/projects/kappa-vendor-review', { query: { includeDeleted: 'true' } })).status).toBe(200);
    } finally {
      await r.close();
    }
  }, 60_000);
});

const TITLES: Record<string, string> = {
  'alpha-upgrade': 'Alpha Upgrade', 'beta-migration': 'Beta Migration', 'gamma-hand-over': 'Gamma Hand-over', 'restricted-delta': 'Delta', 'epsilon-data-cleanse': 'Epsilon Data Cleanse',
  'zeta-portal-refresh': 'Zeta Portal Refresh', 'eta-reporting': 'Eta Reporting', 'kappa-vendor-review': 'Kappa Vendor Review', 'restricted-sigma': 'Sigma',
};
const titleOf = (key: string): string => TITLES[key] as string;
