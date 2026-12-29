// P6b: the pure part of the Goals screen (UI-555). Every figure (Scope, at-risk count, next milestone) comes from the
// response; nothing is summed or classified here.
import { fmtNum, toDisplayHours } from '@pp/engine';
import { fmtDays } from '../days.ts';
import type { components } from '../../api/generated/schema';
import { sourcedDate } from '../../dates.ts';
import { lateFirst } from '../late.ts';

export type GoalsData = components['schemas']['PlanGoalsData'];
export type GoalCard = GoalsData['goals'][number];
export type GoalProject = GoalCard['projects'][number];

export interface ScopeContext { units: 'days' | 'hours'; hoursPerDay: number }

export { isHex } from '../../styles/tokens.ts';

export function scopeText(days: number, context: ScopeContext): string {
  if (context.units === 'hours') return `${fmtNum(toDisplayHours(days, context.hoursPerDay))} hours`;
  return `${fmtDays(days)} ${days === 1 ? 'day' : 'days'}`;
}

/** OWN-D178 (UC-36): one whose date has passed starts with "Late 3 days", as on a Home card (OWN-D168); the server's next milestone is never a done one. */
export function nextMilestoneText(card: GoalCard, today: string | undefined): string {
  const next = card.nextMilestone;
  if (!next) return 'None';
  const late = lateFirst({ id: next.milestoneId, date: next.date }, new Set([next.milestoneId]), today);
  return `${late === null ? '' : `${late} · `}${next.name}, ${sourcedDate(next.date, next.calculated)}`;
}
export const projectCountText = (count: number): string => `${count} ${count === 1 ? 'project' : 'projects'}`;

/** Archived goals are hidden until "Show archived" is on (UI-555). */
export const visibleGoals = (goals: readonly GoalCard[], showArchived: boolean): GoalCard[] => goals.filter((goal) => showArchived || !goal.archived);
