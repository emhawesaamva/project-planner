// R1-PROJECTS: the pure part of the Projects screen (UI-300..UI-306, UI 4.3). No React, no DOM, no clock: row shaping from
// `plan.projects` (in-plan projects) and `projects.list` (the Closed chip), the column catalogue with the two
// presets, the group-by orders, the text of the cells and the request plan. Every calculated figure (End date, Scope, rate,
// deadline) is the server's; this module only formats it.
import { addDays, fmtNum, mondayOf, monthEnd, monthIndex, rateText, toDisplayHours } from '@pp/engine';
import { fmtDays1 } from '../days.ts';
import type { components } from '../../api/generated/schema';
import { DEFAULT_LIFECYCLE, NONE, hasCustomLifecycle, planQuery } from '../../components/filters.ts';
import type { FilterState } from '../../components/filters.ts';
import { formatDate, sourcedDate } from '../../dates.ts';
import { lateFirst } from '../late.ts';
import { workIsOver } from '../workIsOver.ts';

export type PlanProjectRow = components['schemas']['PlanProjectsData'][number];
export type Schedule = PlanProjectRow['schedule'];
export type ListedProject = components['schemas']['ProjectsListData'][number];

export const IN_PLAN_LIFECYCLES: readonly string[] = DEFAULT_LIFECYCLE;
export const CLOSED_LIFECYCLES: readonly string[] = ['complete', 'deferred', 'cancelled'];

export interface ProjectRow {
  id: string;
  key: string;
  title: string;
  planTitle: string | null;
  groupId: string | null;
  groupName: string | null;
  goalIds: string[];
  type: 'work' | 'event'; // OWN-D47
  lifecycle: string;
  health: string;
  statusLabel: string;
  startDate: string | null;
  /** OWN-D112: what an edit from this screen needs: the version of its `If-Match` and the entered values. */
  version: number;
  finishDate: string | null;
  sizeDays: number | null;
  remainingDays: number | null;
  schedule: Schedule | null;
  who: string[];
  people: { name: string; allocationPercent: number | null }[];
  /** `undefined` when the source has no such member (a `projects.list` row has no next milestone: the cell reads "—"). */
  nextMilestone: { number: number; name: string; date: string; calculated: boolean } | null | undefined;
  /** The deadline count; `null` when the source has none (no "+N" on a `projects.list` row). */
  deadlines: number | null;
  dependenciesOpen: number | null;
  noteCount: number | null;
  tags: string[];
  /** OWN-D44: the project's Jira epic key. */
  epic: string | null;
  updatedAt: string;
  /** Assignments, kept only for the client-side "No one allocated" test on a `projects.list` row. */
  allocations: { personId: string; allocationPercent: number | null }[] | null;
}

/** DM-026: the legacy label of the Status column (UI-802). A proposed project prints as Active: what a reader without the status menu sees (OWN-D112). Everywhere else it reads Proposed (`projectStatusLabel` of the engine, OWN-D168). */
export function statusLabelOf(lifecycle: string, health: string): string {
  if (lifecycle === 'complete') return 'Complete';
  if (lifecycle === 'paused') return 'Paused';
  if (lifecycle === 'deferred') return 'Deferred';
  if (lifecycle === 'cancelled') return 'Cancelled';
  if (lifecycle === 'active' && health !== 'on-track') return 'At risk';
  return 'Active';
}

export function fromPlanRow(row: PlanProjectRow): ProjectRow {
  return {
    id: row.id,
    key: row.key,
    title: row.title,
    planTitle: row.planTitle,
    groupId: row.groupId,
    groupName: row.groupName,
    goalIds: row.goalIds,
    type: row.type,
    lifecycle: row.lifecycle,
    health: row.health,
    statusLabel: statusLabelOf(row.lifecycle, row.health),
    startDate: row.startDate,
    version: row.version,
    finishDate: row.finishDate,
    sizeDays: row.sizeDays,
    remainingDays: row.remainingDays,
    schedule: row.schedule,
    who: row.who,
    people: row.people.map((person) => ({ name: person.name, allocationPercent: person.kind === 'stakeholder' ? null : person.allocationPercent })),
    nextMilestone: row.nextMilestone ? { number: row.nextMilestone.number, name: row.nextMilestone.name, date: row.nextMilestone.date, calculated: row.nextMilestone.calculated } : null,
    deadlines: row.counts.deadlines,
    dependenciesOpen: row.counts.dependenciesOpen,
    noteCount: row.noteCount,
    tags: row.tags,
    epic: row.epic,
    updatedAt: row.updatedAt,
    allocations: null,
  };
}

