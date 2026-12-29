import { describe, expect, it } from 'vitest';
import { PERIODS, PERIOD_LABEL, inPeriod, nextMilestoneCell, nextMilestoneLate, remainingText, nextMilestoneText, parsePeriod, periodEnd, cutNote, lastPageCut, parseCollapsed, toggleCollapsed, orderRows, groupName, DEFAULT_COLUMNS, LEGACY_COLUMNS, NO_GROUP, deadlineChip, deadlineText, effectiveColumns, endText, groupKeysOf, groupOrder, matchesListFilters, fromListedRow, peopleText, parseColumns, parseFlags, parseGroupBy, parseSort, requestPlan, scopeChipText, scopeText, sortValueOf, statusLabelOf } from './projects.ts';
import type { ProjectRow, Schedule } from './projects.ts';
import { MAX_PAGES } from './queries.ts';
import { SEEN_MARGIN, cameIntoView } from './useSeen.ts';
import { effort } from '../project/project.ts';
import { rowClickOpens } from '../../components/DataTable.tsx';

const schedule = (patch: Partial<Schedule> = {}): Schedule => ({
  anchor: null, doneDays: null, driver: 'effort', durationWorkingDays: 10, effortFinish: null, finish: '2027-02-24', finishSource: 'calculated',
  governingDeadline: null, lastMilestoneDate: null, lastMilestoneId: null, lastWaitEnd: null, waitDays: 0, missing: [], ratePerDay: 0.56,
  remainingDays: 10, sizeBand: 'S', sizeDays: 10, sizeSource: 'entered', start: '2027-02-01', state: 'scheduled', ...patch,
});
const row = (patch: Partial<ProjectRow> = {}): ProjectRow => ({
  id: 'p1', key: 'alpha', title: 'Alpha', planTitle: null, groupId: null, groupName: null, goalIds: [], type: 'work', lifecycle: 'active', health: 'on-track',
  statusLabel: 'Active', startDate: '2027-02-01', version: 1, finishDate: null, sizeDays: null, remainingDays: null, schedule: schedule(), who: [], people: [], nextMilestone: null, deadlines: 1, dependenciesOpen: 0, noteCount: 0,
  tags: [], epic: null, updatedAt: '2026-12-01T00:00:00.000Z', allocations: null, ...patch,
});
const filters = (patch: Partial<{ goal: string[]; person: string[]; group: string[]; lifecycle: string[]; q: string }> = {}) => ({ goal: [], person: [], group: [], lifecycle: [], q: '', ...patch });

