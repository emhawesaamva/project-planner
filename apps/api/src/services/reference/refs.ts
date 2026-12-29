// MCP-003, MCP-101..107: flexible references (project key, title, retired key; person name, full name, alias;
// milestone `<project>#<n>`) resolved to ids BEFORE an operation is called. One shared module for every tool. Restricted
// projects are never candidates (MCP-402). A reference that matches nothing is passed through as written, so the operation
// itself answers `not_found` (identical for a missing and a hidden record).
import type { Db } from 'mongodb';
import { DomainError } from '../../problem/problem.ts';
import type { AccessContext } from '../context.ts';

const PROJECT_ID = /^prj_[0-9A-HJKMNP-TV-Z]{26}$/;
const PERSON_ID = /^per_[0-9A-HJKMNP-TV-Z]{26}$/;
const MILESTONE_ID = /^mil_[0-9A-HJKMNP-TV-Z]{26}$/;
const norm = (value: unknown): string => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export interface Candidate {
  id: string;
  type: 'project' | 'person' | 'milestone' | 'task';
  label: string;
  key?: string;
  hint: string;
}

function ambiguous(kind: string, ref: string, candidates: Candidate[]): DomainError {
  return new DomainError('ambiguous_reference', { detail: `The ${kind} reference matched ${candidates.length} records.`, extra: { candidates: candidates.slice(0, 5) } });
}
void ambiguous;

type Doc = Record<string, unknown>;

function visible(access: AccessContext, doc: Doc): boolean {
  if (doc.visibility !== 'restricted') return true;
  return access.restrictedProjectIds === 'all' || access.restrictedProjectIds.has(String(doc._id));
}

/** MCP-103, MCP-104: a milestone or task is also named by `{projectId, name}` or by an external reference `{system, key}`. */
export type StructuredRef = { projectId: string; name: string } | { system: string; key: string };

export interface Resolver {
  project(ref: string): Promise<string>;
  person(ref: string): Promise<string>;
  milestone(ref: string | StructuredRef): Promise<string>;
  task(ref: string | StructuredRef): Promise<string>;
  /** The restore tools look among the soft-deleted records only (ruling Q5): an id or the exact key / name. */
  deletedProject(ref: string): Promise<string>;
  deletedPerson(ref: string): Promise<string>;
}

const isStructured = (value: unknown): value is StructuredRef => typeof value === 'object' && value !== null && !Array.isArray(value);

