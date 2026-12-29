import { describe, expect, it } from 'vitest';
import { neededBy, DASH, FROM_TODAY, ROW_FLASH_CLASS, ROW_FLASH_MS, SINCE_START, bandBounds, canonicalProjectHref, waitDaysInAll, datedRows, jiraIssueUrl, jiraSearchUrl, jumpToRow, pageRowId, projectRowHref, rowHashTarget, datedWhen, deadlineChipText, drawerEnd, drawerPeople, drawerScope, durationText, endCell, footerText, headerEnd, headerScope, milestoneOrder, peopleText, peopleCell, personLine, projectNotes, scopeCell, taskGroups, taskSummary, waitLabel, waitRows, waitSummary, withDrawer } from './project.ts';
import { weekdayDate } from '../../dates.ts';
import type { Dependency, Milestone, PersonInfo, Sizing, Task, TrackerRow } from './project.ts';

type Schedule = NonNullable<Sizing['schedule']>;
const schedule = (patch: Partial<Schedule> = {}): Schedule => ({
  anchor: '2027-02-01', doneDays: 0, driver: 'effort', durationWorkingDays: 18, effortFinish: '2027-02-24', finish: '2027-02-24', finishSource: 'calculated',
  governingDeadline: { date: '2027-03-31', milestoneId: 'm9', type: 'hard' }, lastMilestoneDate: '2027-02-24', lastMilestoneId: 'm2', lastWaitEnd: null, waitDays: 0,
  missing: [], ratePerDay: 0.56, remainingDays: 10, sizeBand: 'S', sizeDays: 10, sizeSource: 'entered', start: '2027-02-01', state: 'scheduled', ...patch,
});
const assignment = (patch: Partial<Sizing['assignments'][number]> = {}): Sizing['assignments'][number] => ({
  assignmentId: 'a1', assignmentVersion: 1, personId: 'p1', name: 'Avery', kind: 'team', allocationPercent: 50, availability: 80, availabilitySet: true, ratePerDay: 0.4, activeOnAnchor: true, ...patch,
});
const sizing = (patch: Partial<Sizing> = {}): Sizing => ({
  projectId: 'prj', projectVersion: 1, type: 'work', lifecycle: 'active', closure: null, schedule: schedule(), referenceDay: '2027-02-01', rateChangesOn: null, enteredSizeDays: 10, enteredRemainingDays: null,
  remainingAsOf: null, taskSum: null, tasks: [], assignments: [assignment()], waits: [], missing: [], bands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }], milestones: [], ...patch,
});
const days = { units: 'days' as const, hoursPerDay: 7.5 };
const hours = { units: 'hours' as const, hoursPerDay: 7.5 };
const people = new Map<string, PersonInfo>([['p1', { name: 'Avery', kind: 'team' }], ['p2', { name: 'Quinn', kind: 'placeholder' }]]);
const facts = { milestones: [{ id: 'm2', name: 'Go-live', kind: 'milestone' as const }, { id: 'm9', name: 'Vendor support ends', kind: 'deadline' as const }], workDoneNotClosed: false };

describe('dates', () => {
  it('writes the weekday from the engine, never from a Date', () => {
    expect(weekdayDate('2027-02-24')).toBe('Wed 2/24/27');
    expect(weekdayDate('2027-02-01')).toBe('Mon 2/1/27');
  });
});

describe('Scope row (UI-367)', () => {
  it('reads "10 days of work, 10 remaining" with the band and its tooltip, in hours when the toggle says so', () => {
    const cell = scopeCell(sizing(), days);
    expect(cell).toMatchObject({ now: '10 days of work, 10 remaining', band: { size: 'S', tip: 'Up to 15 days' }, how: 'Size entered for the project', link: { target: 'scope', label: 'Scope →' } });
    expect(scopeCell(sizing(), hours).now).toBe('75 hours of work, 75 remaining');
    expect(scopeCell(sizing(), hours).band?.tip).toBe('Up to 112.5 hours');
  });
  it('says "1 day of work, 1 remaining" for one day and shows at most two decimals (UI-804)', () => {
    expect(scopeCell(sizing({ schedule: schedule({ sizeDays: 1, remainingDays: 1 }) }), days).now).toBe('1 day of work, 1 remaining');
    expect(scopeCell(sizing({ schedule: schedule({ sizeDays: 2.1333, remainingDays: 2.1333 }) }), days).now).toBe('2.13 days of work, 2.13 remaining');
  });
  it('names the task sum, links to Tasks, and shows only the sub-lines that are true', () => {
    const tasks = [{ taskId: 't1', name: 'a', effortDays: 4, done: false, counted: true, taskVersion: 1 }, { taskId: 't2', name: 'b', effortDays: null, done: false, counted: false, taskVersion: 1 }, { taskId: 't3', name: 'c', effortDays: null, done: false, counted: false, taskVersion: 1 }];
    const cell = scopeCell(sizing({ taskSum: 4, tasks, schedule: schedule({ sizeSource: 'tasks', sizeDays: 4, remainingDays: 4 }), enteredSizeDays: 10 }), days);
    expect(cell.how).toBe('Sum of the task days'); // OWN-D41: the short form
    expect(cell.link).toEqual({ target: 'tasks', label: 'Tasks →' });
    expect(cell.notes).toEqual(['2 tasks are unsized and count 0 days']); // OWN-D50: no 'size entered is not used' note: the entered size is cleared
    // OWN-D50: the project's own size and remaining days are locked fields with the task total
    expect(cell.locked).toEqual({ size: 'From the tasks: 4 days', remaining: 'From the tasks' });
    expect(scopeCell(sizing({ taskSum: null, tasks: [] }), days).locked).toBeNull();
    expect(scopeCell(sizing({ type: 'event', taskSum: 4 }), days).locked).toBeNull();
    expect(scopeCell(sizing({ tasks: tasks.slice(1, 2) }), days).notes).toEqual(['1 task is unsized and counts 0 days']);
    expect(scopeCell(sizing({ remainingAsOf: '2027-02-10' }), days).notes).toEqual(['Remaining work entered on Wed 2/10/27']);
  });
  it('reads "—" and "Not sized yet" with no size, "Not sized: an event is dated by hand" for an event, and has no remaining figure when closed', () => {
    expect(scopeCell(sizing({ schedule: schedule({ sizeSource: 'none', sizeDays: null, remainingDays: null, sizeBand: null }) }), days)).toMatchObject({ now: DASH, how: 'Not sized yet' });
    expect(scopeCell(sizing({ type: 'event' }), days).now).toBe('Not sized: an event is dated by hand');
    expect(scopeCell(sizing({ schedule: null, lifecycle: 'deferred' }), days)).toMatchObject({ now: '10 days of work', how: 'Size entered for the project' });
    expect(scopeCell(sizing({ schedule: null, lifecycle: 'deferred', enteredSizeDays: null }), days).now).toBe(DASH);
  });
});

