// OWN-D25 (2026-12-16): the MCP tools of waits over the in-process SDK client and the synthetic fixture `plan` (GR-05).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from '../p12/harness.ts';
import type { Harness } from '../p12/harness.ts';
import type { Client } from '@modelcontextprotocol/client';

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- tool results are asserted structurally
let h: Harness;
let client: Client;
beforeAll(async () => {
  h = await startHarness('own25mcp');
  client = await h.connect();
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});
const call = async (name: string, args: Record<string, unknown>): Promise<{ err: boolean; body: Body }> => {
  const result = await client.callTool({ name, arguments: args });
  return { err: result.isError === true, body: result.structuredContent as Body };
};
const ok = async (name: string, args: Record<string, unknown>): Promise<Body> => {
  const result = await call(name, args);
  expect(result.err, `${name} -> ${JSON.stringify(result.body).slice(0, 400)}`).toBe(false);
  return result.body;
};
const reason = 'Owner asked for this on 2026-12-16';

describe('waits over MCP', () => {
  it('OWN-D25 [mcp] list_waits, create_wait and update_wait are listed with valid schemas; delete is not a tool (apply_changes with allowDeletes)', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['list_waits', 'create_wait', 'update_wait']));
    expect(names).not.toContain('delete_wait');
    const create = tools.find((tool) => tool.name === 'create_wait');
    expect(create?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(Object.keys((create?.inputSchema as Body).properties)).toEqual(expect.arrayContaining(['projectRef', 'name', 'startDate', 'days', 'reason', 'dryRun']));
    expect(tools.find((tool) => tool.name === 'list_waits')?.annotations).toMatchObject({ readOnlyHint: true });
    expect(tools.find((tool) => tool.name === 'update_wait')?.annotations).toMatchObject({ readOnlyHint: false });
    expect(((tools.find((tool) => tool.name === 'update_wait')?.inputSchema as Body).required as string[]).sort()).toEqual(['expectedVersion', 'waitId']);
  });

  it('OWN-D25 [mcp] a create_wait dry run lists the project in finishChanges and writes nothing; applied it moves the End date; update_wait and a delete through apply_changes follow', async () => {
    const projects = ((await ok('list_projects', { limit: 50 })).data as Body[]);
    // a scheduled work project of the fixture: the one whose End date a wait of 60 working days from the anchor will move
    let target: Body | undefined;
    for (const project of projects) {
      if (project.type !== 'work') continue;
      const sizing = (await ok('size_project', { projectRef: project.id })).data as Body;
      if (sizing.schedule?.state === 'scheduled' && sizing.schedule.finishSource === 'calculated' && sizing.schedule.anchor !== null) { target = { project, sizing }; break; }
    }
    expect(target, 'the fixture has a scheduled work project').toBeDefined();
    const project = target?.project as Body;
    const before = (target?.sizing as Body).schedule.finish as string;
    const start = (target?.sizing as Body).schedule.anchor as string; // a wait before the anchor (today) changes nothing

    const dry = await ok('create_wait', { projectRef: project.id, name: 'Vendor approval', startDate: start, days: 60, reason, dryRun: true });
    expect(dry.tool).toMatchObject({ applied: false, dryRun: true });
    const change = (dry.data.impact.finishChanges as Body[]).find((row) => row.projectId === project.id);
    expect(change, JSON.stringify(dry.data.impact.finishChanges)).toMatchObject({ before });
    expect(change?.after).not.toBe(before);
    expect(((await ok('list_waits', { projectId: project.id })).data as Body[])).toHaveLength(0);

    const created = await ok('create_wait', { projectRef: project.id, name: 'Vendor approval', startDate: start, days: 60, reason });
    expect(created.tool).toMatchObject({ applied: true });
    const wait = created.data as Body;
    expect(wait).toMatchObject({ name: 'Vendor approval', days: 60, version: 1 });
    expect(wait.endDate >= wait.firstDay).toBe(true);
    expect(((await ok('size_project', { projectRef: project.id })).data as Body).schedule.finish).toBe(change?.after);
    expect(await h.db.collection('auditLog').findOne({ entityType: 'waits', entityId: wait.id })).toMatchObject({ channel: 'mcp', tool: 'create_wait' });

    const listed = ((await ok('list_waits', { projectId: project.id })).data as Body[]);
    expect(listed.map((row) => row.id)).toEqual([wait.id]);
    const stale = await call('update_wait', { waitId: wait.id, expectedVersion: 9, days: 6, reason });
    expect(stale.body.code).toBe('version_conflict');
    const updated = await ok('update_wait', { waitId: wait.id, expectedVersion: 1, days: 6, reason });
    expect(updated.data).toMatchObject({ days: 6, version: 2 });

    // delete: apply_changes with allowDeletes; without it the delete is refused
    const operation = { op: 'delete', entity: 'waits', id: wait.id, expectedVersion: 2 };
    expect((await call('apply_changes', { operations: [operation], reason })).err).toBe(true);
    const deleted = await ok('apply_changes', { operations: [operation], reason, allowDeletes: true });
    expect(deleted.tool).toMatchObject({ applied: true });
    expect(((await ok('list_waits', { projectId: project.id })).data as Body[])).toHaveLength(0);
    expect(((await ok('size_project', { projectRef: project.id })).data as Body).schedule.finish).toBe(before);
  });

  it('OWN-D177-AC-01 [mcp] the dry run of a wait that is ended early lists the End date in finishChanges and does not say beside it that the wait changes nothing', async () => {
    const today = String((await ok('plan_summary', {})).meta.today);
    const back = (days: number): string => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
    const made = (await ok('create_project', { key: 'mcp-early', title: 'Mcp Early', startDate: back(40), sizeDays: 10, reason })).data as Body;
    const person = ((await ok('list_people', { limit: 50 })).data as Body[]).find((row) => row.kind === 'team' && row.active === true) as Body;
    await ok('set_assignment', { projectRef: made.id, personId: person.id, allocationPercent: 100, reason });
    const wait = (await ok('create_wait', { projectRef: made.id, name: 'Vendor', startDate: back(21), days: 60, reason })).data as Body;
    const dry = await ok('update_wait', { waitId: wait.id, expectedVersion: wait.version, days: 2, reason, dryRun: true });
    const change = (dry.data.impact.finishChanges as Body[]).find((row) => row.projectId === made.id);
    expect(change !== undefined && change.after < change.before, JSON.stringify(dry.data.impact.finishChanges)).toBe(true);
    expect(JSON.stringify(dry)).not.toContain('wait.in_past');
    expect(JSON.stringify(dry)).not.toContain('changes nothing');
    const done = await ok('update_wait', { waitId: wait.id, expectedVersion: wait.version, days: 2, reason });
    expect(JSON.stringify(done)).not.toContain('wait.in_past');
  });

  it('OWN-D76 [mcp] update_project with carry false dry-runs and saves a new start alone: the wait stays; without it the dry run lists the wait as carried', async () => {
    const made = (await ok('create_project', { key: 'mcp-carry', title: 'Mcp Carry', startDate: '2027-01-04', reason })).data as Body;
    const wait = (await ok('create_wait', { projectRef: 'mcp-carry', name: 'Vendor', startDate: '2027-01-18', days: 3, reason })).data as Body;
    const version = ((await ok('get_project', { projectRef: 'mcp-carry' })).data as Body).version as number;
    const args = { projectRef: made.id, expectedVersion: version, startDate: '2027-01-11', reason };
    expect(((await ok('update_project', { ...args, dryRun: true })).data as Body).sideEffects).toEqual([{ entity: 'waits', id: wait.id, field: 'startDate', before: '2027-01-18', after: '2027-01-26' }]); // 01-18 is a holiday and counts as 01-19 (OWN-D99)
    expect(((await ok('update_project', { ...args, carry: false, dryRun: true })).data as Body).sideEffects ?? []).toEqual([]);
    await ok('update_project', { ...args, carry: false });
    const waits = (await ok('list_waits', { projectId: made.id })).data as Body[];
    expect(waits.map((row) => row.startDate)).toEqual(['2027-01-18']);
  });

  it('OWN-D114-AC-03 [mcp] the dry run of a start move lists the wait with its old and new dates and says how many in its text, without the name; no wait moved, no sentence; the guide says to read it', async () => {
    const made = (await ok('create_project', { key: 'mcp-wait-changes', title: 'Mcp Wait Changes', startDate: '2027-01-04', reason })).data as Body;
    const wait = (await ok('create_wait', { projectRef: 'mcp-wait-changes', name: 'Quillfeather approval', startDate: '2027-01-11', days: 3, reason })).data as Body;
    const args = { projectRef: made.id, expectedVersion: ((await ok('get_project', { projectRef: made.id })).data as Body).version as number, startDate: '2027-01-11', reason, dryRun: true };
    const textOf = (result: { content?: unknown }): string => (result.content as { text?: string }[]).map((part) => part.text ?? '').join(' ');
    const dry = await client.callTool({ name: 'update_project', arguments: args });
    expect(((dry.structuredContent as Body).data as Body).impact.waitChanges).toEqual([{ projectId: made.id, projectKey: 'mcp-wait-changes', waitId: wait.id, name: 'Quillfeather approval', startBefore: '2027-01-11', startAfter: '2027-01-19', endBefore: '2027-01-13', endAfter: '2027-01-21' }]);
    expect(textOf(dry)).toContain('waitChanges lists 1 wait.');
    expect(textOf(dry)).not.toContain('Quillfeather');
    const alone = await client.callTool({ name: 'update_project', arguments: { ...args, carry: false } });
    expect(((alone.structuredContent as Body).data as Body).impact.waitChanges).toEqual([]);
    expect(textOf(alone)).not.toContain('waitChanges');
    const guide = JSON.stringify((await ok('get_guide', {})).data);
    expect(guide).toContain('impact.waitChanges');
    expect(guide).toContain('unless the update sends carry');
  });
});
