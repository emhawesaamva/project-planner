// P12-AC-03 (MCP-001, MCP-014, MCP-015, MCP-061, MCP-601, MCP-615): the tool list is the registry's, nothing else.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from './harness.ts';
import type { Harness } from './harness.ts';

type Klass = 'R' | 'N' | 'C' | 'D';
/** Part 6 section 4 in catalogue order with the annotation class of section 3.7 and whether the slice that builds the tool is done: the test's own encoding (GR-11), not the adapter's table. */
const CATALOGUE: Array<[string, Klass, boolean]> = [
  ['plan_summary', 'R', true], ['get_guide', 'R', true], ['get_reference_data', 'R', true], ['list_projects', 'R', true], ['get_project', 'R', true],
  ['list_milestones', 'R', true], ['list_tasks', 'R', true], ['list_waits', 'R', true], ['search', 'R', true], ['list_people', 'R', true], ['get_person', 'R', true], ['get_load', 'R', true],
  ['get_dependency_tracker', 'R', true], ['get_schedule_notes', 'R', true], ['get_plan_health', 'R', true], ['get_roadmap', 'R', true], ['get_quarters', 'R', true],
  ['size_project', 'R', true], ['preview_finish_by', 'R', true], ['get_changes', 'R', true], ['list_changes', 'R', true], ['find_by_external_ref', 'R', true],
  ['list_proposals', 'R', false], ['get_proposal', 'R', false],
  ['export_plan', 'R', false], ['preview_changes', 'R', true],
  ['propose_changes', 'C', false], ['withdraw_proposal', 'C', false],
  ['update_task_status', 'N', true], ['update_milestone_status', 'N', true], ['set_external_ref', 'N', true], ['apply_changes', 'D', true],
  ['create_project', 'C', true], ['update_project', 'C', true], ['create_task', 'C', true], ['update_task', 'C', true], ['create_wait', 'C', true], ['update_wait', 'C', true], ['create_milestone', 'C', true],
  ['update_milestone', 'C', true], ['set_assignment', 'N', true], ['create_dependency', 'C', true], ['update_dependency', 'C', true], ['set_capacity', 'N', true],
  ['accept_proposal', 'D', false], ['reject_proposal', 'C', false], ['undo_change', 'C', true], ['redo_change', 'C', true],
  ['delete_project', 'D', true], ['restore_project', 'D', true], ['delete_person', 'D', true], ['restore_person', 'D', true], ['update_settings', 'C', true],
];
/** Section 3.7: readOnlyHint false only for mutators, destructiveHint true exactly for class D, idempotentHint per API-006 (reads and class N), openWorldHint false. */
const ANNOTATIONS: Record<Klass, { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false }> = {
  R: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  N: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  C: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  D: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
};
/** REL-028, REL-032: the seven tools that ship with later slices (`preview_finish_by`, MCP-128, came with R3-ASSIST; `search`, MCP-118, with R3-NAV). */
const NOT_BUILT = ['propose_changes', 'withdraw_proposal', 'accept_proposal', 'reject_proposal', 'list_proposals', 'get_proposal', 'export_plan'];

let h: Harness;
beforeAll(async () => {
  h = await startHarness('p12tools');
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : [];
  });
}

describe('tool list', () => {
  it('P12-AC-03 [mcp] the tool set equals the built catalogue tools in catalogue order (46: 23 readers and 23 writers, no proposal tool), annotations equal the class of section 3.7, one registerTool call site, every tool has an outputSchema, a description of at most 700 characters, the derived annotations, and the tools/list snapshot matches', async () => {
    const client = await h.connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(CATALOGUE.filter(([, , built]) => built).map(([name]) => name));
    expect(tools.length).toBe(46);
    expect(CATALOGUE.filter(([, , built]) => !built).map(([name]) => name).sort()).toEqual([...NOT_BUILT].sort());
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    const counts = { R: 0, N: 0, C: 0, D: 0 };
    for (const [name, klass, built] of CATALOGUE) {
      if (!built) {
        expect(byName.has(name), name).toBe(false);
        continue;
      }
      counts[klass] += 1;
      expect(byName.get(name)?.annotations, name).toEqual(ANNOTATIONS[klass]);
    }
    expect(counts).toEqual({ R: 23, N: 5, C: 13, D: 5 }); // section 3.7: Release 1 held 23, 5, 12 and 6; OWN-D25 adds list_waits, create_wait and update_wait; OWN-D120 removes list_briefings and get_briefing, OWN-D121 the three baseline tools; OWN-D145 adds preview_finish_by, OWN-D147 search
    for (const tool of tools) {
      expect(tool.outputSchema, tool.name).toBeDefined();
      expect((tool.description ?? '').length, tool.name).toBeLessThanOrEqual(700);
    }
    const root = fileURLToPath(new URL('../../src', import.meta.url));
    const sites = sourceFiles(root).filter((file) => /\bregisterTool\(/.test(readFileSync(file, 'utf8')));
    expect(sites.map((file) => file.slice(root.length + 1))).toEqual(['mcp/adapter.ts']);
    expect((readFileSync(join(root, 'mcp/adapter.ts'), 'utf8').match(/\bregisterTool\(/g) ?? []).length).toBe(1);
    await expect(`${JSON.stringify(tools, null, 2)}\n`).toMatchFileSnapshot('tools-list.snapshot.json');
  });
});