describe('People row (UI-367, UI-390)', () => {
  it('reads the rate and one line per assignment active on the anchor day', () => {
    const cell = peopleCell(sizing({ assignments: [assignment(), assignment({ assignmentId: 'a2', personId: 'p3', name: 'Devon', allocationPercent: null, availability: 100, availabilitySet: false, ratePerDay: 0 })] }), people);
    expect(cell.now).toBe('0.56 people'); // OWN-D41: a count of people (before: '56% of one full-time person')
    expect(cell.lines.map((l) => `${l.name} Allocation ${l.allocation} × Availability ${l.availability} = ${l.contribution}`)).toEqual([
      'Avery Allocation 50% × Availability 80% = 40%',
      'Devon Allocation — × Availability not set, counted as 100% = —',
    ]);
  });
  it('never shows a floating-point tail and marks a non-team allocation', () => {
    expect(personLine(assignment({ ratePerDay: 0.16000000000000003, allocationPercent: 20 }), people).contribution).toBe('16%');
    expect(personLine(assignment({ personId: 'p2', name: 'Quinn' }), people).notOnTeam).toBe(true);
    expect(personLine(assignment(), people).notOnTeam).toBe(false);
    expect(personLine(assignment(), new Map<string, PersonInfo>([['p1', { name: 'Avery', kind: 'project-manager' }]])).notOnTeam).toBe(false); // OWN-D73: assignable like a team member
    expect(personLine(assignment(), new Map<string, PersonInfo>([['p1', { name: 'Avery', kind: 'consultant' }]])).notOnTeam).toBe(false); // OWN-D122
  });
  it('OWN-D122 [unit] a stakeholder has no capacity and adds nothing, on the page and in the size drawer', () => {
    const row = assignment({ name: 'Riley', kind: 'stakeholder', availability: 0, availabilitySet: false, ratePerDay: 0, activeOnAnchor: false });
    const line = personLine(row, new Map<string, PersonInfo>([['p1', { name: 'Riley', kind: 'stakeholder' }]]));
    expect(line).toMatchObject({ allocation: '50%', availability: 'None', contribution: DASH, notOnTeam: false, stakeholder: true });
    expect(peopleCell(sizing({ assignments: [row] }), people)).toMatchObject({ now: 'No one allocated yet', lines: [] });
    expect(drawerPeople(sizing({ assignments: [row] })).rows).toMatchObject([{ allocation: '50%', availability: 'None', contribution: DASH, note: 'Stakeholder', muted: true }]);
  });
  it('says "No one allocated yet" with no active assignment, omits the rate for an event, reads the rate as a count of people and carries no rate-change note (OWN-D41)', () => {
    expect(peopleCell(sizing({ assignments: [] }), people)).toMatchObject({ now: 'No one allocated yet', lines: [] });
    expect(peopleCell(sizing({ assignments: [assignment({ activeOnAnchor: false })] }), people).now).toBe('No one allocated yet');
    expect(peopleCell(sizing({ type: 'event' }), people).now).toBe('');
    // OWN-D41: "People change on <date>: the rate shown is for <date>" is gone, whatever the server says about a rate change
    const changing = peopleCell(sizing({ rateChangesOn: '2027-02-15' }), people);
    expect(changing).not.toHaveProperty('changeNote');
    expect(changing).not.toHaveProperty('nowTitle');
    expect(JSON.stringify(changing)).not.toMatch(/People change|the rate shown/);
    expect(peopleCell(sizing({ schedule: schedule({ ratePerDay: 1.5 }) }), people).now).toBe('1.5 people');
    // peopleText: the rate rounded to 2 decimals as a count; "1 person" only when it is exactly 1
    expect([1, 1.5, 2, 0.56, 0.996, 1.004, 0.16000000000000003, 0].map(peopleText)).toEqual(['1 person', '1.5 people', '2 people', '0.56 people', '1 person', '1 person', '0.16 people', '0 people']);
  });
});

describe('People row of a closed project (OWN-D165)', () => {
  it('OWN-D165 [unit] says that the people listed are not counted, and "No one allocated yet" only when none is', () => {
    const closed = (assignments: Sizing['assignments'], lifecycle: Sizing['lifecycle'] = 'deferred') => peopleCell(sizing({ lifecycle, schedule: null, assignments }), people);
    expect(closed([assignment({ activeOnAnchor: false })])).toMatchObject({ now: 'Not counted: the project is deferred', lines: [] });
    expect(closed([assignment({ activeOnAnchor: false })], 'cancelled').now).toBe('Not counted: the project is cancelled');
    expect(closed([]).now).toBe('No one allocated yet');
    expect(closed([assignment({ activeOnAnchor: false, allocationPercent: null })]).now).toBe('No one allocated yet');
  });
});

