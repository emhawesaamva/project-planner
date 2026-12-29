// BR-DEPTRACK-1..7: the dependency tracker. Legacy: parser `dependencyTracker`. Rows, notes and `close` texts are computed on the full
// snapshot; the view then drops rows before grouping (BR-DEPTRACK-7). Pure: `today` is an argument (BR-GEN-1a).
import { addDays } from './dates.ts';
import type { PlanDate } from './dates.ts';
import { computeSchedules, milestoneTaskEnds, shownDates } from './finish.ts';
import { startDateOrder } from './projects.ts';
import { byOrderThenId, isLive, planName, viewKeeper } from './calc-types.ts';
import type { CalcProject, Id, PlanCalcSnapshot, PlanDependency, PlanMilestone, ViewLike } from './calc-types.ts';

export interface TrackerRow {
  dependencyId: Id;
  projectId: Id;
  milestoneId: Id | null;
  need: PlanDate | null;
  needFrom: 'window' | 'page' | 'milestone' | '';
  /** OWN-D80: `need` is the planned date of a milestone with no entered date. */
  needCalculated: boolean;
  owner: string;
  ownerFrom: '' | 'owner of that milestone' | 'team on that project';
  notes: string[];
  close: string;
  landsLate: boolean;
}
export interface TrackerGroup {
  key: string;
  name: string;
  type: string;
  state: 'overdue' | 'soon' | 'later' | 'nodate' | 'done';
  need: PlanDate | null;
  /** OWN-D80: `need` is a calculated date (that of the row named by `firstDependencyId`). */
  needCalculated: boolean;
  firstDependencyId: Id | null;
  owners: string[];
  ownerFrom: string;
  rows: TrackerRow[];
}
export interface TrackerResult {
  today: PlanDate;
  soonUntil: PlanDate;
  groups: TrackerGroup[];
  counts: { rows: number; open: number; overdue: number; soon: number; later: number; nodate: number; done: number; noOwner: number };
}

export const RESTRICTED_LABEL = 'Restricted project';

/** `what` and `delivers` (OWN-D150 (b)): the project or milestone a project dependency waits on, in words, and the day it is delivered; null when none is known. */
interface BuiltRow { row: TrackerRow; dependency: PlanDependency; project: CalcProject; targetHidden: boolean; title: string; what: string | null; delivers: PlanDate | null }

