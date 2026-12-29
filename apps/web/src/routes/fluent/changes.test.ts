// OWN-D166: a save whose answer never came is sent again with the same key and the same body, so it is made once. Synthetic data only.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { entryFailure, outcomeUnknown, staleAfterRefusal } from '../../components/entry/failure.ts';
import { ApiError } from '../../api/errors.ts';
import { applyOperations, forgetSaves } from './changes.ts';
import { readFollowUps } from './reads.ts';
import type { PreviewOp } from '../../components/entry/preview.ts';

// the client takes `fetch` and `Request` when it is loaded, and its addresses have no host as in the browser: both stand here before the imports run
const net = vi.hoisted(() => {
  const Real = globalThis.Request;
  const hooks: { answer: (request: Request) => Promise<Response> } = { answer: () => Promise.reject(new TypeError('Failed to fetch')) };
  vi.stubGlobal('Request', class extends Real { constructor(input: string | URL | Request, init?: RequestInit) { super(typeof input === 'string' && input.startsWith('/') ? `http://localhost${input}` : input, init); } });
  vi.stubGlobal('fetch', (request: Request) => hooks.answer(request));
  return hooks;
});

const operations = (name: string): PreviewOp[] => [{ op: 'create', entity: 'tasks', data: { projectId: 'prj_a', name } }];
const saved = () => new Response(JSON.stringify({ data: { sideEffects: [] }, warnings: [], changeSetId: 'chg_1' }), { status: 201, headers: { 'content-type': 'application/json' } });
const refused = (status: number, code: string) => new Response(JSON.stringify({ type: 'about:blank', title: 'Refused', status, code, detail: 'Refused.' }), { status, headers: { 'content-type': 'application/problem+json' } });

/** Answers the requests in turn ('lost': the connection ends without an answer) and keeps the key and the body of each. */
function server(...answers: (Response | 'lost')[]) {
  const sent: { key: string | null; body: unknown }[] = [];
  net.answer = async (request) => {
    sent.push({ key: request.headers.get('idempotency-key'), body: request.method === 'GET' ? null : await request.json() });
    const next = answers.shift();
    if (next === undefined || next === 'lost') throw new TypeError('Failed to fetch');
    return next;
  };
  return sent;
}
const failed = async (work: Promise<unknown>): Promise<unknown> => work.then(() => { throw new Error('it was expected to fail'); }, (error: unknown) => error);
const words = { noun: 'tasks', action: 'save' as const };
afterEach(forgetSaves);
afterAll(() => { vi.unstubAllGlobals(); });

