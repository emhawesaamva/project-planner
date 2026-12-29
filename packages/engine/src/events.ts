// BR-EVENTS-1..5: the dated items of the plan, used by Quarters, Projects and project pages. Legacy: parser `extractEvents`; app
// `eventsOnDay`, `eventsInMonth`, `evInRange`. Emission order is part of the contract (BR-EVENTS-4).
import { monthIndex } from './dates.ts';
import type { PlanDate } from './dates.ts';
import { computeSchedules, shownDates } from './finish.ts';
import { startDateOrder } from './projects.ts';
import { deadlineTypeLabel } from './labels.ts';
import { byOrderThenId, compareText, isLive } from './calc-types.ts';
import type { CalcDependency, CalcMilestone, CalcProject, CalcSnapshot, Id } from './calc-types.ts';
import type { Window } from './window.ts';

export interface PlanEvent {
  type: 'deadline' | 'milestone' | 'window' | 'ask' | 'start' | 'end';
  level: 'day' | 'month';
  date: PlanDate | null;
  end: PlanDate | null;
  fromMonth: string | null;
  toMonth: string | null;
  projectId: Id | null;
  projectIds?: Id[];
  refType: 'projects' | 'milestones' | 'dependencies' | 'events';
  refId: Id;
  label: string;
  detail: string | null;
  source: string;
  /** OWN-D80: true when `date` is worked out from the tasks (a milestone with no entered date); absent otherwise. */
  calculated?: true;
}

/** BR-GEN-11: an output restriction; `projectIds` is a display filter, `hiddenProjectIds` the restricted projects the caller may not see. */
export interface ViewScope { projectIds?: readonly Id[] | null; hiddenProjectIds?: readonly Id[] }

const month = (day: PlanDate): string => day.slice(0, 7);
/** The name used in every generated text (BR-GEN-6): `planTitle ?? title`. */
const planName = (project: Pick<CalcProject, 'title' | 'planTitle'>): string => project.planTitle ?? project.title;
const byNumber = (a: CalcMilestone, b: CalcMilestone): number => (a.number ?? 0) - (b.number ?? 0) || compareText(a.id, b.id);

/** BR-EVENTS-1, -2, -2a, -5. */
export function extractEvents(snapshot: CalcSnapshot, today: PlanDate, window: Window, view?: ViewScope): PlanEvent[] {
  const schedules = computeSchedules(snapshot, today);
  const shown = shownDates(snapshot, today);
  const projects = new Map(snapshot.projects.filter(isLive).map((project) => [project.id, project]));
  const firstMonth = (window.months[0] as { index: number }).index;
  const lastMonth = (window.months[window.months.length - 1] as { index: number }).index;
  const inWindow = (day: PlanDate): boolean => monthIndex(day) >= firstMonth && monthIndex(day) <= lastMonth;
  const calendar = new Map(snapshot.events.map((event) => [event.id, event]));
  const out: PlanEvent[] = [];
  const seenWindows = new Set<string>();
  const pushWindow = (item: PlanEvent): void => {
    const key = `${item.label}|${item.date}|${item.end}`; // case-sensitive; the first emitted occurrence wins
    if (seenWindows.has(key)) return;
    seenWindows.add(key);
    out.push(item);
  };

  for (const id of startDateOrder(snapshot.projects.filter(isLive))) {
    const project = projects.get(id) as CalcProject;
    const schedule = schedules[id];
    const name = planName(project);
    const own = snapshot.milestones.filter((m) => m.projectId === id);
    // 1. deadlines, by (date, id), met ones included
    for (const m of own.filter((x) => x.kind === 'deadline' && x.date !== null).sort((a, b) => compareText(a.date as string, b.date as string) || compareText(a.id, b.id))) {
      const date = m.date as PlanDate;
      out.push({ type: 'deadline', level: 'day', date, end: null, fromMonth: month(date), toMonth: month(date), projectId: id, refType: 'milestones', refId: m.id, label: `${name} · deadline: ${m.name}`, detail: null, source: `${name} · Deadline${m.deadlineType ? ` (${deadlineTypeLabel(m.deadlineType)})` : ''}` });
    }
    // 2. milestones by number, done included; one with no entered date at its planned date (OWN-D80), none when it has neither
    for (const m of own.filter((x) => x.kind === 'milestone').sort(byNumber)) {
      const { date, calculated } = shown(m);
      if (date === null) continue;
      out.push({ type: 'milestone', level: 'day', date, end: null, fromMonth: month(date), toMonth: month(date), projectId: id, refType: 'milestones', refId: m.id, label: `${name} · milestone ${m.number}: ${m.name}`, detail: m.doneWhen ?? null, source: `${name} · milestone ${m.number} (${calculated ? 'calculated' : (m.dateNote ?? date)})`, ...(calculated ? { calculated } : {}) });
    }
    // 3. dependencies: a window (nothing else for that dependency) or an ask for every status except resolved
    for (const d of snapshot.dependencies.filter((x: CalcDependency) => x.projectId === id).sort(byOrderThenId)) {
      const linked = d.eventId === null ? undefined : calendar.get(d.eventId);
      const effective = d.type === 'event' ? (d.window ?? (linked ? { start: linked.start, finish: linked.finish } : null)) : null;
      if (effective !== null) {
        pushWindow({ type: 'window', level: 'day', date: effective.start, end: effective.finish, fromMonth: month(effective.start), toMonth: month(effective.finish), projectId: null, projectIds: [d.projectId], refType: 'dependencies', refId: d.id ?? '', label: d.title, detail: null, source: `${name} · Depends on` });
      } else if (d.needBy !== null && d.status !== 'resolved') {
        out.push({ type: 'ask', level: 'day', date: d.needBy, end: null, fromMonth: month(d.needBy), toMonth: month(d.needBy), projectId: id, refType: 'dependencies', refId: d.id ?? '', label: `${name} · ${d.title}`, detail: null, source: `${name} · Depends on${d.whenNote ? ` (${d.whenNote})` : ''}` });
      }
    }
    // 4. start and end markers (month level)
    if (schedule && project.startDate !== null && inWindow(schedule.start)) {
      out.push({ type: 'start', level: 'month', date: null, end: null, fromMonth: month(schedule.start), toMonth: month(schedule.start), projectId: id, refType: 'projects', refId: id, label: `${name} · starts`, detail: null, source: 'Project dates' });
    }
    if (schedule && schedule.state === 'scheduled' && schedule.finish !== null && inWindow(schedule.finish)) {
      out.push({ type: 'end', level: 'month', date: null, end: null, fromMonth: month(schedule.finish), toMonth: month(schedule.finish), projectId: id, refType: 'projects', refId: id, label: `${name} · ends`, detail: null, source: project.type === 'event' ? 'Project dates' : 'Calculated finish' });
    }
  }
  // the calendar windows, after all projects, sorted by (start, finish, name, id)
  for (const e of [...snapshot.events].sort((a, b) => compareText(a.start, b.start) || compareText(a.finish, b.finish) || compareText(a.name, b.name) || compareText(a.id, b.id))) {
    pushWindow({ type: 'window', level: 'day', date: e.start, end: e.finish, fromMonth: month(e.start), toMonth: month(e.finish), projectId: null, projectIds: e.scope === 'all' ? [] : [...e.projectIds], refType: 'events', refId: e.id, label: e.name, detail: null, source: 'Calendar' });
  }
  return view === undefined ? out : applyView(out, view);
}

