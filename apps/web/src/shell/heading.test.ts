// UC-39: the page title and the focus are set when the page's heading appears, also when it appears after the route change.
import { describe, expect, it } from 'vitest';
import { tabTitle, whenHeading } from './heading.ts';

interface Heading { textContent: string }

/** A `<main>` whose heading can arrive later, and a watcher the test fires by hand (the browser's MutationObserver). */
function page(initial: Heading | null) {
  const state = { heading: initial, listeners: [] as (() => void)[], stops: 0 };
  const host = { querySelector: () => state.heading };
  const watch = (onChange: () => void) => { state.listeners.push(onChange); return () => { state.stops += 1; state.listeners = state.listeners.filter((l) => l !== onChange); }; };
  const change = () => [...state.listeners].forEach((listener) => listener());
  return { state, host, watch, change };
}

describe('UC-39 the heading that appears after the page has loaded', () => {
  it('UC-39-AC-01 [unit] a project opened cold from the Roadmap: nothing is set while the page loads; the title and focus go to the heading when it appears, once', () => {
    const p = page(null);
    const applied: { text: string; late: boolean }[] = [];
    whenHeading<Heading>(p.host, (heading, late) => applied.push({ text: heading.textContent, late }), p.watch);
    expect(applied).toEqual([]); // the loading skeleton has no <h1>: the previous page's title is not confirmed as this page's
    p.change(); // the skeleton's rows arrive: still no heading
    expect(applied).toEqual([]);
    p.state.heading = { textContent: 'Alpha Upgrade' };
    p.change();
    expect(applied).toEqual([{ text: 'Alpha Upgrade', late: true }]);
    expect(tabTitle(applied[0]?.text ?? '', 'Project Planner · Example Team')).toBe('Alpha Upgrade - Project Planner · Example Team');
    expect(p.state.stops).toBe(1);
    p.change(); // later changes of the page (a background re-read) do not take focus again
    expect(applied).toHaveLength(1);
  });
  it('UC-39-AC-01 [unit] a page whose heading is there at once is handled at once and nothing is watched', () => {
    const p = page({ textContent: 'Roadmap' });
    const applied: boolean[] = [];
    whenHeading<Heading>(p.host, (_heading, late) => applied.push(late), p.watch);
    expect(applied).toEqual([false]);
    expect(p.state.listeners).toHaveLength(0);
  });
  it('UC-39-AC-01 [unit] leaving before the heading appears stops the wait: the next page is not given this page\'s title', () => {
    const p = page(null);
    const applied: string[] = [];
    const stop = whenHeading<Heading>(p.host, (heading) => applied.push(heading.textContent), p.watch);
    stop();
    p.state.heading = { textContent: 'Alpha Upgrade' };
    p.change();
    expect(applied).toEqual([]);
    expect(p.state.stops).toBe(1);
    stop(); // stopping twice is harmless
    expect(p.state.stops).toBe(1);
    expect(whenHeading<Heading>(null, () => applied.push('x'), p.watch)()).toBeUndefined();
  });
});
