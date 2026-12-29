// BR-FISCAL-1..5: fiscal quarters and the Quarters view (month granularity). Legacy: app `fiscalQuarters`, `projSpan`, `renderQuarters`.
import { monthIndex, monthLabel } from './dates.ts';
import type { PlanDate } from './dates.ts';
import { computeSchedules } from './finish.ts';
import { evInRange, extractEvents } from './events.ts';
import type { PlanEvent, ViewScope } from './events.ts';
import { fmtNum } from './rounding.ts';
import { startDateOrder } from './projects.ts';
import { byOrderThenId, isLive } from './calc-types.ts';
import type { CalcSnapshot, Id, ProjectSchedule } from './calc-types.ts';
import type { Window } from './window.ts';

export interface FiscalQuarter { index: number; startMonth: number; endMonth: number; quarter: 1 | 2 | 3 | 4; fiscalYear: number; label: string; range: string }
export type QuarterStatus = 'Starts and ends' | 'Starts' | 'Ends' | 'Continues past the window' | 'Runs through' | 'No schedule';
export interface QuarterProjectRow { projectId: Id; status: QuarterStatus; team: string; sizeText: string; items: PlanEvent[] }
export interface QuarterViewQuarter { quarter: FiscalQuarter; projectCount: number; projects: QuarterProjectRow[] }
export type QuarterView = QuarterViewQuarter[];
/** P4 (OWN-D75): a plan project with no start date: it is in no quarter, so it carries no status and no dates; `items` are its dated items in the quarters shown. */
export interface QuarterNoStartRow { projectId: Id; missing: ProjectSchedule['missing']; team: string; sizeText: string; items: PlanEvent[] }

const mod = (a: number, n: number): number => ((a % n) + n) % n;
const monthName = (index: number): string => monthLabel(index).slice(0, 3);

/** BR-FISCAL-1: the quarter containing the first window month comes first; quarters run while their start is within the window. */
export function fiscalQuarters(window: Pick<Window, 'months'>, settings: { fiscalYearStartMonth: number }): FiscalQuarter[] {
  const S = settings.fiscalYearStartMonth;
  const first = (window.months[0] as { index: number }).index;
  const last = (window.months[window.months.length - 1] as { index: number }).index;
  const out: FiscalQuarter[] = [];
  for (let start = first - mod((first % 12) + 1 - S + 12, 3), i = 0; start <= last; start += 3, i += 1) {
    const a = (start % 12) + 1; // calendar month of the quarter's first month
    const y = Math.floor(start / 12);
    const quarter = (Math.floor(mod(a - S + 12, 12) / 3) + 1) as 1 | 2 | 3 | 4;
    const fiscalYear = S === 1 ? y : a >= S ? y + 1 : y;
    const end = start + 2;
    out.push({ index: i, startMonth: start, endMonth: end, quarter, fiscalYear, label: `Q${quarter} FY${fiscalYear}`, range: `${monthName(start)}–${monthName(end)} ${Math.floor(end / 12)}` });
  }
  return out;
}

/** The team (assignment order, no repeats) and the size text of a row (BR-FISCAL-5). */
function teamText(snapshot: CalcSnapshot, people: ReadonlyMap<Id, string>, id: Id): string {
  const team: string[] = [];
  for (const a of snapshot.assignments.filter((x) => x.projectId === id).sort(byOrderThenId)) {
    const name = a.personId === null ? undefined : people.get(a.personId);
    if (name !== undefined && !team.includes(name)) team.push(name);
  }
  return team.join(', ');
}
const sizeTextOf = (schedule: ProjectSchedule): string => [schedule.sizeBand ?? '', schedule.sizeDays !== null ? `${fmtNum(schedule.sizeDays)} days` : ''].filter((part) => part !== '').join(' · ');
const isQuarterItem = (item: PlanEvent, id: Id, from: number, to: number): boolean => item.projectId === id && (item.type === 'milestone' || item.type === 'deadline' || item.type === 'ask') && evInRange(item, from, to);
const keptBy = (view: ViewScope | undefined): ((id: Id) => boolean) => {
  const hidden = new Set(view?.hiddenProjectIds ?? []);
  const only = view?.projectIds === undefined || view.projectIds === null ? null : new Set(view.projectIds);
  return (id) => !hidden.has(id) && (only === null || only.has(id));
};
/** P4 (OWN-D75): the `start` and `finish` of such a schedule are stand-ins (today), not dates of the plan. */
const hasNoStart = (schedule: ProjectSchedule): boolean => schedule.missing.includes('start');

