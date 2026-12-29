// R2-PAGE step 2: the header facts and the Plan brief as fields. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { END_BEFORE_START, EVENT_ONLY, PREVIEWED, PROJECT_FIELDS, currentFieldText, fieldSpec, parseEpic, parseRemaining, parseScope, parseTags, parseTitle, projectFailure, projectPreview, sizeFromTasks, sizeLockText } from './projectFields.ts';
import type { FieldContext, ProjectValues } from './projectFields.ts';

const days = { units: 'days' as const, hoursPerDay: 7.5 };
const context: FieldContext = {
  today: '2026-12-04', fiscalYearStartMonth: 10, units: days,
  goals: [{ id: 'gol_a', name: 'Modernise' }, { id: 'gol_b', name: 'Retire legacy' }],
  groups: [{ id: 'grp_a', name: 'Platform' }],
};
const project: ProjectValues = {
  id: 'prj_1', version: 7, type: 'work', title: 'Alpha Upgrade', summary: null, startDate: '2026-12-07', finishDate: null, sizeDays: 20, remainingDays: 12, epic: 'KEY-12062',
  goalIds: ['gol_b'], groupId: 'grp_a', health: 'on-track', healthNote: null, tags: ['core'], brief: 'What it is.',
};
const problem = (status: number, code: string, errors: { code: string; message: string; path: string }[] = [], extra: object = {}) =>
  new ApiError(status, { code, title: 'T', detail: 'Detail.', errors: errors.map((e) => ({ source: 'body' as const, ...e })), ...extra }, null, null);

