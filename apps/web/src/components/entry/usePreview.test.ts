// OWN-D157: the pace of the dry runs of the paste, hand-over and split dialogs, against the 40 heavy calls a minute of a browser session (SEC-210).
import { describe, expect, it } from 'vitest';
import { DRY_RUN_GAP_MS, PREVIEW_DELAY_MS, dryRunDelay } from './usePreview.ts';

/** How many dry runs are sent when something changes every `every` ms for `span` ms: each change starts the wait anew. */
function sentAt(every: number, span: number): number {
  let last = Number.NEGATIVE_INFINITY;
  let sent = 0;
  for (let now = 0; now < span; now += every) {
    const due = now + dryRunDelay(now, last);
    if (due <= now + every) { last = due; sent += 1; }
  }
  return sent;
}

describe('the wait before a dry run', () => {
  it('OWN-D157-AC-13 [unit] one change waits 300 ms; the next after a dry run waits until 2 s after it, and never less than 300 ms', () => {
    expect(dryRunDelay(5_000, Number.NEGATIVE_INFINITY)).toBe(PREVIEW_DELAY_MS);
    expect(dryRunDelay(5_000, 1_000)).toBe(PREVIEW_DELAY_MS);
    expect(dryRunDelay(5_000, 4_900)).toBe(DRY_RUN_GAP_MS - 100);
    expect(dryRunDelay(5_000, 3_200)).toBe(PREVIEW_DELAY_MS);
  });
  it('OWN-D157-AC-13 [unit] at no pace are more than 31 sent in a minute', () => {
    for (let every = 50; every <= 5_000; every += 7) expect(sentAt(every, 60_000), `one change every ${every} ms`).toBeLessThanOrEqual(31);
    expect(sentAt(333, 60_000)).toBeGreaterThan(20); // and it is not starved: the answer follows while boxes are ticked
  });
});
