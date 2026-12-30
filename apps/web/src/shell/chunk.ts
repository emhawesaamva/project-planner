// Owner 2026-12-30 (UI-004): most pages are a file of their own, asked for when the page is first opened. A deploy takes the old files away, so a tab that was
// open across it asks for a file that is gone. The page is then loaded again, once, which picks up the new build; when that does not help, or would lose
// something, the reader gets a message with a Reload button (`ChunkFailed` in `lazyPage.tsx`) and the file is tried again (`pageFile.ts`). No React and no DOM here, so a unit test can drive it.

/** The last file a reload was made for, by page name; in this tab only. By name, so that another file that loads does not free a broken one to reload again. */
export const RELOADED_FOR = 'pp.reloadedFor';

export interface ChunkHost {
  /** `sessionStorage`; it may refuse (a browser that blocks storage). */
  storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** True while an open edit holds text that is not saved (OWN-D67). */
  unsaved: () => boolean;
  /** Whether the server answers at all: without it a reload would put the browser's own error page in place of the app. */
  serverAnswers: () => Promise<boolean>;
  reload: () => void;
}

/** The page's file could not be loaded, and a reload was made already or is not safe. `unsaved`: an open edit is the reason. */
export class ChunkLoadError extends Error {
  readonly unsaved: boolean;
  constructor(name: string, unsaved: boolean) {
    super(`The file of the page "${name}" could not be loaded.`);
    this.name = 'ChunkLoadError';
    this.unsaved = unsaved;
  }
}

/** Marks the reload; false when one was made for this file already, or when the mark cannot be kept (a reload could then repeat without end). */
function markReload(host: ChunkHost, name: string): boolean {
  try {
    const storage = host.storage();
    if (storage.getItem(RELOADED_FOR) === name) return false;
    storage.setItem(RELOADED_FOR, name);
    return storage.getItem(RELOADED_FOR) === name;
  } catch {
    return false;
  }
}

function clearMark(host: ChunkHost, name: string): void {
  try {
    const storage = host.storage();
    if (storage.getItem(RELOADED_FOR) === name) storage.removeItem(RELOADED_FOR);
  } catch {
    // no storage: nothing was marked
  }
}

/** Loads a page's file. While the page is being loaded again the promise stays open, so "Loading…" stands until the browser takes the page away. */
export async function loadChunk<M>(name: string, load: () => Promise<M>, host: ChunkHost): Promise<M> {
  try {
    const module = await load();
    clearMark(host, name);
    return module;
  } catch {
    if (host.unsaved()) throw new ChunkLoadError(name, true);
    if (!(await host.serverAnswers())) throw new ChunkLoadError(name, false);
    if (host.unsaved()) throw new ChunkLoadError(name, true); // typed while the server was asked
    if (!markReload(host, name)) throw new ChunkLoadError(name, false);
    host.reload();
    return await new Promise<never>(() => undefined);
  }
}
