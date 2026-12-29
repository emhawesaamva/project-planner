// Shared by the milestones and tasks services (P4a): reading a child through its project, the wire view with
// presentation redaction, the external-reference filters and the generated reason of a status write (API-162, Q4).
import type { ClientSession, Document, Filter } from 'mongodb';
import type { ParsedList } from '../../http/list.ts';
import { DomainError } from '../../problem/problem.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import { waitSpan } from '@pp/engine/internal';
import { viewOf } from '../reference/views.ts';
import { redactView, redacts } from '../projects/projects.ts';
import type { ProjectContext } from '../projects/projects.ts';

export const notFound = (): DomainError => new DomainError('not_found', { detail: 'No such resource.' });
export const sess = (ctx: { session?: ClientSession | undefined }) => (ctx.session ? { session: ctx.session } : {});

/** The wire view of a child: `externalRefKeys` is derived and never sent (DM-792); internal fields go under redaction (DM-017). */
export function childView(entity: 'milestones' | 'tasks' | 'assignments' | 'dependencies' | 'waits', ctx: Pick<ProjectContext, 'audience' | 'access'>, doc: StoredDoc): Record<string, unknown> {
  const view = viewOf(doc, { hide: ['externalRefKeys'] });
  if (entity === 'waits') {
    // OWN-D25: the end date is calculated, never stored; the view carries the first and the last working day the wait covers
    const span = waitSpan(String(doc.startDate), Number(doc.days));
    view.firstDay = span?.firstDay ?? doc.startDate;
    view.endDate = span?.endDate ?? doc.startDate;
  }
  return redacts(ctx) ? redactView(entity, structuredClone(view)) : view;
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `externalRef`, `externalSystem` and `hasExternalRef` (API-130) become clauses over the derived `externalRefKeys`; the rest stay in the list. */
export function withoutExternalFilters(list: ParsedList): { list: ParsedList; clauses: Filter<Document>[] } {
  const clauses: Filter<Document>[] = [];
  const kept = list.filters.filter((filter) => {
    const values = filter.values.map(String);
    switch (filter.field) {
      case 'externalRef':
        clauses.push({ externalRefKeys: { $in: values.map((value) => value.toLowerCase()) } });
        return false;
      case 'externalSystem':
        clauses.push({ externalRefKeys: { $regex: `^(${values.map((value) => escapeRegex(value.toLowerCase())).join('|')}):` } });
        return false;
      case 'hasExternalRef':
        clauses.push(filter.values[0] === true ? { 'externalRefKeys.0': { $exists: true } } : { externalRefKeys: { $size: 0 } });
        return false;
      default:
        return true;
    }
  });
  return { list: { ...list, filters: kept }, clauses };
}

/** Takes one named filter out of the list (a filter the service answers itself). */
export function takeFilter(list: ParsedList, field: string): { list: ParsedList; values: (string | number | boolean | Date)[] | null } {
  const found = list.filters.find((filter) => filter.field === field);
  return found ? { list: { ...list, filters: list.filters.filter((filter) => filter !== found) }, values: found.values } : { list, values: null };
}

const clip = (name: string): string => (name.length > 300 ? `${name.slice(0, 299)}…` : name);

/** API-162 (ruling Q4): the reason a status write gets when the caller sent none. */
export const taskStatusReason = (name: string, status: string): string => `Task ${clip(name)} marked ${status === 'in-progress' ? 'in progress' : status === 'not-started' ? 'not started' : 'done'}`;
export function milestoneStatusReason(doc: { kind: string; name: string }, status: string): string {
  const name = clip(doc.name);
  if (doc.kind === 'deadline') return `Deadline ${name} marked ${status === 'done' ? 'met' : 'upcoming'}`;
  // OWN-D7: no number in the stored reason (the number may change later)
  return `Milestone ${name} marked ${status === 'done' ? 'done' : 'upcoming'}`;
}

/** API-130: the entries of `upsertExternalRefs` update `url` and `note` of the entry with the same `(system, key)` or are appended; nothing is removed. */
export function upsertRefs(current: { system: string; key: string; url: string | null; note: string | null }[], upserts: { system: string; key: string; url?: string | null | undefined; note?: string | null | undefined }[]): Record<string, unknown>[] {
  const refs = current.map((ref) => ({ ...ref }));
  for (const entry of upserts) {
    const found = refs.find((ref) => ref.system === entry.system && ref.key.toLowerCase() === entry.key.toLowerCase());
    if (found) {
      if (entry.url !== undefined) found.url = entry.url;
      if (entry.note !== undefined) found.note = entry.note;
    } else {
      refs.push({ system: entry.system, key: entry.key, url: entry.url ?? null, note: entry.note ?? null });
    }
  }
  return refs;
}
