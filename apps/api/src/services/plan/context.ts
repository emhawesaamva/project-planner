// API-070 item 6, API-094..096: the context every read model builds on. One database snapshot, one `computeSchedules` call, the
// plan redacted for the caller (BR-GEN-7), and the filters resolved to a list of project ids that is handed to the engine as its
// `ViewScope` (BR-GEN-11). Filters never change what the engine computes (V18).
import { computeSchedules, planOrder, computeWindow, weekdaysInMonth } from '@pp/engine';
import type { PlanCalcSnapshot, ProjectSchedule } from '@pp/engine';
import { ENGINE_VERSION, inPlan, isLive, isStakeholder, shownDates, startDateOrder } from '@pp/engine/internal';
import type { ShownDate } from '@pp/engine/internal';
import type { AccessContext } from '../context.ts';
import { DomainError, validationError } from '../../problem/problem.ts';
import { planOf, redactSnapshot, toSnapshot } from './data.ts';
import type { PDoc, PlanDocs } from './data.ts';

export type ScheduleMap = Record<string, ProjectSchedule>;
export type Window = ReturnType<typeof computeWindow>;

export const RESTRICTED_LABEL = 'Restricted project';
export const OTHER_WORK_LABEL = 'Other work';

export interface ReadInput {
  access: AccessContext;
  today: string;
  asOf: string | null;
  audience: 'internal' | 'presentation';
  generatedAt: string;
}

export interface Filters {
  goal?: string[] | undefined;
  person?: string[] | undefined;
  group?: string[] | undefined;
  lifecycle?: string[] | undefined;
  q?: string | undefined;
  projectId?: string[] | undefined;
}

export interface PlanContext {
  input: ReadInput;
  docs: PlanDocs;
  /** The plan with the names of hidden projects replaced; every engine call runs on it. */
  snapshot: PlanCalcSnapshot;
  schedules: ScheduleMap;
  today: string;
  hidden: ReadonlySet<string>;
  hiddenLabel: string;
  /** OWN-D148: the dependencies whose target project is archived (`planOf`). */
  archivedTargets: ReadonlySet<string>;
  /** Viewer or presentation: internal fields are omitted (API-072). */
  redacts: boolean;
  /** BR-ORDER (OWN-D24, the order that shows group headings) over the full snapshot. */
  order: string[];
  /** OWN-D24: the order of a listing with no group headings: the entered start date, then the key. */
  flatOrder: string[];
  projects: ReadonlyMap<string, PDoc>;
  milestones: ReadonlyMap<string, PDoc>;
  tasks: ReadonlyMap<string, PDoc>;
  assignments: ReadonlyMap<string, PDoc>;
  dependencies: ReadonlyMap<string, PDoc>;
  waits: ReadonlyMap<string, PDoc>;
  people: ReadonlyMap<string, PDoc>;
  goals: ReadonlyMap<string, PDoc>;
  groups: ReadonlyMap<string, PDoc>;
  events: ReadonlyMap<string, PDoc>;
  settings: PlanCalcSnapshot['settings'];
  /** OWN-D80: the date a milestone document is read at: the entered one, else its planned date (`calculated`). */
  shown: (milestone: PDoc) => ShownDate;
}

const byId = (list: readonly PDoc[]): Map<string, PDoc> => new Map(list.map((doc) => [doc._id, doc]));
export const str = (value: unknown): string => String(value ?? '');
export const arr = <T = unknown>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
export const ym = (day: string): string => day.slice(0, 7);

/** The in-plan project ids the caller may see, in BR-ORDER (grouped; OWN-D24). */
export const visibleOrder = (ctx: PlanContext): string[] => ctx.order.filter((id) => !ctx.hidden.has(id));

