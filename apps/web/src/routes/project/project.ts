// R1-PAGE: the pure helpers of the project page (UI 4.4: UI-340, UI-360, UI-361, UI-367, UI-390, UI-391, UI-410, UI-929). No React
// and no DOM; unit-tested in `project.test.ts`. The server decides every figure, date, state and note (UI-003): this module only
// chooses words and arranges rows. It never sums, never multiplies and never compares a plan date with today.
import { dayNumber, fmtNum, rateText, toDisplayHours } from '@pp/engine';
import { waitIntervals, waitWorkingDaysIn } from '@pp/engine/internal';
import { fmtDays } from '../days.ts';
import { workIsOver } from '../workIsOver.ts';
import { formatDate, weekdayDate, sourcedDate } from '../../dates.ts';
import { safeLink } from '../../components/Markdown.tsx';
import type { components } from '../../api/generated/schema';

export type Sizing = components['schemas']['PlanSizingData'];
export type Schedule = Sizing['schedule'];
/** `plan.project`, with the server's today of that read (`meta.today`; UC-36). */
export type PlanProject = components['schemas']['PlanProjectData'] & { today?: string | null };
export type ProjectDoc = components['schemas']['ProjectsGetData'];
export type TrackerData = components['schemas']['PlanDependencyTrackerData'];
export type TrackerRow = TrackerData['groups'][number]['rows'][number];

/** The `projects.get` expansions the page asks for (UI 4.4); the generated type does not model `expand`, so the shapes are read from the API (Part 5 API-056). */
export interface ExternalRef { system: string; key: string; url: string | null; note?: string | null }
export interface Milestone {
  id: string; kind: 'milestone' | 'deadline'; number: number | null; name: string; doneWhen: string | null; date: string | null;
  deadlineType: 'hard' | 'soft' | null; status: 'upcoming' | 'done';
  externalRefs: ExternalRef[];
  /** R2-PAGE: the version a write names in `If-Match`. */
  version: number;
}
export interface Task {
  id: string; name: string; effortDays: number | null; status: 'not-started' | 'in-progress' | 'done'; milestoneId: string | null; externalRefs: ExternalRef[];
  description: string | null;
  /** OWN-D86: the day the work finished, when it was entered; only a done task has one. */
  actualFinish: string | null;
  version: number;
}
/** OWN-D25: a wait of the project (`projects.get` expand `waits`): `firstDay` and `endDate` are calculated by the server. */
export interface Wait {
  id: string; name: string; description: string | null; startDate: string; days: number; firstDay: string; endDate: string; version: number;
}
export interface Assignment {
  id: string; personId: string; role: string | null; allocationPercent: number | null; version: number;
}
export interface Dependency {
  /** OWN-D148: a target that is archived comes as `{ archived: true }`, with no project id; the title of a project dependency then reads "Archived project". */
  id: string; type: string; title: string; milestoneId: string | null; target: { projectId: string; milestoneId?: string | null; archived?: true } | null;
  eventId: string | null; ownerId: string | null; ownerText: string | null; needBy: string | null; window: unknown; whenNote: string | null;
  status: 'open' | 'resolved' | 'conflict' | 'superseded'; resolvedOn: string | null; version: number;
}
export interface PersonInfo { name: string; kind: 'team' | 'stakeholder' | 'consultant' | 'placeholder' | 'project-manager' | string }

export const DASH = '—';

// ---- units and dates -----------------------------------------------------------------------------------------------------

export interface UnitContext { units: 'days' | 'hours'; hoursPerDay: number }

/** A days-of-work quantity for a table cell: `10 d` or `75 h` (UI-150, BR-UNITS). Working-day counts and percentages never pass through here. */
export function effort(days: number, context: UnitContext): string {
  return context.units === 'hours' ? `${fmtNum(toDisplayHours(days, context.hoursPerDay))} h` : `${fmtDays(days)} d`;
}

function effortAmount(days: number, context: UnitContext): { value: string; unit: string } {
  if (context.units === 'hours') {
    const hours = toDisplayHours(days, context.hoursPerDay);
    return { value: fmtNum(hours), unit: hours === 1 ? 'hour' : 'hours' };
  }
  return { value: fmtDays(days), unit: days === 1 ? 'day' : 'days' };
}

/** `10 days`, `1 day`, `75 hours`: the sentence form of an effort quantity. */
export const effortWords = (days: number, context: UnitContext): string => { const a = effortAmount(days, context); return `${a.value} ${a.unit}`; };

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
/** OWN-D25: "1 working day" / "N working days" in the "End date includes N working days of waiting" line. */
const waitingDays = (count: number): string => plural(count, 'working day', 'working days');
const workingDays = (count: number): string => plural(count, 'working day', 'working days');

/**
 * UC-41: the page shows three waiting figures, and each one says what it counts. All three count a working day once, however many waits cover
 * it (the engine's `waitIntervals` merges overlapping and touching waits):
 *  - "N of them waiting since the start" (`durationText`): the wait days between the project's Start and its End date;
 *  - "End date includes N working days of waiting from today" (`waitingFromToday`): the engine's `schedule.waitDays`, the wait days from today
 *    (from the start, for a project that has not started) to the End date;
 *  - "N working days in all" (`waitSummary`): every wait day of the project, past ones and ones after the End date included.
 */
export const SINCE_START = 'since the start';
export const FROM_TODAY = 'from today';

/** The wait days still ahead, as the End date row and the drawer say it. */
export const waitingFromToday = (count: number): string => `End date includes ${waitingDays(count)} of waiting ${FROM_TODAY}`;

/**
 * OWN-D32: the project's duration in working days, and how many of them are waiting: "40 working days, 10 of them waiting since the start". The waiting days are the
 * working days of the waits the page already has that lie between the project's Start and End date, overlapping waits counted once (the engine's
 * `waitIntervals` and `waitWorkingDaysIn`). It is NOT `schedule.waitDays`, which counts from today (or the start, when later) only. Nothing is added for zero.
 */
