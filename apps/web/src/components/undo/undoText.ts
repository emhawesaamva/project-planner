// R3-UNDO (OWN-D138, UI-145, UI-146): the words of the toasts of a save, an undo and a redo, and of a refusal. Pure.
import { ApiError } from '../../api/errors.ts';
import type { Saved } from '../../api/writes.ts';
import { serverText } from '../../dates.ts';
import { outcomeUnknown, unknownText, warningText } from '../entry/failure.ts';
import { entityName, entityNoun } from './entityName.ts';

const VALUE_MAX = 60;
/** "Health changed to At risk.", "Epic cleared.", "Plan brief saved." (`value` null: too long or not one line of text). */
export function changedText(label: string, value: string | null): string {
  const name = label.charAt(0).toUpperCase() + label.slice(1);
  const text = value?.trim();
  if (text === undefined || text.length > VALUE_MAX || text.includes('\n')) return `${name} saved.`;
  return text === '' ? `${name} cleared.` : `${name} changed to ${text}${/[.!?]$/.test(text) ? '' : '.'}`;
}

/** What the one toast of a save says: the writer's own words when it has them, then the server's warnings (UI-908, P09-AC-36). */
export function savedToast(written: Saved, text: string, toastId?: string): { text: string; body: string; testId: string } {
  const warning = warningText(written.warnings);
  const said = written.said ?? text;
  return { text: said, body: warning ? `${said} ${warning}` : said, testId: written.toastId ?? toastId ?? (warning ? 'toast-warning' : 'toast-saved') };
}

export type Reversal = 'undo' | 'redo';
interface Blocker { entityType?: string; entityId?: string; reason?: string; code?: string; referencedBy?: readonly unknown[] }
/** A record of the change set, for the name of the one that is in the way. */
export interface Named { entityType: string; entityId: string; label: string | null }

/** Owner 2026-12-30: the change made, changed or named something that the owner deleted permanently in Trash. */
const PURGED: Readonly<Record<string, string>> = {
  project_purged: 'the project was deleted permanently.',
  person_purged: 'the person was deleted permanently.',
  record_purged: 'a record it touched was deleted permanently, together with a project.',
};
const REASONS: Readonly<Record<string, string>> = {
  already_undone: 'it was already undone.',
  is_undo: 'an undo cannot be undone. Redo the change it undid.',
  migration_channel: 'imported changes cannot be undone.',
  already_redone: 'it was already redone.',
  not_undone: 'it has not been undone.',
  is_permanent: 'a permanent delete cannot be undone.',
};

/** The first blocker of a refusal whose record can be named; the caller then reads the names. */
export const blockersOf = (error: unknown): readonly Blocker[] => {
  const blockers = error instanceof ApiError ? error.problem?.blockers : null;
  return Array.isArray(blockers) ? (blockers as Blocker[]) : [];
};

/** OWN-D164: how the server's `detail` begins when an undo or a redo would reach a record, or a field, that the change itself did not. The names follow. */
const REACHES = 'It would also change what was entered or changed since: ';
/** OWN-D164: the same for the order of the milestones; the milestone it names may be none of the change set. It is short, so it is said as it comes. */
const ORDER = /^The (order of the milestones changed: (?:milestone ".+" was added or moved|a milestone was deleted) since\.)$/s;
/** An allocation without a role is called by the id of its person: an id is not said. */
const RAW_ID = /^[a-z]{3}_[0-9A-Za-z]+$/;
/**
 * That refusal in short: the first record by name, the others counted. The name comes from `detail`, because the record is not one of the change set, whose
 * names the page can read. It ends where the server names the next record, so a name that holds quotes or a comma stays whole. Null for any other refusal.
 */
