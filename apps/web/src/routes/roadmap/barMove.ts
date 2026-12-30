// R3-DRAG (OWN-D138, OWN-D143, UI-237 to UI-240, UI-247): moving the start date of a project by its Roadmap bar. Pure logic only (no React, no I/O): which bar
// can move, the working day a drag or a key lands on, the one change set of the move, and the words of the strip. What the move does to the plan is the
// server's dry run, never worked out here (OWN-D123).
import { addDays, dayNumber, isWeekday, nextWorkingDay } from '@pp/engine';
import { isClosedLifecycle, shiftWorkingDays, workingDayShift } from '@pp/engine/internal';
import { serverText, weekdayDate } from '../../dates.ts';
import { CONFLICT_MESSAGE, entryFailure } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import { previewText } from '../../components/entry/preview.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import type { ShiftItems, ShiftMilestone } from '../fluent/shift.ts';
import type { SideEffect } from '../project/startCarry.ts';
import { loadSentence } from '../project/statusInfo.ts';
import { OVER_WORDS, overChange } from '../team/capacityForm.ts';
import { barGeometry } from './gantt.ts';
import type { BarGeometry, ChartRange, RoadmapProject, Zoom } from './gantt.ts';

/** The bar being moved. Nothing of it is saved before Move in the strip (`confirm`). */
export interface BarMove {
  /** The project as it was picked up: a change someone makes meanwhile is a conflict, not something to pass over. */
  project: RoadmapProject;
  /** The start date the bar is at. */
  to: string;
  phase: 'drag' | 'keys' | 'confirm';
  by: 'pointer' | 'keys';
}

/** A press becomes a drag once the pointer is more than this many pixels away; below it is a click (OWN-D19). */
export const DRAG_THRESHOLD_PX = 4;
export const KEY_WEEK = 5;

/** A project with no start date has a stand-in place on the chart and nothing to move; a closed one stays as it was closed. */
export const canMove = (project: Pick<RoadmapProject, 'lifecycle' | 'schedule'>): boolean => !isClosedLifecycle(project.lifecycle) && !project.schedule.missing.includes('start');

/** Where a drag of `days` calendar days from `base` lands: a weekend day or a holiday (OWN-D99) goes on to the next working day in the direction of the drag. */
export function snapStart(base: string, days: number): string {
  const whole = Math.round(days);
  if (whole === 0) return base;
  const day = addDays(base, whole);
  return whole > 0 ? nextWorkingDay(day) : isWeekday(day) ? day : shiftWorkingDays(day, -1);
}

/** `steps` working days on from `date`. From a day that is none, the first step later is the next working day. */
export function stepStart(date: string, steps: number): string {
  return shiftWorkingDays(date, steps > 0 && !isWeekday(date) ? steps - 1 : steps);
}

/**
 * The bar drawn at another start date, for the eye only: an event with its working days (as it will be saved), a work project with the length it has now, because
 * its new End date is the server's to say.
 */
export function movedGeometry(project: RoadmapProject, to: string, range: ChartRange, zoom: Zoom): BarGeometry {
  const { start, finish, state } = project.schedule;
  const end = finish === null ? null : project.type === 'event' ? shiftWorkingDays(finish, workingDayShift(start, to)) : addDays(finish, dayNumber(to) - dayNumber(start));
  const open = state === 'beyond-horizon'; // it has no End date and is drawn to the edge of the chart
  const last = end === null || end < to ? to : end;
  return barGeometry({
    ...project,
    schedule: { ...project.schedule, start: to, finish: end },
    geometry: { ...project.geometry, outsideWindow: (!open && last < range.startDate) || to > range.endDate, startsBeforeWindow: to < range.startDate, endsAfterWindow: last > range.endDate },
  }, range, zoom);
}

type Moved = Pick<RoadmapProject, 'id' | 'version' | 'type' | 'schedule'>;

/**
 * The one change set. A work project: its start date; the server carries the open milestones and the waits (BR-MOVE-2, the default of the Start editor). An event
 * moves by the rule of Shift dates (OWN-D140): start, End date and open milestones each by the same working days, so its length in working days stays and no
 * milestone ends up on a weekend or after the End date. An event has no waits.
 */