describe('a save whose answer is lost', () => {
  it('OWN-D166-AC-02 [unit] the same operations are sent again with the same key and the same preview hash, whatever the hash is by then; once they are answered the next save has a key of its own', async () => {
    const sent = server('lost', saved(), saved());
    const error = await failed(applyOperations(operations('One'), 'hash-1'));
    expect(outcomeUnknown(error)).toBe(true);
    expect(await applyOperations(operations('One'), 'hash-2')).toMatchObject({ changeSetId: 'chg_1' });
    expect(sent[0]?.key).toMatch(/^[A-Za-z0-9_.:-]{16,128}$/);
    expect(sent[1]).toEqual(sent[0]);
    await applyOperations(operations('One'), 'hash-2');
    expect(sent[2]?.key).not.toBe(sent[0]?.key);
    expect(sent[2]?.body).toMatchObject({ previewHash: 'hash-2' });
  });

  it('OWN-D166-AC-02 [unit] other operations have another key, and so has the same save after its dialog was closed', async () => {
    const sent = server('lost', 'lost', 'lost');
    await failed(applyOperations(operations('One')));
    await failed(applyOperations(operations('Two')));
    forgetSaves();
    await failed(applyOperations(operations('One')));
    expect(new Set(sent.map((one) => one.key)).size).toBe(3);
  });

  it('OWN-D166-AC-02 [unit] a gateway that gave up, a first try still under way, and any answer after a lost one that does not settle it keep the key; a refusal of the request itself ends it', async () => {
    for (const [status, code] of [[502, 'x'], [504, 'x'], [409, 'idempotency_in_progress']] as const) {
      const sent = server(refused(status, code), saved());
      expect(outcomeUnknown(await failed(applyOperations(operations('One')))), String(status)).toBe(true);
      await applyOperations(operations('One'));
      expect(sent[1]?.key, String(status)).toBe(sent[0]?.key);
    }
    const sent = server('lost', refused(429, 'rate_limited'), refused(401, 'session_expired'), refused(500, 'internal'), refused(409, 'preview_changed'), saved());
    for (let at = 0; at < 4; at += 1) expect(outcomeUnknown(await failed(applyOperations(operations('One'), `hash-${at}`))), String(at)).toBe(true);
    expect(outcomeUnknown(await failed(applyOperations(operations('One'), 'hash-4')))).toBe(false); // the first try was not saved, or it would have been answered again
    await applyOperations(operations('One'), 'hash-5');
    expect(new Set(sent.slice(0, 5).map((one) => one.key)).size).toBe(1);
    expect(sent[5]?.key).not.toBe(sent[0]?.key);
    expect(sent[5]?.body).toMatchObject({ previewHash: 'hash-5' });
  });

  it('OWN-D166-AC-02 [unit] a first try that is refused keeps nothing', async () => {
    const sent = server(refused(500, 'internal'), refused(429, 'rate_limited'), saved());
    expect(outcomeUnknown(await failed(applyOperations(operations('One'), 'hash-1')))).toBe(false);
    expect(await failed(applyOperations(operations('One'), 'hash-2'))).toMatchObject({ status: 429 });
    await applyOperations(operations('One'), 'hash-3');
    expect(new Set(sent.map((one) => one.key)).size).toBe(3);
    expect(sent[2]?.body).toMatchObject({ previewHash: 'hash-3' });
  });
});

describe('the words after a lost answer', () => {
  it('OWN-D166-AC-02 [unit] never say that nothing was saved: a save with a key can be sent again as it is, one without a key is looked at first; the page is not taken for old', async () => {
    server('lost', refused(409, 'idempotency_in_progress'), refused(429, 'rate_limited'));
    const lost = await failed(applyOperations(operations('One')));
    expect(entryFailure(lost, words).message).toBe("Can't reach the server, so it is not known whether this was saved. Your input is kept. Check the connection, then try again without changing anything: it is saved only once.");
    const running = await failed(applyOperations(operations('One')));
    expect(entryFailure(running, words)).toMatchObject({ conflict: false, message: 'The server is still working on the first try, so it is not known yet whether this was saved. Your input is kept. Wait a moment, then try again without changing anything: it is saved only once.' });
    expect(staleAfterRefusal(running)).toBe(false);
    expect(entryFailure(await failed(applyOperations(operations('One'))), words).message).not.toContain('Nothing was saved');
    for (const status of [0, 502, 504]) {
      const error = new ApiError(status, null, null, null);
      expect(entryFailure(error, words).message).toBe("Can't reach the server, so it is not known whether this was saved. Your input is kept. Check the connection and look at the page before you try again: it may be there already.");
      expect(entryFailure(error, { ...words, action: 'delete' }).message).toBe("Can't reach the server, so it is not known whether this was deleted. Check the connection and look at the page before you try again.");
      expect(outcomeUnknown(error)).toBe(true);
    }
  });

  it('OWN-D166-AC-02 [unit] a read that fails before anything is sent still says that nothing was saved', async () => {
    server('lost', 'lost');
    const error = await failed(readFollowUps({ kind: 'project', id: 'prj_a' }));
    expect(entryFailure(error, words).message).toBe("Can't reach the server. Nothing was saved; your input is kept. Check the connection and try again.");
    expect(outcomeUnknown(error)).toBe(false);
  });
});