describe('End date row (UI-367)', () => {
  it('reads the calculated finish with its duration, the tag and the deadline date, no margin (OWN-D4)', () => {
    const cell = endCell(sizing(), facts);
    expect(cell.now).toBe('Wed 2/24/27 (starts Mon 2/1/27, 18 working days)');
    expect(cell.tag).toBe('calculated');
    expect(cell.how).toBe('Remaining scope ÷ people, in working days. Deadline Wed 3/31/27'); // OWN-D41: the short form; the panel shows no chip for `calculated`
    expect(cell.links.map((l) => l.label)).toEqual(['Start →']);
  });
  it('holds the date to the last dated milestone and links to the Milestones section', () => {
    const cell = endCell(sizing({ schedule: schedule({ driver: 'milestone', governingDeadline: null }) }), facts);
    expect(cell.how).toBe('Remaining scope ÷ people, in working days. Held to last milestone, Wed 2/24/27'); // OWN-D41: no milestone name (before: ', then held to the last dated milestone, Go-live Wed 2/24/27')
    expect(cell.links.map((l) => l.label)).toEqual(['Start →', 'Milestones →']);
  });
  it('names the deadline and "Latest deadline" with several deadlines, and never says late or to spare (OWN-D4)', () => {
    const one = endCell(sizing({ schedule: schedule({ finish: '2027-04-15' }) }), facts); // finishes after the 2027-03-31 deadline
    expect(one.how).toContain('Deadline Wed 3/31/27');
    expect(one.how).not.toMatch(/\blate\b|to spare|after the deadline/i);
    const many = endCell(sizing(), { ...facts, milestones: [...facts.milestones, { id: 'm10', name: 'Other', kind: 'deadline' as const }] });
    expect(many.how).toContain('Latest deadline Wed 3/31/27');
    expect(many.how).not.toMatch(/late by|to spare/i);
  });
  it('lists what is missing in the order start, scope, people, and does not print a finish', () => {
    const cell = endCell(sizing({ schedule: schedule({ state: 'unscheduled', missing: ['start', 'size', 'allocation'], finish: '2027-06-30' }) }), facts);
    expect(cell.now).toBe('No schedule');
    expect(cell.how).toBe('No schedule: missing start, scope and people');
    expect(cell.missing?.map((m) => `${m.word}:${m.target}`)).toEqual(['start:start', 'scope:scope', 'people:people']);
    expect(endCell(sizing({ schedule: schedule({ state: 'unscheduled', missing: ['allocation'] }) }), facts).how).toBe('No schedule: missing people');
    expect(cell.missing?.map((m) => m.label)).toEqual(['start', 'scope', 'people']);
    expect(cell.missingNote).toBeNull();
  });
  it('says "task days" and points at Plan tasks when the project has tasks and none carries days (OWN-D6)', () => {
    const task = (id: string) => ({ taskId: id, name: id, effortDays: null, done: false, counted: false, taskVersion: 1 });
    const unsized = (count: number, missing: Schedule['missing'] = ['size']) => sizing({
      enteredSizeDays: null, tasks: Array.from({ length: count }, (_, i) => task(`t${i}`)),
      schedule: schedule({ state: 'unscheduled', missing, finish: null, sizeSource: 'none', sizeDays: null, remainingDays: null, sizeBand: null }),
    });
    const cell = endCell(unsized(14), facts);
    expect(cell.how).toBe('No schedule: missing task days');
    expect(cell.missing).toEqual([{ word: 'scope', label: 'task days', target: 'tasks' }]);
    expect(cell.missingNote).toBe('None of the 14 tasks has days yet. Add days to the tasks, or enter a size for the project');
    expect(endCell(unsized(1), facts).missingNote).toContain('Its one task has no days yet');
    expect(endCell(unsized(3, ['start', 'size', 'allocation']), facts).how).toBe('No schedule: missing start, task days and people');
    expect(endCell(unsized(3, ['allocation']), facts).missingNote).toBeNull(); // the scope is not what is missing
    // the same words in the Scope row, the header, the People footer, the size drawer and the Plan tasks summary
    expect(scopeCell(unsized(14), days)).toMatchObject({ now: DASH, how: 'Not sized yet: none of the 14 tasks has days yet', link: { target: 'tasks', label: 'Tasks →' }, notes: ['Scope is the sum of the task days'] });
    expect(headerEnd(unsized(14)).text).toBe('No schedule (missing task days)');
    expect(footerText(unsized(14, ['start', 'size']))).toBe('No schedule: missing start and task days.');
    expect(drawerEnd(unsized(14), facts).missing).toBe('task days');
    expect(taskSummary(unsized(14), days)).toBe('None of the 14 tasks has days yet, so the project has no Scope and no End date. Scope is the sum of the task days.');
    expect(taskSummary(sizing({ tasks: [task('t1')] }), days)).toBe('Its one task has no days yet. The size entered for the project is used instead.');
  });
  it('OWN-D165 [unit] with no work left it says how the date came about, not "Remaining scope ÷ people"', () => {
    const done = (patch: Partial<Schedule> = {}, over: Partial<Sizing> = {}) => endCell(sizing({ schedule: schedule({ remainingDays: 0, doneDays: 10, governingDeadline: null, ...patch }), ...over }), facts).how;
    expect(done()).toBe('No work remains: whole scope ÷ people from the start');
    expect(done({ sizeSource: 'tasks' })).toBe('No work remains: latest finish date of the tasks, else whole scope ÷ people from the start');
    expect(done({}, { assignments: [] })).toBe('No work remains: last working day, no one is allocated');
    expect(done({ sizeDays: 0 })).toBe('No work remains: the Scope is 0 days');
    expect(endCell(sizing({ schedule: schedule({ remainingDays: 0, governingDeadline: null }) }), { ...facts, workDoneNotClosed: true }).how).toBe('No work remains: whole scope ÷ people from the start. Complete the project to record the End date');
    expect(done({ driver: 'milestone' })).toMatch(/^No work remains: .*\. Held to last milestone, Wed 2\/24\/27$/);
  });
  it('covers beyond the horizon, work done not closed, paused, an event, completed, and the closed states', () => {
    expect(endCell(sizing({ schedule: schedule({ state: 'beyond-horizon' }) }), facts)).toMatchObject({ now: 'Beyond the planning horizon (starts Mon 2/1/27)' });
    expect(endCell(sizing({ schedule: schedule({ state: 'beyond-horizon' }) }), facts).how).toContain('At this rate the work runs for more than five years');
    expect(endCell(sizing(), { ...facts, workDoneNotClosed: true }).how).toBe('Remaining scope ÷ people, in working days. Deadline Wed 3/31/27. The work is done: complete the project to record the End date'); // OWN-D41
    expect(endCell(sizing({ lifecycle: 'paused' }), facts).paused).toBe(true);
    expect(endCell(sizing({ type: 'event', schedule: schedule({ finishSource: 'entered', finish: '2027-09-30', start: '2026-10-05' }) }), facts)).toMatchObject({ now: 'Thu 9/30/27 (entered; starts Mon 10/5/26)', tag: 'entered', links: [{ target: 'dates', label: 'Dates →' }] });
    expect(endCell(sizing({ lifecycle: 'complete', schedule: schedule({ finishSource: 'actual', finish: '2026-10-30', start: '2026-06-01' }) }), facts)).toMatchObject({ now: 'Fri 10/30/26 (actual; started Mon 6/1/26)', tag: 'actual', how: 'The day the project was closed as complete' });
    expect(endCell(sizing({ lifecycle: 'complete', schedule: null }), facts)).toMatchObject({ now: DASH, how: 'No closure recorded' });
    expect(endCell(sizing({ lifecycle: 'deferred', schedule: null, closure: { date: '2026-11-02', kind: 'deferred' } }), facts)).toMatchObject({ now: DASH, how: 'Closed as deferred on Mon 11/2/26; no End date is calculated' });
    expect(endCell(sizing({ lifecycle: 'cancelled', schedule: null, closure: { date: '2026-11-02', kind: 'cancelled' } }), facts).how).toContain('Closed as cancelled');
  });
});

