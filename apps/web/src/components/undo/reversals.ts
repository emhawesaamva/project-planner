// OWN-D173: the request of an undo or a redo. It carries an `Idempotency-Key`, kept while its answer is lost (`entry/attempt.ts`): the same press again gets the
// answer that was lost, with the change set it made, and not a refusal because it is done already. No React.
import { api, unwrap } from '../../api/client.ts';
import type { Written } from '../../api/writes.ts';
import { forgetSave, once } from '../entry/attempt.ts';
import type { Reversal } from './undoText.ts';

const nameOf = (kind: Reversal, changeSetId: string): string => `${kind}/${changeSetId}`;

export async function sendReversal(kind: Reversal, changeSetId: string): Promise<Written> {
  const written = await once(nameOf(kind, changeSetId), undefined, ({ key }) => {
    const params = { path: { changeSetId }, header: { 'Idempotency-Key': key } };
    return kind === 'undo' ? unwrap(api.POST('/changes/{changeSetId}/undo', { params, body: {} })) : unwrap(api.POST('/changes/{changeSetId}/redo', { params, body: {} }));
  });
  forgetSave(nameOf(kind === 'undo' ? 'redo' : 'undo', changeSetId)); // an old answer to the reverse of it is not the state of the plan any more
  return written;
}