export function durationText(schedule: NonNullable<Schedule>, waits: readonly { startDate: string; days: number }[]): string {
  if (schedule.durationWorkingDays === null) return '';
  const base = workingDays(schedule.durationWorkingDays);
  if (schedule.finish === null || waits.length === 0) return base;
  const waiting = waitWorkingDaysIn(waitIntervals(waits), dayNumber(schedule.start), dayNumber(schedule.finish));
  return waiting > 0 ? `${base}, ${waiting} of them waiting ${SINCE_START}` : base;
}

// ---- the Scope / People / End date panel (UI-367) ------------------------------------------------------------------------

/** Where a link of the panel leads: a section of the page, or a field of the header (Release 1 has no tabs and no editing). */
export type PanelTarget = 'scope' | 'tasks' | 'people' | 'start' | 'milestones' | 'dates' | 'waits';

export interface PanelLink { target: PanelTarget; label: string }
/** One missing input of an unscheduled project: `word` is the stable key (test ids), `label` is what the page says. */
export interface MissingWord { word: 'start' | 'scope' | 'people'; label: string; target: PanelTarget }

/**
 * Why a project has no Scope, in plain words (owner decision OWN-D6). Scope is the sum of the task days, or the size entered when
 * the project has no tasks. With tasks and no days on any of them the thing to fix is the tasks, so the page says "task days" and
 * links to Plan tasks; with no tasks it stays "scope".
 */
export interface SizeGap { label: string; target: PanelTarget; reason: string }
export function sizeGap(sizing: Pick<Sizing, 'tasks'>): SizeGap {
  const count = sizing.tasks.length;
  if (count === 0) return { label: 'scope', target: 'scope', reason: 'No size is entered and the project has no tasks' };
  return { label: 'task days', target: 'tasks', reason: count === 1 ? 'Its one task has no days yet' : `None of the ${count} tasks has days yet` };
}

export interface ScopeCell {
  now: string;
  /**
   * OWN-D50: when any task carries days the project's own size and remaining days cannot be entered; the panel shows them as locked fields with the
   * task total. Null when they can be entered (no task has days) or do not apply (an event).
   */
  locked: { size: string; remaining: string } | null;
  band: { size: string; tip: string } | null;
  how: string;
  notes: string[];
  link: PanelLink | null;
}

const BAND_TIP = (size: string, bands: Sizing['bands'], context: UnitContext): string => {
  const index = bands.findIndex((band) => band.size === size);
  const band = bands[index];
  if (!band) return '';
  if (band.maxDays !== null) return `Up to ${effortWords(band.maxDays, context)}`;
  const below = bands[index - 1]?.maxDays;
  return below === null || below === undefined ? '' : `More than ${effortWords(below, context)}`;
};

export function scopeCell(sizing: Sizing, context: UnitContext): ScopeCell {
  const schedule = sizing.schedule;
  if (sizing.type === 'event') return { now: 'Not sized: an event is dated by hand', locked: null, band: null, how: '', notes: [], link: null };
  // OWN-D50: the task total, when any task carries days
  const locked = sizing.taskSum !== null ? { size: `From the tasks: ${effortWords(sizing.taskSum, context)}`, remaining: 'From the tasks' } : null;
  const how = sizing.taskSum !== null && (schedule === null || schedule.sizeSource === 'tasks')
    ? 'Sum of the task days'
    : (schedule === null ? sizing.enteredSizeDays !== null : schedule.sizeSource === 'entered') ? 'Size entered for the project' : 'Not sized yet';
  const link: PanelLink = how === 'Sum of the task days' ? { target: 'tasks', label: 'Tasks →' } : { target: 'scope', label: 'Scope →' };
  if (schedule === null) {
    // deferred, cancelled, or complete with no closure date: the entered size or the task sum, with no remaining figure
    const size = sizing.taskSum ?? sizing.enteredSizeDays;
    return { now: size === null ? DASH : `${effortWords(size, context)} of work`, locked, band: null, how, notes: [], link };
  }
  if (schedule.sizeSource === 'none' || schedule.sizeDays === null) {
    const gap = sizeGap(sizing);
    if (gap.target !== 'tasks') return { now: DASH, locked, band: null, how: 'Not sized yet', notes: [], link };
    return { now: DASH, locked, band: null, how: `Not sized yet: ${gap.reason.charAt(0).toLowerCase()}${gap.reason.slice(1)}`, notes: ['Scope is the sum of the task days'], link: { target: 'tasks', label: 'Tasks →' } };
  }
  const remaining = schedule.remainingDays === null || workIsOver(sizing) ? '' : `, ${effortAmount(schedule.remainingDays, context).value} remaining`;
  const notes: string[] = [];
  const unsized = sizing.tasks.filter((task) => task.effortDays === null).length;
  if (unsized > 0) notes.push(`${plural(unsized, 'task is', 'tasks are')} unsized and count${unsized === 1 ? 's' : ''} 0 days`);
  if (schedule.sizeSource === 'entered' && sizing.remainingAsOf !== null && !workIsOver(sizing)) notes.push(`Remaining work entered on ${weekdayDate(sizing.remainingAsOf)}`);
  return {
    now: `${effortWords(schedule.sizeDays, context)} of work${remaining}`,
    locked,
    band: schedule.sizeBand ? { size: schedule.sizeBand, tip: BAND_TIP(schedule.sizeBand, sizing.bands, context) } : null,
    how,
    notes,
    link,
  };
}

export interface PersonLine { assignmentId: string; personId: string; name: string; allocation: string; availability: string; contribution: string; notOnTeam: boolean; stakeholder: boolean }

