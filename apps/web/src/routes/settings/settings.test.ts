// OWN-D111 [unit]: the pure parts of the Settings screen: roles, the rules of each setting, goals, groups, calendar windows, refusals and previews.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SETTINGS_DEFAULTS, blocksByDefault } from '@pp/schema';
import { ApiError } from '../../api/errors.ts';
import { GOAL_PALETTE, SURFACE, contrastWithSurface } from '../../styles/tokens.ts';
import { editReducer } from '../../components/entry/editState.ts';
import {
  ARCHIVE_KEPT, ARCHIVE_LEAVES, ARCHIVE_WORK, EMPTY_WINDOW, KEEP_OR_CANCEL, LAST_BEFORE_FIRST, NONE_SHOWN, PROJECT_SHOW, WINDOW_KINDS, archiveFailure, archiveWaiting, builtInHolidays, clickFailure, colourName, contrastText, countShown, dialogFailure, inUseText, movedOrder,
  nextGoalColour, parseColour, parsePlace, projectRows, referenceFailure, settleWindow, shownProjects, trashOrder, validateGoal, validateWindow, warnsByDefault, windowBody, windowPatch, windowSentences, windowValues, unarchivedText,
} from './reference.ts';
import type { CalendarWindow, Goal, WindowValues } from './reference.ts';
import { SECTIONS, backupText, canPlan, isOwner, macCopyText, parseHours, parseJira, parseLoadBand, parseSizeBand, parseWhole, quartersText, sameSetting, settingGroups, settingsOperation, settingsPatch, settingsSentences } from './settings.ts';
import type { BackupStatus, SettingsDoc } from './settings.ts';
import { everyRow } from './queries.ts';

const DOC = { id: 'settings', version: 4, ...SETTINGS_DEFAULTS, schemaVersion: 27, createdAt: '', createdBy: 'usr_system', updatedAt: '', updatedBy: 'usr_system' } as unknown as SettingsDoc;
const goal = (id: string, sortOrder: number, color: string, archived = false): Goal => ({ id, name: id, outcome: '', color, sortOrder, archived, version: 1, createdAt: '', createdBy: 'usr_owner', updatedAt: '', updatedBy: 'usr_owner' });
const DATES = { today: '2026-12-04', fiscalYearStartMonth: 10 };
const FREEZE: CalendarWindow = { id: 'evt_1', version: 3, name: 'Year-end freeze', kind: 'freeze', start: '2026-12-21', finish: '2027-01-01', scope: 'all', projectIds: [], description: null, blocksMilestones: true, createdAt: '', createdBy: 'usr_owner', updatedAt: '', updatedBy: 'usr_owner' };
const refusal = (status: number, body: Record<string, unknown>) => new ApiError(status, body as never, null, null);

describe('who may change what', () => {
  it('OWN-D111 [unit] the owner changes the settings and restores; the owner and a planner edit goals, groups and windows; anyone else reads', () => {
    const as = (role: string) => ({ authenticated: true, user: { role } });
    expect(['owner', 'planner', 'contributor', 'viewer'].map((role) => [isOwner(as(role)), canPlan(as(role))])).toEqual([[true, true], [false, true], [false, false], [false, false]]);
    expect(canPlan(null)).toBe(false);
    expect(canPlan({ authenticated: false, user: { role: 'owner' } })).toBe(false);
  });
});

