// OWN-D171: the creates of one record, the undo and the pin of milestones after an answer that never came, and the closed projects read to the last page. Synthetic data only.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { applyLine, lineFailure } from '../../routes/dependencies/writes.ts';
import {
  createAssignment, createDependency, createMilestone, createTask, deleteAssignment, deleteDependency, deleteMilestone, deleteTask, resolveDependency, setDependencyStatus, setMilestoneStatus, setTaskStatus,
  updateAssignment, updateDependency, updateMilestone, updateProject, updateTask,
} from '../../routes/project/entryWrites.ts';
import { applyOperations } from '../../routes/fluent/changes.ts';
import { applyPlannedMoves, moveFailure } from '../../routes/project/milestoneMoves.ts';
import { saveStatus } from '../../routes/project/statusWrites.ts';
import { failureOf } from '../../routes/project/waitForm.ts';
import { createWait, deleteWait, updateWait } from '../../routes/project/waitWrites.ts';
import { readClosedTotal } from '../../routes/projects/queries.ts';
import { applyBulk, createProject, deleteProject } from '../../routes/projects/writes.ts';
import {
  archiveProject, createGoal, createGroup, createWindow, deleteGoal, deleteGroup, deleteWindow, reorderGoals, restore, unarchiveProject, updateGoal, updateGroup, updateSettings, updateWindow,
} from '../../routes/settings/writes.ts';
import { createPerson, deletePerson, replaceCapacity, updatePerson } from '../../routes/team/writes.ts';
import { readClosedProjects } from '../../routes/whatif/queries.ts';
import { sendReversal as send } from '../undo/reversals.ts';
import { refusalText, refusedForGood } from '../undo/undoText.ts';
import { createOwnSaves, forgetSaves } from './attempt.ts';
import { entryFailure, outcomeUnknown } from './failure.ts';

// the client takes `fetch` and `Request` when it is loaded, and its addresses have no host as in the browser: both stand here before the imports run
const net = vi.hoisted(() => {
  const Real = globalThis.Request;
  const hooks: { answer: (request: Request) => Promise<Response> } = { answer: () => Promise.reject(new TypeError('Failed to fetch')) };
  vi.stubGlobal('Request', class extends Real { constructor(input: string | URL | Request, init?: RequestInit) { super(typeof input === 'string' && input.startsWith('/') ? `http://localhost${input}` : input, init); } });
  vi.stubGlobal('fetch', (request: Request) => hooks.answer(request));
  return hooks;
});
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const saved = () => json(201, { data: { id: 'rec_1', key: 'made', sideEffects: [] }, warnings: [], changeSetId: 'chg_1' });
const refused = (status: number, code: string) => json(status, { type: 'about:blank', title: 'Refused', status, code, detail: 'Refused.' });

function server(...answers: (Response | 'lost')[]) {
  const sent: { call: string; path: string; ifMatch: string | null; key: string | null; body: unknown }[] = [];
  net.answer = async (request) => {
    const { pathname, search } = new URL(request.url);
    const path = pathname.replace('/api/v1', '');
    const text = await request.text(); // a delete has none
    sent.push({ call: `${request.method} ${path}${search}`, path, ifMatch: request.headers.get('if-match'), key: request.headers.get('idempotency-key'), body: text === '' ? null : JSON.parse(text) });
    const next = answers.shift();
    if (next === undefined || next === 'lost') throw new TypeError('Failed to fetch');
    return next;
  };
  return sent;
}
const failed = async (work: Promise<unknown>): Promise<unknown> => work.then(() => { throw new Error('it was expected to fail'); }, (error: unknown) => error);
afterEach(forgetSaves);
afterAll(() => { vi.unstubAllGlobals(); });

const CREATES: [string, (name: string) => Promise<unknown>][] = [
  ['task', (name) => createTask('prj_a', { name, effortDays: 1, milestoneId: null, description: null, externalRefs: [] })],
  ['milestone', (name) => createMilestone('prj_a', { name, date: null, kind: 'milestone' })],
  ['deadline', (name) => createMilestone('prj_a', { name, date: '2027-03-01', kind: 'deadline', deadlineType: 'hard' })],
  ['person on the project', (role) => createAssignment('prj_a', { personId: 'per_a', allocationPercent: 50, role })],
  ['dependency', (title) => createDependency('prj_a', { type: 'external', title } as never)],
  ['wait', (name) => createWait('prj_a', { name, startDate: '2027-03-01', days: 5 } as never)],
  ['person', (name) => createPerson({ name } as never)],
  ['goal', (name) => createGoal({ name, outcome: '', color: '#2a6fdb' })],
  ['group', (name) => createGroup({ name, description: null })],
  ['event', (name) => createWindow({ name } as never)],
  ['project', (title) => createProject({ title, key: 'made' } as never)],
];