/** The members `expand=calc,assignments,people,counts` add to a `projects.list` row (API-056); the generated type does not describe them. */
export interface ListedExtras {
  calc?: { schedule: Schedule | null };
  assignments?: { personId: string; allocationPercent?: number | null }[];
  counts?: { dependenciesOpen?: number };
}

export interface ListContext {
  /** `meta.people` of the response: id to name. */
  people: ReadonlyMap<string, string>;
  /** OWN-D122: the people of that map who are stakeholders: listed by name, their allocation counts for nothing. */
  stakeholders?: ReadonlySet<string>;
  groups: ReadonlyMap<string, string>;
}

export function fromListedRow(row: ListedProject, context: ListContext): ProjectRow {
  const extra = row as ListedProject & ListedExtras;
  const assignments = (extra.assignments ?? []).map((a) => (context.stakeholders?.has(a.personId) ? { ...a, allocationPercent: null } : a));
  return {
    id: row.id,
    key: row.key,
    title: row.title,
    planTitle: row.planTitle,
    groupId: row.groupId,
    groupName: row.groupId ? (context.groups.get(row.groupId) ?? null) : null,
    goalIds: row.goalIds,
    type: row.type,
    lifecycle: row.lifecycle,
    health: row.health,
    statusLabel: statusLabelOf(row.lifecycle, row.health),
    startDate: row.startDate,
    version: row.version,
    finishDate: row.finishDate,
    sizeDays: row.sizeDays,
    remainingDays: row.remainingDays,
    schedule: extra.calc?.schedule ?? null,
    who: assignments.flatMap((a) => { const name = context.people.get(a.personId); return name ? [name] : []; }),
    people: assignments.flatMap((a) => { const name = context.people.get(a.personId); return name ? [{ name, allocationPercent: a.allocationPercent ?? null }] : []; }),
    nextMilestone: undefined,
    deadlines: null,
    dependenciesOpen: extra.counts?.dependenciesOpen ?? null,
    noteCount: null,
    tags: row.tags,
    epic: row.epic,
    updatedAt: row.updatedAt,
    allocations: assignments.map((a) => ({ personId: a.personId, allocationPercent: a.allocationPercent ?? null })),
  };
}

// ---- requests ------------------------------------------------------------------------------------------------------------

export interface ChipFlags { closed: boolean }
/** The Closed box of Projects (`closed=1`). OWN-D117: Home has none, since it never lists a closed project (OWN-D102); one left in its URL is ignored. */
export const parseFlags = (params: URLSearchParams, home: boolean): ChipFlags => ({ closed: !home && params.get('closed') === '1' });

const byStartThenKey = (a: ProjectRow, b: ProjectRow): number => {
  if (a.startDate !== b.startDate) return a.startDate === null ? 1 : b.startDate === null ? -1 : a.startDate < b.startDate ? -1 : 1;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
};

/**
 * The rows in display order (OWN-D24). Under group headings (Group by Group) the plan rows keep the server's grouped order (groups by earliest start date,
 * "No group" last, members by start date, OWN-D93), then the closed ones by start date. Every other listing shows no group headings and is
 * ordered by the entered start date (no start date last), then the key.
 */
export function orderRows(planRows: readonly ProjectRow[], listRows: readonly ProjectRow[], by: GroupBy = 'none'): ProjectRow[] {
  if (by === 'group') return [...planRows, ...[...listRows].sort(byStartThenKey)];
  return [...planRows, ...listRows].sort(byStartThenKey);
}

export interface RequestPlan {
  /** The `plan.projects` query, or null when no in-plan lifecycle is wanted. */
  plan: Record<string, string> | null;
  /** The `projects.list` query (`inPlan=false`), or null when neither chip nor a closed lifecycle asks for it. */
  list: Record<string, string> | null;
}