export function createResolver(db: Db, access: AccessContext): Resolver {
  // OWN-D148: an archived project is no candidate, so a reference to it reaches the operation as written and reads as unknown there
  const everyProject = async (): Promise<Doc[]> => ((await db.collection('projects').find({ deletedAt: null }).toArray()) as Doc[]).filter((doc) => visible(access, doc));
  const projects = async (): Promise<Doc[]> => (await everyProject()).filter((doc) => doc.archived !== true);
  const project = async (ref: string): Promise<string> => {
    if (PROJECT_ID.test(ref)) return ref;
    const every = await everyProject();
    const found = await among(every.filter((doc) => doc.archived !== true), ref);
    // only when nothing in the plan matched: an archived project by its key or exact title, so that the owner can name the one to unarchive (the operation still refuses everything else)
    return found ?? (await among(every.filter((doc) => doc.archived === true), ref)) ?? ref;
  };
  const among = async (all: Doc[], ref: string): Promise<string | null> => {
    const levels: Array<(doc: Doc) => boolean> = [
      (doc) => doc.key === ref,
      (doc) => [doc.title, doc.planTitle].some((value) => value != null && norm(value) === norm(ref)),
      (doc) => ((doc.previousKeys as Array<{ key?: string }>) ?? []).some((previous) => previous.key === ref),
    ];
    for (const level of levels) {
      const hits = all.filter(level);
      if (hits.length === 1) return String(hits[0]?._id);
      if (hits.length > 1) {
        throw ambiguous('project', ref, hits.map((doc) => ({ id: String(doc._id), type: 'project' as const, label: String(doc.title), key: String(doc.key), hint: `project ${String(doc.key)}, ${String(doc.lifecycle)}` })));
      }
    }
    return null;
  };
  const person = async (ref: string): Promise<string> => {
    if (PERSON_ID.test(ref)) return ref;
    const all = (await db.collection('people').find({}).toArray()) as Doc[];
    const levels: Array<(doc: Doc) => boolean> = [
      (doc) => doc.name === ref,
      (doc) => [doc.fullName, ...((doc.aliases as unknown[]) ?? [])].some((value) => value != null && norm(value) === norm(ref)),
    ];
    for (const level of levels) {
      const hits = all.filter(level);
      if (hits.length === 1) return String(hits[0]?._id);
      if (hits.length > 1) throw ambiguous('person', ref, hits.map((doc) => ({ id: String(doc._id), type: 'person' as const, label: String(doc.name), hint: `person ${String(doc.kind)}` })));
    }
    return ref;
  };
  /** `{projectId, name}` or `{system, key}` against one child collection (MCP-103..105); no hit is `not_found`, several are `ambiguous_reference`. */
  const structured = async (collection: 'milestones' | 'tasks', type: 'milestone' | 'task', ref: StructuredRef): Promise<string> => {
    let hits: Doc[];
    if ('system' in ref) {
      const system = norm(ref.system);
      const key = norm(ref.key);
      hits = ((await db.collection(collection).find({ 'externalRefs.system': { $exists: true } }).toArray()) as Doc[]).filter((doc) => ((doc.externalRefs as Array<{ system?: string; key?: string }>) ?? []).some((entry) => norm(entry.system) === system && norm(entry.key) === key));
    } else {
      const projectId = await project(String(ref.projectId));
      hits = ((await db.collection(collection).find({ projectId }).toArray()) as Doc[]).filter((doc) => norm(doc.name) === norm(ref.name));
    }
    const owners = new Map(((await projects()) as Doc[]).map((doc) => [String(doc._id), doc]));
    hits = hits.filter((doc) => owners.has(String(doc.projectId)));
    if (hits.length === 1) return String(hits[0]?._id);
    if (hits.length > 1) throw ambiguous(type, JSON.stringify(ref), hits.map((doc) => ({ id: String(doc._id), type, label: String(doc.name), hint: `${collection === 'tasks' ? 'task' : 'milestone'} in ${String(owners.get(String(doc.projectId))?.title ?? '')}` })));
    throw new DomainError('not_found', { detail: 'No such resource.' });
  };
  const task = async (ref: string | StructuredRef): Promise<string> => (isStructured(ref) ? structured('tasks', 'task', ref) : ref);
  const milestone = async (ref: string | StructuredRef): Promise<string> => {
    if (isStructured(ref)) return structured('milestones', 'milestone', ref);
    if (MILESTONE_ID.test(ref)) return ref;
    const at = ref.lastIndexOf('#');
    if (at <= 0) return ref;
    const number = Number(ref.slice(at + 1));
    if (!Number.isInteger(number)) return ref;
    const projectId = await project(ref.slice(0, at));
    const found = (await db.collection('milestones').findOne({ projectId, kind: 'milestone', number }, { projection: { _id: 1 } })) as Doc | null; // OWN-D85: the stored number
    return found ? String(found._id) : ref;
  };
  const deleted = async (collection: 'projects' | 'people', ref: string, keyField: 'key' | 'name'): Promise<string> => {
    if ((collection === 'projects' ? PROJECT_ID : PERSON_ID).test(ref)) return ref;
    const all = ((await db.collection(collection).find({ deletedAt: { $ne: null } }).toArray()) as Doc[]).filter((doc) => collection === 'people' || visible(access, doc));
    const hits = all.filter((doc) => doc[keyField] === ref);
    if (hits.length === 1) return String(hits[0]?._id);
    if (hits.length > 1) throw ambiguous(collection, ref, hits.map((doc) => ({ id: String(doc._id), type: collection === 'projects' ? 'project' as const : 'person' as const, label: String(doc.title ?? doc.name), hint: `deleted ${collection === 'projects' ? 'project' : 'person'}` })));
    return ref;
  };
  return { project, person, milestone, task, deletedProject: (ref) => deleted('projects', ref, 'key'), deletedPerson: (ref) => deleted('people', ref, 'name') };
}