describe('People footer (UI-391) and header (UI-340)', () => {
  it('writes the footer from the server figures, with no deadline margin (OWN-D4)', () => {
    // OWN-D41: nothing is written under the People table of a scheduled or beyond-horizon project (before: 'People 56% of one full-time person (on Mon 2/1/27) → End date Wed 2/24/27 (calculated)')
    expect(footerText(sizing())).toBeNull();
    expect(footerText(sizing({ schedule: schedule({ finish: '2027-04-15' }) }))).toBeNull();
    expect(footerText(sizing({ schedule: schedule({ governingDeadline: null }) }))).toBeNull();
    expect(footerText(sizing({ schedule: schedule({ state: 'beyond-horizon', finish: null }) }))).toBeNull();
    expect(footerText(sizing({ schedule: schedule({ state: 'unscheduled', missing: ['allocation'] }) }))).toBe('No schedule: no one is allocated.');
    expect(footerText(sizing({ schedule: schedule({ state: 'unscheduled', missing: ['start', 'allocation'] }) }))).toBe('No schedule: missing start and people.');
    expect(footerText(sizing({ type: 'event' }))).toBeNull();
    expect(footerText(sizing({ schedule: null }))).toBeNull();
  });
  it('writes the header scope, end date and deadline chip', () => {
    expect(headerScope(sizing(), days)).toEqual({ text: '10 d', band: 'S' });
    expect(headerScope(sizing(), hours)?.text).toBe('75 h');
    expect(headerScope(sizing({ type: 'event' }), days)).toBeNull();
    expect(headerEnd(sizing())).toEqual({ text: '2/24/27', tag: 'calculated' });
    expect(headerEnd(sizing({ schedule: schedule({ state: 'unscheduled', missing: ['allocation'] }) })).text).toBe('No schedule (missing people)');
    expect(headerEnd(sizing({ schedule: null })).text).toBe(DASH);
    expect(deadlineChipText(schedule(), 1)).toBe('Deadline ⚑ 3/31/27 hard');
    expect(deadlineChipText(schedule(), 3)).toBe('Deadline ⚑ 3/31/27 hard +2');
    expect(deadlineChipText(schedule({ governingDeadline: null }), 0)).toBeNull();
  });
});

describe('tables', () => {
  const milestone = (patch: Partial<Milestone>): Milestone => ({ id: 'm', kind: 'milestone', number: 1, name: 'M', doneWhen: null, date: '2027-01-01', deadlineType: null, status: 'upcoming', externalRefs: [], version: 1, ...patch });
  it('OWN-D85 [unit] orders milestones by their number whatever the dates; deadlines, which have none, by date after them', () => {
    const order = milestoneOrder([milestone({ id: 'c', number: 3, date: null }), milestone({ id: 'b', number: 2, date: '2027-06-01' }), milestone({ id: 'late', kind: 'deadline', number: null, date: '2027-05-01' }), milestone({ id: 'd', number: 4, date: '2026-12-01' }), milestone({ id: 'soon', kind: 'deadline', number: null, date: '2027-01-01' }), milestone({ id: 'a', number: 1, date: '2027-01-01' })]);
    expect(order.map((m) => m.id)).toEqual(['a', 'b', 'c', 'd', 'soon', 'late']);
  });
  it('groups tasks by milestone in table order with "No milestone" last, and summarises from plan.sizing', () => {
    const task = (id: string, milestoneId: string | null): Task => ({ id, name: id, effortDays: 1, status: 'not-started', milestoneId, externalRefs: [], description: null, actualFinish: null, version: 1 });
    const groups = taskGroups([task('t1', 'b'), task('t2', null), task('t3', 'a')], [milestone({ id: 'b', number: 2, name: 'Two' }), milestone({ id: 'a', number: 1, name: 'One', date: '2027-09-01' }), milestone({ id: 'k', kind: 'deadline', number: null, name: 'Key' })]);
    expect(groups.order).toEqual(['1. One', '2. Two', 'No milestone']);
    expect(groups.of(task('x', 'b'))).toEqual(['2. Two']);
    expect(taskSummary(sizing({ taskSum: 28, schedule: schedule({ doneDays: 2, remainingDays: 26 }) }), days)).toBe('Σ 28 d · 2 d done · 26 d remaining');
    expect(taskSummary(sizing({ taskSum: 28, schedule: schedule({ doneDays: 2, remainingDays: 26 }) }), hours)).toBe('Σ 210 h · 15 h done · 195 h remaining');
    expect(taskSummary(sizing(), days)).toBeNull();
  });
  it('keeps only this project\'s schedule notes, in the server\'s order', () => {
    const note = (code: string, projectId: string | null) => ({ code, projectId, personId: null, milestoneId: null, text: code, params: {}, key: code, entity: { id: 'x', name: 'x', type: 'projects' as const, version: 1 } });
    expect(projectNotes([note('a', 'prj'), note('person.over_allocated', null), note('b', 'other'), note('c', 'prj')], 'prj').map((n) => n.code)).toEqual(['a', 'c']);
  });
});

describe('drawer host', () => {
  it('sets and clears `drawer` starting from the live search string', () => {
    expect(withDrawer('?x=1', 'size').toString()).toBe('x=1&drawer=size');
    expect(withDrawer('?x=1&drawer=size', null).toString()).toBe('x=1');
    expect(withDrawer('', null).toString()).toBe('');
  });
});

describe('Scope and End date drawer (UI-365)', () => {
  it('names the band bounds from the bands of plan.sizing, in the unit of the toggle', () => {
    const bands = sizing().bands;
    expect(bandBounds('XS', bands, days)).toBe('up to 5 days');
    expect(bandBounds('S', bands, days)).toBe('over 5 days and up to 15 days');
    expect(bandBounds('XL', bands, days)).toBe('over 60 days');
    expect(bandBounds('S', bands, hours)).toBe('over 37.5 hours and up to 112.5 hours');
  });
  it('shows the entered size, the remaining days and the date they were entered', () => {
    const scope = drawerScope(sizing({ remainingAsOf: '2027-01-04' }), days);
    expect(scope.source).toBe('entered');
    expect(scope.totals.map((t) => `${t.label} ${t.value}`)).toEqual(['Entered size 10 days', 'Remaining 10 days', 'Entered on Mon 1/4/27']);
    expect(scope.band).toEqual({ size: 'S', bounds: 'over 5 days and up to 15 days' });
  });
  it('lists the tasks counted with "counts 0 days" for an unsized one, and the counted and remaining totals', () => {
    const tasks = [{ taskId: 't1', taskVersion: 1, name: 'A', effortDays: 4, done: true, counted: true }, { taskId: 't2', taskVersion: 1, name: 'B', effortDays: null, done: false, counted: true }];
    const scope = drawerScope(sizing({ tasks, taskSum: 4, schedule: schedule({ sizeSource: 'tasks', sizeDays: 4, remainingDays: 0 }) }), days);
    expect(scope.tasks.map((t) => `${t.name}|${t.days}|${t.done}`)).toEqual(['A|4 d|Done', 'B|counts 0 days|Not done']);
    expect(scope.totals.map((t) => `${t.label} ${t.value}`)).toEqual(['Counted 4 days', 'Remaining 0 days']);
  });
  it('lists people with the total, "No allocation", the availability note', () => {
    const rows = drawerPeople(sizing({ assignments: [
      assignment(),
      assignment({ assignmentId: 'a2', name: 'Devon', allocationPercent: null, availability: 100, availabilitySet: false, ratePerDay: 0 }),
      assignment({ assignmentId: 'a3', name: 'Old', activeOnAnchor: false }),
    ] }));
    expect(rows.total).toBe('56%');
    expect(rows.rows.map((r) => [r.name, r.allocation, r.availability, r.contribution, r.note, r.muted])).toEqual([
      ['Avery', '50%', '80%', '40%', null, false],
      ['Devon', 'No allocation', '100%', DASH, 'Capacity not set, counted as 100%', false], // OWN-D46
      ['Old', '50%', '80%', '40%', null, true],
    ]);
  });
  it('writes the End date block, and for a project that cannot be scheduled names the missing items in the words start, scope and people', () => {
    const end = drawerEnd(sizing(), facts);
    expect(end.rows.find((r) => r.key === 'duration')?.value).toBe('18 working days');
    expect(end.rows.find((r) => r.key === 'deadline')?.value).toBe('Vendor support ends Wed 3/31/27');
    const none = drawerEnd(sizing({ schedule: schedule({ state: 'unscheduled', finish: null, missing: ['start', 'size', 'allocation'] }) }), facts);
    expect(none.missing).toBe('start, scope and people');
    expect(none.rows.find((r) => r.key === 'end')?.value).toBe('No schedule');
    expect(none.rows.find((r) => r.key === 'start')?.value).toBe('No start date'); // P4 (OWN-D75): was today's date
    const started = drawerEnd(sizing({ schedule: schedule({ state: 'unscheduled', finish: null, missing: ['allocation'] }) }), facts);
    expect(started.rows.find((r) => r.key === 'start')?.value).toBe('Mon 2/1/27');
  });
});

