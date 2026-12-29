// OWN-D26 (2026-12-16): the add / edit / delete form of a wait. Pure logic only (no React, no I/O) so a unit test can drive it:
// who may see the controls, the validation that mirrors the schema (`packages/schema/src/waits.ts`, primitives.ts), the live End date
// (the engine's `waitSpan`, the one copy of the arithmetic), the request body of a write and the plain-words text of a refusal.
import { holidayName, waitSpan } from '@pp/engine/internal';
import { ApiError } from '../../api/errors.ts';
import { entryFailure, outcomeUnknown } from '../../components/entry/failure.ts';
import { dateFieldText, parseDateField } from '../../components/entry/fieldParse.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import type { DateContext } from '../../components/entry/dateInput.ts';
import { secretWords } from '../../components/entry/secretText.ts';
import { formatDate, serverText } from '../../dates.ts';
import type { Wait } from './project.ts';

/** Mirrors `WAIT_MAX_DAYS` and `TEXT_LIMITS` of the schema; `waitForm.test.ts` asserts they are equal. */
export const MAX_DAYS = 1305;
export const NAME_MAX = 120;
export const DESCRIPTION_MAX = 20_000;
export const LAST_DATE = '2099-12-31';

/**
 * Whether the page shows the Add / Edit / Delete controls. The waits operations need the planner role (registry `minRole: 'planner'`,
 * scope `plan:write`), so the owner and a planner see them; every other role, and no session, sees the page as it was. This only decides
 * what is drawn: the server stays the authority and answers 403 to a caller who may not write (a stale role cannot write anything).
 */
export function canWriteWaits(session: { authenticated?: boolean; user?: { role?: string | null } | null } | null | undefined): boolean {
  if (!session || session.authenticated !== true) return false;
  const role = session.user?.role;
  return role === 'owner' || role === 'planner';
}

export interface WaitFormValues { name: string; startDate: string; days: string; description: string }
export type WaitField = 'name' | 'startDate' | 'days' | 'description';
export type WaitFieldErrors = Partial<Record<WaitField, string>>;

export const EMPTY_VALUES: WaitFormValues = { name: '', startDate: '', days: '', description: '' };

export const valuesOf = (wait: Pick<Wait, 'name' | 'startDate' | 'days' | 'description'>): WaitFormValues => ({
  name: wait.name, startDate: dateFieldText(wait.startDate), days: String(wait.days), description: wait.description ?? '',
});

/**
 * OWN-D92: the start as typed, read with the UI-035 grammar of every other date field (`dates.reference`: the stored start of an edit). No earlier
 * day is offered for a weekend or a holiday: the form itself says on which day the wait then begins.
 */
export function readStart(text: string, dates: DateContext): FieldParse<string> {
  const read = parseDateField(text, dates, false);
  if (!read.ok) return read;
  return read.value === null ? { ok: false, error: 'Required' } : { ok: true, value: read.value, ...(read.note ? { note: read.note } : {}) };
}
const startOf = (values: WaitFormValues, dates: DateContext): string => { const read = readStart(values.startDate, dates); return read.ok ? read.value : ''; };

const codePoints = (value: string): number => [...value].length;

/** A real calendar day from 2000-01-01 to 2099-12-31 (`isRealPlanDate` of the schema, by arithmetic). */
export function isRealDate(value: string): boolean {
  const match = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 2000 || year > 2099) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const length = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day <= length;
}

/** The working days as a number, or null unless the text is a whole number from 1 to 1305 (a fraction is refused, never rounded). */
export function parseDays(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const days = Number(trimmed);
  return days >= 1 && days <= MAX_DAYS ? days : null;
}

/** The calculated span of the start (`YYYY-MM-DD`) and the entered days, or null while either is not valid. Same function the server uses. */
export function endPreview(startDate: string, daysText: string): { firstDay: string; endDate: string } | null {
  const days = parseDays(daysText);
  if (days === null || !isRealDate(startDate)) return null;
  const span = waitSpan(startDate, days);
  return span === null ? null : { firstDay: span.firstDay, endDate: span.endDate };
}

/** Why the wait begins later than its start date, in the words of the End date line: "the start falls on a weekend", or a holiday (OWN-D99). */
export function startFallsOn(startDate: string): string {
  const holiday = holidayName(startDate);
  return holiday === null ? 'the start falls on a weekend' : `the start is a holiday, ${holiday}`;
}

/** Client-side validation, the schema's rules; an empty object means the form may be sent. */
export function validateWait(values: WaitFormValues, dates: DateContext): WaitFieldErrors {
  const errors: WaitFieldErrors = {};
  const name = values.name.normalize('NFC').trim();
  if (name === '') errors.name = 'Enter a name.';
  else if (codePoints(name) > NAME_MAX) errors.name = `The name can be at most ${NAME_MAX} characters.`;
  const start = readStart(values.startDate, dates);
  if (!start.ok) errors.startDate = values.startDate.trim() === '' ? 'Enter a start date.' : start.error;
  if (values.days.trim() === '') errors.days = 'Enter the working days.';
  else if (parseDays(values.days) === null) errors.days = `Working days must be a whole number from 1 to ${MAX_DAYS}.`;
  if (codePoints(values.description) > DESCRIPTION_MAX) errors.description = `The description can be at most ${DESCRIPTION_MAX} characters.`;
  if (start.ok && !errors.days) {
    const span = endPreview(start.value, values.days);
    if (span !== null && span.endDate > LAST_DATE) errors.days = `The wait would end after ${formatDate(LAST_DATE)}. Use fewer working days or an earlier start.`;
  }
  return errors;
}