describe('the header facts and the Plan brief (R2-PAGE step 2)', () => {
  it('P03/AC-20 [unit] every field sends a patch of that field only, and the version travels as If-Match by the write', () => {
    const typed: Record<string, string> = {
      title: ' Alpha Upgrade 2 ', summary: 'One line.', startDate: '+2w', sizeDays: '30', remainingDays: '5', epic: 'key-99', goalIds: 'gol_b,gol_a', groupId: '', health: 'at-risk',
      healthNote: 'Vendor slipped.', tags: 'Core, infra', brief: '# Brief\n\nNew text.\n',
    };
    const expected: Record<string, unknown> = {
      title: 'Alpha Upgrade 2', summary: 'One line.', startDate: '2026-12-21', sizeDays: 30, remainingDays: 5, epic: 'KEY-99', goalIds: ['gol_a', 'gol_b'], groupId: null, health: 'at-risk',
      healthNote: 'Vendor slipped.', tags: ['core', 'infra'], brief: '# Brief\n\nNew text.',
    };
    for (const field of PROJECT_FIELDS.filter((name) => !EVENT_ONLY.includes(name))) {
      const spec = fieldSpec(field, project, context);
      const parsed = spec.parse(typed[field] ?? '');
      expect(parsed.ok, field).toBe(true);
      if (!parsed.ok) continue;
      expect(spec.same(parsed.value), field).toBe(false);
      expect(spec.patch(parsed.value), field).toEqual({ [field]: expected[field] }); // one key: the server carries the rest
    }
  });
  it('a field opens with the stored value and the stored value sends nothing', () => {
    for (const field of PROJECT_FIELDS.filter((name) => !EVENT_ONLY.includes(name))) {
      const spec = fieldSpec(field, project, context);
      const parsed = spec.parse(spec.initial);
      expect(parsed.ok, field).toBe(true);
      if (parsed.ok) expect(spec.same(parsed.value), field).toBe(true);
    }
    expect(fieldSpec('startDate', project, context).initial).toBe('12/7/26'); // OWN-D92
    for (const same of ['12/7/26', '12/7/2026', '2026-12-07']) { const spec = fieldSpec('startDate', project, context); const read = spec.parse(same); expect(read.ok && spec.same(read.value), same).toBe(true); }
    expect(fieldSpec('startDate', { ...project, startDate: null }, context).initial).toBe('');
    expect(fieldSpec('tags', project, context).initial).toBe('core');
    expect(fieldSpec('sizeDays', project, { ...context, units: { units: 'hours', hoursPerDay: 7.5 } }).initial).toBe('150h');
  });
  it('a relative start date counts from the stored start; an event cannot lose its start, a work project can', () => {
    expect(fieldSpec('startDate', project, context).parse('+1w')).toMatchObject({ ok: true, value: '2026-12-14' });
    expect(fieldSpec('startDate', project, context).parse('')).toEqual({ ok: true, value: null });
    expect(fieldSpec('startDate', { ...project, type: 'event' }, context).parse('')).toEqual({ ok: false, error: 'Required' });
    expect(fieldSpec('startDate', project, context).parse('soon')).toEqual({ ok: false, error: 'Not a date — try +2w, mon, eom or 2/17/27' });
  });
  it('only the fields that can move an End date ask for the preview, as an update of this project at its version', () => {
    expect(PREVIEWED).toEqual(['startDate', 'finishDate', 'sizeDays', 'remainingDays']); // OWN-D67: the finish date of an event
    expect(PROJECT_FIELDS.filter((field) => fieldSpec(field, project, context).preview)).toEqual(['startDate', 'finishDate', 'sizeDays', 'remainingDays']);
    expect(projectPreview(project, { startDate: '2026-12-14' })).toEqual([{ op: 'update', entity: 'projects', id: 'prj_1', expectedVersion: 7, data: { startDate: '2026-12-14' } }]);
  });
  it('OWN-D50 [unit] Scope and remaining days are locked "from the tasks: N days" while any task has days, and free again when none has', () => {
    expect(sizeFromTasks([])).toBeNull();
    expect(sizeFromTasks([{ effortDays: null }, { effortDays: null }])).toBeNull();
    expect(sizeFromTasks([{ effortDays: 2.133 }, { effortDays: null }, { effortDays: 10 }])).toBe(12.133);
    expect(sizeFromTasks([{ effortDays: 0 }])).toBe(0);
    expect(sizeLockText(12, days)).toBe('from the tasks: 12 days');
    expect(sizeLockText(1, days)).toBe('from the tasks: 1 day');
  });
  it('reads the title, Epic, tags, Scope and remaining days by their rules', () => {
    expect(parseTitle('   ')).toEqual({ ok: false, error: 'Enter a title.' });
    expect(parseEpic('key-12062')).toEqual({ ok: true, value: 'KEY-12062' });
    expect(parseEpic('')).toEqual({ ok: true, value: null });
    for (const bad of ['KEY', 'KEY-0', '12-3', 'KEY-12, KEY-13', 'https://jira/browse/KEY-1']) expect(parseEpic(bad), bad).toEqual({ ok: false, error: 'An Epic is one Jira key such as KEY-12062.' });
    expect(parseTags('Core,  infra core')).toEqual({ ok: true, value: ['core', 'infra'] });
    expect(parseTags('')).toEqual({ ok: true, value: [] });
    expect(parseTags('ok, not_ok').ok).toBe(false);
    expect(parseScope('75h', days)).toEqual({ ok: true, value: 10 });
    expect(parseScope('', days)).toEqual({ ok: true, value: null });
    expect(parseScope('0', days)).toEqual({ ok: false, error: 'Scope must be above 0 days.' });
    expect(parseRemaining('25', days, 20)).toEqual({ ok: false, error: "Remaining can't be more than the size." });
    expect(parseRemaining('0', days, 20)).toEqual({ ok: true, value: 0 });
    expect(parseRemaining('', days, 20)).toEqual({ ok: true, value: null });
    expect(parseRemaining('3', days, null).ok).toBe(false);
  });
  it('a refusal about the field being saved is its message: size from the tasks, remaining above the size, a bad date, a duplicate plan name, an unknown goal or group, an invalid Epic', () => {
    const one = (code: string, message: string, path: string) => problem(422, 'validation', [{ code, message, path }]);
    expect(projectFailure(one('project.size_from_tasks', 'The size comes from the task days (12 days); remove the days from every task to enter a size.', '/sizeDays'), 'sizeDays').message).toContain('The size comes from the task days (12 days)');
    expect(projectFailure(one('project.size_from_tasks', 'The size comes from the task days (12 days); remove the days from every task to enter a size.', '/remainingDays'), 'remainingDays').message).toContain('The size comes from the task days');
    expect(projectFailure(one('project.remaining_exceeds_size', 'Remaining days need a size and cannot exceed it.', '/remainingDays'), 'remainingDays').message).toBe('Remaining days need a size and cannot exceed it.');
    expect(projectFailure(one('project.date_invalid', 'Not a real calendar day.', '/startDate'), 'startDate').message).toBe('Not a real calendar day.');
    expect(projectFailure(one('project.title_required', 'The title is required.', '/title'), 'title').message).toBe('The title is required.');
    expect(projectFailure(one('project.plan_name_duplicate', 'Another plan project has the same plan name.', '/title'), 'title').message).toBe('Another plan project has the same plan name.');
    expect(projectFailure(one('project.goal_unknown', 'Unknown goal.', '/goalIds/0'), 'goalIds').message).toBe('Unknown goal.');
    expect(projectFailure(one('project.group_unknown', 'Unknown group.', '/groupId'), 'groupId').message).toBe('Unknown group.');
    expect(projectFailure(one('invalid_format', 'an epic is a Jira key such as KEY-12062', '/epic'), 'epic').message).toBe('an epic is a Jira key such as KEY-12062');
    expect(projectFailure(problem(403, 'forbidden'), 'title').message).toBe('You do not have permission to change this project.');
  });
  it('OWN-D67 [unit] the finish date of an event: the start date grammar counted from the stored finish, a patch of finishDate only, never empty, never before the start', () => {
    const event: ProjectValues = { ...project, type: 'event', startDate: '2026-12-07', finishDate: '2026-12-11', sizeDays: null, remainingDays: null };
    const spec = fieldSpec('finishDate', event, context);
    expect(EVENT_ONLY).toEqual(['finishDate']);
    expect(spec).toMatchObject({ label: 'End date', editor: 'text', initial: '12/11/26', preview: true, calendar: true });
    expect(fieldSpec('startDate', event, context).calendar).toBe(true);
    expect(PROJECT_FIELDS.filter((field) => fieldSpec(field, event, context).calendar)).toEqual(['startDate', 'finishDate']);
    const opened = spec.parse(spec.initial);
    expect(opened).toMatchObject({ ok: true, value: '2026-12-11' });
    expect(spec.same('2026-12-11')).toBe(true);
    const later = spec.parse('+1w');
    expect(later).toMatchObject({ ok: true, value: '2026-12-18', note: 'Fri 12/18/26' });
    expect(spec.same('2026-12-18')).toBe(false);
    expect(spec.patch('2026-12-18')).toEqual({ finishDate: '2026-12-18' }); // one key: the start and the milestones stay where they are
    expect(projectPreview(event, spec.patch('2026-12-18'))).toEqual([{ op: 'update', entity: 'projects', id: 'prj_1', expectedVersion: 7, data: { finishDate: '2026-12-18' } }]);
    expect(spec.parse('2026-12-07')).toMatchObject({ ok: true, value: '2026-12-07' }); // a one-day event
    expect(spec.parse('2026-12-06')).toEqual({ ok: false, error: END_BEFORE_START });
    expect(spec.parse('-1w')).toEqual({ ok: false, error: 'End date is before start' });
    expect(spec.parse('')).toEqual({ ok: false, error: 'Required' });
    expect(spec.parse('soon')).toEqual({ ok: false, error: 'Not a date — try +2w, mon, eom or 2/17/27' });
    expect(spec.parse('12/12/26')).toMatchObject({ ok: true, value: '2026-12-12', warn: 'Saturday' });
    expect(spec.text(event)).toBe('12/11/26');
    expect(spec.text({ ...event, finishDate: null })).toBe('no end date');
    // the server's own words under the field when it refuses: its pointer is the start date, the message is shown for the field being saved
    const one = (code: string, message: string, path: string) => problem(422, 'validation', [{ code, message, path }]);
    expect(projectFailure(one('project.dates_inverted', 'The start is after the end date.', '/startDate'), 'finishDate').message).toBe('The start is after the end date.');
    expect(projectFailure(one('project.event_dates_required', 'An event needs a start and an end date.', '/finishDate'), 'finishDate').message).toBe('An event needs a start and an end date.');
    expect(currentFieldText(spec, { ...event, finishDate: '2027-01-15' })).toBe('1/15/27');
  });
  it('P03/AC-23 [unit] a version conflict says so and reads the current value from the document the refusal carried', () => {
    const failure = projectFailure(problem(409, 'version_conflict', [], { current: { ...project, startDate: '2027-01-11', title: 'Renamed' } }), 'startDate');
    expect(failure.conflict).toBe(true);
    expect(failure.message).toBe('Someone changed this since you opened it.');
    expect(currentFieldText(fieldSpec('startDate', project, context), failure.current ?? {})).toBe('1/11/27');
    expect(currentFieldText(fieldSpec('title', project, context), failure.current ?? {})).toBe('Renamed');
    expect(currentFieldText(fieldSpec('goalIds', project, context), { goalIds: ['gol_a'] })).toBe('Modernise');
    expect(currentFieldText(fieldSpec('title', project, context), {})).toBeNull();
  });
});
