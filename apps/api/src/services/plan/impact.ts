// API-141, API-183, API-188, BR-FINISH-13: what a change set does to the plan, as the engine sees it. `before` and `after` are
// contexts over the unchanged and the changed documents (the overlay of a preview, or the documents before and after an applied
// availability write); every figure comes from the engine, nothing is recalculated here. Items of hidden projects are dropped.
import { computeLoad, finishChanges, dependencyTracker, planHealth, scheduleNotes } from '@pp/engine';
import { dependencyDeliveries, loadWindow, longerWindow, milestonePlannedDates, milestoneTaskEnds, waitSpan, workEndChanges } from '@pp/engine/internal';
import { ym, viewOfFilter, windowOf } from './context.ts';
import type { PlanContext } from './context.ts';
import { keyedNotes, nameOf } from './models.ts';

type Cell = { rowKey: string; personId: string; name: string; ym: string; before: number; after: number; delta: number; bandBefore: string; bandAfter: string; overBefore: boolean; overAfter: boolean; availableDaysAfter: number };

export interface LoadImpactResult { months: string[]; changedCells: Cell[]; overAllocatedBefore: string[]; overAllocatedAfter: string[] }

const sameBands = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

type Load = ReturnType<typeof computeLoad>;
/** The load on both sides, over the same months: every one in which anyone has load before or after the change (owner 2026-12-30, was the default window). */
export function loadsOf(before: PlanContext, after: PlanContext): { b: Load; a: Load } {
  const [was, now] = [before, after].map((ctx) => loadWindow(ctx.snapshot, ctx.today, ctx.schedules)) as [ReturnType<typeof loadWindow>, ReturnType<typeof loadWindow>];
  const window = longerWindow(now, was);
  const loadOf = (ctx: PlanContext): Load => computeLoad(ctx.snapshot, ctx.today, { window, view: viewOfFilter(ctx, null), schedules: ctx.schedules });
  return { b: loadOf(before), a: loadOf(after) };
}

/**
 * The load cells that change between two snapshots: |delta| > 0.05, (API-188) every cell whose band changes when `loadBands` changes, and (owner 2026-12-30)
 * every cell in which the person becomes or stops being over-allocated, whatever the figure: a person made a project manager keeps it and is not measured.
 */
export function loadImpact(before: PlanContext, after: PlanContext, { b, a }: { b: Load; a: Load } = loadsOf(before, after)): LoadImpactResult {
  const months = a.months.map((month) => ym(month.start));
  const bandsChanged = !sameBands(before.settings.loadBands, after.settings.loadBands);
  const beforeRows = new Map(b.rows.map((row) => [row.personId, row]));
  const afterRows = new Map(a.rows.map((row) => [row.personId, row]));
  const keys = [...new Set([...a.rows.map((row) => row.personId), ...b.rows.map((row) => row.personId)])];
  const cells: Cell[] = [];
  for (const [index, month] of months.entries()) {
    for (const key of keys) {
      const was = beforeRows.get(key);
      const now = afterRows.get(key);
      const x = was?.allocated[index] ?? 0;
      const y = now?.allocated[index] ?? 0;
      const bandBefore = was?.band[index] ?? 'none';
      const bandAfter = now?.band[index] ?? 'none';
      const overBefore = was?.over[index] ?? false;
      const overAfter = now?.over[index] ?? false;
      if (Math.abs(y - x) > 0.05 || overBefore !== overAfter || (bandsChanged && bandBefore !== bandAfter)) {
        cells.push({ rowKey: key, personId: key, name: now?.name ?? was?.name ?? '', ym: month, before: x, after: y, delta: y - x, bandBefore, bandAfter, overBefore, overAfter, availableDaysAfter: now?.availableDays[index] ?? 0 });
      }
    }
  }
  return { months, changedCells: cells, overAllocatedBefore: b.overAllocated, overAllocatedAfter: a.overAllocated };
}

type Line = Load['contributions'][number];
const FIGURES = ['allocationPercent', 'activeDays', 'allocated', 'workDays', 'availableWeekdays', 'noSchedule'] as const;
/**
 * Owner 2026-12-30: what the change makes of the lines behind the load cells, for the What if screen, which has `plan.load` already: for each cell of the default
 * window whose lines or pauses are not the same, its new figures, the lines and pauses that are new or have other figures, and those that are gone.
 */
