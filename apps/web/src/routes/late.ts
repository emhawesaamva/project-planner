// UC-36: one wording for a milestone whose date has passed and which is not done, on the screens that show a milestone's state (the Roadmap mark, the
// project page's Milestones table). OWN-D116: the one-line item of an expanded card says the same days in a shorter form, before the name. Which milestone is late is the server's decision (the Roadmap's
// `state`, the schedule note `milestone.past_not_done`); this module only counts the days from the server's today and chooses the words.
import { dayNumber } from '@pp/engine';

const daysText = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`;

/** "late by 3 days", "late by 1 day": calendar days from the milestone's date to the server's today. */
export const lateByText = (date: string, today: string): string => `late by ${daysText(dayNumber(today) - dayNumber(date))}`;

/** The same words at the start of a table cell: "Late by 3 days". */
export const upperFirst = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** The schedule note the engine writes for a dated milestone that has passed and is not marked done. */
export const PAST_NOT_DONE = 'milestone.past_not_done';

/** The ids of the milestones the server's schedule notes call past and not done. */
export function lateMilestoneIds(notes: readonly { code: string; milestoneId: string | null }[] | undefined): Set<string> {
  const ids = new Set<string>();
  for (const note of notes ?? []) if (note.code === PAST_NOT_DONE && note.milestoneId !== null) ids.add(note.milestoneId);
  return ids;
}

interface Dated { id: string; date: string | null; status?: string }

/** How many days a milestone is late, or null when it is not (done, not dated, not among the late ones, or today unknown). */
function daysLate(milestone: Dated, late: ReadonlySet<string>, today: string | null | undefined): number | null {
  if (!today || milestone.date === null || milestone.status === 'done' || !late.has(milestone.id)) return null;
  const days = dayNumber(today) - dayNumber(milestone.date);
  return days > 0 ? days : null; // the note and today come from two reads: never "late by 0 days"
}

/** What a milestone's status reads when it is late ("late by 3 days"), or null when it is not: the caller then shows the ordinary status. */
export function lateStatus(milestone: Dated, late: ReadonlySet<string>, today: string | null | undefined): string | null {
  const days = daysLate(milestone, late, today);
  return days === null ? null : `late by ${daysText(days)}`;
}

/** OWN-D116: the warning at the start of a card's one-line item, "Late 3 days", so that the end of the line is what gets cut; null when it is not late. */
export function lateFirst(milestone: Dated, late: ReadonlySet<string>, today: string | null | undefined): string | null {
  const days = daysLate(milestone, late, today);
  return days === null ? null : `Late ${daysText(days)}`;
}