/** `stored` is the plan as `loadPlanDocs` or `overlay` returned it; the context holds it without the archived projects (OWN-D148, `planOf`). */
export function buildContext(stored: PlanDocs, input: ReadInput): PlanContext {
  const { docs, archivedTargets } = planOf(stored);
  const redacts = input.audience === 'presentation' || input.access.role === 'viewer';
  const sees = (id: string): boolean => !redacts && (input.access.restrictedProjectIds === 'all' || input.access.restrictedProjectIds.has(id));
  const hidden = new Set(docs.projects.filter((p) => isLive(p) && p.visibility === 'restricted' && !sees(p._id)).map((p) => p._id));
  const hiddenLabel = redacts ? OTHER_WORK_LABEL : RESTRICTED_LABEL;
  const raw = toSnapshot(docs);
  const snapshot = redactSnapshot(raw, hidden, hiddenLabel);
  const schedules = computeSchedules(snapshot, input.today);
  const shown = shownDates(snapshot, input.today);
  return {
    input, docs, snapshot, schedules, today: input.today, hidden, hiddenLabel, archivedTargets, redacts,
    order: planOrder(snapshot, input.today),
    flatOrder: startDateOrder(snapshot.projects),
    projects: byId(docs.projects), milestones: byId(docs.milestones), tasks: byId(docs.tasks), assignments: byId(docs.assignments),
    dependencies: byId(docs.dependencies), waits: byId(docs.waits), people: byId(docs.people), goals: byId(docs.goals), groups: byId(docs.groups), events: byId(docs.events),
    settings: snapshot.settings,
    shown: (m) => shown({ id: m._id, projectId: str(m.projectId), kind: str(m.kind), date: (m.date as string | null | undefined) ?? null }),
  };
}

// ---- the window and the shared meta (API-094) ----------------------------------------------------------------------------

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

export function windowOf(ctx: PlanContext, from?: string, to?: string): Window {
  const errors: { source: 'query'; path: string; code: string; message: string }[] = [];
  for (const [name, value] of [['from', from], ['to', to]] as const) {
    if (value !== undefined && !YM.test(value)) errors.push({ source: 'query', path: name, code: 'invalid_format', message: `${name} must be a month, YYYY-MM.` });
  }
  if (errors.length === 0 && (from === undefined) !== (to === undefined)) {
    // one end given: the other is the default window's matching end
    const base = computeWindow(ctx.today, ctx.settings);
    from ??= ym(base.from);
    to ??= ym(base.to);
  }
  if (errors.length === 0 && from !== undefined && to !== undefined) {
    const index = (value: string): number => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
    if (index(to) < index(from)) errors.push({ source: 'query', path: 'to', code: 'invalid_range', message: 'to must not be before from.' });
    else if (index(to) - index(from) + 1 > 36) errors.push({ source: 'query', path: 'to', code: 'range_too_long', message: 'The range is at most 36 months.' });
  }
  if (errors.length > 0) throw validationError(errors);
  return computeWindow(ctx.today, ctx.settings, from !== undefined && to !== undefined ? { fromMonth: from, toMonth: to } : undefined);
}

export function monthInfo(ctx: PlanContext, window: Window): Record<string, unknown>[] {
  const start = ctx.settings.fiscalYearStartMonth;
  return window.months.map((month) => {
    const a = month.month;
    const quarter = Math.floor(mod(a - start + 12, 12) / 3) + 1;
    const fiscalYear = start === 1 ? month.year : a >= start ? month.year + 1 : month.year;
    return { ym: ym(month.start), index: month.index, label: month.label, start: month.start, end: month.end, weekdays: weekdaysInMonth(month.index), fiscalYear, fiscalQuarter: quarter, fiscalLabel: `Q${quarter} FY${fiscalYear}` };
  });
}

export function baseMeta(ctx: PlanContext, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    today: ctx.today, asOf: ctx.input.asOf, audience: ctx.redacts ? 'presentation' : 'internal', generatedAt: ctx.input.generatedAt,
    ...(ctx.redacts ? { redacted: ['/data/**/healthNote'] } : {}),
    ...extra, engineVersion: ENGINE_VERSION,
  };
}

export const windowMeta = (ctx: PlanContext, window: Window): Record<string, unknown> => ({ window: { from: window.from, to: window.to, months: monthInfo(ctx, window) } });

// ---- filters (API-095, API-096) -------------------------------------------------------------------------------------------

const fold = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** The text the `q` filter searches for a project (API-095). */
function searchText(ctx: PlanContext, project: PDoc): string {
  const parts: unknown[] = [project.title, project.planTitle, project.key, ...arr(project.tags), project.summary, project.brief];
  for (const a of ctx.docs.assignments.filter((x) => x.projectId === project._id)) parts.push(ctx.people.get(str(a.personId))?.name, a.role);
  for (const m of ctx.docs.milestones.filter((x) => x.projectId === project._id)) parts.push(m.name);
  for (const t of ctx.docs.tasks.filter((x) => x.projectId === project._id)) parts.push(t.name);
  for (const d of ctx.docs.dependencies.filter((x) => x.projectId === project._id)) parts.push(d.title);
  parts.push(project.epic); // OWN-D44: the epic key is searchable
  return fold(parts.filter((part) => typeof part === 'string').join('\n'));
}

