// OWN-D166, OWN-D171: one try of a change set or of the create of one record, and what is kept of it while nobody knows whether it was saved. The server
// answers a second request with the same `Idempotency-Key` and the same body with the answer of the first (API-047), so a save whose answer was lost is sent again exactly as it was: the same
// operations, key and preview hash. The hash belongs to the body: a dry run asked meanwhile may have brought another one, and the server would refuse the key.
import { ApiError } from '../../api/errors.ts';
import { LostReply, ifMatch, outcomeUnknown } from './failure.ts';

export interface Attempt { readonly key: string; readonly previewHash: string | undefined }

// not `randomUUID`: that one is missing on a page that is not served securely
const newKey = (): string => `web-${[...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;

/** What a refusal of the server says about an earlier try with the same key: with one of these the key was looked up, so the earlier try saved nothing. */
const SETTLES = new Set([400, 404, 409, 412, 422, 428]);

/** By what was sent: the operations of a change set, the place and the body of a create, the address, version and body of a change, or the change set of an undo. Of the page: a new load of it starts empty. */
const unsettled = new Map<string, Attempt>();
/** Counts the times everything was forgotten (signed out): a save sent before that and lost after it is not kept. */
let era = 0;
export const forgetSaves = (): void => { era += 1; unsettled.clear(); };
/** Whether `what` was sent and its answer is still missing: it is then sent as it was, and nothing it was made from is asked again. */
export const isUnsettled = (what: string): boolean => unsettled.has(what);
export const forgetSave = (what: string): void => { unsettled.delete(what); };

/**
 * Sends `what` by `send`. While no answer has come, the same uses the same attempt; the error is then a `LostReply`. OWN-D173: an answer settles that one
 * only: another form, or What if behind it, may still wait for its own second try, and so may the same asked for anew while this one was under way.
 */
export async function once<T>(what: string, previewHash: string | undefined, send: (attempt: Attempt) => Promise<T>): Promise<T> {
  const held = unsettled.get(what);
  const attempt = held ?? { key: newKey(), previewHash };
  const began = era;
  const forget = (): void => { if (unsettled.get(what) === attempt) unsettled.delete(what); };
  try {
    const answer = await send(attempt);
    forget();
    return answer;
  } catch (error) {
    if (error instanceof ApiError && (outcomeUnknown(error) || (held !== undefined && !SETTLES.has(error.status)))) {
      if (began === era && !unsettled.has(what)) unsettled.set(what, attempt);
      throw new LostReply(error, forget);
    }
    forget();
    throw error;
  }
}

export interface OwnSaves { of: <T>(work: () => Promise<T>) => Promise<T>; forget: () => void }
/**
 * The lost saves of one dialog. They are forgotten when it closes: the same save asked for in a dialog opened later is a new one (OWN-D166). So they are once a save
 * of it is answered: changed and saved as changed, the first one asked for again later is a new save (OWN-D171). Those of the rest of the page stay (OWN-D173).
 * A save can end after its dialog is gone (the page was left while it was sent): lost then, it is forgotten at once, and it says nothing about the dialog opened since.
 */
export function createOwnSaves(): OwnSaves {
  const lost = new Set<LostReply>();
  const clear = (): void => { lost.forEach((save) => save.forget()); lost.clear(); };
  let opened = 0; // one host shows one dialog after the other
  return {
    async of(work) {
      const mine = opened;
      try {
        const answer = await work();
        if (mine === opened) clear();
        return answer;
      } catch (error) {
        if (error instanceof LostReply) { if (mine === opened) lost.add(error); else error.forget(); }
        throw error;
      }
    },
    forget: () => { opened += 1; clear(); },
  };
}

/**
 * OWN-D171: the create of one record (API-050: every create honours the key). `place` is the address it is sent to, the project included: with the body it is
 * all the server compares, so the same name in another project, or for another kind of record, is another create.
 */
export const addOnce = <T>(place: string, body: unknown, send: (header: { 'Idempotency-Key': string }) => Promise<T>): Promise<T> => once(`${place}\n${JSON.stringify(body)}`, undefined, ({ key }) => send({ 'Idempotency-Key': key }));

/** What `changeOnce` knows one change by: `isUnsettled` of it says whether that change was sent and its answer is still missing. */
export const changeKey = (call: string, record: { version: number }, body: unknown): string => `${call}\n${ifMatch(record)}\n${JSON.stringify(body ?? null)}`;

/**
 * OWN-D173: the edit, the status change or the delete of one record. `call` is the method and the address, query included. Without a key a second press after a lost
 * answer was refused as a conflict with "someone", who was the planner. The version is part of what was sent: the same change of a later version is another save.
 */
export const changeOnce = <T>(call: string, record: { version: number }, body: unknown, send: (header: { 'If-Match': string; 'Idempotency-Key': string }) => Promise<T>): Promise<T> =>
  once(changeKey(call, record, body), undefined, ({ key }) => send({ 'If-Match': ifMatch(record), 'Idempotency-Key': key }));