describe('dated items (UI-927)', () => {
  const item = (patch: Record<string, unknown>) => ({ date: '2027-02-22', detail: null, end: null, fromMonth: null, label: 'x', level: 'day', projectId: 'p', refId: 'r1', refType: 'milestones', refVersion: 1, source: 'Milestone', toMonth: null, type: 'milestone', ...patch }) as never;
  it('words the date, the window and the month level', () => {
    expect(datedWhen(item({}))).toBe('2/22/27');
    expect(datedWhen(item({ date: '2027-01-04', end: '2027-01-15' }))).toBe('1/4/27 → 1/15/27');
    expect(datedWhen(item({ date: null, fromMonth: '2027-03', toMonth: '2027-03', level: 'month' }))).toBe('Mar 2027 (month-level)');
    expect(datedWhen(item({ date: '2026-12-18', toMonth: '2026-12' }))).toBe('12/18/26'); // the month bound of a dated item is not shown
    expect(datedWhen(item({ date: null, end: null }))).toBe(DASH);
  });
  it('OWN-D28 [unit] the source text of a milestone shows its day as M/D/YY and a typed date note stays as typed', () => {
    const rows = datedRows([item({ source: 'Alpha · milestone 2 (2027-02-22)' }), item({ source: 'Alpha · milestone 3 (Mon 2026-10-19 (the QA run))', refId: 'r2' })], []);
    expect(rows.map((r) => r.source)).toEqual(['Alpha · milestone 2 (2/22/27)', 'Alpha · milestone 3 (Mon 2026-10-19 (the QA run))']);
  });
  it('OWN-D33 [unit] drops the project name from the item and the source on the page of the project', () => {
    const rows = datedRows([
      item({ label: 'Alpha · milestone 2: Design done', source: 'Alpha · milestone 2 (2027-02-22)' }),
      item({ label: 'Alpha · deadline: Vendor support ends', source: 'Alpha · Deadline (Contract)', refId: 'r2' }),
      item({ label: 'Alpha · vendor quote', source: 'Alpha · Depends on', refId: 'r3' }),
      item({ label: 'Alpha · starts', source: 'Project dates', refId: 'r4' }),
      item({ label: 'Vendor audit window', source: 'Calendar', refId: 'r5' }),
    ], [], ['Alpha Upgrade', 'Alpha']);
    expect(rows.map((r) => r.label)).toEqual(['Milestone 2: Design done', 'Deadline: Vendor support ends', 'vendor quote', 'Starts', 'Vendor audit window']);
    expect(rows.map((r) => r.source)).toEqual(['Milestone 2 (2/22/27)', 'Deadline (Contract)', 'Depends on', 'Project dates', 'Calendar']);
  });
  it('lists the items in date order, an item with no date last, ties in the server\'s order', () => {
    const rows = datedRows([item({ date: '2027-03-31', label: 'c' }), item({ date: null, fromMonth: null, label: 'z' }), item({ date: '2027-02-17', label: 'a' }), item({ date: '2027-02-17', label: 'b' }), item({ date: null, fromMonth: '2027-03', level: 'month', label: 'm' })], []);
    expect(rows.map((r) => r.label)).toEqual(['a', 'b', 'm', 'c', 'z']);
  });
  it('labels the types and reads an ask on a Decision dependency as "Decision date"', () => {
    const rows = datedRows([item({ type: 'deadline' }), item({ type: 'window', refType: 'events' }), item({ type: 'ask', refId: 'd1' }), item({ type: 'ask', refId: 'd2' })], [{ id: 'd1', type: 'decision' }, { id: 'd2', type: 'vendor' }]);
    expect(rows.map((r) => r.type)).toEqual(['Deadline', 'Calendar window', 'Decision date', 'Dated ask']);
    expect(new Set(rows.map((r) => r.key)).size).toBe(4);
  });
  describe('row jump (OWN-D19)', () => {
    const fake = (ids: string[]) => {
      const log: string[] = [];
      const classes = new Set<string>();
      const element = (id: string) => ({ scrollIntoView: () => log.push(`scroll ${id}`), focus: () => log.push(`focus ${id}`), classList: { add: (n: string) => classes.add(n), remove: (n: string) => classes.delete(n) } });
      return { log, classes, doc: { getElementById: (id: string) => (ids.includes(id) ? element(id) : null) } };
    };
    it('scrolls to the row, focuses it and flashes it for about two seconds', () => {
      const { log, classes, doc } = fake(['row', 'section']);
      let timer: { fn: () => void; ms: number } | null = null;
      expect(jumpToRow({ rowId: 'row', sectionId: 'section' }, doc, (fn, ms) => { timer = { fn, ms }; })).toBe('row');
      expect(log).toEqual(['scroll row', 'focus row']);
      expect(classes.has(ROW_FLASH_CLASS)).toBe(true);
      expect(timer).toMatchObject({ ms: ROW_FLASH_MS });
      expect(ROW_FLASH_MS).toBe(2000);
      (timer as unknown as { fn: () => void }).fn();
      expect(classes.has(ROW_FLASH_CLASS)).toBe(false);
    });
    it('falls back to the section heading when the row is not on the page, and does nothing when neither is', () => {
      const a = fake(['section']);
      expect(jumpToRow({ rowId: 'row', sectionId: 'section' }, a.doc)).toBe('section');
      expect(a.log).toEqual(['scroll section', 'focus section']);
      expect(a.classes.size).toBe(0);
      expect(jumpToRow({ rowId: 'row', sectionId: 'section' }, fake([]).doc)).toBe('none');
    });
  });
});

