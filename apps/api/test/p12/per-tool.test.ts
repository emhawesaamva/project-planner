// P12-AC-04 (MCP-002, MCP-005, MCP-006, MCP-602): the read tools of P12b (happy path, invalid input, REST parity) and, from P12c, the
// writers (invalid input for all 23; the happy paths and the error legs are asserted per tool in writers.test.ts, hub-sync.test.ts and
// the carried tests). The scope/role matrix leg runs once R4-ACCOUNTS enforces scopes (simple access mode: the one token holds every scope).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness, textOf } from './harness.ts';
import type { Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await startHarness('p12tool');
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});

/** One call per tool with the arguments of its section 5 example (synthetic fixture `plan`). */
const CALLS: Record<string, Record<string, unknown>> = {
  plan_summary: {},
  get_guide: {},
  get_reference_data: { kinds: ['goals', 'bands'] },
  list_projects: { limit: 5 },
  get_project: { projectRef: 'alpha-upgrade', expand: ['milestones', 'calc'] },
  list_milestones: { projectId: 'alpha-upgrade' },
  list_tasks: { projectId: 'alpha-upgrade' },
  list_waits: { projectId: 'alpha-upgrade' },
  search: { q: 'vendor', kinds: ['milestone', 'person'], limit: 5 },
  list_people: {},
  get_person: { personId: 'Avery' },
  get_load: { from: '2027-01', to: '2027-03' },
  get_dependency_tracker: {},
  get_schedule_notes: { projectId: 'alpha-upgrade' },
  get_plan_health: {},
  get_roadmap: {},
  get_quarters: {},
  size_project: { projectRef: 'alpha-upgrade' },
  preview_finish_by: { projectRef: 'alpha-upgrade', date: '2027-01-29' },
  get_changes: { after: 'start', limit: 3 },
  list_changes: { limit: 3 },
  find_by_external_ref: { system: 'jira' },
  preview_changes: { operations: [{ op: 'update', entity: 'projects', id: 'alpha-upgrade', expectedVersion: 4, data: { summary: 'x' } }] },
};

describe('read tools', () => {
  it('P12-AC-04 [mcp] every read tool answers its happy path (structuredContent present, text at most 600 characters), an unknown argument is isError validation, and compact:false equals the REST data', async () => {
    const client = await h.connect();
    const all = (await client.listTools()).tools;
    const tools = all.filter((tool) => tool.annotations?.readOnlyHint === true);
    expect(Object.keys(CALLS).sort()).toEqual(tools.map((tool) => tool.name).sort());
    for (const tool of tools) {
      const result = await client.callTool({ name: tool.name, arguments: CALLS[tool.name] ?? {} });
      expect(result.isError ?? false, `${tool.name}: ${textOf(result)}`).toBe(false);
      const structured = result.structuredContent as { data?: unknown; tool?: { requestId?: string } };
      expect(structured.data, tool.name).toBeDefined();
      expect(structured.tool?.requestId, tool.name).toBeTruthy();
      expect(textOf(result).length, tool.name).toBeLessThanOrEqual(600);

      const bad = await client.callTool({ name: tool.name, arguments: { ...(CALLS[tool.name] ?? {}), notAnArgument: 1 } });
      expect(bad.isError, tool.name).toBe(true);
      expect(bad.structuredContent, tool.name).toMatchObject({ code: 'validation', errors: [{ code: 'unrecognized_keys', path: 'notAnArgument' }] });
      expect(textOf(bad), tool.name).toMatch(/^ERROR validation \(422\): unrecognized_keys/);
    }

    // the 23 writers: an unknown argument is `unrecognized_keys` before anything runs, and the MCP-only arguments are per tool (section 3.5)
    const writers = all.filter((tool) => tool.annotations?.readOnlyHint === false);
    expect(writers).toHaveLength(23);
    for (const tool of writers) {
      const bad = await client.callTool({ name: tool.name, arguments: { notAnArgument: 1 } });
      expect(bad.isError, tool.name).toBe(true);
      expect(bad.structuredContent, tool.name).toMatchObject({ code: 'validation', errors: [{ code: 'unrecognized_keys', path: 'notAnArgument' }] });
      const properties = Object.keys((tool.inputSchema as { properties: Record<string, unknown> }).properties);
      const takes = (name: string) => properties.includes(name);
      const noDryRun = ['undo_change', 'redo_change'];
      expect(takes('dryRun'), `${tool.name} dryRun`).toBe(!noDryRun.includes(tool.name));
      expect(takes('previewHash'), `${tool.name} previewHash`).toBe(['apply_changes', 'update_settings'].includes(tool.name));
      expect(takes('allowDeletes'), `${tool.name} allowDeletes`).toBe(['apply_changes', 'delete_project', 'delete_person'].includes(tool.name));
    }

    // MCP-002: compact:false returns what REST returns (envelope aside)
    const rest = (url: string) => h.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${h.token}` } }).then((response) => response.json().data as unknown);
    const parity: Array<[string, Record<string, unknown>, string]> = [
      ['list_projects', { limit: 5 }, '/api/v1/projects?limit=5&compact=false'],
      ['get_plan_health', {}, '/api/v1/plan/health?itemsPerCheck=10'],
      ['preview_finish_by', { projectRef: 'alpha-upgrade', date: '2027-01-29' }, '/api/v1/plan/projects/alpha-upgrade/finish-by?date=2027-01-29'],
    ];
    // `search` takes no `compact` (its hits are already the short form): its REST parity is in p13/search-mcp.test.ts (P13-AC-30)
    for (const [tool, args, url] of parity) {
      const viaMcp = await client.callTool({ name: tool, arguments: { ...args, compact: false } });
      expect(viaMcp.isError ?? false, tool).toBe(false);
      expect((viaMcp.structuredContent as { data: unknown }).data, tool).toEqual(await rest(url));
    }
  });
});
