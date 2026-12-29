// OWN-D129 (2026-12-26): a project has no aliases; it is found by title, key, tags and summary, and an old key still redirects. A person keeps aliases. Synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { startHarness } from '../p12/harness.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const REASON = 'OWN-D129 test.';
const ok = async (answer: Promise<{ status: number; body: Json }>): Promise<Json> => {
  const got = await answer;
  expect(got.status, JSON.stringify(got.body)).toBeLessThan(300);
  return got.body;
};

describe('OWN-D129 the aliases of a project are removed', () => {
  it('OWN-D129-AC-03 [api] projects.create and update, changes.apply and changes.preview answer 422 unrecognized_keys naming aliases and write nothing; no project read returns it; a person keeps aliases', async () => {
    const r = await refApp({ label: 'own129api' });
    try {
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04' });
      const sets = await r.db.collection('changeSets').countDocuments({});
      for (const aliases of [['Other name'], []]) {
        const create = { op: 'create', entity: 'projects', data: { key: 'other-one', title: 'Other One', aliases } };
        const update = { op: 'update', entity: 'projects', id: p.id, expectedVersion: 1, data: { aliases } };
        const answers = [
          await r.call('POST', '/projects', { body: { key: 'other-one', title: 'Other One', aliases } }),
          await r.call('PATCH', `/projects/${p.key}`, { ifMatch: 1, body: { aliases } }),
          await r.call('POST', '/changes', { body: { operations: [create], reason: REASON } }),
          await r.call('POST', '/changes', { body: { operations: [update], reason: REASON } }),
        ];
        for (const answer of answers) {
          expect(answer.status, JSON.stringify(answer.body)).toBe(422);
          expect(answer.body.errors).toEqual([expect.objectContaining({ code: 'unrecognized_keys', path: expect.stringMatching(/\/aliases$/) })]);
        }
        expect(JSON.stringify((await r.call('POST', '/changes/preview', { body: { operations: [create], reason: REASON } })).body)).toContain('unrecognized_keys');
      }
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(sets);
      for (const url of [`/projects/${p.key}`, '/projects', `/plan/projects/${p.key}`, '/plan/projects']) expect(JSON.stringify(await ok(r.call('GET', url))), url).not.toContain('"aliases"');
      expect((await ok(r.call('POST', '/people', { body: { name: 'Avery', kind: 'team', aliases: ['AJ'] } }))).data.aliases).toEqual(['AJ']);
    } finally {
      await r.close();
    }
  });

  it('OWN-D129-AC-04 [api] a project is found by title, key, tag and summary, and by a key it had before', async () => {
    const r = await refApp({ label: 'own129find' });
    try {
      const made = (await ok(r.call('POST', '/projects', { body: { key: 'first-key', title: 'Harbour Works', summary: 'Rebuild the quay.', tags: ['marine'], lifecycle: 'active', startDate: '2027-01-04' } }))).data;
      const renamed = await r.call('POST', '/projects/first-key/rename-key', { ifMatch: made.version, body: { key: 'second-key' } });
      expect(renamed.status, JSON.stringify(renamed.body)).toBeLessThan(300);
      for (const url of ['/projects', '/plan/projects']) {
        for (const q of ['harbour', 'second-key', 'marine', 'quay']) expect((await ok(r.call('GET', url, { query: { q } }))).data.map((row: Json) => row.id), `${url} ${q}`).toEqual([made.id]);
        expect((await ok(r.call('GET', url, { query: { q: 'jetty' } }))).data).toEqual([]);
      }
      const old = await r.call('GET', '/projects/first-key');
      expect(old.status).toBe(308);
      expect(String(old.headers.location)).toContain('/projects/second-key');
    } finally {
      await r.close();
    }
  });

  it('OWN-D129-AC-05 [mcp] create_project, update_project and apply_changes refuse aliases; a retired key still resolves; no project tool names an alias', async () => {
    const h = await startHarness('own129mcp');
    try {
      const client = await h.connect();
      const alpha = (await h.db.collection('projects').findOne({ key: 'alpha-upgrade' })) as unknown as Json;
      const calls: [string, Json][] = [
        ['create_project', { key: 'new-one', title: 'New One', aliases: ['x'], reason: REASON }],
        ['update_project', { projectRef: 'alpha-upgrade', expectedVersion: alpha.version, aliases: ['x'], reason: REASON }],
        ['apply_changes', { operations: [{ op: 'update', entity: 'projects', id: alpha._id, expectedVersion: alpha.version, data: { aliases: [] } }], reason: REASON }],
      ];
      for (const [name, args] of calls) {
        const answer = await client.callTool({ name, arguments: args });
        expect(answer.isError, name).toBe(true);
        expect(answer.structuredContent, name).toMatchObject({ code: 'validation', errors: [{ code: 'unrecognized_keys', path: expect.stringMatching(/aliases$/) }] });
      }
      for (const tool of (await client.listTools()).tools.filter((entry) => /project/.test(entry.name))) expect(JSON.stringify([tool.description, tool.inputSchema]), tool.name).not.toMatch(/alias/i);
      await h.db.collection('projects').updateOne({ _id: alpha._id as never }, { $set: { previousKeys: [{ key: 'alpha-old', until: '2026-11-01' }] } });
      expect(((await client.callTool({ name: 'get_project', arguments: { projectRef: 'alpha-old' } })).structuredContent as Json).data.id).toBe(alpha._id);
    } finally {
      await h.close();
    }
  });
});
