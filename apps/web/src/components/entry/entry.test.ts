// R2-PAGE step 1: the pure logic of the entry foundation (date grammar, number entries, the edit host's state, the refusal words, the preview
// line, the editor's HTML conversion). Synthetic values only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addDays } from '@pp/engine';
import { CALENDAR_FIRST, CALENDAR_LAST, WEEKDAY_HEADS, calendarDate, calendarMove, dayName, monthTitle, monthWeeks, nextWorkingDay, stepMonth } from './calendar.ts';
import { createDirtyRegistry, valuesChanged, withSameDays } from './dirty.ts';
import { UNSAVED_KEEP, UNSAVED_LEAVE, UNSAVED_TEXT, UNSAVED_TITLE } from './UnsavedGuard.tsx';
import { ApiError } from '../../api/errors.ts';
import { parseMarkdown } from '../Markdown.tsx';
import { DATE_REQUIRED, NOT_A_DATE, nonWorkingOf, parseDateInput } from './dateInput.ts';
import { VIEW, editReducer, keyAction } from './editState.ts';
import type { EditEvent, EditState } from './editState.ts';
import { CONFLICT_MESSAGE, entryFailure, failureLine, ifMatch, staleAfterRefusal, warningText } from './failure.ts';
import { dateFieldText, isFixKey, parseDateField, warningSpoken } from './fieldParse.ts';
import { htmlToMarkdown } from './htmlToMarkdown.ts';
import { pasteInto } from './MarkdownEditor.tsx';
import { ALLOCATION_INVALID, ALLOCATION_TOO_HIGH, ALLOCATION_ZERO_HINT, numberText, parseDaysInput, parsePercentInput } from './numberInput.ts';
import { NO_END_MOVE, endDateSentence, previewSentences, previewText } from './preview.ts';

const TODAY = '2026-12-04'; // a Friday
const ctx = { today: TODAY, fiscalYearStartMonth: 10 };
const date = (text: string, extra: object = {}) => { const parsed = parseDateInput(text, { ...ctx, ...extra }); return parsed.ok ? parsed.date : parsed.error; };

