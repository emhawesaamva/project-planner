// R3-NAV (OWN-D147, API-150): `search.query`, one read over projects, milestones and deadlines, tasks, waits, dependencies and people. It reads the six
// collections once, in one snapshot and with the fields it searches only, and matches in memory (`match.ts`): what the caller typed never reaches MongoDB,
// so no expression is built from it. It writes nothing and adds no collection and no index.
// Who sees what: exactly the plan reads' rule (`buildContext`): a project in Trash is left out with everything in it; a restricted project is left out
// for a caller who is not entitled to it, and for the presentation audience (a viewer always is). A deleted person is left out.
import type { ClientSession, Db, Document } from 'mongodb';
import { authorize } from '../authorize.ts';
import type { AccessContext, Actor } from '../context.ts';
import { timed } from '../plan/timing.ts';
import { matchRecord, termsOf } from './match.ts';
import type { Field, Range } from './match.ts';

export const SEARCH_KINDS = ['project', 'milestone', 'task', 'wait', 'dependency', 'person'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];
export const SEARCH_LIMIT_DEFAULT = 10;
export const SEARCH_LIMIT_MAX = 100;

export interface SearchContext {
  access: AccessContext;
  actor: Actor;
  audience: 'internal' | 'presentation';
  session?: ClientSession | undefined;
}

export interface SearchHit {
  kind: SearchKind;
  id: string;
  version: number;
  /** The name of the record: a project's title, a person's name, the name of a milestone, deadline, task or wait, the title of a dependency. */
  title: string;
  /** The field the match is shown in, and at most 160 characters of it with the places that matched. */
  field: string;
  snippet: string;
  marks: Range[];
  /** The query is this record's key, Epic or Jira key. */
  exact: boolean;
  /** The project the record is in (a project hit names itself); null for a person. `closed`: complete, deferred or cancelled. */
  project: { id: string; key: string; title: string; closed: boolean } | null;
  /** For kind `milestone`: a milestone or a deadline. */
  milestoneKind: 'milestone' | 'deadline' | null;
}

export interface SearchResult {
  /** The terms that were looked for (lower case, without accents; at most 8). */
  terms: string[];
  total: number;
  counts: Partial<Record<SearchKind, number>>;
  /** In the order of the kinds; inside a kind a key match first, then a match in the name, then the rest, each by name. At most `limit` of a kind. */
  hits: SearchHit[];
}

export interface SearchService {
  query(ctx: SearchContext, input: { q: string; kinds?: readonly SearchKind[] | undefined; limit?: number | undefined }): Promise<SearchResult>;
}

const CLOSED = new Set(['complete', 'deferred', 'cancelled']);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const some = (fields: (Field | null)[]): Field[] => fields.filter((field): field is Field => field !== null && field.text !== '');
const field = (name: string, value: unknown, extra: Partial<Field> = {}): Field | null => (typeof value === 'string' && value !== '' ? { name, text: value, ...extra } : null);
const list = (name: string, value: unknown): Field | null => (Array.isArray(value) && value.length > 0 ? { name, text: value.map(String).join(', ') } : null);

/** What is searched, per kind, in the order a match is shown in (OWN-D147). Internal fields (a health note, a closure outcome) are in none of them. */
const FIELDS: Record<SearchKind, (doc: Document) => Field[]> = {
  project: (doc) => some([
    field('title', doc.title, { primary: true }), field('planTitle', doc.planTitle, { primary: true }), field('key', doc.key, { key: true }), field('epic', doc.epic, { key: true }),
    field('summary', doc.summary), list('tags', doc.tags), field('brief', doc.brief),
  ]),
  milestone: (doc) => some([field('name', doc.name, { primary: true })]),
  task: (doc) => some([
    field('name', doc.name, { primary: true }),
    ...(Array.isArray(doc.externalRefs) ? (doc.externalRefs as { key?: unknown }[]).map((ref) => field('jiraKey', ref.key, { key: true })) : []),
  ]),
  wait: (doc) => some([field('name', doc.name, { primary: true })]),
  dependency: (doc) => some([field('title', doc.title, { primary: true }), field('ownerText', doc.ownerText)]),
  person: (doc) => some([field('name', doc.name, { primary: true }), field('fullName', doc.fullName, { primary: true }), list('aliases', doc.aliases), field('title', doc.title), field('company', doc.company)]),
};

const SOURCES: Record<SearchKind, { collection: string; projection: Record<string, 1> }> = {
  project: { collection: 'projects', projection: { version: 1, key: 1, title: 1, planTitle: 1, epic: 1, summary: 1, tags: 1, brief: 1, lifecycle: 1, visibility: 1, deletedAt: 1, archived: 1 } },
  milestone: { collection: 'milestones', projection: { version: 1, projectId: 1, kind: 1, name: 1 } },
  task: { collection: 'tasks', projection: { version: 1, projectId: 1, name: 1, 'externalRefs.key': 1 } },
  wait: { collection: 'waits', projection: { version: 1, projectId: 1, name: 1 } },
  dependency: { collection: 'dependencies', projection: { version: 1, projectId: 1, title: 1, ownerText: 1, 'target.projectId': 1 } },
  person: { collection: 'people', projection: { version: 1, name: 1, fullName: 1, aliases: 1, title: 1, company: 1, deletedAt: 1 } },
};