describe('a create whose answer is lost', () => {
  it.each(CREATES)('OWN-D171-AC-01 [unit] %s: added again as it was it carries the same key and body; once answered, the same again is a new one', async (_what, create) => {
    const sent = server('lost', saved(), saved());
    const error = await failed(create('One'));
    expect(entryFailure(error, { noun: 'record', action: 'save' }).message).toContain('try again without changing anything: it is saved only once.');
    await create('One');
    expect(sent[0]?.key).toMatch(/^web-[0-9a-f]{32}$/);
    expect(sent[1]).toEqual(sent[0]);
    await create('One');
    expect(sent[2]?.key).toMatch(/^web-[0-9a-f]{32}$/);
    expect(sent[2]?.key).not.toBe(sent[0]?.key);
  });

  it.each(CREATES)('OWN-D171-AC-02 [unit] %s: refused and corrected it has a new key, and so has the same one after a refusal', async (_what, create) => {
    const sent = server(refused(422, 'validation'), saved(), refused(422, 'validation'), saved());
    expect(outcomeUnknown(await failed(create('Wrong')))).toBe(false);
    await create('Right');
    await failed(create('Same'));
    await create('Same');
    expect(sent.every((one) => /^web-[0-9a-f]{32}$/.test(one.key ?? ''))).toBe(true);
    expect(new Set(sent.map((one) => one.key)).size).toBe(4);
  });

  it('OWN-D171-AC-02 [unit] the same words in another project, or for another kind of record, are another create', async () => {
    const sent = server();
    for (const project of ['prj_a', 'prj_b']) await failed(createTask(project, { name: 'One' }));
    await failed(createGoal({ name: 'One', outcome: '', color: '#2a6fdb' }));
    await failed(createGroup({ name: 'One', outcome: '', color: '#2a6fdb' } as never));
    expect(new Set(sent.map((one) => one.key)).size).toBe(4);
    expect(sent.every((one) => one.key !== null)).toBe(true);
  });

  it('OWN-D171-AC-03 [unit] lost, then changed and saved: the first one added later is a new create, not the old answer given again', async () => {
    const sent = server('lost', saved(), saved());
    const dialog = createOwnSaves();
    await failed(dialog.of(() => createTask('prj_a', { name: 'One' })));
    await dialog.of(() => createTask('prj_a', { name: 'Two' }));
    await dialog.of(() => createTask('prj_a', { name: 'One' }));
    expect(new Set(sent.map((one) => one.key)).size).toBe(3);
  });
});

