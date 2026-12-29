// OWN-D141 (UI-500, UI-501): the pure part of the Person page. Every figure, band and over-allocation is the server's (`plan.person`, the same model as
// the Load screen); this module narrows the answer and picks the words. No e-mail and no note is taken from it.
import type { components } from '../../api/generated/schema';
import { cellPauses, contributionText, idleMonthText, shiftMonth } from '../people/load.ts';
import type { UnitContext } from '../people/load.ts';
import type { TeamPerson } from '../team/team.ts';

export type PersonData = components['schemas']['PlanPersonData'];
export type PersonAssignment = NonNullable<PersonData['assignments']>[number];
export type PersonLoad = NonNullable<PersonData['load']>;
export interface PersonMonth { ym: string; label: string }
export interface PersonFacts { id: string; name: string; kind: TeamPerson['kind']; company: string | null; active: boolean }

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The facts the page shows; the contract types only `id` and `version`. */
export function factsOf(person: PersonData['person']): PersonFacts {
  return { id: person.id, name: text(person.name), kind: text(person.kind) as TeamPerson['kind'], company: text(person.company) || null, active: person.active !== false };
}

/** The months of the answer (`meta.window.months`), which the rows of `load` follow by position. */
export function monthsOf(meta: Record<string, unknown> | undefined): PersonMonth[] {
  const months = (meta?.window as { months?: unknown } | undefined)?.months;
  return Array.isArray(months) ? months.map((month: Record<string, unknown>) => ({ ym: text(month.ym), label: text(month.label) })) : [];
}

/** The months the Load screen opens with: from this month, as many as Settings has. `plan.person` alone would answer six. */
export const horizon = (today: string, windowMonths: number): { from: string; to: string } => ({ from: today.slice(0, 7), to: shiftMonth(today.slice(0, 7), windowMonths - 1) });

/** Why there is no table of load; null when there is one. */
export function noLoadText(person: PersonFacts, load: PersonLoad | undefined): string | null {
  if (person.kind === 'stakeholder') return 'A stakeholder does no project work, so they have no capacity and no load.';
  if (!person.active) return 'An inactive person does no work on any project, so there is no load.';
  return load?.assigned.some(Boolean) ? null : 'No project work in these months.';
}

export interface MonthLine { key: string; name: string; projectKey: string | null; detail: string }
/** The projects behind one month: the lines of the drawer on the Load screen, in its words. */
export function monthLines(load: PersonLoad, ym: string, units: UnitContext, availableDays?: number, away = false): MonthLine[] {
  const own = load.contributions.filter((c) => c.ym === ym);
  const pauses = cellPauses({ pauses: load.pauses ?? [] }, load, ym);
  return [
    ...own.map((c, index) => ({ key: c.assignmentId ?? `restricted-${index}`, projectKey: c.projectKey ?? null, ...contributionText(c, units, pauses.find((p) => p.assignmentId === c.assignmentId)?.pausedDays ?? 0, away) })),
    ...pauses.filter((p) => !own.some((c) => c.assignmentId === p.assignmentId)).map((p) => ({ key: `paused-${p.assignmentId ?? p.projectId}`, projectKey: p.projectKey ?? null, name: p.label, detail: idleMonthText(p, load.contributions, availableDays, away) })),
  ];
}
