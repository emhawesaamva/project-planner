// Owner 2026-12-30: when a quick task status click is asked about first, and what counts as an End date that moves. Synthetic data only.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ReadLost, staleAfterRefusal } from '../../components/entry/failure.ts';
import { setTaskStatus, taskStatusUnsettled } from './entryWrites.ts';
import { askTaskStatus, heldBy, keepsEnd, mayMoveEnd, movesEndDate, statusOperations } from './taskStatus.ts';

// as in lostReply.test.ts: the client takes both when it is loaded
const net = vi.hoisted(() => {
  const Real = globalThis.Request;
  const hooks: { answer: (request: Request) => Promise<Response> } = { answer: () => Promise.reject(new TypeError('Failed to fetch')) };
  vi.stubGlobal('Request', class extends Real { constructor(input: string | URL | Request, init?: RequestInit) { super(typeof input === 'string' && input.startsWith('/') ? `http://localhost${input}` : input, init); } });
  vi.stubGlobal('fetch', (request: Request) => hooks.answer(request));
  return hooks;
});
afterAll(() => { vi.unstubAllGlobals(); });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const task = { id: 'tsk_1', version: 4 };

const move = (before: string | null, after: string | null, hadSchedule = true, hasSchedule = true) => ({ projectId: 'prj_1', projectKey: 'alpha', before, after, hadSchedule, hasSchedule });
const preview = (finishChanges: ReturnType<typeof move>[], valid = true) => ({ valid, impact: { finishChanges } }) as unknown as Parameters<typeof movesEndDate>[0];

describe('a quick task status click', () => {
  it('asks only when the task is finished or opened again', () => {
    expect(mayMoveEnd('not-started', 'in-progress')).toBe(false);
    expect(mayMoveEnd('in-progress', 'not-started')).toBe(false);
    expect(mayMoveEnd('done', 'done')).toBe(false);
    for (const open of ['not-started', 'in-progress'] as const) {
      expect(mayMoveEnd(open, 'done')).toBe(true);
      expect(mayMoveEnd('done', open)).toBe(true);
    }
  });

  it('an End date moves when a project gets another one, loses it or gets its first; a project with no schedule and a refused change move none', () => {
    expect(movesEndDate(preview([]))).toBe(false);
    expect(movesEndDate(preview([move('2026-12-18', '2026-12-18')]))).toBe(false);
    expect(movesEndDate(preview([move('2026-12-18', '2026-12-04')]))).toBe(true);
    expect(movesEndDate(preview([move('2026-12-18', '2026-12-18'), { ...move('2027-01-08', '2027-01-04'), projectId: 'prj_2' }]))).toBe(true);
    expect(movesEndDate(preview([move('2026-12-18', null, true, false)]))).toBe(true);
    expect(movesEndDate(preview([move(null, '2026-12-04', false, true)]))).toBe(true);
    expect(movesEndDate(preview([move('2026-12-01', '2026-12-04', false, false)]))).toBe(false);
    expect(movesEndDate(preview([move('2026-12-18', '2026-12-04')], false))).toBe(false);
    expect(movesEndDate({ valid: true, impact: null })).toBe(false);
  });

  it('finishing a task keeps the End date, and nothing is asked, while other work is left and a milestone or a wait holds it, or when the task counts 0 days', () => {
    type Plan = Parameters<typeof keepsEnd>[1];
    const row = (id: string, effortDays: number | null, status: 'not-started' | 'done' = 'not-started') => ({ id, effortDays, status });
    const plan = (tasks: ReturnType<typeof row>[], milestone = 1) => ({ project: { id: 'prj_1', version: 1 }, tasks, milestones: [{ id: 'mil_1', version: milestone }], waits: [], assignments: [{ id: 'asg_1', version: 1 }] }) as unknown as Plan;
    const schedule = (driver: string, more: object = {}) => ({ state: 'scheduled', sizeSource: 'tasks', driver, ...more }) as unknown as Parameters<typeof heldBy>[1];
    const [a, b, chat] = [row('a', 2), row('b', 3), row('chat', null)];
    const three = plan([a, b, chat]);
    const none = new Set<string>();
    const held = heldBy(three, schedule('milestone'));
    expect(held).toMatchObject({ open: 5 });
    expect(heldBy(three, schedule('wait'))).toEqual(held);
    for (const other of [schedule('effort'), schedule('milestone', { state: 'beyond-horizon' }), schedule('milestone', { sizeSource: 'entered' }), null]) expect(heldBy(three, other)).toBeNull();
    expect(keepsEnd(a, three, none, held)).toBe(true);
    expect(keepsEnd(a, three, none, null)).toBe(false); // the work holds the End date
    expect(keepsEnd(chat, three, none, null)).toBe(true); // no days
    expect(keepsEnd(b, three, new Set(['a']), held)).toBe(false); // the last work, although the page still shows the other one open
    expect(keepsEnd(b, plan([row('a', 2, 'done'), b, chat]), none, held)).toBe(false);
    expect(keepsEnd(chat, plan([row('a', 2, 'done'), chat]), none, held)).toBe(false); // no work is left: it may be the last open task
    expect(keepsEnd(a, plan([a, row('b', 4), chat]), none, held)).toBe(false); // more work than when the figures were read
    expect(keepsEnd(a, plan([a, b, chat], 2), none, held)).toBe(false); // the milestone was changed since
  });

  it('the dry run sends the change that would be saved; no answer to it is not a save that may have happened', async () => {
    const sent: unknown[] = [];
    net.answer = async (request) => { sent.push([new URL(request.url).pathname, await request.json()]); return json(200, { data: { valid: true, impact: null } }); };
    expect(await askTaskStatus(task, 'done', () => undefined)).toMatchObject({ valid: true });
    expect(sent).toEqual([['/api/v1/changes/preview', { operations: [{ op: 'update', entity: 'tasks', id: 'tsk_1', expectedVersion: 4, data: { status: 'done' } }] }]]);
    expect(statusOperations(task, 'done')).toEqual((sent[0] as [string, { operations: unknown }])[1].operations);
    net.answer = () => Promise.reject(new TypeError('Failed to fetch'));
    await expect(askTaskStatus(task, 'done', () => undefined)).rejects.toBeInstanceOf(ReadLost);
    net.answer = () => Promise.resolve(json(409, { type: 'about:blank', title: 'Conflict', status: 409, code: 'version_conflict', detail: 'Changed.' }));
    expect(await askTaskStatus(task, 'done', () => undefined).catch(staleAfterRefusal)).toBe(true); // the page is read again
  });

  it('a status whose answer was lost is known, for that status and version only, until it is answered', async () => {
    net.answer = () => Promise.reject(new TypeError('Failed to fetch'));
    await expect(setTaskStatus(task, 'done')).rejects.toThrow();
    expect(taskStatusUnsettled(task, 'done')).toBe(true);
    expect(taskStatusUnsettled(task, 'in-progress')).toBe(false);
    expect(taskStatusUnsettled({ ...task, version: 5 }, 'done')).toBe(false);
    net.answer = () => Promise.resolve(json(200, { data: { id: 'tsk_1' }, warnings: [], changeSetId: 'chg_1' }));
    await setTaskStatus(task, 'done');
    expect(taskStatusUnsettled(task, 'done')).toBe(false);
  });
});
