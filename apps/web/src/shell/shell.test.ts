// UI-100, UI-101, UI-103: the rail order, the header date and the route table, as pure functions.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { NAV_ICON_NAMES, NavIcon } from './icons.tsx';
import { RAIL_ENTRIES } from './Rail.tsx';
import { weekdayDate } from '../dates.ts';
import { buildRoutes } from './routes.tsx';
import { matchesKnownRoute } from './known-route.ts';

describe('shell', () => {
  it('UI-100, OWN-D100-AC-01, OWN-D131-AC-01 [unit] the rail lists Home first, then Goals, Projects, Roadmap, What if (OWN-D144), Quarters, Workload, Team, Dependencies, then Settings (OWN-D111), and nothing else (OWN-D120)', () => {
    const entries = RAIL_ENTRIES;
    expect(entries.map((entry) => entry.label)).toEqual(['Home', 'Goals', 'Projects', 'Roadmap', 'What if', 'Quarters', 'Workload', 'Team', 'Dependencies', 'Settings']); // OWN-D54, OWN-D56, OWN-D100, OWN-D131
    expect(entries.map((entry) => entry.to)).toEqual(['/', '/goals', '/projects', '/roadmap', '/what-if', '/quarters', '/workload', '/team', '/dependencies', '/settings']);
    expect(entries.at(-1)?.extra).toBe(true); // under More on a phone
    expect(entries.filter((entry) => entry.planner).map((entry) => [entry.slug, entry.extra])).toEqual([['what-if', true]]); // OWN-D144: the owner and a planner only; under More on a phone
  });

  it('OWN-D13, OWN-D100-AC-02 [unit] every entry has its own icon, and each icon is a decorative 24 px stroke drawing with no fill, image or link', () => {
    const entries = RAIL_ENTRIES;
    expect(entries.map((entry) => entry.icon)).toEqual(['home', 'goals', 'projects', 'roadmap', 'whatif', 'quarters', 'workload', 'team', 'dependencies', 'settings']); // owner 2026-12-30: Workload is a gauge and Team two people; OWN-D100: Home; OWN-D111: Settings
    expect(new Set(entries.map((entry) => entry.icon)).size).toBe(10);
    for (const entry of entries) expect(NAV_ICON_NAMES).toContain(entry.icon);
    expect(NAV_ICON_NAMES).toContain('more'); // the More button
    for (const name of NAV_ICON_NAMES) {
      const svg = renderToStaticMarkup(createElement(NavIcon, { name }));
      expect(svg, name).toContain('viewBox="0 0 24 24"');
      expect(svg, name).toContain('stroke="currentColor"');
      expect(svg, name).toContain('fill="none"');
      expect(svg, name).toContain('aria-hidden="true"');
      expect(svg, name).toContain('focusable="false"');
      expect(svg, name).toMatch(/<(path|circle|rect)\b/);
      expect(svg, name).not.toMatch(/<(image|a|text)\b|style=|href=|data:/);
    }
  });

  it('UI-101 [unit] Today reads like "Fri 12/4/26" for any plan date, from the engine day arithmetic (OWN-D28)', () => {
    expect(weekdayDate('2026-12-04')).toBe('Fri 12/4/26');
    expect(weekdayDate('2027-02-22')).toBe('Mon 2/22/27');
    expect(weekdayDate('2027-12-31')).toBe('Fri 12/31/27');
    expect(weekdayDate('2028-02-29')).toBe('Tue 2/29/28');
  });

  it('REL-054 [unit] the route table has a placeholder for every rail route and a screen lane overrides one by path', () => {
    const paths = buildRoutes([]).map((route) => route.path);
    for (const path of ['/goals', '/roadmap', '/quarters', '/workload', '/team', '/dependencies', '/projects', '/projects/:key']) expect(paths).toContain(path);
    expect(paths.some((path) => path.startsWith('/briefings'))).toBe(false); // OWN-D120
    expect(paths.some((path) => path.startsWith('/settings'))).toBe(false);
    const replaced = buildRoutes([{ path: '/roadmap', element: null as never }]);
    expect(replaced.filter((route) => route.path === '/roadmap')).toHaveLength(1);
    expect(replaced.find((route) => route.path === '/roadmap')?.element).toBeNull();
    expect(matchesKnownRoute('/projects/alpha-upgrade')).toBe(true);
    expect(matchesKnownRoute('/what-if')).toBe(true); // OWN-D144
    for (const path of ['/workload', '/team/per_1']) expect(matchesKnownRoute(path), path).toBe(true); // owner 2026-12-30: the Person page under Team
    for (const path of ['/people', '/people/per_1']) expect(matchesKnownRoute(path), path).toBe(false); // their old addresses are unknown ones
    expect(matchesKnownRoute('/workload/per_1')).toBe(false);
    // OWN-D111: a route file may give several paths; the System page is one of them (OWN-D158); the pages of accounts, which no release has, stay unknown
    for (const section of ['', '/general', '/goals', '/groups', '/events', '/projects', '/trash', '/system']) expect(matchesKnownRoute(`/settings${section}`), section).toBe(true);
    for (const section of ['users', 'tokens', 'audit', 'people', 'privacy', 'system/users', 'systems']) expect(matchesKnownRoute(`/settings/${section}`), section).toBe(false);
  });
});
