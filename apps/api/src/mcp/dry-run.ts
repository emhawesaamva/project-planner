// MCP-005, section 3.5 and 5.9: `dryRun: true` on a focused writer calls `changes.preview` on the one operation the tool would send
// and returns its `ChangePreview`; nothing is written. The translation below is presentation of the tool's own arguments (the
// same operation the Part 5 service builds for the real call, API-009), so a dry run followed by the identical real call hashes
// alike (API-168). It reads a record only where the real call merges into it (external references, availability rows, an
// assignment's identity); every other rule stays in the service.
import type { Db } from 'mongodb';
import { DomainError } from '../problem/problem.ts';
import { assignmentOf } from '../services/children/assignments.ts';
import type { AccessContext } from '../services/context.ts';
import type { SplitCall } from './tools.ts';

type Json = Record<string, unknown>;
type Doc = Json & { _id: string; version?: number };

export interface PreviewRequest {
  operations: Json[];
  reason?: string;
}

const lower = (value: unknown): string => String(value ?? '').toLowerCase();
const without = (source: Json, ...keys: string[]): Json => Object.fromEntries(Object.entries(source).filter(([key]) => !keys.includes(key)));
const COLLECTION: Record<string, string> = { projects: 'projects', milestones: 'milestones', tasks: 'tasks' };

interface Ref { system: string; key: string; url?: string | null; note?: string | null }

/** Part 5 `upsertExternalRefs`: each entry updates the url and note of the entry with the same system and key, or is appended. */
function upserted(existing: Ref[], upserts: Ref[]): Ref[] {
  const out = existing.map((ref) => ({ ...ref }));
  for (const upsert of upserts) {
    const at = out.findIndex((ref) => lower(ref.system) === lower(upsert.system) && lower(ref.key) === lower(upsert.key));
    if (at >= 0) out[at] = { ...out[at], ...(upsert.url !== undefined ? { url: upsert.url } : {}), ...(upsert.note !== undefined ? { note: upsert.note } : {}) } as Ref;
    else out.push({ system: lower(upsert.system), key: upsert.key, url: upsert.url ?? null, note: upsert.note ?? null }); // as the service stores a new one (OWN-D176)
  }
  return out;
}

async function load(_access: AccessContext, db: Db, collection: string, id: unknown): Promise<Doc> {
  const doc = (await db.collection(collection).findOne({ _id: String(id) as never })) as Doc | null;
  if (!doc) throw new DomainError('not_found', { detail: 'No such resource.' });
  return doc;
}