describe('the date entry grammar (UI-035)', () => {
  it('P06-AC-30 [unit] fiscal tokens: eoq is 2026-12-31, soq 2027-01-01 and eofy 2027-09-30 for today 2026-12-04', () => {
    expect(date('eoq')).toBe('2026-12-31');
    expect(date('soq')).toBe('2027-01-01');
    expect(date('eofy')).toBe('2027-09-30');
  });
  it('fiscal tokens follow the fiscal year start month and the reference date', () => {
    expect(parseDateInput('eoq', { today: TODAY, fiscalYearStartMonth: 1 })).toEqual({ ok: true, date: '2026-12-31' });
    expect(parseDateInput('eofy', { today: TODAY, fiscalYearStartMonth: 1 })).toEqual({ ok: true, date: '2026-12-31' });
    expect(parseDateInput('eofy', { today: TODAY, fiscalYearStartMonth: 7 })).toEqual({ ok: true, date: '2027-06-30' });
    expect(date('eoq', { reference: '2027-02-10' })).toBe('2027-03-31');
    expect(date('soq', { reference: '2027-02-10' })).toBe('2027-04-01');
  });
  it('reads ISO dates and US order; a year left out is the next occurrence on or after the reference', () => {
    expect(date('2027-02-17')).toBe('2027-02-17');
    expect(date('20270217')).toBe('2027-02-17');
    expect(date('2/17')).toBe('2027-02-17');
    expect(date('2/17/27')).toBe('2027-02-17');
    expect(date('2/17/2027')).toBe('2027-02-17');
    expect(date('2/3')).toBe('2027-02-03'); // Feb 3, never 2 March
    expect(date('12/4')).toBe('2026-12-04'); // on the reference counts
    // OWN-D67: over a stored date, the nearest occurrence (ten days earlier, not next year); a new year is crossed either way
    expect(date('12/8', { reference: '2026-12-18' })).toBe('2026-12-08');
    expect(date('dec 28', { reference: '2026-12-18' })).toBe('2026-12-28');
    expect(date('1/5', { reference: '2026-12-18' })).toBe('2027-01-05');
    expect(date('12/20', { reference: '2027-01-05' })).toBe('2026-12-20');
    expect(date('2/29', { reference: '2027-03-01' })).toBe('2028-02-29'); // the only leap day within a year
    expect(date('feb 17')).toBe('2027-02-17');
    expect(date('17 feb')).toBe('2027-02-17');
    expect(date('Feb 17 2027')).toBe('2027-02-17');
    expect(date('february 17, 2028')).toBe('2028-02-17');
  });
  it('reads the relative entries of the table', () => {
    expect(date('today')).toBe('2026-12-04');
    expect(date('tmrw')).toBe('2026-12-05');
    expect(date('tomorrow')).toBe('2026-12-05');
    expect(date('yesterday')).toBe('2026-12-03');
    expect(date('+3d')).toBe('2026-12-07');
    expect(date('-3d')).toBe('2026-12-01');
    expect(date('+3wd')).toBe('2026-12-09');
    expect(date('-2wd')).toBe('2026-12-02');
    expect(date('+2w')).toBe('2026-12-18');
    expect(date('-1w')).toBe('2026-11-27');
    expect(date('+1m')).toBe('2027-01-04');
    expect(date('+1q')).toBe('2027-03-04');
    expect(date('+1y')).toBe('2027-12-04');
    expect(date('+1m', { reference: '2027-01-31' })).toBe('2027-02-28'); // clamped to the month's end
    expect(date('mon')).toBe('2026-12-07');
    expect(date('fri')).toBe('2026-12-11'); // strictly after the reference
    expect(date('this fri')).toBe('2026-12-04');
    expect(date('next fri')).toBe('2026-12-11');
    expect(date('2tue jan')).toBe('2027-01-12');
    expect(date('second tue feb')).toBe('2027-02-09');
    expect(date('eom')).toBe('2026-12-31');
    expect(date('eoy')).toBe('2026-12-31');
    expect(date('som')).toBe('2027-01-01');
    expect(date('w+1 mon')).toBe('2026-12-07');
  });
  it('counts a relative entry from the field\'s current value, and today from the server\'s today', () => {
    expect(date('+2w', { reference: '2027-02-01' })).toBe('2027-02-15');
    expect(date('today', { reference: '2027-02-01' })).toBe('2026-12-04');
    expect(date('eom', { reference: '2027-02-10' })).toBe('2027-02-28');
  });
  it('refuses what it cannot read with the one message, and never guesses', () => {
    for (const text of ['soon', '2027-02-30', '13/1/27', '2/30', '90m', '+2', 'eo', '1999-12-31', '2100-01-01', '6tue jan', '2027-13-01']) expect(date(text), text).toBe(NOT_A_DATE);
    expect(NOT_A_DATE).toBe('Not a date — try +2w, mon, eom or 2/17/27');
  });
  it('OWN-D92 [unit] M/D/YY, M/D/YYYY and YYYY-MM-DD read as the same day, whatever the field holds; two digits are 20YY', () => {
    for (const extra of [{}, { reference: '2031-07-04' }, { past: true }, { reference: '2031-07-04', past: true }]) {
      for (const text of ['2/5/27', '02/05/27', '2/5/2027', '02/05/2027', '2027-02-05', '2027-2-5']) expect(date(text, extra), text).toBe('2027-02-05');
    }
    expect(date('1/1/00')).toBe('2000-01-01');
    expect(date('12/31/99')).toBe('2099-12-31');
  });
  it('OWN-D92 [unit] the text of a stored day is M/D/YY and reads back as that day, for every day the plan can hold', () => {
    expect(dateFieldText('2027-02-05')).toBe('2/5/27');
    for (const none of [null, undefined, '']) expect(dateFieldText(none)).toBe('');
    for (let day = CALENDAR_FIRST; day < CALENDAR_LAST; day = addDays(day, 1)) if (date(dateFieldText(day), { reference: '2026-12-18' }) !== day) throw new Error(`${day} does not read back`);
    expect(date(dateFieldText(CALENDAR_LAST))).toBe(CALENDAR_LAST);
  });
  it('OWN-D92 [unit] the text the month grid and the Friday fix write is M/D/YY', () => {
    expect(readFileSync(new URL('./DatePicker.tsx', import.meta.url), 'utf8')).toContain('onPick(dateFieldText(date))'); // the only call: seen in the browser in r2-page-extras
    expect(parseDateField('2027-02-28', ctx, false)).toMatchObject({ value: '2027-02-28', fix: { text: '2/26/27' } });
  });
  it('OWN-D92 [unit] the same day written another way is not an edit; another day, a cleared date and text that is not a date are', () => {
    const opened = { name: 'QA', date: '12/18/26' };
    const dayOf = (_field: string, values: typeof opened) => { const read = parseDateField(values.date, { ...ctx, reference: '2026-12-18' }, true); return read.ok ? read.value : undefined; };
    const changed = (values: typeof opened): boolean => valuesChanged(opened, withSameDays(opened, values, ['date'], dayOf));
    for (const text of ['12/18/26', '12/18/2026', '2026-12-18', '12/18']) expect(changed({ ...opened, date: text }), text).toBe(false);
    for (const text of ['12/8', '', 'soon', '+1w']) expect(changed({ ...opened, date: text }), text).toBe(true);
    expect(changed({ name: 'QA 2', date: '2026-12-18' })).toBe(true);
    expect(valuesChanged({ ...opened, date: '' }, withSameDays({ ...opened, date: '' }, { ...opened, date: 'soon' }, ['date'], dayOf))).toBe(true);
  });
  it('an empty entry clears a nullable field and is Required otherwise', () => {
    expect(parseDateInput('  ', ctx, { nullable: true })).toEqual({ ok: true, date: null });
    expect(parseDateInput('', ctx)).toEqual({ ok: false, error: DATE_REQUIRED });
  });
  it('P3 (OWN-D70) [unit] the weekend warning is put into words with the key that takes the fix; nothing is said without a warning; only Alt+ArrowDown is that key', () => {
    expect(warningSpoken(parseDateField('1/9/27', ctx, false))).toBe('Saturday. Press Alt or Option with Down Arrow for Fri 1/8/27.');
    expect(warningSpoken({ ok: true, value: 1, warn: 'High' })).toBe('High.');
    for (const reading of [null, parseDateField('1/8/27', ctx, false), parseDateField('soon', ctx, false), parseDateField('', ctx, true)]) expect(warningSpoken(reading)).toBe('');
    const key = { key: 'ArrowDown', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false };
    expect(isFixKey(key)).toBe(true);
    for (const other of [{ altKey: false }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { key: 'ArrowUp' }, { key: 'Enter' }]) expect(isFixKey({ ...key, ...other })).toBe(false);
  });
  it('P04/AC-15 [unit] a date on a weekend is accepted with a warning that names the day and offers the Friday before', () => {
    expect(nonWorkingOf('2027-02-28')).toEqual({ day: 'Sunday', before: '2027-02-26' });
    expect(nonWorkingOf('2027-02-27')).toEqual({ day: 'Saturday', before: '2027-02-26' });
    expect(nonWorkingOf('2026-12-31')).toBeNull();
    const field = parseDateField('eom', { today: TODAY, reference: '2027-02-10' }, false);
    expect(field).toEqual({ ok: true, value: '2027-02-28', note: 'Sun 2/28/27', warn: 'Sunday', fix: { label: '→ Fri 2/26/27', text: '2/26/27' } });
    expect(parseDateField('eom', ctx, false)).toEqual({ ok: true, value: '2026-12-31', note: 'Thu 12/31/26' }); // a weekday: no chip
    expect(parseDateField('', ctx, true)).toEqual({ ok: true, value: null });
  });
  it('OWN-D99 [unit] a date on a holiday is accepted with the warning a weekend date has: it names the holiday and offers the working day before', () => {
    expect(parseDateField('12/25/26', ctx, false)).toEqual({ ok: true, value: '2026-12-25', note: 'Fri 12/25/26', warn: 'Holiday (Christmas Day)', fix: { label: '→ Thu 12/24/26', text: '12/24/26' } });
    expect(warningSpoken(parseDateField('12/25/26', ctx, false))).toBe('Holiday (Christmas Day). Press Alt or Option with Down Arrow for Thu 12/24/26.');
    expect(nonWorkingOf('2027-01-18')).toEqual({ day: 'Holiday (Birthday of Martin Luther King, Jr.)', before: '2027-01-15' }); // a Monday: back over the weekend
    expect(nonWorkingOf('2026-11-28')).toEqual({ day: 'Saturday', before: '2026-11-25' }); // the Friday before is a holiday, and the Thursday too
    expect(nonWorkingOf('2026-07-04')).toEqual({ day: 'Saturday', before: '2026-07-02' }); // observed on the Friday
    expect(parseDateInput('+1wd', { today: '2026-12-24', reference: null })).toEqual({ ok: true, date: '2026-12-28' });
    expect(parseDateInput('-1wd', { today: '2026-12-28', reference: null })).toEqual({ ok: true, date: '2026-12-24' });
  });
});

