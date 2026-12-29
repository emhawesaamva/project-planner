// R2-PAGE step 1 (UI-170..173): a refused write of the project page in plain words. One function for every section, so a 409, a 403, a lost
// connection and a validation refusal read the same everywhere. A 422 that names a field's code or path is pinned to that field.
import { ApiError } from '../../api/errors.ts';
import { serverText } from '../../dates.ts';
import { secretWords } from './secretText.ts';

export const CONFLICT_MESSAGE = 'Someone changed this since you opened it';

/**
 * OWN-D166: a write that was sent with an `Idempotency-Key` and never answered, or answered by something that does not say what became of it. It may have been
 * saved; sent again as it was, it is saved once (`attempt.ts`). It keeps the status it came with, so a 429 is still waited out.
 */
export class LostReply extends ApiError {
  /** Drops the key `attempt.ts` keeps for the next try, and no other try's. */
  readonly forget: () => void;
  constructor(cause: ApiError, forget: () => void = () => undefined) { super(cause.status, cause.problem, cause.requestId, cause.retryAfterSeconds); this.forget = forget; }
}
/** OWN-D166: a read before a write that did not come through: nothing had been sent, so nothing was saved. */
export class ReadLost extends ApiError {
  constructor() { super(0, null, null, null); }
}
/** OWN-D166: whether nobody can say if the write was saved: no answer at all, a gateway that gave up waiting for one, or a first try still under way. */
export function outcomeUnknown(error: unknown): boolean {
  if (!(error instanceof ApiError) || error instanceof ReadLost) return false;
  return error instanceof LostReply || [0, 502, 504].includes(error.status) || error.code === 'idempotency_in_progress';
}

/**
 * OWN-D171: what is said when nobody knows whether a write was done ("saved", "pinned"), one text for every screen. Null when it is known, and when the session
 * ended: signing in comes first. `kept`: that the input stays. `again`: what to do, for a write that carried a key and can be sent as it was.
 */
export function unknownText(error: unknown, done: string, kept: string, again: string): string | null {
  if (!(error instanceof ApiError) || !outcomeUnknown(error) || error.status === 401) return null;
  if (error.code === 'idempotency_in_progress') return `The server is still working on the first try, so it is not known yet whether this was ${done}.${kept} Wait a moment, then ${again}`;
  if ([0, 502, 504].includes(error.status)) return `Can't reach the server, so it is not known whether this was ${done}.${kept} Check the connection, then ${again}`;
  return `The server did not say what became of the first try, so it is not known whether this was ${done}.${kept} Wait a moment, then ${again}`;
}

export interface EntryFailure<F extends string = string> {
  message: string;
  fields: Partial<Record<F, string>>;
  /** A 409 `version_conflict` (or 412): the page holds an old version. */
  conflict: boolean;
  /** The document as the server holds it now, when the refusal carried it (`current` of a `version_conflict`). */
  current: Record<string, unknown> | null;
  /** P1 (OWN-D68): the write was refused with a 429 and is sent again in this many seconds; `stop` ends the wait and keeps the form. */
  waiting?: { seconds: number; stop: () => void };
}

export interface FailureWords<F extends string> {
  /** "milestone", "task", "project": what the message calls the record. */
  noun: string;
  action: 'save' | 'delete';
  /** The form field of an error code. */
  fieldOfCode?: Readonly<Record<string, F>>;
  /** The form fields by their body path (`/date` -> `date`), for a code not listed. */
  fields?: readonly F[];
}

const isVersionConflict = (error: ApiError): boolean => error.status === 412 || (error.status === 409 && (error.code === 'version_conflict' || error.code === 'unknown' || error.code === 'conflict'));