/** UI-367 / UI-390: one line per assignment the server marks active on the anchor day; a missing allocation reads "—" and adds nothing. */
export function personLine(row: Sizing['assignments'][number], people: ReadonlyMap<string, PersonInfo>): PersonLine {
  const kind = people.get(row.personId ?? '')?.kind ?? 'team';
  const stakeholder = kind === 'stakeholder'; // OWN-D122: no capacity, so the allocation adds nothing
  return {
    assignmentId: row.assignmentId,
    personId: row.personId ?? '',
    name: row.name,
    allocation: row.allocationPercent === null ? DASH : `${fmtNum(row.allocationPercent)}%`,
    availability: stakeholder ? 'None' : row.availabilitySet ? `${fmtNum(row.availability)}%` : 'not set, counted as 100%', // OWN-D46: shown under the word Capacity
    contribution: row.allocationPercent === null || stakeholder ? DASH : rateText(row.ratePerDay),
    notOnTeam: row.allocationPercent !== null && !stakeholder && kind !== 'team' && kind !== 'consultant' && kind !== 'project-manager', // OWN-D73, OWN-D122: a project manager and a consultant are assignable like a team member
    stakeholder,
  };
}

export interface PeopleCell { now: string; lines: PersonLine[]; link: PanelLink }

/** OWN-D41: the people on a project as a count of full-time people: "1 person", "1.5 people", "0.56 people" (at most 2 decimals). */
export function peopleText(rate: number): string {
  const count = Math.round(rate * 100) / 100;
  return `${fmtNum(count)} ${count === 1 ? 'person' : 'people'}`;
}

export function peopleCell(sizing: Sizing, people: ReadonlyMap<string, PersonInfo>): PeopleCell {
  const schedule = sizing.schedule;
  const lines = sizing.assignments.filter((row) => row.activeOnAnchor).map((row) => personLine(row, people));
  const link: PanelLink = { target: 'people', label: 'People →' };
  // OWN-D41: no "People change on ..." note: the panel does not say which day the rate was read on
  // OWN-D165: a project closed without a finish (deferred, cancelled, or complete with no closure date) has no day to read the people on: they are listed below, and do no work
  if (schedule === null) {
    const listed = new Set(sizing.assignments.filter((row) => row.allocationPercent !== null && people.get(row.personId ?? '')?.kind !== 'stakeholder').map((row) => row.personId)).size;
    if (listed > 0) return { now: `Not counted: the project is ${sizing.lifecycle}`, lines: [], link };
  }
  if (lines.length === 0) return { now: 'No one allocated yet', lines, link };
  if (sizing.type === 'event') return { now: '', lines, link };
  if (schedule === null || schedule.ratePerDay === null) return { now: DASH, lines, link };
  return { now: peopleText(schedule.ratePerDay), lines, link };
}

const STANDARD_HOW = 'Remaining scope ÷ people, in working days'; // OWN-D41: the short form

/**
 * OWN-D165: how the End date of a project with no work left is worked out (the engine's BR-FINISH-6 and OWN-D87). Which of its tasks have a finish date is not
 * among the figures of the panel, so with tasks both ways are said. Short, as the cell has one line. Null while work remains.
 */
function finishedHow(sizing: Sizing, schedule: NonNullable<Schedule>): string | null {
  if (schedule.remainingDays === null || schedule.remainingDays > 1e-9) return null;
  if (schedule.sizeDays === null || schedule.sizeDays <= 0) return 'No work remains: the Scope is 0 days';
  const staffed = sizing.assignments.some((row) => row.activeOnAnchor && (row.allocationPercent ?? 0) > 0);
  const planned = staffed ? 'whole scope ÷ people from the start' : 'last working day, no one is allocated';
  return `No work remains: ${schedule.sizeSource === 'tasks' ? `latest finish date of the tasks, else ${planned}` : planned}`;
}

export interface EndCell {
  now: string;
  tag: string | null;
  how: string;
  /** Present for "No schedule: missing ...": each word is a link (UI-367). */
  missing: MissingWord[] | null;
  /** Why the scope is missing when it is the tasks that carry no days (OWN-D6); shown under the missing line. */
  missingNote?: string | null;
  links: PanelLink[];
  paused: boolean;
}

export interface EndFacts {
  /** The project's milestones, to name `schedule.lastMilestoneId`. */
  milestones: readonly Pick<Milestone, 'id' | 'name' | 'kind'>[];
  /** `finish.work_done_not_closed` among this project's schedule notes (UI-367). */
  workDoneNotClosed: boolean;
}