export function loadAfterOf(after: PlanContext, { b, a }: { b: Load; a: Load }): Record<string, unknown> {
  const months = windowOf(after).months.length; // both loads start with the first month of the default window
  const lineId = (line: Line): string | null => (line.restricted ? null : line.assignmentId); // the work of the projects the reader may not see is one line a cell
  const byCell = <T extends { key: string; monthIndex: number }>(rows: readonly T[]): Map<string, T[]> => {
    const cells = new Map<string, T[]>();
    for (const row of rows) { const at = `${row.key}|${row.monthIndex}`; const cell = cells.get(at); if (cell) cell.push(row); else cells.set(at, [row]); }
    return cells;
  };
  const [linesBefore, linesAfter, pausesBefore, pausesAfter] = [byCell(b.contributions), byCell(a.contributions), byCell(b.pauses), byCell(a.pauses)];
  const named = new Map<string | null, Record<string, unknown>>();
  const name = (id: string | null): string | null => {
    const proj = id === null ? undefined : after.projects.get(id);
    if (!named.has(id)) named.set(id, { projectId: id, ...(proj ? { projectKey: String(proj.key) } : {}), label: proj ? nameOf(proj) : after.hiddenLabel });
    return id;
  };
  const cells = a.rows.flatMap((row) => a.months.slice(0, months).flatMap((month, index) => {
    const at = `${row.key}|${month.index}`;
    const was = new Map((linesBefore.get(at) ?? []).map((line) => [lineId(line), line]));
    const now = linesAfter.get(at) ?? [];
    const lines = now.filter((line) => { const old = was.get(lineId(line)); return old === undefined || FIGURES.some((figure) => old[figure] !== line[figure]); });
    const gone = [...was.keys()].filter((id) => !now.some((line) => lineId(line) === id));
    const pausesWere = new Map((pausesBefore.get(at) ?? []).map((pause) => [pause.assignmentId, pause]));
    const pausesNow = pausesAfter.get(at) ?? [];
    const pauses = pausesNow.filter((pause) => { const old = pausesWere.get(pause.assignmentId); return old === undefined || old.pausedDays !== pause.pausedDays || old.doneDays !== pause.doneDays || old.awayDays !== pause.awayDays; });
    const pausesGone = [...pausesWere.keys()].filter((id) => !pausesNow.some((pause) => pause.assignmentId === id));
    if (lines.length + gone.length + pauses.length + pausesGone.length === 0) return [];
    const days = now[0] ?? linesBefore.get(at)?.[0]; // the same for every line of the cell
    return [{
      rowKey: row.key, ym: ym(month.start), weekdays: days?.weekdays ?? 0, availableWeekdays: days?.availableWeekdays ?? 0, allocated: row.allocated[index], workDays: row.workDays[index], availableDays: row.availableDays[index], assigned: row.assigned[index], over: row.over[index],
      lines: lines.map((line) => ({ assignmentId: lineId(line), projectId: name(line.restricted ? null : line.projectId), allocationPercent: line.allocationPercent, activeDays: line.activeDays, allocated: line.allocated, workDays: line.workDays, noSchedule: line.noSchedule })),
      pauses: pauses.map((pause) => ({ assignmentId: pause.assignmentId, projectId: name(pause.projectId), pausedDays: pause.pausedDays, ...(pause.doneDays === undefined ? {} : { doneDays: pause.doneDays }), ...(pause.awayDays === undefined ? {} : { awayDays: pause.awayDays }) })),
      gone, pausesGone,
    }];
  }));
  return { projects: [...named.values()], cells };
}

const refOf = (ctx: PlanContext, id: string | null): string => (id === null ? '' : String(ctx.projects.get(id)?.key ?? ''));

