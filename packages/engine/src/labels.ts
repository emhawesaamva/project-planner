// BR-GEN-10: the engine's own text labels for stored enums, used in generated text and explanations. Not part of the package
// surface (BR-GEN-9); the UI has its own copy of the display strings of Part 7. `legacyStatus` is not here on purpose (P05-AC-08,
// Part 3 DM-026); the wiki importer that used it is removed (OWN-D58).
import type { ProjectSchedule } from './calc-types.ts';

/** Project `lifecycle` + `health`. OWN-D168: a proposed project reads "Proposed" (ruling R16 had "Active", for the legacy export that is gone). */
export function projectStatusLabel(lifecycle: string, health: string): string {
  if (lifecycle === 'complete') return 'Complete';
  if (lifecycle === 'paused') return 'Paused';
  if (lifecycle === 'active') return health === 'on-track' ? 'Active' : 'At risk';
  // proposed; deferred and cancelled have no row in BR-GEN-10 (spec issue P5a-SI-2): the lifecycle itself, capitalised
  return lifecycle.charAt(0).toUpperCase() + lifecycle.slice(1);
}

export const projectTypeLabel = (type: string): string => (type === 'event' ? 'Event' : 'Project'); // OWN-D47

export function milestoneKindLabel(kind: string): string {
  return kind === 'deadline' ? 'Deadline' : 'Milestone';
}

/** `done` is `Done` (a deadline: `Met`); anything else is `Upcoming` (OWN-D37: a date is no longer confirmed or unconfirmed). */
export function milestoneStatusLabel(milestone: { kind: string; status: string }): string {
  if (milestone.status === 'done') return milestone.kind === 'deadline' ? 'Met' : 'Done';
  return 'Upcoming';
}

export const deadlineTypeLabel = (type: string | null): string => (type === 'hard' ? 'Hard' : type === 'soft' ? 'Soft' : '');

export function taskStatusLabel(status: string): string {
  return status === 'done' ? 'Done' : status === 'in-progress' ? 'In progress' : 'Not started';
}

export const allocationBasisLabel = (allocationPercent: number | null): string => (allocationPercent === null ? 'No allocation set' : 'Set');

export function dependencyStatusLabel(status: string): string {
  return status === 'resolved' ? 'Resolved' : status === 'conflict' ? 'Conflict to resolve' : status === 'superseded' ? 'Superseded' : 'Open';
}

/** `finishSource` and `state`: an unscheduled or beyond-horizon schedule replaces the source label. */
export function finishLabel(schedule: Pick<ProjectSchedule, 'finishSource' | 'state'>): string {
  if (schedule.state === 'unscheduled') return 'No schedule';
  if (schedule.state === 'beyond-horizon') return 'Beyond horizon';
  return schedule.finishSource === 'entered' ? 'Entered' : schedule.finishSource === 'actual' ? 'Actual' : 'Calculated';
}