const MISSING_WORD: Record<'start' | 'size' | 'allocation', MissingWord['word']> = { start: 'start', size: 'scope', allocation: 'people' };
/** The missing items in the page's words, in the server's order; "scope" reads "task days" when the tasks are what is unsized (OWN-D6). */
function missingLabels(sizing: Sizing, missing: readonly ('start' | 'size' | 'allocation')[]): string[] {
  return missing.map((item) => (item === 'size' ? sizeGap(sizing).label : MISSING_WORD[item]));
}
const joinWords = (words: readonly string[]): string => (words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`);

export function endCell(sizing: Sizing, facts: EndFacts): EndCell {
  const schedule = sizing.schedule;
  const start: PanelLink = { target: 'start', label: 'Start →' };
  const paused = sizing.lifecycle === 'paused';
  if (sizing.type === 'event') {
    if (schedule === null || schedule.finish === null) return { now: DASH, tag: null, how: '', missing: null, links: [{ target: 'dates', label: 'Dates →' }], paused: false };
    return { now: `${weekdayDate(schedule.finish)} (entered; starts ${weekdayDate(schedule.start)})`, tag: 'entered', how: 'The dates entered for the event', missing: null, links: [{ target: 'dates', label: 'Dates →' }], paused };
  }
  if (schedule === null) {
    if (sizing.lifecycle === 'complete') return { now: DASH, tag: null, how: 'No closure recorded', missing: null, links: [], paused: false };
    const kind = typeof sizing.closure?.kind === 'string' ? sizing.closure.kind : sizing.lifecycle;
    const date = typeof sizing.closure?.date === 'string' ? ` on ${weekdayDate(sizing.closure.date)}` : '';
    return { now: DASH, tag: null, how: `Closed as ${kind}${date}; no End date is calculated`, missing: null, links: [], paused: false };
  }
  if (schedule.finishSource === 'actual' && schedule.finish !== null) {
    return { now: `${weekdayDate(schedule.finish)} (actual; started ${weekdayDate(schedule.start)})`, tag: 'actual', how: 'The day the project was closed as complete', missing: null, links: [start], paused: false };
  }
  if (schedule.state === 'unscheduled') {
    const gap = sizeGap(sizing);
    const missing: MissingWord[] = schedule.missing.map((item) => (item === 'size'
      ? { word: 'scope', label: gap.label, target: gap.target }
      : { word: MISSING_WORD[item], label: MISSING_WORD[item], target: item === 'start' ? 'start' : 'people' }));
    const missingNote = schedule.missing.includes('size') && gap.target === 'tasks' ? `${gap.reason}. Add days to the tasks, or enter a size for the project` : null;
    return { now: 'No schedule', tag: null, how: `No schedule: missing ${joinWords(missing.map((m) => m.label))}`, missing, missingNote, links: [], paused };
  }
  if (schedule.state === 'beyond-horizon') {
    return { now: `Beyond the planning horizon (starts ${weekdayDate(schedule.start)})`, tag: null, how: `${STANDARD_HOW}. At this rate the work runs for more than five years`, missing: null, links: [start], paused };
  }
  const finish = schedule.finish === null ? DASH : weekdayDate(schedule.finish);
  const durationWords = durationText(schedule, sizing.waits);
  const duration = durationWords === '' ? '' : `, ${durationWords}`;
  const finished = finishedHow(sizing, schedule);
  let how = finished ?? STANDARD_HOW;
  const links: PanelLink[] = [start];
  if (schedule.driver === 'milestone' && schedule.lastMilestoneDate !== null) {
    how += `. Held to last milestone, ${weekdayDate(schedule.lastMilestoneDate)}`;
    links.push({ target: 'milestones', label: 'Milestones →' });
  }
  if (schedule.driver === 'wait' && schedule.lastWaitEnd !== null) {
    how += `. Held to end of wait, ${weekdayDate(schedule.lastWaitEnd)}`;
    links.push({ target: 'waits', label: 'Waits →' });
  }
  if (schedule.waitDays > 0) how += `. ${waitingFromToday(schedule.waitDays)}`;
  const deadline = schedule.governingDeadline;
  if (deadline) {
    const label = facts.milestones.filter((m) => m.kind === 'deadline').length > 1 ? 'Latest deadline' : 'Deadline';
    how += `. ${label} ${weekdayDate(deadline.date)}`;
  }
  if (facts.workDoneNotClosed) how += finished === null ? '. The work is done: complete the project to record the End date' : '. Complete the project to record the End date';
  return { now: `${finish} (starts ${weekdayDate(schedule.start)}${duration})`, tag: schedule.finishSource, how, missing: null, links, paused };
}

// ---- the People footer (UI-391) ------------------------------------------------------------------------------------------

/** The line under the People table: only why there is no schedule; null for a scheduled project, an event and a closed project (OWN-D41). */
export function footerText(sizing: Sizing): string | null {
  const schedule = sizing.schedule;
  if (schedule === null || sizing.type === 'event') return null;
  if (schedule.state === 'unscheduled') {
    if (schedule.missing.length === 1 && schedule.missing[0] === 'allocation') return 'No schedule: no one is allocated.';
    return `No schedule: missing ${joinWords(missingLabels(sizing, schedule.missing))}.`;
  }
  return null; // OWN-D41: a scheduled project has no line under the People table (the panel above already shows the people and the End date)
}

// ---- header (UI-340, Read) -----------------------------------------------------------------------------------------------

export const LIFECYCLE_PILL: Record<string, string> = { proposed: 'Proposed', active: 'Active', paused: 'Paused', complete: 'Complete', deferred: 'Deferred', cancelled: 'Cancelled' };

export const PLAN_LIFECYCLES: readonly string[] = ['proposed', 'active', 'paused'];

/** "Deadline ⚑ 2027-03-31 hard" with "+N" when the project has more deadlines (UI-340). */
export function deadlineChipText(schedule: Schedule, deadlineCount: number): string | null {
  const deadline = schedule?.governingDeadline;
  if (!deadline) return null;
  const type = deadline.type === 'hard' ? 'hard' : deadline.type === 'soft' ? 'soft' : 'type not set';
  return `Deadline ⚑ ${formatDate(deadline.date)} ${type}${deadlineCount > 1 ? ` +${deadlineCount - 1}` : ''}`;
}

/** The header's End date: the calculated, entered or actual finish with its tag, or why there is none. */
export function headerEnd(sizing: Sizing): { text: string; tag: string | null } {
  const schedule = sizing.schedule;
  if (schedule === null) return { text: DASH, tag: null };
  if (schedule.state === 'unscheduled') return { text: `No schedule (missing ${joinWords(missingLabels(sizing, schedule.missing))})`, tag: null };
  if (schedule.state === 'beyond-horizon' || schedule.finish === null) return { text: 'Beyond the planning horizon', tag: null };
  return { text: formatDate(schedule.finish), tag: schedule.finishSource };
}

export function headerScope(sizing: Sizing, context: UnitContext): { text: string; band: string | null } | null {
  if (sizing.type === 'event') return null;
  const schedule = sizing.schedule;
  const size = schedule?.sizeDays ?? sizing.taskSum ?? sizing.enteredSizeDays;
  return { text: size === null ? DASH : effort(size, context), band: schedule?.sizeBand ?? null };
}

// ---- milestones (UI-360) -------------------------------------------------------------------------------------------------

/** OWN-D85: milestones in the order of their numbers, whatever their dates; deadlines (they have no number) after them, by date. */
export function milestoneOrder(milestones: readonly Milestone[]): Milestone[] {
  return [...milestones].sort((a, b) => (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER) || (a.date ?? '9999').localeCompare(b.date ?? '9999'));
}

export const milestoneLabel = (milestone: Pick<Milestone, 'number' | 'name'> | undefined): string => (milestone ? `${milestone.number === null ? '' : `${milestone.number}. `}${milestone.name}` : DASH);

export const DATE_TIP = 'A fixed date: the End date is never earlier than this';

// ---- tasks (UI-361) ------------------------------------------------------------------------------------------------------

export const TASK_NO_MILESTONE = 'No milestone';

/** The group headings of the Tasks table: the project's milestones in table order, then "No milestone". */
export function taskGroups(tasks: readonly Task[], milestones: readonly Milestone[]): { order: string[]; of: (task: Task) => string[] } {
  const labels = new Map(milestoneOrder(milestones.filter((m) => m.kind === 'milestone')).map((m) => [m.id, milestoneLabel(m)]));
  const used = new Set(tasks.map((task) => (task.milestoneId === null ? TASK_NO_MILESTONE : labels.get(task.milestoneId) ?? TASK_NO_MILESTONE)));
  const order = [...labels.values(), TASK_NO_MILESTONE].filter((label) => used.has(label));
  return { order, of: (task) => [task.milestoneId === null ? TASK_NO_MILESTONE : labels.get(task.milestoneId) ?? TASK_NO_MILESTONE] };
}

/** "Σ 28 d · 2 done · 26 remaining" from `plan.sizing`, never summed here (UI-361); null while no task carries days. */
export function taskSummary(sizing: Sizing, context: UnitContext): string | null {
  const schedule = sizing.schedule;
  // no task carries days: say so here, where the missing "task days" link of the panel lands (OWN-D6)
  if (sizing.taskSum === null && sizing.type !== 'event' && sizing.tasks.length > 0 && sizing.tasks.every((task) => task.effortDays === null)) {
    const reason = sizeGap(sizing).reason;
    if (schedule !== null && schedule.sizeSource === 'entered') return `${reason}. The size entered for the project is used instead.`;
    return `${reason}${schedule !== null ? ', so the project has no Scope and no End date' : ''}. Scope is the sum of the task days.`;
  }
  if (sizing.taskSum === null || schedule === null) return null;
  const done = schedule.doneDays ?? 0;
  const remaining = workIsOver(sizing) ? null : schedule.remainingDays;
  return `Σ ${effort(sizing.taskSum, context)} · ${effort(done, context)} done${remaining === null ? '' : ` · ${effort(remaining, context)} remaining`}`;
}

// ---- dependencies (UI-410) -----------------------------------------------------------------------------------------------

export const TRACKER_STATE: Record<string, string> = { overdue: 'Overdue', soon: 'Due soon', later: 'Later', nodate: 'No date', done: 'Tied to finished work' };

/** Where the needed-by date comes from (the tracker's `needFrom`), in words. */
export function needSource(row: TrackerRow | undefined): string {
  if (!row) return '';
  switch (row.needFrom) {
    case 'milestone': return `from milestone ${row.milestoneNumber ?? ''}`.trim(); // the date itself says when it is calculated (OWN-D80)
    case 'window': return row.windowFinish ? `from the window, ending ${formatDate(row.windowFinish)}` : 'from the window';
    case 'page': return 'entered on the dependency';
    default: return '';
  }
}

/**
 * OWN-D178: the "Needed by" cell. The tracker lists only the open dependencies of a project in the plan; for any other (resolved, superseded, or of a closed
 * project) the date is read from the dependency itself, by the tracker's rule: the window of an event, else the date entered, else the milestone's entered date.
 */
export function neededBy(dependency: Pick<Dependency, 'type' | 'window' | 'eventId' | 'needBy'>, row: TrackerRow | undefined, milestone: Pick<Milestone, 'number' | 'date'> | undefined): { date: string; calculated: boolean; source: string } | null {
  if (row) return row.need === null ? null : { date: row.need, calculated: row.needCalculated, source: needSource(row) };
  const stored = (from: Pick<TrackerRow, 'need' | 'needFrom'> & Partial<TrackerRow>) => (from.need === null ? null : { date: from.need, calculated: false, source: needSource(from as TrackerRow) });
  if (dependency.type === 'event') {
    const window = dependency.window as { start: string; finish: string } | null;
    if (window) return stored({ need: window.start, needFrom: 'window', windowFinish: window.finish });
    if (dependency.eventId !== null) return null; // the calendar gives its date, and this page does not hold the calendar
  }
  if (dependency.needBy !== null) return stored({ need: dependency.needBy, needFrom: 'page' });
  return stored({ need: milestone?.date ?? null, needFrom: 'milestone', milestoneNumber: milestone?.number ?? null });
}

// ---- schedule notes (UI-929) ---------------------------------------------------------------------------------------------

export type ScheduleNoteRow = PlanProject['scheduleNotes'][number];

/** The notes of this project only, in the server's order. `plan.project` also carries the person-level notes (projectId null); see R1PG-SI-1. */
export const projectNotes = (notes: readonly ScheduleNoteRow[], projectId: string): ScheduleNoteRow[] => notes.filter((note) => note.projectId === projectId);

// ---- URL: the drawer host (R1-SIZE) --------------------------------------------------------------------------------------

/** The search string with the `drawer` parameter set or removed, starting from the one given (callers pass `window.location.search`, R1P6A-D8). */
export function withDrawer(search: string, name: string | null): URLSearchParams {
  const next = new URLSearchParams(search);
  if (name === null) next.delete('drawer');
  else next.set('drawer', name);
  return next;
}

// ---- the Scope and End date drawer (UI-365, R1-SIZE) ---------------------------------------------------------------------

export interface DrawerTaskRow { id: string; name: string; days: string; done: string; unsized: boolean }
export interface DrawerScope {
  /** `tasks`, `entered`, `none`, or `event`. */
  source: 'tasks' | 'entered' | 'none' | 'event';
  tasks: DrawerTaskRow[];
  /** Label and value pairs under the table (or alone): counted/remaining for tasks; entered size, remaining and the entry date for an entered size. */
  totals: { key: string; label: string; value: string }[];
  band: { size: string; bounds: string } | null;
  note: string | null;
}
export interface DrawerPersonRow { assignmentId: string; personId: string; name: string; allocation: string; availability: string; contribution: string; note: string | null; muted: boolean }
export interface DrawerPeople { rows: DrawerPersonRow[]; total: string | null }
export interface DrawerEnd {
  missing: string | null;
  rows: { key: string; label: string; value: string }[];
}

/** The band's bounds from `settings.sizeBands` as sent in `plan.sizing`: "up to 5 days", "over 5 and up to 15 days", "over 90 days". */
export function bandBounds(size: string, bands: Sizing['bands'], context: UnitContext): string {
  const index = bands.findIndex((band) => band.size === size);
  const band = bands[index];
  if (!band) return '';
  const below = index > 0 ? bands[index - 1]?.maxDays ?? null : null;
  if (band.maxDays === null) return below === null ? '' : `over ${effortWords(below, context)}`;
  return below === null ? `up to ${effortWords(band.maxDays, context)}` : `over ${effortWords(below, context)} and up to ${effortWords(band.maxDays, context)}`;
}

export function drawerScope(sizing: Sizing, context: UnitContext): DrawerScope {
  const schedule = sizing.schedule;
  if (sizing.type === 'event') return { source: 'event', tasks: [], totals: [], band: null, note: 'Not sized: an event is dated by hand', };
  const source = schedule === null ? (sizing.taskSum !== null ? 'tasks' : sizing.enteredSizeDays !== null ? 'entered' : 'none') : schedule.sizeSource;
  if (source === 'none' || (schedule !== null && schedule.sizeDays === null)) return { source: 'none', tasks: [], totals: [], band: null, note: 'Not sized yet' };
  const band = schedule?.sizeBand ? { size: schedule.sizeBand, bounds: bandBounds(schedule.sizeBand, sizing.bands, context) } : null;
  const remaining = workIsOver(sizing) ? null : schedule?.remainingDays ?? null;
  if (source === 'tasks') {
    const tasks = sizing.tasks.map((task) => ({
      id: task.taskId,
      name: task.name,
      days: task.effortDays === null ? 'counts 0 days' : effort(task.effortDays, context),
      done: task.done ? 'Done' : 'Not done',
      unsized: task.effortDays === null,
    }));
    const totals = [{ key: 'counted', label: 'Counted', value: effortWords(schedule?.sizeDays ?? sizing.taskSum ?? 0, context) }];
    if (remaining !== null) totals.push({ key: 'remaining', label: 'Remaining', value: effortWords(remaining, context) });
    return { source: 'tasks', tasks, totals, band, note: null };
  }
  const totals: DrawerScope['totals'] = [];
  const size = schedule?.sizeDays ?? sizing.enteredSizeDays;
  if (size !== null) totals.push({ key: 'entered', label: 'Entered size', value: effortWords(size, context) });
  if (remaining !== null) totals.push({ key: 'remaining', label: 'Remaining', value: effortWords(remaining, context) });
  if (sizing.remainingAsOf !== null && !workIsOver(sizing)) totals.push({ key: 'entered-on', label: 'Entered on', value: weekdayDate(sizing.remainingAsOf) });
  return { source: 'entered', tasks: [], totals, band, note: null };
}

export function drawerPeople(sizing: Sizing): DrawerPeople {
  const ordered = [...sizing.assignments.filter((row) => row.activeOnAnchor), ...sizing.assignments.filter((row) => !row.activeOnAnchor)];
  const rows = ordered.map((row): DrawerPersonRow => {
    const none = row.allocationPercent === null;
    const stakeholder = row.kind === 'stakeholder'; // OWN-D122
    return {
      assignmentId: row.assignmentId,
      personId: row.personId ?? '',
      name: row.name,
      allocation: none ? 'No allocation' : `${fmtNum(row.allocationPercent ?? 0)}%`,
      availability: stakeholder ? 'None' : `${fmtNum(row.availability)}%`,
      contribution: none || stakeholder ? DASH : rateText(row.ratePerDay),
      note: stakeholder ? 'Stakeholder' : row.availabilitySet ? null : 'Capacity not set, counted as 100%', // OWN-D46
      muted: !row.activeOnAnchor,
    };
  });
  const schedule = sizing.schedule;
  const total = sizing.type === 'event' || schedule === null || schedule.ratePerDay === null ? null : rateText(schedule.ratePerDay);
  return { rows, total };
}

const MISSING_ORDER = ['start', 'scope', 'people'] as const;

export function drawerEnd(sizing: Sizing, facts: EndFacts): DrawerEnd {
  const schedule = sizing.schedule;
  const end = endCell(sizing, facts);
  const row = (key: string, label: string, value: string) => ({ key, label, value });
  if (schedule === null || sizing.type === 'event' || schedule.finishSource === 'actual') {
    const rows = [row('end', 'End date', end.tag ? `${end.now}` : end.now)];
    if (end.how) rows.push(row('how', 'Note', end.how));
    return { missing: null, rows };
  }
  if (schedule.state === 'unscheduled') {
    const words = MISSING_ORDER.filter((word) => schedule.missing.some((item) => MISSING_WORD[item] === word)).map((word) => (word === 'scope' ? sizeGap(sizing).label : word));
    return { missing: joinWords(words), rows: [row('start', 'Start', schedule.missing.includes('start') ? 'No start date' : weekdayDate(schedule.start)), // P4 (OWN-D75): the schedule's own start is then today, a stand-in
      row('end', 'End date', 'No schedule')] };
  }
  const rows = [row('start', 'Start', weekdayDate(schedule.start)), row('anchor', 'Anchor day', schedule.anchor === null ? DASH : weekdayDate(schedule.anchor))];
  rows.push(row('effort-end', 'Effort-based End date', schedule.effortFinish === null ? DASH : weekdayDate(schedule.effortFinish)));
  rows.push(row('last-milestone', 'Last dated milestone', schedule.lastMilestoneDate === null ? 'None' : weekdayDate(schedule.lastMilestoneDate)));
  rows.push(row('last-wait', 'Last wait ends', schedule.lastWaitEnd === null ? 'None' : weekdayDate(schedule.lastWaitEnd)));
  rows.push(row('driver', 'Driver', schedule.driver === 'wait' ? 'wait (the End date is held until the last wait ends)' : schedule.driver ?? DASH));
  rows.push(row('end', 'End date', schedule.state === 'beyond-horizon' || schedule.finish === null ? 'Beyond the planning horizon' : `${weekdayDate(schedule.finish)} (${schedule.finishSource})`));
  rows.push(row('duration', 'Duration', schedule.durationWorkingDays === null ? DASH : durationText(schedule, sizing.waits)));
  if (schedule.waitDays > 0) rows.push(row('wait-days', 'Waiting', waitingFromToday(schedule.waitDays)));
  const deadline = schedule.governingDeadline;
  if (deadline) {
    const name = facts.milestones.find((m) => m.id === deadline.milestoneId)?.name;
    rows.push(row('deadline', 'Governing deadline', `${name ? `${name} ` : ''}${weekdayDate(deadline.date)}`));
  } else rows.push(row('deadline', 'Governing deadline', 'None'));
  return { missing: null, rows };
}

// ---- dated items (UI-927) ------------------------------------------------------------------------------------------------

const DATED_TYPE: Record<string, string> = { deadline: 'Deadline', milestone: 'Milestone target', window: 'Calendar window', ask: 'Dated ask', start: 'Start date', end: 'End date' };

export type DatedItem = NonNullable<PlanProject['datedItems']>[number];
export interface DatedRow { key: string; type: string; when: string; label: string; detail: string | null; source: string; refType: DatedItem['refType']; refId: string }

/** The date or window as UI-927 words it: "2/22/27", "1/4/27 → 1/15/27", with "(month-level)" when the server only knows a month (a month reads `Mar 2027`, OWN-D30). */
export function datedWhen(item: Pick<DatedItem, 'date' | 'end' | 'fromMonth' | 'toMonth' | 'level' | 'calculated'>): string {
  if (item.calculated && item.date) return sourcedDate(item.date, true); // OWN-D80
  const from = item.date ?? item.fromMonth;
  const to = item.date === null ? (item.end ?? item.toMonth) : item.end; // a month bound only describes an item that has no day
  const one = from ?? to; // `formatDate` reads a `YYYY-MM` month as `Mar 2027`
  const span = from && to && to !== from ? `${formatDate(from)} → ${formatDate(to)}` : (one ? formatDate(one) : DASH);
  return item.level === 'month' ? `${span} (month-level)` : span;
}

/** The server's source text for a milestone ends in its date, `milestone 2 (2027-02-22)`; when the parenthesis holds only a day it reads M/D/YY (a typed date note is left as it is). */
const dateOnlyInParens = (source: string): string => source.replace(/\((\d{4}-\d{2}-\d{2})\)$/, (_all, day: string) => `(${formatDate(day)})`);

/** The rows in date order (the server's list is grouped by kind, not sorted; an item with no date goes last, the server's order breaks ties); an ask whose `refId` is a loaded Decision dependency reads "Decision date". */
const GENERATED_LABEL = /^(deadline: |milestone \d+: |starts$|ends$)/;
const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** OWN-D33: on a project's own page the project's name in front of an item or its source ("Alpha · milestone 2: …") says nothing; it is dropped. */
export function withoutProjectName(text: string, names: readonly (string | null | undefined)[]): string {
  for (const name of names) if (name && text.startsWith(`${name} · `)) return text.slice(name.length + 3);
  return text;
}

export function datedRows(items: readonly DatedItem[], dependencies: readonly Pick<Dependency, 'id' | 'type'>[], projectNames: readonly (string | null | undefined)[] = []): DatedRow[] {
  const decisions = new Set(dependencies.filter((d) => d.type === 'decision').map((d) => d.id));
  const when = (item: DatedItem): string => item.date ?? item.fromMonth ?? '9999';
  const ordered = items.map((item, index) => ({ item, index })).sort((a, b) => when(a.item).localeCompare(when(b.item)) || a.index - b.index);
  return ordered.map(({ item, index }) => {
    const label = withoutProjectName(item.label, projectNames);
    return {
      key: `${index}-${item.type}-${item.refId}`,
      type: item.type === 'ask' && decisions.has(item.refId) ? 'Decision date' : (DATED_TYPE[item.type] ?? item.type),
      when: datedWhen(item),
      label: label !== item.label && GENERATED_LABEL.test(label) ? upperFirst(label) : label, // a typed title keeps its own capitals
      detail: item.detail,
      source: upperFirst(dateOnlyInParens(withoutProjectName(item.source, projectNames))),
      refType: item.refType,
      refId: item.refId,
    };
  });
}

// ---- row jumps (OWN-D19; the dated items' own "Open" link was removed by OWN-D33) --------------------------------------------------------------------------

/** The kinds of row another page can link to: R3-NAV (OWN-D147) added the task and the wait, which a search result opens. */
export type PageRowKind = 'milestone' | 'deadline' | 'dependency' | 'task' | 'wait';

/** The DOM id of a row of this page's Milestones, Deadlines, Plan tasks, Waits or Dependencies table (`DataTable` `rowId`). */
export function pageRowId(kind: PageRowKind, id: string): string {
  return `project-row-${kind}-${id}`;
}

/** OWN-D19: the address of one row of a project page, for links from other pages (the Roadmap chart): the project page scrolls to it and flashes it. */
export function projectRowHref(projectKey: string, kind: PageRowKind, id: string): string {
  return `/projects/${projectKey}#${pageRowId(kind, id)}`;
}