/**
 * UI 4.3 Data: in-plan projects come from `plan.projects`; the Closed chip (complete, deferred, cancelled), or a Lifecycle filter naming a closed value, come from `projects.list`
 * with `inPlan=false`. A closed value never goes to `plan.projects` (a plan view answers nothing for it, API-095).
 */
export function requestPlan(filters: FilterState, flags: ChipFlags): RequestPlan {
  const selected = hasCustomLifecycle(filters) ? filters.lifecycle : null;
  const planLifecycles = selected ? selected.filter((value) => IN_PLAN_LIFECYCLES.includes(value)) : [...IN_PLAN_LIFECYCLES];
  const closed = flags.closed ? [...CLOSED_LIFECYCLES] : (selected ?? []).filter((value) => CLOSED_LIFECYCLES.includes(value));
  const listLifecycles = [...new Set(closed)];

  let plan: Record<string, string> | null = null;
  if (planLifecycles.length > 0) {
    plan = planQuery({ ...filters, lifecycle: [] });
    if (selected) plan.lifecycle = planLifecycles.join(',');
  }
  let list: Record<string, string> | null = null;
  if (listLifecycles.length > 0) {
    list = { inPlan: 'false', lifecycle: listLifecycles.join(','), expand: 'calc,assignments,people,counts', limit: '50' };
    // `projects.list` takes real ids only: the "No goal" and "No one allocated" values are applied to its rows in the browser.
    const goals = filters.goal.filter((value) => value !== NONE);
    if (goals.length > 0 && !filters.goal.includes(NONE)) list.goalId = goals.join(',');
    const people = filters.person.filter((value) => value !== NONE);
    if (people.length > 0 && !filters.person.includes(NONE)) list.personId = people.join(',');
    if (filters.group.length > 0) list.groupId = filters.group.join(',');
    if (filters.q) list.q = filters.q;
  }
  return { plan, list };
}

/** The browser-side half of the goal and person filters for `projects.list` rows (the server cannot take `none`). */
export function matchesListFilters(row: ProjectRow, filters: FilterState): boolean {
  if (filters.goal.includes(NONE)) {
    const real = filters.goal.filter((value) => value !== NONE);
    if (!(row.goalIds.length === 0 || row.goalIds.some((id) => real.includes(id)))) return false;
  }
  if (filters.person.includes(NONE)) {
    const real = filters.person.filter((value) => value !== NONE);
    const own = row.allocations ?? [];
    const holder = own.some((a) => real.includes(a.personId));
    const unowned = own.every((a) => a.allocationPercent === null);
    if (!(holder || unowned)) return false;
  }
  return true;
}

// ---- columns and presets -------------------------------------------------------------------------------------------------

export const COLUMN_KEYS = ['title', 'key', 'group', 'goals', 'status', 'lifecycle', 'health', 'type', 'start', 'end', 'deadline', 'scope', 'remaining', 'rate', 'people', 'work', 'next', 'depsOpen', 'notes', 'refs', 'tags', 'updated'] as const;
export type ColumnKey = (typeof COLUMN_KEYS)[number];

/** UI-300: the defaults (marked "on" in the table). */
export const DEFAULT_COLUMNS: readonly ColumnKey[] = ['title', 'group', 'goals', 'status', 'start', 'end', 'deadline', 'scope', 'rate', 'next'];
/** UI-300: the preset "Legacy Bases view" selects exactly these seven, in this order (`projects-dashboard.base`). */
export const LEGACY_COLUMNS: readonly ColumnKey[] = ['title', 'status', 'start', 'end', 'deadline', 'scope', 'rate'];

export const PRESETS = ['default', 'legacy'] as const;
export type Preset = (typeof PRESETS)[number];
export const PRESET_LABEL: Record<Preset, string> = { default: 'Default', legacy: 'Legacy Bases view' };

export function parsePreset(value: string | null): Preset {
  return value === 'legacy' ? 'legacy' : 'default';
}

export const COLUMN_LABEL: Record<ColumnKey, string> = {
  title: 'Title', key: 'Key', group: 'Group', goals: 'Goals', status: 'Status', lifecycle: 'Lifecycle', health: 'Health', type: 'Type',
  start: 'Start date', end: 'End date', deadline: 'Deadline', scope: 'Scope (days)', remaining: 'Remaining days', rate: 'People (rate)', people: 'People',
  work: 'Work', next: 'Next milestone', depsOpen: 'Open dependencies', notes: 'Notes count', refs: 'Epic', tags: 'Tags', updated: 'Updated',
};

