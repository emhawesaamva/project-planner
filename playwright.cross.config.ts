// R3-POLISH (P14-AC-03, OWN-D150): the smoke set of the browsers besides Chromium. `pnpm e2e` stays Chromium alone, with the whole suite; this runs a defined
// part of it on Firefox and WebKit: the route walk, the shell and keyboard specs, the journeys J1 to J3, and a write through every editing surface (an edit
// in place, a dialog, the Roadmap bar by keyboard and by pointer, What if, quick add, search). Run: `pnpm e2e:cross` (after `pnpm build`, and once
// `pnpm exec playwright install firefox webkit`). One browser: `pnpm e2e:cross --project firefox`.
import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.ts';

/** The smoke set. A file here runs whole on each browser. */
export const SMOKE = [
  'e2e/p13-route-walk/route-walk.spec.ts', // every route: same-origin requests, no CSP violation, no page error
  'e2e/p01-shell/*.spec.ts', // the shell: sign-in, session, keyboard, not found, CSP
  'e2e/p14-hardening/journeys.spec.ts', // J1 and J2
  'e2e/r3-load-drawer/load-drawer.spec.ts', // J3 and the Load drawer
  'e2e/p14-hardening/cross-browser.spec.ts', // one write through every editing surface
  'e2e/p09-drag/drag.spec.ts', // the Roadmap bar by pointer and by keyboard, in full
  'e2e/r3-whatif/whatif.spec.ts', // What if: hold, apply, undo, discard
  'e2e/own-d173-filter/filter.spec.ts', // the text filter beside a pressed pointer, a drag, a link and an edit that is not saved (OWN-D173), in full
  'e2e/p13-nav/*.spec.ts', // search and quick add
  'e2e/own-workload/workload.spec.ts', // Workload, a person under Team, and their old addresses not found (owner 2026-12-30)
  'e2e/own-lazy-pages/lazy-pages.spec.ts', // the file of a page that is gone after a deploy (owner 2026-12-30): each browser keeps a failed import its own way
  'e2e/p09-paste/paste.spec.ts', // R4-PASTE (OWN-D153): paste tasks from text, in full
  'e2e/p09-handover/handover.spec.ts', // R4-HANDOVER (OWN-D156): the hand-over on one project, in full
  'e2e/p09-split/split.spec.ts', // R4-SPLIT (OWN-D157): split a project in two, in full
];

const viewport = { width: 1440, height: 900 };
export default defineConfig({
  ...base,
  testMatch: SMOKE.map((file) => `**/${file.replace(/^e2e\//, '')}`),
  projects: [
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport } },
  ],
});
