// OWN-D26: the pure logic of the Waits form. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { WAIT_MAX_DAYS, TEXT_LIMITS, waitCreateShape, waitFields } from '@pp/schema';
import { waitSpan } from '@pp/engine/internal';
import { ApiError } from '../../api/errors.ts';
import { ifMatch } from '../../components/entry/failure.ts';
import { DESCRIPTION_MAX, EMPTY_VALUES, MAX_DAYS, NAME_MAX, bodyOf, canWriteWaits, changedFields, endPreview, failureOf, isRealDate, parseDays, readStart, startFallsOn, rereadAfterRefusal, validateWait, valuesOf } from './waitForm.ts';
import { reopenAfterNativeClose } from '../../components/Dialog.tsx';
import type { WaitFormValues } from './waitForm.ts';

const good: WaitFormValues = { name: 'Vendor approval', startDate: '3/1/27', days: '10', description: '' };
const dates = { today: '2026-12-04', fiscalYearStartMonth: 10, reference: null };
const problem = (status: number, errors: { code: string; message: string; path?: string }[] = [], detail = '') =>
  new ApiError(status, { code: 'x', title: 'T', detail, errors: errors.map((e) => ({ path: '/x', ...e, source: 'body' as const })) }, null, null);

describe('who sees the wait controls', () => {
  it('shows them to the owner and a planner who are signed in', () => {
    expect(canWriteWaits({ authenticated: true, user: { role: 'owner' } })).toBe(true);
    expect(canWriteWaits({ authenticated: true, user: { role: 'planner' } })).toBe(true);
  });
  it('hides them from every other role, an anonymous session and no session', () => {
    for (const role of ['contributor', 'viewer', '', 'admin', null, undefined]) expect(canWriteWaits({ authenticated: true, user: { role } })).toBe(false);
    expect(canWriteWaits({ authenticated: false, user: { role: 'owner' } })).toBe(false);
    expect(canWriteWaits({ authenticated: true })).toBe(false);
    expect(canWriteWaits(undefined)).toBe(false);
    expect(canWriteWaits(null)).toBe(false);
  });
});