describe('number entries (UI-038, UI-039, UI-040)', () => {
  const task = { label: 'Days', hoursPerDay: 7.5, max: 1000 };
  it('P04/AC-16 [unit] task days accept 2, 2d, 1.5 and 16h (16 ÷ 7.5 = 2.133 days sent); empty is unsized', () => {
    expect(parseDaysInput('2', task)).toEqual({ ok: true, value: 2 });
    expect(parseDaysInput('2d', task)).toEqual({ ok: true, value: 2 });
    expect(parseDaysInput(' 1.5 ', task)).toEqual({ ok: true, value: 1.5 });
    expect(parseDaysInput('16h', task)).toEqual({ ok: true, value: 2.133 });
    expect(parseDaysInput('0', task)).toEqual({ ok: true, value: 0 });
    expect(parseDaysInput('', task)).toEqual({ ok: true, value: null });
    expect(parseDaysInput('15', { ...task, units: 'hours' })).toEqual({ ok: true, value: 2 }); // the unit toggle: a bare number is hours
  });
  it('S04/2 [unit] 90m is refused with a message, as are a range, a negative number, a fourth decimal and more than the maximum', () => {
    for (const text of ['90m', '10-20', '-2', 'two', '2 days each']) {
      const parsed = parseDaysInput(text, task);
      expect(parsed.ok, text).toBe(false);
      if (!parsed.ok) expect(parsed.error).toContain('Days is a number of days');
    }
    expect(parseDaysInput('1.2345', task)).toEqual({ ok: false, error: 'Days can have at most 3 decimals.' });
    expect(parseDaysInput('1001', task)).toEqual({ ok: false, error: 'Days can be at most 1000 days.' });
    expect(parseDaysInput('0', { ...task, label: 'Scope', aboveZero: true })).toEqual({ ok: false, error: 'Scope must be above 0 days.' });
  });
  it('P04/AC-17 [unit] allocation: 20% stores 20, 0 stores 0 with the hint, empty is no allocation, 120 and a range are refused and never sent', () => {
    expect(parsePercentInput('20%')).toEqual({ ok: true, value: 20 });
    expect(parsePercentInput('20')).toEqual({ ok: true, value: 20 });
    expect(parsePercentInput('12.5')).toEqual({ ok: true, value: 12.5 });
    expect(parsePercentInput('100')).toEqual({ ok: true, value: 100 });
    expect(parsePercentInput('0')).toEqual({ ok: true, value: 0, hint: ALLOCATION_ZERO_HINT });
    expect(ALLOCATION_ZERO_HINT).toBe('An allocation of 0 counts nothing; clear it instead?');
    expect(parsePercentInput('  ')).toEqual({ ok: true, value: null });
    expect(parsePercentInput('120')).toEqual({ ok: false, error: ALLOCATION_TOO_HIGH });
    expect(parsePercentInput('10-20')).toEqual({ ok: false, error: ALLOCATION_INVALID });
    expect(parsePercentInput('-5')).toEqual({ ok: false, error: ALLOCATION_INVALID });
    expect(parsePercentInput('half')).toEqual({ ok: false, error: ALLOCATION_INVALID });
    expect(parsePercentInput('12.55').ok).toBe(false);
  });
  it('S04/4 [unit] 15% typed on the keyboard is 15', () => {
    expect(parsePercentInput('15%')).toEqual({ ok: true, value: 15 });
  });
  it('writes a stored number back as entry text', () => {
    expect(numberText(2.133)).toBe('2.133');
    expect(numberText(10)).toBe('10');
    expect(numberText(null)).toBe('');
  });
});

