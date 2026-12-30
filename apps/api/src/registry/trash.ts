// Owner 2026-12-30: the permanent delete of one project or person in the trash, and its dry run. Both are for the owner on a signed-in screen: a token is refused
// (`sessionOnly`) and there is no MCP tool (`mcp: null` stays for good), because this is the one operation that nothing takes back.
import { z } from 'zod';
import { defineOperation } from './types.ts';
import type { OpContext, OperationDef } from './types.ts';
import type { ChangeContext } from '../services/changes/change-set.ts';
import { NOW, base, ifMatch, problem } from './reference.ts';

const changeCtx = (ctx: OpContext): ChangeContext => ({ access: ctx.access, actor: ctx.actor, channel: ctx.channel, requestId: ctx.requestId, today: ctx.today, ...(ctx.session ? { session: ctx.session } : {}) });

const PROJECT_ID = 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const CHANGE_SET_ID = 'chs_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const PATH = `/api/v1/trash/${PROJECT_ID}`;
const recordPath = z.strictObject({ recordId: z.string().regex(/^(prj|per)_[0-9A-HJKMNP-TV-Z]{26}$/, 'the id of a project or a person') });
const count = z.int().min(0);
const TrashRecord = z.strictObject({
  id: z.string(), kind: z.enum(['project', 'person']), name: z.string(), key: z.string().nullable(), version: z.int().min(1), deletedAt: z.string(), archived: z.boolean(),
  holds: z.strictObject({ milestones: count, deadlines: count, tasks: count, waits: count, people: count, attachments: count, dependencies: count }),
  elsewhere: z.strictObject({ dependencies: count, dependencyProjects: z.array(z.string()), windowsDeleted: count, windowsDeletedNames: z.array(z.string()), windowsChanged: count }),
});
const notInTrash = 'The project is not in the trash. Only a record in the trash is deleted permanently: delete it first.';
const refusals = [
  { name: 'not in the trash', status: 422, response: problem('validation', 422, 'Validation failed', notInTrash, PATH, [{ source: 'path', path: 'recordId', code: 'trash.not_in_trash', message: notInTrash }]) },
  { name: 'unknown', status: 404, response: problem('not_found', 404, 'Not found', 'No such resource.', PATH) },
];

export const trashGet: OperationDef = defineOperation({
  ...base({ area: 'trash', read: true, entities: [] }),
  authz: { minRole: 'owner', scopes: ['admin'], group: 'G10', restricted: 'n/a' },
  name: 'trash.get',
  summary: 'Read what a permanent delete would take',
  description:
    'The dry run of `trash.delete`: a project or person in the trash with its version (the `ETag`), what it holds (`holds`; `people` counts the allocations) and what goes or changes outside it (`elsewhere`): the dependencies of other projects that wait on it, with the names of at most 10 of those projects, the calendar windows for this project alone, which are deleted, and those for other projects too, which only lose it from their list. Writes nothing. The owner in a browser session only. 422 `trash.not_in_trash` for a record that is not deleted.',
  input: { path: recordPath },
  output: TrashRecord,
  concurrency: 'none',
  since: '1.83',
  rest: { method: 'GET', path: '/trash/{recordId}', successStatus: 200, sessionOnly: true },
  examples: [
    {
      name: 'project', request: { path: { recordId: PROJECT_ID } },
      response: { data: { id: PROJECT_ID, kind: 'project', name: 'Alpha Upgrade', key: 'alpha-upgrade', version: 3, deletedAt: NOW, archived: false, holds: { milestones: 3, deadlines: 1, tasks: 12, waits: 1, people: 2, attachments: 1, dependencies: 2 }, elsewhere: { dependencies: 1, dependencyProjects: ['Beta Rollout'], windowsDeleted: 0, windowsDeletedNames: [], windowsChanged: 0 } } },
    },
    ...refusals,
  ],
  problemStatuses: [403, 404, 409, 422],
  handler: async (ctx, input) => {
    const { view, etag } = await ctx.services.trash.get(changeCtx(ctx), String(input.path.recordId));
    return { data: view, etag };
  },
});

export const trashDelete: OperationDef = defineOperation({
  ...base({ area: 'trash', read: false, group: 'G10', role: 'owner', scopes: ['admin'], entities: ['projects', 'people', 'milestones', 'tasks', 'waits', 'assignments', 'attachments', 'dependencies', 'events'], actions: ['delete', 'update'] }),
  name: 'trash.delete',
  summary: 'Delete a record in the trash permanently',
  description:
    'Removes one deleted project or person for good; it cannot be undone or restored. A project goes with everything it holds, with the dependencies of other projects that wait on it and with the calendar windows for it alone, in one change set; its key and title are free again. The audit trail and the change sets stay as they are and get a record of this delete (who, when, the name and key, and what went with it); an undo or redo of an older change of the record is 409 with a blocker `project_purged`, `person_purged` or `record_purged`. A person who is still referenced is 409 `in_use`. The owner in a browser session only: a token gets 403 and there is no MCP tool. A record that is not in the trash is 422 `trash.not_in_trash`: delete it first with `projects.delete` or `people.delete`.',
  input: { path: recordPath },
  output: z.strictObject({ id: z.string(), deleted: z.literal(true), permanent: z.literal(true) }),
  concurrency: 'if_match',
  since: '1.83',
  rest: { method: 'DELETE', path: '/trash/{recordId}', successStatus: 200, sessionOnly: true },
  examples: [
    { name: 'deleted permanently', request: { path: { recordId: PROJECT_ID } }, response: { data: { id: PROJECT_ID, deleted: true, permanent: true }, warnings: [], changeSetId: CHANGE_SET_ID } },
    { name: 'stale version', status: 409, response: problem('version_conflict', 409, 'Version conflict', 'The record changed since you read it.', PATH) },
    ...refusals,
  ],
  problemStatuses: [403, 404, 409, 422, 428],
  handler: async (ctx, input) => {
    const done = await ctx.services.trash.delete(changeCtx(ctx), String(input.path.recordId), ifMatch(ctx));
    return { data: { id: done.id, deleted: true, permanent: true }, changeSetId: done.changeSetId, warnings: [] };
  },
});

export const TRASH_OPERATIONS: readonly OperationDef[] = [trashGet, trashDelete];
