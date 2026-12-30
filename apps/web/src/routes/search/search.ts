// R3-NAV (OWN-D147, UI-140): what the search page shows of an answer of `search.query`, as pure functions: where a hit leads, its words, the pieces of
// the matched text, and what the address says. Every text of a hit is plain text; the page draws it as text, never as markup.
import { projectRowHref } from '../project/project.ts';
import { personHref } from '../team/team.ts';

export const KINDS = ['project', 'milestone', 'task', 'wait', 'dependency', 'person'] as const;
export type Kind = (typeof KINDS)[number];

export interface Hit {
  kind: Kind;
  id: string;
  title: string;
  field: string;
  snippet: string;
  marks: readonly { start: number; end: number }[];
  exact: boolean;
  project: { id: string; key: string; title: string; closed: boolean } | null;
  milestoneKind: 'milestone' | 'deadline' | null;
}

export const Q_MIN = 2;
export const Q_MAX = 200;
/** The most hits of one kind the server gives; "Show all" asks for them. */
export const ALL_LIMIT = 100;

export const GROUP_TITLE: Record<Kind, string> = { project: 'Projects', milestone: 'Milestones and deadlines', task: 'Tasks', wait: 'Waits', dependency: 'Dependencies', person: 'People' };
const ONE: Record<Kind, string> = { project: 'project', milestone: 'milestone or deadline', task: 'task', wait: 'wait', dependency: 'dependency', person: 'person' };
const MANY: Record<Kind, string> = { project: 'projects', milestone: 'milestones and deadlines', task: 'tasks', wait: 'waits', dependency: 'dependencies', person: 'people' };
export const countText = (kind: Kind, count: number): string => `${count} ${count === 1 ? ONE[kind] : MANY[kind]}`;

/** The query of the address as it is asked: trimmed; null when it is too short or too long to ask. */
export function askable(q: string | null): string | null {
  const text = (q ?? '').trim();
  return text.length >= Q_MIN && text.length <= Q_MAX ? text : null;
}

/** `all=task,person` of the address: the kinds shown whole. Anything else in it is ignored. */
export const parseAll = (value: string | null): Kind[] => KINDS.filter((kind) => (value ?? '').split(',').includes(kind));

/** The address of the results for `q`, with the kinds shown whole. */
export function searchHref(q: string, all: readonly Kind[] = []): string {
  const params = new URLSearchParams();
  if (q.trim() !== '') params.set('q', q.trim());
  if (all.length > 0) params.set('all', KINDS.filter((kind) => all.includes(kind)).join(','));
  const text = params.toString();
  return text === '' ? '/search' : `/search?${text}`;
}

/** Where a hit leads: a project to its page, a person to the Person page (OWN-D141), anything in a project to its row on the project page (OWN-D19). */
export function hitHref(hit: Pick<Hit, 'kind' | 'id' | 'project' | 'milestoneKind'>): string {
  if (hit.kind === 'person') return personHref(hit.id);
  const key = hit.project?.key ?? '';
  if (hit.kind === 'project') return `/projects/${key}`;
  return projectRowHref(key, hit.kind === 'milestone' ? (hit.milestoneKind === 'deadline' ? 'deadline' : 'milestone') : hit.kind, hit.id);
}

/** The field that is the record's name: a match there is marked in the name itself. */
const NAME_FIELD: Record<Kind, string> = { project: 'title', milestone: 'name', task: 'name', wait: 'name', dependency: 'title', person: 'name' };
export const inName = (hit: Pick<Hit, 'kind' | 'field' | 'snippet' | 'title'>): boolean => hit.field === NAME_FIELD[hit.kind] && hit.snippet === hit.title;

const FIELD_LABEL: Record<string, string> = {
  title: 'Title', name: 'Name', planTitle: 'Plan title', key: 'Key', epic: 'Epic', summary: 'Summary', tags: 'Tags', brief: 'Plan brief', jiraKey: 'Jira key', ownerText: 'Waiting on',
  fullName: 'Full name', aliases: 'Also known as', company: 'Company',
};
/** What the matched text is called on the page. A person's `title` is their job title. */
export const fieldLabel = (hit: Pick<Hit, 'kind' | 'field'>): string => (hit.kind === 'person' && hit.field === 'title' ? 'Job title' : FIELD_LABEL[hit.field] ?? 'Text');

export interface Piece { text: string; marked: boolean }

/** The snippet cut at its marks. Marks that are out of order, overlap or lie outside the text are dropped: the text is shown whole either way. */
export function pieces(snippet: string, marks: readonly { start: number; end: number }[]): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const mark of marks) {
    if (!Number.isInteger(mark.start) || !Number.isInteger(mark.end) || mark.start < at || mark.end <= mark.start || mark.end > snippet.length) continue;
    if (mark.start > at) out.push({ text: snippet.slice(at, mark.start), marked: false });
    out.push({ text: snippet.slice(mark.start, mark.end), marked: true });
    at = mark.end;
  }
  if (at < snippet.length) out.push({ text: snippet.slice(at), marked: false });
  return out;
}

/** "8 results for "vendor"": the line above the groups, also read out when the answer arrives. */
export const summaryText = (total: number, q: string): string => (total === 0 ? `Nothing matches "${q}".` : `${total} ${total === 1 ? 'result' : 'results'} for "${q}"`);

/** Under a group that is shown whole and still has more than the server gives of one kind. */
export const cutText = (kind: Kind, shown: number, count: number): string => `The first ${shown} of ${countText(kind, count)} are shown. Add a word to find the rest.`;