describe('the edit host (UI-030, UI-031)', () => {
  const run = (events: EditEvent[], from: EditState = VIEW): EditState => events.reduce(editReducer, from);
  it('view opens to edit with the stored text; typing keeps the text and clears the error', () => {
    expect(run([{ type: 'open', text: '10' }])).toEqual({ mode: 'edit', draft: '10', error: null });
    expect(run([{ type: 'open', text: '10' }, { type: 'invalid', error: 'No' }, { type: 'type', text: '12' }])).toEqual({ mode: 'edit', draft: '12', error: null });
  });
  it('Esc or Cancel restores the value: back to view, nothing kept', () => {
    expect(run([{ type: 'open', text: '10' }, { type: 'type', text: '90m' }, { type: 'cancel' }])).toEqual(VIEW);
  });
  it('an invalid entry stays in edit with its message and what was typed', () => {
    expect(run([{ type: 'open', text: '' }, { type: 'type', text: '90m' }, { type: 'invalid', error: 'Not days' }])).toEqual({ mode: 'edit', draft: '90m', error: 'Not days' });
  });
  it('P03/AC-23 [unit] a save shows the new value at once; a refusal rolls back to edit with the typed text and the error', () => {
    const saving = run([{ type: 'open', text: '10' }, { type: 'type', text: '12' }, { type: 'submit' }]);
    expect(saving).toEqual({ mode: 'saving', draft: '12' });
    expect(editReducer(saving, { type: 'saved' })).toEqual(VIEW);
    expect(editReducer(saving, { type: 'failed', error: "Can't reach the server." })).toEqual({ mode: 'edit', draft: '12', error: "Can't reach the server." });
  });
  it('S04/5 [unit] a version conflict leaves edit for the conflict message; Reload returns to the value', () => {
    const saving = run([{ type: 'open', text: '10' }, { type: 'type', text: '12' }, { type: 'submit' }]);
    const conflict = editReducer(saving, { type: 'conflict', message: `${CONFLICT_MESSAGE}.` });
    expect(conflict).toEqual({ mode: 'conflict', draft: '12', message: 'Someone changed this since you opened it.' });
    expect(editReducer(conflict, { type: 'reload' })).toEqual(VIEW);
  });
  it('while a save is in flight Esc, typing and a second save do nothing', () => {
    const saving: EditState = { mode: 'saving', draft: '12' };
    for (const event of [{ type: 'cancel' }, { type: 'type', text: 'x' }, { type: 'submit' }, { type: 'open', text: 'y' }] as EditEvent[]) expect(editReducer(saving, event)).toBe(saving);
  });
  it('Enter saves a one-line field, Ctrl or ⌘ + Enter a text area, Esc cancels both', () => {
    expect(keyAction({ key: 'Enter' }, false)).toBe('save');
    expect(keyAction({ key: 'Enter' }, true)).toBeNull();
    expect(keyAction({ key: 'Enter', metaKey: true }, true)).toBe('save');
    expect(keyAction({ key: 'Enter', ctrlKey: true }, true)).toBe('save');
    expect(keyAction({ key: 'Escape' }, true)).toBe('cancel');
    expect(keyAction({ key: 'Escape' }, false)).toBe('cancel');
    expect(keyAction({ key: 'Enter', isComposing: true }, false)).toBeNull();
    expect(keyAction({ key: 'a' }, false)).toBeNull();
  });
});

const problem = (status: number, code: string, errors: { code: string; message: string; path?: string }[] = [], extra: object = {}) =>
  new ApiError(status, { code, title: 'T', detail: 'Detail.', errors: errors.map((e) => ({ path: '/x', source: 'body' as const, ...e })), ...extra }, null, null);

describe('a refused write in plain words (UI-170..173)', () => {
  const words = { noun: 'project', action: 'save' as const, fieldOfCode: { 'project.date_invalid': 'startDate' }, fields: ['startDate', 'sizeDays', 'epic'] as const };
  it('P03/AC-23 [unit] 409, 403, a lost connection and 422 each say what happened; only a version conflict is a conflict', () => {
    const conflict = entryFailure(problem(409, 'version_conflict', [], { current: { title: 'Theirs', version: 4 } }), words);
    expect(conflict).toEqual({ message: 'Someone changed this since you opened it.', fields: {}, conflict: true, current: { title: 'Theirs', version: 4 } });
    expect(entryFailure(problem(412, 'precondition_failed'), words).conflict).toBe(true);
    expect(entryFailure(problem(409, 'duplicate'), words)).toMatchObject({ conflict: false, message: 'Detail.' });
    expect(entryFailure(problem(403, 'forbidden'), words)).toMatchObject({ conflict: false, message: 'You do not have permission to change this project.' });
    expect(entryFailure(new ApiError(0, null, null, null), words).message).toContain("Can't reach the server");
    expect(entryFailure(new Error('boom'), words).message).toBe('The project could not be saved. Try again.');
    expect(entryFailure(new Error('boom'), { noun: 'task', action: 'delete' }).message).toBe('The task could not be deleted. Try again.');
  });
  it('a 422 is pinned to its field by code, then by path; dates in the server\'s words read M/D/YY', () => {
    const byCode = entryFailure(problem(422, 'validation', [{ code: 'project.date_invalid', message: 'The date 2027-02-30 is not real.' }]), words);
    expect(byCode.fields).toEqual({ startDate: 'The date 2/30/27 is not real.' });
    expect(failureLine(byCode, 'startDate')).toBe('The date 2/30/27 is not real.');
    const byPath = entryFailure(problem(422, 'validation', [{ code: 'project.size_from_tasks', message: 'The size comes from the task days (12 days); remove the days from every task to enter a size.', path: '/sizeDays' }]), words);
    expect(byPath.fields.sizeDays).toContain('The size comes from the task days (12 days)');
    const general = entryFailure(problem(422, 'validation', [{ code: 'other', message: 'Something else.', path: '/nowhere' }]), words);
    expect(general).toMatchObject({ message: 'Something else.', fields: {} });
    expect(failureLine(general)).toBe('Something else.');
    expect(entryFailure(problem(422, 'validation'), words).message).toBe('Detail.');
  });
  it('says when the page must be read again, and builds If-Match from the version', () => {
    for (const status of [404, 409, 412, 428]) expect(staleAfterRefusal(problem(status, 'x'))).toBe(true);
    for (const status of [0, 401, 403, 422, 500]) expect(staleAfterRefusal(problem(status, 'x'))).toBe(false);
    expect(ifMatch({ version: 7 })).toBe('"7"');
  });
  it('shows a returned warning once, in the server\'s words with M/D/YY dates', () => {
    expect(warningText([])).toBe('');
    expect(warningText(undefined)).toBe('');
    expect(warningText([{ code: 'deadline.before_start', severity: 'warning', message: "This deadline (2026-12-01) is before the project's start date (2026-12-07)." }]))
      .toBe("This deadline (12/1/26) is before the project's start date (12/7/26).");
    expect(warningText([{ message: 'One.' }, { message: 'One.' }, { message: 'Two.' }, { code: 'x' }])).toBe('One. Two.');
  });
});