export async function previewRequestOf(access: AccessContext, tool: string, call: SplitCall, db: Db): Promise<PreviewRequest> {
  const flat: Json = { ...call.path, ...call.query, ...call.body };
  const reason = typeof flat.reason === 'string' ? flat.reason : undefined;
  const body = without(call.body, 'reason', 'previewHash', 'expectedVersion');
  const version = call.expectedVersion;
  const op = (operation: Json): PreviewRequest => ({ operations: [operation], ...(reason !== undefined ? { reason } : {}) });
  const update = (entity: string, id: unknown, data: Json): PreviewRequest => op({ op: 'update', entity, id, ...(version !== undefined ? { expectedVersion: version } : {}), data });

  switch (tool) {
    case 'create_project': return op({ op: 'create', entity: 'projects', data: body });
    case 'update_project': return update('projects', call.path.projectRef, body);
    case 'create_task': return op({ op: 'create', entity: 'tasks', data: { projectId: call.path.projectRef, ...body } });
    case 'update_task': return update('tasks', call.path.taskId, body);
    case 'create_wait': return op({ op: 'create', entity: 'waits', data: { projectId: call.path.projectRef, ...body } });
    case 'update_wait': return update('waits', call.path.waitId, body);
    case 'create_milestone': return op({ op: 'create', entity: 'milestones', data: { projectId: call.path.projectRef, ...body } });
    case 'update_milestone': return update('milestones', call.path.milestoneId, body);
    case 'create_dependency': return op({ op: 'create', entity: 'dependencies', data: { projectId: call.path.projectRef, ...body } });
    case 'update_dependency': return update('dependencies', call.path.dependencyId, body);
    case 'update_task_status': {
      const { upsertExternalRefs, status, actualFinish } = body;
      const data: Json = { status, ...(actualFinish !== undefined ? { actualFinish } : {}) }; // OWN-D86: none is made up here; the change set gives the project's last open task today
      if (Array.isArray(upsertExternalRefs)) data.externalRefs = upserted(((await load(access, db, 'tasks', call.path.taskId)).externalRefs as Ref[] | undefined) ?? [], upsertExternalRefs as Ref[]);
      return update('tasks', call.path.taskId, data);
    }
    case 'update_milestone_status': {
      const { upsertExternalRefs, status } = body;
      const data: Json = { status }; // OWN-D37: a milestone has no actual date
      if (Array.isArray(upsertExternalRefs)) data.externalRefs = upserted(((await load(access, db, 'milestones', call.path.milestoneId)).externalRefs as Ref[] | undefined) ?? [], upsertExternalRefs as Ref[]);
      return update('milestones', call.path.milestoneId, data);
    }
    case 'set_external_ref': {
      const entity = String(body.entityType);
      const collection = COLLECTION[entity];
      if (!collection) throw new DomainError('validation', { detail: 'entityType must be projects, milestones or tasks.', errors: [{ source: 'body', path: '/entityType', code: 'invalid_value', message: 'entityType must be projects, milestones or tasks.' }] });
      const doc = await load(access, db, collection, body.id);
      if (collection === 'projects') {
        // OWN-D44: a project's one reference is its epic; the service refuses a non-Jira system or a key that is not a Jira key
        const epic = body.action === 'remove' ? (lower(doc.epic) === lower(body.key) ? null : (doc.epic ?? null)) : String(body.key).trim().toUpperCase();
        return { operations: [{ op: 'update', entity, id: doc._id, expectedVersion: version ?? doc.version, data: { epic } }], ...(reason !== undefined ? { reason } : {}) };
      }
      const refs = ((doc.externalRefs as Ref[] | undefined) ?? []).filter((ref) => !(lower(ref.system) === lower(body.system) && lower(ref.key) === lower(body.key)));
      const next = body.action === 'remove' ? refs : upserted(((doc.externalRefs as Ref[] | undefined) ?? []), [{ system: String(body.system), key: String(body.key), ...(body.url !== undefined ? { url: body.url as string } : {}), ...(body.note !== undefined ? { note: body.note as string } : {}) }]);
      return { operations: [{ op: 'update', entity, id: doc._id, expectedVersion: version ?? doc.version, data: { externalRefs: next } }], ...(reason !== undefined ? { reason } : {}) };
    }
    case 'set_assignment': {
      const projectId = call.path.projectRef;
      const match = await assignmentOf(access, db, projectId, body.personId);
      if (!match) return op({ op: 'create', entity: 'assignments', data: { projectId, ...body } });
      return { operations: [{ op: 'update', entity: 'assignments', id: match._id, expectedVersion: version ?? match.version, data: without(body, 'personId') }], ...(reason !== undefined ? { reason } : {}) };
    }
    case 'set_capacity': {
      const person = await load(access, db, 'people', call.path.personId);
      const from = call.path.from === 'start' ? null : String(call.path.from);
      const rows = ((person.capacity as Array<{ from?: string | null; percent?: number | null; note?: string | null }> | undefined) ?? []).map((row) => ({ from: row.from ?? null, percent: row.percent ?? null, note: row.note ?? null }));
      const at = rows.findIndex((row) => row.from === from);
      const row = { from, percent: body.percent as number, note: (body.note as string | undefined) ?? (at >= 0 ? rows[at]?.note ?? null : null) };
      if (at >= 0) rows[at] = row;
      else rows.push(row);
      rows.sort((a, b) => (a.from ?? '').localeCompare(b.from ?? ''));
      return { operations: [{ op: 'update', entity: 'people', id: person._id, expectedVersion: version ?? person.version, data: { capacity: rows } }], ...(reason !== undefined ? { reason } : {}) };
    }
    case 'delete_project': return op({ op: 'delete', entity: 'projects', id: call.path.projectRef, ...(version !== undefined ? { expectedVersion: version } : {}) });
    case 'delete_person': return op({ op: 'delete', entity: 'people', id: call.path.personId, ...(version !== undefined ? { expectedVersion: version } : {}) });
    case 'restore_project': return op({ op: 'update', entity: 'projects', id: call.path.projectRef, data: { deletedAt: null, ...(body.rank !== undefined ? { rank: body.rank } : {}) } });
    case 'restore_person': return op({ op: 'update', entity: 'people', id: call.path.personId, data: { deletedAt: null } });
    case 'update_settings': return op({ op: 'update', entity: 'settings', id: 'settings', ...(version !== undefined ? { expectedVersion: version } : {}), data: body });
    case 'apply_changes': return { operations: body.operations as Json[], ...(reason !== undefined ? { reason } : {}) };
    default: throw new DomainError('bad_request', { detail: `${tool} takes no dryRun.` });
  }
}