/** API-141 `ChangePreviewImpact`. */
export function computeImpact(before: PlanContext, after: PlanContext, withLoadAfter = false): Record<string, unknown> {
  const hidden = new Set([...before.hidden, ...after.hidden]);
  const view = { projectIds: null, hiddenProjectIds: [...hidden] };
  const key = (id: string | null): string => refOf(after, id) || refOf(before, id);

  const finish = finishChanges(before.schedules, after.schedules).filter((change) => !hidden.has(change.projectId));
  // OWN-D169: the engine gives a project with no schedule a stand-in finish; these say on which side the date is one
  const scheduled = (ctx: PlanContext, id: string): boolean => ctx.schedules[id] !== undefined && ctx.schedules[id].state !== 'unscheduled';
  const finishChangesOut = finish.map((change) => ({ ...change, projectKey: key(change.projectId), hadSchedule: scheduled(before, change.projectId), hasSchedule: scheduled(after, change.projectId) }));
  // OWN-D163: the work ends later, but a milestone or a wait holds the End date, so `finishChanges` does not list the project
  const workEndChangesOut = workEndChanges(before.schedules, after.schedules, after.snapshot.waits ?? []).filter((change) => !hidden.has(change.projectId)).map((change) => ({ ...change, projectKey: key(change.projectId) }));

  const loads = loadsOf(before, after); // once a side, for the notes, the health and the cells
  const notesOf = (ctx: PlanContext, load: Load): Record<string, unknown>[] => keyedNotes(ctx, scheduleNotes(ctx.snapshot, ctx.today, view, load));
  const ref = (note: Record<string, unknown>): Record<string, unknown> => ({ key: note.key, code: note.code, projectId: note.projectId, projectKey: note.projectKey, milestoneId: note.milestoneId, text: note.text });
  const identity = (note: Record<string, unknown>): string => `${String(note.key)}|${String(note.text)}`;
  const notesBefore = notesOf(before, loads.b);
  const notesAfter = notesOf(after, loads.a);
  const wasThere = new Set(notesBefore.map(identity));
  const isThere = new Set(notesAfter.map(identity));

  const healthOf = (ctx: PlanContext, load: Load): ReturnType<typeof planHealth> => planHealth(ctx.snapshot, ctx.today, { view, load });
  const hb = healthOf(before, loads.b);
  const ha = healthOf(after, loads.a);
  const counts = (report: ReturnType<typeof planHealth>): Record<string, number> => Object.fromEntries(report.checks.map((check) => [check.id, check.findings.length]));
  const flipped = ha.checks.filter((check) => hb.checks.find((x) => x.id === check.id)?.status !== check.status).map((check) => check.id);

  const trackerOf = (ctx: PlanContext): ReturnType<typeof dependencyTracker>['counts'] => dependencyTracker(ctx.snapshot, ctx.today, view).counts;

  const ids = [...new Set([...Object.keys(after.schedules), ...Object.keys(before.schedules)])].filter((id) => !hidden.has(id));
  const projectWork = ids.flatMap((id) => {
    const x = before.schedules[id]?.sizeDays ?? null;
    const y = after.schedules[id]?.sizeDays ?? null;
    return x === y ? [] : [{ projectId: id, key: key(id), before: x, after: y }];
  });
  const sizeBandChanges = ids.flatMap((id) => {
    const x = before.schedules[id]?.sizeBand ?? null;
    const y = after.schedules[id]?.sizeBand ?? null;
    return x === y ? [] : [{ projectId: id, projectKey: key(id), before: x, after: y }];
  });

  // UC-30 (OWN-D63): the milestones that are not done whose date, planned date (OWN-D80) or task end date moves. An allocation, a capacity, task days, a task's status or a
  // wait can leave a milestone dated before its tasks can finish while the End date stays where the last milestone holds it.
  type Mark = { projectId: string; name: string; date: string | null; taskEnd: string | null; planned: string | null };
  const marksOf = (ctx: PlanContext): Map<string, Mark> => {
    const out = new Map<string, Mark>();
    const ends = new Map<string, Record<string, string | null>>();
    const planned = new Map<string, Record<string, string | null>>();
    for (const m of ctx.snapshot.milestones) {
      if (m.kind !== 'milestone' || m.status === 'done' || hidden.has(m.projectId)) continue;
      let taskEnds = ends.get(m.projectId);
      if (taskEnds === undefined) { taskEnds = milestoneTaskEnds(ctx.snapshot, ctx.today, m.projectId); ends.set(m.projectId, taskEnds); planned.set(m.projectId, milestonePlannedDates(ctx.snapshot, ctx.today, m.projectId)); }
      out.set(m.id, { projectId: m.projectId, name: String((m as { name?: unknown }).name ?? ''), date: m.date ?? null, taskEnd: taskEnds[m.id] ?? null, planned: planned.get(m.projectId)?.[m.id] ?? null });
    }
    return out;
  };
  const marksBefore = marksOf(before);
  const milestoneChanges = [...marksOf(after)].flatMap(([id, now]) => {
    const was = marksBefore.get(id);
    if (was !== undefined && was.date === now.date && was.taskEnd === now.taskEnd && was.planned === now.planned) return [];
    return [{
      projectId: now.projectId, projectKey: key(now.projectId), milestoneId: id, name: now.name, dateBefore: was?.date ?? null, dateAfter: now.date, taskEndBefore: was?.taskEnd ?? null, taskEndAfter: now.taskEnd,
      plannedDateBefore: was?.planned ?? null, plannedDateAfter: now.planned, calculated: now.date === null && now.planned !== null,
      beforeTaskEnd: now.date !== null && now.taskEnd !== null && now.date < now.taskEnd,
    }];
  });

  // OWN-D114: the waits whose dates move, in the same way: carried by a start date (OWN-D62), or by a write to the wait itself (its length moves its last day)
  type Span = { projectId: string; name: string; start: string; end: string | null };
  const spansOf = (ctx: PlanContext): Map<string, Span> => new Map((ctx.snapshot.waits ?? []).flatMap((w): [string, Span][] => (
    w.id === null || hidden.has(w.projectId) ? [] : [[w.id, { projectId: w.projectId, name: w.name ?? '', start: w.startDate, end: waitSpan(w.startDate, w.days)?.endDate ?? null }]])));
  const spansBefore = spansOf(before);
  const waitChanges = [...spansOf(after)].flatMap(([id, now]) => {
    const was = spansBefore.get(id);
    if (was !== undefined && was.start === now.start && was.end === now.end) return [];
    return [{ projectId: now.projectId, projectKey: key(now.projectId), waitId: id, name: now.name, startBefore: was?.start ?? null, startAfter: now.start, endBefore: was?.end ?? null, endAfter: now.end }];
  });

  // OWN-D150 (b): the open dependencies whose target (a project of the plan or one of its milestones) is delivered later because of the change: the projects
  // that wait for what is being moved. By the tracker's rules and visibility; names and dates only.
  const deliveredBefore = new Map(dependencyDeliveries(before.snapshot, before.today, view).map((row) => [row.dependencyId, row]));
  const waitingChanges = dependencyDeliveries(after.snapshot, after.today, view).flatMap((now) => {
    const was = deliveredBefore.get(now.dependencyId);
    if (was === undefined || was.delivers === null || now.delivers === null || now.delivers <= was.delivers) return [];
    return [{ dependencyId: now.dependencyId, projectId: now.projectId, projectKey: key(now.projectId), projectName: now.projectName, title: now.title, waitsOn: now.waitsOn, dateBefore: was.delivers, dateAfter: now.delivers, needBy: now.need }];
  });

  return {
    milestoneChanges,
    waitChanges,
    waitingChanges,
    finishChanges: finishChangesOut,
    workEndChanges: workEndChangesOut,
    scheduleNotes: {
      before: notesBefore.length, after: notesAfter.length,
      added: notesAfter.filter((note) => !wasThere.has(identity(note))).map(ref), removed: notesBefore.filter((note) => !isThere.has(identity(note))).map(ref),
    },
    health: { before: counts(hb), after: counts(ha), changed: flipped },
    dependencyTracker: { before: trackerOf(before), after: trackerOf(after) },
    load: loadImpact(before, after, loads),
    ...(withLoadAfter ? { loadAfter: loadAfterOf(after, loads) } : {}), // `changes.preview` with `expand=load` only
    projectWork,
    sizeBandChanges,
  };
}