/** BR-GEN-11: project items of projects not kept are dropped; a window item is dropped when it names projects and none is kept; hidden ids are removed. */
function applyView(items: PlanEvent[], view: ViewScope): PlanEvent[] {
  const hidden = new Set(view.hiddenProjectIds ?? []);
  const only = view.projectIds === undefined || view.projectIds === null ? null : new Set(view.projectIds);
  const kept = (id: Id): boolean => !hidden.has(id) && (only === null || only.has(id));
  const out: PlanEvent[] = [];
  for (const item of items) {
    if (item.projectId !== null) {
      if (kept(item.projectId)) out.push(item);
      continue;
    }
    const named = item.projectIds ?? [];
    if (named.length > 0 && !named.some(kept)) continue;
    out.push(named.length > 0 ? { ...item, projectIds: named.filter((id) => !hidden.has(id)) } : item);
  }
  return out;
}

// ---- BR-EVENTS-3: membership helpers ---------------------------------------------------------------------------

/** A `day`-level item is on `day` iff `date <= day <= end` (or `date == day` without an end); a month-level item never is. */
export function eventsOnDay(events: readonly PlanEvent[], day: PlanDate): PlanEvent[] {
  return events.filter((e) => e.level === 'day' && e.date !== null && (e.end !== null ? e.date <= day && day <= e.end : e.date === day));
}

const monthNumber = (value: number | string): number => (typeof value === 'number' ? value : Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1);

/** Overlap of the item's months with `fromMonth..toMonth` (month indexes or `'YYYY-MM'`), inclusive. */
export function evInRange(event: PlanEvent, fromMonth: number | string, toMonth: number | string): boolean {
  let a: number;
  let b: number;
  if (event.level === 'day' && event.date !== null) {
    a = monthIndex(event.date);
    b = event.end !== null ? monthIndex(event.end) : a;
  } else if (event.fromMonth !== null && event.toMonth !== null) {
    a = monthNumber(event.fromMonth);
    b = monthNumber(event.toMonth);
  } else return false;
  return a <= monthNumber(toMonth) && b >= monthNumber(fromMonth);
}

export const eventsInMonth = (events: readonly PlanEvent[], monthIdx: number): PlanEvent[] => events.filter((e) => evInRange(e, monthIdx, monthIdx));
