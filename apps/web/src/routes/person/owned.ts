// OWN-D169: the open dependencies a person owns (`plan.person`, `dependenciesOwned`), each with the project it is on, and the words of the warning when the
// person is set to Inactive. The project comes from the rows of `plan.dependencyTracker`, the same rows of the server; pure logic but for the two reads.
import { useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import type { TrackerData } from '../dependencies/tracker.ts';
import { projectRowHref } from '../project/project.ts';
import type { PersonData } from './person.ts';

export type OwnedRow = NonNullable<PersonData['dependenciesOwned']>[number];
/** `href` and `project` are null while the place is not known (the tracker is not read yet, or could not be). */
export interface OwnedDependency extends OwnedRow { project: string | null; href: string | null }

export function withPlaces(owned: readonly OwnedRow[], tracker: Pick<TrackerData, 'groups'> | undefined): OwnedDependency[] {
  const rows = new Map((tracker?.groups ?? []).flatMap((group) => group.rows.map((row) => [row.dependencyId, row] as const)));
  return owned.map((one) => {
    const row = rows.get(one.dependencyId);
    return { ...one, project: row?.projectTitle ?? null, href: row ? projectRowHref(row.projectKey, 'dependency', one.dependencyId) : null };
  });
}

/**
 * The whole tracker, under the key of the Dependencies screen without filters (the two share one read). Not its `person` filter: that keeps the projects a
 * person is on, and a person can own a dependency of a project they are not on.
 */
export function usePlaces(enabled: boolean) {
  return useQuery({ queryKey: ['dependency-tracker', {}], enabled, queryFn: async () => (await unwrapRead(() => api.GET('/plan/dependency-tracker', { params: { query: {} } }))).data });
}

/** What the person of a dialog owns, read when the dialog opens. */
export function useOwned(personId: string | null) {
  const person = useQuery({
    queryKey: ['person-owned', personId],
    enabled: personId !== null,
    queryFn: async () => (await unwrapRead(() => api.GET('/plan/people/{personId}', { params: { path: { personId: personId ?? '' }, query: { include: 'assignments' } } }))).data.dependenciesOwned ?? [],
  });
  const places = usePlaces(person.data !== undefined && person.data.length > 0);
  return { owned: person.data === undefined ? null : withPlaces(person.data, places.data), failed: person.isError && person.data === undefined };
}

/** So many dependencies are named; the rest is counted. */
export const OWNED_NAMED = 5;

/** What the form says when the person is set to Inactive; null when they own nothing. A warning: the save is never held back by it. */
export function inactiveNote(name: string, { owned, failed }: { owned: readonly OwnedDependency[] | null; failed: boolean }): string | null {
  if (failed) return `The open dependencies ${name} owns could not be read. Look on the page of ${name} before you save.`;
  if (owned === null || owned.length === 0) return null;
  const named = owned.slice(0, OWNED_NAMED).map((one) => `"${one.title}"${one.project === null ? '' : ` (${one.project})`}`);
  const more = owned.length - named.length;
  return `${name} owns ${owned.length === 1 ? '1 open dependency' : `${owned.length} open dependencies`} and stays the owner: ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}. Give ${owned.length === 1 ? 'it' : 'them'} another owner on the project page.`;
}