describe('General', () => {
  it('OWN-D133-AC-03 [unit] the backup line: date and time in the zone of the settings and the age; a warning in words when the backup is stale, failed, cut off, unreadable or missing; no warning where backups are not set up', () => {
    const good: BackupStatus = { configured: true, state: 'success', lastSuccessAt: '2026-12-04T02:30:00.000Z', backupName: 'pp-20261204T023000Z-d', ageHours: 6, fresh: true, maxAgeHours: 36, macCopy: { state: 'never', checkedAt: null, newestSet: null, sets: null, holdsNewest: null, silentDays: null } };
    const say = (change: Partial<BackupStatus>, zone = 'America/New_York') => backupText({ ...good, ...change }, zone);
    expect(say({})).toEqual({ line: 'Last backup: 12/3/26, 9:30 PM, 6 hours ago', warnings: [] });
    expect(say({}, 'UTC').line).toBe('Last backup: 12/4/26, 2:30 AM, 6 hours ago');
    expect(say({ ageHours: 0 }).line).toMatch(/, less than an hour ago$/);
    expect(say({ ageHours: 1, state: 'running' })).toEqual({ line: 'Last backup: 12/3/26, 9:30 PM, 1 hour ago', warnings: [] });
    expect(say({ ageHours: 36, fresh: false })).toEqual({ line: 'Last good backup: 12/3/26, 9:30 PM, 36 hours ago', warnings: ['The last good backup is older than 36 hours.'] });
    expect(say({ state: 'failed' })).toEqual({ line: 'Last good backup: 12/3/26, 9:30 PM, 6 hours ago', warnings: ['The last backup run failed.'] });
    expect(say({ state: 'failed', ageHours: 50, fresh: false }).warnings).toHaveLength(2);
    expect(say({ state: 'interrupted' }).warnings).toEqual(['The last backup run did not finish.']);
    expect(say({ ageHours: 0, fresh: false }).warnings).toEqual(['The time of the last good backup is in the future.']);
    const none = { lastSuccessAt: null, backupName: null, ageHours: null, fresh: false };
    expect(say({ ...none, state: 'failed' })).toEqual({ line: null, warnings: ['The last backup run failed.', 'There is no good backup.'] });
    expect(say({ ...none, state: 'running' })).toEqual({ line: 'The first backup is running now.', warnings: [] });
    expect(say({ ...none, state: 'unknown' })).toEqual({ line: null, warnings: ['The result of the last backup run cannot be read.'] });
    expect(say({ ...none, configured: false, state: 'not_configured' })).toEqual({ line: 'Backups are not set up on this server.', warnings: [] });
  });
  it('OWN-D149-AC-07 [unit] the line of the copy on the Mac: when it was checked, how many backups and the day of the newest; a warning in words when the Mac is silent, never reported, quarantined a copy, did not finish its pull or sent a report that cannot be read; no line where backups are not set up', () => {
    const server = { configured: true, state: 'success', lastSuccessAt: '2026-12-04T02:30:00.000Z', backupName: 'pp-20261204T023000Z-d', ageHours: 6, fresh: true, maxAgeHours: 36 } as const;
    const ok: BackupStatus['macCopy'] = { state: 'ok', checkedAt: '2026-12-04T14:00:05.000Z', newestSet: 'pp-20261204T023000Z-d', sets: 21, holdsNewest: true, silentDays: 0 };
    const none = { checkedAt: null, newestSet: null, sets: null, holdsNewest: null, silentDays: null };
    const say = (change: Partial<BackupStatus['macCopy']>, zone = 'America/New_York') => macCopyText({ ...server, macCopy: { ...ok, ...change } }, zone);
    // the day of the newest backup is the day in the zone of the settings: 02:30 UTC is the evening before in New York
    expect(say({})).toEqual({ line: 'Copy on your Mac: checked 12/4/26, 9:00 AM, 21 backups, newest from 12/3/26.', warnings: [] });
    expect(say({}, 'UTC').line).toBe('Copy on your Mac: checked 12/4/26, 2:00 PM, 21 backups, newest from 12/4/26.');
    expect(say({ sets: 1 }).line).toBe('Copy on your Mac: checked 12/4/26, 9:00 AM, 1 backup, newest from 12/3/26.');
    expect(say({ sets: 0, newestSet: null, holdsNewest: false })).toEqual({ line: 'Copy on your Mac: checked 12/4/26, 9:00 AM, no backups there yet.', warnings: [] });
    expect(say({ holdsNewest: false, newestSet: 'pp-20261203T023000Z-d', sets: 20 })).toEqual({ line: 'Copy on your Mac: checked 12/4/26, 9:00 AM, 20 backups, newest from 12/2/26.', warnings: [] });
    expect(say({ state: 'quarantined' })).toEqual({ line: 'Copy on your Mac: checked 12/4/26, 9:00 AM, 21 backups, newest from 12/3/26.', warnings: ['A copy on the Mac failed its check.'] });
    expect(say({ state: 'pull_failed' })).toEqual({ line: 'Copy on your Mac: checked 12/4/26, 9:00 AM, 21 backups, newest from 12/3/26.', warnings: ['The last pull on the Mac did not complete.'] });
    expect(say({ ...none, state: 'stale', checkedAt: '2026-11-29T14:00:05.000Z', silentDays: 5 })).toEqual({ line: null, warnings: ['The Mac has not reported for 5 days.'] });
    expect(say({ ...none, state: 'never' })).toEqual({ line: null, warnings: ['The Mac has not reported yet.'] });
    expect(say({ ...none, state: 'unreadable' })).toEqual({ line: null, warnings: ["The Mac's report cannot be read."] });
    expect(say({ ...none, state: 'ok' }), 'an answer that lacks what the state promises is not shown as good').toEqual({ line: null, warnings: ["The Mac's report cannot be read."] });
    // the server's own trouble does not change the Mac's line, and a server without backups has none
    expect(macCopyText({ ...server, state: 'failed', macCopy: ok }, 'UTC').warnings).toEqual([]);
    expect(macCopyText({ ...server, configured: false, state: 'not_configured', macCopy: { ...none, state: 'never' } }, 'UTC')).toEqual({ line: null, warnings: [] });
  });
  it('OWN-D111 [unit] shows every setting something reads, and not the two nothing reads since OWN-D51 nor the people order', () => {
    const keys = new Set(settingGroups(DOC, ['Europe/Paris']).flatMap((group) => group.fields.map((field) => field.key)));
    expect([...keys].sort()).toEqual(['dependencySoonDays', 'fiscalYearStartMonth', 'hoursPerDay', 'installationName', 'jiraBaseUrl', 'loadBands', 'sizeBands', 'timezone', 'unitDisplay', 'windowMonths']);
    expect(Object.keys(SETTINGS_DEFAULTS).filter((key) => !keys.has(key as never)).sort()).toEqual(['horizonNotes', 'peopleOrder', 'staleDaysDefault']);
  });
  it('every field opens with text that reads back as what is stored', () => {
    for (const field of settingGroups(DOC, []).flatMap((group) => group.fields)) {
      const parsed = field.parse(field.initial);
      expect(parsed.ok && sameSetting(DOC, field, parsed.value), field.id).toBe(true);
    }
  });
  it('whole numbers, hours and the Jira address', () => {
    expect(parseWhole(' 12 ', 'Months shown', 1, 36)).toEqual({ ok: true, value: 12 });
    for (const bad of ['', '0', '37', '1.5', '-1', 'x']) expect(parseWhole(bad, 'Months shown', 1, 36)).toEqual({ ok: false, error: 'Months shown is a whole number from 1 to 36.' });
    expect(parseHours('7.5 h')).toEqual({ ok: true, value: 7.5 });
    for (const bad of ['0.5', '25', '7.555', '']) expect(parseHours(bad).ok).toBe(false);
    expect(parseJira(' https://jira.example.test/ ')).toEqual({ ok: true, value: 'https://jira.example.test' });
    expect(parseJira('')).toEqual({ ok: true, value: null });
    for (const bad of ['http://jira.example.test', 'jira', 'https://jira.example.test?x=1']) expect(parseJira(bad).ok).toBe(false);
  });
  it('OWN-D111 [unit] a size stays between its neighbours; the list sent is the current one with that bound changed, so a bound saved meanwhile stays', () => {
    expect(parseSizeBand('3', 1, DOC.sizeBands)).toEqual({ ok: false, error: 'S must be above XS (5 days).' });
    expect(parseSizeBand('30', 1, DOC.sizeBands)).toEqual({ ok: false, error: 'S must be below M (30 days).' });
    expect(parseSizeBand('0', 0, DOC.sizeBands).ok).toBe(false);
    const read = parseSizeBand('12.5 days', 1, DOC.sizeBands);
    expect(read).toEqual({ ok: true, value: 12.5 });
    const field = settingGroups(DOC, []).flatMap((group) => group.fields).find((one) => one.id === 'size-s');
    if (!field) throw new Error('no field for S');
    const meanwhile = { ...DOC, sizeBands: DOC.sizeBands.map((band) => (band.size === 'M' ? { ...band, maxDays: 25 } : band)) };
    expect(settingsPatch(meanwhile, field, 12.5).sizeBands?.map((band) => band.maxDays)).toEqual([5, 12.5, 25, 60, null]);
  });
  it('OWN-D111 [unit] a load limit is typed as a percentage, stored as a fraction, and stays between its neighbours', () => {
    const read = parseLoadBand('80%', 0, DOC.loadBands);
    expect(read).toEqual({ ok: true, value: 0.8 });
    const field = settingGroups(DOC, []).flatMap((group) => group.fields).find((one) => one.id === 'load-1');
    expect(field && settingsPatch(DOC, field, 0.8)).toEqual({ loadBands: [0.8, 0.9, 1.1, 1.3, 1.5] });
    expect(parseLoadBand('90', 0, DOC.loadBands)).toEqual({ ok: false, error: 'This limit must be below the one after it (90%).' });
    expect(parseLoadBand('110', 3, DOC.loadBands)).toEqual({ ok: false, error: 'This limit must be above the one before it (110%).' });
    expect(parseLoadBand('82.5', 0, DOC.loadBands).ok).toBe(false);
  });
  it('the fiscal quarters of a start month', () => {
    expect(quartersText(10)).toBe('Q1 Oct to Dec, Q2 Jan to Mar, Q3 Apr to Jun, Q4 Jul to Sep');
    expect(quartersText(1)).toBe('Q1 Jan to Mar, Q2 Apr to Jun, Q3 Jul to Sep, Q4 Oct to Dec');
  });
  it('the dry run is the one operation of the write, on the version read', () => {
    expect(settingsOperation(DOC, settingsPatch(DOC, { key: 'windowMonths' }, 18))).toEqual([{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: 4, data: { windowMonths: 18 } }]);
  });
  it('OWN-D111 [unit] the preview names sizes that change and counts people whose load colour changes', () => {
    const cell = (personId: string, bandBefore: string, bandAfter: string) => ({ personId, bandBefore, bandAfter }) as never;
    expect(settingsSentences({ sizeBandChanges: [{ projectId: 'p', projectKey: 'alpha', before: 'S', after: 'M' }], load: { changedCells: [cell('a', 'full', 'heavy'), cell('a', 'full', 'heavy'), cell('b', 'full', 'full')] } })).toEqual(['alpha S → M', 'Load colours change for 1 person']);
    expect(settingsSentences({ sizeBandChanges: Array.from({ length: 4 }, () => ({ projectId: 'p', projectKey: 'k', before: 'S' as const, after: 'M' as const })), load: { changedCells: [] } })).toEqual(['4 projects change size']);
    expect(settingsSentences(null)).toEqual([]);
  });
});