describe('the limits equal the schema', () => {
  it('uses the same days limit and text limits', () => {
    expect(MAX_DAYS).toBe(WAIT_MAX_DAYS);
    expect(NAME_MAX).toBe(TEXT_LIMITS.Name);
    expect(DESCRIPTION_MAX).toBe(TEXT_LIMITS.Md);
  });
  it('accepts and refuses the same days as the schema', () => {
    for (const days of ['0', '1', '5', '1305', '1306', '-1', '1.5', '1e2', ' 7 ', '', 'abc', '007', '99999']) {
      const client = parseDays(days) !== null;
      const server = waitFields.days.safeParse(days.trim() !== '' && /^\s*\d+\s*$/.test(days) ? Number(days) : Number.NaN).success;
      expect(client, days).toBe(server);
    }
  });
  it('accepts and refuses the same start dates as the schema', () => {
    for (const date of ['2027-03-01', '2000-01-01', '2099-12-31', '1999-12-31', '2100-01-01', '2027-02-29', '2028-02-29', '2027-13-01', '2027-00-10', '2027-1-1', '', 'tomorrow']) {
      const server = waitCreateShape.safeParse({ projectId: 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF', name: 'n', startDate: date, days: 1 }).success;
      expect(isRealDate(date), date).toBe(server);
    }
  });
});

describe('validateWait', () => {
  it('accepts a good form', () => {
    expect(validateWait(good, dates)).toEqual({});
  });
  it('asks for every required field when the form is empty', () => {
    expect(Object.keys(validateWait(EMPTY_VALUES, dates)).sort()).toEqual(['days', 'name', 'startDate']);
  });
  it('refuses a blank name, a name over the limit and counts characters, not bytes', () => {
    expect(validateWait({ ...good, name: '   ' }, dates).name).toBeDefined();
    expect(validateWait({ ...good, name: 'x'.repeat(NAME_MAX + 1) }, dates).name).toBeDefined();
    expect(validateWait({ ...good, name: 'x'.repeat(NAME_MAX) }, dates).name).toBeUndefined();
    expect(validateWait({ ...good, name: '😀'.repeat(NAME_MAX) }, dates).name).toBeUndefined();
  });
  it('refuses days of 0, a fraction, a negative, over 1305 and text', () => {
    for (const days of ['0', '1.5', '-2', '1306', 'ten']) expect(validateWait({ ...good, days }, dates).days, days).toBeDefined();
    for (const days of ['1', '1305']) expect(validateWait({ ...good, startDate: '2027-03-01', days }, dates).days, days).toBeUndefined();
  });
  it('refuses a date that is not real and one outside 2000 to 2099', () => {
    for (const startDate of ['2027-02-30', '1999-12-31', '2100-01-01']) expect(validateWait({ ...good, startDate }, dates).startDate, startDate).toBeDefined();
  });
  it('refuses a wait that would end after 12/31/99 (2099-12-31, OWN-D28)', () => {
    expect(validateWait({ ...good, startDate: '2099-12-01', days: '100' }, dates).days).toContain('12/31/99');
    expect(validateWait({ ...good, startDate: '2099-12-01', days: '10' }, dates).days).toBeUndefined();
  });
  it('refuses a description over the limit', () => {
    expect(validateWait({ ...good, description: 'x'.repeat(DESCRIPTION_MAX + 1) }, dates).description).toBeDefined();
  });
});

describe('endPreview', () => {
  it('is the engine calculation: 5 working days from Monday Dec 14 end on Friday Dec 18', () => {
    expect(endPreview('2026-12-14', '5')).toEqual({ firstDay: '2026-12-14', endDate: '2026-12-18' });
    expect(endPreview('2026-12-14', '5')?.endDate).toBe(waitSpan('2026-12-14', 5)?.endDate);
  });
  it('skips a weekend start to the next working day and across a weekend', () => {
    expect(endPreview('2026-12-12', '1')).toEqual({ firstDay: '2026-12-14', endDate: '2026-12-14' });
    expect(endPreview('2026-12-17', '3')).toEqual({ firstDay: '2026-12-17', endDate: '2026-12-21' });
  });
  it('OWN-D99 [unit] skips a holiday as it skips a weekend, and the form says which of the two the start falls on', () => {
    expect(endPreview('2026-12-25', '1')).toEqual({ firstDay: '2026-12-28', endDate: '2026-12-28' });
    expect(endPreview('2026-12-21', '5')).toEqual({ firstDay: '2026-12-21', endDate: '2026-12-28' });
    expect(startFallsOn('2026-12-25')).toBe('the start is a holiday, Christmas Day');
    expect(startFallsOn('2026-12-12')).toBe('the start falls on a weekend');
  });
  it('is null until the start and the days are valid', () => {
    expect(endPreview('', '5')).toBeNull();
    expect(endPreview('2026-12-14', '')).toBeNull();
    expect(endPreview('2026-12-14', '0')).toBeNull();
    expect(endPreview('2026-12-14', '1.5')).toBeNull();
    expect(endPreview('2026-02-30', '3')).toBeNull();
  });
});

describe('what is sent', () => {
  it('trims the name, sends the days as a number and an empty description as null', () => {
    expect(bodyOf({ name: '  Vendor approval ', startDate: '2027-03-01', days: ' 10 ', description: '  \n' }, dates)).toEqual({ name: 'Vendor approval', startDate: '2027-03-01', days: 10, description: null });
    expect(bodyOf({ ...good, description: 'Line one\nLine two  ' }, dates).description).toBe('Line one\nLine two');
  });
  it('sends only the fields an edit changed, and nothing when none did', () => {
    const wait = { name: 'Vendor approval', startDate: '2027-03-01', days: 10, description: null };
    expect(changedFields(wait, valuesOf(wait), stored)).toEqual({});
    expect(changedFields(wait, { ...valuesOf(wait), days: '15' }, stored)).toEqual({ days: 15 });
    expect(changedFields(wait, { ...valuesOf(wait), description: 'Waiting on legal' }, stored)).toEqual({ description: 'Waiting on legal' });
    expect(changedFields({ ...wait, description: 'Old' }, { ...valuesOf(wait), description: '' }, stored)).toEqual({ description: null });
  });
  const stored = { ...dates, reference: '2027-03-01' };
  it('OWN-D92 [unit] the form opens with the start as M/D/YY; the same day in any form sends nothing; a changed start is sent as YYYY-MM-DD', () => {
    const wait = { name: 'Vendor approval', startDate: '2027-03-01', days: 10, description: null };
    expect(valuesOf(wait).startDate).toBe('3/1/27');
    for (const same of ['3/1/27', '3/1/2027', '2027-03-01', ' 3/1/27 ']) expect(changedFields(wait, { ...valuesOf(wait), startDate: same }, stored), same).toEqual({});
    expect(changedFields(wait, { ...valuesOf(wait), startDate: '3/8/27' }, stored)).toEqual({ startDate: '2027-03-08' });
    expect(changedFields(wait, { ...valuesOf(wait), startDate: '2/22' }, stored)).toEqual({ startDate: '2027-02-22' }); // nearest the stored date (OWN-D67)
    expect(changedFields(wait, { ...valuesOf(wait), startDate: '+1w' }, stored)).toEqual({ startDate: '2027-03-08' });
    expect(bodyOf({ ...good, startDate: '3/1/2027' }, dates).startDate).toBe('2027-03-01');
  });
  it('OWN-D92 [unit] the start is read back with its weekday; a weekend offers no Friday (the form says when the wait begins)', () => {
    expect(readStart('12/12/26', dates)).toEqual({ ok: true, value: '2026-12-12', note: 'Sat 12/12/26' });
    expect(validateWait({ ...good, startDate: 'soon' }, dates)).toEqual({ startDate: 'Not a date — try +2w, mon, eom or 2/17/27' });
    expect(validateWait({ ...good, startDate: ' ' }, dates)).toEqual({ startDate: 'Enter a start date.' });
  });
  it('sends the version as a quoted integer for If-Match', () => {
    expect(ifMatch({ version: 3 })).toBe('"3"');
  });
});

describe('failureOf: server answers in plain words', () => {
  it('says so when the server cannot be reached and keeps the input', () => {
    expect(failureOf(problem(0), 'save').message).toMatch(/can't reach the server/i);
  });
  it('explains 403, 404, 409, 412 and 429', () => {
    expect(failureOf(problem(403), 'save').message).toMatch(/permission/);
    expect(failureOf(problem(404), 'delete').message).toMatch(/no longer exists/);
    expect(failureOf(problem(409), 'save').message).toMatch(/changed by someone else/);
    expect(failureOf(problem(412), 'save').message).toMatch(/changed by someone else/);
    expect(failureOf(problem(429), 'save').message).toMatch(/too many requests/i);
  });
  it('pins a 422 to its field and keeps the rest as one line', () => {
    const out = failureOf(problem(422, [{ code: 'wait.days_invalid', message: 'Wait days must be a whole number from 1 to 1305' }, { code: 'wait.end_out_of_range', message: 'x' }, { code: 'wait.on_event_project', message: 'y' }]), 'save');
    expect(out.fields.days).toBe('Wait days must be a whole number from 1 to 1305');
    expect(out.message).toBe('The wait would end after 12/31/99. An event has no waits.');
  });
  it('OWN-D126 [unit] text the server refuses as sensitive is said at the field its path names, in the words of the mark in the browser', () => {
    const out = failureOf(problem(422, [{ code: 'ssn_shaped', message: 'x', path: '/operations/0/data/description' }]), 'save');
    expect(out.fields).toEqual({ description: 'This text looks like a number shaped like a Social Security number. Remove it and save again.' });
  });
  it('falls back to the problem detail, then to a generic line', () => {
    expect(failureOf(problem(422, [], 'Detail text.'), 'save').message).toBe('Detail text.');
    expect(failureOf(problem(500), 'delete').message).toBe('The server could not delete the wait. Try again.');
    expect(failureOf(new Error('x'), 'save').message).toMatch(/could not be saved/);
  });
});

describe('UC-38 a refused write re-reads the page', () => {
  it('UC-38-AC-01 [unit] a refusal that says the page is behind (409, 412, 428, 404) asks for a re-read; a validation, sign-in, permission or network refusal does not', () => {
    for (const status of [409, 412, 428, 404]) expect(rereadAfterRefusal(problem(status)), String(status)).toBe(true);
    for (const status of [0, 401, 403, 422, 429, 500]) expect(rereadAfterRefusal(problem(status)), String(status)).toBe(false);
    expect(rereadAfterRefusal(new Error('x'))).toBe(false);
  });
  it('UC-38-AC-01 [unit] after the re-read the wait is opened with its new version, so the second save carries the right If-Match', () => {
    const stale = { id: 'w1', version: 3 };
    const fresh = { id: 'w1', version: 4 }; // the agent's change, read again after the 409
    expect(ifMatch(stale)).toBe('"3"');
    expect(ifMatch(fresh)).toBe('"4"');
    expect(failureOf(problem(409), 'save')).toMatchObject({ conflict: true, message: expect.stringContaining('Save again to keep your values') });
    expect(failureOf(problem(412), 'delete')).toMatchObject({ conflict: true, message: expect.stringContaining('Delete again') });
  });
  it('UC-38-AC-01 [unit] Esc only asks: a dialog its owner keeps open (a save is pending) is shown again if the browser closed it', () => {
    expect(reopenAfterNativeClose(true, false)).toBe(true); // still wanted, no longer showing
    expect(reopenAfterNativeClose(false, false)).toBe(false); // the owner closed it
    expect(reopenAfterNativeClose(true, true)).toBe(false);
  });
});