describe('row links (OWN-D19)', () => {
  it('builds the address of a row with its own id from pageRowId', () => {
    expect(projectRowHref('alpha-upgrade', 'milestone', 'm1')).toBe('/projects/alpha-upgrade#project-row-milestone-m1');
    expect(projectRowHref('alpha-upgrade', 'deadline', 'd2')).toBe(`/projects/alpha-upgrade#${pageRowId('deadline', 'd2')}`);
  });
  it('reads a row hash into the row and the section to fall back to', () => {
    expect(rowHashTarget('#project-row-milestone-abc123')).toEqual({ rowId: 'project-row-milestone-abc123', sectionId: 'project-section-milestones' });
    expect(rowHashTarget('#project-row-deadline-abc_1-x')).toEqual({ rowId: 'project-row-deadline-abc_1-x', sectionId: 'project-section-milestones' });
    expect(rowHashTarget('#project-row-dependency-d9')).toEqual({ rowId: 'project-row-dependency-d9', sectionId: 'project-section-dependencies' });
    // R3-NAV (OWN-D147): a search result opens a task or a wait at its row
    expect(rowHashTarget('#project-row-task-t1')).toEqual({ rowId: 'project-row-task-t1', sectionId: 'project-section-tasks' });
    expect(rowHashTarget(new URL(projectRowHref('alpha-upgrade', 'wait', 'w1'), 'http://x').hash)).toEqual({ rowId: 'project-row-wait-w1', sectionId: 'project-section-waits' });
  });
  it('ignores an empty, unrelated or malformed hash', () => {
    for (const hash of ['', '#', '#milestones', '#project-section-tasks', '#project-row-assignment-1', '#project-row-task-', '#project-row-milestone-', '#project-row-milestone-a b', '#project-row-milestone-a"b', 'project-row-milestone-a', '#xproject-row-milestone-a', '#project-row-milestone-a#b']) {
      expect(rowHashTarget(hash), hash).toBeNull();
    }
  });
});

describe('jiraSearchUrl (OWN-D21)', () => {
  const task = (...refs: [string, string][]) => ({ externalRefs: refs.map(([system, key]) => ({ system, key })) });
  const jira = (key: string): [string, string] => ['jira', key];
  it("builds the owner's example string for two keys", () => {
    expect(jiraSearchUrl('https://jira.example', [task(jira('KEY-12317')), task(jira('KEY-7348'))])).toBe('https://jira.example/issues?jql=key%20IN(KEY-12317%2C%20KEY-7348)%20ORDER%20BY%20status%20ASC');
  });
  it('lists each key once, in the order of first appearance, as stored', () => {
    const url = jiraSearchUrl('https://jira.example', [task(jira('SYN-2'), jira('SYN-1')), task(jira('SYN-2'), jira('SYN-3')), task(jira('SYN-1'))]);
    expect(url).toBe('https://jira.example/issues?jql=key%20IN(SYN-2%2C%20SYN-1%2C%20SYN-3)%20ORDER%20BY%20status%20ASC');
  });
  it('uses only the Jira refs and skips keys that are not shaped like an issue key', () => {
    const url = jiraSearchUrl('https://jira.example', [task(['other', 'SYN-9'], jira('syn-5'), jira('SYN-0'), jira('SYN-01'), jira('SYN 7'), jira('SYN-8) OR (x'), jira('SYN-101'), jira('')), task(jira('A_1-20'))]);
    expect(url).toBe('https://jira.example/issues?jql=key%20IN(SYN-101%2C%20A_1-20)%20ORDER%20BY%20status%20ASC');
  });
  it('takes a base with or without a trailing slash', () => {
    const tasks = [task(jira('SYN-1'))];
    expect(jiraSearchUrl('https://jira.example/', tasks)).toBe(jiraSearchUrl('https://jira.example', tasks));
    expect(jiraSearchUrl('https://jira.example//', tasks)).toBe(jiraSearchUrl('https://jira.example', tasks));
    expect(jiraSearchUrl('https://jira.example/jira/', tasks)).toBe('https://jira.example/jira/issues?jql=key%20IN(SYN-1)%20ORDER%20BY%20status%20ASC');
  });
  it('gives null with no Jira key, no tasks or no base', () => {
    expect(jiraSearchUrl('https://jira.example', [])).toBeNull();
    expect(jiraSearchUrl('https://jira.example', [task(), task(['other', 'SYN-1']), task(jira('nope'))])).toBeNull();
    expect(jiraSearchUrl(null, [task(jira('SYN-1'))])).toBeNull();
    expect(jiraSearchUrl('', [task(jira('SYN-1'))])).toBeNull();
  });
  it('gives null for a base that is not an http or https address', () => {
    const tasks = [task(jira('SYN-1'))];
    for (const base of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'mailto:a@b.example', '/relative', '//jira.example', 'data:text/html,x', 'jira.example']) expect(jiraSearchUrl(base, tasks), base).toBeNull();
    expect(jiraSearchUrl('http://jira.example', tasks)).toBe('http://jira.example/issues?jql=key%20IN(SYN-1)%20ORDER%20BY%20status%20ASC');
  });
  it('still builds the address for 60 keys', () => {
    const tasks = Array.from({ length: 60 }, (_, i) => task(jira(`SYN-${100 + i}`)));
    const url = jiraSearchUrl('https://jira.example', tasks) as string;
    expect(url.startsWith('https://jira.example/issues?jql=key%20IN(SYN-100%2C%20SYN-101')).toBe(true);
    expect(url.endsWith('%2C%20SYN-159)%20ORDER%20BY%20status%20ASC')).toBe(true);
    expect(decodeURIComponent(url.split('jql=')[1] as string).match(/SYN-\d+/g)).toHaveLength(60);
  });
});

