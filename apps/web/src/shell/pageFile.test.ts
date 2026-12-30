// Owner 2026-12-30: a page that could not be loaded comes by itself once its file can be had, without a reload of the tab.
import { describe, expect, it } from 'vitest';
import { RELOADED_FOR } from './chunk.ts';
import { RETRY_AFTER_MS, createPageFile } from './pageFile.ts';
import type { PageFileHost } from './pageFile.ts';

/** A tab whose server is away: no reload is made for a file that does not come. */
function tab() {
  const kept = new Map<string, string>();
  const at = { there: false, answers: false, unsaved: false, asked: 0, reloads: 0, arrivals: 0, waits: [] as { run: () => void; ms: number }[], back: new Set<() => void>(), kept };
  const host: PageFileHost = {
    storage: () => ({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); }, removeItem: (key) => { kept.delete(key); } }),
    unsaved: () => at.unsaved,
    serverAnswers: () => Promise.resolve(at.answers),
    reload: () => { at.reloads += 1; },
    later: (run, ms) => { const wait = { run, ms }; at.waits.push(wait); return () => { at.waits = at.waits.filter((one) => one !== wait); }; },
    onReturn: (run) => { at.back.add(run); return () => { at.back.delete(run); }; },
    arrived: () => { at.arrivals += 1; },
  };
  const file = createPageFile('workload', () => { at.asked += 1; return at.there ? Promise.resolve('page') : Promise.reject(new TypeError('gone')); }, host);
  const seen: string[] = [];
  file.subscribe(() => seen.push(file.state().at));
  return { at, file, seen };
}
const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });
/** The next wait is over. */
const waited = async (at: ReturnType<typeof tab>['at']) => { at.waits.shift()?.run(); await settle(); };

describe('a page that could not be loaded', () => {
  it('[unit] a page that loads at once is no recovery: nothing is announced for it, waited for or listened to', async () => {
    const { at, file, seen } = tab();
    at.there = true;
    file.open();
    await settle();
    expect(seen).toEqual(['ready']);
    expect([at.arrivals, at.waits.length, at.back.size]).toEqual([0, 0, 0]);
  });

  it('[unit] it is tried again after each wait and no more after the last; the message stands meanwhile and is given once', async () => {
    const { at, file, seen } = tab();
    file.open();
    await settle();
    const waits: number[] = [];
    while (at.waits.length > 0) { waits.push(at.waits[0]?.ms ?? 0); await waited(at); }
    expect(waits).toEqual([...RETRY_AFTER_MS]);
    expect(at.asked).toBe(1 + RETRY_AFTER_MS.length);
    expect(seen).toEqual(['failed']);
    expect(at.reloads).toBe(0);
  });

  it('[unit] it comes by itself after a wait, or when the browser is online or the tab visible again, also once the waits are used up; that is one arrival', async () => {
    const early = tab();
    early.file.open();
    await settle();
    early.at.there = true;
    await waited(early.at);
    expect(early.file.state()).toEqual({ at: 'ready', page: 'page' });
    expect([early.at.arrivals, early.at.waits.length, early.at.back.size]).toEqual([1, 0, 0]);

    const late = tab();
    late.file.open();
    await settle();
    while (late.at.waits.length > 0) await waited(late.at);
    late.at.there = true;
    for (const run of [...late.at.back, ...late.at.back]) run(); // online and visible together: one try
    await settle();
    expect(late.file.state().at).toBe('ready');
    expect(late.at.asked).toBe(2 + RETRY_AFTER_MS.length);
    expect(late.at.arrivals).toBe(1);
  });

  it('[unit] left, it is not tried any more; opened again, it is, with "Loading…" first and its waits anew', async () => {
    const { at, file, seen } = tab();
    const leave = file.open();
    await settle();
    leave();
    expect([at.waits.length, at.back.size]).toEqual([0, 0]);
    const again = file.open();
    await settle();
    expect(seen).toEqual(['failed', 'loading', 'failed']);
    expect(at.waits.map((wait) => wait.ms)).toEqual([RETRY_AFTER_MS[0]]);
    again();
    at.there = true;
    file.open();
    await settle();
    expect(file.state().at).toBe('ready');
    expect(at.arrivals).toBe(0); // the reader opened it: the shell announces that already
  });

  it('[unit] a try that fails with the server back reloads once at most, and never over an edit that is not saved', async () => {
    const { at, file } = tab();
    at.answers = true;
    at.unsaved = true;
    file.open();
    await settle();
    expect(file.state()).toEqual({ at: 'failed', unsaved: true });
    await waited(at);
    expect(at.reloads).toBe(0);
    at.unsaved = false; // saved
    await waited(at);
    expect(at.reloads).toBe(1);

    const after = tab(); // the same tab after that reload: the mark is kept
    after.at.answers = true;
    after.at.kept.set(RELOADED_FOR, 'workload');
    after.file.open();
    await settle();
    while (after.at.waits.length > 0) await waited(after.at);
    expect(after.file.state()).toEqual({ at: 'failed', unsaved: false });
    expect(after.at.reloads).toBe(0);
  });
});