describe('projects module (UI-300, UI-304, UI 4.3)', () => {
  it('maps the legacy status (DM-026)', () => {
    expect(statusLabelOf('complete', 'on-track')).toBe('Complete');
    expect(statusLabelOf('paused', 'at-risk')).toBe('Paused');
    expect(statusLabelOf('active', 'at-risk')).toBe('At risk');
    expect(statusLabelOf('active', 'off-track')).toBe('At risk');
    expect(statusLabelOf('proposed', 'on-track')).toBe('Active');
    expect(statusLabelOf('deferred', 'on-track')).toBe('Deferred');
    expect(statusLabelOf('cancelled', 'on-track')).toBe('Cancelled');
  });

  it('keeps the two presets exactly as UI-300 lists them', () => {
    expect(LEGACY_COLUMNS).toEqual(['title', 'status', 'start', 'end', 'deadline', 'scope', 'rate']);
    expect([...DEFAULT_COLUMNS, ...LEGACY_COLUMNS]).not.toContain('rank'); // OWN-D24: no rank column
    expect(effectiveColumns('legacy', ['key'], ['tags'])).toEqual([...LEGACY_COLUMNS]); // the preset ignores cols
    expect(effectiveColumns('default', null, null)).toEqual([...DEFAULT_COLUMNS]);
    expect(effectiveColumns('default', ['updated', 'rank' as never], ['key'])).toEqual(['updated']); // a stored `rank` column is ignored (OWN-D24); // URL beats storage, catalogue order
    expect(effectiveColumns('default', null, ['title', 'key'])).toEqual(['title', 'key']);
    expect(parseColumns('title,nonsense,title,key')).toEqual(['title', 'key']);
    expect(parseColumns('nonsense')).toBeNull();
    expect(parseColumns(null)).toBeNull();
  });

  it('OWN-D102-AC-01 [unit] Home View: Now keeps the projects under way today; This week and This month add those that start by the end of the week (Sunday) or month; no start date and closed projects are left out', () => {
    const today = '2026-12-26'; // a Saturday
    const row = (startDate: string | null, finish: string | null, lifecycle = 'active') => ({ startDate, lifecycle, schedule: finish === null ? null : ({ finish } as never) });
    expect(parsePeriod(null)).toBe('now');
    expect(parsePeriod('week')).toBe('week');
    expect(parsePeriod('x')).toBe('now');
    expect(periodEnd('now', today)).toBe('2026-12-26');
    expect(periodEnd('week', today)).toBe('2026-12-27');
    expect(periodEnd('month', today)).toBe('2026-12-31');
    expect(parsePeriod('sprint')).toBe('sprint');
    expect(periodEnd('sprint', today)).toBe('2027-01-03'); // OWN-D103: this week and the next
    expect(inPeriod(row('2026-12-30', '2027-02-01'), 'sprint', today)).toBe(true);
    expect(inPeriod(row('2027-01-04', '2027-02-01'), 'sprint', today)).toBe(false);
    expect(PERIODS).toEqual(['now', 'week', 'sprint', 'month']);
    expect(inPeriod(row('2026-12-01', '2027-02-01'), 'now', today)).toBe(true); // under way
    expect(inPeriod(row('2026-12-26', '2026-12-26'), 'now', today)).toBe(true); // starts and ends today
    expect(inPeriod(row('2026-11-01', '2026-12-25'), 'month', today)).toBe(false); // finished
    expect(inPeriod(row('2026-12-27', '2027-02-01'), 'now', today)).toBe(false);
    expect(inPeriod(row('2026-12-27', '2027-02-01'), 'week', today)).toBe(true);
    expect(inPeriod(row('2026-12-30', '2027-02-01'), 'week', today)).toBe(false);
    expect(inPeriod(row('2026-12-30', '2027-02-01'), 'month', today)).toBe(true);
    expect(inPeriod(row('2027-01-04', '2027-02-01'), 'month', today)).toBe(false);
    expect(inPeriod(row(null, null), 'month', today)).toBe(false); // no start date
    expect(inPeriod(row('2026-12-01', null), 'now', today)).toBe(true); // End date not known
    expect(inPeriod(row('2026-12-01', '2027-02-01', 'complete'), 'now', today)).toBe(false);
  });

  it('OWN-D102 [unit] the week runs Monday to Sunday and the month to its last day, at their edges and over a year end', () => {
    expect(periodEnd('week', '2026-11-30')).toBe('2026-12-06'); // a Monday: its own week
    expect(periodEnd('week', '2026-12-06')).toBe('2026-12-06'); // a Sunday ends its week
    expect(periodEnd('week', '2026-12-07')).toBe('2026-12-13');
    expect(periodEnd('week', '2026-12-31')).toBe('2027-01-03'); // a week may pass the month end
    expect(periodEnd('month', '2026-12-31')).toBe('2026-12-31');
    expect(periodEnd('month', '2027-02-01')).toBe('2027-02-28');
    expect(periodEnd('month', '2028-02-10')).toBe('2028-02-29');
  });

  it('OWN-D103 [unit] This sprint is this week and the next, to the Sunday, from any day of the week; it sits between This week and This month', () => {
    expect(PERIODS.map((value) => PERIOD_LABEL[value])).toEqual(['Now', 'This week', 'This sprint', 'This month']);
    for (const today of ['2026-11-30', '2026-12-04', '2026-12-06']) expect(periodEnd('sprint', today), today).toBe('2026-12-13');
    expect(periodEnd('sprint', '2026-12-07')).toBe('2026-12-20');
  });

  it('OWN-D102 [unit] no period lists a finished, closed or undated project; the last day of a project and of a period both count', () => {
    const today = '2026-12-04';
    const plan = (startDate: string | null, finish: string | null, lifecycle = 'active') => row({ startDate, lifecycle, schedule: schedule({ finish }) });
    for (const period of PERIODS) {
      expect(inPeriod(plan('2026-11-02', today), period, today), period).toBe(true); // ends today
      expect(inPeriod(plan('2026-11-02', '2026-12-03'), period, today), period).toBe(false);
      expect(inPeriod(plan(null, '2027-01-29'), period, today), period).toBe(false);
      expect(inPeriod(plan(periodEnd(period, today), null), period, today), period).toBe(true); // starts on the period's last day
      for (const closed of ['complete', 'deferred', 'cancelled']) expect(inPeriod(plan('2026-11-02', '2027-01-29', closed), period, today), `${period} ${closed}`).toBe(false);
      for (const open of ['proposed', 'paused']) expect(inPeriod(plan('2026-11-02', '2027-01-29', open), period, today), `${period} ${open}`).toBe(true);
    }
  });

  it('OWN-D108 [unit] the next milestone: the table writes "Calculated" before a calculated date, the plain form (Home\'s cards) does not; an entered date reads the same in both', () => {
    const next = (calculated: boolean) => row({ nextMilestone: { name: 'Design agreed', date: '2027-02-17', calculated } as ProjectRow['nextMilestone'] });
    expect(nextMilestoneText(next(true))).toBe('Design agreed, Calculated 2/17/27');
    expect(nextMilestoneText(next(true), { plain: true })).toBe('Design agreed, 2/17/27');
    expect(nextMilestoneText(next(false))).toBe('Design agreed, 2/17/27');
    expect(nextMilestoneText(next(false), { plain: true })).toBe('Design agreed, 2/17/27');
    expect(nextMilestoneText(row())).toBe('—');
    // OWN-D168: late by the server's today, entered or calculated, as in the expanded card; not on the day itself, nor while today is unknown
    for (const calculated of [true, false]) expect(['2027-02-20', '2027-02-18', '2027-02-17', undefined].map((today) => nextMilestoneLate(next(calculated), today))).toEqual(['Late 3 days', 'Late 1 day', null, null]);
    expect(nextMilestoneLate(row(), '2027-02-20')).toBeNull();
    // OWN-D178-AC-11: the table's cell starts with it
    expect(nextMilestoneCell(next(false), '2027-02-20')).toBe('Late 3 days · Design agreed, 2/17/27');
    expect(nextMilestoneCell(next(true), '2027-02-20')).toBe('Late 3 days · Design agreed, Calculated 2/17/27');
    expect([nextMilestoneCell(next(false), '2027-02-17'), nextMilestoneCell(next(false), undefined), nextMilestoneCell(row(), '2027-02-20')]).toEqual(['Design agreed, 2/17/27', 'Design agreed, 2/17/27', '—']);
  });

  it('OWN-D178-AC-11 [unit] the Remaining cell of a completed project is empty and sorts with the empty ones; the Scope stays; an open project keeps its figure', () => {
    const of = (lifecycle: string) => row({ lifecycle, schedule: { ...schedule(), sizeDays: 5, remainingDays: 4 } as ProjectRow['schedule'] });
    const units = { units: 'days', hoursPerDay: 7.5 } as const;
    expect([remainingText(of('active'), units), sortValueOf('remaining', of('active'), new Map())]).toEqual(['4 d', 4]);
    expect([remainingText(of('complete'), units), sortValueOf('remaining', of('complete'), new Map())]).toEqual(['—', null]);
    expect(scopeText(of('complete'), units)).toContain('5 d');
  });

  it('OWN-D101-AC-01 [unit] parses sort and group-by with the view-dependent default; Home starts ungrouped', () => {
    expect(parseSort('-end', ['end', 'title'])).toEqual({ key: 'end', direction: 'desc' });
    expect(parseSort('end', ['title'])).toBeNull();
    expect(parseGroupBy(null, 'cards')).toBe('group');
    expect(parseGroupBy(null, 'cards', true)).toBe('none'); // OWN-D101: Home starts ungrouped
    expect(parseGroupBy('group', 'cards', true)).toBe('group');
    expect(parseGroupBy(null, 'table')).toBe('none');
    expect(parseGroupBy('goal', 'table')).toBe('goal');
    expect(parseGroupBy('x', 'table')).toBe('none');
  });

  it('words End date, Deadline and Scope as UI-300 says', () => {
    expect(endText(row())).toEqual({ text: '2/24/27', tag: 'calculated' });
    expect(endText(row({ schedule: schedule({ state: 'unscheduled', missing: ['start', 'size'] }) })).text).toBe('No schedule (needs a start date, a size)');
    expect(endText(row({ schedule: schedule({ state: 'beyond-horizon', finish: null }) })).text).toBe('Beyond the planning horizon');
    expect(endText(row({ schedule: null }))).toEqual({ text: '—', tag: null });
    expect(deadlineText(row({ schedule: schedule({ governingDeadline: { date: '2027-03-31', milestoneId: 'm', type: 'hard' } }) }))).toBe('⚑ 3/31/27 Hard');
    expect(deadlineText(row({ deadlines: 3, schedule: schedule({ governingDeadline: { date: '2027-03-31', milestoneId: 'm', type: null } }) }))).toBe('⚑ 3/31/27 type not set +2');
    expect(deadlineChip(row({ schedule: schedule({ governingDeadline: { date: '2027-03-31', milestoneId: 'm', type: 'soft' } }) }))).toEqual({ text: '⚑ Soft deadline 3/31/27', kind: 'soft' });
    expect(deadlineChip(row())).toBeNull();
    const days = { units: 'days', hoursPerDay: 7.5 } as const;
    expect(scopeText(row(), days)).toBe('10 d S');
    expect(scopeText(row(), { units: 'hours', hoursPerDay: 7.5 })).toBe('75 h S');
    expect(scopeText(row({ type: 'event' }), days)).toBe('—');
    expect(scopeChipText(row(), days)).toBe('S · 10 days');
    expect(scopeChipText(row({ type: 'event' }), days)).toBeNull();
  });

  it('groups: Group by first appearance, Goal by sortOrder with a multi-goal project under each, Lifecycle in its own order', () => {
    const rows = [
      row({ id: '1', groupId: 'g2', groupName: 'Two', goalIds: ['b', 'a'] }),
      row({ id: '2', goalIds: [] }),
      row({ id: '3', groupId: 'g1', groupName: 'One', goalIds: ['a'], lifecycle: 'paused' }),
    ];
    const context = { goals: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] };
    expect(groupOrder(rows, 'group', context)).toEqual(['g2', NO_GROUP, 'g1']);
    expect(groupOrder(rows, 'goal', context)).toEqual(['a', 'b', NO_GROUP]);
    expect(groupKeysOf(rows[0] as ProjectRow, 'goal')).toEqual(['b', 'a']);
    expect(groupKeysOf(rows[1] as ProjectRow, 'goal')).toEqual([NO_GROUP]);
    expect(groupOrder(rows, 'lifecycle', context)).toEqual(['active', 'paused']);
    expect(groupOrder(rows, 'none', context)).toEqual(['all']);
  });

  it('sorts with empty values last: an event and an unscheduled project have no End date or Scope to sort by', () => {
    const names = new Map<string, string>();
    expect(sortValueOf('end', row(), names)).toBe('2027-02-24');
    expect(sortValueOf('end', row({ schedule: schedule({ state: 'unscheduled' }) }), names)).toBeNull();
    expect(sortValueOf('scope', row({ type: 'event' }), names)).toBeNull();
  });

  it('OWN-D117 [unit] `closed=1` counts on Projects only: Home ignores it and reads no closed project', () => {
    const url = new URLSearchParams('closed=1');
    expect(parseFlags(url, false)).toEqual({ closed: true });
    expect(parseFlags(url, true)).toEqual({ closed: false });
    expect(parseFlags(new URLSearchParams(), false)).toEqual({ closed: false });
    expect(requestPlan(filters(), parseFlags(url, true)).list).toBeNull();
  });
  it('plans the reads: in-plan lifecycles go to plan.projects, the chips and closed values to projects.list (inPlan=false)', () => {
    expect(requestPlan(filters(), { closed: false })).toEqual({ plan: {}, list: null });
    const closed = requestPlan(filters({ q: 'x' }), { closed: true });
    expect(closed.plan).toEqual({ q: 'x' });
    expect(closed.list).toMatchObject({ inPlan: 'false', lifecycle: 'complete,deferred,cancelled', q: 'x', expand: 'calc,assignments,people,counts', limit: '50' });
    expect(requestPlan(filters(), { closed: false }).list).toBeNull(); // OWN-D22: unranked projects come from plan.projects
    // a Lifecycle filter naming only a closed value asks plan.projects for nothing
    const onlyClosed = requestPlan(filters({ lifecycle: ['complete'] }), { closed: false });
    expect(onlyClosed.plan).toBeNull();
    expect(onlyClosed.list?.lifecycle).toBe('complete');
    const mixed = requestPlan(filters({ lifecycle: ['paused', 'deferred'] }), { closed: false });
    expect(mixed.plan).toEqual({ lifecycle: 'paused' });
    expect(mixed.list?.lifecycle).toBe('deferred');
    // ids go to the server; "none" is applied in the browser
    const ids = requestPlan(filters({ goal: ['g1'], group: ['x'], person: ['p1'] }), { closed: true }).list;
    expect(ids).toMatchObject({ goalId: 'g1', groupId: 'x', personId: 'p1' });
    const none = requestPlan(filters({ goal: ['none', 'g1'], person: ['none'] }), { closed: true }).list;
    expect(none?.goalId).toBeUndefined();
    expect(none?.personId).toBeUndefined();
  });

  it('applies "No goal" and "No one allocated" to projects.list rows in the browser', () => {
    const noGoal = filters({ goal: ['none'] });
    expect(matchesListFilters(row({ goalIds: [] }), noGoal)).toBe(true);
    expect(matchesListFilters(row({ goalIds: ['g1'] }), noGoal)).toBe(false);
    expect(matchesListFilters(row({ goalIds: ['g1'] }), filters({ goal: ['none', 'g1'] }))).toBe(true);
    const noOne = filters({ person: ['none'] });
    expect(matchesListFilters(row({ allocations: [] }), noOne)).toBe(true);
    expect(matchesListFilters(row({ allocations: [{ personId: 'p', allocationPercent: 50 }] }), noOne)).toBe(false);
    expect(matchesListFilters(row({ allocations: [{ personId: 'p', allocationPercent: null }] }), noOne)).toBe(true);
    // OWN-D122: a stakeholder's allocation is none; the person is still listed, by name
    const listed = fromListedRow({ id: 'x', assignments: [{ personId: 'p', allocationPercent: 50 }] } as never, { people: new Map([['p', 'Riley']]), stakeholders: new Set(['p']), groups: new Map() });
    expect(matchesListFilters({ ...listed, goalIds: [] }, noOne)).toBe(true);
    expect(peopleText(listed)).toBe('Riley');
    expect(matchesListFilters(row(), filters())).toBe(true);
  });
});