describe('OWN-D25 waits on the project page', () => {
  const wait = (patch: Partial<import('./project.ts').Wait> = {}): import('./project.ts').Wait => ({ id: 'w1', name: 'Vendor approval', description: null, startDate: '2027-03-01', days: 10, firstDay: '2027-03-01', endDate: '2027-03-12', version: 1, ...patch });
  it('words the label, orders by first day and sums the working days', () => {
    expect(waitLabel(wait())).toBe('Wait: Vendor approval, 3/1/27 to 3/12/27, 10 working days');
    expect(waitRows([wait({ id: 'b', name: 'B', firstDay: '2027-04-05' }), wait({ id: 'a', name: 'A' })]).map((w) => w.id)).toEqual(['a', 'b']);
    expect(waitSummary([])).toBeNull();
    expect(waitSummary([wait(), wait({ id: 'w2', startDate: '2027-04-05', days: 1 })])).toBe('2 waits, 11 working days in all');
  });
  it('adds the waiting days to the End date text and the drawer, and names the wait driver', () => {
    const held = sizing({ schedule: schedule({ driver: 'wait', lastWaitEnd: '2027-03-12', waitDays: 10 }) });
    const facts = { milestones: [], workDoneNotClosed: false };
    expect(endCell(held, facts).how).toContain('. Held to end of wait, Fri 3/12/27'); // OWN-D41: a sentence of its own
    expect(endCell(held, facts).how).toContain('End date includes 10 working days of waiting from today'); // UC-41: the figure says its basis
    const rows = drawerEnd(held, facts).rows;
    expect(rows.find((r) => r.key === 'last-wait')?.value).toBe('Fri 3/12/27');
    expect(rows.find((r) => r.key === 'wait-days')?.value).toBe('End date includes 10 working days of waiting from today');
    expect(endCell(sizing(), facts).how).not.toContain('waiting');
    expect(drawerEnd(sizing(), facts).rows.some((r) => r.key === 'wait-days')).toBe(false);
  });
});

describe('OWN-D32 the duration says how many of its days are waiting', () => {
  const w = (startDate: string, days: number) => ({ id: 'w', waitId: 'w', waitVersion: 1, name: 'Wait', startDate, days, firstDay: startDate, endDate: startDate });
  // Start Mon 2/1/27, End Wed 2/24/27: 18 working days; the waits are put inside or partly outside that span
  const held = (waits: ReturnType<typeof w>[], over: Record<string, unknown> = {}) => sizing({ waits, schedule: schedule({ start: '2027-02-01', finish: '2027-02-24', durationWorkingDays: 18, waitDays: 0, ...over }) });
  it('adds nothing for no wait, and nothing for a wait outside the span', () => {
    expect(endCell(held([]), { milestones: [], workDoneNotClosed: false }).now).toBe('Wed 2/24/27 (starts Mon 2/1/27, 18 working days)');
    expect(endCell(held([w('2027-03-15', 5)]), { milestones: [], workDoneNotClosed: false }).now).toBe('Wed 2/24/27 (starts Mon 2/1/27, 18 working days)');
  });
  it('counts the wait working days between Start and End date, from the start rather than from today, with overlapping waits once', () => {
    const facts = { milestones: [], workDoneNotClosed: false };
    expect(endCell(held([w('2027-02-08', 5)]), facts).now).toBe('Wed 2/24/27 (starts Mon 2/1/27, 18 working days, 5 of them waiting since the start)');
    expect(endCell(held([w('2027-02-08', 5), w('2027-02-10', 5)]), facts).now).toContain('18 working days, 7 of them waiting'); // 2/8 .. 2/16 once
    expect(endCell(held([w('2027-02-22', 10)]), facts).now).toContain('18 working days, 3 of them waiting'); // only 2/22 .. 2/24 lie before the End date
    expect(endCell(held([w('2027-02-08', 5)], { waitDays: 0 }), facts).now).toContain('5 of them waiting'); // `schedule.waitDays` (from today) is not what this reads
    expect(drawerEnd(held([w('2027-02-08', 5)]), facts).rows.find((r) => r.key === 'duration')?.value).toBe('18 working days, 5 of them waiting since the start');
  });
  it('words the singular', () => {
    expect(durationText(schedule({ start: '2027-02-01', finish: '2027-02-01', durationWorkingDays: 1 }), [{ startDate: '2027-02-01', days: 1 }])).toBe('1 working day, 1 of them waiting since the start');
    expect(durationText(schedule({ start: '2027-02-01', finish: '2027-02-02', durationWorkingDays: 2 }), [])).toBe('2 working days');
  });
});


describe('UC-41 the waiting figures of the project page', () => {
  // Start Mon 1/4/27, today Mon 2/1/27, End Fri 3/12/27 (48 working days: 1/18 and 2/15 are holidays, OWN-D99). A 14-day wait that is over (1/4 .. 1/22) and a 10-day wait that is
  // half over (1/25 .. 2/5: five days before today, five from today on).
  const waits = [
    { id: 'w1', waitId: 'w1', waitVersion: 1, name: 'Vendor approval', description: null, startDate: '2027-01-04', days: 14, firstDay: '2027-01-04', endDate: '2027-01-22', version: 1 },
    { id: 'w2', waitId: 'w2', waitVersion: 1, name: 'Security review', description: null, startDate: '2027-01-25', days: 10, firstDay: '2027-01-25', endDate: '2027-02-05', version: 1 },
  ];
  const facts = { milestones: [], workDoneNotClosed: false };
  // `waitDays` is the engine's figure: the wait days from today (2/1) to the End date
  const project = sizing({ waits, schedule: schedule({ start: '2027-01-04', anchor: '2027-02-08', finish: '2027-03-12', effortFinish: '2027-03-12', durationWorkingDays: 48, waitDays: 5, lastMilestoneDate: null, lastMilestoneId: null }) });

  it('UC-41-AC-01 [unit] a 14-day wait in the past and a 10-day wait half past: the three texts agree with their labels', () => {
    const cell = endCell(project, facts);
    expect(cell.now).toBe(`Fri 3/12/27 (starts Mon 1/4/27, 48 working days, 24 of them waiting ${SINCE_START})`); // all 24 lie after the start
    expect(cell.how).toContain(`End date includes 5 working days of waiting ${FROM_TODAY}`); // only the five still ahead
    expect(waitSummary(waits)).toBe('2 waits, 24 working days in all'); // every wait day, past ones included
    const rows = drawerEnd(project, facts).rows;
    expect(rows.find((r) => r.key === 'duration')?.value).toBe('48 working days, 24 of them waiting since the start');
    expect(rows.find((r) => r.key === 'wait-days')?.value).toBe('End date includes 5 working days of waiting from today');
    // the labels are what make 24 and 5 agree: both are named in every text that carries a figure
    expect(SINCE_START).toBe('since the start');
    expect(FROM_TODAY).toBe('from today');
  });

  it('UC-41-AC-01 [unit] one rule: a day under two waits counts once in every figure, and the summary says so when the column adds up to more', () => {
    // 2/8 .. 2/12 and 2/10 .. 2/17 (2/15 is a holiday) share three days: seven working days, not ten
    const overlapping = [
      { ...waits[0], id: 'a', startDate: '2027-02-08', days: 5, firstDay: '2027-02-08', endDate: '2027-02-12' },
      { ...waits[1], id: 'b', startDate: '2027-02-10', days: 5, firstDay: '2027-02-10', endDate: '2027-02-17' },
    ] as typeof waits;
    expect(waitDaysInAll(overlapping)).toBe(7);
    expect(waitSummary(overlapping)).toBe('2 waits, 7 working days in all (overlapping days count once)');
    const held = sizing({ waits: overlapping, schedule: schedule({ start: '2027-02-01', finish: '2027-02-24', durationWorkingDays: 18, waitDays: 7 }) });
    expect(endCell(held, facts).now).toContain('18 working days, 7 of them waiting since the start');
    expect(endCell(held, facts).how).toContain('End date includes 7 working days of waiting from today');
    expect(waitDaysInAll([])).toBe(0);
    expect(waitSummary([waits[0] as typeof waits[number]])).toBe('1 wait, 14 working days in all'); // no overlap: nothing added
  });
});

