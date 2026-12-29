// OWN-D148 (2026-12-28): the connector and an archived project, over the SDK client and the synthetic fixture `plan`. Every read tool leaves an archived
// project out; list_projects and get_project show it when asked; update_project with `archived` alone archives and unarchives; no tool was added.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/client';
import { GUIDE_SOURCE } from '../../src/services/guide/guide-text.ts';
import { TOOL_TABLE } from '../../src/mcp/tool-table.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness, textOf } from '../p12/harness.ts';
import type { Harness } from '../p12/harness.ts';

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- tool results are asserted structurally
let h: Harness;
let client: Client;
beforeAll(async () => {
  h = await startHarness('archmcp', { PP_RATE_GLOBAL_PER_MIN: '6000' });
  client = await h.connect();
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});
const call = async (name: string, args: Record<string, unknown>): Promise<{ err: boolean; body: Body; text: string }> => {
  const result = await client.callTool({ name, arguments: args });
  return { err: result.isError === true, body: result.structuredContent as Body, text: textOf(result) };
};
const ok = async (name: string, args: Record<string, unknown>): Promise<Body> => {
  const result = await call(name, args);
  expect(result.err, `${name} -> ${JSON.stringify(result.body).slice(0, 400)}`).toBe(false);
  return result.body;
};
const REASON = 'The owner named this project on 2026-12-28';
const WORD = 'xylograph';
const TITLE = 'Xylograph Rollout';
const KEY = 'xylograph-rollout';

