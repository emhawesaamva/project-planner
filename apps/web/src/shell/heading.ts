// UI-051, UC-39: a route change moves focus to the page's <h1> and takes the tab title from it. A page that loads its data first (the
// project page opened from the Roadmap) has no <h1> yet when the route changes, so the shell waits for it: `whenHeading` runs `apply` at
// once when the heading is there, and otherwise the first time one appears. No React and no DOM types, so a unit test can drive it.

/** The slice of an element the shell needs. */
export interface HeadingHost<H> { querySelector(selector: 'h1'): H | null }

/** Watches the host for changes to its content; returns the function that stops watching. `MutationObserver` in the browser. */
export type WatchContent = (onChange: () => void) => () => void;

/**
 * Calls `apply(heading, late)` once: now when the host holds an <h1> (`late` false), or when the first one appears (`late` true).
 * Returns a function that gives up waiting (the next route change, unmount).
 */
export function whenHeading<H>(host: HeadingHost<H> | null, apply: (heading: H, late: boolean) => void, watch: WatchContent): () => void {
  if (!host) return () => undefined;
  const now = host.querySelector('h1');
  if (now) { apply(now, false); return () => undefined; }
  let stopped = false;
  let stop: () => void = () => undefined;
  const end = () => { if (!stopped) { stopped = true; stop(); } };
  stop = watch(() => {
    if (stopped) return;
    const heading = host.querySelector('h1');
    if (!heading) return;
    end();
    apply(heading, true);
  });
  if (stopped) stop(); // the heading arrived while `watch` was being set up
  return end;
}

/** The tab title: the page heading, then the application's name with the installation's. */
export const tabTitle = (heading: string, appTitle: string): string => `${heading} - ${appTitle}`;