export function parseColumns(value: string | null): ColumnKey[] | null {
  if (value === null) return null;
  const keys = value.split(',').map((part) => part.trim()).filter((part): part is ColumnKey => (COLUMN_KEYS as readonly string[]).includes(part));
  return keys.length > 0 ? [...new Set(keys)] : null;
}

/** The columns shown: the preset's exactly for Legacy; otherwise `cols` from the URL, else the stored choice, else the defaults, in catalogue order. */
export function effectiveColumns(preset: Preset, fromUrl: ColumnKey[] | null, stored: ColumnKey[] | null): ColumnKey[] {
  if (preset === 'legacy') return [...LEGACY_COLUMNS];
  const chosen = fromUrl ?? stored ?? [...DEFAULT_COLUMNS];
  return COLUMN_KEYS.filter((key) => chosen.includes(key));
}

export interface SortSpec { key: string; direction: 'asc' | 'desc' }

export function parseSort(value: string | null, known: readonly string[]): SortSpec | null {
  if (!value) return null;
  const direction = value.startsWith('-') ? 'desc' : 'asc';
  const key = value.replace(/^-/, '');
  return known.includes(key) ? { key, direction } : null;
}
export const sortParam = (sort: SortSpec | null): string | null => (sort ? `${sort.direction === 'desc' ? '-' : ''}${sort.key}` : null);

/** UI-300: the preset's default sort (Title ASC first; the later keys only break ties and titles are unique among in-plan projects). */
export const presetSort = (preset: Preset): SortSpec | null => (preset === 'legacy' ? { key: 'title', direction: 'asc' } : null);

// ---- group by ------------------------------------------------------------------------------------------------------------

export const GROUP_BYS = ['none', 'group', 'goal', 'lifecycle'] as const;
export type GroupBy = (typeof GROUP_BYS)[number];
export const GROUP_BY_LABEL: Record<GroupBy, string> = { none: 'None', group: 'Group', goal: 'Goal', lifecycle: 'Lifecycle' };
export type View = 'cards' | 'table';

/** OWN-D102: Home's View choice: the projects under way today, with those that start by the end of the chosen period. */
export const PERIODS = ['now', 'week', 'sprint', 'month'] as const;
export type Period = (typeof PERIODS)[number];
export const PERIOD_LABEL: Record<Period, string> = { now: 'Now', week: 'This week', sprint: 'This sprint', month: 'This month' };
export const PERIOD_EMPTY: Record<Period, string> = { now: 'No projects are under way today.', week: 'No projects are under way or start this week.', sprint: 'No projects are under way or start this sprint.', month: 'No projects are under way or start this month.' };

export function parsePeriod(value: string | null): Period {
  return value === 'week' || value === 'sprint' || value === 'month' ? value : 'now';
}

/**
 * The last day of the period: today, the Sunday of today's week (Monday to Sunday), the Sunday of next week (OWN-D103: "This sprint" is
 * this week and the next until the app knows the real sprints), or the last day of today's month.
 */
export function periodEnd(period: Period, today: string): string {
  if (period === 'week') return addDays(mondayOf(today), 6);
  if (period === 'sprint') return addDays(mondayOf(today), 13); // OWN-D103: a stand-in, to be replaced by the sprint calendar
  if (period === 'month') return monthEnd(monthIndex(today));
  return today;
}

/**
 * OWN-D102: under way (started on or before today and not yet finished) or starting by the end of the period. A project with no
 * start date and a closed one (complete, deferred, cancelled) are neither. An End date that is not known does not rule a project out.
 */
export function inPeriod(row: Pick<ProjectRow, 'startDate' | 'schedule' | 'lifecycle'>, period: Period, today: string): boolean {
  if (row.startDate === null || CLOSED_LIFECYCLES.includes(row.lifecycle)) return false;
  if (row.startDate > periodEnd(period, today)) return false;
  const finish = row.schedule?.finish ?? null;
  return finish === null || finish >= today;
}