describe('every plan project is listed, whatever its rank (OWN-D22, OWN-D24)', () => {
  it('the default request reads every plan project from plan.projects and nothing from projects.list', () => {
    expect(requestPlan(filters(), { closed: false })).toEqual({ plan: {}, list: null });
  });
  it('under group headings the plan rows keep the server order (grouped), then the closed ones by start date; everywhere else every row is by start date, no start date last, then key (OWN-D24)', () => {
    const plan = [row({ key: 'b', startDate: '2027-03-01' }), row({ key: 'a', startDate: '2027-05-01' }), row({ key: 'c-new', startDate: null })];
    const listed = [row({ key: 'z-closed', startDate: '2027-01-01', lifecycle: 'complete' }), row({ key: 'y-closed', startDate: '2026-01-01', lifecycle: 'complete' })];
    expect(orderRows(plan, listed, 'group').map((r) => r.key)).toEqual(['b', 'a', 'c-new', 'y-closed', 'z-closed']);
    expect(orderRows(plan, listed, 'none').map((r) => r.key)).toEqual(['y-closed', 'z-closed', 'b', 'a', 'c-new']);
    expect(orderRows(plan, [], 'goal').map((r) => r.key)).toEqual(['b', 'a', 'c-new']);
    expect(orderRows([row({ key: 'k2', startDate: null }), row({ key: 'k1', startDate: null })], [], 'lifecycle').map((r) => r.key)).toEqual(['k1', 'k2']);
  });
  it('with Group by None every row sits under one "All projects" section', () => {
    const context = { goals: [] };
    const rows = [row({ key: 'a' }), row({ key: 'b' })];
    expect(groupOrder(rows, 'none', context)).toEqual(['all']);
    expect(groupName('all', 'none', rows, context)).toBe('All projects');
    expect(groupOrder([], 'none', context)).toEqual(['all']);
  });
});

