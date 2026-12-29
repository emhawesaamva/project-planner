// OWN-D54 (2026-12-20): the pure part of the Team screen at `/team` (OWN-D56): one row per person with their capacity, read-only (editing is a later phase).
// Data is `people.list` with `include=counts` (its `capacityNow` is the capacity in effect today, by the server's today); the list is already in
// `settings.peopleOrder`, then name. No e-mail is ever shown.
import type { components } from '../../api/generated/schema';
import { labelOf } from '../../components/index.ts';
import { formatDate } from '../../dates.ts';

export type TeamPerson = components['schemas']['PeopleListData'][number];
type CapacityRow = TeamPerson['capacity'][number];

/** OWN-D141: the page of one person. */
export const personHref = (id: string): string => `/people/${encodeURIComponent(id)}`;

/** OWN-D59: the person's company, or "—" when not set. */
export const companyText = (person: Pick<TeamPerson, 'company'>): string => (person.company && person.company.trim() !== '' ? person.company : '—');

/** "Team member", "Consultant" (OWN-D122), "Planned hire", "Stakeholder", "Project manager" (OWN-D73): the enum labels. */
export const kindText = (person: Pick<TeamPerson, 'kind'>): string => labelOf('person.kind', person.kind);

/** "Active" or "Inactive" (OWN-D48: an inactive person carries no work and no load). */
export const statusText = (person: Pick<TeamPerson, 'active'>): string => (person.active === false ? 'Inactive' : 'Active');

/** A percentage as the screens write capacity: "60%", "0% (not available)" (OWN-D48), or "Not set (counted as 100%)". */
export function capacityText(percent: number | null | undefined): string {
  if (percent === null || percent === undefined) return 'Not set (counted as 100%)';
  if (percent === 0) return '0% (not available)';
  return `${Number(percent.toFixed(1))}%`;
}

/** The capacity in effect today (the server's `capacityNow`); a stakeholder has none (OWN-D122). */
export const capacityTodayText = (person: Pick<TeamPerson, 'capacityNow' | 'kind'>): string => (person.kind === 'stakeholder' ? 'None' : capacityText(person.capacityNow ?? null));

/** Each row of the capacity history in date order: "From start: 80%", "From 3/1/27: 0% (not available)", with its note after a dash. */
export function capacityChanges(rows: readonly CapacityRow[]): string[] {
  return [...rows]
    .sort((a, b) => (a.from === b.from ? 0 : a.from === null ? -1 : b.from === null ? 1 : a.from < b.from ? -1 : 1))
    .map((row) => `${row.from === null ? 'From start' : `From ${formatDate(row.from)}`}: ${capacityText(row.percent)}${row.note ? ` — ${row.note}` : ''}`);
}