export function parseView(value: string | null): View {
  return value === 'table' ? 'table' : 'cards';
}
/** UI-304: the Cards view defaults to Group by Group; the table to None. */
/** `home` (OWN-D101): Home starts ungrouped in both layouts. */
export function parseGroupBy(value: string | null, view: View, home = false): GroupBy {
  if (value !== null && (GROUP_BYS as readonly string[]).includes(value)) return value as GroupBy;
  return view === 'cards' && !home ? 'group' : 'none';
}

export interface GroupContext {
  /** Goal ids in `sortOrder`, with their names. */
  goals: readonly { id: string; name: string }[];
}

export const NO_GROUP = '__none__';
const LIFECYCLE_ORDER = ['proposed', 'active', 'paused', 'complete', 'deferred', 'cancelled'];
const LIFECYCLE_NAME: Record<string, string> = { proposed: 'Proposed', active: 'Active', paused: 'Paused', complete: 'Complete', deferred: 'Deferred', cancelled: 'Cancelled' };

/** The group keys a row sits under (Goal lists a multi-goal project under each of its goals, UI-301). */
export function groupKeysOf(row: ProjectRow, by: GroupBy): string[] {
  if (by === 'none') return ['all'];
  if (by === 'group') return [row.groupId ?? NO_GROUP];
  if (by === 'lifecycle') return [row.lifecycle];
  return row.goalIds.length > 0 ? row.goalIds : [NO_GROUP];
}

/** The group keys in display order: Group by first appearance in plan order, Goal by `sortOrder`, Lifecycle in its own order; "none" last. */
export function groupOrder(rows: readonly ProjectRow[], by: GroupBy, context: GroupContext): string[] {
  if (by === 'none') {
    return ['all'];
  }
  const present = new Set(rows.flatMap((row) => groupKeysOf(row, by)));
  if (by === 'group') return [...new Set(rows.flatMap((row) => groupKeysOf(row, by)))];
  if (by === 'lifecycle') return LIFECYCLE_ORDER.filter((key) => present.has(key));
  const known = context.goals.map((goal) => goal.id).filter((id) => present.has(id));
  const rest = [...present].filter((key) => key !== NO_GROUP && !known.includes(key));
  return [...known, ...rest, ...(present.has(NO_GROUP) ? [NO_GROUP] : [])];
}

export function groupName(key: string, by: GroupBy, rows: readonly ProjectRow[], context: GroupContext): string {
  if (key === NO_GROUP) return by === 'goal' ? 'No goal' : 'No group';
  if (by === 'group') return rows.find((row) => row.groupId === key)?.groupName ?? key;
  if (by === 'lifecycle') return LIFECYCLE_NAME[key] ?? key;
  if (by === 'goal') return context.goals.find((goal) => goal.id === key)?.name ?? key;
  return 'All projects';
}

// ---- cell text -----------------------------------------------------------------------------------------------------------

export interface ScopeContext { units: 'days' | 'hours'; hoursPerDay: number }

const DASH = '—';

export function startText(row: ProjectRow): string {
  return row.startDate ? formatDate(row.startDate) : DASH;
}

const MISSING_WORD: Record<string, string> = { start: 'a start date', size: 'a size', allocation: 'an allocation' };

/** UI-300 End date: "calculated", "entered" or "actual" tag, "No schedule" with the missing items, or "Beyond the planning horizon". */
export function endText(row: ProjectRow): { text: string; tag: string | null } {
  const schedule = row.schedule;
  if (!schedule) return { text: DASH, tag: null };
  if (schedule.state === 'unscheduled') {
    const missing = schedule.missing.map((item) => MISSING_WORD[item] ?? item);
    return { text: missing.length > 0 ? `No schedule (needs ${missing.join(', ')})` : 'No schedule', tag: null };
  }
  if (schedule.state === 'beyond-horizon' || schedule.finish === null) return { text: 'Beyond the planning horizon', tag: null };
  return { text: formatDate(schedule.finish), tag: schedule.finishSource };
}

