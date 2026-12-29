// REL-AC-11 (REL-028, MCP-607): MCP connects with the environment token; tools/list is exactly the built tools; plan_summary succeeds;
// a wrong token is refused (exit 3 in the Inspector smoke, P12-AC-09); docs/mcp.md holds only the placeholder. Also: the guide
// is one text over REST, get_guide and pp://guide (MCP-301), and the resources of this slice render.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness, textOf } from './harness.ts';
import type { Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await startHarness('p12rel11');
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});

describe('connection', () => {
  it('REL-AC-11 [mcp] MCP connects with the environment token, tools/list returns exactly the built tools, plan_summary succeeds, a wrong token is refused, and docs/mcp.md contains only the placeholder ${PP_API_TOKEN}', async () => {
    const client = await h.connect('auto');
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    // REL-028: the set is 46 tools (23 readers, 23 writers; OWN-D25 added three, OWN-D120 removed two and OWN-D121 three, OWN-D145 added one, OWN-D147 `search`), without the seven tools of later slices
    expect(names).toHaveLength(46);
    expect(names).toEqual(expect.arrayContaining(['plan_summary', 'apply_changes', 'undo_change', 'delete_project', 'update_settings']));
    for (const later of ['propose_changes', 'withdraw_proposal', 'accept_proposal', 'reject_proposal', 'list_proposals', 'get_proposal', 'export_plan']) expect(names, later).not.toContain(later);
    const summary = await client.callTool({ name: 'plan_summary', arguments: {} });
    expect(summary.isError ?? false).toBe(false);
    expect((summary.structuredContent as { data: { feedCursor: string } }).data.feedCursor).toBeTruthy();
    expect(textOf(summary)).toMatch(/^plan summary/);
    await expect(h.connect('auto', `${h.token}x`)).rejects.toThrow();
    await expect(h.connect('legacy', null)).rejects.toThrow();

    const docs = readFileSync(fileURLToPath(new URL('../../../../README.md', import.meta.url)), 'utf8');
    expect(docs).not.toMatch(/pp_[A-Za-z0-9_-]{20,}/);
    expect(docs).not.toContain(h.token);

    // the guide: one text over REST, the tool and the resource; tagged units of unbuilt tools are absent, rule 23 leaves a gap
    const rest = (await h.app.inject({ method: 'GET', url: '/api/v1/guide', headers: { authorization: `Bearer ${h.token}` } })).json().data as { version: string; text: string };
    const tool = (await client.callTool({ name: 'get_guide', arguments: {} })).structuredContent as { data: { text: string } };
    const resource = await client.readResource({ uri: 'pp://guide' });
    expect(tool.data.text).toBe(rest.text);
    expect((resource.contents[0] as { text: string }).text).toBe(rest.text);
    expect(rest.text.startsWith('version:')).toBe(true);
    expect(rest.text.length).toBeLessThanOrEqual(16_000); // OWN-D63 (2026-12-21): 12 000 before
    expect(rest.text).not.toMatch(/propose_changes|accept_proposal|\[accounts\]|\n23\. /);
    expect(rest.text).toContain('\n24. ');
    expect((await h.app.inject({ method: 'GET', url: '/api/v1/guide?section=No+such+section', headers: { authorization: `Bearer ${h.token}` } })).statusCode).toBe(404);

    const plan = await client.readResource({ uri: 'pp://plan' });
    expect((plan.contents[0] as { text: string }).text).toMatch(/^# Plan/);
    const project = await client.readResource({ uri: 'pp://projects/alpha-upgrade' });
    expect((project.contents[0] as { text: string }).text).toContain('alpha-upgrade');
  });
});
