// Owner 2026-12-30: a page whose file could not be loaded recovers by itself. The file is asked for again when the browser is back online, when the tab is looked at
// again, when the page is opened again, and a few times after a short wait. Every try goes by the rules of `loadChunk`: at most one reload, none over an edit
// that is not saved. No React and no DOM here, so a unit test can drive it.
import { ChunkLoadError, loadChunk } from './chunk.ts';
import type { ChunkHost } from './chunk.ts';

/** The waits before the tries that follow a failure, while the page is open. After the last one only the browser's events and the reader ask again. */
export const RETRY_AFTER_MS: readonly number[] = [2_000, 5_000, 15_000, 30_000];

export type PageFileState<P> = { at: 'loading' } | { at: 'failed'; unsaved: boolean } | { at: 'ready'; page: P };

export interface PageFileHost extends ChunkHost {
  /** Calls `run` once after `ms`; the returned function cancels it. */
  later: (run: () => void, ms: number) => () => void;
  /** Calls `run` whenever the browser is online again or the tab is visible again; the returned function stops that. */
  onReturn: (run: () => void) => () => void;
  /** The page has taken the place of its message: the shell says so as for any page that is opened. */
  arrived: () => void;
}

export interface PageFile<P> {
  state: () => PageFileState<P>;
  subscribe: (listener: () => void) => () => void;
  /** The page is opened: its file is asked for, also when it could not be loaded before. The returned function is for when the page is left. */
  open: () => () => void;
}

export function createPageFile<P>(name: string, load: () => Promise<P>, host: PageFileHost): PageFile<P> {
  let state: PageFileState<P> = { at: 'loading' };
  let asking = false;
  let opened = 0; // how often the page stands on screen (React opens it twice in development)
  let tries = 0;
  let cancelWait: () => void = () => undefined;
  let stopListening: () => void = () => undefined;
  const listeners = new Set<() => void>();
  const become = (next: PageFileState<P>): void => { state = next; for (const listener of [...listeners]) listener(); };

  const ask = async (): Promise<void> => {
    if (asking || state.at === 'ready') return;
    asking = true;
    cancelWait();
    try {
      const page = await loadChunk(name, load, host);
      const recovered = state.at === 'failed' && opened > 0;
      become({ at: 'ready', page });
      stopListening();
      if (recovered) host.arrived();
    } catch (error) {
      const unsaved = error instanceof ChunkLoadError && error.unsaved;
      // the message that stands is left alone, so it is not read out again after every try
      if (state.at !== 'failed' || state.unsaved !== unsaved) become({ at: 'failed', unsaved });
      const wait = RETRY_AFTER_MS[tries];
      if (opened > 0 && wait !== undefined) {
        tries += 1;
        cancelWait = host.later(() => void ask(), wait);
      }
    } finally {
      asking = false;
    }
  };

  return {
    state: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    open() {
      opened += 1;
      if (opened === 1 && state.at !== 'ready') {
        tries = 0;
        if (state.at === 'failed') become({ at: 'loading' }); // opened again: "Loading…", as the first time
        stopListening = host.onReturn(() => void ask());
        void ask();
      }
      return () => {
        opened -= 1;
        if (opened > 0) return;
        cancelWait();
        stopListening();
      };
    },
  };
}