export function deadlineText(row: ProjectRow): string {
  const deadline = row.schedule?.governingDeadline;
  if (!deadline) return DASH;
  const type = deadline.type === 'hard' ? 'Hard' : deadline.type === 'soft' ? 'Soft' : 'type not set';
  const more = row.deadlines !== null && row.deadlines > 1 ? ` +${row.deadlines - 1}` : '';
  return `⚑ ${formatDate(deadline.date)} ${type}${more}`;
}

const days = (value: number, context: ScopeContext): string => (context.units === 'hours' ? `${fmtNum(toDisplayHours(value, context.hoursPerDay))} h` : `${fmtDays1(value)} d`);

/** UI-300 Scope: the derived size and its band ("10 d S"); "—" for an event or an unsized project. */
export function scopeText(row: ProjectRow, context: ScopeContext): string {
  const schedule = row.schedule;
  if (!schedule || row.type === 'event' || schedule.sizeDays === null) return DASH;
  return `${days(schedule.sizeDays, context)}${schedule.sizeBand ? ` ${schedule.sizeBand}` : ''}`;
}
/** OWN-D178: a completed project has no work left, whatever was entered or left undone when it was closed. */
export function remainingText(row: ProjectRow, context: ScopeContext): string {
  const schedule = row.schedule;
  if (!schedule || row.type === 'event' || workIsOver(row) || schedule.remainingDays === null) return DASH;
  return days(schedule.remainingDays, context);
}
export function workText(row: ProjectRow, context: ScopeContext): string {
  const schedule = row.schedule;
  if (!schedule || row.type === 'event' || schedule.sizeDays === null) return DASH;
  return days(schedule.sizeDays, context);
}
export function rateOf(row: ProjectRow): string {
  const rate = row.schedule?.ratePerDay;
  return rate === null || rate === undefined ? DASH : rateText(rate);
}
export function peopleText(row: ProjectRow): string {
  if (row.people.length === 0) return DASH;
  return row.people.map((person) => (person.allocationPercent === null ? person.name : `${person.name} ${person.allocationPercent}%`)).join(', ');
}
/** The next milestone and its date. OWN-D108: `plain` (Home's cards) leaves out the word "Calculated". */
export function nextMilestoneText(row: ProjectRow, { plain = false }: { plain?: boolean } = {}): string {
  const next = row.nextMilestone;
  return next ? `${next.name}, ${sourcedDate(next.date, !plain && next.calculated)}` : DASH;
}

/**
 * OWN-D168 (OWN-D116): "Late 3 days" for a next milestone whose date has passed, else null. It is what the expanded card says of it: the server's note
 * `milestone.past_not_done` is about the same milestones (not done, by the date shown, entered or calculated) and the same today.
 */