/** Argument names (Part 6 section 3.1) mapped to the reference type they accept. */
export const REFERENCE_ARGUMENTS: Readonly<Record<string, 'project' | 'person' | 'milestone' | 'task'>> = {
  projectRef: 'project', projectId: 'project', detailProjects: 'project',
  personId: 'person', person: 'person', ownerId: 'person',
  milestoneId: 'milestone', taskId: 'task',
};
const ENTITY_TYPE_KIND: Readonly<Record<string, 'project' | 'milestone' | 'task'>> = { projects: 'project', milestones: 'milestone', tasks: 'task' };

export async function resolveArguments(resolver: Resolver, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { ...args };
  for (const [name, kind] of Object.entries(REFERENCE_ARGUMENTS)) {
    const value = out[name];
    const one = async (item: unknown): Promise<unknown> => {
      if (isStructured(item) && (kind === 'milestone' || kind === 'task')) return resolver[kind](item);
      return typeof item === 'string' && item !== 'none' && item !== 'me' && !item.startsWith('@') ? resolver[kind](item as never) : item;
    };
    if (Array.isArray(value)) out[name] = await Promise.all(value.map(one));
    else if (typeof value === 'string' || isStructured(value)) out[name] = await one(value);
  }
  // `externalRefs.apply`: `id` is a reference of the type `entityType` names (section 5.10)
  const entityKind = ENTITY_TYPE_KIND[String(out.entityType)];
  if (entityKind && out.id !== undefined && (typeof out.id === 'string' || isStructured(out.id))) {
    const id = out.id;
    out.id = typeof id === 'string' && id.startsWith('@') ? id : await (resolver[entityKind] as (ref: unknown) => Promise<string>)(id);
  }
  // a dependency's `target` is `{projectId, milestoneId?}` (MCP-106)
  if (isStructured(out.target)) {
    const target = { ...(out.target as Record<string, unknown>) };
    if (typeof target.projectId === 'string' && !target.projectId.startsWith('@')) target.projectId = await resolver.project(target.projectId);
    if ((typeof target.milestoneId === 'string' && !target.milestoneId.startsWith('@')) || isStructured(target.milestoneId)) target.milestoneId = await resolver.milestone(target.milestoneId as string | StructuredRef);
    out.target = target;
  }
  return out;
}

const ENTITY_REFERENCE: Readonly<Record<string, 'project' | 'person' | 'milestone'>> = { projects: 'project', people: 'person', milestones: 'milestone' };
const DATA_REFERENCES: Readonly<Record<string, 'project' | 'person' | 'milestone'>> = { projectId: 'project', personId: 'person', ownerId: 'person', milestoneId: 'milestone' };

/** MCP-106: inside `operations[]` the `id` of a projects, people or milestones operation and the reference members of `data` accept the same forms; `"@tempId"` is left for the service. */
export async function resolveOperations(resolver: Resolver, operations: unknown): Promise<unknown> {
  if (!Array.isArray(operations)) return operations;
  return Promise.all(
    operations.map(async (operation) => {
      if (!operation || typeof operation !== 'object') return operation;
      const op = { ...(operation as Record<string, unknown>) };
      const kind = ENTITY_REFERENCE[String(op.entity)];
      if (kind && typeof op.id === 'string' && !op.id.startsWith('@')) op.id = await resolver[kind](op.id);
      if (op.data && typeof op.data === 'object' && !Array.isArray(op.data)) {
        const data = { ...(op.data as Record<string, unknown>) };
        for (const [name, type] of Object.entries(DATA_REFERENCES)) {
          const value = data[name];
          if (typeof value === 'string' && !value.startsWith('@')) data[name] = await resolver[type](value);
          else if (type === 'milestone' && isStructured(value)) data[name] = await resolver.milestone(value);
        }
        if (isStructured(data.target)) {
          const target = { ...(data.target as Record<string, unknown>) };
          if (typeof target.projectId === 'string' && !target.projectId.startsWith('@')) target.projectId = await resolver.project(target.projectId);
          if (typeof target.milestoneId === 'string' && !target.milestoneId.startsWith('@')) target.milestoneId = await resolver.milestone(target.milestoneId);
          data.target = target;
        }
        op.data = data;
      }
      return op;
    }),
  );
}
