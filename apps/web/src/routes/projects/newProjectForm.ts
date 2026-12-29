// OWN-D112 (UI-926 Entry, S03-1, S03-2): the New project form. Pure logic only (no React, no I/O): the key made from the title, the rules that can be
// said at once, the body of `projects.create`, its dry run, and where the server's refusals go. Uniqueness and the reserved words are the server's
// answer (the dry run), never a copy here.
import { ApiError } from '../../api/errors.ts';
import { formatDate, serverText } from '../../dates.ts';
import { entryFailure } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import { parseDateField } from '../../components/entry/fieldParse.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import type { DateContext } from '../../components/entry/dateInput.ts';
import { endDateSentence } from '../../components/entry/preview.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import type { components } from '../../api/generated/schema';
import { END_BEFORE_START, parseTitle } from '../project/projectFields.ts';

export interface NewValues extends Record<string, string> {
  title: string; key: string; type: string; startDate: string; finishDate: string; groupId: string; goalIds: string; summary: string;
  /** `yes` once the key was typed: it then no longer follows the title. Not a field of the form. */
  keyTyped: string;
}
export type NewField = 'title' | 'key' | 'type' | 'startDate' | 'finishDate' | 'groupId' | 'goalIds' | 'summary';
export type NewBody = Pick<components['schemas']['ProjectsCreateRequest'], 'title' | 'key' | 'type' | 'startDate' | 'finishDate' | 'groupId' | 'goalIds' | 'summary'>;
type Dates = Pick<DateContext, 'today' | 'fiscalYearStartMonth'>;

export const NEW_VALUES: NewValues = { title: '', key: '', type: 'work', startDate: '', finishDate: '', groupId: '', goalIds: '', summary: '', keyTyped: '' };
export const TITLE_MAX = 200;
export const SUMMARY_MAX = 500;
export const KEY_MAX = 64;
const KEY_SHAPE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const KEY_ERROR = 'The key has 3 to 64 lower-case letters, digits and single dashes, such as omega-test.';

/** "Omega Test (2027)" to `omega-test-2027`. */
export function keyFromTitle(title: string): string {
  const words = title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-/, '');
  return words.slice(0, KEY_MAX).replace(/-$/, '');
}

/** The key follows the title until it is typed; emptied, it follows again. */
export function settleNew(next: NewValues, changed: string): NewValues {
  if (changed === 'key') return { ...next, keyTyped: next.key.trim() === '' ? '' : 'yes' };
  if (changed === 'title' && next.keyTyped === '') return { ...next, key: keyFromTitle(next.title) };
  return next;
}

export const readNewDate = (field: 'startDate' | 'finishDate', values: NewValues, dates: Dates): FieldParse<string | null> => parseDateField(values[field], { ...dates, reference: null }, values.type !== 'event');

export function validateNew(values: NewValues, dates: Dates): Partial<Record<NewField, string>> {
  const errors: Partial<Record<NewField, string>> = {};
  const title = parseTitle(values.title);
  if (!title.ok) errors.title = title.error;
  else if ([...title.value].length > TITLE_MAX) errors.title = `The title can be at most ${TITLE_MAX} characters.`;
  const key = values.key.trim();
  if (!KEY_SHAPE.test(key) || key.length < 3 || key.length > KEY_MAX) errors.key = KEY_ERROR;
  const start = readNewDate('startDate', values, dates);
  if (!start.ok) errors.startDate = start.error;
  if (values.type === 'event') {
    const finish = readNewDate('finishDate', values, dates);
    if (!finish.ok) errors.finishDate = finish.error;
    else if (start.ok && start.value !== null && finish.value !== null && finish.value < start.value) errors.finishDate = END_BEFORE_START;
  }
  if ([...values.summary.trim()].length > SUMMARY_MAX) errors.summary = `The summary can be at most ${SUMMARY_MAX} characters.`;
  else if (/[\r\n]/.test(values.summary.trim())) errors.summary = 'The summary is one line.';
  return errors;
}

