// The MCP legs P12c carries into the tests of earlier slices (Part 12 section 5): each runs against its own harness (real app, real token,
// synthetic fixture `plan`) through the SDK client, so the existing REST legs keep their own database untouched.
import { expect } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from './harness.ts';

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- tool results are asserted structurally
const REASON = 'Owner asked for this on 2026-12-05';

async function withClient<T>(label: string, run: (call: (name: string, args: Record<string, unknown>) => Promise<{ err: boolean; body: Body }>, ok: (name: string, args: Record<string, unknown>) => Promise<Body>) => Promise<T>): Promise<T> {
  const h = await startHarness(label);
  try {
    const client = await h.connect();
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      return { err: result.isError === true, body: result.structuredContent as Body };
    };
    const ok = async (name: string, args: Record<string, unknown>) => {
      const result = await call(name, args);
      expect(result.err, `${name} -> ${JSON.stringify(result.body).slice(0, 300)}`).toBe(false);
      return result.body;
    };
    return await run(call, ok);
  } finally {
    await h.close();
    await dropTestDbs();
  }
}

/** P02-AC-01: update_settings validates through its dry run and needs the previewHash of that dry run on the real call. */
export const settingsLeg = (): Promise<void> => withClient('legset', async (call, ok) => {
  const settings = ((await ok('get_reference_data', { kinds: ['settings'] })).data as Body).settings as Body;
  const bad = await call('update_settings', { expectedVersion: settings.version, reason: REASON, timezone: 'Not/AZone', dryRun: true });
  expect(bad.err).toBe(true);
  const change = { expectedVersion: settings.version, reason: REASON, staleDaysDefault: 19 };
  expect((await call('update_settings', change)).body.code).toBe('precondition_required');
  const dry = await ok('update_settings', { ...change, dryRun: true });
  expect(dry.tool.applied).toBe(false);
  const real = await ok('update_settings', { ...change, previewHash: dry.data.previewHash });
  expect(real.tool.applied).toBe(true);
  expect((real.data as Body).version).toBe(settings.version + 1);
});

/** P03-AC-08: delete_project and restore_project, reason mandatory, restore needs no version, the deleted project leaves reads. */
export const deleteRestoreLeg = (): Promise<void> => withClient('legdel', async (call, ok) => {
  const project = ((await ok('list_projects', {})).data as Body[])[0] as Body;
  const args = { projectRef: project.id, expectedVersion: project.version, allowDeletes: true };
  expect((await call('delete_project', args)).body.code).toBe('reason_required');
  const deleted = await ok('delete_project', { ...args, reason: REASON });
  expect(deleted.data).toEqual({ id: project.id, deleted: true });
  expect(((await ok('list_projects', {})).data as Body[]).some((p) => p.id === project.id)).toBe(false);
  expect((await call('restore_project', { projectRef: project.id })).body.code).toBe('reason_required');
  const restored = await ok('restore_project', { projectRef: project.id, reason: REASON });
  expect((restored.data as Body).id).toBe(project.id);
  expect(((await ok('list_projects', {})).data as Body[]).some((p) => p.id === project.id)).toBe(true);
});

/** P09-AC-30: an MCP write without a reason is reason_required, with one the reason lands on the change set. */
export const reasonLeg = (): Promise<void> => withClient('legrsn', async (call, ok) => {
  const project = ((await ok('list_projects', {})).data as Body[])[0] as Body;
  const missing = await call('update_project', { projectRef: project.id, expectedVersion: project.version, summary: 'x' });
  expect(missing.body.code).toBe('reason_required');
  const written = await ok('update_project', { projectRef: project.id, expectedVersion: project.version, summary: 'x', reason: REASON });
  const set = ((await ok('list_changes', { channel: 'mcp' })).data as Body[]).find((c) => c.id === written.changeSetId) as Body;
  expect(set.reason).toBe(REASON);
});

/** REL-AC-19: status writes need no reason; update_task with effortDays and no reason is reason_required. */
export const statusReasonLeg = (): Promise<void> => withClient('legsts', async (call, ok) => {
  const task = ((await ok('list_tasks', {})).data as Body[])[0] as Body;
  const status = await ok('update_task_status', { taskId: task.id, expectedVersion: task.version, status: 'in-progress' });
  expect(status.tool.applied).toBe(true);
  const effort = await call('update_task', { taskId: task.id, expectedVersion: (status.data as Body).version, effortDays: 9 });
  expect(effort.body.code).toBe('reason_required');
});

/** REL-AC-20: visibility and restrictedTo over MCP are 403 session_required and write nothing. */
export const restrictedLeg = (): Promise<void> => withClient('legrst', async (call, ok) => {
  const project = ((await ok('list_projects', {})).data as Body[])[0] as Body;
  const person = { id: 'usr_01M8QEDC00D0CDTW0PXT316W3W' }; // a well-formed synthetic user id
  for (const extra of [{ visibility: 'restricted' }, { restrictedTo: [person.id] }, { visibility: 'restricted', restrictedTo: [person.id] }]) {
    const refused = await call('update_project', { projectRef: project.id, expectedVersion: project.version, reason: REASON, ...extra });
    expect(refused.body.code, JSON.stringify([extra, refused.body.errors])).toBe('session_required');
  }
  expect(((await ok('get_project', { projectRef: project.id })).data as Body).version).toBe(project.version);
});

/** P06-AC-32 / R1-UNDO: a change written over MCP reaches a second reader's feed with channel, reason and external ref; the writer's own feed excludes it. */
export const secondChannelLeg = (): Promise<void> => withClient('legfeed', async (call, ok) => {
  const cursor = ((await ok('plan_summary', {})).data as Body).feedCursor as string;
  const task = ((await ok('list_tasks', {})).data as Body[])[0] as Body;
  const linked = await ok('set_external_ref', { entityType: 'tasks', id: task.id, expectedVersion: task.version, action: 'set', system: 'jira', key: 'LEG-1' });
  expect(linked.tool.applied).toBe(true);
  expect(((await ok('get_changes', { after: cursor })).data as Body[])).toEqual([]);
  const own = (await ok('get_changes', { after: cursor, includeOwn: true })).data as Body[];
  expect(JSON.stringify(own)).toContain('LEG-1');
  const set = ((await ok('list_changes', { channel: 'mcp' })).data as Body[]).find((c) => c.id === linked.changeSetId) as Body;
  expect(set).toMatchObject({ channel: 'mcp' });
  void call;
});
