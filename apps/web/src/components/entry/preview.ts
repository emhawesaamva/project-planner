// R2-PAGE step 1 (UI-034, OWN-D38, OWN-D49): the preview line. Before a save that can move an End date the same operation is sent to
// `changes.preview` (nothing is written) and the line says, in plain words and no more: the End date move, or that none moves, and that a
// project had or keeps no End date when it has no schedule (`endDateSentence`, OWN-D169); what a start
// date carries with it (milestones and waits); the remaining days a size change carries; the work that ends later while the End date stays
// (OWN-D163); and each milestone the change leaves dated before the day its tasks end. Pure text here; the request is in `usePreview.ts`.
import { formatDate } from '../../dates.ts';
import type { components } from '../../api/generated/schema';

export type PreviewData = components['schemas']['ChangesPreviewData'];
export type PreviewOp = components['schemas']['ChangesPreviewRequest']['operations'][number];

export const NO_END_MOVE = 'No End date moves';
/** OWN-D80: up to this many calculated milestones that move are named; more are counted. */
export const CALCULATED_NAMED = 3;

const date = (value: string | null): string => (value === null ? 'none' : formatDate(value));
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const days = (value: unknown): string => (typeof value === 'number' ? String(Math.round(value * 1000) / 1000) : 'none');

type Preview = Pick<PreviewData, 'valid' | 'sideEffects'> & { impact: Pick<NonNullable<PreviewData['impact']>, 'milestoneChanges'> & { finishChanges: readonly FinishMove[]; workEndChanges?: readonly WorkEndChange[] } | null };

/** OWN-D174: a day the server leaves empty although the project has a schedule on that side: its work ends beyond the horizon (Part 5, OWN-D169). Never "none". */
const HORIZON = 'beyond the planning horizon';
export const BEYOND_HORIZON = `${HORIZON}: at this rate its work does not end within five years`;
export type WorkEndChange = NonNullable<PreviewData['impact']>['workEndChanges'][number];
/** OWN-D163: up to this many projects whose work ends later are named; more are counted. */
export const WORK_ENDS_NAMED = 3;

export type FinishChange = NonNullable<PreviewData['impact']>['finishChanges'][number];
/** The server always says whether the project had and has a schedule (API 1.70); a change that does not say so counts as scheduled on both sides. */
type FinishMove = Pick<FinishChange, 'projectId' | 'projectKey' | 'before' | 'after'> & Partial<Pick<FinishChange, 'hadSchedule' | 'hasSchedule'>>;

/** The two End dates of a change; an empty day is the horizon only on the server's word that the project has a schedule there (OWN-D174). */
export const endDateMove = (change: FinishMove): string => `${change.before === null && change.hadSchedule ? HORIZON : date(change.before)} → ${change.after === null && change.hasSchedule ? BEYOND_HORIZON : date(change.after)}`;

/**
 * OWN-D169: one `finishChange` in words, with no full stop; null when no End date moves. The one place that decides it: the server gives a project with no
 * schedule a day that stands in for its End date, and that day is never said. `name`: what the project is called; empty on the project's own page.
 */
export function endDateSentence(change: FinishMove, name = ''): string | null {
  const [had, has] = [change.hadSchedule !== false, change.hasSchedule !== false];
  if ((!had && !has) || (had && has && change.before === change.after)) return null;
  const who = name === '' ? 'The project' : name;
  if (!had) return change.after === null ? `${who} had no End date; it would be ${BEYOND_HORIZON}` : `${who} had no End date; it would end ${date(change.after)}`;
  if (!has) return `${who} would have no End date any more${change.before === null ? '' : ` (${date(change.before)} now)`}`;
  return `${name === '' ? '' : `${name} `}End date ${endDateMove(change)}`;
}

/** OWN-D163: the work of a project ends later and its End date does not say so. Which projects are worth a sentence is the server's rule (`impact.workEndChanges`). */
export function workEndSentences(changes: readonly WorkEndChange[], projectId: string): string[] {
  if (changes.length > WORK_ENDS_NAMED) {
    const lost = changes.filter((change) => change.after === null).length;
    const later = changes.length - lost;
    return [
      ...(later > 0 ? [`In ${count(later, 'project', 'projects')} the work ends later, with few working days left before the End date moves`] : []),
      ...(lost > 0 ? [`In ${count(lost, 'project', 'projects')} the work no longer has an end`] : []),
    ];
  }
  return changes.map((change) => {
    const work = change.projectId === projectId ? 'The work' : `${change.projectKey}: the work`;
    if (change.after === null) return `${work} no longer has an end (${date(change.before)} before): it has no start date, no Scope or nobody who can work on it`;
    const left = change.workingDaysLeft ?? 0;
    return `${work} ends ${date(change.before)} → ${date(change.after)}, with ${left === 0 ? 'no working days' : count(left, 'working day', 'working days')} left before the End date moves`;
  });
}