export interface WaitBody { name: string; startDate: string; days: number; description: string | null }

/** The wire values of a valid form: name trimmed, an empty description sent as null (it clears the field on an edit). */
export function bodyOf(values: WaitFormValues, dates: DateContext): WaitBody {
  const description = values.description.trimEnd();
  return { name: values.name.normalize('NFC').trim(), startDate: startOf(values, dates), days: parseDays(values.days) ?? 0, description: description === '' ? null : description };
}

/** Only the fields that differ from the stored wait (an edit sends no more than it changes); empty when nothing changed. */
export function changedFields(wait: Pick<Wait, 'name' | 'startDate' | 'days' | 'description'>, values: WaitFormValues, dates: DateContext): Partial<WaitBody> {
  const next = bodyOf(values, dates);
  const patch: Partial<WaitBody> = {};
  if (next.name !== wait.name) patch.name = next.name;
  if (next.startDate !== wait.startDate) patch.startDate = next.startDate;
  if (next.days !== wait.days) patch.days = next.days;
  if (next.description !== (wait.description ?? null)) patch.description = next.description;
  return patch;
}

/** `conflict`: the page holds an old version of the wait (409, 412). */
export interface WriteFailure { message: string; fields: WaitFieldErrors; conflict?: boolean }

/** The fields a wait keeps as typed text. */
const WAIT_TEXTS = ['name', 'description'] as const;

const FIELD_OF_CODE: Record<string, WaitField> = {
  'wait.name_required': 'name',
  'wait.days_invalid': 'days',
  'wait.date_invalid': 'startDate',
  'wait.end_out_of_range': 'days',
  'value.invalid_date': 'startDate',
  'value.too_long': 'name',
};

/** The refusal of a write in plain words; a 422 that names a code of a field is also pinned to that field. `action` is "save" or "delete". */
export function failureOf(error: unknown, action: 'save' | 'delete'): WriteFailure {
  const none: WaitFieldErrors = {};
  if (!(error instanceof ApiError)) return { message: `The wait could not be ${action === 'save' ? 'saved' : 'deleted'}. Try again.`, fields: none };
  if (outcomeUnknown(error)) return { message: entryFailure(error, { noun: 'wait', action }).message, fields: none }; // OWN-D171: it may have been saved
  switch (error.status) {
    case 401:
      return { message: 'Your session ended. Sign in again, then try again.', fields: none };
    case 403:
      return { message: 'You do not have permission to change waits.', fields: none };
    case 404:
      return { message: 'This wait or its project no longer exists. Close this and reload the page.', fields: none };
    case 409:
    case 412:
      return { message: `This wait was changed by someone else after you opened it. ${action === 'save' ? 'Save again to keep your values, or Cancel to see theirs.' : 'Delete again to delete it as it is now, or Cancel.'}`, fields: none, conflict: true };
    case 428:
      return { message: 'The page does not hold the latest version of this wait. Close this and reload the page.', fields: none };
    case 429:
      return { message: `Too many requests. Nothing was ${action === 'save' ? 'saved; your input is kept' : 'deleted'}. Wait a moment, then try again.`, fields: none };
    case 422: {
      const fields: WaitFieldErrors = {};
      const lines: string[] = [];
      for (const item of error.errors ?? []) {
        if (item.code === 'wait.on_event_project') { lines.push('An event has no waits.'); continue; }
        const secret = secretWords(item.code); // OWN-D126 (UI-908): said at the field the path names, in the words of the mark in the browser
        const field = secret === null ? FIELD_OF_CODE[item.code] : WAIT_TEXTS.find((name) => item.path.endsWith(`/${name}`));
        const text = secret ?? (item.code === 'wait.end_out_of_range' ? `The wait would end after ${formatDate(LAST_DATE)}.` : serverText(item.message));
        if (field && fields[field] === undefined) fields[field] = text;
        else lines.push(text);
      }
      if (lines.length === 0 && Object.keys(fields).length === 0) lines.push(serverText(error.detail) || 'The server did not accept these values.');
      return { message: lines.length > 0 ? lines.join(' ') : 'The server did not accept these values. Check the fields marked below.', fields };
    }
    default:
      return { message: `The server could not ${action} the wait. Try again.`, fields: none };
  }
}

/**
 * UC-38: whether a refused write means the page holds an old version of the plan (the wait was changed or deleted elsewhere, or the page sent
 * no usable version), so the page must be read again. A validation refusal (422), a lost connection, a sign-in or a permission refusal say
 * nothing about the data on screen.
 */
export function rereadAfterRefusal(error: unknown): boolean {
  return error instanceof ApiError && [404, 409, 412, 428].includes(error.status);
}