describe('archive a project over MCP (OWN-D148)', () => {
  it('OWN-D148-AC-08 [mcp] no tool is added; update_project with archived alone archives and unarchives the named project after a dry run that lists what leaves the plan, with a reason; every read tool leaves the archived project out; list_projects and get_project show it with archived include; a write into it is refused with project.archived; the tool text and the guide say when', async () => {
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(46);
    expect(tools.map((tool) => tool.name).filter((name) => /archiv/.test(name))).toEqual([]);
    const props = (name: string): Body => (tools.find((tool) => tool.name === name)?.inputSchema as Body).properties as Body;
    expect(props('list_projects').archived).toEqual({ type: 'string', enum: ['exclude', 'include', 'only'] });
    expect(props('get_project').archived).toEqual({ type: 'string', enum: ['exclude', 'include'] });
    expect(props('update_project').archived).toEqual({ type: 'boolean' });
    for (const name of ['apply_changes', 'create_project', 'delete_project', 'restore_project']) expect(props(name), name).not.toHaveProperty('archived');
    const describe = (name: string): string => TOOL_TABLE.find((entry) => entry.tool === name)?.description ?? '';
    expect(describe('update_project')).toContain("archived true or false, sent alone, archives or unarchives it: only when the owner's instruction names this project.");
    expect(describe('list_projects')).toContain('Archived projects are left out: archived include or only.');
    expect(describe('get_project')).toContain('An archived project is not_found unless archived is include.');
    expect(GUIDE_SOURCE).toContain('35. Delete, restore, archive, unarchive or reconfigure only on the owner\'s explicit instruction that names the thing:');
    expect(GUIDE_SOURCE).toContain('update_project with archived alone (an archived project is out of the plan and all reads)');

    // a project with one of everything, and a project in the plan that waits on it
    const person = ((await ok('list_people', { limit: 50 })).data as Body[]).find((row) => row.name === 'Avery') as Body;
    const made = (await ok('create_project', { key: KEY, title: TITLE, summary: `${WORD} summary`, lifecycle: 'active', startDate: '2026-12-07', epic: 'XYL-7', reason: REASON })).data as Body;
    const task = (await ok('create_task', { projectRef: KEY, name: `${WORD} task`, effortDays: 12, reason: REASON })).data as Body;
    await ok('create_milestone', { projectRef: KEY, name: `${WORD} milestone`, date: '2027-02-01', reason: REASON });
    await ok('create_wait', { projectRef: KEY, name: `${WORD} wait`, startDate: '2027-01-11', days: 3, reason: REASON });
    await ok('set_assignment', { projectRef: KEY, personId: person.id, allocationPercent: 40, reason: REASON });
    await ok('create_dependency', { projectRef: 'alpha-upgrade', type: 'project', title: TITLE, target: { projectId: KEY, milestoneId: null }, reason: REASON });

    const READS: Record<string, Record<string, unknown>[]> = {
      plan_summary: [{}], get_reference_data: [{}], list_projects: [{ limit: 50 }, { q: WORD }, { inPlan: true }, { expand: ['dependencies', 'tasks'], limit: 50 }, { includeDeleted: true, limit: 50 }, { compact: false, limit: 50 }],
      get_project: [{ projectRef: 'alpha-upgrade', expand: ['dependencies'] }], list_milestones: [{ limit: 100 }], list_tasks: [{ limit: 100 }], list_waits: [{ limit: 100 }],
      search: [{ q: WORD }, { q: 'XYL-7' }, { q: 'rollout' }], list_people: [{ limit: 50 }], get_person: [{ personId: person.id }], get_load: [{}, { detail: 'cells' }], get_dependency_tracker: [{}],
      get_schedule_notes: [{}], get_plan_health: [{}], get_roadmap: [{ include: ['events', 'deadlines', 'people', 'milestones', 'notes', 'dependencies'], detailProjects: ['alpha-upgrade'] }, {}], get_quarters: [{}],
      size_project: [{ projectRef: 'alpha-upgrade' }], preview_finish_by: [{ projectRef: 'alpha-upgrade', date: '2027-06-30' }], find_by_external_ref: [{ system: 'jira' }, { system: 'jira', key: 'XYL-7' }],
    };
    // the guide is text about the tools; the two history tools keep the record of what was done; preview_changes answers for the operations it is sent
    const NOT_ASKED = ['get_guide', 'get_changes', 'list_changes', 'preview_changes'];
    const readers = tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name);
    expect([...Object.keys(READS), ...NOT_ASKED].sort()).toEqual([...readers].sort()); // a new read tool must be asked here, or named as not asked
    const walk = async (): Promise<string[]> => {
      const found: string[] = [];
      for (const [name, variants] of Object.entries(READS)) {
        for (const args of variants) {
          const result = await call(name, args);
          expect(result.err, `${name} ${JSON.stringify(args)} ${result.text}`).toBe(false);
          const copy = structuredClone(result.body);
          if (copy.meta) delete copy.meta.filters;
          if (copy.data && !Array.isArray(copy.data)) delete copy.data.terms;
          const answer = `${JSON.stringify(copy)} ${result.text}`.toLowerCase();
          if ([WORD, 'xyl-7'].some((word) => answer.includes(word)) || answer.includes(String(made.id).toLowerCase())) found.push(`${name} ${JSON.stringify(args)}`);
        }
      }
      return found;
    };
    const open = await walk();
    for (const name of ['plan_summary', 'list_projects', 'get_project', 'list_milestones', 'list_tasks', 'list_waits', 'search', 'get_person', 'get_load', 'get_dependency_tracker', 'get_roadmap', 'get_quarters', 'find_by_external_ref']) {
      expect(open.some((line) => line.startsWith(`${name} `)), `${name} shows the project while it is in the plan`).toBe(true);
    }

    // the archive: with other fields, without a version or without a reason it is refused; the dry run writes nothing and shows what leaves the plan
    const current = (await ok('get_project', { projectRef: KEY })).data as Body;
    const sets = await h.db.collection('changeSets').countDocuments({});
    const mixed = await call('update_project', { projectRef: KEY, archived: true, title: 'Other', expectedVersion: current.version, reason: REASON });
    expect(mixed.body).toMatchObject({ code: 'validation', errors: [{ code: 'project.archive_alone' }] });
    expect((await call('update_project', { projectRef: KEY, archived: true, expectedVersion: current.version })).body.code).toBe('reason_required');
    expect((await call('update_project', { projectRef: KEY, archived: true, reason: REASON })).err).toBe(true);
    const bulk = await call('apply_changes', { operations: [{ op: 'update', entity: 'projects', id: KEY, expectedVersion: current.version, data: { archived: true } }], reason: REASON });
    expect(bulk.body).toMatchObject({ code: 'entity_not_allowed' });
    const dry = await ok('update_project', { projectRef: KEY, archived: true, expectedVersion: current.version, reason: REASON, dryRun: true });
    expect(dry.tool).toMatchObject({ dryRun: true });
    expect(dry.data).toMatchObject({ valid: true, requiredScopes: ['admin'], records: [{ entity: 'projects', changes: [{ path: '/archived', before: false, after: true }] }] });
    expect(dry.data.warnings.map((warning: Body) => warning.code)).toEqual(['project.has_dependents']);
    expect((dry.data.impact.finishChanges as Body[]).map((change) => change.projectId)).toContain(made.id); // the project has no End date after it
    expect(await h.db.collection('changeSets').countDocuments({})).toBe(sets);
    const done = await ok('update_project', { projectRef: KEY, archived: true, expectedVersion: current.version, reason: REASON });
    expect(done.data).toMatchObject({ id: made.id, archived: true });
    const stored = (await h.db.collection('changeSets').findOne({ _id: done.changeSetId })) as unknown as Body;
    expect(stored).toMatchObject({ channel: 'mcp', reason: REASON, operations: [{ op: 'update', entity: 'projects', data: { archived: true } }] });
    expect((await h.db.collection('auditLog').find({ changeSetId: done.changeSetId }).toArray()).map((record) => [record.tool, record.diff])).toEqual([['update_project', [{ path: '/archived', before: false, after: true }]]]);

    // archived: no read tool shows it, by key, by title or by id
    expect(await walk()).toEqual([]);
    for (const projectRef of [KEY, TITLE, made.id]) {
      for (const [name, args] of [['get_project', {}], ['size_project', {}], ['preview_finish_by', { date: '2027-06-30' }]] as const) {
        const missing = await call(name, { projectRef, ...args });
        expect(missing.body, `${name} ${projectRef}`).toMatchObject({ code: 'not_found' });
        expect(missing.text).toBe('ERROR not_found (404): No such resource. Next: Check the reference; a hidden record looks the same as a missing one.');
      }
    }
    // the dependency of the project in the plan that waits on it
    const alpha = (await ok('get_project', { projectRef: 'alpha-upgrade', expand: ['dependencies'] })).data as Body;
    expect((alpha.dependencies as Body[]).find((row) => row.target?.archived === true)).toMatchObject({ title: 'Archived project', status: 'open', target: { archived: true } });

    // asked for
    const listed = (await ok('list_projects', { archived: 'include', limit: 50 })).data as Body[];
    expect(listed.find((row) => row.id === made.id)).toMatchObject({ key: KEY, title: TITLE, archived: true });
    expect(((await ok('list_projects', { archived: 'only' })).data as Body[]).map((row) => row.key)).toEqual([KEY]);
    for (const projectRef of [KEY, TITLE, made.id]) expect((await ok('get_project', { projectRef, archived: 'include' })).data, projectRef).toMatchObject({ id: made.id, archived: true });

    // nothing is written into it, by a tool of its own or through apply_changes; a dry run says so too
    for (const [name, args] of [
      ['update_project', { projectRef: KEY, title: 'Renamed', expectedVersion: done.data.version, reason: REASON }],
      ['apply_changes', { operations: [{ op: 'update', entity: 'tasks', id: task.id, expectedVersion: task.version, data: { name: 'Renamed' } }], reason: REASON }],
      ['apply_changes', { operations: [{ op: 'create', entity: 'tasks', data: { projectId: made.id, name: 'New' } }], reason: REASON }],
    ] as const) {
      const refused = await call(name, args);
      expect(refused.body, name).toMatchObject({ code: 'validation', errors: [{ code: 'project.archived', message: 'This project is archived. An owner can unarchive it in Settings.' }] });
      expect(refused.text).toContain('ERROR validation (422): project.archived');
    }
    const dryInto = await ok('update_task', { taskId: task.id, name: 'Renamed', expectedVersion: task.version, reason: REASON, dryRun: true });
    expect(dryInto.data).toMatchObject({ valid: false, errors: [{ code: 'project.archived' }] });
    expect((await call('update_task', { taskId: task.id, name: 'Renamed', expectedVersion: task.version, reason: REASON })).body).toMatchObject({ code: 'not_found' });
    expect((await call('create_task', { projectRef: KEY, name: 'New', reason: REASON })).body).toMatchObject({ code: 'not_found' });

    // unarchive, by the title the owner used: everything is back
    const back = await ok('update_project', { projectRef: TITLE, archived: false, expectedVersion: done.data.version, reason: REASON });
    expect(back.data).toMatchObject({ archived: false });
    expect(await walk()).toEqual(open);
    // and its undo archives it again
    const undone = await ok('undo_change', { changeSetId: back.changeSetId, reason: REASON });
    expect(undone.changeSetId).toMatch(/^chs_/);
    expect((await call('get_project', { projectRef: KEY })).body).toMatchObject({ code: 'not_found' });
  }, 240_000);
});