describe('the preview line (UI-034)', () => {
  const impact = (finishChanges: object[] = [], milestoneChanges: object[] = []) => ({ finishChanges, milestoneChanges }) as never;
  const move = { projectId: 'prj_1', projectKey: 'alpha', before: '2027-02-05', after: '2027-02-19' };
  it('says the End date move of this project without its name, and names another project', () => {
    expect(previewText({ valid: true, sideEffects: [], impact: impact([move]) }, 'prj_1')).toBe('End date 2/5/27 → 2/19/27.');
    expect(previewText({ valid: true, sideEffects: [], impact: impact([move, { projectId: 'prj_2', projectKey: 'beta', before: null, after: '2027-03-01' }]) }, 'prj_1'))
      .toBe('End date 2/5/27 → 2/19/27; beta End date none → 3/1/27.');
  });
  it('says "No End date moves" when none moves (an unchanged entry is not a move)', () => {
    expect(previewText({ valid: true, sideEffects: [], impact: impact([]) }, 'prj_1')).toBe('No End date moves.');
    expect(previewText({ valid: true, sideEffects: [], impact: impact([{ ...move, after: move.before }]) }, 'prj_1')).toBe(`${NO_END_MOVE}.`);
  });
  it('OWN-D169-AC-02 [unit] a day that stands in for an End date is never said: the project had none, has none any more, or has none on either side; on its own page and by name', () => {
    const said = (hadSchedule: boolean, hasSchedule: boolean, projectId = 'prj_1') => previewText({ valid: true, sideEffects: [], impact: impact([{ ...move, projectId, hadSchedule, hasSchedule }]) }, 'prj_1');
    expect(said(false, true)).toBe('The project had no End date; it would end 2/19/27.');
    expect(said(true, false)).toBe('The project would have no End date any more (2/5/27 now).');
    expect(said(false, false)).toBe(`${NO_END_MOVE}.`);
    expect(said(true, true)).toBe('End date 2/5/27 → 2/19/27.');
    expect(said(false, true, 'prj_2')).toBe('alpha had no End date; it would end 2/19/27.');
    expect(said(true, false, 'prj_2')).toBe('alpha would have no End date any more (2/5/27 now).');
    expect(said(true, true, 'prj_2')).toBe('alpha End date 2/5/27 → 2/19/27.');
    // the same day on both sides is still a gain; beyond the horizon there is no day to say
    expect(endDateSentence({ ...move, after: move.before, hadSchedule: false, hasSchedule: true })).toBe('The project had no End date; it would end 2/5/27');
    expect(endDateSentence({ ...move, after: null, hadSchedule: false, hasSchedule: true })).toBe('The project had no End date; it would be beyond the planning horizon: at this rate its work does not end within five years');
    // OWN-D174-AC-08: with a schedule on both sides no day means beyond the horizon, never "none"
    expect(endDateSentence({ ...move, after: null, hadSchedule: true, hasSchedule: true }, 'alpha')).toBe('alpha End date 2/5/27 → beyond the planning horizon: at this rate its work does not end within five years');
    expect(endDateSentence({ ...move, before: null, after: '2031-01-15', hadSchedule: true, hasSchedule: true })).toBe('End date beyond the planning horizon → 1/15/31');
    expect(endDateSentence({ ...move, before: null, hadSchedule: true, hasSchedule: false }, 'alpha')).toBe('alpha would have no End date any more');
  });
  it('a start date that carries milestones and waits says how many move with it, each counted once', () => {
    const sideEffects = [
      { entity: 'milestones', id: 'mil_1', field: 'date', before: '2027-01-04', after: '2027-01-11' },
      { entity: 'milestones', id: 'mil_2', field: 'date', before: '2027-01-08', after: '2027-01-15' },
      { entity: 'milestones', id: 'mil_3', field: 'date', before: '2027-01-12', after: '2027-01-19' },
      { entity: 'waits', id: 'wat_1', field: 'startDate', before: '2027-01-04', after: '2027-01-11' },
      { entity: 'dependencies', id: 'dep_1', field: 'needBy', before: '2027-01-04', after: '2027-01-11' },
    ];
    expect(previewText({ valid: true, sideEffects, impact: impact([move]) }, 'prj_1')).toBe('End date 2/5/27 → 2/19/27; moves 3 milestones and 1 wait with it.');
    expect(previewText({ valid: true, sideEffects: sideEffects.slice(0, 1), impact: impact([]) }, 'prj_1')).toBe('No End date moves; moves 1 milestone with it.');
  });
  it('a size that carries the remaining days says so', () => {
    const sideEffects = [{ entity: 'projects', id: 'prj_1', field: 'remainingDays', before: 6, after: 8 }, { entity: 'projects', id: 'prj_1', field: 'remainingAsOf', before: null, after: '2026-12-04' }];
    expect(previewText({ valid: true, sideEffects, impact: impact([move]) }, 'prj_1')).toBe('End date 2/5/27 → 2/19/27; remaining days 6 → 8 with it.');
  });
  it('names each milestone the change leaves dated before its task end date, and no other', () => {
    const changes = [
      { milestoneId: 'mil_1', name: 'Build', dateBefore: '2027-01-08', dateAfter: '2027-01-04', taskEndBefore: '2027-01-08', taskEndAfter: '2027-01-08', beforeTaskEnd: true },
      { milestoneId: 'mil_2', name: 'Test', dateBefore: '2027-01-20', dateAfter: '2027-01-22', taskEndBefore: '2027-01-15', taskEndAfter: '2027-01-15', beforeTaskEnd: false },
    ];
    expect(previewSentences({ valid: true, sideEffects: [], impact: impact([], changes) }, 'prj_1')).toEqual(['No End date moves', 'Milestone "Build" would be dated 1/4/27, before its task end date 1/8/27']);
  });
  it('OWN-D80 [unit] says what a calculated milestone will read: one whose date is cleared always, one that moves by name up to three, more as a count', () => {
    const line = (over: object) => ({ milestoneId: 'm', name: 'Build', dateBefore: null, dateAfter: null, plannedDateBefore: null, plannedDateAfter: null, taskEndBefore: null, taskEndAfter: null, calculated: true, beforeTaskEnd: false, ...over });
    const said = (changes: object[]) => previewSentences({ valid: true, sideEffects: [], impact: impact([], changes) }, 'prj_1')?.slice(1);
    expect(said([line({ dateBefore: '2027-01-20', plannedDateBefore: '2027-01-08', plannedDateAfter: '2027-01-15' })])).toEqual([]); // owner 2026-12-22: no sentence for a cleared date
    expect(said([line({ dateBefore: '2027-01-20' })])).toEqual([]);
    const moved = line({ plannedDateBefore: '2027-01-08', plannedDateAfter: '2027-01-15' });
    expect(said([moved])).toEqual(['Calculated milestone "Build" 1/8/27 → 1/15/27']);
    expect(said([moved, moved, moved, moved])).toEqual(['4 calculated milestones move']);
    expect(said([{ ...moved, dateBefore: '2027-01-04', dateAfter: '2027-01-04', calculated: false }])).toEqual([]); // an entered date does not follow the tasks
    expect(said([line({ taskEndBefore: '2027-01-08', taskEndAfter: '2027-01-15' })])).toEqual([]); // only the forecast moved
  });
  it('shows nothing for a change the server would refuse', () => {
    expect(previewText({ valid: false, sideEffects: [], impact: null }, 'prj_1')).toBe('');
  });
});

