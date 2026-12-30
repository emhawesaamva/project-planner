// Owner 2026-12-30 (UI-004): a page in a file of its own. A route file gives `lazyPage` the import of its page and stays small itself: the route table
// (`routes.tsx`) reads every route file at the start. "Loading…" stands while the file comes, and `ChunkFailed` when it does not, until it does (`pageFile.ts`).
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';
import { APP_NAME } from '@pp/schema/app-name';
import { api } from '../api/client.ts';
import { Button, PageTitle } from '../components/index.ts';
import { dirtyEdits } from '../components/entry/dirty.ts';
import { createPageFile } from './pageFile.ts';
import type { PageFileHost } from './pageFile.ts';

const reload = (): void => window.location.reload();

/** How many pages have taken the place of their message in this tab: the shell announces each as a page that is opened (`usePageArrivals`). */
const arrivals = (() => {
  let count = 0;
  const listeners = new Set<() => void>();
  return {
    add: () => { count += 1; for (const listener of [...listeners]) listener(); },
    count: () => count,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
})();
export const usePageArrivals = (): number => useSyncExternalStore(arrivals.subscribe, arrivals.count);

const browser: PageFileHost = {
  storage: () => window.sessionStorage,
  unsaved: () => dirtyEdits.any(),
  serverAnswers: () => api.GET('/auth/session').then(({ response }) => response.status < 500, () => false),
  reload,
  later: (run, ms) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
  onReturn: (run) => {
    const seen = () => { if (document.visibilityState === 'visible') run(); };
    window.addEventListener('online', run);
    document.addEventListener('visibilitychange', seen);
    return () => { window.removeEventListener('online', run); document.removeEventListener('visibilitychange', seen); };
  },
  arrived: arrivals.add,
};

/** `name`: a word for the page, for the mark of the one reload. `load`: the import of the page's file, giving the page's component. */
export function lazyPage<P extends object>(name: string, load: () => Promise<ComponentType<P>>): ComponentType<P> {
  const file = createPageFile(name, load, browser);
  return function LazyPage(props: P) {
    const state = useSyncExternalStore(file.subscribe, file.state);
    useEffect(() => file.open(), []);
    if (state.at === 'loading') return <PageLoading />;
    if (state.at === 'failed') return <ChunkFailed unsaved={state.unsaved} />;
    const Page = state.page;
    return <Page {...props} />;
  };
}

/** In the page area while a page's file comes. The words appear after 200 ms, as the skeleton does (UI-041), so a quick load does not flash. No heading: the shell waits for the page's own (UC-39). */
function PageLoading() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 200);
    return () => clearTimeout(timer);
  }, []);
  return <p role="status" className="muted" data-testid="state-loading-page">{shown ? 'Loading…' : ''}</p>;
}

/** The page's file did not come. It is tried again by itself (`pageFile.ts`); Reload is the way to try at once. */
function ChunkFailed({ unsaved }: { unsaved: boolean }) {
  return (
    <section>
      <PageTitle>This page could not be loaded</PageTitle>
      <div className="state state-error" role="alert" data-testid="state-error-page">
        <p>{APP_NAME} may have been updated since you opened it, or the connection was lost. The page is tried again when the connection is back or you return to this tab.{' '}
          {unsaved ? 'You have an edit that is not saved: save it before you reload.' : 'Reload to try now.'}</p>
        <div className="state-actions"><Button variant="primary" testId="state-page-reload" onClick={reload}>Reload</Button></div>
      </div>
    </section>
  );
}