const NAME: Record<SearchKind, (doc: Document) => string> = {
  project: (doc) => text(doc.title), milestone: (doc) => text(doc.name), task: (doc) => text(doc.name), wait: (doc) => text(doc.name), dependency: (doc) => text(doc.title), person: (doc) => text(doc.name),
};

export function createSearchService(deps: { db: Db }): SearchService {
  const { db } = deps;

  /** The collections asked for, and the projects always, in one snapshot (as the plan reads do, API-106). */
  async function read(_access: AccessContext, kinds: readonly SearchKind[], given: ClientSession | undefined): Promise<Map<SearchKind, Document[]>> {
    const own = given ? null : db.client.startSession();
    const session = given ?? (own as ClientSession);
    const out = new Map<SearchKind, Document[]>();
    try {
      if (own) own.startTransaction({ readConcern: { level: 'snapshot' }, readPreference: 'primary' });
      await timed('db', async () => {
        for (const kind of new Set<SearchKind>(['project', ...kinds])) {
          const source = SOURCES[kind];
          out.set(kind, await db.collection(source.collection).find({}, { session, projection: source.projection }).toArray());
        }
      });
      if (own) await own.commitTransaction();
      return out;
    } catch (error) {
      if (own?.inTransaction()) await own.abortTransaction().catch(() => undefined);
      throw error;
    } finally {
      await own?.endSession();
    }
  }

  return {
    async query(ctx, input) {
      authorize(ctx.actor, 'search.query');
      const kinds = SEARCH_KINDS.filter((kind) => !input.kinds || input.kinds.length === 0 || input.kinds.includes(kind));
      const limit = Math.min(Math.max(input.limit ?? SEARCH_LIMIT_DEFAULT, 1), SEARCH_LIMIT_MAX);
      const query = termsOf(input.q);
      const docs = await read(ctx.access, kinds, ctx.session);

      const redacts = ctx.audience === 'presentation' || ctx.access.role === 'viewer';
      const entitled = (id: string): boolean => !redacts && (ctx.access.restrictedProjectIds === 'all' || ctx.access.restrictedProjectIds.has(id));
      const projects = new Map<string, Document>();
      const hidden = new Set<string>();
      for (const project of docs.get('project') ?? []) {
        const id = String(project._id);
        if (project.deletedAt != null) continue;
        // OWN-D148: an archived project is left out with everything in it, and a dependency of another project that waits on it is not searched (its title names it)
        if (project.archived === true || (project.visibility === 'restricted' && !entitled(id))) hidden.add(id);
        else projects.set(id, project);
      }
      const projectOf = (id: unknown): SearchHit['project'] => {
        const project = projects.get(String(id));
        return project ? { id: String(project._id), key: text(project.key), title: text(project.title), closed: CLOSED.has(text(project.lifecycle)) } : null;
      };

      const counts: Partial<Record<SearchKind, number>> = {};
      const hits: SearchHit[] = [];
      for (const kind of kinds) {
        const found: (SearchHit & { rank: number })[] = [];
        for (const doc of docs.get(kind) ?? []) {
          let project: SearchHit['project'] = null;
          if (kind === 'person') {
            if (doc.deletedAt != null) continue;
          } else {
            project = projectOf(kind === 'project' ? doc._id : doc.projectId);
            if (!project) continue; // in Trash, or not this caller's to see
            // a dependency on a project the caller may not see reads "Restricted project" in the plan reads: its title is not searched
            const target = kind === 'dependency' ? (doc.target as { projectId?: unknown } | null | undefined)?.projectId : undefined;
            if (target != null && hidden.has(String(target))) continue;
          }
          const matched = matchRecord(FIELDS[kind](doc), query);
          if (!matched) continue;
          found.push({
            rank: matched.rank, kind, id: String(doc._id), version: Number(doc.version), title: NAME[kind](doc), field: matched.field, snippet: matched.snippet, marks: matched.marks,
            exact: matched.rank === 0, project, milestoneKind: kind === 'milestone' ? (doc.kind === 'deadline' ? 'deadline' : 'milestone') : null,
          });
        }
        found.sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        counts[kind] = found.length;
        for (const { rank, ...hit } of found.slice(0, limit)) { void rank; hits.push(hit); }
      }
      return { terms: query.terms, total: Object.values(counts).reduce((sum, count) => sum + (count ?? 0), 0), counts, hits };
    },
  };
}
