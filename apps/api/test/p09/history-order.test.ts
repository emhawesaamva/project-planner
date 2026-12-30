// Owner 2026-12-30: the change history is in the order the changes were saved, whatever their times say: a write that began first can be saved last, and
// several can have one time. REST, and the connector's list_changes. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../p12/harness.ts';
import type { Harness } from '../p12/harness.ts';
import { dropTestDbs } from '../support/testdb.ts';

let h: Harness;
/** The change sets in the order they were saved. */
const saved: string[] = [];
let agent: Awaited<ReturnType<Harness['connect']>>;
type Page = { data: { id: string }[]; page: { hasMore: boolean; nextCursor: string | null } };

const tool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const result = await agent.callTool({ name, arguments: args });
  expect(result.isError, JSON.stringify(result.structuredContent).slice(0, 600)).not.toBe(true);
  return result.structuredContent as Record<string, unknown>;
};
/** Every page of the connector's list, two at a time. */
async function pages(args: Record<string, unknown> = {}): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const page = (await tool('list_changes', { limit: 2, ...args, ...(cursor === null ? {} : { cursor }) })) as unknown as Page;
    ids.push(...page.data.map((row) => row.id));
    cursor = page.page.hasMore ? page.page.nextCursor : null;
  } while (cursor !== null && ids.length < 50);
  return ids.filter((id) => saved.includes(id));
}

beforeAll(async () => {
  h = await startHarness('p9order');
  agent = await h.connect();
  for (let n = 1; n <= 7; n += 1) {
    const done = await tool('apply_changes', { reason: 'Owner asked for this on 2026-12-04', operations: [{ op: 'create', entity: 'people', data: { name: `Order ${n}`, kind: 'team' } }] });
    saved.push(done.changeSetId as string);
  }
}, 60_000);
afterAll(async () => { await h.close(); await dropTestDbs(); });

describe('the order of the change history', () => {
  for (const [title, minuteOf] of [
    ['all at one time', () => 0],
    ['times that run against the order', (n: number) => -n],
    ['times that go to and fro', (n: number) => (n % 3) * 5],
  ] as const) {
    it(`owner 2026-12-30 [mcp, api] ${title}: newest first as they were saved, no page misses or repeats one`, async () => {
      for (const [n, id] of saved.entries()) await h.db.collection('changeSets').updateOne({ _id: id as never }, { $set: { at: new Date(Date.UTC(2026, 11, 4, 12, minuteOf(n))) } });
      expect(await pages()).toEqual([...saved].reverse());
      expect(await pages({ limit: 50 })).toEqual([...saved].reverse());
      const rest = await h.app.inject({ method: 'GET', url: '/api/v1/changes?limit=50', headers: { authorization: `Bearer ${h.token}` } });
      expect((rest.json() as Page).data.map((row) => row.id).filter((id) => saved.includes(id))).toEqual([...saved].reverse());
    });
  }
});