/** The rows of BR-DEPTRACK-1, each with what it waits on, before the view drops any. */
function buildRows(snapshot: PlanCalcSnapshot, today: PlanDate, view?: ViewLike): { built: BuiltRow[]; keeper: ReturnType<typeof viewKeeper> } {
  const schedules = computeSchedules(snapshot, today);
  const keeper = viewKeeper(view);
  const live = snapshot.projects.filter(isLive);
  const projectById = new Map(snapshot.projects.map((p) => [p.id, p]));
  const milestoneById = new Map<Id, PlanMilestone>(snapshot.milestones.map((m) => [m.id, m]));
  const peopleById = new Map(snapshot.people.map((p) => [p.id, p]));
  const calendar = new Map(snapshot.events.map((e) => [e.id, e]));
  const ownerNameOf = (ownerId: Id | null | undefined): string => (ownerId === null || ownerId === undefined ? '' : (peopleById.get(ownerId)?.name ?? ''));
  const inPlanIds = new Set(startDateOrder(live));
  const assignmentsOf = (projectId: Id): string[] => {
    // distinct names of the people having any assignment on the project, in assignment order (legacy `up.who`: one string)
    const names: string[] = [];
    for (const a of snapshot.assignments.filter((x) => x.projectId === projectId).sort(byOrderThenId)) {
      const name = a.personId === null ? undefined : peopleById.get(a.personId)?.name;
      if (name !== undefined && !names.includes(name)) names.push(name);
    }
    return names;
  };

  const shown = shownDates(snapshot, today);
  const taskEndCache = new Map<Id, Record<Id, PlanDate | null>>();
  const taskEndsOf = (id: Id): Record<Id, PlanDate | null> => {
    let ends = taskEndCache.get(id);
    if (ends === undefined) { ends = milestoneTaskEnds(snapshot, today, id); taskEndCache.set(id, ends); }
    return ends;
  };

  const built: BuiltRow[] = [];
  for (const projectId of startDateOrder(live)) {
    const project = projectById.get(projectId) as CalcProject;
    const pName = planName(project);
    const dependencies = snapshot.dependencies.filter((d) => d.projectId === projectId && (d.status === 'open' || d.status === 'conflict')).sort(byOrderThenId);
    for (const d of dependencies) {
      const m = d.milestoneId === null || d.milestoneId === undefined ? null : (milestoneById.get(d.milestoneId) ?? null);
      const { date: mDate, calculated: mCalculated } = m === null ? { date: null, calculated: false } : shown(m); // OWN-D80
      const mText = `${mDate}${mCalculated ? ', calculated' : ''}`;
      const row: TrackerRow = { dependencyId: d.id ?? '', projectId, milestoneId: d.milestoneId ?? null, need: null, needFrom: '', needCalculated: false, owner: ownerNameOf(d.ownerId) !== '' ? ownerNameOf(d.ownerId) : (d.ownerText ?? ''), ownerFrom: '', notes: [], close: '', landsLate: false };
      // 2. needed by
      const linked = d.eventId === null ? undefined : calendar.get(d.eventId);
      const effective = d.type === 'event' ? (d.window ?? (linked ? { start: linked.start, finish: linked.finish } : null)) : null;
      if (effective !== null) {
        row.need = effective.start;
        row.needFrom = 'window';
      } else if (d.needBy !== null) {
        row.need = d.needBy;
        row.needFrom = 'page';
        if (mDate !== null && d.needBy > mDate) row.notes.push(`${pName}: needed-by date is after milestone ${m?.number} (${mText})`);
        // OWN-D67: the entered date asks for it earlier than the milestone it is tied to
        else if (mDate !== null && d.needBy < mDate) row.notes.push(`${pName}: needed by ${d.needBy}, before milestone ${m?.number} (${mText})`);
      } else if (mDate !== null) {
        row.need = mDate;
        row.needFrom = 'milestone';
        row.needCalculated = mCalculated;
      }
      // 3. project dependencies
      let targetHidden = false;
      let waitsOn: string | null = null;
      let delivers: PlanDate | null = null;
      if (d.type === 'project') {
        const up = d.target === null ? undefined : projectById.get(d.target.projectId);
        if (d.target === null || up === undefined || !isLive(up)) {
          row.notes.push('Names a project the plan does not have');
        } else if (!inPlanIds.has(up.id)) {
          if (up.lifecycle === 'complete') row.close = `${planName(up)} is complete`;
          // UC-19 (OWN-D63): say what happened to the project the row waits on
          else if (up.lifecycle === 'cancelled' || up.lifecycle === 'deferred') row.notes.push(`${planName(up)} is ${up.lifecycle}`);
          else row.notes.push('Names a project the plan does not have');
        } else if (keeper.hidden.has(up.id)) {
          // BR-DEPTRACK-7: no close, no date note, no owner fallback from a hidden target; the row stays
          targetHidden = true;
        } else {
          const um = d.target.milestoneId === null ? null : (milestoneById.get(d.target.milestoneId) ?? null);
          const what = um ? `${planName(up)} milestone ${um.number}` : planName(up);
          const upSchedule = schedules[up.id];
          const umDate = um ? shown(um) : null; // OWN-D80: a milestone with no entered date delivers at its planned date
          const mark = umDate?.calculated ? ' (calculated)' : '';
          const dated = umDate ? umDate.date : upSchedule !== undefined && upSchedule.state === 'scheduled' ? upSchedule.finish : null;
          // UC-22 (OWN-D63): a milestone that is not done is delivered no earlier than today and no earlier than its tasks can finish (OWN-D62 `taskEnd`)
          let del = dated;
          if (um !== null && um.status !== 'done' && dated !== null) {
            const taskEnd = taskEndsOf(up.id)[um.id] ?? null;
            if (dated < today) del = today;
            if (taskEnd !== null && taskEnd > (del as PlanDate)) del = taskEnd;
          }
          if (row.owner === '') {
            // OWN-D37: a milestone has no owner, so the fallback is the upstream project's team whether or not the row names a milestone
            row.owner = assignmentsOf(up.id).join(', ');
            row.ownerFrom = 'team on that project';
          }
          waitsOn = what;
          delivers = um !== null && um.status === 'done' ? null : del;
          if (um !== null && um.status === 'done') row.close = `${what} is done`;
          else if (del === null) row.notes.push(`${what} has no date`);
          else if (row.need !== null && del > row.need) {
            row.notes.push(del === dated ? `Lands late for ${pName}: ${what} is due ${del}${mark}` : `Lands late for ${pName}: ${what} is ${mark === '' ? 'dated' : 'calculated for'} ${dated} and cannot be done before ${del}`);
            row.landsLate = true;
          } else if (um !== null && dated !== null && dated < today) {
            row.notes.push(`${what} was due ${dated}${mark} and is not done`);
          } else if (row.need === null && project.startDate !== null && del > project.startDate) {
            // no needed-by date to compare with: say when it arrives against the start of the project that waits for it
            row.notes.push(`No needed-by date: ${what} is due ${del}${mark}, after ${pName} starts (${project.startDate})`);
          }
        }
      }
      // 4. a done milestone of the row's own closes it
      if (row.close === '' && m !== null && m.status === 'done') {
        row.close = `${pName} milestone ${m.number} is done`;
        row.landsLate = false;
      }
      // 5.
      if (d.status === 'conflict') row.notes.push('Conflict to resolve');
      built.push({ row, dependency: d, project, targetHidden, title: d.title, what: waitsOn, delivers });
    }
  }
  return { built, keeper };
}

