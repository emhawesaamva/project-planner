// R3-FLUENT (OWN-D138, UI-708): shift dates. Everything dated on or after a day moves by a number of working days: the start date, the dated milestones that
// are not done, the waits that are not over, and an event's start and End date. Pure logic only (no React, no I/O). The day count is the engine's own
// (BR-MOVE-1: weekends and the holidays of OWN-D99 are no working days); what the move does to the End dates is the server's dry run, never worked out here.
import { isClosedLifecycle, shiftWorkingDays } from '@pp/engine/internal';
import { formatDate, serverText } from '../../dates.ts';
import { parseDateField } from '../../components/entry/fieldParse.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import type { DateContext } from '../../components/entry/dateInput.ts';
import { endDateMove, endDateSentence, workEndSentences } from '../../components/entry/preview.ts';
import type { PreviewData, PreviewOp, WorkEndChange } from '../../components/entry/preview.ts';
import { MAX_OPERATIONS, count } from './changes.ts';

export interface ShiftProject { id: string; version: number; key: string; title: string; type: 'work' | 'event'; lifecycle: string; startDate: string | null; finishDate: string | null }
export interface ShiftMilestone { id: string; version: number; projectId: string; kind: 'milestone' | 'deadline'; name: string; date: string | null; status: 'upcoming' | 'done' }
export interface ShiftWait { id: string; version: number; projectId: string; name: string; startDate: string; endDate: string }
export interface ShiftItems { milestones: readonly ShiftMilestone[]; waits: readonly ShiftWait[] }

export interface ShiftValues extends Record<string, string> { from: string; days: string; direction: string }
export type ShiftField = 'from' | 'days' | 'direction';
type Dates = Pick<DateContext, 'today' | 'fiscalYearStartMonth'>;
/** Five years of working days, the longest a wait may be. */
export const DAYS_MAX = 1305;

export const readFrom = (values: ShiftValues, dates: Dates): FieldParse<string | null> => parseDateField(values.from, { ...dates, reference: null }, false);
/** The signed number of working days; null while the text is not a whole number from 1 to `DAYS_MAX`. */
export function readShiftDays(values: ShiftValues): number | null {
  const text = values.days.trim();
  const days = /^[0-9]{1,4}$/.test(text) ? Number(text) : 0;
  return days >= 1 && days <= DAYS_MAX ? (values.direction === 'earlier' ? -days : days) : null;
}

export interface ShiftMove { id: string; project: string; what: string; before: string; after: string }
export interface ShiftPlan { operations: PreviewOp[]; moves: ShiftMove[]; /** The deadlines on or after the day: they stay. */ kept: { id: string; project: string; name: string; date: string }[] }

/** The projects a shift touches; a closed one stays as it was closed. */
export const openProjects = <T extends { lifecycle: string }>(projects: readonly T[]): T[] => projects.filter((project) => !isClosedLifecycle(project.lifecycle));

/**
 * One operation per record, each with its own new date, so exactly what is listed moves: the start date is sent with `carry: false` (OWN-D76), or the server
 * would also move the milestones and waits dated before the day (BR-MOVE-2) and an event's End date (UC-24).
 */
export function shiftPlan(projects: readonly ShiftProject[], items: ShiftItems, from: string, days: number, today: string): ShiftPlan {
  const plan: ShiftPlan = { operations: [], moves: [], kept: [] };
  for (const project of openProjects(projects)) {
    const move = (id: string, what: string, before: string): string => { const after = shiftWorkingDays(before, days); plan.moves.push({ id, project: project.title, what, before, after }); return after; };
    const dates: Record<string, unknown> = {};
    if (project.startDate !== null && project.startDate >= from) { dates.startDate = move(`${project.id}-start`, 'Start date', project.startDate); dates.carry = false; }
    if (project.type === 'event' && project.finishDate !== null && project.finishDate >= from) dates.finishDate = move(`${project.id}-end`, 'End date', project.finishDate);
    if (Object.keys(dates).length > 0) plan.operations.push({ op: 'update', entity: 'projects', id: project.id, expectedVersion: project.version, data: dates });
    const milestones = items.milestones.filter((m): m is ShiftMilestone & { date: string } => m.projectId === project.id && m.date !== null && m.date >= from).sort((a, b) => a.date.localeCompare(b.date));
    for (const m of milestones) {
      if (m.kind === 'deadline') { plan.kept.push({ id: m.id, project: project.title, name: m.name, date: m.date }); continue; }
      if (m.status === 'done') continue;
      plan.operations.push({ op: 'update', entity: 'milestones', id: m.id, expectedVersion: m.version, data: { date: move(m.id, `Milestone "${m.name}"`, m.date) } });
    }
    for (const wait of items.waits.filter((w) => w.projectId === project.id && w.startDate >= from && w.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate))) {
      plan.operations.push({ op: 'update', entity: 'waits', id: wait.id, expectedVersion: wait.version, data: { startDate: move(wait.id, `Wait "${wait.name}"`, wait.startDate) } });
    }
  }
  return plan;
}