/** UC-46: where a retired project key redirects: the current key with the search and the row anchor (`#project-row-...`) of the address that was asked for. */
export function canonicalProjectHref(key: string, search: string, hash: string): string {
  return `/projects/${key}${search}${hash}`;
}

const SECTION_OF_ROW: Record<string, string> = { milestone: 'project-section-milestones', deadline: 'project-section-milestones', dependency: 'project-section-dependencies', task: 'project-section-tasks', wait: 'project-section-waits' };
const ROW_HASH = /^#(project-row-(milestone|deadline|dependency|task|wait)-[A-Za-z0-9_-]+)$/;

/**
 * OWN-D19: what a URL hash asks the project page to jump to: the id of a row (`pageRowId`) and the section heading to fall back to. An empty,
 * unrelated or malformed hash gives `null` and the page does nothing.
 */
export function rowHashTarget(hash: string): { rowId: string; sectionId: string } | null {
  const match = ROW_HASH.exec(hash);
  if (!match) return null;
  return { rowId: match[1] as string, sectionId: SECTION_OF_ROW[match[2] as string] as string };
}

/** The slice of `document` the jump needs, so it can be tested without a DOM. */
export interface JumpDocument {
  getElementById(id: string): { scrollIntoView(): void; focus(): void; classList: { add(name: string): void; remove(name: string): void } } | null;
}