export function entryFailure<F extends string>(error: unknown, words: FailureWords<F>): EntryFailure<F> {
  const none = {} as Partial<Record<F, string>>;
  const done = words.action === 'save' ? 'saved' : 'deleted';
  const plain = (message: string): EntryFailure<F> => ({ message, fields: none, conflict: false, current: null });
  if (!(error instanceof ApiError)) return plain(`The ${words.noun} could not be ${done}. Try again.`);
  if (error instanceof ReadLost) return plain("Can't reach the server. Nothing was saved; your input is kept. Check the connection and try again.");
  const kept = words.action === 'save' ? ' Your input is kept.' : '';
  const unknown = unknownText(error, done, kept, words.action === 'save' ? 'try again without changing anything: it is saved only once.' : 'try again: it is deleted only once.');
  if (unknown !== null) {
    if (!(error instanceof LostReply) && error.code !== 'idempotency_in_progress') return plain(`Can't reach the server, so it is not known whether this was ${done}.${kept} Check the connection and look at the page before you try again${words.action === 'save' ? ': it may be there already' : ''}.`);
    return plain(unknown);
  }
  switch (error.status) {
    case 401: return plain('Your session ended. Sign in again, then try again.');
    case 403: return plain(`You do not have permission to change this ${words.noun}.`);
    case 404: return plain(`This ${words.noun} no longer exists. Reload the page.`);
    case 409:
    case 412: {
      if (!isVersionConflict(error)) return plain(serverText(error.detail) || `The ${words.noun} could not be ${done}.`);
      const current = error.problem?.current;
      return { message: `${CONFLICT_MESSAGE}.`, fields: none, conflict: true, current: current !== null && typeof current === 'object' ? current as Record<string, unknown> : null };
    }
    case 428: return plain(`The page does not hold the latest version of this ${words.noun}. Reload the page.`);
    case 429: return plain(`Too many requests. Nothing was ${done}${words.action === 'save' ? '; your input is kept' : ''}. Wait a moment, then try again.`);
    case 422: {
      const fields: Partial<Record<F, string>> = {};
      const lines: string[] = [];
      for (const item of error.errors ?? []) {
        const path = item.path.replace(/^\/operations\/\d+\/data(?=\/)/, ''); // a rule judged on the change set names the operation (OWN-D85)
        const secret = secretWords(item.code); // OWN-D126 (UI-908): the words of the mark in the browser; the field also when it sits deeper (`/closure/outcome`)
        const byPath = (words.fields ?? []).find((field) => path === `/${field}` || path.startsWith(`/${field}/`) || path === field || (secret !== null && path.endsWith(`/${field}`)));
        const field = words.fieldOfCode?.[item.code] ?? byPath;
        const text = secret ?? serverText(item.message);
        if (field !== undefined && fields[field] === undefined) fields[field] = text;
        else if (!lines.includes(text)) lines.push(text);
      }
      if (lines.length === 0 && Object.keys(fields).length === 0) lines.push(serverText(error.detail) || 'The server did not accept these values.');
      return { message: lines.join(' '), fields, conflict: false, current: null };
    }
    default: return plain(`The server could not ${words.action} the ${words.noun}. Try again.`);
  }
}

/** What the button of a dialog does, for the words after a version conflict. */
export type Again = 'save' | 'delete' | 'remove' | 'unpin' | 'resolve';
const AGAIN: Readonly<Record<Again, string>> = {
  save: 'Save again to keep your values, or Cancel to see theirs.',
  delete: 'Delete again to delete it as it is now, or Cancel.',
  remove: 'Remove again to remove the person as the project is now, or Cancel.',
  unpin: 'Unpin again to clear the date as it is now, or Cancel.',
  resolve: 'Resolve again to resolve it as it is now, or Cancel.',
};
/** OWN-D126 (UI-171): a dialog keeps its values after a version conflict and its next press uses the version just read (`useEntryWrite().latest`): the message says so. */
export const conflictInDialog = <F extends string>(failure: EntryFailure<F>, again: Again): EntryFailure<F> => (failure.conflict ? { ...failure, message: `${CONFLICT_MESSAGE}. ${AGAIN[again]}` } : failure);

/** One line for a field edited in place: the field's own message, or the general one. */
export const failureLine = <F extends string>(failure: EntryFailure<F>, field?: F): string => (field !== undefined ? failure.fields[field] : undefined) ?? (failure.message || Object.values<string | undefined>(failure.fields)[0] || 'The server did not accept this value.');

/** UC-38: a refusal that says the page is behind (the record changed, is gone, or no usable version was sent): the page is read again. */
export function staleAfterRefusal(error: unknown): boolean {
  return error instanceof ApiError && !outcomeUnknown(error) && [404, 409, 412, 428].includes(error.status);
}

export interface WriteWarning { code?: string; message?: string }

/** The messages of the warnings an accepted write came back with, each once, as one quiet line. Empty when there is none. */
export function warningText(warnings: readonly unknown[] | undefined | null): string {
  const lines: string[] = [];
  for (const warning of warnings ?? []) {
    const message = (warning as WriteWarning | null)?.message;
    if (typeof message !== 'string' || message.trim() === '') continue;
    const text = serverText(message.trim());
    if (!lines.includes(text)) lines.push(text);
  }
  return lines.join(' ');
}

/** The `If-Match` value of a write: the record's version as a quoted integer (API-043). */
export const ifMatch = (record: { version: number }): string => `"${record.version}"`;
