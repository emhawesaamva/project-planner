// S06-4 (UI-247): the mark whose menu opened another page, kept in the Roadmap's own history entry (beside the place in the chart, UC-37), so Back puts the
// keyboard on it again. Used once: a reload or a later visit does not take the keyboard.
const KEY = 'ppRoadmapMark';
const MARK = /^roadmap-(milestone|deadline)-[\w-]+$/;

/** The test id of the mark a history entry holds; null when it holds none. */
export function heldMark(state: unknown): string | null {
  const held = typeof state === 'object' && state !== null ? (state as Record<string, unknown>)[KEY] : undefined;
  return typeof held === 'string' && MARK.test(held) ? held : null;
}

const put = (mark: string | undefined): void => {
  const state = window.history.state as unknown;
  try {
    window.history.replaceState({ ...(typeof state === 'object' && state !== null ? state : {}), [KEY]: mark }, '');
  } catch {
    // a browser that limits history writes refused this one: Back then starts at the heading, as on any page
  }
};
export const keepMark = (mark: string): void => put(mark);
export const dropMark = (): void => put(undefined);
