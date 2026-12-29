// External references (Part 3 section 24, API-130, API-151, API-164): `externalRefs.apply` sets or removes one reference
// of a project, milestone or task as an ordinary update through the change-set core (so the version, the audit record and
// the derived `externalRefKeys` follow the same path as every other write), and `lookup.externalRef` finds the records
// holding a reference. A request that changes nothing is a no-op: no version bump, `changeSetId` null (API-130).
import type { Db, Document, Filter } from 'mongodb';
import { Epic, externalRefKeysOf } from '@pp/schema';
import { encodeCursor } from '../../http/list.ts';
import type { ParsedList } from '../../http/list.ts';
import type { OpWarning, PageInfo } from '../../registry/types.ts';
import { authorize } from '../authorize.ts';
import { DomainError } from '../../problem/problem.ts';
import type { ChangeService } from '../changes/change-set.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import { createProjectResolver } from '../projects/projects.ts';
import type { ProjectContext } from '../projects/projects.ts';
import { notFound, sess } from './common.ts';

export type RefEntityType = 'projects' | 'milestones' | 'tasks';
interface Ref { system: string; key: string; url: string | null; note: string | null }

export interface ApplyInput {
  entityType: RefEntityType;
  id: string;
  action: 'set' | 'remove';
  system: string;
  key: string;
  url?: string | null | undefined;
  note?: string | null | undefined;
  expectedVersion?: number | undefined;
}

export interface ExternalRefsService {
  apply(ctx: ProjectContext, input: ApplyInput): Promise<{ view: { entityType: RefEntityType; id: string; version: number; label: string; externalRefs: Ref[] }; changeSetId: string | null; warnings: OpWarning[] }>;
  lookup(ctx: ProjectContext, input: { system: string; key?: string | undefined; types?: RefEntityType[] | undefined; includeDeleted: boolean; list: ParsedList }): Promise<{ rows: Record<string, unknown>[]; page: PageInfo }>;
}

const ID_SHAPES: Record<RefEntityType, RegExp> = { projects: /^prj_[0-9A-HJKMNP-TV-Z]{26}$/, milestones: /^mil_[0-9A-HJKMNP-TV-Z]{26}$/, tasks: /^tsk_[0-9A-HJKMNP-TV-Z]{26}$/ };
const TYPES: RefEntityType[] = ['projects', 'milestones', 'tasks'];
const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** OWN-D44: a project holds one epic, read here as a one-item Jira list so the set, remove and lookup paths stay the same for every type. */
const refsOf = (type: RefEntityType, doc: Document): Ref[] => (type === 'projects'
  ? (typeof doc.epic === 'string' ? [{ system: 'jira', key: doc.epic, url: null, note: null }] : [])
  : ((doc.externalRefs as Ref[] | undefined) ?? []).map((ref) => ({ ...ref })));

const labelOf = (type: RefEntityType, doc: Document): string => String(type === 'projects' ? doc.title : doc.name);
const statusOf = (type: RefEntityType, doc: Document): string | null => (type === 'projects' ? String(doc.lifecycle) : String(doc.status));

