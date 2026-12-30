// R3-FLUENT (OWN-D138): the one write of the three dialogs (mark done with follow-ups, shift dates, duplicate a project): one `changes.apply`, all or
// nothing, so one Undo (R3-UNDO). No reason is asked or sent (OWN-D139).
import { copyOfStored, membersCut } from '@pp/schema/sent-text';
import { api, unwrap } from '../../api/client';
import type { Written } from '../../api/writes.ts';
import { once } from '../../components/entry/attempt.ts';
import { cutLine } from '../../components/entry/cutLine.ts';
import type { PreviewOp } from '../../components/entry/index.ts';
import type { SideEffect } from '../project/startCarry.ts';

/** API-140: the most operations one change set takes. */
export const MAX_OPERATIONS = 500;

export { forgetSaves } from '../../components/entry/attempt.ts';

/**
 * `previewHash` (R3-WHATIF): of the preview on screen; when the records it moves are not as they were then, the server refuses and writes nothing (API-168).
 * OWN-D166: every save carries an `Idempotency-Key`. When its answer is lost the error is a `LostReply`, and the same operations asked for again are the same
 * save: the server makes it once and gives the answer that was lost.
 */
export async function applyOperations(operations: readonly PreviewOp[], previewHash?: string): Promise<Written & { sideEffects: readonly SideEffect[] }> {
  const body = await once(JSON.stringify(operations), previewHash, (attempt) => unwrap(api.POST('/changes', {
    params: { header: { 'Idempotency-Key': attempt.key } },
    body: { operations: [...operations], ...(attempt.previewHash === undefined ? {} : { previewHash: attempt.previewHash }) },
  })));
  return { warnings: body.warnings, changeSetId: body.changeSetId, sideEffects: body.data.sideEffects as readonly SideEffect[] };
}

const RECORD: Readonly<Record<string, string>> = { milestones: 'milestone', tasks: 'task', waits: 'wait', dependencies: 'dependency' };
const MEMBER: Readonly<Record<string, string>> = { name: 'name', title: 'title', summary: 'summary', brief: 'Plan brief', tags: 'tags', description: 'description', doneWhen: '"Done when"', dateNote: 'date note', role: 'role', ownerText: 'owner', whenNote: 'note on when', externalRefs: 'Jira keys' };
/**
 * Owner 2026-12-30: a copy leaves out the characters of an old text that the server refuses in a new record (OWN-D176). This says so before the save, and in which
 * fields; null when nothing is left out. `creates` are the records with their stored texts, `title` the stored title of the project that is copied.
 */
export function cutText(creates: readonly { entity: string; data?: Record<string, unknown> }[], title: string): string | null {
  const fields = [
    ...(copyOfStored(title, true) === title ? [] : ['the title of the project']),
    ...creates.flatMap(({ entity, data = {} }) => membersCut(data).map((key) => {
      const called = data.name ?? data.title;
      const record = entity === 'projects' ? 'the project' : entity === 'assignments' ? 'an allocation' : `${RECORD[entity] ?? 'record'} "${typeof called === 'string' ? copyOfStored(called, true) : ''}"`;
      return `the ${MEMBER[key] ?? 'text'} of ${record}`;
    })),
  ];
  return cutLine(fields);
}

export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