describe('the Markdown editor\'s paste conversion (SEC-317)', () => {
  it('P03-AC-14 [unit] pasted HTML becomes Markdown with the SEC-312 allow-list; tables, links and [[wiki]] survive a round trip', () => {
    const html = `<meta charset="utf-8"><h2>Plan</h2><p>See <a href="https://example.test/a?b=1">the <strong>spec</strong></a> and <span class="wiki-chip" data-wiki="Alpha Upgrade">Alpha Upgrade</span>, or [[Beta]].</p>
      <table><thead><tr><th>Step</th><th>Owner</th></tr></thead><tbody><tr><td>Build</td><td>Avery | Devon</td></tr></tbody></table>
      <ul><li>One<ul><li>Nested</li></ul></li><li><em>Two</em></li></ul><ol start="3"><li>Three</li></ol><blockquote><p>Quoted</p></blockquote><pre><code>a &lt; b\n  c</code></pre><hr><p>Line<br>break and <code>x*y</code> and <del>gone</del></p>`;
    const markdown = htmlToMarkdown(html);
    expect(markdown).toBe([
      '## Plan',
      'See [the **spec**](https://example.test/a?b=1) and [[Alpha Upgrade]], or [[Beta]].',
      '| Step | Owner |\n| --- | --- |\n| Build | Avery \\| Devon |',
      '- One\n  - Nested\n- *Two*',
      '3. Three',
      '> Quoted',
      '```\na < b\n  c\n```',
      '---',
      'Line\nbreak and `x*y` and ~~gone~~',
    ].join('\n\n'));
    // the round trip: the Markdown parses back to the same structure
    const types = parseMarkdown(markdown).children.map((node) => node.type);
    expect(types).toEqual(['heading', 'paragraph', 'table', 'list', 'list', 'blockquote', 'code', 'thematicBreak', 'paragraph']);
    const text = JSON.stringify(parseMarkdown(markdown));
    expect(text).toContain('"url":"https://example.test/a?b=1"');
    expect(text).toContain('[[Alpha Upgrade]]');
    expect(text).toContain('[[Beta]]');
    expect(text).toContain('Avery | Devon');
  });
  it('P03/AC-14 [unit] nothing outside the allow-list is kept: scripts, styles, handlers, frames and unsafe addresses leave text only', () => {
    const markdown = htmlToMarkdown('<p onclick="x()">Hi <script>alert(1)</script><style>p{}</style><iframe src="https://evil.test"></iframe><a href="javascript:alert(1)">click</a> <img src="https://example.test/p.png" alt="chart" onerror="x()"> <font color="red"><u>plain</u></font></p><form><input value="v"><button>Go</button></form>');
    expect(markdown).toBe('Hi click ![chart](https://example.test/p.png) plain');
    expect(markdown).not.toMatch(/script|alert|onclick|onerror|javascript|iframe|style|<|font/);
  });
  it('pasted text that looks like Markdown or HTML stays text', () => {
    expect(htmlToMarkdown('<p>2 * 3 * 4 &lt;b&gt; `x` snake_case _lead</p>')).toBe('2 \\* 3 \\* 4 \\<b> \\`x\\` snake_case \\_lead');
    expect(htmlToMarkdown('<!-- note --><div>   </div>')).toBe('');
    expect(htmlToMarkdown('<p>unclosed <b>bold<p>next')).toBe('unclosed **bold**\n\nnext');
  });
  it('puts the converted paste in place of the selection; an empty or text-only clipboard pastes as it is', () => {
    expect(pasteInto('Start END', 6, 9, '<b>bold</b>')).toEqual({ text: 'Start **bold**', caret: 14 });
    expect(pasteInto('x', 1, 1, '')).toBeNull();
    expect(pasteInto('x', 1, 1, '<script>1</script>')).toBeNull();
  });
});