export function createExternalRefsService(deps: { db: Db; changes: ChangeService }): ExternalRefsService {
  const { db, changes } = deps;
  const resolveProject = createProjectResolver(db);

  return {
    async apply(ctx, input) {
      authorize(ctx.actor, 'externalRefs.apply');
      if (!ID_SHAPES[input.entityType].test(input.id)) throw notFound();
      const doc = (await db.collection(input.entityType).findOne({ _id: input.id as never }, sess(ctx))) as unknown as StoredDoc | null;
      if (!doc) throw notFound();
      // a deleted project hides itself and its children (DM-207, API-070 item 14)
      await resolveProject(ctx, input.entityType === 'projects' ? doc._id : String(doc.projectId));

      const current = refsOf(input.entityType, doc);
      if (input.entityType === 'projects' && input.action === 'set') {
        // OWN-D44: a project's one reference is its epic, a Jira key; anything else is refused, and a set replaces the epic it held
        const epic = Epic.safeParse(input.key);
        if (input.system.toLowerCase() !== 'jira' || !epic.success) {
          throw new DomainError('validation', { detail: 'A project holds one epic: a Jira key such as KEY-12062.', errors: [{ source: 'body', path: input.system.toLowerCase() !== 'jira' ? '/system' : '/key', code: 'invalid_value', message: 'A project reference is its epic: system jira and a Jira key.' }] });
        }
      }
      const same = (ref: Ref): boolean => ref.system === input.system.toLowerCase() && ref.key.toLowerCase() === input.key.toLowerCase();
      let next: Ref[];
      if (input.action === 'remove') next = current.filter((ref) => !same(ref));
      else {
        next = current.map((ref) => (same(ref) ? { ...ref, ...(input.url !== undefined ? { url: input.url } : {}), ...(input.note !== undefined ? { note: input.note } : {}) } : ref));
        if (!current.some(same)) next.push({ system: input.system.toLowerCase(), key: input.key, url: input.url ?? null, note: input.note ?? null });
        if (input.entityType === 'projects') next = [{ system: 'jira', key: input.key.trim().toUpperCase(), url: null, note: null }]; // OWN-D44: one epic, no url or note
      }
      const view = (version: number, refs: Ref[]) => ({ entityType: input.entityType, id: doc._id, version, label: labelOf(input.entityType, doc), externalRefs: refs });
      const unchanged = JSON.stringify(next) === JSON.stringify(current);

      const warnings: OpWarning[] = [];
      if (input.action === 'set') {
        // API-130, API-070 item 14: the pair on another record the caller may see; the warning never names that record
        const keyed = externalRefKeysOf([{ system: input.system.toLowerCase(), key: input.key }])[0] as string;
        let elsewhere = 0;
        for (const type of TYPES) {
          const others = (await db.collection(type).find({ externalRefKeys: keyed, _id: { $ne: doc._id as never } }, { ...sess(ctx), projection: { _id: 1, projectId: 1, deletedAt: 1, archived: 1, visibility: 1 } }).toArray()) as Document[];
          for (const other of others) {
            const owner = type === 'projects' ? other : ((await db.collection('projects').findOne({ _id: other.projectId }, { ...sess(ctx), projection: { deletedAt: 1, archived: 1, visibility: 1 } })) as Document | null);
            if (!owner || owner.deletedAt != null || owner.archived === true) continue; // OWN-D148
            if (owner.visibility === 'restricted' && ctx.access.restrictedProjectIds !== 'all' && !ctx.access.restrictedProjectIds.has(String(type === 'projects' ? other._id : other.projectId))) continue;
            elsewhere += 1;
          }
        }
        if (elsewhere > 0) warnings.push({ code: 'external_ref_elsewhere', severity: 'warning', message: 'The same reference is held by another record.', path: '/key' });
      }
      if (unchanged) return { view: view(doc.version, current), changeSetId: null, warnings };

      // the entity's version is checked when the caller gave one (API-027); a no-op is never a conflict
      const expectedVersion = input.expectedVersion ?? doc.version;
      const label = input.entityType === 'projects' ? 'project' : input.entityType === 'milestones' ? 'milestone' : 'task';
      const reason = `Reference ${input.system.toLowerCase()}:${input.key.slice(0, 120)} ${input.action === 'set' ? 'set' : 'removed'} on ${label} ${labelOf(input.entityType, doc).slice(0, 200)}`;
      // status group (API-163, ruling V10): no reason is needed from the caller, the service writes one
      const data = input.entityType === 'projects' ? { epic: next[0]?.key ?? null } : { externalRefs: next };
      const result = await changes.apply({ ...ctx, reasonExempt: true }, { operations: [{ op: 'update', entity: input.entityType, id: doc._id, expectedVersion, data }], reason });
      const after = (await db.collection(input.entityType).findOne({ _id: doc._id as never }, sess(ctx))) as unknown as StoredDoc;
      return { view: view(after.version, refsOf(input.entityType, after as unknown as Document)), changeSetId: result.changeSetId, warnings: [...warnings, ...result.warnings] };
    },

    async lookup(ctx, input) {
      authorize(ctx.actor, 'lookup.externalRef');
      const system = input.system.toLowerCase();
      const types = input.types && input.types.length > 0 ? input.types : TYPES;
      const clause: Filter<Document> = input.key !== undefined ? { externalRefKeys: `${system}:${input.key.toLowerCase()}` } : { externalRefKeys: { $regex: `^${escapeRegex(system)}:` } };
      const projects = new Map<string, Document>();
      const projectOf = async (id: string): Promise<Document | null> => {
        if (!projects.has(id)) projects.set(id, ((await db.collection('projects').findOne({ _id: id as never }, sess(ctx))) as Document | null) ?? { _id: id, missing: true });
        const found = projects.get(id) as Document;
        return found.missing === true ? null : found;
      };
      const hidden = (project: Document | null): boolean => {
        if (!project) return true;
        if (project.deletedAt != null && !input.includeDeleted) return true;
        if (project.archived === true) return true; // OWN-D148: an archived project and what it holds are never found
        return project.visibility === 'restricted' && ctx.access.restrictedProjectIds !== 'all' && !ctx.access.restrictedProjectIds.has(String(project._id));
      };
      const matches: Record<string, unknown>[] = [];
      for (const type of types) {
        const docs = (await db.collection(type).find(clause, sess(ctx)).toArray()) as Document[];
        for (const doc of docs) {
          const project = await projectOf(type === 'projects' ? String(doc._id) : String(doc.projectId));
          if (hidden(project)) continue;
          const refs = refsOf(type, doc);
          for (const ref of refs.filter((candidate) => candidate.system === system && (input.key === undefined || candidate.key.toLowerCase() === input.key.toLowerCase()))) {
            matches.push({ entityType: type, id: String(doc._id), version: doc.version, projectId: type === 'projects' ? String(doc._id) : String(doc.projectId), projectKey: String((project as Document).key), title: labelOf(type, doc), status: statusOf(type, doc), refs, ref });
          }
        }
      }
      // a stable order and keyset cursor over (entityType, id, ref.key)
      const order = (row: Record<string, unknown>): string => `${TYPES.indexOf(row.entityType as RefEntityType)}|${String(row.id)}|${String((row.ref as Ref).key).toLowerCase()}`;
      matches.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
      const after = typeof input.list.after?.[0] === 'string' ? input.list.after[0] : null;
      const start = after === null ? 0 : (() => { const found = matches.findIndex((row) => order(row) > after); return found < 0 ? matches.length : found; })();
      const limit = input.list.limit;
      const pageRows = matches.slice(start, start + limit);
      const hasMore = start + limit < matches.length;
      const last = pageRows.at(-1);
      const nextCursor = hasMore && last ? encodeCursor({ operation: input.list.operation, sortKey: input.list.sortKey, filterKey: input.list.filterKey, after: [order(last), order(last)] }) : null;
      return { rows: pageRows, page: { limit, nextCursor, hasMore } };
    },
  };
}
