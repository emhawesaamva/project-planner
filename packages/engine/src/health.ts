// BR-HEALTH-1..5: the plan-health routine as a machine-checkable report of five checks (Y19; OWN-D37 and OWN-D51 removed five). Check ids, finding codes and labels are
// the registry of Part 4 sections 26.4 and 26.5. Pure: `today` is an argument (BR-GEN-1a).
import type { PlanDate } from './dates.ts';
import { computeSchedules, milestoneTaskEnds, shownDates } from './finish.ts';
import { computeLoad, loadWindow, monthsText } from './load.ts';
import type { LoadResult } from './load.ts';
import { dependencyTracker } from './tracker.ts';
import { startDateOrder } from './projects.ts';
import { computeWindow } from './window.ts';
import { loadText } from './rounding.ts';
import { compareText, isLive, planName, viewKeeper } from './calc-types.ts';
import type { Id, PlanCalcSnapshot, PlanMilestone, PlanProject, ViewLike } from './calc-types.ts';

export type HealthCheckId = 'schedulable' | 'past_dates' | 'done' | 'dependencies' | 'load';
export interface HealthFinding {
  code: string; severity: 'warning' | 'info'; projectId: Id | null; entity: string | null; entityId: Id | null; message: string;
  params: Record<string, string | number | null>;
}
export interface HealthCheck { id: HealthCheckId; label: string; status: 'pass' | 'fail' | 'info'; findings: HealthFinding[] }
export interface HealthReport { today: PlanDate; window: { from: PlanDate; to: PlanDate }; checks: HealthCheck[]; counts: { warning: number; info: number }; ok: boolean }
export interface HealthOptions { fromMonth?: string; toMonth?: string; view?: ViewLike;
  /** The load of every month that has load, when the caller has it already; `fromMonth` and `toMonth` are not read then. */
  load?: LoadResult }

/** §26.4: the exact label of each check. */
export const HEALTH_LABELS: Readonly<Record<HealthCheckId, string>> = {
  schedulable: 'Projects schedulable', past_dates: 'No past dates',
  done: 'Done items recorded', dependencies: 'Dependencies trackable', load: 'Allocation within 110%',
};
// OWN-D37 removed the checks `owners` (1) and `near_dates` (4): a milestone has no owner and no date confirmation. The others keep their numbers.
// OWN-D51 removed `horizon` (9), `stale` (11) and `external_ref` (12): noise to the owner. The ids and numbers stay reserved.
const CHECK_ORDER: HealthCheckId[] = ['schedulable', 'past_dates', 'done', 'dependencies', 'load'];

const kindOrder = (kind: string): number => (kind === 'milestone' ? 0 : kind === 'deadline' ? 1 : 2);
/** BR-GEN-5: milestones by number, then deadlines by (date, id), undated last (OWN-D16: no key dates). */
const milestoneOrder = (a: PlanMilestone, b: PlanMilestone): number =>
  kindOrder(a.kind) - kindOrder(b.kind)
  || (a.kind === 'milestone' ? (a.number ?? 0) - (b.number ?? 0) : (a.date === null ? 1 : 0) - (b.date === null ? 1 : 0) || compareText(a.date ?? '', b.date ?? ''))
  || compareText(a.id, b.id);

