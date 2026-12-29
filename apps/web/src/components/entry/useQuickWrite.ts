// R2-PAGE: a write made with one click (a status chosen from the pill menu): no form to hold an error, so the refusal is returned as a line
// for the section to show, one toast says what was saved, any warning, and offers Undo (R3-UNDO), and the page is read again either way that matters.
// P1 (OWN-D68): a click made while another row's write is under way takes its turn (it used to be dropped), and a 429 is waited out and sent again.
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createTurns, retryRateLimited, waitingText } from '../../api/rate-limit.ts';
import { refreshAfterWrite } from '../../api/writes.ts';
import type { Saved } from '../../api/writes.ts';
import { useUndo } from '../undo/UndoProvider.tsx';
import { staleAfterRefusal } from './failure.ts';

export function useQuickWrite(words: (error: unknown) => string) {
  const queryClient = useQueryClient();
  const undo = useUndo();
  const [turns] = useState(createTurns);
  const under = useRef(new Set<string>());
  const [busy, setBusy] = useState<readonly string[]>([]);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [waiting, setWaiting] = useState<number | null>(null);

  /**
   * `id` names the row being written (its control shows busy until the page has been read again). `done` is what the toast says, unless the write brings its own words.
   * R3-FLUENT: `work` resolves with null when it wrote nothing and asks first (the follow-ups of a milestone): no toast, and nothing to read again.
   */
  async function run(id: string, work: () => Promise<Saved | null>, done: string, toastId?: string): Promise<void> {
    if (under.current.has(id)) return;
    if (under.current.size === 0) setErrors([]);
    under.current.add(id);
    setBusy([...under.current]);
    await turns(async () => {
      let stale = true;
      try {
        const written = await undo.during(() => retryRateLimited(work, { onWait: setWaiting }));
        if (written) undo.saved(written, done, toastId);
        else stale = false;
      } catch (caught) {
        const line = words(caught);
        setErrors((lines) => (lines.includes(line) ? lines : [...lines, line]));
        stale = staleAfterRefusal(caught);
      }
      if (stale) {
        try { await refreshAfterWrite(queryClient); } catch { /* a failed re-read shows its own error state on the page */ }
      }
      under.current.delete(id);
      setBusy([...under.current]);
    });
  }
  const error = waiting !== null ? waitingText(waiting) : errors.length > 0 ? errors.join(' ') : null;
  return { isBusy: (id: string) => busy.includes(id), error, run, clear: () => setErrors([]) };
}