describe('the month grid of a date field (OWN-D67, UI-036)', () => {
  it('OWN-D67 [unit] a month is laid out in weeks that start on Sunday, with the weekends marked and nothing outside the month', () => {
    const weeks = monthWeeks('2027-02-17'); // February 2027 starts on a Monday and has 28 days
    expect(weeks).toHaveLength(5);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0]?.map((cell) => cell?.day ?? null)).toEqual([null, 1, 2, 3, 4, 5, 6]);
    expect(weeks[4]?.map((cell) => cell?.day ?? null)).toEqual([28, null, null, null, null, null, null]);
    expect(weeks.flat().filter((cell) => cell !== null).map((cell) => cell.date)).toEqual(Array.from({ length: 28 }, (_, i) => `2027-02-${String(i + 1).padStart(2, '0')}`));
    expect(weeks.flat().filter((cell) => cell?.weekend).map((cell) => cell?.day)).toEqual([6, 7, 13, 14, 20, 21, 27, 28]);
    expect(monthWeeks('2026-12-04')[0]?.map((cell) => cell?.day ?? null)).toEqual([null, null, 1, 2, 3, 4, 5]); // December 2026 starts on a Tuesday
    expect(monthWeeks('2028-02-10').flat().filter((cell) => cell !== null)).toHaveLength(29); // a leap year
    expect(monthWeeks('2026-08-15')).toHaveLength(6); // starts on a Saturday: six weeks
    expect(WEEKDAY_HEADS.map((head) => head.short)).toEqual(['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']);
    expect(monthTitle('2027-02-17')).toBe('February 2027');
    expect(dayName('2027-02-17')).toBe('Wednesday, February 17, 2027');
    expect(dayName('2026-12-06')).toBe('Sunday, December 6, 2026');
    // OWN-D99: a holiday is marked with its name, apart from the weekend days
    expect(monthWeeks('2026-12-04').flat().filter((cell) => cell?.holiday).map((cell) => [cell?.date, cell?.holiday, cell?.weekend])).toEqual([['2026-12-25', 'Christmas Day', false]]);
    expect(dayName('2026-12-25')).toBe('Friday, December 25, 2026, Christmas Day');
  });
  it('OWN-D67 [unit] keys move the day: arrows by a day or a week, Home and End to the Sunday and Saturday, PageUp and PageDown by a month, with Shift by a year', () => {
    const from = '2026-12-04'; // a Friday
    expect(calendarMove(from, 'ArrowLeft')).toBe('2026-12-03');
    expect(calendarMove(from, 'ArrowRight')).toBe('2026-12-05');
    expect(calendarMove(from, 'ArrowUp')).toBe('2026-11-27');
    expect(calendarMove(from, 'ArrowDown')).toBe('2026-12-11');
    expect(calendarMove(from, 'Home')).toBe('2026-11-29');
    expect(calendarMove(from, 'End')).toBe('2026-12-05');
    expect(calendarMove('2026-12-06', 'Home')).toBe('2026-12-06'); // a Sunday is the week's start
    expect(calendarMove('2026-12-06', 'End')).toBe('2026-12-12');
    expect(calendarMove(from, 'PageDown')).toBe('2027-01-04');
    expect(calendarMove(from, 'PageUp')).toBe('2026-11-04');
    expect(calendarMove('2027-01-31', 'PageDown')).toBe('2027-02-28'); // the day is kept, or the month's last day
    expect(calendarMove(from, 'PageDown', true)).toBe('2027-12-04');
    expect(calendarMove('2028-02-29', 'PageUp', true)).toBe('2027-02-28');
    expect(calendarMove('2026-12-31', 'ArrowRight')).toBe('2027-01-01');
    expect(calendarMove(from, 'Enter')).toBeNull();
    expect(calendarMove(from, 'a')).toBeNull();
    // never outside the years the date grammar accepts
    expect(calendarMove(CALENDAR_FIRST, 'ArrowLeft')).toBe(CALENDAR_FIRST);
    expect(calendarMove(CALENDAR_LAST, 'PageDown')).toBe(CALENDAR_LAST);
    expect(stepMonth('2027-03-31', -1)).toBe('2027-02-28');
    expect(stepMonth(from, 1)).toBe('2027-01-04');
  });
  it('OWN-D67 [unit] the grid opens on the day the field reads, or on today; a chosen day is the ISO date the grammar reads back unchanged', () => {
    expect(calendarDate('2027-02-17')).toBe('2027-02-17');
    for (const not of [null, undefined, '', '+2w', '2027-02-30', '1999-12-31', '2100-01-01', 20270217]) expect(calendarDate(not), String(not)).toBeNull();
    for (const day of monthWeeks('2027-02-17').flat()) {
      if (day !== null) expect(parseDateInput(day.date, ctx)).toEqual({ ok: true, date: day.date });
    }
    expect(nextWorkingDay(TODAY)).toBe('2026-12-07'); // Friday -> Monday
    expect(nextWorkingDay('2026-12-07')).toBe('2026-12-08');
    expect(nextWorkingDay('2026-12-05')).toBe('2026-12-07');
    expect(nextWorkingDay('2026-12-24')).toBe('2026-12-28'); // over Christmas Day and the weekend (OWN-D99)
  });
});