export function moveOperations(project: Moved, to: string, items: Pick<ShiftItems, 'milestones'> | null): PreviewOp[] {
  const { start, finish } = project.schedule;
  if (project.type === 'work') return [{ op: 'update', entity: 'projects', id: project.id, expectedVersion: project.version, data: { startDate: to } }];
  const days = workingDayShift(start, to);
  const own: PreviewOp = { op: 'update', entity: 'projects', id: project.id, expectedVersion: project.version, data: { startDate: to, ...(finish === null ? {} : { finishDate: shiftWorkingDays(finish, days) }), carry: false } };
  // also when no working day lies between (a start on a Saturday moved to the Monday): what is on that weekend goes to the Monday too
  const along = (items?.milestones ?? []).filter((m): m is ShiftMilestone & { date: string } => m.projectId === project.id && m.kind === 'milestone' && m.status !== 'done' && m.date !== null && shiftWorkingDays(m.date, days) !== m.date);
  return [own, ...along.map((m): PreviewOp => ({ op: 'update', entity: 'milestones', id: m.id, expectedVersion: m.version, data: { date: shiftWorkingDays(m.date, days) } }))];
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const ownMilestones = (operations: readonly PreviewOp[]): number => operations.filter((op) => op.entity === 'milestones').length;

export type MovePreview = Pick<PreviewData, 'valid' | 'sideEffects'> & {
  errors: readonly { message: string }[];
  warnings: readonly { message: string }[];
  impact: (Pick<NonNullable<PreviewData['impact']>, 'finishChanges' | 'milestoneChanges'> & { load: Pick<NonNullable<PreviewData['impact']>['load'], 'changedCells' | 'overAllocatedBefore' | 'overAllocatedAfter'> }) | null;
};

/** What the server's dry run says of the move, a sentence a line: the End dates and what moves along, who becomes over-allocated, whose load changes, the warnings. */
export function moveLines(preview: MovePreview, projectId: string, operations: readonly PreviewOp[]): string[] {
  if (!preview.valid || preview.impact === null) return [];
  const { load } = preview.impact;
  const named = ownMilestones(operations); // an event's milestones are in the change set by name, so they are not among the side effects
  const over = load.overAllocatedAfter.flatMap((id) => {
    const change = overChange(load, id);
    const name = load.changedCells.find((cell) => cell.personId === id)?.name;
    return name === undefined || change === null || change === 'fewer' ? [] : [`${name} ${OVER_WORDS[change]}.`];
  });
  return [...new Set([
    previewText(preview as Parameters<typeof previewText>[0], projectId),
    ...(named > 0 ? [`${count(named, 'milestone')} ${named === 1 ? 'moves' : 'move'} with it.`] : []),
    ...over,
    loadSentence(load.changedCells),
    ...preview.warnings.map((warning) => serverText(warning.message)),
  ])];
}
export const refusedText = (preview: Pick<MovePreview, 'errors'>): string => `This cannot be saved: ${[...new Set(preview.errors.map((error) => serverText(error.message)))].join(' ') || 'the server does not accept this date.'}`;

export const moveQuestion = (project: Pick<RoadmapProject, 'displayName'>, to: string): string => `Move "${project.displayName}" to start ${weekdayDate(to)}`;

/** The toast: the project, its new start date and what the server moved with it. */
export function movedText(project: Pick<RoadmapProject, 'displayName'>, to: string, operations: readonly PreviewOp[], effects: readonly SideEffect[]): string {
  const ids = (entity: string, field: string): number => new Set(effects.filter((effect) => effect.entity === entity && effect.field === field).map((effect) => effect.id)).size;
  const milestones = ownMilestones(operations) + ids('milestones', 'date');
  const waits = ids('waits', 'startDate');
  const along = [...(milestones > 0 ? [count(milestones, 'milestone')] : []), ...(waits > 0 ? [count(waits, 'wait')] : [])];
  return `"${project.displayName}" starts ${weekdayDate(to)}.${along.length === 0 ? '' : ` ${along.join(' and ')} moved with it.`}`;
}

/** OWN-D126: after a version conflict the next press of Move uses the version just read. */
export function moveFailure(error: unknown): EntryFailure {
  const failure = entryFailure(error, { noun: 'project', action: 'save' });
  return failure.conflict ? { ...failure, message: `${CONFLICT_MESSAGE}. Move again to move it as it is now, or Cancel.` } : failure;
}

/** What a screen reader hears when the state of the move changes; null: nothing new. */
export function moveSaid(before: BarMove | null, after: BarMove | null): string | null {
  if (after === null) return before === null ? null : `${before.project.displayName} is not moved.`;
  if (after.phase !== 'keys') return null; // the strip has the keyboard and says it itself
  const day = `Start ${weekdayDate(after.to)}.`;
  return before?.phase === 'keys' && before.project.key === after.project.key ? day : `Moving ${after.project.displayName}. ${day} Left and Right arrow move it by a working day, with Shift by five. Enter to review, Escape to cancel.`;
}
