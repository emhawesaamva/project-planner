// R3-FLUENT (OWN-D138): the one write of the three dialogs (mark done with follow-ups, shift dates, duplicate a project): one `changes.apply`, all or
// nothing, so one Undo (R3-UNDO). No reason is asked or sent (OWN-D139).
import { api, unwrap } from '../../api/client';
import type { Written } from '../../api/writes.ts';
import { once } from '../../components/entry/attempt.ts';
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

export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