export const ROW_FLASH_CLASS = 'row-flash';
export const ROW_FLASH_MS = 2000;

/**
 * Scrolls to the row and focuses it (the row has `tabIndex=-1`) and flashes the highlight class for about two seconds; a row that is not
 * on the page sends the jump to the section heading instead. Returns where it landed. No URL change (same pattern as `JumpLink`).
 */
export function jumpToRow(target: { rowId: string; sectionId: string }, doc: JumpDocument, later: (fn: () => void, ms: number) => void = (fn, ms) => { setTimeout(fn, ms); }): 'row' | 'section' | 'none' {
  const row = doc.getElementById(target.rowId);
  const element = row ?? doc.getElementById(target.sectionId);
  if (!element) return 'none';
  element.scrollIntoView();
  element.focus();
  if (!row) return 'section';
  row.classList.add(ROW_FLASH_CLASS);
  later(() => row.classList.remove(ROW_FLASH_CLASS), ROW_FLASH_MS);
  return 'row';
}

// ---- OWN-D21: "Open in Jira" above the Plan tasks table -------------------------------------------------------------------

const JIRA_KEY = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;

/**
 * OWN-D21: the address of a Jira search for the Jira keys of these tasks, or `null` (no button). The keys are the Jira `externalRefs` of the tasks
 * (not the project's or a milestone's), each once in the order the tasks are listed, as stored; one that is not shaped like an issue key is skipped.
 * `base` is `settings.jiraBaseUrl`; the JQL is `key IN(K1, K2) ORDER BY status ASC` encoded with `encodeURIComponent` (a space is `%20`, a comma `%2C`).
 * The address goes through `safeLink`, and only an `external` (http or https) result counts.
 */
