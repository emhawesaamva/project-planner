// Owner 2026-12-30: sort and filter of the Team screen. The filters are Team's own (kind, company, status, and a text in the name or company) and are in the URL,
// as those of the other screens are. Everybody is loaded already, so both are worked out in the browser. No React and no DOM; unit-tested.
import { PERSON_KINDS, STATUS_OPTIONS } from './personForm.ts';
import { capacityChanges } from './team.ts';
import type { TeamPerson } from './team.ts';

export type TeamFilterKey = 'kind' | 'company' | 'status';
export interface TeamFilters { kind: string[]; /** An empty text: no company. */ company: string[]; status: string[]; q: string }

const KNOWN = { kind: PERSON_KINDS as readonly string[], status: STATUS_OPTIONS.map((option) => option.value) };
const companyOf = (person: Pick<TeamPerson, 'company'>): string => person.company?.trim() ?? '';
const statusOf = (person: Pick<TeamPerson, 'active'>): string => (person.active === false ? 'inactive' : 'active');

/** Kind and status are comma lists, as on the other screens; a company may have a comma in its name, so each one is a parameter of its own. */
export function parseTeam(params: URLSearchParams): TeamFilters {
  const list = (key: 'kind' | 'status') => KNOWN[key].filter((value) => params.getAll(key).join(',').split(',').includes(value));
  return { kind: list('kind'), company: [...new Set(params.getAll('company').map((name) => name.trim()))], status: list('status'), q: (params.get('q') ?? '').trim() };
}

/** Puts one value of a filter on or takes it off, in the parameters it is given. */
export function flipTeam(params: URLSearchParams, key: TeamFilterKey, value: string): void {
  const now = parseTeam(params)[key];
  const next = now.includes(value) ? now.filter((one) => one !== value) : [...now, value];
  params.delete(key);
  if (key === 'company') for (const name of next) params.append(key, name);
  else if (next.length > 0) params.set(key, next.join(','));
}
export const clearTeam = (params: URLSearchParams): void => { for (const key of ['kind', 'company', 'status', 'q']) params.delete(key); };

/** The companies of the people, A to Z, then "No company"; one that is only in the URL is listed while it is chosen. */
export function companyOptions(people: readonly Pick<TeamPerson, 'company'>[], chosen: readonly string[]): { value: string; label: string; offered: boolean }[] {
  const there = new Set(people.map(companyOf));
  const names = [...new Set([...there, ...chosen])].filter((name) => name !== '').sort((a, b) => a.localeCompare(b, 'en-US', { numeric: true, sensitivity: 'base' }));
  return [...names.map((name) => ({ value: name, label: name, offered: there.has(name) })), { value: '', label: 'No company', offered: true }];
}

/** The people who match every filter that is on; several values of one filter are alternatives. */
export function filterTeam(people: readonly TeamPerson[], { kind, company, status, q }: TeamFilters): TeamPerson[] {
  const text = q.toLocaleLowerCase('en-US');
  const one = (chosen: readonly string[], value: string): boolean => chosen.length === 0 || chosen.includes(value);
  return people.filter((person) => one(kind, person.kind) && one(company, companyOf(person)) && one(status, statusOf(person))
    && (text === '' || [person.name, companyOf(person)].some((words) => words.toLocaleLowerCase('en-US').includes(text))));
}

/** What a column sorts by; null is last in both directions. Two people with the same value stay in the usual order (`settings.peopleOrder`, then name). */
export const SORT_VALUES: Readonly<Record<string, (person: TeamPerson) => string | number | null>> = {
  name: (person) => person.name,
  company: (person) => companyOf(person) || null,
  kind: (person) => (PERSON_KINDS as readonly string[]).indexOf(person.kind),
  status: (person) => (person.active === false ? 1 : 0),
  capacity: (person) => (person.kind === 'stakeholder' ? null : person.capacityNow ?? 100), // "Not set (counted as 100%)"
  changes: (person) => capacityChanges(person.capacity).length || null, // how many there are
};