describe('UC-46 a retired project key keeps the row anchor', () => {
  it('UC-46-AC-01 [unit] the redirect to the current key carries the search and the hash, so the page still lands on the row', () => {
    const href = canonicalProjectHref('alpha-upgrade', '?drawer=size', '#project-row-milestone-m1');
    expect(href).toBe('/projects/alpha-upgrade?drawer=size#project-row-milestone-m1');
    expect(rowHashTarget(new URL(href, 'http://x').hash)).toEqual({ rowId: 'project-row-milestone-m1', sectionId: 'project-section-milestones' });
    expect(canonicalProjectHref('alpha-upgrade', '', '')).toBe('/projects/alpha-upgrade');
  });
  it('UC-46-AC-01 [unit] a dependency link is the row link: the dependency row of its project', () => {
    expect(projectRowHref('alpha-upgrade', 'dependency', 'd1')).toBe('/projects/alpha-upgrade#project-row-dependency-d1');
    expect(rowHashTarget('#project-row-dependency-d1')).toEqual({ rowId: 'project-row-dependency-d1', sectionId: 'project-section-dependencies' });
  });
});

describe('UC-43 the Scope drawer is a view of the page', () => {
  it('UC-43-AC-01 [unit] opening and closing only change the `drawer` parameter of the live search (the entry is replaced by the caller)', () => {
    expect(withDrawer('?x=1', 'size').toString()).toBe('x=1&drawer=size');
    expect(withDrawer('?x=1&drawer=size', null).toString()).toBe('x=1');
  });
});

describe('jiraIssueUrl (OWN-D130)', () => {
  const ref = (key: string, system = 'jira') => ({ system, key });
  it('OWN-D130 [unit] is <jiraBaseUrl>/browse/<key>, with or without a trailing slash on the base', () => {
    for (const base of ['https://jira.example', 'https://jira.example/', 'https://jira.example//']) expect(jiraIssueUrl(base, ref('SYN-1')), base).toBe('https://jira.example/browse/SYN-1');
    expect(jiraIssueUrl('https://jira.example/jira', ref('syn-2'))).toBe('https://jira.example/jira/browse/syn-2');
  });
  it('OWN-D130 [unit] never uses an address stored with the reference', () => {
    for (const url of ['https://elsewhere.example/SYN-1', 'javascript:alert(1)', 'mailto:a@b.example', '/settings']) {
      const stored = { ...ref('SYN-1'), url };
      expect(jiraIssueUrl('https://jira.example', stored), url).toBe('https://jira.example/browse/SYN-1');
      expect(jiraIssueUrl(null, stored), url).toBeNull();
    }
  });
  it('OWN-D130 [unit] gives null with no base, for another system, for a key of another shape and for a base that is not http or https', () => {
    expect(jiraIssueUrl(null, ref('SYN-1'))).toBeNull();
    expect(jiraIssueUrl('https://jira.example', ref('SYN-1', 'github'))).toBeNull();
    for (const key of ['', '..', 'SYN', 'SYN-0', '../admin', 'SYN-1?x=1', 'SYN 1', '//elsewhere.example/SYN-1']) expect(jiraIssueUrl('https://jira.example', ref(key)), key).toBeNull();
    for (const base of ['javascript:alert(1)//', 'mailto:a@b.example', '/relative', '//jira.example', 'data:text/html,x']) expect(jiraIssueUrl(base, ref('SYN-1')), base).toBeNull();
  });
});

describe('a project or a dependency that is closed (OWN-D178)', () => {
  it('OWN-D178-AC-04 [unit] a completed project has no remaining work: not in the panel, the line under the tasks or the drawer', () => {
    const entered = { schedule: schedule({ sizeDays: 5, remainingDays: 5 }), remainingAsOf: '2026-12-04' };
    expect(scopeCell(sizing({ ...entered, lifecycle: 'complete' }), days)).toMatchObject({ now: '5 days of work', notes: [] });
    expect(scopeCell(sizing(entered), days)).toMatchObject({ now: '5 days of work, 5 remaining', notes: ['Remaining work entered on Fri 12/4/26'] });
    expect(drawerScope(sizing({ ...entered, enteredSizeDays: 5, lifecycle: 'complete' }), days).totals.map((total) => total.key)).toEqual(['entered']);
    expect(taskSummary(sizing({ lifecycle: 'complete', taskSum: 28, schedule: schedule({ doneDays: 2, remainingDays: 26 }) }), days)).toBe('Σ 28 d · 2 d done');
  });
  it('OWN-D178-AC-02 [unit] a dependency the tracker does not list keeps its needed-by date, by the rule of the tracker', () => {
    const dependency = (patch: Partial<Dependency> = {}) => ({ type: 'vendor', window: null, eventId: null, needBy: '2026-12-03', ...patch });
    const milestone = { number: 2, date: '2027-01-08' };
    expect(neededBy(dependency(), undefined, milestone)).toEqual({ date: '2026-12-03', calculated: false, source: 'entered on the dependency' });
    expect(neededBy(dependency({ needBy: null }), undefined, milestone)).toEqual({ date: '2027-01-08', calculated: false, source: 'from milestone 2' });
    expect(neededBy(dependency({ needBy: null }), undefined, { number: 2, date: null })).toBeNull();
    expect(neededBy(dependency({ needBy: null }), undefined, undefined)).toBeNull();
    expect(neededBy(dependency({ type: 'event', window: { start: '2027-02-01', finish: '2027-02-05' } }), undefined, milestone)).toEqual({ date: '2027-02-01', calculated: false, source: 'from the window, ending 2/5/27' });
    expect(neededBy(dependency({ type: 'event', eventId: 'evt_1' }), undefined, milestone)).toBeNull(); // the calendar has its date, not this page
    const row = (need: string | null) => ({ need, needCalculated: true, needFrom: 'milestone', milestoneNumber: 1 }) as TrackerRow;
    expect(neededBy(dependency(), row('2027-02-09'), milestone)).toEqual({ date: '2027-02-09', calculated: true, source: 'from milestone 1' }); // a listed one reads as the tracker says
    expect(neededBy(dependency(), row(null), milestone)).toBeNull();
  });
});