export interface DependencyDelivery {
  dependencyId: Id;
  /** The project that waits, and its name in the plan. */
  projectId: Id;
  projectName: string;
  title: string;
  /** What it waits on, as the tracker words it: "Alpha milestone 2" or "Alpha". */
  waitsOn: string;
  /** The day that is delivered: a milestone's date (never before today, never before its tasks can finish), or the End date of the project. */
  delivers: PlanDate | null;
  /** The day the waiting project needs it by (BR-DEPTRACK-1 step 2); null when it has none. */
  need: PlanDate | null;
}

/**
 * OWN-D150 (b): every open dependency on a project of the plan, or on one of its milestones, with the day that is delivered, by the tracker's own rules and
 * with its visibility (BR-DEPTRACK-7): no row of a project the view does not keep, none whose target is hidden, none that is closed.
 */
export function dependencyDeliveries(snapshot: PlanCalcSnapshot, today: PlanDate, view?: ViewLike): DependencyDelivery[] {
  const { built, keeper } = buildRows(snapshot, today, view);
  return built.flatMap((item): DependencyDelivery[] => (
    item.what === null || item.targetHidden || item.row.close !== '' || !keeper.kept(item.project.id) ? []
      : [{ dependencyId: item.row.dependencyId, projectId: item.project.id, projectName: planName(item.project), title: item.title, waitsOn: item.what, delivers: item.delivers, need: item.row.need }]));
}

/** BR-DEPTRACK-1..7. */
export function dependencyTracker(snapshot: PlanCalcSnapshot, today: PlanDate, view?: ViewLike): TrackerResult {
  const soonUntil = addDays(today, snapshot.settings.dependencySoonDays);
  const { built, keeper } = buildRows(snapshot, today, view);

  // BR-DEPTRACK-7: rows of projects not kept are dropped before grouping
  const kept = built.filter((b) => keeper.kept(b.project.id));

  // BR-DEPTRACK-2: grouping, in order of first appearance
  const groups = new Map<string, { type: string; name: string; items: BuiltRow[] }>();
  for (const item of kept) {
    const d = item.dependency;
    let key: string;
    let name = d.title;
    if (d.type === 'project' && item.targetHidden) {
      // the key and the name carry no trace of a hidden target (neither its ids nor its title)
      key = 'project|restricted';
      name = RESTRICTED_LABEL;
    } else {
      key = `${d.type}|${d.title.toLowerCase()}`;
      if (d.type === 'project') key += d.target === null ? '|unresolved' : `|${d.target.projectId}:${d.target.milestoneId ?? ''}`;
    }
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { type: d.type, name, items: [item] });
  }

  const out: TrackerGroup[] = [];
  for (const [key, group] of groups) {
    const rows = group.items.map((i) => i.row);
    const liveRows = rows.filter((r) => r.close === '');
    const dated = liveRows.filter((r): r is TrackerRow & { need: PlanDate } => r.need !== null).sort((a, b) => (a.need < b.need ? -1 : a.need === b.need ? 0 : 1));
    const first = dated[0] ?? null;
    const need = first?.need ?? null;
    const owners: string[] = [];
    for (const r of rows) if (r.owner !== '' && !owners.includes(r.owner)) owners.push(r.owner);
    const ownerFrom = rows.map((r) => r.ownerFrom).find((f) => f !== '') ?? '';
    const state: TrackerGroup['state'] = liveRows.length === 0 ? 'done' : need === null ? 'nodate' : need < today ? 'overdue' : need <= soonUntil ? 'soon' : 'later';
    out.push({ key, name: group.name, type: group.type, state, need, needCalculated: first?.needCalculated ?? false, firstDependencyId: first?.dependencyId ?? null, owners, ownerFrom, rows });
  }
  // BR-DEPTRACK-4 (OWN-D24): need ascending with null last, then first appearance in start-date order (Array.sort is stable); no rank tie-break
  const indexOf = new Map(out.map((g, i) => [g, i]));
  out.sort((a, b) => {
    if (a.need !== b.need) return a.need === null ? 1 : b.need === null ? -1 : a.need < b.need ? -1 : 1;
    return (indexOf.get(a) as number) - (indexOf.get(b) as number);
  });

  const counts = { rows: out.reduce((n, g) => n + g.rows.length, 0), open: 0, overdue: 0, soon: 0, later: 0, nodate: 0, done: 0, noOwner: 0 };
  for (const g of out) {
    counts[g.state] += 1;
    if (g.state !== 'done') {
      counts.open += 1;
      if (g.owners.length === 0) counts.noOwner += 1;
    }
  }
  return { today, soonUntil, groups: out, counts };
}