describe('an answer that is lost after its dialog is gone (OWN-D173)', () => {
  /** Requests that are answered, or lost, when the test says so. */
  function held() {
    const sent: { key: string | null; answer: (response: Response) => void; lose: () => void }[] = [];
    net.answer = (request) => new Promise((answer, reject) => { sent.push({ key: request.headers.get('idempotency-key'), answer, lose: () => reject(new TypeError('Failed to fetch')) }); });
    return sent;
  }
  const add = () => createTask('prj_a', { name: 'One' });

  it('OWN-D173-AC-10 [unit] the dialog was closed, or the page left, while the create was sent: its key is not kept, and the same create later is a new one', async () => {
    const sent = held();
    const dialog = createOwnSaves();
    const first = failed(dialog.of(add));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    dialog.forget();
    sent[0]?.lose();
    expect(outcomeUnknown(await first)).toBe(true);
    const second = createOwnSaves().of(add);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    sent[1]?.answer(saved());
    await second;
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it.each(['lost', 'answered'] as const)('OWN-D173-AC-10 [unit] the late end (%s) of a save whose dialog is gone leaves the key that the dialog opened after it keeps for the same create', async (end) => {
    const sent = held();
    const dialog = createOwnSaves();
    const late = dialog.of(add).catch(() => undefined);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    dialog.forget();
    const second = failed(dialog.of(add)); // opened again: the same host
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    sent[1]?.lose();
    await second;
    if (end === 'lost') sent[0]?.lose(); else sent[0]?.answer(saved());
    await late;
    const again = dialog.of(add);
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    sent[2]?.answer(saved());
    await again;
    expect(sent[2]?.key).toBe(sent[1]?.key);
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it('OWN-D173-AC-10 [unit] signed out while a save was sent: its key is not kept either', async () => {
    const sent = held();
    const first = failed(add());
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    forgetSaves();
    sent[0]?.lose();
    await first;
    const second = add();
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    sent[1]?.answer(saved());
    await second;
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });
});

describe('two saves at once', () => {
  it('OWN-D171-AC-03 [unit] an answer to a save that was sent before leaves the key of one lost meanwhile', async () => {
    let answer: (response: Response) => void = () => undefined;
    const slow = new Promise<Response>((resolve) => { answer = resolve; });
    const tries = server('lost', saved());
    const rest = net.answer;
    net.answer = (request) => (request.url.endsWith('/changes') ? slow : rest(request));
    const pin = applyPlannedMoves([{ id: 'mil_a', version: 2, name: 'Built', from: null, to: '2027-02-01' }]);
    await failed(createTask('prj_a', { name: 'One' }));
    answer(saved());
    await pin;
    await createTask('prj_a', { name: 'One' });
    expect(tries).toHaveLength(2);
    expect(tries[1]).toEqual(tries[0]);
  });
});

describe('an undo, a redo and a bulk edit whose answer is lost (OWN-D173)', () => {
  it.each(['undo', 'redo'] as const)('OWN-D173-AC-01 [unit] %s: asked for again it carries the same key and gets the answer that was lost, with its change set; another change set has a key of its own', async (kind) => {
    const sent = server('lost', saved(), saved(), 'lost', saved());
    expect(outcomeUnknown(await failed(send(kind, 'chs_a')))).toBe(true);
    await send(kind, 'chs_b'); // it says nothing about the first
    expect(await send(kind, 'chs_a')).toMatchObject({ changeSetId: 'chg_1' });
    expect(sent.map((one) => one.path)).toEqual([`/changes/chs_a/${kind}`, `/changes/chs_b/${kind}`, `/changes/chs_a/${kind}`]);
    expect(sent[0]?.key).toMatch(/^web-/);
    expect(sent[2]).toEqual(sent[0]);
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
    await failed(send(kind, 'chs_c'));
    forgetSaves(); // signed out
    await send(kind, 'chs_c');
    expect(sent[4]?.key).not.toBe(sent[3]?.key);
  });

  it('OWN-D173-AC-04 [unit] a dialog forgets its own lost saves only, when one of them is answered and when it closes; the lost save of the screen behind it, of another form and a lost undo keep their keys', async () => {
    const operations = [{ op: 'update' as const, entity: 'projects' as const, id: 'prj_a', expectedVersion: 1, data: { startDate: '2027-02-08' } }];
    const [one, other] = [createOwnSaves(), createOwnSaves()];
    const add = (name: string) => () => createTask('prj_a', { name });
    const sent = server('lost', 'lost', 'lost', 'lost', saved(), saved(), saved(), saved(), saved());
    await failed(applyOperations(operations, 'hash-1')); // What if, Finish by
    await failed(send('undo', 'chs_a'));
    await failed(other.of(add('Other')));
    await failed(one.of(add('One')));
    await one.of(add('Two'));
    one.forget(); // closed
    await applyOperations(operations, 'hash-2');
    await send('undo', 'chs_a');
    await other.of(add('Other'));
    expect(sent.slice(5, 8)).toEqual(sent.slice(0, 3));
    await one.of(add('One'));
    expect(sent[8]?.key).not.toBe(sent[3]?.key);
  });

  it('OWN-D173-AC-01 [unit] an undo that was redone meanwhile is asked anew: its old answer is not given again', async () => {
    const sent = server('lost', saved(), saved());
    await failed(send('undo', 'chs_a'));
    await send('redo', 'chs_a');
    await send('undo', 'chs_a');
    expect(sent[2]?.key).not.toBe(sent[0]?.key);
  });

  it('OWN-D173-AC-01 [unit] a second try that is not answered either stays open: its Undo is offered again and the words say what is known', async () => {
    server('lost', refused(409, 'idempotency_in_progress'), refused(401, 'session_expired'), refused(500, 'internal'), refused(409, 'undo_blocked'));
    const next = () => failed(send('undo', 'chs_a'));
    await next();
    const [running, signedOut, broken, blocked] = [await next(), await next(), await next(), await next()];
    for (const error of [running, signedOut, broken]) expect(refusedForGood(error)).toBe(false);
    expect(refusalText('undo', running)).toBe('Undo: the server is still working on the first try, so it is not known yet whether this was undone. Wait a moment, then try again: it is undone only once.');
    expect(refusalText('undo', signedOut)).toBe("Can't undo: your session ended. Sign in again, then try again.");
    expect(refusalText('undo', broken)).toContain('it is not known whether this was undone');
    expect(refusedForGood(blocked)).toBe(true);
  });

  it('OWN-D173-AC-02 [unit] a bulk edit: sent again as it was, reason included, with the same key; a refusal of the second try is said as it is, and the edit after it has a new key', async () => {
    const operations = [{ op: 'update' as const, entity: 'projects' as const, id: 'prj_a', expectedVersion: 1, data: { health: 'at-risk' } }];
    const sent = server('lost', saved(), 'lost', refused(409, 'version_conflict'), saved());
    const save = () => applyBulk(operations, ' Because. ');
    const words = (error: unknown) => entryFailure(error, { noun: 'selection', action: 'save' });
    expect(words(await failed(save())).message).toContain('try again without changing anything: it is saved only once.');
    expect(await save()).toMatchObject({ changeSetId: 'chg_1' });
    expect(sent[0]).toMatchObject({ path: '/changes', body: { operations, reason: 'Because.' } });
    expect(sent[0]?.key).toMatch(/^web-/);
    expect(sent[1]).toEqual(sent[0]);
    await failed(save());
    expect(words(await failed(save())).conflict).toBe(true);
    await save();
    expect(sent[3]?.key).toBe(sent[2]?.key);
    expect(sent[4]?.key).not.toBe(sent[2]?.key);
  });
});

type Kept = { id: string; version: number };
const CHANGES: [string, (record: Kept) => Promise<unknown>][] = [
  ['PATCH /projects/x', (record) => updateProject(record, { title: 'Two' })],
  ['PATCH /projects/x', (record) => saveStatus(record, { lifecycle: 'paused' })],
  ['DELETE /projects/x', deleteProject],
  ['POST /projects/x/archive', archiveProject],
  ['POST /projects/x/unarchive', unarchiveProject],
  ['PATCH /milestones/x', (record) => updateMilestone(record, { name: 'Two' })],
  ['DELETE /milestones/x', (record) => deleteMilestone(record, false)],
  ['DELETE /milestones/x?detach=true', (record) => deleteMilestone(record, true)],
  ['POST /milestones/x/status', (record) => setMilestoneStatus(record, 'done')],
  ['PATCH /tasks/x', (record) => updateTask(record, { name: 'Two' })],
  ['DELETE /tasks/x', deleteTask],
  ['POST /tasks/x/status', (record) => setTaskStatus(record, 'done')],
  ['PATCH /assignments/x', (record) => updateAssignment(record, { allocationPercent: 20 })],
  ['DELETE /assignments/x', deleteAssignment],
  ['PATCH /dependencies/x', (record) => updateDependency(record, { title: 'Two' })],
  ['PATCH /dependencies/x', (record) => setDependencyStatus(record, 'conflict')],
  ['POST /dependencies/x/resolve', (record) => resolveDependency(record, null)],
  ['DELETE /dependencies/x', deleteDependency],
  ['PATCH /waits/x', (record) => updateWait(record, { name: 'Two' })],
  ['DELETE /waits/x', deleteWait],
  ['PATCH /people/x', (record) => updatePerson(record, { name: 'Two' } as never)],
  ['DELETE /people/x', deletePerson],
  ['PUT /people/x/capacity', (record) => replaceCapacity(record, [{ from: '2027-01-01', percent: 50 }] as never)],
  ['PATCH /goals/x', (record) => updateGoal(record, { name: 'Two' })],
  ['DELETE /goals/x', deleteGoal],
  ['PATCH /groups/x', (record) => updateGroup(record, { name: 'Two' })],
  ['DELETE /groups/x', deleteGroup],
  ['PATCH /events/x', (record) => updateWindow(record, { name: 'Two' } as never)],
  ['DELETE /events/x', deleteWindow],
];

describe('a change or a delete of one record, and of a line of Dependencies, whose answer is lost (OWN-D173)', () => {
  it.each(CHANGES)('OWN-D173-AC-09 [unit] %s: asked for again it carries the same key, version and body and gets the answer that was lost; for a later version, or after a refusal, the key is new', async (call, change) => {
    const sent = server('lost', saved(), 'lost', saved(), refused(422, 'validation'), saved());
    const error = await failed(change({ id: 'x', version: 3 }));
    expect(outcomeUnknown(error)).toBe(true);
    expect(entryFailure(error, { noun: 'record', action: 'save' }).message).toContain('try again without changing anything: it is saved only once.');
    expect(await change({ id: 'x', version: 3 })).toMatchObject({ changeSetId: 'chg_1' });
    expect(sent[0]).toMatchObject({ call, ifMatch: '"3"' });
    expect(sent[0]?.key).toMatch(/^web-[0-9a-f]{32}$/);
    expect(sent[1]).toEqual(sent[0]);
    await failed(change({ id: 'x', version: 4 }));
    await change({ id: 'x', version: 5 }); // the page was read again meanwhile
    await failed(change({ id: 'x', version: 6 }));
    await change({ id: 'x', version: 6 });
    expect(new Set(sent.map((one) => one.key)).size).toBe(5);
  });

  it('OWN-D173-AC-09 [unit] another value, another record, a delete that detaches and one that does not: each has a key of its own', async () => {
    const sent = server();
    const record = { id: 'x', version: 1 };
    for (const change of [() => updateTask(record, { name: 'A' }), () => updateTask(record, { name: 'B' }), () => updateTask({ id: 'y', version: 1 }, { name: 'A' }), () => deleteMilestone(record, false), () => deleteMilestone(record, true), () => archiveProject(record), () => unarchiveProject(record)]) await failed(change());
    expect(new Set(sent.map((one) => one.key)).size).toBe(7);
    expect(sent.every((one) => one.key !== null)).toBe(true);
  });

  it('OWN-D173-AC-08 [unit] a line of Dependencies: sent again with the same key; a first try still under way is not said to be resolved by another user', async () => {
    const operations = [{ op: 'update' as const, entity: 'dependencies' as const, id: 'dep_a', expectedVersion: 1, data: { status: 'resolved' } }];
    const sent = server('lost', refused(409, 'idempotency_in_progress'), saved(), saved());
    expect(lineFailure(await failed(applyLine(operations)), 'resolve').message).toContain('try again without changing anything: it is saved only once.');
    const running = lineFailure(await failed(applyLine(operations)), 'resolve');
    expect(running).toMatchObject({ conflict: false });
    expect(running.message).toContain('still working on the first try');
    expect(await applyLine(operations)).toMatchObject({ changeSetId: 'chg_1' });
    expect(sent[0]).toMatchObject({ call: 'POST /changes', body: { operations } });
    expect(sent[0]?.key).toMatch(/^web-/);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]).toEqual(sent[0]);
    await applyLine(operations);
    expect(sent[3]?.key).not.toBe(sent[0]?.key);
  });

  it('OWN-D173-AC-09 [unit] a setting: the second try asks for no other dry run and sends the hash of the first; a dry run that is lost says that nothing was saved', async () => {
    const dryRun = (previewHash: string) => json(200, { data: { valid: true, previewHash } });
    const save = () => updateSettings({ version: 2 } as never, { timezone: 'America/New_York' } as never);
    const sent = server('lost', dryRun('hash-1'), 'lost', saved(), dryRun('hash-2'), saved());
    expect(entryFailure(await failed(save()), { noun: 'settings', action: 'save' }).message).toContain('Nothing was saved');
    expect(outcomeUnknown(await failed(save()))).toBe(true);
    expect(await save()).toMatchObject({ changeSetId: 'chg_1' });
    expect(sent.map((one) => one.call)).toEqual(['POST /changes/preview', 'POST /changes/preview', 'PATCH /settings', 'PATCH /settings']);
    expect(sent[2]).toMatchObject({ ifMatch: '"2"', body: { previewHash: 'hash-1' } });
    expect(sent[2]?.key).toMatch(/^web-/);
    expect(sent[3]).toEqual(sent[2]);
    await save();
    expect(sent[5]).toMatchObject({ body: { previewHash: 'hash-2' } });
    expect(sent[5]?.key).not.toBe(sent[2]?.key);
  });

  it('OWN-D173-AC-09 [unit] Restore and the order of the goals, which name no version: the same key while the record is as it was, a new one when it was deleted, or moved, again, also when an undo of the restore put the old moment of the delete back', async () => {
    const row = (kind: 'project' | 'person', version: number) => ({ id: 'x', kind, name: 'One', version, deletedAt: '2027-01-04T10:00:00Z' });
    for (const kind of ['project', 'person'] as const) {
      const sent = server('lost', saved(), 'lost', saved());
      await failed(restore(row(kind, 2)));
      await restore(row(kind, 2));
      expect(sent[0]?.key).toMatch(/^web-/);
      expect(sent[1]).toEqual(sent[0]);
      await failed(restore(row(kind, 2)));
      await restore(row(kind, 4));
      expect(sent[3]?.key).not.toBe(sent[2]?.key);
    }
    const goals = (version: number) => [{ id: 'goal_a', version: 1 }, { id: 'goal_b', version }];
    const sent = server('lost', saved(), 'lost', saved());
    await failed(reorderGoals(goals(1), ['goal_b', 'goal_a']));
    await reorderGoals(goals(1), ['goal_b', 'goal_a']);
    expect(sent[0]).toMatchObject({ call: 'POST /goals/reorder', body: { goalIds: ['goal_b', 'goal_a'] } });
    expect(sent[0]?.key).toMatch(/^web-/);
    expect(sent[1]).toEqual(sent[0]);
    await failed(reorderGoals(goals(1), ['goal_b', 'goal_a']));
    await reorderGoals(goals(3), ['goal_b', 'goal_a']);
    expect(sent[3]?.key).not.toBe(sent[2]?.key);
  });

  it('OWN-D173-AC-09 [unit] a delete says that it is deleted only once', async () => {
    server('lost');
    const error = await failed(deleteTask({ id: 'x', version: 1 }));
    expect(entryFailure(error, { noun: 'task', action: 'delete' }).message).toBe("Can't reach the server, so it is not known whether this was deleted. Check the connection, then try again: it is deleted only once.");
  });
});

describe('the words after a lost answer', () => {
  const lost = [new ApiError(0, null, null, null), new ApiError(502, null, null, null), new ApiError(504, null, null, null)];

  it('OWN-D171-AC-04 [unit] an undo or a redo does not say that nothing was changed', () => {
    for (const error of lost) {
      expect(refusalText('undo', error)).toBe("Undo: the server could not be reached, so it is not known whether this was undone. Check the connection, then try again: it is undone only once.");
      expect(refusalText('redo', error)).toBe("Redo: the server could not be reached, so it is not known whether this was redone. Check the connection, then try again: it is redone only once.");
    }
  });

  it('OWN-D171-AC-05 [unit] pinned milestones: sent again with the same key, and the words leave it open', async () => {
    const moves = [{ id: 'mil_a', version: 2, name: 'Built', from: null, to: '2027-02-01' }];
    const sent = server('lost', refused(409, 'idempotency_in_progress'), saved());
    const error = await failed(applyPlannedMoves(moves));
    expect(moveFailure(error)).toBe("Can't reach the server, so it is not known whether this was pinned. Check the connection, then try again if the page still offers it: it is pinned only once.");
    expect(moveFailure(await failed(applyPlannedMoves(moves)))).not.toContain('Nothing was');
    await applyPlannedMoves(moves);
    expect(sent[0]?.key).toMatch(/^web-/);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]).toEqual(sent[0]);
    for (const one of lost) expect(moveFailure(one)).toContain('it is not known whether this was pinned');
    expect(moveFailure(new ApiError(409, null, null, null))).toContain('Nothing was pinned');
  });

  it('OWN-D171-AC-01 [unit] the Waits form says the same as the other forms, and a first try still under way is no conflict', async () => {
    server('lost', refused(409, 'idempotency_in_progress'));
    const add = () => createWait('prj_a', { name: 'One', startDate: '2027-03-01', days: 5 } as never);
    expect(failureOf(await failed(add()), 'save').message).toContain('it is not known whether this was saved');
    const running = failureOf(await failed(add()), 'save');
    expect(running.message).toContain('still working on the first try');
    expect(running.conflict ?? false).toBe(false);
  });
});

describe('the closed projects', () => {
  it('OWN-D171-AC-07 [unit] are read to the last page, on Projects and in What if', async () => {
    net.answer = (request) => {
      const query = new URL(request.url).searchParams;
      const from = Number(query.get('cursor') ?? 0);
      const limit = Number(query.get('limit') ?? 50);
      const data = Array.from({ length: Math.min(limit, 430 - from) }, (_, at) => ({ id: `prj_${from + at}`, title: `Closed ${from + at}` }));
      const hasMore = from + limit < 430;
      return Promise.resolve(json(200, { data, page: { limit, hasMore, nextCursor: hasMore ? String(from + limit) : null } }));
    };
    expect(await readClosedTotal('complete,cancelled')).toBe(430);
    const closed = await readClosedProjects();
    expect(closed.titles).toHaveLength(430);
    expect(closed.titles.at(-1)).toBe('Closed 429');
  });
});