describe('edits that are not saved (OWN-D67, UI-173)', () => {
  it('OWN-D67 [unit] the registry holds an edit only while it is registered; the latest one is asked for the focus; Leave discards every one', () => {
    const registry = createDirtyRegistry();
    expect(registry.any()).toBe(false);
    expect(registry.latest()).toBeNull();
    const log: string[] = [];
    const first = registry.add({ focus: () => log.push('focus first'), discard: () => log.push('discard first') });
    const second = registry.add({ focus: () => log.push('focus second'), discard: () => log.push('discard second') });
    expect(registry.any()).toBe(true);
    registry.latest()?.focus?.();
    expect(log).toEqual(['focus second']);
    second();
    registry.latest()?.focus?.();
    expect(log).toEqual(['focus second', 'focus first']);
    second(); // taken out twice: nothing happens
    expect(registry.any()).toBe(true);
    registry.add({}); // an edit with nothing to call
    registry.discardAll();
    expect(log).toEqual(['focus second', 'focus first', 'discard first']);
    first();
    expect(registry.any()).toBe(true); // the edit with nothing to call is still open
  });
  it('owner 2026-12-30 [unit] the listeners are told when the last edit goes away, not while another is left: a filter that was held then counts', () => {
    const registry = createDirtyRegistry();
    let told = 0;
    registry.subscribe(() => { told += 1; });
    const [first, second] = [registry.add({}), registry.add({})];
    first();
    expect([told, registry.any()]).toEqual([0, true]);
    second();
    expect([told, registry.any()]).toEqual([1, false]);
  });

  it('OWN-D71 [unit] asking about one edit names it, tells the listeners, holds its waiting save and drops nothing; answering it, or the edit going away, ends the question', () => {
    const registry = createDirtyRegistry();
    const log: string[] = [];
    const edit = { discard: () => log.push('discard'), hold: () => log.push('hold') };
    const other = { discard: () => log.push('discard other'), hold: () => log.push('hold other') };
    registry.ask(edit); // not registered: unchanged, so there is nothing to ask about
    expect(registry.asked()).toBeNull();
    const remove = registry.add(edit);
    const removeOther = registry.add(other);
    const stop = registry.subscribe(() => log.push('told'));
    registry.ask(edit);
    registry.ask(edit); // asked twice: one question
    expect(registry.asked()).toBe(edit);
    expect(log).toEqual(['told', 'hold']);
    removeOther(); // another edit that ends leaves the question alone
    expect(registry.asked()).toBe(edit);
    registry.answered();
    expect(registry.asked()).toBeNull();
    expect(registry.any()).toBe(true); // kept until its owner drops it
    registry.ask(edit);
    remove(); // saved meanwhile, or gone from the page
    expect(registry.asked()).toBeNull();
    expect(log).toEqual(['told', 'hold', 'told', 'told', 'hold', 'told']);
    stop();
    registry.add(edit);
    registry.add(other);
    registry.holdAll(); // the page is being left: every waiting save is held
    registry.ask(edit);
    expect(log.slice(6)).toEqual(['hold', 'hold other', 'hold']);
  });
  it('OWN-D67 [unit] a form is changed only when a value differs from the one it opened with: typing a value back is no edit', () => {
    const opened = { name: 'Design agreed', date: '2026-12-11', doneWhen: '' };
    expect(valuesChanged(opened, { ...opened })).toBe(false);
    expect(valuesChanged(opened, { ...opened, date: '2026-12-18' })).toBe(true);
    expect(valuesChanged(opened, { ...opened, doneWhen: ' ' })).toBe(true);
    expect(valuesChanged({}, { name: '' })).toBe(false);
    expect(valuesChanged({}, { name: 'x' })).toBe(true);
    expect(valuesChanged({ name: 'x' }, {})).toBe(true);
  });
  it('OWN-D67 [unit] the prompt is worded as UI-173 words it, and a field in place counts as changed only while its text (OWN-D92: of a date, its day) differs from what it opened with', () => {
    expect([UNSAVED_TITLE, UNSAVED_TEXT, UNSAVED_KEEP, UNSAVED_LEAVE]).toEqual(['Discard your edit?', 'You have an edit that is not saved.', 'Keep editing', 'Discard']);
    const host = new URL('./InlineEdit.tsx', import.meta.url);
    const text = readFileSync(host, 'utf8');
    expect(text).toContain("const touched = state.mode === 'edit' && draft !== opened.current;");
    expect(text).toContain('useDirtyEdit(edited,');
  });
});