export const NONE = 'none';

/**
 * The ids of the in-plan projects the caller may see that match the filters, or null when no filter applies. `lifecycle` narrows
 * the default `proposed,active,paused`; the models are plan views, so a closed lifecycle yields nothing (API-095).
 */
export function resolveFilters(ctx: PlanContext, filters: Filters, options: { memberOwners?: boolean } = {}): string[] | null {
  const any = filters.goal || filters.person || filters.group || filters.lifecycle || filters.q || filters.projectId;
  if (!any) return null;
  const q = filters.q === undefined ? null : fold(filters.q);
  return visibleOrder(ctx).filter((id) => {
    const project = ctx.projects.get(id) as PDoc;
    if (filters.lifecycle && !filters.lifecycle.includes(str(project.lifecycle))) return false;
    if (filters.goal) {
      const goals = arr<string>(project.goalIds);
      if (!(filters.goal.includes(NONE) && goals.length === 0) && !goals.some((goal) => filters.goal?.includes(goal))) return false;
    }
    if (filters.group) {
      const group = project.groupId === null || project.groupId === undefined ? NONE : str(project.groupId);
      if (!filters.group.includes(group)) return false;
    }
    if (filters.person) {
      const own = ctx.docs.assignments.filter((a) => a.projectId === id);
      const matches = (person: unknown): boolean => typeof person === 'string' && (filters.person as string[]).includes(person);
      const holders = own.some((a) => matches(a.personId)) || ctx.docs.milestones.some((m) => m.projectId === id && matches(m.ownerId)) || (options.memberOwners === true && ctx.docs.dependencies.some((d) => d.projectId === id && matches(d.ownerId)));
      const unowned = own.every((a) => a.allocationPercent === null || a.allocationPercent === undefined || isStakeholder(ctx.people.get(str(a.personId)) as never)); // OWN-D122
      if (!(filters.person.includes(NONE) && unowned) && !holders) return false;
    }
    if (filters.projectId && !filters.projectId.includes(id) && !filters.projectId.includes(str(project.key))) return false;
    if (q !== null && !searchText(ctx, project).includes(q)) return false;
    return true;
  });
}

export const viewOfFilter = (ctx: PlanContext, kept: string[] | null): { projectIds: string[] | null; hiddenProjectIds: string[] } => ({ projectIds: kept, hiddenProjectIds: [...ctx.hidden] });

// ---- parameters ------------------------------------------------------------------------------------------------------------

/** A comma list; an empty string is no list. */
export const list = (value: unknown): string[] | undefined => (typeof value === 'string' && value !== '' ? value.split(',').map((part) => part.trim()).filter((part) => part !== '') : undefined);

export function filtersOf(query: Record<string, unknown>, allowed: readonly (keyof Filters)[]): Filters {
  const out: Filters = {};
  for (const key of allowed) {
    const value = query[key];
    if (value === undefined) continue;
    if (key === 'q') out.q = String(value);
    else out[key] = list(value);
  }
  return out;
}

export const filtersMeta = (filters: Filters): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filters)) if (value !== undefined && key !== 'projectId') out[key] = value;
  return Object.keys(out).length > 0 ? { filters: out } : {};
};

/** A rate as it is answered (OWN-D162): six decimals, without the tail of binary arithmetic (0.23309999999999995). The engine calculates with the exact sum. */
export const shownRate = <T extends { ratePerDay: number | null }>(row: T): T => (row.ratePerDay === null ? row : { ...row, ratePerDay: Math.round(row.ratePerDay * 1e6) / 1e6 });

/** The project a reference (id, key or retired key) names, when readable: unknown, soft-deleted or hidden is 404 (API-174). */
export function resolveProject(ctx: PlanContext, ref: string): PDoc {
  const live = ctx.docs.projects.filter(isLive);
  const found = live.find((p) => p._id === ref) ?? live.find((p) => p.key === ref) ?? live.find((p) => arr<{ key?: string }>(p.previousKeys).some((old) => old.key === ref));
  if (!found || ctx.hidden.has(found._id)) throw new DomainError('not_found', { detail: 'No such resource.' });
  return found;
}

/** OWN-D24: the in-plan ids the caller may see, in start-date order (for the listings that show no group headings). */
export const inPlanIds = (ctx: PlanContext): string[] => ctx.flatOrder.filter((id) => !ctx.hidden.has(id)).filter((id) => inPlan(ctx.projects.get(id) as PDoc as never));