/** BR-HEALTH-1..5. */
export function planHealth(snapshot: PlanCalcSnapshot, today: PlanDate, opts: HealthOptions = {}): HealthReport {
  const settings = snapshot.settings;
  const shown = shownDates(snapshot, today);
  const schedules = computeSchedules(snapshot, today);
  const live = snapshot.projects.filter(isLive);
  const projectById = new Map(live.map((p) => [p.id, p]));
  const order = startDateOrder(live); // OWN-D24: a findings list shows no group headings, so start-date order
  const inPlan = order.map((id) => projectById.get(id) as PlanProject);
  // findings are ordered by project: the plan order first, then the other projects by key
  const rest = live.filter((p) => !order.includes(p.id)).sort((a, b) => compareText(a.key, b.key));
  const projectIndex = new Map([...order, ...rest.map((p) => p.id)].map((id, i) => [id, i]));
  const keeper = viewKeeper(opts.view);
  const milestonesOf = (id: Id): PlanMilestone[] => snapshot.milestones.filter((m) => m.projectId === id).sort(milestoneOrder);

  const findings = new Map<HealthCheckId, HealthFinding[]>(CHECK_ORDER.map((id) => [id, []]));
  const add = (check: HealthCheckId, f: Omit<HealthFinding, 'severity'> & { severity?: 'warning' | 'info' }): void => {
    (findings.get(check) as HealthFinding[]).push({ severity: 'warning', ...f });
  };

  // 2. schedulable: one finding per missing item and per unsized task
  for (const project of inPlan) {
    const schedule = schedules[project.id];
    if (project.type === 'work' && schedule !== undefined) {
      for (const item of schedule.missing) add('schedulable', { code: `finish.no_${item}`, projectId: project.id, entity: 'projects', entityId: project.id, message: `${planName(project)} has no schedule: ${item}`, params: { missing: item } });
      // UC-04 (OWN-D63)
      if (schedule.state === 'beyond-horizon') add('schedulable', { code: 'finish.beyond_horizon', projectId: project.id, entity: 'projects', entityId: project.id, message: `${planName(project)} does not finish within five years at its rate`, params: {} });
      // UC-03 (OWN-D63): an upcoming milestone dated before its tasks can finish
      const ends = milestoneTaskEnds(snapshot, today, project.id);
      for (const m of milestonesOf(project.id)) {
        const end = ends[m.id] ?? null;
        if (m.kind === 'milestone' && m.status === 'upcoming' && m.date !== null && end !== null && m.date < end && m.date >= today) {
          add('schedulable', { code: 'milestone.before_task_end', projectId: project.id, entity: 'milestones', entityId: m.id, message: `${planName(project)} milestone ${m.number} is dated ${m.date} but its tasks finish ${end}`, params: { date: m.date, taskEnd: end } });
        }
      }
    }
    for (const t of snapshot.tasks.filter((x) => x.projectId === project.id).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || compareText(a.id, b.id))) {
      // OWN-D51: a task already done needs no days
      if (t.effortDays === null && t.status !== 'done') add('schedulable', { code: 'task.unsized', projectId: project.id, entity: 'tasks', entityId: t.id, message: `${planName(project)}: task ${t.name ?? ''} has no days`, params: { task: t.name ?? '' } });
    }
  }

  // 7 (computed early: check 5 reads the tracker too). The tracker is built from the kept rows only (BR-DEPTRACK-7).
  const tracker = dependencyTracker(snapshot, today, opts.view);
  const anchorOf = (group: (typeof tracker.groups)[number]): (typeof tracker.groups)[number]['rows'][number] =>
    group.rows.find((r) => r.dependencyId === group.firstDependencyId) ?? group.rows.find((r) => r.close === '') ?? (group.rows[0] as (typeof group.rows)[number]);

  // 5. past_dates: upcoming milestones in the past, and overdue tracker groups (a deadline date passing is not a finding, OWN-D4)
  for (const project of inPlan) {
    for (const m of milestonesOf(project.id)) {
      if (m.kind !== 'milestone' || m.status !== 'upcoming') continue;
      const { date, calculated } = shown(m); // OWN-D80: one with no entered date is read at its planned date
      if (date !== null && date < today) {
        add('past_dates', { code: 'milestone.past_not_done', projectId: project.id, entity: 'milestones', entityId: m.id, message: `${planName(project)} milestone ${m.number} was due ${date}${calculated ? ' (calculated)' : ''}`, params: { date, ...(calculated ? { dateSource: 'calculated' } : {}) } });
      }
    }
  }
  for (const group of tracker.groups) {
    if (group.state !== 'overdue') continue;
    const anchor = anchorOf(group);
    add('past_dates', { code: 'dependency.overdue', projectId: anchor.projectId, entity: 'dependencies', entityId: anchor.dependencyId, message: `${group.name} was needed by ${group.need}`, params: { need: group.need, dependency: group.name } });
  }

  // 6. done: recorded, closed and closure
  for (const project of inPlan) {
    const own = milestonesOf(project.id).filter((m) => m.kind === 'milestone');
    // UC-05 (OWN-D63): finished means every milestone done AND no work left (a project with no size has no work to count)
    const left = schedules[project.id]?.remainingDays ?? null;
    if (own.length > 0 && own.every((m) => m.status === 'done') && (left === null || left <= 1e-9)) {
      add('done', { code: 'project.finished_not_closed', projectId: project.id, entity: 'projects', entityId: project.id, message: `${planName(project)} has every milestone done but is not closed`, params: {} });
    }
  }
  // UC-08 (OWN-D63): an event whose dates have passed and that is still open
  for (const project of inPlan) {
    const finish = schedules[project.id]?.finish ?? null;
    if (project.type === 'event' && finish !== null && finish < today) {
      add('done', { code: 'event.past_not_closed', projectId: project.id, entity: 'projects', entityId: project.id, message: `${planName(project)} ended ${finish} but is not closed`, params: { finish } });
    }
  }
  for (const project of [...inPlan, ...rest]) {
    if ((project.lifecycle === 'complete' || project.lifecycle === 'deferred' || project.lifecycle === 'cancelled') && (project.closure === null || project.closure === undefined)) {
      // a missing closure is a finding, not a validation error (canon C14.21)
      add('done', { code: 'project.closure_missing', projectId: project.id, entity: 'projects', entityId: project.id, message: `${planName(project)} is ${project.lifecycle} but has no closure`, params: { lifecycle: project.lifecycle } });
    }
  }

  // 7. dependencies: every open tracker group has a date (anchored on the group's first live row, BR-HEALTH-4); OWN-D51 removed the owner finding
  for (const group of tracker.groups) {
    const anchor = anchorOf(group);
    if (group.state === 'done') {
      add('dependencies', { code: 'dependency.tied_to_finished_work', severity: 'info', projectId: group.rows[0]?.projectId ?? null, entity: 'dependencies', entityId: group.rows[0]?.dependencyId ?? null, message: `${group.name} is tied to finished work: mark it resolved`, params: { dependency: group.name } });
      continue;
    }
    if (group.state === 'nodate') add('dependencies', { code: 'dependency.no_date', projectId: anchor.projectId, entity: 'dependencies', entityId: anchor.dependencyId, message: `${group.name} has no date`, params: { dependency: group.name } });
  }

  // 8 reads the load of the report's window; hidden allocation and work count (BR-HEALTH-4)
  // owner 2026-12-30: with no range asked for, every month that has load (was the default window)
  const load = opts.load ?? computeLoad(snapshot, today, { window: opts.fromMonth !== undefined && opts.toMonth !== undefined ? computeWindow(today, settings, opts) : loadWindow(snapshot, today, schedules), schedules });
  for (const row of load.rows) {
    const over = load.months.filter((_, i) => row.over[i]);
    if (over.length === 0) continue;
    const months = monthsText(over);
    const peak = loadText(Math.max(...load.months.map((_, i) => (row.over[i] ? (row.allocated[i] as number) : 0))), true);
    add('load', { code: 'person.over_allocated', projectId: null, entity: 'people', entityId: row.personId, message: `${row.name} is allocated over 110% in ${months} (peak ${peak})`, params: { months, peak } });
  }
  // OWN-D51: the checks horizon (9), stale (11) and external_ref (12) are removed

  // BR-HEALTH-4: findings of projects not kept are dropped, then status, counts and ok follow from what is kept
  const checks: HealthCheck[] = CHECK_ORDER.map((id) => {
    const kept = (findings.get(id) as HealthFinding[])
      .filter((f) => f.projectId === null || keeper.kept(f.projectId))
      .map((f, i) => ({ f, i })) // stable: project order, then creation order (the entity order within a project)
      .sort((a, b) => ((a.f.projectId === null ? Number.MAX_SAFE_INTEGER : (projectIndex.get(a.f.projectId) ?? Number.MAX_SAFE_INTEGER)) - (b.f.projectId === null ? Number.MAX_SAFE_INTEGER : (projectIndex.get(b.f.projectId) ?? Number.MAX_SAFE_INTEGER))) || a.i - b.i)
      .map((x) => x.f);
    const status = kept.some((f) => f.severity === 'warning') ? 'fail' : kept.length > 0 ? 'info' : 'pass';
    return { id, label: HEALTH_LABELS[id], status, findings: kept };
  });
  const all = checks.flatMap((c) => c.findings);
  return {
    today, window: { from: (load.months[0] as { start: PlanDate }).start, to: (load.months[load.months.length - 1] as { end: PlanDate }).end }, checks,
    counts: { warning: all.filter((f) => f.severity === 'warning').length, info: all.filter((f) => f.severity === 'info').length },
    ok: checks.every((c) => c.status !== 'fail'),
  };
}