export function nextMilestoneLate(row: ProjectRow, today: string | undefined): string | null {
  const next = row.nextMilestone;
  return next ? lateFirst({ id: 'next', date: next.date }, new Set(['next']), today) : null;
}
/** OWN-D178: the table's Next milestone cell, in the words of Home and Goals: "Late 5 days · Design agreed, 12/2/26". */
export function nextMilestoneCell(row: ProjectRow, today: string | undefined): string {
  const late = nextMilestoneLate(row, today);
  return `${late === null ? '' : `${late} · `}${nextMilestoneText(row)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** `2027-02-22` to `Feb 2027` (the legacy `startCell` and `endCell`). */
export const monthText = (date: string): string => `${MONTHS[Number(date.slice(5, 7)) - 1] ?? ''} ${date.slice(0, 4)}`;

/** UI-304: the "Start → End date" chip (month text); the End date carries its tag. */
export function datesChipText(row: ProjectRow): string {
  const start = row.startDate ? monthText(row.startDate) : 'No start date';
  const end = endText(row);
  const finish = row.schedule?.finish ?? null;
  if (end.tag && finish !== null) return `${start} → ${monthText(finish)} (${end.tag})`;
  return `${start} → ${end.text}`;
}

/** UI-304: "S · 10 days" (hours with the preference); absent for an event and for an unsized project. */
export function scopeChipText(row: ProjectRow, context: ScopeContext): string | null {
  const schedule = row.schedule;
  if (!schedule || row.type === 'event' || schedule.sizeDays === null) return null;
  const amount = context.units === 'hours' ? `${fmtNum(toDisplayHours(schedule.sizeDays, context.hoursPerDay))} hours` : `${fmtDays1(schedule.sizeDays)} ${schedule.sizeDays === 1 ? 'day' : 'days'}`;
  return schedule.sizeBand ? `${schedule.sizeBand} · ${amount}` : amount;
}

/** UI-304: the ⚑ chip text and its variant: solid "Hard deadline <date>", outlined "Soft deadline <date>", solid "Deadline <date>" for no type. */
export function deadlineChip(row: ProjectRow): { text: string; kind: 'hard' | 'soft' | 'none' } | null {
  const deadline = row.schedule?.governingDeadline;
  if (!deadline) return null;
  const more = row.deadlines !== null && row.deadlines > 1 ? ` +${row.deadlines - 1}` : '';
  if (deadline.type === 'hard') return { text: `⚑ Hard deadline ${formatDate(deadline.date)}${more}`, kind: 'hard' };
  if (deadline.type === 'soft') return { text: `⚑ Soft deadline ${formatDate(deadline.date)}${more}`, kind: 'soft' };
  return { text: `⚑ Deadline ${formatDate(deadline.date)}${more}`, kind: 'none' };
}

// ---- sorting -------------------------------------------------------------------------------------------------------------

/** The value a column sorts by (UI-300: all columns sortable); null sorts last. Sorting is client-side over the loaded rows. */
export function sortValueOf(key: ColumnKey, row: ProjectRow, goalNames: ReadonlyMap<string, string>): string | number | null {
  switch (key) {
    case 'title': return row.title;
    case 'key': return row.key;
    case 'group': return row.groupName;
    case 'goals': return row.goalIds.length > 0 ? (goalNames.get(row.goalIds[0] ?? '') ?? '') : null;
    case 'status': return row.statusLabel;
    case 'lifecycle': return row.lifecycle;
    case 'health': return row.health;
    case 'type': return row.type;
    case 'start': return row.startDate;
    case 'end': return row.schedule && row.schedule.state === 'scheduled' ? row.schedule.finish : null;
    case 'deadline': return row.schedule?.governingDeadline?.date ?? null;
    case 'scope': return row.type === 'event' ? null : (row.schedule?.sizeDays ?? null);
    case 'remaining': return row.type === 'event' || workIsOver(row) ? null : (row.schedule?.remainingDays ?? null);
    case 'rate': return row.schedule?.ratePerDay ?? null;
    case 'people': return row.who.length > 0 ? row.who.join(', ') : null;
    case 'work': return row.type === 'event' ? null : (row.schedule?.sizeDays ?? null);
    case 'next': return row.nextMilestone?.date ?? null;
    case 'depsOpen': return row.dependenciesOpen;
    case 'notes': return row.noteCount;
    case 'refs': return row.epic ?? '';
    case 'tags': return row.tags.length > 0 ? row.tags.join(', ') : null;
    case 'updated': return row.updatedAt;
    default: return null;
  }
}

// ---- a cut list says so (UC-45) -----------------------------------------------------------------------------------------

/** Whether the list read stopped at the page cap while the server still had rows: `pageIndex` is the page just read (from 0). */
export function lastPageCut(pageIndex: number, maxPages: number, page: { hasMore?: boolean; nextCursor?: string | null } | undefined): boolean {
  return pageIndex >= maxPages - 1 && page?.hasMore === true;
}

/** The sentence under the toolbar when the closed projects were cut at the cap; null when the list is whole. */
export function cutNote(truncated: boolean, read: number): string | null {
  return truncated ? `Only the first ${read} closed projects are listed. Narrow the filters to find the others.` : null;
}

// ---- collapsed group headings in the URL (UC-45) --------------------------------------------------------------------------

/** The `collapsed` URL parameter: the keys of the group headings that are closed, comma-separated (a group id, a goal id, a lifecycle, `__none__`). */
export function parseCollapsed(value: string | null): Set<string> {
  return new Set((value ?? '').split(',').map((part) => part.trim()).filter(Boolean));
}

/** The parameter's next value after a heading is toggled, or null when nothing is collapsed (the parameter is then removed). */
export function toggleCollapsed(value: string | null, key: string): string | null {
  const next = parseCollapsed(value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next.size > 0 ? [...next].join(',') : null;
}
