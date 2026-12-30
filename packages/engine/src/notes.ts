// BR-SCHEDNOTES-1..11: what does not hold together in the schedule. Notes carry no severity; the code, params and the order are the
// contract (the text MAY be reworded by the UI). Pure: `today` is an argument (BR-GEN-1a).
import { isoWeekday } from './dates.ts';
import { holidayName } from './holidays.ts';
import type { PlanDate } from './dates.ts';
import { computeSchedules, milestoneTaskEnds, shownDates } from './finish.ts';
import { computeLoad, loadWindow, monthsText } from './load.ts';
import type { LoadResult } from './load.ts';
import { startDateOrder } from './projects.ts';
import { lastWaitEnd, waitSpan } from './waits.ts';
import { fmtNum, loadText } from './rounding.ts';
import { compareText, isLive, planName, viewKeeper } from './calc-types.ts';
import type { CalcProject, Id, PlanCalcSnapshot, PlanMilestone, ProjectSchedule, ViewLike } from './calc-types.ts';

export interface ScheduleNote {
  code: string;
  projectId: Id | null;
  personId: Id | null;
  milestoneId: Id | null;
  text: string;
  params: Record<string, string | number>;
}

const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const byNumber = (a: PlanMilestone, b: PlanMilestone): number => (a.number ?? 0) - (b.number ?? 0) || compareText(a.id, b.id);

interface BlockingWindow { name: string; start: PlanDate; finish: PlanDate }

