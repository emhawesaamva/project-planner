// Owner 2026-12-30 (UI-004): a tab left open across a deploy asks for a page's file that is gone. One reload, never two, and none that would lose an edit.
import { describe, expect, it } from 'vitest';
import { ChunkLoadError, RELOADED_FOR, loadChunk } from './chunk.ts';
import type { ChunkHost } from './chunk.ts';

function tab(over: Partial<{ unsaved: boolean; answers: boolean; storage: ChunkHost['storage'] }> = {}) {
  const kept = new Map<string, string>();
  const state = { unsaved: over.unsaved ?? false, answers: over.answers ?? true, reloads: 0, kept };
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } };
  const host: ChunkHost = {
    storage: over.storage ?? (() => storage),
    unsaved: () => state.unsaved,
    serverAnswers: () => Promise.resolve(state.answers),
    reload: () => { state.reloads += 1; },
  };
  return { state, host };
}
const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
const there = () => Promise.resolve('page');
/** What became of a load: its value, its refusal, or still open after every promise has had its turn. */
async function outcome(load: Promise<unknown>): Promise<unknown> {
  return await Promise.race([load.catch((error: unknown) => error), new Promise((resolve) => { setTimeout(() => resolve('open'), 20); })]);
}

describe('the file of a page', () => {
  it('[unit] a file that loads gives the page, with no reload and nothing kept', async () => {
    const { state, host } = tab();
    expect(await loadChunk('workload', there, host)).toBe('page');
    expect(state.reloads).toBe(0);
    expect(state.kept.size).toBe(0);
  });

  it('[unit] a file that is gone reloads the page once and shows no failure meanwhile; gone again after the reload, it is refused without a second one', async () => {
    const { state, host } = tab();
    expect(await outcome(loadChunk('workload', gone, host))).toBe('open');
    expect(state.reloads).toBe(1);
    const again = await outcome(loadChunk('workload', gone, host));
    expect(again).toBeInstanceOf(ChunkLoadError);
    expect((again as ChunkLoadError).unsaved).toBe(false);
    expect(state.reloads).toBe(1);
  });

  it('[unit] the mark goes when that file loads, so the next deploy gets its reload; another file that loads does not free a broken one', async () => {
    const { state, host } = tab();
    await outcome(loadChunk('workload', gone, host));
    await loadChunk('team', there, host);
    expect(state.kept.get(RELOADED_FOR)).toBe('workload');
    expect(await outcome(loadChunk('workload', gone, host))).toBeInstanceOf(ChunkLoadError);
    await loadChunk('workload', there, host);
    expect(state.kept.size).toBe(0);
    expect(await outcome(loadChunk('workload', gone, host))).toBe('open');
    expect(state.reloads).toBe(2);
  });

  it('[unit] an edit that is not saved is never reloaded away, also one begun while the server was asked', async () => {
    const before = tab({ unsaved: true });
    expect(await outcome(loadChunk('workload', gone, before.host))).toMatchObject({ unsaved: true });
    const during = tab();
    during.host.serverAnswers = () => { during.state.unsaved = true; return Promise.resolve(true); };
    expect(await outcome(loadChunk('workload', gone, during.host))).toMatchObject({ unsaved: true });
    expect([before.state.reloads, during.state.reloads]).toEqual([0, 0]);
    expect(before.state.kept.size + during.state.kept.size).toBe(0);
  });

  it('[unit] no reload while the server does not answer, or where the tab cannot keep the mark: a reload could then lose the app or repeat without end', async () => {
    const down = tab({ answers: false });
    expect(await outcome(loadChunk('workload', gone, down.host))).toBeInstanceOf(ChunkLoadError);
    expect(down.state.kept.size).toBe(0); // the one reload is still to be had
    const blocked = tab({ storage: () => { throw new Error('storage is blocked'); } });
    expect(await outcome(loadChunk('workload', gone, blocked.host))).toBeInstanceOf(ChunkLoadError);
    const forgets = tab({ storage: () => ({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }) });
    expect(await outcome(loadChunk('workload', gone, forgets.host))).toBeInstanceOf(ChunkLoadError);
    expect([down.state.reloads, blocked.state.reloads, forgets.state.reloads]).toEqual([0, 0, 0]);
  });
});