describe('UC-45 a cut list says so, collapsed groups are in the URL, one formatter for days', () => {
  it('UC-45-AC-01 [unit] the closed projects stop at the page cap: the list is marked cut only when the server still had rows, and the page says how many are listed', () => {
    expect(lastPageCut(9, MAX_PAGES, { hasMore: true, nextCursor: 'c' })).toBe(true); // the tenth page, and more behind it
    expect(lastPageCut(9, MAX_PAGES, { hasMore: false })).toBe(false); // exactly ten pages: whole
    expect(lastPageCut(3, MAX_PAGES, { hasMore: true, nextCursor: 'c' })).toBe(false); // the read goes on
    expect(lastPageCut(9, MAX_PAGES, undefined)).toBe(false);
    expect(cutNote(true, 500)).toBe('Only the first 500 closed projects are listed. Narrow the filters to find the others.');
    expect(cutNote(false, 500)).toBeNull(); // no note on a whole list
  });
  it('UC-45-AC-01 [unit] collapsing a group writes it to the URL, so a reload keeps it closed; expanding the last one removes the parameter', () => {
    const one = toggleCollapsed(null, 'grp_1');
    expect(one).toBe('grp_1');
    const two = toggleCollapsed(one, '__none__');
    expect(two).toBe('grp_1,__none__');
    expect([...parseCollapsed(two)]).toEqual(['grp_1', '__none__']); // what the page reads back after a reload
    expect(toggleCollapsed(two, 'grp_1')).toBe('__none__');
    expect(toggleCollapsed('__none__', '__none__')).toBeNull();
    expect(parseCollapsed(null).size).toBe(0);
    expect([...parseCollapsed(' a , ,b ')]).toEqual(['a', 'b']);
  });
  it('UC-45-AC-01 [unit] a task\'s days read the same on the card and on the project page: at most two decimals, hours with the preference', () => {
    const days = { units: 'days' as const, hoursPerDay: 7.5 };
    const hours = { units: 'hours' as const, hoursPerDay: 7.5 };
    // both screens call `effort` (the card used to print the stored number, `1.3333333 d`)
    expect(effort(1.3333333, days)).toBe('1.33 d');
    expect(effort(2, days)).toBe('2 d');
    expect(effort(0.1 + 0.2, days)).toBe('0.3 d');
    expect(effort(1.3333333, hours)).toBe('10 h');
  });
});