/** BR-SCHEDNOTES-3: the windows that block milestones of one project, de-duplicated by name|start|finish and sorted by (name, start, finish). */
function blockingWindows(snapshot: PlanCalcSnapshot, projectId: Id): BlockingWindow[] {
  const seen = new Set<string>();
  const out: BlockingWindow[] = [];
  const add = (w: BlockingWindow): void => {
    const key = `${w.name}|${w.start}|${w.finish}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(w);
  };
  for (const e of snapshot.events) {
    if (e.blocksMilestones === true && (e.scope === 'all' || e.projectIds.includes(projectId))) add({ name: e.name, start: e.start, finish: e.finish });
  }
  const calendar = new Map(snapshot.events.map((e) => [e.id, e]));
  for (const d of snapshot.dependencies) {
    if (d.projectId !== projectId || d.type !== 'event') continue; // the dependency's status does not matter (resolved included, as legacy)
    const linked = d.eventId === null ? undefined : calendar.get(d.eventId);
    if (linked !== undefined && linked.blocksMilestones === false) continue;
    const window = d.window ?? (linked ? { start: linked.start, finish: linked.finish } : null);
    if (window !== null) add({ name: d.title, start: window.start, finish: window.finish });
  }
  return out.sort((a, b) => compareText(a.name, b.name) || compareText(a.start, b.start) || compareText(a.finish, b.finish));
}

/** BR-SCHEDNOTES-1..11. `known`: the load of every month that has load (`loadWindow` or longer), when the caller has it already. */
export function scheduleNotes(snapshot: PlanCalcSnapshot, today: PlanDate, view?: ViewLike, known?: LoadResult): ScheduleNote[] {
  const schedules = computeSchedules(snapshot, today);
  const live = snapshot.projects.filter(isLive);
  const projectById = new Map(live.map((p) => [p.id, p]));
  const order = startDateOrder(live);
  const keeper = viewKeeper(view);
  const shown = shownDates(snapshot, today);
  const milestonesOf = (id: Id): PlanMilestone[] => snapshot.milestones.filter((m) => m.projectId === id);
  const candidates = (id: Id): PlanMilestone[] => milestonesOf(id).filter((m) => m.kind === 'milestone' && m.status === 'upcoming' && shown(m).date !== null).sort(byNumber);
  const atOf = (project: CalcProject, m: PlanMilestone): string => `${planName(project)} milestone ${m.number} (${m.name})`;

  // (1) milestone notes: project order, then milestone number; weekend or holiday, past, outside-dates, event windows
  const milestoneNotes: ScheduleNote[] = [];
  for (const projectId of order) {
    const project = projectById.get(projectId) as CalcProject;
    const schedule = schedules[projectId] as ProjectSchedule | undefined;
    const windows = blockingWindows(snapshot, projectId);
    const taskEnds = milestoneTaskEnds(snapshot, today, projectId);
    for (const m of candidates(projectId)) {
      const { date: read, calculated } = shown(m);
      const date = read as PlanDate; // `candidates` keeps the ones with a date
      const at = atOf(project, m);
      const base = { projectId, personId: null, milestoneId: m.id };
      if (calculated) {
        // OWN-D80: a calculated date is read for "has passed" and "inside a window" only. It follows the tasks, so a weekend, a holiday or a day
        // outside the project is not a choice someone made for it, and `milestone.before_task_end` is about a date someone entered.
        // It is a forecast (OWN-D95), so it has passed only when its tasks are all done on an entered finish day, or when it has no task and the milestone before it is in the past.
        const marked = { date, dateSource: 'calculated' };
        if (date < today) milestoneNotes.push({ ...base, code: 'milestone.past_not_done', text: `${at}: calculated for ${date}, which has passed, and not marked done`, params: marked });
        for (const w of windows) {
          if (w.start <= date && date <= w.finish) milestoneNotes.push({ ...base, code: 'milestone.in_event_window', text: `${at}: ${date} (calculated) falls inside ${w.name} (${w.start} to ${w.finish})`, params: { ...marked, eventName: w.name, start: w.start, finish: w.finish } });
        }
        continue;
      }
      const weekday = isoWeekday(date);
      if (weekday > 5) milestoneNotes.push({ ...base, code: 'milestone.on_weekend', text: `${at}: ${date} is a ${weekday === 6 ? 'Saturday' : 'Sunday'}`, params: { date, weekday: weekday === 6 ? 'Saturday' : 'Sunday' } });
      const holiday = holidayName(date); // OWN-D99: a holiday is a weekend day in every way, so it is the same note; the text and `holiday` say which it is
      if (holiday !== null) milestoneNotes.push({ ...base, code: 'milestone.on_weekend', text: `${at}: ${date} is a holiday (${holiday})`, params: { date, weekday: WEEKDAY_NAMES[weekday - 1] as string, holiday } });
      if (date < today) milestoneNotes.push({ ...base, code: 'milestone.past_not_done', text: `${at}: dated ${date}, which has passed, and not marked done`, params: { date } });
      // OWN-D51: a past date is covered by `milestone.past_not_done`; the outside note is for upcoming dates only
      if (schedule !== undefined && date >= today && (date < schedule.start || (schedule.state === 'scheduled' && project.type === 'event' && schedule.finish !== null && date > schedule.finish))) {
        // BR-SCHEDNOTES-7
        milestoneNotes.push({ ...base, code: 'milestone.outside_project_dates', text: `${at}: ${date} is outside the project's dates (${schedule.start} to ${schedule.finish ?? 'beyond the horizon'})`, params: { date, projectStart: schedule.start, projectFinish: schedule.finish ?? '' } });
      }
      // UC-03 (OWN-D63): the milestone is dated earlier than its tasks can finish at the project's rate (OWN-D62 `taskEnd`)
      const taskEnd = taskEnds[m.id] ?? null;
      if (taskEnd !== null && date >= today && date < taskEnd) milestoneNotes.push({ ...base, code: 'milestone.before_task_end', text: `${at}: dated ${date}, but its tasks finish on ${taskEnd} at the project's rate`, params: { date, taskEnd } });
      for (const w of windows) {
        if (w.start <= date && date <= w.finish) milestoneNotes.push({ ...base, code: 'milestone.in_event_window', text: `${at}: ${date} falls inside ${w.name} (${w.start} to ${w.finish})`, params: { date, eventName: w.name, start: w.start, finish: w.finish } });
      }
    }
  }

  // (1b) OWN-D67: a milestone marked done while tasks that lead to it are not done (the standing form of the write warning of UC-20)
  for (const projectId of order) {
    const project = projectById.get(projectId) as CalcProject;
    if (project.lifecycle === 'complete' || project.lifecycle === 'cancelled' || project.lifecycle === 'deferred') continue;
    for (const m of milestonesOf(projectId).filter((x) => x.kind === 'milestone' && x.status === 'done').sort(byNumber)) {
      const open = snapshot.tasks.filter((t) => t.projectId === projectId && t.milestoneId === m.id && t.status !== 'done').length;
      if (open > 0) milestoneNotes.push({ projectId, personId: null, milestoneId: m.id, code: 'milestone.done_tasks_open', text: `${atOf(project, m)}: marked done, and ${open} ${open === 1 ? 'task that leads to it is' : 'tasks that lead to it are'} not done`, params: { openTasks: open } });
    }
  }

  // (2) project schedule notes, by project order (BR-SCHEDNOTES-9, -10)
  const projectNotes: ScheduleNote[] = [];
  for (const projectId of order) {
    const project = projectById.get(projectId) as CalcProject;
    const schedule = schedules[projectId] as ProjectSchedule | undefined;
    if (schedule === undefined) continue;
    const name = planName(project);
    const base = { projectId, personId: null, milestoneId: null };
    if (project.type === 'work') {
      const texts: Record<string, string> = {
        start: `${name}: no schedule, no start date`,
        size: `${name}: no schedule, no size (no task carries days and no size is entered)`,
        allocation: `${name}: no schedule, no one has an allocation on its working days`,
      };
      for (const item of schedule.missing) projectNotes.push({ ...base, code: `finish.no_${item}`, text: texts[item] as string, params: { missing: schedule.missing.join(', ') } });
      // BR-FINISH-6, first case: nothing left, size above 0, not closed
      // UC-05 (OWN-D63): not while a milestone is still upcoming (it holds the End date; the project is not finished)
      const openMilestone = milestonesOf(projectId).some((m) => m.kind === 'milestone' && m.status !== 'done');
      if (!openMilestone && schedule.state === 'scheduled' && schedule.remainingDays !== null && schedule.remainingDays <= 1e-9 && schedule.sizeDays !== null && schedule.sizeDays > 0) {
        projectNotes.push({ ...base, code: 'finish.work_done_not_closed', text: `${name}: all ${fmtNum(schedule.sizeDays)} days of work are done but the project is not closed`, params: { sizeDays: fmtNum(schedule.sizeDays), effortFinish: schedule.effortFinish ?? '' } });
      }
      // OWN-D31: a wait holds the End date (driver 'wait'): the wait whose end date is the last, and when the work would end without it
      if (schedule.state === 'scheduled' && schedule.driver === 'wait' && schedule.finish !== null) {
        const projectWaits = (snapshot.waits ?? []).filter((w) => w.projectId === projectId);
        const last = lastWaitEnd(projectWaits);
        const held = last === null ? undefined : projectWaits.find((w) => (w.id ?? null) === last.id && waitSpan(w.startDate, w.days)?.endDate === last.endDate);
        const waitName = held?.name ?? '';
        const effort = schedule.effortFinish ?? schedule.start;
        const workEnd = schedule.lastMilestoneDate !== null && schedule.lastMilestoneDate > effort ? schedule.lastMilestoneDate : effort;
        projectNotes.push({ ...base, code: 'finish.held_by_wait', text: `${name}: the End date ${schedule.finish} is held by the wait "${waitName}"; the work would end on ${workEnd}.`, params: { finish: schedule.finish, waitName, workEnd } });
      }
      // UC-04 (OWN-D63): at this rate the work does not finish within the walk's horizon
      if (schedule.state === 'beyond-horizon') {
        projectNotes.push({ ...base, code: 'finish.beyond_horizon', text: `${name}: at the current rate the work does not finish within five years; add people or cut the scope`, params: { remainingDays: fmtNum(schedule.remainingDays ?? 0) } });
      }
      // UC-02 (OWN-D63): the start date has passed and no work is recorded, so the plan counts from today
      const tasks = snapshot.tasks.filter((t) => t.projectId === projectId);
      const begun = tasks.some((t) => t.status !== 'not-started') || (schedule.doneDays ?? 0) > 1e-9;
      if (project.lifecycle !== 'paused' && project.startDate !== null && project.startDate < today && !begun && (schedule.remainingDays === null || schedule.remainingDays > 1e-9)) {
        projectNotes.push({ ...base, code: 'project.start_passed_not_started', text: `${name}: the start date ${project.startDate} has passed and no work is recorded; the plan now counts from today`, params: { start: project.startDate } });
      }
      // UC-17 (OWN-D64): a paused project loads no one, and its End date is the one it would have if it were resumed today
      if (project.lifecycle === 'paused') {
        const finish = schedule.state === 'scheduled' ? schedule.finish : null;
        // the End date of finished work is counted from the recorded finish days or from the start, not from today (OWN-D87)
        const finished = schedule.remainingDays !== null && schedule.remainingDays <= 1e-9 && (schedule.sizeDays ?? 0) > 0;
        projectNotes.push({ ...base, code: 'project.paused', text: finish !== null ? (finished ? `${name}: paused; its work is done and its End date is ${finish}` : `${name}: paused; the End date ${finish} assumes it resumes today`) : `${name}: paused; it loads no one until it is resumed`, params: { finish: finish ?? '' } });
      }
      // UC-06 (OWN-D63): the End date falls inside a window that blocks milestones (a freeze, a shutdown). Work is not paused by it (OWN-D64).
      if (schedule.state === 'scheduled' && schedule.finish !== null) {
        for (const w of blockingWindows(snapshot, projectId)) {
          if (w.start <= schedule.finish && schedule.finish <= w.finish) projectNotes.push({ ...base, code: 'finish.in_event_window', text: `${name}: the End date ${schedule.finish} falls inside ${w.name} (${w.start} to ${w.finish})`, params: { finish: schedule.finish, eventName: w.name, start: w.start, windowFinish: w.finish } });
        }
      }
    }
  }

  // (3) milestone.person_clash (BR-SCHEDNOTES-6) was removed by OWN-D37: a milestone has no owner, so two milestones cannot share one.

  // (4) person.over_allocated (BR-SCHEDNOTES-11; OWN-D74: over 110 %; OWN-D73: never a project manager, whose `over` is false): every month that has load (owner 2026-12-30, was the default window), the same schedules, hidden allocation counted
  const load = known ?? computeLoad(snapshot, today, { schedules, window: loadWindow(snapshot, today, schedules) });
  const overNotes: ScheduleNote[] = [];
  for (const row of load.rows) {
    const overMonths = load.months.filter((_, i) => row.over[i]);
    if (overMonths.length === 0) continue;
    const peak = Math.max(...load.months.map((_, i) => (row.over[i] ? (row.allocated[i] as number) : 0)));
    const months = monthsText(overMonths);
    overNotes.push({ code: 'person.over_allocated', projectId: null, personId: row.personId, milestoneId: null, text: `${row.name} is allocated over 110% in ${months} (peak ${loadText(peak, true)})`, params: { months, peak: loadText(peak, true) } });
  }

  // BR-GEN-11: drop notes whose project is not kept
  const keep = (n: ScheduleNote): boolean => n.projectId === null || keeper.kept(n.projectId);
  return [...milestoneNotes.filter(keep), ...projectNotes.filter(keep), ...overNotes];
}
