// Operation entity of OWN-D25 (wait tasks): how the change-set core creates, updates and deletes `waits`. The pure rules come from the engine (`validateWait`); what reads
// another document (the project's kind and existence) lives here, always judged on the state the change set leaves. A wait has no status, owner, size or allocation, and
// no sort order: a list is ordered by start date.
import type { z } from 'zod';
import { deriveSize } from '@pp/engine';
import { PLAN_LIFECYCLES, validateWait, waitSpan } from '@pp/engine/internal';
import { INTERNAL_FIELDS, WAIT_DEFAULTS, WaitSchema, waitCreateShape, waitPatchShape } from '@pp/schema';
import type { CheckArgs, EntityDef, RuleError, StoredDoc } from '../services/changes/entity-def.ts';
import type { OpWarning } from '../registry/types.ts';
import { asError, bad } from './projects.ts';
import type { Check, Loose } from './projects.ts';
import { projectOf } from './children.ts';
import { docsAfter, holdersAfter } from './pending.ts';

function prepareWaitCreate({ data }: { data: Record<string, unknown> }): Promise<Record<string, unknown>> {
  return Promise.resolve({ ...structuredClone(WAIT_DEFAULTS), ...(data as Loose) });
}

function prepareWaitUpdate({ current, data }: { before: StoredDoc; current: StoredDoc; data: Record<string, unknown> }): { next: StoredDoc; errors: RuleError[] } {
  const errors: RuleError[] = [];
  const next: Loose = { ...current };
  for (const [key, value] of Object.entries(data)) {
    if (key === 'projectId') {
      if (value !== current.projectId) errors.push(bad('immutable_field', 'A wait cannot move to another project.', '/projectId'));
    } else next[key] = value;
  }
  return { next: next as StoredDoc, errors };
}

/**
 * OWN-D177: whether a wait that has ended changes nothing in the plan. A project that is closed has no calculated End date and loads nobody: nothing. Else it does change
 * something when it reached today or later before this change set (ending it early gives the days back), and while the project has no work left: its End date is then counted
 * from the start date, past waits included (OWN-D87), or, with a finish day recorded on its tasks, held by the end of the last wait: nothing only when the wait ended by
 * that day, before and after the change.
 */
async function changesNothing(args: CheckArgs, projectId: string, endDate: string): Promise<boolean> {
  const project = (await docsAfter(args, 'projects', [projectId], { type: 1, sizeDays: 1, remainingDays: 1, lifecycle: 1 })).get(projectId);
  if (project === undefined || !(PLAN_LIFECYCLES as readonly string[]).includes(String(project.lifecycle))) return true;
  const before = args.before as Loose | null;
  const endBefore = before === null ? '' : (waitSpan(String(before.startDate), Number(before.days))?.endDate ?? '');
  if (endBefore >= args.today) return false;
  const tasks = (await holdersAfter(args, 'tasks', 'projectId', projectId)).docs.map((task) => ({ ...task, id: String(task._id) }) as Loose);
  const { sizeSource, sizeDays, remainingDays } = deriveSize(project as unknown as Parameters<typeof deriveSize>[0], tasks as unknown as Parameters<typeof deriveSize>[1]);
  if (!((sizeDays ?? 0) > 0 && (remainingDays ?? 0) <= 1e-9)) return true;
  const recorded = sizeSource === 'tasks' ? tasks.reduce((last, task) => (task.status === 'done' && String(task.actualFinish ?? '') > last ? String(task.actualFinish) : last), '') : '';
  return recorded !== '' && endDate <= recorded && endBefore <= recorded;
}

const waitCheck: Check = async (args) => {
  const { action, after } = args;
  if (action === 'delete' || after === null) return { errors: [] };
  const doc = after as Loose;
  const project = await projectOf(args, String(doc.projectId));
  if (!project || project.deletedAt != null) return { errors: [bad('reference_unresolved', 'The project does not exist or is deleted.', '/projectId')] };
  const issues = validateWait({ id: doc._id, projectId: String(doc.projectId), name: String(doc.name), startDate: String(doc.startDate), days: Number(doc.days) }, { projectKind: String(project.type) });
  const errors = issues.filter((issue) => issue.severity === 'error').map(asError);
  // UC-09 (OWN-D63): a wait that moves nothing, or not what the planner means. Warnings only: the write goes through.
  const warnings: OpWarning[] = [];
  const span = errors.length === 0 ? waitSpan(String(doc.startDate), Number(doc.days)) : null;
  const start = typeof project.startDate === 'string' ? project.startDate : null;
  if (span !== null) {
    const warn = (code: string, message: string, params: Record<string, string>): void => { warnings.push({ code, severity: 'warning', message, path: '/startDate', params }); };
    if (start !== null && span.endDate < start) warn('wait.before_start', `This wait ends on ${span.endDate}, before the project starts on ${start}; it pauses nothing.`, { endDate: span.endDate, projectStart: start });
    else if (span.endDate < args.today) {
      if (await changesNothing(args, String(doc.projectId), span.endDate)) warn('wait.in_past', `This wait ended on ${span.endDate}, which has passed; it changes nothing in the plan from today.`, { endDate: span.endDate });
    } else if (start !== null && span.firstDay <= start && start <= span.endDate) warn('wait.covers_start', `This wait covers the project's start date ${start}; work begins after it, on the first working day after ${span.endDate}.`, { endDate: span.endDate, projectStart: start });
  }
  return { errors, warnings };
};

export const waitsDef: EntityDef = {
  entity: 'waits',
  collection: 'waits',
  idPrefix: 'wat',
  createSchema: waitCreateShape as unknown as z.ZodObject<z.ZodRawShape>,
  patchSchema: waitPatchShape as unknown as z.ZodObject<z.ZodRawShape>,
  stored: WaitSchema as unknown as z.ZodType,
  projectIdOf: (doc) => String(doc.projectId),
  label: (doc) => String(doc.name),
  prepareCreate: (args) => prepareWaitCreate(args),
  prepareUpdate: (args) => prepareWaitUpdate(args),
  check: waitCheck,
  internalPaths: INTERNAL_FIELDS.waits as readonly string[],
};

export const WAIT_ENTITIES: readonly EntityDef[] = [waitsDef];