/**
 * The sentences of the preview line, for the page of project `projectId`. Null when the server would refuse the change (the save says why) or
 * sent no impact: then nothing is shown.
 */
export function previewSentences(preview: Preview, projectId: string): string[] | null {
  if (!preview.valid || preview.impact === null) return null;
  const { finishChanges } = preview.impact;
  const own = finishChanges.filter((change) => change.projectId === projectId);
  const others = finishChanges.filter((change) => change.projectId !== projectId);
  const first = [...own.map((change) => endDateSentence(change)), ...others.map((change) => endDateSentence(change, change.projectKey))].filter((text) => text !== null);
  // OWN-D169: a project whose line says that it has no End date any more needs no second sentence on the end of its work
  const lost = new Set(finishChanges.filter((change) => change.hadSchedule !== false && change.hasSchedule === false).map((change) => change.projectId));
  const works = (preview.impact.workEndChanges ?? []).filter((change) => !lost.has(change.projectId));
  const ids = (entity: string, field: string): number => new Set(preview.sideEffects.filter((effect) => effect.entity === entity && effect.field === field).map((effect) => effect.id)).size;
  const milestones = ids('milestones', 'date');
  const waits = ids('waits', 'startDate');
  const carried: string[] = [];
  if (milestones > 0) carried.push(count(milestones, 'milestone', 'milestones'));
  if (waits > 0) carried.push(count(waits, 'wait', 'waits'));
  const clauses = [first.length > 0 ? first.join('; ') : NO_END_MOVE];
  if (carried.length > 0) clauses.push(`moves ${carried.join(' and ')} with it`);
  const remaining = preview.sideEffects.find((effect) => effect.entity === 'projects' && effect.field === 'remainingDays' && effect.id === projectId);
  if (remaining && remaining.before !== remaining.after) clauses.push(`remaining days ${days(remaining.before)} → ${days(remaining.after)} with it`);
  const sentences = [clauses.join('; '), ...workEndSentences(works, projectId)];
  // OWN-D80: what a milestone with no entered date will read after the change; the dates are the server's, worked out on the plan as it would be
  const calculated = preview.impact.milestoneChanges.filter((change) => change.dateAfter === null && (change.dateBefore !== null || change.plannedDateBefore !== change.plannedDateAfter));
  const moved = calculated.filter((change) => change.dateBefore === null);
  // owner 2026-12-22: a milestone whose date is cleared (Unpin) gets no sentence ("would read Calculated ..." was removed)
  if (moved.length > CALCULATED_NAMED) sentences.push(`${moved.length} calculated milestones move`);
  else for (const change of moved) sentences.push(`Calculated milestone "${change.name}" ${date(change.plannedDateBefore)} → ${date(change.plannedDateAfter)}`);
  for (const change of preview.impact.milestoneChanges) {
    if (!change.beforeTaskEnd) continue;
    sentences.push(`Milestone "${change.name}" would be dated ${date(change.dateAfter)}, before its task end date${change.taskEndAfter === null ? '' : ` ${date(change.taskEndAfter)}`}`);
  }
  return sentences;
}

export type WaitingChange = NonNullable<PreviewData['impact']>['waitingChanges'][number];
/** OWN-D150 (b): up to this many waiting dependencies are named; more are counted. */
export const WAITING_NAMED = 3;

/**
 * OWN-D150 (b): the warning that other projects wait on what the change moves and get it later: who waits, on what, the day before and after, and the day
 * they need it. Names and dates only, as the server lists them (`impact.waitingChanges`); empty when nobody waits.
 */
export function waitingText(changes: readonly WaitingChange[] | undefined): string {
  if (changes === undefined || changes.length === 0) return '';
  const named = changes.slice(0, WAITING_NAMED).map((change) => `"${change.projectName}" waits on ${change.waitsOn}, ${formatDate(change.dateBefore)} → ${formatDate(change.dateAfter)}${change.needBy === null ? '' : ` (needed by ${formatDate(change.needBy)})`}`);
  const more = changes.length - named.length;
  return `Waiting projects get it later: ${named.join('; ')}${more > 0 ? `; and ${more} more` : ''}.`;
}

/** The preview line as one text; empty when nothing is to be shown. `first`: what the form says before the dates (OWN-D85: the milestones that move). */
export function previewText(preview: Preview, projectId: string, first: readonly string[] = []): string {
  const sentences = previewSentences(preview, projectId);
  return sentences === null ? '' : `${[...first, ...sentences].join('. ')}.`;
}