function reachesText(detail: string, blockers: readonly Blocker[]): string | null {
  const [first, next] = blockers;
  if (first === undefined || !detail.startsWith(REACHES)) return null;
  const noun = entityNoun(first.entityType ?? '');
  const named = detail.slice(REACHES.length);
  const start = `${noun} "`;
  const end = next === undefined ? named.lastIndexOf('".') : named.indexOf(`", ${entityNoun(next.entityType ?? '')} "`);
  const name = named.startsWith(start) && end > start.length ? named.slice(start.length, end) : '';
  const others = blockers.length - 1;
  const record = name === '' || RAW_ID.test(name) ? 'a record' : `${noun} "${name}"`;
  return `it would also change ${record}${others === 0 ? '' : ` and ${others === 1 ? 'another record' : `${others} other records`}`}, entered or changed since.`;
}

/** Why an undo or a redo did not happen, in one line that starts with "Can't undo:" or "Can't redo:"; "Undo:" or "Redo:" when nobody knows whether it did. */
export function refusalText(kind: Reversal, error: unknown, names: readonly Named[] = []): string {
  const say = (why: string): string => `Can't ${kind}: ${why}`;
  if (!(error instanceof ApiError)) return say('something went wrong. Try again.');
  // OWN-D171, OWN-D173: it may have been done. Asked for again it carries the same key, so it is not done twice and the answer that was lost comes
  const done = kind === 'undo' ? 'undone' : 'redone';
  const unknown = unknownText(error, done, '', `try again: it is ${done} only once.`)?.replace("Can't reach the server", 'the server could not be reached').replace(/^The/, 'the');
  if (unknown !== undefined) return `${kind === 'undo' ? 'Undo' : 'Redo'}: ${unknown}`;
  switch (error.status) {
    case 401: return say('your session ended. Sign in again, then try again.');
    case 403: return say('you do not have permission.');
    case 404: return say('the change is no longer in the history.');
    case 429: return say('there were too many requests. Nothing was changed. Wait a moment, then try again.');
    default:
  }
  if (error.status >= 500) return say('the server could not do it. Try again.');
  const reason = error.problem?.reason;
  if (typeof reason === 'string' && REASONS[reason]) return say(REASONS[reason]);
  const first = blockersOf(error)[0];
  const reaches = reachesText(error.detail, blockersOf(error));
  if (reaches !== null) return say(reaches);
  const order = ORDER.exec(error.detail)?.[1];
  if (order !== undefined) return say(`the ${order}`);
  if (first) {
    const purged = PURGED[first.reason ?? ''];
    if (purged !== undefined) return say(purged);
    if (first.reason === 'project_deleted') return say('the project is deleted. Restore it first, in Settings, under Trash.');
    if (first.code === 'project.archived') return say('the project is archived. An owner can unarchive it first, in Settings, under Projects.'); // OWN-D148
    // OWN-D173: a rule of the plan refused it, not a later change of that record: the server's own words say which
    const rule = first.code === undefined ? '' : serverText(error.detail).trim();
    if (rule !== '') return say(`${rule.charAt(0).toLowerCase()}${rule.slice(1)}`);
    const found = names.find((one) => one.entityId === first.entityId && one.label);
    const record = found ? entityName(found.entityType, found.label) : first.entityType === 'settings' ? entityName('settings', null) : 'a record it touched';
    if (first.referencedBy) return say(`${record} is now used by ${first.referencedBy.length === 1 ? 'another record' : `${first.referencedBy.length} other records`}.`);
    return say(`${record} ${first.entityType === 'settings' ? 'were' : 'was'} changed after ${kind === 'undo' ? 'this' : 'the undo'}.`);
  }
  const detail = serverText(error.detail).trim();
  return say(detail === '' ? 'the server refused it.' : `${detail.charAt(0).toLowerCase()}${detail.slice(1)}`);
}

/** True when trying the same again cannot help: the entry leaves the session's list, so the key reaches the change before it. */
export const refusedForGood = (error: unknown): boolean => error instanceof ApiError && !outcomeUnknown(error) && [403, 404, 409, 422].includes(error.status);

export const NOTHING_TO_UNDO = 'Nothing to undo: you have changed nothing on screen since this page was loaded. Undo history lists earlier changes.';
export const NOTHING_TO_REDO = 'Nothing to redo: the last thing you did was not an undo.';
export const STILL_SAVING = 'A change is still being saved. Try again when it is saved.';