/** The plan of the values typed; null while they are not complete. */
export function planOf(values: ShiftValues, projects: readonly ShiftProject[], items: ShiftItems, dates: Dates): ShiftPlan | null {
  const from = readFrom(values, dates);
  const days = readShiftDays(values);
  return dates.today === '' || !from.ok || from.value === null || days === null ? null : shiftPlan(projects, items, from.value, days, dates.today);
}

export function validateShift(values: ShiftValues, projects: readonly ShiftProject[], items: ShiftItems, dates: Dates): Partial<Record<ShiftField, string>> {
  const errors: Partial<Record<ShiftField, string>> = {};
  const from = readFrom(values, dates);
  if (!from.ok) errors.from = from.error;
  if (readShiftDays(values) === null) errors.days = `Enter a whole number of working days from 1 to ${DAYS_MAX}.`;
  const plan = planOf(values, projects, items, dates);
  if (plan !== null && from.ok && from.value !== null) {
    if (plan.operations.length === 0) errors.from = `Nothing that can move is dated on or after ${formatDate(from.value)}.`;
    else if (plan.operations.length > MAX_OPERATIONS) errors.from = `This would change ${plan.operations.length} records; one change holds at most ${MAX_OPERATIONS}. Choose a later day or fewer projects.`;
  }
  return errors;
}

// ---- what the server says of it ----------------------------------------------------------------------------------------

type Impact = Pick<NonNullable<PreviewData['impact']>, 'finishChanges' | 'milestoneChanges'> & { workEndChanges?: readonly WorkEndChange[] };
const NAMED = 5;
const day = (date: string | null): string => (date === null ? 'none' : formatDate(date));

/** OWN-D169: a day that only stands in for an End date (the project has no schedule on that side) is not said. */
function endLine(change: Impact['finishChanges'][number], title: string): string | null {
  if (change.hadSchedule === false || change.hasSchedule === false) { const line = endDateSentence(change, title); return line === null ? null : `${line}.`; }
  return change.before === change.after ? null : `End date of ${title}: ${endDateMove(change)}.`;
}

/** The End dates before and after, then what follows by itself. An event's End date is one of the moves already. */
export function resultLines(preview: { impact: Impact | null; sideEffects: PreviewData['sideEffects']; warnings: readonly { message: string }[] }, projects: readonly ShiftProject[]): string[] {
  const byId = new Map(projects.map((project) => [project.id, project] as const));
  const ends = (preview.impact?.finishChanges ?? []).filter((change) => byId.get(change.projectId)?.type !== 'event').map((change) => endLine(change, byId.get(change.projectId)?.title ?? change.projectKey)).filter((line) => line !== null);
  const calculated = (preview.impact?.milestoneChanges ?? []).filter((change) => change.dateAfter === null && change.dateBefore === null && change.plannedDateBefore !== change.plannedDateAfter);
  // OWN-D174: a project whose line says that it has no End date any more needs no second sentence on the end of its work (as `previewSentences`)
  const lost = new Set((preview.impact?.finishChanges ?? []).filter((change) => change.hadSchedule !== false && change.hasSchedule === false).map((change) => change.projectId));
  const works = (preview.impact?.workEndChanges ?? []).filter((change) => !lost.has(change.projectId)).map((change) => ({ ...change, projectKey: byId.get(change.projectId)?.title ?? change.projectKey })); // OWN-D163, by title as the lines around it
  const needs = new Set(preview.sideEffects.filter((effect) => effect.entity === 'dependencies' && effect.field === 'needBy').map((effect) => effect.id)).size;
  const warnings = [...new Set(preview.warnings.map((warning) => serverText(warning.message)))];
  return [
    ...(ends.length === 0 ? ['No other End date moves.'] : ends),
    ...workEndSentences(works, '').map((line) => `${line}.`),
    ...(calculated.length > NAMED ? [`${calculated.length} calculated milestones follow.`] : calculated.map((change) => `Calculated milestone "${change.name}" follows: ${day(change.plannedDateBefore)} → ${day(change.plannedDateAfter)}.`)),
    ...(needs === 0 ? [] : [`${count(needs, 'needed-by date')} set to a milestone's date ${needs === 1 ? 'follows' : 'follow'} it.`]),
    ...warnings.slice(0, NAMED), ...(warnings.length > NAMED ? [`${warnings.length - NAMED} more notes.`] : []),
  ];
}

/** "3 dates moved 5 working days later." */
export function shiftSaid(plan: ShiftPlan, days: number): string {
  return `${count(plan.moves.length, 'date')} moved ${count(Math.abs(days), 'working day')} ${days > 0 ? 'later' : 'earlier'}.`;
}