export function jiraSearchUrl(base: string | null, tasks: readonly { externalRefs: readonly { system: string; key: string }[] }[]): string | null {
  if (!base) return null;
  const keys: string[] = [];
  for (const task of tasks) {
    for (const ref of task.externalRefs) {
      if (ref.system === 'jira' && JIRA_KEY.test(ref.key) && !keys.includes(ref.key)) keys.push(ref.key);
    }
  }
  if (keys.length === 0) return null;
  const jql = `key IN(${keys.join(', ')}) ORDER BY status ASC`;
  const link = safeLink(`${base.replace(/\/+$/, '')}/issues?jql=${encodeURIComponent(jql)}`);
  return link?.kind === 'external' ? link.href : null;
}

/**
 * OWN-D130: the address of a task's Jira issue, `<jiraBaseUrl>/browse/<key>`, or `null` (the key is then plain text). Only a `jira` reference whose
 * key is shaped like an issue key (either case) gets one, and only from the address in the settings: a `url` stored with the reference is not used.
 */
export function jiraIssueUrl(base: string | null, ref: { system: string; key: string }): string | null {
  if (!base || ref.system !== 'jira' || !JIRA_KEY.test(ref.key.toUpperCase())) return null;
  const link = safeLink(`${base.replace(/\/+$/, '')}/browse/${encodeURIComponent(ref.key)}`);
  return link?.kind === 'external' ? link.href : null;
}