/** P4 (OWN-D75): the plan projects with no start date, each once whatever the window, in the order of `quarterView`; the view is applied to the output. */
export function quarterNoStart(snapshot: CalcSnapshot, today: PlanDate, window: Window, view?: ViewScope): QuarterNoStartRow[] {
  const quarters = fiscalQuarters(window, snapshot.settings);
  const from = (quarters[0] as FiscalQuarter).startMonth;
  const to = (quarters[quarters.length - 1] as FiscalQuarter).endMonth;
  const schedules = computeSchedules(snapshot, today);
  const people = new Map(snapshot.people.map((person) => [person.id, person.name]));
  const items = extractEvents(snapshot, today, window);
  const kept = keptBy(view);
  return startDateOrder(snapshot.projects.filter(isLive)).flatMap((id) => {
    const schedule = schedules[id];
    if (!schedule || !hasNoStart(schedule) || !kept(id)) return [];
    return [{ projectId: id, missing: [...schedule.missing], team: teamText(snapshot, people, id), sizeText: sizeTextOf(schedule), items: items.filter((item) => isQuarterItem(item, id, from, to)) }];
  });
}

/** BR-FISCAL-5: per quarter, the active in-plan projects in BR-ORDER (BR-FOLLOWS is not applied). The view is applied to the output. */
export function quarterView(snapshot: CalcSnapshot, today: PlanDate, window: Window, view?: ViewScope): QuarterView {
  const quarters = fiscalQuarters(window, snapshot.settings);
  const schedules = computeSchedules(snapshot, today);
  const projects = new Map(snapshot.projects.filter(isLive).map((project) => [project.id, project]));
  const people = new Map(snapshot.people.map((person) => [person.id, person.name]));
  const items = extractEvents(snapshot, today, window);
  const kept = keptBy(view);
  const order = startDateOrder(snapshot.projects.filter(isLive));
  return quarters.map((quarter) => {
    const rows: QuarterProjectRow[] = [];
    for (const id of order) {
      const schedule = schedules[id];
      const project = projects.get(id);
      if (!schedule || !project) continue;
      if (hasNoStart(schedule)) continue; // P4 (OWN-D75): in no quarter; `quarterNoStart` lists it
      const s = monthIndex(schedule.start);
      const e = schedule.finish === null ? Number.POSITIVE_INFINITY : monthIndex(schedule.finish);
      if (!(s <= quarter.endMonth && e >= quarter.startMonth)) continue; // BR-FISCAL-2
      const starts = s >= quarter.startMonth && s <= quarter.endMonth;
      const ends = e >= quarter.startMonth && e <= quarter.endMonth;
      // OWN-D168: the finish of a project that cannot be scheduled is a stand-in (today, or its last milestone): it does not end there
      const status: QuarterStatus = schedule.state === 'unscheduled' ? 'No schedule' : starts && ends ? 'Starts and ends' : starts ? 'Starts' : ends ? 'Ends' : quarter.index === quarters.length - 1 && schedule.finish === null ? 'Continues past the window' : 'Runs through';
      rows.push({
        projectId: id, status, team: teamText(snapshot, people, id), sizeText: sizeTextOf(schedule),
        items: items.filter((item) => isQuarterItem(item, id, quarter.startMonth, quarter.endMonth)),
      });
    }
    const shown = rows.filter((row) => kept(row.projectId));
    return { quarter, projectCount: shown.length, projects: shown };
  });
}