/** The body of the create: only what was entered (the server's defaults fill the rest: Proposed, On track). */
export function newBody(values: NewValues, dates: Dates): NewBody {
  const day = (field: 'startDate' | 'finishDate'): string | null => { const read = readNewDate(field, values, dates); return read.ok ? read.value : null; };
  const start = day('startDate');
  const finish = values.type === 'event' ? day('finishDate') : null;
  const summary = values.summary.trim();
  const goalIds = values.goalIds.split(',').filter((id) => id !== '');
  return {
    title: values.title.normalize('NFC').trim(), key: values.key.trim(), type: values.type === 'event' ? 'event' : 'work',
    ...(start !== null ? { startDate: start } : {}), ...(finish !== null ? { finishDate: finish } : {}),
    ...(values.groupId !== '' ? { groupId: values.groupId } : {}), ...(goalIds.length > 0 ? { goalIds } : {}), ...(summary !== '' ? { summary } : {}),
  };
}

/** The dry run. The summary is left out: it changes nothing in the plan, so typing it asks nothing. */
export function newPreview(values: NewValues, dates: Dates): PreviewOp[] | null {
  if (Object.keys(validateNew({ ...values, summary: '' }, dates)).length > 0) return null;
  const { summary, ...data } = newBody(values, dates);
  void summary;
  return [{ op: 'create', entity: 'projects', tempId: 'new', data }];
}

const FIELDS: readonly NewField[] = ['title', 'key', 'type', 'startDate', 'finishDate', 'groupId', 'goalIds', 'summary'];
const FIELD_OF_CODE: Record<string, NewField> = { 'project.key_duplicate': 'key', value_unavailable: 'key', 'project.key_invalid': 'key', 'project.plan_name_duplicate': 'title', 'project.title_required': 'title' };
/** The server's words for a key say what is wrong; two of them need the way out as well. */
const wordsOf = (code: string, message: string): string => (code === 'project.key_duplicate' || code === 'value_unavailable' ? 'This key is already used by another project, or was. Choose another key.' : serverText(message));

function pin(items: readonly { code: string; message: string; path: string }[]): EntryFailure<NewField> {
  const fields: Partial<Record<NewField, string>> = {};
  const lines: string[] = [];
  for (const item of items) {
    const path = item.path.replace(/^\/operations\/\d+\/data(?=\/)/, '');
    const field = FIELD_OF_CODE[item.code] ?? FIELDS.find((name) => path === `/${name}` || path.startsWith(`/${name}/`));
    const text = wordsOf(item.code, item.message);
    if (field !== undefined && fields[field] === undefined) fields[field] = text;
    else if (!lines.includes(text)) lines.push(text);
  }
  return { message: lines.join(' '), fields, conflict: false, current: null };
}

/** The refusals the dry run found, beside their fields before the save. Null when the server would accept it. */
export const previewRefusal = (preview: Pick<PreviewData, 'valid' | 'errors'>): EntryFailure<NewField> | null => (preview.valid || preview.errors.length === 0 ? null : pin(preview.errors));

export function newFailure(error: unknown): EntryFailure<NewField> {
  // a key taken since the dry run answers 409 `duplicate`, not a version conflict: it belongs to the Key field
  if (error instanceof ApiError && (error.status === 409 || error.status === 422) && (error.errors ?? []).length > 0) return pin(error.errors ?? []);
  return entryFailure<NewField>(error, { noun: 'project', action: 'save', fieldOfCode: FIELD_OF_CODE, fields: FIELDS });
}

/**
 * The line before the save. A new work project has no Scope and no people, so it has no End date yet: the engine's stand-in finish is never
 * shown as one. An End date of another project that would move is named.
 */
export function newLines(preview: Pick<PreviewData, 'idMap' | 'warnings'> & { impact: { finishChanges: readonly { projectId: string; projectKey: string; before: string | null; after: string | null; hadSchedule?: boolean; hasSchedule?: boolean }[] } | null }, body: NewBody): string[] {
  const own = Object.values(preview.idMap);
  const text = (date: string | null): string => (date === null ? 'none' : formatDate(date));
  const others = (preview.impact?.finishChanges ?? []).filter((change) => !own.includes(change.projectId) && change.projectKey !== body.key).map((change) => endDateSentence(change, change.projectKey)).filter((said) => said !== null); // OWN-D169
  return [
    'It is added to the plan as Proposed.',
    body.type === 'event' ? `Its End date is ${text(body.finishDate ?? null)}, as entered.` : 'It has no End date yet: that is worked out once it has a start date, a Scope and people.',
    ...(others.length === 0 ? ['No other End date moves.'] : others.map((said) => `${said}.`)),
  ];
}