// ---- waits (OWN-D25) -----------------------------------------------------------------------------------------------------

/** The accessible name and tooltip of one wait: `Wait: <name>, <start> to <end>, N working days`. */
export function waitLabel(wait: { name: string; firstDay: string; endDate: string; days: number }): string {
  return `Wait: ${wait.name}, ${formatDate(wait.firstDay)} to ${formatDate(wait.endDate)}, ${waitingDays(wait.days)}`;
}

/** The waits in date order (start, then name), as the Waits section lists them. */
export function waitRows(waits: readonly Wait[]): Wait[] {
  return [...waits].sort((a, b) => a.firstDay.localeCompare(b.firstDay) || a.name.localeCompare(b.name));
}

/** Every working day the waits cover, a day under two waits counted once (UC-41: the one rule of the page's waiting figures). */
export function waitDaysInAll(waits: readonly { startDate: string; days: number }[]): number {
  const intervals = waitIntervals(waits);
  const first = intervals[0];
  const last = intervals[intervals.length - 1];
  return first && last ? waitWorkingDaysIn(intervals, first.from, last.to) : 0;
}

/**
 * The line above the Waits table: how many waits and how many working days they cover in all; null when there are none. Waits that overlap
 * count their shared days once, and the line then says so, because the Working days column adds up to more.
 */
export function waitSummary(waits: readonly Wait[]): string | null {
  if (waits.length === 0) return null;
  const total = waitDaysInAll(waits);
  const listed = waits.reduce((sum, wait) => sum + wait.days, 0);
  return `${plural(waits.length, 'wait', 'waits')}, ${waitingDays(total)} in all${total < listed ? ' (overlapping days count once)' : ''}`;
}
