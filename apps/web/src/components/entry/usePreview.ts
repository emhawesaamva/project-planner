// R2-PAGE step 1: the request behind the preview line. `changes.preview` runs the engine on the whole plan, so it is asked about 300 ms after
// the last keystroke, a request overtaken by a newer one is cancelled, and a failed one shows nothing: typing and saving never wait for it.
// OWN-D161: every one of them takes its turn (`heavyTurn`), so no pace of work passes the 40 heavy calls a minute of a browser session (SEC-210), and one
// that is answered 429 is asked again by itself.
import { useEffect, useState } from 'react';
import { api, unwrap } from '../../api/client';
import { ApiError } from '../../api/errors.ts';
import { heavyTurn } from '../../api/heavy-calls.ts';
import { LIMITED_TEXT, MAX_RETRIES, retryWait } from '../../api/rate-limit.ts';
import { staleAfterRefusal } from './failure.ts';
import { previewText } from './preview.ts';
import type { PreviewData, PreviewOp } from './preview.ts';

export const PREVIEW_DELAY_MS = 300;

export { LIMITED_TEXT };

/**
 * P5 (OWN-D76): the server's answer about the operations. `none`: nothing to ask; `waiting`: no answer yet; `failed`: it could not be asked. OWN-D161: failed
 * with `limited` is asked again by itself when the wait of the 429 is over; a screen that does not look at it says what it says of any failure until then.
 */
/** `behind`: a record of the operations was changed or is gone, so the same can never be answered: the page has to be read again. */
export type PreviewAnswer = { state: 'none' | 'waiting' } | { state: 'failed'; limited: boolean; behind: boolean } | { state: 'ready'; data: PreviewData };

/** `attempt` (R3-FLUENT): a new number asks the same again, for a dialog that needs the answer before it can save. */
export function usePreviewAnswer(operations: readonly PreviewOp[] | null, attempt = 0): PreviewAnswer {
  const answer = useAnswer(operations, attempt, false);
  if (answer.state === 'ready') return answer;
  if (answer.state === 'none' || answer.state === 'waiting') return { state: answer.state };
  return { state: 'failed', limited: answer.state === 'limited', behind: answer.state === 'refused' && staleAfterRefusal(answer.error) };
}

/** The preview line of the operations (null: nothing to preview). Empty until an answer is in. `say` adds what only the form can name, before the dates. */
export function usePreview(operations: readonly PreviewOp[] | null, projectId: string, say?: (preview: PreviewData) => string[]): string {
  const answer = usePreviewAnswer(operations);
  if (answer.state === 'failed' && answer.limited) return LIMITED_TEXT;
  return answer.state === 'ready' ? previewText(answer.data, projectId, answer.data.valid ? say?.(answer.data) : []) : '';
}

/**
 * The server's answer for a dialog that shows it before its save. `refused`: it answered that it would not take the operations (a 409 or a 422).
 * `limited`: too many requests; the same is asked again by itself when the wait of the 429 is over.
 */
export type DryRun = { state: 'none' | 'waiting' | 'limited' | 'failed' } | { state: 'ready'; data: PreviewData } | { state: 'refused'; error: ApiError };

/**
 * The least time between two dry runs. A browser session may make 40 heavy calls a minute (SEC-210), and a dry run is one, answered or aborted: boxes
 * ticked one a second would send 60. With this it is 30 a minute at any pace. OWN-D161: the other
 * screens have no such gap, only the allowance of the page, which these dry runs take from too.
 */
export const DRY_RUN_GAP_MS = 2000;
/** How long a change waits for its dry run: 300 ms when none was sent just now, else until the gap is over. */
export const dryRunDelay = (now: number, lastSent: number): number => Math.max(PREVIEW_DELAY_MS, lastSent + DRY_RUN_GAP_MS - now);
/** Of the page, not of one dialog: a dialog that is closed and opened again, and Try again, keep the gap too. */
let lastSent = Number.NEGATIVE_INFINITY;

/** As `usePreviewAnswer`, and it keeps a refusal: the dialog shows it, in the server's words (R4-PASTE, R4-HANDOVER, R4-SPLIT). */
export const useDryRun = (operations: readonly PreviewOp[] | null, attempt: number): DryRun => useAnswer(operations, attempt, true);

/** The one request behind all of them. `spaced`: with the gap of the dry runs, whatever is left of the allowance. */
function useAnswer(operations: readonly PreviewOp[] | null, attempt: number, spaced: boolean): DryRun {
  const asked = operations === null || operations.length === 0 ? '' : JSON.stringify(operations);
  const key = asked === '' ? '' : `${attempt} ${asked}`;
  const [answer, setAnswer] = useState<{ key: string; value: DryRun }>({ key: '', value: { state: 'none' } });
  useEffect(() => {
    if (key === '') return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const tell = (value: DryRun): void => { if (!signal.aborted) setAnswer({ key, value }); };
    const ask = async (): Promise<void> => {
      const last = (): number => (spaced ? lastSent : Number.NEGATIVE_INFINITY);
      const start = performance.now();
      const due = start + dryRunDelay(start, last());
      for (let refusals = 0; ; refusals += 1) {
        await heavyTurn({ signal, delay: (now) => Math.max(due - now, last() + DRY_RUN_GAP_MS - now), onLimited: () => tell({ state: 'limited' }) });
        if (spaced) lastSent = performance.now();
        try {
          const body = await unwrap(api.POST('/changes/preview', { body: { operations: JSON.parse(asked) as PreviewOp[] }, signal }));
          tell({ state: 'ready', data: body.data });
          return;
        } catch (error) {
          if (retryWait(error) !== null && refusals < MAX_RETRIES) continue;
          tell(error instanceof ApiError && (error.status === 422 || error.status === 409) ? { state: 'refused', error } : { state: 'failed' });
          return;
        }
      }
    };
    ask().catch(() => undefined); // aborted while it waited: a newer one is asked, or nothing is
    return () => controller.abort();
  }, [key, asked, spaced]);
  if (key === '') return { state: 'none' };
  return answer.key === key ? answer.value : { state: 'waiting' };
}