describe('goals', () => {
  const colour = (index: number): string => GOAL_PALETTE[index]?.color ?? '';
  it('UI-919 [unit] a new goal takes the first palette colour no goal in use has, whatever the case it is stored in, else the next of the cycle', () => {
    const three = [0, 1, 2].map((index) => goal(`g${index}`, index, colour(index).toUpperCase()));
    expect(nextGoalColour(three)).toBe(colour(3));
    expect(nextGoalColour([goal('g0', 0, colour(0), true)])).toBe(colour(0)); // an archived goal frees its colour
    expect(nextGoalColour(GOAL_PALETTE.map((entry, index) => goal(`g${index}`, index, entry.color)))).toBe(colour(0));
    expect(nextGoalColour([])).toBe(colour(0));
  });
  it('OWN-D111 [unit] every palette colour has a name; a custom one is read by its value, checked for contrast and never refused for it', () => {
    expect(new Set(GOAL_PALETTE.map((entry) => entry.name)).size).toBe(7);
    expect(colourName(colour(5).toUpperCase())).toBe('Dark green');
    const custom = ['#', '123', 'ABC'].join('');
    expect(colourName(custom)).toBe(custom.toLowerCase());
    expect(parseColour(custom.slice(1))).toEqual({ ok: true, value: custom.toLowerCase() });
    expect(parseColour('blue').ok).toBe(false);
    expect(contrastText('blue')).toBeNull();
    expect(contrastText(custom)?.low).toBe(false);
    expect(contrastText(['#', 'ffff', '00'].join(''))).toMatchObject({ low: true });
    expect(contrastWithSurface(SURFACE)).toBe(1);
    expect(readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8')).toContain(`--pp-surface: ${SURFACE};`);
  });
  it('OWN-D111 [unit] a new place moves the others and names every goal, archived ones too', () => {
    const rows = [goal('c', 2, colour(2), true), goal('a', 0, colour(0)), goal('b', 1, colour(1))];
    expect(movedOrder(rows, 'c', 1)).toEqual(['c', 'a', 'b']);
    expect(movedOrder(rows, 'a', 3)).toEqual(['b', 'c', 'a']);
    expect(parsePlace('4', 3)).toEqual({ ok: false, error: 'The order is a whole number from 1 to 3.' });
    expect(parsePlace('2', 3)).toEqual({ ok: true, value: 2 });
  });
  it('a goal needs a name and a colour', () => {
    expect(validateGoal({ name: ' ', outcome: '', color: 'x' })).toEqual({ name: 'Enter a name.', color: 'A colour is # and six digits or letters a to f.' });
  });
});

describe('refusals', () => {
  it('OWN-D111 [unit] a taken name is said at the name; a conflict in a dialog says how to keep the values', () => {
    expect(referenceFailure(refusal(409, { code: 'duplicate', detail: 'x' }), 'goal', 'save', ['name'])).toMatchObject({ message: '', fields: { name: 'This name is already used.' }, conflict: false });
    const conflict = refusal(409, { code: 'version_conflict', detail: 'x', current: { name: 'Theirs' } });
    expect(dialogFailure(conflict, 'goal', 'save', ['name'])).toMatchObject({ message: KEEP_OR_CANCEL, conflict: true, current: { name: 'Theirs' } });
    expect(clickFailure(conflict, 'goal')).toContain('try again');
  });
  it('OWN-D111 [unit] a delete refused as in use says how many projects and names up to three', () => {
    const used = (count: number, names: string[]) => refusal(409, { code: 'in_use', detail: 'x', referenceCount: count, references: names.map((title) => ({ entityType: 'projects', id: 'p', title })) });
    expect(inUseText(used(1, ['alpha']), 'goal')).toBe('1 project uses this goal: alpha. It was not deleted.');
    expect(inUseText(used(5, ['a', 'b', 'c', 'd', 'e']), 'group')).toBe('5 projects use this group: a, b, c and 2 more. It was not deleted.');
    expect(inUseText(refusal(409, { code: 'version_conflict' }), 'goal')).toBeNull();
  });
  it('OWN-D111 [unit] Keep mine sends what was typed again; it does nothing outside a conflict', () => {
    expect(editReducer({ mode: 'conflict', draft: 'mine', message: 'm' }, { type: 'keep' })).toEqual({ mode: 'saving', draft: 'mine' });
    expect(editReducer({ mode: 'view' }, { type: 'keep' })).toEqual({ mode: 'view' });
  });
});

describe('calendar windows', () => {
  const values = (over: Partial<WindowValues> = {}): WindowValues => ({ ...EMPTY_WINDOW, name: 'Freeze', start: '12/21/26', finish: '1/1/27', ...over }) as WindowValues;
  it('OWN-D111 [unit] needs a name, two real days in order, and a project when it applies to selected ones', () => {
    expect(validateWindow(values(), DATES)).toEqual({});
    expect(validateWindow(values({ name: '', start: 'soon', finish: '' }), DATES)).toMatchObject({ name: 'Enter a name.', finish: 'Required' });
    expect(validateWindow(values({ finish: '12/20/26' }), DATES)).toEqual({ finish: LAST_BEFORE_FIRST });
    expect(validateWindow(values({ scope: 'projects' }), DATES)).toEqual({ projectIds: 'Choose at least one project.' });
  });
  it('OWN-D111 [unit] sends what the form holds, and on an edit only what differs', () => {
    expect(windowBody(values({ start: '+2w', finish: '+3w', scope: 'all', projectIds: 'prj_1' }), DATES)).toMatchObject({ start: '2026-12-18', finish: '2026-12-25', projectIds: [], description: null, blocksMilestones: true });
    expect(windowPatch(FREEZE, windowBody(windowValues(FREEZE), DATES, FREEZE))).toEqual({});
    expect(windowPatch(FREEZE, windowBody({ ...windowValues(FREEZE), finish: '1/4/27' } as WindowValues, DATES, FREEZE))).toEqual({ finish: '2027-01-04' });
  });
  it('OWN-D111 [unit] a new type brings the server\'s own default for noting milestones', () => {
    for (const kind of WINDOW_KINDS) expect(warnsByDefault(kind)).toBe(blocksByDefault(kind));
    expect(settleWindow(values({ kind: 'cycle' }), 'kind').warns).toBe('no');
    expect(settleWindow(values({ kind: 'cycle', warns: 'yes' }), 'name').warns).toBe('yes');
  });
  it('OWN-D111 [unit] the preview says which schedule notes come and go and what follows the window', () => {
    const note = (text: string) => ({ text }) as never;
    expect(windowSentences({ sideEffects: [{ entity: 'dependencies', id: 'd' }] as never, impact: { scheduleNotes: { added: [note('Go-live on 2026-12-24 falls in Year-end freeze.')], removed: [note('x')] } } })).toEqual(['New schedule note: Go-live on 12/24/26 falls in Year-end freeze', '1 schedule note goes away', '1 dependency changes with it']);
    expect(windowSentences({ sideEffects: [], impact: null })).toEqual([]);
  });
  it('OWN-D99 [unit] the twelve built-in holidays of this year and the next, on the days they are observed', () => {
    const days = builtInHolidays('2026-12-04');
    expect(new Set(days.map((day) => day.name)).size).toBe(12);
    expect(days).toContainEqual({ date: '2026-07-03', name: 'Independence Day' });
    expect(builtInHolidays('')).toEqual([]);
  });
});

describe('lists', () => {
  it('OWN-D119, OWN-D131-AC-02 [unit] the projects are listed by title, then key, with the name of their group; Projects is the section after Goals', () => {
    const row = (key: string, title: string, groupId: string | null = null, lifecycle = 'active', archived = false) => ({ id: `prj_${key}`, key, title, groupId, lifecycle: lifecycle as 'active', version: 3, archived });
    const rows = projectRows([row('b', 'Same'), row('z', 'alpha', 'grp_1', 'complete'), row('a', 'Same'), row('c', 'Beta', 'grp_gone')], [{ id: 'grp_1', name: 'Platform' }]);
    expect(rows.map((one) => [one.key, one.groupName])).toEqual([['z', 'Platform'], ['c', null], ['a', null], ['b', null]]);
    expect(rows[0]).toMatchObject({ id: 'prj_z', title: 'alpha', lifecycle: 'complete' });
    expect(SECTIONS.map((section) => section.id)).toEqual(['general', 'goals', 'projects', 'groups', 'events', 'trash', 'system']); // System: OWN-D158
  });
  it('OWN-D148-AC-11 [unit] the Show filter of Settings, Projects: all, in the app, archived, with what each says when it leaves nothing; the words of the Archive dialog and of a refused unarchive', () => {
    const row = (key: string, archived: boolean) => ({ id: `prj_${key}`, key, title: key.toUpperCase(), groupId: null, lifecycle: 'active' as const, version: 2, archived });
    const rows = projectRows([row('a', false), row('b', true), row('c', false)], []);
    expect(rows.map((one) => [one.key, one.archived, one.version])).toEqual([['a', false, 2], ['b', true, 2], ['c', false, 2]]);
    expect(PROJECT_SHOW.map((option) => [option.value, option.label])).toEqual([['all', 'All'], ['app', 'In the app'], ['archived', 'Archived']]);
    expect(shownProjects(rows, 'all').map((one) => one.key)).toEqual(['a', 'b', 'c']);
    expect(shownProjects(rows, 'app').map((one) => one.key)).toEqual(['a', 'c']);
    expect(shownProjects(rows, 'archived').map((one) => one.key)).toEqual(['b']);
    expect([countShown(3, 3, 'all'), countShown(2, 3, 'app'), countShown(1, 3, 'archived'), countShown(1, 1, 'all')]).toEqual(['3 projects', '2 of 3 projects', '1 of 3 projects', '1 project']);
    expect(NONE_SHOWN).toEqual({ all: 'No projects yet', app: 'Every project is archived', archived: 'No project is archived' });
    expect(archiveWaiting([])).toBeNull();
    expect(archiveWaiting([{ code: 'project.has_dependents', params: { count: 1, dependents: 'Beta Migration ("Alpha Upgrade")' } }])).toBe('1 open dependency of another project waits on it: Beta Migration ("Alpha Upgrade"). It stays open and unresolved, and will point at a project that is no longer in the plan.');
    expect(archiveWaiting([{ code: 'project.has_dependents', params: { count: 2, dependents: 'Beta Migration ("A"), Restricted project' } }])).toBe('2 open dependencies of other projects wait on it: Beta Migration ("A"), Restricted project. They stay open and unresolved, and will point at a project that is no longer in the plan.');
    expect(archiveFailure(new ApiError(403, { code: 'forbidden' }, null, null), 'unarchive')).toBe('Only the owner can unarchive a project.');
    expect(archiveFailure(new ApiError(422, { code: 'validation', errors: [{ source: 'body', path: '/operations/0/data/title', code: 'project.plan_name_duplicate', message: 'x' }] }, null, null), 'unarchive')).toBe('Another project in the plan now has the same name. Rename that project, then unarchive this one.');
    expect(ARCHIVE_LEAVES).toContain('every screen but this one');
    expect(ARCHIVE_WORK).toBe('Its work no longer counts toward anyone’s load, and its dates and milestones leave the Roadmap, Quarters and the trackers.');
    expect(ARCHIVE_KEPT).toContain('Nothing is deleted or changed');
  });
  it('OWN-D111 [unit] a list is read to its last page; the trash shows the newest first', async () => {
    const asked: (string | undefined)[] = [];
    const rows = await everyRow((cursor) => { asked.push(cursor); return Promise.resolve(cursor === undefined ? { data: [1, 2], page: { hasMore: true, nextCursor: 'c1' } } : { data: [3], page: { hasMore: false, nextCursor: null } }); });
    expect(rows).toEqual([1, 2, 3]);
    expect(asked).toEqual([undefined, 'c1']);
    expect(trashOrder([{ id: '1', version: 2, kind: 'project', name: 'Old', deletedAt: '2026-12-01T00:00:00Z' }, { id: '2', version: 2, kind: 'person', name: 'New', deletedAt: '2026-12-03T00:00:00Z' }]).map((row) => row.name)).toEqual(['New', 'Old']);
  });
});

describe('the toast of an unarchive (OWN-D178)', () => {
  it('OWN-D178-AC-07 [unit] only a project whose status is of the plan is back in the plan; a closed one is said to be closed still', () => {
    const said = (lifecycle: string) => unarchivedText({ title: 'Larch', lifecycle });
    for (const lifecycle of ['proposed', 'active', 'paused']) expect(said(lifecycle)).toBe('Project "Larch" unarchived. It is back in the plan.');
    expect(said('cancelled')).toBe('Project "Larch" unarchived. It is still cancelled, so it is not in the plan.');
    expect(said('deferred')).toBe('Project "Larch" unarchived. It is still deferred, so it is not in the plan.');
    expect(said('complete')).toBe('Project "Larch" unarchived. It is still complete, so it is not in the plan.');
  });
});