describe('UC-44 rows, drags and card bodies', () => {
  const selection = (text: string, inRow: boolean) => ({ isCollapsed: text === '', toString: () => text, containsNode: () => inRow });
  const row = {} as Node;
  it('UC-44-AC-01 [unit] a click that ends a text selection in the row does not open the project; a plain click does; a click on a link is the link\'s', () => {
    expect(rowClickOpens(false, selection('Alpha Upgrade', true), row)).toBe(false); // dragged across the title to copy it
    expect(rowClickOpens(false, selection('', false), row)).toBe(true);
    expect(rowClickOpens(false, null, row)).toBe(true);
    expect(rowClickOpens(true, selection('', false), row)).toBe(false);
    expect(rowClickOpens(false, selection('   ', true), row)).toBe(true); // nothing worth copying
    expect(rowClickOpens(false, selection('text elsewhere on the page', false), row)).toBe(true); // a selection outside the row is not this click's
    expect(rowClickOpens(false, { isCollapsed: false, toString: () => 'x' }, row)).toBe(false); // no `containsNode`: stay
  });
  it('UC-44-AC-01 [unit] an expanded card reads its body only once it has come near the viewport (Expand all on 150 projects sends requests for the cards on screen)', () => {
    expect(cameIntoView([{ isIntersecting: false }, { isIntersecting: false }])).toBe(false);
    expect(cameIntoView([{ isIntersecting: false }, { isIntersecting: true }])).toBe(true);
    expect(cameIntoView([])).toBe(false);
    expect(SEEN_MARGIN).toBe('300px 0px');
  });
});
